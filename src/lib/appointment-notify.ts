// ─────────────────────────────────────────────────────────────────────────────
// appointment-notify.ts  (server-only)
//
// Single source of truth for all appointment-related WhatsApp notifications:
//   • booked / confirmed / cancelled / completed (event-driven, from server fns)
//   • reminders: 1 day before, day-of, 2 hours before, 1 hour before (scheduler)
//
// Every send routes through the official Cloud API template router. A mapped,
// enabled, approved utility template is required for every kind; no outbound
// notification uses free-form Cloud text or whatsapp-web.js. All failures are
// non-throwing to booking callers so an already-created appointment is never
// rolled back.
// ─────────────────────────────────────────────────────────────────────────────
import { queryOne } from "./db";

export type AptNotifyKind =
  | "booked"
  | "confirmed"
  | "rescheduled"
  | "cancelled"
  | "completed"
  | "reminderDayBefore"
  | "reminderDayOf"
  | "reminder2h"
  | "reminder1h"
  | "tokenUpdated"
  | "videoLinkIssued"
  | "videoLinkReissued"
  | "rescheduleNeeded"
  | "reinstated"
  | "restaurantBooked"
  | "restaurantTableChanged"
  | "prescriptionIssued"
  | "queueLink"
  | "waitJoined"
  | "tableReady";

export interface AptNotifyContext {
  name: string;
  clinicName?: string | null;
  doctorName?: string | null;
  dateTime: Date;
  timeSlot?: string | null;
  tokenNo?: number | null;
  /** Restaurant-only template values. */
  partySize?: number | null;
  tableName?: string | null;
  /** Absolute patient join link for video consultations (Req 13). */
  joinLink?: string | null;
  /** Signed live-queue key (`appointmentId.signature`) for the button URL only. */
  queueKey?: string | null;
  /** Public review-page token. The button opens Google review and social links. */
  reviewToken?: string | null;
  /**
   * The appointment id, threaded through for the template notification gate.
   * Used to derive the patient-visible bookingCode (DP-08: first 8 chars,
   * upper-cased). Optional; template mappings may use it.
   */
  appointmentId?: string | null;
  /**
   * Service / session / consultation type shown to non-clinic customers
   * (Appointment.appointmentType, or the category's neutral default).
   */
  serviceName?: string | null;
  /**
   * Pre-formatted local date/time text computed by the notification engine
   * from the stored wall-clock value and the tenant timezone. When present they
   * take precedence over formatting `dateTime` in the process timezone.
   */
  dateText?: string | null;
  timeText?: string | null;
  /**
   * Patient-facing reason for a doctor's urgent absence, captured when staff
   * declare the leave (rescheduleNeeded notices only).
   */
  absenceReason?: string | null;
  /**
   * The tenant's business category (e.g. "restaurant"). Restaurants show the
   * short reservation token as the reference and always name a table.
   */
  businessCategory?: string | null;
}

