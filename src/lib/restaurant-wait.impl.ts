// Waiting-area line for a restaurant. Guests join from a QR, get a queue
// number, and the next guest is told when a table becomes free.
import { randomBytes, randomUUID } from "node:crypto";

import { execute, query, queryOne, withTransaction } from "./db";
import { clinicWaitingSlug } from "./live-queue";
import { ACTIVE_ORDER_STATUSES, normaliseMobile } from "./restaurant-ops";

let schemaReady: Promise<void> | null = null;

function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await execute(`
        CREATE TABLE IF NOT EXISTS RestaurantWaitDesk (
          tenantId VARCHAR(255) PRIMARY KEY,
          slug VARCHAR(64) NOT NULL,
          UNIQUE KEY uq_wait_slug (slug)
        ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await execute(`
        CREATE TABLE IF NOT EXISTS RestaurantWaitTicket (
          id VARCHAR(64) PRIMARY KEY,
          tenantId VARCHAR(255) NOT NULL,
          tokenNo INT NOT NULL,
          name VARCHAR(160) NOT NULL,
          phone VARCHAR(32) NOT NULL,
          dob DATE NULL,
          partySize INT NOT NULL DEFAULT 2,
          preferTableId VARCHAR(64) NULL,
          assignedTableId VARCHAR(64) NULL,
          tableName VARCHAR(120) NULL,
          status VARCHAR(20) NOT NULL,
          trackKey VARCHAR(64) NOT NULL,
          day DATE NOT NULL,
          createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          calledAt DATETIME NULL,
          UNIQUE KEY uq_wait_track (trackKey),
          KEY idx_wait_day (tenantId, day, status, tokenNo)
        ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      for (const column of [
        "assignedTableId VARCHAR(64) NULL",
        "waJoined VARCHAR(190) NULL",
        "waCalled VARCHAR(190) NULL",
        "completedAt DATETIME NULL",
      ]) {
        try {
          await execute(`ALTER TABLE RestaurantWaitTicket ADD COLUMN ${column}`);
        } catch {
          /* column already exists */
        }
      }
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

function origin(): string {
  const configured = String(process.env.APP_ORIGIN || process.env.PUBLIC_ORIGIN || "")
    .trim()
    .replace(/\/+$/, "");
  return configured || "https://bookmytime.tech";
}

function trackKey(): string {
  return randomBytes(18).toString("base64url");
}

/** Bound parameters use the connection collation, which does not match every id column. */
function cmp(column: string): string {
  return `${column} COLLATE utf8mb4_unicode_ci = ?`;
}

function line(value: string, max = 80): string {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim()
    .slice(0, max);
}

async function venue(tenantId: string) {
  const user = await queryOne<any>(
    `SELECT clinicName, phone, email
       FROM User
      WHERE ${cmp("tenantId")}
      ORDER BY createdAt ASC
      LIMIT 1`,
    [tenantId],
  );
  let profile: any = null;
  try {
    profile = await queryOne<any>(
      `SELECT clinicName, phone, email, address, whatsappNo, contactNo
         FROM ClinicProfile
        WHERE ${cmp("tenantId")}
        LIMIT 1`,
      [tenantId],
    );
  } catch {
    profile = null;
  }
  return {
    name: String(profile?.clinicName || user?.clinicName || "Restaurant").trim() || "Restaurant",
    phone: String(profile?.whatsappNo || profile?.contactNo || profile?.phone || user?.phone || ""),
    address: String(profile?.address || ""),
    email: String(profile?.email || user?.email || ""),
  };
}

export async function ensureWaitSlug(tenantId: string, name: string): Promise<string> {
  await ensureSchema();
  const current = await queryOne<any>(
    `SELECT slug FROM RestaurantWaitDesk WHERE ${cmp("tenantId")} LIMIT 1`,
    [tenantId],
  );
  if (current?.slug) return String(current.slug);
  const base = clinicWaitingSlug(name) || "restaurant";
  for (let attempt = 0; attempt < 40; attempt++) {
    const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
    try {
      await execute("INSERT INTO RestaurantWaitDesk (tenantId, slug) VALUES (?, ?)", [
        tenantId,
        candidate,
      ]);
      return candidate;
    } catch {
      const again = await queryOne<any>(
        `SELECT slug FROM RestaurantWaitDesk WHERE ${cmp("tenantId")} LIMIT 1`,
        [tenantId],
      );
      if (again?.slug) return String(again.slug);
    }
  }
  return `${base}-${tenantId.slice(0, 6)}`;
}

async function tenantBySlug(slug: string): Promise<string | null> {
  await ensureSchema();
  const row = await queryOne<any>(
    `SELECT tenantId FROM RestaurantWaitDesk WHERE ${cmp("slug")} LIMIT 1`,
    [slug],
  );
  return row?.tenantId ? String(row.tenantId) : null;
}

type TicketRow = {
  id: string;
  tokenNo: number;
  name: string;
  phone: string;
  status: string;
  tableName: string;
  trackKey: string;
  partySize: number;
  assignedTableId: string;
  createdAt: string | null;
  calledAt: string | null;
  completedAt: string | null;
  waJoined: string;
  waCalled: string;
};

function isoOrNull(value: unknown): string | null {
  if (!value) return null;
  const date = new Date(value as string);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function mapTicket(row: any): TicketRow {
  return {
    id: String(row.id),
    tokenNo: Number(row.tokenNo) || 0,
    name: String(row.name || ""),
    phone: String(row.phone || ""),
    status: String(row.status || "waiting"),
    tableName: String(row.tableName || ""),
    trackKey: String(row.trackKey || ""),
    partySize: Number(row.partySize) || 2,
    assignedTableId: String(row.assignedTableId || ""),
    createdAt: isoOrNull(row.createdAt),
    calledAt: isoOrNull(row.calledAt),
    completedAt: isoOrNull(row.completedAt),
    waJoined: String(row.waJoined || ""),
    waCalled: String(row.waCalled || ""),
  };
}

function mapScreenTicket(row: any) {
  const ticket = mapTicket(row);
  return {
    id: ticket.id,
    tokenNo: ticket.tokenNo,
    name: ticket.name,
    status: ticket.status,
    tableName: ticket.tableName,
    partySize: ticket.partySize,
  };
}

type WaState = "accepted" | "pending" | "failed" | "blocked";
type WaOutcome = { state: WaState; detail: string };

async function sendWaitTemplate(
  name: "restaurant_wait_joined" | "restaurant_table_ready",
  phone: string,
  body: string[],
  button?: string,
): Promise<WaOutcome> {
  try {
    const { getTemplateRepo } = await import("./wa-template-repo");
    const { normalizeStatus } = await import("./wa-template-model");
    const { sendTemplateMessage } = await import("./whatsapp-cloud");
    const row = await getTemplateRepo().getByNameLanguage(name, "en_US");
    const approved =
      row &&
      normalizeStatus(row.metaStatus).normalized === "APPROVED" &&
      String(row.metaCategory || "UTILITY").toUpperCase() === "UTILITY";
    if (!approved) return { state: "pending", detail: "Template is not approved by Meta yet" };
    const to = phone.length === 10 ? `91${phone}` : phone;
    const result = await sendTemplateMessage({
      to,
      templateName: name,
      language: "en_US",
      parameterFormat: "POSITIONAL",
      bodyParams: body.map((text) => ({ text: line(text) || "-" })),
      urlButtons: button ? [{ index: 0, suffix: button }] : [],
    });
    if (result.ok) return { state: "accepted", detail: "" };
    const message = String((result as { message?: unknown }).message ?? "WhatsApp did not accept the message");
    if (/WA_CLOUD_TEST_RECIPIENTS/.test(message)) {
      return { state: "blocked", detail: "Number is not on the local test allow-list" };
    }
    return { state: "failed", detail: message };
  } catch (err) {
    return { state: "failed", detail: err instanceof Error ? err.message : "WhatsApp send failed" };
  }
}

/** Saves what WhatsApp did so staff can see it, and logs failures. */
async function recordWa(id: string, field: "waJoined" | "waCalled", outcome: WaOutcome) {
  if (outcome.state === "failed") console.error(`[Wait] WhatsApp ${field} failed`, outcome.detail);
  const text = `${outcome.state}${outcome.detail ? `: ${outcome.detail}` : ""}`.slice(0, 190);
  try {
    await execute(`UPDATE RestaurantWaitTicket SET ${field} = ? WHERE id COLLATE utf8mb4_unicode_ci = ?`, [
      text,
      id,
    ]);
  } catch (err) {
    console.error("[Wait] could not save the WhatsApp result", (err as Error).message);
  }
}

/** Staff open of Waiting Area submits the two templates once if Meta has not approved them. */
let submitStarted = false;
async function ensureTemplates(actorId: string) {
  if (submitStarted) return;
  submitStarted = true;
  try {
    const { planCatalog, submitCatalogTemplates } = await import("./notify-template-catalog");
    const plan = await planCatalog();
    const names = ["restaurant_wait_joined", "restaurant_table_ready"].filter((name) => {
      const row = plan.rows.find((item) => item.name === name);
      return !row || (row.state !== "approved" && row.state !== "pending" && row.state !== "reclassified");
    });
    if (names.length === 0) return;
    await submitCatalogTemplates({ names, actorId });
  } catch {
    submitStarted = false;
  }
}

export async function getWaitDesk(actorId: string, tenantId: string) {
  await ensureSchema();
  const info = await venue(tenantId);
  const slug = await ensureWaitSlug(tenantId, info.name);
  void ensureTemplates(actorId || "staff");
  const tickets = await query<any>(
    `SELECT id, tokenNo, name, phone, status, tableName, trackKey, partySize,
            assignedTableId, createdAt, calledAt, completedAt, waJoined, waCalled
       FROM RestaurantWaitTicket
      WHERE ${cmp("tenantId")} AND day = CURDATE()
      ORDER BY tokenNo ASC`,
    [tenantId],
  );
  const tables = await query<any>(
    `SELECT id, name, seatCapacity, floorStatus
       FROM RestaurantTable
      WHERE ${cmp("tenantId")} AND state = 'active'
      ORDER BY displayOrder ASC, name ASC`,
    [tenantId],
  );
  const base = origin();
  return {
    ok: true as const,
    name: info.name,
    joinUrl: `${base}/wait/${slug}`,
    screenUrl: `${base}/${slug}/waiting-area`,
    trackBase: `${base}/wait/my/`,
    tables: tables.map((row) => ({
      id: String(row.id),
      name: String(row.name || ""),
      seats: Number(row.seatCapacity) || 0,
      status: String(row.floorStatus || "available"),
    })),
    tickets: tickets.map(mapTicket),
  };
}

export async function getPublicWaitPage(slug: string) {
  const tenantId = await tenantBySlug(slug);
  if (!tenantId) return { ok: false as const, error: "This waiting link is not active" };
  const info = await venue(tenantId);
  const tables = await query<any>(
    `SELECT id, name, area, seatCapacity, floorStatus, state
       FROM RestaurantTable
      WHERE ${cmp("tenantId")} AND state = 'active'
      ORDER BY displayOrder ASC, name ASC`,
    [tenantId],
  );
  const logo = await venueLogo(tenantId);
  return {
    ok: true as const,
    name: info.name,
    phone: info.phone,
    address: info.address,
    logo,
    tables: tables.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      area: String(row.area || ""),
      seats: Number(row.seatCapacity) || 0,
      status: String(row.floorStatus || "available"),
    })),
  };
}

