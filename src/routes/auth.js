'use strict';

const express = require('express');
const T = require('../time');
const db = require('../db');
const auth = require('../auth');
const push = require('../push');
const { studentPublic } = require('../data');
const ah = require('../async-handler');

const router = express.Router();

async function mePayload(req) {
  const today = T.todayStr();
  const base = {
    role: req.session.role,
    today,
    weekStart: T.weekStartOf(today),
    now: Date.now(),
    tz: T.TZ
  };
  if (req.session.role === 'teacher') {
    base.students = (await db.listStudents()).map((st) => studentPublic(st, true));
  } else if (req.student) {
    base.student = studentPublic(req.student, false);
  }
  return base;
}

router.post(
  '/auth/login',
  auth.loginRateLimit,
  ah(async (req, res) => {
    const code = req.body && req.body.code;
    const found = await auth.resolveCode(code);
    if (!found) {
      return res.status(401).json({ error: '초대 코드를 확인해 주세요. 선생님·학생·학부모 코드 중 하나를 입력해요.' });
    }
    const { token } = await auth.createSession(found.role, found.student ? found.student.id : null);
    const fakeReq = {
      session: {
        role: found.role,
        student_id: found.student ? found.student.id : null
      },
      student: found.student,
      token
    };
    res.json({ token, ...(await mePayload(fakeReq)) });
  })
);

router.post(
  '/auth/logout',
  auth.requireAuth,
  ah(async (req, res) => {
    await db.deleteSession(req.session.token);
    res.json({ ok: true });
  })
);

router.get(
  '/me',
  auth.requireAuth,
  ah(async (req, res) => {
    res.json(await mePayload(req));
  })
);

/* ---------- 웹 푸시 ---------- */
router.get(
  '/push/key',
  ah(async (req, res) => {
    res.json({ publicKey: await push.getPublicKey() });
  })
);

router.post(
  '/push/subscribe',
  auth.requireAuth,
  ah(async (req, res) => {
    const sub = req.body && req.body.subscription;
    if (!sub || typeof sub.endpoint !== 'string' || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
      return res.status(400).json({ error: '구독 정보가 올바르지 않아요.' });
    }
    let endpointUrl;
    try {
      endpointUrl = new URL(sub.endpoint);
    } catch (e) {
      return res.status(400).json({ error: '구독 주소가 올바르지 않아요.' });
    }
    if (!['https:', 'http:'].includes(endpointUrl.protocol)) {
      return res.status(400).json({ error: '구독 주소는 https여야 해요.' });
    }

    await db.savePushSubscription({
      endpoint: sub.endpoint,
      role: req.session.role,
      studentId: req.session.student_id || null,
      p256dh: String(sub.keys.p256dh),
      auth: String(sub.keys.auth),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 200)
    });
    res.json({ ok: true });
  })
);

router.post(
  '/push/unsubscribe',
  auth.requireAuth,
  ah(async (req, res) => {
    const endpoint = req.body && req.body.endpoint;
    if (typeof endpoint === 'string' && endpoint) await db.deletePushSubscription(endpoint);
    res.json({ ok: true });
  })
);

router.post(
  '/push/test',
  auth.requireAuth,
  ah(async (req, res) => {
    if (req.session.role === 'parent') {
      return res.status(400).json({ error: '학부모 화면에는 웹 푸시 알림을 보내지 않아요.' });
    }
    const audience = req.session.role === 'teacher' ? 'teacher' : 'student';
    const studentId = audience === 'teacher' ? null : req.session.student_id;
    const result = await push.sendPush({
      audience,
      studentId,
      title: '과외 숙제 관리',
      body: '이 테스트 알림이 보이면 웹 푸시 설정이 끝났어요.',
      tag: 'thp-test',
      url: '/'
    });
    res.json({ ok: true, ...result });
  })
);

module.exports = router;
