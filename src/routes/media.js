'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const db = require('../db');
const auth = require('../auth');
const storage = require('../storage');
const ah = require('../async-handler');

const router = express.Router();

const EXT_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.3gp': 'video/3gpp',
  '.bin': 'application/octet-stream'
};

// 미디어는 <img>/<video> 태그가 직접 불러오므로 ?t=<세션 토큰>도 허용합니다.
// 세션 토큰/권한 검증은 로컬·Supabase 저장소 모두 동일하게 서버에서 먼저 합니다.
router.get(
  '/:id/:variant',
  auth.requireAuthOrQueryToken,
  ah(async (req, res) => {
    const sub = await db.getSubmissionById(Number(req.params.id));
    if (!sub) return res.status(404).json({ error: '인증 파일을 찾을 수 없어요.' });

    const role = req.session.role;
    const allowed =
      role === 'teacher' || (req.session.student_id && req.session.student_id === sub.student_id);
    if (!allowed) return res.status(403).json({ error: '이 인증을 볼 수 없어요.' });

    const variant = req.params.variant === 'thumb' ? 'thumb' : 'full';
    let name = variant === 'thumb' ? sub.thumb_name || sub.file_name : sub.file_name;
    if (!name) return res.status(404).json({ error: '인증 파일이 없어요.' });
    name = path.basename(name);

    const ext = path.extname(name).toLowerCase();
    const mime = variant === 'thumb' ? EXT_MIME[ext] || 'image/jpeg' : sub.mime || EXT_MIME[ext] || 'application/octet-stream';

    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (storage.engine === 'supabase') {
      const file = await storage.openUpload(name);
      if (!file || file.type !== 'buffer') return res.status(404).json({ error: '인증 파일이 없어요.' });
      return res.send(file.buffer);
    }

    const uploadDir = storage.UPLOAD_DIR;
    const fullPath = path.resolve(uploadDir, name);
    if (!fullPath.startsWith(path.resolve(uploadDir) + path.sep)) {
      return res.status(400).json({ error: '잘못된 경로예요.' });
    }
    if (!fs.existsSync(fullPath)) return res.status(404).json({ error: '인증 파일이 없어요.' });
    res.sendFile(fullPath);
  })
);

module.exports = router;
