/**
 * Waiter app API: read-only restaurant floor screens plus the customer
 * "call waiter" alert. Auth is the same bearer token /api/staff/login issues.
 *
 * Routes (all under /api/staff/restaurant):
 *   GET  /home      counts for the home screen
 *   GET  /tables    tables with live status
 *   GET  /kitchen   active kitchen tickets by lane
 *   GET  /waiting   today's waiting line
 *   GET  /menu      categories and dishes
 *   GET  /qr        table QR links
 *   GET  /calls     open customer calls (the app polls this for the alert)
 *   POST /calls     { id, status: "acknowledged" | "resolved" }
 *   POST /tables    { action: "status"|"enabled"|"delete"|"add", ... }
 *   POST /kitchen   { id, status, reason? }
 *   POST /waiting   { action: "next"|"update"|"delete"|"resend", ... }
 */

const PREFIX = "/api/staff/restaurant/";
const PROFESSION_RESTAURANT = "Restaurant and dining";
const FLOOR_ROLES = new Set(["resto_waiter", "resto_manager", "resto_floor"]);
const ACTIVE_STATUSES = ["placed", "accepted", "preparing", "ready", "served"] as const;
const KITCHEN_STATUSES = ["placed", "accepted", "preparing", "ready"] as const;

export type FloorDb = {
  query: <T = any>(sql: string, params?: any[]) => Promise<T[]>;
  queryOne: <T = any>(sql: string, params?: any[]) => Promise<T | null>;
  execute: (sql: string, params?: any[]) => Promise<{ affectedRows?: number } | unknown>;
};

export type FloorDeps = {
  db: FloorDb;
  waitDesk: (actorId: string, tenantId: string) => Promise<any>;
  origin: () => string;
  now?: () => Date;
};

type Floor = { id: string; name: string; role: string; tenantId: string };

export function createFloorHandler(deps: FloorDeps) {
  return async function handleFloorRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX)) return json(404, { ok: false, message: "Not found" });
    const route = url.pathname.slice(PREFIX.length).replace(/\/+$/, "");

    const who = await resolveFloor(deps.db, request);
    if (who instanceof Response) return who;

    try {
      if (request.method === "GET") {
        switch (route) {
          case "home":
            return json(200, { ok: true, ...(await home(deps, who)) });
          case "tables":
            return json(200, { ok: true, ...(await tables(deps.db, who)) });
          case "kitchen":
            return json(200, { ok: true, ...(await kitchen(deps, who)) });
          case "waiting":
            return json(200, { ok: true, ...(await waiting(deps, who)) });
          case "menu":
            return json(200, { ok: true, ...(await menu(deps.db, who)) });
          case "qr":
            return json(200, { ok: true, ...(await qr(deps, who)) });
          case "calls":
            return json(200, { ok: true, ...(await calls(deps, who)) });
          case "bills":
            return await listBills(deps.db, who);
          case "sales":
            return await salesToday(deps.db, who);
          case "setup":
            return await restaurantSetup(deps.db, who);
          case "admin":
            return await adminSection(deps, who, url.searchParams.get("section") || "overview");
        }
      }
      if (request.method === "POST" && route === "calls") {
        return await setCallStatus(deps.db, who, request);
      }
      if (request.method === "POST" && route === "tables") {
        return await changeTable(who, request);
      }
      if (request.method === "POST" && route === "kitchen") {
        return await changeKitchen(who, request);
      }
      if (request.method === "POST" && route === "waiting") {
        return await changeWaiting(deps, who, request);
      }
      if (request.method === "POST" && route === "menu") {
        return await changeMenu(who, request);
      }
      if (request.method === "POST" && route === "bills") {
        return await changeBills(who, request);
      }
      if (request.method === "POST" && route === "setup") {
        return await changeSetup(who, request);
      }
      if (request.method === "POST" && route === "admin") {
        return await changeAdmin(deps.db, who, request);
      }
    } catch (error) {
      console.error("[StaffMobile] floor request failed:", route, error instanceof Error ? error.message : error);
      return json(500, { ok: false, message: "Could not load this screen. Try again." });
    }
    return json(404, { ok: false, message: "Not found" });
  };
}

export async function handleFloorRequest(request: Request): Promise<Response> {
  const db = await import("./db");
  const { getWaitDesk } = await import("./restaurant-wait.impl");
  return createFloorHandler({
    db: { query: db.query, queryOne: db.queryOne, execute: db.execute },
    waitDesk: getWaitDesk,
    origin: publicOrigin,
  })(request);
}

function publicOrigin(): string {
  const configured = String(process.env.APP_ORIGIN || process.env.PUBLIC_ORIGIN || "")
    .trim()
    .replace(/\/+$/, "");
  return configured || "https://bookmytime.tech";
}

async function resolveFloor(db: FloorDb, request: Request): Promise<Floor | Response> {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+([a-f0-9]{64})$/i.exec(header.trim());
  if (!match) return json(401, { ok: false, message: "Sign in again." });

  const row = await db.queryOne<any>(
    `SELECT su.id, su.name, su.role, su.tenantId, su.isActive,
            u.profession, u.subscriptionStatus, u.subscriptionExpiresAt
     FROM SubUserSession ss
     JOIN SubUser su ON ss.subUserId = su.id
     JOIN User u ON su.tenantId COLLATE utf8mb4_unicode_ci = u.tenantId COLLATE utf8mb4_unicode_ci
     WHERE ss.token = ? AND ss.expiresAt > ?
     LIMIT 1`,
    [match[1].toLowerCase(), new Date()],
  );
  if (!row) {
    const owner = await resolveOwner(db, match[1].toLowerCase());
    if (owner) return owner;
    return json(401, { ok: false, message: "Sign in again." });
  }
  if (!row.isActive) return json(401, { ok: false, message: "Sign in again." });
  if (row.subscriptionStatus === "Cancelled" || row.subscriptionStatus === "PaymentPending") {
    return json(403, { ok: false, message: "This workspace is not active." });
  }
  if (row.subscriptionExpiresAt && new Date(row.subscriptionExpiresAt) < new Date()) {
    return json(403, { ok: false, message: "The clinic subscription has expired." });
  }
  if (String(row.profession || "").trim() !== PROFESSION_RESTAURANT) {
    return json(403, { ok: false, message: "This area is for restaurants." });
  }
  if (!FLOOR_ROLES.has(String(row.role))) {
    return json(403, { ok: false, message: "This login does not have the restaurant floor." });
  }
  return {
    id: String(row.id),
    name: String(row.name || ""),
    role: String(row.role),
    tenantId: String(row.tenantId),
  };
}

