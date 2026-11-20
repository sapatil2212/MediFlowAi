/**
 * doctor-branch-rules.ts
 *
 * Pure rules for per-branch doctor availability (no database access, so they
 * are safe in the browser too). A doctor can only be in one place at a time: a
 * session (Morning / Afternoon / Evening) switched on at one branch on a weekday
 * is unavailable at every other branch that day. Main branch hours live in
 * `DoctorSchedule`, each sub-location's in `DoctorLocationSchedule`.
 */
import {
  SESSION_BANDS,
  SESSION_KEYS,
  deriveSessionsFromRange,
  parseSessionsColumn,
  type DaySessions,
  type SessionKey,
} from "./day-sessions";

export const MAIN_BRANCH_NAME = "Main Branch";

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

interface RowLike {
  dayOfWeek: unknown;
  sessions?: unknown;
  startTime?: unknown;
  endTime?: unknown;
}

/** Sessions of a stored schedule row (pre-sessions rows are split on the fly). */
export function sessionsOfRow(row: Omit<RowLike, "dayOfWeek">): DaySessions {
  return parseSessionsColumn(row.sessions) ?? deriveSessionsFromRange(row.startTime, row.endTime);
}

/** One branch's claimed sessions: weekday → session keys switched on. */
export interface BranchUsage {
  /** null = the main branch. */
  locationId: string | null;
  name: string;
  byDay: Record<number, SessionKey[]>;
}

export function usageFromRows(
  locationId: string | null,
  name: string,
  rows: readonly RowLike[],
): BranchUsage {
  const byDay: Record<number, SessionKey[]> = {};
  for (const row of rows) {
    const day = Number(row.dayOfWeek);
    if (!Number.isInteger(day) || day < 0 || day > 6) continue;
    const sessions = sessionsOfRow(row);
    const on = SESSION_KEYS.filter((k) => sessions[k].enabled);
    if (on.length > 0) byDay[day] = on;
  }
  return { locationId, name, byDay };
}

/**
 * Sessions already taken at OTHER branches: weekday → session → branch name.
 * `exceptLocationId` is the branch being edited (null = main).
 */
export function lockedSessions(
  usage: readonly BranchUsage[],
  exceptLocationId: string | null,
): Record<number, Partial<Record<SessionKey, string>>> {
  const out: Record<number, Partial<Record<SessionKey, string>>> = {};
  for (const branch of usage) {
    if (branch.locationId === exceptLocationId) continue;
    for (const [dayStr, keys] of Object.entries(branch.byDay)) {
      const day = Number(dayStr);
      for (const key of keys) {
        out[day] = out[day] ?? {};
        // The first branch found keeps the label; one is enough to explain it.
        if (!out[day][key]) out[day][key] = branch.name;
      }
    }
  }
  return out;
}

/**
 * First clash between the sessions about to be saved at `targetLocationId`
 * and sessions already used at other branches, as a readable message. Null when
 * there is none.
 */
export function findBranchConflict(
  usage: readonly BranchUsage[],
  targetLocationId: string | null,
  rows: readonly RowLike[],
): string | null {
  const locked = lockedSessions(usage, targetLocationId);
  for (const row of rows) {
    const day = Number(row.dayOfWeek);
    const taken = locked[day];
    if (!taken) continue;
    const sessions = sessionsOfRow(row);
    for (const key of SESSION_KEYS) {
      if (sessions[key].enabled && taken[key]) {
        return `${WEEKDAY[day]} ${SESSION_BANDS[key].label}: the doctor is already scheduled at ${taken[key]} for this session. Turn it off here or free it there first.`;
      }
    }
  }
  return null;
}
