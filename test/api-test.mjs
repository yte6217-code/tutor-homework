/*
 * 과외 숙제 관리 PWA — API 통합 테스트
 * 실행: npm test
 *
 * 이 스크립트는 테스트용 서버를 직접 띄우고(별도 DATA_DIR), 초대 코드 로그인부터
 * 숙제 출제 → 계획 저장 → 사진/영상 인증 → 선생님 확인/피드백 → 미제출 스케줄러 →
 * 권고 톤 발송 → 학부모 읽기 전용 차단 → 웹 푸시 발송(로컬 목 HTTPS 서버)까지
 * 실제 HTTP 요청으로 확인합니다.
 */
import { spawn, execFileSync } from 'node:child_process';
import https from 'node:https';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const PORT = 3311;
const BASE = `http://127.0.0.1:${PORT}`;
const TEACHER_CODE = 'T-TEST-2027';
const DATA_DIR = path.join(__dirname, '.test-data');
const UPLOAD_DIR = path.join(__dirname, '.test-uploads');
const CERT_DIR = path.join(__dirname, '.test-certs');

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 6000, step = 120) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      /* retry */
    }
    await sleep(step);
  }
  return null;
}

async function api(method, p, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + p, { method, headers, body: payload });
  const ct = res.headers.get('content-type') || '';
  let data;
  if (ct.includes('application/json')) data = await res.json();
  else data = Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, headers: res.headers, ct };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

/* ---------- 테스트용 목(mock) 푸시 서버 (자체 서명 HTTPS) ---------- */
function makeCert() {
  fs.mkdirSync(CERT_DIR, { recursive: true });
  const key = path.join(CERT_DIR, 'key.pem');
  const cert = path.join(CERT_DIR, 'cert.pem');
  if (!fs.existsSync(key) || !fs.existsSync(cert)) {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', key, '-out', cert, '-days', '2',
      '-subj', '/CN=127.0.0.1',
      '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost',
      '-addext', 'basicConstraints=critical,CA:TRUE'
    ], { stdio: 'pipe' });
  }
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert), certPath: cert };
}

function makeBrowserSubscription(endpoint) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint,
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: crypto.randomBytes(16).toString('base64url')
    }
  };
}

function tinyPng() {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
}

/* ---------- 준비 ---------- */
fs.rmSync(DATA_DIR, { recursive: true, force: true });
fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
const { key, cert, certPath } = makeCert();

const receivedPush = [];
const mockPort = await freePort();
const mockPush = https.createServer({ key, cert }, (req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    receivedPush.push({ url: req.url, headers: req.headers, bytes: Buffer.concat(chunks).length });
    res.writeHead(201);
    res.end();
  });
});
await new Promise((r) => mockPush.listen(mockPort, '127.0.0.1', r));

const serverLogs = [];
const server = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT),
    DATA_DIR,
    UPLOAD_DIR,
    CHECK_INTERVAL_MS: '1000',
    TEACHER_CODE,
    NODE_ENV: 'test',
    NODE_EXTRA_CA_CERTS: certPath
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
server.stdout.on('data', (d) => serverLogs.push('[out] ' + d.toString().trim()));
server.stderr.on('data', (d) => serverLogs.push('[err] ' + d.toString().trim()));

