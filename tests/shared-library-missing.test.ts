import { describe, expect, it, vi } from 'vitest';
import { SharedLibraryService } from '../apps/api/src/shared-library.service';

const missing = () => Object.assign(new Error('Not Found'), { $metadata: { httpStatusCode: 404 } });
const version = { id: 'v1', assetId: 'asset', versionNo: 1, storageKey: 'imports/source/image.png', sha256: 'sha', metadata: { fileName: 'image.png' }, markdown: null, sourceKind: 'web', sourceItemId: null };
const file = { key: 'shared-library/shared/image.png', sha256: 'sha', size: 10, mime: 'image/png', metadata: version.metadata };

function setup(options: { asset?: unknown; shared?: unknown; imported?: unknown; missingKeys?: string[] }) {
  const create = vi.fn();
  const db = {
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'user' }) },
    asset: { findFirst: vi.fn().mockResolvedValue(options.asset ?? null), findUnique: vi.fn().mockResolvedValue(options.imported ?? null), create },
    sharedLibraryItem: { findUnique: vi.fn().mockResolvedValue(options.shared ?? null), create },
    projectStatsSnapshot: { updateMany: vi.fn() },
  };
  const studio = { project: vi.fn().mockResolvedValue({ id: 'source' }) };
  const quota = { reserve: vi.fn().mockResolvedValue(true), release: vi.fn() };
  const service = new SharedLibraryService(db as never, studio as never, quota as never);
  const copied: Array<{ from: string; to: string }> = [];
  const send = vi.fn(async (command: { constructor: { name: string }; input: { Key?: string; CopySource?: string } }) => {
    if (['HeadObjectCommand', 'GetObjectCommand'].includes(command.constructor.name) && options.missingKeys?.includes(command.input.Key || '')) throw missing();
    if (command.constructor.name === 'CopyObjectCommand') copied.push({ from: command.input.CopySource || '', to: command.input.Key || '' });
    return { ContentLength: 10, ContentType: 'image/png' };
  });
  (service as unknown as { s3: { send: typeof send } }).s3.send = send;
  return { service, db, quota, copied };
}

describe('shared album missing images', () => {
  it('rejects publishing when the approved source image was deleted', async () => {
    const { service, db } = setup({ asset: { id: 'asset', type: 'CHARACTER', name: 'Lia', description: '', versions: [version] }, missingKeys: [version.storageKey] });
    await expect(service.publishAsset('user', 'source', 'asset')).rejects.toThrow(/Ảnh nguồn đã bị xóa/);
    expect(db.sharedLibraryItem.create).not.toHaveBeenCalled();
  });

  it('repairs a missing published image from the approved source', async () => {
    const { service, copied } = setup({ asset: { id: 'asset', type: 'CHARACTER', name: 'Lia', description: '', versions: [version] }, shared: { id: 'shared', files: [file] }, missingKeys: [file.key] });
    await expect(service.publishAsset('user', 'source', 'asset')).resolves.toMatchObject({ id: 'shared', alreadyPublished: true });
    expect(copied).toEqual([{ from: 'film-studio/imports/source/image.png', to: file.key }]);
  });

  it('rejects importing a deleted library image without creating a target asset', async () => {
    const { service, db, quota } = setup({ shared: { id: 'shared', kind: 'CHARACTER', files: [file] }, missingKeys: [file.key] });
    await expect(service.importItem('user', 'target', 'shared')).rejects.toThrow(/Ảnh trong thư viện đã bị xóa/);
    expect(db.asset.create).not.toHaveBeenCalled();
    expect(quota.reserve).not.toHaveBeenCalled();
  });

  it('restores a missing target image when the album is imported again', async () => {
    const targetKey = 'imports/target/library/shared/image.png';
    const imported = { id: 'target-asset', versions: [{ ...version, storageKey: targetKey, sourceKind: 'library', sourceItemId: 'shared' }] };
    const { service, copied } = setup({ shared: { id: 'shared', kind: 'CHARACTER', files: [file] }, imported, missingKeys: [targetKey] });
    await expect(service.importItem('user', 'target', 'shared')).resolves.toMatchObject({ assetId: 'target-asset', alreadyImported: true });
    expect(copied).toEqual([{ from: `film-studio/${file.key}`, to: targetKey }]);
  });

  it('returns not found for a deleted shared image media request', async () => {
    const { service } = setup({ shared: { id: 'shared', kind: 'CHARACTER', files: [file] }, missingKeys: [file.key] });
    await expect(service.media('user', 'shared', 0)).rejects.toThrow(/Ảnh trong thư viện đã bị xóa/);
  });
});
