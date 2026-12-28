'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..', '..');
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || 'data');
const UPLOAD_DIR = path.resolve(ROOT, process.env.UPLOAD_DIR || path.join(DATA_DIR, 'uploads'));

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const DB_FILE = path.join(DATA_DIR, 'app.db');
const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  default_due TEXT NOT NULL DEFAULT '21:00',
  student_code TEXT NOT NULL UNIQUE,
  parent_code TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  method TEXT NOT NULL CHECK(method IN ('photo','video')),
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS assignments (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (student_id, date, item_id)
);

CREATE TABLE IF NOT EXISTS due_times (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  due TEXT NOT NULL,
  PRIMARY KEY (student_id, date)
);

CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('photo','video')),
  file_name TEXT NOT NULL DEFAULT '',
  thumb_name TEXT NOT NULL DEFAULT '',
  original_name TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (student_id, date, item_id)
);

CREATE TABLE IF NOT EXISTS reviews (
  submission_id INTEGER PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE,
  feedback TEXT NOT NULL DEFAULT '',
  reviewed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS plan_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  audience TEXT NOT NULL CHECK(audience IN ('teacher','student')),
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  tone TEXT,
  created_at INTEGER NOT NULL,
  read_at INTEGER
);

CREATE TABLE IF NOT EXISTS missed_alerts (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (student_id, date)
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK(role IN ('teacher','student','parent')),
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  student_id INTEGER,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_ok_at INTEGER,
  last_fail_at INTEGER,
  fail_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS push_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  audience TEXT NOT NULL,
  student_id INTEGER,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  endpoint_hint TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
`);

/*
 * 예전 버전 DB에는 students.grade 컬럼이 남아 있을 수 있어요.
 * 앱은 이제 학생을 '이름'으로만 구분하므로 이 컬럼을 정리합니다.
 * (새 students 테이블에는 grade 컬럼이 처음부터 없습니다.)
 */
function removeLegacyGradeColumn() {
  const cols = db.prepare('PRAGMA table_info(students)').all();
  if (!cols.some((c) => c.name === 'grade')) return;
  try {
    db.exec('ALTER TABLE students DROP COLUMN grade');
    console.log('[db] 예전 students.grade 컬럼을 정리했어요.');
  } catch (e) {
    // DROP COLUMN 을 지원하지 않는 예전 SQLite면 테이블을 새로 만들어 옮깁니다.
    db.pragma('foreign_keys = OFF');
    const tx = db.transaction(() => {
      db.exec(`
        CREATE TABLE students_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          key TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          default_due TEXT NOT NULL DEFAULT '21:00',
          student_code TEXT NOT NULL UNIQUE,
          parent_code TEXT NOT NULL UNIQUE,
          sort INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );
        INSERT INTO students_new (id, key, name, default_due, student_code, parent_code, sort, created_at)
        SELECT id, key, name, default_due, student_code, parent_code, sort, created_at FROM students;
        DROP TABLE students;
        ALTER TABLE students_new RENAME TO students;
      `);
    });
    tx();
    db.pragma('foreign_keys = ON');
    console.log('[db] 예전 students 테이블을 새 형식으로 정리했어요.');
  }
}
removeLegacyGradeColumn();

/* ---------------- settings ---------------- */
const getSettingStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
const setSettingStmt = db.prepare(
  'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
);

function getSetting(key, fallback = null) {
  const row = getSettingStmt.get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  setSettingStmt.run(key, String(value));
}

/* ---------------- seed ---------------- */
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

function seedIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM students').get().n;
  if (count === 0) {
    const now = Date.now();
    const ins = db.prepare(
      `INSERT INTO students (key, name, default_due, student_code, parent_code, sort, created_at)
       VALUES (@key, @name, @default_due, @student_code, @parent_code, @sort, @created_at)`
    );
    const insItem = db.prepare(
      'INSERT INTO items (student_id, title, method, note, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    const tx = db.transaction(() => {
      DEFAULT_STUDENTS.forEach((s, i) => {
        const info = ins.run({ ...s, created_at: now + i });
        const sid = Number(info.lastInsertRowid);
        (DEFAULT_ITEMS[s.key] || []).forEach((it, j) => {
          insItem.run(sid, it.title, it.method, it.note, now + i * 100 + j);
        });
      });
    });
    tx();
    console.log('[db] 첫 실행: 학생 3명과 기본 숙제 목록을 만들었어요.');
  }

  if (!getSetting('teacher_code')) {
    setSetting('teacher_code', process.env.TEACHER_CODE || 'T-2027');
  }
}

seedIfEmpty();

function teacherCode() {
  // 환경변수가 있으면 항상 환경변수를 우선합니다.
  return String(process.env.TEACHER_CODE || getSetting('teacher_code') || 'T-2027').trim();
}

/* ---------------- students ---------------- */
function listStudents() {
  return db.prepare('SELECT * FROM students ORDER BY sort ASC, id ASC').all();
}

function getStudent(id) {
  return db.prepare('SELECT * FROM students WHERE id = ?').get(id) || null;
}

function findStudentByStudentCode(code) {
  return db.prepare('SELECT * FROM students WHERE UPPER(student_code) = UPPER(?)').get(code) || null;
}

function findStudentByParentCode(code) {
  return db.prepare('SELECT * FROM students WHERE UPPER(parent_code) = UPPER(?)').get(code) || null;
}

function renameStudent(id, name) {
  db.prepare('UPDATE students SET name = ? WHERE id = ?').run(name, id);
  return getStudent(id);
}

function randomFourDigits() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

/** 학생용(ST-####) · 학부모용(P-ST-####) 초대 코드를 겹치지 않게 새로 만듭니다. */
function generateUniqueCodes() {
  for (let guard = 0; guard < 200; guard++) {
    const studentCode = `ST-${randomFourDigits()}`;
    const parentCode = `P-${studentCode}`;
    const clash = db
      .prepare(
        'SELECT 1 FROM students WHERE student_code IN (?, ?) OR parent_code IN (?, ?) OR key = ?'
      )
      .get(studentCode, parentCode, studentCode, parentCode, studentCode);
    if (!clash && studentCode.toUpperCase() !== teacherCode().trim().toUpperCase()) {
      return { studentCode, parentCode };
    }
  }
  throw new Error('초대 코드를 만들지 못했어요. 잠시 뒤에 다시 시도해 주세요.');
}

/** 이름만 받아 학생을 추가하고 학생용·학부모용 초대 코드를 함께 발급합니다. */
function createStudent(name) {
  const { studentCode, parentCode } = generateUniqueCodes();
  const maxSort = db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM students').get().m;
  const key = 'stu-' + crypto.randomBytes(4).toString('hex');
  const info = db
    .prepare(
      `INSERT INTO students (key, name, default_due, student_code, parent_code, sort, created_at)
       VALUES (?, ?, '21:00', ?, ?, ?, ?)`
    )
    .run(key, name, studentCode, parentCode, maxSort + 1, Date.now());
  return getStudent(Number(info.lastInsertRowid));
}

function regenerateCode(studentId, kind) {
  const st = getStudent(studentId);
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
        ? db.prepare('SELECT 1 FROM students WHERE parent_code = ? AND id <> ?').get(code, studentId)
        : db.prepare('SELECT 1 FROM students WHERE student_code = ? AND id <> ?').get(code, studentId);
    if (!clash) break;
  } while (guard < 50);
  if (kind === 'parent') {
    db.prepare('UPDATE students SET parent_code = ? WHERE id = ?').run(code, studentId);
  } else {
    db.prepare('UPDATE students SET student_code = ? WHERE id = ?').run(code, studentId);
  }
  return { student: getStudent(studentId), code, kind };
}

/* ---------------- items ---------------- */
function listItems(studentId) {
  return db
    .prepare('SELECT * FROM items WHERE student_id = ? ORDER BY created_at ASC, id ASC')
    .all(studentId);
}

function getItem(id) {
  return db.prepare('SELECT * FROM items WHERE id = ?').get(id) || null;
}

function addItem(studentId, title, method, note) {
  const info = db
    .prepare('INSERT INTO items (student_id, title, method, note, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(studentId, title, method, note || '', Date.now());
  return getItem(Number(info.lastInsertRowid));
}

function deleteItem(id) {
  db.prepare('DELETE FROM items WHERE id = ?').run(id);
}

/* ---------------- assignments & due ---------------- */
function listAssignments(studentId, fromDate, toDate) {
  return db
    .prepare(
      `SELECT a.date, a.item_id FROM assignments a
       WHERE a.student_id = ? AND a.date >= ? AND a.date <= ?
       ORDER BY a.date ASC, a.item_id ASC`
    )
    .all(studentId, fromDate, toDate);
}

function addAssignment(studentId, date, itemId) {
  db.prepare(
    'INSERT OR IGNORE INTO assignments (student_id, date, item_id, created_at) VALUES (?, ?, ?, ?)'
  ).run(studentId, date, itemId, Date.now());
}

function removeAssignment(studentId, date, itemId) {
  db.prepare('DELETE FROM assignments WHERE student_id = ? AND date = ? AND item_id = ?').run(
    studentId,
    date,
    itemId
  );
}

function clearFutureAssignments(studentId, fromDate, toDate) {
  db.prepare('DELETE FROM assignments WHERE student_id = ? AND date >= ? AND date <= ?').run(
    studentId,
    fromDate,
    toDate
  );
}

function listDueTimes(studentId, fromDate, toDate) {
  return db
    .prepare('SELECT date, due FROM due_times WHERE student_id = ? AND date >= ? AND date <= ?')
    .all(studentId, fromDate, toDate);
}

function getDue(studentId, date) {
  const row = db.prepare('SELECT due FROM due_times WHERE student_id = ? AND date = ?').get(studentId, date);
  if (row) return row.due;
  const st = getStudent(studentId);
  return st ? st.default_due : '21:00';
}

function setDue(studentId, date, due) {
  db.prepare(
    `INSERT INTO due_times (student_id, date, due) VALUES (?, ?, ?)
     ON CONFLICT(student_id, date) DO UPDATE SET due = excluded.due`
  ).run(studentId, date, due);
}

/* ---------------- submissions & reviews ---------------- */
function getSubmission(studentId, date, itemId) {
  return (
    db
      .prepare('SELECT * FROM submissions WHERE student_id = ? AND date = ? AND item_id = ?')
      .get(studentId, date, itemId) || null
  );
}

function getSubmissionById(id) {
  return db.prepare('SELECT * FROM submissions WHERE id = ?').get(id) || null;
}

function getReview(submissionId) {
  return db.prepare('SELECT * FROM reviews WHERE submission_id = ?').get(submissionId) || null;
}

function addSubmission({ studentId, itemId, date, kind, fileName, thumbName, originalName, mime, size }) {
  const info = db
    .prepare(
      `INSERT INTO submissions (student_id, item_id, date, kind, file_name, thumb_name, original_name, mime, size, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(studentId, itemId, date, kind, fileName, thumbName || '', originalName || '', mime || '', size || 0, Date.now());
  return getSubmissionById(Number(info.lastInsertRowid));
}

