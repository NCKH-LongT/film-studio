import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function chunk(type: string, data: Buffer) {
  const name = Buffer.from(type), length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  let crc = 0xffffffff;
  for (const byte of Buffer.concat([name, data])) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
  const checksum = Buffer.alloc(4); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, name, data, checksum]);
}

// Procedural fixture for testing the review pipeline; it is never presented as AI artwork.
export function mockImage(prompt: string) {
  const seed = createHash('sha256').update(prompt).digest();
  const width = 256, height = 256, pixels = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = y * (width * 4 + 1) + 1 + x * 4;
    const glow = Math.max(0, 1 - Math.hypot(x - 128, y - 120) / 145);
    pixels[offset] = Math.min(255, seed[0]! * 0.35 + 90 * glow + x * 0.2);
    pixels[offset + 1] = Math.min(255, seed[1]! * 0.35 + 70 * glow + y * 0.15);
    pixels[offset + 2] = Math.min(255, seed[2]! * 0.35 + 110 * glow);
    pixels[offset + 3] = 255;
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
