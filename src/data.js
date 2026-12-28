'use strict';

const T = require('./time');
const db = require('./db');

function studentPublic(st, withCodes) {
  const out = {
    id: st.id,
    key: st.key,
    name: st.name,
    defaultDue: st.default_due
  };
  if (withCodes) {
    out.studentCode = st.student_code;
    out.parentCode = st.parent_code;
  }
  return out;
}

function mediaUrl(submissionId, variant, token) {
  return `/api/media/${submissionId}/${variant}?t=${encodeURIComponent(token)}`;
}

function subPayload(row, token) {
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    createdAt: row.created_at,
    date: row.date,
    itemId: row.item_id,
    name: row.original_name || '',
    thumbUrl: mediaUrl(row.id, 'thumb', token),
    fullUrl: mediaUrl(row.id, 'full', token)
  };
}

function reviewPayload(row) {
  if (!row || !row.reviewed_at) return null;
  return { feedback: row.feedback || '', reviewedAt: row.reviewed_at };
}

function historyPayload(row, token) {
  return {
    submissionId: row.id,
    itemId: row.item_id,
    title: row.item_title,
    kind: row.kind,
    date: row.date,
    createdAt: row.created_at,
    confirmed: !!row.reviewed_at,
    feedback: row.feedback || '',
    thumbUrl: mediaUrl(row.id, 'thumb', token),
    fullUrl: mediaUrl(row.id, 'full', token)
  };
}

/** 그 날짜가 '마감 지남'인지 (과거 날짜이거나, 오늘이고 지금이 마감 시간 이후) */
async function isPastDate(studentId, date, today, nowMin) {
  if (date < today) return true;
  if (date > today) return false;
  return nowMin >= T.hmToMin(await db.getDue(studentId, date));
}

async function buildWeek(student, token) {
  const nowMs = Date.now();
  const today = T.todayStr();
  const nowMin = T.minutesOfDay(nowMs);
  const weekStart = T.weekStartOf(today);
  const dates = T.weekDates(weekStart);
  const weekEnd = dates[6];

  // 서로 독립된 조회는 한 번에(병렬로) 가져와 원격 DB 왕복을 줄입니다.
  const [items, assignments, weekSubs, dueRows, planSend, historyRows] = await Promise.all([
    db.listItems(student.id),
    db.listAssignments(student.id, weekStart, weekEnd),
    db.listSubmissionsBetween(student.id, weekStart, weekEnd),
    db.listDueTimes(student.id, weekStart, weekEnd),
    db.latestPlanSend(student.id, weekStart),
    db.listHistory(student.id, 60)
  ]);

  const itemMap = new Map(items.map((it) => [it.id, it]));
  const dueMap = new Map(dueRows.map((r) => [r.date, r.due]));
  const dueFor = (date) => dueMap.get(date) || student.default_due || '21:00';

  const assignByDate = new Map(dates.map((d) => [d, []]));
  for (const a of assignments) {
    if (assignByDate.has(a.date) && itemMap.has(a.item_id)) assignByDate.get(a.date).push(a.item_id);
  }

  const subByKey = new Map();
  for (const s of weekSubs) subByKey.set(`${s.date}|${s.item_id}`, s);

  const days = dates.map((date, dow) => {
    const itemIds = assignByDate.get(date) || [];
    const submittedItemIds = itemIds.filter((id) => subByKey.has(`${date}|${id}`));
    return {
      date,
      dow,
      due: dueFor(date),
      isToday: date === today,
      isPast: date < today,
      itemIds,
      submittedItemIds
    };
  });

  const cells = dates.map((date, dow) => {
    const itemIds = assignByDate.get(date) || [];
    const subs = itemIds.filter((id) => subByKey.has(`${date}|${id}`));
    let state = 'none';
    if (itemIds.length) {
      if (subs.length === itemIds.length) state = 'done';
      else if (subs.length > 0) state = 'partial';
      else {
        const past = date < today || (date === today && nowMin >= T.hmToMin(dueFor(date)));
        state = past ? 'miss' : 'todo';
      }
    }
    return { date, dow, state, count: itemIds.length, subCount: subs.length };
  });

  const todayDue = dueFor(today);
  const todayPast = nowMin >= T.hmToMin(todayDue);

  const todayItems = days.find((d) => d.date === today)?.itemIds || [];
  const todayData = {
    date: today,
    due: todayDue,
    past: todayPast,
    items: todayItems.map((id) => {
      const it = itemMap.get(id);
      const sub = subByKey.get(`${today}|${id}`) || null;
      return {
        id: it.id,
        title: it.title,
        method: it.method,
        note: it.note || '',
        sub: subPayload(sub, token),
        review: sub ? reviewPayload(sub) : null
      };
    })
  };

  const history = historyRows.map((r) => historyPayload(r, token));

  const stats = {
    subs: weekSubs.length,
    confirmed: weekSubs.filter((s) => s.reviewed_at).length,
    fullDays: cells.filter((c) => c.state === 'done').length
  };

  return {
    today,
    weekStart,
    weekEnd,
    dates,
    nowMs,
    nowMin,
    items,
    itemMap,
    days,
    cells,
    todayData,
    history,
    stats,
    planSentAt: planSend ? planSend.sent_at : null,
    subByKey
  };
}

