import { describe, expect, it } from 'vitest';
import { subtitlesFromWords } from '../apps/media-worker/src/audio-subtitles';

describe('subtitles generated from speech timestamps', () => {
  it('starts at actual speech, follows the clip offset and leaves silent gaps blank', () => {
    const result = subtitlesFromWords([
      { start: 2.1, end: 2.4, word: 'Hello' },
      { start: 2.45, end: 2.8, word: 'Martin.' },
      { start: 4.2, end: 4.5, word: 'Come' },
      { start: 4.55, end: 4.9, word: 'here.' },
    ], 9, 5);
    expect(result).toEqual([
      { startSec: 11.1, endSec: 12, text: 'Hello Martin.' },
      { startSec: 13.2, endSec: 14, text: 'Come here.' },
    ]);
  });

  it('splits long speech into at most two short lines per card', () => {
    const words = Array.from({ length: 18 }, (_, i) => ({ start: i * 0.2, end: i * 0.2 + 0.18, word: `word${i}` }));
    const cues = subtitlesFromWords(words, 0, 5);
    expect(cues).toHaveLength(3);
    expect(cues.every(cue => cue.text.split('\n').length <= 2 && cue.text.split('\n').every(line => line.split(' ').length <= 5))).toBe(true);
    expect(cues.map(cue => cue.text).join(' ').replace(/\s+/gu, ' ')).toBe(words.map(word => word.word).join(' '));
    expect(cues[0]!.endSec).toBe(cues[1]!.startSec);
  });

  it('does not invent text for clips without detected speech', () => {
    expect(subtitlesFromWords([], 10, 5)).toEqual([]);
  });
});
