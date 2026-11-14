import { describe, expect, it } from 'vitest';
import { buildScriptSubtitles, subtitleCards, type ScriptSubtitleSource } from '../apps/web/src/components/timeline-script-subtitles';

const source = (shotContent: unknown, sceneDialogue = '', shotCount = 1): ScriptSubtitleSource => ({
  id: 'shot-1', stableId: 'EP01-SC01-SH01', content: shotContent,
  scene: { content: { dialogue: sceneDialogue }, _count: { shots: shotCount } },
});
const takes = [{ id: 'take-1', shot: { id: 'shot-1' } }];
const clips = [{ takeId: 'take-1', trimStartSec: 0, durationSec: 9 }];

describe('automatic timeline subtitles', () => {
  it('splits a long line into sequential cards of no more than two five-word lines', () => {
    const cards = subtitleCards('Một hai ba bốn năm sáu bảy tám chín mười mười một mười hai mười ba mười bốn');
    expect(cards.length).toBe(2);
    expect(cards.every(card => card.split('\n').length <= 2 && card.split('\n').every(line => line.split(' ').length <= 5))).toBe(true);
    expect(cards.join(' ').replace(/\s+/gu, ' ')).toBe('Một hai ba bốn năm sáu bảy tám chín mười mười một mười hai mười ba mười bốn');
  });

  it('uses explicit shot speech times, divides long speech and ends at next cue or 0.2 seconds later', () => {
    const result = buildScriptSubtitles(clips, takes, [source({ dialogueCues: [
      { startSec: 1, endSec: 5, text: 'Một hai ba bốn năm sáu bảy tám chín mười mười một' },
      { startSec: 5, endSec: 7, text: 'Tôi hiểu rồi' },
    ] })], 25);
    expect(result.subtitles).toHaveLength(3);
    expect(result.subtitles[0]!.startSec).toBe(1);
    expect(result.subtitles[0]!.endSec).toBe(result.subtitles[1]!.startSec);
    expect(result.subtitles[1]!.endSec).toBe(5);
    expect(result.subtitles[2]!.endSec).toBe(7.2);
  });

  it('extracts quoted speech with prompt timecodes and follows a trimmed clip', () => {
    const result = buildScriptSubtitles([{ takeId: 'take-1', trimStartSec: 3, durationSec: 4 }], takes, [source({ motionPrompt: '00–03s: Martin walks. 03–06s: Martin asks, “Is it for sale?” 06–09s: Ada replies, “It has waited.”' })], 25);
    expect(result.subtitles.map(cue => cue.text)).toEqual(['Is it for sale?', 'It has waited.']);
    expect(result.subtitles[0]!.startSec).toBe(0);
    expect(result.subtitles[1]!.startSec).toBe(3);
    expect(result.subtitles[1]!.endSec).toBe(4);
  });

  it('converts scene-relative shot timecodes to the selected take position', () => {
    const result = buildScriptSubtitles([{ takeId: 'take-1', trimStartSec: 0, durationSec: 5 }], takes,
      [source({ startSec: 9, endSec: 14, motionPrompt: '09–12s: Ada says, “Come inside.” 12–14s: Martin replies, “I am here.”' })], 25);
    expect(result.subtitles.map(cue => cue.startSec)).toEqual([0, 3]);
  });

  it('shows consecutive speakers in one timed passage one after another', () => {
    const result = buildScriptSubtitles(clips, takes, [source({ motionPrompt: '00–06s: Martin asks, “Is it for sale?” Ada replies, “It is.”' })], 25);
    expect(result.subtitles.map(cue => cue.text)).toEqual(['Is it for sale?', 'It is.']);
    expect(result.subtitles[0]!.endSec).toBe(result.subtitles[1]!.startSec);
  });

  it('does not assign scene dialogue to one of multiple shots without evidence', () => {
    const result = buildScriptSubtitles(clips, takes, [source({ motionPrompt: 'Martin enters the shop.' }, 'Ada: This belongs to the next shot.', 2)], 25);
    expect(result.subtitles).toEqual([]);
    expect(result.skipped).toEqual(['EP01-SC01-SH01']);
  });

  it('uses scene dialogue for a single-shot scene and leaves silent scenes blank', () => {
    expect(buildScriptSubtitles(clips, takes, [source({}, 'Martin: Chào Ada.')], 25).subtitles[0]?.text).toBe('Chào Ada.');
    expect(buildScriptSubtitles(clips, takes, [source({}, '[Cảnh không lời thoại.]')], 25).subtitles).toEqual([]);
  });
});
