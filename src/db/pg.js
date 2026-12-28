'use strict';

/**
 * PostgreSQL(Supabase) 저장소 엔진
 * ---------------------------------
 * `src/db/sqlite.js` 와 똑같은 함수 이름을 모두 제공하며, 모든 함수가 Promise(async)를 반환합니다.
 * 라우트·데이터 레이어에서는 항상 `await db.xxx()` 로 호출하므로 두 엔진을 그대로 바꿔 끼울 수 있어요.
 *
 * 테이블은 서버 시작 시 `CREATE TABLE IF NOT EXISTS` 로 자동 생성하고,
 * 학생이 한 명도 없으면 SQLite 모드와 같은 기본 학생 3명·기본 숙제를 시드합니다.
 */

const crypto = require('crypto');

let pg;
try {
  pg = require('pg');
} catch (e) {
  pg = null;
}

/* pg 는 BIGINT(int8) 를 기본적으로 문자열로 돌려줘요. epoch(ms) 숫자로 쓰므로 Number 로 파싱합니다. */
let typesPatched = false;
function patchPgTypes() {
  if (typesPatched || !pg || !pg.types) return;
  pg.types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10))); // int8
  pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v))); // numeric
  typesPatched = true;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  default_due TEXT NOT NULL DEFAULT '21:00',
  student_code TEXT NOT NULL UNIQUE,
  parent_code TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('photo','video')),
  note TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS assignments (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (student_id, date, item_id)
);

CREATE TABLE IF NOT EXISTS due_times (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  due TEXT NOT NULL,
  PRIMARY KEY (student_id, date)
);

CREATE TABLE IF NOT EXISTS submissions (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('photo','video')),
  file_name TEXT NOT NULL DEFAULT '',
  thumb_name TEXT NOT NULL DEFAULT '',
  original_name TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL DEFAULT '',
  size BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  UNIQUE (student_id, date, item_id)
);

