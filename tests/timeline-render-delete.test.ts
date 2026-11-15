import { describe, expect, it, vi } from 'vitest';
import { TimelineService } from '../apps/api/src/timeline.service';
import type { Db } from '../apps/api/src/db';
import type { StudioService } from '../apps/api/src/studio.service';
import type { StorageQuotaService } from '../apps/api/src/storage-quota.service';

function fixture(status = 'READY', storageKey = 'renders/project-1/render-1/movie.mp4') {
  const db = {
    renderJob: { findFirst: vi.fn(async () => ({ id: 'render-1', projectId: 'project-1', status, storageKey, subtitleKey: 'renders/project-1/render-1/subtitles.srt' })), delete: vi.fn(async () => undefined) },
    projectStatsSnapshot: { updateMany: vi.fn(async () => undefined) }
  };
  const studio = { project: vi.fn(async () => ({})) };
  const service = new TimelineService(db as unknown as Db, studio as unknown as StudioService, {} as StorageQuotaService);
  const send = vi.fn(async () => undefined);
  (service as unknown as { s3: { send: typeof send } }).s3 = { send };
  return { db, studio, service, send };
}

describe('render deletion', () => {
  it('checks editor permission and deletes the MP4 and subtitle object before the DB row', async () => {
    const { db, studio, service, send } = fixture();
    await expect(service.deleteRender('user-1', 'project-1', 'render-1')).resolves.toEqual({ deleted: true, deletedFiles: 2 });
    expect(studio.project).toHaveBeenCalledWith('user-1', 'project-1', 'EDITOR');
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.every(([command]) => command.constructor.name === 'DeleteObjectCommand')).toBe(true);
    expect(db.renderJob.delete).toHaveBeenCalledWith({ where: { id: 'render-1' } });
  });
  it('refuses an active render or a storage key outside its render folder', async () => {
    const active = fixture('PROCESSING');
    await expect(active.service.deleteRender('user-1', 'project-1', 'render-1')).rejects.toMatchObject({ status: 400 });
    expect(active.send).not.toHaveBeenCalled();
    const wrongPath = fixture('READY', 'renders/project-2/render-1/movie.mp4');
    await expect(wrongPath.service.deleteRender('user-1', 'project-1', 'render-1')).rejects.toMatchObject({ status: 400 });
    expect(wrongPath.send).not.toHaveBeenCalled();
    expect(wrongPath.db.renderJob.delete).not.toHaveBeenCalled();
  });
});
