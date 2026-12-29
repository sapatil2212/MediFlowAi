import {
  AlertCircle,
  Banknote,
  Check,
  CircleEllipsis,
  CreditCard,
  Globe,
  Loader2,
  MessageCircle,
  Percent,
  QrCode,
  Smartphone,
  Star,
  Wallet,
  Wifi,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";

import { Switch } from "../../ui/switch";
import {
  computeBill,
  formatMoney,
  googleReviewProblem,
  type PaymentMethod,
} from "../../../lib/restaurant-ops";
import {
  getOpsSettingsServerFn,
  saveOpsSettingsServerFn,
} from "../../../lib/restaurant-ops.server";
import { cn } from "../../../lib/utils";

type Form = Record<string, unknown>;

const PAYMENT_OPTIONS: { id: PaymentMethod; label: string; icon: LucideIcon }[] = [
  { id: "cash", label: "Cash", icon: Banknote },
  { id: "upi", label: "UPI", icon: Smartphone },
  { id: "card", label: "Card", icon: CreditCard },
  { id: "online", label: "Online", icon: Globe },
  { id: "other", label: "Other", icon: CircleEllipsis },
];

const WELCOME_LIMIT = 500;
/** The example order the bill preview is worked out on: ₹1000. */
const SAMPLE_SUBTOTAL_MINOR = 100000;

const inputClass =
  "block w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-800 placeholder:text-zinc-400 transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15";

function Card({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-zinc-200 bg-white shadow-xs">
      <header className="flex items-center gap-3 border-b border-zinc-100 px-5 py-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-zinc-900">{title}</h3>
          <p className="text-[11px] text-zinc-500">{description}</p>
        </div>
      </header>
      <div className="space-y-4 p-5">{children}</div>
    </section>
  );
}

function SwitchRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="block text-xs font-bold text-zinc-800">{label}</span>
        <span id={`${id}-hint`} className="mt-0.5 block text-[11px] leading-relaxed text-zinc-500">
          {hint}
        </span>
      </label>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        aria-describedby={`${id}-hint`}
        className="data-[state=checked]:bg-brand data-[state=unchecked]:bg-zinc-200"
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[10px] font-bold uppercase tracking-wider text-zinc-400">
        {label}
      </span>
      {children}
    </label>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] font-medium leading-relaxed text-amber-800">
      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

