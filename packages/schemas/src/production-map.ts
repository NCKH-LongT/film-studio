import { parseReferenceFileName, referenceFileName, type ImagePromptCatalog, type ImagePromptEntry } from './image-prompts.js';
import type { ProductionScript, ProductionScene } from './production-import.js';
import type { filmPlanSchema } from './index.js';
import type { z } from 'zod';

export type PlannedReference = { sceneNumber: string; code: string; name: string; kind: ImagePromptEntry['kind']; variant: string; fileName: string; role: 'character' | 'prop' | 'background' | 'effect' | 'voice'; source: 'scene-card' | 'script-cast' | 'scene-note' | 'shot-file' };

function variantFor(code: string, scene: ProductionScene, cardHeading: string, explicit?: string) {
  if (explicit) return explicit;
  if (code === 'B01' && scene.timeOfDay === 'Night') return 'night';
  if (code === 'B09') return /mở cửa sổ/i.test(cardHeading) ? 'B' : 'A';
  return 'default';
}

export function mapProductionReferences(script: ProductionScript, catalog: ImagePromptCatalog): PlannedReference[] {
  const scenes = script.episodes.flatMap(episode => episode.scenes);
  const cards = new Map(catalog.scenes.map(card => [card.scene, card]));
  if (cards.size !== scenes.length || scenes.some(scene => !cards.has(scene.number))) throw new Error('Danh sách cảnh trong kịch bản và bộ prompt ảnh không khớp');
  const entries = new Map(catalog.entries.map(entry => [entry.code, entry]));
  const result: PlannedReference[] = [];
  for (const scene of scenes) {
    const card = cards.get(scene.number)!;
    const planned = new Map<string, PlannedReference>();
    const add = (code: string, explicit: string | undefined, source: PlannedReference['source']) => {
      const entry = entries.get(code);
      if (!entry) throw new Error(`Cảnh ${scene.number} gọi mã ảnh không có trong danh mục: ${code}`);
      const variant = variantFor(code, scene, card.heading, explicit);
      const voiceOnly = entry.kind === 'CHARACTER' && new RegExp(`\\b${code}\\s+giọng\\b`, 'i').test(card.castAndProps);
      const role = voiceOnly ? 'voice' : entry.kind === 'CHARACTER' ? 'character' : entry.kind === 'LOCATION' ? 'background' : entry.kind === 'PROP' ? 'prop' : 'effect';
      const key = `${code}:${variant}`;
      planned.set(key, { sceneNumber: scene.number, code, name: entry.name, kind: entry.kind, variant, fileName: referenceFileName(entry.name, variant), role, source });
    };
    for (const ref of card.references) {
      const [code, variant] = ref.split('-');
      add(code!, variant, 'scene-card');
    }
    for (const character of scene.characters) {
      const entry = catalog.entries.find(item => item.kind === 'CHARACTER' && (item.name === character || item.name.split(',')[0] === character));
      if (!entry) throw new Error(`Cảnh ${scene.number} thiếu thiết kế nhân vật: ${character}`);
      if (![...planned.values()].some(item => item.code === entry.code)) add(entry.code, undefined, 'script-cast');
    }
    const note = `${card.note}\n${scene.action}`;
    if (/sương kính|đọng sương/i.test(note) && entries.has('F01')) add('F01', undefined, 'scene-note');
    if (/phản chiếu|bóng (?:trong|qua|Lucifer)|mặt gương/i.test(note) && entries.has('F02')) add('F02', undefined, 'scene-note');
    if (/ánh (?:mỏng|từ biệt)|ánh sáng quanh ông/i.test(note) && entries.has('F03')) add('F03', undefined, 'scene-note');
    if (![...planned.values()].some(item => item.role === 'background')) throw new Error(`Cảnh ${scene.number} thiếu mã bối cảnh B`);
    result.push(...planned.values());
  }
  return result;
}

/** Reuse the production mapping rules for scripts approved from MCP/AI Studio. */
export function mapByteplusReferences(plan: z.infer<typeof filmPlanSchema>, catalog: ImagePromptCatalog): PlannedReference[] {
  const scenes = plan.episodes.flatMap(episode => episode.scenes.map(scene => ({
    number: scene.sourceSceneNumber || '',
    timeOfDay: /\b(?:Night|Đêm)\b/i.test(scene.heading || '') ? 'Night' as const : 'Day' as const,
    characters: scene.characters || [],
    action: scene.action,
  })));
  if (scenes.some(scene => !scene.number)) throw new Error('Kịch bản BytePlus thiếu mã cảnh để gắn ảnh');
  const result = mapProductionReferences({ episodes: [{ scenes }] } as ProductionScript, catalog);
  for (const episode of plan.episodes) for (const scene of episode.scenes) for (const shot of scene.shots || []) for (const fileName of shot.referenceFileNames) {
    const match = catalog.entries.map(entry => ({ entry, parsed: parseReferenceFileName(fileName, entry.name) || parseReferenceFileName(fileName, entry.name.split(',')[0]!.trim()) })).find(value => value.parsed);
    if (!match) throw new Error(`Shot ${shot.sourceShotNumber} tham chiếu ảnh chưa có mã C/P/B/F: ${fileName}`);
    const role = match.entry.kind === 'CHARACTER' ? 'character' : match.entry.kind === 'PROP' ? 'prop' : match.entry.kind === 'LOCATION' ? 'background' : 'effect';
    const extension = fileName.split('.').at(-1)!.toLowerCase();
    const variant = `${match.parsed!.variant}${match.parsed!.versionTag ? `__${match.parsed!.versionTag}` : ''}${extension === 'png' ? '' : `__${extension}`}`;
    if (!result.some(item => item.sceneNumber === scene.sourceSceneNumber && item.code === match.entry.code && item.fileName === fileName)) result.push({ sceneNumber: scene.sourceSceneNumber!, code: match.entry.code, name: match.entry.name, kind: match.entry.kind, variant, fileName, role, source: 'shot-file' });
  }
  return result;
}
