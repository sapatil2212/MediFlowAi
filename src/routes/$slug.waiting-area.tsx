import { createFileRoute } from "@tanstack/react-router";

import { WaitErrorPanel, WaitScreen } from "../components/restaurant/floor/GuestWait";

export const Route = createFileRoute("/$slug/waiting-area")({
  errorComponent: ({ reset }) => <WaitErrorPanel onRetry={reset} />,
  head: () => ({
    meta: [
      { title: "Waiting area — BookMyTime" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: WaitingAreaScreenRoute,
});

function WaitingAreaScreenRoute() {
  const { slug } = Route.useParams();
  return <WaitScreen slug={slug} />;
}
