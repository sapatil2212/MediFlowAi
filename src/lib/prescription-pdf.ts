/**
 * prescription-pdf.ts
 *
 * Builds the printable prescription (A4, jsPDF + autotable). Pure: it takes
 * every value as input and does no I/O, so the same document is produced for a
 * live consultation, a re-export from the patient chart, and the tests.
 *
 * Layout (one A4 page): clinic logo (compact) or name with address and contact
 * on the left, doctor, qualifications and department on the right, a teal
 * rule, a 3x3 patient & visit block, then titled sections: vitals (BP, weight,
 * height), chief complaint, primary diagnosis, Rx table, lab tests, referrals,
 * advice, follow-up; authorized signature bottom right and an
 * electronic-prescription footer with the bookmytime.tech link.
 */
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

/** Everything about a consultation that the prescription prints. */
export interface RxDetails {
  visit?: {
    doctorId?: string;
    doctorName?: string;
    doctorQualifications?: string;
    departmentName?: string;
    tokenNo?: number | null;
    timeSlot?: string;
    dateTime?: string;
    reason?: string;
    appointmentType?: string;
    consultationMode?: string;
    /** Sub-branch of the visit; empty for the main branch. */
    branchName?: string;
    branchAddress?: string;
  };
  vitals?: {
    bp?: string;
    pulse?: string;
    temp?: string;
    spo2?: string;
    resp?: string;
    weight?: string;
    height?: string;
  };
  chiefComplaint?: string;
  diagnosis?: string;
  labTests?: { name: string; instructions?: string }[];
  referrals?: { department?: string; doctor?: string; notes?: string }[];
  followUpDate?: string;
  followUpNotes?: string;
  fee?: number;
}

export interface RxMedication {
  name?: string;
  dosage?: string;
  frequency?: string;
  route?: string;
  duration?: string;
  instructions?: string;
}

export interface PrescriptionPdfInput {
  clinic: {
    name: string;
    branchName: string;
    branchAddress: string;
    phone: string;
    email: string;
    /** Clinic logo as a PNG data URL with its pixel size; replaces the name. */
    logo?: { dataUrl: string; width: number; height: number; format?: "PNG" | "JPEG" } | null;
  };
  patient: { name: string; id: string; phone: string; ageGender: string };
  /** Visit date (or issue date when the visit date is unknown). */
  issuedOn: Date;
  rxId?: string;
  details: RxDetails;
  medications: RxMedication[];
  advice: string;
  /** Used when the details carry no doctor (e.g. the signed-in clinician). */
  fallbackDoctorName?: string;
}

const ACCENT: [number, number, number] = [12, 114, 114];
const ACCENT_SOFT: [number, number, number] = [232, 244, 244];
const INK: [number, number, number] = [30, 35, 40];
const MUTED: [number, number, number] = [105, 113, 121];
const HAIRLINE: [number, number, number] = [214, 220, 226];
const ZEBRA: [number, number, number] = [248, 250, 251];
const BOX_FILL: [number, number, number] = [246, 248, 251];
const BOX_LINE: [number, number, number] = [205, 214, 224];
const ROW_FILL: [number, number, number] = [240, 242, 244];

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Printed as a clickable link in every page footer. */
export const BOOKMYTIME_URL = "https://bookmytime.tech";

/** "2026-11-25" → local date (no UTC shift). */
export function parseYmd(value: string | undefined | null): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

