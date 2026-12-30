// Pure restaurant service-floor rules. No database and no server imports, so the
// guest page and the dashboard can share the bill, the status path, and the
// job permissions without pulling MariaDB into the browser.

export const OPS_NAV_ENTRIES = [
  "Live Orders",
  "Kitchen",
  "Requests",
  "Tables",
  "Waiting Area",
  "Menu",
  "Payments",
  "Billing Setup",
  "QR Codes",
  "Sales",
  "Staff",
  "QR Settings",
  "My Account",
] as const;

export type OpsNavEntry = (typeof OPS_NAV_ENTRIES)[number];

export const ORDER_STATUSES = [
  "placed",
  "accepted",
  "preparing",
  "ready",
  "served",
  "completed",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ACTIVE_ORDER_STATUSES: readonly OrderStatus[] = [
  "placed",
  "accepted",
  "preparing",
  "ready",
  "served",
];

export const PAYMENT_STATUSES = ["unpaid", "partial", "paid", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_METHODS = ["cash", "upi", "card", "online", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const REQUEST_TYPES = ["waiter", "bill", "water", "cleaning", "other"] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];

export const DIET_TYPES = ["veg", "nonveg", "egg", "vegan"] as const;
export type DietType = (typeof DIET_TYPES)[number];

export const FLOOR_ROLES = ["resto_manager", "resto_waiter", "resto_floor"] as const;
export type FloorRole = (typeof FLOOR_ROLES)[number];

export const NOTIFY_EVENTS = [
  "order_received",
  "order_accepted",
  "order_ready",
  "order_thanks",
  "order_cancelled",
  "staff_new_order",
  "staff_request",
] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];

export const FLOOR_ACTIONS = [
  "overview",
  "orders.read",
  "orders.write",
  "kitchen.read",
  "payments.read",
  "payments.record",
  "payments.refund",
  "billing",
  "requests.read",
  "requests.resolveOne",
  "requests.resolveAll",
  "tables.read",
  "tables.status",
  "tables.write",
  "menu.read",
  "menu.write",
  "qr.read",
  "qr.rotate",
  "feedback",
  "sales",
  "team",
  "alerts",
  "qrSettings",
  "account.self",
] as const;
export type FloorAction = (typeof FLOOR_ACTIONS)[number];

const ADMIN_ONLY: readonly FloorAction[] = ["sales", "team", "alerts", "qrSettings"];
const WAITER_ACTIONS: readonly FloorAction[] = [
  "orders.read",
  "orders.write",
  "requests.read",
  "requests.resolveOne",
];
const RECEPTION_ACTIONS: readonly FloorAction[] = [
  ...WAITER_ACTIONS,
  "overview",
  "payments.record",
  "tables.read",
  "tables.status",
  "kitchen.read",
  "payments.read",
  "billing",
  "menu.read",
  "qr.read",
  "feedback",
];
const FLOOR_ACTIONS_ONLY: readonly FloorAction[] = [
  "overview",
  "requests.read",
  "requests.resolveOne",
  "tables.read",
];

/** What a signed-in restaurant role may do on the service floor. */
export function floorAllows(role: string | null | undefined, action: FloorAction): boolean {
  const r = String(role ?? "");
  if (action === "account.self") return isFloorRole(r);
  if (r === "admin" || r === "resto_manager") return true;
  if (r === "location") return !ADMIN_ONLY.includes(action) || action === "sales";
  if (r === "resto_waiter") return WAITER_ACTIONS.includes(action);
  if (r === "reception") return RECEPTION_ACTIONS.includes(action);
  if (r === "resto_floor") return FLOOR_ACTIONS_ONLY.includes(action);
  return false;
}

/**
 * Sidebar entries for this login. `null` is not used: every role gets an
 * explicit list so a floor login cannot open Settings by leaving it in
 * localStorage.
 */
export function filterRestaurantDashboardTabs(
  role: string | null | undefined,
  tabs: readonly string[],
): string[] {
  const r = String(role ?? "admin");
  const ops = new Set<string>(OPS_NAV_ENTRIES);
  if (r === "admin") return tabs.filter((tab) => tab !== "My Account");
  if (r === "location") {
    return tabs.filter(
      (tab) => tab !== "Staff" && tab !== "QR Settings" && tab !== "My Account",
    );
  }
  if (r === "resto_manager") return [...tabs];
  if (r === "resto_waiter") {
    const allow = new Set(["Live Orders", "Requests"]);
    return tabs.filter((tab) => allow.has(tab));
  }
  if (r === "resto_floor") {
    const allow = new Set(["Overview", "Requests", "Tables", "My Account"]);
    return tabs.filter((tab) => allow.has(tab));
  }
  if (r === "reception") {
    return tabs.filter(
      (tab) =>
        !ops.has(tab) ||
        [
          "Live Orders",
          "Kitchen",
          "Requests",
          "Tables",
          "Waiting Area",
          "Menu",
          "Payments",
          "Billing Setup",
          "QR Codes",
        ].includes(tab),
    );
  }
  return tabs.filter((tab) => !ops.has(tab));
}

/** A repeated staff payment. An empty reference only blocks a double-click. */
export function duplicatePaymentBlock(
  prior: { reference: string; ageMs: number } | null,
): string | null {
  if (!prior) return null;
  if (prior.reference.trim()) return "A payment with this reference is already on the bill";
  if (prior.ageMs >= 0 && prior.ageMs < 20_000) return "This payment was just recorded";
  return null;
}

/** Empty when the Google review link can be offered to a guest. */
export function googleReviewProblem(url: unknown): string | null {
  const value = String(url ?? "").trim();
  if (!value) {
    return "Add a Google review link in QR Settings. Guests who rate 4 or 5 stars are not offered a review link until this is set.";
  }
  if (!/^https:\/\/\S+$/i.test(value)) return "The Google review link must start with https://";
  return null;
}

/** Guest table orders. Keyed by the table token, not by IP. */
export const PUBLIC_ORDER_LIMIT = { max: 6, windowMs: 10 * 60 * 1000 } as const;
/** Guest waiter, water, bill and cleaning calls. Keyed by the table token. */
export const PUBLIC_REQUEST_LIMIT = { max: 20, windowMs: 10 * 60 * 1000 } as const;

/**
 * Sliding window. A rejected call is not stored, so the window stays anchored
 * to the attempts that were allowed.
 */
export function takeRateLimit(
  hits: readonly number[],
  nowMs: number,
  max: number,
  windowMs: number,
): { allowed: boolean; hits: number[] } {
  const recent = hits.filter((stamp) => nowMs - stamp < windowMs);
  if (recent.length >= max) return { allowed: false, hits: recent };
  return { allowed: true, hits: [...recent, nowMs] };
}

/**
 * Claims an empty QR token. `writeIfEmpty` must return false when another
 * caller already stored a token, and must not keep the rejected proposal.
 * The result is always a token that `read` can see, never an unsaved proposal.
 * Null means every attempt lost and the row is still empty.
 */
export async function claimQrToken(input: {
  read: () => Promise<string | null> | string | null;
  writeIfEmpty: (proposed: string) => Promise<boolean> | boolean;
  propose: () => string;
}): Promise<string | null> {
  const existing = await input.read();
  if (existing) return existing;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const proposed = input.propose();
    const wrote = await input.writeIfEmpty(proposed);
    if (wrote) return proposed;
    const saved = await input.read();
    if (saved) return saved;
  }
  return (await input.read()) || null;
}

