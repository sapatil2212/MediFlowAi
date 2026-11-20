/**
 * prescription-pdf.ts
 *
 * Builds the printable prescription (A4, jsPDF + autotable). Pure: it takes
 * every value as input and does no I/O, so the same document is produced for a
 * live consultation, a re-export from the patient chart, and the tests.
 *
 * Sections, in order: letterhead (clinic, branch + address, contact, doctor,
 * qualifications, department), title bar, patient & visit details, vitals,
 * chief complaint, diagnosis, medicines, tests suggested, referrals, advice,
 * follow-up & billing, signature (department), footer with page numbers.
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

/** Builds the document. The caller saves or emails it. */
export function buildPrescriptionPdf(input: PrescriptionPdfInput): jsPDF {
  const { clinic, patient, details: d } = input;
  const visit = d.visit ?? {};
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const L = 14;
  const R = pageW - 14;
  const W = R - L;
  const FOOTER_SPACE = 22;

  const doctorName = visit.doctorName || input.fallbackDoctorName || "";
  const qualifications = visit.doctorQualifications || "";
  const department = visit.departmentName || "";
  const issuedOn = input.issuedOn;
  const rxNo = prescriptionNumber(issuedOn, visit.tokenNo, input.rxId);
  const setColor = (c: [number, number, number]) => doc.setTextColor(c[0], c[1], c[2]);

  let y = 0;
  const lastY = (fallback: number) => (doc as any).lastAutoTable?.finalY ?? fallback;
  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - FOOTER_SPACE) {
      doc.addPage();
      y = 18;
    }
  };

  const base = {
    theme: "grid" as const,
    margin: { left: L, right: pageW - R, bottom: FOOTER_SPACE, top: 18 },
    styles: {
      fontSize: 8.5,
      cellPadding: 2.2,
      textColor: INK as any,
      lineColor: HAIRLINE as any,
      lineWidth: 0.2,
      valign: "middle" as const,
      overflow: "linebreak" as const,
    },
    headStyles: {
      fillColor: ACCENT as any,
      textColor: [255, 255, 255] as any,
      fontStyle: "bold" as const,
      fontSize: 8,
    },
    alternateRowStyles: { fillColor: ZEBRA as any },
  };
  const labelCell = {
    fontStyle: "bold" as const,
    fillColor: ACCENT_SOFT as any,
    textColor: MUTED as any,
    cellWidth: 30,
  };

  const section = (title: string) => {
    ensureSpace(18);
    doc.setFillColor(ACCENT[0], ACCENT[1], ACCENT[2]);
    doc.rect(L, y - 3.6, 1.2, 4.6, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    setColor(ACCENT);
    doc.text(title.toUpperCase(), L + 3, y);
    y += 3;
  };
  const textBlock = (text: string) => {
    autoTable(doc, {
      ...base,
      startY: y,
      body: [[text]],
      alternateRowStyles: undefined,
      styles: { ...base.styles, fontSize: 9.5, cellPadding: 3 },
    });
    y = lastY(y) + 7;
  };
  const infoGrid = (pairs: [string, string][]) => {
    const body: string[][] = [];
    for (let i = 0; i < pairs.length; i += 2) {
      const a = pairs[i];
      const b = pairs[i + 1] ?? ["", ""];
      body.push([a[0], a[1] || "-", b[0], b[0] ? b[1] || "-" : ""]);
    }
    autoTable(doc, {
      ...base,
      startY: y,
      body,
      alternateRowStyles: undefined,
      columnStyles: {
        0: labelCell,
        1: { cellWidth: W / 2 - 30 },
        2: labelCell,
        3: { cellWidth: W / 2 - 30 },
      },
    });
    y = lastY(y) + 7;
  };

  // ── Letterhead: logo top-left, or the clinic name when there is none ──
  doc.setFillColor(ACCENT[0], ACCENT[1], ACCENT[2]);
  doc.rect(0, 0, pageW, 3, "F");
  let hy = 20.5;
  let drewLogo = false;
  const logo = clinic.logo;
  if (logo && logo.width > 0 && logo.height > 0) {
    try {
      // Fit inside 55 x 18 mm, keeping the logo's proportions.
      const scale = Math.min(55 / logo.width, 18 / logo.height);
      const w = logo.width * scale;
      const h = logo.height * scale;
      doc.addImage(logo.dataUrl, "PNG", L, 7, w, h);
      hy = 7 + h + 4.5;
      drewLogo = true;
    } catch {
      drewLogo = false;
    }
  }
  if (!drewLogo) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(17);
    setColor(ACCENT);
    doc.text(clinic.name, L, 15);
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  setColor(MUTED);
  const contact = [clinic.phone && `Tel: ${clinic.phone}`, clinic.email]
    .filter(Boolean)
    .join("   |   ");
  for (const line of [clinic.branchName, clinic.branchAddress, contact].filter(Boolean)) {
    const wrapped: string[] = doc.splitTextToSize(line, W * 0.58);
    doc.text(wrapped, L, hy);
    hy += wrapped.length * 4;
  }

  if (doctorName || department) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    setColor(INK);
    doc.text(doctorName || department, R, 15, { align: "right" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    setColor(MUTED);
    let dy = 20.5;
    const lines = [qualifications, doctorName ? department && `Department: ${department}` : ""];
    for (const line of lines.filter(Boolean) as string[]) {
      const wrapped: string[] = doc.splitTextToSize(line, W * 0.4);
      doc.text(wrapped, R, dy, { align: "right" });
      dy += wrapped.length * 4;
    }
    hy = Math.max(hy, dy);
  }

  y = Math.max(hy, 28) + 1;
  doc.setDrawColor(ACCENT[0], ACCENT[1], ACCENT[2]);
  doc.setLineWidth(0.6);
  doc.line(L, y, R, y);

  y += 7;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  setColor(INK);
  doc.text("PRESCRIPTION", L, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  setColor(MUTED);
  doc.text(`${rxNo}   |   ${fmtDate(issuedOn)}`, R, y, { align: "right" });
  y += 6;

  // ── Patient & visit ──────────────────────────────────────────
  const followUp = parseYmd(d.followUpDate);
  const visitType =
    visit.consultationMode === "video" ? "Video consultation" : visit.appointmentType || "OPD";
  section("Patient & visit details");
  infoGrid([
    ["Patient name", patient.name],
    ["Patient ID", patient.id],
    ["Age / Gender", patient.ageGender],
    ["Phone", patient.phone],
    ["Visit date", fmtDate(issuedOn)],
    ["Time slot", visit.timeSlot || ""],
    ["Token no.", visit.tokenNo ? `#${visit.tokenNo}` : ""],
    ["Visit type", visitType],
    ["Doctor", doctorName],
    ["Department", department],
    // The main branch is the clinic itself, so only a sub-branch is named.
    ...((clinic.branchName ? [["Branch", clinic.branchName]] : []) as [string, string][]),
    ["Follow-up", followUp ? fmtDate(followUp) : ""],
  ]);
  if (clinic.branchAddress || visit.reason) {
    autoTable(doc, {
      ...base,
      startY: y - 7,
      body: [
        ...(clinic.branchAddress
          ? [[clinic.branchName ? "Branch address" : "Address", clinic.branchAddress]]
          : []),
        ...(visit.reason ? [["Reason for visit", visit.reason]] : []),
      ],
      alternateRowStyles: undefined,
      columnStyles: { 0: labelCell },
    });
    y = lastY(y) + 7;
  }

  // ── Vitals ───────────────────────────────────────────────────
  const v = d.vitals ?? {};
  const vitals = (
    [
      ["Blood pressure", v.bp, "mmHg"],
      ["Pulse", v.pulse, "bpm"],
      ["Temperature", v.temp, "°F"],
      ["SpO2", v.spo2, "%"],
      ["Resp. rate", v.resp, "/min"],
      ["Weight", v.weight, "kg"],
      ["Height", v.height, "cm"],
    ] as [string, string | undefined, string][]
  ).filter(([, val]) => val && String(val).trim()) as [string, string, string][];
  const wt = Number(v.weight);
  const ht = Number(v.height) / 100;
  if (wt > 0 && ht > 0) vitals.push(["BMI", (wt / (ht * ht)).toFixed(1), "kg/m²"]);
  if (vitals.length > 0) {
    section("Vitals");
    const perRow = 4;
    const rows: string[][] = [];
    for (let i = 0; i < vitals.length; i += perRow) {
      const chunk = vitals.slice(i, i + perRow);
      const head = chunk.map(([label]) => label);
      const vals = chunk.map(([, value, unit]) => `${value} ${unit}`);
      while (head.length < perRow) {
        head.push("");
        vals.push("");
      }
      rows.push(head, vals);
    }
    autoTable(doc, {
      ...base,
      startY: y,
      body: rows,
      alternateRowStyles: undefined,
      didParseCell: (cell: any) => {
        if (cell.section !== "body") return;
        if (cell.row.index % 2 === 0) {
          cell.cell.styles.fontStyle = "bold";
          cell.cell.styles.fontSize = 7.5;
          cell.cell.styles.textColor = MUTED;
          cell.cell.styles.fillColor = ACCENT_SOFT;
        } else {
          cell.cell.styles.fontSize = 10;
          cell.cell.styles.fontStyle = "bold";
        }
      },
    } as any);
    y = lastY(y) + 7;
  }

  if (d.chiefComplaint?.trim()) {
    section("Chief complaint");
    textBlock(d.chiefComplaint.trim());
  }
  if (d.diagnosis?.trim()) {
    section("Diagnosis");
    textBlock(d.diagnosis.trim());
  }

  // ── Rx ───────────────────────────────────────────────────────
  section("Rx - Medicines");
  const meds = (input.medications ?? []).filter((m) => m && String(m.name ?? "").trim());
  if (meds.length > 0) {
    autoTable(doc, {
      ...base,
      startY: y,
      head: [["#", "Medicine", "Dosage", "Frequency", "Route", "Duration", "Instructions"]],
      body: meds.map((m, i) => [
        String(i + 1),
        m.name || "",
        m.dosage || "",
        m.frequency || "",
        m.route || "",
        m.duration || "",
        m.instructions || "",
      ]),
      columnStyles: {
        0: { cellWidth: 8, halign: "center" },
        1: { fontStyle: "bold", cellWidth: 38 },
        6: { cellWidth: 46 },
      },
    });
    y = lastY(y) + 7;
  } else {
    textBlock("No medicines prescribed.");
  }

  // ── Tests suggested ──────────────────────────────────────────
  const tests = (d.labTests ?? []).filter((t) => t && String(t.name ?? "").trim());
  section("Tests suggested");
  if (tests.length > 0) {
    autoTable(doc, {
      ...base,
      startY: y,
      head: [["#", "Test / Investigation", "Instructions"]],
      body: tests.map((t, i) => [String(i + 1), t.name.trim(), t.instructions?.trim() || "-"]),
      columnStyles: {
        0: { cellWidth: 8, halign: "center" },
        1: { fontStyle: "bold", cellWidth: 72 },
      },
    });
    y = lastY(y) + 7;
  } else {
    textBlock("No tests advised.");
  }

  // ── Referrals ────────────────────────────────────────────────
  const referrals = (d.referrals ?? []).filter((r) => r && (r.department || r.doctor || r.notes));
  if (referrals.length > 0) {
    section("Referrals");
    autoTable(doc, {
      ...base,
      startY: y,
      head: [["#", "Department", "Doctor", "Notes"]],
      body: referrals.map((r, i) => [
        String(i + 1),
        r.department || "-",
        r.doctor || "-",
        r.notes || "-",
      ]),
      columnStyles: { 0: { cellWidth: 8, halign: "center" } },
    });
    y = lastY(y) + 7;
  }

  if (input.advice?.trim()) {
    section("Advice & instructions");
    textBlock(input.advice.trim());
  }

  // ── Follow-up & billing ──────────────────────────────────────
  const followRows: string[][] = [];
  if (followUp) {
    followRows.push([
      "Next visit",
      followUp.toLocaleDateString("en-GB", {
        weekday: "long",
        day: "2-digit",
        month: "long",
        year: "numeric",
      }),
    ]);
  }
  if (d.followUpNotes?.trim()) followRows.push(["Follow-up notes", d.followUpNotes.trim()]);
  if (Number(d.fee) > 0) {
    followRows.push(["Consultation fee", `Rs. ${Number(d.fee).toLocaleString("en-IN")}`]);
  }
  if (followRows.length > 0) {
    section("Follow-up & billing");
    autoTable(doc, {
      ...base,
      startY: y,
      body: followRows,
      alternateRowStyles: undefined,
      columnStyles: { 0: { ...labelCell, cellWidth: 40 } },
    });
    y = lastY(y) + 7;
  }

  // ── Signature: department under the line ─────────────────────
  ensureSpace(30);
  const sigY = y + 16;
  doc.setDrawColor(MUTED[0], MUTED[1], MUTED[2]);
  doc.setLineWidth(0.3);
  doc.line(R - 62, sigY, R, sigY);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  setColor(INK);
  doc.text(department ? `Department: ${department}` : doctorName || "Doctor", R, sigY + 5, {
    align: "right",
  });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  setColor(MUTED);
  doc.text("Signature & stamp", R, sigY + 9.5, { align: "right" });

  // ── Footer on every page ─────────────────────────────────────
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(HAIRLINE[0], HAIRLINE[1], HAIRLINE[2]);
    doc.setLineWidth(0.3);
    doc.line(L, pageH - 15, R, pageH - 15);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    setColor(MUTED);
    doc.text(
      `${clinic.name}${clinic.branchName ? ` - ${clinic.branchName}` : ""}   |   ${rxNo}`,
      L,
      pageH - 10,
    );
    doc.text(`Page ${p} of ${pages}`, R, pageH - 10, { align: "right" });
    doc.text(
      "Electronically generated prescription. Valid only with the doctor's signature and stamp.",
      L,
      pageH - 6,
    );
    // Clickable BookMyTime link, bottom right.
    const prefix = "Powered by ";
    const linkText = "bookmytime.tech";
    const linkW = doc.getTextWidth(linkText);
    const prefixW = doc.getTextWidth(prefix);
    doc.text(prefix, R - linkW - prefixW, pageH - 6);
    setColor(ACCENT);
    doc.textWithLink(linkText, R - linkW, pageH - 6, { url: BOOKMYTIME_URL });
    setColor(MUTED);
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
