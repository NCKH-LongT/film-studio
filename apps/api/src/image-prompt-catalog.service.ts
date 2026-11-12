import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { composeImagePrompt, parseImagePromptCatalog, parseReferenceFileName, sha256, type ImagePromptCatalog } from '@film/schemas';
import { z } from 'zod';
import { Db } from './db';
import { StudioService } from './studio.service';
import { ProductionImportService } from './production-import.service';
import { FirebaseStorageService } from './firebase-storage.service';
import { composeSeedancePortraitWorkflow } from './seedance-portrait-prompt';

type StoredCatalog = ImagePromptCatalog & { revision: number; sourceText: string };
const inputSchema = z.object({ text: z.string().trim().min(1).max(150000), expectedRevision: z.number().int().min(0) }).strict();
const composeSchema = z.object({ code: z.string().regex(/^[CPBF]\d{2}$/i).optional(), scene: z.string().regex(/^\d{1,3}-\d{1,3}$/).optional(), variant: z.string().max(110).optional() }).strict();
function extract(bible: Prisma.JsonValue | null): StoredCatalog | null {
  if (!bible || typeof bible !== 'object' || Array.isArray(bible)) return null;
  const value = (bible as Record<string, unknown>).imagePromptCatalog;
  return value && typeof value === 'object' && !Array.isArray(value) && typeof (value as Record<string, unknown>).revision === 'number' ? value as StoredCatalog : null;
}

