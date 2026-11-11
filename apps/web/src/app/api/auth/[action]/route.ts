import { NextRequest, NextResponse } from 'next/server';
import { rejectCrossOriginMutation } from '../../request-origin';
export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const rejected = rejectCrossOriginMutation(req); if (rejected) return rejected;
  const { action } = await ctx.params;
  if (!['login','register','logout'].includes(action)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (action === 'logout') { const out = NextResponse.json({ ok: true }); out.cookies.delete('film_access'); out.cookies.delete('film_refresh'); return out; }
  const upstream = await fetch(`${process.env.API_URL || 'http://localhost:43181'}/v1/auth/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: await req.text(), cache: 'no-store' });
  const data = await upstream.json();
  if (!upstream.ok) return NextResponse.json(data, { status: upstream.status });
  const out = NextResponse.json({ ok: true });
  out.cookies.set('film_access', data.accessToken, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 900, path: '/' });
  out.cookies.set('film_refresh', data.refreshToken, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 30 * 86400, path: '/' });
  return out;
}
