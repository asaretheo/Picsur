// Pure TypeScript QOI codec (https://qoiformat.org), replaces the unmaintained
// native qoi-img addon. Based on the qoijs routines the frontend already uses.
import { checkDimensions, RawImage } from './limits.js';

const QOI_OP_INDEX = 0x00;
const QOI_OP_DIFF = 0x40;
const QOI_OP_LUMA = 0x80;
const QOI_OP_RUN = 0xc0;
const QOI_OP_RGB = 0xfe;
const QOI_OP_RGBA = 0xff;
const QOI_MASK_2 = 0xc0;
const HEADER_SIZE = 14;
const PADDING_SIZE = 8;

export function IsQOI(image: Buffer): boolean {
  return (
    image.length >= HEADER_SIZE + PADDING_SIZE &&
    image[0] === 0x71 && // q
    image[1] === 0x6f && // o
    image[2] === 0x69 && // i
    image[3] === 0x66 // f
  );
}

export function QOIdecode(image: Buffer): RawImage {
  if (!IsQOI(image)) throw new Error('Invalid QOI: bad signature');
  const width = image.readUInt32BE(4);
  const height = image.readUInt32BE(8);
  const channels = image[12];
  const colorspace = image[13];
  checkDimensions(width, height, 'QOI');
  if (channels !== 3 && channels !== 4)
    throw new Error('Invalid QOI: bad channels');
  if (colorspace > 1) throw new Error('Invalid QOI: bad colorspace');

  const pixelLength = width * height * channels;
  const pixels = Buffer.alloc(pixelLength);
  const index = new Uint8Array(64 * 4);
  const chunksEnd = image.length - PADDING_SIZE;

  let p = HEADER_SIZE;
  let r = 0, g = 0, b = 0, a = 255;
  let run = 0;

  for (let pos = 0; pos < pixelLength; pos += channels) {
    if (run > 0) {
      run--;
    } else {
      if (p >= chunksEnd) throw new Error('Invalid QOI: incomplete image');
      const b1 = image[p++];
      if (b1 === QOI_OP_RGB) {
        if (p + 3 > chunksEnd) throw new Error('Invalid QOI: truncated');
        r = image[p++]; g = image[p++]; b = image[p++];
      } else if (b1 === QOI_OP_RGBA) {
        if (p + 4 > chunksEnd) throw new Error('Invalid QOI: truncated');
        r = image[p++]; g = image[p++]; b = image[p++]; a = image[p++];
      } else if ((b1 & QOI_MASK_2) === QOI_OP_INDEX) {
        const i = b1 * 4;
        r = index[i]; g = index[i + 1]; b = index[i + 2]; a = index[i + 3];
      } else if ((b1 & QOI_MASK_2) === QOI_OP_DIFF) {
        r = (r + ((b1 >> 4) & 0x03) - 2) & 0xff;
        g = (g + ((b1 >> 2) & 0x03) - 2) & 0xff;
        b = (b + (b1 & 0x03) - 2) & 0xff;
      } else if ((b1 & QOI_MASK_2) === QOI_OP_LUMA) {
        if (p + 1 > chunksEnd) throw new Error('Invalid QOI: truncated');
        const b2 = image[p++];
        const vg = (b1 & 0x3f) - 32;
        r = (r + vg - 8 + ((b2 >> 4) & 0x0f)) & 0xff;
        g = (g + vg) & 0xff;
        b = (b + vg - 8 + (b2 & 0x0f)) & 0xff;
      } else {
        run = b1 & 0x3f; // QOI_OP_RUN
      }
      const i = ((r * 3 + g * 5 + b * 7 + a * 11) % 64) * 4;
      index[i] = r; index[i + 1] = g; index[i + 2] = b; index[i + 3] = a;
    }

    pixels[pos] = r;
    pixels[pos + 1] = g;
    pixels[pos + 2] = b;
    if (channels === 4) pixels[pos + 3] = a;
  }

  return { pixels, width, height, channels };
}

export function QOIencode(
  pixels: Buffer,
  desc: { width: number; height: number; channels: 3 | 4 },
): Buffer {
  const { width, height, channels } = desc;
  checkDimensions(width, height, 'QOI');
  if (channels !== 3 && channels !== 4) throw new Error('QOI: bad channels');
  const pixelLength = width * height * channels;
  if (pixels.length !== pixelLength)
    throw new Error('QOI: pixel data size mismatch');

  const out = Buffer.alloc(
    HEADER_SIZE + width * height * (channels + 1) + PADDING_SIZE,
  );
  out.write('qoif', 0, 'ascii');
  out.writeUInt32BE(width, 4);
  out.writeUInt32BE(height, 8);
  out[12] = channels;
  out[13] = 0; // sRGB with linear alpha

  const index = new Uint8Array(64 * 4);
  let p = HEADER_SIZE;
  let run = 0;
  let pr = 0, pg = 0, pb = 0, pa = 255;
  const lastPixel = pixelLength - channels;

  for (let pos = 0; pos < pixelLength; pos += channels) {
    const r = pixels[pos];
    const g = pixels[pos + 1];
    const b = pixels[pos + 2];
    const a = channels === 4 ? pixels[pos + 3] : pa;

    if (r === pr && g === pg && b === pb && a === pa) {
      run++;
      if (run === 62 || pos === lastPixel) {
        out[p++] = QOI_OP_RUN | (run - 1);
        run = 0;
      }
    } else {
      if (run > 0) {
        out[p++] = QOI_OP_RUN | (run - 1);
        run = 0;
      }
      const i = ((r * 3 + g * 5 + b * 7 + a * 11) % 64) * 4;
      if (index[i] === r && index[i + 1] === g && index[i + 2] === b && index[i + 3] === a) {
        out[p++] = QOI_OP_INDEX | (i / 4);
      } else {
        index[i] = r; index[i + 1] = g; index[i + 2] = b; index[i + 3] = a;
        if (a === pa) {
          const vr = ((r - pr + 128) & 0xff) - 128;
          const vg = ((g - pg + 128) & 0xff) - 128;
          const vb = ((b - pb + 128) & 0xff) - 128;
          const vgr = vr - vg;
          const vgb = vb - vg;
          if (vr > -3 && vr < 2 && vg > -3 && vg < 2 && vb > -3 && vb < 2) {
            out[p++] = QOI_OP_DIFF | ((vr + 2) << 4) | ((vg + 2) << 2) | (vb + 2);
          } else if (vgr > -9 && vgr < 8 && vg > -33 && vg < 32 && vgb > -9 && vgb < 8) {
            out[p++] = QOI_OP_LUMA | (vg + 32);
            out[p++] = ((vgr + 8) << 4) | (vgb + 8);
          } else {
            out[p++] = QOI_OP_RGB; out[p++] = r; out[p++] = g; out[p++] = b;
          }
        } else {
          out[p++] = QOI_OP_RGBA; out[p++] = r; out[p++] = g; out[p++] = b; out[p++] = a;
        }
      }
    }
    pr = r; pg = g; pb = b; pa = a;
  }

  // End marker: 7x 0x00, 1x 0x01
  p += 7;
  out[p++] = 1;
  return out.subarray(0, p);
}
