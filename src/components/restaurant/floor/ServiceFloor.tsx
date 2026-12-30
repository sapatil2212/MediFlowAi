import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Bell } from "lucide-react";

import {
  addOrderItemsServerFn,
  bulkCreateFloorTablesServerFn,
  createStaffOrderServerFn,
  deleteFloorTableServerFn,
  getBillProfileServerFn,
  getFloorOrderServerFn,
  getFloorOverviewServerFn,
  getMyFloorAccountServerFn,
  getNotifyTemplatesServerFn,
  getSalesServerFn,
  listFeedbackServerFn,
  listFloorNoticesServerFn,
  listFloorOrdersServerFn,
  listFloorPaymentsServerFn,
  listFloorTablesServerFn,
  listMenuForOrderServerFn,
  listNotifyLogServerFn,
  listStaffRequestsServerFn,
  markAllFloorNoticesReadServerFn,
  markFloorNoticeReadServerFn,
  recordOrderPaymentServerFn,
  refundOrderPaymentServerFn,
  resolveAllStaffRequestsServerFn,
  saveFloorTableServerFn,
  saveNotifyTemplateServerFn,
  setFloorTableStatusServerFn,
  setOrderDiscountServerFn,
  setOrderStatusServerFn,
  setStaffRequestStatusServerFn,
  testNotifyTemplateServerFn,
  updateMyFloorAccountServerFn,
} from "../../../lib/restaurant-ops.server";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  ageTone,
  billHtml,
  extrasOnBill,
  floorAllows,
  formatAge,
  formatMoney,
  googleReviewProblem,
  hearsStaffRequest,
  majorToMinor,
  minorToMajor,
  nextOrderStatus,
  noticeRecordMissing,
  orderColumn,
  requestLabel,
  type NotifyEvent,
  type OrderStatus,
} from "../../../lib/restaurant-ops";
import { BillingSetup } from "./BillingSetup";
import { FloorTeam } from "./FloorTeam";
import { FloatingMenu } from "../../ui/floating-menu";
import { downloadBillPdf } from "./bill-pdf";
import { armSound, chime, setSound, soundOn, useFloorPoll, useNow } from "./floor-hooks";
import { KitchenBoard } from "./KitchenBoard";
import { MenuBoard } from "./MenuBoard";
import { QrSheet } from "./QrCodes";
import { QrSettings } from "./QrSettings";
import { WaitingArea } from "./WaitingArea";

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
  lines: { quantity: number; name: string; diet: string; note: string; lineTotalMinor?: number }[];
  taxLines?: { name: string; minor: number }[];
  paymentClaimRef?: string;
  paymentClaimedAt?: string | null;
};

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

