/*
 * Supabase Storage 연동 코드 경로 검증 테스트
 * ------------------------------------------
 * 실제 원격 Supabase 대신, Supabase Storage HTTP API(/storage/v1/...)를 흉내 내는 로컬 서버를 띄우고
 * @supabase/supabase-js 실제 클라이언트로
 *   1) 버킷 존재 확인/비공개 생성/실패 시 로그만 남기고 계속 동작
 *   2) 업로드(memoryStorage 버퍼) · 조회(다운로드) · 삭제
 *   3) Express 라우트의 사진 업로드 → /api/media/:id/full 스트리밍 → 삭제까지 HTTP 통합 흐름
 * 을 검증합니다. (원격 Supabase 실제 인증·RLS 정책 검증은 이 테스트 범위가 아닙니다.)
 *
 * 실행: npm run test:storage
 */
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

let passed = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) {
    passed++;
    console.log('  ✓ ' + msg);
  } else {
    failures.push(msg);
    console.error('  ✗ ' + msg + (extra !== undefined ? ' → ' + JSON.stringify(extra) : ''));
  }
}
function section(name) {
  console.log('\n== ' + name + ' ==');
}

/* ---------- 가짜 Supabase Storage 서버 ---------- */
const SERVICE_KEY = 'test-service-role-key';
const buckets = new Map(); // id -> { public }
const objects = new Map(); // "bucket/key" -> { buffer, type, cacheControl }
const requests = [];
let failBucketOps = false;

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}
function sendJson(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const fakeSupabase = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = url.pathname;
  const body = await readBody(req);
  requests.push({ method: req.method, path: p, headers: req.headers });

  // service role 키가 apikey / Authorization 헤더로 오는지 확인
  const apikey = req.headers.apikey;
  const auth = req.headers.authorization || '';
  if (apikey !== SERVICE_KEY || auth !== `Bearer ${SERVICE_KEY}`) {
    return sendJson(res, 401, { statusCode: '401', error: 'Unauthorized', message: 'Invalid API key' });
  }

  if (p.startsWith('/storage/v1/bucket')) {
    if (failBucketOps) return sendJson(res, 500, { statusCode: '500', error: 'Internal', message: 'boom' });
    if (req.method === 'GET' && /^\/storage\/v1\/bucket\/[^/]+$/.test(p)) {
      const id = decodeURIComponent(p.split('/').pop());
      if (!buckets.has(id)) return sendJson(res, 404, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
      const b = buckets.get(id);
      return sendJson(res, 200, { id, name: id, public: b.public });
    }
    if (req.method === 'POST' && p === '/storage/v1/bucket') {
      const payload = JSON.parse(body.toString() || '{}');
      if (buckets.has(payload.id)) {
        return sendJson(res, 409, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
      }
      buckets.set(payload.id, { public: !!payload.public });
      return sendJson(res, 200, { name: payload.id });
    }
  }

  if (p.startsWith('/storage/v1/object/')) {
    const rest = p.slice('/storage/v1/object/'.length).split('/');
    const bucket = decodeURIComponent(rest[0] || '');
    const key = rest.slice(1).map(decodeURIComponent).join('/');

    if (req.method === 'POST' || req.method === 'PUT') {
      if (!buckets.has(bucket)) return sendJson(res, 404, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
      if (req.headers['x-upsert'] === 'false' && objects.has(`${bucket}/${key}`)) {
        return sendJson(res, 409, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
      }
      objects.set(`${bucket}/${key}`, {
        buffer: body,
        type: req.headers['content-type'] || 'application/octet-stream',
        cacheControl: req.headers['cache-control'] || ''
      });
      return sendJson(res, 200, { Id: `${bucket}/${key}`, Key: `${bucket}/${key}` });
    }
    if (req.method === 'GET') {
      const obj = objects.get(`${bucket}/${key}`);
      if (!obj) return sendJson(res, 404, { statusCode: '404', error: 'not_found', message: 'Object not found' });
      res.writeHead(200, { 'content-type': obj.type, 'content-length': obj.buffer.length });
      return res.end(obj.buffer);
    }
    if (req.method === 'DELETE' && !key) {
      const payload = JSON.parse(body.toString() || '{}');
      const removed = [];
      for (const prefix of payload.prefixes || []) {
        const full = `${bucket}/${prefix}`;
        if (objects.has(full)) {
          objects.delete(full);
          removed.push({ name: prefix });
        }
      }
      return sendJson(res, 200, removed);
    }
  }

  sendJson(res, 404, { statusCode: '404', message: 'not found', path: p });
});

await new Promise((r) => fakeSupabase.listen(0, '127.0.0.1', r));
const fakePort = fakeSupabase.address().port;
const FAKE_URL = `http://127.0.0.1:${fakePort}`;

const BUCKET = 'tutor-uploads-test';
const DATA_DIR = path.join(__dirname, '.storage-data');
const UPLOAD_DIR = path.join(__dirname, '.storage-uploads');
fs.rmSync(DATA_DIR, { recursive: true, force: true });
fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });

process.env.SUPABASE_URL = FAKE_URL;
process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
process.env.SUPABASE_STORAGE_BUCKET = BUCKET;
process.env.DATA_DIR = DATA_DIR;
process.env.UPLOAD_DIR = UPLOAD_DIR;
process.env.CHECK_INTERVAL_MS = '0';
process.env.TEACHER_CODE = 'T-STORAGE-TEST';
process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;

const storage = require(path.join(ROOT, 'src/storage.js'));
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

try {
  section('A. storage.js · Supabase Storage 엔진');
  ok(storage.engine === 'supabase' && storage.isSupabase === true, '환경변수 있으면 engine=supabase');
  ok(storage.BUCKET === BUCKET, 'SUPABASE_STORAGE_BUCKET 값 사용', storage.BUCKET);
  ok(storage.health().engine === 'supabase' && storage.health().bucketReady === false, 'health() 초기 상태');

  // 버킷 확인/생성이 실패해도 예외를 던지지 않고 로그만 남겨야 함
  failBucketOps = true;
  const failed = await storage.ensureBucket();
  ok(failed.ok === false && storage.health().bucketReady === false, '버킷 확인 실패 시 예외 없이 ok:false', failed);
  failBucketOps = false;

  const created = await storage.ensureBucket();
  ok(created.ok === true && created.created === true, '버킷 없으면 private 버킷 생성 시도', created);
  ok(buckets.has(BUCKET) && buckets.get(BUCKET).public === false, '생성된 버킷은 private(public:false)');
  ok(storage.health().bucketReady === true, 'bucketReady true');

  const again = await storage.ensureBucket();
  ok(again.ok === true && again.created === false, '이미 있으면 생성하지 않고 통과', again);

  const key = await storage.storeUpload({
    buffer: png,
    mimetype: 'image/png',
    originalname: 'photo.jpg'
  });
  ok(/^[0-9a-f]{32}\.png$/.test(key), '원본 파일명 규칙(랜덤 hex + MIME 확장자)', key);
  const obj = objects.get(`${BUCKET}/${key}`);
  ok(!!obj && obj.buffer.equals(png) && obj.type === 'image/png', '버킷에 원본 바이트·content-type 저장');
  ok(/max-age=3600/.test(obj.cacheControl), 'cache-control private max-age 전달', obj.cacheControl);

  const thumbKey = await storage.storeUpload({ buffer: png, mimetype: 'image/jpeg', originalname: 't' });
  ok(/^[0-9a-f]{32}\.jpg$/.test(thumbKey), '썸네일 저장 이름 규칙');

  const opened = await storage.openUpload(key);
  ok(opened && opened.type === 'buffer' && opened.buffer.equals(png), 'openUpload → 버퍼 반환');
  ok((await storage.openUpload('없는파일.png')) === null, '없는 파일은 null');
  ok((await storage.openUpload('../etc/passwd')) === null, '경로 조작 이름은 basename 처리 후 없음 → null');

  await storage.removeUploads([key, thumbKey]);
  ok(!objects.has(`${BUCKET}/${key}`) && !objects.has(`${BUCKET}/${thumbKey}`), 'removeUploads → 버킷에서 삭제');
  await storage.removeUploads([key]); // 없는 파일이어도 예외 없음
  ok(true, '없는 파일 삭제도 예외 없음');

  section('B. Express 사진 업로드 → /api/media 스트리밍 → 삭제 (Supabase Storage)');
  // SQLite 엔진을 db 파사드로 주입해 server.js 를 로드 (파일 저장만 Supabase Storage 사용)
  const sqliteEngine = require(path.join(ROOT, 'src/db/sqlite.js'));
  const dbFacadePath = require.resolve(path.join(ROOT, 'src/db.js'));
  require.cache[dbFacadePath] = {
    id: dbFacadePath,
    filename: dbFacadePath,
    loaded: true,
    exports: { ...sqliteEngine, engine: 'sqlite', health: async () => ({ ok: true, engine: 'sqlite' }) }
  };

  const serverMod = require(path.join(ROOT, 'server.js'));
  const srv = await serverMod.start(0);
  if (!srv.address()) await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;

  async function api(method, p, { token, body, form } = {}) {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(base + p, { method, headers, body: payload });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers, ct };
  }

  try {
    const health = await api('GET', '/api/health');
    ok(health.status === 200 && health.data.storage && health.data.storage.engine === 'supabase',
      'GET /api/health → storage.engine supabase', health.data.storage);
    ok(health.data.db.engine === 'sqlite', 'health.db.engine sqlite');

    const sLogin = await api('POST', '/api/auth/login', { body: { code: 'MS-4821' } });
    const sToken = sLogin.data.token;
    const sHome = await api('GET', '/api/student/home', { token: sToken });
    const itemId = sHome.data.items[0].id;
    const today = sHome.data.today;
    await api('POST', '/api/student/assign', { token: sToken, body: { date: today, itemId } });

    const before = objects.size;
    const fd = new FormData();
    fd.append('itemId', String(itemId));
    fd.append('date', today);
    fd.append('file', new Blob([png], { type: 'image/png' }), 'vocab.png');
    fd.append('thumb', new Blob([png], { type: 'image/png' }), 'thumb.png');
    const subRes = await api('POST', '/api/student/submissions', { token: sToken, form: fd });
    ok(subRes.status === 200 && subRes.data.submission.id, 'POST /api/student/submissions (memoryStorage → Supabase 업로드)', subRes.data);
    ok(objects.size === before + 2, '원본 + 썸네일 2개가 버킷에 저장됨', objects.size - before);

    if (subRes.status === 200) {
      const subId = subRes.data.submission.id;
      const media = await api('GET', `/api/media/${subId}/full?t=${encodeURIComponent(sToken)}`);
      ok(media.status === 200 && media.ct.startsWith('image/png') && media.data.equals(png),
        'GET /api/media/:id/full → Supabase 버퍼 스트리밍');
      const thumb = await api('GET', `/api/media/${subId}/thumb?t=${encodeURIComponent(sToken)}`);
      ok(thumb.status === 200 && thumb.data.equals(png), 'GET /api/media/:id/thumb → 썸네일 반환');
      const noToken = await api('GET', `/api/media/${subId}/full`);
      ok(noToken.status === 401, '토큰 없는 미디어 요청 401');

      const del = await api('DELETE', `/api/student/submissions/${subId}`, { token: sToken });
      ok(del.status === 200, 'DELETE /api/student/submissions/:id');
      ok(objects.size === before, '삭제 시 원본·썸네일 모두 버킷에서 제거', objects.size - before);
      const mediaAfter = await api('GET', `/api/media/${subId}/full?t=${encodeURIComponent(sToken)}`);
      ok(mediaAfter.status === 404, '삭제된 인증 미디어 404');
    }

    // 업로드 검증 실패 시 버킷에 아무것도 남지 않음
    const fdBad = new FormData();
    fdBad.append('itemId', String(itemId));
    fdBad.append('date', today);
    fdBad.append('file', new Blob([Buffer.from('not image')], { type: 'video/mp4' }), 'x.mp4');
    const bad = await api('POST', '/api/student/submissions', { token: sToken, form: fdBad });
    ok(bad.status === 400, '사진 숙제에 영상 업로드 → 400');
    ok(objects.size === before, '검증 실패 시 버킷에 파일 남지 않음');
  } finally {
    await new Promise((r) => srv.close(r));
  }

  section('C. 환경변수 없으면 기존 로컬 디스크 모드 유지');
  const { execFileSync } = await import('node:child_process');
  const localCheck = execFileSync(
    process.execPath,
    [
      '-e',
      "const s=require('./src/storage.js'); console.log(JSON.stringify({engine:s.engine, health:s.health(), dir:s.UPLOAD_DIR}))"
    ],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        DATA_DIR: path.join(__dirname, '.storage-local-data'),
        UPLOAD_DIR: path.join(__dirname, '.storage-local-uploads')
      },
      encoding: 'utf8'
    }
  ).trim();
  const parsedLocal = JSON.parse(localCheck);
  ok(parsedLocal.engine === 'local' && parsedLocal.health.engine === 'local', 'SUPABASE 키 없으면 engine=local', parsedLocal);
  ok(fs.existsSync(path.join(__dirname, '.storage-local-uploads')), '로컬 모드: UPLOAD_DIR 자동 생성');
} finally {
  await new Promise((r) => fakeSupabase.close(r));
}

console.log('\n================ Supabase Storage 코드 경로 테스트 결과 ================');
console.log(`통과 ${passed} · 실패 ${failures.length}`);
if (failures.length) {
  console.log('실패 목록:');
  failures.forEach((f) => console.log(' - ' + f));
  process.exit(1);
}
console.log('Supabase Storage(호환 모의 서버) 코드 경로 테스트 모두 통과 🎉');
console.log('※ 실제 원격 Supabase Storage 인증·RLS 정책 검증은 포함되지 않았습니다.');
