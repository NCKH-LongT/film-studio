import { Body, Controller, Get, Headers, Inject, Param, Post } from '@nestjs/common';
import { StudioService } from './studio.service';
import { GenerationService } from './generation.service';

@Controller()
export class GenerationController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(GenerationService) private generations: GenerationService) {}
  private user(a: string) { return this.studio.actor(a).sub; }
  @Post('projects/:id/scenes/:sceneId/suggestions') suggest(@Headers('authorization') a: string, @Param('id') id: string, @Param('sceneId') sceneId: string, @Body() b: any) { return this.generations.createSceneSuggestion(this.user(a), id, sceneId, b); }
  @Get('projects/:id/jobs') jobs(@Headers('authorization') a: string, @Param('id') id: string) { return this.generations.listJobs(this.user(a), id); }
  @Post('jobs/:id/review') review(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { action: 'approve'|'reject' }) { return this.generations.reviewJob(this.user(a), id, b.action); }
}