CREATE TABLE IF NOT EXISTS reviews (
  submission_id INTEGER PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE,
  feedback TEXT NOT NULL DEFAULT '',
  reviewed_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS plan_sends (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  sent_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  audience TEXT NOT NULL CHECK (audience IN ('teacher','student')),
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  tone TEXT,
  created_at BIGINT NOT NULL,
  read_at BIGINT
);

CREATE TABLE IF NOT EXISTS missed_alerts (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  sent_at BIGINT NOT NULL,
  PRIMARY KEY (student_id, date)
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('teacher','student','parent')),
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  student_id INTEGER,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  last_ok_at BIGINT,
  last_fail_at BIGINT,
  fail_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS push_logs (
  id SERIAL PRIMARY KEY,
  audience TEXT NOT NULL,
  student_id INTEGER,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  endpoint_hint TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  error TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_items_student ON items(student_id);
CREATE INDEX IF NOT EXISTS idx_assignments_student_date ON assignments(student_id, date);
CREATE INDEX IF NOT EXISTS idx_submissions_student_date ON submissions(student_id, date);
CREATE INDEX IF NOT EXISTS idx_notifications_audience_created ON notifications(audience, created_at);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`;

const DEFAULT_STUDENTS = [
  { key: 'minseo', name: '민서', default_due: '21:00', student_code: 'MS-4821', parent_code: 'P-MS-4821', sort: 1 },
  { key: 'jiwoo', name: '지우', default_due: '20:00', student_code: 'JW-7315', parent_code: 'P-JW-7315', sort: 2 },
  { key: 'doyoon', name: '도윤', default_due: '19:00', student_code: 'DY-2094', parent_code: 'P-DY-2094', sort: 3 }
];

const DEFAULT_ITEMS = {
  minseo: [
    { title: '영단어 50개', method: 'photo', note: '단어장 7과' },
    { title: '독해 2지문', method: 'photo', note: '지문에 근거 표시' },
    { title: '섀도잉 10분', method: 'video', note: '소리 내어 3번' },
    { title: '구문 워크북 p.14~17', method: 'photo', note: '' }
  ],
  jiwoo: [
    { title: '영단어 40개', method: 'photo', note: '단어장 5과' },
    { title: '문법 워크북 p.8~11', method: 'photo', note: '' },
    { title: '본문 암기 1단락', method: 'video', note: '외워서 녹화' }
  ],
  doyoon: [
    { title: '파닉스 단어 20개', method: 'photo', note: '공책에 쓰기' },
    { title: '영어 그림책 읽기', method: 'video', note: '소리 내어 읽기' },
    { title: '워크북 2장', method: 'photo', note: '' }
  ]
};

function isLocalHost(connectionString) {
  let host = '';
  try {
    host = new URL(connectionString).hostname.toLowerCase();
  } catch (e) {
    host = '';
  }
  if (!host) {
    const m = String(connectionString).match(/@([^/:?]+)/);
    host = m ? m[1].toLowerCase() : '';
  }
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

function sslOptionsFor(connectionString) {
  // Render + Supabase 처럼 원격 PostgreSQL 은 자체 서명 체인이 붙어 SSL(rejectUnauthorized:false) 로 연결합니다.
  return isLocalHost(connectionString) ? false : { rejectUnauthorized: false };
}

/**
 * Supabase 연결 문자열에 `?sslmode=require` 같은 값이 붙어 있으면
 * pg-connection-string 이 ssl 설정을 덮어써(검증 켜짐) 자체 서명 체인에서 연결이 실패할 수 있어요.
 * 원격 주소일 때는 sslmode/ssl 파라미터를 빼고, 위에서 정한 명시적 ssl 옵션을 쓰게 합니다.
 */
function sanitizeConnectionString(connectionString, local) {
  if (!connectionString || local) return connectionString;
  try {
    const u = new URL(connectionString);
    u.searchParams.delete('sslmode');
    u.searchParams.delete('ssl');
    return u.toString();
  } catch (e) {
    return connectionString;
  }
}

function createPgEngine({ connectionString, pool: injectedPool } = {}) {
  if (!injectedPool && !pg) {
    throw new Error('pg 패키지가 설치되어 있지 않아요. `npm install` 을 먼저 실행해 주세요.');
  }
  patchPgTypes();

  const local = connectionString ? isLocalHost(connectionString) : true;
  const ssl = connectionString ? sslOptionsFor(connectionString) : false;
  const effectiveConnectionString = connectionString
    ? sanitizeConnectionString(connectionString, local)
    : connectionString;
  const pool =
    injectedPool ||
    new pg.Pool({
      connectionString: effectiveConnectionString,
      ssl,
      max: Number(process.env.PG_POOL_MAX) || 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    });

  if (!injectedPool && pool.on) {
    pool.on('error', (err) => {
      console.error('[pg] 유휴 연결 오류:', err && err.message ? err.message : err);
    });
  }

  async function one(text, params) {
    const r = await pool.query(text, params);
    return r.rows[0] || null;
  }
  async function many(text, params) {
    const r = await pool.query(text, params);
    return r.rows;
  }
  async function tx(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (e) {
        /* 롤백 오류는 원래 오류를 우선해서 무시 */
      }
      throw err;
    } finally {
      client.release();
    }
  }

  /* ---------------- settings ---------------- */
  async function getSetting(key, fallback = null) {
    const row = await one('SELECT value FROM settings WHERE key = $1', [key]);
    return row ? row.value : fallback;
  }

  async function setSetting(key, value) {
    await pool.query(
      'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
      [key, String(value)]
    );
  }

  /* ---------------- seed ---------------- */
  async function seedIfEmpty(client) {
    const countRow = await client.query('SELECT COUNT(*)::int AS n FROM students');
    const count = countRow.rows[0] ? countRow.rows[0].n : 0;
    if (count === 0) {
      const now = Date.now();
      for (let i = 0; i < DEFAULT_STUDENTS.length; i++) {
        const s = DEFAULT_STUDENTS[i];
        const ins = await client.query(
          `INSERT INTO students (key, name, default_due, student_code, parent_code, sort, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (key) DO NOTHING
           RETURNING id`,
          [s.key, s.name, s.default_due, s.student_code, s.parent_code, s.sort, now + i]
        );
        if (!ins.rows[0]) continue;
        const sid = ins.rows[0].id;
        const items = DEFAULT_ITEMS[s.key] || [];
        for (let j = 0; j < items.length; j++) {
          const it = items[j];
          await client.query(
            'INSERT INTO items (student_id, title, method, note, created_at) VALUES ($1, $2, $3, $4, $5)',
            [sid, it.title, it.method, it.note, now + i * 100 + j]
          );
        }
      }
      console.log('[db] 첫 실행: 학생 3명과 기본 숙제 목록을 만들었어요.');
    }

    const tc = await client.query("SELECT value FROM settings WHERE key = 'teacher_code'");
    if (!tc.rows[0]) {
      await client.query(
        'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
        ['teacher_code', process.env.TEACHER_CODE || 'T-2027']
      );
    }
  }

  async function init() {
    await pool.query(SCHEMA_SQL);
    // 예전 스키마에 students.grade 가 남아 있는 경우를 정리 (새 테이블에는 처음부터 없음)
    try {
      await pool.query('ALTER TABLE students DROP COLUMN IF EXISTS grade');
    } catch (e) {
      console.warn('[db] students.grade 정리 건너뜀:', e.message);
    }
    await tx(async (client) => {
      await seedIfEmpty(client);
    });
  }

  let readyPromise = null;
  let readyResolved = false;
  function ready() {
    if (readyResolved) return Promise.resolve(true);
    if (!readyPromise) {
      readyPromise = (async () => {
        let lastErr;
        for (let attempt = 1; attempt <= 4; attempt++) {
          try {
            await init();
            readyResolved = true;
            return true;
          } catch (err) {
            lastErr = err;
            console.error(`[db] PostgreSQL 초기화 실패 (${attempt}/4):`, err && err.message ? err.message : err);
            if (attempt < 4) await new Promise((r) => setTimeout(r, attempt * 1500));
          }
        }
        readyPromise = null;
        throw lastErr;
      })();
    }
    return readyPromise;
  }

  async function ping() {
    await pool.query('SELECT 1 AS ok');
    return { ok: true, engine: 'postgres' };
  }

  function close() {
    if (pool && typeof pool.end === 'function') return pool.end();
    return Promise.resolve();
  }

  async function teacherCode() {
    // 환경변수가 있으면 항상 환경변수를 우선합니다.
    if (process.env.TEACHER_CODE) return String(process.env.TEACHER_CODE).trim();
    const v = await getSetting('teacher_code');
    return String(v || 'T-2027').trim();
  }

  /* ---------------- students ---------------- */
  function listStudents() {
    return many('SELECT * FROM students ORDER BY sort ASC, id ASC');
  }

  function getStudent(id) {
    return one('SELECT * FROM students WHERE id = $1', [id]);
  }

  function findStudentByStudentCode(code) {
    return one('SELECT * FROM students WHERE UPPER(student_code) = UPPER($1)', [code]);
  }

  function findStudentByParentCode(code) {
    return one('SELECT * FROM students WHERE UPPER(parent_code) = UPPER($1)', [code]);
  }

  async function renameStudent(id, name) {
    await pool.query('UPDATE students SET name = $1 WHERE id = $2', [name, id]);
    return getStudent(id);
  }

  function randomFourDigits() {
    return String(Math.floor(1000 + Math.random() * 9000));
  }

  /** 학생용(ST-####) · 학부모용(P-ST-####) 초대 코드를 겹치지 않게 새로 만듭니다. */
  async function generateUniqueCodes() {
    const teacher = (await teacherCode()).trim().toUpperCase();
    for (let guard = 0; guard < 200; guard++) {
      const studentCode = `ST-${randomFourDigits()}`;
      const parentCode = `P-${studentCode}`;
      const clash = await one(
        'SELECT 1 AS x FROM students WHERE student_code IN ($1, $2) OR parent_code IN ($1, $2) OR key = $3',
        [studentCode, parentCode, studentCode]
      );
      if (!clash && studentCode.toUpperCase() !== teacher) {
        return { studentCode, parentCode };
      }
    }
    throw new Error('초대 코드를 만들지 못했어요. 잠시 뒤에 다시 시도해 주세요.');
  }

  /** 이름만 받아 학생을 추가하고 학생용·학부모용 초대 코드를 함께 발급합니다. */
  async function createStudent(name) {
    const { studentCode, parentCode } = await generateUniqueCodes();
    const maxRow = await one('SELECT COALESCE(MAX(sort), 0)::int AS m FROM students');
    const maxSort = maxRow ? maxRow.m : 0;
    const key = 'stu-' + crypto.randomBytes(4).toString('hex');
    const row = await one(
      `INSERT INTO students (key, name, default_due, student_code, parent_code, sort, created_at)
       VALUES ($1, $2, '21:00', $3, $4, $5, $6) RETURNING id`,
      [key, name, studentCode, parentCode, maxSort + 1, Date.now()]
    );
    return getStudent(row.id);
  }

  async function regenerateCode(studentId, kind) {
    const st = await getStudent(studentId);
    if (!st) return null;
    const base = st.student_code.split('-')[0].replace(/^P-/, '') || 'ST';
    let code;
    let guard = 0;
    do {
      const digits = randomFourDigits();
      code = kind === 'parent' ? `P-${base}-${digits}` : `${base}-${digits}`;
      guard++;
      const clash =
        kind === 'parent'
          ? await one('SELECT 1 AS x FROM students WHERE parent_code = $1 AND id <> $2', [code, studentId])
          : await one('SELECT 1 AS x FROM students WHERE student_code = $1 AND id <> $2', [code, studentId]);
      if (!clash) break;
    } while (guard < 50);
    if (kind === 'parent') {
      await pool.query('UPDATE students SET parent_code = $1 WHERE id = $2', [code, studentId]);
    } else {
      await pool.query('UPDATE students SET student_code = $1 WHERE id = $2', [code, studentId]);
    }
    return { student: await getStudent(studentId), code, kind };
  }

  /* ---------------- items ---------------- */
  function listItems(studentId) {
    return many('SELECT * FROM items WHERE student_id = $1 ORDER BY created_at ASC, id ASC', [studentId]);
  }

  function getItem(id) {
    return one('SELECT * FROM items WHERE id = $1', [id]);
  }

  async function addItem(studentId, title, method, note) {
    const row = await one(
      'INSERT INTO items (student_id, title, method, note, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [studentId, title, method, note || '', Date.now()]
    );
    return getItem(row.id);
  }

  async function deleteItem(id) {
    await pool.query('DELETE FROM items WHERE id = $1', [id]);
  }

  /* ---------------- assignments & due ---------------- */
  function listAssignments(studentId, fromDate, toDate) {
    return many(
      `SELECT a.date, a.item_id FROM assignments a
       WHERE a.student_id = $1 AND a.date >= $2 AND a.date <= $3
       ORDER BY a.date ASC, a.item_id ASC`,
      [studentId, fromDate, toDate]
    );
  }

  async function addAssignment(studentId, date, itemId) {
    await pool.query(
      `INSERT INTO assignments (student_id, date, item_id, created_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (student_id, date, item_id) DO NOTHING`,
      [studentId, date, itemId, Date.now()]
    );
  }

  async function removeAssignment(studentId, date, itemId) {
    await pool.query('DELETE FROM assignments WHERE student_id = $1 AND date = $2 AND item_id = $3', [
      studentId,
      date,
      itemId
    ]);
  }

  async function clearFutureAssignments(studentId, fromDate, toDate) {
    await pool.query('DELETE FROM assignments WHERE student_id = $1 AND date >= $2 AND date <= $3', [
      studentId,
      fromDate,
      toDate
    ]);
  }

  function listDueTimes(studentId, fromDate, toDate) {
    return many('SELECT date, due FROM due_times WHERE student_id = $1 AND date >= $2 AND date <= $3', [
      studentId,
      fromDate,
      toDate
    ]);
  }

  async function getDue(studentId, date) {
    const row = await one('SELECT due FROM due_times WHERE student_id = $1 AND date = $2', [studentId, date]);
    if (row) return row.due;
    const st = await getStudent(studentId);
    return st ? st.default_due : '21:00';
  }

  async function setDue(studentId, date, due) {
    await pool.query(
      `INSERT INTO due_times (student_id, date, due) VALUES ($1, $2, $3)
       ON CONFLICT (student_id, date) DO UPDATE SET due = EXCLUDED.due`,
      [studentId, date, due]
    );
  }

  /* ---------------- submissions & reviews ---------------- */
  function getSubmission(studentId, date, itemId) {
    return one('SELECT * FROM submissions WHERE student_id = $1 AND date = $2 AND item_id = $3', [
      studentId,
      date,
      itemId
    ]);
  }

  function getSubmissionById(id) {
    return one('SELECT * FROM submissions WHERE id = $1', [id]);
  }

  function getReview(submissionId) {
    return one('SELECT * FROM reviews WHERE submission_id = $1', [submissionId]);
  }

  async function addSubmission({ studentId, itemId, date, kind, fileName, thumbName, originalName, mime, size }) {
    const row = await one(
      `INSERT INTO submissions (student_id, item_id, date, kind, file_name, thumb_name, original_name, mime, size, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [studentId, itemId, date, kind, fileName, thumbName || '', originalName || '', mime || '', size || 0, Date.now()]
    );
    return getSubmissionById(row.id);
  }

  async function deleteSubmission(id) {
    await pool.query('DELETE FROM submissions WHERE id = $1', [id]);
  }

  async function confirmSubmission(submissionId, feedback) {
    await pool.query(
      `INSERT INTO reviews (submission_id, feedback, reviewed_at) VALUES ($1, $2, $3)
       ON CONFLICT (submission_id) DO UPDATE SET feedback = EXCLUDED.feedback, reviewed_at = EXCLUDED.reviewed_at`,
      [submissionId, feedback || '', Date.now()]
    );
    return getReview(submissionId);
  }

  /** 이번 주(또는 기간) 제출물: 제출 + 항목 제목 + 리뷰 */
  function listSubmissionsBetween(studentId, fromDate, toDate) {
    return many(
      `SELECT s.*, i.title AS item_title, i.method AS item_method,
              r.feedback AS feedback, r.reviewed_at AS reviewed_at
       FROM submissions s
       JOIN items i ON i.id = s.item_id
       LEFT JOIN reviews r ON r.submission_id = s.id
       WHERE s.student_id = $1 AND s.date >= $2 AND s.date <= $3
       ORDER BY s.created_at DESC, s.id DESC`,
      [studentId, fromDate, toDate]
    );
  }

  function listHistory(studentId, limit = 60) {
    return many(
      `SELECT s.*, i.title AS item_title, i.method AS item_method,
              r.feedback AS feedback, r.reviewed_at AS reviewed_at
       FROM submissions s
       JOIN items i ON i.id = s.item_id
       LEFT JOIN reviews r ON r.submission_id = s.id
       WHERE s.student_id = $1
       ORDER BY s.created_at DESC, s.id DESC
       LIMIT $2`,
      [studentId, limit]
    );
  }

  function listPendingSubmissions() {
    return many(
      `SELECT s.*, i.title AS item_title, i.method AS item_method,
              st.name AS student_name
       FROM submissions s
       JOIN items i ON i.id = s.item_id
       JOIN students st ON st.id = s.student_id
       LEFT JOIN reviews r ON r.submission_id = s.id
       WHERE r.submission_id IS NULL
       ORDER BY s.created_at DESC, s.id DESC`
    );
  }

  function listConfirmedSubmissions(limit = 30) {
    return many(
      `SELECT s.*, i.title AS item_title, i.method AS item_method,
              st.name AS student_name,
              r.feedback AS feedback, r.reviewed_at AS reviewed_at
       FROM submissions s
       JOIN items i ON i.id = s.item_id
       JOIN students st ON st.id = s.student_id
       JOIN reviews r ON r.submission_id = s.id
       ORDER BY r.reviewed_at DESC, s.id DESC
       LIMIT $1`,
      [limit]
    );
  }

  /* ---------------- plan sends ---------------- */
  async function recordPlanSend(studentId, weekStart, count) {
    const now = Date.now();
    await pool.query('INSERT INTO plan_sends (student_id, week_start, count, sent_at) VALUES ($1, $2, $3, $4)', [
      studentId,
      weekStart,
      count,
      now
    ]);
    return now;
  }

  function latestPlanSend(studentId, weekStart) {
    return one(
      'SELECT * FROM plan_sends WHERE student_id = $1 AND week_start = $2 ORDER BY sent_at DESC LIMIT 1',
      [studentId, weekStart]
    );
  }

  /* ---------------- notifications ---------------- */
  async function addNotification(audience, studentId, type, text, tone) {
    const row = await one(
      'INSERT INTO notifications (audience, student_id, type, text, tone, created_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [audience, studentId || null, type, text, tone || null, Date.now()]
    );
    return getNotification(row.id);
  }

  function getNotification(id) {
    return one('SELECT * FROM notifications WHERE id = $1', [id]);
  }

  const NOTIF_SELECT = `
  SELECT n.*, st.name AS student_name
  FROM notifications n
  LEFT JOIN students st ON st.id = n.student_id`;

  function listTeacherNotifications(limit = 100) {
    return many(
      `${NOTIF_SELECT} WHERE n.audience = 'teacher' ORDER BY n.created_at DESC, n.id DESC LIMIT $1`,
      [limit]
    );
  }

  function listStudentNotifications(studentId, limit = 30) {
    return many(
      `${NOTIF_SELECT} WHERE n.audience = 'student' AND n.student_id = $1 ORDER BY n.created_at DESC, n.id DESC LIMIT $2`,
      [studentId, limit]
    );
  }

  async function countUnreadTeacher() {
    const row = await one(
      "SELECT COUNT(*)::int AS n FROM notifications WHERE audience = 'teacher' AND read_at IS NULL"
    );
    return row ? row.n : 0;
  }

  async function markNotificationRead(id) {
    await pool.query('UPDATE notifications SET read_at = $1 WHERE id = $2 AND read_at IS NULL', [Date.now(), id]);
  }

  async function markAllTeacherRead() {
    await pool.query("UPDATE notifications SET read_at = $1 WHERE audience = 'teacher' AND read_at IS NULL", [
      Date.now()
    ]);
  }

  async function markMissedReadForDay(studentId, date, dateStrOf) {
    // 그 날짜(한국 시간)에 생긴 '미제출' 알림만 읽음 처리합니다.
    const rows = await many(
      "SELECT id, created_at FROM notifications WHERE type = 'missed' AND student_id = $1 AND read_at IS NULL",
      [studentId]
    );
    const now = Date.now();
    let count = 0;
    for (const r of rows) {
      if (dateStrOf(r.created_at) === date) {
        await pool.query('UPDATE notifications SET read_at = $1 WHERE id = $2', [now, r.id]);
        count++;
      }
    }
    return count;
  }

  /* ---------------- missed alerts ---------------- */
  async function hasMissedAlert(studentId, date) {
    const row = await one('SELECT 1 AS x FROM missed_alerts WHERE student_id = $1 AND date = $2', [
      studentId,
      date
    ]);
    return !!row;
  }

  async function recordMissedAlert(studentId, date) {
    await pool.query(
      'INSERT INTO missed_alerts (student_id, date, sent_at) VALUES ($1, $2, $3) ON CONFLICT (student_id, date) DO NOTHING',
      [studentId, date, Date.now()]
    );
  }

  /* ---------------- sessions ---------------- */
  async function createSession(token, role, studentId) {
    const now = Date.now();
    const expires = now + 30 * 24 * 60 * 60 * 1000; // 30일
    await pool.query(
      'INSERT INTO sessions (token, role, student_id, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)',
      [token, role, studentId || null, now, expires]
    );
    return expires;
  }

  function getSession(token) {
    return one('SELECT * FROM sessions WHERE token = $1', [token]);
  }

  async function deleteSession(token) {
    await pool.query('DELETE FROM sessions WHERE token = $1', [token]);
  }

  async function cleanupSessions() {
    await pool.query('DELETE FROM sessions WHERE expires_at < $1', [Date.now()]);
  }

  /* ---------------- push subscriptions & logs ---------------- */
  async function savePushSubscription({ endpoint, role, studentId, p256dh, auth, userAgent }) {
    await pool.query(
      `INSERT INTO push_subscriptions (endpoint, role, student_id, p256dh, auth, user_agent, created_at, fail_count)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 0)
       ON CONFLICT (endpoint) DO UPDATE SET
         role = EXCLUDED.role,
         student_id = EXCLUDED.student_id,
         p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth,
         user_agent = EXCLUDED.user_agent,
         fail_count = 0`,
      [endpoint, role, studentId || null, p256dh, auth, userAgent || '', Date.now()]
    );
  }

  async function deletePushSubscription(endpoint) {
    await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
  }

  function listPushSubscriptions(role, studentId) {
    if (role === 'teacher') {
      return many("SELECT * FROM push_subscriptions WHERE role = 'teacher'");
    }
    return many('SELECT * FROM push_subscriptions WHERE role = $1 AND student_id = $2', [role, studentId || null]);
  }

  async function touchPushSubscription(endpoint, ok, errText) {
    if (ok) {
      await pool.query('UPDATE push_subscriptions SET last_ok_at = $1, fail_count = 0 WHERE endpoint = $2', [
        Date.now(),
        endpoint
      ]);
    } else {
      await pool.query(
        'UPDATE push_subscriptions SET last_fail_at = $1, fail_count = fail_count + 1 WHERE endpoint = $2',
        [Date.now(), endpoint]
      );
    }
    void errText;
  }

  async function logPush({ audience, studentId, title, body, endpoint, status, error }) {
    const hint = endpoint ? String(endpoint).slice(0, 80) : '';
    await pool.query(
      'INSERT INTO push_logs (audience, student_id, title, body, endpoint_hint, status, error, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [audience, studentId || null, title, body, hint, status, error || '', Date.now()]
    );
  }

  function listPushLogs(limit = 20) {
    return many('SELECT * FROM push_logs ORDER BY id DESC LIMIT $1', [limit]);
  }

  function countPushSubscriptions() {
    return many('SELECT role, student_id, COUNT(*)::int AS n FROM push_subscriptions GROUP BY role, student_id');
  }

  return {
    engine: 'postgres',
    pool,
    ready,
    ping,
    close,
    getSetting,
    setSetting,
    teacherCode,
    listStudents,
    getStudent,
    findStudentByStudentCode,
    findStudentByParentCode,
    renameStudent,
    createStudent,
    regenerateCode,
    listItems,
    getItem,
    addItem,
    deleteItem,
    listAssignments,
    addAssignment,
    removeAssignment,
    clearFutureAssignments,
    listDueTimes,
    getDue,
    setDue,
    getSubmission,
    getSubmissionById,
    getReview,
    addSubmission,
    deleteSubmission,
    confirmSubmission,
    listSubmissionsBetween,
    listHistory,
    listPendingSubmissions,
    listConfirmedSubmissions,
    recordPlanSend,
    latestPlanSend,
    addNotification,
    getNotification,
    listTeacherNotifications,
    listStudentNotifications,
    countUnreadTeacher,
    markNotificationRead,
    markAllTeacherRead,
    markMissedReadForDay,
    hasMissedAlert,
    recordMissedAlert,
    createSession,
    getSession,
    deleteSession,
    cleanupSessions,
    savePushSubscription,
    deletePushSubscription,
    listPushSubscriptions,
    touchPushSubscription,
    logPush,
    listPushLogs,
    countPushSubscriptions
  };
}

module.exports = { createPgEngine, SCHEMA_SQL, isLocalHost, sslOptionsFor, sanitizeConnectionString };
