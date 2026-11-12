'use client';
import { useEffect, useState } from 'react';

export type AssetVersion = {
  id: string; versionNo: number; markdown?: string | null; storageKey?: string | null;
  metadata?: Record<string, unknown> | null; episodes?: { number: number; title: string }[];
};
export type Asset = { id: string; logicalId: string; name: string; type: string; masterVersionId?: string | null; versions: AssetVersion[] };
const sections = [
  { type: 'CHARACTER', title: 'Nhân vật' },
  { type: 'LOCATION', title: 'Bối cảnh' },
  { type: 'PROP', title: 'Props' },
  { type: 'OTHER', title: 'Khác' },
];
const imageUrl = (version: AssetVersion) => `/api/studio/assets/versions/${version.id}/media`;
function meta(version: AssetVersion, key: string) { const value = version.metadata?.[key]; return typeof value === 'string' || typeof value === 'number' ? String(value) : ''; }
function usage(version: AssetVersion) { return version.episodes?.length ? version.episodes.map(episode => `Tập ${episode.number}: ${episode.title}`).join(', ') : 'Chưa liên kết với tập phim'; }

export function AssetLibrary({ assets, onAdd, onRegenerate }: { assets: Asset[]; onAdd: () => void; onRegenerate?: (asset: Asset, version: AssetVersion) => void }) {
  const [selected, setSelected] = useState<{ asset: Asset; version: AssetVersion } | null>(null);
  useEffect(() => {
    if (!selected) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setSelected(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);
  return <>
    <div className="section-head"><div><p className="eyebrow">APPROVED REFERENCES</p><h2>Asset Library</h2><p className="muted">{assets.length} bộ asset · {assets.reduce((sum, asset) => sum + asset.versions.filter(version => !!version.storageKey).length, 0)} ảnh đã duyệt</p></div><button className="primary" onClick={onAdd}>+ Thêm assets</button></div>
    {!assets.length && <div className="empty">Chưa có asset được duyệt. Hãy nhập ảnh và duyệt trong Review Inbox.</div>}
    {sections.map(section => {
      const members = assets.filter(asset => section.type === 'OTHER' ? !['CHARACTER', 'LOCATION', 'PROP'].includes(asset.type) : asset.type === section.type);
      if (section.type === 'OTHER' && !members.length) return null;
      return <section className="asset-section" key={section.type} aria-label={section.title}>
        <div className="section-head"><h3>{section.title}</h3><span>{members.length} bộ · {members.reduce((sum, asset) => sum + asset.versions.filter(version => !!version.storageKey).length, 0)} ảnh</span></div>
        {members.length ? <div className="asset-grid">{members.map(asset => <article className="asset-card asset-album" key={asset.id}>
          <div className="asset-album-head"><div><small>{asset.type}</small><h3>{asset.name}</h3><p>{asset.versions.filter(version => version.storageKey).length} ảnh · {asset.logicalId}</p></div></div>
          <div className="asset-thumbnails">{asset.versions.map(version => <button className="asset-thumbnail" key={version.id} onClick={() => setSelected({ asset, version })} aria-label={`Xem ${meta(version, 'imageName') || asset.name}`}>
            <span className="asset-thumbnail-image">{version.storageKey ? <img src={imageUrl(version)} alt={meta(version, 'imageName') || asset.name} loading="lazy" /> : <span>✦</span>}</span>
            <strong>{meta(version, 'imageName') || (asset.versions.length > 1 ? `Bản ${version.versionNo}` : asset.name)}</strong>
            <small>{meta(version, 'sceneHint') || `Version ${version.versionNo}`}</small>
            <small>{usage(version)}</small>
          </button>)}</div>
        </article>)}</div> : <div className="empty">Chưa có bộ ảnh nào.</div>}
      </section>;
    })}
    {selected && <div className="asset-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setSelected(null); }}>
      <div className="asset-modal" role="dialog" aria-modal="true" aria-label={`Ảnh ${meta(selected.version, 'imageName') || selected.asset.name}`}>
        <button className="asset-modal-close" onClick={() => setSelected(null)} autoFocus aria-label="Đóng ảnh">×</button>
        <div className="asset-modal-image">{selected.version.storageKey ? <img src={imageUrl(selected.version)} alt={meta(selected.version, 'imageName') || selected.asset.name} /> : <span>Không có ảnh</span>}</div>
        <div className="asset-modal-info">
          <small>{selected.asset.type} · Version {selected.version.versionNo}</small>
          <h2>{meta(selected.version, 'imageName') || selected.asset.name}</h2>
          <p><strong>Bộ ảnh:</strong> {selected.asset.name}</p>
          {selected.asset.type === 'CHARACTER' && onRegenerate && <button className="outline" type="button" onClick={() => { onRegenerate(selected.asset, selected.version); setSelected(null); }}>Tạo lại ảnh nhân vật bằng Seedream</button>}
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
  </>;
}
