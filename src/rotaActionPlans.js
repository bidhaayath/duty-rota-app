/* ─────────────── Rota Actions: copy, swap and repeat duties ───────────────
   The working-out behind the Rota tab's Actions menu (RotaActions.js), and
   later Ini's matching actions. Pure functions only: each plan says what
   every day will become, which days are kept or skipped and why, and the
   preview and the save both come from that one plan.

   copy week     one week's duties onto the next N weeks, or every week up
                 to a date
   copy month    a month onto another month, lined up by weekday
   copy person   one person's duties given to another, for chosen dates
   swap          two people's duties swapped, for chosen dates
   pattern       a repeating list of codes for one person, from a date

   Rules every action keeps:
   - A person's day is skipped when they are on a leave period or not
     employed then (the grid hides or greys those cells).
   - A day already holding a leave code (SL, FRL, ML, other leave) is never
     written over, and a leave code is never copied: sick leave last week
     does not mean sick leave next week.
   - "Only fill empty days" keeps any duty already there; "Replace" writes
     over it. A source day with nothing on it never empties a target day.
   - A cell is a plain code id or a list of duties with optional posts;
     both shapes are read with entriesOf and copied whole.
   - Notes and changed-duty marks stay with their own day unless notes are
     asked for. Break times travel with the duty.
   - Non-official days are dates, not duties, so they are never copied.

   Staff the plan has locked (canEdit false) are skipped like everywhere
   else. Plans cap at MAX_ACTION_DAYS target days. */

import { entriesOf, isEmployedOn, leaveOn } from "./rotaCounts";

export const MAX_ACTION_DAYS = 400;

/* ── Dates ── */
const pad2 = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
export const isISO = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
export const dayDiff = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
export const datesFrom = (start, end) => {
  const out = [];
  if (!isISO(start) || !isISO(end) || start > end) return out;
  for (let d = parse(start); iso(d) <= end && out.length <= MAX_ACTION_DAYS; d.setDate(d.getDate() + 1)) out.push(iso(d));
  return out;
};
// "2026-12" → every date in December 2026.
export const monthDates = (ym) => {
  if (!/^\d{4}-\d{2}$/.test(ym || "")) return [];
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return datesFrom(`${ym}-01`, `${ym}-${pad2(last)}`);
};

/* ── Reading cells ── */
const rawCell = (data, date, sid) => (data.cells?.[date] || {})[sid];
const metaOf = (data, date, sid) => (data.cellMeta?.[date] || {})[sid] || null;
const codeOf = (data, id) => (data.codes || []).find((c) => c.id === id) || null;
// Same rule as leaveBucket() in DutyRotaOriginal.js: any code that counts as leave.
export const isLeaveCode = (code) => !!code && (["sl", "frl", "ml", "leave"].includes(code.counts));
export const cellHasLeave = (data, raw) => entriesOf(raw).some((e) => isLeaveCode(codeOf(data, e.code)));
const sameCell = (a, b) => JSON.stringify(entriesOf(a)) === JSON.stringify(entriesOf(b));
const copyCell = (raw) => (Array.isArray(raw) ? raw.map((e) => ({ ...e })) : raw);
// The cell without its posts, in the simplest shape that holds it.
const withoutPosts = (raw) => {
  const e = entriesOf(raw);
  if (!e.length) return null;
  return e.length === 1 ? e[0].code : e.map((x) => ({ code: x.code, post: "" }));
};
const staffById = (data, id) => (data.staff || []).find((s) => s.id === id) || null;

// Why this person's day cannot be touched, or "".
export const skipReason = (person, date) => {
  if (!person) return "not on this rota";
  if (!isEmployedOn(person, date)) return "not employed then";
  return leaveOn(person, date) ? "on leave" : "";
};

/* ── Pairs: which source day feeds which target day ──
   Each pair is { src, dst, from, to }: copy from person `from` on `src`
   to person `to` on `dst`. */

