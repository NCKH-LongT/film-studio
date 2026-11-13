import { describe, expect, it, vi } from 'vitest';
import { ProductionImportService } from '../apps/api/src/production-import.service';
import { StudioService } from '../apps/api/src/studio.service';

describe('approved image synchronization', () => {
  it('replaces an older pinned version instead of leaving it on the scene', async () => {
    const old = { id: 'old', assetId: 'asset', assetVersionId: 'old', role: 'character', assetVersion: { metadata: { fileName: 'Martin.png' } } };
    const db = {
      sceneReference: { findMany: vi.fn().mockResolvedValue([{ sceneId: 'scene', role: 'character', fileName: 'Martin.png', design: { code: 'C01' } }]) },
      asset: { findMany: vi.fn().mockResolvedValue([{ id: 'asset', logicalId: 'C01', versions: [
        { id: 'new', versionNo: 2, storageKey: 'new.png', metadata: { fileName: 'Martin.png' } },
        { id: 'old', versionNo: 1, storageKey: 'old.png', metadata: { fileName: 'Martin.png' } }
      ] }]) },
      storyAssetLink: { findMany: vi.fn().mockResolvedValue([old]), create: vi.fn() },
      shot: { findMany: vi.fn().mockResolvedValue([]) }
    };
    const studio = { project: vi.fn(), repinApprovedVersion: vi.fn().mockResolvedValue(2) };
    const service = new ProductionImportService(db as never, studio as never);
    vi.spyOn(service, 'syncByteplus').mockResolvedValue({ created: false, reason: 'existing-map' });
    vi.spyOn(service, 'map').mockResolvedValue({ source: {} as never, episodes: [] });

    expect(await service.resolve('user', 'project')).toEqual({ linked: 0, shotLinks: 0, updated: 2, unresolved: 0 });
    expect(studio.repinApprovedVersion).toHaveBeenCalledWith('user', 'project', 'old', 'new');
    expect(db.storyAssetLink.create).not.toHaveBeenCalled();
  });

  it('also synchronizes an old first frame when the scene has no image reference', async () => {
    const db = {
      sceneReference: { findMany: vi.fn().mockResolvedValue([]) },
      asset: { findMany: vi.fn().mockResolvedValue([{ id: 'asset', logicalId: 'C01', versions: [
        { id: 'new', versionNo: 2, storageKey: 'new.png', metadata: { fileName: 'Martin.png' } },
        { id: 'old', versionNo: 1, storageKey: 'old.png', metadata: { fileName: 'Martin.png' } }
      ] }]) }
    };
    const studio = { project: vi.fn(), repinApprovedVersion: vi.fn().mockResolvedValue(1) };
    const service = new ProductionImportService(db as never, studio as never);
    vi.spyOn(service, 'syncByteplus').mockResolvedValue({ created: false, reason: 'existing-map' });
    vi.spyOn(service, 'map').mockResolvedValue({ source: {} as never, episodes: [] });

    expect(await service.resolve('user', 'project')).toEqual({ linked: 0, shotLinks: 0, updated: 1, unresolved: 0 });
    expect(studio.repinApprovedVersion).toHaveBeenCalledWith('user', 'project', 'old', 'new');
  });

  it('repoints scene links and shot frames and marks affected shots stale', async () => {
    const version = (id: string, versionNo: number) => ({ id, versionNo, assetId: 'asset', storageKey: `${id}.png`, metadata: { fileName: 'Martin.png' }, asset: { projectId: 'project' } });
    const tx = {
      $executeRaw: vi.fn(),
      assetVersion: { findUnique: vi.fn(({ where }: { where: { id: string } }) => version(where.id, where.id === 'old' ? 1 : 2)) },
      storyAssetLink: { findMany: vi.fn().mockResolvedValue([{ sceneId: 'scene', shotId: null }]), updateMany: vi.fn() },
      shotFrame: { findMany: vi.fn().mockResolvedValue([{ shotId: 'shot' }]), updateMany: vi.fn() },
      shot: { findMany: vi.fn().mockResolvedValue([{ id: 'shot' }]), updateMany: vi.fn() },
      frameDependency: { findMany: vi.fn().mockResolvedValue([]) },
      videoTake: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn() }
    };
    const db = { $transaction: vi.fn((fn: (tx: typeof tx) => Promise<number>) => fn(tx)) };
    const studio = new StudioService(db as never, {} as never);
    vi.spyOn(studio, 'project').mockResolvedValue({} as never);

    expect(await studio.repinApprovedVersion('user', 'project', 'old', 'new')).toBe(2);
    expect(tx.storyAssetLink.updateMany).toHaveBeenCalledWith({ where: { assetId: 'asset', assetVersionId: 'old' }, data: { assetVersionId: 'new' } });
    expect(tx.shotFrame.updateMany).toHaveBeenCalledWith({ where: { assetVersionId: 'old', role: { in: ['first', 'last'] } }, data: { assetVersionId: 'new' } });
    expect(tx.shot.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['shot'] } }, data: { status: 'STALE', approvedVideoTakeId: null } });
  });
});
