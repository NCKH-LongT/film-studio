import { createHash } from 'node:crypto';
import matter from 'gray-matter';
import { z } from 'zod';
export { paidVideoOptionsSchema, bytePlusVideoCapabilities, bytePlusVideoModels, wanVideoModels, wanVideoCapabilities, wanVideoDurationSupported, seedanceRejectedImageIndexes, videoPromptCharacterLimit } from './video-options';
export type { PaidVideoOptions } from './video-options';

export const assetTypes = ['CHARACTER', 'PROP', 'LOCATION', 'COSTUME', 'IMAGE', 'AUDIO', 'VIDEO'] as const;
export const driveImportInput = z.object({ folderUrl: z.string().trim().url().max(2048) }).strict();
export const projectInput = z.object({
  name: z.string().trim().min(1).max(120),
  synopsis: z.string().trim().max(5000).default(''),
  genre: z.string().trim().max(120).default(''),
  targetDurationMin: z.number().int().min(1).max(600).default(60),
  audience: z.string().trim().max(120).default(''),
  visualStyle: z.string().trim().max(500).default(''),
  language: z.string().trim().min(2).max(10).default('vi'),
  aspectRatio: z.enum(['16:9', '9:16']).default('16:9')
});
export const projectUpdateInput = projectInput.partial().refine(x => Object.keys(x).length > 0, 'At least one project field is required');
export const filmPlanSchema = z.object({
  title: z.string().trim().min(1).max(120),
  logline: z.string().trim().min(1).max(500),
  synopsis: z.string().trim().min(1).max(5000),
  sourceFormat: z.literal('byteplus').optional(),
  characterBios: z.string().max(5000).optional(),
  rawScript: z.string().max(100000).optional(),
  episodes: z.array(z.object({
    title: z.string().trim().min(1).max(120),
    scenes: z.array(z.object({
      title: z.string().trim().min(1).max(120),
      action: z.string().trim().min(1).max(10000),
      dialogue: z.string().max(8000),
      sourceSceneNumber: z.string().regex(/^\d+-\d+$/).optional(),
      heading: z.string().max(250).optional(),
      characters: z.array(z.string().trim().min(1).max(120)).max(40).optional(),
      shots: z.array(z.object({
        sourceShotNumber: z.string().regex(/^\d+-\d+-\d{2,3}$/),
        startSec: z.number().int().min(0), endSec: z.number().int().positive(),
        imagePrompt: z.string().trim().min(1).max(3000), motionPrompt: z.string().trim().min(1).max(5000),
        referenceFileNames: z.array(z.string().trim().regex(/^[^/\\]+\.(?:png|jpe?g|webp)$/i)).max(20)
      })).max(100).optional()
    })).min(1).max(30)
  })).min(1).max(24)
});

