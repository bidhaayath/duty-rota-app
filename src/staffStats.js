/* ─────────────── A person's numbers while you build the rota ───────────────
   Small, pure helpers for the weekly rota: how many of each duty code a
   person has over a stretch of dates (shown in the code picker), and the
   date ranges behind "This month", "Last 3 months" and "This year".

   Counting follows rotaCounts.js and Staff Records:
     - A split day counts toward BOTH duties (M + N adds one M and one N).
     - Days the person was not employed, or was inside a leave period, are
       skipped, the same as the rota's own totals.
   Nothing here reads or writes the database; it only reads the rota data
   already on screen.                                                      */

import { cellEntries, isEmployedOn, leaveOn } from "./rotaCounts";

const pad = (n) => String(n).padStart(2, "0");
const ymd = (y, m, d) => {
  const dt = new Date(y, m, d);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
};
const parts = (s) => { const [y, m, d] = s.split("-").map(Number); return { y, m: m - 1, d }; };

/* Every date from `from` to `to`, inclusive, as "YYYY-MM-DD". */
export const datesIn = (from, to) => {
  const out = [];
  if (!from || !to || from > to) return out;
  const { y, m, d } = parts(from);
  for (let i = 0; ; i++) {
    const s = ymd(y, m, d + i);
    if (s > to) break;
    out.push(s);
  }
  return out;
};

/* First and last day of the month `offset` months away from `date`'s month. */
export const monthRange = (date, offset = 0) => {
  const { y, m } = parts(date);
  return { from: ymd(y, m + offset, 1), to: ymd(y, m + offset + 1, 0) };
};

/* The named stretches of time, all anchored on one date.
     month      the anchor's calendar month
     last3      the anchor's month and the two before it
     year       1 January to 31 December of the anchor's year
     lastAndThis the month before the anchor's month, and the anchor's month */
export const periodRange = (kind, date) => {
  const { y } = parts(date);
  if (kind === "year") return { from: `${y}-01-01`, to: `${y}-12-31` };
  if (kind === "last3") return { from: monthRange(date, -2).from, to: monthRange(date, 0).to };
  if (kind === "lastAndThis") return { from: monthRange(date, -1).from, to: monthRange(date, 0).to };
  return monthRange(date, 0);
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/* "Nov – Dec 2026", "Dec 2026", "Oct 2026 – Jan 2027", "2026". */
export const periodLabel = ({ from, to }) => {
  const a = parts(from), b = parts(to);
  if (a.m === 0 && a.d === 1 && b.m === 11 && b.d === 31 && a.y === b.y) return String(a.y);
  if (a.y === b.y && a.m === b.m) return `${MONTHS[a.m]} ${a.y}`;
  if (a.y === b.y) return `${MONTHS[a.m]} – ${MONTHS[b.m]} ${a.y}`;
  return `${MONTHS[a.m]} ${a.y} – ${MONTHS[b.m]} ${b.y}`;
};

/* The exact dates, short: "1–31 Dec 2026", "1 Nov – 31 Dec 2026",
   "28 Dec 2026 – 3 Jan 2027". */
export const rangeText = (from, to) => {
  const a = parts(from), b = parts(to);
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS[a.m]} ${a.y}`;
  if (a.y === b.y) return `${a.d} ${MONTHS[a.m]} – ${b.d} ${MONTHS[b.m]} ${a.y}`;
  return `${a.d} ${MONTHS[a.m]} ${a.y} – ${b.d} ${MONTHS[b.m]} ${b.y}`;
};

/* How many times each duty code appears for one person over `dates`,
   keyed by code id: { M: 9, N: 4, OFF: 6 }. Both duties of a split day count. */
export const codeCountsFor = (data, staff, dates) => {
  const out = {};
  if (!staff) return out;
  dates.forEach((date) => {
    if (!isEmployedOn(staff, date)) return;
    if (leaveOn(staff, date)) return;
    cellEntries(data, date, staff.id).forEach((e) => { out[e.code] = (out[e.code] || 0) + 1; });
  });
  return out;
};
