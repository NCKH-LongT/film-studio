"use client";
import { memo, useState } from "react";

type Scene = {
  stableId: string;
  title: string;
  content: { action?: string; dialogue?: string; heading?: string };
  shots: {
    stableId: string;
    order: number;
    content: Record<string, unknown>;
  }[];
  links: {
    asset: { logicalId: string; name: string };
    assetVersion: { versionNo: number };
  }[];
};
type Episode = { number: number; title: string; scenes: Scene[] };
type Brief = {
  name: string;
  synopsis: string;
  genre: string;
  visualStyle: string;
  bible?: unknown;
};

function summarize(episode: Episode | undefined, part: "first" | "last") {
  if (!episode) return "Không có tập liền kề.";
  const scene = part === "last" ? episode.scenes.at(-1) : episode.scenes[0];
  return `Tập ${episode.number}: ${episode.title}. ${scene ? `${scene.title}: ${(scene.content.action || "").slice(0, 1300)}` : "Chưa có cảnh."}`;
}
export const EpisodeShotTools = memo(function EpisodeShotTools({
  episode,
  episodes,
  brief,
}: {
  episode: Episode;
  episodes: Episode[];
  brief: Brief;
}) {
  const [copied, setCopied] = useState(false);
  const previous = episodes
    .filter((item) => item.number < episode.number)
    .sort((a, b) => b.number - a.number)[0];
  const next = episodes
    .filter((item) => item.number > episode.number)
    .sort((a, b) => a.number - b.number)[0];
  const exampleScene = episode.scenes[0];
  const exampleOrder =
    Math.max(0, ...(exampleScene?.shots || []).map((shot) => shot.order)) + 1;
  const prompt = `Bạn là biên kịch kiêm đạo diễn hình ảnh cho Film Studio. Hãy thiết kế shot cho từng cảnh của TẬP ${episode.number}: ${episode.title}.

TỔNG QUAN PHIM
Tên: ${brief.name}\nThể loại: ${brief.genre || "chưa đặt"}\nPhong cách hình: ${brief.visualStyle || "chưa đặt"}\nLogline: ${(brief.synopsis || "").slice(0, 3000)}\nFilm Bible: ${JSON.stringify(brief.bible || {}).slice(0, 4000)}

MẠCH TRUYỆN
Kết tập trước: ${summarize(previous, "last")}
Đầu tập sau: ${summarize(next, "first")}
Giữ nguyên nhân vật, động cơ, mốc thời gian và vị trí đạo cụ. Mỗi shot phải nối hợp lý với shot trước và mở đường cho shot sau. Không tự thay đổi tình tiết hay tên asset đã ghim.

CẢNH TẬP NÀY
${episode.scenes.map((scene) => `### ${scene.stableId} — ${scene.title}\n${scene.content.heading || ""}\nAction: ${(scene.content.action || "").slice(0, 6000)}\nDialogue: ${(scene.content.dialogue || "").slice(0, 3000)}\nAsset ghim: ${scene.links.map((link) => `@${link.asset.logicalId} ${link.asset.name} v${link.assetVersion.versionNo}`).join(", ") || "chưa có"}\nShot hiện có: ${scene.shots.map((shot) => shot.stableId).join(", ") || "chưa có"}`).join("\n\n")}

YÊU CẦU ĐẦU RA
1. Phân cảnh thành shot có mục đích kể chuyện, nhịp dựng tự nhiên và chuyển tiếp liên tục. Mỗi shot khoảng 3–8 giây nếu nội dung cho phép; mô tả động tác vừa đủ cho thời lượng, không tua nhanh.
2. Ghi góc máy, cỡ cảnh, chuyển động camera, hành động, cảm xúc, continuity, asset ID và gợi ý prompt video trong content. Chỉ dùng asset đã ghim hoặc đánh dấu thiếu asset cần duyệt.
3. Trả về MỘT file JSON riêng cho mỗi cảnh theo mẫu sau. Không thêm markdown fence hay bình luận ngoài JSON. stableId phải duy nhất trong cảnh; order bắt đầu từ số tiếp theo sau shot hiện có; không ghi đè shot cũ.
{"schemaVersion":"1.0","sceneStableId":"${exampleScene?.stableId || "EP01-SC01"}","shots":[{"stableId":"${exampleScene?.stableId || "EP01-SC01"}-SH${String(exampleOrder).padStart(2, "0")}","order":${exampleOrder},"content":{"description":"...","durationSec":5,"camera":"...","action":"...","continuity":"...","assetIds":[],"videoPrompt":"..."}}]}
4. Sau mỗi JSON, giải thích ngắn cách nối nhịp với cảnh trước/sau và các điểm cần người dùng xác nhận.`;
  return (
    <details className="panel episode-prompt-panel">
      <summary>Prompt ChatGPT tạo shot cho cả tập</summary>
      <p className="muted">
        Bao gồm mạch tập trước/tập sau, kịch bản từng cảnh và asset đã ghim.
        Dùng trong ChatGPT Work rồi nhập JSON tại tab Shot của từng cảnh.
      </p>
      <div className="inline-form">
        <button
          className="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(prompt);
            setCopied(true);
          }}
        >
          {copied ? "Đã sao chép" : "Sao chép prompt"}
        </button>
        <button
          className="outline"
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob([prompt], { type: "text/plain;charset=utf-8" }),
            );
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = `episode-${episode.number}-shot-prompt.txt`;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          Tải .txt
        </button>
      </div>
      <textarea
        readOnly
        rows={14}
        value={prompt}
        aria-label="Prompt tạo shot"
      />
    </details>
  );
});
