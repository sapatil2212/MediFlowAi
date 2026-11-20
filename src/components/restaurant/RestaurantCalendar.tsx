// ─────────────────────────────────────────────────────────────────────────────
// RestaurantCalendar — the restaurant dashboard's Calendar tab, laid out like
// the healthcare dashboards' calendar: Month / Week / Day views, previous /
// next / today navigation, a status legend and one card per reservation.
//
// Each card shows the time the table is actually held: from the booked slot to
// slot + hold (e.g. 8:00 – 8:30 PM), never the earlier slots a new booking
// could not start in.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertCircle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Phone,
  Users,
  Utensils,
  X,
} from "lucide-react";
import { getRestaurantCalendarBookingsServerFn } from "../../lib/restaurant";
import { cn } from "../../lib/utils";

export interface CalendarBooking {
  id: string;
  guestName: string;
  guestPhone: string;
  partySize: number | null;
  date: string;
  slotLabel: string;
  startMinutes: number;
  turnTimeMinutes: number | null;
  tableName: string;
  area: string | null;
  status: string;
  tokenNo: number | null;
  specialRequests: string;
}

type View = "month" | "week" | "day";

const STATUS_STYLES: Record<string, { card: string; dot: string }> = {
  Pending: { card: "bg-sky-50 text-sky-800 border-sky-200", dot: "bg-sky-500" },
  Confirmed: { card: "bg-teal-50 text-teal-800 border-brand/20", dot: "bg-brand" },
  Seated: { card: "bg-indigo-50 text-indigo-800 border-indigo-200", dot: "bg-indigo-500" },
  Completed: { card: "bg-zinc-100 text-zinc-800 border-zinc-200", dot: "bg-zinc-500" },
  Cancelled: { card: "bg-red-50 text-red-800 border-red-200", dot: "bg-red-500" },
  "No Show": { card: "bg-amber-50 text-amber-800 border-amber-200", dot: "bg-amber-500" },
};
const styleOf = (status: string) =>
  STATUS_STYLES[status] ?? { card: "bg-zinc-50 text-zinc-800 border-zinc-200", dot: "bg-zinc-400" };

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + n);
  return copy;
};
const startOfWeek = (d: Date) =>
  addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -d.getDay());

