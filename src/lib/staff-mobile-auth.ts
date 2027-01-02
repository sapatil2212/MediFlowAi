import bcrypt from "bcryptjs";
import crypto from "crypto";

/**
 * Stable JSON sign-in for the staff Android app.
 *
 * The website login is a TanStack server function whose URL changes every
 * build, so the app cannot call it. This route uses the same User, SubUser
 * and Location rows, and stores the session in the same session tables.
 */

const MOBILE_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 4_000;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const RESTAURANT_PROFESSION = "Restaurant and dining";
const HEALTHCARE_PROFESSION = "Healthcare and medical";
const FLOOR_ROLES = new Set(["resto_waiter", "resto_manager", "resto_floor"]);
const CLINIC_ROLES = new Set(["doctor", "reception"]);
const APP_ONLY =
  "This app is for restaurant and clinic teams. This login belongs to another business.";

const LOGIN_PATH = "/api/staff/login";
const SESSION_PATH = "/api/staff/session";
const LOGOUT_PATH = "/api/staff/logout";
const PROFILE_PATH = "/api/staff/profile";
const PHOTO_PATH = "/api/staff/profile/photo";
const PASSWORD_PATH = "/api/staff/profile/password";
const MAX_PHOTO_DATA_URI_LENGTH = Math.ceil((5 * 1024 * 1024 * 4) / 3) + 64;

export type StaffDb = {
  queryOne: <T = any>(sql: string, params?: any[]) => Promise<T | null>;
  execute: (sql: string, params?: any[]) => Promise<unknown>;
};

type MobileRole = string;

type MobileUser = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: MobileRole;
  clinicName: string;
  profession: string | null;
  plan: string | null;
  photo: string | null;
  doctorId: string | null;
};

export function createStaffMobileHandler(db: StaffDb) {
  return async function handleStaffMobileRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === LOGIN_PATH) {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return login(db, request);
    }
    if (url.pathname === SESSION_PATH) {
      if (request.method !== "GET") return methodNotAllowed("GET");
      return currentSession(db, request);
    }
    if (url.pathname === LOGOUT_PATH) {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return logout(db, request);
    }
    if (url.pathname === PROFILE_PATH) {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return updateName(db, request);
    }
    if (url.pathname === PHOTO_PATH) {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return updatePhoto(db, request);
    }
    if (url.pathname === PASSWORD_PATH) {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return updatePassword(db, request);
    }
    return json(404, { ok: false, message: "Not found" });
  };
}

export async function handleStaffMobileRequest(request: Request): Promise<Response> {
  const { queryOne, execute } = await import("./db");
  return createStaffMobileHandler({ queryOne, execute })(request);
}