export function FloorCallBanner({ userId }: { userId: string }) {
  const [rows, setRows] = useState<
    { id: string; tableName: string; type: string; status: string; assigneeId?: string }[]
  >([]);
  const [armed, setArmed] = useState(false);
  const [taking, setTaking] = useState(false);
  const load = useCallback(async () => {
    const res = await listStaffRequestsServerFn({ data: { view: "open" } });
    if (res.ok) setRows(res.requests);
  }, []);
  useFloorPoll(load, 3000);
  const waiterCalls = rows.filter(
    (row) =>
      row.status === "open" && hearsStaffRequest(row.type, row.assigneeId, userId) && row.type === "waiter",
  );
  const others = rows.filter(
    (row) => row.status === "open" && row.type !== "waiter" && hearsStaffRequest(row.type, row.assigneeId, userId),
  );
  useEffect(() => {
    if (!armed || waiterCalls.length === 0) return;
    chime();
    const timer = window.setInterval(chime, 1500);
    return () => window.clearInterval(timer);
  }, [armed, waiterCalls.length]);

  async function acceptCalls() {
    armSound();
    setSound(true);
    setArmed(true);
    setTaking(true);
    await Promise.all(
      waiterCalls.map((row) =>
        setStaffRequestStatusServerFn({ data: { id: row.id, status: "acknowledged" } }),
      ),
    );
    setTaking(false);
    await load();
  }

  return (
    <>
      {waiterCalls.length > 0 ? (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-zinc-950/50 p-4">
          <div
            role="alertdialog"
            aria-labelledby="waiter-call-title"
            className="w-full max-w-sm rounded-3xl border-4 border-rose-500 bg-white p-6 text-center shadow-2xl"
          >
            <div className="mx-auto flex h-16 w-16 animate-pulse items-center justify-center rounded-full bg-rose-100 text-rose-600">
              <Bell className="h-7 w-7" />
            </div>
            <h2 id="waiter-call-title" className="mt-4 text-lg font-bold text-zinc-900">
              Guest is calling
            </h2>
            <p className="mt-1 text-sm font-semibold text-rose-700">
              {waiterCalls.map((row) => row.tableName).join(", ")}
            </p>
            <p className="mt-2 text-xs text-zinc-500">
              This alert stays on until you accept the table. It is only on your login.
            </p>
            {armed ? (
              <p className="mt-3 text-[11px] font-bold uppercase tracking-wider text-rose-600">
                Alert sounding
              </p>
            ) : (
              <button
                type="button"
                className="mt-4 cursor-pointer rounded-full bg-rose-600 px-4 py-2 text-xs font-bold text-white"
                onClick={() => {
                  armSound();
                  setSound(true);
                  setArmed(true);
                  chime();
                }}
              >
                Turn on the alert sound
              </button>
            )}
            <button
              type="button"
              disabled={taking}
              onClick={() => void acceptCalls()}
              className="mt-3 w-full cursor-pointer rounded-full bg-zinc-950 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
            >
              {taking ? "Sending…" : "I'm on the way"}
            </button>
          </div>
        </div>
      ) : null}
      {others.length > 0 ? (
        <div className="sticky top-0 z-30 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3">
          <p className="text-xs font-bold text-amber-950">
            {others.map((row) => `${row.tableName}: ${requestLabel(row.type)}`).join(" · ")}
          </p>
        </div>
      ) : null}
    </>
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
  userId,
  focusRef,
  onFocusClear,
}: {
  tab: string;
  role: string;
  userId: string;
  onNavigate?: (tab: string) => void;
  focusRef?: string | null;
  onFocusClear?: () => void;
}) {
  if (tab === "Live Orders")
    return <OrdersBoard role={role} focusId={focusRef ?? null} onFocusClear={onFocusClear} />;
  if (tab === "Kitchen") return <KitchenBoard role={role} />;
  if (tab === "Requests")
    return <RequestsDesk role={role} userId={userId} focusId={focusRef ?? null} />;
  if (tab === "Waiting Area") return <WaitingArea />;
  if (tab === "Menu") return <MenuBoard role={role} />;
  if (tab === "Payments") return <PaymentsBoard role={role} />;
  if (tab === "Billing Setup") return <BillingSetup />;
  if (tab === "QR Codes") return <QrSheet role={role} />;
  if (tab === "Sales") return <SalesBoard />;
  if (tab === "Staff") return <FloorTeam />;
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
  useFloorPoll(load, 8000);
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
            className={`rounded-full px-3 py-1.5 text-xs font-semibold ${view === item ? "bg-sky-600 text-white" : "bg-sky-50 text-sky-800"}`}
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
            className="rounded-full bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white"
          >
            New staff order
          </button>
        ) : null}
      </div>
      <Note text={error} />
      {view === "active" ? (
        <div className="grid gap-3 lg:grid-cols-4">
          {columns.map(([id, label]) => (
            <div key={id} className="rounded-2xl border border-sky-100 bg-sky-50/40 p-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-sky-700">{label}</h2>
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
  const wash =
    tone === "red" ? "border-rose-200 bg-rose-50" : tone === "amber" ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-white";
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`w-full rounded-xl border ${wash} p-3 text-left transition hover:-translate-y-0.5 hover:shadow-sm`}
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
        taxLines?: { name: string; minor: number }[];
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
  useFloorPoll(load, 5000);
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
  const inputClass =
    "w-full rounded-full border border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-800 focus:border-brand focus:outline-none";
  async function exportPdf() {
    if (!order) return;
    const profile = await getBillProfileServerFn();
    if (!profile.ok) {
      setError(profile.error);
      return;
    }
    await downloadBillPdf(
      profile.profile,
      {
        orderNo: order.orderNo,
        tableName: order.tableName,
        guestName: order.guestName,
        lines: order.lines.map((line) => ({
          name: line.name,
          quantity: line.quantity,
          lineTotalMinor: line.lineTotalMinor ?? 0,
        })),
        subtotalMinor: order.subtotalMinor,
        serviceMinor: order.serviceMinor,
        taxMinor: order.taxMinor,
        taxLines: order.taxLines,
        discountMinor: order.discountMinor,
        totalMinor: order.totalMinor,
        paidMinor: order.paidMinor,
        paymentClaimRef: order.paymentClaimRef,
      },
      profile.currency,
    );
  }
  function exportCsv() {
    if (!order) return;
    const rows = [
      ["Item", "Qty", "Amount"],
      ...order.lines.map((line) => [line.name, String(line.quantity), String((line.lineTotalMinor ?? 0) / 100)]),
      [],
      ["Total", "", String(order.totalMinor / 100)],
      ["Paid", "", String(order.paidMinor / 100)],
      ["Due", "", String(order.balanceMinor / 100)],
    ];
    const csv = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `order-${order.orderNo}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }
  function printBill() {
    if (!order) return;
    const html = billHtml({
      restaurant: order.tableName,
      orderNo: order.orderNo,
      table: order.tableName,
      when: new Date().toLocaleString(),
      lines: order.lines.map((line) => ({
        quantity: line.quantity,
        name: line.name,
        lineTotalMinor: line.lineTotalMinor ?? 0,
      })),
      bill: {
        subtotalMinor: order.subtotalMinor,
        serviceMinor: order.serviceMinor,
        taxMinor: order.taxMinor,
        discountMinor: order.discountMinor,
        totalMinor: order.totalMinor,
        taxLines: order.taxLines ?? [],
      },
      paidMinor: order.paidMinor,
    });
    const popup = window.open("", "_blank", "noopener,noreferrer,width=420,height=720");
    if (!popup) {
      setError("The browser blocked the print window.");
      return;
    }
    popup.document.write(html);
    popup.document.close();
    popup.focus();
    popup.print();
  }
  return (
    <Overlay onClose={onClose}>
      <div className="space-y-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
            {order.source === "qr" ? "Table QR" : "Staff order"}
          </p>
          <h2 className="text-xl font-bold text-zinc-900">
            #{order.orderNo} · {order.tableName}
          </h2>
          <p className="text-xs text-zinc-500">
            {order.guestName || "Guest"}
            {order.guestPhone ? ` · ${order.guestPhone}` : ""}
          </p>
        </div>
        <Note text={error} />
        <div className="space-y-2 rounded-3xl border border-zinc-200 p-4">
          {order.lines.map((line, index) => (
            <div key={index} className="flex items-start justify-between gap-3 text-sm">
              <p className="font-semibold text-zinc-800">
                {line.quantity} × {line.name}
                {line.note ? <span className="mt-0.5 block text-xs font-medium text-amber-700">{line.note}</span> : null}
              </p>
              <p className="shrink-0 font-semibold text-zinc-700">{money(line.lineTotalMinor ?? 0)}</p>
            </div>
          ))}
          {order.kitchenNote ? <p className="text-xs font-semibold text-amber-700">Note: {order.kitchenNote}</p> : null}
        </div>
        <div className="space-y-1 rounded-3xl bg-zinc-50 p-4 text-sm">
          <div className="flex justify-between text-xs text-zinc-500">
            <span>Subtotal</span>
            <span>{money(order.subtotalMinor)}</span>
          </div>
          {order.serviceMinor ? (
            <div className="flex justify-between text-xs text-zinc-500">
              <span>Service</span>
              <span>{money(order.serviceMinor)}</span>
            </div>
          ) : null}
          {order.taxLines?.length ? (
            order.taxLines.map((line) => (
              <div key={line.name} className="flex justify-between text-xs text-zinc-500">
                <span>{line.name}</span>
                <span>{money(line.minor)}</span>
              </div>
            ))
          ) : order.taxMinor ? (
            <div className="flex justify-between text-xs text-zinc-500">
              <span>Tax</span>
              <span>{money(order.taxMinor)}</span>
            </div>
          ) : null}
          {order.discountMinor ? (
            <div className="flex justify-between text-xs text-zinc-500">
              <span>Discount</span>
              <span>-{money(order.discountMinor)}</span>
            </div>
          ) : null}
          <div className="flex justify-between border-t border-dashed border-zinc-200 pt-2 font-bold text-zinc-900">
            <span>Total</span>
            <span>{money(order.totalMinor)}</span>
          </div>
          <div className="flex justify-between text-xs font-semibold text-zinc-600">
            <span>Paid</span>
            <span>{money(order.paidMinor)}</span>
          </div>
          <div className="flex justify-between text-xs font-bold text-brand">
            <span>Due</span>
            <span>{money(order.balanceMinor)}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {floorAllows(role, "orders.write") && next ? (
            <button
              type="button"
              onClick={() => void move(next)}
              className="cursor-pointer rounded-full bg-brand px-4 py-2 text-xs font-bold text-white"
            >
              {labelFor(next)}
            </button>
          ) : null}
          {floorAllows(role, "orders.write") && (order.status === "ready" || order.status === "served") ? (
            <button
              type="button"
              onClick={() => void move("completed")}
              className="cursor-pointer rounded-full border border-zinc-200 px-4 py-2 text-xs font-bold text-zinc-700"
            >
              Complete
            </button>
          ) : null}
        </div>
        {floorAllows(role, "orders.write") && order.status !== "completed" && order.status !== "cancelled" ? (
          <div className="flex gap-2">
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Cancel reason"
              className={inputClass}
            />
            <button
              type="button"
              onClick={() => void move("cancelled")}
              className="cursor-pointer rounded-full border border-rose-200 px-4 text-xs font-bold text-rose-600"
            >
              Cancel
            </button>
          </div>
        ) : null}
        {order.cancelReason ? <p className="text-xs font-semibold text-rose-600">{order.cancelReason}</p> : null}
        {floorAllows(role, "payments.record") && order.status !== "cancelled" && order.balanceMinor > 0 ? (
          <div className="space-y-2 rounded-3xl border border-zinc-200 p-4">
            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Record payment</p>
            <div className="grid grid-cols-3 gap-2">
              <select value={method} onChange={(event) => setMethod(event.target.value)} className={inputClass} aria-label="Payment method">
                {methods.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
              <input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Amount" aria-label="Amount" className={inputClass} />
              <input value={reference} onChange={(event) => setReference(event.target.value)} placeholder="Reference" aria-label="Reference" className={inputClass} />
            </div>
            <button
              type="button"
              className="cursor-pointer rounded-full bg-zinc-950 px-4 py-2 text-xs font-bold text-white"
              onClick={() =>
                void recordOrderPaymentServerFn({ data: { id, method, amount, reference } }).then((res) => {
                  if (!res.ok) setError(res.error);
                  else {
                    setAmount("");
                    setReference("");
                    void load();
                  }
                })
              }
            >
              Record payment
            </button>
          </div>
        ) : null}
        {floorAllows(role, "payments.record") ? (
          <div className="flex gap-2">
            <input value={discount} onChange={(event) => setDiscount(event.target.value)} aria-label="Discount" className={`${inputClass} w-28`} />
            <button
              type="button"
              className="cursor-pointer rounded-full border border-zinc-200 px-4 text-xs font-bold text-zinc-700"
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
        {(order.payments ?? []).length ? (
          <ul className="space-y-1 text-xs text-zinc-500">
            {(order.payments ?? []).map((payment) => (
              <li key={payment.id} className={payment.refunded ? "line-through" : "font-semibold text-zinc-700"}>
                {payment.method} {money(payment.amountMinor)} {payment.reference}
                {floorAllows(role, "payments.refund") && !payment.refunded ? (
                  <button
                    type="button"
                    className="ml-2 cursor-pointer font-bold text-rose-600"
                    onClick={() =>
                      void refundOrderPaymentServerFn({ data: { id, paymentId: payment.id } }).then((res) => {
                        if (!res.ok) setError(res.error);
                        else void load();
                      })
                    }
                  >
                    Refund
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={printBill} className="cursor-pointer rounded-full border border-zinc-200 px-4 py-2 text-xs font-bold text-zinc-700">
            Print
          </button>
          <button type="button" onClick={() => void exportPdf()} className="cursor-pointer rounded-full border border-zinc-200 px-4 py-2 text-xs font-bold text-zinc-700">
            PDF
          </button>
          <button type="button" onClick={exportCsv} className="cursor-pointer rounded-full border border-zinc-200 px-4 py-2 text-xs font-bold text-zinc-700">
            CSV
          </button>
        </div>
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
          aria-label="Close"
          className="mb-4 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-zinc-200 text-sm font-bold text-zinc-500"
        >
          ×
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

function RequestsDesk({
  role,
  userId,
  focusId,
}: {
  role: string;
  userId: string;
  focusId?: string | null;
}) {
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
      assigneeId?: string;
      assigneeName?: string;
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
      res.requests.some(
        (row) =>
          row.status === "open" &&
          !seen.current.has(row.id) &&
          hearsStaffRequest(row.type, row.assigneeId, userId),
      )
    )
      chime();
    seen.current = new Set(res.requests.map((row) => row.id));
    setRows(res.requests);
    setError(null);
    setLoadedView(requested);
  }, [view, userId]);
  useFloorPoll(load, 20000);
  const missing =
    focusId && loadedView === "week" && view === "week" && !rows.some((row) => row.id === focusId)
      ? noticeRecordMissing("request", false)
      : null;
  return (
    <section className="space-y-3" onPointerDown={armSound}>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setView("open")}
          className={`rounded-full px-3 py-1.5 text-xs font-semibold ${view === "open" ? "bg-orange-500 text-white" : "bg-orange-50 text-orange-800"}`}
        >
          Open
        </button>
        <button
          type="button"
          onClick={() => setView("week")}
          className={`rounded-full px-3 py-1.5 text-xs font-semibold ${view === "week" ? "bg-orange-500 text-white" : "bg-orange-50 text-orange-800"}`}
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
      {rows.map((row) => {
        const tone =
          row.type === "bill"
            ? "border-violet-200 bg-violet-50"
            : row.type === "water"
              ? "border-sky-200 bg-sky-50"
              : row.type === "cleaning"
                ? "border-amber-200 bg-amber-50"
                : "border-emerald-200 bg-emerald-50";
        return (
        <article
          key={row.id}
          className={`rounded-3xl border p-4 shadow-sm ${tone} ${
            row.id === focusId ? "ring-2 ring-orange-300" : ""
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">{row.type}</p>
              <p className="text-base font-bold text-zinc-900">{row.tableName}</p>
              <p className="text-xs text-zinc-600">{row.note || "No note"}</p>
            </div>
            <span className="rounded-full bg-white px-2 py-1 text-[10px] font-bold uppercase">{row.status}</span>
          </div>
          <p className="mt-2 text-xs text-zinc-500">
            {requestLabel(row.type)}
            {row.orderNo ? ` · #${row.orderNo}` : ""}
            {[row.guestName, row.guestPhone].filter(Boolean).length
              ? ` · ${[row.guestName, row.guestPhone].filter(Boolean).join(" · ")}`
              : ""}
            {row.assigneeName ? ` · ${row.assigneeName}` : ""}
          </p>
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
                className="rounded-full bg-orange-500 px-3 py-1 text-xs font-semibold text-white"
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
        );
      })}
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

function CenterModal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-[150] flex items-end justify-center bg-zinc-950/40 p-4 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-5 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold text-zinc-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-zinc-200 text-sm font-bold text-zinc-500"
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

type CollectOrder = {
  id: string;
  orderNo: number;
  tableName: string;
  guestName: string;
  guestPhone: string;
  subtotalMinor: number;
  serviceMinor: number;
  taxMinor: number;
  discountMinor: number;
  totalMinor: number;
  paidMinor: number;
  balanceMinor: number;
  paymentClaimRef?: string;
  taxLines?: { name: string; minor: number }[];
  lines: { quantity: number; name: string; note?: string; lineTotalMinor?: number }[];
};

function CollectBill({
  id,
  role,
  onClose,
  onDone,
}: {
  id: string;
  role: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [order, setOrder] = useState<CollectOrder | null>(null);
  const [methods, setMethods] = useState<string[]>(["cash", "upi", "card"]);
  const [dishes, setDishes] = useState<{ id: string; name: string; priceMinor: number }[]>([]);
  const [rates, setRates] = useState({
    serviceHundredths: 0,
    taxHundredths: 0,
    taxes: [] as { name: string; hundredths: number }[],
  });
  const [menuQuery, setMenuQuery] = useState("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [method, setMethod] = useState("cash");
  const [amount, setAmount] = useState("");
  const [amountEdited, setAmountEdited] = useState(false);
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paidNow, setPaidNow] = useState(false);
  const seeded = useRef(false);
  const canAdd = floorAllows(role, "orders.write");
  const inputClass =
    "mt-1 w-full rounded-full border border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-800 focus:border-zinc-400 focus:outline-none";

  const load = useCallback(async () => {
    const res = await getFloorOrderServerFn({ data: { id } });
    if (!res.ok) {
      setOrder(null);
      setError(res.error);
      return;
    }
    setOrder(res.order as CollectOrder);
    setMethods(res.methods.length ? res.methods : ["cash"]);
    setError(null);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!canAdd) return;
    void listMenuForOrderServerFn().then((res) => {
      if (!res.ok) return;
      setDishes(res.dishes);
      setRates((current) => ({
        ...current,
        serviceHundredths: res.serviceHundredths,
        taxHundredths: res.taxHundredths,
      }));
    });
    if (!floorAllows(role, "billing")) return;
    void getBillProfileServerFn().then((res) => {
      if (!res.ok) return;
      setRates((current) => ({ ...current, taxes: res.profile.taxes }));
    });
  }, [canAdd, role]);

  const extraSubtotal = dishes.reduce((sum, dish) => sum + dish.priceMinor * (qty[dish.id] ?? 0), 0);
  const preview =
    order && extraSubtotal > 0
      ? extrasOnBill({
          subtotalMinor: order.subtotalMinor,
          serviceMinor: order.serviceMinor,
          taxMinor: order.taxMinor,
          discountMinor: order.discountMinor,
          totalMinor: order.totalMinor,
          paidMinor: order.paidMinor,
          taxLines: order.taxLines ?? [],
          addedSubtotalMinor: extraSubtotal,
          serviceHundredths: rates.serviceHundredths,
          taxHundredths: rates.taxHundredths,
          taxes: rates.taxes,
        })
      : null;
  const previewError = typeof preview === "string" ? preview : null;
  const due = order ? (preview && typeof preview !== "string" ? preview.balanceMinor : order.balanceMinor) : 0;

  useEffect(() => {
    if (!order || seeded.current) return;
    seeded.current = true;
    const preferred =
      order.paymentClaimRef && methods.includes("upi")
        ? "upi"
        : methods.includes("cash")
          ? "cash"
          : (methods[0] ?? "cash");
    setMethod(preferred);
    setReference(order.paymentClaimRef ?? "");
  }, [order, methods]);

  useEffect(() => {
    if (!amountEdited) setAmount(minorToMajor(due));
  }, [due, amountEdited]);

  const picked = dishes.filter((dish) => (qty[dish.id] ?? 0) > 0);
  const shown = dishes
    .filter((dish) => dish.name.toLowerCase().includes(menuQuery.trim().toLowerCase()))
    .slice(0, 40);
  const typed = majorToMinor(amount);
  const shortOfDue = amountEdited && typed != null && typed < due;

  function bump(itemId: string, delta: number) {
    setQty((current) => {
      const next = Math.max(0, Math.min(50, (current[itemId] ?? 0) + delta));
      return { ...current, [itemId]: next };
    });
  }

  async function saveBillPdf() {
    const [bill, profile] = await Promise.all([
      getFloorOrderServerFn({ data: { id } }),
      getBillProfileServerFn(),
    ]);
    if (!bill.ok) {
      setError(bill.error);
      return false;
    }
    if (!profile.ok) {
      setError(profile.error);
      return false;
    }
    await downloadBillPdf(profile.profile, bill.order, bill.currency);
    return true;
  }

  async function generate() {
    if (!order || busy) return;
    if (previewError) {
      setError(previewError);
      return;
    }
    setBusy(true);
    setError(null);
    let balance = due;
    const lines = picked.map((dish) => ({
      itemId: dish.id,
      quantity: qty[dish.id] ?? 0,
      note: "",
    }));
    if (lines.length) {
      const added = await addOrderItemsServerFn({ data: { id: order.id, lines } });
      if (!added.ok) {
        setError(added.error);
        setBusy(false);
        return;
      }
      balance = added.order.balanceMinor;
      setOrder(added.order as CollectOrder);
      setQty({});
    }
    const payAmount = amountEdited ? amount : minorToMajor(balance);
    const res = await recordOrderPaymentServerFn({
      data: { id: order.id, method, amount: payAmount, reference },
    });
    if (!res.ok) {
      setError(res.error);
      setBusy(false);
      await load();
      return;
    }
    setPaidNow(true);
    const saved = await saveBillPdf();
    setBusy(false);
    if (saved) onDone();
  }

  if (!order) {
    return (
      <CenterModal title="Collect bill" onClose={onClose}>
        <Note text={error || "Loading…"} />
      </CenterModal>
    );
  }

  return (
    <CenterModal title={`Collect bill · ${order.tableName || "Counter"}`} onClose={onClose}>
      <p className="text-xs text-zinc-500">
        #{order.orderNo} · {order.guestName || "Guest"}
        {order.guestPhone ? ` · ${order.guestPhone}` : ""}
      </p>
      <div className="mt-3">
        <Note text={error || previewError} />
      </div>
      <ul className="mt-3 space-y-1">
        {order.lines.map((line, index) => (
          <li key={index} className="flex justify-between gap-3 text-sm">
            <span className="font-semibold text-zinc-800">
              {line.quantity} × {line.name}
            </span>
            <span className="shrink-0 text-zinc-600">{money(line.lineTotalMinor ?? 0)}</span>
          </li>
        ))}
      </ul>
      {picked.length ? (
        <ul className="mt-3 space-y-1 border-t border-dashed border-zinc-200 pt-3">
          {picked.map((dish) => (
            <li key={dish.id} className="flex justify-between gap-3 text-xs font-semibold text-zinc-700">
              <span>
                {qty[dish.id]} × {dish.name}
              </span>
              <span>{money(dish.priceMinor * (qty[dish.id] ?? 0))}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-3 rounded-xl bg-rose-50 px-3 py-2.5">
        <p className="text-[10px] font-bold uppercase tracking-wider text-rose-300">Due</p>
        <p className="text-xl font-bold text-rose-400">{money(due)}</p>
        {preview && typeof preview !== "string" && preview.balanceMinor - order.balanceMinor !== extraSubtotal ? (
          <p className="text-[11px] text-rose-300">Includes service and tax on the dishes added now.</p>
        ) : null}
      </div>
      {canAdd && !paidNow ? (
        <div className="mt-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Add from the menu</p>
          <input
            value={menuQuery}
            onChange={(event) => setMenuQuery(event.target.value)}
            placeholder="Search the menu"
            className={inputClass}
          />
          <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
            {shown.length === 0 ? <p className="text-xs text-zinc-400">No matching dish.</p> : null}
            {shown.map((dish) => (
              <div key={dish.id} className="flex items-center justify-between gap-2 rounded-xl px-1 py-1 text-xs">
                <span className="min-w-0 truncate text-zinc-700">
                  {dish.name}
                  <span className="ml-1 text-zinc-400">{money(dish.priceMinor)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => bump(dish.id, -1)}
                    aria-label={`Remove one ${dish.name}`}
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-zinc-200 font-bold text-zinc-600"
                  >
                    −
                  </button>
                  <span className="w-4 text-center font-semibold">{qty[dish.id] ?? 0}</span>
                  <button
                    type="button"
                    onClick={() => bump(dish.id, 1)}
                    aria-label={`Add one ${dish.name}`}
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-zinc-200 font-bold text-zinc-600"
                  >
                    +
                  </button>
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {!paidNow ? (
        <div className="mt-4 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              Amount
              <input
                value={amount}
                onChange={(event) => {
                  setAmountEdited(true);
                  setAmount(event.target.value);
                }}
                aria-label="Amount"
                className={inputClass}
              />
            </label>
            <label className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              Method
              <select
                value={method}
                onChange={(event) => setMethod(event.target.value)}
                aria-label="Payment method"
                className={inputClass}
              >
                {methods.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <input
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            placeholder="Reference, optional"
            aria-label="Reference"
            className={inputClass}
          />
          {shortOfDue ? (
            <p className="text-[11px] text-zinc-500">This is less than the due. The bill will still show the balance.</p>
          ) : (
            <p className="text-[11px] text-zinc-400">Amount is the calculated due. Change it only for a part payment.</p>
          )}
        </div>
      ) : null}
      <button
        type="button"
        disabled={busy || (!paidNow && !!previewError)}
        onClick={() =>
          void (paidNow ? saveBillPdf().then((saved) => saved && onDone()) : generate())
        }
        className="mt-4 w-full cursor-pointer rounded-full bg-zinc-950 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? "Generating…" : paidNow ? "Download bill" : "Generate bill"}
      </button>
    </CenterModal>
  );
}

function PaymentsBoard({ role }: { role: string }) {
  const [orders, setOrders] = useState<OrderCard[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [collectId, setCollectId] = useState<string | null>(null);
  const [range, setRange] = useState("today");
  const [billQuery, setBillQuery] = useState("");
  const [payments, setPayments] = useState<Awaited<
    ReturnType<typeof listFloorPaymentsServerFn>
  > | null>(null);
  const loadBills = useCallback(async () => {
    const res = await listFloorOrdersServerFn({ data: { view: "open", search: "" } });
    if (!res.ok) setError(res.error);
    else setOrders(res.orders as OrderCard[]);
  }, []);
  useFloorPoll(loadBills, 8000);
  const loadPayments = useCallback(async () => {
    const res = await listFloorPaymentsServerFn({ data: { range } });
    if (!res.ok) setError(res.error);
    else setPayments(res);
  }, [range]);
  useEffect(() => {
    void loadPayments();
  }, [loadPayments]);
  const open = orders.filter(
    (order) =>
      order.status !== "cancelled" &&
      (order.paymentStatus === "unpaid" || order.paymentStatus === "partial"),
  );
  const visibleBills = open.filter((order) =>
    `${order.orderNo} ${order.tableName} ${order.guestName || ""}`
      .toLowerCase()
      .includes(billQuery.trim().toLowerCase()),
  );
  const claimed = open.filter((order) => order.paymentClaimedAt);

  async function confirmClaim(order: OrderCard) {
    const res = await recordOrderPaymentServerFn({
      data: {
        id: order.id,
        method: "upi",
        amount: minorToMajor(order.balanceMinor),
        reference: order.paymentClaimRef ?? "",
      },
    });
    if (!res.ok) setError(res.error);
    else {
      setError(null);
      await billPdf(order.id);
    }
    await loadBills();
    await loadPayments();
  }

  async function billPdf(orderId: string) {
    const [bill, profile] = await Promise.all([
      getFloorOrderServerFn({ data: { id: orderId } }),
      getBillProfileServerFn(),
    ]);
    if (!bill.ok) setError(bill.error);
    else if (!profile.ok) setError(profile.error);
    else await downloadBillPdf(profile.profile, bill.order, bill.currency);
  }

  return (
    <section className="space-y-4">
      <Note text={error} />
      {claimed.map((order) => (
        <div
          key={order.id}
          className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3"
        >
          <p className="flex-1 text-xs font-semibold text-emerald-900">
            Guest says they paid {money(order.balanceMinor)} for #{order.orderNo} ·{" "}
            {order.tableName}
            {order.paymentClaimRef ? ` · ref ${order.paymentClaimRef}` : ""}. Check your bank or UPI
            app.
          </p>
          <button
            type="button"
            onClick={() => void confirmClaim(order)}
            className="cursor-pointer rounded-full bg-emerald-600 px-4 py-2 text-xs font-bold text-white"
          >
            Money received
          </button>
        </div>
      ))}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900">Table bills</h2>
          <p className="text-xs text-zinc-500">Each open table, with what is still due.</p>
        </div>
        <input
          value={billQuery}
          onChange={(event) => setBillQuery(event.target.value)}
          placeholder="Search bill, table or guest"
          className="w-full max-w-xs rounded-full border border-zinc-200 px-4 py-2 text-xs"
        />
      </div>
      {visibleBills.length === 0 ? <p className="text-xs text-zinc-400">No balance is due.</p> : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {visibleBills.map((order) => (
          <article
            key={order.id}
            className="flex flex-col rounded-2xl border border-rose-100 bg-white p-4 shadow-sm"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Table</p>
                <h3 className="text-base font-bold text-zinc-900">{order.tableName || "Counter"}</h3>
              </div>
              <p className="text-right text-[11px] font-semibold text-zinc-400">#{order.orderNo}</p>
            </div>
            <p className="mt-1 text-xs text-zinc-500">
              {order.guestName || "Guest"}
              {order.guestPhone ? ` · ${order.guestPhone}` : ""} · {order.lines.length} items
            </p>
            <ul className="mt-3 space-y-1 border-t border-dashed border-rose-100 pt-3">
              {order.lines.slice(0, 3).map((line, index) => (
                <li key={index} className="flex justify-between gap-3 text-xs text-zinc-600">
                  <span className="truncate">
                    {line.quantity} × {line.name}
                  </span>
                  <span className="shrink-0">{money(line.lineTotalMinor ?? 0)}</span>
                </li>
              ))}
              {order.lines.length > 3 ? (
                <li className="text-[11px] text-zinc-400">+{order.lines.length - 3} more</li>
              ) : null}
            </ul>
            <div className="mt-3 rounded-xl bg-rose-50 px-3 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-rose-300">Due</p>
              <p className="text-xl font-bold text-rose-400">{money(order.balanceMinor)}</p>
            </div>
            <div className="mt-3 flex items-center gap-2">
              {floorAllows(role, "payments.record") ? (
                <button
                  type="button"
                  onClick={() => setCollectId(order.id)}
                  className="flex-1 cursor-pointer rounded-full bg-zinc-950 px-4 py-2 text-xs font-bold text-white"
                >
                  Collect payment
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setOpenId(order.id)}
                className="cursor-pointer rounded-full border border-zinc-200 px-3 py-2 text-xs font-bold text-zinc-600"
              >
                Details
              </button>
            </div>
          </article>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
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
            className={`rounded-full px-3 py-1 text-xs font-semibold ${range === id ? "bg-emerald-500 text-white" : "bg-emerald-50 text-emerald-800"}`}
          >
            {label}
          </button>
        ))}
        <ExportButtons
          filename="restaurant-payments"
          rows={
            payments && payments.ok
              ? payments.payments.map((payment) => ({
                  order: payment.orderNo,
                  table: payment.tableName,
                  method: payment.method,
                  amount: formatMoney(payment.amountMinor, payments.currency),
                  reference: payment.reference,
                  when: payment.createdAt ? new Date(payment.createdAt).toLocaleString() : "",
                  refunded: payment.refunded ? "yes" : "no",
                }))
              : []
          }
        />
      </div>
      {payments && payments.ok ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {payments.totals.length === 0 ? (
              <p className="text-xs text-zinc-400">No collections in this range.</p>
            ) : null}
            {payments.totals.map((row, index) => (
              <div
                key={row.method}
                className="rounded-2xl border border-white p-3 shadow-sm"
                style={{ background: ["#e0f2fe", "#d1fae5", "#fef3c7", "#ede9fe", "#ffe4e6"][index % 5] }}
              >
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
                {payment.refunded ? null : (
                  <button
                    type="button"
                    className="mt-1 cursor-pointer font-bold text-brand"
                    onClick={() => void billPdf(payment.orderId)}
                  >
                    Download bill PDF
                  </button>
                )}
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
      {collectId ? (
        <CollectBill
          id={collectId}
          role={role}
          onClose={() => setCollectId(null)}
          onDone={() => {
            setCollectId(null);
            void loadBills();
            void loadPayments();
          }}
        />
      ) : null}
    </section>
  );
}

const CHART_COLORS = ["#38bdf8", "#34d399", "#fbbf24", "#a78bfa", "#fb7185", "#2dd4bf"];

type ExportRow = Record<string, string | number>;

function saveBlob(filename: string, blob: Blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

async function exportTable(filename: string, rows: ExportRow[], kind: "csv" | "xlsx" | "pdf" | "doc" | "txt") {
  const keys = rows[0] ? Object.keys(rows[0]) : ["note"];
  const safe = rows.length ? rows : [{ note: "No rows" }];
  if (kind === "csv") {
    const lines = [
      keys.join(","),
      ...safe.map((row) =>
        keys.map((key) => `"${String(row[key] ?? "").replace(/"/g, '""')}"`).join(","),
      ),
    ];
    saveBlob(`${filename}.csv`, new Blob([lines.join("\n")], { type: "text/csv" }));
    return;
  }
  if (kind === "xlsx") {
    const XLSX = await import("xlsx");
    const sheet = XLSX.utils.json_to_sheet(safe);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Report");
    XLSX.writeFile(book, `${filename}.xlsx`);
    return;
  }
  if (kind === "pdf") {
    const { jsPDF } = await import("jspdf");
    const doc = new jsPDF();
    doc.setFontSize(12);
    doc.text(filename, 14, 16);
    doc.setFontSize(9);
    let y = 26;
    for (const row of safe) {
      const line = keys.map((key) => `${key}: ${row[key] ?? ""}`).join("   ");
      const wrapped = doc.splitTextToSize(line, 180) as string[];
      if (y > 280) {
        doc.addPage();
        y = 16;
      }
      doc.text(wrapped, 14, y);
      y += wrapped.length * 5 + 2;
    }
    doc.save(`${filename}.pdf`);
    return;
  }
  if (kind === "txt") {
    const lines = [
      keys.join("\t"),
      ...safe.map((row) => keys.map((key) => String(row[key] ?? "")).join("\t")),
    ];
    saveBlob(`${filename}.txt`, new Blob([lines.join("\n")], { type: "text/plain" }));
    return;
  }
  const header = keys.map((key) => `<th>${key}</th>`).join("");
  const body = safe
    .map(
      (row) =>
        `<tr>${keys.map((key) => `<td>${String(row[key] ?? "")}</td>`).join("")}</tr>`,
    )
    .join("");
  saveBlob(
    `${filename}.doc`,
    new Blob([`<html><body><table border="1"><tr>${header}</tr>${body}</table></body></html>`], {
      type: "application/msword",
    }),
  );
}

function ExportButtons({ filename, rows }: { filename: string; rows: ExportRow[] }) {
  const kinds = [
    ["pdf", "PDF"],
    ["xlsx", "Excel"],
    ["csv", "CSV"],
    ["txt", "TXT"],
    ["doc", "Word"],
  ] as const;
  return (
    <div className="ml-auto flex flex-wrap gap-1.5">
      {kinds.map(([kind, label]) => (
        <button
          key={kind}
          type="button"
          onClick={() => void exportTable(filename, rows, kind)}
          className="cursor-pointer rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-bold text-sky-800"
        >
          {label}
        </button>
      ))}
    </div>
  );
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
            <Bar dataKey="value" radius={[6, 6, 0, 0]}>
              {data.map((row, index) => (
                <Cell key={`${row.name}-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
              ))}
            </Bar>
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
  const salesRows: ExportRow[] = [
    { metric: "Revenue", value: money(data.current.revenue) },
    { metric: "Orders", value: data.current.orders },
    { metric: "Average", value: money(data.current.average) },
    { metric: "Collected", value: money(data.current.collected) },
    { metric: "Items", value: data.current.items },
    { metric: "Cancelled", value: data.current.cancelled },
    ...data.dishes.map((dish) => ({
      metric: dish.name,
      value: `${dish.qty} sold · ${money(dish.revenue)}`,
    })),
    ...data.methods.map((row) => ({ metric: row.method, value: money(row.total) })),
  ];
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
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
            className={`rounded-full px-3 py-1 text-xs font-semibold ${range === id ? "bg-violet-500 text-white" : "bg-violet-50 text-violet-800"}`}
          >
            {label}
          </button>
        ))}
        <ExportButtons filename="restaurant-sales" rows={salesRows} />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Revenue"
          value={money(data.current.revenue)}
          hint={`${delta}% vs previous`}
          tone="bg-sky-50"
        />
        <Stat
          label="Orders"
          value={String(data.current.orders)}
          hint={`Avg ${money(data.current.average)}`}
          tone="bg-emerald-50"
        />
        <Stat
          label="Collected"
          value={money(data.current.collected)}
          hint={`${data.current.items} items`}
          tone="bg-amber-50"
        />
        <Stat
          label="Cancelled"
          value={String(data.current.cancelled)}
          hint={`${data.current.cancelRate}%`}
          tone="bg-rose-50"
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
              <Bar dataKey="rupees" fill="#38bdf8" name="Revenue" radius={[6, 6, 0, 0]} />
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

function Stat({
  label,
  value,
  hint,
  tone = "bg-white",
}: {
  label: string;
  value: string;
  hint: string;
  tone?: string;
}) {
  return (
    <div className={`rounded-2xl border border-white p-4 shadow-sm ${tone}`}>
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
  const bellRef = useRef<HTMLButtonElement>(null);
  const load = useCallback(async () => {
    const res = await listFloorNoticesServerFn();
    if (!res.ok) setError(res.error);
    else {
      setError(null);
      setRows(res.notices);
    }
  }, []);
  useFloorPoll(load, 8000);
  const unread = rows.filter((row) => !row.read).length;
  return (
    <div className="relative">
      <button
        ref={bellRef}
        type="button"
        aria-label={unread ? `${unread} unread notices` : "Notices"}
        onClick={() => setOpen((value) => !value)}
        className="relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100"
      >
        <Bell className="h-4 w-4" />
        {unread ? (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        ) : null}
      </button>
      <FloatingMenu
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={bellRef}
        align="right"
        matchWidth={false}
        menuWidth={320}
      >
        <div className="max-h-96 space-y-2 overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-3 shadow-lg">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-zinc-800">Notices</p>
            {unread > 0 ? (
              <button
                type="button"
                className="cursor-pointer text-[11px] font-bold text-brand"
                onClick={() => void markAllFloorNoticesReadServerFn().then(() => load())}
              >
                Mark all read
              </button>
            ) : null}
          </div>
          <Note text={error} />
          {rows.length === 0 ? <p className="text-xs text-zinc-400">No notices yet.</p> : null}
          {rows.map((row) => (
            <button
              key={row.id}
              type="button"
              className={`block w-full cursor-pointer rounded-xl px-3 py-2 text-left text-xs ${row.read ? "text-zinc-400" : "bg-zinc-50 font-semibold text-zinc-800"}`}
              onClick={() => {
                setOpen(false);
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
      </FloatingMenu>
    </div>
  );
}
