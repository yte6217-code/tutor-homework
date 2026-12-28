'use strict';

require('dotenv').config();

const path = require('path');
const express = require('express');
const T = require('./src/time');
const db = require('./src/db');
const push = require('./src/push');
const scheduler = require('./src/scheduler');

const authRoutes = require('./src/routes/auth');
const teacherRoutes = require('./src/routes/teacher');
const studentRoutes = require('./src/routes/student');
const parentRoutes = require('./src/routes/parent');
const mediaRoutes = require('./src/routes/media');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});

app.use(express.json({ limit: '300kb' }));

const PUBLIC_DIR = path.join(__dirname, 'public');

/* 서비스 워커는 항상 최신 파일을 받도록 캐시하지 않습니다. */
app.get('/sw.js', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  next();
});
app.use(
  express.static(PUBLIC_DIR, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    }
  })
);

/* ---------- API ---------- */
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    name: '과외 숙제 관리 PWA',
    time: new Date().toISOString(),
    todayKst: T.todayStr(),
    nowKst: T.timeStrOf(),
    push: push.status()
  });
});

app.use('/api', authRoutes);
app.use('/api/teacher', teacherRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/parent', parentRoutes);
app.use('/api/media', mediaRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API 주소를 찾을 수 없어요.' });
});

/* ---------- SPA fallback ---------- */
app.get('*', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

/* ---------- 오류 처리 ---------- */
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: '요청 내용이 너무 커요.' });
  }
  console.error('[server] 처리되지 않은 오류:', err);
  res.status(err.status || 500).json({ error: err.status && err.status < 500 ? err.message : '서버 오류가 났어요. 잠시 뒤에 다시 시도해 주세요.' });
});

let cleanupTimer = null;

function start(port = Number(process.env.PORT) || 3000) {
  push.ensureVapid();
  db.cleanupSessions();

  cleanupTimer = setInterval(() => {
    try {
      db.cleanupSessions();
    } catch (e) {
      console.error('[server] 세션 정리 오류:', e);
    }
  }, 60 * 60 * 1000);
  cleanupTimer.unref?.();

  const interval = process.env.CHECK_INTERVAL_MS !== undefined ? Number(process.env.CHECK_INTERVAL_MS) : 60000;
  scheduler.startScheduler(interval);

  const server = app.listen(port, () => {
    console.log(`[server] 과외 숙제 관리 PWA 실행 중 → http://localhost:${port}`);
    console.log(`[server] 기준 시간대: ${T.TZ} · 오늘 ${T.todayStr()} ${T.timeStrOf()}`);
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[server] 선생님 코드(로컬 기본값): ${db.teacherCode()}`);
    } else {
      console.log('[server] 선생님 코드는 TEACHER_CODE 환경변수로 설정합니다.');
    }
  });

  const shutdown = () => {
    scheduler.stopScheduler();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  return server;
}

if (require.main === module) {
  start();
}

module.exports = { app, start };
