import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import { Queue } from "bullmq";
import { Db } from "./db";
import { StudioService } from "./studio.service";
import { jobTelemetry } from "@film/job-telemetry";
import { StorageQuotaService } from './storage-quota.service';

type Clip = {
  takeId: string;
  trimStartSec: number;
  durationSec: number;
  zoomStart?: number;
  zoomEnd?: number;
  volume?: number;
  muted?: boolean;
  volumePoints?: { atSec: number; volume: number }[];
};
type Timeline = {
  clips: Clip[];
  subtitles?: { startSec: number; endSec: number; text: string }[];
  music?: { storageKey: string; name: string; volume: number; volumePoints?: { atSec: number; volume: number }[] } | null;
  audioClips?: { storageKey: string; name: string; startSec: number; trimStartSec: number; durationSec: number; sourceDurationSec: number; volume: number; volumePoints?: { atSec: number; volume: number }[] }[];
};
@Injectable()
export class TimelineService {
  private queue: Queue;
  private transcriptionQueue: Queue;
  private s3 = new S3Client({
    region: "us-east-1",
    endpoint: process.env.S3_ENDPOINT || "http://localhost:43190",
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY || "filmdev",
      secretAccessKey: process.env.S3_SECRET_KEY || "filmdevpassword",
    },
  });
  constructor(
    @Inject(Db) private db: Db,
    @Inject(StudioService) private studio: StudioService,
    @Inject(StorageQuotaService) private storageQuota: StorageQuotaService,
  ) {
    const u = new URL(process.env.REDIS_URL || "redis://localhost:43183");
    this.queue = new Queue("film-renders", {
      connection: { host: u.hostname, port: Number(u.port || 6379) },
    });
    this.transcriptionQueue = new Queue("film-transcriptions", {
      connection: { host: u.hostname, port: Number(u.port || 6379) },
    });
  }
  async takes(userId: string, projectId: string) {
    await this.studio.project(userId, projectId);
    return this.db.videoTake.findMany({
      where: {
        status: "APPROVED",
        shot: { scene: { episode: { projectId } } },
      },
      select: { id: true, status: true, durationSec: true, createdAt: true, shot: { select: { id: true, stableId: true, order: true, scene: { select: { stableId: true, title: true, order: true, episode: { select: { number: true, title: true } } } }, frames: { where: { role: 'first' }, select: { assetVersionId: true }, take: 1 } } } },
      orderBy: { createdAt: "desc" },
    });
  }
  async transcribeAudio(userId: string, projectId: string, body: { clips?: Clip[] }) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const clips = body?.clips;
    if (!Array.isArray(clips) || !clips.length || clips.length > 100) throw new BadRequestException('Timeline cần có 1–100 clip');
    const takeIds = [...new Set(clips.map(clip => clip?.takeId))];
    if (takeIds.some(id => typeof id !== 'string')) throw new BadRequestException('Take không hợp lệ');
    const takes = await this.db.videoTake.findMany({ where: { id: { in: takeIds }, status: 'APPROVED', shot: { scene: { episode: { projectId } } } }, select: { id: true, durationSec: true } });
    const byId = new Map(takes.map(take => [take.id, take]));
    let total = 0;
    for (const clip of clips) {
      const duration = byId.get(clip.takeId)?.durationSec;
      if (duration == null || !Number.isFinite(clip.trimStartSec) || clip.trimStartSec < 0 || !Number.isFinite(clip.durationSec) || clip.durationSec <= 0 || clip.trimStartSec + clip.durationSec > duration + 0.05 || clip.muted !== undefined && typeof clip.muted !== 'boolean' || clip.volume !== undefined && (!Number.isFinite(clip.volume) || clip.volume < 0 || clip.volume > 2)) throw new BadRequestException('Clip phải dùng take đã duyệt và nằm trong thời lượng video');
      total += clip.durationSec;
    }
    if (total > 300) throw new BadRequestException('Timeline tối đa 300 giây');
    const input = { clips: clips.map(({ takeId, trimStartSec, durationSec, volume, muted }) => ({ takeId, trimStartSec, durationSec, volume, muted })) };
    const job = await this.db.generationJob.create({ data: { projectId, targetType: 'timeline', targetId: projectId, provider: 'whisper-local', model: process.env.WHISPER_MODEL || 'small', workflow: 'timeline_transcription', input, idempotencyKey: randomUUID(), actorUserId: userId, estimatedCost: 0 } });
    try {
      await this.transcriptionQueue.add('transcribe', { jobId: job.id }, { jobId: job.id, attempts: 2, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 100, removeOnFail: 100 });
      await jobTelemetry.append(projectId, 'generation', job.id, 'QUEUED', 'Đã xếp hàng nhận dạng lời thoại từ âm thanh clip', 0);
    } catch (error) {
      await this.db.generationJob.update({ where: { id: job.id }, data: { status: 'FAILED', error: 'Không thể xếp hàng nhận dạng âm thanh' } });
      throw error;
    }
    return { id: job.id, status: job.status };
  }
  async transcription(userId: string, projectId: string, jobId: string) {
    await this.studio.project(userId, projectId);
    const job = await this.db.generationJob.findFirst({ where: { id: jobId, projectId, workflow: 'timeline_transcription' }, select: { id: true, status: true, error: true, result: true, input: true } });
    if (!job) throw new NotFoundException('Không tìm thấy tác vụ phụ đề');
    return job;
  }
  async takeVersions(userId: string, projectId: string) {
    await this.studio.project(userId, projectId);
    return this.db.videoTake.findMany({ where: { shot: { scene: { episode: { projectId } } } }, include: { shot: { select: { id: true, stableId: true } } }, orderBy: { createdAt: 'desc' } });
  }
  async versions(userId: string, projectId: string) {
    await this.studio.project(userId, projectId);
    return this.db.timelineVersion.findMany({ where: { projectId }, orderBy: { versionNo: 'desc' }, select: { id: true, versionNo: true, status: true, createdAt: true, renders: { select: { id: true, status: true } } } });
  }
  async deleteVersion(userId: string, projectId: string, versionId: string) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const version = await this.db.timelineVersion.findFirst({ where: { id: versionId, projectId }, include: { renders: { select: { id: true } } } });
    if (!version) throw new NotFoundException('Phiên bản timeline không tồn tại');
    if (version.renders.length) throw new BadRequestException('Phiên bản đã có render; không thể xóa lịch sử đầu vào của bản phim');
    await this.db.timelineVersion.delete({ where: { id: versionId } });
    return { deleted: true };
  }
  async get(userId: string, projectId: string) {
    await this.studio.project(userId, projectId);
    return this.db.timelineVersion.findFirst({
      where: { projectId },
      orderBy: { versionNo: "desc" },
    });
  }
  async uploadMusic(
    userId: string,
    projectId: string,
    file: Express.Multer.File,
  ) {
    await this.studio.project(userId, projectId, "EDITOR");
    if (!file?.buffer || !file.size || file.size > 30 * 1048576)
      throw new BadRequestException("Nhạc nền phải nhỏ hơn 30 MB");
    const allowed: Record<string, string> = {
      "audio/mpeg": "mp3",
      "audio/wav": "wav",
      "audio/x-wav": "wav",
      "audio/mp4": "m4a",
      "audio/aac": "aac",
    };
    const ext = allowed[file.mimetype];
    if (!ext)
      throw new BadRequestException("Chỉ hỗ trợ MP3, WAV, M4A hoặc AAC");
    const key = `audio/${projectId}/${randomUUID()}.${ext}`;
    const reserved = await this.storageQuota.reserve(projectId, file.size);
    try { await this.s3.send(
      new PutObjectCommand({
        Bucket: process.env.S3_BUCKET || "film-studio",
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype,
      }),
    ); } catch (error) { if (reserved) await this.storageQuota.release(projectId, file.size); throw error; }
    return {
      storageKey: key,
      name: file.originalname.slice(0, 120),
      volume: 0.35,
    };
  }
  async musicMedia(
    userId: string,
    projectId: string,
    key: string,
    range?: string,
  ) {
    await this.studio.project(userId, projectId);
    if (
      !key?.startsWith(`audio/${projectId}/`) ||
      !/^audio\/[A-Za-z0-9_-]+\/[A-Za-z0-9-]+\.(mp3|wav|m4a|aac)$/.test(key)
    )
      throw new BadRequestException("Nhạc nền không thuộc dự án");
    return this.s3.send(
      new GetObjectCommand({
        Bucket: process.env.S3_BUCKET || "film-studio",
        Key: key,
        ...(range && /^bytes=\d*-\d*$/.test(range) ? { Range: range } : {}),
      }),
    );
  }
  async save(
    userId: string,
    projectId: string,
    b: { tracks: Timeline; fps: number; aspectRatio: string },
  ) {
    await this.studio.project(userId, projectId, "EDITOR");
    if (
      !b.tracks ||
      !Array.isArray(b.tracks.clips) ||
      !b.tracks.clips.length ||
      b.tracks.clips.length > 100 ||
      ![24, 30].includes(b.fps) ||
      !["16:9", "9:16"].includes(b.aspectRatio)
    )
      throw new BadRequestException("Invalid timeline");
    let total = 0;
    for (const clip of b.tracks.clips) {
      const take = await this.db.videoTake.findUnique({
        where: { id: clip.takeId },
        include: {
          shot: { include: { scene: { include: { episode: true } } } },
        },
      });
      if (
        !take ||
        take.status !== "APPROVED" ||
        take.shot.scene.episode.projectId !== projectId ||
        !Number.isFinite(clip.trimStartSec) ||
        clip.trimStartSec < 0 ||
        !Number.isFinite(clip.durationSec) ||
        clip.durationSec <= 0 ||
        take.durationSec === null ||
        clip.trimStartSec + clip.durationSec > take.durationSec + 0.05
      )
        throw new BadRequestException("Invalid or unapproved timeline clip");
      if (
        [clip.zoomStart, clip.zoomEnd].some(
          (value) =>
            value !== undefined &&
            (!Number.isFinite(value) || value < 1 || value > 2),
        )
      )
        throw new BadRequestException("Zoom keyframe phải từ 1 đến 2");
      if (clip.volume !== undefined && (!Number.isFinite(clip.volume) || clip.volume < 0 || clip.volume > 2) || clip.muted !== undefined && typeof clip.muted !== 'boolean') throw new BadRequestException('Âm lượng clip không hợp lệ');
      this.validatePoints(clip.volumePoints, clip.durationSec);
      total += clip.durationSec;
    }
    if (total > 300)
      throw new BadRequestException("Timeline exceeds 300 seconds");
    const subtitles = b.tracks.subtitles || [];
    if (
      !Array.isArray(subtitles) ||
      subtitles.length > 200 ||
      subtitles.some(
        (s) =>
          !Number.isFinite(s.startSec) ||
          !Number.isFinite(s.endSec) ||
          s.startSec < 0 ||
          s.endSec <= s.startSec ||
          s.endSec > total ||
          typeof s.text !== "string" ||
          s.text.length > 500,
      )
    )
      throw new BadRequestException("Invalid subtitles");
    const music = b.tracks.music;
    const audioClips = b.tracks.audioClips || [];
    if (!Array.isArray(audioClips) || audioClips.length > 30 || (music && audioClips.length)) throw new BadRequestException('Track âm thanh không hợp lệ');
    const audioKeys = new Set<string>();
    for (const clip of audioClips) {
      if (typeof clip.storageKey !== 'string' || !/^audio\/[A-Za-z0-9_-]+\/[A-Za-z0-9-]+\.(mp3|wav|m4a|aac)$/.test(clip.storageKey) || !clip.storageKey.startsWith(`audio/${projectId}/`) || typeof clip.name !== 'string' || clip.name.length > 120 || !Number.isFinite(clip.startSec) || clip.startSec < 0 || !Number.isFinite(clip.trimStartSec) || clip.trimStartSec < 0 || !Number.isFinite(clip.durationSec) || clip.durationSec <= 0 || !Number.isFinite(clip.sourceDurationSec) || clip.sourceDurationSec <= 0 || clip.trimStartSec + clip.durationSec > clip.sourceDurationSec + 0.05 || clip.startSec + clip.durationSec > total + 0.05 || !Number.isFinite(clip.volume) || clip.volume < 0 || clip.volume > 1) throw new BadRequestException('Đoạn nhạc vượt ngoài tệp hoặc timeline');
      this.validatePoints(clip.volumePoints, clip.durationSec);
      audioKeys.add(clip.storageKey);
    }
    for (const key of audioKeys) {
      try { await this.s3.send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET || 'film-studio', Key: key })); }
      catch { throw new BadRequestException('Không tìm thấy tệp âm thanh trên track'); }
    }
    if (music) {
      if (
        typeof music.storageKey !== "string" ||
        !music.storageKey.startsWith(`audio/${projectId}/`) ||
        typeof music.name !== "string" ||
        music.name.length > 120 ||
        !Number.isFinite(music.volume) ||
        music.volume < 0 ||
        music.volume > 1
      )
        throw new BadRequestException("Nhạc nền không hợp lệ");
      this.validatePoints(music.volumePoints, total);
      try {
        await this.s3.send(
          new HeadObjectCommand({
            Bucket: process.env.S3_BUCKET || "film-studio",
            Key: music.storageKey,
          }),
        );
      } catch {
        throw new BadRequestException("Không tìm thấy nhạc nền trong dự án");
      }
    }
    const latest = await this.db.timelineVersion.findFirst({
      where: { projectId },
      orderBy: { versionNo: "desc" },
    });
    return this.db.timelineVersion.create({
      data: {
        projectId,
        versionNo: (latest?.versionNo || 0) + 1,
        fps: b.fps,
        aspectRatio: b.aspectRatio,
        tracks: b.tracks as Prisma.InputJsonValue,
        status: "APPROVED",
      },
    });
  }
  private validatePoints(points: { atSec: number; volume: number }[] | undefined, duration: number) {
    if (points === undefined) return;
    if (!Array.isArray(points) || points.length > 32 || points.some(point => !Number.isFinite(point?.atSec) || point.atSec < 0 || point.atSec > duration || !Number.isFinite(point?.volume) || point.volume < 0 || point.volume > 2)) throw new BadRequestException('Điểm âm lượng không hợp lệ');
    if (new Set(points.map(point => point.atSec)).size !== points.length) throw new BadRequestException('Điểm âm lượng không được trùng thời gian');
  }
  async render(
    userId: string,
    projectId: string,
    b: { timelineVersionId: string; idempotencyKey: string },
  ) {
    await this.studio.project(userId, projectId, "EDITOR");
    const timeline = await this.db.timelineVersion.findUnique({
      where: { id: b.timelineVersionId },
    });
    if (
      !timeline ||
      timeline.projectId !== projectId ||
      timeline.status !== "APPROVED" ||
      !b.idempotencyKey ||
      b.idempotencyKey.length < 8
    )
      throw new BadRequestException("Invalid render request");
    const job = await this.db.renderJob.upsert({
      where: {
        projectId_idempotencyKey: {
          projectId,
          idempotencyKey: b.idempotencyKey,
        },
      },
      update: {},
      create: {
        projectId,
        timelineVersionId: timeline.id,
        idempotencyKey: b.idempotencyKey,
        actorUserId: userId,
      },
    });
    if (job.status === "QUEUED")
      await jobTelemetry.append(
        projectId,
        "render",
        job.id,
        "QUEUED",
        "Đã xếp hàng render phim",
        0,
      );
    await this.queue.add(
      "render",
      { renderJobId: job.id },
      {
        jobId: job.id,
        attempts: 2,
        backoff: { type: "exponential", delay: 3000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
    return job;
  }
  async renders(userId: string, projectId: string) {
    await this.studio.project(userId, projectId);
    return this.db.renderJob.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
  }
  async deleteRender(userId: string, projectId: string, renderId: string) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const job = await this.db.renderJob.findFirst({ where: { id: renderId, projectId } });
    if (!job) throw new NotFoundException('Bản render không tồn tại');
    if (job.status === 'QUEUED' || job.status === 'PROCESSING') throw new BadRequestException('Đợi render kết thúc trước khi xóa');
    const keys = [job.storageKey, job.subtitleKey].filter((key): key is string => !!key && key.startsWith(`renders/${projectId}/${renderId}/`));
    if ([job.storageKey, job.subtitleKey].some(key => key && !keys.includes(key))) throw new BadRequestException('Đường dẫn bản render không hợp lệ');
    for (const key of keys) await this.s3.send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET || 'film-studio', Key: key }));
    await this.db.renderJob.delete({ where: { id: renderId } });
    await this.db.projectStatsSnapshot.updateMany({ where: { projectId }, data: { updatedAt: new Date(0) } });
    return { deleted: true, deletedFiles: keys.length };
  }
  async media(userId: string, renderId: string, range?: string) {
    const job = await this.db.renderJob.findUnique({ where: { id: renderId } });
    if (!job?.storageKey) throw new NotFoundException();
    await this.studio.project(userId, job.projectId);
    return this.s3.send(
      new GetObjectCommand({
        Bucket: process.env.S3_BUCKET || "film-studio",
        Key: job.storageKey,
        ...(range && /^bytes=\d*-\d*$/.test(range) ? { Range: range } : {}),
      }),
    );
  }
  async subtitles(userId: string, renderId: string) {
    const job = await this.db.renderJob.findUnique({ where: { id: renderId } });
    if (!job?.subtitleKey) throw new NotFoundException();
    await this.studio.project(userId, job.projectId);
    return this.s3.send(
      new GetObjectCommand({
        Bucket: process.env.S3_BUCKET || "film-studio",
        Key: job.subtitleKey,
      }),
    );
  }
}
