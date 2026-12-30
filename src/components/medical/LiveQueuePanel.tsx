import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Loader2,
  Monitor,
  Radio,
  Search,
  Volume2,
  X,
} from "lucide-react";
import { ConfirmDialog } from "../ui/confirm-dialog";
import { FloatingMenu } from "../ui/floating-menu";
import {
  callNextQueueFn,
  getLiveQueueFn,
  moveQueueFn,
  resetQueueDisplayFn,
  setLiveQueueSoundFn,
  setQueueStatusFn,
} from "@/lib/live-queue.functions";
import {
  actionsFor,
  addCalendarDays,
  clinicNow,
  dayPart,
  expectedMinutes,
  formatHHMM,
  moveTargets,
  type QueueAction,
  type QueueBoard,
  type QueueCell,
} from "@/lib/live-queue";

type Payload = Awaited<ReturnType<typeof getLiveQueueFn>>;

const FILTERS: { id: string; label: string }[] = [
  { id: "all", label: "All" },
  { id: "waiting", label: "Waiting" },
  { id: "serving", label: "With doctor" },
  { id: "done", label: "Done" },
  { id: "no_show", label: "No-show" },
  { id: "free", label: "Free slots" },
];

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong.";
}

function elapsedLabel(calledAt: string | null, nowMs: number): string {
  if (!calledAt) return "";
  const start = Date.parse(calledAt.includes("T") ? calledAt : calledAt.replace(" ", "T"));
  if (!Number.isFinite(start)) return "";
  const total = Math.max(0, Math.floor((nowMs - start) / 1000));
  if (total < 3600) {
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${hours} h ${String(minutes).padStart(2, "0")} m`;
}

function stateLabel(state: QueueCell["state"]): string {
  switch (state) {
    case "serving":
      return "With doctor";
    case "waiting":
      return "Waiting";
    case "done":
      return "Done";
    case "no_show":
      return "No-show";
    case "cancelled":
      return "Cancelled";
    default:
      return "Free";
  }
}

function stateClass(state: QueueCell["state"]): string {
  switch (state) {
    case "serving":
      return "bg-emerald-100 text-emerald-800";
    case "waiting":
      return "bg-sky-100 text-sky-800";
    case "done":
      return "bg-zinc-200 text-zinc-700";
    case "no_show":
      return "bg-amber-100 text-amber-800";
    case "cancelled":
      return "bg-rose-100 text-rose-800";
    default:
      return "bg-zinc-100 text-zinc-500";
  }
}

export function LiveQueuePanel({
  onOpenVisit,
  canOpenVisit = false,
  openAppointmentId = null,
}: {
  onOpenVisit?: (appointment: Payload["handoff"][string]) => void;
  canOpenVisit?: boolean;
  openAppointmentId?: string | null;
}) {
  const [doctorId, setDoctorId] = useState<string | null>(null);
  const [locationId, setLocationId] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notify, setNotify] = useState(true);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [live, setLive] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [guide, setGuide] = useState(false);
  const [menu, setMenu] = useState(false);
  const [copied, setCopied] = useState("");
  const [confirm, setConfirm] = useState<null | {
    title: string;
    message: string;
    run: () => Promise<void>;
  }>(null);
  const [conflict, setConflict] = useState<null | { serving: QueueCell[]; target: QueueCell }>(
    null,
  );
  const [moving, setMoving] = useState<QueueCell | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const screenRef = useRef<HTMLButtonElement>(null);
  const seq = useRef(0);
  const doctorRef = useRef<string | null>(null);
  const locationRef = useRef<string | null>(null);
  const dateRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      setDoctorId(localStorage.getItem("live-queue:doctor"));
      setLocationId(localStorage.getItem("live-queue:location"));
      setGuide(localStorage.getItem("live-queue:guide") !== "off");
    } catch {
      /* storage unavailable */
    }
  }, []);

  useEffect(() => {
    doctorRef.current = doctorId;
    locationRef.current = locationId;
    dateRef.current = date;
  }, [doctorId, locationId, date]);

  const load = useCallback(async () => {
    const ticket = ++seq.current;
    try {
      const next = await getLiveQueueFn({
        data: {
          doctorId: doctorRef.current,
          locationId: locationRef.current,
          date: dateRef.current,
        },
      });
      if (ticket !== seq.current) return;
      setPayload(next);
      setError("");
      setDate(next.date);
      setLocationId(next.locationId);
      if (next.doctorId && next.doctorId !== doctorRef.current) setDoctorId(next.doctorId);
      try {
        localStorage.setItem("live-queue:doctor", next.doctorId);
        if (next.locationId) localStorage.setItem("live-queue:location", next.locationId);
      } catch {
        /* ignore */
      }
    } catch (err) {
      if (ticket !== seq.current) return;
      const text = messageOf(err);
      if (/not in this clinic/i.test(text)) {
        try {
          localStorage.removeItem("live-queue:doctor");
        } catch {
          /* ignore */
        }
        if (doctorRef.current) {
          doctorRef.current = null;
          setDoctorId(null);
          return;
        }
      }
      setError(text);
    } finally {
      if (ticket === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load, doctorId, locationId, date]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const room = payload?.room;
    if (!room) {
      setLive(false);
      return;
    }
    let socket: EventSource | null = null;
    const poll = window.setInterval(() => void load(), 4000);
    try {
      socket = new EventSource(`/api/public/queue/events?room=${encodeURIComponent(room)}`);
      socket.onopen = () => setLive(true);
      socket.onerror = () => setLive(false);
      socket.addEventListener("queue:changed", () => {
        window.setTimeout(() => void load(), 200);
      });
    } catch {
      setLive(false);
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      socket?.close();
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [payload?.room, load]);

  const board: QueueBoard | null = payload?.board ?? null;
  const today = payload ? date === payload.today : false;
  const clock = payload ? clinicNow(payload.timezone, new Date(nowMs)) : null;
  const serving = board?.serving[0] ?? null;
  const nextUp = board?.line[0] ?? null;

  const run = useCallback(
    async (work: () => Promise<unknown>) => {
      setBusy(true);
      setError("");
      try {
        await work();
        await load();
      } catch (err) {
        setError(messageOf(err));
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  const callNext = useCallback(
    (completeCurrent: boolean) => {
      if (!payload || !today) return;
      const go = () =>
        run(() =>
          callNextQueueFn({
            data: {
              doctorId: payload.doctorId,
              locationId: payload.locationId,
              completeCurrent,
              notify,
            },
          }),
        );
      if (completeCurrent && serving) {
        const warning =
          openAppointmentId && serving.appointment?.id === openAppointmentId
            ? " Finishing here closes the visit without issuing the prescription. Finalize from the consultation screen if a prescription is needed."
            : "";
        setConfirm({
          title: "Done & call next",
          message: `Mark token ${serving.token} done and call the next waiting patient.${warning}`,
          run: go,
        });
        return;
      }
      void go();
    },
    [payload, today, run, notify, serving, openAppointmentId],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "/" && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
      } else if (event.key === "Escape") {
        setFilter("all");
        setSearch("");
        setMenu(false);
        setConflict(null);
        setMoving(null);
      } else if (!typing && (event.key === "t" || event.key === "T") && payload) {
        setDate(payload.today);
      } else if (!typing && (event.key === "n" || event.key === "N") && today && !busy) {
        callNext(!!serving);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [payload, today, busy, serving, callNext]);

  const visible = useMemo(() => {
    if (!board) return [];
    const query = search.trim();
    return board.cells.filter((cell) => {
      if (filter === "waiting" && cell.state !== "waiting") return false;
      if (filter === "serving" && cell.state !== "serving") return false;
      if (filter === "done" && cell.state !== "done") return false;
      if (filter === "no_show" && cell.state !== "no_show") return false;
      if (filter === "free" && !(cell.state === "vacant" && !cell.past)) return false;
      if (!query) return true;
      if (/^\d+$/.test(query)) return String(cell.token) === query;
      return (cell.appointment?.name || "").toLowerCase().includes(query.toLowerCase());
    });
  }, [board, filter, search]);

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      window.setTimeout(() => setCopied(""), 1500);
    } catch {
      setError("Could not copy the link.");
    }
  };

  const act = (cell: QueueCell, action: QueueAction) => {
    const id = cell.appointment?.id;
    if (!id || !payload) return;
    if (action === "call_in" && serving && serving.appointment?.id !== id) {
      setConflict({ serving: board?.serving ?? [], target: cell });
      return;
    }
    const status =
      action === "call_in"
        ? "in_progress"
        : action === "done"
          ? "completed"
          : action === "no_show"
            ? "no_show"
            : "ready";
    const go = () => run(() => setQueueStatusFn({ data: { appointmentId: id, status, notify } }));
    if (action === "done" || action === "no_show") {
      setConfirm({
        title:
          action === "done"
            ? `Mark token ${cell.token} done`
            : `Mark token ${cell.token} as no-show`,
        message:
          action === "done"
            ? "This closes the visit. It does not write a prescription."
            : "The patient will be marked as missed.",
        run: go,
      });
      return;
    }
    void go();
  };

  if (loading && !payload) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-zinc-400" />
      </div>
    );
  }

  const doctor = payload?.doctors.find((item) => item.id === payload.doctorId);
  const screenQuery = new URLSearchParams();
  if (payload?.doctorId) screenQuery.set("doctorId", payload.doctorId);
  if (payload?.locationId) screenQuery.set("locationId", payload.locationId);
  const tvForDoctor = payload?.tvPath ? `${payload.tvPath}?${screenQuery.toString()}` : "";
  const tvAll = payload?.tvPath
    ? payload.locationId
      ? `${payload.tvPath}?locationId=${encodeURIComponent(payload.locationId)}`
      : payload.tvPath
    : "";

  return (
    <div className="space-y-4">
      {guide && (
        <div className="flex items-start justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-600">
          <p>
            Call a patient in. The waiting-room screen and that patient's phone update from the same
            queue number.
          </p>
          <button
            type="button"
            className="text-zinc-400 hover:text-zinc-700"
            onClick={() => {
              setGuide(false);
              try {
                localStorage.setItem("live-queue:guide", "off");
              } catch {
                /* ignore */
              }
            }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <select
          className="h-10 rounded-full border border-zinc-200 bg-white px-3 text-sm font-semibold"
          value={payload?.doctorId ?? ""}
          onChange={(event) => {
            const next = event.target.value;
            setDoctorId(next);
            try {
              localStorage.setItem("live-queue:doctor", next);
            } catch {
              /* ignore */
            }
          }}
        >
          {payload?.doctors.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        {(payload?.locations.length ?? 0) > 0 && payload?.locationId !== undefined && (
          <select
            className="h-10 rounded-full border border-zinc-200 bg-white px-3 text-sm"
            value={locationId ?? ""}
            onChange={(event) => {
              const next = event.target.value || null;
              setLocationId(next);
              try {
                if (next) localStorage.setItem("live-queue:location", next);
                else localStorage.removeItem("live-queue:location");
              } catch {
                /* ignore */
              }
            }}
          >
            <option value="">Main branch</option>
            {payload.locations.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        )}
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="rounded-full border border-zinc-200 p-2"
            onClick={() => payload && setDate(addCalendarDays(payload.date, -1))}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="rounded-full border border-zinc-200 px-3 py-2 text-xs font-bold"
            onClick={() => payload && setDate(payload.today)}
          >
            Today
          </button>
          <button
            type="button"
            className="rounded-full border border-zinc-200 p-2"
            onClick={() => payload && setDate(addCalendarDays(payload.date, 1))}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        <span className="text-sm font-semibold text-zinc-700">{payload?.date}</span>
        <button
          type="button"
          disabled={busy || !payload}
          aria-pressed={payload?.soundEnabled !== false}
          title="Waiting-room voice. Off stops the announcement on this clinic's screens."
          onClick={() => {
            if (!payload) return;
            void run(() =>
              setLiveQueueSoundFn({ data: { enabled: payload.soundEnabled === false } }),
            );
          }}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-bold disabled:opacity-40 ${
            payload?.soundEnabled === false
              ? "border-zinc-200 text-zinc-500"
              : "border-emerald-200 bg-emerald-50 text-emerald-800"
          }`}
        >
          <Volume2 className="h-3.5 w-3.5" />
          {payload?.soundEnabled === false ? "Sound off" : "Sound on"}
        </button>
        <span
          className={`ml-auto inline-flex items-center gap-1 text-xs font-semibold ${live ? "text-emerald-700" : "text-zinc-400"}`}
        >
          <Radio className="h-3.5 w-3.5" />
          {live ? "Live" : "Polling"}
        </span>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </div>
      )}

      {board?.closedReason && board.counts.slots === 0 ? (
        <div className="rounded-3xl border border-zinc-200 bg-white px-6 py-16 text-center">
          <p className="text-lg font-bold text-zinc-900">{board.closedReason}</p>
          <p className="mt-1 text-sm text-zinc-500">There is no slot grid for this day.</p>
        </div>
      ) : (
        <>
          <section className="grid gap-3 rounded-3xl border border-zinc-200 bg-white p-4 md:grid-cols-[1.2fr_1fr_auto] md:items-center">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-zinc-400">
                Now serving · {doctor?.name}
              </p>
              <div className="mt-1 flex items-end gap-3">
                <span className="text-6xl font-black leading-none text-zinc-950">
                  {serving ? serving.token : "—"}
                </span>
                <div className="pb-1">
                  <p className="text-sm font-semibold text-zinc-800">
                    {serving?.appointment?.name || "Nobody with the doctor"}
                  </p>
                  {serving && (
                    <p className="text-xs text-zinc-500">
                      {elapsedLabel(serving.calledAt, nowMs)} in the room
                    </p>
                  )}
                </div>
              </div>
            </div>
            <div className="text-sm text-zinc-600">
              {board && board.delayMinutes != null && board.delayMinutes > 0 && (
                <p className="font-semibold text-amber-700">
                  Running {board.delayMinutes} min late
                </p>
              )}
              <p>
                Next: {nextUp ? `token ${nextUp.token}` : "—"}
                {nextUp && today && clock
                  ? ` · expected ${formatHHMM(expectedMinutes(clock.minutes, nextUp.minutes, board?.delayMinutes ?? null))}`
                  : ""}
              </p>
              <p className="text-xs text-zinc-400">
                {board?.counts.waiting ?? 0} waiting · {board?.counts.done ?? 0} done ·{" "}
                {board?.counts.vacant ?? 0} free
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-zinc-500">
                <input
                  type="checkbox"
                  checked={notify}
                  onChange={(event) => setNotify(event.target.checked)}
                />
                Notify
              </label>
              <button
                type="button"
                disabled={!today || busy || (!serving && (board?.upNext.length ?? 0) === 0)}
                onClick={() => callNext(!!serving)}
                className="rounded-full bg-zinc-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
              >
                {serving ? "Done & call next" : "Call next"}
              </button>
              {payload?.tvPath && (
                <div>
                  <button
                    ref={screenRef}
                    type="button"
                    className="rounded-full border border-zinc-200 p-2"
                    onClick={() => setMenu((open) => !open)}
                    title="Waiting-room screen"
                  >
                    <Monitor className="h-4 w-4" />
                  </button>
                  <FloatingMenu
                    open={menu}
                    anchorRef={screenRef}
                    align="right"
                    matchWidth={false}
                    menuWidth={240}
                    onClose={() => setMenu(false)}
                    className="rounded-2xl border border-zinc-200 bg-white text-zinc-900 shadow-xl"
                  >
                    <div className="bg-white p-2 text-sm text-zinc-900">
                      <a
                        className="block rounded-xl px-3 py-2 hover:bg-zinc-50"
                        href={tvForDoctor}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Waiting-room screen
                      </a>
                      <button
                        type="button"
                        className="block w-full rounded-xl px-3 py-2 text-left hover:bg-zinc-50"
                        onClick={() => copy(window.location.origin + tvForDoctor, "link")}
                      >
                        Copy this doctor's link
                      </button>
                      <a
                        className="block rounded-xl px-3 py-2 hover:bg-zinc-50"
                        href={tvAll}
                        target="_blank"
                        rel="noreferrer"
                      >
                        All doctors
                      </a>
                      {payload.canResetLink && (
                        <button
                          type="button"
                          className="block w-full rounded-xl px-3 py-2 text-left text-rose-700 hover:bg-rose-50"
                          onClick={() =>
                            setConfirm({
                              title: "Reset screen link",
                              message:
                                "The waiting-room address for this clinic stays the same. This only stops older private screen links. Patient links keep working.",
                              run: () => run(async () => resetQueueDisplayFn({ data: {} })),
                            })
                          }
                        >
                          Reset screen link
                        </button>
                      )}
                    </div>
                  </FloatingMenu>
                </div>
              )}
            </div>
          </section>

          <div className="flex flex-wrap items-center gap-2">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${filter === item.id ? "bg-zinc-950 text-white" : "bg-white text-zinc-500 border border-zinc-200"}`}
              >
                {item.label}
                {item.id === "waiting" ? ` ${board?.counts.waiting ?? 0}` : ""}
                {item.id === "serving" ? ` ${board?.counts.serving ?? 0}` : ""}
                {item.id === "done" ? ` ${board?.counts.done ?? 0}` : ""}
                {item.id === "no_show" ? ` ${board?.counts.noShow ?? 0}` : ""}
                {item.id === "free" ? ` ${board?.counts.vacant ?? 0}` : ""}
              </button>
            ))}
            <label className="ml-auto flex items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-sm">
              <Search className="h-3.5 w-3.5 text-zinc-400" />
              <input
                ref={searchRef}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Token or name"
                className="w-36 bg-transparent outline-none"
              />
            </label>
          </div>
          {copied && <p className="text-xs text-emerald-700">Copied {copied}</p>}

          {(["morning", "afternoon", "evening"] as const).map((part) => {
            const cells = visible.filter((cell) => dayPart(cell.minutes) === part);
            if (cells.length === 0) return null;
            const title =
              part === "morning" ? "Morning" : part === "afternoon" ? "Afternoon" : "Evening";
            return (
              <section key={part} className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-400">{title}</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                  {cells.map((cell) => {
                    const actions = actionsFor(cell.state);
                    const end = formatHHMM(cell.endMinutes);
                    const expected =
                      today && clock && cell.state === "waiting"
                        ? formatHHMM(
                            expectedMinutes(
                              clock.minutes,
                              cell.minutes,
                              board?.delayMinutes ?? null,
                            ),
                          )
                        : null;
                    const path = cell.appointment ? payload?.patientPaths[cell.appointment.id] : "";
                    return (
                      <article
                        key={`${cell.time}-${cell.token}`}
                        className={`flex min-h-[8.5rem] flex-col rounded-2xl border border-zinc-200 bg-white p-3 ${cell.past && cell.state === "vacant" ? "opacity-60" : ""}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-2xl font-black leading-none text-zinc-950">
                            {cell.token}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${stateClass(cell.state)}`}
                          >
                            {stateLabel(cell.state)}
                          </span>
                        </div>
                        <p className="mt-2 text-[11px] font-semibold text-zinc-500">
                          {cell.time}–{end}
                          {cell.extra ? " · off schedule" : ""}
                        </p>
                        <p className="mt-0.5 truncate text-sm font-semibold text-zinc-800">
                          {cell.appointment?.name || (cell.past ? "Passed" : "Free")}
                        </p>
                        {expected || cell.cancelled > 0 ? (
                          <p className="truncate text-[11px] text-zinc-500">
                            {expected ? `expected ${expected}` : ""}
                            {expected && cell.cancelled > 0 ? " · " : ""}
                            {cell.cancelled > 0 ? `${cell.cancelled} cancelled` : ""}
                          </p>
                        ) : null}
                        <div className="mt-auto flex flex-wrap gap-1 pt-2">
                          {actions.includes("call_in") && (
                            <button
                              type="button"
                              className="rounded-full bg-zinc-950 px-2 py-1 text-[10px] font-semibold text-white"
                              onClick={() => act(cell, "call_in")}
                            >
                              Call in
                            </button>
                          )}
                          {actions.includes("done") && (
                            <button
                              type="button"
                              className="rounded-full border border-zinc-200 px-2 py-1 text-[10px] font-semibold"
                              onClick={() => act(cell, "done")}
                            >
                              Done
                            </button>
                          )}
                          {actions.includes("no_show") && (
                            <button
                              type="button"
                              className="rounded-full border border-zinc-200 px-2 py-1 text-[10px] font-semibold"
                              onClick={() => act(cell, "no_show")}
                            >
                              No-show
                            </button>
                          )}
                          {actions.includes("requeue") && (
                            <button
                              type="button"
                              className="rounded-full border border-zinc-200 px-2 py-1 text-[10px] font-semibold"
                              onClick={() => act(cell, "requeue")}
                            >
                              Back to queue
                            </button>
                          )}
                          {cell.state === "waiting" && today && (
                            <button
                              type="button"
                              className="rounded-full border border-zinc-200 px-2 py-1 text-[10px] font-semibold"
                              onClick={() => setMoving(cell)}
                            >
                              Move
                            </button>
                          )}
                          {cell.appointment &&
                            canOpenVisit &&
                            onOpenVisit &&
                            payload?.handoff[cell.appointment.id] && (
                              <button
                                type="button"
                                className="rounded-full border border-zinc-200 px-2 py-1 text-[10px] font-semibold"
                                onClick={() => onOpenVisit(payload.handoff[cell.appointment!.id])}
                              >
                                Open visit
                              </button>
                            )}
                          {path && (
                            <button
                              type="button"
                              className="rounded-full border border-zinc-200 p-1"
                              title="Copy patient queue link"
                              onClick={() => copy(window.location.origin + path, "patient link")}
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </>
      )}

      {conflict && (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-zinc-950/40 p-4">
          <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl">
            <h3 className="text-base font-bold">
              Token {conflict.serving[0]?.token} is still inside
            </h3>
            <p className="mt-1 text-sm text-zinc-600">
              Screens stay on the earlier call until that visit is finished. Calling token{" "}
              {conflict.target.token} anyway leaves the earlier visit open.
              {openAppointmentId &&
              conflict.serving.some((cell) => cell.appointment?.id === openAppointmentId)
                ? " Finishing here closes this consultation without issuing the prescription."
                : ""}
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="rounded-full px-3 py-2 text-sm"
                onClick={() => setConflict(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-full border border-zinc-200 px-3 py-2 text-sm font-semibold"
                onClick={() => {
                  const target = conflict.target.appointment?.id;
                  setConflict(null);
                  if (!target) return;
                  void run(() =>
                    setQueueStatusFn({
                      data: { appointmentId: target, status: "in_progress", notify },
                    }),
                  );
                }}
              >
                Call {conflict.target.token} anyway
              </button>
              <button
                type="button"
                className="rounded-full bg-zinc-950 px-3 py-2 text-sm font-semibold text-white"
                onClick={() => {
                  const servingIds = conflict.serving
                    .map((cell) => cell.appointment?.id)
                    .filter(Boolean) as string[];
                  const target = conflict.target.appointment?.id;
                  setConflict(null);
                  if (!target) return;
                  void run(async () => {
                    for (const id of servingIds) {
                      await setQueueStatusFn({
                        data: { appointmentId: id, status: "completed", notify },
                      });
                    }
                    await setQueueStatusFn({
                      data: { appointmentId: target, status: "in_progress", notify },
                    });
                  });
                }}
              >
                Finish {conflict.serving[0]?.token} & call {conflict.target.token}
              </button>
            </div>
          </div>
        </div>
      )}

      {moving && board && (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-zinc-950/40 p-4">
          <div className="max-h-[80vh] w-full max-w-md overflow-auto rounded-3xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Move token {moving.token}</h3>
              <button type="button" onClick={() => setMoving(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 space-y-1">
              {moveTargets(board, moving.appointment?.id || "").map((target) => (
                <button
                  key={target.time}
                  type="button"
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-50"
                  onClick={() => {
                    const id = moving.appointment?.id;
                    setMoving(null);
                    if (!id) return;
                    void run(() =>
                      moveQueueFn({ data: { appointmentId: id, toTime: target.time, notify } }),
                    );
                  }}
                >
                  <span>
                    {target.time} · token {target.token}
                  </span>
                  <span className="text-xs text-zinc-500">
                    {target.kind === "swap" ? `Swap with ${target.name}` : "Empty slot"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title || ""}
        message={confirm?.message || ""}
        confirmLabel="Confirm"
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const job = confirm?.run;
          setConfirm(null);
          if (job) await job();
        }}
      />
      {busy && (
        <div className="fixed bottom-4 right-4 inline-flex items-center gap-2 rounded-full bg-zinc-950 px-3 py-2 text-xs text-white">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Updating
        </div>
      )}
    </div>
  );
}

/** Compact today's queue for the consultation workspace. Same data as the full board. */
export function QueueConsultStrip({
  onOpenBoard,
  onOpenVisit,
}: {
  onOpenBoard: () => void;
  onOpenVisit?: (appointment: Payload["handoff"][string]) => void;
}) {
  const [payload, setPayload] = useState<Payload | null>(null);
  useEffect(() => {
    let stop = false;
    const pull = () => {
      const doctorId = localStorage.getItem("live-queue:doctor");
      getLiveQueueFn({
        data: { doctorId, date: null, locationId: localStorage.getItem("live-queue:location") },
      })
        .then((next) => {
          if (!stop) setPayload(next);
        })
        .catch(() => undefined);
    };
    pull();
    const timer = window.setInterval(pull, 4000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);
  if (!payload) return null;
  const serving = payload.board.serving[0];
  const next = payload.board.line[0];
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3 text-sm">
      <span className="font-black text-zinc-950">Now {serving ? serving.token : "—"}</span>
      <span className="text-zinc-500">Next {next ? next.token : "—"}</span>
      <div className="flex gap-1">
        {payload.board.cells
          .filter((cell) => cell.appointment && cell.state !== "vacant")
          .slice(0, 8)
          .map((cell) => (
            <span
              key={cell.token + cell.time}
              className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-bold"
            >
              {cell.token}
            </span>
          ))}
      </div>
      <button
        type="button"
        className="ml-auto text-xs font-semibold text-zinc-700 underline"
        onClick={onOpenBoard}
      >
        Open live queue
      </button>
      {serving?.appointment && onOpenVisit && payload.handoff[serving.appointment.id] && (
        <button
          type="button"
          className="text-xs font-semibold"
          onClick={() => onOpenVisit(payload.handoff[serving.appointment!.id])}
        >
          Open visit
        </button>
      )}
    </div>
  );
}

/** Call the next token, or pick another one, from the consultation screen. */
export function ConsultQueueActions({
  doctorId,
  locationId,
  onOpenVisit,
  onNotice,
}: {
  doctorId?: string | null;
  locationId?: string | null;
  onOpenVisit?: (appointment: Payload["handoff"][string]) => void;
  onNotice?: (tone: "success" | "error", text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [payload, setPayload] = useState<Payload | null>(null);
  const [pending, setPending] = useState<QueueCell | null>(null);

  const load = useCallback(async () => {
    const next = await getLiveQueueFn({
      data: {
        doctorId: doctorId || localStorage.getItem("live-queue:doctor"),
        date: null,
        locationId: locationId || localStorage.getItem("live-queue:location"),
      },
    });
    setPayload(next);
    return next;
  }, [doctorId, locationId]);

  const openCalled = async (queue: Payload, appointmentId: string | null | undefined) => {
    if (!appointmentId || !onOpenVisit) return;
    const apt = queue.handoff[appointmentId];
    if (apt) onOpenVisit(apt);
  };

  const callNext = async () => {
    const current = payload ?? (await load().catch(() => null));
    const doctor = current?.doctorId || doctorId;
    if (!doctor) {
      onNotice?.("error", "Choose a doctor on the live queue first.");
      return;
    }
    setBusy(true);
    try {
      const serving = current?.board.serving[0];
      const result = await callNextQueueFn({
        data: {
          doctorId: doctor,
          locationId: current?.locationId || locationId || null,
          completeCurrent: !!serving,
          notify: true,
        },
      });
      const queue = await load();
      if (result.called) {
        onNotice?.("success", `Called token ${result.called.token}.`);
        await openCalled(queue, result.called.appointmentId);
      } else {
        onNotice?.("success", "The current visit is finished. Nobody else is waiting.");
      }
    } catch (err) {
      onNotice?.("error", err instanceof Error ? err.message : "Could not call the next token.");
    } finally {
      setBusy(false);
    }
  };

  const callToken = async (cell: QueueCell) => {
    if (!cell.appointment) return;
    const serving = payload?.board.serving[0];
    if (serving?.appointment && serving.appointment.id !== cell.appointment.id) {
      setPending(cell);
      return;
    }
    setBusy(true);
    try {
      await setQueueStatusFn({
        data: { appointmentId: cell.appointment.id, status: "in_progress", notify: true },
      });
      const queue = await load();
      onNotice?.("success", `Called token ${cell.token}.`);
      setOpen(false);
      await openCalled(queue, cell.appointment.id);
    } catch (err) {
      onNotice?.("error", err instanceof Error ? err.message : "Could not call that token.");
    } finally {
      setBusy(false);
    }
  };

  const choices =
    payload?.board.cells.filter(
      (cell) => cell.appointment && (cell.state === "waiting" || cell.state === "no_show"),
    ) ?? [];

  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => void callNext()}
        className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs font-extrabold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        Call next
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setOpen(true);
          void load().catch(() => undefined);
        }}
        className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs font-extrabold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
      >
        Call a token
      </button>
      {open ? (
        <div className="fixed inset-0 z-[160] flex items-center justify-center bg-zinc-950/40 p-4">
          <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-zinc-950">Call a token</h3>
                <p className="mt-1 text-sm text-zinc-500">
                  Pick someone who is waiting. The waiting-room screen updates with them.
                </p>
              </div>
              <button
                type="button"
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100"
                onClick={() => {
                  setOpen(false);
                  setPending(null);
                }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 max-h-80 space-y-2 overflow-y-auto">
              {choices.length === 0 ? (
                <p className="text-sm text-zinc-500">Nobody else is waiting.</p>
              ) : (
                choices.map((cell) => (
                  <button
                    key={`${cell.token}-${cell.time}`}
                    type="button"
                    disabled={busy}
                    onClick={() => void callToken(cell)}
                    className="flex w-full items-center gap-3 rounded-2xl border border-zinc-200 px-3 py-2 text-left hover:bg-zinc-50 disabled:opacity-50"
                  >
                    <span className="w-10 text-xl font-black text-zinc-950">{cell.token}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-zinc-800">
                        {cell.appointment?.name}
                      </span>
                      <span className="text-xs text-zinc-500">
                        {cell.time}–{formatHHMM(cell.endMinutes)}
                        {cell.state === "no_show" ? " · missed" : ""}
                      </span>
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}
      <ConfirmDialog
        open={!!pending}
        title={pending ? `Call token ${pending.token}?` : ""}
        message={
          pending
            ? `Token ${payload?.board.serving[0]?.token ?? ""} is still with the doctor. Calling token ${pending.token} leaves that visit open.`
            : ""
        }
        confirmLabel="Call anyway"
        onCancel={() => setPending(null)}
        onConfirm={async () => {
          const cell = pending;
          setPending(null);
          if (!cell?.appointment) return;
          setBusy(true);
          try {
            await setQueueStatusFn({
              data: { appointmentId: cell.appointment.id, status: "in_progress", notify: true },
            });
            const queue = await load();
            onNotice?.("success", `Called token ${cell.token}.`);
            setOpen(false);
            await openCalled(queue, cell.appointment.id);
          } catch (err) {
            onNotice?.("error", err instanceof Error ? err.message : "Could not call that token.");
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}

/**
 * Shown after Save & Record EHR. The visit is already saved. The doctor
 * chooses whether to call the next waiting patient, pick someone else, or
 * stay on the prescription they just saved. A call updates the waiting room
 * and the patient's phone, then opens that patient's prescription.
 */
export function AfterSaveQueuePrompt({
  open,
  doctorId,
  locationId,
  onSkip,
  onOpenVisit,
  onNotice,
}: {
  open: boolean;
  doctorId?: string | null;
  locationId?: string | null;
  onSkip: () => void;
  onOpenVisit: (appointment: Payload["handoff"][string]) => void;
  onNotice?: (tone: "success" | "error", text: string) => void;
}) {
  const [mode, setMode] = useState<"ask" | "pick">("ask");
  const [busy, setBusy] = useState(false);
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setMode("ask");
    setError("");
    setPayload(null);
    setBusy(false);
    let cancelled = false;
    void getLiveQueueFn({
      data: {
        doctorId: doctorId || null,
        date: null,
        locationId: locationId || null,
      },
    })
      .then((next) => {
        if (!cancelled) setPayload(next);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load the queue.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, doctorId, locationId]);

  if (!open || typeof document === "undefined") return null;

  const nextWaiting = payload?.board.upNext[0] ?? null;
  const choices =
    payload?.board.cells.filter(
      (cell) => cell.appointment && (cell.state === "waiting" || cell.state === "no_show"),
    ) ?? [];

  const close = () => {
    if (busy) return;
    onSkip();
  };

  const openCalled = (queue: Payload, appointmentId: string | null | undefined) => {
    const apt = appointmentId ? queue.handoff[appointmentId] : undefined;
    if (!apt) {
      const text = "The patient was called, but their prescription could not be opened.";
      setError(text);
      onNotice?.("error", text);
      return;
    }
    onOpenVisit(apt);
  };

  const callNext = async () => {
    const doctor = payload?.doctorId || doctorId;
    if (!doctor) {
      const text = "Choose a doctor on the live queue first.";
      setError(text);
      onNotice?.("error", text);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await callNextQueueFn({
        data: {
          doctorId: doctor,
          locationId: payload?.locationId || locationId || null,
          completeCurrent: false,
          notify: true,
        },
      });
      const queue = await getLiveQueueFn({
        data: {
          doctorId: doctor,
          date: null,
          locationId: payload?.locationId || locationId || null,
        },
      });
      if (!result.called) {
        const text = "Nobody else is waiting.";
        setError(text);
        onNotice?.("error", text);
        return;
      }
      onNotice?.("success", `Called token ${result.called.token}.`);
      openCalled(queue, result.called.appointmentId);
    } catch (err) {
      const text = err instanceof Error ? err.message : "Could not call the next patient.";
      setError(text);
      onNotice?.("error", text);
    } finally {
      setBusy(false);
    }
  };

  const callToken = async (cell: QueueCell) => {
    if (!cell.appointment) return;
    setBusy(true);
    setError("");
    try {
      await setQueueStatusFn({
        data: { appointmentId: cell.appointment.id, status: "in_progress", notify: true },
      });
      const queue = await getLiveQueueFn({
        data: {
          doctorId: payload?.doctorId || doctorId || null,
          date: null,
          locationId: payload?.locationId || locationId || null,
        },
      });
      onNotice?.("success", `Called token ${cell.token}.`);
      openCalled(queue, cell.appointment.id);
    } catch (err) {
      const text = err instanceof Error ? err.message : "Could not call that patient.";
      setError(text);
      onNotice?.("error", text);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[170] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      onClick={close}
    >
      <div
        className="relative w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 text-left shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="absolute right-4 top-4 cursor-pointer rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
        >
          <X className="h-4 w-4" />
        </button>
        {mode === "ask" ? (
          <div className="space-y-4">
            <h3 className="pr-8 text-sm font-extrabold text-zinc-900">Call the next patient?</h3>
            <p className="text-xs font-medium leading-relaxed text-zinc-500">
              This visit is saved. Call the next waiting patient, choose someone else, or stay on
              this prescription.
            </p>
            {payload ? (
              <p className="text-xs font-semibold text-zinc-700">
                {nextWaiting?.appointment
                  ? `Next is token ${nextWaiting.token}, ${nextWaiting.appointment.name}.`
                  : "Nobody is waiting."}
              </p>
            ) : error ? null : (
              <p className="text-xs font-medium text-zinc-400">Checking the queue…</p>
            )}
            {error ? <p className="text-[11px] font-bold text-red-600">{error}</p> : null}
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={close}
                disabled={busy}
                className="cursor-pointer rounded-full border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
              >
                Skip
              </button>
              <button
                type="button"
                onClick={() => {
                  setError("");
                  setMode("pick");
                }}
                disabled={busy}
                className="cursor-pointer rounded-full border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
              >
                Custom call
              </button>
              <button
                type="button"
                onClick={() => void callNext()}
                disabled={busy || (!!payload && !nextWaiting?.appointment)}
                className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Call next patient
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <h3 className="pr-8 text-sm font-extrabold text-zinc-900">Custom call</h3>
            <p className="text-xs font-medium leading-relaxed text-zinc-500">
              Pick a waiting patient. The waiting room and their phone follow the call, and their
              prescription opens here.
            </p>
            {error ? <p className="text-[11px] font-bold text-red-600">{error}</p> : null}
            <div className="max-h-80 space-y-2 overflow-y-auto">
              {choices.length === 0 ? (
                <p className="text-xs font-medium text-zinc-500">Nobody else is waiting.</p>
              ) : (
                choices.map((cell) => (
                  <button
                    key={`${cell.token}-${cell.time}`}
                    type="button"
                    disabled={busy}
                    onClick={() => void callToken(cell)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-zinc-200 px-3 py-2 text-left hover:bg-zinc-50 disabled:opacity-50"
                  >
                    <span className="w-10 text-xl font-black text-zinc-950">{cell.token}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-zinc-800">
                        {cell.appointment?.name}
                      </span>
                      <span className="text-xs text-zinc-500">
                        {cell.time}–{formatHHMM(cell.endMinutes)}
                        {cell.state === "no_show" ? " · missed" : ""}
                      </span>
                    </span>
                  </button>
                ))
              )}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  if (busy) return;
                  setError("");
                  setMode("ask");
                }}
                disabled={busy}
                className="cursor-pointer rounded-full border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
              >
                Back
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