/** Shown for a restaurant reservation whose table is not assigned yet. */
export const TABLE_TO_BE_ASSIGNED = "To be assigned";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Template date text, e.g. "28 October 2026" (process-local calendar day). */
function fmtTemplateDate(d: Date): string {
  return `${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
}

/** Template time text, e.g. "10:30 AM"; a stored slot label wins when parseable. */
function fmtTemplateTime(d: Date, slot?: string | null): string {
  if (slot) {
    const m = /^\s*(\d{1,2}):(\d{2})\s*([AaPp])\.?\s*[Mm]\.?\s*$/.exec(slot);
    if (m) return `${Number(m[1])}:${m[2]} ${m[3].toUpperCase()}M`;
    return slot.trim();
  }
  const h = d.getHours();
  const suffix = h >= 12 ? "PM" : "AM";
  return `${h % 12 === 0 ? 12 : h % 12}:${String(d.getMinutes()).padStart(2, "0")} ${suffix}`;
}

/** Template-safe single-line text: no newlines/tabs, no runs of >3 spaces, capped. */
export function sanitizeTemplateParam(value: string, max = 120): string {
  return String(value)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {4,}/g, "   ")
    .trim()
    .slice(0, max);
}

function fmtDate(d: Date): string {
  return d.toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function fmtTime(d: Date, slot?: string | null): string {
  if (slot) return slot;
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}

// ─────────────────────────────────────────────────────────────────────────────
// Official (Meta Cloud API) template variable mapping.
//
// Co-located here so buildTemplateVars reuses the module-private fmtDate/fmtTime.
// The order of each spec is the POSITIONAL order of the placeholders in the
// approved Meta template body.
//
// LEGACY: this fixed spec and expectedVarCount no longer gate template sends.
// Per-template variableMappings (placeholder key → catalogue field) replace it
// (DP-09). TEMPLATE_VAR_SPEC / buildTemplateVars stay exported because existing
// tests reference them, and legacy `variables` rows are read as positional body
// mappings. The runtime field resolver is resolveTemplateField() below.
// ─────────────────────────────────────────────────────────────────────────────
export const TEMPLATE_VAR_SPEC: Record<
  AptNotifyKind,
  (keyof AptNotifyContext | "date" | "time")[]
> = {
  booked: ["name", "clinicName", "doctorName", "date", "time", "tokenNo"],
  confirmed: ["name", "clinicName", "doctorName", "date", "time", "tokenNo"],
  rescheduled: ["name", "clinicName", "doctorName", "date", "time", "tokenNo"],
  tokenUpdated: ["name", "clinicName", "doctorName", "date", "time", "tokenNo"],
  reminderDayBefore: ["name", "clinicName", "doctorName", "date", "time", "tokenNo"],
  cancelled: ["name", "clinicName", "date", "time"],
  completed: ["name", "clinicName", "doctorName"],
  reminderDayOf: ["name", "clinicName", "doctorName", "time", "tokenNo"],
  reminder2h: ["name", "clinicName", "doctorName", "time", "tokenNo"],
  reminder1h: ["name", "clinicName", "doctorName", "time", "tokenNo"],
  videoLinkIssued: ["name", "clinicName", "doctorName", "date", "time"],
  videoLinkReissued: ["name", "clinicName", "doctorName", "date", "time"],
  rescheduleNeeded: ["name", "clinicName", "doctorName", "date", "time"],
  reinstated: ["name", "clinicName", "doctorName", "date", "time"],
  restaurantBooked: ["name", "clinicName", "date", "time", "partySize", "tableName", "tokenNo"],
  restaurantTableChanged: [
    "name",
    "clinicName",
    "date",
    "time",
    "partySize",
    "tableName",
    "tokenNo",
  ],
  prescriptionIssued: ["name", "clinicName", "date", "doctorName"],
  queueLink: ["name", "clinicName", "doctorName", "date", "time", "tokenNo"],
  waitJoined: ["name", "clinicName", "tokenNo"],
  tableReady: ["name", "clinicName", "tokenNo", "tableName"],
};

/** Number of positional body variables an approved template for `kind` must carry. */
export function expectedVarCount(kind: AptNotifyKind): number {
  return TEMPLATE_VAR_SPEC[kind].length;
}

/**
 * Builds the ordered, non-empty body parameter strings for an official template
 * message. Documented display fallbacks keep this legacy helper non-empty; the
 * runtime gate uses resolveTemplateField and fails closed on missing values.
 */
export function buildTemplateVars(kind: AptNotifyKind, ctx: AptNotifyContext): string[] {
  const dateStr = fmtDate(ctx.dateTime);
  const timeStr = fmtTime(ctx.dateTime, ctx.timeSlot);
  return TEMPLATE_VAR_SPEC[kind].map((field) => {
    switch (field) {
      case "date":
        return dateStr;
      case "time":
        return timeStr;
      case "name":
        return ctx.name || "there";
      case "clinicName":
        return ctx.clinicName || "our clinic";
      case "doctorName":
        return ctx.doctorName || "our doctor";
      case "tokenNo":
        return ctx.tokenNo != null ? String(ctx.tokenNo) : "—";
      default: {
        const v = (ctx as any)[field];
        return v != null && String(v) !== "" ? String(v) : "—";
      }
    }
  });
}

/** Counts distinct {{n}} placeholder tokens in a template body. */
export function countBodyPlaceholders(bodyText: string): number {
  if (!bodyText) return 0;
  const seen = new Set<string>();
  const re = /\{\{\s*(\d+)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(bodyText)) !== null) {
    seen.add(m[1]);
  }
  return seen.size;
}

/**
 * Resolves a single template catalogue field for this appointment/tenant (§15,
 * DP-08/09). Reuses the private fmtDate/fmtTime so a template's date/time read
 * identically to the legacy display body. Returns null when the field cannot
 * be resolved for this context, so the template-only gate fails closed rather
 * than sending a blank parameter. bookingCode = first 8 chars of appointmentId,
 * upper-cased — the patient-visible Confirmation Code (DP-08).
 */
export function resolveTemplateField(
  field:
    | "name"
    | "clinicName"
    | "doctorName"
    | "date"
    | "time"
    | "bookingCode"
    | "tokenNo"
    | "partySize"
    | "tableName"
    | "serviceName"
    | "joinToken"
    | "queueKey"
    | "reviewToken"
    | "absenceReason",
  ctx: AptNotifyContext,
): string | null {
  const text = (value: string | null | undefined): string | null => {
    if (value == null) return null;
    const safe = sanitizeTemplateParam(value);
    return safe === "" ? null : safe;
  };
  const validDate = ctx.dateTime instanceof Date && !Number.isNaN(ctx.dateTime.getTime());
  switch (field) {
    case "name":
      return text(ctx.name);
    case "clinicName":
      return text(ctx.clinicName);
    case "doctorName":
      return text(ctx.doctorName);
    case "serviceName":
      return text(ctx.serviceName);
    case "date":
      // Engine-built contexts always carry dateText/timeText (possibly null for
      // a date-only booking); only legacy callers fall back to dateTime.
      if (ctx.dateText !== undefined) return text(ctx.dateText);
      return validDate ? fmtTemplateDate(ctx.dateTime) : null;
    case "time":
      if (ctx.timeText !== undefined) return text(ctx.timeText);
      return validDate ? fmtTemplateTime(ctx.dateTime, ctx.timeSlot) : null;
    case "tokenNo":
      return ctx.tokenNo != null && Number.isFinite(Number(ctx.tokenNo))
        ? String(ctx.tokenNo)
        : null;
    case "partySize":
      return ctx.partySize != null && Number(ctx.partySize) > 0 ? String(ctx.partySize) : null;
    case "tableName": {
      const table = text(ctx.tableName);
      // A restaurant message never fails just because no table is assigned yet.
      if (!table && ctx.businessCategory === "restaurant") return TABLE_TO_BE_ASSIGNED;
      return table;
    }
    case "bookingCode": {
      // Restaurants: the short reservation token the guest also sees on the
      // booking page ("#7"), instead of a long code from the booking id.
      if (
        ctx.businessCategory === "restaurant" &&
        ctx.tokenNo != null &&
        Number.isFinite(Number(ctx.tokenNo)) &&
        Number(ctx.tokenNo) > 0
      ) {
        return `#${Number(ctx.tokenNo)}`;
      }
      const id = ctx.appointmentId;
      if (!id || String(id).trim() === "") return null;
      return String(id).slice(0, 8).toUpperCase();
    }
    case "joinToken": {
      const m = ctx.joinLink ? /\/consult\/([A-Za-z0-9_-]+)/.exec(ctx.joinLink) : null;
      return m ? m[1] : null;
    }
    case "queueKey":
      return text(ctx.queueKey);
    case "reviewToken":
      return text(ctx.reviewToken);
    case "absenceReason":
      return text(ctx.absenceReason);
    default:
      return null;
  }
}

