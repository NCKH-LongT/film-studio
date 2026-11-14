type StoryContent = Record<string, unknown>;

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function opening(value: string, limit = 260) {
  const first = value.split(/(?<=[.!?])\s+/u)[0]?.trim() || '';
  if (first.length <= limit) return first;
  const words = first.slice(0, limit + 1).match(/^.*\s/u)?.[0]?.trim();
  return words ? `${words}…` : '';
}

export function composeShotVideoPrompt(input: {
  stableId: string;
  durationSec: number;
  aspectRatio: string;
  projectName: string;
  visualStyle: string;
  sceneTitle: string;
  sceneContent: StoryContent;
  shotContent: StoryContent;
  previous?: { stableId: string; content: StoryContent } | null;
  next?: { stableId: string; content: StoryContent } | null;
  hasFirstFrame: boolean;
  supportsAudio: boolean;
  maxLength?: number;
}) {
  const { shotContent, sceneContent } = input;
  const action = text(shotContent.videoPrompt) || text(shotContent.motionPrompt) || text(shotContent.description) || text(shotContent.action) || text(sceneContent.action);
  if (!action) throw new Error('Shot chưa có mô tả hành động để tạo prompt video. Hãy bổ sung nội dung shot trong kịch bản.');
  const camera = text(shotContent.camera);
  const dialogue = text(shotContent.dialogue) || text(shotContent.spokenLines);
  const sceneDialogue = text(sceneContent.dialogue);
  const spoken = dialogue || (input.previous || input.next ? '' : sceneDialogue);
  const previousAction = input.previous ? text(input.previous.content.videoPrompt) || text(input.previous.content.motionPrompt) || text(input.previous.content.description) || text(input.previous.content.action) : '';
  const nextAction = input.next ? text(input.next.content.videoPrompt) || text(input.next.content.motionPrompt) || text(input.next.content.description) || text(input.next.content.action) : '';
  const explicitContinuity = text(shotContent.continuity);
  const sections = [
    `SHOT ${input.stableId} · ${input.durationSec}s · ${input.aspectRatio}. ${input.projectName}.`,
    `SETTING: ${text(sceneContent.heading) || input.sceneTitle}. Style: ${input.visualStyle || 'natural cinematic'}.`,
    input.hasFirstFrame ? 'START FRAME: Begin exactly from the supplied first frame.' : '',
    input.previous && previousAction ? `PREVIOUS SHOT ${input.previous.stableId}: ${opening(previousAction)} Continue positions and motion across the cut.` : '',
    `ACTION AND CAMERA:\n${action}${camera ? `\nCamera: ${camera}` : ''}`,
    explicitContinuity ? `CONTINUITY: ${explicitContinuity}` : '',
    input.next && nextAction ? `CONTINUITY INTO ${input.next.stableId}: The next shot starts with ${opening(nextAction)} End this clip on the action described above so movement can continue across the cut; do not perform the next shot's action here.` : '',
    'TIMING: Perform the shot actions in the written order at natural speed within the selected duration. Preserve any source timecodes above. End on the final scripted movement; do not insert a pose hold, freeze, speed ramp, montage or extra action.',
    input.supportsAudio ? spoken ? `DIALOGUE / AUDIO: ${spoken}. Speak only the scripted lines with natural timing; do not add dialogue.` : 'AUDIO: Follow any dialogue and sounds explicitly written in the shot action; do not invent dialogue or music.' : '',
    'REFERENCES: Keep the approved character identity, wardrobe, props, setting and screen direction consistent with the supplied images. No captions or readable text.',
  ].filter(Boolean);
  const prompt = sections.join('\n\n');
  const maxLength = input.maxLength ?? 4000;
  if (prompt.length > maxLength) throw new Error(`Prompt của ${input.stableId} dài ${prompt.length} ký tự, vượt giới hạn ${maxLength} của Film Studio. Hãy rút gọn nội dung shot hoặc chia thành hai shot; hệ thống không cắt giữa câu hành động.`);
  return prompt;
}
