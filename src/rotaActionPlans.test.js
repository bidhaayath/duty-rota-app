import {
  weekPairs, monthPairs, monthOffset, personPairs, planCopy, planSwap, planPattern, applyPlan, cellAfter, datesFrom,
} from "./rotaActionPlans";

const codes = [
  { id: "M", code: "M", counts: "morning" },
  { id: "A", code: "A", counts: "afternoon" },
  { id: "N", code: "N", counts: "night" },
  { id: "OFF", code: "OFF", counts: "off" },
  { id: "SL", code: "SL", counts: "sl" },
  { id: "OL", code: "STUDY", counts: "leave" },
];
const base = () => ({
  codes,
  staff: [
    { id: "a", name: "Aisha" },
    { id: "b", name: "Hawwa" },
    { id: "c", name: "Mariyam", leavePeriods: [{ type: "annual", start: "2026-12-20", end: "2026-12-22" }] },
    { id: "d", name: "Naseer", startDate: "2026-12-24" },
  ],
  // Week of Sun 13 – Sat 19 Dec 2026
  cells: {
    "2026-12-13": { a: "M", b: "A", c: "N", d: "M" },
    "2026-12-14": { a: [{ code: "M", post: "p1" }, { code: "N", post: "" }], b: "SL", c: "OFF" },
    "2026-12-15": { a: "A", b: "OL" },
    "2026-12-16": { a: "OFF" },
    "2026-12-20": { a: "N" },
    "2026-12-21": { b: "SL" },
  },
  cellMeta: {
    "2026-12-13": { a: { breakTime: { start: "12:00", end: "12:30" }, note: "cover" } },
    "2026-12-20": { a: { note: "keep me" } },
  },
  dutyRequests: [{ staffId: "a", date: "2026-12-22", approved: true, category: "off" }],
});
const ids = ["a", "b", "c", "d"];

test("weekPairs: next N weeks and up to a date", () => {
  expect(weekPairs("2026-12-13", ["a"], { count: 2 }).map((p) => p.dst)).toEqual(datesFrom("2026-12-20", "2027-01-02"));
  const until = weekPairs("2026-12-13", ["a"], { until: "2026-12-29" }).map((p) => p.dst);
  expect(until[0]).toBe("2026-12-20");
  expect(until[until.length - 1]).toBe("2026-12-29");
  expect(weekPairs("2026-12-13", ["a"], {})).toEqual([]);
});

test("weekPairs: chosen dates take the same weekday from the copied week", () => {
  const p = weekPairs("2026-12-13", ["a"], { from: "2026-12-17", until: "2026-12-24" });
  // 17–19 Dec are inside the copied week, so they are left alone
  expect(p.map((x) => x.dst)).toEqual(datesFrom("2026-12-20", "2026-12-24"));
  p.forEach(({ src, dst }) => expect(new Date(src).getDay()).toBe(new Date(dst).getDay()));
  // a range starting mid-week still lines up: Wed 6 Jan takes Wed 16 Dec
  const q = weekPairs("2026-12-13", ["a"], { from: "2027-01-06", until: "2027-01-06" });
  expect(q).toEqual([{ src: "2026-12-16", dst: "2027-01-06", from: "a", to: "a" }]);
});

test("monthPairs lines up by weekday", () => {
  expect(monthOffset("2026-12", "2027-01") % 7).toBe(0);
  const p = monthPairs("2026-12", "2027-01", ["a"]);
  p.forEach(({ src, dst }) => {
    expect(new Date(src).getDay()).toBe(new Date(dst).getDay());
    expect(src.startsWith("2026-12")).toBe(true);
    expect(dst.startsWith("2027-01")).toBe(true);
  });
  expect(p.length).toBeGreaterThanOrEqual(28);
});

test("copy week, fill mode: keeps existing, skips leave, never copies leave codes", () => {
  const data = base();
  const plan = planCopy(data, weekPairs("2026-12-13", ids, { count: 1 }));
  // a on 20 Dec already has N → kept
  expect(plan.marks["2026-12-20|a"]).toBe("kept");
  // split duty with post copied whole
  expect(cellAfter(data, plan, "2026-12-21", "a")).toEqual([{ code: "M", post: "p1" }, { code: "N", post: "" }]);
  // b's SL and study leave are not copied; b's 21 Dec SL is untouched
  expect(plan.writes.find((w) => w.sid === "b" && w.date === "2026-12-21")).toBeUndefined();
  expect(plan.writes.find((w) => w.sid === "b" && w.date === "2026-12-22")).toBeUndefined();
  // c on annual leave 20–22 Dec → skipped
  expect(plan.marks["2026-12-20|c"]).toBe("skip");
  expect(plan.marks["2026-12-21|c"]).toBe("skip");
  // d's 13 Dec cell is from before d started, so there is nothing to copy
  expect(plan.marks["2026-12-20|d"]).toBeUndefined();
  // the approved request on 22 Dec for a is flagged (a gets A copied there)
  expect(plan.requests).toContainEqual({ date: "2026-12-22", sid: "a" });
});

