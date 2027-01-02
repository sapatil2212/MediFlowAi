import { describe, expect, it } from "vitest";
import { createFloorHandler, type FloorDb } from "./staff-mobile-restaurant";

const TOKEN = "a".repeat(64);

function get(path: string, token: string | null = TOKEN) {
  return new Request(`https://bookmytime.tech${path}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

function post(path: string, body: unknown) {
  return new Request(`https://bookmytime.tech${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function setup(opts: { role?: string; profession?: string; requests?: any[]; affected?: number } = {}) {
  const updates: { sql: string; params: any[] }[] = [];
  const db: FloorDb = {
    async queryOne(sql: string, _params?: any[]): Promise<any> {
      if (sql.includes("FROM SubUserSession")) {
        return {
          id: "w1",
          name: "Ravi",
          role: opts.role ?? "resto_waiter",
          tenantId: "resto-1",
          isActive: 1,
          profession: opts.profession ?? "Restaurant and dining",
          subscriptionStatus: "Active",
          subscriptionExpiresAt: null,
        };
      }
      if (sql.includes("currency")) return { currency: "INR" };
      if (sql.includes("clinicName")) return { clinicName: "Spice Route" };
      return null;
    },
    async query(sql) {
      if (sql.includes("FROM RestaurantStaffRequest")) return opts.requests ?? [];
      if (sql.includes("FROM RestaurantTable") && sql.includes("qrToken")) {
        return [
          { id: "t1", name: "T1", area: "Main", qrToken: "tok1" },
          { id: "t2", name: "T2", area: "Main", qrToken: null },
        ];
      }
      if (sql.includes("FROM RestaurantTable")) {
        return [
          { id: "t1", name: "T1", area: "Main", seatCapacity: 4, state: "active", floorStatus: "occupied", activeOrders: 1, openMinor: 25000 },
        ];
      }
      if (/FROM RestaurantOrder\s/.test(sql)) {
        return [{ id: "o1", orderNo: 12, tableName: "T1", service: "dine_in", status: "accepted", createdAt: new Date("2026-01-01T10:00:00Z") }];
      }
      if (sql.includes("FROM RestaurantOrderLine")) {
        return [{ orderId: "o1", name: "Paneer Tikka", quantity: 2, note: "less spicy", dietType: "veg" }];
      }
      return [];
    },
    async execute(sql, params = []) {
      updates.push({ sql, params });
      return { affectedRows: opts.affected ?? 1 };
    },
  };
  const handle = createFloorHandler({
    db,
    waitDesk: async () => ({
      ok: true,
      name: "Spice Route",
      tickets: [{ id: "k1", tokenNo: 3, name: "Anita", phone: "9", status: "waiting", partySize: 2 }],
    }),
    origin: () => "https://bookmytime.tech",
    now: () => new Date("2026-01-01T10:12:00Z"),
  });
  return { handle, updates };
}

describe("waiter app floor API", () => {
  it("rejects requests without a token and non-restaurant logins", async () => {
    const { handle } = setup();
    expect((await handle(get("/api/staff/restaurant/tables", null))).status).toBe(401);
    const clinic = setup({ profession: "Healthcare and medical" });
    expect((await clinic.handle(get("/api/staff/restaurant/tables"))).status).toBe(403);
    const reception = setup({ role: "reception" });
    expect((await reception.handle(get("/api/staff/restaurant/tables"))).status).toBe(403);
  });

  it("returns tables, kitchen tickets with age, waiting line and QR links", async () => {
    const { handle } = setup();
    const tables = await (await handle(get("/api/staff/restaurant/tables"))).json();
    expect(tables.tables[0]).toMatchObject({ name: "T1", status: "occupied", openMinor: 25000 });

    const kitchen = await (await handle(get("/api/staff/restaurant/kitchen"))).json();
    expect(kitchen.tickets[0]).toMatchObject({ orderNo: 12, lane: "new", ageMinutes: 12 });
    expect(kitchen.tickets[0].items[0].name).toBe("Paneer Tikka");

    const waiting = await (await handle(get("/api/staff/restaurant/waiting"))).json();
    expect(waiting.tickets[0]).toMatchObject({ tokenNo: 3, name: "Anita" });

    const qr = await (await handle(get("/api/staff/restaurant/qr"))).json();
    expect(qr.codes).toEqual([{ id: "t1", name: "T1", area: "Main", url: "https://bookmytime.tech/dine/tok1" }]);
  });

  it("alerts a waiter only for open waiter calls assigned to them or to nobody", async () => {
    const now = new Date();
    const { handle } = setup({
      requests: [
        { id: "r1", tableName: "T4", requestType: "waiter", note: "", status: "open", createdAt: now, assigneeId: "w1" },
        { id: "r2", tableName: "T5", requestType: "waiter", note: "", status: "open", createdAt: now, assigneeId: "" },
        { id: "r3", tableName: "T6", requestType: "waiter", note: "", status: "open", createdAt: now, assigneeId: "w9" },
        { id: "r4", tableName: "T7", requestType: "waiter", note: "", status: "acknowledged", createdAt: now, assigneeId: "w1" },
        { id: "r5", tableName: "T8", requestType: "bill", note: "", status: "open", createdAt: now, assigneeId: "" },
      ],
    });
    const body = await (await handle(get("/api/staff/restaurant/calls"))).json();
    const alerting = body.requests.filter((request: any) => request.alert).map((request: any) => request.id);
    expect(alerting).toEqual(["r1", "r2"]);
  });

  it("accepting a call updates the request, and a late accept is not an error", async () => {
    const first = setup();
    const ok = await first.handle(post("/api/staff/restaurant/calls", { id: "r1", status: "acknowledged" }));
    expect(ok.status).toBe(200);
    expect(first.updates[0].params).toEqual(["acknowledged", "resto-1", "r1", "acknowledged"]);

    const late = setup({ affected: 0 });
    const res = await late.handle(post("/api/staff/restaurant/calls", { id: "r1", status: "acknowledged" }));
    expect((await res.json()).already).toBe(true);

    const bad = await first.handle(post("/api/staff/restaurant/calls", { id: "r1", status: "deleted" }));
    expect(bad.status).toBe(400);
  });
});
