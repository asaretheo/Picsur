// Pure TypeScript BMP codec, replaces the unmaintained native bmp-img addon
// (which had a heap overflow and a heap memory disclosure on crafted files).
// Every read is bounds checked by DataView/Buffer, so malformed files throw.
import { checkDimensions, RawImage } from './limits.js';

const BI_RGB = 0;
const BI_BITFIELDS = 3;
const BI_ALPHABITFIELDS = 6;

interface Channel {
  mask: number;
  shift: number;
  max: number;
}

function channelFromMask(mask: number): Channel {
  mask = mask >>> 0;
  if (mask === 0) return { mask: 0, shift: 0, max: 0 };
  let shift = 0;
  while (((mask >>> shift) & 1) === 0) shift++;
  return { mask, shift, max: mask >>> shift };
}

function readChannel(value: number, c: Channel): number {
  if (c.mask === 0) return 0;
  const v = ((value & c.mask) >>> 0) >>> c.shift;
  return c.max === 255 ? v : Math.round((v * 255) / c.max);
}

export function IsBMP(image: Buffer): boolean {
  return image.length >= 2 && image[0] === 0x42 && image[1] === 0x4d;
}

export function BMPdecode(image: Buffer): RawImage {
  const fail = (reason: string): never => {
    throw new Error('Invalid BMP: ' + reason);
  };
  if (image.length < 14 + 40) fail('too small');
  if (!IsBMP(image)) fail('bad signature');
  const view = new DataView(image.buffer, image.byteOffset, image.length);

  const dataOffset = view.getUint32(10, true);
  const headerSize = view.getUint32(14, true);
  if (![40, 52, 56, 108, 124].includes(headerSize)) fail('unsupported header');
  if (14 + headerSize > image.length) fail('truncated header');

  const width = view.getInt32(18, true);
  const rawHeight = view.getInt32(22, true);
  const topDown = rawHeight < 0;
  const height = Math.abs(rawHeight);
  const planes = view.getUint16(26, true);
  const bpp = view.getUint16(28, true);
  const compression = view.getUint32(30, true);
  let colorsUsed = view.getUint32(46, true);

  checkDimensions(width, height, 'BMP');
  if (planes !== 1) fail('bad planes');
  if (![1, 2, 4, 8, 16, 24, 32].includes(bpp)) fail('bad bit depth');
  if (![BI_RGB, BI_BITFIELDS, BI_ALPHABITFIELDS].includes(compression))
    fail('unsupported compression');

  const rowSize = Math.ceil((width * bpp) / 32) * 4;
  if (dataOffset > image.length || dataOffset + rowSize * height > image.length)
    fail('truncated pixel data');

  const out = (channels: 3 | 4) => Buffer.alloc(width * height * channels);
  const rowStart = (y: number) =>
    dataOffset + (topDown ? y : height - 1 - y) * rowSize;

  // Palette images
  if (bpp <= 8) {
    if (colorsUsed === 0) colorsUsed = 1 << bpp;
    if (colorsUsed > 256) fail('bad palette size');
    const paletteStart = 14 + headerSize;
    if (paletteStart + colorsUsed * 4 > dataOffset) fail('truncated palette');

    const pixels = out(3);
    const pixelsPerByte = 8 / bpp;
    const indexMask = (1 << bpp) - 1;
    let pos = 0;
    for (let y = 0; y < height; y++) {
      const row = rowStart(y);
      for (let x = 0; x < width; x++) {
        const byte = image[row + Math.floor(x / pixelsPerByte)];
        const shift = 8 - ((x % pixelsPerByte) + 1) * bpp;
        const index = (byte >> shift) & indexMask;
        if (index < colorsUsed) {
          const entry = paletteStart + index * 4; // stored as B, G, R, 0
          pixels[pos++] = image[entry + 2];
          pixels[pos++] = image[entry + 1];
          pixels[pos++] = image[entry];
        } else {
          pos += 3; // index outside the palette, leave black
        }
      }
    }
    return { pixels, width, height, channels: 3 };
  }

  // Direct color images
  let red = 0, green = 0, blue = 0, alpha = 0;
  if (compression === BI_BITFIELDS || compression === BI_ALPHABITFIELDS) {
    // Masks follow a 40 byte header, or are part of larger headers
    const maskStart = 14 + 40;
    const maskCount = compression === BI_ALPHABITFIELDS || headerSize >= 56 ? 4 : 3;
    if (maskStart + maskCount * 4 > image.length) fail('truncated masks');
    red = view.getUint32(maskStart, true);
    green = view.getUint32(maskStart + 4, true);
    blue = view.getUint32(maskStart + 8, true);
    if (maskCount === 4) alpha = view.getUint32(maskStart + 12, true);
  } else if (bpp === 16) {
    red = 0x7c00; green = 0x03e0; blue = 0x001f; // RGB555
  } else {
    red = 0x00ff0000; green = 0x0000ff00; blue = 0x000000ff;
  }
  if (bpp === 24 && compression !== BI_RGB) fail('bitfields need 16/32 bpp');
  const bitLimit = bpp === 32 ? 0xffffffff : (1 << bpp) - 1;
  const r = channelFromMask(red & bitLimit);
  const g = channelFromMask(green & bitLimit);
  const b = channelFromMask(blue & bitLimit);
  const a = channelFromMask(alpha & bitLimit);
  const channels: 3 | 4 = a.mask !== 0 ? 4 : 3;
  const bytesPerPixel = bpp / 8;

  const pixels = out(channels);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const row = rowStart(y);
    for (let x = 0; x < width; x++) {
      const p = row + x * bytesPerPixel;
      let value: number;
      if (bytesPerPixel === 2) value = view.getUint16(p, true);
      else if (bytesPerPixel === 3)
        value = image[p] | (image[p + 1] << 8) | (image[p + 2] << 16);
      else value = view.getUint32(p, true);
      pixels[pos++] = readChannel(value, r);
      pixels[pos++] = readChannel(value, g);
      pixels[pos++] = readChannel(value, b);
      if (channels === 4) pixels[pos++] = readChannel(value, a);
    }
  }
  return { pixels, width, height, channels };
}