function deleteSubmission(id) {
  db.prepare('DELETE FROM submissions WHERE id = ?').run(id);
}

function confirmSubmission(submissionId, feedback) {
  db.prepare(
    `INSERT INTO reviews (submission_id, feedback, reviewed_at) VALUES (?, ?, ?)
     ON CONFLICT(submission_id) DO UPDATE SET feedback = excluded.feedback, reviewed_at = excluded.reviewed_at`
  ).run(submissionId, feedback || '', Date.now());
  return getReview(submissionId);
}

/** 이번 주(또는 기간) 제출물: 제출 + 항목 제목 + 리뷰 */
function listSubmissionsBetween(studentId, fromDate, toDate) {
  return db
    .prepare(
      `SELECT s.*, i.title AS item_title, i.method AS item_method,
              r.feedback AS feedback, r.reviewed_at AS reviewed_at
       FROM submissions s
       JOIN items i ON i.id = s.item_id
       LEFT JOIN reviews r ON r.submission_id = s.id
       WHERE s.student_id = ? AND s.date >= ? AND s.date <= ?
       ORDER BY s.created_at DESC, s.id DESC`
    )
    .all(studentId, fromDate, toDate);
}

function listHistory(studentId, limit = 60) {
  return db
    .prepare(
      `SELECT s.*, i.title AS item_title, i.method AS item_method,
              r.feedback AS feedback, r.reviewed_at AS reviewed_at
       FROM submissions s
       JOIN items i ON i.id = s.item_id
       LEFT JOIN reviews r ON r.submission_id = s.id
       WHERE s.student_id = ?
       ORDER BY s.created_at DESC, s.id DESC
       LIMIT ?`
    )
    .all(studentId, limit);
}

