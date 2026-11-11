import { Body, Controller, Get, Headers, Inject, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Readable } from 'node:stream';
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
  @Post('ai/jobs/:id/review') review(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { action: 'approve'|'reject' }) { return this.ai.review(this.user(a), id, b.action); }
  @Get('ai/jobs/:id/image') async media(@Headers('authorization') a: string, @Param('id') id: string, @Res() res: Response) {
    const object = await this.ai.imageObject(this.user(a), id);
    res.setHeader('Content-Type', object.ContentType || 'image/png'); res.setHeader('Cache-Control', 'private, no-store');
    (object.Body as Readable).pipe(res);
  }
}
