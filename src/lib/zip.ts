// A small ZIP writer for bulk downloads. Files are stored uncompressed: the
// images it carries are already compressed, so no library is needed.

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Keeps a name usable as a file name, and different from the ones already taken. */
export function fileName(label: string, extension: string, taken: Set<string> = new Set()): string {
  const base =
    label
      // eslint-disable-next-line no-control-regex
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
      .trim()
      .replace(/\s+/g, "-")
      .slice(0, 60) || "qr";
  let name = `${base}.${extension}`;
  for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${base}-${n}.${extension}`;
  taken.add(name.toLowerCase());
  return name;
}

export function zipFiles(files: { name: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;

  // ZIP numbers are little endian; bit 11 of the flags marks UTF-8 names.
  const record = (fields: [size: 2 | 4, value: number][]) => {
    const out = new Uint8Array(fields.reduce((n, [size]) => n + size, 0));
    const view = new DataView(out.buffer);
    let at = 0;
    for (const [size, value] of fields) {
      if (size === 2) view.setUint16(at, value, true);
      else view.setUint32(at, value, true);
      at += size;
    }
    return out;
  };

  for (const file of files) {
    const name = encoder.encode(file.name);
    const shared: [2 | 4, number][] = [
      [2, 20],
      [2, 0x0800],
      [2, 0],
      [2, 0],
      [2, 0x21],
      [4, crc32(file.data)],
      [4, file.data.length],
      [4, file.data.length],
      [2, name.length],
      [2, 0],
    ];
    const local = record([[4, 0x04034b50], ...shared]);
    directory.push(
      record([[4, 0x02014b50], [2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]),
      name,
    );
    parts.push(local, name, file.data);
    offset += local.length + name.length + file.data.length;
  }

  const directorySize = directory.reduce((n, part) => n + part.length, 0);
  const end = record([
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, files.length],
    [2, files.length],
    [4, directorySize],
    [4, offset],
    [2, 0],
  ]);

  const all = [...parts, ...directory, end];
  const out = new Uint8Array(all.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