/** Null category stays uncategorised. A missing or foreign category is refused. */
export function categoryOwnershipError(
  categoryId: string | null,
  ownerTenantId: string | null,
  tenantId: string,
): string | null {
  if (!categoryId) return null;
  if (!ownerTenantId || ownerTenantId !== tenantId) return "That category is not on this menu";
  return null;
}

/**
 * A dish may be ordered only from the menu of the same branch.
 * Null is the primary menu, not a menu shared with every branch.
 */
export function menuLocationMatches(
  itemLocationId: string | null | undefined,
  orderLocationId: string | null | undefined,
): boolean {
  return (itemLocationId ?? null) === (orderLocationId ?? null);
}

/** Local copy when a notice points at a record that is no longer on the desk. */
export function noticeRecordMissing(kind: "order" | "request", present: boolean): string | null {
  if (present) return null;
  if (kind === "order") return "This order is no longer on this desk";
  return "This request is no longer on this desk";
}

export function isFloorRole(role: string | null | undefined): boolean {
  return FLOOR_ROLES.includes(String(role) as FloorRole);
}

export function floorRoleLabel(role: string | null | undefined): string | null {
  if (role === "resto_manager") return "Manager";
  if (role === "resto_waiter") return "Waiter";
  if (role === "resto_floor") return "Floor staff";
  return null;
}

