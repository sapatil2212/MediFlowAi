/**
 * live-queue.server.ts — SERVER ONLY
 *
 * One queue per doctor, per branch, per clinic-local day. Numbers come from
 * the day's slots (see live-queue.ts). Status changes go through setQueueStatus.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- rows from the shared SQL helpers are untyped, matching the rest of the server. */
import { execute, query, queryOne, withTransaction } from "./db";
import {
  clipSlotsToHours,
  formatClock,
  formatSlotLabel,
  parseSlotLabel,
  resolveDoctorDaySlots,
} from "./day-sessions";
import { resolveScheduleSource } from "./doctor-location-schedule";
import { resolveTimeZone } from "./notify-time";
import { publishQueueRoom } from "./live-queue-bus";
import {
  patientPath,
  queueRoomName,
  signPatientQueue,
  signQueueDisplay,
  splitSignedKey,
  tvPath,
  verifyQueueSig,
} from "./live-queue-links";
import {
  addCalendarDays,
  buildPatientView,
  buildQueueBoard,
  clinicNow,
  deriveQueueState,
  isPublicHttpsOrigin,
  isPublicOrigin,
  planCallNext,
  planTokenChanges,
  queueLinkDue,
  queueMoveText,
  queueNumberChangedText,
  toPublicBoard,
  waitingRoomPath,
  clinicWaitingSlug,
  type BoardAppointment,
  type BoardSlot,
  type PatientQueueView,
  type QueueBoard,
} from "./live-queue";

/** Bookings created before the day this feature shipped are not back-filled with a queue link. */
const QUEUE_LINK_NOT_BEFORE_MS = Date.parse("2026-12-28T00:00:00+05:30");

export class QueueActionError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "QueueActionError";
    this.status = status;
  }
}

export interface QueueDoctor {
  id: string;
  name: string;
  designation: string | null;
  department: string | null;
}

export interface QueueLocation {
  id: string;
  name: string;
}

export interface VisitHandoff {
  id: string;
  name: string;
  email: string;
  phone: string;
  reason: string;
  patientId: string | null;
  status: string;
  dateTime: string;
  doctorId: string;
  timeSlot: string;
  tokenNo: number | null;
}

interface AptRow {
  id: string;
  name: string;
  email: string;
  phone: string;
  whatsapp: string | null;
  reason: string;
  status: string;
  patientId: string | null;
  doctorId: string;
  locationId: string | null;
  timeSlot: string | null;
  wall: string;
  tokenNo: number | null;
  tokenSlot: string | null;
  tokenChangedFrom: number | null;
  tokenNotifyPending: number;
  queueLinkSent: number;
  queueNoShowTold: number;
  queueThanksSent: number;
  consultationMode: string | null;
  createdAt: string;
  updatedAt: string | Date | null;
  visitStatus: string | null;
  startedAt: string | null;
}

let schemaReady: Promise<void> | null = null;

export function ensureQueueSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = migrateQueueSchema().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

async function columnNames(table: string): Promise<Set<string>> {
  const rows = await query<any>(`SHOW COLUMNS FROM ${table}`);
  return new Set(rows.map((row) => String(row.Field || row.field || "")));
}

