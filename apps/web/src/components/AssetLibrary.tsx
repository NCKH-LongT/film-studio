'use client';
import { useEffect, useState } from 'react';

export type AssetVersion = {
  id: string; versionNo: number; markdown?: string | null; storageKey?: string | null;
  metadata?: Record<string, unknown> | null; episodes?: { number: number; title: string }[];
};
export type Asset = { id: string; logicalId: string; name: string; type: string; masterVersionId?: string | null; versions: AssetVersion[] };
type AlbumPlan = { assetId: string; assetName: string; images: { sourceVersionId: string; fileName: string; prompt: string }[]; workInstruction: string; estimatedCostUsd: number };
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

export function AssetLibrary({ projectId, assets, onAdd, onRegenerate, onOpenAi }: { projectId: string; assets: Asset[]; onAdd: () => void; onRegenerate?: (asset: Asset, version: AssetVersion) => void; onOpenAi?: () => void }) {
  const [selected, setSelected] = useState<{ asset: Asset; version: AssetVersion } | null>(null);
  const [selectedAlbum, setSelectedAlbum] = useState<Asset | null>(null);
  const [album, setAlbum] = useState<AlbumPlan | null>(null);
  const [albumBusy, setAlbumBusy] = useState(false);
  const [albumError, setAlbumError] = useState('');
  const [albumStatus, setAlbumStatus] = useState('');
  const [albumStarted, setAlbumStarted] = useState(false);
  const [provider, setProvider] = useState<'seedream' | 'chatgpt'>('seedream');
  const [useReferenceImage, setUseReferenceImage] = useState(false);
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [uploadedItems, setUploadedItems] = useState<Record<string, string>>({});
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
    <div className="section-head"><div><p className="eyebrow">APPROVED REFERENCES</p><h2>Asset Library</h2><p className="muted">{assets.length} bộ asset · {assets.reduce((sum, asset) => sum + currentVersions(asset).length, 0)} ảnh hiện hành</p></div><button className="primary" onClick={onAdd}>+ Thêm assets</button></div>
    {albumBusy && !album && <p role="status">Đang đọc bộ ảnh...</p>}
    {albumError && !album && <p className="error" role="alert">{albumError}</p>}
    {!assets.length && <div className="empty">Chưa có asset được duyệt. Hãy nhập ảnh và duyệt trong Review Inbox.</div>}
    {sections.map(section => {
      const members = assets.filter(asset => section.type === 'OTHER' ? !['CHARACTER', 'LOCATION', 'PROP'].includes(asset.type) : asset.type === section.type);
      if (section.type === 'OTHER' && !members.length) return null;
      return <section className="asset-section" key={section.type} aria-label={section.title}>
        <div className="section-head"><h3>{section.title}</h3><span>{members.length} bộ · {members.reduce((sum, asset) => sum + currentVersions(asset).length, 0)} ảnh</span></div>
        {members.length ? <div className="asset-grid">{members.map(asset => <article className="asset-card asset-album" key={asset.id}>
          <div className="asset-album-head"><div><small>{asset.type}</small><h3>{asset.name}</h3><p>{currentVersions(asset).length} ảnh hiện hành · {asset.logicalId}</p></div>{onRegenerate && ['CHARACTER', 'PROP', 'LOCATION'].includes(asset.type) && <button className="outline" type="button" disabled={albumBusy} onClick={() => void openAlbum(asset)}>Tạo lại bộ ảnh</button>}</div>
          <div className="asset-thumbnails">{currentVersions(asset).slice(0, 4).map(version => <button className="asset-thumbnail" key={version.id} onClick={() => setSelected({ asset, version })} aria-label={`Xem ${meta(version, 'imageName') || asset.name}`}>
            <span className="asset-thumbnail-image">{version.storageKey ? <img src={`${imageUrl(version)}?size=thumb`} alt={meta(version, 'imageName') || asset.name} loading="lazy" decoding="async" /> : <span>✦</span>}</span>
            <strong>{meta(version, 'imageName') || (asset.versions.length > 1 ? `Bản ${version.versionNo}` : asset.name)}</strong>
            <small>{meta(version, 'sceneHint') || `Version ${version.versionNo}`}</small>
            <small>{usage(version)}</small>
          </button>)}</div>{currentVersions(asset).length > 4 && <button type="button" className="outline asset-open-album" onClick={() => setSelectedAlbum(asset)}>Xem toàn bộ {currentVersions(asset).length} ảnh</button>}{asset.versions.filter(version => version.storageKey).length > currentVersions(asset).length && <details className="asset-history"><summary>Lịch sử ảnh ({asset.versions.filter(version => version.storageKey).length - currentVersions(asset).length})</summary><div className="asset-history-list">{asset.versions.filter(version => version.storageKey && !currentVersions(asset).some(current => current.id === version.id)).map(version => <button type="button" key={version.id} className="outline" onClick={() => setSelected({ asset, version })}>{meta(version, 'fileName') || asset.name} · bản {version.versionNo}</button>)}</div></details>}
        </article>)}</div> : <div className="empty">Chưa có bộ ảnh nào.</div>}
      </section>;
    })}
    {selectedAlbum && <div className="asset-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setSelectedAlbum(null); }}><div className="panel asset-gallery-dialog" role="dialog" aria-modal="true" aria-label={`Bộ ảnh ${selectedAlbum.name}`}><div className="section-head"><h2>{selectedAlbum.name} · {currentVersions(selectedAlbum).length} ảnh</h2><button type="button" className="outline" onClick={() => setSelectedAlbum(null)} autoFocus>Đóng</button></div><div className="asset-thumbnails">{currentVersions(selectedAlbum).map(version => <button type="button" className="asset-thumbnail" key={version.id} onClick={() => { setSelected({ asset: selectedAlbum, version }); setSelectedAlbum(null); }}><span className="asset-thumbnail-image"><img src={`${imageUrl(version)}?size=thumb`} alt={meta(version, 'imageName') || selectedAlbum.name} loading="lazy" /></span><strong>{meta(version, 'imageName') || meta(version, 'fileName') || selectedAlbum.name}</strong><small>{usage(version)}</small></button>)}</div></div></div>}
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
