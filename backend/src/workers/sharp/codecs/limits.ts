// Limits for images decoded by the pure TypeScript codecs.
// Decoded size is width * height * channels bytes.
export const CODEC_MAX_DIMENSION = 32768;
export const CODEC_MAX_PIXELS = 50_000_000;

export interface RawImage {
  pixels: Buffer;
  width: number;
  height: number;
  channels: 3 | 4;
}

export function checkDimensions(width: number, height: number, what: string) {
  if (!Number.isInteger(width) || !Number.isInteger(height))
    throw new Error(`Invalid ${what}: bad dimensions`);
  if (width < 1 || height < 1) throw new Error(`Invalid ${what}: empty image`);
  if (width > CODEC_MAX_DIMENSION || height > CODEC_MAX_DIMENSION)
    throw new Error(`Invalid ${what}: too large`);
  if (width * height > CODEC_MAX_PIXELS)
    throw new Error(`Invalid ${what}: too many pixels`);
}