async function login(db: StaffDb, request: Request): Promise<Response> {
  const limited = takeAttempt(clientKey(request));
  if (limited) {
    return json(429, {
      ok: false,
      message: "Too many sign-in attempts. Wait a few minutes and try again.",
    });
  }

  let body: { username?: unknown; password?: unknown };
  try {
    body = await readJson(request);
  } catch (error) {
    return json(400, { ok: false, message: error instanceof Error ? error.message : "Invalid request" });
  }

  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!username || !password) {
    return json(400, { ok: false, message: "Enter the email or phone and the password." });
  }

  try {
    const owner = await db.queryOne<any>(
      `SELECT id, tenantId, name, email, phone, password, clinicName, profession, profilePhoto, subscriptionPlan,
              subscriptionStatus, subscriptionExpiresAt
       FROM User WHERE email = ? OR phone = ? LIMIT 1`,
      [username, username],
    );
    if (owner) {
      if (!(await passwordMatches(password, owner.password))) {
        return json(401, { ok: false, message: "Incorrect password" });
      }
      const blocked = ownerBlock(owner);
      if (blocked) return blocked;
      const role = mobileStaffRole("admin", owner.profession);
      if (!role) return json(403, { ok: false, message: APP_ONLY });
      const issued = await issueToken(db, "Session", "userId", owner.id);
      clearAttempts(clientKey(request));
      return json(200, {
        ok: true,
        token: issued.token,
        expiresAt: issued.expiresAt,
        user: asMobileUser({ ...owner, doctorId: null }, role),
      });
    }

    const staff = await db.queryOne<any>(
      `SELECT su.id, su.tenantId, su.name, su.email, su.phone, su.role, su.doctorId, su.password, su.isActive, su.profilePhoto,
              u.clinicName, u.profession, u.subscriptionPlan, u.subscriptionStatus, u.subscriptionExpiresAt
       FROM SubUser su
       JOIN User u ON su.tenantId COLLATE utf8mb4_unicode_ci = u.tenantId COLLATE utf8mb4_unicode_ci
       WHERE su.email COLLATE utf8mb4_unicode_ci = ? OR su.phone COLLATE utf8mb4_unicode_ci = ?
       LIMIT 1`,
      [username, username],
    );
    if (staff) {
      if (!staff.isActive) {
        return json(403, {
          ok: false,
          message: "Your staff account has been deactivated. Please contact your clinic administrator.",
        });
      }
      if (!(await passwordMatches(password, staff.password))) {
        return json(401, { ok: false, message: "Incorrect password" });
      }
      const blocked = workspaceBlock(staff, "staff");
      if (blocked) return blocked;
      const role = mobileStaffRole(staff.role, staff.profession);
      if (!role) return json(403, { ok: false, message: APP_ONLY });
      const issued = await issueToken(db, "SubUserSession", "subUserId", staff.id);
      clearAttempts(clientKey(request));
      return json(200, {
        ok: true,
        token: issued.token,
        expiresAt: issued.expiresAt,
        user: asMobileUser(staff, role),
      });
    }

    const location = await db.queryOne<any>(
      `SELECT l.id, l.name, l.email, l.phone, l.password, l.isActive,
              u.clinicName, u.profession, u.subscriptionPlan, u.subscriptionStatus, u.subscriptionExpiresAt
       FROM Location l
       JOIN User u ON l.tenantId COLLATE utf8mb4_unicode_ci = u.tenantId COLLATE utf8mb4_unicode_ci
       WHERE l.email COLLATE utf8mb4_unicode_ci = ? OR l.phone COLLATE utf8mb4_unicode_ci = ?
       LIMIT 1`,
      [username, username],
    );
    if (location) {
      if (!location.isActive) {
        return json(403, {
          ok: false,
          message: "This location account has been deactivated. Please contact your workspace administrator.",
        });
      }
      if (!(await passwordMatches(password, location.password))) {
        return json(401, { ok: false, message: "Incorrect password" });
      }
      const blocked = workspaceBlock(location, "location");
      if (blocked) return blocked;
      return json(403, { ok: false, message: APP_ONLY });
    }

    return json(401, { ok: false, message: "No account found with this email or phone number" });
  } catch (error) {
    console.error("[StaffMobile] sign-in failed:", error instanceof Error ? error.message : error);
    return json(500, { ok: false, message: "Sign-in could not be completed. Try again." });
  }
}

async function currentSession(db: StaffDb, request: Request): Promise<Response> {
  const token = bearer(request);
  if (!token) return json(401, { ok: false, message: "Sign in again." });

  const owner = await db.queryOne<any>(
    `SELECT u.id, u.tenantId, u.name, u.email, u.phone, u.clinicName, u.profession, u.profilePhoto, u.subscriptionPlan,
            u.subscriptionStatus, u.subscriptionExpiresAt, s.expiresAt
     FROM Session s
     JOIN User u ON s.userId = u.id
     WHERE s.token = ? AND s.expiresAt > ?
     LIMIT 1`,
    [token, new Date()],
  );
  if (owner) {
    const role = mobileStaffRole("admin", owner.profession);
    if (
      !role ||
      owner.subscriptionStatus === "Cancelled" ||
      owner.subscriptionStatus === "PaymentPending" ||
      isExpired(owner.subscriptionExpiresAt)
    ) {
      await db.execute("DELETE FROM Session WHERE token = ?", [token]);
      return json(401, { ok: false, message: "Sign in again." });
    }
    return json(200, {
      ok: true,
      expiresAt: toIso(owner.expiresAt),
      user: asMobileUser(owner, role),
    });
  }

  const staff = await db.queryOne<any>(
    `SELECT su.id, su.tenantId, su.name, su.email, su.phone, su.role, su.doctorId, su.isActive, su.profilePhoto,
            u.clinicName, u.profession, u.subscriptionPlan, u.subscriptionStatus, u.subscriptionExpiresAt,
            ss.expiresAt
     FROM SubUserSession ss
     JOIN SubUser su ON ss.subUserId = su.id
     JOIN User u ON su.tenantId COLLATE utf8mb4_unicode_ci = u.tenantId COLLATE utf8mb4_unicode_ci
     WHERE ss.token = ? AND ss.expiresAt > ?
     LIMIT 1`,
    [token, new Date()],
  );
  if (staff) {
    const role = mobileStaffRole(staff.role, staff.profession);
    if (!staff.isActive || !role || staff.subscriptionStatus === "Cancelled" || isExpired(staff.subscriptionExpiresAt)) {
      await db.execute("DELETE FROM SubUserSession WHERE token = ?", [token]);
      return json(401, { ok: false, message: "Sign in again." });
    }
    return json(200, {
      ok: true,
      expiresAt: toIso(staff.expiresAt),
      user: asMobileUser(staff, role),
    });
  }

  const location = await db.queryOne<any>(
    `SELECT l.id, l.name, l.email, l.phone, l.isActive,
            u.clinicName, u.profession, u.subscriptionPlan, u.subscriptionStatus, u.subscriptionExpiresAt,
            ls.expiresAt
     FROM LocationSession ls
     JOIN Location l ON ls.locationId = l.id
     JOIN User u ON l.tenantId COLLATE utf8mb4_unicode_ci = u.tenantId COLLATE utf8mb4_unicode_ci
     WHERE ls.token = ? AND ls.expiresAt > ?
     LIMIT 1`,
    [token, new Date()],
  );
  if (location) {
    await db.execute("DELETE FROM LocationSession WHERE token = ?", [token]);
    return json(401, { ok: false, message: "Sign in again." });
  }

  return json(401, { ok: false, message: "Sign in again." });
}

