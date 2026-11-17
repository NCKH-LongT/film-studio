import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { scriptRevision, scriptTransferRequest, validateScriptTransfer, type ScriptTransferDocument } from '@film/schemas';
import { Db } from './db';
import { StudioService } from './studio.service';
import { scriptAssetMatcher, type MappingIssue } from './script-asset-mapping';

type Mode = 'merge' | 'override';
type Change = { kind: 'episode' | 'scene' | 'shot'; action: 'add' | 'update'; label: string };
type MappingWarning = MappingIssue & { sceneId: string; shotId?: string };
function linkDocuments(links: { asset: { logicalId: string }; assetVersionId: string; role: string }[]) {
  const byKey = new Map<string, { logicalId: string; versionId: string; role: string }>();
  for (const link of links) byKey.set(`${link.assetVersionId}:${link.role}`, { logicalId: link.asset.logicalId, versionId: link.assetVersionId, role: link.role });
  return [...byKey.values()].sort((a, b) => a.logicalId.localeCompare(b.logicalId) || a.versionId.localeCompare(b.versionId) || a.role.localeCompare(b.role));
}

@Injectable()
export class ScriptTransferService {
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService) {}

  private async rows(db: Db | Prisma.TransactionClient, projectId: string) {
    return db.episode.findMany({
      where: { projectId }, orderBy: { number: 'asc' },
      include: { scenes: { orderBy: { order: 'asc' }, include: { links: { include: { asset: true } }, shots: { orderBy: { order: 'asc' }, include: { links: { include: { asset: true } } } } } } },
    });
  }
  private documentEpisodes(rows: Awaited<ReturnType<ScriptTransferService['rows']>>): ScriptTransferDocument['episodes'] {
    return rows.map(episode => ({
      number: episode.number, title: episode.title,
      scenes: episode.scenes.map(scene => ({
        stableId: scene.stableId, order: scene.order, title: scene.title, content: scene.content as Record<string, unknown>,
        assets: linkDocuments(scene.links),
        shots: scene.shots.map(shot => ({ stableId: shot.stableId, order: shot.order, content: shot.content as Record<string, unknown>, assets: linkDocuments(shot.links) })),
      })),
    }));
  }
  async revision(projectId: string, db: Db | Prisma.TransactionClient = this.db) {
    return scriptRevision(this.documentEpisodes(await this.rows(db, projectId)));
  }
  async export(userId: string, projectId: string): Promise<ScriptTransferDocument> {
    const project = await this.studio.project(userId, projectId);
    const episodes = this.documentEpisodes(await this.rows(this.db, projectId));
    return { schemaVersion: '1.0', projectId, projectName: project.name, exportedAt: new Date().toISOString(), baseRevision: scriptRevision(episodes), episodes };
  }
  private input(raw: unknown, projectId: string) {
    if ((JSON.stringify(raw)?.length || 0) > 1_900_000) throw new BadRequestException('Tệp kịch bản vượt quá 1,9 MB');
    const parsed = scriptTransferRequest.parse(raw);
    if (parsed.document.projectId !== projectId) throw new BadRequestException('Tệp kịch bản thuộc dự án khác');
    try { validateScriptTransfer(parsed.document); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Tệp kịch bản không hợp lệ'); }
    return parsed;
  }
  private changes(current: ScriptTransferDocument['episodes'], incoming: ScriptTransferDocument['episodes'], mode: Mode): Change[] {
    const result: Change[] = [];
    const currentEpisodes = new Map(current.map(episode => [episode.number, episode]));
    for (const episode of incoming) {
      const oldEpisode = currentEpisodes.get(episode.number);
      if (!oldEpisode) {
        result.push({ kind: 'episode', action: 'add', label: `Tập ${episode.number}: ${episode.title}` });
        for (const scene of episode.scenes) {
          result.push({ kind: 'scene', action: 'add', label: `Tập ${episode.number} / ${scene.stableId}` });
          for (const shot of scene.shots) result.push({ kind: 'shot', action: 'add', label: `${scene.stableId} / ${shot.stableId}` });
        }
        continue;
      }
      if (mode === 'override' && oldEpisode.title !== episode.title) result.push({ kind: 'episode', action: 'update', label: `Tập ${episode.number}: tiêu đề` });
      const currentScenes = new Map(oldEpisode.scenes.map(scene => [scene.stableId, scene]));
      for (const scene of episode.scenes) {
        const oldScene = currentScenes.get(scene.stableId);
        if (!oldScene) {
          result.push({ kind: 'scene', action: 'add', label: `Tập ${episode.number} / ${scene.stableId}` });
          for (const shot of scene.shots) result.push({ kind: 'shot', action: 'add', label: `${scene.stableId} / ${shot.stableId}` });
          continue;
        }
        if (mode === 'override' && (oldScene.title !== scene.title || oldScene.order !== scene.order || !isDeepStrictEqual(oldScene.content, scene.content) || scene.assets !== undefined && !isDeepStrictEqual(oldScene.assets || [], scene.assets))) result.push({ kind: 'scene', action: 'update', label: `Tập ${episode.number} / ${scene.stableId}` });
        const currentShots = new Map(oldScene.shots.map(shot => [shot.stableId, shot]));
        for (const shot of scene.shots) {
          const oldShot = currentShots.get(shot.stableId);
          if (!oldShot) result.push({ kind: 'shot', action: 'add', label: `${scene.stableId} / ${shot.stableId}` });
          else if (mode === 'override' && (oldShot.order !== shot.order || !isDeepStrictEqual(oldShot.content, shot.content) || shot.assets !== undefined && !isDeepStrictEqual(oldShot.assets || [], shot.assets))) result.push({ kind: 'shot', action: 'update', label: `${scene.stableId} / ${shot.stableId}` });
        }
      }
    }
    return result;
  }
  private validateResult(current: ScriptTransferDocument['episodes'], incoming: ScriptTransferDocument['episodes'], mode: Mode) {
    const result = structuredClone(current);
    for (const episode of incoming) {
      const targetEpisode = result.find(value => value.number === episode.number);
      if (!targetEpisode) { result.push(structuredClone(episode)); continue; }
      if (mode === 'override') targetEpisode.title = episode.title;
      for (const scene of episode.scenes) {
        const targetScene = targetEpisode.scenes.find(value => value.stableId === scene.stableId);
        if (!targetScene) { targetEpisode.scenes.push(structuredClone(scene)); continue; }
        if (mode === 'override') { targetScene.title = scene.title; targetScene.order = scene.order; targetScene.content = scene.content; if (scene.assets !== undefined) targetScene.assets = scene.assets; }
        for (const shot of scene.shots) {
          const targetShot = targetScene.shots.find(value => value.stableId === shot.stableId);
          if (!targetShot) targetScene.shots.push(structuredClone(shot));
          else if (mode === 'override') { targetShot.order = shot.order; targetShot.content = shot.content; if (shot.assets !== undefined) targetShot.assets = shot.assets; }
        }
      }
    }
    try { validateScriptTransfer({ schemaVersion: '1.0', projectId: '', projectName: '', exportedAt: '', baseRevision: '0'.repeat(64), episodes: result }); }
    catch (error) { throw new BadRequestException(`Kịch bản sau khi nhập không hợp lệ: ${error instanceof Error ? error.message : String(error)}`); }
  }
  private async assetIds(db: Db | Prisma.TransactionClient, projectId: string, episodes: ScriptTransferDocument['episodes']) {
    const links = episodes.flatMap(episode => episode.scenes.flatMap(scene => [...(scene.assets || []), ...scene.shots.flatMap(shot => shot.assets || [])]));
    const ids = [...new Set(links.map(link => link.versionId))];
    if (!ids.length) return new Map<string, string>();
    const versions = await db.assetVersion.findMany({ where: { id: { in: ids }, asset: { projectId } }, include: { asset: { select: { id: true, logicalId: true } } } });
    const byId = new Map(versions.map(version => [version.id, version.asset]));
    for (const link of links) {
      const asset = byId.get(link.versionId);
      if (!asset || asset.logicalId !== link.logicalId) throw new BadRequestException(`Asset ${link.logicalId}/${link.versionId} không thuộc dự án hoặc không khớp phiên bản`);
    }
    return new Map(versions.map(version => [version.id, version.asset.id]));
  }
  private async mapMissingAssets(db: Db | Prisma.TransactionClient, projectId: string, current: ScriptTransferDocument['episodes'], incoming: ScriptTransferDocument['episodes'], mode: Mode, enabled?: boolean) {
    if (!enabled) return { episodes: incoming, scenesMapped: 0, shotsMapped: 0, warnings: [] as MappingWarning[], shotsWithoutImages: [] as string[] };
    const assets = await db.asset.findMany({ where: { projectId }, include: { versions: { orderBy: { versionNo: 'desc' } } } });
    const match = scriptAssetMatcher(assets);
    const episodes = structuredClone(incoming);
    const currentEpisodes = new Map(current.map(episode => [episode.number, episode]));
    const warnings: MappingWarning[] = [];
    const shotsWithoutImages: string[] = [];
    let scenesMapped = 0, shotsMapped = 0;
    for (const episode of episodes) {
      const oldScenes = new Map(currentEpisodes.get(episode.number)?.scenes.map(scene => [scene.stableId, scene]) || []);
      for (const scene of episode.scenes) {
        const oldScene = oldScenes.get(scene.stableId);
        if ((!oldScene || mode === 'override') && !scene.assets?.length && !oldScene?.assets?.length) {
          const mapped = match(scene.content, true);
          warnings.push(...mapped.issues.map(issue => ({ ...issue, sceneId: scene.stableId })));
          if (mapped.links.length) { scene.assets = mapped.links; scenesMapped++; }
        }
        const sceneLinks = scene.assets?.length ? scene.assets : oldScene?.assets || [];
        const oldShots = new Map(oldScene?.shots.map(shot => [shot.stableId, shot]) || []);
        for (const shot of scene.shots) {
          const oldShot = oldShots.get(shot.stableId);
          if (!(mode === 'merge' && oldShot || shot.assets?.length || oldShot?.assets?.length)) {
            const mapped = match(shot.content);
            warnings.push(...mapped.issues.map(issue => ({ ...issue, sceneId: scene.stableId, shotId: shot.stableId })));
            const links = mapped.hasHints ? mapped.links : sceneLinks;
            if (links.length) { shot.assets = structuredClone(links); shotsMapped++; }
          }
          if (!shot.assets?.length && !oldShot?.assets?.length) shotsWithoutImages.push(`${scene.stableId}/${shot.stableId}`);
        }
      }
    }
    return { episodes, scenesMapped, shotsMapped, warnings, shotsWithoutImages };
  }
  private async setLinks(tx: Prisma.TransactionClient, target: { sceneId?: string; shotId?: string }, links: NonNullable<ScriptTransferDocument['episodes'][number]['scenes'][number]['assets']>, assetIds: Map<string, string>) {
    await tx.storyAssetLink.deleteMany({ where: target });
    if (links.length) await tx.storyAssetLink.createMany({ data: links.map(link => ({ ...target, assetId: assetIds.get(link.versionId)!, assetVersionId: link.versionId, role: link.role })) });
  }
  async preview(userId: string, projectId: string, raw: unknown) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const { document, mode, autoMapAssets } = this.input(raw, projectId);
    const current = this.documentEpisodes(await this.rows(this.db, projectId));
    const mapping = await this.mapMissingAssets(this.db, projectId, current, document.episodes, mode, autoMapAssets);
    await this.assetIds(this.db, projectId, mapping.episodes);
    this.validateResult(current, mapping.episodes, mode);
    const changes = this.changes(current, mapping.episodes, mode);
    return {
      mode, revisionMatches: document.baseRevision === scriptRevision(current), currentRevision: scriptRevision(current),
      counts: { episodesAdded: changes.filter(x => x.kind === 'episode' && x.action === 'add').length, episodesUpdated: changes.filter(x => x.kind === 'episode' && x.action === 'update').length, scenesAdded: changes.filter(x => x.kind === 'scene' && x.action === 'add').length, scenesUpdated: changes.filter(x => x.kind === 'scene' && x.action === 'update').length, shotsAdded: changes.filter(x => x.kind === 'shot' && x.action === 'add').length, shotsUpdated: changes.filter(x => x.kind === 'shot' && x.action === 'update').length },
      totalChanges: changes.length, changes: changes.slice(0, 40), omittedItemsPreserved: true,
      assetMapping: { enabled: !!autoMapAssets, scenesMapped: mapping.scenesMapped, shotsMapped: mapping.shotsMapped, unresolved: mapping.warnings.slice(0, 100), unresolvedCount: mapping.warnings.length, shotsWithoutImages: mapping.shotsWithoutImages.length, shotsWithoutImagesSample: mapping.shotsWithoutImages.slice(0, 100) },
    };
  }
  async previewAssetMapping(userId: string, projectId: string) {
    const document = await this.export(userId, projectId);
    return this.preview(userId, projectId, { document, mode: 'override', autoMapAssets: true });
  }
  async applyAssetMapping(userId: string, projectId: string, expectedRevision: string) {
    const document = await this.export(userId, projectId);
    if (document.baseRevision !== expectedRevision) throw new ConflictException('Kịch bản đã thay đổi; hãy xem trước ánh xạ lại');
    return this.import(userId, projectId, { document, mode: 'override', autoMapAssets: true });
  }
  async import(userId: string, projectId: string, raw: unknown) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const { document, mode, autoMapAssets, approve } = this.input(raw, projectId);
    if (approve) {
      await this.studio.project(userId, projectId, 'REVIEWER');
      if (!document.episodes.length || document.episodes.some(ep => !ep.scenes.length))
        throw new BadRequestException('Chỉ duyệt tập có cảnh và nội dung đã xem');
      if (autoMapAssets) throw new BadRequestException('Ánh xạ ảnh và xem phiên bản trước khi duyệt; không tự đổi ảnh trong lúc duyệt');
    }
    try {
      return await this.db.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':script-transfer'}))`;
        const stored = await this.rows(tx, projectId);
        const current = this.documentEpisodes(stored);
        if (document.baseRevision !== scriptRevision(current)) throw new ConflictException('Kịch bản đã thay đổi sau khi xuất tệp; hãy xuất lại rồi nhập bản mới');
        const mapping = await this.mapMissingAssets(tx, projectId, current, document.episodes, mode, autoMapAssets);
        const incoming = mapping.episodes;
        const assetIds = await this.assetIds(tx, projectId, incoming);
        this.validateResult(current, incoming, mode);
        const changes = this.changes(current, incoming, mode);
        const episodes = new Map(stored.map(episode => [episode.number, episode]));
        const changedSceneIds = new Set<string>();
        const changedShotIds = new Set<string>();
        for (const incomingEpisode of incoming) {
          const oldEpisode = episodes.get(incomingEpisode.number);
          const episode = oldEpisode || await tx.episode.create({ data: { projectId, number: incomingEpisode.number, title: incomingEpisode.title } });
          if (oldEpisode && mode === 'override' && oldEpisode.title !== incomingEpisode.title) await tx.episode.update({ where: { id: episode.id }, data: { title: incomingEpisode.title } });
          const scenes = new Map(oldEpisode?.scenes.map(scene => [scene.stableId, scene]) || []);
          for (const incomingScene of incomingEpisode.scenes) {
            const oldScene = scenes.get(incomingScene.stableId);
            const scene = oldScene || await tx.scene.create({ data: { episodeId: episode.id, stableId: incomingScene.stableId, order: incomingScene.order, title: incomingScene.title, content: incomingScene.content as Prisma.InputJsonValue } });
            const oldSceneLinks = oldScene ? linkDocuments(oldScene.links) : [];
            const sceneLinksChanged = (!oldScene || mode === 'override') && incomingScene.assets !== undefined && !isDeepStrictEqual(oldSceneLinks, incomingScene.assets);
            if (sceneLinksChanged) await this.setLinks(tx, { sceneId: scene.id }, incomingScene.assets!, assetIds);
            const shots = new Map(oldScene?.shots.map(shot => [shot.stableId, shot]) || []);
            let shotsChanged = false;
            for (const incomingShot of incomingScene.shots) {
              const oldShot = shots.get(incomingShot.stableId);
              if (!oldShot) {
                const created = await tx.shot.create({ data: { sceneId: scene.id, stableId: incomingShot.stableId, order: incomingShot.order, content: incomingShot.content as Prisma.InputJsonValue } });
                if (incomingShot.assets?.length) await this.setLinks(tx, { shotId: created.id }, incomingShot.assets, assetIds);
                shotsChanged = true;
              } else if (mode === 'override' && (oldShot.order !== incomingShot.order || !isDeepStrictEqual(oldShot.content, incomingShot.content) || incomingShot.assets !== undefined && !isDeepStrictEqual(linkDocuments(oldShot.links), incomingShot.assets))) {
                await tx.shot.update({ where: { id: oldShot.id }, data: { order: incomingShot.order, content: incomingShot.content as Prisma.InputJsonValue } });
                if (incomingShot.assets !== undefined) await this.setLinks(tx, { shotId: oldShot.id }, incomingShot.assets, assetIds);
                changedShotIds.add(oldShot.id);
                shotsChanged = true;
              }
            }
            if (oldScene) {
              const sceneChanged = mode === 'override' && (oldScene.title !== incomingScene.title || oldScene.order !== incomingScene.order || !isDeepStrictEqual(oldScene.content, incomingScene.content));
              if (sceneChanged || sceneLinksChanged || shotsChanged) {
                await tx.scene.update({ where: { id: scene.id }, data: {
                  ...(sceneChanged ? { title: incomingScene.title, order: incomingScene.order, content: incomingScene.content as Prisma.InputJsonValue } : {}),
                  revision: { increment: 1 },
                } });
                if (sceneChanged || sceneLinksChanged) changedSceneIds.add(scene.id);
              }
            }
          }
        }
        if (changedSceneIds.size) {
          const shots = await tx.shot.findMany({ where: { sceneId: { in: [...changedSceneIds] } }, select: { id: true } });
          for (const shot of shots) changedShotIds.add(shot.id);
        }
        let frontier = [...changedShotIds];
        while (frontier.length) {
          const edges = await tx.frameDependency.findMany({ where: { fromShotId: { in: frontier } }, select: { toShotId: true } });
          frontier = edges.map(edge => edge.toShotId).filter(id => !changedShotIds.has(id));
          for (const id of frontier) changedShotIds.add(id);
        }
        if (changedShotIds.size) {
          const ids = [...changedShotIds];
          await tx.shot.updateMany({ where: { id: { in: ids } }, data: { status: 'STALE', approvedVideoTakeId: null } });
          await tx.shotFrame.updateMany({ where: { shotId: { in: ids }, role: 'actual_last' }, data: { status: 'STALE' } });
        }
        const afterRows = await this.rows(tx, projectId);
        const episodesAfter = this.documentEpisodes(afterRows);
        const approvedVersions: { episodeId: string; number: number; versionId: string; versionNo: number }[] = [];
        if (approve) {
          const reviewed = document.episodes.map(ep => ({ ...ep, scenes: ep.scenes.map(scene => ({ ...scene,
            assets: scene.assets || [], shots: scene.shots.map(shot => ({ ...shot, assets: shot.assets || [] })).sort((a,b) => a.order-b.order),
          })).sort((a,b) => a.order-b.order) })).sort((a,b) => a.number-b.number);
          const actual = episodesAfter.filter(ep => reviewed.some(wanted => wanted.number === ep.number));
          if (!isDeepStrictEqual(actual, reviewed)) throw new ConflictException('Phạm vi duyệt thiếu cảnh/shot hoặc khác nội dung đã xem');
          // Snapshot and approval share the import transaction and revision guard.
          // No window in which a later edit could be approved on the user's behalf.
          for (const ep of afterRows.filter(ep => document.episodes.some(wanted => wanted.number === ep.number))) {
            const scenes = await tx.scene.findMany({ where: { episodeId: ep.id }, orderBy: { order: 'asc' }, include: { shots: { orderBy: { order: 'asc' } }, links: true } });
            const structuredJson = JSON.parse(JSON.stringify({ schemaVersion: '1.0', episodeId: ep.id, scenes }));
            const latest = await tx.scriptVersion.findFirst({ where: { episodeId: ep.id }, orderBy: { versionNo: 'desc' } });
            const version = latest?.status === 'APPROVED' && isDeepStrictEqual(latest.structuredJson, structuredJson) ? latest
              : await tx.scriptVersion.create({ data: { episodeId: ep.id, versionNo: (latest?.versionNo || 0) + 1,
                  markdown: scenes.map(scene => `## ${scene.title}\n${String((scene.content as Record<string, unknown>)?.action || '')}`).join('\n\n'),
                  structuredJson, status: 'APPROVED', parentVersionId: latest?.id } });
            approvedVersions.push({ episodeId: ep.id, number: ep.number, versionId: version.id, versionNo: version.versionNo });
          }
        }
        return { projectId, applied: changes.length, mode, revision: scriptRevision(episodesAfter), staleShots: changedShotIds.size,
          ...(approve ? { status: 'APPROVED', approvedVersions } : {}),
          assetMapping: { enabled: !!autoMapAssets, scenesMapped: mapping.scenesMapped, shotsMapped: mapping.shotsMapped, unresolved: mapping.warnings.slice(0, 100), unresolvedCount: mapping.warnings.length, shotsWithoutImages: mapping.shotsWithoutImages.length, shotsWithoutImagesSample: mapping.shotsWithoutImages.slice(0, 100) } };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 120000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('Kịch bản vừa được sửa đồng thời; hãy xem trước lại');
      throw error;
    }
  }
}