async function addColumn(table: string, present: Set<string>, name: string, ddl: string) {
  if (present.has(name)) return;
  await execute(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  present.add(name);
}

async function migrateQueueSchema(): Promise<void> {
  await execute(`
    CREATE TABLE IF NOT EXISTS QueueVisit (
      appointmentId VARCHAR(255) PRIMARY KEY,
      tenantId VARCHAR(255) NOT NULL,
      status VARCHAR(32) NOT NULL,
      startedAt DATETIME(3) NULL,
      completedAt DATETIME(3) NULL,
      durationMin INT NULL,
      completedBy VARCHAR(255) NULL,
      updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_qv_tenant (tenantId, status)
    )
  `);
  await execute(`
    CREATE TABLE IF NOT EXISTS QueueMessageClaim (
      idempotencyKey VARCHAR(191) PRIMARY KEY,
      tenantId VARCHAR(255) NOT NULL,
      appointmentId VARCHAR(255) NOT NULL,
      outcome VARCHAR(32) NOT NULL DEFAULT 'pending',
      createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await execute(`
    CREATE TABLE IF NOT EXISTS QueueDisplay (
      tenantId VARCHAR(255) PRIMARY KEY,
      version INT NOT NULL DEFAULT 0,
      missedMessage TINYINT(1) NOT NULL DEFAULT 1,
      updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
  const cols = await columnNames("Appointment");
  await addColumn("Appointment", cols, "tokenSlot", "tokenSlot VARCHAR(32) NULL");
  await addColumn("Appointment", cols, "tokenChangedFrom", "tokenChangedFrom INT NULL");
  await addColumn("Appointment", cols, "tokenChangedAt", "tokenChangedAt DATETIME(3) NULL");
  await addColumn(
    "Appointment",
    cols,
    "queueLinkSent",
    "queueLinkSent TINYINT(1) NOT NULL DEFAULT 0",
  );
  await addColumn(
    "Appointment",
    cols,
    "queueNoShowTold",
    "queueNoShowTold TINYINT(1) NOT NULL DEFAULT 0",
  );
  await addColumn(
    "Appointment",
    cols,
    "queueThanksSent",
    "queueThanksSent TINYINT(1) NOT NULL DEFAULT 0",
  );
  await addColumn("Appointment", cols, "updatedAt", "updatedAt DATETIME(3) NULL");
  const displayCols = await columnNames("QueueDisplay");
  await addColumn("QueueDisplay", displayCols, "linkSecret", "linkSecret VARCHAR(128) NULL");
  await addColumn("QueueDisplay", displayCols, "waitingSlug", "waitingSlug VARCHAR(64) NULL");
  await addColumn("QueueDisplay", displayCols, "soundOn", "soundOn TINYINT(1) NOT NULL DEFAULT 1");
  try {
    await execute("ALTER TABLE QueueDisplay ADD UNIQUE KEY uq_queue_waiting_slug (waitingSlug)");
  } catch {
    /* index already exists */
  }
}

function isoWeekday(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export async function clinicTimeZone(tenantId: string): Promise<string> {
  try {
    const row = await queryOne<any>(
      "SELECT timezone FROM TenantNotificationSettings WHERE tenantId COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
      [tenantId],
    );
    return resolveTimeZone(row?.timezone ? String(row.timezone) : null);
  } catch {
    return resolveTimeZone(null);
  }
}

async function tenantLinkSecret(tenantId: string): Promise<string> {
  const fromEnv = process.env.QUEUE_DISPLAY_SECRET || process.env.JWT_SECRET;
  if (fromEnv) return fromEnv;
  await displaySettings(tenantId);
  const current = await queryOne<any>(
    "SELECT linkSecret FROM QueueDisplay WHERE tenantId COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
    [tenantId],
  );
  if (current?.linkSecret) return String(current.linkSecret);
  const { randomBytes } = await import("node:crypto");
  const created = randomBytes(32).toString("base64url");
  await execute(
    `UPDATE QueueDisplay
        SET linkSecret = ?
      WHERE tenantId COLLATE utf8mb4_unicode_ci = ?
        AND (linkSecret IS NULL OR linkSecret COLLATE utf8mb4_unicode_ci = '')`,
    [created, tenantId],
  );
  const saved = await queryOne<any>(
    "SELECT linkSecret FROM QueueDisplay WHERE tenantId COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
    [tenantId],
  );
  return String(saved?.linkSecret || created);
}

export async function patientQueueKey(tenantId: string, appointmentId: string): Promise<string> {
  await ensureQueueSchema();
  const secret = await tenantLinkSecret(tenantId);
  return patientPath(appointmentId, secret).replace(/^\/queue\/my\//, "");
}

/** Records the live-queue WhatsApp once per booking. The template carries the link on its button. */
export async function emitLiveQueueLink(tenantId: string, appointmentId: string): Promise<void> {
  try {
    await ensureQueueSchema();
    const { emitBookingEvent, dispatchSoon } = await import("./notify-engine");
    const result = await emitBookingEvent({
      tenantId,
      appointmentId,
      type: "queue.link",
      source: "booking",
      skipReminders: true,
    });
    if (result.ok && result.eventId) {
      if (result.inserted) {
        await execute(
          "UPDATE Appointment SET queueLinkSent = 1 WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ?",
          [appointmentId, tenantId],
        );
        dispatchSoon(result.eventId);
      } else {
        const { requeueUndelivered } = await import("./notify-engine");
        if (await requeueUndelivered(result.eventId)) dispatchSoon(result.eventId);
      }
    }
  } catch (err) {
    console.error("[Live queue] link event failed", (err as Error).message);
  }
  await pingTenant(tenantId);
}

async function pingTenant(tenantId: string) {
  try {
    publicCache.clear();
    publishQueueRoom(queueRoomName(await tenantLinkSecret(tenantId), tenantId));
  } catch (err) {
    console.error("[Live queue] realtime ping failed", (err as Error).message);
  }
}

export async function queueRoomForTenant(tenantId: string): Promise<string> {
  await ensureQueueSchema();
  return queueRoomName(await tenantLinkSecret(tenantId), tenantId);
}

async function clinicIdentity(tenantId: string): Promise<{ clinicName: string; active: boolean }> {
  const owner = await queryOne<any>(
    "SELECT clinicName FROM User WHERE tenantId COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
    [tenantId],
  );
  if (!owner) return { clinicName: "Clinic", active: false };
  let clinicName = String(owner.clinicName || "Clinic");
  try {
    const profile = await queryOne<any>(
      "SELECT clinicName FROM ClinicProfile WHERE tenantId COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
      [tenantId],
    );
    if (profile?.clinicName) clinicName = String(profile.clinicName);
  } catch {
    /* profile is optional */
  }
  return { clinicName, active: true };
}

async function displaySettings(
  tenantId: string,
): Promise<{ version: number; missedMessage: boolean }> {
  await execute(
    "INSERT IGNORE INTO QueueDisplay (tenantId, version, missedMessage) VALUES (?, 0, 1)",
    [tenantId],
  );
  const row = await queryOne<any>(
    "SELECT version, missedMessage FROM QueueDisplay WHERE tenantId COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
    [tenantId],
  );
  return { version: Number(row?.version) || 0, missedMessage: row?.missedMessage !== 0 };
}

const RESERVED_WAITING_SLUGS = new Set([
  "about",
  "admin",
  "api",
  "assets",
  "book",
  "consult",
  "contact",
  "cookies",
  "customers",
  "dashboard",
  "dashboards",
  "demo",
  "features",
  "index",
  "integrations",
  "login",
  "pricing",
  "privacy",
  "queue",
  "refund",
  "resources",
  "review",
  "security",
  "shipping",
  "signup",
  "solutions",
  "terms",
  "unlock",
]);

async function ensureWaitingSlug(tenantId: string, clinicName: string): Promise<string> {
  await displaySettings(tenantId);
  const current = await queryOne<any>(
    "SELECT waitingSlug FROM QueueDisplay WHERE tenantId COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
    [tenantId],
  );
  if (current?.waitingSlug) return String(current.waitingSlug);
  const base = clinicWaitingSlug(clinicName);
  for (let attempt = 0; attempt < 40; attempt++) {
    const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
    if (RESERVED_WAITING_SLUGS.has(candidate)) continue;
    const taken = await queryOne<any>(
      "SELECT tenantId FROM QueueDisplay WHERE waitingSlug COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
      [candidate],
    );
    if (taken && String(taken.tenantId) !== tenantId) continue;
    const saved = await execute(
      `UPDATE QueueDisplay
          SET waitingSlug = ?
        WHERE tenantId COLLATE utf8mb4_unicode_ci = ?
          AND (waitingSlug IS NULL OR waitingSlug COLLATE utf8mb4_unicode_ci = '')`,
      [candidate, tenantId],
    );
    if (saved.affectedRows) return candidate;
    const again = await queryOne<any>(
      "SELECT waitingSlug FROM QueueDisplay WHERE tenantId COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
      [tenantId],
    );
    if (again?.waitingSlug) return String(again.waitingSlug);
  }
  return `clinic-${
    tenantId
      .replace(/[^a-z0-9]/gi, "")
      .slice(-10)
      .toLowerCase() || "room"
  }`;
}

export async function listQueueDoctors(tenantId: string): Promise<QueueDoctor[]> {
  const rows = await query<any>(
    `SELECT d.id, d.name, d.designation, dept.name AS department
       FROM Doctor d
       LEFT JOIN Department dept ON d.departmentId COLLATE utf8mb4_unicode_ci = dept.id COLLATE utf8mb4_unicode_ci
      WHERE d.tenantId COLLATE utf8mb4_unicode_ci = ?
      ORDER BY d.name ASC`,
    [tenantId],
  );
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name || "Doctor"),
    designation: row.designation ? String(row.designation) : null,
    department: row.department ? String(row.department) : null,
  }));
}

export async function listQueueLocations(tenantId: string): Promise<QueueLocation[]> {
  try {
    const rows = await query<any>(
      "SELECT id, name FROM Location WHERE tenantId COLLATE utf8mb4_unicode_ci = ? ORDER BY name ASC",
      [tenantId],
    );
    return rows.map((row) => ({ id: String(row.id), name: String(row.name || "Branch") }));
  } catch {
    return [];
  }
}

function queueStatus(status: string | null | undefined): BoardAppointment["status"] {
  const value = String(status || "")
    .trim()
    .toLowerCase();
  if (value === "cancelled") return "cancelled";
  if (value === "completed") return "completed";
  if (value === "no show" || value === "no_show" || value === "noshow") return "no_show";
  return "scheduled";
}

function visitStatus(status: string | null | undefined): BoardAppointment["consultationStatus"] {
  if (status === "in_progress" || status === "completed" || status === "cancelled") return status;
  return null;
}

function hhmmFromRow(row: { timeSlot: string | null; wall: string }): string {
  const fromLabel = parseSlotLabel(row.timeSlot);
  if (fromLabel != null) return formatClock(fromLabel);
  const match = /(?:T|\s)(\d{2}):(\d{2})/.exec(row.wall || "");
  if (match) return `${match[1]}:${match[2]}`;
  return "00:00";
}

function toBoardAppointment(row: AptRow): BoardAppointment {
  return {
    id: row.id,
    time: hhmmFromRow(row),
    status: queueStatus(row.status),
    consultationStatus: visitStatus(row.visitStatus),
    name: row.name,
    phone: row.whatsapp || row.phone || null,
    createdAt: row.createdAt,
    token: row.tokenNo == null ? null : Number(row.tokenNo),
    tokenSlot: row.tokenSlot,
    calledAt: row.startedAt,
  };
}

export async function loadDaySchedule(
  tenantId: string,
  doctorId: string,
  date: string,
  locationId: string | null,
): Promise<{ slots: BoardSlot[]; closedReason: string | null }> {
  const leave = await queryOne<any>(
    "SELECT reason, isHoliday FROM DoctorLeave WHERE doctorId COLLATE utf8mb4_unicode_ci = ? AND leaveDate = ? LIMIT 1",
    [doctorId, date],
  );
  if (leave) {
    const reason = String(leave.reason || "").trim();
    return {
      slots: [],
      closedReason: leave.isHoliday ? reason || "Holiday" : reason || "Doctor on leave",
    };
  }

  const dayOfWeek = isoWeekday(date);
  const clinicHours = await queryOne<any>(
    "SELECT * FROM ClinicHours WHERE tenantId COLLATE utf8mb4_unicode_ci = ? AND dayOfWeek = ? LIMIT 1",
    [tenantId, dayOfWeek],
  );
  const source = await resolveScheduleSource(doctorId, locationId);
  const branchSql = source.extraSql.replace(
    "locationId = ?",
    "locationId COLLATE utf8mb4_unicode_ci = ?",
  );
  let weekendDefaultClosed = dayOfWeek === 0 || dayOfWeek === 6;
  if (!clinicHours && weekendDefaultClosed) {
    const explicit = await queryOne<any>(
      `SELECT id FROM ${source.table} WHERE doctorId COLLATE utf8mb4_unicode_ci = ?${branchSql} AND dayOfWeek = ? LIMIT 1`,
      [doctorId, ...source.extraParams, dayOfWeek],
    );
    if (explicit) weekendDefaultClosed = false;
  }
  const clinicClosed = clinicHours ? !!clinicHours.isClosed : weekendDefaultClosed;
  if (clinicClosed) return { slots: [], closedReason: "Clinic closed" };

  const docSchedule = await queryOne<any>(
    `SELECT * FROM ${source.table} WHERE doctorId COLLATE utf8mb4_unicode_ci = ?${branchSql} AND dayOfWeek = ? LIMIT 1`,
    [doctorId, ...source.extraParams, dayOfWeek],
  );
  const anySchedule = docSchedule
    ? docSchedule
    : await queryOne<any>(
        `SELECT id FROM ${source.table} WHERE doctorId COLLATE utf8mb4_unicode_ci = ?${branchSql} LIMIT 1`,
        [doctorId, ...source.extraParams],
      );
  const deptHours = await queryOne<any>(
    `SELECT dept.openTime, dept.closeTime FROM Doctor d
       JOIN Department dept ON d.departmentId COLLATE utf8mb4_unicode_ci = dept.id COLLATE utf8mb4_unicode_ci WHERE d.id COLLATE utf8mb4_unicode_ci = ? LIMIT 1`,
    [doctorId],
  ).catch(() => null);
  const generated = clipSlotsToHours(
    resolveDoctorDaySlots({
      daySchedule: docSchedule ?? null,
      hasAnySchedule: !!anySchedule || source.branch,
      clinicHours: clinicHours ?? null,
    }),
    deptHours?.openTime,
    deptHours?.closeTime,
  );
  if (generated.length === 0) return { slots: [], closedReason: "No hours for this day" };
  const duration = Number(docSchedule?.slotDuration) || Number(clinicHours?.slotDuration) || 30;
  return {
    slots: generated.map((slot) => ({
      time: formatClock(slot.startMin),
      minutes: slot.startMin,
      duration,
    })),
    closedReason: null,
  };
}

async function loadRows(
  tenantId: string,
  doctorId: string,
  date: string,
  locationId: string | null,
): Promise<AptRow[]> {
  const params: unknown[] = [tenantId, doctorId, date];
  let locationSql = " AND (a.locationId IS NULL OR a.locationId COLLATE utf8mb4_unicode_ci = '')";
  if (locationId) {
    locationSql = " AND a.locationId COLLATE utf8mb4_unicode_ci = ?";
    params.push(locationId);
  }
  const rows = await query<any>(
    `SELECT a.id, a.name, a.email, a.phone, a.whatsapp, a.reason, a.status, a.patientId,
            a.doctorId, a.locationId, a.timeSlot,
            DATE_FORMAT(a.dateTime, '%Y-%m-%d %H:%i:%s') AS wall,
            a.tokenNo, a.tokenSlot, a.tokenChangedFrom, a.tokenNotifyPending,
            a.queueLinkSent, a.queueNoShowTold, a.queueThanksSent, a.consultationMode,
            DATE_FORMAT(a.createdAt, '%Y-%m-%d %H:%i:%s') AS createdAt,
            a.updatedAt AS updatedAt,
            v.status AS visitStatus,
            DATE_FORMAT(v.startedAt, '%Y-%m-%d %H:%i:%s') AS startedAt
       FROM Appointment a
       LEFT JOIN QueueVisit v ON v.appointmentId COLLATE utf8mb4_unicode_ci = a.id COLLATE utf8mb4_unicode_ci
      WHERE a.tenantId COLLATE utf8mb4_unicode_ci = ? AND a.doctorId COLLATE utf8mb4_unicode_ci = ? AND DATE(a.dateTime) = ?${locationSql}`,
    params,
  );
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name || ""),
    email: String(row.email || ""),
    phone: String(row.phone || ""),
    whatsapp: row.whatsapp ? String(row.whatsapp) : null,
    reason: String(row.reason || ""),
    status: String(row.status || "Pending"),
    patientId: row.patientId ? String(row.patientId) : null,
    doctorId: String(row.doctorId),
    locationId: row.locationId ? String(row.locationId) : null,
    timeSlot: row.timeSlot ? String(row.timeSlot) : null,
    wall: String(row.wall || ""),
    tokenNo: row.tokenNo == null ? null : Number(row.tokenNo),
    tokenSlot: row.tokenSlot ? String(row.tokenSlot) : null,
    tokenChangedFrom: row.tokenChangedFrom == null ? null : Number(row.tokenChangedFrom),
    tokenNotifyPending: Number(row.tokenNotifyPending) || 0,
    queueLinkSent: Number(row.queueLinkSent) || 0,
    queueNoShowTold: Number(row.queueNoShowTold) || 0,
    queueThanksSent: Number(row.queueThanksSent) || 0,
    consultationMode: row.consultationMode ? String(row.consultationMode) : null,
    createdAt: String(row.createdAt || row.wall || ""),
    updatedAt: row.updatedAt ?? null,
    visitStatus: row.visitStatus ? String(row.visitStatus) : null,
    startedAt: row.startedAt ? String(row.startedAt) : null,
  }));
}

