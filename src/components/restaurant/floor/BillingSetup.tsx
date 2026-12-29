import { Download, ImagePlus, Loader2, Save, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import {
  getBillProfileServerFn,
  saveBillProfileServerFn,
} from "../../../lib/restaurant-ops.server";
import { downloadBillPdf, type BillPdfProfile } from "./bill-pdf";
import { imageToDataUrl } from "./files";

type Form = BillPdfProfile & { paymentQr: string; upiId: string; upiName: string };
type ImageKey = "logo" | "signature" | "stamp" | "paymentQr";

const inputClass =
  "mt-1 block w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-800 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15";
const labelClass = "text-[10px] font-bold uppercase tracking-wider text-zinc-400";

const SAMPLE_ORDER = {
  orderNo: 101,
  tableName: "Table 4",
  guestName: "Sample guest",
  lines: [
    { name: "Paneer Tikka", quantity: 1, lineTotalMinor: 24000 },
    { name: "Butter Naan", quantity: 3, lineTotalMinor: 15000 },
  ],
  subtotalMinor: 39000,
  serviceMinor: 0,
  taxMinor: 1950,
  discountMinor: 0,
  totalMinor: 40950,
  paidMinor: 40950,
};

function Panel({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
      <div>
        <h3 className="text-sm font-bold text-zinc-900">{title}</h3>
        <p className="text-[11px] text-zinc-500">{hint}</p>
      </div>
      {children}
    </section>
  );
}

export function BillingSetup() {
  const [form, setForm] = useState<Form | null>(null);
  const [currency, setCurrency] = useState("INR");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [taxes, setTaxes] = useState<{ name: string; percent: string }[]>([]);

  useEffect(() => {
    void getBillProfileServerFn().then((res) => {
      if (!res.ok) setMessage({ ok: false, text: res.error });
      else {
        setCurrency(res.currency);
        setForm({ ...res.profile, upiId: res.upiId, upiName: res.upiName });
        setTaxes(
          (res.profile.taxes ?? []).map((line) => ({
            name: line.name,
            percent: String(line.hundredths / 100),
          })),
        );
      }
    });
  }, []);

  if (!form) {
    return message ? (
      <p className="text-xs font-semibold text-rose-600">{message.text}</p>
    ) : (
      <Loader2 className="mx-auto my-10 h-5 w-5 animate-spin text-zinc-300" />
    );
  }

  const set = (key: keyof Form, value: string) => {
    setMessage(null);
    setForm((current) => (current ? { ...current, [key]: value } : current));
  };

  async function pick(key: ImageKey, file: File | undefined) {
    if (!file) return;
    try {
      set(key, await imageToDataUrl(file, key === "paymentQr" ? 700 : 500, "image/png"));
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    }
  }

  async function save() {
    if (!form) return;
    setSaving(true);
    try {
      const gst = taxes
        .map((line) => ({
          name: line.name.trim(),
          hundredths: Math.round(Number(line.percent) * 100),
        }))
        .filter((line) => line.name && line.hundredths > 0);
      const res = await saveBillProfileServerFn({ data: { ...form, taxes: gst } });
      setMessage(res.ok ? { ok: true, text: "Saved" } : { ok: false, text: res.error });
    } catch {
      setMessage({ ok: false, text: "Could not save. Check your connection and try again." });
    } finally {
      setSaving(false);
    }
  }

  const upload = (key: ImageKey, label: string) => (
    <div>
      <p className={labelClass}>{label}</p>
      <div className="relative mt-1">
        <label className="flex h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-zinc-200 bg-zinc-50 text-[11px] font-semibold text-zinc-400 transition-colors hover:border-brand hover:text-brand">
          {form[key] ? (
            <img src={form[key]} alt={label} className="h-full w-full object-contain p-2" />
          ) : (
            <>
              <ImagePlus className="h-5 w-5" />
              Upload
            </>
          )}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={(event) => {
              void pick(key, event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
        {form[key] ? (
          <button
            type="button"
            aria-label={`Remove ${label}`}
            onClick={() => set(key, "")}
            className="absolute right-1.5 top-1.5 cursor-pointer rounded-full bg-white p-1.5 text-rose-500 shadow"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        ) : null}
      </div>
    </div>
  );

  const field = (key: keyof Form, label: string, placeholder: string) => (
    <label className="block">
      <span className={labelClass}>{label}</span>
      <input
        value={form[key]}
        placeholder={placeholder}
        onChange={(event) => set(key, event.target.value)}
        className={inputClass}
      />
    </label>
  );

  return (
    <div className="space-y-5">
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Panel title="Bill format" hint="Printed on every PDF bill. Images are optional.">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {field("businessName", "Business name", "SAP Restaurant")}
            {field("address", "Address", "6, Adsul Apartment, Lane No. 7, Karve Nagar")}
            {field("contact", "Contact information", "7745868073")}
            {field("taxId", "GSTIN / tax ID (optional)", "")}
          </div>
          <div className="space-y-2 rounded-2xl bg-zinc-50 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className={labelClass}>GST and other taxes</p>
              <button
                type="button"
                onClick={() => setTaxes((rows) => [...rows, { name: "", percent: "" }])}
                className="cursor-pointer text-[11px] font-bold text-brand"
              >
                Add tax
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                ["CGST", "2.5"],
                ["SGST", "2.5"],
                ["IGST", "5"],
                ["UTGST", "2.5"],
                ["VAT", "5"],
              ].map(([name, percent]) => (
                <button
                  key={name}
                  type="button"
                  onClick={() =>
                    setTaxes((rows) =>
                      rows.some((row) => row.name.toLowerCase() === name.toLowerCase())
                        ? rows
                        : [...rows, { name, percent }],
                    )
                  }
                  className="cursor-pointer rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[10px] font-bold text-zinc-600"
                >
                  {name} {percent}%
                </button>
              ))}
            </div>
            {taxes.length === 0 ? (
              <p className="text-[11px] text-zinc-500">No tax yet. Add CGST and SGST, or any other name and rate.</p>
            ) : null}
            {taxes.map((line, index) => (
              <div key={index} className="flex gap-2">
                <input
                  value={line.name}
                  aria-label={`Tax ${index + 1} name`}
                  placeholder="CGST"
                  maxLength={24}
                  onChange={(event) =>
                    setTaxes((rows) =>
                      rows.map((row, at) => (at === index ? { ...row, name: event.target.value } : row)),
                    )
                  }
                  className={inputClass}
                />
                <input
                  value={line.percent}
                  aria-label={`Tax ${index + 1} percent`}
                  placeholder="2.5"
                  inputMode="decimal"
                  onChange={(event) =>
                    setTaxes((rows) =>
                      rows.map((row, at) =>
                        at === index ? { ...row, percent: event.target.value } : row,
                      ),
                    )
                  }
                  className={`${inputClass} w-24`}
                />
                <button
                  type="button"
                  aria-label={`Remove ${line.name || "tax"}`}
                  onClick={() => setTaxes((rows) => rows.filter((_, at) => at !== index))}
                  className="cursor-pointer rounded-xl px-2 text-rose-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            <p className="text-[11px] text-zinc-500">
              Each rate is a percent of the food total plus service charge. They are added together on the bill.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {upload("logo", "Logo")}
            {upload("signature", "Signature")}
            {upload("stamp", "Stamp")}
          </div>
          <label className="block">
            <span className={labelClass}>Terms and conditions</span>
            <textarea
              rows={4}
              maxLength={1500}
              value={form.terms}
              onChange={(event) => set("terms", event.target.value)}
              placeholder="Prices include applicable taxes. Thank you for dining with us."
              className={inputClass}
            />
          </label>
        </Panel>

        <Panel
          title="Collect payments"
          hint="Guests see this on their order page. Staff confirm each payment in Payments."
        >
          {field("upiId", "UPI ID", "restaurant@bank")}
          {field("upiName", "Payee name", "Name guests will see")}
          {upload("paymentQr", "Your payment QR (optional)")}
          <p className="rounded-xl bg-zinc-50 px-3 py-2.5 text-[11px] leading-relaxed text-zinc-500">
            With a UPI ID, the guest's QR already carries the bill amount. An uploaded QR is shown
            as it is. Keep UPI switched on under QR Settings → Payments.
          </p>
        </Panel>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-5 py-3">
        <p
          role="status"
          className={`text-xs font-semibold ${message?.ok ? "text-emerald-600" : "text-rose-600"}`}
        >
          {message?.text}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void downloadBillPdf(form, SAMPLE_ORDER, currency)}
            className="flex cursor-pointer items-center gap-1.5 rounded-full border border-zinc-200 px-4 py-2 text-xs font-bold text-zinc-700 hover:bg-zinc-50"
          >
            <Download className="h-3.5 w-3.5" /> Sample PDF
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void save()}
            className="flex cursor-pointer items-center gap-1.5 rounded-full bg-zinc-950 px-5 py-2 text-xs font-bold text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Save billing setup
          </button>
        </div>
      </div>
    </div>
  );
}