// Writes 24 bit BI_RGB for RGB, 32 bit BI_BITFIELDS (BITMAPV4) for RGBA
export function BMPencode(
  pixels: Buffer,
  desc: { width: number; height: number; channels: 3 | 4 },
): Buffer {
  const { width, height, channels } = desc;
  checkDimensions(width, height, 'BMP');
  if (channels !== 3 && channels !== 4) throw new Error('BMP: bad channels');
  if (pixels.length !== width * height * channels)
    throw new Error('BMP: pixel data size mismatch');

  const headerSize = channels === 4 ? 108 : 40;
  const bpp = channels === 4 ? 32 : 24;
  const rowSize = Math.ceil((width * bpp) / 32) * 4;
  const dataOffset = 14 + headerSize;
  const fileSize = dataOffset + rowSize * height;
  if (fileSize > 0xffffffff) throw new Error('BMP: image too large');

  const out = Buffer.alloc(fileSize);
  out.write('BM', 0, 'ascii');
  out.writeUInt32LE(fileSize, 2);
  out.writeUInt32LE(dataOffset, 10);
  out.writeUInt32LE(headerSize, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22); // bottom-up
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(bpp, 28);
  out.writeUInt32LE(channels === 4 ? BI_BITFIELDS : BI_RGB, 30);
  out.writeUInt32LE(rowSize * height, 34);
  out.writeInt32LE(2835, 38); // 72 DPI
  out.writeInt32LE(2835, 42);
  if (channels === 4) {
    out.writeUInt32LE(0x00ff0000, 54);
    out.writeUInt32LE(0x0000ff00, 58);
    out.writeUInt32LE(0x000000ff, 62);
    out.writeUInt32LE(0xff000000, 66);
    out.write('BGRs', 70, 'ascii'); // LCS_sRGB
  }

  let src = 0;
  for (let y = height - 1; y >= 0; y--) {
    let p = dataOffset + y * rowSize;
    for (let x = 0; x < width; x++) {
      out[p++] = pixels[src + 2];
      out[p++] = pixels[src + 1];
      out[p++] = pixels[src];
      if (channels === 4) out[p++] = pixels[src + 3];
      src += channels;
    }
  }
  return out;
}
