export type SpeechWord = { start: number; end: number; word: string };
export type SubtitleCue = { startSec: number; endSec: number; text: string };

/** Convert word timestamps from the audio into short, readable caption cards. */
export function subtitlesFromWords(words: SpeechWord[], offset: number, clipDuration: number): SubtitleCue[] {
  const valid = words.filter(w => Number.isFinite(w.start) && Number.isFinite(w.end) && w.end > w.start && w.word.trim() && w.start < clipDuration).sort((a, b) => a.start - b.start);
  const cards: SpeechWord[][] = [];
  let card: SpeechWord[] = [];
  let lineWords = 0, lineLength = 0, linesUsed = 1;
  for (const word of valid) {
    const value = word.word.trim();
    const pause = card.length && word.start - card.at(-1)!.end > 0.7;
    if (pause) {
      cards.push(card); card = []; lineWords = 0; lineLength = 0; linesUsed = 1;
    }
    if (card.length && (lineWords >= 5 || lineLength + value.length + 1 > 26)) {
      if (linesUsed === 2) { cards.push(card); card = []; linesUsed = 1; }
      else linesUsed++;
      lineWords = 0; lineLength = 0;
    }
    card.push(word);
    lineWords++; lineLength += value.length + (lineWords > 1 ? 1 : 0);
    if (card.length >= 10) { cards.push(card); card = []; lineWords = 0; lineLength = 0; linesUsed = 1; }
  }
  if (card.length) cards.push(card);
  const round = (seconds: number) => Math.round(seconds * 1000) / 1000;
  return cards.map((items, index) => {
    const lines: string[] = [];
    let line: string[] = [], length = 0;
    for (const item of items) {
      const value = item.word.trim();
      if (line.length && (line.length >= 5 || length + value.length + 1 > 26)) { lines.push(line.join(' ')); line = []; length = 0; }
      line.push(value); length += value.length + (line.length > 1 ? 1 : 0);
    }
    if (line.length) lines.push(line.join(' '));
    const nextStart = cards[index + 1]?.[0]?.start ?? clipDuration;
    const startSec = round(offset + Math.max(0, items[0]!.start));
    const endSec = round(offset + Math.min(clipDuration, nextStart, items.at(-1)!.end + 0.2));
    return { startSec, endSec: Math.min(offset + clipDuration, Math.max(startSec + 0.04, endSec)), text: lines.join('\n') };
  }).filter(cue => cue.startSec < offset + clipDuration);
}
