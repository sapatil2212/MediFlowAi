import { describe, expect, it } from "vitest";
import {
  actionsFor,
  buildPatientView,
  buildQueueBoard,
  chooseToken,
  clinicWaitingSlug,
  maskPatientName,
  moveTargets,
  planCallNext,
  planTokenChanges,
  QUEUE_LINK_TEMPLATE_BODY,
  queueLinkDue,
  queueNumberChangedText,
  queueTemplateAcceptable,
  toPublicBoard,
  waitingRoomPath,
  type BoardAppointment,
  type BoardSlot,
  type QueueBoard,
} from "./live-queue";
import {
  queueRoomName,
  signPatientQueue,
  signQueueDisplay,
  verifyQueueSig,
} from "./live-queue-links";

const SECRET = "test-secret";

function slot(hour: number, minute: number, duration = 30): BoardSlot {
  const minutes = hour * 60 + minute;
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");
  return { time: `${hh}:${mm}`, minutes, duration };
}

function appt(
  partial: Partial<BoardAppointment> & Pick<BoardAppointment, "id" | "time">,
): BoardAppointment {
  return {
    status: "scheduled",
    consultationStatus: null,
    name: "Rahul Sharma",
    phone: "919800000000",
    createdAt: "2026-08-14T04:00:00.000Z",
    token: null,
    tokenSlot: null,
    calledAt: null,
    ...partial,
  };
}

function board(opts: {
  date?: string;
  now?: { date: string; minutes: number };
  slots?: BoardSlot[];
  closedReason?: string | null;
  appointments?: BoardAppointment[];
}): QueueBoard {
  return buildQueueBoard({
    date: opts.date ?? "2026-08-14",
    now: opts.now ?? { date: "2026-08-14", minutes: 10 * 60 },
    slots: opts.slots ?? [slot(9, 0), slot(9, 30), slot(10, 0), slot(10, 30)],
    closedReason: opts.closedReason,
    appointments: opts.appointments ?? [],
  });
}

describe("schedule tokens", () => {
  it("numbers every slot from 1, booked or vacant", () => {
    const grid: BoardSlot[] = Array.from({ length: 14 }, (_, i) => {
      const minutes = 8 * 60 + i * 30;
      return slot(Math.floor(minutes / 60), minutes % 60, 30);
    });
    const result = board({
      now: { date: "2026-08-14", minutes: 7 * 60 },
      slots: grid,
      appointments: [appt({ id: "a", time: grid[13].time, createdAt: "2026-08-14T01:00:00.000Z" })],
    });
    expect(result.cells.filter((cell) => !cell.extra).map((cell) => cell.token)).toEqual(
      grid.map((_, i) => i + 1),
    );
    expect(result.cells.find((cell) => cell.time === grid[13].time)?.token).toBe(14);
    expect(result.counts.slots).toBe(14);
    expect(result.counts.booked).toBe(1);
    expect(result.counts.vacant).toBe(13);
  });

  it("assigns queue no. 14 from the grid even when booked first", () => {
    const grid = Array.from({ length: 14 }, (_, i) => {
      const minutes = 8 * 60 + i * 15;
      return slot(Math.floor(minutes / 60), minutes % 60, 15);
    });
    expect(
      chooseToken({
        token: null,
        tokenSlot: null,
        date: "2026-08-14",
        time: grid[13].time,
        slotTimes: grid.map((s) => s.time),
        fallbackCount: 1,
      }),
    ).toBe(14);
  });

  it("keeps a number already issued for the same slot and never returns 0", () => {
    expect(
      chooseToken({
        token: 14,
        tokenSlot: "2026-08-14 11:15",
        date: "2026-08-14",
        time: "11:15",
        slotTimes: ["11:15"],
        fallbackCount: 1,
      }),
    ).toBe(14);
    expect(
      chooseToken({
        token: null,
        tokenSlot: null,
        date: "2026-08-14",
        time: "07:00",
        slotTimes: ["09:00"],
        fallbackCount: 0,
      }),
    ).toBe(1);
  });
});

