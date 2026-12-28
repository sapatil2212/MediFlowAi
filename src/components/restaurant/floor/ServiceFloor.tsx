import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import {
  bulkCreateFloorTablesServerFn,
  createStaffOrderServerFn,
  deleteFloorTableServerFn,
  deleteFloorUserServerFn,
  deleteMenuCategoryOpsServerFn,
  deleteMenuDishOpsServerFn,
  getFloorOrderServerFn,
  getFloorOverviewServerFn,
  getMyFloorAccountServerFn,
  getNotifyTemplatesServerFn,
  getOpsSettingsServerFn,
  getSalesServerFn,
  listFeedbackServerFn,
  listFloorNoticesServerFn,
  listFloorOrdersServerFn,
  listFloorPaymentsServerFn,
  listFloorTablesServerFn,
  listFloorTeamServerFn,
  listMenuForOrderServerFn,
  listMenuOpsServerFn,
  listNotifyLogServerFn,
  listQrCodesServerFn,
  listStaffRequestsServerFn,
  markAllFloorNoticesReadServerFn,
  markFloorNoticeReadServerFn,
  recordOrderPaymentServerFn,
  refundOrderPaymentServerFn,
  resolveAllStaffRequestsServerFn,
  rotateQrTokenServerFn,
  saveFloorTableServerFn,
  saveFloorUserServerFn,
  saveMenuCategoryOpsServerFn,
  saveMenuDishOpsServerFn,
  saveNotifyTemplateServerFn,
  saveOpsSettingsServerFn,
  setDishAvailabilityServerFn,
  setFloorTableStatusServerFn,
  setFloorUserActiveServerFn,
  setOrderDiscountServerFn,
  setOrderStatusServerFn,
  setStaffRequestStatusServerFn,
  testNotifyTemplateServerFn,
  updateMyFloorAccountServerFn,
} from "../../../lib/restaurant-ops.server";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  ageTone,
  billHtml,
  floorAllows,
  formatAge,
  formatMoney,
  computeBill,
  googleReviewProblem,
  kitchenLane,
  minorToMajor,
  nextOrderStatus,
  noticeRecordMissing,
  orderColumn,
  requestLabel,
  type NotifyEvent,
  type OrderStatus,
} from "../../../lib/restaurant-ops";

const SOUND_KEY = "bmt_floor_sound";

type OrderCard = {
  id: string;
  orderNo: number;
  tableName: string;
  source: string;
  service: string;
  guestName: string;
  guestPhone: string;
  status: OrderStatus;
  paymentStatus: string;
  totalMinor: number;
  balanceMinor: number;
  kitchenNote: string;
  cancelReason: string;
  createdAt: string | null;
  lines: { quantity: number; name: string; diet: string; note: string }[];
};

function soundOn() {
  return typeof window !== "undefined" && localStorage.getItem(SOUND_KEY) !== "off";
}

function setSound(on: boolean) {
  localStorage.setItem(SOUND_KEY, on ? "on" : "off");
}

let audioReady = false;
function chime() {
  if (!soundOn() || !audioReady) return;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  const ctx = new Ctx();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = 880;
  gain.gain.value = 0.04;
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.12);
  osc.onended = () => void ctx.close();
}

function armSound() {
  audioReady = true;
}

function useFloorPoll(load: () => void | Promise<void>, ms: number) {
  useEffect(() => {
    let stopped = false;
    const run = () => {
      if (!stopped && document.visibilityState === "visible") void load();
    };
    run();
    const timer = window.setInterval(run, ms);
    document.addEventListener("visibilitychange", run);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [load, ms]);
}

function useNow(ms = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(timer);
  }, [ms]);
  return now;
}

function ageOf(iso: string | null, now: number) {
  if (!iso) return 0;
  return Math.max(0, now - new Date(iso).getTime());
}

function Note({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
      {text}
    </p>
  );
}

function SoundToggle() {
  const [on, setOn] = useState(false);
  useEffect(() => setOn(soundOn()), []);
  return (
    <button
      type="button"
      onClick={() => {
        armSound();
        const next = !soundOn();
        setSound(next);
        setOn(next);
      }}
      className="rounded-full border border-zinc-200 px-3 py-1.5 text-[11px] font-semibold text-zinc-600"
    >
      Sound {on ? "on" : "off"}
    </button>
  );
}

function money(minor: number) {
  return formatMoney(minor, "INR");
}