export async function composeBoard(input: {
  tenantId: string;
  doctorId: string;
  date: string;
  locationId: string | null;
  now?: { date: string; minutes: number };
}): Promise<{
  board: QueueBoard;
  rows: AptRow[];
  timezone: string;
  now: { date: string; minutes: number };
}> {
  await ensureQueueSchema();
  const timezone = await clinicTimeZone(input.tenantId);
  const now = input.now ?? clinicNow(timezone);
  const schedule = await loadDaySchedule(
    input.tenantId,
    input.doctorId,
    input.date,
    input.locationId,
  );
  const rows = await loadRows(input.tenantId, input.doctorId, input.date, input.locationId);
  const board = buildQueueBoard({
    date: input.date,
    now,
    slots: schedule.slots,
    closedReason: schedule.closedReason,
    appointments: rows.map(toBoardAppointment),
  });
  return { board, rows, timezone, now };
}

function stripPhone(board: QueueBoard): QueueBoard {
  const strip = (cell: QueueBoard["cells"][number]) => ({
    ...cell,
    appointment: cell.appointment ? { ...cell.appointment, phone: null } : null,
  });
  const cells = board.cells.map(strip);
  const find = (cell: QueueBoard["cells"][number]) =>
    cells.find(
      (candidate) =>
        candidate.token === cell.token &&
        candidate.time === cell.time &&
        candidate.extra === cell.extra,
    ) ?? strip(cell);
  return {
    ...board,
    cells,
    serving: board.serving.map(find),
    upNext: board.upNext.map(find),
    line: board.line.map(find),
  };
}

function handoffFor(row: AptRow, token: number | null): VisitHandoff {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    reason: row.reason,
    patientId: row.patientId,
    status: row.status,
    dateTime: row.wall,
    doctorId: row.doctorId,
    timeSlot: row.timeSlot || "",
    tokenNo: token,
  };
}

export interface StaffQueuePayload {
  doctors: QueueDoctor[];
  locations: QueueLocation[];
  doctorId: string;
  locationId: string | null;
  date: string;
  today: string;
  timezone: string;
  board: QueueBoard;
  tvPath: string;
  patientPaths: Record<string, string>;
  consultationIds: Record<string, string>;
  handoff: Record<string, VisitHandoff>;
  room: string;
  serverTime: string;
  canResetLink: boolean;
  missedVisitMessage: boolean;
  soundEnabled: boolean;
}

export async function staffQueuePayload(input: {
  tenantId: string;
  role: string;
  doctorId: string | null;
  forcedDoctorId: string | null;
  locationId: string | null;
  forcedLocationId: string | null;
  date: string | null;
}): Promise<StaffQueuePayload> {
  await ensureQueueSchema();
  const timezone = await clinicTimeZone(input.tenantId);
  const now = clinicNow(timezone);
  const date = input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : now.date;
  const doctors = await listQueueDoctors(input.tenantId);
  const explicit = input.forcedDoctorId ? null : input.doctorId;
  if (explicit && !doctors.some((doctor) => doctor.id === explicit)) {
    throw new QueueActionError(404, "That doctor is not in this clinic.");
  }
  const doctorId = input.forcedDoctorId || explicit || doctors[0]?.id || "";
  if (!doctorId) throw new QueueActionError(404, "Add a doctor before opening the live queue.");
  if (input.forcedDoctorId && !doctors.some((doctor) => doctor.id === doctorId)) {
    throw new QueueActionError(404, "That doctor is not in this clinic.");
  }
  const locationId = input.forcedLocationId || input.locationId || null;
  const composed = await composeBoard({
    tenantId: input.tenantId,
    doctorId,
    date,
    locationId,
    now,
  });
  const identity = await clinicIdentity(input.tenantId);
  const slug = identity.active
    ? await ensureWaitingSlug(input.tenantId, identity.clinicName)
    : "clinic";
  const secret = await tenantLinkSecret(input.tenantId);
  const settings = await displaySettings(input.tenantId);
  const patientPaths: Record<string, string> = {};
  const consultationIds: Record<string, string> = {};
  const handoff: Record<string, VisitHandoff> = {};
  for (const row of composed.rows) {
    if (queueStatus(row.status) === "cancelled") continue;
    patientPaths[row.id] = patientPath(row.id, secret);
  }
  for (const cell of composed.board.cells) {
    const id = cell.appointment?.id;
    if (!id) continue;
    const row = composed.rows.find((candidate) => candidate.id === id);
    if (!row) continue;
    handoff[id] = handoffFor(row, cell.token);
    if (row.visitStatus === "in_progress" || row.visitStatus === "completed")
      consultationIds[id] = id;
  }
  return {
    doctors,
    locations: await listQueueLocations(input.tenantId),
    doctorId,
    locationId,
    date,
    today: now.date,
    timezone,
    board: stripPhone(composed.board),
    tvPath: waitingRoomPath(slug),
    patientPaths,
    consultationIds,
    handoff,
    room: queueRoomName(secret, input.tenantId),
    serverTime: new Date().toISOString(),
    canResetLink: input.role === "admin",
    missedVisitMessage: settings.missedMessage,
    soundEnabled: await waitingRoomSoundEnabled(input.tenantId),
  };
}

function prettyDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${day} ${months[(month || 1) - 1]} ${year}`;
}

function prettyTime(hhmm: string): string {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!match) return hhmm;
  return formatSlotLabel(Number(match[1]) * 60 + Number(match[2]));
}

function referenceOf(id: string): string {
  return (
    id
      .replace(/[^a-zA-Z0-9]/g, "")
      .slice(-8)
      .toUpperCase() || "BOOKING"
  );
}

async function messageable(tenantId: string, phone: string | null): Promise<string | null> {
  if (!phone) return null;
  const { consentPhone, evaluateConsent } = await import("./notify-consent");
  const normalized = consentPhone(phone);
  if (!normalized) return null;
  const decision = await evaluateConsent({
    tenantId,
    phone: normalized,
    mode: "implied_by_booking",
  });
  return decision.allowed ? normalized : null;
}

async function insideCustomerWindow(tenantId: string, phone: string): Promise<boolean> {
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
    if (!row?.createdAt) return false;
    const at = new Date(row.createdAt).getTime();
    return Number.isFinite(at) && Date.now() - at < 24 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

async function claimKey(key: string, tenantId: string, appointmentId: string): Promise<boolean> {
  try {
    await execute(
      "INSERT INTO QueueMessageClaim (idempotencyKey, tenantId, appointmentId, outcome) VALUES (?, ?, ?, 'pending')",
      [key, tenantId, appointmentId],
    );
    return true;
  } catch (err: any) {
    const message = String(err?.code || err?.message || "");
    if (message.includes("ER_DUP_ENTRY") || message.toLowerCase().includes("duplicate"))
      return false;
    throw err;
  }
}

async function finishClaim(key: string, outcome: string, drop: boolean) {
  if (drop) {
    await execute(
      "DELETE FROM QueueMessageClaim WHERE idempotencyKey COLLATE utf8mb4_unicode_ci = ?",
      [key],
    ).catch(() => undefined);
    return;
  }
  await execute(
    "UPDATE QueueMessageClaim SET outcome = ? WHERE idempotencyKey COLLATE utf8mb4_unicode_ci = ?",
    [outcome, key],
  ).catch(() => undefined);
}

async function logOutgoing(tenantId: string, phone: string, body: string) {
  await execute(
    `INSERT INTO WAConversation (id, tenantId, senderPhone, senderName, direction, message)
     VALUES (?, ?, ?, 'Clinic', 'outgoing', ?)`,
    [`qc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, tenantId, phone, body],
  ).catch(() => undefined);
}

type NoticeKind =
  | "ready"
  | "doctor_ready"
  | "completed"
  | "no_show"
  | "cancelled"
  | "moved"
  | "token_changed"
  | "queue_link";

async function deliverNotice(input: {
  tenantId: string;
  appointmentId: string;
  phone: string | null;
  kind: NoticeKind;
  text: string;
  idempotencyKey: string;
  emit?: {
    type:
      | "booking.reinstated"
      | "booking.completed"
      | "booking.cancelled"
      | "booking.rescheduled"
      | "queue.updated";
    dedupeKey: string;
  };
  link: string | null;
}): Promise<boolean> {
  const phone = await messageable(input.tenantId, input.phone);
  if (!phone) return false;
  const claimed = await claimKey(input.idempotencyKey, input.tenantId, input.appointmentId);
  if (!claimed) return false;
  const windowOpen = await insideCustomerWindow(input.tenantId, phone);
  if (windowOpen) {
    const { sendTextMessage } = await import("./whatsapp-cloud");
    const sent = await sendTextMessage({ to: phone, body: input.text });
    if (!sent.ok) {
      await finishClaim(input.idempotencyKey, "transport", true);
      return false;
    }
    await logOutgoing(input.tenantId, phone, input.text);
    await finishClaim(input.idempotencyKey, "text", false);
    return true;
  }
  if (!input.emit) {
    await finishClaim(input.idempotencyKey, "no_template", false);
    return false;
  }
  const { emitBookingEvent, dispatchSoon } = await import("./notify-engine");
  const result = await emitBookingEvent({
    tenantId: input.tenantId,
    appointmentId: input.appointmentId,
    type: input.emit.type,
    source: "live_queue",
    dedupeKey: input.emit.dedupeKey,
    skipReminders: input.emit.type !== "booking.rescheduled",
  });
  if (!result.ok || !result.inserted) {
    await finishClaim(input.idempotencyKey, "template_failed", true);
    return false;
  }
  dispatchSoon(result.eventId);
  await finishClaim(input.idempotencyKey, "template", false);
  return true;
}

function publicSiteOrigin(): string | null {
  const configured = String(process.env.APP_ORIGIN || process.env.PUBLIC_ORIGIN || "").trim();
  if (!configured) return null;
  return isPublicOrigin(configured) ? configured.replace(/\/+$/, "") : null;
}

async function patientLink(tenantId: string, appointmentId: string): Promise<string | null> {
  const origin = publicSiteOrigin();
  if (!origin || !isPublicHttpsOrigin(origin)) return null;
  return `${origin}${patientPath(appointmentId, await tenantLinkSecret(tenantId))}`;
}

function minuteKey(timezone: string): string {
  const now = clinicNow(timezone);
  const hh = String(Math.floor(now.minutes / 60)).padStart(2, "0");
  const mm = String(now.minutes % 60).padStart(2, "0");
  return `${now.date} ${hh}:${mm}`;
}

async function doctorLabel(doctorId: string): Promise<string> {
  const row = await queryOne<any>(
    "SELECT name FROM Doctor WHERE id COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
    [doctorId],
  );
  const name = String(row?.name || "your doctor");
  return name.startsWith("Dr") ? name : `Dr. ${name}`;
}

