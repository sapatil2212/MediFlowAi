// ─────────────────────────────────────────────────────────────────────────────
// RestaurantProfilePanel.tsx — the `Restaurant Profile` Settings sub-tab
// (Req 2.1-2.24).
//
// This panel is ALWAYS reachable for any account that reached Settings (Req
// 2.1). It carries four concerns, each mapped to the approved requirements:
//
//   1. Booking portal (Req 2.2-2.4): the exact Booking_Portal_Link is rendered
//      as selectable text, copied to the clipboard on demand with a cleanup-safe
//      two-second confirmation, and encoded into a scannable QR code. The link
//      is built ONCE from the browser origin plus the server-provided
//      `/book/{tenantId}` path, and the SAME exact string feeds the selectable
//      text, the clipboard, and the QR encoder — never a retyped literal.
//
//   2. Tenant profile (Req 2.5-2.9): the eleven stored fields render editable
//      when `restaurant_config` resolves `operate`, and read-only with a
//      view-only message and NO save control otherwise.
//
//   3. Profile photo (Req 2.10-2.12): an `operate` account may upload a
//      JPEG/PNG/WEBP photo of at most 5 MB; a rejected upload shows the exact
//      size/format message and retains the stored photo. The server performs the
//      authoritative validation and returns the outcome.
//
//   4. Account security (Req 2.13-2.24): the email-change (verification code +
//      resend timing) and password-change controls are rendered for EVERY
//      account independent of config permission.
//
// Every server interaction is an injected callback with a production default, so
// the DOM suite drives request/response timing exactly like
// `book.$tenantId.restaurant.test.tsx` does for the public booking form.
// ─────────────────────────────────────────────────────────────────────────────
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  QrCode,
  Upload,
  User,
  X,
} from "lucide-react";
import QRCode from "qrcode";
import {
  changeOwnPasswordServerFn,
  confirmAccountEmailChangeServerFn,
  getRestaurantProfileServerFn,
  requestAccountEmailChangeServerFn,
  resendAccountEmailChangeServerFn,
  saveRestaurantProfileServerFn,
  uploadRestaurantProfilePhotoServerFn,
  type AccountEmailChangeConfirmResult,
  type AccountEmailChangeRequestResult,
  type AccountPasswordChangeResult,
  type RestaurantProfilePhotoResult,
  type RestaurantProfileView,
} from "../../lib/restaurant-settings";
import type {
  RestaurantProfile,
  RestaurantProfileInput,
} from "../../lib/restaurant-settings-model";
import { cn } from "../../lib/utils";
import { imageToDataUrl } from "./floor/files";

// ─────────────────────────────────────────────────────────────────────────────
// Injectable callback contracts. Each mirrors the matching `createServerFn`
// signature so the production server functions drop in as the default and a
// fake drops in for the DOM suite.
// ─────────────────────────────────────────────────────────────────────────────

export type FetchRestaurantProfile = (opts?: {
  data?: { requestedLocationId?: string | null };
}) => Promise<RestaurantProfileView>;

export type SaveRestaurantProfile = (opts: {
  data: { profile: RestaurantProfileInput; requestedLocationId?: string | null };
}) => Promise<RestaurantProfileView>;

export type UploadRestaurantProfilePhoto = (opts: {
  data: { dataUrl: string; requestedLocationId?: string | null };
}) => Promise<RestaurantProfilePhotoResult>;

export type RequestAccountEmailChange = (opts: {
  data: { email: string; requestedLocationId?: string | null };
}) => Promise<AccountEmailChangeRequestResult>;

export type ResendAccountEmailChange = (opts?: {
  data?: { requestedLocationId?: string | null };
}) => Promise<AccountEmailChangeRequestResult>;

export type ConfirmAccountEmailChange = (opts: {
  data: { email: string; code: string; requestedLocationId?: string | null };
}) => Promise<AccountEmailChangeConfirmResult>;

export type ChangeOwnPassword = (opts: {
  data: {
    currentPassword: string;
    newPassword: string;
    confirmation: string;
    requestedLocationId?: string | null;
  };
}) => Promise<AccountPasswordChangeResult>;

/** Encodes the exact booking link into a scannable image data URL. */
export type GenerateQrDataUrl = (link: string) => Promise<string>;

/** Reads a selected file into a `data:<mime>;base64,...` URL for upload. */
export type ReadFileAsDataUrl = (file: File) => Promise<string>;

