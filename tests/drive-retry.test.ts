import { afterEach, describe, expect, it, vi } from 'vitest';
import { DriveImportService } from '../apps/api/src/drive-import.service';
import { PublicDriveClient, driveLogicalIds } from '../apps/api/src/drive-import.helpers';

vi.mock('@film/job-telemetry', () => ({ jobTelemetry: { append: vi.fn(async () => undefined) } }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const sourceUrl = 'https://drive.google.com/drive/folders/abcdefghijk123';
function retryFixture(status = 'FAILED') {
  const batch = { id: 'batch-1', projectId: 'project-1', sourceType: 'drive', sourceUrl, status };
  let current = status;
  const db = { importBatch: {
    findUnique: vi.fn(async () => ({ ...batch, status: current, items: [] })),
    updateMany: vi.fn(async ({ where, data }: any) => {
      if (!where.status.in.includes(current)) return { count: 0 };
      current = data.status;
      return { count: 1 };
    }),
    update: vi.fn(async () => undefined),
  } };
  const queue = { getJob: vi.fn(async () => null), add: vi.fn(async () => undefined) };
  const studio = { project: vi.fn(async () => undefined) };
  const service = Object.assign(Object.create(DriveImportService.prototype), { db, queue, studio }) as DriveImportService;
  return { service, db, queue, studio };
}

describe('retry Drive import batch', () => {
  it('queues the original batch once and rejects a second concurrent retry', async () => {
    vi.stubEnv('GOOGLE_DRIVE_API_KEY', 'test-key');
    const { service, queue } = retryFixture();
    const results = await Promise.allSettled([service.retry('editor', 'batch-1'), service.retry('editor', 'batch-1')]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith('scan-folder', expect.objectContaining({ batchId: 'batch-1', rootId: 'abcdefghijk123' }), expect.objectContaining({ jobId: 'batch-1' }));
  });
  it('requires editor access and a failed or partial Drive batch', async () => {
    vi.stubEnv('GOOGLE_DRIVE_API_KEY', 'test-key');
    const forbidden = retryFixture();
    forbidden.studio.project.mockRejectedValueOnce(new Error('FORBIDDEN'));
    await expect(forbidden.service.retry('outsider', 'batch-1')).rejects.toThrow('FORBIDDEN');
    expect(forbidden.queue.add).not.toHaveBeenCalled();
    const ready = retryFixture('READY');
    await expect(ready.service.retry('editor', 'batch-1')).rejects.toMatchObject({ status: 409 });
    expect(ready.queue.add).not.toHaveBeenCalled();
  });
  it('does not enqueue while the old queue job is still active', async () => {
    vi.stubEnv('GOOGLE_DRIVE_API_KEY', 'test-key');
    const { service, queue } = retryFixture('FAILED');
    queue.getJob.mockResolvedValueOnce({ getState: vi.fn(async () => 'active'), remove: vi.fn() } as any);
    await expect(service.retry('editor', 'batch-1')).rejects.toMatchObject({ status: 409 });
    expect(queue.add).not.toHaveBeenCalled();
  });
  it('rescans Drive but downloads only the image without stored binary', async () => {
    vi.stubEnv('GOOGLE_DRIVE_API_KEY', 'test-key');
    const file1 = { id: 'file-one', name: 'One.png', mimeType: 'image/png', md5Checksum: 'same' };
    const file2 = { id: 'file-two', name: 'Two.png', mimeType: 'image/png', md5Checksum: 'same' };
    const folder = { id: 'album', name: 'Album', mimeType: 'application/vnd.google-apps.folder' };
    vi.spyOn(PublicDriveClient.prototype, 'folder').mockResolvedValue({ id: 'abcdefghijk123', name: 'Film', mimeType: folder.mimeType });
    vi.spyOn(PublicDriveClient.prototype, 'children').mockImplementation(async id => id === 'abcdefghijk123' ? [folder] : id === 'album' ? [file1, file2] : []);
    const download = vi.spyOn(PublicDriveClient.prototype, 'image').mockResolvedValue(Buffer.from('image'));
    const ids1 = driveLogicalIds({ file: file1, type: 'IMAGE', groupId: 'album', groupName: 'Album', path: [] });
    const ids2 = driveLogicalIds({ file: file2, type: 'IMAGE', groupId: 'album', groupName: 'Album', path: [] });
    const items = new Map([
      [ids1.itemLogicalId, { id: 'item-one', name: 'One', reviewStatus: 'PENDING', storageKey: 'imports/already-stored', error: null }],
      [ids2.itemLogicalId, { id: 'item-two', name: 'Two', reviewStatus: 'PENDING', storageKey: null, error: 'Previous download failed' }],
    ]);
    const db = {
      importBatch: { update: vi.fn(async () => undefined), findUniqueOrThrow: vi.fn(async () => ({ projectId: 'project-1' })), findUnique: vi.fn(async () => ({ project: { bible: null } })) },
      importItem: { findFirst: vi.fn(async ({ where }: any) => items.get(where.logicalId)), update: vi.fn(async ({ where, data }: any) => ({ ...[...items.values()].find(item => item.id === where.id), ...data })) },
    };
    const studio = { uploadItem: vi.fn(async () => undefined), addItem: vi.fn() };
    const overview = { scheduleRefresh: vi.fn() };
    const service = Object.assign(Object.create(DriveImportService.prototype), { db, studio, overview }) as DriveImportService;
    const result = await (service as any).process({ batchId: 'batch-1', userId: 'editor', rootId: 'abcdefghijk123' });
    expect(result).toMatchObject({ images: 2, downloaded: 1, skipped: 1, failed: 0 });
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith(file2, expect.any(Number));
    expect(studio.uploadItem).toHaveBeenCalledTimes(1);
    expect(studio.uploadItem.mock.calls[0]?.[1]).toBe('item-two');
    expect(overview.scheduleRefresh).toHaveBeenCalledWith('project-1');
  });
});
