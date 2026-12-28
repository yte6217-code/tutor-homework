/*
 * 데모 데이터를 채우고, 실제로 돌아가는 앱의 화면을 모바일 390px 다크 테마로 캡처합니다.
 * 결과물: tutor-homework-pwa/screens/*.png (01~08 + 05b 학생 추가 코드 발급)
 *
 * 준비물: Playwright(chromium) — 이 저장소 밖 개발 환경에 설치해 둔 것을 씁니다.
 *   PLAYWRIGHT_MODULE=/path/to/playwright   (없으면 일반 require('playwright'))
 *   PLAYWRIGHT_BROWSERS_PATH=/path/to/ms-playwright
 * 실행: node scripts/capture-screens.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

let playwright = null;
for (const cand of [process.env.PLAYWRIGHT_MODULE, 'playwright', '/workspace/.local/pw/node_modules/playwright']) {
  if (!cand) continue;
  try {
    playwright = require(cand);
    break;
  } catch (e) {
    /* next */
  }
}
if (!playwright) throw new Error('playwright 모듈을 찾을 수 없어요. PLAYWRIGHT_MODULE 을 지정해 주세요.');

const PORT = 3200;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.join(ROOT, '.demo-data');
const UPLOAD_DIR = path.join(ROOT, '.demo-uploads');
const ASSETS = path.join(ROOT, '.demo-assets');
const SCREENS = path.join(ROOT, 'screens');
const TEACHER_CODE = 'T-2027';

fs.mkdirSync(SCREENS, { recursive: true });
fs.rmSync(DATA_DIR, { recursive: true, force: true });
fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000, step = 150) {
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
  const data = ct.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  if (!res.ok) throw new Error(`${method} ${p} → ${res.status} ${JSON.stringify(data)}`);
  return data;
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

function startServer(intervalMs) {
  const logs = [];
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR,
      UPLOAD_DIR,
      CHECK_INTERVAL_MS: String(intervalMs),
      TEACHER_CODE,
      NODE_ENV: 'test'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  proc.stdout.on('data', (d) => logs.push('[out] ' + d.toString().trim()));
  proc.stderr.on('data', (d) => logs.push('[err] ' + d.toString().trim()));
  return { proc, logs };
}

async function stopServer(proc) {
  proc.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 500));
}

async function uploadFile(token, itemId, date, filePath, mime, thumbPath, thumbMime) {
  const fd = new FormData();
  fd.append('itemId', String(itemId));
  fd.append('date', date);
  fd.append('file', new Blob([fs.readFileSync(filePath)], { type: mime }), path.basename(filePath));
  if (thumbPath) fd.append('thumb', new Blob([fs.readFileSync(thumbPath)], { type: thumbMime }), path.basename(thumbPath));
  return api('POST', '/api/student/submissions', { token, form: fd });
}

/* ================= 1) 데모 데이터 채우기 ================= */
console.log('▶ 1단계: 데모 데이터 준비');
let srv = startServer(0);
if (!(await waitFor(async () => (await fetch(BASE + '/api/health')).ok, 10000))) {
  throw new Error('서버 1 시작 실패\n' + srv.logs.join('\n'));
}

