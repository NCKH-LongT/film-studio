import { NextRequest } from 'next/server';

export async function proxyMcp(req: NextRequest) {
  const upstream = process.env.MCP_UPSTREAM_URL || 'http://127.0.0.1:43184';
  const target = new URL(req.nextUrl.pathname + req.nextUrl.search, upstream);
  const headers = new Headers(req.headers);
  for (const name of ['host', 'content-length', 'connection', 'x-forwarded-host', 'x-forwarded-proto']) headers.delete(name);
  try {
    const response = await fetch(target, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer(), redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(120000) });
    const outHeaders = new Headers(response.headers);
    outHeaders.delete('content-length'); outHeaders.delete('content-encoding');
    outHeaders.set('Cache-Control', 'no-store');
    return new Response(response.body, { status: response.status, headers: outHeaders });
  } catch {
    return Response.json({ error: 'MCP gateway unavailable' }, { status: 502 });
  }
}
