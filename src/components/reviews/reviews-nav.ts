// Shared section state of the Reviews module, so the sidebar group and the
// module body (rendered by each dashboard) stay in sync without each
// dashboard holding its own state.
import { useSyncExternalStore } from "react";

export const REVIEW_SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "businesses", label: "Businesses" },
  { id: "qr", label: "QR codes" },
  { id: "campaigns", label: "Campaigns" },
  { id: "analytics", label: "Analytics" },
  { id: "settings", label: "Settings" },
] as const;
export type ReviewSection = (typeof REVIEW_SECTIONS)[number]["id"];

const KEY = "bmt_reviews_section";
let current: ReviewSection = "overview";
try {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
  if (saved && REVIEW_SECTIONS.some((s) => s.id === saved)) current = saved as ReviewSection;
} catch {
  /* private mode */
}
const listeners = new Set<() => void>();

export function setReviewSection(section: ReviewSection): void {
  current = section;
  try {
    localStorage.setItem(KEY, section);
  } catch {
    /* private mode */
  }
  listeners.forEach((l) => l());
}

export function useReviewSection(): ReviewSection {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
    () => "overview" as ReviewSection,
  );
}