export async function joinWaitLine(data: {
  slug?: string;
  name?: string;
  phone?: string;
  dob?: string;
  partySize?: number;
  tableId?: string | null;
}) {
  const tenantId = await tenantBySlug(String(data.slug ?? ""));
  if (!tenantId) return { ok: false as const, error: "This waiting link is not active" };
  const name = String(data.name ?? "").trim();
  const phone = normaliseMobile(String(data.phone ?? ""));
  if (name.length < 2) return { ok: false as const, error: "Enter the guest name" };
  if (!phone) return { ok: false as const, error: "A WhatsApp number is required" };
  const dob = /^\d{4}-\d{2}-\d{2}$/.test(String(data.dob ?? "")) ? String(data.dob) : null;
  const partySize = Math.min(20, Math.max(1, Number(data.partySize) || 2));
  let tableName = "";
  const prefer = String(data.tableId ?? "").trim();
  if (prefer) {
    const table = await queryOne<any>(
      `SELECT id, name, floorStatus FROM RestaurantTable
        WHERE ${cmp("tenantId")} AND ${cmp("id")} AND state = 'active' LIMIT 1`,
      [tenantId, prefer],
    );
    if (!table) return { ok: false as const, error: "That table is not available" };
    if (String(table.floorStatus) === "occupied")
      return { ok: false as const, error: "That table is occupied. Pick another, or join the line." };
    tableName = String(table.name || "");
  }
  const info = await venue(tenantId);
  const id = randomUUID();
  const key = trackKey();
  const tokenNo = await withTransaction(async (conn) => {
    await conn.query(
      `SELECT tenantId FROM RestaurantWaitDesk WHERE ${cmp("tenantId")} LIMIT 1 FOR UPDATE`,
      [tenantId],
    );
    const last = await conn.query(
      `SELECT COALESCE(MAX(tokenNo), 0) AS n FROM RestaurantWaitTicket
        WHERE ${cmp("tenantId")} AND day = CURDATE()`,
      [tenantId],
    );
    const nextNo = Number(last?.[0]?.n || 0) + 1;
    await conn.query(
      `INSERT INTO RestaurantWaitTicket
        (id, tenantId, tokenNo, name, phone, dob, partySize, preferTableId, tableName, status, trackKey, day)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, CURDATE())`,
      [id, tenantId, nextNo, name.slice(0, 160), phone, dob, partySize, prefer || null, tableName, key],
    );
    return nextNo;
  }, { isolationLevel: "READ COMMITTED" });
  const joinedOutcome = await sendWaitTemplate(
    "restaurant_wait_joined",
    phone,
    [line(name), line(info.name), String(tokenNo)],
    key,
  );
  await recordWa(id, "waJoined", joinedOutcome);
  const whatsapp = joinedOutcome.state === "blocked" ? "failed" : joinedOutcome.state;
  await seatNextGuest(tenantId);
  return {
    ok: true as const,
    tokenNo,
    trackUrl: `${origin()}/wait/my/${key}`,
    screenUrl: `${origin()}/${await ensureWaitSlug(tenantId, info.name)}/waiting-area`,
    whatsapp,
  };
}

