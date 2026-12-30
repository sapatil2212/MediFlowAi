import { useEffect, useState } from "react";

import { getPublicWaitPageServerFn, joinWaitLineServerFn } from "../../../lib/restaurant-wait.server";

export function GuestWait({ slug }: { slug: string }) {
  const [page, setPage] = useState<Awaited<ReturnType<typeof getPublicWaitPageServerFn>> | null>(null);
  const [mode, setMode] = useState<"random" | "custom">("random");
  const [tableId, setTableId] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [dob, setDob] = useState("");
  const [party, setParty] = useState(2);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState<null | { tokenNo: number; trackUrl: string; whatsapp: string }>(null);

  useEffect(() => {
    void getPublicWaitPageServerFn({ data: { slug } }).then(setPage);
  }, [slug]);

  if (!page) return <main className="p-8 text-sm">Loading…</main>;
  if (!page.ok) return <main className="p-8 text-sm">{page.error}</main>;
  if (ticket) {
    return (
      <main className="mx-auto min-h-screen max-w-md bg-slate-50 px-5 py-10 text-center">
        <p className="text-xs font-semibold uppercase tracking-widest text-brand">{page.name}</p>
        <p className="mt-6 text-sm text-zinc-500">Your queue number</p>
        <p className="text-6xl font-black text-zinc-950">{ticket.tokenNo}</p>
        <a href={ticket.trackUrl} className="mt-6 inline-block text-sm font-semibold text-brand underline">
          Follow the line
        </a>
        <p className="mt-3 text-xs text-zinc-500">
          {ticket.whatsapp === "accepted"
            ? "WhatsApp accepted the queue message."
            : ticket.whatsapp === "pending"
              ? "The WhatsApp template is still with Meta. Your number is saved and the screen shows you now."
              : "WhatsApp did not accept the message. Your number is on the screen."}
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-screen max-w-md bg-slate-50 px-5 py-8">
      <p className="text-xs font-semibold uppercase tracking-widest text-brand">{page.name}</p>
      <h1 className="mt-2 text-2xl font-black text-zinc-950">Join the waiting line</h1>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => {
            setMode("random");
            setTableId("");
          }}
          className={`rounded-2xl border px-3 py-3 text-sm font-semibold ${mode === "random" ? "border-zinc-950 bg-zinc-950 text-white" : "bg-white"}`}
        >
          Any free table
        </button>
        <button
          type="button"
          onClick={() => setMode("custom")}
          className={`rounded-2xl border px-3 py-3 text-sm font-semibold ${mode === "custom" ? "border-zinc-950 bg-zinc-950 text-white" : "bg-white"}`}
        >
          Choose a table
        </button>
      </div>
      {mode === "custom" ? (
        <div className="mt-4 grid grid-cols-2 gap-2">
          {page.tables.map((table) => {
            const busyTable = table.status === "occupied";
            return (
              <button
                key={table.id}
                type="button"
                disabled={busyTable}
                onClick={() => setTableId(table.id)}
                className={`rounded-2xl border px-3 py-3 text-left ${tableId === table.id ? "border-zinc-950 bg-zinc-950 text-white" : "bg-white"} disabled:opacity-40`}
              >
                <span className="block text-sm font-bold">{table.name}</span>
                <span className="text-[11px] capitalize">
                  {table.seats} seats · {table.status}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      <form
        className="mt-4 space-y-2"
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
          className="w-full rounded-full border bg-white px-4 py-2 text-sm"
        />
        <input
          required
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          placeholder="WhatsApp number"
          className="w-full rounded-full border bg-white px-4 py-2 text-sm"
        />
        <input
          type="date"
          value={dob}
          onChange={(event) => setDob(event.target.value)}
          aria-label="Date of birth"
          className="w-full rounded-full border bg-white px-4 py-2 text-sm"
        />
        <label className="flex items-center justify-between rounded-full border bg-white px-4 py-2 text-sm">
          Party size
          <input
            type="number"
            min={1}
            max={20}
            value={party}
            onChange={(event) => setParty(Number(event.target.value) || 1)}
            className="w-16 text-right"
          />
        </label>
        {error ? <p className="text-xs font-semibold text-red-600">{error}</p> : null}
        <button
          type="submit"
          disabled={busy || (mode === "custom" && !tableId)}
          className="w-full rounded-full bg-zinc-950 py-3 text-sm font-semibold text-white disabled:opacity-40"
        >
          {busy ? "Joining…" : "Get my queue number"}
        </button>
      </form>
    </main>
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
