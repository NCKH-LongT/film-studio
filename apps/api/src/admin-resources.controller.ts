import { Controller, Get, Headers, Inject, Post } from '@nestjs/common';
import { AdminResourcesService } from './admin-resources.service';
import { StudioService } from './studio.service';

@Controller()
export class AdminResourcesController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(AdminResourcesService) private resources: AdminResourcesService) {}
  @Get('admin/resources') summary(@Headers('authorization') auth: string) { return this.resources.summary(this.studio.actor(auth).sub); }
  @Post('admin/resources/reconcile') reconcile(@Headers('authorization') auth: string) { return this.resources.reconcile(this.studio.actor(auth).sub); }
}