@Injectable()
export class ImagePromptCatalogService {
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService, @Inject(ProductionImportService) private productionImport: ProductionImportService, @Inject(FirebaseStorageService) private firebase: FirebaseStorageService) {}
  async submitDraft(userId: string, projectId: string, raw: unknown) {
    const project = await this.studio.project(userId, projectId, 'EDITOR');
    const body = z.object({ text: z.string().min(1).max(150000), idempotencyKey: z.string().min(8).max(160) }).strict().parse(raw);
    let parsed: ImagePromptCatalog;
    try { parsed = parseImagePromptCatalog(body.text); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Bộ prompt không hợp lệ'); }
    const job = await this.db.generationJob.upsert({
      where: { projectId_idempotencyKey: { projectId, idempotencyKey: body.idempotencyKey } }, update: {},
      create: {
        projectId, targetType: 'project', targetId: projectId, provider: 'mcp', model: 'chatgpt-work', workflow: 'image_prompt_catalog',
        input: { baseRevision: extract(project.bible)?.revision || 0, source: 'mcp' },
        result: { text: body.text, title: parsed.title, entryCount: parsed.entries.length, sceneCount: parsed.scenes.length, sha256: sha256(body.text) },
        status: 'READY', estimatedCost: 0, idempotencyKey: body.idempotencyKey,
      },
    });
    const result = job.result as { sha256?: string } | null;
    if (job.workflow !== 'image_prompt_catalog' || job.provider !== 'mcp' || result?.sha256 !== sha256(body.text)) throw new ConflictException('Idempotency key belongs to another draft');
    return job;
  }
  async approveDraft(userId: string, id: string) {
    const job = await this.db.generationJob.findUnique({ where: { id } });
    if (!job || job.workflow !== 'image_prompt_catalog') throw new NotFoundException();
    await this.studio.project(userId, job.projectId, 'REVIEWER');
    const saved = await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${job.projectId + ':image-prompt-catalog'}))`;
      const current = await tx.generationJob.findUnique({ where: { id } });
      if (!current || current.status !== 'READY') throw new ConflictException('Bản nháp đã được duyệt');
      const project = await tx.project.findUnique({ where: { id: job.projectId } });
      if (!project) throw new NotFoundException();
      const baseRevision = (current.input as { baseRevision?: number }).baseRevision;
      const revision = extract(project.bible)?.revision || 0;
      if (baseRevision !== revision) throw new ConflictException('Bộ prompt đã thay đổi; gửi bản nháp mới');
      const text = (current.result as { text?: string } | null)?.text;
      if (typeof text !== 'string') throw new BadRequestException('Bản nháp thiếu nội dung prompt');
      const parsed = parseImagePromptCatalog(text);
      const bible = project.bible && typeof project.bible === 'object' && !Array.isArray(project.bible) ? project.bible as Record<string, unknown> : {};
      const catalog: StoredCatalog = { ...parsed, revision: revision + 1, sourceText: text };
      await tx.project.update({ where: { id: job.projectId }, data: { bible: { ...bible, imagePromptCatalog: catalog } as Prisma.InputJsonValue } });
      await tx.generationJob.update({ where: { id }, data: { status: 'APPROVED' } });
      return { status: 'APPROVED', revision: catalog.revision, entries: catalog.entries.length, scenes: catalog.scenes.length };
    });
    await this.firebase.syncCatalog(job.projectId, (job.result as { text: string }).text);
    try { return { ...saved, mapping: await this.productionImport.resolve(userId, job.projectId) }; }
    catch (error) { return { ...saved, mappingError: error instanceof Error ? error.message : 'Không thể tạo bản đồ ảnh' }; }
  }
  async get(userId: string, projectId: string) {
    const project = await this.studio.project(userId, projectId);
    return extract(project.bible);
  }
  async save(userId: string, projectId: string, raw: unknown) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const body = inputSchema.parse(raw);
    let parsed: ImagePromptCatalog;
    try { parsed = parseImagePromptCatalog(body.text); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Bộ prompt không hợp lệ'); }
    const catalog = await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':image-prompt-catalog'}))`;
      const project = await tx.project.findUnique({ where: { id: projectId } });
      if (!project) throw new NotFoundException();
      const bible = project.bible && typeof project.bible === 'object' && !Array.isArray(project.bible) ? project.bible as Record<string, unknown> : {};
      const previous = extract(project.bible);
      if ((previous?.revision || 0) !== body.expectedRevision) throw new ConflictException('Bộ prompt đã được sửa; tải lại trước khi lưu');
      const catalog: StoredCatalog = { ...parsed, revision: body.expectedRevision + 1, sourceText: body.text };
      await tx.project.update({ where: { id: projectId }, data: { bible: { ...bible, imagePromptCatalog: catalog } as Prisma.InputJsonValue } });
      return catalog;
    });
    await this.firebase.syncCatalog(projectId, body.text);
    try { return { ...catalog, mapping: await this.productionImport.resolve(userId, projectId) }; }
    catch (error) { return { ...catalog, mappingError: error instanceof Error ? error.message : 'Không thể tạo bản đồ ảnh' }; }
  }
  async compose(userId: string, projectId: string, raw: unknown) {
    const catalog = await this.get(userId, projectId);
    if (!catalog) throw new NotFoundException('Chưa có bộ prompt ảnh cho dự án');
    const input = composeSchema.parse(raw);
    let result: ReturnType<typeof composeImagePrompt>;
    try { result = composeImagePrompt(catalog, input); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Không thể ghép prompt'); }
    const assets = result.references.length ? await this.db.asset.findMany({ where: { projectId }, include: { versions: { where: { storageKey: { not: null } }, orderBy: { versionNo: 'desc' } } } }) : [];
    const found = result.references.map(fileName => {
      const match = assets.flatMap(asset => asset.versions.map(version => ({ asset, version }))).find(({ version }) => {
        const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
        return metadata.fileName === fileName;
      });
      if (!match) return null;
      const metadata = match.version.metadata as Record<string, unknown>;
      return { fileName, assetId: match.asset.id, assetVersionId: match.version.id, driveFileId: typeof metadata.driveFileId === 'string' ? metadata.driveFileId : null };
    });
    return { ...result, referenceAssets: found.filter(Boolean), missingReferences: result.references.filter((_, index) => !found[index]) };
  }
  async portraitWorkflow(userId: string, projectId: string, raw: unknown) {
    const catalog = await this.get(userId, projectId);
    if (!catalog) throw new NotFoundException('Chưa có bộ prompt ảnh đã duyệt cho dự án');
    const input = z.object({ code: z.string().regex(/^[CPBF]\d{2}$/i), variant: z.string().max(110).optional() }).strict().parse(raw);
    try { return composeSeedancePortraitWorkflow(catalog, projectId, input.code.toUpperCase(), input.variant); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Không thể tạo prompt chân dung'); }
  }
  async createDraft(userId: string, projectId: string, raw: unknown) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const input = composeSchema.parse(raw);
    if (!input.code || input.scene) throw new BadRequestException('Cần mã ảnh C/P/B/F để tạo item');
    const catalog = await this.get(userId, projectId);
    if (!catalog) throw new NotFoundException('Chưa có bộ prompt ảnh');
    let result: ReturnType<typeof composeImagePrompt>;
    try { result = composeImagePrompt(catalog, input); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Không thể ghép prompt'); }
    if (result.mode !== 'asset') throw new BadRequestException('Cần prompt asset');
    const fileParts = parseReferenceFileName(result.fileName, result.name)!;
    const key = `prompt-${catalog.revision}-${result.code}-${result.variant}`;
    const batch = await this.studio.createBatch(userId, projectId, 'web', key);
    const item = await this.studio.addItem(userId, batch.id, {
      logicalId: result.code, type: result.kind, name: result.name, markdown: result.prompt,
      metadata: { catalogCode: result.code, groupName: result.name, imageName: result.fileName.replace(/\.png$/, ''), fileName: result.fileName, variant: fileParts.variant, versionTag: fileParts.versionTag, promptCatalogRevision: catalog.revision },
      requiresBinary: true
    });
    if (item.reviewStatus !== 'PENDING') throw new ConflictException('Biến thể này đã được duyệt; dùng hậu tố v02 để tạo bản mới');
    return { batchId: batch.id, item };
  }
}
