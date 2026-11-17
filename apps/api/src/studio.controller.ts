import { BadRequestException, Body, Controller, Delete, Get, Headers, Inject, Param, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { StudioService } from './studio.service';
import { DriveImportService } from './drive-import.service';
import { ProjectDeletionService } from './project-deletion.service';

@Controller()
export class StudioController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(DriveImportService) private drive: DriveImportService, @Inject(ProjectDeletionService) private deletion: ProjectDeletionService) {}
  private user(auth?: string) { return this.studio.actor(auth).sub; }
  private streamImage(res: Response, object: { Body?: unknown; ContentType?: string }, thumbnail: boolean, cacheSeconds: number) {
    const body = object.Body as Readable;
    const fail = (status: number, message: string) => {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) { res.destroy(); return; }
      res.removeHeader('Cache-Control');
      res.status(status).json({ message });
    };
    res.setHeader('Cache-Control', cacheSeconds ? `private, max-age=${cacheSeconds}` : 'private, no-store');
    if (thumbnail && object.ContentType?.startsWith('image/')) {
      res.setHeader('Content-Type', 'image/webp');
      const transform = sharp().rotate().resize(320, 320, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 });
      body.on('error', () => fail(502, 'Không thể đọc ảnh từ kho lưu trữ'));
      transform.on('error', () => fail(422, 'Tệp ảnh không hợp lệ để tạo ảnh thu nhỏ'));
      body.pipe(transform).pipe(res);
    } else {
      res.setHeader('Content-Type', object.ContentType || 'application/octet-stream');
      body.on('error', () => fail(502, 'Không thể đọc ảnh từ kho lưu trữ')).pipe(res);
    }
  }

  @Get('health') health() { return { ok: true, service: 'film-studio-api' }; }
  @Post('auth/login') login(@Body() b: { email: string; password: string; turnstileToken?: string }) { return this.studio.login(b.email, b.password, b.turnstileToken); }
  @Post('auth/refresh') refresh(@Body() b: { refreshToken: string }) { return this.studio.refresh(b.refreshToken); }
  @Post('auth/authorize-mcp') authorizeMcp(@Body() b: { refreshToken: string; turnstileToken?: string }) { return this.studio.authorizeMcp(b.refreshToken, b.turnstileToken); }
  @Post('bridge/pair/start') pairStart(@Headers('authorization') a: string, @Body() b: { workspaceId: string }) { return this.studio.startBridgePair(this.user(a), b.workspaceId); }
  @Post('bridge/pair/complete') pairComplete(@Body() b: { code: string; name: string }) { return this.studio.completeBridgePair(b.code, b.name); }
  @Post('bridge/devices/:id/revoke') revokeBridge(@Headers('authorization') a: string, @Param('id') id: string) { return this.studio.revokeBridge(this.user(a), id); }
  @Get('auth/me') me(@Headers('authorization') a?: string) { return this.studio.me(this.user(a)); }
  @Get('admin/users') users(@Headers('authorization') a?: string) { return this.studio.listUsers(this.user(a)); }
  @Get('admin/users/:id/projects') userProjects(@Headers('authorization') a: string, @Param('id') id: string) { return this.studio.listUserProjects(this.user(a), id); }
  @Post('admin/users') createUser(@Headers('authorization') a: string, @Body() b: { email: string; password: string; role?: 'ADMIN' | 'USER'; workspaceId?: string; workspaceName?: string }) { return this.studio.createUser(this.user(a), b); }
  @Patch('admin/users/:id/role') setUserRole(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { role: 'ADMIN' | 'USER' }) { return this.studio.setUserRole(this.user(a), id, b?.role); }

  @Get('projects') projects(@Headers('authorization') a?: string) { return this.studio.listProjects(this.user(a)); }
  @Post('projects') createProject(@Headers('authorization') a: string, @Body() b: { workspaceId: string; name: string; language?: string; aspectRatio?: string }) { return this.studio.createProject(this.user(a), b.workspaceId, b); }
  @Patch('projects/:id') updateProject(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.studio.updateProject(this.user(a), id, b); }
  @Get('projects/:id') project(@Headers('authorization') a: string, @Param('id') id: string) { return this.studio.getProject(this.user(a), id); }
  @Delete('projects/:id') deleteProject(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { confirmation?: string }) { return this.deletion.deleteProject(this.user(a), id, b?.confirmation || ''); }
  @Put('projects/:id/bible') bible(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.studio.updateBible(this.user(a), id, b); }
  @Get('projects/:id/assets') assets(@Headers('authorization') a: string, @Param('id') id: string) { return this.studio.listAssets(this.user(a), id); }
  @Get('projects/:id/assets/old-versions') oldAssetVersions(@Headers('authorization') a: string, @Param('id') id: string) { return this.studio.oldAssetVersions(this.user(a), id); }
  @Post('projects/:id/assets/prune') pruneOldAssetVersions(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { confirmation?: string }) { return this.studio.pruneOldAssetVersions(this.user(a), id, b?.confirmation || ''); }
  @Get('projects/:id/assets/characters/non-seedream') nonSeedreamCharacters(@Headers('authorization') a: string, @Param('id') id: string) { return this.studio.nonSeedreamCharacterPreview(this.user(a), id); }
  @Post('projects/:id/assets/characters/non-seedream/purge') purgeNonSeedreamCharacters(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { confirmation?: string }) { return this.studio.purgeNonSeedreamCharacters(this.user(a), id, b?.confirmation || ''); }
  @Get('projects/:id/asset-catalog') assetCatalog(@Headers('authorization') a: string, @Param('id') id: string) { return this.studio.assetCatalog(this.user(a), id); }
  @Post('projects/:id/assets') createAsset(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: unknown) { return this.studio.createAsset(this.user(a), id, b); }
  @Get('assets/versions/:id/media') async media(@Headers('authorization') a: string, @Param('id') id: string, @Query('size') size: string, @Res() res: Response) {
    const object = await this.studio.object(this.user(a), id);
    this.streamImage(res, object, size === 'thumb', 300);
  }

  @Get('projects/:id/imports') batches(@Headers('authorization') a: string, @Param('id') id: string) { return this.studio.listBatches(this.user(a), id); }
  @Get('projects/:id/import-status') importStatuses(@Headers('authorization') a: string, @Param('id') id: string) { return this.studio.listBatchStatuses(this.user(a), id); }
  @Post('projects/:id/imports') createBatch(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { sourceType: string; idempotencyKey: string }) { if (b.sourceType === 'drive') throw new BadRequestException('Use drive-imports endpoint'); return this.studio.createBatch(this.user(a), id, b.sourceType, b.idempotencyKey); }
  @Post('projects/:id/drive-imports') driveImport(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { folderUrl: string }) { return this.drive.start(this.user(a), id, b?.folderUrl || ''); }
  @Post('imports/batches/:id/retry') retryDriveImport(@Headers('authorization') a: string, @Param('id') id: string) { return this.drive.retry(this.user(a), id); }
  @Post('projects/:id/import-zip') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1048576 } })) importZip(@Headers('authorization') a: string, @Param('id') id: string, @UploadedFile() file: Express.Multer.File) { return this.studio.importZip(this.user(a), id, file); }
  @Post('projects/:id/generated-images') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1048576 } })) generatedImage(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { catalogCode: string; variant?: string; prompt?: string; description?: string; idempotencyKey: string }, @UploadedFile() file: Express.Multer.File) { return this.studio.importGeneratedImage(this.user(a), id, b, file); }
  @Post('projects/:id/assets/:assetId/replacements') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1048576 } })) assetReplacement(@Headers('authorization') a: string, @Param('id') id: string, @Param('assetId') assetId: string, @Body() b: { replaceVersionId: string; prompt?: string; description?: string; idempotencyKey: string }, @UploadedFile() file: Express.Multer.File) { return this.studio.importAssetReplacement(this.user(a), id, assetId, b, file); }
  @Post('projects/:id/local-image-imports') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1048576 } })) localImage(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { relativePath: string; batchKey: string }, @UploadedFile() file: Express.Multer.File) { return this.studio.importLocalImage(this.user(a), id, b, file); }
  @Post('imports/batches/:id/items') addItem(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: any) { return this.studio.addItem(this.user(a), id, b); }
  @Post('imports/items/:id/upload') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1048576 } })) upload(@Headers('authorization') a: string, @Param('id') id: string, @UploadedFile() file: Express.Multer.File) { return this.studio.uploadItem(this.user(a), id, file); }
  @Get('imports/items/:id/media') async importMedia(@Headers('authorization') a: string, @Param('id') id: string, @Query('size') size: string, @Res() res: Response) {
    const object = await this.studio.importObject(this.user(a), id);
    this.streamImage(res, object, size === 'thumb', 0);
  }
  @Post('imports/items/:id/review') review(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { action: 'approve'|'reject'; supersedeNewer?: boolean }) { if (!['approve','reject'].includes(b?.action) || (b.supersedeNewer !== undefined && typeof b.supersedeNewer !== 'boolean') || (b.supersedeNewer && b.action !== 'approve')) throw new BadRequestException(); return this.studio.reviewItem(this.user(a), id, b.action, b.supersedeNewer === true); }
  @Post('projects/:id/imports/review') reviewItems(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { itemIds: string[]; action: 'approve'|'reject'; supersedeNewer?: boolean }) { return this.studio.reviewItems(this.user(a), id, b); }
  @Delete('projects/:id/imports/batches/:batchId') deleteEmptyFailedBatch(@Headers('authorization') a: string, @Param('id') id: string, @Param('batchId') batchId: string) { return this.studio.deleteEmptyFailedBatch(this.user(a), id, batchId); }
  @Delete('projects/:id/imports/problem-items') deleteProblemImportItems(@Headers('authorization') a: string, @Param('id') id: string, @Body() b: { itemIds: string[] }) { return this.studio.deleteProblemImportItems(this.user(a), id, b); }
  @Delete('imports/items/:id') deleteImportItem(@Headers('authorization') a: string, @Param('id') id: string) { return this.studio.deleteImportItem(this.user(a), id); }
  @Post('imports/batches/:id/review-ready') reviewReady(@Headers('authorization') a: string, @Param('id') id: string) { return this.studio.reviewReadyBatch(this.user(a), id); }
}
