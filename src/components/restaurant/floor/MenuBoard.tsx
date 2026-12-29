import {
  FileUp,
  ImagePlus,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import type { MenuDraftCategory, MenuDraftDish } from "../../../lib/restaurant-menu-draft";
import {
  deleteMenuCategoryOpsServerFn,
  deleteMenuDishOpsServerFn,
  importMenuCardServerFn,
  listMenuOpsServerFn,
  publishMenuDraftServerFn,
  saveMenuCategoryOpsServerFn,
  saveMenuDishOpsServerFn,
  setDishAvailabilityServerFn,
} from "../../../lib/restaurant-ops.server";
import { DIET_TYPES, dietLabel, floorAllows, formatMoney } from "../../../lib/restaurant-ops";
import { cn } from "../../../lib/utils";
import { FloatingMenu } from "../../ui/floating-menu";
import { Switch } from "../../ui/switch";
import { fileToDataUrl, imageToDataUrl } from "./files";

type Category = {
  id: string;
  name: string;
  description: string;
  sort: number;
  showOnQr: boolean;
};
type Dish = {
  id: string;
  name: string;
  description: string;
  priceMinor: number;
  diet: string;
  prepMinutes: number | null;
  photoUrl: string | null;
  available: boolean;
  chefsPick: boolean;
  categoryId: string | null;
  sort: number;
};
type DishDraft = {
  id: string;
  name: string;
  price: string;
  categoryId: string;
  description: string;
  diet: string;
  prepMinutes: string;
  photoUrl: string;
  sort: string;
  available: boolean;
  chefsPick: boolean;
};
type CategoryDraft = {
  id: string;
  name: string;
  description: string;
  sort: string;
  showOnQr: boolean;
};

const inputClass =
  "mt-1 block w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-800 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15";
const labelClass = "text-[10px] font-bold uppercase tracking-wider text-zinc-400";
const primary =
  "flex cursor-pointer items-center justify-center gap-1.5 rounded-full bg-zinc-950 px-4 py-2 text-xs font-bold text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40";
const secondary =
  "flex cursor-pointer items-center justify-center gap-1.5 rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs font-bold text-zinc-700 hover:bg-zinc-50";

const emptyDish = (categoryId: string): DishDraft => ({
  id: "",
  name: "",
  price: "",
  categoryId,
  description: "",
  diet: "veg",
  prepMinutes: "",
  photoUrl: "",
  sort: "1",
  available: true,
  chefsPick: false,
});

function Modal({
  title,
  wide,
  onClose,
  children,
}: {
  title: string;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-[68] flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm">
      <motion.div
        role="dialog"
        aria-label={title}
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className={cn(
          "flex max-h-[90vh] w-full flex-col rounded-3xl bg-white shadow-2xl",
          wide ? "max-w-3xl" : "max-w-lg",
        )}
      >
        <header className="flex items-center justify-between border-b border-zinc-100 px-5 py-4">
          <h3 className="text-sm font-bold text-zinc-900">{title}</h3>
          <button type="button" aria-label="Close" onClick={onClose} className="cursor-pointer">
            <X className="h-4 w-4 text-zinc-400" />
          </button>
        </header>
        <div className="min-h-0 overflow-y-auto p-5">{children}</div>
      </motion.div>
    </div>
  );
}

export function MenuBoard({ role }: { role: string }) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("all");
  const [categoryOpen, setCategoryOpen] = useState(false);
  const categoryAnchor = useRef<HTMLButtonElement>(null);
  const [dishDraft, setDishDraft] = useState<DishDraft | null>(null);
  const [categoryDraft, setCategoryDraft] = useState<CategoryDraft | null>(null);
  const [importing, setImporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const canWrite = floorAllows(role, "menu.write");

  const load = useCallback(async () => {
    const res = await listMenuOpsServerFn();
    if (!res.ok) setError(res.error);
    else {
      setError(null);
      setCategories(res.categories);
      setDishes(res.dishes);
    }
    setLoading(false);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const term = search.trim().toLowerCase();
  const shown = dishes.filter(
    (dish) => (tab === "all" || dish.categoryId === tab) && dish.name.toLowerCase().includes(term),
  );
  const current = categories.find((category) => category.id === tab);

  /** Runs a write, then closes the form on success. */
  async function run(write: () => Promise<{ ok: boolean; error?: string }>, done: () => void) {
    setSaving(true);
    setFormError(null);
    try {
      const res = await write();
      if (!res.ok) setFormError(res.error ?? "Something went wrong");
      else {
        done();
        await load();
      }
    } catch {
      setFormError("Could not save. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  const editDish = (dish: Dish) => {
    setFormError(null);
    setDishDraft({
      id: dish.id,
      name: dish.name,
      price: String(dish.priceMinor / 100),
      categoryId: dish.categoryId ?? "",
      description: dish.description,
      diet: dish.diet,
      prepMinutes: dish.prepMinutes == null ? "" : String(dish.prepMinutes),
      photoUrl: dish.photoUrl ?? "",
      sort: String(dish.sort || 1),
      available: dish.available,
      chefsPick: dish.chefsPick,
    });
  };

  if (loading) return <Loader2 className="mx-auto my-12 h-5 w-5 animate-spin text-zinc-300" />;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-zinc-900">Menu</h2>
          <p className="text-xs text-zinc-500">
            {dishes.length} {dishes.length === 1 ? "dish" : "dishes"} in {categories.length}{" "}
            {categories.length === 1 ? "category" : "categories"}. Changes are live for guests.
          </p>
        </div>
        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setImporting(true)}
              className="flex cursor-pointer items-center gap-1.5 rounded-full bg-gradient-to-r from-violet-600 to-fuchsia-500 px-4 py-2 text-xs font-bold text-white shadow-sm hover:opacity-90"
            >
              <Sparkles className="h-3.5 w-3.5" /> Upload menu card
            </button>
            <button
              type="button"
              className={secondary}
              onClick={() => {
                setFormError(null);
                setCategoryDraft({
                  id: "",
                  name: "",
                  description: "",
                  sort: String(categories.length + 1),
                  showOnQr: true,
                });
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Category
            </button>
            <button
              type="button"
              className={primary}
              onClick={() => {
                setFormError(null);
                setDishDraft(emptyDish(current?.id ?? ""));
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add dish
            </button>
          </div>
        ) : null}
      </div>

      {error ? <p className="text-xs font-semibold text-rose-600">{error}</p> : null}
      {notice ? (
        <p className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-700">
          {notice}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          ref={categoryAnchor}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={categoryOpen}
          onClick={() => setCategoryOpen((open) => !open)}
          className="cursor-pointer rounded-full bg-brand px-3.5 py-1.5 text-xs font-bold text-white"
        >
          {tab === "all" ? "All" : (categories.find((category) => category.id === tab)?.name ?? "All")}
        </button>
        <FloatingMenu
          open={categoryOpen}
          anchorRef={categoryAnchor}
          onClose={() => setCategoryOpen(false)}
          matchWidth={false}
          menuWidth={240}
        >
          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white py-1 shadow-lg">
            {[{ id: "all", name: "All" }, ...categories].map((category) => (
              <button
                key={category.id}
                type="button"
                onClick={() => {
                  setTab(category.id);
                  setCategoryOpen(false);
                }}
                className={cn(
                  "block w-full cursor-pointer px-3 py-2 text-left text-xs font-semibold",
                  tab === category.id ? "bg-brand/10 text-brand" : "text-zinc-700 hover:bg-zinc-50",
                )}
              >
                {category.name}
              </button>
            ))}
          </div>
        </FloatingMenu>
        <label className="relative ml-auto">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search dishes"
            aria-label="Search dishes"
            className="rounded-full border border-zinc-200 bg-white py-1.5 pl-9 pr-4 text-xs"
          />
        </label>
      </div>

      {current && canWrite ? (
        <div className="flex gap-3 text-[11px] font-bold">
          <button
            type="button"
            className="cursor-pointer text-brand"
            onClick={() => {
              setFormError(null);
              setCategoryDraft({ ...current, sort: String(current.sort) });
            }}
          >
            Edit "{current.name}"
          </button>
          <button
            type="button"
            className="cursor-pointer text-rose-600"
            onClick={() => {
              if (!window.confirm(`Delete "${current.name}"? Its dishes stay on the menu.`)) return;
              void deleteMenuCategoryOpsServerFn({ data: { id: current.id } }).then((res) => {
                if (!res.ok) setError(res.error);
                else {
                  setTab("all");
                  void load();
                }
              });
            }}
          >
            Delete category
          </button>
        </div>
      ) : null}

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-200 bg-white py-14 text-center">
          <UtensilsCrossed className="mx-auto h-7 w-7 text-zinc-300" />
          <p className="mt-2 text-xs font-semibold text-zinc-500">
            {dishes.length ? "No dishes match." : "Upload your menu card or add the first dish."}
          </p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {shown.map((dish) => (
            <article
              key={dish.id}
              className="relative overflow-hidden rounded-2xl border border-zinc-200 bg-white transition-shadow hover:shadow-md"
            >
              {dish.photoUrl ? (
                <img
                  src={dish.photoUrl}
                  alt={dish.name}
                  loading="lazy"
                  className={cn("h-32 w-full object-cover", !dish.available && "grayscale")}
                />
              ) : (
                <div className="flex h-32 items-center justify-center bg-gradient-to-br from-emerald-50 to-sky-50">
                  <UtensilsCrossed className="h-7 w-7 text-emerald-300" />
                </div>
              )}
              {dish.chefsPick ? (
                <motion.span
                  animate={{ scale: [1, 1.08, 1] }}
                  transition={{ repeat: Infinity, duration: 1.1, ease: "easeInOut" }}
                  className="absolute left-2 top-2 rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-bold text-white"
                >
                  Bestseller
                </motion.span>
              ) : null}
              <div className="space-y-2 p-3">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-bold text-zinc-900">{dish.name}</h3>
                  <p className="text-sm font-black text-zinc-900">{formatMoney(dish.priceMinor)}</p>
                </div>
                <p className="text-[10px] font-bold uppercase text-zinc-400">
                  {dietLabel(dish.diet)}
                </p>
                {dish.description ? (
                  <p className="line-clamp-2 text-[11px] text-zinc-500">{dish.description}</p>
                ) : null}
                {canWrite ? (
                  <div className="flex items-center justify-between border-t border-zinc-100 pt-2">
                    <label className="flex items-center gap-2 text-[11px] font-semibold text-zinc-500">
                      <Switch
                        checked={dish.available}
                        onCheckedChange={(available) =>
                          void setDishAvailabilityServerFn({
                            data: { id: dish.id, available },
                          }).then(load)
                        }
                        className="data-[state=checked]:bg-emerald-500 data-[state=unchecked]:bg-zinc-200"
                      />
                      {dish.available ? "Available" : "Sold out"}
                    </label>
                    <span className="flex gap-1">
                      <button
                        type="button"
                        aria-label={`Edit ${dish.name}`}
                        onClick={() => editDish(dish)}
                        className="cursor-pointer rounded-lg border border-zinc-200 p-1.5 text-zinc-500 hover:text-brand"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${dish.name}`}
                        onClick={() => {
                          if (!window.confirm(`Delete "${dish.name}"?`)) return;
                          void deleteMenuDishOpsServerFn({ data: { id: dish.id } }).then(load);
                        }}
                        className="cursor-pointer rounded-lg border border-zinc-200 p-1.5 text-zinc-500 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  </div>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}

      {dishDraft ? (
        <Modal title={dishDraft.id ? "Edit dish" : "Add dish"} onClose={() => setDishDraft(null)}>
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(
                () =>
                  saveMenuDishOpsServerFn({
                    data: {
                      ...dishDraft,
                      id: dishDraft.id || undefined,
                      sort: Number(dishDraft.sort) || 1,
                    },
                  }),
                () => setDishDraft(null),
              );
            }}
          >
            <label className="flex h-36 cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded-2xl border-2 border-dashed border-zinc-200 bg-zinc-50 text-[11px] font-semibold text-zinc-400 hover:border-brand hover:text-brand sm:col-span-2">
              {dishDraft.photoUrl ? (
                <img src={dishDraft.photoUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <>
                  <ImagePlus className="h-6 w-6" /> Add a photo
                </>
              )}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  imageToDataUrl(file, 800)
                    .then((photoUrl) => setDishDraft((d) => (d ? { ...d, photoUrl } : d)))
                    .catch((err: Error) => setFormError(err.message));
                }}
              />
            </label>
            <label className="sm:col-span-2">
              <span className={labelClass}>Name</span>
              <input
                required
                value={dishDraft.name}
                onChange={(e) => setDishDraft({ ...dishDraft, name: e.target.value })}
                className={inputClass}
              />
            </label>
            <label>
              <span className={labelClass}>Price (₹)</span>
              <input
                required
                type="number"
                min={0}
                step="0.01"
                value={dishDraft.price}
                onChange={(e) => setDishDraft({ ...dishDraft, price: e.target.value })}
                className={inputClass}
              />
            </label>
            <label>
              <span className={labelClass}>Category</span>
              <select
                value={dishDraft.categoryId}
                onChange={(e) => setDishDraft({ ...dishDraft, categoryId: e.target.value })}
                className={inputClass}
              >
                <option value="">No category</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={labelClass}>Food type</span>
              <select
                value={dishDraft.diet}
                onChange={(e) => setDishDraft({ ...dishDraft, diet: e.target.value })}
                className={inputClass}
              >
                {DIET_TYPES.map((diet) => (
                  <option key={diet} value={diet}>
                    {dietLabel(diet)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={labelClass}>Prep minutes</span>
              <input
                type="number"
                min={0}
                max={300}
                value={dishDraft.prepMinutes}
                onChange={(e) => setDishDraft({ ...dishDraft, prepMinutes: e.target.value })}
                className={inputClass}
              />
            </label>
            <label className="sm:col-span-2">
              <span className={labelClass}>Description</span>
              <textarea
                rows={2}
                maxLength={1000}
                value={dishDraft.description}
                onChange={(e) => setDishDraft({ ...dishDraft, description: e.target.value })}
                className={inputClass}
              />
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-zinc-700 sm:col-span-2">
              <input
                type="checkbox"
                checked={dishDraft.chefsPick}
                onChange={(e) => setDishDraft({ ...dishDraft, chefsPick: e.target.checked })}
              />
              Bestseller
            </label>
            {formError ? (
              <p className="text-xs font-semibold text-rose-600 sm:col-span-2">{formError}</p>
            ) : null}
            <button type="submit" disabled={saving} className={cn(primary, "sm:col-span-2")}>
              {saving ? "Saving…" : "Save dish"}
            </button>
          </form>
        </Modal>
      ) : null}

      {categoryDraft ? (
        <Modal
          title={categoryDraft.id ? "Edit category" : "Add category"}
          onClose={() => setCategoryDraft(null)}
        >
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(
                () =>
                  saveMenuCategoryOpsServerFn({
                    data: {
                      ...categoryDraft,
                      id: categoryDraft.id || undefined,
                      sort: Number(categoryDraft.sort) || 1,
                    },
                  }),
                () => setCategoryDraft(null),
              );
            }}
          >
            <label className="block">
              <span className={labelClass}>Name</span>
              <input
                required
                value={categoryDraft.name}
                onChange={(e) => setCategoryDraft({ ...categoryDraft, name: e.target.value })}
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className={labelClass}>Description</span>
              <input
                value={categoryDraft.description}
                onChange={(e) =>
                  setCategoryDraft({ ...categoryDraft, description: e.target.value })
                }
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className={labelClass}>Position</span>
              <input
                type="number"
                value={categoryDraft.sort}
                onChange={(e) => setCategoryDraft({ ...categoryDraft, sort: e.target.value })}
                className={inputClass}
              />
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-zinc-700">
              <input
                type="checkbox"
                checked={categoryDraft.showOnQr}
                onChange={(e) => setCategoryDraft({ ...categoryDraft, showOnQr: e.target.checked })}
              />
              Show to guests on the QR menu
            </label>
            {formError ? <p className="text-xs font-semibold text-rose-600">{formError}</p> : null}
            <button type="submit" disabled={saving} className={cn(primary, "w-full")}>
              {saving ? "Saving…" : "Save category"}
            </button>
          </form>
        </Modal>
      ) : null}

      {importing ? (
        <MenuImport
          onClose={() => setImporting(false)}
          onPublished={(added, skipped) => {
            setImporting(false);
            setNotice(
              `${added} dishes are now live${skipped ? `, ${skipped} already on the menu were skipped` : ""}.`,
            );
            void load();
          }}
        />
      ) : null}
    </section>
  );
}

/** Upload a menu card, check what the AI read, then publish it. */
function MenuImport({
  onClose,
  onPublished,
}: {
  onClose: () => void;
  onPublished: (added: number, skipped: number) => void;
}) {
  const [draft, setDraft] = useState<MenuDraftCategory[] | null>(null);
  const [busy, setBusy] = useState<"" | "reading" | "publishing">("");
  const [error, setError] = useState<string | null>(null);

  async function read(list: FileList | null) {
    if (!list?.length) return;
    setError(null);
    setBusy("reading");
    try {
      const files = await Promise.all(
        [...list].map(async (file) => {
          if (file.size > 5 * 1024 * 1024) throw new Error("Each file must be under 5 MB");
          // Photos are shrunk so a phone picture uploads quickly and stays readable.
          const url =
            file.type === "application/pdf"
              ? await fileToDataUrl(file)
              : await imageToDataUrl(file, 2000);
          const [head, base64] = url.split(",");
          return { mimeType: head.slice(5, head.indexOf(";")), base64 };
        }),
      );
      const res = await importMenuCardServerFn({ data: { files } });
      if (!res.ok) setError(res.error);
      else setDraft(res.categories);
    } catch (err) {
      setError((err as Error).message || "The menu card could not be read");
    } finally {
      setBusy("");
    }
  }

  async function publish() {
    if (!draft) return;
    setError(null);
    setBusy("publishing");
    try {
      const res = await publishMenuDraftServerFn({ data: { categories: draft } });
      if (!res.ok) setError(res.error);
      else onPublished(res.added, res.skipped);
    } catch {
      setError("Could not publish. Check your connection and try again.");
    } finally {
      setBusy("");
    }
  }

  const change = (c: number, d: number, patch: Partial<MenuDraftDish> | null) =>
    setDraft((current) =>
      (current ?? [])
        .map((category, i) =>
          i !== c
            ? category
            : {
                ...category,
                dishes: patch
                  ? category.dishes.map((dish, j) => (j === d ? { ...dish, ...patch } : dish))
                  : category.dishes.filter((_, j) => j !== d),
              },
        )
        .filter((category) => category.dishes.length > 0),
    );

  const total = draft?.reduce((sum, category) => sum + category.dishes.length, 0) ?? 0;
  const unpriced =
    draft?.reduce((sum, category) => sum + category.dishes.filter((d) => !d.price).length, 0) ?? 0;

  return (
    <Modal title="Upload menu card" wide onClose={onClose}>
      {!draft ? (
        <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-violet-200 bg-violet-50/50 px-4 py-14 text-center hover:border-violet-400">
          {busy === "reading" ? (
            <>
              <Loader2 className="h-8 w-8 animate-spin text-violet-500" />
              <span className="text-sm font-bold text-zinc-800">Reading your menu…</span>
              <span className="text-xs text-zinc-500">This can take up to a minute.</span>
            </>
          ) : (
            <>
              <FileUp className="h-8 w-8 text-violet-500" />
              <span className="text-sm font-bold text-zinc-800">
                Choose photos or a PDF of your menu
              </span>
              <span className="text-xs text-zinc-500">
                Up to 4 pages, 5 MB each. You check everything before it goes live.
              </span>
            </>
          )}
          <input
            type="file"
            multiple
            disabled={busy !== ""}
            accept="image/png,image/jpeg,image/webp,application/pdf"
            className="sr-only"
            onChange={(event) => void read(event.target.files)}
          />
        </label>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-zinc-600">
            Found {total} dishes. Check names, prices and food type before publishing.
            {unpriced ? (
              <strong className="text-amber-700">
                {" "}
                {unpriced} still {unpriced === 1 ? "needs" : "need"} a price.
              </strong>
            ) : null}
          </p>
          {draft.map((category, c) => (
            <div key={c} className="space-y-2">
              <input
                value={category.name}
                aria-label="Category name"
                onChange={(e) =>
                  setDraft(draft.map((x, i) => (i === c ? { ...x, name: e.target.value } : x)))
                }
                className="w-full border-b border-zinc-200 py-1 text-sm font-bold text-zinc-900 focus:border-brand focus:outline-none"
              />
              {category.dishes.map((dish, d) => (
                <div key={d} className="grid grid-cols-[1fr_5rem_6rem_auto] items-center gap-2">
                  <input
                    value={dish.name}
                    aria-label="Dish name"
                    title={dish.description}
                    onChange={(e) => change(c, d, { name: e.target.value })}
                    className="rounded-lg border border-zinc-200 px-2 py-1.5 text-xs"
                  />
                  <input
                    value={dish.price}
                    inputMode="decimal"
                    placeholder="Price"
                    aria-label={`Price of ${dish.name}`}
                    onChange={(e) => change(c, d, { price: e.target.value })}
                    className={cn(
                      "rounded-lg border px-2 py-1.5 text-xs",
                      dish.price ? "border-zinc-200" : "border-amber-400 bg-amber-50",
                    )}
                  />
                  <select
                    value={dish.diet}
                    aria-label={`Food type of ${dish.name}`}
                    onChange={(e) =>
                      change(c, d, { diet: e.target.value as MenuDraftDish["diet"] })
                    }
                    className="rounded-lg border border-zinc-200 px-1 py-1.5 text-xs"
                  >
                    {DIET_TYPES.map((diet) => (
                      <option key={diet} value={diet}>
                        {dietLabel(diet)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    aria-label={`Remove ${dish.name}`}
                    onClick={() => change(c, d, null)}
                    className="cursor-pointer text-zinc-400 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ))}
          <div className="sticky -bottom-5 -mx-5 flex justify-end gap-2 border-t border-zinc-100 bg-white px-5 py-3">
            <button type="button" className={secondary} onClick={() => setDraft(null)}>
              Upload again
            </button>
            <button
              type="button"
              disabled={busy !== "" || total === 0 || unpriced > 0}
              onClick={() => void publish()}
              className={primary}
            >
              {busy === "publishing" ? "Publishing…" : "Approve and go live"}
            </button>
          </div>
        </div>
      )}
      {error ? <p className="mt-3 text-xs font-semibold text-rose-600">{error}</p> : null}
    </Modal>
  );
}
