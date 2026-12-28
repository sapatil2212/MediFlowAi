import { useCallback, useEffect, useMemo, useState } from "react";

import {
  createDineRequestServerFn,
  getDineOrderServerFn,
  getDinePageServerFn,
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
  wifi: { ssid: string; security: "wpa" | "open"; password: string } | null;
  categories: { id: string; name: string; dishes: Dish[] }[];
  more: Dish[];
  chefsPicks: Dish[];
};

type CartLine = { itemId: string; quantity: number; note: string };

const btn =
  "rounded-full border border-stone-200 bg-white px-4 py-3 text-sm font-semibold text-stone-800 shadow-sm active:scale-[0.98]";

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
  const color = diet === "egg" ? "border-amber-600" : veg ? "border-emerald-700" : "border-red-700";
  const dot = diet === "egg" ? "bg-amber-600" : veg ? "bg-emerald-700" : "bg-red-700";
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-stone-500">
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
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [kitchenNote, setKitchenNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [tracked, setTracked] = useState<string[]>([]);
  const [requestNote, setRequestNote] = useState("");
  const [game, setGame] = useState<"match" | "rush" | null>(null);

  const load = useCallback(async () => {
    const res = await getDinePageServerFn({ data: { token } });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setMenu(res);
    setError(null);
  }, [token]);

  useEffect(() => {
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
      taxHundredths: menu.taxHundredths,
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
    localStorage.setItem(
      ordersKey(token),
      JSON.stringify([res.trackingToken, ...previous].slice(0, 10)),
    );
    setCart([]);
    window.location.assign(`/dine/order/${res.trackingToken}`);
  }

  if (error) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md items-center px-5">
        <p className="text-sm font-semibold text-stone-700">{error}</p>
      </main>
    );
  }
  if (!menu || !bill) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md items-center px-5">
        <p className="text-sm font-semibold text-stone-500">Loading the table…</p>
      </main>
    );
  }

  const showPicks = category === "all" && !query.trim() && !vegOnly;

  return (
    <main className="mx-auto min-h-screen max-w-md bg-stone-100 px-4 pb-28 pt-6 text-stone-900">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
          {menu.restaurantName}
        </p>
        <h1 className="mt-1 text-2xl font-semibold">{menu.tableName}</h1>
        {menu.area ? <p className="text-sm text-stone-500">{menu.area}</p> : null}
        {menu.welcomeMessage ? (
          <p className="mt-3 text-sm text-stone-700">{menu.welcomeMessage}</p>
        ) : null}
      </header>

      {!menu.orderingEnabled ? (
        <p className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
          Ordering from the table is paused. You can still browse the menu and call staff.
        </p>
      ) : null}
      {notice ? (
        <p className="mt-4 rounded-2xl bg-white px-4 py-3 text-sm font-medium text-stone-700">
          {notice}
        </p>
      ) : null}

      {view === "home" ? (
        <div className="mt-6 grid grid-cols-2 gap-3">
          <button type="button" className={btn} onClick={() => setView("menu")}>
            Show menu
          </button>
          <button
            type="button"
            className={btn}
            disabled={!menu.orderingEnabled}
            onClick={() => setView("cart")}
          >
            {cart.length
              ? `Your order (${cart.reduce((n, line) => n + line.quantity, 0)})`
              : "Add to cart"}
          </button>
          <a
            className={`${btn} text-center ${tracked[0] ? "" : "pointer-events-none opacity-40"}`}
            href={tracked[0] ? `/dine/order/${tracked[0]}` : "#"}
          >
            Track order
          </a>
          <button type="button" className={btn} onClick={() => void callStaff("waiter")}>
            Call waiter
          </button>
          <button type="button" className={btn} onClick={() => void callStaff("water")}>
            Water
          </button>
          <button type="button" className={btn} onClick={() => void callStaff("bill")}>
            Bill
          </button>
          <button type="button" className={btn} onClick={() => void callStaff("cleaning")}>
            Clean table
          </button>
          <button
            type="button"
            className={btn}
            disabled={!menu.wifi}
            onClick={() => setView("wifi")}
          >
            Wi-Fi
          </button>
          <button type="button" className={`${btn} col-span-2`} onClick={() => setView("play")}>
            Play
          </button>
          <label className="col-span-2 text-xs font-semibold text-stone-500">
            Note for staff
            <input
              value={requestNote}
              maxLength={300}
              onChange={(event) => setRequestNote(event.target.value)}
              placeholder="Optional"
              className="mt-1 w-full rounded-full border border-stone-200 bg-white px-4 py-2 text-sm font-normal text-stone-800"
            />
          </label>
        </div>
      ) : null}

      {view === "menu" || view === "cart" ? (
        <div className="mt-5">
          <div className="flex gap-2">
            <button
              type="button"
              className="text-sm font-semibold text-stone-500"
              onClick={() => setView("home")}
            >
              Home
            </button>
            <button
              type="button"
              className="text-sm font-semibold text-stone-900"
              onClick={() => setView("menu")}
            >
              Menu
            </button>
            <button
              type="button"
              className="text-sm font-semibold text-stone-900"
              onClick={() => setView("cart")}
            >
              Cart
            </button>
          </div>
          {view === "menu" ? (
            <>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search dishes"
                className="mt-3 w-full rounded-full border border-stone-200 bg-white px-4 py-2 text-sm"
              />
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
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
                <Chip on={vegOnly} onClick={() => setVegOnly((value) => !value)}>
                  Veg
                </Chip>
              </div>
              {showPicks && menu.chefsPicks.length ? (
                <section className="mt-4">
                  <h2 className="text-sm font-semibold">Chef's picks</h2>
                  <div className="mt-2 space-y-2">
                    {menu.chefsPicks.map((dish) => (
                      <DishCard
                        key={dish.id}
                        dish={dish}
                        currency={menu.currency}
                        onAdd={() => add(dish)}
                      />
                    ))}
                  </div>
                </section>
              ) : null}
              <div className="mt-4 space-y-2">
                {visible.map((dish) => (
                  <DishCard
                    key={dish.id}
                    dish={dish}
                    currency={menu.currency}
                    onAdd={() => add(dish)}
                  />
                ))}
                {visible.length === 0 ? (
                  <p className="text-sm text-stone-500">No dishes match.</p>
                ) : null}
              </div>
            </>
          ) : (
            <div className="mt-4 space-y-3">
              {cart.length === 0 ? (
                <p className="text-sm text-stone-500">The cart is empty.</p>
              ) : null}
              {cart.map((line) => {
                const dish = byId.get(line.itemId);
                if (!dish) return null;
                return (
                  <div key={line.itemId} className="rounded-2xl bg-white p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold">{dish.name}</p>
                        <p className="text-xs text-stone-500">
                          {formatMoney(dish.priceMinor * line.quantity, menu.currency)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="h-8 w-8 rounded-full border"
                          onClick={() =>
                            setCart((rows) =>
                              rows.flatMap((row) =>
                                row.itemId !== line.itemId
                                  ? [row]
                                  : row.quantity === 1
                                    ? []
                                    : [{ ...row, quantity: row.quantity - 1 }],
                              ),
                            )
                          }
                        >
                          −
                        </button>
                        <span className="text-sm font-semibold">{line.quantity}</span>
                        <button
                          type="button"
                          className="h-8 w-8 rounded-full border"
                          onClick={() => add(dish)}
                        >
                          +
                        </button>
                      </div>
                    </div>
                    <input
                      value={line.note}
                      maxLength={300}
                      placeholder="Note for this dish"
                      onChange={(event) =>
                        setCart((rows) =>
                          rows.map((row) =>
                            row.itemId === line.itemId ? { ...row, note: event.target.value } : row,
                          ),
                        )
                      }
                      className="mt-2 w-full rounded-xl border border-stone-200 px-3 py-2 text-xs"
                    />
                  </div>
                );
              })}
              <label className="block text-xs font-semibold text-stone-500">
                Kitchen note
                <textarea
                  value={kitchenNote}
                  maxLength={500}
                  onChange={(event) => setKitchenNote(event.target.value)}
                  className="mt-1 w-full rounded-2xl border border-stone-200 bg-white px-3 py-2 text-sm font-normal text-stone-800"
                />
              </label>
              <label className="block text-xs font-semibold text-stone-500">
                Name
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className="mt-1 w-full rounded-full border border-stone-200 bg-white px-4 py-2 text-sm font-normal"
                />
              </label>
              <label className="block text-xs font-semibold text-stone-500">
                Mobile {menu.requirePhone ? "" : "(optional)"}
                <input
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  className="mt-1 w-full rounded-full border border-stone-200 bg-white px-4 py-2 text-sm font-normal"
                />
              </label>
              <BillRows currency={menu.currency} bill={bill} paid={0} />
              <button
                type="button"
                disabled={busy || cart.length === 0 || !menu.orderingEnabled}
                onClick={() => void place()}
                className="w-full rounded-full bg-stone-900 py-3 text-sm font-semibold text-white disabled:opacity-40"
              >
                {busy ? "Placing…" : "Place order"}
              </button>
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
            className="text-sm font-semibold text-stone-500"
            onClick={() => {
              setGame(null);
              setView("home");
            }}
          >
            Home
          </button>
          {game === null ? (
            <div className="mt-3 grid gap-3">
              <button type="button" className={btn} onClick={() => setGame("match")}>
                Table Match
              </button>
              <button type="button" className={btn} onClick={() => setGame("rush")}>
                Service Rush
              </button>
            </div>
          ) : null}
          {game === "match" ? (
            <TableMatch names={dishes.map((dish) => dish.name).filter(Boolean)} />
          ) : null}
          {game === "rush" ? <ServiceRush /> : null}
        </div>
      ) : null}

      {cart.length && view !== "cart" ? (
        <button
          type="button"
          onClick={() => setView("cart")}
          className="fixed inset-x-4 bottom-4 mx-auto max-w-md rounded-full bg-stone-900 py-3 text-sm font-semibold text-white"
        >
          Cart · {formatMoney(bill.totalMinor, menu.currency)}
        </button>
      ) : null}
    </main>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${on ? "bg-stone-900 text-white" : "bg-white text-stone-600"}`}
    >
      {children}
    </button>
  );
}

function DishCard({ dish, currency, onAdd }: { dish: Dish; currency: string; onAdd: () => void }) {
  return (
    <article
      className={`flex gap-3 rounded-2xl bg-white p-3 ${dish.available ? "" : "opacity-60"}`}
    >
      {dish.photoUrl ? (
        <img src={dish.photoUrl} alt="" className="h-16 w-16 rounded-xl object-cover" />
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-semibold">{dish.name}</h3>
          <p className="text-sm font-semibold">{formatMoney(dish.priceMinor, currency)}</p>
        </div>
        <DietMark diet={dish.diet} />
        {dish.description ? (
          <p className="mt-1 text-xs text-stone-500">{dish.description}</p>
        ) : null}
        {dish.prepMinutes ? (
          <p className="mt-1 text-[11px] text-stone-400">~{dish.prepMinutes} min</p>
        ) : null}
        {dish.available ? (
          <button
            type="button"
            onClick={onAdd}
            className="mt-2 text-xs font-semibold text-stone-900"
          >
            Add
          </button>
        ) : (
          <p className="mt-2 text-xs font-semibold text-stone-400">Sold out</p>
        )}
      </div>
    </article>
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
  };
  paid: number;
}) {
  const row = (label: string, minor: number) => (
    <div className="flex justify-between text-xs text-stone-600">
      <span>{label}</span>
      <span>{formatMoney(minor, currency)}</span>
    </div>
  );
  return (
    <div className="space-y-1 rounded-2xl bg-white p-3">
      {row("Subtotal", bill.subtotalMinor)}
      {row("Service charge", bill.serviceMinor)}
      {row("Tax", bill.taxMinor)}
      {bill.discountMinor ? row("Discount", bill.discountMinor) : null}
      <div className="flex justify-between pt-1 text-sm font-semibold">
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
      <button type="button" className="text-sm font-semibold text-stone-500" onClick={onBack}>
        Home
      </button>
      <h2 className="mt-2 text-lg font-semibold">{wifi.ssid}</h2>
      {wifi.security === "open" ? (
        <p className="mt-2 text-sm text-stone-600">This network has no password.</p>
      ) : (
        <>
          <p className="mt-2 font-mono text-sm">{show ? wifi.password : "••••••••"}</p>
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
      <p className="mt-2 text-center text-[11px] text-stone-400">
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
      <p className="text-xs font-semibold text-stone-500">Moves {moves}</p>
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
      <p className="text-xs font-semibold text-stone-500">
        {left > 0 ? `${left}s · ${score}` : `Score ${score}`}
      </p>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {cells.map((cell, index) => (
          <button
            key={index}
            type="button"
            disabled={left === 0}
            onClick={() => {
              if (cell === "plate") setScore((value) => value + 1);
              if (cell === "chilli") setScore((value) => value - 1);
              setCells((rows) => rows.map((row, i) => (i === index ? null : row)));
            }}
            className="h-16 rounded-xl bg-white text-lg"
          >
            {cell === "plate" ? "🍽️" : cell === "chilli" ? "🌶️" : ""}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-stone-500">Tap the plates. Avoid the chillies.</p>
    </div>
  );
}

type PublicOrder = {
  order: {
    orderNo: number;
    status: "placed" | "accepted" | "preparing" | "ready" | "served" | "completed" | "cancelled";
    tableName: string;
    guestName: string;
    cancelReason: string;
    subtotalMinor: number;
    serviceMinor: number;
    taxMinor: number;
    discountMinor: number;
    totalMinor: number;
    paidMinor: number;
    balanceMinor: number;
    lines: { name: string; quantity: number; lineTotalMinor: number; note: string; diet: string }[];
    rated: boolean;
  };
  currency: string;
  feedbackEnabled: boolean;
  rated: boolean;
  googleReviewUrl: string;
  restaurantName: string;
  whatsappPhone: string;
  upi: { vpa: string; name: string } | null;
  tableToken: string;
};

export function GuestOrder({ token }: { token: string }) {
  const [data, setData] = useState<PublicOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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
    }, 8000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (error)
    return <main className="mx-auto max-w-md px-5 py-10 text-sm font-semibold">{error}</main>;
  if (!data)
    return (
      <main className="mx-auto max-w-md px-5 py-10 text-sm text-stone-500">Loading the order…</main>
    );
  const order = data.order;
  const step = trackerStep(order.status);
  const active = order.status !== "completed" && order.status !== "cancelled";
  const waText = `Hi, this is about order #${order.orderNo} at ${order.tableName}`;
  const wa = data.whatsappPhone
    ? `https://wa.me/${data.whatsappPhone}?text=${encodeURIComponent(waText)}`
    : "";

  return (
    <main className="mx-auto min-h-screen max-w-md bg-stone-100 px-4 py-6 text-stone-900">
      <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
        {data.restaurantName}
      </p>
      <h1 className="mt-1 text-2xl font-semibold">Order #{order.orderNo}</h1>
      <p className="text-sm text-stone-500">{order.tableName}</p>
      <p className="mt-3 text-sm font-semibold">
        {guestStatusLine(order.status, order.cancelReason)}
      </p>
      {order.status !== "cancelled" ? (
        <ol className="mt-4 grid grid-cols-4 gap-2">
          {TRACKER_STEPS.map((label, index) => (
            <li
              key={label}
              className={`rounded-xl px-1 py-2 text-center text-[10px] font-semibold ${index <= step ? "bg-stone-900 text-white" : "bg-white text-stone-400"}`}
            >
              {label}
            </li>
          ))}
        </ol>
      ) : null}
      {wa ? (
        <a href={wa} className={`${btn} mt-4 block text-center`}>
          Get updates on WhatsApp
        </a>
      ) : null}
      <div className="mt-4 space-y-2">
        {order.lines.map((line, index) => (
          <div key={index} className="rounded-2xl bg-white px-3 py-2 text-sm">
            <div className="flex justify-between gap-2">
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
          bill={{
            subtotalMinor: order.subtotalMinor,
            serviceMinor: order.serviceMinor,
            taxMinor: order.taxMinor,
            discountMinor: order.discountMinor,
            totalMinor: order.totalMinor,
          }}
          paid={order.paidMinor}
        />
      </div>
      {data.upi ? (
        <a
          className={`${btn} mt-3 block text-center`}
          href={upiPayLink({
            vpa: data.upi.vpa,
            name: data.upi.name,
            amountMinor: order.balanceMinor,
            note: `Order ${order.orderNo}`,
          })}
        >
          Pay {formatMoney(order.balanceMinor, data.currency)}
        </a>
      ) : null}
      {data.tableToken ? (
        <div className="mt-3 space-y-2">
          <input
            value={requestNote}
            maxLength={300}
            onChange={(event) => setRequestNote(event.target.value)}
            placeholder="Note for staff (optional)"
            className="w-full rounded-full border border-stone-200 bg-white px-4 py-2 text-sm"
          />
          <div className="grid grid-cols-2 gap-2">
            {(["waiter", "water", "bill", "cleaning"] as const).map((type) => (
              <button
                key={type}
                type="button"
                className={btn}
                onClick={() =>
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
                  )
                }
              >
                {type === "waiter"
                  ? "Call waiter"
                  : type === "bill"
                    ? "Bill"
                    : type === "water"
                      ? "Water"
                      : "Clean table"}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {notice ? <p className="mt-3 text-sm">{notice}</p> : null}
      {data.feedbackEnabled &&
      (order.status === "served" || order.status === "completed") &&
      !data.rated &&
      !order.rated ? (
        <form
          className="mt-4 rounded-2xl bg-white p-4"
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
          <p className="text-sm font-semibold">How was the visit?</p>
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
            className="mt-2 w-full rounded-full bg-stone-900 py-2 text-sm font-semibold text-white"
          >
            Send rating
          </button>
        </form>
      ) : null}
      {google ? (
        <a href={google} className={`${btn} mt-3 block text-center`}>
          Review us on Google
        </a>
      ) : null}
      {!data.googleReviewUrl && data.feedbackEnabled ? null : null}
      {active ? (
        <p className="mt-4 text-center text-[11px] text-stone-400">
          This page updates while the order is open.
        </p>
      ) : null}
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
      <span className="text-xs font-semibold text-stone-500">{label}</span>
      <span>
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            onClick={() => onChange(star)}
            className={`px-1 text-lg ${star <= value ? "text-amber-500" : "text-stone-300"}`}
          >
            ★
          </button>
        ))}
      </span>
    </div>
  );
}