export async function getWaitScreen(slug: string) {
  const tenantId = await tenantBySlug(slug);
  if (!tenantId) return { ok: false as const, error: "This screen is not active" };
  const info = await venue(tenantId);
  const tickets = await query<any>(
    `SELECT id, tokenNo, name, status, tableName, partySize
       FROM RestaurantWaitTicket
      WHERE ${cmp("tenantId")} AND day = CURDATE() AND status IN ('waiting', 'called')
      ORDER BY tokenNo ASC`,
    [tenantId],
  );
  return { ok: true as const, name: info.name, tickets: tickets.map(mapScreenTicket) };
}

async function venueLogo(tenantId: string): Promise<string> {
  try {
    const bill = await queryOne<any>(
      `SELECT logo FROM RestaurantBillProfile WHERE ${cmp("tenantId")} LIMIT 1`,
      [tenantId],
    );
    return String(bill?.logo || "");
  } catch {
    return "";
  }
}

/** Minutes between table calls today, used for the wait estimate. */
function minutesPerGuest(calledAt: unknown[]): number {
  const times = calledAt
    .map((value) => new Date(value as string).getTime())
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  const gaps: number[] = [];
  for (let index = 1; index < times.length; index += 1) {
    const minutes = (times[index] - times[index - 1]) / 60000;
    if (minutes >= 1 && minutes <= 40) gaps.push(minutes);
  }
  if (gaps.length < 2) return 8;
  const average = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  return Math.min(20, Math.max(3, Math.round(average)));
}

