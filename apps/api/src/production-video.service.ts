import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db } from './db';
import { StudioService } from './studio.service';
import { bytePlusVideoCapabilities, bytePlusVideoModels } from '@film/schemas';
import { videoImageProvenance } from './video-image-provenance';
import { oldImageVersions } from './asset-version-retention';

type Provider = 'viggle' | 'kling' | 'seedance';
const guides: Record<Provider, { workflow: string; guidance: string; docs: string }> = {
  viggle: { workflow: 'Reference to Video / First Frame', guidance: 'Chế độ ảnh tham chiếu gửi tối đa 4 ảnh nhân vật, props và bối cảnh; chế độ first frame chỉ gửi ảnh đầu và ảnh cuối nếu có.', docs: 'https://docs.viggle.ai/v1/api-reference/videos/create-from-reference-video' },
  kling: { workflow: 'Image to Video', guidance: 'Supply an approved first frame for the image-to-video task. Additional character/prop/background files are continuity references for preparation; use a separately verified multi-reference workflow if the selected model supports it.', docs: 'https://kling.ai/document-api/apiReference/model/imageToVideo' },
  seedance: { workflow: 'BytePlus ModelArk · Reference to Video', guidance: 'Gửi ảnh đã duyệt lên BytePlus ModelArk theo thứ tự, nhận MP4 về Film Studio để xem và duyệt take.', docs: 'https://docs.byteplus.com/en/docs/ModelArk/create-video-generation-task-api' },
};

