import { Controller, Get, Headers, Inject, Param, Query } from '@nestjs/common';
import { ProductionVideoService } from './production-video.service';
import { StudioService } from './studio.service';

@Controller()
export class ProductionVideoController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(ProductionVideoService) private video: ProductionVideoService) {}
  @Get('shots/:id/production-prompt') compose(@Headers('authorization') auth: string, @Param('id') id: string, @Query('provider') provider = 'seedance', @Query('model') model?: string) { return this.video.compose(this.studio.actor(auth).sub, id, provider, undefined, model); }
}
