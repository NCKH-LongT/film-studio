import { BadRequestException, Body, Controller, Get, Headers, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { StudioService } from './studio.service';
import { TokenBillingService } from './token-billing.service';
import { NotificationService } from './notification.service';

@Controller()
export class TokenBillingController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(TokenBillingService) private billing: TokenBillingService, @Inject(NotificationService) private notifications: NotificationService) {}
  private user(auth: string) { return this.studio.actor(auth).sub; }
  @Get('me/profile') profile(@Headers('authorization') auth: string) { return this.billing.profile(this.user(auth)); }
  @Get('me/token-balance') balance(@Headers('authorization') auth: string) { return this.billing.balance(this.user(auth)); }
  @Put('me/profile') update(@Headers('authorization') auth: string, @Body() body: { displayName?: string; discordWebhookUrl?: string | null }) { return this.billing.updateProfile(this.user(auth), body); }
  @Get('token-pricing') pricing(@Headers('authorization') auth: string) { this.user(auth); return this.billing.pricing(); }
  @Get('generation-costs') async generationCosts(@Headers('authorization') auth: string, @Query('projectId') projectId?: string) {
    const userId = this.user(auth);
    if (projectId !== undefined && (typeof projectId !== 'string' || !projectId || projectId.length > 120)) throw new BadRequestException('projectId không hợp lệ');
    if (projectId) await this.studio.project(userId, projectId);
    return this.billing.generationCosts(userId, projectId);
  }
  @Put('admin/token-pricing') setPricing(@Headers('authorization') auth: string, @Body() body: { vndPer1000?: number; seedreamPerImage?: number; seedancePerSecond?: number }) { return this.billing.setPricing(this.user(auth), body); }
  @Get('admin/token-summary') summary(@Headers('authorization') auth: string) { return this.billing.adminSummary(this.user(auth)); }
  @Post('admin/users/:id/tokens') grant(@Headers('authorization') auth: string, @Param('id') id: string, @Body() body: { tokens?: number; reason?: string; requestId?: string }) { return this.billing.grant(this.user(auth), id, body); }
  @Post('admin/users/:id/tokens/revoke') revoke(@Headers('authorization') auth: string, @Param('id') id: string, @Body() body: { tokens?: number; reason?: string; requestId?: string }) { return this.billing.revoke(this.user(auth), id, body); }
  @Post('me/token-checkout') checkout(@Headers('authorization') auth: string, @Body() body: { tokens: number }) { return this.billing.checkout(this.user(auth), body?.tokens); }
  @Post('me/token-purchases/:orderCode/sync') syncPurchase(@Headers('authorization') auth: string, @Param('orderCode') orderCode: string) { return this.billing.syncPurchase(this.user(auth), orderCode); }
  @Post('me/discord/test') testPersonalDiscord(@Headers('authorization') auth: string) { return this.notifications.testWebhook(this.user(auth), 'personal'); }
  @Post('admin/discord/test') testAdminDiscord(@Headers('authorization') auth: string) { return this.notifications.testWebhook(this.user(auth), 'admin'); }
  @Post('payments/payos/webhook') webhook(@Body() body: { code?: string; success?: boolean; signature?: string; data?: Record<string, unknown> }) { return this.billing.webhook(body); }
}
