// Draws the three table QR designs as SVG. The same drawing is shown on screen
// and downloaded, so what is previewed is what gets printed.

export type QrDesign = "qr" | "card" | "standee";

/** A QR code as its grid of dark squares. */
export interface QrGrid {
  size: number;
  data: ArrayLike<number>;
}

export interface QrPlacement {
  grid: QrGrid;
  x: number;
  y: number;
  side: number;
}

export interface Art {
  width: number;
  height: number;
  svg: string;
  /** Where the codes sit, so a PDF can redraw them as sharp vectors. */
  codes: QrPlacement[];
}

export const THEMES = {
  sky: { label: "Sky", bg: "#eff6ff", soft: "#dbeafe", accent: "#2f6fc4" },
  blush: { label: "Blush", bg: "#fff3f4", soft: "#ffe4e6", accent: "#c4556b" },
  mint: { label: "Mint", bg: "#effbf5", soft: "#d5f3e4", accent: "#2f8a68" },
  lavender: { label: "Lavender", bg: "#f6f4ff", soft: "#e9e5fd", accent: "#7465bd" },
  sand: { label: "Sand", bg: "#fdf8ee", soft: "#f8ecd2", accent: "#a5742a" },
} as const;

export type ThemeId = keyof typeof THEMES;

export interface StandeeConfig {
  theme: ThemeId;
  headline: string;
  orderLabel: string;
  wifiOn: boolean;
  wifiLabel: string;
  showPassword: boolean;
  gamesOn: boolean;
  gamesLabel: string;
  footer: string;
  /** Data URL; empty falls back to the logo saved for bills. */
  logo: string;
}

export const DEFAULT_STANDEE: StandeeConfig = {
  theme: "sky",
  headline: "Scan. Order. Enjoy.",
  orderLabel: "Order now",
  wifiOn: true,
  wifiLabel: "Connect Wi-Fi",
  showPassword: false,
  gamesOn: true,
  gamesLabel: "Play games",
  footer: "Thank you for dining with us",
  logo: "",
};

export type IconName = "order" | "wifi" | "games" | "logo";

export interface ArtInput {
  design: QrDesign;
  restaurant: string;
  table: string;
  order: QrGrid;
  wifi?: { grid: QrGrid; ssid: string; password: string } | null;
  games?: QrGrid | null;
  config: StandeeConfig;
  /** Returns the app's icon as nested SVG markup. */
  icon: (name: IconName, x: number, y: number, size: number, color: string) => string;
  /** @font-face rules, needed only in downloaded files. */
  fontCss?: string;
}

const INK = "#2b3445";
const MUTED = "#6b7280";
const FONT = "Inter, ui-sans-serif, system-ui, sans-serif";

export function escapeXml(value: string): string {
  // XML forbids most control characters, so they are dropped first.
  return (
    value
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  );
}

/** A font size that keeps one line of text inside the given width. */
function fit(value: string, width: number, size: number): number {
  return Math.min(size, Math.floor(width / (Math.max(1, value.length) * 0.58)));
}

function text(
  value: string,
  x: number,
  y: number,
  size: number,
  opts: { width: number; color?: string; weight?: number; anchor?: "start" | "middle" },
): string {
  if (!value) return "";
  return `<text x="${x}" y="${y}" font-size="${fit(value, opts.width, size)}" font-weight="${opts.weight ?? 700}" fill="${opts.color ?? INK}" text-anchor="${opts.anchor ?? "middle"}">${escapeXml(value)}</text>`;
}

