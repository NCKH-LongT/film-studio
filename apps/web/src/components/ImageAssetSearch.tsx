'use client';

import { useId, useMemo, useState } from 'react';

export type ImageAssetOption = { id: string; code: string; assetName: string; fileName: string; versionNo: number };

function searchable(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLocaleLowerCase('vi-VN').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function ImageAssetSearch({ options, query, selectedId, onQueryChange, onSelect }: {
  options: ImageAssetOption[];
  query: string;
  selectedId: string;
  onQueryChange: (value: string) => void;
  onSelect: (option: ImageAssetOption) => void;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const matches = useMemo(() => {
    const terms = searchable(query.trim()).split(/\s+/).filter(Boolean);
    return options.filter(option => {
      const haystack = searchable(`${option.code} ${option.assetName} ${option.fileName} ${option.versionNo}`);
      return terms.every(term => haystack.includes(term));
    }).slice(0, 12);
  }, [options, query]);
  function choose(option: ImageAssetOption) {
    onSelect(option);
    setOpen(false);
  }
  return <div className="image-asset-search">
    <input
      type="search"
      role="combobox"
      aria-label="Tìm ảnh thay thế theo mã hoặc tên"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={open ? listId : undefined}
      aria-activedescendant={open && matches.length ? `${listId}-${Math.min(activeIndex, matches.length - 1)}` : undefined}
      placeholder="Gõ mã asset hoặc tên ảnh…"
      value={query}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onChange={event => { onQueryChange(event.target.value); setActiveIndex(0); setOpen(true); }}
      onKeyDown={event => {
        if (event.key === 'Escape') { setOpen(false); return; }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); setOpen(true);
          setActiveIndex(index => matches.length ? (index + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length : 0);
        }
        if (event.key === 'Enter' && open && matches.length) { event.preventDefault(); choose(matches[Math.min(activeIndex, matches.length - 1)]!); }
      }}
    />
    {open && <div id={listId} role="listbox" className="image-asset-suggestions">
      {matches.map((option, index) => <button
        id={`${listId}-${index}`}
        role="option"
        aria-selected={selectedId === option.id}
        className={index === activeIndex ? 'active' : ''}
        type="button"
        key={option.id}
        onMouseDown={event => event.preventDefault()}
        onClick={() => choose(option)}
      ><strong>@{option.code} · {option.assetName}</strong><small>{option.fileName} · v{option.versionNo}</small></button>)}
      {!matches.length && <p role="status">Không có ảnh khớp mã hoặc tên.</p>}
    </div>}
  </div>;
}
