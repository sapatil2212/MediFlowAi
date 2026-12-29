// Floor logins. Each card is one person. A table call rings only the person covering it.

import { Pencil, Plus, Trash2, UserRound, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
  deleteFloorUserServerFn,
  listFloorTeamServerFn,
  saveFloorUserServerFn,
  setFloorUserActiveServerFn,
} from "../../../lib/restaurant-ops.server";
import { floorRoleLabel, type FloorRole } from "../../../lib/restaurant-ops";
import { cn } from "../../../lib/utils";

const ROLES: { id: FloorRole; label: string; detail: string }[] = [
  {
    id: "resto_manager",
    label: "Manager",
    detail: "Orders, kitchen, menu, payments and QR codes.",
  },
  {
    id: "resto_waiter",
    label: "Waiter",
    detail: "Live orders, table requests and floor tables.",
  },
  {
    id: "resto_floor",
    label: "Floor",
    detail: "Table requests and floor tables only.",
  },
];

type Person = {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  tableIds: string[];
};

type TablePick = { id: string; name: string; area: string; staffId: string };

type Draft = {
  id: string;
  name: string;
  email: string;
  role: FloorRole;
  password: string;
  tableIds: string[];
};

const emptyDraft = (): Draft => ({
  id: "",
  name: "",
  email: "",
  role: "resto_waiter",
  password: "",
  tableIds: [],
});