async function resolveOwner(db: FloorDb, token: string): Promise<Floor | null> {
  const row = await db.queryOne<any>(
    `SELECT u.id, u.name, u.tenantId, u.profession, u.subscriptionStatus, u.subscriptionExpiresAt
     FROM Session s
     JOIN User u ON s.userId = u.id
     WHERE s.token = ? AND s.expiresAt > ?
     LIMIT 1`,
    [token, new Date()],
  );
  if (!row || String(row.profession || "").trim() !== PROFESSION_RESTAURANT) return null;
  if (row.subscriptionStatus === "Cancelled" || row.subscriptionStatus === "PaymentPending") return null;
  if (row.subscriptionExpiresAt && new Date(row.subscriptionExpiresAt) < new Date()) return null;
  return {
    id: String(row.id),
    name: String(row.name || ""),
    role: "resto_admin",
    tenantId: String(row.tenantId || row.id),
  };
}

function num(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function iso(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

async function currencyFor(db: FloorDb, tenantId: string): Promise<string> {
  try {
    const row = await db.queryOne<any>(
      "SELECT currency FROM RestaurantOpsSettings WHERE tenantId = ? LIMIT 1",
      [tenantId],
    );
    return String(row?.currency || "INR").slice(0, 8) || "INR";
  } catch {
    return "INR";
  }
}

async function venueName(db: FloorDb, tenantId: string): Promise<string> {
  const row = await db.queryOne<any>(
    `SELECT clinicName FROM User WHERE tenantId COLLATE utf8mb4_unicode_ci = ? ORDER BY createdAt ASC LIMIT 1`,
    [tenantId],
  );
  return String(row?.clinicName || "Restaurant").trim() || "Restaurant";
}

async function tables(db: FloorDb, who: Floor) {
  const marks = ACTIVE_STATUSES.map(() => "?").join(", ");
  const rows = await db.query<any>(
    `SELECT t.id, t.name, t.area, t.seatCapacity, t.state, t.floorStatus,
            (SELECT COUNT(*) FROM RestaurantOrder o
              WHERE o.tenantId COLLATE utf8mb4_unicode_ci = t.tenantId COLLATE utf8mb4_unicode_ci
                AND o.tableId = t.id AND o.status IN (${marks})) AS activeOrders,
            (SELECT COALESCE(SUM(GREATEST(o.totalMinor - o.paidMinor, 0)), 0) FROM RestaurantOrder o
              WHERE o.tenantId COLLATE utf8mb4_unicode_ci = t.tenantId COLLATE utf8mb4_unicode_ci
                AND o.tableId = t.id AND o.status IN (${marks})) AS openMinor
     FROM RestaurantTable t
     WHERE t.tenantId = ?
     ORDER BY t.displayOrder, t.name`,
    [...ACTIVE_STATUSES, ...ACTIVE_STATUSES, who.tenantId],
  );
  return {
    currency: await currencyFor(db, who.tenantId),
    tables: rows.map((row) => ({
      id: String(row.id),
      name: String(row.name || ""),
      area: String(row.area || ""),
      seats: num(row.seatCapacity),
      enabled: String(row.state || "active") === "active",
      status: String(row.floorStatus || "available"),
      activeOrders: num(row.activeOrders),
      openMinor: num(row.openMinor),
    })),
  };
}

async function kitchen(deps: FloorDeps, who: Floor) {
  const { db } = deps;
  const marks = KITCHEN_STATUSES.map(() => "?").join(", ");
  const orders = await db.query<any>(
    `SELECT id, orderNo, tableName, service, status, kitchenNote, delayMinutes, createdAt, acceptedAt
     FROM RestaurantOrder
     WHERE tenantId = ? AND status IN (${marks})
     ORDER BY createdAt ASC LIMIT 120`,
    [who.tenantId, ...KITCHEN_STATUSES],
  );
  const ids = orders.map((row) => String(row.id));
  const lines = ids.length
    ? await db.query<any>(
        `SELECT orderId, name, quantity, note, dietType FROM RestaurantOrderLine
         WHERE orderId IN (${ids.map(() => "?").join(", ")}) ORDER BY batch, name`,
        ids,
      )
    : [];
  const byOrder = new Map<string, any[]>();
  for (const line of lines) {
    const list = byOrder.get(String(line.orderId)) ?? [];
    list.push({
      name: String(line.name || ""),
      quantity: num(line.quantity),
      note: String(line.note || ""),
      diet: String(line.dietType || "veg"),
    });
    byOrder.set(String(line.orderId), list);
  }
  const now = (deps.now ?? (() => new Date()))().getTime();
  const tickets = orders.map((row) => {
    const status = String(row.status);
    const created = row.createdAt instanceof Date ? row.createdAt : new Date(String(row.createdAt));
    return {
      id: String(row.id),
      orderNo: num(row.orderNo),
      table: tableLabel(row.tableName, String(row.service || "")),
      status,
      lane: status === "preparing" ? "preparing" : status === "ready" ? "ready" : "new",
      note: String(row.kitchenNote || ""),
      delayMinutes: row.delayMinutes == null ? null : num(row.delayMinutes),
      createdAt: iso(row.createdAt),
      ageMinutes: Number.isFinite(created.getTime())
        ? Math.max(0, Math.floor((now - created.getTime()) / 60000))
        : 0,
      items: byOrder.get(String(row.id)) ?? [],
    };
  });
  return { tickets };
}

function tableLabel(name: unknown, service: string): string {
  const value = String(name ?? "").trim();
  if (value) return value;
  return service === "takeaway" ? "Takeaway" : "Counter";
}

async function waiting(deps: FloorDeps, who: Floor) {
  const desk = await deps.waitDesk(who.id, who.tenantId);
  if (!desk || desk.ok === false) {
    return { name: "", tickets: [] as unknown[] };
  }
  return {
    name: String(desk.name || ""),
    joinUrl: String(desk.joinUrl || ""),
    tables: (desk.tables ?? []).map((table: any) => ({
      id: String(table.id),
      name: String(table.name || ""),
      seats: num(table.seats),
      status: String(table.status || "available"),
    })),
    tickets: (desk.tickets ?? []).map((ticket: any) => ({
      id: String(ticket.id),
      tokenNo: num(ticket.tokenNo),
      name: String(ticket.name || ""),
      phone: String(ticket.phone || ""),
      status: String(ticket.status || "waiting"),
      partySize: num(ticket.partySize),
      tableName: String(ticket.tableName || ""),
      tableId: String(ticket.assignedTableId || ""),
      whatsapp: String(
        ticket.status === "waiting" || !ticket.waCalled ? ticket.waJoined || "" : ticket.waCalled || "",
      ),
      createdAt: ticket.createdAt ?? null,
      calledAt: ticket.calledAt ?? null,
    })),
  };
}

async function menu(db: FloorDb, who: Floor) {
  const categories = await db.query<any>(
    `SELECT id, name, description, displayOrder, showOnQr FROM RestaurantMenuCategory
     WHERE tenantId = ? ORDER BY displayOrder, name`,
    [who.tenantId],
  );
  const dishes = await db.query<any>(
    `SELECT id, name, description, priceMinor, state, dietType, prepMinutes, photoUrl, chefsPick,
            categoryId, displayOrder
     FROM RestaurantMenuItem WHERE tenantId = ? ORDER BY displayOrder, name`,
    [who.tenantId],
  );
  return {
    currency: await currencyFor(db, who.tenantId),
    categories: categories.map((row) => ({
      id: String(row.id),
      name: String(row.name || ""),
      description: String(row.description || ""),
      sort: num(row.displayOrder) || 1,
      showOnQr: row.showOnQr !== 0 && row.showOnQr !== false,
    })),
    dishes: dishes.map((row) => ({
      id: String(row.id),
      name: String(row.name || ""),
      description: String(row.description || ""),
      priceMinor: num(row.priceMinor),
      diet: String(row.dietType || "veg"),
      prepMinutes: row.prepMinutes == null ? null : num(row.prepMinutes),
      photoUrl: row.photoUrl ? String(row.photoUrl) : null,
      available: String(row.state || "available") === "available",
      chefsPick: num(row.chefsPick) === 1,
      categoryId: row.categoryId ? String(row.categoryId) : null,
      sort: num(row.displayOrder) || 1,
    })),
    canEdit: who.role === "resto_admin" || who.role === "resto_manager",
  };
}

async function changeMenu(who: Floor, request: Request): Promise<Response> {
  if (who.role !== "resto_admin" && who.role !== "resto_manager") {
    return json(403, { ok: false, message: "Only the restaurant admin or manager can change the menu." });
  }
  let body: Record<string, unknown>;
  try {
    body = await readBody(request, 2_000_000);
  } catch {
    return json(400, { ok: false, message: "Invalid request" });
  }
  const {
    saveMenuDishForTenant,
    saveMenuCategoryForTenant,
    deleteMenuDishForTenant,
    deleteMenuCategoryForTenant,
    setDishAvailabilityForTenant,
  } = await import("./restaurant-ops.server");
  const action = String(body.action || "");
  const id = typeof body.id === "string" ? body.id : "";
  const result = action === "save-dish"
    ? await saveMenuDishForTenant(who.tenantId, null, body)
    : action === "save-category"
      ? await saveMenuCategoryForTenant(who.tenantId, null, body)
      : action === "delete-dish"
        ? await deleteMenuDishForTenant(who.tenantId, id)
        : action === "delete-category"
          ? await deleteMenuCategoryForTenant(who.tenantId, id)
          : action === "available"
            ? await setDishAvailabilityForTenant(who.tenantId, id, body.available !== false)
            : { ok: false as const, error: "Unknown menu action" };
  return result.ok ? json(200, { ok: true }) : json(400, { ok: false, message: result.error });
}

async function qr(deps: FloorDeps, who: Floor) {
  const { db } = deps;
  const rows = await db.query<any>(
    `SELECT id, name, area, qrToken FROM RestaurantTable
     WHERE tenantId = ? AND state = 'active' ORDER BY displayOrder, name`,
    [who.tenantId],
  );
  const origin = deps.origin();
  const settings = await db.queryOne<any>(
    "SELECT wifiEnabled, wifiSsid, wifiSecurity, wifiPassword FROM RestaurantOpsSettings WHERE tenantId = ? LIMIT 1",
    [who.tenantId],
  );
  const wifi =
    settings && num(settings.wifiEnabled) === 1 && settings.wifiSsid
      ? {
          ssid: String(settings.wifiSsid),
          open: settings.wifiSecurity === "open",
          password: settings.wifiSecurity === "open" ? "" : String(settings.wifiPassword || ""),
        }
      : null;
  return {
    restaurantName: await venueName(db, who.tenantId),
    wifi,
    codes: rows
      .filter((row) => row.qrToken)
      .map((row) => ({
        id: String(row.id),
        name: String(row.name || ""),
        area: String(row.area || ""),
        url: `${origin}/dine/${String(row.qrToken)}`,
      })),
  };
}

async function home(deps: FloorDeps, who: Floor) {
  const { db } = deps;
  const [tableData, kitchenData, callData, name] = await Promise.all([
    tables(db, who),
    kitchen(deps, who),
    calls(deps, who),
    venueName(db, who.tenantId),
  ]);
  const active = tableData.tables.filter((table) => table.enabled);
  return {
    restaurantName: name,
    role: who.role,
    openCalls: callData.requests.filter((request) => request.status === "open").length,
    myAlerts: callData.requests.filter((request) => request.alert).length,
    tables: {
      total: active.length,
      occupied: active.filter((table) => table.status === "occupied").length,
      available: active.filter((table) => table.status === "available").length,
    },
    kitchen: {
      new: kitchenData.tickets.filter((ticket) => ticket.lane === "new").length,
      preparing: kitchenData.tickets.filter((ticket) => ticket.lane === "preparing").length,
      ready: kitchenData.tickets.filter((ticket) => ticket.lane === "ready").length,
    },
  };
}

async function calls(deps: FloorDeps, who: Floor) {
  const { db } = deps;
  const withAssignee = `SELECT r.id, r.tableName, r.requestType, r.note, r.status, r.createdAt,
            r.assigneeId, s.name AS assigneeName
     FROM RestaurantStaffRequest r
     LEFT JOIN SubUser s ON s.id = r.assigneeId
       AND s.tenantId COLLATE utf8mb4_unicode_ci = r.tenantId COLLATE utf8mb4_unicode_ci
     WHERE r.tenantId = ? AND r.status IN ('open','acknowledged')
     ORDER BY r.createdAt ASC LIMIT 100`;
  const withoutAssignee = `SELECT r.id, r.tableName, r.requestType, r.note, r.status, r.createdAt
     FROM RestaurantStaffRequest r
     WHERE r.tenantId = ? AND r.status IN ('open','acknowledged')
     ORDER BY r.createdAt ASC LIMIT 100`;
  const rows = await db.query<any>(withAssignee, [who.tenantId]).catch(async (error) => {
    if (!/unknown column/i.test(error instanceof Error ? error.message : String(error))) throw error;
    return db.query<any>(withoutAssignee, [who.tenantId]);
  });
  return {
    requests: rows.map((row) => {
      const assigneeId = row.assigneeId ? String(row.assigneeId) : "";
      const type = String(row.requestType || "");
      const open = String(row.status) === "open";
      // A waiter hears calls assigned to them or to nobody. Managers and floor
      // staff hear every waiter call.
      const forMe = who.role === "resto_waiter" ? !assigneeId || assigneeId === who.id : true;
      return {
        id: String(row.id),
        table: String(row.tableName || "Table"),
        type,
        note: String(row.note || ""),
        status: String(row.status),
        createdAt: iso(row.createdAt),
        assigneeId,
        assigneeName: row.assigneeName ? String(row.assigneeName) : "",
        alert: type === "waiter" && open && forMe,
      };
    }),
  };
}

async function setCallStatus(db: FloorDb, who: Floor, request: Request): Promise<Response> {
  let body: { id?: unknown; status?: unknown };
  try {
    body = await request.json();
  } catch {
    return json(400, { ok: false, message: "Invalid request" });
  }
  const id = typeof body.id === "string" ? body.id : "";
  const status = body.status;
  if (!id || (status !== "acknowledged" && status !== "resolved")) {
    return json(400, { ok: false, message: "Invalid request" });
  }
  const column = status === "acknowledged" ? "acknowledgedAt" : "resolvedAt";
  const result = (await db.execute(
    `UPDATE RestaurantStaffRequest SET status = ?, ${column} = NOW()
     WHERE tenantId = ? AND id = ? AND status <> 'resolved'
       AND (status = 'open' OR ? = 'resolved')`,
    [status, who.tenantId, id, status],
  )) as { affectedRows?: number };
  if (!result || !result.affectedRows) {
    // Someone else already answered it. The alert should stop, not error.
    return json(200, { ok: true, already: true });
  }
  return json(200, { ok: true });
}

async function readBody(request: Request, max = 20_000): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > 20_000) throw new Error("Request is too large.");
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid request");
  }
  return parsed as Record<string, unknown>;
}