describe("past, serving and delay", () => {
  it("treats a slot that has ended as past and not vacant", () => {
    const result = board({
      now: { date: "2026-08-14", minutes: 9 * 60 + 30 },
      slots: [slot(9, 0, 30), slot(9, 30, 30)],
    });
    expect(result.cells[0].past).toBe(true);
    expect(result.cells[1].past).toBe(false);
    expect(result.counts.vacant).toBe(1);
  });

  it("marks an earlier date entirely past and a later date not past", () => {
    const past = board({ date: "2026-08-13", now: { date: "2026-08-14", minutes: 8 * 60 } });
    const future = board({ date: "2026-08-15", now: { date: "2026-08-14", minutes: 23 * 60 } });
    expect(past.cells.every((cell) => cell.past)).toBe(true);
    expect(past.counts.vacant).toBe(0);
    expect(past.delayMinutes).toBeNull();
    expect(future.cells.some((cell) => cell.past)).toBe(false);
    expect(future.counts.vacant).toBe(future.counts.slots);
  });

  it("orders now serving, up next and counts", () => {
    const result = board({
      now: { date: "2026-08-14", minutes: 9 * 60 + 40 },
      appointments: [
        appt({
          id: "s",
          time: "09:00",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:30:00.000Z",
        }),
        appt({ id: "w2", time: "10:00", createdAt: "2026-08-14T02:00:00.000Z" }),
        appt({ id: "w1", time: "09:30", createdAt: "2026-08-14T01:00:00.000Z" }),
        appt({ id: "d", time: "10:30", status: "completed" }),
      ],
    });
    expect(result.serving.map((cell) => cell.token)).toEqual([1]);
    expect(result.upNext.map((cell) => cell.time)).toEqual(["09:30", "10:00"]);
    expect(result.line.map((cell) => cell.time)).toEqual(["09:30", "10:00"]);
    expect(result.counts.waiting).toBe(2);
    expect(result.counts.serving).toBe(1);
    expect(result.counts.done).toBe(1);
    expect(result.counts.booked).toBe(4);
  });

  it("keeps the earliest called visit as now serving when a later token is also open", () => {
    const result = board({
      appointments: [
        appt({
          id: "early",
          time: "09:00",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:00:00.000Z",
        }),
        appt({
          id: "later",
          time: "09:30",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:20:00.000Z",
        }),
        appt({ id: "wait", time: "10:00" }),
      ],
    });
    expect(result.serving[0].appointment?.id).toBe("early");
    expect(result.line.map((cell) => cell.appointment?.id)).toEqual(["later", "wait"]);
  });

  it("lets a live booking win over a cancelled booking in the same slot", () => {
    const result = board({
      appointments: [
        appt({
          id: "old",
          time: "09:30",
          status: "cancelled",
          createdAt: "2026-08-14T01:00:00.000Z",
        }),
        appt({ id: "live", time: "09:30", createdAt: "2026-08-14T02:00:00.000Z" }),
      ],
    });
    const cell = result.cells.find((candidate) => candidate.time === "09:30");
    expect(cell?.appointment?.id).toBe("live");
    expect(cell?.cancelled).toBe(1);
    expect(result.counts.cancelled).toBe(1);
    expect(result.counts.booked).toBe(1);
  });

  it("keeps an off-grid booking visible with its stored number", () => {
    const result = board({
      appointments: [appt({ id: "x", time: "13:15", token: 9, name: "Anita Rao" })],
    });
    const extra = result.cells.find((cell) => cell.extra);
    expect(extra?.token).toBe(9);
    expect(extra?.appointment?.id).toBe("x");
    expect(result.counts.booked).toBe(1);
  });

  it("does not reuse a grid number for an off-grid booking", () => {
    const result = board({
      slots: [slot(9, 0), slot(9, 30)],
      appointments: [appt({ id: "x", time: "13:15", token: 1 })],
    });
    expect(result.cells.find((cell) => cell.extra)?.token).toBe(3);
  });

  it("surfaces a closed day without inventing slots", () => {
    const result = board({
      slots: [],
      closedReason: "Doctor on leave",
      appointments: [appt({ id: "x", time: "09:00", token: 4 })],
    });
    expect(result.counts.slots).toBe(0);
    expect(result.closedReason).toBe("Doctor on leave");
    expect(result.cells.every((cell) => cell.extra)).toBe(true);
    expect(result.cells[0].token).toBe(4);
  });

  it("measures delay from the next patient, or the current visit end, and never goes negative", () => {
    const running = board({
      now: { date: "2026-08-14", minutes: 9 * 60 + 20 },
      appointments: [
        appt({
          id: "in",
          time: "09:00",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:30:00.000Z",
        }),
        appt({ id: "next", time: "09:30" }),
      ],
    });
    expect(running.delayMinutes).toBe(0);

    const late = board({
      now: { date: "2026-08-14", minutes: 10 * 60 },
      appointments: [
        appt({
          id: "in",
          time: "09:00",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:30:00.000Z",
        }),
        appt({ id: "next", time: "09:30" }),
      ],
    });
    expect(late.line[0].time).toBe("09:30");
    expect(late.delayMinutes).toBe(30);

    const onlyInside = board({
      now: { date: "2026-08-14", minutes: 9 * 60 + 40 },
      appointments: [
        appt({
          id: "in",
          time: "09:00",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:30:00.000Z",
        }),
      ],
    });
    expect(onlyInside.line).toHaveLength(0);
    expect(onlyInside.delayMinutes).toBe(10);

    const ahead = board({
      now: { date: "2026-08-14", minutes: 8 * 60 },
      appointments: [
        appt({
          id: "in",
          time: "09:00",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T02:00:00.000Z",
        }),
      ],
    });
    expect(ahead.delayMinutes).toBe(0);
    expect(board({ appointments: [] }).delayMinutes).toBeNull();
  });
});

