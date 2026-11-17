import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../apps/web/src/app/media/external-plan/[...path]/route';

function request(path: string, token = 'signed-token') {
  return { nextUrl: new URL(`https://film.example/media/external-plan/${path}?token=${token}`) } as Parameters<typeof GET>[0];
}

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('signed external plan media proxy', () => {
  it('only forwards an allowed media path and the signed token', async () => {
    vi.stubEnv('API_URL', 'http://api:43181');
    const fetchMock = vi.fn().mockResolvedValue(new Response('png-bytes', { status: 200, headers: { 'content-type': 'image/png' } }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await GET(request('import-items/item_1/media'), { params: Promise.resolve({ path: ['import-items', 'item_1', 'media'] }) });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(fetchMock.mock.calls[0]![0].toString()).toBe('http://api:43181/v1/external-plans/import-items/item_1/media?token=signed-token');
  });

  it('rejects other API paths before fetching', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await GET(request('projects/secret/update'), { params: Promise.resolve({ path: ['projects', 'secret', 'update'] }) });
    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