async function listBills(db: FloorDb, who: Floor): Promise<Response> {
  if (!canBill(who.role)) return json(403, { ok: false, message: "Bills are for the manager or the restaurant admin." });
  const rows = await db.query<any>(
    `SELECT t.id, t.name, t.area,
            COUNT(o.id) AS orders,
            COALESCE(SUM(o.totalMinor), 0) AS totalMinor,
            COALESCE(SUM(o.paidMinor), 0) AS paidMinor,
            SUBSTRING_INDEX(GROUP_CONCAT(NULLIF(o.guestName, '') ORDER BY o.createdAt DESC), ',', 1) AS guestName
     FROM RestaurantTable t
     JOIN RestaurantOrder o
       ON o.tableId = t.id
      AND o.tenantId COLLATE utf8mb4_unicode_ci = t.tenantId COLLATE utf8mb4_unicode_ci
     WHERE t.tenantId = ?
       AND o.billedAt IS NULL
       AND o.status IN ('placed','accepted','preparing','ready','served')
     GROUP BY t.id, t.name, t.area
     ORDER BY t.name`,
    [who.tenantId],
  );
  return json(200, {
    ok: true,
    currency: await currencyFor(db, who.tenantId),
    methods: await paymentMethods(db, who.tenantId),
    bills: rows.map((row) => ({
      tableId: String(row.id),
      table: String(row.name || "Table"),
      area: String(row.area || ""),
      guest: String(row.guestName || ""),
      orders: num(row.orders),
      totalMinor: num(row.totalMinor),
      dueMinor: Math.max(0, num(row.totalMinor) - num(row.paidMinor)),
    })),
    openOrders: await openOrders(db, who.tenantId),
    payments: await recentPayments(db, who.tenantId),
  });
}

