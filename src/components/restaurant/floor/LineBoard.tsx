import { Check, Copy, Eye, MessageCircle, Pencil, Search, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  callNextWaitGuestServerFn,
  deleteWaitTicketServerFn,
  getWaitDeskServerFn,
  resendWaitWhatsAppServerFn,
  updateWaitTicketServerFn,
} from "../../../lib/restaurant-wait.server";
import { CenterModal, PickMenu } from "./floor-ui";

type Desk = Awaited<ReturnType<typeof getWaitDeskServerFn>>;
type Ticket = Desk["tickets"][number];
type DeskResult = Desk & { actionNote?: string; actionError?: string };

const STATUS_TONE: Record<string, string> = {
  waiting: "border-amber-200 bg-amber-50 text-amber-800",
  called: "border-sky-200 bg-sky-50 text-sky-800",
  seated: "border-emerald-200 bg-emerald-50 text-emerald-800",
  skipped: "border-zinc-200 bg-zinc-50 text-zinc-500",
  completed: "border-violet-200 bg-violet-50 text-violet-800",
};

const STATUS_OPTIONS = [
  { value: "waiting", label: "Waiting" },
  { value: "called", label: "Called" },
  { value: "seated", label: "Seated" },
  { value: "completed", label: "Completed" },
  { value: "skipped", label: "Skipped" },
];

const FILTERS = [{ value: "all", label: "All" }, ...STATUS_OPTIONS];

function waBadge(text: string) {
  const state = text.split(":")[0];
  const detail = text.includes(":") ? text.slice(text.indexOf(":") + 1).trim() : "";
  if (state === "accepted") return { label: "Sent", tone: "bg-emerald-50 text-emerald-700 border-emerald-100", detail };
  if (state === "pending") return { label: "Pending", tone: "bg-amber-50 text-amber-700 border-amber-100", detail };
  if (state === "blocked") return { label: "Blocked", tone: "bg-violet-50 text-violet-700 border-violet-100", detail };
  if (state === "failed") return { label: "Failed", tone: "bg-rose-50 text-rose-700 border-rose-100", detail };
  return { label: "Not sent", tone: "bg-zinc-50 text-zinc-500 border-zinc-200", detail: "" };
}

