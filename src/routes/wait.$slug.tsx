import { createFileRoute } from "@tanstack/react-router";

import { GuestWait } from "../components/restaurant/floor/GuestWait";

export const Route = createFileRoute("/wait/$slug")({
  head: () => ({
    meta: [
      { title: "Join the waiting line — BookMyTime" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: WaitJoinRoute,
});

function WaitJoinRoute() {
  const { slug } = Route.useParams();
  return <GuestWait slug={slug} />;
}
