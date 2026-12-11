/* ─────────────── Ini's actions: copying and repeating duties ───────────────
   copy_week      { week, weeks, start, end, staffIds, replace }
                  the week holding `week` (the ward's own first day of the
                  week) onto the next `weeks` weeks, or onto the days from
                  start to end: each day takes the same weekday's duties
   copy_month     { fromMonth, toMonth, staffIds, replace }
                  lined up by weekday
   copy_person    { staffFrom, staffTo, start, end, replace }
   repeat_pattern { staffId, codeIds, codes, start, end, replace }
                  codeIds holds "" for a day left as it is

   The same working-out as the Rota tab's Actions menu (rotaActionPlans.js),
   so a note and the menu always give the same result: leave periods,
   leave codes and days outside employment are skipped, leave codes are
   never copied, and a day that already has a duty is kept unless the note
   asked to replace it. staffIds null means everyone.

   apply never changes an object it was given (see index.js): d.cells,
   d.cellMeta and each touched day are new objects. */

import {
  weekPairs, monthPairs, personPairs, planCopy, planPattern, addDays, isLeaveCode,
} from "../rotaActionPlans";
import { rangeLabel, withWeekday, plural, listWords, staffOf } from "./shared";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const isISO = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isYm = (v) => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const monthWords = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const okRange = (l) => isISO(l.start) && isISO(l.end) && l.start <= l.end;
const pad2 = (n) => String(n).padStart(2, "0");
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const weekStartOf = (data, date) => {
  const first = data.weekStartsOn ?? 0;
  return addDays(date, -((((parse(date).getDay() - first) % 7) + 7) % 7));
};
const monthEnd = (ym) => `${ym}-${pad2(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate())}`;
const idsOf = (data, staffIds) =>
  (Array.isArray(staffIds) && staffIds.length ? staffIds : (data.staff || []).map((s) => s.id))
    .filter((id) => staffOf(data, id));
const whoWords = (data, staffIds) =>
  (Array.isArray(staffIds) && staffIds.length
    ? listWords(staffIds.map((id) => staffOf(data, id)?.name).filter(Boolean)) : "everyone");

/* Writes a plan into the draft without changing any object it was given. */
const writePlan = (d, plan) => {
  if (!plan || !plan.writes.length) return d;
  const cells = { ...(d.cells || {}) };
  const meta = { ...(d.cellMeta || {}) };
  const seenC = new Set(), seenM = new Set();
  plan.writes.forEach(({ date, sid, value, meta: m }) => {
    if (!seenC.has(date)) { cells[date] = { ...(cells[date] || {}) }; seenC.add(date); }
    if (value == null) delete cells[date][sid];
    else cells[date][sid] = JSON.parse(JSON.stringify(value));
    if (m) {
      if (!seenM.has(date)) { meta[date] = { ...(meta[date] || {}) }; seenM.add(date); }
      if (Object.keys(m).length) meta[date][sid] = JSON.parse(JSON.stringify(m));
      else delete meta[date][sid];
    }
  });
  // Days left empty go, as everywhere else in the rota.
  seenC.forEach((date) => { if (!Object.keys(cells[date]).length) delete cells[date]; });
  seenM.forEach((date) => { if (!Object.keys(meta[date]).length) delete meta[date]; });
  d.cells = cells;
  d.cellMeta = meta;
  return d;
};

const codeText = (data, id) => (data.codes || []).find((c) => c.id === id)?.code || "?";
const cellText = (data, raw) => {
  if (!raw) return "empty";
  const list = typeof raw === "string" ? [raw] : (Array.isArray(raw) ? raw.map((e) => e && e.code).filter(Boolean) : []);
  return list.length ? list.map((id) => codeText(data, id)).join(" + ") : "empty";
};
const nameOf = (data, id) => staffOf(data, id)?.name || "?";

