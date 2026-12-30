import { Check, ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";

import { FloatingMenu } from "../../ui/floating-menu";

export function CenterModal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-[150] flex items-end justify-center bg-zinc-950/40 p-4 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-5 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold text-zinc-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-zinc-200 text-sm font-bold text-zinc-500"
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function PickMenu({
  value,
  options,
  onChange,
  label,
  block,
  disabled,
  tone,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  label: string;
  block?: boolean;
  disabled?: boolean;
  /** Replaces the default white button colors, for example a status tint. */
  tone?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  return (
    <div className={block ? "w-full" : undefined}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((state) => !state)}
        className={`flex cursor-pointer items-center justify-between gap-2 rounded-full border px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
          tone ?? "border-zinc-200 bg-white text-zinc-700"
        } ${block ? "w-full" : ""}`}
      >
        <span className="capitalize">{current?.label ?? value}</span>
        <ChevronDown className="h-3 w-3 text-zinc-400" />
      </button>
      <FloatingMenu
        open={open}
        onClose={() => setOpen(false)}
        matchWidth={!!block}
        menuWidth={block ? undefined : 180}
        estimatedHeight={Math.min(280, options.length * 36 + 12)}
        className="max-h-72 overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-xl"
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="option"
            aria-selected={option.value === value}
            onClick={() => {
              onChange(option.value);
              setOpen(false);
            }}
            className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold capitalize hover:bg-zinc-100 ${
              option.value === value ? "bg-zinc-50 text-zinc-950" : "text-zinc-700"
            }`}
          >
            {option.label}
            {option.value === value ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : null}
          </button>
        ))}
      </FloatingMenu>
    </div>
  );
}