async function paymentMethods(db: FloorDb, tenantId: string): Promise<string[]> {
  const row = await db.queryOne<any>("SELECT paymentMethods FROM RestaurantOpsSettings WHERE tenantId = ? LIMIT 1", [tenantId]).catch(() => null);
  const raw = String(row?.paymentMethods || "cash,upi,card,online,other");
  const allowed = ["cash", "upi", "card", "online", "other"];
  const methods = raw.split(",").map((item) => item.trim().toLowerCase()).filter((item) => allowed.includes(item));
  return methods.length ? methods : ["cash"];
}

async function openOrders(db: FloorDb, tenantId: string) {
  const rows = await db.query<any>(
    `SELECT o.id, o.orderNo, o.tableId, o.tableName, o.guestName, o.guestPhone, o.status, o.paymentStatus,
            o.totalMinor, o.paidMinor, o.paymentClaimRef, o.paymentClaimedAt, t.area
     FROM RestaurantOrder o
     LEFT JOIN RestaurantTable t
       ON t.id = o.tableId
      AND t.tenantId COLLATE utf8mb4_unicode_ci = o.tenantId COLLATE utf8mb4_unicode_ci
     WHERE o.tenantId = ? AND o.status <> 'cancelled' AND o.paymentStatus IN ('unpaid', 'partial')
     ORDER BY o.createdAt DESC LIMIT 80`,
    [tenantId],
  );
  const ids = rows.map((row) => String(row.id));
  const lines = ids.length
    ? await db.query<any>(
        `SELECT orderId, name, quantity, lineTotalMinor FROM RestaurantOrderLine
          WHERE orderId IN (${ids.map(() => "?").join(",")})`,
        ids,
      )
    : [];
  return rows.map((row) => ({
    id: String(row.id),
    orderNo: num(row.orderNo),
    tableId: String(row.tableId || ""),
    table: String(row.tableName || "Counter"),
    area: String(row.area || ""),
    guest: String(row.guestName || ""),
    phone: String(row.guestPhone || ""),
    status: String(row.status || ""),
    paymentStatus: String(row.paymentStatus || ""),
    totalMinor: num(row.totalMinor),
    paidMinor: num(row.paidMinor),
    dueMinor: Math.max(0, num(row.totalMinor) - num(row.paidMinor)),
    claimRef: String(row.paymentClaimRef || ""),
    claimed: Boolean(row.paymentClaimedAt),
    lines: lines
      .filter((line) => String(line.orderId) === String(row.id))
      .map((line) => ({
        name: String(line.name || "Item"),
        quantity: num(line.quantity),
        lineTotalMinor: num(line.lineTotalMinor),
      })),
  }));
}

