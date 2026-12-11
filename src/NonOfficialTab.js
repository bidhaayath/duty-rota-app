/* ─────────────── Non-official days ───────────────
   Its own screen, because managers mark these far more often than
   anything else in Settings. Everything here is saved in the rota itself:

     weeklyNonOfficial  [5]          the same weekdays every week (Friday)
     nonOfficial        ["2026-12-12"] dates marked one by one
     nonOfficialNames   { "2026-12-12": "Hospital anniversary" }
     officialDates      ["2026-12-19"]   a weekly day made official once

   A name changes nothing about counting; it is shown on the rota, staff
   calendars and exports. Rotas saved before this screen have only
   fridayRule, which rotaCounts.js reads as every Friday.

   Every change goes through update(), so each one is a single save and a
   single Undo step, the same as tapping a day header on the rota.      */

import React, { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, CalendarDays, X, Plus, Copy, Printer } from "lucide-react";
import {
  isNonOff, isWeeklyNonOff, isOfficialException, weeklyNonOffOf, weeklyWords, setWeeklyNonOff, nonOffNameOf,
  isEmployedOn, leaveOn, cellEntries, codeByIdOf, DUTY_CATS,
} from "./rotaCounts";
import { SHIFT_COLOURS, SHIFT_NAMES } from "./statsModel";

const INK = "#0E3A47", SOFT = "#3A5F6B", TEAL = "#0D4F61";
const GOLD = "#FFD98A", GOLD_LINE = "#D9A93F", GOLD_INK = "#5C3B00", GOLD_SOFT = "#FFE3A3";
const H = "'Plus Jakarta Sans', Inter, sans-serif";
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MAX_RANGE = 62;
const MAX_NAME = 60;

