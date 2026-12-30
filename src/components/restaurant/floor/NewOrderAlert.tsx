// A pop-up on every staff screen and the kitchen screen when a guest orders
// from the table QR. Each login dismisses it for itself; the chime repeats
// until someone looks at it.

import { BellRing, Clock, Loader2, MessageCircle, Receipt, Volume2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
  listBillAlertsServerFn,
  listIdleTablesServerFn,
  listOrderAlertsServerFn,
  resolveIdleTableServerFn,
  setOrderStatusServerFn,
} from "../../../lib/restaurant-ops.server";

const IDLE_MINUTES_LABEL = "15 minutes";
import { formatMoney } from "../../../lib/restaurant-ops";
import { armSound, chime, setSound, soundOn, useFloorPoll } from "./floor-hooks";

type AlertOrder = Extract<
  Awaited<ReturnType<typeof listOrderAlertsServerFn>>,
  { ok: true }
>["orders"][number];

const SEEN_KEY = "bmt_order_alert_seen";

function readSeen(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]");
    return Array.isArray(raw) ? raw.map(String) : [];
  } catch {
    return [];
  }
}

function writeSeen(ids: string[]) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(ids.slice(-200)));
  } catch {
    /* private mode: the alert simply shows again after a reload */
  }
}

function minutesAgo(iso: string | null, now: number) {
  if (!iso) return "";
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  return minutes < 1 ? "just now" : `${minutes} min ago`;
}

