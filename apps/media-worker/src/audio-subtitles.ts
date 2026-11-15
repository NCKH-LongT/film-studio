export type SpeechWord = { start: number; end: number; word: string };
export type SubtitleCue = { startSec: number; endSec: number; text: string };

function normalized(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

function near(a: string, b: string) {
  if (a === b) return true;
  if (!a || !b || Math.abs(a.length - b.length) > 2 || Math.min(a.length, b.length) < 4) return false;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const saved = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + Number(a[i - 1] !== b[j - 1]));
      previous = saved;
    }
  }
  return row[b.length]! <= (Math.max(a.length, b.length) > 7 ? 2 : 1);
}

/** Use the approved dialogue for spelling and punctuation only when the recognized speech matches it. */
export function reconcileScriptDialogue(words: SpeechWord[], dialogue: string): SpeechWord[] {
  const script = dialogue.replace(/\b[A-ZÀ-Ỵ][\p{L}\p{M}.'’-]*(?:\s+[A-ZÀ-Ỵ][\p{L}\p{M}.'’-]*){0,2}:\s*/gu, ' ').split(/\s+/u).filter(Boolean);
  if (!script.length || !words.length || script.length > 160 || words.length > 160) return words;
  const a = words.map(word => normalized(word.word)), b = script.map(normalized);
  const width = b.length + 1;
  const scores = new Uint16Array((a.length + 1) * width);
  for (let i = 0; i <= a.length; i++) scores[i * width] = i;
  for (let j = 0; j <= b.length; j++) scores[j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    scores[i * width + j] = Math.min(scores[(i - 1) * width + j]! + 1, scores[i * width + j - 1]! + 1, scores[(i - 1) * width + j - 1]! + (near(a[i - 1]!, b[j - 1]!) ? 0 : 2));
  }
  let i = a.length, j = b.length;
  const replacements = new Map<number, string>();
  while (i > 0 && j > 0) {
    if (near(a[i - 1]!, b[j - 1]!) && scores[i * width + j] === scores[(i - 1) * width + j - 1]) {
      replacements.set(i - 1, script[j - 1]!); i--; j--;
    } else if (scores[i * width + j] === scores[(i - 1) * width + j]! + 1) i--;
    else j--;
  }
  if (replacements.size < Math.max(2, Math.ceil(Math.min(a.length, b.length) * 0.5))) return words;
  return words.map((word, index) => replacements.has(index) ? { ...word, word: replacements.get(index)! } : word);
}

/** Convert word timestamps from the audio into short, readable caption cards. */
export function subtitlesFromWords(words: SpeechWord[], offset: number, clipDuration: number, scriptDialogue = ''): SubtitleCue[] {
  const valid = reconcileScriptDialogue(words.filter(w => Number.isFinite(w.start) && Number.isFinite(w.end) && w.end > w.start && w.word.trim() && w.start < clipDuration).sort((a, b) => a.start - b.start), scriptDialogue);
  const cards: SpeechWord[][] = [];
  let card: SpeechWord[] = [];
  let lineWords = 0, lineLength = 0, linesUsed = 1;
  for (const word of valid) {
    const value = word.word.trim();
    const pause = card.length && word.start - card.at(-1)!.end > 0.7;
    if (pause) {
      cards.push(card); card = []; lineWords = 0; lineLength = 0; linesUsed = 1;
    }
    if (card.length && (lineWords >= 7 || lineLength + value.length + 1 > 36)) {
      if (linesUsed === 2) { cards.push(card); card = []; linesUsed = 1; }
      else linesUsed++;
      lineWords = 0; lineLength = 0;
    }
    card.push(word);
    lineWords++; lineLength += value.length + (lineWords > 1 ? 1 : 0);
    if (card.length >= 14) { cards.push(card); card = []; lineWords = 0; lineLength = 0; linesUsed = 1; }
  }
  if (card.length) cards.push(card);
  const round = (seconds: number) => Math.round(seconds * 1000) / 1000;
  return cards.map((items, index) => {
    const lines: string[] = [];
    let line: string[] = [], length = 0;
    for (const item of items) {
      const value = item.word.trim();
      if (line.length && (line.length >= 7 || length + value.length + 1 > 36)) { lines.push(line.join(' ')); line = []; length = 0; }
      line.push(value); length += value.length + (line.length > 1 ? 1 : 0);
    }
    if (line.length) lines.push(line.join(' '));
    const nextStart = cards[index + 1]?.[0]?.start ?? clipDuration;
    const startSec = round(offset + Math.max(0, items[0]!.start));
    const endSec = round(offset + Math.min(clipDuration, nextStart, items.at(-1)!.end + 0.2));
    return { startSec, endSec: Math.min(offset + clipDuration, Math.max(startSec + 0.04, endSec)), text: lines.join('\n') };
  }).filter(cue => cue.startSec < offset + clipDuration);
}
