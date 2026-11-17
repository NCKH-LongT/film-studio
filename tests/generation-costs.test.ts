import { describe, expect, it, vi } from 'vitest';
import { TokenBillingService } from '../apps/api/src/token-billing.service';
import { TokenBillingController } from '../apps/api/src/token-billing.controller';

describe('generation cost reporting', () => {
  it('reads pricing without creating a configuration row', async () => {
    const findUnique = vi.fn().mockResolvedValue(null);
    const billing = new TokenBillingService({ tokenPricing: { findUnique } } as any, {} as any);
    expect(await billing.pricing()).toMatchObject({ seedreamPerImage: 0, seedancePerSecond: 0, updatedAt: null });
    expect(findUnique).toHaveBeenCalledOnce();
  });

  it('keeps unavailable provider cost distinct from zero and scopes account jobs', async () => {
    const groupBy = vi.fn().mockResolvedValue([{ provider: 'byteplus', model: 'dola-seedream-5-0-flash-260915', status: 'READY', _count: { id: 2, actualCost: 0 }, _sum: { billedTokens: 20, meteredTokens: 20, estimatedCost: { toString: () => '0.036' }, actualCost: null } }]);
    const billing = new TokenBillingService({ generationJob: { groupBy } } as any, {} as any);
    const account = await billing.generationCosts('user-1');
    expect(groupBy.mock.calls[0]![0].where).toMatchObject({ actorUserId: 'user-1' });
    expect(account.rows[0]).toMatchObject({ jobs: 2, billedTokens: 20, actualCostReportedJobs: 0, actualCostUsdReported: null });
    await billing.generationCosts('user-1', 'project-1');
    expect(groupBy.mock.calls[1]![0].where).toMatchObject({ projectId: 'project-1' });
  });

  it('checks project access before exposing project-wide costs', async () => {
    const generationCosts = vi.fn();
    const studio = { actor: () => ({ sub: 'user-1' }), project: vi.fn().mockRejectedValue(new Error('access denied')) };
    const controller = new TokenBillingController(studio as any, { generationCosts } as any, {} as any);
    await expect(controller.generationCosts('Bearer token', 'private-project')).rejects.toThrow('access denied');
    expect(generationCosts).not.toHaveBeenCalled();
  });
});
