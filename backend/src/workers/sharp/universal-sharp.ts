import { BMPdecode, BMPencode } from 'bmp-img';
import {
  AnimFileType,
  FileType,
  ImageFileType
} from 'picsur-shared/dist/dto/mimes.dto';
import { QOIdecode, QOIencode } from 'qoi-img';
import sharp, { OutputInfo, Sharp, SharpOptions } from 'sharp';
import { SharpWorkerFinishOptions } from './sharp.message.js';

// Picsur only accepts raster formats, never let libvips use these loaders
// even if a crafted file would make it pick one
sharp.block({
  operation: [
    'VipsForeignLoadVips',
    'VipsForeignLoadCsv',
    'VipsForeignLoadMatrix',
    'VipsForeignLoadRaw',
    'VipsForeignLoadMagick',
    'VipsForeignLoadPdf',
    'VipsForeignLoadSvg',
    'VipsForeignLoadFits',
    'VipsForeignLoadOpenslide',
    'VipsForeignLoadMat',
    'VipsForeignLoadNifti',
    'VipsForeignLoadOpenexr',
    'VipsForeignLoadPpm',
    'VipsForeignLoadAnalyze',
    'VipsForeignLoadRad',
  ],
});

export interface SharpResult {
  data: Buffer;
  info: OutputInfo;
}

export function UniversalSharpIn(
  image: Buffer,
  filetype: FileType,
  options?: SharpOptions,
): Sharp {
  // if (mime.mime === ImageFileType.ICO) {
  //   return icoSharpIn(image, options);
  // } else
  if (filetype.identifier === ImageFileType.BMP) {
    return bmpSharpIn(image, options);
  } else if (filetype.identifier === ImageFileType.QOI) {
    return qoiSharpIn(image, options);
  } else {
    return sharp(image, options);
  }
}

// Limits for BMP input, decoded size is width * height * 4 bytes
const BMP_MAX_DIMENSION = 16384;
const BMP_MAX_PIXELS = 50_000_000;
// Room for the native decoder's over-reads (palette index past the palette,
// 4 byte reads of 3 byte pixels), so they never leave our own buffer
const BMP_SAFETY_PADDING = 1024 + 16;

// The native bmp-img decoder trusts the header (integer overflows, palette
// index out of bounds). Validate everything here, in memory-safe code, with
// exact arithmetic, and only hand it files that are internally consistent.
function validateBMP(image: Buffer): Buffer {
  const fail = (reason: string): never => {
    throw new Error('Invalid BMP: ' + reason);
  };
  if (image.length < 14 + 40) fail('too small');
  const view = new DataView(image.buffer, image.byteOffset, image.length);

  if (image[0] !== 0x42 || image[1] !== 0x4d) fail('bad signature'); // 'BM'
  if (view.getUint32(2, true) !== image.length) fail('size mismatch');
  const dataOffset = view.getUint32(10, true);
  const headerSize = view.getUint32(14, true);
  if (![40, 52, 56, 108, 124].includes(headerSize)) fail('unsupported header');

  const width = view.getInt32(18, true);
  const height = view.getInt32(22, true);
  const planes = view.getUint16(26, true);
  const bpp = view.getUint16(28, true);
  const compression = view.getUint32(30, true);
  const dataSizeField = view.getUint32(34, true);
  const colorsUsed = view.getUint32(46, true);

  if (width < 1 || height < 1) fail('bad dimensions');
  if (width > BMP_MAX_DIMENSION || height > BMP_MAX_DIMENSION)
    fail('too large');
  if (width * height > BMP_MAX_PIXELS) fail('too many pixels');
  if (planes !== 1) fail('bad planes');
  if (![1, 2, 4, 8, 16, 24, 32].includes(bpp)) fail('bad bit depth');
  // BI_RGB, BI_BITFIELDS, BI_ALPHABITFIELDS
  if (![0, 3, 6].includes(compression)) fail('unsupported compression');

  // Masks that follow a 40 byte header
  let headerEnd = 14 + headerSize;
  if (headerSize === 40 && compression === 3) headerEnd += 12;
  if (headerSize === 40 && compression === 6) headerEnd += 16;
  if (bpp <= 8) {
    if (colorsUsed < 1 || colorsUsed > 256) fail('bad palette size');
    headerEnd += colorsUsed * 4;
  }
  if (dataOffset < headerEnd || dataOffset > image.length)
    fail('bad data offset');

  const rowSize = Math.ceil((width * bpp) / 32) * 4;
  const dataSize = rowSize * height;
  if (dataSizeField !== 0 && dataSizeField !== dataSize)
    fail('data size mismatch');
  if (dataOffset + dataSize > image.length) fail('truncated');

  // Copy with zero padding, and fix the size field to match the copy
  const padded = Buffer.alloc(image.length + BMP_SAFETY_PADDING);
  image.copy(padded);
  padded.writeUInt32LE(padded.length, 2);
  return padded;
}