/* Plain words for a plan, shared by every copy action. */
const detailsOf = (sim, p) => {
  const out = [];
  p.writes.slice(0, 60).forEach((w) => out.push(`${withWeekday(w.date)}, ${nameOf(sim, w.sid)}: ${cellText(sim, (sim.cells?.[w.date] || {})[w.sid])} → ${cellText(sim, w.value)}`));
  if (p.writes.length > 60) out.push(`and ${p.writes.length - 60} more`);
  p.skipped.slice(0, 20).forEach((x) => out.push(`${withWeekday(x.date)}, ${nameOf(sim, x.sid)}: skipped — ${x.why}`));
  return out;
};
const checkOf = (p, replace) => {
  const warnings = [];
  if (p.replaced) warnings.push(`replaces ${plural(p.replaced, "duty", "duties")} already on the rota`);
  if (p.kept) warnings.push(`keeps ${plural(p.kept, "day")} that already ${p.kept === 1 ? "has" : "have"} a duty${replace ? "" : " (write \"replace\" in the note to write over them)"}`);
  if (p.skipped.length) warnings.push(`skips ${plural(p.skipped.length, "day")} for leave or staff not employed then`);
  if (p.requests.length) warnings.push(`changes ${plural(p.requests.length, "day")} with an approved duty request`);
  if (!p.writes.length) {
    return { blocked: p.kept ? "Nothing to add: every day already has a duty." : "There is nothing to copy for these days.", warnings };
  }
  return { warnings };
};
const opts = (l, ctx) => ({ mode: l.replace ? "replace" : "fill", canEdit: ctx?.staffEditable || (() => true) });

/* ── copy_week ── */
const planWeek = (l, data, ctx) =>
  planCopy(data, weekPairs(weekStartOf(data, l.week), idsOf(data, l.staffIds),
    l.weeks ? { count: l.weeks } : { from: l.start, until: l.end }), opts(l, ctx));
const okWeeks = (n) => Number.isInteger(n) && n >= 1 && n <= 13;

export const copyWeek = {
  type: "copy_week",
  group: "rota",
  savedAs: "rota",
  saved: (n) => plural(n, "change to the rota", "changes to the rota"),

  fromServer: (a) => (isISO(a.week) && (okWeeks(a.weeks) || okRange(a))
    ? { week: a.week, weeks: okWeeks(a.weeks) ? a.weeks : null, start: okWeeks(a.weeks) ? null : a.start, end: okWeeks(a.weeks) ? null : a.end,
        staffIds: Array.isArray(a.staffIds) ? a.staffIds.filter((x) => typeof x === "string") : null, replace: a.replace === true }
    : null),
  // With a number of weeks the ward's first weekday is not known here, so this is roughly right.
  span: (l) => (l.weeks ? [addDays(l.week, 1), addDays(l.week, 7 * l.weeks + 6)] : [l.start, l.end]),
  describe: (l, { sim, staffEditable }) => {
    const ws = weekStartOf(sim, l.week);
    const p = planWeek(l, sim, { staffEditable });
    const to = l.weeks ? [addDays(ws, 7), addDays(ws, 7 * l.weeks + 6)] : [l.start, l.end];
    return {
      what: `Copy the week of ${rangeLabel(ws, addDays(ws, 6))} for ${whoWords(sim, l.staffIds)}${l.replace ? ", replacing duties already there" : ""}`,
      when: rangeLabel(to[0], to[1]), detailsLabel: "Show the days", details: detailsOf(sim, p),
    };
  },
  check: (l, { sim, staffEditable }) => checkOf(planWeek(l, sim, { staffEditable }), l.replace),
  apply: (d, l, ctx) => writePlan(d, planWeek(l, d, ctx)),
};

/* ── copy_month ── */
const planMonth = (l, data, ctx) => planCopy(data, monthPairs(l.fromMonth, l.toMonth, idsOf(data, l.staffIds)), opts(l, ctx));

