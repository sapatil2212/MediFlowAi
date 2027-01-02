/**
 * Clinic screens for the staff app: today's appointments for the owner,
 * a doctor, or reception. Doctors only see and update their own patients.
 */

const PREFIX = "/api/staff/clinic/";
const HEALTHCARE = "Healthcare and medical";
const CLINIC_ROLES = new Set(["admin", "doctor", "reception"]);
const STATUSES = new Set(["Pending", "Confirmed", "Completed", "Cancelled"]);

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
      if (request.method === "POST" && route === "appointments") return await setStatus(db, who, request);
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
     LEFT JOIN Doctor d ON d.id = a.doctorId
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

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
