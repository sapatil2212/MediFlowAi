// Sidebar "Tables": every table as a card with its live status. Staff change
// the status by hand and switch a table on or off.

import { Loader2, Power, Search, Users } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { listFloorTablesServerFn, setFloorTableStatusServerFn } from "../../../lib/restaurant-ops.server";
import { floorAllows, formatMoney } from "../../../lib/restaurant-ops";
import { useFloorPoll } from "./floor-hooks";
import { PickMenu } from "./floor-ui";

type FloorTable = Extract<
  Awaited<ReturnType<typeof listFloorTablesServerFn>>,
  { ok: true }
>["tables"][number];

const STATUSES = ["available", "occupied", "reserved", "cleaning"] as const;

const LOOK: Record<string, { label: string; card: string; pill: string; dot: string }> = {
  available: {
    label: "Available",
    card: "border-emerald-100 bg-gradient-to-br from-emerald-50/80 via-white to-white",
    pill: "border-emerald-200 bg-emerald-50 text-emerald-700",
    dot: "bg-emerald-500",
  },
  occupied: {
    label: "Occupied",
    card: "border-rose-100 bg-gradient-to-br from-rose-50/80 via-white to-white",
    pill: "border-rose-200 bg-rose-50 text-rose-700",
    dot: "bg-rose-500",
  },
  reserved: {
    label: "Reserved",
    card: "border-amber-100 bg-gradient-to-br from-amber-50/80 via-white to-white",
    pill: "border-amber-200 bg-amber-50 text-amber-700",
    dot: "bg-amber-500",
  },
  cleaning: {
    label: "Cleaning",
    card: "border-sky-100 bg-gradient-to-br from-sky-50/80 via-white to-white",
    pill: "border-sky-200 bg-sky-50 text-sky-700",
    dot: "bg-sky-500",
  },
  inactive: {
    label: "Turned off",
    card: "border-dashed border-zinc-200 bg-zinc-50/70",
    pill: "border-zinc-200 bg-white text-zinc-500",
    dot: "bg-zinc-300",
  },
};

const STATUS_OPTIONS = STATUSES.map((status) => ({ value: status, label: LOOK[status].label }));
const FILTERS = [
  { value: "all", label: "All" },
  ...STATUS_OPTIONS,
  { value: "inactive", label: "Turned off" },
];