function listPendingSubmissions() {
  return db
    .prepare(
      `SELECT s.*, i.title AS item_title, i.method AS item_method,
              st.name AS student_name
       FROM submissions s
       JOIN items i ON i.id = s.item_id
       JOIN students st ON st.id = s.student_id
       LEFT JOIN reviews r ON r.submission_id = s.id
       WHERE r.submission_id IS NULL
       ORDER BY s.created_at DESC, s.id DESC`
    )
    .all();
}

function listConfirmedSubmissions(limit = 30) {
  return db
    .prepare(
      `SELECT s.*, i.title AS item_title, i.method AS item_method,
              st.name AS student_name,
              r.feedback AS feedback, r.reviewed_at AS reviewed_at
       FROM submissions s
       JOIN items i ON i.id = s.item_id
       JOIN students st ON st.id = s.student_id
       JOIN reviews r ON r.submission_id = s.id
       ORDER BY r.reviewed_at DESC, s.id DESC
       LIMIT ?`
    )
    .all(limit);
}

/* ---------------- plan sends ---------------- */
function recordPlanSend(studentId, weekStart, count) {
  const now = Date.now();
  db.prepare('INSERT INTO plan_sends (student_id, week_start, count, sent_at) VALUES (?, ?, ?, ?)').run(
    studentId,
    weekStart,
    count,
    now
  );
  return now;
}

