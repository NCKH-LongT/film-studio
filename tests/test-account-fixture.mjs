// Integration tests provision their own local users now that public registration is closed.
import { PrismaClient } from '@prisma/client';
import { hash } from '../apps/api/node_modules/bcryptjs/index.js';

if (!process.env.DATABASE_URL) process.loadEnvFile('.env');
const realFetch = globalThis.fetch;

globalThis.fetch = async function testFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  const method = (init.method || (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();
  if (method !== 'POST' || url.pathname !== '/v1/auth/register') return realFetch(input, init);
  if (!['localhost', '127.0.0.1', 'api'].includes(url.hostname)) throw new Error('Test account provisioning is restricted to a local API');
  const database = new URL(process.env.DATABASE_URL);
  if (!['localhost', '127.0.0.1', 'postgres'].includes(database.hostname)) throw new Error('Test account provisioning is restricted to a local database');
  const body = JSON.parse(init.body);
  const email = body.email.trim().toLowerCase();
  const db = new PrismaClient();
  try {
    await db.user.create({ data: { email, role: 'USER', passwordHash: await hash(body.password, 12), memberships: { create: { role: 'OWNER', workspace: { create: { name: body.workspaceName } } } } } });
  } finally { await db.$disconnect(); }
  const login = await realFetch(new URL('/v1/auth/login', url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: body.password }) });
  if (!login.ok) return login;
  return new Response(await login.text(), { status: 201, headers: { 'content-type': 'application/json' } });
};
