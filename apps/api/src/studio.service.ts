import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { AssetType, Prisma, Role, SystemRole } from '@prisma/client';
import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { assetInput, exportManifest, parseAssetDocument, parseImagePromptCatalog, parseReferenceFileName, referenceFileName, projectInput, projectUpdateInput, safeRelativePath, sha256 } from '@film/schemas';
import { compare, hash } from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { Db } from './db';
import { readZip } from './zip';
import { matchDriveCatalogEntry } from './drive-import.helpers';
import { FirebaseStorageService } from './firebase-storage.service';
import { StorageQuotaService } from './storage-quota.service';
import { pinReferenceToShots } from './production-shot-mapping';
import { imageSlot, isVerifiedSeedreamImage, oldImageVersions } from './asset-version-retention';
import { NotificationService } from './notification.service';

type Actor = { sub: string; email: string };
const rank: Record<Role, number> = { VIEWER: 0, REVIEWER: 1, EDITOR: 2, OWNER: 3 };
const primaryAdminEmail = 'truonglongkt2021@gmail.com';

@Injectable()
export class StudioService {
  private s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
  private bucket = process.env.S3_BUCKET || 'film-studio';
  constructor(@Inject(Db) private db: Db, @Inject(FirebaseStorageService) private firebase: FirebaseStorageService, @Inject(StorageQuotaService) private storageQuota: StorageQuotaService, @Inject(NotificationService) private notifications: NotificationService) {}