// ─────────────────────────────────────────────────────────────────────────────
// Field inventory (Req 2.5). The order is stable so the read-only and editable
// renders show the same eleven fields in the same places.
// ─────────────────────────────────────────────────────────────────────────────

const PROFILE_FIELDS: ReadonlyArray<{
  key: keyof RestaurantProfile;
  label: string;
  multiline?: boolean;
  type?: string;
}> = [
  { key: "restaurantName", label: "Restaurant name" },
  { key: "ownerOrManagerName", label: "Owner or manager name" },
  { key: "accountPhone", label: "Account phone" },
  { key: "teamSize", label: "Team size" },
  { key: "publicEmail", label: "Public email", type: "email" },
  { key: "contactNumber", label: "Contact number" },
  { key: "whatsappNumber", label: "WhatsApp number" },
  { key: "landline", label: "Landline" },
  { key: "address", label: "Address", multiline: true },
  { key: "cuisineOrServices", label: "Cuisine or services" },
  { key: "description", label: "Description", multiline: true },
];

/** The three image MIME types the profile photo control offers and accepts. */
const ACCEPTED_PHOTO_TYPES = "image/jpeg,image/png,image/webp";

const inputClass =
  "mt-1 block w-full rounded-2xl border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-zinc-800 focus:border-brand focus:outline-none transition-all disabled:bg-zinc-50 disabled:text-zinc-500";
const labelClass = "text-[10px] font-bold uppercase tracking-wider text-zinc-400 pl-1";
const cardClass = "rounded-2xl border border-zinc-200 bg-white p-5";
const sectionHeadingClass =
  "flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-zinc-400";

/** The clipboard-copied confirmation window (Req 2.4). */
export const COPY_CONFIRMATION_MS = 2000;

function errorText(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return message.trim() || fallback;
}

/** Default browser origin; overridable so the DOM suite pins a known origin. */
function browserOrigin(): string {
  return typeof window !== "undefined" ? window.location.origin : "";
}

const defaultGenerateQrDataUrl: GenerateQrDataUrl = (link) =>
  QRCode.toDataURL(link, { width: 160, margin: 1 });

const defaultReadFileAsDataUrl: ReadFileAsDataUrl = (file) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the selected file"));
    reader.readAsDataURL(file);
  });

export interface RestaurantProfilePanelProps {
  /** Owner-selected branch scope; forwarded verbatim to every server call. */
  requestedLocationId?: string | null;
  /** Browser origin used to build the exact booking link; defaults to the window. */
  origin?: string;
  fetchProfile?: FetchRestaurantProfile;
  saveProfile?: SaveRestaurantProfile;
  uploadPhoto?: UploadRestaurantProfilePhoto;
  requestEmailChange?: RequestAccountEmailChange;
  resendEmailChange?: ResendAccountEmailChange;
  confirmEmailChange?: ConfirmAccountEmailChange;
  changePassword?: ChangeOwnPassword;
  generateQrDataUrl?: GenerateQrDataUrl;
  readFileAsDataUrl?: ReadFileAsDataUrl;
  /** Stores the same picture on bills and the guest page. Omitted in tests. */
  saveLogo?: (logo: string) => Promise<{ ok: boolean; error?: string }>;
  /** Clears the shown photo and the bill logo. Omitted in tests. */
  clearLogo?: () => Promise<{ ok: boolean; error?: string }>;
}