export function FloorCallBanner() {
  const [rows, setRows] = useState<
    { id: string; tableName: string; type: string; status: string }[]
  >([]);
  const [armed, setArmed] = useState(false);
  const load = useCallback(async () => {
    const res = await listStaffRequestsServerFn({ data: { view: "open" } });
    if (res.ok) setRows(res.requests);
  }, []);
  useFloorPoll(load, 10000);
  const ringing = rows.filter((row) => row.status === "open");
  useEffect(() => {
    if (!armed || ringing.length === 0) return;
    chime();
    const timer = window.setInterval(chime, 2800);
    return () => window.clearInterval(timer);
  }, [armed, ringing.length]);
  if (rows.length === 0) return null;
  return (
    <div className="sticky top-0 z-30 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold text-amber-950">
          {rows.map((row) => `${row.tableName}: ${requestLabel(row.type)}`).join(" · ")}
        </p>
        {!armed ? (
          <button
            type="button"
            className="rounded-full bg-amber-900 px-3 py-1 text-[11px] font-semibold text-white"
            onClick={() => {
              armSound();
              setArmed(true);
              setSound(true);
            }}
          >
            Tap to allow the call sound
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function ServiceToday({
  onNavigate,
  compact,
}: {
  onNavigate: (tab: string) => void;
  compact?: boolean;
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof getFloorOverviewServerFn>> | null>(
    null,
  );
  const load = useCallback(async () => {
    const res = await getFloorOverviewServerFn();
    setData(res);
  }, []);
  useFloorPoll(load, 20000);
  if (!data || !data.ok) return <Note text={data && !data.ok ? data.error : null} />;
  const cards = [
    ["Sales today", money(data.salesMinor), `Avg ${money(data.averageMinor)}`],
    ["Orders today", String(data.orderCount), `${data.inProgress} in progress`],
    ["Waiting", String(data.fresh), "New orders"],
    ["Calls", String(data.openRequests), "Open requests"],
    ["Tables", `${data.occupied} / ${data.activeTables}`, "Occupied"],
    [
      "Rating (30d)",
      data.ratingAverage == null ? "—" : String(data.ratingAverage),
      `${data.ratingCount} ratings`,
    ],
  ];
  return (
    <section className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {cards.map(([label, value, hint]) => (
          <div key={label} className="rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">{label}</p>
            <p className="mt-1 text-lg font-semibold text-zinc-900">{value}</p>
            <p className="text-[11px] text-zinc-500">{hint}</p>
          </div>
        ))}
      </div>
      {!compact ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <h2 className="text-sm font-semibold">Orders in progress</h2>
            <ul className="mt-3 space-y-2">
              {data.activeOrders.map((order) => (
                <li key={order.id} className="flex justify-between text-xs">
                  <span>
                    #{order.orderNo} · {order.tableName}
                  </span>
                  <span className="text-zinc-500">
                    {order.status} · {money(order.totalMinor)}
                  </span>
                </li>
              ))}
              {data.activeOrders.length === 0 ? (
                <li className="text-xs text-zinc-400">No open orders.</li>
              ) : null}
            </ul>
            <p className="mt-3 text-[11px] text-zinc-500">
              New {data.fresh} · Kitchen {data.kitchen} · Ready {data.ready} · Served {data.served}
            </p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-4 text-xs text-zinc-600">
            <h2 className="text-sm font-semibold text-zinc-900">Today's floor</h2>
            <p className="mt-2">
              Available {data.available} · Reserved {data.reserved} · Cleaning {data.cleaning}
            </p>
            <p>
              Reservations today {data.reservationsToday} · Still to confirm{" "}
              {data.reservationsPending}
            </p>
            <p>
              Open bills {data.openBills} · {money(data.openDueMinor)} due
            </p>
            <p>
              Menu in stock {data.menuInStock} / {data.menuTotal}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {["Live Orders", "Kitchen", "QR Codes", "Menu", "Payments"].map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => onNavigate(tab)}
                  className="rounded-full bg-zinc-950 px-3 py-1.5 text-[11px] font-semibold text-white"
                >
                  {tab === "QR Codes"
                    ? "Print QR codes"
                    : tab === "Menu"
                      ? "Update the menu"
                      : tab === "Payments"
                        ? "Collect payments"
                        : tab}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function RestaurantServiceTab({
  tab,
  role,
  onNavigate,
  focusRef,
  onFocusClear,
}: {
  tab: string;
  role: string;
  onNavigate: (tab: string) => void;
  focusRef?: string | null;
  onFocusClear?: () => void;
}) {
  if (tab === "Live Orders")
    return <OrdersBoard role={role} focusId={focusRef ?? null} onFocusClear={onFocusClear} />;
  if (tab === "Kitchen") return <KitchenBoard role={role} />;
  if (tab === "Requests") return <RequestsDesk role={role} focusId={focusRef ?? null} />;
  if (tab === "Floor Tables") return <TablesBoard role={role} onNavigate={onNavigate} />;
  if (tab === "Menu") return <MenuBoard role={role} />;
  if (tab === "Payments") return <PaymentsBoard role={role} />;
  if (tab === "QR Codes") return <QrSheet role={role} />;
  if (tab === "Sales") return <SalesBoard />;
  if (tab === "Feedback") return <FeedbackBoard />;
  if (tab === "Floor Team") return <TeamBoard />;
  if (tab === "Order Alerts") return <AlertsBoard />;
  if (tab === "QR Settings") return <QrSettings />;
  if (tab === "My Account") return <MyAccount />;
  return null;
}

function OrdersBoard({
  role,
  focusId,
  onFocusClear,
}: {
  role: string;
  focusId?: string | null;
  onFocusClear?: () => void;
}) {
  const [view, setView] = useState("active");
  const [search, setSearch] = useState("");
  const [orders, setOrders] = useState<OrderCard[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [taking, setTaking] = useState(false);
  const seen = useRef<Set<string>>(new Set());
  const now = useNow();
  useEffect(() => {
    if (!focusId) return;
    setView("all");
    setOpenId(focusId);
  }, [focusId]);
  const load = useCallback(async () => {
    const res = await listFloorOrdersServerFn({ data: { view, search } });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    if (
      seen.current.size &&
      res.orders.some((order) => order.status === "placed" && !seen.current.has(order.id))
    )
      chime();
    seen.current = new Set(res.orders.map((order) => order.id));
    setOrders(res.orders as OrderCard[]);
  }, [search, view]);
  useFloorPoll(load, 20000);
  const columns = [
    ["new", "New"],
    ["kitchen", "In kitchen"],
    ["ready", "Ready"],
    ["served", "Served"],
  ] as const;
  return (
    <section className="space-y-4" onPointerDown={armSound}>
      <div className="flex flex-wrap items-center gap-2">
        {["active", "today", "all"].map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setView(item)}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold ${view === item ? "bg-zinc-950 text-white" : "bg-white text-zinc-600"}`}
          >
            {item === "active" ? "Active" : item === "today" ? "Today" : "All"}
          </button>
        ))}
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Order, guest, phone, table"
          className="rounded-full border border-zinc-200 px-4 py-1.5 text-xs"
        />
        <SoundToggle />
        {floorAllows(role, "orders.write") ? (
          <button
            type="button"
            onClick={() => setTaking(true)}
            className="rounded-full bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white"
          >
            New staff order
          </button>
        ) : null}
      </div>
      <Note text={error} />
      {view === "active" ? (
        <div className="grid gap-3 lg:grid-cols-4">
          {columns.map(([id, label]) => (
            <div key={id} className="rounded-2xl border border-zinc-200 bg-white p-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-400">{label}</h2>
              <div className="mt-2 space-y-2">
                {orders
                  .filter((order) => orderColumn(order.status) === id)
                  .map((order) => (
                    <OrderTile
                      key={order.id}
                      order={order}
                      now={now}
                      onOpen={() => setOpenId(order.id)}
                    />
                  ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {orders.map((order) => (
            <button
              key={order.id}
              type="button"
              onClick={() => setOpenId(order.id)}
              className="flex w-full justify-between rounded-2xl border border-zinc-200 bg-white px-4 py-3 text-left text-xs"
            >
              <span>
                #{order.orderNo} · {order.tableName} · {order.guestName || "Guest"}
              </span>
              <span>
                {order.status} · {money(order.totalMinor)}
              </span>
            </button>
          ))}
        </div>
      )}
      {openId ? (
        <OrderDrawer
          id={openId}
          role={role}
          missingCopy={openId === focusId ? noticeRecordMissing("order", false) : null}
          onClose={() => {
            setOpenId(null);
            onFocusClear?.();
            void load();
          }}
        />
      ) : null}
      {taking ? (
        <StaffOrder
          tableId={null}
          onClose={() => {
            setTaking(false);
            void load();
          }}
        />
      ) : null}
    </section>
  );
}

function OrderTile({ order, now, onOpen }: { order: OrderCard; now: number; onOpen: () => void }) {
  const tone = ageTone(ageOf(order.createdAt, now));
  const ring =
    tone === "red" ? "border-red-300" : tone === "amber" ? "border-amber-300" : "border-zinc-200";
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`w-full rounded-xl border ${ring} p-3 text-left`}
    >
      <div className="flex justify-between text-xs font-semibold">
        <span>#{order.orderNo}</span>
        <span>{formatAge(ageOf(order.createdAt, now))}</span>
      </div>
      <p className="mt-1 text-xs text-zinc-600">
        {order.tableName} · {order.lines.length} items
      </p>
      <p className="text-xs font-semibold">{money(order.totalMinor)}</p>
    </button>
  );
}

function OrderDrawer({
  id,
  role,
  onClose,
  missingCopy,
}: {
  id: string;
  role: string;
  onClose: () => void;
  missingCopy?: string | null;
}) {
  const [order, setOrder] = useState<
    | (OrderCard & {
        payments?: {
          id: string;
          method: string;
          amountMinor: number;
          reference: string;
          refunded: boolean;
        }[];
        subtotalMinor: number;
        serviceMinor: number;
        taxMinor: number;
        discountMinor: number;
        paidMinor: number;
      })
    | null
  >(null);
  const [methods, setMethods] = useState<string[]>(["cash", "upi", "card"]);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [discount, setDiscount] = useState("");
  const [reason, setReason] = useState("");
  const load = useCallback(async () => {
    const res = await getFloorOrderServerFn({ data: { id } });
    if (!res.ok) {
      setOrder(null);
      setError(res.error === "Order not found" && missingCopy ? missingCopy : res.error);
    } else {
      setOrder(res.order as NonNullable<typeof order>);
      setMethods(res.methods);
      setDiscount(minorToMajor(res.order.discountMinor));
    }
  }, [id, missingCopy]);
  useEffect(() => {
    void load();
  }, [load]);
  async function move(status: string) {
    const res = await setOrderStatusServerFn({ data: { id, status, reason } });
    if (!res.ok) setError(res.error);
    else void load();
  }
  if (!order)
    return (
      <Overlay onClose={onClose}>
        <Note text={error || "Loading…"} />
      </Overlay>
    );
  const next = nextOrderStatus(order.status);
  return (
    <Overlay onClose={onClose}>
      <div className="space-y-3">
        <h2 className="text-lg font-semibold">
          #{order.orderNo} · {order.tableName}
        </h2>
        <p className="text-xs text-zinc-500">
          {order.source === "qr" ? "Table QR" : "Staff"} · {order.guestName || "Guest"}{" "}
          {order.guestPhone}
        </p>
        <Note text={error} />
        {order.lines.map((line, index) => (
          <p key={index} className="text-sm">
            {line.quantity} × {line.name}{" "}
            {line.note ? <span className="text-amber-700">· {line.note}</span> : null}
          </p>
        ))}
        {order.kitchenNote ? (
          <p className="text-sm text-amber-700">Note: {order.kitchenNote}</p>
        ) : null}
        <p className="text-sm font-semibold">
          Total {money(order.totalMinor)} · Paid {money(order.paidMinor)} · Due{" "}
          {money(order.balanceMinor)}
        </p>
        {floorAllows(role, "orders.write") && next ? (
          <button
            type="button"
            onClick={() => void move(next)}
            className="rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white"
          >
            {labelFor(next)}
          </button>
        ) : null}
        {floorAllows(role, "orders.write") &&
        (order.status === "ready" || order.status === "served") ? (
          <button
            type="button"
            onClick={() => void move("completed")}
            className="ml-2 rounded-full border px-4 py-2 text-xs font-semibold"
          >
            Complete
          </button>
        ) : null}
        {floorAllows(role, "orders.write") &&
        order.status !== "completed" &&
        order.status !== "cancelled" ? (
          <div className="flex gap-2">
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Cancel reason"
              className="flex-1 rounded-full border px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => void move("cancelled")}
              className="rounded-full border border-rose-200 px-3 text-xs font-semibold text-rose-600"
            >
              Cancel
            </button>
          </div>
        ) : null}
        {order.cancelReason ? <p className="text-xs text-rose-600">{order.cancelReason}</p> : null}
        {floorAllows(role, "payments.record") && order.status !== "cancelled" ? (
          <div className="flex flex-wrap gap-2">
            <select
              value={method}
              onChange={(event) => setMethod(event.target.value)}
              className="rounded-full border px-3 py-1.5 text-xs"
            >
              {methods.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <input
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="Amount"
              className="w-24 rounded-full border px-3 py-1.5 text-xs"
            />
            <input
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              placeholder="Reference"
              className="w-28 rounded-full border px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              className="rounded-full bg-zinc-950 px-3 text-xs font-semibold text-white"
              onClick={() =>
                void recordOrderPaymentServerFn({ data: { id, method, amount, reference } }).then(
                  (res) => {
                    if (!res.ok) setError(res.error);
                    else void load();
                  },
                )
              }
            >
              Record payment
            </button>
          </div>
        ) : null}
        {floorAllows(role, "payments.record") ? (
          <div className="flex gap-2">
            <input
              value={discount}
              onChange={(event) => setDiscount(event.target.value)}
              className="w-24 rounded-full border px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              className="text-xs font-semibold"
              onClick={() =>
                void setOrderDiscountServerFn({ data: { id, amount: discount } }).then((res) => {
                  if (!res.ok) setError(res.error);
                  else void load();
                })
              }
            >
              Apply discount
            </button>
          </div>
        ) : null}
        <ul className="text-xs text-zinc-500">
          {(order.payments ?? []).map((payment) => (
            <li key={payment.id} className={payment.refunded ? "line-through" : ""}>
              {payment.method} {money(payment.amountMinor)} {payment.reference}
              {floorAllows(role, "payments.refund") && !payment.refunded ? (
                <button
                  type="button"
                  className="ml-2 font-semibold"
                  onClick={() =>
                    void refundOrderPaymentServerFn({ data: { id, paymentId: payment.id } }).then(
                      (res) => {
                        if (!res.ok) setError(res.error);
                        else void load();
                      },
                    )
                  }
                >
                  Refund
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="text-xs font-semibold"
          onClick={() => {
            const html = billHtml({
              restaurant: "Bill",
              orderNo: order.orderNo,
              table: order.tableName,
              when: new Date().toLocaleString(),
              lines: order.lines.map((line) => ({
                quantity: line.quantity,
                name: line.name,
                lineTotalMinor: "lineTotalMinor" in line ? Number(line.lineTotalMinor) : 0,
              })),
              bill: {
                subtotalMinor: order.subtotalMinor,
                serviceMinor: order.serviceMinor,
                taxMinor: order.taxMinor,
                discountMinor: order.discountMinor,
                totalMinor: order.totalMinor,
              },
              paidMinor: order.paidMinor,
            });
            const popup = window.open("", "_blank", "noopener,noreferrer,width=420,height=720");
            if (!popup) return;
            popup.document.write(html);
            popup.document.close();
            popup.focus();
            popup.print();
          }}
        >
          Print bill
        </button>
      </div>
    </Overlay>
  );
}

function labelFor(status: OrderStatus) {
  if (status === "accepted") return "Accept";
  if (status === "preparing") return "Start preparing";
  if (status === "ready") return "Mark ready";
  if (status === "served") return "Mark served";
  if (status === "completed") return "Complete";
  return status;
}

function Overlay({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[140] flex justify-end bg-zinc-950/30" onClick={onClose}>
      <div
        className="h-full w-full max-w-md overflow-y-auto bg-white p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="mb-3 text-xs font-semibold text-zinc-400"
        >
          Close
        </button>
        {children}
      </div>
    </div>
  );
}

function StaffOrder({ tableId, onClose }: { tableId: string | null; onClose: () => void }) {
  const [dishes, setDishes] = useState<{ id: string; name: string; priceMinor: number }[]>([]);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [service, setService] = useState(tableId ? "dine_in" : "counter");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void listMenuForOrderServerFn().then((res) => {
      if (res.ok) setDishes(res.dishes);
      else setError(res.error);
    });
  }, []);
  return (
    <Overlay onClose={onClose}>
      <h2 className="text-lg font-semibold">Staff order</h2>
      <Note text={error} />
      <select
        value={service}
        onChange={(event) => setService(event.target.value)}
        className="mt-3 w-full rounded-full border px-3 py-2 text-xs"
      >
        <option value="dine_in">Dine-in at this table</option>
        <option value="counter">Counter</option>
        <option value="takeaway">Takeaway</option>
      </select>
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Guest name"
        className="mt-2 w-full rounded-full border px-3 py-2 text-xs"
      />
      <input
        value={phone}
        onChange={(event) => setPhone(event.target.value)}
        placeholder="Mobile"
        className="mt-2 w-full rounded-full border px-3 py-2 text-xs"
      />
      <div className="mt-3 max-h-64 space-y-1 overflow-y-auto">
        {dishes.map((dish) => (
          <label key={dish.id} className="flex items-center justify-between text-xs">
            <span>{dish.name}</span>
            <input
              type="number"
              min={0}
              max={50}
              value={qty[dish.id] ?? 0}
              onChange={(event) =>
                setQty((current) => ({ ...current, [dish.id]: Number(event.target.value) }))
              }
              className="w-16 rounded-full border px-2 py-1"
            />
          </label>
        ))}
      </div>
      <textarea
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="Kitchen note"
        className="mt-2 w-full rounded-2xl border px-3 py-2 text-xs"
      />
      <button
        type="button"
        className="mt-3 rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white"
        onClick={() => {
          const lines = Object.entries(qty)
            .filter(([, quantity]) => quantity > 0)
            .map(([itemId, quantity]) => ({ itemId, quantity, note: "" }));
          void createStaffOrderServerFn({
            data: {
              tableId: service === "dine_in" ? tableId : null,
              service,
              name,
              phone,
              kitchenNote: note,
              lines,
            },
          }).then((res) => {
            if (!res.ok) setError(res.error);
            else onClose();
          });
        }}
      >
        Place order
      </button>
    </Overlay>
  );
}

function KitchenBoard({ role }: { role: string }) {
  const [orders, setOrders] = useState<OrderCard[]>([]);
  const [error, setError] = useState<string | null>(null);
  const seen = useRef<Set<string>>(new Set());
  const now = useNow();
  const load = useCallback(async () => {
    const res = await listFloorOrdersServerFn({ data: { view: "active", search: "" } });
    if (!res.ok) setError(res.error);
    else {
      setError(null);
      if (
        seen.current.size &&
        res.orders.some((order) => order.status === "placed" && !seen.current.has(order.id))
      )
        chime();
      seen.current = new Set(res.orders.map((order) => order.id));
      setOrders(res.orders as OrderCard[]);
    }
  }, []);
  useFloorPoll(load, 20000);
  const lanes = [
    ["new", "New", "preparing", "Start"],
    ["preparing", "Preparing", "ready", "Ready"],
    ["ready", "Ready to serve", "served", "Served"],
  ] as const;
  return (
    <section className="space-y-3" onPointerDown={armSound}>
      <div className="flex justify-between">
        <SoundToggle />
        <button
          type="button"
          className="text-xs font-semibold"
          onClick={() => {
            if (!document.fullscreenElement)
              void document.documentElement
                .requestFullscreen()
                .catch(() => setError("The browser refused full screen."));
            else void document.exitFullscreen();
          }}
        >
          Full screen
        </button>
      </div>
      <Note text={error} />
      <div className="grid gap-3 lg:grid-cols-3">
        {lanes.map(([lane, label, next, button]) => (
          <div key={lane}>
            <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-400">{label}</h2>
            <div className="mt-2 space-y-2">
              {orders
                .filter((order) => kitchenLane(order.status) === lane)
                .map((order) => {
                  const tone = ageTone(ageOf(order.createdAt, now));
                  return (
                    <article
                      key={order.id}
                      className={`rounded-2xl border bg-white p-3 ${tone === "red" ? "border-red-400" : tone === "amber" ? "border-amber-300" : "border-zinc-200"}`}
                    >
                      <div className="flex justify-between text-sm font-semibold">
                        <span>#{order.orderNo}</span>
                        <span>{formatAge(ageOf(order.createdAt, now))}</span>
                      </div>
                      <p className="text-xs text-zinc-500">{order.tableName}</p>
                      {order.lines.map((line, index) => (
                        <p key={index} className="text-sm">
                          {line.quantity} ×{" "}
                          <span className="text-[10px] uppercase">{line.diet}</span> {line.name}
                          {line.note ? (
                            <span className="text-amber-700"> — {line.note}</span>
                          ) : null}
                        </p>
                      ))}
                      {order.kitchenNote ? (
                        <p className="text-sm text-amber-700">{order.kitchenNote}</p>
                      ) : null}
                      {floorAllows(role, "orders.write") ? (
                        <button
                          type="button"
                          className="mt-2 rounded-full bg-zinc-950 px-3 py-1 text-xs font-semibold text-white"
                          onClick={() =>
                            void setOrderStatusServerFn({
                              data: { id: order.id, status: next, reason: "" },
                            }).then(() => load())
                          }
                        >
                          {button}
                        </button>
                      ) : null}
                    </article>
                  );
                })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function RequestsDesk({ role, focusId }: { role: string; focusId?: string | null }) {
  const [view, setView] = useState("open");
  const [rows, setRows] = useState<
    {
      id: string;
      tableName: string;
      type: string;
      note: string;
      status: string;
      createdAt: string | null;
      guestName?: string;
      guestPhone?: string;
      orderNo?: number | null;
    }[]
  >([]);
  const [error, setError] = useState<string | null>(null);
  const [loadedView, setLoadedView] = useState<string | null>(null);
  const seen = useRef<Set<string>>(new Set());
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    if (focusId) setView("week");
  }, [focusId]);
  const load = useCallback(async () => {
    const requested = view;
    const res = await listStaffRequestsServerFn({ data: { view: requested } });
    if (viewRef.current !== requested) return;
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (
      seen.current.size &&
      res.requests.some((row) => row.status === "open" && !seen.current.has(row.id))
    )
      chime();
    seen.current = new Set(res.requests.map((row) => row.id));
    setRows(res.requests);
    setError(null);
    setLoadedView(requested);
  }, [view]);
  useFloorPoll(load, 20000);
  const missing =
    focusId && loadedView === "week" && view === "week" && !rows.some((row) => row.id === focusId)
      ? noticeRecordMissing("request", false)
      : null;
  return (
    <section className="space-y-3" onPointerDown={armSound}>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setView("open")}
          className="rounded-full bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white"
        >
          Open
        </button>
        <button
          type="button"
          onClick={() => setView("week")}
          className="rounded-full border px-3 py-1.5 text-xs font-semibold"
        >
          Last 7 days
        </button>
        <SoundToggle />
        {floorAllows(role, "requests.resolveAll") ? (
          <button
            type="button"
            className="text-xs font-semibold text-rose-600"
            onClick={() => void resolveAllStaffRequestsServerFn().then(() => load())}
          >
            Resolve all
          </button>
        ) : null}
      </div>
      <Note text={error || missing} />
      {rows.map((row) => (
        <article
          key={row.id}
          className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-white px-4 py-3 ${
            row.id === focusId ? "border-zinc-950 ring-2 ring-zinc-950" : "border-zinc-200"
          }`}
        >
          <div>
            <p className="text-sm font-semibold">
              {row.tableName} · {requestLabel(row.type)}
              {row.orderNo ? ` · #${row.orderNo}` : ""}
            </p>
            <p className="text-xs text-zinc-500">
              {[row.guestName, row.guestPhone].filter(Boolean).join(" · ")}
              {row.note ? ` · ${row.note}` : ""} · {row.status}
            </p>
          </div>
          {floorAllows(role, "requests.resolveOne") && row.status !== "resolved" ? (
            <div className="flex gap-2">
              {row.status === "open" ? (
                <button
                  type="button"
                  className="rounded-full border px-3 py-1 text-xs font-semibold"
                  onClick={() =>
                    void setStaffRequestStatusServerFn({
                      data: { id: row.id, status: "acknowledged" },
                    }).then(() => load())
                  }
                >
                  On the way
                </button>
              ) : null}
              <button
                type="button"
                className="rounded-full bg-zinc-950 px-3 py-1 text-xs font-semibold text-white"
                onClick={() =>
                  void setStaffRequestStatusServerFn({
                    data: { id: row.id, status: "resolved" },
                  }).then(() => load())
                }
              >
                Done
              </button>
            </div>
          ) : null}
        </article>
      ))}
    </section>
  );
}

function TablesBoard({ role, onNavigate }: { role: string; onNavigate: (tab: string) => void }) {
  const [tables, setTables] = useState<
    {
      id: string;
      name: string;
      area: string;
      seats: number;
      state: string;
      floorStatus: string;
      activeOrders: number;
      openMinor: number;
    }[]
  >([]);
  const [error, setError] = useState<string | null>(null);
  const [ordering, setOrdering] = useState<string | null>(null);
  const [form, setForm] = useState({ id: "", name: "", area: "Main", seats: "4", active: true });
  const [bulk, setBulk] = useState({
    prefix: "Table",
    from: "1",
    to: "10",
    area: "Main",
    seats: "4",
  });
  const load = useCallback(async () => {
    const res = await listFloorTablesServerFn();
    if (!res.ok) setError(res.error);
    else setTables(res.tables);
  }, []);
  useFloorPoll(load, 20000);
  const counts = ["available", "occupied", "reserved", "cleaning"].map((status) => ({
    status,
    count: tables.filter((table) => table.state === "active" && table.floorStatus === status)
      .length,
  }));
  return (
    <section className="space-y-4">
      <div className="flex gap-3 text-xs font-semibold text-zinc-500">
        {counts.map((item) => (
          <span key={item.status}>
            {item.status} {item.count}
          </span>
        ))}
      </div>
      <Note text={error} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tables.map((table) => (
          <article
            key={table.id}
            className={`rounded-2xl border bg-white p-4 ${table.state === "active" ? "border-zinc-200" : "border-dashed border-zinc-300"}`}
          >
            <h3 className="font-semibold">{table.name}</h3>
            <p className="text-xs text-zinc-500">
              {table.area || "Main"} · {table.seats} seats · {table.floorStatus}
            </p>
            <p className="text-xs">
              {table.activeOrders} open · {money(table.openMinor)}
            </p>
            {floorAllows(role, "tables.status") ? (
              <select
                value={table.floorStatus}
                onChange={(event) =>
                  void setFloorTableStatusServerFn({
                    data: { id: table.id, status: event.target.value },
                  }).then(() => load())
                }
                className="mt-2 w-full rounded-full border px-2 py-1 text-xs"
              >
                {["available", "occupied", "reserved", "cleaning"].map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-semibold">
              {floorAllows(role, "orders.write") && table.state === "active" ? (
                <button type="button" onClick={() => setOrdering(table.id)}>
                  Order
                </button>
              ) : null}
              <button type="button" onClick={() => onNavigate("QR Codes")}>
                QR
              </button>
              {floorAllows(role, "tables.write") ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setForm({
                        id: table.id,
                        name: table.name,
                        area: table.area || "Main",
                        seats: String(table.seats),
                        active: table.state === "active",
                      })
                    }
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="text-rose-600"
                    onClick={() => {
                      if (
                        !window.confirm(
                          `Delete ${table.name}? This is refused if an order or reservation still uses it.`,
                        )
                      )
                        return;
                      void deleteFloorTableServerFn({ data: { id: table.id } }).then((res) => {
                        if (!res.ok) setError(res.error);
                        else void load();
                      });
                    }}
                  >
                    Delete
                  </button>
                </>
              ) : null}
            </div>
          </article>
        ))}
      </div>
      {floorAllows(role, "tables.write") ? (
        <div className="grid gap-3 lg:grid-cols-2">
          <form
            className="rounded-2xl border border-zinc-200 bg-white p-4"
            onSubmit={(event) => {
              event.preventDefault();
              void saveFloorTableServerFn({
                data: {
                  id: form.id || undefined,
                  name: form.name,
                  area: form.area,
                  seats: Number(form.seats),
                  active: form.active,
                },
              }).then((res) => {
                if (!res.ok) setError(res.error);
                else {
                  setForm({ id: "", name: "", area: "Main", seats: "4", active: true });
                  void load();
                }
              });
            }}
          >
            <h3 className="text-sm font-semibold">{form.id ? "Edit table" : "One table"}</h3>
            <input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="Name"
              className="mt-2 w-full rounded-full border px-3 py-1.5 text-xs"
            />
            <input
              value={form.area}
              onChange={(event) => setForm({ ...form, area: event.target.value })}
              placeholder="Area / section"
              className="mt-2 w-full rounded-full border px-3 py-1.5 text-xs"
            />
            <input
              value={form.seats}
              onChange={(event) => setForm({ ...form, seats: event.target.value })}
              className="mt-2 w-full rounded-full border px-3 py-1.5 text-xs"
            />
            <label className="mt-2 block text-xs">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(event) => setForm({ ...form, active: event.target.checked })}
              />{" "}
              Active (hidden tables cannot take orders)
            </label>
            <button className="mt-2 rounded-full bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white">
              {form.id ? "Save table" : "Add table"}
            </button>
          </form>
          <form
            className="rounded-2xl border border-zinc-200 bg-white p-4"
            onSubmit={(event) => {
              event.preventDefault();
              void bulkCreateFloorTablesServerFn({
                data: {
                  prefix: bulk.prefix,
                  from: Number(bulk.from),
                  to: Number(bulk.to),
                  area: bulk.area,
                  seats: Number(bulk.seats),
                },
              }).then((res) => {
                if (!res.ok) setError(res.error);
                else void load();
              });
            }}
          >
            <h3 className="text-sm font-semibold">Many at once</h3>
            <input
              value={bulk.prefix}
              onChange={(event) => setBulk({ ...bulk, prefix: event.target.value })}
              className="mt-2 w-full rounded-full border px-3 py-1.5 text-xs"
            />
            <div className="mt-2 flex gap-2">
              <input
                value={bulk.from}
                onChange={(event) => setBulk({ ...bulk, from: event.target.value })}
                className="w-full rounded-full border px-3 py-1.5 text-xs"
              />
              <input
                value={bulk.to}
                onChange={(event) => setBulk({ ...bulk, to: event.target.value })}
                className="w-full rounded-full border px-3 py-1.5 text-xs"
              />
            </div>
            <button className="mt-2 rounded-full bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white">
              Create
            </button>
          </form>
        </div>
      ) : null}
      {ordering ? (
        <StaffOrder
          tableId={ordering}
          onClose={() => {
            setOrdering(null);
            void load();
          }}
        />
      ) : null}
    </section>
  );
}

function MenuBoard({ role }: { role: string }) {
  const [categories, setCategories] = useState<
    { id: string; name: string; description: string; sort: number; showOnQr: boolean }[]
  >([]);
  const [dishes, setDishes] = useState<
    {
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
    }[]
  >([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    id: "",
    name: "",
    price: "",
    categoryId: "",
    description: "",
    diet: "veg",
    prepMinutes: "",
    photoUrl: "",
    sort: "1",
    available: true,
    chefsPick: false,
  });
  const [categoryDraft, setCategoryDraft] = useState({
    id: "",
    name: "",
    description: "",
    sort: "1",
    showOnQr: true,
  });
  const canWrite = floorAllows(role, "menu.write");
  const load = useCallback(async () => {
    const res = await listMenuOpsServerFn();
    if (!res.ok) setError(res.error);
    else {
      setCategories(res.categories);
      setDishes(res.dishes);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const shown = dishes.filter((dish) =>
    dish.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <section className="space-y-4">
      <Note text={error} />
      <input
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search dishes"
        className="rounded-full border px-4 py-1.5 text-xs"
      />
      {canWrite ? (
        <form
          className="grid gap-2 rounded-2xl border border-zinc-200 bg-white p-4 md:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void saveMenuCategoryOpsServerFn({
              data: {
                id: categoryDraft.id || undefined,
                name: categoryDraft.name,
                description: categoryDraft.description,
                sort: Number(categoryDraft.sort) || 1,
                showOnQr: categoryDraft.showOnQr,
              },
            }).then((res) => {
              if (!res.ok) setError(res.error);
              else {
                setCategoryDraft({ id: "", name: "", description: "", sort: "1", showOnQr: true });
                void load();
              }
            });
          }}
        >
          <input
            value={categoryDraft.name}
            onChange={(event) => setCategoryDraft({ ...categoryDraft, name: event.target.value })}
            placeholder="Category name"
            className="rounded-full border px-3 py-1.5 text-xs"
          />
          <input
            value={categoryDraft.description}
            onChange={(event) =>
              setCategoryDraft({ ...categoryDraft, description: event.target.value })
            }
            placeholder="Description"
            className="rounded-full border px-3 py-1.5 text-xs"
          />
          <input
            value={categoryDraft.sort}
            onChange={(event) => setCategoryDraft({ ...categoryDraft, sort: event.target.value })}
            placeholder="Sort"
            className="rounded-full border px-3 py-1.5 text-xs"
          />
          <label className="text-xs">
            <input
              type="checkbox"
              checked={categoryDraft.showOnQr}
              onChange={(event) =>
                setCategoryDraft({ ...categoryDraft, showOnQr: event.target.checked })
              }
            />{" "}
            Show on the QR menu
          </label>
          <button className="rounded-full bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white">
            {categoryDraft.id ? "Update category" : "Add category"}
          </button>
        </form>
      ) : null}
      <ul className="space-y-1 text-xs">
        {categories.map((category) => (
          <li
            key={category.id}
            className="flex items-center justify-between rounded-xl bg-white px-3 py-2"
          >
            <span>
              {category.name}
              {category.showOnQr ? "" : " · hidden"}
            </span>
            {canWrite ? (
              <span className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCategoryDraft({
                      id: category.id,
                      name: category.name,
                      description: category.description,
                      sort: String(category.sort),
                      showOnQr: category.showOnQr,
                    })
                  }
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="text-rose-600"
                  onClick={() => {
                    if (
                      window.confirm(
                        `Delete ${category.name}? Its dishes stay on the menu under More.`,
                      )
                    )
                      void deleteMenuCategoryOpsServerFn({ data: { id: category.id } }).then(() =>
                        load(),
                      );
                  }}
                >
                  Delete
                </button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {canWrite ? (
        <form
          className="grid gap-2 rounded-2xl border border-zinc-200 bg-white p-4 md:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void saveMenuDishOpsServerFn({
              data: {
                ...draft,
                id: draft.id || undefined,
                price: draft.price,
                categoryId: draft.categoryId || null,
                prepMinutes: draft.prepMinutes,
                sort: Number(draft.sort),
              },
            }).then((res) => {
              if (!res.ok) setError(res.error);
              else {
                setDraft({
                  id: "",
                  name: "",
                  price: "",
                  categoryId: "",
                  description: "",
                  diet: "veg",
                  prepMinutes: "",
                  photoUrl: "",
                  sort: "1",
                  available: true,
                  chefsPick: false,
                });
                void load();
              }
            });
          }}
        >
          <input
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            placeholder="Dish name"
            className="rounded-full border px-3 py-1.5 text-xs"
          />
          <input
            value={draft.price}
            onChange={(event) => setDraft({ ...draft, price: event.target.value })}
            placeholder="Price"
            className="rounded-full border px-3 py-1.5 text-xs"
          />
          <select
            value={draft.categoryId}
            onChange={(event) => setDraft({ ...draft, categoryId: event.target.value })}
            className="rounded-full border px-3 py-1.5 text-xs"
          >
            <option value="">Uncategorised</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          <select
            value={draft.diet}
            onChange={(event) => setDraft({ ...draft, diet: event.target.value })}
            className="rounded-full border px-3 py-1.5 text-xs"
          >
            <option value="veg">Veg</option>
            <option value="nonveg">Non-veg</option>
            <option value="egg">Egg</option>
            <option value="vegan">Vegan</option>
          </select>
          <input
            value={draft.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            placeholder="Description"
            className="rounded-full border px-3 py-1.5 text-xs md:col-span-2"
          />
          <input
            value={draft.prepMinutes}
            onChange={(event) => setDraft({ ...draft, prepMinutes: event.target.value })}
            placeholder="Prep minutes"
            className="rounded-full border px-3 py-1.5 text-xs"
          />
          <input
            value={draft.photoUrl}
            onChange={(event) => setDraft({ ...draft, photoUrl: event.target.value })}
            placeholder="https image link"
            className="rounded-full border px-3 py-1.5 text-xs"
          />
          <label className="text-xs">
            <input
              type="checkbox"
              checked={draft.chefsPick}
              onChange={(event) => setDraft({ ...draft, chefsPick: event.target.checked })}
            />{" "}
            Chef's pick
          </label>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              const reader = new FileReader();
              reader.onload = () =>
                setDraft((current) => ({ ...current, photoUrl: String(reader.result || "") }));
              reader.readAsDataURL(file);
            }}
          />
          <button className="rounded-full bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white">
            {draft.id ? "Update dish" : "Save dish"}
          </button>
        </form>
      ) : null}
      <div className="space-y-2">
        {shown.map((dish) => (
          <article
            key={dish.id}
            className="flex items-center justify-between rounded-2xl border border-zinc-200 bg-white px-4 py-3 text-sm"
          >
            <div>
              <p className="font-semibold">{dish.name}</p>
              <p className="text-xs text-zinc-500">
                {money(dish.priceMinor)} · {dish.available ? "In stock" : "Sold out"}
              </p>
            </div>
            {canWrite ? (
              <div className="flex gap-2 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      id: dish.id,
                      name: dish.name,
                      price: minorToMajor(dish.priceMinor),
                      categoryId: dish.categoryId ?? "",
                      description: dish.description,
                      diet: dish.diet,
                      prepMinutes: dish.prepMinutes == null ? "" : String(dish.prepMinutes),
                      photoUrl: dish.photoUrl ?? "",
                      sort: String(dish.sort),
                      available: dish.available,
                      chefsPick: dish.chefsPick,
                    })
                  }
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void setDishAvailabilityServerFn({
                      data: { id: dish.id, available: !dish.available },
                    }).then(() => load())
                  }
                >
                  {dish.available ? "Sold out" : "In stock"}
                </button>
                <button
                  type="button"
                  className="text-rose-600"
                  onClick={() => {
                    if (window.confirm(`Delete ${dish.name}? Past orders keep the name and price.`))
                      void deleteMenuDishOpsServerFn({ data: { id: dish.id } }).then(() => load());
                  }}
                >
                  Delete
                </button>
              </div>
            ) : null}
          </article>
        ))}
      </div>
    </section>
  );
}

