import { NextRequest, NextResponse } from 'next/server';

export function rejectCrossOriginMutation(req: NextRequest): NextResponse | null {
  if (req.method === 'GET' || req.method === 'HEAD') return null;
  if (req.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ error: 'Cross-site request rejected' }, { status: 403 });
  }
  const origin = req.headers.get('origin');
  const expectedOrigin = process.env.FRONTEND_URL
    ? new URL(process.env.FRONTEND_URL).origin
    : req.nextUrl.origin;
  if (origin && origin !== expectedOrigin) {
    return NextResponse.json({ error: 'Origin mismatch' }, { status: 403 });
  }
  return null;
}