/**
 * A guest call rings this login when the table has no one assigned, or when
 * it is assigned to this person. Other logins can still see the request.
 */
export function hearsTableCall(
  assigneeId: string | null | undefined,
  userId: string | null | undefined,
): boolean {
  const assignee = String(assigneeId ?? "").trim();
  if (!assignee) return true;
  return assignee === String(userId ?? "");
}

/**
 * A waiter call rings only the waiter it was assigned to. Other calls keep
 * `hearsTableCall`, including an unassigned call that anyone on the floor hears.
 */
export function hearsStaffRequest(
  type: string | null | undefined,
  assigneeId: string | null | undefined,
  userId: string | null | undefined,
): boolean {
  if (String(type ?? "") === "waiter") {
    const assignee = String(assigneeId ?? "").trim();
    return assignee !== "" && assignee === String(userId ?? "");
  }
  return hearsTableCall(assigneeId, userId);
}

/**
 * Who should take a new waiter call. The waiter already covering the table
 * gets it when they are as free as anyone else. Otherwise the waiter with
 * the fewest open calls is chosen. No waiter means nobody is alerted.
 */
export function pickWaiterForCall(input: {
  tableWaiterId?: string | null;
  waiters: readonly { id: string; openCalls: number }[];
}): string | null {
  const waiters = input.waiters
    .map((waiter) => ({
      id: String(waiter.id ?? "").trim(),
      openCalls: Math.max(0, Math.trunc(Number(waiter.openCalls)) || 0),
    }))
    .filter((waiter) => waiter.id);
  if (!waiters.length) return null;
  const ranked = [...waiters].sort(
    (a, b) => a.openCalls - b.openCalls || a.id.localeCompare(b.id),
  );
  const lightest = ranked[0];
  const covering = waiters.find((waiter) => waiter.id === String(input.tableWaiterId ?? "").trim());
  if (covering && covering.openCalls <= lightest.openCalls) return covering.id;
  return lightest.id;
}

export interface BillInput {
  subtotalMinor: number;
  /** Percent times 100. 5% is 500. 18% is 1800. */
  serviceHundredths: number;
  taxHundredths: number;
  discountMinor: number;
  /** Named taxes, such as CGST and SGST. When set, they replace `taxHundredths`. */
  taxes?: readonly { name: string; hundredths: number }[];
}

export interface BillBreakdown {
  subtotalMinor: number;
  serviceMinor: number;
  taxMinor: number;
  discountMinor: number;
  totalMinor: number;
  taxLines: { name: string; minor: number }[];
}

export interface GstLine {
  name: string;
  hundredths: number;
}

