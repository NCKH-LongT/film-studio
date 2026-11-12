import { Body, Controller, Get, Headers, Inject, Param, Post, Put } from '@nestjs/common';
import { ImagePromptCatalogService } from './image-prompt-catalog.service';
import { StudioService } from './studio.service';

@Controller()
export class ImagePromptCatalogController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(ImagePromptCatalogService) private catalog: ImagePromptCatalogService) {}
  private user(auth?: string) { return this.studio.actor(auth).sub; }
  @Get('projects/:id/image-prompts') get(@Headers('authorization') auth: string, @Param('id') id: string) { return this.catalog.get(this.user(auth), id); }
  @Post('projects/:id/image-prompts/mcp-drafts') draftFromMcp(@Headers('authorization') auth: string, @Param('id') id: string, @Body() body: unknown) { return this.catalog.submitDraft(this.user(auth), id, body); }
  @Put('projects/:id/image-prompts') save(@Headers('authorization') auth: string, @Param('id') id: string, @Body() body: unknown) { return this.catalog.save(this.user(auth), id, body); }
  @Post('projects/:id/image-prompts/compose') compose(@Headers('authorization') auth: string, @Param('id') id: string, @Body() body: unknown) { return this.catalog.compose(this.user(auth), id, body); }
  @Post('projects/:id/image-prompts/portrait-workflow') portraitWorkflow(@Headers('authorization') auth: string, @Param('id') id: string, @Body() body: unknown) { return this.catalog.portraitWorkflow(this.user(auth), id, body); }
  @Post('projects/:id/image-prompts/drafts') draft(@Headers('authorization') auth: string, @Param('id') id: string, @Body() body: unknown) { return this.catalog.createDraft(this.user(auth), id, body); }
}