export async function getWaitTrack(key: string) {
  await ensureSchema();
  const row = await queryOne<any>(
    `SELECT t.tokenNo, t.name, t.status, t.tableName, t.tenantId, t.partySize, t.createdAt, t.calledAt,
            (SELECT COUNT(*) FROM RestaurantWaitTicket w
              WHERE w.tenantId COLLATE utf8mb4_unicode_ci = t.tenantId COLLATE utf8mb4_unicode_ci
                AND w.day = t.day AND w.status = 'waiting' AND w.tokenNo < t.tokenNo) AS ahead
       FROM RestaurantWaitTicket t
      WHERE ${cmp("t.trackKey")} LIMIT 1`,
    [key],
  );
  if (!row) return { ok: false as const, error: "This tracking link is not active" };
  const tenantId = String(row.tenantId);
  const [info, logo, waiting, serving, called] = await Promise.all([
    venue(tenantId),
    venueLogo(tenantId),
    query<any>(
      `SELECT w.tokenNo, w.name, w.partySize
         FROM RestaurantWaitTicket w
        WHERE ${cmp("w.tenantId")}
          AND w.day = (SELECT x.day FROM RestaurantWaitTicket x WHERE ${cmp("x.trackKey")} LIMIT 1)
          AND w.status = 'waiting'
        ORDER BY w.tokenNo ASC LIMIT 40`,
      [tenantId, key],
    ),
    queryOne<any>(
      `SELECT w.tokenNo, w.tableName
         FROM RestaurantWaitTicket w
        WHERE ${cmp("w.tenantId")}
          AND w.day = (SELECT x.day FROM RestaurantWaitTicket x WHERE ${cmp("x.trackKey")} LIMIT 1)
          AND w.status IN ('called', 'seated')
        ORDER BY w.calledAt DESC, w.tokenNo DESC LIMIT 1`,
      [tenantId, key],
    ),
    query<any>(
      `SELECT w.calledAt
         FROM RestaurantWaitTicket w
        WHERE ${cmp("w.tenantId")}
          AND w.day = (SELECT x.day FROM RestaurantWaitTicket x WHERE ${cmp("x.trackKey")} LIMIT 1)
          AND w.calledAt IS NOT NULL
        ORDER BY w.calledAt ASC LIMIT 60`,
      [tenantId, key],
    ),
  ]);
  const myNo = Number(row.tokenNo) || 0;
  const ahead = Number(row.ahead) || 0;
  const perGuest = minutesPerGuest(called.map((item) => item.calledAt));
  const queue = waiting.slice(0, 12).map((item) => {
    const name = String(item.name || "").trim();
    return {
      tokenNo: Number(item.tokenNo) || 0,
      initial: (name[0] || "G").toUpperCase(),
      partySize: Number(item.partySize) || 2,
      you: Number(item.tokenNo) === myNo,
    };
  });
  return {
    ok: true as const,
    name: info.name,
    phone: info.phone,
    address: info.address,
    logo,
    joinUrl: `${origin()}/wait/${await ensureWaitSlug(tenantId, info.name)}`,
    guest: String(row.name),
    tokenNo: myNo,
    status: String(row.status),
    tableName: String(row.tableName || ""),
    partySize: Number(row.partySize) || 2,
    joinedAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
    calledAt: row.calledAt ? new Date(row.calledAt).toISOString() : null,
    ahead,
    waitingTotal: waiting.length,
    nowServing: serving ? Number(serving.tokenNo) || 0 : 0,
    nowServingTable: serving ? String(serving.tableName || "") : "",
    minutesPerGuest: perGuest,
    estimateMinutes: ahead * perGuest,
    queue,
  };
}

