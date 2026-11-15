import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { decryptProviderCredential } from '@film/schemas';
import { Db } from './db';

function validDiscordUrl(value: string | undefined | null) {
  if (!value) return null;
  try { const url = new URL(value); return url.protocol === 'https:' && ['discord.com', 'discordapp.com'].includes(url.hostname) && /^\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(url.pathname) ? url.toString() : null; }
  catch { return null; }
}

@Injectable()
export class NotificationService implements OnModuleInit, OnModuleDestroy {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  constructor(@Inject(Db) private db: Db) {}
  onModuleInit() {
    void this.tick().catch(error => console.error('Discord delivery tick failed', error));
    this.timer = setInterval(() => void this.tick().catch(error => console.error('Discord delivery tick failed', error)), 30000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async queueAdmin(eventKey: string, content: string) {
    if (!validDiscordUrl(process.env.DISCORD_ADMIN_WEBHOOK_URL)) return;
    await this.db.notificationDelivery.upsert({ where: { eventKey: `admin:${eventKey}` }, create: { eventKey: `admin:${eventKey}`, content: content.slice(0, 1800) }, update: {} });
  }
  private async queueUser(userId: string, eventKey: string, content: string) {
    const user = await this.db.user.findUnique({ where: { id: userId }, select: { discordWebhookEncrypted: true } });
    if (!user?.discordWebhookEncrypted) return;
    await this.db.notificationDelivery.upsert({ where: { eventKey: `user:${userId}:${eventKey}` }, create: { eventKey: `user:${userId}:${eventKey}`, recipientUserId: userId, content: content.slice(0, 1800) }, update: {} });
  }
  private async scanJobs() {
    const cursor = await this.db.systemResourceScan.findUnique({ where: { id: 'discord-notifications-cursor' }, select: { data: true } });
    const last = cursor?.data && typeof cursor.data === 'object' && !Array.isArray(cursor.data) ? (cursor.data as { last?: string }).last : undefined;
    const scanUntil = new Date();
    if (!cursor) {
      await this.db.systemResourceScan.create({ data: { id: 'discord-notifications-cursor', data: { last: scanUntil.toISOString() } } }).catch(error => { if ((error as { code?: string }).code !== 'P2002') throw error; });
      return;
    }
    const since = last && !Number.isNaN(Date.parse(last)) ? new Date(Date.parse(last) - 1000) : scanUntil;
    const [jobs, renders] = await Promise.all([
      this.db.generationJob.findMany({ where: { updatedAt: { gte: since, lte: scanUntil }, status: { in: ['READY', 'FAILED'] } }, orderBy: { updatedAt: 'asc' }, take: 500, include: { project: { select: { name: true } } } }),
      this.db.renderJob.findMany({ where: { updatedAt: { gte: since, lte: scanUntil }, status: { in: ['READY', 'FAILED'] } }, orderBy: { updatedAt: 'asc' }, take: 100, include: { project: { select: { name: true } } } })
    ]);
    for (const job of jobs) {
      if ((job.input as { albumJobId?: string } | null)?.albumJobId) continue;
      const content = `Film Studio · ${job.status === 'READY' ? 'đã xong' : 'thất bại'}: ${job.workflow} (${job.provider})\nPhim: ${job.project.name}\nTác vụ: ${job.id}`;
      if (job.actorUserId) await this.queueUser(job.actorUserId, `job:${job.id}:${job.status}`, content);
      await this.queueAdmin(`job:${job.id}:${job.status}`, content);
    }
    for (const render of renders) {
      const content = `Film Studio · render ${render.status === 'READY' ? 'đã xong' : 'thất bại'}\nPhim: ${render.project.name}\nTác vụ: ${render.id}`;
      if (render.actorUserId) await this.queueUser(render.actorUserId, `render:${render.id}:${render.status}`, content);
      await this.queueAdmin(`render:${render.id}:${render.status}`, content);
    }
    await this.db.systemResourceScan.update({ where: { id: 'discord-notifications-cursor' }, data: { data: { last: scanUntil.toISOString() } } });
  }
  private async deliver() {
    const pending = await this.db.notificationDelivery.findMany({ where: { OR: [{ status: 'PENDING', nextAttemptAt: { lte: new Date() } }, { status: 'SENDING', updatedAt: { lt: new Date(Date.now() - 120000) } }] }, take: 20, orderBy: { nextAttemptAt: 'asc' } });
    for (const item of pending) {
      const claimed = await this.db.notificationDelivery.updateMany({ where: { id: item.id, status: item.status, updatedAt: item.updatedAt }, data: { status: 'SENDING', attempts: { increment: 1 } } });
      if (!claimed.count) continue;
      let target = validDiscordUrl(process.env.DISCORD_ADMIN_WEBHOOK_URL);
      if (item.recipientUserId) {
        const user = await this.db.user.findUnique({ where: { id: item.recipientUserId }, select: { discordWebhookEncrypted: true } });
        try { target = user?.discordWebhookEncrypted ? validDiscordUrl(decryptProviderCredential(user.discordWebhookEncrypted)) : null; }
        catch { target = null; }
      }
      if (!target) { await this.db.notificationDelivery.update({ where: { id: item.id }, data: { status: 'CANCELLED' } }); continue; }
      try {
        const response = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: item.content, allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error(`Discord HTTP ${response.status}`);
        await this.db.notificationDelivery.update({ where: { id: item.id }, data: { status: 'SENT', deliveredAt: new Date() } });
      } catch (error) {
        const attempts = item.attempts + 1;
        await this.db.notificationDelivery.update({ where: { id: item.id }, data: { status: attempts >= 5 ? 'FAILED' : 'PENDING', nextAttemptAt: new Date(Date.now() + Math.min(3600000, 30000 * 2 ** attempts)) } });
        console.warn('Discord delivery failed', item.eventKey, error instanceof Error ? error.message : 'unknown');
      }
    }
  }
  private async tick() {
    if (this.running) return;
    this.running = true;
    try { await this.scanJobs(); await this.deliver(); }
    finally { this.running = false; }
  }
}
