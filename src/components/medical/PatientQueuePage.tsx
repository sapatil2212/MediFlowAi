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
      <main className="mx-auto flex min-h-screen max-w-[28rem] flex-col justify-center px-5 text-center">
        <h1 className="text-2xl font-black text-zinc-950">Link not available</h1>
        <p className="mt-2 text-sm text-zinc-500">{error}</p>
      </main>
    );
  }
  if (!view) return <main className="min-h-screen bg-zinc-50" />;

  return (
    <main className="mx-auto min-h-screen max-w-[28rem] bg-zinc-50 px-5 py-8 text-zinc-950">
      <p className="text-xs font-bold uppercase tracking-[0.2em] text-zinc-400">
        {view.clinicName}
      </p>
      <h1 className="mt-1 text-xl font-bold">{view.doctorName}</h1>
      {view.specialization && <p className="text-sm text-zinc-500">{view.specialization}</p>}
      <p className="mt-4 text-sm text-zinc-500">{view.maskedName}</p>
      <p className="mt-2 text-7xl font-black leading-none">{view.you.token ?? "—"}</p>
      <p className="mt-2 text-sm text-zinc-600">
        {view.date} · {view.you.time}
        {view.you.end ? `–${view.you.end}` : ""}
      </p>
      <h2 className="mt-6 text-lg font-semibold">{view.headline}</h2>
      {view.when === "today" && view.you.state === "waiting" && (
        <div className="mt-3 space-y-1 text-sm text-zinc-600">
          {view.ahead != null && (
            <p>{view.ahead === 0 ? "No one ahead of you." : `${view.ahead} ahead of you.`}</p>
          )}
          {view.expectedAt && <p>Expected around {view.expectedAt}.</p>}
          {view.delayMinutes != null && view.delayMinutes > 0 && (
            <p>Running about {view.delayMinutes} min late.</p>
          )}
        </div>
      )}
      <div ref={stripRef} className="mt-8 flex gap-2 overflow-x-auto pb-2">
        {view.tokens.map((token) => (
          <div
            key={`${token.token}-${token.time}`}
            data-you={token.you ? "true" : "false"}
            className={`w-16 shrink-0 rounded-2xl px-2 py-3 text-center ${tileClass(token.kind, token.you)}`}
          >
            <div className="text-lg font-black">{token.token}</div>
            <div className="text-[10px]">{token.time}</div>
          </div>
        ))}
      </div>
      <p className="mt-6 text-xs text-zinc-400">
        {live ? "This page updates by itself." : "Checking for updates."}
      </p>
    </main>
  );
}
