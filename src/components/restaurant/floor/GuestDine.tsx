import {
  ArrowLeft,
  BellRing,
  BookOpen,
  ChefHat,
  Check,
  CircleCheck,
  CircleX,
  Clock,
  ConciergeBell,
  Download,
  Flame,
  Gamepad2,
  GlassWater,
  Grid3x3,
  HandPlatter,
  Hourglass,
  House,
  Leaf,
  Minus,
  PartyPopper,
  Plus,
  ReceiptText,
  Search,
  Send,
  ShoppingCart,
  Smile,
  Soup,
  Sparkles,
  Star,
  ThumbsUp,
  Truck,
  UtensilsCrossed,
  Wifi,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import {
  claimDinePaymentServerFn,
  createDineRequestServerFn,
  generateGuestBillServerFn,
  previewGuestBillServerFn,
  getDineBillProfileServerFn,
  getDineOrderServerFn,
  getDinePageServerFn,
  listTableRequestsServerFn,
  placeDineOrderServerFn,
  submitDineFeedbackServerFn,
} from "../../../lib/restaurant-ops.server";
import {
  balanceMinor,
  computeBill,
  dietLabel,
  formatMoney,
  guestStatusLine,
  trackerStep,
  TRACKER_STEPS,
  upiPayLink,
  wifiPayload,
  type DietType,
} from "../../../lib/restaurant-ops";
import { GoogleMark, SocialIcon } from "../../reviews/SocialIcon";
import { SOCIAL_PLATFORM_INFO, isSocialPlatform } from "../../../lib/reviews-model";
import { downloadBillPdf } from "./bill-pdf";

type Dish = {
  id: string;
  name: string;
  description: string;
  priceMinor: number;
  diet: DietType | string;
  prepMinutes: number | null;
  photoUrl: string | null;
  available: boolean;
  chefsPick: boolean;
};

/**
 * A short, friendly two-note chime (and a buzz on phones) for the "you have
 * not ordered yet" reminder. Browsers allow sound once the guest has touched
 * the page, which they have by the time the reminder comes; if not, it is
 * silent and the pop-up still shows.
 */
function playNudgeSound() {
  try {
    navigator.vibrate?.([180, 90, 180]);
  } catch {
    /* no vibration on this device */
  }
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const notes = [
      { at: 0, freq: 880 },
      { at: 0.18, freq: 1175 },
      { at: 0.5, freq: 880 },
      { at: 0.68, freq: 1175 },
    ];
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = note.freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + note.at);
      gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + note.at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + note.at + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + note.at);
      osc.stop(ctx.currentTime + note.at + 0.18);
    }
    window.setTimeout(() => void ctx.close(), 1200);
  } catch {
    /* sound is a nice-to-have */
  }
}

type MenuPayload = {
  restaurantName: string;
  whatsappPhone: string;
  tableName: string;
  area: string;
  welcomeMessage: string;
  orderingEnabled: boolean;
  requirePhone: boolean;
  currency: string;
  serviceHundredths: number;
  taxHundredths: number;
  taxes?: { name: string; hundredths: number }[];
  wifi: { ssid: string; security: "wpa" | "open"; password: string } | null;
  logo?: string;
  serverName?: string | null;
  /** Seconds since the QR was opened for this sitting; null when not tracked. */
  idleSeconds?: number | null;
  hasOrder?: boolean;
  categories: { id: string; name: string; dishes: Dish[] }[];
  more: Dish[];
  chefsPicks: Dish[];
};

type CartLine = { itemId: string; quantity: number; note: string };

const btn =
  "flex cursor-pointer items-center justify-center gap-2 rounded-full border border-zinc-200 bg-white px-4 py-3 text-sm font-semibold text-zinc-700 shadow-xs transition-transform active:scale-[0.97]";

