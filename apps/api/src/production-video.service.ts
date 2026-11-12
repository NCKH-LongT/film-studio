import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db } from './db';
import { StudioService } from './studio.service';

type Provider = 'viggle' | 'kling' | 'seedance';
const guides: Record<Provider, { workflow: string; guidance: string; docs: string }> = {
  viggle: { workflow: 'H3 / Reference to Video', guidance: 'Use approved reference images with the shot motion prompt. Viggle-Animate instead requires a driving video; this package targets the reference video workflow.', docs: 'https://viggle.ai/developers' },
  kling: { workflow: 'Image to Video', guidance: 'Supply an approved first frame for the image-to-video task. Additional character/prop/background files are continuity references for preparation; use a separately verified multi-reference workflow if the selected model supports it.', docs: 'https://kling.ai/document-api/apiReference/model/imageToVideo' },
  seedance: { workflow: 'Reference to Video', guidance: 'Attach the approved images as reference_image inputs. The supported count and media roles depend on the selected Seedance model; verify them before paid submission.', docs: 'https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api' },
};

@Injectable()
export class ProductionVideoService {
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService) {}
  async compose(userId: string, shotId: string, selected: string, overrides?: { durationSec: number; aspectRatio?: string }) {
    if (!['viggle','kling','seedance'].includes(selected)) throw new BadRequestException('Provider phải là viggle, kling hoặc seedance');
    const provider = selected as Provider;
    const shot = await this.db.shot.findUnique({ where: { id: shotId }, include: {
      scene: { include: { episode: { include: { project: true, versions: { where: { status: 'APPROVED' }, orderBy: { versionNo: 'desc' }, take: 1 } } }, references: { include: { design: true } }, links: { include: { assetVersion: true, asset: true } } } },
      frames: true,
    } });
    if (!shot) throw new NotFoundException();
    const project = shot.scene.episode.project;
    await this.studio.project(userId, project.id);
    const content = shot.scene.content && typeof shot.scene.content === 'object' && !Array.isArray(shot.scene.content) ? shot.scene.content as Record<string, unknown> : {};
    const shotContent = shot.content && typeof shot.content === 'object' && !Array.isArray(shot.content) ? shot.content as Record<string, unknown> : {};
    const shotFiles = Array.isArray(shotContent.referenceFileNames) ? shotContent.referenceFileNames.filter((value): value is string => typeof value === 'string') : null;
    const bible = project.bible && typeof project.bible === 'object' && !Array.isArray(project.bible) ? project.bible as Record<string, unknown> : {};
    const voiceCharacters = shot.scene.references.filter(reference => reference.role === 'voice').map(reference => reference.design.name);
    const attachments = shot.scene.references.filter(reference => reference.role !== 'voice' && (!shotFiles || shotFiles.includes(reference.fileName))).sort((a, b) => a.design.code.localeCompare(b.design.code) || a.fileName.localeCompare(b.fileName)).map(reference => {
      const pinned = shot.scene.links.find(link => link.role === reference.role && link.asset.logicalId === reference.design.code && link.assetVersion.storageKey && (link.assetVersion.metadata as Record<string, unknown>)?.fileName === reference.fileName);
      return { code: reference.design.code, name: reference.design.name, role: reference.role, fileName: reference.fileName, variant: reference.variant, designPrompt: reference.design.prompt, assetVersionId: pinned?.assetVersionId || null, mediaPath: pinned ? `/api/studio/assets/versions/${pinned.assetVersionId}/media` : null };
    });
    const missingReferences = shotFiles ? shotFiles.filter(fileName => !attachments.some(item => item.fileName === fileName && item.assetVersionId)) : attachments.filter(item => !item.assetVersionId).map(item => item.fileName);
    const frameVersions = await this.db.assetVersion.findMany({ where: { id: { in: shot.frames.map(frame => frame.assetVersionId) }, storageKey: { not: null } }, select: { id: true } });
    const availableFrameIds = new Set(frameVersions.map(version => version.id));
    const firstFrame = shot.frames.find(frame => frame.role === 'first' && frame.status === 'READY' && availableFrameIds.has(frame.assetVersionId));
    const lastFrame = shot.frames.find(frame => frame.role === 'last' && frame.status === 'READY' && availableFrameIds.has(frame.assetVersionId));
    const missingPrerequisites = [...missingReferences];
    const approvedScript = shot.scene.episode.versions[0];
    if (!approvedScript) missingPrerequisites.push('phiên bản kịch bản tập đã duyệt');
    if (shot.status === 'STALE') missingPrerequisites.push('shot đang STALE; cập nhật nguồn trước khi dựng');
    const imageIds = [...new Set(attachments.map(item => item.assetVersionId).filter((id): id is string => !!id))];
    const primaryImageId = firstFrame?.assetVersionId || imageIds[0] || null;
    if (!primaryImageId) missingPrerequisites.push('ảnh đầu hoặc first frame đã duyệt cho shot');
    const seedance25 = /^dreamina-seedance-2-5-/.test(process.env.SEEDANCE_MODEL || '');
    const maxSeedanceImages = seedance25 ? 30 : 9;
    if (provider === 'seedance' && attachments.length > maxSeedanceImages) missingPrerequisites.push(`quá ${maxSeedanceImages} ảnh tham chiếu cho model Seedance đang cấu hình`);
    const requestedDuration = typeof shotContent.durationSec === 'number' && Number.isFinite(shotContent.durationSec) ? shotContent.durationSec : 5;
    const durationSec = overrides?.durationSec ?? Math.max(provider === 'viggle' ? 5 : provider === 'seedance' ? 4 : 3, Math.min(provider === 'seedance' && seedance25 ? 30 : 15, Math.round(requestedDuration)));
    const aspectRatio = overrides?.aspectRatio || project.aspectRatio;
    const prompt = [
      `Create one ${aspectRatio} cinematic video shot, ${durationSec} seconds, for ${project.name}.`,
      provider === 'kling' ? 'Animate from the approved first frame; preserve its composition.' : provider === 'viggle' ? 'Animate the characters and camera from the attached visual references.' : 'Use the attached images as subject and location references; keep continuity across this shot.',
      `Episode ${shot.scene.episode.number}, scene ${String(content.sourceSceneNumber || shot.scene.stableId)}, shot ${shot.stableId}. ${String(content.heading || shot.scene.title)}.`,
      `Visual style: ${project.visualStyle || 'natural cinematic continuity'}.`,
      typeof shotContent.imagePrompt === 'string' ? `Still frame: ${shotContent.imagePrompt.slice(0, 900)}` : '',
      `Shot beat and motion: ${String(shotContent.description || content.action || '').slice(0, 700)}`,
      `Scene continuity: ${String(content.imageSceneNote || '').slice(0, 500)}. Keep blocking, costume, prop geometry and set layout consistent with the exact references.`,
      `Characters: ${Array.isArray(content.characters) ? content.characters.join(', ') : ''}.`,
      voiceCharacters.length ? `Voice only, no visual reference image required: ${voiceCharacters.join(', ')}.` : '',
      attachments.length ? `Reference designs and roles:\n${attachments.map(item => `${item.code} (${item.role}, ${item.variant}) — ${item.name}: ${item.designPrompt.slice(0, 350)}`).join('\n')}` : '',
      `Dialogue context (for timing only; add final voice and legible text in post): ${String(content.dialogue || '').slice(0, 700)}`,
      typeof bible.worldRules === 'string' ? `World rules: ${bible.worldRules.slice(0, 900)}` : '',
      provider === 'seedance' && attachments.length ? `Use the uploaded reference images matching: ${attachments.map(item => item.fileName).join(', ')}. Never substitute another variant if a file is missing.` : '',
    ].filter(Boolean).join('\n\n').slice(0, provider === 'kling' ? 2500 : 4000);
    const configured = provider === 'kling' ? !!process.env.KLING_API_KEY : provider === 'viggle' ? !!process.env.VIGGLE_API_KEY : !!process.env.SEEDANCE_API_KEY && /^dreamina-seedance-2[-.]/.test(process.env.SEEDANCE_MODEL || '');
    const paidEnabled = process.env.ENABLE_PAID_PROVIDERS === 'true';
    const submissionImageIds = provider === 'seedance' ? imageIds.length ? imageIds : primaryImageId ? [primaryImageId] : [] : primaryImageId ? [primaryImageId] : [];
    return { provider, ...guides[provider], projectId: project.id, sceneId: shot.sceneId, shotId, scriptVersionId: approvedScript?.id || null, durationSec, aspectRatio, providerModel: provider === 'seedance' ? process.env.SEEDANCE_MODEL || '' : provider === 'kling' ? 'kling-3.0' : 'viggle-h3', prompt, attachments, firstFrameAssetVersionId: firstFrame?.assetVersionId || null, lastFrameAssetVersionId: lastFrame?.assetVersionId || null, submissionImageIds, missingPrerequisites: [...new Set(missingPrerequisites)], readyForManualHandoff: !missingPrerequisites.length, automaticSubmissionAvailable: configured && paidEnabled && !missingPrerequisites.length, providerConfigured: configured, paidEnabled };
  }
}
