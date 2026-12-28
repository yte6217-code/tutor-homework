'use strict';

/*
 * 시간 계산은 모두 '한국 시간(Asia/Seoul)' 기준으로 합니다.
 * 서버가 해외(Render 등 UTC)에서 돌아도 학생·학부모가 보는 오늘 날짜와
 * 마감 시간이 어긋나지 않도록 Date의 로컬 시간을 쓰지 않습니다.
 */

const TZ = process.env.APP_TIMEZONE || 'Asia/Seoul';

const DOW_KO = ['월', '화', '수', '목', '금', '토', '일'];
const DOW_FULL_KO = ['월요일', '화요일', '수요일', '목요일', '금요일', '토요일', '일요일'];

function zonedParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  });
  const out = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = p.value;
  }
  return out;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 'YYYY-MM-DD' (한국 날짜) */
function dateStrOf(ms = Date.now()) {
  const p = zonedParts(new Date(ms));
  return `${p.year}-${p.month}-${p.day}`;
}

function todayStr() {
  return dateStrOf(Date.now());
}

/** 'HH:MM' (한국 시간) */
function timeStrOf(ms = Date.now()) {
  const p = zonedParts(new Date(ms));
  return `${p.hour}:${p.minute}`;
}

function minutesOfDay(ms = Date.now()) {
  const p = zonedParts(new Date(ms));
  return Number(p.hour) * 60 + Number(p.minute);
}

/** 'HH:MM' → 분 */
function hmToMin(hm) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hm || ''));
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

function isValidHm(hm) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hm || ''));
  if (!m) return false;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h >= 0 && h <= 23 && mi >= 0 && mi <= 59;
}

function isValidDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/** 0=월 … 6=일 */
function dowOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** 그 날짜가 속한 주의 월요일 */
function weekStartOf(dateStr) {
  return addDays(dateStr, -dowOf(dateStr));
}

function weekDates(weekStart) {
  const out = [];
  for (let i = 0; i < 7; i++) out.push(addDays(weekStart, i));
  return out;
}

/** 오늘(또는 기준 시각) 한국 날짜의 연/월/일 표시용 */
function shortLabel(dateStr) {
  const [, m, d] = dateStr.split('-').map(Number);
  return `${m}/${d}`;
}

function monthDayLabel(dateStr) {
  const [, m, d] = dateStr.split('-').map(Number);
  return `${m}월 ${d}일`;
}

function weekRangeLabel(weekStart) {
  const a = weekStart;
  const b = addDays(weekStart, 6);
  const [, am, ad] = a.split('-').map(Number);
  const [, bm, bd] = b.split('-').map(Number);
  return `${am}월 ${ad}일 ~ ${bm}월 ${bd}일`;
}

/** 한국 시간 기준 "오전 9:00" 형태 */
function clockLabel(ms) {
  const p = zonedParts(new Date(ms));
  let h = Number(p.hour);
  const ap = h < 12 ? '오전' : '오후';
  h = h % 12;
  if (h === 0) h = 12;
  return `${ap} ${h}:${p.minute}`;
}

function hmLabel(hm) {
  const [h0, m] = String(hm).split(':').map(Number);
  const ap = h0 < 12 ? '오전' : '오후';
  let h = h0 % 12;
  if (h === 0) h = 12;
  return `${ap} ${h}:${pad2(m)}`;
}

function dateWithDowFull(dateStr) {
  return `${monthDayLabel(dateStr)} ${DOW_FULL_KO[dowOf(dateStr)]}`;
}

module.exports = {
  TZ,
  DOW_KO,
  DOW_FULL_KO,
  zonedParts,
  dateStrOf,
  todayStr,
  timeStrOf,
  minutesOfDay,
  hmToMin,
  isValidHm,
  isValidDate,
  addDays,
  dowOf,
  weekStartOf,
  weekDates,
  shortLabel,
  monthDayLabel,
  weekRangeLabel,
  clockLabel,
  hmLabel,
  dateWithDowFull
};
