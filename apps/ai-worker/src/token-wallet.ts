import { PrismaClient } from '@prisma/client';

export async function reserveImageTokens(db: PrismaClient, userId: string | null, jobId: string) {
  if (!userId) return;
  await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${jobId + ':tokens'}))`;
    const job = await tx.generationJob.findUniqueOrThrow({ where: { id: jobId }, select: { billedTokens: true } });
    if (job.billedTokens) return;
    const pricing = await tx.tokenPricing.findUnique({ where: { id: 'default' } });
    const tokens = pricing?.seedreamPerImage || 0;
    await tx.generationJob.update({ where: { id: jobId }, data: { meteredTokens: tokens } });
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true } });
    if (user.role === 'ADMIN') return;
    if (!tokens) return;
    const previous = await tx.tokenLedger.count({ where: { reference: { startsWith: `job:${jobId}:spend:` } } });
    const attempt = previous + 1;
    const claimed = await tx.tokenWallet.updateMany({ where: { userId, balance: { gte: BigInt(tokens) } }, data: { balance: { decrement: tokens }, spent: { increment: tokens } } });
    if (!claimed.count) throw new Error(`Không đủ token. Cần ${tokens} token cho mỗi ảnh Seedream.`);
    await tx.tokenLedger.create({ data: { userId, reference: `job:${jobId}:spend:${attempt}`, kind: 'SPEND', delta: -BigInt(tokens), note: `Ảnh Seedream ${jobId}` } });
    await tx.generationJob.update({ where: { id: jobId }, data: { billedTokens: tokens } });
  });
}

export async function refundImageTokens(db: PrismaClient, userId: string | null, jobId: string) {
  if (!userId) return;
  await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${jobId + ':tokens'}))`;
    const job = await tx.generationJob.findUnique({ where: { id: jobId }, select: { billedTokens: true } });
    if (!job) return;
    if (!job.billedTokens) { await tx.generationJob.update({ where: { id: jobId }, data: { meteredTokens: 0 } }); return; }
    const spends = await tx.tokenLedger.findMany({ where: { userId, reference: { startsWith: `job:${jobId}:spend` } }, orderBy: { createdAt: 'desc' } });
    let spend: typeof spends[number] | undefined;
    for (const candidate of spends) {
      if (candidate.reference !== `job:${jobId}:spend` && !/^job:.+:spend:\d+$/.test(candidate.reference)) continue;
      if (!await tx.tokenLedger.findUnique({ where: { reference: candidate.reference.replace(':spend', ':refund') } })) { spend = candidate; break; }
    }
    if (!spend) return;
    const reference = spend.reference.replace(':spend', ':refund');
    await tx.tokenWallet.update({ where: { userId }, data: { balance: { increment: job.billedTokens }, spent: { decrement: job.billedTokens } } });
    await tx.tokenLedger.create({ data: { userId, reference, kind: 'REFUND', delta: BigInt(job.billedTokens), note: `Hoàn token ảnh ${jobId}` } });
    await tx.generationJob.update({ where: { id: jobId }, data: { billedTokens: 0, meteredTokens: 0 } });
  });
}
