import { Inject, Injectable } from '@nestjs/common';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { decryptProviderCredential } from '@film/schemas';
import { Db } from './db';
type FirebaseBucket = ReturnType<ReturnType<typeof getStorage>['bucket']>;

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
  constructor(@Inject(Db) private db: Db) {}
  private globalBucket() {
    const bucketName = process.env.FIREBASE_STORAGE_BUCKET;
    if (!bucketName) return null;
    if (!getApps().some(app => app.name === 'film-studio-storage')) {
      const encoded = process.env.FIREBASE_SERVICE_ACCOUNT_JSON_BASE64;
      const credentials = encoded ? JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) : undefined;
      initializeApp({ ...(credentials ? { credential: cert(credentials) } : {}), storageBucket: bucketName }, 'film-studio-storage');
    }
    return getStorage(getApps().find(app => app.name === 'film-studio-storage')!).bucket();
  }
  private async userBucket(userId: string) {
    const row = await this.db.userProviderKey.findUnique({ where: { userId_provider: { userId, provider: 'firebase' } } });
    if (!row) return null;
    const config = JSON.parse(decryptProviderCredential(row.encryptedValue)) as { project_id: string; client_email: string; private_key: string; storageBucket?: string; firebaseStorageBucket?: string };
    const bucketName = config.storageBucket || config.firebaseStorageBucket || `${config.project_id}.firebasestorage.app`;
    const appName = `film-studio-user-${userId}-${row.updatedAt.getTime()}`;
    if (!getApps().some(app => app.name === appName)) initializeApp({ credential: cert({ projectId: config.project_id, clientEmail: config.client_email, privateKey: config.private_key }), storageBucket: bucketName }, appName);
    return getStorage(getApps().find(app => app.name === appName)!).bucket(bucketName);
  }
  private async bucket(projectId: string, actorUserId?: string, pin = false): Promise<FirebaseBucket | null> {
    const project = await this.db.project.findUnique({ where: { id: projectId }, select: { createdByUserId: true, firebaseBucket: true, firebaseKeyOwnerUserId: true } });
    if (!project) return null;
    if (project.firebaseBucket) {
      const selected = project.firebaseKeyOwnerUserId ? await this.userBucket(project.firebaseKeyOwnerUserId) : this.globalBucket();
      if (!selected || selected.name !== project.firebaseBucket) throw new Error('Firebase bucket của dự án không còn credential hợp lệ');
      return selected;
    }
    const global = this.globalBucket();
    const ownerId = project.createdByUserId || actorUserId || undefined;
    const personal = ownerId ? await this.userBucket(ownerId) : null;
    if (global && personal) {
      const [legacy] = await global.getFiles({ prefix: `projects/${projectId}/`, maxResults: 1 });
      if (legacy.length) {
        if (pin) await this.db.project.updateMany({ where: { id: projectId, firebaseBucket: null }, data: { firebaseBucket: global.name } });
        return global;
      }
    }
    const selected = personal || global;
    if (selected && pin) {
      await this.db.project.updateMany({ where: { id: projectId, firebaseBucket: null }, data: { firebaseBucket: selected.name, firebaseKeyOwnerUserId: personal && selected === personal ? ownerId : null } });
      const pinned = await this.db.project.findUnique({ where: { id: projectId }, select: { firebaseBucket: true, firebaseKeyOwnerUserId: true } });
      if (pinned?.firebaseBucket !== selected.name) return this.bucket(projectId, actorUserId, true);
    }
    return selected;
  }
  enabled() { return !!process.env.FIREBASE_STORAGE_BUCKET; }
  async projectObjects(projectId: string) {
    const bucket = await this.bucket(projectId); if (!bucket) return null;
    const [files] = await bucket.getFiles({ prefix: `projects/${projectId}/` });
    return { bucket: bucket.name, files: files.map(file => ({ key: file.name, bytes: Number(file.metadata.size || 0) })) };
  }
  async projectUsage(projectId: string) {
    const objects = await this.projectObjects(projectId); if (!objects) return null;
    return { bucket: objects.bucket, objects: objects.files.length, bytes: objects.files.reduce((sum, file) => sum + file.bytes, 0), prefix: `projects/${projectId}/` };
  }
  async uploadImage(entry: ImageEntry, actorUserId?: string) {
    const bucket = await this.bucket(entry.projectId, actorUserId, true); if (!bucket) return null;
    const { root, path, info } = firebaseImageRecord(entry);
    await bucket.file(path).save(entry.bytes, { resumable: false, contentType: entry.mime, metadata: { metadata: { sha256: entry.checksum, importItemId: entry.itemId } } });
    await Promise.all([
      bucket.file(`${root}/asset-${entry.itemId}.json`).save(JSON.stringify(info, null, 2), { resumable: false, contentType: 'application/json' }),
      bucket.file(`${root}/prompt-${entry.itemId}.md`).save(entry.prompt || entry.description || '', { resumable: false, contentType: 'text/markdown; charset=utf-8' })
    ]);
    return path;
  }
  async syncCatalog(projectId: string, text: string) {
    const bucket = await this.bucket(projectId, undefined, true); if (!bucket) return;
    await bucket.file(`projects/${projectId}/image-prompt-catalog.txt`).save(text, { resumable: false, contentType: 'text/plain; charset=utf-8' });
  }
  async deleteImage(projectId: string, path: string, itemId?: string | null) {
    if (!path.startsWith(`projects/${projectId}/`)) throw new Error('Đường dẫn ảnh Firebase không thuộc dự án');
    const bucket = await this.bucket(projectId); if (!bucket) throw new Error('Firebase credential của dự án không còn khả dụng');
    const files = [path, ...(itemId ? [`projects/${projectId}/asset-${itemId}.json`, `projects/${projectId}/prompt-${itemId}.md`] : [])];
    for (const file of files) await bucket.file(file).delete({ ignoreNotFound: true });
  }
  async deleteProject(projectId: string) {
    const bucket = await this.bucket(projectId); if (!bucket) return;
    await bucket.deleteFiles({ prefix: `projects/${projectId}/`, force: true });
  }
}