test("copy week, replace mode writes over duties but never over a leave code", () => {
  const data = base();
  const plan = planCopy(data, weekPairs("2026-12-13", ["a", "b"], { count: 1 }), { mode: "replace" });
  expect(cellAfter(data, plan, "2026-12-20", "a")).toBe("M");
  expect(plan.replaced).toBe(1);
  // b's 20 Dec gets A; 21 Dec has SL → skipped as a leave code? (source is SL, so nothing to copy)
  expect(cellAfter(data, plan, "2026-12-20", "b")).toBe("A");
  expect(cellAfter(data, plan, "2026-12-21", "b")).toBe("SL");
});

test("leave code on the target is protected even when the source has a duty", () => {
  const data = base();
  data.cells["2026-12-13"].b = "M";
  data.cells["2026-12-20"].b = "SL";
  const plan = planCopy(data, weekPairs("2026-12-13", ["b"], { count: 1 }), { mode: "replace" });
  expect(plan.marks["2026-12-20|b"]).toBe("skip");
  expect(cellAfter(data, plan, "2026-12-20", "b")).toBe("SL");
});

test("breaks travel with the duty, notes only when asked, posts can be left behind", () => {
  const data = base();
  delete data.cells["2026-12-13"].b;
  const p1 = planCopy(data, personPairs("a", "b", "2026-12-13", "2026-12-14"));
  const w13 = p1.writes.find((w) => w.date === "2026-12-13");
  expect(w13.meta.breakTime).toEqual({ start: "12:00", end: "12:30" });
  expect(w13.meta.note).toBeUndefined();
  data.cells["2026-12-13"].b = "A";
  const p2 = planCopy(data, personPairs("a", "b", "2026-12-13", "2026-12-14"), { mode: "replace", notes: true, posts: false });
  const r13 = p2.writes.find((w) => w.date === "2026-12-13");
  expect(r13.meta.note).toBe("cover");
  // 14 Dec: b has SL → protected
  expect(p2.marks["2026-12-14|b"]).toBe("skip");
  const p3 = planCopy(data, personPairs("a", "d", "2026-12-14", "2026-12-14"), { posts: false });
  expect(p3.marks["2026-12-14|d"]).toBe("skip"); // d not employed yet
});

test("view-only staff are skipped", () => {
  const data = base();
  const plan = planCopy(data, weekPairs("2026-12-13", ["a"], { count: 1 }), { canEdit: () => false });
  expect(plan.writes).toEqual([]);
  expect(plan.skipped.every((s) => s.why === "view-only on this plan")).toBe(true);
});

test("swap moves whole cells and skips leave days", () => {
  const data = base();
  const plan = planSwap(data, "a", "c", "2026-12-13", "2026-12-21");
  expect(cellAfter(data, plan, "2026-12-13", "a")).toBe("N");
  expect(cellAfter(data, plan, "2026-12-13", "c")).toBe("M");
  expect(plan.marks["2026-12-20|a"]).toBe("skip"); // c on annual leave
  const ab = planSwap(data, "a", "b", "2026-12-14", "2026-12-14");
  expect(ab.marks["2026-12-14|a"]).toBe("skip"); // b has SL
  expect(planSwap(data, "a", "a", "2026-12-13", "2026-12-14").writes).toEqual([]);
});

test("pattern repeats from the start date, ignores leave codes, keeps posts", () => {
  const data = base();
  data.cells["2026-12-27"] = { a: [{ code: "A", post: "gate" }] };
  const plan = planPattern(data, "a", ["M", "", "N", "SL"], "2026-12-23", "2026-12-28", { mode: "replace" });
  // slots after dropping SL: M, "", N → 23 M, 24 –, 25 N, 26 M, 27 –, 28 N
  expect(cellAfter(data, plan, "2026-12-23", "a")).toBe("M");
  expect(plan.marks["2026-12-24|a"]).toBeUndefined();
  expect(cellAfter(data, plan, "2026-12-25", "a")).toBe("N");
  expect(cellAfter(data, plan, "2026-12-27", "a")).toEqual([{ code: "A", post: "gate" }]);
  expect(cellAfter(data, plan, "2026-12-28", "a")).toBe("N");
});

test("applyPlan writes cells and meta without touching other days", () => {
  const data = base();
  const plan = planCopy(data, weekPairs("2026-12-13", ids, { count: 1 }), { mode: "replace" });
  const d = applyPlan(JSON.parse(JSON.stringify(data)), plan);
  expect(d.cells["2026-12-20"].a).toBe("M");
  expect(d.cells["2026-12-20"].b).toBe("A");
  expect(d.cellMeta["2026-12-20"].a).toEqual({ note: "keep me", breakTime: { start: "12:00", end: "12:30" } });
  expect(d.cells["2026-12-13"]).toEqual(data.cells["2026-12-13"]);
  expect(d.cells["2026-12-21"].b).toBe("SL");
  // applying the same plan twice changes nothing more
  const again = planCopy(d, weekPairs("2026-12-13", ids, { count: 1 }), { mode: "replace" });
  expect(again.writes).toEqual([]);
});
