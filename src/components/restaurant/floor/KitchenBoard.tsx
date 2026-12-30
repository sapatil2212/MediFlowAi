import {
  BellRing,
  Check,
  ChefHat,
  Clock,
  Copy,
  ExternalLink,
  Flame,
  Maximize,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  listFloorOrdersServerFn,
  setOrderDelayServerFn,
  setOrderStatusServerFn,
  getRestaurantMarkServerFn,
} from "../../../lib/restaurant-ops.server";
import {
  ageTone,
  floorAllows,
  formatAge,
  kitchenLane,
  type OrderStatus,
} from "../../../lib/restaurant-ops";
import { cn } from "../../../lib/utils";
import { armSound, chime, setSound, slugify, soundOn, useFloorPoll, useNow } from "./floor-hooks";

type Ticket = {
  id: string;
  orderNo: number;
  tableName: string;
  status: OrderStatus;
  kitchenNote: string;
  delayMinutes: number | null;
  createdAt: string | null;
  lines: { quantity: number; name: string; diet: string; note: string; batch?: number }[];
};
type Lane = "all" | "new" | "preparing" | "ready";

const LANES: { id: Lane; label: string; tone: string }[] = [
  { id: "all", label: "All", tone: "border-brand/20 bg-brand/10 text-brand" },
  { id: "new", label: "New", tone: "border-sky-200 bg-sky-50 text-sky-700" },
  { id: "preparing", label: "Cooking", tone: "border-amber-200 bg-amber-50 text-amber-700" },
  { id: "ready", label: "Ready", tone: "border-emerald-200 bg-emerald-50 text-emerald-700" },
];

/** What the main button does for an order in each lane. */
const NEXT = {
  new: {
    status: "preparing",
    label: "Start cooking",
    className: "bg-sky-100 text-sky-800 hover:bg-sky-200",
  },
  preparing: {
    status: "ready",
    label: "Ready",
    className: "bg-amber-100 text-amber-800 hover:bg-amber-200",
  },
  ready: {
    status: "served",
    label: "Completed",
    className: "bg-emerald-100 text-emerald-800 hover:bg-emerald-200",
  },
} as const;

const REJECT_REASONS = ["Item sold out", "Kitchen closed", "Duplicate order"];

