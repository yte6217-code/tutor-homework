/*
 * 과외 숙제 관리 PWA — UI(Playwright) 종단간 테스트
 * 실행: node test/ui-test.mjs   (Playwright + chromium 설치 필요)
 *
 * 실제 화면을 클릭·입력해서
 *  초대 코드 로그인 → 학생 숙제 나누기·자동 분배·계획 보내기 → 사진 인증 업로드
 *  → 선생님 확인·피드백 → 새 숙제 출제 → 숙제 권고(수험생 톤) → 학부모 보기 전용
 *  → 학생 화면에 권고 배너·쌤 한마디 표시 까지 확인합니다.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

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

const PORT = 3312;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.join(__dirname, '.uitest-data');
const UPLOAD_DIR = path.join(__dirname, '.uitest-uploads');
const ASSET_PHOTO = path.join(ROOT, '.demo-assets', 'vocab.jpg');
const TEACHER_CODE = 'T-2027';

fs.rmSync(DATA_DIR, { recursive: true, force: true });
fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const logs = [];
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

const server = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT),
    DATA_DIR,
    UPLOAD_DIR,
    CHECK_INTERVAL_MS: '0',
    TEACHER_CODE,
    NODE_ENV: 'test'
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
server.stdout.on('data', (d) => logs.push('[out] ' + d.toString().trim()));
server.stderr.on('data', (d) => logs.push('[err] ' + d.toString().trim()));

let browser = null;
let exitCode = 0;
let issuedCodes = [];
try {
  // 서버 준비 대기
  let up = false;
  for (let i = 0; i < 40 && !up; i++) {
    try {
      const r = await fetch(BASE + '/api/health');
      up = r.ok;
    } catch (e) {}
    if (!up) await sleep(200);
  }
  if (!up) throw new Error('서버가 시작되지 않았어요');

  browser = await playwright.chromium.launch({
    args: ['--no-sandbox', '--lang=ko-KR'],
    env: { ...process.env, LANG: 'ko_KR.UTF-8', LANGUAGE: 'ko_KR:ko' }
  });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    colorScheme: 'dark',
    permissions: ['clipboard-read', 'clipboard-write']
  });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push('console: ' + m.text());
  });

  const waitToast = async (text, timeout = 8000) => {
    await page.waitForFunction(
      (t) => {
        const el = document.getElementById('toast');
        return el && el.classList.contains('show') && el.textContent.includes(t);
      },
      text,
      { timeout }
    );
  };

  const login = async (code) => {
    await page.waitForSelector('#login-code', { state: 'visible' });
    await page.fill('#login-code', code);
    await page.press('#login-code', 'Enter');
  };

  const logout = async () => {
    await page.click('[data-act="open-logout"]');
    await page.waitForSelector('.sheet');
    await page.click('[data-act="confirm-logout"]');
    await page.waitForSelector('#login-code', { state: 'visible' });
  };

  /* ---------- 1. 로그인 화면 ---------- */
  console.log('\n== 1. 로그인 화면 ==');
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('#login-code', { state: 'visible' });
  ok((await page.locator('.help-row').count()) === 2, '첫 화면에 웹 푸시 · 홈 화면 추가 안내 표시');
  await page.fill('#login-code', 'NOPE-0000');
  await page.click('[data-act="login"]');
  await page.waitForSelector('.login-error');
  ok((await page.locator('.login-error').innerText()).includes('초대 코드를 확인해 주세요'), '잘못된 코드 → 오류 안내');

  /* ---------- 2. 학생: 계획 ---------- */
  console.log('\n== 2. 학생: 숙제 나누기 · 자동 분배 · 계획 보내기 ==');
  await login('MS-4821');
  await page.waitForSelector('.item-grid');
  const studentWho = await page.locator('.who-line').innerText();
  ok(studentWho.includes('민서') && !/고2|중2|초5|학년/.test(studentWho), '학생 코드 입장 → 민서 화면만 (학년 없음)', studentWho);
  ok((await page.locator('.tabbtn').count()) === 3, '학생 탭 3개 (숙제 나누기 · 오늘 숙제 · 내 기록)');
  ok((await page.locator('.role-switch').count()) === 0, '역할 전환 탭 없음 (역할 완전 분리)');

  // 숙제 고르고 오늘에 담기
  await page.locator('.item-card', { hasText: '영단어 50개' }).click();
  await page.locator('.day-row.today .day-drop').click();
  await page.waitForSelector('.day-row.today .chip');
  ok((await page.locator('.day-row.today .chip').innerText()).includes('영단어 50개'), '숙제 고르기 → 오늘 요일에 담김');

  // 자동 균등 분배
  await page.click('[data-act="auto-split"]');
  await waitToast('골고루 담았어요');
  await page.waitForFunction(() => document.querySelectorAll('.day-row .chip').length >= 7);
  const daysWithChips = await page.locator('.day-row').evaluateAll((rows) => rows.map((r) => r.querySelectorAll('.chip').length));
  ok(daysWithChips.every((n) => n >= 1), '자동 균등 분배 → 7일 모두 1개 이상', daysWithChips);

  // 독해 2지문을 오늘에 한 번 더 담기 ('여기에 담기' 안내를 누름)
  await page.locator('.item-card', { hasText: '독해 2지문' }).click();
  await page.locator('.day-row.today .add-hint').click();
  await page.waitForFunction(() => document.querySelectorAll('.day-row.today .chip').length === 2);
  ok((await page.locator('.day-row.today .chip').count()) === 2, '오늘 요일에 숙제 2개 담김');

  // 마감 시간 변경
  const dueInput = page.locator('.day-row.today input[type="time"]');
  await dueInput.fill('21:30');
  await dueInput.dispatchEvent('change');
  await waitToast('오후 9:30로 마감 시간을 바꿨어요');
  ok(true, '날짜별 마감 시간 변경 → 저장');
  // 다시 21:00으로 (테스트 시간 여유)
  await page.locator('.day-row.today input[type="time"]').fill('21:00');
  await page.locator('.day-row.today input[type="time"]').dispatchEvent('change');
  await sleep(400);

  // 계획 보내기
  await page.click('[data-act="send-plan"]');
  await waitToast('선생님께 계획을 보냈어요!');
  ok(await page.locator('.plan-status').innerText().then((t) => t.includes('마지막으로 보낸 때')), '계획 보내기 → 보낸 시각 표시');
  await sleep(300);

  /* ---------- 3. 학생: 오늘 숙제 · 사진 인증 ---------- */
  console.log('\n== 3. 학생: 오늘 숙제 · 사진 인증 업로드 ==');
  await page.click('.tabbtn[data-i="1"]');
  await page.waitForSelector('.due-strip');
  ok((await page.locator('.hw-card').count()) === 2, '오늘 숙제 카드 2개');
  const vocabCard = page.locator('.hw-card', { hasText: '영단어 50개' });
  await vocabCard.locator('input[type="file"]').setInputFiles(ASSET_PHOTO);
  await page.waitForSelector('.preview-frame img', { timeout: 10000 });
  ok((await page.locator('[data-act="submit-sub"]').count()) === 1, '사진 고르기 → 미리보기 + 보내기 버튼');
  await page.click('[data-act="submit-sub"]');
  await waitToast('선생님께 인증을 보냈어요!', 12000);
  await page.waitForSelector('.hw-card.is-pending');
  ok((await page.locator('.hw-card.is-pending').innerText()).includes('확인 중'), '인증 보내기 → 카드가 확인 중으로 바뀜');
  ok((await page.locator('.due-progress').innerText()).includes('2개 중 1개 인증'), '오늘 진행률 1/2 반영');
  await sleep(300);

  /* ---------- 4. 학생: 내 기록 ---------- */
  console.log('\n== 4. 학생: 내 기록 ==');
  await page.click('.tabbtn[data-i="2"]');
  await page.waitForSelector('.week-board');
  ok((await page.locator('.day-cell.today.partial').count()) === 1, '오늘 칸이 진행(1/2) 상태로 표시');
  ok((await page.locator('.hist-row').count()) === 1, '모은 인증에 방금 올린 인증 표시');

  /* ---------- 5. 선생님: 현황판 · 출제/확인 · 피드백 · 권고 ---------- */
  console.log('\n== 5. 선생님: 현황판 · 인증 확인 · 새 숙제 · 숙제 권고 ==');
  await logout();
  await login(TEACHER_CODE);
  await page.waitForSelector('.stu-cards');
  ok((await page.locator('.stu-card').count()) === 3, '선생님 화면: 학생 3명 현황판');
  ok((await page.locator('.stu-grade').count()) === 0, '학생 카드에 학년 배지 없음');
  const boardText0 = await page.locator('body').innerText();
  ok(!/고2|중2|초5|학년/.test(boardText0), '선생님 현황판에 학년 표시 0건', boardText0.match(/고2|중2|초5|학년/));
  ok((await page.locator('[data-act="open-add-student"]').innerText()).includes('학생 추가'), '오늘 현황판에 + 학생 추가 버튼');
  const notifText = await page.locator('.notif-card').innerText();
  ok(notifText.includes('민서 학생이 영단어 50개 인증을 보냈어요.'), '알림: 인증 도착 텍스트 표시');
  ok(notifText.includes('민서 학생이 이번 주 숙제 계획을 세웠어요'), '알림: 계획 확정 텍스트 표시');
  ok((await page.locator('.invite-code').count()) === 6, '학생 3명 × 학생/학부모 초대 코드 6개 표시');
  const inviteTexts = await page.locator('.invite-code').allInnerTexts();
  ok(inviteTexts.includes('MS-4821') && inviteTexts.includes('P-MS-4821') && inviteTexts.includes('DY-2094'), '초대 코드 값 표시', inviteTexts);

  /* ---------- 5-1. 학생 추가 → 코드 즉시 발급 ---------- */
  console.log('  -- 학생 추가 → 학생·학부모 코드 발급 --');
  await page.click('[data-act="open-add-student"]');
  await page.waitForSelector('#add-student-input');
  // 검증: 공백 포함 이름은 시트 안에서 안내
  await page.fill('#add-student-input', '하 린');
  await page.click('[data-act="confirm-add-student"]');
  await page.waitForSelector('.sheet-error');
  ok((await page.locator('.sheet-error').innerText()).includes('공백'), '공백 포함 이름 → 시트 안내 표시');
  // 이름만 입력 → 코드 발급
  await page.fill('#add-student-input', '하린');
  await page.click('[data-act="confirm-add-student"]');
  await page.waitForSelector('.issued-card.parent', { timeout: 8000 });
  issuedCodes = (await page.locator('.issued-code').allInnerTexts()).map((t) => t.trim());
  ok(issuedCodes.length === 2 && /^ST-\d{4}$/.test(issuedCodes[0]) && issuedCodes[1] === 'P-' + issuedCodes[0], '학생 추가 → 학생용·학부모용 코드 자동 발급', issuedCodes);
  const issuedText = await page.locator('.issued-list').innerText();
  ok(issuedText.includes('학생용 초대 코드') && issuedText.includes('학부모용 초대 코드') && issuedText.includes('하린'), '결과 시트에 두 코드 강조 표시', issuedText.replace(/\s+/g, ' '));
  ok((await page.locator('.issued-copy').count()) === 2, '코드마다 복사 버튼 2개');
  await page.locator('.issued-copy').first().click();
  await waitToast('복사했어요');
  const clipText = await page.evaluate(() => navigator.clipboard.readText());
  ok(clipText.includes(issuedCodes[0]) && clipText.includes('하린'), '학생용 코드 복사 → 클립보드에 저장', clipText);
  await page.locator('.sheet-actions [data-act="close-sheet"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.stu-card').length === 4);
  ok((await page.locator('.stu-card', { hasText: '하린' }).innerText()).includes(issuedCodes[0]), '새 학생 카드에 발급된 코드 표시');
  await sleep(300);

  // 출제·확인 탭
  await page.click('.tabbtn[data-i="1"]');
  await page.waitForSelector('.form-card');
  ok((await page.locator('[data-act="new-student"]').count()) === 4, '출제 학생 선택에도 새 학생 추가됨');
  ok((await page.locator('.admin-stu').allInnerTexts()).every((t) => !/고2|중2|초5|학년/.test(t)), '출제 목록 학생 이름에도 학년 없음');
  const pendingCard = page.locator('.check-card').first();
  ok((await pendingCard.innerText()).includes('영단어 50개'), '인증 확인 대기에 방금 올라온 인증');
  await pendingCard.locator('input[data-fb-key]').fill('스펠링이 깔끔해요!');
  await pendingCard.locator('[data-act="confirm-sub"]').click();
  await waitToast('확인 완료를 알렸어요');
  await page.waitForFunction(() => document.querySelectorAll('.check-card').length === 0);
  ok((await page.locator('.done-list').innerText()).includes('스펠링이 깔끔해요!'), '확인 완료 + 한 줄 피드백 저장');

  // 새 숙제 출제
  await page.locator('[data-act="new-student"]', { hasText: '민서' }).click();
  await page.fill('#new-title', '독해 3지문');
  await page.locator('[data-act="new-method"][data-method="photo"]').click();
  await page.click('[data-act="add-item"]');
  await waitToast('숙제를 냈어요');
  ok((await page.locator('.items-admin').innerText()).includes('독해 3지문'), '새 숙제 출제 → 목록에 표시');
  await sleep(300);

  // 현황판 → 숙제 권고 (수험생 톤)
  await page.click('.tabbtn[data-i="0"]');
  await page.waitForSelector('.stu-cards');
  const msCard = page.locator('.stu-card', { hasText: '민서' });
  await msCard.locator('[data-act="open-tone"]').click();
  await page.waitForSelector('.sheet .tone-opt');
  ok((await page.locator('.tone-opt').count()) === 3, '숙제 권고 시트: 3가지 톤');
  const toneTexts = await page.locator('.tone-opt').allInnerTexts();
  ok(
    toneTexts.some((t) => t.includes('기본') && t.includes('오늘 계획한 숙제 마무리해 주세요.')) &&
      toneTexts.some((t) => t.includes('간단') && t.includes('오늘 숙제 체크! 인증 올려 주세요.')) &&
      toneTexts.some((t) => t.includes('수험생') && t.includes('오늘 계획분만 마무리하고 쉬세요.')),
    '톤 3가지 텍스트 정확',
    toneTexts
  );
  await page.locator('.tone-opt', { hasText: '수험생' }).click();
  await page.click('[data-act="send-recommend"]');
  await waitToast('민서에게 숙제 권고를 보냈어요');
  ok((await page.locator('.stu-card', { hasText: '민서' }).innerText()).includes('숙제 권고를 보냈어요'), '권고 보낸 시각이 학생 카드에 표시');
  await sleep(300);

  /* ---------- 5-2. 새로 추가한 학생·학부모 코드로 바로 입장 ---------- */
  console.log('\n== 5-2. 새 학생·학부모 코드로 입장 ==');
  await logout();
  await login(issuedCodes[0]);
  await page.waitForSelector('.tabbar');
  const newStuWho = await page.locator('.who-line').innerText();
  ok(newStuWho.includes('하린') && newStuWho.includes('학생') && !/고2|중2|초5|학년/.test(newStuWho), '발급된 학생 코드 입장 → 하린 화면만 (학년 없음)', newStuWho);
  ok((await page.locator('.tabbtn').count()) === 3, '새 학생도 학생 탭 3개');
  ok((await page.locator('.page-sub').first().innerText()).includes('하린'), '새 학생 계획 화면에 이름만 표시');
  ok(!/고2|중2|초5|학년/.test(await page.locator('body').innerText()), '새 학생 화면에 학년 표시 0건');
  await logout();
  await login(issuedCodes[1]);
  await page.waitForSelector('.parent-sum');
  const newParentWho = await page.locator('.who-line').innerText();
  ok(newParentWho.includes('하린') && newParentWho.includes('보기 전용'), '발급된 학부모 코드 입장 → 하린 보기 전용', newParentWho);
  ok((await page.locator('.page-title').innerText()).includes('하린 숙제 현황'), '학부모 화면 제목: 하린 숙제 현황');
  ok((await page.locator('.parent-badge').innerText()).includes('보기 전용') && (await page.locator('.tabbar').count()) === 0, '새 학부모도 읽기 전용 UI만');
  ok(!/고2|중2|초5|학년/.test(await page.locator('body').innerText()), '새 학부모 화면에 학년 표시 0건');
  await sleep(300);

  /* ---------- 6. 학부모: 보기 전용 ---------- */
  console.log('\n== 6. 학부모: 보기 전용 화면 ==');
  await logout();
  await login('P-MS-4821');
  await page.waitForSelector('.parent-sum');
  ok((await page.locator('.tabbar').count()) === 0 && (await page.locator('.stu-actions').count()) === 0, '학부모 화면: 탭바·수정 버튼 없음');
  ok((await page.locator('.parent-badge').innerText()).includes('보기 전용'), '보기 전용 안내 표시');
  ok(!/고2|중2|초5|학년/.test(await page.locator('body').innerText()), '학부모 화면에 학년 표시 0건');
  ok((await page.locator('.hist-row').innerText()).includes('스펠링이 깔끔해요!'), '학부모 화면: 선생님 피드백 보임');
  ok((await page.locator('.prow.today').innerText()).includes('확인 완료'), '학부모 화면: 오늘 확인 완료 상태');

  /* ---------- 7. 학생: 권고 배너 · 쌤 한마디 ---------- */
  console.log('\n== 7. 학생 화면 반영 확인 ==');
  await logout();
  await login('MS-4821');
  await page.waitForSelector('.item-grid');
  const backWho = await page.locator('.who-line').innerText();
  ok(backWho.includes('민서') && !/고2|중2|초5|학년/.test(backWho), '다시 입장한 민서 화면에 학년 없음', backWho);
  const recBanner = page.locator('.banner.rec');
  ok((await recBanner.count()) === 1 && (await recBanner.innerText()).includes('오늘 계획분만 마무리하고 쉬세요.'), '학생 화면: 쌤의 숙제 권고 · 수험생 배너');
  ok((await recBanner.innerText()).includes('수험생'), '배너 라벨에 톤 표시');
  const confBanner = page.locator('.banner.conf');
  ok((await confBanner.count()) === 1 && (await confBanner.innerText()).includes('스펠링이 깔끔해요!'), '학생 화면: 쌤 확인 배너');
  await page.click('.tabbtn[data-i="1"]');
  await page.waitForSelector('.due-strip');
  ok((await page.locator('.fb-quote').innerText()).includes('스펠링이 깔끔해요!'), '오늘 숙제 카드에 쌤 한마디 표시');
  ok((await page.locator('.due-strip.is-all-done').count()) === 0, '아직 남은 숙제가 있어 전체 완료는 아님');

  // 배너 닫기
  const bannerCountBefore = await page.locator('.banners .banner').count();
  await page.locator('.banners .banner .banner-x').first().click();
  await page.waitForFunction((n) => document.querySelectorAll('.banners .banner').length === n - 1, bannerCountBefore);
  ok(true, '알림 배너 닫기 → 서버에 읽음 저장');

  /* ---------- 8. 콘솔/서버 오류 ---------- */
  console.log('\n== 8. 오류 로그 ==');
  // 잘못된 초대 코드 시도(의도한 401)는 브라우저가 리소스 오류로 기록하므로 제외합니다.
  const expected401 = consoleErrors.filter((e) => /401 \(Unauthorized\)/.test(e));
  const unexpectedErrors = consoleErrors.filter((e) => !/401 \(Unauthorized\)/.test(e));
  ok(expected401.length === 1, '잘못된 코드 시도의 401은 의도한 오류 1건뿐', expected401);
  ok(unexpectedErrors.length === 0, '그 밖의 브라우저 콘솔 오류 0건', unexpectedErrors.slice(0, 5));
  const errLogs = logs.filter((l) => /처리되지 않은 오류|Unhandled|TypeError|ReferenceError|SyntaxError/.test(l) || l.startsWith('[err]'));
  ok(errLogs.length === 0, '서버 오류 로그 0건', errLogs.slice(0, 5));
} catch (err) {
  failures.push('테스트 중단: ' + (err && err.stack ? err.stack : err));
  console.error('\n!! 테스트 중단:', err);
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill('SIGTERM');
  await sleep(300);
  console.log('\n================ UI 테스트 결과 ================');
  console.log(`통과 ${passed} · 실패 ${failures.length}`);
  if (failures.length) {
    failures.forEach((f) => console.log(' - ' + f));
    console.log('--- 서버 로그 ---\n' + logs.join('\n'));
    exitCode = 1;
  } else {
    console.log('UI 종단간 테스트 모두 통과 🎉');
  }
  process.exit(exitCode);
}
