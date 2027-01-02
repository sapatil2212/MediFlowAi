import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import { createStaffMobileHandler, type StaffDb } from "./staff-mobile-auth";

const password = "correct-password";

function request(path: string, init: { method?: string; body?: unknown; token?: string; ip?: string } = {}) {
  const headers = new Headers();
  if (init.body !== undefined) headers.set("content-type", "application/json");
  if (init.token) headers.set("authorization", `Bearer ${init.token}`);
  if (init.ip) headers.set("x-forwarded-for", init.ip);
  return new Request(`https://bookmytime.tech${path}`, {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

function createDb(seed: { owner?: any; staff?: any; location?: any }) {
  const sessions: { kind: "owner" | "staff" | "location"; token: string; expiresAt: Date }[] = [];
  const db: StaffDb = {
    async queryOne(sql, params = []) {
      const token = params[0];
      if (sql.includes("FROM SubUserSession")) {
        const row = sessions.find((item) => item.kind === "staff" && item.token === token);
        if (!row || row.expiresAt <= new Date()) return null;
        return { ...seed.staff, expiresAt: row.expiresAt };
      }
      if (sql.includes("FROM LocationSession")) {
        const row = sessions.find((item) => item.kind === "location" && item.token === token);
        if (!row || row.expiresAt <= new Date()) return null;
        return { ...seed.location, expiresAt: row.expiresAt };
      }
      if (sql.includes("FROM Session")) {
        const row = sessions.find((item) => item.kind === "owner" && item.token === token);
        if (!row || row.expiresAt <= new Date()) return null;
        return { ...seed.owner, expiresAt: row.expiresAt };
      }
      if (sql.includes("FROM SubUser")) return seed.staff ?? null;
      if (sql.includes("FROM Location")) return seed.location ?? null;
      if (sql.includes("FROM User")) return seed.owner ?? null;
      return null;
    },
    async execute(sql, params = []) {
      if (sql.startsWith("INSERT INTO Session")) {
        sessions.push({ kind: "owner", token: params[2], expiresAt: params[3] });
      } else if (sql.startsWith("INSERT INTO SubUserSession")) {
        sessions.push({ kind: "staff", token: params[2], expiresAt: params[3] });
      } else if (sql.startsWith("INSERT INTO LocationSession")) {
        sessions.push({ kind: "location", token: params[2], expiresAt: params[3] });
      } else if (sql.startsWith("DELETE FROM SubUserSession")) {
        const index = sessions.findIndex((item) => item.kind === "staff" && item.token === params[0]);
        if (index >= 0) sessions.splice(index, 1);
      } else if (sql.startsWith("DELETE FROM LocationSession")) {
        const index = sessions.findIndex((item) => item.kind === "location" && item.token === params[0]);
        if (index >= 0) sessions.splice(index, 1);
      } else if (sql.startsWith("DELETE FROM Session")) {
        const index = sessions.findIndex((item) => item.kind === "owner" && item.token === params[0]);
        if (index >= 0) sessions.splice(index, 1);
      }
    },
  };
  return { db, sessions };
}

describe("staff mobile sign-in", () => {
  it("signs a reception account in against the staff row and returns a session token", async () => {
    const hash = await bcrypt.hash(password, 4);
    const { db, sessions } = createDb({
      staff: {
        id: "staff-1",
        name: "Priya Desk",
        email: "priya@clinic.test",
        phone: "9000000000",
        role: "resto_waiter",
        password: hash,
        isActive: 1,
        clinicName: "Spice Route",
        profession: "Restaurant and dining",
        subscriptionPlan: "Premium",
        subscriptionStatus: "Active",
        subscriptionExpiresAt: null,
      },
    });
    const handle = createStaffMobileHandler(db);
    const response = await handle(
      request("/api/staff/login", {
        ip: "203.0.113.10",
        body: { username: "priya@clinic.test", password },
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.user).toMatchObject({ role: "resto_waiter", clinicName: "Spice Route", name: "Priya Desk" });
    expect(body.token).toMatch(/^[a-f0-9]{64}$/);
    expect(sessions).toHaveLength(1);

    const session = await handle(request("/api/staff/session", { token: body.token, ip: "203.0.113.10" }));
    expect(session.status).toBe(200);
    const current = await session.json();
    expect(current.user.email).toBe("priya@clinic.test");

    const gone = await handle(
      request("/api/staff/logout", { method: "POST", token: body.token, ip: "203.0.113.11" }),
    );
    expect(gone.status).toBe(200);
    expect(sessions).toHaveLength(0);
  });

  it("signs in a clinic owner and a doctor", async () => {
    const hash = await bcrypt.hash(password, 4);
    const ownerDb = createDb({
      owner: {
        id: "owner-1",
        tenantId: "clinic-1",
        name: "Swapnil",
        email: "owner@clinic.test",
        phone: "9111111111",
        password: hash,
        clinicName: "City Clinic",
        profession: "Healthcare and medical",
        subscriptionPlan: "Premium",
        subscriptionStatus: "Active",
        subscriptionExpiresAt: null,
      },
    });
    const owner = await createStaffMobileHandler(ownerDb.db)(
      request("/api/staff/login", { ip: "203.0.113.20", body: { username: "owner@clinic.test", password } }),
    );
    expect(owner.status).toBe(200);
    expect((await owner.json()).user.role).toBe("admin");
    expect(ownerDb.sessions).toHaveLength(1);

    const { db, sessions } = createDb({
      staff: {
        id: "doc-1",
        name: "Dr A",
        email: "doc@clinic.test",
        role: "doctor",
        doctorId: "d1",
        password: hash,
        isActive: 1,
        clinicName: "City Clinic",
        profession: "Healthcare and medical",
        subscriptionStatus: "Active",
      },
    });
    const doctor = await createStaffMobileHandler(db)(
      request("/api/staff/login", { ip: "203.0.113.21", body: { username: "doc@clinic.test", password } }),
    );
    expect(doctor.status).toBe(200);
    expect((await doctor.json()).user).toMatchObject({ role: "doctor", doctorId: "d1" });
    expect(sessions).toHaveLength(1);
  });

  it("returns the same rejection the website shows for a wrong password or a closed account", async () => {
    const hash = await bcrypt.hash(password, 4);
    const missing = createStaffMobileHandler(createDb({}).db);
    const wrong = await missing(
      request("/api/staff/login", {
        ip: "203.0.113.30",
        body: { username: "nobody@clinic.test", password: "nope" },
      }),
    );
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).message).toMatch(/No account found/);

    const { db } = createDb({
      staff: {
        id: "staff-2",
        name: "Closed",
        email: "closed@clinic.test",
        role: "doctor",
        password: hash,
        isActive: 0,
        clinicName: "City Clinic",
        subscriptionStatus: "Active",
      },
    });
    const inactive = await createStaffMobileHandler(db)(
      request("/api/staff/login", {
        ip: "203.0.113.31",
        body: { username: "closed@clinic.test", password },
      }),
    );
    expect(inactive.status).toBe(403);
    expect((await inactive.json()).message).toMatch(/deactivated/);
  });
});