describe("actions, call next, privacy and moves", () => {
  it("matches the action table and selects the next waiting token after done", () => {
    expect(actionsFor("waiting")).toEqual(["call_in", "done", "no_show"]);
    expect(actionsFor("serving")).toEqual(["done"]);
    expect(actionsFor("no_show")).toEqual(["call_in", "requeue"]);
    expect(actionsFor("cancelled")).toEqual(["requeue"]);
    expect(actionsFor("done")).toEqual([]);
    expect(actionsFor("vacant")).toEqual([]);

    const result = board({
      appointments: [
        appt({
          id: "in",
          time: "09:00",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:00:00.000Z",
        }),
        appt({ id: "n1", time: "09:30" }),
        appt({ id: "n2", time: "10:00" }),
      ],
    });
    const plan = planCallNext(result, true);
    expect(plan.ok).toBe(true);
    expect(plan.completed).toEqual([1]);
    expect(plan.called).toMatchObject({ appointmentId: "n1", time: "09:30" });
  });

  it("refuses call next while someone is in, unless that visit is finished", () => {
    const result = board({
      appointments: [
        appt({
          id: "in",
          time: "09:00",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:00:00.000Z",
        }),
        appt({ id: "n1", time: "09:30" }),
      ],
    });
    const blocked = planCallNext(result, false);
    expect(blocked.ok).toBe(false);
    expect(blocked.status).toBe(409);
    expect(blocked.message).toMatch(/Token 1/);
    expect(planCallNext(board({ appointments: [] }), false).message).toBe("Nobody is waiting");
  });

  it("does not message a patient who was already called in", () => {
    const result = board({
      appointments: [
        appt({
          id: "first",
          time: "09:00",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:00:00.000Z",
        }),
        appt({
          id: "second",
          time: "09:30",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:10:00.000Z",
        }),
      ],
    });
    const plan = planCallNext(result, true);
    expect(plan.alreadyCalled).toBe(true);
    expect(plan.called?.appointmentId).toBe("second");
    expect(plan.completed).toEqual([1]);
  });

  it("masks names, strips ids and hides cancellation counts", () => {
    const result = board({
      appointments: [
        appt({ id: "live", time: "09:00", name: "Rahul Sharma" }),
        appt({ id: "old", time: "09:00", status: "cancelled", name: "Hidden Person" }),
      ],
    });
    const pub = toPublicBoard(result);
    expect(maskPatientName("Rahul Sharma")).toBe("Rahul S.");
    expect(maskPatientName("   ")).toBe("");
    expect(pub.cells[0].appointment?.name).toBe("Rahul S.");
    expect(pub.cells[0].appointment?.id).toBe("");
    expect(pub.cells[0].appointment?.phone).toBeNull();
    expect(pub.cells[0].cancelled).toBe(0);
    expect(pub.counts.cancelled).toBe(0);
    expect(pub.upNext[0].appointment?.id).toBe("");
    expect(toPublicBoard(result, { maskNames: false }).cells[0].appointment?.name).toBe(
      "Rahul Sharma",
    );
  });

  it("offers only free slots and waiting patients, and blocks an off-grid swap", () => {
    const result = board({
      appointments: [
        appt({ id: "wait", time: "09:00" }),
        appt({
          id: "in",
          time: "09:30",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:00:00.000Z",
        }),
        appt({ id: "seen", time: "10:00", status: "completed" }),
        appt({ id: "miss", time: "10:30", status: "no_show" }),
        appt({ id: "off", time: "18:00", token: 20, name: "Off Grid" }),
      ],
    });
    const fromWaiting = moveTargets(result, "wait");
    expect(fromWaiting.map((target) => target.kind)).not.toContain("swap");
    expect(fromWaiting.every((target) => target.kind === "empty")).toBe(true);
    expect(fromWaiting.find((target) => target.time === "09:30")).toBeUndefined();
    expect(fromWaiting.find((target) => target.time === "10:00")).toBeUndefined();
    expect(fromWaiting.find((target) => target.time === "10:30")).toBeUndefined();

    const withPeer = board({
      appointments: [
        appt({ id: "a", time: "09:00", name: "Asha Patel" }),
        appt({ id: "b", time: "09:30", name: "Bela Shah" }),
      ],
    });
    const targets = moveTargets(withPeer, "a");
    expect(targets.find((target) => target.time === "09:30")).toMatchObject({
      kind: "swap",
      appointmentId: "b",
    });
    expect(moveTargets(result, "off").every((target) => target.kind === "empty")).toBe(true);
    expect(moveTargets(result, "in")).toEqual([]);
  });
});

