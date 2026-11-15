export async function GET() {
  return Response.json({ turnstileSiteKey: process.env.CAPTCHA_ENABLED === 'true' ? process.env.TURNSTILE_SITE_KEY || '' : '' }, { headers: { 'cache-control': 'no-store' } });
}
