export async function POST(request: Request) {
  const body = await request.text();
  if (body.length > 65536) return Response.json({ error: 'Payload too large' }, { status: 413 });
  try {
    const response = await fetch(`${process.env.API_URL || 'http://localhost:43181'}/v1/payments/payos/webhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body, cache: 'no-store' });
    return new Response(await response.text(), { status: response.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  } catch {
    return Response.json({ error: 'Payment service unavailable' }, { status: 502 });
  }
}
