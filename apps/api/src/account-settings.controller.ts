import { Body, Controller, Delete, Get, Headers, Inject, Param, Put } from '@nestjs/common';
import { AccountSettingsService } from './account-settings.service';
import { StudioService } from './studio.service';

@Controller()
export class AccountSettingsController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(AccountSettingsService) private settings: AccountSettingsService) {}
  private user(auth: string) { return this.studio.actor(auth).sub; }
  @Get('me/provider-keys') keys(@Headers('authorization') auth: string) { return this.settings.keys(this.user(auth)); }
  @Put('me/provider-keys/:provider') save(@Headers('authorization') auth: string, @Param('provider') provider: string, @Body() body: { value: string }) { return this.settings.saveKey(this.user(auth), provider, body?.value); }
  @Delete('me/provider-keys/:provider') delete(@Headers('authorization') auth: string, @Param('provider') provider: string) { return this.settings.deleteKey(this.user(auth), provider); }
  @Get('me/wan-video-settings') wanSettings(@Headers('authorization') auth: string) { return this.settings.wanSettings(this.user(auth)); }
  @Put('me/wan-video-settings') saveWanSettings(@Headers('authorization') auth: string, @Body() body: { model: string; region: string; keySource: string }) { return this.settings.saveWanSettings(this.user(auth), body); }
  @Get('me/quota') quota(@Headers('authorization') auth: string) { return this.settings.quota(this.user(auth)); }
  @Get('admin/users/:id/quota') userQuota(@Headers('authorization') auth: string, @Param('id') id: string) { return this.settings.adminQuota(this.user(auth), id); }
  @Put('admin/users/:id/quota') setQuota(@Headers('authorization') auth: string, @Param('id') id: string, @Body() body: any) { return this.settings.setQuota(this.user(auth), id, body); }
}