export async function setQueueStatus(input: {
  tenantId: string;
  appointmentId: string;
  status: "ready" | "in_progress" | "completed" | "no_show" | "cancelled";
  notify?: boolean;
  actorId?: string | null;
  forcedDoctorId?: string | null;
}): Promise<{ messaged: boolean; token: number | null; time: string }> {
  await ensureQueueSchema();
  const notify = input.notify !== false;
  const row = await queryOne<any>(
    `SELECT a.id, a.tenantId, a.name, a.phone, a.whatsapp, a.status, a.doctorId, a.locationId,
            a.timeSlot, a.consultationMode, a.queueNoShowTold, a.queueThanksSent, a.tokenNo,
            DATE_FORMAT(a.dateTime, '%Y-%m-%d %H:%i:%s') AS wall,
            v.status AS visitStatus
       FROM Appointment a
       LEFT JOIN QueueVisit v ON v.appointmentId COLLATE utf8mb4_unicode_ci = a.id COLLATE utf8mb4_unicode_ci
      WHERE a.id COLLATE utf8mb4_unicode_ci = ? AND a.tenantId COLLATE utf8mb4_unicode_ci = ? LIMIT 1`,
    [input.appointmentId, input.tenantId],
  );
  if (!row) throw new QueueActionError(404, "Appointment not found.");
  if (input.forcedDoctorId && String(row.doctorId || "") !== input.forcedDoctorId) {
    throw new QueueActionError(403, "You can only update your own queue.");
  }
  const current = deriveQueueState({
    status: queueStatus(row.status),
    consultationStatus: visitStatus(row.visitStatus),
  });
  if (current === "done" && input.status !== "completed") {
    throw new QueueActionError(409, "This visit is finished and cannot be moved.");
  }
  const time = hhmmFromRow({ timeSlot: row.timeSlot, wall: row.wall });
  const date = String(row.wall || "").slice(0, 10);
  const timezone = await clinicTimeZone(input.tenantId);
  const phone = (row.whatsapp || row.phone || null) as string | null;
  const doctor = row.doctorId ? await doctorLabel(String(row.doctorId)) : "The doctor";
  const clinic = (await clinicIdentity(input.tenantId)).clinicName;
  const keyBase = `${input.status}@${date} ${time}#${minuteKey(timezone)}`;
  let messaged = false;
  const nextToken = row.tokenNo == null ? null : Number(row.tokenNo);

  if (input.status === "ready") {
    if (row.visitStatus === "in_progress") {
      throw new QueueActionError(409, "A consultation is in progress.");
    }
    if (current === "waiting") return { messaged: false, token: nextToken, time };
    const taken = await queryOne<any>(
      `SELECT id FROM Appointment
        WHERE tenantId COLLATE utf8mb4_unicode_ci = ? AND doctorId COLLATE utf8mb4_unicode_ci = ? AND DATE(dateTime) = ? AND id COLLATE utf8mb4_unicode_ci <> ?
          AND status NOT IN ('Cancelled')
          AND (timeSlot COLLATE utf8mb4_unicode_ci = ? OR DATE_FORMAT(dateTime, '%H:%i') = ?)
        LIMIT 1`,
      [input.tenantId, row.doctorId, date, row.id, row.timeSlot, time],
    );
    if (taken) {
      throw new QueueActionError(
        409,
        "This slot was taken by someone else. Reschedule the patient.",
      );
    }
    await execute(
      `UPDATE Appointment
          SET status = 'Confirmed', queueNoShowTold = 0, queueThanksSent = 0, updatedAt = NOW(3)
        WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ?`,
      [row.id, input.tenantId],
    );
    if (notify) {
      messaged = await deliverNotice({
        tenantId: input.tenantId,
        appointmentId: row.id,
        phone,
        kind: "ready",
        text: `Hello ${row.name},\n\nYour appointment at ${clinic} is back on. Clinic queue no. ${nextToken ?? "—"} at ${prettyTime(time)}.`,
        idempotencyKey: keyBase,
        emit: { type: "booking.reinstated", dedupeKey: keyBase },
        link: null,
      });
    }
  } else if (input.status === "in_progress") {
    const already = row.visitStatus === "in_progress";
    if (queueStatus(row.status) === "cancelled" || queueStatus(row.status) === "no_show") {
      await execute(
        `UPDATE Appointment SET status = 'Confirmed', queueNoShowTold = 0, updatedAt = NOW(3) WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ?`,
        [row.id, input.tenantId],
      );
    }
    await execute(
      `INSERT INTO QueueVisit (appointmentId, tenantId, status, startedAt)
       VALUES (?, ?, 'in_progress', NOW(3))
       ON DUPLICATE KEY UPDATE status = 'in_progress', startedAt = COALESCE(startedAt, NOW(3))`,
      [row.id, input.tenantId],
    );
    if (notify && !already) {
      messaged = await deliverNotice({
        tenantId: input.tenantId,
        appointmentId: row.id,
        phone,
        kind: "doctor_ready",
        text: `${doctor} is ready to see you now. Please proceed to the consultation room.`,
        idempotencyKey: keyBase,
        link: null,
      });
    }
  } else if (input.status === "completed") {
    if (current === "done") return { messaged: false, token: nextToken, time };
    await execute(
      `UPDATE QueueVisit
          SET status = 'completed', completedAt = NOW(3),
              durationMin = TIMESTAMPDIFF(MINUTE, startedAt, NOW(3)),
              completedBy = ?
        WHERE appointmentId COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ? AND status = 'in_progress'`,
      [input.actorId || null, row.id, input.tenantId],
    );
    await execute(
      `UPDATE Appointment SET status = 'Completed', updatedAt = NOW(3) WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ?`,
      [row.id, input.tenantId],
    );
    if (notify && !row.queueThanksSent) {
      messaged = await deliverNotice({
        tenantId: input.tenantId,
        appointmentId: row.id,
        phone,
        kind: "completed",
        text: `Thank you for visiting ${clinic}. Your consultation with ${doctor} is complete.`,
        idempotencyKey: keyBase,
        emit: { type: "booking.completed", dedupeKey: keyBase },
        link: null,
      });
      if (messaged) {
        await execute(
          "UPDATE Appointment SET queueThanksSent = 1 WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ?",
          [row.id, input.tenantId],
        );
      }
    }
  } else if (input.status === "no_show") {
    if (row.visitStatus === "in_progress") {
      throw new QueueActionError(409, "A consultation is in progress.");
    }
    if (queueStatus(row.status) === "no_show") return { messaged: false, token: nextToken, time };
    const settings = await displaySettings(input.tenantId);
    await execute(
      `UPDATE Appointment SET status = 'No Show', updatedAt = NOW(3) WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ?`,
      [row.id, input.tenantId],
    );
    if (row.queueNoShowTold || !settings.missedMessage || !notify) {
      return { messaged: false, token: nextToken, time };
    }
    const origin = publicSiteOrigin();
    const book = origin ? `${origin}/book/${input.tenantId}` : null;
    messaged = await deliverNotice({
      tenantId: input.tenantId,
      appointmentId: row.id,
      phone,
      kind: "no_show",
      text: `We missed you at ${clinic} today.${book ? ` You can book again: ${book}` : " Please contact the clinic to book again."}`,
      idempotencyKey: keyBase,
      link: book,
    });
    if (messaged) {
      await execute(
        "UPDATE Appointment SET queueNoShowTold = 1 WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ?",
        [row.id, input.tenantId],
      );
    }
  } else if (input.status === "cancelled") {
    if (queueStatus(row.status) === "completed" || current === "done") {
      throw new QueueActionError(409, "This visit is already completed.");
    }
    if (queueStatus(row.status) === "cancelled") return { messaged: false, token: nextToken, time };
    await execute(
      `UPDATE QueueVisit SET status = 'cancelled' WHERE appointmentId COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ? AND status = 'in_progress'`,
      [row.id, input.tenantId],
    );
    await execute(
      `UPDATE Appointment SET status = 'Cancelled', updatedAt = NOW(3) WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ?`,
      [row.id, input.tenantId],
    );
    if (row.consultationMode === "video") {
      try {
        const { syncVideoRoomForAppointment } = await import("./video.server");
        await syncVideoRoomForAppointment({
          appointmentId: row.id,
          tenantId: input.tenantId,
          from: "video",
          to: "in_person",
          notify: false,
        });
      } catch (err) {
        console.error("[Live queue] video room cancel failed", (err as Error).message);
      }
    }
    if (notify) {
      messaged = await deliverNotice({
        tenantId: input.tenantId,
        appointmentId: row.id,
        phone,
        kind: "cancelled",
        text: `Your appointment at ${clinic} on ${prettyDate(date)} at ${prettyTime(time)} has been cancelled.`,
        idempotencyKey: keyBase,
        emit: { type: "booking.cancelled", dedupeKey: keyBase },
        link: null,
      });
    }
  }

  pingTenant(input.tenantId);
  return { messaged, token: nextToken, time };
}

export async function callNext(input: {
  tenantId: string;
  doctorId: string;
  locationId: string | null;
  completeCurrent?: boolean;
  notify?: boolean;
  actorId?: string | null;
  forcedDoctorId?: string | null;
}): Promise<{
  called: { token: number; time: string; appointmentId: string } | null;
  completed: number[];
  messaged: boolean;
}> {
  if (input.forcedDoctorId && input.doctorId !== input.forcedDoctorId) {
    throw new QueueActionError(403, "You can only call patients on your own queue.");
  }
  const timezone = await clinicTimeZone(input.tenantId);
  const now = clinicNow(timezone);
  const composed = await composeBoard({
    tenantId: input.tenantId,
    doctorId: input.doctorId,
    date: now.date,
    locationId: input.locationId,
    now,
  });
  const plan = planCallNext(composed.board, input.completeCurrent === true);
  if (!plan.ok) throw new QueueActionError(plan.status || 409, plan.message || "Cannot call next.");
  let messaged = false;
  if (plan.completed.length > 0) {
    const serving = composed.board.serving[0];
    if (serving?.appointment) {
      const done = await setQueueStatus({
        tenantId: input.tenantId,
        appointmentId: serving.appointment.id,
        status: "completed",
        notify: input.notify,
        actorId: input.actorId,
        forcedDoctorId: input.forcedDoctorId,
      });
      messaged = done.messaged;
    }
  }
  if (plan.alreadyCalled || !plan.called) {
    return { called: plan.called, completed: plan.completed, messaged };
  }
  const called = await setQueueStatus({
    tenantId: input.tenantId,
    appointmentId: plan.called.appointmentId,
    status: "in_progress",
    notify: input.notify,
    actorId: input.actorId,
    forcedDoctorId: input.forcedDoctorId,
  });
  return { called: plan.called, completed: plan.completed, messaged: messaged || called.messaged };
}

