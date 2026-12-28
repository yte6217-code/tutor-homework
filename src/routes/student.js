'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const T = require('../time');
const db = require('../db');
const auth = require('../auth');
const { studentHome, subPayload } = require('../data');
const { notify } = require('../notify');

const router = express.Router();

// 이 라우터는 '학생' 세션만 허용하고, 모든 동작은 세션의 학생 본인에게만 적용됩니다.
router.use(auth.requireAuth, auth.requireRole('student'));

/* ---------- 업로드 설정 ---------- */
const MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'video/3gpp': '.3gp'
};

function extForFile(file) {
  const byMime = MIME_EXT[file.mimetype];
  if (byMime) return byMime;
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (/^\.[a-z0-9]{1,5}$/.test(ext)) return ext;
  return '.bin';
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, db.UPLOAD_DIR),
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + extForFile(file))
  }),
  limits: { fileSize: 60 * 1024 * 1024, files: 2 },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '');
    if (file.fieldname === 'thumb') {
      if (mime.startsWith('image/')) return cb(null, true);
      return cb(Object.assign(new Error('썸네일은 이미지여야 해요.'), { status: 400 }));
    }
    if (file.fieldname === 'file') {
      if (mime.startsWith('image/') || mime.startsWith('video/')) return cb(null, true);
      return cb(Object.assign(new Error('사진 또는 영상 파일만 올릴 수 있어요.'), { status: 400 }));
    }
    cb(Object.assign(new Error('알 수 없는 파일 칸이에요.'), { status: 400 }));
  }
});

const uploadFields = upload.fields([
  { name: 'file', maxCount: 1 },
  { name: 'thumb', maxCount: 1 }
]);

function cleanupFiles(files) {
  if (!files) return;
  for (const arr of Object.values(files)) {
    for (const f of arr || []) {
      try {
        fs.unlinkSync(f.path);
      } catch (e) {
        /* 이미 지워졌거나 없으면 무시 */
      }
    }
  }
}

function unlinkUpload(names) {
  for (const name of names) {
    if (!name) continue;
    try {
      fs.unlinkSync(path.join(db.UPLOAD_DIR, path.basename(name)));
    } catch (e) {
      /* 무시 */
    }
  }
}

/* ---------- 조회 ---------- */
router.get('/home', (req, res) => {
  res.json(studentHome(req.student, req.token));
});

/* ---------- 계획(요일 배분 · 마감 시간) ---------- */
function weekBounds() {
  const today = T.todayStr();
  const weekStart = T.weekStartOf(today);
  const weekEnd = T.addDays(weekStart, 6);
  return { today, weekStart, weekEnd };
}

function checkPlanDate(date) {
  const { today, weekStart, weekEnd } = weekBounds();
  if (!T.isValidDate(date)) return { error: '날짜가 올바르지 않아요.' };
  if (date < weekStart || date > weekEnd) return { error: '이번 주 날짜만 고를 수 있어요.' };
  if (date < today) return { error: '지난 날에는 바꿀 수 없어요.' };
  return { ok: true, today, weekStart, weekEnd };
}

router.put('/due', (req, res) => {
  const { date, time } = req.body || {};
  const chk = checkPlanDate(date);
  if (chk.error) return res.status(400).json({ error: chk.error });
  if (!T.isValidHm(time)) return res.status(400).json({ error: '마감 시간을 시:분 형식으로 골라 주세요.' });
  db.setDue(req.student.id, date, time);
  res.json({ ok: true, date, due: time });
});

router.post('/assign', (req, res) => {
  const { date, itemId } = req.body || {};
  const chk = checkPlanDate(date);
  if (chk.error) return res.status(400).json({ error: chk.error });
  const item = db.getItem(Number(itemId));
  if (!item || item.student_id !== req.student.id) {
    return res.status(404).json({ error: '숙제 항목을 찾을 수 없어요.' });
  }
  db.addAssignment(req.student.id, date, item.id);
  res.json({ ok: true });
});