async function recentPayments(db: FloorDb, tenantId: string) {
  const rows = await db.query<any>(
    `SELECT p.id, p.method, p.amountMinor, p.reference, p.refunded, p.createdAt,
            o.id AS orderId, o.orderNo, o.tableName, o.guestName, o.guestPhone, o.totalMinor, o.paidMinor
     FROM RestaurantOrderPayment p
     JOIN RestaurantOrder o
       ON o.id = p.orderId
      AND o.tenantId COLLATE utf8mb4_unicode_ci = p.tenantId COLLATE utf8mb4_unicode_ci
     WHERE p.tenantId = ? AND p.createdAt >= CURDATE()
     ORDER BY p.createdAt DESC LIMIT 40`,
    [tenantId],
  );
  return rows.map((row) => ({
    id: String(row.id),
    orderId: String(row.orderId),
    orderNo: num(row.orderNo),
    table: String(row.tableName || "Counter"),
    guest: String(row.guestName || ""),
    phone: String(row.guestPhone || ""),
    method: String(row.method || ""),
    amountMinor: num(row.amountMinor),
    reference: String(row.reference || ""),
    refunded: num(row.refunded) === 1,
    orderTotalMinor: num(row.totalMinor),
    orderPaidMinor: num(row.paidMinor),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt || ""),
  }));
}

async function salesToday(db: FloorDb, who: Floor): Promise<Response> {
  if (who.role !== "resto_admin") {
    return json(403, { ok: false, message: "Sales stay with the restaurant admin." });
  }
  const row = await db.queryOne<any>(
    `SELECT COALESCE(SUM(amountMinor), 0) AS collected, COUNT(*) AS payments
     FROM RestaurantOrderPayment
     WHERE tenantId = ? AND refunded = 0 AND createdAt >= CURDATE()`,
    [who.tenantId],
  );
  return json(200, {
    ok: true,
    currency: await currencyFor(db, who.tenantId),
    collectedMinor: num(row?.collected),
    payments: num(row?.payments),
  });
}

async function changeBills(who: Floor, request: Request): Promise<Response> {
  if (!canBill(who.role)) return json(403, { ok: false, message: "Bills are for the manager or the restaurant admin." });
  let body: Record<string, unknown>;
  try {
    body = await readBody(request);
  } catch {
    return json(400, { ok: false, message: "Invalid request" });
  }
  const { createQuickBillForTenant, generateOpenTableBill, recordOrderPaymentForTenant } = await import(
    "./restaurant-ops.server"
  );
  if (body.action === "quick") {
    const result = await createQuickBillForTenant(who.tenantId, {
      name: typeof body.name === "string" ? body.name : "",
      phone: typeof body.phone === "string" ? body.phone : "",
      amount: Number(body.amount),
    });
    return result.ok ? json(200, { ...result }) : json(400, { ok: false, message: result.error });
  }
  if (body.action === "collect") {
    const result = await recordOrderPaymentForTenant(who.tenantId, {
      id: typeof body.id === "string" ? body.id : "",
      method: typeof body.method === "string" ? body.method : "cash",
      amount: body.amount,
      reference: typeof body.reference === "string" ? body.reference : "",
    });
    return result.ok ? json(200, { ok: true }) : json(400, { ok: false, message: result.error });
  }
  const tableId = typeof body.tableId === "string" ? body.tableId : "";
  if (!tableId) return json(400, { ok: false, message: "Choose a table" });
  const result = await generateOpenTableBill(who.tenantId, tableId);
  return result.ok ? json(200, { ...result }) : json(400, { ok: false, message: result.error });
}

function canBill(role: string): boolean {
  return role === "resto_manager" || role === "resto_admin" || role === "resto_floor";
}

function canAdmin(role: string): boolean {
  return role === "resto_manager" || role === "resto_admin";
}

function flag(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}

async function restaurantSetup(db: FloorDb, who: Floor): Promise<Response> {
  if (!canAdmin(who.role)) return json(403, { ok: false, message: "Settings stay with the restaurant admin or manager." });
  const ops = await db.queryOne<any>("SELECT * FROM RestaurantOpsSettings WHERE tenantId = ? LIMIT 1", [who.tenantId]).catch(() => null);
  const bill = await db.queryOne<any>(
    "SELECT businessName, address, contact, taxId, terms, taxes FROM RestaurantBillProfile WHERE tenantId = ? LIMIT 1",
    [who.tenantId],
  ).catch(() => null);
  const profile = await db.queryOne<any>(
    "SELECT clinicName, clinicianName, phone, email, address, whatsappNo, services FROM ClinicProfile WHERE tenantId = ? LIMIT 1",
    [who.tenantId],
  ).catch(() => null);
  const people = await db.query<any>(
    `SELECT id, name, email, role, isActive FROM SubUser
     WHERE tenantId = ? AND role IN ('resto_manager','resto_waiter','resto_floor') ORDER BY name`,
    [who.tenantId],
  );
  const tables = await db.query<any>(
    `SELECT id, name, area, assignedStaffId FROM RestaurantTable
     WHERE tenantId = ? AND state = 'active' ORDER BY displayOrder, name`,
    [who.tenantId],
  );
  let taxes: { name: string; percent: string }[] = [];
  try {
    const parsed = typeof bill?.taxes === "string" ? JSON.parse(bill.taxes) : bill?.taxes;
    if (Array.isArray(parsed)) {
      taxes = parsed.map((line) => ({
        name: String(line?.name || ""),
        percent: String(Number(line?.hundredths || 0) / 100),
      }));
    }
  } catch {
    taxes = [];
  }
  return json(200, {
    ok: true,
    ops: {
      orderingEnabled: ops ? flag(ops.orderingEnabled) : true,
      autoAccept: flag(ops?.autoAccept),
      requirePhone: flag(ops?.requirePhone),
      welcomeMessage: String(ops?.welcomeMessage || ""),
      currency: String(ops?.currency || "INR"),
      taxPercent: ops ? num(ops.taxHundredths) / 100 : 0,
      servicePercent: ops ? num(ops.serviceHundredths) / 100 : 0,
      methods: String(ops?.paymentMethods || "cash,upi,card").split(",").map((item) => item.trim()).filter(Boolean),
      upiId: String(ops?.upiId || ""),
      upiName: String(ops?.upiName || ""),
      wifiEnabled: flag(ops?.wifiEnabled),
      wifiSsid: String(ops?.wifiSsid || ""),
      wifiSecurity: ops?.wifiSecurity === "open" ? "open" : "wpa",
      wifiPassword: String(ops?.wifiPassword || ""),
      guestNotify: ops ? flag(ops.guestNotify) : true,
      staffNotify: flag(ops?.staffNotify),
      staffPhones: String(ops?.staffPhones || ""),
      feedbackEnabled: ops ? flag(ops.feedbackEnabled) : true,
      googleReviewUrl: String(ops?.googleReviewUrl || ""),
    },
    bill: {
      businessName: String(bill?.businessName || profile?.clinicName || ""),
      address: String(bill?.address || profile?.address || ""),
      contact: String(bill?.contact || profile?.phone || ""),
      taxId: String(bill?.taxId || ""),
      terms: String(bill?.terms || ""),
      taxes,
    },
    restaurant: {
      name: String(profile?.clinicName || ""),
      owner: String(profile?.clinicianName || ""),
      phone: String(profile?.phone || ""),
      email: String(profile?.email || ""),
      address: String(profile?.address || ""),
      whatsapp: String(profile?.whatsappNo || ""),
      services: String(profile?.services || ""),
    },
    team: people.map((row) => ({
      id: String(row.id),
      name: String(row.name || ""),
      email: String(row.email || ""),
      role: String(row.role || ""),
      active: flag(row.isActive) || row.isActive == null,
    })),
    tables: tables.map((row) => ({
      id: String(row.id),
      name: String(row.name || "Table"),
      area: String(row.area || ""),
      staffId: row.assignedStaffId ? String(row.assignedStaffId) : "",
    })),
  });
}

