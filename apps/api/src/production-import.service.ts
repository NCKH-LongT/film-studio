import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AssetType, Prisma } from '@prisma/client';
import { z } from 'zod';
import { mapProductionReferences, parseImagePromptCatalog, parseProductionScript, sha256 } from '@film/schemas';
import { Db } from './db';
import { StudioService } from './studio.service';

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
    return { source, episodes: episodes.map(episode => ({ id: episode.id, number: episode.number, title: episode.title, scenes: episode.scenes.map(scene => ({ id: scene.id, number: (scene.content as Record<string, unknown>).sourceSceneNumber, title: scene.title, content: scene.content, shots: scene.shots, references: scene.references.slice().sort((a, b) => a.design.code.localeCompare(b.design.code) || a.fileName.localeCompare(b.fileName)).map(ref => ({ code: ref.design.code, name: ref.design.name, type: ref.design.type, variant: ref.variant, fileName: ref.fileName, role: ref.role, assetVersionId: scene.links.find(link => link.assetVersion.storageKey && (link.assetVersion.metadata as Record<string, unknown>)?.fileName === ref.fileName && link.role === ref.role)?.assetVersionId || null })) })) })) };
  }
  async resolve(userId: string, projectId: string) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const references = await this.db.sceneReference.findMany({ where: { design: { projectId } }, include: { design: true } });
    const assets = await this.db.asset.findMany({ where: { projectId }, include: { versions: { where: { storageKey: { not: null } }, orderBy: { versionNo: 'desc' } } } });
    let linked = 0;
    for (const ref of references) {
      if (ref.role === 'voice') continue;
      const match = assets.flatMap(asset => asset.versions.map(version => ({ asset, version }))).find(({ asset, version }) => {
        const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
        return metadata.fileName === ref.fileName && (asset.logicalId === ref.design.code || metadata.catalogCode === ref.design.code);
      });
      if (!match) continue;
      const existing = await this.db.storyAssetLink.findMany({ where: { sceneId: ref.sceneId, role: ref.role }, include: { assetVersion: { select: { metadata: true } } } });
      if (!existing.some(link => (link.assetVersion.metadata as Record<string, unknown>)?.fileName === ref.fileName)) { await this.db.storyAssetLink.create({ data: { sceneId: ref.sceneId, assetId: match.asset.id, assetVersionId: match.version.id, role: ref.role } }); linked++; }
    }
    const current = await this.map(userId, projectId);
    return { linked, unresolved: current?.episodes.flatMap(episode => episode.scenes.flatMap(scene => scene.references)).filter(ref => ref.role !== 'voice' && !ref.assetVersionId).length || 0 };
  }
}
