import { wanVideoCapabilities, wanVideoModels } from '@film/schemas';
import { Db } from './db';

export type WanRegion = 'intl' | 'china';
export type WanKeySource = 'personal' | 'system';
export const wanDefaultModel = wanVideoModels[0].id;
export const wanRegion = (value: string | undefined): WanRegion => value === 'china' ? 'china' : 'intl';

export async function resolveWanVideoSettings(db: Db, userId: string) {
  const [user, preference, personalKey] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { role: true } }),
    db.wanVideoPreference.findUnique({ where: { userId } }),
    db.userProviderKey.findUnique({ where: { userId_provider: { userId, provider: 'wan' } }, select: { updatedAt: true } }),
  ]);
  const canUseSystemKey = user?.role === 'ADMIN';
  const systemConfigured = !!process.env.WAN_API_KEY?.trim();
  const keySource: WanKeySource = canUseSystemKey && (preference?.keySource === 'system' || !preference && systemConfigured) ? 'system' : 'personal';
  const systemModel = wanVideoCapabilities(process.env.WAN_MODEL || '') ? process.env.WAN_MODEL! : wanDefaultModel;
  const personalModel = wanVideoCapabilities(preference?.model || '') ? preference!.model : wanDefaultModel;
  const model = keySource === 'system' ? systemModel : personalModel;
  const region = keySource === 'system' ? wanRegion(process.env.WAN_REGION) : wanRegion(preference?.region);
  return { provider: 'wan' as const, model, region, keySource, keyConfigured: keySource === 'system' ? systemConfigured : !!personalKey, personalKeyConfigured: !!personalKey, systemKeyConfigured: canUseSystemKey && systemConfigured, canUseSystemKey, updatedAt: preference?.updatedAt || null, keyUpdatedAt: personalKey?.updatedAt || null, models: wanVideoModels };
}
