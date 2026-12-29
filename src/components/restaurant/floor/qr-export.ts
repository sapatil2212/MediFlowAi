// Turns QR artwork into PNG, JPEG, SVG and PDF downloads, one or many.

import inter500 from "@fontsource/inter/files/inter-latin-500-normal.woff2?url";
import inter700 from "@fontsource/inter/files/inter-latin-700-normal.woff2?url";

import { fileName, zipFiles } from "../../../lib/zip";
import type { Art, QrDesign } from "./qr-art";

export type QrFormat = "png" | "jpeg" | "svg" | "pdf";

export const FORMATS: { id: QrFormat; label: string }[] = [
  { id: "png", label: "PNG" },
  { id: "jpeg", label: "JPEG" },
  { id: "svg", label: "SVG" },
  { id: "pdf", label: "PDF" },
];

export type PaperSize = "a6" | "a5" | "a4";

const PAPER: Record<PaperSize, [number, number]> = {
  a6: [105, 148.5],
  a5: [148, 210],
  a4: [210, 297],
};

export interface Piece {
  label: string;
  art: Art;
}

/** An image drawn from SVG cannot see the page's fonts, so they travel inside it. */
let fonts: Promise<string> | null = null;
export function embeddedFontCss(): Promise<string> {
  fonts ??= Promise.all(
    [
      [500, inter500],
      [700, inter700],
    ].map(async ([weight, url]) => {
      const bytes = new Uint8Array(await (await fetch(url as string)).arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return `@font-face{font-family:Inter;font-weight:${weight};src:url(data:font/woff2;base64,${btoa(binary)}) format("woff2")}`;
    }),
  )
    .then((rules) => rules.join(""))
    .catch(() => {
      fonts = null;
      return "";
    });
  return fonts;
}

function pixelWidth(design: QrDesign, paper: PaperSize): number {
  // 300 dots per inch on the chosen paper for standees.
  if (design === "standee") return Math.round((PAPER[paper][0] / 25.4) * 300);
  return 1200;
}

async function toCanvas(art: Art, width: number): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(new Blob([art.svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.round((width * art.height) / art.width);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot draw images");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function toImage(art: Art, width: number, type: "png" | "jpeg"): Promise<Blob> {
  const canvas = await toCanvas(art, width);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("The image could not be made"))),
      `image/${type}`,
      0.95,
    ),
  );
}

/**
 * One standee per page at its paper size. Plain codes and cards print several to
 * an A4 sheet when there is more than one.
 */
async function toPdf(
  pieces: Piece[],
  design: QrDesign,
  paper: PaperSize,
  onStep?: (done: number) => void,
): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const sheet = design !== "standee" && pieces.length > 1;
  const columns = !sheet ? 1 : design === "card" ? 2 : 3;
  const rows = !sheet ? 1 : design === "card" ? 2 : 4;
  const first = pieces[0].art;
  const cell = !sheet
    ? design === "standee"
      ? PAPER[paper]
      : [100, (100 * first.height) / first.width]
    : design === "card"
      ? [92, 115]
      : [62, 62];
  const page = sheet ? PAPER.a4 : (cell as [number, number]);
  const doc = new jsPDF({
    unit: "mm",
    format: [page[0], page[1]],
    orientation: page[0] > page[1] ? "landscape" : "portrait",
  });
  const marginX = (page[0] - columns * cell[0]) / 2;
  const marginY = (page[1] - rows * cell[1]) / 2;

  for (let i = 0; i < pieces.length; i += 1) {
    const slot = i % (columns * rows);
    if (i > 0 && slot === 0) doc.addPage();
    const x = marginX + (slot % columns) * cell[0];
    const y = marginY + Math.floor(slot / columns) * cell[1];
    const { art } = pieces[i];
    const scale = cell[0] / art.width;
    if (design !== "qr") {
      const canvas = await toCanvas(art, pixelWidth(design, paper));
      doc.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", x, y, cell[0], cell[1]);
    }
    // The codes are drawn again as vectors so they stay sharp at any size.
    doc.setFillColor(43, 52, 69);
    for (const place of art.codes) {
      const unit = (place.side / place.grid.size) * scale;
      const left = x + place.x * scale;
      const top = y + place.y * scale;
      for (let row = 0; row < place.grid.size; row += 1) {
        for (let col = 0; col < place.grid.size; col += 1) {
          if (!place.grid.data[row * place.grid.size + col]) continue;
          // Join neighbours in a row so no hairlines show between them.
          let run = 1;
          while (col + run < place.grid.size && place.grid.data[row * place.grid.size + col + run])
            run += 1;
          doc.rect(left + col * unit, top + row * unit, run * unit, unit, "F");
          col += run - 1;
        }
      }
    }
    if (sheet) {
      doc.setDrawColor(225).setLineWidth(0.2).rect(x, y, cell[0], cell[1]);
      if (design === "qr") {
        doc.setFontSize(9).setTextColor(90);
        doc.text(pieces[i].label, x + cell[0] / 2, y + cell[1] - 2.5, { align: "center" });
      }
    }
    onStep?.(i + 1);
  }
  return doc.output("blob");
}

function save(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  // Some browsers read the file after the click returns.
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** One table saves a single file; several save one PDF, or a ZIP of images. */
export async function downloadQr(options: {
  pieces: Piece[];
  design: QrDesign;
  format: QrFormat;
  paper: PaperSize;
  onStep?: (done: number) => void;
}) {
  const { pieces, design, format, paper, onStep } = options;
  if (pieces.length === 0) return;
  const many = pieces.length > 1;
  const bundle = `table-${design === "qr" ? "qr-codes" : design === "card" ? "qr-cards" : "standees"}`;
  if (format === "pdf") {
    const blob = await toPdf(pieces, design, paper, onStep);
    save(blob, fileName(many ? bundle : pieces[0].label, "pdf"));
    return;
  }
  const taken = new Set<string>();
  const files: { name: string; data: Uint8Array }[] = [];
  for (let i = 0; i < pieces.length; i += 1) {
    const { art, label } = pieces[i];
    const blob =
      format === "svg"
        ? new Blob([art.svg], { type: "image/svg+xml" })
        : await toImage(art, pixelWidth(design, paper), format);
    const name = fileName(label, format === "jpeg" ? "jpg" : format, taken);
    onStep?.(i + 1);
    if (!many) {
      save(blob, name);
      return;
    }
    files.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
  }
  save(new Blob([zipFiles(files)], { type: "application/zip" }), `${bundle}-${format}.zip`);
}
