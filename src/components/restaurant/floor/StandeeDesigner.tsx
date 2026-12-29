// The form for the table standee. The preview beside it is drawn by the page.

import { ImagePlus, RotateCcw, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "../../../lib/utils";
import { imageToDataUrl } from "./files";
import { DEFAULT_STANDEE, THEMES, type StandeeConfig, type ThemeId } from "./qr-art";
import type { PaperSize } from "./qr-export";

const input =
  "mt-1 block w-full rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-zinc-800 transition-colors focus:border-brand focus:outline-none";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-400">
      {label}
      {children}
    </label>
  );
}

export function StandeeDesigner({
  config,
  savedLogo,
  paper,
  onPaper,
  onChange,
}: {
  config: StandeeConfig;
  savedLogo: string;
  paper: PaperSize;
  onPaper: (next: PaperSize) => void;
  onChange: (next: StandeeConfig) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof StandeeConfig>(key: K, value: StandeeConfig[K]) =>
    onChange({ ...config, [key]: value });
  const logo = config.logo || savedLogo;

  return (
    <div className="space-y-4 rounded-3xl border border-zinc-200 bg-white p-5">
      <div className="flex items-center gap-3">
        <span className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border border-dashed border-zinc-200 bg-zinc-50">
          {logo ? (
            <img src={logo} alt="Standee logo" className="h-full w-full object-contain" />
          ) : (
            <ImagePlus className="h-5 w-5 text-zinc-300" />
          )}
        </span>
        <div className="space-y-1">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-brand/10 px-3.5 py-2 text-xs font-bold text-brand hover:bg-brand/15">
            <ImagePlus className="h-3.5 w-3.5" />
            {logo ? "Change logo" : "Add logo"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                setError(null);
                imageToDataUrl(file, 600, "image/png")
                  .then((data) => set("logo", data))
                  .catch((err: Error) => setError(err.message));
              }}
            />
          </label>
          {config.logo ? (
            <button
              type="button"
              onClick={() => set("logo", "")}
              className="flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-zinc-400 hover:text-rose-600"
            >
              <Trash2 className="h-3 w-3" /> Remove
            </button>
          ) : null}
          {error ? <p className="text-[11px] font-semibold text-rose-600">{error}</p> : null}
        </div>
      </div>

      <div>
        <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Colour</p>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {(Object.keys(THEMES) as ThemeId[]).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={config.theme === id}
              onClick={() => set("theme", id)}
              className={cn(
                "flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold transition-all hover:-translate-y-0.5",
                config.theme === id
                  ? "border-brand/30 bg-brand/5 text-brand"
                  : "border-zinc-200 text-zinc-500",
              )}
            >
              <span
                className="h-3.5 w-3.5 rounded-full border border-black/5"
                style={{ background: THEMES[id].soft }}
              />
              {THEMES[id].label}
            </button>
          ))}
        </div>
      </div>

      <Field label="Headline">
        <input
          value={config.headline}
          maxLength={40}
          onChange={(event) => set("headline", event.target.value)}
          className={input}
        />
      </Field>
      <Field label="Order button text">
        <input
          value={config.orderLabel}
          maxLength={18}
          onChange={(event) => set("orderLabel", event.target.value)}
          className={input}
        />
      </Field>
      <p className="rounded-2xl bg-zinc-50 px-3 py-2 text-[11px] font-semibold leading-relaxed text-zinc-500">
        One code on the standee. After the scan, guests get the menu, ordering, Wi-Fi and games.
      </p>

      <Field label="Bottom line">
        <input
          value={config.footer}
          maxLength={60}
          onChange={(event) => set("footer", event.target.value)}
          className={input}
        />
      </Field>
      <Field label="Print size">
        <select
          value={paper}
          onChange={(event) => onPaper(event.target.value as PaperSize)}
          className={input}
        >
          <option value="a6">A6 · 105 × 148 mm</option>
          <option value="a5">A5 · 148 × 210 mm</option>
          <option value="a4">A4 · 210 × 297 mm</option>
        </select>
      </Field>

      <button
        type="button"
        onClick={() => onChange(DEFAULT_STANDEE)}
        className="flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-zinc-400 hover:text-zinc-700"
      >
        <RotateCcw className="h-3 w-3" /> Reset the design
      </button>
    </div>
  );
}