/** Builds the WhatsApp message body for a given notification kind. */
export function buildAppointmentMessage(kind: AptNotifyKind, ctx: AptNotifyContext): string {
  const clinic = ctx.clinicName || "our clinic";
  const dateStr = fmtDate(ctx.dateTime);
  const timeStr = fmtTime(ctx.dateTime, ctx.timeSlot);
  const docText = ctx.doctorName ? ` with *${ctx.doctorName}*` : "";
  const tokenText = ctx.tokenNo ? `\n\n🎫 *Your Token No: #${ctx.tokenNo}*` : "";
  const footer = "\n\n_This is an automated notification message._";
  // Join-link line, appended to reminders and used by the two video kinds.
  const linkText = ctx.joinLink ? `\n\n🎥 *Join your video consultation:*\n${ctx.joinLink}` : "";

  switch (kind) {
    case "videoLinkIssued":
      return `Hello *${ctx.name}*,\n\nYour *video consultation* at *${clinic}*${docText} is scheduled for *${dateStr}* at *${timeStr}*.${linkText}\n\nPlease open the link at your appointment time from a phone or computer with a camera and microphone. You will wait briefly until the doctor admits you.${footer}`;

    case "videoLinkReissued":
      return `Hello *${ctx.name}*,\n\nHere is your updated *video consultation* link for *${clinic}*${docText} on *${dateStr}* at *${timeStr}*.${linkText}\n\nThe previous link is no longer valid.${footer}`;

    case "booked":
      return `Hello *${ctx.name}*,\n\nYour appointment at *${clinic}*${docText} is booked for *${dateStr}* at *${timeStr}*.${tokenText}\n\nThank you for choosing us!${footer}`;

    case "confirmed":
      return `Hello *${ctx.name}*,\n\nYour appointment at *${clinic}*${docText} on *${dateStr}* at *${timeStr}* has been *Confirmed* ✅.${tokenText}${footer}`;

    case "cancelled":
      return `Hello *${ctx.name}*,\n\nYour appointment at *${clinic}* scheduled for *${dateStr}* at *${timeStr}* has been *Cancelled* ❌.\n\nIf this was a mistake or you'd like to rebook, please contact us.${footer}`;

    case "completed":
      return `Hello *${ctx.name}*,\n\nThank you for visiting *${clinic}*${docText} today. Your consultation is now *Complete* ✅.\n\nYour prescription and advice (if any) have been recorded. We wish you a speedy recovery — take care!${footer}`;

    case "tokenUpdated":
      return `Hello *${ctx.name}*,\n\nYour token number for the appointment at *${clinic}*${docText} on *${dateStr}* at *${timeStr}* has been updated.${tokenText}\n\nYour appointment date and time have *not* changed — only the token number. Please quote this new number at the reception.${footer}`;

    case "queueLink":
      return `Hello *${ctx.name}*,\n\nYour appointment at *${clinic}*${docText} is on *${dateStr}* at *${timeStr}*.\n\n*Clinic queue no. ${ctx.tokenNo ?? "—"}*\n\nUse the button in this message to see your place in the live queue.${footer}`;

    case "reminderDayBefore":
      return `Hello *${ctx.name}*,\n\n⏰ *Reminder:* You have an appointment at *${clinic}*${docText} *tomorrow*, *${dateStr}* at *${timeStr}*.${tokenText}${linkText}\n\n${ctx.joinLink ? "You can join online at your appointment time." : "Please arrive 10 minutes early."} See you soon!${footer}`;

    case "reminderDayOf":
      return `Hello *${ctx.name}*,\n\n📅 *Reminder:* Your appointment at *${clinic}*${docText} is *today* at *${timeStr}*.${tokenText}${linkText}\n\n${ctx.joinLink ? "Open the link at your appointment time to join." : "Please arrive 10 minutes early."}${footer}`;

    case "reminder2h":
      return `Hello *${ctx.name}*,\n\n⏳ *Reminder:* Your appointment at *${clinic}*${docText} is in about *2 hours* — today at *${timeStr}*.${tokenText}${linkText}\n\nSee you soon!${footer}`;

    case "reminder1h":
      return `Hello *${ctx.name}*,\n\n🔔 *Reminder:* Your appointment at *${clinic}*${docText} is in about *1 hour* — today at *${timeStr}*.${tokenText}${linkText}\n\n${ctx.joinLink ? "Please be ready to join online." : "Please start heading over."} See you soon!${footer}`;

    default:
      return "";
  }
}