export async function moveQueueToken(input: {
  tenantId: string;
  appointmentId: string;
  toTime: string;
  notify?: boolean;
  forcedDoctorId?: string | null;
  forcedLocationId?: string | null;
}): Promise<{ messaged: number }> {
  await ensureQueueSchema();
  if (!/^\d{2}:\d{2}$/.test(input.toTime))
    throw new QueueActionError(400, "Choose a time on the schedule.");
  const seed = await queryOne<any>(
    `SELECT doctorId, locationId, DATE_FORMAT(dateTime, '%Y-%m-%d') AS day
       FROM Appointment WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ? LIMIT 1`,
    [input.appointmentId, input.tenantId],
  );
  if (!seed) throw new QueueActionError(404, "Appointment not found.");
  if (input.forcedDoctorId && String(seed.doctorId) !== input.forcedDoctorId) {
    throw new QueueActionError(403, "You can only move patients on your own queue.");
  }
  const locationId = input.forcedLocationId || (seed.locationId ? String(seed.locationId) : null);
  const timezone = await clinicTimeZone(input.tenantId);
  const now = clinicNow(timezone);
  const date = String(seed.day);
  if (date < now.date) throw new QueueActionError(409, "That day has already passed.");
  const composed = await composeBoard({
    tenantId: input.tenantId,
    doctorId: String(seed.doctorId),
    date,
    locationId,
    now,
  });
  const source = composed.board.cells.find((cell) => cell.appointment?.id === input.appointmentId);
  if (!source || source.state !== "waiting") {
    throw new QueueActionError(409, "Only a waiting patient can be moved.");
  }
  const target = composed.board.cells.find((cell) => !cell.extra && cell.time === input.toTime);
  if (!target) throw new QueueActionError(409, "That time is not on today's schedule.");
  if (target.time === source.time) return { messaged: 0 };
  if (target.appointment && (source.extra || target.state !== "waiting")) {
    throw new QueueActionError(409, "That slot cannot take this patient.");
  }
  if (!target.appointment && target.state !== "vacant") {
    throw new QueueActionError(409, "That slot cannot take this patient.");
  }
  const sourceId = source.appointment!.id;
  const targetId = target.appointment?.id ?? null;
  const clinic = (await clinicIdentity(input.tenantId)).clinicName;
  const doctor = await doctorLabel(String(seed.doctorId));
  const notify = input.notify !== false;

  await withTransaction(async (conn) => {
    const read = async (time: string) => {
      const label = prettyTime(time);
      const params: unknown[] = [input.tenantId, seed.doctorId, date, label, time];
      let locationSql = " AND (locationId IS NULL OR locationId COLLATE utf8mb4_unicode_ci = '')";
      if (locationId) {
        locationSql = " AND locationId COLLATE utf8mb4_unicode_ci = ?";
        params.push(locationId);
      }
      const found = (await conn.query(
        `SELECT id FROM Appointment
          WHERE tenantId COLLATE utf8mb4_unicode_ci = ? AND doctorId COLLATE utf8mb4_unicode_ci = ? AND DATE(dateTime) = ?
            AND status NOT IN ('Cancelled')
            AND (timeSlot COLLATE utf8mb4_unicode_ci = ? OR DATE_FORMAT(dateTime, '%H:%i') = ?)${locationSql}
          FOR UPDATE`,
        params,
      )) as Array<{ id: string }>;
      return found.map((item) => String(item.id));
    };
    const atSource = await read(source.time);
    const atTarget = await read(target.time);
    const sourceOk = atSource.length === 1 && atSource[0] === sourceId;
    const targetOk = targetId
      ? atTarget.length === 1 && atTarget[0] === targetId
      : atTarget.length === 0;
    if (!sourceOk || !targetOk) {
      throw new QueueActionError(409, "The queue changed. Refresh and try again.");
    }
    const write = async (id: string, time: string, token: number) => {
      await conn.query(
        `UPDATE Appointment
            SET dateTime = ?, timeSlot COLLATE utf8mb4_unicode_ci = ?, tokenNo = ?, tokenSlot = ?, updatedAt = NOW(3)
          WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ?`,
        [`${date} ${time}:00`, prettyTime(time), token, `${date} ${time}`, id, input.tenantId],
      );
    };
    await write(sourceId, target.time, target.token);
    if (targetId) await write(targetId, source.time, source.token);
  });

  let messaged = 0;
  if (notify) {
    const moves = [
      {
        id: sourceId,
        phone: source.appointment?.phone || null,
        name: source.appointment?.name || "",
        fromToken: source.token,
        toToken: target.token,
        fromTime: source.time,
        toTime: target.time,
      },
    ];
    if (target.appointment && targetId) {
      moves.push({
        id: targetId,
        phone: target.appointment.phone,
        name: target.appointment.name,
        fromToken: target.token,
        toToken: source.token,
        fromTime: target.time,
        toTime: source.time,
      });
    }
    for (const move of moves) {
      const earlier = move.toTime < move.fromTime;
      const sent = await deliverNotice({
        tenantId: input.tenantId,
        appointmentId: move.id,
        phone:
          composed.rows.find((row) => row.id === move.id)?.whatsapp ||
          composed.rows.find((row) => row.id === move.id)?.phone ||
          move.phone,
        kind: "moved",
        text: queueMoveText({
          name: move.name,
          clinic,
          doctor,
          toToken: move.toToken,
          toTime: prettyTime(move.toTime),
          fromToken: move.fromToken,
          fromTime: prettyTime(move.fromTime),
          earlier,
          link: await patientLink(input.tenantId, move.id),
        }),
        idempotencyKey: `moved@${date} ${move.toTime}#${minuteKey(timezone)}:${move.id}`,
        emit: { type: "booking.rescheduled", dedupeKey: `${date} ${move.toTime}` },
        link: await patientLink(input.tenantId, move.id),
      });
      if (sent) messaged += 1;
    }
  }
  pingTenant(input.tenantId);
  return { messaged };
}

export async function rotateDisplayLink(tenantId: string): Promise<{ path: string }> {
  await ensureQueueSchema();
  const secret = await tenantLinkSecret(tenantId);
  await displaySettings(tenantId);
  await execute(
    "UPDATE QueueDisplay SET version = version + 1 WHERE tenantId COLLATE utf8mb4_unicode_ci = ?",
    [tenantId],
  );
  const settings = await displaySettings(tenantId);
  pingTenant(tenantId);
  return { path: tvPath(tenantId, settings.version, secret) };
}

const publicCache = new Map<string, { at: number; value: unknown }>();

/** Missing or any value other than 0 means this clinic's waiting-room speech is on. */
export async function waitingRoomSoundEnabled(tenantId: string): Promise<boolean> {
  await ensureQueueSchema();
  await displaySettings(tenantId);
  const row = await queryOne<any>(
    "SELECT soundOn FROM QueueDisplay WHERE tenantId COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
    [tenantId],
  );
  if (!row || row.soundOn == null) return true;
  return Number(row.soundOn) !== 0;
}

export async function setWaitingRoomSound(tenantId: string, enabled: boolean): Promise<boolean> {
  await ensureQueueSchema();
  await displaySettings(tenantId);
  await execute(
    "UPDATE QueueDisplay SET soundOn = ? WHERE tenantId COLLATE utf8mb4_unicode_ci = ?",
    [enabled ? 1 : 0, tenantId],
  );
  publicCache.clear();
  await pingTenant(tenantId);
  return enabled;
}

