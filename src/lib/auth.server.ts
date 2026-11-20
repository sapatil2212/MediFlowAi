import { queryOne } from "./db";

export async function verifySession() {
  const { getCookie } = await import("@tanstack/react-start/server");

  // ── 1. Check main clinic owner session ──
  const token = getCookie("session_token");
  if (token) {
    const session = await queryOne<any>(
      `SELECT s.id as sessionId, s.userId, s.token, s.expiresAt,
              u.id as uid, u.name, u.email, u.phone, u.clinicName, u.practiceSize, u.tenantId,
              u.subscriptionStatus, u.subscriptionPlan, u.subscriptionExpiresAt, u.paymentAmount, u.billingInterval, u.paymentMethod, u.createdAt as uCreatedAt, u.profilePhoto, u.profession
       FROM Session s
       JOIN User u ON s.userId = u.id
       WHERE s.token = ? AND s.expiresAt > ?
       LIMIT 1`,
      [token, new Date()],
    );
    if (session) {
      return {
        id: session.uid,
        name: session.name,
        email: session.email,
        phone: session.phone,
        clinicName: session.clinicName,
        practiceSize: session.practiceSize,
        tenantId: session.tenantId,
        subscriptionStatus: session.subscriptionStatus,
        subscriptionPlan: session.subscriptionPlan,
        subscriptionExpiresAt:
          session.subscriptionExpiresAt instanceof Date
            ? session.subscriptionExpiresAt.toISOString()
            : session.subscriptionExpiresAt,
        paymentAmount: session.paymentAmount,
        billingInterval: session.billingInterval,
        paymentMethod: session.paymentMethod,
        createdAt:
          session.uCreatedAt instanceof Date
            ? session.uCreatedAt.toISOString()
            : session.uCreatedAt,
        profilePhoto: session.profilePhoto || null,
        role: "admin" as const,
        profession: session.profession || "Healthcare and medical",
      };
    }
  }

  // ── 2. Check sub-user session (reception / doctor) ──
  const subToken = getCookie("sub_session_token");
  if (subToken) {
    const subSession = await queryOne<any>(
      `SELECT ss.id as sessionId, ss.subUserId, ss.token, ss.expiresAt,
              su.id as uid, su.name, su.email, su.phone, su.role, su.tenantId, su.isActive, su.doctorId, su.profilePhoto,
              u.clinicName, u.practiceSize, u.profession,
              u.subscriptionStatus, u.subscriptionPlan, u.subscriptionExpiresAt,
              u.paymentAmount, u.billingInterval, u.paymentMethod, u.createdAt as uCreatedAt
       FROM SubUserSession ss
       JOIN SubUser su ON ss.subUserId = su.id
       JOIN User u ON su.tenantId COLLATE utf8mb4_unicode_ci = u.tenantId COLLATE utf8mb4_unicode_ci
       WHERE ss.token = ? AND ss.expiresAt > ?
       LIMIT 1`,
      [subToken, new Date()],
    );
    if (subSession && subSession.isActive) {
      return {
        id: subSession.uid,
        name: subSession.name,
        email: subSession.email,
        phone: subSession.phone,
        clinicName: subSession.clinicName,
        practiceSize: subSession.practiceSize,
        tenantId: subSession.tenantId,
        subscriptionStatus: subSession.subscriptionStatus,
        subscriptionPlan: subSession.subscriptionPlan,
        subscriptionExpiresAt:
          subSession.subscriptionExpiresAt instanceof Date
            ? subSession.subscriptionExpiresAt.toISOString()
            : subSession.subscriptionExpiresAt,
        paymentAmount: subSession.paymentAmount,
        billingInterval: subSession.billingInterval,
        paymentMethod: subSession.paymentMethod,
        createdAt:
          subSession.uCreatedAt instanceof Date
            ? subSession.uCreatedAt.toISOString()
            : subSession.uCreatedAt,
        profilePhoto: subSession.profilePhoto || null,
        role: subSession.role as "reception" | "doctor",
        doctorId: subSession.doctorId,
        profession: subSession.profession || "Healthcare and medical",
      };
    }
  }

  // ── 3. Check location session (multi-location sub-accounts) ──
  const locToken = getCookie("location_session_token");
  if (locToken) {
    const locSession = await queryOne<any>(
      `SELECT ls.id as sessionId, ls.locationId, ls.token, ls.expiresAt,
              l.id as lid, l.name as locName, l.email as locEmail, l.phone as locPhone, l.tenantId, l.isActive, l.profilePhoto,
              l.address, l.city, l.state, l.pincode, l.managerName,
              u.clinicName, u.practiceSize, u.profession,
              u.subscriptionStatus, u.subscriptionPlan, u.subscriptionExpiresAt,
              u.paymentAmount, u.billingInterval, u.paymentMethod, u.createdAt as uCreatedAt
       FROM LocationSession ls
       JOIN Location l ON ls.locationId = l.id
       JOIN User u ON l.tenantId COLLATE utf8mb4_unicode_ci = u.tenantId COLLATE utf8mb4_unicode_ci
       WHERE ls.token = ? AND ls.expiresAt > ?
       LIMIT 1`,
      [locToken, new Date()],
    );
    if (locSession && locSession.isActive) {
      return {
        id: locSession.lid,
        name: locSession.locName,
        email: locSession.locEmail,
        phone: locSession.locPhone,
        clinicName: locSession.clinicName,
        practiceSize: locSession.practiceSize,
        tenantId: locSession.tenantId,
        subscriptionStatus: locSession.subscriptionStatus,
        subscriptionPlan: locSession.subscriptionPlan,
        subscriptionExpiresAt:
          locSession.subscriptionExpiresAt instanceof Date
            ? locSession.subscriptionExpiresAt.toISOString()
            : locSession.subscriptionExpiresAt,
        paymentAmount: locSession.paymentAmount,
        billingInterval: locSession.billingInterval,
        paymentMethod: locSession.paymentMethod,
        createdAt:
          locSession.uCreatedAt instanceof Date
            ? locSession.uCreatedAt.toISOString()
            : locSession.uCreatedAt,
        profilePhoto: locSession.profilePhoto || null,
        role: "location" as const,
        locationId: locSession.lid,
        locationName: locSession.locName,
        locationAddress: [
          locSession.address,
          locSession.city,
          [locSession.state, locSession.pincode].filter(Boolean).join(" "),
        ]
          .filter((part) => part && String(part).trim())
          .join(", "),
        profession: locSession.profession || "Healthcare and medical",
      };
    }
  }

  return null;
}

