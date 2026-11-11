export type ImagePromptKind = 'CHARACTER' | 'PROP' | 'LOCATION' | 'IMAGE';
export type ImagePromptEntry = { code: string; name: string; kind: ImagePromptKind; scenes: string; body: string; aspectRatio: string };
export type ImageSceneCard = { scene: string; heading: string; castAndProps: string; note: string; references: string[] };
export type ImagePromptCatalog = { title: string; style: string; productionNotes: string; entries: ImagePromptEntry[]; scenes: ImageSceneCard[] };
const codePattern = /^([CPBF]\d{2})\s*\|\s*([^|\n]+?)(?:\s*\|\s*(.*))?$/;
const scenePattern = /^(\d{1,3}-\d{1,3})\s*[·•]\s*(.+)$/;
const kindOf = (code: string): ImagePromptKind => ({ C: 'CHARACTER', P: 'PROP', B: 'LOCATION', F: 'IMAGE' })[code[0]!] as ImagePromptKind;
const ratioOf = (code: string) => ({ C: '2:3', P: '16:9', B: '9:16', F: '16:9' })[code[0]!]!;
function between(lines: string[], start: string, end: string) {
  const a = lines.findIndex(line => line.trim() === start);
  const b = lines.findIndex((line, i) => i > a && line.trim() === end);
  return a < 0 || b < 0 ? '' : lines.slice(a + 1, b).join('\n').trim();
}
function refs(text: string) {
  const expanded = text.replace(/\b([CPBF])(\d{2})\s*[–—]\s*\1(\d{2})\b/g, (_, prefix: string, from: string, to: string) => {
    const a = Number(from), b = Number(to);
    return b < a || b - a > 40 ? `${prefix}${from}` : Array.from({ length: b - a + 1 }, (_, i) => `${prefix}${String(a + i).padStart(2, '0')}`).join(', ');
  });
  return [...new Set((expanded.match(/\b[CPBF]\d{2}(?:-[A-Za-z0-9]+)?\b/g) || []).map(code => code.toUpperCase()))];
}
export function parseImagePromptCatalog(source: string): ImagePromptCatalog {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!text || text.length > 150_000) throw new Error('Bộ prompt phải có 1–150000 ký tự');
  const lines = text.split('\n');
  const title = lines[0]!.trim().slice(0, 180);
  const style = between(lines, 'Phong cách chung', 'Chữ và dấu cần ghép hậu kỳ');
  const productionNotes = between(lines, 'Chữ và dấu cần ghép hậu kỳ', 'Nhân vật và phục trang');
  if (!style) throw new Error('Thiếu mục Phong cách chung');
  const detailStart = lines.findIndex(line => line.trim() === 'Nhân vật và phục trang');
  const sceneStart = lines.findIndex(line => line.trim() === 'Tra cứu theo từng cảnh');
  if (detailStart < 0 || sceneStart < 0) throw new Error('Thiếu danh mục chi tiết hoặc Tra cứu theo từng cảnh');
  const entries: ImagePromptEntry[] = [];
  let current: ImagePromptEntry | null = null;
  for (const line of lines.slice(detailStart + 1, sceneStart)) {
    const match = line.match(codePattern);
    if (match) {
      current = { code: match[1]!, name: match[2]!.trim(), kind: kindOf(match[1]!), scenes: (match[3] || '').trim(), body: '', aspectRatio: ratioOf(match[1]!) };
      if (entries.some(entry => entry.code === current!.code)) throw new Error(`Mã trùng: ${current.code}`);
      entries.push(current);
    } else if (current && line.trim() && !['Đạo cụ', 'Cảnh nền', 'Lớp hình ảnh dùng trong các cảnh siêu nhiên'].includes(line.trim())) current.body += `${current.body ? '\n' : ''}${line.trim()}`;
  }
  if (!entries.length || entries.some(entry => !entry.body)) throw new Error('Danh mục ảnh thiếu mã hoặc nội dung prompt');
  const scenes: ImageSceneCard[] = [];
  for (let i = sceneStart + 1; i < lines.length; i++) {
    const match = lines[i]!.match(scenePattern);
    if (!match) continue;
    const castAndProps = lines[i + 1]?.trim() || '';
    const note = lines[i + 2]?.trim() || '';
    scenes.push({ scene: match[1]!, heading: match[2]!.trim(), castAndProps, note, references: refs(`${match[2]} ${castAndProps}`) });
  }
  return { title, style, productionNotes, entries, scenes };
}
export function parseReferenceFileName(fileName: string, groupName: string) {
  if (!/\.(png|jpe?g|webp)$/i.test(fileName)) return null;
  const base = fileName.replace(/\.(png|jpe?g|webp)$/i, '');
  if (base === groupName) return { variant: 'default', versionTag: null };
  if (!base.startsWith(`${groupName}__`)) return null;
  const parts = base.slice(groupName.length + 2).split('__');
  if (!parts.every(part => /^[A-Za-z0-9][A-Za-z0-9-]{0,50}$/.test(part))) return null;
  const last = parts.at(-1)!;
  const versionTag = /^v\d{2,}$/i.test(last) ? parts.pop()! : null;
  return { variant: parts.join('__') || 'default', versionTag };
}
export function referenceFileName(name: string, variant = 'default') {
  if (variant === 'default' || !variant.trim()) return `${name}.png`;
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,50}(?:__[A-Za-z0-9][A-Za-z0-9-]{0,50})*$/.test(variant)) throw new Error('Hậu tố biến thể không hợp lệ');
  return `${name}__${variant}.png`;
}
export function composeImagePrompt(catalog: ImagePromptCatalog, input: { code?: string; variant?: string; scene?: string }) {
  if (input.code) {
    const entry = catalog.entries.find(entry => entry.code === input.code!.toUpperCase());
    if (!entry) throw new Error(`Không tìm thấy mã ${input.code}`);
    const requestedVariant = input.variant?.trim() || 'default';
    const variant = /^(default|mặc định|mac dinh)$/i.test(requestedVariant) ? 'default' : requestedVariant;
    const fileName = referenceFileName(entry.name, variant);
    const references = [
      ...(variant === 'default' ? [] : [referenceFileName(entry.name)]),
      ...refs(entry.body).filter(code => code !== entry.code).map(code => {
        const [baseCode, referencedVariant] = code.split('-');
        const dependency = catalog.entries.find(item => item.code === baseCode);
        return dependency ? referenceFileName(dependency.name, referencedVariant || 'default') : `MISSING:${code}`;
      }),
    ];
    const prompt = [
      `Create exactly one reference image for ${entry.code} — ${entry.name}.`,
      `Aspect ratio ${entry.aspectRatio}.`,
      `Shared style: ${catalog.style}`,
      `Item design: ${entry.body}`,
      variant === 'default' ? 'Create the default reference.' : `Create variant ${variant}. Preserve identity, geometry and scale from the approved default reference of ${entry.name}.`,
      references.length ? `Attach these exact approved references: ${references.map(name => `REF("${name.replace(/\.png$/i, '')}")`).join(', ')}. If a required reference is unavailable, report its name and wait; never silently substitute another variant.` : '',
      catalog.productionNotes ? `Continuity and typography: ${catalog.productionNotes}` : '',
      `Save as ${fileName} in folder ${entry.name}. Return the actual image file or its verified Drive file ID. Do not claim it was saved without checking the file.`
    ].filter(Boolean).join('\n\n');
    return { mode: 'asset' as const, code: entry.code, name: entry.name, kind: entry.kind, variant, fileName, aspectRatio: entry.aspectRatio, prompt, references: [...new Set(references)] };
  }
  if (input.scene) {
    const scene = catalog.scenes.find(card => card.scene === input.scene);
    if (!scene) throw new Error(`Không tìm thấy cảnh ${input.scene}`);
    const references = scene.references.map(ref => {
      const [code, variant] = ref.split('-');
      const entry = catalog.entries.find(item => item.code === code);
      return entry ? referenceFileName(entry.name, variant || 'default') : `MISSING:${ref}`;
    });
    const prompt = [
      `Create exactly one cinematic scene image for scene ${scene.scene}, vertical 9:16.`,
      `Shared style: ${catalog.style}`,
      `Scene setup: ${scene.heading}\n${scene.castAndProps}\n${scene.note}`,
      `Attach these exact reference image files before generation: ${references.map(name => `REF("${name.replace(/\.png$/i, '')}")`).join(', ')}. If a required reference is unavailable, report its name and wait; never silently substitute another variant.`,
      catalog.productionNotes ? `Continuity and typography: ${catalog.productionNotes}` : '',
      `Keep the same faces, costumes, prop geometry and set layout. Return the actual image file for review. Do not claim it was saved without checking the file.`
    ].filter(Boolean).join('\n\n');
    return { mode: 'scene' as const, scene: scene.scene, aspectRatio: '9:16', prompt, references };
  }
  throw new Error('Cần mã ảnh hoặc mã cảnh');
}
