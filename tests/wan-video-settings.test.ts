import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountSettingsService } from '../apps/api/src/account-settings.service';
import { resolveWanVideoSettings } from '../apps/api/src/wan-video-settings';

const original = { key: process.env.WAN_API_KEY, model: process.env.WAN_MODEL, region: process.env.WAN_REGION };
afterEach(() => {
  for (const [key, value] of Object.entries({ WAN_API_KEY: original.key, WAN_MODEL: original.model, WAN_REGION: original.region })) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

describe('Wan settings isolation', () => {
  it('keeps a regular account on its personal key even when a system key exists', async () => {
    process.env.WAN_API_KEY = 'server-secret'; process.env.WAN_MODEL = 'wan2.7-i2v'; process.env.WAN_REGION = 'china';
    const db = {
      user: { findUnique: vi.fn().mockResolvedValue({ role: 'USER' }) },
      wanVideoPreference: { findUnique: vi.fn().mockResolvedValue({ model: 'wan2.6-i2v', region: 'intl', keySource: 'system', updatedAt: new Date() }) },
      userProviderKey: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const settings = await resolveWanVideoSettings(db as never, 'regular-user');
    expect(settings).toMatchObject({ model: 'wan2.6-i2v', region: 'intl', keySource: 'personal', keyConfigured: false, canUseSystemKey: false, systemKeyConfigured: false });
    expect(JSON.stringify(settings)).not.toContain('server-secret');
    const service = new AccountSettingsService(db as never, {} as never);
    await expect(service.saveWanSettings('regular-user', { model: 'wan2.7-i2v', region: 'intl', keySource: 'system' })).rejects.toThrow('Chỉ admin');
  });

  it('lets an admin select the system model or a personal model', async () => {
    process.env.WAN_API_KEY = 'server-secret'; process.env.WAN_MODEL = 'wan2.7-i2v'; process.env.WAN_REGION = 'china';
    const db = {
      user: { findUnique: vi.fn().mockResolvedValue({ role: 'ADMIN' }) },
      wanVideoPreference: { findUnique: vi.fn().mockResolvedValue({ model: 'wan2.6-i2v-flash', region: 'intl', keySource: 'system', updatedAt: new Date() }) },
      userProviderKey: { findUnique: vi.fn().mockResolvedValue({ updatedAt: new Date() }) },
    };
    expect(await resolveWanVideoSettings(db as never, 'admin')).toMatchObject({ model: 'wan2.7-i2v', region: 'china', keySource: 'system', keyConfigured: true });
    db.wanVideoPreference.findUnique.mockResolvedValue({ model: 'wan2.6-i2v-flash', region: 'intl', keySource: 'personal', updatedAt: new Date() });
    expect(await resolveWanVideoSettings(db as never, 'admin')).toMatchObject({ model: 'wan2.6-i2v-flash', region: 'intl', keySource: 'personal', keyConfigured: true });
  });
});
