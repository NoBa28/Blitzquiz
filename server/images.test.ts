import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { describe, it } from 'node:test';
import { sanitizeImage } from './images.ts';

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(width: number, height: number, extra: Buffer[] = []): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  const raw = Buffer.alloc((width + 1) * Math.min(height, 2));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...extra,
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function jpeg(segments: Buffer[]): Buffer {
  const seg = (marker: number, data: Buffer) => {
    const h = Buffer.from([0xff, marker, 0, 0]);
    h.writeUInt16BE(data.length + 2, 2);
    return Buffer.concat([h, data]);
  };
  const sof = Buffer.from([8, 0, 10, 0, 20, 1, 1, 0x11, 0]); // 20×10
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    ...segments.map((s) => seg(0xe1, s)),
    seg(0xfe, Buffer.from('geheimer Kommentar')),
    seg(0xc0, sof),
    seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
    Buffer.from([0x12, 0x34, 0xff, 0xd9]),
    Buffer.from('ANGEHAENGT'),
  ]);
}

describe('image sanitizing', () => {
  it('strips PNG text metadata and trailing data', () => {
    const input = Buffer.concat([png(4, 4, [chunk('tEXt', Buffer.from('GPS\0Bern'))]), Buffer.from('<script>')]);
    const out = sanitizeImage(input);
    assert.equal(out.type, 'png');
    assert.equal(out.width, 4);
    assert.equal(out.data.includes(Buffer.from('Bern')), false);
    assert.equal(out.data.includes(Buffer.from('<script>')), false);
  });

  it('strips JPEG EXIF (GPS), comments and appended data', () => {
    const out = sanitizeImage(jpeg([Buffer.from('Exif\0\0GPS 46.94N 7.44E')]));
    assert.equal(out.type, 'jpg');
    assert.deepEqual([out.width, out.height], [20, 10]);
    assert.equal(out.data.includes(Buffer.from('GPS')), false);
    assert.equal(out.data.includes(Buffer.from('geheimer')), false);
    assert.equal(out.data.includes(Buffer.from('ANGEHAENGT')), false);
    assert.ok(out.data.includes(Buffer.from('JFIF')));
  });

  it('rejects oversized dimensions (decompression bombs)', () => {
    assert.throws(() => sanitizeImage(png(20_000, 20_000)), /zu gross/);
  });

  it('rejects fake and truncated images', () => {
    assert.throws(() => sanitizeImage(Buffer.from('<svg onload="alert(1)"></svg>')), /Nur PNG/);
    const truncated = png(4, 4).subarray(0, 40);
    assert.throws(() => sanitizeImage(truncated), /beschädigt/);
  });
});