type CalledGuest = { id: string; name: string; phone: string; tokenNo: string; tableName: string };

/** Tells a guest their table is ready and saves what WhatsApp answered. */
async function notifyCalled(tenantId: string, guest: CalledGuest): Promise<WaOutcome> {
  const info = await venue(tenantId);
  const outcome = await sendWaitTemplate("restaurant_table_ready", guest.phone, [
    line(guest.name),
    line(info.name),
    guest.tokenNo,
    line(guest.tableName, 40),
  ]);
  await recordWa(guest.id, "waCalled", outcome);
  return outcome;
}

/** Claims the next waiting guest only when a table is actually free. */
export async function seatNextGuest(tenantId: string): Promise<boolean> {
  try {
    await ensureSchema();
    const called = await withTransaction(async (conn) => {
      const waiting = await conn.query(
        `SELECT id, tokenNo, name, phone, preferTableId
           FROM RestaurantWaitTicket
          WHERE ${cmp("tenantId")} AND day = CURDATE() AND status = 'waiting'
          ORDER BY tokenNo ASC
          LIMIT 1
          FOR UPDATE`,
        [tenantId],
      );
      const next = waiting?.[0];
      if (!next) return null;
      const prefer = next.preferTableId ? String(next.preferTableId) : "";
      const preferred = prefer
        ? await conn.query(
            `SELECT id, name FROM RestaurantTable
              WHERE ${cmp("tenantId")} AND ${cmp("id")}
                AND state = 'active' AND floorStatus = 'available'
              LIMIT 1
              FOR UPDATE`,
            [tenantId, prefer],
          )
        : [];
      const open = preferred?.[0]
        ? preferred
        : await conn.query(
            `SELECT id, name FROM RestaurantTable
              WHERE ${cmp("tenantId")} AND state = 'active' AND floorStatus = 'available'
              ORDER BY displayOrder ASC, name ASC
              LIMIT 1
              FOR UPDATE`,
            [tenantId],
          );
      const table = open?.[0];
      if (!table) return null;
      const reserved = await conn.query(
        `UPDATE RestaurantTable SET floorStatus = 'reserved'
          WHERE ${cmp("tenantId")} AND ${cmp("id")} AND floorStatus = 'available'`,
        [tenantId, table.id],
      );
      if (!reserved?.affectedRows) return null;
      const tableName = String(table.name || "the host desk");
      const marked = await conn.query(
        `UPDATE RestaurantWaitTicket
            SET status = 'called', calledAt = NOW(), tableName = ?, assignedTableId = ?
          WHERE ${cmp("id")} AND status = 'waiting'`,
        [tableName, String(table.id), next.id],
      );
      if (!marked?.affectedRows) {
        throw new Error("The waiting guest changed before the table was assigned");
      }
      return {
        id: String(next.id),
        name: String(next.name || ""),
        phone: String(next.phone || ""),
        tokenNo: String(next.tokenNo),
        tableName,
      } satisfies CalledGuest;
    }, { isolationLevel: "READ COMMITTED" });
    if (!called) return false;
    await notifyCalled(tenantId, called);
    return true;
  } catch (err) {
    console.error("[Wait] next guest was not called", (err as Error).message);
    return false;
  }
}