function PaymentsBoard({ role }: { role: string }) {
  const [orders, setOrders] = useState<OrderCard[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [range, setRange] = useState("today");
  const [payments, setPayments] = useState<Awaited<
    ReturnType<typeof listFloorPaymentsServerFn>
  > | null>(null);
  const loadBills = useCallback(async () => {
    const res = await listFloorOrdersServerFn({ data: { view: "open", search: "" } });
    if (!res.ok) setError(res.error);
    else setOrders(res.orders as OrderCard[]);
  }, []);
  useFloorPoll(loadBills, 20000);
  useEffect(() => {
    void listFloorPaymentsServerFn({ data: { range } }).then((res) => {
      if (!res.ok) setError(res.error);
      else setPayments(res);
    });
  }, [range]);
  const open = orders.filter(
    (order) =>
      order.status !== "cancelled" &&
      (order.paymentStatus === "unpaid" || order.paymentStatus === "partial"),
  );
  return (
    <section className="space-y-4">
      <Note text={error} />
      <h2 className="text-sm font-semibold">Open bills</h2>
      {open.length === 0 ? <p className="text-xs text-zinc-400">No balance is due.</p> : null}
      {open.map((order) => (
        <button
          key={order.id}
          type="button"
          onClick={() => setOpenId(order.id)}
          className="flex w-full justify-between rounded-2xl border bg-white px-4 py-3 text-left text-sm"
        >
          <span>
            #{order.orderNo} · {order.tableName}
          </span>
          <span>{money(order.balanceMinor)} due</span>
        </button>
      ))}
      <div className="flex gap-2">
        {[
          ["today", "Today"],
          ["7", "7 days"],
          ["30", "30 days"],
          ["90", "90 days"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setRange(id)}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${range === id ? "bg-zinc-950 text-white" : "bg-white"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {payments && payments.ok ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {payments.totals.length === 0 ? (
              <p className="text-xs text-zinc-400">No collections in this range.</p>
            ) : null}
            {payments.totals.map((row) => (
              <div key={row.method} className="rounded-2xl border bg-white p-3">
                <p className="text-[10px] font-bold uppercase text-zinc-400">{row.method}</p>
                <p className="text-sm font-semibold">{formatMoney(row.total, payments.currency)}</p>
              </div>
            ))}
          </div>
          <h2 className="text-sm font-semibold">Recent payments</h2>
          <ul className="space-y-2">
            {payments.payments.map((payment) => (
              <li
                key={payment.id}
                className={`rounded-2xl border bg-white px-4 py-3 text-xs ${payment.refunded ? "line-through text-zinc-400" : ""}`}
              >
                <button
                  type="button"
                  className="font-semibold"
                  onClick={() => setOpenId(payment.orderId)}
                >
                  #{payment.orderNo} · {payment.tableName}
                </button>
                <p>
                  {payment.method} · {formatMoney(payment.amountMinor, payments.currency)}
                  {payment.reference ? ` · ${payment.reference}` : ""}
                  {payment.refunded ? " · refunded" : ""}
                </p>
                <p className="text-zinc-400">
                  {payment.createdAt ? new Date(payment.createdAt).toLocaleString() : ""}
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {openId ? (
        <OrderDrawer
          id={openId}
          role={role}
          onClose={() => {
            setOpenId(null);
            void loadBills();
          }}
        />
      ) : null}
    </section>
  );
}

async function downloadQrSvg(url: string, name: string) {
  const QR = await import("qrcode");
  const svg = await QR.default.toString(url, { type: "svg", margin: 1 });
  const blob = new Blob([svg], { type: "image/svg+xml" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${name}.svg`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function QrSheet({ role }: { role: string }) {
  const [codes, setCodes] = useState<
    { id: string; name: string; area: string; url: string; image?: string }[]
  >([]);
  const [title, setTitle] = useState("Restaurant");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void listQrCodesServerFn().then(async (res) => {
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setTitle(res.restaurantName);
      const QR = await import("qrcode");
      const withImages = await Promise.all(
        res.codes.map(async (code) => ({
          ...code,
          image: await QR.default.toDataURL(code.url, { width: 220, margin: 1 }),
        })),
      );
      setCodes(withImages);
    });
  }, []);
  return (
    <section className="space-y-3">
      <Note text={error} />
      <button
        type="button"
        className="rounded-full bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white"
        onClick={() => {
          const popup = window.open("", "_blank", "noopener,noreferrer");
          if (!popup) return;
          popup.document.write(
            `<html><head><title>QR</title><style>body{font-family:sans-serif} .grid{display:grid;grid-template-columns:1fr 1fr;gap:16px} .card{border:1px solid #ddd;padding:12px;text-align:center;break-inside:avoid}</style></head><body><div class="grid">${codes.map((code) => `<div class="card"><strong>${title}</strong><div>${code.name}</div><img src="${code.image || ""}" width="180"/><p>Scan to see the menu, order & call staff</p></div>`).join("")}</div></body></html>`,
          );
          popup.document.close();
          popup.focus();
          popup.print();
        }}
      >
        Print a sheet
      </button>
      <div className="grid gap-3 sm:grid-cols-2">
        {codes.map((code) => (
          <article key={code.id} className="rounded-2xl border bg-white p-4 text-center">
            <p className="text-xs text-zinc-400">{title}</p>
            <h3 className="font-semibold">{code.name}</h3>
            {code.image ? <img src={code.image} alt="" className="mx-auto mt-2 h-40 w-40" /> : null}
            <div className="mt-2 flex flex-wrap justify-center gap-2 text-[11px] font-semibold">
              <button type="button" onClick={() => void navigator.clipboard.writeText(code.url)}>
                Copy link
              </button>
              <a href={code.url} target="_blank" rel="noreferrer">
                Open
              </a>
              <a href={code.image} download={`${code.name}.png`}>
                PNG
              </a>
              <button type="button" onClick={() => void downloadQrSvg(code.url, code.name)}>
                SVG
              </button>
              {floorAllows(role, "qr.rotate") ? (
                <button
                  type="button"
                  onClick={() =>
                    void rotateQrTokenServerFn({ data: { id: code.id } }).then(() =>
                      window.location.reload(),
                    )
                  }
                >
                  New QR code
                </button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function downloadSalesCsv(data: {
  current: {
    revenue: number;
    orders: number;
    average: number;
    collected: number;
    items: number;
    cancelled: number;
  };
  dishes: { name: string; qty: number; revenue: number }[];
  methods: { method: string; total: number }[];
}) {
  const lines = [
    ["metric", "value"],
    ["revenue_paise", String(data.current.revenue)],
    ["orders", String(data.current.orders)],
    ["average_paise", String(data.current.average)],
    ["collected_paise", String(data.current.collected)],
    ["items", String(data.current.items)],
    ["cancelled", String(data.current.cancelled)],
    ...data.dishes.map((dish) => [`dish:${dish.name}`, `${dish.qty} qty / ${dish.revenue} paise`]),
    ...data.methods.map((row) => [`method:${row.method}`, String(row.total)]),
  ];
  const csv = lines
    .map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "restaurant-sales.csv";
  link.click();
  URL.revokeObjectURL(link.href);
}

function ChartCard({
  title,
  data,
  moneyTip,
}: {
  title: string;
  data: { name: string; value: number }[];
  moneyTip?: boolean;
}) {
  return (
    <div className="h-56 rounded-2xl border bg-white p-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {data.length === 0 ? (
        <p className="mt-6 text-xs text-zinc-400">Nothing in this range.</p>
      ) : (
        <ResponsiveContainer width="100%" height="85%">
          <BarChart data={data}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="name" tick={{ fontSize: 10 }} interval={0} />
            <YAxis tick={{ fontSize: 10 }} />
            <Tooltip
              formatter={(value) => (moneyTip ? money(Number(value ?? 0)) : String(value ?? 0))}
            />
            <Bar dataKey="value" fill="#18181b" />
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}

function SalesBoard() {
  const [range, setRange] = useState("7");
  const [data, setData] = useState<Awaited<ReturnType<typeof getSalesServerFn>> | null>(null);
  useEffect(() => {
    void getSalesServerFn({ data: { range } }).then(setData);
  }, [range]);
  if (!data) return <p className="text-xs text-zinc-400">Loading sales…</p>;
  if (!data.ok) return <Note text={data.error} />;
  const delta = data.previous.revenue
    ? Math.round(((data.current.revenue - data.previous.revenue) / data.previous.revenue) * 100)
    : 0;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {[
          ["today", "Daily"],
          ["7", "Weekly"],
          ["30", "Monthly"],
          ["90", "90 days"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setRange(id)}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${range === id ? "bg-zinc-950 text-white" : "bg-white"}`}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className="rounded-full border px-3 py-1 text-xs font-semibold"
          onClick={() => downloadSalesCsv(data)}
        >
          Download CSV
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Revenue" value={money(data.current.revenue)} hint={`${delta}% vs previous`} />
        <Stat
          label="Orders"
          value={String(data.current.orders)}
          hint={`Avg ${money(data.current.average)}`}
        />
        <Stat
          label="Collected"
          value={money(data.current.collected)}
          hint={`${data.current.items} items`}
        />
        <Stat
          label="Cancelled"
          value={String(data.current.cancelled)}
          hint={`${data.current.cancelRate}%`}
        />
      </div>
      {data.current.orders === 0 && data.current.cancelled === 0 ? (
        <p className="text-xs text-zinc-400">No orders in this range.</p>
      ) : null}
      {range !== "today" && data.days.length > 0 ? (
        <div className="h-56 rounded-2xl border bg-white p-3">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.days.map((day) => ({
                label: day.date.slice(5),
                rupees: day.revenue / 100,
              }))}
            >
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(value) => `₹${Number(value ?? 0).toFixed(2)}`} />
              <Bar dataKey="rupees" fill="#18181b" name="Revenue" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : null}
      <div className="grid gap-3 lg:grid-cols-2">
        <ChartCard
          title="Best sellers"
          data={data.dishes.map((dish) => ({ name: dish.name, value: dish.qty }))}
        />
        <ChartCard
          title="Payment methods"
          data={data.methods.map((row) => ({ name: row.method, value: row.total }))}
          moneyTip
        />
        <ChartCard
          title="Busy hours"
          data={data.hours
            .map((count, hour) => ({ name: `${hour}`, value: count }))
            .filter((row) => row.value > 0)}
        />
        <ChartCard
          title="Where orders came from"
          data={[
            { name: "Table QR", value: data.sources.qr },
            { name: "Staff", value: data.sources.staff },
          ]}
        />
      </div>
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-2xl border bg-white p-4">
      <p className="text-[10px] font-bold uppercase text-zinc-400">{label}</p>
      <p className="text-lg font-semibold">{value}</p>
      <p className="text-[11px] text-zinc-500">{hint}</p>
    </div>
  );
}
function List({ title, rows }: { title: string; rows: string[] }) {
  return (
    <div className="rounded-2xl border bg-white p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul className="mt-2 space-y-1 text-xs text-zinc-600">
        {rows.map((row) => (
          <li key={row}>{row}</li>
        ))}
      </ul>
    </div>
  );
}

function FeedbackBoard() {
  const [range, setRange] = useState("30");
  const [filter, setFilter] = useState("all");
  const [data, setData] = useState<Awaited<ReturnType<typeof listFeedbackServerFn>> | null>(null);
  useEffect(() => {
    void listFeedbackServerFn({ data: { range } }).then(setData);
  }, [range]);
  if (!data) return null;
  if (!data.ok) return <Note text={data.error} />;
  const rows = data.rows.filter((row) =>
    filter === "happy" ? row.overall >= 4 : filter === "unhappy" ? row.overall <= 2 : true,
  );
  return (
    <section className="space-y-3">
      <div className="flex gap-2">
        {["30", "90", "365"].map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setRange(item)}
            className="rounded-full border px-3 py-1 text-xs"
          >
            {item === "365" ? "1 year" : `${item} days`}
          </button>
        ))}
        {["all", "happy", "unhappy"].map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setFilter(item)}
            className="rounded-full border px-3 py-1 text-xs"
          >
            {item}
          </button>
        ))}
      </div>
      <p className="text-sm">
        Average {data.average ?? "—"} · Food {data.food ?? "—"} · Service {data.service ?? "—"} ·
        Happy {data.happy} · Unhappy {data.unhappy}
      </p>
      {googleReviewProblem(data.googleReviewUrl) ? (
        <Note text={googleReviewProblem(data.googleReviewUrl)} />
      ) : null}
      <p className="text-xs text-zinc-500">
        {data.breakdown.map((row) => `${row.star}★ ${row.count}`).join(" · ")}
      </p>
      {rows.map((row, index) => (
        <article key={index} className="rounded-2xl border bg-white p-3 text-xs">
          <p className="font-semibold">
            #{row.orderNo} · {row.tableName} · {row.overall}★
          </p>
          <p>
            {row.guestName} {row.guestPhone}
          </p>
          <p>{row.comment}</p>
        </article>
      ))}
      <a href="/reviews" className="text-xs font-semibold text-zinc-700">
        Google review campaigns
      </a>
    </section>
  );
}

function TeamBoard() {
  const [team, setTeam] = useState<
    { id: string; name: string; email: string; role: string; active: boolean }[]
  >([]);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", email: "", role: "resto_waiter", password: "" });
  const load = useCallback(async () => {
    const res = await listFloorTeamServerFn();
    if (!res.ok) setError(res.error);
    else setTeam(res.team);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <section className="space-y-3">
      <Note text={error} />
      <form
        className="grid gap-2 rounded-2xl border bg-white p-4 md:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void saveFloorUserServerFn({ data: form }).then((res) => {
            if (!res.ok) setError(res.error);
            else {
              setForm({ name: "", email: "", role: "resto_waiter", password: "" });
              void load();
            }
          });
        }}
      >
        <input
          value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })}
          placeholder="Name"
          className="rounded-full border px-3 py-1.5 text-xs"
        />
        <input
          value={form.email}
          onChange={(event) => setForm({ ...form, email: event.target.value })}
          placeholder="Email"
          className="rounded-full border px-3 py-1.5 text-xs"
        />
        <select
          value={form.role}
          onChange={(event) => setForm({ ...form, role: event.target.value })}
          className="rounded-full border px-3 py-1.5 text-xs"
        >
          <option value="resto_manager">Manager</option>
          <option value="resto_waiter">Waiter</option>
          <option value="resto_floor">Floor staff</option>
        </select>
        <input
          value={form.password}
          onChange={(event) => setForm({ ...form, password: event.target.value })}
          placeholder="Password"
          type="password"
          className="rounded-full border px-3 py-1.5 text-xs"
        />
        <button className="rounded-full bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white">
          Create login
        </button>
      </form>
      {team.map((person) => (
        <article
          key={person.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-white px-4 py-3 text-sm"
        >
          <div>
            <p className="font-semibold">{person.name}</p>
            <p className="text-xs text-zinc-500">
              {person.email} · {person.role} · {person.active ? "Active" : "Suspended"}
            </p>
          </div>
          <div className="flex gap-2 text-xs font-semibold">
            <button
              type="button"
              onClick={() =>
                void setFloorUserActiveServerFn({
                  data: { id: person.id, active: !person.active },
                }).then(() => load())
              }
            >
              {person.active ? "Suspend" : "Restore"}
            </button>
            <button
              type="button"
              className="text-rose-600"
              onClick={() =>
                void deleteFloorUserServerFn({ data: { id: person.id } }).then(() => load())
              }
            >
              Remove
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}

const EVENT_LABELS: { id: NotifyEvent; label: string }[] = [
  { id: "order_received", label: "Order received" },
  { id: "order_accepted", label: "Order accepted" },
  { id: "order_ready", label: "Order ready" },
  { id: "order_thanks", label: "Thank you & feedback" },
  { id: "order_cancelled", label: "Order cancelled" },
  { id: "staff_new_order", label: "New order alert" },
  { id: "staff_request", label: "Table request alert" },
];

function AlertsBoard() {
  const [templates, setTemplates] = useState<Record<string, { enabled: boolean; body: string }>>(
    {},
  );
  const [logs, setLogs] = useState<
    { event: string; recipient: string; status: string; error: string }[]
  >([]);
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const [tpl, log] = await Promise.all([getNotifyTemplatesServerFn(), listNotifyLogServerFn()]);
    if (!tpl.ok) setError(tpl.error);
    else setTemplates(tpl.templates);
    if (log.ok) setLogs(log.rows);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <section className="space-y-4">
      <Note text={error} />
      <p className="text-xs text-zinc-500">
        Placeholders:{" "}
        {
          "{{name}} {{restaurant}} {{order}} {{table}} {{total}} {{items}} {{link}} {{request}} {{reason}}"
        }
      </p>
      {EVENT_LABELS.map((event) => {
        const row = templates[event.id];
        if (!row) return null;
        return (
          <form
            key={event.id}
            className="rounded-2xl border bg-white p-4"
            onSubmit={(submit) => {
              submit.preventDefault();
              void saveNotifyTemplateServerFn({
                data: { event: event.id, enabled: row.enabled, body: row.body },
              }).then((res) => {
                if (!res.ok) setError(res.error);
              });
            }}
          >
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input
                type="checkbox"
                checked={row.enabled}
                onChange={(change) =>
                  setTemplates((current) => ({
                    ...current,
                    [event.id]: { ...row, enabled: change.target.checked },
                  }))
                }
              />
              {event.label}
            </label>
            <textarea
              value={row.body}
              maxLength={1000}
              onChange={(change) =>
                setTemplates((current) => ({
                  ...current,
                  [event.id]: { ...row, body: change.target.value },
                }))
              }
              className="mt-2 w-full rounded-2xl border px-3 py-2 text-xs"
              rows={3}
            />
            <button className="mt-2 rounded-full bg-zinc-950 px-3 py-1 text-xs font-semibold text-white">
              Save
            </button>
          </form>
        );
      })}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const selected = (event.currentTarget.elements.namedItem("event") as HTMLSelectElement)
            .value;
          void testNotifyTemplateServerFn({ data: { event: selected, phone } }).then((res) => {
            if (!res.ok) setError(res.error);
            else void load();
          });
        }}
      >
        <select name="event" className="rounded-full border px-3 py-1.5 text-xs">
          {EVENT_LABELS.map((event) => (
            <option key={event.id} value={event.id}>
              {event.label}
            </option>
          ))}
        </select>
        <input
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          placeholder="Test mobile"
          className="rounded-full border px-3 py-1.5 text-xs"
        />
        <button className="rounded-full border px-3 text-xs font-semibold">Send test</button>
      </form>
      <p className="text-[11px] text-zinc-400">
        Sent means WhatsApp accepted the text. It is not a delivery receipt.
      </p>
      <ul className="space-y-1 text-xs">
        {logs.map((row, index) => (
          <li key={index}>
            {row.event} · {row.recipient} · {row.status} {row.error}
          </li>
        ))}
      </ul>
    </section>
  );
}

function QrSettings() {
  const [form, setForm] = useState<Record<string, unknown> | null>(null);
  const [sample, setSample] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void getOpsSettingsServerFn().then((res) => {
      if (!res.ok) setError(res.error);
      else {
        setForm({
          ...res.settings,
          taxPercent: res.settings.taxHundredths / 100,
          servicePercent: res.settings.serviceHundredths / 100,
          staffPhones: res.settings.staffPhones.join(", "),
        });
        setSample(
          `A ₹1000 order becomes ${formatMoney(res.sample.totalMinor, res.settings.currency)} after service charge and tax.`,
        );
      }
    });
  }, []);
  if (!form) return <Note text={error} />;
  const set = (key: string, value: unknown) =>
    setForm((current) => ({ ...(current ?? {}), [key]: value }));
  return (
    <form
      className="max-w-xl space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void saveOpsSettingsServerFn({
          data: {
            ...form,
            taxHundredths: Math.round(Number(form.taxPercent) * 100),
            serviceHundredths: Math.round(Number(form.servicePercent) * 100),
            methods: form.methods,
          },
        }).then((res) => {
          if (!res.ok) setError(res.error);
          else setError("Saved");
        });
      }}
    >
      <Note text={error} />
      <Toggle
        label="Ordering enabled"
        on={form.orderingEnabled !== false}
        set={(value) => set("orderingEnabled", value)}
      />
      <Toggle
        label="Auto-accept new orders"
        on={form.autoAccept === true}
        set={(value) => set("autoAccept", value)}
      />
      <Toggle
        label="Ask for the guest's mobile number"
        on={form.requirePhone === true}
        set={(value) => set("requirePhone", value)}
      />
      <textarea
        value={String(form.welcomeMessage ?? "")}
        maxLength={500}
        onChange={(event) => set("welcomeMessage", event.target.value)}
        placeholder="Welcome message"
        className="w-full rounded-2xl border px-3 py-2 text-xs"
      />
      <label className="block text-xs">
        Currency{" "}
        <input
          value={String(form.currency ?? "INR")}
          onChange={(event) => set("currency", event.target.value)}
          className="mt-1 w-full rounded-full border px-3 py-1.5"
        />
      </label>
      <label className="block text-xs">
        Tax %{" "}
        <input
          value={String(form.taxPercent ?? 0)}
          onChange={(event) => set("taxPercent", event.target.value)}
          className="mt-1 w-full rounded-full border px-3 py-1.5"
        />
      </label>
      <label className="block text-xs">
        Service charge %{" "}
        <input
          value={String(form.servicePercent ?? 0)}
          onChange={(event) => set("servicePercent", event.target.value)}
          className="mt-1 w-full rounded-full border px-3 py-1.5"
        />
      </label>
      <p className="text-xs text-zinc-500">
        A ₹1000 order becomes{" "}
        {formatMoney(
          computeBill({
            subtotalMinor: 100000,
            serviceHundredths: Math.round(Number(form.servicePercent) * 100) || 0,
            taxHundredths: Math.round(Number(form.taxPercent) * 100) || 0,
            discountMinor: 0,
          }).totalMinor,
          String(form.currency || "INR"),
        )}{" "}
        after service charge and tax.
      </p>
      <fieldset className="text-xs">
        <legend className="font-semibold">Payment methods</legend>
        {["cash", "upi", "card", "online", "other"].map((method) => (
          <label key={method} className="mr-3">
            <input
              type="checkbox"
              checked={Array.isArray(form.methods) && form.methods.includes(method)}
              onChange={(event) => {
                const current = Array.isArray(form.methods)
                  ? form.methods.filter((item) => item !== method)
                  : [];
                set("methods", event.target.checked ? [...current, method] : current);
              }}
            />{" "}
            {method}
          </label>
        ))}
      </fieldset>
      <input
        value={String(form.upiId ?? "")}
        onChange={(event) => set("upiId", event.target.value)}
        placeholder="UPI ID"
        className="w-full rounded-full border px-3 py-1.5 text-xs"
      />
      <input
        value={String(form.upiName ?? "")}
        onChange={(event) => set("upiName", event.target.value)}
        placeholder="UPI payee name"
        className="w-full rounded-full border px-3 py-1.5 text-xs"
      />
      <Toggle
        label="Guest Wi-Fi"
        on={form.wifiEnabled === true}
        set={(value) => set("wifiEnabled", value)}
      />
      <input
        value={String(form.wifiSsid ?? "")}
        onChange={(event) => set("wifiSsid", event.target.value)}
        placeholder="Network name"
        className="w-full rounded-full border px-3 py-1.5 text-xs"
      />
      <select
        value={String(form.wifiSecurity ?? "wpa")}
        onChange={(event) => set("wifiSecurity", event.target.value)}
        className="rounded-full border px-3 py-1.5 text-xs"
      >
        <option value="wpa">WPA</option>
        <option value="open">Open</option>
      </select>
      <input
        value={String(form.wifiPassword ?? "")}
        onChange={(event) => set("wifiPassword", event.target.value)}
        placeholder="Wi-Fi password"
        className="w-full rounded-full border px-3 py-1.5 text-xs"
      />
      <Toggle
        label="Feedback"
        on={form.feedbackEnabled !== false}
        set={(value) => set("feedbackEnabled", value)}
      />
      <input
        value={String(form.googleReviewUrl ?? "")}
        onChange={(event) => set("googleReviewUrl", event.target.value)}
        placeholder="Google review URL"
        className="w-full rounded-full border px-3 py-1.5 text-xs"
      />
      {googleReviewProblem(form.googleReviewUrl) ? (
        <Note text={googleReviewProblem(form.googleReviewUrl)} />
      ) : null}
      <Toggle
        label="Guest WhatsApp updates"
        on={form.guestNotify !== false}
        set={(value) => set("guestNotify", value)}
      />
      <Toggle
        label="Staff WhatsApp alerts"
        on={form.staffNotify === true}
        set={(value) => set("staffNotify", value)}
      />
      <input
        value={String(form.staffPhones ?? "")}
        onChange={(event) => set("staffPhones", event.target.value)}
        placeholder="Staff mobiles, comma separated"
        className="w-full rounded-full border px-3 py-1.5 text-xs"
      />
      <button className="rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white">
        Save settings
      </button>
    </form>
  );
}

function Toggle({ label, on, set }: { label: string; on: boolean; set: (value: boolean) => void }) {
  return (
    <label className="flex items-center justify-between text-sm">
      <span>{label}</span>
      <input type="checkbox" checked={on} onChange={(event) => set(event.target.checked)} />
    </label>
  );
}

function MyAccount() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void getMyFloorAccountServerFn().then((res) => {
      if (!res.ok) setError(res.error);
      else {
        setName(res.account.name);
        setEmail(res.account.email);
        setRole(res.account.role);
      }
    });
  }, []);
  return (
    <form
      className="max-w-md space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void updateMyFloorAccountServerFn({ data: { name, currentPassword, newPassword } }).then(
          (res) => {
            if (!res.ok) setError(res.error);
            else {
              setError("Saved");
              setCurrentPassword("");
              setNewPassword("");
            }
          },
        );
      }}
    >
      <h2 className="text-sm font-semibold">My account</h2>
      <Note text={error} />
      <p className="text-xs text-zinc-500">
        {email} · {role}
      </p>
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        className="w-full rounded-full border px-3 py-1.5 text-xs"
      />
      <input
        value={currentPassword}
        onChange={(event) => setCurrentPassword(event.target.value)}
        type="password"
        placeholder="Current password"
        className="w-full rounded-full border px-3 py-1.5 text-xs"
      />
      <input
        value={newPassword}
        onChange={(event) => setNewPassword(event.target.value)}
        type="password"
        placeholder="New password (letter and number, 8+)"
        className="w-full rounded-full border px-3 py-1.5 text-xs"
      />
      <p className="text-[11px] text-zinc-400">
        Leave the password fields empty to change only your name. An administrator can also set a
        new password from Floor Team.
      </p>
      <button className="rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white">
        Save
      </button>
    </form>
  );
}

export function FloorNoticeTray({ onOpen }: { onOpen: (tab: string, ref: string) => void }) {
  const [rows, setRows] = useState<
    {
      id: string;
      title: string;
      tab: string;
      ref: string;
      read: boolean;
      createdAt: string | null;
    }[]
  >([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    const res = await listFloorNoticesServerFn();
    if (!res.ok) setError(res.error);
    else {
      setError(null);
      setRows(res.notices);
    }
  }, []);
  useFloorPoll(load, 20000);
  const unread = rows.filter((row) => !row.read).length;
  return (
    <div className="rounded-2xl border border-zinc-200 bg-white">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between px-4 py-3 text-left"
      >
        <span className="text-xs font-semibold">Notices{unread ? ` (${unread} unread)` : ""}</span>
        <span className="text-[11px] text-zinc-400">{open ? "Hide" : "Show"}</span>
      </button>
      {open ? (
        <div className="space-y-2 border-t border-zinc-100 px-4 py-3">
          <Note text={error} />
          {rows.length === 0 ? <p className="text-xs text-zinc-400">No notices yet.</p> : null}
          {unread > 0 ? (
            <button
              type="button"
              className="text-[11px] font-semibold"
              onClick={() => void markAllFloorNoticesReadServerFn().then(() => load())}
            >
              Mark all as read
            </button>
          ) : null}
          {rows.map((row) => (
            <button
              key={row.id}
              type="button"
              className={`block w-full rounded-xl px-3 py-2 text-left text-xs ${row.read ? "text-zinc-400" : "bg-zinc-50 font-semibold text-zinc-800"}`}
              onClick={() => {
                void markFloorNoticeReadServerFn({ data: { id: row.id } }).then(() => load());
                onOpen(row.tab, row.ref);
              }}
            >
              <span>{row.title}</span>
              <span className="mt-1 block text-[10px] font-normal text-zinc-400">
                {row.createdAt ? new Date(row.createdAt).toLocaleString() : ""}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
