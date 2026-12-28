'use strict';

const express = require('express');
const auth = require('../auth');
const { parentHome } = require('../data');

const router = express.Router();

// 학부모 화면은 '보기 전용'입니다. 이 라우터에는 GET 조회만 있습니다.
router.use(auth.requireAuth, auth.requireRole('parent'));

router.get('/home', (req, res) => {
  // req.student 는 학부모 세션에 연결된 '본인 자녀' 한 명뿐입니다.
  res.json(parentHome(req.student, req.token));
});

module.exports = router;