async function studentHome(student, token) {
  const [w, notificationRows] = await Promise.all([
    buildWeek(student, token),
    db.listStudentNotifications(student.id, 30)
  ]);
  return {
    today: w.today,
    weekStart: w.weekStart,
    weekEnd: w.weekEnd,
    now: w.nowMs,
    student: studentPublic(student, false),
    items: w.items.map((it) => ({ id: it.id, title: it.title, method: it.method, note: it.note || '' })),
    plan: {
      weekStart: w.weekStart,
      sentAt: w.planSentAt,
      days: w.days
    },
    todayData: w.todayData,
    records: {
      cells: w.cells,
      stats: w.stats,
      history: w.history
    },
    notifications: notificationRows.map((n) => ({
      id: n.id,
      type: n.type,
      text: n.text,
      tone: n.tone || null,
      createdAt: n.created_at,
      read: !!n.read_at
    }))
  };
}

async function parentHome(student, token) {
  const w = await buildWeek(student, token);
  let total = 0;
  let done = 0;
  let remain = 0;
  let miss = 0;

  const dayRows = w.dates.map((date, dow) => {
    const day = w.days[dow];
    const cell = w.cells[dow];
    const past = date < w.today || (date === w.today && w.nowMin >= T.hmToMin(day.due));
    const items = day.itemIds.map((id) => {
      const it = w.itemMap.get(id);
      const subRow = w.subByKey.get(`${date}|${id}`) || null;
      const reviewed = !!(subRow && subRow.reviewed_at);
      let status;
      if (subRow) status = reviewed ? 'done' : 'wait';
      else status = past ? 'miss' : 'todo';
      return {
        id,
        title: it.title,
        method: it.method,
        status,
        feedback: reviewed ? subRow.feedback || '' : ''
      };
    });
    items.forEach((x) => {
      total++;
      if (x.status === 'done' || x.status === 'wait') done++;
      else if (x.status === 'miss') miss++;
      else remain++;
    });
    return {
      date,
      dow,
      due: day.due,
      isToday: date === w.today,
      isPast: date < w.today,
      state: cell.state,
      items
    };
  });

  return {
    today: w.today,
    weekStart: w.weekStart,
    weekEnd: w.weekEnd,
    now: w.nowMs,
    student: { id: student.id, key: student.key, name: student.name },
    summary: {
      total,
      done,
      remain,
      miss,
      pct: total ? Math.round((done / total) * 100) : 0
    },
    cells: w.cells,
    days: dayRows,
    history: w.history
  };
}

function calcTeacherStatus(student, w) {
  const todayDay = w.days.find((d) => d.date === w.today);
  const itemIds = todayDay ? todayDay.itemIds : [];
  const items = itemIds.map((id) => {
    const it = w.itemMap.get(id);
    const sub = w.subByKey.get(`${w.today}|${id}`) || null;
    const rev = sub && sub.reviewed_at ? { feedback: sub.feedback || '', reviewed_at: sub.reviewed_at } : null;
    return { item: it, sub, rev };
  });
  const subCount = items.filter((x) => x.sub).length;
  const pending = items.filter((x) => x.sub && !x.rev).length;
  const unsub = items.length - subCount;
  const past = w.todayData ? w.nowMin >= T.hmToMin(w.todayData.due) : false;

  const res = {
    key: 'none',
    label: '계획 전',
    cls: 'b-none',
    itemCount: items.length,
    subCount,
    pending,
    unsub,
    past,
    due: w.todayData ? w.todayData.due : student.default_due
  };
  void student;

  if (items.length === 0) {
    if (w.planSentAt) {
      res.key = 'plan';
      res.label = '계획 완료';
      res.cls = 'b-plan';
    }
    return res;
  }
  if (unsub === 0) {
    if (pending === 0) {
      res.key = 'done';
      res.label = '확인 완료';
      res.cls = 'b-done';
    } else {
      res.key = 'wait';
      res.label = '인증 대기';
      res.cls = 'b-wait';
    }
    return res;
  }
  if (past) {
    res.key = 'miss';
    res.label = '미제출';
    res.cls = 'b-miss';
    return res;
  }
  if (pending > 0) {
    res.key = 'wait';
    res.label = '인증 대기';
    res.cls = 'b-wait';
    return res;
  }
  res.key = 'plan';
  res.label = '계획 완료';
  res.cls = 'b-plan';
  return res;
}

