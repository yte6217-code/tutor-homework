'use strict';

const db = require('./db');
const T = require('./time');
const { notify } = require('./notify');

/**
 * 마감 시간이 지났는데 오늘 계획한 숙제를 다 인증하지 않은 학생을 찾아
 * 학생·선생님에게 한 번만 알림을 보냅니다. (같은 날 중복 발송 없음)
 */
async function runMissedCheck(nowMs = Date.now()) {
  const today = T.dateStrOf(nowMs);
  const nowMin = T.minutesOfDay(nowMs);
  const created = [];

  const students = await db.listStudents();
  for (const st of students) {
    const due = await db.getDue(st.id, today);
    if (nowMin < T.hmToMin(due)) continue;
    if (await db.hasMissedAlert(st.id, today)) continue;

    const assignments = await db.listAssignments(st.id, today, today);
    if (!assignments.length) continue;

    const unsub = [];
    for (const a of assignments) {
      if (!(await db.getSubmission(st.id, today, a.item_id))) unsub.push(a);
    }
    if (!unsub.length) continue;

    await db.recordMissedAlert(st.id, today);

    const studentText = '오늘 해야 할 숙제가 마무리되지 않았어요.';
    const teacherText = `${st.name} 학생이 오늘 해야 할 숙제를 하지 않았어요.`;

    await notify({
      audience: 'student',
      studentId: st.id,
      type: 'missed',
      text: studentText,
      tag: `missed-s-${st.id}-${today}`
    });
    await notify({
      audience: 'teacher',
      studentId: st.id,
      type: 'missed',
      text: teacherText,
      tag: `missed-t-${st.id}-${today}`
    });

    created.push({ studentId: st.id, name: st.name, date: today, due, unsubmitted: unsub.length });
  }
  return created;
}

let timer = null;
let running = false;

function startScheduler(intervalMs) {
  const ms = Number(intervalMs);
  if (!Number.isFinite(ms) || ms <= 0) {
    console.log('[scheduler] 미제출 알림 스케줄러가 꺼져 있어요 (CHECK_INTERVAL_MS=0).');
    return null;
  }

  const tick = async () => {
    if (running) return; // 이전 확인이 아직 끝나지 않았으면 겹치지 않게 건너뜀
    running = true;
    try {
      const res = await runMissedCheck();
      if (res.length) {
        console.log(
          '[scheduler] 미제출 알림 발송:',
          res.map((r) => `${r.name}(${r.unsubmitted}건)`).join(', ')
        );
      }
    } catch (err) {
      console.error('[scheduler] 미제출 체크 오류:', err);
    } finally {
      running = false;
    }
  };

  // 서버가 켜진 직후 한 번 확인하고, 이후에는 간격(기본 1분)마다 확인합니다.
  setTimeout(tick, Math.min(1500, ms));
  timer = setInterval(tick, ms);
  console.log(`[scheduler] 미제출 체크 스케줄러 시작 (${ms}ms 간격)`);
  return timer;
}

function stopScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { runMissedCheck, startScheduler, stopScheduler };