/* The week starting `weekStart`, onto the next `count` weeks, every week
   until `until` (inclusive), or — with `from` — the dates from `from` to
   `until`. With chosen dates each day takes the duties of the same weekday
   in the copied week (a Sunday from the Sunday), wherever the range starts,
   and days inside the copied week itself are left alone. */
export const weekPairs = (weekStart, staffIds, { count = 0, until = "", from = "" } = {}) => {
  const src = datesFrom(weekStart, addDays(weekStart, 6));
  if (from) {
    const weekEnd = addDays(weekStart, 6);
    const pairs = [];
    datesFrom(from, until).forEach((dst) => {
      if (dst >= weekStart && dst <= weekEnd) return;
      const s = addDays(weekStart, (((parse(dst).getDay() - parse(weekStart).getDay()) % 7) + 7) % 7);
      staffIds.forEach((id) => pairs.push({ src: s, dst, from: id, to: id }));
    });
    return pairs;
  }
  const pairs = [];
  for (let k = 1; k <= 60; k++) {
    if (count && k > count) break;
    const first = addDays(weekStart, 7 * k);
    if (!count && (!until || first > until)) break;
    src.forEach((s, i) => {
      const dst = addDays(first, i);
      if (!count && dst > until) return;
      staffIds.forEach((id) => pairs.push({ src: s, dst, from: id, to: id }));
    });
  }
  return pairs;
};

/* One month onto another, lined up by weekday: the shift is a whole number
   of weeks, the one closest to the gap between the two months. A target day
   whose matching source day falls outside the source month is left alone. */
export const monthOffset = (fromYm, toYm) => {
  const d = dayDiff(`${fromYm}-01`, `${toYm}-01`);
  return 7 * Math.round(d / 7);
};
export const monthPairs = (fromYm, toYm, staffIds) => {
  const srcSet = new Set(monthDates(fromYm));
  const off = monthOffset(fromYm, toYm);
  const pairs = [];
  monthDates(toYm).forEach((dst) => {
    const src = addDays(dst, -off);
    if (!srcSet.has(src)) return;
    staffIds.forEach((id) => pairs.push({ src, dst, from: id, to: id }));
  });
  return pairs;
};

export const personPairs = (fromId, toId, start, end) =>
  datesFrom(start, end).map((d) => ({ src: d, dst: d, from: fromId, to: toId }));

/* ── Plans ──
   A plan: {
     writes:  [{ date, sid, value, meta }]   value null empties the cell;
                                             meta is the cellMeta to set
     marks:   { "date|sid": "new" | "kept" | "skip" | "same" }
     added, replaced, kept, same:  counts
     skipped: [{ date, sid, why }]
     requests:[{ date, sid }]  approved duty requests on a changed day
     dates:   every target date touched or looked at, sorted
     staffIds:people the plan looks at, in rota order
   } */
const emptyPlan = () => ({ writes: [], marks: {}, added: 0, replaced: 0, kept: 0, same: 0, skipped: [], requests: [], dates: [], staffIds: [] });
const finish = (data, plan, dateSet, idSet) => {
  plan.dates = [...dateSet].sort();
  plan.staffIds = (data.staff || []).map((s) => s.id).filter((id) => idSet.has(id));
  return plan;
};
const approvedOn = (data, sid, date) =>
  (data.dutyRequests || []).some((r) => r.approved && r.staffId === sid && r.date === date);

/* Copies along the pairs. opts:
   mode   "fill" (default) keeps a duty already there; "replace" writes over it
   posts  copy posts (default true)       breaks  copy break times (default true)
   notes  copy cell notes (default false) canEdit (sid) => false skips that person */
