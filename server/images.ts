// Checking and sanitizing uploaded images – without an external library.
// - Type from the magic bytes (never from the file name/Content-Type)
// - Check image dimensions (protection against "decompression bombs" that freeze players' browsers)
// - Remove metadata (EXIF with GPS position, camera, comments, XMP)
import { LIMITS } from '../shared/types.ts';
import { ValidationError } from './validate.ts';

export type ImageType = 'png' | 'jpg' | 'webp' | 'gif';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function detectImageType(data: Buffer): ImageType | null {
  if (data.length < 16) return null;
  if (data.subarray(0, 8).equals(PNG_SIG)) return 'png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpg';
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  const gif = data.toString('ascii', 0, 6);
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'gif';
  return null;
}

const corrupt = () => new ValidationError('Das Bild ist beschädigt oder wird nicht unterstützt.');

/** Fully checks an image and returns a sanitized copy. */
export function sanitizeImage(input: Buffer): { data: Buffer; type: ImageType; width: number; height: number } {
  if (input.length === 0 || input.length > LIMITS.imageBytes)
    throw new ValidationError('Bild ist leer oder zu gross (max. 5 MB).');
  const type = detectImageType(input);
  if (!type) throw new ValidationError('Nur PNG-, JPEG-, WebP- und GIF-Bilder sind erlaubt.');
  let result: { data: Buffer; width: number; height: number };
  try {
    result = type === 'png' ? cleanPng(input) : type === 'jpg' ? cleanJpeg(input) : type === 'webp' ? cleanWebp(input) : checkGif(input);
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw corrupt();
  }
  const { width, height } = result;
  if (!width || !height || width > LIMITS.imageMaxSide || height > LIMITS.imageMaxSide || width * height > LIMITS.imageMaxPixels)
    throw new ValidationError(`Das Bild ist zu gross (max. ${LIMITS.imageMaxSide} × ${LIMITS.imageMaxSide} Pixel).`);
  return { ...result, type };
}

// --------------------------------------------------------------------- PNG

const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);

function cleanPng(buf: Buffer) {
  const parts: Buffer[] = [PNG_SIG];
  let pos = 8;
  let width = 0;
  let height = 0;
  let sawEnd = false;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const end = pos + 12 + len;
    if (len > buf.length || end > buf.length) throw corrupt();
    if (pos === 8) {
      if (type !== 'IHDR' || len !== 13) throw corrupt();
      width = buf.readUInt32BE(pos + 8);
      height = buf.readUInt32BE(pos + 12);
    }
    if (!PNG_DROP.has(type)) parts.push(buf.subarray(pos, end));
    pos = end;
    if (type === 'IEND') {
      sawEnd = true;
      break; // everything after IEND (e.g. appended files) is discarded
    }
  }
  if (!sawEnd) throw corrupt();
  return { data: Buffer.concat(parts), width, height };
}

// -------------------------------------------------------------------- JPEG

function cleanJpeg(buf: Buffer) {
  const parts: Buffer[] = [buf.subarray(0, 2)];
  let pos = 2;
  let width = 0;
  let height = 0;
  while (pos + 4 <= buf.length) {
    if (buf[pos] !== 0xff) throw corrupt();
    const marker = buf[pos + 1]!;
    if (marker === 0xff) {
      pos++; // fill byte
      continue;
    }
    if (marker === 0xd9) break; // EOI without image data
    const len = buf.readUInt16BE(pos + 2);
    const end = pos + 2 + len;
    if (len < 2 || end > buf.length) throw corrupt();
    // SOFn contains the image dimensions (except DHT=C4, JPG=C8, DAC=CC)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      height = buf.readUInt16BE(pos + 5);
      width = buf.readUInt16BE(pos + 7);
    }
    if (marker === 0xda) {
      // Start of Scan: the rest is compressed image data up to EOI
      const eoi = buf.lastIndexOf(Buffer.from([0xff, 0xd9]));
      if (eoi < end) throw corrupt();
      parts.push(buf.subarray(pos, eoi + 2)); // everything after EOI is discarded
      return { data: Buffer.concat(parts), width, height };
    }
    // Keep: APP0 (JFIF), APP2 (color profile), APP14 (Adobe color info) and all non-APP segments.
    // Remove: APP1 (EXIF/GPS/XMP), other APPn, COM (comments).
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const keep = (!isApp && marker !== 0xfe) || marker === 0xe0 || marker === 0xe2 || marker === 0xee;
    if (keep) parts.push(buf.subarray(pos, end));
    pos = end;
  }
  throw corrupt();
}

// -------------------------------------------------------------------- WebP

function cleanWebp(buf: Buffer) {
  const riffSize = buf.readUInt32LE(4);
  if (riffSize + 8 > buf.length || riffSize < 12) throw corrupt();
  const chunks: Buffer[] = [];
  let pos = 12;
  let width = 0;
  let height = 0;
  const limit = 8 + riffSize;
  while (pos + 8 <= limit) {
    const fourcc = buf.toString('latin1', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const end = pos + 8 + size + (size & 1);
    if (end > limit + 1) throw corrupt();
    const data = pos + 8;
    if (fourcc === 'VP8X') {
      width = 1 + buf.readUIntLE(data + 4, 3);
      height = 1 + buf.readUIntLE(data + 7, 3);
      const copy = Buffer.from(buf.subarray(pos, Math.min(end, buf.length)));
      copy[8] = copy[8]! & ~0x0c; // clear the EXIF and XMP flags
      chunks.push(copy);
    } else if (fourcc === 'EXIF' || fourcc === 'XMP ') {
      // remove
    } else {
      if (fourcc === 'VP8 ' && !width) {
        width = buf.readUInt16LE(data + 6) & 0x3fff;
        height = buf.readUInt16LE(data + 8) & 0x3fff;
      } else if (fourcc === 'VP8L' && !width) {
        if (buf[data] !== 0x2f) throw corrupt();
        const bits = buf.readUInt32LE(data + 1);
        width = (bits & 0x3fff) + 1;
        height = ((bits >> 14) & 0x3fff) + 1;
      }
      chunks.push(buf.subarray(pos, Math.min(end, buf.length)));
    }
    pos = end;
  }
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(body.length + 4, 4);
  header.write('WEBP', 8, 'latin1');
  return { data: Buffer.concat([header, body]), width, height };
}

// --------------------------------------------------------------------- GIF

function checkGif(buf: Buffer) {
  // GIFs contain no EXIF data; only check the dimensions.
  return { data: buf, width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
}
