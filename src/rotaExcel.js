import ExcelJS from "exceljs";

/* ────────────────────────────────────────────────────────────────────────
   Excel export for a duty rota.

   WHY THIS FILE IS SEPARATE
     DutyRotaOriginal.js is already long and changes constantly. Everything
     here is pure formatting: it is handed a plain description of the rota
     and turns it into a workbook. It reads no state and touches no
     database. All the app knowledge — who is employed when, what a leave
     span covers, how totals are counted — stays in DutyRotaOriginal.js,
     which builds the model and passes it in. That way there is only ever
     one version of those rules.

   WHAT IT WRITES
     A file on the person's device. Nothing else. No network calls, no
     Supabase, nothing that could alter or expose customer data.

   WHO READS THE RESULT
     Usually the ward manager's boss, who receives several of these and
     stacks them together. So the shape is deliberately identical for
     every department: same header rows, same column order, totals always
     on the right. Predictable beats pretty when someone is combining them.
   ──────────────────────────────────────────────────────────────────────── */

/* ExcelJS wants "FFRRGGBB" — eight hex digits, alpha first. The app stores
   colours as "#RRGGBB", and a few as the shorthand "#RGB". */
const argb = (hex, fallback = "FFFFFFFF") => {
  if (!hex || typeof hex !== "string") return fallback;
  let h = hex.trim().replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (h.length !== 6) return fallback;
  return "FF" + h.toUpperCase();
};

const THIN = { style: "thin", color: { argb: "FFD3E0E4" } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };

const LAGOON = "FF0F8B7E";
const GOLD_BG = "FFFBF1DC";   // non-official day, matching the screen
const GOLD_FG = "FFA5731B";
const HEAD_BG = "FFF4F8F7";

/* Excel refuses these in a sheet name, and silently truncates past 31. */
const safeSheetName = (name, fallback = "Rota") => {
  const cleaned = (name || "").replace(/[*?:\\/[\]]/g, " ").trim();
  return (cleaned || fallback).slice(0, 31);
};

/* A filename that survives Windows, Android and iOS. */
const safeFileName = (s) =>
  (s || "rota").replace(/[^a-z0-9\-_ ]/gi, "").replace(/\s+/g, "_").slice(0, 80);

/**
 * @param {object} model
 *   orgName     string
 *   deptName    string
 *   rangeLabel  string  e.g. "6 Sept 2026 – 12 Sept 2026"
 *   days        [{ date, dayName, dayLabel, nonOff, name }]   name: "Eid holiday", or 
 *   totalHeads  [string]  e.g. ["M","A","N","OD","RD","OFF"]
 *   extras      [{ key, label }]  staff detail columns between NAME and the
 *                 days, in order; key is designation/contact/email/recc
 *   rows        [{ num, name, designation, contact, email, recc,
 *                  cells, totals, nonOfficialDuty }]
 *                 cells: [{ span, text, sub, post, second, secondPost, brk, bg, bg2, fg, muted }]
 *                   bg2: the second duty's colour on a split day, "" when none
 *                   brk: "☕ 12:00–13:00", "" when none; drawn last, in its own colour
 *                   ex: "👤" (staff asked) | "💼" (manager) | "" — a changed duty; exNote says what it was
 *                   note: the cell's note; note and exNote become the cell's Excel comment
 *                   sub: a leave span's date range, "" when not shown
 *                 totals: [number] aligned with totalHeads
 *   onCall      [string]  one per day, "" when nobody
 *   legend      string    "Legend: M = Morning duty (08:00–16:00) · …", under the grid
 *   staff       [{ name, designation, email, contact, recc, licence,
 *                  employmentRole, startDate, endDate, status }]
 */
