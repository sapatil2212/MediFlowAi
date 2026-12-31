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

const LOGIN_PATH = "/api/staff/login";
const SESSION_PATH = "/api/staff/session";
const LOGOUT_PATH = "/api/staff/logout";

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
      `SELECT id, name, email, phone, password, clinicName, profession, subscriptionPlan,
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
      const issued = await issueToken(db, "Session", "userId", owner.id);
      clearAttempts(clientKey(request));
      return json(200, {
        ok: true,
        token: issued.token,
        expiresAt: issued.expiresAt,
        user: userFromOwner(owner),
      });
    }

    const staff = await db.queryOne<any>(
      `SELECT su.id, su.name, su.email, su.phone, su.role, su.password, su.isActive,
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
      const role = mobileStaffRole(staff.role);
      const issued = await issueToken(db, "SubUserSession", "subUserId", staff.id);
      clearAttempts(clientKey(request));
      return json(200, {
        ok: true,
        token: issued.token,
        expiresAt: issued.expiresAt,
        user: {
          id: staff.id,
          name: staff.name || "",
          email: staff.email || "",
          phone: staff.phone || null,
          role,
          clinicName: staff.clinicName || "",
          profession: staff.profession || null,
          plan: staff.subscriptionPlan || null,
        } satisfies MobileUser,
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
      const issued = await issueToken(db, "LocationSession", "locationId", location.id);
      clearAttempts(clientKey(request));
      return json(200, {
        ok: true,
        token: issued.token,
        expiresAt: issued.expiresAt,
        user: {
          id: location.id,
          name: location.name || "",
          email: location.email || "",
          phone: location.phone || null,
          role: "location",
          clinicName: location.clinicName || location.name || "",
          profession: location.profession || null,
          plan: location.subscriptionPlan || null,
        } satisfies MobileUser,
      });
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
    `SELECT u.id, u.name, u.email, u.phone, u.clinicName, u.profession, u.subscriptionPlan,
            u.subscriptionStatus, u.subscriptionExpiresAt, s.expiresAt
     FROM Session s
     JOIN User u ON s.userId = u.id
     WHERE s.token = ? AND s.expiresAt > ?
     LIMIT 1`,
    [token, new Date()],
  );
  if (owner) {
    if (owner.subscriptionStatus === "Cancelled" || isExpired(owner.subscriptionExpiresAt)) {
      await db.execute("DELETE FROM Session WHERE token = ?", [token]);
      return json(401, { ok: false, message: "Sign in again." });
    }
    return json(200, {
      ok: true,
      expiresAt: toIso(owner.expiresAt),
      user: userFromOwner(owner),
    });
  }

  const staff = await db.queryOne<any>(
    `SELECT su.id, su.name, su.email, su.phone, su.role, su.isActive,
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
    if (!staff.isActive || staff.subscriptionStatus === "Cancelled" || isExpired(staff.subscriptionExpiresAt)) {
      await db.execute("DELETE FROM SubUserSession WHERE token = ?", [token]);
      return json(401, { ok: false, message: "Sign in again." });
    }
    return json(200, {
      ok: true,
      expiresAt: toIso(staff.expiresAt),
      user: {
        id: staff.id,
        name: staff.name || "",
        email: staff.email || "",
        phone: staff.phone || null,
        role: mobileStaffRole(staff.role),
        clinicName: staff.clinicName || "",
        profession: staff.profession || null,
        plan: staff.subscriptionPlan || null,
      } satisfies MobileUser,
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
    if (!location.isActive || location.subscriptionStatus === "Cancelled" || isExpired(location.subscriptionExpiresAt)) {
      await db.execute("DELETE FROM LocationSession WHERE token = ?", [token]);
      return json(401, { ok: false, message: "Sign in again." });
    }
    return json(200, {
      ok: true,
      expiresAt: toIso(location.expiresAt),
      user: {
        id: location.id,
        name: location.name || "",
        email: location.email || "",
        phone: location.phone || null,
        role: "location",
        clinicName: location.clinicName || location.name || "",
        profession: location.profession || null,
        plan: location.subscriptionPlan || null,
      } satisfies MobileUser,
    });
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

/** Keeps restaurant floor roles (resto_waiter, ...) so the app can open the waiter screens. */
export function mobileStaffRole(role: unknown): string {
  const value = String(role ?? "");
  if (value === "doctor" || value.startsWith("resto_")) return value;
  return "reception";
}

function userFromOwner(row: any): MobileUser {
  return {
    id: row.id,
    name: row.name || "",
    email: row.email || "",
    phone: row.phone || null,
    role: "admin",
    clinicName: row.clinicName || "",
    profession: row.profession || null,
    plan: row.subscriptionPlan || null,
  };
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
