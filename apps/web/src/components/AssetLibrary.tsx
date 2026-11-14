'use client';
import { useEffect, useMemo, useState } from 'react';

export type AssetVersion = {
  id: string; versionNo: number; markdown?: string | null; storageKey?: string | null;
  metadata?: Record<string, unknown> | null; episodes?: { number: number; title: string }[];
};
export type Asset = { id: string; logicalId: string; name: string; type: string; masterVersionId?: string | null; versions: AssetVersion[] };
type AlbumPlan = { assetId: string; assetName: string; images: { sourceVersionId: string; fileName: string; prompt: string }[]; workInstruction: string; estimatedCostUsd: number };
type SharedItem = { id: string; kind: string; name: string; description: string; owner: string; fileCount: number; mine: boolean };
type AssetCatalog = { schemaVersion: string; projectId: string; projectName: string; exportedAt: string; assets: { id: string; logicalId: string; type: string; name: string; description: string; versions: { versionId: string; versionNo: number; mediaPath: string; metadata: unknown; markdown?: string | null; episodes: { number: number; title: string }[] }[] }[] };
type CharacterCleanupPreview = { projectName: string; keep: number; remove: number; referencesWithoutSameImage: number; affectedAssets: { assetId: string; name: string; logicalId: string; keep: number; remove: number; unlinkedReferences: number }[] };
function catalogMarkdown(catalog: AssetCatalog) {
  const lines = [`# Assets · ${catalog.projectName}`, '', `Project ID: ${catalog.projectId}`, `Xuất lúc: ${catalog.exportedAt}`, '', 'Dùng logicalId và versionId khi gắn ảnh vào cảnh/shot. Chỉ dùng ảnh đã duyệt.', ''];
  for (const asset of catalog.assets) {
    lines.push(`## ${asset.name} · @${asset.logicalId}`, '', `Loại: ${asset.type}`, `Mô tả: ${asset.description || 'Chưa có'}`, '');
    for (const version of asset.versions) lines.push(`### Ảnh v${version.versionNo} · ${version.versionId}`, '', `Media: ${version.mediaPath}`, `Tập đang dùng: ${version.episodes.map(episode => episode.number).join(', ') || 'Chưa gắn'}`, '', '````json', JSON.stringify(version.metadata || {}, null, 2), '````', '', version.markdown || '', '');
  }
  return lines.join('\n');
}
function downloadCatalog(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const sections = [
  { type: 'CHARACTER', title: 'Nhân vật' },
  { type: 'LOCATION', title: 'Bối cảnh' },
  { type: 'PROP', title: 'Props' },
  { type: 'OTHER', title: 'Khác' },
];
const imageUrl = (version: AssetVersion) => `/api/studio/assets/versions/${version.id}/media`;
function meta(version: AssetVersion, key: string) { const value = version.metadata?.[key]; return typeof value === 'string' || typeof value === 'number' ? String(value) : ''; }
function usage(version: AssetVersion) { return version.episodes?.length ? version.episodes.map(episode => `Tập ${episode.number}: ${episode.title}`).join(', ') : 'Chưa liên kết với tập phim'; }
export function currentVersions(asset: Asset) {
  const slots = new Map<string, AssetVersion>();
  for (const version of [...asset.versions].sort((a, b) => b.versionNo - a.versionNo)) {
    if (!version.storageKey) continue;
    const slot = meta(version, 'fileName') || meta(version, 'imageName') || `${asset.logicalId}-${version.versionNo}.png`;
    if (!slots.has(slot)) slots.set(slot, version);
  }
  return [...slots.values()].sort((a, b) => a.versionNo - b.versionNo);
}

export function AssetLibrary({ projectId, projectName, canPrune = false, assets, onAdd, onRegenerate, onOpenAi, onChanged }: { projectId: string; projectName?: string; canPrune?: boolean; assets: Asset[]; onAdd: () => void; onRegenerate?: (asset: Asset, version: AssetVersion) => void; onOpenAi?: () => void; onChanged?: () => Promise<void> }) {
  const currentByAsset = useMemo(() => new Map(assets.map(asset => [asset.id, currentVersions(asset)])), [assets]);
  const versionsFor = (asset: Asset) => currentByAsset.get(asset.id) || [];
  const [selected, setSelected] = useState<{ asset: Asset; version: AssetVersion } | null>(null);
  const [selectedAlbum, setSelectedAlbum] = useState<Asset | null>(null);
  const [albumFocusId, setAlbumFocusId] = useState('');
  const [regenerateImageMode, setRegenerateImageMode] = useState(false);
  const [album, setAlbum] = useState<AlbumPlan | null>(null);
  const [albumBusy, setAlbumBusy] = useState(false);
  const [albumError, setAlbumError] = useState('');
  const [albumStatus, setAlbumStatus] = useState('');
  const [albumStarted, setAlbumStarted] = useState(false);
  const [provider, setProvider] = useState<'seedream' | 'chatgpt'>('seedream');
  const [useReferenceImage, setUseReferenceImage] = useState(false);
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [uploadedItems, setUploadedItems] = useState<Record<string, string>>({});
  const [showShared, setShowShared] = useState(false);
  const [sharedItems, setSharedItems] = useState<SharedItem[]>([]);
  const [sharedQuery, setSharedQuery] = useState('');
  const [sharedBusy, setSharedBusy] = useState(false);
  const [sharedStatus, setSharedStatus] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [pruneBusy, setPruneBusy] = useState(false);
  const [pruneStatus, setPruneStatus] = useState('');
  const [pruneError, setPruneError] = useState('');
  const [characterCleanup, setCharacterCleanup] = useState<CharacterCleanupPreview | null>(null);
  const [characterConfirmation, setCharacterConfirmation] = useState('');
  const [characterCleanupBusy, setCharacterCleanupBusy] = useState(false);
  const [characterCleanupStatus, setCharacterCleanupStatus] = useState('');
  const [characterCleanupError, setCharacterCleanupError] = useState('');
  const oldImageCount = assets.filter(asset => asset.type === 'CHARACTER').reduce((sum, asset) => sum + asset.versions.filter(version => version.storageKey).length - versionsFor(asset).length, 0);
  function openImageGallery(asset: Asset, regenerate: boolean) {
    setSelectedAlbum(asset);
    setAlbumFocusId(versionsFor(asset)[0]?.id || '');
    setRegenerateImageMode(regenerate);
  }
  async function pruneOldImages() {
    setPruneBusy(true); setPruneError(''); setPruneStatus('');
    try {
      const preview = await fetch(`/api/studio/projects/${projectId}/assets/old-versions`);
      const plan = await preview.json();
      if (!preview.ok) throw new Error(plan.message || `HTTP ${preview.status}`);
      if (!plan.oldImages && !plan.pendingCleanup) { setPruneStatus('Không còn ảnh nhân vật cũ cần dọn.'); return; }
      const confirmation = window.prompt(`Chỉ dọn ảnh nhân vật: xóa vĩnh viễn ${plan.oldImages} bản cũ cùng tên trên MinIO/Firebase, dọn lại ${plan.pendingCleanup} tệp lỗi và chuyển liên kết sang ảnh nhân vật mới. Giữ ${plan.currentImages} ảnh nhân vật hiện hành. Ảnh props và bối cảnh được giữ nguyên. Nhập chính xác tên dự án để xác nhận: ${projectName}`);
      if (confirmation === null) return;
      const response = await fetch(`/api/studio/projects/${projectId}/assets/prune`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmation }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      setPruneStatus(`Đã xóa ${result.removed} phiên bản ảnh nhân vật cũ và ${result.mediaDeleted} tệp MinIO. Props và bối cảnh được giữ nguyên.${result.cleanupErrors.length ? ` ${result.cleanupErrors.length} tệp cần kiểm tra trong log server.` : ''}`);
      await onChanged?.();
    } catch (cause) { setPruneError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setPruneBusy(false); }
  }
  async function previewCharacterCleanup() {
    setCharacterCleanupBusy(true); setCharacterCleanupError(''); setCharacterCleanupStatus(''); setCharacterConfirmation('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/assets/characters/non-seedream`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      setCharacterCleanup(result as CharacterCleanupPreview);
    } catch (cause) { setCharacterCleanupError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setCharacterCleanupBusy(false); }
  }
  async function purgeNonSeedreamCharacters() {
    if (!characterCleanup || characterConfirmation !== characterCleanup.projectName) return;
    setCharacterCleanupBusy(true); setCharacterCleanupError('');
    let removed = 0;
    try {
      for (let attempt = 0; attempt < Math.ceil(characterCleanup.remove / 20) + 2; attempt++) {
        const response = await fetch(`/api/studio/projects/${projectId}/assets/characters/non-seedream/purge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmation: characterConfirmation }) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
        removed += result.removed;
        setCharacterCleanupStatus(`Đã xóa ${removed}/${characterCleanup.remove} ảnh nhân vật không phải Seedream…`);
        if (result.cleanupErrors?.length) throw new Error(`${result.cleanupErrors.length} tệp chưa dọn được; chạy lại sau khi kiểm tra storage.`);
        if (!result.remaining) break;
        if (!result.removed) throw new Error('Danh sách ảnh đã đổi trong lúc dọn; tải lại và thử tiếp.');
      }
      const preview = await fetch(`/api/studio/projects/${projectId}/assets/characters/non-seedream`);
      const next = await preview.json();
      if (!preview.ok) throw new Error(next.message || `HTTP ${preview.status}`);
      setCharacterCleanup(next as CharacterCleanupPreview);
      await onChanged?.();
      setCharacterCleanupStatus(`Đã xóa ${removed} ảnh nhân vật không phải Seedream. ${next.remove ? `Còn ${next.remove} ảnh; chạy lại để hoàn tất.` : 'Chỉ còn ảnh Seedream đã xác minh.'}`);
      setCharacterConfirmation('');
    } catch (cause) { setCharacterCleanupError(cause instanceof Error ? cause.message : String(cause)); await onChanged?.(); }
    finally { setCharacterCleanupBusy(false); }
  }
  async function exportCatalog(format: 'json' | 'md', assetId?: string) {
    setExportBusy(true); setAlbumError('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/asset-catalog`);
      const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      const catalog = result as AssetCatalog;
      const selected = assetId ? catalog.assets.filter(asset => asset.id === assetId) : catalog.assets;
      if (!selected.length) throw new Error('Không tìm thấy bộ asset để xuất');
      const subset = { ...catalog, assets: selected };
      const stem = (assetId ? selected[0]!.logicalId : catalog.projectName).normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60) || 'assets';
      downloadCatalog(`${stem}-assets.${format}`, format === 'json' ? JSON.stringify(subset, null, 2) + '\n' : catalogMarkdown(subset), format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8');
    } catch (cause) { setAlbumError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setExportBusy(false); }
  }
  async function loadShared(query = sharedQuery) {
    setSharedBusy(true);
    try { const response = await fetch(`/api/studio/shared-library?q=${encodeURIComponent(query)}`); const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`); setSharedItems((result as SharedItem[]).filter(item => item.kind !== 'AUDIO')); }
    catch (cause) { setAlbumError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setSharedBusy(false); }
  }
  async function publishShared(asset: Asset) {
    if (!window.confirm(`Chia sẻ công khai bộ ảnh ${asset.name} để các tài khoản Film Studio khác có thể đưa vào dự án của họ?`)) return;
    setSharedBusy(true); setAlbumError('');
    try { const response = await fetch(`/api/studio/projects/${projectId}/shared-library/assets/${asset.id}`, { method: 'POST' }); const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`); setSharedStatus(`Đã lưu ${result.fileCount} ảnh vào thư viện dùng chung.`); await loadShared(); }
    catch (cause) { setAlbumError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setSharedBusy(false); }
  }
  async function importShared(item: SharedItem) {
    setSharedBusy(true); setAlbumError('');
    try { const response = await fetch(`/api/studio/projects/${projectId}/shared-library/import/${item.id}`, { method: 'POST' }); const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`); setSharedStatus(result.alreadyImported ? 'Bộ ảnh đã có trong dự án.' : `Đã đưa ${item.fileCount} ảnh vào dự án.`); await onChanged?.(); }
    catch (cause) { setAlbumError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setSharedBusy(false); }
  }
  async function unpublishShared(item: SharedItem) {
    if (!window.confirm(`Gỡ bộ ${item.name} khỏi thư viện dùng chung? Các dự án đã nhập vẫn giữ bản sao.`)) return;
    setSharedBusy(true); setAlbumError('');
    try { const response = await fetch(`/api/studio/shared-library/${item.id}`, { method: 'DELETE' }); const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`); setSharedStatus('Đã gỡ chia sẻ.'); await loadShared(); }
    catch (cause) { setAlbumError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setSharedBusy(false); }
  }
  async function openAlbum(asset: Asset) {
    setAlbumBusy(true); setAlbumError(''); setAlbumStatus(''); setAlbumStarted(false); setUploadedItems({}); setConfirmPaid(false); setUseReferenceImage(false); setProvider('seedream');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/assets/${asset.id}/regeneration-plan`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
      setAlbum(data as AlbumPlan);
    } catch (cause) { setAlbumError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setAlbumBusy(false); }
  }
  async function startSeedream() {
    if (!album) return;
    setAlbumBusy(true); setAlbumError(''); setAlbumStatus('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/assets/${album.assetId}/regenerate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmPaid, useReferenceImage, idempotencyKey: crypto.randomUUID() }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
      setAlbumStarted(true);
      setAlbumStatus(`Đã xếp hàng ${data.total} ảnh theo thứ tự. Job ${data.id}. Xem AI Studio → Chờ duyệt để theo dõi và đưa ảnh vào Review Inbox.`);
      setConfirmPaid(false);
    } catch (cause) { setAlbumError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setAlbumBusy(false); }
  }
  async function uploadReplacement(image: AlbumPlan['images'][number], file: File) {
    if (!album) return;
    setAlbumBusy(true); setAlbumError('');
    try {
      const form = new FormData();
      form.set('replaceVersionId', image.sourceVersionId);
      form.set('prompt', image.prompt);
      form.set('idempotencyKey', crypto.randomUUID());
      form.set('file', file);
      const response = await fetch(`/api/studio/projects/${projectId}/assets/${album.assetId}/replacements`, { method: 'POST', body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
      setUploadedItems(previous => ({ ...previous, [image.sourceVersionId]: data.itemId }));
      setAlbumStatus(`Đã tải ${image.fileName} lên Review Inbox; cần duyệt trước khi thay thế.`);
    } catch (cause) { setAlbumError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setAlbumBusy(false); }
  }
  useEffect(() => {
    if (!selected && !album && !selectedAlbum) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setSelected(null); setAlbum(null); setSelectedAlbum(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, album, selectedAlbum]);
  return <>
    <div className="section-head"><div><p className="eyebrow">APPROVED REFERENCES</p><h2>Asset Library</h2><p className="muted">{assets.length} bộ asset · {assets.reduce((sum, asset) => sum + versionsFor(asset).length, 0)} ảnh hiện hành</p></div><div className="inline-form"><button className="outline" type="button" disabled={exportBusy || !assets.length} onClick={() => void exportCatalog('json')}>Xuất JSON</button><button className="outline" type="button" disabled={exportBusy || !assets.length} onClick={() => void exportCatalog('md')}>Xuất MD</button>{canPrune && <button className="danger-outline" type="button" disabled={pruneBusy} onClick={() => void pruneOldImages()}>{oldImageCount ? `Dọn ${oldImageCount} ảnh nhân vật cũ` : 'Dọn ảnh nhân vật cũ'}</button>}{canPrune && <button className="danger-outline" type="button" disabled={characterCleanupBusy} onClick={() => void previewCharacterCleanup()}>Chỉ giữ ảnh Seedream</button>}<button className="outline" type="button" onClick={() => { setShowShared(value => !value); if (!showShared) void loadShared(''); }}>Tìm bộ ảnh dùng chung</button><button className="primary" onClick={onAdd}>+ Thêm assets</button></div></div>
    {pruneStatus && <p role="status">{pruneStatus}</p>}{pruneError && <p className="error" role="alert">{pruneError}</p>}{characterCleanupStatus && <p role="status">{characterCleanupStatus}</p>}{characterCleanupError && !characterCleanup && <p className="error" role="alert">{characterCleanupError}</p>}
    {showShared && <section className="panel shared-library-panel"><h3>Thư viện ảnh dùng chung</h3><p className="muted">Bộ ảnh chỉ xuất hiện ở đây khi chủ dự án chọn chia sẻ. Khi thêm, hệ thống tạo bản sao cho dự án này để ảnh không mất nếu dự án nguồn bị xóa.</p><form className="inline-form" onSubmit={event => { event.preventDefault(); void loadShared(); }}><input type="search" value={sharedQuery} onChange={event => setSharedQuery(event.target.value)} placeholder="Tìm nhân vật, props, bối cảnh" aria-label="Tìm bộ ảnh" /><button type="submit" className="outline" disabled={sharedBusy}>Tìm</button></form><div className="shared-library-grid">{sharedItems.map(item => <article key={item.id}><img src={`/api/studio/shared-library/${item.id}/files/0/media?size=thumb`} alt={item.name} loading="lazy" /><strong>{item.name}</strong><small>{item.kind} · {item.fileCount} ảnh · {item.owner}</small><button type="button" className="primary" disabled={sharedBusy || !onRegenerate} onClick={() => void importShared(item)}>Thêm vào dự án</button>{item.mine && <button type="button" className="danger-outline" disabled={sharedBusy} onClick={() => void unpublishShared(item)}>Gỡ chia sẻ</button>}</article>)}</div>{!sharedItems.length && !sharedBusy && <p className="muted">Chưa tìm thấy bộ ảnh phù hợp.</p>}{sharedBusy && <p role="status">Đang xử lý…</p>}{sharedStatus && <p role="status">{sharedStatus}</p>}</section>}
    {albumBusy && !album && <p role="status">Đang đọc bộ ảnh...</p>}
    {albumError && !album && <p className="error" role="alert">{albumError}</p>}
    {!assets.length && <div className="empty">Chưa có asset được duyệt. Hãy nhập ảnh và duyệt trong Review Inbox.</div>}
    {sections.map(section => {
      const members = assets.filter(asset => section.type === 'OTHER' ? !['CHARACTER', 'LOCATION', 'PROP'].includes(asset.type) : asset.type === section.type);
      if (section.type === 'OTHER' && !members.length) return null;
      return <section className="asset-section" key={section.type} aria-label={section.title}>
        <div className="section-head"><h3>{section.title}</h3><span>{members.length} bộ · {members.reduce((sum, asset) => sum + versionsFor(asset).length, 0)} ảnh</span></div>
        {members.length ? <div className="asset-grid">{members.map(asset => <article className="asset-card asset-album" key={asset.id}>
          <div className="asset-album-head"><div><small>{asset.type}</small><h3>{asset.name}</h3><p>{versionsFor(asset).length} ảnh hiện hành · {asset.logicalId}</p></div><div className="inline-form"><button className="outline" type="button" disabled={exportBusy} onClick={() => void exportCatalog('json', asset.id)}>JSON</button><button className="outline" type="button" disabled={exportBusy} onClick={() => void exportCatalog('md', asset.id)}>MD</button>{onRegenerate && ['CHARACTER', 'PROP', 'LOCATION'].includes(asset.type) && <><button className="outline" type="button" disabled={!versionsFor(asset).length} onClick={() => openImageGallery(asset, true)}>Tạo lại từng ảnh</button><button className="outline" type="button" disabled={albumBusy || sharedBusy} onClick={() => void publishShared(asset)}>Chia sẻ bộ ảnh</button><button className="outline" type="button" disabled={albumBusy} onClick={() => void openAlbum(asset)}>Tạo lại bộ ảnh</button></>}</div></div>
          <div className="asset-thumbnails">{versionsFor(asset).slice(0, 1).map(version => <button className="asset-thumbnail" type="button" key={version.id} onClick={() => { openImageGallery(asset, false); setAlbumFocusId(version.id); }} aria-label={`Xem bộ ảnh ${asset.name}`}>
            <span className="asset-thumbnail-image">{version.storageKey ? <img src={`${imageUrl(version)}?size=thumb`} alt={meta(version, 'imageName') || asset.name} loading="lazy" decoding="async" /> : <span>✦</span>}</span>
            <strong>{meta(version, 'imageName') || (asset.versions.length > 1 ? `Bản ${version.versionNo}` : asset.name)}</strong>
          </button>)}</div><div className="asset-card-footer"><span>{versionsFor(asset).length} ảnh · xem bộ ảnh</span><details className="image-more"><summary aria-label={`Thông tin bộ ảnh ${asset.name}`}>⋮</summary><p>{versionsFor(asset)[0] ? usage(versionsFor(asset)[0]!) : 'Chưa có ảnh'}</p><p>{asset.logicalId}</p></details></div>{asset.versions.filter(version => version.storageKey).length > versionsFor(asset).length && <details className="asset-history"><summary>Lịch sử ảnh ({asset.versions.filter(version => version.storageKey).length - versionsFor(asset).length})</summary><div className="asset-history-list">{asset.versions.filter(version => version.storageKey && !versionsFor(asset).some(current => current.id === version.id)).map(version => <button type="button" key={version.id} className="outline" onClick={() => setSelected({ asset, version })}>{meta(version, 'fileName') || asset.name} · bản {version.versionNo}</button>)}</div></details>}
        </article>)}</div> : <div className="empty">Chưa có bộ ảnh nào.</div>}
      </section>;
    })}
    {characterCleanup && <div className="asset-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !characterCleanupBusy) setCharacterCleanup(null); }}><div className="asset-album-dialog panel" role="dialog" aria-modal="true" aria-label="Chỉ giữ ảnh nhân vật Seedream"><div className="section-head"><h2>Chỉ giữ ảnh nhân vật Seedream</h2><button type="button" className="outline" disabled={characterCleanupBusy} onClick={() => setCharacterCleanup(null)}>Đóng</button></div><p>Sẽ giữ {characterCleanup.keep} ảnh được xác minh từ job Seedream và xóa vĩnh viễn {characterCleanup.remove} ảnh nhân vật khác khỏi database, MinIO và Firebase nếu có.</p>{characterCleanup.affectedAssets.some(asset => asset.keep === 0) && <p className="error">Có nhân vật chưa có ảnh Seedream; bộ ảnh của họ sẽ trống sau khi xóa. Hãy tạo và duyệt ảnh Seedream nếu còn cần dùng.</p>}{characterCleanup.referencesWithoutSameImage > 0 && <p className="error">Có {characterCleanup.referencesWithoutSameImage} ảnh đang ghim không có bản Seedream cùng tên. Liên kết và frame dùng ảnh đó sẽ được gỡ; shot liên quan cần gắn ảnh mới và duyệt lại.</p>}<div className="character-cleanup-list">{characterCleanup.affectedAssets.map(asset => <div key={asset.assetId}><strong>{asset.name} · @{asset.logicalId}</strong><small>Giữ Seedream: {asset.keep} · Xóa: {asset.remove}{asset.unlinkedReferences ? ` · ${asset.unlinkedReferences} ảnh đang ghim sẽ mất liên kết` : ''}</small></div>)}</div>{characterCleanup.remove > 0 && <><label className="character-cleanup-confirm">Nhập tên dự án để xác nhận xóa<input value={characterConfirmation} disabled={characterCleanupBusy} onChange={event => setCharacterConfirmation(event.target.value)} placeholder={characterCleanup.projectName} /></label><button type="button" className="danger-outline" disabled={characterCleanupBusy || characterConfirmation !== characterCleanup.projectName} onClick={() => void purgeNonSeedreamCharacters()}>{characterCleanupBusy ? 'Đang xóa ảnh…' : `Xóa ${characterCleanup.remove} ảnh không phải Seedream`}</button></>}{characterCleanup.remove === 0 && <p role="status">Không còn ảnh nhân vật không phải Seedream.</p>}{characterCleanupStatus && <p role="status">{characterCleanupStatus}</p>}{characterCleanupError && <p className="error" role="alert">{characterCleanupError}</p>}</div></div>}
    {selectedAlbum && <div className="asset-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setSelectedAlbum(null); }}><div className="panel asset-gallery-dialog" role="dialog" aria-modal="true" aria-label={`${regenerateImageMode ? 'Chọn ảnh để tạo lại' : 'Bộ ảnh'} ${selectedAlbum.name}`}><div className="section-head"><h2>{regenerateImageMode ? 'Chọn ảnh để tạo lại' : selectedAlbum.name} · {versionsFor(selectedAlbum).length} ảnh</h2><button type="button" className="outline" onClick={() => setSelectedAlbum(null)} autoFocus>Đóng</button></div><div className="image-gallery-columns"><div className="image-gallery-list" aria-label="Danh sách ảnh">{versionsFor(selectedAlbum).map(version => <button type="button" className={albumFocusId === version.id ? 'active' : ''} key={version.id} onClick={() => setAlbumFocusId(version.id)}><img src={`${imageUrl(version)}?size=thumb`} alt="" loading="lazy" /><span>{meta(version, 'imageName') || meta(version, 'fileName') || selectedAlbum.name}</span></button>)}</div>{(() => { const version = versionsFor(selectedAlbum).find(item => item.id === albumFocusId) || versionsFor(selectedAlbum)[0]; if (!version) return <p>Chưa có ảnh.</p>; return <div className="image-gallery-detail"><img src={imageUrl(version)} alt={meta(version, 'imageName') || selectedAlbum.name} /><h3>{meta(version, 'imageName') || meta(version, 'fileName') || selectedAlbum.name}</h3><p>{usage(version)}</p>{regenerateImageMode && onRegenerate && <button type="button" className="outline" onClick={() => { onRegenerate(selectedAlbum, version); setSelectedAlbum(null); }}>Tạo lại ảnh này</button>}<details className="image-more"><summary aria-label="Thông tin ảnh">⋮</summary><p>Mã: {meta(version, 'catalogCode') || selectedAlbum.logicalId} · Bản {version.versionNo}</p><p>{meta(version, 'description')}</p>{version.markdown && <pre>{version.markdown}</pre>}{version.metadata && <pre>{JSON.stringify(version.metadata, null, 2)}</pre>}</details></div>; })()}</div></div></div>}
    {selected && <div className="asset-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setSelected(null); }}>
      <div className="asset-modal" role="dialog" aria-modal="true" aria-label={`Ảnh ${meta(selected.version, 'imageName') || selected.asset.name}`}>
        <button className="asset-modal-close" onClick={() => setSelected(null)} autoFocus aria-label="Đóng ảnh">×</button>
        <div className="asset-modal-image">{selected.version.storageKey ? <img src={imageUrl(selected.version)} alt={meta(selected.version, 'imageName') || selected.asset.name} /> : <span>Không có ảnh</span>}</div>
        <div className="asset-modal-info">
          <small>{selected.asset.type} · Version {selected.version.versionNo}</small>
          <h2>{meta(selected.version, 'imageName') || selected.asset.name}</h2>
          <p><strong>Bộ ảnh:</strong> {selected.asset.name}</p>
          {selected.version.storageKey && onRegenerate && <button className="outline" type="button" onClick={() => { onRegenerate(selected.asset, selected.version); setSelected(null); }}>Tạo lại ảnh bằng Seedream</button>}
          {meta(selected.version, 'catalogCode') && <p><strong>Mã prompt:</strong> {meta(selected.version, 'catalogCode')}</p>}
          {meta(selected.version, 'variant') && <p><strong>Biến thể:</strong> {meta(selected.version, 'variant')}{meta(selected.version, 'versionTag') ? ` · ${meta(selected.version, 'versionTag')}` : ''}</p>}
          <p><strong>Tập phim đang dùng:</strong> {usage(selected.version)}</p>
          {meta(selected.version, 'episodeHint') && <p><strong>Gợi ý từ tên thư mục:</strong> Tập {meta(selected.version, 'episodeHint')}</p>}
          {meta(selected.version, 'sceneHint') && <p><strong>Cảnh:</strong> {meta(selected.version, 'sceneHint')}</p>}
          {meta(selected.version, 'description') && <p><strong>Mô tả:</strong> {meta(selected.version, 'description')}</p>}
          {meta(selected.version, 'drivePath') && <p><strong>Đường dẫn Drive:</strong> {meta(selected.version, 'drivePath')}</p>}
          {selected.version.markdown && <details><summary>Tài liệu</summary><pre>{selected.version.markdown}</pre></details>}
          {selected.version.metadata && <details><summary>Tất cả thuộc tính</summary><pre>{JSON.stringify(selected.version.metadata, null, 2)}</pre></details>}
        </div>
      </div>
    </div>}
    {album && <div className="asset-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setAlbum(null); }}><div className="asset-album-dialog panel" role="dialog" aria-modal="true" aria-label={`Tạo lại bộ ảnh ${album.assetName}`}>
      <div className="section-head"><div><p className="eyebrow">ASSET ALBUM</p><h2>Tạo lại bộ ảnh {album.assetName}</h2></div><button className="outline" type="button" onClick={() => setAlbum(null)} autoFocus aria-label="Đóng">Đóng</button></div>
      <p>{album.images.length} ảnh hiện hành sẽ được tạo lại theo từng biến thể. Ảnh mới chỉ thay ảnh cũ sau khi bạn duyệt trong Review Inbox.</p>
      <div className="segmented"><button type="button" className={provider === 'seedream' ? 'active' : ''} aria-pressed={provider === 'seedream'} onClick={() => setProvider('seedream')}>Seedream API</button><button type="button" className={provider === 'chatgpt' ? 'active' : ''} aria-pressed={provider === 'chatgpt'} onClick={() => setProvider('chatgpt')}>ChatGPT Work</button></div>
      <details open={provider === 'chatgpt'}><summary>Danh sách ảnh và prompt ({album.images.length})</summary><div className="asset-album-targets">{album.images.map(image => <details key={image.sourceVersionId}><summary>{image.fileName}</summary><p>ID phiên bản: <code>{image.sourceVersionId}</code></p><pre>{image.prompt}</pre>{provider === 'chatgpt' && <label>Nhập PNG thay thế nếu Work không gửi được qua MCP<input type="file" accept="image/png,.png" disabled={albumBusy || !!uploadedItems[image.sourceVersionId]} onChange={event => { const file = event.currentTarget.files?.[0]; if (file) void uploadReplacement(image, file); event.currentTarget.value = ''; }} /></label>}{uploadedItems[image.sourceVersionId] && <p role="status">Đang chờ duyệt · item {uploadedItems[image.sourceVersionId]}</p>}</details>)}</div></details>
      {provider === 'seedream' ? <div className="asset-album-options">
        <p>Seedream 5.0 Flash tạo lần lượt từng ảnh. Ước tính theo cấu hình hiện tại: khoảng ${album.estimatedCostUsd.toFixed(2)} cho {album.images.length} ảnh; giá thực tế phụ thuộc BytePlus.</p>
        <label><input type="checkbox" checked={useReferenceImage} onChange={event => { setUseReferenceImage(event.target.checked); setConfirmPaid(false); }} /> Dùng ảnh hiện tại làm tham chiếu để giữ thiết kế (image-to-image; không thuộc đường ảnh gốc text-to-image tin cậy cho Seedance).</label>
        <label><input type="checkbox" checked={confirmPaid} onChange={event => setConfirmPaid(event.target.checked)} /> Tôi xác nhận tạo {album.images.length} ảnh có thể phát sinh phí.</label>
        <button className="primary" type="button" disabled={albumBusy || !confirmPaid || albumStarted} onClick={() => void startSeedream()}>Bắt đầu tạo tuần tự</button>
      </div> : <div className="asset-album-options">
        <p>Sao chép prompt sang ChatGPT Work đã kết nối Film Studio MCP. Work tạo PNG từng ảnh rồi gọi <code>film_upload_asset_replacement</code> với ID phiên bản tương ứng. Nếu Work không truyền được tệp cho MCP, tải PNG về để nhập thủ công.</p>
        <label>Hướng dẫn cho ChatGPT Work<textarea readOnly rows={14} value={album.workInstruction} /></label>
        <div className="album-dialog-actions">
          <button className="outline" type="button" onClick={() => { void navigator.clipboard.writeText(album.workInstruction).then(() => setAlbumStatus('Đã sao chép hướng dẫn.')).catch(() => setAlbumError('Không sao chép được hướng dẫn.')); }}>Sao chép prompt</button>
          <a className="outline" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Mở ChatGPT Work ↗</a>
        </div>
      </div>}
      {albumStatus && <p role="status">{albumStatus} {onOpenAi && albumStarted && <button type="button" className="outline" onClick={onOpenAi}>Mở AI Studio</button>}</p>}{albumError && <p className="error" role="alert">{albumError}</p>}
    </div></div>}
  </>;
}
