// Restaurant service floor: table QR orders, kitchen, requests, bills.
//
// Money is integer paise. A WhatsApp failure is logged and never rolls an
// order back. Free-form texts go out only inside Meta's 24-hour window, and
// only to WA_CLOUD_TEST_RECIPIENTS when that allow-list is set.

import { randomBytes, randomUUID } from "node:crypto";

import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";

import { execute, query, queryOne, withTransaction } from "./db";
import { isRestaurantProfession } from "./restaurant-availability";
import { parseMenuDraft, type MenuDraftCategory } from "./restaurant-menu-draft";
import {
  ACTIVE_ORDER_STATUSES,
  DEFAULT_TEMPLATES,
  DIET_TYPES,
  FLOOR_ROLES,
  NOTIFY_EVENTS,
  PAYMENT_METHODS,
  REQUEST_TYPES,
  balanceMinor,
  canMoveOrder,
  clip,
  extrasOnBill,
  PUBLIC_ORDER_LIMIT,
  PUBLIC_REQUEST_LIMIT,
  categoryOwnershipError,
  claimQrToken,
  computeBill,
  duplicatePaymentBlock,
  floorAllows,
  formatMoney,
  gstHundredths,
  guestEventForMove,
  isOrderStatus,
  majorToMinor,
  normaliseCart,
  normaliseMobile,
  parseGstLines,
  paymentStatusFrom,
  pickWaiterForCall,
  renderTemplate,
  soldOutMessage,
  takeRateLimit,
  startOfZonedDay,
  tableDisplay,
  templateUsesLink,
  validateEmail,
  validateFloorPassword,
  zonedDayKey,
  zonedHour,
  type DietType,
  type FloorAction,
  type NotifyEvent,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
  type RequestType,
} from "./restaurant-ops";

const ACTIVE_SQL = ACTIVE_ORDER_STATUSES.map(() => "?").join(", ");
const WINDOW_MS = 24 * 60 * 60 * 1000;
const WINDOW_ERROR =
  "WhatsApp not connected, or the number has not messaged you in the last 24 hours.";

class FloorError extends Error {
  soldOut?: string[];
  constructor(message: string, soldOut?: string[]) {
    super(message);
    this.soldOut = soldOut;
  }
}

interface FloorSession {
  id: string;
  tenantId: string;
  role: string;
  name: string;
  locationId: string | null;
}

function token(): string {
  return randomBytes(18).toString("base64url");
}

