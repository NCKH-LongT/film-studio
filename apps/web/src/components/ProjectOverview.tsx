"use client";
import { useEffect, useState } from "react";

type Overview = {
  episodes: number;
  scenes: number;
  shots: number;
  assets: number;
  images: number;
  videos: number;
  approvedVideos: number;
  renders: number;
  storage: {
    bytes: number;
    bucket: string;
    firebase: {
      bucket: string;
      bytes: number;
      objects: number;
      prefix: string;
    } | null;
    firebaseConfigured: boolean;
    locations: { prefix: string; bytes: number; objects: number }[];
  };
  episodeStats: {
    id: string;
    number: number;
    title: string;
    scenes: number;
    shots: number;
    approvedVideos: number;
    scriptApproved: boolean;
  }[];
};
const size = (bytes: number) =>
  bytes >= 1073741824
    ? `${(bytes / 1073741824).toFixed(2)} GB`
    : bytes < 1048576
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`;
export function ProjectOverview({ projectId }: { projectId: string }) {
  const [data, setData] = useState<Overview | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/studio/projects/${projectId}/overview`)
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok)
          throw Error(result.message || `HTTP ${response.status}`);
        if (!cancelled) setData(result);
      })
      .catch((cause) => {
        if (!cancelled) setError(String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);
  if (error)
    return (
      <p className="error" role="alert">
        {error}
      </p>
    );
  if (!data) return <p className="muted">Đang tải thống kê dự án…</p>;
  return (
    <>
      <div className="stats overview-stats">
        {[
          ["TẬP", data.episodes],
          ["CẢNH", data.scenes],
          ["SHOT", data.shots],
          ["BỘ ASSET", data.assets],
          ["ẢNH ĐÃ DUYỆT", data.images],
          ["VIDEO TỔNG", data.videos],
          ["VIDEO ĐÃ DUYỆT", data.approvedVideos],
          ["BẢN RENDER", data.renders],
          [
            "DUNG LƯỢNG ĐÃ ĐO",
            size(data.storage.bytes + (data.storage.firebase?.bytes || 0)),
          ],
        ].map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <div className="overview-columns">
        <div className="panel">
          <h3>Tiến độ từng tập</h3>
          <div className="overview-episodes">
            {data.episodeStats.length ? (
              data.episodeStats.map((episode) => (
                <div key={episode.id}>
                  <strong>
                    EP{String(episode.number).padStart(2, "0")} ·{" "}
                    {episode.title}
                  </strong>
                  <span>
                    {episode.scenes} cảnh · {episode.shots} shot ·{" "}
                    {episode.approvedVideos} video duyệt
                  </span>
                  <small>
                    {episode.scriptApproved
                      ? "Kịch bản đã duyệt"
                      : "Kịch bản nháp"}
                  </small>
                </div>
              ))
            ) : (
              <p className="muted">Chưa có tập phim.</p>
            )}
          </div>
        </div>
        <div className="panel">
          <h3>Kho lưu trữ</h3>
          <p className="muted">
            MinIO bucket <strong>{data.storage.bucket}</strong>:{" "}
            {size(data.storage.bytes)}.
          </p>
          {data.storage.locations.map((location) => (
            <div className="storage-row" key={location.prefix}>
              <span>
                {location.prefix}/{projectId}/
              </span>
              <strong>{size(location.bytes)}</strong>
              <small>{location.objects} tệp</small>
            </div>
          ))}
          {data.storage.firebase && (
            <p className="muted">
              Firebase bucket <strong>{data.storage.firebase.bucket}</strong>:{" "}
              {size(data.storage.firebase.bytes)} ·{" "}
              {data.storage.firebase.objects} tệp tại{" "}
              {data.storage.firebase.prefix}
            </p>
          )}
          {data.storage.firebaseConfigured && !data.storage.firebase && (
            <p className="muted">Chưa đọc được dung lượng Firebase Storage.</p>
          )}
        </div>
      </div>
    </>
  );
}
