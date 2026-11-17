import { Body, Controller, Get, Headers, Inject, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { StudioService } from './studio.service';
import { ExternalPlanService } from './external-plan.service';

@Controller()
export class ExternalPlanController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(ExternalPlanService) private plans: ExternalPlanService) {}
  private user(auth?: string) { return this.studio.actor(auth).sub; }
  @Post('external-plans/projects') create(@Headers('authorization') auth: string, @Body() body: unknown) { return this.plans.create(this.user(auth), body); }
  @Post('external-plans/projects/:id/update') update(@Headers('authorization') auth: string, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.plans.update(this.user(auth), { ...body, projectId: id }); }
  @Post('external-plans/projects/:id/artifacts') artifact(@Headers('authorization') auth: string, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.plans.artifact(this.user(auth), { ...body, projectId: id }); }
  @Get('external-plans/projects/:id/source/:sourcePlanId') link(@Headers('authorization') auth: string, @Param('id') id: string, @Param('sourcePlanId') sourcePlanId: string) { return this.plans.link(this.user(auth), id, sourcePlanId); }
  @Get('external-plans/projects/:id/import-items/:itemId/media-url') mediaUrl(@Headers('authorization') auth: string, @Param('id') id: string, @Param('itemId') itemId: string) { return this.plans.importItemMediaUrl(this.user(auth), id, itemId); }
  @Get('external-plans/projects/:id/jobs/:jobId') job(@Headers('authorization') auth: string, @Param('id') id: string, @Param('jobId') jobId: string) { return this.plans.job(this.user(auth), id, jobId); }
  @Get('external-plans/import-items/:itemId/media') async media(@Param('itemId') itemId: string, @Query('token') token: string, @Res() res: Response) {
    const object = await this.plans.importItemMedia(itemId, token || '');
    res.setHeader('Content-Type', object.ContentType || 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=300');
    (object.Body as Readable).pipe(res);
  }
  @Get('external-plans/media/:kind/:id') async jobMedia(@Param('kind') kind: string, @Param('id') id: string, @Query('token') token: string, @Headers('range') range: string | undefined, @Res() res: Response) {
    const object = await this.plans.media(kind, id, token || '', range);
    if (object.ContentRange) { res.status(206); res.setHeader('Content-Range', object.ContentRange); }
    if (object.ContentLength != null) res.setHeader('Content-Length', object.ContentLength);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', object.ContentType || (kind === 'generation' ? 'image/png' : 'video/mp4'));
    res.setHeader('Cache-Control', 'private, max-age=300');
    (object.Body as Readable).pipe(res);
  }
}
