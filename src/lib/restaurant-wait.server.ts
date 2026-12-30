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
  const { seatNextGuest, getWaitDesk } = await import("./restaurant-wait.impl");
  const called = await seatNextGuest(user.tenantId);
  return { ...(await getWaitDesk(user.id || "staff", user.tenantId)), called };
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
