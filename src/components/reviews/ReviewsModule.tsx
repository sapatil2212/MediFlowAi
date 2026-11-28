// ReviewsModule — the dashboard side of the Reviews module (every dashboard
// renders it for its "Reviews" tab). Sections: Overview, Businesses, QR codes,
// Campaigns, Analytics, Settings. The tenant always comes from the session on
// the server; nothing here sends a tenant id.
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BarChart3,
  Building2,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  HelpCircle,
  Loader2,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Share2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  deleteReviewBusinessServerFn,
  deleteReviewCampaignServerFn,
  deleteReviewQrCodeServerFn,
  getReviewQrImageServerFn,
  getReviewsOverviewServerFn,
  listReviewBusinessesServerFn,
  listReviewCampaignsServerFn,
  listReviewQrCodesServerFn,
  reviewBusinessFromSetupServerFn,
  saveReviewBusinessServerFn,
  saveReviewCampaignServerFn,
  createReviewQrCodeServerFn,
} from "../../lib/reviews";
import {
  GOOGLE_LINK_HELP_STEPS,
  LANGUAGE_LABELS,
  LOGO_DATA_URL_MAX,
  PLACEMENT_LABELS,
  QR_PLACEMENTS,
  REVIEW_LANGUAGES,
  SOCIAL_PLATFORMS,
  SOCIAL_PLATFORM_INFO,
  normalizeSocialLink,
  validateGoogleReviewUrl,
  type QrPlacement,
  type ReviewLanguage,
  type SocialLink,
  type SocialPlatform,
} from "../../lib/reviews-model";
import { ConfirmDialog } from "../ui/confirm-dialog";
import { REVIEW_SECTIONS, setReviewSection, useReviewSection } from "./reviews-nav";
import { SocialIcon } from "./SocialIcon";

type Business = Awaited<ReturnType<typeof listReviewBusinessesServerFn>>[number];
type QrItem = Awaited<ReturnType<typeof listReviewQrCodesServerFn>>[number];
type Campaign = Awaited<ReturnType<typeof listReviewCampaignsServerFn>>[number];

const card = "rounded-2xl border border-zinc-200 bg-white";
const input =
  "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none";
const label = "mb-1 block text-[11px] font-semibold text-zinc-600";
const btnPrimary =
  "inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer";
const btnGhost =
  "inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 cursor-pointer";

function useToast() {
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);
  const node = toast ? (
    <div
      role="status"
      className={`fixed bottom-5 right-5 z-[120] flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
        toast.kind === "ok"
          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
          : "border-red-200 bg-red-50 text-red-700"
      }`}
    >
      {toast.kind === "ok" ? (
        <CheckCircle2 className="h-4 w-4" />
      ) : (
        <AlertCircle className="h-4 w-4" />
      )}
      {toast.text}
    </div>
  ) : null;
  return {
    node,
    ok: (text: string) => setToast({ kind: "ok", text }),
    err: (e: unknown) => setToast({ kind: "err", text: (e as any)?.message || String(e) }),
  };
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

export function ReviewsModule({ canManage }: { canManage: boolean }) {
  const section = useReviewSection();
  const toast = useToast();
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const [b, c] = await Promise.all([
        listReviewBusinessesServerFn(),
        listReviewCampaignsServerFn({ data: {} }),
      ]);
      setBusinesses(b);
      setCampaigns(c);
    } catch (e) {
      toast.err(e);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const title = REVIEW_SECTIONS.find((s) => s.id === section)?.label ?? "Reviews";

  return (
    <div className="w-full space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-zinc-900">Reviews · {title}</h2>
          <p className="text-xs text-zinc-500">
            Google review QR codes and one page with all your social links.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 md:hidden">
          {REVIEW_SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setReviewSection(s.id)}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold ${
                section === s.id
                  ? "bg-zinc-900 text-white"
                  : "border border-zinc-200 bg-white text-zinc-600"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-400" />
        </div>
      ) : section === "overview" ? (
        <OverviewSection businesses={businesses} toast={toast} />
      ) : section === "businesses" ? (
        <BusinessesSection
          businesses={businesses}
          canManage={canManage}
          reload={reload}
          toast={toast}
        />
      ) : section === "qr" ? (
        <QrSection
          businesses={businesses}
          campaigns={campaigns}
          canManage={canManage}
          toast={toast}
        />
      ) : section === "campaigns" ? (
        <CampaignsSection
          businesses={businesses}
          campaigns={campaigns}
          canManage={canManage}
          reload={reload}
          toast={toast}
        />
      ) : section === "analytics" ? (
        <AnalyticsSection businesses={businesses} toast={toast} />
      ) : (
        <SettingsSection />
      )}
      {toast.node}
    </div>
  );
}

type Toast = ReturnType<typeof useToast>;

// ─── Overview ───────────────────────────────────────────────────────────────

function useOverview(days: number, businessId: string | null, toast: Toast) {
  const [data, setData] = useState<Awaited<ReturnType<typeof getReviewsOverviewServerFn>> | null>(
    null,
  );
  useEffect(() => {
    let cancelled = false;
    setData(null);
    getReviewsOverviewServerFn({ data: { days, businessId } })
      .then((d) => !cancelled && setData(d))
      .catch((e) => !cancelled && toast.err(e));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, businessId]);
  return data;
}

