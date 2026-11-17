import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Db } from './db';
import { StudioService } from './studio.service';
import { jobTelemetry, safeJobErrorMessage } from '@film/job-telemetry';
import { bytePlusVideoCapabilities, bytePlusVideoModels, wanVideoCapabilities, videoPromptCharacterLimit } from '@film/schemas';
import { resolveWanVideoSettings } from './wan-video-settings';
import { videoImageProvenance } from './video-image-provenance';
import { oldImageVersions } from './asset-version-retention';
import { composeShotVideoPrompt } from './video-prompt-composer';

type Provider = 'viggle' | 'kling' | 'seedance' | 'wan';
const guides: Record<Provider, { workflow: string; guidance: string; docs: string }> = {
  viggle: { workflow: 'Reference to Video / First Frame', guidance: 'Chế độ ảnh tham chiếu gửi tối đa 4 ảnh nhân vật, props và bối cảnh; chế độ first frame chỉ gửi ảnh đầu và ảnh cuối nếu có.', docs: 'https://docs.viggle.ai/v1/api-reference/videos/create-from-reference-video' },
  kling: { workflow: 'Image to Video', guidance: 'Supply an approved first frame for the image-to-video task. Additional character/prop/background files are continuity references for preparation; use a separately verified multi-reference workflow if the selected model supports it.', docs: 'https://kling.ai/document-api/apiReference/model/imageToVideo' },
  seedance: { workflow: 'BytePlus ModelArk · Reference to Video', guidance: 'Gửi ảnh đã duyệt lên BytePlus ModelArk theo thứ tự, nhận MP4 về Film Studio để xem và duyệt take.', docs: 'https://docs.byteplus.com/en/docs/ModelArk/create-video-generation-task-api' },
  wan: { workflow: 'Alibaba Model Studio · Image to Video', guidance: 'Gửi một ảnh đầu đã duyệt tới Wan để tạo MP4, xem trước và duyệt take trước khi dựng timeline. Wan 2.7 có thể dùng thêm ảnh cuối đã ghim.', docs: 'https://help.aliyun.com/en/model-studio/image-to-video-general-api-reference' },
};