describe("patient view", () => {
  it("shows their place and expected time without other names", () => {
    const result = board({
      now: { date: "2026-08-14", minutes: 9 * 60 + 10 },
      appointments: [
        appt({
          id: "in",
          time: "09:00",
          name: "Now Serving",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:30:00.000Z",
        }),
        appt({ id: "me", time: "10:00", name: "Rahul Sharma" }),
        appt({ id: "mid", time: "09:30", name: "Other Person" }),
      ],
    });
    const view = buildPatientView({
      board: result,
      now: { date: "2026-08-14", minutes: 9 * 60 + 10 },
      appointment: {
        id: "me",
        name: "Rahul Sharma",
        time: "10:00",
        token: 3,
        status: "scheduled",
        consultationStatus: null,
      },
      doctorName: "Dr. Mehta",
      clinicName: "City Care",
      serverTime: "2026-08-14T03:40:00.000Z",
    });
    expect(view.you.token).toBe(3);
    expect(view.ahead).toBe(1);
    expect(view.position).toBe(2);
    expect(view.expectedAt).toBe("10:00");
    expect(view.maskedName).toBe("Rahul S.");
    expect(JSON.stringify(view.tokens)).not.toContain("Other");
    expect(JSON.stringify(view.tokens)).not.toContain("Now Serving");
    expect(view.tokens.find((token) => token.you)?.token).toBe(3);
  });

  it("says it is your turn while serving and hides the expected time off today", () => {
    const today = board({
      appointments: [
        appt({
          id: "me",
          time: "09:30",
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:40:00.000Z",
        }),
      ],
    });
    const serving = buildPatientView({
      board: today,
      now: { date: "2026-08-14", minutes: 10 * 60 },
      appointment: {
        id: "me",
        name: "Rahul Sharma",
        time: "09:30",
        token: 2,
        status: "scheduled",
        consultationStatus: "in_progress",
      },
      doctorName: "Dr. Mehta",
      clinicName: "City Care",
      serverTime: "2026-08-14T04:30:00.000Z",
    });
    expect(serving.you.state).toBe("serving");
    expect(serving.expectedAt).toBeNull();
    expect(serving.position).toBeNull();

    const tomorrow = board({
      date: "2026-08-15",
      now: { date: "2026-08-14", minutes: 10 * 60 },
      appointments: [appt({ id: "me", time: "09:30" })],
    });
    const future = buildPatientView({
      board: tomorrow,
      now: { date: "2026-08-14", minutes: 10 * 60 },
      appointment: {
        id: "me",
        name: "Rahul Sharma",
        time: "09:30",
        token: 2,
        status: "scheduled",
        consultationStatus: null,
      },
      doctorName: "Dr. Mehta",
      clinicName: "City Care",
      serverTime: "2026-08-14T04:30:00.000Z",
    });
    expect(future.expectedAt).toBeNull();
    expect(future.when).toBe("future");
  });
});