function asNumber(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function iso(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function isDup(err: unknown): boolean {
  const message = String(
    (err as { code?: string; message?: string })?.code || (err as Error)?.message || "",
  );
  return message.includes("ER_DUP_ENTRY") || message.toLowerCase().includes("duplicate");
}

function schemaHint(err: unknown): string | null {
  const message = err instanceof Error ? err.message : String(err);
  if (/ER_NO_SUCH_TABLE|Unknown column|doesn't exist/i.test(message)) {
    return "The service floor is not in the database yet. Restart the app once so it can add the tables.";
  }
  return null;
}

/** Passes when the login may do the action, or any one of a list of actions. */
async function requireFloor(action: FloorAction | readonly FloorAction[]): Promise<FloorSession> {
  const { verifySession } = await import("./auth.server");
  const user = await verifySession();
  if (!user?.tenantId) throw new FloorError("Please sign in again");
  if (!isRestaurantProfession(user.profession))
    throw new FloorError("This page is for restaurants");
  const actions: readonly FloorAction[] = typeof action === "string" ? [action] : action;
  if (!actions.some((item) => floorAllows(user.role, item)))
    throw new FloorError("You cannot do that on this login");
  const locationId = (user as { locationId?: string | null }).locationId ?? null;
  return {
    id: String(user.id),
    tenantId: String(user.tenantId),
    role: String(user.role),
    name: String(user.name ?? ""),
    locationId: user.role === "location" ? locationId : null,
  };
}

function scopeSql(session: FloorSession, column: string): { sql: string; params: string[] } {
  if (session.role === "location" && session.locationId) {
    return { sql: ` AND ${column} = ?`, params: [session.locationId] };
  }
  return { sql: "", params: [] };
}

interface OpsSettings {
  orderingEnabled: boolean;
  autoAccept: boolean;
  requirePhone: boolean;
  welcomeMessage: string;
  currency: string;
  taxHundredths: number;
  serviceHundredths: number;
  methods: PaymentMethod[];
  upiId: string;
  upiName: string;
  wifiEnabled: boolean;
  wifiSsid: string;
  wifiSecurity: "wpa" | "open";
  wifiPassword: string;
  feedbackEnabled: boolean;
  googleReviewUrl: string;
  guestNotify: boolean;
  staffNotify: boolean;
  staffPhones: string[];
}

function defaultSettings(): OpsSettings {
  return {
    orderingEnabled: true,
    autoAccept: false,
    requirePhone: false,
    welcomeMessage: "",
    currency: "INR",
    taxHundredths: 0,
    serviceHundredths: 0,
    methods: ["cash", "upi", "card"],
    upiId: "",
    upiName: "",
    wifiEnabled: false,
    wifiSsid: "",
    wifiSecurity: "wpa",
    wifiPassword: "",
    feedbackEnabled: true,
    googleReviewUrl: "",
    guestNotify: true,
    staffNotify: false,
    staffPhones: [],
  };
}

function mapSettings(row: any | null): OpsSettings {
  const base = defaultSettings();
  if (!row) return base;
  const methods = String(row.paymentMethods || "")
    .split(",")
    .map((part) => part.trim())
    .filter((part): part is PaymentMethod => PAYMENT_METHODS.includes(part as PaymentMethod));
  const phones = String(row.staffPhones || "")
    .split(",")
    .map((part) => normaliseMobile(part))
    .filter((part): part is string => !!part);
  return {
    orderingEnabled: asNumber(row.orderingEnabled) !== 0,
    autoAccept: asNumber(row.autoAccept) === 1,
    requirePhone: asNumber(row.requirePhone) === 1,
    welcomeMessage: String(row.welcomeMessage || ""),
    currency: String(row.currency || "INR").slice(0, 8) || "INR",
    taxHundredths: Math.max(0, asNumber(row.taxHundredths)),
    serviceHundredths: Math.max(0, asNumber(row.serviceHundredths)),
    methods: methods.length ? methods : base.methods,
    upiId: String(row.upiId || ""),
    upiName: String(row.upiName || ""),
    wifiEnabled: asNumber(row.wifiEnabled) === 1,
    wifiSsid: String(row.wifiSsid || ""),
    wifiSecurity: row.wifiSecurity === "open" ? "open" : "wpa",
    wifiPassword: String(row.wifiPassword || ""),
    feedbackEnabled: asNumber(row.feedbackEnabled) !== 0,
    googleReviewUrl: String(row.googleReviewUrl || ""),
    guestNotify: asNumber(row.guestNotify) !== 0,
    staffNotify: asNumber(row.staffNotify) === 1,
    staffPhones: phones,
  };
}

async function loadSettings(tenantId: string): Promise<OpsSettings> {
  const row = await queryOne<any>(
    "SELECT * FROM RestaurantOpsSettings WHERE tenantId = ? LIMIT 1",
    [tenantId],
  );
  return mapSettings(row);
}

async function restaurantProfile(
  tenantId: string,
): Promise<{ name: string; phone: string; timezone: string }> {
  const row = await queryOne<any>(
    `SELECT u.clinicName, u.phone AS ownerPhone, cp.whatsappNo
     FROM User u
     LEFT JOIN ClinicProfile cp
       ON cp.tenantId COLLATE utf8mb4_unicode_ci = u.tenantId COLLATE utf8mb4_unicode_ci
     WHERE u.tenantId = ? LIMIT 1`,
    [tenantId],
  );
  let timezone = "Asia/Kolkata";
  try {
    const settings = await queryOne<any>(
      "SELECT timezone FROM RestaurantSettings WHERE tenantId = ? AND locationKey = '' LIMIT 1",
      [tenantId],
    );
    if (settings?.timezone) timezone = String(settings.timezone);
  } catch {
    /* booking settings are optional for the service floor */
  }
  const whatsapp = String(row?.whatsappNo || row?.ownerPhone || "").trim();
  return {
    name: String(row?.clinicName || "Restaurant").trim() || "Restaurant",
    phone: whatsapp,
    timezone,
  };
}

function publicOrigin(): string {
  const configured = String(process.env.APP_ORIGIN || process.env.PUBLIC_ORIGIN || "")
    .trim()
    .replace(/\/+$/, "");
  return /^https:\/\//i.test(configured) ? configured : "https://bookmytime.tech";
}

function cleanToken(value: unknown): string | null {
  const tokenValue = String(value ?? "").trim();
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(tokenValue)) return null;
  return tokenValue;
}

interface TableRow {
  id: string;
  tenantId: string;
  locationId: string | null;
  name: string;
  area: string;
  seatCapacity: number;
  state: string;
  floorStatus: string;
  qrToken: string | null;
  assignedStaffId: string | null;
}

function mapTable(row: any): TableRow {
  return {
    id: String(row.id),
    tenantId: String(row.tenantId),
    locationId: row.locationId ? String(row.locationId) : null,
    name: String(row.name || ""),
    area: String(row.area || ""),
    seatCapacity: asNumber(row.seatCapacity) || 4,
    state: String(row.state || "active"),
    floorStatus: String(row.floorStatus || "available"),
    qrToken: row.qrToken ? String(row.qrToken) : null,
    assignedStaffId: row.assignedStaffId ? String(row.assignedStaffId) : null,
  };
}

async function tableByToken(raw: unknown): Promise<TableRow | null> {
  const qr = cleanToken(raw);
  if (!qr) return null;
  const row = await queryOne<any>(
    `SELECT id, tenantId, locationId, name, area, seatCapacity, state, floorStatus, qrToken, assignedStaffId
     FROM RestaurantTable WHERE qrToken = ? LIMIT 1`,
    [qr],
  );
  return row ? mapTable(row) : null;
}

interface DishRow {
  id: string;
  name: string;
  description: string;
  priceMinor: number;
  diet: DietType;
  prepMinutes: number | null;
  photoUrl: string | null;
  available: boolean;
  chefsPick: boolean;
  categoryId: string | null;
  categoryName: string | null;
  showOnQr: boolean;
  sort: number;
  categorySort: number;
}

function mapDish(row: any): DishRow {
  const diet = DIET_TYPES.includes(row.dietType) ? row.dietType : "veg";
  return {
    id: String(row.id),
    name: String(row.name || ""),
    description: String(row.description || ""),
    priceMinor: asNumber(row.priceMinor),
    diet,
    prepMinutes: row.prepMinutes == null ? null : asNumber(row.prepMinutes),
    photoUrl: row.photoUrl ? String(row.photoUrl) : null,
    available: String(row.state || "available") === "available",
    chefsPick: asNumber(row.chefsPick) === 1,
    categoryId: row.categoryId ? String(row.categoryId) : null,
    categoryName: row.categoryName ? String(row.categoryName) : null,
    showOnQr: row.showOnQr == null ? true : asNumber(row.showOnQr) !== 0,
    sort: asNumber(row.displayOrder),
    categorySort: asNumber(row.categorySort),
  };
}

const DISH_SELECT = `
  SELECT i.id, i.name, i.description, i.priceMinor, i.state, i.dietType, i.prepMinutes,
         i.photoUrl, i.chefsPick, i.categoryId, i.displayOrder, i.locationId,
         c.name AS categoryName, c.showOnQr, c.displayOrder AS categorySort, c.description AS categoryDescription
  FROM RestaurantMenuItem i
  LEFT JOIN RestaurantMenuCategory c
    ON c.id = i.categoryId AND c.tenantId = i.tenantId`;

async function menuForLocation(tenantId: string, locationId: string | null): Promise<DishRow[]> {
  const rows = await query<any>(
    `${DISH_SELECT} WHERE i.tenantId = ? AND i.locationId <=> ? ORDER BY c.displayOrder, i.displayOrder, i.name`,
    [tenantId, locationId],
  );
  return rows.map(mapDish);
}

function publicMenu(dishes: DishRow[]) {
  const visible = dishes.filter((dish) => dish.showOnQr || !dish.categoryId);
  const categories: { id: string; name: string; sort: number; dishes: DishRow[] }[] = [];
  const more: DishRow[] = [];
  for (const dish of visible) {
    if (!dish.categoryId || !dish.categoryName) {
      more.push(dish);
      continue;
    }
    let category = categories.find((item) => item.id === dish.categoryId);
    if (!category) {
      category = {
        id: dish.categoryId,
        name: dish.categoryName,
        sort: dish.categorySort,
        dishes: [],
      };
      categories.push(category);
    }
    category.dishes.push(dish);
  }
  categories.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const chefsPicks = visible.filter((dish) => dish.chefsPick && dish.available);
  return { categories, more, chefsPicks };
}

function publicDish(dish: DishRow) {
  return {
    id: dish.id,
    name: dish.name,
    description: dish.description,
    priceMinor: dish.priceMinor,
    diet: dish.diet,
    prepMinutes: dish.prepMinutes,
    photoUrl: dish.photoUrl,
    available: dish.available,
    chefsPick: dish.chefsPick,
  };
}

async function dinePayload(table: TableRow) {
  const [settings, profile, dishes] = await Promise.all([
    loadSettings(table.tenantId),
    restaurantProfile(table.tenantId),
    menuForLocation(table.tenantId, table.locationId),
  ]);
  const menu = publicMenu(dishes);
  const letterhead = await letterheadFor(table.tenantId);
  return {
    ok: true as const,
    restaurantName: profile.name,
    whatsappPhone: normaliseMobile(profile.phone) ? `91${normaliseMobile(profile.phone)}` : "",
    tableName: table.name,
    area: table.area,
    welcomeMessage: settings.welcomeMessage,
    orderingEnabled: settings.orderingEnabled && table.state === "active",
    requirePhone: settings.requirePhone,
    currency: settings.currency,
    serviceHundredths: settings.serviceHundredths,
    taxHundredths: settings.taxHundredths,
    wifi: settings.wifiEnabled
      ? {
          ssid: settings.wifiSsid,
          security: settings.wifiSecurity,
          password: settings.wifiSecurity === "open" ? "" : settings.wifiPassword,
        }
      : null,
    categories: menu.categories.map((category) => ({
      id: category.id,
      name: category.name,
      dishes: category.dishes.map(publicDish),
    })),
    more: menu.more.map(publicDish),
    chefsPicks: menu.chefsPicks.map(publicDish),
    serverName: await serverForTable(table),
    logo: letterhead?.logo ?? "",
    taxes: letterhead?.taxes ?? [],
  };
}

async function letterheadFor(tenantId: string) {
  try {
    return await loadBillProfile(tenantId);
  } catch {
    return null;
  }
}

async function serverForTable(table: TableRow): Promise<string | null> {
  if (!table.assignedStaffId) return null;
  const staff = await queryOne<any>(
    `SELECT name FROM SubUser
     WHERE id = ? AND tenantId = ? AND isActive <> 0
       AND role IN ('resto_manager','resto_waiter','resto_floor')
     LIMIT 1`,
    [table.assignedStaffId, table.tenantId],
  );
  const name = String(staff?.name || "").trim();
  return name || null;
}

export const getDinePageServerFn = createServerFn({ method: "GET" })
  .validator((data: { token?: string; scan?: boolean }) => ({
    token: String(data?.token ?? ""),
    scan: data?.scan === true,
  }))
  .handler(async ({ data }) => {
    try {
      const table = await tableByToken(data.token);
      if (!table || table.state !== "active") {
        return { ok: false as const, error: "This table code is not active" };
      }
      // Only opening the page from the QR counts as a guest sitting down. The
      // page's own refreshes must not take back a table a bill just freed.
      if (data.scan) {
        await ensureOrderColumns();
        if (table.floorStatus === "available" || table.floorStatus === "reserved") {
          await execute(
            `UPDATE RestaurantTable SET floorStatus = 'occupied', scanAt = NOW(), idleWaitUntil = NULL
              WHERE tenantId = ? AND id = ? AND floorStatus IN ('available', 'reserved')`,
            [table.tenantId, table.id],
          );
        } else if (table.floorStatus === "occupied") {
          await execute(
            "UPDATE RestaurantTable SET scanAt = NOW() WHERE tenantId = ? AND id = ? AND scanAt IS NULL",
            [table.tenantId, table.id],
          );
        }
        const { seatCalledGuestAtTable } = await import("./restaurant-wait.impl");
        await seatCalledGuestAtTable(table.tenantId, table.id);
      }
      const payload = await dinePayload(table);
      const idle = await tableIdle(table.tenantId, table.id);
      return { ...payload, idleSeconds: idle.seconds, hasOrder: idle.hasOrder };
    } catch (err) {
      return { ok: false as const, error: schemaHint(err) || "The menu could not be loaded" };
    }
  });

/**
 * The current sitting has an order when any order on the table is still open
 * or unbilled-active, or was placed after the guest opened the QR.
 */
const SITTING_ORDER_SQL = `
  SELECT COUNT(*) AS total FROM RestaurantOrder o
   WHERE o.tenantId = ? AND o.tableId = ? AND o.status <> 'cancelled'
     AND (o.status IN (${ACTIVE_ORDER_STATUSES.map(() => "?").join(", ")}) OR o.createdAt >= ?)`;

/** Seconds since the guest opened the table QR, and whether they have ordered. */
async function tableIdle(
  tenantId: string,
  tableId: string,
): Promise<{ seconds: number | null; hasOrder: boolean }> {
  try {
    await ensureOrderColumns();
    const row = await queryOne<any>(
      `SELECT floorStatus, scanAt, TIMESTAMPDIFF(SECOND, scanAt, NOW()) AS idle
         FROM RestaurantTable WHERE tenantId = ? AND id = ? LIMIT 1`,
      [tenantId, tableId],
    );
    if (!row?.scanAt || String(row.floorStatus) !== "occupied") return { seconds: null, hasOrder: true };
    const orders = await queryOne<any>(SITTING_ORDER_SQL, [
      tenantId,
      tableId,
      ...ACTIVE_ORDER_STATUSES,
      row.scanAt,
    ]);
    return { seconds: Math.max(0, asNumber(row.idle)), hasOrder: asNumber(orders?.total) > 0 };
  } catch {
    return { seconds: null, hasOrder: true };
  }
}

interface OrderLineView {
  id: string;
  itemId: string | null;
  name: string;
  diet: string;
  quantity: number;
  note: string;
  unitMinor: number;
  lineTotalMinor: number;
  /** 0 for the first round; higher for dishes the guest added later. */
  batch: number;
}

interface PaymentView {
  id: string;
  method: string;
  amountMinor: number;
  reference: string;
  refunded: boolean;
  createdAt: string | null;
}

interface OrderView {
  id: string;
  orderNo: number;
  trackingToken: string;
  tableId: string | null;
  tableName: string;
  source: string;
  service: string;
  guestName: string;
  guestPhone: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  subtotalMinor: number;
  serviceMinor: number;
  taxMinor: number;
  discountMinor: number;
  totalMinor: number;
  paidMinor: number;
  balanceMinor: number;
  kitchenNote: string;
  cancelReason: string;
  createdAt: string | null;
  acceptedAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
  completedAt: string | null;
  delayMinutes: number | null;
  paymentClaimRef: string;
  paymentClaimedAt: string | null;
  lines: OrderLineView[];
  payments: PaymentView[];
  rated: boolean;
  taxLines: { name: string; minor: number }[];
}

function parseTaxDetail(value: unknown): { name: string; minor: number }[] {
  let raw = value;
  if (typeof value === "string") {
    if (!value.trim()) return [];
    try {
      raw = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  const lines: { name: string; minor: number }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const name = String((item as { name?: unknown }).name ?? "")
      .trim()
      .slice(0, 24);
    const minor = Math.round(Number((item as { minor?: unknown }).minor));
    if (!name || !Number.isFinite(minor) || minor < 0) continue;
    lines.push({ name, minor });
  }
  return lines;
}

function mapOrder(
  row: any,
  lines: OrderLineView[],
  payments: PaymentView[],
  rated: boolean,
): OrderView {
  const status = isOrderStatus(row.status) ? row.status : "placed";
  const totalMinor = asNumber(row.totalMinor);
  const paidMinor = asNumber(row.paidMinor);
  return {
    id: String(row.id),
    orderNo: asNumber(row.orderNo),
    trackingToken: String(row.trackingToken || ""),
    tableId: row.tableId ? String(row.tableId) : null,
    tableName: tableDisplay(row.tableName, String(row.service || "")),
    source: String(row.source || "staff"),
    service: String(row.service || "dine_in"),
    guestName: String(row.guestName || ""),
    guestPhone: String(row.guestPhone || ""),
    status,
    paymentStatus: (["unpaid", "partial", "paid", "refunded"] as const).includes(row.paymentStatus)
      ? row.paymentStatus
      : "unpaid",
    subtotalMinor: asNumber(row.subtotalMinor),
    serviceMinor: asNumber(row.serviceMinor),
    taxMinor: asNumber(row.taxMinor),
    discountMinor: asNumber(row.discountMinor),
    totalMinor,
    paidMinor,
    balanceMinor: balanceMinor(totalMinor, paidMinor),
    kitchenNote: String(row.kitchenNote || ""),
    cancelReason: String(row.cancelReason || ""),
    createdAt: iso(row.createdAt),
    acceptedAt: iso(row.acceptedAt),
    readyAt: iso(row.readyAt),
    servedAt: iso(row.servedAt),
    completedAt: iso(row.completedAt),
    delayMinutes: row.delayMinutes == null ? null : asNumber(row.delayMinutes),
    paymentClaimRef: String(row.paymentClaimRef || ""),
    taxLines: parseTaxDetail(row.taxDetail),
    paymentClaimedAt: iso(row.paymentClaimedAt),
    lines,
    payments,
    rated,
  };
}

function mapLine(row: any): OrderLineView {
  return {
    id: String(row.id),
    itemId: row.itemId ? String(row.itemId) : null,
    name: String(row.name || ""),
    diet: String(row.dietType || "veg"),
    quantity: asNumber(row.quantity),
    note: String(row.note || ""),
    unitMinor: asNumber(row.unitMinor),
    lineTotalMinor: asNumber(row.lineTotalMinor),
    batch: asNumber(row.batch),
  };
}

function mapPayment(row: any): PaymentView {
  return {
    id: String(row.id),
    method: String(row.method || "other"),
    amountMinor: asNumber(row.amountMinor),
    reference: String(row.reference || ""),
    refunded: asNumber(row.refunded) === 1,
    createdAt: iso(row.createdAt),
  };
}

async function linesFor(orderIds: string[]): Promise<Map<string, OrderLineView[]>> {
  const grouped = new Map<string, OrderLineView[]>();
  if (orderIds.length === 0) return grouped;
  await ensureOrderColumns();
  const rows = await query<any>(
    `SELECT * FROM RestaurantOrderLine WHERE orderId IN (${orderIds.map(() => "?").join(", ")}) ORDER BY batch, name`,
    orderIds,
  );
  for (const row of rows) {
    const list = grouped.get(String(row.orderId)) ?? [];
    list.push(mapLine(row));
    grouped.set(String(row.orderId), list);
  }
  return grouped;
}

async function paymentsFor(orderId: string): Promise<PaymentView[]> {
  const rows = await query<any>(
    "SELECT * FROM RestaurantOrderPayment WHERE orderId = ? ORDER BY createdAt",
    [orderId],
  );
  return rows.map(mapPayment);
}

async function orderRated(orderId: string): Promise<boolean> {
  const row = await queryOne<any>(
    "SELECT id FROM RestaurantOrderFeedback WHERE orderId = ? LIMIT 1",
    [orderId],
  );
  return !!row;
}

async function readOrder(tenantId: string, orderId: string): Promise<OrderView | null> {
  const row = await queryOne<any>(
    "SELECT * FROM RestaurantOrder WHERE tenantId = ? AND id = ? LIMIT 1",
    [tenantId, orderId],
  );
  if (!row) return null;
  const lines = (await linesFor([orderId])).get(orderId) ?? [];
  return mapOrder(row, lines, await paymentsFor(orderId), await orderRated(orderId));
}

function itemsText(lines: { quantity: number; name: string }[]): string {
  return lines
    .map((line) => `${line.quantity} ${line.name}`)
    .join(", ")
    .slice(0, 180);
}

async function rememberGuest(
  conn: { query: (sql: string, params?: unknown[]) => Promise<any> },
  tenantId: string,
  name: string,
  phone: string,
): Promise<string | null> {
  if (!phone) return null;
  try {
    const found = await conn.query(
      `SELECT id, name FROM Patient
       WHERE tenantId = ?
         AND RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(IFNULL(phone,''),'+',''),' ',''),'-',''),'(',''), 10) = ?
       ORDER BY createdAt ASC LIMIT 1`,
      [tenantId, phone],
    );
    const existing = Array.isArray(found) ? found[0] : null;
    if (existing?.id) {
      if (name && !String(existing.name || "").trim()) {
        await conn.query("UPDATE Patient SET name = ? WHERE tenantId = ? AND id = ?", [
          name,
          tenantId,
          existing.id,
        ]);
      }
      return String(existing.id);
    }
    const guestName = name || "Guest";
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const id = randomUUID();
      const guestNo = `G-${String(Date.now()).slice(-6)}${attempt}`;
      try {
        await conn.query(
          `INSERT INTO Patient (id, tenantId, patientNo, name, phone, createdAt) VALUES (?, ?, ?, ?, ?, NOW())`,
          [id, tenantId, guestNo, guestName, phone],
        );
        return id;
      } catch (err) {
        if (!isDup(err) || attempt === 3) return null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

interface PlacedOrder {
  id: string;
  orderNo: number;
  trackingToken: string;
  status: OrderStatus;
  lines: { quantity: number; name: string; lineTotalMinor: number }[];
  totalMinor: number;
  tableName: string;
  service: string;
  guestName: string;
  guestPhone: string;
}

async function insertOrder(input: {
  tenantId: string;
  locationId: string | null;
  table: TableRow | null;
  service: "dine_in" | "takeaway" | "counter";
  source: "qr" | "staff";
  guestName: string;
  guestPhone: string;
  kitchenNote: string;
  lines: { itemId: string; quantity: number; note: string }[];
  acceptNow: boolean;
}): Promise<PlacedOrder> {
  const orderLocationId = input.table?.locationId ?? input.locationId;
  const menu = await menuForLocation(input.tenantId, orderLocationId);
  const byId = new Map(menu.map((dish) => [dish.id, dish]));
  return withTransaction(async (conn) => {
    const ids = [...new Set(input.lines.map((line) => line.itemId))];
    const locked = await conn.query(
      `SELECT i.id, i.name, i.priceMinor, i.state, i.dietType, i.categoryId, c.showOnQr
       FROM RestaurantMenuItem i
       LEFT JOIN RestaurantMenuCategory c ON c.id = i.categoryId AND c.tenantId = i.tenantId
       WHERE i.tenantId = ? AND i.locationId <=> ? AND i.id IN (${ids.map(() => "?").join(", ")})
       FOR UPDATE`,
      [input.tenantId, orderLocationId, ...ids],
    );
    const lockedRows = (Array.isArray(locked) ? locked : []) as any[];
    const lockedById = new Map(lockedRows.map((row) => [String(row.id), row]));
    const soldOut: string[] = [];
    const priced: {
      itemId: string;
      name: string;
      diet: string;
      unit: number;
      quantity: number;
      note: string;
    }[] = [];
    for (const line of input.lines) {
      const row = lockedById.get(line.itemId);
      const known = byId.get(line.itemId);
      if (!row || !known) throw new FloorError("A dish is no longer on the menu");
      const hidden = row.showOnQr != null && asNumber(row.showOnQr) === 0;
      if (String(row.state) !== "available" || hidden) soldOut.push(String(row.name));
      priced.push({
        itemId: line.itemId,
        name: String(row.name),
        diet: String(row.dietType || "veg"),
        unit: asNumber(row.priceMinor),
        quantity: line.quantity,
        note: line.note,
      });
    }
    if (soldOut.length) throw new FloorError(soldOutMessage(soldOut), [...new Set(soldOut)]);

    const settings = mapSettings(
      (
        await conn.query("SELECT * FROM RestaurantOpsSettings WHERE tenantId = ? LIMIT 1", [
          input.tenantId,
        ])
      )?.[0],
    );
    let taxes: ReturnType<typeof parseGstLines> = [];
    try {
      const saved = await conn.query(
        "SELECT taxes FROM RestaurantBillProfile WHERE tenantId = ? LIMIT 1",
        [input.tenantId],
      );
      taxes = parseGstLines(saved?.[0]?.taxes);
    } catch {
      taxes = [];
    }
    if (input.source === "qr" && !settings.orderingEnabled) {
      throw new FloorError("Ordering from the table is paused");
    }
    if (input.source === "qr" && settings.requirePhone && !input.guestPhone) {
      throw new FloorError("A mobile number is required");
    }
    const subtotal = priced.reduce((sum, line) => sum + line.unit * line.quantity, 0);
    const bill = computeBill({
      subtotalMinor: subtotal,
      serviceHundredths: settings.serviceHundredths,
      taxHundredths: settings.taxHundredths,
      discountMinor: 0,
      taxes,
    });
    await conn.query(
      `INSERT INTO RestaurantOrderCounter (tenantId, lastNo) VALUES (?, 1)
       ON DUPLICATE KEY UPDATE lastNo = lastNo + 1`,
      [input.tenantId],
    );
    const counter = await conn.query(
      "SELECT lastNo FROM RestaurantOrderCounter WHERE tenantId = ? LIMIT 1 FOR UPDATE",
      [input.tenantId],
    );
    const orderNo = asNumber(counter?.[0]?.lastNo);
    if (orderNo < 1) throw new FloorError("Could not number this order");
    const id = randomUUID();
    const trackingToken = token();
    const status: OrderStatus = input.acceptNow ? "accepted" : "placed";
    const contactId = await rememberGuest(conn, input.tenantId, input.guestName, input.guestPhone);
    await conn.query(
      `INSERT INTO RestaurantOrder
        (id, tenantId, locationId, orderNo, trackingToken, tableId, tableName, source, service,
         guestName, guestPhone, contactId, status, paymentStatus, subtotalMinor, serviceMinor,
         taxMinor, discountMinor, totalMinor, paidMinor, kitchenNote, acceptedAt, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unpaid', ?, ?, ?, 0, ?, 0, ?, ${status === "accepted" ? "NOW()" : "NULL"}, NOW())`,
      [
        id,
        input.tenantId,
        input.table?.locationId ?? input.locationId,
        orderNo,
        trackingToken,
        input.table?.id ?? null,
        input.table?.name ?? "",
        input.source,
        input.service,
        input.guestName,
        input.guestPhone,
        contactId,
        status,
        bill.subtotalMinor,
        bill.serviceMinor,
        bill.taxMinor,
        bill.totalMinor,
        input.kitchenNote,
      ],
    );
    try {
      await conn.query("UPDATE RestaurantOrder SET taxDetail = ? WHERE id = ?", [
        JSON.stringify(bill.taxLines),
        id,
      ]);
    } catch {
      /* The tax breakdown column is added the next time the app starts. */
    }
    for (const line of priced) {
      await conn.query(
        `INSERT INTO RestaurantOrderLine
          (id, orderId, tenantId, itemId, name, dietType, unitMinor, quantity, note, lineTotalMinor)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          randomUUID(),
          id,
          input.tenantId,
          line.itemId,
          line.name,
          line.diet,
          line.unit,
          line.quantity,
          line.note,
          line.unit * line.quantity,
        ],
      );
    }
    if (input.table) {
      await conn.query(
        "UPDATE RestaurantTable SET floorStatus = 'occupied' WHERE tenantId = ? AND id = ? AND state = 'active'",
        [input.tenantId, input.table.id],
      );
    }
    return {
      id,
      orderNo,
      trackingToken,
      status,
      lines: priced.map((line) => ({
        quantity: line.quantity,
        name: line.name,
        lineTotalMinor: line.unit * line.quantity,
      })),
      totalMinor: bill.totalMinor,
      tableName: tableDisplay(input.table?.name, input.service),
      service: input.service,
      guestName: input.guestName,
      guestPhone: input.guestPhone,
    };
  });
}

async function insideWindow(tenantId: string, phone: string): Promise<boolean> {
  const tail = phone.replace(/\D/g, "").slice(-10);
  if (tail.length < 10) return false;
  try {
    const row = await queryOne<any>(
      `SELECT createdAt FROM WAConversation
       WHERE tenantId COLLATE utf8mb4_unicode_ci = ? AND direction = 'incoming'
         AND REPLACE(REPLACE(REPLACE(senderPhone, '+', ''), ' ', ''), '-', '') LIKE ?
       ORDER BY createdAt DESC LIMIT 1`,
      [tenantId, `%${tail}`],
    );
    const at = row?.createdAt ? new Date(row.createdAt).getTime() : NaN;
    return Number.isFinite(at) && Date.now() - at < WINDOW_MS;
  } catch {
    return false;
  }
}

async function logNotify(
  tenantId: string,
  event: string,
  recipient: string,
  status: string,
  error: string,
) {
  try {
    await execute(
      `INSERT INTO RestaurantNotifyLog (id, tenantId, event, recipient, status, error, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      [randomUUID(), tenantId, event, recipient.slice(0, 20), status, error.slice(0, 300)],
    );
  } catch {
    /* a log failure must not surface */
  }
}

async function notice(tenantId: string, title: string, tab: string, ref = "") {
  try {
    await execute(
      `INSERT INTO RestaurantFloorNotice (id, tenantId, title, body, tab, createdAt) VALUES (?, ?, ?, ?, ?, NOW())`,
      [randomUUID(), tenantId, title.slice(0, 160), ref.slice(0, 300), tab],
    );
  } catch {
    /* in-app notice is best-effort */
  }
}

function itemisedOrder(order: PlacedOrder, currency: string, link: string): string {
  const rows = order.lines.map((line) => {
    const price = Number.isFinite(line.lineTotalMinor)
      ? ` ${formatMoney(line.lineTotalMinor, currency)}`
      : "";
    return `${line.quantity} x ${line.name}${price}`;
  });
  return [
    `Order #${order.orderNo} · ${order.tableName || "your table"}`,
    ...rows,
    `Total ${formatMoney(order.totalMinor, currency)}`,
    `Track this order: ${link}`,
  ]
    .join("\n")
    .slice(0, 3500);
}

async function sendText(tenantId: string, event: NotifyEvent, phone: string, body: string) {
  const { isOfficialRecipientAllowed, normalizeWaPhone, sendTextMessage } =
    await import("./whatsapp-cloud");
  const to = normalizeWaPhone(phone);
  if (!to) return;
  if (!isOfficialRecipientAllowed(to)) {
    await logNotify(
      tenantId,
      event,
      to,
      "failed",
      "Recipient not in WA_CLOUD_TEST_RECIPIENTS (local test mode)",
    );
    return;
  }
  if (!(await insideWindow(tenantId, to))) {
    await logNotify(tenantId, event, to, "failed", WINDOW_ERROR);
    return;
  }
  try {
    const result = await sendTextMessage({ to, body: body.slice(0, 4000) });
    if (result.ok) {
      await logNotify(tenantId, event, to, "sent", "");
      return;
    }
    const message =
      result.kind === "transport" && /not configured/i.test(result.message)
        ? WINDOW_ERROR
        : result.message;
    await logNotify(tenantId, event, to, "failed", message || WINDOW_ERROR);
  } catch (err) {
    await logNotify(
      tenantId,
      event,
      to,
      "failed",
      err instanceof Error ? err.message : WINDOW_ERROR,
    );
  }
}

async function notifyOrder(
  tenantId: string,
  order: PlacedOrder,
  event: NotifyEvent,
  reason = "",
  placed = false,
) {
  try {
    const [settings, profile, templates] = await Promise.all([
      loadSettings(tenantId),
      restaurantProfile(tenantId),
      loadTemplates(tenantId),
    ]);
    const values = {
      name: order.guestName || "Guest",
      restaurant: profile.name,
      order: String(order.orderNo),
      table: order.tableName,
      total: formatMoney(order.totalMinor, settings.currency),
      items: itemsText(order.lines),
      link: `${publicOrigin()}/dine/order/${order.trackingToken}`,
      reason,
      request: "",
    };
    const guestEvents: NotifyEvent[] = [
      "order_received",
      "order_accepted",
      "order_ready",
      "order_thanks",
      "order_cancelled",
    ];
    if (order.guestPhone && settings.guestNotify && guestEvents.includes(event)) {
      if (placed && (event === "order_received" || event === "order_accepted")) {
        const welcome =
          settings.welcomeMessage.trim() ||
          `Welcome to ${profile.name}, ${order.guestName || "Guest"}.`;
        await sendText(tenantId, event, order.guestPhone, welcome);
        await sendText(
          tenantId,
          event,
          order.guestPhone,
          itemisedOrder(order, settings.currency, values.link),
        );
      } else if (templates[event].enabled) {
        const body = templates[event].body;
        const skipThanks =
          event === "order_thanks" && !settings.feedbackEnabled && templateUsesLink(body);
        if (!skipThanks)
          await sendText(tenantId, event, order.guestPhone, renderTemplate(body, values));
      }
    }
    if (event === "order_received" || event === "order_accepted") {
      await notice(
        tenantId,
        `New order #${order.orderNo} · ${order.tableName}`,
        "Live Orders",
        order.id,
      );
      if (settings.staffNotify && templates.staff_new_order.enabled) {
        const text = renderTemplate(templates.staff_new_order.body, values);
        for (const phone of settings.staffPhones)
          await sendText(tenantId, "staff_new_order", phone, text);
      }
    }
  } catch (err) {
    console.error("[restaurant-ops] notify failed", err instanceof Error ? err.message : err);
  }
}

async function sendDocument(
  tenantId: string,
  event: NotifyEvent,
  phone: string,
  bytes: Uint8Array,
  filename: string,
  caption: string,
): Promise<boolean> {
  const { isOfficialRecipientAllowed, normalizeWaPhone, sendDocumentMessage, uploadMessageMedia } =
    await import("./whatsapp-cloud");
  const to = normalizeWaPhone(phone);
  if (!to) return false;
  if (!isOfficialRecipientAllowed(to)) {
    await logNotify(
      tenantId,
      event,
      to,
      "failed",
      "Recipient not in WA_CLOUD_TEST_RECIPIENTS (local test mode)",
    );
    return false;
  }
  if (!(await insideWindow(tenantId, to))) {
    await logNotify(tenantId, event, to, "failed", WINDOW_ERROR);
    return false;
  }
  try {
    const uploaded = await uploadMessageMedia({
      bytes,
      mimeType: "application/pdf",
      filename,
    });
    if (!uploaded.ok) {
      await logNotify(tenantId, event, to, "failed", uploaded.message || "Bill PDF was not uploaded");
      await sendText(tenantId, event, phone, caption);
      return false;
    }
    const result = await sendDocumentMessage({
      to,
      mediaId: uploaded.id,
      filename,
      caption,
    });
    if (result.ok) {
      await logNotify(tenantId, event, to, "sent", "");
      return true;
    }
    await logNotify(tenantId, event, to, "failed", result.message || WINDOW_ERROR);
    await sendText(tenantId, event, phone, caption);
    return false;
  } catch (err) {
    await logNotify(tenantId, event, to, "failed", err instanceof Error ? err.message : WINDOW_ERROR);
    await sendText(tenantId, event, phone, caption);
    return false;
  }
}

async function reviewPageLink(tenantId: string, fallback: string): Promise<string> {
  try {
    const row = await queryOne<any>(
      `SELECT publicToken FROM ReviewBusiness
       WHERE tenantId = ? AND deletedAt IS NULL AND status <> 'inactive'
       ORDER BY createdAt DESC LIMIT 1`,
      [tenantId],
    );
    const tokenValue = String(row?.publicToken || "").trim();
    if (tokenValue) return `${publicOrigin()}/review/${tokenValue}`;
  } catch {
    /* reviews are optional for a new restaurant */
  }
  return fallback;
}

/** Bill PDF plus the Reviews page, which drafts the guest's words with AI. */
async function notifyPaidBill(tenantId: string, orderId: string): Promise<BillWaOutcome | null> {
  try {
    const order = await readOrder(tenantId, orderId);
    if (!order || order.paymentStatus !== "paid") return null;
    if (!order.guestPhone) return { state: "no_phone", detail: "No WhatsApp number on this bill" };
    const settings = await loadSettings(tenantId);
    if (!settings.guestNotify) {
      return { state: "blocked", detail: "Guest WhatsApp messages are turned off in QR Settings" };
    }
    const [profile, restaurant] = await Promise.all([
      loadBillProfile(tenantId),
      restaurantProfile(tenantId),
    ]);
    const review = await reviewPageLink(
      tenantId,
      `${publicOrigin()}/dine/order/${order.trackingToken}`,
    );
    const caption = [
      `Your bill from ${profile.businessName || restaurant.name} for order #${order.orderNo} is attached.`,
      `Please leave a short review: ${review}`,
      "We can help you write it.",
    ].join(" ");
    const { billPdfBytes } = await import("../components/restaurant/floor/bill-pdf");
    const bytes = await billPdfBytes(
      profile,
      {
        orderNo: order.orderNo,
        tableName: order.tableName,
        guestName: order.guestName,
        createdAt: order.createdAt,
        lines: order.lines.map((line) => ({
          name: line.name,
          quantity: line.quantity,
          lineTotalMinor: line.lineTotalMinor,
        })),
        subtotalMinor: order.subtotalMinor,
        serviceMinor: order.serviceMinor,
        taxMinor: order.taxMinor,
        taxLines: order.taxLines,
        discountMinor: order.discountMinor,
        totalMinor: order.totalMinor,
        paidMinor: order.paidMinor,
        paymentClaimRef: order.paymentClaimRef,
      },
      settings.currency,
    );
    const outcome = await deliverBillPdf({
      tenantId,
      phone: order.guestPhone,
      guestName: order.guestName,
      restaurantName: profile.businessName || restaurant.name,
      tableName: order.tableName,
      amountLabel: formatMoney(order.totalMinor, settings.currency),
      bytes,
      filename: `bill-${order.orderNo}.pdf`,
      caption,
      links: await reviewLinksFor(tenantId),
    });
    if (outcome.state !== "accepted") {
      console.error("[restaurant-ops] bill PDF not sent", outcome.state, outcome.detail);
    }
    return outcome;
  } catch (err) {
    console.error("[restaurant-ops] bill notify failed", err instanceof Error ? err.message : err);
    return { state: "failed", detail: err instanceof Error ? err.message : "Bill notify failed" };
  }
}

async function loadTemplates(
  tenantId: string,
): Promise<Record<NotifyEvent, { enabled: boolean; body: string }>> {
  const out = {} as Record<NotifyEvent, { enabled: boolean; body: string }>;
  for (const event of NOTIFY_EVENTS) out[event] = { enabled: true, body: DEFAULT_TEMPLATES[event] };
  const rows = await query<any>(
    "SELECT event, enabled, body FROM RestaurantNotifyTemplate WHERE tenantId = ?",
    [tenantId],
  );
  for (const row of rows) {
    const event = String(row.event) as NotifyEvent;
    if (!NOTIFY_EVENTS.includes(event)) continue;
    out[event] = {
      enabled: asNumber(row.enabled) !== 0,
      body: String(row.body || DEFAULT_TEMPLATES[event]).slice(0, 1000),
    };
  }
  return out;
}

async function placeWithRetry(input: Parameters<typeof insertOrder>[0]): Promise<PlacedOrder> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await insertOrder(input);
    } catch (err) {
      if (err instanceof FloorError || !isDup(err) || attempt === 2) throw err;
      last = err;
    }
  }
  throw last instanceof Error ? last : new FloorError("Could not place the order");
}

export const placeDineOrderServerFn = createServerFn({ method: "POST" })
  .validator((data: Record<string, unknown>) => data ?? {})
  .handler(async ({ data }) => {
    try {
      const limited = publicLimitError("order", data.token);
      if (limited) return { ok: false as const, error: limited };
      const table = await tableByToken(data.token);
      if (!table || table.state !== "active")
        return { ok: false as const, error: "This table code is not active" };
      const lines = normaliseCart(data.lines);
      if (typeof lines === "string") return { ok: false as const, error: lines };
      const settings = await loadSettings(table.tenantId);
      if (!settings.orderingEnabled)
        return { ok: false as const, error: "Ordering from the table is paused" };
      const phoneText = String(data.phone ?? "").trim();
      const phone = phoneText ? (normaliseMobile(phoneText) ?? "") : "";
      if (phoneText && !phone) return { ok: false as const, error: "Enter a valid mobile number" };
      if (settings.requirePhone && !phone)
        return { ok: false as const, error: "A mobile number is required" };
      // Ordering from the table also means the called guest has sat down.
      const { seatCalledGuestAtTable } = await import("./restaurant-wait.impl");
      await seatCalledGuestAtTable(table.tenantId, table.id);
      const added = await appendDineItems(
        table,
        lines,
        { name: clip(data.name, 120), phone: phone || "", kitchenNote: clip(data.kitchenNote, 500) },
        settings.autoAccept,
      );
      if (added) {
        await notice(
          table.tenantId,
          `Items added to order #${added.orderNo} · ${table.name}`,
          "Live Orders",
          added.id,
        );
        return {
          ok: true as const,
          orderNo: added.orderNo,
          trackingToken: added.trackingToken,
          added: true,
        };
      }
      const placed = await placeWithRetry({
        tenantId: table.tenantId,
        locationId: table.locationId,
        table,
        service: "dine_in",
        source: "qr",
        guestName: clip(data.name, 120),
        guestPhone: phone || "",
        kitchenNote: clip(data.kitchenNote, 500),
        lines,
        acceptNow: settings.autoAccept,
      });
      await notifyOrder(
        table.tenantId,
        placed,
        placed.status === "accepted" ? "order_accepted" : "order_received",
        "",
        true,
      );
      return {
        ok: true as const,
        orderNo: placed.orderNo,
        trackingToken: placed.trackingToken,
        added: false,
      };
    } catch (err) {
      if (err instanceof FloorError)
        return { ok: false as const, error: err.message, soldOut: err.soldOut ?? [] };
      return { ok: false as const, error: schemaHint(err) || "The order could not be placed" };
    }
  });

async function publicOrder(rawToken: unknown) {
  const tracking = cleanToken(rawToken);
  if (!tracking) return { ok: false as const, error: "This order link is not valid" };
  const row = await queryOne<any>("SELECT * FROM RestaurantOrder WHERE trackingToken = ? LIMIT 1", [
    tracking,
  ]);
  if (!row) return { ok: false as const, error: "This order link is not valid" };
  const order = await readOrder(String(row.tenantId), String(row.id));
  if (!order) return { ok: false as const, error: "This order link is not valid" };
  const [settings, profile, feedback] = await Promise.all([
    loadSettings(order ? String(row.tenantId) : ""),
    restaurantProfile(String(row.tenantId)),
    queryOne<any>("SELECT overall FROM RestaurantOrderFeedback WHERE orderId = ? LIMIT 1", [
      order.id,
    ]),
  ]);
  const table = order.tableId
    ? await queryOne<any>(
        "SELECT qrToken, state FROM RestaurantTable WHERE tenantId = ? AND id = ? LIMIT 1",
        [row.tenantId, order.tableId],
      )
    : null;
  const billQr = await queryOne<any>(
    "SELECT logo, (paymentQr IS NOT NULL) AS hasQr FROM RestaurantBillProfile WHERE tenantId = ? LIMIT 1",
    [row.tenantId],
  ).catch(() => null);
  const upiReady =
    (settings.upiId.trim().length > 0 || asNumber(billQr?.hasQr) === 1) &&
    order.balanceMinor > 0 &&
    order.status !== "cancelled" &&
    order.paymentStatus !== "paid";
  return {
    ok: true as const,
    order,
    currency: settings.currency,
    feedbackEnabled: settings.feedbackEnabled,
    rated: !!feedback,
    googleReviewUrl: settings.googleReviewUrl,
    restaurantName: profile.name,
    logo: String(billQr?.logo || ""),
    whatsappPhone: normaliseMobile(profile.phone) ? `91${normaliseMobile(profile.phone)}` : "",
    upi: upiReady
      ? { vpa: settings.upiId.trim(), name: settings.upiName.trim() || profile.name }
      : null,
    tableToken: table && String(table.state) === "active" ? String(table.qrToken || "") : "",
  };
}

export const getDineOrderServerFn = createServerFn({ method: "GET" })
  .validator((data: { token?: string }) => ({ token: String(data?.token ?? "") }))
  .handler(async ({ data }) => {
    try {
      return await publicOrder(data.token);
    } catch (err) {
      return { ok: false as const, error: schemaHint(err) || "The order could not be loaded" };
    }
  });

async function activeWaiters(
  tenantId: string,
): Promise<{ id: string; openCalls: number }[]> {
  try {
    const rows = await query<any>(
      `SELECT s.id,
         (SELECT COUNT(*) FROM RestaurantStaffRequest r
           WHERE r.tenantId COLLATE utf8mb4_unicode_ci = s.tenantId COLLATE utf8mb4_unicode_ci
             AND r.assigneeId COLLATE utf8mb4_unicode_ci = s.id COLLATE utf8mb4_unicode_ci
             AND r.requestType = 'waiter'
             AND r.status IN ('open','acknowledged')) AS openCalls
       FROM SubUser s
       WHERE s.tenantId = ? AND s.isActive <> 0 AND s.role = 'resto_waiter'`,
      [tenantId],
    );
    return rows.map((row) => ({ id: String(row.id), openCalls: asNumber(row.openCalls) }));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/unknown column/i.test(message)) throw err;
    const rows = await query<any>(
      `SELECT id FROM SubUser WHERE tenantId = ? AND isActive <> 0 AND role = 'resto_waiter'`,
      [tenantId],
    );
    return rows.map((row) => ({ id: String(row.id), openCalls: 0 }));
  }
}

export const createDineRequestServerFn = createServerFn({ method: "POST" })
  .validator((data: Record<string, unknown>) => data ?? {})
  .handler(async ({ data }) => {
    try {
      const limited = publicLimitError("request", data.token, data.orderToken);
      if (limited) return { ok: false as const, error: limited };
      const type = String(data.type ?? "");
      if (!REQUEST_TYPES.includes(type as RequestType))
        return { ok: false as const, error: "Unknown request" };
      let table = await tableByToken(data.token);
      let orderId: string | null = null;
      if (!table && data.orderToken) {
        const tracking = cleanToken(data.orderToken);
        const order = tracking
          ? await queryOne<any>(
              "SELECT id, tenantId, tableId FROM RestaurantOrder WHERE trackingToken = ? LIMIT 1",
              [tracking],
            )
          : null;
        if (order?.tableId) {
          orderId = String(order.id);
          const row = await queryOne<any>(
            `SELECT id, tenantId, locationId, name, area, seatCapacity, state, floorStatus, qrToken, assignedStaffId
             FROM RestaurantTable WHERE tenantId = ? AND id = ? LIMIT 1`,
            [order.tenantId, order.tableId],
          );
          table = row ? mapTable(row) : null;
        }
      }
      if (!table || table.state !== "active")
        return { ok: false as const, error: "This table code is not active" };
      if (!orderId && data.orderToken) {
        const tracking = cleanToken(data.orderToken);
        if (tracking) {
          const linked = await queryOne<any>(
            "SELECT id FROM RestaurantOrder WHERE tenantId = ? AND trackingToken = ? AND tableId = ? LIMIT 1",
            [table.tenantId, tracking, table.id],
          );
          if (linked?.id) orderId = String(linked.id);
        }
      }
      const open = await queryOne<any>(
        `SELECT id FROM RestaurantStaffRequest
         WHERE tenantId = ? AND tableId = ? AND requestType = ? AND status IN ('open','acknowledged') LIMIT 1`,
        [table.tenantId, table.id, type],
      );
      if (open) return { ok: true as const, already: true, waiterName: "" };
      let assigneeId: string | null = null;
      let waiterName = "";
      if (type === "waiter") {
        assigneeId = pickWaiterForCall({
          tableWaiterId: table.assignedStaffId,
          waiters: await activeWaiters(table.tenantId),
        });
      } else {
        assigneeId = table.assignedStaffId;
        if (assigneeId) {
          const onDuty = await queryOne<any>(
            `SELECT id FROM SubUser
             WHERE id = ? AND tenantId = ? AND isActive <> 0
               AND role IN ('resto_manager','resto_waiter','resto_floor')
             LIMIT 1`,
            [assigneeId, table.tenantId],
          );
          if (!onDuty) assigneeId = null;
        }
      }
      if (assigneeId) {
        const who = await queryOne<any>(
          "SELECT name FROM SubUser WHERE id = ? AND tenantId = ? LIMIT 1",
          [assigneeId, table.tenantId],
        );
        waiterName = String(who?.name || "").trim();
      }
      const requestId = randomUUID();
      await execute(
        `INSERT INTO RestaurantStaffRequest
          (id, tenantId, locationId, tableId, tableName, orderId, requestType, note, status, assigneeId, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, NOW())`,
        [
          requestId,
          table.tenantId,
          table.locationId,
          table.id,
          table.name,
          orderId,
          type,
          clip(data.note, 300),
          assigneeId,
        ],
      );
      const label =
        type === "waiter"
          ? "Call waiter"
          : type === "bill"
            ? "Bill requested"
            : type === "water"
              ? "Water"
              : type === "cleaning"
                ? "Clean table"
                : "Request";
      if (type !== "waiter") {
        await notice(table.tenantId, `${table.name}: ${label}`, "Requests", requestId);
      }
      const settings = await loadSettings(table.tenantId);
      const templates = await loadTemplates(table.tenantId);
      if (type !== "waiter" && settings.staffNotify && templates.staff_request.enabled) {
        const profile = await restaurantProfile(table.tenantId);
        const text = renderTemplate(templates.staff_request.body, {
          restaurant: profile.name,
          table: table.name,
          request: label,
        });
        for (const phone of settings.staffPhones)
          await sendText(table.tenantId, "staff_request", phone, text);
      }
      return { ok: true as const, already: false, waiterName, id: requestId };
    } catch (err) {
      return { ok: false as const, error: schemaHint(err) || "The request could not be sent" };
    }
  });

export const listTableRequestsServerFn = createServerFn({ method: "GET" })
  .validator((data: { token?: string }) => ({ token: String(data?.token ?? "") }))
  .handler(async ({ data }) => {
    try {
      const table = await tableByToken(data.token);
      if (!table) return { ok: false as const, error: "This table code is not active" };
      const rows = await query<any>(
        `SELECT id, requestType, status, note
           FROM RestaurantStaffRequest
          WHERE tenantId = ? AND tableId = ? AND createdAt >= DATE_SUB(NOW(), INTERVAL 1 DAY)
          ORDER BY createdAt DESC LIMIT 12`,
        [table.tenantId, table.id],
      );
      return {
        ok: true as const,
        requests: rows.map((row) => ({
          id: String(row.id),
          type: String(row.requestType),
          status: String(row.status),
          note: String(row.note || ""),
        })),
      };
    } catch (err) {
      return { ok: false as const, error: schemaHint(err) || "Requests could not be loaded" };
    }
  });

// ── Table bill: preview, generate, WhatsApp PDF ────────────────────────────

const BILL_TEMPLATE = "restaurant_bill_ready";
/** The bill PDF plus the restaurant's Google review and social links. */
const BILL_REVIEW_TEMPLATE = "restaurant_bill_thanks_reviews";
const billTemplateTriedAt: Record<string, number> = {};

export interface ReviewLinks {
  googleReviewUrl: string;
  social: { platform: string; label: string; url: string }[];
}

/** The review and social links the restaurant saved under Reviews. Empty when none. */
async function reviewLinksFor(tenantId: string): Promise<ReviewLinks> {
  const empty: ReviewLinks = { googleReviewUrl: "", social: [] };
  try {
    const row = await queryOne<any>(
      `SELECT googleReviewUrl, socialLinks
         FROM ReviewBusiness
        WHERE tenantId = ? AND deletedAt IS NULL AND status <> 'inactive'
        ORDER BY (googleReviewUrl IS NOT NULL AND googleReviewUrl <> '') DESC, createdAt ASC
        LIMIT 1`,
      [tenantId],
    );
    if (!row) return empty;
    const { sanitizeSocialLinks, SOCIAL_PLATFORM_INFO, validateGoogleReviewUrl } = await import("./reviews-model");
    let raw: unknown = row.socialLinks;
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        raw = [];
      }
    }
    const google = String(row.googleReviewUrl ?? "").trim();
    return {
      googleReviewUrl: google && validateGoogleReviewUrl(google).valid ? google : "",
      social: sanitizeSocialLinks(raw).map((link) => ({
        platform: link.platform,
        label: SOCIAL_PLATFORM_INFO[link.platform].label,
        url: link.url,
      })),
    };
  } catch {
    return empty;
  }
}

function hasReviewLinks(links: ReviewLinks): boolean {
  return Boolean(links.googleReviewUrl) || links.social.length > 0;
}

type BillWaState = "accepted" | "pending" | "failed" | "blocked" | "no_phone";
type BillWaOutcome = { state: BillWaState; detail: string };

/**
 * The bill PDF goes out as a Meta template with a document header, which
 * reaches the guest even when they never messaged the restaurant. The
 * template is created and submitted once; until Meta approves it, the PDF is
 * tried as a session message (only delivered inside the 24-hour window).
 */
async function billTemplateState(
  templateName: string = BILL_TEMPLATE,
): Promise<"approved" | "pending" | "failed"> {
  const withLinks = templateName === BILL_REVIEW_TEMPLATE;
  const { getTemplateRepo } = await import("./wa-template-repo");
  const { normalizeStatus } = await import("./wa-template-model");
  const repo = getTemplateRepo();
  let row = await repo.getByNameLanguage(templateName, "en_US");
  if (
    row &&
    normalizeStatus(row.metaStatus).normalized === "APPROVED" &&
    String(row.metaCategory || "UTILITY").toUpperCase() === "UTILITY"
  ) {
    return "approved";
  }
  if (row && (row.metaTemplateId || row.localState === "SUBMITTED")) return "pending";
  if (Date.now() - (billTemplateTriedAt[templateName] ?? 0) < 10 * 60000) return "pending";
  billTemplateTriedAt[templateName] = Date.now();
  try {
    const { waCreateDraft, waSubmitTemplate } = await import("./wa-templates");
    if (!row) {
      const created = await waCreateDraft(
        {
          name: templateName,
          language: "en_US",
          parameterFormat: "POSITIONAL",
          headerType: "DOCUMENT",
          bodyText: withLinks
            ? "Hello {{1}},\n\nThank you for dining at {{2}}. Your bill for table {{3}} is attached to this message as a PDF. The bill total is {{4}}.\n\nWe would love your feedback. Review us on Google: {{5}}\n\nStay in touch: {{6}}"
            : "Hello {{1}},\n\nThank you for dining at {{2}}. Your bill for table {{3}} is attached to this message as a PDF. The bill total is {{4}}.\n\nPlease keep this bill for your records, and contact the restaurant if anything on it looks wrong.",
          footerText: "Automated message. Reply STOP to opt out.",
          buttons: [],
          sampleValues: {
            "body.1": "Asha Patel",
            "body.2": "Spice Garden",
            "body.3": "T4",
            "body.4": "Rs 1,250.00",
            ...(withLinks
              ? {
                  "body.5": "https://g.page/r/spice-garden/review",
                  "body.6": "Instagram https://www.instagram.com/spicegarden/",
                }
              : {}),
          },
          variableMappings: {
            "body.1": "name",
            "body.2": "clinicName",
            "body.3": "tableName",
            "body.4": "paymentAmount",
            ...(withLinks ? { "body.5": "reviewToken", "body.6": "reviewToken" } : {}),
          },
          displayTitle: withLinks ? "Restaurant bill with review links (PDF)" : "Restaurant bill (PDF)",
          description: "Sends the guest's restaurant bill as a PDF.",
          purpose: "Restaurant bill PDF.",
          notifyKind: null,
        },
        "system",
      );
      if (!created.ok) {
        console.error("[restaurant-ops] bill template not created", created);
        return "failed";
      }
      row = await repo.getById(created.id);
    }
    if (!row) return "failed";
    const submitted = await waSubmitTemplate(row.id, "system");
    if (!submitted.ok) {
      console.error("[restaurant-ops] bill template not submitted", submitted);
      return "failed";
    }
    return "pending";
  } catch (err) {
    console.error(
      "[restaurant-ops] bill template failed",
      err instanceof Error ? err.message : err,
    );
    return "failed";
  }
}

/** Sends the bill PDF to the guest and logs what WhatsApp answered. */
async function deliverBillPdf(input: {
  tenantId: string;
  phone: string;
  guestName: string;
  restaurantName: string;
  tableName: string;
  amountLabel: string;
  bytes: Uint8Array;
  filename: string;
  caption: string;
  links: ReviewLinks;
}): Promise<BillWaOutcome> {
  const { isOfficialRecipientAllowed, normalizeWaPhone, sendTemplateMessage, uploadMessageMedia } =
    await import("./whatsapp-cloud");
  const to = normalizeWaPhone(input.phone);
  if (!to) return { state: "no_phone", detail: "No WhatsApp number on this bill" };
  if (!isOfficialRecipientAllowed(to)) {
    await logNotify(input.tenantId, "order_thanks", to, "failed", "Recipient not in WA_CLOUD_TEST_RECIPIENTS (local test mode)");
    return { state: "blocked", detail: "This number is not on the local test allow-list" };
  }
  const withLinks = hasReviewLinks(input.links);
  const templateName = withLinks ? BILL_REVIEW_TEMPLATE : BILL_TEMPLATE;
  const template = await billTemplateState(templateName).catch(() => "failed" as const);
  if (template !== "approved") {
    // Session message: delivered only if the guest wrote to the restaurant in the last 24 hours.
    const sent = await sendDocument(
      input.tenantId,
      "order_thanks",
      input.phone,
      input.bytes,
      input.filename,
      input.caption,
    );
    if (sent) return { state: "accepted", detail: "" };
    return {
      state: "pending",
      detail:
        template === "pending"
          ? "The bill template is waiting for Meta approval"
          : "The bill template could not be submitted to Meta",
    };
  }
  try {
    const uploaded = await uploadMessageMedia({
      bytes: input.bytes,
      mimeType: "application/pdf",
      filename: input.filename,
    });
    if (!uploaded.ok) {
      const detail = uploaded.message || "The bill PDF was not uploaded";
      await logNotify(input.tenantId, "order_thanks", to, "failed", detail);
      return { state: "failed", detail };
    }
    const clean = (value: string, max: number) =>
      value.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, max) || "-";
    const result = await sendTemplateMessage({
      to,
      templateName,
      language: "en_US",
      parameterFormat: "POSITIONAL",
      bodyParams: [
        { text: clean(input.guestName || "Guest", 60) },
        { text: clean(input.restaurantName, 80) },
        { text: clean(input.tableName || "your table", 40) },
        { text: clean(input.amountLabel, 30) },
        ...(withLinks
          ? [
              { text: clean(input.links.googleReviewUrl || "Thank you for visiting", 300) },
              {
                text: clean(
                  input.links.social.map((link) => `${link.label} ${link.url}`).join(" | ") ||
                    "Thank you for visiting",
                  600,
                ),
              },
            ]
          : []),
      ],
      headerDocument: { id: uploaded.id, filename: input.filename },
    });
    if (result.ok) {
      await logNotify(input.tenantId, "order_thanks", to, "sent", "");
      return { state: "accepted", detail: "" };
    }
    const detail = String((result as { message?: unknown }).message ?? "WhatsApp did not accept the bill");
    await logNotify(input.tenantId, "order_thanks", to, "failed", detail);
    return { state: "failed", detail };
  } catch (err) {
    const detail = err instanceof Error ? err.message : "WhatsApp send failed";
    await logNotify(input.tenantId, "order_thanks", to, "failed", detail);
    return { state: "failed", detail };
  }
}

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 4 ? `•••••${digits.slice(-4)}` : "";
}

