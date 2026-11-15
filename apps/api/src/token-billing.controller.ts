import { Body, Controller, Get, Headers, Inject, Post, Put } from '@nestjs/common';
import { StudioService } from './studio.service';
import { TokenBillingService } from './token-billing.service';

@Controller()
export class TokenBillingController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(TokenBillingService) private billing: TokenBillingService) {}
  private user(auth: string) { return this.studio.actor(auth).sub; }
  @Get('me/profile') profile(@Headers('authorization') auth: string) { return this.billing.profile(this.user(auth)); }
  @Put('me/profile') update(@Headers('authorization') auth: string, @Body() body: { displayName?: string; discordWebhookUrl?: string | null }) { return this.billing.updateProfile(this.user(auth), body); }
  @Get('token-pricing') pricing(@Headers('authorization') auth: string) { this.user(auth); return this.billing.pricing(); }
  @Put('admin/token-pricing') setPricing(@Headers('authorization') auth: string, @Body() body: { vndPer1000?: number; seedreamPerImage?: number; seedancePerSecond?: number }) { return this.billing.setPricing(this.user(auth), body); }
  @Get('admin/token-summary') summary(@Headers('authorization') auth: string) { return this.billing.adminSummary(this.user(auth)); }
  @Post('me/token-checkout') checkout(@Headers('authorization') auth: string, @Body() body: { tokens: number }) { return this.billing.checkout(this.user(auth), body?.tokens); }
  @Post('payments/payos/webhook') webhook(@Body() body: { code?: string; success?: boolean; signature?: string; data?: Record<string, unknown> }) { return this.billing.webhook(body); }
}
