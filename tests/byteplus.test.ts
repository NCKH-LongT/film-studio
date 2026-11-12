import { describe, expect, it } from 'vitest';
import { parseByteplusScript, parseImagePromptCatalog, mapByteplusReferences } from '../packages/schemas/src';
import { readFileSync } from 'node:fs';

const script = `《Rebirth: It's Still Her》
Outline: Jack travels to the past and must find a way home.
Character Bios: Jack, 30, a disciplined surgeon.
Episode 1: Crisis on Camera
Scene 1-1 Hospital Office/Corridor Day INT.
Characters: Jack, Emily
△ Jack stares at the monitor.
【Flashback】
△ He remembers the accident.
【Flashback】
VO: The patient needs help.
Jack (Calm): I'll be right there.
Scene 1-2 Night EXT. Riverside Plaza
Characters: Jack、Emily
△ Jack walks toward the river.
Emily: You came back.
Episode 2
2-1
Riverside Plaza, Day, EXT.
Characters: Jack
△ He sees the city again.
Jack (Relieved): I made it.`;

describe('BytePlus screenplay adaptation', () => {
  it('preserves scene numbering, headings, characters, action, dialogue and source text', () => {
    const plan = parseByteplusScript(script);
    expect(plan.sourceFormat).toBe('byteplus');
    expect(plan.episodes).toHaveLength(2);
    expect(plan.episodes[0]?.scenes[0]).toMatchObject({
      sourceSceneNumber: '1-1', heading: 'Hospital Office/Corridor Day INT.',
      characters: ['Jack', 'Emily']
    });
    expect(plan.episodes[0]?.scenes[0]?.dialogue).toContain('Jack (Calm):');
    expect(plan.episodes[1]?.scenes[0]?.heading).toBe('Riverside Plaza, Day, EXT.');
    expect(plan.rawScript).toBe(script);
  });
  it('rejects malformed scripts before they become reviewable drafts', () => {
    expect(() => parseByteplusScript(script.replace('《Rebirth: It\'s Still Her》', 'Rebirth'))).toThrow('First line');
    expect(() => parseByteplusScript(script.replace('1-1 Hospital Office/Corridor Day INT.', '1-1 Hospital Office'))).toThrow('heading needs');
    expect(() => parseByteplusScript(script.replace('Characters: Jack, Emily', ''))).toThrow('needs Characters');
    expect(() => parseByteplusScript(script.replace('Jack (Calm): I\'ll be right there.', '').replace('VO: The patient needs help.', ''))).toThrow('needs dialogue');
    expect(() => parseByteplusScript(script.replace('【Flashback】\n△ He remembers the accident.\n【Flashback】', '【Flashback】\n△ He remembers the accident.'))).toThrow('must be paired');
    expect(() => parseByteplusScript(script.replace('Scene 1-2', 'Scene 2-2'))).toThrow('match the episode');
  });
  it('keeps explicit shots, prompts, timecodes and exact reference filenames in the review draft', () => {
    const withShots = script.replace('Jack (Calm): I\'ll be right there.', `Jack (Calm): I'll be right there.
Shot 1-1-01 | 00:00-00:05
Image: Jack beside the monitor.
Motion: Slow push toward Jack.
Refs: Jack.png | Hospital Office.png
Shot 1-1-02 | 00:05-00:10
Ảnh tĩnh — Close-up of the monitor.
Chuyển động — The screen flickers.
Refs: Hospital Office.png`);
    const shots = parseByteplusScript(withShots).episodes[0]?.scenes[0]?.shots;
    expect(shots).toHaveLength(2);
    expect(shots?.[0]).toMatchObject({ sourceShotNumber: '1-1-01', startSec: 0, endSec: 5, referenceFileNames: ['Jack.png', 'Hospital Office.png'] });
    expect(shots?.[1]?.imagePrompt).toBe('Close-up of the monitor.');
    expect(() => parseByteplusScript(withShots.replace('Refs: Jack.png | Hospital Office.png', 'Refs: unknown.txt'))).toThrow();
    expect(() => parseByteplusScript(withShots.replace('Shot 1-1-02 | 00:05-00:10', 'Shot 1-2-02 | 00:05-00:10'))).toThrow('match the scene');
  });
  it('adds exact shot filenames to the scene map even when a scene card only lists the base code', () => {
    const catalog = parseImagePromptCatalog(readFileSync('examples/image-prompt-sample.txt', 'utf8'));
    const plan = parseByteplusScript(`《Mẫu》\nOutline: Mira đến sân ga.\nCharacter Bios: Mira Vale.\nEpisode 1\nScene 1-1 Night EXT. Sân ga\nCharacters: Mira Vale\n△ Mira bước qua sân ga.\nMira Vale: Ai ở đó?\nShot 1-1-01 | 00:00-00:05\nImage: Mira đứng trong bóng tối.\nMotion: Máy tiến chậm.\nRefs: Sân ga__night.png | Mira Vale__B.png | Mira Vale__B__front.png`);
    const mapped = mapByteplusReferences(plan, catalog);
    expect(mapped.some(item => item.fileName === 'Sân ga__night.png' && item.code === 'B01')).toBe(true);
    expect(mapped.some(item => item.fileName === 'Mira Vale__B.png' && item.code === 'C01')).toBe(true);
    expect(mapped.some(item => item.fileName === 'Mira Vale__B__front.png' && item.variant === 'B__front')).toBe(true);
    expect(() => mapByteplusReferences(parseByteplusScript(plan.rawScript!.replace('Mira Vale__B.png', 'Unknown.png')), catalog)).toThrow('chưa có mã');
  });
  it('accepts an explicitly silent scene without inventing voice dialogue', () => {
    const silent = script.replace('Emily: You came back.', '[Cảnh không lời thoại.]');
    expect(parseByteplusScript(silent).episodes[0]?.scenes[1]?.dialogue).toBe('');
  });
});
