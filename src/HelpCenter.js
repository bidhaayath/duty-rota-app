/* ─────────────────────────── Help ───────────────────────────
   One Help page per person (not one per department): a search box, a
   "Start here" strip, topic cards by group, and a page per topic with its
   steps beside a short demo that plays by itself.

   The demos are drawn here from small pieces that look like the app (a
   rota grid, a calendar, a box, a button) with a pointer that moves and
   taps. Nothing is a recording, so there is no real or test data in them,
   they are sharp on any screen, and a demo is changed by editing its
   frames below. Someone who prefers reduced motion gets the same frames
   stepped by hand instead of playing.

   Reads and writes nothing. onOpen(tab) opens a screen of the department
   last used, for the "Open …" buttons.                                   */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Search, ChevronLeft, Play, Pause, RotateCcw, ArrowRight, MessageCircle } from "lucide-react";

const INK = "#0E3A47", SOFT = "#3A5F6B", TEAL = "#0D4F61";
const H = "'Plus Jakarta Sans', Inter, sans-serif";
const CODE = {
  M: { bg: "#F4B860", fg: "#4A3300" }, D: { bg: "#F4B860", fg: "#4A3300" }, "M(R)": { bg: "#F4B860", fg: "#4A3300" }, A: { bg: "#8FBF6B", fg: "#1D3B12" }, N: { bg: "#6FA8DC", fg: "#0B2A4A" },
  OFF: { bg: "#FFFFFF", fg: INK, line: "#D3E5EC" }, SL: { bg: "#E8A0A0", fg: "#4A1010" }, AL: { bg: "#B9A5E0", fg: "#2E1F55" },
};
const W = 520, HT = 300; // the demo stage, scaled to fit its box

/* ── The pieces a demo is drawn with. Every position is in stage pixels. ── */
const Box = ({ x, y, w, h, style, children }) => (
  <div style={{ position: "absolute", left: x, top: y, width: w, height: h, boxSizing: "border-box", ...style }}>{children}</div>
);
const Chip = ({ code, w = 44, h = 26, ring, gold, small, dash }) => {
  const c = CODE[code] || CODE.OFF;
  return (
    <span style={{ width: w, height: h, boxSizing: "border-box", borderRadius: 7, display: "inline-flex", alignItems: "center", justifyContent: "center",
      fontSize: small ? 9.5 : 11, fontWeight: 800, background: gold ? "#FFF0CF" : c.bg, color: c.fg,
      border: `1px solid ${c.line || "rgba(0,0,0,0.06)"}`, boxShadow: ring ? `0 0 0 3px ${TEAL}` : "none",
      outline: dash ? "2px dashed #1F7F9F" : "none", outlineOffset: 1, animation: dash ? "hc-in .3s ease" : "none" }}>{code}</span>
  );
};
const Btn = ({ x, y, w, label, kind = "primary", pressed }) => (
  <Box x={x} y={y} w={w} h={30} style={{ borderRadius: 999, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11.5, fontWeight: 700,
    background: kind === "plain" ? "#FFFFFF" : kind === "soft" ? "#E3F2F7" : kind === "danger" ? "#FBE1DD" : TEAL,
    color: kind === "primary" ? "#FFFFFF" : kind === "danger" ? "#8A2A1E" : TEAL, border: kind === "plain" ? "1px solid #D3E5EC" : "none",
    transform: pressed ? "scale(0.93)" : "none", transition: "transform .15s" }}>{label}</Box>
);
const Panel = ({ x, y, w, h, title, children, gold }) => (
  <Box x={x} y={y} w={w} h={h} style={{ borderRadius: 14, padding: 10, background: gold ? "#FFF4DE" : "#FFFFFF", border: gold ? "1px solid #E6C27A" : "1px solid #E1EDF2",
    boxShadow: "0 8px 22px rgba(14,58,71,0.12)", display: "flex", flexDirection: "column", gap: 6, animation: "hc-in .25s ease" }}>
    {title && <span style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: ".06em", textTransform: "uppercase", color: SOFT }}>{title}</span>}
    {children}
  </Box>
);
const Field = ({ label, value, caret }) => (
  <span style={{ display: "flex", flexDirection: "column", gap: 3 }}>
    {label && <span style={{ fontSize: 9.5, fontWeight: 600, color: "#24505C" }}>{label}</span>}
    <span style={{ height: 26, display: "flex", alignItems: "center", padding: "0 8px", borderRadius: 8, border: "1px solid #C9DDE5", fontSize: 11, color: INK, background: "#FFFFFF" }}>
      {value}{caret && <span style={{ width: 1, height: 12, background: INK, marginLeft: 1, animation: "hc-blink 1s infinite" }} />}
    </span>
  </span>
);
const Toast = ({ text, y = 262 }) => (
  <Box x={140} y={y} w={240} h={28} style={{ borderRadius: 10, background: "#DDF1E3", color: "#14532D", fontSize: 10.5, fontWeight: 700,
    display: "flex", alignItems: "center", justifyContent: "center", animation: "hc-in .25s ease" }}>{text}</Box>
);
const Title = ({ text, sub }) => (
  <Box x={16} y={10} w={W - 32} h={30} style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
    <span style={{ fontFamily: H, fontWeight: 800, fontSize: 14, color: INK }}>{text}</span>
    {sub && <span style={{ fontSize: 10.5, color: SOFT }}>{sub}</span>}
  </Box>
);

/* A small rota: rows of [name, codes…]. Cell (r, c) centre: rotaXY. */
const RX = 16, RY = 64, NAME_W = 64, CW = 50, CH = 32;
const rotaXY = (r, c) => [RX + NAME_W + c * CW + CW / 2, RY + 20 + r * CH + CH / 2];
const DAYS = ["Sun 6", "Mon 7", "Tue 8", "Wed 9", "Thu 10", "Fri 11", "Sat 12"];
const Rota = ({ rows, days = DAYS, mark = {}, gold = [5], allNew }) => (
  <Box x={RX} y={RY} w={NAME_W + days.length * CW} h={20 + rows.length * CH}>
    {days.map((d, c) => (
      <Box key={d} x={NAME_W + c * CW} y={0} w={CW} h={18} style={{ fontSize: 9, fontWeight: 800, textAlign: "center", color: gold.includes(c) ? "#A5731B" : SOFT,
        background: gold.includes(c) ? "#FBF1DC" : "transparent", borderRadius: 6 }}>{d}</Box>
    ))}
    {rows.map(([name, ...codes], r) => (
      <React.Fragment key={name}>
        <Box x={0} y={20 + r * CH} w={NAME_W} h={CH} style={{ fontSize: 10.5, fontWeight: 700, color: INK, display: "flex", alignItems: "center" }}>{name}</Box>
        {codes.map((code, c) => (
          <Box key={c} x={NAME_W + c * CW + 3} y={20 + r * CH + 3} w={CW - 6} h={CH - 6} style={{ display: "flex" }}>
            {code ? <Chip code={code} w={CW - 6} h={CH - 6} ring={mark[`${r},${c}`] === "ring" || mark[`${r},${c}`] === "swapring"} dash={allNew} />
              : <span style={{ width: "100%", height: "100%", borderRadius: 7, border: "1px dashed #D3E5EC", boxShadow: mark[`${r},${c}`] === "ring" ? `0 0 0 3px ${TEAL}` : "none" }} />}
            {String(mark[`${r},${c}`]).startsWith("swap") && <span style={{ position: "absolute", left: -3, top: -4, width: 13, height: 13, borderRadius: 999, background: "#E7F0FA", color: "#2F6DB5", fontSize: 8, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center" }}>⇄</span>}
            {mark[`${r},${c}`] === "note" && <span style={{ position: "absolute", right: 2, top: 2, width: 6, height: 6, borderRadius: 999, background: "#2F6DB5" }} />}
          </Box>
        ))}
      </React.Fragment>
    ))}
  </Box>
);
const STAFF = ["Aisha", "Hana", "Ravi", "Mei"];
const baseRows = () => [
  ["Aisha", "M", "M", "A", "A", "N", "OFF", "OFF"],
  ["Hana", "A", "OFF", "M", "M", "A", "N", "N"],
  ["Ravi", "N", "N", "OFF", "OFF", "M", "M", "A"],
  ["Mei", "OFF", "A", "N", "N", "OFF", "A", "M"],
];
const setCell = (rows, r, c, code) => rows.map((row, i) => (i === r ? row.map((v, j) => (j === c + 1 ? code : v)) : row));

/* A month calendar for the non-official day demos. Dec 2026 starts on a Tuesday. */
const CX = 16, CY = 50, CCW = 38, CCH = 30;
const calXY = (d) => { const i = d + 1; return [CX + (i % 7) * CCW + CCW / 2, CY + 16 + Math.floor(i / 7) * CCH + CCH / 2]; };
const Cal = ({ weekly = [5], marked = {}, ring, once = [] }) => (
  <Box x={CX} y={CY} w={7 * CCW} h={16 + 5 * CCH}>
    {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
      <Box key={i} x={i * CCW} y={0} w={CCW} h={14} style={{ fontSize: 9, fontWeight: 800, textAlign: "center", color: weekly.includes(i) ? "#8A5A00" : SOFT }}>{d}</Box>
    ))}
    {Array.from({ length: 31 }, (_, k) => {
      const d = k + 1, i = d + 1, dow = i % 7;
      const w = weekly.includes(dow) && !once.includes(d), s = marked[d] !== undefined;
      return (
        <Box key={d} x={(i % 7) * CCW + 2} y={16 + Math.floor(i / 7) * CCH + 2} w={CCW - 4} h={CCH - 4} style={{ borderRadius: 7, padding: "2px 4px", fontSize: 9.5, fontWeight: 800, lineHeight: 1.1, overflow: "hidden",
          background: s ? "#FFD98A" : w ? "repeating-linear-gradient(135deg,#FFF3D6 0 4px,#FFE7AE 4px 8px)" : "#FFFFFF",
          border: once.includes(d) ? "1.5px dashed #D9A93F" : s ? "1px solid #D9A93F" : w ? "1px solid #EBCF8E" : "1px solid #E1EDF2",
          boxShadow: ring === d ? `0 0 0 3px ${TEAL}` : "none", color: s || w ? "#3D2A00" : INK }}>
          {d}{s && marked[d] ? <span style={{ display: "block", fontSize: 7, fontWeight: 700 }}>{marked[d]}</span> : null}
        </Box>
      );
    })}
  </Box>
);

/* A close-up rota with taller cells, for duties that carry a post and a
   break: drawn as the rota draws them, code, then the post, then the break
   with its cup, all inside the cell. A cell is "M|Front Gate|12:00–13:00". */
const BX = 16, BY = 56, BNAME = 70, BCW = 70, BCH = 64;
const bigXY = (r, c) => [BX + BNAME + c * BCW + BCW / 2, BY + 20 + r * BCH + BCH / 2];
const BIG_DAYS = ["Sun 6", "Mon 7", "Tue 8", "Wed 9", "Thu 10", "Fri 11"];
const BigCell = ({ value, ring }) => {
  const [code, post, brk] = String(value || "").split("|");
  const c = CODE[code] || CODE.OFF;
  return (
    <span style={{ width: "100%", height: "100%", boxSizing: "border-box", borderRadius: 8, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 1,
      background: code ? c.bg : "#FFFFFF", color: c.fg, border: code ? `1px solid ${c.line || "rgba(0,0,0,0.06)"}` : "1px dashed #D3E5EC",
      boxShadow: ring ? `0 0 0 3px ${TEAL}` : "none", animation: "hc-in .25s ease" }}>
      {code && <b style={{ fontSize: 12 }}>{code}</b>}
      {post && <span style={{ fontSize: 8, fontWeight: 700, lineHeight: 1.1 }}>{post}</span>}
      {brk && <span style={{ fontSize: 7, fontWeight: 800, lineHeight: 1.3, padding: "0 4px", borderRadius: 999, background: "rgba(255,255,255,0.85)", color: INK, whiteSpace: "nowrap" }}>☕ {brk}</span>}
    </span>
  );
};
const BigRota = ({ rows, ring }) => (
  <Box x={BX} y={BY} w={BNAME + BIG_DAYS.length * BCW} h={20 + rows.length * BCH}>
    {BIG_DAYS.map((d, c) => <Box key={d} x={BNAME + c * BCW} y={0} w={BCW} h={18} style={{ fontSize: 9, fontWeight: 800, textAlign: "center", color: c === 5 ? "#A5731B" : SOFT }}>{d}</Box>)}
    {rows.map(([name, ...cells], r) => (
      <React.Fragment key={name}>
        <Box x={0} y={20 + r * BCH} w={BNAME} h={BCH} style={{ fontSize: 10.5, fontWeight: 700, color: INK, display: "flex", alignItems: "center" }}>{name}</Box>
        {cells.map((v, c) => <Box key={c} x={BNAME + c * BCW + 3} y={20 + r * BCH + 3} w={BCW - 6} h={BCH - 6} style={{ display: "flex" }}><BigCell value={v} ring={ring === `${r},${c}`} /></Box>)}
      </React.Fragment>
    ))}
  </Box>
);

/* ── Exact-position pieces, so the pointer always lands on what it taps. ── */
const centre = (x, y, r) => [x + r[0] + r[2] / 2, y + r[1] + r[3] / 2];
const btnXY = (x, y, w) => [x + w / 2, y + 15];

/* The cell picker, laid out like the app's: duty chips; Search and + Break;
   Copy and Paste; then the other buttons two to a row. */
const PK_W = 236;
const PK_CODES = ["—", "M", "A", "N", "OFF", "SL"];
const pickerParts = ({ codes = PK_CODES, brk = true, copy = true, paste = "", split = false, post = false, bare = false } = {}) => {
  const p = {}; let y = 8;
  codes.forEach((c, i) => { p[c] = [8 + i * 37, y, 33, 24]; });
  if (bare) return { p, h: 40, grid: [] };
  y += 30;
  p.search = [8, y, brk ? 152 : 220, 24];
  if (brk) p["+ Break"] = [164, y, 64, 24];
  y += 30;
  if (copy || paste) {
    if (copy) p.Copy = [8, y, paste ? 70 : 220, 22];
    if (paste) p.Paste = [copy ? 82 : 8, y, copy ? 146 : 220, 22];
    y += 28;
  }
  const grid = ["+ Note", "+ New code", ...(split ? ["+ 2nd duty"] : []), ...(post ? ["+ Add post"] : []), "Mark as changed", "Add Leave"];
  grid.forEach((t, i) => {
    const wide = grid.length % 2 === 1 && i === grid.length - 1;
    p[t] = [wide ? 8 : 8 + (i % 2) * 112, y + Math.floor(i / 2) * 26, wide ? 220 : 108, 22];
  });
  y += Math.ceil(grid.length / 2) * 26 + 4;
  return { p, h: y, grid };
};
const pickerXY = (at, o, key) => centre(at[0], at[1], pickerParts(o).p[key]);
const GRID_LABEL = { "Mark as changed": "⇄ Mark as changed", "Add Leave": "✈ Add Leave" };
const Picker = ({ at, o = {}, hi, typed }) => {
  const { p, h, grid } = pickerParts(o);
  const pill = (key, label, extra) => {
    const r = p[key];
    return (
      <Box key={key} x={r[0]} y={r[1]} w={r[2]} h={r[3]} style={{ borderRadius: 7, fontSize: 9.5, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center",
        background: "#EEF5F8", color: INK, border: "1px solid #D3E5EC", whiteSpace: "nowrap", overflow: "hidden", boxShadow: hi === key ? `0 0 0 2px ${TEAL}` : "none", ...extra }}>{label}</Box>
    );
  };
  return (
    <Box x={at[0]} y={at[1]} w={PK_W} h={h} style={{ borderRadius: 14, background: "rgba(255,255,255,0.97)", border: "1px solid #E1EDF2",
      boxShadow: "0 10px 26px rgba(14,58,71,0.18)", animation: "hc-in .25s ease", zIndex: 3 }}>
      {(o.codes || PK_CODES).map((c) => {
        const r = p[c];
        return (
          <Box key={c} x={r[0]} y={r[1]} w={r[2]} h={r[3]} style={{ display: "flex" }}>
            {c === "—"
              ? <span style={{ width: "100%", borderRadius: 7, border: "1px dashed #C9DDE5", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, color: SOFT }}>—</span>
              : <Chip code={c} w={r[2]} h={r[3]} small ring={hi === c} />}
          </Box>
        );
      })}
      {p.search && <Box x={p.search[0]} y={p.search[1]} w={p.search[2]} h={p.search[3]} style={{ borderRadius: 7, border: "1px solid #D3E5EC", fontSize: 9.5, color: typed ? INK : "#8AA3AB", display: "flex", alignItems: "center", padding: "0 7px", background: "#FFFFFF" }}>{typed || "Search…"}</Box>}
      {p["+ Break"] && pill("+ Break", "+ Break")}
      {p.Copy && pill("Copy", "⧉ Copy")}
      {p.Paste && pill("Paste", `Paste ${o.paste}`, { background: "#E7F0FA", color: "#2F6DB5", border: "1px solid #C9DCF2" })}
      {grid.map((k) => pill(k, GRID_LABEL[k] || k))}
    </Box>
  );
};
/* Where a picker opens: beside the cell, on whichever side has room. */
const besideCell = (left, top, cw, h) => {
  const x = left + cw + 6 + PK_W <= W - 6 ? left + cw + 6 : left - 6 - PK_W;
  return [x, Math.max(40, Math.min(HT - 4 - h, top - 24))];
};
const pickNear = (r, c, o) => besideCell(RX + NAME_W + c * CW, RY + 20 + r * CH, CW, pickerParts(o).h);
const pickNearBig = (r, c, o) => besideCell(BX + BNAME + c * BCW, BY + 20 + r * BCH, BCW, pickerParts(o).h);

/* A list: a menu, a dropdown or a panel of choices. Row i centre: listXY. */
const listTop = (title, sub) => (title ? (sub ? 46 : 30) : 8);
const listXY = (at, w, i, title, sub) => [at[0] + w / 2, at[1] + listTop(title, sub) + i * 26 + 11];
const List = ({ at, w, title, sub, items, hi, on }) => (
  <Box x={at[0]} y={at[1]} w={w} h={listTop(title, sub) + items.length * 26 + 6} style={{ borderRadius: 14, background: "#FFFFFF", border: "1px solid #E1EDF2",
    boxShadow: "0 10px 26px rgba(14,58,71,0.16)", animation: "hc-in .25s ease", zIndex: 3 }}>
    {title && <Box x={10} y={9} w={w - 20} h={14} style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: ".06em", textTransform: "uppercase", color: SOFT }}>{title}</Box>}
    {sub && <Box x={10} y={26} w={w - 20} h={14} style={{ fontSize: 9.5, color: SOFT }}>{sub}</Box>}
    {items.map((t, i) => (
      <Box key={i} x={6} y={listTop(title, sub) + i * 26} w={w - 12} h={22} style={{ borderRadius: 7, padding: "0 8px", display: "flex", alignItems: "center", gap: 6, fontSize: 10.5, fontWeight: 700, color: INK,
        whiteSpace: "nowrap", overflow: "hidden", background: on === i || hi === i ? "#E3F2F7" : "transparent", boxShadow: hi === i ? `0 0 0 2px ${TEAL}` : "none" }}>{t}</Box>
    ))}
  </Box>
);
const Radio = ({ on, children }) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
    <span style={{ width: 11, height: 11, borderRadius: 999, boxSizing: "border-box", border: `2px solid ${TEAL}`, background: on ? TEAL : "#FFFFFF", boxShadow: on ? "inset 0 0 0 2px #FFFFFF" : "none" }} />{children}
  </span>
);
const Tick = ({ on, children }) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 10.5, fontWeight: 600, color: INK }}>
    <span style={{ width: 13, height: 13, borderRadius: 3, boxSizing: "border-box", border: on ? "none" : "1.5px solid #9FB6BD", background: on ? TEAL : "#FFFFFF", color: "#FFFFFF", fontSize: 9, display: "flex", alignItems: "center", justifyContent: "center" }}>{on ? "✓" : ""}</span>{children}
  </span>
);
/* A little month for date fields: December 2026, Sunday first. */
const MC = 24, MR = 18;
const miniXY = (at, d) => { const i = d + 1; return [at[0] + 8 + (i % 7) * MC + MC / 2, at[1] + 40 + Math.floor(i / 7) * MR + MR / 2]; };
const MiniCal = ({ at, week, pick }) => (
  <Box x={at[0]} y={at[1]} w={7 * MC + 16} h={40 + 5 * MR + 8} style={{ borderRadius: 12, background: "#FFFFFF", border: "1px solid #E1EDF2", boxShadow: "0 10px 26px rgba(14,58,71,0.18)", animation: "hc-in .25s ease", zIndex: 4 }}>
    <Box x={8} y={6} w={7 * MC} h={14} style={{ fontSize: 10, fontWeight: 800, color: INK, textAlign: "center" }}>December 2026</Box>
    {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <Box key={i} x={8 + i * MC} y={22} w={MC} h={14} style={{ fontSize: 8.5, fontWeight: 800, color: SOFT, textAlign: "center" }}>{d}</Box>)}
    {week != null && <Box x={6} y={40 + week * MR} w={7 * MC + 4} h={MR} style={{ borderRadius: 6, background: "#E3F2F7" }} />}
    {Array.from({ length: 31 }, (_, k) => {
      const d = k + 1, i = d + 1;
      return <Box key={d} x={8 + (i % 7) * MC} y={40 + Math.floor(i / 7) * MR} w={MC} h={MR} style={{ fontSize: 9, fontWeight: 700, color: INK, display: "flex", alignItems: "center", justifyContent: "center",
        borderRadius: 6, boxShadow: pick === d ? `0 0 0 2px ${TEAL}` : "none" }}>{d}</Box>;
    })}
  </Box>
);
/* An invented sample logo for the demos. */
const SampleLogo = () => (
  <span style={{ display: "flex", alignItems: "center", gap: 7, animation: "hc-in .3s ease" }}>
    <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
      <rect x="1" y="1" width="32" height="32" rx="9" fill="#0D4F61" />
      <path d="M14 7h6v7h7v6h-7v7h-6v-7H7v-6h7z" fill="#FFFFFF" />
      <path d="M4 27c4-3 8-3 13 0s9 3 13 0" stroke="#7FD3E6" strokeWidth="2.2" fill="none" strokeLinecap="round" />
    </svg>
    <span style={{ display: "flex", flexDirection: "column", lineHeight: 1.05 }}>
      <b style={{ fontFamily: H, fontSize: 12, color: TEAL, letterSpacing: ".04em" }}>LAGOON</b>
      <span style={{ fontSize: 8.5, fontWeight: 700, color: SOFT, letterSpacing: ".18em" }}>HOSPITAL</span>
    </span>
  </span>
);

