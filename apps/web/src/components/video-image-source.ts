export type ImageProvenance = { assetVersionId: string; fileName: string; sourceKind: string; source: 'seedream_text_to_image' | 'seedream_image_to_image' | 'other'; transfer: 'original_url' | 'base64'; reason: string; latestVersionId: string | null; isCurrent: boolean };

export function sourceLabel(image?: ImageProvenance) {
  if (!image) return 'Chưa xác minh nguồn ảnh';
  if (image.source === 'seedream_text_to_image') return image.transfer === 'original_url' ? 'Seedream text-to-image · URL gốc còn hạn' : image.reason === 'url_expired' ? 'Seedream text-to-image · URL gốc hết hạn, gửi Base64' : 'Seedream text-to-image · ảnh gốc không khớp, gửi Base64';
  if (image.source === 'seedream_image_to_image') return 'Seedream image-to-image · không thuộc nhóm ảnh chân dung tin cậy · gửi Base64';
  return `${image.sourceKind || 'Nguồn khác'} · gửi Base64`;
}
