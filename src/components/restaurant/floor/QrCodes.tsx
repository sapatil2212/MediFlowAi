// The table QR codes page: preview, pick, download and design the standee.

import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Gamepad2,
  IdCard,
  LoaderCircle,
  Palette,
  QrCode,
  RefreshCw,
  Search,
  ShoppingCart,
  Square,
  SquareCheck,
  UtensilsCrossed,
  Wifi,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import QRCode from "qrcode";
import { createElement, useCallback, useEffect, useMemo, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { listQrCodesServerFn, rotateQrTokenServerFn } from "../../../lib/restaurant-ops.server";
import { floorAllows, wifiPayload } from "../../../lib/restaurant-ops";
import { cn } from "../../../lib/utils";
import {
  buildArt,
  DEFAULT_STANDEE,
  type Art,
  type IconName,
  type QrDesign,
  type StandeeConfig,
} from "./qr-art";
import { downloadQr, embeddedFontCss, FORMATS, type PaperSize, type QrFormat } from "./qr-export";
import { StandeeDesigner } from "./StandeeDesigner";

type TableCode = { id: string; name: string; area: string; url: string };
type Data = {
  restaurantName: string;
  codes: TableCode[];
  wifi: { ssid: string; security: "wpa" | "open"; password: string } | null;
  logo: string;
};

const ICONS: Record<IconName, LucideIcon> = {
  order: ShoppingCart,
  wifi: Wifi,
  games: Gamepad2,
  logo: UtensilsCrossed,
};

function icon(name: IconName, x: number, y: number, size: number, color: string): string {
  return renderToStaticMarkup(
    createElement(ICONS[name], { x, y, width: size, height: size, color }),
  );
}

const DESIGNS: { id: QrDesign; label: string; icon: LucideIcon }[] = [
  { id: "card", label: "Table card", icon: IdCard },
  { id: "standee", label: "Standee", icon: Palette },
  { id: "qr", label: "QR only", icon: QrCode },
];

function storageKey(restaurant: string) {
  return `bmt_standee_${restaurant}`;
}

function grid(value: string) {
  return QRCode.create(value, { errorCorrectionLevel: "M" }).modules;
}

/** A sliding pill behind the chosen option. */
function Segments<T extends string>({
  id,
  options,
  value,
  onChange,
}: {
  id: string;
  options: { id: T; label: string; icon?: LucideIcon }[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="inline-flex max-w-full gap-1 overflow-x-auto rounded-full border border-zinc-200 bg-white p-1">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
          className={cn(
            "relative flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors",
            value === option.id ? "text-brand" : "text-zinc-500 hover:text-zinc-700",
          )}
        >
          {value === option.id ? (
            <motion.span layoutId={id} className="absolute inset-0 rounded-full bg-brand/10" />
          ) : null}
          {option.icon ? <option.icon className="relative h-3.5 w-3.5" /> : null}
          <span className="relative">{option.label}</span>
        </button>
      ))}
    </div>
  );
}

function Preview({ art, className }: { art: Art; className?: string }) {
  // The drawing escapes every piece of text it is given.
  return (
    <div
      aria-hidden
      className={cn("[&>svg]:h-auto [&>svg]:w-full", className)}
      dangerouslySetInnerHTML={{ __html: art.svg }}
    />
  );
}