function ordersKey(token: string) {
  return `bmt_dine_orders_${token}`;
}
function cartKey(token: string) {
  return `bmt_dine_cart_${token}`;
}
function guestKey(token: string) {
  return `bmt_dine_guest_${token}`;
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function DietMark({ diet }: { diet: string }) {
  const veg = diet === "veg" || diet === "vegan";
  const color =
    diet === "egg" ? "border-amber-500" : veg ? "border-emerald-500" : "border-rose-400";
  const dot = diet === "egg" ? "bg-amber-500" : veg ? "bg-emerald-500" : "bg-rose-400";
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
      <span
        className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border ${color}`}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      </span>
      {dietLabel(diet)}
    </span>
  );
}

export function GuestDine({ token }: { token: string }) {
  const [menu, setMenu] = useState<MenuPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"home" | "menu" | "cart" | "wifi" | "play">("home");
  const [query, setQuery] = useState("");
  const [vegOnly, setVegOnly] = useState(false);
  const [category, setCategory] = useState("all");
  const [cart, setCart] = useState<CartLine[]>([]);
  // Reminders at 5 and 10 minutes when the guest opened the QR but has not ordered.
  const [nudge, setNudge] = useState<1 | 2 | null>(null);
  const idleBase = useRef<number | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [kitchenNote, setKitchenNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [billAsk, setBillAsk] = useState(false);
  const [issued, setIssued] = useState<IssuedBill | null>(null);
  const [tracked, setTracked] = useState<string[]>([]);
  const [requestNote, setRequestNote] = useState("");
  const [game, setGame] = useState<"match" | "rush" | null>(null);

  const scanned = useRef(false);
  const load = useCallback(async () => {
    // The first load after opening the QR seats the guest; refreshes do not.
    const scan = !scanned.current;
    scanned.current = true;
    const res = await getDinePageServerFn({ data: { token, scan } });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setMenu(res);
    setError(null);
  }, [token]);

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("view");
    if (asked === "play" || asked === "menu") setView(asked);
    const saved = readJson<CartLine[]>(cartKey(token), []);
    const guest = readJson<{ name?: string; phone?: string }>(guestKey(token), {});
    setCart(saved);
    setName(guest.name ?? "");
    setPhone(guest.phone ?? "");
    setTracked(readJson<string[]>(ordersKey(token), []));
    void load();
  }, [load, token]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [load]);

  // The server says how long ago the QR was opened; the reminders count from there.
  useEffect(() => {
    if (!menu) return;
    if (menu.hasOrder !== false || menu.idleSeconds == null) {
      idleBase.current = null;
      setNudge(null);
      return;
    }
    const base = Date.now() - menu.idleSeconds * 1000;
    if (idleBase.current == null || Math.abs(idleBase.current - base) > 120_000) {
      idleBase.current = base;
    }
  }, [menu]);

  useEffect(() => {
    const tick = () => {
      const base = idleBase.current;
      if (base == null) return;
      const minutes = (Date.now() - base) / 60000;
      const stage = minutes >= 10 ? 2 : minutes >= 5 ? 1 : 0;
      if (!stage) return;
      const key = `bmt_order_nudge_${token}_${Math.round(base / 60000)}_${stage}`;
      try {
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, "1");
      } catch {
        /* without storage the reminder may show again after a reload */
      }
      setNudge(stage);
      playNudgeSound();
    };
    tick();
    const timer = window.setInterval(tick, 10_000);
    return () => window.clearInterval(timer);
  }, [token]);

  useEffect(() => {
    localStorage.setItem(cartKey(token), JSON.stringify(cart));
  }, [cart, token]);

  const dishes = useMemo(() => {
    if (!menu) return [];
    return [...menu.categories.flatMap((category) => category.dishes), ...menu.more];
  }, [menu]);

  const byId = useMemo(() => new Map(dishes.map((dish) => [dish.id, dish])), [dishes]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return dishes.filter((dish) => {
      if (vegOnly && dish.diet !== "veg" && dish.diet !== "vegan") return false;
      if (category !== "all") {
        const inCategory = menu?.categories.some(
          (item) => item.id === category && item.dishes.some((row) => row.id === dish.id),
        );
        const inMore = category === "more" && menu?.more.some((row) => row.id === dish.id);
        if (!inCategory && !inMore) return false;
      }
      if (!q) return true;
      return dish.name.toLowerCase().includes(q) || dish.description.toLowerCase().includes(q);
    });
  }, [category, dishes, menu, query, vegOnly]);

  const bill = useMemo(() => {
    if (!menu) return null;
    const subtotal = cart.reduce(
      (sum, line) => sum + (byId.get(line.itemId)?.priceMinor ?? 0) * line.quantity,
      0,
    );
    return computeBill({
      subtotalMinor: subtotal,
      serviceHundredths: menu.serviceHundredths,
      taxHundredths: menu.taxes?.length ? 0 : menu.taxHundredths,
      taxes: menu.taxes,
      discountMinor: 0,
    });
  }, [byId, cart, menu]);

  function add(dish: Dish) {
    if (!dish.available) return;
    setCart((current) => {
      const found = current.find((line) => line.itemId === dish.id);
      if (!found) return [...current, { itemId: dish.id, quantity: 1, note: "" }];
      if (found.quantity >= 50) return current;
      return current.map((line) =>
        line.itemId === dish.id ? { ...line, quantity: line.quantity + 1 } : line,
      );
    });
  }

  function remove(id: string) {
    setCart((rows) =>
      rows.flatMap((row) =>
        row.itemId !== id
          ? [row]
          : row.quantity === 1
            ? []
            : [{ ...row, quantity: row.quantity - 1 }],
      ),
    );
  }

  async function callStaff(type: "waiter" | "water" | "bill" | "cleaning") {
    setNotice(null);
    const res = await createDineRequestServerFn({
      data: { token, type, note: requestNote, orderToken: tracked[0] || "" },
    });
    setNotice(
      !res.ok
        ? res.error
        : res.already
          ? "Staff are already on the way."
        : res.waiterName
          ? `${res.waiterName} is coming to your table.`
          : "Asked. Someone will come to the table.",
    );
  }

  async function place() {
    if (!menu || !bill) return;
    setBusy(true);
    setNotice(null);
    const res = await placeDineOrderServerFn({
      data: { token, name, phone, kitchenNote, lines: cart },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice(res.error);
      void load();
      return;
    }
    localStorage.setItem(guestKey(token), JSON.stringify({ name, phone }));
    const previous = readJson<string[]>(ordersKey(token), []);
    // Dishes added to an open order keep the same tracking link.
    localStorage.setItem(
      ordersKey(token),
      JSON.stringify(
        [res.trackingToken, ...previous.filter((item) => item !== res.trackingToken)].slice(0, 10),
      ),
    );
    setCart([]);
    window.location.assign(`/dine/order/${res.trackingToken}`);
  }

  if (error) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md items-center justify-center bg-slate-50 px-5">
        <p className="text-center text-sm font-semibold text-zinc-700">{error}</p>
      </main>
    );
  }
  if (!menu || !bill) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-3 bg-slate-50 px-5">
        <motion.span
          animate={{ rotate: 360 }}
          transition={{ repeat: Infinity, duration: 1.6, ease: "linear" }}
          className="text-brand"
        >
          <UtensilsCrossed className="h-9 w-9" />
        </motion.span>
        <p className="text-sm font-semibold text-zinc-500">Setting your table…</p>
      </main>
    );
  }

  const showPicks = category === "all" && !query.trim() && !vegOnly;
  const count = cart.reduce((n, line) => n + line.quantity, 0);
  const quantityOf = (id: string) => cart.find((line) => line.itemId === id)?.quantity ?? 0;
  const card = (dish: Dish) => (
    <DishCard
      key={dish.id}
      dish={dish}
      currency={menu.currency}
      quantity={menu.orderingEnabled ? quantityOf(dish.id) : 0}
      canOrder={menu.orderingEnabled}
      onAdd={() => add(dish)}
      onRemove={() => remove(dish.id)}
    />
  );

  const tiles: {
    label: string;
    icon: LucideIcon;
    tone: string;
    onClick?: () => void;
    href?: string;
    disabled?: boolean;
  }[] = [
    {
      label: "Browse menu",
      icon: BookOpen,
      tone: "border-orange-100 bg-orange-50 text-orange-600",
      onClick: () => setView("menu"),
    },
    {
      label: count ? `Your order (${count})` : "Your order",
      icon: ShoppingCart,
      tone: "border-violet-100 bg-violet-50 text-violet-600",
      onClick: () => setView("cart"),
      disabled: !menu.orderingEnabled,
    },
    {
      label: "Track order",
      icon: Truck,
      tone: "border-blue-100 bg-blue-50 text-blue-600",
      href: tracked[0] ? `/dine/order/${tracked[0]}` : undefined,
      disabled: !tracked[0],
    },
    {
      label: "Call waiter",
      icon: ConciergeBell,
      tone: "border-emerald-100 bg-emerald-50 text-emerald-600",
      onClick: () => void callStaff("waiter"),
    },
    {
      label: "Water",
      icon: GlassWater,
      tone: "border-cyan-100 bg-cyan-50 text-cyan-600",
      onClick: () => void callStaff("water"),
    },
    {
      label: "Get the bill",
      icon: ReceiptText,
      tone: "border-amber-100 bg-amber-50 text-amber-600",
      onClick: () => setBillAsk(true),
    },
    {
      label: "Clean table",
      icon: Sparkles,
      tone: "border-teal-100 bg-teal-50 text-teal-600",
      onClick: () => void callStaff("cleaning"),
    },
    {
      label: "Wi-Fi",
      icon: Wifi,
      tone: "border-indigo-100 bg-indigo-50 text-indigo-600",
      onClick: () => setView("wifi"),
      disabled: !menu.wifi,
    },
    {
      label: "Play while you wait",
      icon: Gamepad2,
      tone: "border-rose-100 bg-rose-50 text-rose-500",
      onClick: () => setView("play"),
    },
  ];

  return (
    <main className="mx-auto min-h-screen max-w-md bg-slate-50 pb-28 text-zinc-800">
      <header className="relative overflow-hidden rounded-b-[2rem] bg-gradient-to-br from-blue-100 via-indigo-50 to-rose-50 px-5 pb-6 pt-7">
        <motion.span
          aria-hidden
          animate={{ y: [0, -8, 0], rotate: [0, 8, 0] }}
          transition={{ repeat: Infinity, duration: 4 }}
          className="absolute -right-2 top-5 text-brand/15"
        >
          <Soup className="h-24 w-24" />
        </motion.span>
        <p className="text-xs font-semibold uppercase tracking-widest text-brand">
          {menu.restaurantName}
        </p>
        {menu.logo ? (
          <img
            src={menu.logo}
            alt=""
            className="mx-auto mt-3 h-16 w-16 rounded-2xl bg-white object-contain p-1"
          />
        ) : null}
        <h1 className="mt-1 text-3xl font-bold">{menu.tableName}</h1>
        {menu.area ? <p className="text-sm text-zinc-500">{menu.area}</p> : null}
        <p className="mt-2 text-sm font-medium">
          {menu.welcomeMessage || "Hungry? Order right from your table."}
        </p>
      </header>

      <div className="px-4">
        {!menu.orderingEnabled ? (
          <p className="mt-4 rounded-2xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-700">
            Ordering from the table is paused. You can still browse the menu and call staff.
          </p>
        ) : null}
        <AnimatePresence>
          {notice ? (
            <motion.p
              role="status"
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="mt-4 rounded-2xl border border-brand/15 bg-brand/5 px-4 py-3 text-sm font-semibold text-brand"
            >
              {notice}
            </motion.p>
          ) : null}
        </AnimatePresence>
        <RequestWatch token={token} />
        {issued ? (
          <BillSuccess
            issued={issued}
            tableToken={token}
            onOrderMore={() => {
              setIssued(null);
              setView("menu");
            }}
          />
        ) : null}
        <BillDesk
          open={billAsk}
          tableToken={token}
          onClose={() => setBillAsk(false)}
          onGenerated={(result) => {
            setBillAsk(false);
            setIssued(result);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
        <AnimatePresence>
          {nudge ? (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
              onClick={() => setNudge(null)}
            >
              <motion.div
                role="alertdialog"
                aria-labelledby="order-nudge-title"
                initial={{ y: 24, scale: 0.96 }}
                animate={{ y: 0, scale: 1 }}
                exit={{ y: 24, opacity: 0 }}
                className="w-full max-w-sm rounded-3xl bg-white p-5 text-center shadow-2xl"
                onClick={(event) => event.stopPropagation()}
              >
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600">
                  <UtensilsCrossed className="h-6 w-6" />
                </span>
                <h2 id="order-nudge-title" className="mt-3 text-lg font-bold text-zinc-900">
                  You haven&apos;t ordered anything yet
                </h2>
                <p className="mt-1 text-sm text-zinc-500">
                  {nudge === 1
                    ? "Order now and the kitchen starts on it right away."
                    : "Still deciding? Order now so your table stays yours."}
                </p>
                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setNudge(null)}
                    className="flex-1 cursor-pointer rounded-full border border-zinc-200 py-2.5 text-sm font-semibold text-zinc-700"
                  >
                    Not yet
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNudge(null);
                      setView("menu");
                    }}
                    className="flex-1 cursor-pointer rounded-full bg-brand py-2.5 text-sm font-semibold text-white"
                  >
                    Order now
                  </button>
                </div>
              </motion.div>
            </motion.div>
          ) : null}
        </AnimatePresence>

        {view === "home" ? (
          <div className="mt-5 grid grid-cols-2 gap-3">
            {menu.serverName ? (
              <p className="col-span-2 text-xs font-semibold text-zinc-500">
                Calls from this table ring {menu.serverName}.
              </p>
            ) : null}
            {tiles.map((tile, index) => {
              const inner = (
                <>
                  <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white shadow-xs">
                    <tile.icon className="h-5 w-5" />
                  </span>
                  <span className="text-sm font-semibold leading-tight text-zinc-700">
                    {tile.label}
                  </span>
                </>
              );
              const className = `flex h-28 w-full flex-col items-start justify-between rounded-3xl border ${tile.tone} p-4 text-left ${tile.disabled ? "opacity-40" : ""} ${index === tiles.length - 1 ? "col-span-2" : ""}`;
              const motionProps = {
                initial: { opacity: 0, y: 18 },
                animate: { opacity: tile.disabled ? 0.4 : 1, y: 0 },
                transition: { delay: index * 0.05 },
                whileTap: { scale: 0.95 },
                className,
              };
              return tile.href ? (
                <motion.a key={tile.label} href={tile.href} {...motionProps}>
                  {inner}
                </motion.a>
              ) : (
                <motion.button
                  key={tile.label}
                  type="button"
                  disabled={tile.disabled}
                  onClick={tile.onClick}
                  {...motionProps}
                >
                  {inner}
                </motion.button>
              );
            })}
            <label className="col-span-2 text-xs font-semibold text-zinc-500">
              Note for staff
              <input
                value={requestNote}
                maxLength={300}
                onChange={(event) => setRequestNote(event.target.value)}
                placeholder="Optional"
                className="mt-1 w-full rounded-full border border-zinc-200 bg-white px-4 py-2.5 text-sm font-normal text-zinc-800"
              />
            </label>
          </div>
        ) : null}

        {view === "menu" || view === "cart" ? (
          <div className="mt-4">
            <div className="flex gap-1 rounded-full bg-white p-1 shadow-sm">
              {(
                [
                  ["home", "Home", House],
                  ["menu", "Menu", BookOpen],
                  ["cart", count ? `Cart (${count})` : "Cart", ShoppingCart],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setView(id)}
                  className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full py-2 text-xs font-semibold ${view === id ? "bg-brand/10 text-brand" : "text-zinc-500"}`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>
            {view === "menu" ? (
              <>
                <div className="sticky top-0 z-10 -mx-4 bg-slate-50/95 px-4 pb-2 pt-3 backdrop-blur">
                  <div className="relative">
                    <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                    <input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search dishes"
                      aria-label="Search dishes"
                      className="w-full rounded-full border border-zinc-200 bg-white py-2.5 pl-10 pr-4 text-sm focus:border-brand focus:outline-none"
                    />
                  </div>
                  <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                    <Chip on={vegOnly} onClick={() => setVegOnly((value) => !value)}>
                      <Leaf className="h-3.5 w-3.5 text-emerald-500" /> Veg only
                    </Chip>
                    <Chip on={category === "all"} onClick={() => setCategory("all")}>
                      All
                    </Chip>
                    {menu.categories.map((item) => (
                      <Chip
                        key={item.id}
                        on={category === item.id}
                        onClick={() => setCategory(item.id)}
                      >
                        {item.name}
                      </Chip>
                    ))}
                    {menu.more.length ? (
                      <Chip on={category === "more"} onClick={() => setCategory("more")}>
                        More
                      </Chip>
                    ) : null}
                  </div>
                </div>
                {showPicks && menu.chefsPicks.length ? (
                  <section className="mt-2">
                    <h2 className="flex items-center gap-1.5 text-base font-bold">
                      <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-bold text-white">
                        Bestsellers
                      </span>
                    </h2>
                    <div className="mt-2 flex snap-x gap-3 overflow-x-auto pb-2">
                      {menu.chefsPicks.map((dish) => (
                        <motion.button
                          key={dish.id}
                          type="button"
                          whileTap={{ scale: 0.95 }}
                          disabled={!menu.orderingEnabled}
                          onClick={() => add(dish)}
                          className="relative flex h-36 w-32 shrink-0 snap-start flex-col overflow-hidden rounded-3xl border border-amber-100 bg-amber-50 text-left shadow-xs"
                        >
                          {dish.photoUrl ? (
                            <img
                              src={dish.photoUrl}
                              alt=""
                              className="absolute inset-0 h-full w-full object-cover"
                            />
                          ) : (
                            <Soup className="mx-auto mt-6 h-10 w-10 shrink-0 text-amber-400" />
                          )}
                          <span className="absolute inset-x-0 bottom-0 bg-white/90 p-2.5 backdrop-blur">
                            <span className="block text-xs font-semibold leading-tight">
                              {dish.name}
                            </span>
                            <span className="text-[11px] font-semibold">
                              {formatMoney(dish.priceMinor, menu.currency)}
                              {quantityOf(dish.id) ? ` · ${quantityOf(dish.id)} added` : ""}
                            </span>
                          </span>
                        </motion.button>
                      ))}
                    </div>
                  </section>
                ) : null}
                <div className="mt-3 space-y-3">
                  {visible.map(card)}
                  {visible.length === 0 ? (
                    <p className="py-6 text-center text-sm text-zinc-500">No dishes match.</p>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="mt-4 space-y-3">
                {cart.length === 0 ? (
                  <div className="py-8 text-center">
                    <UtensilsCrossed className="mx-auto h-10 w-10 text-zinc-300" />
                    <p className="mt-2 text-sm font-semibold text-zinc-500">Your cart is empty.</p>
                    <button
                      type="button"
                      onClick={() => setView("menu")}
                      className="mt-3 cursor-pointer rounded-full bg-brand/10 px-5 py-2 text-xs font-semibold text-brand"
                    >
                      Browse the menu
                    </button>
                  </div>
                ) : null}
                <AnimatePresence>
                  {cart.map((line) => {
                    const dish = byId.get(line.itemId);
                    if (!dish) return null;
                    return (
                      <motion.div
                        key={line.itemId}
                        layout
                        initial={{ opacity: 0, x: 20 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -20 }}
                        className="rounded-3xl bg-white p-3 shadow-sm"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-bold">{dish.name}</p>
                            <p className="text-xs font-semibold text-brand">
                              {formatMoney(dish.priceMinor * line.quantity, menu.currency)}
                            </p>
                          </div>
                          <Stepper
                            name={dish.name}
                            quantity={line.quantity}
                            onAdd={() => add(dish)}
                            onRemove={() => remove(line.itemId)}
                          />
                        </div>
                        <input
                          value={line.note}
                          maxLength={300}
                          placeholder="Note for this dish (less spicy, no onion…)"
                          onChange={(event) =>
                            setCart((rows) =>
                              rows.map((row) =>
                                row.itemId === line.itemId
                                  ? { ...row, note: event.target.value }
                                  : row,
                              ),
                            )
                          }
                          className="mt-2 w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                        />
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
                {cart.length ? (
                  <>
                    <label className="block text-xs font-semibold text-zinc-500">
                      Kitchen note
                      <textarea
                        value={kitchenNote}
                        maxLength={500}
                        onChange={(event) => setKitchenNote(event.target.value)}
                        className="mt-1 w-full rounded-2xl border border-zinc-200 bg-white px-3 py-2 text-sm font-normal text-zinc-800"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-zinc-500">
                      Name
                      <input
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        className="mt-1 w-full rounded-full border border-zinc-200 bg-white px-4 py-2 text-sm font-normal"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-zinc-500">
                      Mobile {menu.requirePhone ? "" : "(optional)"}
                      <input
                        value={phone}
                        inputMode="tel"
                        onChange={(event) => setPhone(event.target.value)}
                        className="mt-1 w-full rounded-full border border-zinc-200 bg-white px-4 py-2 text-sm font-normal"
                      />
                    </label>
                    <BillRows currency={menu.currency} bill={bill} paid={0} />
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.97 }}
                      disabled={busy || !menu.orderingEnabled}
                      onClick={() => void place()}
                      className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-brand py-3.5 text-sm font-semibold text-white disabled:opacity-40"
                    >
                      <Send className="h-4 w-4" />
                      {busy ? "Sending to the kitchen…" : "Place order"}
                    </motion.button>
                  </>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        {view === "wifi" && menu.wifi ? (
          <WifiCard wifi={menu.wifi} onBack={() => setView("home")} />
        ) : null}
        {view === "play" ? (
          <div className="mt-5">
            <button
              type="button"
              className="flex cursor-pointer items-center gap-1 text-sm font-semibold text-zinc-500"
              onClick={() => {
                setGame(null);
                setView("home");
              }}
            >
              <ArrowLeft className="h-4 w-4" /> Home
            </button>
            {game === null ? (
              <div className="mt-3 grid gap-3">
                <button type="button" className={btn} onClick={() => setGame("match")}>
                  <Grid3x3 className="h-4 w-4 text-violet-500" /> Table Match
                </button>
                <button type="button" className={btn} onClick={() => setGame("rush")}>
                  <Flame className="h-4 w-4 text-rose-400" /> Service Rush
                </button>
              </div>
            ) : null}
            {game === "match" ? (
              <TableMatch names={dishes.map((dish) => dish.name).filter(Boolean)} />
            ) : null}
            {game === "rush" ? <ServiceRush /> : null}
          </div>
        ) : null}
      </div>

      <AnimatePresence>
        {cart.length && view !== "cart" ? (
          <motion.button
            type="button"
            initial={{ y: 80 }}
            animate={{ y: 0 }}
            exit={{ y: 80 }}
            onClick={() => setView("cart")}
            className="fixed inset-x-4 bottom-4 z-20 mx-auto flex max-w-md cursor-pointer items-center justify-between rounded-full bg-brand px-5 py-3.5 text-sm font-semibold text-white shadow-lg shadow-brand/20"
          >
            <motion.span
              key={count}
              initial={{ scale: 1.4 }}
              animate={{ scale: 1 }}
              className="flex items-center gap-2"
            >
              <ShoppingCart className="h-4 w-4" /> {count} item{count > 1 ? "s" : ""}
            </motion.span>
            <span>View cart · {formatMoney(bill.totalMinor, menu.currency)}</span>
          </motion.button>
        ) : null}
      </AnimatePresence>
    </main>
  );
}

function Chip({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${on ? "border-brand/20 bg-brand/10 text-brand" : "border-zinc-200 bg-white text-zinc-600"}`}
    >
      {children}
    </button>
  );
}

function Stepper({
  name,
  quantity,
  onAdd,
  onRemove,
}: {
  name: string;
  quantity: number;
  onAdd: () => void;
  onRemove: () => void;
}) {
  return (
    <span className="flex items-center gap-2 rounded-full bg-brand/10 p-1 text-brand">
      <button
        type="button"
        aria-label={`One less ${name}`}
        onClick={onRemove}
        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <motion.span
        key={quantity}
        initial={{ scale: 1.5 }}
        animate={{ scale: 1 }}
        className="min-w-4 text-center text-sm font-bold"
      >
        {quantity}
      </motion.span>
      <button
        type="button"
        aria-label={`One more ${name}`}
        onClick={onAdd}
        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

function DishCard({
  dish,
  currency,
  quantity,
  canOrder,
  onAdd,
  onRemove,
}: {
  dish: Dish;
  currency: string;
  quantity: number;
  canOrder: boolean;
  onAdd: () => void;
  onRemove: () => void;
}) {
  return (
    <motion.article
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      className={`flex gap-3 rounded-3xl bg-white p-3 shadow-sm ${dish.available ? "" : "opacity-60 grayscale"}`}
    >
      {dish.photoUrl ? (
        <img
          src={dish.photoUrl}
          alt=""
          loading="lazy"
          className="h-24 w-24 shrink-0 rounded-2xl object-cover"
        />
      ) : (
        <span className="flex h-24 w-24 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-400">
          <Soup className="h-8 w-8" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-bold leading-tight">{dish.name}</h3>
        <DietMark diet={dish.diet} />
        {dish.description ? (
          <p className="line-clamp-2 text-xs text-zinc-500">{dish.description}</p>
        ) : null}
        {dish.prepMinutes ? (
          <p className="flex items-center gap-1 text-[11px] text-zinc-400">
            <Clock className="h-3 w-3" /> ~{dish.prepMinutes} min
          </p>
        ) : null}
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <p className="text-sm font-bold text-zinc-800">
            {formatMoney(dish.priceMinor, currency)}
          </p>
          {!dish.available ? (
            <span className="text-xs font-bold text-zinc-400">Sold out</span>
          ) : quantity ? (
            <Stepper name={dish.name} quantity={quantity} onAdd={onAdd} onRemove={onRemove} />
          ) : canOrder ? (
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              onClick={onAdd}
              className="flex cursor-pointer items-center gap-1 rounded-full border border-brand/25 bg-brand/5 px-4 py-1.5 text-xs font-semibold text-brand"
            >
              Add <Plus className="h-3.5 w-3.5" />
            </motion.button>
          ) : null}
        </div>
      </div>
    </motion.article>
  );
}

function BillRows({
  currency,
  bill,
  paid,
}: {
  currency: string;
  bill: {
    subtotalMinor: number;
    serviceMinor: number;
    taxMinor: number;
    discountMinor: number;
    totalMinor: number;
    taxLines?: { name: string; minor: number }[];
  };
  paid: number;
}) {
  const row = (label: string, minor: number) => (
    <div className="flex justify-between text-xs text-zinc-600">
      <span>{label}</span>
      <span>{formatMoney(minor, currency)}</span>
    </div>
  );
  return (
    <div className="space-y-1 rounded-3xl bg-white p-4 shadow-sm">
      {row("Subtotal", bill.subtotalMinor)}
      {bill.serviceMinor ? row("Service charge", bill.serviceMinor) : null}
      {bill.taxLines?.length
        ? bill.taxLines.map((line) => row(line.name, line.minor))
        : bill.taxMinor
          ? row("Tax", bill.taxMinor)
          : null}
      {bill.discountMinor ? row("Discount", bill.discountMinor) : null}
      <div className="flex justify-between border-t border-dashed border-zinc-200 pt-2 text-base font-bold">
        <span>Total</span>
        <span>{formatMoney(bill.totalMinor, currency)}</span>
      </div>
      {paid ? row("Paid", paid) : null}
      {paid ? row("Balance", balanceMinor(bill.totalMinor, paid)) : null}
    </div>
  );
}

function WifiCard({
  wifi,
  onBack,
}: {
  wifi: { ssid: string; security: "wpa" | "open"; password: string };
  onBack: () => void;
}) {
  const [show, setShow] = useState(false);
  const [qr, setQr] = useState("");
  useEffect(() => {
    let cancel = false;
    void import("qrcode").then((mod) =>
      mod.default
        .toDataURL(wifiPayload(wifi.ssid, wifi.security, wifi.password), { width: 180, margin: 1 })
        .then((url) => {
          if (!cancel) setQr(url);
        }),
    );
    return () => {
      cancel = true;
    };
  }, [wifi]);
  return (
    <section className="mt-5 rounded-2xl bg-white p-4">
      <button type="button" className="text-sm font-semibold text-zinc-500" onClick={onBack}>
        Home
      </button>
      <h2 className="mt-2 text-lg font-semibold">{wifi.ssid}</h2>
      {wifi.security === "open" ? (
        <p className="mt-2 text-sm text-zinc-600">This network has no password.</p>
      ) : (
        <>
          <p className="mt-2 tracking-wider text-sm">{show ? wifi.password : "••••••••"}</p>
          <button
            type="button"
            className="mt-2 text-xs font-semibold"
            onClick={() => setShow((value) => !value)}
          >
            {show ? "Hide password" : "Show password"}
          </button>
          <button
            type="button"
            className={`${btn} mt-3 w-full`}
            onClick={() => {
              void navigator.clipboard?.writeText(wifi.password);
              const android = /Android/i.test(navigator.userAgent);
              if (android)
                window.location.href = "intent:#Intent;action=android.settings.WIFI_SETTINGS;end";
            }}
          >
            Copy password and open Wi-Fi
          </button>
        </>
      )}
      {qr ? <img src={qr} alt="Wi-Fi QR" className="mx-auto mt-4 h-40 w-40" /> : null}
      <p className="mt-2 text-center text-[11px] text-zinc-400">
        Another phone can offer to join from this QR. A site cannot join Wi-Fi by itself.
      </p>
    </section>
  );
}

function TableMatch({ names }: { names: string[] }) {
  const deck = useMemo(() => {
    const pool = (
      names.length >= 4 ? names : ["Paneer", "Naan", "Dal", "Rice", "Salad", "Chai"]
    ).slice(0, 6);
    const cards = [...pool, ...pool].map((label, index) => ({ id: index, label }));
    for (let i = cards.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    return cards;
  }, [names]);
  const [open, setOpen] = useState<number[]>([]);
  const [known, setKnown] = useState<number[]>([]);
  const [moves, setMoves] = useState(0);
  function flip(id: number) {
    if (known.includes(id) || open.includes(id) || open.length === 2) return;
    const next = [...open, id];
    setOpen(next);
    if (next.length === 2) {
      setMoves((value) => value + 1);
      const [a, b] = next.map((cardId) => deck.find((card) => card.id === cardId));
      window.setTimeout(() => {
        if (a && b && a.label === b.label) setKnown((value) => [...value, a.id, b.id]);
        setOpen([]);
      }, 700);
    }
  }
  return (
    <div className="mt-4">
      <p className="text-xs font-semibold text-zinc-500">Moves {moves}</p>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {deck.map((card) => {
          const face = open.includes(card.id) || known.includes(card.id);
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => flip(card.id)}
              className="h-16 rounded-xl bg-white text-xs font-semibold"
            >
              {face ? card.label : "?"}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ServiceRush() {
  const [left, setLeft] = useState(20);
  const [score, setScore] = useState(0);
  const [cells, setCells] = useState<("plate" | "chilli" | null)[]>(Array(9).fill(null));
  useEffect(() => {
    const clock = window.setInterval(() => setLeft((value) => (value > 0 ? value - 1 : 0)), 1000);
    const spawn = window.setInterval(() => {
      setCells(() => {
        const next = Array(9).fill(null) as ("plate" | "chilli" | null)[];
        next[Math.floor(Math.random() * 9)] = Math.random() < 0.75 ? "plate" : "chilli";
        return next;
      });
    }, 700);
    return () => {
      window.clearInterval(clock);
      window.clearInterval(spawn);
    };
  }, []);
  return (
    <div className="mt-4">
      <p className="text-xs font-semibold text-zinc-500">
        {left > 0 ? `${left}s · ${score}` : `Score ${score}`}
      </p>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {cells.map((cell, index) => (
          <button
            key={index}
            type="button"
            aria-label={cell === "plate" ? "Plate" : cell === "chilli" ? "Chilli" : "Empty"}
            disabled={left === 0}
            onClick={() => {
              if (cell === "plate") setScore((value) => value + 1);
              if (cell === "chilli") setScore((value) => value - 1);
              setCells((rows) => rows.map((row, i) => (i === index ? null : row)));
            }}
            className="h-16 rounded-xl bg-white text-lg"
          >
            {cell === "plate" ? (
              <UtensilsCrossed className="mx-auto h-5 w-5 text-brand" />
            ) : cell === "chilli" ? (
              <Flame className="mx-auto h-5 w-5 text-rose-400" />
            ) : null}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-zinc-500">Tap the plates. Avoid the chillies.</p>
    </div>
  );
}

type PublicOrder = {
  order: {
    orderNo: number;
    status: "placed" | "accepted" | "preparing" | "ready" | "served" | "completed" | "cancelled";
    paymentStatus: string;
    tableName: string;
    guestName: string;
    cancelReason: string;
    createdAt: string | null;
    delayMinutes: number | null;
    paymentClaimRef: string;
    paymentClaimedAt: string | null;
    subtotalMinor: number;
    serviceMinor: number;
    taxMinor: number;
    discountMinor: number;
    totalMinor: number;
    paidMinor: number;
    balanceMinor: number;
    lines: { name: string; quantity: number; lineTotalMinor: number; note: string; diet: string }[];
    taxLines?: { name: string; minor: number }[];
    rated: boolean;
  };
  currency: string;
  feedbackEnabled: boolean;
  rated: boolean;
  googleReviewUrl: string;
  restaurantName: string;
  logo?: string;
  whatsappPhone: string;
  upi: { vpa: string; name: string } | null;
  tableToken: string;
};

const STATUS_ART: Record<PublicOrder["order"]["status"], { icon: LucideIcon; tone: string }> = {
  placed: { icon: Send, tone: "bg-sky-50 text-sky-600" },
  accepted: { icon: ThumbsUp, tone: "bg-indigo-50 text-indigo-600" },
  preparing: { icon: ChefHat, tone: "bg-orange-50 text-orange-600" },
  ready: { icon: BellRing, tone: "bg-amber-50 text-amber-600" },
  served: { icon: Smile, tone: "bg-emerald-50 text-emerald-600" },
  completed: { icon: PartyPopper, tone: "bg-emerald-50 text-emerald-600" },
  cancelled: { icon: CircleX, tone: "bg-zinc-100 text-zinc-500" },
};

/** Shows the QR to pay with, and records that the guest says they paid. */
function PayCard({
  token,
  data,
  onSent,
}: {
  token: string;
  data: PublicOrder;
  onSent: () => void;
}) {
  const { order, currency, upi } = data;
  const [image, setImage] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The QR and the UPI app button stay hidden until the guest taps Pay now.
  const [showPay, setShowPay] = useState(false);
  const vpa = upi?.vpa ?? "";
  const link = vpa
    ? upiPayLink({
        vpa,
        name: upi!.name,
        amountMinor: order.balanceMinor,
        note: `Order ${order.orderNo}`,
      })
    : "";

  useEffect(() => {
    if (!showPay) return;
    let cancelled = false;
    void (async () => {
      const res = await getDineBillProfileServerFn({ data: { token } });
      let next = res.ok ? res.profile.paymentQr : "";
      if (!next && link) {
        const QR = await import("qrcode");
        next = await QR.default.toDataURL(link, { width: 440, margin: 1 });
      }
      if (!cancelled) setImage(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [link, token, showPay]);

  return (
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      className="mt-4 rounded-3xl bg-white p-5 text-center shadow-sm"
    >
      <h2 className="text-base font-bold">Pay {formatMoney(order.balanceMinor, currency)}</h2>
      {!showPay && !order.paymentClaimedAt ? (
        <button
          type="button"
          onClick={() => setShowPay(true)}
          className="mt-3 w-full cursor-pointer rounded-full bg-brand py-3 text-sm font-semibold text-white"
        >
          Pay now
        </button>
      ) : null}
      {showPay && !order.paymentClaimedAt ? (
        <>
          <p className="mt-1 text-xs text-zinc-500">Scan with any UPI app</p>
          {image ? (
            <img
              src={image}
              alt="Payment QR code"
              className="mx-auto mt-3 h-52 w-52 rounded-2xl border border-zinc-200 object-contain p-1"
            />
          ) : (
            <div className="mx-auto mt-3 h-52 w-52 animate-pulse rounded-2xl bg-zinc-100" aria-hidden />
          )}
          {link ? (
            <a
              href={link}
              className="mt-3 block rounded-full bg-brand py-3 text-sm font-semibold text-white"
            >
              Open my UPI app
            </a>
          ) : null}
        </>
      ) : null}
      {order.paymentClaimedAt ? (
        <p className="mt-3 flex items-start gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-left text-xs font-semibold text-amber-700">
          <Hourglass className="h-4 w-4 shrink-0" />
          Waiting for the restaurant to confirm your payment. Your bill appears here once they do.
        </p>
      ) : !showPay ? null : (
        <form
          className="mt-3 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            void claimDinePaymentServerFn({ data: { token, reference } }).then((res) => {
              if (!res.ok) setError(res.error);
              else onSent();
            });
          }}
        >
          <input
            value={reference}
            maxLength={40}
            onChange={(event) => setReference(event.target.value)}
            placeholder="UPI reference / UTR (optional)"
            aria-label="UPI reference"
            className="w-full rounded-full border border-zinc-200 px-4 py-2.5 text-center text-sm"
          />
          <button
            type="submit"
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 py-2.5 text-sm font-semibold text-emerald-700"
          >
            <Check className="h-4 w-4" /> I have paid
          </button>
        </form>
      )}
      {error ? <p className="mt-2 text-xs font-semibold text-rose-600">{error}</p> : null}
    </motion.section>
  );
}

export function GuestOrder({ token }: { token: string }) {
  const [data, setData] = useState<PublicOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [billAsk, setBillAsk] = useState(false);
  const [issued, setIssued] = useState<IssuedBill | null>(null);
  const [stars, setStars] = useState(0);
  const [food, setFood] = useState(0);
  const [service, setService] = useState(0);
  const [comment, setComment] = useState("");
  const [requestNote, setRequestNote] = useState("");
  const [google, setGoogle] = useState("");

  const load = useCallback(async () => {
    const res = await getDineOrderServerFn({ data: { token } });
    if (!res.ok) setError(res.error);
    else {
      setData(res);
      setError(null);
    }
  }, [token]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [load]);

  const saveBill = useCallback(async () => {
    if (!data) return;
    const res = await getDineBillProfileServerFn({ data: { token } });
    if (!res.ok) setNotice(res.error);
    else await downloadBillPdf(res.profile, data.order, data.currency);
  }, [data, token]);

  // The PDF bill is saved by itself the first time this phone sees it paid.
  useEffect(() => {
    if (data?.order.paymentStatus !== "paid") return;
    const key = `bmt_bill_saved_${token}`;
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, "1");
    void saveBill();
  }, [data?.order.paymentStatus, saveBill, token]);

  if (error)
    return <main className="mx-auto max-w-md px-5 py-10 text-sm font-semibold">{error}</main>;
  if (!data)
    return (
      <main className="mx-auto max-w-md px-5 py-10 text-sm text-zinc-500">Loading the order…</main>
    );
  const order = data.order;
  const step = trackerStep(order.status);
  const active = order.status !== "completed" && order.status !== "cancelled";
  const paid = order.paymentStatus === "paid";
  const art = STATUS_ART[order.status];

  return (
    <main className="mx-auto min-h-screen max-w-md bg-slate-50 pb-8 text-zinc-800">
      <header className={`rounded-b-[2rem] px-5 pb-7 pt-7 text-center ${art.tone}`}>
        {data.logo ? (
          <img src={data.logo} alt="" className="mx-auto h-14 w-14 rounded-2xl bg-white object-contain p-1" />
        ) : null}
        <h1 className="mt-3 text-2xl font-bold text-zinc-800">Order #{order.orderNo}</h1>
        <p className="text-sm text-zinc-500">{order.tableName}</p>
        <p className="mt-2 text-sm font-semibold">
          {guestStatusLine(order.status, order.cancelReason)}
        </p>
      </header>

      <div className="px-4">
        {issued && data.tableToken ? (
          <BillSuccess issued={issued} tableToken={data.tableToken} />
        ) : null}
        {order.delayMinutes && active && step < 2 ? (
          <p className="mt-4 flex items-center justify-center gap-2 rounded-2xl border border-orange-100 bg-orange-50 px-4 py-3 text-center text-sm font-semibold text-orange-700">
            <Clock className="h-4 w-4 shrink-0" />
            The kitchen needs about {order.delayMinutes} more minutes. Sorry for the wait!
          </p>
        ) : null}
        {order.status !== "cancelled" ? (
          <ol className="mt-4 flex rounded-3xl bg-white p-4 shadow-sm">
            {TRACKER_STEPS.map((label, index) => (
              <li key={label} className="relative flex flex-1 flex-col items-center gap-1">
                {index > 0 ? (
                  <span className="absolute right-1/2 top-3.5 h-1 w-full bg-zinc-100">
                    <motion.span
                      className="block h-full bg-emerald-200"
                      initial={{ width: 0 }}
                      animate={{ width: index <= step ? "100%" : "0%" }}
                    />
                  </span>
                ) : null}
                <motion.span
                  animate={index === step && active ? { scale: [1, 1.2, 1] } : { scale: 1 }}
                  transition={{ repeat: index === step && active ? Infinity : 0, duration: 1.4 }}
                  className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${index <= step ? "bg-emerald-100 text-emerald-700" : "bg-zinc-100 text-zinc-400"}`}
                >
                  {index <= step ? <Check className="h-4 w-4" /> : index + 1}
                </motion.span>
                <span
                  className={`text-[10px] font-bold ${index <= step ? "text-zinc-700" : "text-zinc-400"}`}
                >
                  {label}
                </span>
              </li>
            ))}
          </ol>
        ) : null}

        <div className="mt-4 space-y-2">
          {order.lines.map((line, index) => (
            <div key={index} className="rounded-2xl bg-white px-4 py-2.5 text-sm shadow-sm">
              <div className="flex justify-between gap-2 font-semibold">
                <span>
                  {line.quantity} × {line.name}
                </span>
                <span>{formatMoney(line.lineTotalMinor, data.currency)}</span>
              </div>
              {line.note ? <p className="text-xs text-amber-700">{line.note}</p> : null}
            </div>
          ))}
        </div>
        <div className="mt-3">
          <BillRows
            currency={data.currency}
            bill={{ ...order, taxLines: order.taxLines }}
            paid={order.paidMinor}
          />
        </div>

        {data.upi ? <PayCard token={token} data={data} onSent={() => void load()} /> : null}
        {paid ? (
          <motion.section
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            className="mt-4 rounded-3xl border border-emerald-100 bg-emerald-50 p-5 text-center text-emerald-700"
          >
            <CircleCheck className="mx-auto h-10 w-10" />
            <h2 className="mt-2 text-lg font-bold">Payment received</h2>
            <button
              type="button"
              onClick={() => void saveBill()}
              className="mx-auto mt-3 flex cursor-pointer items-center gap-2 rounded-full border border-emerald-200 bg-white px-5 py-2.5 text-sm font-semibold"
            >
              <Download className="h-4 w-4" /> Download your bill (PDF)
            </button>
          </motion.section>
        ) : null}

        {data.tableToken ? (
          <a href={`/dine/${data.tableToken}`} className={`${btn} mt-4`}>
            <HandPlatter className="h-4 w-4 text-brand" /> Order something more
          </a>
        ) : null}
        {data.tableToken ? (
          <div className="mt-3 space-y-2">
            <input
              value={requestNote}
              maxLength={300}
              onChange={(event) => setRequestNote(event.target.value)}
              placeholder="Note for staff (optional)"
              aria-label="Note for staff"
              className="w-full rounded-full border border-zinc-200 bg-white px-4 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ["waiter", "Call waiter", ConciergeBell],
                  ["water", "Water", GlassWater],
                  ["bill", "Bill", ReceiptText],
                  ["cleaning", "Clean table", Sparkles],
                ] as const
              ).map(([type, label, Icon]) => (
                <button
                  key={type}
                  type="button"
                  className={btn}
                  onClick={() => {
                    if (type === "bill") {
                      setBillAsk(true);
                      return;
                    }
                    void createDineRequestServerFn({
                      data: { token: data.tableToken, orderToken: token, type, note: requestNote },
                    }).then((res) =>
                      setNotice(
                        !res.ok
                          ? res.error
                          : res.already
                            ? "Staff are already on the way."
                            : "Asked.",
                      ),
                    );
                  }}
                >
                  <Icon className="h-4 w-4 text-brand" />
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {notice ? <p className="mt-3 text-center text-sm font-semibold">{notice}</p> : null}
        {data.tableToken ? <RequestWatch token={data.tableToken} /> : null}
        {data.tableToken ? (
          <BillDesk
            open={billAsk}
            tableToken={data.tableToken}
            onClose={() => setBillAsk(false)}
            onDone={() => void load()}
            onGenerated={(result) => {
              setBillAsk(false);
              setIssued(result);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          />
        ) : null}
        {data.feedbackEnabled &&
        (order.status === "served" || order.status === "completed") &&
        !data.rated &&
        !order.rated ? (
          <form
            className="mt-4 rounded-3xl bg-white p-4 shadow-sm"
            onSubmit={(event) => {
              event.preventDefault();
              void submitDineFeedbackServerFn({
                data: {
                  token,
                  overall: stars,
                  food: food || null,
                  service: service || null,
                  comment,
                },
              }).then((res) => {
                if (!res.ok) setNotice(res.error);
                else {
                  setGoogle(res.googleReviewUrl);
                  setNotice("Thank you.");
                  void load();
                }
              });
            }}
          >
            <p className="text-sm font-bold">How was the visit?</p>
            <StarPick label="Overall" value={stars} onChange={setStars} />
            <StarPick label="Food" value={food} onChange={setFood} />
            <StarPick label="Service" value={service} onChange={setService} />
            <textarea
              value={comment}
              maxLength={1000}
              onChange={(event) => setComment(event.target.value)}
              className="mt-2 w-full rounded-xl border px-3 py-2 text-sm"
              placeholder="Comment"
            />
            <button
              type="submit"
              className="mt-2 w-full cursor-pointer rounded-full bg-brand py-2.5 text-sm font-semibold text-white"
            >
              Send rating
            </button>
          </form>
        ) : null}
        {google ? (
          <a href={google} className={`${btn} mt-3`}>
            <Star className="h-4 w-4 text-amber-400" /> Review us on Google
          </a>
        ) : null}
        {active ? (
          <p className="mt-4 text-center text-[11px] text-zinc-400">
            This page updates while the order is open.
          </p>
        ) : null}
      </div>
    </main>
  );
}

function StarPick({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <div className="mt-2 flex items-center justify-between">
      <span className="text-xs font-semibold text-zinc-500">{label}</span>
      <span>
        {[1, 2, 3, 4, 5].map((star) => (
          <motion.button
            key={star}
            type="button"
            aria-label={`${label} ${star} star`}
            whileTap={{ scale: 1.5 }}
            onClick={() => onChange(star)}
            className={`cursor-pointer px-1 ${star <= value ? "text-amber-400" : "text-zinc-300"}`}
          >
            <Star className={`h-6 w-6 ${star <= value ? "fill-amber-300" : ""}`} />
          </motion.button>
        ))}
      </span>
    </div>
  );
}

type GuestBill = Extract<
  Awaited<ReturnType<typeof previewGuestBillServerFn>>,
  { ok: true }
>["bill"];

type IssuedBill = Extract<Awaited<ReturnType<typeof generateGuestBillServerFn>>, { ok: true }>;

function BillSuccess({
  issued,
  tableToken,
  onOrderMore,
}: {
  issued: IssuedBill;
  tableToken: string;
  onOrderMore?: () => void;
}) {
  const bill = issued.bill;
  const reviews = issued.reviews;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const money = (minor: number) => formatMoney(minor, bill.currency);
  const waText =
    issued.whatsapp === "accepted"
      ? `The PDF was sent on WhatsApp${bill.phoneHint ? ` to ${bill.phoneHint}` : ""}.`
      : issued.whatsapp === "no_phone"
        ? "No WhatsApp number was on this order, so save the PDF below."
        : "WhatsApp could not send the PDF right now. Save it below; the restaurant has your bill too.";

  async function savePdf() {
    setSaving(true);
    setError("");
    try {
      const profile = await getDineBillProfileServerFn({ data: { token: tableToken } });
      if (!profile.ok) {
        setError(profile.error);
        return;
      }
      await downloadBillPdf(
        profile.profile,
        {
          orderNo: bill.orderNo,
          tableName: bill.tableName,
          guestName: bill.guestName,
          createdAt: bill.createdAt,
          lines: bill.lines,
          subtotalMinor: bill.subtotalMinor,
          serviceMinor: bill.serviceMinor,
          taxMinor: bill.taxMinor,
          taxLines: bill.taxLines,
          discountMinor: bill.discountMinor,
          totalMinor: bill.totalMinor,
          paidMinor: bill.paidMinor,
        },
        bill.currency,
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-live="polite"
      className="mt-4 overflow-hidden rounded-3xl border border-emerald-100 bg-[#fffdf8] shadow-sm"
    >
      <div className="border-b border-dashed border-zinc-200 px-5 pb-4 pt-5 text-center">
        <motion.div
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", stiffness: 260, damping: 16 }}
          className="mx-auto mb-2 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500 shadow-lg shadow-emerald-200"
        >
          <Check className="h-11 w-11 text-white" strokeWidth={3.5} />
        </motion.div>
        <h2 className="text-lg font-bold text-zinc-900">Bill generated successfully</h2>
        <p className="mt-0.5 text-xs text-zinc-500">
          {bill.tableName} · order {bill.orderNos.map((no) => `#${no}`).join(", ")}
        </p>
      </div>
      <div className="space-y-3 px-5 py-4">
        <div
          className={`rounded-2xl px-3 py-2.5 text-xs font-semibold ${
            issued.whatsapp === "accepted"
              ? "bg-emerald-50 text-emerald-800"
              : "bg-amber-50 text-amber-800"
          }`}
        >
          {waText}
        </div>
        <div className="space-y-1.5 font-mono text-sm">
          {bill.lines.map((line, index) => (
            <div key={`${line.name}-${index}`} className="flex justify-between gap-3">
              <span className="min-w-0">
                {line.quantity} × {line.name}
              </span>
              <span className="shrink-0">{money(line.lineTotalMinor)}</span>
            </div>
          ))}
        </div>
        <div className="space-y-1 border-t border-dashed border-zinc-300 pt-2 text-xs text-zinc-600">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>{money(bill.subtotalMinor)}</span>
          </div>
          {bill.serviceMinor ? (
            <div className="flex justify-between">
              <span>Service</span>
              <span>{money(bill.serviceMinor)}</span>
            </div>
          ) : null}
          {bill.taxLines.map((line) => (
            <div key={line.name} className="flex justify-between">
              <span>{line.name}</span>
              <span>{money(line.minor)}</span>
            </div>
          ))}
          {bill.discountMinor ? (
            <div className="flex justify-between">
              <span>Discount</span>
              <span>-{money(bill.discountMinor)}</span>
            </div>
          ) : null}
          <div className="flex justify-between border-t border-zinc-300 pt-2 text-sm font-bold text-zinc-900">
            <span>Total</span>
            <span>{money(bill.totalMinor)}</span>
          </div>
          {bill.paidMinor ? (
            <div className="flex justify-between font-semibold text-emerald-700">
              <span>Paid</span>
              <span>{money(bill.paidMinor)}</span>
            </div>
          ) : null}
          <div className="flex justify-between font-bold text-zinc-900">
            <span>To pay</span>
            <span>{money(bill.dueMinor)}</span>
          </div>
        </div>
        {reviews.googleReviewUrl || reviews.social.length ? (
          <div className="space-y-2 rounded-2xl border border-zinc-200 bg-white p-3">
            <p className="text-center text-xs font-semibold text-zinc-700">
              Enjoyed your meal? Tell us how it went.
            </p>
            {reviews.googleReviewUrl ? (
              <a
                href={reviews.googleReviewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 rounded-xl border border-zinc-200 py-2 text-xs font-semibold text-zinc-900"
              >
                <GoogleMark size={20} /> Review us on Google
              </a>
            ) : null}
            {reviews.social.length ? (
              <div className="flex flex-wrap justify-center gap-2">
                {reviews.social.map((link) =>
                  isSocialPlatform(link.platform) ? (
                    <a
                      key={link.platform}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={SOCIAL_PLATFORM_INFO[link.platform].label}
                    >
                      <SocialIcon platform={link.platform} size={36} />
                    </a>
                  ) : null,
                )}
              </div>
            ) : null}
          </div>
        ) : null}
        {error ? <p className="text-xs font-semibold text-rose-600">{error}</p> : null}
      </div>
      <div className="flex gap-2 border-t border-zinc-100 px-5 py-4">
        <button
          type="button"
          disabled={saving}
          onClick={() => void savePdf()}
          className="flex-1 cursor-pointer rounded-full border border-zinc-200 py-2.5 text-xs font-semibold text-zinc-800 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save PDF"}
        </button>
        {onOrderMore ? (
          <button
            type="button"
            onClick={onOrderMore}
            className="flex-1 cursor-pointer rounded-full bg-zinc-950 py-2.5 text-xs font-semibold text-white"
          >
            Order something else?
          </button>
        ) : (
          <a
            href={`/dine/${tableToken}`}
            className="flex-1 cursor-pointer rounded-full bg-zinc-950 py-2.5 text-center text-xs font-semibold text-white"
          >
            Order something else?
          </a>
        )}
      </div>
    </section>
  );
}

function BillDesk({
  open,
  tableToken,
  onClose,
  onDone,
  onGenerated,
  onOrderMore,
}: {
  open: boolean;
  tableToken: string;
  onClose: () => void;
  onDone?: () => void;
  onGenerated?: (result: IssuedBill) => void;
  onOrderMore?: () => void;
}) {
  const [stage, setStage] = useState<"loading" | "review" | "sending" | "done" | "error">("loading");
  const [bill, setBill] = useState<GuestBill | null>(null);
  const [error, setError] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [saving, setSaving] = useState(false);
  const [reviews, setReviews] = useState<{
    googleReviewUrl: string;
    social: { platform: string; label: string; url: string }[];
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    let stop = false;
    setReviews(null);
    setStage("loading");
    setError("");
    setWhatsapp("");
    void previewGuestBillServerFn({ data: { token: tableToken } })
      .then((res) => {
        if (stop) return;
        if (!res.ok) {
          setError(res.error);
          setStage("error");
          return;
        }
        setBill(res.bill);
        setStage("review");
      })
      .catch(() => {
        if (stop) return;
        setError("The bill could not be loaded. Check your connection and try again.");
        setStage("error");
      });
    return () => {
      stop = true;
    };
  }, [open, tableToken]);

  async function confirm() {
    setStage("sending");
    setError("");
    try {
      const res = await generateGuestBillServerFn({ data: { token: tableToken } });
      if (!res.ok) {
        setError(res.error);
        setStage("review");
        return;
      }
      onDone?.();
      if (onGenerated) {
        onGenerated(res);
        return;
      }
      setBill(res.bill);
      setWhatsapp(res.whatsapp);
      setReviews(res.reviews);
      setStage("done");
    } catch {
      setError("The bill could not be generated. Try again.");
      setStage("review");
    }
  }

  async function savePdf() {
    if (!bill) return;
    setSaving(true);
    try {
      const profile = await getDineBillProfileServerFn({ data: { token: tableToken } });
      if (!profile.ok) {
        setError(profile.error);
        return;
      }
      await downloadBillPdf(
        profile.profile,
        {
          orderNo: bill.orderNo,
          tableName: bill.tableName,
          guestName: bill.guestName,
          createdAt: bill.createdAt,
          lines: bill.lines,
          subtotalMinor: bill.subtotalMinor,
          serviceMinor: bill.serviceMinor,
          taxMinor: bill.taxMinor,
          taxLines: bill.taxLines,
          discountMinor: bill.discountMinor,
          totalMinor: bill.totalMinor,
          paidMinor: bill.paidMinor,
        },
        bill.currency,
      );
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;
  const money = (minor: number) => formatMoney(minor, bill?.currency ?? "INR");
  const waText =
    whatsapp === "accepted"
      ? `The PDF was sent on WhatsApp${bill?.phoneHint ? ` to ${bill.phoneHint}` : ""}.`
      : whatsapp === "no_phone"
        ? "No WhatsApp number was on this order, so save the PDF below."
        : "WhatsApp could not send the PDF right now. Save it below; the restaurant has your bill too.";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center"
      onClick={stage === "sending" ? undefined : onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Your bill"
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-[#fffdf8] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className={`border-b border-dashed border-zinc-200 px-5 pb-3 pt-5 ${
            stage === "done" ? "text-center" : ""
          }`}
        >
          {stage === "done" ? (
            <motion.div
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: "spring", stiffness: 260, damping: 16 }}
              className="mx-auto mb-2 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500 shadow-lg shadow-emerald-200"
            >
              <Check className="h-11 w-11 text-white" strokeWidth={3.5} />
            </motion.div>
          ) : null}
          <h2 className={`font-bold text-zinc-900 ${stage === "done" ? "text-lg" : "text-base"}`}>
            {stage === "done" ? "Bill generated successfully" : "Your bill"}
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            {bill
              ? `${bill.tableName} · order ${bill.orderNos.map((no) => `#${no}`).join(", ")}`
              : "Adding up the orders on this table…"}
          </p>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {stage === "loading" ? (
            <div className="space-y-2" aria-busy="true">
              {[0, 1, 2].map((row) => (
                <div key={row} className="h-4 animate-pulse rounded bg-zinc-100" />
              ))}
            </div>
          ) : null}
          {stage === "error" ? <p className="text-sm font-semibold text-rose-600">{error}</p> : null}
          {bill && stage !== "loading" && stage !== "error" ? (
            <div className="space-y-3">
              {stage === "done" ? (
                <div
                  className={`rounded-2xl px-3 py-2.5 text-xs font-semibold ${
                    whatsapp === "accepted"
                      ? "bg-emerald-50 text-emerald-800"
                      : "bg-amber-50 text-amber-800"
                  }`}
                >
                  {waText}
                </div>
              ) : null}
              <div className="space-y-1.5 font-mono text-sm">
                {bill.lines.map((line, index) => (
                  <div key={`${line.name}-${index}`} className="flex justify-between gap-3">
                    <span className="min-w-0">
                      {line.quantity} × {line.name}
                    </span>
                    <span className="shrink-0">{money(line.lineTotalMinor)}</span>
                  </div>
                ))}
              </div>
              <div className="space-y-1 border-t border-dashed border-zinc-300 pt-2 text-xs text-zinc-600">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{money(bill.subtotalMinor)}</span>
                </div>
                {bill.serviceMinor ? (
                  <div className="flex justify-between">
                    <span>Service</span>
                    <span>{money(bill.serviceMinor)}</span>
                  </div>
                ) : null}
                {bill.taxLines.map((line) => (
                  <div key={line.name} className="flex justify-between">
                    <span>{line.name}</span>
                    <span>{money(line.minor)}</span>
                  </div>
                ))}
                {bill.discountMinor ? (
                  <div className="flex justify-between">
                    <span>Discount</span>
                    <span>-{money(bill.discountMinor)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between border-t border-zinc-300 pt-2 text-sm font-bold text-zinc-900">
                  <span>Total</span>
                  <span>{money(bill.totalMinor)}</span>
                </div>
                {bill.paidMinor ? (
                  <div className="flex justify-between font-semibold text-emerald-700">
                    <span>Paid</span>
                    <span>{money(bill.paidMinor)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between font-bold text-zinc-900">
                  <span>To pay</span>
                  <span>{money(bill.dueMinor)}</span>
                </div>
              </div>
              {stage === "done" && reviews && (reviews.googleReviewUrl || reviews.social.length) ? (
                <div className="space-y-2 rounded-2xl border border-zinc-200 bg-white p-3">
                  <p className="text-center text-xs font-semibold text-zinc-700">
                    Enjoyed your meal? Tell us how it went.
                  </p>
                  {reviews.googleReviewUrl ? (
                    <a
                      href={reviews.googleReviewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-2 rounded-xl border border-zinc-200 py-2 text-xs font-semibold text-zinc-900"
                    >
                      <GoogleMark size={20} /> Review us on Google
                    </a>
                  ) : null}
                  {reviews.social.length ? (
                    <div className="flex flex-wrap justify-center gap-2">
                      {reviews.social.map((link) =>
                        isSocialPlatform(link.platform) ? (
                          <a
                            key={link.platform}
                            href={link.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={SOCIAL_PLATFORM_INFO[link.platform].label}
                          >
                            <SocialIcon platform={link.platform} size={36} />
                          </a>
                        ) : null,
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {stage !== "done" ? (
                <p className="text-[11px] text-zinc-500">
                  {bill.hasPhone
                    ? `After you confirm, the bill PDF is sent on WhatsApp to ${bill.phoneHint}.`
                    : "After you confirm, you can save the bill as a PDF."}
                </p>
              ) : null}
              {error && stage === "review" ? (
                <p className="text-xs font-semibold text-rose-600">{error}</p>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex gap-2 border-t border-zinc-100 px-5 py-4">
          {stage === "done" ? (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={() => void savePdf()}
                className="flex-1 cursor-pointer rounded-full border border-zinc-200 py-2.5 text-xs font-semibold text-zinc-800 disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save PDF"}
              </button>
              {onOrderMore ? (
                <button
                  type="button"
                  onClick={onOrderMore}
                  className="flex-1 cursor-pointer rounded-full bg-zinc-950 py-2.5 text-xs font-semibold text-white"
                >
                  Order something else?
                </button>
              ) : (
                <a
                  href={`/dine/${tableToken}`}
                  className="flex-1 cursor-pointer rounded-full bg-zinc-950 py-2.5 text-center text-xs font-semibold text-white"
                >
                  Order something else?
                </a>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={stage === "sending"}
                onClick={onClose}
                className="flex-1 cursor-pointer rounded-full border border-zinc-200 py-2.5 text-xs font-semibold text-zinc-700 disabled:opacity-50"
              >
                Not now
              </button>
              {stage === "review" || stage === "sending" ? (
                <button
                  type="button"
                  disabled={stage === "sending"}
                  onClick={() => void confirm()}
                  className="flex-1 cursor-pointer rounded-full bg-zinc-950 py-2.5 text-xs font-semibold text-white disabled:opacity-60"
                >
                  {stage === "sending" ? "Generating…" : "Confirm and generate"}
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function RequestWatch({ token }: { token: string }) {
  const [popup, setPopup] = useState<string | null>(null);
  const seen = useMemo(() => new Map<string, string>(), []);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      const res = await listTableRequestsServerFn({ data: { token } });
      if (stop || !res.ok) return;
      for (const row of res.requests) {
        const previous = seen.get(row.id);
        if (previous && previous !== row.status) {
          const label =
            row.status === "acknowledged"
              ? "Staff are on the way."
              : row.status === "resolved"
                ? "That request is done. You can ask again."
                : `Request updated: ${row.status}`;
          setPopup(label);
        }
        seen.set(row.id, row.status);
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 5000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [seen, token]);
  if (!popup) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-4">
      <div className="w-full max-w-sm rounded-3xl bg-white p-5 text-center shadow-2xl">
        <BellRing className="mx-auto h-8 w-8 text-orange-500" />
        <p className="mt-2 text-sm font-semibold text-zinc-800">{popup}</p>
        <button
          type="button"
          onClick={() => setPopup(null)}
          className="mt-4 rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white"
        >
          OK
        </button>
      </div>
    </div>
  );
}
