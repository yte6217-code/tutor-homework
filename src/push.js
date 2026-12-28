'use strict';

const webpush = require('web-push');
const db = require('./db');

const ICON = '/icons/icon-192.png';

let configured = false;
let configSource = 'none';
let ensurePromise = null;

async function ensureVapid() {
  if (configured) return true;
  if (ensurePromise) return ensurePromise;

  ensurePromise = (async () => {
    let publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
    let privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
    let source = 'env';

    if (!publicKey || !privateKey) {
      publicKey = (await db.getSetting('vapid_public')) || '';
      privateKey = (await db.getSetting('vapid_private')) || '';
      source = 'db';
    }

    if (!publicKey || !privateKey) {
      const keys = webpush.generateVAPIDKeys();
      publicKey = keys.publicKey;
      privateKey = keys.privateKey;
      await db.setSetting('vapid_public', publicKey);
      await db.setSetting('vapid_private', privateKey);
      source = 'generated';
      console.log('[push] VAPID 키가 없어 새로 만들었어요. 배포할 때는 환경변수(VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY)에 넣어 주세요.');
    }

    const subject = (process.env.VAPID_SUBJECT || 'mailto:teacher@example.com').trim();
    webpush.setVapidDetails(
      subject.startsWith('mailto:') || subject.startsWith('https:') ? subject : `mailto:${subject}`,
      publicKey,
      privateKey
    );

    configured = true;
    configSource = source;
    return true;
  })();

  try {
    return await ensurePromise;
  } finally {
    ensurePromise = null;
  }
}

async function getPublicKey() {
  await ensureVapid();
  return (process.env.VAPID_PUBLIC_KEY || '').trim() || (await db.getSetting('vapid_public')) || '';
}

/**
 * 한 명(또는 선생님 전체 기기)에게 웹 푸시를 보냅니다.
 * audience: 'teacher' | 'student'
 * studentId: student audience일 때 필수
 */
async function sendPush({ audience, studentId, title, body, tag, url }) {
  await ensureVapid();

  const subs = await db.listPushSubscriptions(audience, studentId);
  const result = { total: subs.length, sent: 0, failed: 0, removed: 0 };
  if (!subs.length) return result;

  const payload = JSON.stringify({
    title: title || '과외 숙제 관리',
    body: body || '',
    tag: tag || undefined,
    icon: ICON,
    badge: ICON,
    url: url || '/',
    data: { url: url || '/' }
  });

  for (const sub of subs) {
    const target = {
      endpoint: sub.endpoint,
      keys: { p256dh: sub.p256dh, auth: sub.auth }
    };
    try {
      const res = await webpush.sendNotification(target, payload, {
        TTL: 60 * 60 * 24, // 하루 동안 보관 후 전달 시도
        urgency: 'high'
      });
      result.sent++;
      await db.touchPushSubscription(sub.endpoint, true);
      await db.logPush({
        audience,
        studentId,
        title: payloadTitle(title),
        body,
        endpoint: sub.endpoint,
        status: 'sent',
        error: ''
      });
      void res;
    } catch (err) {
      result.failed++;
      const code = err && err.statusCode ? err.statusCode : 0;
      const msg = code ? `HTTP ${code} ${err.body || err.message || ''}`.trim() : String((err && err.message) || err);
      await db.touchPushSubscription(sub.endpoint, false);
      await db.logPush({
        audience,
        studentId,
        title: payloadTitle(title),
        body,
        endpoint: sub.endpoint,
        status: 'failed',
        error: msg.slice(0, 300)
      });
      // 404 / 410: 구독이 사라진 기기 → 목록에서 제거
      if (code === 404 || code === 410) {
        await db.deletePushSubscription(sub.endpoint);
        result.removed++;
      }
    }
  }
  return result;
}

function payloadTitle(title) {
  return title || '과외 숙제 관리';
}

async function status() {
  await ensureVapid();
  return {
    configured,
    source: configSource,
    publicKeyTail: (await getPublicKey()).slice(-8),
    subscriptions: await db.countPushSubscriptions()
  };
}

module.exports = { ensureVapid, getPublicKey, sendPush, status };
