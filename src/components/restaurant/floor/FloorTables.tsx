// Sidebar "Tables": every table as a card with its live status. Staff change
// the status by hand, switch a table on or off, delete it, and open its QR.

import { Check, Copy, ExternalLink, Loader2, Power, QrCode, Search, Trash2, Users } from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  deleteFloorTableServerFn,
  generateFloorTableBillServerFn,
  getFloorTableDeskServerFn,
  listFloorTablesServerFn,
  listQrCodesServerFn,
  setFloorTableStatusServerFn,
} from "../../../lib/restaurant-ops.server";
import { floorAllows, formatMoney } from "../../../lib/restaurant-ops";
import { useFloorPoll } from "./floor-hooks";
import { CenterModal, PickMenu } from "./floor-ui";
import { buildArt, DEFAULT_STANDEE, type QrDesign } from "./qr-art";
import { downloadQr, FORMATS, type QrFormat } from "./qr-export";

type FloorTable = Extract<
  Awaited<ReturnType<typeof listFloorTablesServerFn>>,
  { ok: true }
>["tables"][number];

const STATUSES = ["available", "occupied", "reserved", "cleaning"] as const;

const LOOK: Record<string, { label: string; card: string; pill: string; dot: string }> = {
  available: {
    label: "Available",
    card: "border-emerald-100 bg-gradient-to-br from-emerald-50/70 via-white to-white",
    pill: "border-emerald-200 bg-emerald-50 text-emerald-700",
    dot: "bg-emerald-500",
  },
  occupied: {
    label: "Occupied",
    card: "border-rose-100 bg-gradient-to-br from-rose-50/70 via-white to-white",
    pill: "border-rose-200 bg-rose-50 text-rose-700",
    dot: "bg-rose-500",
  },
  reserved: {
    label: "Reserved",
    card: "border-amber-100 bg-gradient-to-br from-amber-50/70 via-white to-white",
    pill: "border-amber-200 bg-amber-50 text-amber-700",
    dot: "bg-amber-500",
  },
  cleaning: {
    label: "Cleaning",
    card: "border-sky-100 bg-gradient-to-br from-sky-50/70 via-white to-white",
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

const iconButton =
  "flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border transition disabled:cursor-not-allowed disabled:opacity-50";

export function FloorTables({ role, onNavigate }: { role: string; onNavigate?: (tab: string) => void }) {
  const [tables, setTables] = useState<FloorTable[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, "status" | "power" | "delete">>({});
  const [filter, setFilter] = useState("all");
  const [area, setArea] = useState("all");
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState<FloorTable | null>(null);
  const [qrFor, setQrFor] = useState<FloorTable | null>(null);
  const [deskFor, setDeskFor] = useState<FloorTable | null>(null);
  const canStatus = floorAllows(role, "tables.status");
  const canEdit = floorAllows(role, "tables.write");
  const canQr = floorAllows(role, "qr.read");
  const canBill = floorAllows(role, "payments.record");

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

  // The confirmation line closes by itself.
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(null), 3500);
    return () => window.clearTimeout(timer);
  }, [note]);

  const keyOf = (table: FloorTable) => (table.state === "active" ? table.floorStatus : "inactive");

  const counts = useMemo(() => {
    const result: Record<string, number> = { all: tables.length };
    for (const table of tables) {
      const key = table.state === "active" ? table.floorStatus : "inactive";
      result[key] = (result[key] ?? 0) + 1;
    }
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

  async function run(
    id: string,
    kind: "status" | "power" | "delete",
    task: () => Promise<{ ok: boolean; error?: string; called?: boolean }>,
    done: string,
  ): Promise<boolean> {
    setBusy((current) => ({ ...current, [id]: kind }));
    setError(null);
    setNote(null);
    try {
      const res = await task();
      if (!res.ok) {
        setError(res.error ?? "That change did not work.");
        return false;
      }
      setNote(res.called ? `${done} The next guest in the line was called.` : done);
      return true;
    } catch {
      setError("That change did not reach the server. Try again.");
      return false;
    } finally {
      await load();
      setBusy((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
  }

  function changeStatus(table: FloorTable, status: string) {
    if (status === table.floorStatus) return;
    setTables((current) =>
      current.map((row) => (row.id === table.id ? { ...row, floorStatus: status } : row)),
    );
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
      turningOff ? `${table.name} is turned off. Guests cannot order from it.` : `${table.name} is turned on.`,
    );
  }

  async function confirmDelete() {
    if (!deleting) return;
    const table = deleting;
    const ok = await run(
      table.id,
      "delete",
      () => deleteFloorTableServerFn({ data: { id: table.id } }),
      `${table.name} was deleted.`,
    );
    if (ok) setDeleting(null);
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-base font-bold text-zinc-900">Tables</h2>
        <p className="text-xs text-zinc-500">
          Live status of every table. Change a status by hand, or switch a table off so guests cannot use it.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setFilter(filter === status ? "all" : status)}
            className={`flex cursor-pointer items-center justify-between rounded-2xl border px-3 py-2.5 text-left transition ${LOOK[status].card} ${
              filter === status ? "ring-2 ring-zinc-300" : ""
            }`}
          >
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-600">
              <span className={`h-2 w-2 rounded-full ${LOOK[status].dot}`} />
              {LOOK[status].label}
            </span>
            <span className="text-lg font-bold text-zinc-900">{counts[status] ?? 0}</span>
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
              className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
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
            className="w-full rounded-full border border-zinc-200 bg-white py-1.5 pl-8 pr-3 text-xs font-semibold text-zinc-700 focus:border-zinc-400 focus:outline-none"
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
          className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800"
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
            <div key={index} className="h-32 animate-pulse rounded-2xl bg-zinc-100" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-zinc-200 px-4 py-10 text-center text-xs text-zinc-400">
          {tables.length === 0 ? "No tables yet. Add them under Settings → Tables." : "No table matches this filter."}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {shown.map((table) => {
            const active = table.state === "active";
            const look = LOOK[keyOf(table)] ?? LOOK.available;
            const working = busy[table.id];
            return (
              <article
                key={table.id}
                role="button"
                tabIndex={0}
                onClick={() => setDeskFor(table)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setDeskFor(table);
                  }
                }}
                className={`flex cursor-pointer flex-col gap-3 rounded-2xl border p-3.5 text-left ${look.card}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-bold leading-5 text-zinc-900">{table.name}</h3>
                    <p className="flex items-center gap-1 truncate text-[11px] text-zinc-500">
                      <span className="truncate">{table.area || "Main"}</span>
                      <span aria-hidden>·</span>
                      <Users className="h-3 w-3 shrink-0" />
                      {table.seats}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1" onClick={(event) => event.stopPropagation()}>
                    {canQr ? (
                      <button
                        type="button"
                        onClick={() => setQrFor(table)}
                        title="Table QR code"
                        aria-label={`QR code for ${table.name}`}
                        className={`${iconButton} border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50`}
                      >
                        <QrCode className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                    {canEdit ? (
                      <button
                        type="button"
                        disabled={Boolean(working)}
                        onClick={() => togglePower(table)}
                        title={active ? "Turn table off" : "Turn table on"}
                        aria-label={`${active ? "Turn off" : "Turn on"} ${table.name}`}
                        aria-pressed={active}
                        className={`${iconButton} ${
                          active
                            ? "border-emerald-200 bg-emerald-50 text-emerald-600 hover:bg-emerald-100"
                            : "border-zinc-200 bg-white text-zinc-400 hover:bg-zinc-100"
                        }`}
                      >
                        {working === "power" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Power className="h-3.5 w-3.5" />
                        )}
                      </button>
                    ) : null}
                    {canEdit ? (
                      <button
                        type="button"
                        disabled={Boolean(working)}
                        onClick={() => {
                          setError(null);
                          setDeleting(table);
                        }}
                        title="Delete table"
                        aria-label={`Delete ${table.name}`}
                        className={`${iconButton} border-rose-200 bg-white text-rose-500 hover:bg-rose-50`}
                      >
                        {working === "delete" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2" onClick={(event) => event.stopPropagation()}>
                  <span className="flex items-center gap-1.5 whitespace-nowrap text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Status of the table
                    {working === "status" ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  </span>
                  <div className="w-32 shrink-0">
                    {active && canStatus ? (
                      <PickMenu
                        block
                        value={table.floorStatus}
                        options={STATUS_OPTIONS}
                        label={`Status of ${table.name}`}
                        disabled={Boolean(working)}
                        tone={look.pill}
                        onChange={(next) => changeStatus(table, next)}
                      />
                    ) : (
                      <span
                        className={`flex w-full items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-semibold leading-4 ${look.pill}`}
                      >
                        <span className={`h-2 w-2 shrink-0 rounded-full ${look.dot}`} />
                        {look.label}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-dashed border-zinc-200 pt-2.5 text-[11px]">
                  <span className="text-zinc-500">
                    {table.activeOrders
                      ? `${table.activeOrders} open order${table.activeOrders === 1 ? "" : "s"}`
                      : "No open order"}
                  </span>
                  {table.openMinor > 0 ? (
                    <span className="font-semibold text-rose-500">{formatMoney(table.openMinor, "INR")} due</span>
                  ) : (
                    <span className="font-semibold text-zinc-400">Open</span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {deleting ? (
        <CenterModal title={`Delete ${deleting.name}?`} onClose={() => setDeleting(null)}>
          <p className="text-sm text-zinc-600">
            {deleting.name} and its QR code will be removed. Printed QR codes for this table stop working. This cannot
            be undone.
          </p>
          {deleting.activeOrders ? (
            <p className="mt-2 text-xs font-semibold text-amber-700">
              This table has an open order, so it cannot be deleted until that order is closed.
            </p>
          ) : null}
          {error ? <p className="mt-2 text-xs font-semibold text-rose-600">{error}</p> : null}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => setDeleting(null)}
              className="flex-1 cursor-pointer rounded-full border border-zinc-200 py-2.5 text-sm font-bold text-zinc-700"
            >
              Keep table
            </button>
            <button
              type="button"
              disabled={Boolean(busy[deleting.id])}
              onClick={() => void confirmDelete()}
              className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-full bg-rose-600 py-2.5 text-sm font-bold text-white disabled:opacity-60"
            >
              {busy[deleting.id] === "delete" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Delete table
            </button>
          </div>
        </CenterModal>
      ) : null}

      {deskFor ? (
        <TableDesk
          tableId={deskFor.id}
          canBill={canBill}
          onClose={() => setDeskFor(null)}
          onBilled={() => {
            void load();
          }}
        />
      ) : null}

      {qrFor ? (
        <TableQrModal
          table={qrFor}
          onClose={() => setQrFor(null)}
          onOpenQrCodes={
            onNavigate
              ? () => {
                  setQrFor(null);
                  onNavigate("QR Codes");
                }
              : undefined
          }
        />
      ) : null}
    </section>
  );
}

type QrData = Extract<Awaited<ReturnType<typeof listQrCodesServerFn>>, { ok: true }>;

type Desk = Extract<Awaited<ReturnType<typeof getFloorTableDeskServerFn>>, { ok: true }>;

function TableDesk({
  tableId,
  canBill,
  onClose,
  onBilled,
}: {
  tableId: string;
  canBill: boolean;
  onClose: () => void;
  onBilled: () => void;
}) {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void getFloorTableDeskServerFn({ data: { id: tableId } }).then((res) => {
      if (!live) return;
      if (!res.ok) setError(res.error);
      else setDesk(res);
    }).catch(() => {
      if (live) setError("This table could not be loaded. Try again.");
    });
    return () => {
      live = false;
    };
  }, [tableId]);

  async function generate() {
    if (!desk || busy) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await generateFloorTableBillServerFn({ data: { id: desk.table.id } });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const sent =
        res.whatsapp === "accepted"
          ? "The bill PDF was sent to the guest on WhatsApp."
          : res.whatsapp === "no_phone"
            ? "The bill is saved. This guest has no WhatsApp number."
            : "The bill is saved. WhatsApp did not confirm delivery.";
      setNote(`${desk.table.name} bill generated. ${sent}`);
      onBilled();
      const next = await getFloorTableDeskServerFn({ data: { id: tableId } });
      if (next.ok) setDesk(next);
    } catch {
      setError("The bill could not be generated. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const status = LOOK[desk?.table.state === "active" ? desk.table.status : "inactive"] ?? LOOK.available;
  const openOrders = (desk?.orders ?? []).filter((order) => !order.billed && order.paymentStatus !== "paid");
  const guest = desk?.guest;

  return (
    <CenterModal title={desk?.table.name ?? "Table"} onClose={onClose}>
      {!desk && !error ? <p className="text-xs text-zinc-400">Loading this table…</p> : null}
      {error ? <p className="text-xs font-semibold text-rose-600">{error}</p> : null}
      {note ? <p className="mb-3 text-xs font-semibold text-emerald-700">{note}</p> : null}
      {desk ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Status of the table</p>
              <p className="text-xs text-zinc-500">
                {desk.table.area} · {desk.table.seats} seats
              </p>
            </div>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${status.pill}`}>
              <span className={`h-2 w-2 rounded-full ${status.dot}`} />
              {status.label}
            </span>
          </div>

          <div className="rounded-2xl border border-zinc-200 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Customer</p>
            {guest?.name || guest?.phone ? (
              <div className="mt-1">
                <p className="text-sm font-bold text-zinc-900">{guest.name || "Guest"}</p>
                <p className="text-xs text-zinc-500">
                  {[guest.phone, guest.partySize ? `${guest.partySize} guests` : "", guest.bookingStatus, guest.time]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
            ) : (
              <p className="mt-1 text-sm text-zinc-500">No one is seated at this table.</p>
            )}
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Orders</p>
            {desk.orders.length === 0 ? (
              <p className="mt-1 text-sm text-zinc-500">No order in the last 18 hours.</p>
            ) : (
              <ul className="mt-2 space-y-3">
                {desk.orders.map((order) => (
                  <li key={order.id} className="rounded-2xl border border-zinc-200 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-bold text-zinc-900">#{order.orderNo}</p>
                      <p className="text-[11px] font-semibold text-zinc-500">
                        {order.status} · {order.billed ? "billed" : order.paymentStatus}
                      </p>
                    </div>
                    <ul className="mt-2 space-y-1">
                      {order.lines.map((line, index) => (
                        <li key={index} className="flex justify-between gap-3 text-xs text-zinc-600">
                          <span className="truncate">{line.quantity} × {line.name}</span>
                          <span>{formatMoney(line.lineTotalMinor, desk.currency)}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-right text-sm font-bold text-rose-500">
                      Due {formatMoney(order.dueMinor, desk.currency)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {canBill && openOrders.length > 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void generate()}
              className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-zinc-950 py-2.5 text-sm font-bold text-white disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Generate bill and send on WhatsApp
            </button>
          ) : null}
        </div>
      ) : null}
    </CenterModal>
  );
}

function TableQrModal({
  table,
  onClose,
  onOpenQrCodes,
}: {
  table: FloorTable;
  onClose: () => void;
  onOpenQrCodes?: () => void;
}) {
  const [data, setData] = useState<QrData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [design, setDesign] = useState<QrDesign>("qr");
  const [saving, setSaving] = useState<QrFormat | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let stop = false;
    void listQrCodesServerFn()
      .then((res) => {
        if (stop) return;
        if (!res.ok) setError(res.error);
        else setData(res);
      })
      .catch(() => {
        if (!stop) setError("The QR code could not be loaded. Check your connection.");
      });
    return () => {
      stop = true;
    };
  }, []);

  const code = data?.codes.find((item) => item.id === table.id) ?? null;
  const art = useMemo(() => {
    if (!data || !code) return null;
    return buildArt({
      design,
      restaurant: data.restaurantName,
      table: code.name,
      order: QRCode.create(code.url, { errorCorrectionLevel: "M" }).modules,
      config: { ...DEFAULT_STANDEE, logo: data.logo },
      icon: () => "",
    });
  }, [data, code, design]);

  async function save(format: QrFormat) {
    if (!art || !code || saving) return;
    setSaving(format);
    setError(null);
    try {
      await downloadQr({ pieces: [{ label: code.name, art }], design, format, paper: "a6" });
    } catch {
      setError("The file could not be saved. Try again.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <CenterModal title={`${table.name} QR code`} onClose={onClose}>
      {error ? <p className="mb-3 text-xs font-semibold text-rose-600">{error}</p> : null}
      {!data && !error ? <div className="mx-auto h-56 w-56 animate-pulse rounded-2xl bg-zinc-100" /> : null}
      {data && !code ? (
        <p className="rounded-2xl bg-zinc-50 px-4 py-6 text-center text-xs text-zinc-500">
          This table is turned off, so it has no live QR code. Turn it on to show and download it.
        </p>
      ) : null}
      {code && art ? (
        <div className="space-y-4">
          <div className="flex justify-center gap-1 rounded-full border border-zinc-200 p-1">
            {(
              [
                ["qr", "QR only"],
                ["card", "Table card"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setDesign(id)}
                className={`flex-1 cursor-pointer rounded-full px-3 py-1.5 text-xs font-bold ${
                  design === id ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-50"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            aria-label={`QR code for ${code.name}`}
            role="img"
            className="mx-auto w-56 overflow-hidden rounded-2xl border border-zinc-200 bg-white [&>svg]:h-auto [&>svg]:w-full"
            dangerouslySetInnerHTML={{ __html: art.svg }}
          />
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Download</p>
            <div className="mt-1.5 grid grid-cols-4 gap-1.5">
              {FORMATS.map((format) => (
                <button
                  key={format.id}
                  type="button"
                  disabled={Boolean(saving)}
                  onClick={() => void save(format.id)}
                  className="flex cursor-pointer items-center justify-center gap-1 rounded-full border border-zinc-200 py-1.5 text-[11px] font-bold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                >
                  {saving === format.id ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  {format.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-2xl border border-zinc-200 px-3 py-2">
            <p className="min-w-0 flex-1 truncate text-[11px] text-zinc-500">{code.url}</p>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(code.url);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              }}
              className="flex cursor-pointer items-center gap-1 rounded-full border border-zinc-200 px-2.5 py-1 text-[11px] font-bold text-zinc-700"
            >
              {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {copied ? "Copied" : "Copy"}
            </button>
            <a
              href={code.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 rounded-full border border-zinc-200 px-2.5 py-1 text-[11px] font-bold text-zinc-700"
            >
              <ExternalLink className="h-3 w-3" /> Open
            </a>
          </div>
        </div>
      ) : null}
      <div className="mt-4 flex gap-2">
        {onOpenQrCodes ? (
          <button
            type="button"
            onClick={onOpenQrCodes}
            className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-zinc-950 py-2.5 text-xs font-bold text-white"
          >
            <QrCode className="h-3.5 w-3.5" /> Go to QR Codes
          </button>
        ) : null}
        <button
          type="button"
          onClick={onClose}
          className="flex-1 cursor-pointer rounded-full border border-zinc-200 py-2.5 text-xs font-bold text-zinc-700"
        >
          Close
        </button>
      </div>
    </CenterModal>
  );
}
