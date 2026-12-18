import { deflateSync, inflateSync } from "node:zlib";

export type Bitmap = { width: number; height: number; pixels: Uint8Array };
export type Rect = { x: number; y: number; width: number; height: number };
export type Rgba = readonly [number, number, number, number];

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_SAMPLES = 4;
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

export function decodePng(base64: string): Bitmap | undefined {
  try {
    return decode(Buffer.from(base64, "base64"));
  } catch {
    return undefined;
  }
}

function decode(bytes: Buffer): Bitmap | undefined {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(SIGNATURE)) return;
  let width = 0, height = 0, depth = 0, color = 0, interlace = 0;
  let palette: Buffer | undefined, transparency: Buffer | undefined;
  const data: Buffer[] = [];
  for (let offset = 8; offset + 8 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8];
      color = body[9];
      interlace = body[12];
    } else if (type === "PLTE") palette = body;
    else if (type === "tRNS") transparency = body;
    else if (type === "IDAT") data.push(body);
    else if (type === "IEND") break;
  }
  const channels = CHANNELS[color];
  if (!width || !height || !channels || interlace !== 0 || ![1, 2, 4, 8, 16].includes(depth)) return;
  if (color === 3 && !palette) return;
  const bitsPerPixel = channels * depth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const step = Math.max(1, bitsPerPixel >> 3);
  const raw = inflateSync(Buffer.concat(data));
  if (raw.length < (stride + 1) * height) return;
  const rows = Buffer.alloc(stride * height);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = rows.subarray(y * stride, (y + 1) * stride);
    if (!unfilter(filter, line, out, previous, step)) return;
    previous = out;
  }
  if (color === 6 && depth === 8) return { width, height, pixels: new Uint8Array(rows.buffer, rows.byteOffset, rows.length) };
  const pixels = new Uint8Array(width * height * 4);
  if (color === 2 && depth === 8) {
    for (let source = 0, target = 0; target < pixels.length; source += 3, target += 4) {
      pixels[target] = rows[source];
      pixels[target + 1] = rows[source + 1];
      pixels[target + 2] = rows[source + 2];
      pixels[target + 3] = 255;
    }
    return { width, height, pixels };
  }
  const max = (1 << Math.min(depth, 8)) - 1;
  const sample = (row: number, index: number) => {
    if (depth === 8) return rows[row * stride + index];
    if (depth === 16) return rows[row * stride + index * 2];
    const bit = index * depth;
    const value = (rows[row * stride + (bit >> 3)] >> (8 - depth - (bit & 7))) & max;
    return color === 3 ? value : Math.round((value * 255) / max);
  };
  const keyed = (value: number, offset: number) => transparency !== undefined && transparency.length >= offset + 2 && transparency.readUInt16BE(offset) === value;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const base = x * channels;
      if (color === 3) {
        const index = sample(y, base);
        pixels[at] = palette![index * 3] ?? 0;
        pixels[at + 1] = palette![index * 3 + 1] ?? 0;
        pixels[at + 2] = palette![index * 3 + 2] ?? 0;
        pixels[at + 3] = transparency?.[index] ?? 255;
      } else if (color === 0 || color === 4) {
        const gray = sample(y, base);
        pixels[at] = pixels[at + 1] = pixels[at + 2] = gray;
        pixels[at + 3] = color === 4 ? sample(y, base + 1) : keyed(depth === 16 ? rows.readUInt16BE(y * stride + base * 2) : gray, 0) ? 0 : 255;
      } else {
        pixels[at] = sample(y, base);
        pixels[at + 1] = sample(y, base + 1);
        pixels[at + 2] = sample(y, base + 2);
        pixels[at + 3] = color === 6 ? sample(y, base + 3) : 255;
      }
    }
  }
  return { width, height, pixels };
}

