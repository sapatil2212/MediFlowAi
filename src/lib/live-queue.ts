/**
 * live-queue.ts
 *
 * Pure clinic queue. No I/O. The staff board, waiting-room screen and patient
 * page all read this same result, so the number on the booking, the board and
 * the patient's phone cannot drift apart.
 *
 * A queue number is the 1-based position of the slot in that doctor's day, not
 * the order the bookings were created. Slot 14 is queue no. 14 even when only
 * three patients booked.
 */

export type AppointmentQueueStatus = "scheduled" | "completed" | "cancelled" | "no_show";
export type ConsultationQueueStatus = "in_progress" | "completed" | "cancelled";
export type DerivedQueueState = "cancelled" | "done" | "serving" | "no_show" | "waiting";
export type CellState = DerivedQueueState | "vacant";
export type BoardWhen = "today" | "past" | "future";
export type QueueAction = "call_in" | "done" | "no_show" | "requeue";
export type TokenStripKind = DerivedQueueState | "past" | "vacant";

export interface QueueNow {
  /** Clinic-local calendar date, YYYY-MM-DD. */
  date: string;
  /** Minutes since clinic-local midnight. */
  minutes: number;
}

export interface BoardAppointment {
  id: string;
  /** HH:mm in the clinic timezone. */
  time: string;
  status: AppointmentQueueStatus;
  consultationStatus: ConsultationQueueStatus | null;
  name: string;
  phone: string | null;
  /** ISO-8601 or any Date.parse-able instant. Earlier wins ties. */
  createdAt: string;
  /** Number already told to the patient, if one was stored. */
  token: number | null;
  /** `YYYY-MM-DD HH:mm` the stored number was computed for. */
  tokenSlot: string | null;
  /** When the consultation was opened. */
  calledAt: string | null;
}

export interface BoardSlot {
  /** HH:mm */
  time: string;
  minutes: number;
  /** Slot length. Omitted lengths are inferred from the next slot, else 15. */
  duration?: number;
}

export interface QueueCell {
  token: number;
  time: string;
  minutes: number;
  endMinutes: number;
  duration: number;
  past: boolean;
  extra: boolean;
  state: CellState;
  appointment: BoardAppointment | null;
  /** Cancelled rows sharing this slot. Staff only; public boards zero it. */
  cancelled: number;
  calledAt: string | null;
}

export interface QueueCounts {
  /** Grid slots only, not off-grid extras. */
  slots: number;
  /** Cells with an active appointment, including extras. */
  booked: number;
  waiting: number;
  serving: number;
  done: number;
  noShow: number;
  /** Every cancelled appointment that day, not just the visible cell. */
  cancelled: number;
  /** Grid cells with nobody active that are not past. */
  vacant: number;
}

export interface QueueBoard {
  date: string;
  when: BoardWhen;
  closedReason: string | null;
  cells: QueueCell[];
  /** Earliest call first. The first entry is "Now serving". */
  serving: QueueCell[];
  /** Waiting cells in call order (time, then token). */
  upNext: QueueCell[];
  /** People already called in behind the current visit, then people waiting. */
  line: QueueCell[];
  /** Today only. Never negative. Null when nobody is in and nobody is waiting. */
  delayMinutes: number | null;
  counts: QueueCounts;
  /** (done + noShow) / booked, or 0 when nobody is booked. */
  progress: number;
}

export interface MoveTarget {
  time: string;
  token: number;
  kind: "empty" | "swap";
  appointmentId?: string;
  name?: string;
}

export interface TokenChange {
  appointmentId: string;
  from: number | null;
  to: number;
  /** False when the number is being recorded for the first time. */
  notify: boolean;
}

export interface RecordedToken {
  appointmentId: string;
  token: number | null;
}

const RANK: Record<DerivedQueueState, number> = {
  serving: 0,
  waiting: 1,
  done: 2,
  no_show: 3,
  cancelled: 4,
};

/** First matching rule wins. A cancelled consultation falls through. */
export function deriveQueueState(appt: {
  status: AppointmentQueueStatus;
  consultationStatus: ConsultationQueueStatus | null;
}): DerivedQueueState {
  if (appt.status === "cancelled") return "cancelled";
  if (appt.consultationStatus === "completed" || appt.status === "completed") return "done";
  if (appt.consultationStatus === "in_progress") return "serving";
  if (appt.status === "no_show") return "no_show";
  return "waiting";
}

