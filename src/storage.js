'use strict';

/**
 * 업로드 저장소 어댑터
 * --------------------
 * - `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` 가 있으면 Supabase Storage 의 **비공개 버킷**
 *   (`SUPABASE_STORAGE_BUCKET`, 기본 `tutor-uploads`)에 사진·썸네일·영상을 저장합니다.
 * - 없으면 기존처럼 서버 로컬 `UPLOAD_DIR` 디스크를 사용합니다.
 *
 * 라우트는 아래 함수만 쓰면 되고, 어느 엔진인지 몰라도 동작해요.
 *   - uploadMulterStorage : multer storage (supabase → memoryStorage / local → diskStorage)
 *   - storeUpload(file)   : 파일을 최종 저장하고 저장 이름(key)을 돌려줌
 *   - removeUploads(names): 저장된 파일 삭제
 *   - openUpload(name)    : { type:'file', path } | { type:'buffer', buffer } | null
 *   - ensureBucket()      : 서버 시작 시 버킷 존재 확인(없으면 private 생성, 실패해도 로그만)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || 'data');
const UPLOAD_DIR = path.resolve(ROOT, process.env.UPLOAD_DIR || path.join(DATA_DIR, 'uploads'));

const SUPABASE_URL = String(process.env.SUPABASE_URL || '').trim();
const SUPABASE_SERVICE_ROLE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const BUCKET = String(process.env.SUPABASE_STORAGE_BUCKET || 'tutor-uploads').trim() || 'tutor-uploads';

const ENGINE = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY ? 'supabase' : 'local';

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

function newName(file) {
  return crypto.randomBytes(16).toString('hex') + extForFile(file);
}

let supabase = null;
let bucketReady = false;

if (ENGINE === 'supabase') {
  const { createClient } = require('@supabase/supabase-js');
  supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
} else {
  // 로컬 모드: 기존과 같은 폴더를 준비합니다.
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const uploadMulterStorage =
  ENGINE === 'supabase'
    ? multer.memoryStorage()
    : multer.diskStorage({
        destination: (req, file, cb) => cb(null, UPLOAD_DIR),
        filename: (req, file, cb) => cb(null, newName(file))
      });

/** multer 가 로컬 디스크에 임시 저장한 파일 정리 (Supabase 메모리 모드에서는 할 일 없음) */
function cleanupTempUploads(files) {
  if (ENGINE !== 'local' || !files) return;
  for (const arr of Object.values(files)) {
    for (const f of arr || []) {
      if (!f || !f.path) continue;
      try {
        fs.unlinkSync(f.path);
      } catch (e) {
        /* 이미 지워졌거나 없으면 무시 */
      }
    }
  }
}

/** 파일을 최종 저장소에 올리고 저장 이름을 돌려줍니다. (multer 파일 객체 하나) */
async function storeUpload(file) {
  if (!file) return '';
  if (ENGINE === 'local') {
    // diskStorage 가 이미 UPLOAD_DIR 에 저장했고 file.filename 이 저장 이름이에요.
    return file.filename || '';
  }
  const key = newName(file);
  const contentType = file.mimetype || 'application/octet-stream';
  const { error } = await supabase.storage.from(BUCKET).upload(key, file.buffer, {
    contentType,
    cacheControl: 'private, max-age=3600',
    upsert: false
  });
  if (error) {
    const err = new Error('파일 저장소 업로드에 실패했어요.');
    err.status = 502;
    err.cause = error;
    throw err;
  }
  return key;
}

/** 저장된 파일들 삭제 (실패해도 예외를 던지지 않고 로그만 남깁니다) */
async function removeUploads(names) {
  const clean = (names || [])
    .filter(Boolean)
    .map((n) => path.basename(String(n)))
    .filter((n, i, arr) => arr.indexOf(n) === i);
  if (!clean.length) return;

  if (ENGINE === 'local') {
    for (const name of clean) {
      try {
        fs.unlinkSync(path.join(UPLOAD_DIR, name));
      } catch (e) {
        /* 이미 없으면 무시 */
      }
    }
    return;
  }

  try {
    const { error } = await supabase.storage.from(BUCKET).remove(clean);
    if (error) console.warn('[storage] Supabase 파일 삭제 실패:', error.message || error);
  } catch (e) {
    console.warn('[storage] Supabase 파일 삭제 오류:', e && e.message ? e.message : e);
  }
}

/**
 * 저장된 파일을 읽어옵니다.
 * - 로컬: { type:'file', path } (없으면 null)
 * - Supabase: { type:'buffer', buffer } (없으면 null)
 */
async function openUpload(name) {
  const safe = path.basename(String(name || ''));
  if (!safe) return null;

  if (ENGINE === 'local') {
    const fullPath = path.resolve(UPLOAD_DIR, safe);
    if (!fullPath.startsWith(path.resolve(UPLOAD_DIR) + path.sep)) return null;
    if (!fs.existsSync(fullPath)) return null;
    return { type: 'file', path: fullPath };
  }

  try {
    const { data, error } = await supabase.storage.from(BUCKET).download(safe);
    if (error || !data) return null;
    const buffer = Buffer.from(await data.arrayBuffer());
    return { type: 'buffer', buffer };
  } catch (e) {
    console.warn('[storage] Supabase 파일 조회 오류:', e && e.message ? e.message : e);
    return null;
  }
}

/** 서버 시작 시 버킷 존재 확인 → 없으면 private 버킷으로 생성 시도. 실패해도 예외를 던지지 않아요. */
async function ensureBucket() {
  if (ENGINE !== 'supabase') return { ok: true, skipped: true };
  try {
    const { error: getErr } = await supabase.storage.getBucket(BUCKET);
    if (!getErr) {
      bucketReady = true;
      console.log(`[storage] Supabase Storage 비공개 버킷 '${BUCKET}' 사용 준비 완료`);
      return { ok: true, created: false };
    }
    const { error: createErr } = await supabase.storage.createBucket(BUCKET, { public: false });
    if (createErr) {
      console.warn(`[storage] Supabase 버킷 '${BUCKET}' 확인/생성 실패 (계속 진행):`, createErr.message || createErr);
      return { ok: false, error: String(createErr.message || createErr) };
    }
    bucketReady = true;
    console.log(`[storage] Supabase Storage 비공개 버킷 '${BUCKET}' 를 새로 만들었어요.`);
    return { ok: true, created: true };
  } catch (e) {
    console.warn(`[storage] Supabase 버킷 확인 중 오류 (계속 진행):`, e && e.message ? e.message : e);
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function health() {
  if (ENGINE === 'supabase') {
    return { engine: 'supabase', bucket: BUCKET, bucketReady };
  }
  return { engine: 'local' };
}

module.exports = {
  engine: ENGINE,
  isSupabase: ENGINE === 'supabase',
  BUCKET,
  DATA_DIR,
  UPLOAD_DIR,
  uploadMulterStorage,
  cleanupTempUploads,
  storeUpload,
  removeUploads,
  openUpload,
  ensureBucket,
  health,
  extForFile
};