/**
 * Submits an appointment/business WhatsApp notification through its mapped
 * official Cloud template. Returns true when Meta accepted the request. Never
 * throws, so callers can await it after persistence without rolling work back.
 */
export async function sendAppointmentNotification(
  tenantId: string,
  phone: string | null | undefined,
  kind: AptNotifyKind,
  ctx: AptNotifyContext,
): Promise<boolean> {
  try {
    if (!phone) {
      console.warn(`[WhatsApp][${kind}] Skipped — no recipient phone number.`);
      return false;
    }
    // Route through the official Cloud template router. It logs the attempt and
    // never falls back to free-form Cloud text or whatsapp-web.js. Routing is
    // category-aware so industry-specific wording reaches the right tenants.
    const { sendPatientMessage } = await import("./whatsapp-router");
    let businessCategory: import("./notify-catalog").BusinessCategory | null = null;
    try {
      const { loadTenantSnapshot } = await import("./notify-context");
      businessCategory = (await loadTenantSnapshot(tenantId))?.category ?? null;
    } catch {
      businessCategory = null;
    }
    const result = await sendPatientMessage({
      tenantId,
      appointmentId: ctx.appointmentId ?? undefined,
      notifyKind: kind,
      recipientPhone: phone,
      ctx,
      businessCategory,
    });
    if (!result.delivered) {
      console.warn(
        `[WhatsApp][${kind}] Notification was not submitted (logId: ${result.logId || "none"}).`,
      );
    }
    return result.delivered;
  } catch {
    console.error(`[WhatsApp][${kind}] Failed to submit notification.`);
    return false;
  }
}

