/**
 * Clinic screens for the staff app. The home list matches the medical
 * dashboard. Doctors only see and update their own patients. Reception
 * does not get Consultation, Video Consult, or Manage Plans.
 */

import { normalizePlan, planIncludesFeature, rolePermission, type AccountRole } from "./feature-access";

const PREFIX = "/api/staff/clinic/";
const HEALTHCARE = "Healthcare and medical";
const CLINIC_ROLES = new Set(["admin", "doctor", "reception"]);
const STATUSES = new Set(["Pending", "Confirmed", "Completed", "Cancelled", "No Show"]);

type ClinicDb = {
  query: <T = any>(sql: string, params?: any[]) => Promise<T[]>;
  queryOne: <T = any>(sql: string, params?: any[]) => Promise<T | null>;
  execute: (sql: string, params?: any[]) => Promise<unknown>;
};

type Who = { id: string; role: string; tenantId: string; doctorId: string };

export function createClinicHandler(db: ClinicDb) {
  return async function handleClinicRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX)) return json(404, { ok: false, message: "Not found" });
    const who = await resolveClinic(db, request);
    if (who instanceof Response) return who;
    const route = url.pathname.slice(PREFIX.length).replace(/\/+$/, "");
    try {
      if (request.method === "GET" && route === "today") return json(200, { ok: true, ...(await today(db, who)) });
      if (request.method === "GET" && route === "menu") return json(200, { ok: true, ...(await clinicMenu(db, who)) });
      if (request.method === "GET" && route === "desk") return desk(db, who, url.searchParams.get("section") || "");
      if (request.method === "GET" && route === "profile") return json(200, { ok: true, ...(await clinicProfile(db, who)) });
      if (request.method === "POST" && route === "appointments") return await setStatus(db, who, request);
      if (request.method === "POST" && route === "profile") return await saveClinicProfile(db, who, request);
      if (request.method === "POST" && route === "patients") return await addPatient(db, who, request);
      if (request.method === "POST" && route === "doctors") return await saveDoctor(db, who, request);
    } catch (error) {
      console.error("[StaffMobile] clinic request failed:", error instanceof Error ? error.message : error);
      return json(500, { ok: false, message: "Could not load the clinic. Try again." });
    }
    return json(404, { ok: false, message: "Not found" });
  };
}

export async function handleClinicRequest(request: Request): Promise<Response> {
  const db = await import("./db");
  return createClinicHandler(db)(request);
}

async function resolveClinic(db: ClinicDb, request: Request): Promise<Who | Response> {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+([a-f0-9]{64})$/i.exec(header.trim());
  if (!match) return json(401, { ok: false, message: "Sign in again." });
  const token = match[1].toLowerCase();
  const staff = await db.queryOne<any>(
    `SELECT su.id, su.role, su.doctorId, su.tenantId, su.isActive,
            u.profession, u.subscriptionStatus, u.subscriptionExpiresAt
     FROM SubUserSession ss
     JOIN SubUser su ON ss.subUserId = su.id
     JOIN User u ON su.tenantId COLLATE utf8mb4_unicode_ci = u.tenantId COLLATE utf8mb4_unicode_ci
     WHERE ss.token = ? AND ss.expiresAt > ?
     LIMIT 1`,
    [token, new Date()],
  );
  if (staff) {
    const blocked = blockedWorkspace(staff);
    if (blocked) return blocked;
    if (String(staff.profession || "").trim() !== HEALTHCARE || !CLINIC_ROLES.has(String(staff.role))) {
      return json(403, { ok: false, message: "This area is for the clinic." });
    }
    return {
      id: String(staff.id),
      role: String(staff.role),
      tenantId: String(staff.tenantId),
      doctorId: staff.doctorId ? String(staff.doctorId) : "",
    };
  }
  const owner = await db.queryOne<any>(
    `SELECT u.id, u.tenantId, u.profession, u.subscriptionStatus, u.subscriptionExpiresAt
     FROM Session s JOIN User u ON s.userId = u.id
     WHERE s.token = ? AND s.expiresAt > ? LIMIT 1`,
    [token, new Date()],
  );
  if (!owner) return json(401, { ok: false, message: "Sign in again." });
  const blocked = blockedWorkspace(owner);
  if (blocked) return blocked;
  if (String(owner.profession || "").trim() !== HEALTHCARE) {
    return json(403, { ok: false, message: "This area is for the clinic." });
  }
  return { id: String(owner.id), role: "admin", tenantId: String(owner.tenantId || owner.id), doctorId: "" };
}

