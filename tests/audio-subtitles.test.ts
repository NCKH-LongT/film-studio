import { describe, expect, it } from 'vitest';
import { reconcileScriptDialogue, subtitlesFromWords } from '../apps/media-worker/src/audio-subtitles';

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
    expect(cues).toHaveLength(2);
    expect(cues.every(cue => cue.text.split('\n').length <= 2 && cue.text.split('\n').every(line => line.split(' ').length <= 7))).toBe(true);
    expect(cues.map(cue => cue.text).join(' ').replace(/\s+/gu, ' ')).toBe(words.map(word => word.word).join(' '));
    expect(cues[0]!.endSec).toBe(cues[1]!.startSec);
  });

  it('does not invent text for clips without detected speech', () => {
    expect(subtitlesFromWords([], 10, 5)).toEqual([]);
  });

  it('corrects matching dialogue from the script while keeping Whisper word times', () => {
    const words = [{ start: 0.4, end: 0.7, word: 'Is' }, { start: 0.7, end: 1, word: 'it' }, { start: 1, end: 1.3, word: 'for' }, { start: 1.3, end: 1.7, word: 'sale' }];
    expect(subtitlesFromWords(words, 5, 3, 'Martin: Is it for sale?')).toEqual([{ startSec: 5.4, endSec: 6.9, text: 'Is it for sale?' }]);
    expect(reconcileScriptDialogue(words, 'Ada: The window is closed.')).toEqual(words);
  });
});