async function changeSetup(who: Floor, request: Request): Promise<Response> {
  if (!canAdmin(who.role)) return json(403, { ok: false, message: "Settings stay with the restaurant admin or manager." });
  let body: Record<string, unknown>;
  try {
    body = await readBody(request, 2_000_000);
  } catch {
    return json(400, { ok: false, message: "Invalid request" });
  }
  const action = String(body.action || "");
  if (action === "save-restaurant" && who.role !== "resto_admin") {
    return json(403, { ok: false, message: "Restaurant details stay with the owner." });
  }
  const {
    saveOpsSettingsForTenant,
    saveBillProfileForTenant,
    saveFloorUserForTenant,
    setFloorUserActiveForTenant,
    deleteFloorUserForTenant,
  } = await import("./restaurant-ops.server");
  if (action === "save-ops") {
    const result = await saveOpsSettingsForTenant(who.tenantId, body);
    return result.ok ? json(200, { ok: true }) : json(400, { ok: false, message: result.error });
  }
  if (action === "save-bill") {
    const result = await saveBillProfileForTenant(who.tenantId, body);
    return result.ok ? json(200, { ok: true }) : json(400, { ok: false, message: result.error });
  }
  if (action === "save-staff") {
    try {
      const result = await saveFloorUserForTenant(who.tenantId, body);
      return result.ok ? json(200, { ok: true }) : json(400, { ok: false, message: result.error });
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (/Data truncated|Incorrect .* value/i.test(message)) {
        return json(400, { ok: false, message: "Restart the app once so floor logins can be saved." });
      }
      return json(500, { ok: false, message: "That login could not be saved." });
    }
  }
  if (action === "staff-active") {
    const result = await setFloorUserActiveForTenant(who.tenantId, String(body.id || ""), body.active !== false);
    return result.ok ? json(200, { ok: true }) : json(400, { ok: false, message: result.error });
  }
  if (action === "delete-staff") {
    const result = await deleteFloorUserForTenant(who.tenantId, String(body.id || ""));
    return result.ok ? json(200, { ok: true }) : json(400, { ok: false, message: result.error });
  }
  if (action === "save-restaurant") {
    const name = String(body.name || "").trim().slice(0, 255);
    if (!name) return json(400, { ok: false, message: "Type the restaurant name" });
    const owner = String(body.owner || "").trim().slice(0, 255);
    const phone = String(body.phone || "").trim().slice(0, 50);
    const email = String(body.email || "").trim().slice(0, 255);
    const address = String(body.address || "").trim().slice(0, 500);
    const whatsapp = String(body.whatsapp || "").trim().slice(0, 50);
    const services = String(body.services || "").trim().slice(0, 2000);
    const db = await import("./db");
    const updated = (await db.execute(
      `UPDATE ClinicProfile SET clinicName = ?, clinicianName = ?, phone = ?, email = ?, address = ?, whatsappNo = ?, services = ?
       WHERE tenantId = ?`,
      [name, owner, phone, email, address, whatsapp, services, who.tenantId],
    )) as { affectedRows?: number };
    if (!updated?.affectedRows) {
      await db.execute(
        `INSERT INTO ClinicProfile (id, tenantId, clinicName, clinicianName, phone, practiceSize, email, address, whatsappNo, services)
         VALUES (?, ?, ?, ?, ?, 'Team', ?, ?, ?, ?)`,
        [crypto.randomUUID(), who.tenantId, name, owner || name, phone || "-", email, address, whatsapp, services],
      );
    }
    return json(200, { ok: true });
  }
  return json(400, { ok: false, message: "Unknown settings action" });
}

async function adminSection(deps: FloorDeps, who: Floor, section: string): Promise<Response> {
  if (!canAdmin(who.role)) return json(403, { ok: false, message: "This screen is for the restaurant manager or admin." });
  if ((section === "sales" || section === "plans") && who.role !== "resto_admin") {
    return json(403, { ok: false, message: "Sales and plans stay with the restaurant admin." });
  }
  const db = deps.db;
  const items = await adminItems(deps, who, section);
  return json(200, { ok: true, title: section, items });
}