async function logout(db: StaffDb, request: Request): Promise<Response> {
  const token = bearer(request);
  if (token) {
    await db.execute("DELETE FROM Session WHERE token = ?", [token]);
    await db.execute("DELETE FROM SubUserSession WHERE token = ?", [token]);
    await db.execute("DELETE FROM LocationSession WHERE token = ?", [token]);
  }
  return json(200, { ok: true });
}

/** Restaurant floor roles the staff app accepts. */
export function mobileStaffRole(role: unknown, profession?: unknown): string {
  const value = String(role ?? "");
  const business = String(profession ?? "").trim();
  if (business === RESTAURANT_PROFESSION && FLOOR_ROLES.has(value)) return value;
  if (business === HEALTHCARE_PROFESSION && CLINIC_ROLES.has(value)) return value;
  if (value === "admin" && (business === RESTAURANT_PROFESSION || business === HEALTHCARE_PROFESSION)) {
    return business === RESTAURANT_PROFESSION ? "resto_admin" : "admin";
  }
  return "";
}

function ownerBlock(row: any): Response | null {
  if (row.subscriptionStatus === "Cancelled") {
    return json(403, {
      ok: false,
      message:
        "Your clinic account is deactivated. Please contact BookMyTime support at bookmytime1355@gmail.com.",
    });
  }
  if (isExpired(row.subscriptionExpiresAt)) {
    return json(403, {
      ok: false,
      message:
        "Your subscription or trial period has ended. Please contact support at bookmytime1355@gmail.com to renew.",
    });
  }
  return null;
}

function workspaceBlock(row: any, kind: "staff" | "location"): Response | null {
  if (row.subscriptionStatus === "Cancelled") {
    return json(403, {
      ok: false,
      message:
        kind === "staff"
          ? "Your clinic account is deactivated. Please contact your clinic admin."
          : "Your workspace account is deactivated. Please contact your workspace admin.",
    });
  }
  if (row.subscriptionStatus === "PaymentPending") {
    return json(403, {
      ok: false,
      message:
        "Your workspace isn't active yet. Please ask the account owner to complete the plan payment.",
    });
  }
  if (isExpired(row.subscriptionExpiresAt)) {
    return json(403, {
      ok: false,
      message:
        kind === "staff"
          ? "Your clinic subscription has expired. Please contact your clinic admin."
          : "Your workspace subscription has expired. Please contact your workspace admin.",
    });
  }
  return null;
}

async function issueToken(
  db: StaffDb,
  table: "Session" | "SubUserSession" | "LocationSession",
  ownerColumn: "userId" | "subUserId" | "locationId",
  ownerId: string,
): Promise<{ token: string; expiresAt: string }> {
  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + MOBILE_SESSION_MS);
  if (table === "Session") {
    await db.execute(
      "INSERT INTO Session (id, userId, token, expiresAt, createdAt) VALUES (?, ?, ?, ?, NOW())",
      [crypto.randomUUID(), ownerId, token, expires],
    );
  } else {
    await db.execute(
      `INSERT INTO ${table} (id, ${ownerColumn}, token, expiresAt) VALUES (?, ?, ?, ?)`,
      [crypto.randomUUID(), ownerId, token, expires],
    );
  }
  return { token, expiresAt: expires.toISOString() };
}

async function passwordMatches(password: string, hash: unknown): Promise<boolean> {
  if (typeof hash !== "string" || !hash) return false;
  try {
    return await bcrypt.compare(password, hash);
  } catch {
    return false;
  }
}

