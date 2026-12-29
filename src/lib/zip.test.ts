import { describe, expect, it } from "vitest";

import { buildArt, DEFAULT_STANDEE } from "../components/restaurant/floor/qr-art";
import { crc32, fileName, zipFiles } from "./zip";

const text = (value: string) => new TextEncoder().encode(value);

describe("zip", () => {
  it("matches the standard CRC-32 check value", () => {
    expect(crc32(text("123456789"))).toBe(0xcbf43926);
  });

  it("writes one entry per file and an end record that counts them", () => {
    const zip = zipFiles([
      { name: "a.svg", data: text("first") },
      { name: "b.svg", data: text("second") },
    ]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.length - 12, true)).toBe(2);
    // The directory offset points at the first directory record.
    expect(view.getUint32(view.getUint32(zip.length - 6, true), true)).toBe(0x02014b50);
  });

  it("makes safe names that do not overwrite each other", () => {
    const taken = new Set<string>();
    expect(fileName("Table 4", "png", taken)).toBe("Table-4.png");
    expect(fileName("table 4", "png", taken)).toBe("table-4-2.png");
    expect(fileName("../<x>", "svg")).toBe("..-x.svg");
  });
});

describe("standee artwork", () => {
  const grid = { size: 2, data: [1, 0, 0, 1] };
  const input = {
    design: "standee" as const,
    restaurant: 'Tom & <Jerry> "Cafe"',
    table: "T-1",
    order: grid,
    games: grid,
    config: DEFAULT_STANDEE,
    icon: () => "",
  };

  it("escapes what the restaurant typed", () => {
    const { svg } = buildArt(input);
    expect(svg).toContain("Tom &amp; &lt;Jerry&gt; &quot;Cafe&quot;");
    expect(svg).not.toContain("<Jerry>");
  });

  it("prints one code even when Wi-Fi and games are offered inside it", () => {
    expect(buildArt(input).codes).toHaveLength(1);
    const wifi = { grid, ssid: "Guest", password: "secret" };
    const art = buildArt({ ...input, wifi, config: { ...DEFAULT_STANDEE, showPassword: true } });
    expect(art.codes).toHaveLength(1);
    expect(art.svg).toContain("Menu, order, Wi-Fi and games");
    expect(art.svg).not.toContain("secret");
  });
});
