'use strict';

const express = require('express');
const T = require('../time');
const db = require('../db');
const auth = require('../auth');
const { teacherBoard, teacherCheck, studentPublic } = require('../data');
const { notify, TONES } = require('../notify');

const router = express.Router();

// 이 라우터의 모든 요청은 '선생님' 세션만 허용합니다.
router.use(auth.requireAuth, auth.requireRole('teacher'));

/** 학생 이름 검증: 1~15자, 공백 없이 이름만 */
function cleanName(raw) {
  const name = String(raw == null ? '' : raw).trim();
  if (!name) return { error: '이름을 한 글자 이상 적어 주세요.' };
  if (/\s/.test(name)) return { error: '이름에는 공백을 넣을 수 없어요.' };
  if (Array.from(name).length > 15) return { error: '이름은 15자까지 쓸 수 있어요.' };
  return { name };
}

router.get('/board', (req, res) => {
  res.json(teacherBoard(req.token));
});

router.get('/check', (req, res) => {
  res.json(teacherCheck(req.token));
});

router.post('/notifications/:id/read', (req, res) => {
  const n = db.getNotification(Number(req.params.id));
  if (!n || n.audience !== 'teacher') return res.status(404).json({ error: '알림을 찾을 수 없어요.' });
  db.markNotificationRead(n.id);
  res.json({ ok: true });
});

router.post('/notifications/read-all', (req, res) => {
  db.markAllTeacherRead();
  res.json({ ok: true });
});

router.post('/items', (req, res) => {
  const body = req.body || {};
  const student = db.getStudent(Number(body.studentId));
  if (!student) return res.status(400).json({ error: '학생을 찾을 수 없어요.' });

  const title = String(body.title || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!title) return res.status(400).json({ error: '숙제 항목 이름을 적어 주세요.' });
  const method = body.method === 'video' ? 'video' : 'photo';
  const note = String(body.note || '').replace(/\s+/g, ' ').trim().slice(0, 60);

  const item = db.addItem(student.id, title, method, note);
  res.json({
    ok: true,
    item: { id: item.id, studentId: student.id, title: item.title, method: item.method, note: item.note || '' }
  });
});

router.delete('/items/:id', (req, res) => {
  const item = db.getItem(Number(req.params.id));
  if (!item) return res.status(404).json({ error: '숙제를 찾을 수 없어요.' });
  db.deleteItem(item.id);
  res.json({ ok: true });
});

router.post('/students/:id/rename', (req, res) => {
  const student = db.getStudent(Number(req.params.id));
  if (!student) return res.status(404).json({ error: '학생을 찾을 수 없어요.' });
  const checked = cleanName(req.body && req.body.name);
  if (checked.error) return res.status(400).json({ error: checked.error });
  const updated = db.renameStudent(student.id, checked.name);
  res.json({ ok: true, student: studentPublic(updated, true) });
});

/* 이름만 받아 학생을 추가하고 학생용·학부모용 초대 코드를 자동으로 발급합니다. */
router.post('/students', (req, res) => {
  const checked = cleanName(req.body && req.body.name);
  if (checked.error) return res.status(400).json({ error: checked.error });
  const created = db.createStudent(checked.name);
  res.json({ ok: true, student: studentPublic(created, true) });
});

router.post('/students/:id/regenerate-code', (req, res) => {
  const student = db.getStudent(Number(req.params.id));
  if (!student) return res.status(404).json({ error: '학생을 찾을 수 없어요.' });
  const kind = req.body && req.body.kind === 'parent' ? 'parent' : 'student';
  const result = db.regenerateCode(student.id, kind);
  res.json({ ok: true, kind, code: result.code, student: studentPublic(result.student, true) });
});

router.post('/students/:id/recommend', (req, res) => {
  const student = db.getStudent(Number(req.params.id));
  if (!student) return res.status(404).json({ error: '학생을 찾을 수 없어요.' });
  const toneKey = req.body && TONES[req.body.tone] ? req.body.tone : 'warm';
  const tone = TONES[toneKey];

  const notification = notify({
    audience: 'student',
    studentId: student.id,
    type: 'recommend',
    text: tone.msg,
    tone: toneKey,
    tag: `rec-${student.id}`,
    url: '/'
  });

  // 오늘 이 학생의 '미제출' 알림은 권고를 보낸 것으로 보고 읽음 처리합니다.
  const today = T.todayStr();
  for (const n of db.listTeacherNotifications(100)) {
    if (
      n.audience === 'teacher' &&
      n.type === 'missed' &&
      n.student_id === student.id &&
      !n.read_at &&
      T.dateStrOf(n.created_at) === today
    ) {
      db.markNotificationRead(n.id);
    }
  }

  res.json({
    ok: true,
    tone: toneKey,
    label: tone.label,
    text: tone.msg,
    notification: { id: notification.id, text: notification.text, createdAt: notification.created_at }
  });
});

router.post('/submissions/:id/confirm', (req, res) => {
  const sub = db.getSubmissionById(Number(req.params.id));
  if (!sub) return res.status(404).json({ error: '인증을 찾을 수 없어요.' });
  const item = db.getItem(sub.item_id);
  if (!item) return res.status(404).json({ error: '숙제 항목을 찾을 수 없어요.' });

  const feedback = String((req.body && req.body.feedback) || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const review = db.confirmSubmission(sub.id, feedback);
  const student = db.getStudent(sub.student_id);
  const text = feedback
    ? `쌤이 ${item.title} 인증을 확인했어요. “${feedback}”`
    : `쌤이 ${item.title} 인증을 확인했어요.`;

  notify({
    audience: 'student',
    studentId: sub.student_id,
    type: 'confirm',
    text,
    tag: `confirm-${sub.id}`,
    url: '/'
  });

  res.json({
    ok: true,
    review: { feedback: review.feedback, reviewedAt: review.reviewed_at },
    studentName: student ? student.name : ''
  });
});

module.exports = router;
