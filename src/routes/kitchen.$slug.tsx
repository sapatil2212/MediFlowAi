import { createFileRoute } from "@tanstack/react-router";

import { KitchenBoard } from "../components/restaurant/floor/KitchenBoard";
import { NewOrderAlert } from "../components/restaurant/floor/NewOrderAlert";

/**
 * The kitchen's own screen. The restaurant name in the address is for people;
 * which orders show is decided by the signed-in staff account, never the URL.
 */
export const Route = createFileRoute("/kitchen/$slug")({
  head: () => ({
    meta: [
      { title: "Live kitchen — BookMyTime" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: () => (
    <>
      <KitchenBoard fullScreen />
      <NewOrderAlert />
    </>
  ),
});