function fmtDate(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function prescriptionNumber(issuedOn: Date, tokenNo?: number | null, rxId?: string): string {
  const stamp = `${issuedOn.getFullYear()}${pad2(issuedOn.getMonth() + 1)}${pad2(issuedOn.getDate())}`;
  const tail = tokenNo ? String(tokenNo) : (rxId || "0").slice(0, 4).toUpperCase();
  return `RX-${stamp}-${tail}`;
}

/** "Sep 7, 2026" */
function fmtShort(d: Date): string {
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** "September 23, 2026" */
function fmtLong(d: Date): string {
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

/** "06:24 PM" from a slot label, or the visit time. */
function fmtTime(slot: string | undefined, at: Date): string {
  const s = String(slot ?? "").trim();
  if (s) return s;
  const h = at.getHours();
  if (h === 0 && at.getMinutes() === 0) return "";
  return `${pad2(h % 12 === 0 ? 12 : h % 12)}:${pad2(at.getMinutes())} ${h >= 12 ? "PM" : "AM"}`;
}

/**
 * Builds the document (prescription-pad layout: clinic name or logo and doctor
 * on top, a 3-column patient/visit block, then titled sections). Everything is
 * kept on ONE page: the layout is tried at decreasing densities (smaller type
 * and tighter spacing) and the first that fits is returned. Only a
 * prescription too long even at the tightest density continues on page 2.
 * The caller saves or emails it.
 */
export function buildPrescriptionPdf(input: PrescriptionPdfInput): jsPDF {
  let doc: jsPDF | null = null;
  for (const density of RX_DENSITIES) {
    doc = buildPrescriptionPdfAt(input, density);
    if (doc.getNumberOfPages() === 1) return doc;
  }
  return doc as jsPDF;
}

/** Layout densities tried in order: 1 = normal size, lower = more compact. */
export const RX_DENSITIES = [1, 0.92, 0.85, 0.78, 0.72, 0.66] as const;

function buildPrescriptionPdfAt(input: PrescriptionPdfInput, k: number): jsPDF {
  const { clinic, patient, details: d } = input;
  const visit = d.visit ?? {};
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const L = 14;
  const R = pageW - 14;
  const W = R - L;
  const FOOTER_SPACE = 18;
  const TOP = 14;
  /** Scales a size or gap by the density (fonts never below 6.5 pt). */
  const z = (n: number) => n * k;
  const fz = (n: number) => Math.max(6.5, n * k);

  const doctorName = visit.doctorName || input.fallbackDoctorName || "";
  const qualifications = visit.doctorQualifications || "";
  const department = visit.departmentName || "";
  const issuedOn = input.issuedOn;
  const rxNo = prescriptionNumber(issuedOn, visit.tokenNo, input.rxId);
  const setColor = (c: [number, number, number]) => doc.setTextColor(c[0], c[1], c[2]);
  const font = (style: "normal" | "bold" | "italic", size: number, color = INK) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(fz(size));
    setColor(color);
  };

  let y = 0;
  const lastY = (fallback: number) => (doc as any).lastAutoTable?.finalY ?? fallback;
  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - FOOTER_SPACE) {
      doc.addPage();
      y = TOP;
    }
  };

  // Section heading: teal title with a hairline across the page under it.
  const section = (title: string, upper = true) => {
    ensureSpace(z(14));
    y += z(2.6);
    font("bold", 10, ACCENT);
    doc.text(upper ? title.toUpperCase() : title, L, y);
    y += z(1.8);
    doc.setDrawColor(HAIRLINE[0], HAIRLINE[1], HAIRLINE[2]);
    doc.setLineWidth(0.3);
    doc.line(L, y, R, y);
    y += z(4.4);
  };
  // Plain paragraph text under a section.
  const paragraph = (text: string, gapAfter = 1.6) => {
    font("normal", 9, INK);
    const lines: string[] = doc.splitTextToSize(text, W);
    for (const line of lines) {
      ensureSpace(z(4.6));
      doc.text(line, L, y);
      y += z(4.3);
    }
    y += z(gapAfter);
  };

  // ── Header: clinic (logo or name) left, doctor right, teal rule ──────────
  let leftBottom = 12;
  let drewLogo = false;
  const logo = clinic.logo;
  if (logo && logo.width > 0 && logo.height > 0) {
    try {
      // A compact logo: fit inside 42 x 11 mm, keeping its proportions.
      const scale = Math.min(42 / logo.width, 11 / logo.height);
      const w = logo.width * scale;
      const h = logo.height * scale;
      doc.addImage(logo.dataUrl, logo.format ?? "PNG", L, 8, w, h);
      leftBottom = 8 + h;
      drewLogo = true;
    } catch {
      drewLogo = false;
    }
  }
  if (!drewLogo) {
    font("bold", 18, ACCENT);
    const nameLines: string[] = doc.splitTextToSize(clinic.name.toUpperCase(), W * 0.6);
    doc.text(nameLines, L, 15);
    leftBottom = 15 + (nameLines.length - 1) * z(7);
  }

  // Under the name: the sub-branch (if any), the address and the contact.
  let hy = leftBottom + z(4.6);
  font("normal", 7.8, MUTED);
  const contact = [clinic.phone && `Tel: ${clinic.phone}`, clinic.email]
    .filter(Boolean)
    .join("   |   ");
  const headLines = [
    clinic.branchName && clinic.branchName.toUpperCase(),
    clinic.branchAddress,
    contact,
  ];
  for (const line of headLines.filter(Boolean) as string[]) {
    const wrapped: string[] = doc.splitTextToSize(line, W * 0.6);
    doc.text(wrapped, L, hy);
    hy += wrapped.length * z(3.7);
  }

  let dy = 15;
  if (doctorName || department) {
    font("bold", 12.5, INK);
    const top = (doctorName || department).toUpperCase();
    doc.text(doc.splitTextToSize(top, W * 0.38)[0], R, dy, { align: "right" });
    dy += z(5);
    font("normal", 8.8, MUTED);
    // The department is shown unless the qualification line already names it.
    const showDept =
      doctorName && department && !qualifications.toLowerCase().includes(department.toLowerCase());
    const sub = [qualifications, showDept ? `Department: ${department}` : ""].filter(Boolean);
    for (const line of sub) {
      const wrapped: string[] = doc.splitTextToSize(line, W * 0.38);
      doc.text(wrapped, R, dy, { align: "right" });
      dy += wrapped.length * z(4);
    }
  }

  y = Math.max(hy - z(1.6), dy - z(1), 22);
  doc.setFillColor(ACCENT[0], ACCENT[1], ACCENT[2]);
  doc.rect(L, y, W, 1.1, "F");
  y += z(4.6);

  // ── Patient & visit box: 3 rows x 3 columns ─────────────────────────────
  const followUp = parseYmd(d.followUpDate);
  const time = fmtTime(visit.timeSlot, issuedOn);
  const cells = (
    [
      // Row 1: who; row 2: age and when; row 3: token and Rx number.
      ["Patient", patient.name],
      ["ID", patient.id],
      ["Phone", patient.phone],
      ["Age / Gender", patient.ageGender],
      ["Date", fmtShort(issuedOn)],
      ["Time", time],
      ["Token", visit.tokenNo ? `#${visit.tokenNo}` : ""],
      ["Rx No", rxNo],
      // The main branch is the clinic itself, so only a sub-branch is named.
      ["Branch", clinic.branchName],
    ] as [string, string][]
  ).filter(([, v]) => v && String(v).trim());
  const perRow = 3;
  const rowsCount = Math.ceil(cells.length / perRow);
  const reason = visit.reason?.trim() && !d.chiefComplaint?.trim() ? visit.reason.trim() : "";
  const boxPad = z(3.8);
  const lineH = z(5.6);
  font("normal", 8.5, INK);
  const reasonLines: string[] = reason
    ? doc.splitTextToSize(`Reason for visit: ${reason}`, W - boxPad * 2)
    : [];
  const boxH = boxPad * 2 + rowsCount * lineH + reasonLines.length * z(4.2) - z(1.6);
  doc.setFillColor(BOX_FILL[0], BOX_FILL[1], BOX_FILL[2]);
  doc.setDrawColor(BOX_LINE[0], BOX_LINE[1], BOX_LINE[2]);
  doc.setLineWidth(0.4);
  doc.rect(L, y, W, boxH, "FD");
  const colW = (W - boxPad * 2) / perRow;
  const rowY0 = y + boxPad + z(3);
  cells.forEach(([label, value], i) => {
    const c = i % perRow;
    const r = Math.floor(i / perRow);
    const x = L + boxPad + c * colW;
    const ry = rowY0 + r * lineH;
    font("normal", 8.6, MUTED);
    const labelText = `${label}: `;
    doc.text(labelText, x, ry);
    const lw = doc.getTextWidth(labelText);
    font("bold", 8.6, INK);
    doc.text(doc.splitTextToSize(String(value), colW - lw - 2)[0], x + lw, ry);
  });
  if (reasonLines.length) {
    font("normal", 8.5, INK);
    doc.text(reasonLines, L + boxPad, rowY0 + rowsCount * lineH);
  }
  y += boxH + z(3.6);

  // ── Patient vitals: every recorded vital, in small type ────────────────
  const v = d.vitals ?? {};
  const vitals = (
    [
      ["BP", v.bp, "mmHg"],
      ["Pulse", v.pulse, "bpm"],
      ["Temp", v.temp, "°F"],
      ["SpO2", v.spo2, "%"],
      ["Resp Rate", v.resp, "/min"],
      ["Weight", v.weight, "kg"],
      ["Height", v.height, "cm"],
    ] as [string, string | undefined, string][]
  )
    .filter(([, val]) => val && String(val).trim())
    .map(([label, val, unit]) => {
      const value = String(val).trim();
      // Keep a unit the clinician already typed ("70kg", "98.6°F").
      const bare = unit.replace("°", "").toLowerCase();
      const shown = value.toLowerCase().endsWith(bare)
        ? value
        : unit === "%" || unit === "°F" || unit === "/min"
          ? `${value}${unit}`
          : `${value} ${unit}`;
      return [label, shown] as [string, string];
    });
  const wt = Number(v.weight);
  const ht = Number(v.height) / 100;
  if (wt > 0 && ht > 0) vitals.push(["BMI", (wt / (ht * ht)).toFixed(1)]);
  if (vitals.length > 0) {
    section("Patient vitals");
    const perRowV = 4;
    const vColW = W / perRowV;
    for (let i = 0; i < vitals.length; i += perRowV) {
      vitals.slice(i, i + perRowV).forEach(([label, value], col) => {
        const x = L + col * vColW;
        font("normal", 7.6, MUTED);
        const lab = `${label}: `;
        doc.text(lab, x, y);
        const lw = doc.getTextWidth(lab);
        font("bold", 7.6, INK);
        doc.text(value, x + lw, y);
      });
      y += z(4.2);
    }
    y += z(1);
  }

  if (d.chiefComplaint?.trim()) {
    section("Chief complaint");
    paragraph(d.chiefComplaint.trim());
  }
  if (d.diagnosis?.trim()) {
    section("Primary diagnosis");
    paragraph(d.diagnosis.trim());
  }

  // ── Rx (medications) ─────────────────────────────────────────────────────
  section("Rx (MEDICATIONS)", false);
  const meds = (input.medications ?? []).filter((m) => m && String(m.name ?? "").trim());
  if (meds.length > 0) {
    const orNot = (s?: string) => (s && String(s).trim() ? String(s).trim() : "Not specified");
    const pad = z(2.1);
    autoTable(doc, {
      theme: "plain",
      startY: y - z(2),
      margin: { left: L, right: pageW - R, bottom: FOOTER_SPACE, top: TOP },
      head: [["Drug Name", "Dosage", "Frequency", "Route", "Duration", "Instructions"]],
      body: meds.map((m) => [
        String(m.name).trim(),
        orNot(m.dosage),
        orNot(m.frequency),
        orNot(m.route),
        orNot(m.duration),
        orNot(m.instructions),
      ]),
      styles: {
        fontSize: fz(8.3),
        cellPadding: { top: pad, bottom: pad, left: 2.2, right: 2.2 },
        textColor: INK as any,
        overflow: "linebreak",
        valign: "middle",
      },
      headStyles: {
        fillColor: ACCENT as any,
        textColor: [255, 255, 255] as any,
        fontStyle: "bold",
        fontSize: fz(8.3),
      },
      bodyStyles: { fillColor: [255, 255, 255] as any, textColor: [70, 76, 82] as any },
      // First, third, ... rows shaded, as on the printed pad.
      alternateRowStyles: { fillColor: ROW_FILL as any },
      columnStyles: {
        0: { cellWidth: 38, textColor: INK as any },
        1: { cellWidth: 23 },
        2: { cellWidth: 34 },
        3: { cellWidth: 17 },
        4: { cellWidth: 20 },
      },
    } as any);
    y = lastY(y) + z(5);
  } else {
    paragraph("No medicines prescribed.");
  }

  // ── Recommended lab tests ────────────────────────────────────────────────
  const tests = (d.labTests ?? []).filter((t) => t && String(t.name ?? "").trim());
  if (tests.length > 0) {
    section("Recommended lab tests");
    tests.forEach((t, i) => {
      const extra = t.instructions?.trim() ? ` - ${t.instructions.trim()}` : "";
      paragraph(`${i + 1}. ${t.name.trim()}${extra}`, i === tests.length - 1 ? 1.6 : 0.6);
    });
  }

  // ── Referrals ────────────────────────────────────────────────────────────
  const referrals = (d.referrals ?? []).filter((r) => r && (r.department || r.doctor || r.notes));
  if (referrals.length > 0) {
    section("Referrals");
    referrals.forEach((r, i) => {
      const who = [r.department, r.doctor].filter(Boolean).join(" - ");
      paragraph(
        `${i + 1}. ${who || "Referral"}${r.notes ? `: ${r.notes}` : ""}`,
        i === referrals.length - 1 ? 1.6 : 0.6,
      );
    });
  }

  if (input.advice?.trim()) {
    section("Advice & instructions");
    paragraph(input.advice.trim());
  }

  // ── Follow-up details ────────────────────────────────────────────────────
  const followLines: string[] = [];
  if (followUp) followLines.push(`Follow-up Date: ${fmtLong(followUp)}`);
  if (d.followUpNotes?.trim()) followLines.push(`Notes: ${d.followUpNotes.trim()}`);
  if (Number(d.fee) > 0) {
    followLines.push(`Consultation Fee: Rs. ${Number(d.fee).toLocaleString("en-IN")}`);
  }
  if (followLines.length > 0) {
    section("Follow-up details");
    followLines.forEach((line, i) => paragraph(line, i === followLines.length - 1 ? 1.6 : 0.4));
  }

  // ── Authorized signature, bottom right ───────────────────────────────────
  // Anchored just above the footer; it only needs a new page when the content
  // itself runs into that space.
  const SIG_H = 18;
  const sigTop = pageH - FOOTER_SPACE - SIG_H + 2;
  if (y > sigTop) {
    doc.addPage();
    y = TOP;
  }
  const sigX = R - 52;
  doc.setDrawColor(BOX_LINE[0], BOX_LINE[1], BOX_LINE[2]);
  doc.setLineWidth(0.4);
  doc.line(sigX, sigTop + 2, R, sigTop + 2);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  setColor(INK);
  doc.text("Authorized Signature", sigX, sigTop + 7);
  doc.setFont("helvetica", "italic");
  doc.setFontSize(8.5);
  setColor(MUTED);
  let sy = sigTop + 11;
  if (doctorName) {
    doc.text(doctorName.toUpperCase(), sigX, sy);
    sy += 3.8;
  }
  if (department) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(`Department: ${department}`, sigX, sy);
  }

  // ── Footer on every page ─────────────────────────────────────────────────
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    setColor(MUTED);
    doc.text(
      "This is an electronically generated prescription. No physical signature required.",
      L,
      pageH - 9,
    );
    // Clickable BookMyTime link, bottom right.
    const prefix = "Powered by ";
    const linkText = "bookmytime.tech";
    const linkW = doc.getTextWidth(linkText);
    const prefixW = doc.getTextWidth(prefix);
    doc.text(prefix, R - linkW - prefixW, pageH - 9);
    setColor(ACCENT);
    doc.textWithLink(linkText, R - linkW, pageH - 9, { url: BOOKMYTIME_URL });
    if (pages > 1) {
      setColor(MUTED);
      doc.text(`Page ${p} of ${pages}`, R, pageH - 5, { align: "right" });
    }
  }
  return doc;
}