/** Parse the plain-text script format described by the project's BytePlus prompt reference. */
export function parseByteplusScript(input: string): z.infer<typeof filmPlanSchema> {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!text || text.length > 100000) throw new Error('Script must contain 1–100000 characters');
  const lines = text.split('\n');
  const titleMatch = lines[0]?.trim().match(/^《(.+?)》$/);
  if (!titleMatch) throw new Error('First line must be the film title in 《title》');
  type ShotDraft = { sourceShotNumber: string; startSec: number; endSec: number; imagePrompt: string; motionPrompt: string; referenceFileNames: string[] };
  type SceneDraft = { title: string; action: string[]; dialogue: string[]; sourceSceneNumber: string; heading: string; characters: string[]; shots: ShotDraft[] };
  type EpisodeDraft = { number: number; title: string; scenes: SceneDraft[] };
  const episodes: EpisodeDraft[] = [];
  const seenEpisodes = new Set<number>();
  const seenScenes = new Set<string>();
  const outline: string[] = [], bios: string[] = [];
  let front: 'outline'|'bios'|null = null;
  let episode: EpisodeDraft | null = null;
  let scene: SceneDraft | null = null;
  let shot: ShotDraft | null = null;
  let headingPending = false;
  const fail = (line: number, message: string): never => { throw new Error(`Line ${line}: ${message}`); };
  const setHeading = (heading: string, line: number) => {
    if (!scene) return fail(line, 'scene heading without a scene');
    const setting = heading.match(/\b(?:INT|EXT)\./i);
    const time = heading.match(/\b(?:Day|Night|Ngày|Đêm)\b/i);
    const location = heading.replace(/\b(?:INT|EXT)\./ig, '').replace(/\b(?:Day|Night|Ngày|Đêm)\b/ig, '').replace(/[,.\-\s/]+/g, ' ').trim();
    if (!setting || !time || !location) return fail(line, 'heading needs location, Day/Night and INT./EXT.');
    scene.heading = heading;
    scene.title = `${scene.sourceSceneNumber} ${location}`.slice(0, 120);
    headingPending = false;
  };
  const seconds = (clock: string, line: number) => { const [minutes, second] = clock.split(':').map(Number); if (second! >= 60) fail(line, 'shot timecode seconds must be below 60'); return minutes! * 60 + second!; };
  const finishShot = (line: number) => {
    if (!shot) return;
    if (!shot.imagePrompt || !shot.motionPrompt || !shot.referenceFileNames.length) fail(line, `shot ${shot.sourceShotNumber} needs Image, Motion and Refs`);
    scene!.shots.push(shot);
    shot = null;
  };
  const finishScene = (line: number) => {
    if (!scene) return;
    finishShot(line);
    if (headingPending || !scene.heading) fail(line, `scene ${scene.sourceSceneNumber} needs a heading`);
    if (!scene.characters.length) fail(line, `scene ${scene.sourceSceneNumber} needs Characters`);
    if (!scene.action.length) fail(line, `scene ${scene.sourceSceneNumber} needs action/visuals`);
    if (!scene.dialogue.length && !scene.action.some(value => /^\[Cảnh không lời thoại\.\]$/i.test(value))) fail(line, `scene ${scene.sourceSceneNumber} needs dialogue or [Cảnh không lời thoại.]`);
    for (let index = 1; index < scene.shots.length; index++) if (scene.shots[index]!.startSec < scene.shots[index - 1]!.endSec) fail(line, `scene ${scene.sourceSceneNumber} has overlapping shots`);
    episode!.scenes.push(scene);
    scene = null;
  };
  const finishEpisode = (line: number) => {
    finishScene(line);
    if (episode) {
      if (!episode.scenes.length) fail(line, `Episode ${episode.number} needs a scene`);
      episodes.push(episode);
      episode = null;
    }
  };
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const ep = line.match(/^(?:Episode|Tập)\s+(\d+)(?:\s*[:：]\s*(.+))?$/i);
    if (ep) {
      finishEpisode(i + 1);
      const number = Number(ep[1]);
      if (!number || seenEpisodes.has(number)) fail(i + 1, 'episode number must be unique and positive');
      seenEpisodes.add(number);
      episode = { number, title: (ep[2] || `Episode ${number}`).trim(), scenes: [] };
      front = null;
      continue;
    }
    if (!episode) {
      const header = line.match(/^(Outline|Character Bios)\s*:?[\s]*(.*)$/i);
      if (header) {
        front = header[1]!.toLowerCase() === 'outline' ? 'outline' : 'bios';
        if (header[2]) (front === 'outline' ? outline : bios).push(header[2].trim());
      } else if (front) (front === 'outline' ? outline : bios).push(line);
      else fail(i + 1, 'expected Outline, Character Bios or Episode');
      continue;
    }
    const sceneLine = line.match(/^(?:Scene\s+)?(\d+)-(\d+)(?:\s+(.+))?$/i);
    if (sceneLine) {
      finishScene(i + 1);
      const number = `${sceneLine[1]}-${sceneLine[2]}`;
      if (Number(sceneLine[1]) !== episode.number || seenScenes.has(number)) fail(i + 1, 'scene number must be unique and match the episode');
      seenScenes.add(number);
      scene = { title: number, action: [], dialogue: [], sourceSceneNumber: number, heading: '', characters: [], shots: [] };
      headingPending = true;
      if (sceneLine[3]) setHeading(sceneLine[3].trim(), i + 1);
      continue;
    }
    const currentScene = scene;
    if (!currentScene) throw new Error(`Line ${i + 1}: expected a numbered scene`);
    if (headingPending) { setHeading(line, i + 1); continue; }
    const characterLine = line.match(/^(?:Characters|Nhân vật)\s*:\s*(.+)$/i);
    if (characterLine) {
      currentScene.characters = characterLine[1]!.split(/[,、]/).map(name => name.trim()).filter(Boolean);
      continue;
    }
    const shotLine = line.match(/^Shot\s+(\d+-\d+)-(\d{2,3})\s*[|·]\s*(\d{2}:\d{2})\s*[-–—]\s*(\d{2}:\d{2})$/i);
    if (shotLine) {
      finishShot(i + 1);
      const sourceShotNumber = `${shotLine[1]}-${shotLine[2]}`;
      if (shotLine[1] !== currentScene.sourceSceneNumber || currentScene.shots.some(value => value.sourceShotNumber === sourceShotNumber)) fail(i + 1, 'shot number must be unique and match the scene');
      const startSec = seconds(shotLine[3]!, i + 1), endSec = seconds(shotLine[4]!, i + 1);
      if (endSec <= startSec) fail(i + 1, 'shot timecode must increase');
      shot = { sourceShotNumber, startSec, endSec, imagePrompt: '', motionPrompt: '', referenceFileNames: [] };
      continue;
    }
    if (shot) {
      const image = line.match(/^(?:Image|Ảnh tĩnh)\s*[:—–-]\s*(.+)$/i);
      const motion = line.match(/^(?:Motion|Chuyển động)\s*[:—–-]\s*(.+)$/i);
      const refs = line.match(/^Refs\s*:\s*(.+)$/i);
      if (image) { shot.imagePrompt = image[1]!.trim(); continue; }
      if (motion) { shot.motionPrompt = motion[1]!.trim(); continue; }
      if (refs) { shot.referenceFileNames = refs[1]!.split('|').map(value => value.trim()).filter(Boolean); continue; }
      fail(i + 1, `unexpected line inside shot ${shot.sourceShotNumber}`);
    }
    if (/^【(?:Flashback|Flash Forward)】$/i.test(line) || /^△/.test(line) || /^Cut to\s*:/i.test(line)) {
      currentScene.action.push(line);
      continue;
    }
    if (/^(?:VO|OS)\s*:\s*\S/i.test(line) || /^[^:]{1,120}(?:\s+\([^)]{1,80}\))?\s*:\s*\S/.test(line)) {
      currentScene.dialogue.push(line);
      continue;
    }
    currentScene.action.push(line);
  }
  finishEpisode(lines.length);
  if (!episodes.length) throw new Error('At least one Episode is required');
  for (const marker of ['Flashback', 'Flash Forward']) {
    const count = (text.match(new RegExp(`【${marker}】`, 'gi')) || []).length;
    if (count % 2) throw new Error(`【${marker}】 markers must be paired`);
  }
  const fallback = episodes.flatMap(ep => ep.scenes.flatMap(s => s.action)).join(' ').slice(0, 5000);
  const synopsis = (outline.join('\n').trim() || fallback).slice(0, 5000);
  const plan = {
    title: titleMatch[1]!.trim(), logline: synopsis.split(/(?<=[.!?。])\s/)[0]!.slice(0, 500), synopsis,
    sourceFormat: 'byteplus' as const, characterBios: bios.join('\n').slice(0, 5000), rawScript: text,
    episodes: episodes.map(ep => ({ title: ep.title, scenes: ep.scenes.map(s => ({ title: s.title, action: s.action.join('\n'), dialogue: s.dialogue.join('\n'), sourceSceneNumber: s.sourceSceneNumber, heading: s.heading, characters: s.characters, ...(s.shots.length ? { shots: s.shots } : {}) })) }))
  };
  return filmPlanSchema.parse(plan);
}
export const assetInput = z.object({ logicalId: z.string().regex(/^[A-Za-z0-9_-]{2,80}$/), type: z.enum(assetTypes), name: z.string().trim().min(1), description: z.string().default(''), metadata: z.record(z.string(), z.unknown()).default({}) });
export const manifestItem = z.object({ logicalId: z.string().regex(/^[A-Za-z0-9_-]{2,80}$/), type: z.string().min(1), path: z.string().min(1), mime: z.string().optional(), sha256: z.string().optional() });
export const exportManifest = z.object({ schemaVersion: z.literal('1.0'), projectKey: z.string(), exportId: z.string(), source: z.string(), items: z.array(manifestItem).max(500) });
export const sceneInput = z.object({ stableId: z.string().regex(/^[A-Za-z0-9_-]{2,80}$/), order: z.number().int().nonnegative(), title: z.string().min(1), content: z.record(z.string(), z.unknown()).default({}) });
export const shotInput = z.object({ stableId: z.string().regex(/^[A-Za-z0-9_-]{2,80}$/), order: z.number().int().nonnegative(), content: z.record(z.string(), z.unknown()).default({}) });
export const shotImportDocument = z.object({ schemaVersion: z.literal('1.0'), sceneStableId: z.string().regex(/^[A-Za-z0-9_-]{2,80}$/), shots: z.array(shotInput).min(1).max(100) }).strict();
export const jobInput = z.object({ projectId: z.string(), targetType: z.enum(['script','image','video']), targetId: z.string(), provider: z.string(), model: z.string(), workflow: z.string(), input: z.record(z.string(), z.unknown()), idempotencyKey: z.string().min(8) });
export const scriptPatch = z.object({ baseRevision: z.string(), summary: z.string().min(1), idempotencyKey: z.string().min(8), patch: z.array(z.object({ op: z.enum(['add','remove','replace']), path: z.string().regex(/^\/(markdown|scenes)(\/|$)/), value: z.unknown().optional() })).min(1).max(100) });

