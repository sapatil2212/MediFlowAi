/**
 * prescription-pdf.ts
 *
 * Builds the printable prescription (A4, jsPDF + autotable). Pure: it takes
 * every value as input and does no I/O, so the same document is produced for a
 * live consultation, a re-export from the patient chart, and the tests.
 *
 * Layout (prescription pad): clinic name (or logo) and branch/address on the
 * left, doctor, qualifications and department on the right, a teal rule, a
 * boxed patient & visit block, then titled sections: patient vitals, chief
 * complaint, primary diagnosis, Rx (medications) table, recommended lab tests,
 * referrals, advice, follow-up details; authorized signature bottom right and
 * an electronic-prescription footer with the bookmytime.tech link.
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
    logo?: { dataUrl: string; width: number; height: number } | null;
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
 * Builds the document (prescription-pad layout: clinic name and doctor on top,
 * a boxed patient/visit block, then titled sections). The caller saves or
 * emails it.
 */
export function buildPrescriptionPdf(input: PrescriptionPdfInput): jsPDF {
  const { clinic, patient, details: d } = input;
  const visit = d.visit ?? {};
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const L = 14;
  const R = pageW - 14;
  const W = R - L;
  const FOOTER_SPACE = 20;
  const TOP = 16;

  const doctorName = visit.doctorName || input.fallbackDoctorName || "";
  const qualifications = visit.doctorQualifications || "";
  const department = visit.departmentName || "";
  const issuedOn = input.issuedOn;
  const rxNo = prescriptionNumber(issuedOn, visit.tokenNo, input.rxId);
  const setColor = (c: [number, number, number]) => doc.setTextColor(c[0], c[1], c[2]);
  const font = (style: "normal" | "bold" | "italic", size: number, color = INK) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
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
    ensureSpace(16);
    y += 3;
    font("bold", 10.5, ACCENT);
    doc.text(upper ? title.toUpperCase() : title, L, y);
    y += 2.2;
    doc.setDrawColor(HAIRLINE[0], HAIRLINE[1], HAIRLINE[2]);
    doc.setLineWidth(0.3);
    doc.line(L, y, R, y);
    y += 5;
  };
  // Plain paragraph text under a section.
  const paragraph = (text: string) => {
    font("normal", 9, INK);
    const lines: string[] = doc.splitTextToSize(text, W);
    for (const line of lines) {
      ensureSpace(5);
      doc.text(line, L, y);
      y += 4.6;
    }
    y += 2;
  };
  // "Label: value" lines laid out in equal columns.
  const columns = (items: string[], perRow: number) => {
    font("normal", 8.5, INK);
    const colW = W / perRow;
    for (let i = 0; i < items.length; i += perRow) {
      ensureSpace(6);
      items.slice(i, i + perRow).forEach((item, c) => {
        const text: string[] = doc.splitTextToSize(item, colW - 3);
        doc.text(text[0], L + c * colW, y);
      });
      y += 5.4;
    }
    y += 1.5;
  };

  // ── Header: clinic (or logo) left, doctor right, teal rule ───────────────
  let leftBottom = 14;
  let drewLogo = false;
  const logo = clinic.logo;
  if (logo && logo.width > 0 && logo.height > 0) {
    try {
      // Fit inside 60 x 16 mm, keeping the logo's proportions.
      const scale = Math.min(60 / logo.width, 16 / logo.height);
      const w = logo.width * scale;
      const h = logo.height * scale;
      doc.addImage(logo.dataUrl, "PNG", L, 8, w, h);
      leftBottom = 8 + h + 1;
      drewLogo = true;
    } catch {
      drewLogo = false;
    }
  }
  if (!drewLogo) {
    font("bold", 20, ACCENT);
    const nameLines: string[] = doc.splitTextToSize(clinic.name.toUpperCase(), W * 0.6);
    doc.text(nameLines, L, 17);
    leftBottom = 17 + (nameLines.length - 1) * 7.5;
  }

  // Sub-line under the name: the branch (if any) and the pad title, then the
  // address and contact in smaller text.
  let hy = leftBottom + 5.5;
  font("normal", 8.5, MUTED);
  const padTitle = [clinic.branchName, "Prescription pad"].filter(Boolean).join("  ·  ");
  doc.text(padTitle.toUpperCase(), L, hy);
  hy += 4.2;
  font("normal", 7.8, MUTED);
  const contact = [clinic.phone && `Tel: ${clinic.phone}`, clinic.email]
    .filter(Boolean)
    .join("   |   ");
  for (const line of [clinic.branchAddress, contact].filter(Boolean)) {
    const wrapped: string[] = doc.splitTextToSize(line, W * 0.6);
    doc.text(wrapped, L, hy);
    hy += wrapped.length * 3.8;
  }

  let dy = 17;
  if (doctorName || department) {
    font("bold", 13, INK);
    const top = (doctorName || department).toUpperCase();
    doc.text(doc.splitTextToSize(top, W * 0.38)[0], R, dy, { align: "right" });
    dy += 5.5;
    font("normal", 9, MUTED);
    // The department is shown unless the qualification line already names it.
    const showDept =
      doctorName && department && !qualifications.toLowerCase().includes(department.toLowerCase());
    const sub = [qualifications, showDept ? `Department: ${department}` : ""].filter(Boolean);
    for (const line of sub) {
      const wrapped: string[] = doc.splitTextToSize(line, W * 0.38);
      doc.text(wrapped, R, dy, { align: "right" });
      dy += wrapped.length * 4.2;
    }
  }

  y = Math.max(hy - 1.5, dy - 1, 26);
  doc.setFillColor(ACCENT[0], ACCENT[1], ACCENT[2]);
  doc.rect(L, y, W, 1.3, "F");
  y += 6;

  // ── Patient & visit box ──────────────────────────────────────────────────
  const followUp = parseYmd(d.followUpDate);
  const visitType =
    visit.consultationMode === "video" ? "Video consultation" : visit.appointmentType || "";
  const leftRows = (
    [
      ["Patient", patient.name],
      ["ID", patient.id],
      ["Phone", patient.phone],
      ["Age / Gender", patient.ageGender],
      // The main branch is the clinic itself, so only a sub-branch is named.
      ["Branch", clinic.branchName],
    ] as [string, string][]
  ).filter(([, v]) => v && String(v).trim());
  const time = fmtTime(visit.timeSlot, issuedOn);
  const rightRows = (
    [
      ["Date", fmtShort(issuedOn)],
      ["Time", time],
      ["Token", visit.tokenNo ? `#${visit.tokenNo}` : ""],
      ["Type", visitType],
      ["Rx No", rxNo],
    ] as [string, string][]
  ).filter(([, v]) => v && String(v).trim());
  const rowsCount = Math.max(leftRows.length, rightRows.length);
  const reason = visit.reason?.trim() && !d.chiefComplaint?.trim() ? visit.reason.trim() : "";
  const boxPad = 5;
  const lineH = 6;
  const reasonLines: string[] = reason
    ? doc.splitTextToSize(`Reason for visit: ${reason}`, W - boxPad * 2)
    : [];
  const boxH = boxPad * 2 + rowsCount * lineH + reasonLines.length * 4.6 - 1.5;
  doc.setFillColor(BOX_FILL[0], BOX_FILL[1], BOX_FILL[2]);
  doc.setDrawColor(BOX_LINE[0], BOX_LINE[1], BOX_LINE[2]);
  doc.setLineWidth(0.4);
  doc.rect(L, y, W, boxH, "FD");
  const colX = [L + boxPad, L + W * 0.56];
  const rowY0 = y + boxPad + 3.2;
  font("bold", 9, INK);
  [leftRows, rightRows].forEach((rows, c) => {
    rows.forEach(([label, value], r) => {
      const text = `${label}: ${value}`;
      const maxW = c === 0 ? W * 0.5 - boxPad : W * 0.44 - boxPad;
      doc.text(doc.splitTextToSize(text, maxW)[0], colX[c], rowY0 + r * lineH);
    });
  });
  if (reasonLines.length) {
    font("normal", 8.5, INK);
    doc.text(reasonLines, colX[0], rowY0 + rowsCount * lineH);
  }
  y += boxH + 6;

  // ── Patient vitals ───────────────────────────────────────────────────────
  const v = d.vitals ?? {};
  const vitals = (
    [
      ["Blood Pressure", v.bp, "mmHg"],
      ["Pulse", v.pulse, "bpm"],
      ["Temp", v.temp, "°F"],
      ["Resp Rate", v.resp, "/min"],
      ["Weight", v.weight, "kg"],
      ["Height", v.height, "cm"],
      ["SpO2", v.spo2, "%"],
    ] as [string, string | undefined, string][]
  )
    .filter(([, val]) => val && String(val).trim())
    .map(([label, val, unit]) => {
      const value = String(val).trim();
      // Keep a unit the clinician already typed ("98.6°F", "16/min").
      const shown = value.toLowerCase().endsWith(unit.toLowerCase().replace("°", ""))
        ? value
        : unit === "%" || unit === "°F" || unit === "/min"
          ? `${value}${unit}`
          : `${value} ${unit}`;
      return `${label}: ${shown}`;
    });
  const wt = Number(v.weight);
  const ht = Number(v.height) / 100;
  if (wt > 0 && ht > 0) vitals.push(`BMI: ${(wt / (ht * ht)).toFixed(1)}`);
  if (vitals.length > 0) {
    section("Patient vitals");
    columns(vitals, 4);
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
    autoTable(doc, {
      theme: "plain",
      startY: y - 2,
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
        fontSize: 8.5,
        cellPadding: { top: 2.6, bottom: 2.6, left: 2.4, right: 2.4 },
        textColor: INK as any,
        overflow: "linebreak",
        valign: "middle",
      },
      headStyles: {
        fillColor: ACCENT as any,
        textColor: [255, 255, 255] as any,
        fontStyle: "bold",
        fontSize: 8.5,
      },
      bodyStyles: { fillColor: [255, 255, 255] as any, textColor: [70, 76, 82] as any },
      // First, third, ... rows shaded, as on the printed pad.
      alternateRowStyles: { fillColor: ROW_FILL as any },
      columnStyles: {
        0: { cellWidth: 34, textColor: INK as any },
        1: { cellWidth: 25 },
        2: { cellWidth: 36 },
        3: { cellWidth: 21 },
        4: { cellWidth: 27 },
      },
    } as any);
    y = lastY(y) + 8;
  } else {
    paragraph("No medicines prescribed.");
  }

  // ── Recommended lab tests ────────────────────────────────────────────────
  const tests = (d.labTests ?? []).filter((t) => t && String(t.name ?? "").trim());
  if (tests.length > 0) {
    section("Recommended lab tests");
    tests.forEach((t, i) => {
      const extra = t.instructions?.trim() ? ` - ${t.instructions.trim()}` : "";
      paragraph(`${i + 1}. ${t.name.trim()}${extra}`);
      y -= 2;
    });
    y += 2;
  }

  // ── Referrals ────────────────────────────────────────────────────────────
  const referrals = (d.referrals ?? []).filter((r) => r && (r.department || r.doctor || r.notes));
  if (referrals.length > 0) {
    section("Referrals");
    referrals.forEach((r, i) => {
      const who = [r.department, r.doctor].filter(Boolean).join(" - ");
      paragraph(`${i + 1}. ${who || "Referral"}${r.notes ? `: ${r.notes}` : ""}`);
      y -= 2;
    });
    y += 2;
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
    for (const line of followLines) {
      paragraph(line);
      y -= 2;
    }
    y += 2;
  }

  // ── Authorized signature, bottom right of the last page ─────────────────
  // Anchored just above the footer line (which sits at pageH - 11), so it only
  // moves to a new page when the content reaches that far down.
  const sigTop = pageH - 34;
  if (y + 2 > sigTop) {
    doc.addPage();
    y = TOP;
  }
  const sigX = R - 52;
  doc.setDrawColor(BOX_LINE[0], BOX_LINE[1], BOX_LINE[2]);
  doc.setLineWidth(0.4);
  doc.line(sigX, sigTop + 4, R, sigTop + 4);
  font("bold", 9.5, INK);
  doc.text("Authorized Signature", sigX, sigTop + 9.5);
  font("italic", 8.5, MUTED);
  let sy = sigTop + 14;
  if (doctorName) {
    doc.text(doctorName.toUpperCase(), sigX, sy);
    sy += 4;
  }
  if (department) {
    font("normal", 8, MUTED);
    doc.text(`Department: ${department}`, sigX, sy);
  }

  // ── Footer on every page ─────────────────────────────────────────────────
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    font("normal", 7.5, MUTED);
    doc.text(
      "This is an electronically generated prescription. No physical signature required.",
      L,
      pageH - 11,
    );
    // Clickable BookMyTime link, bottom right.
    const prefix = "Powered by ";
    const linkText = "bookmytime.tech";
    const linkW = doc.getTextWidth(linkText);
    const prefixW = doc.getTextWidth(prefix);
    doc.text(prefix, R - linkW - prefixW, pageH - 11);
    setColor(ACCENT);
    doc.textWithLink(linkText, R - linkW, pageH - 11, { url: BOOKMYTIME_URL });
    if (pages > 1) {
      setColor(MUTED);
      doc.text(`Page ${p} of ${pages}`, R, pageH - 6.5, { align: "right" });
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