export const planCopy = (data, pairs, opts = {}) => {
  const { mode = "fill", posts = true, breaks = true, notes = false, canEdit = () => true } = opts;
  const plan = emptyPlan();
  const dateSet = new Set(), idSet = new Set();
  const seen = new Set();
  pairs.slice(0, MAX_ACTION_DAYS * 100).forEach(({ src, dst, from, to }) => {
    const key = `${dst}|${to}`;
    if (seen.has(key)) return;
    const srcRaw = rawCell(data, src, from);
    if (!entriesOf(srcRaw).length || cellHasLeave(data, srcRaw)) return; // nothing to copy
    const fromPerson = staffById(data, from);
    if (!fromPerson || !isEmployedOn(fromPerson, src) || leaveOn(fromPerson, src)) return;
    seen.add(key);
    dateSet.add(dst); idSet.add(to);
    const person = staffById(data, to);
    const why = !canEdit(to) ? "view-only on this plan" : skipReason(person, dst);
    if (why) { plan.skipped.push({ date: dst, sid: to, why }); plan.marks[key] = "skip"; return; }
    const before = rawCell(data, dst, to);
    if (cellHasLeave(data, before)) {
      plan.skipped.push({ date: dst, sid: to, why: "has a leave code" }); plan.marks[key] = "skip"; return;
    }
    const value = posts ? copyCell(srcRaw) : withoutPosts(srcRaw);
    const had = entriesOf(before).length > 0;
    if (had && mode !== "replace") { plan.kept++; plan.marks[key] = "kept"; return; }
    const srcMeta = metaOf(data, src, from) || {};
    const meta = { ...(metaOf(data, dst, to) || {}) };
    if (breaks) { if (srcMeta.breakTime) meta.breakTime = { ...srcMeta.breakTime }; else delete meta.breakTime; }
    if (notes && srcMeta.note) meta.note = srcMeta.note;
    if (sameCell(before, value) && JSON.stringify(meta) === JSON.stringify(metaOf(data, dst, to) || {})) {
      plan.same++; plan.marks[key] = "same"; return;
    }
    plan.writes.push({ date: dst, sid: to, value, meta });
    plan.marks[key] = "new";
    if (had) plan.replaced++; else plan.added++;
    if (approvedOn(data, to, dst)) plan.requests.push({ date: dst, sid: to });
  });
  return finish(data, plan, dateSet, idSet);
};

/* Swaps two people's whole cells (posts, second duties and breaks
   included) for each date. A day is skipped when either person is on
   leave, not employed, view-only, or has a leave code that day. */
export const planSwap = (data, aId, bId, start, end, { canEdit = () => true } = {}) => {
  const plan = emptyPlan();
  const dateSet = new Set(), idSet = new Set([aId, bId]);
  if (!aId || !bId || aId === bId) return finish(data, plan, dateSet, idSet);
  const a = staffById(data, aId), b = staffById(data, bId);
  datesFrom(start, end).forEach((date) => {
    dateSet.add(date);
    const ca = rawCell(data, date, aId), cb = rawCell(data, date, bId);
    const ma = metaOf(data, date, aId) || {}, mb = metaOf(data, date, bId) || {};
    if (sameCell(ca, cb) && JSON.stringify(ma.breakTime || null) === JSON.stringify(mb.breakTime || null)) {
      plan.same++; plan.marks[`${date}|${aId}`] = plan.marks[`${date}|${bId}`] = "same"; return;
    }
    const why = !canEdit(aId) ? `${a?.name || "they"} view-only` : !canEdit(bId) ? `${b?.name || "they"} view-only`
      : skipReason(a, date) ? `${a?.name} ${skipReason(a, date)}` : skipReason(b, date) ? `${b?.name} ${skipReason(b, date)}`
      : cellHasLeave(data, ca) ? `${a?.name} has a leave code` : cellHasLeave(data, cb) ? `${b?.name} has a leave code` : "";
    if (why) {
      plan.skipped.push({ date, sid: aId, why });
      plan.marks[`${date}|${aId}`] = plan.marks[`${date}|${bId}`] = "skip";
      return;
    }
    const swapMeta = (own, other) => {
      const m = { ...own };
      if (other.breakTime) m.breakTime = { ...other.breakTime }; else delete m.breakTime;
      return m;
    };
    plan.writes.push({ date, sid: aId, value: entriesOf(cb).length ? copyCell(cb) : null, meta: swapMeta(ma, mb) });
    plan.writes.push({ date, sid: bId, value: entriesOf(ca).length ? copyCell(ca) : null, meta: swapMeta(mb, ma) });
    plan.marks[`${date}|${aId}`] = plan.marks[`${date}|${bId}`] = "new";
    plan.added++;
    [aId, bId].forEach((sid) => { if (approvedOn(data, sid, date)) plan.requests.push({ date, sid }); });
  });
  return finish(data, plan, dateSet, idSet);
};