function bmpSharpIn(image: Buffer, options?: SharpOptions) {
  const bitmap = BMPdecode(validateBMP(image));
  if (
    bitmap.pixels.length !==
    bitmap.width * bitmap.height * bitmap.channels
  ) {
    throw new Error('Invalid BMP: decoder output size mismatch');
  }
  return sharp(bitmap.pixels, {
    ...options,
    raw: {
      width: bitmap.width,
      height: bitmap.height,
      channels: bitmap.channels,
    },
  });
}

// function icoSharpIn(image: Buffer, options?: SharpOptions) {
//   const result = decodeico(image);
//   // Get biggest image
//   const best = result.sort((a, b) => b.width - a.width)[0];

//   return sharp(best.data, {
//     ...options,
//     raw: {
//       width: best.width,
//       height: best.height,
//       channels: 4,
//     },
//   });
// }

function qoiSharpIn(image: Buffer, options?: SharpOptions) {
  const result = QOIdecode(image);

  return sharp(result.pixels, {
    ...options,
    raw: {
      width: result.width,
      height: result.height,
      channels: result.channels,
    },
  });
}

export async function UniversalSharpOut(
  image: Sharp,
  filetype: FileType,
  options?: SharpWorkerFinishOptions,
): Promise<SharpResult> {
  let result: SharpResult | undefined;

  switch (filetype.identifier) {
    case ImageFileType.PNG:
      result = await image
        .png({ quality: options?.quality })
        .toBuffer({ resolveWithObject: true });
      break;
    case ImageFileType.JPEG:
      result = await image
        .jpeg({ quality: options?.quality })
        .toBuffer({ resolveWithObject: true });
      break;
    case ImageFileType.TIFF:
      result = await image
        .tiff({ quality: options?.quality })
        .toBuffer({ resolveWithObject: true });
      break;
    case ImageFileType.AVIF:
      result = await image
        .avif({ quality: options?.quality })
        .toBuffer({ resolveWithObject: true });
      break;
    case ImageFileType.HEIF:
      result = await image
        .heif({ quality: options?.quality, compression: 'av1' })
        .toBuffer({ resolveWithObject: true });
      break;
    case ImageFileType.JXL:
      result = await image
        .jxl({ quality: options?.quality })
        .toBuffer({ resolveWithObject: true });
      break;
    case ImageFileType.JP2:
      result = await image
        .jp2({ quality: options?.quality })
        .toBuffer({ resolveWithObject: true });
      break;
    case ImageFileType.BMP:
      result = await bmpSharpOut(image);
      break;
    case ImageFileType.QOI:
      result = await qoiSharpOut(image);
      break;
    case ImageFileType.WEBP:
    case AnimFileType.WEBP:
      result = await image
        .webp({
          quality: options?.quality,
          lossless: options?.lossless,
          effort: options?.effort,
        })
        .toBuffer({ resolveWithObject: true });
      break;
    case AnimFileType.GIF:
      result = await image.gif().toBuffer({ resolveWithObject: true });
      break;
    default:
      throw new Error('Unsupported mime type');
  }

  return result;
}

async function bmpSharpOut(sharpImage: Sharp): Promise<SharpResult> {
  const raw = await sharpImage.raw().toBuffer({ resolveWithObject: true });

  if (raw.info.channels === 1) no1Channel(raw);

  const encoded = BMPencode(raw.data, {
    width: raw.info.width,
    height: raw.info.height,
    channels: raw.info.channels as 3 | 4,
  });

  return {
    data: encoded,
    info: raw.info,
  };
}

async function qoiSharpOut(sharpImage: Sharp): Promise<SharpResult> {
  const raw = await sharpImage.raw().toBuffer({ resolveWithObject: true });

  if (raw.info.channels === 1) no1Channel(raw);

  const encoded = QOIencode(raw.data, {
    width: raw.info.width,
    height: raw.info.height,
    channels: raw.info.channels as 3 | 4,
  });

  return {
    data: encoded,
    info: raw.info,
  };
}

function no1Channel(input: SharpResult): SharpResult {
  const old = input.data;
  input.data = Buffer.alloc(input.info.width * input.info.height * 3);

  for (let i = 0; i < old.length; i++) {
    input.data[i * 3] = old[i];
    input.data[i * 3 + 1] = old[i];
    input.data[i * 3 + 2] = old[i];
  }

  input.info.channels = 3;
  input.info.size = input.data.length;

  return input;
}
