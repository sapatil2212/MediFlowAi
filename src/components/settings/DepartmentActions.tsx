import { useState } from "react";
import { Loader2, X } from "lucide-react";
import { updateDepartmentServerFn } from "@/lib/auth";

// ─────────────────────────────────────────────────────────────────────────────
// Edit + Delete actions for one row of the Departments / Categories settings
// table. Delete asks for confirmation in a pop-up; Edit renames the entry and
// sets its optional opening / closing hours (slots outside them are not offered
// for the doctors of that department).
// ─────────────────────────────────────────────────────────────────────────────

export interface DepartmentRow {
  id: string;
  name: string;
  openTime?: string | null;
  closeTime?: string | null;
}

interface Props {
  dept: DepartmentRow;
  /** Singular lower-case label used in messages ("department", "category"). */
  noun: string;
  canManage: boolean;
  /** Performs the delete and refreshes the list. Throwing keeps the dialog open. */
  onDelete: (id: string) => Promise<void> | void;
  /** Called after a successful edit so the parent can reload the list. */
  onSaved: () => Promise<void> | void;
}

const fieldClass =
  "w-full rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs text-zinc-800 font-semibold focus:border-brand focus:outline-none transition-all";

export function DepartmentActions({ dept, noun, canManage, onDelete, onSaved }: Props) {
  const [mode, setMode] = useState<null | "edit" | "delete">(null);
  const [name, setName] = useState(dept.name);
  const [openTime, setOpenTime] = useState(dept.openTime || "");
  const [closeTime, setCloseTime] = useState(dept.closeTime || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!canManage) return null;

  const close = () => {
    if (busy) return;
    setMode(null);
    setError("");
  };

  const openEdit = () => {
    setName(dept.name);
    setOpenTime(dept.openTime || "");
    setCloseTime(dept.closeTime || "");
    setError("");
    setMode("edit");
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await updateDepartmentServerFn({
        data: { id: dept.id, name, openTime: openTime || null, closeTime: closeTime || null },
      });
      await onSaved();
      setMode(null);
    } catch (err: any) {
      setError(err?.message || `Could not update the ${noun}`);
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onDelete(dept.id);
      setMode(null);
    } catch (err: any) {
      setError(err?.message || `Could not delete the ${noun}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="inline-flex items-center gap-4">
        <button
          type="button"
          onClick={openEdit}
          aria-label={`Edit ${dept.name} ${noun}`}
          className="text-brand font-bold hover:underline cursor-pointer"
        >
          Edit
        </button>
        <button
          type="button"
          onClick={() => {
            setError("");
            setMode("delete");
          }}
          aria-label={`Delete ${dept.name} ${noun}`}
          className="text-red-500 font-bold hover:underline cursor-pointer"
        >
          Delete
        </button>
      </div>

      {mode && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={close}
        >
          <div
            className="relative w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 text-left shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={close}
              aria-label="Close"
              className="absolute right-4 top-4 cursor-pointer rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
            >
              <X className="h-4 w-4" />
            </button>

            {mode === "delete" ? (
              <div className="space-y-4">
                <h3 className="text-sm font-extrabold text-zinc-900">Delete {noun}?</h3>
                <p className="text-xs font-medium leading-relaxed text-zinc-500">
                  Are you sure you want to delete <strong>{dept.name}</strong>? This cannot be
                  undone.
                </p>
                {error && <p className="text-[11px] font-bold text-red-600">{error}</p>}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={close}
                    disabled={busy}
                    className="cursor-pointer rounded-full border border-zinc-200 px-5 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={confirmDelete}
                    disabled={busy}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-red-600 px-5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                  >
                    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Delete
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={save} className="space-y-4">
                <h3 className="text-sm font-extrabold text-zinc-900">Edit {noun}</h3>
                <label className="block space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Name
                  </span>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={100}
                    required
                    className={fieldClass}
                  />
                </label>
                <div className="space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Working hours (optional)
                  </span>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-[10px] font-semibold text-zinc-500">Opens</span>
                      <input
                        type="time"
                        value={openTime}
                        onChange={(e) => setOpenTime(e.target.value)}
                        className={fieldClass}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[10px] font-semibold text-zinc-500">Closes</span>
                      <input
                        type="time"
                        value={closeTime}
                        onChange={(e) => setCloseTime(e.target.value)}
                        className={fieldClass}
                      />
                    </label>
                  </div>
                  <p className="text-[10px] font-medium text-zinc-400">
                    Appointment slots outside these hours are not offered for this {noun}. Leave
                    both empty for no limit.
                  </p>
                </div>
                {error && <p className="text-[11px] font-bold text-red-600">{error}</p>}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={close}
                    disabled={busy}
                    className="cursor-pointer rounded-full border border-zinc-200 px-5 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-black px-5 py-2 text-xs font-semibold text-white hover:bg-black/90 disabled:opacity-60"
                  >
                    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save changes
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