interface TableBill {
  tenantId: string;
  tableId: string;
  tableName: string;
  guestName: string;
  phone: string;
  orderIds: string[];
  orderNos: number[];
  createdAt: string | null;
  lines: { name: string; quantity: number; lineTotalMinor: number }[];
  subtotalMinor: number;
  serviceMinor: number;
  taxMinor: number;
  taxLines: { name: string; minor: number }[];
  discountMinor: number;
  totalMinor: number;
  paidMinor: number;
  dueMinor: number;
}

/**
 * The current sitting: orders not yet billed that are still active or not yet
 * paid, from the last 18 hours. `includeOrderId` keeps an order the guest
 * just paid in the bill even when it is already closed.
 */
async function tableBill(table: TableRow, includeOrderId = ""): Promise<TableBill | null> {
  await ensureOrderColumns();
  const orders = await query<any>(
    `SELECT * FROM RestaurantOrder
      WHERE tenantId = ? AND tableId = ? AND status <> 'cancelled' AND billedAt IS NULL
        AND (status IN (${ACTIVE_SQL}) OR paymentStatus <> 'paid' OR id = ?)
        AND createdAt >= ?
      ORDER BY createdAt ASC`,
    [
      table.tenantId,
      table.id,
      ...ACTIVE_ORDER_STATUSES,
      includeOrderId,
      new Date(Date.now() - 18 * 3600000),
    ],
  );
  if (!orders.length) return null;
  const ids = orders.map((order) => String(order.id));
  const lineRows = await query<any>(
    `SELECT orderId, name, quantity, lineTotalMinor FROM RestaurantOrderLine
      WHERE orderId IN (${ids.map(() => "?").join(",")})`,
    ids,
  );
  const sum = (key: string) => orders.reduce((total, order) => total + asNumber(order[key]), 0);
  const taxes = new Map<string, number>();
  for (const order of orders) {
    const detail = parseTaxDetail(order.taxDetail);
    let named = 0;
    for (const line of detail) {
      taxes.set(line.name, (taxes.get(line.name) ?? 0) + line.minor);
      named += line.minor;
    }
    const gap = asNumber(order.taxMinor) - named;
    if (gap > 0) taxes.set("Tax", (taxes.get("Tax") ?? 0) + gap);
  }
  const totalMinor = sum("totalMinor");
  const paidMinor = sum("paidMinor");
  const named = orders.find((order) => order.guestName)?.guestName;
  return {
    tenantId: table.tenantId,
    tableId: table.id,
    tableName: table.name,
    guestName: String(named || ""),
    phone: String(orders.find((order) => order.guestPhone)?.guestPhone || ""),
    orderIds: ids,
    orderNos: orders.map((order) => asNumber(order.orderNo)),
    createdAt: iso(orders[0].createdAt),
    lines: lineRows.map((line) => ({
      name: String(line.name),
      quantity: asNumber(line.quantity),
      lineTotalMinor: asNumber(line.lineTotalMinor),
    })),
    subtotalMinor: sum("subtotalMinor"),
    serviceMinor: sum("serviceMinor"),
    taxMinor: sum("taxMinor"),
    taxLines: [...taxes.entries()].map(([name, minor]) => ({ name, minor })),
    discountMinor: sum("discountMinor"),
    totalMinor,
    paidMinor,
    dueMinor: Math.max(0, totalMinor - paidMinor),
  };
}

function billForGuest(bill: TableBill, currency: string) {
  return {
    tableName: bill.tableName,
    guestName: bill.guestName,
    phoneHint: maskPhone(bill.phone),
    hasPhone: Boolean(bill.phone),
    orderNos: bill.orderNos,
    orderNo: bill.orderNos[0] ?? 0,
    createdAt: bill.createdAt,
    lines: bill.lines,
    subtotalMinor: bill.subtotalMinor,
    serviceMinor: bill.serviceMinor,
    taxMinor: bill.taxMinor,
    taxLines: bill.taxLines,
    discountMinor: bill.discountMinor,
    totalMinor: bill.totalMinor,
    paidMinor: bill.paidMinor,
    dueMinor: bill.dueMinor,
    currency,
  };
}

let billAlertTable: Promise<void> | null = null;
function ensureBillAlertTable(): Promise<void> {
  if (!billAlertTable) {
    billAlertTable = (async () => {
      await execute(`
        CREATE TABLE IF NOT EXISTS RestaurantBillAlert (
          id VARCHAR(64) PRIMARY KEY,
          tenantId VARCHAR(255) NOT NULL,
          locationId VARCHAR(64) NULL,
          tableName VARCHAR(120) NOT NULL DEFAULT '',
          orderNos VARCHAR(120) NOT NULL DEFAULT '',
          guestName VARCHAR(160) NOT NULL DEFAULT '',
          phone VARCHAR(32) NOT NULL DEFAULT '',
          totalMinor INT NOT NULL DEFAULT 0,
          dueMinor INT NOT NULL DEFAULT 0,
          waState VARCHAR(20) NOT NULL DEFAULT '',
          waDetail VARCHAR(190) NOT NULL DEFAULT '',
          kind VARCHAR(20) NOT NULL DEFAULT 'generated',
          createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          KEY idx_bill_alert (tenantId, createdAt)
        ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      try {
        await execute(
          "ALTER TABLE RestaurantBillAlert ADD COLUMN kind VARCHAR(20) NOT NULL DEFAULT 'generated'",
        );
      } catch {
        /* column already exists */
      }
    })().catch((err) => {
      billAlertTable = null;
      throw err;
    });
  }
  return billAlertTable;
}

type BillKind = "generated" | "paid";

async function recordBillAlert(input: {
  tenantId: string;
  locationId: string | null;
  tableName: string;
  orderNos: number[];
  guestName: string;
  phone: string;
  totalMinor: number;
  dueMinor: number;
  whatsapp: BillWaOutcome;
  kind: BillKind;
}) {
  try {
    await ensureBillAlertTable();
    await execute(
      `INSERT INTO RestaurantBillAlert
        (id, tenantId, locationId, tableName, orderNos, guestName, phone, totalMinor, dueMinor, waState, waDetail, kind, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        randomUUID(),
        input.tenantId,
        input.locationId,
        input.tableName.slice(0, 120),
        input.orderNos.map((no) => `#${no}`).join(", ").slice(0, 120),
        input.guestName.slice(0, 160),
        input.phone.slice(0, 32),
        input.totalMinor,
        input.dueMinor,
        input.whatsapp.state,
        input.whatsapp.detail.slice(0, 190),
        input.kind,
      ],
    );
  } catch (err) {
    console.error("[restaurant-ops] bill alert not saved", err instanceof Error ? err.message : err);
  }
}

/** Builds the bill PDF in the saved format and sends it to the guest. */
async function sendTableBill(
  table: TableRow,
  bill: TableBill,
): Promise<{ whatsapp: BillWaOutcome; currency: string; amountLabel: string }> {
  const [settings, restaurant, billProfile] = await Promise.all([
    loadSettings(table.tenantId),
    restaurantProfile(table.tenantId),
    loadBillProfile(table.tenantId),
  ]);
  const amountLabel = formatMoney(bill.totalMinor, settings.currency);
  if (!bill.phone) {
    return {
      whatsapp: { state: "no_phone", detail: "No WhatsApp number on this bill" },
      currency: settings.currency,
      amountLabel,
    };
  }
  if (!settings.guestNotify) {
    return {
      whatsapp: { state: "blocked", detail: "Guest WhatsApp messages are turned off in QR Settings" },
      currency: settings.currency,
      amountLabel,
    };
  }
  try {
    const { billPdfBytes } = await import("../components/restaurant/floor/bill-pdf");
    const bytes = await billPdfBytes(
      billProfile,
      {
        orderNo: bill.orderNos[0] ?? 0,
        tableName: bill.tableName,
        guestName: bill.guestName,
        createdAt: bill.createdAt,
        lines: bill.lines,
        subtotalMinor: bill.subtotalMinor,
        serviceMinor: bill.serviceMinor,
        taxMinor: bill.taxMinor,
        taxLines: bill.taxLines,
        discountMinor: bill.discountMinor,
        totalMinor: bill.totalMinor,
        paidMinor: bill.paidMinor,
      },
      settings.currency,
    );
    const name = billProfile.businessName || restaurant.name;
    const links = await reviewLinksFor(table.tenantId);
    const linkText = [
      links.googleReviewUrl ? `Review us on Google: ${links.googleReviewUrl}` : "",
      ...links.social.map((link) => `${link.label}: ${link.url}`),
    ]
      .filter(Boolean)
      .join("\n");
    const whatsapp = await deliverBillPdf({
      links,
      tenantId: table.tenantId,
      phone: bill.phone,
      guestName: bill.guestName,
      restaurantName: name,
      tableName: bill.tableName,
      amountLabel,
      bytes,
      filename: `bill-${bill.tableName.replace(/[^A-Za-z0-9-]+/g, "") || "table"}-${bill.orderNos[0] ?? ""}.pdf`,
      caption: `Thank you for dining at ${name}. Your bill for ${bill.tableName} is ${amountLabel}.${linkText ? `\n\n${linkText}` : ""}`,
    });
    return { whatsapp, currency: settings.currency, amountLabel };
  } catch (err) {
    return {
      whatsapp: { state: "failed", detail: err instanceof Error ? err.message : "The PDF could not be made" },
      currency: settings.currency,
      amountLabel,
    };
  }
}

/**
 * Issues the bill for a table's current sitting. The orders are marked billed
 * (so a later order becomes a new invoice), served orders close, the table is
 * freed when nothing is still cooking, the next waiting guest is called, the
 * PDF goes to the guest on WhatsApp, and staff get a pop-up.
 */
async function issueTableBill(table: TableRow, kind: BillKind, includeOrderId = "") {
  const bill = await tableBill(table, includeOrderId);
  if (!bill) return null;
  await execute(
    `UPDATE RestaurantOrder SET billedAt = COALESCE(billedAt, NOW())
      WHERE tenantId = ? AND id IN (${bill.orderIds.map(() => "?").join(", ")})`,
    [table.tenantId, ...bill.orderIds],
  );
  const open = await query<any>(
    `SELECT id, status FROM RestaurantOrder
      WHERE tenantId = ? AND tableId = ? AND status IN (${ACTIVE_SQL})`,
    [table.tenantId, table.id, ...ACTIVE_ORDER_STATUSES],
  );
  for (const order of open) {
    const from = String(order.status) as OrderStatus;
    if (!canMoveOrder(from, "completed")) continue;
    await execute(
      `UPDATE RestaurantOrder SET status = 'completed', completedAt = NOW()
        WHERE tenantId = ? AND id = ? AND status = ?`,
      [table.tenantId, order.id, from],
    );
  }
  const still = await queryOne<any>(
    `SELECT COUNT(*) AS total FROM RestaurantOrder
      WHERE tenantId = ? AND tableId = ? AND status IN (${ACTIVE_SQL})`,
    [table.tenantId, table.id, ...ACTIVE_ORDER_STATUSES],
  );
  const tableFreed = asNumber(still?.total) === 0;
  const { completeTableGuests, seatNextGuest } = await import("./restaurant-wait.impl");
  // The bill is out, so the guest from the line is done. This runs before the
  // next guest is called, so that guest is not completed by mistake.
  await completeTableGuests(table.tenantId, table.id);
  if (tableFreed) {
    await execute(
      "UPDATE RestaurantTable SET floorStatus = 'available' WHERE tenantId = ? AND id = ? AND floorStatus = 'occupied'",
      [table.tenantId, table.id],
    );
    await seatNextGuest(table.tenantId);
  }
  const sent = await sendTableBill(table, bill);
  await recordBillAlert({
    tenantId: table.tenantId,
    locationId: table.locationId,
    tableName: bill.tableName,
    orderNos: bill.orderNos,
    guestName: bill.guestName,
    phone: bill.phone,
    totalMinor: bill.totalMinor,
    dueMinor: bill.dueMinor,
    whatsapp: sent.whatsapp,
    kind,
  });
  await notice(
    table.tenantId,
    `${kind === "paid" ? "Bill paid" : "Bill generated"}: ${bill.tableName} · ${sent.amountLabel}${
      sent.whatsapp.state === "accepted" ? " · sent on WhatsApp" : ""
    }`,
    "Payments",
  );
  return { bill, currency: sent.currency, tableFreed, whatsapp: sent.whatsapp };
}

/** Table card on the dashboard: status, who is seated, and the open orders. */
export const getFloorTableDeskServerFn = createServerFn({ method: "GET" })
  .validator((data: { id?: string }) => ({ id: String(data?.id ?? "").trim() }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("tables.read");
      if (!data.id) return { ok: false as const, error: "Choose a table" };
      const row = await queryOne<any>(
        `SELECT id, name, area, seatCapacity, state, floorStatus
         FROM RestaurantTable WHERE tenantId = ? AND id = ? LIMIT 1`,
        [session.tenantId, data.id],
      );
      if (!row) return { ok: false as const, error: "Table not found" };
      const orders = await query<any>(
        `SELECT id, orderNo, guestName, guestPhone, status, paymentStatus, totalMinor, paidMinor, billedAt, createdAt
         FROM RestaurantOrder
         WHERE tenantId = ? AND tableId = ? AND status <> 'cancelled'
           AND createdAt >= DATE_SUB(NOW(), INTERVAL 18 HOUR)
         ORDER BY createdAt DESC LIMIT 12`,
        [session.tenantId, data.id],
      );
      const ids = orders.map((order) => String(order.id));
      const lineRows = ids.length
        ? await query<any>(
            `SELECT orderId, name, quantity, lineTotalMinor FROM RestaurantOrderLine
              WHERE orderId IN (${ids.map(() => "?").join(",")})`,
            ids,
          )
        : [];
      let booking: any = null;
      try {
        booking = await queryOne<any>(
          `SELECT name, phone, partySize, status, timeSlot
           FROM Appointment
           WHERE tenantId = ? AND tableId = ? AND status IN ('Seated', 'Confirmed')
             AND DATE(dateTime) = CURDATE()
           ORDER BY CASE status WHEN 'Seated' THEN 0 ELSE 1 END, dateTime DESC
           LIMIT 1`,
          [session.tenantId, data.id],
        );
      } catch {
        booking = null;
      }
      const settings = await loadSettings(session.tenantId);
      const guestOrder = orders.find((order) => order.guestName || order.guestPhone);
      return {
        ok: true as const,
        currency: settings.currency,
        table: {
          id: String(row.id),
          name: String(row.name || "Table"),
          area: String(row.area || "Main"),
          seats: asNumber(row.seatCapacity) || 4,
          state: String(row.state || "active"),
          status: String(row.floorStatus || "available"),
        },
        guest: {
          name: String(guestOrder?.guestName || booking?.name || ""),
          phone: String(guestOrder?.guestPhone || booking?.phone || ""),
          partySize: asNumber(booking?.partySize),
          bookingStatus: booking ? String(booking.status) : "",
          time: booking ? String(booking.timeSlot || "") : "",
        },
        orders: orders.map((order) => ({
          id: String(order.id),
          orderNo: asNumber(order.orderNo),
          status: String(order.status || ""),
          paymentStatus: String(order.paymentStatus || ""),
          totalMinor: asNumber(order.totalMinor),
          paidMinor: asNumber(order.paidMinor),
          dueMinor: Math.max(0, asNumber(order.totalMinor) - asNumber(order.paidMinor)),
          billed: Boolean(order.billedAt),
          lines: lineRows
            .filter((line) => String(line.orderId) === String(order.id))
            .map((line) => ({
              name: String(line.name || "Item"),
              quantity: asNumber(line.quantity),
              lineTotalMinor: asNumber(line.lineTotalMinor),
            })),
        })),
      };
    } catch (err) {
      return fail(err);
    }
  });

/** Generate the open table bill and send the PDF to the guest's WhatsApp. */
export const generateFloorTableBillServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string }) => ({ id: String(data?.id ?? "").trim() }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("payments.record");
      if (!data.id) return { ok: false as const, error: "Choose a table" };
      return await generateOpenTableBill(session.tenantId, data.id);
    } catch (err) {
      return fail(err);
    }
  });

/** One tap from the manager app: generate the open table bill and send it. */
export const generateOpenTableBill = createServerOnlyFn(async (tenantId: string, tableId: string) => {
  const row = await queryOne<any>(
    `SELECT id, tenantId, locationId, name, area, seatCapacity, state, floorStatus, qrToken, assignedStaffId
     FROM RestaurantTable WHERE tenantId = ? AND id = ? LIMIT 1`,
    [tenantId, tableId],
  );
  if (!row) return { ok: false as const, error: "Table not found" };
  const table = mapTable(row);
  if (table.state !== "active") return { ok: false as const, error: "That table is turned off" };
  const issued = await issueTableBill(table, "generated");
  if (!issued) {
    return {
      ok: false as const,
      error: "There is no open order on this table, or its bill was already generated.",
    };
  }
  return {
    ok: true as const,
    table: issued.bill.tableName,
    guest: issued.bill.guestName,
    totalMinor: issued.bill.totalMinor,
    dueMinor: issued.bill.dueMinor,
    currency: issued.currency,
    whatsapp: issued.whatsapp.state,
    orderNo: issued.bill.orderNos[0] ?? 0,
  };
});

