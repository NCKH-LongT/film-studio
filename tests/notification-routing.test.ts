import { describe, expect, it, vi } from 'vitest';
import { NotificationService } from '../apps/api/src/notification.service';
import type { Db } from '../apps/api/src/db';

describe('Discord notification routing', () => {
  it('queues completed jobs for the owner only and limits admin messages to purchases', async () => {
    const oldUrl = process.env.DISCORD_ADMIN_WEBHOOK_URL;
    process.env.DISCORD_ADMIN_WEBHOOK_URL = 'https://discord.com/api/webhooks/123456/abcdefgh';
    try {
      const db = {
        user: { findUnique: vi.fn(async () => ({ discordWebhookEncrypted: 'configured' })) },
        systemResourceScan: {
          findUnique: vi.fn(async () => ({ data: { last: new Date(Date.now() - 60000).toISOString() } })),
          update: vi.fn(async () => undefined),
        },
        generationJob: { findMany: vi.fn(async () => [{ id: 'job-1', actorUserId: 'student-1', status: 'READY', workflow: 'asset_image', provider: 'byteplus', project: { name: 'Film 1' }, input: null }]) },
        renderJob: { findMany: vi.fn(async () => []) },
        notificationDelivery: { upsert: vi.fn(async () => undefined) },
      };
      const service = new NotificationService(db as unknown as Db);
      await (service as unknown as { scanJobs: () => Promise<void> }).scanJobs();
      expect(db.notificationDelivery.upsert).toHaveBeenCalledTimes(1);
      expect(db.notificationDelivery.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { eventKey: 'user:student-1:job:job-1:READY' } }));
      await service.queueAdmin('new-user:student-2', 'Tài khoản mới');
      expect(db.notificationDelivery.upsert).toHaveBeenCalledTimes(1);
      await service.queueAdmin('purchase:123', 'Nạp token');
      expect(db.notificationDelivery.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { eventKey: 'admin:purchase:123' } }));
    } finally {
      if (oldUrl === undefined) delete process.env.DISCORD_ADMIN_WEBHOOK_URL;
      else process.env.DISCORD_ADMIN_WEBHOOK_URL = oldUrl;
    }
  });
});