export async function setWaitTicket(
  tenantId: string,
  id: string,
  action: "seat" | "skip",
): Promise<void> {
  await ensureSchema();
  const row = await queryOne<any>(
    `SELECT id, status, assignedTableId FROM RestaurantWaitTicket
      WHERE ${cmp("tenantId")} AND ${cmp("id")} LIMIT 1`,
    [tenantId, id],
  );
  if (!row) return;
  const tableId = row.assignedTableId ? String(row.assignedTableId) : "";
  if (action === "seat") {
    await execute(
      `UPDATE RestaurantWaitTicket SET status = 'seated'
        WHERE ${cmp("tenantId")} AND ${cmp("id")} AND status = 'called'`,
      [tenantId, id],
    );
    if (tableId) {
      await execute(
        `UPDATE RestaurantTable SET floorStatus = 'occupied'
          WHERE ${cmp("tenantId")} AND ${cmp("id")} AND floorStatus = 'reserved'`,
        [tenantId, tableId],
      );
    }
    return;
  }
  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE RestaurantWaitTicket SET status = 'skipped'
        WHERE ${cmp("tenantId")} AND ${cmp("id")} AND status IN ('waiting', 'called')`,
      [tenantId, id],
    );
    await freeTableIfUnused(conn, tenantId, tableId, id);
  }, { isolationLevel: "READ COMMITTED" });
  await seatNextGuest(tenantId);
}

/** Call next with the reason when nobody could be called. */
export async function callNextWaitGuest(tenantId: string) {
  await ensureSchema();
  const called = await seatNextGuest(tenantId);
  if (called) return { called: true as const, reason: "" };
  const waiting = await queryOne<any>(
    `SELECT COUNT(*) AS n FROM RestaurantWaitTicket
      WHERE ${cmp("tenantId")} AND day = CURDATE() AND status = 'waiting'`,
    [tenantId],
  );
  if (!Number(waiting?.n)) return { called: false as const, reason: "Nobody is waiting in the line." };
  return {
    called: false as const,
    reason:
      "No table is free yet. Change a guest's status to Called and choose a table to seat them anyway.",
  };
}

export class WaitActionError extends Error {}

const TICKET_STATUSES = ["waiting", "called", "seated", "skipped", "completed"] as const;

/** The called guest scanned their table's QR, so they are seated. */
export async function seatCalledGuestAtTable(tenantId: string, tableId: string): Promise<number> {
  if (!tableId) return 0;
  try {
    await ensureSchema();
    const result = await execute(
      `UPDATE RestaurantWaitTicket SET status = 'seated'
        WHERE ${cmp("tenantId")} AND ${cmp("assignedTableId")}
          AND day = CURDATE() AND status = 'called'`,
      [tenantId, tableId],
    );
    return Number(result?.affectedRows) || 0;
  } catch (err) {
    console.error("[Wait] guest was not marked seated", (err as Error).message);
    return 0;
  }
}

/**
 * The bill for a table was generated, so the guest from the line who was at
 * that table is done. Run this before calling the next guest, or the guest
 * just called to the same table would be completed too.
 */
export async function completeTableGuests(tenantId: string, tableId: string): Promise<number> {
  if (!tableId) return 0;
  try {
    await ensureSchema();
    const result = await execute(
      `UPDATE RestaurantWaitTicket
          SET status = 'completed', completedAt = NOW()
        WHERE ${cmp("tenantId")} AND ${cmp("assignedTableId")}
          AND day = CURDATE() AND status IN ('called', 'seated')`,
      [tenantId, tableId],
    );
    return Number(result?.affectedRows) || 0;
  } catch (err) {
    console.error("[Wait] guest was not marked completed", (err as Error).message);
    return 0;
  }
}

export async function updateWaitTicket(
  tenantId: string,
  id: string,
  patch: { name?: string; phone?: string; partySize?: number; status?: string; tableId?: string },
): Promise<{ note: string }> {
  await ensureSchema();
  const outcome: { notify: CalledGuest | null; freed: boolean } = { notify: null, freed: false };
  await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM RestaurantWaitTicket WHERE ${cmp("tenantId")} AND ${cmp("id")} LIMIT 1 FOR UPDATE`,
      [tenantId, id],
    );
    const row = rows?.[0];
    if (!row) throw new WaitActionError("That guest is no longer in the line.");
    const sets: string[] = [];
    const params: unknown[] = [];
    let name = String(row.name || "");
    let phone = String(row.phone || "");
    if (patch.name !== undefined) {
      name = line(String(patch.name), 160);
      if (name.length < 2) throw new WaitActionError("Enter the guest name.");
      sets.push("name = ?");
      params.push(name);
    }
    if (patch.phone !== undefined) {
      const mobile = normaliseMobile(String(patch.phone));
      if (!mobile) throw new WaitActionError("Enter a valid WhatsApp number.");
      phone = mobile;
      sets.push("phone = ?");
      params.push(mobile);
    }
    if (patch.partySize !== undefined) {
      const size = Number(patch.partySize);
      if (!Number.isInteger(size) || size < 1 || size > 20) {
        throw new WaitActionError("Party size must be from 1 to 20.");
      }
      sets.push("partySize = ?");
      params.push(size);
    }

    const current = String(row.status || "waiting");
    const target = patch.status === undefined ? current : String(patch.status);
    if (!(TICKET_STATUSES as readonly string[]).includes(target)) {
      throw new WaitActionError("Unknown status.");
    }
    const currentTableId = row.assignedTableId ? String(row.assignedTableId) : "";
    const wantsTable = patch.tableId !== undefined && patch.tableId !== currentTableId;
    const tableTouched = target !== current || wantsTable;

    if (tableTouched && (target === "called" || target === "seated")) {
      let tableId = patch.tableId !== undefined ? patch.tableId : currentTableId;
      if (!tableId) {
        const free = await conn.query(
          `SELECT id FROM RestaurantTable
            WHERE ${cmp("tenantId")} AND state = 'active' AND floorStatus = 'available'
            ORDER BY displayOrder ASC, name ASC LIMIT 1 FOR UPDATE`,
          [tenantId],
        );
        tableId = free?.[0] ? String(free[0].id) : "";
        if (!tableId) throw new WaitActionError("No table is free. Choose a table for this guest.");
      }
      const table = (
        await conn.query(
          `SELECT id, name, floorStatus FROM RestaurantTable
            WHERE ${cmp("tenantId")} AND ${cmp("id")} AND state = 'active' LIMIT 1 FOR UPDATE`,
          [tenantId, tableId],
        )
      )?.[0];
      if (!table) throw new WaitActionError("That table is not available.");
      if (tableId !== currentTableId) {
        if (String(table.floorStatus) !== "available") {
          throw new WaitActionError(`${table.name} is ${table.floorStatus}. Choose a free table.`);
        }
        if (currentTableId) {
          await conn.query(
            `UPDATE RestaurantTable SET floorStatus = 'available'
              WHERE ${cmp("tenantId")} AND ${cmp("id")} AND floorStatus IN ('reserved', 'occupied')`,
            [tenantId, currentTableId],
          );
        }
      }
      await conn.query(
        `UPDATE RestaurantTable SET floorStatus = ?
          WHERE ${cmp("tenantId")} AND ${cmp("id")}`,
        [target === "seated" ? "occupied" : "reserved", tenantId, tableId],
      );
      const tableName = String(table.name || "the host desk");
      sets.push("assignedTableId = ?", "tableName = ?");
      params.push(tableId, tableName);
      if (target === "called" && (current !== "called" || tableId !== currentTableId)) {
        sets.push("calledAt = NOW()");
        outcome.notify = { id, name, phone, tokenNo: String(row.tokenNo), tableName };
      }
    } else if (tableTouched && (target === "waiting" || target === "skipped")) {
      const freed = await freeTableIfUnused(conn, tenantId, currentTableId, id);
      outcome.freed = target === "skipped" && freed;
      sets.push("assignedTableId = NULL", "tableName = ''");
      if (target === "waiting") sets.push("calledAt = NULL");
    } else if (target === "completed" && current !== "completed") {
      // Keeps the table name for the record. The table is freed when no open
      // order or other guest still holds it.
      outcome.freed = await freeTableIfUnused(conn, tenantId, currentTableId, id);
      sets.push("completedAt = NOW()");
    }
    if (target !== current) {
      sets.push("status = ?");
      params.push(target);
    }
    if (sets.length === 0) return;
    await conn.query(
      `UPDATE RestaurantWaitTicket SET ${sets.join(", ")} WHERE ${cmp("tenantId")} AND ${cmp("id")}`,
      [...params, tenantId, id],
    );
  }, { isolationLevel: "READ COMMITTED" });

  let note = "Saved.";
  if (outcome.notify) note = whatsappNote(await notifyCalled(tenantId, outcome.notify));
  if (outcome.freed) await seatNextGuest(tenantId);
  return { note };
}

