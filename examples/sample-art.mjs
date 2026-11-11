import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function chunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  let crc = 0xffffffff;
  for (const byte of Buffer.concat([name, data])) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  const checksum = Buffer.alloc(4); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, name, data, checksum]);
}

export function samplePng() {
  const size = 256;
  const pixels = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      const distance = Math.hypot(x - 128, y - 124);
      const glow = Math.max(0, 1 - distance / 105);
      let red = 21 + glow * 75 + y * .045;
      let green = 32 + glow * 49 + y * .025;
      let blue = 56 + glow * 18;
      const frame = (x >= 109 && x <= 147 && (y >= 87 && y <= 91 || y >= 168 && y <= 172)) || ((x >= 109 && x <= 113 || x >= 143 && x <= 147) && y >= 87 && y <= 172);
      const lamp = x >= 114 && x <= 142 && y >= 92 && y <= 167;
      const handle = Math.hypot(x - 128, y - 81) < 13 && Math.hypot(x - 128, y - 81) > 9 && y <= 86;
      if (lamp) { red = 232; green = 162; blue = 71; }
      if (frame || handle) { red = 48; green = 38; blue = 34; }
      if (y >= 190 && Math.abs(x - 128) < 25 + (y - 190) * .55) { red = 16; green = 25; blue = 36; }
      pixels[offset] = red; pixels[offset + 1] = green; pixels[offset + 2] = blue; pixels[offset + 3] = 255;
    }
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
