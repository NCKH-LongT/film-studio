import type { NextRequest } from 'next/server';

export async function GET(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const allowed = path.length === 3 && path[0] === 'import-items' && path[2] === 'media'
    || path.length === 3 && path[0] === 'media' && ['generation', 'take', 'render'].includes(path[1] || '');
  const token = request.nextUrl.searchParams.get('token');
  if (!allowed || !token || token.length > 4000 || path.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) return new Response(null, { status: 404 });
  const base = process.env.API_URL || 'http://localhost:43181';
  const target = new URL(`/v1/external-plans/${path.map(encodeURIComponent).join('/')}?token=${encodeURIComponent(token)}`, base);
  try {
    const range = request.headers?.get('range');
    const upstream = await fetch(target, { headers: range ? { Range: range } : undefined, cache: 'no-store', signal: AbortSignal.timeout(120000) });
    const headers = new Headers({ 'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'private, no-store' });
    for (const name of ['content-range', 'content-length', 'accept-ranges']) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return new Response(null, { status: 502 });
  }
}
