import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { Db } from './db';
import { NotificationService } from './notification.service';

const publicUrl = () => (process.env.FRONTEND_URL || 'http://localhost:43180').replace(/\/$/, '');
const hmac = (value: string, key: string) => createHmac('sha256', key).update(value).digest('hex');
const signedFields = (data: Record<string, unknown>) => Object.keys(data).sort().map(key => `${key}=${data[key] ?? ''}`).join('&');
const safeCompare = (a: string, b: string) => /^[a-f0-9]{64}$/i.test(a) && /^[a-f0-9]{64}$/i.test(b) && timingSafeEqual(Buffer.from(a.toLowerCase(), 'hex'), Buffer.from(b.toLowerCase(), 'hex'));

@Injectable()
export class TokenBillingService {
  constructor(@Inject(Db) private db: Db, @Inject(NotificationService) private notifications: NotificationService) {}
  async pricing() { return await this.db.tokenPricing.findUnique({ where: { id: 'default' } }) || { id: 'default', vndPer1000: 0, seedreamPerImage: 0, seedancePerSecond: 0, updatedAt: null }; }
  async generationCosts(userId: string, projectId?: string) {
    const rows = await this.db.generationJob.groupBy({
      by: ['provider', 'model', 'status'],
      where: {
        ...(projectId ? { projectId } : { actorUserId: userId }),
        OR: [
          { provider: 'byteplus', workflow: 'asset_image' },
          { provider: { in: ['seedance', 'viggle', 'kling', 'wan'] }, workflow: 'provider_image_to_video' }
        ]
      },
      _count: { id: true, actualCost: true },
      _sum: { billedTokens: true, meteredTokens: true, estimatedCost: true, actualCost: true }
    });
    return {
      scope: projectId ? 'project' : 'account',
      projectId: projectId || null,
      generatedAt: new Date().toISOString(),
      rows: rows.map(row => ({
        kind: row.provider === 'byteplus' ? 'image' : 'video',
        provider: row.provider, model: row.model, status: row.status,
        jobs: row._count.id, actualCostReportedJobs: row._count.actualCost,
        billedTokens: row._sum.billedTokens || 0,
        meteredTokens: row._sum.meteredTokens || 0,
        estimatedCostUsd: row._sum.estimatedCost?.toString() || null,
        actualCostUsdReported: row._sum.actualCost?.toString() || null
      })),
      notes: ['Rows include failed and rejected jobs so charges are not hidden.', 'estimatedCostUsd is a quote recorded when jobs were created, not money spent.', 'actualCostUsdReported only sums jobs for which the provider returned an explicit USD charge; null means unavailable, not zero.', 'billedTokens reflects Film Studio wallet charges after recorded refunds; meteredTokens includes admin usage.']
    };
  }
  async setPricing(actorId: string, body: { vndPer1000?: number; seedreamPerImage?: number; seedancePerSecond?: number }) {
    const actor = await this.db.user.findUnique({ where: { id: actorId }, select: { role: true } });
    if (actor?.role !== 'ADMIN') throw new ForbiddenException('Chỉ admin được cấu hình giá token');
    const data: Record<string, number> = {};
    for (const field of ['vndPer1000', 'seedreamPerImage', 'seedancePerSecond'] as const) {
      const value = body?.[field];
      if (value !== undefined) {
        if (!Number.isSafeInteger(value) || value < 0 || value > 10000000) throw new BadRequestException(`${field} phải là số nguyên từ 0 đến 10 triệu`);
        data[field] = value;
      }
    }
    if (!Object.keys(data).length) throw new BadRequestException('Chưa có giá cần cập nhật');
    return this.db.tokenPricing.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data });
  }
  async profile(userId: string) {
    const [user, wallet, entries, purchases, pricing, usage, usageSummary] = await Promise.all([
      this.db.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, email: true, role: true, displayName: true, createdAt: true, discordWebhookEncrypted: true } }),
      this.db.tokenWallet.findUnique({ where: { userId } }),
      this.db.tokenLedger.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, kind: true, delta: true, note: true, createdAt: true } }),
      this.db.tokenPurchase.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, orderCode: true, tokens: true, amountVnd: true, status: true, checkoutUrl: true, createdAt: true, paidAt: true } }),
      this.pricing(),
      this.db.generationJob.findMany({ where: { actorUserId: userId, provider: { in: ['byteplus', 'seedance'] }, workflow: { in: ['asset_image', 'provider_image_to_video'] } }, select: { id: true, provider: true, model: true, workflow: true, targetId: true, status: true, billedTokens: true, meteredTokens: true, providerUsage: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.db.generationJob.groupBy({ by: ['provider'], where: { actorUserId: userId, provider: { in: ['byteplus', 'seedance'] }, workflow: { in: ['asset_image', 'provider_image_to_video'] }, status: { in: ['READY', 'REVIEW', 'APPROVED'] } }, _sum: { billedTokens: true, meteredTokens: true }, _count: { id: true } })
    ]);
    return { user: { id: user.id, email: user.email, role: user.role, displayName: user.displayName, createdAt: user.createdAt, discordConfigured: !!user.discordWebhookEncrypted }, wallet: { balance: user.role === 'ADMIN' ? null : String(wallet?.balance || 0), spent: String(wallet?.spent || 0), unlimited: user.role === 'ADMIN' }, entries: entries.map(entry => ({ ...entry, delta: String(entry.delta) })), purchases: purchases.map(purchase => ({ ...purchase, orderCode: String(purchase.orderCode) })), pricing, usage, usageSummary };
  }
  async balance(userId: string) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true, wallet: { select: { balance: true } } } });
    return { balance: user.role === 'ADMIN' ? null : String(user.wallet?.balance || 0) };
  }
  async updateProfile(userId: string, body: { displayName?: string; discordWebhookUrl?: string | null }) {
    const data: { displayName?: string; discordWebhookEncrypted?: string | null } = {};
    if (body.displayName !== undefined) {
      if (typeof body.displayName !== 'string' || body.displayName.trim().length > 100) throw new BadRequestException('Tên hiển thị tối đa 100 ký tự');
      data.displayName = body.displayName.trim();
    }
    if (body.discordWebhookUrl !== undefined) {
      if (body.discordWebhookUrl === null || body.discordWebhookUrl === '') data.discordWebhookEncrypted = null;
      else {
        let url: URL;
        try { url = new URL(body.discordWebhookUrl); } catch { throw new BadRequestException('Discord webhook URL không hợp lệ'); }
        if (url.protocol !== 'https:' || !['discord.com', 'discordapp.com'].includes(url.hostname) || !/^\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(url.pathname)) throw new BadRequestException('Chỉ chấp nhận Discord webhook URL');
        const { encryptProviderCredential } = await import('@film/schemas');
        data.discordWebhookEncrypted = encryptProviderCredential(url.toString());
      }
    }
    await this.db.user.update({ where: { id: userId }, data });
    return this.profile(userId);
  }
  async adminSummary(actorId: string) {
    const actor = await this.db.user.findUnique({ where: { id: actorId }, select: { role: true } });
    if (actor?.role !== 'ADMIN') throw new ForbiddenException();
    const [users, purchases, usage, adjustments] = await Promise.all([
      this.db.user.findMany({ select: { id: true, email: true, role: true, wallet: { select: { balance: true, spent: true } } }, orderBy: { createdAt: 'desc' } }),
      this.db.tokenPurchase.findMany({ orderBy: { createdAt: 'desc' }, take: 50, include: { user: { select: { email: true } } } }),
      this.db.generationJob.groupBy({ by: ['actorUserId'], where: { actorUserId: { not: null }, provider: { in: ['byteplus', 'seedance'] }, workflow: { in: ['asset_image', 'provider_image_to_video'] }, status: { in: ['READY', 'REVIEW', 'APPROVED'] } }, _sum: { meteredTokens: true, billedTokens: true } }),
      this.db.tokenLedger.findMany({ where: { kind: { in: ['ADMIN_GRANT', 'ADMIN_REVOKE'] } }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, kind: true, delta: true, note: true, createdAt: true, user: { select: { email: true } } } })
    ]);
    const usageByUser = new Map(usage.map(row => [row.actorUserId, row._sum]));
    return { users: users.map(user => ({ ...user, wallet: { balance: String(user.wallet?.balance || 0), spent: String(user.wallet?.spent || 0) }, usage: usageByUser.get(user.id) || { meteredTokens: 0, billedTokens: 0 } })), purchases: purchases.map(p => ({ id: p.id, orderCode: String(p.orderCode), email: p.user.email, tokens: p.tokens, amountVnd: p.amountVnd, status: p.status, createdAt: p.createdAt })), adjustments: adjustments.map(entry => ({ id: entry.id, kind: entry.kind, email: entry.user.email, tokens: String(entry.delta), note: entry.note, createdAt: entry.createdAt })) };
  }
  async grant(actorId: string, userId: string, body: { tokens?: number; reason?: string; requestId?: string }) {
    const actor = await this.db.user.findUnique({ where: { id: actorId }, select: { role: true, email: true } });
    if (actor?.role !== 'ADMIN') throw new ForbiddenException('Chỉ admin được cấp token');
    const tokens = body?.tokens;
    if (!Number.isSafeInteger(tokens) || !tokens || tokens < 1 || tokens > 10000000) throw new BadRequestException('Số token cấp phải là số nguyên từ 1 đến 10 triệu');
    if (typeof body?.requestId !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(body.requestId)) throw new BadRequestException('Mã yêu cầu cấp token không hợp lệ');
    if (body?.reason !== undefined && (typeof body.reason !== 'string' || body.reason.trim().length > 200)) throw new BadRequestException('Ghi chú tối đa 200 ký tự');
    const target = await this.db.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (!target) throw new BadRequestException('Không tìm thấy người dùng');
    if (target.role !== 'USER') throw new BadRequestException('Admin đã có token không giới hạn');
    const reference = `admin-grant:${actorId}:${body.requestId}`;
    const note = `Admin ${actor.email} cấp token${body?.reason?.trim() ? `: ${body.reason.trim()}` : ''}`;
    try {
      return await this.db.$transaction(async tx => {
        const entry = await tx.tokenLedger.create({ data: { userId, reference, kind: 'ADMIN_GRANT', delta: BigInt(tokens), note } });
        await tx.tokenWallet.createMany({ data: [{ userId }], skipDuplicates: true });
        const wallet = await tx.tokenWallet.update({ where: { userId }, data: { balance: { increment: tokens } } });
        return { id: entry.id, balance: String(wallet.balance), tokens, alreadyApplied: false };
      });
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2002') throw error;
      const entry = await this.db.tokenLedger.findUnique({ where: { reference } });
      if (!entry || entry.userId !== userId || entry.delta !== BigInt(tokens) || entry.note !== note) throw new ConflictException('Mã yêu cầu đã được dùng cho lần cấp token khác');
      const wallet = await this.db.tokenWallet.findUnique({ where: { userId } });
      return { id: entry.id, balance: String(wallet?.balance || 0), tokens, alreadyApplied: true };
    }
  }
  async revoke(actorId: string, userId: string, body: { tokens?: number; reason?: string; requestId?: string }) {
    const actor = await this.db.user.findUnique({ where: { id: actorId }, select: { role: true, email: true } });
    if (actor?.role !== 'ADMIN') throw new ForbiddenException('Chỉ admin được thu hồi token');
    const tokens = body?.tokens;
    if (!Number.isSafeInteger(tokens) || !tokens || tokens < 1 || tokens > 10000000) throw new BadRequestException('Số token thu hồi phải là số nguyên từ 1 đến 10 triệu');
    if (typeof body?.requestId !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(body.requestId)) throw new BadRequestException('Mã yêu cầu thu hồi token không hợp lệ');
    if (body?.reason !== undefined && (typeof body.reason !== 'string' || body.reason.trim().length > 200)) throw new BadRequestException('Ghi chú tối đa 200 ký tự');
    const target = await this.db.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (!target) throw new BadRequestException('Không tìm thấy người dùng');
    if (target.role !== 'USER') throw new BadRequestException('Không thể thu hồi token của admin');
    const reference = `admin-revoke:${actorId}:${body.requestId}`;
    const note = `Admin ${actor.email} thu hồi token${body?.reason?.trim() ? `: ${body.reason.trim()}` : ''}`;
    try {
      return await this.db.$transaction(async tx => {
        const entry = await tx.tokenLedger.create({ data: { userId, reference, kind: 'ADMIN_REVOKE', delta: -BigInt(tokens), note } });
        const claimed = await tx.tokenWallet.updateMany({ where: { userId, balance: { gte: BigInt(tokens) } }, data: { balance: { decrement: tokens } } });
        if (!claimed.count) throw new ConflictException('Số dư token không đủ để thu hồi');
        const wallet = await tx.tokenWallet.findUniqueOrThrow({ where: { userId }, select: { balance: true } });
        return { id: entry.id, balance: String(wallet.balance), tokens, alreadyApplied: false };
      });
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2002') throw error;
      const entry = await this.db.tokenLedger.findUnique({ where: { reference } });
      if (!entry || entry.userId !== userId || entry.delta !== -BigInt(tokens) || entry.note !== note) throw new ConflictException('Mã yêu cầu đã được dùng cho lần thu hồi token khác');
      const wallet = await this.db.tokenWallet.findUnique({ where: { userId } });
      return { id: entry.id, balance: String(wallet?.balance || 0), tokens, alreadyApplied: true };
    }
  }
  async quote(provider: string, durationSec = 0) {
    const pricing = await this.pricing();
    return provider === 'byteplus' ? pricing.seedreamPerImage : provider === 'seedance' ? Math.ceil(durationSec * pricing.seedancePerSecond) : 0;
  }
  async reserve(tx: Prisma.TransactionClient, userId: string, jobId: string, tokens: number) {
    if (!tokens) return 0;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true } });
    if (user.role === 'ADMIN') return 0;
    const claimed = await tx.tokenWallet.updateMany({ where: { userId, balance: { gte: BigInt(tokens) } }, data: { balance: { decrement: tokens }, spent: { increment: tokens } } });
    if (!claimed.count) throw new ConflictException(`Không đủ token. Cần ${tokens} token để tạo nội dung.`);
    await tx.tokenLedger.create({ data: { userId, reference: `job:${jobId}:spend`, kind: 'SPEND', delta: -BigInt(tokens), note: `Tác vụ ${jobId}` } });
    return tokens;
  }
  async refund(userId: string | null, jobId: string, tokens: number) {
    if (!userId || !tokens) return;
    await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${jobId + ':token-refund'}))`;
      if (await tx.tokenLedger.findUnique({ where: { reference: `job:${jobId}:refund` } })) return;
      if (!await tx.tokenLedger.findUnique({ where: { reference: `job:${jobId}:spend` } })) return;
      await tx.tokenWallet.update({ where: { userId }, data: { balance: { increment: tokens }, spent: { decrement: tokens } } });
      await tx.tokenLedger.create({ data: { userId, reference: `job:${jobId}:refund`, kind: 'REFUND', delta: BigInt(tokens), note: `Hoàn token tác vụ ${jobId}` } });
    });
  }
  async checkout(userId: string, tokens: number) {
    if ((await this.db.user.findUnique({ where: { id: userId }, select: { role: true } }))?.role === 'ADMIN') throw new BadRequestException('Admin dùng token không giới hạn, không cần mua');
    if (!Number.isSafeInteger(tokens) || tokens < 1000 || tokens > 1000000 || tokens % 1000) throw new BadRequestException('Mua từ 1.000 đến 1.000.000 token, theo bội số 1.000');
    const pricing = await this.pricing();
    if (!pricing.vndPer1000) throw new ConflictException('Admin chưa cấu hình giá token');
    const amountVnd = tokens / 1000 * pricing.vndPer1000;
    if (!Number.isSafeInteger(amountVnd) || amountVnd < 2000) throw new BadRequestException('Số tiền thanh toán phải từ 2.000 VND');
    const { PAYOS_CLIENT_ID, PAYOS_API_KEY, PAYOS_CHECKSUM_KEY } = process.env;
    if (!PAYOS_CLIENT_ID || !PAYOS_API_KEY || !PAYOS_CHECKSUM_KEY) throw new ServiceUnavailableException('PayOS chưa được cấu hình');
    const orderCode = BigInt(Date.now() * 1000 + randomInt(1000));
    const purchase = await this.db.tokenPurchase.create({ data: { userId, orderCode, tokens, amountVnd } });
    const payload = { orderCode: Number(orderCode), amount: amountVnd, description: `TOKEN ${purchase.id.slice(-8)}`, cancelUrl: `${publicUrl()}/?payment=cancel`, returnUrl: `${publicUrl()}/?payment=success` };
    const signature = hmac(signedFields(payload), PAYOS_CHECKSUM_KEY);
    try {
      const response = await fetch('https://api-merchant.payos.vn/v2/payment-requests', { method: 'POST', headers: { 'content-type': 'application/json', 'x-client-id': PAYOS_CLIENT_ID, 'x-api-key': PAYOS_API_KEY }, body: JSON.stringify({ ...payload, signature }), signal: AbortSignal.timeout(15000) });
      const result = await response.json() as { code?: string; data?: { checkoutUrl?: string } };
      if (!response.ok || result.code !== '00' || !result.data?.checkoutUrl?.startsWith('https://pay.payos.vn/')) throw new Error('Không tạo được link thanh toán');
      await this.db.tokenPurchase.update({ where: { id: purchase.id }, data: { checkoutUrl: result.data.checkoutUrl } });
      return { purchaseId: purchase.id, orderCode: String(orderCode), checkoutUrl: result.data.checkoutUrl, amountVnd, tokens };
    } catch (error) {
      await this.db.tokenPurchase.update({ where: { id: purchase.id }, data: { status: 'LINK_ERROR' } });
      throw new ServiceUnavailableException(error instanceof Error ? error.message : 'Không kết nối được PayOS');
    }
  }
  private async creditPurchase(orderCode: bigint, amountVnd: number, expectedUserId?: string) {
    const result = await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${String(orderCode) + ':payos'}))`;
      const purchase = await tx.tokenPurchase.findUnique({ where: { orderCode }, include: { user: { select: { displayName: true, email: true } } } });
      if (!purchase || purchase.amountVnd !== amountVnd || (expectedUserId && purchase.userId !== expectedUserId)) throw new ForbiddenException('Đơn hàng hoặc số tiền không khớp');
      if (purchase.status === 'PAID') return { userId: purchase.userId, buyer: purchase.user, tokens: purchase.tokens, amountVnd, credited: false };
      if (!['PENDING', 'LINK_ERROR'].includes(purchase.status)) throw new ConflictException('Đơn hàng không còn chờ thanh toán');
      await tx.tokenPurchase.update({ where: { id: purchase.id }, data: { status: 'PAID', paidAt: new Date() } });
      await tx.tokenWallet.upsert({ where: { userId: purchase.userId }, create: { userId: purchase.userId, balance: purchase.tokens }, update: { balance: { increment: purchase.tokens } } });
      await tx.tokenLedger.create({ data: { userId: purchase.userId, reference: `payos:${orderCode}`, kind: 'PURCHASE', delta: BigInt(purchase.tokens), note: `PayOS ${orderCode}` } });
      return { userId: purchase.userId, buyer: purchase.user, tokens: purchase.tokens, amountVnd, credited: true };
    });
    await this.notifications.queueAdmin(`purchase:${orderCode}`, `Film Studio · PayOS nhận ${result.amountVnd.toLocaleString('vi-VN')} VND, cộng ${result.tokens.toLocaleString('vi-VN')} token.\nNgười nạp: ${result.buyer.displayName.trim() || 'Chưa đặt tên'}\nEmail: ${result.buyer.email}`).catch(console.error);
    return result;
  }
  async syncPurchase(userId: string, orderCodeText: string) {
    if (!/^\d{1,16}$/.test(orderCodeText) || !Number.isSafeInteger(Number(orderCodeText))) throw new BadRequestException('Mã đơn PayOS không hợp lệ');
    const orderCode = BigInt(orderCodeText);
    const purchase = await this.db.tokenPurchase.findUnique({ where: { orderCode }, select: { userId: true, status: true, amountVnd: true, tokens: true } });
    if (!purchase || purchase.userId !== userId) throw new ForbiddenException('Đơn hàng không thuộc tài khoản này');
    if (purchase.status === 'PAID') {
      await this.creditPurchase(orderCode, purchase.amountVnd, userId);
      return { status: 'PAID', tokens: purchase.tokens };
    }
    if (!['PENDING', 'LINK_ERROR'].includes(purchase.status)) return { status: purchase.status, tokens: 0 };
    const { PAYOS_CLIENT_ID, PAYOS_API_KEY } = process.env;
    if (!PAYOS_CLIENT_ID || !PAYOS_API_KEY) throw new ServiceUnavailableException('PayOS chưa được cấu hình');
    let result: { code?: string; data?: { orderCode?: number; amount?: number; amountPaid?: number; status?: string } };
    try {
      const response = await fetch(`https://api-merchant.payos.vn/v2/payment-requests/${orderCode}`, { headers: { 'x-client-id': PAYOS_CLIENT_ID, 'x-api-key': PAYOS_API_KEY }, signal: AbortSignal.timeout(10000), cache: 'no-store' });
      result = await response.json();
      if (!response.ok || result.code !== '00' || !result.data) throw new Error(`PayOS HTTP ${response.status}`);
    } catch (error) { throw new ServiceUnavailableException(error instanceof Error ? error.message : 'Không kiểm tra được đơn PayOS'); }
    const data = result.data!;
    if (data.orderCode !== Number(orderCode) || data.amount !== purchase.amountVnd) throw new ConflictException('Thông tin đơn PayOS không khớp');
    if (data.status !== 'PAID') return { status: purchase.status, providerStatus: data.status || 'UNKNOWN', tokens: 0 };
    if (!Number.isSafeInteger(data.amountPaid) || data.amountPaid! < purchase.amountVnd) throw new ConflictException('PayOS chưa ghi nhận đủ số tiền thanh toán');
    await this.creditPurchase(orderCode, purchase.amountVnd, userId);
    return { status: 'PAID', tokens: purchase.tokens };
  }
  async webhook(body: { code?: string; success?: boolean; signature?: string; data?: Record<string, unknown> }) {
    const key = process.env.PAYOS_CHECKSUM_KEY;
    if (!key || !body?.data || typeof body.signature !== 'string' || !safeCompare(hmac(signedFields(body.data), key), body.signature)) throw new ForbiddenException('Chữ ký PayOS không hợp lệ');
    if (!body.success || body.code !== '00' || body.data.code !== '00') return { ok: true };
    const orderCode = body.data.orderCode;
    const amount = body.data.amount;
    if (!Number.isSafeInteger(orderCode) || !Number.isSafeInteger(amount)) throw new BadRequestException('Dữ liệu PayOS không hợp lệ');
    if (orderCode === 123 && amount === 3000 && !await this.db.tokenPurchase.findUnique({ where: { orderCode: 123n }, select: { id: true } })) return { ok: true }; // PayOS confirm-webhook sends this signed probe.
    await this.creditPurchase(BigInt(orderCode as number), amount as number);
    return { ok: true };
  }
}
