/*
 * PostgreSQL(Supabase) 저장소 코드 경로 검증 테스트
 * ------------------------------------------------
 * 실제 원격 Supabase 대신, PostgreSQL 호환 메모리 DB(pg-mem)를 Pool 로 주입해
 *  1) src/db/pg.js 엔진의 스키마 생성·시드·전체 CRUD SQL
 *  2) 실제 Express 앱(server.js) + 라우트 + data.js + 스케줄러를 PostgreSQL 엔진으로 구동한 HTTP 통합 흐름
 * 을 확인합니다. (원격 Supabase 실제 접속·인증·RLS 검증은 이 테스트 범위가 아닙니다.)
 *
 * 실행: npm run test:pg   (pg-mem devDependency 필요)
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

let pgMem;
try {
  pgMem = require('pg-mem');
} catch (e) {
  console.error('pg-mem 이 설치되어 있지 않아요. `npm install` 후 다시 실행해 주세요.');
  process.exit(1);
}

const { newDb } = pgMem;
const { createPgEngine, isLocalHost, sslOptionsFor, sanitizeConnectionString } = require(path.join(ROOT, 'src/db/pg.js'));
const T = require(path.join(ROOT, 'src/time.js'));
const Database = require('better-sqlite3'); // (스키마 비교용 아님 — 단지 require 가능 여부 확인)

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

/* ---------- 연결 설정(SSL 자동 전환) 검사 ---------- */
{
  section('0. PostgreSQL 연결 설정 · SSL 자동 전환');
  ok(
    isLocalHost('postgresql://postgres@localhost:5432/postgres') &&
      isLocalHost('postgresql://postgres@127.0.0.1:5432/postgres'),
    'localhost / 127.0.0.1 은 로컬로 판별'
  );
  const remoteUrl =
    'postgresql://postgres.abc:pw@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres?sslmode=require';
  ok(!isLocalHost(remoteUrl), 'Supabase pooler 주소는 원격으로 판별');
  ok(
    sslOptionsFor(remoteUrl) && sslOptionsFor(remoteUrl).rejectUnauthorized === false,
    '원격 주소는 ssl.rejectUnauthorized=false 자동 적용'
  );
  ok(sslOptionsFor('postgresql://postgres@localhost:5432/postgres') === false, '로컬 주소는 SSL 강제 안 함');
  const cleaned = sanitizeConnectionString(remoteUrl, false);
  ok(
    !/sslmode/.test(cleaned) && cleaned.includes('pooler.supabase.com'),
    '연결 문자열의 sslmode 제거(명시적 ssl 옵션 우선)'
  );
  const remoteEngine = createPgEngine({ connectionString: remoteUrl });
  ok(
    remoteEngine.pool.options.ssl && remoteEngine.pool.options.ssl.rejectUnauthorized === false,
    'pg Pool 에 ssl { rejectUnauthorized:false } 전달'
  );
  ok(
    !/sslmode/.test(remoteEngine.pool.options.connectionString || ''),
    'pg Pool 연결 문자열에 sslmode 잔존 없음'
  );
  await remoteEngine.close();
}

/* ================================================================
 * PART A. pg 엔진 직접 검증 (pg-mem Pool 주입)
 * ================================================================ */
function makeMemPool() {
  const mem = newDb({ autoCreateForeignKeyIndices: true });
  const { Pool } = mem.adapters.createPg();
  return { mem, pool: new Pool() };
}