describe("waiting room address", () => {
  it("builds one stable path from the clinic name", () => {
    expect(clinicWaitingSlug("City Care Clinic")).toBe("city-care-clinic");
    expect(clinicWaitingSlug("Dr. Mehta's Clinic")).toBe("dr-mehtas-clinic");
    expect(waitingRoomPath("city-care-clinic")).toBe("/city-care-clinic/waiting-room");
  });
});

describe("links, queue-link gate and token sync", () => {
  it("rejects a patient key as a TV key and fails a TV key when the version changes", () => {
    const clinic = "clinic-1";
    const appointment = "APT-99";
    const patient = signPatientQueue(SECRET, appointment);
    const current = signQueueDisplay(SECRET, clinic, 0);
    const next = signQueueDisplay(SECRET, clinic, 1);
    expect(verifyQueueSig(current, patient)).toBe(false);
    expect(verifyQueueSig(signPatientQueue(SECRET, appointment), current)).toBe(false);
    expect(verifyQueueSig(current, current)).toBe(true);
    expect(verifyQueueSig(next, current)).toBe(false);
    expect(queueRoomName(SECRET, clinic)).toMatch(/^qd:[a-f0-9]{40}$/);
  });

  it("sends the queue link once, only when a public link and confirmation rules hold", () => {
    const now = Date.parse("2026-08-14T10:00:00.000Z");
    const base = {
      status: "scheduled" as const,
      consultationStarted: false,
      hasPublicLink: true,
      alreadySent: false,
      bookedAtMs: now - 10 * 60 * 1000,
      nowMs: now,
      confirmationRecorded: true,
      notBeforeMs: Date.parse("2026-08-01T00:00:00.000Z"),
    };
    expect(queueLinkDue(base)).toBe(true);
    expect(queueLinkDue({ ...base, hasPublicLink: false })).toBe(false);
    expect(queueLinkDue({ ...base, bookedAtMs: now - 49 * 60 * 60 * 1000 })).toBe(false);
    expect(queueLinkDue({ ...base, consultationStarted: true })).toBe(false);
    expect(queueLinkDue({ ...base, alreadySent: true })).toBe(false);
    expect(
      queueLinkDue({
        ...base,
        confirmationRecorded: false,
        bookedAtMs: now - 2 * 60 * 1000,
      }),
    ).toBe(false);
    expect(
      queueLinkDue({
        ...base,
        confirmationRecorded: false,
        bookedAtMs: now - 4 * 60 * 1000,
      }),
    ).toBe(true);
    expect(queueLinkDue({ ...base, bookedAtMs: base.notBeforeMs - 1000 })).toBe(false);
  });

  it("keeps the template URL on the button and requires a public https origin", () => {
    expect(queueTemplateAcceptable("https://bookmytime.tech", QUEUE_LINK_TEMPLATE_BODY)).toBe(true);
    expect(queueTemplateAcceptable("http://bookmytime.tech", QUEUE_LINK_TEMPLATE_BODY)).toBe(false);
    expect(queueTemplateAcceptable("https://localhost", QUEUE_LINK_TEMPLATE_BODY)).toBe(false);
    expect(queueTemplateAcceptable("https://192.168.1.8", QUEUE_LINK_TEMPLATE_BODY)).toBe(false);
    expect(
      queueTemplateAcceptable(
        "https://bookmytime.tech",
        `${QUEUE_LINK_TEMPLATE_BODY}\nhttps://bookmytime.tech/queue/my/x`,
      ),
    ).toBe(false);
    expect(queueTemplateAcceptable("https://bookmytime.tech", "Your token is 4")).toBe(false);
  });

  it("plans token changes only for waiting future slots", () => {
    const result = board({
      date: "2026-08-15",
      now: { date: "2026-08-14", minutes: 10 * 60 },
      appointments: [
        appt({ id: "wait", time: "09:00", token: 4 }),
        appt({ id: "fresh", time: "09:30", token: null }),
        appt({
          id: "in",
          time: "10:00",
          token: 1,
          consultationStatus: "in_progress",
          calledAt: "2026-08-14T03:00:00.000Z",
        }),
        appt({ id: "seen", time: "10:30", token: 2, status: "completed" }),
        appt({ id: "miss", time: "11:00", token: 8, status: "no_show" }),
      ],
      slots: [slot(9, 0), slot(9, 30), slot(10, 0), slot(10, 30), slot(11, 0)],
    });
    const pastWaiting = board({
      now: { date: "2026-08-14", minutes: 12 * 60 },
      appointments: [appt({ id: "late", time: "09:00", token: 5 })],
      slots: [slot(9, 0)],
    });
    const changes = planTokenChanges(result.cells, [
      { appointmentId: "wait", token: 4 },
      { appointmentId: "fresh", token: null },
      { appointmentId: "in", token: 1 },
      { appointmentId: "seen", token: 2 },
      { appointmentId: "miss", token: 8 },
      { appointmentId: "someone-else", token: 1 },
    ]);
    expect(changes).toEqual([
      { appointmentId: "wait", from: 4, to: 1, notify: true },
      { appointmentId: "fresh", from: null, to: 2, notify: false },
    ]);
    expect(planTokenChanges(pastWaiting.cells, [{ appointmentId: "late", token: 5 }])).toEqual([]);
    const text = queueNumberChangedText({
      name: "Rahul",
      clinic: "City Care",
      doctor: "Dr. Mehta",
      date: "15 Aug 2026",
      time: "09:00 AM",
      from: 4,
      to: 1,
      reference: "APT14",
      link: "https://bookmytime.tech/queue/my/apt.sig",
    });
    expect(text).toContain("now 1");
    expect(text).toContain("was 4");
    expect(text).toContain("https://bookmytime.tech/queue/my/apt.sig");
    expect(text.toLowerCase()).not.toMatch(/\btoken\b/);
  });
});