export function RestaurantProfilePanel({
  requestedLocationId = null,
  origin,
  fetchProfile = getRestaurantProfileServerFn as unknown as FetchRestaurantProfile,
  saveProfile = saveRestaurantProfileServerFn as unknown as SaveRestaurantProfile,
  uploadPhoto = uploadRestaurantProfilePhotoServerFn as unknown as UploadRestaurantProfilePhoto,
  requestEmailChange = requestAccountEmailChangeServerFn as unknown as RequestAccountEmailChange,
  resendEmailChange = resendAccountEmailChangeServerFn as unknown as ResendAccountEmailChange,
  confirmEmailChange = confirmAccountEmailChangeServerFn as unknown as ConfirmAccountEmailChange,
  changePassword = changeOwnPasswordServerFn as unknown as ChangeOwnPassword,
  generateQrDataUrl = defaultGenerateQrDataUrl,
  readFileAsDataUrl = defaultReadFileAsDataUrl,
  saveLogo,
  clearLogo,
}: RestaurantProfilePanelProps) {
  const [view, setView] = useState<RestaurantProfileView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetchProfile({ data: { requestedLocationId } });
      setView(res);
    } catch (err) {
      setLoadError(errorText(err, "Could not load the restaurant profile"));
    } finally {
      setLoading(false);
    }
  }, [fetchProfile, requestedLocationId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="flex justify-center py-12" role="status" aria-live="polite">
        <Loader2 className="h-5 w-5 animate-spin text-zinc-300" />
        <span className="sr-only">Loading the restaurant profile</span>
      </div>
    );
  }

  if (loadError || !view) {
    return (
      <div
        role="alert"
        className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-700"
      >
        <AlertCircle className="h-4 w-4" /> {loadError ?? "Could not load the restaurant profile"}
      </div>
    );
  }

  const resolvedOrigin = origin ?? browserOrigin();
  // The one exact Booking_Portal_Link — origin + server path. Everything the
  // panel copies, renders, and encodes uses THIS string (Req 2.2-2.4).
  const bookingLink = `${resolvedOrigin}${view.bookingPath}`;

  return (
    <div className="space-y-6">
      <BookingPortalSection bookingLink={bookingLink} generateQrDataUrl={generateQrDataUrl} />

      <hr className="border-zinc-105" />

      <ProfilePhotoSection
        view={view}
        requestedLocationId={requestedLocationId}
        uploadPhoto={uploadPhoto}
        readFileAsDataUrl={readFileAsDataUrl}
        saveLogo={saveLogo}
        clearLogo={clearLogo}
        onPhotoChange={(photo) => setView((v) => (v ? { ...v, profilePhoto: photo } : v))}
      />

      <hr className="border-zinc-105" />

      <ProfileFieldsSection
        view={view}
        requestedLocationId={requestedLocationId}
        saveProfile={saveProfile}
        onSaved={(next) => setView(next)}
      />

      <hr className="border-zinc-105" />

      <AccountSecuritySection
        view={view}
        requestedLocationId={requestedLocationId}
        requestEmailChange={requestEmailChange}
        resendEmailChange={resendEmailChange}
        confirmEmailChange={confirmEmailChange}
        changePassword={changePassword}
        onEmailChanged={(email) => setView((v) => (v ? { ...v, accountEmail: email } : v))}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Booking portal (Req 2.2-2.4)
// ─────────────────────────────────────────────────────────────────────────────

function BookingPortalSection({
  bookingLink,
  generateQrDataUrl,
}: {
  bookingLink: string;
  generateQrDataUrl: GenerateQrDataUrl;
}) {
  const [copied, setCopied] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState(false);
  // Cleanup-safe copied timer: the handle is cleared on unmount and before a
  // fresh copy, so a late timeout can never touch an unmounted component (Req 2.4).
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  // The QR encodes exactly the same link as the selectable text and clipboard.
  useEffect(() => {
    let cancelled = false;
    setQrError(false);
    generateQrDataUrl(bookingLink)
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [bookingLink, generateQrDataUrl]);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard?.writeText(bookingLink);
    } catch {
      // Clipboard permission failures still flash the confirmation so the user
      // is not left without feedback; the link stays selectable to copy by hand.
    }
    setCopied(true);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), COPY_CONFIRMATION_MS);
  }, [bookingLink]);

  const downloadQr = useCallback(
    async (kind: "png" | "jpeg" | "svg" | "vector" | "pdf") => {
      const save = (blob: Blob, name: string) => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = name;
        link.click();
        URL.revokeObjectURL(link.href);
      };
      if (kind === "svg" || kind === "vector") {
        const svg = await QRCode.toString(bookingLink, { type: "svg", margin: 1, width: 512 });
        save(
          new Blob([svg], { type: "image/svg+xml" }),
          kind === "vector" ? "booking-qr-vector.svg" : "booking-qr.svg",
        );
        return;
      }
      if (!qrDataUrl) return;
      if (kind === "png") {
        save(await (await fetch(qrDataUrl)).blob(), "booking-qr.png");
        return;
      }
      if (kind === "jpeg") {
        const img = new Image();
        img.src = qrDataUrl;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.92),
        );
        if (blob) save(blob, "booking-qr.jpg");
        return;
      }
      const { jsPDF } = await import("jspdf");
      const doc = new jsPDF({ unit: "mm", format: "a6" });
      doc.addImage(qrDataUrl, "PNG", 18, 18, 70, 70);
      doc.save("booking-qr.pdf");
    },
    [bookingLink, qrDataUrl],
  );

  return (
    <section className="space-y-3" aria-labelledby="booking-portal-heading">
      <div className={sectionHeadingClass}>
        <Building2 className="h-4 w-4 text-brand" />
        <h4 id="booking-portal-heading">Booking portal</h4>
      </div>

      <div className="grid grid-cols-2 gap-3 rounded-2xl border border-zinc-150 bg-zinc-50 p-3">
        <div className="col-span-2 space-y-1.5">
          <span className={labelClass}>Booking form URL</span>
          <div className="flex gap-2">
            <input
              type="text"
              aria-label="Booking portal link"
              data-testid="booking-portal-link"
              value={bookingLink}
              readOnly
              className="w-full select-all rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-zinc-750 focus:outline-none"
            />
            <button
              type="button"
              onClick={copy}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-zinc-950 px-3 py-1.5 text-[11px] font-semibold text-white transition-all hover:bg-zinc-850 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" /> Copy link
                </>
              )}
            </button>
          </div>
          <span role="status" aria-live="polite" className="sr-only">
            {copied ? "Booking link copied to clipboard" : ""}
          </span>
        </div>

        <div className="flex items-center justify-center rounded-xl border border-zinc-200 bg-white p-2">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="Booking portal QR code"
              data-testid="booking-portal-qr"
              className="h-16 w-16 object-contain"
            />
          ) : qrError ? (
            <div
              className="flex h-16 w-16 items-center justify-center text-center text-[10px] font-semibold text-zinc-400"
              role="img"
              aria-label="Booking portal QR code unavailable"
            >
              QR unavailable
            </div>
          ) : (
            <div className="flex h-16 w-16 items-center justify-center" aria-hidden="true">
              <QrCode className="h-6 w-6 text-zinc-300" />
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 content-center gap-1.5">
          {(
            [
              ["png", "PNG"],
              ["jpeg", "JPEG"],
              ["svg", "SVG"],
              ["vector", "Vector"],
              ["pdf", "PDF"],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              disabled={!qrDataUrl && kind !== "svg" && kind !== "vector"}
              onClick={() => void downloadQr(kind)}
              className="cursor-pointer rounded-full border border-zinc-200 bg-white px-2 py-1 text-[10px] font-bold text-zinc-700 hover:border-brand/30 disabled:opacity-40"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Profile photo (Req 2.10-2.12)
//
// The upload control is present only for an `operate` account. The server
// validates decoded bytes and MIME and returns the outcome: `uploaded` swaps in
// the new URL, while `invalid`/`upload_failed` show the returned message and
// leave the stored photo unchanged.
// ─────────────────────────────────────────────────────────────────────────────

function ProfilePhotoSection({
  view,
  requestedLocationId,
  uploadPhoto,
  readFileAsDataUrl,
  saveLogo,
  clearLogo,
  onPhotoChange,
}: {
  view: RestaurantProfileView;
  requestedLocationId: string | null;
  uploadPhoto: UploadRestaurantProfilePhoto;
  readFileAsDataUrl: ReadFileAsDataUrl;
  saveLogo?: (logo: string) => Promise<{ ok: boolean; error?: string }>;
  clearLogo?: () => Promise<{ ok: boolean; error?: string }>;
  onPhotoChange: (photo: string | null) => void;
}) {
  const canUpload = view.capability.canUploadProfilePhoto;
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const onFile = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      setError(null);
      setSuccess(null);
      setUploading(true);
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const result = await uploadPhoto({ data: { dataUrl, requestedLocationId } });
        if (result.status === "uploaded") {
          onPhotoChange(result.profilePhoto);
          if (saveLogo) {
            const logo = await imageToDataUrl(file, 600, "image/png");
            const saved = await saveLogo(logo);
            if (!saved.ok) {
              setError(saved.error ?? "The logo could not be saved on bills");
              return;
            }
            window.dispatchEvent(new Event("bmt-restaurant-logo"));
          }
          setSuccess("Restaurant logo updated");
        } else {
          // Rejected upload: show the exact size/format message and keep the
          // stored photo unchanged (Req 2.12).
          setError(result.message ?? "The profile photo could not be uploaded");
        }
      } catch (err) {
        setError(errorText(err, "The profile photo could not be uploaded"));
      } finally {
        setUploading(false);
        if (inputRef.current) inputRef.current.value = "";
      }
    },
    [onPhotoChange, readFileAsDataUrl, requestedLocationId, saveLogo, uploadPhoto],
  );

  const removeLogo = useCallback(async () => {
    if (!clearLogo) {
      setError("The logo could not be removed");
      setConfirmRemove(false);
      return;
    }
    setError(null);
    setSuccess(null);
    setUploading(true);
    try {
      const saved = await clearLogo();
      if (!saved.ok) {
        setError(saved.error ?? "The logo could not be removed");
        return;
      }
      onPhotoChange(null);
      setSuccess("Restaurant logo removed");
    } catch (err) {
      setError(errorText(err, "The logo could not be removed"));
    } finally {
      setUploading(false);
      setConfirmRemove(false);
    }
  }, [clearLogo, onPhotoChange]);

  return (
    <section className="space-y-3" aria-labelledby="profile-photo-heading">
      <div className={sectionHeadingClass}>
        <User className="h-4 w-4 text-brand" />
        <h4 id="profile-photo-heading">Restaurant logo</h4>
      </div>

      <div className="flex items-center gap-5">
        <div className="relative shrink-0">
          <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full border-2 border-zinc-200 bg-zinc-100">
            {view.profilePhoto ? (
              <img
                src={view.profilePhoto}
                alt="Restaurant logo"
                data-testid="profile-photo"
                className="h-full w-full object-cover"
              />
            ) : (
              <User className="h-8 w-8 text-zinc-300" aria-hidden="true" />
            )}
          </div>
          {canUpload && view.profilePhoto ? (
            <button
              type="button"
              aria-label="Remove restaurant logo"
              disabled={uploading}
              onClick={() => setConfirmRemove(true)}
              className="absolute -right-1 -top-1 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-white text-rose-600 shadow"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        {canUpload ? (
          <div className="space-y-2">
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPTED_PHOTO_TYPES}
              aria-label="Upload restaurant logo"
              data-testid="profile-photo-input"
              disabled={uploading}
              onChange={(e) => void onFile(e.target.files?.[0])}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 px-4 py-2 text-[11px] font-bold text-white transition-all hover:bg-zinc-850 disabled:opacity-50 cursor-pointer"
            >
              {uploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              Upload logo
            </button>
            <p className="text-[10px] font-semibold text-zinc-400">
              JPEG, PNG, or WEBP · up to 5 MB. Used on bills, the guest page, and this dashboard.
            </p>
          </div>
        ) : (
          <p className="text-[11px] font-semibold text-zinc-400">
            Your role can view but not change the restaurant logo.
          </p>
        )}
      </div>

      <div aria-live="polite" role="status">
        {error && (
          <p className="flex items-center gap-1 text-[11px] font-bold text-rose-600" role="alert">
            <AlertCircle className="h-3.5 w-3.5" /> {error}
          </p>
        )}
        {success && (
          <p className="flex items-center gap-1 text-[11px] font-bold text-emerald-600">
            <CheckCircle2 className="h-3.5 w-3.5" /> {success}
          </p>
        )}
      </div>
      {confirmRemove ? (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-zinc-950/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="remove-logo-title"
            className="w-full max-w-sm rounded-3xl bg-white p-5"
          >
            <h3 id="remove-logo-title" className="text-sm font-bold text-zinc-800">
              Remove the restaurant logo?
            </h3>
            <p className="mt-1 text-[11px] text-zinc-500">
              It will come off bills, the guest page, and this dashboard.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRemove(false)}
                className="cursor-pointer rounded-full px-4 py-2 text-xs font-bold text-zinc-500 hover:bg-zinc-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => void removeLogo()}
                className="cursor-pointer rounded-full bg-rose-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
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

// ─────────────────────────────────────────────────────────────────────────────
// Tenant profile fields (Req 2.5-2.9)
//
// Editable with a save control only when `restaurant_config` resolves `operate`
// (`canSave`). Under `view_only`/`none` the same eleven fields render read-only
// with the view-only message and NO save control.
// ─────────────────────────────────────────────────────────────────────────────

function ProfileFieldsSection({
  view,
  requestedLocationId,
  saveProfile,
  onSaved,
}: {
  view: RestaurantProfileView;
  requestedLocationId: string | null;
  saveProfile: SaveRestaurantProfile;
  onSaved: (next: RestaurantProfileView) => void;
}) {
  const editable = view.capability.canEditProfile && view.canSave;
  const [draft, setDraft] = useState<RestaurantProfile>(view.profile);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Keep the draft in step with a fresh server view (e.g. after a branch change).
  useEffect(() => {
    setDraft(view.profile);
  }, [view.profile]);

  const update = (key: keyof RestaurantProfile, value: string) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setSuccess(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable) return;
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      const next = await saveProfile({
        data: { profile: draft as RestaurantProfileInput, requestedLocationId },
      });
      onSaved(next);
      setDraft(next.profile);
      setSuccess("Restaurant details saved");
    } catch (err) {
      setError(errorText(err, "Could not save the restaurant details"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="space-y-4" onSubmit={submit} aria-labelledby="profile-fields-heading">
      <div className="flex items-center justify-between">
        <div className={sectionHeadingClass}>
          <Building2 className="h-4 w-4 text-brand" />
          <h4 id="profile-fields-heading">Restaurant details{!editable && " · view only"}</h4>
        </div>
      </div>

      {/* Req 2.9 — the view-only message when the role can view but not change. */}
      {view.capability.viewOnlyMessage && (
        <p
          data-testid="profile-view-only-message"
          className="flex items-center gap-1.5 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-700"
        >
          <Lock className="h-3.5 w-3.5" /> {view.capability.viewOnlyMessage}
        </p>
      )}

      <div className={cn(cardClass, "grid grid-cols-1 gap-4 sm:grid-cols-2")}>
        {PROFILE_FIELDS.map((field) => {
          const value = draft[field.key] ?? "";
          const inputId = `profile-${field.key}`;
          return (
            <label
              key={field.key}
              htmlFor={inputId}
              className={cn("block", field.multiline && "sm:col-span-2")}
            >
              <span className={labelClass}>{field.label}</span>
              {field.multiline ? (
                <textarea
                  id={inputId}
                  value={value}
                  readOnly={!editable}
                  disabled={!editable}
                  rows={3}
                  onChange={(e) => update(field.key, e.target.value)}
                  className={cn(inputClass, "resize-y")}
                />
              ) : (
                <input
                  id={inputId}
                  type={field.type ?? "text"}
                  value={value}
                  readOnly={!editable}
                  disabled={!editable}
                  onChange={(e) => update(field.key, e.target.value)}
                  className={inputClass}
                />
              )}
            </label>
          );
        })}
      </div>

      <div aria-live="polite" role="status">
        {error && (
          <p className="flex items-center gap-1 text-[11px] font-bold text-rose-600" role="alert">
            <AlertCircle className="h-3.5 w-3.5" /> {error}
          </p>
        )}
        {success && (
          <p className="flex items-center gap-1 text-[11px] font-bold text-emerald-600">
            <CheckCircle2 className="h-3.5 w-3.5" /> {success}
          </p>
        )}
      </div>

      {/* No save control at all unless config resolves `operate` (Req 2.9). */}
      {editable && (
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 px-5 py-2 text-[11px] font-bold text-white transition-all hover:bg-zinc-850 disabled:opacity-50 cursor-pointer"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save restaurant details
          </button>
        </div>
      )}
    </form>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Account security (Req 2.13-2.24)
//
// Always rendered, independent of config permission. Email change issues a
// verification code (Req 2.14-2.20) with a resend control that becomes usable
// 60 seconds after a send (Req 2.16); password change verifies the current
// password and enforces the length/confirmation rules (Req 2.21-2.24).
// ─────────────────────────────────────────────────────────────────────────────

function AccountSecuritySection({
  view,
  requestedLocationId,
  requestEmailChange,
  resendEmailChange,
  confirmEmailChange,
  changePassword,
  onEmailChanged,
}: {
  view: RestaurantProfileView;
  requestedLocationId: string | null;
  requestEmailChange: RequestAccountEmailChange;
  resendEmailChange: ResendAccountEmailChange;
  confirmEmailChange: ConfirmAccountEmailChange;
  changePassword: ChangeOwnPassword;
  onEmailChanged: (email: string) => void;
}) {
  return (
    <section className="space-y-5" aria-labelledby="account-security-heading">
      <div className={sectionHeadingClass}>
        <Lock className="h-4 w-4 text-brand" />
        <h4 id="account-security-heading">Account security</h4>
      </div>

      <EmailChangeForm
        currentEmail={view.accountEmail}
        requestedLocationId={requestedLocationId}
        requestEmailChange={requestEmailChange}
        resendEmailChange={resendEmailChange}
        confirmEmailChange={confirmEmailChange}
        onEmailChanged={onEmailChanged}
      />

      <PasswordChangeForm
        requestedLocationId={requestedLocationId}
        changePassword={changePassword}
      />
    </section>
  );
}

function EmailChangeForm({
  currentEmail,
  requestedLocationId,
  requestEmailChange,
  resendEmailChange,
  confirmEmailChange,
  onEmailChanged,
}: {
  currentEmail: string;
  requestedLocationId: string | null;
  requestEmailChange: RequestAccountEmailChange;
  resendEmailChange: ResendAccountEmailChange;
  confirmEmailChange: ConfirmAccountEmailChange;
  onEmailChanged: (email: string) => void;
}) {
  const [emailInput, setEmailInput] = useState("");
  const [pendingTarget, setPendingTarget] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState("");
  const [requesting, setRequesting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [resendAvailableAtMs, setResendAvailableAtMs] = useState<number | null>(null);
  const [resendRemaining, setResendRemaining] = useState(0);

  // Cleanup-safe resend countdown: recomputes each second while a code is
  // pending, and clears itself on unmount or once the boundary passes (Req 2.16).
  useEffect(() => {
    if (resendAvailableAtMs === null) {
      setResendRemaining(0);
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((resendAvailableAtMs - Date.now()) / 1000));
      setResendRemaining(remaining);
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [resendAvailableAtMs]);

  const applyRequestResult = (result: AccountEmailChangeRequestResult, target: string) => {
    if (result.status === "code_sent") {
      setPendingTarget(result.targetEmail ?? target);
      setResendAvailableAtMs(result.resendAvailableAtMs);
      setNotice(`Verification code sent to ${result.targetEmail ?? target}`);
      setError(null);
    } else {
      // email_current, email_in_use, resend_too_soon, no_pending — no code sent.
      setError(result.message ?? "The verification code could not be sent");
      setNotice(null);
      if (result.resendAvailableAtMs !== null) setResendAvailableAtMs(result.resendAvailableAtMs);
    }
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSuccess(null);
    setRequesting(true);
    try {
      const target = emailInput.trim();
      const result = await requestEmailChange({ data: { email: target, requestedLocationId } });
      applyRequestResult(result, target);
    } catch (err) {
      setError(errorText(err, "The verification code could not be sent"));
    } finally {
      setRequesting(false);
    }
  };

  const resend = async () => {
    if (resendRemaining > 0) return;
    setError(null);
    setNotice(null);
    setRequesting(true);
    try {
      const result = await resendEmailChange({ data: { requestedLocationId } });
      applyRequestResult(result, pendingTarget ?? "");
    } catch (err) {
      setError(errorText(err, "The verification code could not be resent"));
    } finally {
      setRequesting(false);
    }
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingTarget) return;
    setError(null);
    setNotice(null);
    setSuccess(null);
    setConfirming(true);
    try {
      const result = await confirmEmailChange({
        data: { email: pendingTarget, code: codeInput.trim(), requestedLocationId },
      });
      if (result.status === "updated") {
        onEmailChanged(result.email);
        setSuccess(`Account email changed to ${result.email}`);
        setPendingTarget(null);
        setEmailInput("");
        setCodeInput("");
        setResendAvailableAtMs(null);
      } else {
        // invalid_code, email_in_use, not_found — the stored email is unchanged.
        setError(result.message ?? "The verification code is invalid or expired");
      }
    } catch (err) {
      setError(errorText(err, "The verification code is invalid or expired"));
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className={cn(cardClass, "space-y-4")}>
      <div className="flex items-center gap-2">
        <Mail className="h-3.5 w-3.5 text-zinc-500" />
        <h5 className="text-xs font-bold text-zinc-850">Login email</h5>
      </div>
      <p className="text-[11px] font-semibold text-zinc-500">
        Current: <span data-testid="account-email">{currentEmail || "—"}</span>
      </p>

      <form className="space-y-3" onSubmit={send}>
        <label htmlFor="account-new-email" className="block">
          <span className={labelClass}>New email address</span>
          <input
            id="account-new-email"
            type="email"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            placeholder="priya.nair@example.com"
            className={inputClass}
          />
        </label>
        <button
          type="submit"
          disabled={requesting || emailInput.trim().length === 0}
          className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 px-4 py-2 text-[11px] font-bold text-white transition-all hover:bg-zinc-850 disabled:opacity-50 cursor-pointer"
        >
          {requesting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Send verification code
        </button>
      </form>

      {pendingTarget && (
        <form className="space-y-3 border-t border-zinc-100 pt-3" onSubmit={confirm}>
          <label htmlFor="account-email-code" className="block">
            <span className={labelClass}>Verification code</span>
            <input
              id="account-email-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="4-digit code"
              className={inputClass}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={confirming || codeInput.trim().length === 0}
              className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 px-4 py-2 text-[11px] font-bold text-white transition-all hover:bg-zinc-850 disabled:opacity-50 cursor-pointer"
            >
              {confirming && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Confirm new email
            </button>
            <button
              type="button"
              onClick={resend}
              disabled={requesting || resendRemaining > 0}
              data-testid="resend-code"
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-4 py-2 text-[11px] font-bold text-zinc-600 transition-all hover:bg-zinc-50 disabled:opacity-50 cursor-pointer"
            >
              {resendRemaining > 0 ? `Resend in ${resendRemaining}s` : "Resend code"}
            </button>
          </div>
        </form>
      )}

      <div aria-live="polite" role="status">
        {notice && <p className="text-[11px] font-semibold text-zinc-500">{notice}</p>}
        {error && (
          <p className="flex items-center gap-1 text-[11px] font-bold text-rose-600" role="alert">
            <AlertCircle className="h-3.5 w-3.5" /> {error}
          </p>
        )}
        {success && (
          <p className="flex items-center gap-1 text-[11px] font-bold text-emerald-600">
            <CheckCircle2 className="h-3.5 w-3.5" /> {success}
          </p>
        )}
      </div>
    </div>
  );
}

function PasswordChangeForm({
  requestedLocationId,
  changePassword,
}: {
  requestedLocationId: string | null;
  changePassword: ChangeOwnPassword;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setFieldErrors({});
    setSubmitting(true);
    try {
      const result = await changePassword({
        data: { currentPassword, newPassword, confirmation, requestedLocationId },
      });
      if (result.status === "updated") {
        setSuccess("Password changed");
        setCurrentPassword("");
        setNewPassword("");
        setConfirmation("");
      } else {
        const map: Record<string, string> = {};
        for (const fe of result.fieldErrors) if (!map[fe.field]) map[fe.field] = fe.message;
        setFieldErrors(map);
        // A non-field failure (or a summary) still surfaces the message.
        if (result.fieldErrors.length === 0 && result.message) setError(result.message);
      }
    } catch (err) {
      setError(errorText(err, "Could not change the password"));
    } finally {
      setSubmitting(false);
    }
  };

  const fields: ReadonlyArray<{
    key: "currentPassword" | "newPassword" | "confirmation";
    label: string;
    value: string;
    set: (v: string) => void;
  }> = [
    {
      key: "currentPassword",
      label: "Current password",
      value: currentPassword,
      set: setCurrentPassword,
    },
    { key: "newPassword", label: "New password", value: newPassword, set: setNewPassword },
    {
      key: "confirmation",
      label: "Confirm new password",
      value: confirmation,
      set: setConfirmation,
    },
  ];

  return (
    <form className={cn(cardClass, "space-y-4")} onSubmit={submit}>
      <div className="flex items-center gap-2">
        <KeyRound className="h-3.5 w-3.5 text-zinc-500" />
        <h5 className="text-xs font-bold text-zinc-850">Password</h5>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {fields.map((field) => {
          const inputId = `account-${field.key}`;
          const message = fieldErrors[field.key];
          return (
            <label key={field.key} htmlFor={inputId} className="block">
              <span className={labelClass}>{field.label}</span>
              <input
                id={inputId}
                type="password"
                autoComplete={field.key === "currentPassword" ? "current-password" : "new-password"}
                value={field.value}
                onChange={(e) => field.set(e.target.value)}
                className={cn(inputClass, message && "border-rose-300")}
              />
              {message && (
                <span className="mt-1 flex items-center gap-1 text-[10px] font-bold text-rose-600">
                  <AlertCircle className="h-3 w-3" /> {message}
                </span>
              )}
            </label>
          );
        })}
      </div>

      <div aria-live="polite" role="status">
        {error && (
          <p className="flex items-center gap-1 text-[11px] font-bold text-rose-600" role="alert">
            <AlertCircle className="h-3.5 w-3.5" /> {error}
          </p>
        )}
        {success && (
          <p className="flex items-center gap-1 text-[11px] font-bold text-emerald-600">
            <CheckCircle2 className="h-3.5 w-3.5" /> {success}
          </p>
        )}
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 px-5 py-2 text-[11px] font-bold text-white transition-all hover:bg-zinc-850 disabled:opacity-50 cursor-pointer"
        >
          {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Change password
        </button>
      </div>
    </form>
  );
}

export default RestaurantProfilePanel;
