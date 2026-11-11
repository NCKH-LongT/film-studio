import { afterEach, describe, expect, it, vi } from 'vitest';
import { rejectCrossOriginMutation } from '../apps/web/src/app/api/request-origin';

function proxiedRequest(origin: string, site = 'same-origin') {
  return {
    method: 'POST',
    headers: new Headers({ origin, 'sec-fetch-site': site }),
    nextUrl: new URL('http://web:43180/api/auth/register'),
  } as Parameters<typeof rejectCrossOriginMutation>[0];
}

afterEach(() => vi.unstubAllEnvs());

describe('web mutation origin behind a reverse proxy', () => {
  it('accepts the configured public HTTPS origin despite an internal HTTP URL', () => {
    vi.stubEnv('FRONTEND_URL', 'https://ai-film.tiemnet.fun');
    expect(rejectCrossOriginMutation(proxiedRequest('https://ai-film.tiemnet.fun'))).toBeNull();
  });

  it('still rejects another origin and cross-site browser requests', () => {
    vi.stubEnv('FRONTEND_URL', 'https://ai-film.tiemnet.fun');
    expect(rejectCrossOriginMutation(proxiedRequest('https://other.example'))?.status).toBe(403);
    expect(rejectCrossOriginMutation(proxiedRequest('https://ai-film.tiemnet.fun', 'cross-site'))?.status).toBe(403);
  });

  it('uses the request URL for local operation without a configured frontend', () => {
    vi.stubEnv('FRONTEND_URL', '');
    expect(rejectCrossOriginMutation(proxiedRequest('http://web:43180'))).toBeNull();
  });
});