function blockedWorkspace(row: any): Response | null {
  if (!row.isActive && row.isActive != null) return json(401, { ok: false, message: "Sign in again." });
  if (row.subscriptionStatus === "Cancelled" || row.subscriptionStatus === "PaymentPending") {
    return json(403, { ok: false, message: "This workspace is not active." });
  }
  if (row.subscriptionExpiresAt && new Date(row.subscriptionExpiresAt) < new Date()) {
    return json(403, { ok: false, message: "The clinic subscription has expired." });
  }
  return null;
}

async function today(db: ClinicDb, who: Who) {
  const doctorSql = who.role === "doctor" && who.doctorId ? " AND a.doctorId = ?" : "";
  const params = who.role === "doctor" && who.doctorId ? [who.tenantId, who.doctorId] : [who.tenantId];
  const rows = await db.query<any>(
    `SELECT a.id, a.name, a.phone, a.dateTime, a.timeSlot, a.status, a.tokenNo, a.reason, d.name AS doctorName
     FROM Appointment a
     LEFT JOIN Doctor d
       ON d.id COLLATE utf8mb4_unicode_ci = a.doctorId COLLATE utf8mb4_unicode_ci
      AND d.tenantId COLLATE utf8mb4_unicode_ci = a.tenantId COLLATE utf8mb4_unicode_ci
     WHERE a.tenantId = ? AND DATE(a.dateTime) = CURDATE() ${doctorSql}
     ORDER BY a.dateTime ASC
     LIMIT 200`,
    params,
  );
  const appointments = rows.map((row) => ({
    id: String(row.id),
    name: String(row.name || "Patient"),
    phone: String(row.phone || ""),
    time: String(row.timeSlot || ""),
    at: row.dateTime instanceof Date ? row.dateTime.toISOString() : String(row.dateTime || ""),
    status: String(row.status || "Pending"),
    tokenNo: Number(row.tokenNo) || 0,
    reason: String(row.reason || ""),
    doctor: String(row.doctorName || ""),
  }));
  const count = (status: string) => appointments.filter((item) => item.status === status).length;
  return {
    role: who.role,
    waiting: count("Pending") + count("Confirmed"),
    completed: count("Completed"),
    cancelled: count("Cancelled"),
    appointments,
  };
}

async function setStatus(db: ClinicDb, who: Who, request: Request): Promise<Response> {
  let body: { id?: unknown; status?: unknown };
  try {
    body = await request.json();
  } catch {
    return json(400, { ok: false, message: "Invalid request" });
  }
  const id = typeof body.id === "string" ? body.id : "";
  const status = typeof body.status === "string" ? body.status : "";
  if (!id || !STATUSES.has(status)) return json(400, { ok: false, message: "Choose a valid status" });
  const doctorSql = who.role === "doctor" && who.doctorId ? " AND doctorId = ?" : "";
  const params = who.role === "doctor" && who.doctorId ? [status, who.tenantId, id, who.doctorId] : [status, who.tenantId, id];
  const result = (await db.execute(
    `UPDATE Appointment SET status = ? WHERE tenantId = ? AND id = ? ${doctorSql}`,
    params,
  )) as { affectedRows?: number };
  if (!result?.affectedRows) return json(404, { ok: false, message: "That appointment was not found" });
  return json(200, { ok: true, ...(await today(db, who)) });
}

const CLINIC_SECTIONS: { id: string; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "consultation", label: "Consultation" },
  { id: "calendar", label: "Calendar" },
  { id: "appointments", label: "Appointments List" },
  { id: "liveQueue", label: "Live Queue" },
  { id: "doctors", label: "Doctor Directory" },
  { id: "video", label: "Video Consult" },
  { id: "subLocations", label: "Sub Dep. Bookings" },
  { id: "patients", label: "Patient Records" },
  { id: "settings", label: "Settings" },
  { id: "plans", label: "Manage Plans" },
  { id: "reviews", label: "Reviews" },
];

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type DeskItem = { id?: string; title: string; subtitle: string; meta: string; kind?: string };

function accountRole(role: string): AccountRole {
  if (role === "doctor" || role === "reception" || role === "location") return role;
  return "admin";
}

