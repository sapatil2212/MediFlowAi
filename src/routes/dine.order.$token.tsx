import { createFileRoute } from "@tanstack/react-router";

import { GuestOrder } from "../components/restaurant/floor/GuestDine";

export const Route = createFileRoute("/dine/order/$token")({
  head: () => ({
    meta: [
      { title: "Your order — BookMyTime" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: DineOrderRoute,
});

function DineOrderRoute() {
  const { token } = Route.useParams();
  return <GuestOrder token={token} />;
}
