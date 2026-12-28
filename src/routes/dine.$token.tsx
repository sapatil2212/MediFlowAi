import { createFileRoute } from "@tanstack/react-router";

import { GuestDine } from "../components/restaurant/floor/GuestDine";

export const Route = createFileRoute("/dine/$token")({
  head: () => ({
    meta: [
      { title: "Table menu — BookMyTime" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: DineRoute,
});

function DineRoute() {
  const { token } = Route.useParams();
  return <GuestDine token={token} />;
}