/**
 * Tenant-scoped WhatsApp message log + delivery breakdown. The tenantId is
 * bound from the verified session, NEVER from client input (TEN-1).
 */
export async function getTenantWaLogs(data?: { limit?: number; offset?: number }) {
  const user = await verifySession();
  if (!user) throw new Error("Unauthorized");
  const tenantId = user.tenantId;

  const { query, queryOne } = await import("./db");
  const limit = Math.min(Math.max(Number(data?.limit) || 50, 1), 200);
  const offset = Math.max(Number(data?.offset) || 0, 0);

  const recent = await query<any>(
    `SELECT id, recipient, kind, channel, status, metaMessageId,
            officialAttempted, officialStatus,
            COALESCE(officialErrorCode, errorCode) AS errorCode,
            COALESCE(officialErrorMessage, errorMessage) AS errorMessage,
            createdAt
       FROM WaMessageLog
      WHERE direction = 'out' AND tenantId = ?
      ORDER BY createdAt DESC
      LIMIT ? OFFSET ?`,
    [tenantId, limit, offset],
  );

  const breakdown = await queryOne<any>(
    `SELECT
       SUM(CASE WHEN officialAttempted = 1 AND officialStatus IN ('sent','delivered','read') THEN 1 ELSE 0 END) AS officialOk,
       SUM(CASE WHEN officialStatus = 'failed' THEN 1 ELSE 0 END) AS officialFailed,
       SUM(CASE WHEN channel = 'web' AND status = 'sent' THEN 1 ELSE 0 END) AS webOk,
       SUM(CASE WHEN channel = 'web' AND status = 'failed' THEN 1 ELSE 0 END) AS webFailed,
       COUNT(*) AS total
     FROM WaMessageLog
     WHERE direction = 'out' AND tenantId = ?`,
    [tenantId],
  );

  return { recent: recent || [], breakdown: breakdown || {} };
}

/**
 * Resolves the origin the request actually came from (so the post-mandate
 * redirect returns to the same host/port — localhost:8080 in dev,
 * https://bookmytime.tech in prod) rather than a hardcoded config value.
 */
export async function resolveRequestOrigin(fallback: string): Promise<string> {
  try {
    const { getRequestHeaders } = await import("@tanstack/react-start/server");
    const headers = getRequestHeaders();
    const referer = headers.get("referer");
    const originHeader = headers.get("origin") || (referer ? new URL(referer).origin : null);
    if (originHeader) return originHeader;
  } catch {
    /* no request context */
  }
  return fallback;
}
