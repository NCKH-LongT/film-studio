import { BadRequestException } from '@nestjs/common';
import { sha256, parseReferenceFileName, type ImagePromptEntry } from '@film/schemas';

export type DriveFolderLink = { id: string; resourceKey?: string };
export type DriveFile = { id: string; name: string; mimeType: string; size?: string; md5Checksum?: string; modifiedTime?: string; description?: string; resourceKey?: string; capabilities?: { canDownload?: boolean } };
export type DriveImage = { file: DriveFile; type: 'CHARACTER' | 'PROP' | 'LOCATION' | 'IMAGE'; groupId: string; groupName: string; path: string[]; catalogCode?: string; variant?: string; versionTag?: string | null };
export class DriveAccessBlockedError extends Error {
  constructor() {
    super('Google đang chặn tải ảnh từ mạng của server vì phát hiện truy vấn tự động. Tạm dừng nhập Drive, kiểm tra lưu lượng/IP với nhà cung cấp server hoặc dùng tải tệp/ZIP trên web.');
    this.name = 'DriveAccessBlockedError';
  }
}
const folderMime = 'application/vnd.google-apps.folder';
export { folderMime };
const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');

export function parseDriveFolderLink(value: string): DriveFolderLink {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new BadRequestException('Cần URL thư mục Google Drive hợp lệ'); }
  const match = url.pathname.match(/^\/(?:drive\/(?:u\/\d+\/)?|drive\/u\/\d+\/)?folders\/([A-Za-z0-9_-]{10,})\/?$/);
  if (url.protocol !== 'https:' || url.hostname !== 'drive.google.com' || !match || url.username || url.password || url.port) throw new BadRequestException('Chỉ chấp nhận link thư mục drive.google.com');
  const resourceKey = url.searchParams.get('resourcekey') || undefined;
  if (resourceKey && !/^[A-Za-z0-9_-]{1,200}$/.test(resourceKey)) throw new BadRequestException('Resource key không hợp lệ');
  return { id: match[1]!, resourceKey };
}

export function driveCategory(name: string): DriveImage['type'] | null {
  const value = plain(name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/^(thu muc|folder) /, '');
  if (['nhan vat', 'character', 'characters'].includes(value)) return 'CHARACTER';
  if (['prop', 'props', 'dao cu'].includes(value)) return 'PROP';
  if (['boi canh', 'location', 'locations', 'background', 'backgrounds', 'backgroundscene', 'background scene', 'background scenes'].includes(value)) return 'LOCATION';
  return null;
}

export function episodeHint(parts: string[]): number | null {
  for (const part of parts) {
    const match = plain(part).match(/(?:^|[^a-z0-9])(?:ep|episode|tap)[\s_-]*0*(\d{1,3})(?:[^a-z0-9]|$)/i);
    if (match) return Number(match[1]);
  }
  return null;
}
export function sceneHint(parts: string[]): string | null {
  for (const part of parts) {
    const match = plain(part).match(/(?:^|[^a-z0-9])(?:scene|sc|canh)[\s_-]*0*(\d{1,3})(?:[^a-z0-9]|$)/i);
    if (match) return `SC${match[1]!.padStart(2, '0')}`;
  }
  return null;
}
export function driveLogicalIds(image: DriveImage) {
  return {
    groupLogicalId: `DRV_${sha256(image.groupId).slice(0, 24)}`,
    itemLogicalId: `DIMG_${sha256(`${image.file.id}:${image.file.md5Checksum || image.file.modifiedTime || ''}`).slice(0, 32)}`,
  };
}

export function matchDriveCatalogEntry(groupName: string, entries: ImagePromptEntry[]): ImagePromptEntry | undefined {
  return entries.find(entry => entry.name === groupName || entry.name.split(',')[0]?.trim() === groupName);
}

export async function collectDriveImages(client: Pick<PublicDriveClient, 'folder' | 'children'>, rootId: string, resourceKey?: string, catalogEntries: ImagePromptEntry[] = []): Promise<DriveImage[]> {
  await client.folder(rootId, resourceKey);
  const roots = await client.children(rootId, resourceKey);
  const images: DriveImage[] = [];
  let folders = 1;
  const visited = new Set<string>([rootId]);
  const names = new Set<string>();
  async function visitGroup(group: DriveFile, type: DriveImage['type'], path: string[], catalogCode?: string) {
    const pending: { folder: DriveFile; path: string[] }[] = [{ folder: group, path }];
    while (pending.length) {
      const current = pending.shift()!;
      if (visited.has(current.folder.id)) continue;
      visited.add(current.folder.id);
      if (++folders > 150) throw new BadRequestException('Vượt quá 150 thư mục');
      for (const child of await client.children(current.folder.id, current.folder.resourceKey)) {
        if (child.mimeType === folderMime) { pending.push({ folder: child, path: [...current.path, child.name] }); continue; }
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(child.mimeType)) continue;
        const duplicateKey = `${group.id}:${child.name}`;
        if (names.has(duplicateKey)) throw new BadRequestException(`Trùng tên ảnh ${child.name} trong bộ ${group.name}; cần chọn đúng ID hoặc đổi tên`);
        names.add(duplicateKey);
        const parsed = catalogCode ? parseReferenceFileName(child.name, group.name) : null;
        images.push({ file: child, type, groupId: group.id, groupName: group.name, path: [...current.path, child.name], ...(catalogCode ? { catalogCode, ...(parsed ? { variant: parsed.variant, versionTag: parsed.versionTag } : {}) } : {}) });
        if (images.length > 500) throw new BadRequestException('Vượt quá 500 ảnh');
      }
    }
  }
  for (const root of roots) {
    if (root.mimeType !== folderMime) continue;
    const category = driveCategory(root.name);
    if (category) {
      const groups = await client.children(root.id, root.resourceKey);
      for (const group of groups) if (group.mimeType === folderMime) {
        await visitGroup(group, category, [root.name, group.name], matchDriveCatalogEntry(group.name, catalogEntries)?.code);
      }
    } else {
      const entry = matchDriveCatalogEntry(root.name, catalogEntries);
      await visitGroup(root, entry?.kind || 'IMAGE', [root.name], entry?.code);
    }
  }
  if (!images.length) throw new BadRequestException('Không tìm thấy ảnh PNG, JPEG hoặc WebP trong các thư mục con của Drive. Kiểm tra quyền xem và cấu trúc thư mục.');
  return images;
}

