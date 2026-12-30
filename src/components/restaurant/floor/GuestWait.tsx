import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { FloatingMenu } from "../../ui/floating-menu";
import {
  getPublicWaitPageServerFn,
  getWaitScreenServerFn,
  getWaitTrackServerFn,
  joinWaitLineServerFn,
} from "../../../lib/restaurant-wait.server";

function todayIso() {
  const now = new Date();
  return isoFromParts(now.getFullYear(), now.getMonth(), now.getDate());
}

function isoFromParts(year: number, monthIndex: number, day: number) {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function displayDate(iso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : iso;
}

function shiftMonth(view: { year: number; month: number }, delta: number) {
  const next = new Date(view.year, view.month + delta, 1);
  return { year: next.getFullYear(), month: next.getMonth() };
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function WaitShell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,rgba(251,207,232,0.55),transparent_46%),radial-gradient(circle_at_bottom_right,rgba(167,243,208,0.5),transparent_42%),linear-gradient(165deg,#f8fafc,#eef2ff)] p-4 sm:p-8">
      <div className="mx-auto w-full max-w-md rounded-[2rem] border border-white/80 bg-white/45 p-4 shadow-[0_24px_60px_-36px_rgba(15,23,42,0.45)] backdrop-blur-xl sm:p-5">
        {children}
      </div>
    </main>
  );
}

function VisitDate({ value, onChange }: { value: string; onChange: (iso: string) => void }) {
  const [open, setOpen] = useState(false);
  const parsed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const [view, setView] = useState(() =>
    parsed
      ? { year: Number(parsed[1]), month: Number(parsed[2]) - 1 }
      : { year: new Date().getFullYear(), month: new Date().getMonth() },
  );
  const first = new Date(view.year, view.month, 1);
  const days = new Date(view.year, view.month + 1, 0).getDate();
  const cells: Array<number | null> = [
    ...Array.from({ length: first.getDay() }, () => null),
    ...Array.from({ length: days }, (_, index) => index + 1),
  ];
  const today = todayIso();

  return (
    <div>
      <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Date</span>
      <button
        type="button"
        onClick={() => {
          if (!open && parsed) setView({ year: Number(parsed[1]), month: Number(parsed[2]) - 1 });
          setOpen((current) => !current);
        }}
        className="flex h-10 w-full items-center rounded-lg border border-zinc-200/80 bg-white/60 px-3 text-left text-[13px] font-semibold text-zinc-900"
        aria-label="Date"
        aria-expanded={open}
      >
        {displayDate(value)}
      </button>
      <FloatingMenu
        open={open}
        onClose={() => setOpen(false)}
        estimatedHeight={340}
        className="rounded-3xl border border-white/80 bg-white/90 p-3 shadow-xl backdrop-blur-xl"
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="Previous month"
            onClick={() => setView((current) => shiftMonth(current, -1))}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white bg-white/80 text-sm font-bold text-zinc-600"
          >
            ‹
          </button>
          <p className="text-sm font-semibold text-zinc-900">
            {first.toLocaleString("en-GB", { month: "long", year: "numeric" })}
          </p>
          <button
            type="button"
            aria-label="Next month"
            onClick={() => setView((current) => shiftMonth(current, 1))}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white bg-white/80 text-sm font-bold text-zinc-600"
          >
            ›
          </button>
        </div>
        <div className="mt-3 grid grid-cols-7 gap-1 text-center text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
          {WEEKDAYS.map((day) => (
            <span key={day}>{day}</span>
          ))}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {cells.map((day, index) => {
            if (!day) return <span key={`empty-${index}`} />;
            const iso = isoFromParts(view.year, view.month, day);
            const selected = iso === value;
            return (
              <button
                key={iso}
                type="button"
                onClick={() => {
                  onChange(iso);
                  setOpen(false);
                }}
                className={`h-9 rounded-xl text-xs font-semibold ${
                  selected
                    ? "bg-zinc-900 text-white"
                    : iso === today
                      ? "bg-emerald-50 text-emerald-700"
                      : "text-zinc-700 hover:bg-white"
                }`}
              >
                {day}
              </button>
            );
          })}
        </div>
      </FloatingMenu>
    </div>
  );
}

