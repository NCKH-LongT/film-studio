/** Keep subtitle lines inside the safe area of either video aspect ratio. */
export function wrapSubtitle(input: string, limit: number): string {
  return input.replace(/\r/g, '').trim().split('\n').map(line => wrapLine(line, limit)).join('\n');
}
function wrapLine(input: string, limit: number): string {
  const words = input.trim().split(/\s+/u).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const characters = Array.from(word);
    if (line && Array.from(`${line} ${word}`).length > limit) {
      lines.push(line);
      line = '';
    }
    while (characters.length > limit) lines.push(characters.splice(0, limit).join(''));
    const remainder = characters.join('');
    if (remainder) line = line ? `${line} ${remainder}` : remainder;
  }
  if (line) lines.push(line);
  return lines.join('\n');
}
