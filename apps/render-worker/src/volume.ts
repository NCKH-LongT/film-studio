export type VolumePoint = { atSec: number; volume: number };

// The timeline API validates values; generate an expression with numeric values only.
export function volumeFilter(base: number, points: VolumePoint[] = []) {
  if (!points.length) return `volume=${base}`;
  const sorted = [...points].sort((a, b) => a.atSec - b.atSec);
  const entries = sorted[0]!.atSec > 0 ? [{ atSec: 0, volume: base }, ...sorted] : sorted;
  let expression = String(entries.at(-1)!.volume);
  for (let i = entries.length - 2; i >= 0; i--) {
    const left = entries[i]!, right = entries[i + 1]!;
    const delta = right.atSec - left.atSec;
    expression = `if(lt(t\\,${right.atSec})\\,${left.volume}+(${right.volume}-${left.volume})*(t-${left.atSec})/${delta}\\,${expression})`;
  }
  return `volume='${expression}':eval=frame`;
}
