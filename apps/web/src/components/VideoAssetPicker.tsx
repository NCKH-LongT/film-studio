'use client';

import { useMemo, useState } from 'react';

export type VideoImageChoice = { id: string; assetId: string; assetName: string; logicalId: string; type: string; versionNo: number; fileName: string };

type Category = 'CHARACTER' | 'LOCATION' | 'PROP' | 'OTHER';
const categories: { id: Category; label: string }[] = [
  { id: 'CHARACTER', label: 'Nhân vật' },
  { id: 'LOCATION', label: 'Bối cảnh' },
  { id: 'PROP', label: 'Props' },
  { id: 'OTHER', label: 'Khác' },
];

function category(type: string): Category {
  return type === 'CHARACTER' || type === 'LOCATION' || type === 'PROP' ? type : 'OTHER';
}

function searchable(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLocaleLowerCase('vi-VN');
}

export function VideoAssetPicker({ images, currentId, selectedIds, initialType, onPick, onClose }: {
  images: VideoImageChoice[];
  currentId: string | null;
  selectedIds: string[];
  initialType?: string;
  onPick: (image: VideoImageChoice) => void;
  onClose: () => void;
}) {
  const [activeCategory, setActiveCategory] = useState<Category>(category(initialType || 'CHARACTER'));
  const [query, setQuery] = useState('');
  const groups = useMemo(() => {
    const terms = searchable(query.trim()).split(/\s+/).filter(Boolean);
    const filtered = images.filter(image => category(image.type) === activeCategory && terms.every(term => searchable(`${image.logicalId} ${image.assetName} ${image.fileName}`).includes(term)));
    const byAsset = new Map<string, { name: string; code: string; images: VideoImageChoice[] }>();
    for (const image of filtered) {
      const group = byAsset.get(image.assetId) || { name: image.assetName, code: image.logicalId, images: [] };
      group.images.push(image);
      byAsset.set(image.assetId, group);
    }
    return [...byAsset.values()];
  }, [activeCategory, images, query]);
  const visibleCategories = categories.filter(item => item.id !== 'OTHER' || images.some(image => category(image.type) === 'OTHER'));
  return <div className="asset-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="panel video-asset-picker" role="dialog" aria-modal="true" aria-labelledby="video-asset-picker-title" onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
      <div className="section-head"><div><h2 id="video-asset-picker-title">{currentId ? 'Đổi ảnh cho video' : 'Thêm ảnh cho video'}</h2><p className="muted">{currentId ? 'Chọn ảnh đã duyệt để thay đúng vị trí này trong job video.' : 'Chọn ảnh đã duyệt để thêm vào job video.'}</p></div><button type="button" className="outline" onClick={onClose}>Đóng</button></div>
      <div className="video-asset-picker-tabs" role="group" aria-label="Loại asset">{visibleCategories.map(item => <button key={item.id} type="button" aria-pressed={activeCategory === item.id} className={activeCategory === item.id ? 'active' : ''} onClick={() => setActiveCategory(item.id)}>{item.label} <small>{images.filter(image => category(image.type) === item.id).length}</small></button>)}</div>
      <input type="search" autoFocus aria-label="Tìm ảnh theo tên hoặc mã asset" placeholder="Tìm tên nhân vật, bối cảnh, props hoặc mã asset…" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="video-asset-picker-results">{groups.map(group => <section key={group.code} className="video-asset-picker-group"><h3>{group.name} <small>@{group.code} · {group.images.length} ảnh</small></h3><div className="video-asset-picker-grid">{group.images.map(image => {
        const selectedElsewhere = selectedIds.includes(image.id) && image.id !== currentId;
        return <button type="button" key={image.id} className={image.id === currentId ? 'current' : ''} disabled={selectedElsewhere} onClick={() => onPick(image)}><img src={`/api/studio/assets/versions/${image.id}/media?size=thumb`} alt={image.fileName} loading="lazy" /><strong>{image.fileName}</strong><small>v{image.versionNo}{selectedElsewhere ? ' · Đã dùng ở vị trí khác' : image.id === currentId ? ' · Ảnh hiện tại' : ''}</small></button>;
      })}</div></section>)}{!groups.length && <p className="muted">Chưa có ảnh đã duyệt phù hợp trong nhóm này.</p>}</div>
    </section>
  </div>;
}
