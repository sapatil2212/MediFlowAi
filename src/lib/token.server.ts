/**
 * token.server.ts — SERVER ONLY
 *
 * Daily token renumbering helper shared by all clinic appointment mutation
 * paths (booking.ts server-fn handlers and auth.ts). Kept in a separate
 * server-only file so it is never pulled into the client bundle; booking.ts
 * imports it via dynamic `await import(...)` inside its handler bodies.
 */
import { query, queryOne, execute } from "./db";
import { isRestaurantProfession } from "./restaurant-availability";
import { clipSlotsToHours, formatClock, parseSlotLabel, resolveDoctorDaySlots } from "./day-sessions";
import { resolveScheduleSource } from "./doctor-location-schedule";
import { assignDailyTokens, queueKey, type TokenAppointment } from "./token-order";

const RELEASED = new Set(["Cancelled", "No Show"]);

/**
 * Start minutes of the slots a doctor offers on one weekday at one branch,
 * resolved exactly like the booking page (branch hours, clinic hours fallback,
 * department hours, breaks). Leave and existing bookings are ignored: a slot
 * keeps its number whether or not it is free.
 */
async function doctorSlotStarts(
  tenantId: string,
  doctorId: string,
  locationId: string | null,
  dayOfWeek: number,
): Promise<number[]> {
  const src = await resolveScheduleSource(doctorId, locationId);
  const daySchedule = await queryOne<any>(
    `SELECT * FROM ${src.table} WHERE doctorId = ?${src.extraSql} AND dayOfWeek = ? LIMIT 1`,
    [doctorId, ...src.extraParams, dayOfWeek],
  );
  const anySchedule = daySchedule
    ? daySchedule
    : await queryOne<any>(`SELECT id FROM ${src.table} WHERE doctorId = ?${src.extraSql} LIMIT 1`, [
        doctorId,
        ...src.extraParams,
      ]);
  const clinicHours = await queryOne<any>(
    "SELECT * FROM ClinicHours WHERE tenantId = ? AND dayOfWeek = ? LIMIT 1",
    [tenantId, dayOfWeek],
  );
  const deptHours = await queryOne<any>(
    `SELECT dept.openTime, dept.closeTime FROM Doctor d
       JOIN Department dept ON d.departmentId = dept.id WHERE d.id = ? LIMIT 1`,
    [doctorId],
  ).catch(() => null);
  const slots = clipSlotsToHours(
    resolveDoctorDaySlots({
      daySchedule: daySchedule ?? null,
      hasAnySchedule: !!anySchedule || src.branch,
      clinicHours: clinicHours ?? null,
    }),
    deptHours?.openTime,
    deptHours?.closeTime,
  );
  return slots.map((s) => s.startMin);
}

export interface RenumberOptions {
  /**
   * An appointment that must NOT be flagged for a "token changed" message —
   * used for the row currently being created or updated, because that flow
   * sends its own confirmation carrying the freshly-read token.
   */
  skipNotifyId?: string;
}

/**
 * Recomputes the daily token numbers for a tenant. A token is the position of
 * the booked slot in the doctor's day (see token-order.ts): with slots 6, 7 and
 * 8 PM the 6 PM patient is #1 even when 8 PM was booked first, and booking an
 * earlier slot later does not move anyone. Each doctor (per branch) has their
 * own numbering.
 *
 * A token can still move when the schedule itself changes or an appointment is
 * rescheduled. Any patient who was already told their old number then holds a
 * stale value, so this flags those rows via `tokenNotifyPending`; the reminder
 * scheduler sends one corrected message per affected patient on its next cycle.
 *
 * Restaurant tenants are intentionally skipped: their tokens are a
 * first-come-first-served queue managed by a dedicated counter.
 */