@Injectable()
export class ProductionVideoService {
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService) {}
  async composeTracked(userId: string, shotId: string, provider: string, model?: string) {
    const shot = await this.db.shot.findUnique({ where: { id: shotId }, select: { stableId: true, scene: { select: { episode: { select: { projectId: true } } } } } });
    if (!shot) throw new NotFoundException();
    const projectId = shot.scene.episode.projectId;
    await this.studio.project(userId, projectId);
    try {
      return await this.compose(userId, shotId, provider, undefined, model);
    } catch (error) {
      if (!(error instanceof BadRequestException)) throw error;
      const message = safeJobErrorMessage(error);
      const job = await this.db.generationJob.create({ data: {
        projectId, targetType: 'project', targetId: projectId, provider: provider.slice(0, 40), model: (model || 'default').slice(0, 160),
        workflow: 'video_prompt_preflight', input: { shotId, shotStableId: shot.stableId, maxPromptChars: videoPromptCharacterLimit(provider) },
        status: 'FAILED', error: message, estimatedCost: 0, idempotencyKey: randomUUID(), actorUserId: userId,
      } });
      await jobTelemetry.append(projectId, 'generation', job.id, 'FAILED', message, 0, 'error');
      throw new BadRequestException({ message: `${message} Đã ghi lỗi vào tab Tác vụ (${job.id}).`, jobId: job.id });
    }
  }
  async compose(userId: string, shotId: string, selected: string, overrides?: { durationSec: number; aspectRatio?: string }, selectedModel?: string) {
    if (!['viggle','kling','seedance','wan'].includes(selected)) throw new BadRequestException('Provider phải là viggle, kling, seedance hoặc wan');
    const provider = selected as Provider;
    const configuredModel = process.env.BYTEPLUS_MODEL || process.env.SEEDANCE_MODEL || '';
    if (provider === 'seedance' && (selectedModel === 'seedance-1-5-pro-251215' || !selectedModel && configuredModel === 'seedance-1-5-pro-251215')) throw new BadRequestException('Seedance 1.5 Pro đã ngừng cung cấp từ 11/11/2026; chọn Seedance 2.0 Mini hoặc model còn hoạt động');
    if (selectedModel && provider === 'seedance' && selectedModel !== configuredModel && !bytePlusVideoModels.some(model => model.id === selectedModel)) throw new BadRequestException('Model BytePlus không được hỗ trợ trong luồng ảnh tham chiếu');
    if (selectedModel && provider === 'wan' && !wanVideoCapabilities(selectedModel)) throw new BadRequestException('Model Wan không được hỗ trợ trong luồng tạo take từ ảnh');
    if (selectedModel && provider !== 'seedance' && provider !== 'wan') throw new BadRequestException('Provider này không hỗ trợ chọn model');
    const shot = await this.db.shot.findUnique({ where: { id: shotId }, include: {
      scene: { include: { episode: { include: { project: true, versions: { where: { status: 'APPROVED' }, orderBy: { versionNo: 'desc' }, take: 1 } } }, references: { include: { design: true } }, links: { include: { assetVersion: true, asset: true } } } },
      frames: true, links: { include: { assetVersion: true, asset: true } },
    } });
    if (!shot) throw new NotFoundException();
    const project = shot.scene.episode.project;
    await this.studio.project(userId, project.id);
    const wanSettings = provider === 'wan' ? await resolveWanVideoSettings(this.db, userId) : null;
    const wanModel = provider === 'wan' ? selectedModel || wanSettings!.model : '';
    const wanCapabilities = provider === 'wan' ? wanVideoCapabilities(wanModel) : null;
    const content = shot.scene.content && typeof shot.scene.content === 'object' && !Array.isArray(shot.scene.content) ? shot.scene.content as Record<string, unknown> : {};
    const shotContent = shot.content && typeof shot.content === 'object' && !Array.isArray(shot.content) ? shot.content as Record<string, unknown> : {};
    const shotFiles = Array.isArray(shotContent.referenceFileNames) ? shotContent.referenceFileNames.filter((value): value is string => typeof value === 'string') : null;
    const fileNameOf = (link: { assetVersion: { metadata: unknown }; asset: { name: string } }) => {
      const metadata = link.assetVersion.metadata && typeof link.assetVersion.metadata === 'object' && !Array.isArray(link.assetVersion.metadata) ? link.assetVersion.metadata as Record<string, unknown> : {};
      return String(metadata.fileName || metadata.imageName || link.asset.name);
    };
    const effectiveLinks = [...shot.links, ...shot.scene.links.filter(sceneLink => !shot.links.some(shotLink => shotLink.role === sceneLink.role && (shotLink.assetId === sceneLink.assetId || fileNameOf(shotLink) === fileNameOf(sceneLink))))];
    const attachments: { code: string; name: string; role: string; fileName: string; variant: string; designPrompt: string; assetVersionId: string | null; mediaPath: string | null }[] = shot.scene.references.filter(reference => reference.role !== 'voice' && (!shotFiles || shotFiles.includes(reference.fileName))).sort((a, b) => a.design.code.localeCompare(b.design.code) || a.fileName.localeCompare(b.fileName)).map(reference => {
      const pinned = effectiveLinks.find(link => link.role === reference.role && link.asset.logicalId === reference.design.code && link.assetVersion.storageKey && (link.assetVersion.metadata as Record<string, unknown>)?.fileName === reference.fileName);
      return { code: reference.design.code, name: reference.design.name, role: reference.role, fileName: reference.fileName, variant: reference.variant, designPrompt: reference.design.prompt, assetVersionId: pinned?.assetVersionId || null, mediaPath: pinned ? `/api/studio/assets/versions/${pinned.assetVersionId}/media` : null };
    });
    // Script-transfer imports can pin approved images without a production-map catalog.
    for (const link of effectiveLinks) {
      if (!link.assetVersion.storageKey) continue;
      const metadata = link.assetVersion.metadata && typeof link.assetVersion.metadata === 'object' && !Array.isArray(link.assetVersion.metadata) ? link.assetVersion.metadata as Record<string, unknown> : {};
      const fileName = typeof metadata.fileName === 'string' ? metadata.fileName : typeof metadata.imageName === 'string' ? metadata.imageName : link.asset.name;
      if (shotFiles && !shotFiles.includes(fileName)) continue;
      if (attachments.some(item => item.assetVersionId === link.assetVersionId && item.role === link.role)) continue;
      attachments.push({ code: link.asset.logicalId, name: link.asset.name, role: link.role, fileName, variant: String(metadata.variant || 'default'), designPrompt: link.assetVersion.markdown || '', assetVersionId: link.assetVersionId, mediaPath: `/api/studio/assets/versions/${link.assetVersionId}/media` });
    }
    const missingReferences = shotFiles ? shotFiles.filter(fileName => !attachments.some(item => item.fileName === fileName && item.assetVersionId)) : attachments.filter(item => !item.assetVersionId).map(item => item.fileName);
    const frameVersions = await this.db.assetVersion.findMany({ where: { id: { in: shot.frames.map(frame => frame.assetVersionId) }, storageKey: { not: null } }, select: { id: true } });
    const availableFrameIds = new Set(frameVersions.map(version => version.id));
    const firstFrame = shot.frames.find(frame => frame.role === 'first' && frame.status === 'READY' && availableFrameIds.has(frame.assetVersionId));
    const lastFrame = shot.frames.find(frame => frame.role === 'last' && frame.status === 'READY' && availableFrameIds.has(frame.assetVersionId));
    const bytePlusModel = selectedModel || configuredModel || bytePlusVideoModels[0].id;
    const bytePlusCapabilities = bytePlusVideoCapabilities(bytePlusModel);
    const missingPrerequisites: string[] = [];
    const approvedScript = shot.scene.episode.versions[0];
    if (!approvedScript) missingPrerequisites.push('phiên bản kịch bản tập đã duyệt');
    else if (shot.scene.updatedAt > approvedScript.createdAt) missingPrerequisites.push('duyệt lại kịch bản sau khi sửa shot hoặc cảnh');
    const imageIds = [...new Set(attachments.map(item => item.assetVersionId).filter((id): id is string => !!id))];
    const primaryImageId = firstFrame?.assetVersionId || imageIds[0] || null;
    const maxSeedanceImages = bytePlusCapabilities?.maxImages || 9;
    const requestedDuration = typeof shotContent.durationSec === 'number' && Number.isFinite(shotContent.durationSec) ? shotContent.durationSec : 5;
    const durationSec = overrides?.durationSec ?? (provider === 'wan' ? wanCapabilities?.durations.length === 1 || wanModel === 'wan2.5-i2v-preview' ? 5 : Math.max(wanCapabilities?.durations[0] || 2, Math.min(wanCapabilities?.durations.at(-1) || 15, Math.round(requestedDuration))) : Math.max(provider === 'viggle' ? 5 : provider === 'seedance' ? 4 : 3, Math.min(provider === 'seedance' ? bytePlusCapabilities?.maxDurationSec || 15 : 15, Math.round(requestedDuration))));
    const aspectRatio = overrides?.aspectRatio || project.aspectRatio;
    const sceneShots = await this.db.shot.findMany({ where: { sceneId: shot.sceneId }, orderBy: [{ order: 'asc' }, { id: 'asc' }], select: { id: true, stableId: true, content: true, order: true } });
    const shotIndex = sceneShots.findIndex(item => item.id === shotId);
    const previous = shotIndex > 0 ? sceneShots[shotIndex - 1] : null;
    const next = shotIndex >= 0 ? sceneShots[shotIndex + 1] : null;
    let prompt: string;
    try {
      prompt = composeShotVideoPrompt({
        stableId: shot.stableId, durationSec, aspectRatio, projectName: project.name,
        visualStyle: project.visualStyle || '', sceneTitle: shot.scene.title,
        sceneContent: content, shotContent,
        previous: previous ? { stableId: previous.stableId, content: previous.content && typeof previous.content === 'object' && !Array.isArray(previous.content) ? previous.content as Record<string, unknown> : {} } : null,
        next: next ? { stableId: next.stableId, content: next.content && typeof next.content === 'object' && !Array.isArray(next.content) ? next.content as Record<string, unknown> : {} } : null,
        hasFirstFrame: !!firstFrame, supportsAudio: provider === 'wan' ? wanCapabilities?.audio !== 'silent' : bytePlusCapabilities?.supportsAudio !== false,
        maxLength: provider === 'wan' ? wanCapabilities?.maxPromptChars || 1500 : videoPromptCharacterLimit(provider),
      });
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Không thể tạo prompt từ nội dung shot');
    }
    const userKey = await this.db.userProviderKey.findFirst({ where: { userId, provider: { in: provider === 'seedance' ? ['byteplus', 'bytedance'] : [provider] } }, select: { encryptedValue: true } });
    const configured = provider === 'wan' ? !!wanSettings?.keyConfigured && !!wanCapabilities : provider === 'kling' ? !!(userKey || process.env.KLING_API_KEY) : provider === 'viggle' ? !!(userKey || process.env.VIGGLE_API_KEY) : !!(userKey || process.env.BYTEPLUS_API_KEY || process.env.SEEDANCE_API_KEY) && !!bytePlusCapabilities;
    const paidEnabled = process.env.ENABLE_PAID_PROVIDERS === 'true';
    const balancedImageIds = [...new Set(['character', 'prop', 'background', 'effect'].flatMap(role => attachments.filter(item => item.role === role && item.assetVersionId).slice(0, 1).map(item => item.assetVersionId!)).concat(imageIds))];
    const submissionImageIds = provider === 'kling' || provider === 'wan' || provider === 'seedance' && bytePlusCapabilities?.imageMode === 'first_frame' ? primaryImageId ? [primaryImageId] : [] : provider === 'viggle' ? balancedImageIds.length ? balancedImageIds.slice(0, 4) : primaryImageId ? [primaryImageId] : [] : balancedImageIds.length ? balancedImageIds.slice(0, maxSeedanceImages) : primaryImageId ? [primaryImageId] : [];
    const projectImages = await this.db.assetVersion.findMany({ where: { asset: { projectId: project.id }, storageKey: { not: null } }, select: { id: true, assetId: true, versionNo: true, storageKey: true, metadata: true, asset: { select: { name: true, logicalId: true, type: true } } } });
    const currentImages = oldImageVersions(projectImages).current;
    if (!primaryImageId && !currentImages.length) missingPrerequisites.push('ảnh đã duyệt trong dự án');
    const imageChoices = currentImages.map(version => {
      const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
      return { id: version.id, assetId: version.assetId, assetName: version.asset.name, logicalId: version.asset.logicalId, type: version.asset.type, versionNo: version.versionNo, fileName: String(metadata.fileName || metadata.imageName || version.asset.name) };
    });
    const availableImageIds = [...new Set([...imageIds, ...effectiveLinks.filter(link => link.assetVersion.storageKey).map(link => link.assetVersionId), ...(firstFrame ? [firstFrame.assetVersionId] : []), ...imageChoices.map(choice => choice.id)])];
    const imageProvenance = await videoImageProvenance(this.db, project.id, availableImageIds);
    return { provider, ...guides[provider], projectId: project.id, sceneId: shot.sceneId, shotId, sourceStale: shot.status === 'STALE', scriptVersionId: approvedScript?.id || null, durationSec, aspectRatio, providerModel: provider === 'seedance' ? bytePlusModel : provider === 'wan' ? wanModel : provider === 'kling' ? 'kling-3.0' : 'viggle-h3', prompt, maxPromptChars: provider === 'wan' ? wanCapabilities?.maxPromptChars || 1500 : videoPromptCharacterLimit(provider), credentialSource: wanSettings?.keySource || null, wanRegion: wanSettings?.region || null, attachments, unresolvedReferences: missingReferences, firstFrameAssetVersionId: firstFrame?.assetVersionId || null, lastFrameAssetVersionId: lastFrame?.assetVersionId || null, submissionImageIds, availableImageIds, imageChoices, imageProvenance, maxReferenceImages: provider === 'viggle' ? 4 : provider === 'seedance' ? maxSeedanceImages : 1, missingPrerequisites: [...new Set(missingPrerequisites)], readyForManualHandoff: !missingPrerequisites.length, automaticSubmissionAvailable: configured && paidEnabled && !missingPrerequisites.length, providerConfigured: configured, paidEnabled };
  }
}