function roleTitle(role: string): string {
  if (role === "doctor") return "Doctor";
  if (role === "reception") return "Reception";
  return "Clinic admin";
}

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function clip(value: unknown, max = 160): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function when(value: unknown): string {
  const date = value instanceof Date ? value : null;
  if (date && !Number.isNaN(date.getTime())) {
    const pad = (part: number) => String(part).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  return String(value || "").replace("T", " ").slice(0, 16);
}

function ownDoctor(who: Who, column: string): { sql: string; params: string[] } {
  if (who.role !== "doctor") return { sql: "", params: [] };
  if (!who.doctorId) return { sql: " AND 1 = 0", params: [] };
  return { sql: ` AND ${column} = ?`, params: [who.doctorId] };
}

async function planName(db: ClinicDb, tenantId: string): Promise<string | null> {
  try {
    const row = await db.queryOne<any>("SELECT subscriptionPlan FROM User WHERE tenantId = ? LIMIT 1", [tenantId]);
    if (row?.subscriptionPlan) return String(row.subscriptionPlan);
    const byId = await db.queryOne<any>("SELECT subscriptionPlan FROM User WHERE id = ? LIMIT 1", [tenantId]);
    return byId?.subscriptionPlan ? String(byId.subscriptionPlan) : null;
  } catch {
    return null;
  }
}

async function activeLocations(db: ClinicDb, tenantId: string): Promise<number> {
  try {
    const row = await db.queryOne<any>(
      "SELECT COUNT(*) AS total FROM Location WHERE tenantId = ? AND isActive = 1",
      [tenantId],
    );
    return num(row?.total);
  } catch {
    return 0;
  }
}

async function clinicAccess(db: ClinicDb, who: Who) {
  const role = accountRole(who.role);
  const plan = normalizePlan(await planName(db, who.tenantId));
  const consultation = rolePermission(role, "scribe") !== "none" && planIncludesFeature(plan, "scribe");
  const video = rolePermission(role, "video") !== "none" && planIncludesFeature(plan, "video");
  const plans = role === "admin" && rolePermission(role, "plans") !== "none";
  const subLocations = role === "admin" && (await activeLocations(db, who.tenantId)) > 0;
  return { consultation, video, plans, subLocations };
}

function sectionAllowed(id: string, access: { consultation: boolean; video: boolean; plans: boolean; subLocations: boolean }): boolean {
  if (id === "consultation") return access.consultation;
  if (id === "video") return access.video;
  if (id === "plans") return access.plans;
  if (id === "subLocations") return access.subLocations;
  return CLINIC_SECTIONS.some((section) => section.id === id);
}

async function clinicMenu(db: ClinicDb, who: Who) {
  const access = await clinicAccess(db, who);
  return {
    role: who.role,
    title: roleTitle(who.role),
    sections: CLINIC_SECTIONS.filter((section) => sectionAllowed(section.id, access)),
  };
}

async function desk(db: ClinicDb, who: Who, section: string): Promise<Response> {
  const access = await clinicAccess(db, who);
  if (!sectionAllowed(section, access)) {
    return json(403, { ok: false, message: "This screen is not on your clinic account." });
  }
  const items = await deskItems(db, who, section);
  const label = CLINIC_SECTIONS.find((entry) => entry.id === section)?.label || section;
  return json(200, { ok: true, title: label, items });
}

async function deskItems(db: ClinicDb, who: Who, section: string): Promise<DeskItem[]> {
  try {
    if (section === "overview") return overviewItems(db, who);
    if (section === "consultation") return consultationItems(db, who);
    if (section === "calendar") return appointmentItems(db, who, "upcoming");
    if (section === "appointments" || section === "liveQueue") return appointmentItems(db, who, section === "liveQueue" ? "today" : "recent");
    if (section === "doctors") return doctorItems(db, who);
    if (section === "video") return videoItems(db, who);
    if (section === "subLocations") return locationItems(db, who);
    if (section === "patients") return patientItems(db, who);
    if (section === "settings") return settingsItems(db, who);
    if (section === "plans") return planItems(db, who);
    if (section === "reviews") return reviewItems(db, who);
  } catch (error) {
    console.error("[StaffMobile] clinic section failed:", error instanceof Error ? error.message : error);
  }
  return [{ title: "Could not load this list", subtitle: "Try again in a moment.", meta: "" }];
}

function visitItem(row: any): DeskItem {
  return {
    id: String(row.id || ""),
    title: String(row.name || "Patient"),
    subtitle: [row.timeSlot || when(row.dateTime), row.doctorName, row.locationName, clip(row.reason, 80)].filter(Boolean).join(" · "),
    meta: String(row.status || ""),
    kind: "visit",
  };
}

async function overviewItems(db: ClinicDb, who: Who): Promise<DeskItem[]> {
  const day = await today(db, who);
  const scope = ownDoctor(who, "a.doctorId");
  const upcoming = await db.queryOne<any>(
    `SELECT COUNT(*) AS total FROM Appointment a
     WHERE a.tenantId = ? AND a.dateTime >= NOW() AND a.status NOT IN ('Cancelled', 'Completed') ${scope.sql}`,
    [who.tenantId, ...scope.params],
  );
  const patients = who.role === "doctor"
    ? who.doctorId
      ? await db.queryOne<any>(
          `SELECT COUNT(DISTINCT p.id) AS total FROM Patient p
           WHERE p.tenantId = ? AND EXISTS (
             SELECT 1 FROM Appointment a
             WHERE a.patientId COLLATE utf8mb4_unicode_ci = p.id COLLATE utf8mb4_unicode_ci
               AND a.tenantId COLLATE utf8mb4_unicode_ci = p.tenantId COLLATE utf8mb4_unicode_ci
               AND a.doctorId = ?
           )`,
          [who.tenantId, who.doctorId],
        )
      : { total: 0 }
    : await db.queryOne<any>("SELECT COUNT(*) AS total FROM Patient WHERE tenantId = ?", [who.tenantId]);
  const doctors = await db.queryOne<any>("SELECT COUNT(*) AS total FROM Doctor WHERE tenantId = ?", [who.tenantId]);
  return [
    { title: "Waiting today", subtitle: String(day.waiting), meta: "" },
    { title: "Completed today", subtitle: String(day.completed), meta: "" },
    { title: "Cancelled today", subtitle: String(day.cancelled), meta: "" },
    { title: "Still to come", subtitle: String(num(upcoming?.total)), meta: "" },
    { title: "Patients", subtitle: String(num(patients?.total)), meta: who.role === "doctor" ? "Your patients" : "" },
    { title: "Doctors", subtitle: String(num(doctors?.total)), meta: "" },
  ];
}

async function appointmentItems(db: ClinicDb, who: Who, span: "today" | "upcoming" | "recent"): Promise<DeskItem[]> {
  const scope = ownDoctor(who, "a.doctorId");
  const window = span === "today"
    ? "DATE(a.dateTime) = CURDATE()"
    : span === "upcoming"
      ? "a.dateTime >= CURDATE() AND a.dateTime < DATE_ADD(CURDATE(), INTERVAL 14 DAY)"
      : "a.dateTime >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) AND a.dateTime < DATE_ADD(CURDATE(), INTERVAL 30 DAY)";
  const rows = await db.query<any>(
    `SELECT a.id, a.name, a.dateTime, a.timeSlot, a.status, a.reason, d.name AS doctorName
     FROM Appointment a
     LEFT JOIN Doctor d
       ON d.id COLLATE utf8mb4_unicode_ci = a.doctorId COLLATE utf8mb4_unicode_ci
      AND d.tenantId COLLATE utf8mb4_unicode_ci = a.tenantId COLLATE utf8mb4_unicode_ci
     WHERE a.tenantId = ? AND ${window} ${scope.sql}
     ORDER BY a.dateTime ASC
     LIMIT 80`,
    [who.tenantId, ...scope.params],
  );
  return rows.map(visitItem);
}

async function consultationItems(db: ClinicDb, who: Who): Promise<DeskItem[]> {
  const visits = await appointmentItems(db, who, "today");
  const scope = who.role !== "doctor"
    ? { sql: "", params: [] as string[] }
    : who.doctorId
      ? {
          sql: ` AND EXISTS (
          SELECT 1 FROM Appointment a
          WHERE a.patientId COLLATE utf8mb4_unicode_ci = p.id COLLATE utf8mb4_unicode_ci
            AND a.tenantId COLLATE utf8mb4_unicode_ci = s.tenantId COLLATE utf8mb4_unicode_ci
            AND a.doctorId = ?
        )`,
          params: [who.doctorId],
        }
      : { sql: " AND 1 = 0", params: [] as string[] };
  const notes = await db.query<any>(
    `SELECT p.name, s.assessment, s.plan, s.createdAt
     FROM SoapNote s
     JOIN Patient p
       ON p.id COLLATE utf8mb4_unicode_ci = s.patientId COLLATE utf8mb4_unicode_ci
      AND p.tenantId COLLATE utf8mb4_unicode_ci = s.tenantId COLLATE utf8mb4_unicode_ci
     WHERE s.tenantId = ? ${scope.sql}
     ORDER BY s.createdAt DESC
     LIMIT 30`,
    [who.tenantId, ...scope.params],
  );
  return [
    { title: "Today's visits", subtitle: visits.length ? `${visits.length} on the list below` : "No one booked today", meta: "" },
    ...visits,
    { title: "Recording a visit", subtitle: "Save & Record EHR, prescriptions and calling the next patient stay on bookmytime.tech", meta: "" },
    ...notes.map((row) => ({
      title: String(row.name || "Patient"),
      subtitle: clip(row.assessment || row.plan || "Clinical note"),
      meta: when(row.createdAt),
      kind: "note",
    })),
  ];
}

async function doctorItems(db: ClinicDb, who: Who): Promise<DeskItem[]> {
  const rows = await db.query<any>(
    `SELECT d.name, d.designation, d.qualifications, dep.name AS departmentName
     FROM Doctor d
     LEFT JOIN Department dep
       ON dep.id COLLATE utf8mb4_unicode_ci = d.departmentId COLLATE utf8mb4_unicode_ci
      AND dep.tenantId COLLATE utf8mb4_unicode_ci = d.tenantId COLLATE utf8mb4_unicode_ci
     WHERE d.tenantId = ?
     ORDER BY d.name
     LIMIT 80`,
    [who.tenantId],
  );
  if (!rows.length) return [{ title: "No doctors yet", subtitle: "Add doctors from the clinic dashboard.", meta: "" }];
  return rows.map((row) => ({
    title: String(row.name || "Doctor"),
    subtitle: [row.departmentName, row.designation, clip(row.qualifications, 80)].filter(Boolean).join(" · "),
    meta: "",
  }));
}

async function videoItems(db: ClinicDb, who: Who): Promise<DeskItem[]> {
  const scope = who.role === "doctor"
    ? who.doctorId
      ? { sql: " AND (r.doctorId = ? OR a.doctorId = ?)", params: [who.doctorId, who.doctorId] }
      : { sql: " AND 1 = 0", params: [] as string[] }
    : { sql: "", params: [] as string[] };
  const rows = await db.query<any>(
    `SELECT r.state, r.title, r.guestName, r.scheduledAt, a.name AS patientName, a.dateTime, a.timeSlot, d.name AS doctorName
     FROM VideoRoom r
     LEFT JOIN Appointment a
       ON a.id COLLATE utf8mb4_unicode_ci = r.appointmentId COLLATE utf8mb4_unicode_ci
      AND a.tenantId COLLATE utf8mb4_unicode_ci = r.tenantId COLLATE utf8mb4_unicode_ci
     LEFT JOIN Doctor d
       ON d.id COLLATE utf8mb4_unicode_ci = COALESCE(r.doctorId, a.doctorId) COLLATE utf8mb4_unicode_ci
      AND d.tenantId COLLATE utf8mb4_unicode_ci = r.tenantId COLLATE utf8mb4_unicode_ci
     WHERE r.tenantId = ?
       AND (r.endedAt IS NULL OR r.endedAt >= DATE_SUB(NOW(), INTERVAL 2 DAY))
       ${scope.sql}
     ORDER BY COALESCE(r.scheduledAt, a.dateTime, r.createdAt) DESC
     LIMIT 40`,
    [who.tenantId, ...scope.params],
  );
  return [
    ...rows.map((row) => ({
      title: String(row.patientName || row.guestName || row.title || "Video consult"),
      subtitle: [row.timeSlot || when(row.scheduledAt || row.dateTime), row.doctorName].filter(Boolean).join(" · "),
      meta: String(row.state || ""),
    })),
    { title: "Join the call", subtitle: "Video calls open on bookmytime.tech", meta: "" },
  ];
}

async function locationItems(db: ClinicDb, who: Who): Promise<DeskItem[]> {
  const rows = await db.query<any>(
    `SELECT a.id, a.name, a.dateTime, a.timeSlot, a.status, a.reason, l.name AS locationName
     FROM Appointment a
     JOIN Location l
       ON l.id COLLATE utf8mb4_unicode_ci = a.locationId COLLATE utf8mb4_unicode_ci
      AND l.tenantId COLLATE utf8mb4_unicode_ci = a.tenantId COLLATE utf8mb4_unicode_ci
     WHERE a.tenantId = ? AND a.locationId IS NOT NULL AND a.locationId <> ''
     ORDER BY a.dateTime DESC
     LIMIT 80`,
    [who.tenantId],
  );
  if (!rows.length) return [{ title: "No branch bookings", subtitle: "Bookings for a sub location will show up here.", meta: "" }];
  return rows.map(visitItem);
}

async function patientItems(db: ClinicDb, who: Who): Promise<DeskItem[]> {
  if (who.role === "doctor" && !who.doctorId) return [];
  const scope = who.role === "doctor"
    ? ` AND EXISTS (
        SELECT 1 FROM Appointment a
        WHERE a.patientId COLLATE utf8mb4_unicode_ci = p.id COLLATE utf8mb4_unicode_ci
          AND a.tenantId COLLATE utf8mb4_unicode_ci = p.tenantId COLLATE utf8mb4_unicode_ci
          AND a.doctorId = ?
      )`
    : "";
  const params = who.role === "doctor" ? [who.tenantId, who.doctorId] : [who.tenantId];
  const rows = await db.query<any>(
    `SELECT p.patientNo, p.name, p.phone, p.gender, p.age
     FROM Patient p
     WHERE p.tenantId = ? ${scope}
     ORDER BY p.createdAt DESC
     LIMIT 80`,
    params,
  );
  return rows.map((row) => ({
    title: String(row.name || "Patient"),
    subtitle: [row.patientNo, row.phone, row.gender, row.age ? `${row.age} yrs` : ""].filter(Boolean).join(" · "),
    meta: "",
  }));
}

async function settingsItems(db: ClinicDb, who: Who): Promise<DeskItem[]> {
  const profile = await db.queryOne<any>(
    "SELECT clinicName, clinicianName, phone, email, address, contactNo, services FROM ClinicProfile WHERE tenantId = ? LIMIT 1",
    [who.tenantId],
  );
  const hours = await db.query<any>(
    "SELECT dayOfWeek, openTime, closeTime, isClosed FROM ClinicHours WHERE tenantId = ? ORDER BY dayOfWeek",
    [who.tenantId],
  );
  const hourLine = hours.length
    ? hours.map((row) => {
        const day = WEEKDAYS[num(row.dayOfWeek)] || "Day";
        return row.isClosed ? `${day} closed` : `${day} ${row.openTime || ""}–${row.closeTime || ""}`;
      }).join(", ")
    : "Hours are set on bookmytime.tech";
  return [
    { title: "Clinic", subtitle: String(profile?.clinicName || who.tenantId), meta: "" },
    { title: "Clinician", subtitle: String(profile?.clinicianName || "Not set"), meta: "" },
    { title: "Phone", subtitle: String(profile?.phone || profile?.contactNo || "Not set"), meta: "" },
    { title: "Email", subtitle: String(profile?.email || "Not set"), meta: "" },
    { title: "Address", subtitle: clip(profile?.address || "Not set"), meta: "" },
    { title: "Services", subtitle: clip(profile?.services || "Not set"), meta: "" },
    { title: "Hours", subtitle: clip(hourLine, 240), meta: "" },
    { title: "Changes", subtitle: who.role === "admin" ? "Editing clinic settings stays on bookmytime.tech" : "Clinic settings are managed by the clinic admin", meta: "" },
  ];
}

async function planItems(db: ClinicDb, who: Who): Promise<DeskItem[]> {
  const row = await db.queryOne<any>(
    "SELECT subscriptionPlan, subscriptionStatus, subscriptionExpiresAt FROM User WHERE tenantId = ? LIMIT 1",
    [who.tenantId],
  );
  return [
    { title: "Plan", subtitle: String(row?.subscriptionPlan || "Current plan"), meta: String(row?.subscriptionStatus || "") },
    { title: "Renews", subtitle: row?.subscriptionExpiresAt ? when(row.subscriptionExpiresAt) : "No date stored", meta: "" },
    { title: "Change plan", subtitle: "Buying a plan stays on bookmytime.tech", meta: "" },
  ];
}

async function reviewItems(db: ClinicDb, who: Who): Promise<DeskItem[]> {
  const businesses = await db.query<any>(
    "SELECT name, category, status FROM ReviewBusiness WHERE tenantId = ? AND deletedAt IS NULL ORDER BY createdAt DESC LIMIT 20",
    [who.tenantId],
  );
  const feedback = await db.query<any>(
    "SELECT rating, feedbackText, createdAt FROM ReviewCustomerApproval WHERE tenantId = ? ORDER BY createdAt DESC LIMIT 30",
    [who.tenantId],
  );
  const items: DeskItem[] = [
    ...businesses.map((row) => ({
      title: String(row.name || "Business"),
      subtitle: String(row.category || "Reviews"),
      meta: String(row.status || ""),
    })),
    ...feedback.map((row) => ({
      title: `${num(row.rating)} / 5`,
      subtitle: clip(row.feedbackText || "No comment"),
      meta: when(row.createdAt),
    })),
  ];
  if (!items.length) {
    return [{ title: "No reviews yet", subtitle: "Reviews collected on bookmytime.tech will show up here.", meta: "" }];
  }
  if (who.role !== "admin") {
    items.push({ title: "Managing reviews", subtitle: "Campaigns and QR codes stay with the clinic admin on bookmytime.tech", meta: "" });
  }
  return items;
}

async function readJson(request: Request): Promise<Record<string, unknown> | Response> {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(400, { ok: false, message: "Invalid request" });
    return body as Record<string, unknown>;
  } catch {
    return json(400, { ok: false, message: "Invalid request" });
  }
}

