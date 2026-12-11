/* Ini copying and repeating duties: copy_week, copy_month, copy_person and
   repeat_pattern. From what Claude might answer, through the server's
   checks (api/ai/parse.js), to the checklist lines and what they save.
   Claude itself is replaced by the answers written here; nothing reaches
   the live service. "Today" is Friday 11 December 2026. */

import { readReply, checkLines, applyLines } from "./index";
import { applyPlan, planCopy, weekPairs } from "../rotaActionPlans";

const parse = require("../../api/ai/parse.js")._test;

const TODAY = "2026-12-11";
const CODES = [
  { id: "M", code: "M", counts: "morning" }, { id: "A", code: "A", counts: "afternoon" },
  { id: "N", code: "N", counts: "night" }, { id: "OFF", code: "OFF", counts: "off" },
  { id: "SL", code: "SL", counts: "sl" },
];
// s1 AISHA, s2 HAWWA, s3 MARIYAM, s4 NASEER
const makeData = () => ({
  weekStartsOn: 0,
  staff: [
    { id: "ais", name: "AISHA", leavePeriods: [] },
    { id: "haw", name: "HAWWA", leavePeriods: [] },
    { id: "mar", name: "MARIYAM", leavePeriods: [{ type: "annual", start: "2026-12-20", end: "2026-12-22" }] },
    { id: "nas", name: "NASEER", leavePeriods: [] },
  ],
  codes: CODES, nonOfficial: [], dutyRequests: [],
  cells: {
    "2026-12-06": { ais: "M", haw: "A", mar: "N" },
    "2026-12-07": { ais: [{ code: "M", post: "" }, { code: "N", post: "" }], haw: "SL", mar: "OFF" },
    "2026-12-08": { ais: "A", haw: "M", nas: "OFF" },
    "2026-12-13": { ais: "N" },
  },
  cellMeta: {},
});

const linesFor = (claude, data = makeData()) => {
  const { input } = parse.readInput({
    departmentId: "11111111-1111-1111-1111-111111111111", text: "note", from: "2026-12-01", to: "2027-01-31",
    staff: data.staff.map((s) => ({ id: s.id, name: s.name })), shifts: ["morning", "afternoon", "night"],
    leaveTypes: ["annual", "maternity", "prematernity", "emergency", "other"],
    codes: CODES.map((c) => ({ id: c.id, code: c.code, label: "", counts: c.counts })),
  });
  const body = { ok: true, ...parse.checkAnswer(claude, input, TODAY) };
  const reply = readReply(body, { staffIds: data.staff.map((s) => s.id), from: "2026-12-01", to: "2027-01-31", today: TODAY });
  return { body, reply, check: (lines = reply.lines) => checkLines(lines, { data, today: TODAY }) };
};
const save = (data, lines) => applyLines(data, lines, { uid: () => "x", today: TODAY });

test("copy_week: next week for everyone keeps duties already there and skips leave", () => {
  const data = makeData();
  const { reply, check } = linesFor({ actions: [
    { type: "copy_week", week: "2026-12-08", weeks: 2, start: null, end: null, people: null, replace: false },
  ], unclear: [] }, data);
  expect(reply.lines).toHaveLength(1);
  const [l] = check();
  expect(l.blocked).toBe("");
  expect(l.words.what).toMatch(/Copy the week of 6–12 Dec for everyone/);
  expect(l.warnings.join(" ")).toMatch(/keeps 1 day/);
  expect(l.warnings.join(" ")).toMatch(/skips 2 days/);
  // working out the checklist changes nothing on the rota
  expect(data.cells["2026-12-13"]).toEqual({ ais: "N" });
  expect(data.cells["2026-12-14"]).toBeUndefined();
  const after = save(data, reply.lines);
  expect(after.cells["2026-12-13"].ais).toBe("N");                // kept
  expect(after.cells["2026-12-14"].ais).toEqual([{ code: "M", post: "" }, { code: "N", post: "" }]);
  expect(after.cells["2026-12-14"]?.haw).toBeUndefined();        // SL is never copied
  expect(after.cells["2026-12-13"].mar).toBe("N");
  expect(after.cells["2026-12-20"].mar).toBeUndefined();         // on annual leave 20–22 Dec
});

test("copy_week with replace and named people matches the Actions menu exactly", () => {
  const data = makeData();
  const { reply } = linesFor({ actions: [
    { type: "copy_week", week: "2026-12-06", weeks: 2, start: null, end: null, people: ["s1"], replace: true },
  ], unclear: [] }, data);
  const viaIni = save(data, reply.lines);
  const viaMenu = applyPlan(JSON.parse(JSON.stringify(data)),
    planCopy(data, weekPairs("2026-12-06", ["ais"], { count: 2 }), { mode: "replace" }));
  expect(viaIni.cells).toEqual(viaMenu.cells);
  expect(viaIni.cells["2026-12-13"].ais).toBe("M");
  expect(viaIni.cells["2026-12-20"].ais).toBe("M");
});

