import { createServerFn } from "@tanstack/react-start";
import { canPerform } from "./staff-permissions";
import {
  callNext,
  moveQueueToken,
  patientQueuePayload,
  publicQueuePayload,
  QueueActionError,
  rotateDisplayLink,
  setQueueStatus,
  setWaitingRoomSound,
  staffQueuePayload,
  waitingRoomPayload,
  queueRoomForTenant,
} from "./live-queue.server";

const hits = new Map<string, number[]>();

function limit(key: string, max: number) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((at) => now - at < 60_000);
  if (recent.length >= max) throw new Error("Too many requests. Please wait a minute.");
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 20_000) {
    for (const [bucket, times] of hits) {
      if (!times.some((at) => now - at < 60_000)) hits.delete(bucket);
    }
  }
}

async function clientIp(): Promise<string> {
  try {
    const { getRequest } = await import("@tanstack/react-start/server");
    const header = getRequest().headers;
    const forwarded = header.get("x-forwarded-for");
    if (forwarded) return forwarded.split(",")[0].trim() || "unknown";
    return header.get("x-real-ip") || "unknown";
  } catch {
    return "unknown";
  }
}

async function staffUser() {
  const { verifySession } = await import("./auth.server");
  const user = await verifySession();
  if (!user || !user.tenantId) throw new Error("Unauthorized");
  if (!canPerform(user.role, "live_queue")) {
    throw new Error("You do not have permission to perform this action.");
  }
  if (user.role === "doctor" && !user.doctorId) {
    throw new Error("Your login is not linked to a doctor.");
  }
  return user as typeof user & { doctorId?: string | null; locationId?: string | null };
}

function asError(err: unknown): never {
  if (err instanceof QueueActionError) throw new Error(err.message);
  throw err;
}

export const getLiveQueueFn = createServerFn({ method: "GET" })
  .validator(
    (data: { doctorId?: string | null; date?: string | null; locationId?: string | null }) =>
      data ?? {},
  )
  .handler(async ({ data }) => {
    try {
      const user = await staffUser();
      limit(`lq:board:${user.id}`, 120);
      return await staffQueuePayload({
        tenantId: user.tenantId,
        role: user.role,
        doctorId: data.doctorId || null,
        forcedDoctorId: user.role === "doctor" ? user.doctorId || null : null,
        locationId: data.locationId || null,
        forcedLocationId: user.role === "location" ? user.locationId || null : null,
        date: data.date || null,
      });
    } catch (err) {
      asError(err);
    }
  });

export const getQueueRoomFn = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const user = await staffUser();
    return { room: await queueRoomForTenant(user.tenantId) };
  } catch (err) {
    asError(err);
  }
});

export const callNextQueueFn = createServerFn({ method: "POST" })
  .validator(
    (data: {
      doctorId: string;
      locationId?: string | null;
      completeCurrent?: boolean;
      notify?: boolean;
    }) => {
      if (!data?.doctorId) throw new Error("Doctor is required");
      return data;
    },
  )
  .handler(async ({ data }) => {
    try {
      const user = await staffUser();
      limit(`lq:next:${user.id}`, 30);
      return await callNext({
        tenantId: user.tenantId,
        doctorId: data.doctorId,
        locationId: user.role === "location" ? user.locationId || null : data.locationId || null,
        completeCurrent: data.completeCurrent,
        notify: data.notify,
        actorId: user.id,
        forcedDoctorId: user.role === "doctor" ? user.doctorId || null : null,
      });
    } catch (err) {
      asError(err);
    }
  });

export const moveQueueFn = createServerFn({ method: "POST" })
  .validator((data: { appointmentId: string; toTime: string; notify?: boolean }) => {
    if (!data?.appointmentId || !data.toTime) throw new Error("Choose a patient and a time");
    return data;
  })
  .handler(async ({ data }) => {
    try {
      const user = await staffUser();
      limit(`lq:move:${user.id}`, 30);
      return await moveQueueToken({
        tenantId: user.tenantId,
        appointmentId: data.appointmentId,
        toTime: data.toTime,
        notify: data.notify,
        forcedDoctorId: user.role === "doctor" ? user.doctorId || null : null,
        forcedLocationId: user.role === "location" ? user.locationId || null : null,
      });
    } catch (err) {
      asError(err);
    }
  });

export const setQueueStatusFn = createServerFn({ method: "POST" })
  .validator(
    (data: {
      appointmentId: string;
      status: "ready" | "in_progress" | "completed" | "no_show" | "cancelled";
      notify?: boolean;
    }) => {
      if (!data?.appointmentId || !data.status)
        throw new Error("Appointment and status are required");
      return data;
    },
  )
  .handler(async ({ data }) => {
    try {
      const user = await staffUser();
      limit(`lq:status:${user.id}`, 60);
      return await setQueueStatus({
        tenantId: user.tenantId,
        appointmentId: data.appointmentId,
        status: data.status,
        notify: data.notify,
        actorId: user.id,
        forcedDoctorId: user.role === "doctor" ? user.doctorId || null : null,
      });
    } catch (err) {
      asError(err);
    }
  });

export const resetQueueDisplayFn = createServerFn({ method: "POST" })
  .validator((data?: { confirm?: boolean }) => data ?? {})
  .handler(async () => {
    try {
      const user = await staffUser();
      if (user.role !== "admin")
        throw new Error("Only a clinic admin can reset the waiting-room link.");
      limit(`lq:reset:${user.id}`, 5);
      return await rotateDisplayLink(user.tenantId);
    } catch (err) {
      asError(err);
    }
  });

export const setLiveQueueSoundFn = createServerFn({ method: "POST" })
  .validator((data: { enabled: boolean }) => {
    if (typeof data?.enabled !== "boolean") throw new Error("Invalid sound setting");
    return data;
  })
  .handler(async ({ data }) => {
    try {
      const user = await staffUser();
      limit(`lq:sound:${user.id}`, 30);
      return { enabled: await setWaitingRoomSound(user.tenantId, data.enabled) };
    } catch (err) {
      asError(err);
    }
  });

export const getWaitingRoomFn = createServerFn({ method: "GET" })
  .validator((data: { slug: string; doctorId?: string | null; locationId?: string | null }) => {
    if (!data?.slug) throw new Error("This waiting room was not found.");
    return data;
  })
  .handler(async ({ data }) => {
    try {
      limit(`lq:tv:${await clientIp()}`, 120);
      return await waitingRoomPayload(data.slug, data.doctorId || null, data.locationId || null);
    } catch (err) {
      asError(err);
    }
  });

export const getPublicQueueFn = createServerFn({ method: "GET" })
  .validator((data: { key: string; doctorId?: string | null; locationId?: string | null }) => {
    if (!data?.key) throw new Error("This screen link is invalid or was reset.");
    return data;
  })
  .handler(async ({ data }) => {
    try {
      limit(`lq:tv:${await clientIp()}`, 120);
      return await publicQueuePayload(data.key, data.doctorId || null, data.locationId || null);
    } catch (err) {
      asError(err);
    }
  });

export const getPatientQueueFn = createServerFn({ method: "GET" })
  .validator((data: { key: string }) => {
    if (!data?.key)
      throw new Error("This link is invalid or the appointment is no longer available.");
    return data;
  })
  .handler(async ({ data }) => {
    try {
      limit(`lq:patient:${await clientIp()}`, 60);
      return await patientQueuePayload(data.key);
    } catch (err) {
      asError(err);
    }
  });