  private secret() { const s = process.env.JWT_SECRET; if (!s || s.length < 32) throw new Error('JWT_SECRET must have at least 32 characters'); return s; }
  private async requireAdmin(userId: string) {
    const actor = await this.db.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (actor?.role !== 'ADMIN') throw new ForbiddenException('Chỉ admin được quản lý tài khoản');
  }
  async listUsers(userId: string) {
    await this.requireAdmin(userId);
    return this.db.user.findMany({ select: { id: true, email: true, role: true, createdAt: true, memberships: { select: { workspaceId: true, role: true, workspace: { select: { name: true } } } } }, orderBy: { createdAt: 'desc' } });
  }
  async listUserProjects(actorId: string, targetId: string) {
    await this.requireAdmin(actorId);
    const target = await this.db.user.findUnique({ where: { id: targetId }, select: { id: true } });
    if (!target) throw new NotFoundException('Không tìm thấy tài khoản');
    return this.db.project.findMany({
      where: { OR: [{ createdByUserId: targetId }, { workspace: { members: { some: { userId: targetId } } } }] },
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, synopsis: true, genre: true, targetDurationMin: true, language: true, aspectRatio: true, createdAt: true, updatedAt: true, deletingAt: true, createdByUserId: true, workspace: { select: { name: true } }, _count: { select: { episodes: true, assets: true, jobs: true } } }
    });
  }
  async createUser(userId: string, raw: { email?: string; password?: string; role?: SystemRole; workspaceId?: string; workspaceName?: string }) {
    await this.requireAdmin(userId);
    const email = typeof raw?.email === 'string' ? raw.email.trim().toLowerCase() : '';
    const password = typeof raw?.password === 'string' ? raw.password : '';
    const role = raw?.role || 'USER';
    if (email.length > 254 || !/^\S+@\S+\.\S+$/.test(email) || password.length < 10 || password.length > 200 || !['ADMIN', 'USER'].includes(role)) throw new BadRequestException('Cần email hợp lệ, mật khẩu 10–200 ký tự và role ADMIN/USER');
    if (email === primaryAdminEmail && role !== 'ADMIN') throw new BadRequestException('Tài khoản quản trị chính phải có role ADMIN');
    if (await this.db.user.findUnique({ where: { email }, select: { id: true } })) throw new ConflictException('Email đã tồn tại');
    const workspaceId = typeof raw.workspaceId === 'string' ? raw.workspaceId.trim() : '';
    const workspaceName = typeof raw.workspaceName === 'string' ? raw.workspaceName.trim() : '';
    if (workspaceId) await this.member(userId, workspaceId, 'OWNER');
    else if (!workspaceName || workspaceName.length > 120) throw new BadRequestException('Cần tên workspace mới');
    try {
      const created = await this.db.user.create({ data: { email, role, passwordHash: await hash(password, 12), memberships: { create: workspaceId ? { workspaceId, role: 'EDITOR' } : { role: 'OWNER', workspace: { create: { name: workspaceName! } } } } }, select: { id: true, email: true, role: true, createdAt: true, memberships: { select: { workspaceId: true, role: true, workspace: { select: { name: true } } } } } });
      return created;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Email đã tồn tại');
      throw error;
    }
  }
  async setUserRole(userId: string, targetId: string, role: SystemRole) {
    await this.requireAdmin(userId);
    if (!['ADMIN', 'USER'].includes(role)) throw new BadRequestException('Role không hợp lệ');
    const target = await this.db.user.findUnique({ where: { id: targetId }, select: { email: true } });
    if (!target) throw new NotFoundException('Không tìm thấy tài khoản');
    if (role === 'USER' && (targetId === userId || target.email.toLowerCase() === primaryAdminEmail)) throw new BadRequestException('Không thể hạ quyền tài khoản admin đang dùng hoặc tài khoản quản trị chính');
    return this.db.user.update({ where: { id: targetId }, data: { role }, select: { id: true, email: true, role: true } });
  }
  async login(email: string, password: string, turnstileToken?: string) {
    await this.verifyTurnstile(turnstileToken);
    const user = await this.db.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (!user || !(await compare(password, user.passwordHash))) throw new UnauthorizedException('Invalid credentials');
    return this.tokens(user.id, user.email);
  }
  private async verifyTurnstile(turnstileToken?: string, expectedAction?: string) {
    if (process.env.CAPTCHA_ENABLED === 'true') {
      if (!process.env.TURNSTILE_SECRET_KEY) throw new UnauthorizedException('Cloudflare CAPTCHA chưa được cấu hình');
      if (!turnstileToken || turnstileToken.length > 2048) throw new UnauthorizedException('Cloudflare verification required');
      let verified: { success?: boolean; hostname?: string; action?: string };
      try {
        const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: turnstileToken }), signal: AbortSignal.timeout(10000) });
        verified = await response.json();
      } catch { throw new UnauthorizedException('Cloudflare verification unavailable'); }
      const expectedHostname = new URL(process.env.FRONTEND_URL || 'http://localhost:43180').hostname;
      if (!verified.success || verified.hostname !== expectedHostname || (expectedAction && verified.action !== expectedAction)) throw new UnauthorizedException('Cloudflare verification failed');
    }
  }
  async refresh(token: string) {
    const key = sha256(token);
    const existing = await this.db.refreshToken.findUnique({ where: { hash: key }, include: { user: true } });
    if (!existing || existing.revokedAt || existing.expiresAt < new Date()) throw new UnauthorizedException('Invalid refresh token');
    await this.db.refreshToken.update({ where: { id: existing.id }, data: { revokedAt: new Date() } });
    return this.tokens(existing.userId, existing.user.email);
  }
  async authorizeMcp(refreshToken: string, turnstileToken?: string) {
    await this.verifyTurnstile(turnstileToken, 'mcp_oauth');
    const existing = await this.db.refreshToken.findUnique({ where: { hash: sha256(refreshToken) }, include: { user: true } });
    if (!existing || existing.revokedAt || existing.expiresAt < new Date()) throw new UnauthorizedException('Invalid refresh token');
    const updated = await this.db.refreshToken.updateMany({ where: { id: existing.id, revokedAt: null, expiresAt: { gt: new Date() } }, data: { revokedAt: new Date() } });
    if (updated.count !== 1) throw new UnauthorizedException('Invalid refresh token');
    const [web, mcp] = await Promise.all([this.tokens(existing.userId, existing.user.email), this.tokens(existing.userId, existing.user.email)]);
    return { web, mcp };
  }
  private async tokens(userId: string, email: string) {
    const accessToken = jwt.sign({ sub: userId, email }, this.secret(), { expiresIn: '15m' });
    const refreshToken = randomBytes(40).toString('base64url');
    await this.db.refreshToken.create({ data: { userId, hash: sha256(refreshToken), expiresAt: new Date(Date.now() + 30 * 86400000) } });
    return { accessToken, refreshToken };
  }
  actor(header?: string): Actor { try { return jwt.verify((header || '').replace(/^Bearer /, ''), this.secret()) as Actor; } catch { throw new UnauthorizedException(); } }
  async member(userId: string, workspaceId: string, min: Role = 'VIEWER') {
    const m = await this.db.workspaceMember.findUnique({ where: { userId_workspaceId: { userId, workspaceId } } });
    if ((!m || rank[m.role] < rank[min]) && min === 'VIEWER') {
      const actor = await this.db.user.findUnique({ where: { id: userId }, select: { role: true } });
      if (actor?.role === 'ADMIN') return { userId, workspaceId, role: 'VIEWER' as Role };
    }
    if (!m || rank[m.role] < rank[min]) throw new ForbiddenException();
    return m;
  }
  async project(userId: string, projectId: string, min: Role = 'VIEWER') {
    const project = await this.db.project.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundException('Project not found');
    await this.member(userId, project.workspaceId, min);
    if (project.deletingAt) throw new ConflictException('Dự án đang xóa; hãy thử lại thao tác xóa từ Dashboard');
    return project;
  }
  async me(userId: string) { return this.db.user.findUnique({ where: { id: userId }, select: { id: true, email: true, role: true, memberships: { include: { workspace: true } } } }); }
  async listProjects(userId: string) { const actor = await this.db.user.findUnique({ where: { id: userId }, select: { role: true } }); return this.db.project.findMany({ where: actor?.role === 'ADMIN' ? {} : { workspace: { members: { some: { userId } } } }, orderBy: { updatedAt: 'desc' } }); }
  async createProject(userId: string, workspaceId: string, raw: unknown) {
    await this.member(userId, workspaceId, 'EDITOR');
    const input = projectInput.parse(raw);
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId + ':projects'}))`;
      const quota = await tx.userQuota.findUnique({ where: { userId } });
      if (quota?.maxProjects !== null && quota?.maxProjects !== undefined && await tx.project.count({ where: { createdByUserId: userId } }) >= quota.maxProjects) throw new ConflictException('Đã đạt giới hạn tạo dự án');
      return tx.project.create({ data: { workspaceId, createdByUserId: userId, ...input } });
    });
  }
  async updateProject(userId: string, id: string, raw: unknown) { await this.project(userId, id, 'EDITOR'); const input = projectUpdateInput.parse(raw); return this.db.project.update({ where: { id }, data: input }); }
  async getProject(userId: string, id: string) { await this.project(userId, id); return this.db.project.findUnique({ where: { id }, include: { episodes: { orderBy: { number: 'asc' } }, _count: { select: { assets: true, imports: true, jobs: true } } } }); }
  async updateBible(userId: string, id: string, bible: unknown) { await this.project(userId, id, 'EDITOR'); return this.db.project.update({ where: { id }, data: { bible: bible as Prisma.InputJsonValue } }); }

  async listAssets(userId: string, projectId: string) {
    await this.project(userId, projectId);
    const episodeSelect = { number: true, title: true } as const;
    const assets = await this.db.asset.findMany({
      where: { projectId }, orderBy: { createdAt: 'desc' },
      include: { versions: {
        orderBy: { versionNo: 'desc' },
        include: { links: { select: {
          scene: { select: { episode: { select: episodeSelect } } },
          shot: { select: { scene: { select: { episode: { select: episodeSelect } } } } }
        } } }
      } }
    });
    const versionIds = assets.flatMap(asset => asset.versions.map(version => version.id));
    const frames = versionIds.length ? await this.db.shotFrame.findMany({
      where: { assetVersionId: { in: versionIds } },
      select: { assetVersionId: true, shot: { select: { scene: { select: { episode: { select: episodeSelect } } } } } }
    }) : [];
    const frameEpisodes = new Map<string, { number: number; title: string }[]>();
    for (const frame of frames) {
      if (!frame.assetVersionId) continue;
      const list = frameEpisodes.get(frame.assetVersionId) || [];
      list.push(frame.shot.scene.episode);
      frameEpisodes.set(frame.assetVersionId, list);
    }
    return assets.map(asset => ({ ...asset, versions: asset.versions.map(version => {
      const episodes = new Map<number, { number: number; title: string }>();
      for (const link of version.links) {
        const episode = link.scene?.episode || link.shot?.scene.episode;
        if (episode) episodes.set(episode.number, { number: episode.number, title: episode.title });
      }
      for (const episode of frameEpisodes.get(version.id) || []) {
        episodes.set(episode.number, { number: episode.number, title: episode.title });
      }
      const { links: _links, ...rest } = version;
      return { ...rest, episodes: [...episodes.values()].sort((a, b) => a.number - b.number) };
    }) }));
  }
  async assetCatalog(userId: string, projectId: string) {
    const project = await this.project(userId, projectId);
    const assets = await this.listAssets(userId, projectId);
    return {
      schemaVersion: '1.0', projectId, projectName: project.name, exportedAt: new Date().toISOString(),
      assets: assets.map(asset => {
        const slots = new Set<string>();
        const versions = asset.versions.filter(version => {
          if (!version.storageKey) return false;
          const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
          const slot = String(metadata.fileName || metadata.imageName || `version-${version.versionNo}`);
          if (slots.has(slot)) return false;
          slots.add(slot); return true;
        });
        return { id: asset.id, logicalId: asset.logicalId, type: asset.type, name: asset.name, description: asset.description,
          masterVersionId: versions.some(version => version.id === asset.masterVersionId) ? asset.masterVersionId : null,
          versions: versions.map(version => ({ versionId: version.id, versionNo: version.versionNo, sourceItemId: version.sourceItemId, sha256: version.sha256, mediaPath: `/api/studio/assets/versions/${version.id}/media`, metadata: version.metadata, markdown: version.markdown, episodes: version.episodes })) };
      }),
    };
  }
  async oldAssetVersions(userId: string, projectId: string) {
    await this.project(userId, projectId, 'OWNER');
    const versions = await this.db.assetVersion.findMany({ where: { asset: { projectId, type: 'CHARACTER' }, storageKey: { not: null } }, select: { id: true, assetId: true, versionNo: true, storageKey: true, metadata: true } });
    const plan = oldImageVersions(versions);
    const pendingCleanup = await this.db.auditLog.count({ where: { action: 'ASSET_MEDIA_CLEANUP_FAILED', AND: [{ details: { path: ['projectId'], equals: projectId } }, { details: { path: ['assetType'], equals: 'CHARACTER' } }] } });
    return { currentImages: plan.current.length, oldImages: plan.old.length, pendingCleanup };
  }
  private async characterSeedreamPlan(projectId: string) {
    const versions = await this.db.assetVersion.findMany({
      where: { asset: { projectId, type: 'CHARACTER' }, storageKey: { not: null } },
      select: { id: true, assetId: true, versionNo: true, storageKey: true, metadata: true, sourceKind: true, sourceItemId: true, asset: { select: { name: true, logicalId: true } } }
    });
    const jobIds = [...new Set(versions.map(version => {
      const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
      return typeof metadata.generationJobId === 'string' ? metadata.generationJobId : null;
    }).filter((id): id is string => !!id))];
    const jobs = jobIds.length ? await this.db.generationJob.findMany({ where: { id: { in: jobIds }, projectId }, select: { id: true, provider: true, workflow: true, model: true, result: true } }) : [];
    const byJobId = new Map(jobs.map(job => [job.id, job]));
    const keep = versions.filter(version => {
      const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
      return isVerifiedSeedreamImage(version, byJobId.get(String(metadata.generationJobId || '')));
    });
    const keepBySlot = new Map<string, typeof keep[number]>();
    for (const version of [...keep].sort((a, b) => b.versionNo - a.versionNo)) {
      const key = `${version.assetId}:${imageSlot(version)}`;
      if (!keepBySlot.has(key)) keepBySlot.set(key, version);
    }
    const keepIds = new Set(keep.map(version => version.id));
    const remove = versions.filter(version => !keepIds.has(version.id)).map(version => ({ version, replacement: keepBySlot.get(`${version.assetId}:${imageSlot(version)}`) || null }));
    return { keep, remove };
  }
  async nonSeedreamCharacterPreview(userId: string, projectId: string) {
    const project = await this.project(userId, projectId, 'OWNER');
    const plan = await this.characterSeedreamPlan(projectId);
    const ids = plan.remove.map(item => item.version.id);
    const [links, frames] = ids.length ? await Promise.all([
      this.db.storyAssetLink.findMany({ where: { assetVersionId: { in: ids } }, select: { assetVersionId: true } }),
      this.db.shotFrame.findMany({ where: { assetVersionId: { in: ids } }, select: { assetVersionId: true } })
    ]) : [[], []];
    const linkedIds = new Set([...links, ...frames].map(item => item.assetVersionId));
    const grouped = new Map<string, { assetId: string; name: string; logicalId: string; keep: number; remove: number; unlinkedReferences: number }>();
    for (const version of plan.keep) {
      const group = grouped.get(version.assetId) || { assetId: version.assetId, name: version.asset.name, logicalId: version.asset.logicalId, keep: 0, remove: 0, unlinkedReferences: 0 };
      group.keep++;
      grouped.set(version.assetId, group);
    }
    for (const item of plan.remove) {
      const version = item.version;
      const group = grouped.get(version.assetId) || { assetId: version.assetId, name: version.asset.name, logicalId: version.asset.logicalId, keep: 0, remove: 0, unlinkedReferences: 0 };
      group.remove++;
      if (!item.replacement && linkedIds.has(version.id)) group.unlinkedReferences++;
      grouped.set(version.assetId, group);
    }
    return { projectName: project.name, keep: plan.keep.length, remove: plan.remove.length, affectedAssets: [...grouped.values()].filter(group => group.remove), referencesWithoutSameImage: [...grouped.values()].reduce((sum, group) => sum + group.unlinkedReferences, 0) };
  }
  async pruneOldAssetVersions(userId: string, projectId: string, confirmation: string) {
    return this.pruneVersionTargets(userId, projectId, confirmation, 'old');
  }
  async purgeNonSeedreamCharacters(userId: string, projectId: string, confirmation: string) {
    return this.pruneVersionTargets(userId, projectId, confirmation, 'characters');
  }
  private async pruneVersionTargets(userId: string, projectId: string, confirmation: string, mode: 'old' | 'characters') {
    const project = await this.project(userId, projectId, 'OWNER');
    if (confirmation !== project.name) throw new BadRequestException('Nhập đúng tên dự án để xác nhận xóa vĩnh viễn ảnh cũ');
    if (await this.db.generationJob.count({ where: { projectId, status: { in: ['QUEUED', 'PROCESSING'] } } })) throw new ConflictException('Dự án còn job tạo nội dung đang chạy; thử lại khi job kết thúc');
    if (await this.db.importBatch.count({ where: { projectId, sourceType: 'drive', status: { in: ['QUEUED', 'PROCESSING'] } } })) throw new ConflictException('Dự án còn batch Drive đang tải ảnh; thử lại khi nhập xong');
    const versions = await this.db.assetVersion.findMany({ where: { asset: { projectId, type: 'CHARACTER' }, storageKey: { not: null } }, select: { id: true, assetId: true, versionNo: true, storageKey: true, metadata: true, sourceItemId: true } });
    const characterPlan = mode === 'characters' ? await this.characterSeedreamPlan(projectId) : null;
    const oldPlan = mode === 'old' ? oldImageVersions(versions) : null;
    const targets = mode === 'characters' ? characterPlan!.remove.slice(0, 20) : oldPlan!.old;
    let removed = 0, mediaDeleted = 0;
    const cleanupErrors: string[] = [];
    for (const { version, replacement } of targets) {
      const staleTakeKeys: { id: string; key: string }[] = [];
      const changed = await this.db.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':asset-prune'}))`;
        if (await tx.generationJob.count({ where: { projectId, status: { in: ['QUEUED', 'PROCESSING'] } } }) || await tx.importBatch.count({ where: { projectId, sourceType: 'drive', status: { in: ['QUEUED', 'PROCESSING'] } } })) throw new ConflictException('Dự án có tác vụ mới đang chạy; tải lại trước khi dọn ảnh');
        const current = await tx.assetVersion.findUnique({ where: { id: version.id }, select: { id: true, assetId: true, storageKey: true, asset: { select: { type: true } } } });
        const target = replacement ? await tx.assetVersion.findUnique({ where: { id: replacement.id }, select: { id: true, assetId: true, storageKey: true } }) : null;
        if (!current?.storageKey || current.asset.type !== 'CHARACTER' || replacement && (!target?.storageKey || current.assetId !== target.assetId)) return false;
        if (mode === 'old') {
          const activeVersions = await tx.assetVersion.findMany({ where: { assetId: version.assetId, storageKey: { not: null } }, select: { id: true, assetId: true, versionNo: true, storageKey: true, metadata: true } });
          const stillOld = oldImageVersions(activeVersions).old.find(item => item.version.id === version.id);
          if (stillOld?.replacement.id !== replacement?.id) return false;
        } else {
          const source = await tx.assetVersion.findUnique({ where: { id: version.id }, select: { sourceKind: true, metadata: true, storageKey: true } });
          const metadata = source?.metadata && typeof source.metadata === 'object' && !Array.isArray(source.metadata) ? source.metadata as Record<string, unknown> : {};
          const job = typeof metadata.generationJobId === 'string' ? await tx.generationJob.findFirst({ where: { id: metadata.generationJobId, projectId }, select: { provider: true, model: true, workflow: true, result: true } }) : null;
          if (source && isVerifiedSeedreamImage(source, job)) return false;
          if (replacement) {
            const targetSource = await tx.assetVersion.findUnique({ where: { id: replacement.id }, select: { sourceKind: true, metadata: true, storageKey: true } });
            const targetMetadata = targetSource?.metadata && typeof targetSource.metadata === 'object' && !Array.isArray(targetSource.metadata) ? targetSource.metadata as Record<string, unknown> : {};
            const targetJob = typeof targetMetadata.generationJobId === 'string' ? await tx.generationJob.findFirst({ where: { id: targetMetadata.generationJobId, projectId }, select: { provider: true, model: true, workflow: true, result: true } }) : null;
            if (!targetSource || !isVerifiedSeedreamImage(targetSource, targetJob)) return false;
          }
        }
        const links = await tx.storyAssetLink.findMany({ where: { assetVersionId: version.id }, select: { sceneId: true, shot: { select: { sceneId: true } } } });
        const frames = await tx.shotFrame.findMany({ where: { assetVersionId: version.id }, select: { shot: { select: { sceneId: true } } } });
        if (replacement) await this.repointVersion(tx, version.assetId, version.id, replacement.id, staleTakeKeys);
        else await this.unlinkVersion(tx, version.id, staleTakeKeys);
        const sceneIds = [...new Set([...links.map(link => link.sceneId || link.shot?.sceneId), ...frames.map(frame => frame.shot.sceneId)].filter((id): id is string => !!id))];
        if (sceneIds.length) await tx.scene.updateMany({ where: { id: { in: sceneIds } }, data: { revision: { increment: 1 } } });
        if (replacement) await tx.shotFrame.updateMany({ where: { assetVersionId: version.id }, data: { assetVersionId: replacement.id, status: 'STALE' } });
        const fallbackId = replacement?.id || characterPlan?.keep.filter(item => item.assetId === version.assetId).sort((a, b) => b.versionNo - a.versionNo)[0]?.id || null;
        await tx.asset.updateMany({ where: { id: version.assetId, masterVersionId: version.id }, data: { masterVersionId: fallbackId } });
        if (version.sourceItemId) await tx.importItem.updateMany({ where: { id: version.sourceItemId, storageKey: current.storageKey }, data: { storageKey: null, mediaState: 'NONE' } });
        await tx.assetVersion.delete({ where: { id: version.id } });
        return true;
      }, { timeout: 30000 });
      if (!changed) continue;
      removed++;
      await this.cleanupStaleTakes(staleTakeKeys);
      const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
      const firebasePath = typeof metadata.firebasePath === 'string' ? metadata.firebasePath : null;
      let bytes = 0;
      try {
        if (version.storageKey && !await this.db.assetVersion.count({ where: { storageKey: version.storageKey } }) && !await this.db.importItem.count({ where: { storageKey: version.storageKey } })) {
          const head = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: version.storageKey })).catch(error => {
            if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
            throw error;
          });
          bytes = head?.ContentLength || 0;
          await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: version.storageKey }));
          mediaDeleted++;
          if (firebasePath) await this.firebase.deleteImage(projectId, firebasePath, version.sourceItemId);
          if (bytes) await this.storageQuota.release(projectId, bytes * (firebasePath ? 2 : 1));
        }
      } catch (error) {
        cleanupErrors.push(version.id);
        await this.db.auditLog.create({ data: { workspaceId: project.workspaceId, actorId: userId, action: 'ASSET_MEDIA_CLEANUP_FAILED', targetId: version.id, details: { projectId, assetType: 'CHARACTER', storageKey: version.storageKey, firebasePath, sourceItemId: version.sourceItemId, bytes, error: error instanceof Error ? error.message : String(error) } } });
      }
    }
    const pending = await this.db.auditLog.findMany({ where: { action: 'ASSET_MEDIA_CLEANUP_FAILED', AND: [{ details: { path: ['projectId'], equals: projectId } }, { details: { path: ['assetType'], equals: 'CHARACTER' } }] } });
    for (const audit of pending) {
      const details = audit.details && typeof audit.details === 'object' && !Array.isArray(audit.details) ? audit.details as Record<string, unknown> : {};
      const key = typeof details.storageKey === 'string' ? details.storageKey : null;
      const path = typeof details.firebasePath === 'string' ? details.firebasePath : null;
      try {
        if (key && !await this.db.assetVersion.count({ where: { storageKey: key } }) && !await this.db.importItem.count({ where: { storageKey: key } })) {
          await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
          if (path) await this.firebase.deleteImage(projectId, path, typeof details.sourceItemId === 'string' ? details.sourceItemId : null);
          if (typeof details.bytes === 'number' && details.bytes > 0) await this.storageQuota.release(projectId, details.bytes * (path ? 2 : 1));
          await this.db.auditLog.delete({ where: { id: audit.id } });
          const errorIndex = cleanupErrors.indexOf(audit.targetId || '');
          if (errorIndex >= 0) cleanupErrors.splice(errorIndex, 1);
        }
      } catch {
        if (audit.targetId && !cleanupErrors.includes(audit.targetId)) cleanupErrors.push(audit.targetId);
      }
    }
    return { removed, mediaDeleted, currentImages: mode === 'old' ? oldPlan!.current.length : characterPlan!.keep.length, remaining: mode === 'characters' ? (await this.characterSeedreamPlan(projectId)).remove.length : 0, cleanupErrors };
  }
  async createAsset(userId: string, projectId: string, raw: unknown) {
    await this.project(userId, projectId, 'EDITOR'); const x = assetInput.parse(raw);
    return this.db.asset.create({ data: { projectId, logicalId: x.logicalId, type: x.type as AssetType, name: x.name, description: x.description, versions: { create: { versionNo: 1, metadata: x.metadata as Prisma.InputJsonValue, sha256: sha256(JSON.stringify(x)), sourceKind: 'manual' } } }, include: { versions: true } });
  }

  async createBatch(userId: string, projectId: string, sourceType: string, idempotencyKey: string) {
    await this.project(userId, projectId, 'EDITOR');
    if (!['web','bridge','mcp','ai','drive'].includes(sourceType) || !idempotencyKey || idempotencyKey.length < 8) throw new BadRequestException('Invalid batch');
    return this.db.importBatch.upsert({ where: { projectId_sourceType_idempotencyKey: { projectId, sourceType, idempotencyKey } }, update: {}, create: { projectId, sourceType, idempotencyKey } });
  }
  async listBatches(userId: string, projectId: string) { await this.project(userId, projectId); return this.db.importBatch.findMany({ where: { projectId }, include: { items: true }, orderBy: { createdAt: 'desc' } }); }
  async listBatchStatuses(userId: string, projectId: string) {
    await this.project(userId, projectId);
    return this.db.importBatch.findMany({ where: { projectId, sourceType: 'drive' }, select: { id: true, status: true } });
  }
  async importGeneratedImage(userId: string, projectId: string, raw: { catalogCode?: string; variant?: string; prompt?: string; description?: string; idempotencyKey?: string }, file: Express.Multer.File) {
    const project = await this.project(userId, projectId, 'EDITOR');
    if (!file?.buffer || file.size > Number(process.env.MAX_UPLOAD_MB || 50) * 1048576) throw new BadRequestException('Thiếu ảnh hoặc ảnh quá lớn');
    if (!file.buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new BadRequestException('Ảnh tạo từ Work phải là PNG');
    const code = raw?.catalogCode?.toUpperCase();
    if (!code || !/^[CPBF]\d{2}$/.test(code)) throw new BadRequestException('Cần mã ảnh C/P/B/F');
    const bible = project.bible && typeof project.bible === 'object' && !Array.isArray(project.bible) ? project.bible as Record<string, unknown> : {};
    const stored = bible.imagePromptCatalog && typeof bible.imagePromptCatalog === 'object' && !Array.isArray(bible.imagePromptCatalog) ? bible.imagePromptCatalog as Record<string, unknown> : {};
    const entries = typeof stored.sourceText === 'string' ? parseImagePromptCatalog(stored.sourceText).entries : [];
    const entry = entries.find(value => value.code === code);
    if (!entry) throw new BadRequestException(`Chưa có mã ${code} trong bộ prompt đã lưu`);
    if ((raw.prompt || '').length > 10000 || (raw.description || '').length > 5000) throw new BadRequestException('Prompt hoặc mô tả quá dài');
    let fileName: string;
    try { fileName = referenceFileName(entry.name, raw.variant || 'default'); }
    catch { throw new BadRequestException('Biến thể ảnh không hợp lệ'); }
    const idempotencyKey = raw.idempotencyKey || '';
    const batch = await this.createBatch(userId, projectId, 'mcp', idempotencyKey);
    const logicalId = `MIMG_${sha256(`${code}:${fileName}:${idempotencyKey}`).slice(0, 32)}`;
    const existing = await this.db.importItem.findFirst({ where: { batchId: batch.id, logicalId }, orderBy: { createdAt: 'asc' } });
    if (existing?.storageKey && !existing.storageKey.endsWith(`/${sha256(file.buffer)}`)) throw new ConflictException('Idempotency key đã dùng với PNG khác');
    const item = existing || await this.addItem(userId, batch.id, { logicalId, type: entry.kind, name: entry.name, metadata: { groupLogicalId: code, groupName: entry.name, catalogCode: code, fileName, variant: raw.variant || 'default', prompt: raw.prompt || entry.body, description: raw.description || '', source: 'chatgpt-work' }, requiresBinary: true });
    const uploaded = await this.uploadItem(userId, item.id, { ...file, originalname: fileName });
    return { batchId: batch.id, itemId: uploaded.id, mediaState: uploaded.mediaState, firebasePath: (uploaded.normalizedData as Record<string, unknown>)?.firebasePath || null, reviewStatus: uploaded.reviewStatus };
  }
  async importAssetReplacement(userId: string, projectId: string, assetId: string, raw: { replaceVersionId?: string; prompt?: string; description?: string; idempotencyKey?: string }, file: Express.Multer.File) {
    await this.project(userId, projectId, 'EDITOR');
    if (!file?.buffer || file.size > Number(process.env.MAX_UPLOAD_MB || 50) * 1048576 || !file.buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new BadRequestException('Cần tệp PNG thật dưới giới hạn tải lên');
    if (!raw?.replaceVersionId || !raw.idempotencyKey || raw.idempotencyKey.length < 8 || raw.idempotencyKey.length > 160 || (raw.prompt || '').length > 10000 || (raw.description || '').length > 5000) throw new BadRequestException('Thiếu phiên bản cần thay hoặc thông tin tải ảnh không hợp lệ');
    const version = await this.db.assetVersion.findUnique({ where: { id: raw.replaceVersionId }, include: { asset: true } });
    if (!version?.storageKey || version.asset.id !== assetId || version.asset.projectId !== projectId || !['CHARACTER', 'PROP', 'LOCATION'].includes(version.asset.type)) throw new BadRequestException('Ảnh đích không thuộc bộ asset trong dự án');
    const old = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
    const fileName = typeof old.fileName === 'string' && old.fileName ? old.fileName : `${version.asset.logicalId}-${version.versionNo}.png`;
    const batch = await this.createBatch(userId, projectId, 'mcp', `replacement-${raw.idempotencyKey}`);
    const item = await this.addItem(userId, batch.id, { logicalId: `REPL_${sha256(`${assetId}:${version.id}:${raw.idempotencyKey}`).slice(0, 32)}`, type: version.asset.type, name: version.asset.name,
      markdown: raw.prompt || version.markdown || '', metadata: { ...old, groupLogicalId: version.asset.logicalId, groupName: version.asset.name, fileName, replaceVersionId: version.id, targetAssetId: assetId, prompt: raw.prompt || '', description: raw.description || '', source: 'chatgpt-work-replacement' }, requiresBinary: true });
    const uploaded = await this.uploadItem(userId, item.id, { ...file, originalname: fileName });
    return { batchId: batch.id, itemId: uploaded.id, mediaState: uploaded.mediaState, reviewStatus: uploaded.reviewStatus, assetId, replaceVersionId: version.id };
  }
  async importLocalImage(userId: string, projectId: string, raw: { relativePath?: string; batchKey?: string }, file: Express.Multer.File) {
    const project = await this.project(userId, projectId, 'EDITOR');
    const path = raw?.relativePath || '';
    try { safeRelativePath(path); } catch { throw new BadRequestException('Đường dẫn ảnh không an toàn'); }
    if (!file?.buffer || file.size > Number(process.env.MAX_UPLOAD_MB || 50) * 1048576 || !/\.(png|jpe?g|webp)$/i.test(path)) throw new BadRequestException('Chọn ảnh PNG, JPEG hoặc WebP dưới giới hạn tải lên');
    const key = raw?.batchKey || '';
    if (!/^[A-Za-z0-9_-]{8,160}$/.test(key)) throw new BadRequestException('Batch key không hợp lệ');
    const bible = project.bible && typeof project.bible === 'object' && !Array.isArray(project.bible) ? project.bible as Record<string, unknown> : {};
    const stored = bible.imagePromptCatalog && typeof bible.imagePromptCatalog === 'object' && !Array.isArray(bible.imagePromptCatalog) ? bible.imagePromptCatalog as Record<string, unknown> : {};
    const entries = typeof stored.sourceText === 'string' ? parseImagePromptCatalog(stored.sourceText).entries : [];
    if (!entries.length) throw new BadRequestException('Hãy nạp bộ prompt ảnh C/P/B/F trước khi nhập thư mục đã tải từ Drive');
    const parts = path.split('/');
    const fileName = parts.at(-1)!;
    const group = parts.at(-2) || '';
    const entry = entries.find(value => value.name === group || value.name.split(',')[0]?.trim() === group) || entries.find(value => !!parseReferenceFileName(fileName, value.name));
    if (!entry) throw new BadRequestException(`Không tìm thấy mã C/P/B/F cho ảnh ${path}`);
    const parsed = parseReferenceFileName(fileName, entry.name) || parseReferenceFileName(fileName, entry.name.split(',')[0]!.trim());
    if (!parsed) throw new BadRequestException(`Tên tệp ${fileName} không khớp mục prompt ${entry.code}: ${entry.name}`);
    const batch = await this.createBatch(userId, projectId, 'web', key);
    const item = await this.addItem(userId, batch.id, { logicalId: `LIMG_${sha256(`${entry.code}:${path}`).slice(0, 32)}`, type: entry.kind, name: entry.name, metadata: { groupLogicalId: entry.code, groupName: entry.name, catalogCode: entry.code, fileName, variant: parsed.variant, versionTag: parsed.versionTag, relativePath: path, prompt: entry.body, description: entry.body, source: 'drive-download' }, requiresBinary: true });
    const uploaded = await this.uploadItem(userId, item.id, { ...file, originalname: fileName });
    return { batchId: batch.id, itemId: uploaded.id, mediaState: uploaded.mediaState, reviewStatus: uploaded.reviewStatus };
  }
  async importZip(userId: string, projectId: string, file: Express.Multer.File) {
    await this.project(userId, projectId, 'EDITOR');
    if (!file?.buffer || file.size > 50 * 1048576) throw new BadRequestException('ZIP missing or too large');
    const archive = await readZip(file.buffer);
    const manifestPath = [...archive.keys()].find(path => path === 'manifests/export-manifest.json' || path.endsWith('/manifests/export-manifest.json'));
    const prefix = manifestPath?.slice(0, -'manifests/export-manifest.json'.length) || '';
    const files = new Map([...archive].filter(([path]) => path.startsWith(prefix)).map(([path, body]) => [path.slice(prefix.length), body]));
    const rawManifest = files.get('manifests/export-manifest.json');
    if (!rawManifest) throw new BadRequestException('ZIP needs manifests/export-manifest.json');
    let manifest: ReturnType<typeof exportManifest.parse>;
    try { manifest = exportManifest.parse(JSON.parse(rawManifest.toString('utf8'))); } catch { throw new BadRequestException('Invalid export manifest'); }
    const groups = new Map<string, typeof manifest.items>();
    for (const entry of manifest.items) {
      try { safeRelativePath(entry.path); } catch { throw new BadRequestException('Unsafe manifest path'); }
      if (!files.has(entry.path)) throw new BadRequestException(`Missing file: ${entry.path}`);
      groups.set(entry.logicalId, [...(groups.get(entry.logicalId) || []), entry]);
    }
    const batch = await this.createBatch(userId, projectId, 'web', manifest.exportId);
    for (const [logicalId, entries] of groups) {
      const mdEntry = entries.find(e => /\.(md|json|ya?ml)$/i.test(e.path));
      const imageEntry = entries.find(e => /\.(png|jpe?g|webp)$/i.test(e.path));
      let parsed: ReturnType<typeof parseAssetDocument> | null = null;
      if (mdEntry) { try { parsed = parseAssetDocument(mdEntry.path, files.get(mdEntry.path)!.toString('utf8')); } catch { throw new BadRequestException('Invalid asset document'); } }
      if (parsed && parsed.id !== logicalId) throw new BadRequestException(`ID mismatch: ${logicalId}`);
      const type = (parsed?.type || entries[0]?.type || 'IMAGE').replace(/_image$/i,'').toUpperCase();
      if (!Object.values(AssetType).includes(type as AssetType)) throw new BadRequestException(`Unsupported asset type: ${type}`);
      const item = await this.addItem(userId, batch.id, { logicalId, type, name: parsed?.name || logicalId, markdown: parsed?.markdown, metadata: parsed?.data || {}, requiresBinary: !!imageEntry || !!parsed?.images && Object.keys(parsed.images).length > 0 });
      if (imageEntry) {
        const body = files.get(imageEntry.path)!;
        await this.uploadItem(userId, item.id, { buffer: body, size: body.length, originalname: imageEntry.path } as Express.Multer.File);
      }
    }
    return this.db.importBatch.findUnique({ where: { id: batch.id }, include: { items: true } });
  }
  async addItem(userId: string, batchId: string, input: { logicalId: string; type: string; name: string; markdown?: string; metadata?: Record<string, unknown>; requiresBinary?: boolean; path?: string }) {
    const batch = await this.db.importBatch.findUnique({ where: { id: batchId } }); if (!batch) throw new NotFoundException();
    await this.project(userId, batch.projectId, 'EDITOR');
    if (!/^[A-Za-z0-9_-]{2,80}$/.test(input.logicalId) || !input.name || !input.type) throw new BadRequestException('Invalid import item');
    if (input.path) { try { safeRelativePath(input.path); } catch { throw new BadRequestException('Unsafe import path'); } }
    if (input.path && /\.(json|ya?ml)$/i.test(input.path)) {
      let parsed: ReturnType<typeof parseAssetDocument>;
      try { parsed = parseAssetDocument(input.path, input.markdown || ''); } catch { throw new BadRequestException('Invalid JSON/YAML asset document'); }
      if (parsed.id !== input.logicalId || parsed.type.toUpperCase() !== input.type.toUpperCase()) throw new BadRequestException('Asset document ID/type mismatch');
      input = { ...input, name: parsed.name, markdown: parsed.markdown, metadata: parsed.data, requiresBinary: input.requiresBinary || !!parsed.images && Object.keys(parsed.images).length > 0 };
    }
    const existing = await this.db.importItem.findFirst({ where: { batchId, logicalId: input.logicalId } });
    if (existing) {
      if (existing.name !== input.name || existing.type !== input.type || existing.markdown !== (input.markdown || null)) throw new ConflictException('Export ID already contains a different item');
      return existing;
    }
    const metadata = input.metadata || {};
    const contentSha = sha256(JSON.stringify({ logicalId: input.logicalId, type: input.type, name: input.name, markdown: input.markdown || '', metadata }));
    return this.db.importItem.upsert({ where: { batchId_logicalId_contentSha: { batchId, logicalId: input.logicalId, contentSha } }, update: {}, create: { batchId, logicalId: input.logicalId, type: input.type, name: input.name, markdown: input.markdown, normalizedData: metadata as Prisma.InputJsonValue, contentSha, mediaState: input.requiresBinary ? 'PENDING_BINARY' : 'NONE' } });
  }
  private async ensureBucket() { try { await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket })); } catch { await this.s3.send(new CreateBucketCommand({ Bucket: this.bucket })); } }
  async uploadItem(userId: string, itemId: string, file: Express.Multer.File) {
    const item = await this.db.importItem.findUnique({ where: { id: itemId }, include: { batch: true } }); if (!item) throw new NotFoundException();
    await this.project(userId, item.batch.projectId, 'EDITOR');
    if (!file || file.size > Number(process.env.MAX_UPLOAD_MB || 50) * 1048576) throw new BadRequestException('File missing or too large');
    const b = file.buffer; const png = b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])); const jpg = b.subarray(0,3).equals(Buffer.from([255,216,255])); const webp = b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WEBP';
    if (!png && !jpg && !webp) throw new BadRequestException('Only PNG, JPEG and WebP images are supported here');
    const mime = png ? 'image/png' : jpg ? 'image/jpeg' : 'image/webp'; const checksum = sha256(b); const key = `imports/${item.batch.projectId}/${item.id}/${checksum}`;
    const metadata = item.normalizedData && typeof item.normalizedData === 'object' && !Array.isArray(item.normalizedData) ? item.normalizedData as Record<string, unknown> : {};
    let originalName = file.originalname || '';
    if (typeof metadata.catalogCode === 'string' && typeof metadata.fileName === 'string') {
      // Multipart parsers may expose UTF-8 filenames as Latin-1; accept only a decoding
      // that matches the exact approved catalog filename.
      if (originalName !== metadata.fileName && Buffer.from(originalName, 'latin1').toString('utf8') === metadata.fileName) originalName = metadata.fileName;
      const extension = originalName.match(/\.(png|jpe?g|webp)$/i)?.[1]?.toLowerCase();
      const expectedMime = extension === 'png' ? 'image/png' : extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : extension === 'webp' ? 'image/webp' : null;
      if (!(typeof metadata.replaceVersionId === 'string' && (item.batch.sourceType === 'ai' || item.batch.sourceType === 'mcp' && metadata.source === 'chatgpt-work-replacement')) && (originalName !== metadata.fileName || expectedMime !== mime)) throw new BadRequestException(`Ảnh mã ${metadata.catalogCode} cần đúng tên và định dạng ${metadata.fileName}`);
    }
    if (item.storageKey === key) return item;
    if (item.storageKey) throw new ConflictException('Import item already has different binary');
    const projectStorage = await this.db.project.findUnique({ where: { id: item.batch.projectId }, select: { createdByUserId: true, firebaseBucket: true } });
    const firebaseOwnerId = projectStorage?.createdByUserId || userId;
    const firebaseEnabled = !!projectStorage?.firebaseBucket || this.firebase.enabled() || !!await this.db.userProviderKey.findUnique({ where: { userId_provider: { userId: firebaseOwnerId, provider: 'firebase' } }, select: { userId: true } });
    const reserved = await this.storageQuota.reserve(item.batch.projectId, b.length * (firebaseEnabled ? 2 : 1));
    try {
      await this.ensureBucket(); await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: b, ContentType: mime, Metadata: { sha256: checksum } }));
      const firebasePath = await this.firebase.uploadImage({ projectId: item.batch.projectId, itemId, logicalId: item.logicalId, type: item.type, fileName: originalName || `${item.logicalId}.png`, bytes: b, mime, checksum, catalog: typeof metadata.catalogCode === 'string' ? metadata.catalogCode : undefined, prompt: typeof metadata.prompt === 'string' ? metadata.prompt : undefined, description: typeof metadata.description === 'string' ? metadata.description : undefined }, userId);
      return await this.db.importItem.update({ where: { id: itemId }, data: { storageKey: key, mediaState: 'READY', error: null, contentSha: sha256(item.contentSha + checksum), normalizedData: { ...metadata, ...(firebasePath ? { firebasePath } : {}) } as Prisma.InputJsonValue } });
    } catch (error) {
      if (reserved) await this.storageQuota.release(item.batch.projectId, b.length * (firebaseEnabled ? 2 : 1));
      await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })).catch(() => undefined);
      throw error;
    }
  }
  async reviewItem(userId: string, itemId: string, action: 'approve'|'reject', supersedeNewer = false) {
    const item = await this.db.importItem.findUnique({ where: { id: itemId }, include: { batch: true } }); if (!item) throw new NotFoundException();
    await this.project(userId, item.batch.projectId, 'REVIEWER');
    if (item.reviewStatus !== 'PENDING') throw new ConflictException('Item already reviewed');
    if (action === 'reject') return this.db.importItem.update({ where: { id: itemId }, data: { reviewStatus: 'REJECTED' } });
    if (item.mediaState === 'PENDING_BINARY') throw new BadRequestException('Image file required before approval');
    const staleTakeKeys: { id: string; key: string }[] = [];
    const result = await this.db.$transaction(async tx => {
      let metadata = item.normalizedData && typeof item.normalizedData === 'object' && !Array.isArray(item.normalizedData) ? item.normalizedData as Record<string, unknown> : {};
      let type = item.type.toUpperCase();
      if (item.batch.sourceType === 'drive' && type === 'IMAGE' && !metadata.catalogCode) {
        const project = await tx.project.findUnique({ where: { id: item.batch.projectId }, select: { bible: true } });
        const bible = project?.bible && typeof project.bible === 'object' && !Array.isArray(project.bible) ? project.bible as Record<string, unknown> : {};
        const stored = bible.imagePromptCatalog && typeof bible.imagePromptCatalog === 'object' && !Array.isArray(bible.imagePromptCatalog) ? bible.imagePromptCatalog as Record<string, unknown> : {};
        const entries = typeof stored.sourceText === 'string' ? parseImagePromptCatalog(stored.sourceText).entries : [];
        const groupName = typeof metadata.groupName === 'string' ? metadata.groupName : '';
        const entry = matchDriveCatalogEntry(groupName, entries);
        if (!entry) throw new BadRequestException(`Bộ ảnh "${groupName}" chưa khớp mã C/P/B/F. Nạp bộ prompt ảnh trong AI Studio hoặc chọn tệp prompt ở form nhập Drive trước khi duyệt.`);
        const parsed = typeof metadata.fileName === 'string' ? parseReferenceFileName(metadata.fileName, groupName) : null;
        type = entry.kind;
        metadata = { ...metadata, groupLogicalId: entry.code, catalogCode: entry.code, ...(parsed ? { variant: parsed.variant, versionTag: parsed.versionTag } : {}) };
      }
      if (!Object.values(AssetType).includes(type as AssetType)) throw new BadRequestException('Unsupported asset type');
      const replacementItem = item.batch.sourceType === 'mcp' && metadata.source === 'chatgpt-work-replacement' || item.batch.sourceType === 'ai' && metadata.source === 'seedream-album-replacement';
      const replacementTarget = replacementItem && typeof metadata.targetAssetId === 'string'
        ? await tx.asset.findUnique({ where: { id: metadata.targetAssetId } }) : null;
      if (replacementItem && (!replacementTarget || replacementTarget.projectId !== item.batch.projectId)) throw new ConflictException('Asset đích không còn thuộc dự án');
      const groupId = replacementTarget?.logicalId || (typeof metadata.groupLogicalId === 'string' && (/^DRV_[a-f0-9]{24}$/.test(metadata.groupLogicalId) || /^[CPBF]\d{2}$/.test(metadata.groupLogicalId)) ? metadata.groupLogicalId : item.logicalId);
      const groupName = typeof metadata.groupName === 'string' ? metadata.groupName : item.name;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${item.batch.projectId + ':' + groupId}))`;
      let asset = await tx.asset.findUnique({ where: { projectId_logicalId: { projectId: item.batch.projectId, logicalId: groupId } }, include: { versions: { orderBy: { versionNo: 'desc' }, take: 1 } } });
      if (!asset) asset = await tx.asset.create({ data: { projectId: item.batch.projectId, logicalId: groupId, type: type as AssetType, name: groupName }, include: { versions: { orderBy: { versionNo: 'desc' }, take: 1 } } });
      if (asset.type !== type) throw new ConflictException('Asset type conflict');
      const replaceVersionId = (item.batch.sourceType === 'ai' || item.batch.sourceType === 'mcp' && metadata.source === 'chatgpt-work-replacement') && typeof metadata.replaceVersionId === 'string' ? metadata.replaceVersionId : null;
      const slot = (value: { versionNo: number; metadata: Prisma.JsonValue }) => {
        const info = value.metadata && typeof value.metadata === 'object' && !Array.isArray(value.metadata) ? value.metadata as Record<string, unknown> : {};
        return typeof info.fileName === 'string' && info.fileName || typeof info.imageName === 'string' && info.imageName || `${asset.logicalId}-${value.versionNo}.png`;
      };
      let replacementSourceIds: string[] = [];
      let replacementSlot: string | null = null;
      let hasNewerInSlot = false;
      let latestInSlotVersionNo = 0;
      if (replaceVersionId) {
        const original = await tx.assetVersion.findUnique({ where: { id: replaceVersionId }, select: { id: true, assetId: true, storageKey: true, versionNo: true, metadata: true } });
        if (!original?.storageKey || original.assetId !== asset.id) throw new ConflictException('Phiên bản ảnh cần thay không còn thuộc asset này');
        if (replacementItem && metadata.targetAssetId !== asset.id) throw new ConflictException('Asset đích không khớp ảnh được tải lên');
        replacementSlot = slot(original);
        const newer = await tx.assetVersion.findMany({ where: { assetId: asset.id, versionNo: { gt: original.versionNo } }, select: { id: true, versionNo: true, metadata: true } });
        const newerInSlot = newer.filter(version => slot(version) === replacementSlot);
        hasNewerInSlot = newerInSlot.length > 0;
        latestInSlotVersionNo = Math.max(original.versionNo, ...newerInSlot.map(version => version.versionNo));
        if (hasNewerInSlot && !supersedeNewer) throw new ConflictException('Ảnh này đã có phiên bản mới hơn; chọn duyệt thay ảnh hiện hành nếu muốn dùng bản nháp này');
        replacementSourceIds = supersedeNewer ? [original.id, ...newerInSlot.map(version => version.id)] : [original.id];
      }
      const last = asset.versions[0];
      const duplicate = await tx.assetVersion.findFirst({ where: { assetId: asset.id, sha256: item.contentSha }, select: { id: true, versionNo: true, metadata: true } });
      const createVersion = !duplicate || !!replaceVersionId && (slot(duplicate) !== replacementSlot || supersedeNewer && hasNewerInSlot && duplicate.versionNo < latestInSlotVersionNo);
      let approvedVersionId = createVersion ? undefined : duplicate?.id;
      if (createVersion) {
        const v = await tx.assetVersion.create({ data: { assetId: asset.id, versionNo: (last?.versionNo || 0) + 1, metadata: metadata as Prisma.InputJsonValue, markdown: item.markdown, storageKey: item.storageKey, sha256: item.contentSha, sourceKind: item.batch.sourceType, sourceItemId: item.id } });
        approvedVersionId = v.id;
        await tx.asset.update({ where: { id: asset.id }, data: { masterVersionId: v.id, name: groupName } });
      }
      if (replaceVersionId && approvedVersionId) {
        for (const sourceId of replacementSourceIds) if (sourceId !== approvedVersionId) await this.repointVersion(tx, asset.id, sourceId, approvedVersionId, staleTakeKeys);
        if (supersedeNewer && !createVersion) await tx.asset.update({ where: { id: asset.id }, data: { masterVersionId: approvedVersionId } });
      }
      if (approvedVersionId && item.storageKey && typeof metadata.catalogCode === 'string' && typeof metadata.fileName === 'string') {
        const references = await tx.sceneReference.findMany({ where: { design: { projectId: item.batch.projectId, code: metadata.catalogCode }, fileName: metadata.fileName, role: { not: 'voice' } } });
        for (const reference of references) {
          const pinned = await tx.storyAssetLink.findMany({ where: { sceneId: reference.sceneId, role: reference.role }, include: { assetVersion: { select: { metadata: true } } } });
          if (!pinned.some(link => (link.assetVersion.metadata as Record<string, unknown>)?.fileName === reference.fileName)) await tx.storyAssetLink.create({ data: { sceneId: reference.sceneId, assetId: asset.id, assetVersionId: approvedVersionId, role: reference.role } });
          await pinReferenceToShots(tx, reference.sceneId, reference.fileName, reference.role, asset.id, approvedVersionId);
        }
      }
      await tx.importItem.update({ where: { id: itemId }, data: { reviewStatus: 'APPROVED', type, normalizedData: metadata as Prisma.InputJsonValue } });
      return { assetId: asset.id, versionNo: createVersion ? (last?.versionNo || 0) + 1 : duplicate!.versionNo };
    }, { timeout: 30000 });
    await this.cleanupStaleTakes(staleTakeKeys);
    return result;
  }
  private async repointVersion(tx: Prisma.TransactionClient, assetId: string, oldId: string, newId: string, staleTakeKeys: { id: string; key: string }[]) {
    const [links, frames] = await Promise.all([
      tx.storyAssetLink.findMany({ where: { assetId, assetVersionId: oldId }, select: { sceneId: true, shotId: true } }),
      tx.shotFrame.findMany({ where: { assetVersionId: oldId, role: { in: ['first', 'last'] } }, select: { shotId: true } })
    ]);
    if (!links.length && !frames.length) return 0;
    await tx.storyAssetLink.updateMany({ where: { assetId, assetVersionId: oldId }, data: { assetVersionId: newId } });
    await tx.shotFrame.updateMany({ where: { assetVersionId: oldId, role: { in: ['first', 'last'] } }, data: { assetVersionId: newId } });
    const sceneIds = [...new Set(links.map(link => link.sceneId).filter((id): id is string => !!id))];
    const directIds = [...new Set([...links.map(link => link.shotId), ...frames.map(frame => frame.shotId)].filter((id): id is string => !!id))];
    const affected = await tx.shot.findMany({ where: { OR: [{ id: { in: directIds } }, { sceneId: { in: sceneIds } }] }, select: { id: true } });
    const shotIds = new Set(affected.map(shot => shot.id));
    let frontier = [...shotIds];
    while (frontier.length) {
      const edges = await tx.frameDependency.findMany({ where: { fromShotId: { in: frontier } }, select: { toShotId: true } });
      frontier = edges.map(edge => edge.toShotId).filter(id => !shotIds.has(id));
      for (const id of frontier) shotIds.add(id);
    }
    if (shotIds.size) {
      const affectedIds = [...shotIds];
      const pendingTakes = await tx.videoTake.findMany({ where: { shotId: { in: affectedIds }, status: 'PENDING' }, select: { id: true, storageKey: true } });
      staleTakeKeys.push(...pendingTakes.map(take => ({ id: take.id, key: take.storageKey })));
      await tx.videoTake.updateMany({ where: { shotId: { in: affectedIds }, status: 'PENDING' }, data: { status: 'REJECTED' } });
      await tx.shotFrame.updateMany({ where: { shotId: { in: affectedIds }, role: 'actual_last' }, data: { status: 'STALE' } });
      await tx.shot.updateMany({ where: { id: { in: affectedIds } }, data: { status: 'STALE', approvedVideoTakeId: null } });
    }
    return links.length + frames.length;
  }
  private async unlinkVersion(tx: Prisma.TransactionClient, versionId: string, staleTakeKeys: { id: string; key: string }[]) {
    const [links, frames] = await Promise.all([
      tx.storyAssetLink.findMany({ where: { assetVersionId: versionId }, select: { sceneId: true, shotId: true } }),
      tx.shotFrame.findMany({ where: { assetVersionId: versionId }, select: { shotId: true } })
    ]);
    const sceneIds = [...new Set(links.map(link => link.sceneId).filter((id): id is string => !!id))];
    const directIds = [...new Set([...links.map(link => link.shotId), ...frames.map(frame => frame.shotId)].filter((id): id is string => !!id))];
    const affected = await tx.shot.findMany({ where: { OR: [{ id: { in: directIds } }, { sceneId: { in: sceneIds } }] }, select: { id: true } });
    const shotIds = new Set(affected.map(shot => shot.id));
    let frontier = [...shotIds];
    while (frontier.length) {
      const edges = await tx.frameDependency.findMany({ where: { fromShotId: { in: frontier } }, select: { toShotId: true } });
      frontier = edges.map(edge => edge.toShotId).filter(id => !shotIds.has(id));
      for (const id of frontier) shotIds.add(id);
    }
    await tx.storyAssetLink.deleteMany({ where: { assetVersionId: versionId } });
    await tx.shotFrame.deleteMany({ where: { assetVersionId: versionId } });
    if (shotIds.size) {
      const ids = [...shotIds];
      const pending = await tx.videoTake.findMany({ where: { shotId: { in: ids }, status: 'PENDING' }, select: { id: true, storageKey: true } });
      staleTakeKeys.push(...pending.map(take => ({ id: take.id, key: take.storageKey })));
      await tx.videoTake.updateMany({ where: { shotId: { in: ids }, status: 'PENDING' }, data: { status: 'REJECTED' } });
      await tx.shotFrame.updateMany({ where: { shotId: { in: ids }, role: 'actual_last' }, data: { status: 'STALE' } });
      await tx.shot.updateMany({ where: { id: { in: ids } }, data: { status: 'STALE', approvedVideoTakeId: null } });
    }
  }
  private async cleanupStaleTakes(staleTakeKeys: { id: string; key: string }[]) {
    for (const take of staleTakeKeys) {
      try {
        const shared = await this.db.videoTake.findFirst({ where: { storageKey: take.key, id: { not: take.id }, status: { in: ['APPROVED', 'PENDING'] } }, select: { id: true } });
        if (take.key && !shared) await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: take.key }));
        await this.db.videoTake.updateMany({ where: { id: take.id, status: 'REJECTED', storageKey: take.key }, data: { storageKey: '' } });
      } catch (error) { console.error('Stale take cleanup deferred', take.id, error); }
    }
  }
  async repinApprovedVersion(userId: string, projectId: string, oldId: string, newId: string) {
    await this.project(userId, projectId, 'REVIEWER');
    if (oldId === newId) return 0;
    const staleTakeKeys: { id: string; key: string }[] = [];
    const updated = await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':asset-repin'}))`;
      const [oldVersion, newVersion] = await Promise.all([
        tx.assetVersion.findUnique({ where: { id: oldId }, include: { asset: true } }),
        tx.assetVersion.findUnique({ where: { id: newId }, include: { asset: true } })
      ]);
      if (!oldVersion?.storageKey || !newVersion?.storageKey || oldVersion.assetId !== newVersion.assetId || oldVersion.asset.projectId !== projectId || newVersion.asset.projectId !== projectId || oldVersion.versionNo >= newVersion.versionNo) throw new ConflictException('Phiên bản ảnh không thuộc cùng asset đã duyệt');
      const filename = (metadata: Prisma.JsonValue) => metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>).fileName || (metadata as Record<string, unknown>).imageName : null;
      if (filename(oldVersion.metadata) !== filename(newVersion.metadata)) throw new ConflictException('Hai phiên bản ảnh không cùng tên');
      return this.repointVersion(tx, oldVersion.assetId, oldId, newId, staleTakeKeys);
    }, { timeout: 30000 });
    await this.cleanupStaleTakes(staleTakeKeys);
    return updated;
  }
  async replaceShotImage(userId: string, shotId: string, linkId: string, assetVersionId: string) {
    const link = await this.db.storyAssetLink.findFirst({ where: { id: linkId, shotId }, include: { asset: true, assetVersion: true, shot: { include: { scene: { include: { episode: true } } } } } });
    if (!link?.shot) throw new NotFoundException('Không tìm thấy ảnh đã ghim vào shot');
    const projectId = link.shot.scene.episode.projectId;
    await this.project(userId, projectId, 'EDITOR');
    const version = await this.db.assetVersion.findUnique({ where: { id: assetVersionId }, include: { asset: true } });
    if (!version?.storageKey || version.asset.projectId !== projectId) throw new BadRequestException('Chọn ảnh đã duyệt trong cùng dự án');
    const versions = await this.db.assetVersion.findMany({ where: { assetId: version.assetId, storageKey: { not: null } }, select: { id: true, assetId: true, versionNo: true, storageKey: true, metadata: true } });
    if (!oldImageVersions(versions).current.some(current => current.id === assetVersionId)) throw new ConflictException('Ảnh này đã có bản mới hơn; chọn ảnh hiện hành');
    if (link.assetVersionId === assetVersionId) return link;
    const staleTakeKeys: { id: string; key: string }[] = [];
    const updated = await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${shotId + ':asset-choice'}))`;
      const current = await tx.storyAssetLink.findFirst({ where: { id: linkId, shotId } });
      if (!current || current.assetVersionId !== link.assetVersionId) throw new ConflictException('Ảnh shot đã thay đổi; tải lại trang');
      if (await tx.generationJob.count({ where: { projectId, targetId: shotId, status: { in: ['QUEUED', 'PROCESSING'] } } })) throw new ConflictException('Shot còn job đang chạy; đổi ảnh sau khi job kết thúc');
      const changed = await tx.storyAssetLink.update({ where: { id: linkId }, data: { assetId: version.assetId, assetVersionId } });
      const fileName = (metadata: Prisma.JsonValue, fallback: string) => {
        const fields = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata as Record<string, unknown> : {};
        return String(fields.fileName || fields.imageName || fallback);
      };
      const oldName = fileName(link.assetVersion.metadata, link.asset.name);
      const newName = fileName(version.metadata, version.asset.name);
      const shot = await tx.shot.findUniqueOrThrow({ where: { id: shotId }, select: { content: true, sceneId: true } });
      const content = shot.content && typeof shot.content === 'object' && !Array.isArray(shot.content) ? shot.content as Record<string, unknown> : {};
      const references = Array.isArray(content.referenceFileNames) ? content.referenceFileNames.filter((name): name is string => typeof name === 'string') : [];
      if (!references.length) {
        const sceneLinks = await tx.storyAssetLink.findMany({ where: { sceneId: shot.sceneId }, include: { asset: true, assetVersion: true } });
        references.push(...sceneLinks.filter(item => !(item.assetId === current.assetId && item.role === current.role)).map(item => fileName(item.assetVersion.metadata, item.asset.name)));
        const shotLinks = await tx.storyAssetLink.findMany({ where: { shotId, id: { not: linkId } }, include: { asset: true, assetVersion: true } });
        references.push(...shotLinks.map(item => fileName(item.assetVersion.metadata, item.asset.name)));
      }
      const nextReferences = [...new Set([...references.map(name => name === oldName ? newName : name), newName])];
      const assetIds = Array.isArray(content.assetIds) ? content.assetIds.map(id => id === link.asset.logicalId ? version.asset.logicalId : id) : undefined;
      await tx.shot.update({ where: { id: shotId }, data: { content: { ...content, referenceFileNames: nextReferences, ...(assetIds ? { assetIds } : {}) } as Prisma.InputJsonValue } });
      await tx.scene.update({ where: { id: shot.sceneId }, data: { revision: { increment: 1 } } });
      await tx.shotFrame.updateMany({ where: { shotId, assetVersionId: current.assetVersionId, role: { in: ['first', 'last'] } }, data: { assetVersionId, status: 'READY' } });
      const shotIds = new Set([shotId]);
      let frontier = [shotId];
      while (frontier.length) {
        const edges = await tx.frameDependency.findMany({ where: { fromShotId: { in: frontier } }, select: { toShotId: true } });
        frontier = edges.map(edge => edge.toShotId).filter(id => !shotIds.has(id));
        for (const id of frontier) shotIds.add(id);
      }
      const affected = [...shotIds];
      const pending = await tx.videoTake.findMany({ where: { shotId: { in: affected }, status: 'PENDING' }, select: { id: true, storageKey: true } });
      staleTakeKeys.push(...pending.map(take => ({ id: take.id, key: take.storageKey })));
      await tx.videoTake.updateMany({ where: { shotId: { in: affected }, status: 'PENDING' }, data: { status: 'REJECTED' } });
      await tx.shotFrame.updateMany({ where: { shotId: { in: affected }, role: 'actual_last' }, data: { status: 'STALE' } });
      await tx.shot.updateMany({ where: { id: { in: affected } }, data: { status: 'STALE', approvedVideoTakeId: null } });
      return changed;
    }, { timeout: 30000 });
    await this.cleanupStaleTakes(staleTakeKeys);
    return updated;
  }
  async reviewReadyBatch(userId: string, batchId: string) {
    const batch = await this.db.importBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new NotFoundException();
    await this.project(userId, batch.projectId, 'REVIEWER');
    if (batch.sourceType !== 'drive' || !['READY', 'PARTIAL'].includes(batch.status)) throw new BadRequestException('Chỉ duyệt hàng loạt bộ ảnh Drive đã tải xong');
    const items = await this.db.importItem.findMany({ where: { batchId, reviewStatus: 'PENDING', mediaState: 'READY' }, orderBy: { id: 'asc' }, take: 25, select: { id: true } });
    for (const item of items) await this.reviewItem(userId, item.id, 'approve');
    return { approved: items.length, remaining: await this.db.importItem.count({ where: { batchId, reviewStatus: 'PENDING', mediaState: 'READY' } }) };
  }
  async reviewItems(userId: string, projectId: string, raw: { itemIds?: string[]; action?: 'approve' | 'reject'; supersedeNewer?: boolean }) {
    await this.project(userId, projectId, 'REVIEWER');
    if (!Array.isArray(raw?.itemIds)) throw new BadRequestException('itemIds phải là danh sách');
    const ids = [...new Set(raw.itemIds)];
    if (!['approve', 'reject'].includes(raw?.action || '') || !ids.length || ids.length > 100 || ids.some(id => typeof id !== 'string' || !id.trim()) || (raw.supersedeNewer !== undefined && typeof raw.supersedeNewer !== 'boolean') || (raw.supersedeNewer && raw.action !== 'approve')) throw new BadRequestException('Chọn 1–100 ảnh và hành động approve/reject');
    const items = await this.db.importItem.findMany({ where: { id: { in: ids }, batch: { projectId } }, select: { id: true, reviewStatus: true, mediaState: true } });
    if (items.length !== ids.length) throw new NotFoundException('Có ảnh không thuộc dự án này');
    const succeeded: string[] = [], failed: { id: string; message: string }[] = [];
    for (const id of ids) {
      const item = items.find(value => value.id === id)!;
      if (item.reviewStatus !== 'PENDING' || (raw.action === 'approve' && item.mediaState === 'PENDING_BINARY')) {
        failed.push({ id, message: item.reviewStatus !== 'PENDING' ? 'Ảnh đã được xử lý' : 'Thiếu tệp ảnh' });
        continue;
      }
      try { await this.reviewItem(userId, id, raw.action!, raw.supersedeNewer === true); succeeded.push(id); }
      catch (error) { failed.push({ id, message: error instanceof Error ? error.message : 'Không thể xử lý ảnh' }); }
    }
    return { succeeded, failed };
  }
  async deleteImportItem(userId: string, itemId: string) {
    const item = await this.db.importItem.findUnique({ where: { id: itemId }, include: { batch: true } });
    if (!item) throw new NotFoundException();
    await this.project(userId, item.batch.projectId, 'EDITOR');
    if (item.reviewStatus === 'APPROVED') throw new ConflictException('Ảnh đã duyệt là phiên bản bất biến; không thể xóa riêng');
    if (item.storageKey) {
      if (!item.storageKey.startsWith(`imports/${item.batch.projectId}/${item.id}/`)) throw new ConflictException('Đường dẫn ảnh không thuộc mục nhập này');
      await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: item.storageKey }));
    }
    await this.db.importItem.delete({ where: { id: itemId } });
    return { deleted: true };
  }
  async deleteProblemImportItems(userId: string, projectId: string, raw: { itemIds?: string[] }) {
    await this.project(userId, projectId, 'EDITOR');
    if (!Array.isArray(raw?.itemIds)) throw new BadRequestException('itemIds phải là danh sách');
    const ids = [...new Set(raw.itemIds)];
    if (!ids.length || ids.length > 100 || ids.some(id => typeof id !== 'string' || !id.trim())) throw new BadRequestException('Chọn 1–100 ảnh lỗi');
    const items = await this.db.importItem.findMany({ where: { id: { in: ids }, batch: { projectId } }, select: { id: true, type: true, storageKey: true, reviewStatus: true, mediaState: true, error: true } });
    if (items.length !== ids.length) throw new NotFoundException('Có ảnh không thuộc dự án này');
    const succeeded: string[] = [], failed: { id: string; message: string }[] = [];
    for (const id of ids) {
      const item = items.find(value => value.id === id)!;
      if (item.reviewStatus === 'APPROVED' || (!item.error && item.mediaState !== 'PENDING_BINARY' && (item.type !== 'IMAGE' || !!item.storageKey))) {
        failed.push({ id, message: 'Chỉ có thể xóa mục chưa duyệt bị lỗi hoặc thiếu ảnh' });
        continue;
      }
      try { await this.deleteImportItem(userId, id); succeeded.push(id); }
      catch (error) { failed.push({ id, message: error instanceof Error ? error.message : 'Không thể xóa ảnh' }); }
    }
    return { succeeded, failed };
  }
  async deleteEmptyFailedBatch(userId: string, projectId: string, batchId: string) {
    await this.project(userId, projectId, 'EDITOR');
    const deleted = await this.db.importBatch.deleteMany({ where: { id: batchId, projectId, status: 'FAILED', items: { none: {} } } });
    if (!deleted.count) throw new ConflictException('Chỉ xóa được batch thất bại chưa có ảnh; hãy xử lý từng ảnh trong batch khác');
    return { deleted: true };
  }
  async object(userId: string, versionId: string) {
    const version = await this.db.assetVersion.findUnique({ where: { id: versionId }, include: { asset: true } }); if (!version?.storageKey) throw new NotFoundException();
    await this.project(userId, version.asset.projectId);
    return this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: version.storageKey }));
  }
  async importObject(userId: string, itemId: string) {
    const item = await this.db.importItem.findUnique({ where: { id: itemId }, include: { batch: true } }); if (!item?.storageKey) throw new NotFoundException();
    await this.project(userId, item.batch.projectId);
    return this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: item.storageKey }));
  }
  async startBridgePair(userId: string, workspaceId: string) {
    await this.member(userId, workspaceId, 'OWNER');
    const code = randomBytes(8).toString('hex').toUpperCase();
    const expiresAt = new Date(Date.now() + Number(process.env.BRIDGE_PAIR_TTL || 600) * 1000);
    await this.db.bridgePairCode.create({ data: { workspaceId, actorUserId: userId, codeHash: sha256(code), expiresAt } });
    return { code, expiresAt };
  }
  async completeBridgePair(code: string, name: string) {
    const pair = await this.db.bridgePairCode.findUnique({ where: { codeHash: sha256(code.trim().toUpperCase()) } });
    if (!pair || pair.usedAt || pair.expiresAt < new Date() || !name?.trim()) throw new BadRequestException('Invalid or expired pairing code');
    const device = await this.db.importDevice.create({ data: { workspaceId: pair.workspaceId, actorUserId: pair.actorUserId, name: name.trim(), tokenHash: sha256(randomBytes(40)) } });
    const token = jwt.sign({ sub: pair.actorUserId, workspaceId: pair.workspaceId, deviceId: device.id }, this.secret(), { expiresIn: '30d' });
    await this.db.importDevice.update({ where: { id: device.id }, data: { tokenHash: sha256(token) } });
    await this.db.bridgePairCode.update({ where: { id: pair.id }, data: { usedAt: new Date() } });
    return { deviceId: device.id, token, workspaceId: pair.workspaceId };
  }
  async revokeBridge(userId: string, deviceId: string) {
    const device = await this.db.importDevice.findUnique({ where: { id: deviceId } }); if (!device) throw new NotFoundException();
    await this.member(userId, device.workspaceId, 'OWNER');
    return this.db.importDevice.update({ where: { id: deviceId }, data: { revokedAt: new Date() }, select: { id: true, revokedAt: true } });
  }
}
