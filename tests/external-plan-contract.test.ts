import { describe, expect, it, vi } from 'vitest';
import { ExternalPlanService } from '../apps/api/src/external-plan.service';

const key = 'operation-key-12345678';
const createBody = { name: 'Phim A', brief: 'Một bộ phim', sourcePlanId: 'local-plan', idempotencyKey: key };
function setup() {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(undefined),
    externalPlanLink: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
    externalPlanReceipt: { findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: 'receipt-1' }), update: vi.fn().mockResolvedValue({}) },
    userQuota: { findUnique: vi.fn().mockResolvedValue(null) },
    project: { count: vi.fn().mockResolvedValue(0), create: vi.fn().mockResolvedValue({ id: 'film-project', name: 'Phim A' }), update: vi.fn().mockResolvedValue({ id: 'film-project' }) }
  };
  const db = {
    workspaceMember: { findMany: vi.fn().mockResolvedValue([{ workspaceId: 'work-1' }]) },
    externalPlanLink: { findUnique: vi.fn().mockResolvedValue({ ownerUserId: 'owner', sourcePlanId: 'local-plan' }) },
    generationJob: { findFirst: vi.fn().mockResolvedValue(null) },
    renderJob: { findFirst: vi.fn().mockResolvedValue(null) },
    videoTake: { findFirst: vi.fn().mockResolvedValue(null) },
    importItem: { findUnique: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx))
  };
  const studio = { project: vi.fn().mockResolvedValue({ id: 'film-project' }) };
  const service = new ExternalPlanService(db as never, studio as never);
  return { service, db, tx, studio };
}

describe('external plan contract', () => {
  it('reads an uploaded draft without approving it and rejects another project item', async () => {
    const { service, db, studio } = setup();
    vi.stubEnv('JWT_SECRET', 'test-secret-for-plan-media-at-least-32-characters');
    vi.stubEnv('FRONTEND_URL', 'https://film.test');
    try {
      db.importItem.findUnique.mockResolvedValue({ storageKey: 'imports/item.png', reviewStatus: 'PENDING', batch: { projectId: 'film-project' } });
      const media = await service.importItemMediaUrl('owner', 'film-project', 'item-1');
      expect(media).toMatchObject({ projectId: 'film-project', itemId: 'item-1' });
      expect(new URL(media.url).pathname).toBe('/media/external-plan/import-items/item-1/media');
      expect(studio.project).toHaveBeenCalledWith('owner', 'film-project');
      await expect(service.importItemMediaUrl('owner', 'different-project', 'item-1')).rejects.toThrow(/không thuộc/);
      db.importItem.findUnique.mockResolvedValue({ storageKey: 'imports/item.png', reviewStatus: 'REJECTED', batch: { projectId: 'film-project' } });
      await expect(service.importItemMediaUrl('owner', 'film-project', 'item-1')).rejects.toThrow(/không thuộc/);
    } finally { vi.unstubAllEnvs(); }
  });

  it('reuses the linked Film Studio project on a retried create', async () => {
    const { service, tx } = setup();
    tx.externalPlanLink.findUnique.mockResolvedValue({ projectId: 'film-project', project: { name: 'Phim A' } });
    await expect(service.create('owner', createBody)).resolves.toEqual({ projectId: 'film-project', name: 'Phim A' });
    expect(tx.project.create).not.toHaveBeenCalled();
  });

  it('creates one linked project when the plan has no binding', async () => {
    const { service, tx } = setup();
    await expect(service.create('owner', createBody)).resolves.toEqual({ projectId: 'film-project', name: 'Phim A' });
    expect(tx.externalPlanLink.create).toHaveBeenCalledWith({ data: { projectId: 'film-project', ownerUserId: 'owner', sourcePlanId: 'local-plan' } });
  });

  it('stores an immutable draft receipt and returns the same receipt on retry', async () => {
    const { service, tx } = setup();
    const body = { projectId: 'film-project', sourcePlanId: 'local-plan', sourceJobId: 'job-1', sourceRunId: 'run-1', inputRevision: 2, kind: 'story', content: 'Nguyên văn', internalReview: 'approved', idempotencyKey: key };
    const first = await service.artifact('owner', body);
    expect(first).toEqual({ projectId: 'film-project', receiptId: 'receipt-1', status: 'draft' });
    expect(tx.externalPlanReceipt.create).toHaveBeenCalledWith({ data: expect.objectContaining({ content: 'Nguyên văn', operation: 'artifact', sourceRevision: 2 }) });
    const requestHash = tx.externalPlanReceipt.create.mock.calls[0]![0].data.requestHash;
    tx.externalPlanReceipt.findUnique.mockResolvedValue({ operation: 'artifact', requestHash, response: first });
    await expect(service.artifact('owner', body)).resolves.toEqual(first);
    expect(tx.externalPlanReceipt.create).toHaveBeenCalledTimes(1);
    await expect(service.artifact('owner', { ...body, content: 'Đã đổi' })).rejects.toThrow(/Idempotency key/);
  });

  it('rejects stale metadata updates without writing the project', async () => {
    const { service, tx } = setup();
    tx.externalPlanReceipt.findFirst.mockResolvedValue({ sourceRevision: 4 });
    await expect(service.update('owner', { ...createBody, projectId: 'film-project', sourceRevision: 3, scope: { episode: '', shot_group: '', shot: '' } })).rejects.toThrow(/đã cũ/);
    expect(tx.project.update).not.toHaveBeenCalled();
  });

  it('rejects a source plan that is not bound to this project', async () => {
    const { service, db } = setup();
    db.externalPlanLink.findUnique.mockResolvedValue({ ownerUserId: 'other', sourcePlanId: 'local-plan' });
    await expect(service.artifact('owner', { projectId: 'film-project', sourcePlanId: 'local-plan', sourceJobId: 'job-1', sourceRunId: 'run-1', inputRevision: 1, kind: 'story', content: 'x', internalReview: 'approved', idempotencyKey: key })).rejects.toThrow(/không thuộc/);
  });

  it('does not report a completed image without a verified stored file', async () => {
    const { service, db } = setup();
    db.generationJob.findFirst.mockResolvedValue({ id: 'image-job', status: 'READY', targetType: 'image', provider: 'byteplus', result: { storageKey: 'wrong-project/image.png' }, actualCost: null });
    await expect(service.job('owner', 'film-project', 'image-job')).resolves.toMatchObject({ projectId: 'film-project', jobId: 'image-job', status: 'waiting_review' });
  });

  it('maps a queued render without inventing duration or a file URL', async () => {
    const { service, db } = setup();
    db.renderJob.findFirst.mockResolvedValue({ id: 'render-job', status: 'QUEUED' });
    await expect(service.job('owner', 'film-project', 'render-job')).resolves.toEqual({ projectId: 'film-project', jobId: 'render-job', status: 'queued' });
  });
});