router.post('/assign/remove', (req, res) => {
  const { date, itemId } = req.body || {};
  const chk = checkPlanDate(date);
  if (chk.error) return res.status(400).json({ error: chk.error });
  const item = db.getItem(Number(itemId));
  if (!item || item.student_id !== req.student.id) {
    return res.status(404).json({ error: '숙제 항목을 찾을 수 없어요.' });
  }
  if (db.getSubmission(req.student.id, date, item.id)) {
    return res.status(409).json({ error: '이미 인증을 보낸 날은 뺄 수 없어요.' });
  }
  db.removeAssignment(req.student.id, date, item.id);
  res.json({ ok: true });
});

router.post('/auto-split', (req, res) => {
  const { today, weekStart, weekEnd } = weekBounds();
  const studentId = req.student.id;
  const items = db.listItems(studentId);
  if (!items.length) {
    return res.status(400).json({ error: '먼저 선생님이 낸 숙제가 있어야 해요.' });
  }

  // 오늘부터 일요일까지 날짜
  const dates = [];
  for (let d = today; d <= weekEnd; d = T.addDays(d, 1)) dates.push(d);

  // 이미 인증을 보낸 (날짜, 항목)은 그대로 고정
  const weekSubs = db.listSubmissionsBetween(studentId, today, weekEnd);
  const fixed = new Map(dates.map((d) => [d, new Set()]));
  for (const s of weekSubs) {
    if (fixed.has(s.date)) fixed.get(s.date).add(s.item_id);
  }

  db.clearFutureAssignments(studentId, today, weekEnd);
  const counts = {};
  const itemCount = {};
  for (const d of dates) {
    counts[d] = 0;
    for (const it of items) {
      if (fixed.get(d).has(it.id)) {
        db.addAssignment(studentId, d, it.id);
        counts[d]++;
        itemCount[it.id] = (itemCount[it.id] || 0) + 1;
      }
    }
  }

  // 모든 숙제 항목이 최소 하루는 들어가게
  for (const it of items) {
    if ((itemCount[it.id] || 0) > 0) continue;
    let best = dates[0];
    for (const d of dates) if (counts[d] < counts[best]) best = d;
    db.addAssignment(studentId, best, it.id);
    counts[best]++;
    itemCount[it.id] = (itemCount[it.id] || 0) + 1;
  }

  // 모든 날이 최소 한 항목은 가지게
  for (const d of dates) {
    if (counts[d] > 0) continue;
    let best = null;
    for (const it of items) {
      if (fixed.get(d).has(it.id)) continue;
      if (!best || (itemCount[it.id] || 0) < (itemCount[best.id] || 0)) best = it;
    }
    if (best) {
      db.addAssignment(studentId, d, best.id);
      counts[d]++;
      itemCount[best.id] = (itemCount[best.id] || 0) + 1;
    }
  }

  const total = db.listAssignments(studentId, weekStart, weekEnd).length;
  res.json({ ok: true, count: total });
});

router.post('/send-plan', (req, res) => {
  const { today, weekStart, weekEnd } = weekBounds();
  const studentId = req.student.id;
  const items = db.listItems(studentId);
  const assignments = db.listAssignments(studentId, weekStart, weekEnd);
  const count = assignments.length;
  if (count === 0) {
    return res.status(400).json({ error: '먼저 요일에 숙제를 담아 주세요.' });
  }

  const placedIds = new Set(assignments.map((a) => a.item_id));
  const unplaced = items.filter((it) => !placedIds.has(it.id));
  if (unplaced.length && !(req.body && req.body.force)) {
    return res.status(409).json({
      error: `아직 못 담은 숙제가 ${unplaced.length}개 있어요.`,
      code: 'UNPLACED',
      unplaced: unplaced.map((it) => it.title)
    });
  }

  const sentAt = db.recordPlanSend(studentId, weekStart, count);
  notify({
    audience: 'teacher',
    studentId,
    type: 'plan',
    text: `${req.student.name} 학생이 이번 주 숙제 계획을 세웠어요 (총 ${count}건)`,
    tag: `plan-${studentId}`,
    url: '/'
  });

  res.json({ ok: true, sentAt, count, today });
});