export const copyMonth = {
  type: "copy_month",
  group: "rota",
  savedAs: "rota",
  saved: copyWeek.saved,

  fromServer: (a) => (isYm(a.fromMonth) && isYm(a.toMonth) && a.fromMonth !== a.toMonth
    ? { fromMonth: a.fromMonth, toMonth: a.toMonth, staffIds: Array.isArray(a.staffIds) ? a.staffIds.filter((x) => typeof x === "string") : null, replace: a.replace === true }
    : null),
  span: (l) => [`${l.toMonth}-01`, monthEnd(l.toMonth)],
  describe: (l, { sim, staffEditable }) => ({
    what: `Copy ${monthWords(l.fromMonth)} into ${monthWords(l.toMonth)} for ${whoWords(sim, l.staffIds)}, lined up by weekday${l.replace ? ", replacing duties already there" : ""}`,
    when: monthWords(l.toMonth), detailsLabel: "Show the days", details: detailsOf(sim, planMonth(l, sim, { staffEditable })),
  }),
  check: (l, { sim, staffEditable }) => checkOf(planMonth(l, sim, { staffEditable }), l.replace),
  apply: (d, l, ctx) => writePlan(d, planMonth(l, d, ctx)),
};

/* ── copy_person ── */
const planPerson = (l, data, ctx) => planCopy(data, personPairs(l.staffFrom, l.staffTo, l.start, l.end), opts(l, ctx));

export const copyPerson = {
  type: "copy_person",
  group: "rota",
  people: ["staffFrom", "staffTo"],
  savedAs: "rota",
  saved: copyWeek.saved,

  fromServer: (a) => (okRange(a) && a.staffFrom && a.staffTo && a.staffFrom !== a.staffTo
    ? { staffFrom: a.staffFrom, staffTo: a.staffTo, start: a.start, end: a.end, replace: a.replace === true }
    : null),
  span: (l) => [l.start, l.end],
  describe: (l, { sim, staffEditable }) => ({
    what: `Give ${nameOf(sim, l.staffTo)} the same duties as ${nameOf(sim, l.staffFrom)}${l.replace ? ", replacing duties already there" : ""}`,
    when: rangeLabel(l.start, l.end), detailsLabel: "Show the days",
    details: staffOf(sim, l.staffFrom) && staffOf(sim, l.staffTo) ? detailsOf(sim, planPerson(l, sim, { staffEditable })) : [],
  }),
  check: (l, { sim, staffEditable }) => {
    if (l.staffFrom === l.staffTo) return { blocked: "Choose two different people." };
    return checkOf(planPerson(l, sim, { staffEditable }), l.replace);
  },
  apply: (d, l, ctx) => writePlan(d, staffOf(d, l.staffFrom) && staffOf(d, l.staffTo) ? planPerson(l, d, ctx) : null),
};

/* ── repeat_pattern ── */
const planRepeat = (l, data, ctx) => planPattern(data, l.staffId, l.codeIds, l.start, l.end, opts(l, ctx));

export const repeatPattern = {
  type: "repeat_pattern",
  group: "rota",
  people: ["staffId"],
  savedAs: "rota",
  saved: copyWeek.saved,

  fromServer: (a) => (okRange(a) && Array.isArray(a.codeIds) && a.codeIds.some(Boolean)
    ? { staffId: a.staffId, start: a.start, end: a.end, replace: a.replace === true,
        codeIds: a.codeIds.map((x) => (typeof x === "string" ? x : "")).slice(0, 56),
        codes: (Array.isArray(a.codes) ? a.codes : []).map((x) => String(x || "")).slice(0, 56) }
    : null),
  span: (l) => [l.start, l.end],
  describe: (l, { sim, staffEditable }) => ({
    what: `Repeat ${l.codeIds.map((id) => (id ? codeText(sim, id) : "–")).join(" ")} for ${nameOf(sim, l.staffId)}${l.replace ? ", replacing duties already there" : ""}`,
    when: rangeLabel(l.start, l.end), detailsLabel: "Show the days",
    details: staffOf(sim, l.staffId) ? detailsOf(sim, planRepeat(l, sim, { staffEditable })) : [],
  }),
  check: (l, { sim, staffEditable }) => {
    const leave = l.codeIds.filter(Boolean).map((id) => (sim.codes || []).find((c) => c.id === id)).filter((c) => !c || isLeaveCode(c));
    const warnings = leave.length ? ["leaves out leave codes and codes this department no longer has"] : [];
    const res = checkOf(planRepeat(l, sim, { staffEditable }), l.replace);
    return { ...res, warnings: [...warnings, ...(res.warnings || [])] };
  },
  apply: (d, l, ctx) => writePlan(d, staffOf(d, l.staffId) ? planRepeat(l, d, ctx) : null),
};