export function NewOrderAlert({ onView }: { onView?: () => void }) {
  const [orders, setOrders] = useState<AlertOrder[]>([]);
  const [canAccept, setCanAccept] = useState(false);
  const [seen, setSeen] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [sound, setSoundState] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setSeen(readSeen());
    setSoundState(soundOn());
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await listOrderAlertsServerFn();
      if (!res.ok) return;
      setOrders(res.orders);
      setCanAccept(res.canAccept);
      setNow(Date.now());
    } catch {
      /* a missed poll is retried on the next tick */
    }
  }, []);
  useFloorPoll(load, 4000);

  const fresh = orders.filter((order) => !seen.includes(order.alertKey));

  useEffect(() => {
    if (fresh.length === 0) return;
    chime();
    const timer = window.setInterval(chime, 2000);
    return () => window.clearInterval(timer);
  }, [fresh.length]);

  function dismiss(ids: string[]) {
    const next = [...new Set([...seen, ...ids])];
    setSeen(next);
    writeSeen(next);
  }

  async function accept(order: AlertOrder) {
    setBusy(order.id);
    setError("");
    try {
      const res = await setOrderStatusServerFn({ data: { id: order.id, status: "accepted" } });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      dismiss([order.alertKey]);
      await load();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy("");
    }
  }

  if (fresh.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-[230] flex items-center justify-center bg-zinc-950/50 p-4"
      onPointerDown={armSound}
    >
      <div
        role="alertdialog"
        aria-labelledby="new-order-title"
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border-4 border-emerald-400 bg-white shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-emerald-100 bg-emerald-50 px-5 py-4">
          <span className="flex h-12 w-12 shrink-0 animate-pulse items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <BellRing className="h-6 w-6" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="new-order-title" className="text-lg font-bold text-zinc-900">
              {fresh.every((order) => order.added) ? (fresh.length === 1 ? "Items added" : `Items added to ${fresh.length} orders`) : fresh.length === 1 ? "New order" : `${fresh.length} new orders`}
            </h2>
            <p className="text-xs text-emerald-800">Placed by a guest from the table QR.</p>
          </div>
          {!sound ? (
            <button
              type="button"
              onClick={() => {
                armSound();
                setSound(true);
                setSoundState(true);
                chime();
              }}
              className="flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-emerald-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-emerald-800"
            >
              <Volume2 className="h-3.5 w-3.5" /> Sound
            </button>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {error ? (
            <p className="rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
              {error}
            </p>
          ) : null}
          {fresh.map((order) => (
            <article key={order.id} className="rounded-2xl border border-zinc-200 p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-base font-bold text-zinc-900">{order.tableName || "Table"}</p>
                  <p className="text-xs text-zinc-500">
                    #{order.orderNo}
                    {order.guestName ? ` · ${order.guestName}` : ""} · {minutesAgo(order.createdAt, now)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-bold text-zinc-900">{formatMoney(order.totalMinor, "INR")}</p>
                  <p
                    className={`text-[10px] font-bold uppercase ${
                      order.status === "placed" ? "text-amber-600" : "text-emerald-600"
                    }`}
                  >
                    {order.added ? "Added items" : order.status === "placed" ? "Needs accepting" : "Accepted"}
                  </p>
                </div>
              </div>
              <ul className="mt-2 space-y-0.5 border-t border-dashed border-zinc-200 pt-2 text-xs text-zinc-700">
                {order.lines.map((line, index) => (
                  <li key={index}>
                    <span className="font-semibold">{line.quantity} ×</span> {line.name}
                    {line.note ? <span className="block pl-5 text-[11px] text-amber-700">{line.note}</span> : null}
                  </li>
                ))}
              </ul>
              {order.kitchenNote ? (
                <p className="mt-2 rounded-xl bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800">
                  Note: {order.kitchenNote}
                </p>
              ) : null}
              <div className="mt-3 flex gap-2">
                {canAccept && order.status === "placed" ? (
                  <button
                    type="button"
                    disabled={busy !== ""}
                    onClick={() => void accept(order)}
                    className="flex-1 cursor-pointer rounded-full bg-emerald-600 py-2 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {busy === order.id ? "Accepting…" : "Accept order"}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => dismiss([order.alertKey])}
                  className="flex-1 cursor-pointer rounded-full border border-zinc-200 py-2 text-xs font-bold text-zinc-700"
                >
                  Got it
                </button>
              </div>
            </article>
          ))}
        </div>
        <div className="flex gap-2 border-t border-zinc-100 px-4 py-3">
          {onView ? (
            <button
              type="button"
              onClick={() => {
                dismiss(fresh.map((order) => order.alertKey));
                onView();
              }}
              className="flex-1 cursor-pointer rounded-full bg-zinc-950 py-2.5 text-xs font-bold text-white"
            >
              Open Live Orders
            </button>
          ) : null}
          {fresh.length > 1 ? (
            <button
              type="button"
              onClick={() => dismiss(fresh.map((order) => order.alertKey))}
              className="flex-1 cursor-pointer rounded-full border border-zinc-200 py-2.5 text-xs font-bold text-zinc-700"
            >
              Dismiss all
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

type BillAlertRow = Extract<
  Awaited<ReturnType<typeof listBillAlertsServerFn>>,
  { ok: true }
>["alerts"][number];

const BILL_SEEN_KEY = "bmt_bill_alert_seen";

function readBillSeen(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(BILL_SEEN_KEY) || "[]");
    return Array.isArray(raw) ? raw.map(String) : [];
  } catch {
    return [];
  }
}

function waLine(alert: BillAlertRow) {
  if (alert.waState === "accepted")
    return { text: `PDF sent on WhatsApp to ${alert.phone}`, tone: "bg-emerald-50 text-emerald-800" };
  if (alert.waState === "no_phone")
    return { text: "No WhatsApp number on this order. The guest saved the PDF.", tone: "bg-zinc-50 text-zinc-600" };
  if (alert.waState === "blocked")
    return {
      text: `WhatsApp was not sent to ${alert.phone}${alert.waDetail ? `: ${alert.waDetail}` : ""}.`,
      tone: "bg-violet-50 text-violet-800",
    };
  return {
    text: `WhatsApp to ${alert.phone || "the guest"} was not sent${alert.waDetail ? `: ${alert.waDetail}` : ""}.`,
    tone: "bg-amber-50 text-amber-800",
  };
}

/** A pop-up on staff screens when a guest generates their bill from the table. */
export function BillAlert({ onView }: { onView?: () => void }) {
  const [alerts, setAlerts] = useState<BillAlertRow[]>([]);
  const [currency, setCurrency] = useState("INR");
  const [seen, setSeen] = useState<string[]>([]);

  useEffect(() => {
    setSeen(readBillSeen());
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await listBillAlertsServerFn();
      if (!res.ok) return;
      setAlerts(res.alerts);
      setCurrency(res.currency);
    } catch {
      /* retried on the next tick */
    }
  }, []);
  useFloorPoll(load, 5000);

  const fresh = alerts.filter((alert) => !seen.includes(alert.id));

  useEffect(() => {
    if (fresh.length === 0) return;
    chime();
  }, [fresh.length]);

  function dismiss(ids: string[]) {
    const next = [...new Set([...seen, ...ids])].slice(-200);
    setSeen(next);
    try {
      localStorage.setItem(BILL_SEEN_KEY, JSON.stringify(next));
    } catch {
      /* shows again after a reload */
    }
  }

  if (fresh.length === 0) return null;

  return (
    <div className="fixed inset-0 z-[225] flex items-center justify-center bg-zinc-950/45 p-4" onPointerDown={armSound}>
      <div
        role="alertdialog"
        aria-labelledby="bill-alert-title"
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border-4 border-violet-300 bg-white shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-violet-100 bg-violet-50 px-5 py-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-violet-100 text-violet-700">
            <Receipt className="h-6 w-6" />
          </span>
          <div>
            <h2 id="bill-alert-title" className="text-lg font-bold text-zinc-900">
              {fresh.length > 1
                ? `${fresh.length} bills`
                : fresh[0].kind === "paid"
                  ? "Bill paid by the guest"
                  : "Bill generated"}
            </h2>
            <p className="text-xs text-violet-800">
              {fresh.every((alert) => alert.kind === "paid")
                ? "The guest tapped I have paid. The payment is recorded as collected."
                : "From the guest's table page."}
            </p>
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {fresh.map((alert) => {
            const wa = waLine(alert);
            return (
              <article key={alert.id} className="rounded-2xl border border-zinc-200 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-base font-bold text-zinc-900">
                      {alert.tableName || "Table"}
                      <span
                        className={`ml-2 rounded-full px-2 py-0.5 align-middle text-[10px] font-bold uppercase ${
                          alert.kind === "paid" ? "bg-emerald-50 text-emerald-700" : "bg-violet-50 text-violet-700"
                        }`}
                      >
                        {alert.kind === "paid" ? "Paid" : "Bill"}
                      </span>
                    </p>
                    <p className="text-xs text-zinc-500">
                      {alert.orderNos}
                      {alert.guestName ? ` · ${alert.guestName}` : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold text-zinc-900">{formatMoney(alert.totalMinor, currency)}</p>
                    <p className={`text-[10px] font-bold uppercase ${alert.dueMinor > 0 ? "text-rose-500" : "text-emerald-600"}`}>
                      {alert.dueMinor > 0 ? `${formatMoney(alert.dueMinor, currency)} to collect` : "Paid"}
                    </p>
                  </div>
                </div>
                <p className={`mt-2 flex items-start gap-1.5 rounded-xl px-2.5 py-2 text-[11px] font-semibold ${wa.tone}`}>
                  <MessageCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {wa.text}
                </p>
                <button
                  type="button"
                  onClick={() => dismiss([alert.id])}
                  className="mt-3 w-full cursor-pointer rounded-full border border-zinc-200 py-2 text-xs font-bold text-zinc-700"
                >
                  Got it
                </button>
              </article>
            );
          })}
        </div>
        {onView ? (
          <div className="border-t border-zinc-100 px-4 py-3">
            <button
              type="button"
              onClick={() => {
                dismiss(fresh.map((alert) => alert.id));
                onView();
              }}
              className="w-full cursor-pointer rounded-full bg-zinc-950 py-2.5 text-xs font-bold text-white"
            >
              Open Payments
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

type IdleTable = Extract<
  Awaited<ReturnType<typeof listIdleTablesServerFn>>,
  { ok: true }
>["tables"][number];

/**
 * A guest opened the table QR 15 minutes ago and has not ordered. Staff give
 * them more time, or free the table (which calls the next guest in line).
 */
export function IdleTableAlert() {
  const [tables, setTables] = useState<IdleTable[]>([]);
  const [busy, setBusy] = useState<Record<string, "wait" | "free">>({});
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await listIdleTablesServerFn();
      if (res.ok) setTables(res.tables);
    } catch {
      /* retried on the next tick */
    }
  }, []);
  useFloorPoll(load, 30000);

  useEffect(() => {
    if (tables.length === 0) return;
    chime();
  }, [tables.length]);

  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(""), 3500);
    return () => window.clearTimeout(timer);
  }, [done]);

  async function act(table: IdleTable, action: "wait" | "free") {
    setBusy((current) => ({ ...current, [table.id]: action }));
    setError("");
    try {
      const res = await resolveIdleTableServerFn({ data: { id: table.id, action } });
      if (!res.ok) setError(res.error);
      else {
        setTables((current) => current.filter((row) => row.id !== table.id));
        setDone(
          action === "wait"
            ? `${table.name}: the guest gets 10 more minutes.`
            : res.called
              ? `${table.name} is available. The next guest in line was called.`
              : `${table.name} is available.`,
        );
      }
    } catch {
      setError("That did not reach the server. Try again.");
    } finally {
      setBusy((current) => {
        const next = { ...current };
        delete next[table.id];
        return next;
      });
    }
  }

  if (tables.length === 0) {
    return done ? (
      <div
        role="status"
        className="fixed bottom-6 left-1/2 z-[226] -translate-x-1/2 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 shadow-lg"
      >
        {done}
      </div>
    ) : null;
  }

  return (
    <div className="fixed inset-0 z-[224] flex items-center justify-center bg-zinc-950/45 p-4" onPointerDown={armSound}>
      <div
        role="alertdialog"
        aria-labelledby="idle-table-title"
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border-4 border-amber-300 bg-white shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-amber-100 bg-amber-50 px-5 py-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
            <Clock className="h-5 w-5" />
          </span>
          <div>
            <h2 id="idle-table-title" className="text-base font-bold text-zinc-900">
              {tables.length === 1 ? "No order from this table" : `No order from ${tables.length} tables`}
            </h2>
            <p className="text-xs text-amber-800">
              A guest opened the table QR {IDLE_MINUTES_LABEL} ago and has not ordered. They may have left.
            </p>
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
          {error ? (
            <p className="rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
              {error}
            </p>
          ) : null}
          {tables.map((table) => {
            const working = busy[table.id];
            return (
              <article key={table.id} className="rounded-2xl border border-zinc-200 p-3">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-sm font-bold text-zinc-900">
                    {table.name}
                    {table.area ? <span className="ml-1.5 text-xs font-medium text-zinc-500">{table.area}</span> : null}
                  </p>
                  <span className="text-[11px] font-semibold text-amber-700">{table.idleMinutes} min, no order</span>
                </div>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    disabled={Boolean(working)}
                    onClick={() => void act(table, "wait")}
                    className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-zinc-200 py-2 text-xs font-bold text-zinc-700 disabled:opacity-50"
                  >
                    {working === "wait" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    Wait 10 more min
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(working)}
                    onClick={() => void act(table, "free")}
                    className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-emerald-600 py-2 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {working === "free" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    Mark available
                  </button>
                </div>
              </article>
            );
          })}
          <p className="text-[11px] text-zinc-500">
            Mark available frees the table and calls the next guest in the waiting line.
          </p>
        </div>
      </div>
    </div>
  );
}