async function clinicProfile(db: ClinicDb, who: Who) {
  const profile = await db.queryOne<any>(
    "SELECT clinicName, clinicianName, phone, email, address, whatsappNo, services FROM ClinicProfile WHERE tenantId = ? LIMIT 1",
    [who.tenantId],
  ).catch(() => null);
  const hours = await db.query<any>(
    "SELECT dayOfWeek, openTime, closeTime, isClosed FROM ClinicHours WHERE tenantId = ? ORDER BY dayOfWeek",
    [who.tenantId],
  ).catch(() => []);
  return {
    canEdit: who.role === "admin",
    clinic: {
      name: String(profile?.clinicName || ""),
      owner: String(profile?.clinicianName || ""),
      phone: String(profile?.phone || ""),
      email: String(profile?.email || ""),
      address: String(profile?.address || ""),
      whatsapp: String(profile?.whatsappNo || ""),
      services: String(profile?.services || ""),
    },
    hours: hours.map((row) => ({
      day: num(row.dayOfWeek),
      open: String(row.openTime || "09:00"),
      close: String(row.closeTime || "17:00"),
      closed: row.isClosed === 1 || row.isClosed === true,
    })),
  };
}

async function saveClinicProfile(db: ClinicDb, who: Who, request: Request): Promise<Response> {
  if (who.role !== "admin") return json(403, { ok: false, message: "Clinic settings stay with the clinic admin." });
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const name = clip(body.name, 255);
  if (!name) return json(400, { ok: false, message: "Type the clinic name" });
  const owner = clip(body.owner, 255);
  const phone = clip(body.phone, 50);
  const email = clip(body.email, 255);
  const address = clip(body.address, 500);
  const whatsapp = clip(body.whatsapp, 50);
  const services = clip(body.services, 2000);
  const updated = (await db.execute(
    `UPDATE ClinicProfile SET clinicName = ?, clinicianName = ?, phone = ?, email = ?, address = ?, whatsappNo = ?, services = ? WHERE tenantId = ?`,
    [name, owner, phone, email, address, whatsapp, services, who.tenantId],
  )) as { affectedRows?: number };
  if (!updated?.affectedRows) {
    const { randomUUID } = await import("crypto");
    await db.execute(
      `INSERT INTO ClinicProfile (id, tenantId, clinicName, clinicianName, phone, practiceSize, email, address, whatsappNo, services)
       VALUES (?, ?, ?, ?, ?, 'Team', ?, ?, ?, ?)`,
      [randomUUID(), who.tenantId, name, owner || name, phone || "-", email, address, whatsapp, services],
    );
  }
  if (Array.isArray(body.hours)) {
    const { randomUUID } = await import("crypto");
    for (const row of body.hours) {
      if (!row || typeof row !== "object") continue;
      const day = num((row as { day?: unknown }).day);
      if (day < 0 || day > 6) continue;
      const open = clip((row as { open?: unknown }).open, 8) || "09:00";
      const close = clip((row as { close?: unknown }).close, 8) || "17:00";
      const closed = (row as { closed?: unknown }).closed === true ? 1 : 0;
      await db.execute(
        `INSERT INTO ClinicHours (id, tenantId, dayOfWeek, openTime, closeTime, isClosed)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE openTime = ?, closeTime = ?, isClosed = ?`,
        [randomUUID(), who.tenantId, day, open, close, closed, open, close, closed],
      );
    }
  }
  return json(200, { ok: true });
}