export function KitchenBoard({ role, fullScreen }: { role?: string; fullScreen?: boolean }) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [restaurant, setRestaurant] = useState("");
  const [logo, setLogo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lane, setLane] = useState<Lane>("all");
  const [sound, setSoundState] = useState(false);
  const [rejecting, setRejecting] = useState<Ticket | null>(null);
  const [reason, setReason] = useState("");
  const [delaying, setDelaying] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const seen = useRef<Set<string> | null>(null);
  const now = useNow(15000);
  // The full screen page has no role of its own; the server still checks every write.
  const canWrite = role ? floorAllows(role, "orders.write") : true;

  useEffect(() => setSoundState(soundOn()), []);
  useEffect(() => {
    void getRestaurantMarkServerFn()
      .then((res) => {
        if (res.ok && res.logo) setLogo(res.logo);
      })
      .catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    const res = await listFloorOrdersServerFn({ data: { view: "active", search: "" } });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    setRestaurant(res.restaurantName);
    const cooking = (res.orders as Ticket[]).filter((order) => kitchenLane(order.status));
    if (
      seen.current &&
      cooking.some((order) => order.status === "placed" && !seen.current!.has(order.id))
    )
      chime();
    seen.current = new Set(cooking.map((order) => order.id));
    setTickets(cooking);
  }, []);
  useFloorPoll(load, 5000);

  async function act(write: () => Promise<{ ok: boolean; error?: string }>) {
    try {
      const res = await write();
      if (!res.ok) setError(res.error ?? "That did not work");
    } catch {
      setError("Could not reach the server");
    }
    await load();
  }

  const shown = tickets.filter((order) => lane === "all" || kitchenLane(order.status) === lane);
  // One box per table, oldest waiting first (orders arrive oldest first).
  const tables = new Map<string, Ticket[]>();
  for (const order of shown) {
    tables.set(order.tableName, [...(tables.get(order.tableName) ?? []), order]);
  }
  const url = restaurant ? `/kitchen/${slugify(restaurant)}` : "";

  return (
    <section
      onPointerDown={armSound}
      className={cn(
        "space-y-4 bg-slate-50 p-4 text-zinc-800",
        fullScreen ? "min-h-screen" : "rounded-3xl border border-zinc-200",
      )}
    >
      <header className="flex flex-wrap items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-2xl bg-brand/10 text-brand">
          {logo ? (
            <img src={logo} alt="" className="h-full w-full object-contain" />
          ) : (
            <ChefHat className="h-5 w-5" />
          )}
        </span>
        <div className="mr-auto">
          <h1 className="text-base font-bold">{restaurant || "Kitchen"}</h1>
          <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            {url ? `Live at ${url}` : "New orders appear here as soon as a guest places them"}
          </p>
        </div>
        {!fullScreen && url ? (
          <>
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 rounded-full bg-brand px-3.5 py-2 text-xs font-bold text-white hover:bg-brand/90"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open live screen
            </a>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(window.location.origin + url);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 2000);
              }}
              className="flex cursor-pointer items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3.5 py-2 text-xs font-bold text-zinc-600"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy link"}
            </button>
          </>
        ) : null}
        <button
          type="button"
          onClick={() => {
            armSound();
            setSound(!sound);
            setSoundState(!sound);
          }}
          className="flex cursor-pointer items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3.5 py-2 text-xs font-bold text-zinc-600"
        >
          {sound ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          Sound {sound ? "on" : "off"}
        </button>
        <button
          type="button"
          aria-label="Full screen"
          onClick={() => {
            if (document.fullscreenElement) void document.exitFullscreen();
            else
              void document.documentElement
                .requestFullscreen()
                .catch(() => setError("The browser refused full screen."));
          }}
          className="cursor-pointer rounded-full border border-zinc-200 bg-white p-2 text-zinc-600"
        >
          <Maximize className="h-3.5 w-3.5" />
        </button>
      </header>

      <div className="flex flex-wrap gap-2">
        {LANES.map((item) => {
          const count = tickets.filter(
            (order) => item.id === "all" || kitchenLane(order.status) === item.id,
          ).length;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setLane(item.id)}
              className={cn(
                "cursor-pointer rounded-full border px-4 py-1.5 text-xs font-bold",
                lane === item.id ? item.tone : "border-zinc-200 bg-white text-zinc-500",
              )}
            >
              {item.label} · {count}
            </button>
          );
        })}
      </div>

      {error ? (
        <p className="rounded-2xl border border-rose-100 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
          {error}
          {/sign in/i.test(error) ? (
            <a href="/login" className="ml-2 underline">
              Sign in
            </a>
          ) : null}
        </p>
      ) : null}

      {tables.size === 0 ? (
        <div className="py-20 text-center text-zinc-400">
          <Flame className="mx-auto h-8 w-8" />
          <p className="mt-2 text-sm font-semibold">No orders waiting.</p>
        </div>
      ) : (
        <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          <AnimatePresence>
            {[...tables].map(([table, orders]) => (
              <motion.article
                key={table}
                layout
                initial={{ opacity: 0, scale: 0.92, y: 16 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.92 }}
                className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xs"
              >
                <header className="flex items-center justify-between bg-brand/5 px-4 py-3">
                  <h2 className="text-xl font-bold">{table}</h2>
                  <span className="text-[11px] font-bold text-zinc-500">
                    {orders.length} order{orders.length > 1 ? "s" : ""}
                  </span>
                </header>
                {orders.map((order) => {
                  const step = kitchenLane(order.status)!;
                  const age = order.createdAt ? now - new Date(order.createdAt).getTime() : 0;
                  const tone = ageTone(Math.max(0, age));
                  return (
                    <div key={order.id} className="space-y-2 border-t border-zinc-100 p-4">
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span className="flex items-center gap-1.5">
                          {step === "new" ? (
                            <BellRing className="h-3.5 w-3.5 animate-bounce text-sky-600" />
                          ) : null}
                          #{order.orderNo}
                        </span>
                        <span
                          className={cn(
                            "flex items-center gap-1 rounded-full px-2 py-0.5",
                            tone === "red"
                              ? "bg-rose-50 text-rose-600"
                              : tone === "amber"
                                ? "bg-amber-50 text-amber-700"
                                : "bg-zinc-100 text-zinc-600",
                          )}
                        >
                          <Clock className="h-3 w-3" /> {formatAge(Math.max(0, age))}
                        </span>
                      </div>
                      <ul className="space-y-1">
                        {order.lines.map((line, index) => (
                          <li key={index} className="flex gap-2 text-sm font-semibold">
                            <span className="w-7 shrink-0 font-bold">{line.quantity}×</span>
                            <span>
                              {line.batch ? (
                                <span className="mr-1.5 rounded-full bg-emerald-100 px-1.5 py-0.5 align-middle text-[9px] font-bold uppercase text-emerald-700">
                                  Added
                                </span>
                              ) : null}
                              {line.name}
                              {line.note ? (
                                <span className="block text-xs font-medium text-amber-700">
                                  {line.note}
                                </span>
                              ) : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                      {order.kitchenNote ? (
                        <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                          {order.kitchenNote}
                        </p>
                      ) : null}
                      {order.delayMinutes ? (
                        <p className="text-xs font-bold text-orange-600">
                          Guest told: {order.delayMinutes} min late
                        </p>
                      ) : null}
                      {canWrite ? (
                        <>
                          <div className="flex gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                void act(() =>
                                  setOrderStatusServerFn({
                                    data: { id: order.id, status: NEXT[step].status, reason: "" },
                                  }),
                                )
                              }
                              className={cn(
                                "flex-1 cursor-pointer rounded-xl py-2.5 text-xs font-bold",
                                NEXT[step].className,
                              )}
                            >
                              {NEXT[step].label}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDelaying(delaying === order.id ? null : order.id)}
                              className="cursor-pointer rounded-xl border border-orange-200 px-3 text-xs font-bold text-orange-600"
                            >
                              Delay
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReason("");
                                setRejecting(order);
                              }}
                              className="cursor-pointer rounded-xl border border-rose-200 px-3 text-xs font-bold text-rose-600"
                            >
                              Reject
                            </button>
                          </div>
                          {delaying === order.id ? (
                            <div className="flex gap-1.5">
                              {[5, 10, 15, 30, 0].map((minutes) => (
                                <button
                                  key={minutes}
                                  type="button"
                                  onClick={() => {
                                    setDelaying(null);
                                    void act(() =>
                                      setOrderDelayServerFn({ data: { id: order.id, minutes } }),
                                    );
                                  }}
                                  className="flex-1 cursor-pointer rounded-lg bg-orange-50 py-1.5 text-xs font-bold text-orange-700"
                                >
                                  {minutes ? `+${minutes}m` : "Clear"}
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  );
                })}
              </motion.article>
            ))}
          </AnimatePresence>
        </div>
      )}

      {rejecting ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-zinc-900/30 p-4">
          <form
            className="w-full max-w-sm space-y-3 rounded-3xl bg-white p-5 text-zinc-800 shadow-lg"
            onSubmit={(event) => {
              event.preventDefault();
              const id = rejecting.id;
              setRejecting(null);
              void act(() => setOrderStatusServerFn({ data: { id, status: "cancelled", reason } }));
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">
                Reject #{rejecting.orderNo} · {rejecting.tableName}
              </h3>
              <button type="button" aria-label="Close" onClick={() => setRejecting(null)}>
                <X className="h-4 w-4 text-zinc-400" />
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {REJECT_REASONS.map((text) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => setReason(text)}
                  className="cursor-pointer rounded-full border border-zinc-200 px-3 py-1 text-xs font-semibold"
                >
                  {text}
                </button>
              ))}
            </div>
            <textarea
              required
              rows={3}
              maxLength={300}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Remark shown to the guest"
              className="w-full rounded-2xl border border-zinc-200 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              className="w-full cursor-pointer rounded-full border border-rose-200 bg-rose-50 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
            >
              Reject order
            </button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
