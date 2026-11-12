import { Injectable } from '@nestjs/common';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';

type ImageEntry = { projectId: string; itemId: string; logicalId: string; type: string; fileName: string; bytes: Buffer; mime: string; checksum: string; prompt?: string; description?: string; catalog?: string };

export function firebaseFolder(type: string, code?: string) {
  const kind = code?.[0]?.toUpperCase();
  if (kind === 'C' || type === 'CHARACTER') return 'Character';
  if (kind === 'P' || type === 'PROP') return 'Props';
  return 'BackgroundScene';
}
export function firebaseImageRecord(entry: ImageEntry) {
  const root = `projects/${entry.projectId}`;
  const folder = firebaseFolder(entry.type, entry.catalog);
  const safeName = entry.fileName.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 180);
  const path = `${root}/${folder}/${entry.logicalId}/${entry.checksum.slice(0, 16)}/${safeName}`;
  const info = { itemId: entry.itemId, logicalId: entry.logicalId, type: entry.type, catalogCode: entry.catalog || null, fileName: entry.fileName, firebasePath: path, sha256: entry.checksum, prompt: entry.prompt || '', description: entry.description || '' };
  return { root, path, info };
}

@Injectable()
export class FirebaseStorageService {
  private bucket() {
    const bucketName = process.env.FIREBASE_STORAGE_BUCKET;
    if (!bucketName) return null;
    if (!getApps().some(app => app.name === 'film-studio-storage')) {
      const encoded = process.env.FIREBASE_SERVICE_ACCOUNT_JSON_BASE64;
      const credentials = encoded ? JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) : undefined;
      initializeApp({ ...(credentials ? { credential: cert(credentials) } : {}), storageBucket: bucketName }, 'film-studio-storage');
    }
    return getStorage(getApps().find(app => app.name === 'film-studio-storage')!).bucket();
  }
  enabled() { return !!process.env.FIREBASE_STORAGE_BUCKET; }
  async projectUsage(projectId: string) {
    const bucket = this.bucket(); if (!bucket) return null;
    const [files] = await bucket.getFiles({ prefix: `projects/${projectId}/` });
    return { bucket: bucket.name, objects: files.length, bytes: files.reduce((sum, file) => sum + Number(file.metadata.size || 0), 0), prefix: `projects/${projectId}/` };
  }
  async uploadImage(entry: ImageEntry) {
    const bucket = this.bucket(); if (!bucket) return null;
    const { root, path, info } = firebaseImageRecord(entry);
    await bucket.file(path).save(entry.bytes, { resumable: false, contentType: entry.mime, metadata: { metadata: { sha256: entry.checksum, importItemId: entry.itemId } } });
    await Promise.all([
      bucket.file(`${root}/asset-${entry.itemId}.json`).save(JSON.stringify(info, null, 2), { resumable: false, contentType: 'application/json' }),
      bucket.file(`${root}/prompt-${entry.itemId}.md`).save(entry.prompt || entry.description || '', { resumable: false, contentType: 'text/markdown; charset=utf-8' })
    ]);
    return path;
  }
  async syncCatalog(projectId: string, text: string) {
    const bucket = this.bucket(); if (!bucket) return;
    await bucket.file(`projects/${projectId}/image-prompt-catalog.txt`).save(text, { resumable: false, contentType: 'text/plain; charset=utf-8' });
  }
  async deleteProject(projectId: string) {
    const bucket = this.bucket(); if (!bucket) return;
    await bucket.deleteFiles({ prefix: `projects/${projectId}/`, force: true });
  }
}