/** A walk-in bill: one amount, cash, taxes on, PDF on WhatsApp when a number is given. */
export const createQuickBillForTenant = createServerOnlyFn(async (
  tenantId: string,
  input: { name: string; phone: string; amount: number },
) => {
  try {
    const guestName = clip(input.name, 120).trim();
    if (!guestName) return { ok: false as const, error: "Enter the guest name" };
    const phoneText = input.phone.trim();
    const phone = phoneText ? (normaliseMobile(phoneText) ?? "") : "";
    if (phoneText && !phone) {
      return { ok: false as const, error: "Enter a valid WhatsApp number, or leave it empty" };
    }
    const unit = majorToMinor(input.amount);
    if (unit == null || unit <= 0) return { ok: false as const, error: "Enter an amount greater than zero" };
    const settings = await loadSettings(tenantId);
    if (!settings.methods.includes("cash")) {
      return { ok: false as const, error: "Cash payments are turned off in QR Settings" };
    }
    const billProfile = await loadBillProfile(tenantId);
    const priced = computeBill({
      subtotalMinor: unit,
      serviceHundredths: settings.serviceHundredths,
      taxHundredths: settings.taxHundredths,
      discountMinor: 0,
      taxes: billProfile.taxes,
    });
    if (priced.totalMinor <= 0) return { ok: false as const, error: "The bill total must be more than zero" };
    const id = randomUUID();
    const orderNo = await withTransaction(async (conn) => {
      await conn.query(
        `INSERT INTO RestaurantOrderCounter (tenantId, lastNo) VALUES (?, 1)
         ON DUPLICATE KEY UPDATE lastNo = lastNo + 1`,
        [tenantId],
      );
      const counter = await conn.query(
        "SELECT lastNo FROM RestaurantOrderCounter WHERE tenantId = ? LIMIT 1 FOR UPDATE",
        [tenantId],
      );
      const no = asNumber(counter?.[0]?.lastNo);
      if (no < 1) throw new FloorError("Could not number this bill");
      const contactId = await rememberGuest(conn, tenantId, guestName, phone);
      await conn.query(
        `INSERT INTO RestaurantOrder
          (id, tenantId, locationId, orderNo, trackingToken, tableId, tableName, source, service,
           guestName, guestPhone, contactId, status, paymentStatus, subtotalMinor, serviceMinor,
           taxMinor, discountMinor, totalMinor, paidMinor, kitchenNote, acceptedAt, completedAt, billedAt, createdAt)
         VALUES (?, ?, NULL, ?, ?, NULL, '', 'staff', 'counter', ?, ?, ?, 'completed', 'paid', ?, ?, ?, 0, ?, ?, '', NOW(), NOW(), NOW(), NOW())`,
        [
          id,
          tenantId,
          no,
          token(),
          guestName,
          phone,
          contactId,
          priced.subtotalMinor,
          priced.serviceMinor,
          priced.taxMinor,
          priced.totalMinor,
          priced.totalMinor,
        ],
      );
      await conn.query(
        `INSERT INTO RestaurantOrderLine
          (id, orderId, tenantId, itemId, name, dietType, unitMinor, quantity, note, lineTotalMinor)
         VALUES (?, ?, ?, NULL, 'Bill', 'veg', ?, 1, '', ?)`,
        [randomUUID(), id, tenantId, unit, unit],
      );
      await conn.query(
        `INSERT INTO RestaurantOrderPayment (id, orderId, tenantId, method, amountMinor, reference, refunded, createdAt)
         VALUES (?, ?, ?, 'cash', ?, '', 0, NOW())`,
        [randomUUID(), id, tenantId, priced.totalMinor],
      );
      return no;
    });
    const whatsapp = phone ? await notifyPaidBill(tenantId, id) : null;
    return {
      ok: true as const,
      orderNo,
      totalMinor: priced.totalMinor,
      currency: settings.currency,
      whatsapp: whatsapp?.state ?? "no_phone",
    };
  } catch (err) {
    return fail(err);
  }
});

/** Shows the bill now, with no side effects. */
export const previewGuestBillServerFn = createServerFn({ method: "GET" })
  .validator((data: { token?: string }) => ({ token: String(data?.token ?? "") }))
  .handler(async ({ data }) => {
    try {
      const table = await tableByToken(data.token);
      if (!table || table.state !== "active")
        return { ok: false as const, error: "This table code is not active" };
      const bill = await tableBill(table);
      if (!bill) {
        return {
          ok: false as const,
          error: "There is no open order on this table, or its bill was already generated.",
        };
      }
      const settings = await loadSettings(table.tenantId);
      return { ok: true as const, bill: billForGuest(bill, settings.currency) };
    } catch (err) {
      return { ok: false as const, error: schemaHint(err) || "The bill could not be worked out" };
    }
  });

/** The guest confirmed the bill on the table page. */
export const generateGuestBillServerFn = createServerFn({ method: "POST" })
  .validator((data: { token?: string }) => ({ token: String(data?.token ?? "") }))
  .handler(async ({ data }) => {
    try {
      const limited = publicLimitError("request", data.token);
      if (limited) return { ok: false as const, error: limited };
      const table = await tableByToken(data.token);
      if (!table || table.state !== "active")
        return { ok: false as const, error: "This table code is not active" };
      const issued = await issueTableBill(table, "generated");
      if (!issued) {
        return {
          ok: false as const,
          error: "There is no open order on this table, or its bill was already generated.",
        };
      }
      return {
        ok: true as const,
        bill: billForGuest(issued.bill, issued.currency),
        tableFreed: issued.tableFreed,
        whatsapp: issued.whatsapp.state,
        reviews: await reviewLinksFor(table.tenantId),
      };
    } catch (err) {
      return { ok: false as const, error: schemaHint(err) || "The bill could not be created" };
    }
  });

/** Bills guests generated in the last 30 minutes, for the staff pop-up. */
export const listBillAlertsServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor(["payments.read", "orders.read"]);
    await ensureBillAlertTable();
    const scope = scopeSql(session, "locationId");
    const rows = await query<any>(
      `SELECT * FROM RestaurantBillAlert
        WHERE tenantId = ? ${scope.sql} AND createdAt >= ?
        ORDER BY createdAt ASC LIMIT 20`,
      [session.tenantId, ...scope.params, new Date(Date.now() - 30 * 60000)],
    );
    const settings = await loadSettings(session.tenantId);
    return {
      ok: true as const,
      currency: settings.currency,
      alerts: rows.map((row) => ({
        id: String(row.id),
        tableName: String(row.tableName || ""),
        orderNos: String(row.orderNos || ""),
        guestName: String(row.guestName || ""),
        phone: String(row.phone || ""),
        totalMinor: asNumber(row.totalMinor),
        dueMinor: asNumber(row.dueMinor),
        waState: String(row.waState || ""),
        waDetail: String(row.waDetail || ""),
        kind: String(row.kind || "generated"),
        createdAt: iso(row.createdAt),
      })),
    };
  } catch (err) {
    return fail(err);
  }
});

export const submitDineFeedbackServerFn = createServerFn({ method: "POST" })
  .validator((data: Record<string, unknown>) => data ?? {})
  .handler(async ({ data }) => {
    try {
      const tracking = cleanToken(data.token);
      if (!tracking) return { ok: false as const, error: "This order link is not valid" };
      const order = await queryOne<any>(
        "SELECT * FROM RestaurantOrder WHERE trackingToken = ? LIMIT 1",
        [tracking],
      );
      if (!order) return { ok: false as const, error: "This order link is not valid" };
      if (order.status !== "served" && order.status !== "completed") {
        return { ok: false as const, error: "You can rate this visit after the order is served" };
      }
      const settings = await loadSettings(String(order.tenantId));
      if (!settings.feedbackEnabled) return { ok: false as const, error: "Feedback is turned off" };
      const overall = Number(data.overall);
      if (!Number.isInteger(overall) || overall < 1 || overall > 5) {
        return { ok: false as const, error: "Choose an overall rating" };
      }
      const optional = (value: unknown) => {
        if (value == null || value === "") return null;
        const n = Number(value);
        if (!Number.isInteger(n) || n < 1 || n > 5) return "bad" as const;
        return n;
      };
      const food = optional(data.food);
      const service = optional(data.service);
      if (food === "bad" || service === "bad")
        return { ok: false as const, error: "Ratings are from 1 to 5" };
      try {
        await execute(
          `INSERT INTO RestaurantOrderFeedback (id, orderId, tenantId, overall, food, service, comment, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
          [
            randomUUID(),
            order.id,
            order.tenantId,
            overall,
            food,
            service,
            clip(data.comment, 1000),
          ],
        );
      } catch (err) {
        if (isDup(err)) return { ok: false as const, error: "This order already has a rating" };
        throw err;
      }
      const google = overall >= 4 ? settings.googleReviewUrl : "";
      return { ok: true as const, googleReviewUrl: google };
    } catch (err) {
      return { ok: false as const, error: schemaHint(err) || "The rating could not be saved" };
    }
  });

function fail(err: unknown) {
  if (err instanceof FloorError)
    return { ok: false as const, error: err.message, soldOut: err.soldOut ?? [] };
  console.error("[restaurant-ops]", err instanceof Error ? err.message : err);
  return { ok: false as const, error: schemaHint(err) || "Something went wrong" };
}

export const getFloorOverviewServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("overview");
    const profile = await restaurantProfile(session.tenantId);
    const start = startOfZonedDay(new Date(), profile.timezone);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const dayKey = zonedDayKey(new Date(), profile.timezone);
    const scope = scopeSql(session, "locationId");
    const orders = await query<any>(
      `SELECT id, orderNo, tableName, service, status, totalMinor, paidMinor, paymentStatus, createdAt
       FROM RestaurantOrder WHERE tenantId = ? ${scope.sql} AND createdAt >= ? AND createdAt < ?`,
      [session.tenantId, ...scope.params, start, end],
    );
    const active = await query<any>(
      `SELECT id, orderNo, tableName, service, status, totalMinor, createdAt
       FROM RestaurantOrder WHERE tenantId = ? ${scope.sql} AND status IN (${ACTIVE_SQL})
       ORDER BY createdAt ASC LIMIT 8`,
      [session.tenantId, ...scope.params, ...ACTIVE_ORDER_STATUSES],
    );
    const counts = await queryOne<any>(
      `SELECT
         SUM(status = 'placed') AS fresh,
         SUM(status IN ('accepted','preparing')) AS kitchen,
         SUM(status = 'ready') AS ready,
         SUM(status = 'served') AS served,
         SUM(status IN (${ACTIVE_SQL})) AS inProgress
       FROM RestaurantOrder WHERE tenantId = ? ${scope.sql}`,
      [...ACTIVE_ORDER_STATUSES, session.tenantId, ...scope.params],
    );
    const liveSales = orders.filter((row) => row.status !== "cancelled");
    const salesMinor = liveSales.reduce((sum, row) => sum + asNumber(row.totalMinor), 0);
    const requests = await queryOne<any>(
      `SELECT COUNT(*) AS total FROM RestaurantStaffRequest
       WHERE tenantId = ? ${scope.sql} AND status IN ('open','acknowledged')`,
      [session.tenantId, ...scope.params],
    );
    const tables = await queryOne<any>(
      `SELECT
         SUM(state = 'active') AS activeTables,
         SUM(state = 'active' AND floorStatus = 'occupied') AS occupied,
         SUM(state = 'active' AND floorStatus = 'available') AS available,
         SUM(state = 'active' AND floorStatus = 'reserved') AS reserved,
         SUM(state = 'active' AND floorStatus = 'cleaning') AS cleaning
       FROM RestaurantTable WHERE tenantId = ? ${scope.sql}`,
      [session.tenantId, ...scope.params],
    );
    const since30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const rating = await queryOne<any>(
      `SELECT AVG(overall) AS average, COUNT(*) AS total FROM RestaurantOrderFeedback
       WHERE tenantId = ? AND createdAt >= ?`,
      [session.tenantId, since30],
    );
    const menu = await queryOne<any>(
      `SELECT SUM(state = 'available') AS inStock, COUNT(*) AS total FROM RestaurantMenuItem WHERE tenantId = ? ${scope.sql}`,
      [session.tenantId, ...scope.params],
    );
    const bills = await queryOne<any>(
      `SELECT COUNT(*) AS total, COALESCE(SUM(totalMinor - paidMinor), 0) AS due
       FROM RestaurantOrder
       WHERE tenantId = ? ${scope.sql} AND status <> 'cancelled' AND paymentStatus IN ('unpaid','partial')`,
      [session.tenantId, ...scope.params],
    );
    let reservationsToday = 0;
    let reservationsPending = 0;
    try {
      const booking = await queryOne<any>(
        `SELECT
           SUM(DATE(dateTime) = ? AND status IN ('Pending','Confirmed')) AS todayCount,
           SUM(dateTime >= ? AND status = 'Pending') AS pendingCount
         FROM Appointment
         WHERE tenantId = ? AND (tableId IS NOT NULL OR partySize IS NOT NULL)`,
        [dayKey, start, session.tenantId],
      );
      reservationsToday = asNumber(booking?.todayCount);
      reservationsPending = asNumber(booking?.pendingCount);
    } catch {
      /* reservations stay zero if the booking columns are unavailable */
    }
    const notices = await query<any>(
      `SELECT id, title, tab, createdAt FROM RestaurantFloorNotice
       WHERE tenantId = ? ORDER BY createdAt DESC LIMIT 8`,
      [session.tenantId],
    );
    return {
      ok: true as const,
      salesMinor,
      orderCount: liveSales.length,
      averageMinor: liveSales.length ? Math.round(salesMinor / liveSales.length) : 0,
      inProgress: asNumber(counts?.inProgress),
      fresh: asNumber(counts?.fresh),
      kitchen: asNumber(counts?.kitchen),
      ready: asNumber(counts?.ready),
      served: asNumber(counts?.served),
      openRequests: asNumber(requests?.total),
      occupied: asNumber(tables?.occupied),
      activeTables: asNumber(tables?.activeTables),
      available: asNumber(tables?.available),
      reserved: asNumber(tables?.reserved),
      cleaning: asNumber(tables?.cleaning),
      ratingAverage:
        rating?.average == null ? null : Math.round(asNumber(rating.average) * 10) / 10,
      ratingCount: asNumber(rating?.total),
      menuInStock: asNumber(menu?.inStock),
      menuTotal: asNumber(menu?.total),
      openBills: asNumber(bills?.total),
      openDueMinor: asNumber(bills?.due),
      reservationsToday,
      reservationsPending,
      activeOrders: active.map((row) => ({
        id: String(row.id),
        orderNo: asNumber(row.orderNo),
        tableName: tableDisplay(row.tableName, row.service),
        status: String(row.status),
        totalMinor: asNumber(row.totalMinor),
        createdAt: iso(row.createdAt),
      })),
      notices: notices.map((row) => ({
        id: String(row.id),
        title: String(row.title),
        tab: String(row.tab),
        createdAt: iso(row.createdAt),
      })),
    };
  } catch (err) {
    return fail(err);
  }
});

export const listFloorOrdersServerFn = createServerFn({ method: "POST" })
  .validator((data: { view?: string; search?: string }) => ({
    view: String(data?.view ?? "active"),
    search: clip(data?.search, 80),
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("orders.read");
      const profile = await restaurantProfile(session.tenantId);
      const scope = scopeSql(session, "locationId");
      const params: unknown[] = [session.tenantId, ...scope.params];
      let where = `tenantId = ? ${scope.sql}`;
      if (data.view === "today") {
        const start = startOfZonedDay(new Date(), profile.timezone);
        where += " AND createdAt >= ? AND createdAt < ?";
        params.push(start, new Date(start.getTime() + 86400000));
      } else if (data.view === "open") {
        where += " AND status <> 'cancelled' AND paymentStatus IN ('unpaid','partial')";
      } else if (data.view === "all") {
        where += " AND createdAt >= ?";
        params.push(new Date(Date.now() - 30 * 86400000));
      } else {
        where += ` AND status IN (${ACTIVE_SQL})`;
        params.push(...ACTIVE_ORDER_STATUSES);
      }
      if (data.search) {
        const term = data.search.replace(/^#/, "");
        where +=
          " AND (CAST(orderNo AS CHAR) LIKE ? OR guestName LIKE ? OR guestPhone LIKE ? OR tableName LIKE ?)";
        const like = `%${term}%`;
        params.push(like, like, like, like);
      }
      const orderBy = data.view === "active" ? "createdAt ASC" : "createdAt DESC";
      const rows = await query<any>(
        `SELECT * FROM RestaurantOrder WHERE ${where} ORDER BY ${orderBy} LIMIT 200`,
        params,
      );
      const lines = await linesFor(rows.map((row) => String(row.id)));
      return {
        ok: true as const,
        restaurantName: profile.name,
        orders: rows.map((row) => mapOrder(row, lines.get(String(row.id)) ?? [], [], false)),
      };
    } catch (err) {
      return fail(err);
    }
  });

export const getFloorOrderServerFn = createServerFn({ method: "GET" })
  .validator((data: { id?: string }) => ({ id: String(data?.id ?? "") }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("orders.read");
      const order = await readOrder(session.tenantId, data.id);
      if (!order) return { ok: false as const, error: "Order not found" };
      const settings = await loadSettings(session.tenantId);
      return { ok: true as const, order, currency: settings.currency, methods: settings.methods };
    } catch (err) {
      return fail(err);
    }
  });

/**
 * A bill staff write by hand at the counter: menu dishes plus free extras
 * (bottles, packing), the restaurant's taxes, and the payment. It is saved as
 * a paid, completed counter order so it shows in Payments and Sales, and the
 * PDF goes to the guest's WhatsApp when a number is given.
 */
export const createManualBillServerFn = createServerFn({ method: "POST" })
  .validator((data: Record<string, unknown>) => data ?? {})
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("payments.record");
      await ensureOrderColumns();
      const guestName = clip(data.name, 120);
      if (!guestName) return { ok: false as const, error: "Enter the guest name" };
      const phoneText = String(data.phone ?? "").trim();
      const phone = phoneText ? (normaliseMobile(phoneText) ?? "") : "";
      if (phoneText && !phone) return { ok: false as const, error: "Enter a valid WhatsApp number, or leave it empty" };

      const dishInput = Array.isArray(data.lines) ? data.lines : [];
      const dishes: { itemId: string; quantity: number }[] = [];
      for (const raw of dishInput) {
        const row = (raw ?? {}) as { itemId?: unknown; quantity?: unknown };
        const itemId = String(row.itemId ?? "").trim();
        const quantity = Number(row.quantity);
        if (!itemId) continue;
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
          return { ok: false as const, error: "Each dish needs a quantity from 1 to 50" };
        }
        dishes.push({ itemId, quantity });
      }
      const extraInput = Array.isArray(data.extras) ? data.extras : [];
      const extras: { name: string; unit: number; quantity: number }[] = [];
      for (const raw of extraInput) {
        const row = (raw ?? {}) as { name?: unknown; price?: unknown; quantity?: unknown };
        const name = clip(row.name, 60);
        if (!name && !row.price) continue;
        const unit = majorToMinor(row.price);
        const quantity = Number(row.quantity);
        if (!name) return { ok: false as const, error: "Give every extra item a name" };
        if (unit == null || unit <= 0) return { ok: false as const, error: `Enter a price for ${name}` };
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
          return { ok: false as const, error: `${name} needs a quantity from 1 to 50` };
        }
        extras.push({ name, unit, quantity });
      }
      if (dishes.length + extras.length === 0) {
        return { ok: false as const, error: "Add at least one dish or extra item" };
      }
      if (dishes.length + extras.length > 40) {
        return { ok: false as const, error: "A bill can have at most 40 lines" };
      }
      const discount = data.discount == null || data.discount === "" ? 0 : majorToMinor(data.discount);
      if (discount == null) return { ok: false as const, error: "Enter a valid discount" };
      const method = String(data.method ?? "cash");
      if (!PAYMENT_METHODS.includes(method as PaymentMethod)) {
        return { ok: false as const, error: "Choose a payment mode" };
      }
      const reference = clip(data.reference, 80);
      const applyTaxes = data.applyTaxes !== false;
      let tableId: string | null = null;
      let tableName = "";
      const requestedTable = String(data.tableId ?? "").trim();
      if (requestedTable) {
        const row = await queryOne<any>(
          `SELECT id, tenantId, locationId, name, area, seatCapacity, state, floorStatus, qrToken, assignedStaffId
           FROM RestaurantTable WHERE tenantId = ? AND id = ? LIMIT 1`,
          [session.tenantId, requestedTable],
        );
        if (!row) return { ok: false as const, error: "Table not found" };
        const table = mapTable(row);
        if (table.state !== "active") return { ok: false as const, error: "That table is hidden" };
        if (session.locationId && table.locationId !== session.locationId) {
          return { ok: false as const, error: "That table is not at your branch" };
        }
        tableId = table.id;
        tableName = table.name;
      }

      const settings = await loadSettings(session.tenantId);
      if (!settings.methods.includes(method as PaymentMethod)) {
        return { ok: false as const, error: "That payment mode is turned off in QR Settings → Payments" };
      }
      const menu = await menuForLocation(session.tenantId, session.locationId);
      const byId = new Map(menu.map((dish) => [dish.id, dish]));
      const lines: { itemId: string | null; name: string; diet: string; unit: number; quantity: number }[] = [];
      for (const line of dishes) {
        const dish = byId.get(line.itemId);
        if (!dish) return { ok: false as const, error: "A dish is no longer on the menu" };
        lines.push({ itemId: dish.id, name: dish.name, diet: dish.diet, unit: dish.priceMinor, quantity: line.quantity });
      }
      for (const extra of extras) {
        lines.push({ itemId: null, name: extra.name, diet: "veg", unit: extra.unit, quantity: extra.quantity });
      }
      const billProfile = await loadBillProfile(session.tenantId);
      const subtotal = lines.reduce((sum, line) => sum + line.unit * line.quantity, 0);
      const bill = computeBill({
        subtotalMinor: subtotal,
        serviceHundredths: applyTaxes ? settings.serviceHundredths : 0,
        taxHundredths: applyTaxes ? settings.taxHundredths : 0,
        discountMinor: discount,
        taxes: applyTaxes ? billProfile.taxes : [],
      });
      if (bill.totalMinor <= 0) return { ok: false as const, error: "The bill total must be more than zero" };

      const id = randomUUID();
      const orderNo = await withTransaction(async (conn) => {
        await conn.query(
          `INSERT INTO RestaurantOrderCounter (tenantId, lastNo) VALUES (?, 1)
           ON DUPLICATE KEY UPDATE lastNo = lastNo + 1`,
          [session.tenantId],
        );
        const counter = await conn.query(
          "SELECT lastNo FROM RestaurantOrderCounter WHERE tenantId = ? LIMIT 1 FOR UPDATE",
          [session.tenantId],
        );
        const no = asNumber(counter?.[0]?.lastNo);
        if (no < 1) throw new FloorError("Could not number this bill");
        const contactId = await rememberGuest(conn, session.tenantId, guestName, phone);
        await conn.query(
          `INSERT INTO RestaurantOrder
            (id, tenantId, locationId, orderNo, trackingToken, tableId, tableName, source, service,
             guestName, guestPhone, contactId, status, paymentStatus, subtotalMinor, serviceMinor,
             taxMinor, discountMinor, totalMinor, paidMinor, kitchenNote, acceptedAt, completedAt, billedAt, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'staff', ?, ?, ?, ?, 'completed', 'paid', ?, ?, ?, ?, ?, ?, '', NOW(), NOW(), NOW(), NOW())`,
          [
            id,
            session.tenantId,
            session.locationId,
            no,
            token(),
            tableId,
            tableName,
            tableId ? "dine_in" : "counter",
            guestName,
            phone,
            contactId,
            bill.subtotalMinor,
            bill.serviceMinor,
            bill.taxMinor,
            bill.discountMinor,
            bill.totalMinor,
            bill.totalMinor,
          ],
        );
        try {
          await conn.query("UPDATE RestaurantOrder SET taxDetail = ? WHERE id = ?", [
            JSON.stringify(bill.taxLines),
            id,
          ]);
        } catch {
          /* The tax breakdown column is added the next time the app starts. */
        }
        for (const line of lines) {
          await conn.query(
            `INSERT INTO RestaurantOrderLine
              (id, orderId, tenantId, itemId, name, dietType, unitMinor, quantity, note, lineTotalMinor)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?)`,
            [
              randomUUID(),
              id,
              session.tenantId,
              line.itemId,
              line.name,
              line.diet,
              line.unit,
              line.quantity,
              line.unit * line.quantity,
            ],
          );
        }
        await conn.query(
          `INSERT INTO RestaurantOrderPayment (id, orderId, tenantId, method, amountMinor, reference, refunded, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, 0, NOW())`,
          [randomUUID(), id, session.tenantId, method, bill.totalMinor, reference],
        );
        return no;
      });

      const whatsapp = phone
        ? ((await notifyPaidBill(session.tenantId, id)) ?? { state: "failed" as const, detail: "" })
        : { state: "no_phone" as const, detail: "No WhatsApp number on this bill" };
      return {
        ok: true as const,
        id,
        orderNo,
        totalMinor: bill.totalMinor,
        whatsapp: whatsapp.state,
        whatsappDetail: whatsapp.detail,
      };
    } catch (err) {
      return fail(err);
    }
  });

export const createStaffOrderServerFn = createServerFn({ method: "POST" })
  .validator((data: Record<string, unknown>) => data ?? {})
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("orders.write");
      const lines = normaliseCart(data.lines);
      if (typeof lines === "string") return { ok: false as const, error: lines };
      const service =
        data.service === "takeaway" || data.service === "counter" ? data.service : "dine_in";
      let table: TableRow | null = null;
      if (data.tableId) {
        const row = await queryOne<any>(
          `SELECT id, tenantId, locationId, name, area, seatCapacity, state, floorStatus, qrToken, assignedStaffId
           FROM RestaurantTable WHERE tenantId = ? AND id = ? LIMIT 1`,
          [session.tenantId, String(data.tableId)],
        );
        if (!row) return { ok: false as const, error: "Table not found" };
        table = mapTable(row);
        if (table.state !== "active") return { ok: false as const, error: "That table is hidden" };
        if (session.locationId && table.locationId !== session.locationId) {
          return { ok: false as const, error: "That table is not at your branch" };
        }
      } else if (service === "dine_in") {
        return {
          ok: false as const,
          error: "Choose a table, or mark the order counter or takeaway",
        };
      }
      const phoneText = String(data.phone ?? "").trim();
      const phone = phoneText ? (normaliseMobile(phoneText) ?? "") : "";
      if (phoneText && !phone) return { ok: false as const, error: "Enter a valid mobile number" };
      const placed = await placeWithRetry({
        tenantId: session.tenantId,
        locationId: session.locationId,
        table,
        service: service === "dine_in" ? "dine_in" : service,
        source: "staff",
        guestName: clip(data.name, 120),
        guestPhone: phone || "",
        kitchenNote: clip(data.kitchenNote, 500),
        lines,
        acceptNow: true,
      });
      await notifyOrder(session.tenantId, placed, "order_accepted", "", true);
      return { ok: true as const, id: placed.id, orderNo: placed.orderNo };
    } catch (err) {
      return fail(err);
    }
  });

let orderColumns: Promise<void> | null = null;
/** Bill and add-on markers on orders and lines. Added once, on first use. */
function ensureOrderColumns(): Promise<void> {
  if (!orderColumns) {
    orderColumns = (async () => {
      for (const sql of [
        "ALTER TABLE RestaurantOrder ADD COLUMN billedAt DATETIME NULL",
        "ALTER TABLE RestaurantOrder ADD COLUMN lastAddedAt DATETIME NULL",
        "ALTER TABLE RestaurantOrderLine ADD COLUMN batch INT NOT NULL DEFAULT 0",
        // When a guest opened the table QR, and how long staff chose to wait.
        "ALTER TABLE RestaurantTable ADD COLUMN scanAt DATETIME NULL",
        "ALTER TABLE RestaurantTable ADD COLUMN idleWaitUntil DATETIME NULL",
      ]) {
        try {
          await execute(sql);
        } catch {
          /* column already exists */
        }
      }
    })();
  }
  return orderColumns;
}

/**
 * Prices menu items onto an order that is already locked FOR UPDATE, using the
 * current rates for the new dishes only. `batch` marks the lines as a later
 * round so the kitchen can see what was added.
 */
async function appendLinesLocked(
  conn: { query: (sql: string, params?: unknown[]) => Promise<any> },
  tenantId: string,
  row: any,
  lines: { itemId: string; quantity: number; note: string }[],
  locationId: string | null,
  batch: boolean,
): Promise<void> {
  const orderId = String(row.id);
  const existing = await conn.query(
    "SELECT COUNT(*) AS total, COALESCE(MAX(batch), 0) AS lastBatch FROM RestaurantOrderLine WHERE orderId = ?",
    [orderId],
  );
  if (asNumber(existing?.[0]?.total) + lines.length > 40) {
    throw new FloorError("An order can have at most 40 dishes");
  }
  const lineBatch = batch ? asNumber(existing?.[0]?.lastBatch) + 1 : 0;
  const ids = [...new Set(lines.map((line) => line.itemId))];
  const locked = await conn.query(
    `SELECT i.id, i.name, i.priceMinor, i.state, i.dietType, c.showOnQr
     FROM RestaurantMenuItem i
     LEFT JOIN RestaurantMenuCategory c ON c.id = i.categoryId AND c.tenantId = i.tenantId
     WHERE i.tenantId = ? AND i.locationId <=> ? AND i.id IN (${ids.map(() => "?").join(", ")})
     FOR UPDATE`,
    [tenantId, locationId, ...ids],
  );
  const lockedRows = (Array.isArray(locked) ? locked : []) as {
    id: unknown;
    name: unknown;
    priceMinor: unknown;
    state: unknown;
    dietType: unknown;
    showOnQr: unknown;
  }[];
  const lockedById = new Map(lockedRows.map((item) => [String(item.id), item]));
  const soldOut: string[] = [];
  const priced: {
    itemId: string;
    name: string;
    diet: string;
    unit: number;
    quantity: number;
    note: string;
  }[] = [];
  for (const line of lines) {
    const item = lockedById.get(line.itemId);
    if (!item) throw new FloorError("A dish is no longer on the menu");
    const hidden = item.showOnQr != null && asNumber(item.showOnQr) === 0;
    if (String(item.state) !== "available" || hidden) soldOut.push(String(item.name));
    priced.push({
      itemId: line.itemId,
      name: String(item.name),
      diet: String(item.dietType || "veg"),
      unit: asNumber(item.priceMinor),
      quantity: line.quantity,
      note: line.note,
    });
  }
  if (soldOut.length) throw new FloorError(soldOutMessage(soldOut), [...new Set(soldOut)]);
  const settings = mapSettings(
    (await conn.query("SELECT * FROM RestaurantOpsSettings WHERE tenantId = ? LIMIT 1", [tenantId]))?.[0],
  );
  let taxes: ReturnType<typeof parseGstLines> = [];
  try {
    const saved = await conn.query("SELECT taxes FROM RestaurantBillProfile WHERE tenantId = ? LIMIT 1", [
      tenantId,
    ]);
    taxes = parseGstLines(saved?.[0]?.taxes);
  } catch {
    taxes = [];
  }
  const addedSubtotal = priced.reduce((sum, line) => sum + line.unit * line.quantity, 0);
  const next = extrasOnBill({
    subtotalMinor: asNumber(row.subtotalMinor),
    serviceMinor: asNumber(row.serviceMinor),
    taxMinor: asNumber(row.taxMinor),
    discountMinor: asNumber(row.discountMinor),
    totalMinor: asNumber(row.totalMinor),
    paidMinor: asNumber(row.paidMinor),
    taxLines: parseTaxDetail(row.taxDetail),
    addedSubtotalMinor: addedSubtotal,
    serviceHundredths: settings.serviceHundredths,
    taxHundredths: settings.taxHundredths,
    taxes,
  });
  if (typeof next === "string") throw new FloorError(next);
  const refunds = await conn.query(
    "SELECT COUNT(*) AS total FROM RestaurantOrderPayment WHERE orderId = ? AND refunded = 1",
    [orderId],
  );
  const status = paymentStatusFrom(next.totalMinor, asNumber(row.paidMinor), asNumber(refunds?.[0]?.total) > 0);
  await conn.query(
    `UPDATE RestaurantOrder
       SET subtotalMinor = ?, serviceMinor = ?, taxMinor = ?, discountMinor = ?, totalMinor = ?, paymentStatus = ?
     WHERE tenantId = ? AND id = ?`,
    [next.subtotalMinor, next.serviceMinor, next.taxMinor, next.discountMinor, next.totalMinor, status, tenantId, orderId],
  );
  try {
    await conn.query("UPDATE RestaurantOrder SET taxDetail = ? WHERE id = ?", [
      JSON.stringify(next.taxLines),
      orderId,
    ]);
  } catch {
    /* The tax breakdown column is added the next time the app starts. */
  }
  for (const line of priced) {
    await conn.query(
      `INSERT INTO RestaurantOrderLine
        (id, orderId, tenantId, itemId, name, dietType, unitMinor, quantity, note, lineTotalMinor, batch)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
        orderId,
        tenantId,
        line.itemId,
        line.name,
        line.diet,
        line.unit,
        line.quantity,
        line.note,
        line.unit * line.quantity,
        lineBatch,
      ],
    );
  }
}

