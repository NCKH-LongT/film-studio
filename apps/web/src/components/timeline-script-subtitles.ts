export type SubtitleCue = { startSec: number; endSec: number; text: string };
export type ScriptSubtitleSource = {
  id: string;
  stableId: string;
  content: unknown;
  scene: { content: unknown; _count: { shots: number } };
};
export type SubtitleClip = { takeId: string; trimStartSec: number; durationSec: number };
export type SubtitleTake = { id: string; shot: { id: string } };

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const words = (value: string) => value.trim().split(/\s+/u).filter(Boolean);
const round = (value: number, fps: number) => Math.round(value * fps) / fps;

/** Each generated card has at most two lines of at most five words each. */
export function subtitleCards(value: string): string[] {
  const tokens = words(value.replace(/\r/g, ' ').replace(/\n/g, ' '));
  const lines: string[] = [];
  let line: string[] = [];
  for (const token of tokens) {
    if (line.length === 5 || (line.length > 0 && [...line, token].join(' ').length > 36)) {
      lines.push(line.join(' ')); line = [];
    }
    line.push(token);
  }
  if (line.length) lines.push(line.join(' '));
  const cards: string[] = [];
  for (let i = 0; i < lines.length; i += 2) cards.push(lines.slice(i, i + 2).join('\n'));
  return cards;
}

type Dialogue = { text: string; startSec?: number; endSec?: number };
function parseTime(value: string): number {
  const parts = value.split(':').map(Number);
  return parts.length === 2 ? parts[0]! * 60 + parts[1]! : parts[0]!;
}
function dialogueLines(value: unknown): Dialogue[] {
  const lines = typeof value === 'string' ? value.split(/\n+/u) : Array.isArray(value) ? value : [];
  return lines.flatMap(item => {
    if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
      const obj = record(item);
      if (typeof obj.text !== 'string' || !obj.text.trim()) return [];
      return [{ text: obj.text.trim(), ...(typeof obj.startSec === 'number' && typeof obj.endSec === 'number' ? { startSec: obj.startSec, endSec: obj.endSec } : {}) }];
    }
    if (typeof item !== 'string') return [];
    const line = item.trim();
    if (!line || /^\[Cảnh không lời thoại\.?\]$/iu.test(line)) return [];
    const timed = line.match(/^\[?(\d{1,2}(?::\d{2})?)\s*[-–—]\s*(\d{1,2}(?::\d{2})?)s?\]?\s*:?\s*(?:[^:]{1,80}:\s*)?(.+)$/u);
    if (timed) return [{ startSec: parseTime(timed[1]!), endSec: parseTime(timed[2]!), text: timed[3]!.trim() }];
    return [{ text: line.replace(/^[^:]{1,80}:\s*/u, '').trim() }];
  }).filter(item => item.text.length > 0);
}
function promptDialogue(value: unknown): Dialogue[] {
  if (typeof value !== 'string') return [];
  const result: Dialogue[] = [];
  const ranges = [...value.matchAll(/(\d{1,2}(?::\d{2})?)\s*[-–—]\s*(\d{1,2}(?::\d{2})?)s?\s*:/gu)];
  const passages = ranges.length ? ranges.map((match, index) => ({
    text: value.slice(match.index! + match[0].length, ranges[index + 1]?.index ?? value.length),
    startSec: parseTime(match[1]!), endSec: parseTime(match[2]!),
  })) : [{ text: value, startSec: undefined, endSec: undefined }];
  for (const passage of passages) {
    // Only quoted speech next to a speaking verb is used; action/visual descriptions are not subtitles.
    const spoken = /\b(?:says?|asks?|replies|whispers?|shouts?|nói|hỏi|đáp|trả lời)\s*[,：:]?\s*["“‘]([^"”’]+)["”’]/giu;
    const found = [...passage.text.matchAll(spoken)].map(match => match[1]!.trim()).filter(Boolean);
    const totalWords = found.reduce((sum, text) => sum + words(text).length, 0);
    let elapsed = 0;
    for (const text of found) {
      const fraction = words(text).length / Math.max(1, totalWords);
      if (passage.startSec !== undefined && passage.endSec !== undefined) {
        const span = passage.endSec - passage.startSec;
        result.push({ text, startSec: passage.startSec + span * elapsed, endSec: passage.startSec + span * (elapsed + fraction) });
      } else result.push({ text });
      elapsed += fraction;
    }
  }
  return result;
}
function sourceDialogue(source: ScriptSubtitleSource): Dialogue[] {
  const shot = record(source.content);
  const explicit = dialogueLines(shot.dialogueCues ?? shot.dialogue ?? shot.spokenLines);
  if (explicit.length) return explicit;
  const prompt = promptDialogue(shot.motionPrompt ?? shot.videoPrompt ?? shot.description);
  if (prompt.length) return prompt;
  return source.scene._count.shots === 1 ? dialogueLines(record(source.scene.content).dialogue) : [];
}

