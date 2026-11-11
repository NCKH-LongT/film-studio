import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { mapByteplusReferences, mapProductionReferences } from '../packages/schemas/src/production-map';
import { parseProductionScript } from '../packages/schemas/src/production-import';
import { parseImagePromptCatalog } from '../packages/schemas/src/image-prompts';

const catalog = parseImagePromptCatalog(readFileSync('examples/image-prompt-sample.txt', 'utf8'));
const script = `《mẫu》
Phần 1 — Mở đầu
Outline: Mira tìm đèn lồng ở sân ga.
Định dạng: 1 tập · 9:16
Character Bios:
Mira Vale — người giữ đèn lồng.
Bối cảnh và quy luật
Không đổi màu đèn lồng.
Episode 1
Tên tập — Sân ga
Số cảnh — 1 | Tổng — 60 giây
1-1 Day EXT. Sân ga
Timecode — 00:00–01:00 | 60 giây
Characters: Mira Vale
△ Mira tiến đến đèn lồng.
Mira Vale: Đèn ở đây.
`;

describe('production two-file intake', () => {
  it('parses episode, scene, timing and dialogue', () => {
    const parsed = parseProductionScript(script);
    expect(parsed.episodes).toHaveLength(1);
    expect(parsed.episodes[0]?.scenes[0]).toMatchObject({ number: '1-1', durationSec: 60, characters: ['Mira Vale'] });
    expect(parsed.episodes[0]?.scenes[0]?.dialogue).toContain('Đèn ở đây');
  });
  it('maps scene card and cast to exact image variants', () => {
    const refs = mapProductionReferences(parseProductionScript(script), catalog);
    expect(refs.map(ref => [ref.code, ref.fileName])).toEqual([['B01','Sân ga.png'],['C01','Mira Vale__B.png'],['P01','Đèn lồng đồng.png']]);
  });
  it('rejects broken timing and unmatched scene cards', () => {
    expect(() => parseProductionScript(script.replace('60 giây\nCharacters', '59 giây\nCharacters'))).toThrow('Timecode');
    expect(() => mapProductionReferences(parseProductionScript(script.replaceAll('1-1', '1-2')), catalog)).toThrow('không khớp');
  });
  it('does not require an image for a voice-only character', () => {
    const voiceCatalog = parseImagePromptCatalog(readFileSync('examples/image-prompt-sample.txt', 'utf8').replace('C01-B · Đạo cụ', 'C01 giọng · Đạo cụ'));
    expect(mapProductionReferences(parseProductionScript(script), voiceCatalog).find(ref => ref.code === 'C01')?.role).toBe('voice');
  });
  it('maps an approved BytePlus plan to the same scene references', () => {
    const source = parseProductionScript(script);
    const plan = { title: source.title, logline: source.outline, synopsis: source.outline, sourceFormat: 'byteplus' as const, rawScript: script,
      episodes: source.episodes.map(episode => ({ title: episode.title, scenes: episode.scenes.map(scene => ({ title: scene.number, sourceSceneNumber: scene.number, heading: scene.heading, characters: scene.characters, action: scene.action, dialogue: scene.dialogue })) })) };
    expect(mapByteplusReferences(plan, catalog)).toEqual(mapProductionReferences(source, catalog));
  });
});
