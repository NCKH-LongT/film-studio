import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudioService } from '../apps/api/src/studio.service';
import type { Db } from '../apps/api/src/db';
import type { FirebaseStorageService } from '../apps/api/src/firebase-storage.service';
import type { StorageQuotaService } from '../apps/api/src/storage-quota.service';
import type { NotificationService } from '../apps/api/src/notification.service';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
function service() {
  const db = { user: { findUnique: vi.fn() } };
  return { db, studio: new StudioService(db as unknown as Db, {} as FirebaseStorageService, {} as StorageQuotaService, {} as NotificationService) };
}

describe('Turnstile login', () => {
  it('requires a token when CAPTCHA is enabled', async () => {
    vi.stubEnv('CAPTCHA_ENABLED', 'true'); vi.stubEnv('TURNSTILE_SECRET_KEY', 'test-secret');
    const { db, studio } = service();
    await expect(studio.login('user@example.test', 'password')).rejects.toMatchObject({ status: 401 });
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });
  it('rejects a solved challenge from another hostname before looking up credentials', async () => {
    vi.stubEnv('CAPTCHA_ENABLED', 'true'); vi.stubEnv('TURNSTILE_SECRET_KEY', 'test-secret'); vi.stubEnv('FRONTEND_URL', 'https://ai-film.tiemnet.fun');
    const verify = vi.fn(async () => ({ json: async () => ({ success: true, hostname: 'unrelated.example' }) }));
    vi.stubGlobal('fetch', verify);
    const { db, studio } = service();
    await expect(studio.login('user@example.test', 'password', 'test-token')).rejects.toMatchObject({ status: 401 });
    expect(verify).toHaveBeenCalledWith('https://challenges.cloudflare.com/turnstile/v0/siteverify', expect.objectContaining({ method: 'POST' }));
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });
});