export class PublicDriveClient {
  constructor(private apiKey: string, private rootResource?: { id: string; key: string }) {}
  private async request(id: string, query: Record<string, string>, resourceKey?: string): Promise<Response> {
    const url = new URL(`https://www.googleapis.com/drive/v3/files/${id ? encodeURIComponent(id) : ''}`);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    url.searchParams.set('key', this.apiKey);
    const keys = [this.rootResource ? `${this.rootResource.id}/${this.rootResource.key}` : '', resourceKey || ''].filter(Boolean);
    const headers = keys.length ? { 'X-Goog-Drive-Resource-Keys': [...new Set(keys)].join(',') } : undefined;
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) {
      const raw = await response.text();
      if (response.status === 403 && /(?:computer|network)\s+may\s+be\s+sending\s+automated\s+queries/i.test(raw)) throw new DriveAccessBlockedError();
      let body: { error?: { message?: string; errors?: { reason?: string }[] } } = {};
      try { body = JSON.parse(raw); } catch { /* Google can return an HTML error page. */ }
      const reason = body.error?.errors?.[0]?.reason;
      const message = body.error?.message || reason || `Google không trả lỗi JSON (${response.headers.get('content-type') || 'không rõ Content-Type'}). Kiểm tra GOOGLE_DRIVE_API_KEY trong API container và quyền dùng Drive API`;
      const operation = id ? 'files.get' : 'files.list';
      throw new Error(`Google Drive HTTP ${response.status} (${operation}): ${message.slice(0, 240)}`);
    }
    return response;
  }
  async folder(id: string, resourceKey?: string): Promise<DriveFile> {
    const response = await this.request(id, { fields: 'id,name,mimeType,resourceKey', ...(resourceKey ? { resourceKey } : {}) }, resourceKey ? `${id}/${resourceKey}` : undefined);
    const file = await response.json() as DriveFile;
    if (file.mimeType !== folderMime) throw new BadRequestException('Link phải trỏ tới thư mục Drive');
    return file;
  }
  async children(parentId: string, resourceKey?: string): Promise<DriveFile[]> {
    const files: DriveFile[] = [];
    let pageToken = '';
    do {
      const response = await this.request('', {
        q: `'${parentId}' in parents and trashed = false`,
        fields: 'nextPageToken,files(id,name,mimeType,size,md5Checksum,modifiedTime,description,resourceKey,capabilities(canDownload))',
        pageSize: '1000',
        ...(pageToken ? { pageToken } : {}),
      }, resourceKey ? `${parentId}/${resourceKey}` : undefined);
      const page = await response.json() as { nextPageToken?: string; files?: DriveFile[] };
      files.push(...(page.files || []));
      pageToken = page.nextPageToken || '';
      if (files.length > 2000) throw new Error('Thư mục có quá nhiều mục (giới hạn 2000)');
    } while (pageToken);
    return files;
  }
  async image(file: DriveFile, maxBytes: number): Promise<Buffer> {
    if (file.capabilities?.canDownload === false) throw new Error(`Drive không cho tải ảnh ${file.name}`);
    if (Number(file.size || 0) > maxBytes) throw new Error(`Ảnh ${file.name} vượt quá giới hạn tải`);
    const response = await this.request(file.id, { alt: 'media', ...(file.resourceKey ? { resourceKey: file.resourceKey } : {}) }, file.resourceKey ? `${file.id}/${file.resourceKey}` : undefined);
    if (Number(response.headers.get('content-length') || 0) > maxBytes) throw new Error(`Ảnh ${file.name} vượt quá giới hạn tải`);
    const reader = response.body?.getReader();
    if (!reader) throw new Error(`Ảnh ${file.name} rỗng`);
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) throw new Error(`Ảnh ${file.name} vượt quá giới hạn tải`);
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => undefined); }
    return Buffer.concat(chunks, size);
  }
}
