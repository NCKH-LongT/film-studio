import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AssetType, Prisma } from '@prisma/client';
import { z } from 'zod';
import { filmPlanSchema, mapByteplusReferences, mapProductionReferences, parseImagePromptCatalog, parseProductionScript, sha256 } from '@film/schemas';
import { Db } from './db';
import { StudioService } from './studio.service';
import { pinReferenceToShots } from './production-shot-mapping';

const input = z.object({ scriptText: z.string().min(1).max(150000), imagePromptText: z.string().min(1).max(150000) }).strict();
type Parsed = ReturnType<typeof parseInput>;
function parseInput(raw: unknown) {
  const body = input.parse(raw);
  const script = parseProductionScript(body.scriptText);
  const catalog = parseImagePromptCatalog(body.imagePromptText);
  if (!body.imagePromptText.includes(script.title)) throw new Error('Hai tệp không cùng tên phim');
  const references = mapProductionReferences(script, catalog);
  return { body, script, catalog, references, scriptSha: sha256(body.scriptText), catalogSha: sha256(body.imagePromptText) };
}
function parseSafe(raw: unknown): Parsed {
  try { return parseInput(raw); }
  catch (error) { if (error instanceof z.ZodError) throw error; throw new BadRequestException(error instanceof Error ? error.message : 'Hai tệp không hợp lệ'); }
}
function draftShots(scene: Parsed['script']['episodes'][number]['scenes'][number]) {
  const count = Math.ceil(scene.durationSec / 10);
  const actions = scene.action.split('\n').filter(Boolean);
  return Array.from({ length: count }, (_, index) => {
    const start = Math.floor(index * scene.durationSec / count);
    const end = Math.floor((index + 1) * scene.durationSec / count);
    const actionIndex = Math.min(actions.length - 1, Math.floor(index * actions.length / count));
    return { order: index + 1, durationSec: end - start, startSec: scene.startSec + start, endSec: scene.startSec + end, description: actions[actionIndex] || scene.action, draft: true };
  });
}