export function GuestWait({ slug }: { slug: string }) {
  const [page, setPage] = useState<Awaited<ReturnType<typeof getPublicWaitPageServerFn>> | null>(null);
  const [mode, setMode] = useState<"random" | "custom">("random");
  const [tableId, setTableId] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [dob, setDob] = useState(todayIso);
  const [party, setParty] = useState(2);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState<null | { tokenNo: number; trackUrl: string; whatsapp: string }>(null);

  // Table status changes while the guest is on this page (a table is freed,
  // a guest is seated), so the page keeps refreshing it.
  useEffect(() => {
    let stop = false;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      void getPublicWaitPageServerFn({ data: { slug } })
        .then((res) => {
          if (!stop) setPage(res);
        })
        .catch(() => undefined);
    };
    void getPublicWaitPageServerFn({ data: { slug } })
      .then((res) => {
        if (!stop) setPage(res);
      })
      .catch(() => undefined);
    const timer = window.setInterval(load, 5000);
    document.addEventListener("visibilitychange", load);
    return () => {
      stop = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [slug]);

  // A table picked earlier that has since been taken is unselected.
  useEffect(() => {
    if (!tableId || !page || !page.ok) return;
    const picked = page.tables.find((table) => table.id === tableId);
    if (!picked || picked.status === "occupied") setTableId("");
  }, [page, tableId]);

  if (!page) {
    return (
      <WaitShell>
        <p className="text-sm text-zinc-500">Loading…</p>
      </WaitShell>
    );
  }
  if (!page.ok) {
    return (
      <WaitShell>
        <p className="text-sm text-zinc-600">{page.error}</p>
      </WaitShell>
    );
  }
  if (ticket) {
    return (
      <WaitShell>
        <div className="text-center">
          {page.logo ? (
            <img
              src={page.logo}
              alt=""
              className="mx-auto h-16 w-16 rounded-2xl border border-white/80 bg-white/80 object-contain p-1"
            />
          ) : null}
          <p className="mt-3 text-xs font-semibold uppercase tracking-widest text-zinc-500">{page.name}</p>
          <p className="mt-6 text-sm text-zinc-500">Your queue number</p>
          <p className="text-6xl font-black text-zinc-950">{ticket.tokenNo}</p>
          <a href={ticket.trackUrl} className="mt-6 inline-block text-sm font-semibold text-zinc-800 underline">
            Follow the line
          </a>
          <p className="mt-3 text-xs text-zinc-500">
            {ticket.whatsapp === "accepted"
              ? "WhatsApp accepted the queue message."
              : ticket.whatsapp === "pending"
                ? "The WhatsApp template is still with Meta. Your number is saved and the screen shows you now."
                : "WhatsApp did not accept the message. Your number is on the screen."}
          </p>
        </div>
      </WaitShell>
    );
  }

  return (
    <WaitShell>
      <div className="flex items-center gap-3">
        {page.logo ? (
          <img
            src={page.logo}
            alt=""
            className="h-11 w-11 shrink-0 rounded-xl border border-white/80 bg-white/80 object-contain p-1"
          />
        ) : null}
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-zinc-500">{page.name}</p>
          <h1 className="text-lg font-bold text-zinc-950">Join the waiting line</h1>
        </div>
      </div>
      <div className="relative mt-4 grid grid-cols-2 rounded-xl border border-zinc-200/80 bg-white/50 p-0.5">
        <span
          aria-hidden
          className={`absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-[10px] bg-blue-600 transition-transform duration-300 ease-out ${
            mode === "custom" ? "translate-x-full" : "translate-x-0"
          }`}
        />
        {(
          [
            ["random", "Any free table"],
            ["custom", "Choose a table"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => {
              setMode(value);
              if (value === "random") setTableId("");
            }}
            className={`relative z-10 rounded-[10px] px-3 py-2 text-xs font-semibold transition-colors duration-300 ${
              mode === value ? "text-white" : "text-zinc-600 hover:text-zinc-900"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        className={`grid transition-all duration-300 ease-out ${
          mode === "custom" ? "mt-3 grid-rows-[1fr] opacity-100" : "mt-0 grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className="overflow-hidden">
          <div className="grid max-h-44 grid-cols-4 gap-1.5 overflow-y-auto p-0.5 sm:grid-cols-5">
            {page.tables.map((table) => {
              const occupied = table.status === "occupied";
              const available = table.status === "available";
              const selected = tableId === table.id;
              return (
                <button
                  key={table.id}
                  type="button"
                  disabled={occupied || mode !== "custom"}
                  onClick={() => setTableId(table.id)}
                  title={`${table.name} · ${table.seats} seats · ${table.status}`}
                  className={`rounded-lg border px-1.5 py-1.5 text-center transition-colors duration-200 ${
                    occupied
                      ? "cursor-not-allowed border-rose-100 bg-rose-50/70 text-rose-700"
                      : available
                        ? selected
                          ? "border-emerald-400 bg-emerald-100 text-emerald-900 ring-1 ring-emerald-300"
                          : "border-emerald-100 bg-emerald-50/70 text-emerald-800 hover:border-emerald-300"
                        : "border-zinc-200 bg-white/50 text-zinc-600"
                  }`}
                >
                  <span className="block truncate text-xs font-bold leading-tight">{table.name}</span>
                  <span className="block text-[10px] leading-tight opacity-80">{table.seats} seats</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <form
        className="mt-4 space-y-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          void joinWaitLineServerFn({
            data: {
              slug,
              name,
              phone,
              dob,
              partySize: party,
              tableId: mode === "custom" ? tableId : null,
            },
          })
            .then((res) => {
              setBusy(false);
              if (!res.ok) setError(res.error);
              else setTicket({ tokenNo: res.tokenNo, trackUrl: res.trackUrl, whatsapp: res.whatsapp });
            })
            .catch(() => {
              setBusy(false);
              setError("The waiting line could not be joined. Try again.");
            });
        }}
      >
        <input
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Your name"
          className="h-10 w-full rounded-lg border border-zinc-200/80 bg-white/60 px-3 text-[13px] outline-none transition-colors focus:border-blue-400"
        />
        <input
          required
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          placeholder="WhatsApp number"
          inputMode="tel"
          className="h-10 w-full rounded-lg border border-zinc-200/80 bg-white/60 px-3 text-[13px] outline-none transition-colors focus:border-blue-400"
        />
        <div className="grid grid-cols-2 gap-2.5">
          <VisitDate value={dob} onChange={setDob} />
          <div>
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Party size
            </span>
            <div className="flex h-10 items-center justify-between rounded-lg border border-zinc-200/80 bg-white/60 px-1.5">
              <button
                type="button"
                aria-label="Fewer guests"
                onClick={() => setParty((current) => Math.max(1, (current || 1) - 1))}
                className="flex h-7 w-7 items-center justify-center rounded-md text-sm font-bold text-zinc-600 hover:bg-zinc-100"
              >
                −
              </button>
              <input
                aria-label="Party size"
                inputMode="numeric"
                value={party || ""}
                onChange={(event) => {
                  const digits = event.target.value.replace(/\D/g, "").slice(0, 2);
                  setParty(digits ? Math.min(20, Number(digits)) : 0);
                }}
                onBlur={() => setParty((current) => Math.max(1, current))}
                className="w-8 bg-transparent text-center text-[13px] font-bold text-zinc-950 outline-none"
              />
              <button
                type="button"
                aria-label="More guests"
                onClick={() => setParty((current) => Math.min(20, (current || 0) + 1))}
                className="flex h-7 w-7 items-center justify-center rounded-md text-sm font-bold text-zinc-600 hover:bg-zinc-100"
              >
                +
              </button>
            </div>
          </div>
        </div>        {error ? <p className="text-xs font-semibold text-rose-600">{error}</p> : null}
        <button
          type="submit"
          disabled={busy || (mode === "custom" && !tableId)}
          className="h-10 w-full rounded-lg bg-zinc-950 text-[13px] font-semibold text-white disabled:opacity-40"
        >
          {busy ? "Joining…" : "Get my queue number"}
        </button>
      </form>
    </WaitShell>
  );
}

export function WaitErrorPanel({ onRetry }: { onRetry?: () => void }) {
  return (
    <WaitShell>
      <div className="py-6 text-center">
        <p className="text-lg font-bold text-zinc-900">Reconnecting to the line</p>
        <p className="mt-2 text-sm text-zinc-500">
          The live view lost its connection. Your place in the line is safe.
        </p>
        <button
          type="button"
          onClick={() => (onRetry ? onRetry() : window.location.reload())}
          className="mt-5 rounded-2xl bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white"
        >
          Try again
        </button>
      </div>
    </WaitShell>
  );
}

/** Polls a loader. A failed refresh keeps the last good data and flags it stale. */
function useLive<T>(load: () => Promise<T>, everyMs: number) {
  const [data, setData] = useState<T | null>(null);
  const [stale, setStale] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  useEffect(() => {
    let stop = false;
    const run = async () => {
      try {
        const next = await load();
        if (stop) return;
        setData(next);
        setStale(false);
        setUpdatedAt(Date.now());
      } catch {
        if (!stop) setStale(true);
      }
    };
    void run();
    const timer = window.setInterval(() => void run(), everyMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, everyMs]);
  return { data, stale, updatedAt };
}

function useTick(everyMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

export function WaitScreen({ slug }: { slug: string }) {
  const load = useCallback(() => getWaitScreenServerFn({ data: { slug } }), [slug]);
  const { data: screen, stale } = useLive(load, 4000);
  if (!screen) {
    return <main className="min-h-screen bg-zinc-950 p-10 text-white">{stale ? "Reconnecting to the line…" : "Loading the line…"}</main>;
  }
  if (!screen.ok) return <main className="min-h-screen bg-zinc-950 p-10 text-white">{screen.error}</main>;
  const called = screen.tickets.filter((ticket) => ticket.status === "called");
  const waiting = screen.tickets.filter((ticket) => ticket.status === "waiting");
  const now = called.length ? called[called.length - 1] : undefined;
  return (
    <main className="min-h-screen bg-zinc-950 px-8 py-10 text-white">
      <p className="text-sm uppercase tracking-[0.3em] text-zinc-400">{screen.name}</p>
      <h1 className="mt-2 text-4xl font-black">Waiting area</h1>
      {stale ? <p className="mt-2 text-xs font-semibold text-amber-300">Reconnecting… showing the last update.</p> : null}
      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_2fr]">
        <section className="rounded-3xl bg-emerald-500 p-8 text-emerald-950">
          <p className="text-sm font-bold uppercase">Now seating</p>
          <p className="mt-4 text-7xl font-black">{now ? now.tokenNo : "—"}</p>
          <p className="mt-2 text-2xl font-bold">{now ? now.name : "Waiting for the next table"}</p>
          {now?.tableName ? <p className="mt-1 text-lg">{now.tableName}</p> : null}
          {called.length > 1 ? (
            <ul className="mt-4 space-y-1 text-sm font-semibold">
              {called.slice(0, -1).map((ticket) => (
                <li key={ticket.id}>
                  {ticket.tokenNo} · {ticket.name}
                  {ticket.tableName ? ` · ${ticket.tableName}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
        <section className="rounded-3xl bg-zinc-900 p-6">
          <p className="text-sm font-bold uppercase text-zinc-400">In line</p>
          <ul className="mt-4 space-y-3">
            {waiting.length === 0 ? <li className="text-zinc-500">The line is empty.</li> : null}
            {waiting.map((ticket) => (
              <li key={ticket.id} className="flex items-center gap-4 text-2xl">
                <span className="w-16 font-black">{ticket.tokenNo}</span>
                <span>{ticket.name}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}

const BUBBLE_TONES = [
  "from-sky-200 to-indigo-200 text-indigo-900",
  "from-rose-200 to-orange-200 text-rose-900",
  "from-emerald-200 to-teal-200 text-emerald-900",
  "from-violet-200 to-fuchsia-200 text-violet-900",
  "from-amber-200 to-yellow-100 text-amber-900",
];

const JOURNEY = ["Joined", "In line", "Table ready", "Seated"] as const;

function journeyIndex(status: string) {
  if (status === "seated" || status === "completed") return 3;
  if (status === "called") return 2;
  return 1;
}

function agoText(from: number, now: number) {
  const seconds = Math.max(0, Math.round((now - from) / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`;
}

function GlassCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={`rounded-[1.75rem] border border-white/70 bg-white/45 p-4 shadow-[0_18px_44px_-30px_rgba(99,102,241,0.45)] backdrop-blur-xl ${className}`}
    >
      {children}
    </section>
  );
}

function TrackBackdrop({ children }: { children: ReactNode }) {
  return (
    <main className="relative min-h-screen overflow-hidden bg-gradient-to-br from-sky-50 via-violet-50 to-rose-50 p-4 sm:p-8">
      <div aria-hidden className="pointer-events-none absolute -left-16 -top-16 h-72 w-72 rounded-full bg-sky-200/50 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -right-20 top-1/3 h-72 w-72 rounded-full bg-rose-200/40 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-20 left-1/4 h-72 w-72 rounded-full bg-emerald-200/40 blur-3xl" />
      <div className="relative mx-auto w-full max-w-md space-y-3">{children}</div>
    </main>
  );
}

export function WaitTrack({ trackKey }: { trackKey: string }) {
  const load = useCallback(() => getWaitTrackServerFn({ data: { key: trackKey } }), [trackKey]);
  const { data: view, stale, updatedAt } = useLive(load, 5000);
  const now = useTick();
  const status = view && view.ok ? view.status : "";

  useEffect(() => {
    if (status !== "called") return;
    try {
      navigator.vibrate?.([220, 120, 220]);
    } catch {
      /* vibration is not available on this device */
    }
    const previous = document.title;
    document.title = "Your table is ready";
    return () => {
      document.title = previous;
    };
  }, [status]);

  if (!view) {
    return (
      <TrackBackdrop>
        <GlassCard className="text-center">
          <p className="py-8 text-sm text-zinc-500">{stale ? "Reconnecting to the line…" : "Finding your place…"}</p>
        </GlassCard>
      </TrackBackdrop>
    );
  }
  if (!view.ok) {
    return (
      <TrackBackdrop>
        <GlassCard className="text-center">
          <p className="py-8 text-sm text-zinc-600">{view.error}</p>
        </GlassCard>
      </TrackBackdrop>
    );
  }

  const step = journeyIndex(view.status);
  const ready = view.status === "called";
  const finished = view.status === "completed";
  const seated = view.status === "seated" || finished;
  const skipped = view.status === "skipped";
  const estimate =
    ready || seated || skipped
      ? "—"
      : view.ahead === 0
        ? "Next up"
        : `~${view.estimateMinutes} min`;
  const joinedMinutes = view.joinedAt ? Math.max(0, Math.round((now - new Date(view.joinedAt).getTime()) / 60000)) : null;
  const initial = (view.guest.trim()[0] || "G").toUpperCase();

  return (
    <TrackBackdrop>
      <div className="flex items-center justify-between gap-3 px-1">
        <div className="flex min-w-0 items-center gap-2.5">
          {view.logo ? (
            <img
              src={view.logo}
              alt=""
              className="h-10 w-10 shrink-0 rounded-2xl border border-white/80 bg-white/80 object-contain p-0.5"
            />
          ) : null}
          <p className="truncate text-xs font-semibold uppercase tracking-widest text-zinc-500">{view.name}</p>
        </div>
        <span
          className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold backdrop-blur ${
            stale
              ? "border-amber-200 bg-amber-50/70 text-amber-700"
              : "border-emerald-200 bg-emerald-50/70 text-emerald-700"
          }`}
        >
          <span className="relative flex h-2 w-2">
            <span
              className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${
                stale ? "bg-amber-400" : "bg-emerald-400"
              }`}
            />
            <span className={`relative inline-flex h-2 w-2 rounded-full ${stale ? "bg-amber-500" : "bg-emerald-500"}`} />
          </span>
          {stale ? "Reconnecting" : "Live"}
          {updatedAt && !stale ? <span className="font-medium text-emerald-600/70">· {agoText(updatedAt, now)}</span> : null}
        </span>
      </div>

      <GlassCard>
        <div className="flex items-center gap-3">
          <div className="relative">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-violet-200 via-sky-200 to-emerald-200 text-xl font-black text-indigo-900 ring-4 ring-white/70">
              {initial}
            </div>
            <span
              className={`absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full border-2 border-white ${
                ready ? "bg-emerald-400" : seated ? "bg-sky-400" : skipped ? "bg-zinc-300" : "bg-amber-300"
              }`}
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-bold text-zinc-900">{view.guest}</p>
            <p className="text-xs text-zinc-500">
              Party of {view.partySize}
              {joinedMinutes !== null ? ` · joined ${joinedMinutes < 1 ? "just now" : `${joinedMinutes} min ago`}` : ""}
            </p>
          </div>
          <div className="rounded-2xl border border-white/80 bg-white/60 px-3 py-1.5 text-center">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Queue</p>
            <p className="text-2xl font-black leading-none text-zinc-900">{view.tokenNo}</p>
          </div>
        </div>
      </GlassCard>

      {ready ? (
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-[1.75rem] border border-emerald-200/80 bg-gradient-to-br from-emerald-100/80 via-teal-50/80 to-sky-50/80 p-5 text-center shadow-[0_18px_44px_-28px_rgba(16,185,129,0.55)] backdrop-blur-xl"
        >
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">Your table is ready</p>
          <p className="mt-2 text-4xl font-black text-emerald-900">{view.tableName || "Please check in"}</p>
          <p className="mt-2 text-sm text-emerald-800/80">Please come to the host stand now.</p>
        </motion.section>
      ) : seated ? (
        finished ? (
          <GlassCard className="text-center">
            <p className="text-lg font-bold text-zinc-900">Thank you for dining with us</p>
            <p className="mt-1 text-sm text-zinc-500">Your bill is settled. We hope to see you again soon.</p>
          </GlassCard>
        ) : (
          <GlassCard className="text-center">
            <p className="text-lg font-bold text-zinc-900">
              Enjoy your meal{view.tableName ? ` at ${view.tableName}` : ""}
            </p>
            <p className="mt-1 text-sm text-zinc-500">You can order from the QR code on your table.</p>
          </GlassCard>
        )
      ) : skipped ? (
        <GlassCard className="text-center">
          <p className="text-lg font-bold text-zinc-900">This place in line was skipped</p>
          <a
            href={view.joinUrl}
            className="mt-3 inline-block rounded-2xl bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white"
          >
            Join the line again
          </a>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-3 gap-3">
          <GlassCard className="!p-3 text-center">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Ahead</p>
            <p className="mt-1 text-2xl font-black text-sky-900">{view.ahead}</p>
          </GlassCard>
          <GlassCard className="!p-3 text-center">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Wait</p>
            <p className="mt-1 text-lg font-black text-violet-900">{estimate}</p>
          </GlassCard>
          <GlassCard className="!p-3 text-center">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Serving</p>
            <p className="mt-1 text-2xl font-black text-emerald-900">{view.nowServing || "—"}</p>
          </GlassCard>
        </div>
      )}

      <GlassCard>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Your journey</p>
        <div className="mt-3 flex items-start">
          {JOURNEY.map((label, index) => {
            const done = index < step || (seated && index === step);
            const active = index === step && !seated;
            return (
              <div key={label} className="flex flex-1 flex-col items-center">
                <div className="flex w-full items-center">
                  <span className={`h-0.5 flex-1 ${index === 0 ? "opacity-0" : index <= step ? "bg-emerald-300" : "bg-zinc-200"}`} />
                  <span
                    className={`relative flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-bold ${
                      done
                        ? "bg-emerald-300 text-emerald-900"
                        : active
                          ? "bg-sky-200 text-sky-900 ring-4 ring-sky-100"
                          : "bg-zinc-100 text-zinc-400"
                    }`}
                  >
                    {done ? "✓" : index + 1}
                    {active ? (
                      <span className="absolute inset-0 animate-ping rounded-full bg-sky-200/70" aria-hidden />
                    ) : null}
                  </span>
                  <span
                    className={`h-0.5 flex-1 ${
                      index === JOURNEY.length - 1 ? "opacity-0" : index < step ? "bg-emerald-300" : "bg-zinc-200"
                    }`}
                  />
                </div>
                <p className={`mt-1.5 text-center text-[10px] font-semibold ${active || done ? "text-zinc-700" : "text-zinc-400"}`}>
                  {label}
                </p>
              </div>
            );
          })}
        </div>
      </GlassCard>

      {!ready && !seated && !skipped ? (
        <GlassCard>
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Live line</p>
            <p className="text-[11px] text-zinc-400">{view.waitingTotal} waiting</p>
          </div>
          <div className="mt-3 flex items-end gap-2 overflow-x-auto pb-1">
            <div className="flex shrink-0 flex-col items-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50/80 text-xs font-bold text-emerald-800">
                {view.nowServing || "—"}
              </span>
              <span className="mt-1 text-[10px] font-semibold text-emerald-700">Serving</span>
            </div>
            <AnimatePresence initial={false}>
              {view.queue.map((person) => (
                <motion.div
                  key={person.tokenNo}
                  layout
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.6, y: -12 }}
                  transition={{ type: "spring", stiffness: 260, damping: 22 }}
                  className="flex shrink-0 flex-col items-center"
                >
                  <span
                    className={`flex items-center justify-center rounded-full bg-gradient-to-br font-bold ${
                      person.you
                        ? "h-14 w-14 text-lg text-indigo-950 ring-4 ring-violet-200/80 from-violet-300 to-sky-300"
                        : `h-10 w-10 text-sm ${BUBBLE_TONES[person.tokenNo % BUBBLE_TONES.length]}`
                    }`}
                  >
                    {person.you ? "You" : person.initial}
                  </span>
                  <span className={`mt-1 text-[10px] font-semibold ${person.you ? "text-violet-700" : "text-zinc-400"}`}>
                    #{person.tokenNo}
                  </span>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </GlassCard>
      ) : null}

      {view.phone || view.address ? (
        <GlassCard className="text-xs text-zinc-500">
          {view.address ? <p>{view.address}</p> : null}
          {view.phone ? (
            <a href={`tel:${view.phone}`} className="mt-1 inline-block font-semibold text-zinc-700 underline">
              Call {view.phone}
            </a>
          ) : null}
        </GlassCard>
      ) : null}
      <p className="pb-2 text-center text-[11px] text-zinc-400">This page updates by itself. Keep it open.</p>
    </TrackBackdrop>
  );
}
