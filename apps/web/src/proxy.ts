import { NextRequest, NextResponse } from 'next/server';

// Film Studio submits changes through Route Handlers, not page Server Actions.
// Reject page POSTs before Next decodes arbitrary Server Action IDs/payloads.
export function proxy(request: NextRequest) {
  if (request.method === 'POST') {
    return new NextResponse('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' },
    });
  }
  return NextResponse.next();
}

// Only display pages: API uploads, auth, payment webhooks, OAuth and MCP must
// retain POST support. Revisit this policy before adding page Server Actions.
export const config = { matcher: ['/', '/projects/:id/timeline'] };
