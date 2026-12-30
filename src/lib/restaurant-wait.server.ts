// Client-safe wrappers. The database code lives in restaurant-wait.impl.ts so
// the browser bundle never loads the MariaDB client or dotenv.
import { createServerFn } from "@tanstack/react-start";

async function staffUser() {
  const { verifySession } = await import("./auth.server");
  const user = await verifySession();
  if (!user?.tenantId) throw new Error("Unauthorized");
  return user;
}

export const getWaitDeskServerFn = createServerFn({ method: "GET" }).handler(async () => {
  const user = await staffUser();
  const { getWaitDesk } = await import("./restaurant-wait.impl");
  return getWaitDesk(user.id || "staff", user.tenantId);
});

export const getPublicWaitPageServerFn = createServerFn({ method: "GET" })
  .validator((data: { slug?: string }) => ({ slug: String(data?.slug ?? "").trim() }))
  .handler(async ({ data }) => {
    const { getPublicWaitPage } = await import("./restaurant-wait.impl");
    return getPublicWaitPage(data.slug);
  });

export const joinWaitLineServerFn = createServerFn({ method: "POST" })
  .validator(
    (data: {
      slug?: string;
      name?: string;
      phone?: string;
      dob?: string;
      partySize?: number;
      tableId?: string | null;
    }) => data ?? {},
  )
  .handler(async ({ data }) => {
    const { joinWaitLine } = await import("./restaurant-wait.impl");
    return joinWaitLine(data);
  });

export const getWaitScreenServerFn = createServerFn({ method: "GET" })
  .validator((data: { slug?: string }) => ({ slug: String(data?.slug ?? "").trim() }))
  .handler(async ({ data }) => {
    const { getWaitScreen } = await import("./restaurant-wait.impl");
    return getWaitScreen(data.slug);
  });

export const getWaitTrackServerFn = createServerFn({ method: "GET" })
  .validator((data: { key?: string }) => ({ key: String(data?.key ?? "").trim() }))
  .handler(async ({ data }) => {
    const { getWaitTrack } = await import("./restaurant-wait.impl");
    return getWaitTrack(data.key);
  });

export const callNextWaitGuestServerFn = createServerFn({ method: "POST" }).handler(async () => {
  const user = await staffUser();
  const { callNextWaitGuest, getWaitDesk } = await import("./restaurant-wait.impl");
  const result = await callNextWaitGuest(user.tenantId);
  return {
    ...(await getWaitDesk(user.id || "staff", user.tenantId)),
    called: result.called,
    actionNote: result.called ? "The next guest was called." : result.reason,
    actionError: "",
  };
});

async function deskWith(
  user: { id?: string; tenantId: string },
  task: () => Promise<{ note?: string } | void>,
) {
  const { getWaitDesk, WaitActionError } = await import("./restaurant-wait.impl");
  let actionNote = "";
  let actionError = "";
  try {
    const result = await task();
    actionNote = (result && result.note) || "";
  } catch (err) {
    if (err instanceof WaitActionError) actionError = err.message;
    else throw err;
  }
  return { ...(await getWaitDesk(user.id || "staff", user.tenantId)), actionNote, actionError };
}

export const updateWaitTicketServerFn = createServerFn({ method: "POST" })
  .validator(
    (data: {
      id?: string;
      name?: string;
      phone?: string;
      partySize?: number;
      status?: string;
      tableId?: string;
    }) => data ?? {},
  )
  .handler(async ({ data }) => {
    const user = await staffUser();
    const { updateWaitTicket } = await import("./restaurant-wait.impl");
    const { id, ...patch } = data;
    return deskWith(user, () => updateWaitTicket(user.tenantId, String(id ?? ""), patch));
  });

export const deleteWaitTicketServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string }) => ({ id: String(data?.id ?? "").trim() }))
  .handler(async ({ data }) => {
    const user = await staffUser();
    const { deleteWaitTicket } = await import("./restaurant-wait.impl");
    return deskWith(user, async () => {
      await deleteWaitTicket(user.tenantId, data.id);
      return { note: "Guest removed from the line." };
    });
  });

export const resendWaitWhatsAppServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; kind?: string }) => ({
    id: String(data?.id ?? "").trim(),
    kind: data?.kind === "joined" ? ("joined" as const) : ("called" as const),
  }))
  .handler(async ({ data }) => {
    const user = await staffUser();
    const { resendWaitWhatsApp } = await import("./restaurant-wait.impl");
    return deskWith(user, () => resendWaitWhatsApp(user.tenantId, data.id, data.kind));
  });

export const setWaitTicketServerFn = createServerFn({ method: "POST" })
  .validator((data: { id?: string; action?: string }) => ({
    id: String(data?.id ?? "").trim(),
    action: data?.action === "skip" ? ("skip" as const) : ("seat" as const),
  }))
  .handler(async ({ data }) => {
    const user = await staffUser();
    const { setWaitTicket, getWaitDesk } = await import("./restaurant-wait.impl");
    if (data.id) await setWaitTicket(user.tenantId, data.id, data.action);
    return getWaitDesk(user.id || "staff", user.tenantId);
  });
