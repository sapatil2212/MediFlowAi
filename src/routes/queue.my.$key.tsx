import { createFileRoute } from "@tanstack/react-router";
import { PatientQueuePage } from "../components/medical/PatientQueuePage";

export const Route = createFileRoute("/queue/my/$key")({
  head: () => ({
    meta: [{ title: "Your queue — BookMyTime" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: PatientQueueRoute,
});

function PatientQueueRoute() {
  const { key } = Route.useParams();
  return <PatientQueuePage queueKey={key} />;
}