// ─── Recovering details for prescriptions saved before snapshots ───────────

interface SoapNoteLike {
  subjective?: string | null;
  objective?: string | null;
  assessment?: string | null;
  plan?: string | null;
  createdAt?: string | Date | null;
}
interface AppointmentLike {
  doctorId?: string | null;
  doctorName?: string | null;
  departmentName?: string | null;
  doctorQualifications?: string | null;
  tokenNo?: number | null;
  timeSlot?: string | null;
  dateTime?: string | Date | null;
  reason?: string | null;
  appointmentType?: string | null;
  consultationMode?: string | null;
  status?: string | null;
}

const ms = (v: unknown) => {
  const t = v ? new Date(v as any).getTime() : NaN;
  return Number.isFinite(t) ? t : NaN;
};
const sameLocalDay = (a: number, b: number) => {
  const x = new Date(a);
  const y = new Date(b);
  return (
    x.getFullYear() === y.getFullYear() &&
    x.getMonth() === y.getMonth() &&
    x.getDate() === y.getDate()
  );
};

/**
 * The consultation behind an older prescription, rebuilt from what was saved at
 * the same time: the SOAP note (complaint, vitals, diagnosis, tests, follow-up)
 * written within 15 minutes of it, and that day's appointment (doctor, token,
 * slot, reason). Fields that cannot be found are left empty.
 */