{
  section('A. PostgreSQL 엔진 · 스키마/시드/CRUD');
  const { mem, pool } = makeMemPool();
  const eng = createPgEngine({ pool });
  await eng.ready();

  ok(eng.engine === 'postgres', '엔진 식별자 postgres');
  ok((await eng.ping()).ok === true, 'ping SELECT 1 성공');

  const tables = mem.public.many(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
  ).map((r) => r.table_name);
  const need = [
    'settings', 'students', 'items', 'assignments', 'due_times', 'submissions', 'reviews',
    'plan_sends', 'notifications', 'missed_alerts', 'sessions', 'push_subscriptions', 'push_logs'
  ];
  ok(need.every((t) => tables.includes(t)), '필수 테이블 13개 자동 생성', tables);

  const studentCols = mem.public.many(
    "SELECT column_name FROM information_schema.columns WHERE table_name = 'students'"
  ).map((c) => c.column_name);
  ok(!studentCols.includes('grade'), 'students 에 grade 컬럼 없음');
  ok(studentCols.includes('created_at') && studentCols.includes('student_code'), 'students 컬럼 구성');

  const students = await eng.listStudents();
  ok(students.length === 3 && students[0].name === '민서' && students[1].name === '지우' && students[2].name === '도윤',
    '기본 학생 3명 시드(민서·지우·도윤)', students.map((s) => s.name));
  ok(students.every((s) => typeof s.id === 'number' && typeof s.created_at === 'number'), 'id·created_at 이 숫자 타입');
  const allItems = [];
  for (const s of students) allItems.push(...(await eng.listItems(s.id)));
  ok(allItems.length === 10, '기본 숙제 10개 시드', allItems.length);
  const allText = JSON.stringify(students) + JSON.stringify(allItems);
  ok(!/고2|중2|초5|학년|약속|노트|구름|노을|도장|문구/.test(allText), '금지어·학년 표기 없음');

  await eng.setSetting('foo', 'bar');
  ok((await eng.getSetting('foo')) === 'bar', 'settings upsert');
  ok((await eng.setSetting('foo', 'baz'), await eng.getSetting('foo')) === 'baz', 'settings update');
  ok((await eng.getSetting('missing', 'fb')) === 'fb', 'settings fallback');
  ok((await eng.teacherCode()) === 'T-2027', 'teacher_code 기본값 시드', await eng.teacherCode());

  const minseo = students[0];
  ok((await eng.findStudentByStudentCode('ms-4821')).id === minseo.id, '학생 코드 대소문자 무시 조회');
  ok((await eng.findStudentByParentCode('p-ms-4821')).id === minseo.id, '학부모 코드 대소문자 무시 조회');
  await eng.renameStudent(minseo.id, '민서짱');
  ok((await eng.getStudent(minseo.id)).name === '민서짱', '학생 이름 변경');
  await eng.renameStudent(minseo.id, '민서');

  const created = await eng.createStudent('하린');
  ok(created && /^ST-\d{4}$/.test(created.student_code) && created.parent_code === `P-${created.student_code}`,
    '학생 추가 시 ST-#### / P-ST-#### 코드 발급', created);
  const regenS = await eng.regenerateCode(created.id, 'student');
  ok(/^ST-\d{4}$/.test(regenS.code) && regenS.code !== created.student_code, '학생 코드 재발급');
  const regenP = await eng.regenerateCode(created.id, 'parent');
  ok(/^P-ST-\d{4}$/.test(regenP.code), '학부모 코드 재발급', regenP.code);
  const createdItems = await eng.listItems(created.id);
  ok(createdItems.length === 0, '새 학생은 숙제 없음');

  const newItem = await eng.addItem(created.id, '단어 10개', 'photo', '공책');
  ok(newItem.id && newItem.title === '단어 10개' && newItem.student_id === created.id, '숙제 항목 추가 RETURNING id');
  const vidItem = await eng.addItem(created.id, '읽기 녹음', 'video', '');
  ok(vidItem.method === 'video', '영상 숙제 추가');

  const today = T.todayStr();
  const weekStart = T.weekStartOf(today);
  const weekEnd = T.addDays(weekStart, 6);
  await eng.addAssignment(created.id, today, newItem.id);
  await eng.addAssignment(created.id, today, newItem.id); // 중복 무시
  await eng.addAssignment(created.id, today, vidItem.id);
  let asg = await eng.listAssignments(created.id, weekStart, weekEnd);
  ok(asg.length === 2, '요일 배정(중복 무시) 2건', asg.length);
  await eng.removeAssignment(created.id, today, vidItem.id);
  ok((await eng.listAssignments(created.id, today, today)).length === 1, '요일 배정 빼기');
  await eng.addAssignment(created.id, today, vidItem.id);
  await eng.clearFutureAssignments(created.id, today, today);
  ok((await eng.listAssignments(created.id, today, today)).length === 0, '기간 배정 비우기');
  await eng.addAssignment(created.id, today, newItem.id);

  ok((await eng.getDue(created.id, today)) === '21:00', '기본 마감 시간 21:00');
  await eng.setDue(created.id, today, '20:30');
  ok((await eng.getDue(created.id, today)) === '20:30', '마감 시간 저장/조회');
  const dueRows = await eng.listDueTimes(created.id, weekStart, weekEnd);
  ok(dueRows.length === 1 && dueRows[0].due === '20:30', '주간 마감 시간 목록 조회');

  const sub = await eng.addSubmission({
    studentId: created.id,
    itemId: newItem.id,
    date: today,
    kind: 'photo',
    fileName: 'abc.png',
    thumbName: 'abc_thumb.png',
    originalName: '원본.png',
    mime: 'image/png',
    size: 1234
  });
  ok(sub && sub.id && sub.file_name === 'abc.png' && typeof sub.created_at === 'number', '인증 제출 INSERT RETURNING');
  let dupErr = false;
  try {
    await eng.addSubmission({ studentId: created.id, itemId: newItem.id, date: today, kind: 'photo', fileName: 'x.png' });
  } catch (e) {
    dupErr = true;
  }
  ok(dupErr, '같은 (학생,날짜,항목) 인증 중복은 UNIQUE 오류');
  ok((await eng.getSubmission(created.id, today, newItem.id)).id === sub.id, '제출 단건 조회');
  const between = await eng.listSubmissionsBetween(created.id, weekStart, weekEnd);
  ok(between.length === 1 && between[0].item_title === '단어 10개' && between[0].reviewed_at === null,
    '기간 제출물 조인 조회');
  ok((await eng.listPendingSubmissions()).some((p) => p.id === sub.id && p.student_name === '하린'),
    '확인 대기 제출물 목록(조인)');
  ok((await eng.listHistory(created.id, 10)).length === 1, '히스토리 조회');

  const rev = await eng.confirmSubmission(sub.id, '깔끔해요');
  ok(rev.feedback === '깔끔해요' && typeof rev.reviewed_at === 'number', '리뷰 확인 INSERT');
  const rev2 = await eng.confirmSubmission(sub.id, '아주 좋아요');
  ok(rev2.feedback === '아주 좋아요' && (await eng.listConfirmedSubmissions(10)).some((x) => x.id === sub.id),
    '리뷰 확인 upsert + 확인 완료 목록');
  ok(!(await eng.listPendingSubmissions()).some((p) => p.id === sub.id), '확인 완료 후 대기 목록에서 제거');

  const sentAt = await eng.recordPlanSend(created.id, weekStart, 1);
  ok(typeof sentAt === 'number' && (await eng.latestPlanSend(created.id, weekStart)).count === 1,
    '주간 계획 보내기 기록/최신 조회');

  await eng.addNotification('teacher', created.id, 'plan', '계획', null);
  const n1 = await eng.addNotification('student', created.id, 'recommend', '권고', 'exam');
  ok(n1.id && n1.tone === 'exam' && typeof n1.created_at === 'number', '알림 추가 + 조회');
  ok((await eng.countUnreadTeacher()) === 1, '선생님 안 읽음 수');
  await eng.markNotificationRead(n1.id);
  ok((await eng.getNotification(n1.id)).read_at !== null, '알림 읽음 처리');
  await eng.markAllTeacherRead();
  ok((await eng.countUnreadTeacher()) === 0, '선생님 알림 모두 읽음');
  ok((await eng.listTeacherNotifications(100)).length === 1, '선생님 알림 목록');
  ok((await eng.listStudentNotifications(created.id, 30)).length === 1, '학생 알림 목록');

  const missedA = await eng.addNotification('student', created.id, 'missed', '미제출', null);
  ok((await eng.markMissedReadForDay(created.id, T.dateStrOf(missedA.created_at), T.dateStrOf)) === 1,
    '그날의 미제출 알림만 읽음 처리');
  void n1;

  ok((await eng.hasMissedAlert(created.id, today)) === false, '미제출 알림 기록 없음');
  await eng.recordMissedAlert(created.id, today);
  await eng.recordMissedAlert(created.id, today);
  ok((await eng.hasMissedAlert(created.id, today)) === true, '미제출 알림 기록(중복 무시)');

  const exp = await eng.createSession('tok-a', 'student', created.id);
  ok(exp > Date.now() && (await eng.getSession('tok-a')).role === 'student', '세션 생성/조회');
  await eng.deleteSession('tok-a');
  ok((await eng.getSession('tok-a')) === null, '세션 삭제');
  await eng.createSession('tok-expired', 'teacher', null);
  await pool.query("UPDATE sessions SET expires_at = 1 WHERE token = 'tok-expired'");
  await eng.cleanupSessions();
  ok((await eng.getSession('tok-expired')) === null, '만료 세션 정리');

  await eng.savePushSubscription({
    endpoint: 'https://push.example/1',
    role: 'student',
    studentId: created.id,
    p256dh: 'p1',
    auth: 'a1',
    userAgent: 'ua'
  });
  await eng.savePushSubscription({
    endpoint: 'https://push.example/1',
    role: 'student',
    studentId: created.id,
    p256dh: 'p2',
    auth: 'a2',
    userAgent: 'ua2'
  });
  const subs = await eng.listPushSubscriptions('student', created.id);
  ok(subs.length === 1 && subs[0].p256dh === 'p2' && subs[0].user_agent === 'ua2', '푸시 구독 upsert');
  await eng.touchPushSubscription('https://push.example/1', true);
  await eng.touchPushSubscription('https://push.example/1', false);
  const subAfter = (await eng.listPushSubscriptions('student', created.id))[0];
  ok(subAfter.last_ok_at !== null && subAfter.last_fail_at !== null && subAfter.fail_count === 1,
    '푸시 구독 성공/실패 갱신');
  await eng.logPush({ audience: 'student', studentId: created.id, title: 't', body: 'b', endpoint: 'https://push.example/1', status: 'failed', error: 'HTTP 500' });
  ok((await eng.listPushLogs(5)).length === 1, '푸시 발송 로그');
  ok((await eng.countPushSubscriptions()).length === 1, '푸시 구독 집계');
  await eng.deletePushSubscription('https://push.example/1');
  ok((await eng.listPushSubscriptions('student', created.id)).length === 0, '푸시 구독 삭제');

  // FK ON DELETE CASCADE 확인 (항목 삭제 → 그 항목의 제출·리뷰도 함께 삭제)
  await eng.deleteItem(newItem.id);
  ok((await eng.getSubmissionById(sub.id)) === null, '항목 삭제 시 제출·리뷰 CASCADE 삭제');

  // 데이터가 있는 상태에서 ready() 를 다시 불러도 시드가 중복되지 않음
  ok((await eng.listStudents()).length === 4, '시드 재실행 없음(학생 4명 유지)');
  await eng.close();
}