/**
 * A guest orders more from the table while their bill is still open: the
 * dishes join that open order instead of starting a new one. Once the bill is
 * generated or paid, the next order is a new invoice. Returns null when there
 * is no open order to add to.
 */
async function appendDineItems(
  table: TableRow,
  lines: { itemId: string; quantity: number; note: string }[],
  guest: { name: string; phone: string; kitchenNote: string },
  autoAccept: boolean,
): Promise<{ id: string; orderNo: number; trackingToken: string } | null> {
  await ensureOrderColumns();
  return withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM RestaurantOrder
        WHERE tenantId = ? AND tableId = ? AND status IN (${ACTIVE_SQL})
          AND billedAt IS NULL AND paymentStatus IN ('unpaid', 'partial')
          AND createdAt >= ?
        ORDER BY createdAt DESC LIMIT 1 FOR UPDATE`,
      [table.tenantId, table.id, ...ACTIVE_ORDER_STATUSES, new Date(Date.now() - 18 * 3600000)],
    );
    const row = rows?.[0];
    if (!row) return null;
    await appendLinesLocked(conn, table.tenantId, row, lines, row.locationId ? String(row.locationId) : table.locationId, true);
    // A finished ticket goes back to the kitchen so the new dishes get cooked.
    const status = String(row.status);
    const reopen = status === "ready" || status === "served" ? (autoAccept ? "accepted" : "placed") : status;
    const sets = ["lastAddedAt = NOW()", "status = ?"];
    const params: unknown[] = [reopen];
    if (reopen !== status) sets.push("readyAt = NULL", "servedAt = NULL");
    if (guest.phone && !row.guestPhone) {
      sets.push("guestPhone = ?");
      params.push(guest.phone);
    }
    if (guest.name && !row.guestName) {
      sets.push("guestName = ?");
      params.push(guest.name);
    }
    if (guest.kitchenNote) {
      sets.push("kitchenNote = ?");
      params.push(
        [String(row.kitchenNote || "").trim(), guest.kitchenNote].filter(Boolean).join(" · ").slice(0, 500),
      );
    }
    await conn.query(`UPDATE RestaurantOrder SET ${sets.join(", ")} WHERE tenantId = ? AND id = ?`, [
      ...params,
      table.tenantId,
      String(row.id),
    ]);
    return {
      id: String(row.id),
      orderNo: asNumber(row.orderNo),
      trackingToken: String(row.trackingToken),
    };
  });
}

export const addOrderItemsServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; lines?: unknown }) => ({
    id: String(data?.id ?? ""),
    lines: data?.lines,
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("orders.write");
      const lines = normaliseCart(data.lines);
      if (typeof lines === "string") return { ok: false as const, error: lines };
      await ensureOrderColumns();
      await withTransaction(async (conn) => {
        const rows = await conn.query(
          "SELECT * FROM RestaurantOrder WHERE tenantId = ? AND id = ? LIMIT 1 FOR UPDATE",
          [session.tenantId, data.id],
        );
        const row = rows?.[0];
        if (!row) throw new FloorError("Order not found");
        if (String(row.status) === "cancelled") throw new FloorError("A cancelled order cannot be changed");
        if (session.locationId && row.locationId && String(row.locationId) !== session.locationId) {
          throw new FloorError("That order is not at your branch");
        }
        await appendLinesLocked(
          conn,
          session.tenantId,
          row,
          lines,
          row.locationId ? String(row.locationId) : session.locationId,
          false,
        );
      });
      const order = await readOrder(session.tenantId, data.id);
      if (!order) return { ok: false as const, error: "Order not found" };
      return { ok: true as const, order };
    } catch (err) {
      return fail(err);
    }
  });

/**
 * Runs after a bill becomes fully paid. When every open order on that table is
 * paid, served orders are closed, the table is freed and the next waiting
 * guest is called (WhatsApp plus the waiting screen). An order the kitchen is
 * still cooking keeps the table until it is served or completed.
 */
async function settleTableIfPaid(tenantId: string, orderId: string): Promise<void> {
  try {
    const result = await withTransaction(async (conn) => {
      const orderRows = await conn.query(
        "SELECT tableId FROM RestaurantOrder WHERE tenantId = ? AND id = ? LIMIT 1",
        [tenantId, orderId],
      );
      const tableId = orderRows?.[0]?.tableId ? String(orderRows[0].tableId) : "";
      if (!tableId) return null;
      const tableRows = await conn.query(
        "SELECT id, name FROM RestaurantTable WHERE tenantId = ? AND id = ? LIMIT 1 FOR UPDATE",
        [tenantId, tableId],
      );
      const table = tableRows?.[0];
      if (!table) return null;
      const open = (await conn.query(
        `SELECT id, status, paymentStatus FROM RestaurantOrder
          WHERE tenantId = ? AND tableId = ? AND status IN (${ACTIVE_SQL})
          FOR UPDATE`,
        [tenantId, tableId, ...ACTIVE_ORDER_STATUSES],
      )) as { id: unknown; status: unknown; paymentStatus: unknown }[];
      if (open.some((row) => String(row.paymentStatus) !== "paid")) return null;
      let cooking = 0;
      for (const row of open) {
        const from = String(row.status) as OrderStatus;
        if (!canMoveOrder(from, "completed")) {
          cooking += 1;
          continue;
        }
        await conn.query(
          `UPDATE RestaurantOrder SET status = 'completed', completedAt = NOW()
            WHERE tenantId = ? AND id = ? AND status = ?`,
          [tenantId, String(row.id), from],
        );
      }
      // Paid in full: the line guest is done even if a dish is still cooking.
      if (cooking > 0) return { tableId, tableName: String(table.name || "A table"), freed: false };
      await conn.query(
        "UPDATE RestaurantTable SET floorStatus = 'available' WHERE tenantId = ? AND id = ? AND floorStatus = 'occupied'",
        [tenantId, tableId],
      );
      return { tableId, tableName: String(table.name || "A table"), freed: true };
    });
    if (!result) return;
    const { completeTableGuests, seatNextGuest } = await import("./restaurant-wait.impl");
    await completeTableGuests(tenantId, result.tableId);
    if (!result.freed) return;
    const called = await seatNextGuest(tenantId);
    await notice(
      tenantId,
      called
        ? `${result.tableName} is paid and free. The next guest was called.`
        : `${result.tableName} is paid and free.`,
      called ? "Waiting Area" : "Tables",
    );
  } catch (err) {
    console.error("[restaurant-ops] table was not freed", err instanceof Error ? err.message : err);
  }
}

async function releaseTable(
  conn: { query: (sql: string, params?: unknown[]) => Promise<any> },
  tenantId: string,
  tableId: string | null,
  orderId: string,
) {
  if (!tableId) return;
  const rows = await conn.query(
    `SELECT COUNT(*) AS total FROM RestaurantOrder
     WHERE tenantId = ? AND tableId = ? AND id <> ? AND status IN (${ACTIVE_SQL})`,
    [tenantId, tableId, orderId, ...ACTIVE_ORDER_STATUSES],
  );
  if (asNumber(rows?.[0]?.total) > 0) return;
  await conn.query(
    "UPDATE RestaurantTable SET floorStatus = 'available' WHERE tenantId = ? AND id = ? AND floorStatus = 'occupied'",
    [tenantId, tableId],
  );
}

/** Moves an order and runs the same guest texts and table follow-up as the dashboard. */
export const moveFloorOrderStatus = createServerOnlyFn(async (
  tenantId: string,
  data: { id: string; status: string; reason: string },
): Promise<{ ok: true } | { ok: false; error: string; soldOut?: string[] }> => {
  try {
    if (!isOrderStatus(data.status)) return { ok: false, error: "Unknown status" };
    const next = data.status;
    const moved = await withTransaction(async (conn) => {
      const rows = await conn.query(
        "SELECT * FROM RestaurantOrder WHERE tenantId = ? AND id = ? LIMIT 1 FOR UPDATE",
        [tenantId, data.id],
      );
      const row = rows?.[0];
      if (!row) throw new FloorError("Order not found");
        const from = String(row.status) as OrderStatus;
        if (!canMoveOrder(from, next)) throw new FloorError("That status move is not allowed");
        if (next === "cancelled" && !data.reason)
          throw new FloorError("Type a reason for the cancellation");
        const sets = ["status = ?"];
        const params: unknown[] = [next];
        if (next === "accepted" || next === "preparing")
          sets.push("acceptedAt = COALESCE(acceptedAt, NOW())");
        if (next === "ready") sets.push("readyAt = NOW()");
        if (next === "served") sets.push("servedAt = NOW()");
        if (next === "completed") sets.push("completedAt = NOW()");
        if (next === "cancelled") {
          sets.push("cancelledAt = NOW()");
          sets.push("cancelReason = ?");
          params.push(data.reason);
        }
        params.push(tenantId, data.id);
        await conn.query(
          `UPDATE RestaurantOrder SET ${sets.join(", ")} WHERE tenantId = ? AND id = ?`,
          params,
        );
        if (next === "completed" || next === "cancelled") {
          await releaseTable(
            conn,
            tenantId,
            row.tableId ? String(row.tableId) : null,
            String(row.id),
          );
        }
        const lineRows = await conn.query(
          "SELECT quantity, name, lineTotalMinor FROM RestaurantOrderLine WHERE orderId = ?",
          [data.id],
        );
        return {
          from,
          order: {
            id: String(row.id),
            orderNo: asNumber(row.orderNo),
            trackingToken: String(row.trackingToken),
            status: next,
            lines: (lineRows || []).map((line: any) => ({
              quantity: asNumber(line.quantity),
              name: String(line.name),
              lineTotalMinor: asNumber(line.lineTotalMinor ?? line.quantity),
            })),
            totalMinor: asNumber(row.totalMinor),
            tableName: tableDisplay(row.tableName, row.service),
            service: String(row.service || "dine_in"),
            guestName: String(row.guestName || ""),
            guestPhone: String(row.guestPhone || ""),
            reason: data.reason,
          } satisfies PlacedOrder & { reason: string },
          tableId: row.tableId ? String(row.tableId) : null,
        };
      });
      const event = guestEventForMove(moved.from, next);
      if (event) await notifyOrder(tenantId, moved.order, event, data.reason);
      if (next === "served") await settleTableIfPaid(tenantId, data.id);
      if ((next === "completed" || next === "cancelled") && moved.tableId) {
        const still = await queryOne<any>(
          `SELECT COUNT(*) AS total FROM RestaurantOrder
            WHERE tenantId = ? AND tableId = ? AND status IN (${ACTIVE_SQL})`,
          [tenantId, moved.tableId, ...ACTIVE_ORDER_STATUSES],
        );
        if (asNumber(still?.total) === 0) {
          const { completeTableGuests, seatNextGuest } = await import("./restaurant-wait.impl");
          if (next === "completed") await completeTableGuests(tenantId, moved.tableId);
          await seatNextGuest(tenantId);
        }
      }
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
});

export const setOrderStatusServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; status?: string; reason?: string }) => ({
    id: String(data?.id ?? ""),
    status: String(data?.status ?? ""),
    reason: clip(data?.reason, 300),
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("orders.write");
      return await moveFloorOrderStatus(session.tenantId, data);
    } catch (err) {
      return fail(err);
    }
  });

/** Same payment rules as the dashboard, for the staff app bearer token. */
export const recordOrderPaymentForTenant = createServerOnlyFn(async (
  tenantId: string,
  input: { id: string; method: string; amount: unknown; reference: string },
) => {
  if (!PAYMENT_METHODS.includes(input.method as PaymentMethod))
    return { ok: false as const, error: "Unknown payment method" };
  const amount = majorToMinor(input.amount);
  if (amount == null || amount <= 0)
    return { ok: false as const, error: "Enter an amount greater than zero" };
  let becamePaid = false;
  try {
    await withTransaction(async (conn) => {
        const rows = await conn.query(
          "SELECT * FROM RestaurantOrder WHERE tenantId = ? AND id = ? LIMIT 1 FOR UPDATE",
          [tenantId, input.id],
        );
        const row = rows?.[0];
        if (!row) throw new FloorError("Order not found");
        if (row.status === "cancelled") throw new FloorError("A cancelled order cannot be paid");
        const due = balanceMinor(asNumber(row.totalMinor), asNumber(row.paidMinor));
        if (due <= 0) throw new FloorError("This bill has no balance");
        if (amount > due) throw new FloorError("The amount is more than the balance");
        const settings = mapSettings(
          (
            await conn.query("SELECT * FROM RestaurantOpsSettings WHERE tenantId = ? LIMIT 1", [
              tenantId,
            ])
          )?.[0],
        );
        if (!settings.methods.includes(input.method as PaymentMethod)) {
          throw new FloorError("That payment method is turned off");
        }
        const priorRows = await conn.query(
          `SELECT reference, createdAt FROM RestaurantOrderPayment
           WHERE orderId = ? AND tenantId = ? AND method = ? AND amountMinor = ? AND reference = ? AND refunded = 0
           ORDER BY createdAt DESC LIMIT 1`,
          [input.id, tenantId, input.method, amount, input.reference],
        );
        const prior = priorRows?.[0];
        const block = duplicatePaymentBlock(
          prior
            ? {
                reference: String(prior.reference || ""),
                ageMs: Date.now() - new Date(prior.createdAt).getTime(),
              }
            : null,
        );
        if (block) throw new FloorError(block);
        await conn.query(
          `INSERT INTO RestaurantOrderPayment (id, orderId, tenantId, method, amountMinor, reference, refunded, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, 0, NOW())`,
          [randomUUID(), input.id, tenantId, input.method, amount, input.reference],
        );
        const paid = asNumber(row.paidMinor) + amount;
        const refunds = await conn.query(
          "SELECT COUNT(*) AS total FROM RestaurantOrderPayment WHERE orderId = ? AND refunded = 1",
          [input.id],
        );
        const status = paymentStatusFrom(
          asNumber(row.totalMinor),
          paid,
          asNumber(refunds?.[0]?.total) > 0,
        );
        await conn.query(
          "UPDATE RestaurantOrder SET paidMinor = ?, paymentStatus = ? WHERE tenantId = ? AND id = ?",
          [paid, status, tenantId, input.id],
        );
        if (status === "paid") becamePaid = true;
      });
      if (becamePaid) {
        await ensureOrderColumns();
        await execute(
          "UPDATE RestaurantOrder SET billedAt = COALESCE(billedAt, NOW()) WHERE tenantId = ? AND id = ?",
          [tenantId, input.id],
        );
        await settleTableIfPaid(tenantId, input.id);
        await notifyPaidBill(tenantId, input.id);
      }
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
  },
);

export const recordOrderPaymentServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; method?: string; amount?: unknown; reference?: string }) => ({
    id: String(data?.id ?? ""),
    method: String(data?.method ?? ""),
    amount: data?.amount,
    reference: clip(data?.reference, 80),
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("payments.record");
      return await recordOrderPaymentForTenant(session.tenantId, data);
    } catch (err) {
      return fail(err);
    }
  });

export const refundOrderPaymentServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; paymentId?: string }) => ({
    id: String(data?.id ?? ""),
    paymentId: String(data?.paymentId ?? ""),
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("payments.refund");
      await withTransaction(async (conn) => {
        const rows = await conn.query(
          "SELECT * FROM RestaurantOrder WHERE tenantId = ? AND id = ? LIMIT 1 FOR UPDATE",
          [session.tenantId, data.id],
        );
        const order = rows?.[0];
        if (!order) throw new FloorError("Order not found");
        const payments = await conn.query(
          "SELECT * FROM RestaurantOrderPayment WHERE orderId = ? AND tenantId = ? AND id = ? LIMIT 1 FOR UPDATE",
          [data.id, session.tenantId, data.paymentId],
        );
        const payment = payments?.[0];
        if (!payment) throw new FloorError("Payment not found");
        if (asNumber(payment.refunded) === 1)
          throw new FloorError("That payment is already refunded");
        await conn.query(
          "UPDATE RestaurantOrderPayment SET refunded = 1 WHERE id = ? AND tenantId = ?",
          [data.paymentId, session.tenantId],
        );
        const paid = Math.max(0, asNumber(order.paidMinor) - asNumber(payment.amountMinor));
        const status = paymentStatusFrom(asNumber(order.totalMinor), paid, true);
        await conn.query(
          "UPDATE RestaurantOrder SET paidMinor = ?, paymentStatus = ? WHERE tenantId = ? AND id = ?",
          [paid, status, session.tenantId, data.id],
        );
      });
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
  });

export const setOrderDiscountServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; amount?: unknown }) => ({
    id: String(data?.id ?? ""),
    amount: data?.amount,
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("payments.record");
      const discount = majorToMinor(data.amount);
      if (discount == null) return { ok: false as const, error: "Enter a discount amount" };
      await withTransaction(async (conn) => {
        const rows = await conn.query(
          "SELECT * FROM RestaurantOrder WHERE tenantId = ? AND id = ? LIMIT 1 FOR UPDATE",
          [session.tenantId, data.id],
        );
        const row = rows?.[0];
        if (!row) throw new FloorError("Order not found");
        if (row.status === "cancelled")
          throw new FloorError("A cancelled order cannot be discounted");
        const before =
          asNumber(row.subtotalMinor) + asNumber(row.serviceMinor) + asNumber(row.taxMinor);
        const applied = Math.min(before, discount);
        const total = before - applied;
        const refunds = await conn.query(
          "SELECT COUNT(*) AS total FROM RestaurantOrderPayment WHERE orderId = ? AND refunded = 1",
          [data.id],
        );
        const status = paymentStatusFrom(
          total,
          asNumber(row.paidMinor),
          asNumber(refunds?.[0]?.total) > 0,
        );
        await conn.query(
          "UPDATE RestaurantOrder SET discountMinor = ?, totalMinor = ?, paymentStatus = ? WHERE tenantId = ? AND id = ?",
          [applied, total, status, session.tenantId, data.id],
        );
      });
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
  });

/**
 * Deletes bills for good: the orders, their dish lines, payments and
 * feedback. Staff requests keep their row but lose the link. A table held
 * only by a deleted order is freed, and the next waiting guest is called.
 */
export const deleteOrdersServerFn = createServerFn({ method: "POST" })
  .validator((data: { ids?: unknown }) => ({
    ids: Array.isArray(data?.ids)
      ? [...new Set(data.ids.map((id) => String(id ?? "").trim()).filter(Boolean))].slice(0, 100)
      : [],
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("payments.refund");
      if (data.ids.length === 0) return { ok: false as const, error: "Choose at least one bill" };
      const scope = scopeSql(session, "locationId");
      const marks = data.ids.map(() => "?").join(", ");
      const freedTables: string[] = [];
      const deleted = await withTransaction(async (conn) => {
        const rows = (await conn.query(
          `SELECT id, tableId FROM RestaurantOrder
            WHERE tenantId = ? ${scope.sql} AND id IN (${marks}) FOR UPDATE`,
          [session.tenantId, ...scope.params, ...data.ids],
        )) as { id: unknown; tableId: unknown }[];
        if (!rows.length) return 0;
        const ids = rows.map((row) => String(row.id));
        const idMarks = ids.map(() => "?").join(", ");
        await conn.query(`DELETE FROM RestaurantOrderLine WHERE orderId IN (${idMarks})`, ids);
        await conn.query(
          `DELETE FROM RestaurantOrderPayment WHERE tenantId = ? AND orderId IN (${idMarks})`,
          [session.tenantId, ...ids],
        );
        await conn.query(`DELETE FROM RestaurantOrderFeedback WHERE orderId IN (${idMarks})`, ids);
        try {
          await conn.query(
            `UPDATE RestaurantStaffRequest SET orderId = NULL WHERE tenantId = ? AND orderId IN (${idMarks})`,
            [session.tenantId, ...ids],
          );
          await conn.query(
            `DELETE FROM RestaurantFloorNotice WHERE tenantId = ? AND body IN (${idMarks})`,
            [session.tenantId, ...ids],
          );
        } catch {
          /* optional tables on an older database */
        }
        await conn.query(`DELETE FROM RestaurantOrder WHERE tenantId = ? AND id IN (${idMarks})`, [
          session.tenantId,
          ...ids,
        ]);
        const tableIds = [...new Set(rows.map((row) => (row.tableId ? String(row.tableId) : "")).filter(Boolean))];
        for (const tableId of tableIds) {
          const still = await conn.query(
            `SELECT COUNT(*) AS total FROM RestaurantOrder WHERE tenantId = ? AND tableId = ? AND status IN (${ACTIVE_SQL})`,
            [session.tenantId, tableId, ...ACTIVE_ORDER_STATUSES],
          );
          if (asNumber(still?.[0]?.total) > 0) continue;
          const released = await conn.query(
            "UPDATE RestaurantTable SET floorStatus = 'available' WHERE tenantId = ? AND id = ? AND floorStatus = 'occupied'",
            [session.tenantId, tableId],
          );
          if (released?.affectedRows) freedTables.push(tableId);
        }
        return ids.length;
      });
      if (deleted === 0) return { ok: false as const, error: "Those bills were not found" };
      let called = false;
      if (freedTables.length) {
        const { completeTableGuests, seatNextGuest } = await import("./restaurant-wait.impl");
        for (const tableId of freedTables) await completeTableGuests(session.tenantId, tableId);
        called = await seatNextGuest(session.tenantId);
      }
      return { ok: true as const, deleted, called };
    } catch (err) {
      return fail(err);
    }
  });

export const listFloorTablesServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("tables.read");
    const scope = scopeSql(session, "t.locationId");
    const rows = await query<any>(
      `SELECT t.id, t.name, t.area, t.seatCapacity, t.state, t.floorStatus, t.qrToken, t.locationId,
              (SELECT COUNT(*) FROM RestaurantOrder o
                WHERE o.tenantId COLLATE utf8mb4_unicode_ci = t.tenantId COLLATE utf8mb4_unicode_ci
                  AND o.tableId = t.id AND o.status IN (${ACTIVE_SQL})) AS activeOrders,
              (SELECT COALESCE(SUM(GREATEST(o.totalMinor - o.paidMinor, 0)), 0) FROM RestaurantOrder o
                WHERE o.tenantId COLLATE utf8mb4_unicode_ci = t.tenantId COLLATE utf8mb4_unicode_ci
                  AND o.tableId = t.id AND o.status IN (${ACTIVE_SQL})) AS openMinor
       FROM RestaurantTable t
       WHERE t.tenantId = ? ${scope.sql}
       ORDER BY t.displayOrder, t.name`,
      [...ACTIVE_ORDER_STATUSES, ...ACTIVE_ORDER_STATUSES, session.tenantId, ...scope.params],
    );
    return {
      ok: true as const,
      tables: rows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        area: String(row.area || ""),
        seats: asNumber(row.seatCapacity),
        state: String(row.state || "active"),
        floorStatus: String(row.floorStatus || "available"),
        activeOrders: asNumber(row.activeOrders),
        openMinor: asNumber(row.openMinor),
      })),
    };
  } catch (err) {
    return fail(err);
  }
});

export const saveFloorTableServerFn = createServerFn({ method: "POST" })
  .validator((data: Record<string, unknown>) => data ?? {})
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("tables.write");
      const name = clip(data.name, 40);
      if (!name) return { ok: false as const, error: "Type a table name" };
      const area = clip(data.area, 30) || "Main";
      const seats = Number(data.seats);
      if (!Number.isInteger(seats) || seats < 1 || seats > 100) {
        return { ok: false as const, error: "Seats must be from 1 to 100" };
      }
      const active = data.active === false ? "inactive" : "active";
      const locationId = session.locationId;
      if (data.id) {
        const result = await execute(
          `UPDATE RestaurantTable SET name = ?, area = ?, seatCapacity = ?, state = ?
           WHERE tenantId = ? AND id = ?`,
          [name, area, seats, active, session.tenantId, String(data.id)],
        );
        if (result.affectedRows === 0) return { ok: false as const, error: "Table not found" };
        return { ok: true as const };
      }
      const id = randomUUID();
      try {
        await execute(
          `INSERT INTO RestaurantTable
            (id, tenantId, locationId, name, seatCapacity, area, displayOrder, state, qrToken, floorStatus, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 'available', NOW())`,
          [id, session.tenantId, locationId, name, seats, area, active, token()],
        );
      } catch (err) {
        if (isDup(err))
          return { ok: false as const, error: "A table with that name already exists" };
        throw err;
      }
      return { ok: true as const, id };
    } catch (err) {
      return fail(err);
    }
  });

export const bulkCreateFloorTablesServerFn = createServerFn({ method: "POST" })
  .validator(
    (data: { prefix?: string; from?: number; to?: number; area?: string; seats?: number }) =>
      data ?? {},
  )
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("tables.write");
      const prefix = clip(data.prefix, 20) || "Table";
      const from = Number(data.from);
      const to = Number(data.to);
      const seats = Number(data.seats ?? 4);
      if (!Number.isInteger(from) || !Number.isInteger(to) || to < from || to - from > 99) {
        return { ok: false as const, error: "Use a from–to range of at most 100 tables" };
      }
      if (!Number.isInteger(seats) || seats < 1 || seats > 100) {
        return { ok: false as const, error: "Seats must be from 1 to 100" };
      }
      const area = clip(data.area, 30) || "Main";
      let created = 0;
      let skipped = 0;
      for (let n = from; n <= to; n += 1) {
        const name = `${prefix} ${n}`.trim().slice(0, 40);
        try {
          await execute(
            `INSERT INTO RestaurantTable
              (id, tenantId, locationId, name, seatCapacity, area, displayOrder, state, qrToken, floorStatus, createdAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, 'available', NOW())`,
            [randomUUID(), session.tenantId, session.locationId, name, seats, area, n, token()],
          );
          created += 1;
        } catch (err) {
          if (!isDup(err)) throw err;
          skipped += 1;
        }
      }
      return { ok: true as const, created, skipped };
    } catch (err) {
      return fail(err);
    }
  });

/** Changes a table's floor status or on/off switch, then calls the next waiting guest when it becomes free. */
export const setFloorTableState = createServerOnlyFn(async (
  tenantId: string,
  data: { id: string; status: string; hidden?: boolean },
  options?: { role?: string; locationId?: string | null },
): Promise<{ ok: true; called: boolean } | { ok: false; error: string; soldOut?: string[] }> => {
  try {
    const locationId = options?.locationId || "";
    const scopeSqlText = locationId ? " AND locationId = ?" : "";
    const scopeParams = locationId ? [locationId] : [];
    const table = await queryOne<any>(
      `SELECT id, state, floorStatus FROM RestaurantTable WHERE tenantId = ? AND id = ? ${scopeSqlText} LIMIT 1`,
      [tenantId, data.id, ...scopeParams],
    );
    if (!table) return { ok: false, error: "Table not found" };
    if (data.hidden != null) {
      if (data.hidden) {
        const open = await queryOne<any>(
          `SELECT COUNT(*) AS total FROM RestaurantOrder WHERE tenantId = ? AND tableId = ? AND status IN (${ACTIVE_SQL})`,
          [tenantId, data.id, ...ACTIVE_ORDER_STATUSES],
        );
        if (asNumber(open?.total) > 0) {
          return {
            ok: false,
            error: "This table has an open order. Close or move it before turning the table off.",
          };
        }
      }
      await execute("UPDATE RestaurantTable SET state = ? WHERE tenantId = ? AND id = ?", [
        data.hidden ? "inactive" : "active",
        tenantId,
        data.id,
      ]);
    }
    let freed = false;
    if (data.status) {
      if (!["available", "occupied", "reserved", "cleaning"].includes(data.status)) {
        return { ok: false, error: "Unknown table status" };
      }
      if (options?.role && !floorAllows(options.role, "tables.status")) {
        return { ok: false, error: "You cannot do that on this login" };
      }
      await execute("UPDATE RestaurantTable SET floorStatus = ? WHERE tenantId = ? AND id = ?", [
        data.status,
        tenantId,
        data.id,
      ]);
      await ensureOrderColumns();
      await execute(
        "UPDATE RestaurantTable SET scanAt = NULL, idleWaitUntil = NULL WHERE tenantId = ? AND id = ?",
        [tenantId, data.id],
      );
      freed = data.status === "available" && String(table.floorStatus) !== "available";
    }
    let called = false;
    if (freed || (data.hidden === false && String(table.floorStatus) === "available")) {
      const { seatNextGuest } = await import("./restaurant-wait.impl");
      called = await seatNextGuest(tenantId);
    }
    return { ok: true, called };
  } catch (err) {
    return fail(err);
  }
});

export const setFloorTableStatusServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; status?: string; hidden?: boolean }) => ({
    id: String(data?.id ?? ""),
    status: String(data?.status ?? ""),
    hidden: data?.hidden,
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor(data.hidden == null ? "tables.status" : "tables.write");
      return await setFloorTableState(session.tenantId, data, {
        role: session.role,
        locationId: session.locationId,
      });
    } catch (err) {
      return fail(err);
    }
  });

const IDLE_ALERT_MINUTES = 15;
const IDLE_WAIT_MINUTES = 10;

/** Tables where a guest opened the QR 15+ minutes ago and has not ordered. */
export const listIdleTablesServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("tables.status");
    await ensureOrderColumns();
    const scope = scopeSql(session, "t.locationId");
    const rows = await query<any>(
      `SELECT t.id, t.name, t.area, t.scanAt, TIMESTAMPDIFF(MINUTE, t.scanAt, NOW()) AS idleMinutes
         FROM RestaurantTable t
        WHERE t.tenantId = ? ${scope.sql}
          AND t.state = 'active' AND t.floorStatus = 'occupied'
          AND t.scanAt IS NOT NULL
          AND t.scanAt <= NOW() - INTERVAL ${IDLE_ALERT_MINUTES} MINUTE
          AND t.scanAt >= NOW() - INTERVAL 6 HOUR
          AND (t.idleWaitUntil IS NULL OR t.idleWaitUntil <= NOW())
        ORDER BY t.scanAt ASC
        LIMIT 20`,
      [session.tenantId, ...scope.params],
    );
    const tables = [];
    for (const row of rows) {
      const orders = await queryOne<any>(SITTING_ORDER_SQL, [
        session.tenantId,
        String(row.id),
        ...ACTIVE_ORDER_STATUSES,
        row.scanAt,
      ]);
      if (asNumber(orders?.total) > 0) continue;
      tables.push({
        id: String(row.id),
        name: String(row.name || ""),
        area: String(row.area || ""),
        idleMinutes: asNumber(row.idleMinutes),
        scanAt: iso(row.scanAt),
      });
    }
    return { ok: true as const, tables };
  } catch (err) {
    return fail(err);
  }
});

/** Staff answer the no-order alert: give the guest more time, or free the table. */
export const resolveIdleTableServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; action?: string }) => ({
    id: String(data?.id ?? ""),
    action: data?.action === "free" ? ("free" as const) : ("wait" as const),
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("tables.status");
      await ensureOrderColumns();
      const scope = scopeSql(session, "locationId");
      const table = await queryOne<any>(
        `SELECT id, name, floorStatus FROM RestaurantTable WHERE tenantId = ? AND id = ? ${scope.sql} LIMIT 1`,
        [session.tenantId, data.id, ...scope.params],
      );
      if (!table) return { ok: false as const, error: "Table not found" };
      if (data.action === "wait") {
        await execute(
          `UPDATE RestaurantTable SET idleWaitUntil = NOW() + INTERVAL ${IDLE_WAIT_MINUTES} MINUTE
            WHERE tenantId = ? AND id = ?`,
          [session.tenantId, data.id],
        );
        return { ok: true as const, called: false };
      }
      const open = await queryOne<any>(
        `SELECT COUNT(*) AS total FROM RestaurantOrder WHERE tenantId = ? AND tableId = ? AND status IN (${ACTIVE_SQL})`,
        [session.tenantId, data.id, ...ACTIVE_ORDER_STATUSES],
      );
      if (asNumber(open?.total) > 0) {
        return { ok: false as const, error: "The guest has just ordered, so the table stays occupied." };
      }
      await execute(
        `UPDATE RestaurantTable SET floorStatus = 'available', scanAt = NULL, idleWaitUntil = NULL
          WHERE tenantId = ? AND id = ?`,
        [session.tenantId, data.id],
      );
      // The guest from the line left, so they are done; then the next guest is called.
      const { completeTableGuests, seatNextGuest } = await import("./restaurant-wait.impl");
      await completeTableGuests(session.tenantId, String(table.id));
      const called = await seatNextGuest(session.tenantId);
      return { ok: true as const, called };
    } catch (err) {
      return fail(err);
    }
  });

export const addFloorTableForTenant = createServerOnlyFn(async (
  tenantId: string,
  input: { name: string; seats: number; area: string },
): Promise<{ ok: true; id: string } | { ok: false; error: string; soldOut?: string[] }> => {
  try {
    const name = clip(input.name, 40).trim();
    if (!name) return { ok: false, error: "Enter a table name" };
    const seats = Number(input.seats);
    if (!Number.isInteger(seats) || seats < 1 || seats > 100) {
      return { ok: false, error: "Seats must be from 1 to 100" };
    }
    const area = clip(input.area, 30).trim() || "Main";
    const id = randomUUID();
    try {
      await execute(
        `INSERT INTO RestaurantTable
          (id, tenantId, locationId, name, seatCapacity, area, displayOrder, state, qrToken, floorStatus, createdAt)
         VALUES (?, ?, NULL, ?, ?, ?, 0, 'active', ?, 'available', NOW())`,
        [id, tenantId, name, seats, area, token()],
      );
    } catch (err) {
      if (isDup(err)) return { ok: false, error: "A table with that name already exists" };
      throw err;
    }
    return { ok: true, id };
  } catch (err) {
    return fail(err);
  }
});

export const deleteFloorTableForTenant = createServerOnlyFn(async (
  tenantId: string,
  id: string,
): Promise<{ ok: true } | { ok: false; error: string; soldOut?: string[] }> => {
  try {
    const active = await queryOne<any>(
      `SELECT COUNT(*) AS total FROM RestaurantOrder WHERE tenantId = ? AND tableId = ? AND status IN (${ACTIVE_SQL})`,
      [tenantId, id, ...ACTIVE_ORDER_STATUSES],
    );
    if (asNumber(active?.total) > 0) return { ok: false, error: "This table still has an open order" };
    const booking = await queryOne<any>(
      `SELECT COUNT(*) AS total FROM Appointment
       WHERE tenantId = ? AND tableId = ? AND dateTime > ? AND status IN ('Pending','Confirmed','Seated','Completed')`,
      [tenantId, id, new Date()],
    );
    if (asNumber(booking?.total) > 0) {
      return { ok: false, error: "This table has an upcoming reservation" };
    }
    const result = await execute("DELETE FROM RestaurantTable WHERE tenantId = ? AND id = ?", [tenantId, id]);
    if (result.affectedRows === 0) return { ok: false, error: "Table not found" };
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
});

export const deleteFloorTableServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string }) => ({ id: String(data?.id ?? "") }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("tables.write");
      return await deleteFloorTableForTenant(session.tenantId, data.id);
    } catch (err) {
      return fail(err);
    }
  });

async function ensureQr(
  tenantId: string,
  tableId: string,
  current: string | null,
): Promise<string> {
  if (current) return current;
  const saved = await claimQrToken({
    read: async () => {
      const row = await queryOne<{ qrToken: string | null }>(
        "SELECT qrToken FROM RestaurantTable WHERE tenantId = ? AND id = ? LIMIT 1",
        [tenantId, tableId],
      );
      return row?.qrToken ? String(row.qrToken) : null;
    },
    writeIfEmpty: async (proposed) => {
      try {
        const result = await execute(
          "UPDATE RestaurantTable SET qrToken = ? WHERE tenantId = ? AND id = ? AND qrToken IS NULL",
          [proposed, tenantId, tableId],
        );
        return result.affectedRows > 0;
      } catch (err) {
        if (isDup(err)) return false;
        throw err;
      }
    },
    propose: () => token(),
  });
  if (!saved) throw new FloorError("Could not assign a table code");
  return saved;
}

const publicHits = new Map<string, number[]>();

/** Limits guest orders and table calls by the public table token. Staff orders do not call this. */
function publicLimitError(kind: "order" | "request", ...rawTokens: unknown[]): string | null {
  const key = rawTokens.map((value) => cleanToken(value)).find((value): value is string => !!value);
  if (!key) return null;
  const cap = kind === "order" ? PUBLIC_ORDER_LIMIT : PUBLIC_REQUEST_LIMIT;
  const bucket = `${kind}:${key}`;
  const decision = takeRateLimit(publicHits.get(bucket) ?? [], Date.now(), cap.max, cap.windowMs);
  publicHits.set(bucket, decision.hits);
  if (decision.allowed) return null;
  return kind === "order"
    ? "Too many orders from this table. Please wait a few minutes."
    : "Too many requests from this table. Please wait a few minutes.";
}

export const listQrCodesServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("qr.read");
    const scope = scopeSql(session, "locationId");
    const profile = await restaurantProfile(session.tenantId);
    const rows = await query<any>(
      `SELECT id, name, area, qrToken FROM RestaurantTable
       WHERE tenantId = ? ${scope.sql} AND state = 'active' ORDER BY displayOrder, name`,
      [session.tenantId, ...scope.params],
    );
    const origin = publicOrigin();
    const codes = [];
    for (const row of rows) {
      const qr = await ensureQr(
        session.tenantId,
        String(row.id),
        row.qrToken ? String(row.qrToken) : null,
      );
      codes.push({
        id: String(row.id),
        name: String(row.name),
        area: String(row.area || ""),
        url: `${origin}/dine/${qr}`,
      });
    }
    // For the standee: the same network guests are shown, and the bill logo.
    const settings = await loadSettings(session.tenantId);
    const bill = await queryOne<any>(
      "SELECT logo FROM RestaurantBillProfile WHERE tenantId = ? LIMIT 1",
      [session.tenantId],
    );
    const wifi =
      settings.wifiEnabled && settings.wifiSsid
        ? {
            ssid: settings.wifiSsid,
            security: settings.wifiSecurity,
            password: settings.wifiSecurity === "open" ? "" : settings.wifiPassword,
          }
        : null;
    return {
      ok: true as const,
      restaurantName: profile.name,
      codes,
      wifi,
      logo: String(bill?.logo || ""),
    };
  } catch (err) {
    return fail(err);
  }
});

export const rotateQrTokenServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string }) => ({ id: String(data?.id ?? "") }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("qr.rotate");
      const next = token();
      const result = await execute(
        "UPDATE RestaurantTable SET qrToken = ? WHERE tenantId = ? AND id = ?",
        [next, session.tenantId, data.id],
      );
      if (result.affectedRows === 0) return { ok: false as const, error: "Table not found" };
      return { ok: true as const, url: `${publicOrigin()}/dine/${next}` };
    } catch (err) {
      return fail(err);
    }
  });

export const listStaffRequestsServerFn = createServerFn({ method: "POST" })
  .validator((data: { view?: string }) => ({ view: String(data?.view ?? "open") }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("requests.read");
      const scope = scopeSql(session, "r.locationId");
      const params: unknown[] = [session.tenantId, ...scope.params];
      if (data.view !== "open") params.push(new Date(Date.now() - 7 * 86400000));
      const rows = await query<any>(
        `SELECT r.*, o.guestName, o.guestPhone, o.orderNo, s.name AS assigneeName
         FROM RestaurantStaffRequest r
         LEFT JOIN RestaurantOrder o
           ON o.id = r.orderId
          AND o.tenantId COLLATE utf8mb4_unicode_ci = r.tenantId COLLATE utf8mb4_unicode_ci
         LEFT JOIN SubUser s
           ON s.id = r.assigneeId
          AND s.tenantId COLLATE utf8mb4_unicode_ci = r.tenantId COLLATE utf8mb4_unicode_ci
         WHERE r.tenantId = ? ${scope.sql}
         ${data.view === "open" ? "AND r.status IN ('open','acknowledged')" : "AND r.createdAt >= ?"}
         ORDER BY r.createdAt ASC LIMIT 300`,
        params,
      ).catch(async (err) => {
        if (!/unknown column/i.test(err instanceof Error ? err.message : String(err))) throw err;
        return query<any>(
          `SELECT r.*, o.guestName, o.guestPhone, o.orderNo
           FROM RestaurantStaffRequest r
           LEFT JOIN RestaurantOrder o
             ON o.id = r.orderId
            AND o.tenantId COLLATE utf8mb4_unicode_ci = r.tenantId COLLATE utf8mb4_unicode_ci
           WHERE r.tenantId = ? ${scope.sql}
           ${data.view === "open" ? "AND r.status IN ('open','acknowledged')" : "AND r.createdAt >= ?"}
           ORDER BY r.createdAt ASC LIMIT 300`,
          params,
        );
      });
      return {
        ok: true as const,
        requests: rows.map((row) => ({
          id: String(row.id),
          tableName: String(row.tableName || "Table"),
          type: String(row.requestType),
          note: String(row.note || ""),
          status: String(row.status),
          createdAt: iso(row.createdAt),
          guestName: String(row.guestName || ""),
          guestPhone: String(row.guestPhone || ""),
          orderNo: row.orderNo == null ? null : asNumber(row.orderNo),
          assigneeId: row.assigneeId ? String(row.assigneeId) : "",
          assigneeName: row.assigneeName ? String(row.assigneeName) : "",
        })),
      };
    } catch (err) {
      return fail(err);
    }
  });

export const setStaffRequestStatusServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; status?: string }) => ({
    id: String(data?.id ?? ""),
    status: String(data?.status ?? ""),
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("requests.resolveOne");
      if (data.status !== "acknowledged" && data.status !== "resolved") {
        return { ok: false as const, error: "Unknown request status" };
      }
      const column = data.status === "acknowledged" ? "acknowledgedAt" : "resolvedAt";
      const result = await execute(
        `UPDATE RestaurantStaffRequest SET status = ?, ${column} = NOW() WHERE tenantId = ? AND id = ? AND status <> 'resolved'`,
        [data.status, session.tenantId, data.id],
      );
      if (result.affectedRows === 0) return { ok: false as const, error: "Request not found" };
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
  });

export const resolveAllStaffRequestsServerFn = createServerFn({ method: "POST" }).handler(
  async () => {
    try {
      const session = await requireFloor("requests.resolveAll");
      await execute(
        `UPDATE RestaurantStaffRequest SET status = 'resolved', resolvedAt = NOW()
       WHERE tenantId = ? AND status IN ('open','acknowledged')`,
        [session.tenantId],
      );
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
  },
);

export const listMenuOpsServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("menu.read");
    const locationId = session.locationId;
    const categories = await query<any>(
      `SELECT id, name, description, displayOrder, showOnQr FROM RestaurantMenuCategory
       WHERE tenantId = ? AND locationId <=> ? ORDER BY displayOrder, name`,
      [session.tenantId, locationId],
    );
    const dishes = await query<any>(
      `${DISH_SELECT} WHERE i.tenantId = ? AND i.locationId <=> ? ORDER BY i.displayOrder, i.name`,
      [session.tenantId, locationId],
    );
    return {
      ok: true as const,
      categories: categories.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        description: String(row.description || ""),
        sort: asNumber(row.displayOrder),
        showOnQr: asNumber(row.showOnQr) !== 0,
      })),
      dishes: dishes.map(mapDish),
    };
  } catch (err) {
    return fail(err);
  }
});

/** Same category rules as the dashboard, for the staff app. */
export const saveMenuCategoryForTenant = createServerOnlyFn(async (
  tenantId: string,
  locationId: string | null,
  data: Record<string, unknown>,
) => {
  const name = clip(data.name, 80);
  if (!name) return { ok: false as const, error: "Type a category name" };
  const description = clip(data.description, 300);
  const sort = Number.isInteger(Number(data.sort)) ? Number(data.sort) : 1;
  const showOnQr = data.showOnQr === false ? 0 : 1;
  if (data.id) {
    const result = await execute(
      `UPDATE RestaurantMenuCategory SET name = ?, description = ?, displayOrder = ?, showOnQr = ?
       WHERE tenantId = ? AND id = ?`,
      [name, description, sort, showOnQr, tenantId, String(data.id)],
    );
    if (result.affectedRows === 0) return { ok: false as const, error: "Category not found" };
    return { ok: true as const };
  }
  try {
    await execute(
      `INSERT INTO RestaurantMenuCategory
        (id, tenantId, locationId, name, description, displayOrder, showOnQr, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
      [randomUUID(), tenantId, locationId, name, description, sort, showOnQr],
    );
  } catch (err) {
    if (isDup(err)) return { ok: false as const, error: "That category name already exists" };
    throw err;
  }
  return { ok: true as const };
});

