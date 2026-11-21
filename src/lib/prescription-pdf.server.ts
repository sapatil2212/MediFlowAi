/**
 * prescription-pdf.server.ts
 *
 * Builds a saved prescription's PDF on the server, with the same letterhead and
 * layout the dashboard's "Download PDF" produces, so the WhatsApp notification
 * can attach it. Reads only rows of the given tenant. Also builds the fictional
 * sample PDF Meta reviews the document-header template with.
 */
import { query, queryOne } from "./db";
import { buildPrescriptionPdf, type RxDetails, type RxMedication } from "./prescription-pdf";

export interface BuiltPrescriptionPdf {
  bytes: Uint8Array;
  filename: string;
}

type Logo = { dataUrl: string; width: number; height: number; format: "PNG" | "JPEG" };

/** Pixel size of a PNG or baseline/progressive JPEG, or null for other formats. */
export function imageInfo(
  buf: Uint8Array,
): { format: "PNG" | "JPEG"; width: number; height: number } | null {
  if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return { format: "PNG", width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      const len = (buf[i + 2] << 8) | buf[i + 3];
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        const height = (buf[i + 5] << 8) | buf[i + 6];
        const width = (buf[i + 7] << 8) | buf[i + 8];
        return width > 0 && height > 0 ? { format: "JPEG", width, height } : null;
      }
      i += 2 + len;
    }
  }
  return null;
}

/** The clinic logo as an embeddable image, or null (the clinic name prints instead). */
async function loadLogo(url: string | null | undefined): Promise<Logo | null> {
  const src = String(url ?? "").trim();
  if (!/^https:\/\//i.test(src)) return null;
  try {
    const res = await fetch(src, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > 3_000_000) return null;
    const info = imageInfo(buf);
    if (!info) return null;
    const mime = info.format === "PNG" ? "image/png" : "image/jpeg";
    return {
      dataUrl: `data:${mime};base64,${Buffer.from(buf).toString("base64")}`,
      width: info.width,
      height: info.height,
      format: info.format,
    };
  } catch {
    return null;
  }
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === "object") return value as T;
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    return fallback;
  }
}

/**
 * The PDF of one saved prescription of the tenant, or null when the
 * prescription (or its patient) no longer exists.
 */