@Injectable()
export class ProductionVideoService {
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService) {}
  async compose(userId: string, shotId: string, selected: string, overrides?: { durationSec: number; aspectRatio?: string }, selectedModel?: string) {
    if (!['viggle','kling','seedance'].includes(selected)) throw new BadRequestException('Provider phải là viggle, kling hoặc seedance');
    const provider = selected as Provider;
    const configuredModel = process.env.BYTEPLUS_MODEL || process.env.SEEDANCE_MODEL || '';
    if (provider === 'seedance' && (selectedModel === 'seedance-1-5-pro-251215' || !selectedModel && configuredModel === 'seedance-1-5-pro-251215')) throw new BadRequestException('Seedance 1.5 Pro đã ngừng cung cấp từ 11/11/2026; chọn Seedance 2.0 Mini hoặc model còn hoạt động');
    if (selectedModel && (provider !== 'seedance' || selectedModel !== configuredModel && !bytePlusVideoModels.some(model => model.id === selectedModel))) throw new BadRequestException('Model BytePlus không được hỗ trợ trong luồng ảnh tham chiếu');
    const shot = await this.db.shot.findUnique({ where: { id: shotId }, include: {
      scene: { include: { episode: { include: { project: true, versions: { where: { status: 'APPROVED' }, orderBy: { versionNo: 'desc' }, take: 1 } } }, references: { include: { design: true } }, links: { include: { assetVersion: true, asset: true } } } },
      frames: true, links: { include: { assetVersion: true, asset: true } },
    } });
    if (!shot) throw new NotFoundException();
    const project = shot.scene.episode.project;
    await this.studio.project(userId, project.id);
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
    const durationSec = overrides?.durationSec ?? Math.max(provider === 'viggle' ? 5 : provider === 'seedance' ? 4 : 3, Math.min(provider === 'seedance' ? bytePlusCapabilities?.maxDurationSec || 15 : 15, Math.round(requestedDuration)));
    const aspectRatio = overrides?.aspectRatio || project.aspectRatio;
    const sceneShots = await this.db.shot.findMany({ where: { sceneId: shot.sceneId }, orderBy: [{ order: 'asc' }, { id: 'asc' }], select: { id: true, stableId: true, content: true, order: true } });
    const shotIndex = sceneShots.findIndex(item => item.id === shotId);
    const previous = shotIndex > 0 ? sceneShots[shotIndex - 1] : null;
    const previousContent = previous?.content && typeof previous.content === 'object' && !Array.isArray(previous.content) ? previous.content as Record<string, unknown> : {};
    const sceneLines = typeof content.dialogue === 'string' ? content.dialogue.split(/\n+/).map(line => line.trim()).filter(Boolean) : [];
    const assignedLines = sceneShots.length ? sceneLines.filter((_, index) => index % sceneShots.length === shotIndex) : [];
    const spoken = String(shotContent.dialogue || shotContent.spokenLines || assignedLines.join(' ') || '').trim();
    const shotBeat = String(shotContent.videoPrompt || shotContent.motionPrompt || shotContent.description || shotContent.action || content.action || '').trim() || 'A subtle natural movement in the established scene';
    const priorBeat = String(previousContent.description || previousContent.action || '').trim();
    const continuity = previous ? `Previous shot ${previous.stableId} ended after: ${priorBeat.slice(0, 180) || 'the established action'}. Start this shot from the same character positions, wardrobe, props, lighting and camera direction; bridge the motion naturally.` : 'Establish the starting positions, wardrobe, props and lighting clearly for the next shot.';
    const prompt = [
      `SHOT ${shot.stableId} · ${durationSec}s · ${aspectRatio}. ${project.name}.`,
      `SETTING: ${String(content.heading || shot.scene.title).slice(0, 180)}. Style: ${String(project.visualStyle || 'natural cinematic').slice(0, 120)}.`,
      `CONTINUITY: ${continuity} This is an independent generation request; use only the supplied images and this written continuity, never assume the model remembers another clip.${firstFrame ? ' Start exactly from the supplied first frame.' : ''}`,
      `ACTION AND CAMERA: ${shotBeat.slice(0, 560)}. ${typeof shotContent.camera === 'string' ? `Camera: ${shotContent.camera.slice(0, 180)}.` : ''}`,
      `TIMING: 0–1s settle into the pose; 1–${Math.max(2, durationSec - 1)}s perform one continuous action at normal human speed; final second hold a stable pose for the next shot. Natural physics. No time-lapse, montage, speed ramp, jump cut or sudden camera cut.`,
      spoken && bytePlusCapabilities?.supportsAudio !== false ? `DIALOGUE / AUDIO: ${spoken.slice(0, 420)}. Speak only these lines in this shot, with natural timing; preserve the original language and speaker. Do not add extra dialogue.` : 'AUDIO: No spoken line assigned to this shot; do not invent dialogue. Add any narration or subtitles in post-production.',
      `REFERENCES: Preserve the character identity, wardrobe, props and set layout shown in approved images. Keep a consistent screen direction. Do not add readable text or captions to the video.`,
    ].filter(Boolean).join('\n\n').slice(0, 2400);
    const userKey = await this.db.userProviderKey.findFirst({ where: { userId, provider: { in: provider === 'seedance' ? ['byteplus', 'bytedance'] : [provider] } }, select: { encryptedValue: true } });
    const configured = provider === 'kling' ? !!(userKey || process.env.KLING_API_KEY) : provider === 'viggle' ? !!(userKey || process.env.VIGGLE_API_KEY) : !!(userKey || process.env.BYTEPLUS_API_KEY || process.env.SEEDANCE_API_KEY) && !!bytePlusCapabilities;
    const paidEnabled = process.env.ENABLE_PAID_PROVIDERS === 'true';
    const balancedImageIds = [...new Set(['character', 'prop', 'background', 'effect'].flatMap(role => attachments.filter(item => item.role === role && item.assetVersionId).slice(0, 1).map(item => item.assetVersionId!)).concat(imageIds))];
    const submissionImageIds = provider === 'kling' || provider === 'seedance' && bytePlusCapabilities?.imageMode === 'first_frame' ? primaryImageId ? [primaryImageId] : [] : provider === 'viggle' ? balancedImageIds.length ? balancedImageIds.slice(0, 4) : primaryImageId ? [primaryImageId] : [] : balancedImageIds.length ? balancedImageIds.slice(0, maxSeedanceImages) : primaryImageId ? [primaryImageId] : [];
    const projectImages = await this.db.assetVersion.findMany({ where: { asset: { projectId: project.id }, storageKey: { not: null } }, select: { id: true, assetId: true, versionNo: true, storageKey: true, metadata: true, asset: { select: { name: true, logicalId: true, type: true } } } });
    const currentImages = oldImageVersions(projectImages).current;
    if (!primaryImageId && !currentImages.length) missingPrerequisites.push('ảnh đã duyệt trong dự án');
    const imageChoices = currentImages.map(version => {
      const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
      return { id: version.id, assetId: version.assetId, assetName: version.asset.name, logicalId: version.asset.logicalId, type: version.asset.type, versionNo: version.versionNo, fileName: String(metadata.fileName || metadata.imageName || version.asset.name) };
    });
    const availableImageIds = [...new Set([...imageIds, ...effectiveLinks.filter(link => link.assetVersion.storageKey).map(link => link.assetVersionId), ...(firstFrame ? [firstFrame.assetVersionId] : []), ...imageChoices.map(choice => choice.id)])];
    const imageProvenance = await videoImageProvenance(this.db, project.id, availableImageIds);
    return { provider, ...guides[provider], projectId: project.id, sceneId: shot.sceneId, shotId, sourceStale: shot.status === 'STALE', scriptVersionId: approvedScript?.id || null, durationSec, aspectRatio, providerModel: provider === 'seedance' ? bytePlusModel : provider === 'kling' ? 'kling-3.0' : 'viggle-h3', prompt, attachments, unresolvedReferences: missingReferences, firstFrameAssetVersionId: firstFrame?.assetVersionId || null, lastFrameAssetVersionId: lastFrame?.assetVersionId || null, submissionImageIds, availableImageIds, imageChoices, imageProvenance, maxReferenceImages: provider === 'viggle' ? 4 : provider === 'seedance' ? maxSeedanceImages : 1, missingPrerequisites: [...new Set(missingPrerequisites)], readyForManualHandoff: !missingPrerequisites.length, automaticSubmissionAvailable: configured && paidEnabled && !missingPrerequisites.length, providerConfigured: configured, paidEnabled };
  }
}
