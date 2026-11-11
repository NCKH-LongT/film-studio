import { describe, expect, it } from 'vitest';
import { parseByteplusScript } from '../packages/schemas/src';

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
});
