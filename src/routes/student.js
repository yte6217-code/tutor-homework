'use strict';

const express = require('express');
const multer = require('multer');
const T = require('../time');
const db = require('../db');
const auth = require('../auth');
const storage = require('../storage');
const { studentHome, subPayload } = require('../data');
const { notify } = require('../notify');
const ah = require('../async-handler');

const router = express.Router();

// 이 라우터는 '학생' 세션만 허용하고, 모든 동작은 세션의 학생 본인에게만 적용됩니다.
router.use(auth.requireAuth, auth.requireRole('student'));

/* ---------- 업로드 설정 ---------- */
const upload = multer({
  storage: storage.uploadMulterStorage,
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

/* ---------- 조회 ---------- */
router.get(
  '/home',
  ah(async (req, res) => {
    res.json(await studentHome(req.student, req.token));
  })
);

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

router.put(
  '/due',
  ah(async (req, res) => {
    const { date, time } = req.body || {};
    const chk = checkPlanDate(date);
    if (chk.error) return res.status(400).json({ error: chk.error });
    if (!T.isValidHm(time)) return res.status(400).json({ error: '마감 시간을 시:분 형식으로 골라 주세요.' });
    await db.setDue(req.student.id, date, time);
    res.json({ ok: true, date, due: time });
  })
);

router.post(
  '/assign',
  ah(async (req, res) => {
    const { date, itemId } = req.body || {};
    const chk = checkPlanDate(date);
    if (chk.error) return res.status(400).json({ error: chk.error });
    const item = await db.getItem(Number(itemId));
    if (!item || item.student_id !== req.student.id) {
      return res.status(404).json({ error: '숙제 항목을 찾을 수 없어요.' });
    }
    await db.addAssignment(req.student.id, date, item.id);
    res.json({ ok: true });
  })
);

router.post(
  '/assign/remove',
  ah(async (req, res) => {
    const { date, itemId } = req.body || {};
    const chk = checkPlanDate(date);
    if (chk.error) return res.status(400).json({ error: chk.error });
    const item = await db.getItem(Number(itemId));
    if (!item || item.student_id !== req.student.id) {
      return res.status(404).json({ error: '숙제 항목을 찾을 수 없어요.' });
    }
    if (await db.getSubmission(req.student.id, date, item.id)) {
      return res.status(409).json({ error: '이미 인증을 보낸 날은 뺄 수 없어요.' });
    }
    await db.removeAssignment(req.student.id, date, item.id);
    res.json({ ok: true });
  })
);

router.post(
  '/auto-split',
  ah(async (req, res) => {
    const { today, weekStart, weekEnd } = weekBounds();
    const studentId = req.student.id;
    const items = await db.listItems(studentId);
    if (!items.length) {
      return res.status(400).json({ error: '먼저 선생님이 낸 숙제가 있어야 해요.' });
    }

    // 오늘부터 일요일까지 날짜
    const dates = [];
    for (let d = today; d <= weekEnd; d = T.addDays(d, 1)) dates.push(d);

    // 이미 인증을 보낸 (날짜, 항목)은 그대로 고정
    const weekSubs = await db.listSubmissionsBetween(studentId, today, weekEnd);
    const fixed = new Map(dates.map((d) => [d, new Set()]));
    for (const s of weekSubs) {
      if (fixed.has(s.date)) fixed.get(s.date).add(s.item_id);
    }

    await db.clearFutureAssignments(studentId, today, weekEnd);
    const counts = {};
    const itemCount = {};
    for (const d of dates) {
      counts[d] = 0;
      for (const it of items) {
        if (fixed.get(d).has(it.id)) {
          await db.addAssignment(studentId, d, it.id);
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
      await db.addAssignment(studentId, best, it.id);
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
        await db.addAssignment(studentId, d, best.id);
        counts[d]++;
        itemCount[best.id] = (itemCount[best.id] || 0) + 1;
      }
    }

    const total = (await db.listAssignments(studentId, weekStart, weekEnd)).length;
    res.json({ ok: true, count: total });
  })
);

router.post(
  '/send-plan',
  ah(async (req, res) => {
    const { today, weekStart, weekEnd } = weekBounds();
    const studentId = req.student.id;
    const [items, assignments] = await Promise.all([
      db.listItems(studentId),
      db.listAssignments(studentId, weekStart, weekEnd)
    ]);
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

    const sentAt = await db.recordPlanSend(studentId, weekStart, count);
    await notify({
      audience: 'teacher',
      studentId,
      type: 'plan',
      text: `${req.student.name} 학생이 이번 주 숙제 계획을 세웠어요 (총 ${count}건)`,
      tag: `plan-${studentId}`,
      url: '/'
    });

    res.json({ ok: true, sentAt, count, today });
  })
);

/* ---------- 인증 제출 ---------- */
async function handleSubmissionUpload(req, res) {
  const student = req.student;
  const today = T.todayStr();
  const itemId = Number(req.body && req.body.itemId);
  const date = (req.body && req.body.date) || today;

  const fail = (status, error) => {
    storage.cleanupTempUploads(req.files);
    res.status(status).json({ error });
    return null;
  };

  if (date !== today) return fail(400, '오늘 숙제만 인증할 수 있어요.');
  const item = await db.getItem(itemId);
  if (!item || item.student_id !== student.id) return fail(404, '숙제 항목을 찾을 수 없어요.');

  const assignedToday = (await db.listAssignments(student.id, today, today)).some((a) => a.item_id === item.id);
  if (!assignedToday) return fail(400, '오늘 계획에 없는 숙제예요.');

  const existing = await db.getSubmission(student.id, today, item.id);
  if (existing) {
    const rev = await db.getReview(existing.id);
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

  // 파일 저장 (로컬 디스크 또는 Supabase Storage 비공개 버킷)
  const stored = [];
  let sub;
  try {
    const fileName = await storage.storeUpload(file);
    if (fileName) stored.push(fileName);
    let thumbName = '';
    if (thumb) {
      thumbName = await storage.storeUpload(thumb);
      if (thumbName) stored.push(thumbName);
    }
    sub = await db.addSubmission({
      studentId: student.id,
      itemId: item.id,
      date: today,
      kind: item.method,
      fileName,
      thumbName,
      originalName: file.originalname || '',
      mime,
      size: file.size || 0
    });
  } catch (e) {
    await storage.removeUploads(stored);
    throw e;
  }

  await notify({
    audience: 'teacher',
    studentId: student.id,
    type: 'sub',
    text: `${student.name} 학생이 ${item.title} 인증을 보냈어요.`,
    tag: `sub-${sub.id}`,
    url: '/'
  });

  // 오늘 계획한 숙제를 모두 인증했으면 오늘의 '미제출' 알림을 내려 줍니다.
  const todayItems = await db.listAssignments(student.id, today, today);
  let allDone = true;
  for (const a of todayItems) {
    if (!(await db.getSubmission(student.id, today, a.item_id))) {
      allDone = false;
      break;
    }
  }
  if (allDone) await db.markMissedReadForDay(student.id, today, T.dateStrOf);

  res.json({ ok: true, submission: subPayload(sub, req.token) });
}

router.post('/submissions', (req, res) => {
  uploadFields(req, res, (err) => {
    if (err) {
      storage.cleanupTempUploads(req.files);
      const msg =
        err.code === 'LIMIT_FILE_SIZE'
          ? '파일이 너무 커요. 사진은 60MB 이하로 올려 주세요.'
          : err.message || '업로드에 실패했어요.';
      return res.status(err.status || 400).json({ error: msg });
    }
    handleSubmissionUpload(req, res).catch((e) => {
      storage.cleanupTempUploads(req.files);
      console.error('[student] 인증 제출 오류:', e);
      if (!res.headersSent) {
        res.status(e.status || 500).json({
          error:
            e.status && e.status < 500
              ? e.message
              : '인증을 저장하지 못했어요. 잠시 뒤에 다시 시도해 주세요.'
        });
      }
    });
  });
});

router.delete(
  '/submissions/:id',
  ah(async (req, res) => {
    const sub = await db.getSubmissionById(Number(req.params.id));
    if (!sub) return res.status(404).json({ error: '인증을 찾을 수 없어요.' });
    if (sub.student_id !== req.student.id) return res.status(403).json({ error: '본인 인증만 뺄 수 있어요.' });
    const rev = await db.getReview(sub.id);
    if (rev) return res.status(409).json({ error: '이미 확인 완료된 인증은 뺄 수 없어요.' });
    await storage.removeUploads([sub.file_name, sub.thumb_name]);
    await db.deleteSubmission(sub.id);
    res.json({ ok: true });
  })
);

/* ---------- 알림 확인(닫기) ---------- */
router.post(
  '/notifications/:id/read',
  ah(async (req, res) => {
    const n = await db.getNotification(Number(req.params.id));
    if (!n || n.audience !== 'student' || n.student_id !== req.student.id) {
      return res.status(404).json({ error: '알림을 찾을 수 없어요.' });
    }
    await db.markNotificationRead(n.id);
    res.json({ ok: true });
  })
);

module.exports = router;