function whatsappNote(outcome: WaOutcome): string {
  if (outcome.state === "accepted") return "Saved. WhatsApp accepted the table-ready message.";
  if (outcome.state === "pending") return "Saved. WhatsApp was not sent because the template is not approved by Meta yet.";
  if (outcome.state === "blocked") return "Saved. WhatsApp was not sent because this number is not on the local test allow-list.";
  return `Saved. WhatsApp did not accept the message${outcome.detail ? ` (${outcome.detail})` : ""}.`;
}

type SqlConn = { query: (sql: string, params?: unknown[]) => Promise<any> };

/**
 * Frees a reserved or occupied table once nothing holds it any more: no open
 * order on it, and no other guest from today's line called or seated there.
 * Returns true when the table became available.
 */
async function freeTableIfUnused(
  conn: SqlConn,
  tenantId: string,
  tableId: string,
  exceptTicketId: string,
): Promise<boolean> {
  if (!tableId) return false;
  const orders = await conn.query(
    `SELECT COUNT(*) AS n FROM RestaurantOrder
      WHERE ${cmp("tenantId")} AND ${cmp("tableId")}
        AND status IN (${ACTIVE_ORDER_STATUSES.map(() => "?").join(", ")})`,
    [tenantId, tableId, ...ACTIVE_ORDER_STATUSES],
  );
  if (Number(orders?.[0]?.n) > 0) return false;
  const guests = await conn.query(
    `SELECT COUNT(*) AS n FROM RestaurantWaitTicket
      WHERE ${cmp("tenantId")} AND ${cmp("assignedTableId")}
        AND day = CURDATE() AND status IN ('called', 'seated')
        AND NOT (${cmp("id")})`,
    [tenantId, tableId, exceptTicketId],
  );
  if (Number(guests?.[0]?.n) > 0) return false;
  const released = await conn.query(
    `UPDATE RestaurantTable SET floorStatus = 'available'
      WHERE ${cmp("tenantId")} AND ${cmp("id")} AND floorStatus IN ('reserved', 'occupied')`,
    [tenantId, tableId],
  );
  return Boolean(released?.affectedRows);
}

