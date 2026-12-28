import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { PublicQueueScreen } from "../components/medical/PublicQueueScreen";

export const Route = createFileRoute("/$clinicSlug/waiting-room")({
  head: () => ({
    meta: [
      { title: "Waiting room — BookMyTime" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: WaitingRoomRoute,
});

function WaitingRoomRoute() {
  const { clinicSlug } = Route.useParams();
  const [doctorId, setDoctorId] = useState<string | undefined>(undefined);
  const [locationId, setLocationId] = useState<string | undefined>(undefined);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setDoctorId(params.get("doctorId") || undefined);
    setLocationId(params.get("locationId") || undefined);
  }, []);
  return <PublicQueueScreen slug={clinicSlug} doctorId={doctorId} locationId={locationId} />;
}
