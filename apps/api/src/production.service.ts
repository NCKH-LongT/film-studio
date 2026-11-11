import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { sceneInput, shotInput, sha256 } from '@film/schemas';
import { Db } from './db';
import { StudioService } from './studio.service';

@Injectable()
export class ProductionService {
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService) {}
  async episodes(userId: string, projectId: string) { await this.studio.project(userId, projectId); return this.db.episode.findMany({ where: { projectId }, orderBy: { number: 'asc' }, include: { scenes: { orderBy: { order: 'asc' }, include: { shots: { orderBy: { order: 'asc' } }, links: { include: { asset: true, assetVersion: true } } } }, versions: { orderBy: { versionNo: 'desc' }, take: 5 } } }); }
  async createEpisode(userId: string, projectId: string, b: { number: number; title: string }) { await this.studio.project(userId, projectId, 'EDITOR'); if (!Number.isInteger(b.number) || b.number < 1 || !b.title?.trim()) throw new BadRequestException(); return this.db.episode.create({ data: { projectId, number: b.number, title: b.title.trim() } }); }
  private async episode(userId: string, id: string, min: 'VIEWER'|'EDITOR'|'REVIEWER' = 'VIEWER') { const e = await this.db.episode.findUnique({ where: { id } }); if (!e) throw new NotFoundException(); await this.studio.project(userId, e.projectId, min); return e; }
  private async scene(userId: string, id: string, min: 'VIEWER'|'EDITOR'|'REVIEWER' = 'VIEWER') { const s = await this.db.scene.findUnique({ where: { id }, include: { episode: true } }); if (!s) throw new NotFoundException(); await this.studio.project(userId, s.episode.projectId, min); return s; }
  async createScene(userId: string, episodeId: string, raw: unknown) { await this.episode(userId, episodeId, 'EDITOR'); const x = sceneInput.parse(raw); return this.db.scene.create({ data: { episodeId, stableId: x.stableId, order: x.order, title: x.title, content: x.content as Prisma.InputJsonValue } }); }
  async updateScene(userId: string, sceneId: string, b: { expectedRevision: number; title?: string; content?: Record<string, unknown> }) {
    await this.scene(userId, sceneId, 'EDITOR');
    if (!Number.isInteger(b.expectedRevision)) throw new BadRequestException('expectedRevision required');
    const updated = await this.db.scene.updateMany({ where: { id: sceneId, revision: b.expectedRevision }, data: { ...(b.title ? { title: b.title } : {}), ...(b.content ? { content: b.content as Prisma.InputJsonValue } : {}), revision: { increment: 1 } } });
    if (!updated.count) throw new ConflictException('REVISION_CONFLICT');
    await this.db.shot.updateMany({ where: { sceneId }, data: { status: 'STALE' } });
    return this.db.scene.findUnique({ where: { id: sceneId } });
  }
  async createShot(userId: string, sceneId: string, raw: unknown) { await this.scene(userId, sceneId, 'EDITOR'); const x = shotInput.parse(raw); return this.db.shot.create({ data: { sceneId, stableId: x.stableId, order: x.order, content: x.content as Prisma.InputJsonValue } }); }
  async linkAsset(userId: string, sceneId: string, b: { assetVersionId: string; role: string }) {
    const scene = await this.scene(userId, sceneId, 'EDITOR');
    const v = await this.db.assetVersion.findUnique({ where: { id: b.assetVersionId }, include: { asset: true } });
    if (!v || v.asset.projectId !== scene.episode.projectId) throw new BadRequestException('Invalid asset version');
    return this.db.storyAssetLink.create({ data: { sceneId, assetId: v.assetId, assetVersionId: v.id, role: b.role || 'reference' } });
  }
  async approveEpisode(userId: string, episodeId: string) {
    const episode = await this.episode(userId, episodeId, 'REVIEWER');
    const scenes = await this.db.scene.findMany({ where: { episodeId }, orderBy: { order: 'asc' }, include: { shots: { orderBy: { order: 'asc' } }, links: true } });
    const data = { schemaVersion: '1.0', episodeId, scenes };
    const markdown = scenes.map(s => `## ${s.title}\n${String((s.content as any)?.action || '')}`).join('\n\n');
    const latest = await this.db.scriptVersion.findFirst({ where: { episodeId }, orderBy: { versionNo: 'desc' } });
    return this.db.scriptVersion.create({ data: { episodeId, versionNo: (latest?.versionNo || 0) + 1, markdown, structuredJson: data as Prisma.InputJsonValue, status: 'APPROVED', parentVersionId: latest?.id } });
  }
  async projectState(userId: string, projectId: string) {
    const project = await this.studio.project(userId, projectId);
    const episodes = await this.db.episode.findMany({ where: { projectId }, orderBy: { number: 'desc' }, include: { versions: { where: { status: 'APPROVED' }, orderBy: { versionNo: 'desc' }, take: 1 }, scenes: { orderBy: { updatedAt: 'desc' }, take: 1 } } });
    const pendingReviews = await this.db.importItem.count({ where: { batch: { projectId }, reviewStatus: 'PENDING' } });
    return { projectId, name: project.name, bible: project.bible, currentEpisode: episodes[0]?.number ?? null, lastEditedSceneId: episodes.flatMap(e => e.scenes)[0]?.id ?? null, approvedRevisions: episodes.map(e => ({ episodeId: e.id, revisionId: e.versions[0]?.id ?? null })), pendingReviews };
  }
  async workPacket(userId: string, projectId: string, sceneId: string) {
    await this.studio.project(userId, projectId);
    const scene = await this.db.scene.findUnique({ where: { id: sceneId }, include: { episode: true, links: { include: { asset: true, assetVersion: true } } } });
    if (!scene || scene.episode.projectId !== projectId) throw new NotFoundException();
    const packet = { projectId, episodeId: scene.episodeId, sceneId, revisionId: `${sceneId}:${scene.revision}`, title: scene.title, content: scene.content, relevantAssetCards: scene.links.map(l => ({ assetId: l.assetId, versionId: l.assetVersionId, type: l.asset.type, name: l.asset.name, metadata: l.assetVersion.metadata })) };
    return { ...packet, snapshotHash: sha256(JSON.stringify(packet)) };
  }
  async startSession(userId: string, projectId: string, sceneId: string) {
    const packet = await this.workPacket(userId, projectId, sceneId);
    await this.studio.project(userId, projectId, 'EDITOR');
    return this.db.workSession.create({ data: { projectId, actorUserId: userId, scope: { sceneId }, baseRevision: packet.revisionId, snapshotHash: packet.snapshotHash, expiresAt: new Date(Date.now() + 2 * 3600000) } });
  }
  async submitPatch(userId: string, sessionId: string, b: { baseRevision: string; summary: string; idempotencyKey: string; patch: { op: 'add'|'replace'|'remove'; path: string; value?: unknown }[] }) {
    const session = await this.db.workSession.findUnique({ where: { id: sessionId } }); if (!session || session.actorUserId !== userId) throw new NotFoundException();
    await this.studio.project(userId, session.projectId, 'EDITOR');
    if (session.expiresAt < new Date() || session.baseRevision !== b.baseRevision) throw new ConflictException('SESSION_EXPIRED_OR_REVISION_MISMATCH');
    const sceneId = (session.scope as {sceneId: string}).sceneId; const scene = await this.db.scene.findUnique({ where: { id: sceneId } });
    if (!scene || `${sceneId}:${scene.revision}` !== b.baseRevision) throw new ConflictException('REVISION_CONFLICT');
    if (!b.patch?.length || b.patch.length > 100 || b.patch.some(p => !/^\/(title|content\/[A-Za-z0-9_-]+)$/.test(p.path))) throw new BadRequestException('Patch paths restricted to scene title/content');
    return this.db.scriptChangeProposal.upsert({ where: { workSessionId_idempotencyKey: { workSessionId: sessionId, idempotencyKey: b.idempotencyKey } }, update: {}, create: { workSessionId: sessionId, baseRevision: b.baseRevision, patch: b.patch as Prisma.InputJsonValue, summary: b.summary, idempotencyKey: b.idempotencyKey } });
  }
  async proposals(userId: string, projectId: string) { await this.studio.project(userId, projectId); return this.db.scriptChangeProposal.findMany({ where: { workSession: { projectId } }, include: { workSession: true }, orderBy: { createdAt: 'desc' } }); }
  async reviewProposal(userId: string, proposalId: string, action: 'approve'|'reject') {
    if (action !== 'approve' && action !== 'reject') throw new BadRequestException('Invalid review action');
    const proposal = await this.db.scriptChangeProposal.findUnique({ where: { id: proposalId }, include: { workSession: true } }); if (!proposal) throw new NotFoundException();
    await this.studio.project(userId, proposal.workSession.projectId, 'REVIEWER');
    if (proposal.status !== 'PENDING') throw new ConflictException('Already reviewed');
    if (action === 'reject') return this.db.scriptChangeProposal.update({ where: { id: proposalId }, data: { status: 'REJECTED' } });
    const sceneId = (proposal.workSession.scope as { sceneId: string }).sceneId;
    const scene = await this.db.scene.findUnique({ where: { id: sceneId } }); if (!scene || `${sceneId}:${scene.revision}` !== proposal.baseRevision) throw new ConflictException('REVISION_CONFLICT');
    let title = scene.title; const content = { ...(scene.content as Record<string, unknown>) };
    for (const p of proposal.patch as { op: string; path: string; value?: unknown }[]) {
      if (p.path === '/title') { if (p.op === 'remove') throw new BadRequestException('Title required'); title = String(p.value || ''); }
      else { const key = p.path.split('/')[2]!; if (p.op === 'remove') delete content[key]; else content[key] = p.value; }
    }
    if (!title.trim()) throw new BadRequestException('Title required');
    await this.updateScene(userId, sceneId, { expectedRevision: scene.revision, title, content });
    await this.db.scriptChangeProposal.update({ where: { id: proposalId }, data: { status: 'APPROVED' } });
    return this.approveEpisode(userId, scene.episodeId);
  }
  private async shot(userId: string, shotId: string, min: 'VIEWER'|'EDITOR'|'REVIEWER' = 'VIEWER') {
    const shot = await this.db.shot.findUnique({ where: { id: shotId }, include: { scene: { include: { episode: true } } } });
    if (!shot) throw new NotFoundException();
    await this.studio.project(userId, shot.scene.episode.projectId, min);
    return shot;
  }
  async frames(userId: string, shotId: string) {
    await this.shot(userId, shotId);
    return this.db.shotFrame.findMany({ where: { shotId } });
  }
  async linkFrame(userId: string, shotId: string, role: 'first'|'last', assetVersionId: string) {
    const shot = await this.shot(userId, shotId, 'EDITOR');
    const version = await this.db.assetVersion.findUnique({ where: { id: assetVersionId }, include: { asset: true } });
    if (!version?.storageKey || version.asset.projectId !== shot.scene.episode.projectId) throw new BadRequestException('Approved image version required');
    const frame = await this.db.shotFrame.upsert({ where: { shotId_role: { shotId, role } }, update: { assetVersionId, status: 'READY' }, create: { shotId, role, assetVersionId } });
    const downstream = await this.db.frameDependency.findMany({ where: { fromShotId: shotId } });
    for (const edge of downstream) await this.db.shot.update({ where: { id: edge.toShotId }, data: { status: 'STALE' } });
    return frame;
  }
  async continueFrame(userId: string, fromShotId: string, toShotId: string) {
    const source = await this.shot(userId, fromShotId, 'EDITOR'); const target = await this.shot(userId, toShotId, 'EDITOR');
    if (source.scene.episode.projectId !== target.scene.episode.projectId || fromShotId === toShotId) throw new BadRequestException('Shots must be distinct and in same project');
    const edges = await this.db.frameDependency.findMany({ where: { fromShot: { scene: { episode: { projectId: source.scene.episode.projectId } } } } });
    const adjacency = new Map<string, string[]>(); for (const edge of edges) adjacency.set(edge.fromShotId, [...(adjacency.get(edge.fromShotId)||[]), edge.toShotId]);
    const stack = [toShotId], seen = new Set<string>();
    while (stack.length) { const id = stack.pop()!; if (id === fromShotId) throw new ConflictException('FRAME_DEPENDENCY_CYCLE'); if (seen.has(id)) continue; seen.add(id); stack.push(...(adjacency.get(id)||[])); }
    const sourceFrame = await this.db.shotFrame.findFirst({ where: { shotId: fromShotId, role: { in: ['actual_last','last'] }, status: 'READY' }, orderBy: { role: 'asc' } });
    if (!sourceFrame) throw new BadRequestException('Source shot has no approved last frame');
    await this.db.frameDependency.upsert({ where: { fromShotId_toShotId_sourceRole_targetRole: { fromShotId, toShotId, sourceRole: sourceFrame.role, targetRole: 'first' } }, update: {}, create: { fromShotId, toShotId, sourceRole: sourceFrame.role, targetRole: 'first' } });
    await this.db.shotFrame.upsert({ where: { shotId_role: { shotId: toShotId, role: 'first' } }, update: { assetVersionId: sourceFrame.assetVersionId, status: 'READY' }, create: { shotId: toShotId, role: 'first', assetVersionId: sourceFrame.assetVersionId } });
    await this.db.shot.update({ where: { id: toShotId }, data: { status: 'STALE' } });
    return this.frames(userId, toShotId);
  }
}
