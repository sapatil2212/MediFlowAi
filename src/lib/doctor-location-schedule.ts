/**
 * doctor-location-schedule.ts - database loaders for per-branch doctor hours.
 * The rules themselves are in doctor-branch-rules.ts.
 */
import { query } from "./db";
import { MAIN_BRANCH_NAME, usageFromRows, type BranchUsage } from "./doctor-branch-rules";

/** Usage of every branch for one doctor, read from the database. */
export async function loadDoctorBranchUsage(
  doctorId: string,
  tenantId: string,
): Promise<BranchUsage[]> {
  const [mainRows, branchRows, locations] = await Promise.all([
    query<any>(
      "SELECT dayOfWeek, startTime, endTime, sessions FROM DoctorSchedule WHERE doctorId = ?",
      [doctorId],
    ),
    query<any>(
      "SELECT locationId, dayOfWeek, startTime, endTime, sessions FROM DoctorLocationSchedule WHERE doctorId = ?",
      [doctorId],
    ),
    query<any>("SELECT id, name FROM Location WHERE tenantId = ?", [tenantId]).catch(() => []),
  ]);
  const names = new Map<string, string>(locations.map((l: any) => [String(l.id), String(l.name)]));
  const usage: BranchUsage[] = [usageFromRows(null, MAIN_BRANCH_NAME, mainRows)];
  const byLoc = new Map<string, any[]>();
  for (const r of branchRows) {
    const id = String(r.locationId);
    if (!names.has(id)) continue; // a deleted branch no longer holds sessions
    byLoc.set(id, [...(byLoc.get(id) ?? []), r]);
  }
  for (const [id, rows] of byLoc) usage.push(usageFromRows(id, names.get(id) ?? "Branch", rows));
  return usage;
}

/** Where to read a doctor's weekly hours for slot generation. */
export interface ScheduleSource {
  table: "DoctorSchedule" | "DoctorLocationSchedule";
  /** SQL appended after `doctorId = ?` (constant text only). */
  extraSql: string;
  /** Bound values for `extraSql`, in order. */
  extraParams: string[];
  /** True when hours come from a branch schedule (no clinic-hours fallback). */
  branch: boolean;
}

/**
 * Hours for a booking at `locationId`. Branch hours apply once the doctor has
 * any per-branch schedule; until then (and for the main branch) the original
 * DoctorSchedule is used, so existing clinics behave exactly as before.
 */
export async function resolveScheduleSource(
  doctorId: string,
  locationId?: string | null,
): Promise<ScheduleSource> {
  if (locationId && (await doctorHasBranchSchedules(doctorId))) {
    return {
      table: "DoctorLocationSchedule",
      extraSql: " AND locationId = ?",
      extraParams: [locationId],
      branch: true,
    };
  }
  return { table: "DoctorSchedule", extraSql: "", extraParams: [], branch: false };
}

/** True when this doctor has any per-branch schedule saved. */
export async function doctorHasBranchSchedules(doctorId: string): Promise<boolean> {
  try {
    const rows = await query<any>(
      "SELECT 1 AS x FROM DoctorLocationSchedule WHERE doctorId = ? LIMIT 1",
      [doctorId],
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}