let exitCode = 0;
try {
  const up = await waitFor(async () => {
    const r = await fetch(BASE + '/api/health');
    return r.ok;
  }, 8000);
  if (!up) throw new Error('서버가 시작되지 않았어요');

  /* ================= 0. 기본 정적 파일 & PWA ================= */
  section('0. 정적 파일 · PWA 구성');
  {
    const health = await api('GET', '/api/health');
    ok(health.status === 200 && health.data.ok, 'GET /api/health 200', health.data);
    ok(health.data.db && health.data.db.ok === true && health.data.db.engine === 'sqlite', 'health.db: sqlite 연결 ok', health.data.db);
    ok(health.data.storage && health.data.storage.engine === 'local', 'health.storage: 로컬 디스크 엔진', health.data.storage);
    ok(health.data.todayKst === '2026-12-28' || /^\d{4}-\d{2}-\d{2}$/.test(health.data.todayKst), 'KST 오늘 날짜 계산됨', health.data.todayKst);
    ok(typeof health.data.push.publicKeyTail === 'string' && health.data.push.configured, 'VAPID 키 준비됨');

    const html = await api('GET', '/');
    ok(html.status === 200 && html.ct.includes('text/html') && html.data.toString().includes('/app.js'), 'GET / → index.html (PWA 껍데기)');
    const appJs = await api('GET', '/app.js');
    ok(appJs.status === 200 && appJs.data.toString().includes('초대 코드를') && appJs.data.toString().includes('로그인'), 'app.js 에 초대 코드 입장 화면 포함');
    const sw = await api('GET', '/sw.js');
    ok(sw.status === 200 && sw.data.toString().includes("addEventListener('push'"), 'sw.js push 핸들러 포함');
    ok((sw.headers.get('cache-control') || '').includes('no-cache'), 'sw.js 는 캐시하지 않음');
    const manifest = await api('GET', '/manifest.webmanifest');
    const mf = JSON.parse(manifest.data.toString());
    ok(manifest.status === 200 && mf.display === 'standalone' && mf.icons.length === 3 && mf.theme_color === '#0F1115', 'manifest.webmanifest 구성');
    for (const p of ['/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', '/icons/apple-touch-icon.png', '/icons/icon.svg', '/styles.css', '/app.js']) {
      const r = await api('GET', p);
      ok(r.status === 200 && r.data.length > 0, `정적 파일 ${p} 200`);
    }
  }

  /* ================= 1. 초대 코드 로그인 & 역할 ================= */
  section('1. 초대 코드 로그인 · 역할 분리');
  const wrong = await api('POST', '/api/auth/login', { body: { code: 'XXXX-0000' } });
  ok(wrong.status === 401, '잘못된 코드는 401');

  const tLogin = await api('POST', '/api/auth/login', { body: { code: TEACHER_CODE } });
  ok(tLogin.status === 200 && tLogin.data.role === 'teacher' && tLogin.data.students.length === 3, '선생님 코드 → teacher, 학생 3명', tLogin.data);
  const teacher = tLogin.data;
  const tToken = teacher.token;
  const minseo = teacher.students.find((s) => s.key === 'minseo');
  const jiwoo = teacher.students.find((s) => s.key === 'jiwoo');
  ok(minseo.studentCode === 'MS-4821' && minseo.parentCode === 'P-MS-4821', '민서 학생/학부모 초대 코드');
  ok(teacher.students.map((s) => s.name).join(', ') === '민서, 지우, 도윤', '학생 3명 이름만 표시 (학년 없음)', teacher.students.map((s) => s.name));
  ok(teacher.students.every((s) => !('grade' in s)), '학생 응답에 grade 필드 없음');

  const sLogin = await api('POST', '/api/auth/login', { body: { code: 'ms-4821' } }); // 소문자 입력도 허용
  ok(sLogin.status === 200 && sLogin.data.role === 'student' && sLogin.data.student.name === '민서', '학생 코드(소문자) → student 민서');
  const sToken = sLogin.data.token;
  const sStudentId = sLogin.data.student.id;

  const pLogin = await api('POST', '/api/auth/login', { body: { code: 'P-MS-4821' } });
  ok(pLogin.status === 200 && pLogin.data.role === 'parent' && pLogin.data.student.name === '민서', '학부모 코드 → parent 민서');
  const pToken = pLogin.data.token;

  const jLogin = await api('POST', '/api/auth/login', { body: { code: 'JW-7315' } });
  const jToken = jLogin.data.token;
  ok(jLogin.data.role === 'student' && jLogin.data.student.name === '지우', '지우 학생 코드 로그인');

  /* 역할별 완전 분리 */
  ok((await api('GET', '/api/teacher/board', { token: sToken })).status === 403, '학생 토큰 → 선생님 API 403');
  ok((await api('GET', '/api/teacher/check', { token: pToken })).status === 403, '학부모 토큰 → 선생님 API 403');
  ok((await api('GET', '/api/student/home', { token: pToken })).status === 403, '학부모 토큰 → 학생 API 403');
  ok((await api('GET', '/api/parent/home', { token: sToken })).status === 403, '학생 토큰 → 학부모 API 403');
  ok((await api('GET', '/api/student/home', { token: tToken })).status === 403, '선생님 토큰 → 학생 API 403');
  ok((await api('POST', '/api/student/assign', { token: pToken, body: { date: '2026-12-28', itemId: 1 } })).status === 403, '학부모 토큰 → 학생 쓰기 API 403');
  ok((await api('POST', '/api/teacher/items', { token: pToken, body: { studentId: minseo.id, title: 'x', method: 'photo' } })).status === 403, '학부모 토큰 → 선생님 쓰기 API 403');
  ok((await api('GET', '/api/student/home')).status === 401, '토큰 없음 → 401');
  ok((await api('GET', '/api/me', { token: sToken })).data.student.id === sStudentId, '/api/me 학생은 본인 정보만');
  ok(!('grade' in (await api('GET', '/api/me', { token: sToken })).data.student), '/api/me 응답에도 grade 없음');
  ok(!('grade' in (await api('GET', '/api/parent/home', { token: pToken })).data.student), '학부모 홈 응답에도 grade 없음');

  /* ================= 1-2. 선생님: 학생 추가 → 초대 코드 자동 발급 ================= */
  section('1-2. 선생님: 학생 추가(이름만) → 학생·학부모 초대 코드 자동 발급');
  {
    const addStu = await api('POST', '/api/teacher/students', { token: tToken, body: { name: '하린' } });
    ok(addStu.status === 200 && addStu.data.ok && addStu.data.student.name === '하린', '이름만으로 학생 추가 성공', addStu.data);
    const newStu = addStu.data.student;
    ok(
      /^ST-\d{4}$/.test(newStu.studentCode) && newStu.parentCode === 'P-' + newStu.studentCode,
      '학생용 ST-#### · 학부모용 P-ST-#### 코드 자동 발급',
      [newStu.studentCode, newStu.parentCode]
    );
    ok(!('grade' in newStu), '새 학생 응답에 grade 없음');
    ok(newStu.studentCode !== 'MS-4821' && newStu.parentCode !== 'P-MS-4821', '기존 학생과 겹치지 않는 새 코드');

    const addStu2 = await api('POST', '/api/teacher/students', { token: tToken, body: { name: '서아' } });
    const newStu2 = addStu2.data && addStu2.data.student;
    ok(
      addStu2.status === 200 && newStu2.studentCode !== newStu.studentCode && newStu2.parentCode !== newStu.parentCode,
      '두 번째 추가 학생도 중복 없는 코드 발급',
      newStu2 && [newStu2.studentCode, newStu2.parentCode]
    );

    ok((await api('POST', '/api/teacher/students', { token: tToken, body: { name: '   ' } })).status === 400, '빈 이름 학생 추가 400');
    ok((await api('POST', '/api/teacher/students', { token: tToken, body: { name: '하 린' } })).status === 400, '공백 포함 이름 학생 추가 400');
    ok((await api('POST', '/api/teacher/students', { token: tToken, body: { name: '가나다라마바사아자차카타파하가나다' } })).status === 400, '16자 이름 학생 추가 400');
    ok((await api('POST', '/api/teacher/students', { token: sToken, body: { name: '몰래' } })).status === 403, '학생 토큰 → 학생 추가 403');
    ok((await api('POST', '/api/teacher/students', { token: pToken, body: { name: '몰래' } })).status === 403, '학부모 토큰 → 학생 추가 403');
    ok((await api('POST', '/api/teacher/students', { body: { name: '몰래' } })).status === 401, '토큰 없음 → 학생 추가 401');

    // 발급된 코드로 바로 입장: 학생은 본인 화면만, 학부모는 본인 자녀 보기 전용
    const newStuLogin = await api('POST', '/api/auth/login', { body: { code: newStu.studentCode.toLowerCase() } });
    ok(
      newStuLogin.status === 200 && newStuLogin.data.role === 'student' && newStuLogin.data.student.id === newStu.id && newStuLogin.data.student.name === '하린',
      '발급된 학생 코드로 바로 학생 입장',
      newStuLogin.data
    );
    ok(!('grade' in newStuLogin.data.student), '학생 로그인 응답 student 에 grade 없음');
    const newStuToken = newStuLogin.data.token;
    const newStuHome = await api('GET', '/api/student/home', { token: newStuToken });
    ok(newStuHome.status === 200 && newStuHome.data.student.name === '하린' && newStuHome.data.items.length === 0, '새 학생 본인 화면 열림 (숙제 0개)');
    ok(!('grade' in newStuHome.data.student), '새 학생 화면 데이터에 grade 없음');

    const newParentLogin = await api('POST', '/api/auth/login', { body: { code: newStu.parentCode } });
    ok(
      newParentLogin.status === 200 && newParentLogin.data.role === 'parent' && newParentLogin.data.student.id === newStu.id && newParentLogin.data.student.name === '하린',
      '발급된 학부모 코드로 바로 학부모 입장',
      newParentLogin.data
    );
    const newParentToken = newParentLogin.data.token;
    const newParentHome = await api('GET', '/api/parent/home', { token: newParentToken });
    ok(
      newParentHome.status === 200 && newParentHome.data.student.name === '하린' && newParentHome.data.days.length === 7 && !('grade' in newParentHome.data.student),
      '새 학부모: 본인 자녀 하린 보기 전용 화면 열림 (grade 없음)'
    );
    ok((await api('GET', '/api/student/home', { token: newParentToken })).status === 403, '새 학부모 토큰 → 학생 API 403');
    ok((await api('POST', '/api/student/assign', { token: newParentToken, body: { date: '2026-12-28', itemId: 1 } })).status === 403, '새 학부모 토큰 → 쓰기 API 403');
    ok((await api('GET', '/api/parent/home', { token: newStuToken })).status === 403, '새 학생 토큰 → 학부모 API 403');

    // 현황판에 새 학생과 코드 두 개가 바로 보임
    const boardAfterAdd = (await api('GET', '/api/teacher/board', { token: tToken })).data;
    const addedOnBoard = boardAfterAdd.students.find((s) => s.id === newStu.id);
    ok(
      !!addedOnBoard && addedOnBoard.name === '하린' && addedOnBoard.studentCode === newStu.studentCode && addedOnBoard.parentCode === newStu.parentCode,
      '현황판에 새 학생 카드 + 학생/학부모 코드 표시'
    );
    ok(boardAfterAdd.students.length === 5, '현황판 학생 수 3 → 5', boardAfterAdd.students.length);
    ok(boardAfterAdd.students.every((s) => !('grade' in s)), '현황판 학생 데이터에 grade 없음');

    // 학생 추가 후에도 이름 수정 검증은 이름만(1~15자 · 공백 불가)
    ok((await api('POST', `/api/teacher/students/${newStu.id}/rename`, { token: tToken, body: { name: '하 린' } })).status === 400, '이름 수정: 공백 포함 400');
    ok((await api('POST', `/api/teacher/students/${newStu.id}/rename`, { token: tToken, body: { name: '가나다라마바사아자차카타파하가나다' } })).status === 400, '이름 수정: 16자 400');
    const renamed = await api('POST', `/api/teacher/students/${newStu.id}/rename`, { token: tToken, body: { name: '하린이' } });
    ok(renamed.status === 200 && renamed.data.student.name === '하린이', '이름 수정: 이름만 바꿔 저장');
    await api('POST', `/api/teacher/students/${newStu.id}/rename`, { token: tToken, body: { name: '하린' } });
    ok(newStu2 && newStu2.name === '서아', '두 번째 학생 이름 유지');
  }

  /* ================= 2. 웹 푸시 구독 (목 HTTPS 서버) ================= */
  section('2. 웹 푸시 구독 · 발송 경로');
  const keyRes = await api('GET', '/api/push/key');
  ok(keyRes.status === 200 && keyRes.data.publicKey.length > 40, 'VAPID 공개키 조회');
  const teacherSub = makeBrowserSubscription(`https://127.0.0.1:${mockPort}/teacher`);
  const studentSub = makeBrowserSubscription(`https://127.0.0.1:${mockPort}/student`);
  const badSub = makeBrowserSubscription('https://127.0.0.1:1/push');
  ok((await api('POST', '/api/push/subscribe', { token: tToken, body: { subscription: teacherSub } })).status === 200, '선생님 기기 구독 저장');
  ok((await api('POST', '/api/push/subscribe', { token: sToken, body: { subscription: studentSub } })).status === 200, '민서 기기 구독 저장');
  ok((await api('POST', '/api/push/subscribe', { token: pToken, body: { subscription: makeBrowserSubscription(`https://127.0.0.1:${mockPort}/parent`) } })).status === 200, '학부모 구독 저장(발송 대상 아님)');
  ok((await api('POST', '/api/push/subscribe', { token: tToken, body: { subscription: { endpoint: 'not-a-url' } } })).status === 400, '잘못된 구독은 400');
  ok((await api('POST', '/api/push/test', { token: pToken })).status === 400, '학부모는 푸시 테스트 불가 400');
  const badSubscribe = await api('POST', '/api/push/subscribe', { token: tToken, body: { subscription: badSub } });
  ok(badSubscribe.status === 200, '실패 확인용 구독 등록');
  const testPush = await api('POST', '/api/push/test', { token: tToken });
  ok(testPush.status === 200 && testPush.data.total === 2 && testPush.data.sent === 1 && testPush.data.failed === 1, '푸시 테스트: 성공 1 · 실패 1', testPush.data);
  await api('POST', '/api/push/unsubscribe', { token: tToken, body: { endpoint: badSub.endpoint } });

  const gotTest = await waitFor(() => receivedPush.find((r) => r.url === '/teacher'), 4000);
  ok(!!gotTest, '목 푸시 서버가 선생님 기기로 POST 수신');
  ok(gotTest && gotTest.headers['content-encoding'] === 'aes128gcm', '푸시 본문 aes128gcm 암호화');
  ok(gotTest && /^vapid\s+t=/.test(gotTest.headers.authorization || ''), 'VAPID Authorization 헤더 포함', gotTest && gotTest.headers.authorization);
  ok(gotTest && gotTest.bytes > 50, '암호화된 푸시 페이로드 존재', gotTest && gotTest.bytes);

  /* ================= 3. 학생 홈 초기 상태 & 숙제 출제 ================= */
  section('3. 숙제 출제 · 주간 계획');
  let sHome = (await api('GET', '/api/student/home', { token: sToken })).data;
  ok(sHome.today === '2026-12-28' && sHome.weekStart === '2026-12-28' && sHome.plan.days.length === 7, '주간(월~일) 7일 데이터', [sHome.today, sHome.weekStart]);
  ok(sHome.items.length === 4 && sHome.items.some((i) => i.title === '영단어 50개'), '기본 숙제 4개 시드', sHome.items.map((i) => i.title));
  const today = sHome.today;
  const weekEnd = sHome.weekEnd;
  const tomorrow = (() => {
    const d = new Date(today + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  })();

  const addA = await api('POST', '/api/teacher/items', { token: tToken, body: { studentId: minseo.id, title: '테스트 숙제', method: 'photo' } });
  const addB = await api('POST', '/api/teacher/items', { token: tToken, body: { studentId: minseo.id, title: '테스트 영상', method: 'video' } });
  const addC = await api('POST', '/api/teacher/items', { token: tToken, body: { studentId: minseo.id, title: '테스트 숙제 2', method: 'photo' } });
  ok(addA.status === 200 && addB.data.item.method === 'video' && addC.status === 200, '선생님 새 숙제 3개 출제');
  const itemA = addA.data.item;
  const itemB = addB.data.item;
  const itemC = addC.data.item;
  ok((await api('POST', '/api/teacher/items', { token: tToken, body: { studentId: minseo.id, title: '   ', method: 'photo' } })).status === 400, '빈 제목 숙제 400');

  // 요일 배분
  ok((await api('POST', '/api/student/assign', { token: sToken, body: { date: today, itemId: itemA.id } })).status === 200, '오늘에 숙제 A 담기');
  ok((await api('POST', '/api/student/assign', { token: sToken, body: { date: today, itemId: itemB.id } })).status === 200, '오늘에 숙제 B 담기');
  ok((await api('POST', '/api/student/assign', { token: sToken, body: { date: today, itemId: itemC.id } })).status === 200, '오늘에 숙제 C 담기');
  ok((await api('POST', '/api/student/assign', { token: sToken, body: { date: tomorrow, itemId: itemA.id } })).status === 200, '내일에 숙제 A 담기');
  ok((await api('POST', '/api/student/assign/remove', { token: sToken, body: { date: tomorrow, itemId: itemA.id } })).status === 200, '내일에서 숙제 A 빼기');
  ok((await api('POST', '/api/student/assign', { token: sToken, body: { date: '2026-12-27', itemId: itemA.id } })).status === 400, '지난 날/지난 주 날짜 배정 400');
  ok((await api('PUT', '/api/student/due', { token: sToken, body: { date: today, time: '23:59' } })).status === 200, '오늘 마감 시간 23:59로 설정');
  ok((await api('PUT', '/api/student/due', { token: sToken, body: { date: today, time: '25:99' } })).status === 400, '잘못된 마감 시간 400');

  // 자동 균등 분배
  const split = await api('POST', '/api/student/auto-split', { token: sToken });
  ok(split.status === 200 && split.data.count >= 7, '자동 균등 분배 성공', split.data);
  sHome = (await api('GET', '/api/student/home', { token: sToken })).data;
  const placedIds = new Set();
  sHome.plan.days.forEach((d) => d.itemIds.forEach((id) => placedIds.add(id)));
  ok(sHome.items.every((it) => placedIds.has(it.id)), '분배 후 모든 숙제가 최소 하루 배정됨');
  ok(sHome.plan.days.every((d) => d.itemIds.length >= 1), '분배 후 오늘~일요일 모든 날에 숙제 배정됨', sHome.plan.days.map((d) => d.itemIds.length));

  // 오늘은 정확히 A, B, C만 남기기 (자동 분배가 오늘 배정을 다시 계산했으므로 다시 담기)
  for (const id of [itemA.id, itemB.id, itemC.id]) {
    await api('POST', '/api/student/assign', { token: sToken, body: { date: today, itemId: id } });
  }
  const todayDay = sHome.plan.days.find((d) => d.date === today);
  for (const id of todayDay.itemIds) {
    if (![itemA.id, itemB.id, itemC.id].includes(id)) {
      await api('POST', '/api/student/assign/remove', { token: sToken, body: { date: today, itemId: id } });
    }
  }
  sHome = (await api('GET', '/api/student/home', { token: sToken })).data;
  const todayIds = sHome.plan.days.find((d) => d.date === today).itemIds.slice().sort((a, b) => a - b);
  ok(JSON.stringify(todayIds) === JSON.stringify([itemA.id, itemB.id, itemC.id].sort((a, b) => a - b)), '오늘 항목 = A·B·C 로 정리', todayIds);

  // 계획 보내기 (못 담은 숙제 경고 → 강제 전송)
  const addD = await api('POST', '/api/teacher/items', { token: tToken, body: { studentId: minseo.id, title: '남겨둘 숙제', method: 'photo' } });
  const itemD = addD.data.item;
  const planWarn = await api('POST', '/api/student/send-plan', { token: sToken, body: { force: false } });
  ok(planWarn.status === 409 && planWarn.data.code === 'UNPLACED' && planWarn.data.unplaced.includes('남겨둘 숙제'), '못 담은 숙제 있으면 409 UNPLACED', planWarn.data);
  const planSend = await api('POST', '/api/student/send-plan', { token: sToken, body: { force: true } });
  ok(planSend.status === 200 && planSend.data.count > 0, '계획 보내기 성공', planSend.data);
  const board1 = (await api('GET', '/api/teacher/board', { token: tToken })).data;
  const planNotif = board1.notifications.find((n) => n.type === 'plan' && n.studentId === minseo.id);
  ok(!!planNotif && planNotif.text === `민서 학생이 이번 주 숙제 계획을 세웠어요 (총 ${planSend.data.count}건)`, '선생님 알림: 계획 확정 텍스트 정확', planNotif && planNotif.text);
  ok(board1.students.find((s) => s.id === minseo.id).status.key === 'plan', '선생님 현황판 상태: 계획 완료 (아직 인증 전)');
  ok(board1.notifications.every((n) => !('studentGrade' in n) && !('studentLong' in n)), '선생님 알림에 학년 표시 없음');

  // ================= 4. 사진/영상 인증 =================
  section('4. 사진 · 영상 인증 업로드');
  const png = tinyPng();
  const fdPhoto = new FormData();
  fdPhoto.append('itemId', String(itemA.id));
  fdPhoto.append('date', today);
  fdPhoto.append('file', new Blob([png], { type: 'image/png' }), 'test.png');
  fdPhoto.append('thumb', new Blob([png], { type: 'image/png' }), 'thumb.png');
  const subPhoto = await api('POST', '/api/student/submissions', { token: sToken, form: fdPhoto });
  ok(subPhoto.status === 200 && subPhoto.data.submission.id > 0, '사진 인증 제출 성공', subPhoto.data);
  const photoSub = subPhoto.data.submission;
  ok(photoSub.thumbUrl.includes('?t=') && photoSub.fullUrl.includes('/api/media/'), '인증 미디어 URL 발급');

  const fdDup = new FormData();
  fdDup.append('itemId', String(itemA.id));
  fdDup.append('date', today);
  fdDup.append('file', new Blob([png], { type: 'image/png' }), 'test.png');
  ok((await api('POST', '/api/student/submissions', { token: sToken, form: fdDup })).status === 409, '같은 숙제 중복 제출 409');

  // 타입 불일치
  const fdWrong = new FormData();
  fdWrong.append('itemId', String(itemC.id));
  fdWrong.append('date', today);
  fdWrong.append('file', new Blob([Buffer.from('not a video')], { type: 'video/mp4' }), 'wrong.mp4');
  const wrongType = await api('POST', '/api/student/submissions', { token: sToken, form: fdWrong });
  ok(wrongType.status === 400 && wrongType.data.error.includes('사진 인증'), '사진 숙제에 영상 올리면 400', wrongType.data);

  // 영상 제출 → 다시 올리기 → 재제출
  const mp4 = Buffer.from('FAKE-MP4-BYTES-FOR-TEST-0123456789');
  const fdVideo = new FormData();
  fdVideo.append('itemId', String(itemB.id));
  fdVideo.append('date', today);
  fdVideo.append('file', new Blob([mp4], { type: 'video/mp4' }), 'shadowing.mp4');
  fdVideo.append('thumb', new Blob([png], { type: 'image/png' }), 'thumb.png');
  const subVideo = await api('POST', '/api/student/submissions', { token: sToken, form: fdVideo });
  ok(subVideo.status === 200 && subVideo.data.submission.kind === 'video', '영상 인증 제출 성공');
  const videoSub1 = subVideo.data.submission;
  const delVideo = await api('DELETE', `/api/student/submissions/${videoSub1.id}`, { token: sToken });
  ok(delVideo.status === 200, '확인 전 인증은 빼기(다시 올리기) 가능');
  const fdVideo2 = new FormData();
  fdVideo2.append('itemId', String(itemB.id));
  fdVideo2.append('date', today);
  fdVideo2.append('file', new Blob([mp4], { type: 'video/mp4' }), 'shadowing.mp4');
  fdVideo2.append('thumb', new Blob([png], { type: 'image/png' }), 'thumb.png');
  const subVideo2 = await api('POST', '/api/student/submissions', { token: sToken, form: fdVideo2 });
  ok(subVideo2.status === 200, '뺀 뒤 다시 제출 성공');
  const videoSub = subVideo2.data.submission;

  // 학생 홈 반영
  sHome = (await api('GET', '/api/student/home', { token: sToken })).data;
  const tdA = sHome.todayData.items.find((i) => i.id === itemA.id);
  const tdB = sHome.todayData.items.find((i) => i.id === itemB.id);
  const tdC = sHome.todayData.items.find((i) => i.id === itemC.id);
  ok(tdA.sub && tdA.sub.id === photoSub.id && !tdA.review, '학생 화면: A 인증 보냄 · 확인 중');
  ok(tdB.sub && tdB.sub.kind === 'video', '학생 화면: B 영상 인증 보냄');
  ok(tdC.sub === null, '학생 화면: C 아직 인증 전');
  ok(sHome.records.stats.subs === 2, '이번 주 인증 2건 집계', sHome.records.stats);

  // 선생님 알림/대기
  const board2 = (await api('GET', '/api/teacher/board', { token: tToken })).data;
  const subNotifs = board2.notifications.filter((n) => n.type === 'sub');
  ok(subNotifs.some((n) => n.text === '민서 학생이 테스트 숙제 인증을 보냈어요.'), '선생님 알림: "민서 학생이 테스트 숙제 인증을 보냈어요."');
  ok(subNotifs.some((n) => n.text === '민서 학생이 테스트 영상 인증을 보냈어요.'), '선생님 알림: "민서 학생이 테스트 영상 인증을 보냈어요."');
  const ms = board2.students.find((s) => s.id === minseo.id);
  ok(ms.status.subCount === 2 && ms.status.itemCount === 3 && ms.status.pending === 2 && ms.status.key === 'wait', '현황판: 3건 중 2건 인증, 대기 2건', ms.status);
  const check1 = (await api('GET', '/api/teacher/check', { token: tToken })).data;
  ok(check1.pending.length === 2 && check1.pending.some((p) => p.id === photoSub.id), '인증 확인 대기 목록 2건');
  ok(check1.pending.every((p) => !('grade' in p.student) && !('long' in p.student)), '인증 확인 대기 응답에 학년 표시 없음');
  ok(check1.itemsByStudent.every((s) => !('grade' in s)), '출제 목록 응답에 학년 없음');

  // 미디어 접근 제어
  const mediaTeacher = await api('GET', photoSub.fullUrl.replace(BASE, ''), { token: tToken });
  ok(mediaTeacher.status === 200 && Buffer.compare(mediaTeacher.data, png) === 0 && mediaTeacher.ct.includes('image/png'), '선생님: 인증 원본 사진 조회 200 (바이트 일치)');
  const mediaStudent = await api('GET', photoSub.thumbUrl.replace(BASE, ''), { token: sToken });
  ok(mediaStudent.status === 200 && Buffer.compare(mediaStudent.data, png) === 0, '학생 본인: 인증 썸네일 조회 200');
  const mediaParent = await api('GET', `${photoSub.fullUrl.replace(BASE, '').split('?')[0]}?t=${pToken}`);
  ok(mediaParent.status === 200, '학부모(본인 자녀): ?t= 토큰으로 인증 조회 200');
  const mediaNoAuth = await api('GET', photoSub.fullUrl.replace(BASE, '').split('?')[0]);
  ok(mediaNoAuth.status === 401, '토큰 없이 인증 사진 접근 401');
  const mediaOtherStudent = await api('GET', photoSub.fullUrl.replace(BASE, ''), { token: jToken });
  ok(mediaOtherStudent.status === 403, '다른 학생 토큰으로 인증 사진 접근 403');

  // ================= 5. 학부모 읽기 전용 홈 =================
  section('5. 학부모 화면 (보기 전용)');
  let pHome = (await api('GET', '/api/parent/home', { token: pToken })).data;
  ok(pHome.student.name === '민서' && pHome.student.id === minseo.id, '학부모 홈: 본인 자녀 민서만');
  ok(pHome.history.length === 2 && pHome.history.every((h) => h.confirmed === false), '학부모 홈: 최근 인증 2건 (확인 중)');
  ok(pHome.summary.total >= 3 && pHome.summary.done === 2, '학부모 홈: 이번 주 제출 2건 집계', pHome.summary);
  const parentToday = pHome.days.find((d) => d.date === today);
  ok(parentToday.items.find((i) => i.id === itemA.id).status === 'wait' && parentToday.items.find((i) => i.id === itemC.id).status === 'todo', '학부모 요일별: 확인 중 / 예정 상태');
  ok(pHome.days.every((d) => typeof d.due === 'string' && d.due.length === 5), '학부모 요일별: 마감 시간 포함');

  // ================= 6. 선생님 확인 · 한 줄 피드백 =================
  section('6. 선생님 확인 · 피드백');
  const confirm = await api('POST', `/api/teacher/submissions/${photoSub.id}/confirm`, { token: tToken, body: { feedback: '스펠링이 깔끔해요!' } });
  ok(confirm.status === 200 && confirm.data.review.feedback === '스펠링이 깔끔해요!', '확인 완료 + 한 줄 피드백 저장');
  sHome = (await api('GET', '/api/student/home', { token: sToken })).data;
  const tdA2 = sHome.todayData.items.find((i) => i.id === itemA.id);
  ok(tdA2.review && tdA2.review.feedback === '스펠링이 깔끔해요!', '학생 화면: 쌤 한마디 표시');
  const confirmNotif = sHome.notifications.find((n) => n.type === 'confirm');
  ok(!!confirmNotif && confirmNotif.text === '쌤이 테스트 숙제 인증을 확인했어요. “스펠링이 깔끔해요!”', '학생 알림: 확인 완료 텍스트', confirmNotif && confirmNotif.text);
  const dismiss = await api('POST', `/api/student/notifications/${confirmNotif.id}/read`, { token: sToken });
  ok(dismiss.status === 200, '학생 알림 확인(닫기)');
  sHome = (await api('GET', '/api/student/home', { token: sToken })).data;
  ok(sHome.notifications.find((n) => n.id === confirmNotif.id).read === true, '닫은 알림은 읽음 처리');
  ok((await api('DELETE', `/api/student/submissions/${photoSub.id}`, { token: sToken })).status === 409, '확인 완료된 인증은 뺄 수 없음 409');
  const check2 = (await api('GET', '/api/teacher/check', { token: tToken })).data;
  ok(check2.done.some((d) => d.id === photoSub.id && d.feedback === '스펠링이 깔끔해요!') && !check2.pending.some((p) => p.id === photoSub.id), '확인 완료 목록으로 이동');
  ok(check2.done.every((d) => !('grade' in d.student) && !('long' in d.student)), '확인 완료 목록 응답에 학년 표시 없음');
  pHome = (await api('GET', '/api/parent/home', { token: pToken })).data;
  const phA = pHome.history.find((h) => h.submissionId === photoSub.id);
  ok(phA && phA.confirmed === true && phA.feedback === '스펠링이 깔끔해요!', '학부모 홈: 확인 완료 + 피드백 반영');

  // ================= 7. 웹 푸시 발송 기록 (지금까지) =================
  section('7. 웹 푸시 발송 확인');
  const teacherPushes = await waitFor(() => {
    const list = receivedPush.filter((r) => r.url === '/teacher');
    return list.length >= 5 ? list : null; // 테스트 + 계획 + 인증 3건
  }, 4000);
  ok(!!teacherPushes, '선생님 기기로 계획·인증 푸시 도착', receivedPush.filter((r) => r.url === '/teacher').length);
  const studentPushes = await waitFor(() => {
    const list = receivedPush.filter((r) => r.url === '/student');
    return list.length >= 1 ? list : null;
  }, 4000);
  ok(!!studentPushes, '학생 기기로 확인 완료 푸시 도착', receivedPush.filter((r) => r.url === '/student').length);
  const dbRO = new Database(path.join(DATA_DIR, 'app.db'), { readonly: true });
  const sentLogs = dbRO.prepare("SELECT COUNT(*) AS n FROM push_logs WHERE status = 'sent'").get().n;
  const failedLogs = dbRO.prepare("SELECT COUNT(*) AS n FROM push_logs WHERE status = 'failed'").get().n;
  ok(sentLogs >= receivedPush.length && failedLogs >= 1, 'push_logs: 성공·실패 기록 남음', { sentLogs, failedLogs, received: receivedPush.length });
  dbRO.close();

  // ================= 8. 미제출 스케줄러 =================
  section('8. 마감 경과 미제출 알림 (1초 주기 테스트)');
  ok((await api('PUT', '/api/student/due', { token: sToken, body: { date: today, time: '00:00' } })).status === 200, '마감 시간을 지난 시각(00:00)으로 변경');
  const missedStudent = await waitFor(async () => {
    const h = (await api('GET', '/api/student/home', { token: sToken })).data;
    return h.notifications.find((n) => n.type === 'missed') || null;
  }, 6000);
  ok(!!missedStudent && missedStudent.text === '오늘 해야 할 숙제가 마무리되지 않았어요.', '학생 푸시/알림: "오늘 해야 할 숙제가 마무리되지 않았어요."', missedStudent);
  const missedTeacher = await waitFor(async () => {
    const b = (await api('GET', '/api/teacher/board', { token: tToken })).data;
    return b.notifications.find((n) => n.type === 'missed' && n.studentId === minseo.id) || null;
  }, 6000);
  ok(!!missedTeacher && missedTeacher.text === '민서 학생이 오늘 해야 할 숙제를 하지 않았어요.', '선생님 알림: "민서 학생이 오늘 해야 할 숙제를 하지 않았어요."', missedTeacher);
  ok(missedTeacher && missedTeacher.action === 'recommend', '선생님 미제출 알림에 원클릭 권고 동작 연결');

  await sleep(2600); // 두 번 더 지켜도 중복 발송 없어야 함
  const sAfterTicks = (await api('GET', '/api/student/home', { token: sToken })).data;
  const bAfterTicks = (await api('GET', '/api/teacher/board', { token: tToken })).data;
  ok(sAfterTicks.notifications.filter((n) => n.type === 'missed').length === 1, '같은 날 미제출 알림 중복 없음 (학생)');
  ok(bAfterTicks.notifications.filter((n) => n.type === 'missed' && n.studentId === minseo.id).length === 1, '같은 날 미제출 알림 중복 없음 (선생님)');
  ok(bAfterTicks.notifications.every((n) => !(n.type === 'missed' && n.studentId !== minseo.id)), '오늘 배정 없는 다른 학생에게는 미제출 알림 없음');
  const ms2 = bAfterTicks.students.find((s) => s.id === minseo.id);
  ok(ms2.status.key === 'miss' && ms2.status.label === '미제출' && ms2.status.past === true, '현황판 오늘 상태: 미제출', ms2.status);
  const pAfterDue = (await api('GET', '/api/parent/home', { token: pToken })).data;
  const pToday = pAfterDue.days.find((d) => d.date === today);
  ok(pToday.items.find((i) => i.id === itemC.id).status === 'miss' && pAfterDue.summary.miss === 1, '학부모 홈: 마감 지난 미인증 C → 미제출 1건');

  // 미제출 푸시 도착
  const gotMissPush = await waitFor(() => {
    const t = receivedPush.filter((r) => r.url === '/teacher').length;
    const s = receivedPush.filter((r) => r.url === '/student').length;
    return t >= 6 && s >= 2 ? { t, s } : null;
  }, 4000);
  ok(!!gotMissPush, '미제출 푸시: 학생·선생님 기기 모두 도착', gotMissPush);

  // ================= 9. 선생님 원클릭 숙제 권고 (3가지 톤) =================
  section('9. 숙제 권고 보내기 (톤)');
  const rec = await api('POST', `/api/teacher/students/${minseo.id}/recommend`, { token: tToken, body: { tone: 'exam' } });
  ok(rec.status === 200 && rec.data.text === '오늘 계획분만 마무리하고 쉬세요.', '수험생 톤 권고 발송 텍스트 정확', rec.data);
  sHome = (await api('GET', '/api/student/home', { token: sToken })).data;
  const recNotif = sHome.notifications.find((n) => n.type === 'recommend');
  ok(recNotif && recNotif.text === '오늘 계획분만 마무리하고 쉬세요.' && recNotif.tone === 'exam' && !recNotif.read, '학생 화면 배너: 쌤의 숙제 권고 · 수험생');
  const board3 = (await api('GET', '/api/teacher/board', { token: tToken })).data;
  ok(board3.notifications.find((n) => n.id === missedTeacher.id).read === true, '권고를 보내면 미제출 알림은 읽음 처리');
  const ms3 = board3.students.find((s) => s.id === minseo.id);
  ok(!!ms3.recAt, '학생 카드에 오늘 권고 보낸 시각 표시');
  for (const tone of ['warm', 'light']) {
    const r = await api('POST', `/api/teacher/students/${minseo.id}/recommend`, { token: tToken, body: { tone } });
    ok(r.status === 200 && r.data.text === { warm: '오늘 계획한 숙제 마무리해 주세요.', light: '오늘 숙제 체크! 인증 올려 주세요.' }[tone], `${tone} 톤 텍스트 정확`);
  }
  const gotRecPush = await waitFor(() => receivedPush.filter((r) => r.url === '/student').length >= 5, 4000);
  ok(!!gotRecPush, '권고 푸시 학생 기기 도착');

  // 남은 숙제 인증 → 미제출 알림 내려감
  const fdC = new FormData();
  fdC.append('itemId', String(itemC.id));
  fdC.append('date', today);
  fdC.append('file', new Blob([png], { type: 'image/png' }), 'c.png');
  const subC = await api('POST', '/api/student/submissions', { token: sToken, form: fdC });
  ok(subC.status === 200, '남은 숙제 C 인증 제출');
  sHome = (await api('GET', '/api/student/home', { token: sToken })).data;
  ok(sHome.notifications.filter((n) => n.type === 'missed').every((n) => n.read === true), '오늘 숙제를 다 인증하면 미제출 알림이 내려감(학생)');
  const board4 = (await api('GET', '/api/teacher/board', { token: tToken })).data;
  ok(board4.notifications.filter((n) => n.type === 'missed').every((n) => n.read === true), '오늘 숙제를 다 인증하면 미제출 알림이 내려감(선생님)');
  const ms4 = board4.students.find((s) => s.id === minseo.id);
  ok(ms4.status.key === 'wait' && ms4.status.subCount === 3 && ms4.status.unsub === 0, '현황판: 3/3 인증 · 확인 대기', ms4.status);

  // ================= 10. 이름 수정 · 코드 재발급 · 숙제 삭제 =================
  section('10. 이름 수정 · 초대 코드 재발급 · 숙제 삭제');
  const ren = await api('POST', `/api/teacher/students/${minseo.id}/rename`, { token: tToken, body: { name: '민서짱' } });
  ok(ren.status === 200 && ren.data.student.name === '민서짱', '학생 이름 수정');
  sHome = (await api('GET', '/api/student/home', { token: sToken })).data;
  ok(sHome.student.name === '민서짱', '이름 변경이 학생 화면에 바로 반영');
  ok((await api('POST', `/api/teacher/students/${minseo.id}/rename`, { token: tToken, body: { name: '   ' } })).status === 400, '빈 이름 400');
  await api('POST', `/api/teacher/students/${minseo.id}/rename`, { token: tToken, body: { name: '민서' } });

  const regenStu = await api('POST', `/api/teacher/students/${jiwoo.id}/regenerate-code`, { token: tToken, body: { kind: 'student' } });
  ok(regenStu.status === 200 && /^JW-\d{4}$/.test(regenStu.data.code) && regenStu.data.code !== 'JW-7315', '지우 학생 코드 재발급', regenStu.data);
  ok((await api('POST', '/api/auth/login', { body: { code: 'JW-7315' } })).status === 401, '예전 학생 코드는 401');
  const newStuLogin = await api('POST', '/api/auth/login', { body: { code: regenStu.data.code } });
  ok(newStuLogin.status === 200 && newStuLogin.data.role === 'student' && newStuLogin.data.student.name === '지우', '새 학생 코드로 로그인 성공');
  const regenParent = await api('POST', `/api/teacher/students/${jiwoo.id}/regenerate-code`, { token: tToken, body: { kind: 'parent' } });
  ok(regenParent.status === 200 && /^P-JW-\d{4}$/.test(regenParent.data.code) && regenParent.data.code !== 'P-JW-7315', '지우 학부모 코드 재발급', regenParent.data);
  ok((await api('POST', '/api/auth/login', { body: { code: 'P-JW-7315' } })).status === 401, '예전 학부모 코드는 401');
  ok((await api('POST', '/api/auth/login', { body: { code: regenParent.data.code } })).data.role === 'parent', '새 학부모 코드로 로그인 성공');
  ok((await api('POST', '/api/auth/login', { body: { code: 'MS-4821' } })).status === 200, '다른 학생 코드는 그대로 동작');

  const delItem = await api('DELETE', `/api/teacher/items/${itemD.id}`, { token: tToken });
  ok(delItem.status === 200, '숙제 삭제');
  const check3 = (await api('GET', '/api/teacher/check', { token: tToken })).data;
  ok(!check3.itemsByStudent.find((s) => s.id === minseo.id).items.some((it) => it.id === itemD.id), '삭제한 숙제가 목록에서 사라짐');
  ok(check3.itemsByStudent.find((s) => s.id === minseo.id).items.find((it) => it.id === itemA.id).days.includes(0), '배정된 요일(월=0) 표시');

  // 잘못된 토큰 · 로그아웃
  ok((await api('GET', '/api/me', { token: 'bad-token' })).status === 401, '잘못된 토큰 401');
  const out = await api('POST', '/api/auth/logout', { token: tToken });
  ok(out.status === 200 && (await api('GET', '/api/me', { token: tToken })).status === 401, '로그아웃 후 토큰 무효화');

  // ================= 11. 서버 로그 확인 =================
  section('11. 서버 로그');
  const errorLogs = serverLogs.filter((l) => /처리되지 않은 오류|Unhandled|TypeError|ReferenceError|SyntaxError|UnhandledPromise/.test(l));
  ok(errorLogs.length === 0, '서버 처리되지 않은 오류 0건', errorLogs);
  const errStderr = serverLogs.filter((l) => l.startsWith('[err]'));
  ok(errStderr.length === 0, '서버 stderr 0건', errStderr);
} catch (err) {
  failures.push('테스트 중단: ' + (err && err.stack ? err.stack : err));
  console.error('\n!! 테스트 중단:', err);
} finally {
  server.kill('SIGTERM');
  await new Promise((r) => mockPush.close(r));
  await sleep(200);
  console.log('\n================ 결과 ================');
  console.log(`통과 ${passed} · 실패 ${failures.length}`);
  if (failures.length) {
    console.log('실패 목록:');
    failures.forEach((f) => console.log(' - ' + f));
    console.log('\n--- 서버 로그 ---');
    console.log(serverLogs.join('\n'));
    exitCode = 1;
  } else {
    console.log('모든 테스트 통과 🎉');
  }
  process.exit(exitCode);
}