/* A frame: { s: step number (1-based), at: [x, y] pointer, tap, ms, view } */
const F = (s, at, view, opts = {}) => ({ s, at, view, ms: opts.ms || 1500, tap: !!opts.tap });

/* ── The topics ── */
const GROUPS = ["Getting started", "The rota", "Non-official days", "Staff and leave", "Smart Roster and Ini", "Reports and exports", "Account and plans"];

const TOPICS = [
  {
    id: "setup", group: 0, title: "Set up a new department", short: "Name, logo, the week and Evening shift.", open: "settings", openLabel: "Open Settings",
    steps: ["Open the department from Home, then go to Settings.", "Type your ward or area name. It shows at the top of every page and printout.", "Under The week, choose the day your week begins. Tick Enable Evening shift if you run four shifts.", "Plus and Pro: press Upload logo. It appears on every PDF and image."],
    tips: ["Everything saves by itself. There is no save button."],
    demo: (() => {
      const name = (v, caret) => <Panel x={16} y={50} w={300} h={66} title="Area / ward name"><Field value={v} caret={caret} /></Panel>;
      const week = (v, evening) => (
        <Panel x={16} y={126} w={300} h={104} title="The week">
          <Field label="A week begins on" value={<span style={{ display: "flex", width: "100%", justifyContent: "space-between" }}>{v}<span style={{ color: SOFT }}>▾</span></span>} />
          <Tick on={evening}>Enable Evening shift (for 4-shift rosters)</Tick>
        </Panel>
      );
      const logo = (has, pressed) => (
        <><Panel x={330} y={50} w={174} h={180} title="Logo">
          <span style={{ height: 76, borderRadius: 8, border: has ? "1px solid #E1EDF2" : "1px dashed #C9DDE5", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10.5, color: SOFT, background: "#FFFFFF" }}>{has ? <SampleLogo /> : "No logo"}</span>
        </Panel><Btn x={352} y={180} w={130} label={has ? "Replace logo" : "Upload logo"} pressed={pressed} /></>
      );
      const SUN = "Sunday — Sunday to Saturday", MON = "Monday — Monday to Sunday";
      return [
        F(1, [150, 98], <><Title text="Settings" sub="Emergency Room" />{name("", false)}{week(SUN, false)}{logo(false)}</>, { tap: true }),
        F(2, [150, 98], <><Title text="Settings" />{name("E", true)}{week(SUN, false)}{logo(false)}</>, { ms: 380 }),
        F(2, [150, 98], <><Title text="Settings" />{name("Emerg", true)}{week(SUN, false)}{logo(false)}</>, { ms: 380 }),
        F(2, [150, 98], <><Title text="Settings" />{name("Emergency R", true)}{week(SUN, false)}{logo(false)}</>, { ms: 380 }),
        F(2, [150, 98], <><Title text="Emergency Room" sub="Settings" />{name("Emergency Room", true)}{week(SUN, false)}{logo(false)}</>, { ms: 1100 }),
        F(3, [160, 182], <><Title text="Emergency Room" sub="Settings" />{name("Emergency Room")}{week(SUN, false)}{logo(false)}</>, { tap: true }),
        F(3, listXY([26, 196], 260, 1), <><Title text="Emergency Room" sub="Settings" />{name("Emergency Room")}{week(SUN, false)}{logo(false)}<List at={[26, 196]} w={260} items={[SUN, MON]} on={0} hi={1} /></>, { tap: true }),
        F(3, [34, 212], <><Title text="Emergency Room" sub="Settings" />{name("Emergency Room")}{week(MON, false)}{logo(false)}</>, { tap: true }),
        F(3, [34, 212], <><Title text="Emergency Room" sub="Settings" />{name("Emergency Room")}{week(MON, true)}{logo(false)}</>, { ms: 1000 }),
        F(4, btnXY(352, 180, 130), <><Title text="Emergency Room" sub="Settings" />{name("Emergency Room")}{week(MON, true)}{logo(false, true)}</>, { tap: true }),
        F(4, btnXY(352, 180, 130), <><Title text="Emergency Room" sub="Settings" />{name("Emergency Room")}{week(MON, true)}{logo(true)}<Toast text="Saved · your logo is on every export" /></>, { ms: 2600 }),
      ];
    })(),
  },
  {
    id: "around", group: 0, title: "Finding your way around", short: "What each menu item is for, on laptop and phone.",
    steps: ["On a laptop the menu is on the left. On a phone the same pages are tabs along the top.", "Home shows your own duties from every department in one calendar.", "Rota, Non-official days, Duty Codes, Staff, Leave and Reports belong to the department you have open.", "Switch department with the department button at the top."],
    tips: ["Help and Your account are the same in every department."],
    demo: [
      F(1, [80, 36], <><Box x={16} y={16} w={130} h={270} style={{ borderRadius: 18, background: INK, padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
        {["Home", "Rota", "Non-official", "Duty Codes", "Staff", "Leave", "Reports"].map((t, i) => <span key={t} style={{ fontSize: 10.5, fontWeight: 700, color: i === 0 ? INK : "#CDEBF4", background: i === 0 ? "#E4F2F8" : "transparent", borderRadius: 8, padding: "4px 8px" }}>{t}</span>)}
      </Box><Title text="" /><Panel x={170} y={30} w={330} h={120} title="Home · your duties"><span style={{ display: "flex", gap: 4 }}>{["M", "M", "A", "N", "OFF", "OFF", "M"].map((c, i) => <Chip key={i} code={c} w={36} h={24} small />)}</span></Panel></>),
      F(2, [80, 65], <><Box x={16} y={16} w={130} h={270} style={{ borderRadius: 18, background: INK, padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
        {["Home", "Rota", "Non-official", "Duty Codes", "Staff", "Leave", "Reports"].map((t, i) => <span key={t} style={{ fontSize: 10.5, fontWeight: 700, color: i === 1 ? INK : "#CDEBF4", background: i === 1 ? "#E4F2F8" : "transparent", borderRadius: 8, padding: "4px 8px" }}>{t}</span>)}
      </Box><Panel x={170} y={30} w={330} h={150} title="Rota · Emergency Room"><span style={{ display: "flex", gap: 4 }}>{["M", "A", "N", "OFF", "M", "A", "N"].map((c, i) => <Chip key={i} code={c} w={36} h={24} small />)}</span><span style={{ display: "flex", gap: 4 }}>{["A", "OFF", "M", "M", "A", "N", "N"].map((c, i) => <Chip key={i} code={c} w={36} h={24} small />)}</span></Panel></>, { tap: true }),
      F(3, [80, 123], <><Box x={16} y={16} w={130} h={270} style={{ borderRadius: 18, background: INK, padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
        {["Home", "Rota", "Non-official", "Duty Codes", "Staff", "Leave", "Reports"].map((t, i) => <span key={t} style={{ fontSize: 10.5, fontWeight: 700, color: i === 3 ? INK : "#CDEBF4", background: i === 3 ? "#E4F2F8" : "transparent", borderRadius: 8, padding: "4px 8px" }}>{t}</span>)}
      </Box><Panel x={170} y={30} w={330} h={120} title="Duty Codes"><span style={{ display: "flex", gap: 6 }}>{["M", "A", "N", "OFF", "SL", "AL"].map((c) => <Chip key={c} code={c} w={40} h={24} small />)}</span></Panel></>, { tap: true, ms: 2000 }),
    ],
  },
  {
    id: "invite", group: 0, title: "Invite your staff", short: "Add an email, press Invite, send the link on WhatsApp.", open: "staff", openLabel: "Open Staff",
    steps: ["On Staff, type the person's email on their row.", "Press Invite, choose Employee (view only) or Manager (can edit), then Create invite link.", "Press Copy link and send it to them, for example on WhatsApp. It works once, only for that email, for 14 days.", "They open the link, sign in with that email and press Accept invitation. Their duties then show on their Home."],
    tips: ["Only the department's owner can invite people.", "Removing an email does not remove access. Do that in Members."],
    demo: (() => {
      const LINK = "https://easydutyrota.com/?invite=7f3c9a2e41";
      const table = (email, caret, pressed) => (
        <Panel x={16} y={50} w={488} h={96} title="Staff">
          {[["Aisha", email, caret], ["Hana", "hana@mail.com", false]].map(([n, e, c], i) => (
            <span key={n} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 11, height: 24 }}>
              <b style={{ width: 70 }}>{n}</b>
              <span style={{ width: 230, height: 22, display: "flex", alignItems: "center", padding: "0 8px", borderRadius: 7, border: "1px solid #C9DDE5", color: e ? INK : "#8AA3AB" }}>{e || "Email"}{c && <span style={{ width: 1, height: 11, background: INK, marginLeft: 1, animation: "hc-blink 1s infinite" }} />}</span>
              <span style={{ marginLeft: "auto", width: 86, height: 22, borderRadius: 999, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700,
                background: i === 0 ? TEAL : "#EAF6F3", color: i === 0 ? "#FFFFFF" : "#12655C", transform: i === 0 && pressed ? "scale(0.93)" : "none" }}>{i === 0 ? "Invite" : "Joined ✓"}</span>
            </span>
          ))}
        </Panel>
      );
      const dialog = (role, linkShown, copied) => (
        <Panel x={90} y={40} w={340} h={220} title="Invite Aisha">
          {!linkShown ? (<>
            <span style={{ fontSize: 10.5, color: SOFT }}>aisha@mail.com</span>
            <span style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 10.5, fontWeight: 700 }}>
              <Radio on={role === "employee"}>Employee · can see the rota and their own duties</Radio>
              <Radio on={role === "manager"}>Manager · can make changes</Radio>
            </span>
          </>) : (<>
            <span style={{ fontSize: 10.5, color: SOFT, lineHeight: 1.45 }}>Send this link to <b>Aisha</b> on WhatsApp. It works once, only for aisha@mail.com, and expires in 14 days.</span>
            <span style={{ fontFamily: "ui-monospace, monospace", fontSize: 10, padding: "7px 9px", borderRadius: 8, background: "#F4F9FB", border: "1px solid #E1EDF2", color: INK }}>{LINK}</span>
            {copied && <span style={{ fontSize: 10.5, fontWeight: 700, color: "#12655C" }}>✓ Copied — now paste it to them</span>}
          </>)}
        </Panel>
      );
      const chat = (draft, sent, reply) => (
        <Box x={130} y={8} w={260} h={284} style={{ borderRadius: 22, overflow: "hidden", background: "#EFE7DD", border: "3px solid #1D2B30", boxShadow: "0 10px 26px rgba(0,0,0,0.2)" }}>
          <Box x={0} y={0} w={254} h={40} style={{ background: "#0B6A5B", color: "#FFFFFF", display: "flex", alignItems: "center", gap: 8, padding: "0 12px", fontSize: 12, fontWeight: 700 }}>
            <span style={{ width: 24, height: 24, borderRadius: 999, background: "#BFE3D9", color: "#0B6A5B", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11 }}>A</span>Aisha
          </Box>
          {sent && <Box x={44} y={56} w={200} h={78} style={{ borderRadius: "12px 4px 12px 12px", background: "#D9FDD3", padding: "7px 9px", fontSize: 10, color: "#1D2B30", lineHeight: 1.4, animation: "hc-in .25s ease" }}>
            Hi Aisha, here is your link for our duty rota:<br /><span style={{ color: "#1F6FB2", textDecoration: "underline", wordBreak: "break-all" }}>{LINK}</span>
            <span style={{ display: "block", textAlign: "right", fontSize: 8, color: "#5B7A70" }}>10:42 ✓✓</span></Box>}
          {reply && <Box x={10} y={146} w={170} h={40} style={{ borderRadius: "4px 12px 12px 12px", background: "#FFFFFF", padding: "7px 9px", fontSize: 10, color: "#1D2B30", lineHeight: 1.4, animation: "hc-in .25s ease" }}>
            Joined! I can see my duties now 👍<span style={{ display: "block", textAlign: "right", fontSize: 8, color: "#8A9A95" }}>10:45</span></Box>}
          <Box x={8} y={236} w={200} h={34} style={{ borderRadius: 999, background: "#FFFFFF", fontSize: 9.5, color: draft ? "#1D2B30" : "#8A9A95", display: "flex", alignItems: "center", padding: "0 12px", whiteSpace: "nowrap", overflow: "hidden" }}>{draft ? "Hi Aisha, here is your link for our duty…" : "Message"}</Box>
          <Box x={214} y={236} w={34} h={34} style={{ borderRadius: 999, background: "#0B6A5B", color: "#FFFFFF", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13 }}>➤</Box>
        </Box>
      );
      return [
        F(1, [200, 92], <><Title text="Staff" />{table("aisha@ma", true)}</>, { tap: true, ms: 900 }),
        F(1, [200, 92], <><Title text="Staff" />{table("aisha@mail.com", true)}</>, { ms: 1000 }),
        F(2, [449, 92], <><Title text="Staff" />{table("aisha@mail.com", false, true)}</>, { tap: true }),
        F(2, [124, 93], <><Title text="Staff" />{table("aisha@mail.com")}{dialog("employee")}<Btn x={260} y={216} w={150} label="Create invite link" /></>, { tap: true }),
        F(2, btnXY(260, 216, 150), <><Title text="Staff" />{table("aisha@mail.com")}{dialog("employee")}<Btn x={260} y={216} w={150} label="Create invite link" pressed /></>, { tap: true }),
        F(3, btnXY(260, 216, 150), <><Title text="Staff" />{dialog("employee", true)}<Btn x={260} y={216} w={150} label="⧉ Copy link" pressed /></>, { tap: true }),
        F(3, btnXY(260, 216, 150), <><Title text="Staff" />{dialog("employee", true, true)}<Btn x={260} y={216} w={150} label="✓ Copied" kind="soft" /></>, { ms: 1200 }),
        F(3, [361, 261], <>{chat(true, false)}</>, { tap: true }),
        F(3, [361, 261], <>{chat(false, true)}</>, { ms: 1500 }),
        F(4, [120, 170], <>{chat(false, true, true)}</>, { ms: 1600 }),
        F(4, [440, 230], <><Title text="Aisha's phone · Home" /><Panel x={16} y={50} w={488} h={92} title="Your duties this week">
          <span style={{ display: "flex", gap: 6 }}>{["M", "M", "A", "A", "N", "OFF", "OFF"].map((c, i) => <span key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, fontSize: 8.5, color: SOFT, fontWeight: 700 }}>{DAYS[i]}<Chip code={c} w={52} h={24} small /></span>)}</span></Panel>
          <Panel x={16} y={154} w={240} h={70} title="Your shared departments"><span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700 }}>Emergency Room<span style={{ fontSize: 9, borderRadius: 999, padding: "1px 7px", border: "1px solid #C9DDE5" }}>Employee</span></span><span style={{ fontSize: 9.5, color: SOFT }}>View only</span></Panel></>, { ms: 2600 }),
      ];
    })(),
  },
  {
    id: "depts", group: 0, title: "Switch or add departments", short: "Several wards under one login.",
    steps: ["Tap the department button at the top left.", "Tap another department to open its rota.", "Add department makes a new rota with its own staff, codes and settings."],
    tips: ["Departments never mix: staff, codes and reports stay separate."],
    demo: [
      F(1, [80, 30], <><Btn x={16} y={14} w={150} label="Emergency Room ▾" kind="soft" /></>, { tap: true }),
      F(2, [90, 108], <><Btn x={16} y={14} w={150} label="Emergency Room ▾" kind="soft" /><Panel x={16} y={50} w={200} h={130} title="Your departments">
        {["Emergency Room", "Medical Ward", "Children's Ward"].map((t, i) => <span key={t} style={{ fontSize: 11, fontWeight: 700, padding: "3px 6px", borderRadius: 6, background: i === 1 ? "#E3F2F7" : "transparent" }}>{t}</span>)}</Panel></>, { tap: true }),
      F(3, [110, 196], <><Btn x={16} y={14} w={150} label="Medical Ward ▾" kind="soft" /><Panel x={16} y={50} w={200} h={130} title="Your departments">
        {["Emergency Room", "Medical Ward", "Children's Ward"].map((t) => <span key={t} style={{ fontSize: 11, fontWeight: 700, padding: "3px 6px" }}>{t}</span>)}</Panel><Btn x={40} y={182} w={150} label="+ Add department" kind="plain" /></>, { tap: true, ms: 2000 }),
    ],
  },
  {
    id: "shared", group: 0, title: "Shared departments", short: "Departments someone else owns show on your Home.",
    steps: ["When someone invites you, open their link, sign in and press Accept invitation.", "On Home, look under Your shared departments. Each one shows your role: Manager, or Employee (view only).", "Tap a department to open it. Managers can change the rota; employees can look at it.", "Your own duties from every department show together on your Home calendar."],
    tips: ["The owner's plan covers a shared department, so you don't need a plan of your own for it.", "Departments you own are listed separately, under Your departments."],
    demo: (() => {
      const card = (x, y, name, badge, sub, ring, owner) => (
        <Box x={x} y={y} w={150} h={52} style={{ borderRadius: 14, background: "rgba(255,255,255,0.9)", border: "1px solid #E1EDF2", padding: "8px 10px", display: "flex", flexDirection: "column", gap: 3, boxShadow: ring ? `0 0 0 3px ${TEAL}` : "0 4px 12px rgba(14,58,71,0.08)" }}>
          <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4, fontSize: 11, fontWeight: 800, color: INK }}>{name}
            <span style={{ fontSize: 8.5, fontWeight: 700, borderRadius: 999, padding: "1px 6px", background: owner ? TEAL : "#FFFFFF", color: owner ? "#FFFFFF" : INK, border: owner ? "none" : "1px solid #C9DDE5" }}>{badge}</span></span>
          {sub && <span style={{ fontSize: 9, color: SOFT }}>{sub}</span>}
        </Box>
      );
      const home = (ring) => (<>
        <Title text="Home" />
        <Box x={16} y={44} w={300} h={16} style={{ fontFamily: H, fontSize: 12, fontWeight: 800, color: INK }}>Your departments</Box>
        {card(16, 64, "Emergency Room", "Owner", "", false, true)}
        <Box x={16} y={130} w={400} h={30} style={{ display: "flex", flexDirection: "column" }}><span style={{ fontFamily: H, fontSize: 12, fontWeight: 800, color: INK }}>Your shared departments</span><span style={{ fontSize: 9.5, color: SOFT }}>Owned by someone else and shared with you</span></Box>
        {card(16, 166, "Medical Ward", "Manager", "", ring)}
        {card(176, 166, "Children's Ward", "Employee", "View only")}
      </>);
      return [
        F(1, btnXY(150, 196, 220), <><Title text="Join Medical Ward" /><Panel x={130} y={50} w={260} h={130}><span style={{ fontSize: 11, lineHeight: 1.5 }}>You've been invited to join <b>Medical Ward</b> as a manager, signed in as <b>hana@mail.com</b>.</span></Panel>
          <Btn x={150} y={196} w={220} label="Accept invitation" pressed /></>, { tap: true, ms: 1800 }),
        F(2, [90, 150], home(false), { ms: 2000 }),
        F(3, [90, 192], home(true), { tap: true }),
        F(3, [300, 26], <><Title text="Medical Ward" sub="Shared with you · Manager" /><Rota rows={baseRows()} /></>, { ms: 1800 }),
        F(4, [300, 120], <><Title text="Home · your duties" /><Panel x={16} y={50} w={488} h={110} title="This week, from every department">
          <span style={{ display: "flex", gap: 6 }}>{["M", "A", "A", "N", "OFF", "M", "M"].map((c, i) => <span key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, fontSize: 8.5, color: SOFT, fontWeight: 700 }}>{DAYS[i]}<Chip code={c} w={52} h={24} small /><span style={{ fontSize: 7.5 }}>{i < 3 ? "Emergency" : c === "OFF" ? "" : "Medical"}</span></span>)}</span></Panel></>, { ms: 2600 }),
      ];
    })(),
  },
  {
    id: "fill", group: 1, title: "Fill in duties", short: "Tap a cell, pick a code. Typing works too.", open: "rota", openLabel: "Open the Rota",
    steps: ["Tap a cell on the Rota.", "Tap a colour chip, or type a letter or two (like n) and press Enter.", "The duty is saved straight away. Use the arrows to move between weeks.", "Picked the wrong one? Press Undo at the top, or Ctrl+Z, and it goes back."],
    tips: ["Weekly or Monthly: switch with the buttons at the top left.", "The coverage rows at the bottom count staff on each shift."],
    demo: (() => {
      const at = pickNear(2, 2, {});
      const undo = (p) => <Btn x={430} y={10} w={74} label="↶ Undo" kind="plain" pressed={p} />;
      return [
        F(1, rotaXY(2, 2), <><Title text="Rota" sub="6 – 12 Dec" />{undo()}<Rota rows={setCell(baseRows(), 2, 2, "")} mark={{ "2,2": "ring" }} /></>, { tap: true }),
        F(2, pickerXY(at, {}, "N"), <><Title text="Rota" sub="6 – 12 Dec" />{undo()}<Rota rows={setCell(baseRows(), 2, 2, "")} mark={{ "2,2": "ring" }} /><Picker at={at} hi="N" /></>, { tap: true }),
        F(3, rotaXY(2, 2), <><Title text="Rota" sub="6 – 12 Dec" />{undo()}<Rota rows={setCell(baseRows(), 2, 2, "N")} /><Toast text="Saved · Ravi, Tuesday: N" /></>, { ms: 1700 }),
        F(4, rotaXY(2, 2), <><Title text="Rota" sub="6 – 12 Dec" />{undo()}<Rota rows={setCell(baseRows(), 2, 2, "A")} mark={{ "2,2": "ring" }} /><Toast text="Oops: A went in by mistake" /></>, { ms: 1500 }),
        F(4, btnXY(430, 10, 74), <><Title text="Rota" sub="6 – 12 Dec" />{undo(true)}<Rota rows={setCell(baseRows(), 2, 2, "A")} mark={{ "2,2": "ring" }} /></>, { tap: true }),
        F(4, btnXY(430, 10, 74), <><Title text="Rota" sub="6 – 12 Dec" />{undo()}<Rota rows={setCell(baseRows(), 2, 2, "N")} mark={{ "2,2": "ring" }} /><Toast text="Undone · back to N" /></>, { ms: 2200 }),
      ];
    })(),
  },
  {
    id: "actions", group: 1, title: "The Actions menu", short: "Copy a week or month, copy or swap people, repeat a pattern.", open: "rota", openLabel: "Open the Rota",
    steps: ["On the Rota, press Actions.", "Choose one: Copy a week to…, Copy a month, Copy one person's duties, Swap two people, or Repeat a pattern.", "Pick the dates and people, then press Preview. Every duty it will add is outlined.", "Press Apply. One Undo takes the whole action back."],
    tips: ["Leave is never copied or written over.", "You choose whether days that already have a duty are kept or replaced."],
    demo: (() => {
      const MENU = ["Copy a week to…", "Copy a month", "Copy one person's duties", "Swap two people", "Repeat a pattern"];
      const NEXT = ["Sun 13", "Mon 14", "Tue 15", "Wed 16", "Thu 17", "Fri 18", "Sat 19"];
      const act = <Btn x={400} y={10} w={104} label="⚡ Actions" kind="soft" />;
      const form = (
        <Panel x={110} y={44} w={300} h={176} title="Copy a week to…">
          <Field label="Week to copy" value="6 – 12 Dec" />
          <span style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 10.5, fontWeight: 700 }}>
            <Radio on>Next week <span style={{ color: SOFT, fontWeight: 600 }}>· 13 – 19 Dec</span></Radio>
            <Radio>The next 4 weeks</Radio><Radio>Dates I choose</Radio>
          </span>
        </Panel>
      );
      return [
        F(1, btnXY(400, 10, 104), <><Title text="Rota" sub="6 – 12 Dec" />{act}<Rota rows={baseRows()} /></>, { tap: true }),
        F(2, listXY([290, 44], 214, 0, "Actions"), <><Title text="Rota" sub="6 – 12 Dec" />{act}<Rota rows={baseRows()} /><List at={[290, 44]} w={214} title="Actions" items={MENU} hi={0} /></>, { tap: true }),
        F(3, btnXY(300, 228, 110), <><Title text="Rota" sub="6 – 12 Dec" /><Rota rows={baseRows()} />{form}<Btn x={300} y={228} w={110} label="Preview" pressed /></>, { tap: true }),
        F(3, [300, 150], <><Title text="Preview · next week" sub="28 duties outlined will be added" /><Rota rows={baseRows()} days={NEXT} allNew /><Btn x={330} y={236} w={174} label="Apply 28 duties" /></>, { ms: 2000 }),
        F(4, btnXY(330, 236, 174), <><Title text="Preview · next week" sub="28 duties outlined will be added" /><Rota rows={baseRows()} days={NEXT} allNew /><Btn x={330} y={236} w={174} label="Apply 28 duties" pressed /></>, { tap: true }),
        F(4, btnXY(330, 236, 174), <><Title text="Rota" sub="13 – 19 Dec" /><Rota rows={baseRows()} days={NEXT} /><Toast text="28 duties copied. Undo takes them all back." /></>, { ms: 2400 }),
      ];
    })(),
  },
  {
    id: "repeat", group: 1, title: "Repeat a weekly schedule", short: "Copy one week forward, or repeat one person's pattern.", open: "rota", openLabel: "Open the Rota",
    steps: ["Fill in one week the way you want it.", "Press Actions, then Copy a week to…", "Tap Week to copy and pick any day in that week from the calendar. Then choose Next week, The next N weeks, or Dates I choose, and press Preview.", "Check the outlined duties and press Apply. For one person's cycle, such as M M A A N N OFF OFF, use Actions → Repeat a pattern."],
    tips: ["Leave is never copied or written over, and you choose whether days that already have a duty are kept or replaced.", "One Undo takes the whole copy back."],
    demo: (() => {
      const act = <Btn x={400} y={10} w={104} label="⚡ Actions" kind="soft" />;
      const form = (wk, n) => (
        <Panel x={110} y={44} w={300} h={186} title="Copy a week to…">
          <Field label="Week to copy (choose any day in it)" value={<span style={{ display: "flex", width: "100%", justifyContent: "space-between" }}>{wk}<span>📅</span></span>} />
          <span style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 10.5, fontWeight: 700 }}>
            <Radio on={!n}>Next week</Radio>
            <Radio on={!!n}>The next <span style={{ border: "1px solid #C9DDE5", borderRadius: 5, padding: "0 5px" }}>{n || 2}</span> weeks {n ? <span style={{ color: SOFT, fontWeight: 600 }}>· to 9 Jan</span> : null}</Radio>
            <Radio>Dates I choose</Radio>
            <Tick on>Keep days that already have a duty</Tick>
          </span>
        </Panel>
      );
      const cal = [210, 112];
      return [
        F(1, [250, 150], <><Title text="Rota" sub="6 – 12 Dec · filled in" /><Rota rows={baseRows()} /></>, { ms: 1600 }),
        F(2, listXY([290, 44], 214, 0, "Actions"), <><Title text="Rota" />{act}<Rota rows={baseRows()} /><List at={[290, 44]} w={214} title="Actions" items={["Copy a week to…", "Copy a month", "Copy one person's duties", "Swap two people", "Repeat a pattern"]} hi={0} /></>, { tap: true }),
        F(3, [260, 98], <><Title text="Rota" />{form("Choose a date", 0)}</>, { tap: true }),
        F(3, miniXY(cal, 8), <><Title text="Rota" />{form("Choose a date", 0)}<MiniCal at={cal} week={1} pick={8} /></>, { tap: true, ms: 1700 }),
        F(3, [130, 148], <><Title text="Rota" />{form("Week of 6 – 12 Dec", 0)}</>, { tap: true }),
        F(3, btnXY(300, 238, 110), <><Title text="Rota" />{form("Week of 6 – 12 Dec", 4)}<Btn x={300} y={238} w={110} label="Preview" pressed /></>, { tap: true }),
        F(4, btnXY(330, 236, 174), <><Title text="Preview · 13 Dec – 9 Jan" sub="week 1 of 4" /><Rota rows={baseRows()} days={["Sun 13", "Mon 14", "Tue 15", "Wed 16", "Thu 17", "Fri 18", "Sat 19"]} allNew /><Btn x={330} y={236} w={174} label="Apply 112 duties" pressed /></>, { tap: true, ms: 1800 }),
        F(4, btnXY(330, 236, 174), <><Title text="Rota" sub="13 – 19 Dec" /><Rota rows={baseRows()} days={["Sun 13", "Mon 14", "Tue 15", "Wed 16", "Thu 17", "Fri 18", "Sat 19"]} /><Toast text="Copied to the next 4 weeks" /></>, { ms: 2400 }),
      ];
    })(),
  },
  {
    id: "clear", group: 1, title: "Clear duties", short: "Empty a range of days, for everyone or one person.", open: "rota", openLabel: "Open the Rota",
    steps: ["On the Rota, press the eraser button, Clear duties, in the toolbar.", "Choose From and To dates, and Everyone or one person.", "Tick Also remove notes on those days if you want notes gone too.", "Check the count it shows, then press Clear. One Undo puts it all back."],
    tips: ["Leave periods are never cleared.", "To clear a single cell, tap it and choose — in the picker."],
    demo: (() => {
      const NEXT = ["Sun 13", "Mon 14", "Tue 15", "Wed 16", "Thu 17", "Fri 18", "Sat 19"];
      const form = (notes) => (
        <Panel x={70} y={50} w={380} h={160} title="Clear duties"><span style={{ display: "flex", gap: 8 }}><Field label="From" value="13 Dec" /><Field label="To" value="19 Dec" /><Field label="For" value="Everyone ▾" /></span>
          <Tick on={notes}>Also remove notes on those days</Tick>
          <span style={{ fontSize: 10.5, color: SOFT }}>28 duties{notes ? " and 2 notes" : ""} will be cleared. Leave periods are kept.</span></Panel>
      );
      return [
        F(1, btnXY(400, 10, 104), <><Title text="Rota" sub="13 – 19 Dec" /><Btn x={400} y={10} w={104} label="⌫ Clear" kind="plain" pressed /><Rota rows={baseRows()} days={NEXT} /></>, { tap: true }),
        F(2, [250, 118], <><Title text="Rota" sub="13 – 19 Dec" />{form(false)}</>, { ms: 1900 }),
        F(3, [88, 130], <><Title text="Rota" sub="13 – 19 Dec" />{form(true)}</>, { tap: true }),
        F(4, btnXY(80, 222, 90), <><Title text="Rota" sub="13 – 19 Dec" />{form(true)}<Btn x={80} y={222} w={90} label="⌫ Clear" kind="danger" pressed /></>, { tap: true }),
        F(4, btnXY(80, 222, 90), <><Title text="Rota" sub="13 – 19 Dec" /><Rota rows={baseRows().map((r) => [r[0], "", "", "", "", "", "", ""])} days={NEXT} /><Toast text="Cleared. Undo puts it back." /></>, { ms: 2200 }),
      ];
    })(),
  },
  {
    id: "notes", group: 1, title: "Add a note to a duty", short: "“Left after 4 hours”, “swapped with Mei”.", open: "rota", openLabel: "Open the Rota",
    steps: ["Tap the cell on the Rota.", "In the picker, tap + Note.", "Type the note and save it.", "A small blue dot marks the cell. Hover or tap it to read the note; notes also print on the rota."],
    tips: ["Clear duties, in the Rota's toolbar, can remove notes too if you tick it."],
    demo: (() => {
      const at = pickNear(0, 1, {});
      return [
        F(1, rotaXY(0, 1), <><Title text="Rota" /><Rota rows={baseRows()} mark={{ "0,1": "ring" }} /></>, { tap: true }),
        F(2, pickerXY(at, {}, "+ Note"), <><Title text="Rota" /><Rota rows={baseRows()} mark={{ "0,1": "ring" }} /><Picker at={at} hi="+ Note" /></>, { tap: true }),
        F(3, btnXY(at[0] + 120, at[1] + 96, 100), <><Title text="Rota" /><Rota rows={baseRows()} mark={{ "0,1": "ring" }} /><Panel x={at[0]} y={at[1]} w={PK_W} h={132} title="Note · Aisha, Mon 7"><Field value="Left after 4 hours" caret /></Panel><Btn x={at[0] + 120} y={at[1] + 96} w={100} label="Save note" pressed /></>, { tap: true, ms: 1900 }),
        F(4, rotaXY(0, 1), <><Title text="Rota" /><Rota rows={baseRows()} mark={{ "0,1": "note" }} /><Panel x={RX + NAME_W + 2 * CW} y={RY + 20} w={150} h={46}><span style={{ fontSize: 10.5, fontWeight: 600 }}>Left after 4 hours</span></Panel><Toast text="Note saved · Aisha, Monday" /></>, { ms: 2400 }),
      ];
    })(),
  },
  {
    id: "breaks", group: 1, title: "Add a break time", short: "A break for one person on one day.", open: "rota", openLabel: "Open the Rota",
    steps: ["Tap the cell on the Rota.", "In the picker, tap + Break.", "Choose the break's start and end, such as 12:00 to 13:00.", "The break shows inside the cell, under the duty, with a small cup. It prints on exports, and staff see it on Home."],
    tips: ["To give several people the same duty and break, use Copy and Paste."],
    demo: (() => {
      const rows = (v) => [["Aisha", "M", v, "A", "A", "N", "OFF"], ["Hana", "A", "OFF", "M", "M", "A", "N"]];
      const at = pickNearBig(0, 1, {});
      return [
        F(1, bigXY(0, 1), <><Title text="Rota" /><BigRota rows={rows("M")} ring="0,1" /></>, { tap: true }),
        F(2, pickerXY(at, {}, "+ Break"), <><Title text="Rota" /><BigRota rows={rows("M")} ring="0,1" /><Picker at={at} hi="+ Break" /></>, { tap: true }),
        F(3, btnXY(at[0] + 120, at[1] + 96, 100), <><Title text="Rota" /><BigRota rows={rows("M")} ring="0,1" /><Panel x={at[0]} y={at[1]} w={PK_W} h={132} title="Break"><span style={{ display: "flex", gap: 8 }}><Field label="Start" value="12:00" /><Field label="End" value="13:00" /></span></Panel><Btn x={at[0] + 120} y={at[1] + 96} w={100} label="Save break" pressed /></>, { tap: true, ms: 1900 }),
        F(4, bigXY(0, 1), <><Title text="Rota" /><BigRota rows={rows("M||12:00–13:00")} ring="0,1" /><Toast text="Break saved · it shows inside the cell" /></>, { ms: 2600 }),
      ];
    })(),
  },
  {
    id: "copypaste", group: 1, title: "Copy and paste duties", short: "Give the same duty and break to others quickly.", open: "rota", openLabel: "Open the Rota",
    steps: ["Tap a cell that has the duty you want, then tap Copy in the picker.", "Tap another cell, then Paste. The duty, its post and its break go in.", "Paste into as many cells as you like. Each paste can be undone."],
    tips: ["For a whole week or month, use Actions instead."],
    demo: (() => {
      const blank = setCell(setCell(baseRows(), 3, 4, ""), 1, 6, "");
      const a1 = pickNear(0, 0, {}), o2 = { paste: "M" }, a2 = pickNear(3, 4, o2), a3 = pickNear(1, 6, o2);
      return [
        F(1, rotaXY(0, 0), <><Title text="Rota" /><Rota rows={blank} mark={{ "0,0": "ring" }} /></>, { tap: true }),
        F(1, pickerXY(a1, {}, "Copy"), <><Title text="Rota" /><Rota rows={blank} mark={{ "0,0": "ring" }} /><Picker at={a1} hi="Copy" /></>, { tap: true }),
        F(2, rotaXY(3, 4), <><Title text="Rota" /><Rota rows={blank} mark={{ "3,4": "ring" }} /><Toast text="Copied: M" y={264} /></>, { tap: true }),
        F(2, pickerXY(a2, o2, "Paste"), <><Title text="Rota" /><Rota rows={blank} mark={{ "3,4": "ring" }} /><Picker at={a2} o={o2} hi="Paste" /></>, { tap: true }),
        F(2, rotaXY(3, 4), <><Title text="Rota" /><Rota rows={setCell(blank, 3, 4, "M")} mark={{ "3,4": "ring" }} /><Toast text="Pasted M · Mei, Thursday" /></>, { ms: 1600 }),
        F(3, rotaXY(1, 6), <><Title text="Rota" /><Rota rows={setCell(blank, 3, 4, "M")} mark={{ "1,6": "ring" }} /></>, { tap: true }),
        F(3, pickerXY(a3, o2, "Paste"), <><Title text="Rota" /><Rota rows={setCell(blank, 3, 4, "M")} mark={{ "1,6": "ring" }} /><Picker at={a3} o={o2} hi="Paste" /></>, { tap: true }),
        F(3, rotaXY(1, 6), <><Title text="Rota" /><Rota rows={setCell(setCell(blank, 3, 4, "M"), 1, 6, "M")} mark={{ "1,6": "ring" }} /><Toast text="Pasted M · Hana, Saturday" /></>, { ms: 2200 }),
      ];
    })(),
  },
  {
    id: "exchange", group: 1, title: "Record a changed duty", short: "Mark it first, then change the duty.", open: "rota", openLabel: "Open the Rota",
    steps: ["Tap the cell that is about to change. Here Hana's Thursday is A (Afternoon).", "In the picker, tap Mark as changed.", "Choose who asked: Requested by staff or Changed by manager.", "Tap the cell again and pick the new duty, here N (Night).", "The cell now shows N with a small ⇄ icon, and staff see “Exchanged” on their Home calendar."],
    tips: ["Mark first: the duty in the cell when you mark it is saved as the original.", "See original rota, at the top of the Rota, shows the rota before any changes."],
    demo: (() => {
      const at = pickNear(1, 4, {});
      const who = [at[0], at[1] + 20];
      return [
        F(1, rotaXY(1, 4), <><Title text="Rota" /><Rota rows={baseRows()} mark={{ "1,4": "ring" }} /></>, { tap: true }),
        F(2, pickerXY(at, {}, "Mark as changed"), <><Title text="Rota" /><Rota rows={baseRows()} mark={{ "1,4": "ring" }} /><Picker at={at} hi="Mark as changed" /></>, { tap: true }),
        F(3, listXY(who, PK_W, 0, "Duty changed from original", "A is kept as the original"), <><Title text="Rota" /><Rota rows={baseRows()} mark={{ "1,4": "ring" }} />
          <List at={who} w={PK_W} title="Duty changed from original" sub="A is kept as the original" hi={0} items={[<span style={{ color: "#2F6DB5" }}>👤 Requested by staff</span>, <span style={{ color: "#A5731B" }}>💼 Changed by manager</span>, <span style={{ color: SOFT }}>Back</span>]} /></>, { tap: true }),
        F(4, rotaXY(1, 4), <><Title text="Rota" /><Rota rows={baseRows()} mark={{ "1,4": "swapring" }} /><Toast text="Marked · now change the duty" y={264} /></>, { tap: true }),
        F(4, pickerXY(at, {}, "N"), <><Title text="Rota" /><Rota rows={baseRows()} mark={{ "1,4": "swapring" }} /><Picker at={at} hi="N" /></>, { tap: true }),
        F(5, rotaXY(1, 4), <><Title text="Rota" /><Rota rows={setCell(baseRows(), 1, 4, "N")} mark={{ "1,4": "swapring" }} />
          <Panel x={250} y={214} w={254} h={64}><span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700 }}>Hana · Thu 10 <Chip code="A" w={30} h={20} small /> → <Chip code="N" w={30} h={20} small /></span><span style={{ fontSize: 10, color: "#2F6DB5", fontWeight: 700 }}>⇄ Exchanged · requested by staff</span></Panel></>, { ms: 2800 }),
      ];
    })(),
  },
  {
    id: "import", group: 1, title: "Import last month from Excel", short: "No retyping. Preview before anything is saved.", open: "rota", openLabel: "Open the Rota",
    steps: ["On the Rota, press Import a roster.", "Choose your Excel (.xlsx) or CSV file. It is read on your own device.", "Check the preview and answer its questions: new names, unknown codes, keep or replace.", "Press Add. One Undo takes the whole import back."],
    tips: ["Importing past months helps Smart Roster share nights and weekends fairly."],
    demo: [
      F(1, [440, 26], <><Title text="Rota" /><Btn x={380} y={10} w={124} label="Import a roster" kind="soft" /><Rota rows={baseRows().map((r) => [r[0], "", "", "", "", "", "", ""])} /></>, { tap: true }),
      F(2, [260, 150], <><Title text="Import a roster" /><Panel x={130} y={80} w={260} h={120} title="Choose a file"><span style={{ height: 50, border: "2px dashed #C9DDE5", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 700, color: TEAL }}>November rota.xlsx</span></Panel></>, { tap: true }),
      F(3, [430, 241], <><Title text="Preview" sub="28 duties found · 1 new name" /><Rota rows={baseRows()} days={["Sun 1", "Mon 2", "Tue 3", "Wed 4", "Thu 5", "Fri 6", "Sat 7"]} /><Btn x={380} y={226} w={120} label="Add to rota" /></>, { tap: true, ms: 1800 }),
      F(4, [430, 241], <><Title text="Rota" /><Rota rows={baseRows()} days={["Sun 1", "Mon 2", "Tue 3", "Wed 4", "Thu 5", "Fri 6", "Sat 7"]} /><Toast text="Imported. Undo takes it all back." /></>, { ms: 2200 }),
    ],
  },
  {
    id: "oncall", group: 1, title: "The On-call row", short: "Who is on call each day.", open: "rota", openLabel: "Open the Rota",
    steps: ["Scroll to the On-call row under your staff.", "Tap the day's cell and pick who is on call. Choose — if nobody is.", "Someone can be on call and still have a normal duty that day. On-call is counted on its own in Insights."],
    tips: ["When you export, untick On-call row if you don't want it printed."],
    demo: (() => {
      const OY = RY + 20 + 3 * CH;
      const ocXY = (c) => [RX + NAME_W + c * CW + CW / 2, OY + 3 + 13];
      const row = (vals, ring) => (
        <Box x={RX} y={OY} w={NAME_W + 7 * CW} h={32}>
          <Box x={0} y={0} w={NAME_W} h={32} style={{ fontSize: 10.5, fontWeight: 800, color: "#A5731B", display: "flex", alignItems: "center" }}>On-call</Box>
          {vals.map((v, c) => <Box key={c} x={NAME_W + c * CW + 3} y={3} w={CW - 6} h={26} style={{ borderRadius: 7, background: "#FDF8EE", border: "1px solid #E7D9B8", fontSize: 9.5, fontWeight: 700, color: v ? INK : "#B9A57A",
            display: "flex", alignItems: "center", justifyContent: "center", boxShadow: ring === c ? `0 0 0 3px ${TEAL}` : "none" }}>{v || "—"}</Box>)}
        </Box>
      );
      const rows = baseRows().slice(0, 3);
      const empty = ["", "", "", "", "", "", ""];
      const dd = [RX + NAME_W + 2 * CW + CW + 4, OY - 96];
      return [
        F(1, [60, OY + 16], <><Title text="Rota" sub="the On-call row is under your staff" /><Rota rows={rows} />{row(empty)}</>, { ms: 1700 }),
        F(2, ocXY(2), <><Title text="Rota" /><Rota rows={rows} />{row(["Hana", "", "", "", "", "", ""], 2)}</>, { tap: true }),
        F(2, listXY(dd, 90, 2), <><Title text="Rota" /><Rota rows={rows} />{row(["Hana", "", "", "", "", "", ""], 2)}<List at={dd} w={90} items={["—", "Aisha", "Ravi", "Hana"]} hi={2} /></>, { tap: true }),
        F(3, ocXY(2), <><Title text="Rota" /><Rota rows={rows} mark={{ "2,2": "ring" }} />{row(["Hana", "", "Ravi", "", "", "", ""], 2)}
          <Panel x={300} y={232} w={204} h={50}><span style={{ fontSize: 10.5, fontWeight: 700 }}>Ravi: OFF, and on call on Tue 8</span></Panel></>, { ms: 2600 }),
      ];
    })(),
  },
  {
    id: "posts", group: 1, title: "Posts", short: "Where someone is stationed: D — Front Gate.", open: "codes", openLabel: "Open Duty Codes",
    steps: ["In Settings, under Posts, tick Use posts on this rota.", "On Duty Codes, add your posts, such as Front Gate or Reception.", "On the Rota, tap a cell and pick the duty. The post list opens straight after: pick the post, or No post.", "The post shows inside the cell, under the duty, and on exports."],
    tips: ["Posts come from a fixed list, so “Front Gate” is always spelled the same and counts add up.", "Already has a duty? Tap the cell and use + Add post. A break, if added, shows under the post."],
    demo: (() => {
      const rows = (v) => [["Adam", "D|Reception", v, "N|Reception", "N|Reception", "OFF", "OFF"], ["Ali", "N|Security Room", "OFF", "D|Reception", "D|Reception|12:00–12:30", "N|Front Gate", "N|Front Gate"]];
      const o = { codes: ["—", "D", "N", "OFF", "AL"], post: true };
      const at = pickNearBig(0, 1, o);
      const pp = [at[0], at[1] + 10];
      const POSTS = ["No post", "Front Gate", "Reception", "Security Room"];
      return [
        F(1, [31, 91], <><Title text="Settings" /><Panel x={16} y={60} w={330} h={70} title="Posts"><Tick on={false}>Use posts on this rota</Tick></Panel></>, { tap: true }),
        F(1, [31, 91], <><Title text="Settings" /><Panel x={16} y={60} w={330} h={70} title="Posts"><Tick on>Use posts on this rota</Tick></Panel><Toast text="Posts are on" /></>, { ms: 1000 }),
        F(2, btnXY(200, 194, 130), <><Title text="Duty Codes" sub="Posts" /><Panel x={16} y={50} w={330} h={130} title="Posts">{["Front Gate", "Reception", "Security Room"].map((t) => <span key={t} style={{ fontSize: 11, fontWeight: 700, padding: "3px 6px", borderRadius: 6, background: "#F4F9FB" }}>{t}</span>)}</Panel><Btn x={200} y={194} w={130} label="+ Add post" pressed /></>, { tap: true, ms: 1700 }),
        F(3, bigXY(0, 1), <><Title text="Rota" /><BigRota rows={rows("")} ring="0,1" /></>, { tap: true }),
        F(3, pickerXY(at, o, "D"), <><Title text="Rota" /><BigRota rows={rows("")} ring="0,1" /><Picker at={at} o={o} hi="D" /></>, { tap: true }),
        F(3, listXY(pp, 200, 1, "Post", "Where are they stationed?"), <><Title text="Rota" /><BigRota rows={rows("D")} ring="0,1" /><List at={pp} w={200} title="Post" sub="Where are they stationed?" items={POSTS} hi={1} /></>, { tap: true }),
        F(4, bigXY(0, 1), <><Title text="Rota" /><BigRota rows={rows("D|Front Gate")} ring="0,1" /><Toast text="Adam, Monday: D — Front Gate" /></>, { ms: 2800 }),
      ];
    })(),
  },
  {
    id: "double", group: 1, title: "Two duties in one day", short: "Split shifts and doubles.", open: "settings", openLabel: "Open Settings",
    steps: ["In Settings, turn on Allow two duties on the same day.", "Tap a cell that has a duty, then + 2nd duty in the picker.", "Pick the second duty. The cell shows both, one above the other, each in its own colour.", "Both count for shift totals; the day counts once for days on duty and payment."],
    tips: ["Each duty can have its own post when posts are on."],
    demo: (() => {
      const o = { split: true };
      const at = pickNear(0, 1, o);
      const second = [at[0], at[1] + 20];
      return [
        F(1, [31, 91], <><Title text="Settings" /><Panel x={16} y={60} w={330} h={70} title="Double duties"><Tick on>Allow two duties on the same day</Tick></Panel></>, { tap: true }),
        F(2, rotaXY(0, 1), <><Title text="Rota" /><Rota rows={baseRows()} mark={{ "0,1": "ring" }} /></>, { tap: true }),
        F(2, pickerXY(at, o, "+ 2nd duty"), <><Title text="Rota" /><Rota rows={baseRows()} mark={{ "0,1": "ring" }} /><Picker at={at} o={o} hi="+ 2nd duty" /></>, { tap: true }),
        F(3, pickerXY(second, { bare: true }, "N"), <><Title text="Rota" /><Rota rows={baseRows()} mark={{ "0,1": "ring" }} /><Picker at={second} o={{ bare: true }} hi="N" /></>, { tap: true }),
        F(4, [RX + NAME_W + CW + 70, RY + 70], <><Title text="Rota" /><Rota rows={baseRows()} />
          <Box x={RX + NAME_W + CW + 3} y={RY + 23} w={CW - 6} h={CH - 6} style={{ borderRadius: 7, overflow: "hidden", boxShadow: `0 0 0 3px ${TEAL}`, display: "flex", flexDirection: "column" }}>
            <span style={{ flex: 1, background: CODE.M.bg, color: CODE.M.fg, fontSize: 8.5, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center" }}>M</span>
            <span style={{ flex: 1, background: CODE.N.bg, color: CODE.N.fg, fontSize: 8.5, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", borderTop: "1.5px solid #FFFFFF" }}>N</span>
          </Box>
          <Panel x={250} y={214} w={254} h={64} title="Aisha · Monday 7"><span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700 }}><Chip code="M" w={36} h={22} small /> then <Chip code="N" w={36} h={22} small /> · counts as 1 day</span></Panel></>, { ms: 2800 }),
      ];
    })(),
  },
  {
    id: "times", group: 1, title: "Show duty times", short: "Start and end times under each code, on screen and in exports.", open: "codes", openLabel: "Open Duty Codes",
    steps: ["Open Duty Codes and tap a shift, such as M.", "Set its Starts and Ends times, for example 07:30 and 15:30.", "Tick Show duty times on the rota.", "The times show in small print under each code, on the rota and in PDF, image and Excel exports."],
    tips: ["With the switch off, times still show in the export legend and when you hover over a duty.", "Staff always see their duty's times on Home."],
    demo: [
      F(1, [70, 96], <><Title text="Duty Codes" /><Panel x={16} y={50} w={300} h={140} title="Shifts">{[["M", "Morning"], ["A", "Afternoon"], ["N", "Night"]].map(([c, l], i) => <span key={c} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11, fontWeight: 700, background: i === 0 ? "#E3F2F7" : "transparent", borderRadius: 6, padding: 2 }}><Chip code={c} w={34} h={22} small />{l}</span>)}</Panel></>, { tap: true }),
      F(2, [420, 124], <><Title text="Duty Codes · M" /><Panel x={250} y={50} w={250} h={130} title="Morning"><span style={{ display: "flex", gap: 8 }}><Field label="Starts" value="07:30" /><Field label="Ends" value="15:30" caret /></span></Panel></>, { ms: 1800 }),
      F(3, [36, 226], <><Title text="Duty Codes" /><Panel x={16} y={200} w={330} h={50}><span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11, fontWeight: 700 }}><span style={{ width: 16, height: 16, borderRadius: 4, background: TEAL, color: "#FFFFFF", fontSize: 11, display: "flex", alignItems: "center", justifyContent: "center" }}>✓</span>Show duty times on the rota</span></Panel></>, { tap: true }),
      F(4, rotaXY(0, 0), <><Title text="Rota" />{["Aisha", "Hana"].map((n, r) => <React.Fragment key={n}><Box x={RX} y={70 + r * 52} w={NAME_W} h={44} style={{ fontSize: 11, fontWeight: 700, display: "flex", alignItems: "center" }}>{n}</Box>
        {[["M", "07:30–15:30"], ["A", "15:30–23:30"], ["N", "23:30–07:30"], ["M", "07:30–15:30"]].map(([c, t], i) => { const code = r ? ["A", "N", "M", "OFF"][i] : c; const time = r ? ["15:30–23:30", "23:30–07:30", "07:30–15:30", ""][i] : t; const k = CODE[code];
          return <Box key={i} x={RX + NAME_W + i * 92} y={70 + r * 52} w={86} h={44} style={{ borderRadius: 8, background: k.bg, color: k.fg, border: `1px solid ${k.line || "rgba(0,0,0,0.06)"}`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 12 }}>{code}<span style={{ fontSize: 9, fontWeight: 600 }}>{time}</span></Box>; })}</React.Fragment>)}
        <Toast text="Times show on the rota and in exports" /></>, { ms: 2800 }),
    ],
  },
  {
    id: "weekly", group: 2, title: "Choose your weekly days", short: "Every Friday, or Friday and Saturday.", open: "nonofficial", openLabel: "Open Non-official days",
    steps: ["Open Non-official days.", "Under “Every week, these days are non-official”, tap the days of your weekend.", "They turn gold every week, all year. No need to mark them one by one."],
    tips: ["Each department chooses its own weekend."],
    demo: (() => {
      const days = (on) => (
        <Panel x={300} y={60} w={200} h={64} title="Every week">
          <span style={{ display: "flex", gap: 3 }}>{["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
            <span key={i} style={{ width: 22, height: 22, borderRadius: 6, boxSizing: "border-box", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 9.5, fontWeight: 800,
              background: on.includes(i) ? "#FFD98A" : "#FFFFFF", color: on.includes(i) ? "#3D2A00" : INK, border: on.includes(i) ? "1px solid #D9A93F" : "1px solid #D3E5EC" }}>{d}</span>
          ))}</span>
        </Panel>
      );
      const sat = [300 + 10 + 6 * 25 + 11, 99];
      return [
        F(1, [400, 92], <><Title text="Non-official days" /><Cal weekly={[5]} />{days([5])}</>, { ms: 1600 }),
        F(2, sat, <><Title text="Non-official days" /><Cal weekly={[5]} />{days([5])}</>, { tap: true }),
        F(3, sat, <><Title text="Non-official days" /><Cal weekly={[5, 6]} />{days([5, 6])}<Toast text="Every Friday and Saturday is non-official" /></>, { ms: 2600 }),
      ];
    })(),
  },
  {
    id: "holiday", group: 2, title: "Mark a holiday and give it a name", short: "Tap a date, type a name, press the button.", open: "nonofficial", openLabel: "Open Non-official days",
    steps: ["Open Non-official days and tap the date. A tap only chooses it.", "Type a name if you like, such as “Eid holiday”, or tap one you used before.", "Press Make non-official.", "The day turns gold. Its name shows on the rota, staff calendars and exports."],
    tips: ["Holiday over several days? Choose Several days (from – to), tap the first and last day, and name them all at once.", "Changed your mind? Press Undo."],
    demo: [
      F(1, calXY(24), <><Title text="Non-official days" sub="December 2026" /><Cal ring={24} /></>, { tap: true }),
      F(2, [400, 116], <><Title text="Non-official days" sub="December 2026" /><Cal ring={24} /><Panel x={300} y={50} w={204} h={140} title="Official day"><b style={{ fontSize: 12 }}>Thursday 24 December</b><Field label="Name (optional)" value="Staff day" caret /></Panel></>, { ms: 1800 }),
      F(3, [402, 178], <><Title text="Non-official days" sub="December 2026" /><Cal ring={24} /><Panel x={300} y={50} w={204} h={140} title="Official day"><b style={{ fontSize: 12 }}>Thursday 24 December</b><Field label="Name (optional)" value="Staff day" /></Panel><Btn x={330} y={164} w={144} label="Make non-official" pressed /></>, { tap: true }),
      F(4, [402, 178], <><Title text="Non-official days" sub="December 2026" /><Cal ring={24} marked={{ 24: "Staff day" }} /><Panel x={300} y={50} w={204} h={140} title="Non-official day" gold><b style={{ fontSize: 12 }}>Thursday 24 December</b><Field label="Name (optional)" value="Staff day" /></Panel><Btn x={330} y={164} w={144} label="Save" /><Toast text="Saved. Staff will see it on their calendar." /></>, { ms: 2400 }),
    ],
  },
  {
    id: "once", group: 2, title: "Make a weekly day official once", short: "One date off your weekly days; the rest still count.", open: "nonofficial", openLabel: "Open Non-official days",
    steps: ["Your weekly days (every Friday, say, or Friday and Saturday) are non-official all year. To make just one of those dates an ordinary official day, open Non-official days and tap that date.", "Press Make just this one official.", "That date shows with a dashed border and counts as an official day. Every other week still counts as non-official."],
    tips: ["Tapping the date at the top of the Rota does the same.", "Make non-official again puts it back."],
    demo: [
      F(1, calXY(18), <><Title text="Non-official days" sub="every Friday is non-official" /><Cal ring={18} /></>, { tap: true }),
      F(2, [400, 140], <><Title text="Non-official days" sub="every Friday is non-official" /><Cal ring={18} /><Panel x={300} y={50} w={204} h={120} title="Non-official · every Friday" gold><b style={{ fontSize: 12 }}>Friday 18 December</b></Panel><Btn x={316} y={124} w={172} label="Make just this one official" kind="danger" pressed /></>, { tap: true }),
      F(3, [400, 140], <><Title text="Non-official days" sub="every Friday is non-official" /><Cal ring={18} once={[18]} /><Panel x={300} y={50} w={204} h={120} title="Official this time"><b style={{ fontSize: 12 }}>Friday 18 December</b></Panel><Toast text="Only 18 Dec is official. Other Fridays still count." /></>, { ms: 2600 }),
    ],
  },
  {
    id: "share", group: 2, title: "Share or bring forward the list", short: "Copy for WhatsApp, print, or bring last year forward.", open: "nonofficial", openLabel: "Open Non-official days",
    steps: ["Under All holidays and special days, press Copy for WhatsApp and paste it to your staff group.", "Or press Print or PDF for the noticeboard.", "In a new year, press Bring last year's days forward, fix any moved dates, and press Add."],
    tips: ["Holidays that move each year, like Eid, can be given their new date before adding."],
    demo: [
      F(1, [89, 72], <><Title text="All holidays and special days in 2026" /><Panel x={16} y={50} w={330} h={170} gold>
        <span style={{ display: "flex", gap: 6 }}><span style={{ fontSize: 10.5, fontWeight: 700, color: TEAL, background: "#FFFFFF", borderRadius: 999, padding: "4px 10px", border: "1px solid #D3E5EC" }}>Copy for WhatsApp</span><span style={{ fontSize: 10.5, fontWeight: 700, color: TEAL, background: "#FFFFFF", borderRadius: 999, padding: "4px 10px", border: "1px solid #D3E5EC" }}>Print or PDF</span></span>
        {["Fri 20 Mar – Sat 21 Mar · Eid holiday", "Sun 26 Jul · Independence Day", "Thu 24 Dec · Staff day"].map((t) => <span key={t} style={{ fontSize: 10.5, fontWeight: 600, background: "#FFFFFF", borderRadius: 8, padding: "4px 8px" }}>{t}</span>)}</Panel></>, { tap: true }),
      F(2, [140, 98], <><Title text="All holidays and special days in 2026" /><Panel x={16} y={50} w={330} h={170} gold>{["Fri 20 Mar – Sat 21 Mar · Eid holiday", "Sun 26 Jul · Independence Day", "Thu 24 Dec · Staff day"].map((t) => <span key={t} style={{ fontSize: 10.5, fontWeight: 600, background: "#FFFFFF", borderRadius: 8, padding: "4px 8px" }}>{t}</span>)}</Panel><Toast text="Copied. Paste it into WhatsApp." /></>),
      F(3, [420, 230], <><Title text="Bring last year's days into 2027" /><Panel x={16} y={50} w={488} h={160}>{[["✓", "Eid holiday", "was 20 Mar 2026", "9 Mar 2027"], ["✓", "Independence Day", "was 26 Jul 2026", "26 Jul 2027"]].map(([t, n, w, d]) => <span key={n} style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 10.5 }}><b style={{ color: TEAL }}>{t}</b><b style={{ width: 120 }}>{n}</b><span style={{ flex: 1, color: SOFT }}>{w}</span><span style={{ border: "1px solid #C9DDE5", borderRadius: 6, padding: "2px 6px" }}>{d}</span></span>)}</Panel><Btn x={360} y={216} w={140} label="Add 2 days to 2027" pressed /></>, { tap: true, ms: 2400 }),
    ],
  },
  {
    id: "staff", group: 3, title: "Add staff and set the order", short: "The order is used everywhere, rota to PDF.", open: "staff", openLabel: "Open Staff",
    steps: ["On Staff, press Add staff and type the name.", "Add a joining date, grade and email if you like.", "Use the up and down arrows to set the order. The rota, reports and PDFs follow it."],
    tips: ["You can also add someone straight from the Rota with + Add staff."],
    demo: [
      F(1, [440, 26], <><Title text="Staff" /><Btn x={400} y={10} w={104} label="+ Add staff" /><Panel x={16} y={50} w={488} h={120}>{STAFF.slice(0, 3).map((n) => <span key={n} style={{ fontSize: 11, fontWeight: 700 }}>{n}</span>)}</Panel></>, { tap: true }),
      F(2, [200, 120], <><Title text="Add staff" /><Panel x={100} y={60} w={300} h={130}><Field label="Name" value="Mei" caret /><Field label="Joining date" value="1 Jan 2027" /></Panel></>, { ms: 1800 }),
      F(3, [467, 94], <><Title text="Staff" /><Panel x={16} y={50} w={488} h={150}>{["Aisha", "Mei", "Hana", "Ravi"].map((n, i) => <span key={n} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontWeight: 700, background: i === 1 ? "#E3F2F7" : "transparent", borderRadius: 6, padding: "2px 6px" }}>{n}<span style={{ color: TEAL }}>▲ ▼</span></span>)}</Panel></>, { tap: true, ms: 2200 }),
    ],
  },
  {
    id: "leaver", group: 3, title: "Someone joins or leaves", short: "Never delete: set a last working day.", open: "staff", openLabel: "Open Staff",
    steps: ["On Staff, open the person.", "Set a Last working day, or press Mark left for today.", "They leave the rota after that date but stay in past rotas and reports.", "For a new joiner, set a Joining date. Coming back? Press Reactivate."],
    tips: ["Deleting someone would erase their past duties and make old reports wrong."],
    demo: [
      F(1, [70, 118], <><Title text="Staff" /><Panel x={16} y={50} w={488} h={120}>{STAFF.slice(0, 3).map((n, i) => <span key={n} style={{ fontSize: 11, fontWeight: 700, background: i === 2 ? "#E3F2F7" : "transparent", borderRadius: 6, padding: "2px 6px" }}>{n}</span>)}</Panel></>, { tap: true }),
      F(2, [340, 194], <><Title text="Ravi" /><Panel x={100} y={60} w={320} h={150}><Field label="Last working day" value="31 Dec 2026" /></Panel><Btn x={280} y={180} w={120} label="Mark left" kind="plain" pressed /></>, { tap: true }),
      F(3, [340, 194], <><Title text="Staff" /><Panel x={16} y={50} w={488} h={90}>{STAFF.filter((n) => n !== "Ravi").map((n) => <span key={n} style={{ fontSize: 11, fontWeight: 700 }}>{n}</span>)}</Panel><Panel x={16} y={150} w={488} h={60} title="Former staff"><span style={{ fontSize: 11, fontWeight: 700, color: SOFT }}>Ravi · left 31 Dec 2026</span></Panel></>, { ms: 2400 }),
    ],
  },
  {
    id: "leave", group: 3, title: "Plan leave", short: "Annual leave and other periods as bars.", open: "leave", openLabel: "Open Leave",
    steps: ["Open Leave and press Add leave.", "Choose the person, the type and the dates.", "The period shows as a bar on Leave and fills the rota. Smart Roster never rosters them."],
    tips: ["Sick leave and other day-by-day leave are entered as codes in rota cells, and show on Leave too."],
    demo: [
      F(1, [440, 26], <><Title text="Leave" sub="December" /><Btn x={400} y={10} w={104} label="+ Add leave" /></>, { tap: true }),
      F(2, [250, 150], <><Title text="Add leave" /><Panel x={100} y={50} w={320} h={170}><Field label="Person" value="Hana" /><Field label="Type" value="Annual leave" /><Field label="Dates" value="14 – 25 Dec" caret /></Panel></>, { ms: 1800 }),
      F(3, [330, 120], <><Title text="Leave" sub="December" />{STAFF.map((n, i) => <React.Fragment key={n}><Box x={16} y={60 + i * 34} w={60} h={26} style={{ fontSize: 11, fontWeight: 700, display: "flex", alignItems: "center" }}>{n}</Box>
        {i === 1 && <Box x={180} y={62 + i * 34} w={220} h={22} style={{ borderRadius: 6, background: "#B9A5E0", color: "#2E1F55", fontSize: 10, fontWeight: 800, padding: "4px 8px", animation: "hc-in .3s ease" }}>AL · 14 – 25 Dec</Box>}</React.Fragment>)}</>, { ms: 2400 }),
    ],
  },
  {
    id: "requests", group: 3, title: "Duty requests", short: "Record what staff ask for, down to the exact code.", open: "requests", openLabel: "Open Duty Requests",
    steps: ["Open Duty Requests and choose the staff member and the date.", "Under Requested duty, choose any duty of a kind (Any morning) or the exact code, such as M(R) or N.", "Tick Approved on the ones you agree to.", "Smart Roster and Ini keep approved requests, and write exactly the code that was asked for."],
    tips: ["An approved request outranks every other rule, so a request that makes a day impossible is flagged."],
    demo: [
      F(1, [200, 104], <><Title text="Duty Requests" /><Panel x={16} y={50} w={330} h={190} title="New request"><Field label="Staff member" value="Mei" /><Field label="Requested date" value="Fri 18 Dec" /><Field label="Requested duty" value="" /></Panel></>),
      F(2, [400, 187], <><Title text="Duty Requests" /><Panel x={16} y={50} w={330} h={190} title="New request"><Field label="Staff member" value="Mei" /><Field label="Requested date" value="Fri 18 Dec" /><Field label="Requested duty" value="M(R) — Morning request" /></Panel>
        <Panel x={360} y={110} w={144} h={150} title="Requested duty">{["Any morning", "M", "M(R)", "Any night", "N", "OFF"].map((t) => <span key={t} style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 5, background: t === "M(R)" ? "#E3F2F7" : "transparent", boxShadow: t === "M(R)" ? `0 0 0 2px ${TEAL}` : "none" }}>{t}</span>)}</Panel></>, { tap: true, ms: 1800 }),
      F(3, [440, 86], <><Title text="Duty Requests" /><Panel x={16} y={50} w={488} h={110}><span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11 }}><b>Mei</b> · Fri 18 Dec · <Chip code="M(R)" w={46} h={20} small /></span></Panel><Btn x={400} y={72} w={90} label="Approved ✓" pressed /></>, { tap: true }),
      F(4, rotaXY(3, 5), <><Title text="Rota" sub="after Smart Roster" /><Rota rows={setCell(baseRows(), 3, 5, "M(R)")} days={["Sun 13", "Mon 14", "Tue 15", "Wed 16", "Thu 17", "Fri 18", "Sat 19"]} mark={{ "3,5": "ring" }} /><Toast text="Mei gets M(R) on Friday, as asked" /></>, { ms: 2400 }),
    ],
  },
  {
    id: "smart", group: 4, title: "Smart Roster: how it works", short: "Three steps. Nothing is saved until you say so.", open: "smart", openLabel: "Open Smart Roster",
    steps: ["Open Smart Roster. It has three steps along the top: 1 Ward needs, 2 Your staff, 3 Make the roster.", "Ward needs: how many staff each shift needs, and the rest rules for everyone.", "Your staff: what each person can do, who can take charge, and their own rules.", "Make the roster: build one week or a whole month, check it, then press Use this roster or Apply to rota."],
    tips: ["Set steps 1 and 2 once. After that you only use step 3 each week or month.", "It covers every shift first, then shares mornings, afternoons and nights out fairly.", "Nothing is written until you press Use this roster or Apply to rota. One Undo takes it all back.", "Approved duty requests and recorded leave are always kept."],
    demo: (() => {
      const tabs = (on) => (
        <Box x={16} y={46} w={488} h={34} style={{ display: "flex", gap: 6 }}>
          {["1 · Ward needs", "2 · Your staff", "3 · Make the roster"].map((t, i) => (
            <span key={t} style={{ flex: 1, borderRadius: 999, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 800,
              background: on === i ? TEAL : "#FFFFFF", color: on === i ? "#FFFFFF" : INK, border: "1px solid #D3E5EC" }}>{t}</span>
          ))}
        </Box>
      );
      const tabXY = (i) => [16 + i * 165 + 79, 63];
      return [
        F(1, tabXY(0), <><Title text="Smart Roster" />{tabs(-1)}<Panel x={16} y={96} w={488} h={90}><span style={{ fontSize: 11, lineHeight: 1.6 }}>Covers every shift first, then shares the shift types out fairly, keeping the rest rules. Nothing is saved until you press <b>Use this roster</b>.</span></Panel></>, { ms: 2200 }),
        F(2, tabXY(0), <><Title text="Smart Roster" />{tabs(0)}<Panel x={16} y={96} w={300} h={120} title="Who's needed on each shift">{[["Morning", "3 – 4"], ["Afternoon", "2 – 3"], ["Night", "2"]].map(([s, n]) => <span key={s} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontWeight: 700 }}>{s}<span>{n}</span></span>)}</Panel></>, { tap: true }),
        F(3, tabXY(1), <><Title text="Smart Roster" />{tabs(1)}<Panel x={16} y={96} w={488} h={120} title="Your staff">{["Aisha · M A N · Senior", "Ravi · nights only", "Mei · always off on Fridays"].map((t) => <span key={t} style={{ fontSize: 11, fontWeight: 600 }}>{t}</span>)}</Panel></>, { tap: true }),
        F(4, tabXY(2), <><Title text="Smart Roster" />{tabs(2)}<Btn x={16} y={100} w={170} label="✨ Generate this week" /><Btn x={200} y={100} w={180} label="Or build the whole month" kind="soft" /><Panel x={16} y={146} w={488} h={110} title="Proposed week · 13 – 19 Dec">{baseRows().slice(0, 3).map((r) => <span key={r[0]} style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 10.5, fontWeight: 700 }}><span style={{ width: 44 }}>{r[0]}</span>{r.slice(1).map((c, i) => <Chip key={i} code={c} w={40} h={18} small />)}</span>)}</Panel></>, { tap: true, ms: 2400 }),
      ];
    })(),
  },
  {
    id: "wardneeds", group: 4, title: "Step 1 · Ward needs", short: "Staff on each shift, days off, rest rules.", open: "smart", openLabel: "Open Smart Roster",
    steps: ["Under Who's needed on each shift, set the fewest and most staff for Morning, Afternoon and Night (and Evening if you use it). These numbers are always kept.", "Under Each person, each week, set off days (at least, at most) and the most working days in a row.", "Under What may follow what, add rules like Never M after N, so nobody comes in for a morning straight after a night.", "Under When it can't all fit, choose what gives way first: Must (never break), Protect most, Protect, Bend if needed, Bend first, or Ignore."],
    tips: ["If your numbers can't add up (say, more staff needed than you have), a warning says so before you generate, with a Fix it for me button.", "Look back at past duties lets it share nights and weekends fairly with what people did before. Importing old rotas helps here."],
    demo: (() => {
      const stepper = (x, y, v, ring) => <Box x={x} y={y} w={74} h={24} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderRadius: 7, border: "1px solid #C9DDE5", background: "#FFFFFF", padding: "0 6px", fontSize: 11, fontWeight: 800, boxShadow: ring ? `0 0 0 2px ${TEAL}` : "none" }}><span style={{ color: TEAL }}>−</span>{v}<span style={{ color: TEAL }}>+</span></Box>;
      const needs = (m) => (<>
        <Panel x={16} y={46} w={488} h={130} title="Who's needed on each shift"><span style={{ fontSize: 9.5, color: SOFT }}>Staff numbers (at least / at most) · Must — always</span></Panel>
        {[["Morning", m, "4"], ["Afternoon", "2", "3"], ["Night", "2", "2"]].map(([s, a, b], i) => <React.Fragment key={s}>
          <Box x={30} y={92 + i * 26} w={120} h={24} style={{ fontSize: 11, fontWeight: 700, display: "flex", alignItems: "center" }}>{s}</Box>
          {stepper(260, 92 + i * 26, a, i === 0 && m === "3")}{stepper(350, 92 + i * 26, b)}</React.Fragment>)}
      </>);
      const STR = ["Must — never break", "Protect most", "Protect", "Bend if needed", "Bend first", "Ignore (off)"];
      return [
        F(1, [324, 104], <><Title text="Ward needs" />{needs("2")}</>, { tap: true }),
        F(1, [324, 104], <><Title text="Ward needs" />{needs("3")}</>, { ms: 1400 }),
        F(2, [324, 150], <><Title text="Ward needs" /><Panel x={16} y={46} w={488} h={150} title="Each person, each week">
          {[["Off days, at least", "2"], ["Off days, at most", "3"], ["Working days in a row, at most", "5"]].map(([l, v]) => <span key={l} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 11, fontWeight: 700, height: 26 }}>{l}<span style={{ width: 74, height: 22, borderRadius: 7, border: "1px solid #C9DDE5", display: "flex", alignItems: "center", justifyContent: "center" }}>{v}</span></span>)}</Panel></>, { ms: 2000 }),
        F(3, btnXY(380, 150, 110), <><Title text="Ward needs" /><Panel x={16} y={46} w={488} h={150} title="What may follow what">
          <span style={{ fontSize: 11, fontWeight: 700 }}>Never N after A</span>
          <span style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 11, fontWeight: 700 }}>
            {["Never ▾", "M ▾", "after", "N ▾"].map((t, i) => <span key={i} style={{ padding: "4px 9px", borderRadius: 7, border: i === 2 ? "none" : "1px solid #C9DDE5", background: "#FFFFFF" }}>{t}</span>)}
          </span></Panel><Btn x={380} y={150} w={110} label="+ Add rule" pressed /></>, { tap: true }),
        F(3, [200, 100], <><Title text="Ward needs" /><Panel x={16} y={46} w={488} h={150} title="What may follow what">
          <span style={{ fontSize: 11, fontWeight: 700 }}>Never N after A</span><span style={{ fontSize: 11, fontWeight: 700, animation: "hc-in .3s ease" }}>Never M after N</span></Panel><Toast text="Nobody gets a morning straight after a night" /></>, { ms: 1800 }),
        F(4, listXY([250, 60], 200, 1, "If it can't all fit"), <><Title text="Ward needs" /><Panel x={16} y={46} w={220} h={120} title="When it can't all fit"><span style={{ fontSize: 10.5, lineHeight: 1.5 }}>What may follow what:</span><span style={{ fontSize: 10.5, fontWeight: 800 }}>Must — never break ▾</span></Panel>
          <List at={[250, 60]} w={200} title="If it can't all fit" items={STR} on={0} hi={1} /></>, { tap: true, ms: 2400 }),
      ];
    })(),
  },
  {
    id: "yourstaff", group: 4, title: "Step 2 · Your staff", short: "Who does which shifts, who's in charge, own rules.", open: "smart", openLabel: "Open Smart Roster",
    steps: ["Each person has one row. Tap the shifts they do: M, A, N.", "Tap Senior for people who can take charge. At the top you can rename Senior to what your ward says, such as In-charge or Sister.", "Press + Rule on their row, choose a rule under Add a rule, such as Always off on Friday, Always N on Thursday, At most 2 N a week, or a fixed duty on a date, then press Add rule.", "Tap Skip to leave someone out of Smart Roster; you fill their duties by hand. Approved duty requests show in blue in their row."],
    tips: ["People on recorded leave are skipped automatically for those days.", "One person's rules never change anyone else's."],
    demo: (() => {
      const row = (y, name, shifts, senior, rule, skipped) => (
        <Box x={16} y={y} w={488} h={40} style={{ opacity: skipped ? 0.6 : 1, borderRadius: 10, background: "#FFFFFF", border: "1px solid #E1EDF2", display: "flex", alignItems: "center", gap: 8, padding: "0 10px" }}>
          <b style={{ width: 52, fontSize: 11 }}>{name}</b>
          {["M", "A", "N"].map((c) => <span key={c} style={{ width: 30, height: 22, borderRadius: 7, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontWeight: 800,
            background: shifts.includes(c) ? TEAL : "#FFFFFF", color: shifts.includes(c) ? "#FFFFFF" : SOFT, border: "1px solid #C9DDE5" }}>{c}</span>)}
          <span style={{ height: 22, padding: "0 8px", borderRadius: 999, display: "flex", alignItems: "center", fontSize: 9.5, fontWeight: 800, background: senior ? "#FBF1DC" : "#FFFFFF", color: senior ? "#A5731B" : SOFT, border: "1px solid #E7D9B8" }}>★ Senior</span>
          <span style={{ flex: 1, fontSize: 9.5, fontWeight: 700, color: TEAL, whiteSpace: "nowrap", overflow: "hidden" }}>{rule}</span>
          <span style={{ fontSize: 9.5, fontWeight: 700, color: skipped ? "#FFFFFF" : SOFT, background: skipped ? "#D9654F" : "transparent", border: "1px solid #E8C2BB", borderRadius: 999, padding: "2px 8px" }}>{skipped ? "✓ Skipped" : "Skip"}</span>
        </Box>
      );
      const head = <Panel x={16} y={44} w={488} h={30}><span style={{ fontSize: 10, color: SOFT }}>This ward calls the person in charge: <b style={{ color: INK }}>Senior</b></span></Panel>;
      return [
        F(1, [180, 102], <><Title text="Your staff" />{head}{row(82, "Aisha", "MA", false, "")}{row(126, "Ravi", "MAN", false, "")}{row(170, "Mei", "MAN", false, "")}</>, { tap: true }),
        F(1, [180, 102], <><Title text="Your staff" />{head}{row(82, "Aisha", "MAN", false, "")}{row(126, "Ravi", "MAN", false, "")}{row(170, "Mei", "MAN", false, "")}</>, { ms: 900 }),
        F(2, [246, 102], <><Title text="Your staff" />{head}{row(82, "Aisha", "MAN", true, "")}{row(126, "Ravi", "MAN", false, "")}{row(170, "Mei", "MAN", false, "")}</>, { tap: true }),
        F(3, btnXY(380, 222, 110), <><Title text="Your staff" />{head}{row(82, "Aisha", "MAN", true, "")}{row(126, "Ravi", "MAN", false, "")}{row(170, "Mei", "MAN", false, "")}<Btn x={380} y={222} w={110} label="+ Rule" pressed /></>, { tap: true }),
        F(3, listXY([210, 60], 250, 0, "Add a rule · Mei"), <><Title text="Your staff" />{head}{row(82, "Aisha", "MAN", true, "")}
          <List at={[210, 60]} w={250} title="Add a rule · Mei" items={["Always off on … (days)", "Always … (shift) on … (days)", "At most … of a shift a week", "On … (days), only … (shifts)", "Fixed duty on a date (set by you)"]} hi={0} /></>, { tap: true }),
        F(3, [380, 190], <><Title text="Your staff" />{head}{row(82, "Aisha", "MAN", true, "")}{row(126, "Ravi", "N", false, "Nights only")}{row(170, "Mei", "MAN", false, "Always off on Friday · Must")}<Toast text="Mei's rule saved" /></>, { ms: 2000 }),
        F(4, [330, 102], <><Title text="Your staff" />{head}{row(82, "Aisha", "MAN", true, <span style={{ color: "#2F6DB5" }}>Request: M on Fri 18 ✓</span>)}{row(126, "Ravi", "N", false, "Nights only")}{row(170, "Mei", "MAN", false, "Always off on Friday · Must")}</>, { ms: 1800 }),
        F(4, [470, 146], <><Title text="Your staff" />{head}{row(82, "Aisha", "MAN", true, <span style={{ color: "#2F6DB5" }}>Request: M on Fri 18 ✓</span>)}{row(126, "Ravi", "N", false, "Nights only", true)}{row(170, "Mei", "MAN", false, "Always off on Friday · Must")}<Toast text="Ravi is left out; fill his duties by hand" /></>, { tap: true, ms: 2200 }),
      ];
    })(),
  },
  {
    id: "makeweek", group: 4, title: "Step 3 · Make a week", short: "Generate, check, try another, use it.", open: "smart", openLabel: "Open Smart Roster",
    steps: ["On Make the roster, choose the week. If some days are already filled and you only want the empty ones done, tick Keep duties already on the rota.", "Press Generate this week.", "Check the Proposed week. Under it, a short list says anything that had to give, such as a shift one short.", "Not happy? Press Show another option (up to 3). Happy? Press Use this roster. Discard throws it away."],
    tips: ["If a warning says your settings cannot produce a week, press Fix it for me or change Ward needs.", "Undo on the Rota takes the whole week back."],
    demo: (() => {
      const W13 = ["Sun 13", "Mon 14", "Tue 15", "Wed 16", "Thu 17", "Fri 18", "Sat 19"];
      const alt = [["Aisha", "A", "M", "M", "N", "N", "OFF", "OFF"], ["Hana", "M", "A", "OFF", "OFF", "M", "N", "N"], ["Ravi", "N", "N", "A", "A", "OFF", "M", "M"], ["Mei", "OFF", "OFF", "N", "M", "A", "A", "A"]];
      const top = (busy, keep) => (<>
        <Box x={16} y={44} w={150} h={30}><Field value="Week of 13 – 19 Dec ▾" /></Box>
        <Btn x={180} y={44} w={170} label={busy ? "Generating…" : "✨ Generate this week"} pressed={busy} />
        <Box x={16} y={80} w={400} h={18}><Tick on={keep}>Keep duties already on the rota (only fill empty days)</Tick></Box>
      </>);
      return [
        F(1, [24, 89], <><Title text="Make the roster" />{top(false, false)}</>, { tap: true }),
        F(2, btnXY(180, 44, 170), <><Title text="Make the roster" />{top(true, true)}</>, { tap: true }),
        F(3, [300, 150], <><Title text="Proposed week" sub="13 – 19 Dec" /><Rota rows={baseRows()} days={W13} allNew /><Panel x={16} y={226} w={330} h={52}><span style={{ fontSize: 10, fontWeight: 700, color: "#8A5A0F" }}>What had to give: Thu 17, Night one short (1 of 2)</span></Panel></>, { ms: 2400 }),
        F(4, btnXY(360, 226, 144), <><Title text="Proposed week" sub="13 – 19 Dec" /><Rota rows={baseRows()} days={W13} allNew /><Btn x={360} y={226} w={144} label="⇄ Show another option" kind="soft" pressed /></>, { tap: true }),
        F(4, btnXY(360, 260, 144), <><Title text="Proposed week" sub="option 2 of 3" /><Rota rows={alt} days={W13} allNew /><Btn x={360} y={226} w={144} label="⇄ Show another option" kind="soft" /><Btn x={360} y={260} w={144} label="✓ Use this roster" pressed /><Btn x={250} y={260} w={100} label="Discard" kind="plain" /></>, { tap: true }),
        F(4, btnXY(360, 260, 144), <><Title text="Rota" sub="13 – 19 Dec" /><Rota rows={alt} days={W13} /><Toast text="Week added to the rota. Undo takes it back." /></>, { ms: 2400 }),
      ];
    })(),
  },
  {
    id: "makemonth", group: 4, title: "Build a whole month", short: "One month at once, with a preview.", open: "smart", openLabel: "Open Smart Roster",
    steps: ["On Make the roster, go to Or build the whole month.", "Choose the month and press Generate this month. It can take up to a minute.", "The preview shows the whole month. Every cell it will change is outlined, and the totals show the month as it will be.", "Press Show another option for a different month, or Apply to rota. You're told how many duties change before anything is written."],
    tips: ["Duties already in that month are replaced; leave and approved requests are kept.", "You can also ask Ini: “make January”. It uses the same builder."],
    demo: (() => {
      const days = ["Fri 1", "Sat 2", "Sun 3", "Mon 4", "Tue 5", "Wed 6", "Thu 7"];
      return [
        F(1, [120, 105], <><Title text="Make the roster" /><Panel x={16} y={50} w={330} h={110} title="Or build the whole month"><Field label="Month to build" value="January 2027 ▾" /></Panel></>, { tap: true }),
        F(2, btnXY(200, 170, 170), <><Title text="Make the roster" /><Panel x={16} y={50} w={330} h={110} title="Or build the whole month"><Field label="Month to build" value="January 2027" /><span style={{ fontSize: 9.5, color: SOFT }}>Duties already in this month will be replaced. You will see how many first.</span></Panel><Btn x={200} y={170} w={170} label="✨ Generate this month" pressed /></>, { tap: true }),
        F(2, btnXY(200, 170, 170), <><Title text="Make the roster" /><Panel x={16} y={50} w={330} h={110} title="Or build the whole month"><Field label="Month to build" value="January 2027" /></Panel><Btn x={200} y={170} w={170} label="Building…" /></>, { ms: 1200 }),
        F(3, [300, 150], <><Title text="January 2027" sub="preview · changed cells are outlined" /><Rota rows={baseRows()} days={days} gold={[0, 1]} allNew /></>, { ms: 2200 }),
        F(4, btnXY(380, 240, 124), <><Title text="January 2027" sub="preview" /><Rota rows={baseRows()} days={days} gold={[0, 1]} allNew /><Btn x={200} y={240} w={170} label="⇄ Show another option" kind="soft" /><Btn x={380} y={240} w={124} label="✓ Apply to rota" pressed /></>, { tap: true }),
        F(4, btnXY(290, 190, 100), <><Title text="Apply the roster for January 2027?" /><Panel x={110} y={70} w={300} h={110}><span style={{ fontSize: 11, lineHeight: 1.5 }}>124 duties will be written. Leave and approved requests are kept.</span></Panel><Btn x={290} y={190} w={100} label="OK" pressed /></>, { tap: true, ms: 1600 }),
        F(4, [300, 120], <><Title text="Rota" sub="January 2027" /><Rota rows={baseRows()} days={days} gold={[0, 1]} /><Toast text="January added. Undo takes it all back." /></>, { ms: 2200 }),
      ];
    })(),
  },
  {
    id: "ini", group: 4, title: "Ask Ini", short: "Write what you want in plain words; check it; add it.",
    steps: ["Tap Ini, the green helper at the bottom right, or use the Ask Ini bar on Smart Roster.", "Write what you want in plain words, for example “Mei annual leave 14 to 25 Dec, Ravi wants nights on the 3rd and 4th”.", "Ini shows a checklist of exactly what it will change. Untick or correct anything. If Ini needs to know something, it asks on that line.", "Press Add. Nothing is saved before that, and one Undo takes it all back."],
    tips: ["Ini can: add leave and duty requests, put duties in cells, clear days, swap two people, mark or name non-official days, choose your weekly days, set Smart Roster rules for everyone or one person, and build a month.", "Ini does not answer questions. A question, or anything Ini can't do, shows under Not added and still uses one note. For numbers like “how many nights did Ravi do?”, use Reports → Insights.", "Each department has a set number of notes a month; they reset on the 1st. Building a month uses none."],
    demo: [
      F(1, [480, 270], <><Title text="Rota" /><Rota rows={baseRows()} /><Box x={460} y={250} w={40} h={40} style={{ borderRadius: 999, background: "#7CC77A", border: "3px solid #FFFFFF", boxShadow: "0 6px 14px rgba(0,0,0,0.2)" }} /></>, { tap: true }),
      F(2, [380, 210], <><Title text="Rota" /><Rota rows={baseRows()} /><Panel x={230} y={110} w={274} h={140} title="Ini"><span style={{ minHeight: 60, padding: "6px 8px", borderRadius: 8, border: "1px solid #C9DDE5", fontSize: 11, lineHeight: 1.45, background: "#FFFFFF" }}>Mei annual leave 14 to 25 Dec, Ravi nights 3rd and 4th Jan. How many nights did Ravi do?<span style={{ display: "inline-block", width: 1, height: 11, background: INK, marginLeft: 1, animation: "hc-blink 1s infinite" }} /></span></Panel></>, { ms: 2000 }),
      F(3, [250, 168], <><Title text="Rota" /><Rota rows={baseRows()} /><Panel x={230} y={60} w={274} h={196} title="Ini · check this">
        <Tick on>Annual leave · Mei · 14 – 25 Dec</Tick><Tick on>Request · Ravi · N on 3 and 4 Jan</Tick>
        <span style={{ fontSize: 10, fontWeight: 700, color: SOFT }}>Not added</span><span style={{ fontSize: 10, color: SOFT }}>“How many nights…” is a question; Ini only makes changes.</span></Panel></>, { ms: 2400 }),
      F(4, btnXY(410, 220, 80), <><Title text="Rota" /><Rota rows={baseRows()} /><Panel x={230} y={60} w={274} h={196} title="Ini · check this"><Tick on>Annual leave · Mei · 14 – 25 Dec</Tick><Tick on>Request · Ravi · N on 3 and 4 Jan</Tick></Panel><Btn x={410} y={220} w={80} label="Add" pressed /></>, { tap: true }),
      F(4, btnXY(410, 220, 80), <><Title text="Rota" /><Rota rows={baseRows()} /><Toast text="Added. Undo takes it all back." /></>, { ms: 2200 }),
    ],
  },
  {
    id: "reports", group: 5, title: "Statistics, Staff Records, Insights", short: "Totals, charts and quick questions.", open: "stats", openLabel: "Open Reports",
    steps: ["Open Reports and switch between Statistics, Staff Records and Insights at the top.", "Pick a date range.", "Insights answers questions like “How many times did Aisha do M on a Friday?”"],
    tips: ["Leave is never counted as duty in reports."],
    demo: [
      F(1, [180, 30], <><Title text="" /><Box x={16} y={14} w={330} h={30} style={{ display: "flex", gap: 4, padding: 3, borderRadius: 999, background: "#FFFFFF" }}>{["Statistics", "Staff Records", "Insights"].map((t, i) => <span key={t} style={{ flex: 1, fontSize: 10.5, fontWeight: 700, borderRadius: 999, display: "flex", alignItems: "center", justifyContent: "center", background: i === 0 ? TEAL : "transparent", color: i === 0 ? "#FFFFFF" : INK }}>{t}</span>)}</Box>
        {STAFF.map((n, i) => <React.Fragment key={n}><Box x={16} y={70 + i * 34} w={60} h={24} style={{ fontSize: 11, fontWeight: 700 }}>{n}</Box><Box x={80} y={72 + i * 34} w={[220, 180, 240, 150][i]} h={18} style={{ borderRadius: 5, background: "linear-gradient(90deg,#F4B860 0 40%,#8FBF6B 40% 70%,#6FA8DC 70%)" }} /></React.Fragment>)}</>),
      F(2, [290, 30], <><Box x={16} y={14} w={330} h={30} style={{ display: "flex", gap: 4, padding: 3, borderRadius: 999, background: "#FFFFFF" }}>{["Statistics", "Staff Records", "Insights"].map((t, i) => <span key={t} style={{ flex: 1, fontSize: 10.5, fontWeight: 700, borderRadius: 999, display: "flex", alignItems: "center", justifyContent: "center", background: i === 2 ? TEAL : "transparent", color: i === 2 ? "#FFFFFF" : INK }}>{t}</span>)}</Box>
        <Panel x={16} y={60} w={420} h={100} title="Quick question"><span style={{ fontSize: 11 }}>How many times did <b>Aisha</b> do <b>M</b> on a <b>Friday</b>?</span><span style={{ fontFamily: H, fontWeight: 800, fontSize: 20, color: TEAL }}>4 times</span></Panel></>, { tap: true, ms: 2600 }),
    ],
  },
  {
    id: "export", group: 5, title: "Export PDF, image or Excel", short: "For the noticeboard, WhatsApp or your boss.", open: "rota", openLabel: "Open the Rota",
    steps: ["On the Rota, press Export.", "Print / Save as PDF for records and the noticeboard.", "Save as image to share on WhatsApp.", "Export Excel for a spreadsheet with colours and totals."],
    tips: ["Your logo and named non-official days appear on exports."],
    demo: [
      F(1, [470, 26], <><Title text="Rota" /><Btn x={430} y={10} w={74} label="Export" kind="soft" /><Rota rows={baseRows()} /></>, { tap: true }),
      F(2, [400, 112], <><Title text="Rota" /><Rota rows={baseRows()} /><Panel x={330} y={44} w={174} h={110} title="Export">{["Print / Save as PDF", "Save as image", "Export Excel"].map((t, i) => <span key={t} style={{ fontSize: 11, fontWeight: 700, background: i === 1 ? "#E3F2F7" : "transparent", borderRadius: 6, padding: "2px 6px" }}>{t}</span>)}</Panel></>, { tap: true }),
      F(3, [400, 92], <><Title text="Rota" /><Rota rows={baseRows()} /><Toast text="Image saved. Share it on WhatsApp." /></>, { ms: 2200 }),
    ],
  },
  {
    id: "plans", group: 6, title: "Plans and payment", short: "Card or bank transfer. Nothing renews by itself.", openLabel: null,
    steps: ["Press My plan.", "Choose a plan, monthly or annual.", "Pay by card through the BML Payment Gateway, or by bank transfer.", "Plans never renew automatically. You choose when to renew."],
    tips: [],
    demo: [
      F(1, [440, 26], <><Title text="" /><Btn x={400} y={10} w={104} label="My plan" kind="plain" /></>, { tap: true }),
      F(2, [321, 125], <><Title text="Plans" />{["Basic", "Standard", "Plus", "Pro"].map((p, i) => <Panel key={p} x={16 + i * 124} y={50} w={114} h={150} title={p}><span style={{ fontFamily: H, fontWeight: 800, fontSize: 13 }}>{["1 department", "1 department", "6 departments", "12 departments"][i]}</span><span style={{ fontSize: 9.5, color: SOFT }}>{["up to 20 staff", "unlimited staff", "unlimited staff", "unlimited staff"][i]}</span></Panel>)}</>, { tap: true }),
      F(3, [260, 240], <><Title text="Pay" /><Panel x={130} y={60} w={260} h={140} title="Plus · monthly"><span style={{ fontSize: 11 }}>Card or bank transfer</span></Panel><Btn x={190} y={225} w={140} label="Pay by card" pressed /></>, { tap: true, ms: 2200 }),
    ],
  },
  {
    id: "quote", group: 6, title: "Quotations and invoices", short: "A PDF for your finance office.", openLabel: null,
    steps: ["Open Your account.", "Press Generate a quotation.", "Choose the plan and months, then download the PDF for procurement."],
    tips: ["Quotations are valid for 30 days and add 8% GST."],
    demo: [
      F(1, [100, 118], <><Title text="Your account" /><Panel x={16} y={50} w={300} h={130}>{["Profile", "Members", "Generate a quotation", "Subscription history"].map((t, i) => <span key={t} style={{ fontSize: 11, fontWeight: 700, background: i === 2 ? "#E3F2F7" : "transparent", borderRadius: 6, padding: "2px 6px" }}>{t}</span>)}</Panel></>, { tap: true }),
      F(2, [260, 230], <><Title text="Quotation" /><Panel x={130} y={50} w={260} h={150}><Field label="Plan" value="Plus · 12 months" /><Field label="For" value="Ministry of Health" /></Panel><Btn x={190} y={216} w={140} label="Download PDF" pressed /></>, { tap: true, ms: 2200 }),
    ],
  },
  {
    id: "faq", group: 6, title: "Good to know", short: "Saving, Undo, two people editing at once.",
    steps: ["It saves automatically and is the same on every device you log in from.", "Undo remembers your last 20 changes while the page is open.", "If someone else saves while you have the rota open, a banner warns you. Press Refresh before you carry on.", "Forgot your password? Use Forgot password? on the login screen."],
    tips: ["Your rota is private: only you and the people you invite can see it."],
    demo: [
      F(1, [470, 24], <><Title text="Rota" sub="✓ Saved" /><Btn x={430} y={10} w={74} label="↶ Undo" kind="plain" /><Rota rows={baseRows()} /></>),
      F(2, [440, 72], <><Title text="Rota" /><Box x={16} y={44} w={488} h={40} style={{ borderRadius: 10, background: "#FBEAE7", border: "1px solid #F1B8AE", color: "#8A2E1E", fontSize: 10.5, fontWeight: 700, padding: "6px 10px" }}>This rota has been updated by someone else.</Box><Btn x={400} y={50} w={96} label="Refresh now" kind="danger" pressed /></>, { tap: true, ms: 2400 }),
    ],
  },
];