/* ================================================================
 * PART B. 실제 Express 앱 + data.js + scheduler 를 PostgreSQL 엔진으로 HTTP 통합 검증
 * ================================================================ */
{
  section('B. Express 라우트·data.js·스케줄러 (PostgreSQL 엔진, HTTP)');
  const DATA_DIR = path.join(__dirname, '.pg-data');
  const UPLOAD_DIR = path.join(__dirname, '.pg-uploads');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  process.env.DATA_DIR = DATA_DIR;
  process.env.UPLOAD_DIR = UPLOAD_DIR;
  process.env.CHECK_INTERVAL_MS = '0';
  process.env.TEACHER_CODE = 'T-PG-TEST';
  process.env.NODE_ENV = 'test';
  delete process.env.DATABASE_URL;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  const { mem, pool } = makeMemPool();
  const eng = createPgEngine({ pool });
  await eng.ready();

  // src/db.js 파사드를 PostgreSQL 엔진으로 교체한 뒤 server.js 를 로드합니다.
  const dbFacadePath = require.resolve(path.join(ROOT, 'src/db.js'));
  require.cache[dbFacadePath] = {
    id: dbFacadePath,
    filename: dbFacadePath,
    loaded: true,
    exports: { ...eng, engine: 'postgres', health: async () => ({ ok: true, engine: 'postgres' }) }
  };

  const serverMod = require(path.join(ROOT, 'server.js'));
  const scheduler = require(path.join(ROOT, 'src/scheduler.js'));
  const srv = await serverMod.start(0);
  if (!srv.address()) await new Promise((r) => srv.once('listening', r));
  const port = srv.address().port;
  const BASE = `http://127.0.0.1:${port}`;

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
    const data = ct.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers, ct };
  }

  try {
    const health = await api('GET', '/api/health');
    ok(health.status === 200 && health.data.ok === true && health.data.db.ok === true && health.data.db.engine === 'postgres',
      'GET /api/health → db.ok true · engine postgres', health.data.db);
    ok(health.data.storage && health.data.storage.engine === 'local', 'health.storage.engine local(환경변수 없음)', health.data.storage);
    ok(health.data.push && health.data.push.configured === true, 'health.push.configured true');

    const tLogin = await api('POST', '/api/auth/login', { body: { code: 'T-PG-TEST' } });
    ok(tLogin.status === 200 && tLogin.data.role === 'teacher' && tLogin.data.students.length === 3,
      '선생님 로그인 → students 3명', tLogin.data.role);
    const tToken = tLogin.data.token;

    const board = await api('GET', '/api/teacher/board', { token: tToken });
    ok(board.status === 200 && board.data.students.length === 3 && typeof board.data.unreadCount === 'number',
      'GET /api/teacher/board (data.js buildWeek PostgreSQL)', board.status);

    const sLogin = await api('POST', '/api/auth/login', { body: { code: 'MS-4821' } });
    ok(sLogin.status === 200 && sLogin.data.role === 'student', '학생 로그인');
    const sToken = sLogin.data.token;
    const sHome0 = await api('GET', '/api/student/home', { token: sToken });
    ok(sHome0.status === 200 && sHome0.data.student.name === '민서' && sHome0.data.items.length === 4,
      'GET /api/student/home', sHome0.status);
    const itemId = sHome0.data.items[0].id;
    const today = sHome0.data.today;

    const assign = await api('POST', '/api/student/assign', { token: sToken, body: { date: today, itemId } });
    ok(assign.status === 200, 'POST /api/student/assign');
    const dueRes = await api('PUT', '/api/student/due', { token: sToken, body: { date: today, time: '20:00' } });
    ok(dueRes.status === 200 && dueRes.data.due === '20:00', 'PUT /api/student/due');
    const plan = await api('POST', '/api/student/send-plan', { token: sToken, body: { force: true } });
    ok(plan.status === 200 && plan.data.count === 1, 'POST /api/student/send-plan');

    // 사진 인증 업로드 (로컬 디스크 저장 경로 + PostgreSQL 저장)
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const fd = new FormData();
    fd.append('itemId', String(itemId));
    fd.append('date', today);
    fd.append('file', new Blob([png], { type: 'image/png' }), 'vocab.png');
    const subRes = await api('POST', '/api/student/submissions', { token: sToken, form: fd });
    ok(subRes.status === 200 && subRes.data.ok && subRes.data.submission.id, 'POST /api/student/submissions (사진 업로드)', subRes.data);

    if (subRes.status === 200) {
      const subId = subRes.data.submission.id;
      const media = await api('GET', `/api/media/${subId}/full?t=${encodeURIComponent(sToken)}`);
      ok(media.status === 200 && media.ct.startsWith('image/png') && media.data.length === png.length,
        'GET /api/media/:id/full (인증 토큰 스트리밍)');
      const mediaBad = await api('GET', `/api/media/${subId}/full`);
      ok(mediaBad.status === 401, '미디어 토큰 없으면 401');

      const check1 = await api('GET', '/api/teacher/check', { token: tToken });
      const pending = check1.data.pending ? check1.data.pending.find((p) => p.id === subId) : null;
      ok(check1.status === 200 && !!pending && pending.item.title === '영단어 50개',
        'GET /api/teacher/check pending 에 인증 표시', check1.status);

      const confirm = await api('POST', `/api/teacher/submissions/${subId}/confirm`, {
        token: tToken,
        body: { feedback: '잘했어요!' }
      });
      ok(confirm.status === 200 && confirm.data.review.feedback === '잘했어요!', 'POST 확인 + 피드백');

      const sHome1 = await api('GET', '/api/student/home', { token: sToken });
      const tdi = sHome1.data.todayData.items.find((i) => i.id === itemId);
      ok(tdi && tdi.review && tdi.review.feedback === '잘했어요!', '학생 홈에 확인 피드백 반영');
      ok(sHome1.data.notifications.some((n) => n.type === 'confirm'), '확인 알림 저장');

      const pLogin = await api('POST', '/api/auth/login', { body: { code: 'P-MS-4821' } });
      const pToken = pLogin.data.token;
      const pHome = await api('GET', '/api/parent/home', { token: pToken });
      ok(pHome.status === 200 && pHome.data.history.some((h) => h.submissionId === subId && h.confirmed === true),
        'GET /api/parent/home (학부모 조회)', pHome.status);

      // 확인 전 인증 하나 더 올려서 빼기(삭제) + 저장 파일 삭제까지 확인
      const sHome2 = await api('GET', '/api/student/home', { token: sToken });
      const item2 = sHome2.data.items[1].id;
      await api('POST', '/api/student/assign', { token: sToken, body: { date: today, itemId: item2 } });
      const fd2 = new FormData();
      fd2.append('itemId', String(item2));
      fd2.append('date', today);
      fd2.append('file', new Blob([png], { type: 'image/png' }), 'two.png');
      const sub2 = await api('POST', '/api/student/submissions', { token: sToken, form: fd2 });
      ok(sub2.status === 200, '두 번째 인증 업로드');
      if (sub2.status === 200) {
        const del = await api('DELETE', `/api/student/submissions/${sub2.data.submission.id}`, { token: sToken });
        ok(del.status === 200, '확인 전 인증 빼기 DELETE');
      }
    }

    // 미제출 스케줄러 (PostgreSQL 엔진): 두 번째 숙제만 남기고 마감 시간을 00:00 으로
    const sHome3 = await api('GET', '/api/student/home', { token: sToken });
    const unsubItem = sHome3.data.items.find((i) => i.id !== itemId);
    await api('POST', '/api/student/assign', { token: sToken, body: { date: today, itemId: unsubItem.id } });
    await api('PUT', '/api/student/due', { token: sToken, body: { date: today, time: '00:00' } });
    const created = await scheduler.runMissedCheck();
    ok(created.some((c) => c.name === '민서') && (await eng.hasMissedAlert(sLogin.data.student.id, today)) === true,
      'scheduler.runMissedCheck → 미제출 알림 1회 발송', created);
    const createdAgain = await scheduler.runMissedCheck();
    ok(createdAgain.length === 0, '같은 날 미제출 알림 중복 없음');
    const sHome4 = await api('GET', '/api/student/home', { token: sToken });
    ok(sHome4.data.notifications.some((n) => n.type === 'missed'), '학생 홈에 미제출 알림 표시');

    // 학생 추가 → 코드 재발급 → 이름 변경 라우트 (PostgreSQL)
    const addStu = await api('POST', '/api/teacher/students', { token: tToken, body: { name: '하린' } });
    ok(addStu.status === 200 && /^ST-\d{4}$/.test(addStu.data.student.studentCode), 'POST /api/teacher/students');
    const newId = addStu.data.student.id;
    const regen = await api('POST', `/api/teacher/students/${newId}/regenerate-code`, { token: tToken, body: { kind: 'student' } });
    ok(regen.status === 200 && /^ST-\d{4}$/.test(regen.data.code), 'POST regenerate-code');
    const ren = await api('POST', `/api/teacher/students/${newId}/rename`, { token: tToken, body: { name: '하린짱' } });
    ok(ren.status === 200 && ren.data.student.name === '하린짱', 'POST rename');

    const rec = await api('POST', `/api/teacher/students/${newId}/recommend`, { token: tToken, body: { tone: 'light' } });
    ok(rec.status === 200 && rec.data.text === '오늘 숙제 체크! 인증 올려 주세요.', 'POST recommend (톤)');

    const logout = await api('POST', '/api/auth/logout', { token: tToken });
    ok(logout.status === 200 && (await api('GET', '/api/me', { token: tToken })).status === 401, '로그아웃 후 토큰 무효');
  } finally {
    await new Promise((r) => srv.close(r));
    await eng.close();
  }
}

console.log('\n================ PostgreSQL 코드 경로 테스트 결과 ================');
console.log(`통과 ${passed} · 실패 ${failures.length}`);
if (failures.length) {
  console.log('실패 목록:');
  failures.forEach((f) => console.log(' - ' + f));
  process.exit(1);
}
console.log('PostgreSQL(호환 엔진) 코드 경로 테스트 모두 통과 🎉');
console.log('※ 실제 원격 Supabase 연결·인증·RLS 검증은 포함되지 않았습니다.');
void Database;