function latestPlanSend(studentId, weekStart) {
  return (
    db
      .prepare('SELECT * FROM plan_sends WHERE student_id = ? AND week_start = ? ORDER BY sent_at DESC LIMIT 1')
      .get(studentId, weekStart) || null
  );
}

/* ---------------- notifications ---------------- */
function addNotification(audience, studentId, type, text, tone) {
  const info = db
    .prepare(
      'INSERT INTO notifications (audience, student_id, type, text, tone, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(audience, studentId || null, type, text, tone || null, Date.now());
  return getNotification(Number(info.lastInsertRowid));
}

function getNotification(id) {
  return db.prepare('SELECT * FROM notifications WHERE id = ?').get(id) || null;
}

const NOTIF_SELECT = `
  SELECT n.*, st.name AS student_name
  FROM notifications n
  LEFT JOIN students st ON st.id = n.student_id`;

function listTeacherNotifications(limit = 100) {
  return db
    .prepare(`${NOTIF_SELECT} WHERE n.audience = 'teacher' ORDER BY n.created_at DESC, n.id DESC LIMIT ?`)
    .all(limit);
}

function listStudentNotifications(studentId, limit = 30) {
  return db
    .prepare(
      `${NOTIF_SELECT} WHERE n.audience = 'student' AND n.student_id = ? ORDER BY n.created_at DESC, n.id DESC LIMIT ?`
    )
    .all(studentId, limit);
}

function countUnreadTeacher() {
  return db
    .prepare("SELECT COUNT(*) AS n FROM notifications WHERE audience = 'teacher' AND read_at IS NULL")
    .get().n;
}

function markNotificationRead(id) {
  db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND read_at IS NULL').run(Date.now(), id);
}

function markAllTeacherRead() {
  db.prepare("UPDATE notifications SET read_at = ? WHERE audience = 'teacher' AND read_at IS NULL").run(Date.now());
}

function markMissedReadForDay(studentId, date, dateStrOf) {
  // 그 날짜(한국 시간)에 생긴 '미제출' 알림만 읽음 처리합니다.
  const rows = db
    .prepare(
      "SELECT id, created_at FROM notifications WHERE type = 'missed' AND student_id = ? AND read_at IS NULL"
    )
    .all(studentId);
  const upd = db.prepare('UPDATE notifications SET read_at = ? WHERE id = ?');
  const now = Date.now();
  let count = 0;
  for (const r of rows) {
    if (dateStrOf(r.created_at) === date) {
      upd.run(now, r.id);
      count++;
    }
  }
  return count;
}

/* ---------------- missed alerts ---------------- */
function hasMissedAlert(studentId, date) {
  return !!db.prepare('SELECT 1 FROM missed_alerts WHERE student_id = ? AND date = ?').get(studentId, date);
}

function recordMissedAlert(studentId, date) {
  db.prepare('INSERT OR IGNORE INTO missed_alerts (student_id, date, sent_at) VALUES (?, ?, ?)').run(
    studentId,
    date,
    Date.now()
  );
}

/* ---------------- sessions ---------------- */
function createSession(token, role, studentId) {
  const now = Date.now();
  const expires = now + 30 * 24 * 60 * 60 * 1000; // 30일
  db.prepare('INSERT INTO sessions (token, role, student_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    token,
    role,
    studentId || null,
    now,
    expires
  );
  return expires;
}

function getSession(token) {
  return db.prepare('SELECT * FROM sessions WHERE token = ?').get(token) || null;
}

function deleteSession(token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function cleanupSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

/* ---------------- push subscriptions & logs ---------------- */
function savePushSubscription({ endpoint, role, studentId, p256dh, auth, userAgent }) {
  db.prepare(
    `INSERT INTO push_subscriptions (endpoint, role, student_id, p256dh, auth, user_agent, created_at, fail_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT(endpoint) DO UPDATE SET
       role = excluded.role,
       student_id = excluded.student_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent,
       fail_count = 0`
  ).run(endpoint, role, studentId || null, p256dh, auth, userAgent || '', Date.now());
}

function deletePushSubscription(endpoint) {
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
}

function listPushSubscriptions(role, studentId) {
  if (role === 'teacher') {
    return db.prepare("SELECT * FROM push_subscriptions WHERE role = 'teacher'").all();
  }
  return db
    .prepare("SELECT * FROM push_subscriptions WHERE role = ? AND student_id = ?")
    .all(role, studentId || null);
}

function touchPushSubscription(endpoint, ok, errText) {
  if (ok) {
    db.prepare(
      'UPDATE push_subscriptions SET last_ok_at = ?, fail_count = 0 WHERE endpoint = ?'
    ).run(Date.now(), endpoint);
  } else {
    db.prepare(
      'UPDATE push_subscriptions SET last_fail_at = ?, fail_count = fail_count + 1 WHERE endpoint = ?'
    ).run(Date.now(), endpoint);
  }
}

function logPush({ audience, studentId, title, body, endpoint, status, error }) {
  const hint = endpoint ? String(endpoint).slice(0, 80) : '';
  db.prepare(
    'INSERT INTO push_logs (audience, student_id, title, body, endpoint_hint, status, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(audience, studentId || null, title, body, hint, status, error || '', Date.now());
}

function listPushLogs(limit = 20) {
  return db.prepare('SELECT * FROM push_logs ORDER BY id DESC LIMIT ?').all(limit);
}

function countPushSubscriptions() {
  return db
    .prepare(
      `SELECT role, student_id, COUNT(*) AS n FROM push_subscriptions GROUP BY role, student_id`
    )
    .all();
}

/* ---------------- 엔진 메타 (공통 인터페이스) ---------------- */
const ENGINE = 'sqlite';

/** SQLite 는 시작 시점에 이미 스키마·시드가 동기로 끝나 있어요. */
function ready() {
  return Promise.resolve(true);
}

/** 가벼운 연결 확인 (SELECT 1) */
function ping() {
  db.prepare('SELECT 1 AS ok').get();
  return { ok: true, engine: ENGINE };
}

function close() {
  try {
    db.close();
  } catch (e) {
    /* 이미 닫혔으면 무시 */
  }
}

module.exports = {
  engine: ENGINE,
  ready,
  ping,
  close,
  db,
  DATA_DIR,
  UPLOAD_DIR,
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
