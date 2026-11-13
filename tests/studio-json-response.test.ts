import { describe, expect, it } from 'vitest';
import { readStudioJson } from '../apps/web/src/lib/studio-json-response';

describe('Studio JSON responses', () => {
  it('treats a successful empty production map as absent', async () => {
    const response = new Response('', { status: 200 });
    await expect(readStudioJson(response, true)).resolves.toBeNull();
  });

  it('reads a production map when it exists', async () => {
    const map = { episodes: [] };
    await expect(readStudioJson(new Response(JSON.stringify(map), { status: 200 }), true)).resolves.toEqual(map);
  });

  it('reports an empty required prompt response without a JSON syntax error', async () => {
    await expect(readStudioJson(new Response('', { status: 200 }))).rejects.toThrow('Máy chủ trả về phản hồi rỗng');
  });

  it('preserves API error messages', async () => {
    await expect(readStudioJson(new Response(JSON.stringify({ message: 'Không có quyền truy cập' }), { status: 403 }), true)).rejects.toThrow('Không có quyền truy cập');
  });
});
