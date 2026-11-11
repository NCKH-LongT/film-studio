import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';

const api = process.env.API_URL || 'http://127.0.0.1:43181';
const port = 43185;
const gatewayUrl = process.env.MCP_TEST_BASE_URL || `http://127.0.0.1:${port}`;
const origin = process.env.MCP_TEST_ORIGIN || 'https://ai-film.tiemnet.fun';
const redirect = 'https://chatgpt.com/connector/oauth/test';
const password = 'mcp-oauth-test-password';
const email = `mcp-oauth-${Date.now()}@example.test`;
const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const server = process.env.MCP_TEST_BASE_URL ? null : spawn('node', ['dist/main.js'], { cwd: 'apps/mcp-server', env: { ...process.env, API_URL: api, REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:43183', MCP_PORT: String(port), MCP_PUBLIC_ORIGIN: origin, MCP_LOCAL_DEV: 'false' }, stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
server?.stderr.on('data', chunk => { stderr += chunk; });
const json = async (path, body) => {
  const response = await fetch(gatewayUrl + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'manual' });
  return { response, data: await response.json() };
};
try {
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try { ready = (await fetch(gatewayUrl + (process.env.MCP_TEST_BASE_URL ? '/.well-known/oauth-protected-resource' : '/health'))).ok; if (ready) break; } catch { /* wait */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, stderr);
  const metadata = await (await fetch(gatewayUrl + '/.well-known/oauth-protected-resource')).json();
  assert.equal(metadata.resource, `${origin}/mcp`);
  const authorizationServer = await (await fetch(gatewayUrl + '/.well-known/oauth-authorization-server')).json();
  assert.equal(authorizationServer.token_endpoint, `${origin}/oauth/token`);
  assert.deepEqual(authorizationServer.code_challenge_methods_supported, ['S256']);
  const unauthenticated = await fetch(gatewayUrl + '/mcp');
  assert.equal(unauthenticated.status, 401);
  assert.match(unauthenticated.headers.get('www-authenticate') || '', /oauth-protected-resource/);
  const registered = await json('/oauth/register', { client_name: 'Film Studio test', redirect_uris: [redirect], token_endpoint_auth_method: 'none' });
  assert.equal(registered.response.status, 201, JSON.stringify(registered.data));
  const badRedirect = await json('/oauth/register', { redirect_uris: ['https://attacker.example/callback'] });
  assert.equal(badRedirect.response.status, 400);
  const registration = await fetch(`${api}/v1/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, workspaceName: 'OAuth Test' }) });
  assert.equal(registration.status, 201, await registration.text());
  const authorize = new URL(gatewayUrl + '/oauth/authorize');
  for (const [name, value] of Object.entries({ client_id: registered.data.client_id, redirect_uri: redirect, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'test-state', resource: `${origin}/mcp`, scope: 'film:read film:draft' })) authorize.searchParams.set(name, value);
  const page = await fetch(authorize);
  assert.equal(page.status, 200);
  assert.ok((page.headers.get('content-security-policy') || '').includes(`form-action ${origin}`));
  const pageHtml = await page.text();
  assert.ok(pageHtml.includes(`action="${origin}/oauth/authorize"`));
  const ticket = pageHtml.match(/name="ticket" value="([^"]+)"/)?.[1];
  assert.ok(ticket);
  const invalidTicket = await fetch(gatewayUrl + '/oauth/authorize', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ticket: 'expired-ticket', email, password, decision: 'approve' }), redirect: 'manual' });
  assert.equal(invalidTicket.status, 410);
  assert.match(await invalidTicket.text(), /Phiên kết nối đã hết hạn/);
  const badPassword = await fetch(gatewayUrl + '/oauth/authorize', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ticket, email, password: 'incorrect-password', decision: 'approve' }), redirect: 'manual' });
  assert.equal(badPassword.status, 401);
  assert.match(badPassword.headers.get('content-security-policy') || '', /form-action https:\/\//);
  assert.match(await badPassword.text(), /Thông tin đăng nhập không đúng/);
  const approved = await fetch(gatewayUrl + '/oauth/authorize', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ticket, email, password, decision: 'approve' }), redirect: 'manual' });
  assert.equal(approved.status, 303);
  const callback = new URL(approved.headers.get('location'));
  assert.equal(callback.origin + callback.pathname, redirect);
  assert.equal(callback.searchParams.get('state'), 'test-state');
  const code = callback.searchParams.get('code');
  assert.ok(code);
  const repeatedApproval = await fetch(gatewayUrl + '/oauth/authorize', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ticket, email, password, decision: 'approve' }), redirect: 'manual' });
  assert.equal(repeatedApproval.status, 303);
  assert.equal(repeatedApproval.headers.get('location'), callback.toString());
  const tokenRequest = { client_id: registered.data.client_id, grant_type: 'authorization_code', redirect_uri: redirect, code, code_verifier: verifier, resource: `${origin}/mcp` };
  const token = await fetch(gatewayUrl + '/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(tokenRequest) });
  assert.equal(token.status, 200, await token.clone().text());
  const credentials = await token.json();
  assert.equal(credentials.token_type, 'Bearer');
  const afterExchange = await fetch(gatewayUrl + '/oauth/authorize', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ticket, email, password, decision: 'approve' }), redirect: 'manual' });
  assert.equal(afterExchange.status, 200);
  assert.match(await afterExchange.text(), /Đã gửi yêu cầu kết nối/);
  const replay = await fetch(gatewayUrl + '/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(tokenRequest) });
  assert.equal(replay.status, 400);
  const rpc = async (accessToken, method, params = {}) => {
    const response = await fetch(gatewayUrl + '/mcp', { method: 'POST', headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const text = await response.text();
    assert.equal(response.status, 200, text);
    const payload = response.headers.get('content-type')?.includes('text/event-stream') ? text.split('\n').filter(line => line.startsWith('data: ')).at(-1)?.slice(6) : text;
    return JSON.parse(payload).result;
  };
  const initialized = await rpc(credentials.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'oauth-test', version: '1' } });
  assert.equal(initialized.serverInfo.name, 'film-studio');
  const tools = (await rpc(credentials.access_token, 'tools/list')).tools;
  assert.ok(tools.every(tool => tool._meta?.securitySchemes?.[0]?.type === 'oauth2'));
  const refreshed = await fetch(gatewayUrl + '/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: registered.data.client_id, grant_type: 'refresh_token', refresh_token: credentials.refresh_token, resource: `${origin}/mcp` }) });
  assert.equal(refreshed.status, 200, await refreshed.clone().text());
  const next = await refreshed.json();
  assert.ok(next.access_token !== credentials.access_token);
  console.log(JSON.stringify({ ok: true, checks: ['OAuth discovery', 'DCR redirect restriction', 'expired session message', 'login retry', 'authorization with Film Studio login', 'repeated approval redirects to same callback', 'PKCE token exchange', 'completed approval status', 'single-use code', 'MCP tool authentication', 'refresh token rotation'] }));
} finally {
  server?.kill('SIGTERM');
}