async function teacherBoard(token) {
  const today = T.todayStr();
  const weekStart = T.weekStartOf(today);
  const allStudents = await db.listStudents();

  const students = await Promise.all(
    allStudents.map(async (st) => {
      const [w, notificationRows] = await Promise.all([
        buildWeek(st, token),
        db.listStudentNotifications(st.id, 30)
      ]);
      const status = calcTeacherStatus(st, w);
      // 오늘 마지막 숙제 권고 시각
      const recs = notificationRows.filter(
        (n) => n.type === 'recommend' && T.dateStrOf(n.created_at) === today
      );
      const lastRec = recs[0] || null;

      // 오늘 인증 항목 상세
      const todayDay = w.days.find((d) => d.date === today);
      const itemIds = todayDay ? todayDay.itemIds : [];
      const items = itemIds.map((id) => {
        const it = w.itemMap.get(id);
        const sub = w.subByKey.get(`${today}|${id}`) || null;
        const rev = sub && sub.reviewed_at ? { feedback: sub.feedback || '', reviewed_at: sub.reviewed_at } : null;
        return {
          id: it.id,
          title: it.title,
          method: it.method,
          sub: sub ? subPayload(sub, token) : null,
          review: reactReview(rev)
        };
      });

      return {
        ...studentPublic(st, true),
        status: { ...status, items },
        recAt: lastRec ? lastRec.created_at : null
      };
    })
  );

  const [notificationRows, unreadCount] = await Promise.all([
    db.listTeacherNotifications(100),
    db.countUnreadTeacher()
  ]);

  const notifications = notificationRows.map((n) => ({
    id: n.id,
    type: n.type,
    text: n.text,
    tone: n.tone || null,
    createdAt: n.created_at,
    read: !!n.read_at,
    studentId: n.student_id,
    studentName: n.student_name || '',
    action: n.type === 'missed' ? 'recommend' : null
  }));

  return {
    today,
    weekStart,
    now: Date.now(),
    nowLabel: T.clockLabel(Date.now()),
    dateLabel: T.dateWithDowFull(today),
    students,
    notifications,
    unreadCount
  };
}

function reactReview(rev) {
  if (!rev) return null;
  return { feedback: rev.feedback || '', reviewedAt: rev.reviewed_at };
}

async function teacherCheck(token) {
  const today = T.todayStr();
  const weekStart = T.weekStartOf(today);
  const weekEnd = T.addDays(weekStart, 6);

  const [pendingRows, confirmedRows, allStudents] = await Promise.all([
    db.listPendingSubmissions(),
    db.listConfirmedSubmissions(30),
    db.listStudents()
  ]);

  const pending = pendingRows.map((s) => ({
    id: s.id,
    studentId: s.student_id,
    student: {
      id: s.student_id,
      name: s.student_name
    },
    item: { id: s.item_id, title: s.item_title, method: s.item_method },
    date: s.date,
    kind: s.kind,
    createdAt: s.created_at,
    originalName: s.original_name || '',
    isToday: s.date === today,
    thumbUrl: mediaUrl(s.id, 'thumb', token),
    fullUrl: mediaUrl(s.id, 'full', token)
  }));

  const done = confirmedRows.map((s) => ({
    id: s.id,
    studentId: s.student_id,
    student: {
      id: s.student_id,
      name: s.student_name
    },
    item: { id: s.item_id, title: s.item_title, method: s.item_method },
    date: s.date,
    kind: s.kind,
    createdAt: s.created_at,
    reviewedAt: s.reviewed_at,
    feedback: s.feedback || '',
    thumbUrl: mediaUrl(s.id, 'thumb', token),
    fullUrl: mediaUrl(s.id, 'full', token)
  }));

  const itemsByStudent = await Promise.all(
    allStudents.map(async (st) => {
      const [assignments, items] = await Promise.all([
        db.listAssignments(st.id, weekStart, weekEnd),
        db.listItems(st.id)
      ]);
      const byItem = new Map();
      for (const a of assignments) {
        if (!byItem.has(a.item_id)) byItem.set(a.item_id, []);
        byItem.get(a.item_id).push(T.dowOf(a.date));
      }
      return {
        id: st.id,
        name: st.name,
        items: items.map((it) => ({
          id: it.id,
          title: it.title,
          method: it.method,
          note: it.note || '',
          days: (byItem.get(it.id) || []).sort((a, b) => a - b)
        }))
      };
    })
  );

  return { today, weekStart, weekEnd, pending, done, itemsByStudent };
}

module.exports = {
  studentPublic,
  mediaUrl,
  subPayload,
  historyPayload,
  isPastDate,
  studentHome,
  parentHome,
  teacherBoard,
  teacherCheck
};
