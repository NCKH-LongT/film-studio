import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { config, proxy } from '../apps/web/src/proxy';

const requireWeb = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { NextRequest } = requireWeb('next/server');
const { unstable_doesMiddlewareMatch } = requireWeb('next/experimental/testing/server');
const matches = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });

describe('Film Studio display pages do not accept Server Action POSTs', () => {
  it.each(['/', '/projects/test-project/timeline'])('rejects malformed actions on %s before rendering', async path => {
    expect(matches(path)).toBe(true);
    const request = new NextRequest(`https://film.example${path}`, {
      method: 'POST', headers: { 'Next-Action': 'y', 'Content-Type': 'text/plain' }, body: '[]',
    });
    const response = proxy(request);
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('Method Not Allowed');
    expect(request.bodyUsed).toBe(false);
  });

  it('also rejects multipart page POSTs without a Next-Action header', () => {
    const form = new FormData();
    form.set('$ACTION_ID_y', '');
    expect(proxy(new NextRequest('https://film.example/', { method: 'POST', body: form })).status).toBe(405);
  });

  it.each(['GET', 'HEAD'])('preserves %s page requests, including RSC navigation', method => {
    const path = '/projects/test-project/timeline?_rsc=navigation';
    expect(matches(path)).toBe(true);
    const response = proxy(new NextRequest(`https://film.example${path}`, { method, headers: { RSC: '1' } }));
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it.each([
    '/api/auth/login', '/api/studio/projects/p/imports', '/api/payments/payos/webhook',
    '/api/public-config', '/oauth/token', '/oauth/authorize', '/mcp',
    '/.well-known/oauth-authorization-server', '/_next/static/chunks/app.js',
    '/templates/production-script-sample.txt',
  ])('leaves the existing route handler for %s untouched', path => {
    expect(matches(path)).toBe(false);
  });
});