export function QrSheet({ role }: { role: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"codes" | "standee">("codes");
  const [design, setDesign] = useState<QrDesign>("card");
  const [format, setFormat] = useState<QrFormat>("pdf");
  const [paper, setPaper] = useState<PaperSize>("a6");
  const [config, setConfig] = useState<StandeeConfig>(DEFAULT_STANDEE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [area, setArea] = useState("");
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [rotating, setRotating] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await listQrCodesServerFn();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setData(res);
      try {
        const saved = localStorage.getItem(storageKey(res.restaurantName));
        if (saved) setConfig({ ...DEFAULT_STANDEE, ...JSON.parse(saved) });
      } catch {
        // A damaged saved design just means starting from the default.
      }
    } catch {
      setError("Could not load the QR codes. Check your connection and reload.");
    }
  }, []);
  useEffect(() => void load(), [load]);

  function changeConfig(next: StandeeConfig) {
    setConfig(next);
    if (!data) return;
    try {
      localStorage.setItem(storageKey(data.restaurantName), JSON.stringify(next));
    } catch {
      setError("This browser is out of space, so the design will not be remembered.");
    }
  }

  const build = useCallback(
    (table: TableCode, which: QrDesign, fontCss?: string) => {
      const wifi = data!.wifi;
      return buildArt({
        design: which,
        restaurant: data!.restaurantName,
        table: table.name,
        order: grid(table.url),
        wifi:
          which === "standee" && wifi && config.wifiOn
            ? {
                grid: grid(wifiPayload(wifi.ssid, wifi.security, wifi.password)),
                ssid: wifi.ssid,
                password: wifi.password,
              }
            : null,
        games: which === "standee" && config.gamesOn ? grid(`${table.url}?view=play`) : null,
        config: { ...config, logo: config.logo || data!.logo },
        icon,
        fontCss,
      });
    },
    [data, config],
  );

  const areas = useMemo(
    () => [...new Set((data?.codes ?? []).map((code) => code.area).filter(Boolean))],
    [data],
  );
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.codes ?? []).filter(
      (code) => (!area || code.area === area) && (!q || code.name.toLowerCase().includes(q)),
    );
  }, [data, search, area]);
  const previews = useMemo(
    () => new Map(data ? shown.map((code) => [code.id, build(code, design)]) : []),
    [data, shown, design, build],
  );

  async function download(tables: TableCode[], which: QrDesign, as: QrFormat) {
    if (!tables.length || busy) return;
    setError(null);
    setBusy({ done: 0, total: tables.length });
    try {
      const fontCss = which === "qr" ? "" : await embeddedFontCss();
      await downloadQr({
        pieces: tables.map((table) => ({
          label: table.name,
          art: build(table, which, fontCss),
        })),
        design: which,
        format: as,
        paper,
        onStep: (done) => setBusy({ done, total: tables.length }),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The download could not be made");
    }
    setBusy(null);
  }

  if (!data) {
    return error ? (
      <p className="rounded-2xl border border-rose-100 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
        {error}
      </p>
    ) : (
      <p className="flex items-center justify-center gap-2 py-16 text-xs font-semibold text-zinc-400">
        <LoaderCircle className="h-4 w-4 animate-spin" /> Making your QR codes…
      </p>
    );
  }

  if (data.codes.length === 0) {
    return (
      <div className="rounded-3xl border border-dashed border-zinc-200 bg-white py-16 text-center">
        <QrCode className="mx-auto h-8 w-8 text-zinc-300" />
        <p className="mt-2 text-sm font-bold text-zinc-700">No tables yet</p>
        <p className="text-xs text-zinc-500">Add tables and each one gets its own QR code here.</p>
      </div>
    );
  }

  // Ticked tables, or everything on screen when nothing is ticked.
  const ticked = data.codes.filter((code) => selected.has(code.id));
  const targets = ticked.length ? ticked : shown;
  const allTicked = shown.length > 0 && shown.every((code) => selected.has(code.id));
  const current = data.codes[Math.min(index, data.codes.length - 1)];
  const toggle = (id: string) =>
    setSelected((before) => {
      const next = new Set(before);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const formatPicker = (
    <Segments id="qr-format" options={FORMATS} value={format} onChange={setFormat} />
  );
  const downloadButton = (tables: TableCode[], which: QrDesign, label: string) => (
    <motion.button
      type="button"
      whileTap={{ scale: 0.97 }}
      disabled={!!busy || !tables.length}
      onClick={() => void download(tables, which, format)}
      className="flex cursor-pointer items-center justify-center gap-2 rounded-full bg-brand px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-brand/90 disabled:opacity-50"
    >
      {busy ? (
        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <Download className="h-3.5 w-3.5" />
      )}
      {busy ? `Preparing ${busy.done} of ${busy.total}` : label}
    </motion.button>
  );

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-zinc-800">Table QR codes</h2>
          <p className="text-xs text-zinc-500">
            {data.codes.length} {data.codes.length === 1 ? "table" : "tables"} · guests scan to
            order and call staff
          </p>
        </div>
        <Segments
          id="qr-view"
          options={[
            { id: "codes", label: "All codes", icon: QrCode },
            { id: "standee", label: "Design standee", icon: Palette },
          ]}
          value={view}
          onChange={setView}
        />
      </div>

      {error ? (
        <p className="rounded-2xl border border-rose-100 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
          {error}
        </p>
      ) : null}

      {view === "standee" ? (
        <div className="grid items-start gap-4 lg:grid-cols-[320px_1fr]">
          <StandeeDesigner
            config={config}
            savedLogo={data.logo}
            wifiReady={!!data.wifi}
            paper={paper}
            onPaper={setPaper}
            onChange={changeConfig}
          />
          <div className="space-y-4 rounded-3xl border border-zinc-200 bg-slate-50 p-4 lg:sticky lg:top-4">
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                aria-label="Previous table"
                onClick={() => setIndex((index - 1 + data.codes.length) % data.codes.length)}
                className="cursor-pointer rounded-full border border-zinc-200 bg-white p-2 text-zinc-500 hover:text-brand"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-24 text-center text-xs font-bold text-zinc-700">
                {current.name}
              </span>
              <button
                type="button"
                aria-label="Next table"
                onClick={() => setIndex((index + 1) % data.codes.length)}
                className="cursor-pointer rounded-full border border-zinc-200 bg-white p-2 text-zinc-500 hover:text-brand"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <AnimatePresence mode="wait">
              <motion.div
                key={`${current.id}-${config.theme}`}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
                className="mx-auto max-w-sm overflow-hidden rounded-2xl shadow-lg shadow-zinc-200"
              >
                <Preview art={build(current, "standee")} />
              </motion.div>
            </AnimatePresence>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {formatPicker}
              {downloadButton([current], "standee", `Download ${current.name}`)}
              {data.codes.length > 1 ? (
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => void download(data.codes, "standee", format)}
                  className="cursor-pointer rounded-full border border-brand/20 bg-white px-4 py-2 text-xs font-bold text-brand hover:bg-brand/5 disabled:opacity-50"
                >
                  All {data.codes.length} tables
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="sticky top-0 z-20 space-y-3 rounded-3xl border border-zinc-200 bg-white/95 p-3 backdrop-blur">
            <div className="flex flex-wrap items-center gap-2">
              <Segments id="qr-design" options={DESIGNS} value={design} onChange={setDesign} />
              <div className="relative min-w-40 flex-1">
                <Search className="absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Find a table"
                  aria-label="Find a table"
                  className="w-full rounded-full border border-zinc-200 py-2 pl-9 pr-4 text-xs font-semibold focus:border-brand focus:outline-none"
                />
              </div>
              {areas.length > 1 ? (
                <select
                  aria-label="Dining area"
                  value={area}
                  onChange={(event) => setArea(event.target.value)}
                  className="rounded-full border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-600"
                >
                  <option value="">All areas</option>
                  {areas.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSelected(allTicked ? new Set() : new Set(shown.map((code) => code.id)))
                }
                className="mr-auto flex cursor-pointer items-center gap-1.5 px-1 text-xs font-bold text-zinc-600"
              >
                {allTicked ? (
                  <SquareCheck className="h-4 w-4 text-brand" />
                ) : (
                  <Square className="h-4 w-4 text-zinc-300" />
                )}
                {ticked.length ? `${ticked.length} selected` : "Select all"}
              </button>
              {formatPicker}
              {downloadButton(
                targets,
                design,
                ticked.length ? `Download ${ticked.length}` : `Download all ${targets.length}`,
              )}
            </div>
            {design === "standee" ? (
              <p className="text-[11px] text-zinc-500">
                Change the logo, text and colour under Design standee.
              </p>
            ) : null}
          </div>

          {shown.length === 0 ? (
            <p className="py-10 text-center text-xs font-semibold text-zinc-400">
              No tables match.
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            <AnimatePresence>
              {shown.map((code, position) => {
                const art = previews.get(code.id);
                const on = selected.has(code.id);
                return (
                  <motion.article
                    key={code.id}
                    layout
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    transition={{ delay: Math.min(position, 8) * 0.04 }}
                    whileHover={{ y: -3 }}
                    className={cn(
                      "rounded-3xl border bg-white p-3 transition-shadow hover:shadow-md",
                      on ? "border-brand/40 ring-2 ring-brand/15" : "border-zinc-200",
                    )}
                  >
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggle(code.id)}
                      className="flex w-full cursor-pointer items-center gap-2 text-left"
                    >
                      {on ? (
                        <SquareCheck className="h-4 w-4 shrink-0 text-brand" />
                      ) : (
                        <Square className="h-4 w-4 shrink-0 text-zinc-300" />
                      )}
                      <span className="truncate text-sm font-bold text-zinc-800">{code.name}</span>
                      {code.area ? (
                        <span className="ml-auto truncate rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-500">
                          {code.area}
                        </span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      aria-label={`Select ${code.name}`}
                      onClick={() => toggle(code.id)}
                      className="mt-2 block w-full cursor-pointer rounded-2xl bg-slate-50 p-3"
                    >
                      {art ? (
                        <Preview
                          art={art}
                          className="mx-auto max-w-[190px] overflow-hidden rounded-xl shadow-sm"
                        />
                      ) : null}
                    </button>
                    <div className="mt-2 grid grid-cols-4 gap-1">
                      {FORMATS.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          aria-label={`Download ${code.name} as ${item.label}`}
                          disabled={!!busy}
                          onClick={() => void download([code], design, item.id)}
                          className="cursor-pointer rounded-full bg-brand/5 py-1.5 text-[10px] font-bold text-brand transition-colors hover:bg-brand/15 disabled:opacity-50"
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[11px] font-bold text-zinc-500">
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(code.url).then(() => {
                            setCopied(code.id);
                            window.setTimeout(() => setCopied(null), 1800);
                          });
                        }}
                        className="flex cursor-pointer items-center gap-1 hover:text-brand"
                      >
                        {copied === code.id ? (
                          <Check className="h-3 w-3" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copied === code.id ? "Copied" : "Copy link"}
                      </button>
                      <a
                        href={code.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 hover:text-brand"
                      >
                        <ExternalLink className="h-3 w-3" /> Open
                      </a>
                      {floorAllows(role, "qr.rotate") ? (
                        <button
                          type="button"
                          title="The printed code stops working"
                          onClick={() => {
                            if (rotating !== code.id) {
                              setRotating(code.id);
                              return;
                            }
                            setRotating(null);
                            void rotateQrTokenServerFn({ data: { id: code.id } }).then((res) => {
                              if (!res.ok) setError(res.error);
                              else void load();
                            });
                          }}
                          onBlur={() => setRotating(null)}
                          className={cn(
                            "flex cursor-pointer items-center gap-1",
                            rotating === code.id ? "text-rose-600" : "hover:text-brand",
                          )}
                        >
                          <RefreshCw className="h-3 w-3" />
                          {rotating === code.id ? "Tap to confirm" : "New code"}
                        </button>
                      ) : null}
                    </div>
                  </motion.article>
                );
              })}
            </AnimatePresence>
          </div>
        </>
      )}
    </section>
  );
}
