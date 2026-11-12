import { PrismaClient } from '@prisma/client';
import { hash } from 'bcryptjs';

const email = 'truonglongkt2021@gmail.com';
const db = new PrismaClient();

async function main() {
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    await db.user.update({ where: { id: existing.id }, data: { role: 'ADMIN' } });
    console.log(`Admin role verified: ${email}`);
    return;
  }
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || '';
  if (password.length < 10) throw new Error('BOOTSTRAP_ADMIN_PASSWORD must have at least 10 characters when the account does not exist');
  await db.user.create({ data: { email, role: 'ADMIN', passwordHash: await hash(password, 12), memberships: { create: { role: 'OWNER', workspace: { create: { name: 'Admin Studio' } } } } } });
  console.log(`Admin account created: ${email}`);
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }).finally(() => db.$disconnect());