/** Draft subtitle timing follows each clip. Unknown speech positions are estimates for review. */
export function buildScriptSubtitles(
  clips: SubtitleClip[], takes: SubtitleTake[], sources: ScriptSubtitleSource[], fps: number,
): { subtitles: SubtitleCue[]; skipped: string[] } {
  const takeShot = new Map(takes.map(take => [take.id, take.shot.id]));
  const byShot = new Map(sources.map(source => [source.id, source]));
  const subtitles: SubtitleCue[] = [], skipped: string[] = [];
  let offset = 0;
  for (const clip of clips) {
    const source = byShot.get(takeShot.get(clip.takeId) || '');
    const clipStart = offset, clipEnd = offset + clip.durationSec;
    offset = clipEnd;
    if (!source) { skipped.push(clip.takeId); continue; }
    const lines = sourceDialogue(source);
    if (!lines.length) { skipped.push(source.stableId); continue; }
    const cards = lines.flatMap(line => subtitleCards(line.text).map(text => ({ ...line, text })));
    const untimedDuration = cards.reduce((sum, card) => sum + Math.max(0.8, words(card.text).length / 2.5), 0);
    const shotContent = record(source.content);
    const sourceStart = typeof shotContent.startSec === 'number' && shotContent.startSec > 0 ? shotContent.startSec : 0;
    const sourceEnd = typeof shotContent.endSec === 'number' ? shotContent.endSec : 0;
    const sceneRelative = sourceStart > 0 && sourceEnd > sourceStart && lines.every(line => line.startSec === undefined || (line.startSec >= sourceStart && line.endSec! <= sourceEnd));
    const timeBase = sceneRelative ? sourceStart : 0;
    let cursor = 0;
    for (const line of lines) {
      const lineCards = subtitleCards(line.text);
      const durations = lineCards.map(text => Math.max(0.8, words(text).length / 2.5));
      const duration = durations.reduce((sum, value) => sum + value, 0);
      const timed = Number.isFinite(line.startSec) && Number.isFinite(line.endSec) && line.endSec! > line.startSec!;
      let lineCursor = timed ? line.startSec! - timeBase - clip.trimStartSec : cursor;
      for (let index = 0; index < lineCards.length; index++) {
        const span = timed ? (line.endSec! - line.startSec!) * durations[index]! / duration : Math.min(clip.durationSec, untimedDuration) * durations[index]! / untimedDuration;
        const start = lineCursor, end = start + span;
        lineCursor = end;
        const globalStart = Math.max(clipStart, clipStart + start);
        const globalEnd = Math.min(clipEnd, clipStart + end + 0.2);
        if (globalStart >= clipEnd || globalEnd <= clipStart) continue;
        subtitles.push({ startSec: round(globalStart, fps), endSec: round(globalEnd, fps), text: lineCards[index]! });
      }
      if (!timed) cursor = lineCursor;
    }
  }
  // An earlier card must disappear when a newer card starts, including adjacent timed speech.
  subtitles.sort((a, b) => a.startSec - b.startSec);
  for (let i = 0; i < subtitles.length - 1; i++) subtitles[i]!.endSec = Math.min(subtitles[i]!.endSec, subtitles[i + 1]!.startSec);
  return { subtitles: subtitles.filter(item => item.endSec > item.startSec), skipped };
}