export async function buildSavedPrescriptionPdf(
  tenantId: string,
  prescriptionId: string,
): Promise<BuiltPrescriptionPdf | null> {
  const rx = await queryOne<any>(
    `SELECT p.id, p.medications, p.notes, p.details, p.createdAt,
            pt.name AS patientName, pt.patientNo, pt.phone AS patientPhone, pt.age, pt.gender
       FROM Prescription p
       JOIN Patient pt ON pt.id = p.patientId AND pt.tenantId = p.tenantId
      WHERE p.tenantId = ? AND p.id = ?
      LIMIT 1`,
    [tenantId, prescriptionId],
  );
  if (!rx) return null;

  const details = parseJson<RxDetails>(rx.details, {});
  const visit = { ...(details.visit || {}) };
  // Fill doctor details from the directory when the snapshot lacks them.
  if (!visit.doctorName || !visit.doctorQualifications || !visit.departmentName) {
    const doc = visit.doctorId
      ? await queryOne<any>(
          `SELECT d.name, d.qualifications, dep.name AS departmentName
             FROM Doctor d LEFT JOIN Department dep ON dep.id = d.departmentId
            WHERE d.tenantId = ? AND d.id = ? LIMIT 1`,
          [tenantId, visit.doctorId],
        ).catch(() => null)
      : null;
    if (doc) {
      visit.doctorName = visit.doctorName || doc.name || "";
      visit.doctorQualifications = visit.doctorQualifications || doc.qualifications || "";
      visit.departmentName = visit.departmentName || doc.departmentName || "";
    }
  }

  const [profile, owner] = await Promise.all([
    queryOne<any>(
      "SELECT clinicName, address, phone, email, logoUrl FROM ClinicProfile WHERE tenantId = ? LIMIT 1",
      [tenantId],
    ).catch(() => null),
    queryOne<any>(
      "SELECT clinicName, name, phone, email FROM User WHERE tenantId = ? ORDER BY createdAt ASC LIMIT 1",
      [tenantId],
    ).catch(() => null),
  ]);
  const logo = await loadLogo(profile?.logoUrl);

  const issuedOn = visit.dateTime
    ? new Date(visit.dateTime)
    : rx.createdAt
      ? new Date(rx.createdAt)
      : new Date();
  const branchName = String(visit.branchName || "").trim();

  const doc = buildPrescriptionPdf({
    clinic: {
      name: String(owner?.clinicName || profile?.clinicName || "Clinic"),
      // The main branch is the clinic itself: only a sub-branch is named.
      branchName,
      branchAddress: branchName
        ? String(visit.branchAddress || "")
        : String(profile?.address || "").trim(),
      phone: String(profile?.phone || owner?.phone || "").trim(),
      email: String(profile?.email || owner?.email || "").trim(),
      logo,
    },
    patient: {
      name: String(rx.patientName || "Patient"),
      id: String(rx.patientNo || "-"),
      phone: String(rx.patientPhone || "-"),
      ageGender: [
        rx.age ? `${rx.age} yrs` : "",
        rx.gender && rx.gender !== "Not specified" ? String(rx.gender) : "",
      ]
        .filter(Boolean)
        .join(" / "),
    },
    issuedOn: Number.isNaN(issuedOn.getTime()) ? new Date() : issuedOn,
    rxId: String(rx.id),
    details: { ...details, visit },
    medications: parseJson<RxMedication[]>(rx.medications, []),
    advice: String(rx.notes || ""),
    fallbackDoctorName: String(owner?.name || ""),
  });

  const stamp = (Number.isNaN(issuedOn.getTime()) ? new Date() : issuedOn)
    .toISOString()
    .slice(0, 10);
  return {
    bytes: new Uint8Array(doc.output("arraybuffer")),
    filename: `Prescription-${stamp}.pdf`,
  };
}

/** Whether `prescriptionId` is the newest prescription of its patient (re-saves supersede). */
export async function isLatestPrescriptionOfPatient(
  tenantId: string,
  prescriptionId: string,
): Promise<boolean> {
  const rows = await query<any>(
    `SELECT p2.id
       FROM Prescription p1
       JOIN Prescription p2 ON p2.tenantId = p1.tenantId AND p2.patientId = p1.patientId
      WHERE p1.tenantId = ? AND p1.id = ?
      ORDER BY p2.createdAt DESC, p2.id DESC
      LIMIT 1`,
    [tenantId, prescriptionId],
  );
  return rows.length > 0 && String(rows[0].id) === prescriptionId;
}

/** A fictional prescription used only as Meta's review sample for the template. */
export function buildSamplePrescriptionPdfBytes(): Uint8Array {
  const doc = buildPrescriptionPdf({
    clinic: {
      name: "City Care Clinic",
      branchName: "",
      branchAddress: "12 MG Road, Pune 411001",
      phone: "+91 90000 00000",
      email: "care@example.com",
      logo: null,
    },
    patient: { name: "Rahul", id: "P-001", phone: "+91 90000 00001", ageGender: "34 yrs / Male" },
    issuedOn: new Date("2026-10-28T10:30:00"),
    details: {
      visit: {
        doctorName: "Dr. Mehta",
        doctorQualifications: "MBBS, MD",
        departmentName: "General Medicine",
        tokenNo: 12,
        timeSlot: "10:30 AM",
      },
      vitals: { bp: "120/80", pulse: "72", temp: "98.6", weight: "70", height: "170" },
      chiefComplaint: "Sample consultation",
      diagnosis: "Sample diagnosis",
      followUpDate: "2026-11-04",
    },
    medications: [
      {
        name: "Sample medicine",
        dosage: "500mg",
        frequency: "Twice daily",
        route: "Oral",
        duration: "5 days",
        instructions: "After food",
      },
    ],
    advice: "Rest and drink plenty of fluids.",
  });
  return new Uint8Array(doc.output("arraybuffer"));
}