@Injectable()
export class ProductionImportService {
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService) {}
  /** Populate the production map for an already approved MCP BytePlus script. Safe to retry. */
  async syncByteplus(userId: string, projectId: string) {
    await this.studio.project(userId, projectId, 'REVIEWER');
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':production-import'}))`;
      if (await tx.productionSource.count({ where: { projectId } })) return { created: false, reason: 'existing-map' };
      const project = await tx.project.findUnique({ where: { id: projectId } });
      if (!project) throw new NotFoundException();
      const bible = project.bible && typeof project.bible === 'object' && !Array.isArray(project.bible) ? project.bible as Record<string, unknown> : {};
      const stored = bible.imagePromptCatalog;
      const catalogText = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>).sourceText : null;
      if (typeof catalogText !== 'string') return { created: false, reason: 'missing-catalog' };
      const job = await tx.generationJob.findFirst({ where: { projectId, workflow: 'film_plan', provider: 'manual', model: 'byteplus-script', status: 'APPROVED' }, orderBy: { createdAt: 'desc' } });
      if (!job) return { created: false, reason: 'missing-approved-script' };
      const plan = filmPlanSchema.parse(job.result);
      if (!plan.rawScript) throw new BadRequestException('Kịch bản đã duyệt không còn văn bản gốc');
      const catalog = parseImagePromptCatalog(catalogText);
      let references: ReturnType<typeof mapByteplusReferences>;
      try { references = mapByteplusReferences(plan, catalog); }
      catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Bộ prompt và kịch bản không khớp'); }
      const episodes = await tx.episode.findMany({ where: { projectId }, include: { scenes: { include: { shots: true } } } });
      const scenes = episodes.flatMap(episode => episode.scenes);
      const byNumber = new Map(scenes.map(scene => [String((scene.content as Record<string, unknown>).sourceSceneNumber || ''), scene]));
      const plannedNumbers = plan.episodes.flatMap(episode => episode.scenes.map(scene => scene.sourceSceneNumber));
      if (plannedNumbers.some(number => !number || !byNumber.has(number))) throw new ConflictException('Cảnh đã duyệt đã thay đổi; không thể tạo bản đồ ảnh');
      const source = await tx.productionSource.create({ data: { projectId, scriptSha: sha256(plan.rawScript), catalogSha: sha256(catalogText), scriptText: plan.rawScript, catalogText } });
      const designs = new Map<string, string>();
      for (const entry of catalog.entries) {
        const design = await tx.referenceDesign.create({ data: { projectId, sourceId: source.id, code: entry.code, name: entry.name, type: entry.kind as AssetType, prompt: entry.body, aspectRatio: entry.aspectRatio } });
        designs.set(entry.code, design.id);
      }
      for (const ref of references) await tx.sceneReference.create({ data: { sceneId: byNumber.get(ref.sceneNumber)!.id, designId: designs.get(ref.code)!, variant: ref.variant, fileName: ref.fileName, role: ref.role } });
      for (const scene of scenes) {
        if (scene.shots.length || (scene.content as Record<string, unknown>).sourceFormat !== 'byteplus') continue;
        const action = String((scene.content as Record<string, unknown>).action || '');
        const beats = action.split('\n').map(line => line.trim()).filter(line => line.startsWith('△'));
        for (const [index, description] of (beats.length ? beats : [action.slice(0, 1000)]).entries()) {
          await tx.shot.create({ data: { sceneId: scene.id, stableId: `${scene.stableId}-SH${String(index + 1).padStart(2, '0')}`, order: index + 1, content: { description, durationSec: 5, draft: true } } });
        }
      }
      await tx.project.update({ where: { id: projectId }, data: { bible: { ...bible, productionSourceId: source.id } as Prisma.InputJsonValue } });
      return { created: true, sourceId: source.id, references: references.length };
    }, { timeout: 30000 });
  }
  async preview(userId: string, projectId: string, raw: unknown) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const parsed = parseSafe(raw);
    return { title: parsed.script.title, part: parsed.script.part, episodes: parsed.script.episodes.length, scenes: parsed.script.episodes.reduce((sum, episode) => sum + episode.scenes.length, 0), durationSec: parsed.script.episodes.reduce((sum, episode) => sum + (episode.durationSec || 0), 0), designs: parsed.catalog.entries.length, plannedReferences: parsed.references.length, scriptSha: parsed.scriptSha, catalogSha: parsed.catalogSha };
  }
  async import(userId: string, projectId: string, raw: unknown) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const parsed = parseSafe(raw);
    const result = await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':production-import'}))`;
      const previous = await tx.productionSource.findUnique({ where: { projectId_scriptSha_catalogSha: { projectId, scriptSha: parsed.scriptSha, catalogSha: parsed.catalogSha } } });
      if (previous) return { sourceId: previous.id, alreadyImported: true };
      if (await tx.episode.count({ where: { projectId } }) || await tx.referenceDesign.count({ where: { projectId } })) throw new ConflictException('Dự án đã có kịch bản hoặc bản đồ ảnh; hãy nhập vào dự án mới để tránh ghi đè');
      const project = await tx.project.findUnique({ where: { id: projectId } });
      if (!project) throw new NotFoundException();
      const source = await tx.productionSource.create({ data: { projectId, scriptSha: parsed.scriptSha, catalogSha: parsed.catalogSha, scriptText: parsed.body.scriptText, catalogText: parsed.body.imagePromptText } });
      const designs = new Map<string, string>();
      for (const entry of parsed.catalog.entries) {
        const design = await tx.referenceDesign.create({ data: { projectId, sourceId: source.id, code: entry.code, name: entry.name, type: entry.kind as AssetType, prompt: entry.body, aspectRatio: entry.aspectRatio } });
        designs.set(entry.code, design.id);
      }
      const byScene = new Map<string, typeof parsed.references>();
      for (const reference of parsed.references) byScene.set(reference.sceneNumber, [...(byScene.get(reference.sceneNumber) || []), reference]);
      for (const episode of parsed.script.episodes) {
        const storedEpisode = await tx.episode.create({ data: { projectId, number: episode.number, title: episode.title } });
        for (const [index, scene] of episode.scenes.entries()) {
          const card = parsed.catalog.scenes.find(item => item.scene === scene.number)!;
          const storedScene = await tx.scene.create({ data: { episodeId: storedEpisode.id, stableId: `EP${String(episode.number).padStart(2, '0')}-SC${String(index + 1).padStart(2, '0')}`, order: index + 1, title: `${scene.number} ${scene.location}`.slice(0, 120), content: { sourceFormat: 'production-script', sourceSceneNumber: scene.number, heading: scene.heading, location: scene.location, timeOfDay: scene.timeOfDay, setting: scene.setting, startSec: scene.startSec, endSec: scene.endSec, durationSec: scene.durationSec, characters: scene.characters, action: scene.action, dialogue: scene.dialogue, imageSceneNote: card.note } } });
          for (const shot of draftShots(scene)) await tx.shot.create({ data: { sceneId: storedScene.id, stableId: `${storedScene.stableId}-SH${String(shot.order).padStart(2, '0')}`, order: shot.order, content: shot } });
          for (const reference of byScene.get(scene.number) || []) await tx.sceneReference.create({ data: { sceneId: storedScene.id, designId: designs.get(reference.code)!, variant: reference.variant, fileName: reference.fileName, role: reference.role } });
        }
      }
      const bible = project.bible && typeof project.bible === 'object' && !Array.isArray(project.bible) ? project.bible as Record<string, unknown> : {};
      const previousCatalog = bible.imagePromptCatalog && typeof bible.imagePromptCatalog === 'object' && !Array.isArray(bible.imagePromptCatalog) ? bible.imagePromptCatalog as Record<string, unknown> : {};
      await tx.project.update({ where: { id: projectId }, data: { name: parsed.script.title, synopsis: parsed.script.outline.slice(0, 5000), targetDurationMin: Math.max(1, Math.ceil(parsed.script.episodes.reduce((sum, episode) => sum + (episode.durationSec || 0), 0) / 60)), aspectRatio: parsed.script.aspectRatio || project.aspectRatio, visualStyle: parsed.catalog.style.slice(0, 500), bible: { ...bible, storyPart: parsed.script.part, characterBios: parsed.script.characterBios, worldRules: parsed.script.worldRules, productionSourceId: source.id, imagePromptCatalog: { ...parsed.catalog, sourceText: parsed.body.imagePromptText, revision: Number(previousCatalog.revision || 0) + 1 } } as Prisma.InputJsonValue } });
      return { sourceId: source.id, alreadyImported: false };
    }, { timeout: 30000 });
    if (!result.alreadyImported) await this.resolve(userId, projectId);
    return { ...result, ...await this.preview(userId, projectId, raw) };
  }
  async map(userId: string, projectId: string) {
    await this.studio.project(userId, projectId);
    const source = await this.db.productionSource.findFirst({ where: { projectId }, orderBy: { createdAt: 'desc' }, select: { id: true, scriptSha: true, catalogSha: true, createdAt: true } });
    if (!source) return null;
    const episodes = await this.db.episode.findMany({
      where: { projectId }, orderBy: { number: 'asc' },
      include: { scenes: { orderBy: { order: 'asc' }, include: {
        shots: { orderBy: { order: 'asc' }, select: { id: true, stableId: true, order: true, content: true } },
        references: { include: { design: { select: { code: true, name: true, type: true } } } },
        links: { select: { assetVersionId: true, role: true, assetVersion: { select: { metadata: true, storageKey: true } } } },
      } } },
    });
    return { source, episodes: episodes.map(episode => ({ id: episode.id, number: episode.number, title: episode.title, scenes: episode.scenes.map(scene => ({ id: scene.id, number: (scene.content as Record<string, unknown>).sourceSceneNumber, title: scene.title, content: scene.content, shots: scene.shots, references: scene.references.slice().sort((a, b) => a.design.code.localeCompare(b.design.code) || a.fileName.localeCompare(b.fileName)).map(ref => ({ id: ref.id, code: ref.design.code, name: ref.design.name, type: ref.design.type, variant: ref.variant, fileName: ref.fileName, role: ref.role, assetVersionId: scene.links.find(link => link.assetVersion.storageKey && (link.assetVersion.metadata as Record<string, unknown>)?.fileName === ref.fileName && link.role === ref.role)?.assetVersionId || null })) })) })) };
  }
  async resolve(userId: string, projectId: string) {
    await this.studio.project(userId, projectId, 'REVIEWER');
    await this.syncByteplus(userId, projectId);
    const references = await this.db.sceneReference.findMany({ where: { design: { projectId } }, include: { design: true } });
    const assets = await this.db.asset.findMany({ where: { projectId }, include: { versions: { where: { storageKey: { not: null } }, orderBy: { versionNo: 'desc' } } } });
    let linked = 0;
    let shotLinks = 0;
    let updated = 0;
    const repinned = new Set<string>();
    for (const asset of assets) {
      const newestByName = new Map<string, string>();
      for (const version of asset.versions) {
        const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
        const name = typeof metadata.fileName === 'string' ? metadata.fileName : typeof metadata.imageName === 'string' ? metadata.imageName : '';
        if (!name) continue;
        const newest = newestByName.get(name);
        if (newest) {
          updated += await this.studio.repinApprovedVersion(userId, projectId, version.id, newest);
          repinned.add(version.id);
        } else newestByName.set(name, version.id);
      }
    }
    for (const ref of references) {
      if (ref.role === 'voice') continue;
      const match = assets.flatMap(asset => asset.versions.map(version => ({ asset, version }))).find(({ asset, version }) => {
        const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
        return metadata.fileName === ref.fileName && (asset.logicalId === ref.design.code || metadata.catalogCode === ref.design.code);
      });
      if (!match) continue;
      const existing = await this.db.storyAssetLink.findMany({ where: { sceneId: ref.sceneId, role: ref.role }, include: { assetVersion: { select: { metadata: true } } } });
      const matching = existing.filter(link => link.assetId === match.asset.id && (link.assetVersion.metadata as Record<string, unknown>)?.fileName === ref.fileName);
      if (!matching.length) { await this.db.storyAssetLink.create({ data: { sceneId: ref.sceneId, assetId: match.asset.id, assetVersionId: match.version.id, role: ref.role } }); linked++; }
      else for (const link of matching) {
        if (link.assetVersionId === match.version.id || repinned.has(link.assetVersionId)) continue;
        updated += await this.studio.repinApprovedVersion(userId, projectId, link.assetVersionId, match.version.id);
        repinned.add(link.assetVersionId);
      }
      shotLinks += await pinReferenceToShots(this.db, ref.sceneId, ref.fileName, ref.role, match.asset.id, match.version.id);
    }
    const current = await this.map(userId, projectId);
    return { linked, shotLinks, updated, unresolved: current?.episodes.flatMap(episode => episode.scenes.flatMap(scene => scene.references)).filter(ref => ref.role !== 'voice' && !ref.assetVersionId).length || 0 };
  }
  async bind(userId: string, projectId: string, referenceId: string, assetVersionId: string, expectedFileName?: string) {
    await this.studio.project(userId, projectId, 'EDITOR');
    if (!assetVersionId) throw new BadRequestException('assetVersionId required');
    const updated = await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':reference-bind'}))`;
      const reference = await tx.sceneReference.findUnique({ where: { id: referenceId }, include: { design: true } });
      const version = await tx.assetVersion.findUnique({ where: { id: assetVersionId }, include: { asset: true } });
      if (!reference || reference.design.projectId !== projectId || !version?.storageKey || version.asset.projectId !== projectId) throw new NotFoundException();
      if (expectedFileName && reference.fileName !== expectedFileName) throw new ConflictException('Tham chiếu đã thay đổi; tải lại bản đồ ảnh');
      const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
      if (reference.role === 'voice' || version.asset.logicalId !== reference.design.code && metadata.catalogCode !== reference.design.code || typeof metadata.fileName !== 'string') throw new BadRequestException('Chọn ảnh đã duyệt đúng mã thiết kế');
      const affected = await tx.sceneReference.findMany({ where: { designId: reference.designId, fileName: reference.fileName, role: reference.role }, select: { sceneId: true } });
      const sceneIds = [...new Set(affected.map(item => item.sceneId))];
      const shots = await tx.shot.findMany({ where: { sceneId: { in: sceneIds } }, select: { id: true, content: true } });
      const changedShots: string[] = [];
      for (const shot of shots) {
        const content = shot.content && typeof shot.content === 'object' && !Array.isArray(shot.content) ? shot.content as Record<string, unknown> : {};
        if (Array.isArray(content.referenceFileNames) && !content.referenceFileNames.includes(reference.fileName)) continue;
        if (Array.isArray(content.referenceFileNames)) await tx.shot.update({ where: { id: shot.id }, data: { content: { ...content, referenceFileNames: content.referenceFileNames.map(file => file === reference.fileName ? metadata.fileName : file) } as Prisma.InputJsonValue } });
        changedShots.push(shot.id);
      }
      const oldLinks = await tx.storyAssetLink.findMany({ where: { role: reference.role, OR: [{ sceneId: { in: sceneIds } }, { shotId: { in: changedShots } }] }, select: { id: true, assetVersion: { select: { metadata: true } } } });
      const oldLinkIds = oldLinks.filter(link => (link.assetVersion.metadata as Record<string, unknown>)?.fileName === reference.fileName).map(link => link.id);
      if (oldLinkIds.length) await tx.storyAssetLink.deleteMany({ where: { id: { in: oldLinkIds } } });
      if (changedShots.length) {
        await tx.shot.updateMany({ where: { id: { in: changedShots } }, data: { status: 'STALE', approvedVideoTakeId: null } });
        await tx.shotFrame.updateMany({ where: { shotId: { in: changedShots }, role: 'actual_last' }, data: { status: 'STALE' } });
      }
      if (sceneIds.length) await tx.scene.updateMany({ where: { id: { in: sceneIds } }, data: { revision: { increment: 1 } } });
      return tx.sceneReference.updateMany({ where: { designId: reference.designId, fileName: reference.fileName, role: reference.role }, data: { fileName: metadata.fileName } });
    });
    return { ...await this.resolve(userId, projectId), updated: updated.count };
  }
}
