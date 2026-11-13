import { Worker } from "bullmq";
import { PrismaClient } from "@prisma/client";
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { jobTelemetry } from "@film/job-telemetry";
import { volumeFilter, type VolumePoint } from "./volume";
import { wrapSubtitle } from './subtitles';
import { releaseProjectBytes, reserveProjectBytes } from '@film/storage-quota';

const ffmpeg = require("ffmpeg-static") as string,
  ffprobe = require("ffprobe-static").path as string,
  exec = promisify(execFile),
  db = new PrismaClient();
const u = new URL(process.env.REDIS_URL || "redis://localhost:43183");
const s3 = new S3Client({
  region: "us-east-1",
  endpoint: process.env.S3_ENDPOINT || "http://localhost:43190",
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY || "filmdev",
    secretAccessKey: process.env.S3_SECRET_KEY || "filmdevpassword",
  },
});
const bucket = process.env.S3_BUCKET || "film-studio";
async function download(key: string) {
  const o = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const chunks: Buffer[] = [];
  for await (const c of o.Body as Readable) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}
async function storeProjectObject(projectId: string, key: string, bytes: Buffer, contentType: string, checksum?: string) {
  const existing = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key })).catch(error => { if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null; throw error; });
  if (existing) return;
  const reserved = await reserveProjectBytes(db, projectId, bytes.length);
  try { await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType, ...(checksum ? { Metadata: { sha256: checksum } } : {}) })); }
  catch (error) { if (reserved) await releaseProjectBytes(db, projectId, bytes.length); throw error; }
}
function srtTime(seconds: number) {
  const ms = Math.round(seconds * 1000),
    h = Math.floor(ms / 3600000),
    m = Math.floor((ms % 3600000) / 60000),
    s = Math.floor((ms % 60000) / 1000),
    n = ms % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(n).padStart(3, "0")}`;
}
async function render(renderJobId: string) {
  const job = await db.renderJob.findUnique({
    where: { id: renderJobId },
    include: { timelineVersion: true },
  });
  if (!job) return;
  if (job.status === "READY") return;
  await db.renderJob.update({
    where: { id: renderJobId },
    data: { status: "PROCESSING" },
  });
  const log = (
    stage: string,
    message: string,
    progress?: number,
    level: "info" | "error" = "info",
  ) =>
    jobTelemetry.append(
      job.projectId,
      "render",
      renderJobId,
      stage,
      message,
      progress,
      level,
    );
  await log("PROCESSING", "Bắt đầu dựng phim từ timeline đã duyệt", 3);
  const tracks = job.timelineVersion.tracks as {
    clips: {
      takeId: string;
      trimStartSec: number;
      durationSec: number;
      zoomStart?: number;
      zoomEnd?: number;
      volume?: number;
      muted?: boolean;
      volumePoints?: VolumePoint[];
    }[];
    subtitles?: { startSec: number; endSec: number; text: string }[];
    music?: { storageKey: string; volume: number; volumePoints?: VolumePoint[] } | null;
    audioClips?: { storageKey: string; startSec: number; trimStartSec: number; durationSec: number; volume: number; volumePoints?: VolumePoint[] }[];
  };
  const dir = await mkdtemp(join(tmpdir(), "film-render-"));
  try {
    const ratio = job.timelineVersion.aspectRatio,
      width = ratio === "9:16" ? 1080 : 1920,
      height = ratio === "9:16" ? 1920 : 1080,
      fps = job.timelineVersion.fps;
    const list: string[] = [];
    let expected = 0;
    for (let i = 0; i < tracks.clips.length; i++) {
      await log(
        "CLIPS",
        `Đang chuẩn hóa clip ${i + 1}/${tracks.clips.length}`,
        5 + (75 * i) / Math.max(1, tracks.clips.length),
      );
      const clip = tracks.clips[i]!,
        take = await db.videoTake.findUnique({ where: { id: clip.takeId } });
      if (!take || take.status !== "APPROVED")
        throw new Error("Timeline contains unapproved take");
      const source = join(dir, `source-${i}.mp4`),
        normalized = join(dir, `clip-${i}.mp4`);
      await writeFile(source, await download(take.storageKey));
      const audioProbe = await exec(
        ffprobe,
        [
          "-v",
          "error",
          "-select_streams",
          "a:0",
          "-show_entries",
          "stream=index",
          "-of",
          "csv=p=0",
          source,
        ],
        { timeout: 30000 },
      );
      const hasAudio = !!audioProbe.stdout.trim();
      const baseFilter = `scale=${width}:${height}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
      const zoomStart = clip.zoomStart ?? 1,
        zoomEnd = clip.zoomEnd ?? 1,
        frameCount = Math.max(1, Math.round(clip.durationSec * fps) - 1);
      const zoomFilter =
        zoomStart === 1 && zoomEnd === 1
          ? ""
          : `,fps=${fps},zoompan=z='${zoomStart}+(${zoomEnd - zoomStart})*min(on/${frameCount},1)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${width}x${height}:fps=${fps}`;
      const args = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        source,
        ...(hasAudio
          ? []
          : [
              "-f",
              "lavfi",
              "-i",
              "anullsrc=channel_layout=stereo:sample_rate=48000",
            ]),
        "-ss",
        String(clip.trimStartSec),
        "-t",
        String(clip.durationSec),
        "-map",
        "0:v:0",
        "-map",
        hasAudio ? "0:a:0" : "1:a:0",
        "-vf",
        baseFilter + zoomFilter,
        "-af",
        `${volumeFilter(clip.muted ? 0 : clip.volume ?? 1, clip.muted ? [] : clip.volumePoints)},apad`,
        "-r",
        String(fps),
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-b:a",
        "192k",
        "-y",
        normalized,
      ];
      await exec(ffmpeg, args, { timeout: 300000 });
      list.push(`file '${normalized}'`);
      expected += clip.durationSec;
    }
    await log("CONCAT", "Đang ghép các clip thành MP4", 82);
    const listFile = join(dir, "list.txt"),
      joined = join(dir, "joined.mp4"),
      output = join(dir, "film.mp4");
    await writeFile(listFile, list.join("\n"));
    await exec(
      ffmpeg,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        listFile,
        "-c",
        "copy",
        "-y",
        joined,
      ],
      { timeout: 180000 },
    );
    let subtitleKey: string | undefined;
    let subtitleBytes: Buffer | undefined;
    if (tracks.subtitles?.length) {
      const text = tracks.subtitles.map((s, i) => `${i + 1}\n${srtTime(s.startSec)} --> ${srtTime(s.endSec)}\n${wrapSubtitle(s.text, ratio === '9:16' ? 24 : 42)}\n`).join('\n');
      const subtitleFile = join(dir, 'subtitles.srt');
      await writeFile(subtitleFile, text);
      subtitleKey = `renders/${job.projectId}/${renderJobId}/subtitles.srt`;
      subtitleBytes = Buffer.from(text);
    }
    const audioOutput = subtitleKey ? join(dir, 'mixed.mp4') : output;
    if (tracks.audioClips?.length) {
      const inputArgs: string[] = [];
      const filters = ['[0:a]volume=1[original]'];
      const mixInputs = ['[original]'];
      for (let i = 0; i < tracks.audioClips.length; i++) {
        const clip = tracks.audioClips[i]!;
        if (!clip.storageKey.startsWith(`audio/${job.projectId}/`)) throw new Error('Invalid audio clip');
        const source = join(dir, `audio-${i}`);
        await writeFile(source, await download(clip.storageKey));
        inputArgs.push('-i', source);
        const label = `audio${i}`;
        filters.push(`[${i + 1}:a]atrim=start=${clip.trimStartSec}:duration=${clip.durationSec},asetpts=PTS-STARTPTS,${volumeFilter(clip.volume, clip.volumePoints)},adelay=${Math.round(clip.startSec * 1000)}:all=1[${label}]`);
        mixInputs.push(`[${label}]`);
      }
      filters.push(`${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0[mixed]`);
      await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', joined, ...inputArgs, '-filter_complex', filters.join(';'), '-map', '0:v:0', '-map', '[mixed]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-t', String(expected), '-movflags', '+faststart', '-y', audioOutput], { timeout: 180000 });
    } else if (tracks.music?.storageKey) {
      if (
        !tracks.music.storageKey.startsWith(`audio/${job.projectId}/`) ||
        !Number.isFinite(tracks.music.volume) ||
        tracks.music.volume < 0 ||
        tracks.music.volume > 1
      )
        throw new Error("Invalid music track");
      const music = join(dir, "music");
      await writeFile(music, await download(tracks.music.storageKey));
      await exec(
        ffmpeg,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          joined,
          "-stream_loop",
          "-1",
          "-i",
          music,
          "-filter_complex",
          `[0:a]volume=1[original];[1:a]${volumeFilter(tracks.music.volume, tracks.music.volumePoints)}[background];[original][background]amix=inputs=2:duration=first:dropout_transition=0[mixed]`,
          "-map",
          "0:v:0",
          "-map",
          "[mixed]",
          "-c:v",
          "copy",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-t",
          String(expected),
          "-movflags",
          "+faststart",
          "-y",
          audioOutput,
        ],
        { timeout: 180000 },
      );
    } else
      await exec(
        ffmpeg,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          joined,
          "-c",
          "copy",
          "-movflags",
          "+faststart",
          "-y",
          audioOutput,
        ],
        { timeout: 180000 },
      );
    if (subtitleKey) {
      const fontSize = ratio === '9:16' ? 68 : 54;
      const margin = ratio === '9:16' ? 100 : 80;
      await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', audioOutput, '-vf', `subtitles=${join(dir, 'subtitles.srt')}:force_style='FontName=DejaVu Sans,FontSize=${fontSize},Outline=3,Shadow=1,Alignment=2,MarginL=${margin},MarginR=${margin},MarginV=${margin}'`, '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', '-y', output], { timeout: 300000 });
    }
    const probe = await exec(
      ffprobe,
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "json",
        output,
      ],
      { timeout: 30000 },
    );
    const duration = Number(JSON.parse(probe.stdout).format.duration);
    if (
      !Number.isFinite(duration) ||
      Math.abs(duration - expected) > Math.max(1.5, tracks.clips.length * 0.2)
    )
      throw new Error(
        `Render duration mismatch: expected ${expected}, got ${duration}`,
      );
    const bytes = await readFile(output),
      checksum = createHash("sha256").update(bytes).digest("hex"),
      key = `renders/${job.projectId}/${renderJobId}/${checksum}.mp4`;
    await log("UPLOADING", "Đang lưu phim vào kho media", 92);
    await storeProjectObject(job.projectId, key, bytes, 'video/mp4', checksum);
    if (subtitleKey && subtitleBytes) await storeProjectObject(job.projectId, subtitleKey, subtitleBytes, 'text/plain; charset=utf-8');
    await db.renderJob.update({
      where: { id: renderJobId },
      data: {
        status: "READY",
        storageKey: key,
        subtitleKey,
        sha256: checksum,
        durationSec: duration,
      },
    });
    await db.projectStatsSnapshot.updateMany({ where: { projectId: job.projectId }, data: { updatedAt: new Date(0) } });
    await log("READY", `Render hoàn tất (${duration.toFixed(1)} giây)`, 100);
  } catch (error) {
    await db.renderJob.update({
      where: { id: renderJobId },
      data: {
        status: "FAILED",
        error: error instanceof Error ? error.message : String(error),
      },
    });
    await log(
      "FAILED",
      "Render thất bại; xem lỗi trong chi tiết job",
      undefined,
      "error",
    );
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
const worker = new Worker(
  "film-renders",
  async (job) => render(job.data.renderJobId),
  {
    connection: { host: u.hostname, port: Number(u.port || 6379) },
    concurrency: 1,
  },
);
worker.on("failed", (job, error) => {
  console.error(`Render ${job?.id} failed: ${error.message}`);
  if (job && job.attemptsMade < (job.opts.attempts || 1))
    void (async () => {
      const row = await db.renderJob.findUnique({
        where: { id: job.data.renderJobId },
        select: { projectId: true },
      });
      if (row) {
        await db.renderJob.updateMany({
          where: { id: job.data.renderJobId, status: "FAILED" },
          data: { status: "QUEUED" },
        });
        await jobTelemetry.append(
          row.projectId,
          "render",
          job.data.renderJobId,
          "RETRY",
          `Thử lại lần ${job.attemptsMade + 1}/${job.opts.attempts}`,
          0,
          "warn",
        );
      }
    })().catch(console.error);
});
console.log("Render worker ready");
process.on("SIGINT", async () => {
  await worker.close();
  await db.$disconnect();
  process.exit(0);
});
