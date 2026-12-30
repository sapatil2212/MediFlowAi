import { useEffect, useState, type ReactNode } from "react";

import { FloatingMenu } from "../../ui/floating-menu";
import { getPublicWaitPageServerFn, joinWaitLineServerFn } from "../../../lib/restaurant-wait.server";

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

  useEffect(() => {
    void getPublicWaitPageServerFn({ data: { slug } }).then(setPage);
  }, [slug]);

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

export function WaitScreen({ slug }: { slug: string }) {
  const [screen, setScreen] = useState<Awaited<ReturnType<typeof import("../../../lib/restaurant-wait.server").getWaitScreenServerFn>> | null>(null);
  useEffect(() => {
    let stop = false;
    const load = () =>
      import("../../../lib/restaurant-wait.server").then(({ getWaitScreenServerFn }) =>
        getWaitScreenServerFn({ data: { slug } }).then((res) => {
          if (!stop) setScreen(res);
        }),
      );
    void load();
    const timer = window.setInterval(() => void load(), 4000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [slug]);
  if (!screen) return <main className="bg-zinc-950 p-10 text-white">Loading the line…</main>;
  if (!screen.ok) return <main className="bg-zinc-950 p-10 text-white">{screen.error}</main>;
  const called = screen.tickets.filter((ticket) => ticket.status === "called");
  const waiting = screen.tickets.filter((ticket) => ticket.status === "waiting");
  const now = called.length ? called[called.length - 1] : undefined;
  return (
    <main className="min-h-screen bg-zinc-950 px-8 py-10 text-white">
      <p className="text-sm uppercase tracking-[0.3em] text-zinc-400">{screen.name}</p>
      <h1 className="mt-2 text-4xl font-black">Waiting area</h1>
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

export function WaitTrack({ trackKey }: { trackKey: string }) {
  const [view, setView] = useState<Awaited<ReturnType<typeof import("../../../lib/restaurant-wait.server").getWaitTrackServerFn>> | null>(null);
  useEffect(() => {
    let stop = false;
    const load = () =>
      import("../../../lib/restaurant-wait.server").then(({ getWaitTrackServerFn }) =>
        getWaitTrackServerFn({ data: { key: trackKey } }).then((res) => {
          if (!stop) setView(res);
        }),
      );
    void load();
    const timer = window.setInterval(() => void load(), 5000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [trackKey]);
  if (!view) return <main className="p-8">Loading your place…</main>;
  if (!view.ok) return <main className="p-8">{view.error}</main>;
  return (
    <main className="mx-auto min-h-screen max-w-md bg-slate-50 px-5 py-10 text-center">
      <p className="text-xs font-semibold uppercase tracking-widest text-brand">{view.name}</p>
      <p className="mt-6 text-sm text-zinc-500">{view.guest}</p>
      <p className="text-6xl font-black">{view.tokenNo}</p>
      <p className="mt-3 text-sm font-semibold capitalize text-zinc-700">{view.status}</p>
      <p className="mt-1 text-sm text-zinc-500">
        {view.status === "called"
          ? `Please come in${view.tableName ? ` · ${view.tableName}` : ""}.`
          : `${view.ahead} ${view.ahead === 1 ? "guest is" : "guests are"} ahead of you.`}
      </p>
    </main>
  );
}