function box(x: number, y: number, w: number, h: number, r: number, fill: string): string {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`;
}

function code(place: QrPlacement): string {
  const { grid, x, y, side } = place;
  let path = "";
  for (let row = 0; row < grid.size; row += 1) {
    for (let col = 0; col < grid.size; col += 1) {
      if (grid.data[row * grid.size + col]) path += `M${col} ${row}h1v1h-1z`;
    }
  }
  return `<path transform="translate(${x} ${y}) scale(${side / grid.size})" d="${path}" fill="${INK}" shape-rendering="crispEdges"/>`;
}

export function buildArt(input: ArtInput): Art {
  const { design, restaurant, table, config, icon } = input;
  const theme = THEMES[config.theme] ?? THEMES.sky;
  const codes: QrPlacement[] = [];
  const place = (grid: QrGrid, x: number, y: number, side: number) => {
    const placement = { grid, x, y, side };
    codes.push(placement);
    return code(placement);
  };
  const done = (width: number, height: number, body: string): Art => ({
    width,
    height,
    codes,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}">${input.fontCss ? `<style>${input.fontCss}</style>` : ""}${body}</svg>`,
  });

  if (design === "qr") {
    return done(
      1000,
      1000,
      box(0, 0, 1000, 1000, 0, "#ffffff") + place(input.order, 100, 100, 800),
    );
  }

  if (design === "card") {
    return done(
      800,
      1000,
      box(0, 0, 800, 1000, 0, "#ffffff") +
        box(0, 0, 800, 200, 0, theme.bg) +
        text(restaurant, 400, 90, 48, { width: 700 }) +
        text(table, 400, 160, 40, { width: 600, color: theme.accent }) +
        place(input.order, 120, 250, 560) +
        text(config.headline, 400, 890, 40, { width: 700 }) +
        text("Scan to see the menu, order and call staff", 400, 945, 28, {
          width: 700,
          color: MUTED,
          weight: 500,
        }),
    );
  }

  const logo = config.logo.startsWith("data:image/")
    ? `<image x="420" y="52" width="210" height="150" preserveAspectRatio="xMidYMid meet" href="${escapeXml(config.logo)}"/>`
    : `<circle cx="525" cy="127" r="76" fill="#ffffff"/>${icon("logo", 485, 87, 80, theme.accent)}`;

  const extras = [
    input.wifi
      ? {
          grid: input.wifi.grid,
          label: config.wifiLabel,
          name: "wifi" as const,
          note:
            config.showPassword && input.wifi.password
              ? `${input.wifi.ssid} · ${input.wifi.password}`
              : input.wifi.ssid,
        }
      : null,
    input.games
      ? {
          grid: input.games,
          label: config.gamesLabel,
          name: "games" as const,
          note: "While you wait",
        }
      : null,
  ].filter((item) => item !== null);

  const main = extras.length
    ? { cardTop: 462, cardHeight: 640, side: 460, qrTop: 510, buttonTop: 1000 }
    : { cardTop: 480, cardHeight: 860, side: 640, qrTop: 540, buttonTop: 1220 };

  const tagWidth = Math.min(600, Math.max(220, table.length * 24 + 90));
  const labelWidth = fit(config.orderLabel, 300, 36) * config.orderLabel.length * 0.58;
  const buttonWidth = Math.max(280, labelWidth + 130);
  const buttonLeft = 525 - (labelWidth + 58) / 2;

  let body =
    box(0, 0, 1050, 1485, 0, theme.bg) +
    `<circle cx="40" cy="30" r="190" fill="${theme.soft}" opacity="0.7"/>` +
    `<circle cx="1030" cy="330" r="130" fill="${theme.soft}" opacity="0.7"/>` +
    logo +
    text(restaurant, 525, 280, 60, { width: 900 }) +
    box(525 - tagWidth / 2, 308, tagWidth, 66, 33, theme.soft) +
    text(table, 525, 353, 36, { width: tagWidth - 40, color: theme.accent }) +
    text(config.headline, 525, 436, 44, { width: 920 }) +
    box(165, main.cardTop, 720, main.cardHeight, 48, "#ffffff") +
    place(input.order, 525 - main.side / 2, main.qrTop, main.side) +
    box(525 - buttonWidth / 2, main.buttonTop, buttonWidth, 76, 38, theme.accent) +
    icon("order", buttonLeft, main.buttonTop + 17, 42, "#ffffff") +
    text(config.orderLabel, buttonLeft + 58, main.buttonTop + 51, 36, {
      width: 300,
      color: "#ffffff",
      anchor: "start",
    });

  extras.forEach((extra, index) => {
    const x = extras.length === 1 ? 315 : 90 + index * 450;
    const width = 420;
    const textWidth = fit(extra.label, 320, 32) * extra.label.length * 0.58;
    const left = x + width / 2 - (textWidth + 46) / 2;
    body +=
      box(x, 1122, width, 300, 36, "#ffffff") +
      place(extra.grid, x + 123, 1142, 174) +
      icon(extra.name, left, 1331, 36, theme.accent) +
      text(extra.label, left + 46, 1360, 32, { width: 320, anchor: "start" }) +
      text(extra.note, x + width / 2, 1400, 22, { width: 380, color: MUTED, weight: 500 });
  });

  body += text(config.footer, 525, 1460, 28, { width: 940, color: MUTED, weight: 500 });
  return done(1050, 1485, body);
}
