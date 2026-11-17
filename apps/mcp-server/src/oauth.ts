import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { Redis } from 'ioredis';

type Client = { redirectUris: string[]; name: string };
type Authorization = { clientId: string; redirectUri: string; challenge: string; state: string; scope: string; issuedAt: number };
type Grant = Authorization & { filmAccess: string; filmRefresh: string };
type CompletedAuthorization = { code: string; redirect: string };
type Session = { filmAccess: string; filmRefresh: string; clientId: string; scope: string; resource: string };
const key = (kind: string, id: string) => `film:mcp:oauth:${kind}:${id}`;
const authorizationTtlSeconds = 30 * 60;
const authorizationMaxAgeMs = 60 * 60 * 1000;
const nonce = () => randomBytes(32).toString('base64url');
const safeEqual = (a: string, b: string) => {
  const left = Buffer.from(a); const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const cookie = (req: Request, name: string) => req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`))?.slice(name.length + 1) || '';

export class OAuthGateway {
  readonly resource: string;
  private readonly redis: Redis;
  constructor(readonly origin: string, private readonly apiUrl: string, redisUrl: string) {
    if (new URL(origin).origin !== origin || !origin.startsWith('https://')) throw new Error('MCP_PUBLIC_ORIGIN must be an HTTPS origin');
    if (process.env.CAPTCHA_ENABLED === 'true' && !process.env.TURNSTILE_SITE_KEY) throw new Error('TURNSTILE_SITE_KEY is required when CAPTCHA_ENABLED=true');
    this.resource = `${origin}/mcp`;
    this.redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
  }

  install(app: Express) {
    const metadata = (_req: Request, res: Response) => res.json({
      resource: this.resource,
      authorization_servers: [this.origin],
      scopes_supported: ['film:read', 'film:draft', 'film:review'],
      bearer_methods_supported: ['header']
    });
    app.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], metadata);
    app.get('/.well-known/oauth-authorization-server', (_req, res) => res.json({
      issuer: this.origin,
      authorization_endpoint: `${this.origin}/oauth/authorize`,
      token_endpoint: `${this.origin}/oauth/token`,
      registration_endpoint: `${this.origin}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['film:read', 'film:draft', 'film:review']
    }));
    app.post('/oauth/register', async (req, res) => {
      const uris = req.body?.redirect_uris;
      if (!Array.isArray(uris) || uris.length < 1 || uris.length > 5 || !uris.every(this.validRedirect)) return res.status(400).json({ error: 'invalid_redirect_uri' });
      if (req.body?.token_endpoint_auth_method && req.body.token_endpoint_auth_method !== 'none') return res.status(400).json({ error: 'invalid_client_metadata' });
      const id = nonce();
      const client: Client = { redirectUris: uris, name: String(req.body.client_name || 'ChatGPT Work').slice(0, 120) };
      await this.redis.set(key('client', id), JSON.stringify(client));
      return res.status(201).json({ client_id: id, client_name: client.name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
    });
    app.get('/oauth/authorize', async (req, res) => {
      const query = req.query;
      const clientId = String(query.client_id || '');
      const redirectUri = String(query.redirect_uri || '');
      const client = await this.client(clientId);
      if (!client || !client.redirectUris.includes(redirectUri)) return res.status(400).send('Invalid OAuth client or redirect URI');
      const challenge = String(query.code_challenge || '');
      const state = String(query.state || '');
      const scope = String(query.scope || 'film:read film:draft');
      if (query.response_type !== 'code' || query.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge) || !state || state.length > 1024 || (query.resource && query.resource !== this.resource) || !this.validScope(scope) || (scope.split(' ').includes('film:review') && !client.redirectUris.every(uri => new URL(uri).pathname === '/oauth/film/callback'))) return res.status(400).send('Invalid OAuth request');
      const ticket = nonce();
      await this.redis.set(key('request', ticket), JSON.stringify({ clientId, redirectUri, challenge, state, scope, issuedAt: Date.now() } satisfies Authorization), 'EX', authorizationTtlSeconds);
      res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': this.loginCsp(), 'X-Content-Type-Options': 'nosniff' });
      return res.type('html').send(this.loginPage(ticket, client.name, '', Boolean(cookie(req, 'film_refresh')), scope.includes('film:review')));
    });
    app.post('/oauth/authorize', async (req, res) => {
      const ticket = String(req.body?.ticket || '');
      const request = await this.redis.get(key('request', ticket));
      if (!request) {
        const completedJson = await this.redis.get(key('completed', ticket));
        if (completedJson) {
          const completed = JSON.parse(completedJson) as CompletedAuthorization;
          if (await this.redis.exists(key('code', completed.code))) return res.redirect(303, completed.redirect);
          return this.completedPage(res);
        }
        return this.expiredPage(res);
      }
      const auth = JSON.parse(request) as Authorization;
      if (!Number.isFinite(auth.issuedAt)) auth.issuedAt = Date.now();
      if (Date.now() - auth.issuedAt > authorizationMaxAgeMs) {
        await this.redis.del(key('request', ticket));
        return this.expiredPage(res);
      }
      if (req.body?.decision === 'deny') {
        await this.redis.del(key('request', ticket));
        return res.redirect(303, this.callback(auth, { error: 'access_denied', state: auth.state }));
      }
      if (!['approve', 'approve-session'].includes(req.body?.decision)) return res.status(400).send('Invalid authorization decision');
      const turnstileToken = typeof req.body?.['cf-turnstile-response'] === 'string' ? req.body['cf-turnstile-response'] : '';
      if (process.env.CAPTCHA_ENABLED === 'true' && !turnstileToken) {
        res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': this.loginCsp() });
        return res.status(400).type('html').send(this.loginPage(ticket, 'Film Studio', 'Vui lòng hoàn tất CAPTCHA trước khi tiếp tục.', Boolean(cookie(req, 'film_refresh')), auth.scope.includes('film:review')));
      }
      let tokens: { accessToken: string; refreshToken: string };
      if (req.body?.decision === 'approve-session') {
        const refreshToken = cookie(req, 'film_refresh');
        if (!refreshToken) {
          res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': this.loginCsp() });
          return res.status(401).type('html').send(this.loginPage(ticket, 'Film Studio', 'Không tìm thấy phiên web. Hãy đăng nhập bằng email và mật khẩu.', false, auth.scope.includes('film:review')));
        }
        const session = await fetch(`${this.apiUrl}/v1/auth/authorize-mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken, turnstileToken }), signal: AbortSignal.timeout(10000) });
        if (session.ok) {
          const pair = await session.json() as { web: { accessToken: string; refreshToken: string }; mcp: { accessToken: string; refreshToken: string } };
          if (!pair.web?.accessToken || !pair.web?.refreshToken || !pair.mcp?.accessToken || !pair.mcp?.refreshToken) return res.status(502).send('Film Studio session response invalid');
          res.cookie('film_access', pair.web.accessToken, { httpOnly: true, sameSite: 'lax', secure: true, maxAge: 900000, path: '/' });
          res.cookie('film_refresh', pair.web.refreshToken, { httpOnly: true, sameSite: 'lax', secure: true, maxAge: 30 * 86400000, path: '/' });
          tokens = pair.mcp;
        } else if (session.status === 401) {
          res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': this.loginCsp() });
          return res.status(401).type('html').send(this.loginPage(ticket, 'Film Studio', process.env.CAPTCHA_ENABLED === 'true' ? 'CAPTCHA không hợp lệ hoặc phiên web đã hết hạn. Hãy thử lại hoặc đăng nhập bằng email và mật khẩu.' : 'Phiên web đã hết hạn. Hãy đăng nhập bằng email và mật khẩu.', process.env.CAPTCHA_ENABLED === 'true' && Boolean(cookie(req, 'film_refresh')), auth.scope.includes('film:review')));
        } else return res.status(502).send('Film Studio session service unavailable');
      } else {
        const email = String(req.body?.email || '').slice(0, 320);
        const password = String(req.body?.password || '').slice(0, 1024);
        if (!email || !password) return res.status(400).send('Email and password are required');
        const login = await fetch(`${this.apiUrl}/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, turnstileToken }), signal: AbortSignal.timeout(10000) });
        if (!login.ok) {
          if (login.status !== 401) return res.status(502).send('Film Studio login service unavailable');
        const remaining = Math.ceil((auth.issuedAt + authorizationMaxAgeMs - Date.now()) / 1000);
        if (remaining <= 0) return this.expiredPage(res);
        if (!await this.redis.expire(key('request', ticket), Math.min(authorizationTtlSeconds, remaining))) return this.expiredPage(res);
        res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': this.loginCsp() });
        return res.status(401).type('html').send(this.loginPage(ticket, 'Film Studio', process.env.CAPTCHA_ENABLED === 'true' ? 'Thông tin đăng nhập không đúng hoặc CAPTCHA đã hết hạn. Hãy thử lại.' : 'Thông tin đăng nhập không đúng.', false, auth.scope.includes('film:review')));
        }
        tokens = await login.json() as { accessToken: string; refreshToken: string };
      }
      if (!tokens.accessToken || !tokens.refreshToken) return res.status(502).send('Film Studio login response invalid');
      const code = nonce();
      const redirect = this.callback(auth, { code, state: auth.state });
      await this.redis.multi()
        .set(key('code', code), JSON.stringify({ ...auth, filmAccess: tokens.accessToken, filmRefresh: tokens.refreshToken } satisfies Grant), 'EX', 300)
        .set(key('completed', ticket), JSON.stringify({ code, redirect } satisfies CompletedAuthorization), 'EX', 300)
        .del(key('request', ticket))
        .exec();
      return res.redirect(303, redirect);
    });
    app.post('/oauth/token', async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const clientId = String(req.body?.client_id || '');
      if (!await this.client(clientId)) return res.status(401).json({ error: 'invalid_client' });
      if (req.body?.grant_type === 'authorization_code') {
        const code = String(req.body?.code || '');
        const grantJson = await this.redis.call('GETDEL', key('code', code)) as string | null;
        if (!grantJson) return res.status(400).json({ error: 'invalid_grant' });
        const grant = JSON.parse(grantJson) as Grant;
        const verifier = String(req.body?.code_verifier || '');
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (grant.clientId !== clientId || grant.redirectUri !== req.body?.redirect_uri || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !safeEqual(grant.challenge, challenge) || (req.body?.resource && req.body.resource !== this.resource)) return res.status(400).json({ error: 'invalid_grant' });
        return res.json(await this.issue({ filmAccess: grant.filmAccess, filmRefresh: grant.filmRefresh, clientId, scope: grant.scope, resource: this.resource }));
      }
      if (req.body?.grant_type === 'refresh_token') {
        const old = String(req.body?.refresh_token || '');
        const sessionJson = await this.redis.call('GETDEL', key('refresh', old)) as string | null;
        if (!sessionJson) return res.status(400).json({ error: 'invalid_grant' });
        const session = JSON.parse(sessionJson) as Session;
        if (session.clientId !== clientId || session.resource !== this.resource || (req.body?.resource && req.body.resource !== this.resource)) return res.status(400).json({ error: 'invalid_grant' });
        const refreshed = await fetch(`${this.apiUrl}/v1/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: session.filmRefresh }), signal: AbortSignal.timeout(10000) });
        if (!refreshed.ok) return res.status(400).json({ error: 'invalid_grant' });
        const tokens = await refreshed.json() as { accessToken: string; refreshToken: string };
        if (!tokens.accessToken || !tokens.refreshToken) return res.status(502).json({ error: 'server_error' });
        return res.json(await this.issue({ ...session, filmAccess: tokens.accessToken, filmRefresh: tokens.refreshToken }));
      }
      return res.status(400).json({ error: 'unsupported_grant_type' });
    });
  }

  async bearer(header: string | undefined): Promise<{ token: string; scope: string } | null> {
    if (!header?.startsWith('Bearer ')) return null;
    const json = await this.redis.get(key('access', header.slice(7)));
    if (!json) return null;
    const session = JSON.parse(json) as Session;
    return session.resource === this.resource && this.validScope(session.scope) ? { token: `Bearer ${session.filmAccess}`, scope: session.scope } : null;
  }
  async healthy() { return await this.redis.ping() === 'PONG'; }

  private validRedirect(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > 2048) return false;
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && url.hostname === 'chatgpt.com') {
        return /^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(url.pathname) || url.pathname === '/connector_platform_oauth_redirect';
      }
      if (url.username || url.password || url.search || url.hash) return false;
      if (url.pathname !== '/oauth/film/callback') return false;
      if (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)) {
        const port = Number(url.port);
        return Number.isInteger(port) && port >= 1024 && port <= 65535;
      }
      const origins = (process.env.MCP_OAUTH_ALLOWED_REDIRECT_ORIGINS || '').split(',').map(origin => origin.trim());
      return url.protocol === 'https:' && origins.includes(url.origin);
    }
    catch { return false; }
  }
  private validScope(value: string) { const scopes = value.split(' '); return scopes.length === new Set(scopes).size && scopes.length >= 2 && scopes.length <= 3 && scopes.includes('film:read') && scopes.includes('film:draft') && scopes.every(scope => ['film:read', 'film:draft', 'film:review'].includes(scope)); }
  private async client(id: string): Promise<Client | null> { const json = await this.redis.get(key('client', id)); return json ? JSON.parse(json) as Client : null; }
  private callback(auth: Authorization, params: Record<string, string>) { const url = new URL(auth.redirectUri); for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value); return url.toString(); }
  private async issue(session: Session) {
    const access = nonce(); const refresh = nonce();
    await this.redis.multi().set(key('access', access), JSON.stringify(session), 'EX', 840).set(key('refresh', refresh), JSON.stringify(session), 'EX', 30 * 86400).exec();
    return { access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: 840, scope: session.scope };
  }
  private loginPage(ticket: string, client: string, error = '', webSessionAvailable = false, review = false) {
    const sessionAction = webSessionAvailable ? `<p>Đã tìm thấy phiên Film Studio trên trình duyệt này.${process.env.CAPTCHA_ENABLED === 'true' ? ' Hoàn tất CAPTCHA rồi chọn cách tiếp tục.' : ''}</p>` : '';
    const sessionButton = webSessionAvailable ? '<button name="decision" value="approve-session" formnovalidate>Tiếp tục bằng phiên web</button>' : '';
    const captcha = process.env.CAPTCHA_ENABLED === 'true' ? `<div class="cf-turnstile" data-sitekey="${escapeHtml(process.env.TURNSTILE_SITE_KEY || '')}" data-action="mcp_oauth"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>` : '';
    return `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kết nối Film Studio</title><style>body{font:16px system-ui;background:#f7f7f7;color:#222;max-width:430px;margin:8vh auto;padding:24px}form{background:white;padding:28px;border-radius:14px;box-shadow:0 4px 28px #0001}label{display:block;margin:18px 0 6px}input,button{box-sizing:border-box;width:100%;padding:12px;font:inherit}button{margin-top:20px;background:#222;color:white;border:0;border-radius:6px;cursor:pointer}.error{color:#b00}</style><form method="post" action="${escapeHtml(this.origin)}/oauth/authorize"><h1>Kết nối Film Studio</h1><p>Cho phép ${escapeHtml(client)} đọc dự án, tạo nội dung${review ? ', duyệt hoặc từ chối ảnh, kịch bản và take theo quyền tài khoản Film Studio của bạn' : ' và gửi bản nháp để bạn duyệt trong Film Studio'}.</p>${error ? `<p class="error">${escapeHtml(error)}</p>` : ''}<input type="hidden" name="ticket" value="${escapeHtml(ticket)}">${sessionAction}<label>Email</label><input name="email" type="email" required autocomplete="username"><label>Mật khẩu</label><input name="password" type="password" required autocomplete="current-password">${captcha}${sessionButton}<button name="decision" value="approve">Đăng nhập và cho phép</button><button name="decision" value="deny" formnovalidate style="background:#ddd;color:#222">Hủy</button></form></html>`;
  }
  // Chrome applies form-action to the 303 redirect as well as the form POST.
  // The OAuth callback is a registered ChatGPT URL, so restricting form-action
  // to this origin blocks an otherwise valid authorization response.
  private loginCsp() { return "default-src 'none'; style-src 'unsafe-inline'; script-src https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src https://challenges.cloudflare.com; img-src https://challenges.cloudflare.com data:; frame-ancestors 'none'"; }
  private expiredPage(res: Response) {
    res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff' });
    return res.status(410).type('html').send('<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Phiên kết nối đã hết hạn</title><body style="font:16px system-ui;max-width:430px;margin:10vh auto;padding:24px"><h1>Phiên kết nối đã hết hạn</h1><p>Quay lại cuộc trò chuyện ChatGPT Work và bắt đầu kết nối Film Studio lần nữa. Hãy dùng trang đăng nhập mới vừa mở.</p></body></html>');
  }
  private completedPage(res: Response) {
    res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff' });
    return res.status(200).type('html').send('<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Đã gửi yêu cầu kết nối</title><body style="font:16px system-ui;max-width:430px;margin:10vh auto;padding:24px"><h1>Đã gửi yêu cầu kết nối</h1><p>Film Studio đã gửi mã cấp quyền cho ChatGPT Work. Hãy quay lại ChatGPT để kiểm tra kết nối. Nếu chưa kết nối, hãy bắt đầu một lần kết nối mới trong ChatGPT.</p></body></html>');
  }
}