export const HELP_TOPICS = TOPICS; // for tests

/* Sample rosters: a picture of each (as the image export draws it) and the
   same roster as an Excel file in the export's layout, which Import a
   roster reads. Names are made up. Files live in public/help/samples. */
const SAMPLES = [
  ["nursing", "Hospital ward", "Morning, afternoon and night, with leave and a named holiday."],
  ["police", "Police station", "Day, evening and night patrols, with posts."],
  ["resort", "Resort restaurant", "Breakfast, lunch and dinner, split shifts and posts."],
  ["cafe", "Café", "Open, mid and close shifts for a small team."],
  ["security", "Security", "12-hour days and nights at three posts."],
  ["airport", "Airport", "Early, late and night at check-in, gates and arrivals."],
];
const SAMPLE_DIR = "/help/samples/";

function SampleRosters() {
  const [big, setBig] = useState(null);
  useEffect(() => {
    if (!big) return undefined;
    const esc = (e) => { if (e.key === "Escape") setBig(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [big]);
  const shown = SAMPLES.find(([id]) => id === big);
  return (
    <section aria-labelledby="hc-samples" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
        <h2 id="hc-samples" style={{ margin: 0, fontSize: 13, fontWeight: 800, letterSpacing: ".07em", textTransform: "uppercase", color: "#24505C" }}>Sample rosters</h2>
        <p style={{ margin: 0, fontSize: 13, color: SOFT, lineHeight: 1.5 }}>
          Rosters made in Easy Duty Rota for different kinds of teams. Download the Excel file, then on the Rota press <b>Import a roster</b> to try it.
          Use a new or spare department, so your own rota isn't changed. Names are examples.
        </p>
      </div>
      <div className="hc-cards">
        {SAMPLES.map(([id, title, d]) => (
          <div key={id} style={{ ...card, overflow: "hidden", display: "flex", flexDirection: "column" }}>
            <button type="button" className="hc-btn" onClick={() => setBig(id)} aria-label={`View the ${title} sample roster`}
              style={{ display: "block", padding: 0, border: "none", background: "#FFFFFF", cursor: "zoom-in", height: 130, overflow: "hidden" }}>
              <img src={`${SAMPLE_DIR}${id}.png`} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "left top", display: "block" }} />
            </button>
            <div style={{ padding: "10px 14px 14px", display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ fontWeight: 700, fontSize: 14.5 }}>{title}</span>
              <span style={{ fontSize: 12.5, color: SOFT, lineHeight: 1.4 }}>{d}</span>
              <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button type="button" className="hc-btn" onClick={() => setBig(id)} style={{ ...pillBtn, minHeight: 36, fontSize: 12.5 }}>View</button>
                <a className="hc-btn" href={`${SAMPLE_DIR}${id}.xlsx`} download={`Sample roster - ${title}.xlsx`} style={{ ...pillBtn, minHeight: 36, fontSize: 12.5, textDecoration: "none" }}>Download Excel</a>
              </span>
            </div>
          </div>
        ))}
      </div>
      {shown && (
        <div role="dialog" aria-modal="true" aria-label={`${shown[1]} sample roster`} onClick={() => setBig(null)}
          style={{ position: "fixed", inset: 0, zIndex: 950, background: "rgba(14,58,71,0.55)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 16, gap: 10 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ maxWidth: "min(1400px, 100%)", maxHeight: "80vh", overflow: "auto", borderRadius: 14, background: "#FFFFFF", boxShadow: "0 24px 60px rgba(0,0,0,0.35)" }}>
            <img src={`${SAMPLE_DIR}${shown[0]}.png`} alt={`${shown[1]} sample roster`} style={{ display: "block", width: 1400, maxWidth: "none" }} />
          </div>
          <span onClick={(e) => e.stopPropagation()} style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
            <a className="hc-btn" href={`${SAMPLE_DIR}${shown[0]}.xlsx`} download={`Sample roster - ${shown[1]}.xlsx`} style={{ ...pillBtn, textDecoration: "none" }}>Download Excel</a>
            <a className="hc-btn" href={`${SAMPLE_DIR}${shown[0]}.png`} download={`Sample roster - ${shown[1]}.png`} style={{ ...pillBtn, textDecoration: "none" }}>Download picture</a>
            <button type="button" className="hc-btn" onClick={() => setBig(null)} style={pillBtn}>Close</button>
          </span>
        </div>
      )}
    </section>
  );
}

const START = [
  ["Name your department", "Settings: name, logo and when your week starts.", "setup"],
  ["Add your staff", "Staff: one row per person, in your usual order.", "staff"],
  ["Check duty codes", "Duty Codes: names, colours and times.", "around"],
  ["Fill the rota", "Tap cells, or import last month from Excel.", "fill"],
  ["Invite your staff", "They see their own duties on their phones.", "invite"],
];

const CSS = `
  @keyframes hc-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  @keyframes hc-blink { 50% { opacity: 0; } }
  @keyframes hc-ripple { from { opacity: .5; transform: scale(.4); } to { opacity: 0; transform: scale(1.6); } }
  .hc-card { transition: box-shadow .15s, transform .15s; }
  .hc-card:hover { box-shadow: 0 10px 26px rgba(14,58,71,0.14); transform: translateY(-1px); }
  .hc-card:focus-visible, .hc-btn:focus-visible { outline: 3px solid #1F7F9F; outline-offset: 2px; }
  .hc-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
  .hc-start { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; }
  @media (max-width: 900px) { .hc-start { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 520px) { .hc-start { grid-template-columns: minmax(0, 1fr); } .hc-cards { grid-template-columns: minmax(0, 1fr); } }
  @media (prefers-reduced-motion: reduce) { .hc-card, .hc-pointer { transition: none !important; } }
`;
const reducedMotion = () => {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; }
};
const seconds = (t) => Math.round(t.demo.reduce((a, f) => a + f.ms, 0) / 1000);

/* The demo player: plays the frames in a loop, scaled to fit its box. */
function Demo({ topic, onStep }) {
  const frames = topic.demo;
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const [k, setK] = useState(1);
  const wrap = useRef(null);
  useEffect(() => { setI(0); }, [topic.id]);
  useEffect(() => { onStep && onStep(frames[i].s); }, [i, frames, onStep]);
  useEffect(() => {
    if (!playing) return undefined;
    const t = setTimeout(() => setI((n) => (n + 1) % frames.length), frames[i].ms);
    return () => clearTimeout(t);
  }, [i, playing, frames]);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => setK(Math.min(1.25, el.clientWidth / W)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const f = frames[i];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div ref={wrap} role="img" aria-label={`Demo, step ${f.s}: ${topic.steps[f.s - 1]}`} style={{ width: "100%", height: HT * k, position: "relative", overflow: "hidden", borderRadius: 18, background: "#F4F9FB", border: "1px solid #E1EDF2" }}>
        <div style={{ position: "absolute", left: 0, top: 0, width: W, height: HT, transform: `scale(${k})`, transformOrigin: "0 0", fontFamily: "Inter, system-ui, sans-serif" }}>
          <div key={i}>{f.view}</div>
          <div className="hc-pointer" style={{ position: "absolute", left: f.at[0], top: f.at[1], width: 0, height: 0, transition: "left .6s ease, top .6s ease", zIndex: 5 }}>
            {f.tap && <span key={`r${i}`} style={{ position: "absolute", left: -14, top: -14, width: 28, height: 28, borderRadius: 999, background: TEAL, animation: "hc-ripple .6s .55s ease-out both" }} />}
            <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" style={{ position: "absolute", left: -2, top: -2, filter: "drop-shadow(0 2px 3px rgba(0,0,0,0.3))" }}>
              <path d="M3 2l7 19 2.5-7.5L20 11z" fill={INK} stroke="#FFFFFF" strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
          </div>
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="hc-btn" onClick={() => setPlaying((p) => !p)} style={pillBtn}>
          {playing ? <><Pause size={14} /> Pause</> : <><Play size={14} /> Play</>}
        </button>
        <button type="button" className="hc-btn" onClick={() => { setI(0); setPlaying(true); }} style={pillBtn}><RotateCcw size={14} /> From the start</button>
        {!playing && (
          <button type="button" className="hc-btn" onClick={() => setI((n) => (n + 1) % frames.length)} style={pillBtn}>Next step <ArrowRight size={14} /></button>
        )}
        <span style={{ fontSize: 12, color: SOFT }}>The step it is on is shown in gold.</span>
      </div>
    </div>
  );
}

const pillBtn = { display: "inline-flex", alignItems: "center", gap: 6, minHeight: 40, padding: "0 14px", borderRadius: 999, border: "1px solid #D3E5EC",
  background: "#FFFFFF", color: TEAL, fontFamily: "inherit", fontWeight: 600, fontSize: 13, cursor: "pointer" };
const card = { borderRadius: 22, background: "rgba(255,255,255,0.86)", border: "1px solid #FFFFFF" };

/* "Jump to": every topic in one list, grouped as on the page. A plain
   select, so a phone shows its own picker and a keyboard works as usual. */
function JumpTo({ onPick, current = "" }) {
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 48, padding: "0 6px 0 16px", borderRadius: 999, background: "#FFFFFF",
      border: "1px solid #C9DDE5", boxShadow: "0 6px 18px rgba(14,58,71,0.08)", fontSize: 13.5, fontWeight: 700, color: INK, flex: "0 1 280px", minWidth: 0 }}>
      <span style={{ whiteSpace: "nowrap" }}>Jump to</span>
      <select className="hc-btn" value={current} onChange={(e) => { if (e.target.value) onPick(e.target.value); }} aria-label="Jump to a help topic"
        style={{ flex: 1, minWidth: 0, minHeight: 38, border: "none", borderRadius: 999, background: "#EEF5F8", color: INK, fontFamily: "inherit", fontSize: 13.5, padding: "0 10px", cursor: "pointer" }}>
        <option value="">All {TOPICS.length} topics…</option>
        {GROUPS.map((g, i) => (
          <optgroup key={g} label={g}>
            {TOPICS.filter((t) => t.group === i).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

function TopicPage({ topic, onBack, onPick, onOpen }) {
  const [step, setStep] = useState(1);
  const related = TOPICS.filter((t) => t.group === topic.group && t.id !== topic.id).slice(0, 3);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <nav aria-label="Breadcrumb" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, flexWrap: "wrap" }}>
        <button type="button" className="hc-btn" onClick={onBack} style={pillBtn}><ChevronLeft size={15} /> Help</button>
        <span style={{ color: SOFT }}>{GROUPS[topic.group]}</span>
        <span style={{ marginLeft: "auto", display: "flex", flex: "0 1 320px", minWidth: 0 }}><JumpTo onPick={onPick} current={topic.id} /></span>
      </nav>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 12 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
          <h2 style={{ margin: 0, fontFamily: H, fontWeight: 800, fontSize: 24, lineHeight: 1.2 }}>{topic.title}</h2>
          <p style={{ margin: 0, fontSize: 13.5, color: "#24505C" }}>{topic.steps.length} steps · {seconds(topic)}-second demo</p>
        </div>
        {topic.open && onOpen && (
          <button type="button" className="hc-btn" onClick={() => onOpen(topic.open)} style={{ ...pillBtn, minHeight: 44, background: TEAL, color: "#FFFFFF", border: "none", fontSize: 14 }}>
            {topic.openLabel || "Open"} <ArrowRight size={15} />
          </button>
        )}
      </header>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-start" }}>
        <section aria-label="Demo" style={{ ...card, flex: "1 1 520px", minWidth: 0, padding: 14, boxShadow: "0 10px 30px rgba(14,58,71,0.08)" }}>
          <Demo topic={topic} onStep={setStep} />
        </section>
        <div style={{ flex: "1 1 320px", minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          <section aria-labelledby="hc-steps" style={{ ...card, padding: 16 }}>
            <h3 id="hc-steps" style={{ margin: "0 0 8px", fontSize: 15, fontWeight: 800 }}>Steps</h3>
            <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
              {topic.steps.map((s, n) => (
                <li key={n} aria-current={step === n + 1 ? "step" : undefined} style={{ display: "flex", gap: 10, padding: "9px 11px", borderRadius: 14,
                  background: step === n + 1 ? "#FFF1CF" : "#FFFFFF", transition: "background .3s" }}>
                  <b style={{ flex: "none", width: 24, height: 24, borderRadius: 999, background: TEAL, color: "#FFFFFF", fontSize: 12.5, display: "flex", alignItems: "center", justifyContent: "center" }}>{n + 1}</b>
                  <span style={{ fontSize: 13.5, lineHeight: 1.45 }}>{s}</span>
                </li>
              ))}
            </ol>
          </section>
          {topic.tips.length > 0 && (
            <section aria-labelledby="hc-tips" style={{ padding: "14px 16px", borderRadius: 20, background: "#FFF4DE", border: "1px solid #E6C27A", display: "flex", flexDirection: "column", gap: 6 }}>
              <h3 id="hc-tips" style={{ margin: 0, fontSize: 14, fontWeight: 800, color: "#5C3B00" }}>Good to know</h3>
              {topic.tips.map((t) => <p key={t} style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: "#3D2A00" }}>{t}</p>)}
            </section>
          )}
          {related.length > 0 && (
            <section aria-labelledby="hc-rel" style={{ ...card, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 4 }}>
              <h3 id="hc-rel" style={{ margin: "0 0 2px", fontSize: 14, fontWeight: 800 }}>Related</h3>
              {related.map((t) => (
                <button key={t.id} type="button" className="hc-btn" onClick={() => onPick(t.id)} style={{ textAlign: "left", minHeight: 34, padding: 0, border: "none", background: "transparent", color: TEAL, fontFamily: "inherit", fontSize: 13.5, fontWeight: 600, cursor: "pointer" }}>{t.title}</button>
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

export default function HelpCenter({ onOpen }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null);
  const topic = TOPICS.find((t) => t.id === open) || null;
  const pick = (id) => { setOpen(id); try { window.scrollTo({ top: 0 }); } catch (e) { /* old browsers */ } };
  const groups = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return GROUPS.map((name, g) => ({
      name,
      items: TOPICS.filter((t) => t.group === g && words.every((w) => [t.title, t.short, name, ...t.steps, ...t.tips].join(" ").toLowerCase().includes(w))),
    })).filter((g) => g.items.length);
  }, [q]);

  return (
    <div style={{ padding: "8px 4px 40px", color: INK, fontFamily: "Inter, system-ui, sans-serif" }}>
      <style>{CSS}</style>
      <div style={{ maxWidth: 1180, margin: "0 auto", display: "flex", flexDirection: "column", gap: 20 }}>
        {topic ? (
          <TopicPage topic={topic} onBack={() => setOpen(null)} onPick={pick} onOpen={onOpen} />
        ) : (
          <>
            <header style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 14 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <h1 style={{ margin: 0, fontFamily: H, fontWeight: 800, fontSize: 28 }}>Help</h1>
                <p style={{ margin: 0, fontSize: 14, color: "#24505C" }}>Short guides, each with a quick demo. Pick a topic or search.</p>
              </div>
              <div style={{ flex: "0 1 720px", display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "flex-end" }}>
              <JumpTo onPick={pick} />
              <label style={{ flex: "1 1 300px", display: "flex", alignItems: "center", gap: 10, minHeight: 48, padding: "0 16px", borderRadius: 999, background: "#FFFFFF", border: "1px solid #C9DDE5", boxShadow: "0 6px 18px rgba(14,58,71,0.08)" }}>
                <Search size={18} color={SOFT} aria-hidden="true" />
                <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Search help</span>
                <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search, e.g. holiday, swap, leave, invite"
                  style={{ flex: 1, minWidth: 0, border: "none", outline: "none", fontFamily: "inherit", fontSize: 14.5, color: INK, background: "transparent" }} />
              </label>
              </div>
            </header>

            {!q && (
              <section aria-labelledby="hc-start" style={{ display: "flex", flexDirection: "column", gap: 12, padding: "18px 20px", borderRadius: 24, background: "linear-gradient(120deg, #0E3A47, #1F6F87)", color: "#FFFFFF" }}>
                <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <h2 id="hc-start" style={{ margin: 0, fontFamily: H, fontSize: 18, fontWeight: 800 }}>New here? Start with these 5 steps</h2>
                  <span style={{ fontSize: 12.5, color: "#CDEBF4" }}>About 10 minutes for a whole department</span>
                </div>
                <ol className="hc-start" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                  {START.map(([t, d, id], n) => (
                    <li key={t}>
                      <button type="button" className="hc-card hc-btn" onClick={() => pick(id)} style={{ width: "100%", height: "100%", textAlign: "left", display: "flex", flexDirection: "column", gap: 6, padding: 14, borderRadius: 18,
                        background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.18)", color: "#FFFFFF", fontFamily: "inherit", cursor: "pointer" }}>
                        <span style={{ width: 28, height: 28, borderRadius: 999, background: "#FFE3A3", color: "#5C3B00", fontWeight: 800, fontSize: 14, display: "flex", alignItems: "center", justifyContent: "center" }}>{n + 1}</span>
                        <span style={{ fontWeight: 700, fontSize: 14.5 }}>{t}</span>
                        <span style={{ fontSize: 12.5, color: "#CDEBF4", lineHeight: 1.4 }}>{d}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {!q && <SampleRosters />}

            {groups.length === 0 && (
              <p role="status" style={{ margin: 0, padding: 18, borderRadius: 18, background: "rgba(255,255,255,0.86)", fontSize: 14 }}>
                No topic matches “{q}”. Try another word, or ask Ini, the green helper at the bottom right.
              </p>
            )}

            {groups.map((g) => (
              <section key={g.name} aria-label={g.name} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <h2 style={{ margin: 0, fontSize: 13, fontWeight: 800, letterSpacing: ".07em", textTransform: "uppercase", color: "#24505C" }}>{g.name}</h2>
                <div className="hc-cards">
                  {g.items.map((t) => (
                    <button key={t.id} type="button" className="hc-card" onClick={() => pick(t.id)} style={{ ...card, minHeight: 104, boxSizing: "border-box", padding: "14px 16px",
                      textAlign: "left", display: "flex", flexDirection: "column", gap: 6, fontFamily: "inherit", color: INK, cursor: "pointer" }}>
                      <span style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8, width: "100%" }}>
                        <span style={{ fontWeight: 700, fontSize: 14.5, lineHeight: 1.3 }}>{t.title}</span>
                        <span style={{ flex: "none", display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 999, background: "#E3F2F7", color: TEAL, fontSize: 11, fontWeight: 700 }}>
                          <Play size={10} fill={TEAL} aria-hidden="true" />0:{String(seconds(t)).padStart(2, "0")}
                        </span>
                      </span>
                      <span style={{ fontSize: 12.5, color: SOFT, lineHeight: 1.4 }}>{t.short}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}

            <section style={{ ...card, display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "16px 20px" }}>
              <span style={{ fontSize: 14, display: "inline-flex", alignItems: "center", gap: 8 }}><MessageCircle size={16} color={TEAL} aria-hidden="true" /><span><strong>Still stuck?</strong> Ask Ini in plain words, or message us on WhatsApp at 7666261.</span></span>
              <span style={{ fontSize: 13, color: SOFT }}>support@easydutyrota.com</span>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