/* ---------- 인증 제출 ---------- */
router.post('/submissions', (req, res) => {
  uploadFields(req, res, (err) => {
    if (err) {
      cleanupFiles(req.files);
      const msg = err.code === 'LIMIT_FILE_SIZE' ? '파일이 너무 커요. 사진은 60MB 이하로 올려 주세요.' : err.message || '업로드에 실패했어요.';
      return res.status(err.status || 400).json({ error: msg });
    }
    try {
      const student = req.student;
      const today = T.todayStr();
      const itemId = Number(req.body && req.body.itemId);
      const date = (req.body && req.body.date) || today;

      const fail = (status, error) => {
        cleanupFiles(req.files);
        return res.status(status).json({ error });
      };

      if (date !== today) return fail(400, '오늘 숙제만 인증할 수 있어요.');
      const item = db.getItem(itemId);
      if (!item || item.student_id !== student.id) return fail(404, '숙제 항목을 찾을 수 없어요.');

      const assignedToday = db.listAssignments(student.id, today, today).some((a) => a.item_id === item.id);
      if (!assignedToday) return fail(400, '오늘 계획에 없는 숙제예요.');

      const existing = db.getSubmission(student.id, today, item.id);
      if (existing) {
        const rev = db.getReview(existing.id);
        return fail(409, rev ? '이미 확인 완료된 인증이에요.' : '이미 인증을 보냈어요. 다시 올리려면 먼저 빼 주세요.');
      }

      const file = req.files && req.files.file && req.files.file[0];
      if (!file) return fail(400, '인증할 사진이나 영상을 골라 주세요.');

      const mime = String(file.mimetype || '');
      if (item.method === 'photo' && !mime.startsWith('image/')) {
        return fail(400, '사진 인증 숙제예요. 사진을 올려 주세요.');
      }
      if (item.method === 'video' && !mime.startsWith('video/')) {
        return fail(400, '영상 인증 숙제예요. 영상을 올려 주세요.');
      }

      const thumb = req.files && req.files.thumb && req.files.thumb[0];
      const sub = db.addSubmission({
        studentId: student.id,
        itemId: item.id,
        date: today,
        kind: item.method,
        fileName: file.filename,
        thumbName: thumb ? thumb.filename : '',
        originalName: file.originalname || '',
        mime,
        size: file.size || 0
      });

      notify({
        audience: 'teacher',
        studentId: student.id,
        type: 'sub',
        text: `${student.name} 학생이 ${item.title} 인증을 보냈어요.`,
        tag: `sub-${sub.id}`,
        url: '/'
      });

      // 오늘 계획한 숙제를 모두 인증했으면 오늘의 '미제출' 알림을 내려 줍니다.
      const todayItems = db.listAssignments(student.id, today, today);
      const allDone = todayItems.every((a) => !!db.getSubmission(student.id, today, a.item_id));
      if (allDone) db.markMissedReadForDay(student.id, today, T.dateStrOf);

      res.json({ ok: true, submission: subPayload(sub, req.token) });
    } catch (e) {
      cleanupFiles(req.files);
      console.error('[student] 인증 제출 오류:', e);
      res.status(500).json({ error: '인증을 저장하지 못했어요. 잠시 뒤에 다시 시도해 주세요.' });
    }
  });
});

router.delete('/submissions/:id', (req, res) => {
  const sub = db.getSubmissionById(Number(req.params.id));
  if (!sub) return res.status(404).json({ error: '인증을 찾을 수 없어요.' });
  if (sub.student_id !== req.student.id) return res.status(403).json({ error: '본인 인증만 뺄 수 있어요.' });
  const rev = db.getReview(sub.id);
  if (rev) return res.status(409).json({ error: '이미 확인 완료된 인증은 뺄 수 없어요.' });
  unlinkUpload([sub.file_name, sub.thumb_name]);
  db.deleteSubmission(sub.id);
  res.json({ ok: true });
});

/* ---------- 알림 확인(닫기) ---------- */
router.post('/notifications/:id/read', (req, res) => {
  const n = db.getNotification(Number(req.params.id));
  if (!n || n.audience !== 'student' || n.student_id !== req.student.id) {
    return res.status(404).json({ error: '알림을 찾을 수 없어요.' });
  }
  db.markNotificationRead(n.id);
  res.json({ ok: true });
});

module.exports = router;
