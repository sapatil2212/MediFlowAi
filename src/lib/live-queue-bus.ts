/**
 * In-process fan-out for waiting-room screens and patient phones.
 * The payload is only `{ at }`. Clients re-read through their own link.
 */

type Subscriber = { room: string; send: (chunk: string) => void };

const subscribers = new Set<Subscriber>();

export function isQueueRoom(room: string): boolean {
  return /^qd:[a-f0-9]{40}$/.test(room);
}

export function publishQueueRoom(room: string): void {
  if (!isQueueRoom(room)) return;
  const chunk = `event: queue:changed\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`;
  for (const sub of subscribers) {
    if (sub.room === room) sub.send(chunk);
  }
}

export function subscribeQueueRoom(room: string, send: (chunk: string) => void): () => void {
  if (!isQueueRoom(room)) return () => {};
  const sub = { room, send };
  subscribers.add(sub);
  return () => subscribers.delete(sub);
}
