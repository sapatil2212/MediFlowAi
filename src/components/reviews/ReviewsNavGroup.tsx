// The "Reviews" group in a dashboard sidebar. It expands automatically while
// the Reviews tab is open, and the user can still collapse it.
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Star } from "lucide-react";
import {
  REVIEW_SECTIONS,
  setReviewSection,
  useReviewSection,
  type ReviewSection,
} from "./reviews-nav";

export function ReviewsNavGroup({
  active,
  onOpen,
}: {
  /** True while the dashboard's Reviews tab is showing. */
  active: boolean;
  /** Switches the dashboard to its Reviews tab. */
  onOpen: () => void;
}) {
  const section = useReviewSection();
  const [open, setOpen] = useState(active);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);
  // The group sits at the bottom of the sidebar; bring its options into view
  // inside the scrolling sidebar when it opens.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() =>
      listRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const go = (s: ReviewSection) => {
    setReviewSection(s);
    onOpen();
  };

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          if (!active) {
            onOpen();
            setOpen(true);
          } else {
            setOpen((v) => !v);
          }
        }}
        aria-expanded={open}
        className={`flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-xs font-semibold transition-all cursor-pointer ${
          active && !open
            ? "bg-zinc-950 text-white"
            : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
        }`}
      >
        <Star className="h-4 w-4" />
        <span className="flex-1 text-left">Reviews</span>
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div ref={listRef} className="mt-1 ml-6 space-y-0.5 border-l border-zinc-200 pl-2">
          {REVIEW_SECTIONS.map((s) => {
            const on = active && section === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => go(s.id)}
                className={`flex w-full items-center rounded-full px-3 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                  on
                    ? "bg-zinc-950 text-white"
                    : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                }`}
              >
                {s.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
