/**
 * token-order.ts
 *
 * Pure rule for daily token numbers (no database access).
 *
 * A token is the position of the booked slot in the doctor's day, not the
 * order in which people booked. With slots 6 PM, 7 PM and 8 PM, the 6 PM
 * patient is #1, 7 PM is #2 and 8 PM is #3, even if 8 PM was booked first.
 * Because the number comes from the schedule, booking an earlier slot later
 * never shifts anyone else's token.
 *
 * Numbering is per doctor and branch: two doctors (or one doctor at two
 * branches) each run their own queue. Appointments at a time outside the
 * schedule (manual times, follow-ups, a schedule that changed later) get the
 * numbers after the last scheduled slot, in time order. Appointments with no
 * doctor (gym, education) are numbered in time order per branch.
 */

export interface TokenAppointment {
  id: string;
  doctorId: string | null;
  locationId: string | null;
  /** Start of the appointment in minutes from local midnight. */
  startMin: number;
  /** Booking time, used only to order two bookings at the same time. */
  createdAtMs: number;
  /** Cancelled / no-show: never pushes a live off-schedule patient back. */
  released?: boolean;
}

/** Key of the queue an appointment belongs to. */
export function queueKey(a: Pick<TokenAppointment, "doctorId" | "locationId">): string {
  return `${a.doctorId ?? ""}|${a.locationId ?? ""}`;
}

/**
 * Token for every appointment of one day.
 *
 * `slotStartsByQueue` maps a queue key to the start minutes of that doctor's
 * bookable slots for the day (as the booking page offers them). A queue with
 * no entry, or with no doctor, is numbered by time.
 */
export function assignDailyTokens(
  appointments: readonly TokenAppointment[],
  slotStartsByQueue: ReadonlyMap<string, readonly number[]>,
): Map<string, number> {
  const tokens = new Map<string, number>();
  const queues = new Map<string, TokenAppointment[]>();
  for (const a of appointments) {
    const key = queueKey(a);
    queues.set(key, [...(queues.get(key) ?? []), a]);
  }

  const byTime = (x: TokenAppointment, y: TokenAppointment) =>
    Number(!!x.released) - Number(!!y.released) ||
    x.startMin - y.startMin ||
    x.createdAtMs - y.createdAtMs ||
    x.id.localeCompare(y.id);

  for (const [key, list] of queues) {
    const starts = list[0].doctorId ? (slotStartsByQueue.get(key) ?? []) : [];
    const position = new Map<number, number>();
    [...new Set(starts)].sort((a, b) => a - b).forEach((min, i) => position.set(min, i + 1));

    const offSchedule: TokenAppointment[] = [];
    for (const a of list) {
      const pos = position.get(a.startMin);
      if (pos !== undefined) tokens.set(a.id, pos);
      else offSchedule.push(a);
    }
    offSchedule.sort(byTime).forEach((a, i) => tokens.set(a.id, position.size + i + 1));
  }
  return tokens;
}