export function sha256(input: string | Uint8Array) { return createHash('sha256').update(input).digest('hex'); }
export function safeRelativePath(path: string) {
  if (!path || path.startsWith('/') || path.includes('\\') || path.split('/').some(part => !part || part === '..' || part === '.' || part.startsWith('.'))) throw new Error('Unsafe relative path');
  return path;
}
export function parseAssetMarkdown(text: string) {
  const { data, content } = matter(text);
  const parsed = assetDocumentSchema.parse(data);
  return { ...parsed, markdown: content.trim(), data };
}
const assetDocumentSchema = z.object({ schema_version: z.literal('1.0'), id: z.string().min(2), type: z.string().min(1), name: z.string().min(1), images: z.record(z.string(), z.unknown()).optional() });
export function parseAssetDocument(path: string, text: string) {
  if (/\.md$/i.test(path)) return parseAssetMarkdown(text);
  let data: unknown;
  if (/\.json$/i.test(path)) data = JSON.parse(text);
  else if (/\.ya?ml$/i.test(path)) data = matter(`---\n${text.trim()}\n---\n`).data;
  else throw new Error('Unsupported asset document');
  const parsed = assetDocumentSchema.parse(data);
  return { ...parsed, markdown: '', data: data as Record<string, unknown> };
}
export * from './image-prompts.js';
export * from './production-import.js';
export * from './production-map.js';
export * from './seedream-source.js';
export * from './script-transfer.js';
export * from './provider-credential';