async function cachedRead<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = publicCache.get(key);
  if (hit && Date.now() - hit.at < 1500) return hit.value as T;
  try {
    const value = await load();
    publicCache.set(key, { at: Date.now(), value });
    if (publicCache.size > 500) {
      const oldest = publicCache.keys().next().value;
      if (oldest) publicCache.delete(oldest);
    }
    return value;
  } catch (err) {
    publicCache.delete(key);
    throw err;
  }
}

export async function publicQueuePayload(
  key: string,
  doctorId: string | null,
  locationId: string | null,
) {
  await ensureQueueSchema();
  const signed = splitSignedKey(key);
  if (!signed) throw new QueueActionError(404, "This screen link is invalid or was reset.");
  const soundEnabled = await waitingRoomSoundEnabled(signed.id);
  return cachedRead(
    `tv:${key}:${doctorId ?? ""}:${locationId ?? ""}:${soundEnabled ? 1 : 0}`,
    async () => {
      const parts = splitSignedKey(key);
      if (!parts) {
        throw new QueueActionError(404, "This screen link is invalid or was reset.");
      }
      const identity = await clinicIdentity(parts.id);
      if (!identity.active)
        throw new QueueActionError(404, "This screen link is invalid or was reset.");
      const secret = await tenantLinkSecret(parts.id);
      const settings = await displaySettings(parts.id);
      const expected = signQueueDisplay(secret, parts.id, settings.version);
      if (!verifyQueueSig(expected, parts.sig)) {
        throw new QueueActionError(404, "This screen link is invalid or was reset.");
      }
      const timezone = await clinicTimeZone(parts.id);
      const now = clinicNow(timezone);
      const doctors = await listQueueDoctors(parts.id);
      const requested =
        doctorId && doctors.some((doctor) => doctor.id === doctorId) ? doctorId : null;
      if (doctorId && !requested)
        throw new QueueActionError(404, "This screen link is invalid or was reset.");
      const chosen = requested ? doctors.filter((doctor) => doctor.id === requested) : doctors;
      const boards = [];
      for (const doctor of chosen) {
        const composed = await composeBoard({
          tenantId: parts.id,
          doctorId: doctor.id,
          date: now.date,
          locationId,
          now,
        });
        const pub = toPublicBoard(composed.board);
        if (!requested && pub.cells.length === 0) continue;
        boards.push({
          doctorId: doctor.id,
          doctorName: doctor.name,
          designation: doctor.designation,
          department: doctor.department,
          board: pub,
        });
      }
      return {
        clinicName: identity.clinicName,
        date: now.date,
        timezone,
        serverTime: new Date().toISOString(),
        room: queueRoomName(secret, parts.id),
        soundEnabled,
        doctors: boards,
      };
    },
  );
}

export async function waitingRoomPayload(
  slug: string,
  doctorId: string | null,
  locationId: string | null,
) {
  await ensureQueueSchema();
  const owner = await queryOne<any>(
    "SELECT tenantId FROM QueueDisplay WHERE waitingSlug COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
    [slug],
  );
  if (!owner?.tenantId) throw new QueueActionError(404, "This waiting room was not found.");
  const soundEnabled = await waitingRoomSoundEnabled(String(owner.tenantId));
  return cachedRead(
    `wr:${slug}:${doctorId ?? ""}:${locationId ?? ""}:${soundEnabled ? 1 : 0}`,
    async () => {
      const row = await queryOne<any>(
        "SELECT tenantId FROM QueueDisplay WHERE waitingSlug COLLATE utf8mb4_unicode_ci = ? LIMIT 1",
        [slug],
      );
      if (!row?.tenantId) throw new QueueActionError(404, "This waiting room was not found.");
      const tenantId = String(row.tenantId);
      const identity = await clinicIdentity(tenantId);
      if (!identity.active) throw new QueueActionError(404, "This waiting room was not found.");
      const secret = await tenantLinkSecret(tenantId);
      const timezone = await clinicTimeZone(tenantId);
      const now = clinicNow(timezone);
      const doctors = await listQueueDoctors(tenantId);
      const requested =
        doctorId && doctors.some((doctor) => doctor.id === doctorId) ? doctorId : null;
      if (doctorId && !requested)
        throw new QueueActionError(404, "That doctor is not in this clinic.");
      const chosen = requested ? doctors.filter((doctor) => doctor.id === requested) : doctors;
      const boards = [];
      for (const doctor of chosen) {
        const composed = await composeBoard({
          tenantId,
          doctorId: doctor.id,
          date: now.date,
          locationId,
          now,
        });
        const pub = toPublicBoard(composed.board, { maskNames: false });
        if (!requested && pub.cells.length === 0) continue;
        boards.push({
          doctorId: doctor.id,
          doctorName: doctor.name,
          designation: doctor.designation,
          department: doctor.department,
          board: pub,
        });
      }
      return {
        clinicName: identity.clinicName,
        date: now.date,
        timezone,
        serverTime: new Date().toISOString(),
        room: queueRoomName(secret, tenantId),
        soundEnabled,
        doctors: boards,
      };
    },
  );
}

export async function patientQueuePayload(
  key: string,
): Promise<PatientQueueView & { headline: string }> {
  await ensureQueueSchema();
  return cachedRead(`pt:${key}`, async () => {
    const parts = splitSignedKey(key);
    if (!parts) {
      throw new QueueActionError(
        404,
        "This link is invalid or the appointment is no longer available.",
      );
    }
    const row = await queryOne<any>(
      `SELECT a.id, a.tenantId, a.name, a.status, a.doctorId, a.locationId, a.timeSlot, a.tokenNo,
              DATE_FORMAT(a.dateTime, '%Y-%m-%d %H:%i:%s') AS wall,
              v.status AS visitStatus
         FROM Appointment a
         LEFT JOIN QueueVisit v ON v.appointmentId COLLATE utf8mb4_unicode_ci = a.id COLLATE utf8mb4_unicode_ci
        WHERE a.id COLLATE utf8mb4_unicode_ci = ? LIMIT 1`,
      [parts.id],
    );
    if (!row)
      throw new QueueActionError(
        404,
        "This link is invalid or the appointment is no longer available.",
      );
    const secret = await tenantLinkSecret(String(row.tenantId));
    const expected = signPatientQueue(secret, String(row.id));
    if (!verifyQueueSig(expected, parts.sig)) {
      throw new QueueActionError(
        404,
        "This link is invalid or the appointment is no longer available.",
      );
    }
    const identity = await clinicIdentity(String(row.tenantId));
    if (!identity.active) {
      throw new QueueActionError(
        404,
        "This link is invalid or the appointment is no longer available.",
      );
    }
    const timezone = await clinicTimeZone(String(row.tenantId));
    const now = clinicNow(timezone);
    const date = String(row.wall || "").slice(0, 10);
    const composed = await composeBoard({
      tenantId: String(row.tenantId),
      doctorId: String(row.doctorId),
      date,
      locationId: row.locationId ? String(row.locationId) : null,
      now,
    });
    const doctor = (await listQueueDoctors(String(row.tenantId))).find(
      (item) => item.id === String(row.doctorId),
    );
    const view = buildPatientView({
      board: composed.board,
      now,
      appointment: {
        id: String(row.id),
        name: String(row.name || ""),
        time: hhmmFromRow({ timeSlot: row.timeSlot, wall: row.wall }),
        token: row.tokenNo == null ? null : Number(row.tokenNo),
        status: queueStatus(row.status),
        consultationStatus: visitStatus(row.visitStatus),
      },
      doctorName: doctor?.name || "Your doctor",
      specialization: doctor?.designation || doctor?.department || null,
      clinicName: identity.clinicName,
      serverTime: new Date().toISOString(),
    });
    return { ...view, headline: patientHeadline(view) };
  });
}

function patientHeadline(view: PatientQueueView): string {
  if (view.you.state === "cancelled") return "Your appointment was cancelled.";
  if (view.you.state === "done") return "Your visit is completed.";
  if (view.you.state === "no_show") return "This visit was marked as missed.";
  if (view.when === "past") return "This date has passed.";
  if (view.when === "future")
    return `You are booked. The live queue opens on ${prettyDate(view.date)}.`;
  if (view.you.state === "serving") return "It's your turn.";
  if (view.position === 1) return "You are next.";
  return "You are in the queue. This page updates by itself.";
}