test("copy_week to named dates lines up by weekday", () => {
  const data = makeData();
  const { reply } = linesFor({ actions: [
    { type: "copy_week", week: "2026-12-06", weeks: null, start: "2027-01-05", end: "2027-01-05", people: null, replace: false },
  ], unclear: [] }, data);
  const after = save(data, reply.lines);
  expect(after.cells["2027-01-05"]).toEqual({ ais: "A", haw: "M", nas: "OFF" }); // Tue 5 Jan ← Tue 8 Dec
});

test("copy_month and copy_person", () => {
  const data = makeData();
  const { reply, check } = linesFor({ actions: [
    { type: "copy_month", from: "2026-12", to: "2027-01", people: ["s2"], replace: false },
    { type: "copy_person", staffFrom: "s1", staffTo: "s4", start: "2026-12-06", end: "2026-12-08", replace: false },
  ], unclear: [] }, data);
  expect(reply.lines.map((l) => l.type)).toEqual(["copy_month", "copy_person"]);
  const lines = check();
  expect(lines[0].words.what).toMatch(/Copy December 2026 into January 2027 for HAWWA/);
  expect(lines[1].words.what).toMatch(/Give NASEER the same duties as AISHA/);
  const after = save(data, reply.lines);
  // December 2026 → January 2027 is shifted by 28 days: Sun 6 Dec → Sun 3 Jan
  expect(after.cells["2027-01-03"].haw).toBe("A");
  expect(after.cells["2027-01-05"].haw).toBe("M");
  expect(after.cells["2026-12-06"].nas).toBe("M");
  expect(after.cells["2026-12-08"].nas).toBe("OFF");              // kept: Naseer already had OFF
});

test("repeat_pattern turns code text into the department's codes and refuses unknown ones", () => {
  const data = makeData();
  const ok = linesFor({ actions: [
    { type: "repeat_pattern", staff: "s4", codes: ["M", "", "N"], start: "2026-12-14", end: "2026-12-19", replace: false },
  ], unclear: [] }, data);
  expect(ok.reply.lines[0].codeIds).toEqual(["M", "", "N"]);
  const after = save(data, ok.reply.lines);
  expect(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"].map((d) => (after.cells[d] || {}).nas))
    .toEqual(["M", undefined, "N", "M", undefined, "N"]);
  const bad = linesFor({ actions: [
    { type: "repeat_pattern", staff: "s4", codes: ["M", "X9"], start: "2026-12-14", end: "2026-12-19", replace: false },
  ], unclear: [] }, data);
  expect(bad.reply.lines).toHaveLength(0);
  expect(bad.body.unclear.join(" ")).toMatch(/X9/);
});

test("nonsense dates and the same person twice are left out with a note", () => {
  const { body, reply } = linesFor({ actions: [
    { type: "copy_week", week: "2026-12-06", weeks: null, start: "2027-01-10", end: "2027-01-01", people: null, replace: false },
    { type: "copy_person", staffFrom: "s1", staffTo: "s1", start: "2026-12-06", end: "2026-12-08", replace: false },
    { type: "copy_month", from: "2026-12", to: "2026-12", people: null, replace: false },
  ], unclear: [] });
  expect(reply.lines).toHaveLength(0);
  expect(body.unclear).toHaveLength(3);
});

test("the prompt explains copying only when the note asks for it", () => {
  const mk = (text) => parse.readInput({
    departmentId: "11111111-1111-1111-1111-111111111111", text, from: "2026-12-01", to: "2026-12-31",
    staff: [{ id: "a", name: "A" }], shifts: ["morning", "afternoon", "night"], leaveTypes: ["annual"],
    codes: CODES.map((c) => ({ id: c.id, code: c.code, label: "", counts: c.counts })),
  }).input;
  const plain = parse.buildPrompt(mk("Ali annual leave 10 to 12 Dec"), TODAY).system;
  expect(plain).not.toMatch(/copy_week/);
  ["Copy this week to next week", "repeat M M A A N N OFF OFF for Ibrahim", "give Naseer the same duties as Aisha",
    "Give Naseer Aisha's duties from the 20th"].forEach((t) => {
    const sys = parse.buildPrompt(mk(t), TODAY).system;
    expect(sys).toMatch(/copy_week/);
    expect(sys).toMatch(/repeat_pattern/);
    // a copying note costs at most about 1,200 characters more
    expect(sys.length - plain.length).toBeLessThan(1300);
  });
});
