/**
 * live-queue-links.ts
 *
 * HMAC keys for the waiting-room screen and the patient page. Server-only:
 * Node's crypto module must not be pulled into the dashboard bundle. The
 * pure board in live-queue.ts stays free of it.
 *
 * A TV key is `queue-display:{clinicId}:{version}`. A patient key is
 * `patient-queue:{appointmentId}`. Neither opens the other.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export function queueSecretFrom(env: {
  QUEUE_DISPLAY_SECRET?: string;
  JWT_SECRET?: string;
  NODE_ENV?: string;
}): string {
  return env.QUEUE_DISPLAY_SECRET || env.JWT_SECRET || "bookmytime-live-queue-v1";
}

export function queueSecret(): string {
  return queueSecretFrom({
    QUEUE_DISPLAY_SECRET: process.env.QUEUE_DISPLAY_SECRET,
    JWT_SECRET: process.env.JWT_SECRET,
    NODE_ENV: process.env.NODE_ENV,
  });
}

function mac(secret: string, message: string): string {
  return createHmac("sha256", secret).update(message).digest("base64url").slice(0, 32);
}

export function signQueueDisplay(secret: string, clinicId: string, version: number): string {
  return mac(secret, `queue-display:${clinicId}:${version}`);
}

export function signPatientQueue(secret: string, appointmentId: string): string {
  return mac(secret, `patient-queue:${appointmentId.toLowerCase()}`);
}

export function queueRoomName(secret: string, tenantId: string): string {
  const hex = createHmac("sha256", secret).update(`queue-room:${tenantId}`).digest("hex");
  return `qd:${hex.slice(0, 40)}`;
}

export function verifyQueueSig(expected: string, given: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(given);
  if (left.length === 0 || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/** `{id}.{sig}` split on the last dot so ids that contain dots still work. */
export function splitSignedKey(key: string): { id: string; sig: string } | null {
  const dot = key.lastIndexOf(".");
  if (dot <= 0 || dot === key.length - 1) return null;
  return { id: key.slice(0, dot), sig: key.slice(dot + 1) };
}

export function tvPath(clinicId: string, version: number, secret = queueSecret()): string {
  return `/queue/${clinicId}.${signQueueDisplay(secret, clinicId, version)}`;
}

export function patientPath(appointmentId: string, secret = queueSecret()): string {
  return `/queue/my/${appointmentId}.${signPatientQueue(secret, appointmentId)}`;
}
