import { Body, Controller, Delete, Get, Headers, Inject, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { StudioService } from './studio.service';
import { SharedLibraryService } from './shared-library.service';

@Controller()
export class SharedLibraryController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(SharedLibraryService) private library: SharedLibraryService) {}
  private user(auth?: string) { return this.studio.actor(auth).sub; }
  @Get('shared-library') list(@Headers('authorization') auth: string, @Query('kind') kind?: string, @Query('q') query?: string) { return this.library.list(this.user(auth), kind, query); }
  @Post('projects/:projectId/shared-library/assets/:assetId') publishAsset(@Headers('authorization') auth: string, @Param('projectId') projectId: string, @Param('assetId') assetId: string) { return this.library.publishAsset(this.user(auth), projectId, assetId); }
  @Post('projects/:projectId/shared-library/audio') publishAudio(@Headers('authorization') auth: string, @Param('projectId') projectId: string, @Body() body: { storageKey: string; name: string; durationSec: number }) { return this.library.publishAudio(this.user(auth), projectId, body); }
  @Post('projects/:projectId/shared-library/import/:itemId') importItem(@Headers('authorization') auth: string, @Param('projectId') projectId: string, @Param('itemId') itemId: string) { return this.library.importItem(this.user(auth), projectId, itemId); }
  @Delete('shared-library/:itemId') unpublish(@Headers('authorization') auth: string, @Param('itemId') itemId: string) { return this.library.unpublish(this.user(auth), itemId); }
  @Get('shared-library/:itemId/files/:index/media') async media(@Headers('authorization') auth: string, @Headers('range') range: string | undefined, @Param('itemId') itemId: string, @Param('index') rawIndex: string, @Query('size') size: string, @Res() response: Response) {
    const index = Number(rawIndex);
    const object = await this.library.media(this.user(auth), itemId, Number.isSafeInteger(index) && index >= 0 ? index : -1, size === 'thumb' ? undefined : range);
    response.setHeader('Cache-Control', 'private, max-age=300');
    const body = object.Body as Readable;
    body.on('error', () => { if (!response.headersSent) response.status(502).end(); else response.destroy(); });
    if (size === 'thumb' && object.ContentType?.startsWith('image/')) {
      response.setHeader('Content-Type', 'image/webp');
      const transform = sharp().rotate().resize(320, 320, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 });
      transform.on('error', () => response.destroy());
      body.pipe(transform).pipe(response);
    } else {
      response.status(object.ContentRange ? 206 : 200);
      response.setHeader('Content-Type', object.ContentType || 'application/octet-stream');
      response.setHeader('Accept-Ranges', 'bytes');
      if (object.ContentRange) response.setHeader('Content-Range', object.ContentRange);
      if (object.ContentLength) response.setHeader('Content-Length', object.ContentLength);
      body.pipe(response);
    }
  }
}