export function FloorTeam() {
  const [team, setTeam] = useState<Person[]>([]);
  const [tables, setTables] = useState<TablePick[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await listFloorTeamServerFn();
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    setTeam(res.team);
    setTables(res.tables);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const names = new Map(team.map((person) => [person.id, person.name]));

  async function save() {
    if (!draft || saving) return;
    setSaving(true);
    setModalError(null);
    const res = await saveFloorUserServerFn({
      data: {
        id: draft.id || undefined,
        name: draft.name,
        email: draft.email,
        role: draft.role,
        password: draft.password,
        tableIds: draft.tableIds,
      },
    });
    setSaving(false);
    if (!res.ok) {
      setModalError(res.error);
      return;
    }
    setDraft(null);
    void load();
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-zinc-800">Staff</h2>
          <p className="max-w-xl text-xs text-zinc-500">
            Add as many people as you need. After they sign in they only see their job. A guest
            call rings the person covering that table, not the whole team.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setModalError(null);
            setDraft(emptyDraft());
          }}
          className="flex cursor-pointer items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-bold text-white hover:bg-brand/90"
        >
          <Plus className="h-3.5 w-3.5" /> Add staff
        </button>
      </div>

      {error ? (
        <p className="rounded-2xl border border-rose-100 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
          {error}
        </p>
      ) : null}

      {team.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-zinc-200 bg-white px-6 py-14 text-center">
          <UserRound className="mx-auto h-8 w-8 text-zinc-300" />
          <p className="mt-2 text-sm font-bold text-zinc-700">No staff yet</p>
          <p className="text-xs text-zinc-500">
            Add a waiter, manager or floor person. They sign in with the email and password you set.
          </p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {team.map((person) => {
            const covered = tables.filter((table) => person.tableIds.includes(table.id));
            return (
              <article
                key={person.id}
                className={cn(
                  "flex flex-col rounded-3xl border bg-white p-4",
                  person.active ? "border-zinc-200" : "border-zinc-200 opacity-70",
                )}
              >
                <div className="flex items-start gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand/10 text-sm font-bold text-brand">
                    {person.name.slice(0, 1).toUpperCase() || "?"}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-zinc-800">{person.name}</p>
                    <p className="truncate text-[11px] text-zinc-500">{person.email}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className="rounded-full bg-brand/10 px-2.5 py-1 text-[10px] font-bold text-brand">
                    {floorRoleLabel(person.role) ?? person.role}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-1 text-[10px] font-bold",
                      person.active ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-500",
                    )}
                  >
                    {person.active ? "Can sign in" : "Suspended"}
                  </span>
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-zinc-500">
                  {ROLES.find((role) => role.id === person.role)?.detail}
                </p>
                <p className="mt-2 space-y-0.5 text-[11px] font-semibold text-zinc-600">
                  {covered.length
                    ? covered.map((table) => (
                        <span key={table.id} className="block">
                          {table.name}
                          {table.area ? ` · ${table.area}` : ""}
                        </span>
                      ))
                    : "No tables yet. Their calls are not routed."}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setModalError(null);
                      setDraft({
                        id: person.id,
                        name: person.name,
                        email: person.email,
                        role: (ROLES.some((role) => role.id === person.role)
                          ? person.role
                          : "resto_waiter") as FloorRole,
                        password: "",
                        tableIds: person.tableIds,
                      });
                    }}
                    className="flex cursor-pointer items-center gap-1 rounded-full border border-zinc-200 px-3 py-1.5 text-[11px] font-bold text-zinc-600 hover:border-brand/30 hover:text-brand"
                  >
                    <Pencil className="h-3 w-3" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void setFloorUserActiveServerFn({
                        data: { id: person.id, active: !person.active },
                      }).then((res) => {
                        if (!res.ok) setError(res.error);
                        else void load();
                      })
                    }
                    className="cursor-pointer rounded-full border border-zinc-200 px-3 py-1.5 text-[11px] font-bold text-zinc-600 hover:border-brand/30 hover:text-brand"
                  >
                    {person.active ? "Suspend" : "Restore"}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${person.name}`}
                    onClick={() => setRemoveId(person.id)}
                    className="cursor-pointer rounded-full p-1.5 text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {draft ? (
        <div className="fixed inset-0 z-[200] flex items-end justify-center bg-zinc-950/40 p-3 sm:items-center">
          <button
            type="button"
            aria-label="Close"
            className="absolute inset-0 cursor-pointer"
            onClick={() => setDraft(null)}
          />
          <div className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-zinc-800">
                  {draft.id ? "Edit staff" : "New staff"}
                </h3>
                <p className="text-[11px] text-zinc-500">
                  They sign in with this email. There is no limit on how many you add.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close dialog"
                onClick={() => setDraft(null)}
                className="cursor-pointer rounded-full p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError ? (
              <p className="mt-3 rounded-2xl border border-rose-100 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {modalError}
              </p>
            ) : null}

            <div className="mt-3 space-y-2">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                Name
                <input
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  className="mt-1 block w-full rounded-full border border-zinc-200 px-3 py-1.5 text-[11px] font-semibold text-zinc-800 focus:border-brand focus:outline-none"
                />
              </label>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                Email
                <input
                  type="email"
                  value={draft.email}
                  autoComplete="off"
                  onChange={(event) => setDraft({ ...draft, email: event.target.value })}
                  className="mt-1 block w-full rounded-full border border-zinc-200 px-3 py-1.5 text-[11px] font-semibold text-zinc-800 focus:border-brand focus:outline-none"
                />
              </label>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                {draft.id ? "New password (leave blank to keep)" : "Password"}
                <input
                  type="password"
                  value={draft.password}
                  autoComplete="new-password"
                  onChange={(event) => setDraft({ ...draft, password: event.target.value })}
                  placeholder="At least 8 characters, with a letter and a number"
                  className="mt-1 block w-full rounded-full border border-zinc-200 px-3 py-1.5 text-[11px] font-semibold text-zinc-800 focus:border-brand focus:outline-none"
                />
              </label>

              <fieldset>
                <legend className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                  Role
                </legend>
                <div className="mt-1.5 grid gap-2">
                  {ROLES.map((role) => (
                    <button
                      key={role.id}
                      type="button"
                      aria-pressed={draft.role === role.id}
                      onClick={() => setDraft({ ...draft, role: role.id })}
                      className={cn(
                        "cursor-pointer rounded-2xl border px-3 py-2 text-left",
                        draft.role === role.id
                          ? "border-brand/40 bg-brand/5"
                          : "border-zinc-200 hover:border-zinc-300",
                      )}
                    >
                      <span className="block text-[11px] font-bold text-zinc-800">{role.label}</span>
                      <span className="block text-[10px] text-zinc-500">{role.detail}</span>
                    </button>
                  ))}
                </div>
              </fieldset>

              <fieldset>
                <legend className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                  Tables this person covers
                </legend>
                {tables.length === 0 ? (
                  <p className="mt-1 text-[11px] text-zinc-500">
                    Add tables first. Until a table has someone, every staff login hears its calls.
                  </p>
                ) : (
                  <div className="mt-1.5 max-h-48 space-y-1 overflow-y-auto rounded-2xl border border-zinc-200 p-2">
                    {tables.map((table) => {
                      const on = draft.tableIds.includes(table.id);
                      const other =
                        table.staffId && table.staffId !== draft.id ? names.get(table.staffId) : "";
                      return (
                        <label
                          key={table.id}
                          className="flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              setDraft({
                                ...draft,
                                tableIds: on
                                  ? draft.tableIds.filter((id) => id !== table.id)
                                  : [...draft.tableIds, table.id],
                              })
                            }
                            className="accent-brand"
                          />
                          <span className="text-[11px]">
                            {table.name}
                            {table.area ? ` · ${table.area}` : ""}
                            {other ? ` · now ${other}` : ""}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </fieldset>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="cursor-pointer rounded-full px-4 py-2 text-xs font-bold text-zinc-500 hover:bg-zinc-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void save()}
                className="cursor-pointer rounded-full bg-brand px-4 py-2 text-xs font-bold text-white hover:bg-brand/90 disabled:opacity-50"
              >
                {saving ? "Saving…" : draft.id ? "Save" : "Create login"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {removeId ? (
        <div className="fixed inset-0 z-[210] flex items-center justify-center bg-zinc-950/40 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-3xl bg-white p-5">
            <h3 className="text-sm font-bold text-zinc-800">Remove this login?</h3>
            <p className="mt-1 text-[11px] text-zinc-500">
              {team.find((person) => person.id === removeId)?.name || "This person"} will no longer
              be able to sign in. Tables they covered go back to ringing everyone.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRemoveId(null)}
                className="cursor-pointer rounded-full px-4 py-2 text-xs font-bold text-zinc-500 hover:bg-zinc-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = removeId;
                  setRemoveId(null);
                  void deleteFloorUserServerFn({ data: { id } }).then((res) => {
                    if (!res.ok) setError(res.error);
                    else void load();
                  });
                }}
                className="cursor-pointer rounded-full bg-rose-600 px-4 py-2 text-xs font-bold text-white"
              >
                Remove
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