/** CGST, SGST, IGST, VAT, or any other name, up to eight lines. */
export function parseGstLines(value: unknown): GstLine[] {
  let raw = value;
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return [];
    try {
      raw = JSON.parse(text);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  const lines: GstLine[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const name = String((item as { name?: unknown }).name ?? "")
      .trim()
      .slice(0, 24);
    const hundredths = Math.round(Number((item as { hundredths?: unknown }).hundredths));
    if (!name || !Number.isFinite(hundredths) || hundredths <= 0 || hundredths > 10_000) continue;
    lines.push({ name, hundredths });
    if (lines.length === 8) break;
  }
  return lines;
}

export function gstHundredths(lines: readonly GstLine[]): number {
  return lines.reduce((sum, line) => sum + line.hundredths, 0);
}

/** Percent of an integer minor amount. Half-paise rounds to the nearest paise. */
export function percentOf(baseMinor: number, hundredths: number): number {
  const base = Math.max(0, Math.trunc(baseMinor));
  const rate = Math.max(0, Math.trunc(hundredths));
  if (base === 0 || rate === 0) return 0;
  return Math.round((base * rate) / 10_000);
}

/**
 * Service charge is a percent of the subtotal. Tax is a percent of subtotal
 * plus service charge. Discount comes off the end and cannot take the total
 * below zero.
 */
export function computeBill(input: BillInput): BillBreakdown {
  const subtotalMinor = Math.max(0, Math.trunc(input.subtotalMinor));
  const serviceMinor = percentOf(subtotalMinor, input.serviceHundredths);
  const named = parseGstLines(input.taxes);
  const source = named.length
    ? named
    : input.taxHundredths > 0
      ? [{ name: "Tax", hundredths: Math.trunc(input.taxHundredths) }]
      : [];
  const base = subtotalMinor + serviceMinor;
  const taxLines = source.map((line) => ({
    name: line.name,
    minor: percentOf(base, line.hundredths),
  }));
  const taxMinor = taxLines.reduce((sum, line) => sum + line.minor, 0);
  const beforeDiscount = subtotalMinor + serviceMinor + taxMinor;
  const discountMinor = Math.min(beforeDiscount, Math.max(0, Math.trunc(input.discountMinor)));
  return {
    subtotalMinor,
    serviceMinor,
    taxMinor,
    discountMinor,
    totalMinor: beforeDiscount - discountMinor,
    taxLines,
  };
}

export interface ExtrasBillInput {
  subtotalMinor: number;
  serviceMinor: number;
  taxMinor: number;
  discountMinor: number;
  totalMinor: number;
  paidMinor: number;
  taxLines: readonly { name: string; minor: number }[];
  addedSubtotalMinor: number;
  serviceHundredths: number;
  taxHundredths: number;
  taxes?: readonly { name: string; hundredths: number }[];
}

export interface ExtrasBill {
  subtotalMinor: number;
  serviceMinor: number;
  taxMinor: number;
  discountMinor: number;
  totalMinor: number;
  balanceMinor: number;
  taxLines: { name: string; minor: number }[];
}

/**
 * Bill after menu items are added at collection. Existing discount stays.
 * Service and tax apply only to the new dishes, using the current rates.
 */
export function extrasOnBill(input: ExtrasBillInput): ExtrasBill | string {
  const added = Math.trunc(input.addedSubtotalMinor);
  if (!Number.isFinite(added) || added < 0) return "Extra items cannot reduce the bill";
  const paidMinor = Math.max(0, Math.trunc(input.paidMinor));
  if (added === 0) {
    const totalMinor = Math.max(0, Math.trunc(input.totalMinor));
    return {
      subtotalMinor: Math.max(0, Math.trunc(input.subtotalMinor)),
      serviceMinor: Math.max(0, Math.trunc(input.serviceMinor)),
      taxMinor: Math.max(0, Math.trunc(input.taxMinor)),
      discountMinor: Math.max(0, Math.trunc(input.discountMinor)),
      totalMinor,
      balanceMinor: Math.max(0, totalMinor - paidMinor),
      taxLines: input.taxLines.map((line) => ({
        name: line.name,
        minor: Math.max(0, Math.trunc(line.minor)),
      })),
    };
  }
  const extra = computeBill({
    subtotalMinor: added,
    serviceHundredths: input.serviceHundredths,
    taxHundredths: input.taxHundredths,
    discountMinor: 0,
    taxes: input.taxes,
  });
  const subtotalMinor = Math.max(0, Math.trunc(input.subtotalMinor)) + extra.subtotalMinor;
  const serviceMinor = Math.max(0, Math.trunc(input.serviceMinor)) + extra.serviceMinor;
  const seeded =
    input.taxLines.length > 0
      ? input.taxLines.map((line) => ({
          name: line.name,
          minor: Math.max(0, Math.trunc(line.minor)),
        }))
      : [];
  const seededSum = seeded.reduce((sum, line) => sum + line.minor, 0);
  const gap = Math.max(0, Math.trunc(input.taxMinor) - seededSum);
  const taxMap = new Map<string, number>();
  for (const line of seeded) taxMap.set(line.name, (taxMap.get(line.name) ?? 0) + line.minor);
  if (gap > 0) taxMap.set("Tax", (taxMap.get("Tax") ?? 0) + gap);
  for (const line of extra.taxLines) taxMap.set(line.name, (taxMap.get(line.name) ?? 0) + line.minor);
  const taxLines = [...taxMap.entries()]
    .filter(([, minor]) => minor > 0)
    .map(([name, minor]) => ({ name, minor }));
  const taxMinor = taxLines.reduce((sum, line) => sum + line.minor, 0);
  const before = subtotalMinor + serviceMinor + taxMinor;
  const discountMinor = Math.min(before, Math.max(0, Math.trunc(input.discountMinor)));
  const totalMinor = before - discountMinor;
  if (totalMinor < paidMinor) return "These items would make the bill less than what is already paid";
  return {
    subtotalMinor,
    serviceMinor,
    taxMinor,
    discountMinor,
    totalMinor,
    balanceMinor: totalMinor - paidMinor,
    taxLines,
  };
}

export function paymentStatusFrom(
  totalMinor: number,
  paidMinor: number,
  anyRefund: boolean,
): PaymentStatus {
  const paid = Math.max(0, Math.trunc(paidMinor));
  const total = Math.max(0, Math.trunc(totalMinor));
  if (paid <= 0) return anyRefund ? "refunded" : "unpaid";
  if (paid >= total) return "paid";
  return "partial";
}

export function balanceMinor(totalMinor: number, paidMinor: number): number {
  return Math.max(0, Math.trunc(totalMinor) - Math.max(0, Math.trunc(paidMinor)));
}

/** Rupees (or other 2-decimal currency) typed by staff, as integer paise. */
export function majorToMinor(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value < 0 || value > 1_000_000) return null;
    return Math.round(value * 100);
  }
  const text = String(value ?? "")
    .trim()
    .replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return null;
  return Math.round(n * 100);
}

