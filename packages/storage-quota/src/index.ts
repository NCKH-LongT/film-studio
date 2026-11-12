import type { PrismaClient } from '@prisma/client';

export class ProjectStorageLimitError extends Error {
  constructor() { super('Đã đạt giới hạn dung lượng dự án'); }
}

export async function reserveProjectBytes(db: PrismaClient, projectId: string, bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('Kích thước tệp không hợp lệ');
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':storage'}))`;
    const project = await tx.project.findUnique({ where: { id: projectId }, select: { createdByUserId: true } });
    if (!project?.createdByUserId) return false;
    const quota = await tx.userQuota.findUnique({ where: { userId: project.createdByUserId } });
    if (quota?.maxProjectBytes === null || quota?.maxProjectBytes === undefined) return false;
    const snapshot = await tx.projectStatsSnapshot.findUnique({ where: { projectId } });
    if ((snapshot?.storageBytes || 0n) + BigInt(bytes) > quota.maxProjectBytes) throw new ProjectStorageLimitError();
    await tx.projectStatsSnapshot.upsert({ where: { projectId }, create: { projectId, data: {}, storageBytes: BigInt(bytes) }, update: { storageBytes: { increment: BigInt(bytes) } } });
    return true;
  });
}

export async function releaseProjectBytes(db: PrismaClient, projectId: string, bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes < 0) return;
  await db.projectStatsSnapshot.updateMany({ where: { projectId, storageBytes: { gte: BigInt(bytes) } }, data: { storageBytes: { decrement: BigInt(bytes) } } });
}
