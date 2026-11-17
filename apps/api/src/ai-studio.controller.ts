import { Body, Controller, Get, Headers, Inject, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { StudioService } from './studio.service';
import { AiStudioService } from './ai-studio.service';

@Controller()
export class AiStudioController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(AiStudioService) private ai: AiStudioService) {}
  private user(auth?: string) { return this.studio.actor(auth).sub; }
  @Post('projects/:id/ai/plans') plan(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.ai.createPlan(this.user(a), id, b); }
  @Post('projects/:id/mcp/plans') mcpPlan(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.ai.submitMcpPlan(this.user(a), id, b); }
  @Post('projects/:id/ai/scripts/byteplus') byteplusScript(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.ai.submitByteplusScript(this.user(a), id, b); }
  @Post('projects/:id/ai/images') image(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.ai.createImage(this.user(a), id, b); }
  @Get('projects/:id/assets/:assetId/regeneration-plan') albumPlan(@Headers('authorization') a: string, @Param('id') id: string, @Param('assetId') assetId: string) { return this.ai.albumPlan(this.user(a), id, assetId); }
  @Post('projects/:id/assets/:assetId/regenerate') regenerateAlbum(@Headers('authorization') a: string, @Param('id') id: string, @Param('assetId') assetId: string, @Body() b: unknown) { return this.ai.createAlbum(this.user(a), id, assetId, b); }
  @Get('projects/:id/ai/albums') albums(@Headers('authorization') a: string, @Param('id') id: string) { return this.ai.listAlbums(this.user(a), id); }
  @Post('ai/albums/:id/send-to-inbox') sendAlbumToInbox(@Headers('authorization') a: string, @Param('id') id: string) { return this.ai.sendAlbumToInbox(this.user(a), id); }
  @Post('ai/albums/:id/retry') retryAlbum(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.ai.retryAlbum(this.user(a), id, b); }
  @Post('ai/jobs/:id/review') review(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { action: 'approve'|'reject' }) { return this.ai.review(this.user(a), id, b.action); }
  @Get('ai/jobs/:id/review-context') reviewContext(@Headers('authorization') a: string, @Param('id') id: string) { return this.ai.reviewContext(this.user(a), id); }
  @Get('ai/jobs/:id/image') async media(@Headers('authorization') a: string, @Param('id') id: string, @Res() res: Response) {
    const object = await this.ai.imageObject(this.user(a), id);
    res.setHeader('Content-Type', object.ContentType || 'image/png'); res.setHeader('Cache-Control', 'private, no-store');
    (object.Body as Readable).pipe(res);
  }
  @Get('ai/jobs/:id/image-preview') async preview(@Headers('authorization') a: string, @Param('id') id: string, @Res() res: Response) {
    const object = await this.ai.imageObject(this.user(a), id);
    res.setHeader('Content-Type', 'image/webp'); res.setHeader('Cache-Control', 'private, no-store');
    const source = object.Body as Readable;
    const transform = sharp().rotate().resize(640, 640, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 });
    source.on('error', () => res.destroy()); transform.on('error', () => res.destroy());
    source.pipe(transform).pipe(res);
  }
}