export function FloorTables({ role }: { role: string }) {
  const [tables, setTables] = useState<FloorTable[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, "status" | "power">>({});
  const [filter, setFilter] = useState("all");
  const [area, setArea] = useState("all");
  const [query, setQuery] = useState("");
  const canStatus = floorAllows(role, "tables.status");
  const canPower = floorAllows(role, "tables.write");

  const load = useCallback(async () => {
    try {
      const res = await listFloorTablesServerFn();
      if (!res.ok) setError(res.error);
      else {
        setTables(res.tables);
        setError(null);
      }
    } catch {
      setError("Tables could not be loaded. Check your connection.");
    } finally {
      setLoaded(true);
    }
  }, []);
  useFloorPoll(load, 15000);

  const keyOf = (table: FloorTable) => (table.state === "active" ? table.floorStatus : "inactive");

  const counts = useMemo(() => {
    const result: Record<string, number> = { all: tables.length };
    for (const table of tables) result[keyOf(table)] = (result[keyOf(table)] ?? 0) + 1;
    return result;
  }, [tables]);

  const areas = useMemo(
    () => [...new Set(tables.map((table) => table.area || "Main"))].sort(),
    [tables],
  );

  const shown = tables.filter((table) => {
    if (filter !== "all" && keyOf(table) !== filter) return false;
    if (area !== "all" && (table.area || "Main") !== area) return false;
    const needle = query.trim().toLowerCase();
    return !needle || `${table.name} ${table.area}`.toLowerCase().includes(needle);
  });

  async function run(id: string, kind: "status" | "power", task: () => ReturnType<typeof setFloorTableStatusServerFn>, done: string) {
    setBusy((current) => ({ ...current, [id]: kind }));
    setError(null);
    setNote(null);
    try {
      const res = await task();
      if (!res.ok) setError(res.error);
      else setNote(res.called ? `${done} The next guest in the line was called.` : done);
      await load();
    } catch {
      setError("That change did not reach the server. Try again.");
    } finally {
      setBusy((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
  }

  function changeStatus(table: FloorTable, status: string) {
    if (status === table.floorStatus) return;
    setTables((current) => current.map((row) => (row.id === table.id ? { ...row, floorStatus: status } : row)));
    void run(
      table.id,
      "status",
      () => setFloorTableStatusServerFn({ data: { id: table.id, status } }),
      `${table.name} is now ${LOOK[status]?.label.toLowerCase() ?? status}.`,
    );
  }

  function togglePower(table: FloorTable) {
    const turningOff = table.state === "active";
    void run(
      table.id,
      "power",
      () => setFloorTableStatusServerFn({ data: { id: table.id, hidden: turningOff } }),
      turningOff
        ? `${table.name} is turned off. Guests cannot order from it.`
        : `${table.name} is turned on.`,
    );
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-base font-bold text-zinc-900">Tables</h2>
        <p className="text-xs text-zinc-500">
          Live status of every table. Change a status by hand, or switch a table off so guests cannot use it.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setFilter(filter === status ? "all" : status)}
            className={`cursor-pointer rounded-2xl border p-3 text-left transition ${LOOK[status].card} ${
              filter === status ? "ring-2 ring-zinc-300" : ""
            }`}
          >
            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
              <span className={`h-2 w-2 rounded-full ${LOOK[status].dot}`} />
              {LOOK[status].label}
            </p>
            <p className="mt-1 text-2xl font-bold text-zinc-900">{counts[status] ?? 0}</p>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => setFilter(item.value)}
              className={`cursor-pointer rounded-full border px-3 py-1.5 text-[11px] font-semibold ${
                filter === item.value
                  ? "border-zinc-900 bg-zinc-900 text-white"
                  : "border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50"
              }`}
            >
              {item.label} <span className="opacity-60">{counts[item.value] ?? 0}</span>
            </button>
          ))}
        </div>
        {areas.length > 1 ? (
          <PickMenu
            value={area}
            options={[{ value: "all", label: "All areas" }, ...areas.map((name) => ({ value: name, label: name }))]}
            onChange={setArea}
            label="Filter by area"
          />
        ) : null}
        <label className="relative ml-auto min-w-[180px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search table or area"
            aria-label="Search tables"
            className="w-full rounded-full border border-zinc-200 bg-white py-2 pl-8 pr-3 text-xs font-semibold text-zinc-700 focus:border-zinc-400 focus:outline-none"
          />
        </label>
      </div>

      {error ? (
        <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">
          {error}
        </p>
      ) : null}
      {note ? (
        <p
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800"
        >
          {note}
          <button type="button" onClick={() => setNote(null)} className="cursor-pointer font-bold">
            Dismiss
          </button>
        </p>
      ) : null}

      {!loaded ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="h-40 animate-pulse rounded-2xl bg-zinc-100" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-zinc-200 px-4 py-10 text-center text-xs text-zinc-400">
          {tables.length === 0
            ? "No tables yet. Add them under Settings → Tables."
            : "No table matches this filter."}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {shown.map((table) => {
            const active = table.state === "active";
            const look = LOOK[keyOf(table)] ?? LOOK.available;
            const working = busy[table.id];
            return (
              <article key={table.id} className={`flex flex-col rounded-2xl border p-4 ${look.card}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-bold text-zinc-900">{table.name}</h3>
                    <p className="mt-0.5 flex items-center gap-1 text-xs text-zinc-500">
                      {table.area || "Main"} · <Users className="h-3 w-3" /> {table.seats} seats
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!canPower || Boolean(working)}
                    onClick={() => togglePower(table)}
                    title={canPower ? (active ? "Turn table off" : "Turn table on") : "Your login cannot switch tables"}
                    aria-label={`${active ? "Turn off" : "Turn on"} ${table.name}`}
                    aria-pressed={active}
                    className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border transition disabled:cursor-not-allowed ${
                      active
                        ? "border-emerald-200 bg-emerald-50 text-emerald-600 hover:bg-emerald-100"
                        : "border-zinc-200 bg-white text-zinc-400 hover:bg-zinc-100"
                    } ${!canPower ? "opacity-50" : ""}`}
                  >
                    {working === "power" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Power className="h-4 w-4" />
                    )}
                  </button>
                </div>

                <p className="mt-3 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                  Status of the table
                </p>
                <div className="mt-1 flex items-center gap-2">
                  {active && canStatus ? (
                    <div className="w-36">
                      <PickMenu
                        block
                        value={table.floorStatus}
                        options={STATUS_OPTIONS}
                        label={`Status of ${table.name}`}
                        disabled={Boolean(working)}
                        tone={look.pill}
                        onChange={(next) => changeStatus(table, next)}
                      />
                    </div>
                  ) : (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${look.pill}`}
                    >
                      <span className={`h-2 w-2 rounded-full ${look.dot}`} />
                      {look.label}
                    </span>
                  )}
                  {working === "status" ? <Loader2 className="h-4 w-4 animate-spin text-zinc-400" /> : null}
                </div>

                <div className="mt-auto flex items-center justify-between gap-2 border-t border-dashed border-zinc-200 pt-3 text-xs">
                  <span className="text-zinc-500">
                    {table.activeOrders
                      ? `${table.activeOrders} open order${table.activeOrders === 1 ? "" : "s"}`
                      : "No open order"}
                  </span>
                  {table.openMinor > 0 ? (
                    <span className="font-semibold text-rose-500">{formatMoney(table.openMinor, "INR")} due</span>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