function clock(iso: string | null) {
  if (!iso) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function waited(iso: string | null, now: number) {
  if (!iso) return "";
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return "just joined";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function LineBoard({ desk, onDesk }: { desk: Desk; onDesk: (desk: Desk) => void }) {
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [viewing, setViewing] = useState<string | null>(null);
  const [editing, setEditing] = useState<Ticket | null>(null);
  const [deleting, setDeleting] = useState<Ticket | null>(null);
  const [form, setForm] = useState({ name: "", phone: "", party: "2", status: "waiting", tableId: "" });
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const counts = useMemo(() => {
    const result: Record<string, number> = {
      all: desk.tickets.length,
      waiting: 0,
      called: 0,
      seated: 0,
      completed: 0,
      skipped: 0,
    };
    for (const ticket of desk.tickets) result[ticket.status] = (result[ticket.status] ?? 0) + 1;
    return result;
  }, [desk.tickets]);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return desk.tickets.filter((ticket) => {
      if (filter !== "all" && ticket.status !== filter) return false;
      if (!needle) return true;
      return `${ticket.tokenNo} ${ticket.name} ${ticket.phone} ${ticket.tableName}`.toLowerCase().includes(needle);
    });
  }, [desk.tickets, filter, query]);

  const viewed = viewing ? (desk.tickets.find((ticket) => ticket.id === viewing) ?? null) : null;
  const freeTables = desk.tables.filter((table) => table.status === "available");

  async function act(label: string, task: () => Promise<DeskResult>) {
    setBusy(label);
    setError("");
    setNote("");
    try {
      const res = await task();
      onDesk(res);
      if (res.actionError) setError(res.actionError);
      else if (res.actionNote) setNote(res.actionNote);
      return !res.actionError;
    } catch (err) {
      setError(err instanceof Error ? err.message : "That waiting-line action failed");
      return false;
    } finally {
      setBusy("");
    }
  }

  function openEdit(ticket: Ticket, status?: string) {
    setForm({
      name: ticket.name,
      phone: ticket.phone,
      party: String(ticket.partySize),
      status: status ?? ticket.status,
      tableId: ticket.assignedTableId,
    });
    setError("");
    setEditing(ticket);
  }

  function changeStatus(ticket: Ticket, status: string) {
    if (status === ticket.status) return;
    const needsTable = status === "called" || status === "seated";
    if (needsTable && !ticket.assignedTableId && freeTables.length === 0) {
      openEdit(ticket, status);
      setError("No table is free right now. Choose a table for this guest.");
      return;
    }
    void act(ticket.id, () => updateWaitTicketServerFn({ data: { id: ticket.id, status } }));
  }

  async function saveEdit() {
    if (!editing) return;
    const needsTable = form.status === "called" || form.status === "seated";
    const ok = await act(editing.id, () =>
      updateWaitTicketServerFn({
        data: {
          id: editing.id,
          name: form.name,
          phone: form.phone,
          partySize: Number(form.party),
          status: form.status,
          ...(needsTable && form.tableId ? { tableId: form.tableId } : {}),
        },
      }),
    );
    if (ok) setEditing(null);
  }

  async function confirmDelete() {
    if (!deleting) return;
    const ok = await act(deleting.id, () => deleteWaitTicketServerFn({ data: { id: deleting.id } }));
    if (ok) {
      if (viewing === deleting.id) setViewing(null);
      setDeleting(null);
    }
  }

  const tableOptions = [
    { value: "", label: "First free table" },
    ...desk.tables
      .filter((table) => table.status === "available" || table.id === editing?.assignedTableId)
      .map((table) => ({ value: table.id, label: `${table.name} · ${table.seats} seats` })),
  ];
  const fieldClass =
    "mt-1 w-full rounded-full border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 focus:border-zinc-400 focus:outline-none";

  return (
    <div className="overflow-hidden rounded-3xl border border-zinc-200 bg-white">
      <div className="space-y-3 border-b border-zinc-100 px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-zinc-900">Today&apos;s line</p>
            <p className="text-xs text-zinc-500">
              {counts.waiting} waiting · {counts.called} called · {counts.seated} seated ·{" "}
              {counts.completed} completed
            </p>
          </div>
          <button
            type="button"
            disabled={busy !== ""}
            onClick={() =>
              void act("next", async () => (await callNextWaitGuestServerFn()) as unknown as DeskResult)
            }
            className="cursor-pointer rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy === "next" ? "Calling…" : "Call next guest"}
          </button>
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
          <label className="relative ml-auto min-w-[180px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name, number or table"
              aria-label="Search the line"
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
            <button type="button" onClick={() => setNote("")} className="cursor-pointer font-bold">
              Dismiss
            </button>
          </p>
        ) : null}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-left text-xs">
          <thead className="bg-zinc-50 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
            <tr>
              <th className="px-4 py-3">Queue</th>
              <th className="px-4 py-3">Guest</th>
              <th className="px-4 py-3">WhatsApp</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Table</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-zinc-400">
                  {desk.tickets.length === 0 ? "Nobody is waiting yet." : "No guest matches this filter."}
                </td>
              </tr>
            ) : null}
            {rows.map((ticket) => {
              const wa = waBadge(ticket.status === "waiting" || !ticket.waCalled ? ticket.waJoined : ticket.waCalled);
              const waLabel = ticket.status === "waiting" || !ticket.waCalled ? "Queue" : "Table ready";
              return (
                <tr key={ticket.id} className="hover:bg-zinc-50/60">
                  <td className="px-4 py-3 align-middle">
                    <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-zinc-100 text-sm font-black text-zinc-800">
                      {ticket.tokenNo}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-middle">
                    <p className="font-bold text-zinc-900">{ticket.name}</p>
                    <p className="mt-0.5 text-zinc-500">
                      Party of {ticket.partySize} · joined {clock(ticket.createdAt)}
                      {ticket.status === "waiting" ? ` · waiting ${waited(ticket.createdAt, now)}` : ""}
                    </p>
                  </td>
                  <td className="px-4 py-3 align-middle">
                    <p className="font-semibold text-zinc-700">{ticket.phone}</p>
                    <span
                      title={wa.detail || undefined}
                      className={`mt-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${wa.tone}`}
                    >
                      <MessageCircle className="h-3 w-3" />
                      {waLabel}: {wa.label}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-middle">
                    <div className="w-32">
                      <PickMenu
                        block
                        value={ticket.status}
                        options={STATUS_OPTIONS}
                        label={`Status of guest ${ticket.tokenNo}`}
                        disabled={busy !== ""}
                        tone={STATUS_TONE[ticket.status] ?? STATUS_TONE.waiting}
                        onChange={(next) => changeStatus(ticket, next)}
                      />
                    </div>
                  </td>
                  <td className="px-4 py-3 align-middle font-semibold text-zinc-700">
                    {ticket.tableName || <span className="font-normal text-zinc-400">Next free table</span>}
                  </td>
                  <td className="px-4 py-3 align-middle">
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        title="View guest"
                        aria-label={`View guest ${ticket.tokenNo}`}
                        onClick={() => setViewing(ticket.id)}
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-zinc-200 text-zinc-600 hover:bg-zinc-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Edit guest"
                        aria-label={`Edit guest ${ticket.tokenNo}`}
                        onClick={() => openEdit(ticket)}
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-sky-200 text-sky-700 hover:bg-sky-50"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Delete guest"
                        aria-label={`Delete guest ${ticket.tokenNo}`}
                        onClick={() => {
                          setError("");
                          setDeleting(ticket);
                        }}
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-rose-200 text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {viewed ? (
        <CenterModal title={`Guest #${viewed.tokenNo}`} onClose={() => setViewing(null)}>
          <div className="space-y-3 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-base font-bold text-zinc-900">{viewed.name}</p>
                <p className="text-zinc-500">Party of {viewed.partySize}</p>
              </div>
              <span
                className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase ${STATUS_TONE[viewed.status] ?? ""}`}
              >
                {viewed.status}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-2 rounded-2xl bg-zinc-50 p-3">
              <div>
                <dt className="text-[10px] font-bold uppercase text-zinc-400">WhatsApp</dt>
                <dd className="mt-0.5 font-semibold text-zinc-800">
                  <a href={`tel:${viewed.phone}`} className="underline">
                    {viewed.phone}
                  </a>
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase text-zinc-400">Table</dt>
                <dd className="mt-0.5 font-semibold text-zinc-800">{viewed.tableName || "Not assigned"}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase text-zinc-400">Joined</dt>
                <dd className="mt-0.5 font-semibold text-zinc-800">{clock(viewed.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase text-zinc-400">Called</dt>
                <dd className="mt-0.5 font-semibold text-zinc-800">{clock(viewed.calledAt)}</dd>
              </div>
              {viewed.completedAt ? (
                <div>
                  <dt className="text-[10px] font-bold uppercase text-zinc-400">Completed</dt>
                  <dd className="mt-0.5 font-semibold text-zinc-800">{clock(viewed.completedAt)}</dd>
                </div>
              ) : null}
            </dl>
            <div className="space-y-2">
              {(
                [
                  ["joined", "Queue message", viewed.waJoined, true],
                  ["called", "Table-ready message", viewed.waCalled, viewed.status === "called"],
                ] as const
              ).map(([kind, label, text, canSend]) => {
                const badge = waBadge(text);
                return (
                  <div
                    key={kind}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-zinc-800">{label}</p>
                      <p className="truncate text-[11px] text-zinc-500">
                        {badge.label}
                        {badge.detail ? ` · ${badge.detail}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy !== "" || !canSend}
                      onClick={() =>
                        void act(`${kind}-${viewed.id}`, () =>
                          resendWaitWhatsAppServerFn({ data: { id: viewed.id, kind } }) as unknown as Promise<DeskResult>,
                        )
                      }
                      className="shrink-0 cursor-pointer rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-emerald-800 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Resend
                    </button>
                  </div>
                );
              })}
            </div>
            {error ? <p className="font-semibold text-rose-600">{error}</p> : null}
            {note ? <p className="font-semibold text-emerald-700">{note}</p> : null}
            <div className="flex items-center gap-2 rounded-2xl border border-zinc-200 px-3 py-2.5">
              <p className="min-w-0 flex-1 truncate text-zinc-500">{desk.trackBase}{viewed.trackKey}</p>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(`${desk.trackBase}${viewed.trackKey}`);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                }}
                className="flex cursor-pointer items-center gap-1 rounded-full border border-zinc-200 px-2.5 py-1 text-[11px] font-bold text-zinc-700"
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copied ? "Copied" : "Copy"}
              </button>
              <a
                href={`${desk.trackBase}${viewed.trackKey}`}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-full border border-zinc-200 px-2.5 py-1 text-[11px] font-bold text-zinc-700"
              >
                Open
              </a>
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setViewing(null);
                  openEdit(viewed);
                }}
                className="flex-1 cursor-pointer rounded-full bg-zinc-950 py-2.5 text-sm font-bold text-white"
              >
                Edit guest
              </button>
              <button
                type="button"
                onClick={() => setViewing(null)}
                className="flex-1 cursor-pointer rounded-full border border-zinc-200 py-2.5 text-sm font-bold text-zinc-700"
              >
                Close
              </button>
            </div>
          </div>
        </CenterModal>
      ) : null}

      {editing ? (
        <CenterModal title={`Edit guest #${editing.tokenNo}`} onClose={() => setEditing(null)}>
          <p className="text-xs text-zinc-500">
            Changing the status to Called sends the table-ready WhatsApp message.
          </p>
          {error ? (
            <p className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">
              {error}
            </p>
          ) : null}
          <div className="mt-3 space-y-3">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              Guest name
              <input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                className={fieldClass}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                WhatsApp number
                <input
                  value={form.phone}
                  onChange={(event) => setForm({ ...form, phone: event.target.value })}
                  className={fieldClass}
                />
              </label>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                Party size
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={form.party}
                  onChange={(event) => setForm({ ...form, party: event.target.value })}
                  className={fieldClass}
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Status</p>
                <div className="mt-1">
                  <PickMenu
                    block
                    value={form.status}
                    options={STATUS_OPTIONS}
                    label="Status"
                    tone={STATUS_TONE[form.status]}
                    onChange={(next) => setForm({ ...form, status: next })}
                  />
                </div>
              </div>
              {form.status === "called" || form.status === "seated" ? (
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Table</p>
                  <div className="mt-1">
                    <PickMenu
                      block
                      value={form.tableId}
                      options={tableOptions}
                      label="Table"
                      onChange={(next) => setForm({ ...form, tableId: next })}
                    />
                  </div>
                </div>
              ) : null}
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="flex-1 cursor-pointer rounded-full border border-zinc-200 py-2.5 text-sm font-bold text-zinc-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy !== ""}
              onClick={() => void saveEdit()}
              className="flex-1 cursor-pointer rounded-full bg-zinc-950 py-2.5 text-sm font-bold text-white disabled:opacity-60"
            >
              {busy !== "" ? "Saving…" : "Save changes"}
            </button>
          </div>
        </CenterModal>
      ) : null}

      {deleting ? (
        <CenterModal title="Remove this guest?" onClose={() => setDeleting(null)}>
          <p className="text-sm text-zinc-600">
            #{deleting.tokenNo} {deleting.name} will be removed from today&apos;s line.
            {deleting.tableName && deleting.status !== "skipped"
              ? ` ${deleting.tableName} becomes free right away unless it still has an open order, and the next guest is called.`
              : ""}{" "}
            This cannot be undone.
          </p>
          {error ? <p className="mt-3 text-xs font-semibold text-rose-600">{error}</p> : null}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => setDeleting(null)}
              className="flex-1 cursor-pointer rounded-full border border-zinc-200 py-2.5 text-sm font-bold text-zinc-700"
            >
              Keep guest
            </button>
            <button
              type="button"
              disabled={busy !== ""}
              onClick={() => void confirmDelete()}
              className="flex-1 cursor-pointer rounded-full bg-rose-600 py-2.5 text-sm font-bold text-white disabled:opacity-60"
            >
              {busy !== "" ? "Removing…" : "Remove guest"}
            </button>
          </div>
        </CenterModal>
      ) : null}
    </div>
  );
}