const pad = (n) => String(n).padStart(2, "0");
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const isoOf = (dt) => iso(dt.getFullYear(), dt.getMonth(), dt.getDate());
const lenOf = (y, m) => new Date(y, m + 1, 0).getDate();
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return isoOf(d); };
const between = (a, b) => { const out = []; for (let d = a; d <= b && out.length < 400; d = addDays(d, 1)) out.push(d); return out; };
const short = (s) => { const d = parse(s); return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()].slice(0, 3)}`; };
const long = (s) => { const d = parse(s); return `${FULL[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`; };

/* Marked dates in one year, joined into runs: three days in a row with the
   same name ("Eid holiday") read as one line. Weekly days appear only when
   they have a name of their own. */
export const runsInYear = (data, year) => {
  const names = data.nonOfficialNames || {};
  const marked = new Set(data.nonOfficial || []);
  const days = [...new Set([...marked, ...Object.keys(names).filter((d) => names[d] && isNonOff(data, d))])]
    .filter((d) => d.startsWith(`${year}-`)).sort();
  const runs = [];
  days.forEach((d) => {
    const last = runs[runs.length - 1];
    if (last && addDays(last.end, 1) === d && (names[d] || "") === last.name) last.end = d;
    else runs.push({ start: d, end: d, name: names[d] || "" });
  });
  return runs;
};

/* Last year's marked dates, moved to the same date this year. 29 February
   becomes 28 February. Dates already non-official this year are left out. */
export const lastYearRows = (data, year) => {
  const names = data.nonOfficialNames || {};
  return (data.nonOfficial || []).filter((d) => d.startsWith(`${year - 1}-`)).sort().map((from) => {
    const [, m, d] = from.split("-").map(Number);
    const to = iso(year, m - 1, Math.min(d, lenOf(year, m - 1)));
    return { from, to, name: names[from] || "" };
  }).filter((r) => !isNonOff(data, r.to));
};

/* Duties on the month's non-official days, per person, by shift. A day
   counts once (the first duty decides its shift), as non-official day
   payment does, so each total matches the rota's NOD column. */
/* The duty (morning, night …) that counts for one person on one date, or
   null for off, leave, or a day outside their employment. */
const dutyOn = (data, codeById, s, date) => {
  if (!isEmployedOn(s, date) || leaveOn(s, date)) return null;
  return cellEntries(data, date, s.id).map((e) => codeById(e.code)).find((c) => c && DUTY_CATS.includes(c.counts)) || null;
};

/* Who works on these dates, whether or not they are non-official: for the
   day box ("On duty: 6 staff") and the warning on past dates. */
export const onDutyFor = (data, dates) => {
  const codeById = codeByIdOf(data);
  const people = [];
  let duties = 0;
  (data.staff || []).forEach((s) => {
    const n = dates.filter((d) => dutyOn(data, codeById, s, d)).length;
    if (n) { people.push(s.name); duties += n; }
  });
  return { people, duties };
};

/* Names used before, most used first, so "Eid holiday" is spelled the same
   every year. */
export const nameSuggestions = (data, max = 6) => {
  const count = {};
  Object.values(data.nonOfficialNames || {}).forEach((n) => { if (n) count[n] = (count[n] || 0) + 1; });
  return Object.keys(count).sort((a, b) => count[b] - count[a] || a.localeCompare(b)).slice(0, max);
};

/* The year's list as plain text, ready to paste into WhatsApp. */
export const yearListText = (data, year) => {
  const weekly = weeklyNonOffOf(data);
  const lines = [`Non-official days ${year}${data.title ? ` · ${data.title}` : ""}`];
  if (weekly.length) lines.push(`Every ${weeklyWords(weekly)}`);
  runsInYear(data, year).forEach((r) => {
    const n = between(r.start, r.end).length;
    lines.push(`• ${n > 1 ? `${short(r.start)} – ${short(r.end)} (${n} days)` : short(r.start)}${r.name ? ` · ${r.name}` : ""}`);
  });
  const once = (data.officialDates || []).filter((d) => d.startsWith(`${year}-`) && isOfficialException(data, d)).sort();
  if (once.length) lines.push(`Official as usual: ${once.map(short).join(", ")}`);
  return lines.join("\n");
};

export const nonOffDutiesFor = (data, dates) => {
  const codeById = codeByIdOf(data);
  const offDates = dates.filter((d) => isNonOff(data, d));
  return (data.staff || []).filter((s) => dates.some((d) => isEmployedOn(s, d))).map((s) => {
    const by = {};
    let total = 0;
    offDates.forEach((date) => {
      const duty = dutyOn(data, codeById, s, date);
      if (!duty) return;
      by[duty.counts] = (by[duty.counts] || 0) + 1;
      total += 1;
    });
    return { id: s.id, name: s.name, by, total };
  }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
};

const CSS = `
  .nod-cols { display: flex; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
  .nod-main { flex: 1 1 560px; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
  .nod-side { flex: 1 1 320px; max-width: 380px; display: flex; flex-direction: column; gap: 14px; }
  .nod-cell { height: 84px; }
  .nod-cell:focus-visible, .nod-chip:focus-visible, .nod-btn:focus-visible { outline: 3px solid #1F7F9F; outline-offset: 2px; }
  .nod-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
  @media (max-width: 960px) {
    /* Stacked: the day's details come straight after the calendar, then the
       list of holidays, then the year and the chart. */
    .nod-cols { flex-direction: column; align-items: stretch; }
    .nod-main, .nod-side { display: contents; }
    .nod-o1 { order: 1; } .nod-o2 { order: 2; } .nod-o3 { order: 3; } .nod-o4 { order: 4; } .nod-o5 { order: 5; }
  }
  @media (max-width: 640px) {
    .nod-cell { height: 58px; padding: 5px !important; }
    .nod-cellname { font-size: 9.5px !important; -webkit-line-clamp: 2; }
    .nod-cellkind { display: none; }
    .nod-list { grid-template-columns: minmax(0, 1fr); }
    .nod-why { white-space: normal !important; text-align: right; }
    .nod-week { width: 100%; flex-wrap: nowrap !important; gap: 4px !important; }
    .nod-chip { flex: 1 1 0; min-width: 0 !important; padding: 0 !important; font-size: 12px !important; }
    .nod-share { flex: 1 1 0; justify-content: center; padding: 0 10px !important; font-size: 12.5px !important; }
    .nod-grid { gap: 4px !important; }
  }
`;

const card = { boxSizing: "border-box", padding: "18px 20px", borderRadius: 24, background: "rgba(255,255,255,0.82)", border: "1px solid #FFFFFF", boxShadow: "0 10px 30px rgba(14,58,71,0.08)" };
const pill = (on) => ({
  minHeight: 36, padding: "0 14px", borderRadius: 999, border: "none", fontFamily: "inherit", fontWeight: 700, fontSize: 12.5,
  cursor: "pointer", background: on ? TEAL : "transparent", color: on ? "#FFFFFF" : "#24505C",
});
const bigBtn = (kind = "primary") => ({
  minHeight: 44, padding: "0 18px", borderRadius: 999, border: kind === "plain" ? "1px solid #D3E5EC" : "none",
  fontFamily: "inherit", fontWeight: 600, fontSize: 14, cursor: "pointer",
  background: kind === "danger" ? "#FBE1DD" : kind === "plain" ? "#FFFFFF" : TEAL,
  color: kind === "danger" ? "#8A2A1E" : kind === "plain" ? TEAL : "#FFFFFF",
});

export default function NonOfficialTab({ data, update, canEdit = true }) {
  const todayIso = isoOf(new Date());
  const weekStart = data.weekStartsOn || 0;
  const [view, setView] = useState(() => { const t = new Date(); return { y: t.getFullYear(), m: t.getMonth() }; });
  const [mode, setMode] = useState("one");          // "one" | "range"
  const [sel, setSel] = useState({ a: todayIso, b: todayIso, picking: false });
  const [draft, setDraft] = useState(nonOffNameOf(data, todayIso));
  const [flash, setFlash] = useState("");
  const [copyOpen, setCopyOpen] = useState(false);
  const [adding, setAdding] = useState(null);       // { from, to, name } while the add form is open
  const [shared, setShared] = useState("");

  const weekly = weeklyNonOffOf(data);
  const names = data.nonOfficialNames || {};
  const marked = useMemo(() => new Set(data.nonOfficial || []), [data.nonOfficial]);
  const special = (d) => marked.has(d);

  const lo = sel.a < sel.b ? sel.a : sel.b;
  const hi = sel.a < sel.b ? sel.b : sel.a;
  const range = between(lo, hi);
  const multi = range.length > 1;

  const pick = (a, b = a) => { setSel({ a, b, picking: false }); setDraft(nonOffNameOf(data, a)); setFlash(""); };
  const goTo = (d) => { const x = parse(d); setView({ y: x.getFullYear(), m: x.getMonth() }); };

  /* ── Changes ── */
  const toggleWeekly = (i) => {
    if (!canEdit) return;
    const next = weekly.includes(i) ? weekly.filter((x) => x !== i) : [...weekly, i];
    update((d) => setWeeklyNonOff(d, next));
  };
  const tap = (d) => {
    if (mode === "range") {
      if (!sel.picking) { setSel({ a: d, b: d, picking: true }); setDraft(""); setFlash(""); return; }
      const a = sel.a;
      const end = d < a ? a : d, start = d < a ? d : a;
      const capped = between(start, end).length > MAX_RANGE ? addDays(start, MAX_RANGE - 1) : end;
      setSel({ a: start, b: capped, picking: false });
      setDraft(nonOffNameOf(data, start));
      setFlash(capped !== end ? `Up to ${MAX_RANGE} days at a time, so this stops on ${short(capped)}.` : "");
      return;
    }
    /* A tap only chooses the date. Nothing changes until a button in the
       day's box is pressed, so a second tap (easy on a phone) can't undo a
       day while its name is being typed. */
    setSel({ a: d, b: d, picking: false });
    setDraft(nonOffNameOf(data, d));
    setFlash("");
  };
  /* Make dates non-official, with a name or none. A weekly day already
     counts; marking it again would leave a stray date behind if the weekly
     days change later, so it only loses any "official this once" mark. */
  const markDays = (dates, name) => update((x) => {
    const list = new Set(x.nonOfficial || []);
    const off = new Set(x.officialDates || []);
    const nm = { ...(x.nonOfficialNames || {}) };
    dates.forEach((d) => {
      if (isWeeklyNonOff(x, d)) off.delete(d); else list.add(d);
      if (name) nm[d] = name; else delete nm[d];
    });
    x.nonOfficial = [...list].sort();
    x.officialDates = [...off].sort();
    x.nonOfficialNames = nm;
    return x;
  });
  const save = () => {
    markDays(range, draft.trim().slice(0, MAX_NAME));
    setFlash(multi ? `${range.length} days saved. Staff will see them on their calendar.` : "Saved. Staff will see it on their calendar.");
  };
  const anyOn = range.some((d) => isNonOff(data, d));
  const remove = (justName) => {
    update((x) => {
      const list = new Set(x.nonOfficial || []);
      const off = new Set(x.officialDates || []);
      const nm = { ...(x.nonOfficialNames || {}) };
      range.forEach((d) => {
        delete nm[d];
        if (justName) return;
        list.delete(d);
        if (isWeeklyNonOff(x, d)) off.add(d); // official just this once
      });
      x.nonOfficial = [...list].sort();
      x.officialDates = [...off].sort();
      x.nonOfficialNames = nm;
      return x;
    });
    setDraft("");
    setFlash(justName ? "Name removed." : multi ? "Those days are official now." : allWeekly
      ? `${long(lo)} is official this time. Every other ${FULL[parse(lo).getDay()]} still counts.` : "That day is official now.");
  };

  /* ── This month ── */
  const { y, m } = view;
  const L = lenOf(y, m);
  const monthDates = Array.from({ length: L }, (_, i) => iso(y, m, i + 1));
  const lead = (new Date(y, m, 1).getDay() - weekStart + 7) % 7;
  const order = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);
  const monthCount = monthDates.filter((d) => isNonOff(data, d)).length;
  const prevMonth = () => setView(({ y: yy, m: mm }) => (mm === 0 ? { y: yy - 1, m: 11 } : { y: yy, m: mm - 1 }));
  const nextMonth = () => setView(({ y: yy, m: mm }) => (mm === 11 ? { y: yy + 1, m: 0 } : { y: yy, m: mm + 1 }));

  const selOn = range.every((d) => isNonOff(data, d));
  const allWeekly = range.every((d) => isWeeklyNonOff(data, d));
  const named = range.some((d) => names[d]);
  const once = !multi && isOfficialException(data, lo);
  const work = useMemo(() => onDutyFor(data, range), [data, lo, hi]); // eslint-disable-line react-hooks/exhaustive-deps
  const past = range.filter((d) => d < todayIso);
  const pastWork = useMemo(() => onDutyFor(data, past), [data, lo, hi, todayIso]); // eslint-disable-line react-hooks/exhaustive-deps
  const suggestions = nameSuggestions(data).filter((n) => n !== draft.trim());
  const edTag = sel.picking ? "Now tap the last day"
    : multi ? `${range.length} days in a row`
    : once ? `Official this time · every other ${FULL[parse(lo).getDay()]} counts`
    : selOn ? (allWeekly ? `Non-official · every ${FULL[parse(lo).getDay()]}` : "Non-official day") : "Official day";
  const edDate = sel.picking ? `From ${short(sel.a)}` : multi ? `${short(lo)} – ${short(hi)}` : long(lo);
  const hint = !canEdit ? "You can look, but only someone who can edit this rota can change these days."
    : mode === "range"
      ? (sel.picking ? "Step 2 of 2: now tap the last day. Every day in between is included."
        : "Step 1 of 2: tap the first day. Then tap the last day, and name them all at once, such as a 3-day Eid holiday.")
      : "Tap a date to choose it, then use the day's box to make it non-official (gold), give it a name, or make it official again.";

  /* ── The year ── */
  const minis = MON.map((name, mm) => {
    const n = lenOf(y, mm);
    const first = (new Date(y, mm, 1).getDay() - weekStart + 7) % 7;
    const days = [];
    let c = 0;
    for (let i = 0; i < first; i++) days.push(null);
    for (let d = 1; d <= n; d++) {
      const ds = iso(y, mm, d);
      const s = special(ds) || (names[ds] && isNonOff(data, ds)), w = isNonOff(data, ds) && isWeeklyNonOff(data, ds);
      if (s || w) c += 1;
      days.push(s ? "s" : w ? "w" : "");
    }
    return { name, mm, days, c };
  });
  const yearCount = minis.reduce((a, x) => a + x.c, 0);
  const runs = runsInYear(data, y);
  const onceDays = (data.officialDates || []).filter((d) => d.startsWith(`${y}-`) && isOfficialException(data, d)).sort();
  const addOk = adding && adding.from && (!adding.to || adding.to >= adding.from);
  const addDates = () => {
    if (!addOk) return;
    const end = adding.to || adding.from;
    const all = between(adding.from, end);
    const dates = all.slice(0, MAX_RANGE);
    markDays(dates, adding.name.trim().slice(0, MAX_NAME));
    goTo(adding.from);
    setSel({ a: dates[0], b: dates[dates.length - 1], picking: false });
    setDraft(adding.name.trim());
    setFlash(all.length > MAX_RANGE ? `Up to ${MAX_RANGE} days at a time, so this stopped on ${short(dates[dates.length - 1])}.`
      : `${dates.length === 1 ? long(dates[0]) + " is" : dates.length + " days are"} now non-official.`);
    setAdding(null);
  };
  const runDays = runs.reduce((a, r) => a + between(r.start, r.end).length, 0);
  const chart = useMemo(() => nonOffDutiesFor(data, monthDates), [data, y, m]); // eslint-disable-line react-hooks/exhaustive-deps
  const maxT = Math.max(1, ...chart.map((r) => r.total));
  const cats = DUTY_CATS.filter((k) => chart.some((r) => r.by[k]));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, color: INK }}>
      <style>{CSS}</style>

      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 12 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <h2 style={{ margin: 0, fontFamily: H, fontWeight: 800, fontSize: 24 }}>Non-official days</h2>
          <p style={{ margin: 0, fontSize: 13.5, color: "#24505C" }}>Duty on these days counts for payment. They show in gold on the rota, staff calendars, Reports and exports.</p>
        </div>
        {canEdit && (
          <button type="button" className="nod-btn" onClick={() => setCopyOpen(true)} style={{ ...bigBtn("plain"), display: "inline-flex", alignItems: "center", gap: 8 }}>
            <CalendarDays size={16} /> Bring last year's days forward
          </button>
        )}
      </header>

      <section aria-labelledby="nod-wk" style={{ ...card, padding: "14px 18px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px 16px" }}>
        <h3 id="nod-wk" style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>Every week, these days are non-official:</h3>
        <div className="nod-week" style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
          {order.map((i) => {
            const on = weekly.includes(i);
            return (
              <button key={i} type="button" className="nod-chip" aria-pressed={on} disabled={!canEdit} onClick={() => toggleWeekly(i)}
                aria-label={`${FULL[i]}: ${on ? "non-official every week" : "not non-official"}`}
                style={{ minWidth: 48, minHeight: 40, padding: "0 10px", borderRadius: 999, fontFamily: "inherit", fontWeight: 700, fontSize: 13,
                  cursor: canEdit ? "pointer" : "default",
                  background: on ? GOLD_SOFT : "#FFFFFF", color: on ? GOLD_INK : SOFT, border: `1px solid ${on ? "#E6C27A" : "#D3E5EC"}` }}>
                {DOW[i]}
              </button>
            );
          })}
        </div>
        <span style={{ fontSize: 12.5, color: SOFT, flex: "1 1 220px" }}>
          {weekly.length ? `Every ${weeklyWords(weekly)} is non-official all year. No need to mark them one by one.` : "None chosen. Only the dates you mark on the calendar are non-official."}
        </span>
      </section>

      <div className="nod-cols">
        <div className="nod-main">
          <section aria-labelledby="nod-cal" className="nod-o1" style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button type="button" className="nod-btn" aria-label="Previous month" onClick={prevMonth} style={roundBtn}><ChevronLeft size={18} /></button>
                <h3 id="nod-cal" aria-live="polite" style={{ margin: 0, minWidth: 160, textAlign: "center", fontFamily: H, fontSize: 19, fontWeight: 800 }}>{MON[m]} {y}</h3>
                <button type="button" className="nod-btn" aria-label="Next month" onClick={nextMonth} style={roundBtn}><ChevronRight size={18} /></button>
              </div>
              {canEdit && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span id="nod-mode" style={{ fontSize: 12.5, fontWeight: 700, color: "#24505C" }}>Add non-official days:</span>
                  <div role="radiogroup" aria-labelledby="nod-mode" style={{ display: "flex", padding: 4, borderRadius: 999, background: "#EAF3F7", gap: 2 }}>
                    <button type="button" role="radio" aria-checked={mode === "one"} className="nod-btn" style={pill(mode === "one")}
                      onClick={() => { setMode("one"); setSel((s) => ({ ...s, b: s.a, picking: false })); setFlash(""); }}>One day</button>
                    <button type="button" role="radio" aria-checked={mode === "range"} className="nod-btn" style={pill(mode === "range")}
                      onClick={() => { setMode("range"); setSel((s) => ({ ...s, picking: false })); setFlash(""); }}>Several days (from – to)</button>
                  </div>
                </div>
              )}
            </div>
            <p style={{ margin: 0, padding: "8px 12px", borderRadius: 12, background: "#EAF3F7", fontSize: 12.5, color: "#24505C" }}>{hint}</p>
            <div style={{ display: "flex", gap: 14, fontSize: 12, color: SOFT, alignItems: "center", flexWrap: "wrap" }}>
              <Key bg="repeating-linear-gradient(135deg,#FFF3D6 0 4px,#FFE7AE 4px 8px)" line="#EBCF8E">Same day every week</Key>
              <Key bg={GOLD} line={GOLD_LINE}>Holiday or special day</Key>
              {weekly.length > 0 && <Key bg="#FFFFFF" line="#D9A93F" dashed>Made official once</Key>}
              <Key bg="#FFFFFF" line="#2A9FBF" thick>Today</Key>
              <span style={{ marginLeft: "auto", fontWeight: 700, color: GOLD_INK }}>{monthCount} non-official {monthCount === 1 ? "day" : "days"} this month</span>
            </div>
            <div className="nod-grid" role="grid" aria-label={`${MON[m]} ${y}`} style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 6 }}>
              {order.map((i) => (
                <div key={i} role="columnheader" style={{ padding: "0 6px", fontSize: 11, fontWeight: 800, letterSpacing: ".06em", textTransform: "uppercase", color: weekly.includes(i) ? "#8A5A00" : SOFT }}>{DOW[i]}</div>
              ))}
              {Array.from({ length: lead }, (_, i) => <span key={`e${i}`} aria-hidden="true" />)}
              {monthDates.map((d) => {
                const s = special(d), on = isNonOff(data, d), w = on && isWeeklyNonOff(data, d);
                const ex = !s && isOfficialException(data, d);
                const nm = on ? (names[d] || "") : "";
                const isToday = d === todayIso;
                const chosen = sel.picking ? d === sel.a : (d >= lo && d <= hi);
                const bg = s ? { background: GOLD, border: `1px solid ${GOLD_LINE}`, color: "#3D2A00" }
                  : w ? { background: "repeating-linear-gradient(135deg,#FFF3D6 0 6px,#FFE7AE 6px 12px)", border: "1px solid #EBCF8E", color: GOLD_INK }
                  : ex ? { background: "#FFFFFF", border: "1.5px dashed #D9A93F", color: INK }
                  : { background: "rgba(255,255,255,0.9)", border: "1px solid #E1EDF2", color: INK };
                return (
                  <button key={d} type="button" className="nod-cell" aria-pressed={on}
                    aria-label={`${long(d)}, ${on ? "non-official" : ex ? "official this time" : "official"}${nm ? ", " + nm : ""}`}
                    onClick={() => tap(d)}
                    style={{ boxSizing: "border-box", padding: "7px 8px", borderRadius: 14, fontFamily: "inherit", display: "flex", flexDirection: "column",
                      alignItems: "flex-start", justifyContent: "space-between", minWidth: 0, textAlign: "left", cursor: "pointer", ...bg,
                      boxShadow: isToday ? "inset 0 0 0 2px #2A9FBF" : "none",
                      outline: chosen ? `3px solid ${TEAL}` : "none", outlineOffset: 2 }}>
                    <span style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
                      <span style={{ fontSize: 15, fontWeight: 800 }}>{parse(d).getDate()}</span>
                      {isToday && <span className="nod-cellkind" style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: ".04em", textTransform: "uppercase", color: "#1F7F9F" }}>Today</span>}
                    </span>
                    <span className="nod-cellname" style={{ fontSize: 11.5, lineHeight: 1.25, width: "100%", overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
                      fontWeight: nm ? 700 : 500, fontStyle: nm ? "normal" : "italic", opacity: nm ? 1 : 0.6 }}>
                      {nm || (ex ? "Official this time" : s && canEdit ? "Add a name" : "")}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section aria-labelledby="nod-all" className="nod-o3" style={{ ...card, background: "rgba(255,244,222,0.88)", display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <h3 id="nod-all" style={{ margin: 0, fontSize: 14.5, fontWeight: 800, color: GOLD_INK }}>All holidays and special days in {y}</h3>
              <span style={{ display: "flex", alignItems: "center", gap: 10, marginLeft: "auto" }}>
                <span style={{ fontSize: 12.5, color: GOLD_INK, fontWeight: 700 }}>{runDays} {runDays === 1 ? "day" : "days"}</span>
                {canEdit && !adding && (
                  <button type="button" className="nod-btn" onClick={() => setAdding({ from: "", to: "", name: "" })}
                    style={{ ...bigBtn(), minHeight: 40, fontSize: 13.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <Plus size={15} /> Add non-official day
                  </button>
                )}
              </span>
            </div>
            {adding && (
              <div role="group" aria-label="Add non-official days" style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 10, padding: 12, borderRadius: 16, background: "#FFFFFF" }}>
                <label style={fieldLabel}>From
                  <input type="date" value={adding.from} onChange={(e) => setAdding({ ...adding, from: e.target.value })} style={fieldInput} />
                </label>
                <label style={fieldLabel}>To (optional)
                  <input type="date" value={adding.to} min={adding.from || undefined} onChange={(e) => setAdding({ ...adding, to: e.target.value })} style={fieldInput} />
                </label>
                <label style={{ ...fieldLabel, flex: "1 1 180px" }}>Name (optional)
                  <input type="text" value={adding.name} maxLength={MAX_NAME} placeholder="e.g. Eid holiday"
                    onChange={(e) => setAdding({ ...adding, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") addDates(); }}
                    style={{ ...fieldInput, width: "100%" }} />
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="nod-btn" disabled={!addOk} onClick={addDates} style={{ ...bigBtn(), opacity: addOk ? 1 : 0.5 }}>Add</button>
                  <button type="button" className="nod-btn" onClick={() => setAdding(null)} style={bigBtn("plain")}>Cancel</button>
                </div>
                {adding.to && adding.from && adding.to < adding.from && <span role="alert" style={{ flexBasis: "100%", fontSize: 12.5, color: "#8A2A1E" }}>The last day is before the first day.</span>}
              </div>
            )}
            <span style={{ fontSize: 12.5, color: "#5C4A2A" }}>
              {weekly.length ? `Plus every ${weeklyWords(weekly)}, shown striped on the calendar.` : "No weekly days chosen."}
            </span>
            {(runs.length > 0 || weekly.length > 0) && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <button type="button" className="nod-btn nod-share" onClick={() => copyList(data, y, setShared)} style={{ ...bigBtn("plain"), minHeight: 38, fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Copy size={14} /> Copy for WhatsApp
                </button>
                <button type="button" className="nod-btn nod-share" onClick={() => printList(data, y)} style={{ ...bigBtn("plain"), minHeight: 38, fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Printer size={14} /> Print or PDF
                </button>
                {shared && <span role="status" style={{ fontSize: 12.5, color: "#14532D", fontWeight: 600 }}>{shared}</span>}
              </div>
            )}
            {runs.length === 0 ? (
              <span style={{ fontSize: 13, color: "#5C4A2A" }}>No holidays or special days marked in {y} yet.</span>
            ) : (
              <div className="nod-list">
                {runs.map((r) => {
                  const n = between(r.start, r.end).length;
                  const active = r.start <= hi && lo <= r.end && !sel.picking;
                  return (
                    <button key={r.start} type="button" className="nod-btn" onClick={() => { goTo(r.start); pick(r.start, r.end); }}
                      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, minHeight: 42, padding: "6px 12px",
                        borderRadius: 12, fontFamily: "inherit", textAlign: "left", border: "none", cursor: "pointer", color: "#3D2A00",
                        background: active ? "#FFFFFF" : "rgba(255,255,255,0.8)", boxShadow: active ? `inset 0 0 0 2px ${TEAL}` : "none" }}>
                      <span style={{ fontSize: 13, fontWeight: 700, whiteSpace: "nowrap" }}>{n > 1 ? `${short(r.start)} – ${short(r.end)}` : short(r.start)}</span>
                      <span className="nod-why" style={{ fontSize: 12.5, color: "#5C4A2A", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontWeight: r.name ? 600 : 400, fontStyle: r.name ? "normal" : "italic" }}>
                        {(r.name || "No name yet") + (n > 1 ? ` · ${n} days` : "")}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {onceDays.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, fontSize: 12.5, color: "#5C4A2A" }}>
                <span style={{ fontWeight: 700 }}>Made official once:</span>
                {onceDays.map((d) => (
                  <button key={d} type="button" className="nod-btn" onClick={() => { goTo(d); pick(d); }}
                    style={{ minHeight: 32, padding: "0 10px", borderRadius: 999, border: "1.5px dashed #D9A93F", background: "#FFFFFF", fontFamily: "inherit", fontSize: 12.5, fontWeight: 600, color: "#3D2A00", cursor: "pointer" }}>
                    {short(d)}
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="nod-side">
          <section aria-label="Selected day" className="nod-o2" style={{ ...card, display: "flex", flexDirection: "column", gap: 10, boxShadow: "0 14px 34px rgba(14,58,71,0.12)",
            ...(selOn || multi ? { background: "linear-gradient(160deg,rgba(255,244,222,0.97),rgba(255,255,255,0.92))", border: "1px solid #E6C27A" } : null) }}>
            <span style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: ".06em", textTransform: "uppercase", color: selOn || multi ? "#8A5A00" : SOFT }}>{edTag}</span>
            <h3 style={{ margin: 0, fontFamily: H, fontSize: 18, fontWeight: 800 }}>{edDate}</h3>
            {!sel.picking && canEdit && (
              <>
                <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5, fontWeight: 600, color: "#24505C" }}>
                  Name (optional)
                  <input type="text" value={draft} maxLength={MAX_NAME} onChange={(e) => { setDraft(e.target.value); setFlash(""); }}
                    onKeyDown={(e) => { if (e.key === "Enter") save(); }}
                    placeholder="e.g. Eid holiday, National Day"
                    style={{ height: 44, boxSizing: "border-box", padding: "0 12px", borderRadius: 12, border: "1px solid #C9DDE5", background: "#FFFFFF", color: INK, fontFamily: "inherit", fontSize: 14 }} />
                </label>
                {suggestions.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                    <span style={{ fontSize: 12, color: SOFT }}>Used before:</span>
                    {suggestions.map((n) => (
                      <button key={n} type="button" className="nod-btn" onClick={() => { setDraft(n); setFlash(""); }}
                        style={{ minHeight: 32, padding: "0 12px", borderRadius: 999, border: "1px solid #E6C27A", background: "#FFF8E8", color: GOLD_INK, fontFamily: "inherit", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>
                        {n}
                      </button>
                    ))}
                  </div>
                )}
                {past.length > 0 && (
                  <p role="note" style={{ margin: 0, padding: "8px 12px", borderRadius: 12, background: "#FDEBD2", color: "#7A3E00", fontSize: 12.5, lineHeight: 1.4 }}>
                    <strong>{past.length === range.length ? (multi ? "These days have passed." : "This day has passed.") : `${past.length} of these days ${past.length === 1 ? "has" : "have"} passed.`}</strong>{" "}
                    {pastWork.people.length
                      ? `${pastWork.people.length} staff worked ${past.length === 1 ? "it" : "them"}. Changing ${past.length === 1 ? "it" : "them"} changes their non-official day counts, which may already have been used for payment.`
                      : "No one had a duty then, so no payment counts change."}
                  </p>
                )}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <button type="button" className="nod-btn" onClick={save} style={bigBtn()}>
                    {selOn ? "Save" : once ? "Make non-official again" : multi ? `Make ${range.length} days non-official` : "Make non-official"}
                  </button>
                  {anyOn && (
                    <button type="button" className="nod-btn" onClick={() => remove(false)} style={bigBtn("danger")}>
                      {multi ? "Make them official" : allWeekly ? "Make just this one official" : "Make official again"}
                    </button>
                  )}
                  {named && anyOn && (
                    <button type="button" className="nod-btn" onClick={() => remove(true)} style={bigBtn("plain")}>Remove name</button>
                  )}
                </div>
                <p style={{ margin: 0, fontSize: 12, color: SOFT }}>The name shows on the rota under the date, on staff calendars and in exports.</p>
              </>
            )}
            {!canEdit && named && <span style={{ fontSize: 13.5, fontWeight: 700, color: GOLD_INK }}>{names[lo]}</span>}
            {!sel.picking && (
              <div style={{ fontSize: 12.5, color: "#24505C", lineHeight: 1.4 }}>
                <strong>{work.people.length ? `On duty: ${work.people.length} staff` : "No one on duty"}</strong>
                {multi && work.duties > 0 && ` · ${work.duties} ${work.duties === 1 ? "duty" : "duties"} across these days`}
                {work.people.length > 0 && <div style={{ color: SOFT, marginTop: 2 }}>{work.people.slice(0, 8).join(", ")}{work.people.length > 8 ? ` and ${work.people.length - 8} more` : ""}</div>}
              </div>
            )}
            {flash && <p role="status" style={{ margin: 0, padding: "8px 12px", borderRadius: 12, background: "#DDF1E3", color: "#14532D", fontSize: 12.5, fontWeight: 600 }}>{flash}</p>}
          </section>

          <section aria-labelledby="nod-yr" className="nod-o4" style={{ ...card, padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
              <h3 id="nod-yr" style={{ margin: 0, fontSize: 14, fontWeight: 800 }}>{y} at a glance</h3>
              <span style={{ fontSize: 12, color: GOLD_INK, fontWeight: 700 }}>{yearCount} days this year</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
              {minis.map((x) => (
                <button key={x.mm} type="button" className="nod-btn" onClick={() => setView({ y, m: x.mm })}
                  aria-label={`${x.name}: ${x.c} non-official days`} aria-current={x.mm === m ? "true" : undefined}
                  style={{ display: "flex", flexDirection: "column", gap: 5, alignItems: "flex-start", padding: 7, borderRadius: 12, fontFamily: "inherit", color: INK, cursor: "pointer",
                    background: x.mm === m ? "#FFFFFF" : "rgba(255,255,255,0.6)", border: `2px solid ${x.mm === m ? TEAL : "transparent"}` }}>
                  <span style={{ display: "flex", justifyContent: "space-between", width: "100%", fontSize: 11, fontWeight: 800 }}>
                    <span>{x.name.slice(0, 3)}</span><span style={{ color: "#8A5A00" }}>{x.c}</span>
                  </span>
                  <span aria-hidden="true" style={{ display: "grid", gridTemplateColumns: "repeat(7, 7px)", gap: 2 }}>
                    {x.days.map((k, i) => (
                      <span key={i} style={{ width: 7, height: 7, borderRadius: 2,
                        background: k === null ? "transparent" : k === "s" ? "#E0A21F" : k === "w" ? GOLD_SOFT : "#E1EDF2" }} />
                    ))}
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section aria-labelledby="nod-ch" className="nod-o5" style={{ ...card, padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <h3 id="nod-ch" style={{ margin: 0, fontSize: 14, fontWeight: 800 }}>
                Non-official duties <span style={{ color: "#8A5A00", fontWeight: 700 }}>(paid days)</span>
              </h3>
              <span style={{ fontSize: 12, color: SOFT }}>Who worked the {monthCount} non-official {monthCount === 1 ? "day" : "days"} in {MON[m]}</span>
            </div>
            {cats.length > 0 && (
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 11.5, color: SOFT }}>
                {cats.map((k) => (
                  <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 3, background: SHIFT_COLOURS[k] }} />{SHIFT_NAMES[k]}
                  </span>
                ))}
              </div>
            )}
            {chart.length === 0 ? (
              <span style={{ fontSize: 13, color: SOFT }}>No staff on this rota in {MON[m]}.</span>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                {chart.map((r) => (
                  <div key={r.id} role="img"
                    aria-label={`${r.name}: ${r.total} non-official ${r.total === 1 ? "duty" : "duties"}${r.total ? ", " + DUTY_CATS.filter((k) => r.by[k]).map((k) => `${r.by[k]} ${SHIFT_NAMES[k].toLowerCase()}`).join(", ") : ""}`}
                    style={{ display: "grid", gridTemplateColumns: "minmax(0, 96px) 1fr 26px", alignItems: "center", gap: 8 }}>
                    <span title={r.name} style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.name}</span>
                    <span style={{ display: "flex", gap: 3, height: 14 }}
                      title={r.total ? DUTY_CATS.filter((k) => r.by[k]).map((k) => `${SHIFT_NAMES[k]}: ${r.by[k]}`).join(" · ") : "No duty on a non-official day"}>
                      {DUTY_CATS.filter((k) => r.by[k]).map((k) => (
                        <span key={k} title={`${r.name} · ${SHIFT_NAMES[k]}: ${r.by[k]}`}
                          style={{ flex: "none", width: `calc(${(r.by[k] / maxT) * 100}% - 3px)`, minWidth: 6, borderRadius: 4, background: SHIFT_COLOURS[k] }} />
                      ))}
                    </span>
                    <span style={{ fontSize: 13, fontWeight: 800, textAlign: "right", color: GOLD_INK }}>{r.total}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {copyOpen && <CopyYearDialog data={data} year={y} update={update} onClose={(msg) => { setCopyOpen(false); if (msg) setFlash(msg); }} />}
    </div>
  );
}

/* Sharing the year's list. Copying puts plain text on the clipboard for
   WhatsApp; printing opens a one-page list the browser can save as PDF. */
const copyList = async (data, year, say) => {
  const text = yearListText(data, year);
  try { await navigator.clipboard.writeText(text); say("Copied. Paste it into WhatsApp."); }
  catch (e) { window.prompt("Copy this list:", text); }
  setTimeout(() => say(""), 4000);
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const printList = (data, year) => {
  const [title, ...rest] = yearListText(data, year).split("\n");
  const w = window.open("", "_blank");
  if (!w) return;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>body{font-family:Inter,system-ui,sans-serif;color:#0E3A47;margin:40px;max-width:640px}
    h1{font-size:22px;margin:0 0 6px}p{margin:6px 0;font-size:15px;line-height:1.5}.foot{margin-top:24px;font-size:12px;color:#3A5F6B}</style>
    </head><body><h1>${esc(title)}</h1>${rest.map((l) => `<p>${esc(l)}</p>`).join("")}
    <p class="foot">Duty on these days counts for non-official day payment. Made with Easy Duty Rota.</p></body></html>`);
  w.document.close();
  w.focus();
  w.print();
};

const fieldLabel = { display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, fontWeight: 600, color: "#24505C" };
const fieldInput = { height: 42, boxSizing: "border-box", padding: "0 10px", borderRadius: 10, border: "1px solid #C9DDE5", background: "#FFFFFF", color: INK, fontFamily: "inherit", fontSize: 14 };
/* The menu icon: a calendar with a beach umbrella in its corner, drawn in
   the same line style as the other menu icons (lucide), so it takes the
   same size, colour and strokeWidth. */
export const HolidayIcon = ({ size = 24, color = "currentColor", strokeWidth = 2, ...rest }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
    <path d="M10 20H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3" />
    <path d="M7 2v4" /><path d="M15 2v4" /><path d="M3 10h7" />
    <g transform="rotate(-28 17 15)">
      <path d="M12.5 14.5a4.5 4.5 0 0 1 9 0q-1.5-1.2-3 0q-1.5-1.2-3 0q-1.5-1.2-3 0Z" />
      <path d="M17 14.5v7" />
    </g>
    <path d="M13 22h9" />
  </svg>
);

const roundBtn = { width: 40, height: 40, borderRadius: "50%", border: "1px solid #D3E5EC", background: "#FFFFFF", color: TEAL, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0 };

function Key({ bg, line, thick, dashed, children }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span style={{ width: 16, height: 16, boxSizing: "border-box", borderRadius: 5, background: bg, border: `${thick || dashed ? 2 : 1}px ${dashed ? "dashed" : "solid"} ${line}` }} />{children}
    </span>
  );
}

/* ── Bring last year's days forward ──
   Lists last year's marked dates on the same date this year. Holidays that
   move each year (Eid) can have their date changed; untick any to skip.
   Nothing is added until "Add". Weekly days carry on by themselves. */
function CopyYearDialog({ data, year, update, onClose }) {
  const [rows, setRows] = useState(() => lastYearRows(data, year).map((r) => ({ ...r, on: true })));
  const chosen = rows.filter((r) => r.on && r.to && r.to.startsWith(`${year}-`));
  const add = () => {
    update((x) => {
      const list = new Set(x.nonOfficial || []);
      const nm = { ...(x.nonOfficialNames || {}) };
      chosen.forEach((r) => {
        if (!isWeeklyNonOff(x, r.to)) list.add(r.to);
        if (r.name) nm[r.to] = r.name;
      });
      x.nonOfficial = [...list].sort();
      x.nonOfficialNames = nm;
      return x;
    });
    onClose(`${chosen.length} ${chosen.length === 1 ? "day" : "days"} added to ${year}.`);
  };
  const set = (i, patch) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="nod-copy-h" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      style={{ position: "fixed", inset: 0, zIndex: 950, background: "rgba(14,58,71,0.35)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ width: "min(560px, 100%)", maxHeight: "88vh", overflowY: "auto", boxSizing: "border-box", padding: 22, borderRadius: 24, background: "#F7FBFD", boxShadow: "0 24px 60px rgba(14,58,71,0.3)", display: "flex", flexDirection: "column", gap: 12, color: INK }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
          <div>
            <h3 id="nod-copy-h" style={{ margin: 0, fontFamily: H, fontSize: 19, fontWeight: 800 }}>Bring last year's days into {year}</h3>
            <p style={{ margin: "4px 0 0", fontSize: 13, color: SOFT }}>
              Each day from {year - 1} moves to the same date in {year}. Change the date of a holiday that moves each year, or untick it. Weekly days carry on by themselves.
            </p>
          </div>
          <button type="button" className="nod-btn" aria-label="Close" onClick={() => onClose()} style={{ ...roundBtn, width: 36, height: 36, flex: "none" }}><X size={16} /></button>
        </div>
        {rows.length === 0 ? (
          <p style={{ margin: 0, padding: "12px 14px", borderRadius: 14, background: "#FFFFFF", fontSize: 13.5 }}>
            No days marked in {year - 1} that aren't already in {year}. You can mark this year's days on the calendar.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {rows.map((r, i) => (
              <div key={r.from} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "8px 12px", borderRadius: 14, background: r.on ? "#FFFFFF" : "rgba(255,255,255,0.5)" }}>
                <input type="checkbox" checked={r.on} onChange={(e) => set(i, { on: e.target.checked })} aria-label={`Bring ${short(r.from)} ${r.from.slice(0, 4)}${r.name ? ", " + r.name : ""}`} style={{ width: 18, height: 18, accentColor: TEAL }} />
                <span style={{ flex: "1 1 150px", minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 13.5, fontWeight: 700 }}>{r.name || "No name"}</span>
                  <span style={{ fontSize: 12, color: SOFT }}>was {short(r.from)} {r.from.slice(0, 4)}</span>
                </span>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: SOFT }}>
                  New date
                  <input type="date" value={r.to} min={`${year}-01-01`} max={`${year}-12-31`} disabled={!r.on}
                    onChange={(e) => set(i, { to: e.target.value })}
                    style={{ height: 38, padding: "0 8px", borderRadius: 10, border: "1px solid #C9DDE5", fontFamily: "inherit", fontSize: 13, color: INK }} />
                </label>
              </div>
            ))}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button type="button" className="nod-btn" onClick={() => onClose()} style={bigBtn("plain")}>Cancel</button>
          {rows.length > 0 && (
            <button type="button" className="nod-btn" disabled={!chosen.length} onClick={add} style={{ ...bigBtn(), opacity: chosen.length ? 1 : 0.5 }}>
              Add {chosen.length} {chosen.length === 1 ? "day" : "days"} to {year}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