export async function renumberDailyTokens(
  tenantId: string,
  date: Date | string,
  opts: RenumberOptions = {},
): Promise<void> {
  const dateVal = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(dateVal.getTime())) return;

  const prof = await queryOne<any>("SELECT profession FROM User WHERE tenantId = ? LIMIT 1", [
    tenantId,
  ]);
  if (isRestaurantProfession(prof?.profession)) return;

  // Snapshot the current tokens so we can tell which patients need a correction.
  const before = await query<any>(
    `SELECT id, tokenNo, status, doctorId, locationId, timeSlot, dateTime, createdAt
       FROM Appointment
      WHERE tenantId = ? AND DATE(dateTime) = DATE(?)`,
    [tenantId, dateVal],
  );
  if (before.length === 0) return;

  const toDate = (v: any) => (v instanceof Date ? v : new Date(v));
  // Weekday of the stored rows (local wall clock, matching DATE(dateTime)).
  const dayOfWeek = toDate(before[0].dateTime).getDay();

  const appts: TokenAppointment[] = before.map((row: any) => {
    const dt = toDate(row.dateTime);
    const fromLabel = parseSlotLabel(row.timeSlot);
    return {
      id: String(row.id),
      doctorId: row.doctorId ? String(row.doctorId) : null,
      locationId: row.locationId ? String(row.locationId) : null,
      startMin: fromLabel ?? dt.getHours() * 60 + dt.getMinutes(),
      createdAtMs: row.createdAt ? toDate(row.createdAt).getTime() || 0 : 0,
      released: RELEASED.has(String(row.status || "")),
    };
  });

  // Each doctor's slot list for the day, per branch.
  const slotStarts = new Map<string, number[]>();
  for (const a of appts) {
    const key = queueKey(a);
    if (!a.doctorId || slotStarts.has(key)) continue;
    try {
      slotStarts.set(key, await doctorSlotStarts(tenantId, a.doctorId, a.locationId, dayOfWeek));
    } catch (e: any) {
      // Without a slot list the queue falls back to time order (still sane).
      console.error("[Tokens] Could not resolve slots, using time order:", e?.message);
      slotStarts.set(key, []);
    }
  }

  const newTokens = assignDailyTokens(appts, slotStarts);
  let withDoctor = new Set<string>();
  try {
    const visits = await query<any>(
      "SELECT appointmentId FROM QueueVisit WHERE tenantId = ? AND status = 'in_progress'",
      [tenantId],
    );
    withDoctor = new Set(visits.map((visit: any) => String(visit.appointmentId)));
  } catch {
    withDoctor = new Set();
  }
  const stampOf = (row: any) => {
    const dt = toDate(row.dateTime);
    const day = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    const fromLabel = parseSlotLabel(row.timeSlot);
    const minutes = fromLabel ?? dt.getHours() * 60 + dt.getMinutes();
    return `${day} ${formatClock(minutes)}`;
  };
  for (const row of before) {
    const id = String(row.id);
    if (withDoctor.has(id)) continue;
    const next = newTokens.get(id);
    const previous = row.tokenNo == null ? null : Number(row.tokenNo);
    if (next !== undefined && next !== previous) {
      await execute("UPDATE Appointment SET tokenNo = ? WHERE id = ? AND tenantId = ?", [
        next,
        id,
        tenantId,
      ]);
      const status = String(row.status || "");
      const live = status !== "Cancelled" && status !== "Completed" && status !== "No Show";
      if (live && previous != null && id !== opts.skipNotifyId) {
        try {
          await execute(
            `UPDATE Appointment
                SET tokenSlot = ?, tokenChangedFrom = ?, tokenChangedAt = NOW(3)
              WHERE id = ? AND tenantId = ?`,
            [stampOf(row), previous, id, tenantId],
          );
        } catch {
          /* queue columns are added on startup; a booking must still keep its number */
        }
      }
    }
  }

  // Flag only rows whose token actually moved, that had a token to begin with
  // (so a brand-new row is never "corrected"), and that are still live.

  const changedIds: string[] = [];
  for (const row of before) {
    const id = String(row.id);
    if (id === opts.skipNotifyId) continue;
    if (row.tokenNo === null || row.tokenNo === undefined) continue;
    const status = String(row.status || "");
    if (status === "Cancelled" || status === "Completed" || status === "No Show") continue;
    if (withDoctor.has(id)) continue;
    const next = newTokens.get(id);
    if (next !== undefined && next !== Number(row.tokenNo)) changedIds.push(id);
  }

  if (changedIds.length === 0) return;

  const placeholders = changedIds.map(() => "?").join(", ");
  await execute(
    `UPDATE Appointment SET tokenNotifyPending = 1 WHERE id IN (${placeholders})`,
    changedIds,
  );
}