async function addPatient(db: ClinicDb, who: Who, request: Request): Promise<Response> {
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const name = clip(body.name, 255);
  if (!name) return json(400, { ok: false, message: "Type the patient name" });
  const age = body.age == null || body.age === "" ? null : num(body.age);
  if (age != null && (age < 0 || age > 150)) return json(400, { ok: false, message: "Enter a valid age" });
  const plan = await planName(db, who.tenantId);
  if (plan === "Solo" || plan === "Basic" || !plan) {
    const count = await db.queryOne<any>("SELECT COUNT(*) AS total FROM Patient WHERE tenantId = ?", [who.tenantId]);
    if (num(count?.total) >= 500) {
      return json(400, { ok: false, message: "The Basic plan allows 500 patients. Upgrade on bookmytime.tech to add more." });
    }
  }
  const maxRow = await db.queryOne<any>(
    `SELECT MAX(CAST(SUBSTRING(patientNo, 3) AS UNSIGNED)) AS maxNo FROM Patient WHERE tenantId = ? AND patientNo LIKE 'P-%'`,
    [who.tenantId],
  );
  const patientNo = `P-${String(num(maxRow?.maxNo) + 1).padStart(3, "0")}`;
  const { randomUUID } = await import("crypto");
  await db.execute(
    `INSERT INTO Patient (id, tenantId, patientNo, name, age, gender, phone, email, address, chiefComplaint, notes, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [
      randomUUID(),
      who.tenantId,
      patientNo,
      name,
      age,
      clip(body.gender, 20) || null,
      clip(body.phone, 50) || null,
      clip(body.email, 255) || null,
      clip(body.address, 500) || null,
      clip(body.complaint, 1000) || null,
      clip(body.notes, 1000) || null,
    ],
  );
  return json(200, { ok: true, patientNo });
}

async function saveDoctor(db: ClinicDb, who: Who, request: Request): Promise<Response> {
  if (who.role !== "admin") return json(403, { ok: false, message: "The doctor directory stays with the clinic admin." });
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const name = clip(body.name, 255);
  const email = clip(body.email, 255);
  const phone = clip(body.phone, 50);
  const qualifications = clip(body.qualifications, 255);
  if (!name || !email || !phone || !qualifications) {
    return json(400, { ok: false, message: "Name, email, phone and qualifications are required" });
  }
  const id = typeof body.id === "string" ? body.id : "";
  if (!id) {
    const plan = normalizePlan(await planName(db, who.tenantId));
    if (plan === "Basic") {
      const count = await db.queryOne<any>("SELECT COUNT(*) AS total FROM Doctor WHERE tenantId = ?", [who.tenantId]);
      if (num(count?.total) >= 1) {
        return json(400, { ok: false, message: "The Basic plan allows 1 doctor. Upgrade on bookmytime.tech to add more." });
      }
    }
  }
  let departmentId = "";
  const department = await db.queryOne<any>("SELECT id FROM Department WHERE tenantId = ? ORDER BY createdAt LIMIT 1", [who.tenantId]).catch(() => null);
  if (department?.id) departmentId = String(department.id);
  else {
    const { randomUUID } = await import("crypto");
    departmentId = randomUUID();
    await db.execute("INSERT INTO Department (id, tenantId, name, createdAt) VALUES (?, ?, 'General', NOW())", [departmentId, who.tenantId]);
  }
  const { randomUUID } = await import("crypto");
  if (id) {
    const result = (await db.execute(
      `UPDATE Doctor SET name = ?, email = ?, phone = ?, qualifications = ?, designation = ? WHERE tenantId = ? AND id = ?`,
      [name, email, phone, qualifications, clip(body.designation, 255) || null, who.tenantId, id],
    )) as { affectedRows?: number };
    if (!result?.affectedRows) return json(404, { ok: false, message: "Doctor not found" });
    return json(200, { ok: true });
  }
  const doctorId = randomUUID();
  await db.execute(
    `INSERT INTO Doctor (id, tenantId, name, email, phone, qualifications, departmentId, designation, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [doctorId, who.tenantId, name, email, phone, qualifications, departmentId, clip(body.designation, 255) || null],
  );
  for (let day = 1; day <= 6; day += 1) {
    await db.execute(
      `INSERT INTO DoctorSchedule (id, doctorId, dayOfWeek, startTime, endTime, slotDuration, createdAt)
       VALUES (?, ?, ?, '09:00', '17:00', 30, NOW())`,
      [randomUUID(), doctorId, day],
    ).catch(() => undefined);
  }
  return json(200, { ok: true });
}

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
