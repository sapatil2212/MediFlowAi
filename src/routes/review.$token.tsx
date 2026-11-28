import { createFileRoute } from "@tanstack/react-router";
import { PublicReviewPage } from "../components/reviews/PublicReviewPage";

// Public, unauthenticated review page. The token in the path is the entire
// access credential; the business is resolved from the token's own row.
export const Route = createFileRoute("/review/$token")({
  head: () => ({
    meta: [
      { title: "Share your experience — BookMyTime" },
      { name: "description", content: "Leave a review and follow us." },
      // Review links should never be indexed or previewed.
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: ReviewRoute,
});

function ReviewRoute() {
  const { token } = Route.useParams();
  return <PublicReviewPage token={token} />;
}