function isExpired(value: unknown): boolean {
  if (!value) return false;
  const expiry = value instanceof Date ? value : new Date(String(value));
  return !Number.isNaN(expiry.getTime()) && expiry < new Date();
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function bearer(request: Request): string | null {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+([a-f0-9]{64})$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1].toLowerCase();
  return TOKEN_PATTERN.test(token) ? token : null;
}

async function loadFloorStaff(db: StaffDb, request: Request): Promise<any | Response> {
  const token = bearer(request);
  if (!token) return json(401, { ok: false, message: "Sign in again." });
  const staff = await db.queryOne<any>(
    `SELECT su.id, su.tenantId, su.name, su.email, su.phone, su.role, su.doctorId, su.password, su.isActive, su.profilePhoto,
            u.clinicName, u.profession, u.subscriptionPlan, u.subscriptionStatus, u.subscriptionExpiresAt
     FROM SubUserSession ss
     JOIN SubUser su ON ss.subUserId = su.id
     JOIN User u ON su.tenantId COLLATE utf8mb4_unicode_ci = u.tenantId COLLATE utf8mb4_unicode_ci
     WHERE ss.token = ? AND ss.expiresAt > ?
     LIMIT 1`,
    [token, new Date()],
  );
  const owner = staff
    ? null
    : await db.queryOne<any>(
        `SELECT u.id, u.tenantId, u.name, u.email, u.phone, u.password, u.profilePhoto, u.clinicName, u.profession,
                u.subscriptionPlan, u.subscriptionStatus, u.subscriptionExpiresAt
         FROM Session s
         JOIN User u ON s.userId = u.id
         WHERE s.token = ? AND s.expiresAt > ?
         LIMIT 1`,
        [token, new Date()],
      );
  const account = staff ?? (owner ? { ...owner, role: "admin", accountTable: "User", isActive: 1 } : null);
  if (!account || !account.isActive || !mobileStaffRole(account.role, account.profession)) {
    return json(401, { ok: false, message: "Sign in again." });
  }
  if (account.subscriptionStatus === "Cancelled" || account.subscriptionStatus === "PaymentPending") {
    return json(403, { ok: false, message: "This workspace is not active." });
  }
  if (isExpired(account.subscriptionExpiresAt)) {
    return json(403, { ok: false, message: "The clinic subscription has expired." });
  }
  account.appRole = mobileStaffRole(account.role, account.profession);
  return account;
}

function asMobileUser(staff: any, role = String(staff.role || "")): MobileUser {
  return {
    id: String(staff.id),
    name: staff.name || "",
    email: staff.email || "",
    phone: staff.phone || null,
    role,
    clinicName: staff.clinicName || "",
    profession: staff.profession || null,
    plan: staff.subscriptionPlan || null,
    photo: staff.profilePhoto ? String(staff.profilePhoto) : null,
    doctorId: staff.doctorId ? String(staff.doctorId) : null,
  };
}

async function readObject(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > maxBytes) throw new Error("Request is too large.");
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid request");
  return parsed as Record<string, unknown>;
}

async function updateName(db: StaffDb, request: Request): Promise<Response> {
  const staff = await loadFloorStaff(db, request);
  if (staff instanceof Response) return staff;
  let body: Record<string, unknown>;
  try {
    body = await readObject(request, MAX_BODY_BYTES);
  } catch {
    return json(400, { ok: false, message: "Invalid request" });
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 2 || name.length > 80) {
    return json(400, { ok: false, message: "Enter a name between 2 and 80 characters." });
  }
  const saved = await writeAccount(db, staff, "name = ?", name);
  if (saved) return saved;
  staff.name = name;
  return json(200, { ok: true, user: asMobileUser(staff, staff.appRole) });
}