try {
  const tLogin = await api('POST', '/api/auth/login', { body: { code: TEACHER_CODE } });
  const teacher = tLogin; const tToken = teacher.token;
  const minseo = teacher.students.find((s) => s.key === 'minseo');
  const jiwoo = teacher.students.find((s) => s.key === 'jiwoo');
  const doyoon = teacher.students.find((s) => s.key === 'doyoon');

  const sMinseo = await api('POST', '/api/auth/login', { body: { code: 'MS-4821' } });
  const sJiwoo = await api('POST', '/api/auth/login', { body: { code: 'JW-7315' } });
  const sDoyoon = await api('POST', '/api/auth/login', { body: { code: 'DY-2094' } });
  const pMinseo = await api('POST', '/api/auth/login', { body: { code: 'P-MS-4821' } });

  const check0 = await api('GET', '/api/teacher/check', { token: tToken });
  const itemId = (studentId, title) => {
    const stu = check0.itemsByStudent.find((s) => s.id === studentId);
    const it = stu.items.find((x) => x.title === title);
    if (!it) throw new Error('항목 없음: ' + title);
    return it.id;
  };

  const today = (await api('GET', '/api/student/home', { token: sMinseo.token })).today;
  const d1 = addDays(today, 1), d2 = addDays(today, 2), d3 = addDays(today, 3), d4 = addDays(today, 4), d5 = addDays(today, 5);

  // 요일 배분
  const plans = {
    minseo: [
      [today, '영단어 50개'], [today, '독해 2지문'], [today, '섀도잉 10분'],
      [d1, '구문 워크북 p.14~17'], [d1, '독해 2지문'],
      [d2, '영단어 50개'], [d3, '구문 워크북 p.14~17']
    ],
    jiwoo: [
      [today, '영단어 40개'], [today, '문법 워크북 p.8~11'],
      [d1, '영단어 40개'], [d1, '본문 암기 1단락'],
      [d2, '문법 워크북 p.8~11'], [d3, '본문 암기 1단락'], [d4, '영단어 40개']
    ],
    doyoon: [
      [today, '파닉스 단어 20개'], [today, '영어 그림책 읽기'], [today, '워크북 2장'],
      [d1, '파닉스 단어 20개'], [d2, '영어 그림책 읽기'], [d3, '워크북 2장'], [d5, '파닉스 단어 20개']
    ]
  };
  const subs = [
    { student: minseo, login: sMinseo, plan: plans.minseo, dues: { [today]: '21:00', [d1]: '21:00', [d2]: '20:30', [d3]: '21:00' } },
    { student: jiwoo, login: sJiwoo, plan: plans.jiwoo, dues: { [today]: '20:00', [d1]: '20:00', [d2]: '20:00', [d3]: '20:00', [d4]: '19:00' } },
    { student: doyoon, login: sDoyoon, plan: plans.doyoon, dues: { [today]: '16:00', [d1]: '19:00', [d2]: '19:00', [d3]: '19:00', [d5]: '10:00' } }
  ];

  for (const s of subs) {
    for (const [date, title] of s.plan) {
      await api('POST', '/api/student/assign', { token: s.login.token, body: { date, itemId: itemId(s.student.id, title) } });
    }
    for (const [date, time] of Object.entries(s.dues)) {
      await api('PUT', '/api/student/due', { token: s.login.token, body: { date, time } });
    }
    await api('POST', '/api/student/send-plan', { token: s.login.token, body: { force: true } });
  }

  // 인증 업로드
  const readingId = itemId(minseo.id, '독해 2지문');
  const vocabSub = await uploadFile(sMinseo.token, itemId(minseo.id, '영단어 50개'), today, path.join(ASSETS, 'vocab.jpg'), 'image/jpeg');
  const jiwooVocabSub = await uploadFile(sJiwoo.token, itemId(jiwoo.id, '영단어 40개'), today, path.join(ASSETS, 'jiwoo_vocab.jpg'), 'image/jpeg');
  const jiwooGrammarSub = await uploadFile(sJiwoo.token, itemId(jiwoo.id, '문법 워크북 p.8~11'), today, path.join(ASSETS, 'grammar.jpg'), 'image/jpeg');
  const doyoonPhonicsSub = await uploadFile(sDoyoon.token, itemId(doyoon.id, '파닉스 단어 20개'), today, path.join(ASSETS, 'phonics.jpg'), 'image/jpeg');
  const doyoonBookSub = await uploadFile(
    sDoyoon.token,
    itemId(doyoon.id, '영어 그림책 읽기'),
    today,
    path.join(ASSETS, 'shadowing.mp4'),
    'video/mp4',
    path.join(ASSETS, 'shadowing_frame.png'),
    'image/png'
  );

  // 선생님 피드백 (도윤 파닉스는 '확인 대기'로 남겨 둠)
  await api('POST', `/api/teacher/submissions/${vocabSub.submission.id}/confirm`, { token: tToken, body: { feedback: '스펠링이 깔끔해요!' } });
  await api('POST', `/api/teacher/submissions/${jiwooVocabSub.submission.id}/confirm`, { token: tToken, body: { feedback: '좋아요, 다음 단원도 이렇게!' } });
  await api('POST', `/api/teacher/submissions/${jiwooGrammarSub.submission.id}/confirm`, { token: tToken, body: { feedback: '문법 개념이 잘 잡혔어요!' } });
  await api('POST', `/api/teacher/submissions/${doyoonBookSub.submission.id}/confirm`, { token: tToken, body: { feedback: '발음이 또렷해요. 다음엔 조금 더 크게!' } });

  await stopServer(srv.proc);
  srv = null;

  /* ---------- DB 직접 보정: 시간대·읽음 상태·지난주 기록 ---------- */
  console.log('▶ 2단계: 데모 타임라인 보정 + 지난주 기록 추가');
  const db = new Database(path.join(DATA_DIR, 'app.db'));
  db.pragma('foreign_keys = ON');
  const now = Date.now();
  const MIN = 60 * 1000;
  const HOUR = 60 * MIN;

  // 모든 알림을 일단 읽음 처리
  db.prepare('UPDATE notifications SET read_at = created_at').run();

  const setTeacherNotif = (text, ts) => {
    const r = db.prepare("UPDATE notifications SET created_at = ?, read_at = ? WHERE audience = 'teacher' AND text = ?").run(ts, ts, text);
    if (!r.changes) throw new Error('알림을 찾지 못함: ' + text);
  };
  setTeacherNotif('민서 학생이 이번 주 숙제 계획을 세웠어요 (총 7건)', now - 7 * HOUR);
  setTeacherNotif('지우 학생이 이번 주 숙제 계획을 세웠어요 (총 7건)', now - 6 * HOUR);
  setTeacherNotif('도윤 학생이 이번 주 숙제 계획을 세웠어요 (총 7건)', now - 6.5 * HOUR);
  setTeacherNotif('민서 학생이 영단어 50개 인증을 보냈어요.', now - 55 * MIN);
  setTeacherNotif('지우 학생이 영단어 40개 인증을 보냈어요.', now - 28 * MIN);
  setTeacherNotif('지우 학생이 문법 워크북 p.8~11 인증을 보냈어요.', now - 4.2 * HOUR);
  setTeacherNotif('도윤 학생이 파닉스 단어 20개 인증을 보냈어요.', now - 3.2 * HOUR);
  setTeacherNotif('도윤 학생이 영어 그림책 읽기 인증을 보냈어요.', now - 2 * HOUR);

  // 학생 알림: 민서의 '쌤 확인'만 읽지 않음(배너 표시)
  db.prepare(
    "UPDATE notifications SET created_at = ?, read_at = NULL WHERE audience = 'student' AND text = ?"
  ).run(now - 20 * MIN, '쌤이 영단어 50개 인증을 확인했어요. “스펠링이 깔끔해요!”');

  // 제출·리뷰 시각
  db.prepare('UPDATE submissions SET created_at = ? WHERE id = ?').run(now - 55 * MIN, vocabSub.submission.id);
  db.prepare('UPDATE reviews SET reviewed_at = ? WHERE submission_id = ?').run(now - 20 * MIN, vocabSub.submission.id);
  db.prepare('UPDATE submissions SET created_at = ? WHERE id = ?').run(now - 28 * MIN, jiwooVocabSub.submission.id);
  db.prepare('UPDATE reviews SET reviewed_at = ? WHERE submission_id = ?').run(now - 12 * MIN, jiwooVocabSub.submission.id);
  db.prepare('UPDATE submissions SET created_at = ? WHERE id = ?').run(now - 4.2 * HOUR, jiwooGrammarSub.submission.id);
  db.prepare('UPDATE reviews SET reviewed_at = ? WHERE submission_id = ?').run(now - 3.5 * HOUR, jiwooGrammarSub.submission.id);
  db.prepare('UPDATE submissions SET created_at = ? WHERE id = ?').run(now - 3.2 * HOUR, doyoonPhonicsSub.submission.id);
  db.prepare('UPDATE submissions SET created_at = ? WHERE id = ?').run(now - 2 * HOUR, doyoonBookSub.submission.id);
  db.prepare('UPDATE reviews SET reviewed_at = ? WHERE submission_id = ?').run(now - 1.8 * HOUR, doyoonBookSub.submission.id);

  // 계획 보낸 시각
  db.prepare('UPDATE plan_sends SET sent_at = ? WHERE student_id = ?').run(now - 7 * HOUR, minseo.id);
  db.prepare('UPDATE plan_sends SET sent_at = ? WHERE student_id = ?').run(now - 6 * HOUR, jiwoo.id);
  db.prepare('UPDATE plan_sends SET sent_at = ? WHERE student_id = ?').run(now - 6.5 * HOUR, doyoon.id);

  // 지난주 기록 3건 (파일 복사해서 실제 인증처럼)
  const srcPhoto = db.prepare('SELECT * FROM submissions WHERE id = ?').get(vocabSub.submission.id);
  const srcVideo = db.prepare('SELECT * FROM submissions WHERE id = ?').get(doyoonBookSub.submission.id);
  const copyFile = (name, newName) => {
    fs.copyFileSync(path.join(UPLOAD_DIR, name), path.join(UPLOAD_DIR, newName));
    return newName;
  };
  const histRows = [
    { item: '구문 워크북 p.14~17', date: addDays(today, -4), kind: 'photo', src: srcPhoto, feedback: '구문 분석이 깔끔해졌어요!', at: new Date(addDays(today, -4) + 'T18:40:00+09:00').getTime() },
    { item: '섀도잉 10분', date: addDays(today, -5), kind: 'video', src: srcVideo, feedback: '억양이 자연스러워요.', at: new Date(addDays(today, -5) + 'T21:05:00+09:00').getTime() },
    { item: '영단어 50개', date: addDays(today, -6), kind: 'photo', src: srcPhoto, feedback: '스펠링 실수 거의 없어요.', at: new Date(addDays(today, -6) + 'T20:15:00+09:00').getTime() }
  ];
  const insSub = db.prepare(
    `INSERT INTO submissions (student_id, item_id, date, kind, file_name, thumb_name, original_name, mime, size, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insRev = db.prepare('INSERT INTO reviews (submission_id, feedback, reviewed_at) VALUES (?, ?, ?)');
  for (const h of histRows) {
    const ext = path.extname(h.src.file_name || (h.src.mime.includes('video') ? '.mp4' : '.jpg')) || '.jpg';
    const fname = copyFile(h.src.file_name, 'hist_' + Math.random().toString(36).slice(2, 10) + ext);
    let thumb = '';
    if (h.src.thumb_name) {
      const text = path.extname(h.src.thumb_name) || '.jpg';
      thumb = copyFile(h.src.thumb_name, 'hist_' + Math.random().toString(36).slice(2, 10) + text);
    }
    const info = insSub.run(
      minseo.id,
      itemId(minseo.id, h.item),
      h.date,
      h.kind,
      fname,
      thumb,
      h.src.original_name || '',
      h.src.mime,
      h.src.size || 0,
      h.at
    );
    insRev.run(Number(info.lastInsertRowid), h.feedback, h.at + 25 * MIN);
  }
  db.close();

  /* ---------- 스케줄러 켜서 도윤 미제출 알림 생성 ---------- */
  console.log('▶ 3단계: 스케줄러로 미제출 알림 만들기');
  srv = startServer(1200);
  if (!(await waitFor(async () => (await fetch(BASE + '/api/health')).ok, 10000))) throw new Error('서버 2 시작 실패');

  const missed = await waitFor(async () => {
    const board = await api('GET', '/api/teacher/board', { token: tToken });
    return board.notifications.find((n) => n.type === 'missed' && n.studentId === doyoon.id) || null;
  }, 8000);
  if (!missed) throw new Error('도윤 미제출 알림이 생성되지 않았어요');

  await sleep(1500); // 혹시 다른 알림이 더 생기는지 잠깐 지켜봄
  const db2 = new Database(path.join(DATA_DIR, 'app.db'));
  const allMissed = db2.prepare("SELECT audience, student_id, text FROM notifications WHERE type = 'missed'").all();
  if (allMissed.length !== 2 || allMissed.some((m) => m.student_id !== doyoon.id)) {
    throw new Error('예상치 못한 미제출 알림: ' + JSON.stringify(allMissed));
  }
  // 미제출 알림: 선생님 쪽은 '읽지 않음' + 5분 전, 학생(도윤) 쪽은 읽음 처리
  db2
    .prepare("UPDATE notifications SET created_at = ?, read_at = NULL WHERE type = 'missed' AND audience = 'teacher'")
    .run(Date.now() - 5 * MIN);
  db2
    .prepare("UPDATE notifications SET created_at = ?, read_at = ? WHERE type = 'missed' AND audience = 'student'")
    .run(Date.now() - 5 * MIN, Date.now() - 4 * MIN);
  db2.close();

  /* ================= 2) 화면 캡처 ================= */
  console.log('▶ 4단계: Playwright 로 화면 캡처 (390px · 다크 테마)');
  const browser = await playwright.chromium.launch({
    args: ['--no-sandbox', '--lang=ko-KR'],
    env: { ...process.env, LANG: 'ko_KR.UTF-8', LANGUAGE: 'ko_KR:ko' }
  });
  const report = [];
  const consoleErrors = [];

  const newRoleContext = async (token) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'ko-KR',
      timezoneId: 'Asia/Seoul',
      colorScheme: 'dark'
    });
    await ctx.addInitScript((t) => {
      try {
        localStorage.setItem('thp.token', t);
      } catch (e) {}
    }, token);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push('console: ' + m.text());
    });
    return { ctx, page };
  };

  const settle = async (page) => {
    await page.evaluate(() => (document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true));
    await page.waitForTimeout(300);
  };

  const expandToContent = async (page) => {
    // 이전 화면의 큰 뷰포트가 남아 있지 않도록 390×844 로 되돌린 뒤 내용 높이를 잽니다.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    let h = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight));
    h = Math.max(844, Math.ceil(h));
    await page.setViewportSize({ width: 390, height: h });
    await page.waitForTimeout(300);
    const h2 = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight));
    if (h2 > h + 2) {
      h = Math.ceil(h2);
      await page.setViewportSize({ width: 390, height: h });
      await page.waitForTimeout(300);
    }
  };

  const layoutCheck = (page) =>
    page.evaluate(() => {
      const out = {};
      out.innerW = window.innerWidth;
      out.innerH = window.innerHeight;
      out.scrollW = document.documentElement.scrollWidth;
      out.scrollH = document.documentElement.scrollHeight;
      out.hOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
      const tb = document.querySelector('.tabbar');
      const view = document.getElementById('view');
      if (tb && view) {
        const tbR = tb.getBoundingClientRect();
        const kids = [...view.children];
        const last = kids[kids.length - 1];
        if (last) {
          const lr = last.getBoundingClientRect();
          out.lastBottom = Math.round(lr.bottom);
          out.tabbarTop = Math.round(tbR.top);
          out.overlapTabbar = lr.bottom > tbR.top + 1;
        }
        out.scrolledBottom = Math.abs(out.scrollH - out.innerH) <= 2;
      }
      // 화면 밖으로 넘친 텍스트(의도된 말줄임 제외) 점검
      const clipped = [];
      for (const el of document.querySelectorAll('.page-title, .sec-title, .btn-primary, .badge, .tag, .chip, .invite-code, .issued-code, .day-badge, .due-pill, .sum-pill, .tone-body b')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.left < -1 || r.right > window.innerWidth + 1)) {
          clipped.push(String(el.className) + ':' + (el.textContent || '').trim().slice(0, 16));
        }
      }
      out.offScreen = clipped.slice(0, 5);
      return out;
    });

  const captureTall = async (page, file) => {
    await settle(page);
    await expandToContent(page);
    const chk = await layoutCheck(page);
    const p = path.join(SCREENS, file);
    await page.screenshot({ path: p });
    report.push({ file, ...chk });
    console.log(`  · ${file} (${chk.innerW}×${chk.innerH}) 가로넘침=${chk.hOverflow} 탭바겹침=${chk.overlapTabbar}`);
  };

  /* ---------- 01. 입장 화면 ---------- */
  {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'ko-KR',
      timezoneId: 'Asia/Seoul',
      colorScheme: 'dark'
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => consoleErrors.push('pageerror(login): ' + e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push('console(login): ' + m.text());
    });
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    await page.waitForSelector('#login-code', { state: 'visible' });
    await settle(page);
    const fit = await page.evaluate(() => {
      const foot = document.querySelector('.login-foot');
      const r = foot.getBoundingClientRect();
      return {
        innerW: window.innerWidth,
        innerH: window.innerHeight,
        scrollW: document.documentElement.scrollWidth,
        scrollH: document.documentElement.scrollHeight,
        hOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        footBottom: Math.round(r.bottom),
        footVisible: r.bottom <= window.innerHeight
      };
    });
    await page.screenshot({ path: path.join(SCREENS, '01-입장-초대코드.png') });
    report.push({ file: '01-입장-초대코드.png', ...fit });
    console.log(`  · 01-입장-초대코드.png (390×844) 가로넘침=${fit.hOverflow} 하단안내보임=${fit.footVisible} (footBottom=${fit.footBottom})`);

    // UI 로그인 동작 확인 (스크린샷을 찍은 뒤 같은 페이지에서)
    await page.fill('#login-code', 'MS-4821');
    await page.press('#login-code', 'Enter');
    await page.waitForSelector('.item-grid', { timeout: 8000 });
    const who = await page.locator('.who-line').innerText();
    const tabCount = await page.locator('.tabbar .tabbtn').count();
    console.log(`  · UI 로그인 확인: "${who.replace(/\s+/g, ' ')}" · 탭 ${tabCount}개`);
    if (!who.includes('민서') || /고2|중2|초5|학년/.test(who) || tabCount !== 3) throw new Error('UI 로그인 확인 실패: ' + who);
    await ctx.close();
  }

  /* ---------- 02 ~ 04. 학생 (민서) ---------- */
  {
    const { ctx, page } = await newRoleContext(sMinseo.token);
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    await page.waitForSelector('.item-grid');
    await captureTall(page, '02-학생-숙제나누기.png');

    // 오늘 숙제 탭 → 독해 2지문에 사진 초안 올린 상태
    await page.click('.tabbtn[data-i="1"]');
    await page.waitForSelector('.due-strip');
    await settle(page);
    await page.setInputFiles(`input[type="file"][data-file-item="${readingId}"]`, path.join(ASSETS, 'reading.jpg'));
    await page.waitForSelector('.preview-frame img', { timeout: 8000 });
    await page.waitForFunction(() => {
      const b = document.querySelector('[data-act="submit-sub"]');
      return b && !b.classList.contains('busy');
    }, { timeout: 8000 });
    await captureTall(page, '03-학생-오늘숙제인증.png');

    // 내 기록 탭
    await page.click('.tabbtn[data-i="2"]');
    await page.waitForSelector('.week-board');
    await captureTall(page, '04-학생-내기록.png');
    await ctx.close();
  }

  /* ---------- 05 ~ 07. 선생님 ---------- */
  {
    const { ctx, page } = await newRoleContext(tToken);
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    await page.waitForSelector('.stu-cards');
    const boardTxt = await page.locator('body').innerText();
    if (/고2|중2|초5|학년/.test(boardTxt)) throw new Error('선생님 현황판에 학년 표시가 남아 있어요');
    await captureTall(page, '05-선생님-현황판.png');

    // 05b. + 학생 추가 → 이름만 입력 → 학생·학부모 코드 즉시 발급 결과 시트
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.click('[data-act="open-add-student"]');
    await page.waitForSelector('#add-student-input');
    await page.fill('#add-student-input', '하린');
    await page.click('[data-act="confirm-add-student"]');
    await page.waitForSelector('.issued-card.parent', { timeout: 8000 });
    await page.waitForFunction(() => {
      const codes = [...document.querySelectorAll('.issued-code')].map((el) => el.textContent.trim());
      return codes.length === 2 && /^ST-\d{4}$/.test(codes[0]) && codes[1] === 'P-' + codes[0];
    });
    await page.waitForFunction(() => {
      const t = document.getElementById('toast');
      return !t || !t.classList.contains('show');
    });
    await page.waitForTimeout(500);
    await settle(page);
    const issuedChk = await page.evaluate(() => {
      const sheet = document.querySelector('.sheet');
      const r = sheet.getBoundingClientRect();
      const actions = sheet.querySelector('.sheet-actions');
      const ar = actions.getBoundingClientRect();
      const codes = [...sheet.querySelectorAll('.issued-code')].map((el) => el.textContent.trim());
      return {
        sheetTop: Math.round(r.top),
        sheetBottom: Math.round(r.bottom),
        sheetScrollable: sheet.scrollHeight > sheet.clientHeight + 1,
        actionsBottom: Math.round(ar.bottom),
        fitsInViewport: r.top >= 0 && r.bottom <= window.innerHeight + 1 && ar.bottom <= window.innerHeight + 1,
        hOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        codes
      };
    });
    await page.screenshot({ path: path.join(SCREENS, '05b-선생님-학생추가코드발급.png') });
    report.push({ file: '05b-선생님-학생추가코드발급.png', ...issuedChk });
    console.log(
      `  · 05b-선생님-학생추가코드발급.png (390×844) 시트맞음=${issuedChk.fitsInViewport} 코드=${issuedChk.codes.join(' / ')} 가로넘침=${issuedChk.hOverflow}`
    );
    if (!issuedChk.fitsInViewport) throw new Error('05b 시트가 화면을 벗어났어요: ' + JSON.stringify(issuedChk));
    await page.click('.sheet-actions [data-act="close-sheet"]');
    await page.waitForFunction(() => document.querySelectorAll('.stu-card').length === 4);
    const afterAddTxt = await page.locator('body').innerText();
    if (/고2|중2|초5|학년/.test(afterAddTxt) || !afterAddTxt.includes('하린')) throw new Error('학생 추가 후 현황판 확인 실패');

    await page.click('.tabbtn[data-i="1"]');
    await page.waitForSelector('.form-card');
    await captureTall(page, '06-선생님-출제및인증확인.png');

    // 권고 톤 선택 시트 (390×844 화면)
    await page.click('.tabbtn[data-i="0"]');
    await page.waitForSelector('.notif-card');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await page.locator('.notif-row [data-act="open-tone"]').first().click();
    await page.waitForSelector('.sheet .tone-opt');
    await page.waitForTimeout(600);
    await settle(page);
    const sheetChk = await page.evaluate(() => {
      const sheet = document.querySelector('.sheet');
      const r = sheet.getBoundingClientRect();
      const actions = sheet.querySelector('.sheet-actions');
      const ar = actions.getBoundingClientRect();
      return {
        sheetTop: Math.round(r.top),
        sheetBottom: Math.round(r.bottom),
        sheetScrollable: sheet.scrollHeight > sheet.clientHeight + 1,
        actionsBottom: Math.round(ar.bottom),
        fitsInViewport: r.top >= 0 && r.bottom <= window.innerHeight + 1 && ar.bottom <= window.innerHeight + 1,
        hOverflow: document.documentElement.scrollWidth > window.innerWidth + 1
      };
    });
    await page.screenshot({ path: path.join(SCREENS, '07-선생님-권고톤선택시트.png') });
    report.push({ file: '07-선생님-권고톤선택시트.png', ...sheetChk });
    console.log(
      `  · 07-선생님-권고톤선택시트.png (390×844) 시트맞음=${sheetChk.fitsInViewport} 스크롤필요=${sheetChk.sheetScrollable} 가로넘침=${sheetChk.hOverflow}`
    );
    await ctx.close();
  }

  /* ---------- 08. 학부모 (민서 학부모) ---------- */
  {
    const { ctx, page } = await newRoleContext(pMinseo.token);
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    await page.waitForSelector('.parent-sum');
    // 읽기 전용 UI 확인: 탭바·쓰기 버튼이 없어야 함
    const writeControls = await page.locator('.tabbar, [data-act="open-tone"], [data-act="add-item"], [data-act="submit-sub"], [data-act="open-rename"], [data-act="open-regen"]').count();
    const readonlyText = await page.locator('.parent-badge').innerText();
    console.log(`  · 학부모 UI 확인: 쓰기 컨트롤 ${writeControls}개 · "${readonlyText.replace(/\s+/g, ' ')}"`);
    if (writeControls !== 0) throw new Error('학부모 화면에 쓰기 컨트롤이 있어요: ' + writeControls);
    const parentTxt = await page.locator('body').innerText();
    if (/고2|중2|초5|학년/.test(parentTxt)) throw new Error('학부모 화면에 학년 표시가 남아 있어요');
    await captureTall(page, '08-학부모-숙제현황.png');
    await ctx.close();
  }

  await browser.close();

  const errLogs = srv.logs.filter((l) => /처리되지 않은 오류|Unhandled|TypeError|ReferenceError|SyntaxError/.test(l));
  const badScreens = report.filter((r) => r.hOverflow || r.overlapTabbar || (r.offScreen && r.offScreen.length) || r.fitsInViewport === false || r.footVisible === false);
  console.log('\n================ 캡처 결과 ================');
  for (const r of report) {
    console.log(' -', r.file, JSON.stringify(r));
  }
  console.log('브라우저 콘솔 오류:', consoleErrors.length, consoleErrors.slice(0, 10));
  console.log('서버 오류 로그:', errLogs.length, errLogs.slice(0, 10));
  if (consoleErrors.length || errLogs.length || badScreens.length) {
    console.error('⚠ 확인이 필요한 화면이 있어요:', badScreens.map((s) => s.file));
    process.exitCode = 1;
  } else {
    console.log('9개 화면 모두 깨끗하게 캡처됐어요 🎉');
  }
} finally {
  if (srv) await stopServer(srv.proc);
}