export function minorToMajor(minor: number): string {
  return (Math.trunc(minor) / 100).toFixed(2);
}

export function formatMoney(minor: number, currency = "INR"): string {
  const value = minorToMajor(minor);
  if (currency === "INR") return `₹${value}`;
  return `${currency} ${value}`;
}

/** 10-digit Indian mobile, or null when the text is not one. */
export function normaliseMobile(input: unknown): string | null {
  const digits = String(input ?? "").replace(/\D/g, "");
  const ten =
    digits.length === 10
      ? digits
      : digits.length === 12 && digits.startsWith("91")
        ? digits.slice(2)
        : digits.length === 11 && digits.startsWith("0")
          ? digits.slice(1)
          : "";
  if (!/^[6-9]\d{9}$/.test(ten)) return null;
  return ten;
}

export function validateFloorPassword(password: unknown): string | null {
  const value = String(password ?? "");
  if (value.length < 8) return "Password must be at least 8 characters";
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    return "Password must contain a letter and a number";
  }
  return null;
}

export function validateEmail(email: unknown): string | null {
  const value = String(email ?? "")
    .trim()
    .toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || value.length > 255) return null;
  return value;
}

export function clip(value: unknown, max: number): string {
  return String(value ?? "")
    .trim()
    .slice(0, max);
}

export function isOrderStatus(value: unknown): value is OrderStatus {
  return ORDER_STATUSES.includes(value as OrderStatus);
}

export function isActiveStatus(status: OrderStatus): boolean {
  return ACTIVE_ORDER_STATUSES.includes(status);
}

/** The usual one-click forward step. Ready and Served can also jump to Completed. */
export function nextOrderStatus(status: OrderStatus): OrderStatus | null {
  switch (status) {
    case "placed":
      return "accepted";
    case "accepted":
      return "preparing";
    case "preparing":
      return "ready";
    case "ready":
      return "served";
    case "served":
      return "completed";
    default:
      return null;
  }
}

export function canMoveOrder(from: OrderStatus, to: OrderStatus): boolean {
  if (!isActiveStatus(from)) return false;
  if (to === "cancelled") return true;
  if (to === "completed" && (from === "ready" || from === "served")) return true;
  if (from === "placed" && to === "preparing") return true;
  if (from === "accepted" && to === "ready") return true;
  return nextOrderStatus(from) === to;
}

export type GuestNotifyEvent =
  | "order_accepted"
  | "order_ready"
  | "order_thanks"
  | "order_cancelled";

/** Which guest text a status move sends, if any. */
export function guestEventForMove(from: OrderStatus, to: OrderStatus): GuestNotifyEvent | null {
  if (to === "cancelled") return "order_cancelled";
  if (to === "accepted") return "order_accepted";
  if (to === "preparing" && from === "placed") return "order_accepted";
  if (to === "ready") return "order_ready";
  if (to === "completed") return "order_thanks";
  return null;
}

export function guestStatusLine(status: OrderStatus, reason?: string | null): string {
  switch (status) {
    case "placed":
      return "Order received";
    case "accepted":
      return "Accepted by the restaurant";
    case "preparing":
      return "Being prepared";
    case "ready":
      return "Ready to serve";
    case "served":
      return "Served. Enjoy your meal!";
    case "completed":
      return "Completed. Thank you!";
    case "cancelled":
      return reason && reason.trim() ? `Cancelled: ${reason.trim()}` : "Cancelled";
    default:
      return "Order received";
  }
}