/** Resolves a doctor's display name (or "" if none/unknown). Best-effort. */
export async function resolveDoctorName(doctorId?: string | null): Promise<string> {
  if (!doctorId) return "";
  try {
    const doc = await queryOne<any>("SELECT name FROM Doctor WHERE id = ? LIMIT 1", [doctorId]);
    return doc?.name || "";
  } catch {
    return "";
  }
}

/** Resolves a tenant's clinic/business name (or "our clinic" fallback). */
export async function resolveClinicName(tenantId: string): Promise<string> {
  try {
    const clinic = await queryOne<any>("SELECT clinicName FROM User WHERE tenantId = ? LIMIT 1", [
      tenantId,
    ]);
    return clinic?.clinicName || "our clinic";
  } catch {
    return "our clinic";
  }
}

/**
 * Sends the patient video-consultation join link by email (Req 13.5), in
 * addition to the WhatsApp message. Kept here so all video messaging shares one
 * module. Throws on transport failure so the caller can record it; callers wrap
 * this in a never-throw guard.
 */
export async function sendVideoLinkEmail(
  email: string,
  ctx: {
    name: string;
    clinicName?: string | null;
    doctorName?: string | null;
    dateTime: Date;
    joinLink: string;
  },
): Promise<void> {
  const { transporter } = await import("./email");
  const clinic = ctx.clinicName || "our clinic";
  const dateStr = fmtDate(ctx.dateTime);
  const timeStr = fmtTime(ctx.dateTime, null);
  const docText = ctx.doctorName ? ` with ${ctx.doctorName}` : "";
  const bcc = process.env.EMAIL_BCC || "";

  await transporter.sendMail({
    from: `"BookMyTime" <${process.env.EMAIL_USERNAME}>`,
    to: email,
    bcc: bcc || undefined,
    subject: `Your video consultation link — ${clinic}`,
    html: `
      <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:520px;margin:0 auto;background:#fff;padding:24px 16px;color:#18181b;">
        <h2 style="font-size:18px;margin:0 0 12px;">Your video consultation is ready</h2>
        <p style="font-size:14px;line-height:1.6;color:#3f3f46;margin:0 0 8px;">Hello ${escapeHtml(ctx.name)},</p>
        <p style="font-size:14px;line-height:1.6;color:#3f3f46;margin:0 0 16px;">
          Your video consultation at <strong>${escapeHtml(clinic)}</strong>${escapeHtml(docText)} is scheduled for
          <strong>${escapeHtml(dateStr)}</strong> at <strong>${escapeHtml(timeStr)}</strong>.
        </p>
        <p style="text-align:center;margin:24px 0;">
          <a href="${ctx.joinLink}" style="background:#2563eb;color:#fff;text-decoration:none;padding:12px 28px;border-radius:8px;font-size:14px;font-weight:600;display:inline-block;">
            Join Consultation
          </a>
        </p>
        <p style="font-size:12px;line-height:1.6;color:#71717a;margin:0 0 8px;">
          Or paste this link into your browser at your appointment time:<br/>
          <span style="word-break:break-all;color:#2563eb;">${ctx.joinLink}</span>
        </p>
        <p style="font-size:12px;line-height:1.6;color:#71717a;margin:16px 0 0;">
          Use a device with a camera and microphone. You will wait briefly in a waiting room until the doctor admits you.
        </p>
        <hr style="border:none;border-top:1px solid #e4e4e7;margin:24px 0 12px;" />
        <p style="color:#a1a1aa;font-size:10px;text-align:center;margin:0;">
          &copy; ${new Date().getFullYear()} BookMyTime
        </p>
      </div>
    `,
  });
}

/** Minimal HTML escaping for interpolated values in the email body. */
function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
