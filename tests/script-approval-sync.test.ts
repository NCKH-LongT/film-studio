import { describe, expect, it, vi } from 'vitest';
import { ScriptTransferService } from '../apps/api/src/script-transfer.service';

function setup() {
  const rows = [1, 2].map(number => ({ id: `ep${number}`, projectId: 'project', number, title: `Tập ${number}`,
    scenes: [{ id: `scene${number}`, stableId: 'scene_01', order: 0, title: 'Núi tuyết', content: { action: 'Samurai ở lại.' }, links: [], shots: [] }] }));
  const versions = new Map<string, any>();
  const db = {
    $executeRaw: vi.fn().mockResolvedValue(0),
    episode: { findMany: vi.fn(async () => structuredClone(rows)) },
    scene: { findMany: vi.fn(async ({ where }: any) => structuredClone(rows.find(ep => ep.id === where.episodeId)!.scenes)) },
    scriptVersion: {
      findFirst: vi.fn(async ({ where }: any) => versions.get(where.episodeId) || null),
      create: vi.fn(async ({ data }: any) => { const result = { id: `v-${data.episodeId}-${data.versionNo}`, ...data }; versions.set(data.episodeId, result); return result; }),
    },
    $transaction: vi.fn(async (fn: any, _options: any) => fn(db)),
  };
  const studio = { project: vi.fn(async () => ({ id: 'project', name: 'Phim' })) };
  return { db, rows, studio, service: new ScriptTransferService(db as never, studio as never) };
}

describe('Liêm Studio script approval', () => {
  it('checks reviewer permission and approves only selected episodes in the guarded transaction', async () => {
    const { service, db, studio } = setup();
    const document = await service.export('owner', 'project');
    document.episodes = document.episodes.filter(ep => ep.number === 1);
    const result = await service.import('owner', 'project', { document, mode: 'merge', autoMapAssets: false, approve: true });
    expect(studio.project).toHaveBeenCalledWith('owner', 'project', 'REVIEWER');
    expect(result.approvedVersions).toEqual([{ episodeId: 'ep1', number: 1, versionId: 'v-ep1-1', versionNo: 1 }]);
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: 'Serializable' }));
    expect(db.scriptVersion.create).toHaveBeenCalledTimes(1);
    expect(db.scriptVersion.create.mock.calls[0]![0].data.structuredJson.scenes[0].content.action).toBe('Samurai ở lại.');
    await service.import('owner', 'project', { document, mode: 'merge', autoMapAssets: false, approve: true });
    expect(db.scriptVersion.create).toHaveBeenCalledTimes(1); // Lost response retry.
  });

  it('does not approve or modify when the reviewed revision is stale', async () => {
    const { service, db, rows } = setup();
    const document = await service.export('owner', 'project');
    rows[0]!.scenes[0]!.content.action = 'Nội dung đã bị sửa';
    await expect(service.import('owner', 'project', { document, mode: 'merge', approve: true })).rejects.toThrow('thay đổi');
    expect(db.scriptVersion.create).not.toHaveBeenCalled();
  });

  it('ordinary imports remain drafts and missing permission cannot approve', async () => {
    const { service, db, studio } = setup();
    const document = await service.export('owner', 'project');
    await service.import('owner', 'project', { document, mode: 'merge' });
    expect(db.scriptVersion.create).not.toHaveBeenCalled();
    studio.project.mockImplementation(async (...args: any[]) => { if (args[2] === 'REVIEWER') throw Error('Forbidden'); return { id: 'project', name: 'Phim' }; });
    await expect(service.import('owner', 'project', { document, mode: 'merge', approve: true })).rejects.toThrow('Forbidden');
    expect(db.scriptVersion.create).not.toHaveBeenCalled();
  });

  it('rejects a partial episode or automatic remapping during approval', async () => {
    const { service, db, rows } = setup();
    rows[0]!.scenes.push({ ...structuredClone(rows[0]!.scenes[0]!), id: 'second', stableId: 'scene_02', order: 1 });
    const document = await service.export('owner', 'project');
    document.episodes[0]!.scenes.pop();
    await expect(service.import('owner', 'project', { document, mode: 'merge', approve: true })).rejects.toThrow('thiếu cảnh');
    expect(db.scriptVersion.create).not.toHaveBeenCalled();
    await expect(service.import('owner', 'project', { document, mode: 'merge', approve: true, autoMapAssets: true })).rejects.toThrow('Ánh xạ');
  });

  it('imports a new reviewed episode and snapshots its original dialogue', async () => {
    const { service, db, rows } = setup();
    Object.assign(db.episode, { create: vi.fn(async ({ data }: any) => {
      const ep = { ...data, id: `ep${data.number}`, scenes: [] }; rows.push(ep); return ep;
    }) });
    Object.assign(db.scene, { create: vi.fn(async ({ data }: any) => {
      const scene = { ...data, id: 'new-scene', links: [], shots: [] };
      rows.find(ep => ep.id === data.episodeId)!.scenes.push(scene); return scene;
    }) });
    const document = await service.export('owner', 'project');
    document.episodes = [{ number: 3, title: 'Trận cuối', scenes: [{ stableId: 'scene_01', order: 0,
      title: 'Núi tuyết', content: { action: 'Samurai bước ra.', dialogue: 'Ta ở lại.' }, shots: [] }] }];
    const result = await service.import('owner', 'project', { document, mode: 'override', autoMapAssets: false, approve: true });
    expect(result.approvedVersions).toEqual([{ episodeId: 'ep3', number: 3, versionId: 'v-ep3-1', versionNo: 1 }]);
    expect(db.scriptVersion.create.mock.calls[0]![0].data.structuredJson.scenes[0].content.dialogue).toBe('Ta ở lại.');
    expect(rows).toHaveLength(3);
  });
});
