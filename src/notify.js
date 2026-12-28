'use strict';

const db = require('./db');
const push = require('./push');

const TONES = {
  warm: { key: 'warm', label: '기본', msg: '오늘 계획한 숙제 마무리해 주세요.' },
  light: { key: 'light', label: '간단', msg: '오늘 숙제 체크! 인증 올려 주세요.' },
  exam: { key: 'exam', label: '수험생', msg: '오늘 계획분만 마무리하고 쉬세요.' }
};

/**
 * 알림을 DB에 남기고, 같은 내용을 웹 푸시로도 보냅니다.
 * 푸시 발송은 await 하지 않고(응답을 막지 않도록) 백그라운드로 돌립니다.
 */
async function notify({ audience, studentId, type, text, tone, title, tag, url }) {
  const row = await db.addNotification(audience, studentId, type, text, tone);
  const pushTitle = title || (audience === 'teacher' ? '과외 숙제 관리 · 선생님' : '과외 숙제 관리');
  push
    .sendPush({
      audience,
      studentId: audience === 'teacher' ? null : studentId,
      title: pushTitle,
      body: text,
      tag: tag || `thp-${row.id}`,
      url: url || '/'
    })
    .catch((err) => {
      console.error('[push] 발송 중 오류:', err && err.message ? err.message : err);
    });
  return row;
}

module.exports = { notify, TONES };