async function adminItems(deps: FloorDeps, who: Floor, section: string) {
  const db = deps.db;
  const tenantId = who.tenantId;
  if (section === "overview") {
    const homeData = await home(deps, who);
    const bookings = await db.queryOne<any>(
      `SELECT COUNT(*) AS total FROM Appointment
       WHERE tenantId = ? AND DATE(dateTime) = CURDATE() AND (tableId IS NOT NULL OR partySize IS NOT NULL)`,
      [tenantId],
    ).catch(() => null);
    return [
      { title: "Today's reservations", subtitle: String(num(bookings?.total)), meta: "" },
      { title: "Open calls", subtitle: String(homeData.openCalls ?? 0), meta: "" },
      { title: "Tables", subtitle: `${homeData.tables?.occupied ?? 0} occupied · ${homeData.tables?.available ?? 0} free`, meta: "" },
      { title: "Kitchen", subtitle: `${homeData.kitchen?.new ?? 0} new · ${homeData.kitchen?.preparing ?? 0} cooking · ${homeData.kitchen?.ready ?? 0} ready`, meta: "" },
    ];
  }
  if (section === "calendar" || section === "bookings") {
    const rows = await db.query<any>(
      `SELECT a.id, a.name, a.phone, a.dateTime, a.timeSlot, a.status, a.partySize, a.tokenNo, t.name AS tableName
       FROM Appointment a
       LEFT JOIN RestaurantTable t
         ON t.id = a.tableId AND t.tenantId COLLATE utf8mb4_unicode_ci = a.tenantId COLLATE utf8mb4_unicode_ci
       WHERE a.tenantId = ? AND (a.tableId IS NOT NULL OR a.partySize IS NOT NULL)
         AND a.dateTime >= DATE_SUB(CURDATE(), INTERVAL 1 DAY)
       ORDER BY a.dateTime ASC LIMIT 80`,
      [tenantId],
    );
    return rows.map((row) => ({
      id: String(row.id),
      title: String(row.name || "Guest"),
      subtitle: [row.timeSlot || iso(row.dateTime), row.tableName ? `Table ${row.tableName}` : "", row.partySize ? `${row.partySize} guests` : ""].filter(Boolean).join(" · "),
      meta: String(row.status || ""),
      kind: "booking",
    }));
  }
  if (section === "guests") {
    const rows = await db.query<any>(
      `SELECT name, phone, COUNT(*) AS visits FROM Appointment
       WHERE tenantId = ? AND name IS NOT NULL AND name <> ''
       GROUP BY name, phone ORDER BY visits DESC LIMIT 80`,
      [tenantId],
    );
    return rows.map((row) => ({
      title: String(row.name),
      subtitle: String(row.phone || "No phone"),
      meta: `${num(row.visits)} visit${num(row.visits) === 1 ? "" : "s"}`,
    }));
  }
  if (section === "orders") {
    const rows = await db.query<any>(
      `SELECT id, orderNo, tableName, guestName, status FROM RestaurantOrder
       WHERE tenantId = ? AND status IN ('placed','accepted','preparing','ready','served')
       ORDER BY createdAt DESC LIMIT 60`,
      [tenantId],
    );
    return rows.map((row) => ({
      id: String(row.id),
      title: `#${num(row.orderNo)} · ${row.tableName || "Counter"}`,
      subtitle: String(row.guestName || "Guest"),
      meta: String(row.status || ""),
      kind: "order",
    }));
  }
  if (section === "requests") {
    const data = await calls(deps, who);
    return data.requests.map((row) => ({
      id: row.id,
      title: row.table,
      subtitle: `${row.type}${row.note ? ` · ${row.note}` : ""}`,
      meta: row.status,
      kind: "request",
    }));
  }
  if (section === "payments") {
    const rows = await db.query<any>(
      `SELECT p.method, p.amountMinor, p.createdAt, o.orderNo, o.tableName
       FROM RestaurantOrderPayment p
       JOIN RestaurantOrder o ON o.id = p.orderId
       WHERE p.tenantId = ? AND p.refunded = 0
       ORDER BY p.createdAt DESC LIMIT 40`,
      [tenantId],
    );
    return rows.map((row) => ({
      title: `${row.tableName || "Counter"} · #${num(row.orderNo)}`,
      subtitle: String(row.method || "payment"),
      meta: `₹${(num(row.amountMinor) / 100).toFixed(0)}`,
    }));
  }
  if (section === "billing" || section === "qr-settings") {
    const row = await db.queryOne<any>("SELECT * FROM RestaurantOpsSettings WHERE tenantId = ? LIMIT 1", [tenantId]).catch(() => null);
    const tax = row ? (num(row.taxHundredths) / 100).toFixed(2) : "0";
    const service = row ? (num(row.serviceHundredths) / 100).toFixed(2) : "0";
    return [
      { title: "Currency", subtitle: String(row?.currency || "INR"), meta: "" },
      { title: "Tax", subtitle: `${tax}%`, meta: "" },
      { title: "Service charge", subtitle: `${service}%`, meta: "" },
      { title: "Payments", subtitle: String(row?.paymentMethods || "cash, upi, card"), meta: "" },
      { title: "Guest WhatsApp", subtitle: row?.guestNotify ? "On" : "Off", meta: "" },
      { title: "Wi-Fi", subtitle: row?.wifiEnabled ? String(row.wifiSsid || "On") : "Off", meta: "" },
    ];
  }
  if (section === "sales") {
    const row = await db.queryOne<any>(
      `SELECT COALESCE(SUM(amountMinor), 0) AS collected, COUNT(*) AS payments
       FROM RestaurantOrderPayment WHERE tenantId = ? AND refunded = 0 AND createdAt >= CURDATE()`,
      [tenantId],
    );
    return [
      { title: "Collected today", subtitle: `₹${(num(row?.collected) / 100).toFixed(0)}`, meta: "" },
      { title: "Payments today", subtitle: String(num(row?.payments)), meta: "" },
    ];
  }
  if (section === "staff") {
    const rows = await db.query<any>(
      `SELECT name, email, role, isActive FROM SubUser
       WHERE tenantId = ? AND role IN ('resto_manager','resto_waiter','resto_floor')
       ORDER BY name`,
      [tenantId],
    );
    return rows.map((row) => ({
      title: String(row.name || "Staff"),
      subtitle: `${row.role || ""} · ${row.email || ""}`,
      meta: row.isActive ? "Active" : "Off",
    }));
  }
  if (section === "reviews") {
    const rows = await db.query<any>(
      `SELECT overall, comment, createdAt FROM RestaurantOrderFeedback
       WHERE tenantId = ? ORDER BY createdAt DESC LIMIT 40`,
      [tenantId],
    ).catch(() => []);
    return rows.map((row) => ({
      title: `${num(row.overall)} / 5`,
      subtitle: String(row.comment || "No comment"),
      meta: iso(row.createdAt),
    }));
  }
  if (section === "plans") {
    const row = await db.queryOne<any>(
      "SELECT subscriptionPlan, subscriptionStatus, subscriptionExpiresAt FROM User WHERE tenantId = ? LIMIT 1",
      [tenantId],
    );
    return [
      { title: "Plan", subtitle: String(row?.subscriptionPlan || "Current plan"), meta: String(row?.subscriptionStatus || "") },
      { title: "Renews", subtitle: row?.subscriptionExpiresAt ? iso(row.subscriptionExpiresAt) : "No date stored", meta: "" },
      { title: "Change plan", subtitle: "Buying a plan stays on bookmytime.tech", meta: "" },
    ];
  }
  const areas = await db.query<any>(
    "SELECT DISTINCT area FROM RestaurantTable WHERE tenantId = ? AND area IS NOT NULL AND area <> '' ORDER BY area",
    [tenantId],
  ).catch(() => []);
  return [
    { title: "Restaurant", subtitle: who.name || "BookMyTime", meta: who.role },
    { title: "Dining areas", subtitle: areas.map((row) => String(row.area)).join(", ") || "None yet", meta: "" },
    { title: "Owner login", subtitle: who.role === "resto_admin" ? "Edit your own profile from Profile" : "The owner login cannot be changed from a manager account", meta: "" },
  ];
}

