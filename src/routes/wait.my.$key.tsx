import { createFileRoute } from "@tanstack/react-router";

import { WaitTrack } from "../components/restaurant/floor/GuestWait";

export const Route = createFileRoute("/wait/my/$key")({
  head: () => ({
    meta: [
      { title: "Your place in line — BookMyTime" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: WaitTrackRoute,
});

function WaitTrackRoute() {
  const { key } = Route.useParams();
  return <WaitTrack trackKey={key} />;
}
