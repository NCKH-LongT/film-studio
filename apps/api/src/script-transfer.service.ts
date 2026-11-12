import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { scriptRevision, scriptTransferRequest, validateScriptTransfer, type ScriptTransferDocument } from '@film/schemas';
import { Db } from './db';
import { StudioService } from './studio.service';

type Mode = 'merge' | 'override';
type Change = { kind: 'episode' | 'scene' | 'shot'; action: 'add' | 'update'; label: string };

@Injectable()
export class ScriptTransferService {
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService) {}

  private async rows(db: Db | Prisma.TransactionClient, projectId: string) {
    return db.episode.findMany({
      where: { projectId }, orderBy: { number: 'asc' },
      include: { scenes: { orderBy: { order: 'asc' }, include: { shots: { orderBy: { order: 'asc' } } } } },
    });
  }
  private documentEpisodes(rows: Awaited<ReturnType<ScriptTransferService['rows']>>): ScriptTransferDocument['episodes'] {
    return rows.map(episode => ({
      number: episode.number, title: episode.title,
      scenes: episode.scenes.map(scene => ({
        stableId: scene.stableId, order: scene.order, title: scene.title, content: scene.content as Record<string, unknown>,
        shots: scene.shots.map(shot => ({ stableId: shot.stableId, order: shot.order, content: shot.content as Record<string, unknown> })),
      })),
    }));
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
        if (mode === 'override' && (oldScene.title !== scene.title || oldScene.order !== scene.order || !isDeepStrictEqual(oldScene.content, scene.content))) result.push({ kind: 'scene', action: 'update', label: `Tập ${episode.number} / ${scene.stableId}` });
        const currentShots = new Map(oldScene.shots.map(shot => [shot.stableId, shot]));
        for (const shot of scene.shots) {
          const oldShot = currentShots.get(shot.stableId);
          if (!oldShot) result.push({ kind: 'shot', action: 'add', label: `${scene.stableId} / ${shot.stableId}` });
          else if (mode === 'override' && (oldShot.order !== shot.order || !isDeepStrictEqual(oldShot.content, shot.content))) result.push({ kind: 'shot', action: 'update', label: `${scene.stableId} / ${shot.stableId}` });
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
        if (mode === 'override') { targetScene.title = scene.title; targetScene.order = scene.order; targetScene.content = scene.content; }
        for (const shot of scene.shots) {
          const targetShot = targetScene.shots.find(value => value.stableId === shot.stableId);
          if (!targetShot) targetScene.shots.push(structuredClone(shot));
          else if (mode === 'override') { targetShot.order = shot.order; targetShot.content = shot.content; }
        }
      }
    }
    try { validateScriptTransfer({ schemaVersion: '1.0', projectId: '', projectName: '', exportedAt: '', baseRevision: '0'.repeat(64), episodes: result }); }
    catch (error) { throw new BadRequestException(`Kịch bản sau khi nhập không hợp lệ: ${error instanceof Error ? error.message : String(error)}`); }
  }
  async preview(userId: string, projectId: string, raw: unknown) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const { document, mode } = this.input(raw, projectId);
    const current = this.documentEpisodes(await this.rows(this.db, projectId));
    this.validateResult(current, document.episodes, mode);
    const changes = this.changes(current, document.episodes, mode);
    return {
      mode, revisionMatches: document.baseRevision === scriptRevision(current), currentRevision: scriptRevision(current),
      counts: { episodesAdded: changes.filter(x => x.kind === 'episode' && x.action === 'add').length, episodesUpdated: changes.filter(x => x.kind === 'episode' && x.action === 'update').length, scenesAdded: changes.filter(x => x.kind === 'scene' && x.action === 'add').length, scenesUpdated: changes.filter(x => x.kind === 'scene' && x.action === 'update').length, shotsAdded: changes.filter(x => x.kind === 'shot' && x.action === 'add').length, shotsUpdated: changes.filter(x => x.kind === 'shot' && x.action === 'update').length },
      totalChanges: changes.length, changes: changes.slice(0, 40), omittedItemsPreserved: true,
    };
  }
  async import(userId: string, projectId: string, raw: unknown) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const { document, mode } = this.input(raw, projectId);
    try {
      return await this.db.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':script-transfer'}))`;
        const stored = await this.rows(tx, projectId);
        const current = this.documentEpisodes(stored);
        if (document.baseRevision !== scriptRevision(current)) throw new ConflictException('Kịch bản đã thay đổi sau khi xuất tệp; hãy xuất lại rồi nhập bản mới');
        this.validateResult(current, document.episodes, mode);
        const changes = this.changes(current, document.episodes, mode);
        const episodes = new Map(stored.map(episode => [episode.number, episode]));
        const changedSceneIds = new Set<string>();
        const changedShotIds = new Set<string>();
        for (const incomingEpisode of document.episodes) {
          const oldEpisode = episodes.get(incomingEpisode.number);
          const episode = oldEpisode || await tx.episode.create({ data: { projectId, number: incomingEpisode.number, title: incomingEpisode.title } });
          if (oldEpisode && mode === 'override' && oldEpisode.title !== incomingEpisode.title) await tx.episode.update({ where: { id: episode.id }, data: { title: incomingEpisode.title } });
          const scenes = new Map(oldEpisode?.scenes.map(scene => [scene.stableId, scene]) || []);
          for (const incomingScene of incomingEpisode.scenes) {
            const oldScene = scenes.get(incomingScene.stableId);
            const scene = oldScene || await tx.scene.create({ data: { episodeId: episode.id, stableId: incomingScene.stableId, order: incomingScene.order, title: incomingScene.title, content: incomingScene.content as Prisma.InputJsonValue } });
            const shots = new Map(oldScene?.shots.map(shot => [shot.stableId, shot]) || []);
            let shotsChanged = false;
            for (const incomingShot of incomingScene.shots) {
              const oldShot = shots.get(incomingShot.stableId);
              if (!oldShot) {
                await tx.shot.create({ data: { sceneId: scene.id, stableId: incomingShot.stableId, order: incomingShot.order, content: incomingShot.content as Prisma.InputJsonValue } });
                shotsChanged = true;
              } else if (mode === 'override' && (oldShot.order !== incomingShot.order || !isDeepStrictEqual(oldShot.content, incomingShot.content))) {
                await tx.shot.update({ where: { id: oldShot.id }, data: { order: incomingShot.order, content: incomingShot.content as Prisma.InputJsonValue } });
                changedShotIds.add(oldShot.id);
                shotsChanged = true;
              }
            }
            if (oldScene) {
              const sceneChanged = mode === 'override' && (oldScene.title !== incomingScene.title || oldScene.order !== incomingScene.order || !isDeepStrictEqual(oldScene.content, incomingScene.content));
              if (sceneChanged || shotsChanged) {
                await tx.scene.update({ where: { id: scene.id }, data: {
                  ...(sceneChanged ? { title: incomingScene.title, order: incomingScene.order, content: incomingScene.content as Prisma.InputJsonValue } : {}),
                  revision: { increment: 1 },
                } });
                if (sceneChanged) changedSceneIds.add(scene.id);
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
        const episodesAfter = this.documentEpisodes(await this.rows(tx, projectId));
        return { applied: changes.length, mode, revision: scriptRevision(episodesAfter), staleShots: changedShotIds.size };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 120000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('Kịch bản vừa được sửa đồng thời; hãy xem trước lại');
      throw error;
    }
  }
}