export async function exportRotaToExcel(model) {
  const {
    orgName = "", deptName = "Rota", rangeLabel = "",
    days = [], totalHeads = [], extras = [], rows = [], onCall = [], staff = [], coverage = [], legend = "",
  } = model || {};
  /* Ticked staff details sit in columns 3 .. 2+E, so the days and totals
     move right by E. With designation as its own column the name cell
     no longer repeats it. */
  const E = extras.length;
  const nameOnly = extras.some((x) => x.key === "designation");
  const hasEmail = extras.some((x) => x.key === "email");

  const wb = new ExcelJS.Workbook();
  wb.creator = "Easy Duty Rota";
  wb.created = new Date();

  /* ── Sheet 1: the rota grid ─────────────────────────────────────────── */
  const ws = wb.addWorksheet(safeSheetName(deptName), {
    views: [{ state: "frozen", xSplit: 2 + E, ySplit: 4 }],
    pageSetup: {
      orientation: days.length > 10 ? "landscape" : "portrait",
      fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    },
  });

  const lastCol = 2 + E + days.length + totalHeads.length + 1;

  /* Title block. The boss needs to know whose rota this is at a glance,
     which is why the organisation name leads, exactly as on the PDF. */
  ws.mergeCells(1, 1, 1, lastCol);
  const t1 = ws.getCell(1, 1);
  t1.value = orgName ? `${orgName} — ${deptName}` : deptName;
  t1.font = { bold: true, size: 14, color: { argb: LAGOON } };
  t1.alignment = { vertical: "middle" };
  ws.getRow(1).height = 20;

  ws.mergeCells(2, 1, 2, lastCol);
  const t2 = ws.getCell(2, 1);
  t2.value = rangeLabel;
  t2.font = { size: 10, color: { argb: "FF4A6570" } };

  ws.mergeCells(3, 1, 3, lastCol);
  const t3 = ws.getCell(3, 1);
  t3.value = "Gold columns are non-official days. Duty on those days counts for payment.";
  t3.font = { size: 9, italic: true, color: { argb: GOLD_FG } };

  /* Header row. */
  const HEAD = 4;
  const head = ws.getRow(HEAD);
  head.height = days.some((d) => d.name) ? 44 : 30;
  head.getCell(1).value = "#";
  head.getCell(2).value = "NAME";
  extras.forEach((x, i) => { head.getCell(3 + i).value = x.label; });
  days.forEach((d, i) => {
    const c = head.getCell(3 + E + i);
    c.value = d.nonOff ? `${d.dayName}\n${d.dayLabel}\n${d.name || "NON-OFFICIAL"}` : `${d.dayName}\n${d.dayLabel}`;
  });
  totalHeads.forEach((h, i) => { head.getCell(3 + E + days.length + i).value = h; });
  head.getCell(lastCol).value = "NON-OFF DUTY";

  for (let c = 1; c <= lastCol; c++) {
    const cell = head.getCell(c);
    const isDay = c >= 3 + E && c < 3 + E + days.length;
    const gold = (isDay && days[c - 3 - E].nonOff) || c === lastCol;
    cell.font = { bold: true, size: 9, color: { argb: gold ? GOLD_FG : "FF4A6570" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: gold ? GOLD_BG : HEAD_BG } };
    cell.border = BORDER;
  }

  /* Staff rows. */
  /* Day columns widen a little when cells carry times or breaks, so
     "07:30–15:30" and "Break 10:00–11:00" each fit on one line. */
  const busy = rows.some((r) => r.cells.some((c) => (c.span || 1) === 1 && (c.sub || c.brk)));
  const dayWidth = busy ? 16 : 11;
  const dayChars = busy ? 17 : 12;

  rows.forEach((r, ri) => {
    const row = ws.getRow(HEAD + 1 + ri);
    /* Tall enough for the busiest cell in the row: a duty, its post, a second
       duty and its post is four lines. An email counts as two, so a long
       address wraps and stays readable instead of being clipped. */
    // A line longer than the column wraps onto another, so it counts twice.
    const linesOf = (t) => (t ? Math.ceil(String(t).length / dayChars) : 0);
    const maxLines = r.cells.reduce((n, c) => Math.max(n,
      (c.span || 1) > 1
        ? (c.text ? 1 : 0) + (c.sub ? 1 : 0)
        : linesOf(c.text) + linesOf(c.sub) + linesOf(c.post) + linesOf(c.second) + linesOf(c.secondPost) + linesOf(c.brk)),
      hasEmail && r.email ? 2 : 1);
    row.height = maxLines > 1 ? 8 + maxLines * 13.5 : 20;

    row.getCell(1).value = r.num;
    row.getCell(1).font = { size: 9, color: { argb: "FF4A6570" } };
    row.getCell(1).alignment = { horizontal: "center", vertical: "middle" };

    row.getCell(2).value = (r.designation && !nameOnly) ? `${r.name} — ${r.designation}` : r.name;
    row.getCell(2).font = { bold: true, size: 10 };
    row.getCell(2).alignment = { vertical: "middle", wrapText: false };

    extras.forEach((x, i) => {
      const cell = row.getCell(3 + i);
      cell.value = r[x.key] || "";
      cell.font = { size: 10 };
      cell.alignment = { horizontal: "left", vertical: "middle", wrapText: x.key === "email" };
      cell.border = BORDER;
    });

    /* Cells arrive as segments so a leave period or a not-yet-joined gap
       covers several days as one block, exactly as it looks on screen. */
    let col = 3 + E;
    r.cells.forEach((seg) => {
      const span = Math.max(1, seg.span || 1);
      const cell = row.getCell(col);
      if (span > 1) ws.mergeCells(row.number, col, row.number, col + span - 1);
      /* Everything about the day stacks inside one cell: the duty, its post,
         then a second duty and its post where the day is a split one. Two rows
         per person would double the height of every sheet and make combining
         several departments much harder, which is the whole point of this
         export for the person receiving it. */
      const lines = [];
      if (seg.text) lines.push(seg.text);
      if (seg.sub) lines.push(seg.sub);
      if (seg.post) lines.push(seg.post);
      // The first duty's lines (its break comes right after them); the rest is the second duty.
      const firstCount = lines.length + (seg.brk ? 1 : 0);
      const secondLines = [seg.second, seg.secondPost].filter(Boolean);
      const font = {
        bold: !seg.muted, size: 10,
        italic: !!seg.muted,
        // A two-duty cell always has dark text: it reads on both colours, and
        // where the two-tone fill doesn't show (Google Sheets) it isn't white on white.
        color: { argb: seg.bg2 && seg.bg2 !== seg.bg ? "FF142B33" : argb(seg.fg, "FF142B33") },
      };
      if (seg.brk || seg.ex) {
        /* Excel cannot shade one line of a cell, so the break gets its own
           colour instead: deep purple, or light yellow on a dark duty colour
           (where the duty's own text is white). A changed duty carries a
           small S or M straight after its code, as on the printed rota. */
        const onDark = /^#?f{6}$/i.test(String(seg.fg || "").trim());
        const brkFont = { bold: true, italic: true, size: 9, color: { argb: onDark ? "FFFFF0A8" : "FF5B1A8C" } };
        const exFont = { size: 8, color: { argb: onDark ? "FFFFE08A" : "FF8A4B00" } };
        const runs = [];
        const [first, ...rest] = lines;
        if (first !== undefined) {
          runs.push({ text: first, font });
          if (seg.ex) runs.push({ text: ` ${seg.ex}`, font: exFont });
        }
        if (rest.length) runs.push({ text: "\n" + rest.join("\n"), font });
        // The break belongs to the first duty, so it sits under it, above a second duty.
        if (seg.brk) runs.push({ text: (runs.length ? "\n" : "") + seg.brk, font: brkFont });
        // Same text colour as the first duty: a two-tone fill doesn't show in
        // Google Sheets, so white text there would vanish.
        if (secondLines.length) runs.push({ text: "\n" + secondLines.join("\n"), font });
        cell.value = { richText: runs };
      } else {
        cell.value = [...lines, ...secondLines].join("\n");
      }
      lines.push(...secondLines);
      /* Hovering the cell in Excel shows its note and, for a changed duty,
         what it was. Excel marks such a cell with a small red corner. */
      const comment = [seg.note ? `Note: ${seg.note}` : "", seg.exNote || ""].filter(Boolean).join("\n");
      if (comment) cell.note = comment;
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: lines.length > 1 || !!seg.brk };
      cell.font = font;
      /* A split day: the first duty's colour on top, the second's below, as on
         the rota. A cell has one fill, so this is a two-stop gradient with a
         hard edge in the middle. */
      if (seg.bg && seg.bg2 && seg.bg2 !== seg.bg) {
        /* The edge goes where the second duty starts: after the first duty's
           lines, as a share of all the cell's lines. */
        const a = { argb: argb(seg.bg) }, b = { argb: argb(seg.bg2) };
        const cut = Math.min(0.8, Math.max(0.3, firstCount / Math.max(1, firstCount + secondLines.length)));
        cell.fill = { type: "gradient", gradient: "angle", degree: 90,
          stops: [{ position: 0, color: a }, { position: cut, color: a }, { position: cut, color: b }, { position: 1, color: b }] };
      } else if (seg.bg) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(seg.bg) } };
      for (let k = 0; k < span; k++) row.getCell(col + k).border = BORDER;
      col += span;
    });

    /* Totals, then the payment-relevant count on the far right. */
    (r.totals || []).forEach((v, i) => {
      const cell = row.getCell(3 + E + days.length + i);
      cell.value = v;
      cell.font = { bold: true, size: 10 };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = BORDER;
    });
    const nod = row.getCell(lastCol);
    nod.value = r.nonOfficialDuty;
    nod.font = { bold: true, size: 10, color: { argb: GOLD_FG } };
    nod.alignment = { horizontal: "center", vertical: "middle" };
    nod.fill = { type: "pattern", pattern: "solid", fgColor: { argb: GOLD_BG } };
    nod.border = BORDER;
  });

  /* On-call row, when the department uses it. */
  if (onCall.some((x) => x)) {
    const row = ws.getRow(HEAD + 1 + rows.length);
    row.height = 20;
    row.getCell(2).value = "On-call";
    row.getCell(2).font = { bold: true, size: 10, color: { argb: GOLD_FG } };
    row.getCell(2).alignment = { vertical: "middle" };
    row.getCell(1).border = BORDER;
    row.getCell(2).border = BORDER;
    for (let c = 3; c < 3 + E; c++) row.getCell(c).border = BORDER;
    onCall.forEach((name, i) => {
      const cell = row.getCell(3 + E + i);
      cell.value = name || "";
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.font = { size: 9.5 };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFDF8EE" } };
      cell.border = BORDER;
    });
    for (let c = 3 + E + days.length; c <= lastCol; c++) row.getCell(c).border = BORDER;
  }

  /* Coverage rows: how many people are on each shift each day. On screen
     these sit under the grid in the table footer. A boss combining several
     departments reads these first -- they answer "who have I got on Tuesday"
     -- so they must travel with the grid, not be left behind. */
  if (coverage.length) {
    let r = HEAD + 1 + rows.length + (onCall.some((x) => x) ? 1 : 0) + 1;
    coverage.forEach((cov) => {
      const row = ws.getRow(r);
      row.height = 18;
      ws.mergeCells(r, 1, r, 2 + E);
      const lab = ws.getCell(r, 1);
      lab.value = cov.label;
      lab.font = { bold: true, size: 10, color: { argb: argb(cov.fg, "FF142B33") } };
      lab.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
      lab.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(cov.color) } };
      lab.border = BORDER;
      for (let c = 2; c <= 2 + E; c++) ws.getCell(r, c).border = BORDER;
      (cov.counts || []).forEach((n, i) => {
        const cell = row.getCell(3 + E + i);
        cell.value = n;
        cell.font = { bold: true, size: 10 };
        cell.alignment = { horizontal: "center", vertical: "middle" };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(cov.soft, "FFF4F8F7") } };
        cell.border = BORDER;
      });
      for (let c = 3 + E + days.length; c <= lastCol; c++) row.getCell(c).border = BORDER;
      r += 1;
    });
  }

  /* The legend, one merged cell under everything: each code and its hours,
     as on the printed rota. */
  if (legend) {
    const r = HEAD + 1 + rows.length + (onCall.some((x) => x) ? 1 : 0) + 1 + coverage.length + 1;
    ws.mergeCells(r, 1, r, lastCol);
    const cell = ws.getCell(r, 1);
    cell.value = legend;
    cell.font = { size: 9, color: { argb: "FF555555" } };
    cell.alignment = { vertical: "top", horizontal: "left", wrapText: true };
    // Roughly how many characters fit across the merged width.
    const across = 34 + E * 20 + days.length * 11 + totalHeads.length * 5.5 + 13;
    const legendLines = legend.split("\n").reduce((n, part) => n + Math.max(1, Math.ceil((part.length * 1.15) / across)), 0);
    ws.getRow(r).height = legendLines * 13 + 4;
  }

  ws.getColumn(1).width = 4;
  ws.getColumn(2).width = 30;
  extras.forEach((x, i) => { ws.getColumn(3 + i).width = x.key === "email" ? 28 : 20; });
  for (let i = 0; i < days.length; i++) ws.getColumn(3 + E + i).width = dayWidth;
  for (let i = 0; i < totalHeads.length; i++) ws.getColumn(3 + E + days.length + i).width = 5.5;
  ws.getColumn(lastCol).width = 13;

  /* ── Sheet 2: staff records ─────────────────────────────────────────── */
  if (staff.length) {
    const sh = wb.addWorksheet("Staff", {
      views: [{ state: "frozen", ySplit: 1 }],
      pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    const cols = [
      ["Name", 24], ["Designation", 20], ["Email", 28], ["Contact", 14],
      ["Employee ID", 14], ["Licence expiry", 15], ["Access", 12],
      ["Employed from", 15], ["Employed to", 15], ["Status", 10],
    ];
    sh.getRow(1).values = cols.map(([c]) => c);
    cols.forEach(([, w], i) => { sh.getColumn(i + 1).width = w; });
    const h = sh.getRow(1);
    h.height = 20;
    cols.forEach((_, i) => {
      const cell = h.getCell(i + 1);
      cell.font = { bold: true, size: 9, color: { argb: "FF4A6570" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD_BG } };
      cell.alignment = { vertical: "middle" };
      cell.border = BORDER;
    });
    staff.forEach((s, i) => {
      const row = sh.getRow(2 + i);
      row.values = [
        s.name || "", s.designation || "", s.email || "", s.contact || "",
        s.recc || "", s.licence || "", s.employmentRole || "",
        s.startDate || "", s.endDate || "", s.status || "",
      ];
      for (let c = 1; c <= cols.length; c++) {
        row.getCell(c).font = { size: 10 };
        row.getCell(c).border = BORDER;
      }
    });
  }

  /* Write and hand the file to the browser. */
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeFileName(deptName)}_${safeFileName(rangeLabel) || "rota"}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  /* Give the browser a moment to start the download before releasing it;
     revoking straight away cancels it on some Android browsers. */
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}