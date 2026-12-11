import React, { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { toPng } from "html-to-image";
import {
  Users, LayoutDashboard, Settings, CalendarRange, Plus, Trash2,
  ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Check, X, Pencil, Coins, Plane, Printer, BarChart3,
  AlertTriangle, ArrowDownAZ, HelpCircle, Search, ArrowLeftRight, MessageCircle, Image,
  User, Briefcase, Eye, RotateCcw, Wand2, FileSpreadsheet, Palette, ImageDown, Home as HomeIcon,
  Copy, ClipboardPaste, Coffee, Upload, Eraser, Download, Zap
} from "lucide-react";
import supabase from "./supabaseClient";
import RequestsTab from "./RequestsTab";
import SmartRosterTab from "./SmartRosterTab";
import AssistantPanel from "./AssistantPanel";
import { exportRotaToExcel } from "./rotaExcel";
import RosterImportDialog from "./RosterImportDialog";
import RotaActions from "./RotaActions";
import { effectivePlan, deptPlanLoading } from "./deptPlan";
import { tagDept, ownedByMe, deptAllowance, ownerLevel } from "./deptAllowance";
import { useRotaHistory, UndoRedoButtons } from "./useRotaHistory";
import SideMenu from "./SideMenu";
import { LEAVE_STYLES, LEAVE_TYPE_OPTIONS, styleFor } from "./leaveTypes";
import LeaveTab, { LeavePrint, saveLeaveExcel } from "./LeaveTab";
/* The rota's counting rules (cells, leave, employment, totals and coverage)
   live in rotaCounts.js so Ini's month preview counts the same way. */
import {
  FRIDAY, DUTY_CATS, isNonOff, leaveOn, codeByIdOf, entriesOf, cellEntries, isEmployedOn,
  weekTotalsFor, dayCountFor, isWeeklyNonOff, weeklyNonOffOf, weeklyWords, nonOffNameOf,
} from "./rotaCounts";
import NonOfficialTab, { HolidayIcon } from "./NonOfficialTab";
import Dashboard from "./Dashboard";
import StatsDashboard from "./StatsDashboard";
import DateRangePicker from "./DateRangePicker";
import { buildStatsModel } from "./statsModel";
import { codeCountsFor, datesIn, periodRange, rangeText } from "./staffStats";
import InviteDialog from "./InviteDialog";
import StaffAccessCell, { useOrgAccess } from "./StaffAccessCell";

// Load this user's saved rota. Tries Supabase first, then a local backup,
// and finally falls back to a fresh empty rota so the app ALWAYS loads.
const loadUserRota = async () => {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      // Ordered + limit 1 instead of maybeSingle: once multi-department
      // arrives a user can own several rota rows, and maybeSingle would
      // throw on the second one. Oldest row = the original rota.
      const { data: rows } = await supabase
        .from("rotas")
        .select("rota_data")
        .eq("user_id", user.id)
        .order("created_at", { ascending: true })
        .limit(1);
      const row = rows && rows[0];
      if (row && row.rota_data) return row.rota_data;
    }
  } catch (e) {
    console.error("Supabase load failed, using local backup:", e);
  }
  // No localStorage fallback: the old "rota:v2" key wasn't keyed by user,
  // so on shared browsers it could hand one account's rota to another.
  return null;
};

// Save the rota to a local backup (instant) and Supabase (cross-device).
// Both are wrapped so a failure never breaks the app.
// Returns true on success, false on failure. The caller uses this to warn
// the person on screen — a save that silently fails is worse than one that
// visibly fails, because the person keeps working believing it's safe.
const saveUserRota = async (rotaData) => {
  // Local backup dropped: it was a global per-browser key and could cross accounts.
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return true; // nobody logged in yet — nothing to report as failed
    // Update-by-id (or insert if none) rather than upsert on user_id: the
    // upsert needed the one-rota-per-user uniqueness rule, which
    // multi-department removes. This path works with or without it.
    const { data: existing } = await supabase
      .from("rotas")
      .select("id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true })
      .limit(1);
    const payload = { title: rotaData.title || "Duty Rota", rota_data: rotaData };
    let error;
    if (existing && existing[0]) {
      ({ error } = await supabase.from("rotas").update(payload).eq("id", existing[0].id));
    } else {
      ({ error } = await supabase.from("rotas").insert({ user_id: user.id, ...payload }));
    }
    if (error) { console.error("Supabase save failed:", error); return false; }
    return true;
  } catch (e) {
    console.error("Supabase save failed:", e);
    return false;
  }
};

/* ─────────────── Departments ───────────────
   One login can own several departments, each with its own rota row.
   Everyone currently trialing gets the Plus-level limit; the paywall
   tiers will feed this number later.                                 */

// The columns every department row is read with. organisation_id is what
// the server counts the allowance by; owner_user_id says who may delete it.
const DEPT_COLS = "id, name, created_at, organisation_id, owner_user_id";

// my_org_id() — the organisation the server counts this person's allowance
// against. undefined when it could not be asked, which deptAllowance treats
// as unknown; null is a real answer: no organisation.
const fetchMyOrgId = async () => {
  try {
    const { data, error } = await supabase.rpc("my_org_id");
    return error ? undefined : (data ?? null);
  } catch (e) {
    return undefined;
  }
};

// Lists this user's departments, and self-heals accounts that predate the
// department system (or signed up between migration and deploy): any rota
// without a department gets one, named after the rota's title.
// Returns the departments together with my_org_id(), so the app learns
// which departments are its own in the same moment it learns of them.
const setupDepartments = async () => {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { deps: [], myOrgId: undefined };
    let { data: deps } = await supabase
      .from("departments")
      .select(DEPT_COLS)
      .order("created_at", { ascending: true });
    deps = (deps || []).map((d) => tagDept(d, user.id));
    const { data: orphans } = await supabase
      .from("rotas").select("id, title")
      .is("department_id", null).eq("user_id", user.id);
    for (const o of orphans || []) {
      const { data: d } = await supabase
        .from("departments")
        .insert({ owner_user_id: user.id, name: (o.title || "").trim() || "Department 1" })
        .select(DEPT_COLS).single();
      if (d) {
        await supabase.from("rotas").update({ department_id: d.id }).eq("id", o.id);
        deps.push(tagDept(d, user.id));
      }
    }
    if (deps.length === 0) {
      // Only someone who owns this account should get a starter department.
      // An invited manager or employee who has not been assigned one yet
      // would otherwise have a department created for them inside the
      // customer's organisation, owned by the wrong person.
      // Note: organisation_members has RLS enabled with no policies yet, so
      // this read returns nothing and the behaviour is unchanged until those
      // policies exist. It is in place now so the guard is ready when they are.
      const { data: membership } = await supabase
        .from("organisation_members")
        .select("role").eq("user_id", user.id).limit(1);
      const role = membership && membership[0] ? membership[0].role : null;
      if (role === null || role === "owner") {
        const { data: d } = await supabase
          .from("departments")
          .insert({ owner_user_id: user.id, name: "Department 1" })
          .select(DEPT_COLS).single();
        if (d) deps.push(tagDept(d, user.id));
      }
    }
    // Asked after the inserts above, because a brand-new account's first
    // department may be what gives it an organisation.
    return { deps, myOrgId: await fetchMyOrgId() };
  } catch (e) {
    console.error("Department setup failed, falling back to single-rota mode:", e);
    return { deps: [], myOrgId: undefined }; // legacy mode — the app still loads
  }
};

// Last version seen from the server for each department, and the promise
// chain each department's saves queue through — see saveRotaFor below.
const rotaVersions = new Map();
const saveQueues = new Map();

const loadRotaFor = async (deptId) => {
  try {
    const { data: rows } = await supabase
      .from("rotas").select("rota_data, version")
      .eq("department_id", deptId)
      // A department can hold more than one rota row once several people
      // share it, so pick deliberately rather than letting Postgres choose:
      // the most-developed row wins, oldest first as a tie-break. Without
      // this, limit(1) can return a stale copy and the rota looks empty.
      .order("version", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(1);
    const row = rows && rows[0];
    if (row && row.rota_data) {
      rotaVersions.set(deptId, row.version == null ? 1 : row.version);
      return row.rota_data;
    }
  } catch (e) {
    console.error("Supabase load failed, using local backup:", e);
  }
  try {
    const local = localStorage.getItem("rota:v2:" + deptId);
    if (local) {
      // The local copy carries no version, so forget any remembered one —
      // otherwise the next save could believe it knows the server's state.
      rotaVersions.delete(deptId);
      return JSON.parse(local);
    }
  } catch (e) { /* ignore */ }
  return null;
};

// Returns true on success, false on failure — see note on saveUserRota above.
// onConflict, if given, is called when another save reached the server first
// and this save was discarded rather than overwriting it.
const doSaveRotaFor = async (deptId, rotaData, onConflict) => {
  try {
    localStorage.setItem("rota:v2:" + deptId, JSON.stringify(rotaData));
  } catch (e) { /* ignore */ }
  try {
    // getSession() reads the session from local storage; getUser() validates
    // the token over the network, so it fails when offline and can also clear
    // the session as a side effect.
    const { data: { session } } = await supabase.auth.getSession();
    const user = session && session.user;
    if (!deptId) return true; // nothing to save yet — not a failure
    if (!user) { console.error("Rota save failed: no session."); return false; }
    const { data: existing, error: selectError } = await supabase
      .from("rotas").select("id, version").eq("department_id", deptId)
      // Must match loadRotaFor's ordering exactly. If this picked a
      // different row than the one on screen, the save would overwrite a
      // rota the user never opened.
      .order("version", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(1);
    if (selectError) { console.error("Supabase save failed:", selectError); return false; }
    const payload = { title: rotaData.title || "Duty Rota", rota_data: rotaData };
    let error;
    if (existing && existing[0]) {
      const row = existing[0];
      const known = rotaVersions.has(deptId) ? rotaVersions.get(deptId) : row.version;
      const { data: updated, error: updateError } = await supabase
        .from("rotas")
        .update({ ...payload, version: known + 1 })
        .eq("id", row.id).eq("version", known)
        .select("id");
      error = updateError;
      if (!error && (!updated || updated.length === 0)) {
        // Zero rows with no error means either someone else saved first (our
        // version no longer matches) or the write was refused for another
        // reason entirely — e.g. an RLS policy blocking it because a trial
        // expired. Only a changed server version proves a real conflict, so
        // re-read it before assuming one and looping the user into repeated
        // conflict alerts they can never resolve.
        const { data: recheck } = await supabase
          .from("rotas").select("version").eq("id", row.id).limit(1);
        const serverVersion = recheck && recheck[0] ? recheck[0].version : null;
        if (serverVersion === known) {
          // The database deliberately refused this write (e.g. an RLS policy
          // blocking it because a trial expired) rather than losing it — the
          // paywall banner already explains why. Returning false here would
          // surface the save-status indicator's connection-error banner,
          // which would be both wrong and alarming on top of that message.
          console.warn("Rota save refused (not a version conflict): write did not apply.");
          return true;
        }
        /* Returning plain false here made the caller show the connection-error
           banner — "check your internet, do not close this tab" — beside the
           conflict banner that was already explaining the real situation.
           Two messages, one of them wrong and alarming. A conflict is not a
           failure to reach the server, so it says so. */
        console.warn("Rota save conflict: version mismatch, the edit is held for recovery.");
        if (onConflict) onConflict();
        return "conflict";
      }
      if (!error) rotaVersions.set(deptId, known + 1);
    } else {
      ({ error } = await supabase.from("rotas").insert({ user_id: user.id, department_id: deptId, version: 1, ...payload }));
      if (!error) rotaVersions.set(deptId, 1);
    }
    if (error) { console.error("Supabase save failed:", error); return false; }
    return true;
  } catch (e) {
    console.error("Supabase save failed:", e);
    return false;
  }
};

// Queues saves per department so two saves for the same department never run
// concurrently — otherwise both could read the same version and one would
// always lose to the version-conflict check above.
const saveRotaFor = (deptId, rotaData, onConflict) => {
  const prior = saveQueues.get(deptId) || Promise.resolve();
  const next = prior.catch(() => {}).then(() => doSaveRotaFor(deptId, rotaData, onConflict));
  saveQueues.set(deptId, next);
  return next;
};

// Version tracking lives at module level so it survives re-renders — but that
// also means it survives a sign-out. Clearing it stops a new session from
// inheriting the previous account's version numbers and seeing false conflicts.
export const resetRotaVersionTracking = () => {
  rotaVersions.clear();
  saveQueues.clear();
};

/* ─────────────────── Design tokens ─────────────────── */
const T = {
  ink: "#0E3A47", inkSoft: "#3A5F6B", mist: "#E4F2F8", card: "#FFFFFF",
  line: "#D3E5EC", lagoon: "#0D4F61", coral: "#E4604E", leaf: "#3FA46A",
  sand: "#F4B860", dusk: "#6C7BD9", night: "#2E3358",
};

const DAY_NAMES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
// The redesign's page background: soft blue light over the pale page colour.
const PAGE_BG = "radial-gradient(700px 500px at 8% 4%, #A6DCF0 0%, rgba(166,220,240,0) 70%), radial-gradient(600px 600px at 100% 38%, #9FCDE0 0%, rgba(159,205,224,0) 70%), radial-gradient(700px 500px at 50% 100%, #BDE6F1 0%, rgba(189,230,241,0) 70%), " + T.mist;
// Leave types, their look and the custom colours live in leaveTypes.js.
// Which leave column a code feeds. "leave" is the catch-all that feeds the
// Other leave column; sl/frl/ml feed their own, so a code like N/FRL can be
// counted as FRL without being named "FRL". Newer codes say so explicitly via `counts`.
// Rotas saved before this existed have every leave code on counts:"leave", so
// fall back to the code text — that keeps their SL/FRL/ML tallies unchanged.
const leaveBucket = (code) => {
  if (["sl", "frl", "ml"].includes(code.counts)) return code.counts;
  if (code.counts !== "leave") return null;
  const c = (code.code || "").toUpperCase();
  return c === "SL" ? "sl" : c === "FRL" ? "frl" : c === "ML" ? "ml" : "other";
};

/* ─────────────────── Date helpers ─────────────────── */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = (n) => String(n).padStart(2, "0");
const dstr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseD = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return dstr(d); };
/* Back to the start of whatever this ward calls a week. 0 is Sunday, 1 is
   Monday, matching JavaScript's own day numbering so nothing has to be
   translated on the way through. Sunday unless the rota says otherwise,
   which is what every rota created before this setting existed assumes. */
const startOfWeek = (s, firstDay = 0) => {
  const d = parseD(s);
  return addDays(s, -((((d.getDay() - firstDay) % 7) + 7) % 7));
};
const niceDate = (s) => parseD(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const shortDate = (s) => parseD(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
// Footer stamp for exports — the moment the PDF/image was generated, not any rota date.
const exportGeneratedAt = () => {
  const n = new Date();
  return `Generated on ${niceDate(dstr(n))}, ${n.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })}`;
};
const spanDays = (a, b) => Math.round((parseD(b) - parseD(a)) / 86400000) + 1;
const datesBetween = (from, to) => {
  const out = []; let d = from;
  while (d <= to) { out.push(d); d = addDays(d, 1); }
  return out;
};
const monthStart = () => { const n = new Date(); return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-01`; };
const monthEnd = () => { const n = new Date(); return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate())}`; };
const luminance = (hex) => {
  const c = hex.replace("#", "");
  const r = parseInt(c.slice(0, 2), 16), g = parseInt(c.slice(2, 4), 16), b = parseInt(c.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
};
const textOn = (bg) => (luminance(bg) > 0.6 ? "#142B33" : "#FFFFFF");
// Strip a leading title before taking the first name, with or without the
// full stop. Without this "DR. AHMED" reduces to "DR." — the title rather
// than the person — and every doctor in a unit looks identical on the rota,
// in the on-call picker and along the bottom of every chart.
const NAME_TITLES = /^(dr|prof|mr|mrs|ms|mstr|sr|srn|rn|en)\.?\s+/i;
const stripTitle = (name) => (name || "").replace(NAME_TITLES, "").trim();
const shortName = (name) => (stripTitle(name).split(" ")[0] || (name || "").trim());
// Three people can all be called Ali. shortName keeps only the first word,
// so they would appear as three identical options in the on-call dropdown
// and picking the right one becomes guesswork. Show the shortest label that
// is still unique among the people selectable that day: the first name when
// nobody else shares it, the full name (with designation, if set) when they do.
const uniqueLabel = (staff, pool) => {
  const short = shortName(staff.name);
  // Compared case-insensitively: "RN AMINATH" and "Aminath Easa" are two
  // different people who both go by Aminath, however they were typed in.
  const key = short.toLowerCase();
  const shared = pool.filter((p) => shortName(p.name).toLowerCase() === key).length > 1;
  if (!shared) return short;
  const others = pool.filter((p) => p.id !== staff.id
    && stripTitle(p.name).toLowerCase() === stripTitle(staff.name).toLowerCase()).length > 0;
  return others && staff.designation ? `${staff.name} — ${staff.designation}` : staff.name;
};
// Designation is a separate, optional field. Compact views (rota grid,
// exports, dropdowns) show "Name — Designation" when set, or just the
// name when it is not — so existing staff entered before this feature
// display exactly as they always have.
const displayName = (staff) => (staff.designation ? `${staff.name} — ${staff.designation}` : staff.name);


/* The first duty in a cell. For anything that still shows or compares a
   single code, this is the one it means. */
const firstCodeId = (data, date, staffId) => {
  const e = cellEntries(data, date, staffId);
  return e.length ? e[0].code : "";
};
/* "Does this cell include this duty" — replaces === comparisons, which
   would silently miss a code sitting second in a split duty. */
const cellHasCode = (data, date, staffId, codeId) =>
  cellEntries(data, date, staffId).some((e) => e.code === codeId);

/* Cell notes live in a separate map so all the duty-counting code, which
   reads cells[date][staffId] as a plain code id, keeps working unchanged.
   data.cellMeta[date][staffId] = { note?: string }                        */
const cellMetaOf = (data, date, staffId) => (data.cellMeta?.[date]?.[staffId]) || null;

/* Duty exchanges. When a duty is changed from what was originally rostered,
   the cell remembers what it WAS and who asked for the change:
     cellMeta[date][staffId].exchange = { originalCode: "<code id>",
                                          originalPost: "<post id>",
                                          requestedBy: "staff"|"manager" }
   originalCode "" means the cell was originally empty. Marking is manual and
   is never cleared automatically — changing the duty back to the original
   code leaves the mark in place until the user clears it. */
const exchangeOf = (data, date, staffId) => cellMetaOf(data, date, staffId)?.exchange || null;
const EXCHANGE_BY = {
  staff:   { label: "Requested by staff",  short: "Staff",   icon: User,      color: "#2F6DB5", bg: "#E7F0FA" },
  manager: { label: "Changed by manager",  short: "Manager", icon: Briefcase, color: "#A5731B", bg: "#FBF1DC" },
};

// Is this person employed at any point inside [from, to]?
const employedInRange = (staff, from, to) => {
  if (staff.startDate && staff.startDate > to) return false;
  if (staff.endDate && staff.endDate < from) return false;
  return true;
};
// "Former staff" = has an end date that has already passed
const isFormer = (staff) => !!staff.endDate && staff.endDate < dstr(new Date());
// Staff to show for a given week (any day of that week overlaps employment)
const staffForDays = (data, days) =>
  data.staff.filter((s) => days.some((d) => isEmployedOn(s, d)));

// Only staff employed at some point in [from, to] appear in records/stats
const recordsFor = (data, from, to) => {
  const codeById = codeByIdOf(data);
  const dates = datesBetween(from, to);
  return data.staff.filter((s) => employedInRange(s, from, to)).map((s) => {
    const t = { morning: 0, afternoon: 0, evening: 0, night: 0, other: 0, release: 0, off: 0, fridayOff: 0, nonOfficialDuty: 0, nonOfficialDates: [], leaveByCode: {}, leaveByBucket: { sl: 0, frl: 0, ml: 0, other: 0 }, daysOnDuty: 0, splitDays: 0 };
    dates.forEach((date) => {
      if (!isEmployedOn(s, date)) return;
      if (leaveOn(s, date)) return;
      const codes = cellEntries(data, date, s.id).map((e) => codeById(e.code)).filter(Boolean);
      if (!codes.length) return;

      // Shift columns count each duty worked.
      codes.forEach((code) => {
        if (DUTY_CATS.includes(code.counts)) t[code.counts]++;
        const bucket = leaveBucket(code);
        if (bucket) {
          t.leaveByCode[code.code.toUpperCase()] = (t.leaveByCode[code.code.toUpperCase()] || 0) + 1;
          t.leaveByBucket[bucket]++;
        }
      });

      // Everything below describes the DAY, so it counts once.
      const duties = codes.filter((c) => DUTY_CATS.includes(c.counts));
      if (duties.length) {
        t.daysOnDuty++;
        if (duties.length > 1) t.splitDays++;
        if (isNonOff(data, date)) {
          t.nonOfficialDuty++;
          t.nonOfficialDates.push({ date, code: duties.map((c) => c.code).join(" + ") });
        }
      }
      // A day off is a day, not a duty: an "off" cell is counted once.
      if (codes.some((c) => c.counts === "off")) {
        t.off++;
        if (parseD(date).getDay() === FRIDAY) t.fridayOff++;
      }
    });
    // All leave periods count calendar days inside the selected range
    const rawOverlap = (p) => {
      const st = p.start > from ? p.start : from, e = p.end < to ? p.end : to;
      return st > e ? 0 : spanDays(st, e);
    };
    const annualDays = (s.leavePeriods || []).filter((p) => p.type === "annual")
      .reduce((a, p) => a + rawOverlap(p), 0);
    const maternityDays = (s.leavePeriods || []).filter((p) => p.type === "maternity")
      .reduce((a, p) => a + rawOverlap(p), 0);
    /* SL, FRL and ML can be a rota code or a leave period; both land in the
       same column. A day inside a period never reaches the cell count above
       (leaveOn skips it), so no day is counted twice. */
    const periodDays = (type) => (s.leavePeriods || []).filter((p) => p.type === type)
      .reduce((a, p) => a + rawOverlap(p), 0);
    // Pre-maternity, paternity, emergency and custom periods count as calendar days
    const otherPeriodDays = (s.leavePeriods || [])
      .filter((p) => !["annual", "maternity", "sl", "frl", "ml"].includes(p.type))
      .reduce((a, p) => a + rawOverlap(p), 0);
    const sl = t.leaveByBucket.sl + periodDays("sl");
    const frl = t.leaveByBucket.frl + periodDays("frl");
    const ml = t.leaveByBucket.ml + periodDays("ml");
    const otherLeave = t.leaveByBucket.other + otherPeriodDays;
    return {
      staff: s, ...t, annualDays, maternityDays, otherPeriodDays, sl, frl, ml, otherLeave,
      // Days the person was on duty. Previously this summed the shift
      // columns, which is the same number until a cell can hold two
      // duties -- then a split day would wrongly count twice. Counting
      // days keeps it the figure people check against payment.
      totalDuty: t.daysOnDuty,
      splitDays: t.splitDays,
      // Kept separately because the organisation-level statistic
      // legitimately measures shifts worked, not days.
      dutyShifts: t.morning + t.afternoon + t.evening + t.night + t.other + t.release,
    };
  });
};

const DEFAULT_CODES = [
  { id: "M",    code: "M",      label: "Morning duty",         color: "#F4B860", counts: "morning" },
  { id: "MR",   code: "M(R)",   label: "Morning request",      color: "#E8A33D", counts: "morning" },
  { id: "A",    code: "A",      label: "Afternoon duty",       color: "#8FBF6B", counts: "afternoon" },
  { id: "AR",   code: "A(R)",   label: "Afternoon request",    color: "#6E9E4C", counts: "afternoon" },
  { id: "N",    code: "N",      label: "Night duty",           color: "#6FA8DC", counts: "night" },
  { id: "NR",   code: "N(R)",   label: "Night request",        color: "#4A82BC", counts: "night" },
  { id: "E",    code: "E",      label: "Evening duty",         color: "#8E7CC3", counts: "evening" },
  { id: "RD",   code: "RD",     label: "Release duty (other unit)", color: "#C08552", counts: "release" },
  { id: "OFF",  code: "OFF",    label: "Off day",              color: "#FFFFFF", counts: "off" },
  { id: "NOFF", code: "(N)OFF", label: "Off after night",      color: "#E8EEF2", counts: "off" },
  { id: "SL",   code: "SL",     label: "Sick leave",           color: "#F0A090", counts: "sl" },
  { id: "FRL",  code: "FRL",    label: "Family related leave", color: "#D98BD3", counts: "frl" },
  { id: "ML",   code: "ML",     label: "Medical leave",        color: "#5E3A87", counts: "ml" },
];

const seed = () => ({
  staff: [],
  // Copy, not the shared DEFAULT_CODES array itself — otherwise editing or
  // deleting a code in one rota would mutate the app's master default list.
  codes: DEFAULT_CODES.map((c) => ({ ...c })),
  // These defaults have now been offered, so they are never re-added later.
  seededCodes: DEFAULT_CODES.map((c) => c.code.toUpperCase()),
  cells: {},
  cellMeta: {},
  onCall: {},
  nonOfficial: [],
  /* Posts: where a person is stationed while working a duty — Front Gate,
     Security Room, Cashier. A duty says WHEN, a post says WHERE. Off by
     default: a hospital ward has no use for them and should never be shown
     the option unless it asks for it. */
  posts: [],
  postsEnabled: false,
  /* Split duties: two duties on one day — a morning and an evening with a
     break between. Common in restaurants and security teams, unheard of on a
     hospital ward, so it is off unless a department asks for it. */
  splitEnabled: false,
  fridayRule: true,
  // 0 = Sunday, 1 = Monday. Sunday in the Maldives; Europe mostly runs Monday.
  weekStartsOn: 0,
  eveningEnabled: false,
  logo: "",
  title: "ENTER AREA NAME",
  // Which kind of workplace this is. Stored once at setup so signups can be
  // grouped by industry. Empty = not answered yet (accounts created before
  // this field existed keep working exactly as they always have).
  industry: "",
});

// The sample staff that earlier versions seeded — removed on load if untouched
const SAMPLE_STAFF = {
  s1: "RN SHAUSAN NASHID", s2: "RN BIDHAAYATH THOIBA", s3: "RN SAIDHA RASHEED",
  s4: "SRN AISHATH EENA", s5: "SRN AISHATH SOLIH", s6: "RN RIUYA HASHIM",
};

const migrate = (d) => {
  const yr = new Date().getFullYear();
  // Remove earlier seeded sample staff (only exact id+name matches, so renamed/real entries are kept)
  const sampleIds = d.staff.filter((s) => SAMPLE_STAFF[s.id] === s.name).map((s) => s.id);
  if (sampleIds.length) {
    d.staff = d.staff.filter((s) => !sampleIds.includes(s.id));
    Object.values(d.cells).forEach((day) => sampleIds.forEach((id) => delete day[id]));
  }
  d.staff.forEach((s) => {
    if (!Array.isArray(s.leavePeriods)) s.leavePeriods = [];
    if (s.maternity) s.leavePeriods.push({ id: uid(), type: "maternity", start: `${yr}-01-01`, end: `${yr}-12-31` });
    delete s.maternity;
    // Employment dates: blank means "always employed" / "still employed"
    if (s.startDate === undefined) s.startDate = "";
    if (s.endDate === undefined) s.endDate = "";
    // Designation is new and optional. Existing staff (entered before this
    // feature) get a blank designation — their name stays exactly as typed,
    // nothing is auto-split or guessed.
    if (s.designation === undefined) s.designation = "";
  });
  if (d.welcomeDismissed === undefined) d.welcomeDismissed = false;
  // Posts are new. Every rota saved before this feature gets an empty list
  // and the feature switched off, so nothing about it changes.
  if (!Array.isArray(d.posts)) d.posts = [];
  if (d.postsEnabled === undefined) d.postsEnabled = false;
  if (d.splitEnabled === undefined) d.splitEnabled = false;
  if (!d.cellMeta) d.cellMeta = {};
  if (!d.onCall) d.onCall = {};
  if (!Array.isArray(d.nonOfficial)) d.nonOfficial = [];
  if (d.fridayRule === undefined) d.fridayRule = true;
  // Rotas saved before the week could be set began on Sunday, so that is
  // what they keep. Nobody's view shifts underneath them on upgrade.
  if (d.weekStartsOn === undefined) d.weekStartsOn = 0;
  // New accounts answer this at signup; existing accounts get an empty
  // string and are quietly prompted the first time they open Settings.
  if (d.industry === undefined) d.industry = "";
  // Evening shift is opt-in: most units run 3 shifts, so the row/column only
  // exists for rotas that turn it on (e.g. 4-shift Ramadan rosters).
  if (d.eveningEnabled === undefined) d.eveningEnabled = false;
  if (d.logo === undefined) d.logo = "";
  // Default codes are seeded ONCE, not re-added on every load. seededCodes
  // records every default that has already been offered to this rota, so a
  // code the user deliberately deleted stays deleted instead of reappearing
  // at the next login. A default that has never been seeded (i.e. one added
  // to the app after this rota was created) is still delivered normally.
  //
  // Existing rotas have no seededCodes list yet. They are treated as having
  // already been offered every current default — which is true, because the
  // old code force-added all of them on every load.
  if (!Array.isArray(d.seededCodes)) {
    d.seededCodes = DEFAULT_CODES.map((c) => c.code.toUpperCase());
  }
  const have = new Set(d.codes.map((c) => c.code.toUpperCase()));
  const seeded = new Set(d.seededCodes.map((c) => String(c).toUpperCase()));
  DEFAULT_CODES.forEach((c) => {
    const key = c.code.toUpperCase();
    if (!seeded.has(key)) {
      if (!have.has(key)) d.codes.push({ ...c });
      d.seededCodes.push(key);
    }
  });
  const mr = d.codes.find((c) => c.code.toUpperCase() === "M(R)");
  if (mr && /relief/i.test(mr.label)) mr.label = "Morning request";
  // The SL/FRL/ML default codes used to count as the generic "leave". Now each
  // has its own category. Point them at it so Settings, the columns and the
  // charts all agree. Only the untouched defaults are moved — if someone
  // deliberately set one to something else, we leave their choice alone.
  const DEFAULT_LEAVE = { SL: "sl", FRL: "frl", ML: "ml" };
  d.codes.forEach((c) => {
    const want = DEFAULT_LEAVE[(c.code || "").toUpperCase()];
    if (want && c.counts === "leave") c.counts = want;
  });
  return d;
};

/* ─────────────────── Shared UI ─────────────────── */
/* forwardRef so a caller can point at the underlying element — the chart
   exports capture a Card directly. A plain function component drops a ref
   silently, so the capture would simply find nothing. */
const Card = React.forwardRef(({ children, style, className }, ref) => (
  <div ref={ref} className={["dr-card", className].filter(Boolean).join(" ")} style={{ background: T.card, border: `1px solid ${T.line}`, borderRadius: 14, padding: 18, ...style }}>{children}</div>
));
const Btn = ({ children, onClick, kind = "primary", small, style, disabled, "aria-label": ariaLabel }) => {
  const kinds = {
    primary: { background: T.lagoon, color: "#fff" },
    ghost: { background: "transparent", color: T.ink, border: `1px solid ${T.line}` },
    danger: { background: "#FBEAE7", color: T.coral },
  };
  return (
    <button className="dr-btn" onClick={onClick} disabled={disabled} aria-label={ariaLabel} style={{
      fontFamily: "inherit", cursor: disabled ? "not-allowed" : "pointer", border: "none",
      borderRadius: 10, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6,
      padding: small ? "6px 12px" : "10px 16px", fontSize: small ? 13 : 14,
      opacity: disabled ? 0.5 : 1, ...kinds[kind], ...style,
    }}>{children}</button>
  );
};
const Field = ({ label, children }) => (
  <label className="dr-field" style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5, fontWeight: 600, color: T.inkSoft }}>
    {label}{children}
  </label>
);
const inputStyle = {
  fontFamily: "inherit", fontSize: 14, padding: "9px 11px", borderRadius: 9,
  border: `1px solid ${T.line}`, background: "#fff", color: T.ink, outline: "none",
  width: "100%", boxSizing: "border-box",
};
const th = { padding: "9px 10px", borderBottom: `1px solid ${T.line}`, fontSize: 11.5, textAlign: "left", color: T.inkSoft, whiteSpace: "nowrap" };
const td = { padding: "8px 10px", borderBottom: `1px solid ${T.line}`, fontSize: 13, whiteSpace: "nowrap" };

const LeaveChip = ({ type, period }) => {
  const s = period ? styleFor(period) : LEAVE_STYLES[type]; const Icon = s.icon;
  return (
    <span style={{ fontSize: 11.5, background: s.bg, color: s.fg, borderRadius: 999, padding: "3px 9px", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 4 }}>
      <Icon size={11} /> {s.label}
    </span>
  );
};

const RangePicker = ({ range, setRange }) => {
  const preset = (n) => {
    const now = new Date();
    const d = new Date(now.getFullYear(), now.getMonth() + n, 1);
    setRange({ from: dstr(d), to: dstr(new Date(d.getFullYear(), d.getMonth() + 1, 0)) });
  };
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap" }}>
      <Field label="From"><input type="date" style={{ ...inputStyle, width: "auto" }} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
      <Field label="To"><input type="date" style={{ ...inputStyle, width: "auto" }} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
      <Btn kind="ghost" small onClick={() => preset(0)}>This month</Btn>
      <Btn kind="ghost" small onClick={() => preset(-1)}>Last month</Btn>
    </div>
  );
};

// Group consecutive leave days in a week into merged segments
const weekSegments = (staff, days) => {
  const segs = [];
  let i = 0;
  while (i < days.length) {
    // Days outside this person's employment window are shown as greyed, non-editable
    if (!isEmployedOn(staff, days[i])) {
      let j = i;
      while (j + 1 < days.length && !isEmployedOn(staff, days[j + 1])) j++;
      const before = staff.startDate && days[i] < staff.startDate;
      segs.push({ kind: "notEmployed", span: j - i + 1, before });
      i = j + 1;
      continue;
    }
    const p = leaveOn(staff, days[i]);
    if (!p) { segs.push({ kind: "cell", date: days[i], span: 1 }); i++; continue; }
    let j = i;
    while (j + 1 < days.length) {
      if (!isEmployedOn(staff, days[j + 1])) break;
      const q = leaveOn(staff, days[j + 1]);
      if (q && q.id === p.id) j++; else break;
    }
    segs.push({ kind: "leave", period: p, span: j - i + 1 });
    i = j + 1;
  }
  return segs;
};

/* Leave typed as rota codes (SL, FRL, ML, other leave codes), and release
   duty (RD, a code that counts as "release"): the same code
   on 4 or more days in a row is drawn as one band, like a leave period —
   "FRL (26 Nov – 29 Nov)". Screen only, and only for plain cells: a day with
   a note, an exchange mark or a second duty stays its own cell. Tapping a
   band splits it back into cells for editing (`open` holds those keys).
   Nothing is saved; the cells and their counting are unchanged. */
/* One code in an export legend: "M = Morning duty (08:00–16:00)", the
   hours only when the code has them (Duty Codes → Starts / Ends). */
const legendOf = (c) => `${c.code} = ${c.label || c.code}${c.start && c.end ? ` (${c.start}–${c.end})` : ""}`;
/* Named non-official days ("Eid holiday") in the range, for the line under
   an export's legend: "Non-official days: 12 Dec Hospital anniversary · …".
   Empty when none of the days has a name. */
const DAY_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const nonOffName = (data, date) => (isNonOff(data, date) ? nonOffNameOf(data, date) : "");
const namedDaysLine = (data, days) => {
  const named = days.map((d) => [d, nonOffName(data, d)]).filter(([, n]) => n);
  return named.length ? `Non-official days: ${named.map(([d, n]) => `${niceDate(d)} ${n}`).join(" · ")}` : "";
};
/* A person's break on one day, kept beside the note:
   cellMeta[date][staffId].breakTime = { start: "12:00", end: "13:00" }.
   breakOf gives "12:00–13:00", or "" when there is none. */
const breakOf = (data, date, staffId) => {
  const b = cellMetaOf(data, date, staffId)?.breakTime;
  return b && b.start && b.end ? `${b.start}–${b.end}` : "";
};
// A code's hours as one string, "07:30–15:30", or "" when it has none.
const timeOf = (c) => (c && c.start && c.end ? `${c.start}–${c.end}` : "");

const RUN_MIN = 4;
// Exports always draw the bands (nothing is "tapped open" there).
const NO_OPEN_RUNS = new Set();
const joinLeaveRuns = (data, staffId, segs, open) => {
  const leaveCodeOf = (date) => {
    if (cellMetaOf(data, date, staffId)) return null;
    const entries = cellEntries(data, date, staffId);
    if (entries.length !== 1) return null;
    const code = data.codes.find((c) => c.id === entries[0].code);
    return code && (leaveBucket(code) || code.counts === "release" || code.counts === "other") ? code : null;
  };
  /* A band's dates are the whole run, like a leave period's: a run that
     carries on past the days on screen (PVT DUTY to 23 Nov, viewed 15–21 Nov)
     says so. Only plain days on duty count; a leave period, a day outside
     the person's employment, or a different code ends the run. */
  const staff = data.staff.find((x) => x.id === staffId);
  const sameRunOn = (date, codeId) => !!staff && isEmployedOn(staff, date) && !leaveOn(staff, date) && leaveCodeOf(date)?.id === codeId;
  const runEdge = (date, codeId, dir) => {
    let d = date;
    for (let n = 0; n < 400 && sameRunOn(addDays(d, dir), codeId); n++) d = addDays(d, dir);
    return d;
  };
  const out = [];
  let k = 0;
  while (k < segs.length) {
    const seg = segs[k];
    const code = seg.kind === "cell" ? leaveCodeOf(seg.date) : null;
    if (!code) { out.push(seg); k++; continue; }
    let j = k;
    while (j + 1 < segs.length && segs[j + 1].kind === "cell" && leaveCodeOf(segs[j + 1].date)?.id === code.id) j++;
    const len = j - k + 1;
    // Only stretch past the screen from its edges; a run that ends inside the view ends there.
    const start = k === 0 ? runEdge(seg.date, code.id, -1) : seg.date;
    const end = j === segs.length - 1 ? runEdge(segs[j].date, code.id, 1) : segs[j].date;
    const whole = spanDays(start, end);
    const key = `${staffId}:${start}:${code.id}`;
    if (whole >= RUN_MIN && len >= 2 && !open.has(key)) {
      out.push({ kind: "codeRun", code, start, end, span: len, key });
    } else {
      for (let x = k; x <= j; x++) out.push(segs[x]);
    }
    k = j + 1;
  }
  return out;
};

/* ─────────────────── App ─────────────────── */
/* ─────────────────── First-time welcome guide ───────────────────
   Shows for new accounts. Each step ticks itself off automatically as
   the user completes it, and the card disappears once all three are
   done (or if the user dismisses it). Dismissal is stored in the rota
   data itself, so it stays dismissed across devices.                  */
function WelcomeGuide({ data, update, setTab }) {
  if (data.welcomeDismissed) return null;

  const step1 = data.title !== "ENTER AREA NAME" && data.title.trim() !== "";
  const step2 = data.staff.length > 0;
  const step3 = Object.keys(data.cells || {}).some((d) => Object.keys(data.cells[d] || {}).length > 0);
  if (step1 && step2 && step3) return null; // fully set up — nothing to show

  const dismiss = () => update((d) => { d.welcomeDismissed = true; return d; });

  const Row = ({ done, n, text, action, goto }) => (
    <div style={{ display: "flex", alignItems: "center", gap: 11, padding: "9px 0", borderBottom: `1px solid ${T.line}` }}>
      <span style={{
        flexShrink: 0, width: 24, height: 24, borderRadius: "50%",
        background: done ? T.lagoon : "#fff", border: `2px solid ${done ? T.lagoon : T.line}`,
        color: "#fff", display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 12, fontWeight: 700,
      }}>
        {done ? <Check size={14} /> : <span style={{ color: T.inkSoft }}>{n}</span>}
      </span>
      <span style={{ flex: 1, fontSize: 13.5, color: done ? T.inkSoft : T.ink, textDecoration: done ? "line-through" : "none" }}>{text}</span>
      {!done && (
        <button onClick={() => setTab(goto)} style={{
          fontFamily: "inherit", fontSize: 12.5, fontWeight: 700, cursor: "pointer",
          background: T.lagoon, color: "#fff", border: "none", borderRadius: 7, padding: "6px 13px", whiteSpace: "nowrap",
        }}>{action}</button>
      )}
    </div>
  );

  return (
    <Card style={{ marginBottom: 18, border: `1.5px solid ${T.lagoon}` }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
        <div>
          <h3 style={{ margin: "0 0 3px", fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 16 }}>👋 Welcome! Three steps to get set up</h3>
          <p style={{ margin: "0 0 6px", fontSize: 12.5, color: T.inkSoft }}>Each step ticks itself off as you go. The full guide is in the Help tab any time.</p>
        </div>
        <button onClick={dismiss} title="Hide this guide" style={{ background: "none", border: "none", cursor: "pointer", color: T.inkSoft, padding: 4 }}>
          <X size={16} />
        </button>
      </div>
      <Row done={step1} n={1} text="Give your area or ward a name" action="Open Settings" goto="settings" />
      <Row done={step2} n={2} text="Add your staff members" action="Open Staff" goto="staff" />
      <Row done={step3} n={3} text="Fill in your first duty on the weekly rota" action="Open Rota" goto="rota" />
    </Card>
  );
}

export default function DutyRota({ locked = false, features: viewerFeatures = null, staffLimit: viewerStaffLimit = null, departmentLimit = null, role = null, roleKnown = false, orgName = "", onSaveOrgName = null, canEditOrgName = false, onOpenBilling = null, userEmail = "", onOpenAdmin = null }) {
  const [data, setData] = useState(null);
  /* Role and editability belong to a person IN A DEPARTMENT, not to a person.
     Someone can own their own organisation and be a manager in another: at
     home their own lapsed plan makes them view-only, while in the shared
     department the paying owner's plan still lets them edit. Asking "is this
     user locked?" has no single answer, so we ask the database per department
     and look up whichever one is on screen. */
  const [deptPerms, setDeptPerms] = useState(null); // null = not loaded yet
  const [departments, setDepartments] = useState([]);
  // my_org_id(), set together with the departments. undefined = unknown.
  const [myOrgId, setMyOrgId] = useState(undefined);
  const [deptId, setDeptId] = useState(null); // null = legacy single-rota mode
  // The organisation name belongs to the DEPARTMENT, not to the viewer. A
  // manager looking at someone else's department must see — and export —
  // that organisation's name, never their own.
  const [deptOrg, setDeptOrg] = useState(null);
  useEffect(() => {
    let cancelled = false;
    if (!deptId) { setDeptOrg(null); return; }
    (async () => {
      const { data, error } = await supabase.rpc("department_org", { p_dept_id: deptId });
      if (cancelled) return;
      setDeptOrg(error || !data || !data.ok ? null : data);
    })();
    return () => { cancelled = true; };
  }, [deptId]);
  const effectiveOrgName = deptOrg ? deptOrg.name : orgName;
  const ownsThisOrg = deptOrg ? !!deptOrg.is_owner : true;
  /* The plan belongs to the DEPARTMENT too: billing follows its owner, so a
     manager in someone else's department gets that owner's Smart Roster,
     logo and staff cap — better or worse than their own. Tagged with the
     department it answers for, so a late reply for the one just left is
     ignored. Until it lands, or if it fails, the viewer's own plan applies,
     as it always did. The department allowance stays on the viewer's plan. */
  const [deptPlan, setDeptPlan] = useState(null);
  useEffect(() => {
    let cancelled = false;
    if (!deptId) { setDeptPlan(null); return; }
    (async () => {
      const { data, error } = await supabase.rpc("department_plan", { p_dept: deptId });
      if (cancelled) return;
      // A failure is still an answer: it ends the loading state and falls
      // back to the viewer's own plan.
      setDeptPlan(error || !data || !data.ok ? { deptId, ok: false } : { ...data, deptId });
    })();
    return () => { cancelled = true; };
  }, [deptId]);
  const { features, staffLimit } = effectivePlan(
    { features: viewerFeatures, staffLimit: viewerStaffLimit }, deptPlan, deptId);
  const [deptMenuOpen, setDeptMenuOpen] = useState(false);
  const switchingDept = useRef(false); // guards the autosave while a switch loads
  const [tab, setTab] = useState("rota");
  /* "Edit details" on the rota's name card opens this person's form in the
     Staff tab. Cleared once the Staff tab has opened it. */
  const [staffToEdit, setStaffToEdit] = useState(null);
  /* Sunday to begin with, because the rota has not loaded yet and its
     setting is not known. The effect further down realigns this the moment
     it is, so a Monday ward sees a Monday without ever seeing a flicker of
     the wrong week. */
  const [weekStart, setWeekStart] = useState(startOfWeek(dstr(new Date())));
  const [rotaView, setRotaView] = useState("weekly");
  const [monthRange, setMonthRange] = useState(() => {
    const t = new Date();
    return {
      start: dstr(new Date(t.getFullYear(), t.getMonth(), 1)),
      end: dstr(new Date(t.getFullYear(), t.getMonth() + 1, 0)),
    };
  });
  // The rota table and its PDF both render whatever this range is —
  // 7 days in weekly view, up to 32 in monthly.
  const rotaDays = rotaView === "monthly"
    ? (() => {
        const out = [];
        let d = monthRange.start;
        while (d <= monthRange.end && out.length < 45) { out.push(d); d = addDays(d, 1); }
        return out;
      })()
    : Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const [range, setRange] = useState({ from: monthStart(), to: monthEnd() });
  const [statRange, setStatRange] = useState({ from: monthStart(), to: monthEnd() });
  const [printView, setPrintView] = useState(null);
  // Off by default, so an export looks exactly as it always has unless the
  // person asks for the plain version.
  const [rotaOnly, setRotaOnly] = useState(false);
  // Which staff details sit beside the name on the rota export, and whether
  // the on-call row is printed. Like orientOverride, not persisted — they
  // last as long as the app is open.
  const [exportCols, setExportCols] = useState({ designation: true, contact: false, email: false, recc: false });
  const [showOnCall, setShowOnCall] = useState(true);
  // Print orientation. null = automatic (weekly portrait, monthly landscape),
  // which is what every export did before this control existed. Setting it
  // to "portrait"/"landscape" is the customer overriding that choice. It is
  // deliberately NOT persisted to the database — it is a print preference,
  // and it lasts as long as the app is open.
  const [orientOverride, setOrientOverride] = useState(null);
  const printBodyRef = useRef(null);
  // Tracks whether the last save to the server succeeded, so a failure is
  // shown on screen instead of only appearing in the browser console where
  // nobody using the app will ever see it.
  const [saveStatus, setSaveStatus] = useState("idle"); // "idle" | "saving" | "saved" | "error"
  const saveAttempt = useRef(0); // lets a stale save's result be ignored if a newer one has started

  useEffect(() => {
    // Retire the pre-multi-department localStorage key. It was a global,
    // per-browser cache (not per-user), so on a browser that had ever been
    // used by another account it would poison fresh sign-ups with that
    // account’s data. setupDepartments already self-heals orphan rotas from
    // the server, so this fallback path is no longer needed for anyone.
    try { localStorage.removeItem("rota:v2"); } catch (e) { /* ignore */ }

    (async () => {
      const { deps, myOrgId: orgId } = await setupDepartments();
      setMyOrgId(orgId);
      if (deps.length > 0) {
        setDepartments(deps);
        switchingDept.current = true;
        setDeptId(deps[0].id);
        const saved = await loadRotaFor(deps[0].id);
        const first = saved ? migrate(saved) : seed();
        /* Same treatment as every other load. Without it this one path still
           saved on open, and syncedRef stayed empty — which would have made
           the app offer to restore work nobody had done. A brand-new account
           lands here with a seeded rota; not writing it is correct, and their
           first real edit creates the row. */
        markSynced(first);
        justLoadedRef.current = first;
        setData(first);
        switchingDept.current = false;
      } else {
        // Departments unreachable — legacy mode so nobody is locked out.
        // Server-only load; the shared localStorage fallback would cross
        // accounts, so it’s intentionally not consulted here.
        const saved = await loadUserRota();
        const legacy = saved ? migrate(saved) : seed();
        markSynced(legacy);
        justLoadedRef.current = legacy;
        setData(legacy);
      }
    })();
  }, []);

  // Guards against re-entry if several queued saves conflict in quick
  // succession — only the first should trigger a reload.
  const reloadingRef = useRef(false);
  const [othersEditing, setOthersEditing] = useState(false);
  /* The rota exactly as it last came from, or went to, the server. Offering
     to restore work has to mean "you changed something and it was not saved",
     not "your screen differs from theirs". Without this, refreshing while up
     to date offered to put back changes the person never made. */
  const syncedRef = useRef(null);
  /* The rota that has just been loaded from the server and put on screen.

     Opening a department used to save it straight back. switchingDept is set
     false on the line after setData, but React runs effects after rendering,
     so by the time the autosave effect looked at the flag it was already
     false — the effect saw fresh data and wrote it out again. Every open
     bumped the version, which is why simply viewing a rota in a second
     browser made the first one stale and produced conflicts nobody caused.

     Comparing by identity rather than a flag closes the timing gap: this is
     the exact object we just loaded, so there is nothing to save. */
  const justLoadedRef = useRef(null);
  const hasUnsavedWork = (mine) => {
    if (!mine) return false;
    if (!syncedRef.current) return true;   // nothing to compare with — keep it
    try { return JSON.stringify(mine) !== syncedRef.current; }
    catch (e) { return true; }
  };
  const markSynced = (d) => {
    try { syncedRef.current = d ? JSON.stringify(d) : null; }
    catch (e) { syncedRef.current = null; }
  };
  /* The edit that lost the race, held so it can be put back. Previously a
     conflict showed an alert and loaded the other version, and whatever the
     person had just done existed nowhere afterwards — a month of rota could
     go for having pressed save a second later than someone else. */
  const [lostEdit, setLostEdit] = useState(null);

  const handleSaveConflict = async () => {
    if (reloadingRef.current) return;
    reloadingRef.current = true;
    // Keep a copy of what was on screen before their version replaces it.
    setData((mine) => { if (hasUnsavedWork(mine)) setLostEdit(mine); return mine; });
    switchingDept.current = true;
    setData(null);
    const fresh = await loadRotaFor(deptId);
    const loaded = fresh ? migrate(fresh) : seed();
    markSynced(loaded);
    justLoadedRef.current = loaded;
    setData(loaded);
    // Their version is now the one on screen, so the warning above it would
    // be stale — the recovery banner takes over from here.
    setOthersEditing(false);
    switchingDept.current = false;
    reloadingRef.current = false;
  };

  /* Put the kept edit back. It saves over their version, which is why the
     button says so plainly rather than calling itself "restore". */
  const restoreLostEdit = () => {
    if (!lostEdit) return;
    setData(lostEdit);
    setLostEdit(null);
  };

  /* Load the newest version on demand. Anything unsaved is kept first, so
     pressing this can never be the thing that loses someone their work — it
     behaves exactly as a save conflict does, but at a moment of their
     choosing rather than by surprise. */
  const [refreshing, setRefreshing] = useState(false);
  const reloadLatest = async () => {
    if (!deptId || refreshing) return;
    setRefreshing(true);
    setData((mine) => { if (hasUnsavedWork(mine)) setLostEdit(mine); return mine; });
    switchingDept.current = true;
    const fresh = await loadRotaFor(deptId);
    const loaded = fresh ? migrate(fresh) : seed();
    markSynced(loaded);
    justLoadedRef.current = loaded;
    setData(loaded);
    setOthersEditing(false);
    switchingDept.current = false;
    setRefreshing(false);
  };

  /* ── Someone else is in here ──
     A quiet check every half minute for a version newer than the one this
     screen is working from. It cannot prevent a collision, but it turns one
     into a warning beforehand rather than a surprise afterwards: told early,
     most people simply message the other person and take turns.

     One small read per department every 30 seconds, and only while a rota is
     actually open — the tab is skipped entirely when hidden, so a forgotten
     tab in a background window costs nothing. */
  /* Depends on whether a rota is open, not on its contents. Watching the data
     itself tore the timer down and built it again on every single edit, so the
     thirty seconds never elapsed for anyone who was actually typing — the one
     person the warning is for. */
  const rotaIsOpen = !!data;
  useEffect(() => {
    if (!deptId || !rotaIsOpen) return undefined;
    let alive = true;
    const check = async () => {
      if (document.hidden) return;
      const known = rotaVersions.get(deptId);
      if (known == null) return;
      try {
        const { data: rows } = await supabase
          .from("rotas").select("version").eq("department_id", deptId)
          // Same ordering as the load and the save, or this could read a
          // different row and report a conflict that is not there.
          .order("version", { ascending: false })
          .order("created_at", { ascending: true })
          .limit(1);
        const server = rows && rows[0] ? rows[0].version : null;
        if (alive) setOthersEditing(server != null && server > known);
      } catch (e) { /* offline or blocked — say nothing rather than guess */ }
    };
    const id = setInterval(check, 30000);
    return () => { alive = false; clearInterval(id); };
  }, [deptId, rotaIsOpen]);

  useEffect(() => {
    if (!data || switchingDept.current) return;
    // Exactly what the server just gave us — saving it back would write for
    // no reason and make every other open copy look out of date.
    // Deliberately not cleared here. In development React runs effects twice,
    // and clearing on the first pass would let the second one save after all.
    // The next real edit produces a different object, so the check fails then
    // and the save happens as it should.
    if (data === justLoadedRef.current) return;
    const myAttempt = ++saveAttempt.current;
    setSaveStatus("saving");
    const run = deptId ? saveRotaFor(deptId, data, handleSaveConflict) : saveUserRota(data);
    run.then((ok) => {
      // If another save started while this one was in flight, its result
      // is the one that matters — ignore this older, now-stale result.
      if (saveAttempt.current !== myAttempt) return;
      // A save that landed makes this the server's copy too.
      if (ok === true) markSynced(data);
      /* A conflict is already explained by its own banner, and the work is
         held rather than lost — so the indicator simply goes quiet instead of
         reporting an error that would contradict it. */
      setSaveStatus(ok === "conflict" ? "idle" : (ok ? "saved" : "error"));
    });
    // handleSaveConflict is recreated each render but always closes over the
    // current deptId, so it's intentionally left out of this dependency list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, deptId]);

  // Lets the warning banner's "Try saving again" button re-run the same save
  // without requiring the person to make another edit first.
  const retrySave = () => {
    if (!data) return;
    setData((d) => structuredClone(d));
  };

  const switchDept = async (id) => {
    if (id === deptId) return;
    /* A held edit belongs to the department it was made in. Carrying it across
       would offer to "put back" one department's rota on top of another's,
       which would not restore anything — it would overwrite. Leaving is the
       moment that offer expires. */
    setLostEdit(null);
    setOthersEditing(false);
    switchingDept.current = true;
    setData(null);
    setDeptId(id);
    const saved = await loadRotaFor(id);
    const opened = saved ? migrate(saved) : seed();
    markSynced(opened);
    justLoadedRef.current = opened;
    setData(opened);
    switchingDept.current = false;
  };

  // The database refuses two departments with the same name for one person
  // (unique index on owner_user_id + name). Postgres reports that as code
  // 23505. Without this, the person just sees a generic "could not create"
  // and has no idea the name was the problem.
  const isDuplicateNameError = (error) =>
    error && (error.code === "23505" || /duplicate key|unique constraint/i.test(error.message || ""));

  const plural = (n) => `${n} department${n === 1 ? "" : "s"}`;

  // Why canManageDepts is false, for the add and delete handlers.
  const cannotManageDeptsReason = () => {
    if (!ownerRole.known) return "Your access could not be checked just now. Please reload and try again.";
    if (!ownerRole.isOwner) return "Only the owner of the organisation can add or delete departments.";
    return "This department is view-only right now, so departments cannot be added or deleted.";
  };

  /* The INSERT policy enforces the allowance, so a refusal is the server's
     final word. Postgres reports an RLS refusal as 42501, which on its own
     cannot say whether the limit was the reason, so ask the same two
     functions the policy uses. */
  const refusedAddMessage = async () => {
    try {
      const [{ data: lim, error: e1 }, { data: count, error: e2 }] = await Promise.all([
        supabase.rpc("department_limit"),
        supabase.rpc("org_department_count"),
      ]);
      if (!e1 && !e2 && lim != null && count != null && count >= lim) {
        return `Your plan includes up to ${plural(lim)}, and your organisation already has ${count}.\n\nUpgrade to add more.`;
      }
    } catch (e) { /* fall through to the general reason */ }
    return "The department could not be created. Your plan may need renewing, or your access may not allow adding departments here.";
  };

  const addDepartment = async () => {
    // Checked here, not only by hiding the button: hiding is presentation.
    if (!canManageDepts) { window.alert(cannotManageDeptsReason()); return; }
    // A prediction only — the server has the final say. With nothing to
    // predict from, the insert goes ahead and the server decides.
    if (allowance.addPrediction === false) {
      window.alert(`Your plan includes up to ${plural(departmentLimit)}. Upgrade to add more.`);
      return;
    }
    const name = window.prompt("Name for the new department:", allowance.nextName);
    if (!name || !name.trim()) return;
    const clean = name.trim();
    // Catch it here first so the person gets a clear answer straight away,
    // rather than a database error. Only their own organisation's names can
    // clash — a department shared from elsewhere is not theirs to collide with.
    if (allowance.nameTaken(clean)) {
      window.alert(`You already have a department called "${clean}".\n\nPlease choose a different name.`);
      return;
    }
    const { data: { user } } = await supabase.auth.getUser();
    const { data: d, error } = await supabase
      .from("departments")
      .insert({ owner_user_id: user.id, name: clean })
      .select(DEPT_COLS).single();
    if (error || !d) {
      window.alert(isDuplicateNameError(error)
        ? `You already have a department called "${clean}".\n\nPlease choose a different name.`
        : error?.code === "42501"
          ? await refusedAddMessage()
          : "Could not create the department. Please try again.");
      return;
    }
    setDepartments((prev) => [...prev, tagDept(d, user.id)]);
    // A first department can be what gives an account its organisation.
    if (myOrgId == null) fetchMyOrgId().then(setMyOrgId);
    // Same as switching: a held edit belongs to the department it was made
    // in and must not follow you into a brand-new one.
    setLostEdit(null);
    setOthersEditing(false);
    switchingDept.current = true;
    setData(null);
    setDeptId(d.id);
    /* Deliberately not marked as just-loaded: a new department has no rota
       row yet, and letting this first save through is what creates it. */
    setData(seed());
    switchingDept.current = false;
  };

  const renameDepartment = async () => {
    const cur = departments.find((x) => x.id === deptId);
    if (!cur) return;
    const name = window.prompt("Rename department:", cur.name);
    if (!name || !name.trim() || name.trim() === cur.name) return;
    const clean = name.trim();
    // Same check as adding — a rename can collide with an existing name too.
    if (allowance.nameTaken(clean, deptId)) {
      window.alert(`You already have a department called "${clean}".\n\nPlease choose a different name.`);
      return;
    }
    // Row-level security refuses a non-owner's rename WITHOUT returning an
    // error — the update simply changes nothing. Asking for the changed rows
    // back is the only way to tell success from a silent refusal.
    const { data: renamed, error } = await supabase
      .from("departments").update({ name: clean }).eq("id", deptId).select("id");
    if (error) {
      window.alert(isDuplicateNameError(error)
        ? `You already have a department called "${clean}".\n\nPlease choose a different name.`
        : "Could not rename the department. Please try again.");
      return;
    }
    if (!renamed || renamed.length === 0) {
      window.alert("Only the owner of this department can rename it.");
      return;
    }
    setDepartments((prev) => prev.map((x) => (x.id === deptId ? { ...x, name: clean } : x)));
  };

  const deleteDepartment = async () => {
    const cur = departments.find((x) => x.id === deptId);
    if (!cur) return;
    // Checked here, not only by hiding the menu item.
    if (!canManageDepts) { window.alert(cannotManageDeptsReason()); return; }
    if (!ownedByMe(cur)) {
      window.alert("Only the person who created this department can delete it.");
      return;
    }
    if (!allowance.canDelete(deptId)) {
      window.alert(allowance.known
        ? "You need at least one department of your own."
        : "Your departments could not be checked just now, so nothing can be deleted. Please reload and try again.");
      return;
    }
    if (!window.confirm(`Delete "${cur.name}" and ALL its rota data?\n\nThis cannot be undone.`)) return;
    // rotas does not cascade, so its rows have to go first.
    const { error: rotaErr } = await supabase.from("rotas").delete().eq("department_id", deptId);
    const { data: gone, error: depErr } = rotaErr
      ? { data: null, error: rotaErr }
      : await supabase.from("departments").delete().eq("id", deptId).select("id");
    if (rotaErr || depErr) { window.alert("Could not delete the department. Please try again."); return; }
    /* RLS refuses a delete WITHOUT an error — it simply removes nothing — so
       only the rows coming back prove it happened. By now the rota rows are
       already gone; the copy on screen and in this browser is not. */
    if (!gone || gone.length === 0) {
      window.alert(
        `"${cur.name}" could not be deleted, but its rota had already been removed from the server.\n\n` +
        "The rota is still open on this screen. Please don't close this tab — export it before trying again."
      );
      return;
    }
    try { localStorage.removeItem("rota:v2:" + deptId); } catch (e) { /* ignore */ }
    const remaining = departments.filter((x) => x.id !== deptId);
    setDepartments(remaining);
    await switchDept(remaining[0].id);
  };

  useEffect(() => {
    if (!printView) return;
    // Close the export screen once a print job completes. No longer
    // auto-opens the print dialog — the user picks Print/Save as PDF or
    // Save as image explicitly, which is the only way both buttons are
    // reachable (cancelling the browser dialog would close the screen).
    const done = () => setPrintView(null);
    window.addEventListener("afterprint", done);
    return () => window.removeEventListener("afterprint", done);
  }, [printView]);

  // Every edit in the whole app flows through this one function, so this
  // single gate makes the entire rota view-only when the trial has ended.
  // Viewing and PDF export still work.
  const update = (fn) => {
    if (editBlocked && !viewOnlyRole) {
      alert(currentPerm
        ? "This department is view-only right now.\n\nThe subscription that covers it has lapsed. Once it is renewed you can edit again — nothing has been lost."
        : "Your free trial has ended, so the rota is view-only for now.\n\nYou can still view everything and export PDFs. To keep editing, use the Subscribe button at the top.");
      return;
    }
    if (viewOnlyRole) {
      alert("You have view-only access to this rota.\n\nYou can see everything and export PDFs. Ask the owner or a manager if a change needs making.");
      return;
    }
    if (currentDeptLocked) {
      alert("This department is view-only on your current plan.\n\nYour plan includes " + departmentLimit + " department" + (departmentLimit === 1 ? "" : "s") + ". You can still view and export this one — upgrade to edit it again.");
      return;
    }
    setData((d) => fn(structuredClone(d)));
  };

  /* Reloaded whenever the set of departments changes, so a newly created or
     newly shared department gets its own answer rather than inheriting one.
     Failure is quiet and leaves deptPerms null, which falls back to the
     person-level props below — the behaviour before any of this existed. */
  useEffect(() => {
    let cancelled = false;
    supabase.rpc("my_departments").then(({ data: rows, error }) => {
      if (cancelled || error || !Array.isArray(rows)) return;
      const m = new Map();
      rows.forEach((r) => m.set(r.department_id, {
        // Not is_owner: that is owner_user_id = auth.uid(), which the rows
        // already carry as ownerIsMe from the moment they load.
        role: r.role, canEdit: r.can_edit,
      }));
      setDeptPerms(m);
    });
    return () => { cancelled = true; };
  }, [departments]);

  /* The answer for the department currently on screen. Until the lookup
     lands — or in legacy single-rota mode, where there is no department —
     fall back to the person-level props so nothing changes for the accounts
     that have only ever belonged to one organisation. */
  const currentPerm = (deptPerms && deptId) ? deptPerms.get(deptId) : null;
  const deptRole = currentPerm ? currentPerm.role : role;
  const viewOnlyRole = deptRole === "employee";
  /* Owner-only actions — adding and deleting departments, granting manager
     access — fail closed: a role nobody has answered for is not "owner".
     A real null from my_role() (no membership row, an account from before
     invites) still is, exactly as before. */
  const ownerRole = ownerLevel({ deptRole: currentPerm?.role, accountRole: role, accountRoleKnown: roleKnown });
  const isOwnerLevel = ownerRole.isOwner;
  // Whether editing is blocked HERE: either this department's organisation is
  // not paying, or this person's role in it does not allow writing.
  const editBlocked = currentPerm ? !currentPerm.canEdit : locked;
  // Who may add or delete departments. The buttons and the handlers both
  // read this one value.
  const canManageDepts = isOwnerLevel && !editBlocked && !viewOnlyRole;

  /* Department allowance. A plan limits the departments in the person's
     ORGANISATION — the same count the server makes — and not every
     department they can see. Departments shared from another organisation
     are covered by that owner's plan and never locked by this one. The
     first `departmentLimit` stay editable and anything beyond that is
     read-only until they upgrade; the saved data is never touched. null =
     unlimited. Worked out here, above the early returns, because undo
     needs it too and must never disagree with the edit gate. */
  const allowance = deptAllowance({
    departments, myOrgId, limit: departmentLimit, accountRole: role, accountRoleKnown: roleKnown,
  });
  const currentDeptLocked = allowance.isLocked(deptId);

  /* Changing the setting would otherwise leave the rota sitting on a date
     that is no longer the start of a week — showing Wednesday to Tuesday
     until the next click. */
  const firstDay = data?.weekStartsOn ?? 0;
  useEffect(() => { setWeekStart((w) => startOfWeek(w, firstDay)); }, [firstDay]);

  /* ── Undo / redo ──
     Watches the rota itself rather than hooking into each edit, so every
     change anywhere in the app is undoable — including in tabs that do not
     know this exists. It has to sit ABOVE the early return below, because a
     hook cannot come after one.

     Undo writes to the rota directly, so it needs the department lock too,
     or a view-only department could be edited through it. */
  const history = useRotaHistory(data, setData, deptId, { disabled: editBlocked || currentDeptLocked || viewOnlyRole });
  /* The "Ask Ini" bar on Smart Roster hands its note to Ini (a new n each
     time), and Ini says when it is busy, so the bar's Ini can look it. Only
     where Ini itself is shown — the same check as below. */
  const [iniAsk, setIniAsk] = useState(null);
  const [iniWorking, setIniWorking] = useState(false);
  const iniShown = !!deptId && !viewOnlyRole && !editBlocked && !currentDeptLocked;
  // Who is signed in, read once: Ini's greetings and "Quiet Ini" are kept per person.
  const [iniUser, setIniUser] = useState(null);
  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data: s }) => {
      if (alive) setIniUser((s && s.session && s.session.user && s.session.user.id) || null);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // The department dropdown, shared by the phone header and the side menu.
  // Only one of the two is ever on screen (the other is display: none).
  const deptMenuBody = (
    <>
            <div
              onClick={() => setDeptMenuOpen(false)}
              style={{ position: "fixed", inset: 0, zIndex: 59, pointerEvents: deptMenuOpen ? "auto" : "none" }}
            />
            <div
              className="dr-deptmenu-panel"
              inert={!deptMenuOpen}
              style={{
                position: "absolute", top: "115%", left: 0, zIndex: 60, minWidth: 240,
                background: "rgba(255,255,255,0.8)", WebkitBackdropFilter: "blur(20px) saturate(180%)", backdropFilter: "blur(20px) saturate(180%)", color: T.ink, borderRadius: 16, border: "1px solid rgba(255,255,255,0.9)",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.85), 0 12px 30px rgba(14,58,71,0.18)", overflow: "hidden",
                transformOrigin: "top left",
                opacity: deptMenuOpen ? 1 : 0,
                transform: deptMenuOpen ? "scale(1) translateY(0)" : "scale(0.96) translateY(-4px)",
                pointerEvents: deptMenuOpen ? "auto" : "none",
              }}
            >
                  {(() => {
                    // Never waits on my_departments(), so nothing moves between
                    // the two groups when it lands.
                    const owned = departments.filter(allowance.showsAsMine);
                    const member = departments.filter((d) => !allowance.showsAsMine(d));
                    const renderDept = (d) => {
                      const ro = allowance.isLocked(d.id);
                      return (
                        <button key={d.id} onClick={() => { setDeptMenuOpen(false); switchDept(d.id); }} style={{
                          fontFamily: "inherit", display: "flex", alignItems: "center", gap: 8, width: "100%",
                          padding: "10px 14px", border: "none", background: d.id === deptId ? "rgba(13,79,97,0.08)" : "transparent",
                          fontSize: 13.5, fontWeight: d.id === deptId ? 700 : 500, cursor: "pointer", textAlign: "left",
                        }}>
                          {d.id === deptId ? <Check size={14} color={T.lagoon} /> : <span style={{ width: 14 }} />}
                          <span style={{ flex: 1 }}>{d.name}</span>
                          {ro && <span title="View-only on your current plan" style={{ fontSize: 11, color: "#A5731B", background: "#FBF1DC", border: "1px solid #E7D9B8", borderRadius: 999, padding: "1px 7px", fontWeight: 700 }}>🔒 View only</span>}
                        </button>
                      );
                    };
                    return (
                      <>
                        {owned.length > 0 && (
                          <div style={{ padding: "8px 14px 4px", fontSize: 11, fontWeight: 700, color: T.inkSoft, textTransform: "uppercase", letterSpacing: 0.4 }}>My Organisation</div>
                        )}
                        {owned.map(renderDept)}
                        {member.length > 0 && (
                          <div style={{ padding: "8px 14px 4px", fontSize: 11, fontWeight: 700, color: T.inkSoft, textTransform: "uppercase", letterSpacing: 0.4 }}>My Membership</div>
                        )}
                        {member.map(renderDept)}
                      </>
                    );
                  })()}
                  <div style={{ borderTop: `1px solid ${T.line}` }}>
                    {canManageDepts && (
                      <button onClick={() => { setDeptMenuOpen(false); addDepartment(); }} style={{
                        fontFamily: "inherit", display: "flex", alignItems: "center", gap: 8, width: "100%",
                        padding: "10px 14px", border: "none", background: "transparent", fontSize: 13,
                        fontWeight: 600, color: T.lagoon, cursor: "pointer", textAlign: "left",
                      }}><Plus size={14} /> Add department</button>
                    )}
                    {!viewOnlyRole && isOwnerLevel && (
                      <button onClick={() => { setDeptMenuOpen(false); renameDepartment(); }} style={{
                        fontFamily: "inherit", display: "flex", alignItems: "center", gap: 8, width: "100%",
                        padding: "10px 14px", border: "none", background: "transparent", fontSize: 13,
                        fontWeight: 600, cursor: "pointer", textAlign: "left",
                      }}><Pencil size={14} /> Rename this department</button>
                    )}
                    {/* Only once the role is actually known — an owner whose
                        role lookups failed is not "a member". */}
                    {ownerRole.known && !isOwnerLevel && (
                      <div style={{ padding: "10px 14px", fontSize: 12, color: T.inkSoft, lineHeight: 1.5, borderTop: `1px solid ${T.line}` }}>
                        You're a member of this department. Only its owner can add or delete departments here.
                      </div>
                    )}
                    {canManageDepts && allowance.canDelete(deptId) && (
                      <button onClick={() => { setDeptMenuOpen(false); deleteDepartment(); }} style={{
                        fontFamily: "inherit", display: "flex", alignItems: "center", gap: 8, width: "100%",
                        padding: "10px 14px", border: "none", background: "transparent", fontSize: 13,
                        fontWeight: 600, color: T.coral, cursor: "pointer", textAlign: "left",
                      }}><Trash2 size={14} /> Delete this department</button>
                    )}
                  </div>
                </div>
    </>
  );
  const deptName = (departments.find((d) => d.id === deptId) || {}).name || "Department";
  const sideDeptSwitcher = departments.length > 0 ? (
    <div style={{ position: "relative" }}>
      <button type="button" className="dr-deptbtn edr-navbtn" onClick={() => setDeptMenuOpen((o) => !o)}
        aria-expanded={deptMenuOpen} title={`Switch department — viewing ${deptName}`} style={{
          fontFamily: "inherit", display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 52,
          padding: "8px 12px", borderRadius: 16, background: "rgba(255,255,255,0.08)",
          border: "1px solid rgba(255,255,255,0.14)", color: "#FFFFFF", textAlign: "left", cursor: "pointer",
        }}>
        <Users size={18} aria-hidden="true" style={{ flex: "none", color: "#5FC4D6" }} />
        <span className="edr-hide" style={{ display: "flex", flexDirection: "column", gap: 2, flex: 1, minWidth: 0 }}>
          <span style={{ fontSize: 11, color: "#9FC6D2", letterSpacing: "0.04em", textTransform: "uppercase" }}>Viewing</span>
          <span style={{ fontWeight: 600, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{deptName}</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" className="edr-hide dr-deptmenu-chevron" style={{ flex: "none", transform: deptMenuOpen ? "rotate(180deg)" : "none" }} />
      </button>
      {deptMenuBody}
    </div>
  ) : null;
  // Side menu order from the redesign. Statistics, Staff Records and
  // Insights sit together under Reports, with a switch at the top of the page.
  const REPORT_TABS = [["stats", "Statistics"], ["records", "Staff Records"], ["insights", "Insights"]];
  const inReports = REPORT_TABS.some(([id]) => id === tab);
  const sideItems = [
    { id: "dashboard", label: "Home", icon: HomeIcon },
    { id: "rota", label: "Rota", icon: CalendarRange },
    { id: "codes", label: "Duty Codes", icon: Palette },
    { id: "staff", label: "Staff", icon: Users },
    { id: "requests", label: "Duty Requests", icon: MessageCircle },
    { id: "smart", label: "Smart Roster", icon: Wand2 },
    { id: "leave", label: "Leave", icon: Plane },
    { id: "reports", label: "Reports", icon: BarChart3 },
    { id: "nonofficial", label: "Non-official days", icon: HolidayIcon },
    { id: "settings", label: "Settings", icon: Settings },
    { id: "sep", divider: true },
    { id: "help", label: "Help", icon: HelpCircle },
    { id: "account", label: "Your account", icon: User },
  ];
  // Home and its own screens (Your account, Subscription history, Members).
  const HOME_TABS = { dashboard: "home", account: "account", history: "history", members: "members", quote: "quote" };
  const onHome = tab in HOME_TABS;
  const sideActive = inReports ? "reports" : (tab === "history" || tab === "quote") ? "account" : tab === "members" ? "dashboard" : tab;

  /* On laptops the side menu carries My plan and Log out, so App's top bar
     steps aside while the menu is showing (Home and every department
     screen). Loading, the print view and the "nothing shared yet" screen
     keep the top bar, so Log out is always somewhere on screen. */
  const sideMenuShown = !printView && (onHome || (!!data && !(viewOnlyRole && departments.length === 0)));
  /* The plan banners at the top (in App) can't reach this screen's tabs
     directly, so their "Get a quotation" button sends this event. */
  useEffect(() => {
    const open = () => setTab("quote");
    window.addEventListener("edr:open-quote", open);
    return () => window.removeEventListener("edr:open-quote", open);
  }, []);

  useEffect(() => {
    document.body.classList.toggle("edr-has-side", sideMenuShown);
    return () => document.body.classList.remove("edr-has-side");
  }, [sideMenuShown]);

  const sideMenu = (
    <SideMenu items={sideItems} activeId={sideActive}
      onSelect={(id) => setTab(id === "reports" ? "stats" : id)}
      deptSwitcher={sideDeptSwitcher} email={userEmail}
      onOpenPlans={onOpenBilling} onOpenAdmin={onOpenAdmin} />
  );
  if (onHome) {
    return (
      <div key="dr-home" className="dr-app" style={{ fontFamily: "Inter, system-ui, sans-serif", background: PAGE_BG, minHeight: "100vh", color: T.ink }}>
      <div className="edr-shell">
      {sideMenu}
      <div className="edr-content">
      <Dashboard
        screen={HOME_TABS[tab]}
        onScreen={(next) => setTab(next === "home" ? "dashboard" : next)}
        departments={departments}
        isMyDept={allowance.showsAsMine}
        deptPerms={deptPerms}
        orgName={effectiveOrgName}
        loadRota={loadRotaFor}
        canAddDepartment={canManageDepts}
        onAddDepartment={addDepartment}
        onOpenDepartment={(id) => { switchDept(id); setTab("rota"); }}
        onOpenPlans={onOpenBilling}
      />
      </div>
      </div>
      </div>
    );
  }

  if (!data) return <div key="dr-loading" style={{ fontFamily: "Inter, system-ui, sans-serif", padding: 60, textAlign: "center", color: T.inkSoft }}>Loading rota…</div>;

  // An employee who has not been given a department yet would otherwise land
  // on a seeded blank rota — one that is not theirs, cannot be saved, and
  // looks like their data has vanished. Say what is actually going on instead.
  if (viewOnlyRole && departments.length === 0) {
    return (
      <div style={{ fontFamily: "Inter, system-ui, sans-serif", padding: 60, textAlign: "center", color: T.inkSoft, maxWidth: 520, margin: "0 auto" }}>
        <div style={{ fontSize: 34, marginBottom: 12 }}>👋</div>
        <h2 style={{ fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 19, color: T.ink, margin: "0 0 10px" }}>No rota shared with you yet</h2>
        <p style={{ fontSize: 14, lineHeight: 1.6, margin: 0 }}>
          Your account is set up, but nobody has given you access to a department yet.
          Ask the person who invited you to share one with you — it will appear here
          as soon as they do.
        </p>
      </div>
    );
  }

  // Company logo is a paid feature. When the current tier doesn't include it,
  // the app behaves as if there is NO logo — header, every PDF/image export,
  // and Settings all hide it. The saved logo is NOT deleted; it stays in
  // rota_data and reappears automatically when the user upgrades.
  const canUseLogo = features ? features.company_logo : true;
  // All four print views read from viewData, so adding the organisation name
  // here puts it on every export without touching each one.
  const viewData = { ...(canUseLogo ? data : { ...data, logo: "" }), orgName: effectiveOrgName };

  // Staff allowance. On a tier with a staff limit, the first N ACTIVE staff
  // (in list order) stay editable; active staff beyond N are read-only —
  // their profile can't be edited and their rota cells can't be changed.
  // Former staff are excluded from the count (they're already frozen).
  // null = unlimited. Data is never deleted; upgrading restores full editing.
  const readonlyStaffIds = (() => {
    if (staffLimit == null || !data || !Array.isArray(data.staff)) return null;
    const active = data.staff.filter((s) => !isFormer(s));
    if (active.length <= staffLimit) return new Set(); // within limit, none locked
    const lockedActive = active.slice(staffLimit).map((s) => s.id);
    return new Set(lockedActive);
  })();
  const staffEditable = (staffId) =>
    readonlyStaffIds == null || !readonlyStaffIds.has(staffId);

  const globalCss = `
    @import url('https://fonts.googleapis.com/css2?family=Sora:wght@600;700&family=Plus+Jakarta+Sans:wght@600;700;800&family=Inter:wght@400;500;600;700&display=swap');
    * { box-sizing: border-box; }
    select:focus, input:focus { border-color: ${T.lagoon} !important; }
    ::-webkit-scrollbar { height: 8px; width: 8px; }
    ::-webkit-scrollbar-thumb { background: ${T.line}; border-radius: 4px; }
    /* Ticking "Rota only" on the export screen hides the summary columns,
       the coverage totals and the tables underneath, leaving just the grid
       people pin on a wall. Everything stays in the app — this only affects
       what is printed or saved. */
    .rota-only .rota-stats { display: none !important; }
    @media print {
      .no-print { display: none !important; }
      body { background: #fff !important; }
      /* On screen the export page fills the window; on paper that extra
         height spilled onto a blank second sheet. */
      .dr-printview { min-height: 0 !important; padding: 0 !important; }
      * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .recharts-wrapper, .recharts-surface { break-inside: avoid; page-break-inside: avoid; }
    }
    /* Export header: title centred, logo pinned right. On a narrow screen
       there is no room beside the title, so the logo stacks underneath
       instead of overlapping it. Print uses paper width, so printed output
       keeps the side-by-side layout regardless of device. */
    .rp-head { display: flex; align-items: center; justify-content: center; gap: 12px; margin-bottom: 2px; position: relative; }
    .rp-logo { height: 56px; max-width: 200px; object-fit: contain; position: absolute; right: 0; }
    @media screen and (max-width: 760px) {
      .rp-head { flex-direction: column; gap: 8px; }
      .rp-logo { position: static; height: 46px; max-width: 62%; }
    }
    /* ── Statistics surfaces ──
       Frosted cards over the page tint, matching the sign-in screen and the
       dashboard. The charts themselves stay on a plain surface: recharts draws
       onto the card, and blurring what sits behind a line graph makes it
       harder to read for no gain. */
    .dr-stat {
      background: rgba(255,255,255,0.66) !important;
      -webkit-backdrop-filter: blur(16px) saturate(150%);
      backdrop-filter: blur(16px) saturate(150%);
      border: 1px solid rgba(255,255,255,0.8) !important;
      box-shadow: 0 6px 22px rgba(20,43,51,0.06), inset 0 1px 0 rgba(255,255,255,0.9);
    }
    .dr-stat-lead {
      background: linear-gradient(135deg, rgba(205,235,244,0.78), rgba(255,255,255,0.6)) !important;
      border: 1px solid rgba(13,79,97,0.22) !important;
    }
    @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
      .dr-stat { background: #fff !important; }
    }

    /* One orchestrated entrance when the figures first appear, rather than a
       transition on everything. The cards arrive in sequence, left to right,
       and nothing moves again until the range changes. */
    @keyframes dr-stat-in {
      from { opacity: 0; transform: translateY(10px) scale(0.985); }
      to   { opacity: 1; transform: none; }
    }
    .dr-stat-row .dr-stat {
      opacity: 0;
      animation: dr-stat-in 460ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    .dr-stat-row .dr-stat:nth-child(1) { animation-delay: 0ms; }
    .dr-stat-row .dr-stat:nth-child(2) { animation-delay: 70ms; }
    .dr-stat-row .dr-stat:nth-child(3) { animation-delay: 140ms; }
    .dr-stat-row .dr-stat:nth-child(4) { animation-delay: 210ms; }
    .dr-stat-row .dr-stat:nth-child(5) { animation-delay: 280ms; }
    .dr-stat-row .dr-stat:nth-child(6) { animation-delay: 350ms; }
    @media (prefers-reduced-motion: reduce) {
      .dr-stat-row .dr-stat { animation: none; opacity: 1; }
    }
    /* A picture must never catch a card mid-entrance. */
    .dr-shooting .dr-stat-row .dr-stat { animation: none !important; opacity: 1 !important; }

    /* The per-chart Save buttons are hidden while a picture is being taken,
       otherwise every exported chart has a Save button drawn in its corner. */
    .dr-shooting .dr-chart-save { visibility: hidden !important; }

    /* ── Long ranges print tighter ──
       A month is 31 columns plus eight totals. At the sizes that suit a week
       that needs two sheets, and the columns are so narrow the headers collide.
       Tightening the padding and type is what actually buys the room — scaling
       the whole page down blurs everything instead. */
    .rota-compact th, .rota-compact td { padding: 2px 1px !important; font-size: 8.5px !important; }
    /* The name column was the one thing not shrinking with everything else,
       so on a month it took a quarter of the page for names that need about
       half that. Capped, and long names wrap rather than widen the column. */
    .rota-compact .rota-name-col,
    .rota-compact .rota-name-cell {
      font-size: 8.5px !important;
      width: 118px !important; min-width: 118px !important; max-width: 118px !important;
      white-space: normal !important; word-break: break-word; line-height: 1.15 !important;
    }
    @media print {
      .rota-compact .rota-name-col,
      .rota-compact .rota-name-cell {
        width: 104px !important; min-width: 104px !important; max-width: 104px !important;
        font-size: 8px !important;
      }
    }
    .rota-compact .rota-stats { font-size: 8px !important; }

    @media print {
      /* Let a long grid shrink to the page rather than spill onto a second
         sheet. Chrome honours this on the printed output; on screen the
         export preview is unaffected. */
      .rota-compact { table-layout: auto; }
      .rota-compact th, .rota-compact td { padding: 1px 1px !important; font-size: 8px !important; }
      /* A row must not be split across two pages. */
      .rota-grid tr { break-inside: avoid; page-break-inside: avoid; }
    }

    /* Landscape for wide rota ranges only; the per-print page override
       below wins for narrower ones (weekly, records, stats). */
    @page { size: A4 landscape; margin: 10mm; }

    /* ── Frozen row-number + name columns on the rota grid ──────────────
       These have to be classes, not inline styles, because the widths
       change on a phone. On a laptop the name column is roomy; on a
       narrow screen the two frozen columns together would swallow almost
       the whole viewport and leave no room for the days, so on mobile the
       number shrinks, the name wraps to two lines inside a fixed 108px,
       and the designation hides (it is still on every export). */
    .rota-num {
      position: sticky; left: 0; z-index: 3; background: #fff;
      width: 32px; min-width: 32px; max-width: 32px;
      padding-left: 4px; padding-right: 4px; text-align: center;
    }
    .rota-name {
      position: sticky; left: 32px; z-index: 2; background: #fff;
      width: var(--edr-namew, 150px); min-width: var(--edr-namew, 150px); max-width: var(--edr-namew, 150px); box-shadow: 1px 0 0 ${T.line};
      white-space: normal !important; line-height: 1.25;
    }
    /* A long name wraps to two lines; anything longer ends in "…".
       The whole name is in the hover card and the tooltip. */
    /* The drag handle on the NAME header's right edge. */
    .rota-resize {
      position: absolute; top: 0; right: -4px; bottom: 0; width: 9px; z-index: 8;
      cursor: col-resize; touch-action: none;
    }
    .rota-resize::after {
      content: ""; position: absolute; top: 22%; bottom: 22%; left: 3px; width: 3px; border-radius: 2px;
      background: rgba(13,79,97,0.18); transition: background 120ms;
    }
    .rota-resize:hover::after, .rota-resize:focus-visible::after { background: #1F7F9F; }
    .rota-resize:focus-visible { outline: none; }
    .rota-namebtn {
      display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
      overflow: hidden; word-break: break-word; overflow-wrap: anywhere;
    }
    .rota-foot-label { position: sticky; left: 0; z-index: 2; }
    /* The rota box scrolls both ways inside itself, sized to the screen, so
       the date row (top), # and name (left), daily totals (bottom) and, on a
       laptop, the per-person totals (right) all stay put. */
    .dr-rota-scroll { max-height: calc(100vh - 170px); max-height: calc(100dvh - 170px); }
    .dr-rota-grid thead th { position: sticky; top: 0; z-index: 5; }
    .dr-rota-grid thead th.rota-corner { z-index: 7; }
    .dr-rota-grid tbody td.rota-num, .dr-rota-grid tbody td.rota-name { z-index: 4; }
    .rota-goldchip { display: none; }
    .rota-arrow {
      width: 22px; height: 22px; padding: 0; border-radius: 6px; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center;
      border: 1px solid rgba(14,58,71,0.2); background: #fff; color: #0D4F61;
    }
    .rota-arrow:disabled { opacity: 0.3; cursor: default; }
    .rota-namebtn:hover, .rota-namebtn:focus-visible { color: ${T.lagoon} !important; text-decoration: underline; text-underline-offset: 3px; }
    @media screen and (min-width: 900px) {
      /* A week plus its totals fits a 1366px laptop with the menu open, and
         slim rows show a dozen or more staff without scrolling. */
      .dr-rota-grid .rota-name { width: var(--edr-namew, 150px); min-width: var(--edr-namew, 150px); max-width: var(--edr-namew, 150px); }
      .dr-rota-grid .dr-cell { min-width: 62px !important; padding-top: 3px !important; padding-bottom: 3px !important; font-size: 12px !important; }
      .dr-rota-grid tbody td { padding-top: 1px !important; padding-bottom: 1px !important; font-size: 12.5px; }
      .rota-goldnote:not(.rota-goldnote-open) { display: none !important; }
      .rota-goldchip { display: inline-flex; }
      /* Laptop: the gold chip and the buttons stay together on one line at
         the right; if the row is too full they move down as one group. */
      .rota-toolbar-right { flex-wrap: nowrap !important; margin-left: auto; justify-content: flex-end; }
      .rota-toolbar-left { gap: 8px !important; flex-wrap: nowrap !important; }
      .rota-rangenav { gap: 6px !important; }
      .rota-rangenav input[type="date"] { padding: 5px 6px !important; font-size: 12.5px !important; }
      .rota-toolbar-right > * { flex: none; white-space: nowrap; }
      /* Gold already marks a non-official day, so the word goes on a laptop
         and the date row stays two lines. */
      .dr-rota-grid .rota-nonoff-word { display: none; }
      .dr-rota-grid thead th { padding-top: 4px !important; padding-bottom: 4px !important; line-height: 1.25; }
      .dr-rota-grid thead th { padding-top: 6px !important; padding-bottom: 6px !important; }
    }
    /* The totals freeze to the right only on a laptop or desktop (a mouse).
       On any touch screen, phone or tablet, they scroll with the days. */
    /* The totals box: the table's top row by default, which scrolls with the
       totals; on a laptop, where the totals freeze, the box above the rota. */
    .rota-totwrap { display: none !important; }
    .dr-rota-grid thead tr.rota-totrow th { position: static; }
    @media screen and (min-width: 900px) and (pointer: fine) {
      .rota-totwrap { display: flex !important; }
      .dr-rota-grid thead tr.rota-totrow { display: none; }
      .rota-tot { position: sticky; z-index: 4; right: var(--tot-right, 0px); }
      .dr-rota-grid thead th.rota-tot { z-index: 6; }
      .rota-tot-first { box-shadow: -1px 0 0 ${T.line}; }
    }
    @media screen and (max-width: 899px) {
      .dr-rota-scroll { max-height: calc(100vh - 150px); max-height: calc(100dvh - 150px); }
      /* Phone toolbar: switch + Today, then a full-width date bar, then the
         buttons and the gold chip. The full gold sentence opens from the chip. */
      .rota-toolbar { gap: 8px !important; }
      .rota-toolbar-left { width: 100%; gap: 8px !important; }
      .rota-viewswitch { order: 1; background: rgba(13,79,97,0.09); border: none !important; border-radius: 999px !important; padding: 2px; }
      .rota-viewswitch .dr-viewtoggle { border-radius: 999px !important; }
      .rota-viewswitch .dr-viewtoggle:not(.is-on) { background: transparent !important; color: #0D4F61 !important; }
      .rota-todaybtn { order: 2; margin-left: auto; }
      /* Quiet on a phone: tinted circles and see-through fields, no white
         boxes. Add staff stays the one solid button. */
      .rota-rangenav { order: 3; flex: 1 1 100%; justify-content: space-between; gap: 6px !important; }
      .rota-rangenav > button, .rota-todaybtn > button, .rota-soft > button {
        border: none !important; background: rgba(13,79,97,0.09) !important; color: #0D4F61 !important; box-shadow: none !important;
      }
      .rota-soft.rota-soft-on > button { background: #0D4F61 !important; color: #fff !important; }
      .rota-rangenav > button { width: 34px; height: 34px; padding: 0 !important; border-radius: 50% !important; display: inline-flex; align-items: center; justify-content: center; }
      .rota-todaybtn > button { border-radius: 999px !important; }
      .rota-soft > button { width: 34px; height: 34px; padding: 0 !important; border-radius: 50% !important; justify-content: center; }
      .rota-btnlabel { display: none; }
      .rota-rangenav .dr-range { font-size: 14px !important; text-align: center; flex: 1; }
      .rota-rangenav input[type="date"] {
        font-size: 12px !important; padding: 5px 8px !important; min-width: 0;
        background: rgba(255,255,255,0.45) !important; border: 1px solid rgba(14,58,71,0.12) !important; border-radius: 999px !important;
      }
      .rota-toolbar-right { width: 100%; gap: 6px !important; }
      .rota-goldchip { display: inline-flex !important; width: 34px; height: 34px; padding: 0 !important; box-sizing: border-box; }
      .rota-chiplabel { display: none; }
      .rota-toolbar-right { justify-content: flex-end; flex-wrap: nowrap !important; }
      .rota-goldnote:not(.rota-goldnote-open) { display: none !important; }
    }

    /* ── The header on a phone ──
       On a laptop there is room for the tagline, a full-size logo and a
       labelled Undo button. On a 380px screen those three things cost about
       150 vertical pixels before the rota starts, and the rota is the reason
       anyone opened the app. So on a narrow screen the tagline goes, the
       logo shrinks to something that fits beside the title, and Undo keeps
       its arrow but loses its word. */
    .dr-legend-toggle { display: none; }
    @media screen and (max-width: 760px) {
      .dr-header { padding: 12px 14px 0 !important; }
      .dr-tagline { display: none; }
      .dr-logo { height: 34px !important; max-width: 104px !important; }
      .dr-undo-text { display: none; }
      /* Without the word, the button should not keep the width of one. */
      .dr-undo { padding: 4px 7px !important; }
      /* Twenty duty codes wrap to five lines and push the grid off the
         screen. Collapsed to one line, with a tap to see the rest. */
      .dr-legend:not(.dr-open) { max-height: 19px; overflow: hidden; }
      .dr-legend-toggle {
        display: inline-flex; align-items: center; gap: 4px;
        font-family: inherit; font-size: 12px; font-weight: 600;
        background: none; border: none; padding: 0; cursor: pointer;
      }
    }
    @media screen and (max-width: 760px) {
      .rota-num {
        width: 22px; min-width: 22px; max-width: 22px;
        padding-left: 1px; padding-right: 1px; font-size: 11px;
      }
      .rota-name {
        left: 22px; width: 108px; min-width: 108px; max-width: 108px;
        white-space: normal; word-break: break-word;
        font-size: 11.5px; line-height: 1.25;
        padding-left: 6px; padding-right: 6px;
      }
      .rota-desig { display: none; }
    }

    /* ── The rota grid on a phone ──
       A duty cell is 74px wide plus padding, so on a 380px screen barely two
       days fit beside the frozen name column and the week has to be scrolled
       to be read. Shrinking the cell, its text and the table padding gets
       four or five days on screen at once, which is the difference between
       glancing at the week and hunting through it. */
    @media screen and (max-width: 900px) {
      .dr-rota-grid { min-width: 0 !important; }
      .dr-rota-grid th, .dr-rota-grid td { padding: 3px 3px !important; font-size: 10.5px !important; }
      .dr-rota-grid .dr-cell {
        min-width: 42px !important; font-size: 10.5px !important;
        padding: 5px 2px !important; border-radius: 6px !important;
      }
      .rota-name {
        width: var(--edr-namew-phone, 92px) !important; min-width: var(--edr-namew-phone, 92px) !important; max-width: var(--edr-namew-phone, 92px) !important;
        font-size: 10.5px !important;
      }
      .rota-num { width: 18px !important; min-width: 18px !important; max-width: 18px !important; }
      .rota-name { left: 18px !important; }
      .rota-foot-label { font-size: 10px !important; }
      /* A cell can now hold a duty, its post, a second duty and its post. The
         rule above sizes the cell, but each line carries its own inline size,
         so without these the second duty stayed at its desktop size and ended
         up LARGER than the first one beside it. */
      .dr-rota-grid .dr-cell .dr-duty2 { font-size: 10.5px !important; }
      .dr-rota-grid .dr-cell .dr-postline { font-size: 8px !important; }
    }
    /* ── The other tabs on a phone ──
       The rota grid above is already tuned for a narrow screen. Everything
       else — Staff, Records, Statistics, Insights, Settings, Duty Codes —
       was laid out for a laptop and reads as oversized on a 380px screen:
       18px card padding either side, 14-15px body text and full-size
       buttons leave little room for the content itself.

       These are !important because almost every size in this file is an
       inline style, which otherwise wins. The rota grid is excluded by
       name so its careful column widths are not disturbed. */
    @media screen and (max-width: 900px) {
      .dr-app { font-size: 13px; }
      .dr-app .dr-card { padding: 12px !important; border-radius: 11px !important; }
      .dr-app h1 { font-size: 18px !important; }
      .dr-app h2 { font-size: 15px !important; }
      .dr-app h3 { font-size: 13.5px !important; }
      .dr-app .dr-field { font-size: 11.5px !important; }
      .dr-app input, .dr-app select, .dr-app textarea {
        font-size: 13px !important; padding: 8px 10px !important;
      }
      /* Tables on the other tabs: Records, Statistics, Insights, Staff,
         Duty Codes. They scroll sideways already, so the win is fitting
         more columns before the scroll starts. */
      .dr-app table:not(.dr-rota-grid) { font-size: 11px !important; }
      .dr-app table:not(.dr-rota-grid) th,
      .dr-app table:not(.dr-rota-grid) td {
        padding: 4px 5px !important; font-size: 11px !important;
      }
      /* Cell contents are rarely bare text: names sit in spans, access is a
         dropdown, status is a badge, actions are buttons. Each carries its own
         inline font size, so a rule on the cell alone never reaches them and
         the table still reads large. Forcing the contents to inherit makes one
         size govern the whole table. */
      .dr-app table:not(.dr-rota-grid) td *,
      .dr-app table:not(.dr-rota-grid) th * { font-size: inherit !important; }
      .dr-app table:not(.dr-rota-grid) td button,
      .dr-app table:not(.dr-rota-grid) td select,
      .dr-app table:not(.dr-rota-grid) td input {
        padding: 3px 6px !important;
      }

      /* ── Header, toolbars and controls on a phone ──
         These use tag + class together on purpose. An earlier version used
         the bare class and lost every time to the general h1 rule above:
         both were !important, so the more specific selector won. Matching
         the tag as well as the class outranks it.
         (No backticks in here - this stylesheet is a template literal.) */
      .dr-app h1.dr-depttitle { font-size: 13.5px !important; letter-spacing: 0 !important; }
      .dr-app button.dr-deptbtn { font-size: 10px !important; padding: 3px 8px !important; }
      .dr-app button.dr-tab {
        font-size: 10.5px !important; padding: 6px 7px !important; gap: 3px !important;
      }
      .dr-app button.dr-btn { font-size: 11px !important; padding: 6px 9px !important; }
      .dr-app button.dr-viewtoggle { font-size: 11px !important; padding: 5px 10px !important; }
      .dr-app .dr-range { font-size: 12px !important; }
      .dr-app main.dr-main { padding: 11px 10px 26px !important; }

      /* Body copy and headings inside every tab: Statistics, Staff,
         Duty Requests, Insights, Settings, Duty Codes. */
      .dr-app h2 { font-size: 13.5px !important; }
      .dr-app h3 { font-size: 12.5px !important; }
      .dr-app p { font-size: 11.5px !important; }
      .dr-app label.dr-field { font-size: 10.5px !important; }
      .dr-app input, .dr-app select, .dr-app textarea {
        font-size: 12px !important; padding: 6px 8px !important;
      }
      .dr-app div.dr-card { padding: 10px !important; }

      /* Wide tables on a phone. Both force a minimum width so their columns
         stay readable on a laptop; on a 360px screen that becomes a long
         sideways scroll. Releasing the minimum lets them use the width
         available. */
      .dr-app table.dr-codes-table { min-width: 0 !important; }
      .dr-app table.dr-staff-table { min-width: 0 !important; }
      /* The staff table keeps every column on a phone: the names stay on
         the left while the rest scrolls sideways. */
    }
  `;

  if (printView) {
    // 30 days is the widest the image reliably captures across devices;
    // beyond that some phones crop the right-hand columns silently. PDF export
    // is not capped — its page break is real, not a screenshot cut.
    const IMG_MAX_DAYS = 30;
    const canSaveImage = !(printView.kind === "rota" && rotaDays.length > IMG_MAX_DAYS);
    // Same >10-day rule as before, so the automatic default is unchanged.
    const autoOrient = rotaDays.length > 10 ? "landscape" : "portrait";
    const orientation = orientOverride || autoOrient;
    /* Build a plain description of what is on screen and let rotaExcel.js
       turn it into a workbook. The app rules stay here — who was employed
       on a date, what a leave span covers, how totals are counted — so the
       spreadsheet can never drift from the grid and the PDF. */
    const saveAsExcel = async () => {
      try {
        const cby = codeByIdOf(viewData);
        const heads = ["M", "A", ...(viewData.eveningEnabled ? ["E"] : []), "N", "OD", "RD", "OFF"];
        const staffRows = staffForDays(viewData, rotaDays);
        // The same staff detail columns the PDF and image exports include.
        const extras = [
          ["designation", "DESIGNATION"], ["contact", "CONTACT"],
          ["email", "EMAIL"], ["recc", "EMPLOYEE ID"],
        ].filter(([k]) => exportCols[k]).map(([key, label]) => ({ key, label }));

        const model = {
          orgName: viewData.orgName || "",
          // The same legend as the printed rota, hours included.
          legend: `Legend: ${viewData.codes.map(legendOf).join(" · ")} · AL = Annual leave · MAT = Maternity · PML = Pre-maternity · EL = Emergency leave`
            + "\n👤 after a duty = changed at staff request · 💼 = changed by the manager · a red corner = a note or a change: hover the cell to read it"
            + (rotaDays.some((dt) => viewData.staff.some((st) => breakOf(viewData, dt, st.id))) ? " · ☕ = break time" : "")
            + (namedDaysLine(viewData, rotaDays) ? "\n" + namedDaysLine(viewData, rotaDays) : ""),
          deptName: viewData.title || "Rota",
          rangeLabel: rotaDays.length
            ? `${niceDate(rotaDays[0])} – ${niceDate(rotaDays[rotaDays.length - 1])}`
            : "",
          days: rotaDays.map((date) => {
            const d = parseD(date);
            return {
              date,
              dayName: DAY_NAMES[d.getDay()],
              dayLabel: `${d.getDate()} ${d.toLocaleString("en", { month: "short" })}`,
              nonOff: isNonOff(viewData, date),
              name: nonOffName(viewData, date),
            };
          }),
          totalHeads: heads,
          extras,
          rows: staffRows.map((s, i) => {
            const t = weekTotalsFor(viewData, s, rotaDays);
            const cells = joinLeaveRuns(viewData, s.id, weekSegments(s, rotaDays), NO_OPEN_RUNS).map((seg) => {
              if (seg.kind === "codeRun") {
                return { span: seg.span, bg: seg.code.color, fg: textOn(seg.code.color),
                         text: seg.code.code, sub: seg.span >= 5 ? `(${niceDate(seg.start)} – ${niceDate(seg.end)})` : "" };
              }
              if (seg.kind === "notEmployed") {
                return { span: seg.span, muted: true, bg: "#F2F4F5", fg: "#9AA5AB",
                         text: seg.span >= 2 ? (seg.before ? "Not yet joined" : "Left") : "—" };
              }
              if (seg.kind === "leave") {
                const st = styleFor(seg.period, viewData.leaveColors);
                return { span: seg.span, bg: st.bg, fg: st.fg,
                         text: seg.span >= 3 ? st.label : st.abbrev,
                         sub: seg.span >= 3 ? `(${niceDate(seg.period.start)} – ${niceDate(seg.period.end)})` : "" };
              }
              const code = cby(firstCodeId(viewData, seg.date, s.id));
              const ents = cellEntries(viewData, seg.date, s.id);
              const pid = viewData.postsEnabled ? (ents[0]?.post || "") : "";
              const nameOf = (id) => id ? ((viewData.posts || []).find((x) => x.id === id)?.name || "") : "";
              const second = viewData.splitEnabled ? ents[1] : null;
              const secondCode = second ? cby(second.code) : null;
              return {
                span: 1,
                text: code ? code.code : "",
                // The duty's hours on a small line under it, when the department shows them.
                sub: viewData.showCodeTimes ? timeOf(code) : "",
                // The break, on its own line at the foot of the cell, in its own colour.
                brk: code && breakOf(viewData, seg.date, s.id) ? `☕ ${breakOf(viewData, seg.date, s.id)}` : "",
                // A changed duty: S (staff asked) or M (manager), and what it was.
                ex: exchangeOf(viewData, seg.date, s.id) ? (exchangeOf(viewData, seg.date, s.id).requestedBy === "manager" ? "💼" : "👤") : "",
                exNote: (() => {
                  const x = exchangeOf(viewData, seg.date, s.id);
                  if (!x) return "";
                  const was = ((x.originalEntries && x.originalEntries.length) ? x.originalEntries.map((e) => e.code)
                    : (x.originalCode ? [x.originalCode] : [])).map((id) => (cby(id) || {}).code || "?").join(" + ") || "nothing";
                  return `Changed from ${was} · ${x.requestedBy === "manager" ? "changed by the manager" : "requested by staff"}`;
                })(),
                // The cell's note, shown in Excel when the cell is hovered.
                note: (cellMetaOf(viewData, seg.date, s.id)?.note || "").trim(),
                post: pid ? nameOf(pid) : "",
                second: secondCode ? `${secondCode.code}${viewData.showCodeTimes && timeOf(secondCode) ? ` ${timeOf(secondCode)}` : ""}` : "",
                secondPost: (viewData.postsEnabled && second?.post) ? nameOf(second.post) : "",
                bg: code ? code.color : (isNonOff(viewData, seg.date) ? "#FDF8EE" : "#FFFFFF"),
                fg: code ? textOn(code.color) : "#4A6570",
              };
            });
            const totals = [t.morning, t.afternoon, ...(viewData.eveningEnabled ? [t.evening] : []),
                            t.night, t.other, t.release, t.off];
            return { num: i + 1, name: s.name, designation: s.designation || "",
                     contact: s.contact || "", email: s.email || "", recc: s.recc || "",
                     cells, totals, nonOfficialDuty: t.nonOfficialDuty };
          }),
          // All blank when the on-call row is unticked, so none is written.
          onCall: rotaDays.map((date) => {
            if (!showOnCall) return "";
            const id = viewData.onCall?.[date] || "";
            if (!id) return "";
            const who = viewData.staff.find((x) => x.id === id);
            return who ? uniqueLabel(who, viewData.staff.filter((x) => isEmployedOn(x, date))) : "";
          }),
          /* Same rows, same order, same colours as the table footer. */
          coverage: [["MORNING", "morning", "#F4B860"], ["AFTERNOON", "afternoon", "#8FBF6B"],
            ...(viewData.eveningEnabled ? [["EVENING", "evening", "#E58E77"]] : []),
            ["NIGHT", "night", "#6FA8DC"],
            ...(viewData.codes.some((c) => c.counts === "other") ? [["OTHER DUTY", "other", "#8E7CC3"]] : []),
          ].map(([label, cat, color]) => ({
            label, color, fg: textOn(color), soft: color + "33",
            counts: rotaDays.map((date) => dayCountFor(viewData, date, cat)),
          })),
          staff: viewData.staff.map((s) => ({
            name: s.name, designation: s.designation, email: s.email,
            contact: s.contact, recc: s.recc,
            licence: s.licence ? niceDate(s.licence) : "",
            employmentRole: s.employmentRole,
            startDate: s.startDate ? niceDate(s.startDate) : "",
            endDate: s.endDate ? niceDate(s.endDate) : "",
            status: s.endDate && parseD(s.endDate) < new Date() ? "Former" : "Active",
          })),
        };
        await exportRotaToExcel(model);
      } catch (e) {
        window.alert("Sorry, couldn't create the Excel file. Try Print / Save as PDF instead.");
      }
    };

    const saveAsImage = async () => {
      if (!canSaveImage) return;
      const node = printBodyRef.current;
      if (!node) return;
      try {
        // 2x pixel density so the image is crisp on retina/phone screens.
        // On a phone the export is wider than the screen, so only part of the
        // node is laid out on-screen. Capture its full scroll width, otherwise
        // the right-hand columns are silently cropped out of the image.
        const fullW = Math.ceil(Math.max(node.scrollWidth, node.offsetWidth));
        const fullH = Math.ceil(Math.max(node.scrollHeight, node.offsetHeight));
        const dataUrl = await toPng(node, {
          pixelRatio: 2, backgroundColor: "#ffffff", cacheBust: true,
          width: fullW, height: fullH,
          style: { width: fullW + "px", height: fullH + "px" },
        });
        const link = document.createElement("a");
        link.download = `${(data.title || "rota").replace(/[^\w-]+/g, "_")}.png`;
        link.href = dataUrl;
        link.click();
      } catch (e) {
        console.error("Image export failed:", e);
        window.alert("Sorry, couldn't create the image. Try Print / Save as PDF instead.");
      }
    };
    return (
      <div className="dr-printview" style={{ fontFamily: "Inter, system-ui, sans-serif", background: "#fff", minHeight: "100vh", color: T.ink, padding: 16 }}>
        <style>{globalCss}</style>
        <div className="no-print" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
          <Btn small onClick={() => window.print()}><Printer size={14} /> Print / Save as PDF</Btn>
          {printView.kind === "rota" && (
            <Btn small onClick={saveAsExcel}><FileSpreadsheet size={14} /> Export Excel</Btn>
          )}
          {printView.kind === "leave" && (
            <Btn small onClick={async () => {
              try { await saveLeaveExcel(viewData, printView.cfg); }
              catch (e) { console.error("Leave Excel export failed:", e); window.alert("Sorry, couldn't create the Excel file. Try Print / Save as PDF instead."); }
            }}><FileSpreadsheet size={14} /> Export Excel</Btn>
          )}
          <Btn small onClick={saveAsImage} disabled={!canSaveImage} title={canSaveImage ? "" : `Available for ranges up to ${IMG_MAX_DAYS} days — use Print / Save as PDF for wider ranges.`}><Image size={14} /> Save as image</Btn>
          {!canSaveImage && <span style={{ alignSelf: "center", fontSize: 12, color: T.inkSoft }}>Image export supports up to {IMG_MAX_DAYS} days — use PDF for wider ranges.</span>}
          {printView.kind === "rota" && (
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: T.ink }}>
              Page:
              <select value={orientation} onChange={(e) => setOrientOverride(e.target.value)}
                style={{ fontFamily: "inherit", fontSize: 13, padding: "5px 8px", borderRadius: 7,
                  border: `1px solid ${T.line}`, background: "#fff", color: T.ink, cursor: "pointer" }}>
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </label>
          )}
          {printView.kind === "rota" && (
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: T.ink, cursor: "pointer" }}>
              <input type="checkbox" checked={rotaOnly} onChange={(e) => setRotaOnly(e.target.checked)} style={{ cursor: "pointer" }} />
              Rota only (hide totals)
            </label>
          )}
          {printView.kind === "rota" && (
            <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, fontSize: 13, color: T.ink }}>
              Include:
              {[["designation", "Designation"], ["contact", "Contact no."], ["email", "Email"], ["recc", "Employee ID"]].map(([k, label]) => (
                <label key={k} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: T.ink, cursor: "pointer" }}>
                  <input type="checkbox" checked={exportCols[k]} onChange={(e) => setExportCols({ ...exportCols, [k]: e.target.checked })} style={{ cursor: "pointer" }} />
                  {label}
                </label>
              ))}
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: T.ink, cursor: "pointer" }}>
                <input type="checkbox" checked={showOnCall} onChange={(e) => setShowOnCall(e.target.checked)} style={{ cursor: "pointer" }} />
                On-call row
              </label>
            </span>
          )}
          <Btn kind="ghost" small onClick={() => setPrintView(null)}><ChevronLeft size={14} /> Back to app</Btn>
        </div>
        <div ref={printBodyRef} className={rotaOnly && printView.kind === "rota" ? "rota-only" : undefined}>
        {printView.kind === "rota" && <RotaPrint data={viewData} days={rotaDays} rotaOnly={rotaOnly} orientation={orientation} cols={exportCols} showOnCall={showOnCall} />}
        {printView.kind === "records" && <RecordsPrint data={viewData} from={range.from} to={range.to} />}
        {printView.kind === "stats" && <StatsPrint data={viewData} from={statRange.from} to={statRange.to} />}
        {printView.kind === "insights" && <InsightsPrint data={viewData} cfg={printView.cfg} />}
        {printView.kind === "leave" && <LeavePrint data={viewData} cfg={printView.cfg} />}
        </div>
      </div>
    );
  }

  const tabs = [
    { id: "rota", label: "Weekly Rota", icon: CalendarRange },
    { id: "records", label: "Staff Records", icon: LayoutDashboard },
    { id: "stats", label: "Statistics", icon: BarChart3 },
    { id: "staff", label: "Staff", icon: Users },
    { id: "requests", label: "Duty Requests", icon: MessageCircle },
    { id: "smart", label: "Smart Roster", icon: Wand2 },
    { id: "leave", label: "Leave", icon: Plane },
    { id: "codes", label: "Duty Codes", icon: Palette },
    { id: "nonofficial", label: "Non-official days", icon: HolidayIcon },
    { id: "settings", label: "Settings", icon: Settings },
    { id: "insights", label: "Insights", icon: Search },
    { id: "help", label: "Help", icon: HelpCircle },
  ];



  return (
    <div key="dr-app" className="dr-fade-in dr-app" style={{ fontFamily: "Inter, system-ui, sans-serif", background: PAGE_BG, minHeight: "100vh", color: T.ink }}>
      <style>{globalCss}</style>

      <header className="dr-header" style={{ background: T.ink, color: "#fff", padding: "18px 22px 0" }}>
        {departments.length > 0 && (
          <div style={{ position: "relative", display: "inline-block", marginBottom: 8 }}>
            <button className="dr-deptbtn" onClick={() => setDeptMenuOpen((o) => !o)} style={{
              fontFamily: "inherit", display: "inline-flex", alignItems: "center", gap: 7,
              background: "rgba(255,255,255,0.12)", color: "#DDEBE8", border: "1px solid rgba(255,255,255,0.22)",
              borderRadius: 999, padding: "5px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer",
            }}>
              <Users size={13} /> {(departments.find((d) => d.id === deptId) || {}).name || "Department"}
              <ChevronDown size={13} className="dr-deptmenu-chevron" style={{ transform: deptMenuOpen ? "rotate(180deg)" : "none" }} />
            </button>
            {deptMenuBody}
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
            <h1 className="dr-depttitle" style={{ fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 20, margin: 0, letterSpacing: -0.3 }}>{data.title}</h1>
            <span className="dr-tagline" style={{ fontSize: 12.5, color: "#A9D3E0" }}>duty rota &amp; non-official day tracker</span>
            {saveStatus === "saving" && <span style={{ fontSize: 12, color: "#A9D3E0" }}>Saving…</span>}
            {saveStatus === "saved" && <span style={{ fontSize: 12, color: T.leaf }}>✓ Saved</span>}
            <UndoRedoButtons history={history} style={{ alignSelf: "center" }} />
          </div>
          {viewData.logo && <img className="dr-logo" src={viewData.logo} alt="" style={{ height: 62, maxWidth: 230, objectFit: "contain", flexShrink: 0 }} />}
        </div>
        <nav style={{ display: "flex", gap: 4, marginTop: 14, overflowX: "auto" }}>
          <button className="dr-tab" onClick={() => setTab("dashboard")} style={{
            fontFamily: "inherit", fontSize: 13.5, fontWeight: 600, cursor: "pointer",
            display: "flex", alignItems: "center", gap: 6, padding: "10px 14px",
            border: "none", borderRadius: "10px 10px 0 0", whiteSpace: "nowrap",
            background: "transparent", color: "#B8D2CD",
          }}><User size={15} /> My Dashboard</button>
          {tabs.map(({ id, label, icon: Icon }) => (
            <button key={id} className="dr-tab" onClick={() => setTab(id)} style={{
              fontFamily: "inherit", fontSize: 13.5, fontWeight: 600, cursor: "pointer",
              display: "flex", alignItems: "center", gap: 6, padding: "10px 14px",
              border: "none", borderRadius: "10px 10px 0 0", whiteSpace: "nowrap",
              background: tab === id ? T.mist : "transparent", color: tab === id ? T.ink : "#B8D2CD",
            }}><Icon size={15} /> {label}</button>
          ))}
        </nav>
      </header>

      <div className="edr-shell">
      {sideMenu}
      <div className="edr-content">
      <div className="edr-pagehead no-print">
        <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h1 style={{ fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontWeight: 800, fontSize: 23, letterSpacing: "-0.02em", margin: 0, color: T.ink }}>{data.title}</h1>
            {saveStatus === "saving" && <span style={{ fontSize: 12.5, color: T.inkSoft }}>Saving…</span>}
            {saveStatus === "saved" && <span style={{ fontSize: 12.5, color: "#2E7D4F", fontWeight: 600 }}>✓ Saved</span>}
            <UndoRedoButtons history={history} light />
          </div>
        </div>
        {/* The rota puts See original rota and the gold chip here on a laptop. */}
        <div id="edr-pagehead-slot" style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end" }} />
        {viewData.logo && <img src={viewData.logo} alt="" style={{ height: 56, maxWidth: 220, objectFit: "contain", flexShrink: 0 }} />}
      </div>
      <main className="dr-main" style={{ padding: "20px 22px 40px", maxWidth: 1250, margin: "0 auto" }}>
        {inReports && (
          <div className="edr-desk-only" role="tablist" aria-label="Reports" style={{
            display: "inline-flex", gap: 4, padding: 4, marginBottom: 16, borderRadius: 999,
            background: "rgba(255,255,255,0.7)", border: "1px solid rgba(255,255,255,0.95)",
          }}>
            {REPORT_TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} style={{
                minHeight: 38, padding: "0 16px", borderRadius: 999, border: "none", fontFamily: "inherit",
                fontSize: 13.5, fontWeight: 600, cursor: "pointer",
                background: tab === id ? "linear-gradient(90deg, #0D4F61, #1F7F9F)" : "transparent",
                color: tab === id ? "#fff" : T.ink,
              }}>{label}</button>
            ))}
          </div>
        )}
        {saveStatus === "error" && (
          <div className="dr-anim-in" style={{
            background: "#FBEAE7", border: "1px solid #F1B8AE", borderRadius: 10,
            padding: "12px 16px", marginBottom: 16, fontSize: 13.5, color: "#8A2E1E",
            display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap",
          }}>
            <span style={{ flex: "1 1 260px" }}>
              ⚠ <strong>Your last change did not save.</strong> Check your internet connection —
              your edits are still shown here, but they have not reached the server yet.
              Please don't close this tab until it saves.
            </span>
            <button onClick={retrySave} style={{
              background: T.coral, color: "#fff", fontWeight: 700, fontSize: 12.5,
              padding: "8px 15px", borderRadius: 7, border: "none", cursor: "pointer", whiteSpace: "nowrap",
            }}>
              Try saving again
            </button>
          </div>
        )}
        {viewOnlyRole && (
          <div className="dr-anim-in" style={{
            background: "#EEF4F3", border: `1px solid ${T.line}`, borderRadius: 10,
            padding: "12px 16px", marginBottom: 16, fontSize: 13.5, color: T.inkSoft,
            display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap",
          }}>
            <span style={{ flex: "1 1 260px" }}>
              👁 You have <strong>view-only</strong> access to this rota. You can see everything
              and export PDFs. Ask the owner or a manager if a change needs making.
            </span>
          </div>
        )}
        {currentDeptLocked && (
          <div className="dr-anim-in" style={{
            background: "#FFF8E7", border: "1px solid #EBDCB2", borderRadius: 10,
            padding: "12px 16px", marginBottom: 16, fontSize: 13.5, color: "#7A6320",
            display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap",
          }}>
            <span style={{ flex: "1 1 260px" }}>
              🔒 This department is <strong>view-only</strong> on your current plan
              (includes {departmentLimit} department{departmentLimit === 1 ? "" : "s"}).
              You can still view and export it. Upgrade to edit it again.
            </span>
            <a href={`https://wa.me/9607666261?text=${encodeURIComponent("Hi! I'd like to upgrade my DutyRota plan for more departments.")}`}
               target="_blank" rel="noreferrer"
               style={{ background: "#0D4F61", color: "#fff", fontWeight: 700, fontSize: 12.5, padding: "8px 15px", borderRadius: 7, textDecoration: "none", whiteSpace: "nowrap" }}>
              Upgrade on WhatsApp
            </a>
          </div>
        )}
        {/* The edit that lost a save race, offered back rather than lost.
            Both options are spelled out, because "restore" would not make
            clear that putting yours back writes over theirs. */}
        {lostEdit && (
          <div className="dr-anim-in no-print" style={{
            background: "#FBF1DC", border: "1px solid #E7D9B8", borderRadius: 10,
            padding: "12px 15px", marginBottom: 14, fontSize: 13.5, color: "#6B4A0C",
            display: "flex", alignItems: "flex-start", gap: 12, flexWrap: "wrap",
          }}>
            <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ flex: "1 1 260px", lineHeight: 1.6 }}>
              <strong>Someone else saved this rota while you were working.</strong>
              {" "}Their version is on screen now. Your changes have not been lost —
              you can put them back, which will save over theirs.
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button onClick={restoreLostEdit} style={{
                fontFamily: "inherit", fontSize: 13, fontWeight: 700, cursor: "pointer",
                background: "#A5731B", color: "#fff", border: "none",
                borderRadius: 8, padding: "8px 14px", whiteSpace: "nowrap",
              }}>Put my changes back</button>
              <button onClick={() => setLostEdit(null)} style={{
                fontFamily: "inherit", fontSize: 13, fontWeight: 700, cursor: "pointer",
                background: "transparent", color: "#6B4A0C",
                border: "1px solid #E7D9B8", borderRadius: 8, padding: "8px 14px", whiteSpace: "nowrap",
              }}>Keep theirs</button>
            </div>
          </div>
        )}

        {/* Said before the collision rather than after it, and said loudly:
            continuing to edit from an out-of-date screen is how one person
            writes over another's afternoon. */}
        {othersEditing && !lostEdit && (
          <div className="dr-anim-in no-print" style={{
            background: "#FDEEEC", border: "1.5px solid #E4604E", borderRadius: 10,
            padding: "13px 16px", marginBottom: 14, fontSize: 13.5, color: "#8C2F20",
            display: "flex", alignItems: "flex-start", gap: 12, flexWrap: "wrap",
            boxShadow: "0 3px 14px rgba(228,96,78,0.18)",
          }}>
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1, color: "#E4604E" }} />
            <div style={{ flex: "1 1 280px", lineHeight: 1.6 }}>
              <strong>This rota has been updated by someone else.</strong>
              {" "}You are looking at an earlier version. Refresh to load their
              changes before you continue — otherwise your next save will replace
              what they have done.
            </div>
            <button onClick={reloadLatest} disabled={refreshing} style={{
              fontFamily: "inherit", fontSize: 13, fontWeight: 700,
              cursor: refreshing ? "default" : "pointer",
              background: "#E4604E", color: "#fff", border: "none",
              borderRadius: 8, padding: "9px 16px", whiteSpace: "nowrap",
              display: "inline-flex", alignItems: "center", gap: 6,
            }}>
              <RotateCcw size={14} /> {refreshing ? "Refreshing…" : "Refresh now"}
            </button>
          </div>
        )}

        <WelcomeGuide data={data} update={update} setTab={setTab} />
        {tab === "rota" && <WeekRota data={data} update={update} staffEditable={staffEditable} weekStart={weekStart} setWeekStart={setWeekStart} days={rotaDays} rotaView={rotaView} setRotaView={setRotaView} monthRange={monthRange} setMonthRange={setMonthRange} onExport={() => setPrintView({ kind: "rota" })} canAddStaff={!(editBlocked || currentDeptLocked || viewOnlyRole)} staffLimit={staffLimit} onOpenStaffTab={() => setTab("staff")}
          onEditStaff={(editBlocked || currentDeptLocked || viewOnlyRole) ? null : (id) => { setStaffToEdit(id); setTab("staff"); }} />}
        {tab === "records" && <Records data={data} range={range} setRange={setRange} onExport={() => setPrintView({ kind: "records" })} />}
        {tab === "stats" && <Stats data={data} range={statRange} setRange={setStatRange} onExport={() => setPrintView({ kind: "stats" })} />}
        {tab === "insights" && <InsightsTab data={data} onExport={(cfg) => setPrintView({ kind: "insights", cfg })} />}
        {tab === "staff" && <StaffTab data={data} update={update} staffLimit={staffLimit} readonlyStaffIds={readonlyStaffIds} staffEditable={staffEditable} canGrantManager={isOwnerLevel} deptId={deptId} deptName={(departments.find((d) => d.id === deptId) || {}).name}
          canEdit={!(editBlocked || currentDeptLocked || viewOnlyRole)}
          openStaffId={staffToEdit} onOpenedStaff={() => setStaffToEdit(null)} />}
        {tab === "requests" && (
          <RequestsTab
            data={data} update={update} staffEditable={staffEditable}
            T={T} Card={Card} Btn={Btn} Field={Field}
            inputStyle={inputStyle} th={th} td={td} uid={uid} dstr={dstr}
          />
        )}
        {tab === "smart" && (
          deptPlanLoading(deptPlan, deptId) ? (
            /* Whose plan applies here is not known yet. Saying so briefly
               beats flashing an upgrade card at someone whose department's
               owner already pays for Smart Roster. */
            <Card>
              <p style={{ fontSize: 13.5, color: T.inkSoft, margin: 0 }}>Loading…</p>
            </Card>
          ) : features?.smart_roster === false && deptId != null && !allowance.showsAsMine(departments.find((d) => d.id === deptId)) ? (
            /* Someone else's department, on a plan without Smart Roster. The
               viewer cannot change that plan, so there is nothing to offer. */
            <Card>
              <h2 style={{ fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 18, margin: "0 0 8px" }}>
                Smart Roster
              </h2>
              <p style={{ fontSize: 13.5, color: T.inkSoft, margin: 0 }}>
                Smart Roster isn’t included in this department’s plan. Only the department’s owner can upgrade it.
              </p>
            </Card>
          ) : features?.smart_roster === false ? (
            /* Trial ended and not on a plan that includes Smart Roster. The
               data is untouched — they can still see and export everything.
               If they subscribe, the feature reappears with no migration. */
            <Card>
              <h2 style={{ fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 18, margin: "0 0 8px",
                           display: "flex", alignItems: "center", gap: 10 }}>
                Smart Roster
                <span style={{ fontSize: 11, fontWeight: 700, background: "#E6E4F5",
                  color: "#4E4A8C", border: "1px solid #C4C0E8",
                  borderRadius: 999, padding: "2px 9px", letterSpacing: 0.3 }}>BETA</span>
                <span style={{ fontSize: 11, fontWeight: 700, background: "#FBF1DC",
                  color: "#8A5A0F", border: "1px solid #E7D9B8",
                  borderRadius: 999, padding: "2px 9px", letterSpacing: 0.3 }}>Plus</span>
              </h2>
              <p style={{ fontSize: 13.5, color: T.inkSoft, margin: "0 0 6px" }}>
                Smart Roster is available on the <strong>Standard plan</strong> and above. It generates
                a full week automatically, covers every shift, and improves the result until nothing
                is left uncovered.
              </p>
              <p style={{ fontSize: 13, color: T.inkSoft, margin: onOpenBilling ? "0 0 18px" : 0 }}>
                Your rota data is safe — subscribe any time to keep editing and to unlock Smart Roster.
              </p>
              {/* The same page as My plan in the header. Only opens it. */}
              {onOpenBilling && (
                <button type="button" onClick={onOpenBilling}
                  style={{ background: T.lagoon, color: "#fff", fontWeight: 700, fontSize: 13.5,
                    fontFamily: "inherit", padding: "10px 20px", borderRadius: 8, border: "none",
                    cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 8 }}>
                  See plans
                </button>
              )}
            </Card>
          ) : (
            <SmartRosterTab
              /* Keyed on the department, so a new one always starts the tab
                 afresh — adding a department never passes through "Loading". */
              key={deptId} deptId={deptId}
              data={data} update={update} staffEditable={staffEditable}
              T={T} Card={Card} Btn={Btn} Field={Field}
              inputStyle={inputStyle} th={th} td={td} uid={uid} dstr={dstr}
              onApplied={(sunday) => { setWeekStart(sunday); setRotaView("weekly"); setTab("rota"); }}
              onMonthApplied={(start, end) => {
                const last = addDays(start, 44);
                setMonthRange({ start, end: end > last ? last : end }); setRotaView("monthly"); setTab("rota");
              }}
              onAskIni={iniShown ? (text) => setIniAsk((a) => ({ text, n: (a ? a.n : 0) + 1 })) : undefined}
              iniWorking={iniWorking} userId={iniUser}
            />
          )
        )}
        {tab === "codes" && <DutyCodesTab data={data} update={update} canEdit={!(editBlocked || currentDeptLocked || viewOnlyRole)} />}
        {tab === "nonofficial" && <NonOfficialTab data={data} update={update} canEdit={!(editBlocked || currentDeptLocked || viewOnlyRole)} />}
        {tab === "settings" && <SettingsTab data={data} update={update} canUseLogo={features ? features.company_logo : true}
          orgName={effectiveOrgName} onSaveOrgName={onSaveOrgName} canEditOrgName={canEditOrgName && !viewOnlyRole && !locked && ownsThisOrg}
          onOpenNonOfficial={() => setTab("nonofficial")} />}
        {tab === "leave" && (
          <LeaveTab data={data} update={update} staffEditable={staffEditable}
            canEdit={!(editBlocked || currentDeptLocked || viewOnlyRole)}
            onExport={(cfg) => setPrintView({ kind: "leave", cfg })} />
        )}
        {tab === "help" && <HelpTab data={data} />}
      </main>
      </div>
      </div>

      {/* Ini, the rota assistant. Shown only where this person can edit —
          the same three checks that switch Undo off. */}
      <AssistantPanel
        visible={iniShown}
        ask={iniAsk} onWorking={setIniWorking} userId={iniUser}
        deptId={deptId} data={data} update={update} staffEditable={staffEditable}
        currentTab={tab} onOpenBilling={onOpenBilling} onOpenRequests={() => setTab("requests")}
        T={T} uid={uid} dstr={dstr}
        // Building uses Smart Roster, so it follows the same plan check as
        // the Smart Roster tab. After Apply, the dates built are shown on
        // the rota — the first 45 of them, the most the monthly view holds.
        canBuild={features?.smart_roster !== false}
        onMonthApplied={(start, end) => {
          const last = addDays(start, 44);
          setMonthRange({ start, end: end > last ? last : end }); setRotaView("monthly"); setTab("rota");
        }}
      />
    </div>
  );
}

/* ─────────────────── Duty code picker ───────────────────
   Click a cell to open a panel: filter/pick a code, add a note, or add a
   brand-new code without leaving the rota. Chips are finger-sized.       */
const NEW_CODE_COLORS = ["#F4B860", "#8FBF6B", "#6FA8DC", "#8E7CC3", "#E4604E", "#4DB6AC", "#F06292", "#A1887F", "#9575CD", "#4DD0E1"];
// The same five leave types as the Staff tab's leave form.
// LEAVE_TYPE_OPTIONS comes from leaveTypes.js.

function CodePicker({ value, codes, onPick, cellBg, cellFg, hasCode, note, onNote, onAddCode, eveningEnabled, exchange, onExchange,
  posts = [], postsEnabled = false, postId = "", onPickPost, postName = "",
  splitEnabled = false, secondValue = "", secondPostId = "", secondPostName = "", showTime = false,
  onPickSecond, onPickSecondPost, date = "", countDutiesIn = () => 0, onAddLeave,
  breakTime = null, onBreak = null, onCopy = null, onPaste = null, clipLabel = "", getCounts = null }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("pick"); // 'pick' | 'post' | 'second' | 'post2' | 'note' | 'add' | 'swap' | 'leave'
  const [noteText, setNoteText] = useState(note || "");
  const [brk, setBrk] = useState({ start: "", end: "" });
  const breakText = breakTime && breakTime.start && breakTime.end ? `${breakTime.start}–${breakTime.end}` : "";
  const openBreak = () => { setBrk({ start: breakTime?.start || "", end: breakTime?.end || "" }); setMode("break"); };
  const [nc, setNc] = useState({ code: "", label: "", color: NEW_CODE_COLORS[0], counts: "morning" });
  const [lv, setLv] = useState({ type: "annual", label: "", start: "", end: "", clear: true });
  const [leaveErr, setLeaveErr] = useState("");
  const wrapRef = useRef(null);
  const inputRef = useRef(null);
  const [pos, setPos] = useState(null);

  const current = codes.find((c) => c.id === value);
  const secondCode = codes.find((c) => c.id === secondValue);

  /* What the day originally held, read back for the panel: every duty with its
     post, joined by a plus so a split day reads as one thing. Falls back to the
     single duty for marks made before the whole cell was recorded. */
  const describeOriginal = (ex) => {
    const list = (ex.originalEntries && ex.originalEntries.length)
      ? ex.originalEntries
      : (ex.originalCode ? [{ code: ex.originalCode, post: ex.originalPost || "" }] : []);
    if (!list.length) return "nothing";
    return list.map((e) => {
      const c = codes.find((x) => x.id === e.code);
      const pn = (postsEnabled && e.post) ? (posts.find((x) => x.id === e.post) || {}).name : "";
      return `${c ? c.code : "—"}${pn ? ` — ${pn}` : ""}`;
    }).join(" + ");
  };
  const q = query.trim().toLowerCase();
  const filtered = q ? codes.filter((c) => c.code.toLowerCase().includes(q)) : codes;
  const ordered = q
    ? [...filtered].sort((a, b) => {
        const ax = a.code.toLowerCase() === q ? 0 : a.code.toLowerCase().startsWith(q) ? 1 : 2;
        const bx = b.code.toLowerCase() === q ? 0 : b.code.toLowerCase().startsWith(q) ? 1 : 2;
        return ax - bx;
      })
    : filtered;

  const PANEL_W = 244, PANEL_H = 330;
  const openPanel = () => {
    const r = wrapRef.current?.getBoundingClientRect();
    if (r) {
      const left = Math.min(Math.max(8, r.left + r.width / 2 - PANEL_W / 2), window.innerWidth - PANEL_W - 8);
      const below = r.bottom + PANEL_H < window.innerHeight;
      setPos({ left, top: below ? r.bottom + 4 : undefined, bottom: below ? undefined : window.innerHeight - r.top + 4 });
    }
    setQuery(""); setMode("pick"); setNoteText(note || "");
    setOpen(true);
    setTimeout(() => inputRef.current?.focus(), 10);
  };
  const close = () => { setOpen(false); setQuery(""); setMode("pick"); };
  /* Picking a duty normally finishes the job. When the department uses
     posts, it moves on to the post step instead of closing — two short
     steps rather than one long list, which is what makes this workable on
     a phone. Clearing the duty always closes: there is nothing to post. */
  const usesPosts = postsEnabled && posts.length > 0;
  const pick = (id) => {
    /* Picking a duty moves straight on to the post, with whatever the person
       was last on already selected — so the common case is a glance and a tap
       on Done, and a change is one tap on a different post. An earlier version
       skipped this step whenever a post could be guessed, which saved a tap
       but hid the guess; showing it is worth more than saving it. */
    onPick(id);
    if (id && usesPosts) { setQuery(""); setMode("post"); return; }
    close();
  };
  const pickPost = (pid) => { onPickPost && onPickPost(pid); close(); };
  const usesSplit = splitEnabled && hasCode;
  /* Stays on the panel: the post list for this duty appears underneath, so
     the whole decision is made in one place. Clearing it closes, since there
     is then nothing left to choose. */
  /* Pick the duty, then its posts appear. Two short steps, the same as the
     first duty. An in-between version put an "Add post" button here instead,
     which turned one decision into three taps for no gain. */
  const pickSecond = (id) => {
    onPickSecond && onPickSecond(id);
    if (id && postsEnabled && posts.length) { setMode("post2"); return; }
    close();
  };
  const pickSecondPost = (pid) => { onPickSecondPost && onPickSecondPost(pid); close(); };

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (!wrapRef.current?.contains(e.target)) close(); };
    // The panel is position:fixed with coordinates worked out when it opened, so
    // it has to close if the page scrolls behind it. Scrolling the code list
    // inside the panel is not that — ignore those.
    const onScroll = (e) => { if (!wrapRef.current?.contains(e.target)) close(); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("touchstart", onDoc);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("touchstart", onDoc);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  const onKey = (e) => {
    if (e.key === "Escape") { close(); return; }
    if (e.key === "Enter") {
      e.preventDefault();
      if (q === "" || q === "-") pick("");
      else if (ordered.length > 0) pick(ordered[0].id);
    }
  };

  const saveNote = () => { onNote(noteText); close(); };
  const saveNewCode = () => {
    const c = nc.code.trim();
    if (!c) return;
    const id = onAddCode({ code: c, label: nc.label.trim() || c, color: nc.color, counts: nc.counts });
    onPick(id); // apply the new code to this cell straight away
    close();
  };
  /* Leave from the cell itself, so a manager doesn't have to go to the Staff
     tab. Both dates start on the tapped day — a one-day leave is one tap on
     Save. A clash keeps the panel open with the reason; removing a period
     stays in the Staff tab. */
  const openLeave = () => {
    setLv({ type: "annual", label: "", start: date, end: date, clear: true });
    setLeaveErr("");
    setMode("leave");
  };
  const setLvField = (patch) => { setLv({ ...lv, ...patch }); setLeaveErr(""); };
  const leaveValid = !!lv.start && !!lv.end && lv.end >= lv.start;
  const leaveDuties = leaveValid ? countDutiesIn(lv.start, lv.end) : 0;
  const saveLeave = () => {
    if (!leaveValid || !onAddLeave) return;
    const err = onAddLeave({ ...lv, clear: lv.clear && leaveDuties > 0 });
    if (err) { setLeaveErr(err); return; }
    close();
  };

  const CATS = [
    ["morning", "Morning"], ["afternoon", "Afternoon"],
    ...(eveningEnabled ? [["evening", "Evening"]] : []), ["night", "Night"],
    ["other", "Other duty"], ["release", "Release duty"], ["off", "Off day"],
    ["sl", "Sick leave (SL)"], ["frl", "Family related leave (FRL)"],
    ["ml", "Medical leave (ML)"], ["leave", "Other leave"],
  ];
  const btnMini = { fontFamily: "inherit", fontSize: 12, fontWeight: 700, cursor: "pointer", padding: "6px 9px", borderRadius: 7, border: "none" };
  /* This person's duties in the month of this cell, worked out only while the
     panel is open, so every tile can show how many of that code they already
     have: "N 4". Read-only; nothing here changes the rota. */
  const counts = open && getCounts ? getCounts() : null;
  const countBadge = (id) => {
    if (!counts) return null;
    const n = counts.byCode[id] || 0;
    // Every code shows its number. A zero is faint, so "N(R) 0" reads as "none yet".
    return (
      <span aria-label={`${n} so far`} style={{ marginLeft: 5, display: "inline-block", minWidth: 14, padding: "0 4px", borderRadius: 999,
        background: "rgba(255,255,255,0.82)", color: "#0E3A47", fontSize: 10, fontWeight: 800, lineHeight: "15px", textAlign: "center",
        fontVariantNumeric: "tabular-nums", opacity: n ? 1 : 0.5 }}>{n}</span>
    );
  };
  // Hovering a duty shows what it is: "M · Morning duty · 08:00–16:00", then any note.
  const cellTitle = [
    ...[current, secondCode].filter(Boolean).map((c) =>
      `${c.code}${c.label && c.label !== c.code ? ` · ${c.label}` : ""}${c.start && c.end ? ` · ${c.start}–${c.end}` : ""}`),
    ...(breakText ? [`Break: ${breakText}`] : []),
    ...(note ? [`Note: ${note}`] : []),
  ].join("\n");

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <button className="dr-cell" onClick={open ? close : openPanel} title={cellTitle || undefined} style={{
        fontFamily: "inherit", fontSize: 12.5, fontWeight: 700, width: "100%", minWidth: 74,
        padding: "7px 4px", borderRadius: 7, border: `1px solid ${hasCode ? "transparent" : T.line}`,
        background: cellBg, color: cellFg, cursor: "pointer", textAlign: "center", outline: "none", position: "relative",
        boxShadow: open ? `0 0 0 2px ${T.lagoon}` : "none",
      }}>
        {current ? current.code : "\u2014"}
        {showTime && timeOf(current) && (
          <div style={{ fontSize: 9, fontWeight: 600, lineHeight: 1.15, marginTop: 1, opacity: 0.85, whiteSpace: "nowrap" }}>{timeOf(current)}</div>
        )}
        {/* The post under the duty. Every style here is inline on purpose:
            the image export clones the DOM and copies inline styles only, so
            anything styled by a CSS class would vanish from the exported
            picture without any error to warn you. */}
        {postName && (
          <div className="dr-postline" style={{
            fontSize: 9.5, fontWeight: 600, lineHeight: 1.2, marginTop: 1,
            opacity: 0.9, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
          }}>{postName}</div>
        )}
        {/* The break: a light pill at the foot of the duty, readable on any colour. */}
        {breakText && hasCode && (
          <div aria-label={`Break ${breakText}`} style={{ margin: "3px auto 0", padding: "1px 6px", width: "fit-content", maxWidth: "100%", boxSizing: "border-box",
            borderRadius: 999, background: "rgba(255,255,255,0.78)", color: "#0E3A47",
            display: "flex", alignItems: "center", justifyContent: "center", gap: 3,
            fontSize: 8.5, fontWeight: 700, lineHeight: 1.35, whiteSpace: "nowrap", overflow: "hidden" }}>
            <Coffee size={9} strokeWidth={2.5} aria-hidden="true" style={{ flex: "none" }} />{breakText}
          </div>
        )}
        {/* The second duty of a split day, divided from the first by a hairline
            so the two read as separate shifts rather than one long label. */}
        {secondCode && (
          <div style={{
            marginTop: 3, paddingTop: 3, borderTop: "1px solid rgba(0,0,0,0.14)",
          }}>
            <div className="dr-duty2" style={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.15 }}>{secondCode.code}</div>
            {showTime && timeOf(secondCode) && (
              <div style={{ fontSize: 9, fontWeight: 600, lineHeight: 1.15, marginTop: 1, opacity: 0.85, whiteSpace: "nowrap" }}>{timeOf(secondCode)}</div>
            )}
            {secondPostName && (
              <div className="dr-postline" style={{
                fontSize: 9.5, fontWeight: 600, lineHeight: 1.2, marginTop: 1,
                opacity: 0.9, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
              }}>{secondPostName}</div>
            )}
          </div>
        )}
        {/* small blue dot marks a cell that has a note */}
        {note && <span title="Has a note" style={{ position: "absolute", top: 2, right: 2, width: 7, height: 7, borderRadius: "50%", background: "#2F6DB5", border: "1px solid #fff" }} />}
        {/* icon marks a duty changed from the original: person = staff asked,
            briefcase = manager changed it */}
        {exchange && (() => {
          const cfg = EXCHANGE_BY[exchange.requestedBy];
          const Icon = cfg.icon;
          return (
            <span title={cfg.label} style={{
              // Top-left, so it never sits on the break pill at the foot of the cell.
              position: "absolute", top: 2, left: 2, width: 14, height: 14, borderRadius: "50%",
              background: "#fff", border: `1px solid ${cfg.color}`, color: cfg.color,
              display: "flex", alignItems: "center", justifyContent: "center",
            }}><Icon size={9} /></span>
          );
        })()}
      </button>

      {open && pos && (
        <div style={{
          position: "fixed", zIndex: 40, left: pos.left, top: pos.top, bottom: pos.bottom,
          width: PANEL_W, boxSizing: "border-box", background: "rgba(255,255,255,0.8)", WebkitBackdropFilter: "blur(20px) saturate(180%)", backdropFilter: "blur(20px) saturate(180%)", border: "1px solid rgba(255,255,255,0.9)", borderRadius: 16,
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.85), 0 8px 28px rgba(14,58,71,0.18)", padding: 8, overflowWrap: "break-word", wordBreak: "break-word",
          /* The panel is rendered inside a rota cell, and the shared td style
             sets white-space: nowrap so duty codes never wrap. That is
             inherited here, which made the explanatory text in the note and
             changed-duty panels run straight out of the box. Normal wrapping
             is restored for the panel only; the cells keep theirs. */
          whiteSpace: "normal",
        }}>
          {mode === "pick" && (
            <>
              {counts && (
                <div style={{ fontSize: 10.5, fontWeight: 600, color: T.inkSoft, margin: "0 2px 5px", lineHeight: 1.35 }}>
                  {counts.name}'s duties · {counts.label}
                </div>
              )}
              <div style={{ maxHeight: 190, overflowY: "auto", display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 7 }}>
                <button onClick={() => pick("")} style={{ ...btnMini, padding: "7px 11px", border: `1px dashed ${T.line}`, background: "#fff", color: T.inkSoft, minWidth: 44 }}>—</button>
                {ordered.map((c, i) => (
                  <button key={c.id} onClick={() => pick(c.id)} style={{ ...btnMini, padding: "7px 11px", minWidth: 44, border: q && i === 0 ? `2px solid ${T.ink}` : "1px solid transparent", background: c.color, color: textOn(c.color) }}>{c.code}{countBadge(c.id)}</button>
                ))}
                {ordered.length === 0 && <div style={{ fontSize: 12, color: T.inkSoft, padding: "8px 4px" }}>No code matches "{query}"</div>}
              </div>
              <div style={{ display: "flex", gap: 6, marginBottom: 7 }}>
                <input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} placeholder="Search…"
                  aria-label="Search codes (Enter picks the first)"
                  style={{ flex: 1, minWidth: 0, boxSizing: "border-box", padding: "7px 9px", border: `1px solid ${T.line}`, borderRadius: 7, fontSize: 12.5, fontFamily: "inherit", outline: "none" }} />
                {onBreak && hasCode && (
                  <button onClick={openBreak} title={breakText ? `Break ${breakText}` : "Add a break"} style={{
                    ...btnMini, flex: "none", whiteSpace: "nowrap",
                    background: breakText ? "#EAF6F3" : T.mist, color: breakText ? "#12655C" : T.ink,
                    border: `1px solid ${breakText ? "#BFE2DA" : T.line}`,
                  }}>{breakText ? `\u25CF ${breakText}` : "+ Break"}</button>
                )}
              </div>
              {(onPaste || (onCopy && hasCode)) && (
                <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                  {onCopy && hasCode && (
                    <button onClick={() => { onCopy(); close(); }} title="Copy this duty and its break, to paste into other cells"
                      style={{ ...btnMini, flex: 1, background: T.mist, color: T.ink, border: `1px solid ${T.line}`, display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
                      <Copy size={12} /> Copy
                    </button>
                  )}
                  {onPaste && (
                    <button onClick={() => { onPaste(); close(); }} title={`Paste ${clipLabel}`}
                      style={{ ...btnMini, flex: 2, minWidth: 0, background: "#E7F0FA", color: "#2F6DB5", border: "1px solid #C9DCF2",
                        display: "flex", alignItems: "center", justifyContent: "center", gap: 5, overflow: "hidden", whiteSpace: "nowrap" }}>
                      <ClipboardPaste size={12} style={{ flex: "none" }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>Paste {clipLabel}</span>
                    </button>
                  )}
                </div>
              )}
              {/* The actions for a cell, in one block: note, new code, second
                  duty, post, the changed-duty mark and leave. A two-column grid
                  keeps them the same size and inside the panel — the post button
                  was previously on its own above and spilled out of it. Second
                  duty and post come and go, so when the count is odd the last
                  button (Add Leave) takes the full width rather than leaving a
                  gap. */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <button onClick={() => setMode("note")} style={{ ...btnMini, background: note ? "#E7F0FA" : T.mist, color: note ? "#2F6DB5" : T.ink, border: `1px solid ${T.line}` }}>
                  {note ? "✎ Edit note" : "+ Note"}
                </button>
                <button onClick={() => setMode("add")} style={{ ...btnMini, background: T.mist, color: T.ink, border: `1px solid ${T.line}` }}>+ New code</button>

                {usesSplit && (
                  <button onClick={() => setMode("second")} style={{
                    ...btnMini,
                    background: secondValue ? "#EAF6F3" : T.mist,
                    color: secondValue ? "#12655C" : T.ink,
                    border: `1px solid ${secondValue ? "#BFE2DA" : T.line}`,
                    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                  }}>
                    {secondValue
                      ? `\u25CF 2nd: ${(codes.find((c) => c.id === secondValue) || {}).code || ""}`
                      : "+ 2nd duty"}
                  </button>
                )}

                {usesPosts && hasCode && (
                  <button onClick={() => setMode("post")} style={{
                    ...btnMini,
                    background: postId ? "#EAF6F3" : T.mist,
                    color: postId ? "#12655C" : T.ink,
                    border: `1px solid ${postId ? "#BFE2DA" : T.line}`,
                    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                  }}>
                    {postName ? `\u25CF ${postName}` : "+ Add post"}
                  </button>
                )}

                <button onClick={() => setMode("swap")} style={{
                  ...btnMini,
                  background: exchange ? EXCHANGE_BY[exchange.requestedBy].bg : T.mist,
                  color: exchange ? EXCHANGE_BY[exchange.requestedBy].color : T.ink,
                  border: `1px solid ${T.line}`, display: "flex", alignItems: "center",
                  justifyContent: "center", gap: 6, overflow: "hidden", whiteSpace: "nowrap",
                }}>
                  <ArrowLeftRight size={12} />
                  {exchange ? `Changed · ${EXCHANGE_BY[exchange.requestedBy].short}` : "Mark as changed"}
                </button>

                <button onClick={openLeave} style={{
                  ...btnMini,
                  // Two per row; this one stretches when the count is odd so
                  // the block never ends with a gap.
                  gridColumn: ((usesPosts && hasCode ? 1 : 0) + (usesSplit ? 1 : 0)) % 2 === 1
                    ? "1 / -1" : "auto",
                  background: T.mist, color: T.ink,
                  border: `1px solid ${T.line}`, display: "flex", alignItems: "center",
                  justifyContent: "center", gap: 6, overflow: "hidden", whiteSpace: "nowrap",
                }}>
                  <Plane size={12} /> Add Leave
                </button>
              </div>
            </>
          )}

          {/* Step two: where they are stationed. Only reached when the
              department uses posts, and always skippable — plenty of duties
              have no post, and forcing a choice would be worse than useless. */}
          {mode === "post" && (
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 2 }}>Post</div>
              <div style={{ fontSize: 11.5, color: T.inkSoft, marginBottom: 8 }}>Where are they stationed?</div>
              <div style={{ display: "grid", gap: 5, maxHeight: 210, overflowY: "auto" }}>
                <button onClick={() => pickPost("")} style={{
                  ...btnMini, textAlign: "left", padding: "8px 11px",
                  border: `1px dashed ${T.line}`, background: !postId ? "#EAF6F3" : "#fff",
                  color: T.inkSoft, fontWeight: 600,
                }}>No post</button>
                {posts.map((x) => (
                  <button key={x.id} onClick={() => pickPost(x.id)} style={{
                    ...btnMini, textAlign: "left", padding: "8px 11px",
                    border: postId === x.id ? `2px solid ${T.lagoon}` : `1px solid ${T.line}`,
                    background: postId === x.id ? "#EAF6F3" : "#fff",
                    color: T.ink, fontWeight: 700,
                  }}>{x.name}</button>
                ))}
              </div>
              <button onClick={close} style={{
                ...btnMini, width: "100%", marginTop: 8, background: T.mist,
                color: T.ink, border: `1px solid ${T.line}`,
              }}>Done</button>
            </div>
          )}

          {/* The second duty of a split day, and its own post. Same two steps
              as the first duty, so there is nothing new to learn. */}
          {/* The second duty and its post on one panel. Two separate steps was
              a tap and a mode change for something a manager thinks of as one
              decision — "he also works an evening, on the cashier". The first
              duty keeps its two steps because its list is the main one and
              adding posts underneath would push it off a phone screen. */}
          {mode === "second" && (
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 2 }}>Second duty</div>
              <div style={{ fontSize: 11.5, color: T.inkSoft, marginBottom: 8 }}>
                Also worked on this day
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                <button onClick={() => pickSecond("")} style={{
                  ...btnMini, padding: "7px 11px", minWidth: 44,
                  border: `1px dashed ${T.line}`, background: "#fff", color: T.inkSoft,
                }}>—</button>
                {codes.filter((c) => c.id !== value).map((c) => (
                  <button key={c.id} onClick={() => pickSecond(c.id)} style={{
                    ...btnMini, padding: "7px 11px", minWidth: 44,
                    border: secondValue === c.id ? `2px solid ${T.ink}` : "1px solid transparent",
                    background: c.color, color: textOn(c.color),
                  }}>{c.code}{countBadge(c.id)}</button>
                ))}
              </div>

              <button onClick={close} style={{
                ...btnMini, width: "100%", marginTop: 10, background: T.lagoon,
                color: "#fff", border: "none", fontWeight: 700,
              }}>Done</button>
            </div>
          )}

          {/* The post list for the second duty, opened from the button above. */}
          {mode === "post2" && (
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 2 }}>Post for the second duty</div>
              <div style={{ fontSize: 11.5, color: T.inkSoft, marginBottom: 8 }}>
                Where are they stationed for it?
              </div>
              <div style={{ display: "grid", gap: 5, maxHeight: 210, overflowY: "auto" }}>
                <button onClick={() => pickSecondPost("")} style={{
                  ...btnMini, textAlign: "left", padding: "8px 11px",
                  border: `1px dashed ${T.line}`, background: !secondPostId ? "#EAF6F3" : "#fff",
                  color: T.inkSoft, fontWeight: 600,
                }}>No post</button>
                {posts.map((x) => (
                  <button key={x.id} onClick={() => pickSecondPost(x.id)} style={{
                    ...btnMini, textAlign: "left", padding: "8px 11px",
                    border: secondPostId === x.id ? `2px solid ${T.lagoon}` : `1px solid ${T.line}`,
                    background: secondPostId === x.id ? "#EAF6F3" : "#fff",
                    color: T.ink, fontWeight: 700,
                  }}>{x.name}</button>
                ))}
              </div>
              <button onClick={close} style={{
                ...btnMini, width: "100%", marginTop: 8, background: T.mist,
                color: T.ink, border: `1px solid ${T.line}`,
              }}>Done</button>
            </div>
          )}

          {mode === "break" && (
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 2 }}>Break</div>
              <div style={{ fontSize: 11.5, color: T.inkSoft, marginBottom: 8 }}>This person's break on this day</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5, fontWeight: 600, color: T.inkSoft }}>From
                  <input type="time" autoFocus value={brk.start} onChange={(e) => setBrk({ ...brk, start: e.target.value })}
                    style={{ boxSizing: "border-box", width: "100%", padding: "6px 6px", border: `1px solid ${T.line}`, borderRadius: 7, fontSize: 12.5, fontFamily: "inherit" }} /></label>
                <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5, fontWeight: 600, color: T.inkSoft }}>To
                  <input type="time" value={brk.end} onChange={(e) => setBrk({ ...brk, end: e.target.value })}
                    style={{ boxSizing: "border-box", width: "100%", padding: "6px 6px", border: `1px solid ${T.line}`, borderRadius: 7, fontSize: 12.5, fontFamily: "inherit" }} /></label>
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                <button onClick={() => setMode("pick")} style={{ ...btnMini, flex: 1, background: "#fff", color: T.inkSoft, border: `1px solid ${T.line}` }}>Back</button>
                {breakText && (
                  <button onClick={() => { onBreak(null); close(); }} style={{ ...btnMini, flex: 1, background: "#FBEAE7", color: T.coral }}>Remove</button>
                )}
                <button disabled={!brk.start || !brk.end} onClick={() => { onBreak(brk); close(); }}
                  style={{ ...btnMini, flex: 1, background: T.lagoon, color: "#fff", opacity: !brk.start || !brk.end ? 0.5 : 1 }}>Save</button>
              </div>
            </div>
          )}

          {mode === "note" && (
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>Note for this duty</div>
              <textarea value={noteText} onChange={(e) => setNoteText(e.target.value)} autoFocus rows={3}
                placeholder="e.g. Left after 4 hours · swapped with Mariyam"
                style={{ width: "100%", boxSizing: "border-box", padding: "7px 9px", border: `1px solid ${T.line}`, borderRadius: 7, fontSize: 12.5, fontFamily: "inherit", outline: "none", resize: "vertical" }} />
              <div style={{ display: "flex", gap: 6, marginTop: 7 }}>
                <button onClick={() => setMode("pick")} style={{ ...btnMini, flex: 1, background: "#fff", color: T.inkSoft, border: `1px solid ${T.line}` }}>Back</button>
                <button onClick={saveNote} style={{ ...btnMini, flex: 1, background: T.lagoon, color: "#fff" }}>Save note</button>
              </div>
            </div>
          )}

          {mode === "add" && (
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>New duty code</div>
              <input value={nc.code} onChange={(e) => setNc({ ...nc, code: e.target.value })} autoFocus placeholder="Short code (e.g. M/N)"
                style={{ width: "100%", boxSizing: "border-box", padding: "7px 9px", border: `1px solid ${T.line}`, borderRadius: 7, fontSize: 12.5, fontFamily: "inherit", outline: "none", marginBottom: 6 }} />
              <input value={nc.label} onChange={(e) => setNc({ ...nc, label: e.target.value })} placeholder="Full name (optional)"
                style={{ width: "100%", boxSizing: "border-box", padding: "7px 9px", border: `1px solid ${T.line}`, borderRadius: 7, fontSize: 12.5, fontFamily: "inherit", outline: "none", marginBottom: 6 }} />
              <div style={{ fontSize: 11.5, color: T.inkSoft, marginBottom: 4 }}>Counts as</div>
              <select value={nc.counts} onChange={(e) => setNc({ ...nc, counts: e.target.value })}
                style={{ width: "100%", boxSizing: "border-box", padding: "7px 9px", border: `1px solid ${T.line}`, borderRadius: 7, fontSize: 12.5, fontFamily: "inherit", outline: "none", marginBottom: 8, cursor: "pointer" }}>
                {CATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <div style={{ fontSize: 11.5, color: T.inkSoft, marginBottom: 4 }}>Colour</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 9 }}>
                {NEW_CODE_COLORS.map((col) => (
                  <button key={col} onClick={() => setNc({ ...nc, color: col })} style={{ width: 22, height: 22, borderRadius: 6, background: col, cursor: "pointer", border: nc.color === col ? `2px solid ${T.ink}` : "1px solid #ccc" }} />
                ))}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button onClick={() => setMode("pick")} style={{ ...btnMini, flex: 1, background: "#fff", color: T.inkSoft, border: `1px solid ${T.line}` }}>Back</button>
                <button onClick={saveNewCode} disabled={!nc.code.trim()} style={{ ...btnMini, flex: 1, background: nc.code.trim() ? T.lagoon : "#B9CDCA", color: "#fff", cursor: nc.code.trim() ? "pointer" : "not-allowed" }}>Add &amp; use</button>
              </div>
              <div style={{ fontSize: 11, color: T.inkSoft, marginTop: 7 }}>You can rename or recolour it later in Settings.</div>
            </div>
          )}

          {mode === "swap" && (
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 4 }}>Duty changed from original</div>
              <div style={{ fontSize: 11.5, color: T.inkSoft, marginBottom: 8, lineHeight: 1.5 }}>
                {exchange
                  ? `Currently marked as: ${EXCHANGE_BY[exchange.requestedBy].label}. Originally ${describeOriginal(exchange)}.`
                  : `Records that this duty differs from what was originally rostered. The current duty (${current ? current.code : "—"}) is kept as the original.`}
              </div>
              {!exchange && (
                <div style={{ fontSize: 12.5, color: "#8A5A0F", background: "#FBF1DC", border: "1px solid #E7D9B8", borderRadius: 6, padding: "8px 9px", marginBottom: 8, lineHeight: 1.5, display: "flex", gap: 6, alignItems: "flex-start" }}>
                  <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span style={{ minWidth: 0 }}><strong>Mark first, then change the duty</strong> — that way the original is saved correctly.</span>
                </div>
              )}
              {["staff", "manager"].map((who) => {
                const cfg = EXCHANGE_BY[who];
                const Icon = cfg.icon;
                const on = exchange?.requestedBy === who;
                return (
                  <button key={who} onClick={() => { onExchange(who); close(); }} style={{
                    ...btnMini, width: "100%", marginBottom: 6, padding: "9px 10px",
                    background: on ? cfg.bg : "#fff", color: on ? cfg.color : T.ink,
                    border: on ? `2px solid ${cfg.color}` : `1px solid ${T.line}`,
                    display: "flex", alignItems: "center", gap: 8,
                  }}>
                    <Icon size={14} /> {cfg.label}{on ? " ✓" : ""}
                  </button>
                );
              })}
              <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                <button onClick={() => setMode("pick")} style={{ ...btnMini, flex: 1, background: "#fff", color: T.inkSoft, border: `1px solid ${T.line}` }}>Back</button>
                {exchange && (
                  <button onClick={() => { onExchange(null); close(); }} style={{ ...btnMini, flex: 1, background: "#FBEAE7", color: T.coral, border: `1px solid ${T.line}` }}>
                    Clear mark
                  </button>
                )}
              </div>
            </div>
          )}

          {mode === "leave" && (() => {
            const fieldStyle = { width: "100%", boxSizing: "border-box", padding: "7px 9px", border: `1px solid ${T.line}`, borderRadius: 7, fontSize: 12.5, fontFamily: "inherit", outline: "none", marginBottom: 6 };
            return (
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>Add leave</div>
                <div style={{ fontSize: 11.5, color: T.inkSoft, marginBottom: 4 }}>Type</div>
                <select value={lv.type} onChange={(e) => setLvField({ type: e.target.value })}
                  style={{ ...fieldStyle, cursor: "pointer" }}>
                  {LEAVE_TYPE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                {lv.type === "other" && (
                  <input value={lv.label} onChange={(e) => setLvField({ label: e.target.value })} placeholder="Leave name (e.g. Study leave)"
                    style={fieldStyle} />
                )}
                <div style={{ display: "flex", gap: 6 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 11.5, color: T.inkSoft, marginBottom: 4 }}>From</div>
                    <input type="date" value={lv.start} onChange={(e) => setLvField({ start: e.target.value })}
                      style={{ ...fieldStyle, padding: "7px 5px" }} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 11.5, color: T.inkSoft, marginBottom: 4 }}>To</div>
                    <input type="date" value={lv.end} onChange={(e) => setLvField({ end: e.target.value })}
                      style={{ ...fieldStyle, padding: "7px 5px" }} />
                  </div>
                </div>
                <div style={{ fontSize: 11.5, color: leaveValid ? T.inkSoft : T.coral, marginBottom: 6 }}>
                  {leaveValid
                    ? `Covers ${spanDays(lv.start, lv.end)} day${spanDays(lv.start, lv.end) === 1 ? "" : "s"}`
                    : (!lv.start || !lv.end) ? "Pick both dates" : "To can't be before From"}
                </div>
                {leaveDuties > 0 && (
                  <div style={{ fontSize: 11.5, color: T.ink, marginBottom: 8, lineHeight: 1.5 }}>
                    {leaveDuties} day{leaveDuties === 1 ? " has a duty" : "s have duties"} in this range.
                    <label style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, fontWeight: 600, cursor: "pointer" }}>
                      <input type="checkbox" checked={lv.clear} onChange={(e) => setLvField({ clear: e.target.checked })}
                        style={{ accentColor: T.lagoon, width: 14, height: 14 }} />
                      Clear these duties
                    </label>
                    {lv.clear && (
                      <div style={{ fontSize: 11, color: T.inkSoft, marginTop: 2 }}>Changed marks go with them; notes are kept.</div>
                    )}
                  </div>
                )}
                {leaveErr && (
                  <div style={{ fontSize: 12, color: "#8A5A0F", background: "#FBF1DC", border: "1px solid #E7D9B8", borderRadius: 6, padding: "7px 9px", marginBottom: 8, lineHeight: 1.45, display: "flex", gap: 6, alignItems: "flex-start" }}>
                    <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span style={{ minWidth: 0 }}>{leaveErr}</span>
                  </div>
                )}
                <div style={{ display: "flex", gap: 6 }}>
                  <button onClick={() => setMode("pick")} style={{ ...btnMini, flex: 1, background: "#fff", color: T.inkSoft, border: `1px solid ${T.line}` }}>Cancel</button>
                  <button onClick={saveLeave} disabled={!leaveValid} style={{ ...btnMini, flex: 1, background: leaveValid ? T.lagoon : "#B9CDCA", color: "#fff", cursor: leaveValid ? "pointer" : "not-allowed" }}>Save</button>
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}

/* ─────────────────── Weekly rota grid ─────────────────── */
function WeekRota({ data, update, staffEditable = () => true, weekStart, setWeekStart, days, rotaView, setRotaView, monthRange, setMonthRange, onExport, canAddStaff = false, staffLimit = null, onOpenStaffTab = null, onEditStaff = null }) {
  const codeById = codeByIdOf(data);
  // "See original rota" shows what each changed cell was BEFORE it was
  // exchanged. The whole rota is view-only while this is on, so nobody
  // edits the past by accident.
  const [showOriginal, setShowOriginal] = useState(false);
  /* Names only on the rota. Hovering a name (laptop) or tapping it (phone)
     shows that person's details in a small card. Screen only: the export
     has its own column picker for designation, contact and the rest. */
  const [nameCard, setNameCard] = useState(null); // { id, x, y }
  const nameCardTimer = useRef(null);
  /* The person's numbers in the name card: this month, the last 3 months or
     this year, counted exactly like Staff Records (recordsFor). */
  const [cardPeriod, setCardPeriod] = useState("month");
  /* The totals on the right of the rota can count the dates on screen (the
     original behaviour), the whole month or the whole year. Remembered on this
     device only. Exports always keep their own totals for the dates exported. */
  const TOT_PERIOD_KEY = "edr:rotaTotalsPeriod";
  const [totPeriod, setTotPeriodState] = useState(() => {
    try { const v = localStorage.getItem(TOT_PERIOD_KEY); return ["view", "month", "year"].includes(v) ? v : "view"; } catch (e) { return "view"; }
  });
  // "custom" (a range picked in the calendar) is kept for this visit only.
  const setTotPeriod = (v) => { setTotPeriodState(v); if (v !== "custom") { try { localStorage.setItem(TOT_PERIOD_KEY, v); } catch (e) { /* ignore */ } } };
  const [totCustom, setTotCustom] = useState(null); // { from, to }
  /* The "See other totals" menu. It opens on top of the page (a portal), so
     the rota box never cuts it off, under whichever box was tapped: the one
     above the frozen totals on a laptop, or the one inside the table on a
     phone. totMenu holds where that box is on screen. */
  const [totMenu, setTotMenu] = useState(null); // { top, right } | null
  const totMenuRef = useRef(null);
  const toggleTotMenu = (el) => {
    if (totMenu) { setTotMenu(null); return; }
    const r = (el.closest(".rota-totbox, th") || el).getBoundingClientRect();
    setTotMenu({ top: r.bottom + 4, right: Math.max(8, document.documentElement.clientWidth - r.right) });
  };
  useEffect(() => {
    if (!totMenu) return undefined;
    const inside = (t) => (totMenuRef.current && totMenuRef.current.contains(t)) || (t.closest && t.closest("[data-totbox], .drp-pop, .drp-back"));
    const onDown = (e) => { if (!inside(e.target)) setTotMenu(null); };
    const onKey = (e) => { if (e.key === "Escape") setTotMenu(null); };
    // The menu is placed where the box was, so it closes if the page or rota scrolls under it.
    const onScroll = (e) => { if (!inside(e.target)) setTotMenu(null); };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => { document.removeEventListener("pointerdown", onDown); window.removeEventListener("keydown", onKey); window.removeEventListener("scroll", onScroll, true); };
  }, [totMenu]);
  const showNameCard = (id, el) => {
    clearTimeout(nameCardTimer.current);
    const r = el.getBoundingClientRect();
    setNameCard({ id, x: r.right + 8, y: r.top });
  };
  const hideNameCard = () => {
    clearTimeout(nameCardTimer.current);
    nameCardTimer.current = setTimeout(() => setNameCard(null), 120);
  };
  useEffect(() => {
    if (!nameCard) return undefined;
    const close = (e) => { if (e.type === "scroll" || e.key === "Escape" || e.type === "pointerdown") setNameCard(null); };
    window.addEventListener("keydown", close);
    window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("keydown", close); window.removeEventListener("scroll", close, true); };
  }, [nameCard]);
  useEffect(() => () => clearTimeout(nameCardTimer.current), []);

  /* Add staff without leaving the rota: name and designation here, the rest
     in the Staff tab. Same staff list and the same plan limit as the Staff
     tab's own Add staff. */
  const [quickAdd, setQuickAdd] = useState(null); // { name, designation } while open
  /* Clear duties from one date to another, for everyone or one person, in
     one update(): one save, one Undo. Duties, their breaks and changed-duty
     marks go; leave periods are never touched; notes only if ticked. Staff
     the plan has locked are skipped, as in every other edit. */
  const [clearForm, setClearForm] = useState(null); // { from, to, who, notes } while open
  /* Actions: copy a week or month, copy one person's duties, swap two
     people, repeat a pattern (RotaActions.js). Holds where the button is
     while the menu is open. */
  const [actionsAt, setActionsAt] = useState(null); // { bottom, right } while open
  const clearTargets = (f) => {
    if (!f || !f.from || !f.to || f.from > f.to) return { cells: 0, notes: 0, ids: [] };
    const ids = data.staff.filter((s) => (f.who === "all" || s.id === f.who) && staffEditable(s.id)).map((s) => s.id);
    let cells = 0, notes = 0;
    Object.keys(data.cells || {}).forEach((date) => {
      if (date < f.from || date > f.to) return;
      ids.forEach((id) => { if (cellEntries(data, date, id).length) cells++; });
    });
    Object.keys(data.cellMeta || {}).forEach((date) => {
      if (date < f.from || date > f.to) return;
      ids.forEach((id) => { if ((data.cellMeta[date][id] || {}).note) notes++; });
    });
    return { cells, notes, ids };
  };
  const doClear = () => {
    const f = clearForm;
    const t = clearTargets(f);
    if (!t.cells && !(f.notes && t.notes)) { alert("There are no duties to clear for those dates."); return; }
    const whoText = f.who === "all" ? "everyone" : (data.staff.find((x) => x.id === f.who) || {}).name || "this person";
    const parts = [`${t.cells} dut${t.cells === 1 ? "y" : "ies"}`];
    if (f.notes && t.notes) parts.push(`${t.notes} note${t.notes === 1 ? "" : "s"}`);
    if (!window.confirm(`Clear ${parts.join(" and ")} for ${whoText}, ${niceDate(f.from)} – ${niceDate(f.to)}?\n\nLeave periods are kept. You can press Undo straight after if you change your mind.`)) return;
    const ids = new Set(t.ids);
    update((d) => {
      Object.keys(d.cells || {}).forEach((date) => {
        if (date < f.from || date > f.to) return;
        ids.forEach((id) => { delete d.cells[date][id]; });
        if (!Object.keys(d.cells[date]).length) delete d.cells[date];
      });
      Object.keys(d.cellMeta || {}).forEach((date) => {
        if (date < f.from || date > f.to) return;
        ids.forEach((id) => {
          const m = d.cellMeta[date][id];
          if (!m) return;
          delete m.breakTime; delete m.exchange;
          if (f.notes) delete m.note;
          if (!Object.keys(m).length) delete d.cellMeta[date][id];
        });
        if (!Object.keys(d.cellMeta[date]).length) delete d.cellMeta[date];
      });
      return d;
    });
    setClearForm(null);
  };
  // The gold chip opens the full non-official explanation (phones can't hover).
  const [goldOpen, setGoldOpen] = useState(false);
  /* Arrange rows: up/down arrows beside each name. Same rule as the Staff
     tab's arrows — swap with the person above or below in the list shown —
     so the order is one order everywhere, exports included. */
  const [arranging, setArranging] = useState(false);
  // Leave-code bands the manager has tapped open to edit day by day.
  const [openRuns, setOpenRuns] = useState(() => new Set());
  /* Copy and paste between cells: the duty (with its posts and any second
     duty) and the break. Kept only on this screen, for this visit; notes
     and changed-duty marks are never copied. */
  const [clip, setClip] = useState(null);   // { value, breakTime, label }
  /* Import a roster: a previous roster from Excel or CSV, previewed first,
     then added in one update() — one save, one Undo. Owners and managers
     only (the same people who can add staff). */
  const [importOpen, setImportOpen] = useState(false);
  const moveRow = (id, dir) => {
    const ids = shownStaffIds.current;
    const pos = ids.indexOf(id);
    const targetId = ids[pos + dir];
    if (pos < 0 || targetId === undefined) return;
    update((d) => {
      const a = d.staff.findIndex((x) => x.id === id);
      const b = d.staff.findIndex((x) => x.id === targetId);
      if (a < 0 || b < 0) return d;
      [d.staff[a], d.staff[b]] = [d.staff[b], d.staff[a]];
      return d;
    });
  };
  const shownStaffIds = useRef([]);
  /* On a laptop, See original rota and the gold chip sit on the page
     heading's top line (a slot beside the department name), so the toolbar
     below fits on one line. Phones keep them in the toolbar. */
  const [headSlot, setHeadSlot] = useState(null);
  /* The NAME column's width, dragged like a column in Excel: the handle on
     the header's right edge. Double-click it for the standard width. Kept
     in this browser only, laptop and phone separately (phones need it much
     narrower), under their own keys — never the password-reset keys. It is
     not part of the rota, so other people and the exports are unaffected. */
  const NAMEW = { laptop: { key: "edr:nameColW", def: 150, min: 90, max: 360 }, phone: { key: "edr:nameColWPhone", def: 92, min: 60, max: 220 } };
  const readNameW = (k) => {
    try { const v = Number(window.localStorage.getItem(NAMEW[k].key)); return v >= NAMEW[k].min && v <= NAMEW[k].max ? v : NAMEW[k].def; }
    catch (e) { return NAMEW[k].def; }
  };
  const [nameW, setNameW] = useState(() => ({ laptop: readNameW("laptop"), phone: readNameW("phone") }));
  const nameWKind = () => (window.matchMedia("(max-width: 900px)").matches ? "phone" : "laptop");
  const saveNameW = (k, v) => { try { window.localStorage.setItem(NAMEW[k].key, String(v)); } catch (e) { /* private mode: just not remembered */ } };
  const setNameWidth = (k, v) => {
    const w = Math.round(Math.min(NAMEW[k].max, Math.max(NAMEW[k].min, v)));
    setNameW((prev) => ({ ...prev, [k]: w }));
    return w;
  };
  const startNameResize = (e) => {
    e.preventDefault();
    const k = nameWKind();
    const x0 = e.clientX, w0 = nameW[k];
    let last = w0;
    const move = (ev) => { last = setNameWidth(k, w0 + ev.clientX - x0); };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
      saveNameW(k, last);
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const resetNameWidth = () => { const k = nameWKind(); saveNameW(k, setNameWidth(k, NAMEW[k].def)); };
  const nudgeNameWidth = (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const k = nameWKind();
    saveNameW(k, setNameWidth(k, nameW[k] + (e.key === "ArrowRight" ? 10 : -10)));
  };
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 900px)");
    const pick = () => setHeadSlot(mq.matches ? document.getElementById("edr-pagehead-slot") : null);
    pick();
    mq.addEventListener("change", pick);
    return () => mq.removeEventListener("change", pick);
  }, []);
  const activeCount = data.staff.filter((x) => !isFormer(x)).length;
  const atStaffLimit = staffLimit != null && activeCount >= staffLimit;
  const saveQuickAdd = (andMore) => {
    const name = (quickAdd?.name || "").trim();
    if (!name) return;
    if (atStaffLimit) { alert(`Your plan includes ${staffLimit} staff, and that limit is reached.`); return; }
    update((d) => {
      d.staff.push({ name, designation: (quickAdd.designation || "").trim(), contact: "", recc: "", licence: "", email: "",
        employmentRole: "employee", startDate: "", endDate: "", leavePeriods: [], id: uid() });
      return d;
    });
    setQuickAdd(andMore ? { name: "", designation: "" } : null);
  };
  const anyExchanges = days.some((date) =>
    data.staff.some((s) => exchangeOf(data, date, s.id)));

  // While "see original" is on, the summary columns and coverage rows must
  // count the ORIGINAL duties too — otherwise the cells show the old rota
  // while the totals beside them still describe the current one.
  const viewRota = useMemo(() => {
    if (!showOriginal) return data;
    const cells = { ...data.cells };
    Object.entries(data.cellMeta || {}).forEach(([date, dayMeta]) => {
      let day = null;
      Object.entries(dayMeta || {}).forEach(([sid, meta]) => {
        const ex = meta && meta.exchange;
        if (!ex) return;
        if (!day) day = { ...(cells[date] || {}) };
        /* Prefer the full record; fall back to the single duty for marks made
           before the whole cell was stored. */
        const orig = (ex.originalEntries && ex.originalEntries.length)
          ? ex.originalEntries
          : (ex.originalCode ? [{ code: ex.originalCode, post: ex.originalPost || "" }] : []);
        if (orig.length === 0) { delete day[sid]; return; }
        day[sid] = (orig.length === 1 && !orig[0].post) ? orig[0].code : orig;
      });
      if (day) cells[date] = day;
    });
    return { ...data, cells };
  }, [data, showOriginal]);

  const spanOf = (a, b) => {
    let n = 0, d = a;
    while (d <= b && n <= 60) { n++; d = addDays(d, 1); }
    return n;
  };
  // Native date inputs fire onChange while you're still typing the year,
  // so any comparison against a value like "0027-06-30" (year 27) would fail.
  // Ignore anything that clearly isn't a real date, then silently clamp
  // rather than throw an alert on every keystroke.
  const looksLikeDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && s >= "1900-01-01";
  const setRange = (start, end) => {
    if (!looksLikeDate(start) || !looksLikeDate(end)) return;
    if (end < start) end = start;
    if (spanOf(start, end) > 45) end = addDays(start, 44);
    setMonthRange({ start, end });
  };
  const shiftRange = (dir) => setMonthRange({
    start: addDays(monthRange.start, dir * days.length),
    end: addDays(monthRange.end, dir * days.length),
  });
  const thisMonth = () => {
    const t = new Date();
    setMonthRange({
      start: dstr(new Date(t.getFullYear(), t.getMonth(), 1)),
      end: dstr(new Date(t.getFullYear(), t.getMonth() + 1, 0)),
    });
  };
  const dateInput = {
    fontFamily: "inherit", fontSize: 12.5, padding: "6px 8px",
    border: `1px solid ${T.line}`, borderRadius: 8, background: "#fff", color: T.ink,
  };

  /* The post this person was on most recently, looking backwards from the
     given date. "Most recent" rather than "most usual" on purpose: it
     follows a guard who has been moved to a different gate this week
     instead of arguing with the change, and "same as last time" is a rule
     a manager can predict without thinking about it. */
  const lastPostFor = (staffId, beforeDate) => {
    const dates = Object.keys(data.cells || {})
      .filter((dt) => dt < beforeDate)
      .sort()
      .reverse();
    for (const dt of dates) {
      const post = cellEntries(data, dt, staffId)[0]?.post;
      if (post) return post;
    }
    return "";
  };

  /* The post to start the post step on: what this person was last on, and
     nothing more. Falling back to some other person's post, or to whichever
     post happens to be first on the list, would put a name in the cell that
     nothing in the rota supports. Better to leave it unset and let the
     manager choose. */
  const defaultPostFor = (staffId, date) => {
    if (!data.postsEnabled) return "";
    const list = data.posts || [];
    if (!list.length) return "";
    const chosen = lastPostFor(staffId, date);
    // A post that has since been deleted must not be resurrected.
    return list.some((x) => x.id === chosen) ? chosen : "";
  };

  /* Returns the post that ended up on the cell, so the picker knows whether
     it still needs to ask. */
  const setCell = (date, staffId, codeId) => {
    if (!staffEditable(staffId)) {
      alert("This staff member is view-only on your current plan.\n\nUpgrade to assign or change their duties.");
      return "";
    }
    const existing = cellEntries(data, date, staffId)[0]?.post || "";
    /* Carry the post forward onto a cell that has none. A guard on the same
       gate all week then costs one tap a day instead of two. It is filled in
       visibly, not silently: the post appears in the cell straight away, can
       be changed in the same panel, and Undo puts everything back. */
    const carried = (!existing && codeId) ? defaultPostFor(staffId, date) : "";
    const postId = existing || carried;
    update((d) => {
      if (!d.cells[date]) d.cells[date] = {};
      if (!codeId) {
        delete d.cells[date][staffId];
        // No duty, no break: a cleared day keeps no break time.
        const m = d.cellMeta?.[date]?.[staffId];
        if (m && m.breakTime) { delete m.breakTime; if (!Object.keys(m).length) delete d.cellMeta[date][staffId]; }
        return d;
      }
      d.cells[date][staffId] = postId ? [{ code: codeId, post: postId }] : codeId;
      return d;
    });
    return postId;
  };

  /* The post is stored on the duty, not beside it, so the two can never
     drift apart. A cell with a duty and no post collapses back to a plain
     code id, which keeps ordinary rotas in the shape they have always had. */
  /* Which duty in the cell the post belongs to. A split day is two separate
     assignments — Front Gate in the morning, Security Room in the evening —
     so each duty carries its own post rather than sharing one. */
  const setCellPost = (date, staffId, postId, index = 0) => {
    if (!staffEditable(staffId)) {
      alert("This staff member is view-only on your current plan.\n\nUpgrade to edit their duties.");
      return;
    }
    update((d) => {
      const entries = entriesOf((d.cells[date] || {})[staffId]);
      if (!entries.length || index >= entries.length) return d;
      const next = entries.map((e, i) => (i === index ? { ...e, post: postId || "" } : e));
      d.cells[date][staffId] = (next.length === 1 && !next[0].post) ? next[0].code : next;
      return d;
    });
  };

  /* The second duty of a split day. Passing an empty code removes it and the
     cell collapses back to a single duty — and to a plain code id if that duty
     has no post, so a rota that stops using split duties goes back to the
     simplest shape rather than carrying an empty list about. */
  const setCellSecond = (date, staffId, codeId) => {
    if (!staffEditable(staffId)) {
      alert("This staff member is view-only on your current plan.\n\nUpgrade to edit their duties.");
      return "";
    }
    const first = cellEntries(data, date, staffId)[0];
    if (!first) return "";                    // nothing to be second to
    // The second duty starts on the post the person was last on, same as the
    // first one does, and can be changed straight after.
    const carried = codeId ? defaultPostFor(staffId, date) : "";
    update((d) => {
      const entries = entriesOf((d.cells[date] || {})[staffId]);
      if (!entries.length) return d;
      if (!codeId) {
        const kept = [entries[0]];
        d.cells[date][staffId] = kept[0].post ? kept : kept[0].code;
        return d;
      }
      const existingPost = entries[1]?.post || carried;
      d.cells[date][staffId] = [entries[0], { code: codeId, post: existingPost }];
      return d;
    });
    return codeId ? (cellEntries(data, date, staffId)[1]?.post || carried) : "";
  };

  const setCellNote = (date, staffId, note) => {
    if (!staffEditable(staffId)) {
      alert("This staff member is view-only on your current plan.\n\nUpgrade to edit their duties.");
      return;
    }
    update((d) => {
      if (!d.cellMeta) d.cellMeta = {};
      if (!d.cellMeta[date]) d.cellMeta[date] = {};
      if (!d.cellMeta[date][staffId]) d.cellMeta[date][staffId] = {};
      const t = (note || "").trim();
      if (t) d.cellMeta[date][staffId].note = t;
      else delete d.cellMeta[date][staffId].note;
      // Only drop the whole entry once nothing is left in it — otherwise
      // clearing a note would also wipe an exchange mark on the same cell.
      if (Object.keys(d.cellMeta[date][staffId]).length === 0) delete d.cellMeta[date][staffId];
      return d;
    });
  };

  // The person's break that day: { start, end }, or null to remove it.
  const setCellBreak = (date, staffId, bt) => {
    if (!staffEditable(staffId)) {
      alert("This staff member is view-only on your current plan.\n\nUpgrade to edit their duties.");
      return;
    }
    update((d) => {
      if (!d.cellMeta) d.cellMeta = {};
      if (!d.cellMeta[date]) d.cellMeta[date] = {};
      if (!d.cellMeta[date][staffId]) d.cellMeta[date][staffId] = {};
      if (bt && bt.start && bt.end) d.cellMeta[date][staffId].breakTime = { start: bt.start, end: bt.end };
      else delete d.cellMeta[date][staffId].breakTime;
      if (Object.keys(d.cellMeta[date][staffId]).length === 0) delete d.cellMeta[date][staffId];
      return d;
    });
  };
  const copyCell = (date, staffId) => {
    const value = (data.cells[date] || {})[staffId];
    if (!value) return;
    const words = cellEntries(data, date, staffId)
      .map((e) => (data.codes.find((c) => c.id === e.code) || {}).code).filter(Boolean).join(" + ");
    const br = breakOf(data, date, staffId);
    setClip({ value: JSON.parse(JSON.stringify(value)), breakTime: cellMetaOf(data, date, staffId)?.breakTime || null,
      label: `${words}${br ? ` · break ${br}` : ""}` });
  };
  const pasteCell = (date, staffId) => {
    if (!clip) return;
    if (!staffEditable(staffId)) {
      alert("This staff member is view-only on your current plan.\n\nUpgrade to assign or change their duties.");
      return;
    }
    update((d) => {
      if (!d.cells[date]) d.cells[date] = {};
      d.cells[date][staffId] = JSON.parse(JSON.stringify(clip.value));
      if (!d.cellMeta) d.cellMeta = {};
      if (!d.cellMeta[date]) d.cellMeta[date] = {};
      const m = { ...(d.cellMeta[date][staffId] || {}) };
      if (clip.breakTime) m.breakTime = { ...clip.breakTime }; else delete m.breakTime;
      if (Object.keys(m).length) d.cellMeta[date][staffId] = m; else delete d.cellMeta[date][staffId];
      return d;
    });
  };

  // Who is on call this date. Independent of that person's own duty cell —
  // they can be on call and have a normal shift the same day.
  const setOnCall = (date, staffId) => {
    update((d) => {
      if (!d.onCall) d.onCall = {};
      if (staffId) d.onCall[date] = staffId; else delete d.onCall[date];
      return d;
    });
  };

  // Mark / unmark this duty as changed from the original.
  //   who = "staff" | "manager" -> mark it (remembering the current code)
  //   who = null                -> clear the mark
  // The original code is only captured the FIRST time a cell is marked, so
  // switching between staff/manager later never loses the true original.
  const setExchange = (date, staffId, who) => {
    if (!staffEditable(staffId)) {
      alert("This staff member is view-only on your current plan.\n\nUpgrade to edit their duties.");
      return;
    }
    update((d) => {
      if (!d.cellMeta) d.cellMeta = {};
      if (!d.cellMeta[date]) d.cellMeta[date] = {};
      if (!d.cellMeta[date][staffId]) d.cellMeta[date][staffId] = {};
      const entry = d.cellMeta[date][staffId];
      if (!who) {
        delete entry.exchange;
      } else {
        const existing = entry.exchange;
        const before = entriesOf((d.cells[date] || {})[staffId]);
        entry.exchange = {
          /* The whole cell as it stood, not just its first duty. A split day
             rostered as M + E and later replaced by a single N would otherwise
             record only the M, and "see original" would show a day the person
             never actually had.

             originalCode and originalPost are kept alongside it so exchanges
             marked before this existed still read correctly — there is no
             migration, old marks simply have no originalEntries. */
          originalEntries: existing
            ? (existing.originalEntries || null)
            : before.map((e) => ({ code: e.code, post: e.post || "" })),
          originalCode: existing ? existing.originalCode : (before[0]?.code || ""),
          originalPost: existing ? (existing.originalPost || "") : (before[0]?.post || ""),
          requestedBy: who,
        };
      }
      if (Object.keys(entry).length === 0) delete d.cellMeta[date][staffId];
      return d;
    });
  };

  const addCode = (codeObj) => {
    const created = { ...codeObj, id: uid() };
    update((d) => { d.codes = [...d.codes, created]; return d; });
    return created.id;
  };

  /* A leave period added from the cell picker. Built exactly like the Staff
     tab's addPeriod, and saved together with any cleared duties in one
     update, so it is one save and one Undo. Returns a message when it can't
     be added, which keeps the picker open; null means done.

     Clearing a duty also clears its changed mark — the mark describes a duty
     that no longer exists. Notes are kept: a manager typed them. On-call is
     left alone; that is the department's choice to reassign. */
  const addLeave = (staffId, lv) => {
    if (!staffEditable(staffId)) {
      alert("This staff member is view-only on your current plan.\n\nUpgrade to edit their leave.");
      return "This staff member is view-only.";
    }
    const s = data.staff.find((x) => x.id === staffId);
    if (!s) return "This staff member no longer exists.";
    const dates = datesBetween(lv.start, lv.end);
    const clashWith = (person) => dates.map((dt) => leaveOn(person, dt)).find(Boolean);
    const describe = (p) => `${styleFor(p, data.leaveColors).label}: ${niceDate(p.start)} – ${niceDate(p.end)}`;
    const clash = clashWith(s);
    if (clash) return `Overlaps existing leave (${describe(clash)}). Change the dates, or edit that period in the Staff tab.`;
    const period = { type: lv.type, start: lv.start, end: lv.end, id: uid() };
    if (lv.type === "other" && lv.label.trim()) period.label = lv.label.trim();
    // The updater can run more than once (React StrictMode) and runs after this
    // function returns, so a late clash is reported once, outside it.
    let warned = false;
    update((d) => {
      const i = d.staff.findIndex((x) => x.id === staffId);
      const late = i < 0 ? null : clashWith(d.staff[i]);
      if (i < 0 || late) {
        if (!warned) {
          warned = true;
          setTimeout(() => alert(i < 0
            ? "The leave was not saved — this staff member no longer exists."
            : `The leave was not saved — it overlaps leave that was just added (${describe(late)}).`), 0);
        }
        return d;
      }
      d.staff[i] = { ...d.staff[i], leavePeriods: [...(d.staff[i].leavePeriods || []), period] };
      if (lv.clear) {
        dates.forEach((dt) => {
          if (!d.cells[dt] || !(staffId in d.cells[dt])) return;
          delete d.cells[dt][staffId];
          const meta = d.cellMeta?.[dt]?.[staffId];
          if (meta && meta.exchange) {
            delete meta.exchange;
            if (Object.keys(meta).length === 0) delete d.cellMeta[dt][staffId];
          }
        });
      }
      return d;
    });
    return null;
  };

  const toggleNonOfficial = (date) => {
    // A weekly day (every Friday, say) is made official just this once, or back.
    if (isWeeklyNonOff(data, date)) {
      update((d) => {
        const off = new Set(d.officialDates || []);
        if (off.has(date)) off.delete(date); else off.add(date);
        d.officialDates = [...off].sort();
        return d;
      });
      return;
    }
    update((d) => {
      d.nonOfficial = d.nonOfficial.includes(date)
        ? d.nonOfficial.filter((x) => x !== date)
        : [...d.nonOfficial, date].sort();
      return d;
    });
  };

  const range = `${niceDate(days[0])} – ${niceDate(days[days.length - 1])}`;
  const shownStaff = staffForDays(data, days);
  shownStaffIds.current = shownStaff.map((x) => x.id);
  /* "This month" and "this year" are taken from the middle of the dates on
     screen, so a week that starts on 30 November counts as December. */
  const anchorDate = days[Math.floor(days.length / 2)] || days[0];
  const totRange = totPeriod === "custom" ? (totCustom && totCustom.from && totCustom.to && totCustom.from <= totCustom.to ? totCustom : null)
    : (totPeriod === "view" || !anchorDate ? null : periodRange(totPeriod, anchorDate));
  const totDates = totRange ? datesIn(totRange.from, totRange.to) : days;
  // Exactly which dates the totals count, shown beside the switch and on the headers.
  const totText = days.length ? (totRange ? rangeText(totRange.from, totRange.to) : rangeText(days[0], days[days.length - 1])) : "";
  // What both totals boxes say (see the box above the rota and the table's top row).
  const totLabel = (
    <>
      <div style={{ fontSize: 11.5, color: T.inkSoft, lineHeight: 1.35, whiteSpace: "normal" }}>
        Totals · <strong style={{ color: T.ink, whiteSpace: "nowrap" }}>{totText}</strong>
      </div>
      <button type="button" data-totbox="" aria-expanded={!!totMenu} aria-haspopup="menu" onClick={(e) => toggleTotMenu(e.currentTarget)}
        style={{ fontFamily: "inherit", fontSize: 11.5, fontWeight: 700, color: T.lagoon, background: "none", border: "none", padding: "2px 4px", cursor: "pointer",
          display: "inline-flex", alignItems: "center", gap: 3 }}>
        See other totals <ChevronDown size={12} style={{ transform: totMenu ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
      </button>
    </>
  );
  /* The per-person totals, slim enough that a week and its totals fit a
     laptop. On a laptop they freeze to the right (see .rota-tot); on a
     phone they scroll with the days. [header, key, background, tooltip] */
  const totCols = [
    ["M", "morning", "#FEF7E8", "Morning duties"], ["A", "afternoon", "#F0F7EA", "Afternoon duties"],
    ...(data.eveningEnabled ? [["E", "evening", "#FBEEE9", "Evening duties"]] : []),
    // OD and RD are left off the screen to save room; they are still
    // counted, and still on Staff Records and every export.
    ["N", "night", "#EBF3FB", "Night duties"], ["OFF", "off", "#FFFFFF", "Off days"],
    ["NOD", "nonOfficialDuty", "#FBF1DC", "Non-official day duties (count for payment)"],
  ];
  const TOT_W = 38, NOD_W = 48;
  const totW = (h) => { const w = h === "NOD" ? NOD_W : TOT_W; return { width: w, minWidth: w, maxWidth: w }; };
  // Distance from the right edge for column k, so each frozen total sits
  // beside the next.
  const totRight = (k) => totCols.slice(k + 1).reduce((a, [h]) => a + (h === "NOD" ? NOD_W : TOT_W), 0);
  const FOOT_H = 22;
  /* The rota box is as tall as the space from its top edge (with the page
     scrolled to the top) to the bottom of the window, so every laptop shows
     as many staff as its screen can hold, and the dates, names and totals
     are all on screen at once. Phones keep the CSS height. */
  const rotaBoxRef = useRef(null);
  const [rotaBoxMax, setRotaBoxMax] = useState(null);
  // Width of the rota box's own scrollbar, so the totals box above lines up with the totals.
  const [rotaSb, setRotaSb] = useState(0);
  useEffect(() => {
    /* It fills from where the box starts on screen to the bottom of the
       window. Scrolling the page down moves the box up, so it grows into the
       space that frees, until it fills the window. */
    let tick = 0;
    const fit = () => {
      const el = rotaBoxRef.current;
      if (!el || window.innerWidth < 900) { setRotaBoxMax(null); return; }
      setRotaSb(Math.max(0, el.offsetWidth - el.clientWidth - 2));
      const top = Math.max(el.getBoundingClientRect().top, 12);
      setRotaBoxMax(Math.max(320, Math.round(window.innerHeight - top - 14)));
    };
    // At most about 15 times a second, so a big rota stays smooth while the page scrolls.
    const onScroll = () => { if (!tick) tick = setTimeout(() => { tick = 0; fit(); }, 60); };
    fit();
    const t = setTimeout(fit, 300); // after banners and fonts settle
    window.addEventListener("resize", fit);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { clearTimeout(t); clearTimeout(tick); window.removeEventListener("resize", fit); window.removeEventListener("scroll", onScroll); };
  }, [quickAdd, showOriginal, rotaView]);
  const cardStaff = nameCard ? data.staff.find((x) => x.id === nameCard.id) : null;
  const topPieces = (
    <>
      {(anyExchanges || showOriginal) && (
        <span className={"rota-soft" + (showOriginal ? " rota-soft-on" : "")}>
          <Btn kind="ghost" small onClick={() => setShowOriginal((v) => !v)} aria-label={showOriginal ? "Back to current rota" : "See original rota"}
            style={showOriginal ? { background: "#E7F0FA", color: "#2F6DB5", border: "1px solid #B9D3EE" } : { background: "#FFFFFF", border: "1px solid rgba(14,58,71,0.25)", color: "#0D4F61" }}>
            {showOriginal ? <RotateCcw size={14} /> : <Eye size={14} />}
            <span className="rota-btnlabel">{showOriginal ? "Back to current" : "See original rota"}</span>
          </Btn>
        </span>
      )}
      <span className="rota-goldchip" role="button" tabIndex={0} aria-expanded={goldOpen} aria-label="Gold days are non-official"
        onClick={() => setGoldOpen((v) => !v)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setGoldOpen((v) => !v); } }}
        title={`Gold headers are non-official days${weeklyNonOffOf(data).length ? ` (every ${weeklyWords(weeklyNonOffOf(data))}, plus any date you tap to toggle)` : " (tap a day header to toggle)"}. Duty on those days counts for payment.`}
        style={{ alignItems: "center", justifyContent: "center", gap: 6, padding: "5px 10px", borderRadius: 999, fontSize: 12, fontWeight: 600,
          background: "#FFF0CF", border: "1px solid #E6C27A", color: "#7A4F00", cursor: "pointer" }}>
        <Coins size={13} /> <span className="rota-chiplabel">Gold = non-official</span>
      </span>
    </>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="rota-toolbar" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div className="rota-toolbar-left" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div className="rota-viewswitch" style={{ display: "inline-flex", border: `1px solid ${T.line}`, borderRadius: 8, overflow: "hidden" }}>
            {["weekly", "monthly"].map((v) => (
              <button key={v} onClick={() => {
                if (v === rotaView) return;
                if (v === "weekly") setWeekStart(startOfWeek(dstr(new Date()), data.weekStartsOn ?? 0));
                setRotaView(v);
              }} className={"dr-viewtoggle" + (rotaView === v ? " is-on" : "")} style={{
                fontFamily: "inherit", padding: "6px 13px", fontSize: 12.5, fontWeight: 700,
                border: "none", cursor: "pointer",
                background: rotaView === v ? T.lagoon : "#fff",
                color: rotaView === v ? "#fff" : T.inkSoft,
              }}>{v === "weekly" ? "Weekly" : "Monthly"}</button>
            ))}
          </div>
          {rotaView === "weekly" ? (
            <>
              <span className="rota-rangenav" style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                <Btn kind="ghost" small onClick={() => setWeekStart(addDays(weekStart, -7))} aria-label="Previous week"><ChevronLeft size={15} /></Btn>
                <div className="dr-range" style={{ fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontWeight: 700, fontSize: 15 }}>{range}</div>
                <Btn kind="ghost" small onClick={() => setWeekStart(addDays(weekStart, 7))} aria-label="Next week"><ChevronRight size={15} /></Btn>
              </span>
              <span className="rota-todaybtn"><Btn kind="ghost" small onClick={() => setWeekStart(startOfWeek(dstr(new Date()), data.weekStartsOn ?? 0))}>Today</Btn></span>
            </>
          ) : (
            <>
              <span className="rota-rangenav" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Btn kind="ghost" small onClick={() => shiftRange(-1)} aria-label="Earlier"><ChevronLeft size={15} /></Btn>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                  <input type="date" style={dateInput} value={monthRange.start}
                    onChange={(e) => setRange(e.target.value, monthRange.end)} />
                  <span style={{ color: T.inkSoft }}>–</span>
                  <input type="date" style={dateInput} value={monthRange.end}
                    onChange={(e) => setRange(monthRange.start, e.target.value)} />
                </span>
                <Btn kind="ghost" small onClick={() => shiftRange(1)} aria-label="Later"><ChevronRight size={15} /></Btn>
              </span>
              <span className="rota-todaybtn"><Btn kind="ghost" small onClick={thisMonth}>This month</Btn></span>
            </>
          )}
        </div>
        <div className="rota-toolbar-right" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {/* Kept visible while the toggle is ON even if this range has no
              exchanges — otherwise navigating to a clean week would hide the
              only way back out of view-only mode. */}
          {!headSlot && topPieces}
          {canAddStaff && (
            <span className={"rota-soft" + (clearForm ? " rota-soft-on" : "")}><Btn kind="ghost" small aria-label="Clear duties"
              onClick={() => setClearForm(clearForm ? null : { from: days[0], to: days[days.length - 1], who: "all", notes: false })}
              style={{ background: "#FFFFFF", border: "1px solid rgba(14,58,71,0.25)", color: "#0D4F61", boxShadow: "0 2px 8px rgba(14,58,71,0.08)" }}>
              <Eraser size={14} /> <span className="rota-btnlabel">Clear</span>
            </Btn></span>
          )}
          {canAddStaff && (
            <span className={"rota-soft" + (actionsAt ? " rota-soft-on" : "")}><Btn kind="ghost" small aria-label="Actions"
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setActionsAt(actionsAt ? null : { bottom: r.bottom, right: r.right }); setClearForm(null); }}
              style={{ background: "#FFFFFF", border: "1px solid rgba(14,58,71,0.25)", color: "#0D4F61", boxShadow: "0 2px 8px rgba(14,58,71,0.08)" }}>
              <Zap size={14} /> <span className="rota-btnlabel">Actions</span>
            </Btn></span>
          )}
          {canAddStaff && shownStaff.length > 1 && (
            <span className={"rota-soft" + (arranging ? " rota-soft-on" : "")}><Btn kind="ghost" small aria-label={arranging ? "Done arranging" : "Arrange rows"} onClick={() => { setArranging((v) => !v); setNameCard(null); }}
              style={arranging
                ? { background: "#0D4F61", color: "#fff", border: "1px solid #0D4F61" }
                : { background: "#FFFFFF", border: "1px solid rgba(14,58,71,0.25)", color: "#0D4F61" }}>
              <ArrowDownAZ size={14} /> <span className="rota-btnlabel">{arranging ? "Done" : "Arrange"}</span>
            </Btn></span>
          )}
          {canAddStaff && (
            <Btn small onClick={() => setQuickAdd(quickAdd ? null : { name: "", designation: "" })}
              style={{ background: "linear-gradient(90deg, #0D4F61, #1F7F9F)", boxShadow: "0 4px 12px rgba(13,79,97,0.22)" }}><Plus size={14} /> Add staff</Btn>
          )}
          {canAddStaff && (
            <span className="rota-soft"><Btn kind="ghost" small onClick={() => setImportOpen(true)} aria-label="Import a roster"
              style={{ background: "#FFFFFF", border: "1px solid rgba(14,58,71,0.25)", color: "#0D4F61", boxShadow: "0 2px 8px rgba(14,58,71,0.08)" }}><Upload size={14} /> <span className="rota-btnlabel">Import</span></Btn></span>
          )}
          <span className="rota-soft"><Btn kind="ghost" small onClick={onExport} aria-label="Export: PDF, image or Excel" title="Export as PDF, image or Excel"
            style={{ background: "#FFFFFF", border: "1px solid rgba(14,58,71,0.25)", color: "#0D4F61", boxShadow: "0 2px 8px rgba(14,58,71,0.08)" }}><Download size={14} /> <span className="rota-btnlabel">Export</span></Btn></span>
        </div>
      </div>

      {clearForm && canAddStaff && (() => {
        const t = clearTargets(clearForm);
        const bad = !clearForm.from || !clearForm.to || clearForm.from > clearForm.to;
        return (
          <Card className="dr-anim-in" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ fontWeight: 800, fontSize: 14, color: T.ink }}>Clear duties</div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap" }}>
              <Field label="From"><input type="date" style={{ ...inputStyle, minWidth: 150 }} value={clearForm.from}
                onChange={(e) => setClearForm({ ...clearForm, from: e.target.value })} /></Field>
              <Field label="To"><input type="date" style={{ ...inputStyle, minWidth: 150 }} value={clearForm.to}
                onChange={(e) => setClearForm({ ...clearForm, to: e.target.value })} /></Field>
              <Field label="For"><select style={{ ...inputStyle, minWidth: 190 }} value={clearForm.who}
                onChange={(e) => setClearForm({ ...clearForm, who: e.target.value })}>
                <option value="all">Everyone</option>
                {data.staff.filter((s) => !isFormer(s) && staffEditable(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select></Field>
            </div>
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: T.ink, cursor: "pointer" }}>
              <input type="checkbox" checked={!!clearForm.notes} onChange={(e) => setClearForm({ ...clearForm, notes: e.target.checked })} />
              Also remove notes on those days
            </label>
            <div style={{ fontSize: 12.5, color: T.inkSoft }}>
              {bad ? "Choose a From date on or before the To date."
                : `${t.cells} dut${t.cells === 1 ? "y" : "ies"}${clearForm.notes && t.notes ? ` and ${t.notes} note${t.notes === 1 ? "" : "s"}` : ""} will be cleared. Leave periods are kept.`}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <Btn kind="danger" small onClick={doClear} disabled={bad || (!t.cells && !(clearForm.notes && t.notes))}><Eraser size={14} /> Clear</Btn>
              <Btn kind="ghost" small onClick={() => setClearForm(null)}>Cancel</Btn>
            </div>
          </Card>
        );
      })()}

      {actionsAt && canAddStaff && (
        <RotaActions data={data} days={days} staffEditable={staffEditable} anchor={actionsAt}
          onApply={(fn) => update(fn)} onClose={() => setActionsAt(null)} />
      )}

      {importOpen && canAddStaff && (
        <RosterImportDialog data={data} update={update} staffLimit={staffLimit}
          onClose={() => setImportOpen(false)}
          onDone={({ from, to }) => {
            // Show what was just imported: the monthly view over the file's dates.
            if (from && to) { setRotaView("monthly"); setRange(from, to); }
          }} />
      )}

      {quickAdd && (
        <Card className="dr-anim-in" style={{ padding: 14, display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap" }}>
          {atStaffLimit ? (
            <div style={{ fontSize: 13, color: "#7A6320", flex: 1 }}>
              Your plan includes {staffLimit} staff, and that limit is reached. Upgrade on the plan page to add more.
            </div>
          ) : (
            <>
              <Field label="Name"><input autoFocus style={{ ...inputStyle, minWidth: 200 }} value={quickAdd.name} placeholder="e.g. Aminath Ali"
                onChange={(e) => setQuickAdd({ ...quickAdd, name: e.target.value })}
                onKeyDown={(e) => { if (e.key === "Enter") saveQuickAdd(true); if (e.key === "Escape") setQuickAdd(null); }} /></Field>
              <Field label="Designation (optional)"><input style={{ ...inputStyle, minWidth: 160 }} value={quickAdd.designation} placeholder="e.g. Staff nurse"
                onChange={(e) => setQuickAdd({ ...quickAdd, designation: e.target.value })}
                onKeyDown={(e) => { if (e.key === "Enter") saveQuickAdd(true); if (e.key === "Escape") setQuickAdd(null); }} /></Field>
              <Btn small onClick={() => saveQuickAdd(false)} disabled={!quickAdd.name.trim()}><Plus size={14} /> Add</Btn>
              <Btn kind="ghost" small onClick={() => saveQuickAdd(true)} disabled={!quickAdd.name.trim()}>Add and next</Btn>
            </>
          )}
          <Btn kind="ghost" small onClick={() => setQuickAdd(null)}>Close</Btn>
          {onOpenStaffTab && (
            <button type="button" onClick={onOpenStaffTab} style={{ fontFamily: "inherit", fontSize: 12.5, fontWeight: 600, color: T.lagoon, background: "none", border: "none", cursor: "pointer", padding: "8px 4px" }}>
              More details in Staff →
            </button>
          )}
        </Card>
      )}

      {showOriginal && (
        <div style={{
          background: "#E7F0FA", border: "1px solid #B9D3EE", borderRadius: 10,
          padding: "10px 14px", fontSize: 13, color: "#2F6DB5",
          display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap",
        }}>
          <Eye size={15} />
          <span style={{ flex: 1 }}>
            Showing the <strong>original rota</strong> — duties as they were before any exchange.
            Changed cells are outlined, and the totals and coverage rows count the original duties too.
            Editing is paused while this view is on.
          </span>
        </div>
      )}

      {/* The text is wrapped in one span so it stays a single sentence. Without
          it, each text node becomes its own flex column and gets squeezed into
          a narrow, unreadable stack on a phone. */}
      <div className={"rota-goldnote" + (goldOpen ? " rota-goldnote-open" : "")} style={{ fontSize: 12.5, color: T.inkSoft, display: "flex", alignItems: "flex-start", gap: 6, lineHeight: 1.5 }}>
        <Coins size={13} color={T.sand} style={{ flexShrink: 0, marginTop: 2 }} />
        <span style={{ minWidth: 0 }}>
          Gold headers are <strong>non-official days</strong>{weeklyNonOffOf(data).length ? ` (every ${weeklyWords(weeklyNonOffOf(data))}, plus any date you tap to toggle)` : " (tap a day header to toggle)"}. Duty on those days counts for payment.
        </span>
      </div>

      {/* A box sitting on top of the totals columns, joined to them, saying
          exactly which dates they count. On a laptop the totals are frozen to
          the right, so the box sits above the rota box; anywhere else it is
          the top row of the table itself, so it scrolls with the totals. */}
      <div className="rota-totwrap" style={{ display: "flex", justifyContent: "flex-end", marginBottom: -15, paddingRight: rotaSb }}>
        <div className="rota-totbox" style={{ position: "relative", width: totCols.reduce((a, [h]) => a + (h === "NOD" ? NOD_W : TOT_W), 0) + 2, minWidth: 200,
          boxSizing: "border-box", background: "#FFFFFF", border: `1px solid ${T.line}`, borderBottom: "none", borderRadius: "12px 12px 0 0",
          padding: "7px 10px 9px", textAlign: "center", zIndex: 5 }}>
          {totLabel}
        </div>
      </div>
      {totMenu && createPortal(
        <div ref={totMenuRef} role="menu" style={{ position: "fixed", top: totMenu.top, right: totMenu.right, width: 240, boxSizing: "border-box", zIndex: 90, textAlign: "left",
          /* Solid, no blur: a blur here would trap the calendar's phone sheet inside this menu. */
          background: "#FFFFFF", border: `1px solid ${T.line}`, borderRadius: 14, boxShadow: "0 10px 28px rgba(14,58,71,0.2)", padding: 6 }}>
          {[["view", rotaView === "monthly" ? "Selected dates" : "This week", days.length ? rangeText(days[0], days[days.length - 1]) : ""],
            ["month", "This month", anchorDate ? rangeText(periodRange("month", anchorDate).from, periodRange("month", anchorDate).to) : ""],
            ["year", "This year", anchorDate ? rangeText(periodRange("year", anchorDate).from, periodRange("year", anchorDate).to) : ""],
          ].map(([k, label, sub]) => (
            <button key={k} type="button" role="menuitemradio" aria-checked={totPeriod === k}
              onClick={() => { setTotPeriod(k); setTotMenu(null); }}
              style={{ width: "100%", fontFamily: "inherit", textAlign: "left", border: "none", borderRadius: 9, padding: "7px 9px", cursor: "pointer",
                background: totPeriod === k ? "#E3F1F5" : "transparent", color: T.ink, display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ width: 14, flex: "none", color: T.lagoon }}>{totPeriod === k ? <Check size={13} /> : null}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 12.5, fontWeight: 700 }}>{label}</span>
                <span style={{ display: "block", fontSize: 11, color: T.inkSoft }}>{sub}</span>
              </span>
            </button>
          ))}
          <div style={{ borderTop: `1px solid ${T.line}`, margin: "5px 4px 6px" }} />
          <div style={{ padding: "0 4px 2px" }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: T.inkSoft, margin: "0 2px 4px", display: "flex", alignItems: "center", gap: 5 }}>
              {totPeriod === "custom" && <Check size={12} color={T.lagoon} />} Choose dates
            </div>
            <DateRangePicker
              range={totCustom || (days.length ? { from: days[0], to: days[days.length - 1] } : { from: "", to: "" })}
              setRange={(r) => { setTotCustom(r); setTotPeriod("custom"); setTotMenu(null); }}
              isNonOff={(d) => isNonOff(data, d)} weekStartsOn={data.weekStartsOn || 0} align="right" />
          </div>
        </div>,
        document.body
      )}

      <Card ref={rotaBoxRef} className="dr-rota-scroll" style={{ padding: 0, overflow: "auto", ...(rotaBoxMax ? { maxHeight: rotaBoxMax } : null) }}>
        <table className="dr-rota-grid" style={{ borderCollapse: "separate", borderSpacing: 0, width: "100%", "--edr-namew": `${nameW.laptop}px`, "--edr-namew-phone": `${nameW.phone}px` }}>
          <thead>
            {/* Phones and tablets: the totals box as the table's top row, right
                above M, A, N, OFF, so it scrolls with them. Hidden on a laptop. */}
            <tr className="rota-totrow">
              <th colSpan={2 + days.length} aria-hidden="true" style={{ border: "none", background: "transparent", padding: 0 }} />
              <th colSpan={totCols.length} style={{ padding: "6px 4px 4px", background: "#FFFFFF", borderBottom: `1px solid ${T.line}`, borderLeft: `1px solid ${T.line}`, textAlign: "center", whiteSpace: "normal" }}>
                {totLabel}
              </th>
            </tr>
            <tr>
              <th className="rota-num rota-corner" style={th}>#</th>
              <th className="rota-name rota-corner" style={th}>
                NAME
                <span className="rota-resize" role="separator" aria-orientation="vertical" tabIndex={0}
                  aria-label="Name column width: drag, or use the arrow keys. Double-click for the standard width."
                  title="Drag to change the width · double-click to reset"
                  onPointerDown={startNameResize} onDoubleClick={resetNameWidth} onKeyDown={nudgeNameWidth} />
              </th>
              {days.map((date) => {
                const d = parseD(date);
                const nonOff = isNonOff(data, date);
                const weeklyDay = isWeeklyNonOff(data, date);
                const dayName = nonOffName(data, date);
                return (
                  <th key={date} style={{ ...th, textAlign: "center", cursor: "pointer", background: nonOff ? "#FBF1DC" : "#fff" }}
                    title={(dayName ? dayName + " · " : "") + (weeklyDay
                      ? (nonOff ? `Every ${DAY_FULL[d.getDay()]} is non-official. Tap to make just this one official.` : `Made official this time. Tap to make it non-official again, like every ${DAY_FULL[d.getDay()]}.`)
                      : "Tap to toggle non-official day")}
                    onClick={() => toggleNonOfficial(date)}>
                    <div style={{ fontWeight: 700, color: nonOff ? "#A5731B" : T.inkSoft }}>{DAY_NAMES[d.getDay()]}</div>
                    <div style={{ fontSize: 10.5, fontWeight: 500 }}>{d.getDate()} {d.toLocaleString("en", { month: "short" })}</div>
                    {nonOff && <div className="rota-nonoff-word" style={{ fontSize: 9.5, fontWeight: 800, color: "#A5731B" }}>NON-OFFICIAL</div>}
                    {dayName && <div className="rota-dayname" style={{ fontSize: 9.5, fontWeight: 700, color: "#7A4F00", maxWidth: 96, whiteSpace: "normal", wordBreak: "break-word", margin: "1px auto 0", lineHeight: 1.15, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{dayName}</div>}
                  </th>
                );
              })}
              {totCols.map(([h, , bg, tip], k) => (
                <th key={h} title={`${tip} · ${totText}`} className={"rota-tot" + (k === 0 ? " rota-tot-first" : "")}
                  style={{ ...th, ...totW(h), textAlign: "center", padding: "9px 2px", background: bg, "--tot-right": totRight(k) + "px", ...(h === "NOD" ? { color: "#A5731B" } : null) }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shownStaff.map((s, i) => {
              const segs = showOriginal ? weekSegments(s, days) : joinLeaveRuns(data, s.id, weekSegments(s, days), openRuns);
              const t = weekTotalsFor(viewRota, s, totDates);
              return (
                <tr key={s.id}>
                  <td className="rota-num" style={{ ...td, fontWeight: 700, fontSize: 12, color: T.inkSoft }}>{i + 1}</td>
                  <td className="rota-name" style={{ ...td, fontWeight: 600 }}>
                    {arranging && (
                      <span style={{ display: "inline-flex", gap: 2, marginRight: 6, verticalAlign: "middle" }}>
                        <button type="button" className="rota-arrow" aria-label={`Move ${s.name} up`} disabled={i === 0}
                          onClick={() => moveRow(s.id, -1)}><ChevronUp size={13} /></button>
                        <button type="button" className="rota-arrow" aria-label={`Move ${s.name} down`} disabled={i === shownStaff.length - 1}
                          onClick={() => moveRow(s.id, 1)}><ChevronDown size={13} /></button>
                      </span>
                    )}
                    <button type="button" className="rota-namebtn" aria-haspopup="dialog"
                      aria-expanded={nameCard?.id === s.id} title={s.designation ? `${s.name} — ${s.designation}` : s.name}
                      onMouseEnter={(e) => showNameCard(s.id, e.currentTarget)} onMouseLeave={hideNameCard}
                      onFocus={(e) => showNameCard(s.id, e.currentTarget)} onBlur={hideNameCard}
                      onClick={(e) => { if (nameCard?.id === s.id) setNameCard(null); else showNameCard(s.id, e.currentTarget); }}
                      style={{ font: "inherit", fontWeight: 600, color: "inherit", background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "left" }}>
                      {s.name}
                    </button>
                  </td>
                  {segs.map((seg, i2) => {
                    if (seg.kind === "notEmployed") {
                      return (
                        <td key={`ne${i2}`} colSpan={seg.span} style={{ ...td, textAlign: "center", background: "#F2F4F5", color: "#9AA5AB", fontSize: 11.5, fontStyle: "italic" }}>
                          {seg.span >= 2 ? (seg.before ? "Not yet joined" : "Left") : "—"}
                        </td>
                      );
                    }
                    if (seg.kind === "codeRun") {
                      return (
                        /* maxWidth 0: a band never widens the day columns; its text is cut short instead. */
                        <td key={`r${i2}`} colSpan={seg.span} style={{ ...td, padding: 3, textAlign: "center", maxWidth: 0 }}>
                          <button type="button" className="dr-cell"
                            title={`${seg.code.label || seg.code.code}, ${niceDate(seg.start)} – ${niceDate(seg.end)}. Tap to edit these days one by one.`}
                            onClick={() => setOpenRuns((prev) => new Set(prev).add(seg.key))}
                            style={{ width: "100%", fontFamily: "inherit", fontSize: 12.5, fontWeight: 700, padding: "7px 6px", borderRadius: 7, cursor: "pointer",
                              border: "1px solid rgba(0,0,0,0.06)", background: seg.code.color, color: textOn(seg.code.color), letterSpacing: 0.5,
                              whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {seg.code.code}
                            {/* Dates only on a band of 5+ days, the same rule as long leave. */}
                            {seg.span >= 5 && <span style={{ fontWeight: 500, letterSpacing: 0, fontSize: 11.5 }}> ({niceDate(seg.start)} – {niceDate(seg.end)})</span>}
                          </button>
                        </td>
                      );
                    }
                    if (seg.kind === "leave") {
                      const st = styleFor(seg.period, data.leaveColors);
                      return (
                        <td key={`l${i2}`} colSpan={seg.span} style={{ ...td, textAlign: "center", background: st.bg, color: st.fg, fontWeight: 700, letterSpacing: seg.span > 1 ? 1 : 0 }}>
                          {seg.span >= 3 ? st.label : st.abbrev}
                          {seg.span >= 5 && (
                            <span style={{ fontWeight: 500, letterSpacing: 0, marginLeft: 8, fontSize: 11.5 }}>
                              ({niceDate(seg.period.start)} – {niceDate(seg.period.end)})
                            </span>
                          )}
                        </td>
                      );
                    }
                    const date = seg.date;
                    const meta = cellMetaOf(data, date, s.id);
                    const ex = meta?.exchange || null;
                    // In "see original" mode a changed cell shows what it was
                    // before the exchange; unchanged cells look the same.
                    const liveCodeId = firstCodeId(data, date, s.id);
                    const codeId = showOriginal && ex ? (ex.originalCode || "") : liveCodeId;
                    /* The post belongs to the duty, so it is only shown when the
                       department has posts switched on. Turning the switch off
                       hides them without deleting anything.

                       In "see original" mode it follows the duty: showing the
                       original duty beside today's post would describe a shift
                       that never existed. */
                    const cellPostId = !data.postsEnabled ? ""
                      : (showOriginal && ex) ? (ex.originalPost || "")
                      : (cellEntries(data, date, s.id)[0]?.post || "");
                    const cellPostName = cellPostId
                      ? ((data.posts || []).find((x) => x.id === cellPostId)?.name || "")
                      : "";
                    /* The second duty of a split day. Like posts, it is only shown
                       when the department has split duties switched on, and it
                       follows "see original" so the two never disagree. */
                    /* In "see original" mode the second duty comes from what was
                       recorded, so the whole original day is shown rather than
                       half of it. */
                    const secondEntry = !data.splitEnabled ? null
                      : (showOriginal && ex)
                        ? ((ex.originalEntries || [])[1] || null)
                        : (cellEntries(data, date, s.id)[1] || null);
                    const secondId = secondEntry?.code || "";
                    const secondPostId = data.postsEnabled ? (secondEntry?.post || "") : "";
                    const secondPostName = secondPostId
                      ? ((data.posts || []).find((x) => x.id === secondPostId)?.name || "")
                      : "";
                    const code = codeById(codeId);
                    const bg = code ? code.color : isNonOff(data, date) ? "#FDF8EE" : "#fff";
                    if (showOriginal) {
                      // Read-only rendering: no picker, so the past can't be edited.
                      return (
                        <td key={date} style={{ ...td, padding: 3, textAlign: "center" }}>
                          <div className="dr-cell" title={ex ? `Original duty (${EXCHANGE_BY[ex.requestedBy].label})` : ""} style={{
                            fontSize: 12.5, fontWeight: 700, minWidth: 74, padding: "7px 4px", borderRadius: 7,
                            border: ex ? "1px dashed #2F6DB5" : `1px solid ${code ? "transparent" : T.line}`,
                            background: bg, color: code ? textOn(code.color) : T.inkSoft,
                            opacity: ex ? 1 : 0.55,
                          }}>
                            {code ? code.code : "\u2014"}
                            {/* Inline styles only — the image export drops classes. */}
                            {cellPostName && (
                              <div className="dr-postline" style={{
                                fontSize: 9.5, fontWeight: 600, lineHeight: 1.2, marginTop: 1,
                                opacity: 0.9, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                              }}>{cellPostName}</div>
                            )}
                            {secondId && (
                              <div style={{ marginTop: 3, paddingTop: 3, borderTop: "1px solid rgba(0,0,0,0.14)" }}>
                                <div className="dr-duty2" style={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.15 }}>
                                  {codeById(secondId)?.code || ""}
                                </div>
                                {secondPostName && (
                                  <div className="dr-postline" style={{
                                    fontSize: 9.5, fontWeight: 600, lineHeight: 1.2, marginTop: 1,
                                    opacity: 0.9, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                                  }}>{secondPostName}</div>
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                      );
                    }
                    return (
                      <td key={date} style={{ ...td, padding: 3, textAlign: "center" }}>
                        <CodePicker
                          value={codeId}
                          codes={data.codes}
                          eveningEnabled={data.eveningEnabled}
                          onPick={(id) => setCell(date, s.id, id)}
                          posts={data.posts || []}
                          postsEnabled={!!data.postsEnabled}
                          postId={cellPostId}
                          postName={cellPostName}
                          onPickPost={(pid) => setCellPost(date, s.id, pid, 0)}
                          splitEnabled={!!data.splitEnabled}
                          showTime={!!data.showCodeTimes}
                          secondValue={secondId}
                          secondPostId={secondPostId}
                          secondPostName={secondPostName}
                          onPickSecond={(id) => setCellSecond(date, s.id, id)}
                          onPickSecondPost={(pid) => setCellPost(date, s.id, pid, 1)}
                          cellBg={bg}
                          cellFg={code ? textOn(code.color) : T.inkSoft}
                          hasCode={!!code}
                          note={meta?.note || ""}
                          onNote={(txt) => setCellNote(date, s.id, txt)}
                          breakTime={meta?.breakTime || null}
                          onBreak={(bt) => setCellBreak(date, s.id, bt)}
                          onCopy={() => copyCell(date, s.id)}
                          onPaste={clip ? () => pasteCell(date, s.id) : null}
                          clipLabel={clip ? clip.label : ""}
                          onAddCode={addCode}
                          exchange={ex}
                          onExchange={(who) => setExchange(date, s.id, who)}
                          date={date}
                          countDutiesIn={(from, to) => datesBetween(from, to).filter((dt) => cellEntries(data, dt, s.id).length > 0).length}
                          getCounts={() => {
                            const r = periodRange("month", date); // the month of the cell being edited
                            return { name: s.name, label: rangeText(r.from, r.to), byCode: codeCountsFor(data, s, datesIn(r.from, r.to)) };
                          }}
                          onAddLeave={(lv) => addLeave(s.id, lv)}
                        />
                      </td>
                    );
                  })}
                  {totCols.map(([h, key, bg], k) => (
                    <td key={h} className={"rota-tot" + (k === 0 ? " rota-tot-first" : "")}
                      style={{ ...td, ...totW(h), textAlign: "center", padding: "8px 2px", fontWeight: h === "NOD" ? 800 : 700, background: bg, "--tot-right": totRight(k) + "px", ...(h === "NOD" ? { color: "#A5731B" } : null) }}>{t[key]}</td>
                  ))}
                </tr>
              );
            })}
            <tr>
              <td className="rota-num" style={{ ...td, fontWeight: 700, fontSize: 12, color: T.inkSoft }} />
              <td className="rota-name" style={{ ...td, fontWeight: 700, color: "#A5731B" }}>On-call</td>
              {days.map((date) => {
                const picked = data.onCall?.[date] || "";
                const pickedStaff = picked ? data.staff.find((x) => x.id === picked) : null;
                // Who was actually employed on this specific date, same as staffForDays.
                const onCallStaff = data.staff.filter((s) => isEmployedOn(s, date));
                if (showOriginal) {
                  return (
                    <td key={date} style={{ ...td, padding: 3, textAlign: "center" }}>
                      <div className="dr-cell" style={{
                        fontSize: 12, fontWeight: 700, minWidth: 74, padding: "7px 4px", borderRadius: 7,
                        border: `1px solid ${T.line}`, background: "#FDF8EE",
                        color: pickedStaff ? T.ink : T.inkSoft, opacity: pickedStaff ? 1 : 0.55,
                      }}>{pickedStaff ? uniqueLabel(pickedStaff, onCallStaff) : "—"}</div>
                    </td>
                  );
                }
                return (
                  <td key={date} style={{ ...td, padding: 3, textAlign: "center" }}>
                    <select
                      value={picked}
                      onChange={(e) => setOnCall(date, e.target.value)}
                      title="On-call for this day"
                      className="dr-cell"
                      style={{
                        fontFamily: "inherit", fontSize: 12, fontWeight: 700, width: "100%", minWidth: 74,
                        padding: "6px 4px", borderRadius: 7, border: `1px solid ${T.line}`,
                        background: "#FDF8EE", color: pickedStaff ? T.ink : T.inkSoft, cursor: "pointer",
                      }}
                    >
                      <option value="">—</option>
                      {onCallStaff.map((s) => (
                        <option key={s.id} value={s.id}>{uniqueLabel(s, onCallStaff)}</option>
                      ))}
                    </select>
                  </td>
                );
              })}
              <td colSpan={totCols.length} className="rota-tot rota-tot-first" style={{ ...td, background: "#fff", "--tot-right": "0px" }} />
            </tr>
          </tbody>
          <tfoot>
            {[["MORNING", "morning", "#F4B860"], ["AFTERNOON", "afternoon", "#8FBF6B"],
              ...(data.eveningEnabled ? [["EVENING", "evening", "#E58E77"]] : []), ["NIGHT", "night", "#6FA8DC"],
              ...(data.codes.some((c) => c.counts === "other") ? [["OTHER DUTY", "other", "#8E7CC3"]] : [])].map(([label, cat, color], fi, all) => {
              /* Frozen to the bottom of the rota box, stacked: the last row
                 sits at 0, each one above it one row higher. Opaque
                 backgrounds, so the rows scrolling underneath never show
                 through. */
              const foot = { position: "sticky", bottom: (all.length - 1 - fi) * FOOT_H, height: FOOT_H, boxSizing: "border-box", padding: "0 6px" };
              return (
                <tr key={cat}>
                  <td colSpan={2} className="rota-foot-label" style={{ ...td, ...foot, zIndex: 4, background: color, color: textOn(color), fontWeight: 800, fontSize: 12 }}>{label}</td>
                  {days.map((date) => (
                    <td key={date} style={{ ...td, ...foot, zIndex: 3, textAlign: "center", fontWeight: 700, background: `linear-gradient(${color}33, ${color}33), #fff` }}>{dayCountFor(viewRota, date, cat)}</td>
                  ))}
                  <td colSpan={totCols.length} className="rota-tot rota-tot-first" style={{ ...td, ...foot, zIndex: 4, background: "#fff", "--tot-right": "0px" }} />
                </tr>
              );
            })}
          </tfoot>
        </table>
      </Card>
      {headSlot && createPortal(topPieces, headSlot)}
      {cardStaff && (
        <div role="dialog" aria-label={`${cardStaff.name} details`}
          onMouseEnter={() => clearTimeout(nameCardTimer.current)} onMouseLeave={hideNameCard}
          onFocusCapture={() => clearTimeout(nameCardTimer.current)}
          style={{
            position: "fixed", zIndex: 80, left: Math.min(nameCard.x, window.innerWidth - 270), top: Math.max(8, Math.min(nameCard.y, window.innerHeight - 380 - 22 * (data.staffColumns || []).length)),
            width: 250, boxSizing: "border-box", padding: "12px 14px", borderRadius: 16, color: T.ink,
            background: "rgba(255,255,255,0.86)", WebkitBackdropFilter: "blur(20px) saturate(180%)", backdropFilter: "blur(20px) saturate(180%)",
            border: "1px solid rgba(255,255,255,0.9)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.85), 0 12px 30px rgba(14,58,71,0.2)",
          }}>
          <div style={{ fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontWeight: 800, fontSize: 15, marginBottom: 2 }}>{cardStaff.name}</div>
          {cardStaff.designation && <div style={{ fontSize: 12.5, color: T.inkSoft, marginBottom: 8 }}>{cardStaff.designation}</div>}
          <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 10px", fontSize: 12.5 }}>
            {[["Employee ID", cardStaff.recc], ["Contact", cardStaff.contact], ["Email", cardStaff.email], ["Licence", cardStaff.licence ? niceDate(cardStaff.licence) : ""],
              ["Joined", cardStaff.startDate ? niceDate(cardStaff.startDate) : ""], ["Last day", cardStaff.endDate ? niceDate(cardStaff.endDate) : ""],
              // The department's own columns (Staff tab → Add column).
              ...(data.staffColumns || []).map((c) => [c.name, ((cardStaff.extra || {})[c.id] || "").trim()]),
            ].filter(([, v]) => v).map(([k, v], i) => (
              <React.Fragment key={`${i}-${k}`}>
                <span style={{ color: T.inkSoft }}>{k}</span>
                <span style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{v}</span>
              </React.Fragment>
            ))}
          </div>
          {!cardStaff.designation && !cardStaff.recc && !cardStaff.contact && !cardStaff.email && !cardStaff.licence
            && !(data.staffColumns || []).some((c) => ((cardStaff.extra || {})[c.id] || "").trim()) && (
            <div style={{ fontSize: 12, color: T.inkSoft }}>No other details yet. Add them in the Staff tab.</div>
          )}
          {anchorDate && (() => {
            /* The same numbers as Staff Records, for this person only. */
            const r = periodRange(cardPeriod, anchorDate);
            const rec = recordsFor(data, r.from, r.to).find((x) => x.staff.id === cardStaff.id);
            const tiles = [
              ["M", "Morning", rec?.morning || 0, "#FEF7E8"], ["A", "Afternoon", rec?.afternoon || 0, "#F0F7EA"],
              ...(data.eveningEnabled ? [["E", "Evening", rec?.evening || 0, "#FBEEE9"]] : []),
              ["N", "Night", rec?.night || 0, "#EBF3FB"], ["OFF", "Off days", rec?.off || 0, "#F3F5F6"],
            ];
            const leaveDays = rec ? rec.annualDays + rec.maternityDays + rec.sl + rec.frl + rec.ml + rec.otherLeave : 0;
            return (
              <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${T.line}` }}>
                <div role="group" aria-label="Which dates these numbers count" style={{ display: "flex", gap: 3, background: "#F3F5F6", borderRadius: 999, padding: 2, marginBottom: 6 }}>
                  {[["month", "Month"], ["last3", "3 months"], ["year", "Year"]].map(([k, label]) => (
                    <button key={k} type="button" aria-pressed={cardPeriod === k}
                      /* preventDefault keeps focus on the name, so the card doesn't close */
                      onMouseDown={(e) => e.preventDefault()} onClick={() => setCardPeriod(k)}
                      style={{ flex: 1, fontFamily: "inherit", fontSize: 11.5, fontWeight: 700, border: "none", borderRadius: 999, padding: "4px 6px", cursor: "pointer",
                        background: cardPeriod === k ? T.lagoon : "transparent", color: cardPeriod === k ? "#fff" : T.inkSoft }}>{label}</button>
                  ))}
                </div>
                <div style={{ fontSize: 11.5, color: T.inkSoft, marginBottom: 6 }}>{rangeText(r.from, r.to)}</div>
                <div style={{ display: "grid", gridTemplateColumns: `repeat(${tiles.length}, 1fr)`, gap: 4 }}>
                  {tiles.map(([h, tip, n, bg]) => (
                    <div key={h} title={tip} style={{ background: bg, borderRadius: 8, padding: "5px 2px", textAlign: "center" }}>
                      <div style={{ fontSize: 10, fontWeight: 700, color: T.inkSoft }}>{h}</div>
                      <div style={{ fontSize: 15, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{n}</div>
                    </div>
                  ))}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "3px 10px", fontSize: 12, marginTop: 7 }}>
                  <span style={{ color: T.inkSoft }}>Days on duty</span><span style={{ fontWeight: 700, textAlign: "right" }}>{rec?.totalDuty || 0}</span>
                  {data.splitEnabled && (<><span style={{ color: T.inkSoft }}>Double duty days</span><span style={{ fontWeight: 700, textAlign: "right" }}>{rec?.splitDays || 0}</span></>)}
                  <span style={{ color: "#A5731B" }}>Non-official duty</span><span style={{ fontWeight: 800, textAlign: "right", color: "#A5731B" }}>{rec?.nonOfficialDuty || 0}</span>
                  <span style={{ color: T.inkSoft }}>Leave days</span><span style={{ fontWeight: 700, textAlign: "right" }}>{leaveDays}</span>
                </div>
                {(() => {
                  /* Every code this person used, with how many times, in the
                     department's own code order: M 10 · N(R) 2 · OFF 8. */
                  const byCode = codeCountsFor(data, cardStaff, datesIn(r.from, r.to));
                  const used = data.codes.filter((c) => byCode[c.id]);
                  if (!used.length) return null;
                  return (
                    <div style={{ marginTop: 8 }}>
                      <div style={{ fontSize: 10.5, fontWeight: 700, color: T.inkSoft, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 4 }}>By code</div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                        {used.map((c) => (
                          <span key={c.id} title={c.label || c.code} style={{ background: c.color, color: textOn(c.color), borderRadius: 7, padding: "2px 7px", fontSize: 11.5, fontWeight: 700, whiteSpace: "nowrap" }}>
                            {c.code} <span style={{ fontVariantNumeric: "tabular-nums" }}>{byCode[c.id]}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })()}
          {onEditStaff && staffEditable(cardStaff.id) && (
            <button type="button" onClick={() => { const id = cardStaff.id; setNameCard(null); onEditStaff(id); }}
              aria-label={`Edit ${cardStaff.name}'s details`}
              style={{ marginTop: 10, width: "100%", fontFamily: "inherit", fontSize: 12.5, fontWeight: 700, color: T.lagoon,
                background: "#FFFFFF", border: `1px solid ${T.line}`, borderRadius: 10, padding: "7px 10px", cursor: "pointer",
                display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
              <Pencil size={13} /> Edit details
            </button>
          )}
        </div>
      )}
      <div style={{ fontSize: 12.5, color: T.inkSoft }}>
        Showing <strong>{shownStaff.length}</strong> staff for this range. The numbers down the left match the printed rota, so you can refer to a row by its number. Hover or tap a name to see that person's details; choose which details to print on the export screen.
      </div>
      <div style={{ fontSize: 12.5, color: T.inkSoft }}>
        RD (release duty) counts as duty for the staff member — including for non-official day payment — but not in this unit's shift coverage rows. Annual leave and maternity are set in the <strong>Staff</strong> tab and appear as merged bands.
      </div>
    </div>
  );
}

/* ─────────────────── Staff records (date range) ─────────────────── */
function Records({ data, range, setRange, onExport }) {
  const [open, setOpen] = useState(null);
  const valid = range.from && range.to && range.from <= range.to;
  const rows = useMemo(() => valid ? recordsFor(data, range.from, range.to) : [], [data, range, valid]);

  const cols = ["#", "Staff", "M", "A", ...(data.eveningEnabled ? ["E"] : []), "N", "OD", "RD", "Days on duty", ...(data.splitEnabled ? ["Double"] : []), "Off", "Fri off", "AL", "SL", "FRL", "ML", "Other leave", "Non-off duty", ""];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap", justifyContent: "space-between" }}>
        <RangePicker range={range} setRange={setRange} />
        <Btn kind="ghost" small onClick={onExport} disabled={!valid} title="Export as PDF or image"><Download size={14} /> Export</Btn>
      </div>
      {!valid && <div style={{ fontSize: 13, color: T.coral }}>Pick a valid date range ("From" must be on or before "To").</div>}

      {valid && (
        <Card style={{ padding: 0, overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 1060 }}>
            <thead>
              <tr>
                {cols.map((h, i) => (
                  <th key={h + i} style={{ ...th, textAlign: h === "Staff" ? "left" : "center", background: h === "Non-off duty" ? "#FBF1DC" : undefined, color: h === "Non-off duty" ? "#A5731B" : th.color }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <React.Fragment key={r.staff.id}>
                  <tr>
                    <td style={{ ...td, textAlign: "center", fontWeight: 700, fontSize: 12, color: T.inkSoft }}>{i + 1}</td>
                    <td style={{ ...td, fontWeight: 600 }}>
                      {displayName(r.staff)}
                      {r.staff.endDate && (
                        <span style={{ marginLeft: 8, fontSize: 11.5, background: "#ECEFF0", color: "#5A6B72", borderRadius: 999, padding: "3px 9px", fontWeight: 700 }}>
                          left {shortDate(r.staff.endDate)}
                        </span>
                      )}
                      {r.maternityDays > 0 && <span style={{ marginLeft: 8 }}><LeaveChip type="maternity" /></span>}
                      {r.annualDays > 0 && <span style={{ marginLeft: 8 }}><LeaveChip type="annual" /></span>}
                    </td>
                    <td style={{ ...td, textAlign: "center" }}>{r.morning}</td>
                    <td style={{ ...td, textAlign: "center" }}>{r.afternoon}</td>
                    {data.eveningEnabled && <td style={{ ...td, textAlign: "center" }}>{r.evening}</td>}
                    <td style={{ ...td, textAlign: "center" }}>{r.night}</td>
                    <td style={{ ...td, textAlign: "center" }}>{r.other}</td>
                    <td style={{ ...td, textAlign: "center" }}>{r.release}</td>
                    <td style={{ ...td, textAlign: "center", fontWeight: 700 }}>{r.totalDuty}</td>
                    {/* Days worked twice. Shown only where split duties are in
                        use, because it explains why the shift columns add up to
                        more than the days: 9 + 7 = 16 against 14 days is not a
                        mistake, it is two split days. */}
                    {data.splitEnabled && (
                      <td style={{ ...td, textAlign: "center", color: r.splitDays ? T.ink : T.inkSoft }}>{r.splitDays}</td>
                    )}
                    <td style={{ ...td, textAlign: "center" }}>{r.off}</td>
                    <td style={{ ...td, textAlign: "center" }}>{r.fridayOff}</td>
                    <td style={{ ...td, textAlign: "center", fontWeight: 700, color: r.annualDays ? "#0B6A60" : T.ink }}>{r.annualDays}</td>
                    <td style={{ ...td, textAlign: "center", color: r.sl ? "#B3532F" : T.ink }}>{r.sl}</td>
                    <td style={{ ...td, textAlign: "center" }}>{r.frl}</td>
                    <td style={{ ...td, textAlign: "center" }}>{r.ml}</td>
                    <td style={{ ...td, textAlign: "center" }}>{r.otherLeave}</td>
                    <td style={{ ...td, textAlign: "center", fontWeight: 800, background: "#FBF1DC", color: "#A5731B" }}>{r.nonOfficialDuty}</td>
                    <td style={{ ...td }}>
                      {r.nonOfficialDuty > 0 && (
                        <Btn kind="ghost" small onClick={() => setOpen(open === r.staff.id ? null : r.staff.id)}>
                          {open === r.staff.id ? "Hide" : "Dates"}
                        </Btn>
                      )}
                    </td>
                  </tr>
                  {open === r.staff.id && (
                    <tr>
                      <td colSpan={cols.length} style={{ ...td, background: "#FDFAF3" }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: "#A5731B", marginBottom: 6 }}>
                          <Coins size={12} style={{ verticalAlign: -2 }} /> Non-official days worked — for payment claim
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          {r.nonOfficialDates.map((x) => (
                            <span key={x.date} style={{ background: "#fff", border: `1px solid #E7D9B8`, borderRadius: 8, padding: "4px 10px", fontSize: 12.5 }}>
                              {niceDate(x.date)} · <strong>{x.code}</strong>{nonOffName(data, x.date) ? ` (${nonOffName(data, x.date)})` : parseD(x.date).getDay() === FRIDAY ? " (Friday)" : ""}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <div style={{ fontSize: 12.5, color: T.inkSoft }}>
        AL, and all other leave periods, count every calendar day in the period (Fridays, Saturdays, and non-official days included). SL, FRL, and ML are counted from rota codes — each code’s "Counts as" setting decides which column it feeds, so a code like N/FRL can count as FRL. "Other leave" covers leave codes set to Other leave, plus pre-maternity, emergency, and other extended leave periods.
      </div>
    </div>
  );
}

/* ─────────────────── Statistics ─────────────────── */
function Stats({ data, range, setRange, onExport }) {
  /* Saving a single chart as a picture. A manager wanting to paste "who is on
     leave" into a WhatsApp message should not have to send the whole page and
     ask people to look at the third chart down. */
  const cardRefs = useRef({});
  const [savingKey, setSavingKey] = useState(null);

  const saveShot = async (key, node, filename) => {
    if (!node) return;
    setSavingKey(key);
    document.body.classList.add("dr-shooting");
    try {
      const url = await toPng(node, {
        pixelRatio: 2, backgroundColor: "#ffffff", cacheBust: true,
        width: Math.ceil(Math.max(node.scrollWidth, node.offsetWidth)),
        height: Math.ceil(Math.max(node.scrollHeight, node.offsetHeight)),
      });
      const a = document.createElement("a");
      a.download = `${(data.title || "rota").replace(/[^\w-]+/g, "_")}_${filename}.png`;
      a.href = url;
      a.click();
    } catch (e) {
      window.alert("Sorry, couldn't save that as a picture. Try the PDF export instead.");
    } finally {
      document.body.classList.remove("dr-shooting");
      setSavingKey(null);
    }
  };

  /* Sits in the corner of a chart. Hidden from the picture it is saving,
     otherwise every exported chart has a Save button drawn on it. */
  const SaveChart = ({ cardKey, filename }) => (
    <button
      className="dr-chart-save no-print"
      title="Save this chart as a picture"
      onClick={() => saveShot(cardKey, cardRefs.current[cardKey], filename)}
      style={{
        fontFamily: "inherit", fontSize: 11.5, fontWeight: 600, cursor: "pointer",
        display: "inline-flex", alignItems: "center", gap: 5,
        background: "transparent", border: `1px solid ${T.line}`, color: T.inkSoft,
        borderRadius: 7, padding: "4px 9px",
      }}>
      <ImageDown size={13} /> {savingKey === cardKey ? "Saving…" : "Save"}
    </button>
  );
  const valid = range.from && range.to && range.from <= range.to;
  const rows = useMemo(() => valid ? recordsFor(data, range.from, range.to) : [], [data, range, valid]);

  /* The redesigned screen's extra figures — rota squares, posts, who took
     which leave, most duties — worked out in statsModel.js from the same
     rows, so they always agree with Staff Records. Read only. */
  const model = useMemo(() => {
    if (!valid) return null;
    const pool = rows.map((r) => r.staff);
    return buildStatsModel(data, rows, range.from, range.to, (s) => uniqueLabel(s, pool));
  }, [data, rows, range, valid]);

  const coverage = useMemo(() => {
    if (!valid) return [];
    const dates = datesBetween(range.from, range.to);
    if (dates.length > 92) return null; // too long to chart daily
    return dates.map((date) => ({
      date: shortDate(date),
      Morning: dayCountFor(data, date, "morning"),
      Afternoon: dayCountFor(data, date, "afternoon"),
      Evening: dayCountFor(data, date, "evening"),
      Night: dayCountFor(data, date, "night"),
    }));
  }, [data, range, valid]);

  const totals = {
    duty: rows.reduce((a, r) => a + r.dutyShifts, 0),
    nonOff: rows.reduce((a, r) => a + r.nonOfficialDuty, 0),
    leave: rows.reduce((a, r) => a + r.annualDays + r.maternityDays + r.sl + r.frl + r.ml + r.otherLeave, 0),
    off: rows.reduce((a, r) => a + r.off, 0),
  };

  /* The figures a manager is asked for when reporting upward: how many
     non-official days fell in the period, how much leave of each kind was
     taken, how many staff there were, and who joined or left. These describe
     the department; the older totals describe the rota, which is why they now
     sit at the foot of the page. */
  const summary = useMemo(() => {
    if (!valid) return null;
    const dates = datesBetween(range.from, range.to);
    // Non-official DAYS, not duties: how many gold days the period contained,
     // whether or not anybody was rostered on them.
    const nonOffDays = dates.filter((d) => isNonOff(data, d)).length;
    const inRange = (d) => d && d >= range.from && d <= range.to;
    return {
      nonOffDays,
      staffCount: rows.length,
      /* Staff on annual leave, counted exactly as the chart counts it — how
         many people had an annual leave period overlapping this range, not how
         many days were taken. That is the figure a manager needs when working
         out whether the ward can be covered. */
      onAnnual: rows.filter((r) => (r.staff.leavePeriods || []).some(
        (pd) => pd.type === "annual" && pd.start <= range.to && pd.end >= range.from)).length,
      annualDays: rows.reduce((a, r) => a + r.annualDays, 0),
      joined: (data.staff || []).filter((s) => inRange(s.startDate)).length,
      left: (data.staff || []).filter((s) => inRange(s.endDate)).length,
      /* How many people were on duty on an average day: every duty worked,
         divided by the days in the range. The figure a manager compares against
         what the ward is supposed to run on. */
      avgPerDay: dates.length
        ? Math.round((rows.reduce((a, r) => a + r.dutyShifts, 0) / dates.length) * 10) / 10
        : 0,
    };
  }, [data, rows, range, valid]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* "Save page" (one picture of the whole page) was removed: each card
          keeps its own Save, and Export covers the whole page. */}
      <div style={{ position: "relative", zIndex: 20, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", justifyContent: "space-between" }}>
        <DateRangePicker range={range} setRange={setRange} isNonOff={(d) => isNonOff(data, d)} weekStartsOn={data.weekStartsOn || 0} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Btn kind="ghost" small onClick={onExport} disabled={!valid} title="Export as PDF or image"><Download size={14} /> Export</Btn>
        </div>
      </div>
      {!valid ? <div style={{ fontSize: 13, color: T.coral }}>Pick a valid date range.</div> : <>
      <StatsDashboard data={data} model={model} summary={summary} totals={totals} coverage={coverage} CountUp={CountUp}
        saveBtn={(key, filename) => <SaveChart cardKey={key} filename={filename} />}
        cardRef={(key) => (el) => { cardRefs.current[key] = el; }} />
      </>}
    </div>
  );
}

/* A number that counts up to its value rather than snapping to it. Used on
   the statistics cards, where it gives the figures a moment of weight and
   makes it obvious something was recalculated when the date range changes.

   It counts from wherever it currently is, not from zero, so changing the
   range slides 20 → 18 instead of dropping to nothing and climbing back.
   Anyone who has asked for reduced motion just gets the number. */
const CountUp = ({ value, decimals = 0, ms = 520, style }) => {
  const target = Number(value) || 0;
  const [shown, setShown] = useState(target);
  const from = useRef(target);

  useEffect(() => {
    const reduced = typeof window !== "undefined" && window.matchMedia
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || from.current === target) {
      setShown(target); from.current = target; return undefined;
    }
    const start = from.current;
    const t0 = performance.now();
    let raf = 0;
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / ms);
      const eased = 1 - Math.pow(1 - p, 3);        // ease-out, no overshoot
      setShown(start + (target - start) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);

  return <span style={style}>{shown.toFixed(decimals)}</span>;
};

/* ─────────────────── Print views ─────────────────── */
const pth = { border: "1px solid #999", padding: "5px 7px", fontSize: 10.5, fontWeight: 700, textAlign: "center", background: "#E8E8E8" };
const ptd = { border: "1px solid #999", padding: "5px 7px", fontSize: 11, textAlign: "center" };

function RotaPrint({ data, days, rotaOnly = false, orientation = null, cols = { designation: true }, showOnCall = true }) {
  const codeById = codeByIdOf(data);
  const shownStaff = staffForDays(data, days);
  /* A fortnight is about where a full-size grid stops fitting an A4 sheet
     sideways. Past that everything tightens: shorter headers, less padding,
     smaller text — so a month prints on one page instead of two, without the
     reader having to find the scale box in the print dialog. */
  const compact = days.length > 14;
  // Staff detail columns the person chose to include, in table order.
  const extras = [
    ["designation", "DESIGNATION", (s) => s.designation || ""],
    ["contact", "CONTACT", (s) => s.contact || ""],
    ["email", "EMAIL", (s) => s.email || ""],
    ["recc", "EMPLOYEE ID", (s) => s.recc || ""],
  ].filter(([k]) => cols[k]);
  /* On a long range the name column is capped by the compact CSS; the extra
     columns get the same treatment inline (the image export drops classes),
     so a long email can't take a quarter of the page. */
  const extraCap = compact ? { maxWidth: 140 } : null;
  /* A minimum width for the grid, worked out from the number of columns.

     Without it the table is simply width:100%, so on a phone it squeezes into
     360px: the columns collapse and the duty codes spill out of their cells.
     The image export then captures exactly that mess, which is why an export
     made in portrait came out broken while the same export in landscape was
     fine — the only difference was how much width the table was given.

     With a minimum, the page scrolls sideways on a phone instead of crushing,
     and both the PNG and the PDF come out the same whichever way the phone is
     held. On a desktop the container is wider than this, so nothing changes. */
  const gridMinWidth = 150 + days.length * (compact ? 34 : 74)
    + (rotaOnly ? 0 : (data.eveningEnabled ? 8 : 7) * 34)
    + extras.length * 90;
  // Collect notes shown this week, numbered, to list under the rota
  const noteList = [];
  const noteNum = (date, staffId) => {
    const m = cellMetaOf(data, date, staffId);
    if (!m?.note) return null;
    const staff = data.staff.find((x) => x.id === staffId);
    noteList.push({ n: noteList.length + 1, who: staff?.name || "", date, note: m.note });
    return noteList.length;
  };
  return (
    <div>
      {/* The customer's choice wins; with none set this falls back to the
          original >10-day rule, so untouched exports look exactly as before. */}
      <style>{`@page { size: A4 ${orientation || (days.length > 10 ? "landscape" : "portrait")}; margin: 10mm; }`}</style>
      <div className="rp-head">
        <div style={{ textAlign: "center" }}>
          {data.orgName && <div style={{ fontSize: 11, letterSpacing: 0.6, textTransform: "uppercase", color: "#666", marginBottom: 2 }}>{data.orgName}</div>}
          <div style={{ fontFamily: "Sora, sans-serif", fontWeight: 700, fontSize: 16 }}>{data.title}</div>
        </div>
        {data.logo && <img className="rp-logo" src={data.logo} alt="" />}
      </div>
      <div style={{ textAlign: "center", fontSize: 12, color: "#555", marginBottom: 10 }}>
        {days.length === 7 ? "Weekly" : "Monthly"} Duty Rota · {niceDate(days[0])} – {niceDate(days[days.length - 1])} · {shownStaff.length} staff
      </div>
      {/* With the summary columns hidden the table has width to spare. Left
          alone the browser gives nearly all of it to the names; pinning the
          name column sends that space to the day cells instead. These are
          inline rather than in the stylesheet because the image export clones
          the node and copies inline styles — a class would be lost.

          Note: on a monthly range this makes every day column equal and
          narrow. That is accepted — the weekly rota is what people print and
          pin up, and it is the case this option is for. */}
      <table className={`rota-grid${compact ? " rota-compact" : ""}`} style={{ borderCollapse: "collapse", width: "100%", minWidth: gridMinWidth, ...(rotaOnly ? { tableLayout: "fixed" } : null) }}>
        <thead>
          <tr>
            <th style={{ ...pth, width: 24 }}>#</th>
            <th className="rota-name-col" style={{ ...pth, textAlign: "left", ...(rotaOnly ? { width: 200 } : null) }}>NAME</th>
            {extras.map(([k, h]) => <th key={k} style={{ ...pth, textAlign: "left", ...extraCap }}>{h}</th>)}
            {days.map((date, di) => {
              const d = parseD(date);
              const nonOff = isNonOff(data, date);
              /* On a long range every column is narrow, and the full header —
                 day name, date, month, and the word NON-OFFICIAL — is wider than
                 the column it sits in, so neighbouring headers run into each
                 other ("MONTUE"). Compact keeps a single letter for the day and
                 the date number, shows the month only when it changes, and lets
                 the gold fill say non-official on its own. */
              const prev = di > 0 ? parseD(days[di - 1]) : null;
              const newMonth = !prev || prev.getMonth() !== d.getMonth();
              return (
                <th key={date} style={{ ...pth, background: nonOff ? "#F6E3B4" : "#E8E8E8" }}>
                  {compact ? (
                    <>
                      {DAY_NAMES[d.getDay()].slice(0, 1)}<br />
                      <span style={{ fontWeight: 500 }}>{d.getDate()}</span>
                      {newMonth && (
                        <><br /><span style={{ fontWeight: 500, fontSize: 7 }}>
                          {d.toLocaleString("en", { month: "short" })}
                        </span></>
                      )}
                    </>
                  ) : (
                    <>
                      {DAY_NAMES[d.getDay()]}<br />
                      <span style={{ fontWeight: 500 }}>{d.getDate()} {d.toLocaleString("en", { month: "short" })}</span>
                      {nonOff && <><br /><span style={{ fontSize: 8.5, color: "#8A5E10" }}>NON-OFFICIAL</span></>}
                      {nonOffName(data, date) && <><br /><span style={{ fontSize: 8, fontWeight: 600, color: "#6B4708" }}>{nonOffName(data, date)}</span></>}
                    </>
                  )}
                </th>
              );
            })}
            {["M", "A", ...(data.eveningEnabled ? ["E"] : []), "N", "OD", "RD", "OFF", "NON-OFF DUTY"].map((h) => <th key={h} className="rota-stats" style={pth}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {shownStaff.map((s, i) => {
            const segs = joinLeaveRuns(data, s.id, weekSegments(s, days), NO_OPEN_RUNS);
            const t = weekTotalsFor(data, s, days);
            return (
              <tr key={s.id}>
                <td style={{ ...ptd, fontWeight: 700, color: "#666" }}>{i + 1}</td>
                <td className="rota-name-cell" style={{ ...ptd, textAlign: "left", fontWeight: 700 }}>{s.name}</td>
                {extras.map(([k, , get]) => (
                  <td key={k} style={{ ...ptd, textAlign: "left", ...extraCap, ...(k === "email" ? { whiteSpace: "normal", wordBreak: "break-word" } : null) }}>{get(s)}</td>
                ))}
                {segs.map((seg, i2) => {
                  if (seg.kind === "notEmployed") {
                    return (
                      <td key={`ne${i2}`} colSpan={seg.span} style={{ ...ptd, background: "#F2F4F5", color: "#888", fontStyle: "italic" }}>
                        {seg.span >= 2 ? (seg.before ? "Not yet joined" : "Left") : "—"}
                      </td>
                    );
                  }
                  if (seg.kind === "codeRun") {
                    // The same leave code on 4+ days in a row, as one band. Inline styles only.
                    return (
                      <td key={`r${i2}`} colSpan={seg.span} style={{ ...ptd, background: seg.code.color, color: textOn(seg.code.color), fontWeight: 700, letterSpacing: 1 }}>
                        {seg.code.code}
                        {seg.span >= 5 && (
                          <span style={{ fontWeight: 500, letterSpacing: 0, marginLeft: 6, fontSize: 8.5 }}>
                            ({niceDate(seg.start)} – {niceDate(seg.end)})
                          </span>
                        )}
                      </td>
                    );
                  }
                  if (seg.kind === "leave") {
                    const st = styleFor(seg.period, data.leaveColors);
                    return (
                      <td key={`l${i2}`} colSpan={seg.span} style={{ ...ptd, background: st.bg, fontWeight: 700, letterSpacing: seg.span > 1 ? 1 : 0 }}>
                        {seg.span >= 3 ? st.label : st.abbrev}
                        {seg.span >= 3 && (
                          <span style={{ fontWeight: 500, letterSpacing: 0, marginLeft: 6, fontSize: 8.5 }}>
                            ({niceDate(seg.period.start)} – {niceDate(seg.period.end)})
                          </span>
                        )}
                      </td>
                    );
                  }
                  const code = codeById(firstCodeId(data, seg.date, s.id));
                  const num = noteNum(seg.date, s.id);
                  const ex = exchangeOf(data, seg.date, s.id);
                  /* The post, when the department uses them. Only shown if the
                     switch is on, so an export never reveals posts a manager
                     believes are turned off. */
                  const pPostId = data.postsEnabled ? (cellEntries(data, seg.date, s.id)[0]?.post || "") : "";
                  const pPostName = pPostId
                    ? ((data.posts || []).find((x) => x.id === pPostId)?.name || "")
                    : "";
                  const pSecondEntry = data.splitEnabled ? cellEntries(data, seg.date, s.id)[1] : null;
                  const pSecond = pSecondEntry ? codeById(pSecondEntry.code) : null;
                  const pSecondPost = (data.postsEnabled && pSecondEntry?.post)
                    ? ((data.posts || []).find((x) => x.id === pSecondEntry.post)?.name || "")
                    : "";
                  return (
                    <td key={seg.date} style={{ ...ptd, background: code ? code.color : "#fff", color: code ? textOn(code.color) : "#999", fontWeight: 700, position: "relative" }}>
                      {code ? code.code : ""}
                      {num && <sup style={{ fontSize: 8 }}>{num}</sup>}
                      {data.showCodeTimes && timeOf(code) && (
                        <div style={{ fontSize: 7, fontWeight: 600, lineHeight: 1.15, opacity: 0.85, whiteSpace: "nowrap" }}>{timeOf(code)}</div>
                      )}

                      {/* Inline styles only: the image export clones this DOM and
                         copies inline styles, dropping anything set by a class. */}
                      {pPostName && (
                        <div style={{ fontSize: 7.5, fontWeight: 600, lineHeight: 1.15, opacity: 0.92 }}>
                          {pPostName}
                        </div>
                      )}
                      {/* The break on its own line under the duty: a cup and the time.
                          Inline styles and SVG attributes only, for the image export. */}
                      {code && breakOf(data, seg.date, s.id) && (
                        <div style={{ display: "flex", justifyContent: "center", marginTop: 2 }}>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 2, fontSize: 7, fontWeight: 700, lineHeight: 1.3, padding: "0 4px", borderRadius: 999, background: "rgba(255,255,255,0.85)", color: "#0E3A47", whiteSpace: "nowrap" }}>
                            <Coffee size={7} strokeWidth={2.6} color="#0E3A47" aria-hidden="true" />{breakOf(data, seg.date, s.id)}
                          </span>
                        </div>
                      )}
                      {/* The second duty of a split day. Inline styles only —
                          the image export copies inline styles and drops classes. */}
                      {pSecond && (
                        <div style={{ marginTop: 2, paddingTop: 2, borderTop: "1px solid rgba(0,0,0,0.18)" }}>
                          {/* Same size as the first duty: the two are equal shifts,
                              and shrinking the second made it look like a footnote. */}
                          <div style={{ fontSize: 11, fontWeight: 700, lineHeight: 1.15 }}>{pSecond.code}</div>
                          {data.showCodeTimes && timeOf(pSecond) && (
                            <div style={{ fontSize: 7, fontWeight: 600, lineHeight: 1.15, opacity: 0.85, whiteSpace: "nowrap" }}>{timeOf(pSecond)}</div>
                          )}
                          {pSecondPost && (
                            <div style={{ fontSize: 7.5, fontWeight: 600, lineHeight: 1.15, opacity: 0.92 }}>
                              {pSecondPost}
                            </div>
                          )}
                        </div>
                      )}
                      {/* S = staff asked for the change, M = manager changed it */}
                      {/* The changed-duty mark sits in the corner rather than in
                          the flow of the cell. As a superscript it trailed the
                          content, and on a split day it dropped onto its own line
                          under the second duty — where a lone "S" or "M" reads as
                          another duty code. All inline: the image export keeps
                          inline styles and drops classes. */}
                      {/* The same person / briefcase mark as on screen, as SVG
                          attributes and inline styles so the image export keeps it. */}
                      {ex && (() => {
                        const cfg = EXCHANGE_BY[ex.requestedBy === "manager" ? "manager" : "staff"];
                        const Icon = cfg.icon;
                        return (
                          <span style={{
                            position: "absolute", top: 1, right: 1, width: 11, height: 11, borderRadius: "50%",
                            background: "#FFFFFF", border: `1px solid ${cfg.color}`, color: cfg.color,
                            display: "flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box",
                          }}><Icon size={7} strokeWidth={2.6} color={cfg.color} aria-hidden="true" /></span>
                        );
                      })()}
                    </td>
                  );
                })}
                <td className="rota-stats" style={ptd}>{t.morning}</td>
                <td className="rota-stats" style={ptd}>{t.afternoon}</td>
                {data.eveningEnabled && <td className="rota-stats" style={ptd}>{t.evening}</td>}
                <td className="rota-stats" style={ptd}>{t.night}</td>
                <td className="rota-stats" style={ptd}>{t.other}</td>
                <td className="rota-stats" style={ptd}>{t.release}</td>
                <td className="rota-stats" style={ptd}>{t.off}</td>
                <td className="rota-stats" style={{ ...ptd, background: "#F6E3B4", fontWeight: 800 }}>{t.nonOfficialDuty}</td>
              </tr>
            );
          })}
          {showOnCall && (
          <tr>
            <td style={{ ...ptd, fontWeight: 700, color: "#666" }} />
            <td colSpan={1 + extras.length} style={{ ...ptd, textAlign: "left", fontWeight: 700, color: "#8A5E10" }}>ON-CALL</td>
            {days.map((date) => {
              const picked = data.onCall?.[date] || "";
              const pickedStaff = picked ? data.staff.find((x) => x.id === picked) : null;
              // Same pool the dropdown used, so the printed rota names the
              // person exactly as the screen did.
              const onCallStaff = data.staff.filter((s) => isEmployedOn(s, date));
              return (
                <td key={date} style={{ ...ptd, background: "#FDF8EE", fontWeight: 700 }}>
                  {/* Capped so one long label ("SRN MISA — Ward Manager") wraps
                      instead of widening its whole day column. Inline styles
                      only: the image export copies inline styles and drops classes. */}
                  <div style={{ maxWidth: compact ? 44 : 64, whiteSpace: "normal", wordBreak: "break-word", lineHeight: 1.15, margin: "0 auto" }}>
                    {pickedStaff ? uniqueLabel(pickedStaff, onCallStaff) : ""}
                  </div>
                </td>
              );
            })}
            <td className="rota-stats" colSpan={data.eveningEnabled ? 8 : 7} style={{ border: "none" }} />
          </tr>
          )}
        </tbody>
        <tfoot className="rota-stats">
          {[["MORNING", "morning", "#F4B860"], ["AFTERNOON", "afternoon", "#8FBF6B"],
            ...(data.eveningEnabled ? [["EVENING", "evening", "#E58E77"]] : []), ["NIGHT", "night", "#6FA8DC"],
            ...(data.codes.some((c) => c.counts === "other") ? [["OTHER DUTY", "other", "#8E7CC3"]] : [])].map(([label, cat, color]) => (
            <tr key={cat}>
              <td colSpan={2 + extras.length} style={{ ...ptd, textAlign: "left", background: color, color: textOn(color), fontWeight: 800 }}>{label}</td>
              {days.map((date) => <td key={date} style={ptd}>{dayCountFor(data, date, cat)}</td>)}
              <td className="rota-stats" colSpan={data.eveningEnabled ? 8 : 7} style={{ border: "none" }} />
            </tr>
          ))}
        </tfoot>
      </table>
      <div style={{ fontSize: 10, color: "#666", marginTop: 8 }}>
        Legend: {data.codes.map(legendOf).join(" · ")} · AL = Annual leave · MAT = Maternity · PML = Pre-maternity · EL = Emergency leave
        {namedDaysLine(data, days) && <><br /><strong style={{ color: "#6B4708" }}>{namedDaysLine(data, days)}</strong></>}
        <br />A mark in the corner of a duty = changed duty ·{" "}
        <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 11, height: 11, borderRadius: "50%", border: `1px solid ${EXCHANGE_BY.staff.color}`, verticalAlign: "middle" }}><User size={7} strokeWidth={2.6} color={EXCHANGE_BY.staff.color} /></span>{" "}at staff request ·{" "}
        <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 11, height: 11, borderRadius: "50%", border: `1px solid ${EXCHANGE_BY.manager.color}`, verticalAlign: "middle" }}><Briefcase size={7} strokeWidth={2.6} color={EXCHANGE_BY.manager.color} /></span>{" "}by the manager
        {days.some((dt) => data.staff.some((st) => breakOf(data, dt, st.id))) && <> ·{" "}<Coffee size={9} strokeWidth={2.4} color="#0E3A47" style={{ verticalAlign: "middle" }} />{" "}= break time</>}
      </div>
      {noteList.length > 0 && (
        <div style={{ marginTop: 10, border: "1px solid #ccc", borderRadius: 6, padding: "8px 10px" }}>
          <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 4 }}>Notes</div>
          {noteList.map((x) => (
            <div key={x.n} style={{ fontSize: 10.5, color: "#333", marginBottom: 2 }}>
              <sup>{x.n}</sup> {x.who}, {shortDate(x.date)}: {x.note}
            </div>
          ))}
        </div>
      )}
      {noteList.length > 0 && (
        <div style={{ fontSize: 9.5, color: "#888", marginTop: 6 }}>
          Superscript numbers refer to the notes above.
        </div>
      )}
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        gap: 10, marginTop: 8, fontSize: 10, color: "#666",
      }}>
        <span>{exportGeneratedAt()}</span>
        {/* Small, grey and to one side. These exports get passed to heads of
           department and other organisations, so the mark should travel with
           them without competing with the customer's own logo at the top. */}
        <span style={{ display: "flex", alignItems: "center", gap: 5, whiteSpace: "nowrap" }}>
          <img src="/favicon-192.png" alt="" style={{ height: 13, width: 13, objectFit: "contain" }}
            onError={(e) => { e.currentTarget.style.display = "none"; }} />
          <span style={{ fontWeight: 600, color: "#888" }}>Easy Duty Rota</span>
          <span style={{ color: "#AAA" }}>easydutyrota.com</span>
        </span>
      </div>
    </div>
  );
}

function RecordsPrint({ data, from, to }) {
  const rows = recordsFor(data, from, to);
  const cols = ["#", "Staff", "M", "A", ...(data.eveningEnabled ? ["E"] : []), "N", "OD", "RD", "Days on duty", ...(data.splitEnabled ? ["Double"] : []), "Off", "Fri off", "AL", "SL", "FRL", "ML", "Other leave", "Non-off duty"];
  return (
    <div>
      <div className="rp-head">
        <div style={{ textAlign: "center" }}>
          {data.orgName && <div style={{ fontSize: 11, letterSpacing: 0.6, textTransform: "uppercase", color: "#666", marginBottom: 2 }}>{data.orgName}</div>}
          <div style={{ fontFamily: "Sora, sans-serif", fontWeight: 700, fontSize: 16 }}>{data.title}</div>
        </div>
        {data.logo && <img className="rp-logo" src={data.logo} alt="" />}
      </div>
      <div style={{ textAlign: "center", fontSize: 12, color: "#555", marginBottom: 10 }}>
        Staff Duty &amp; Leave Record · {niceDate(from)} – {niceDate(to)} · {rows.length} staff
      </div>
      <table style={{ borderCollapse: "collapse", width: "100%" }}>
        <thead>
          <tr>
            {cols.map((h) => (
              <th key={h} style={{ ...pth, textAlign: h === "Staff" ? "left" : "center", background: h === "Non-off duty" ? "#F6E3B4" : "#E8E8E8" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.staff.id}>
              <td style={{ ...ptd, fontWeight: 700, color: "#666" }}>{i + 1}</td>
              <td style={{ ...ptd, textAlign: "left", fontWeight: 700 }}>{displayName(r.staff)}{r.staff.endDate ? ` (left ${shortDate(r.staff.endDate)})` : ""}{r.maternityDays > 0 ? " (Maternity)" : ""}</td>
              <td style={ptd}>{r.morning}</td>
              <td style={ptd}>{r.afternoon}</td>
              {data.eveningEnabled && <td style={ptd}>{r.evening}</td>}
              <td style={ptd}>{r.night}</td>
              <td style={ptd}>{r.other}</td>
              <td style={ptd}>{r.release}</td>
              <td style={{ ...ptd, fontWeight: 700 }}>{r.totalDuty}</td>
              {data.splitEnabled && <td style={ptd}>{r.splitDays}</td>}
              <td style={ptd}>{r.off}</td>
              <td style={ptd}>{r.fridayOff}</td>
              <td style={ptd}>{r.annualDays}</td>
              <td style={ptd}>{r.sl}</td>
              <td style={ptd}>{r.frl}</td>
              <td style={ptd}>{r.ml}</td>
              <td style={ptd}>{r.otherLeave}</td>
              <td style={{ ...ptd, background: "#F6E3B4", fontWeight: 800 }}>{r.nonOfficialDuty}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {rows.some((r) => r.nonOfficialDates.length > 0) && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 6 }}>Non-official days worked (for payment claims)</div>
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead>
              <tr>
                <th style={{ ...pth, textAlign: "left" }}>Staff</th>
                <th style={{ ...pth, textAlign: "left" }}>Dates &amp; duties</th>
                <th style={pth}>Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.filter((r) => r.nonOfficialDates.length > 0).map((r) => (
                <tr key={r.staff.id}>
                  <td style={{ ...ptd, textAlign: "left", fontWeight: 700 }}>{displayName(r.staff)}</td>
                  <td style={{ ...ptd, textAlign: "left", whiteSpace: "normal" }}>
                    {r.nonOfficialDates.map((x) => `${niceDate(x.date)} (${x.code}${nonOffName(data, x.date) ? `, ${nonOffName(data, x.date)}` : parseD(x.date).getDay() === FRIDAY ? ", Fri" : ""})`).join(" · ")}
                  </td>
                  <td style={{ ...ptd, fontWeight: 800 }}>{r.nonOfficialDuty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div style={{ fontSize: 10, color: "#666", marginTop: 8 }}>
        All leave periods count calendar days.
      </div>
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        gap: 10, marginTop: 4, fontSize: 10, color: "#666",
      }}>
        <span>{exportGeneratedAt()}</span>
        {/* Small, grey and to one side. These exports get passed to heads of
           department and other organisations, so the mark should travel with
           them without competing with the customer's own logo at the top. */}
        <span style={{ display: "flex", alignItems: "center", gap: 5, whiteSpace: "nowrap" }}>
          <img src="/favicon-192.png" alt="" style={{ height: 13, width: 13, objectFit: "contain" }}
            onError={(e) => { e.currentTarget.style.display = "none"; }} />
          <span style={{ fontWeight: 600, color: "#888" }}>Easy Duty Rota</span>
          <span style={{ color: "#AAA" }}>easydutyrota.com</span>
        </span>
      </div>
    </div>
  );
}

function StatsPrint({ data, from, to }) {
  /* The PDF draws the same screen as the Statistics tab, laid out for paper
     (StatsDashboard with print on). The figures are worked out here exactly
     as they were for the old PDF, so the exported numbers do not change. */
  const rows = recordsFor(data, from, to);
  const dates = datesBetween(from, to);
  const coverage = dates.length > 92 ? null : dates.map((date) => ({
    date: shortDate(date),
    Morning: dayCountFor(data, date, "morning"),
    Afternoon: dayCountFor(data, date, "afternoon"),
    Evening: dayCountFor(data, date, "evening"),
    Night: dayCountFor(data, date, "night"),
  }));
  const totals = {
    duty: rows.reduce((a, r) => a + r.dutyShifts, 0),
    nonOff: rows.reduce((a, r) => a + r.nonOfficialDuty, 0),
    leave: rows.reduce((a, r) => a + r.annualDays + r.maternityDays + r.sl + r.frl + r.ml + r.otherLeave, 0),
    off: rows.reduce((a, r) => a + r.off, 0),
  };
  const headline = (() => {
    const inRange = (d) => d && d >= from && d <= to;
    return {
      onAnnual: rows.filter((r) => (r.staff.leavePeriods || []).some(
        (pd) => pd.type === "annual" && pd.start <= to && pd.end >= from)).length,
      annualDays: rows.reduce((a, r) => a + r.annualDays, 0),
      staffCount: rows.length,
      avgPerDay: dates.length
        ? Math.round((rows.reduce((a, r) => a + r.dutyShifts, 0) / dates.length) * 10) / 10
        : 0,
      nonOffDays: dates.filter((d) => isNonOff(data, d)).length,
      joined: (data.staff || []).filter((s) => inRange(s.startDate)).length,
      left: (data.staff || []).filter((s) => inRange(s.endDate)).length,
    };
  })();
  const pool = rows.map((r) => r.staff);
  const model = buildStatsModel(data, rows, from, to, (s) => uniqueLabel(s, pool));

  return (
    <div>
      <div className="rp-head">
        <div style={{ textAlign: "center" }}>
          {data.orgName && <div style={{ fontSize: 11, letterSpacing: 0.6, textTransform: "uppercase", color: "#666", marginBottom: 2 }}>{data.orgName}</div>}
          <div style={{ fontFamily: "Sora, sans-serif", fontWeight: 700, fontSize: 16 }}>{data.title}</div>
        </div>
        {data.logo && <img className="rp-logo" src={data.logo} alt="" />}
      </div>
      <div style={{ textAlign: "center", fontSize: 12, color: "#555", marginBottom: 12 }}>
        Duty Statistics · {niceDate(from)} – {niceDate(to)}
      </div>

      <StatsDashboard print data={data} model={model} summary={headline} totals={totals} coverage={coverage} />
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        gap: 10, marginTop: 8, fontSize: 10, color: "#666",
      }}>
        <span>{exportGeneratedAt()}</span>
        {/* Small, grey and to one side. These exports get passed to heads of
           department and other organisations, so the mark should travel with
           them without competing with the customer's own logo at the top. */}
        <span style={{ display: "flex", alignItems: "center", gap: 5, whiteSpace: "nowrap" }}>
          <img src="/favicon-192.png" alt="" style={{ height: 13, width: 13, objectFit: "contain" }}
            onError={(e) => { e.currentTarget.style.display = "none"; }} />
          <span style={{ fontWeight: 600, color: "#888" }}>Easy Duty Rota</span>
          <span style={{ color: "#AAA" }}>easydutyrota.com</span>
        </span>
      </div>
    </div>
  );
}

/* ─────────────────── Staff tab ─────────────────── */
// canGrantManager: a manager runs their own departments and may give an
// employee a login, but promoting someone to manager changes who holds power
// rather than how the department runs — that stays with the owner. A null
// role means an account with no membership row, i.e. every existing customer,
// who is effectively the owner of their own organisation.
function StaffTab({ data, update, staffLimit = null, readonlyStaffIds = null, staffEditable = () => true, canGrantManager = true, deptId, deptName, canEdit = true, openStaffId = null, onOpenedStaff = null }) {
  // email and employmentRole are what turn a staff row into an invitation:
  // the email says who to invite, the role says what they get. Both are
  // optional, so every staff member entered before this simply has them
  // blank and nothing about their rota changes.
  const empty = { name: "", designation: "", contact: "", recc: "", licence: "", email: "", employmentRole: "employee", startDate: "", endDate: "", leavePeriods: [] };
  const [form, setForm] = useState(null);
  /* Arriving from the rota's "Edit details": open that person's form, the
     same as pressing their Edit button here, and bring it into view. */
  const formRef = useRef(null);
  useEffect(() => {
    if (!openStaffId) return;
    const s = data.staff.find((x) => x.id === openStaffId);
    if (s && canEdit && staffEditable(s.id)) {
      setForm(s);
      requestAnimationFrame(() => formRef.current && formRef.current.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
    if (onOpenedStaff) onOpenedStaff();
  }, [openStaffId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [showFormer, setShowFormer] = useState(false);
  const [inviteFor, setInviteFor] = useState(null);
  const { access, isOwner: isOrgOwner, refresh: refreshAccess } = useOrgAccess(deptId);
  const npEmpty = { type: "annual", label: "", start: "", end: "" };
  const [np, setNp] = useState(npEmpty);
  /* Columns the department adds for itself ("Blood group", "Locker no.").
     Kept in the rota data: data.staffColumns = [{ id, name }], and each
     person's value in staff.extra[columnId]. A department that never adds
     one has neither, and nothing about it changes. */
  const staffColumns = data.staffColumns || [];
  const [newCol, setNewCol] = useState(null);   // null = closed, else the name being typed
  const BUILT_IN = ["#", "name", "designation", "email", "access", "contact", "employee id", "licence expiry", "employment", "status"];
  const addColumn = () => {
    const name = (newCol || "").trim().replace(/\s+/g, " ").slice(0, 30);
    if (!name) return;
    const low = name.toLowerCase();
    if (BUILT_IN.includes(low) || staffColumns.some((c) => c.name.toLowerCase() === low)) {
      alert(`There is already a column called "${name}".`);
      return;
    }
    update((d) => { d.staffColumns = [...(d.staffColumns || []), { id: uid(), name }]; return d; });
    setNewCol(null);
  };
  const removeColumn = (c) => {
    const filled = data.staff.filter((s) => ((s.extra || {})[c.id] || "").trim()).length;
    const msg = filled
      ? `Remove the column "${c.name}"?\n\nWhat's written in it for ${filled} staff member${filled === 1 ? "" : "s"} will be removed too. Undo can bring it back.`
      : `Remove the column "${c.name}"?`;
    if (!window.confirm(msg)) return;
    update((d) => {
      d.staffColumns = (d.staffColumns || []).filter((x) => x.id !== c.id);
      d.staff.forEach((st) => {
        if (st.extra && c.id in st.extra) { st.extra = { ...st.extra }; delete st.extra[c.id]; }
      });
      return d;
    });
  };

  const save = () => {
    if (!form.name.trim()) return;
    if (form.id && !staffEditable(form.id)) {
      alert("This staff member is view-only on your current plan.\n\nUpgrade to edit their details.");
      return;
    }
    if (form.startDate && form.endDate && form.endDate < form.startDate) {
      alert("Last working day cannot be before the joining date.");
      return;
    }
    // A typo here would produce an invitation that silently never arrives,
    // so catch it while the person is still looking at the form.
    const addr = (form.email || "").trim();
    // Checked with plain string tests rather than a regular expression:
    // this is not trying to be a full RFC validator, only to catch the
    // typos that would produce an invitation which silently never arrives.
    if (addr) {
      const parts = addr.split("@");
      const domain = parts[1] || "";
      const looksOk =
        parts.length === 2 &&
        parts[0].length > 0 &&
        domain.includes(".") &&
        !domain.startsWith(".") &&
        !domain.endsWith(".") &&
        domain.split(".").every((bit) => bit.length > 0) &&
        !addr.includes(" ");
      if (!looksOk) {
        alert("That email address doesn't look right.\n\nCheck it, or leave it blank if this person doesn't need their own login.");
        return;
      }
    }
    // Belt and braces: the dropdown already hides Manager from a manager, but
    // an edited existing row could still carry it, so check before saving.
    // Someone who is already a manager keeps that role — this blocks granting
    // it, not editing the rest of an existing manager's details.
    if (!canGrantManager && form.employmentRole === "manager") {
      const wasManager = form.id && data.staff.find((s) => s.id === form.id)?.employmentRole === "manager";
      if (!wasManager) {
        alert("Only the account owner can make someone a manager.\n\nYou can give this person an employee login, and the owner can promote them later.");
        return;
      }
    }
    // Lower-cased and trimmed so "Ali@X.com " and "ali@x.com" are one person.
    const tidied = { ...form, email: addr.toLowerCase() };
    update((d) => {
      if (form.id) { const i = d.staff.findIndex((s) => s.id === form.id); d.staff[i] = tidied; }
      else d.staff.push({ ...tidied, id: uid() });
      return d;
    });
    setForm(null); setNp(npEmpty);
  };
  const remove = (id) => {
    const s = data.staff.find((x) => x.id === id);
    const ok = window.confirm(
      `Permanently delete ${s?.name || "this staff member"}?\n\n` +
      "This erases all their past duties, so old rotas and statistics will no longer be correct.\n\n" +
      "If they have left, set a \"Last working day\" instead — that keeps the history."
    );
    if (!ok) return;
    update((d) => {
      d.staff = d.staff.filter((x) => x.id !== id);
      Object.values(d.cells).forEach((day) => delete day[id]);
      // Notes and exchange marks live in a parallel map — clear those too, or
      // they linger in the saved data forever with no owner.
      Object.values(d.cellMeta || {}).forEach((day) => delete day[id]);
      // On-call picks live in their own map too — same reason.
      if (d.onCall) Object.keys(d.onCall).forEach((date) => { if (d.onCall[date] === id) delete d.onCall[date]; });
      return d;
    });
  };
  // Quick action: mark someone as having left today
  const markLeft = (id) => {
    const today = dstr(new Date());
    const s = data.staff.find((x) => x.id === id);
    if (!window.confirm(`Set ${s?.name}'s last working day to today (${niceDate(today)})?\n\nTheir past duties and statistics are kept.`)) return;
    update((d) => {
      const i = d.staff.findIndex((x) => x.id === id);
      d.staff[i] = { ...d.staff[i], endDate: today };
      return d;
    });
  };
  const reactivate = (id) => update((d) => {
    const i = d.staff.findIndex((x) => x.id === id);
    d.staff[i] = { ...d.staff[i], endDate: "" };
    return d;
  });

  // Move a staff member up/down. Swaps with the previous/next VISIBLE person,
  // so hidden former staff never trap someone in place.
  const move = (id, dir) => update((d) => {
    const visibleIds = (showFormer ? d.staff : d.staff.filter((s) => !isFormer(s))).map((s) => s.id);
    const vPos = visibleIds.indexOf(id);
    const targetId = visibleIds[vPos + dir];
    if (targetId === undefined) return d; // already at the edge
    const a = d.staff.findIndex((s) => s.id === id);
    const b = d.staff.findIndex((s) => s.id === targetId);
    [d.staff[a], d.staff[b]] = [d.staff[b], d.staff[a]];
    return d;
  });

  const sortAZ = () => {
    if (!window.confirm("Sort all staff alphabetically by name?\n\nThis replaces your current order.")) return;
    update((d) => {
      d.staff = [...d.staff].sort((x, y) => x.name.localeCompare(y.name));
      return d;
    });
  };

  const addPeriod = () => {
    if (!np.start || !np.end || np.end < np.start) return;
    const period = { type: np.type, start: np.start, end: np.end, id: uid() };
    if (np.type === "other" && np.label.trim()) period.label = np.label.trim();
    setForm({ ...form, leavePeriods: [...(form.leavePeriods || []), period] });
    setNp(npEmpty);
  };
  const removePeriod = (pid) => setForm({ ...form, leavePeriods: form.leavePeriods.filter((p) => p.id !== pid) });

  const onLeaveToday = (s) => leaveOn(s, dstr(new Date()));
  const licenceSoon = (s) => s.licence && (parseD(s.licence) - new Date()) / 86400000 < 90;

  const activeStaff = data.staff.filter((s) => !isFormer(s));
  const formerStaff = data.staff.filter((s) => isFormer(s));
  // Keep original array order so the up/down arrows behave predictably
  const visibleStaff = showFormer ? data.staff : activeStaff;

  const lockedCount = readonlyStaffIds ? readonlyStaffIds.size : 0;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {lockedCount > 0 && (
        <div style={{
          background: "#FFF8E7", border: "1px solid #EBDCB2", borderRadius: 10,
          padding: "12px 16px", fontSize: 13.5, color: "#7A6320",
          display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap",
        }}>
          <span style={{ flex: "1 1 260px" }}>
            🔒 <strong>{lockedCount}</strong> staff member{lockedCount === 1 ? " is" : "s are"} view-only
            on your current plan (includes {staffLimit} staff). They still appear in the rota and exports,
            but can't be edited or reassigned. Upgrade to edit everyone again.
          </span>
          <a href={`https://wa.me/9607666261?text=${encodeURIComponent("Hi! I'd like to upgrade my DutyRota plan for more staff.")}`}
             target="_blank" rel="noreferrer"
             style={{ background: "#0D4F61", color: "#fff", fontWeight: 700, fontSize: 12.5, padding: "8px 15px", borderRadius: 7, textDecoration: "none", whiteSpace: "nowrap" }}>
            Upgrade on WhatsApp
          </a>
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <h2 style={{ margin: 0, fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 22, fontWeight: 800, letterSpacing: "-0.01em" }}>Staff ({activeStaff.length})</h2>
          <span style={{ fontSize: 13, color: T.inkSoft }}>The order here is the order on the rota and in every export.</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {formerStaff.length > 0 && (
            <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, fontWeight: 600, color: T.inkSoft, cursor: "pointer" }}>
              <input type="checkbox" checked={showFormer} onChange={(e) => setShowFormer(e.target.checked)}
                style={{ accentColor: T.lagoon, width: 15, height: 15 }} />
              Show former staff ({formerStaff.length})
            </label>
          )}
          {canEdit && data.staff.length > 1 && (
            <Btn kind="ghost" small onClick={sortAZ}><ArrowDownAZ size={14} /> Sort A–Z</Btn>
          )}
          {canEdit && <button type="button" onClick={() => setNewCol(newCol === null ? "" : null)} aria-expanded={newCol !== null}
            style={{ display: "inline-flex", alignItems: "center", gap: 7, height: 36, padding: "0 14px", borderRadius: 999,
              border: "1.5px dashed rgba(13,79,97,0.5)", background: "rgba(255,255,255,0.55)", color: T.lagoon,
              fontFamily: "inherit", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>
            <Plus size={14} /> Add column
          </button>}
          {canEdit && (() => {
            const atLimit = staffLimit != null && activeStaff.length >= staffLimit;
            return atLimit ? (
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12.5, color: "#7A6320", background: "#FFF8E7", border: "1px solid #EBDCB2", borderRadius: 7, padding: "6px 11px", fontWeight: 600 }}>
                  🔒 {staffLimit}-staff limit reached
                </span>
                <a href={`https://wa.me/9607666261?text=${encodeURIComponent("Hi! I'd like to upgrade my DutyRota plan for more staff.")}`}
                   target="_blank" rel="noreferrer"
                   style={{ background: "#0D4F61", color: "#fff", fontWeight: 700, fontSize: 12, padding: "7px 13px", borderRadius: 7, textDecoration: "none", whiteSpace: "nowrap" }}>
                  Upgrade
                </a>
              </div>
            ) : (
              <Btn onClick={() => setForm(empty)}><Plus size={15} /> Add staff</Btn>
            );
          })()}
        </div>
      </div>

      {newCol !== null && (
        <Card className="dr-anim-in" style={{ padding: 14 }}>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap" }}>
            <Field label="New column name">
              <input autoFocus style={{ ...inputStyle, width: 220 }} value={newCol} maxLength={30} placeholder="e.g. Blood group"
                onChange={(e) => setNewCol(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") addColumn(); if (e.key === "Escape") setNewCol(null); }} />
            </Field>
            <Btn small onClick={addColumn} disabled={!newCol.trim()}><Check size={13} /> Add column</Btn>
            <Btn kind="ghost" small onClick={() => setNewCol(null)}>Cancel</Btn>
          </div>
          <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 8 }}>
            The column appears in the table for everyone in this department. Fill it in with each person's Edit button.
          </div>
        </Card>
      )}

      {form && (
        <Card ref={formRef} className="dr-anim-in">
          <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
            <Field label="Name"><input style={inputStyle} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Aminath Ali" /></Field>
            <Field label="Designation (optional)"><input style={inputStyle} value={form.designation || ""} onChange={(e) => setForm({ ...form, designation: e.target.value })} placeholder="e.g. Staff Nurse" /></Field>
            <Field label="Contact no."><input style={inputStyle} value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} /></Field>
            <Field label="Employee ID"><input style={inputStyle} value={form.recc} onChange={(e) => setForm({ ...form, recc: e.target.value })} /></Field>
            <Field label="Licence expiry"><input type="date" style={inputStyle} value={form.licence} onChange={(e) => setForm({ ...form, licence: e.target.value })} /></Field>
            {staffColumns.map((c) => (
              <Field key={c.id} label={c.name}>
                <input style={inputStyle} value={(form.extra || {})[c.id] || ""} maxLength={200}
                  onChange={(e) => setForm({ ...form, extra: { ...(form.extra || {}), [c.id]: e.target.value } })} />
              </Field>
            ))}
          </div>

          <div style={{ marginTop: 16, borderTop: `1px solid ${T.line}`, paddingTop: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>Their own login (optional)</div>
            <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
              <Field label="Email address">
                <input type="email" style={inputStyle} value={form.email || ""}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="e.g. aminath@hospital.mv" />
              </Field>
              <Field label="Access level">
                <select style={inputStyle} value={form.employmentRole || "employee"}
                  onChange={(e) => setForm({ ...form, employmentRole: e.target.value })}>
                  <option value="employee">Employee — can view only</option>
                  {(canGrantManager || form.employmentRole === "manager") && (
                    <option value="manager">Manager — can edit this department</option>
                  )}
                </select>
                {!canGrantManager && (
                  <div style={{ fontSize: 11.5, color: T.inkSoft, marginTop: 4 }}>
                    Only the account owner can make someone a manager.
                  </div>
                )}
              </Field>
            </div>
          </div>

          <div style={{ marginTop: 16, borderTop: `1px solid ${T.line}`, paddingTop: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>Employment dates</div>
            <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 10 }}>
              Leave blank if unknown. Both dates are inclusive — they work on their joining day and on their last working day.
            </div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
              <Field label="Joining date (optional)">
                <input type="date" style={{ ...inputStyle, width: "auto" }} value={form.startDate || ""}
                  onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
              </Field>
              <Field label="Last working day (if they have left)">
                <input type="date" style={{ ...inputStyle, width: "auto" }} value={form.endDate || ""}
                  onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
              </Field>
              {form.endDate && (
                <Btn kind="ghost" small onClick={() => setForm({ ...form, endDate: "" })}>
                  <X size={13} /> Clear (still working)
                </Btn>
              )}
            </div>
          </div>

          <div style={{ marginTop: 16, borderTop: `1px solid ${T.line}`, paddingTop: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>Leave periods</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <Field label="Type">
                <select style={{ ...inputStyle, width: "auto" }} value={np.type} onChange={(e) => setNp({ ...np, type: e.target.value })}>
                  {LEAVE_TYPE_OPTIONS.filter(([v]) => v !== "other").map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  <option value="other">Other extended leave (custom name)</option>
                </select>
              </Field>
              {np.type === "other" && (
                <Field label="Leave name">
                  <input style={{ ...inputStyle, width: 160 }} value={np.label} placeholder="e.g. Study leave"
                    onChange={(e) => setNp({ ...np, label: e.target.value })} />
                </Field>
              )}
              <Field label="From"><input type="date" style={{ ...inputStyle, width: "auto" }} value={np.start} onChange={(e) => setNp({ ...np, start: e.target.value })} /></Field>
              <Field label="To"><input type="date" style={{ ...inputStyle, width: "auto" }} value={np.end} onChange={(e) => setNp({ ...np, end: e.target.value })} /></Field>
              <Btn small onClick={addPeriod} disabled={!np.start || !np.end || np.end < np.start}><Plus size={13} /> Add period</Btn>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
              {(form.leavePeriods || []).length === 0 && <span style={{ fontSize: 12.5, color: T.inkSoft }}>No leave periods yet.</span>}
              {(form.leavePeriods || []).map((p) => {
                const st = styleFor(p, data.leaveColors);
                const counted = spanDays(p.start, p.end);
                return (
                  <span key={p.id} style={{ display: "inline-flex", alignItems: "center", gap: 6, background: st.bg, color: st.fg, borderRadius: 8, padding: "5px 10px", fontSize: 12.5, fontWeight: 600 }}>
                    {st.label}: {niceDate(p.start)} – {niceDate(p.end)}
                    {` (${counted}d)`}
                    <button onClick={() => removePeriod(p.id)} style={{ background: "none", border: "none", cursor: "pointer", color: st.fg, display: "flex", padding: 0 }}><X size={13} /></button>
                  </span>
                );
              })}
            </div>
            <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 8 }}>
              Every leave type counts calendar days — Fridays, Saturdays, and non-official days inside a period are all counted.
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <Btn onClick={save}><Check size={15} /> {form.id ? "Save changes" : "Add staff"}</Btn>
            <Btn kind="ghost" onClick={() => { setForm(null); setNp(npEmpty); }}>Cancel</Btn>
          </div>
        </Card>
      )}

      <Card style={{ padding: 0, overflow: "hidden" }}>
        {/* Names stay on the left and the buttons on the right while the
            columns scroll sideways (the buttons only on a wide screen). */}
        <style>{`
          .dr-staff-table th, .dr-staff-table td { border-bottom: 1px solid ${T.line}; }
          .dr-staff-table tbody tr:hover > * { background-color: #EEF7FA; }
          @media (min-width: 900px) {
            .dr-staff-act { position: sticky; right: 0; z-index: 2; box-shadow: -6px 0 10px -6px rgba(14,58,71,0.2); }
          }
          /* A phone: a narrower name column leaves room for the others. */
          @media (max-width: 600px) {
            .dr-staff-table .dr-staff-name { min-width: 0 !important; max-width: 150px; padding-left: 6px !important; padding-right: 8px !important; }
            .dr-staff-table .dr-staff-name .dr-staff-nm { min-width: 0 !important; font-size: 12.5px; }
          }
        `}</style>
        <div style={{ overflowX: "auto" }}>
        <table className="dr-staff-table" style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0 }}>
          <thead>
            <tr>
              <th className="dr-staff-name" style={{ ...th, borderBottom: "none", position: "sticky", left: 0, zIndex: 3, background: "#EAF5F9", minWidth: 190, paddingLeft: 14 }}>Name</th>
              {["Designation", "Email", "Access", "Contact", "Employee ID", "Licence expiry", "Employment", "Status"].map((h) => (
                <th key={h} style={{ ...th, borderBottom: "none", background: "#F1F8FB" }}>{h}</th>
              ))}
              {staffColumns.map((c) => (
                <th key={c.id} style={{ ...th, borderBottom: "none", background: "#E0F1EC", color: "#0A5E4E", padding: "5px 10px" }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {c.name}
                    {canEdit && <button type="button" aria-label={`Remove column ${c.name}`} title="Remove column" onClick={() => removeColumn(c)}
                      style={{ width: 24, height: 24, padding: 0, borderRadius: "50%", border: "none", background: "rgba(10,94,78,0.12)", color: "#0A5E4E", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
                      <X size={12} />
                    </button>}
                  </span>
                </th>
              ))}
              {canEdit && <th className="dr-staff-act" style={{ ...th, borderBottom: "none", background: "#EAF5F9" }}><span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {visibleStaff.map((s, idx) => {
              const today = onLeaveToday(s);
              const gone = isFormer(s);
              const arrowStyle = (disabled) => ({
                background: "transparent", border: "none", borderRadius: 6,
                width: 26, height: 20, display: "flex", alignItems: "center", justifyContent: "center",
                cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.3 : 1,
                color: T.lagoon, padding: 0,
              });
              const atTop = idx === 0;
              const atBottom = idx === visibleStaff.length - 1;
              // Sticky cells need a solid background, or the columns show through.
              const solid = gone ? "#F4F6F7" : "#F7FBFD";
              const cell = gone ? { ...td, color: T.inkSoft } : td;
              const dash = (v) => (v ? v : <span style={{ color: T.inkSoft }}>—</span>);
              return (
                <tr key={s.id} style={gone ? { opacity: 0.75 } : undefined}>
                  <th scope="row" className="dr-staff-name" style={{ ...td, position: "sticky", left: 0, zIndex: 2, background: solid, textAlign: "left", padding: "5px 12px 5px 10px", boxShadow: "6px 0 10px -8px rgba(14,58,71,0.18)" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ fontSize: 12, color: T.inkSoft, fontWeight: 600, minWidth: 16, textAlign: "right" }}>{idx + 1}</span>
                      {canEdit && <div style={{ display: "flex", flexDirection: "column" }}>
                        <button type="button" aria-label={`Move ${s.name} up`} title="Move up" disabled={atTop} onClick={() => move(s.id, -1)} style={arrowStyle(atTop)}>
                          <ChevronUp size={14} />
                        </button>
                        <button type="button" aria-label={`Move ${s.name} down`} title="Move down" disabled={atBottom} onClick={() => move(s.id, 1)} style={arrowStyle(atBottom)}>
                          <ChevronDown size={14} />
                        </button>
                      </div>}
                      <span className="dr-staff-nm" style={{ fontWeight: 600, color: gone ? T.inkSoft : T.ink, whiteSpace: "normal", minWidth: 110 }}>{s.name}</span>
                    </div>
                  </th>
                  <td style={cell}>{dash(s.designation)}</td>
                  <td style={{ ...cell, fontSize: 12.5 }}>{dash(s.email)}</td>
                  <td style={cell}>
                    <StaffAccessCell
                      email={s.email}
                      deptId={deptId}
                      access={access}
                      isOwner={isOrgOwner}
                      onInvite={() => setInviteFor(s)}
                      onChanged={refreshAccess}
                    />
                  </td>
                  <td style={cell}>{dash(s.contact)}</td>
                  <td style={cell}>{dash(s.recc)}</td>
                  <td style={{ ...cell, color: gone ? T.inkSoft : licenceSoon(s) ? T.coral : T.ink, fontWeight: !gone && licenceSoon(s) ? 700 : 400 }}>
                    {s.licence ? niceDate(s.licence) : "—"}{!gone && licenceSoon(s) && " ⚠"}
                  </td>
                  <td style={{ ...cell, fontSize: 12 }}>
                    {s.startDate ? `From ${shortDate(s.startDate)}` : "—"}
                    {s.endDate && <><br /><span style={{ color: "#B3532F", fontWeight: 600 }}>Left {shortDate(s.endDate)}</span></>}
                  </td>
                  <td style={cell}>{gone
                    ? <span style={{ fontSize: 11.5, background: "#ECEFF0", color: "#5A6B72", borderRadius: 999, padding: "3px 9px", fontWeight: 700 }}>Former staff</span>
                    : !staffEditable(s.id)
                    ? <span title="View-only on your current plan" style={{ fontSize: 11.5, background: "#FBF1DC", color: "#A5731B", border: "1px solid #E7D9B8", borderRadius: 999, padding: "3px 9px", fontWeight: 700 }}>🔒 View only</span>
                    : today
                    ? <LeaveChip period={today} />
                    : <span style={{ fontSize: 11.5, background: "#E8F5EC", color: T.leaf, borderRadius: 999, padding: "3px 9px", fontWeight: 700 }}>Active</span>}</td>
                  {staffColumns.map((c) => (
                    <td key={c.id} style={{ ...cell, background: "rgba(224,241,236,0.35)", whiteSpace: "normal", maxWidth: 220 }}>{dash((s.extra || {})[c.id])}</td>
                  ))}
                  {canEdit && <td className="dr-staff-act" style={{ ...td, whiteSpace: "nowrap", background: solid, padding: "5px 12px" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Btn kind="ghost" small disabled={!staffEditable(s.id)} onClick={() => { if (staffEditable(s.id)) setForm(s); }} aria-label={`Edit ${s.name}`}><Pencil size={13} /></Btn>
                      {gone
                        ? <Btn kind="ghost" small onClick={() => reactivate(s.id)}>Reactivate</Btn>
                        : <Btn kind="ghost" small disabled={!staffEditable(s.id)} onClick={() => markLeft(s.id)}>Mark left</Btn>}
                      <Btn kind="danger" small disabled={!staffEditable(s.id)} onClick={() => remove(s.id)} aria-label={`Delete ${s.name}`}><Trash2 size={13} /></Btn>
                    </span>
                  </td>}
                </tr>
              );
            })}
            {visibleStaff.length === 0 && <tr><td colSpan={10 + staffColumns.length} style={{ ...td, textAlign: "center", padding: 24, color: T.inkSoft }}>No staff yet.</td></tr>}
          </tbody>
        </table>
        </div>
      </Card>
      <div style={{ fontSize: 12.5, color: T.inkSoft }}>
        ⚠ marks licences expiring within 90 days. Leave is kept in the Leave tab (and in each person's Edit form).
      </div>
      <div style={{ fontSize: 12.5, color: T.inkSoft }}>
        Use the ▲ ▼ arrows to set the order staff appear in — this order is used in the weekly rota, records, statistics, and all PDF exports.
      </div>
      <div style={{ fontSize: 12.5, color: T.inkSoft }}>
        When someone resigns or transfers, use <strong>Mark left</strong> (or set a last working day) instead of deleting them.
        They disappear from future rotas, but past rotas, coverage counts, and statistics stay correct. <strong>Delete</strong> erases their history permanently.
      </div>
      {inviteFor && (
        <InviteDialog
          staff={inviteFor}
          deptId={deptId}
          deptName={deptName}
          canGrantManager={canGrantManager}
          onClose={() => { setInviteFor(null); refreshAccess(); }}
        />
      )}
    </div>
  );
}

/* ─────────────────── Settings tab ─────────────────── */
/* ─────────────────── Help / instructions ─────────────────── */
/* ─────────────────── Insights: counting engine ───────────────────
   For one staff member over a date range, count how many times each
   duty code was worked. Leave days do NOT count as duty (matches the
   rest of the app). Also break each code down by day-of-week and by
   non-official days, so questions like "how many Friday M duties" are
   answerable.                                                        */
const insightsForStaff = (data, staff, from, to) => {
  const codeById = codeByIdOf(data);
  const dates = datesBetween(from, to).filter((d) => isEmployedOn(staff, d));
  // perCode[codeId] = { total, byDow: [7], nonOfficial }
  const perCode = {};
  let leaveDays = 0, emptyDays = 0;
  dates.forEach((date) => {
    if (leaveOn(staff, date)) { leaveDays++; return; }
    const entries = cellEntries(data, date, staff.id).filter((e) => codeById(e.code));
    if (!entries.length) { emptyDays++; return; }
    // Per-code tallies count duties: doing M and E adds one to each.
    entries.forEach((e) => {
      const cid = e.code;
      if (!perCode[cid]) perCode[cid] = { total: 0, byDow: [0, 0, 0, 0, 0, 0, 0], nonOfficial: 0 };
      perCode[cid].total++;
      perCode[cid].byDow[parseD(date).getDay()]++;
    });
    /* This column answers a per-code question: was THIS duty worked on a
       non-official day. If someone worked N/OFF and M(R) on the same Friday,
       both were, so both count — charging it only to the first duty left the
       second one reading zero on a day it was plainly worked.

       This is not the payment figure and never adds up to it. The number that
       feeds payment is days on duty, counted once per day in recordsFor, and
       nothing here is ever summed across codes. */
    if (isNonOff(data, date)) {
      entries.forEach((e) => { perCode[e.code].nonOfficial++; });
    }
  });
  return { perCode, leaveDays, emptyDays, workingDays: dates.length };
};

// How many times a specific code was worked on a specific day-of-week
// (dow = 0..6, or -1 for "any day") by one staff member in the range.
const comboCount = (data, staff, codeId, dow, from, to) => {
  const dates = datesBetween(from, to).filter((d) => isEmployedOn(staff, d));
  let n = 0;
  dates.forEach((date) => {
    if (leaveOn(staff, date)) return;
    // "contains", not "equals": a code can sit second in a split duty.
    if (!cellHasCode(data, date, staff.id, codeId)) return;
    if (dow !== -1 && parseD(date).getDay() !== dow) return;
    n++;
  });
  return n;
};

// For one code across ALL staff: who did it most, in the range.
const codeLeaderboard = (data, codeId, from, to) => {
  const dates = datesBetween(from, to);
  return data.staff
    .filter((s) => employedInRange(s, from, to))
    .map((s) => {
      let n = 0;
      dates.forEach((date) => {
        if (!isEmployedOn(s, date)) return;
        if (leaveOn(s, date)) return;
        if (cellHasCode(data, date, s.id, codeId)) n++;
      });
      return { staff: s, count: n };
    })
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count);
};

// Duty exchanges per staff member in a date range, split by who asked for
// the change. Counts marks that are CURRENTLY set (clearing a mark removes
// it from these totals), matching how the rest of the app reports.
const exchangesFor = (data, from, to) => {
  const dates = datesBetween(from, to);
  return data.staff
    .filter((s) => employedInRange(s, from, to))
    .map((s) => {
      let staffReq = 0, managerReq = 0;
      dates.forEach((date) => {
        const ex = exchangeOf(data, date, s.id);
        if (!ex) return;
        if (ex.requestedBy === "manager") managerReq++; else staffReq++;
      });
      return { staff: s, staffReq, managerReq, total: staffReq + managerReq };
    })
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total);
};

// Who was on call, and how much of it fell on a paid (non-official) day, per
// staff member employed at some point in the range. Only staff with at least
// one on-call day are returned, matching exchangesFor's pattern above.
const onCallInsights = (data, from, to) => {
  const dates = datesBetween(from, to);
  return data.staff
    .filter((s) => employedInRange(s, from, to))
    .map((s) => {
      let days = 0, paidDays = 0;
      dates.forEach((date) => {
        if (!isEmployedOn(s, date)) return;
        if (data.onCall?.[date] !== s.id) return;
        days++;
        if (isNonOff(data, date)) paidDays++;
      });
      return { staff: s, days, paidDays };
    })
    .filter((r) => r.days > 0)
    .sort((a, b) => b.days - a.days);
};

function InsightsTab({ data, onExport }) {
  const [range, setRange] = useState({ from: monthStart(), to: monthEnd() });
  const [staffId, setStaffId] = useState(data.staff[0]?.id || "");
  const [codeId, setCodeId] = useState(data.codes[0]?.id || "");
  const [comboCode, setComboCode] = useState(data.codes[0]?.id || "");
  const [comboDow, setComboDow] = useState(5); // Friday default
  const [cmpA, setCmpA] = useState(data.staff[0]?.id || "");
  const [cmpB, setCmpB] = useState(data.staff[1]?.id || "");

  const codeById = codeByIdOf(data);
  const staff = data.staff.find((s) => s.id === staffId);
  const result = staff ? insightsForStaff(data, staff, range.from, range.to) : null;
  const rows = result
    ? Object.entries(result.perCode)
        .map(([cid, v]) => ({ code: codeById(cid), ...v }))
        .filter((r) => r.code)
        .sort((a, b) => b.total - a.total)
    : [];

  const leaderboard = codeLeaderboard(data, codeId, range.from, range.to);
  const exchanges = exchangesFor(data, range.from, range.to);
  const onCall = onCallInsights(data, range.from, range.to);
  const combo = data.staff.find((s) => s.id === staffId)
    ? comboCount(data, staff, comboCode, comboDow, range.from, range.to)
    : 0;

  const staffA = data.staff.find((s) => s.id === cmpA);
  const staffB = data.staff.find((s) => s.id === cmpB);
  const resA = staffA ? insightsForStaff(data, staffA, range.from, range.to) : null;
  const resB = staffB ? insightsForStaff(data, staffB, range.from, range.to) : null;
  const cmpCodes = data.codes.filter((c) => (resA?.perCode[c.id]?.total || 0) + (resB?.perCode[c.id]?.total || 0) > 0);

  const selStyle = { ...inputStyle, width: "auto", minWidth: 150, cursor: "pointer" };
  const H = ({ children }) => <h3 style={{ margin: "0 0 12px", fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 15 }}>{children}</h3>;
  const dowFull = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h2 style={{ margin: "0 0 4px", fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 20 }}>Insights</h2>
        <p style={{ margin: 0, fontSize: 13, color: T.inkSoft }}>Dig into who did what. Leave days are not counted as duty.</p>
      </div>

      {/* Shared date range */}
      <Card>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
          <Field label="From"><input type="date" style={{ ...inputStyle, width: "auto" }} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
          <Field label="To"><input type="date" style={{ ...inputStyle, width: "auto" }} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
          <Btn kind="ghost" small onClick={() => setRange({ from: monthStart(), to: monthEnd() })}>This month</Btn>
        </div>
      </Card>

      {/* 1 + 2: Per-staff breakdown with Friday / non-official split */}
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
          <H>Staff breakdown</H>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <select style={selStyle} value={staffId} onChange={(e) => setStaffId(e.target.value)}>
              {data.staff.map((s) => <option key={s.id} value={s.id}>{displayName(s)}{isFormer(s) ? " (former)" : ""}</option>)}
            </select>
            {staff && <Btn kind="ghost" small onClick={() => onExport({ view: "staff", staffId, range })}><Printer size={13} /> PDF</Btn>}
          </div>
        </div>
        {!staff ? <div style={{ color: T.inkSoft, fontSize: 13 }}>No staff yet.</div> : rows.length === 0 ? (
          <div style={{ color: T.inkSoft, fontSize: 13, padding: "20px 0", textAlign: "center" }}>No duties recorded for {displayName(staff)} in this range.</div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
              <thead><tr>{["Duty code", "Total", "Fridays", "Sat", "Non-official", "Mon", "Tue", "Wed", "Thu", "Sun"].map((h) => <th key={h} style={{ ...th, textAlign: h === "Duty code" ? "left" : "center" }}>{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.code.id}>
                    <td style={{ ...td }}><span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}><span style={{ width: 12, height: 12, borderRadius: 3, background: r.code.color }} /><strong>{r.code.code}</strong> <span style={{ color: T.inkSoft, fontSize: 12 }}>{r.code.label}</span></span></td>
                    <td style={{ ...td, textAlign: "center", fontWeight: 700 }}>{r.total}</td>
                    <td style={{ ...td, textAlign: "center", color: r.byDow[5] ? T.ink : T.inkSoft }}>{r.byDow[5]}</td>
                    <td style={{ ...td, textAlign: "center", color: r.byDow[6] ? T.ink : T.inkSoft }}>{r.byDow[6]}</td>
                    <td style={{ ...td, textAlign: "center", fontWeight: 600, color: r.nonOfficial ? "#B3532F" : T.inkSoft }}>{r.nonOfficial}</td>
                    <td style={{ ...td, textAlign: "center", color: T.inkSoft }}>{r.byDow[1]}</td>
                    <td style={{ ...td, textAlign: "center", color: T.inkSoft }}>{r.byDow[2]}</td>
                    <td style={{ ...td, textAlign: "center", color: T.inkSoft }}>{r.byDow[3]}</td>
                    <td style={{ ...td, textAlign: "center", color: T.inkSoft }}>{r.byDow[4]}</td>
                    <td style={{ ...td, textAlign: "center", color: T.inkSoft }}>{r.byDow[0]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 8 }}>
              Worked {result.workingDays} day(s) in range · on leave {result.leaveDays} day(s) · no duty entered {result.emptyDays} day(s).
            </div>
          </div>
        )}
      </Card>

      {/* 4: Specific combo counter */}
      <Card>
        <H>Quick question</H>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", fontSize: 14 }}>
          <span>How many times did</span>
          <select style={selStyle} value={staffId} onChange={(e) => setStaffId(e.target.value)}>
            {data.staff.map((s) => <option key={s.id} value={s.id}>{displayName(s)}</option>)}
          </select>
          <span>do</span>
          <select style={{ ...selStyle, minWidth: 90 }} value={comboCode} onChange={(e) => setComboCode(e.target.value)}>
            {data.codes.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
          </select>
          <span>on a</span>
          <select style={{ ...selStyle, minWidth: 110 }} value={comboDow} onChange={(e) => setComboDow(Number(e.target.value))}>
            <option value={-1}>any day</option>
            {dowFull.map((d, i) => <option key={i} value={i}>{d}</option>)}
          </select>
          <span>?</span>
        </div>
        <div style={{ marginTop: 16, fontSize: 15 }}>
          {staff && <span><strong style={{ fontSize: 22, color: T.lagoon }}>{combo}</strong> time{combo === 1 ? "" : "s"} — {displayName(staff)} did <strong>{codeById(comboCode)?.code}</strong> on {comboDow === -1 ? "any day" : dowFull[comboDow] + "s"} in this range.</span>}
        </div>
      </Card>

      {/* 3: Per-code leaderboard */}
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
          <H>Who did a code the most</H>
          <select style={selStyle} value={codeId} onChange={(e) => setCodeId(e.target.value)}>
            {data.codes.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.label}</option>)}
          </select>
        </div>
        {leaderboard.length === 0 ? (
          <div style={{ color: T.inkSoft, fontSize: 13, padding: "16px 0", textAlign: "center" }}>Nobody did {codeById(codeId)?.code} in this range.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {leaderboard.map((r, i) => {
              const max = leaderboard[0].count;
              return (
                <div key={r.staff.id} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ width: 20, textAlign: "right", fontSize: 12, color: T.inkSoft, fontWeight: 700 }}>{i + 1}</span>
                  <span style={{ width: 160, fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{displayName(r.staff)}</span>
                  <div style={{ flex: 1, background: T.mist, borderRadius: 6, height: 22, position: "relative", minWidth: 60 }}>
                    <div style={{ width: `${(r.count / max) * 100}%`, background: codeById(codeId)?.color || T.lagoon, height: "100%", borderRadius: 6, minWidth: 24 }} />
                    <span style={{ position: "absolute", right: 8, top: 0, lineHeight: "22px", fontSize: 12, fontWeight: 700, color: T.ink }}>{r.count}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Duty exchanges */}
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
          <H>Duty exchanges</H>
          <div style={{ display: "flex", gap: 12, fontSize: 12, color: T.inkSoft, flexWrap: "wrap" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <User size={13} color={EXCHANGE_BY.staff.color} /> Requested by staff
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Briefcase size={13} color={EXCHANGE_BY.manager.color} /> Changed by manager
            </span>
          </div>
        </div>
        {exchanges.length === 0 ? (
          <div style={{ color: T.inkSoft, fontSize: 13, padding: "16px 0", textAlign: "center" }}>
            No duty exchanges marked in this range.
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 420 }}>
              <thead><tr>
                <th style={{ ...th, textAlign: "left" }}>Staff</th>
                <th style={{ ...th, textAlign: "center" }}>By staff</th>
                <th style={{ ...th, textAlign: "center" }}>By manager</th>
                <th style={{ ...th, textAlign: "center" }}>Total</th>
              </tr></thead>
              <tbody>
                {exchanges.map((r) => (
                  <tr key={r.staff.id}>
                    <td style={{ ...td, fontWeight: 600 }}>{displayName(r.staff)}</td>
                    <td style={{ ...td, textAlign: "center", color: r.staffReq ? EXCHANGE_BY.staff.color : T.inkSoft, fontWeight: r.staffReq ? 700 : 400 }}>{r.staffReq}</td>
                    <td style={{ ...td, textAlign: "center", color: r.managerReq ? EXCHANGE_BY.manager.color : T.inkSoft, fontWeight: r.managerReq ? 700 : 400 }}>{r.managerReq}</td>
                    <td style={{ ...td, textAlign: "center", fontWeight: 800 }}>{r.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 8 }}>
              Counts duties currently marked as changed from the original. Clearing a mark removes it from these totals.
            </div>
          </div>
        )}
      </Card>

      {/* On-call */}
      <Card>
        <H>On-call</H>
        {onCall.length === 0 ? (
          <div style={{ color: T.inkSoft, fontSize: 13, padding: "16px 0", textAlign: "center" }}>
            No on-call assignments in this period.
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 420 }}>
              <thead><tr>
                <th style={{ ...th, textAlign: "left" }}>Staff</th>
                <th style={{ ...th, textAlign: "center" }}>On-call days</th>
                <th style={{ ...th, textAlign: "center" }}>On-call (non-official days)</th>
              </tr></thead>
              <tbody>
                {onCall.map((r) => (
                  <tr key={r.staff.id}>
                    <td style={{ ...td, fontWeight: 600 }}>{displayName(r.staff)}</td>
                    <td style={{ ...td, textAlign: "center", fontWeight: 700 }}>{r.days}</td>
                    <td style={{ ...td, textAlign: "center", fontWeight: 600, color: r.paidDays ? "#B3532F" : T.inkSoft }}>{r.paidDays}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 8 }}>
              "On-call (non-official days)" is the subset of on-call days that fell on a non-official day and earned non-official-day payment.
            </div>
          </div>
        )}
      </Card>

      {/* 5: Compare two staff */}
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
          <H>Compare two staff</H>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <select style={{ ...selStyle, minWidth: 130 }} value={cmpA} onChange={(e) => setCmpA(e.target.value)}>
              {data.staff.map((s) => <option key={s.id} value={s.id}>{displayName(s)}</option>)}
            </select>
            <ArrowLeftRight size={16} color={T.inkSoft} />
            <select style={{ ...selStyle, minWidth: 130 }} value={cmpB} onChange={(e) => setCmpB(e.target.value)}>
              {data.staff.map((s) => <option key={s.id} value={s.id}>{displayName(s)}</option>)}
            </select>
          </div>
        </div>
        {!staffA || !staffB ? <div style={{ color: T.inkSoft, fontSize: 13 }}>Pick two staff to compare.</div> : cmpCodes.length === 0 ? (
          <div style={{ color: T.inkSoft, fontSize: 13, padding: "16px 0", textAlign: "center" }}>Neither did any duties in this range.</div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr>
              <th style={{ ...th, textAlign: "left" }}>Duty code</th>
              <th style={{ ...th, textAlign: "center" }}>{displayName(staffA)}</th>
              <th style={{ ...th, textAlign: "center" }}>{displayName(staffB)}</th>
            </tr></thead>
            <tbody>
              {cmpCodes.map((c) => {
                const a = resA.perCode[c.id]?.total || 0, b = resB.perCode[c.id]?.total || 0;
                return (
                  <tr key={c.id}>
                    <td style={td}><span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}><span style={{ width: 12, height: 12, borderRadius: 3, background: c.color }} /><strong>{c.code}</strong></span></td>
                    <td style={{ ...td, textAlign: "center", fontWeight: a >= b ? 700 : 400, color: a > b ? T.lagoon : T.ink }}>{a}</td>
                    <td style={{ ...td, textAlign: "center", fontWeight: b >= a ? 700 : 400, color: b > a ? T.lagoon : T.ink }}>{b}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function InsightsPrint({ data, cfg }) {
  const staff = data.staff.find((s) => s.id === cfg.staffId);
  if (!staff) return <div>Staff not found.</div>;
  const codeById = codeByIdOf(data);
  const res = insightsForStaff(data, staff, cfg.range.from, cfg.range.to);
  const rows = Object.entries(res.perCode)
    .map(([cid, v]) => ({ code: codeById(cid), ...v }))
    .filter((r) => r.code)
    .sort((a, b) => b.total - a.total);
  const cols = ["Duty code", "Total", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Non-official"];
  return (
    <div>
      <div className="rp-head">
        <div style={{ textAlign: "center" }}>
          {data.orgName && <div style={{ fontSize: 11, letterSpacing: 0.6, textTransform: "uppercase", color: "#666", marginBottom: 2 }}>{data.orgName}</div>}
          <div style={{ fontFamily: "Sora, sans-serif", fontWeight: 700, fontSize: 16 }}>{data.title}</div>
        </div>
        {data.logo && <img className="rp-logo" src={data.logo} alt="" />}
      </div>
      <div style={{ textAlign: "center", fontSize: 12, color: "#555", marginBottom: 10 }}>
        Duty breakdown — {displayName(staff)} · {niceDate(cfg.range.from)} – {niceDate(cfg.range.to)}
      </div>
      {rows.length === 0 ? (
        <div style={{ textAlign: "center", fontSize: 12, color: "#666", padding: "20px 0" }}>No duties recorded in this range.</div>
      ) : (
        <table style={{ borderCollapse: "collapse", width: "100%" }}>
          <thead><tr>{cols.map((h) => <th key={h} style={{ ...pth, textAlign: h === "Duty code" ? "left" : "center", background: h === "Non-official" ? "#F6E3B4" : "#E8E8E8" }}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code.id}>
                <td style={{ ...ptd, textAlign: "left", fontWeight: 700 }}>{r.code.code} <span style={{ fontWeight: 400, color: "#666" }}>{r.code.label}</span></td>
                <td style={{ ...ptd, fontWeight: 700 }}>{r.total}</td>
                <td style={ptd}>{r.byDow[0]}</td>
                <td style={ptd}>{r.byDow[1]}</td>
                <td style={ptd}>{r.byDow[2]}</td>
                <td style={ptd}>{r.byDow[3]}</td>
                <td style={ptd}>{r.byDow[4]}</td>
                <td style={ptd}>{r.byDow[5]}</td>
                <td style={ptd}>{r.byDow[6]}</td>
                <td style={{ ...ptd, background: "#F6E3B4", fontWeight: 800 }}>{r.nonOfficial}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div style={{ fontSize: 11, color: "#666", marginTop: 8 }}>
        Worked {res.workingDays} day(s) · on leave {res.leaveDays} · no duty entered {res.emptyDays}. Leave days are not counted as duty.
      </div>
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        gap: 10, marginTop: 4, fontSize: 10, color: "#666",
      }}>
        <span>{exportGeneratedAt()}</span>
        {/* Small, grey and to one side. These exports get passed to heads of
           department and other organisations, so the mark should travel with
           them without competing with the customer's own logo at the top. */}
        <span style={{ display: "flex", alignItems: "center", gap: 5, whiteSpace: "nowrap" }}>
          <img src="/favicon-192.png" alt="" style={{ height: 13, width: 13, objectFit: "contain" }}
            onError={(e) => { e.currentTarget.style.display = "none"; }} />
          <span style={{ fontWeight: 600, color: "#888" }}>Easy Duty Rota</span>
          <span style={{ color: "#AAA" }}>easydutyrota.com</span>
        </span>
      </div>
    </div>
  );
}

const SUPPORT_WHATSAPP = "9607666261"; // +960 Maldives
const SUPPORT_LINK = `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(
  "Hi! I have a question about DutyRota."
)}`;

function HelpTab({ data }) {
  const Section = ({ title, children }) => (
    <Card style={{ marginBottom: 14 }}>
      <h3 style={{ margin: "0 0 10px", fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 16, color: T.ink }}>{title}</h3>
      <div style={{ fontSize: 13.5, lineHeight: 1.7, color: "#33474F" }}>{children}</div>
    </Card>
  );
  const Code = ({ children }) => (
    <span style={{ background: T.mist, border: `1px solid ${T.line}`, borderRadius: 5, padding: "1px 7px", fontWeight: 700, fontSize: 12.5, whiteSpace: "nowrap" }}>{children}</span>
  );
  const Step = ({ n, children }) => (
    <div style={{ display: "flex", gap: 11, marginBottom: 9, alignItems: "flex-start" }}>
      <span style={{ flexShrink: 0, width: 22, height: 22, borderRadius: "50%", background: T.lagoon, color: "#fff", fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>{n}</span>
      <span>{children}</span>
    </div>
  );

  return (
    <div style={{ maxWidth: 760 }}>
      <div style={{ marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 4px", fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 20 }}>How to use Easy Duty Rota</h2>
        <p style={{ margin: 0, fontSize: 13.5, color: T.inkSoft }}>A quick guide to setting up and running your duty rota. You can come back here any time.</p>
      </div>

      <Section title="1. Getting started">
        <Step n="1">Open your department from <strong>Home</strong>. If it is new, go to <strong>Settings</strong> and type your area or ward name at the top. This name shows at the top of every page and on your printed rota.</Step>
        <Step n="2">Go to <strong>Staff</strong> and add each staff member with the <strong>Add staff</strong> button.</Step>
        <Step n="3">Go to <strong>Duty Codes</strong> and check your codes, their colours and their times.</Step>
        <Step n="4">Open the <strong>Rota</strong> and fill in duties by clicking a cell and choosing a code. Already have last month in Excel? Use <strong>Import a roster</strong> instead of typing it again (see section 13).</Step>
        <Step n="5">Invite your staff so they can see their own duties on their phones (see section 17).</Step>
        <Step n="6">Optional: in <strong>Settings</strong>, upload your organisation&rsquo;s <strong>logo</strong>. It appears on every PDF and image you export.</Step>
        <p style={{ marginTop: 10, marginBottom: 0 }}>That&rsquo;s it. Your rota saves automatically and is the same on every device you log in from.</p>
      </Section>

      <Section title="2. Finding your way around">
        <p style={{ marginTop: 0 }}>On a laptop the menu is on the left. On a phone or in a narrow window the same pages are tabs along the top, where Home is called <strong>My Dashboard</strong>, the Rota is called <strong>Weekly Rota</strong>, and the three reports have a tab each.</p>
        <ul style={{ margin: "6px 0", paddingLeft: 20 }}>
          <li style={{ marginBottom: 5 }}><strong>Home</strong> — your own duties from every department in one calendar, your departments, and departments others have shared with you.</li>
          <li style={{ marginBottom: 5 }}><strong>Rota</strong> — the duty rota itself.</li>
          <li style={{ marginBottom: 5 }}><strong>Duty Codes</strong> — your codes, colours, times and posts.</li>
          <li style={{ marginBottom: 5 }}><strong>Staff</strong> — staff details, leave periods, joining and leaving dates, and who has access.</li>
          <li style={{ marginBottom: 5 }}><strong>Duty Requests</strong> — requests from staff, which Smart Roster honours once approved.</li>
          <li style={{ marginBottom: 5 }}><strong>Smart Roster</strong> — builds a week or a month for you.</li>
          <li style={{ marginBottom: 5 }}><strong>Leave</strong> — all leave in the department, drawn as bars.</li>
          <li style={{ marginBottom: 5 }}><strong>Reports</strong> — Statistics, Staff Records and Insights, with a switch at the top to move between them.</li>
          <li style={{ marginBottom: 5 }}><strong>Settings</strong> — department name, logo, the week, non-official days, posts and double duties.</li>
          <li><strong>Your account</strong> — your plan, members, quotations and support.</li>
        </ul>
      </Section>

      <Section title="3. Filling in the rota">
        <p style={{ marginTop: 0 }}>On the <strong>Rota</strong>, each staff member has a row and each day has a cell. Click a cell to open the code picker. Use the arrows at the top to move between weeks. Names, dates and totals stay in place while you scroll, so you never lose track of whose row you are on.</p>
        <p style={{ marginBottom: 10 }}><strong>Weekly or Monthly view.</strong> Use the <strong>Weekly</strong> / <strong>Monthly</strong> buttons at the top left. Weekly shows seven days,
          beginning on whichever day you have set in <strong>Settings</strong> — Sunday by default, or Monday
          if that is how your week runs. Monthly lets you pick any date range up to 45 days — handy for a pay period that runs, say, the 15th to the 15th rather than a calendar month. Use <strong>This month</strong> for the current calendar month, and the arrows to step forward or back by the same length of range. You can edit duties in either view.</p>
        <p style={{ marginBottom: 4 }}><strong>Three fast ways to enter a duty:</strong></p>
        <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>
          <li style={{ marginBottom: 5 }}><strong>Tap a colour chip</strong> — quickest on a phone.</li>
          <li style={{ marginBottom: 5 }}><strong>Type and press Enter</strong> — type a letter or two (like <Code>m</Code> or <Code>sl</Code>) and press Enter to pick the top match. Fastest on a laptop.</li>
          <li>Tap <strong>—</strong> to clear a cell.</li>
        </ul>
        <p style={{ marginBottom: 4 }}><strong>Made a mistake?</strong> Use the <strong>Undo</strong> button at the top of the page, or press Ctrl+Z (⌘Z on a Mac). It works for every change anywhere in the app — a duty you overwrote, a deleted code, a staff member you removed, a whole generated week. Hover over the button and it tells you what it will undo. Redo is the arrow beside it.</p>
        <p style={{ marginBottom: 4 }}><strong>Add a note to any duty.</strong> In the picker, tap <strong>+ Note</strong> to jot something like "left after 4 hours" or "swapped with Mariyam". A small blue dot marks cells that have a note, and all notes appear on the printed rota. Notes are just for your record — they don't change any counts.</p>
        <p style={{ marginBottom: 10 }}><strong>Need a code that doesn't exist yet?</strong> Tap <strong>+ New code</strong> right in the picker — give it a name, colour, and what it counts as (morning, night, off, etc.), and it's added and applied straight away. No need to leave the rota. You can rename or recolour it later on the <strong>Duty Codes</strong> page.</p>
        <p style={{ marginBottom: 4 }}><strong>More in the picker:</strong></p>
        <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>
          <li style={{ marginBottom: 5 }}><strong>+ Break</strong> — record a break time for that person on that day. It shows on the cell with a small cup.</li>
          <li style={{ marginBottom: 5 }}><strong>Copy</strong> and <strong>Paste</strong> — copy a duty (with its break) and paste it into other cells.</li>
          <li style={{ marginBottom: 5 }}><strong>+ Add post</strong> and <strong>+ 2nd duty</strong> — appear when posts or double duties are switched on (sections 7 and 8).</li>
          <li><strong>Mark as changed</strong> — records a swap or change (section 10).</li>
        </ul>
        <p style={{ marginBottom: 10 }}><strong>Row numbers.</strong> Every staff row is numbered down the left, and the same numbers appear on the printed rota, so you can tell at a glance how many staff are on the rota and refer to a row by its number in a handover or on WhatsApp.</p>
        <p>Your current duty codes (change these any time on the <strong>Duty Codes</strong> page):</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
          {data.codes.map((c) => (
            <span key={c.id} style={{ display: "inline-flex", alignItems: "center", gap: 6, background: T.mist, border: `1px solid ${T.line}`, borderRadius: 7, padding: "4px 9px", fontSize: 12.5 }}>
              <span style={{ width: 12, height: 12, borderRadius: 3, background: c.color, display: "inline-block" }} />
              <strong>{c.label}</strong>
            </span>
          ))}
        </div>
        <p style={{ marginBottom: 0, marginTop: 12 }}>The bottom rows show how many staff are on Morning, Afternoon, and Night each day, so you can see your coverage at a glance. Running a 4-shift roster (e.g. during Ramadan)? Turn on <strong>Evening shift</strong> in Settings and Evening gets its own coverage row, column and “Counts as” option.</p>
      </Section>

      <Section title="4. Duty codes, times and breaks">
        <p style={{ marginTop: 0 }}>Each department has its own duty codes on the <strong>Duty Codes</strong> page. For every code you choose a short code, a name, a colour, and what it <strong>counts as</strong> — Morning, Afternoon, Evening, Night duty, Other duty, Release duty, Off day, Sick leave, Family related leave, Medical leave or Other leave. The &ldquo;counts as&rdquo; choice decides how the code is added up in every total and report, so it is worth getting right.</p>
        <p><strong>Duty times.</strong> A code can have a start and end time (for example 07:30–15:30). The times show on the rota and on exports, so staff know exactly when they start.</p>
        <p style={{ marginBottom: 0 }}><strong>Breaks.</strong> A break belongs to one person on one day, so you add it from the cell with <strong>+ Break</strong> rather than on the code. Copy a cell to give the same duty and break to others quickly.</p>
      </Section>

      <Section title="5. Non-official days & payment">
        <p style={{ marginTop: 0 }}>Non-official days are public holidays and other days where duty counts for extra payment. A day becomes non-official in any of these ways:</p>
        <ul style={{ margin: "6px 0", paddingLeft: 20 }}>
          <li style={{ marginBottom: 5 }}><strong>Fridays</strong> — with <strong>All Fridays are non-official days</strong> switched on in Settings, every Friday is marked automatically.</li>
          <li style={{ marginBottom: 5 }}><strong>Tap a date</strong> at the top of the rota to mark or unmark that day.</li>
          <li>In <strong>Settings</strong>, use <strong>Add non-official dates</strong> to add a single day or a range, such as Eid holidays.</li>
        </ul>
        <p style={{ marginBottom: 0 }}>When someone works a duty on a non-official day, it is counted towards their non-official day payment in the totals on the rota, in Staff Records and in Statistics. A day with two duties still counts once for payment.</p>
      </Section>

      <Section title="6. The On-call row">
        <p style={{ marginTop: 0 }}>At the bottom of the rota, below your staff, there's an On-call row. For each day, use the dropdown to pick the staff member who is on call. Leave it blank if nobody is on call that day. On-call sits alongside the normal rota, so a person can be on call and also have a shift the same day; it does not replace their duty.</p>
        <p><strong>A note on payment:</strong> on-call is tracked separately from your non-official-day duty payments. Being on call does not add to a person's non-official-day duty count — that count is only for worked shifts. On-call days are recorded on their own.</p>
        <p style={{ marginBottom: 0 }}><strong>Where to see it:</strong> The <strong>Insights</strong> report shows a breakdown of on-call — how many days each person was on call, and how many of those fell on non-official days. The On-call row also appears on the printed rota and image exports.</p>
      </Section>

      <Section title="7. Posts — where someone is stationed">
        <p style={{ marginTop: 0 }}>A duty code says <em>when</em> someone works — morning, afternoon, night. A <strong>post</strong> says <em>where</em> they are while they work it: Front Gate, Security Room, Cashier, Reception. Together they read as <Code>M — Front Gate</Code>.</p>
        <p>Posts are useful for security teams, airports, guesthouses and restaurants, where the same person moves between stations from day to day. Most hospital wards never need them, so posts are <strong>switched off unless you turn them on</strong>.</p>
        <p><strong>Setting them up:</strong> turn on <em>Use posts on this rota</em> in Settings, then add your posts on the Duty Codes tab. Keep the list short and stable — the same names every week — so your records stay comparable over a month.</p>
        <p style={{ marginBottom: 0 }}>A post is chosen from your list rather than typed each time. That is deliberate: if one person types &ldquo;Front Gate&rdquo; and another types &ldquo;front gate&rdquo;, they become two different things and any count of them is wrong.</p>
      </Section>

      <Section title="8. Two duties in one day (double duties)">
        <p style={{ marginTop: 0 }}>Some teams work twice in a day — a split shift in a restaurant, or a double on a security roster. Switch on <strong>Allow two duties on the same day</strong> in Settings, and the picker gets a <strong>+ 2nd duty</strong> button (each duty can have its own post).</p>
        <p style={{ marginBottom: 0 }}><strong>How they count:</strong> both duties count towards the shift totals and the coverage rows, but the day itself counts once for days on duty and once for non-official day payment. Turning the setting off later only hides second duties; nothing recorded is deleted.</p>
      </Section>

      <Section title="9. Leave">
        <p style={{ marginTop: 0 }}>The <strong>Leave</strong> page shows every kind of leave in the department as coloured bars across the dates, so you can see at a glance who is away and where leave overlaps. Switch between <strong>Weekly</strong> and <strong>Monthly</strong>, and between the chart, the list, or both.</p>
        <p style={{ marginBottom: 4 }}><strong>Leave periods</strong> — for planned leave with a start and end date</p>
        <p style={{ marginTop: 0 }}>Annual leave, maternity, pre-maternity, paternity, emergency leave, and <strong>other extended leave</strong> with a name of your own, such as Study leave. Press <strong>Add leave</strong>, choose the person, the type and the dates. The period fills the rota automatically, shows as one band with its dates (for example &ldquo;AL (7 Jul – 9 Aug)&rdquo;), and counts every calendar day, including weekends and non-official days. You can also add and edit leave periods from the person&rsquo;s page on the <strong>Staff</strong> page.</p>
        <p style={{ marginBottom: 4 }}><strong>Leave codes</strong> — for day-by-day leave</p>
        <p style={{ marginTop: 0 }}>Sick leave <Code>SL</Code>, family related leave <Code>FRL</Code>, medical leave <Code>ML</Code> and other leave codes are entered in rota cells like any duty. They show on the Leave page too, and you can change or remove them there. Each code&rsquo;s <strong>counts as</strong> setting decides which kind of leave it adds to, so a code like <Code>N/FRL</Code> can count as FRL.</p>
        <p style={{ marginBottom: 0 }}>Staff on leave are never rostered by Smart Roster, leave is never counted as a duty, and the Leave page can be exported with <strong>Export</strong>.</p>
      </Section>

      <Section title="10. Recording a changed duty (duty exchanges)">
        <p style={{ marginTop: 0 }}>When a duty ends up different from what you originally rostered — a nurse asked to swap, or you moved her yourself — you can mark that on the cell, so the rota keeps a record of both the change and who asked for it.</p>
        <p style={{ marginBottom: 4, fontWeight: 700, color: T.ink }}>Mark it first, then change the duty</p>
        <p style={{ marginTop: 0 }}>
          This order matters. When you mark a cell, Easy Duty Rota saves whatever duty is
          in it <em>at that moment</em> as the original. So:
        </p>
        <ol style={{ margin: "6px 0 10px", paddingLeft: 20 }}>
          <li style={{ marginBottom: 5 }}>Click the cell that is about to change.</li>
          <li style={{ marginBottom: 5 }}>Tap <strong>Mark as changed</strong>, then choose <strong>Requested by staff</strong> or <strong>Changed by manager</strong>.</li>
          <li>Now set the new duty code.</li>
        </ol>
        <p style={{ marginBottom: 10 }}>
          If you change the duty first and mark it afterwards, the new duty gets saved as the
          "original" — which isn't what you want. If that happens, clear the mark, put the old
          code back, mark it, then set the new code again.
        </p>
        <p style={{ marginBottom: 4 }}><strong>What you'll see</strong></p>
        <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>
          <li style={{ marginBottom: 5 }}>A small round icon in the corner of the cell — a <strong>person</strong> for staff-requested, a <strong>briefcase</strong> for manager-changed.</li>
          <li style={{ marginBottom: 5 }}><strong>See original rota</strong> button at the top right — turn it on to view the rota as it was before any exchanges. Changed cells are outlined, the totals and coverage rows follow the original duties too, and editing is paused while you're in this view.</li>
          <li style={{ marginBottom: 5 }}>On the printed rota, a small <strong>S</strong> or <strong>M</strong> next to the duty, explained in the legend.</li>
          <li>In the <strong>Insights</strong> report, a <strong>Duty exchanges</strong> table showing per staff member how many changes were at their request and how many you made.</li>
        </ul>
        <p style={{ marginBottom: 0 }}>The mark stays until you clear it — changing the duty back to the original code does not remove it. To clear it, open the cell, tap the <strong>Changed</strong> button, then <strong>Clear mark</strong>. Applying a generated week over those dates also clears the marks on the cells it rewrites, and tells you how many before it does.</p>
      </Section>

      <Section title="11. When someone joins or leaves">
        <p style={{ marginTop: 0 }}>When a staff member resigns or moves to another department, <strong>do not delete them</strong> — that would erase their past duties and make old rotas and statistics wrong.</p>
        <p>Instead, in the <strong>Staff</strong> tab, open that person and set a <strong>Last working day</strong> (or use the <strong>Mark left</strong> button for today). They will:</p>
        <ul style={{ margin: "6px 0", paddingLeft: 20 }}>
          <li style={{ marginBottom: 5 }}>Disappear from rotas after that date</li>
          <li style={{ marginBottom: 5 }}>Still appear correctly in past rotas and reports</li>
          <li>Move into "Former staff", hidden until you tick <strong>Show former staff</strong></li>
        </ul>
        <p style={{ marginBottom: 0 }}>For a new joiner, set a <strong>Joining date</strong> so they don't show on rotas before they started. If someone comes back, use <strong>Reactivate</strong>.</p>
      </Section>

      <Section title="12. Ordering your staff list">
        <p style={{ margin: 0 }}>In the <strong>Staff</strong> tab, use the up and down arrows next to each name to set the order staff appear in. This order is used everywhere — the weekly rota, records, statistics, and printed PDFs, including the row numbers. The <strong>Sort A–Z</strong> button arranges everyone alphabetically in one click.</p>
      </Section>

      <Section title="13. Importing an old roster">
        <p style={{ marginTop: 0 }}>If last month&rsquo;s roster is in Excel, you don&rsquo;t need to type it again. On the <strong>Rota</strong>, press <strong>Import a roster</strong> and choose an Excel (.xlsx) or CSV file.</p>
        <Step n="1">The file is read on your own device — it is not uploaded anywhere.</Step>
        <Step n="2">A preview shows what was found, and asks only what it needs to: names that are not on your Staff list, codes your department doesn&rsquo;t have, and whether to replace duties already on those dates or only fill empty days.</Step>
        <Step n="3">Nothing is saved until you check the preview and press add. The whole import is one step, so one <strong>Undo</strong> takes it all back.</Step>
        <p style={{ marginBottom: 0, marginTop: 10 }}>Importing history helps Smart Roster share nights and weekends fairly from the start.</p>
        <p style={{ marginBottom: 4, marginTop: 14 }}><strong>Copying, swapping and repeating duties.</strong> On the <strong>Rota</strong>, press <strong>Actions</strong>:</p>
        <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>
          <li style={{ marginBottom: 5 }}><strong>Copy a week to…</strong> — next week, several weeks, or every week up to a date.</li>
          <li style={{ marginBottom: 5 }}><strong>Copy a month</strong> — into another month, lined up by weekday.</li>
          <li style={{ marginBottom: 5 }}><strong>Copy one person&rsquo;s duties</strong> to another person, for the dates you pick.</li>
          <li style={{ marginBottom: 5 }}><strong>Swap two people</strong> for the dates you pick.</li>
          <li><strong>Repeat a pattern</strong> — for example M M A A N N OFF OFF for one person, from a start date.</li>
        </ul>
        <p style={{ marginBottom: 0 }}>Each one shows a preview first. Leave is never written over or copied, and you choose whether days that already have a duty are kept or replaced. One <strong>Undo</strong> takes the whole action back.</p>
      </Section>

      <Section title="14. Reports & printing">
        <p style={{ marginTop: 0 }}>Under <strong>Reports</strong> you will find <strong>Statistics</strong> (charts, including leave by type and duties per person), <strong>Staff Records</strong> (totals per person for a date range you choose) and <strong>Insights</strong> (section 15). The rota itself also shows each person&rsquo;s totals at the end of their row.</p>
        <p>The <strong>Export</strong> button opens an export view with these choices:</p>
        <ul style={{ margin: "6px 0", paddingLeft: 20 }}>
          <li style={{ marginBottom: 5 }}><strong>Print / Save as PDF</strong> — a clean printable version for your records or the noticeboard. Choose portrait or landscape; long date ranges use a compact layout.</li>
          <li style={{ marginBottom: 5 }}><strong>Save as image</strong> — the same layout as a picture, ready to share on WhatsApp. Usually the easier option on a phone. Available for ranges up to 30 days.</li>
          <li><strong>Export Excel</strong> — the rota as a spreadsheet with its colours, each person&rsquo;s totals, the daily coverage rows and a staff list, ready for Excel or Google Sheets.</li>
        </ul>
        <p style={{ marginBottom: 0 }}>Your logo, if you have set one, appears on PDFs and images.</p>
      </Section>

      <Section title="15. Digging into the details (Insights)">
        <p style={{ marginTop: 0 }}><strong>Insights</strong>, under <strong>Reports</strong>, answers specific questions about who did what. Pick a date range at the top, then use any of these:</p>
        <ul style={{ margin: "6px 0", paddingLeft: 20 }}>
          <li style={{ marginBottom: 6 }}><strong>Staff breakdown</strong> — choose a nurse to see every duty code she worked, split by day of the week, with Fridays, Saturdays, and non-official days shown separately.</li>
          <li style={{ marginBottom: 6 }}><strong>Quick question</strong> — build a sentence like "How many times did Aminath do M on a Friday?" and get an instant answer.</li>
          <li style={{ marginBottom: 6 }}><strong>Who did a code the most</strong> — pick a code and see which staff did it most often, ranked.</li>
          <li style={{ marginBottom: 6 }}><strong>Duty exchanges</strong> — how many duties were changed for each staff member, split by staff-requested and manager-changed.</li>
          <li><strong>Compare two staff</strong> — see two nurses' duty counts side by side.</li>
        </ul>
        <p style={{ marginBottom: 0 }}>Leave days are never counted as duty here, and you can export the staff breakdown to PDF.</p>
      </Section>

      <Section title="16. Managing more than one department">
        <p style={{ marginTop: 0 }}>If you run more than one ward or unit, you don&rsquo;t need a separate login for each. Use the department button at the top left — the one showing your current department name.</p>
        <ul style={{ margin: "6px 0", paddingLeft: 20 }}>
          <li style={{ marginBottom: 5 }}><strong>Switch</strong> — tap any department in the list to open its rota.</li>
          <li style={{ marginBottom: 5 }}><strong>Add department</strong> — creates a fresh rota with its own staff, codes, settings and logo.</li>
          <li style={{ marginBottom: 5 }}><strong>Rename this department</strong> — change its name in the list.</li>
          <li><strong>Delete this department</strong> — removes it and all of its rota data. This cannot be undone, and you always keep at least one department.</li>
        </ul>
        <p style={{ marginBottom: 0 }}>Departments are completely separate: staff, duty codes, statistics and exports never mix between them. Undo works within one department — switching to another starts a fresh trail, so you can never undo one ward's change into another's.</p>
      </Section>

      <Section title="17. Sharing the rota with your team">
        <p style={{ marginTop: 0 }}>Instead of sending screenshots, invite your staff once and they always see the latest rota on their own phone.</p>
        <Step n="1">On the <strong>Staff</strong> page, add the person&rsquo;s email address to their row.</Step>
        <Step n="2">In the <strong>Access</strong> column, press <strong>Invite</strong> and choose the access level: <strong>Employee</strong> (can view only) or <strong>Manager</strong> (can edit rotas).</Step>
        <Step n="3">Press <strong>Copy link</strong> and send it to them, for example on WhatsApp. The link works for 14 days.</Step>
        <Step n="4">They sign in or create an account, accept, and see their own duties on <strong>Home</strong>.</Step>
        <ul style={{ margin: "10px 0", paddingLeft: 20 }}>
          <li style={{ marginBottom: 5 }}><strong>Owner</strong> — the person whose department it is. Only the owner can invite people and change access levels, and the department is covered by the owner&rsquo;s plan.</li>
          <li style={{ marginBottom: 5 }}><strong>Manager</strong> — can build and edit the rota and use Smart Roster and Ini.</li>
          <li><strong>Employee</strong> — can see the rota and their own duties, and export PDFs, but cannot change anything.</li>
        </ul>
        <p style={{ marginBottom: 0 }}>See everyone who can open your departments in <strong>Members</strong>, from Home or Your account. Removing someone&rsquo;s email from a staff row does not remove their access — do that in Members.</p>
      </Section>

      <Section title="18. Your account, plan & data">
        <ul style={{ margin: 0, paddingLeft: 20 }}>
          <li style={{ marginBottom: 6 }}><strong>It saves automatically.</strong> There&rsquo;s no save button — every change is kept.</li>
          <li style={{ marginBottom: 6 }}><strong>It works across devices.</strong> Log in on your laptop and your phone with the same email and you&rsquo;ll see the same rota.</li>
          <li style={{ marginBottom: 6 }}><strong>Your rota is private.</strong> Only you and the people you invite can see it.</li>
          <li style={{ marginBottom: 6 }}><strong>Two people editing at once?</strong> If someone else saves the rota while you have it open, a banner warns you. If your changes clash, your edit is kept aside and offered back to you, so nothing is lost silently.</li>
          <li style={{ marginBottom: 6 }}><strong>Undo lasts for the session.</strong> It remembers your last 20 changes while the page is open. Closing or reloading the page starts it fresh, so undo anything you want reversed before you leave.</li>
          <li style={{ marginBottom: 6 }}><strong>Plans and payment.</strong> See and change your plan from <strong>My plan</strong>. Pay by card through the BML Payment Gateway, or by bank transfer. Plans never renew automatically — you choose when to renew.</li>
          <li style={{ marginBottom: 6 }}><strong>Quotations and proforma invoices.</strong> In <strong>Your account</strong>, use <strong>Generate a quotation</strong> to download a PDF for your procurement or finance office.</li>
          <li><strong>Forgot your password?</strong> Use the &ldquo;Forgot password?&rdquo; link on the login screen. You&rsquo;ll get an email with a link — open it on the same device and choose a new password.</li>
        </ul>
      </Section>

      <Section title="19. Smart Roster">
        <p style={{ marginTop: 0 }}>
          Smart Roster builds a fair roster for a week or a whole month. It is included from the <strong>Standard plan</strong>. It
          works well for most wards, but always check the result before applying it, and use Undo if anything looks wrong.
        </p>
        <p style={{ marginBottom: 4, fontWeight: 700, color: T.ink }}>Three steps</p>
        <Step n="1"><strong>Ward needs</strong> — how many staff each shift needs, how many seniors, and which code to write for each kind of duty.</Step>
        <Step n="2"><strong>Your staff</strong> — what one person gets in a week, staff exceptions, and personal rules for individuals.</Step>
        <Step n="3"><strong>Make the roster</strong> — generate, compare, and apply.</Step>
        <p style={{ marginTop: 10 }}>It checks whether a roster is possible before it starts, and tells you with exact numbers if something would make it impossible.</p>
        <p style={{ marginBottom: 4, fontWeight: 700, color: T.ink }}>What the settings mean</p>
        <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>
          <li style={{ marginBottom: 6 }}><strong>How many staff on each shift</strong> — the fewest and most you want on Morning, Afternoon, Evening and Night. Set a shift to 0 if your ward doesn't run it.</li>
          <li style={{ marginBottom: 6 }}><strong>…of whom senior / in-charge / team leader</strong> — how many of the people on that shift must be able to take charge. Set to 0 if it doesn't matter. The word is yours to choose in Staff exceptions.</li>
          <li style={{ marginBottom: 6 }}><strong>What one person gets in a week</strong> — how many of each shift, how many off days, and how many duties in total. "Fewest" is a goal; "Most" is a limit, and each column's <strong>How strongly</strong> setting decides whether it can bend.</li>
          <li style={{ marginBottom: 6 }}><strong>How strongly</strong> — <strong>Must</strong> is never broken, the <strong>Protect</strong> and <strong>Bend</strong> levels give way in order (Bend first goes first, Protect most is held longest), and <strong>Ignore</strong> switches the limit off.</li>
          <li style={{ marginBottom: 6 }}><strong>In a row — most</strong> — how many of the same shift can come together before a change. Two nights together is normal; keeping the others to about three stops someone from getting a whole week of afternoons.</li>
          <li style={{ marginBottom: 6 }}><strong>In a row — fewest</strong> — asks for that shift to come in runs of at least that many when someone gets more than one: two nights together rather than two singles. It is a goal, not a limit, and while <strong>Fewest</strong> asks for at least one of that shift, it never comes before someone getting their first.</li>
          <li style={{ marginBottom: 6 }}><strong>Staff exceptions</strong> — tick a shift for anyone who only ever does that one. Tick <strong>Senior</strong> (or whatever your ward calls it) for anyone who can take charge. Use <strong>Skip</strong> for anyone whose duties you enter by hand.</li>
          <li style={{ marginBottom: 6 }}><strong>Duty rules</strong> — which shifts may or may not follow each other. The usual ones are already set: no morning, afternoon or evening straight after a night.</li>
          <li><strong>Which code to write</strong> — if you have more than one code for the same duty type, pick the one the generator should use. The rest day after nights is the most important one to check.</li>
        </ul>
        <p style={{ marginBottom: 4, fontWeight: 700, color: T.ink }}>Personal rules</p>
        <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>
          <li style={{ marginBottom: 6 }}>Give one person their own limits, different from everyone else&rsquo;s.</li>
          <li style={{ marginBottom: 6 }}>Fix a weekly pattern, such as &ldquo;Always Night on Thursday&rdquo; or &ldquo;Always off on Friday&rdquo;.</li>
          <li>Each rule is a <strong>Must</strong> (never broken) or a <strong>Try</strong> (kept when possible).</li>
        </ul>
        <p style={{ marginBottom: 4, fontWeight: 700, color: T.ink }}>Generating</p>
        <Step n="1">Pick the week or the month. A week defaults to next week; the label says which day your week begins on (change it in <strong>Settings</strong>).</Step>
        <Step n="2">Press <strong>Generate this week</strong> or <strong>Generate this month</strong>. Tick <strong>Keep duties already on the rota</strong> if you have already entered some duties that must stay.</Step>
        <Step n="3">Not happy? Press <strong>Show another option</strong> to see a different roster, and pick the one you like best.</Step>
        <Step n="4">Read the result. The banner tells you if any shift is uncovered (with the exact numbers), if a setting couldn&rsquo;t be fully met, or if a shift has no one in charge.</Step>
        <Step n="5">Press <strong>Apply to rota</strong>. It asks you to confirm, writes the duties, and takes you to that week on the Rota. If anything looks wrong, press <strong>Undo</strong> straight away — it puts the rota back exactly as it was.</Step>
        <p style={{ marginBottom: 4, marginTop: 10, fontWeight: 700, color: T.ink }}>What it will and won't do</p>
        <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>
          <li style={{ marginBottom: 6 }}>It <strong>covers every shift first</strong>, then shares the duty types fairly. A fair week shows a mix along each row — not five afternoons in a row.</li>
          <li style={{ marginBottom: 6 }}>It <strong>respects approved duty requests</strong>. Approve a request on the Duty Requests tab before generating and the generator will honour it.</li>
          <li style={{ marginBottom: 6 }}>It <strong>skips staff who are on recorded leave</strong> automatically — annual leave, maternity, and any leave period set on the Staff tab.</li>
          <li style={{ marginBottom: 6 }}>It <strong>only rosters staff employed that week</strong>. Someone who left last month or hasn't joined yet will not appear in the generated week, and it says so.</li>
          <li style={{ marginBottom: 6 }}>It <strong>carries recent history forward</strong>. Someone who did a lot of nights last week gets fewer this week. Set how far back to look under <strong>More rules → Look back at recent duties</strong>.</li>
          <li style={{ marginBottom: 6 }}>It <strong>does not move recorded leave</strong> or any cell marked as sick leave, family related leave, or medical leave — those stay exactly as they are.</li>
          <li>It <strong>cannot guarantee a perfect result every time</strong>. Some combinations of staff numbers and rules are impossible — it tells you with the exact numbers so you know what to change.</li>
        </ul>
        <p style={{ marginBottom: 4, fontWeight: 700, color: T.ink }}>The totals table below the preview</p>
        <p style={{ marginTop: 0, marginBottom: 0 }}>
          After generating, a table shows each person's totals across a date range you choose —
          this year, this month, the last three months, or any range you set. The proposed week is
          counted in when it falls inside the range, replacing whatever is currently on those dates.
          Non-official duties are shown separately because they carry extra pay — a small gap in one
          week becomes a large one by December.
        </p>
      </Section>

      <Section title="20. Ini, your rota assistant">
        <p style={{ marginTop: 0 }}>Write what you need in plain words, in English or mixed with Dhivehi, and Ini turns it into a checklist. Nothing changes until you press Add.</p>
        <p style={{ marginBottom: 4, fontWeight: 700, color: T.ink }}>What Ini can do:</p>
        <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>
          <li style={{ marginBottom: 5 }}><strong>Leave:</strong> “Ali annual leave 10 to 12 November”</li>
          <li style={{ marginBottom: 5 }}><strong>Put a duty or code in the rota:</strong> “Ali night duty on 9 November”, “Fathimath SL on the 16th”</li>
          <li style={{ marginBottom: 5 }}><strong>Requests for Smart Roster:</strong> “Aishath wants off on the 15th”</li>
          <li style={{ marginBottom: 5 }}><strong>Clear or swap:</strong> “Clear Mohamed 18 to 20 Nov”, “Swap Aminath and Nasha on the 21st”</li>
          <li style={{ marginBottom: 5 }}><strong>Copy or repeat:</strong> “Copy this week to the next 2 weeks”, “Copy December into January”, “Give Nasha the same duties as Aminath next week”, “Mohamed M M A A N N OFF OFF from the 20th”</li>
          <li style={{ marginBottom: 5 }}><strong>Non-official days:</strong> “Make 24 November non-official”</li>
          <li style={{ marginBottom: 5 }}><strong>Weekly offs:</strong> “Aminath off every Friday and Saturday in November”</li>
          <li style={{ marginBottom: 5 }}><strong>Settings:</strong> “Nasha only does nights”, “At least 2 offs a week”</li>
          <li><strong>Build:</strong> “Build the December roster”</li>
        </ul>
        <p><strong>Instruction or wish?</strong> “Ali night duty on the 9th” writes N into the rota now. “Ali wants nights on the 9th” saves a request that Smart Roster honours when it builds.</p>
        <p><strong>Checking and undoing:</strong> read each line before pressing Add, untick anything you don’t want, and fix the person if needed. Everything you add from one note can be reverted with one Undo. Press Undo before refreshing the page, because a refresh clears the Undo list.</p>
        <p><strong>What Ini won’t do:</strong> billing and plans, members and invites, deleting staff or departments, or changing other departments.</p>
        <p style={{ marginBottom: 0 }}><strong>Limits:</strong> on Standard, Plus, Pro and Custom, 50 notes per department each month (10 during a free trial).</p>
      </Section>

      <Section title="Still stuck? Message us">
        <p style={{ marginTop: 0 }}>
          If something isn't working, you're not sure how to do something, or you'd like a feature
          added — send us a message on WhatsApp. It helps if you say what you were trying to do and
          what happened instead.
        </p>
        <a href={SUPPORT_LINK} target="_blank" rel="noreferrer" style={{
          display: "inline-flex", alignItems: "center", gap: 8, background: T.lagoon, color: "#fff",
          fontWeight: 700, fontSize: 13.5, padding: "10px 18px", borderRadius: 8,
          textDecoration: "none", marginTop: 4,
        }}>
          <MessageCircle size={16} /> Message us on WhatsApp
        </a>
      </Section>
    </div>
  );
}

function SettingsTab({ data, update, canUseLogo = true, orgName = "", onSaveOrgName = null, canEditOrgName = false, onOpenNonOfficial = null }) {
  // Kept in local state with its own Save button because this one field lives
  // in the organisations table, not in rota_data — it cannot ride along with
  // the rota's autosave like everything else on this tab.
  const [orgDraft, setOrgDraft] = useState(orgName);
  const [orgSaving, setOrgSaving] = useState(false);
  const [orgSaved, setOrgSaved] = useState(false);
  useEffect(() => { setOrgDraft(orgName); }, [orgName]);
  const commitOrgName = async () => {
    if (!onSaveOrgName) return;
    setOrgSaving(true); setOrgSaved(false);
    const ok = await onSaveOrgName(orgDraft.trim());
    setOrgSaving(false);
    if (ok) { setOrgSaved(true); setTimeout(() => setOrgSaved(false), 2500); }
    else alert("Could not save the organisation name. Please check your connection and try again.");
  };


  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card>
        <Field label="Organisation name (hospital, resort or company)">
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input style={{ ...inputStyle, maxWidth: 380 }} value={orgDraft}
              disabled={!canEditOrgName}
              placeholder="e.g. ADK Hospital"
              onChange={(e) => { setOrgDraft(e.target.value); setOrgSaved(false); }} />
            {canEditOrgName && (
              <Btn small onClick={commitOrgName} disabled={orgSaving || orgDraft.trim() === orgName.trim()}>
                {orgSaving ? "Saving…" : "Save"}
              </Btn>
            )}
            {orgSaved && <span style={{ fontSize: 12.5, color: T.lagoon, fontWeight: 700 }}>✓ Saved</span>}
          </div>
        </Field>
        <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 6 }}>
          Appears above the department name on every export. Leave blank to show nothing.
        </div>
      </Card>

      <Card>
        <Field label="Area / ward name (shown at the top)">
          <input style={{ ...inputStyle, maxWidth: 380 }} value={data.title}
            onChange={(e) => update((d) => { d.title = e.target.value; return d; })} />
        </Field>
      </Card>

      <h2 style={{ margin: "6px 0 0", fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 17 }}>Logo</h2>
      <Card>
        {!canUseLogo && (
          <div style={{
            background: "#FFF8E7", border: "1px solid #EBDCB2", borderRadius: 8,
            padding: "10px 14px", marginBottom: 14, fontSize: 13, color: "#7A6320",
            display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
          }}>
            <span>🔒 Adding your own logo is a <strong>Plus</strong> feature.</span>
            <a href={`https://wa.me/9607666261?text=${encodeURIComponent("Hi! I'd like to upgrade my DutyRota plan to add a company logo.")}`}
               target="_blank" rel="noreferrer"
               style={{ background: "#0D4F61", color: "#fff", fontWeight: 700, fontSize: 12, padding: "6px 13px", borderRadius: 6, textDecoration: "none", whiteSpace: "nowrap" }}>
              Upgrade on WhatsApp
            </a>
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap", opacity: canUseLogo ? 1 : 0.55, pointerEvents: canUseLogo ? "auto" : "none" }}>
          {canUseLogo && data.logo ? (
            <img src={data.logo} alt="Logo" style={{ height: 76, maxWidth: 240, objectFit: "contain", border: `1px solid ${T.line}`, borderRadius: 8, padding: 8, background: "#fff" }} />
          ) : (
            <div style={{ height: 76, width: 140, border: `1px dashed ${T.line}`, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: T.inkSoft }}>No logo</div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <label style={{
              fontFamily: "inherit", fontSize: 13, fontWeight: 700, cursor: "pointer",
              background: T.lagoon, color: "#fff", padding: "9px 15px", borderRadius: 8,
              display: "inline-flex", alignItems: "center", gap: 7,
            }}>
              <Image size={14} /> {canUseLogo && data.logo ? "Replace logo" : "Upload logo"}
              <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: "none" }}
                disabled={!canUseLogo}
                onChange={(e) => {
                  const file = e.target.files && e.target.files[0];
                  e.target.value = "";
                  if (!file) return;
                  // Shrink before storing: the logo travels inside rota_data, so a
                  // full-size photo would bloat every save. 480px keeps it sharp at
                  // the header and export sizes, including on retina screens.
                  const reader = new FileReader();
                  reader.onload = () => {
                    const img = new window.Image();
                    img.onload = () => {
                      const maxW = 480, maxH = 240;
                      let w = img.width, h = img.height;
                      const scale = Math.min(maxW / w, maxH / h, 1);
                      w = Math.round(w * scale); h = Math.round(h * scale);
                      const canvas = document.createElement("canvas");
                      canvas.width = w; canvas.height = h;
                      canvas.getContext("2d").drawImage(img, 0, 0, w, h);
                      const out = canvas.toDataURL("image/png"); // PNG keeps transparency
                      if (out.length > 700000) { window.alert("That image is too large even after resizing. Try a simpler logo file."); return; }
                      update((d) => { d.logo = out; return d; });
                    };
                    img.onerror = () => window.alert("Sorry, that image could not be read. Try a PNG or JPG.");
                    img.src = reader.result;
                  };
                  reader.onerror = () => window.alert("Sorry, that file could not be read.");
                  reader.readAsDataURL(file);
                }} />
            </label>
            {canUseLogo && data.logo && (
              <Btn kind="danger" small onClick={() => { if (window.confirm("Remove the logo?")) update((d) => { d.logo = ""; return d; }); }}>
                <Trash2 size={14} /> Remove
              </Btn>
            )}
          </div>
        </div>
        <div style={{ fontSize: 12.5, color: T.inkSoft, marginTop: 10 }}>
          Appears on the right of the header and on every PDF and image export. PNG with a transparent background looks best. Images are resized automatically.
        </div>
      </Card>

      <div style={{ marginTop: 10 }}>
        <Field label="Type of workplace">
          <select style={{ ...inputStyle, maxWidth: 380, cursor: "pointer" }}
            value={data.industry || ""}
            onChange={(e) => update((d) => { d.industry = e.target.value; return d; })}>
            <option value="">Select your workplace type…</option>
            <option value="hospital">Hospital or clinic</option>
            <option value="resort">Resort or hotel</option>
            <option value="guesthouse">Guesthouse</option>
            <option value="airport">Airport or airline</option>
            <option value="security">Security</option>
            <option value="restaurant">Restaurant or café</option>
            <option value="factory">Factory or plant</option>
            <option value="other">Other</option>
          </select>
        </Field>
        {!data.industry && (
          <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 6 }}>
            Helps us improve the app for your industry. Takes one second and is never shared.
          </div>
        )}
      </div>

      <h2 style={{ margin: "6px 0 0", fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 17 }}>The week</h2>
      <Card>
        <Field label="A week begins on">
          <select style={{ ...inputStyle, width: "auto", cursor: "pointer" }}
            value={data.weekStartsOn ?? 0}
            onChange={(e) => update((d) => { d.weekStartsOn = Number(e.target.value); return d; })}>
            <option value={0}>Sunday — Sunday to Saturday</option>
            <option value={1}>Monday — Monday to Sunday</option>
          </select>
        </Field>
        <div style={{ fontSize: 12.5, color: T.inkSoft, marginTop: 10, lineHeight: 1.6 }}>
          Which seven days the Weekly Rota shows, and the seven the Smart Roster plans and counts
          its weekly limits over — so a "five duties a week" rule is measured across your week, not
          somebody else's. It changes nothing about the duties themselves: nobody's shift moves, and
          non-official days are set separately below.
        </div>
      </Card>

      <h2 style={{ margin: "6px 0 0", fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 17 }}>Shifts</h2>
      <Card>
        <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
          <input type="checkbox" checked={!!data.eveningEnabled}
            onChange={(e) => update((d) => {
              const on = e.target.checked;
              d.eveningEnabled = on;
              // Convenience on enable: the stock E / E(R) codes start counting
              // as Evening duty. Disabling changes nothing — codes keep their
              // Evening category (still fully counted in totals and payment;
              // only the E column, coverage row and chart segment hide).
              if (on) {
                d.codes.forEach((c) => {
                  const cc = (c.code || "").toUpperCase();
                  if (c.counts === "other" && (cc === "E" || cc === "E(R)")) c.counts = "evening";
                });
              }
              return d;
            })}
            style={{ accentColor: T.lagoon, width: 16, height: 16 }} />
          Enable Evening shift (for 4-shift rosters)
        </label>
        <div style={{ fontSize: 12.5, color: T.inkSoft, marginTop: 6 }}>
          {data.eveningEnabled
            ? "Evening has its own coverage row, column and \u201cCounts as\u201d option, and your E / E(R) codes count as Evening duty."
            : "Off by default \u2014 most units run 3 shifts. Turn on for a 4-shift roster (e.g. Ramadan): Evening gets its own coverage row and column, and your E / E(R) codes automatically count as Evening duty. Turning it off later only hides the Evening column and row \u2014 evening shifts still count in totals and payment."}
        </div>
      </Card>

      <h2 style={{ margin: "6px 0 0", fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 17 }}>Posts</h2>
      <Card>
        <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
          <input type="checkbox" checked={!!data.postsEnabled}
            onChange={(e) => update((d) => { d.postsEnabled = e.target.checked; return d; })}
            style={{ accentColor: T.lagoon, width: 16, height: 16 }} />
          Use posts on this rota
        </label>
        <div style={{ fontSize: 12.5, color: T.inkSoft, marginTop: 6 }}>
          {data.postsEnabled
            ? "Each duty can also record where the person is stationed \u2014 Front Gate, Security Room, Cashier. Set the list up on the Duty Codes tab."
            : "Off by default. Turn this on if you need to record where someone is stationed as well as which duty they work \u2014 common for security teams, airports and restaurants. Turning it off later only hides posts; nothing recorded is deleted."}
        </div>
      </Card>

      <h2 style={{ margin: "6px 0 0", fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 17 }}>Double duties</h2>
      <Card>
        <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
          <input type="checkbox" checked={!!data.splitEnabled}
            onChange={(e) => update((d) => { d.splitEnabled = e.target.checked; return d; })}
            style={{ accentColor: T.lagoon, width: 16, height: 16 }} />
          Allow two duties on the same day
        </label>
        <div style={{ fontSize: 12.5, color: T.inkSoft, marginTop: 6 }}>
          {data.splitEnabled
            ? "A day can hold two duties \u2014 a morning and an evening, say. Both count towards the shift totals and towards coverage, but the day itself counts once for days on duty and for non-official day payment."
            : "Off by default. Turn this on if someone can work twice in one day, such as a split shift in a restaurant or a double on a security roster. Turning it off later only hides the second duty; nothing recorded is deleted."}
        </div>
      </Card>

      {/* Non-official days moved to a screen of their own, because managers
          use them far more often than anything else here. */}
      <h2 style={{ margin: "6px 0 0", fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 17 }}>Non-official days</h2>
      <Card>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span style={{ flex: "1 1 260px", fontSize: 13.5, color: T.inkSoft }}>
            {weeklyNonOffOf(data).length ? `Every ${weeklyWords(weeklyNonOffOf(data))}` : "No weekly day"}
            {(data.nonOfficial || []).length ? `, plus ${data.nonOfficial.length} marked ${data.nonOfficial.length === 1 ? "date" : "dates"}` : ""}.
            {" "}Non-official days now have their own screen in the menu.
          </span>
          {onOpenNonOfficial && <Btn small onClick={onOpenNonOfficial}><HolidayIcon size={13} /> Open Non-official days</Btn>}
        </div>
      </Card>

    </div>
  );
}

/* ─────────────────── Duty codes ───────────────────
   Lifted out of Settings onto a screen of its own. Settings is about how
   a department behaves; this is the vocabulary of duties it uses, which
   managers edit far more often and shouldn't have to scroll to find.     */
function DutyCodesTab({ data, update, canEdit = true }) {
  /* Codes in four groups, as tiles; tapping one opens it in the edit panel
     (beside the groups on a laptop, under them on a phone). A shift can
     carry its hours (start, end: "08:00"), shown on its tile and in the
     legend of every export: "M = Morning duty (08:00–16:00)". Codes saved
     before times existed simply have none, and nothing about them changes. */
  const empty = { code: "", label: "", color: "#F7C35F", counts: "morning", start: "", end: "" };
  const [form, setForm] = useState(null);
  const panelRef = useRef(null);
  const openForm = (f) => {
    setPostForm(null);
    setForm({ start: "", end: "", ...f });
    // On a phone the panel moves above the groups: bring it into view.
    setTimeout(() => {
      if (!panelRef.current || window.innerWidth >= 900) return;
      const top = panelRef.current.getBoundingClientRect().top + window.scrollY - 70;
      window.scrollTo({ top: Math.max(0, top), behavior: "auto" });
    }, 60);
  };

  /* ── Posts ──
     A post is where someone is stationed while working a duty: Front Gate,
     Security Room, Cashier. Kept as a fixed list the manager sets up, not
     free text, so "Front Gate" and "front gate" cannot both end up in a
     month of data and make the counts meaningless later. */
  const posts = data.posts || [];
  const [postForm, setPostForm] = useState(null);

  const savePost = () => {
    const name = (postForm.name || "").trim();
    if (!name) { window.alert("Give the post a name."); return; }
    const clash = posts.some((x) => x.id !== postForm.id && x.name.toLowerCase() === name.toLowerCase());
    if (clash) { window.alert(`There is already a post called "${name}".`); return; }
    update((d) => {
      const list = [...(d.posts || [])];
      const at = list.findIndex((x) => x.id === postForm.id);
      if (at >= 0) list[at] = { ...list[at], name };
      else list.push({ id: uid(), name });
      d.posts = list;
      return d;
    });
    setPostForm(null);
  };

  const removePost = (id) => {
    const post = posts.find((x) => x.id === id);
    if (!post) return;
    if (!window.confirm(`Delete the post "${post.name}"? Duties already recorded against it keep their duty; only the post is removed.`)) return;
    update((d) => {
      d.posts = (d.posts || []).filter((x) => x.id !== id);
      /* Clear the post from any cell that used it, leaving the duty itself
         untouched. Without this a cell would point at a post that no longer
         exists and would show blank with no explanation. */
      Object.values(d.cells || {}).forEach((day) => {
        if (!day || typeof day !== "object" || Array.isArray(day)) return;
        Object.keys(day).forEach((sid) => {
          const entries = entriesOf(day[sid]);
          if (!entries.some((e) => e.post === id)) return;
          const kept = entries.map((e) => (e.post === id ? { ...e, post: "" } : e));
          day[sid] = (kept.length === 1 && !kept[0].post) ? kept[0].code : kept;
        });
      });
      return d;
    });
  };
  // 32 colours, the same set as the redesign; any other colour from the picker.
  const palette = [
    "#F7C35F", "#9BD08A", "#F0A08F", "#7FB2E5", "#FFC48A", "#F28B82", "#A8E6D9", "#D9C7F7",
    "#2F6FB5", "#C5F277", "#FFE08A", "#F9A8C9", "#E3A8EE", "#F7CF4F", "#9CC8F2", "#F5B2A6",
    "#E8604C", "#8FD3F5", "#7ED9B5", "#B9C7FF", "#C9B8A6", "#B7E0A5", "#1F9E8F", "#7B4FBF",
    "#1E7A4D", "#B3261E", "#DCE6EE", "#E6E0FA", "#CFD8DC", "#FFFFFF", "#4A5560", "#0E3A47",
  ];
  const SHIFT_COUNTS = ["morning", "afternoon", "evening", "night", "other", "release"];
  const isShift = (counts) => SHIFT_COUNTS.includes(counts);
  const save = () => {
    const code = (form.code || "").trim();
    if (!code) { window.alert("Give the code a short name, e.g. M or CL."); return; }
    const clash = data.codes.some((c) => c.id !== form.id && (c.code || "").trim().toLowerCase() === code.toLowerCase());
    if (clash) { window.alert(`There is already a code called "${code}".`); return; }
    const shift = isShift(form.counts);
    const start = shift ? (form.start || "") : "";
    const end = shift ? (form.end || "") : "";
    if ((start && !end) || (!start && end)) { window.alert("Enter both the start and the end time, or leave both empty."); return; }
    const saved = { ...form, code };
    // Hours only belong to a shift; an off day or leave never keeps old ones.
    if (start && end) { saved.start = start; saved.end = end; } else { delete saved.start; delete saved.end; }
    update((d) => {
      if (saved.id) { const i = d.codes.findIndex((c) => c.id === saved.id); d.codes[i] = saved; }
      else d.codes.push({ ...saved, id: uid() });
      return d;
    });
    setForm(null);
  };
  const removeCode = (id) => {
    // Deleting a code also clears it from every cell that used it, so the
    // count of what is about to disappear is worth showing first.
    const c = data.codes.find((x) => x.id === id);
    // Counts cells using this code in EITHER shape: a plain code id, or one
    // entry inside a list. A raw comparison would miss the second.
    const used = Object.values(data.cells || {})
      .reduce((n, day) => (!day || typeof day !== "object") ? n
        : n + Object.values(day)
            .filter((v) => entriesOf(v).some((e) => e.code === id)).length, 0);
    if (!window.confirm(
      `Delete the ${c ? c.code : ""} code?` +
      (used ? `\n\nIt is used on ${used} ${used === 1 ? "duty" : "duties"}, and those cells will be emptied.` : "") +
      `\n\nUndo will bring it back if you change your mind.`
    )) return;
    update((d) => {
      d.codes = d.codes.filter((c2) => c2.id !== id);
      Object.values(d.cells || {}).forEach((day) => {
        /* A day should be an object of staffId -> duty. Some saved rotas
           contain a stray value that isn't (seen in real data), and writing
           into it throws. The previous code only ever called delete, which
           fails silently on such a value, so this was never visible. Skip
           anything that isn't a proper day rather than crash the app. */
        if (!day || typeof day !== "object" || Array.isArray(day)) return;
        Object.keys(day).forEach((sid) => {
          const kept = entriesOf(day[sid]).filter((e) => e.code !== id);
          if (!kept.length) { delete day[sid]; return; }
          // A split duty that loses one duty keeps the other, and returns to
          // a plain code id when a single untasked duty is all that remains.
          day[sid] = (kept.length === 1 && !kept[0].post) ? kept[0].code : kept;
        });
      });
      return d;
    });
  };

  const countsLabel = { morning: "Morning duty", afternoon: "Afternoon duty", evening: "Evening duty", night: "Night duty", other: "Other duty", release: "Release duty", off: "Off day", sl: "Sick leave (SL)", frl: "Family related leave (FRL)", ml: "Medical leave (ML)", leave: "Other leave" };
  const shortCounts = { morning: "Morning", afternoon: "Afternoon", evening: "Evening", night: "Night", other: "Other duty", release: "Release duty", off: "Off day", sl: "Sick leave", frl: "Family related leave", ml: "Medical leave", leave: "Other leave" };
  const GROUPS = [
    { id: "shift", title: "Shifts", note: "Count as duty in totals", test: (c) => isShift(c.counts) },
    { id: "off", title: "Off days", note: "Not counted as duty", test: (c) => c.counts === "off" },
    { id: "leave", title: "Leaves", note: "Also usable as longer periods on the Leave screen", test: (c) => ["sl", "frl", "ml", "leave"].includes(c.counts) },
  ];
  const known = (c) => GROUPS.some((g) => g.test(c));
  const others = data.codes.filter((c) => !known(c));

  const glass = { boxSizing: "border-box", borderRadius: 24, background: "rgba(255,255,255,0.74)", border: "1px solid rgba(255,255,255,0.9)", boxShadow: "0 8px 24px rgba(14,58,71,0.07)", padding: "16px 18px" };
  const chip = (color) => ({
    display: "inline-flex", alignItems: "center", justifyContent: "center", minWidth: 46, height: 34, padding: "0 8px", boxSizing: "border-box",
    borderRadius: 10, fontWeight: 800, fontSize: 13, background: color, color: textOn(color),
    boxShadow: (color || "").toUpperCase() === "#FFFFFF" ? "inset 0 0 0 1px #9FB6BD" : "none", flex: "none",
  });
  const tile = (on) => ({
    display: "flex", alignItems: "center", gap: 10, minHeight: 52, padding: "6px 14px 6px 8px", borderRadius: 16, fontFamily: "inherit",
    color: T.ink, cursor: canEdit ? "pointer" : "default", textAlign: "left",
    background: on ? "#FFFFFF" : "rgba(255,255,255,0.75)", border: on ? "2px solid #0D4F61" : "1px solid rgba(255,255,255,0.95)",
    boxShadow: on ? "0 8px 18px rgba(13,79,97,0.18)" : "0 1px 3px rgba(14,58,71,0.06)",
  });
  const codeTile = (c) => {
    const on = !!(form && form.id === c.id);
    const sub = isShift(c.counts)
      ? `${c.start && c.end ? `${c.start}–${c.end} · ` : ""}${shortCounts[c.counts] || c.counts}`
      : `Counts as ${shortCounts[c.counts] || c.counts}`;
    return (
      <button key={c.id} type="button" aria-pressed={on} onClick={() => { if (canEdit) openForm(c); }} style={tile(on)}>
        <span style={chip(c.color)}>{c.code}</span>
        <span style={{ display: "flex", flexDirection: "column", gap: 1 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{c.label || c.code}</span>
          <span style={{ fontSize: 11, color: T.inkSoft }}>{sub}</span>
        </span>
      </button>
    );
  };
  const groupCard = (title, note, list, countWord, extra = null) => (
    <section key={title} style={{ ...glass, display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 16, fontWeight: 700 }}>
          {title} <span style={{ fontSize: 13, fontWeight: 600, color: T.inkSoft }}>· {list.length} {countWord}</span>
        </h2>
        <span style={{ fontSize: 12, color: T.inkSoft }}>{note}</span>
      </div>
      {extra}
      {list.length > 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{list}</div>}
    </section>
  );
  const pill = { height: 44, padding: "0 18px", borderRadius: 999, fontFamily: "inherit", fontWeight: 600, fontSize: 14, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 8 };
  const panelGlass = { ...glass, padding: 20, borderRadius: 28, display: "flex", flexDirection: "column", gap: 14,
    background: "rgba(255,255,255,0.8)", WebkitBackdropFilter: "blur(20px) saturate(180%)", backdropFilter: "blur(20px) saturate(180%)",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.85), 0 14px 34px rgba(14,58,71,0.12)" };
  // A deleted code or post (or one removed by Undo) closes its panel.
  useEffect(() => {
    if (form && form.id && !data.codes.some((c) => c.id === form.id)) setForm(null);
    if (postForm && postForm.id && !(data.posts || []).some((x) => x.id === postForm.id)) setPostForm(null);
  }, [data.codes, data.posts, form, postForm]);
  const legendLine = form ? `${(form.code || "").trim() || "?"} = ${form.label || "…"}${isShift(form.counts) && form.start && form.end ? ` (${form.start}–${form.end})` : ""}` : "";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <style>{`
        .dr-codes-wrap { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start; }
        .dr-codes-groups { flex: 2 1 480px; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
        .dr-codes-panel { flex: 1 1 320px; min-width: 0; }
        @media (min-width: 900px) { .dr-codes-panel { position: sticky; top: 16px; } }
        /* A phone: the edit panel comes first, above the tiles, so a tap on a
           code opens it in view rather than three screens down. */
        @media (max-width: 899px) {
          .dr-codes-panel { order: -1; flex-basis: 100%; }
          .dr-codes-hint { display: none; }
        }
      `}</style>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <h2 style={{ margin: 0, fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 22, fontWeight: 800, letterSpacing: "-0.01em" }}>Duty codes</h2>
          <span style={{ fontSize: 13, color: T.inkSoft }}>The codes this department uses. "Counts as" decides which totals a code feeds and whether it counts for non-official day payment.{canEdit ? " Tap one to change it." : ""}</span>
        </div>
        {canEdit && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" onClick={() => { setForm(null); setPostForm({ id: null, name: "" }); }}
              style={{ ...pill, border: "1px solid rgba(255,255,255,0.95)", background: "rgba(255,255,255,0.65)", color: T.ink }}>
              <Plus size={16} /> Add a post
            </button>
            <button type="button" onClick={() => openForm(empty)}
              style={{ ...pill, border: "none", background: "linear-gradient(90deg, #0D4F61, #1F7F9F)", color: "#FFFFFF", boxShadow: "0 8px 20px rgba(13,79,97,0.28)" }}>
              <Plus size={16} /> Add a code
            </button>
          </div>
        )}
      </div>

      {/* Whether the rota shows each duty's hours under its code. */}
      {(canEdit || data.showCodeTimes) && (
        <label style={{ ...glass, display: "flex", alignItems: "flex-start", gap: 12, padding: "12px 16px", cursor: canEdit ? "pointer" : "default" }}>
          <input type="checkbox" checked={!!data.showCodeTimes} disabled={!canEdit}
            onChange={(e) => update((d) => { d.showCodeTimes = e.target.checked; return d; })}
            style={{ accentColor: T.lagoon, width: 18, height: 18, marginTop: 1, flex: "none" }} />
          <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>Show duty times on the rota</span>
            <span style={{ fontSize: 12.5, color: T.inkSoft, lineHeight: 1.5 }}>
              {data.showCodeTimes
                ? "On: each duty with a time shows it in small print under the code, on screen and in PDF, image and Excel exports."
                : "Off: times show only in the export legend and when you hover over a duty. Turn on to show them under each code on the rota and in exports."}
              {" "}Set a shift's times by tapping it below.
            </span>
          </span>
        </label>
      )}

      <div className="dr-codes-wrap">
        <div className="dr-codes-groups">
          {GROUPS.map((g) => {
            const list = data.codes.filter(g.test);
            return list.length ? groupCard(g.title, g.note, list.map(codeTile), list.length === 1 ? "code" : "codes") : null;
          })}
          {others.length > 0 && groupCard("Other", "Codes with a type this screen doesn't group", others.map(codeTile), others.length === 1 ? "code" : "codes")}
          {groupCard("Posts", "Where someone is stationed during a duty",
            posts.map((x) => {
              const on = !!(postForm && postForm.id === x.id);
              return (
                <button key={x.id} type="button" aria-pressed={on}
                  onClick={() => { if (canEdit) { setForm(null); setPostForm({ id: x.id, name: x.name }); if (window.innerWidth < 900) setTimeout(() => panelRef.current && window.scrollTo({ top: Math.max(0, panelRef.current.getBoundingClientRect().top + window.scrollY - 70) }), 60); } }}
                  style={{ ...tile(on), minHeight: 44, padding: "6px 16px" }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{x.name}</span>
                </button>
              );
            }), posts.length === 1 ? "post" : "posts",
            <p style={{ margin: 0, fontSize: 12.5, color: T.inkSoft, lineHeight: 1.5 }}>
              Front Gate, Security Room, Cashier: the duty says when, the post says where. Most wards leave this empty.
              {!data.postsEnabled && " Turn posts on in Settings to use them on the rota."}
              {posts.length === 0 && " No posts yet."}
            </p>)}
        </div>

        <div className="dr-codes-panel" ref={panelRef}>
          {!form && !postForm && (
            <div className="dr-codes-hint" style={{ ...glass, fontSize: 13, color: T.inkSoft, lineHeight: 1.5 }}>
              {canEdit ? "Tap a code or a post to change it, or add a new one." : "Only a manager or the owner can change duty codes."}
            </div>
          )}

          {form && (
            <div className="dr-anim-in" style={panelGlass}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{ ...chip(form.color), minWidth: 56, height: 56, borderRadius: 16, fontSize: 18 }}>{(form.code || "").trim() || "?"}</span>
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <strong style={{ fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 18 }}>{form.id ? `Edit code ${form.code}` : "New code"}</strong>
                  <span style={{ fontSize: 12, color: T.inkSoft }}>{countsLabel[form.counts] || form.counts}</span>
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
                <Field label="Code (shown in grid)"><input style={inputStyle} value={form.code} maxLength={12} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="e.g. M" /></Field>
                <Field label="Name"><input style={inputStyle} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="e.g. Morning duty" /></Field>
              </div>
              <Field label="Counts as">
                <select style={inputStyle} value={form.counts} onChange={(e) => setForm({ ...form, counts: e.target.value })}>
                  <optgroup label="Duty">
                    <option value="morning">Morning duty</option>
                    <option value="afternoon">Afternoon duty</option>
                    {(data.eveningEnabled || form.counts === "evening") && <option value="evening">Evening duty</option>}
                    <option value="night">Night duty</option>
                    <option value="other">Other duty (e.g. extra or 5th shift)</option>
                    <option value="release">Release duty (staff only, not unit)</option>
                  </optgroup>
                  <optgroup label="Off">
                    <option value="off">Off day</option>
                  </optgroup>
                  <optgroup label="Leave">
                    <option value="sl">Sick leave (SL)</option>
                    <option value="frl">Family related leave (FRL)</option>
                    <option value="ml">Medical leave (ML)</option>
                    <option value="leave">Other leave</option>
                  </optgroup>
                </select>
              </Field>
              {isShift(form.counts) && (
                <div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
                    <Field label="Starts (optional)"><input type="time" style={inputStyle} value={form.start || ""} onChange={(e) => setForm({ ...form, start: e.target.value })} /></Field>
                    <Field label="Ends (optional)"><input type="time" style={inputStyle} value={form.end || ""} onChange={(e) => setForm({ ...form, end: e.target.value })} /></Field>
                  </div>
                  {(form.start || form.end) && (
                    <button type="button" onClick={() => setForm({ ...form, start: "", end: "" })}
                      style={{ marginTop: 6, border: "none", background: "none", padding: 0, color: T.lagoon, fontFamily: "inherit", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                      Clear the times
                    </button>
                  )}
                </div>
              )}
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: T.inkSoft, marginBottom: 8 }}>Colour</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(8, minmax(0, 1fr))", gap: 6 }}>
                  {palette.map((c) => {
                    const on = (form.color || "").toUpperCase() === c.toUpperCase();
                    return (
                      <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={on} onClick={() => setForm({ ...form, color: c })}
                        style={{ aspectRatio: "1", width: "100%", padding: 0, borderRadius: "50%", cursor: "pointer", background: c,
                          border: on ? "3px solid #0D4F61" : "1px solid rgba(14,58,71,0.2)", boxShadow: on ? "inset 0 0 0 2px #FFFFFF" : "none" }} />
                    );
                  })}
                  <label title="Any colour" style={{ position: "relative", aspectRatio: "1", borderRadius: "50%", cursor: "pointer", border: "1.5px dashed rgba(14,58,71,0.45)",
                    background: "conic-gradient(#F28B82, #FFE08A, #7ED9B5, #8FD3F5, #B9C7FF, #F9A8C9, #F28B82)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <input type="color" aria-label="Any colour" value={/^#[0-9a-f]{6}$/i.test(form.color || "") ? form.color : "#F7C35F"}
                      onChange={(e) => setForm({ ...form, color: e.target.value })}
                      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer" }} />
                    <Plus size={13} />
                  </label>
                </div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, padding: "10px 12px", borderRadius: 16, background: "rgba(14,58,71,0.05)" }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: T.inkSoft }}>On the rota</span>
                <span style={chip(form.color)}>{(form.code || "").trim() || "?"}</span>
                <span style={{ fontSize: 12, color: T.inkSoft }}>Legend: {legendLine}</span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Btn onClick={save}><Check size={15} /> {form.id ? "Save changes" : "Add code"}</Btn>
                <Btn kind="ghost" onClick={() => setForm(null)}>Cancel</Btn>
                {form.id && <Btn kind="danger" onClick={() => removeCode(form.id)}><Trash2 size={14} /> Delete</Btn>}
              </div>
            </div>
          )}

          {postForm && (
            <div className="dr-anim-in" style={{ ...panelGlass, gap: 12 }}>
              <strong style={{ fontFamily: "'Plus Jakarta Sans', Inter, sans-serif", fontSize: 18 }}>{postForm.id ? "Edit post" : "New post"}</strong>
              <Field label="Post name">
                <input autoFocus value={postForm.name} maxLength={40}
                  onChange={(e) => setPostForm({ ...postForm, name: e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Enter") savePost(); }}
                  placeholder="e.g. Front Gate" style={inputStyle} />
              </Field>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Btn onClick={savePost}><Check size={15} /> Save post</Btn>
                <Btn kind="ghost" onClick={() => setPostForm(null)}>Cancel</Btn>
                {postForm.id && <Btn kind="danger" onClick={() => removePost(postForm.id)}><Trash2 size={14} /> Delete</Btn>}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}