export const saveMenuCategoryOpsServerFn = createServerFn({ method: "POST" })
  .validator((data: Record<string, unknown>) => data ?? {})
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("menu.write");
      return await saveMenuCategoryForTenant(session.tenantId, session.locationId, data);
    } catch (err) {
      return fail(err);
    }
  });

async function categoryProblem(
  tenantId: string,
  categoryId: string | null,
): Promise<string | null> {
  if (!categoryId) return null;
  const row = await queryOne<{ tenantId: string }>(
    "SELECT tenantId FROM RestaurantMenuCategory WHERE id = ? LIMIT 1",
    [categoryId],
  );
  return categoryOwnershipError(categoryId, row?.tenantId ? String(row.tenantId) : null, tenantId);
}

function cleanPhoto(value: unknown): string | null | "bad" {
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (/^https:\/\/\S{4,500}$/i.test(text)) return text;
  if (
    /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=\s]+$/i.test(text) &&
    text.length <= 1_800_000
  ) {
    return text.replace(/\s/g, "");
  }
  return "bad";
}

/**
 * Uploaded dish photos go to Cloudinary so the guest menu, which refreshes often,
 * carries short links instead of the images themselves. Without Cloudinary the
 * photo is kept in the database as before.
 */
async function hostPhoto(photo: string | null, tenantId: string): Promise<string | null> {
  const cloudName = process.env["CLOUDINARY_CLOUD_NAME"];
  if (!photo?.startsWith("data:") || !cloudName) return photo;
  try {
    const { v2 } = await import("cloudinary");
    v2.config({
      cloud_name: cloudName,
      api_key: process.env["CLOUDINARY_API_KEY"],
      api_secret: process.env["CLOUDINARY_API_SECRET"],
    });
    const uploaded = await v2.uploader.upload(photo, { folder: `restaurant-menu/${tenantId}` });
    return uploaded.secure_url || photo;
  } catch (err) {
    console.warn("[restaurant-ops] dish photo upload failed:", (err as Error)?.message);
    return photo;
  }
}