function OverviewSection({ businesses, toast }: { businesses: Business[]; toast: Toast }) {
  const data = useOverview(30, null, toast);
  const kpi = (k: string) => data?.totals?.[k] ?? 0;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Page opens (30 days)", value: kpi("page_view") },
          { label: "Reviews approved", value: kpi("draft_approved") },
          { label: "Google opened", value: kpi("google_opened") },
          { label: "Social clicks", value: kpi("social_opened") },
        ].map((k) => (
          <div key={k.label} className={`${card} p-4`}>
            <p className="text-[11px] font-semibold text-zinc-500">{k.label}</p>
            <p className="mt-1 text-2xl font-bold text-zinc-900">{data ? k.value : "–"}</p>
          </div>
        ))}
      </div>
      {data && (
        <p className="text-[11px] text-zinc-500">
          {data.note} Customers post on Google themselves.
        </p>
      )}

      {businesses.length === 0 ? (
        <div className={`${card} p-6 text-center`}>
          <Building2 className="mx-auto h-6 w-6 text-zinc-300" />
          <p className="mt-2 text-sm font-semibold text-zinc-800">Add your first business</p>
          <p className="mt-1 text-xs text-zinc-500">
            Add the business, paste its Google review link and your social links, then create QR
            codes.
          </p>
          <button
            type="button"
            onClick={() => setReviewSection("businesses")}
            className={`${btnPrimary} mt-4`}
          >
            <Plus className="h-3.5 w-3.5" /> Add business
          </button>
        </div>
      ) : (
        <div className={`${card} divide-y divide-zinc-100`}>
          {businesses.map((b) => (
            <div key={b.id} className="flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-zinc-900">{b.name}</p>
                <p className="text-[11px] text-zinc-500">
                  {b.googleReviewUrl ? "Google link set" : "Google link missing"} ·{" "}
                  {b.socialLinks.length} social link
                  {b.socialLinks.length === 1 ? "" : "s"}
                </p>
              </div>
              <button
                type="button"
                className={btnGhost}
                onClick={async () => {
                  await copy(b.publicUrl);
                  toast.ok("Link copied");
                }}
              >
                <Copy className="h-3.5 w-3.5" /> Copy link
              </button>
              <a href={b.publicUrl} target="_blank" rel="noopener noreferrer" className={btnGhost}>
                <ExternalLink className="h-3.5 w-3.5" /> Open page
              </a>
              <button type="button" className={btnGhost} onClick={() => setReviewSection("qr")}>
                <QrCode className="h-3.5 w-3.5" /> QR codes
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Businesses ─────────────────────────────────────────────────────────────

type BusinessForm = {
  id: string | null;
  name: string;
  category: string;
  description: string;
  address: string;
  phone: string;
  website: string;
  googleReviewUrl: string;
  logoUrl: string;
  services: string[];
  social: Partial<Record<SocialPlatform, string>>;
  defaultLanguage: ReviewLanguage;
  status: "active" | "inactive";
};

const emptyForm = (): BusinessForm => ({
  id: null,
  name: "",
  category: "",
  description: "",
  address: "",
  phone: "",
  website: "",
  googleReviewUrl: "",
  logoUrl: "",
  services: [],
  social: {},
  defaultLanguage: "en",
  status: "active",
});

const formFromBusiness = (b: Business): BusinessForm => ({
  id: b.id,
  name: b.name,
  category: b.category ?? "",
  description: b.description ?? "",
  address: b.address ?? "",
  phone: b.phone ?? "",
  website: b.website ?? "",
  googleReviewUrl: b.googleReviewUrl ?? "",
  logoUrl: b.logoUrl ?? "",
  services: b.services,
  social: Object.fromEntries(b.socialLinks.map((s) => [s.platform, s.url])),
  defaultLanguage: b.defaultLanguage,
  status: b.status,
});

function BusinessesSection({
  businesses,
  canManage,
  reload,
  toast,
}: {
  businesses: Business[];
  canManage: boolean;
  reload: () => Promise<void>;
  toast: Toast;
}) {
  const [form, setForm] = useState<BusinessForm | null>(null);
  const [deleting, setDeleting] = useState<Business | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-zinc-500">
          {businesses.length} business{businesses.length === 1 ? "" : "es"}
        </p>
        {canManage && (
          <button type="button" className={btnPrimary} onClick={() => setForm(emptyForm())}>
            <Plus className="h-3.5 w-3.5" /> Add business
          </button>
        )}
      </div>

      {businesses.length === 0 ? (
        <div className={`${card} p-8 text-center text-xs text-zinc-500`}>No businesses yet.</div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {businesses.map((b) => (
            <div key={b.id} className={`${card} p-4`}>
              <div className="flex items-start gap-3">
                {b.logoUrl ? (
                  <img
                    src={b.logoUrl}
                    alt=""
                    className="h-11 w-11 rounded-xl border border-zinc-200 object-contain"
                  />
                ) : (
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-zinc-900 text-sm font-bold text-white">
                    {b.name.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-semibold text-zinc-900">{b.name}</p>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        b.status === "active"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-zinc-100 text-zinc-500"
                      }`}
                    >
                      {b.status === "active" ? "Active" : "Inactive"}
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-zinc-500">
                    {b.category || "No category"}
                  </p>
                  <p
                    className={`mt-1 text-[11px] ${b.googleReviewUrl ? "text-zinc-600" : "font-semibold text-amber-700"}`}
                  >
                    {b.googleReviewUrl
                      ? "Google review link set"
                      : "Add the Google review link to accept reviews"}
                  </p>
                  {b.socialLinks.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {b.socialLinks.map((s) => (
                        <SocialIcon
                          key={s.platform}
                          platform={s.platform}
                          size={22}
                          className="rounded-md"
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className={btnGhost}
                  onClick={async () => {
                    await copy(b.publicUrl);
                    toast.ok("Link copied");
                  }}
                >
                  <Copy className="h-3.5 w-3.5" /> Copy link
                </button>
                {canManage && (
                  <>
                    <button
                      type="button"
                      className={btnGhost}
                      onClick={() => setForm(formFromBusiness(b))}
                    >
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      className={`${btnGhost} text-red-600`}
                      onClick={() => setDeleting(b)}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {form && (
        <BusinessFormModal
          initial={form}
          onClose={() => setForm(null)}
          onSaved={async () => {
            setForm(null);
            toast.ok("Business saved");
            await reload();
          }}
          toast={toast}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        title="Delete this business?"
        message={
          <>
            Its QR codes stop working (printed copies will show “not found”) and its campaigns are
            paused. Past analytics are kept.
          </>
        }
        confirmLabel="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await deleteReviewBusinessServerFn({ data: { id: deleting.id } });
            toast.ok("Business deleted");
            setDeleting(null);
            await reload();
          } catch (e) {
            toast.err(e);
          }
        }}
      />
    </div>
  );
}

function Modal({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-950/40 p-3 sm:p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-zinc-200 bg-white"
      >
        <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-4">
          <h3 className="text-sm font-bold text-zinc-900">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-100 bg-zinc-50/60 px-5 py-3">
          {footer}
        </div>
      </div>
    </div>
  );
}

function BusinessFormModal({
  initial,
  onClose,
  onSaved,
  toast,
}: {
  initial: BusinessForm;
  onClose: () => void;
  onSaved: () => Promise<void>;
  toast: Toast;
}) {
  const [f, setF] = useState<BusinessForm>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [prefilling, setPrefilling] = useState(false);
  const [serviceDraft, setServiceDraft] = useState("");
  const [showHelp, setShowHelp] = useState(false);
  const set = <K extends keyof BusinessForm>(k: K, v: BusinessForm[K]) =>
    setF((p) => ({ ...p, [k]: v }));

  const google = useMemo(
    () => (f.googleReviewUrl.trim() ? validateGoogleReviewUrl(f.googleReviewUrl) : null),
    [f.googleReviewUrl],
  );
  const socialResults = useMemo(() => {
    const out: Partial<Record<SocialPlatform, ReturnType<typeof normalizeSocialLink>>> = {};
    for (const p of SOCIAL_PLATFORMS) {
      const v = (f.social[p] ?? "").trim();
      if (v) out[p] = normalizeSocialLink(p, v);
    }
    return out;
  }, [f.social]);

  const prefill = async () => {
    setPrefilling(true);
    try {
      const p = await reviewBusinessFromSetupServerFn();
      setF((cur) => ({
        ...cur,
        name: cur.name || p.name,
        category: cur.category || p.category || "",
        description: cur.description || p.description || "",
        phone: cur.phone || p.phone || "",
        website: cur.website || p.website || "",
        address: cur.address || p.address || "",
        logoUrl: cur.logoUrl || p.logoUrl || "",
        services: cur.services.length ? cur.services : p.services,
        social: {
          ...Object.fromEntries(p.socialLinks.map((s: SocialLink) => [s.platform, s.url])),
          ...cur.social,
        },
      }));
      toast.ok("Filled from your business setup. Check and save.");
    } catch (e) {
      toast.err(e);
    } finally {
      setPrefilling(false);
    }
  };

  const onLogo = (file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setError("Upload a PNG, JPEG or WebP image.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result || "");
      if (url.length > LOGO_DATA_URL_MAX) {
        setError("The logo is too large. Use an image under about 240 KB.");
        return;
      }
      setError("");
      set("logoUrl", url);
    };
    reader.readAsDataURL(file);
  };

  const addService = () => {
    const v = serviceDraft.trim();
    if (!v || f.services.includes(v) || f.services.length >= 30) return;
    set("services", [...f.services, v]);
    setServiceDraft("");
  };

  const save = async () => {
    setError("");
    if (f.name.trim().length < 2) return setError("Enter the business name.");
    if (google && !google.valid) return setError(`Google review link: ${google.reason}`);
    const badSocial = Object.entries(socialResults).find(([, r]) => r && !r.ok);
    if (badSocial)
      return setError(
        `${SOCIAL_PLATFORM_INFO[badSocial[0] as SocialPlatform].label}: ${(badSocial[1] as any).error}`,
      );
    setSaving(true);
    try {
      await saveReviewBusinessServerFn({
        data: {
          id: f.id,
          name: f.name.trim(),
          category: f.category,
          description: f.description,
          address: f.address,
          phone: f.phone,
          website: f.website,
          googleReviewUrl: f.googleReviewUrl,
          logoUrl: f.logoUrl,
          services: f.services,
          socialLinks: Object.entries(socialResults)
            .filter(([, r]) => r?.ok)
            .map(([platform, r]) => ({
              platform: platform as SocialPlatform,
              url: (r as any).url,
            })),
          defaultLanguage: f.defaultLanguage,
          status: f.status,
        },
      });
      await onSaved();
    } catch (e: any) {
      setError(e?.message || "Could not save.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={f.id ? "Edit business" : "Add business"}
      onClose={onClose}
      footer={
        <>
          {error && (
            <p
              role="alert"
              className="mr-auto flex items-center gap-1 text-[11px] font-semibold text-red-600"
            >
              <AlertCircle className="h-3.5 w-3.5" /> {error}
            </p>
          )}
          <button type="button" className={btnGhost} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={btnPrimary}
            onClick={() => void save()}
            disabled={saving}
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save business
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex justify-end">
          <button
            type="button"
            className={btnGhost}
            onClick={() => void prefill()}
            disabled={prefilling}
          >
            {prefilling ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Building2 className="h-3.5 w-3.5" />
            )}
            Fill from Business Setup
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={label} htmlFor="rb-name">
              Business name *
            </label>
            <input
              id="rb-name"
              className={input}
              value={f.name}
              onChange={(e) => set("name", e.target.value)}
              maxLength={160}
            />
          </div>
          <div>
            <label className={label} htmlFor="rb-category">
              Category
            </label>
            <input
              id="rb-category"
              className={input}
              value={f.category}
              onChange={(e) => set("category", e.target.value)}
              placeholder="e.g. Dental clinic"
              maxLength={120}
            />
          </div>
          <div className="sm:col-span-2">
            <label className={label} htmlFor="rb-desc">
              Short description
            </label>
            <textarea
              id="rb-desc"
              rows={2}
              className={input}
              value={f.description}
              onChange={(e) => set("description", e.target.value)}
              maxLength={1200}
              placeholder="Gives the AI context. It is never presented as the customer's words."
            />
          </div>
          <div>
            <label className={label} htmlFor="rb-phone">
              Phone
            </label>
            <input
              id="rb-phone"
              className={input}
              value={f.phone}
              onChange={(e) => set("phone", e.target.value)}
              maxLength={40}
            />
          </div>
          <div>
            <label className={label} htmlFor="rb-website">
              Website
            </label>
            <input
              id="rb-website"
              className={input}
              value={f.website}
              onChange={(e) => set("website", e.target.value)}
              placeholder="https://www.example.com"
            />
          </div>
          <div className="sm:col-span-2">
            <label className={label} htmlFor="rb-address">
              Address
            </label>
            <input
              id="rb-address"
              className={input}
              value={f.address}
              onChange={(e) => set("address", e.target.value)}
              maxLength={500}
            />
          </div>
        </div>

        <div className="relative">
          <div className="mb-1 flex items-center gap-1.5">
            <label className="text-[11px] font-semibold text-zinc-600" htmlFor="rb-google">
              Google review link
            </label>
            <button
              type="button"
              onClick={() => setShowHelp((v) => !v)}
              aria-label="How to find this link"
              className="text-zinc-400 hover:text-zinc-700"
            >
              <HelpCircle className="h-3.5 w-3.5" />
            </button>
          </div>
          <input
            id="rb-google"
            className={`${input} ${google && !google.valid ? "border-red-300" : ""}`}
            value={f.googleReviewUrl}
            onChange={(e) => set("googleReviewUrl", e.target.value)}
            placeholder="https://g.page/r/…/review"
          />
          {google && (
            <p className={`mt-1 text-[11px] ${google.valid ? "text-emerald-700" : "text-red-600"}`}>
              {google.valid ? `Looks good · ${google.normalized}` : google.reason}
            </p>
          )}
          {showHelp && (
            <div className="absolute left-0 top-full z-10 mt-1 w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-3 text-[11px] text-zinc-600">
              <p className="mb-1 font-semibold text-zinc-800">
                How to find your Google review link
              </p>
              <ol className="list-decimal space-y-0.5 pl-4">
                {GOOGLE_LINK_HELP_STEPS.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
          <div>
            <span className={label}>Logo</span>
            <div className="flex items-center gap-3">
              {f.logoUrl ? (
                <img
                  src={f.logoUrl}
                  alt=""
                  className="h-14 w-14 rounded-xl border border-zinc-200 object-contain"
                />
              ) : (
                <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-dashed border-zinc-300 text-zinc-300">
                  <Upload className="h-5 w-5" />
                </div>
              )}
              <div className="flex flex-col gap-1">
                <label className={`${btnGhost} cursor-pointer`}>
                  <Upload className="h-3.5 w-3.5" /> Upload
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => onLogo(e.target.files?.[0])}
                  />
                </label>
                {f.logoUrl && (
                  <button
                    type="button"
                    className="text-left text-[11px] font-semibold text-zinc-500 hover:text-red-600"
                    onClick={() => set("logoUrl", "")}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor="rb-lang">
                Default language
              </label>
              <select
                id="rb-lang"
                className={input}
                value={f.defaultLanguage}
                onChange={(e) => set("defaultLanguage", e.target.value as ReviewLanguage)}
              >
                {REVIEW_LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {LANGUAGE_LABELS[l]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={label} htmlFor="rb-status">
                Status
              </label>
              <select
                id="rb-status"
                className={input}
                value={f.status}
                onChange={(e) => set("status", e.target.value as "active" | "inactive")}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive (links show “not available”)</option>
              </select>
            </div>
          </div>
        </div>

        <div>
          <span className={label}>Services (customers can tap these)</span>
          <div className="flex gap-2">
            <input
              className={input}
              value={serviceDraft}
              onChange={(e) => setServiceDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addService();
                }
              }}
              placeholder="e.g. Teeth cleaning"
              maxLength={60}
            />
            <button type="button" className={btnGhost} onClick={addService}>
              Add
            </button>
          </div>
          {f.services.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {f.services.map((s) => (
                <span
                  key={s}
                  className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-1 text-[11px] font-medium text-zinc-700"
                >
                  {s}
                  <button
                    type="button"
                    aria-label={`Remove ${s}`}
                    onClick={() =>
                      set(
                        "services",
                        f.services.filter((x) => x !== s),
                      )
                    }
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div>
          <span className={label}>Social links (a link or a handle)</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {SOCIAL_PLATFORMS.map((p) => {
              const r = socialResults[p];
              return (
                <div key={p} className="flex items-start gap-2">
                  <SocialIcon platform={p} size={32} className="mt-0.5 rounded-lg" />
                  <div className="min-w-0 flex-1">
                    <input
                      aria-label={SOCIAL_PLATFORM_INFO[p].label}
                      className={`${input} ${r && !r.ok ? "border-red-300" : ""}`}
                      value={f.social[p] ?? ""}
                      onChange={(e) => set("social", { ...f.social, [p]: e.target.value })}
                      placeholder={SOCIAL_PLATFORM_INFO[p].placeholder}
                    />
                    {r && (
                      <p
                        className={`mt-0.5 truncate text-[10px] ${r.ok ? "text-zinc-500" : "text-red-600"}`}
                      >
                        {r.ok ? r.url : r.error}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ─── QR codes ───────────────────────────────────────────────────────────────

/** Rasterises the QR SVG to a 1024 px PNG in the browser (keeps the logo). */
async function svgToPngBlob(svg: string, size = 1024): Promise<Blob> {
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error("Could not draw the QR code."));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    canvas.getContext("2d")!.drawImage(img, 0, 0, size, size);
    return await new Promise<Blob>((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error("Could not create the PNG."))), "image/png"),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

function printPoster(svg: string, businessName: string, caption: string) {
  const w = window.open("", "_blank", "width=720,height=960");
  if (!w) return;
  w.document
    .write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(businessName)} – review QR</title>
<style>body{font-family:system-ui,sans-serif;text-align:center;padding:48px;color:#18181b}
h1{font-size:28px;margin:0 0 6px}p{font-size:16px;color:#52525b;margin:0 0 28px}
.qr svg{width:360px;height:360px}.cap{margin-top:22px;font-size:15px;color:#3f3f46}</style></head>
<body onload="setTimeout(function(){window.print()},300)"><h1>${escapeHtml(businessName)}</h1>
<p>Scan to review us on Google and follow us</p><div class="qr">${svg}</div>
<div class="cap">${escapeHtml(caption)}</div></body></html>`);
  w.document.close();
}

function QrSection({
  businesses,
  campaigns,
  canManage,
  toast,
}: {
  businesses: Business[];
  campaigns: Campaign[];
  canManage: boolean;
  toast: Toast;
}) {
  const [items, setItems] = useState<QrItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterBiz, setFilterBiz] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<QrItem | null>(null);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(
        await listReviewQrCodesServerFn({ data: filterBiz ? { businessId: filterBiz } : {} }),
      );
    } catch (e) {
      toast.err(e);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterBiz]);
  useEffect(() => {
    void load();
  }, [load]);

  const bizName = (id: string) => businesses.find((b) => b.id === id)?.name ?? "—";
  const campName = (id: string | null) =>
    id ? (campaigns.find((c) => c.id === id)?.name ?? "—") : "—";

  const withImage = async (
    q: QrItem,
    action: string,
    fn: (img: { svg: string; fileBase: string; url: string }) => Promise<void> | void,
  ) => {
    setBusy(`${q.id}:${action}`);
    try {
      const img = await getReviewQrImageServerFn({ data: { id: q.id } });
      await fn(img);
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <select
          aria-label="Filter by business"
          className={`${input} max-w-xs`}
          value={filterBiz}
          onChange={(e) => setFilterBiz(e.target.value)}
        >
          <option value="">All businesses</option>
          {businesses.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        {canManage && (
          <button
            type="button"
            className={btnPrimary}
            disabled={businesses.length === 0}
            onClick={() => setCreating(true)}
          >
            <Plus className="h-3.5 w-3.5" /> Create QR code
          </button>
        )}
      </div>
      {businesses.length === 0 && (
        <p className="text-xs text-zinc-500">Add a business first, then create its QR codes.</p>
      )}

      <div className={`${card} overflow-x-auto`}>
        {loading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-zinc-400" />
          </div>
        ) : items.length === 0 ? (
          <p className="py-10 text-center text-xs text-zinc-500">No QR codes yet.</p>
        ) : (
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="border-b border-zinc-100 text-[11px] text-zinc-500">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Label</th>
                <th className="px-4 py-2.5 font-semibold">Business</th>
                <th className="px-4 py-2.5 font-semibold">Campaign</th>
                <th className="px-4 py-2.5 font-semibold">Placement</th>
                <th className="px-4 py-2.5 font-semibold text-right">Scans</th>
                <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {items.map((q) => (
                <tr key={q.id}>
                  <td className="px-4 py-3 font-semibold text-zinc-900">{q.label}</td>
                  <td className="px-4 py-3 text-zinc-600">{bizName(q.businessId)}</td>
                  <td className="px-4 py-3 text-zinc-600">{campName(q.campaignId)}</td>
                  <td className="px-4 py-3 text-zinc-600">{PLACEMENT_LABELS[q.placement]}</td>
                  <td className="px-4 py-3 text-right font-semibold text-zinc-900">{q.scans}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <button
                        type="button"
                        className={btnGhost}
                        disabled={!!busy}
                        onClick={() =>
                          void withImage(q, "png", async (img) =>
                            downloadBlob(await svgToPngBlob(img.svg), `${img.fileBase}.png`),
                          )
                        }
                      >
                        {busy === `${q.id}:png` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}{" "}
                        PNG
                      </button>
                      <button
                        type="button"
                        className={btnGhost}
                        disabled={!!busy}
                        onClick={() =>
                          void withImage(q, "svg", (img) =>
                            downloadBlob(
                              new Blob([img.svg], { type: "image/svg+xml" }),
                              `${img.fileBase}.svg`,
                            ),
                          )
                        }
                      >
                        SVG
                      </button>
                      <button
                        type="button"
                        className={btnGhost}
                        aria-label="Copy link"
                        onClick={async () => {
                          await copy(q.url);
                          toast.ok("Link copied");
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        className={btnGhost}
                        aria-label="Share"
                        onClick={async () => {
                          if (navigator.share) {
                            await navigator
                              .share({ title: bizName(q.businessId), url: q.url })
                              .catch(() => {});
                          } else {
                            await copy(q.url);
                            toast.ok("Link copied");
                          }
                        }}
                      >
                        <Share2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        className={btnGhost}
                        aria-label="Print poster"
                        disabled={!!busy}
                        onClick={() =>
                          void withImage(q, "print", (img) =>
                            printPoster(img.svg, bizName(q.businessId), q.label),
                          )
                        }
                      >
                        <Printer className="h-3.5 w-3.5" />
                      </button>
                      {canManage && (
                        <button
                          type="button"
                          className={`${btnGhost} text-red-600`}
                          aria-label="Delete"
                          onClick={() => setDeleting(q)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {creating && (
        <QrCreateModal
          businesses={businesses}
          campaigns={campaigns}
          onClose={() => setCreating(false)}
          onCreated={async () => {
            setCreating(false);
            toast.ok("QR code created");
            await load();
          }}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        title="Delete this QR code?"
        message="Printed copies of this QR code will show “not found” after it is deleted."
        confirmLabel="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await deleteReviewQrCodeServerFn({ data: { id: deleting.id } });
            setDeleting(null);
            toast.ok("QR code deleted");
            await load();
          } catch (e) {
            toast.err(e);
          }
        }}
      />
    </div>
  );
}

function QrCreateModal({
  businesses,
  campaigns,
  onClose,
  onCreated,
}: {
  businesses: Business[];
  campaigns: Campaign[];
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const [businessId, setBusinessId] = useState(businesses[0]?.id ?? "");
  const [campaignId, setCampaignId] = useState("");
  const [labelText, setLabelText] = useState("");
  const [placement, setPlacement] = useState<QrPlacement>("reception");
  const [fg, setFg] = useState("#000000");
  const [bg, setBg] = useState("#FFFFFF");
  const [includeLogo, setIncludeLogo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const business = businesses.find((b) => b.id === businessId);
  const bizCampaigns = campaigns.filter(
    (c) => c.businessId === businessId && c.status === "active",
  );

  const create = async () => {
    setError("");
    if (labelText.trim().length < 2)
      return setError("Give the QR code a label, e.g. “Reception desk”.");
    setSaving(true);
    try {
      await createReviewQrCodeServerFn({
        data: {
          businessId,
          campaignId: campaignId || null,
          label: labelText.trim(),
          placement,
          fgColor: fg,
          bgColor: bg,
          includeLogo,
        },
      });
      await onCreated();
    } catch (e: any) {
      setError(e?.message || "Could not create the QR code.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Create QR code"
      onClose={onClose}
      footer={
        <>
          {error && (
            <p
              role="alert"
              className="mr-auto flex items-center gap-1 text-[11px] font-semibold text-red-600"
            >
              <AlertCircle className="h-3.5 w-3.5" /> {error}
            </p>
          )}
          <button type="button" className={btnGhost} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={btnPrimary}
            onClick={() => void create()}
            disabled={saving || !businessId}
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Create
          </button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={label} htmlFor="rq-business">
            Business
          </label>
          <select
            id="rq-business"
            className={input}
            value={businessId}
            onChange={(e) => {
              setBusinessId(e.target.value);
              setCampaignId("");
            }}
          >
            {businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="rq-campaign">
            Campaign (optional)
          </label>
          <select
            id="rq-campaign"
            className={input}
            value={campaignId}
            onChange={(e) => setCampaignId(e.target.value)}
          >
            <option value="">No campaign</option>
            {bizCampaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="rq-label">
            Label
          </label>
          <input
            id="rq-label"
            className={input}
            value={labelText}
            onChange={(e) => setLabelText(e.target.value)}
            placeholder="e.g. Reception desk"
            maxLength={120}
          />
        </div>
        <div>
          <label className={label} htmlFor="rq-placement">
            Placement
          </label>
          <select
            id="rq-placement"
            className={input}
            value={placement}
            onChange={(e) => setPlacement(e.target.value as QrPlacement)}
          >
            {QR_PLACEMENTS.map((p) => (
              <option key={p} value={p}>
                {PLACEMENT_LABELS[p]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="rq-fg">
            QR colour
          </label>
          <div className="flex items-center gap-2">
            <input
              id="rq-fg"
              type="color"
              value={fg}
              onChange={(e) => setFg(e.target.value)}
              className="h-9 w-12 cursor-pointer rounded-lg border border-zinc-200"
            />
            <span className="text-xs text-zinc-500">{fg.toUpperCase()}</span>
          </div>
        </div>
        <div>
          <label className={label} htmlFor="rq-bg">
            Background colour
          </label>
          <div className="flex items-center gap-2">
            <input
              id="rq-bg"
              type="color"
              value={bg}
              onChange={(e) => setBg(e.target.value)}
              className="h-9 w-12 cursor-pointer rounded-lg border border-zinc-200"
            />
            <span className="text-xs text-zinc-500">{bg.toUpperCase()}</span>
          </div>
        </div>
        <label className="flex items-center gap-2 sm:col-span-2">
          <input
            type="checkbox"
            checked={includeLogo}
            onChange={(e) => setIncludeLogo(e.target.checked)}
            disabled={!business?.logoUrl}
            className="h-4 w-4 rounded border-zinc-300"
          />
          <span className="text-xs text-zinc-700">
            Put the business logo in the middle
            {!business?.logoUrl && " (upload a logo for this business first)"}
          </span>
        </label>
        <p className="text-[11px] text-zinc-500 sm:col-span-2">
          Keep strong contrast between the QR and background colours so phones can scan it.
        </p>
      </div>
    </Modal>
  );
}

// ─── Campaigns ──────────────────────────────────────────────────────────────

function CampaignsSection({
  businesses,
  campaigns,
  canManage,
  reload,
  toast,
}: {
  businesses: Business[];
  campaigns: Campaign[];
  canManage: boolean;
  reload: () => Promise<void>;
  toast: Toast;
}) {
  const [editing, setEditing] = useState<{
    id: string | null;
    businessId: string;
    name: string;
    description: string;
    status: "active" | "paused";
  } | null>(null);
  const [deleting, setDeleting] = useState<Campaign | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const bizName = (id: string) => businesses.find((b) => b.id === id)?.name ?? "—";

  const save = async () => {
    if (!editing) return;
    setError("");
    setSaving(true);
    try {
      await saveReviewCampaignServerFn({ data: editing });
      setEditing(null);
      toast.ok("Campaign saved");
      await reload();
    } catch (e: any) {
      setError(e?.message || "Could not save.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-zinc-500">
          Group QR codes to compare placements, e.g. “Reception vs Billing”.
        </p>
        {canManage && (
          <button
            type="button"
            className={btnPrimary}
            disabled={businesses.length === 0}
            onClick={() =>
              setEditing({
                id: null,
                businessId: businesses[0]?.id ?? "",
                name: "",
                description: "",
                status: "active",
              })
            }
          >
            <Plus className="h-3.5 w-3.5" /> New campaign
          </button>
        )}
      </div>
      <div className={`${card} divide-y divide-zinc-100`}>
        {campaigns.length === 0 ? (
          <p className="py-10 text-center text-xs text-zinc-500">
            No campaigns yet. Campaigns are optional.
          </p>
        ) : (
          campaigns.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-zinc-900">{c.name}</p>
                <p className="text-[11px] text-zinc-500">
                  {bizName(c.businessId)} · {c.status === "active" ? "Active" : "Paused"}
                </p>
              </div>
              {canManage && (
                <>
                  <button
                    type="button"
                    className={btnGhost}
                    onClick={() =>
                      setEditing({
                        id: c.id,
                        businessId: c.businessId,
                        name: c.name,
                        description: c.description ?? "",
                        status: c.status,
                      })
                    }
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    className={`${btnGhost} text-red-600`}
                    onClick={() => setDeleting(c)}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </button>
                </>
              )}
            </div>
          ))
        )}
      </div>

      {editing && (
        <Modal
          title={editing.id ? "Edit campaign" : "New campaign"}
          onClose={() => setEditing(null)}
          footer={
            <>
              {error && (
                <p role="alert" className="mr-auto text-[11px] font-semibold text-red-600">
                  {error}
                </p>
              )}
              <button type="button" className={btnGhost} onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={btnPrimary}
                disabled={saving}
                onClick={() => void save()}
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save
              </button>
            </>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor="rc-biz">
                Business
              </label>
              <select
                id="rc-biz"
                className={input}
                value={editing.businessId}
                disabled={!!editing.id}
                onChange={(e) => setEditing({ ...editing, businessId: e.target.value })}
              >
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={label} htmlFor="rc-status">
                Status
              </label>
              <select
                id="rc-status"
                className={input}
                value={editing.status}
                onChange={(e) =>
                  setEditing({ ...editing, status: e.target.value as "active" | "paused" })
                }
              >
                <option value="active">Active</option>
                <option value="paused">Paused (its QR codes show “not available”)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={label} htmlFor="rc-name">
                Name
              </label>
              <input
                id="rc-name"
                className={input}
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                maxLength={120}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={label} htmlFor="rc-desc">
                Description (optional)
              </label>
              <input
                id="rc-desc"
                className={input}
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                maxLength={500}
              />
            </div>
          </div>
        </Modal>
      )}
      <ConfirmDialog
        open={!!deleting}
        title="Delete this campaign?"
        message="Its QR codes are deleted too, and printed copies will show “not found”."
        confirmLabel="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await deleteReviewCampaignServerFn({ data: { id: deleting.id } });
            setDeleting(null);
            toast.ok("Campaign deleted");
            await reload();
          } catch (e) {
            toast.err(e);
          }
        }}
      />
    </div>
  );
}

// ─── Analytics (funnel; charts come in stage 2) ─────────────────────────────

function AnalyticsSection({ businesses, toast }: { businesses: Business[]; toast: Toast }) {
  const [days, setDays] = useState(30);
  const [businessId, setBusinessId] = useState("");
  const data = useOverview(days, businessId || null, toast);
  const top = Math.max(1, ...(data?.funnel ?? []).map((s) => s.visitors));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Range"
          className={`${input} max-w-[160px]`}
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          {[7, 30, 90, 365].map((d) => (
            <option key={d} value={d}>
              Last {d} days
            </option>
          ))}
        </select>
        <select
          aria-label="Business"
          className={`${input} max-w-xs`}
          value={businessId}
          onChange={(e) => setBusinessId(e.target.value)}
        >
          <option value="">All businesses</option>
          {businesses.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>
      <div className={`${card} p-5`}>
        <p className="mb-4 flex items-center gap-2 text-xs font-bold text-zinc-800">
          <BarChart3 className="h-4 w-4" /> Funnel (unique visitors)
        </p>
        {!data ? (
          <Loader2 className="h-5 w-5 animate-spin text-zinc-400" />
        ) : (
          <div className="space-y-2.5">
            {data.funnel.map((s) => (
              <div
                key={s.key}
                className="grid grid-cols-[140px_1fr_48px] items-center gap-3 text-xs"
              >
                <span className="text-zinc-600">{s.label}</span>
                <div className="h-2.5 overflow-hidden rounded-full bg-zinc-100">
                  <div
                    className="h-full rounded-full bg-zinc-900"
                    style={{ width: `${(s.visitors / top) * 100}%` }}
                  />
                </div>
                <span className="text-right font-semibold text-zinc-900">{s.visitors}</span>
              </div>
            ))}
            <p className="pt-2 text-[11px] text-zinc-500">{data.note}</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Settings ───────────────────────────────────────────────────────────────

function SettingsSection() {
  const [url, setUrl] = useState("");
  const result = url.trim() ? validateGoogleReviewUrl(url) : null;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className={`${card} p-5`}>
        <p className="mb-3 flex items-center gap-2 text-xs font-bold text-zinc-800">
          <ShieldCheck className="h-4 w-4" /> How this module stays fair
        </p>
        <ul className="list-disc space-y-1.5 pl-5 text-xs text-zinc-600">
          <li>Every rating, from 1 to 5 stars, gets the same steps and the same Google link.</li>
          <li>
            AI only rewrites what the customer said. It never invents details or turns a low rating
            into praise.
          </li>
          <li>
            Nothing is posted for the customer. They copy their text and post it on Google
            themselves.
          </li>
          <li>“I posted it” is reported by the customer and is not verified.</li>
          <li>Links only open Google review pages and each platform’s own site.</li>
        </ul>
      </div>
      <div className={`${card} p-5`}>
        <p className="mb-3 text-xs font-bold text-zinc-800">Google link checker</p>
        <input
          className={input}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Paste a Google review link to check it"
        />
        {result && (
          <p className={`mt-2 text-[11px] ${result.valid ? "text-emerald-700" : "text-red-600"}`}>
            {result.valid ? `Valid · ${result.normalized}` : result.reason}
          </p>
        )}
        <ol className="mt-3 list-decimal space-y-0.5 pl-4 text-[11px] text-zinc-500">
          {GOOGLE_LINK_HELP_STEPS.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export default ReviewsModule;
