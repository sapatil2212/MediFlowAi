import { useEffect, useRef, useState } from "react";
import { getPatientQueueFn } from "@/lib/live-queue.functions";

type View = Awaited<ReturnType<typeof getPatientQueueFn>>;

function tileClass(kind: string, you: boolean): string {
  if (you) return "bg-zinc-950 text-white";
  switch (kind) {
    case "serving":
      return "bg-emerald-100 text-emerald-900";
    case "waiting":
      return "bg-sky-100 text-sky-900";
    case "done":
      return "bg-zinc-200 text-zinc-600";
    case "no_show":
      return "bg-amber-100 text-amber-900";
    case "past":
      return "bg-zinc-100 text-zinc-400";
    default:
      return "bg-zinc-50 text-zinc-400 border border-zinc-200";
  }
}

function initials(name: string): string {
  const parts = name
    .split(/\s+/)
    .map((part) => part.replace(/[^A-Za-z]/g, ""))
    .filter(Boolean);
  if (parts.length === 0) return "•";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function stateWash(state: string): string {
  switch (state) {
    case "serving":
      return "from-emerald-50 to-white ring-emerald-200";
    case "waiting":
      return "from-sky-50 to-white ring-sky-200";
    case "no_show":
      return "from-amber-50 to-white ring-amber-200";
    case "cancelled":
      return "from-rose-50 to-white ring-rose-200";
    default:
      return "from-white to-zinc-50 ring-zinc-200";
  }
}

export function PatientQueuePage({ queueKey }: { queueKey: string }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [live, setLive] = useState(false);
  const seq = useRef(0);
  const viewRef = useRef<View | null>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const previous = useRef<string | null>(null);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  useEffect(() => {
    let stop = false;
    const pull = async () => {
      const ticket = ++seq.current;
      try {
        const next = await getPatientQueueFn({ data: { key: queueKey } });
        if (stop || ticket !== seq.current) return;
        if (previous.current && previous.current !== "serving" && next.you.state === "serving") {
          navigator.vibrate?.([300, 150, 300]);
        }
        previous.current = next.you.state;
        setView(next);
        setError("");
      } catch (err) {
        if (stop || ticket !== seq.current) return;
        if (!viewRef.current) {
          setError(
            err instanceof Error
              ? err.message
              : "This link is invalid or the appointment is no longer available.",
          );
        }
      }
    };
    void pull();
    let poll = window.setInterval(() => {
      if (viewRef.current && viewRef.current.when !== "today") return;
      void pull();
    }, 10000);
    let socket: EventSource | null = null;
    const arm = window.setInterval(() => {
      const room = viewRef.current?.room;
      if (!room || socket) return;
      if (viewRef.current?.when !== "today") return;
      socket = new EventSource(`/api/public/queue/events?room=${encodeURIComponent(room)}`);
      socket.onopen = () => {
        setLive(true);
        window.clearInterval(poll);
        poll = window.setInterval(() => {
          if (viewRef.current?.when === "today") void pull();
        }, 30000);
      };
      socket.onerror = () => setLive(false);
      socket.addEventListener("queue:changed", () => {
        window.setTimeout(() => void pull(), 400 + Math.floor(Math.random() * 1200));
      });
    }, 500);
    const onVisible = () => {
      if (
        document.visibilityState === "visible" &&
        (!viewRef.current || viewRef.current.when === "today")
      ) {
        void pull();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop = true;
      socket?.close();
      window.clearInterval(poll);
      window.clearInterval(arm);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [queueKey]);

  useEffect(() => {
    const strip = stripRef.current;
    const current = strip?.querySelector<HTMLElement>("[data-you='true']");
    if (!strip || !current) return;
    const left = current.offsetLeft - strip.clientWidth / 2 + current.clientWidth / 2;
    strip.scrollTo({ left, behavior: "smooth" });
  }, [view]);

  if (error && !view) {
    return (
      <main className="mx-auto flex min-h-screen max-w-[28rem] flex-col justify-center bg-[#f6f3ee] px-5 text-center">
        <h1 className="text-2xl font-black text-zinc-950">Link not available</h1>
        <p className="mt-2 text-sm text-zinc-500">{error}</p>
      </main>
    );
  }
  if (!view) return <main className="min-h-screen bg-[#f6f3ee]" />;

  const servingNow = view.you.state === "serving";

  return (
    <main className="min-h-screen bg-[#f6f3ee] text-zinc-950">
      <style>{`
        @keyframes bmt-rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
        @keyframes bmt-token { 0% { transform: scale(0.94); } 55% { transform: scale(1.04); } 100% { transform: scale(1); } }
        .bmt-rise { animation: bmt-rise 0.45s ease both; }
        .bmt-token { animation: bmt-token 0.55s ease both; }
      `}</style>
      <div className="mx-auto flex min-h-screen max-w-[28rem] flex-col gap-4 px-4 py-6">
        <header className="bmt-rise flex items-center justify-between px-1">
          <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-zinc-400">
            {view.clinicName}
          </p>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-500">
            <span
              className={`h-1.5 w-1.5 rounded-full ${live ? "bg-emerald-500" : "animate-pulse bg-amber-400"}`}
            />
            {live ? "Live" : "Checking"}
          </span>
        </header>

        <section className="bmt-rise rounded-3xl border border-white/80 bg-white p-4 shadow-[0_16px_40px_-28px_rgba(24,24,27,0.45)]">
          <div className="flex items-center gap-3">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-zinc-950 text-lg font-black text-white">
              {initials(view.maskedName)}
            </div>
            <div className="min-w-0">
              <p className="truncate text-lg font-black leading-tight">{view.maskedName}</p>
              <p className="truncate text-sm font-semibold text-zinc-700">{view.doctorName}</p>
              {view.specialization ? (
                <p className="truncate text-xs text-zinc-500">{view.specialization}</p>
              ) : null}
            </div>
          </div>
        </section>

        <section
          className={`bmt-rise rounded-3xl bg-gradient-to-b p-5 shadow-[0_18px_40px_-30px_rgba(24,24,27,0.5)] ring-1 ${stateWash(view.you.state)} ${servingNow ? "ring-2" : ""}`}
          style={{ animationDelay: "70ms" }}
        >
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-zinc-400">
            Your token
          </p>
          <p
            key={view.you.token ?? "none"}
            className="bmt-token mt-1 text-8xl font-black leading-none tabular-nums"
          >
            {view.you.token ?? "—"}
          </p>
          <p className="mt-3 text-sm font-medium text-zinc-600">
            {view.date} · {view.you.time}
            {view.you.end ? `–${view.you.end}` : ""}
          </p>
          <h2 className="mt-4 text-xl font-black leading-snug">{view.headline}</h2>
          {view.nowServing != null && view.you.state !== "serving" ? (
            <p className="mt-1 text-sm text-zinc-500">Now serving {view.nowServing}</p>
          ) : null}
          {view.when === "today" && view.you.state === "waiting" ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {view.ahead != null ? (
                <span className="rounded-full bg-white/80 px-3 py-1 text-xs font-semibold text-zinc-700 ring-1 ring-zinc-200">
                  {view.ahead === 0 ? "No one ahead" : `${view.ahead} ahead`}
                </span>
              ) : null}
              {view.expectedAt ? (
                <span className="rounded-full bg-white/80 px-3 py-1 text-xs font-semibold text-zinc-700 ring-1 ring-zinc-200">
                  Around {view.expectedAt}
                </span>
              ) : null}
              {view.delayMinutes != null && view.delayMinutes > 0 ? (
                <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">
                  About {view.delayMinutes} min late
                </span>
              ) : null}
            </div>
          ) : null}
        </section>

        <section
          className="bmt-rise rounded-3xl border border-zinc-200/80 bg-white p-4 shadow-[0_16px_40px_-28px_rgba(24,24,27,0.4)]"
          style={{ animationDelay: "120ms" }}
        >
          <div className="mb-3 flex items-baseline justify-between">
            <h3 className="text-sm font-bold">Today's tokens</h3>
            <p className="text-[11px] text-zinc-400">
              {view.counts.waiting} waiting · {view.counts.done} done
            </p>
          </div>
          <div ref={stripRef} className="flex gap-2 overflow-x-auto pb-1">
            {view.tokens.map((token, index) => (
              <div
                key={`${token.token}-${token.time}`}
                data-you={token.you ? "true" : "false"}
                className={`w-[4.25rem] shrink-0 rounded-2xl px-2 py-3 text-center transition-transform ${tileClass(token.kind, token.you)} ${token.you ? "scale-105 shadow-md" : ""}`}
                style={{ animation: `bmt-rise 0.4s ease ${Math.min(index, 8) * 30}ms both` }}
              >
                <div className="text-lg font-black tabular-nums">{token.token}</div>
                <div className="text-[10px] font-medium opacity-80">{token.time}</div>
              </div>
            ))}
          </div>
        </section>

        <p className="px-1 pb-2 text-center text-[11px] text-zinc-400">
          {live ? "This page updates by itself." : "Checking for updates."}
        </p>
      </div>
    </main>
  );
}