/** Same dish rules as the dashboard, for the staff app. */
export const saveMenuDishForTenant = createServerOnlyFn(async (
  tenantId: string,
  locationId: string | null,
  data: Record<string, unknown>,
) => {
  const name = clip(data.name, 120);
  if (!name) return { ok: false as const, error: "Type a dish name" };
  const price = majorToMinor(data.price);
  if (price == null) return { ok: false as const, error: "Enter a price" };
  const diet = DIET_TYPES.includes(data.diet as DietType) ? (data.diet as DietType) : "veg";
  const description = clip(data.description, 1000);
  const prep = data.prepMinutes == null || data.prepMinutes === "" ? null : Number(data.prepMinutes);
  if (prep != null && (!Number.isInteger(prep) || prep < 0 || prep > 300)) {
    return { ok: false as const, error: "Prep minutes must be from 0 to 300" };
  }
  const checked = cleanPhoto(data.photoUrl);
  if (checked === "bad") return { ok: false as const, error: "Use a PNG, JPEG, or WebP, or an https image link" };
  const photo = await hostPhoto(checked, tenantId);
  const categoryId = String(data.categoryId ?? "").trim() || null;
  const categoryError = await categoryProblem(tenantId, categoryId);
  if (categoryError) return { ok: false as const, error: categoryError };
  const sort = Number.isInteger(Number(data.sort)) ? Number(data.sort) : 1;
  const state = data.available === false ? "unavailable" : "available";
  const chefsPick = data.chefsPick === true ? 1 : 0;
  if (data.id) {
    const result = await execute(
      `UPDATE RestaurantMenuItem
       SET name = ?, priceMinor = ?, categoryId = ?, description = ?, displayOrder = ?, state = ?,
           dietType = ?, prepMinutes = ?, photoUrl = ?, chefsPick = ?
       WHERE tenantId = ? AND id = ?`,
      [name, price, categoryId, description, sort, state, diet, prep, photo, chefsPick, tenantId, String(data.id)],
    );
    if (result.affectedRows === 0) return { ok: false as const, error: "Dish not found" };
    return { ok: true as const };
  }
  await execute(
    `INSERT INTO RestaurantMenuItem
      (id, tenantId, locationId, categoryId, name, priceMinor, description, displayOrder, state,
       dietType, prepMinutes, photoUrl, chefsPick, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [randomUUID(), tenantId, locationId, categoryId, name, price, description, sort, state, diet, prep, photo, chefsPick],
  );
  return { ok: true as const };
});

export const saveMenuDishOpsServerFn = createServerFn({ method: "POST" })
  .validator((data: Record<string, unknown>) => data ?? {})
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("menu.write");
      return await saveMenuDishForTenant(session.tenantId, session.locationId, data);
    } catch (err) {
      return fail(err);
    }
  });

export const setDishAvailabilityForTenant = createServerOnlyFn(async (
  tenantId: string,
  id: string,
  available: boolean,
) => {
  const result = await execute(
    "UPDATE RestaurantMenuItem SET state = ? WHERE tenantId = ? AND id = ?",
    [available ? "available" : "unavailable", tenantId, id],
  );
  if (result.affectedRows === 0) return { ok: false as const, error: "Dish not found" };
  return { ok: true as const };
});

export const deleteMenuDishForTenant = createServerOnlyFn(async (tenantId: string, id: string) => {
  const result = await execute("DELETE FROM RestaurantMenuItem WHERE tenantId = ? AND id = ?", [tenantId, id]);
  if (result.affectedRows === 0) return { ok: false as const, error: "Dish not found" };
  return { ok: true as const };
});

export const deleteMenuCategoryForTenant = createServerOnlyFn(async (tenantId: string, id: string) => {
  await execute("UPDATE RestaurantMenuItem SET categoryId = NULL WHERE tenantId = ? AND categoryId = ?", [tenantId, id]);
  const result = await execute("DELETE FROM RestaurantMenuCategory WHERE tenantId = ? AND id = ?", [tenantId, id]);
  if (result.affectedRows === 0) return { ok: false as const, error: "Category not found" };
  return { ok: true as const };
});

export const setDishAvailabilityServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; available?: boolean }) => ({
    id: String(data?.id ?? ""),
    available: data?.available !== false,
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("menu.write");
      return await setDishAvailabilityForTenant(session.tenantId, data.id, data.available);
    } catch (err) {
      return fail(err);
    }
  });

export const deleteMenuDishOpsServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string }) => ({ id: String(data?.id ?? "") }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("menu.write");
      return await deleteMenuDishForTenant(session.tenantId, data.id);
    } catch (err) {
      return fail(err);
    }
  });

export const deleteMenuCategoryOpsServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string }) => ({ id: String(data?.id ?? "") }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("menu.write");
      return await deleteMenuCategoryForTenant(session.tenantId, data.id);
    } catch (err) {
      return fail(err);
    }
  });

export const getOpsSettingsServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("qrSettings");
    const settings = await loadSettings(session.tenantId);
    const profile = await restaurantProfile(session.tenantId);
    const sample = computeBill({
      subtotalMinor: 100000,
      serviceHundredths: settings.serviceHundredths,
      taxHundredths: settings.taxHundredths,
      discountMinor: 0,
    });
    return { ok: true as const, settings, sample, restaurantName: profile.name };
  } catch (err) {
    return fail(err);
  }
});

/** Same QR and bill settings rules as the dashboard, for the staff app. */
export const saveOpsSettingsForTenant = createServerOnlyFn(async (
  tenantId: string,
  data: Record<string, unknown>,
) => {
  const tax = Number(data.taxHundredths);
  const service = Number(data.serviceHundredths);
  if (
    !Number.isInteger(tax) ||
    tax < 0 ||
    tax > 10000 ||
    !Number.isInteger(service) ||
    service < 0 ||
    service > 10000
  ) {
    return { ok: false as const, error: "Tax and service charge must be from 0 to 100" };
  }
  const methods = Array.isArray(data.methods)
    ? data.methods.filter((method): method is PaymentMethod => PAYMENT_METHODS.includes(method as PaymentMethod))
    : ["cash", "upi", "card"];
  if (methods.length === 0) return { ok: false as const, error: "Keep at least one payment method" };
  const google = clip(data.googleReviewUrl, 500);
  if (google && !/^https:\/\/\S+$/i.test(google)) {
    return { ok: false as const, error: "The Google review link must start with https://" };
  }
  const phones = String(data.staffPhones ?? "")
    .split(/[\s,]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const normalised: string[] = [];
  for (const phone of phones) {
    const mobile = normaliseMobile(phone);
    if (!mobile) return { ok: false as const, error: `Not a mobile number: ${phone}` };
    if (!normalised.includes(mobile)) normalised.push(mobile);
  }
  if (normalised.length > 8) return { ok: false as const, error: "You can save at most 8 staff numbers" };
  const wifiSecurity = data.wifiSecurity === "open" ? "open" : "wpa";
  await execute(
    `INSERT INTO RestaurantOpsSettings
      (tenantId, orderingEnabled, autoAccept, requirePhone, welcomeMessage, currency, taxHundredths,
       serviceHundredths, paymentMethods, upiId, upiName, wifiEnabled, wifiSsid, wifiSecurity, wifiPassword,
       feedbackEnabled, googleReviewUrl, guestNotify, staffNotify, staffPhones, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE
       orderingEnabled = VALUES(orderingEnabled), autoAccept = VALUES(autoAccept),
       requirePhone = VALUES(requirePhone), welcomeMessage = VALUES(welcomeMessage),
       currency = VALUES(currency), taxHundredths = VALUES(taxHundredths),
       serviceHundredths = VALUES(serviceHundredths), paymentMethods = VALUES(paymentMethods),
       upiId = VALUES(upiId), upiName = VALUES(upiName), wifiEnabled = VALUES(wifiEnabled),
       wifiSsid = VALUES(wifiSsid), wifiSecurity = VALUES(wifiSecurity), wifiPassword = VALUES(wifiPassword),
       feedbackEnabled = VALUES(feedbackEnabled), googleReviewUrl = VALUES(googleReviewUrl),
       guestNotify = VALUES(guestNotify), staffNotify = VALUES(staffNotify), staffPhones = VALUES(staffPhones)`,
    [
      tenantId,
      data.orderingEnabled === false ? 0 : 1,
      data.autoAccept === true ? 1 : 0,
      data.requirePhone === true ? 1 : 0,
      clip(data.welcomeMessage, 500),
      clip(data.currency, 8) || "INR",
      tax,
      service,
      methods.join(","),
      clip(data.upiId, 80),
      clip(data.upiName, 80),
      data.wifiEnabled === true ? 1 : 0,
      clip(data.wifiSsid, 32),
      wifiSecurity,
      wifiSecurity === "open" ? "" : clip(data.wifiPassword, 64),
      data.feedbackEnabled === false ? 0 : 1,
      google,
      data.guestNotify === false ? 0 : 1,
      data.staffNotify === true ? 1 : 0,
      normalised.join(","),
    ],
  );
  return { ok: true as const };
});

export const saveOpsSettingsServerFn = createServerFn({ method: "POST" })
  .validator((data: Record<string, unknown>) => data ?? {})
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("qrSettings");
      return await saveOpsSettingsForTenant(session.tenantId, data);
    } catch (err) {
      return fail(err);
    }
  });

export const getSalesServerFn = createServerFn({ method: "POST" })
  .validator((data: { range?: string }) => ({ range: String(data?.range ?? "7") }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("sales");
      const profile = await restaurantProfile(session.tenantId);
      const days =
        data.range === "today" ? 1 : data.range === "30" ? 30 : data.range === "90" ? 90 : 7;
      const end =
        data.range === "today"
          ? new Date(startOfZonedDay(new Date(), profile.timezone).getTime() + 86400000)
          : new Date();
      const start =
        data.range === "today"
          ? startOfZonedDay(new Date(), profile.timezone)
          : new Date(end.getTime() - days * 86400000);
      const prevStart = new Date(start.getTime() - (end.getTime() - start.getTime()));
      const scope = scopeSql(session, "locationId");
      const rows = await query<any>(
        `SELECT id, status, totalMinor, paidMinor, source, tableName, createdAt
         FROM RestaurantOrder WHERE tenantId = ? ${scope.sql} AND createdAt >= ? AND createdAt < ?`,
        [session.tenantId, ...scope.params, prevStart, end],
      );
      const inRange = (row: any, from: Date, to: Date) => {
        const at = new Date(row.createdAt).getTime();
        return at >= from.getTime() && at < to.getTime();
      };
      const summarise = (list: any[]) => {
        const live = list.filter((row) => row.status !== "cancelled");
        const cancelled = list.length - live.length;
        const revenue = live.reduce((sum, row) => sum + asNumber(row.totalMinor), 0);
        const collected = live.reduce((sum, row) => sum + asNumber(row.paidMinor), 0);
        return {
          revenue,
          orders: live.length,
          average: live.length ? Math.round(revenue / live.length) : 0,
          collected,
          cancelled,
          cancelRate: list.length ? Math.round((cancelled / list.length) * 1000) / 10 : 0,
        };
      };
      const currentRows = rows.filter((row) => inRange(row, start, end));
      const previousRows = rows.filter((row) => inRange(row, prevStart, start));
      const byDay = new Map<string, { revenue: number; orders: number }>();
      const hours = Array.from({ length: 24 }, () => 0);
      const tables = new Map<string, number>();
      const sources = { qr: 0, staff: 0 };
      const methods = new Map<string, number>();
      for (const row of currentRows) {
        if (row.status === "cancelled") continue;
        const at = new Date(row.createdAt);
        const key = zonedDayKey(at, profile.timezone);
        const day = byDay.get(key) ?? { revenue: 0, orders: 0 };
        day.revenue += asNumber(row.totalMinor);
        day.orders += 1;
        byDay.set(key, day);
        hours[zonedHour(at, profile.timezone)] += 1;
        const tableName = tableDisplay(row.tableName, row.service);
        tables.set(tableName, (tables.get(tableName) ?? 0) + asNumber(row.totalMinor));
        if (row.source === "qr") sources.qr += 1;
        else sources.staff += 1;
      }
      const payScope = scopeSql(session, "o.locationId");
      const payRows = await query<any>(
        `SELECT p.method, SUM(CASE WHEN p.refunded = 1 THEN 0 ELSE p.amountMinor END) AS total
         FROM RestaurantOrderPayment p
         JOIN RestaurantOrder o ON o.id = p.orderId
         WHERE p.tenantId = ? ${payScope.sql} AND o.createdAt >= ? AND o.createdAt < ? AND o.status <> 'cancelled'
         GROUP BY p.method`,
        [session.tenantId, ...payScope.params, start, end],
      );
      for (const row of payRows) methods.set(String(row.method), asNumber(row.total));
      const dishScope = scopeSql(session, "o.locationId");
      const itemRow = await queryOne<any>(
        `SELECT COALESCE(SUM(l.quantity), 0) AS qty
         FROM RestaurantOrderLine l
         JOIN RestaurantOrder o ON o.id = l.orderId
         WHERE l.tenantId = ? ${dishScope.sql} AND o.createdAt >= ? AND o.createdAt < ? AND o.status <> 'cancelled'`,
        [session.tenantId, ...dishScope.params, start, end],
      );
      const dishes = await query<any>(
        `SELECT l.name, SUM(l.quantity) AS qty, SUM(l.lineTotalMinor) AS revenue
         FROM RestaurantOrderLine l
         JOIN RestaurantOrder o ON o.id = l.orderId
         WHERE l.tenantId = ? ${dishScope.sql} AND o.createdAt >= ? AND o.createdAt < ? AND o.status <> 'cancelled'
         GROUP BY l.name ORDER BY qty DESC LIMIT 8`,
        [session.tenantId, ...dishScope.params, start, end],
      );
      const itemQty = asNumber(itemRow?.qty);
      return {
        ok: true as const,
        current: { ...summarise(currentRows), items: itemQty },
        previous: summarise(previousRows),
        days: [...byDay.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([date, value]) => ({ date, ...value })),
        hours,
        dishes: dishes.map((row) => ({
          name: String(row.name),
          qty: asNumber(row.qty),
          revenue: asNumber(row.revenue),
        })),
        tables: [...tables.entries()]
          .map(([name, revenue]) => ({ name, revenue }))
          .sort((a, b) => b.revenue - a.revenue)
          .slice(0, 8),
        methods: [...methods.entries()].map(([method, total]) => ({ method, total })),
        sources,
      };
    } catch (err) {
      return fail(err);
    }
  });

export const listFeedbackServerFn = createServerFn({ method: "POST" })
  .validator((data: { range?: string }) => ({ range: String(data?.range ?? "30") }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("feedback");
      const settings = await loadSettings(session.tenantId);
      const days = data.range === "365" ? 365 : data.range === "90" ? 90 : 30;
      const since = new Date(Date.now() - days * 86400000);
      const rows = await query<any>(
        `SELECT f.overall, f.food, f.service, f.comment, f.createdAt, o.orderNo, o.tableName, o.service AS serviceType, o.guestName, o.guestPhone
         FROM RestaurantOrderFeedback f
         JOIN RestaurantOrder o ON o.id = f.orderId
         WHERE f.tenantId = ? AND f.createdAt >= ?
         ORDER BY f.createdAt DESC LIMIT 200`,
        [session.tenantId, since],
      );
      const overalls = rows.map((row) => asNumber(row.overall));
      const avg = (values: number[]) =>
        values.length
          ? Math.round((values.reduce((s, n) => s + n, 0) / values.length) * 10) / 10
          : null;
      const foods = rows.map((row) => asNumber(row.food)).filter((n) => n > 0);
      const services = rows.map((row) => asNumber(row.service)).filter((n) => n > 0);
      const breakdown = [1, 2, 3, 4, 5].map((star) => ({
        star,
        count: overalls.filter((n) => n === star).length,
      }));
      return {
        ok: true as const,
        average: avg(overalls),
        food: avg(foods),
        service: avg(services),
        happy: overalls.filter((n) => n >= 4).length,
        unhappy: overalls.filter((n) => n > 0 && n <= 2).length,
        googleReviewUrl: settings.googleReviewUrl,
        breakdown,
        rows: rows.map((row) => ({
          overall: asNumber(row.overall),
          food: row.food == null ? null : asNumber(row.food),
          service: row.service == null ? null : asNumber(row.service),
          comment: String(row.comment || ""),
          orderNo: asNumber(row.orderNo),
          tableName: tableDisplay(row.tableName, row.serviceType),
          guestName: String(row.guestName || ""),
          guestPhone: String(row.guestPhone || ""),
          createdAt: iso(row.createdAt),
        })),
      };
    } catch (err) {
      return fail(err);
    }
  });

export const listFloorTeamServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("team");
    const [rows, tables] = await Promise.all([
      query<any>(
        `SELECT id, name, email, role, isActive FROM SubUser
         WHERE tenantId = ? AND role IN ('resto_manager','resto_waiter','resto_floor')
         ORDER BY name`,
        [session.tenantId],
      ),
      query<any>(
        `SELECT id, name, area, assignedStaffId FROM RestaurantTable
         WHERE tenantId = ? AND state = 'active'
         ORDER BY displayOrder, name`,
        [session.tenantId],
      ),
    ]);
    const picks = tables.map((row) => ({
      id: String(row.id),
      name: String(row.name || "Table"),
      area: String(row.area || ""),
      staffId: row.assignedStaffId ? String(row.assignedStaffId) : "",
    }));
    return {
      ok: true as const,
      tables: picks,
      team: rows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        email: String(row.email),
        role: String(row.role),
        active: asNumber(row.isActive) !== 0,
        tableIds: picks.filter((table) => table.staffId === String(row.id)).map((table) => table.id),
      })),
    };
  } catch (err) {
    return fail(err);
  }
});

async function emailTaken(email: string, exceptId?: string): Promise<boolean> {
  const params = [email];
  const user = await queryOne<any>(
    "SELECT id FROM User WHERE email COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
    params,
  );
  if (user) return true;
  const sub = await queryOne<any>(
    `SELECT id FROM SubUser WHERE email COLLATE utf8mb4_unicode_ci = ? ${exceptId ? "AND id <> ?" : ""} LIMIT 1`,
    exceptId ? [email, exceptId] : params,
  );
  if (sub) return true;
  const location = await queryOne<any>(
    "SELECT id FROM Location WHERE email COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
    params,
  );
  return !!location;
}

function chosenTableIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return [
    ...new Set(
      value
        .map((id) => String(id).trim())
        .filter((id) => id.length > 0 && id.length <= 64),
    ),
  ].slice(0, 300);
}

/** Gives this person the ticked tables and takes away any they no longer cover. */
async function assignTables(tenantId: string, staffId: string, tableIds: string[]) {
  await execute(
    "UPDATE RestaurantTable SET assignedStaffId = NULL WHERE tenantId = ? AND assignedStaffId = ?",
    [tenantId, staffId],
  );
  if (tableIds.length === 0) return;
  const marks = tableIds.map(() => "?").join(", ");
  await execute(
    `UPDATE RestaurantTable SET assignedStaffId = ? WHERE tenantId = ? AND id IN (${marks})`,
    [staffId, tenantId, ...tableIds],
  );
}

export const saveFloorUserForTenant = createServerOnlyFn(async (
  tenantId: string,
  data: Record<string, unknown>,
) => {
  const name = clip(data.name, 80);
  const email = validateEmail(data.email);
  const role = String(data.role ?? "");
  if (!name) return { ok: false as const, error: "Type a name" };
  if (!email) return { ok: false as const, error: "Type a valid email" };
  if (!FLOOR_ROLES.includes(role as (typeof FLOOR_ROLES)[number])) {
    return { ok: false as const, error: "Choose Manager, Waiter, or Floor staff" };
  }
  if (data.id) {
    if (await emailTaken(email, String(data.id))) return { ok: false as const, error: "That email is already in use" };
    const sets = ["name = ?", "email = ?", "role = ?"];
    const params: unknown[] = [name, email, role];
    if (data.password) {
      const problem = validateFloorPassword(data.password);
      if (problem) return { ok: false as const, error: problem };
      const bcrypt = await import("bcryptjs");
      sets.push("password = ?");
      params.push(await bcrypt.hash(String(data.password), 10));
    }
    params.push(tenantId, String(data.id));
    const result = await execute(
      `UPDATE SubUser SET ${sets.join(", ")} WHERE tenantId = ? AND id = ? AND role IN ('resto_manager','resto_waiter','resto_floor')`,
      params,
    );
    if (result.affectedRows === 0) return { ok: false as const, error: "Login not found" };
    const tables = chosenTableIds(data.tableIds);
    if (tables) await assignTables(tenantId, String(data.id), tables);
    return { ok: true as const };
  }
  const problem = validateFloorPassword(data.password);
  if (problem) return { ok: false as const, error: problem };
  if (await emailTaken(email)) return { ok: false as const, error: "That email is already in use" };
  const bcrypt = await import("bcryptjs");
  const hash = await bcrypt.hash(String(data.password), 10);
  const id = randomUUID();
  await execute(
    `INSERT INTO SubUser (id, tenantId, name, email, phone, role, password, isActive, createdAt)
     VALUES (?, ?, ?, ?, NULL, ?, ?, 1, NOW())`,
    [id, tenantId, name, email, role, hash],
  );
  const tables = chosenTableIds(data.tableIds);
  if (tables) await assignTables(tenantId, id, tables);
  return { ok: true as const };
});

export const setFloorUserActiveForTenant = createServerOnlyFn(async (tenantId: string, id: string, active: boolean) => {
  const result = await execute(
    `UPDATE SubUser SET isActive = ? WHERE tenantId = ? AND id = ? AND role IN ('resto_manager','resto_waiter','resto_floor')`,
    [active ? 1 : 0, tenantId, id],
  );
  if (result.affectedRows === 0) return { ok: false as const, error: "Login not found" };
  return { ok: true as const };
});

export const deleteFloorUserForTenant = createServerOnlyFn(async (tenantId: string, id: string) => {
  await execute("UPDATE RestaurantTable SET assignedStaffId = NULL WHERE tenantId = ? AND assignedStaffId = ?", [tenantId, id]);
  await execute("DELETE FROM SubUserSession WHERE subUserId = ?", [id]);
  const result = await execute(
    `DELETE FROM SubUser WHERE tenantId = ? AND id = ? AND role IN ('resto_manager','resto_waiter','resto_floor')`,
    [tenantId, id],
  );
  if (result.affectedRows === 0) return { ok: false as const, error: "Login not found" };
  return { ok: true as const };
});

export const saveFloorUserServerFn = createServerFn({ method: "POST" })
  .validator((data: Record<string, unknown>) => data ?? {})
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("team");
      return await saveFloorUserForTenant(session.tenantId, data);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (/Data truncated|Incorrect .* value/i.test(message)) {
        return { ok: false as const, error: "Restart the app once so floor logins can be saved." };
      }
      return fail(err);
    }
  });

export const setFloorUserActiveServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; active?: boolean }) => ({
    id: String(data?.id ?? ""),
    active: data?.active !== false,
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("team");
      return await setFloorUserActiveForTenant(session.tenantId, data.id, data.active);
    } catch (err) {
      return fail(err);
    }
  });

export const deleteFloorUserServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string }) => ({ id: String(data?.id ?? "") }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("team");
      return await deleteFloorUserForTenant(session.tenantId, data.id);
    } catch (err) {
      return fail(err);
    }
  });

export const getNotifyTemplatesServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("alerts");
    const settings = await loadSettings(session.tenantId);
    return {
      ok: true as const,
      templates: await loadTemplates(session.tenantId),
      guestNotify: settings.guestNotify,
      staffNotify: settings.staffNotify,
    };
  } catch (err) {
    return fail(err);
  }
});

export const saveNotifyTemplateServerFn = createServerFn({ method: "POST" })
  .validator((data: { event?: string; enabled?: boolean; body?: string }) => ({
    event: String(data?.event ?? ""),
    enabled: data?.enabled !== false,
    body: clip(data?.body, 1000),
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("alerts");
      if (!NOTIFY_EVENTS.includes(data.event as NotifyEvent))
        return { ok: false as const, error: "Unknown message" };
      if (!data.body) return { ok: false as const, error: "Type the message" };
      await execute(
        `INSERT INTO RestaurantNotifyTemplate (tenantId, event, enabled, body) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), body = VALUES(body)`,
        [session.tenantId, data.event, data.enabled ? 1 : 0, data.body],
      );
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
  });

export const testNotifyTemplateServerFn = createServerFn({ method: "POST" })
  .validator((data: { event?: string; phone?: string }) => ({
    event: String(data?.event ?? ""),
    phone: String(data?.phone ?? ""),
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("alerts");
      const event = data.event as NotifyEvent;
      if (!NOTIFY_EVENTS.includes(event)) return { ok: false as const, error: "Unknown message" };
      const phone = normaliseMobile(data.phone);
      if (!phone) return { ok: false as const, error: "Enter a valid mobile number" };
      const templates = await loadTemplates(session.tenantId);
      const profile = await restaurantProfile(session.tenantId);
      const settings = await loadSettings(session.tenantId);
      const text =
        "[Test] " +
        renderTemplate(templates[event].body, {
          name: "Guest",
          restaurant: profile.name,
          order: "101",
          table: "Table 4",
          total: formatMoney(48000, settings.currency),
          items: "Paneer Tikka, Butter Naan",
          link: `${publicOrigin()}/dine/order/sample`,
          request: "Call waiter",
          reason: "Item unavailable",
        });
      await sendText(session.tenantId, event, phone, text);
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
  });

export const listNotifyLogServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("alerts");
    const rows = await query<any>(
      `SELECT event, recipient, status, error, createdAt FROM RestaurantNotifyLog
       WHERE tenantId = ? ORDER BY createdAt DESC LIMIT 40`,
      [session.tenantId],
    );
    return {
      ok: true as const,
      rows: rows.map((row) => ({
        event: String(row.event),
        recipient: String(row.recipient),
        status: String(row.status),
        error: String(row.error || ""),
        createdAt: iso(row.createdAt),
      })),
    };
  } catch (err) {
    return fail(err);
  }
});

/** Guest QR orders from the last 15 minutes that nobody has started cooking. */
export const listOrderAlertsServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor(["orders.read", "kitchen.read", "requests.read"]);
    await ensureOrderColumns();
    const scope = scopeSql(session, "locationId");
    const since = new Date(Date.now() - 15 * 60000);
    const rows = await query<any>(
      `SELECT id, orderNo, tableName, service, status, guestName, totalMinor, kitchenNote, createdAt, lastAddedAt
         FROM RestaurantOrder
        WHERE tenantId = ? ${scope.sql}
          AND source = 'qr'
          AND (
            (status IN ('placed', 'accepted') AND createdAt >= ?)
            OR (status IN (${ACTIVE_SQL}) AND lastAddedAt >= ?)
          )
        ORDER BY COALESCE(lastAddedAt, createdAt) ASC
        LIMIT 20`,
      [session.tenantId, ...scope.params, since, ...ACTIVE_ORDER_STATUSES, since],
    );
    const lines = await linesFor(rows.map((row) => String(row.id)));
    return {
      ok: true as const,
      canAccept: floorAllows(session.role, "orders.write"),
      orders: rows.map((row) => {
        const all = lines.get(String(row.id)) ?? [];
        const round = all.reduce((max, line) => Math.max(max, line.batch), 0);
        const added = round > 0 && Boolean(row.lastAddedAt);
        const shown = added ? all.filter((line) => line.batch === round) : all;
        return {
          id: String(row.id),
          /** Changes with each round of added dishes, so each round alerts once. */
          alertKey: `${String(row.id)}:${round}`,
          added,
          orderNo: asNumber(row.orderNo),
          tableName: tableDisplay(row.tableName, row.service),
          status: String(row.status),
          guestName: String(row.guestName || ""),
          totalMinor: asNumber(row.totalMinor),
          kitchenNote: String(row.kitchenNote || ""),
          createdAt: iso(added ? row.lastAddedAt : row.createdAt),
          lines: shown.map((line) => ({
            quantity: line.quantity,
            name: line.name,
            note: line.note,
          })),
        };
      }),
    };
  } catch (err) {
    return fail(err);
  }
});

export const listMenuForOrderServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("orders.write");
    const dishes = await menuForLocation(session.tenantId, session.locationId);
    const settings = await loadSettings(session.tenantId);
    return {
      ok: true as const,
      currency: settings.currency,
      serviceHundredths: settings.serviceHundredths,
      taxHundredths: settings.taxHundredths,
      methods: settings.methods,
      dishes: dishes.filter((dish) => dish.available && dish.showOnQr).map(publicDish),
    };
  } catch (err) {
    return fail(err);
  }
});

export const listFloorPaymentsServerFn = createServerFn({ method: "POST" })
  .validator((data: { range?: string; from?: string; to?: string }) => ({
    range: String(data?.range ?? "today"),
    from: String(data?.from ?? ""),
    to: String(data?.to ?? ""),
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("payments.read");
      const profile = await restaurantProfile(session.tenantId);
      const days = data.range === "90" ? 90 : data.range === "30" ? 30 : data.range === "7" ? 7 : 1;
      let end =
        data.range === "today"
          ? new Date(startOfZonedDay(new Date(), profile.timezone).getTime() + 86400000)
          : new Date();
      let start =
        data.range === "today"
          ? startOfZonedDay(new Date(), profile.timezone)
          : new Date(end.getTime() - days * 86400000);
      if (data.range === "custom") {
        const dayText = /^\d{4}-\d{2}-\d{2}$/;
        if (!dayText.test(data.from) || !dayText.test(data.to)) {
          return { ok: false as const, error: "Pick a start and end date" };
        }
        const fromDay = new Date(`${data.from}T12:00:00Z`);
        const toDay = new Date(`${data.to}T12:00:00Z`);
        if (Number.isNaN(fromDay.getTime()) || Number.isNaN(toDay.getTime())) {
          return { ok: false as const, error: "Pick a valid start and end date" };
        }
        if (fromDay.getTime() > toDay.getTime()) {
          return { ok: false as const, error: "The start date is after the end date" };
        }
        if (toDay.getTime() - fromDay.getTime() > 366 * 86400000) {
          return { ok: false as const, error: "Choose a range of one year or less" };
        }
        start = startOfZonedDay(fromDay, profile.timezone);
        end = new Date(startOfZonedDay(toDay, profile.timezone).getTime() + 86400000);
      }
      const scope = scopeSql(session, "o.locationId");
      const rows = await query<any>(
        `SELECT p.id, p.method, p.amountMinor, p.reference, p.refunded, p.createdAt,
                o.orderNo, o.tableName, o.service, o.id AS orderId,
                o.guestName, o.guestPhone, o.totalMinor, o.paidMinor
         FROM RestaurantOrderPayment p
         JOIN RestaurantOrder o
           ON o.id = p.orderId
          AND o.tenantId COLLATE utf8mb4_unicode_ci = p.tenantId COLLATE utf8mb4_unicode_ci
         WHERE p.tenantId = ? ${scope.sql} AND p.createdAt >= ? AND p.createdAt < ?
         ORDER BY p.createdAt DESC LIMIT 200`,
        [session.tenantId, ...scope.params, start, end],
      );
      const totals = new Map<string, number>();
      for (const row of rows) {
        if (asNumber(row.refunded) === 1) continue;
        const method = String(row.method || "other");
        totals.set(method, (totals.get(method) ?? 0) + asNumber(row.amountMinor));
      }
      return {
        ok: true as const,
        currency: (await loadSettings(session.tenantId)).currency,
        totals: [...totals.entries()].map(([method, total]) => ({ method, total })),
        payments: rows.map((row) => ({
          id: String(row.id),
          orderId: String(row.orderId),
          orderNo: asNumber(row.orderNo),
          tableName: tableDisplay(row.tableName, row.service),
          guestName: String(row.guestName || ""),
          guestPhone: String(row.guestPhone || ""),
          orderTotalMinor: asNumber(row.totalMinor),
          orderPaidMinor: asNumber(row.paidMinor),
          method: String(row.method),
          amountMinor: asNumber(row.amountMinor),
          reference: String(row.reference || ""),
          refunded: asNumber(row.refunded) === 1,
          createdAt: iso(row.createdAt),
        })),
      };
    } catch (err) {
      return fail(err);
    }
  });

export const updateOrderPaymentServerFn = createServerFn({ method: "POST" })
  .validator(
    (data: { id?: string; paymentId?: string; method?: string; amount?: unknown; reference?: string }) => ({
      id: String(data?.id ?? ""),
      paymentId: String(data?.paymentId ?? ""),
      method: String(data?.method ?? ""),
      amount: data?.amount,
      reference: clip(data?.reference, 80),
    }),
  )
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("payments.record");
      if (!PAYMENT_METHODS.includes(data.method as PaymentMethod))
        return { ok: false as const, error: "Unknown payment method" };
      const amount = majorToMinor(data.amount);
      if (amount == null || amount <= 0)
        return { ok: false as const, error: "Enter an amount greater than zero" };
      await withTransaction(async (conn) => {
        const rows = await conn.query(
          "SELECT * FROM RestaurantOrder WHERE tenantId = ? AND id = ? LIMIT 1 FOR UPDATE",
          [session.tenantId, data.id],
        );
        const order = rows?.[0];
        if (!order) throw new FloorError("Order not found");
        if (order.status === "cancelled") throw new FloorError("A cancelled order cannot be changed");
        if (session.locationId && order.locationId && String(order.locationId) !== session.locationId) {
          throw new FloorError("That order is not at your branch");
        }
        const payments = await conn.query(
          "SELECT * FROM RestaurantOrderPayment WHERE orderId = ? AND tenantId = ? AND id = ? LIMIT 1 FOR UPDATE",
          [data.id, session.tenantId, data.paymentId],
        );
        const payment = payments?.[0];
        if (!payment) throw new FloorError("Payment not found");
        if (asNumber(payment.refunded) === 1)
          throw new FloorError("A deleted payment cannot be edited");
        const paid = asNumber(order.paidMinor) - asNumber(payment.amountMinor) + amount;
        if (paid > asNumber(order.totalMinor))
          throw new FloorError("The amount is more than the bill total");
        const settings = mapSettings(
          (
            await conn.query("SELECT * FROM RestaurantOpsSettings WHERE tenantId = ? LIMIT 1", [
              session.tenantId,
            ])
          )?.[0],
        );
        if (data.method !== String(payment.method) && !settings.methods.includes(data.method as PaymentMethod)) {
          throw new FloorError("That payment method is turned off");
        }
        if (data.reference && data.reference !== String(payment.reference || "")) {
          const clash = await conn.query(
            `SELECT id FROM RestaurantOrderPayment
             WHERE orderId = ? AND tenantId = ? AND reference = ? AND refunded = 0 AND id <> ? LIMIT 1`,
            [data.id, session.tenantId, data.reference, data.paymentId],
          );
          if (clash?.[0]) throw new FloorError("That reference is already used on this bill");
        }
        await conn.query(
          "UPDATE RestaurantOrderPayment SET method = ?, amountMinor = ?, reference = ? WHERE id = ? AND tenantId = ?",
          [data.method, amount, data.reference, data.paymentId, session.tenantId],
        );
        const refunds = await conn.query(
          "SELECT COUNT(*) AS total FROM RestaurantOrderPayment WHERE orderId = ? AND refunded = 1",
          [data.id],
        );
        const status = paymentStatusFrom(
          asNumber(order.totalMinor),
          paid,
          asNumber(refunds?.[0]?.total) > 0,
        );
        await conn.query(
          "UPDATE RestaurantOrder SET paidMinor = ?, paymentStatus = ? WHERE tenantId = ? AND id = ?",
          [paid, status, session.tenantId, data.id],
        );
      });
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
  });

export const listFloorNoticesServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("requests.read");
    const rows = await query<any>(
      `SELECT id, title, body, tab, readAt, createdAt FROM RestaurantFloorNotice
       WHERE tenantId = ? ORDER BY createdAt DESC LIMIT 40`,
      [session.tenantId],
    );
    return {
      ok: true as const,
      notices: rows.map((row) => ({
        id: String(row.id),
        title: String(row.title || ""),
        ref: String(row.body || ""),
        tab: String(row.tab || "Live Orders"),
        read: !!row.readAt,
        createdAt: iso(row.createdAt),
      })),
    };
  } catch (err) {
    return fail(err);
  }
});

export const markFloorNoticeReadServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string }) => ({ id: String(data?.id ?? "") }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("requests.read");
      await execute(
        "UPDATE RestaurantFloorNotice SET readAt = NOW() WHERE tenantId = ? AND id = ? AND readAt IS NULL",
        [session.tenantId, data.id],
      );
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
  });

export const markAllFloorNoticesReadServerFn = createServerFn({ method: "POST" }).handler(
  async () => {
    try {
      const session = await requireFloor("requests.read");
      await execute(
        "UPDATE RestaurantFloorNotice SET readAt = NOW() WHERE tenantId = ? AND readAt IS NULL",
        [session.tenantId],
      );
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
  },
);

export const getMyFloorAccountServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("account.self");
    const row = await queryOne<any>(
      `SELECT id, name, email, role FROM SubUser
       WHERE id = ? AND tenantId = ? AND role IN ('resto_manager','resto_waiter','resto_floor') LIMIT 1`,
      [session.id, session.tenantId],
    );
    if (!row) return { ok: false as const, error: "This login is not a floor account" };
    return {
      ok: true as const,
      account: { name: String(row.name), email: String(row.email), role: String(row.role) },
    };
  } catch (err) {
    return fail(err);
  }
});

export const updateMyFloorAccountServerFn = createServerFn({ method: "POST" })
  .validator((data: { name?: string; currentPassword?: string; newPassword?: string }) => ({
    name: clip(data?.name, 80),
    currentPassword: String(data?.currentPassword ?? ""),
    newPassword: String(data?.newPassword ?? ""),
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("account.self");
      if (!data.name) return { ok: false as const, error: "Type your name" };
      const row = await queryOne<any>(
        `SELECT id, password FROM SubUser
         WHERE id = ? AND tenantId = ? AND role IN ('resto_manager','resto_waiter','resto_floor') LIMIT 1`,
        [session.id, session.tenantId],
      );
      if (!row) return { ok: false as const, error: "This login is not a floor account" };
      if (data.newPassword) {
        const problem = validateFloorPassword(data.newPassword);
        if (problem) return { ok: false as const, error: problem };
        if (!data.currentPassword)
          return { ok: false as const, error: "Type your current password" };
        const bcrypt = await import("bcryptjs");
        const match = await bcrypt.compare(data.currentPassword, String(row.password || ""));
        if (!match) return { ok: false as const, error: "The current password is wrong" };
        const hash = await bcrypt.hash(data.newPassword, 10);
        await execute("UPDATE SubUser SET name = ?, password = ? WHERE id = ? AND tenantId = ?", [
          data.name,
          hash,
          session.id,
          session.tenantId,
        ]);
      } else {
        await execute("UPDATE SubUser SET name = ? WHERE id = ? AND tenantId = ?", [
          data.name,
          session.id,
          session.tenantId,
        ]);
      }
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
  });

// ── Kitchen delay ──────────────────────────────────────────────────────────

export const setOrderDelayServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; minutes?: number }) => ({
    id: String(data?.id ?? ""),
    minutes: Number(data?.minutes),
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("orders.write");
      if (!Number.isInteger(data.minutes) || data.minutes < 0 || data.minutes > 180) {
        return { ok: false as const, error: "Delay must be from 0 to 180 minutes" };
      }
      const result = await execute(
        `UPDATE RestaurantOrder SET delayMinutes = ?
         WHERE tenantId = ? AND id = ? AND status IN (${ACTIVE_SQL})`,
        [data.minutes || null, session.tenantId, data.id, ...ACTIVE_ORDER_STATUSES],
      );
      if (result.affectedRows === 0) return { ok: false as const, error: "Order not found" };
      return { ok: true as const };
    } catch (err) {
      return fail(err);
    }
  });

// ── Bill format and guest payment ──────────────────────────────────────────

interface BillProfile {
  businessName: string;
  address: string;
  contact: string;
  taxId: string;
  terms: string;
  logo: string;
  signature: string;
  stamp: string;
  paymentQr: string;
  taxes: { name: string; hundredths: number }[];
}

async function loadBillProfile(tenantId: string): Promise<BillProfile> {
  const [row, profile] = await Promise.all([
    queryOne<any>("SELECT * FROM RestaurantBillProfile WHERE tenantId = ? LIMIT 1", [tenantId]),
    restaurantProfile(tenantId),
  ]);
  return {
    businessName: String(row?.businessName || profile.name),
    address: String(row?.address || ""),
    contact: String(row?.contact || profile.phone),
    taxId: String(row?.taxId || ""),
    terms: String(row?.terms || ""),
    logo: String(row?.logo || ""),
    signature: String(row?.signature || ""),
    stamp: String(row?.stamp || ""),
    paymentQr: String(row?.paymentQr || ""),
    taxes: parseGstLines(row?.taxes),
  };
}

export const getBillProfileServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("billing");
    const [profile, settings] = await Promise.all([
      loadBillProfile(session.tenantId),
      loadSettings(session.tenantId),
    ]);
    return {
      ok: true as const,
      profile,
      upiId: settings.upiId,
      upiName: settings.upiName,
      currency: settings.currency,
    };
  } catch (err) {
    return fail(err);
  }
});

/** Same bill letterhead rules as the dashboard. Omitted images keep the saved ones. */
export const saveBillProfileForTenant = createServerOnlyFn(async (
  tenantId: string,
  data: Record<string, unknown>,
) => {
  const businessName = clip(data.businessName, 160);
  if (!businessName) return { ok: false as const, error: "Type the business name" };
  const current = await loadBillProfile(tenantId);
  const images: (string | null)[] = [];
  for (const key of ["logo", "signature", "stamp", "paymentQr"] as const) {
    if (data[key] == null) {
      images.push(current[key] || null);
      continue;
    }
    const image = cleanPhoto(data[key]);
    if (image === "bad") return { ok: false as const, error: "Images must be PNG, JPEG or WebP and not too large" };
    images.push(image);
  }
  const upiId = clip(data.upiId, 80);
  if (upiId && !/^[\w.-]{2,}@[A-Za-z]{2,}$/.test(upiId)) {
    return { ok: false as const, error: "A UPI ID looks like name@bank" };
  }
  const taxes = parseGstLines(data.taxes);
  await execute(
    `INSERT INTO RestaurantBillProfile
      (tenantId, businessName, address, contact, taxId, terms, logo, signature, stamp, paymentQr, taxes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       businessName = VALUES(businessName), address = VALUES(address), contact = VALUES(contact),
       taxId = VALUES(taxId), terms = VALUES(terms), logo = VALUES(logo),
       signature = VALUES(signature), stamp = VALUES(stamp), paymentQr = VALUES(paymentQr),
       taxes = VALUES(taxes)`,
    [
      tenantId,
      businessName,
      clip(data.address, 500),
      clip(data.contact, 200),
      clip(data.taxId, 40),
      clip(data.terms, 1500),
      ...images,
      JSON.stringify(taxes),
    ],
  );
  await execute(
    `INSERT INTO RestaurantOpsSettings (tenantId, upiId, upiName, taxHundredths) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE upiId = VALUES(upiId), upiName = VALUES(upiName), taxHundredths = VALUES(taxHundredths)`,
    [tenantId, upiId, clip(data.upiName, 80), gstHundredths(taxes)],
  );
  return { ok: true as const };
});

export const saveBillProfileServerFn = createServerFn({ method: "POST" })
  .validator((data: Record<string, unknown>) => data ?? {})
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("billing");
      return await saveBillProfileForTenant(session.tenantId, data);
    } catch (err) {
      return fail(err);
    }
  });

/** The mark shown on the dashboard, the kitchen screen and printed bills. */
export const getRestaurantMarkServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("overview");
    const profile = await loadBillProfile(session.tenantId);
    return { ok: true as const, logo: profile.logo, name: profile.businessName };
  } catch (err) {
    return fail(err);
  }
});

export const saveRestaurantLogoServerFn = createServerFn({ method: "POST" })
  .validator((data: { logo?: string }) => ({ logo: String(data?.logo ?? "") }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("billing");
      const logo = cleanPhoto(data.logo);
      if (logo === "bad") {
        return { ok: false as const, error: "Use a PNG, JPEG or WebP logo under 5 MB" };
      }
      const current = await loadBillProfile(session.tenantId);
      await execute(
        `INSERT INTO RestaurantBillProfile (tenantId, businessName, logo)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE logo = VALUES(logo)`,
        [session.tenantId, current.businessName || "Restaurant", logo],
      );
      if (logo == null) {
        const photoTable =
          session.role === "location" ? "Location" : session.role === "admin" ? "User" : "SubUser";
        await execute(`UPDATE ${photoTable} SET profilePhoto = NULL WHERE id = ? AND tenantId = ?`, [
          session.id,
          session.tenantId,
        ]);
      }
      return { ok: true as const, logo: logo ?? "" };
    } catch (err) {
      return fail(err);
    }
  });

/**
 * Bill letterhead for a guest's own order. The payment QR is sent while money is
 * due; the signature and stamp only once the bill is paid.
 */
export const getDineBillProfileServerFn = createServerFn({ method: "GET" })
  .validator((data: { token?: string }) => ({ token: String(data?.token ?? "") }))
  .handler(async ({ data }) => {
    try {
      const tracking = cleanToken(data.token);
      const row = tracking
        ? await queryOne<any>(
            "SELECT tenantId, paymentStatus FROM RestaurantOrder WHERE trackingToken = ? LIMIT 1",
            [tracking],
          )
        : null;
      if (!row) return { ok: false as const, error: "This order link is not valid" };
      const profile = await loadBillProfile(String(row.tenantId));
      const paid = row.paymentStatus === "paid";
      return {
        ok: true as const,
        profile: {
          ...profile,
          signature: paid ? profile.signature : "",
          stamp: paid ? profile.stamp : "",
          paymentQr: paid ? "" : profile.paymentQr,
        },
      };
    } catch (err) {
      return fail(err);
    }
  });

/**
 * The guest says they have paid. A UPI transfer goes straight to the
 * restaurant's bank, so nothing here can verify it: staff confirm it in
 * Payments, and only that marks the bill paid.
 */
export const claimDinePaymentServerFn = createServerFn({ method: "POST" })
  .validator((data: { token?: string; reference?: string }) => ({
    token: String(data?.token ?? ""),
    reference: clip(data?.reference, 40),
  }))
  .handler(async ({ data }) => {
    try {
      const limited = publicLimitError("request", data.token);
      if (limited) return { ok: false as const, error: limited };
      const tracking = cleanToken(data.token);
      const row = tracking
        ? await queryOne<any>(
            `SELECT id, tenantId, orderNo, tableName, status, totalMinor, paidMinor
             FROM RestaurantOrder WHERE trackingToken = ? LIMIT 1`,
            [tracking],
          )
        : null;
      if (!row) return { ok: false as const, error: "This order link is not valid" };
      if (row.status === "cancelled") {
        return { ok: false as const, error: "Nothing is due on this order" };
      }
      if (balanceMinor(asNumber(row.totalMinor), asNumber(row.paidMinor)) <= 0) {
        return { ok: true as const, paid: true };
      }
      await ensureOrderColumns();
      const markedPaid = await withTransaction(async (conn) => {
        const rows = await conn.query(
          "SELECT * FROM RestaurantOrder WHERE trackingToken = ? LIMIT 1 FOR UPDATE",
          [tracking],
        );
        const locked = rows?.[0];
        if (!locked) throw new FloorError("This order link is not valid");
        const due = balanceMinor(asNumber(locked.totalMinor), asNumber(locked.paidMinor));
        if (locked.status === "cancelled" || due <= 0) return null;
        const reference = data.reference || "UPI";
        await conn.query(
          `INSERT INTO RestaurantOrderPayment
            (id, orderId, tenantId, method, amountMinor, reference, refunded, createdAt)
           VALUES (?, ?, ?, 'upi', ?, ?, 0, NOW())`,
          [randomUUID(), locked.id, locked.tenantId, due, reference],
        );
        await conn.query(
          `UPDATE RestaurantOrder
             SET paidMinor = ?, paymentStatus = 'paid', paymentClaimRef = ?, paymentClaimedAt = NOW()
           WHERE id = ?`,
          [asNumber(locked.paidMinor) + due, reference, locked.id],
        );
        return {
          tableId: locked.tableId ? String(locked.tableId) : "",
          wasBilled: Boolean(locked.billedAt),
        };
      });
      if (markedPaid) {
        const tenantId = String(row.tenantId);
        const orderId = String(row.id);
        // Paying counts as the bill: issue it (PDF on WhatsApp, staff pop-up)
        // unless the guest already generated it, then send the paid copy.
        let issued = false;
        if (markedPaid.tableId && !markedPaid.wasBilled) {
          const tableRow = await queryOne<any>(
            `SELECT id, tenantId, locationId, name, area, seatCapacity, state, floorStatus, qrToken, assignedStaffId
               FROM RestaurantTable WHERE tenantId = ? AND id = ? LIMIT 1`,
            [tenantId, markedPaid.tableId],
          );
          if (tableRow) issued = Boolean(await issueTableBill(mapTable(tableRow), "paid", orderId));
        }
        if (!issued) {
          await execute(
            "UPDATE RestaurantOrder SET billedAt = COALESCE(billedAt, NOW()) WHERE tenantId = ? AND id = ?",
            [tenantId, orderId],
          );
          await settleTableIfPaid(tenantId, orderId);
          const whatsapp = await notifyPaidBill(tenantId, orderId);
          const paidOrder = await readOrder(tenantId, orderId);
          if (paidOrder) {
            await recordBillAlert({
              tenantId,
              locationId: null,
              tableName: paidOrder.tableName,
              orderNos: [paidOrder.orderNo],
              guestName: paidOrder.guestName,
              phone: paidOrder.guestPhone,
              totalMinor: paidOrder.totalMinor,
              dueMinor: paidOrder.balanceMinor,
              whatsapp: whatsapp ?? { state: "no_phone", detail: "No WhatsApp number on this bill" },
              kind: "paid",
            });
          }
          await notice(
            tenantId,
            `Payment received: order #${asNumber(row.orderNo)} ${String(row.tableName || "")}`.trim(),
            "Payments",
            orderId,
          );
        }
      }
      return { ok: true as const, paid: true };
    } catch (err) {
      return fail(err);
    }
  });

