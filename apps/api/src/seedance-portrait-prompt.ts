import type { ImagePromptCatalog } from '@film/schemas';
import { composeImagePrompt } from '@film/schemas';

export function composeSeedancePortraitWorkflow(catalog: ImagePromptCatalog, projectId: string, code: string, variant = 'default') {
  const image = composeImagePrompt(catalog, { code, variant });
  if (image.mode !== 'asset') throw new Error('Cần mã ảnh asset C/P/B/F');
  const portrait = image.kind === 'CHARACTER';
  const design = [
    image.prompt,
    portrait ? 'Depict an original fictional character. Use a distinctive illustrated or stylized cinematic design; do not imitate an identifiable real person, celebrity, or an uploaded human portrait. Keep clothing, hair, silhouette, and facial features consistent with the approved character description.' : 'Keep the asset design consistent with the approved project catalog.',
    'Create a clean single PNG reference image. Avoid logos, watermarks, and text embedded in the picture.'
  ].join('\n\n');
  const workInstruction = [
    `Film Studio projectId: ${projectId}. Create exactly one PNG named ${image.fileName} for catalog code ${image.code}, variant ${image.variant}.`,
    'Use the image prompt below. If an approved reference is required but unavailable, report its exact filename before generating.',
    design,
    `After creating the image in ChatGPT Work, attach the actual PNG and call film_upload_generated_image with projectId=${projectId}, catalogCode=${image.code}, variant=${image.variant}, prompt=<the image prompt above>, and the real file attachment. Report the returned batchId and itemId. The user must approve it in Film Studio Web → Review Inbox.`,
    'If ChatGPT cannot pass the PNG to the MCP tool, give the user the downloadable PNG and say it has not been uploaded. The user can create a pending item in Web → AI Studio → Prompt ảnh, then upload the PNG in Review Inbox.',
    'A ChatGPT Work image uploaded to Film Studio is a cross-platform image. It does not become a trusted ModelArk portrait asset. Do not promise Seedance will accept it or claim a moderation decision has changed.'
  ].join('\n\n');
  return {
    code: image.code, variant: image.variant, fileName: image.fileName, kind: image.kind,
    references: image.references, imagePrompt: design, workInstruction,
    modelArkGuidance: portrait
      ? 'For the documented ModelArk original-image route, generate a new text-to-image portrait with an eligible Seedream model under the same BytePlus account and use its unmodified original output URL while valid. Image-to-image edits and ChatGPT Work uploads are not eligible for that trust route. Preset digital characters or authorized real-person assets are separate routes. Provider checks can still reject any output.'
      : 'Use an approved asset reference where supported by the selected Seedance model. Provider checks can still reject any output.'
  };
}
