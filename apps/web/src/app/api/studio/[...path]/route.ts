import { NextRequest, NextResponse } from 'next/server';
import { rejectCrossOriginMutation } from '../../request-origin';
async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const rejected = rejectCrossOriginMutation(req); if (rejected) return rejected;
  const { path } = await ctx.params;
  const target = `${process.env.API_URL || 'http://localhost:43181'}/v1/${path.map(encodeURIComponent).join('/')}${req.nextUrl.search}`;
  const headers = new Headers();
  const token = req.cookies.get('film_access')?.value;
  if (token) headers.set('authorization', `Bearer ${token}`);
  const contentType = req.headers.get('content-type'); if (contentType) headers.set('content-type', contentType);
  const range = req.headers.get('range'); if (range) headers.set('range', range);
  const body = ['GET','HEAD'].includes(req.method) ? undefined : await req.arrayBuffer();
  let upstream = await fetch(target, { method: req.method, headers, body, cache: 'no-store' });
  let newTokens: { accessToken: string; refreshToken: string } | null = null;
  if (upstream.status === 401 && req.cookies.get('film_refresh')) {
    const refresh = await fetch(`${process.env.API_URL || 'http://localhost:43181'}/v1/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: req.cookies.get('film_refresh')!.value }) });
    if (refresh.ok) {
      newTokens = await refresh.json(); headers.set('authorization', `Bearer ${newTokens!.accessToken}`);
      upstream = await fetch(target, { method: req.method, headers, body, cache: 'no-store' });
    }
  }
  const media = req.method === 'GET' && upstream.ok && path.at(-1) === 'media' && (path[0] === 'assets' || path[0] === 'imports');
  const responseHeaders: Record<string,string> = { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': media ? upstream.headers.get('cache-control') || 'private, no-store' : 'private, no-store' };
  for (const name of ['content-range', 'accept-ranges', 'content-length']) { const value = upstream.headers.get(name); if (value) responseHeaders[name] = value; }
  if (media) responseHeaders.vary = 'Cookie';
  const out = new NextResponse(upstream.body, { status: upstream.status, headers: responseHeaders });
  if (newTokens) {
    out.cookies.set('film_access', newTokens.accessToken, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 900, path: '/' });
    out.cookies.set('film_refresh', newTokens.refreshToken, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 30 * 86400, path: '/' });
  }
  return out;
}
export const GET = proxy; export const POST = proxy; export const PUT = proxy; export const PATCH = proxy; export const DELETE = proxy;
