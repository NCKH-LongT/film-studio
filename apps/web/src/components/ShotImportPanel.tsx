"use client";
import { useState } from "react";
import { TemplateDownloadIcon } from './TemplateDownloadIcon';

type Shot = {
  stableId: string;
  order: number;
  content: Record<string, unknown>;
};
export function ShotImportPanel({
  sceneId,
  sceneStableId,
  existing,
  onImported,
}: {
  sceneId: string;
  sceneStableId: string;
  existing: Shot[];
  onImported: () => Promise<void>;
}) {
  const next = Math.max(0, ...existing.map((shot) => shot.order)) + 1;
  const template = {
    schemaVersion: "1.0",
    sceneStableId,
    shots: [
      {
        stableId: `${sceneStableId}-SH${String(next).padStart(2, "0")}`,
        order: next,
        content: {
          description: "Mô tả shot",
          durationSec: 5,
          camera: "Medium shot",
          action: "Hành động",
          continuity: "Nối với shot trước",
          assetIds: [],
          videoPrompt: "Prompt tạo video",
        },
      },
    ],
  };
  const [source, setSource] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function submit() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const document = JSON.parse(source);
      if (document.sceneStableId !== sceneStableId)
        throw Error("sceneStableId không khớp cảnh đang mở");
      if (!Array.isArray(document.shots) || !document.shots.length)
        throw Error("File chưa có shot");
      const response = await fetch(
        `/api/studio/scenes/${sceneId}/shots/import`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(document),
        },
      );
      const result = await response.json();
      if (!response.ok)
        throw Error(result.message || `HTTP ${response.status}`);
      setMessage(`Đã nhập ${result.imported} shot.`);
      setSource("");
      await onImported();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="shot-import">
      <summary>Nhập shot JSON do AI tạo</summary>
      <p className="muted">
        Chỉ thêm shot mới. ID hoặc thứ tự trùng sẽ bị từ chối; kịch bản đã duyệt
        không bị thay đổi.
      </p>
      <div className="inline-form">
        <TemplateDownloadIcon href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(template, null, 2))}`} label={`Tải mẫu JSON shot ${sceneStableId}`} filename={`shot-template-${sceneStableId}.json`} />
        <input
          type="file"
          accept=".json,application/json"
          aria-label="Chọn file shot JSON"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (file) setSource(await file.text());
          }}
        />
      </div>
      <textarea
        rows={8}
        value={source}
        onChange={(event) => setSource(event.target.value)}
        placeholder="Dán JSON shot từ ChatGPT vào đây"
        aria-label="Nội dung JSON shot"
      />
      <button
        className="primary"
        disabled={busy || !source.trim()}
        onClick={() => void submit()}
      >
        {busy ? "Đang nhập…" : "Kiểm tra và nhập shot"}
      </button>
      {message && <p role="status">{message}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}
