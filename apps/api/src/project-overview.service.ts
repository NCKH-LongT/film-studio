import { Inject, Injectable } from "@nestjs/common";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { Db } from "./db";
import { StudioService } from "./studio.service";
import { FirebaseStorageService } from "./firebase-storage.service";

const prefixes = [
  "imports",
  "ai-candidates",
  "pending-takes",
  "takes",
  "frames",
  "renders",
  "audio",
];

@Injectable()
export class ProjectOverviewService {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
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
    @Inject(FirebaseStorageService) private firebase: FirebaseStorageService,
  ) {}

  async get(userId: string, projectId: string) {
    await this.studio.project(userId, projectId);
    const snapshot = await this.db.projectStatsSnapshot.findUnique({ where: { projectId } });
    if (snapshot && typeof snapshot.data === 'object' && snapshot.data !== null && 'episodes' in snapshot.data && Date.now() - snapshot.updatedAt.getTime() < 5 * 60 * 1000) return snapshot.data;
    return this.refresh(projectId);
  }
  scheduleRefresh(projectId: string) {
    const previous = this.timers.get(projectId);
    if (previous) clearTimeout(previous);
    this.timers.set(projectId, setTimeout(() => {
      this.timers.delete(projectId);
      void this.refresh(projectId).catch(error => console.error('Project stats refresh failed', projectId, error instanceof Error ? error.message : String(error)));
    }, 3000));
  }
  async invalidate(projectId: string) {
    await this.db.projectStatsSnapshot.updateMany({ where: { projectId }, data: { updatedAt: new Date(0) } });
    this.scheduleRefresh(projectId);
  }
  async refresh(projectId: string) {
    const project = await this.db.project.findUnique({ where: { id: projectId }, select: { id: true, deletingAt: true } });
    if (!project || project.deletingAt) return null;
    const [episodes, assets, images, videos, renders] = await Promise.all([
      this.db.episode.findMany({
        where: { projectId },
        orderBy: { number: "asc" },
        select: {
          id: true,
          number: true,
          title: true,
          versions: {
            where: { status: "APPROVED" },
            select: { id: true },
            take: 1,
          },
          scenes: { select: { shots: { select: { id: true } } } },
        },
      }),
      this.db.asset.count({ where: { projectId } }),
      this.db.assetVersion.count({
        where: { asset: { projectId }, storageKey: { not: null } },
      }),
      this.db.videoTake.findMany({
        where: { shot: { scene: { episode: { projectId } } } },
        select: {
          id: true,
          status: true,
          shot: { select: { scene: { select: { episodeId: true } } } },
        },
      }),
      this.db.renderJob.count({ where: { projectId, status: "READY" } }),
    ]);
    const [storage, firebaseUsage] = await Promise.all([
      Promise.all(
        prefixes.map(async (prefix) => {
          let bytes = 0,
            objects = 0,
            token: string | undefined;
          do {
            const result = await this.s3.send(
              new ListObjectsV2Command({
                Bucket: process.env.S3_BUCKET || "film-studio",
                Prefix: `${prefix}/${projectId}/`,
                ContinuationToken: token,
              }),
            );
            for (const object of result.Contents || []) {
              bytes += object.Size || 0;
              objects++;
            }
            token = result.IsTruncated
              ? result.NextContinuationToken
              : undefined;
          } while (token);
          return { prefix, bytes, objects };
        }),
      ),
      this.firebase.projectUsage(projectId).catch(() => null),
    ]);
    const episodeStats = episodes.map((episode) => {
      const shotIds = new Set(
        episode.scenes.flatMap((scene) => scene.shots.map((shot) => shot.id)),
      );
      const approvedVideos = videos.filter(
        (video) =>
          video.status === "APPROVED" &&
          video.shot.scene.episodeId === episode.id,
      ).length;
      return {
        id: episode.id,
        number: episode.number,
        title: episode.title,
        scenes: episode.scenes.length,
        shots: shotIds.size,
        approvedVideos,
        scriptApproved: episode.versions.length > 0,
      };
    });
    const data = {
      episodes: episodes.length,
      scenes: episodeStats.reduce((sum, episode) => sum + episode.scenes, 0),
      shots: episodeStats.reduce((sum, episode) => sum + episode.shots, 0),
      assets,
      images,
      videos: videos.length,
      approvedVideos: videos.filter((video) => video.status === "APPROVED")
        .length,
      renders,
      storage: {
        bytes: storage.reduce((sum, item) => sum + item.bytes, 0),
        bucket: process.env.S3_BUCKET || "film-studio",
        locations: storage.filter((item) => item.objects > 0),
        firebase: firebaseUsage,
        firebaseConfigured: !!firebaseUsage || this.firebase.enabled(),
      },
      episodeStats,
    };
    await this.db.projectStatsSnapshot.upsert({ where: { projectId }, create: { projectId, data, storageBytes: BigInt(data.storage.bytes + (data.storage.firebase?.bytes || 0)) }, update: { data, storageBytes: BigInt(data.storage.bytes + (data.storage.firebase?.bytes || 0)) } });
    return data;
  }
}
