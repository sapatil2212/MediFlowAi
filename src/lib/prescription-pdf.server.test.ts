// @vitest-environment node
//
// Server-side prescription PDF used as the WhatsApp attachment. The database is
// mocked: no real rows are read.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock, queryOneMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  queryOneMock: vi.fn(),
}));
vi.mock("./db", () => ({
  query: (...args: unknown[]) => queryMock(...args),
  queryOne: (...args: unknown[]) => queryOneMock(...args),
  execute: vi.fn(),
}));

import {
  buildSamplePrescriptionPdfBytes,
  buildSavedPrescriptionPdf,
  imageInfo,
  isLatestPrescriptionOfPatient,
} from "./prescription-pdf.server";

const pdfText = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

beforeEach(() => {
  queryMock.mockReset();
  queryOneMock.mockReset();
});

describe("imageInfo", () => {
  it("reads PNG and JPEG sizes and rejects other formats", () => {
    const png = new Uint8Array(32);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    new DataView(png.buffer).setUint32(16, 640);
    new DataView(png.buffer).setUint32(20, 200);
    expect(imageInfo(png)).toEqual({ format: "PNG", width: 640, height: 200 });

    // SOI, APP0 (length 4), SOF0 with height 100 and width 300.
    const jpg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x64,
      0x01, 0x2c, 0x03, 0x00, 0x00,
    ]);
    expect(imageInfo(jpg)).toEqual({ format: "JPEG", width: 300, height: 100 });

    expect(imageInfo(new TextEncoder().encode("GIF89a........"))).toBeNull();
  });
});

describe("buildSavedPrescriptionPdf", () => {
  it("builds the tenant's prescription with its letterhead and returns a PDF file", async () => {
    queryOneMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM Prescription")) {
        return {
          id: "rx-1",
          medications: JSON.stringify([{ name: "Paracetamol", dosage: "650mg" }]),
          notes: "Rest well",
          details: JSON.stringify({
            visit: {
              doctorName: "Dr. Dental",
              doctorQualifications: "BDS",
              departmentName: "Dental",
              dateTime: "2026-11-20T15:00:00",
              tokenNo: 7,
            },
            chiefComplaint: "Tooth pain",
          }),
          createdAt: "2026-11-20T15:05:00",
          patientName: "Swapnil Patil",
          patientNo: "P-001",
          patientPhone: "8830553868",
          age: 26,
          gender: "Male",
        };
      }
      if (sql.includes("FROM ClinicProfile")) {
        return {
          clinicName: "Sunrise",
          address: "Boisar",
          phone: "7758056928",
          email: "",
          logoUrl: null,
        };
      }
      if (sql.includes("FROM User")) return { clinicName: "Sunrise Clinic", name: "Owner" };
      return null;
    });

    const built = await buildSavedPrescriptionPdf("tenant-a", "rx-1");
    expect(built).not.toBeNull();
    expect(built!.filename).toBe("Prescription-2026-11-20.pdf");
    const text = pdfText(built!.bytes);
    expect(text.startsWith("%PDF")).toBe(true);
    for (const w of ["SUNRISE CLINIC", "Swapnil Patil", "Paracetamol", "DR. DENTAL", "Boisar"]) {
      expect(text).toContain(w);
    }
    // Every query is scoped to the tenant.
    for (const call of queryOneMock.mock.calls) expect(call[1]).toContain("tenant-a");
  });

  it("returns null when the prescription does not exist for the tenant", async () => {
    queryOneMock.mockResolvedValue(null);
    expect(await buildSavedPrescriptionPdf("tenant-a", "missing")).toBeNull();
  });
});

describe("isLatestPrescriptionOfPatient", () => {
  it("is true only for the patient's newest prescription", async () => {
    queryMock.mockResolvedValueOnce([{ id: "rx-2" }]);
    expect(await isLatestPrescriptionOfPatient("tenant-a", "rx-1")).toBe(false);
    queryMock.mockResolvedValueOnce([{ id: "rx-2" }]);
    expect(await isLatestPrescriptionOfPatient("tenant-a", "rx-2")).toBe(true);
  });
});

describe("buildSamplePrescriptionPdfBytes", () => {
  it("is a one-page PDF with fictional data only", () => {
    const text = pdfText(buildSamplePrescriptionPdfBytes());
    expect(text.startsWith("%PDF")).toBe(true);
    expect(text).toContain("CITY CARE CLINIC");
    expect(text).toContain("Sample medicine");
  });
});
