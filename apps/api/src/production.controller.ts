import { Body, Controller, Delete, Get, Headers, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { StudioService } from './studio.service';
import { ProductionService } from './production.service';
import { ScriptTransferService } from './script-transfer.service';
import { ShotWorkService } from './shot-work.service';
import { EpisodeResetService } from './episode-reset.service';

@Controller()
export class ProductionController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(ProductionService) private production: ProductionService, @Inject(ScriptTransferService) private scriptTransfer: ScriptTransferService, @Inject(ShotWorkService) private shotWork: ShotWorkService, @Inject(EpisodeResetService) private episodeReset: EpisodeResetService) {}
  private user(a: string) { return this.studio.actor(a).sub; }
  @Get('projects/:id/episodes') episodes(@Headers('authorization') a: string, @Param('id') id: string) { return this.production.episodes(this.user(a), id); }
  @Post('projects/:id/episodes/reset-preview') resetPreview(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.episodeReset.preview(this.user(a), id, b); }
  @Post('projects/:id/episodes/reset') resetEpisodes(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.episodeReset.reset(this.user(a), id, b); }
  @Get('projects/:id/episodes/:episodeId/work') episodeWork(@Headers('authorization') a: string, @Param('id') id: string, @Param('episodeId') episodeId: string) { return this.shotWork.episode(this.user(a), id, episodeId); }
  @Get('shots/:id/work') shotWorkPacket(@Headers('authorization') a: string, @Param('id') id: string) { return this.shotWork.shot(this.user(a), id); }
  @Put('scenes/:id/shots/sync') syncShots(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.shotWork.sync(this.user(a), id, b); }
  @Get('projects/:id/script-transfer') exportScript(@Headers('authorization') a: string, @Param('id') id: string) { return this.scriptTransfer.export(this.user(a), id); }
  @Get('projects/:id/script-assets/preview') previewAssetMapping(@Headers('authorization') a: string, @Param('id') id: string) { return this.scriptTransfer.previewAssetMapping(this.user(a), id); }
  @Post('projects/:id/script-assets/map') applyAssetMapping(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { expectedRevision?: string }) { return this.scriptTransfer.applyAssetMapping(this.user(a), id, b?.expectedRevision || ''); }
  @Post('projects/:id/script-transfer/preview') previewScript(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.scriptTransfer.preview(this.user(a), id, b); }
  @Post('projects/:id/script-transfer') importScript(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.scriptTransfer.import(this.user(a), id, b); }
  @Post('projects/:id/episodes') createEpisode(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { number: number; title: string }) { return this.production.createEpisode(this.user(a), id, b); }
  @Post('episodes/:id/scenes') createScene(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.production.createScene(this.user(a), id, b); }
  @Put('scenes/:id') updateScene(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { expectedRevision: number; title?: string; content?: Record<string, unknown> }) { return this.production.updateScene(this.user(a), id, b); }
  @Post('scenes/:id/shots') createShot(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.production.createShot(this.user(a), id, b); }
  @Post('scenes/:id/shots/import') importShots(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.production.importShots(this.user(a), id, b); }
  @Delete('scenes/:id/shots') deleteSceneShots(@Headers('authorization') a: string, @Param('id') id: string) { return this.production.deleteSceneShots(this.user(a), id); }
  @Post('scenes/:id/assets') linkAsset(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { assetVersionId: string; role: string }) { return this.production.linkAsset(this.user(a), id, b); }
  @Post('episodes/:id/approve') approveEpisode(@Headers('authorization') a: string, @Param('id') id: string) { return this.production.approveEpisode(this.user(a), id); }
  @Post('projects/:id/episodes/approve') approveEpisodes(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { episodeIds: string[] }) { return this.production.approveEpisodes(this.user(a), id, b); }
  @Delete('scenes/:id') deleteScene(@Headers('authorization') a: string, @Param('id') id: string) { return this.production.deleteScene(this.user(a), id); }
  @Delete('shots/:id') deleteShot(@Headers('authorization') a: string, @Param('id') id: string) { return this.production.deleteShot(this.user(a), id); }
  @Put('shots/:id/assets/:linkId') replaceShotImage(@Headers('authorization') a: string, @Param('id') id: string, @Param('linkId') linkId: string, @Body() b: { assetVersionId?: string }) { return this.studio.replaceShotImage(this.user(a), id, linkId, b?.assetVersionId || ''); }
  @Get('projects/:id/state') projectState(@Headers('authorization') a: string, @Param('id') id: string) { return this.production.projectState(this.user(a), id); }
  @Get('projects/:id/work-packet') workPacket(@Headers('authorization') a: string, @Param('id') id: string, @Query('sceneId') sceneId: string) { return this.production.workPacket(this.user(a), id, sceneId); }
  @Post('projects/:id/work-sessions') startSession(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { sceneId: string }) { return this.production.startSession(this.user(a), id, b.sceneId); }
  @Post('work-sessions/:id/patches') submitPatch(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: any) { return this.production.submitPatch(this.user(a), id, b); }
  @Get('projects/:id/proposals') proposals(@Headers('authorization') a: string, @Param('id') id: string) { return this.production.proposals(this.user(a), id); }
  @Post('proposals/:id/review') reviewProposal(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { action: 'approve'|'reject' }) { return this.production.reviewProposal(this.user(a), id, b.action); }
  @Get('shots/:id/frames') frames(@Headers('authorization') a: string, @Param('id') id: string) { return this.production.frames(this.user(a), id); }
  @Post('shots/:id/frames') linkFrame(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { role: 'first'|'last'; assetVersionId: string }) { return this.production.linkFrame(this.user(a), id, b.role, b.assetVersionId); }
  @Post('shots/:id/continue-from/:previousId') continueFrame(@Headers('authorization') a: string, @Param('id') id: string, @Param('previousId') previousId: string) { return this.production.continueFrame(this.user(a), previousId, id); }
}