async function sendTokenChange(input: {
  tenantId: string;
  row: AptRow;
  from: number;
  to: number;
  date: string;
  time: string;
  timezone: string;
}) {
  const clinic = (await clinicIdentity(input.tenantId)).clinicName;
  const doctor = await doctorLabel(input.row.doctorId);
  const link = await patientLink(input.tenantId, input.row.id);
  return deliverNotice({
    tenantId: input.tenantId,
    appointmentId: input.row.id,
    phone: input.row.whatsapp || input.row.phone,
    kind: "token_changed",
    text: queueNumberChangedText({
      name: input.row.name,
      clinic,
      doctor,
      date: prettyDate(input.date),
      time: prettyTime(input.time),
      from: input.from,
      to: input.to,
      reference: referenceOf(input.row.id),
      link,
    }),
    idempotencyKey: `token_changed@${input.date} ${input.time}#${input.to}`,
    emit: { type: "queue.updated", dedupeKey: `${input.date} ${input.time}#${input.to}` },
    link,
  });
}

export async function syncDoctorDay(
  tenantId: string,
  doctorId: string,
  date: string,
  locationId: string | null,
  notify = true,
): Promise<void> {
  const timezone = await clinicTimeZone(tenantId);
  const today = clinicNow(timezone).date;
  if (date < today) return;
  const composed = await composeBoard({ tenantId, doctorId, date, locationId });
  const recorded = composed.rows
    .filter((row) => queueStatus(row.status) !== "cancelled")
    .map((row) => ({ appointmentId: row.id, token: row.tokenNo }));
  const changes = planTokenChanges(composed.board.cells, recorded, { notify });
  const handled = new Set<string>();
  for (const change of changes) {
    const row = composed.rows.find((candidate) => candidate.id === change.appointmentId);
    const cell = composed.board.cells.find(
      (candidate) => candidate.appointment?.id === change.appointmentId,
    );
    if (!row || !cell) continue;
    const result = await execute(
      `UPDATE Appointment
          SET tokenNo = ?, tokenSlot = ?, tokenChangedFrom = ?, tokenChangedAt = IF(? IS NULL, tokenChangedAt, NOW(3)),
              tokenNotifyPending = 0, updatedAt = NOW(3)
        WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ? AND updatedAt <=> ?`,
      [
        change.to,
        `${date} ${cell.time}`,
        change.from,
        change.from,
        row.id,
        tenantId,
        row.updatedAt,
      ],
    );
    if (!result.affectedRows) continue;
    handled.add(row.id);
    if (change.from != null && change.notify) {
      await sendTokenChange({
        tenantId,
        row,
        from: change.from,
        to: change.to,
        date,
        time: cell.time,
        timezone,
      });
    }
  }
  for (const row of composed.rows) {
    if (!row.tokenNotifyPending || handled.has(row.id)) continue;
    const cell = composed.board.cells.find((candidate) => candidate.appointment?.id === row.id);
    const announce =
      cell &&
      cell.state === "waiting" &&
      !cell.past &&
      row.tokenChangedFrom != null &&
      row.tokenChangedFrom !== cell.token;
    if (announce && notify) {
      await sendTokenChange({
        tenantId,
        row,
        from: Number(row.tokenChangedFrom),
        to: cell.token,
        date,
        time: cell.time,
        timezone,
      });
    }
    await execute(
      "UPDATE Appointment SET tokenNotifyPending = 0 WHERE id COLLATE utf8mb4_unicode_ci = ? AND tenantId COLLATE utf8mb4_unicode_ci = ?",
      [row.id, tenantId],
    );
  }
}

export async function syncTenantWindow(
  tenantId: string,
  doctorId: string | null,
  days: number,
): Promise<void> {
  await ensureQueueSchema();
  const timezone = await clinicTimeZone(tenantId);
  const start = clinicNow(timezone).date;
  const end = addCalendarDays(start, days);
  const params: unknown[] = [tenantId, `${start} 00:00:00`, `${end} 23:59:59`];
  let doctorSql = "";
  if (doctorId) {
    doctorSql = " AND doctorId COLLATE utf8mb4_unicode_ci = ?";
    params.push(doctorId);
  }
  const rows = await query<any>(
    `SELECT DISTINCT doctorId, DATE_FORMAT(dateTime, '%Y-%m-%d') AS day, locationId
       FROM Appointment
      WHERE tenantId COLLATE utf8mb4_unicode_ci = ? AND doctorId IS NOT NULL
        AND dateTime >= ? AND dateTime <= ?
        AND status IN ('Pending', 'Confirmed')${doctorSql}`,
    params,
  );
  for (const row of rows) {
    try {
      await syncDoctorDay(
        tenantId,
        String(row.doctorId),
        String(row.day),
        row.locationId ? String(row.locationId) : null,
        true,
      );
    } catch (err) {
      console.error(
        "[Live queue] doctor-day sync failed",
        row.doctorId,
        row.day,
        (err as Error).message,
      );
    }
  }
}

const kicks = new Map<string, ReturnType<typeof setTimeout>>();

export function kickQueueSync(tenantId: string, doctorId: string | null): void {
  const key = `${tenantId}:${doctorId ?? "*"}`;
  const existing = kicks.get(key);
  if (existing) clearTimeout(existing);
  kicks.set(
    key,
    setTimeout(() => {
      kicks.delete(key);
      void syncTenantWindow(tenantId, doctorId, 60).catch((err) =>
        console.error("[Live queue] schedule sync failed", (err as Error).message),
      );
    }, 1200),
  );
}

export async function sweepLiveQueue(): Promise<void> {
  await ensureQueueSchema();
  const rows = await query<any>(
    `SELECT DISTINCT tenantId FROM Appointment
      WHERE dateTime >= CURDATE() AND dateTime < DATE_ADD(CURDATE(), INTERVAL 8 DAY)
        AND status IN ('Pending', 'Confirmed')`,
  );
  for (const row of rows) {
    const tenantId = String(row.tenantId);
    try {
      await syncTenantWindow(tenantId, null, 7);
      await sendDueQueueLinks(tenantId);
    } catch (err) {
      console.error("[Live queue] sweep failed", tenantId, (err as Error).message);
    }
  }
}

async function sendDueQueueLinks(tenantId: string): Promise<void> {
  if (!publicSiteOrigin()) return;
  const rows = await query<any>(
    `SELECT a.id, a.name, a.phone, a.whatsapp, a.status, a.tokenNo, a.queueLinkSent, a.doctorId,
            DATE_FORMAT(a.createdAt, '%Y-%m-%d %H:%i:%s') AS createdAt,
            DATE_FORMAT(a.dateTime, '%Y-%m-%d %H:%i:%s') AS wall,
            a.timeSlot, v.status AS visitStatus
       FROM Appointment a
       LEFT JOIN QueueVisit v ON v.appointmentId COLLATE utf8mb4_unicode_ci = a.id COLLATE utf8mb4_unicode_ci
      WHERE a.tenantId COLLATE utf8mb4_unicode_ci = ? AND a.status IN ('Pending', 'Confirmed')
        AND a.createdAt >= DATE_SUB(NOW(), INTERVAL 48 HOUR)`,
    [tenantId],
  );
  for (const row of rows) {
    try {
      const link = await patientLink(tenantId, String(row.id));
      let confirmation = false;
      try {
        const event = await queryOne<any>(
          `SELECT id FROM NotificationEvent
            WHERE appointmentId COLLATE utf8mb4_unicode_ci = ? AND eventType IN ('booking.created', 'booking.confirmed')
            LIMIT 1`,
          [row.id],
        );
        confirmation = !!event;
      } catch {
        confirmation = false;
      }
      const bookedAtMs = Date.parse(String(row.createdAt).replace(" ", "T"));
      if (Number(row.queueLinkSent) === 1) {
        // The flag is set when the event is recorded, not when WhatsApp accepts
        // it. A blocked event (for example the button URL could not be filled)
        // is re-armed here once the template can send.
        await emitLiveQueueLink(tenantId, String(row.id));
        continue;
      }
      const due = queueLinkDue({
        status: "scheduled",
        consultationStarted: row.visitStatus === "in_progress" || row.visitStatus === "completed",
        hasPublicLink: !!link && row.tokenNo != null && !!row.doctorId,
        alreadySent: false,
        bookedAtMs: Number.isFinite(bookedAtMs) ? bookedAtMs : 0,
        nowMs: Date.now(),
        confirmationRecorded: confirmation,
        notBeforeMs: QUEUE_LINK_NOT_BEFORE_MS,
      });
      if (!due || !link) continue;
      await emitLiveQueueLink(tenantId, String(row.id));
    } catch (err) {
      console.error("[Live queue] queue link failed", row.id, (err as Error).message);
    }
  }
}
