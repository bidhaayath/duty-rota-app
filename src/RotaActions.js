import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Zap, X, Check, Coffee, Copy, CalendarRange, UserRoundPlus, ArrowLeftRight, Repeat, ChevronLeft, AlertTriangle, Delete } from "lucide-react";
import {
  addDays, datesFrom, weekPairs, monthPairs, personPairs,
  planCopy, planSwap, planPattern, applyPlan, cellAfter, metaAfter, isLeaveCode, MAX_ACTION_DAYS,
} from "./rotaActionPlans";
import { entriesOf, isEmployedOn } from "./rotaCounts";

/* ────────────────────────────────────────────────────
   Rota → Actions: the menu, a small form for each action, then a preview.

   1. Menu       opened from the Rota toolbar (owners and managers only,
                 the same people who can Clear and Add staff)
   2. Form       what to copy, swap or repeat
   3. Preview    the changed days, week by week: new duties outlined,
                 kept ones dashed, skipped ones marked. Nothing is saved yet.
   4. Apply      ONE update() call that works the plan out again from the
                 rota as it is at that moment, so it is one save and one
                 Undo step, refused wherever every other edit is refused.

   The working-out lives in rotaActionPlans.js (tested there).
   ──────────────────────────────────────────────────── */

const C = {
  ink: "#0E3A47", soft: "#3A5F6B", line: "#D3E5EC", lagoon: "#0D4F61", ring: "#1F7F9F", mist: "#E4F2F8",
  amberBg: "#FFF6E0", amberLine: "#E6C27A", amberInk: "#7A4F00",
};
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad2 = (n) => String(n).padStart(2, "0");
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const shortDate = (s) => parse(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const niceDate = (s) => parse(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const rangeText = (a, b) => (a === b ? niceDate(a) : `${shortDate(a)} – ${niceDate(b)}`);
const monthLabel = (ym) => { const [y, m] = ym.split("-").map(Number); return `${MONTH_NAMES[m - 1]} ${y}`; };
const ymOf = (s) => s.slice(0, 7);
const nextYm = (ym, n = 1) => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`; };
const startOfWeek = (s, firstDay = 0) => addDays(s, -((((parse(s).getDay() - firstDay) % 7) + 7) % 7));
const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;
const luminance = (hex) => {
  const c = (hex || "#FFFFFF").replace("#", "");
  if (c.length < 6) return 1;
  return (0.299 * parseInt(c.slice(0, 2), 16) + 0.587 * parseInt(c.slice(2, 4), 16) + 0.114 * parseInt(c.slice(4, 6), 16)) / 255;
};
const textOn = (bg) => (luminance(bg) > 0.6 ? "#142B33" : "#FFFFFF");

const ACTIONS = [
  { id: "week", icon: Copy, title: "Copy a week to…", desc: "Next week, several weeks, or dates you choose" },
  { id: "month", icon: CalendarRange, title: "Copy a month", desc: "A month’s duties into another month, lined up by weekday" },
  { id: "person", icon: UserRoundPlus, title: "Copy one person’s duties", desc: "Give one person’s duties to another, for dates you pick" },
  { id: "swap", icon: ArrowLeftRight, title: "Swap two people", desc: "Swap all duties between two people, for dates you pick" },
  { id: "pattern", icon: Repeat, title: "Repeat a pattern", desc: "e.g. M M A A N N OFF OFF for one person, from a start date" },
];

const input = {
  fontFamily: "inherit", fontSize: 14, padding: "9px 11px", borderRadius: 9, border: `1px solid ${C.line}`,
  background: "#fff", color: C.ink, width: "100%", boxSizing: "border-box", minHeight: 40,
};
const btn = (primary, disabled) => ({
  fontFamily: "inherit", fontSize: 14, fontWeight: 600, borderRadius: 999, padding: "10px 18px", minHeight: 42,
  cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.5 : 1, display: "inline-flex", alignItems: "center", gap: 6,
  border: primary ? "none" : `1px solid ${C.line}`, background: primary ? C.lagoon : "#fff", color: primary ? "#fff" : C.lagoon,
});
const Field = ({ label, children, style }) => (
  <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5, fontWeight: 600, color: C.soft, flex: "1 1 150px", minWidth: 0, ...style }}>
    {label}{children}
  </label>
);
const Radio = ({ checked, onChange, children }) => (
  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, color: C.ink, cursor: "pointer", flexWrap: "wrap" }}>
    <input type="radio" checked={checked} onChange={onChange} /> {children}
  </label>
);
const Tick = ({ checked, onChange, children }) => (
  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, color: C.ink, cursor: "pointer" }}>
    <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} /> {children}
  </label>
);
const Section = ({ title, children }) => (
  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
    <div style={{ fontWeight: 700, fontSize: 13.5, color: C.ink }}>{title}</div>
    {children}
  </div>
);

/* Works out the plan for a form, from whichever rota it is given: the one
   on screen for the preview, the draft inside update() for the save. */
export const planFor = (data, f, canEdit) => {
  const opts = { mode: f.mode, posts: f.posts, breaks: f.posts, notes: f.notes, canEdit };
  const ids = f.who === "all" ? (data.staff || []).map((s) => s.id) : f.picked || [];
  if (f.kind === "week") {
    const to = f.to === "next" ? { count: 1 } : f.to === "count" ? { count: Math.max(1, Math.min(52, Number(f.count) || 1)) } : { from: f.from, until: f.until };
    return planCopy(data, weekPairs(f.weekStart, ids, to), opts);
  }
  if (f.kind === "month") return planCopy(data, monthPairs(f.fromYm, f.toYm, ids), opts);
  if (f.kind === "person") return planCopy(data, personPairs(f.from, f.toId, f.start, f.end), opts);
  if (f.kind === "swap") return planSwap(data, f.a, f.b, f.start, f.end, { canEdit });
  if (f.kind === "pattern") return planPattern(data, f.sid, f.pattern, f.start, f.until, { mode: f.mode, canEdit });
  return null;
};

// What's wrong with the form, or "".
const problem = (f) => {
  if (f.kind === "week") {
    if (!f.weekStart) return "Choose the week to copy.";
    if (f.to === "dates") {
      if (!f.from || !f.until || f.from > f.until) return "Choose a From date on or before the To date.";
      if (f.from >= f.weekStart && f.until <= addDays(f.weekStart, 6)) return "Those dates are inside the week you’re copying. Choose other dates.";
      if (datesFrom(f.from, f.until).length > MAX_ACTION_DAYS) return "That’s more than a year. Choose a shorter range.";
    }
  }
  if ((f.kind === "week" || f.kind === "month") && f.who !== "all" && !(f.picked || []).length) return "Tick at least one person.";
  if (f.kind === "month" && f.fromYm === f.toYm) return "Choose two different months.";
  if (["person", "swap"].includes(f.kind)) {
    const [x, y] = f.kind === "person" ? [f.from, f.toId] : [f.a, f.b];
    if (!x || !y) return "Choose both people.";
    if (x === y) return "Choose two different people.";
  }
  if (["person", "swap", "pattern"].includes(f.kind)) {
    const end = f.kind === "pattern" ? f.until : f.end;
    if (!f.start || !end || f.start > end) return "Choose a start date on or before the end date.";
    if (datesFrom(f.start, end).length > MAX_ACTION_DAYS) return "That’s more than a year. Choose a shorter range.";
  }
  if (f.kind === "pattern" && !(f.pattern || []).some(Boolean)) return "Add at least one code to the pattern.";
  return "";
};

const titleOf = (f, data) => {
  const name = (id) => (data.staff.find((s) => s.id === id) || {}).name || "?";
  if (f.kind === "week") return `Copy ${rangeText(f.weekStart, addDays(f.weekStart, 6))}`;
  if (f.kind === "month") return `Copy ${monthLabel(f.fromYm)} into ${monthLabel(f.toYm)}`;
  if (f.kind === "person") return `Give ${name(f.toId)} ${name(f.from)}’s duties, ${rangeText(f.start, f.end)}`;
  if (f.kind === "swap") return `Swap ${name(f.a)} and ${name(f.b)}, ${rangeText(f.start, f.end)}`;
  if (f.kind === "pattern") return `Repeat a pattern for ${name(f.sid)}, ${rangeText(f.start, f.until)}`;
  return "";
};

export default function RotaActions({ data, days, staffEditable = () => true, onApply, onClose, anchor }) {
  const [form, setForm] = useState(null);   // the chosen action's form
  const [step, setStep] = useState("menu");  // menu → form → preview
  const [week, setWeek] = useState(0);       // preview page
  const firstDay = data.weekStartsOn ?? 0;
  const first = days[0], last = days[days.length - 1];
  const people = useMemo(() => data.staff.filter((s) => !s.endDate || s.endDate >= first), [data.staff, first]);
  const codeById = (id) => (data.codes || []).find((c) => c.id === id);
  const postName = (id) => (id ? (data.posts || []).find((p) => p.id === id)?.name || "" : "");
  const patternCodes = (data.codes || []).filter((c) => !isLeaveCode(c));

  const open = (kind) => {
    const ws = startOfWeek(first, firstDay);
    const p0 = people[0]?.id || "", p1 = people[1]?.id || "";
    const common = { kind, who: "all", picked: [], mode: "fill", posts: true, notes: false };
    const f = {
      week: { weekStart: ws, to: "next", count: 2, from: addDays(ws, 7), until: addDays(ws, 34) },
      month: { fromYm: ymOf(first), toYm: nextYm(ymOf(first)) },
      person: { from: p0, toId: p1, start: first, end: last },
      swap: { a: p0, b: p1, start: first, end: last },
      pattern: { sid: p0, start: addDays(last, 1), until: addDays(last, 28), pattern: [] },
    }[kind];
    setForm({ ...common, ...f });
    setStep("form");
  };
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const bad = form ? problem(form) : "";
  const plan = useMemo(() => (form && step === "preview" && !bad ? planFor(data, form, staffEditable) : null),
    [form, step, bad, data, staffEditable]);

  const apply = () => {
    const f = form;
    onApply((d) => applyPlan(d, planFor(d, f, staffEditable)));
    onClose();
  };

  /* ── 1. Menu: a small popover under the Actions button ── */
  if (step === "menu") {
    const r = anchor || { bottom: 120, right: 400 };
    // Kept on screen: under the button, but never past either edge (phones).
    const vw = document.documentElement.clientWidth;
    const w = Math.min(340, vw - 16);
    const left = Math.min(Math.max(8, r.right - w), vw - w - 8);
    return createPortal(
      <>
        <div onPointerDown={onClose} style={{ position: "fixed", inset: 0, zIndex: 949 }} />
        <div role="menu" aria-label="Rota actions" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
          style={{ position: "fixed", top: r.bottom + 8, left, zIndex: 950, width: w,
            maxHeight: `calc(100vh - ${Math.round(r.bottom) + 16}px)`, overflowY: "auto", boxSizing: "border-box",
            background: "rgba(255,255,255,0.94)", backdropFilter: "blur(20px) saturate(180%)", WebkitBackdropFilter: "blur(20px) saturate(180%)",
            border: "1px solid #fff", borderRadius: 18, boxShadow: "0 18px 48px rgba(14,58,71,0.22), inset 0 1px 0 rgba(255,255,255,0.85)",
            padding: 8, display: "flex", flexDirection: "column", gap: 2 }}>
          {ACTIONS.map(({ id, icon: Icon, title, desc }) => (
            <button key={id} role="menuitem" type="button" onClick={() => open(id)} className="dr-btn"
              style={{ display: "flex", gap: 12, alignItems: "flex-start", textAlign: "left", padding: "10px 12px", borderRadius: 12,
                border: "none", background: "transparent", color: C.ink, fontFamily: "inherit", cursor: "pointer" }}
              onMouseEnter={(e) => { e.currentTarget.style.background = C.mist; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>
              <span style={{ flex: "none", width: 32, height: 32, borderRadius: 10, background: C.mist, color: C.lagoon, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon size={16} /></span>
              <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontWeight: 700, fontSize: 14 }}>{title}</span>
                <span style={{ fontSize: 12, color: C.soft, lineHeight: 1.35 }}>{desc}</span>
              </span>
            </button>
          ))}
          <div style={{ margin: "6px 4px 2px", padding: "9px 12px", borderRadius: 12, background: "#EAF6EC", fontSize: 12, color: "#2E5E37", lineHeight: 1.4 }}>
            Nothing changes until you check the preview and press Apply.
          </div>
        </div>
      </>,
      document.body
    );
  }

  /* ── 2. Form ── */
  const personSelect = (value, onChange, label) => (
    <Field label={label}>
      <select style={input} value={value} onChange={(e) => onChange(e.target.value)}>
        {people.map((s) => <option key={s.id} value={s.id} disabled={!staffEditable(s.id)}>{s.name}{staffEditable(s.id) ? "" : " (view-only)"}</option>)}
      </select>
    </Field>
  );
  const dateField = (label, key, style) => (
    <Field label={label} style={style}><input type="date" style={input} value={form[key] || ""} onChange={(e) => set({ [key]: e.target.value })} /></Field>
  );
  const monthOptions = (() => {
    const base = ymOf(first), out = [];
    for (let i = -12; i <= 18; i++) out.push(nextYm(base, i));
    return out;
  })();
  const whoBlock = (
    <Section title="Who">
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
        <Radio checked={form?.who === "all"} onChange={() => set({ who: "all" })}>Everyone</Radio>
        <Radio checked={form?.who === "some"} onChange={() => set({ who: "some" })}>Choose people</Radio>
      </div>
      {form?.who === "some" && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {people.filter((s) => staffEditable(s.id)).map((s) => {
            const on = (form.picked || []).includes(s.id);
            return (
              <button key={s.id} type="button" aria-pressed={on}
                onClick={() => set({ picked: on ? form.picked.filter((x) => x !== s.id) : [...(form.picked || []), s.id] })}
                style={{ fontFamily: "inherit", fontSize: 13, fontWeight: 600, padding: "7px 12px", borderRadius: 999, cursor: "pointer",
                  border: `1px solid ${on ? C.lagoon : C.line}`, background: on ? C.lagoon : "#fff", color: on ? "#fff" : C.ink }}>{s.name}</button>
            );
          })}
        </div>
      )}
    </Section>
  );
  const modeBlock = (
    <Section title="If a day already has a duty">
      <Radio checked={form?.mode === "fill"} onChange={() => set({ mode: "fill" })}>Keep it — only fill empty days</Radio>
      <Radio checked={form?.mode === "replace"} onChange={() => set({ mode: "replace" })}>Replace it</Radio>
    </Section>
  );
  const extrasBlock = (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <Tick checked={form?.posts} onChange={(v) => set({ posts: v })}>Copy posts and break times too</Tick>
      <Tick checked={form?.notes} onChange={(v) => set({ notes: v })}>Copy cell notes</Tick>
    </div>
  );

  let formBody = null;
  if (form && form.kind === "week") {
    const ws = form.weekStart;
    formBody = (
      <>
        <Field label="Week to copy (choose any day in it)" style={{ flex: "none" }}>
          <input type="date" style={input} value={ws} onChange={(e) => e.target.value && set({ weekStart: startOfWeek(e.target.value, firstDay) })} />
        </Field>
        <div style={{ fontSize: 12.5, color: C.soft, marginTop: -6 }}>{rangeText(ws, addDays(ws, 6))}</div>
        <Section title="Copy it to">
          <Radio checked={form.to === "next"} onChange={() => set({ to: "next" })}>Next week <span style={{ color: C.soft }}>· {rangeText(addDays(ws, 7), addDays(ws, 13))}</span></Radio>
          <Radio checked={form.to === "count"} onChange={() => set({ to: "count" })}>
            The next
            <input type="number" min={1} max={52} value={form.count} aria-label="Number of weeks"
              onChange={(e) => set({ to: "count", count: e.target.value })}
              style={{ ...input, width: 64, minHeight: 34, padding: "4px 8px", textAlign: "center" }} />
            weeks <span style={{ color: C.soft }}>· to {niceDate(addDays(ws, 7 * Math.max(1, Math.min(52, Number(form.count) || 1)) + 6))}</span>
          </Radio>
          <Radio checked={form.to === "dates"} onChange={() => set({ to: "dates" })}>
            Dates I choose
          </Radio>
          {form.to === "dates" && (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingLeft: 26 }}>
              <Field label="From"><input type="date" style={input} value={form.from || ""} onChange={(e) => set({ from: e.target.value })} /></Field>
              <Field label="To"><input type="date" style={input} value={form.until || ""} onChange={(e) => set({ until: e.target.value })} /></Field>
              <div style={{ flexBasis: "100%", fontSize: 12, color: C.soft }}>Each day gets the duties of the same weekday in the copied week, so a Sunday gets Sunday’s duties.</div>
            </div>
          )}
        </Section>
        {whoBlock}{modeBlock}{extrasBlock}
      </>
    );
  } else if (form && form.kind === "month") {
    formBody = (
      <>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <Field label="Copy from">
            <select style={input} value={form.fromYm} onChange={(e) => set({ fromYm: e.target.value })}>
              {monthOptions.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </Field>
          <Field label="Into">
            <select style={input} value={form.toYm} onChange={(e) => set({ toYm: e.target.value })}>
              {monthOptions.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </Field>
        </div>
        <div style={{ fontSize: 12.5, color: C.soft, lineHeight: 1.45 }}>Lined up by weekday, so a Sunday’s duties land on a Sunday. A day at the start or end of {monthLabel(form.toYm)} with no matching day in {monthLabel(form.fromYm)} is left as it is.</div>
        {whoBlock}{modeBlock}{extrasBlock}
      </>
    );
  } else if (form && form.kind === "person") {
    formBody = (
      <>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {personSelect(form.from, (v) => set({ from: v }), "Copy from")}
          {personSelect(form.toId, (v) => set({ toId: v }), "Give to")}
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>{dateField("From date", "start")}{dateField("To date", "end")}</div>
        <div style={{ fontSize: 12.5, color: C.soft }}>The first person keeps their own duties; the second gets a copy.</div>
        {modeBlock}{extrasBlock}
      </>
    );
  } else if (form && form.kind === "swap") {
    formBody = (
      <>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {personSelect(form.a, (v) => set({ a: v }), "Person")}
          {personSelect(form.b, (v) => set({ b: v }), "Swaps with")}
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>{dateField("From date", "start")}{dateField("To date", "end")}</div>
        <div style={{ fontSize: 12.5, color: C.soft, lineHeight: 1.45 }}>Whole days swap: duties, posts and break times. A day where either person is on leave stays as it is.</div>
      </>
    );
  } else if (form && form.kind === "pattern") {
    const pat = form.pattern || [];
    formBody = (
      <>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {personSelect(form.sid, (v) => set({ sid: v }), "Person")}
          {dateField("Start date", "start")}
        </div>
        <Section title="Pattern">
          <div aria-label="Pattern so far" style={{ display: "flex", gap: 6, flexWrap: "wrap", minHeight: 44, padding: 8, border: `1px solid ${C.line}`, borderRadius: 12, alignItems: "center" }}>
            {!pat.length && <span style={{ fontSize: 13, color: C.soft }}>Tap codes below, in order.</span>}
            {pat.map((id, i) => {
              const c = codeById(id);
              const bg = c ? c.color || "#fff" : "#fff";
              return <span key={i} style={{ padding: "5px 10px", borderRadius: 8, fontWeight: 700, fontSize: 13, background: c ? bg : "transparent",
                color: c ? textOn(bg) : C.soft, border: c && luminance(bg) < 0.97 ? "none" : `1px dashed ${C.line}` }}>{c ? c.code : "gap"}</span>;
            })}
            {!!pat.length && (
              <button type="button" aria-label="Remove the last code" onClick={() => set({ pattern: pat.slice(0, -1) })}
                style={{ marginLeft: "auto", border: "none", background: "none", cursor: "pointer", color: C.soft, padding: 6 }}><Delete size={17} /></button>
            )}
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {patternCodes.map((c) => (
              <button key={c.id} type="button" onClick={() => set({ pattern: [...pat, c.id].slice(0, 56) })} title={c.label || c.code}
                style={{ fontFamily: "inherit", fontWeight: 700, fontSize: 13, padding: "7px 11px", borderRadius: 8, cursor: "pointer",
                  background: c.color || "#fff", color: textOn(c.color || "#FFFFFF"), border: `1px solid ${C.line}` }}>{c.code}</button>
            ))}
            <button type="button" onClick={() => set({ pattern: [...pat, ""].slice(0, 56) })} title="A day left as it is"
              style={{ fontFamily: "inherit", fontWeight: 600, fontSize: 13, padding: "7px 11px", borderRadius: 8, cursor: "pointer", background: "#fff", color: C.soft, border: `1px dashed ${C.line}` }}>Gap</button>
          </div>
          <div style={{ fontSize: 12, color: C.soft }}>Leave codes can’t go in a pattern. A gap leaves that day as it is.</div>
        </Section>
        {dateField("Repeat until", "until", { flex: "none" })}
        {modeBlock}
      </>
    );
  }

  /* ── 3. Preview ── */
  let previewBody = null, applyLabel = "Apply";
  if (step === "preview" && plan) {
    const n = plan.writes.length;
    const changed = form.kind === "swap" ? plan.added : plan.added + plan.replaced;
    applyLabel = form.kind === "swap" ? `Swap ${plural(changed, "day")}` : `Apply ${plural(changed, "duty", "duties")}`;
    // Pages of a week each, starting on the ward's first day of the week.
    const pages = [];
    plan.dates.forEach((d) => {
      const ws = startOfWeek(d, firstDay);
      if (!pages.length || pages[pages.length - 1] !== ws) pages.push(ws);
    });
    const page = Math.min(week, Math.max(0, pages.length - 1));
    const pageDays = pages.length ? datesFrom(pages[page], addDays(pages[page], 6)) : [];
    const rows = plan.staffIds.map((id) => data.staff.find((s) => s.id === id)).filter(Boolean)
      .filter((s) => pageDays.some((d) => plan.marks[`${d}|${s.id}`] || isEmployedOn(s, d)));
    const skippedWhy = {};
    plan.skipped.forEach(({ why }) => { skippedWhy[why] = (skippedWhy[why] || 0) + 1; });
    const nameOf = (id) => (data.staff.find((s) => s.id === id) || {}).name || "";
    previewBody = (
      <>
        <div style={{ fontSize: 14, color: C.soft, lineHeight: 1.55 }}>
          {n === 0 ? <strong style={{ color: C.ink }}>Nothing would change.</strong>
            : form.kind === "swap" ? <><strong style={{ color: C.ink }}>{plural(changed, "day")}</strong> will be swapped.</>
            : <><strong style={{ color: C.ink }}>{plural(changed, "duty", "duties")}</strong> will be {plan.replaced && !plan.added ? "replaced" : plan.replaced ? <>added or replaced ({plan.added} new, {plan.replaced} replaced)</> : "added"}.</>}
          {plan.kept > 0 && <> <strong style={{ color: C.ink }}>{plural(plan.kept, "day")}</strong> kept because they already have a duty.</>}
          {plan.skipped.length > 0 && <> <strong style={{ color: C.ink }}>{plural(plan.skipped.length, "day")}</strong> skipped ({Object.entries(skippedWhy).map(([w, c]) => `${c} ${w}`).join(", ")}).</>}
        </div>
        {plan.requests.length > 0 && (
          <div style={{ display: "flex", gap: 8, padding: "10px 12px", borderRadius: 12, background: C.amberBg, border: `1px solid ${C.amberLine}`, color: C.amberInk, fontSize: 13, lineHeight: 1.45 }}>
            <AlertTriangle size={16} style={{ flex: "none", marginTop: 2 }} />
            <span>An approved duty request will change for {plan.requests.slice(0, 4).map((r) => `${nameOf(r.sid)} on ${shortDate(r.date)}`).join(", ")}{plan.requests.length > 4 ? ` and ${plan.requests.length - 4} more` : ""}.</span>
          </div>
        )}
        {pages.length > 0 && (
          <>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {pages.length > 1 && pages.map((ws, i) => (
                <button key={ws} type="button" onClick={() => setWeek(i)} aria-pressed={i === page}
                  style={{ fontFamily: "inherit", fontSize: 12.5, fontWeight: 600, padding: "6px 12px", borderRadius: 999, cursor: "pointer",
                    border: `1px solid ${i === page ? C.lagoon : C.line}`, background: i === page ? C.lagoon : "#fff", color: i === page ? "#fff" : C.lagoon }}>
                  {shortDate(ws)}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12, color: C.soft }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 14, height: 14, borderRadius: 4, boxShadow: `0 0 0 2px ${C.ring}`, background: "#fff" }} />Will change</span>
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 14, height: 14, borderRadius: 4, border: "1px dashed #8AA7B1", background: "#fff", boxSizing: "border-box" }} />Kept as it is</span>
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 14, height: 14, borderRadius: 4, background: "repeating-linear-gradient(45deg,#EEF3F5,#EEF3F5 3px,#fff 3px,#fff 6px)", border: `1px solid ${C.line}`, boxSizing: "border-box" }} />Skipped</span>
            </div>
            <div style={{ overflowX: "auto", border: `1px solid ${C.line}`, borderRadius: 14 }}>
              <table style={{ borderCollapse: "separate", borderSpacing: 4, width: "100%", fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: "left", padding: "6px 8px", color: C.soft, fontWeight: 600, minWidth: 84, position: "sticky", left: 0, zIndex: 1, background: "#fff", boxShadow: "0 0 0 4px #fff" }}>Name</th>
                    {pageDays.map((d) => (
                      <th key={d} style={{ padding: "4px 2px", color: C.soft, fontWeight: 700, minWidth: 54 }}>
                        {DOW[parse(d).getDay()]}<div style={{ fontWeight: 500, fontSize: 11 }}>{shortDate(d)}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.id}>
                      <td style={{ padding: "6px 8px", fontWeight: 600, color: C.ink, whiteSpace: "nowrap", maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis", position: "sticky", left: 0, zIndex: 1, background: "#fff", boxShadow: "0 0 0 4px #fff" }}>{s.name}</td>
                      {pageDays.map((d) => {
                        const mark = plan.marks[`${d}|${s.id}`];
                        const e = entriesOf(cellAfter(data, plan, d, s.id));
                        const c = e.length ? codeById(e[0].code) : null;
                        const bg = mark === "skip" ? "repeating-linear-gradient(45deg,#EEF3F5,#EEF3F5 3px,#fff 3px,#fff 6px)" : c ? c.color || "#fff" : "#fff";
                        const fg = mark === "skip" || !c ? C.soft : textOn(c.color || "#FFFFFF");
                        return (
                          <td key={d} style={{ height: 34, padding: "4px 3px", textAlign: "center", verticalAlign: "middle", borderRadius: 8, fontWeight: 700, background: bg, color: fg,
                            opacity: mark || !e.length ? 1 : 0.45,
                            boxShadow: mark === "new" ? `0 0 0 2px ${C.ring}` : "none",
                            border: mark === "kept" ? "1px dashed #8AA7B1" : `1px solid ${mark === "new" ? "transparent" : "#EEF3F5"}` }}>
                            {e.map((x) => codeById(x.code)?.code || "?").join(" + ")}
                            {mark !== "skip" && (() => {
                              const m = metaAfter(data, plan, d, s.id);
                              const c0 = e.length ? codeById(e[0].code) : null;
                              const time = c0 && c0.start && c0.end ? `${c0.start}–${c0.end}` : "";
                              const posts = e.map((x) => postName(x.post)).filter(Boolean).join(" · ");
                              const brk = m.breakTime && m.breakTime.start && m.breakTime.end ? `${m.breakTime.start}–${m.breakTime.end}` : "";
                              return (
                                <>
                                  {time && <div style={{ fontSize: 9.5, fontWeight: 500, opacity: 0.85 }}>{time}</div>}
                                  {posts && <div style={{ fontSize: 9.5, fontWeight: 600, opacity: 0.9, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 110, margin: "0 auto" }}>{posts}</div>}
                                  {brk && <div style={{ fontSize: 9.5, fontWeight: 500, opacity: 0.85, display: "flex", alignItems: "center", justifyContent: "center", gap: 2 }}><Coffee size={9} />{brk}</div>}
                                  {m.note && <div title={m.note} style={{ fontSize: 9.5, fontWeight: 500, opacity: 0.85, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 110, margin: "0 auto" }}>✎ {m.note}</div>}
                                </>
                              );
                            })()}
                            {mark === "skip" && <div style={{ fontSize: 10, fontWeight: 500 }}>skipped</div>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </>
    );
  }

  const act = ACTIONS.find((a) => a.id === form?.kind);
  const Icon = act ? act.icon : Zap;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={act ? act.title : "Rota actions"}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      style={{ position: "fixed", inset: 0, zIndex: 950, background: "rgba(14,58,71,0.35)", display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div style={{ background: "#fff", borderRadius: 20, width: step === "preview" ? "min(900px, 100%)" : "min(540px, 100%)", maxHeight: "calc(100vh - 24px)",
        display: "flex", flexDirection: "column", boxShadow: "0 20px 50px rgba(14,58,71,0.3)", color: C.ink }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "14px 16px", borderBottom: `1px solid ${C.line}` }}>
          <Icon size={17} color={C.lagoon} />
          <div style={{ flex: 1, fontWeight: 800, fontSize: 15.5, minWidth: 0 }}>
            {step === "preview" ? <>Preview · <span style={{ fontWeight: 600 }}>{titleOf(form, data)}</span></> : act?.title}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: C.soft, padding: 4 }}><X size={18} /></button>
        </div>
        <div style={{ padding: 16, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
          {step === "form" && formBody}
          {step === "form" && (
            <div style={{ padding: "10px 12px", borderRadius: 12, background: C.amberBg, color: C.amberInk, fontSize: 12.5, lineHeight: 1.45 }}>
              Leave is never written over or copied. Anyone on leave or not employed on a day keeps that day as it is.
            </div>
          )}
          {step === "preview" && previewBody}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 16px", borderTop: `1px solid ${C.line}`, flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 220px", fontSize: 12, color: bad && step === "form" ? "#B4432F" : C.soft }}>
            {step === "form" ? (bad || "Next you’ll see a preview. Nothing is saved yet.") : "Nothing is saved until you press Apply. Undo takes it all back."}
          </div>
          {step === "form" && <button type="button" style={btn(false)} onClick={() => setStep("menu")}><ChevronLeft size={15} /> Back</button>}
          {step === "form" && <button type="button" style={btn(true, !!bad)} disabled={!!bad} onClick={() => { setWeek(0); setStep("preview"); }}>Preview</button>}
          {step === "preview" && <button type="button" style={btn(false)} onClick={() => setStep("form")}><ChevronLeft size={15} /> Change</button>}
          {step === "preview" && <button type="button" style={btn(true, !plan || !plan.writes.length)} disabled={!plan || !plan.writes.length} onClick={apply}><Check size={15} /> {applyLabel}</button>}
        </div>
      </div>
    </div>,
    document.body
  );
}