export function actionsFor(state: CellState): QueueAction[] {
  switch (state) {
    case "waiting":
      return ["call_in", "done", "no_show"];
    case "serving":
      return ["done"];
    case "no_show":
      return ["call_in", "requeue"];
    case "cancelled":
      return ["requeue"];
    default:
      return [];
  }
}

/** Stable URL piece for a clinic waiting room. "City Care Clinic" → "city-care-clinic". */
export function clinicWaitingSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug || "clinic";
}

export function waitingRoomPath(slug: string): string {
  return `/${slug}/waiting-room`;
}

/** Clinic-local calendar date and minutes since local midnight. */
export function clinicNow(timeZone: string, instant = new Date()): QueueNow {
  let zone = timeZone || "Asia/Kolkata";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone }).format(0);
  } catch {
    zone = "Asia/Kolkata";
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  let hour = get("hour");
  if (hour === "24") hour = "00";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(hour) * 60 + Number(get("minute") || 0),
  };
}

export function addCalendarDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  const y = next.getUTCFullYear();
  const m = String(next.getUTCMonth() + 1).padStart(2, "0");
  const d = String(next.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatHHMM(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function parseHHMM(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
}

export function dayPart(minutes: number): "morning" | "afternoon" | "evening" {
  if (minutes < 12 * 60) return "morning";
  if (minutes < 17 * 60) return "afternoon";
  return "evening";
}

/** 1-based index of `time` (HH:mm) in the day's grid, or null when it is off the grid. */
export function slotNumber(slotTimes: readonly string[], time: string): number | null {
  const index = slotTimes.indexOf(time);
  return index === -1 ? null : index + 1;
}

/**
 * Number stored at booking. Keeps a number already issued for this exact slot.
 * Otherwise the grid index, otherwise booking order among non-cancelled rows
 * created at or before this one. Never 0.
 */
export function chooseToken(input: {
  token: number | null;
  tokenSlot: string | null;
  date: string;
  time: string;
  slotTimes: readonly string[];
  /** Non-cancelled rows for this doctor and date created at or before this booking, including itself. */
  fallbackCount: number;
}): number {
  const stamp = `${input.date} ${input.time}`;
  if (
    input.token != null &&
    Number.isFinite(input.token) &&
    input.token > 0 &&
    input.tokenSlot === stamp
  ) {
    return input.token;
  }
  const onGrid = slotNumber(input.slotTimes, input.time);
  if (onGrid != null) return onGrid;
  const count = Math.floor(Number(input.fallbackCount));
  return Number.isFinite(count) && count > 0 ? count : 1;
}

function instantMs(value: string | null | undefined): number {
  if (!value) return Number.POSITIVE_INFINITY;
  const parsed = Date.parse(value.includes("T") ? value : value.replace(" ", "T"));
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed;
}

function compareCreated(a: BoardAppointment, b: BoardAppointment): number {
  return instantMs(a.createdAt) - instantMs(b.createdAt) || a.id.localeCompare(b.id);
}

function slotDurationAt(slots: readonly BoardSlot[], index: number): number {
  const slot = slots[index];
  if (slot.duration != null && slot.duration > 0) return slot.duration;
  const next = slots[index + 1];
  if (next && next.minutes > slot.minutes) return next.minutes - slot.minutes;
  const first = slots[0];
  if (first?.duration != null && first.duration > 0) return first.duration;
  if (slots.length >= 2 && slots[1].minutes > slots[0].minutes) {
    return slots[1].minutes - slots[0].minutes;
  }
  return 15;
}

function boardWhen(date: string, now: QueueNow): BoardWhen {
  if (date === now.date) return "today";
  return date < now.date ? "past" : "future";
}

function pickActive(rows: BoardAppointment[]): BoardAppointment | null {
  if (rows.length === 0) return null;
  return [...rows].sort((a, b) => {
    const byRank = RANK[deriveQueueState(a)] - RANK[deriveQueueState(b)];
    if (byRank !== 0) return byRank;
    return compareCreated(a, b);
  })[0];
}

export function buildQueueBoard(input: {
  date: string;
  now: QueueNow;
  slots: readonly BoardSlot[];
  closedReason?: string | null;
  appointments: readonly BoardAppointment[];
}): QueueBoard {
  const when = boardWhen(input.date, input.now);
  const slots = [...input.slots].sort(
    (a, b) => a.minutes - b.minutes || a.time.localeCompare(b.time),
  );
  const used = new Set<number>();
  const cells: QueueCell[] = [];

  slots.forEach((slot, index) => {
    const token = index + 1;
    used.add(token);
    const duration = slotDurationAt(slots, index);
    const matching = input.appointments.filter((appt) => appt.time === slot.time);
    const cancelled = matching.filter((appt) => appt.status === "cancelled").length;
    const active = pickActive(matching.filter((appt) => appt.status !== "cancelled"));
    const past =
      when === "past" || (when === "today" && slot.minutes + duration <= input.now.minutes);
    cells.push({
      token,
      time: slot.time,
      minutes: slot.minutes,
      endMinutes: slot.minutes + duration,
      duration,
      past,
      extra: false,
      state: active ? deriveQueueState(active) : "vacant",
      appointment: active,
      cancelled,
      calledAt: active?.calledAt ?? null,
    });
  });

  const gridTimes = new Set(slots.map((slot) => slot.time));
  const defaultDuration = slots.length > 0 ? slotDurationAt(slots, 0) : 15;
  const extras = input.appointments
    .filter((appt) => appt.status !== "cancelled" && !gridTimes.has(appt.time))
    .sort((a, b) => a.time.localeCompare(b.time) || compareCreated(a, b));

  for (const appt of extras) {
    const stored =
      appt.token != null && appt.token > 0 && !used.has(appt.token) ? appt.token : null;
    let token = stored ?? slots.length + 1;
    while (used.has(token)) token += 1;
    used.add(token);
    const minutes = parseHHMM(appt.time) ?? 0;
    const past =
      when === "past" || (when === "today" && minutes + defaultDuration <= input.now.minutes);
    cells.push({
      token,
      time: appt.time,
      minutes,
      endMinutes: minutes + defaultDuration,
      duration: defaultDuration,
      past,
      extra: true,
      state: deriveQueueState(appt),
      appointment: appt,
      cancelled: 0,
      calledAt: appt.calledAt,
    });
  }

  cells.sort((a, b) => a.minutes - b.minutes || a.token - b.token);

  const serving = cells
    .filter((cell) => cell.state === "serving")
    .sort((a, b) => instantMs(a.calledAt) - instantMs(b.calledAt) || a.token - b.token);
  const upNext = cells
    .filter((cell) => cell.state === "waiting")
    .sort((a, b) => a.minutes - b.minutes || a.token - b.token);
  const line = [...serving.slice(1), ...upNext];

  let delayMinutes: number | null = null;
  if (when === "today") {
    if (line[0]) delayMinutes = Math.max(0, input.now.minutes - line[0].minutes);
    else if (serving[0]) delayMinutes = Math.max(0, input.now.minutes - serving[0].endMinutes);
  }

  const cancelled = input.appointments.filter((appt) => appt.status === "cancelled").length;
  const booked = cells.filter((cell) => cell.appointment != null).length;
  const done = cells.filter((cell) => cell.state === "done").length;
  const noShow = cells.filter((cell) => cell.state === "no_show").length;
  const counts: QueueCounts = {
    slots: slots.length,
    booked,
    waiting: upNext.length,
    serving: serving.length,
    done,
    noShow,
    cancelled,
    vacant: cells.filter((cell) => !cell.extra && cell.state === "vacant" && !cell.past).length,
  };

  return {
    date: input.date,
    when,
    closedReason: slots.length === 0 ? input.closedReason || null : null,
    cells,
    serving,
    upNext,
    line,
    delayMinutes,
    counts,
    progress: booked === 0 ? 0 : (done + noShow) / booked,
  };
}

/** Waiting today: the later of "now" and the slot start plus the board delay. */
export function expectedMinutes(
  nowMinutes: number,
  slotStart: number,
  delayMinutes: number | null,
): number {
  return Math.max(nowMinutes, slotStart + (delayMinutes ?? 0));
}

/**
 * "Rahul Sharma" → "Rahul S.". First word, letters only, max 14, plus the
 * last word's initial. Empty when nothing displayable remains. No phone, age
 * or reason is accepted here; callers must not pass them.
 */
export function maskPatientName(name: string | null | undefined): string {
  const parts = String(name ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "";
  const first = (parts[0].match(/[A-Za-z]+/g) || []).join("").slice(0, 14);
  const last = parts.length > 1 ? parts[parts.length - 1] : "";
  const initial = (last.match(/[A-Za-z]/) || [])[0];
  if (!first) return "";
  if (!initial) return first;
  return `${first} ${initial.toUpperCase()}.`;
}

function maskAppointment(appt: BoardAppointment, maskNames: boolean): BoardAppointment {
  return {
    ...appt,
    id: "",
    name: maskNames ? maskPatientName(appt.name) : appt.name.trim(),
    phone: null,
  };
}

function maskCell(cell: QueueCell, maskNames: boolean): QueueCell {
  return {
    ...cell,
    cancelled: 0,
    appointment: cell.appointment ? maskAppointment(cell.appointment, maskNames) : null,
  };
}

/** Public board. Ids and phones are always removed. Names are masked unless `maskNames` is false. */
export function toPublicBoard(board: QueueBoard, options?: { maskNames?: boolean }): QueueBoard {
  const maskNames = options?.maskNames !== false;
  const cells = board.cells.map((cell) => maskCell(cell, maskNames));
  const find = (cell: QueueCell) =>
    cells.find(
      (candidate) =>
        candidate.token === cell.token &&
        candidate.time === cell.time &&
        candidate.extra === cell.extra,
    ) ?? maskCell(cell, maskNames);
  return {
    ...board,
    cells,
    serving: board.serving.map(find),
    upNext: board.upNext.map(find),
    line: board.line.map(find),
    counts: { ...board.counts, cancelled: 0 },
  };
}

export function moveTargets(board: QueueBoard, appointmentId: string): MoveTarget[] {
  const source = board.cells.find((cell) => cell.appointment?.id === appointmentId);
  if (!source || source.state !== "waiting") return [];
  const targets: MoveTarget[] = [];
  for (const cell of board.cells) {
    if (cell.extra) continue;
    if (cell.time === source.time && cell.token === source.token) continue;
    if (!cell.appointment) {
      targets.push({ time: cell.time, token: cell.token, kind: "empty" });
      continue;
    }
    if (source.extra) continue;
    if (cell.state !== "waiting") continue;
    targets.push({
      time: cell.time,
      token: cell.token,
      kind: "swap",
      appointmentId: cell.appointment.id,
      name: cell.appointment.name,
    });
  }
  return targets;
}

/**
 * Waiting patients whose slot is not past. A missing stored number is recorded
 * and not announced. A different stored number is a change. Everyone else,
 * including people not in `recorded`, is left alone.
 */
export function planTokenChanges(
  cells: readonly QueueCell[],
  recorded: readonly RecordedToken[],
  opts?: { notify?: boolean },
): TokenChange[] {
  const notify = opts?.notify !== false;
  const asked = new Map(recorded.map((row) => [row.appointmentId, row.token]));
  const changes: TokenChange[] = [];
  for (const cell of cells) {
    const appt = cell.appointment;
    if (!appt || cell.state !== "waiting" || cell.past) continue;
    if (!asked.has(appt.id)) continue;
    const stored = asked.get(appt.id);
    const missing = stored == null || !Number.isFinite(Number(stored)) || Number(stored) <= 0;
    if (missing) {
      changes.push({ appointmentId: appt.id, from: null, to: cell.token, notify: false });
      continue;
    }
    if (Number(stored) !== cell.token) {
      changes.push({
        appointmentId: appt.id,
        from: Number(stored),
        to: cell.token,
        notify,
      });
    }
  }
  return changes;
}

export interface CallNextPlan {
  ok: boolean;
  status?: number;
  message?: string;
  completed: number[];
  called: { token: number; time: string; appointmentId: string } | null;
  /** True when the person returned was already with the doctor (do not message again). */
  alreadyCalled: boolean;
}

/** Today-only call-next decision. The caller still performs the status writes. */
export function planCallNext(board: QueueBoard, completeCurrent: boolean): CallNextPlan {
  const serving = board.serving;
  if (serving.length > 0 && !completeCurrent) {
    return {
      ok: false,
      status: 409,
      message: `Token ${serving[0].token} is still with the doctor. Mark it done first, or use Done & call next.`,
      completed: [],
      called: null,
      alreadyCalled: false,
    };
  }
  const completed: number[] = [];
  if (completeCurrent && serving[0]) {
    completed.push(serving[0].token);
    if (serving[1]?.appointment) {
      return {
        ok: true,
        completed,
        called: {
          token: serving[1].token,
          time: serving[1].time,
          appointmentId: serving[1].appointment.id,
        },
        alreadyCalled: true,
      };
    }
  }
  const next = board.upNext[0];
  if (!next?.appointment) {
    if (completed.length > 0) {
      return { ok: true, completed, called: null, alreadyCalled: false };
    }
    return {
      ok: false,
      status: 409,
      message: "Nobody is waiting",
      completed: [],
      called: null,
      alreadyCalled: false,
    };
  }
  return {
    ok: true,
    completed,
    called: {
      token: next.token,
      time: next.time,
      appointmentId: next.appointment.id,
    },
    alreadyCalled: false,
  };
}

export interface PatientYou {
  token: number | null;
  time: string;
  end: string | null;
  state: DerivedQueueState;
}

export interface PatientToken {
  token: number;
  time: string;
  kind: TokenStripKind;
  you: boolean;
}

export interface PatientQueueView {
  you: PatientYou;
  nowServing: number | null;
  /** Index in `line` (0 when they are next). Null when they are not in line. */
  ahead: number | null;
  /** 1-based place in line. Null when they are not waiting in line. */
  position: number | null;
  /** HH:mm. Waiting today only. */
  expectedAt: string | null;
  tokens: PatientToken[];
  maskedName: string;
  doctorName: string;
  specialization: string | null;
  clinicName: string;
  date: string;
  when: BoardWhen;
  counts: { waiting: number; done: number; booked: number };
  delayMinutes: number | null;
  room: string | null;
  serverTime: string;
  onBoard: boolean;
}

function stripKind(cell: QueueCell): TokenStripKind {
  if (cell.appointment && cell.state !== "vacant") return cell.state;
  if (cell.past) return "past";
  return "vacant";
}

export function buildPatientView(input: {
  board: QueueBoard;
  now: QueueNow;
  appointment: {
    id: string;
    name: string;
    time: string;
    token: number | null;
    status: AppointmentQueueStatus;
    consultationStatus: ConsultationQueueStatus | null;
  };
  doctorName: string;
  specialization?: string | null;
  clinicName: string;
  room?: string | null;
  serverTime: string;
}): PatientQueueView {
  const cell = input.board.cells.find(
    (candidate) => candidate.appointment?.id === input.appointment.id,
  );
  const state = cell ? (cell.state as DerivedQueueState) : deriveQueueState(input.appointment);
  const lineIndex = cell
    ? input.board.line.findIndex((candidate) => candidate.appointment?.id === input.appointment.id)
    : -1;
  const waitingToday = input.board.when === "today" && state === "waiting" && !!cell;
  const expectedAt = waitingToday
    ? formatHHMM(expectedMinutes(input.now.minutes, cell.minutes, input.board.delayMinutes))
    : null;
  return {
    you: {
      token: cell ? cell.token : input.appointment.token,
      time: cell ? cell.time : input.appointment.time,
      end: cell ? formatHHMM(cell.endMinutes) : null,
      state,
    },
    nowServing: input.board.serving[0]?.token ?? null,
    ahead: lineIndex >= 0 ? lineIndex : null,
    position: lineIndex >= 0 ? lineIndex + 1 : null,
    expectedAt,
    tokens: input.board.cells.map((candidate) => ({
      token: candidate.token,
      time: candidate.time,
      kind: stripKind(candidate),
      you: candidate.appointment?.id === input.appointment.id,
    })),
    maskedName: maskPatientName(input.appointment.name),
    doctorName: input.doctorName,
    specialization: input.specialization ?? null,
    clinicName: input.clinicName,
    date: input.board.date,
    when: input.board.when,
    counts: {
      waiting: input.board.line.length,
      done: input.board.counts.done,
      booked: input.board.counts.booked,
    },
    delayMinutes: input.board.delayMinutes,
    room: input.room ?? null,
    serverTime: input.serverTime,
    onBoard: !!cell,
  };
}

const PRIVATE_V4 = /^(127\.|10\.|0\.0\.0\.0|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/;

/** True when a message may include this origin. Localhost, loopback and private IPs may not. */
export function isPublicOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host === "::1") return false;
  if (host === "0.0.0.0" || PRIVATE_V4.test(host)) return false;
  if (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) return false;
  return true;
}

export function isPublicHttpsOrigin(origin: string | null | undefined): boolean {
  if (!origin || !isPublicOrigin(origin)) return false;
  return new URL(origin).protocol === "https:";
}

/**
 * A queue-link message is due only when the booking is still scheduled, the
 * visit has not started, a public link exists, it has not been sent, the
 * booking is under 48 hours old and not from before this feature shipped, and
 * confirmation was recorded or the booking is more than 3 minutes old.
 */
export function queueLinkDue(input: {
  status: AppointmentQueueStatus;
  consultationStarted: boolean;
  hasPublicLink: boolean;
  alreadySent: boolean;
  bookedAtMs: number;
  nowMs: number;
  confirmationRecorded: boolean;
  /** Bookings created before this instant are not back-filled. */
  notBeforeMs: number;
}): boolean {
  if (input.status !== "scheduled") return false;
  if (input.consultationStarted) return false;
  if (!input.hasPublicLink) return false;
  if (input.alreadySent) return false;
  if (input.bookedAtMs < input.notBeforeMs) return false;
  if (input.nowMs - input.bookedAtMs >= 48 * 60 * 60 * 1000) return false;
  if (input.nowMs - input.bookedAtMs < 0) return false;
  if (!input.confirmationRecorded && input.nowMs - input.bookedAtMs < 3 * 60 * 1000) return false;
  return true;
}

/** Meta template bodies must not contain a URL or the word "token". */
export function queueTemplateAcceptable(origin: string, body: string): boolean {
  if (!isPublicHttpsOrigin(origin)) return false;
  if (/https?:\/\//i.test(body)) return false;
  if (/\btoken\b/i.test(body)) return false;
  return true;
}

export function queueNumberChangedText(input: {
  name: string;
  clinic: string;
  doctor: string;
  date: string;
  time: string;
  from: number;
  to: number;
  reference: string;
  link: string | null;
}): string {
  const link = input.link ? `\n\nView your live queue: ${input.link}` : "";
  return `Hello ${input.name},\n\nYour clinic queue no. at ${input.clinic} with ${input.doctor} on ${input.date} at ${input.time} is now ${input.to} (was ${input.from}). Booking reference ${input.reference}.${link}`;
}

export function queueMoveText(input: {
  name: string;
  clinic: string;
  doctor: string;
  toToken: number;
  toTime: string;
  fromToken: number;
  fromTime: string;
  earlier: boolean;
  link: string | null;
}): string {
  const tone = input.earlier ? "Good news: you can come in earlier." : "Sorry for the change.";
  const link = input.link ? `\n\nView your live queue: ${input.link}` : "";
  return `Hello ${input.name},\n\n${tone} Your clinic queue no. at ${input.clinic} with ${input.doctor} is now ${input.toToken} at ${input.toTime} (was ${input.fromToken} at ${input.fromTime}).${link}`;
}

/** Suggested utility-template body. The live link belongs on the button, not here. */
export const QUEUE_LINK_TEMPLATE_BODY =
  "Hello {{1}},\n\nYour appointment at {{2}} with {{3}} is on {{4}} at {{5}}. Your clinic queue no. is {{6}}.\n\nTap the button to see your place in the live queue.";