// ── One-time restaurant setup ──────────────────────────────────────────────

export const getSetupStatusServerFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const session = await requireFloor("qrSettings");
    const count = async (table: string) =>
      asNumber(
        (
          await queryOne<any>(`SELECT COUNT(*) AS total FROM ${table} WHERE tenantId = ?`, [
            session.tenantId,
          ])
        )?.total,
      );
    const [done, hours, areas, tables, dishes] = await Promise.all([
      count("RestaurantSetupState"),
      count("RestaurantHours"),
      count("RestaurantDiningArea"),
      count("RestaurantTable"),
      count("RestaurantMenuItem"),
    ]);
    return {
      ok: true as const,
      // Restaurants configured before the guide existed are not asked again.
      complete: done > 0 || (hours > 0 && tables > 0),
      hours,
      areas,
      tables,
      dishes,
    };
  } catch (err) {
    return fail(err);
  }
});

export const completeSetupServerFn = createServerFn({ method: "POST" }).handler(async () => {
  try {
    const session = await requireFloor("qrSettings");
    await execute(
      "INSERT IGNORE INTO RestaurantSetupState (tenantId, completedAt) VALUES (?, NOW())",
      [session.tenantId],
    );
    return { ok: true as const };
  } catch (err) {
    return fail(err);
  }
});

// ── Menu card import (AI) ──────────────────────────────────────────────────

const MENU_FILE_TYPES = ["image/png", "image/jpeg", "image/webp", "application/pdf"];

const MENU_PROMPT = `Read this restaurant menu card and list every item on it.
Return JSON: {"categories":[{"name":string,"dishes":[{"name":string,"price":number|null,"description":string,"diet":"veg"|"nonveg"|"egg"|"vegan"}]}]}
Rules: copy names and prices exactly as printed. Use null when no price is printed. Never invent items.
When an item has several sizes, make one entry per size, for example "Paneer Tikka (Half)".
Description is empty when the card has none. Decide diet from the card's marks or the ingredients.`;

export const importMenuCardServerFn = createServerFn({ method: "POST" })
  .validator((data: { files?: { mimeType: string; base64: string }[] }) => ({
    files: Array.isArray(data?.files) ? data.files : [],
  }))
  .handler(async ({ data }) => {
    try {
      await requireFloor("menu.write");
      if (data.files.length < 1 || data.files.length > 4)
        return { ok: false as const, error: "Choose between 1 and 4 pages" };
      for (const file of data.files) {
        if (!MENU_FILE_TYPES.includes(file.mimeType))
          return { ok: false as const, error: "Use a JPEG, PNG, WebP or PDF menu card" };
        if (String(file.base64).length > 7_000_000)
          return { ok: false as const, error: "Each file must be under 5 MB" };
      }
      const { aiGenerate, aiUserMessage } = await import("./ai-client");
      let text: string;
      try {
        text = (
          await aiGenerate({
            prompt: MENU_PROMPT,
            json: true,
            temperature: 0,
            maxOutputTokens: 8000,
            timeoutMs: 90_000,
            attachments: data.files,
            tag: "Menu import",
          })
        ).text;
      } catch (err) {
        return {
          ok: false as const,
          error: aiUserMessage(err, "The menu card could not be read. Try a sharper photo."),
        };
      }
      const categories = parseMenuDraft(text);
      if (!categories.length)
        return { ok: false as const, error: "No dishes were found on that card" };
      return { ok: true as const, categories };
    } catch (err) {
      return fail(err);
    }
  });

export const publishMenuDraftServerFn = createServerFn({ method: "POST" })
  .validator((data: { categories?: MenuDraftCategory[] }) => ({
    categories: Array.isArray(data?.categories) ? data.categories.slice(0, 60) : [],
  }))
  .handler(async ({ data }) => {
    try {
      const session = await requireFloor("menu.write");
      const items = data.categories.flatMap((category) => category.dishes ?? []);
      if (!items.length) return { ok: false as const, error: "There is nothing to add" };
      if (items.length > 500)
        return { ok: false as const, error: "Add at most 500 dishes at a time" };
      const unpriced = items.find((dish) => majorToMinor(dish.price) == null);
      if (unpriced)
        return { ok: false as const, error: `Enter a price for ${clip(unpriced.name, 120)}` };
      let added = 0;
      let skipped = 0;
      await withTransaction(async (conn) => {
        let order = 0;
        for (const category of data.categories) {
          const name = clip(category.name, 80) || "Menu";
          order += 1;
          const found = await conn.query(
            "SELECT id FROM RestaurantMenuCategory WHERE tenantId = ? AND locationId <=> ? AND name = ? LIMIT 1",
            [session.tenantId, session.locationId, name],
          );
          let categoryId = found?.[0]?.id ? String(found[0].id) : "";
          if (!categoryId) {
            categoryId = randomUUID();
            await conn.query(
              `INSERT INTO RestaurantMenuCategory
                (id, tenantId, locationId, name, description, displayOrder, showOnQr, createdAt)
               VALUES (?, ?, ?, ?, '', ?, 1, NOW())`,
              [categoryId, session.tenantId, session.locationId, name, order],
            );
          }
          let sort = 0;
          for (const dish of category.dishes ?? []) {
            const dishName = clip(dish.name, 120);
            if (!dishName) continue;
            sort += 1;
            const exists = await conn.query(
              "SELECT id FROM RestaurantMenuItem WHERE tenantId = ? AND categoryId = ? AND name = ? LIMIT 1",
              [session.tenantId, categoryId, dishName],
            );
            if (exists?.length) {
              skipped += 1;
              continue;
            }
            const diet = DIET_TYPES.includes(dish.diet as DietType) ? dish.diet : "veg";
            await conn.query(
              `INSERT INTO RestaurantMenuItem
                (id, tenantId, locationId, categoryId, name, priceMinor, description, displayOrder,
                 state, dietType, prepMinutes, photoUrl, chefsPick, createdAt)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'available', ?, NULL, NULL, 0, NOW())`,
              [
                randomUUID(),
                session.tenantId,
                session.locationId,
                categoryId,
                dishName,
                majorToMinor(dish.price),
                clip(dish.description, 1000),
                sort,
                diet,
              ],
            );
            added += 1;
          }
        }
      });
      return { ok: true as const, added, skipped };
    } catch (err) {
      return fail(err);
    }
  });