export function recoverRxDetails(input: {
  prescriptionCreatedAt?: string | Date | null;
  soapNotes?: readonly SoapNoteLike[] | null;
  appointments?: readonly AppointmentLike[] | null;
  departmentNameById?: (id: string) => string | undefined;
}): RxDetails {
  const at = ms(input.prescriptionCreatedAt);
  const out: RxDetails = {};
  if (!Number.isFinite(at)) return out;

  const soap = (input.soapNotes ?? [])
    .map((s) => ({ s, gap: Math.abs(ms(s.createdAt) - at) }))
    .filter((x) => Number.isFinite(x.gap) && x.gap <= 15 * 60 * 1000)
    .sort((a, b) => a.gap - b.gap)[0]?.s;

  if (soap) {
    const subjective = String(soap.subjective ?? "").trim();
    if (subjective && subjective !== "General Consultation") out.chiefComplaint = subjective;
    const assessment = String(soap.assessment ?? "").trim();
    if (assessment && assessment !== "Clinical Assessment Completed") out.diagnosis = assessment;

    const obj = String(soap.objective ?? "");
    const grab = (re: RegExp) => re.exec(obj)?.[1]?.trim() || undefined;
    out.vitals = {
      bp: grab(/BP:\s*([^,]+)/i),
      pulse: grab(/Pulse:\s*([\d.]+)/i),
      temp: grab(/Temp:\s*([\d.]+)/i),
      weight: grab(/Wt:\s*([\d.]+)/i),
      height: grab(/Ht:\s*([\d.]+)/i),
      spo2: grab(/SpO2:\s*([\d.]+)/i),
      resp: grab(/RR:\s*([\d.]+)/i),
    };

    const plan = String(soap.plan ?? "");
    const line = (label: string) =>
      new RegExp(`^${label}:\\s*(.*)$`, "im").exec(plan)?.[1]?.trim() ?? "";
    const follow = line("Follow-up");
    const fm = /^(\d{4}-\d{2}-\d{2})(?:\s*\((.*)\))?/.exec(follow);
    if (fm) {
      out.followUpDate = fm[1];
      if (fm[2]?.trim()) out.followUpNotes = fm[2].trim();
    }
    const labs = line("Lab Tests");
    if (labs && labs.toLowerCase() !== "none") {
      out.labTests = labs
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => ({ name }));
    }
    const refs = line("Referrals");
    if (refs && refs.toLowerCase() !== "none") {
      out.referrals = refs
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean)
        .map((id) => ({ department: input.departmentNameById?.(id) || id }));
    }
  }

  const apt = (input.appointments ?? [])
    .map((a) => ({ a, t: ms(a.dateTime) }))
    .filter((x) => Number.isFinite(x.t) && sameLocalDay(x.t, at))
    .sort(
      (x, y) =>
        Number(y.a.status === "Completed") - Number(x.a.status === "Completed") ||
        Math.abs(x.t - at) - Math.abs(y.t - at),
    )[0]?.a;
  if (apt) {
    out.visit = {
      doctorId: apt.doctorId || undefined,
      doctorName: apt.doctorName || undefined,
      doctorQualifications: apt.doctorQualifications || undefined,
      departmentName: apt.departmentName || undefined,
      tokenNo: apt.tokenNo ?? null,
      timeSlot: apt.timeSlot || undefined,
      dateTime: apt.dateTime ? new Date(apt.dateTime as any).toISOString() : undefined,
      reason: apt.reason || undefined,
      appointmentType: apt.appointmentType || undefined,
      consultationMode: apt.consultationMode || undefined,
    };
  }
  return out;
}

/**
 * Browser only: loads a logo URL and re-encodes it as PNG (jsPDF embeds PNG and
 * JPEG reliably; WebP not everywhere). Resolves null when it cannot be loaded,
 * e.g. offline or blocked by CORS, so the PDF falls back to the clinic name.
 */
export function loadLogoForPdf(
  url: string | null | undefined,
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (!url || typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = setTimeout(() => resolve(null), 8000);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx || !canvas.width || !canvas.height) return resolve(null);
        ctx.drawImage(img, 0, 0);
        resolve({
          dataUrl: canvas.toDataURL("image/png"),
          width: canvas.width,
          height: canvas.height,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}
