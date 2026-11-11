export type ProductionScene = {
  number: string; heading: string; location: string; timeOfDay: 'Day' | 'Night'; setting: 'INT' | 'EXT';
  startSec: number; endSec: number; durationSec: number; characters: string[]; action: string; dialogue: string;
};
export type ProductionEpisode = { number: number; title: string; declaredScenes: number | null; durationSec: number | null; scenes: ProductionScene[] };
export type ProductionScript = { title: string; part: string; outline: string; format: string; characterBios: string; worldRules: string; targetEpisodeCount: number | null; aspectRatio: '9:16' | '16:9' | null; episodes: ProductionEpisode[] };

function seconds(value: string) {
  const match = value.match(/^(\d{2}):(\d{2})$/);
  if (!match || Number(match[2]) >= 60) throw new Error(`Timecode không hợp lệ: ${value}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** The production-script format with Episode/Tên tập/Số cảnh/Timecode used by the two-file intake. */
export function parseProductionScript(source: string): ProductionScript {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!text || text.length > 150_000) throw new Error('Kịch bản phải có 1–150000 ký tự');
  const lines = text.split('\n');
  const title = lines[0]?.trim().match(/^《(.+?)》$/)?.[1]?.trim();
  if (!title) throw new Error('Dòng đầu phải là 《Tên phim》');
  const episodes: ProductionEpisode[] = [];
  let episode: ProductionEpisode | null = null;
  let scene: (ProductionScene & { actions: string[]; dialogues: string[] }) | null = null;
  const front = { part: '', outline: '', format: '', characterBios: [] as string[], worldRules: [] as string[] };
  let section: 'bios' | 'rules' | null = null;
  const fail = (line: number, message: string): never => { throw new Error(`Dòng ${line}: ${message}`); };
  function finishScene(line: number) {
    if (!scene) return;
    if (!scene.characters.length || !scene.actions.length || !scene.durationSec) fail(line, `Cảnh ${scene.number} thiếu Characters, hành động hoặc timecode`);
    const { actions, dialogues, ...saved } = scene;
    episode!.scenes.push({ ...saved, action: actions.join('\n'), dialogue: dialogues.join('\n') });
    scene = null;
  }
  function finishEpisode(line: number) {
    finishScene(line);
    if (!episode) return;
    if (!episode.scenes.length) fail(line, `Episode ${episode.number} không có cảnh`);
    if (episode.declaredScenes !== null && episode.scenes.length !== episode.declaredScenes) fail(line, `Episode ${episode.number} khai báo sai số cảnh`);
    let previousEnd = 0;
    for (const item of episode.scenes) {
      if (item.startSec !== previousEnd) fail(line, `Timecode cảnh ${item.number} không nối tiếp`);
      previousEnd = item.endSec;
    }
    if (episode.durationSec !== null && previousEnd !== episode.durationSec) fail(line, `Episode ${episode.number} sai tổng thời lượng`);
    episodes.push(episode);
    episode = null;
  }
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const ep = line.match(/^Episode\s+(\d+)$/i);
    if (ep) {
      finishEpisode(i + 1);
      const number = Number(ep[1]);
      if (!number || episodes.some(item => item.number === number)) fail(i + 1, 'Số tập trùng hoặc không hợp lệ');
      episode = { number, title: `Episode ${number}`, declaredScenes: null, durationSec: null, scenes: [] };
      section = null;
      continue;
    }
    if (!episode) {
      if (/^Phần\s+\d+/i.test(line)) { front.part = line; section = null; }
      else if (/^Outline\s*:/i.test(line)) { front.outline = line.replace(/^Outline\s*:/i, '').trim(); section = null; }
      else if (/^Định dạng\s*:/i.test(line)) { front.format = line.replace(/^Định dạng\s*:/i, '').trim(); section = null; }
      else if (/^Character Bios\s*:?$/i.test(line)) section = 'bios';
      else if (/^Bối cảnh và quy luật\s*$/i.test(line)) section = 'rules';
      else if (section === 'bios') front.characterBios.push(line);
      else if (section === 'rules') front.worldRules.push(line);
      else fail(i + 1, 'Nội dung ngoài phần mở đầu hoặc Episode');
      continue;
    }
    const titleLine = line.match(/^Tên tập\s*[—–-]\s*(.+)$/i);
    if (titleLine && !scene) { episode.title = titleLine[1]!.trim(); continue; }
    const countLine = line.match(/^Số cảnh\s*[—–-]\s*(\d+)\s*\|\s*Tổng\s*[—–-]\s*(\d+)\s*giây/i);
    if (countLine && !scene) { episode.declaredScenes = Number(countLine[1]); episode.durationSec = Number(countLine[2]); continue; }
    const heading = line.match(/^(\d+)-(\d+)\s+(Day|Night)\s+(INT|EXT)\.\s+(.+)$/i);
    if (heading) {
      finishScene(i + 1);
      if (Number(heading[1]) !== episode.number) fail(i + 1, 'Mã cảnh không khớp Episode');
      const number = `${heading[1]}-${heading[2]}`;
      if (episode.scenes.some(item => item.number === number)) fail(i + 1, 'Mã cảnh trùng');
      scene = { number, heading: line, location: heading[5]!.trim(), timeOfDay: heading[3]!.toLowerCase() === 'day' ? 'Day' : 'Night', setting: heading[4]!.toUpperCase() as 'INT' | 'EXT', startSec: 0, endSec: 0, durationSec: 0, characters: [], action: '', dialogue: '', actions: [], dialogues: [] };
      continue;
    }
    const currentScene = scene;
    if (!currentScene) throw new Error(`Dòng ${i + 1}: Thiếu dòng mở cảnh trước: ${line.slice(0, 50)}`);
    const time = line.match(/^Timecode\s*[—–-]\s*(\d{2}:\d{2})\s*[–—-]\s*(\d{2}:\d{2})\s*\|\s*(\d+)\s*giây/i);
    if (time) {
      currentScene.startSec = seconds(time[1]!); currentScene.endSec = seconds(time[2]!); currentScene.durationSec = Number(time[3]);
      if (currentScene.endSec <= currentScene.startSec || currentScene.durationSec !== currentScene.endSec - currentScene.startSec) fail(i + 1, 'Timecode và số giây không khớp');
      continue;
    }
    const cast = line.match(/^Characters\s*:\s*(.+)$/i);
    if (cast) { currentScene.characters = cast[1]!.split(/[,、]/).map(name => name.trim()).filter(Boolean); continue; }
    if (/^△/.test(line) || /^【/.test(line)) currentScene.actions.push(line);
    else if (/^[^:]{1,120}:\s*\S/.test(line)) currentScene.dialogues.push(line);
    else currentScene.actions.push(line);
  }
  finishEpisode(lines.length);
  if (!front.outline || !episodes.length) throw new Error('Thiếu Outline hoặc Episode');
  const expected = front.format.match(/(\d+)\s*tập/i);
  if (expected && Number(expected[1]) !== episodes.length) throw new Error('Số tập không khớp Định dạng');
  const ratio = front.format.match(/\b(9:16|16:9)\b/);
  return { title, part: front.part, outline: front.outline, format: front.format, characterBios: front.characterBios.join('\n'), worldRules: front.worldRules.join('\n'), targetEpisodeCount: expected ? Number(expected[1]) : null, aspectRatio: ratio ? ratio[1] as '9:16' | '16:9' : null, episodes };
}
