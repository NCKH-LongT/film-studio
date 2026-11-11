import { Body, Controller, Get, Headers, Inject, Param, Post } from '@nestjs/common';
import { ProductionImportService } from './production-import.service';
import { StudioService } from './studio.service';

@Controller()
export class ProductionImportController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(ProductionImportService) private productionImport: ProductionImportService) {}
  private user(auth?: string) { return this.studio.actor(auth).sub; }
  @Post('projects/:id/production-import/preview') preview(@Headers('authorization') auth: string, @Param('id') id: string, @Body() body: unknown) { return this.productionImport.preview(this.user(auth), id, body); }
  @Post('projects/:id/production-import') import(@Headers('authorization') auth: string, @Param('id') id: string, @Body() body: unknown) { return this.productionImport.import(this.user(auth), id, body); }
  @Get('projects/:id/production-map') map(@Headers('authorization') auth: string, @Param('id') id: string) { return this.productionImport.map(this.user(auth), id); }
  @Post('projects/:id/production-map/resolve') resolve(@Headers('authorization') auth: string, @Param('id') id: string) { return this.productionImport.resolve(this.user(auth), id); }
  @Post('projects/:id/production-map/references/:referenceId/bind') bind(@Headers('authorization') auth: string, @Param('id') id: string, @Param('referenceId') referenceId: string, @Body() body: { assetVersionId: string; expectedFileName?: string }) { return this.productionImport.bind(this.user(auth), id, referenceId, body?.assetVersionId, body?.expectedFileName); }
}