function unfilter(filter: number, line: Buffer, out: Buffer, up: Buffer, step: number) {
  const length = out.length;
  if (filter === 0) line.copy(out, 0, 0, length);
  else if (filter === 1) {
    for (let i = 0; i < length; i++) out[i] = (line[i] + (i >= step ? out[i - step] : 0)) & 0xff;
  } else if (filter === 2) {
    for (let i = 0; i < length; i++) out[i] = (line[i] + up[i]) & 0xff;
  } else if (filter === 3) {
    for (let i = 0; i < length; i++) out[i] = (line[i] + (((i >= step ? out[i - step] : 0) + up[i]) >> 1)) & 0xff;
  } else if (filter === 4) {
    for (let i = 0; i < length; i++) {
      const left = i >= step ? out[i - step] : 0, above = up[i], corner = i >= step ? up[i - step] : 0;
      const pa = Math.abs(above - corner), pb = Math.abs(left - corner), pc = Math.abs(left + above - 2 * corner);
      out[i] = (line[i] + (pa <= pb && pa <= pc ? left : pb <= pc ? above : corner)) & 0xff;
    }
  } else return false;
  return true;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Buffer) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Buffer) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, tail]);
}

export function encodePng(bitmap: Bitmap): string {
  const { width, height, pixels } = bitmap;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1);
    raw[at] = 1;
    for (let i = 0; i < stride; i++) {
      const value = pixels[y * stride + i];
      raw[at + 1 + i] = (value - (i >= 4 ? pixels[y * stride + i - 4] : 0)) & 0xff;
    }
  }
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 6 })), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

export function createBitmap(width: number, height: number): Bitmap {
  return { width, height, pixels: new Uint8Array(width * height * 4) };
}

export function fillRect(target: Bitmap, rect: Rect, color: Rgba) {
  const x0 = Math.max(0, Math.round(rect.x)), y0 = Math.max(0, Math.round(rect.y));
  const x1 = Math.min(target.width, Math.round(rect.x + rect.width)), y1 = Math.min(target.height, Math.round(rect.y + rect.height));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) target.pixels.set(color, (y * target.width + x) * 4);
  }
}

export function strokeRect(target: Bitmap, rect: Rect, thickness: number, color: Rgba) {
  fillRect(target, { x: rect.x, y: rect.y, width: rect.width, height: thickness }, color);
  fillRect(target, { x: rect.x, y: rect.y + rect.height - thickness, width: rect.width, height: thickness }, color);
  fillRect(target, { x: rect.x, y: rect.y, width: thickness, height: rect.height }, color);
  fillRect(target, { x: rect.x + rect.width - thickness, y: rect.y, width: thickness, height: rect.height }, color);
}

export function fitRect(source: { width: number; height: number }, box: Rect): Rect {
  const scale = Math.min(box.width / source.width, box.height / source.height);
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  return { x: Math.round(box.x + (box.width - width) / 2), y: Math.round(box.y + (box.height - height) / 2), width, height };
}

export function drawScaled(target: Bitmap, source: Bitmap, rect: Rect) {
  const width = Math.round(rect.width), height = Math.round(rect.height);
  const left = Math.round(rect.x), top = Math.round(rect.y);
  const scaleX = source.width / width, scaleY = source.height / height;
  for (let y = 0; y < height; y++) {
    const ty = top + y;
    if (ty < 0 || ty >= target.height) continue;
    const sy0 = Math.floor(y * scaleY), sy1 = Math.max(sy0 + 1, Math.min(source.height, Math.floor((y + 1) * scaleY)));
    const stepY = Math.max(1, Math.floor((sy1 - sy0) / MAX_SAMPLES));
    for (let x = 0; x < width; x++) {
      const tx = left + x;
      if (tx < 0 || tx >= target.width) continue;
      const sx0 = Math.floor(x * scaleX), sx1 = Math.max(sx0 + 1, Math.min(source.width, Math.floor((x + 1) * scaleX)));
      const stepX = Math.max(1, Math.floor((sx1 - sx0) / MAX_SAMPLES));
      let r = 0, g = 0, b = 0, a = 0, count = 0;
      for (let sy = sy0; sy < sy1; sy += stepY) {
        for (let sx = sx0; sx < sx1; sx += stepX) {
          count++;
          const at = (sy * source.width + sx) * 4;
          const alpha = source.pixels[at + 3];
          r += source.pixels[at] * alpha;
          g += source.pixels[at + 1] * alpha;
          b += source.pixels[at + 2] * alpha;
          a += alpha;
        }
      }
      const out = (ty * target.width + tx) * 4;
      if (a === 0) continue;
      target.pixels[out] = Math.round(r / a);
      target.pixels[out + 1] = Math.round(g / a);
      target.pixels[out + 2] = Math.round(b / a);
      target.pixels[out + 3] = Math.round(a / count);
    }
  }
}