export function QrSettings() {
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getOpsSettingsServerFn().then((res) => {
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const loaded: Form = {
        ...res.settings,
        taxPercent: res.settings.taxHundredths / 100,
        servicePercent: res.settings.serviceHundredths / 100,
        staffPhones: res.settings.staffPhones.join(", "),
      };
      setForm(loaded);
      setSaved(JSON.stringify(loaded));
    });
  }, []);

  if (!form) {
    return error ? (
      <Hint>{error}</Hint>
    ) : (
      <div className="flex justify-center py-16" role="status">
        <Loader2 className="h-5 w-5 animate-spin text-zinc-300" />
        <span className="sr-only">Loading QR settings</span>
      </div>
    );
  }

  const set = (key: string, value: unknown) => {
    setJustSaved(false);
    setError(null);
    setForm((current) => ({ ...(current ?? {}), [key]: value }));
  };
  const text = (key: string, fallback = "") => String(form[key] ?? fallback);

  const methods = Array.isArray(form.methods) ? (form.methods as string[]) : [];
  const currency = text("currency") || "INR";
  const bill = computeBill({
    subtotalMinor: SAMPLE_SUBTOTAL_MINOR,
    serviceHundredths: Math.round(Number(form.servicePercent) * 100) || 0,
    taxHundredths: Math.round(Number(form.taxPercent) * 100) || 0,
    discountMinor: 0,
  });
  const dirty = JSON.stringify(form) !== saved;
  const feedbackOn = form.feedbackEnabled !== false;
  const wifiOn = form.wifiEnabled === true;
  const staffOn = form.staffNotify === true;
  const reviewProblem = googleReviewProblem(form.googleReviewUrl);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    const snapshot = JSON.stringify(form);
    setSaving(true);
    setError(null);
    try {
      const res = await saveOpsSettingsServerFn({
        data: {
          ...form,
          taxHundredths: Math.round(Number(form.taxPercent) * 100),
          serviceHundredths: Math.round(Number(form.servicePercent) * 100),
          methods: form.methods,
        },
      });
      if (!res.ok) setError(res.error);
      else {
        setSaved(snapshot);
        setJustSaved(true);
      }
    } catch {
      setError("Could not save the settings. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-5">
      <div>
        <h2 className="text-base font-bold text-zinc-900">QR Settings</h2>
        <p className="mt-1 text-xs text-zinc-500">
          Control what guests see and do after they scan a table QR code.
        </p>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-2">
        <div className="space-y-5">
          <Card icon={QrCode} title="Table ordering" description="How orders from a scan behave">
            <SwitchRow
              label="Accept orders from QR codes"
              hint="Guests can order from their table."
              checked={form.orderingEnabled !== false}
              onChange={(value) => set("orderingEnabled", value)}
            />
            <SwitchRow
              label="Auto-accept new orders"
              hint="Skip the manual confirmation step."
              checked={form.autoAccept === true}
              onChange={(value) => set("autoAccept", value)}
            />
            <SwitchRow
              label="Require a mobile number"
              hint="Guests must enter their number before ordering."
              checked={form.requirePhone === true}
              onChange={(value) => set("requirePhone", value)}
            />
            <Field label="Welcome message">
              <textarea
                value={text("welcomeMessage")}
                maxLength={WELCOME_LIMIT}
                rows={3}
                onChange={(event) => set("welcomeMessage", event.target.value)}
                placeholder="Welcome! Browse the menu and order from your table."
                className={cn(inputClass, "resize-y")}
              />
              <span className="mt-1 block text-right text-[10px] text-zinc-400">
                {text("welcomeMessage").length} / {WELCOME_LIMIT}
              </span>
            </Field>
          </Card>

          <Card icon={Percent} title="Charges and tax" description="Added to every table bill">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Currency">
                <input
                  value={text("currency", "INR")}
                  maxLength={8}
                  onChange={(event) => set("currency", event.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field label="Service charge %">
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={100}
                  step="0.01"
                  value={text("servicePercent", "0")}
                  onChange={(event) => set("servicePercent", event.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field label="Tax %">
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={100}
                  step="0.01"
                  value={text("taxPercent", "0")}
                  onChange={(event) => set("taxPercent", event.target.value)}
                  className={inputClass}
                />
              </Field>
            </div>
            <dl className="space-y-1.5 rounded-xl bg-zinc-50 px-4 py-3 text-[11px] text-zinc-500">
              <div className="flex justify-between">
                <dt>Sample order</dt>
                <dd>{formatMoney(SAMPLE_SUBTOTAL_MINOR, currency)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Service charge</dt>
                <dd>{formatMoney(bill.serviceMinor, currency)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Tax</dt>
                <dd>{formatMoney(bill.taxMinor, currency)}</dd>
              </div>
              <div className="flex justify-between border-t border-zinc-200 pt-1.5 text-xs font-bold text-zinc-900">
                <dt>Guest pays</dt>
                <dd>{formatMoney(bill.totalMinor, currency)}</dd>
              </div>
            </dl>
          </Card>

          <Card icon={Wallet} title="Payments" description="Methods you accept at the table">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Payment methods">
              {PAYMENT_OPTIONS.map(({ id, label, icon: Icon }) => {
                const on = methods.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      set("methods", on ? methods.filter((item) => item !== id) : [...methods, id])
                    }
                    className={cn(
                      "flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-bold transition-colors",
                      on
                        ? "border-brand bg-brand/10 text-brand"
                        : "border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50",
                    )}
                  >
                    {on ? <Check className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
                    {label}
                  </button>
                );
              })}
            </div>
            {methods.length === 0 ? <Hint>Keep at least one payment method.</Hint> : null}
            {methods.includes("upi") ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="UPI ID">
                  <input
                    value={text("upiId")}
                    maxLength={80}
                    onChange={(event) => set("upiId", event.target.value)}
                    placeholder="restaurant@bank"
                    className={inputClass}
                  />
                </Field>
                <Field label="UPI payee name">
                  <input
                    value={text("upiName")}
                    maxLength={80}
                    onChange={(event) => set("upiName", event.target.value)}
                    placeholder="Name guests will see"
                    className={inputClass}
                  />
                </Field>
              </div>
            ) : null}
          </Card>
        </div>

        <div className="space-y-5">
          <Card icon={Wifi} title="Guest Wi-Fi" description="Shown on the page guests land on">
            <SwitchRow
              label="Share Wi-Fi details"
              hint="Guests see the network name and password after scanning."
              checked={wifiOn}
              onChange={(value) => set("wifiEnabled", value)}
            />
            {wifiOn ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Network name">
                  <input
                    value={text("wifiSsid")}
                    maxLength={32}
                    onChange={(event) => set("wifiSsid", event.target.value)}
                    className={inputClass}
                  />
                </Field>
                <Field label="Security">
                  <select
                    value={text("wifiSecurity", "wpa")}
                    onChange={(event) => set("wifiSecurity", event.target.value)}
                    className={inputClass}
                  >
                    <option value="wpa">Password (WPA)</option>
                    <option value="open">Open network</option>
                  </select>
                </Field>
                {form.wifiSecurity !== "open" ? (
                  <div className="sm:col-span-2">
                    <Field label="Wi-Fi password">
                      <input
                        value={text("wifiPassword")}
                        maxLength={64}
                        autoComplete="off"
                        onChange={(event) => set("wifiPassword", event.target.value)}
                        className={inputClass}
                      />
                    </Field>
                  </div>
                ) : null}
              </div>
            ) : null}
          </Card>

          <Card icon={Star} title="Feedback and reviews" description="Collect ratings after a meal">
            <SwitchRow
              label="Ask for feedback"
              hint="Guests can rate their visit."
              checked={feedbackOn}
              onChange={(value) => set("feedbackEnabled", value)}
            />
            <Field label="Google review link">
              <input
                type="url"
                value={text("googleReviewUrl")}
                maxLength={500}
                onChange={(event) => set("googleReviewUrl", event.target.value)}
                placeholder="https://g.page/r/your-restaurant/review"
                className={inputClass}
              />
            </Field>
            {reviewProblem && (feedbackOn || text("googleReviewUrl").trim()) ? (
              <Hint>
                {text("googleReviewUrl").trim()
                  ? reviewProblem
                  : "Without a link, guests who rate 4 or 5 stars are not offered a Google review."}
              </Hint>
            ) : null}
          </Card>

          <Card
            icon={MessageCircle}
            title="WhatsApp notifications"
            description="Messages sent as orders move along"
          >
            <SwitchRow
              label="Guest order updates"
              hint="Send guests the status of their order."
              checked={form.guestNotify !== false}
              onChange={(value) => set("guestNotify", value)}
            />
            <SwitchRow
              label="Staff alerts"
              hint="Notify your team about new orders and table requests."
              checked={staffOn}
              onChange={(value) => set("staffNotify", value)}
            />
            {/* Stays visible while filled in: the server checks the numbers even with alerts off. */}
            {staffOn || text("staffPhones").trim() ? (
              <Field label="Staff mobile numbers">
                <input
                  value={text("staffPhones")}
                  onChange={(event) => set("staffPhones", event.target.value)}
                  placeholder="9876543210, 9123456780"
                  className={inputClass}
                />
                <span className="mt-1 block text-[10px] text-zinc-400">
                  Separate numbers with commas. Up to 8.
                </span>
              </Field>
            ) : null}
          </Card>
        </div>
      </div>

      <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white/95 px-5 py-3 shadow-lg backdrop-blur">
        <p role="status" className="min-w-0 text-xs font-semibold">
          {error ? (
            <span className="text-rose-600">{error}</span>
          ) : dirty ? (
            <span className="text-amber-700">You have unsaved changes</span>
          ) : justSaved ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-700">
              <Check className="h-3.5 w-3.5" /> Settings saved
            </span>
          ) : (
            <span className="text-zinc-400">All changes saved</span>
          )}
        </p>
        <div className="flex items-center gap-2">
          {dirty ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setForm(JSON.parse(saved) as Form);
                setError(null);
              }}
              className="cursor-pointer rounded-full border border-zinc-200 px-4 py-2 text-xs font-bold text-zinc-600 transition-colors hover:bg-zinc-50 disabled:opacity-50"
            >
              Discard
            </button>
          ) : null}
          <button
            type="submit"
            disabled={!dirty || saving}
            className="flex cursor-pointer items-center gap-1.5 rounded-full bg-zinc-950 px-5 py-2 text-xs font-bold text-white transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {saving ? "Saving" : "Save settings"}
          </button>
        </div>
      </div>
    </form>
  );
}
