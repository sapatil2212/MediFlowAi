import { createFileRoute } from "@tanstack/react-router";

import { WaitErrorPanel, WaitTrack } from "../components/restaurant/floor/GuestWait";

export const Route = createFileRoute("/wait/my/$key")({
  errorComponent: ({ reset }) => <WaitErrorPanel onRetry={reset} />,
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
