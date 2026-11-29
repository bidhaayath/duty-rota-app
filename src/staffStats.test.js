import { datesIn, monthRange, periodRange, periodLabel, rangeText, codeCountsFor } from "./staffStats";
import { weekTotalsFor } from "./rotaCounts";

const staff = { id: "s1", name: "Aishath", leavePeriods: [{ type: "annual", start: "2026-12-10", end: "2026-12-12" }] };
const data = {
  codes: [
    { id: "M", code: "M", counts: "morning" },
    { id: "N", code: "N", counts: "night" },
    { id: "OFF", code: "OFF", counts: "off" },
  ],
  nonOfficial: [],
  staff: [staff],
  cells: {
    "2026-11-30": { s1: "M" },
    "2026-12-01": { s1: "N" },
    "2026-12-02": { s1: [{ code: "M", post: "" }, { code: "N", post: "" }] }, // split day
    "2026-12-03": { s1: "OFF" },
    "2026-12-11": { s1: "N" }, // inside annual leave: not counted
    "2026-10-31": { s1: "N" }, // outside the range used below
  },
};

test("datesIn is inclusive and crosses month ends", () => {
  expect(datesIn("2026-11-29", "2026-12-02")).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
  expect(datesIn("2026-12-02", "2026-12-01")).toEqual([]);
  expect(datesIn("2026-01-01", "2026-12-31")).toHaveLength(365);
});

test("monthRange and periodRange", () => {
  expect(monthRange("2026-12-15")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  expect(monthRange("2026-01-15", -1)).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  expect(monthRange("2028-03-03", -1)).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  expect(periodRange("lastAndThis", "2026-12-15")).toEqual({ from: "2026-11-01", to: "2026-12-31" });
  expect(periodRange("last3", "2026-12-15")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
  expect(periodRange("year", "2026-12-15")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  expect(periodRange("month", "2026-12-15")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
});

test("periodLabel", () => {
  expect(periodLabel({ from: "2026-12-01", to: "2026-12-31" })).toBe("Dec 2026");
  expect(periodLabel({ from: "2026-11-01", to: "2026-12-31" })).toBe("Nov – Dec 2026");
  expect(periodLabel({ from: "2026-12-01", to: "2027-01-31" })).toBe("Dec 2026 – Jan 2027");
  expect(periodLabel({ from: "2026-01-01", to: "2026-12-31" })).toBe("2026");
});

test("rangeText gives the exact dates", () => {
  expect(rangeText("2026-12-01", "2026-12-31")).toBe("1–31 Dec 2026");
  expect(rangeText("2026-11-01", "2026-12-31")).toBe("1 Nov – 31 Dec 2026");
  expect(rangeText("2026-12-28", "2027-01-03")).toBe("28 Dec 2026 – 3 Jan 2027");
});

test("codeCountsFor counts both duties of a split day and skips leave", () => {
  const r = periodRange("lastAndThis", "2026-12-15");
  expect(codeCountsFor(data, staff, datesIn(r.from, r.to))).toEqual({ M: 2, N: 2, OFF: 1 });
});

test("codeCountsFor agrees with the rota's own shift totals", () => {
  const dates = datesIn("2026-11-01", "2026-12-31");
  const byCode = codeCountsFor(data, staff, dates);
  const t = weekTotalsFor(data, staff, dates);
  expect(byCode.M).toBe(t.morning);
  expect(byCode.N).toBe(t.night);
  expect(byCode.OFF).toBe(t.off);
});

test("not employed days are skipped", () => {
  const late = { ...staff, startDate: "2026-12-02" };
  expect(codeCountsFor(data, late, datesIn("2026-11-01", "2026-12-31"))).toEqual({ M: 1, N: 1, OFF: 1 });
  expect(codeCountsFor(data, null, ["2026-12-01"])).toEqual({});
});
