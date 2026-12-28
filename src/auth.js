'use strict';

const crypto = require('crypto');
const db = require('./db');

function normalizeCode(code) {
  return String(code || '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

/**
 * 초대 코드 하나로 역할을 판별합니다.
 *  - 선생님 코드 → teacher
 *  - 학생 코드   → student (본인만)
 *  - 학부모 코드 → parent (본인 자녀 보기 전용)
 */
async function resolveCode(rawCode) {
  const code = normalizeCode(rawCode);
  if (!code) return null;

  if (code === normalizeCode(await db.teacherCode())) {
    return { role: 'teacher', student: null };
  }
  const stu = await db.findStudentByStudentCode(code);
  if (stu) return { role: 'student', student: stu };

  const parent = await db.findStudentByParentCode(code);
  if (parent) return { role: 'parent', student: parent };

  return null;
}

async function createSession(role, studentId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = await db.createSession(token, role, studentId);
  return { token, expiresAt };
}

function tokenFromRequest(req) {
  const h = req.headers.authorization || '';
  if (h.toLowerCase().startsWith('bearer ')) return h.slice(7).trim();
  if (req.query && typeof req.query.t === 'string' && req.query.t) return req.query.t; // 미디어 태그용
  return null;
}

async function loadSessionRaw(token) {
  if (!token) return null;
  const s = await db.getSession(token);
  if (!s) return null;
  if (Number(s.expires_at) < Date.now()) {
    await db.deleteSession(token);
    return null;
  }
  return s;
}

/** API용: Authorization: Bearer <token> 만 허용 */
async function requireAuth(req, res, next) {
  try {
    const h = req.headers.authorization || '';
    const token = h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : null;
    const s = await loadSessionRaw(token);
    if (!s) return res.status(401).json({ error: '로그인이 필요해요. 초대 코드로 다시 입장해 주세요.', code: 'UNAUTHORIZED' });
    let student = null;
    if (s.student_id) {
      student = await db.getStudent(s.student_id);
      if (!student) return res.status(401).json({ error: '학생 정보를 찾을 수 없어요.', code: 'UNAUTHORIZED' });
    }
    req.session = s;
    req.student = student;
    req.token = token;
    next();
  } catch (err) {
    next(err);
  }
}

/** 미디어용: 헤더 또는 ?t= 토큰 허용 */
async function requireAuthOrQueryToken(req, res, next) {
  try {
    const token = tokenFromRequest(req);
    const s = await loadSessionRaw(token);
    if (!s) return res.status(401).json({ error: '로그인이 필요해요.', code: 'UNAUTHORIZED' });
    let student = null;
    if (s.student_id) student = await db.getStudent(s.student_id);
    req.session = s;
    req.student = student;
    req.token = token;
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session) return res.status(401).json({ error: '로그인이 필요해요.', code: 'UNAUTHORIZED' });
    if (!roles.includes(req.session.role)) {
      return res.status(403).json({ error: '이 화면에서는 할 수 없는 일이에요.', code: 'FORBIDDEN' });
    }
    next();
  };
}

/* 간단한 로그인 시도 제한 (같은 IP에서 5분에 20회까지) */
const attempts = new Map();
function loginRateLimit(req, res, next) {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const rec = attempts.get(ip);
  if (rec && now < rec.resetAt && rec.count >= 20) {
    return res.status(429).json({ error: '시도가 너무 많아요. 5분 뒤에 다시 시도해 주세요.', code: 'RATE_LIMIT' });
  }
  if (!rec || now >= rec.resetAt) {
    attempts.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
  } else {
    rec.count++;
  }
  next();
}

module.exports = {
  normalizeCode,
  resolveCode,
  createSession,
  requireAuth,
  requireAuthOrQueryToken,
  requireRole,
  loadSessionRaw,
  loginRateLimit
};