/* A repeating list of code ids for one person, from `start` to `until`.
   An empty slot ("") leaves that day as it is. Leave codes can't be in a
   pattern. Same fill / replace choice as copying. */
export const planPattern = (data, sid, pattern, start, until, { mode = "fill", canEdit = () => true } = {}) => {
  const plan = emptyPlan();
  const dateSet = new Set(), idSet = new Set([sid]);
  const slots = (pattern || []).filter((p) => p === "" || (codeOf(data, p) && !isLeaveCode(codeOf(data, p))));
  if (!slots.some(Boolean)) return finish(data, plan, dateSet, idSet);
  const person = staffById(data, sid);
  datesFrom(start, until).forEach((date, i) => {
    const code = slots[i % slots.length];
    if (!code) return;
    const key = `${date}|${sid}`;
    dateSet.add(date);
    const why = !canEdit(sid) ? "view-only on this plan" : skipReason(person, date);
    if (why) { plan.skipped.push({ date, sid, why }); plan.marks[key] = "skip"; return; }
    const before = rawCell(data, date, sid);
    if (cellHasLeave(data, before)) { plan.skipped.push({ date, sid, why: "has a leave code" }); plan.marks[key] = "skip"; return; }
    const had = entriesOf(before).length > 0;
    if (had && mode !== "replace") { plan.kept++; plan.marks[key] = "kept"; return; }
    const e = entriesOf(before);
    if (e.length === 1 && e[0].code === code) { plan.same++; plan.marks[key] = "same"; return; }
    // Like tapping a cell: the first duty's post stays, a second duty goes.
    const post = e[0]?.post || "";
    plan.writes.push({ date, sid, value: post ? [{ code, post }] : code, meta: null });
    plan.marks[key] = "new";
    if (had) plan.replaced++; else plan.added++;
    if (approvedOn(data, sid, date)) plan.requests.push({ date, sid });
  });
  return finish(data, plan, dateSet, idSet);
};

/* Writes a plan into a draft (the copy update() hands over). meta null
   leaves the day's cellMeta alone; an object replaces it (empty = removed). */
export const applyPlan = (d, plan) => {
  if (!plan || !plan.writes.length) return d;
  if (!d.cells) d.cells = {};
  plan.writes.forEach(({ date, sid, value, meta }) => {
    if (!d.cells[date]) d.cells[date] = {};
    if (value == null) delete d.cells[date][sid];
    else d.cells[date][sid] = JSON.parse(JSON.stringify(value));
    if (!Object.keys(d.cells[date]).length) delete d.cells[date];
    if (meta) {
      if (!d.cellMeta) d.cellMeta = {};
      if (!d.cellMeta[date]) d.cellMeta[date] = {};
      if (Object.keys(meta).length) d.cellMeta[date][sid] = JSON.parse(JSON.stringify(meta));
      else delete d.cellMeta[date][sid];
      if (!Object.keys(d.cellMeta[date]).length) delete d.cellMeta[date];
    }
  });
  return d;
};

// The cell's notes and break once the plan is applied (for the preview).
export const metaAfter = (data, plan, date, sid) => {
  for (let i = plan.writes.length - 1; i >= 0; i--) {
    const w = plan.writes[i];
    if (w.date === date && w.sid === sid) return w.meta || metaOf(data, date, sid) || {};
  }
  return metaOf(data, date, sid) || {};
};

// What the cell will hold once the plan is applied (for the preview).
export const cellAfter = (data, plan, date, sid) => {
  for (let i = plan.writes.length - 1; i >= 0; i--) {
    const w = plan.writes[i];
    if (w.date === date && w.sid === sid) return w.value;
  }
  return rawCell(data, date, sid);
};