async function changeAdmin(db: FloorDb, who: Floor, request: Request): Promise<Response> {
  if (!canAdmin(who.role)) return json(403, { ok: false, message: "This screen is for the restaurant manager or admin." });
  let body: Record<string, unknown>;
  try {
    body = await readBody(request);
  } catch {
    return json(400, { ok: false, message: "Invalid request" });
  }
  const id = typeof body.id === "string" ? body.id : "";
  const status = typeof body.status === "string" ? body.status : "";
  const allowed = ["Pending", "Confirmed", "Seated", "Completed", "Cancelled", "No Show"];
  if (!id || !allowed.includes(status)) return json(400, { ok: false, message: "Choose a valid booking status" });
  const result = (await db.execute(
    "UPDATE Appointment SET status = ? WHERE tenantId = ? AND id = ?",
    [status, who.tenantId, id],
  )) as { affectedRows?: number };
  if (!result?.affectedRows) return json(404, { ok: false, message: "That booking was not found" });
  return json(200, { ok: true });
}

async function changeTable(who: Floor, request: Request): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = await readBody(request);
  } catch {
    return json(400, { ok: false, message: "Invalid request" });
  }
  const { addFloorTableForTenant, deleteFloorTableForTenant, setFloorTableState } = await import(
    "./restaurant-ops.server"
  );
  const action = String(body.action || "");
  const id = typeof body.id === "string" ? body.id : "";
  if (action === "add") {
    const result = await addFloorTableForTenant(who.tenantId, {
      name: typeof body.name === "string" ? body.name : "",
      seats: Number(body.seats),
      area: typeof body.area === "string" ? body.area : "",
    });
    return result.ok
      ? json(200, { ok: true, id: result.id })
      : json(400, { ok: false, message: result.error });
  }
  if (!id) return json(400, { ok: false, message: "Choose a table" });
  if (action === "delete") {
    const result = await deleteFloorTableForTenant(who.tenantId, id);
    return result.ok ? json(200, { ok: true }) : json(400, { ok: false, message: result.error });
  }
  if (action === "status" || action === "enabled") {
    const result = await setFloorTableState(who.tenantId, {
      id,
      status: action === "status" && typeof body.status === "string" ? body.status : "",
      hidden: action === "enabled" ? body.enabled !== true : undefined,
    });
    return result.ok ? json(200, { ok: true, called: result.called }) : json(400, { ok: false, message: result.error });
  }
  return json(400, { ok: false, message: "Unknown table action" });
}

async function changeKitchen(who: Floor, request: Request): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = await readBody(request);
  } catch {
    return json(400, { ok: false, message: "Invalid request" });
  }
  const id = typeof body.id === "string" ? body.id : "";
  const status = typeof body.status === "string" ? body.status : "";
  const reason = typeof body.reason === "string" ? body.reason.slice(0, 300) : "";
  if (!id || !status) return json(400, { ok: false, message: "Choose an order" });
  const { moveFloorOrderStatus } = await import("./restaurant-ops.server");
  const result = await moveFloorOrderStatus(who.tenantId, { id, status, reason });
  return result.ok ? json(200, { ok: true }) : json(400, { ok: false, message: result.error });
}

async function changeWaiting(deps: FloorDeps, who: Floor, request: Request): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = await readBody(request);
  } catch {
    return json(400, { ok: false, message: "Invalid request" });
  }
  const wait = await import("./restaurant-wait.impl");
  const action = String(body.action || "");
  const id = typeof body.id === "string" ? body.id : "";
  try {
    let message = "";
    if (action === "next") {
      const result = await wait.callNextWaitGuest(who.tenantId);
      message = result.called ? "The next guest was called." : result.reason;
    } else if (action === "delete") {
      if (!id) return json(400, { ok: false, message: "Choose a guest" });
      await wait.deleteWaitTicket(who.tenantId, id);
      message = "Guest removed from the line.";
    } else if (action === "resend") {
      if (!id) return json(400, { ok: false, message: "Choose a guest" });
      const kind = body.kind === "joined" ? "joined" : "called";
      const result = await wait.resendWaitWhatsApp(who.tenantId, id, kind);
      message = result.note;
    } else if (action === "update") {
      if (!id) return json(400, { ok: false, message: "Choose a guest" });
      const patch: { name?: string; phone?: string; partySize?: number; status?: string; tableId?: string } = {};
      if (typeof body.name === "string") patch.name = body.name;
      if (typeof body.phone === "string") patch.phone = body.phone;
      if (body.partySize != null) patch.partySize = Number(body.partySize);
      if (typeof body.status === "string") patch.status = body.status;
      if (typeof body.tableId === "string") patch.tableId = body.tableId;
      const result = await wait.updateWaitTicket(who.tenantId, id, patch);
      message = result.note;
    } else {
      return json(400, { ok: false, message: "Unknown waiting action" });
    }
    return json(200, { ok: true, message, ...(await waiting(deps, who)) });
  } catch (error) {
    if (error instanceof wait.WaitActionError) return json(400, { ok: false, message: error.message });
    throw error;
  }
}

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