/** Tracker steps. Cancelled is not a step. */
export function trackerStep(status: OrderStatus): number {
  if (status === "placed" || status === "accepted") return 0;
  if (status === "preparing") return 1;
  if (status === "ready") return 2;
  if (status === "served" || status === "completed") return 3;
  return 0;
}

export const TRACKER_STEPS = ["Received", "Preparing", "Ready", "Served"] as const;

export function orderColumn(status: OrderStatus): "new" | "kitchen" | "ready" | "served" | null {
  if (status === "placed") return "new";
  if (status === "accepted" || status === "preparing") return "kitchen";
  if (status === "ready") return "ready";
  if (status === "served") return "served";
  return null;
}

export function kitchenLane(status: OrderStatus): "new" | "preparing" | "ready" | null {
  // Accepted means staff took the order; the kitchen has not started it yet,
  // so its next step is "Start cooking", not "Ready".
  if (status === "placed" || status === "accepted") return "new";
  if (status === "preparing") return "preparing";
  if (status === "ready") return "ready";
  return null;
}

/** Neutral under 10 minutes, amber from 10, red from 20. */
export function ageTone(ageMs: number): "neutral" | "amber" | "red" {
  if (ageMs >= 20 * 60 * 1000) return "red";
  if (ageMs >= 10 * 60 * 1000) return "amber";
  return "neutral";
}

export function formatAge(ageMs: number): string {
  const mins = Math.max(0, Math.floor(ageMs / 60000));
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${mins % 60}m`;
}

export function tableDisplay(tableName: string | null | undefined, service: string): string {
  const name = String(tableName ?? "").trim();
  if (name) return name;
  if (service === "takeaway") return "Takeaway";
  return "Counter";
}

export function requestLabel(type: string): string {
  switch (type) {
    case "waiter":
      return "Call waiter";
    case "bill":
      return "Bill requested";
    case "water":
      return "Water";
    case "cleaning":
      return "Clean table";
    default:
      return "Other";
  }
}

export function dietLabel(diet: string): string {
  if (diet === "nonveg") return "Non-veg";
  if (diet === "egg") return "Egg";
  if (diet === "vegan") return "Vegan";
  return "Veg";
}

export function soldOutMessage(names: readonly string[]): string {
  if (names.length === 0) return "A dish is sold out";
  if (names.length === 1) return `${names[0]} is sold out`;
  return `These dishes are sold out: ${names.join(", ")}`;
}

const PLACEHOLDERS = [
  "name",
  "restaurant",
  "order",
  "table",
  "total",
  "items",
  "link",
  "request",
  "reason",
] as const;

export type TemplateValues = Partial<Record<(typeof PLACEHOLDERS)[number], string>>;

/** Unknown placeholders become empty. Missing values become empty. */
export function renderTemplate(body: string, values: TemplateValues): string {
  return String(body ?? "").replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_all, key: string) => {
    if (!PLACEHOLDERS.includes(key as (typeof PLACEHOLDERS)[number])) return "";
    return values[key as (typeof PLACEHOLDERS)[number]] ?? "";
  });
}

export function templateUsesLink(body: string): boolean {
  return /\{\{\s*link\s*\}\}/.test(body);
}

export const DEFAULT_TEMPLATES: Record<NotifyEvent, string> = {
  order_received:
    "Hi {{name}}, we received order #{{order}} at {{restaurant}} ({{table}}). Total {{total}}. Track it here: {{link}}",
  order_accepted: "Order #{{order}} at {{restaurant}} is accepted and in the kitchen. {{table}}.",
  order_ready: "Order #{{order}} is ready. {{table}} at {{restaurant}}.",
  order_thanks: "Thank you for visiting {{restaurant}}. Tell us how order #{{order}} was: {{link}}",
  order_cancelled: "Order #{{order}} at {{restaurant}} was cancelled. {{reason}}",
  staff_new_order: "New order #{{order}} · {{table}}. {{items}}. Total {{total}}.",
  staff_request: "{{table}}: {{request}}.",
};

export function upiPayLink(input: {
  vpa: string;
  name: string;
  amountMinor: number;
  note: string;
}): string {
  const params = new URLSearchParams({
    pa: input.vpa.trim(),
    pn: input.name.trim() || "Restaurant",
    am: minorToMajor(Math.max(0, input.amountMinor)),
    cu: "INR",
    tn: input.note.trim().slice(0, 50) || "Order",
  });
  return `upi://pay?${params.toString()}`;
}