/** 1200 → "8:00 PM" (wraps past midnight). */
function clockLabel(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${pad(m % 60)} ${h24 < 12 ? "AM" : "PM"}`;
}

function hourLabel(hour: number): string {
  if (hour === 0) return "12am";
  if (hour === 12) return "12pm";
  return hour > 12 ? `${hour - 12}pm` : `${hour}am`;
}

/** "8:00 PM – 8:30 PM": the time the table is held. */
function heldRange(b: CalendarBooking, fallbackHold: number): string {
  const hold = b.turnTimeMinutes && b.turnTimeMinutes > 0 ? b.turnTimeMinutes : fallbackHold;
  return `${clockLabel(b.startMinutes)} – ${clockLabel(b.startMinutes + hold)}`;
}

function rangeFor(view: View, cursor: Date): { from: Date; to: Date } {
  if (view === "day") return { from: cursor, to: cursor };
  if (view === "week") {
    const from = startOfWeek(cursor);
    return { from, to: addDays(from, 6) };
  }
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const from = startOfWeek(first);
  return { from, to: addDays(from, 41) };
}

export function RestaurantCalendar({
  /** Extra content under the Day view (e.g. the table occupancy grid). */
  renderDayFooter,
}: {
  renderDayFooter?: (date: string) => ReactNode;
}) {
  const [view, setView] = useState<View>("week");
  const [cursor, setCursor] = useState<Date>(() => new Date());
  const [bookings, setBookings] = useState<CalendarBooking[]>([]);
  const [hold, setHold] = useState(30);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showReleased, setShowReleased] = useState(false);
  const [selected, setSelected] = useState<CalendarBooking | null>(null);

  const { from, to } = useMemo(() => rangeFor(view, cursor), [view, cursor]);
  const fromStr = iso(from);
  const toStr = iso(to);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getRestaurantCalendarBookingsServerFn({ data: { dateFrom: fromStr, dateTo: toStr } })
      .then((res: any) => {
        if (cancelled) return;
        setBookings((res?.rows ?? []) as CalendarBooking[]);
        if (Number(res?.slotInterval) > 0) setHold(Number(res.slotInterval));
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || "Could not load the calendar");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fromStr, toStr]);

  const visible = useMemo(
    () =>
      bookings.filter((b) => showReleased || (b.status !== "Cancelled" && b.status !== "No Show")),
    [bookings, showReleased],
  );
  const byDate = useMemo(() => {
    const map = new Map<string, CalendarBooking[]>();
    for (const b of visible) map.set(b.date, [...(map.get(b.date) ?? []), b]);
    for (const list of map.values()) list.sort((a, b) => a.startMinutes - b.startMinutes);
    return map;
  }, [visible]);

  const todayStr = iso(new Date());
  const step = (dir: 1 | -1) =>
    setCursor((prev) => {
      if (view === "month") return new Date(prev.getFullYear(), prev.getMonth() + dir, 1);
      return addDays(prev, view === "week" ? 7 * dir : dir);
    });

  const title =
    view === "month"
      ? cursor.toLocaleDateString("en-US", { month: "long", year: "numeric" })
      : view === "week"
        ? `${from.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${to.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
        : cursor.toLocaleDateString("en-US", {
            weekday: "long",
            month: "short",
            day: "numeric",
            year: "numeric",
          });

  /** Hour rows: 8 AM – 11 PM by default, widened to fit every visible booking. */
  const hoursFor = (dates: string[]) => {
    let min = 8;
    let max = 23;
    for (const d of dates) {
      for (const b of byDate.get(d) ?? []) {
        min = Math.min(min, Math.floor(b.startMinutes / 60));
        max = Math.max(max, Math.floor(b.startMinutes / 60));
      }
    }
    return Array.from({ length: max - min + 1 }, (_, i) => i + min);
  };

  const card = (b: CalendarBooking, compact: boolean) => {
    const s = styleOf(b.status);
    return (
      <button
        key={b.id}
        type="button"
        onClick={() => setSelected(b)}
        title={`${b.guestName} · ${heldRange(b, hold)} · ${b.tableName || "No table"}`}
        className={cn(
          "w-full flex-1 rounded-xl border border-l-[4px] p-2 text-left transition-all hover:brightness-95 cursor-pointer",
          s.card,
        )}
      >
        <div className="flex items-center justify-between gap-1">
          <div className="flex min-w-0 items-center gap-1">
            <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", s.dot)} />
            <span
              className={cn(
                "truncate font-black text-zinc-800",
                compact ? "text-[10px]" : "text-xs",
              )}
            >
              {b.guestName}
            </span>
          </div>
          {b.tokenNo != null && (
            <span className="shrink-0 rounded border border-brand/15 bg-brand/5 px-1 text-[8px] font-black text-brand">
              #{b.tokenNo}
            </span>
          )}
        </div>
        <div className="mt-1 flex flex-wrap gap-1 text-[8px] font-bold uppercase leading-none text-zinc-500">
          <span>{heldRange(b, hold)}</span>
          <span>•</span>
          <span>{b.partySize ?? "?"} guests</span>
        </div>
        <p className="mt-1 truncate text-[9px] font-semibold text-zinc-600">
          {b.tableName || "No table"}
          {b.area ? ` · ${b.area}` : ""}
        </p>
        {!compact && b.specialRequests && (
          <p className="mt-1 truncate text-[9px] italic text-zinc-500">{b.specialRequests}</p>
        )}
      </button>
    );
  };

  const timeGrid = (dates: Date[]) => {
    const dateStrs = dates.map(iso);
    const hours = hoursFor(dateStrs);
    const cols = dates.length === 1 ? "grid-cols-5" : "grid-cols-8";
    return (
      <div
        className={cn(
          "select-none overflow-hidden rounded-3xl border border-zinc-200 bg-white text-xs",
          dates.length === 1 ? "mx-auto max-w-2xl" : "min-w-[800px]",
        )}
      >
        <div
          className={cn(
            "grid h-12 items-center border-b border-zinc-150 bg-zinc-50 text-center text-[10px] font-bold uppercase tracking-wider text-zinc-650",
            cols,
          )}
        >
          <div className="flex h-full items-center justify-center border-r border-zinc-150 font-extrabold text-zinc-400">
            Time
          </div>
          {dates.map((d) => (
            <div
              key={iso(d)}
              className={cn(
                "flex h-full flex-col justify-center border-r border-zinc-150 last:border-0",
                dates.length === 1 && "col-span-4",
                iso(d) === todayStr && "bg-brand/5 text-brand",
              )}
            >
              <span>
                {d.toLocaleDateString("en-US", { weekday: dates.length === 1 ? "long" : "short" })}
              </span>
              <span className="mt-0.5 text-[9px] font-bold text-zinc-400">
                {d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              </span>
            </div>
          ))}
        </div>
        <div className="divide-y divide-zinc-150">
          {hours.map((hour) => (
            <div key={hour} className={cn("relative grid min-h-[64px] items-stretch", cols)}>
              <div className="flex items-center justify-center border-r border-zinc-150 bg-zinc-50 text-[10px] font-bold uppercase text-zinc-400">
                {hourLabel(hour)}
              </div>
              {dates.map((d) => {
                const inHour = (byDate.get(iso(d)) ?? []).filter(
                  (b) => Math.floor(b.startMinutes / 60) === hour,
                );
                return (
                  <div
                    key={iso(d)}
                    className={cn(
                      "flex min-h-[64px] gap-1.5 overflow-hidden border-r border-zinc-150 p-1 last:border-0",
                      dates.length === 1 && "col-span-4 flex-col",
                      iso(d) === todayStr && dates.length > 1 && "bg-zinc-50/20",
                    )}
                  >
                    {inHour.map((b) => card(b, dates.length > 1))}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const monthGrid = () => {
    const days = Array.from({ length: 42 }, (_, i) => addDays(from, i));
    return (
      <div className="min-w-[700px] select-none overflow-hidden rounded-3xl border border-zinc-200 bg-white text-xs">
        <div className="grid h-10 grid-cols-7 items-center border-b border-zinc-150 bg-zinc-50 text-center text-[10px] font-bold uppercase tracking-wider">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div
              key={d}
              className="flex h-full items-center justify-center border-r border-zinc-150 font-extrabold text-zinc-400 last:border-0"
            >
              {d}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 divide-x divide-y divide-zinc-150">
          {days.map((d) => {
            const key = iso(d);
            const list = byDate.get(key) ?? [];
            const inMonth = d.getMonth() === cursor.getMonth();
            const guests = list.reduce((sum, b) => sum + (b.partySize ?? 0), 0);
            return (
              <div
                key={key}
                className={cn(
                  "flex min-h-[104px] flex-col p-2 text-left",
                  inMonth ? "bg-white" : "bg-zinc-50/30 text-zinc-400",
                  key === todayStr && "bg-brand/5",
                )}
              >
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      setCursor(d);
                      setView("day");
                    }}
                    title="Open this day"
                    className={cn(
                      "flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold cursor-pointer",
                      key === todayStr
                        ? "bg-black text-white"
                        : inMonth
                          ? "text-zinc-800 hover:bg-zinc-100"
                          : "text-zinc-400",
                    )}
                  >
                    {d.getDate()}
                  </button>
                  {list.length > 0 && (
                    <span
                      className="rounded-full border border-brand/10 bg-brand/5 px-1.5 text-[9px] font-black text-brand"
                      title={`${guests} guests`}
                    >
                      {list.length}
                    </span>
                  )}
                </div>
                <div className="mt-2 flex flex-1 flex-col justify-end space-y-1">
                  {list.slice(0, 3).map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setSelected(b)}
                      className="flex w-full items-center gap-1 truncate rounded-md px-1 py-0.5 text-left text-[9px] font-bold text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                    >
                      <span
                        className={cn("h-1.5 w-1.5 shrink-0 rounded-full", styleOf(b.status).dot)}
                      />
                      <span className="shrink-0 text-zinc-400">{clockLabel(b.startMinutes)}</span>
                      <span className="truncate">{b.guestName}</span>
                    </button>
                  ))}
                  {list.length > 3 && (
                    <button
                      type="button"
                      onClick={() => {
                        setCursor(d);
                        setView("day");
                      }}
                      className="text-left text-[9px] font-bold text-brand hover:underline cursor-pointer"
                    >
                      +{list.length - 3} more
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header + legend */}
      <div className="flex flex-col justify-between gap-4 rounded-3xl border border-zinc-200/50 bg-white p-6 sm:flex-row sm:items-center">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <div className="rounded-xl border border-brand/10 bg-brand/10 p-2 text-brand">
              <CalendarDays className="h-4 w-4" />
            </div>
            <h3 className="text-base font-extrabold leading-none text-zinc-900">
              Reservation Calendar
            </h3>
          </div>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
            Click a reservation to view details • times show when the table is held
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3.5 text-[10px] font-bold">
          {Object.entries(STATUS_STYLES).map(([label, s]) => (
            <div key={label} className="flex items-center gap-1.5">
              <span className={cn("h-2.5 w-2.5 rounded-full", s.dot)} />
              <span className="text-zinc-500">{label}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-6 rounded-3xl border border-zinc-200 bg-white p-6">
        {/* Controls */}
        <div className="flex flex-col items-center justify-between gap-4 border-b border-zinc-100 pb-4 sm:flex-row">
          <div className="flex items-center gap-2.5">
            <div className="inline-flex rounded-full border border-zinc-200 bg-zinc-50 p-0.5">
              <button
                type="button"
                onClick={() => step(-1)}
                aria-label="Previous"
                className="rounded-full p-1.5 text-zinc-600 transition-all hover:bg-white cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                aria-label="Next"
                className="rounded-full p-1.5 text-zinc-600 transition-all hover:bg-white cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setCursor(new Date())}
              className="rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs font-bold transition-all hover:bg-zinc-50 cursor-pointer"
            >
              today
            </button>
            {loading && <Loader2 className="h-4 w-4 animate-spin text-zinc-300" />}
          </div>

          <h4 className="text-sm font-extrabold text-zinc-800 md:text-base">{title}</h4>

          <div className="flex items-center gap-3">
            <label className="flex cursor-pointer items-center gap-1.5 text-[10px] font-bold text-zinc-500">
              <input
                type="checkbox"
                checked={showReleased}
                onChange={(e) => setShowReleased(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-zinc-300"
              />
              Show cancelled / no-show
            </label>
            <div className="inline-flex rounded-full border border-zinc-200 bg-zinc-50 p-0.5">
              {(["month", "week", "day"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  className={cn(
                    "rounded-full px-4 py-1.5 text-[10px] font-bold capitalize transition-all cursor-pointer",
                    view === v
                      ? "bg-zinc-950 text-white shadow-sm"
                      : "text-zinc-500 hover:text-zinc-800",
                  )}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
        </div>

        {error ? (
          <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-700">
            <AlertCircle className="h-4 w-4" /> {error}
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            {view === "week" && timeGrid(Array.from({ length: 7 }, (_, i) => addDays(from, i)))}
            {view === "day" && timeGrid([cursor])}
            {view === "month" && monthGrid()}
          </div>
        )}
      </div>

      {view === "day" && renderDayFooter?.(iso(cursor))}

      {/* Booking details */}
      {selected && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelected(null)}
        >
          <div
            className="relative w-full max-w-md space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setSelected(null)}
              aria-label="Close"
              className="absolute right-4 top-4 rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2">
              <span className={cn("h-2.5 w-2.5 rounded-full", styleOf(selected.status).dot)} />
              <h3 className="text-sm font-extrabold text-zinc-900">{selected.guestName}</h3>
              {selected.tokenNo != null && (
                <span className="rounded border border-brand/20 bg-brand/5 px-1.5 text-[10px] font-black text-brand">
                  Token #{selected.tokenNo}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <Detail icon={CalendarDays} label="Date" value={selected.date} />
              <Detail icon={Clock} label="Table held" value={heldRange(selected, hold)} />
              <Detail icon={Users} label="Party" value={`${selected.partySize ?? "?"} guests`} />
              <Detail
                icon={Utensils}
                label="Table"
                value={`${selected.tableName || "No table"}${selected.area ? ` · ${selected.area}` : ""}`}
              />
              <Detail icon={Phone} label="Phone" value={selected.guestPhone || "—"} />
              <Detail icon={AlertCircle} label="Status" value={selected.status} />
            </div>
            {selected.specialRequests && (
              <div className="rounded-xl border border-zinc-150 bg-zinc-50 p-3 text-xs text-zinc-600">
                <span className="mb-0.5 block text-[9px] font-bold uppercase tracking-wider text-zinc-400">
                  Special requests
                </span>
                {selected.specialRequests}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Detail({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Clock;
  label: string;
  value: string;
}) {
  return (
    <div>
      <span className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-zinc-400">
        <Icon className="h-3 w-3" /> {label}
      </span>
      <span className="font-bold text-zinc-800">{value}</span>
    </div>
  );
}

export default RestaurantCalendar;