async function updatePhoto(db: StaffDb, request: Request): Promise<Response> {
  const staff = await loadFloorStaff(db, request);
  if (staff instanceof Response) return staff;
  let body: Record<string, unknown>;
  try {
    body = await readObject(request, MAX_PHOTO_DATA_URI_LENGTH + 2000);
  } catch (error) {
    const message = error instanceof Error && error.message === "Request is too large."
      ? "File too large. Max 5MB."
      : "Invalid request";
    return json(400, { ok: false, message });
  }
  if (body.remove === true) {
    const saved = await writeAccount(db, staff, "profilePhoto = ?", null);
    if (saved) return saved;
    staff.profilePhoto = null;
    return json(200, { ok: true, user: asMobileUser(staff, staff.appRole) });
  }
  const dataUri = typeof body.base64 === "string" ? body.base64 : "";
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(dataUri)) {
    return json(400, { ok: false, message: "Please upload a JPEG, PNG or WebP image." });
  }
  if (dataUri.length > MAX_PHOTO_DATA_URI_LENGTH) {
    return json(400, { ok: false, message: "File too large. Max 5MB." });
  }
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) {
    return json(500, { ok: false, message: "Photo upload is not set up on the server yet." });
  }
  const cloudinary = await import("cloudinary");
  const cloud = cloudinary.v2;
  cloud.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret });
  const uploaded = await cloud.uploader.upload(dataUri, {
    folder: "bookmytime/profiles",
    public_id: `profile_${staff.id}`,
    overwrite: true,
    transformation: [{ width: 400, height: 400, crop: "fill", gravity: "face" }],
  });
  const url = String(uploaded.secure_url || "");
  if (!url || url.length > 500) {
    return json(500, { ok: false, message: "The photo could not be saved." });
  }
  const saved = await writeAccount(db, staff, "profilePhoto = ?", url);
  if (saved) return saved;
  staff.profilePhoto = url;
  return json(200, { ok: true, user: asMobileUser(staff, staff.appRole) });
}

async function updatePassword(db: StaffDb, request: Request): Promise<Response> {
  const staff = await loadFloorStaff(db, request);
  if (staff instanceof Response) return staff;
  let body: Record<string, unknown>;
  try {
    body = await readObject(request, MAX_BODY_BYTES);
  } catch {
    return json(400, { ok: false, message: "Invalid request" });
  }
  const current = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const next = typeof body.newPassword === "string" ? body.newPassword : "";
  const confirmation = typeof body.confirmation === "string" ? body.confirmation : "";
  if (!current || !next) return json(400, { ok: false, message: "Enter the current password and a new one." });
  if (next.length < 8) return json(400, { ok: false, message: "Password must be at least 8 characters." });
  if (next !== confirmation) return json(400, { ok: false, message: "Passwords do not match." });
  if (!(await passwordMatches(current, staff.password))) {
    return json(400, { ok: false, message: "The current password is incorrect." });
  }
  const hash = await bcrypt.hash(next, 10);
  const saved = await writeAccount(db, staff, "password = ?", hash);
  if (saved) return saved;
  return json(200, { ok: true });
}

function accountSql(staff: { accountTable?: string }, assignment: string): string {
  const where =
    staff.accountTable === "User"
      ? "WHERE id COLLATE utf8mb4_unicode_ci = ?"
      : "WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ?";
  const table = staff.accountTable === "User" ? "User" : "SubUser";
  return `UPDATE ${table} SET ${assignment} ${where}`;
}

async function writeAccount(
  db: StaffDb,
  staff: { id: string; tenantId?: string; accountTable?: string },
  assignment: string,
  value: string | null,
): Promise<Response | null> {
  try {
    const result = (await db.execute(
      accountSql(staff, assignment),
      staff.accountTable === "User" ? [value, staff.id] : [value, staff.id, staff.tenantId],
    )) as { affectedRows?: number };
    if (!result?.affectedRows) {
      return json(400, { ok: false, message: "That account could not be updated." });
    }
    return null;
  } catch (error) {
    console.error("[StaffMobile] profile save failed:", error instanceof Error ? error.message : error);
    return json(500, { ok: false, message: "Could not save that change. Try again." });
  }
}

async function readJson(request: Request): Promise<{ username?: unknown; password?: unknown }> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new Error("Request is too large.");
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Enter the email or phone and the password.");
    }
    return parsed;
  } catch (error) {
    if (error instanceof Error && error.message === "Enter the email or phone and the password.") throw error;
    throw new Error("Enter the email or phone and the password.");
  }
}

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function methodNotAllowed(allow: string): Response {
  return new Response(JSON.stringify({ ok: false, message: "Method not allowed" }), {
    status: 405,
    headers: { "content-type": "application/json; charset=utf-8", allow },
  });
}

const attempts = new Map<string, number[]>();
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const ATTEMPT_LIMIT = 20;

function takeAttempt(key: string): boolean {
  const now = Date.now();
  const recent = (attempts.get(key) || []).filter((at) => now - at < ATTEMPT_WINDOW_MS);
  if (recent.length >= ATTEMPT_LIMIT) {
    attempts.set(key, recent);
    return true;
  }
  recent.push(now);
  attempts.set(key, recent);
  return false;
}

function clearAttempts(key: string) {
  attempts.delete(key);
}

function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  const ip = forwarded.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
  return ip.slice(0, 80);
}