export function wifiPayload(ssid: string, security: "wpa" | "open", password: string): string {
  const esc = (value: string) => value.replace(/([\\;,:"])/g, "\\$1");
  if (security === "open") return `WIFI:T:nopass;S:${esc(ssid)};;`;
  return `WIFI:T:WPA;S:${esc(ssid)};P:${esc(password)};;`;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface BillLine {
  quantity: number;
  name: string;
  lineTotalMinor: number;
}

export function billHtml(input: {
  restaurant: string;
  orderNo: number;
  table: string;
  when: string;
  lines: readonly BillLine[];
  bill: BillBreakdown;
  paidMinor: number;
  currency?: string;
}): string {
  const currency = input.currency || "INR";
  const rows = input.lines
    .map(
      (line) =>
        `<tr><td>${line.quantity} × ${escapeHtml(line.name)}</td><td style="text-align:right">${escapeHtml(formatMoney(line.lineTotalMinor, currency))}</td></tr>`,
    )
    .join("");
  const balance = balanceMinor(input.bill.totalMinor, input.paidMinor);
  const row = (label: string, minor: number) =>
    `<tr><td>${escapeHtml(label)}</td><td style="text-align:right">${escapeHtml(formatMoney(minor, currency))}</td></tr>`;
  return `<!doctype html><html><head><title>Bill #${input.orderNo}</title>
<style>
  body { font: 13px/1.4 ui-monospace, monospace; margin: 16px; color: #111; }
  h1 { font-size: 16px; margin: 0 0 4px; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 2px 0; vertical-align: top; }
  .rule { border-top: 1px dashed #111; }
</style></head><body>
<h1>${escapeHtml(input.restaurant)}</h1>
<div>Bill #${input.orderNo}</div>
<div>${escapeHtml(input.table)}</div>
<div>${escapeHtml(input.when)}</div>
<table style="margin-top:12px">${rows}</table>
<table style="margin-top:8px" class="rule">
${row("Subtotal", input.bill.subtotalMinor)}
${row("Service charge", input.bill.serviceMinor)}
${input.bill.taxLines.length
  ? input.bill.taxLines.map((line) => row(line.name, line.minor)).join("")
  : row("Tax", input.bill.taxMinor)}
${row("Discount", input.bill.discountMinor)}
${row("Total", input.bill.totalMinor)}
${row("Paid", input.paidMinor)}
${row("Balance", balance)}
</table>
</body></html>`;
}

/** Midnight at the start of the civil day in `timeZone`, as a UTC instant. */
export function startOfZonedDay(now: Date, timeZone: string): Date {
  const parts = zonedParts(now, timeZone);
  const utcGuess = Date.UTC(parts.year, parts.month - 1, parts.day, 0, 0, 0);
  const wall = zonedParts(new Date(utcGuess), timeZone);
  const wallAsUtc = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second,
  );
  return new Date(utcGuess - (wallAsUtc - utcGuess));
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

export function zonedHour(date: Date, timeZone: string): number {
  return zonedParts(date, timeZone).hour;
}

export function zonedDayKey(date: Date, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

function zonedParts(
  date: Date,
  timeZone: string,
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  let zone = timeZone || "Asia/Kolkata";
  try {
    Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    zone = "Asia/Kolkata";
  }
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const bag: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) bag[part.type] = part.value;
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour: Number(bag.hour) % 24,
    minute: Number(bag.minute),
    second: Number(bag.second),
  };
}

export interface CartDraftLine {
  itemId: string;
  quantity: number;
  note: string;
}

export function normaliseCart(lines: unknown): CartDraftLine[] | string {
  if (!Array.isArray(lines) || lines.length === 0) return "Add a dish before placing the order";
  if (lines.length > 40) return "An order can have at most 40 dishes";
  const out: CartDraftLine[] = [];
  for (const raw of lines) {
    if (!raw || typeof raw !== "object") return "A dish on this order is not valid";
    const row = raw as { itemId?: unknown; quantity?: unknown; note?: unknown };
    const itemId = String(row.itemId ?? "").trim();
    const quantity = Number(row.quantity);
    if (!itemId || !Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      return "Each dish needs a quantity from 1 to 50";
    }
    out.push({ itemId, quantity, note: clip(row.note, 300) });
  }
  return out;
}
