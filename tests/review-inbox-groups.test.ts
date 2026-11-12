import { describe, expect, it, vi } from 'vitest';
import { groupReviewEntries, hasImportProblem, isReviewReady, type ReviewItem } from '../apps/web/src/components/review-inbox-groups';
import { StudioService } from '../apps/api/src/studio.service';

const batch = { id: 'batch', sourceType: 'drive', status: 'PARTIAL', createdAt: new Date().toISOString(), items: [] };
const item = (id: string, props: Partial<ReviewItem> = {}): ReviewItem => ({ id, logicalId: id, name: id, type: 'IMAGE', mediaState: 'READY', reviewStatus: 'PENDING', storageKey: `imports/project/${id}/image.png`, ...props });

describe('Review Inbox image groups', () => {
  it('groups album images across batches by catalog identity and section', () => {
    const entries = [
      item('one', { normalizedData: { catalogCode: 'C01', groupLogicalId: 'C01', groupName: 'Martin' } }),
      item('two', { normalizedData: { catalogCode: 'C01', groupLogicalId: 'C01', groupName: 'Martin' } }),
      item('three', { type: 'LOCATION', normalizedData: { groupLogicalId: 'B01', groupName: 'Ash Creek' } }),
      item('four', { type: 'PROP', normalizedData: { groupLogicalId: 'P01', groupName: 'Chìa khóa' } }),
    ].map(value => ({ item: value, batch }));
    const sections = groupReviewEntries(entries);
    expect(sections.map(section => section.label)).toEqual(['Nhân vật', 'Bối cảnh', 'Props']);
    expect(sections[0]?.groups[0]).toMatchObject({ code: 'C01', name: 'Martin' });
    expect(sections[0]?.groups[0]?.entries.map(entry => entry.item.id)).toEqual(['one', 'two']);
  });

  it('flags missing or failed binary, but never an approved image', () => {
    expect(hasImportProblem(item('missing', { mediaState: 'PENDING_BINARY' }))).toBe(true);
    expect(hasImportProblem(item('no-file', { storageKey: undefined }))).toBe(true);
    expect(hasImportProblem(item('failed', { error: 'Download failed' }))).toBe(true);
    expect(hasImportProblem(item('approved', { mediaState: 'PENDING_BINARY', reviewStatus: 'APPROVED' }))).toBe(false);
    expect(isReviewReady(item('ready'))).toBe(true);
    expect(isReviewReady(item('no-file', { storageKey: undefined }))).toBe(false);
    expect(isReviewReady(item('failed', { error: 'Download failed' }))).toBe(false);
  });
});

describe('bulk cleanup of failed import items', () => {
  function fixture(rows: ReturnType<typeof item>[]) {
    const db = { importItem: { findMany: vi.fn(async () => rows) }, importBatch: { deleteMany: vi.fn(async () => ({ count: 1 })) } };
    const service = Object.assign(Object.create(StudioService.prototype), { db }) as StudioService;
    vi.spyOn(service, 'project').mockResolvedValue({ id: 'project' } as never);
    vi.spyOn(service, 'deleteImportItem').mockResolvedValue({ deleted: true });
    return { service, db };
  }
  it('deletes only problem items, refuses approved and healthy items', async () => {
    const { service } = fixture([
      item('failed', { mediaState: 'PENDING_BINARY', error: 'HTTP 403' }),
      item('ready'),
      item('approved', { reviewStatus: 'APPROVED', error: 'old error' }),
    ]);
    const result = await service.deleteProblemImportItems('editor', 'project', { itemIds: ['failed', 'ready', 'approved'] });
    expect(result.succeeded).toEqual(['failed']);
    expect(result.failed.map(value => value.id)).toEqual(['ready', 'approved']);
    expect(service.deleteImportItem).toHaveBeenCalledExactlyOnceWith('editor', 'failed');
  });
  it('checks project ownership and editor role before deleting anything', async () => {
    const { service } = fixture([item('failed', { error: 'HTTP 403' })]);
    vi.mocked(service.project).mockRejectedValueOnce(new Error('FORBIDDEN'));
    await expect(service.deleteProblemImportItems('viewer', 'project', { itemIds: ['failed'] })).rejects.toThrow('FORBIDDEN');
    expect(service.deleteImportItem).not.toHaveBeenCalled();
    await expect(service.deleteProblemImportItems('editor', 'project', { itemIds: ['outside', 'failed'] })).rejects.toMatchObject({ status: 404 });
    expect(service.deleteImportItem).not.toHaveBeenCalled();
  });
  it('deletes only an empty failed batch in the requested project', async () => {
    const { service, db } = fixture([]);
    await service.deleteEmptyFailedBatch('editor', 'project', 'batch');
    expect(db.importBatch.deleteMany).toHaveBeenCalledWith({ where: { id: 'batch', projectId: 'project', status: 'FAILED', items: { none: {} } } });
    db.importBatch.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.deleteEmptyFailedBatch('editor', 'project', 'nonempty')).rejects.toMatchObject({ status: 409 });
  });
});
