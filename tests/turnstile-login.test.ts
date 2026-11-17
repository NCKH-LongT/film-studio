import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudioService } from '../apps/api/src/studio.service';
import { OAuthGateway } from '../apps/mcp-server/src/oauth';
import type { Db } from '../apps/api/src/db';
import type { FirebaseStorageService } from '../apps/api/src/firebase-storage.service';
import type { StorageQuotaService } from '../apps/api/src/storage-quota.service';
import type { NotificationService } from '../apps/api/src/notification.service';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
function service() {
  const db = { user: { findUnique: vi.fn() }, refreshToken: { findUnique: vi.fn(), updateMany: vi.fn(), create: vi.fn() } };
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
  it('shows the OAuth challenge before either approval button', () => {
    vi.stubEnv('CAPTCHA_ENABLED', 'true'); vi.stubEnv('TURNSTILE_SITE_KEY', 'test-site-key');
    const gateway = Object.assign(Object.create(OAuthGateway.prototype), { origin: 'https://ai-film.tiemnet.fun' }) as OAuthGateway;
    const page = (gateway as unknown as { loginPage: (ticket: string, client: string, error: string, session: boolean) => string }).loginPage('ticket', 'Client', '', true);
    expect(page).toContain('data-sitekey="test-site-key" data-action="mcp_oauth"');
    expect(page.indexOf('data-action="mcp_oauth"')).toBeLessThan(page.indexOf('value="approve-session"'));
    expect(page.indexOf('data-action="mcp_oauth"')).toBeLessThan(page.indexOf('value="approve"'));
  });
  it('requires a fresh OAuth CAPTCHA before rotating a web session', async () => {
    vi.stubEnv('CAPTCHA_ENABLED', 'true'); vi.stubEnv('TURNSTILE_SECRET_KEY', 'test-secret'); vi.stubEnv('FRONTEND_URL', 'https://ai-film.tiemnet.fun');
    const { db, studio } = service();
    await expect(studio.authorizeMcp('refresh-token')).rejects.toMatchObject({ status: 401 });
    expect(db.refreshToken.findUnique).not.toHaveBeenCalled();
    const verify = vi.fn(async () => ({ json: async () => ({ success: true, hostname: 'ai-film.tiemnet.fun', action: 'other_action' }) }));
    vi.stubGlobal('fetch', verify);
    await expect(studio.authorizeMcp('refresh-token', 'test-token')).rejects.toMatchObject({ status: 401 });
    expect(db.refreshToken.findUnique).not.toHaveBeenCalled();
    verify.mockImplementationOnce(async () => ({ json: async () => ({ success: true, hostname: 'ai-film.tiemnet.fun', action: 'mcp_oauth' }) }));
    db.refreshToken.findUnique.mockResolvedValueOnce(null);
    await expect(studio.authorizeMcp('refresh-token', 'test-token')).rejects.toMatchObject({ status: 401 });
    expect(db.refreshToken.findUnique).toHaveBeenCalledOnce();
    expect(db.refreshToken.updateMany).not.toHaveBeenCalled();
    vi.stubEnv('JWT_SECRET', 'test-secret-that-is-long-enough-for-jwt');
    verify.mockImplementationOnce(async () => ({ json: async () => ({ success: true, hostname: 'ai-film.tiemnet.fun', action: 'mcp_oauth' }) }));
    db.refreshToken.findUnique.mockResolvedValueOnce({ id: 'stored-token', userId: 'user-id', user: { email: 'user@example.test' }, revokedAt: null, expiresAt: new Date(Date.now() + 60000) });
    db.refreshToken.updateMany.mockResolvedValueOnce({ count: 1 });
    const pair = await studio.authorizeMcp('refresh-token', 'fresh-token');
    expect(pair.web.refreshToken).not.toBe(pair.mcp.refreshToken);
    expect(db.refreshToken.updateMany).toHaveBeenCalledOnce();
    expect(db.refreshToken.create).toHaveBeenCalledTimes(2);
  });
});
