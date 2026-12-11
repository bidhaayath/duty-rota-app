/* Non-official days: weekly days, names, and proof that rotas saved before
   weekly days existed count exactly as they did. */
import { isNonOff, isWeeklyNonOff, weeklyNonOffOf, weeklyWords, setWeeklyNonOff, nonOffNameOf, weekTotalsFor } from "./rotaCounts";
import { nonOfficialFor } from "./rosterConfig";
import { runsInYear, lastYearRows, nonOffDutiesFor, onDutyFor, nameSuggestions, yearListText } from "./NonOfficialTab";

const CODES = [
  { id: "M", code: "M", counts: "morning" }, { id: "N", code: "N", counts: "night" },
  { id: "O", code: "OFF", counts: "off" },
];
const base = (extra = {}) => ({
  staff: [{ id: "a", name: "Ali" }, { id: "b", name: "Bea" }], codes: CODES, cells: {},
  nonOfficial: ["2026-12-12"], fridayRule: true, ...extra,
});

test("an old rota (fridayRule only) reads as every Friday", () => {
  expect(weeklyNonOffOf(base())).toEqual([5]);
  expect(weeklyNonOffOf(base({ fridayRule: false }))).toEqual([]);
  expect(isNonOff(base(), "2026-12-11")).toBe(true);   // Friday
  expect(isNonOff(base(), "2026-12-12")).toBe(true);   // marked
  expect(isNonOff(base(), "2026-12-13")).toBe(false);
  expect(isNonOff({ fridayRule: true }, "2026-12-13")).toBe(false); // no nonOfficial list at all
});

test("weekly days replace the Friday rule once chosen", () => {
  const d = base({ weeklyNonOfficial: [5, 6] });
  expect(isWeeklyNonOff(d, "2026-12-12")).toBe(true);
  expect(isWeeklyNonOff(d, "2026-12-13")).toBe(false);
  expect(isNonOff(base({ weeklyNonOfficial: [] }), "2026-12-11")).toBe(false); // fridayRule ignored
  expect(weeklyWords([6, 5])).toBe("Friday and Saturday");
  expect(weeklyWords([4, 5, 6])).toBe("Thursday, Friday and Saturday");
  const s = setWeeklyNonOff(base(), [6, 6, 0]);
  expect(s.weeklyNonOfficial).toEqual([0, 6]);
  expect(s.fridayRule).toBe(false);
});

test("Smart Roster gets exactly the same non-official dates as before", () => {
  // The old code, frozen.
  const OLD = (data, from, to) => {
    const out = new Set(data.nonOfficial || []);
    if (data.fridayRule) {
      for (let d = new Date(from); ; d.setDate(d.getDate() + 1)) {
        const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        if (s > to) break;
        if (d.getDay() === 5) out.add(s);
      }
    }
    return [...out];
  };
  [base(), base({ fridayRule: false }), base({ nonOfficial: [] })].forEach((data) => {
    expect(nonOfficialFor(data, "2026-12-01", "2026-12-31").sort()).toEqual(OLD(data, "2026-12-01", "2026-12-31").sort());
  });
  // Choosing Friday on the new screen gives the same as the Friday rule.
  expect(nonOfficialFor(base({ weeklyNonOfficial: [5] }), "2026-12-01", "2026-12-31").sort())
    .toEqual(OLD(base(), "2026-12-01", "2026-12-31").sort());
  // Friday and Saturday adds the Saturdays.
  expect(nonOfficialFor(base({ weeklyNonOfficial: [5, 6] }), "2026-12-01", "2026-12-07").sort())
    .toEqual(["2026-12-04", "2026-12-05", "2026-12-12"].sort());
});

test("names: shown only for non-official days, joined into runs", () => {
  const d = base({
    nonOfficial: ["2026-03-20", "2026-03-21", "2026-03-22", "2026-12-12"],
    nonOfficialNames: { "2026-03-20": "Eid holiday", "2026-03-21": "Eid holiday", "2026-03-22": "Eid holiday", "2026-12-11": "National Day", "2026-12-12": "" },
  });
  expect(nonOffNameOf(d, "2026-03-21")).toBe("Eid holiday");
  expect(runsInYear(d, 2026)).toEqual([
    { start: "2026-03-20", end: "2026-03-22", name: "Eid holiday" },
    { start: "2026-12-11", end: "2026-12-11", name: "National Day" }, // a named Friday
    { start: "2026-12-12", end: "2026-12-12", name: "" },
  ]);
});

test("last year's days move to the same date, leaving out ones already marked", () => {
  const d = base({
    nonOfficial: ["2024-02-29", "2025-03-30", "2025-07-26", "2026-07-26"], fridayRule: false,
    nonOfficialNames: { "2025-03-30": "Eid holiday" },
  });
  expect(lastYearRows(d, 2026)).toEqual([{ from: "2025-03-30", to: "2026-03-30", name: "Eid holiday" }]);
  expect(lastYearRows(d, 2025)).toEqual([{ from: "2024-02-29", to: "2025-02-28", name: "" }]);
});