/** Removes a guest from the line and frees their table straight away when nothing else holds it. */
export async function deleteWaitTicket(tenantId: string, id: string): Promise<void> {
  await ensureSchema();
  let freedTable = false;
  await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT id, status, assignedTableId FROM RestaurantWaitTicket
        WHERE ${cmp("tenantId")} AND ${cmp("id")} LIMIT 1 FOR UPDATE`,
      [tenantId, id],
    );
    const row = rows?.[0];
    if (!row) return;
    const tableId = row.assignedTableId ? String(row.assignedTableId) : "";
    await conn.query(
      `DELETE FROM RestaurantWaitTicket WHERE ${cmp("tenantId")} AND ${cmp("id")}`,
      [tenantId, id],
    );
    freedTable = await freeTableIfUnused(conn, tenantId, tableId, id);
  }, { isolationLevel: "READ COMMITTED" });
  if (freedTable) await seatNextGuest(tenantId);
}

export async function resendWaitWhatsApp(
  tenantId: string,
  id: string,
  kind: "joined" | "called",
): Promise<{ note: string }> {
  await ensureSchema();
  const row = await queryOne<any>(
    `SELECT id, tokenNo, name, phone, status, tableName, trackKey
       FROM RestaurantWaitTicket WHERE ${cmp("tenantId")} AND ${cmp("id")} LIMIT 1`,
    [tenantId, id],
  );
  if (!row) throw new WaitActionError("That guest is no longer in the line.");
  const info = await venue(tenantId);
  if (kind === "called") {
    if (String(row.status) !== "called") {
      throw new WaitActionError("Call the guest to a table first, then resend.");
    }
    const outcome = await notifyCalled(tenantId, {
      id,
      name: String(row.name || ""),
      phone: String(row.phone || ""),
      tokenNo: String(row.tokenNo),
      tableName: String(row.tableName || "the host desk"),
    });
    return { note: whatsappNote(outcome).replace(/^Saved\. /, "") };
  }
  const outcome = await sendWaitTemplate(
    "restaurant_wait_joined",
    String(row.phone || ""),
    [line(String(row.name || "")), line(info.name), String(row.tokenNo)],
    String(row.trackKey || ""),
  );
  await recordWa(id, "waJoined", outcome);
  return { note: whatsappNote(outcome).replace(/^Saved\. /, "").replace("table-ready", "queue") };
}
