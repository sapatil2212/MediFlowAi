/**
 * reviews-qr.server.ts — SERVER ONLY. QR images for review links.
 *
 * Error correction H (tolerates the ~22% centre logo), margin 2. The SVG is
 * 512 px; the PNG is rasterised from it in the browser at 1024 px so the logo
 * appears in both formats. The logo is embedded as a data URL: an uploaded
 * logo already is one, and an https logo is fetched only from the app's own
 * image host, so a stored URL can never make the server call another address.
 */
import QRCode from "qrcode";
import { isHexColor } from "./reviews-model";

const LOGO_HOSTS = ["res.cloudinary.com"];
const LOGO_MAX_BYTES = 330_000;

async function logoAsDataUrl(logoUrl: string | null | undefined): Promise<string | null> {
  const v = String(logoUrl ?? "").trim();
  if (!v) return null;
  if (/^data:image\/(png|jpeg|webp);base64,/.test(v)) return v;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !LOGO_HOSTS.includes(url.hostname)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000), redirect: "error" });
    const type = String(res.headers.get("content-type") || "")
      .split(";")[0]
      .trim();
    if (!res.ok || !/^image\/(png|jpeg|webp)$/.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > LOGO_MAX_BYTES) return null;
    return `data:${type};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

/** True when the business logo can be placed inside a QR code. */
export async function canEmbedLogo(logoUrl: string | null | undefined): Promise<boolean> {
  return (await logoAsDataUrl(logoUrl)) !== null;
}

export async function buildQrSvg(input: {
  url: string;
  fgColor: string;
  bgColor: string;
  logoUrl?: string | null;
  includeLogo?: boolean;
}): Promise<string> {
  const fg = isHexColor(input.fgColor) ? input.fgColor : "#000000";
  const bg = isHexColor(input.bgColor) ? input.bgColor : "#FFFFFF";
  let svg = await QRCode.toString(input.url, {
    type: "svg",
    errorCorrectionLevel: "H",
    margin: 2,
    width: 512,
    color: { dark: `${fg}ff`, light: `${bg}ff` },
  });
  if (!input.includeLogo) return svg;
  const logo = await logoAsDataUrl(input.logoUrl);
  if (!logo) return svg;
  const m = /viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/.exec(svg);
  const size = m ? Number(m[1]) : 0;
  if (!size) return svg;
  const box = size * 0.22;
  const at = (size - box) / 2;
  const pad = box * 0.1;
  const overlay =
    `<rect x="${at}" y="${at}" width="${box}" height="${box}" rx="${box * 0.18}" fill="${bg}"/>` +
    `<image x="${at + pad}" y="${at + pad}" width="${box - pad * 2}" height="${box - pad * 2}" ` +
    `preserveAspectRatio="xMidYMid meet" href="${logo}"/>`;
  svg = svg.replace(/<\/svg>\s*$/, `${overlay}</svg>`);
  return svg;
}

/** A safe download file name from a label. */
export function qrFileName(label: string, ext: "png" | "svg"): string {
  const base = String(label || "review-qr")
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9 _-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60);
  return `${base || "review-qr"}.${ext}`;
}
