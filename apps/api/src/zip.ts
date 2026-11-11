import { BadRequestException } from '@nestjs/common';
import { safeRelativePath } from '@film/schemas';
import yauzl from 'yauzl';

export async function readZip(buffer: Buffer): Promise<Map<string, Buffer>> {
  if (buffer.length > 50 * 1048576) throw new BadRequestException('ZIP exceeds 50 MB');
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip) return reject(new BadRequestException('Invalid ZIP archive'));
      const files = new Map<string, Buffer>(); let total = 0; let count = 0; let finished = false;
      const fail = (e: Error) => { if (!finished) { finished = true; zip.close(); reject(e); } };
      zip.on('error', () => fail(new BadRequestException('Corrupt ZIP archive')));
      zip.on('end', () => { if (!finished) { finished = true; resolve(files); } });
      zip.on('entry', entry => {
        if (entry.fileName.endsWith('/')) { zip.readEntry(); return; }
        try { safeRelativePath(entry.fileName); } catch { fail(new BadRequestException('Unsafe ZIP path')); return; }
        count++; total += entry.uncompressedSize;
        if (count > 500 || entry.uncompressedSize > 50 * 1048576 || total > 200 * 1048576) { fail(new BadRequestException('ZIP content limit exceeded')); return; }
        if (!/\.(md|markdown|json|ya?ml|png|jpe?g|webp)$/i.test(entry.fileName)) { fail(new BadRequestException('Unsupported file in ZIP')); return; }
        zip.openReadStream(entry, (err, stream) => {
          if (err || !stream) { fail(new BadRequestException('Cannot read ZIP entry')); return; }
          const chunks: Buffer[] = []; let size = 0;
          stream.on('data', (chunk: Buffer) => { size += chunk.length; if (size > entry.uncompressedSize || size > 50 * 1048576) { stream.destroy(); fail(new BadRequestException('ZIP entry size mismatch')); } else chunks.push(chunk); });
          stream.on('error', () => fail(new BadRequestException('Corrupt ZIP entry')));
          stream.on('end', () => { if (!finished) { files.set(entry.fileName, Buffer.concat(chunks)); zip.readEntry(); } });
        });
      });
      zip.readEntry();
    });
  });
}