test("the chart counts each non-official day once, matching the rota's NOD column", () => {
  const d = base({
    staff: [{ id: "a", name: "Ali" }, { id: "b", name: "Bea", leavePeriods: [{ start: "2026-12-11", end: "2026-12-11", type: "annual" }] }],
    cells: {
      "2026-12-11": { a: [{ code: "N", post: "" }, { code: "M", post: "" }], b: "M" },
      "2026-12-12": { a: "M", b: "O" },
      "2026-12-14": { a: "M", b: "M" },
    },
  });
  const dates = ["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"];
  const rows = nonOffDutiesFor(d, dates);
  expect(rows).toEqual([
    { id: "a", name: "Ali", by: { night: 1, morning: 1 }, total: 2 },
    { id: "b", name: "Bea", by: {}, total: 0 },
  ]);
  d.staff.forEach((s) => {
    expect(rows.find((r) => r.id === s.id).total).toBe(weekTotalsFor(d, s, dates).nonOfficialDuty);
  });
});

const parse = require("../api/ai/parse.js")._test;
test("Ini: names and weekly days reach the app, and only cost prompt space when asked about", () => {
  const mk = (text, extra = {}) => parse.readInput({
    departmentId: "11111111-1111-1111-1111-111111111111", text, from: "2026-12-01", to: "2026-12-31",
    staff: [{ id: "a", name: "A" }], shifts: ["morning", "afternoon", "night"], leaveTypes: ["annual"], codes: [], ...extra,
  }).input;
  const plain = parse.buildPrompt(mk("Ali annual leave 10 to 12 Dec"), "2026-12-01");
  expect(plain.system).not.toMatch(/set_weekly_non_official/);
  expect(plain.user).toMatch(/Non-official every week: none/);
  expect(parse.buildPrompt(mk("x", { fridayRule: true }), "2026-12-01").user).toMatch(/Non-official every week: Friday/);
  expect(parse.buildPrompt(mk("x", { weekly: [6, 5] }), "2026-12-01").user).toMatch(/Non-official every week: Friday, Saturday/);
  const asked = parse.buildPrompt(mk("our weekend is Friday and Saturday"), "2026-12-01").system;
  expect(asked).toMatch(/set_weekly_non_official/);
  expect(asked.length - plain.system.length).toBeLessThan(500);
  const input = mk("12 Dec is a holiday, hospital anniversary");
  const out = parse.checkAnswer({ actions: [
    { type: "set_non_official", start: "2026-12-12", end: "2026-12-12", nonOfficial: true, name: " Hospital anniversary " },
    { type: "set_weekly_non_official", days: [6, 5, 5] },
    { type: "set_weekly_non_official", days: [9] },
  ], unclear: [] }, input, "2026-12-01");
  expect(out.actions).toEqual([
    { type: "set_non_official", start: "2026-12-12", end: "2026-12-12", nonOfficial: true, name: "Hospital anniversary" },
    { type: "set_weekly_non_official", days: [5, 6] },
  ]);
});

test("a weekly day can be made official just once, and Smart Roster leaves it out", () => {
  const d = base({ weeklyNonOfficial: [5, 6], officialDates: ["2026-12-19", "2026-12-14"] });
  expect(isNonOff(d, "2026-12-19")).toBe(false);  // Saturday made official
  expect(isNonOff(d, "2026-12-26")).toBe(true);   // other Saturdays still count
  expect(isNonOff(d, "2026-12-14")).toBe(false);  // a Monday in the list changes nothing
  expect(nonOfficialFor({ ...d, nonOfficial: [] }, "2026-12-14", "2026-12-20").sort()).toEqual(["2026-12-18"]);
  // Marking the date itself non-official wins.
  expect(isNonOff({ ...d, nonOfficial: ["2026-12-19"] }, "2026-12-19")).toBe(true);
});

test("who is on duty, names used before, and the list for WhatsApp", () => {
  const d = base({
    title: "Emergency Room",
    nonOfficial: ["2026-03-20", "2026-03-21", "2026-12-31", "2025-03-30"],
    officialDates: ["2026-12-18"],
    nonOfficialNames: { "2026-03-20": "Eid holiday", "2026-03-21": "Eid holiday", "2025-03-30": "Eid holiday", "2026-12-31": "New Year Eve" },
    cells: { "2026-12-10": { a: "M", b: "O" }, "2026-12-11": { a: "N", b: "M" } },
  });
  expect(onDutyFor(d, ["2026-12-10"])).toEqual({ people: ["Ali"], duties: 1 });
  expect(onDutyFor(d, ["2026-12-10", "2026-12-11"])).toEqual({ people: ["Ali", "Bea"], duties: 3 });
  expect(nameSuggestions(d)).toEqual(["Eid holiday", "New Year Eve"]);
  expect(yearListText(d, 2026).split("\n")).toEqual([
    "Non-official days 2026 · Emergency Room",
    "Every Friday",
    "• Fri 20 Mar – Sat 21 Mar (2 days) · Eid holiday",
    "• Thu 31 Dec · New Year Eve",
    "Official as usual: Fri 18 Dec",
  ]);
});
