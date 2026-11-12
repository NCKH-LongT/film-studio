import { CallHandler, ExecutionContext, Inject, Injectable, NestInterceptor } from '@nestjs/common';
import { mergeMap, Observable } from 'rxjs';
import { Db } from './db';
import { ProjectOverviewService } from './project-overview.service';

@Injectable()
export class StatsRefreshInterceptor implements NestInterceptor {
  constructor(@Inject(Db) private db: Db, @Inject(ProjectOverviewService) private overview: ProjectOverviewService) {}
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{ method: string; path: string }>();
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return next.handle();
    return next.handle().pipe(mergeMap(async value => {
      try { const id = await this.resolve(request.path, value); if (id) await this.overview.invalidate(id); }
      catch (error) { console.error('Stats refresh scheduling failed', error instanceof Error ? error.message : String(error)); }
      return value;
    }));
  }
  private async resolve(path: string, value: unknown): Promise<string | null> {
    const parts = path.split('/').filter(Boolean);
    if (parts[0] === 'v1') parts.shift();
    const id = parts[1];
    if (parts[0] === 'projects') return id || (value && typeof value === 'object' && 'id' in value ? String(value.id) : null);
    if (!id) return null;
    if (parts[0] === 'scenes') return (await this.db.scene.findUnique({ where: { id }, select: { episode: { select: { projectId: true } } } }))?.episode.projectId || null;
    if (parts[0] === 'shots') return (await this.db.shot.findUnique({ where: { id }, select: { scene: { select: { episode: { select: { projectId: true } } } } } }))?.scene.episode.projectId || null;
    if (parts[0] === 'takes') return (await this.db.videoTake.findUnique({ where: { id }, select: { shot: { select: { scene: { select: { episode: { select: { projectId: true } } } } } } } }))?.shot.scene.episode.projectId || null;
    if (parts[0] === 'episodes') return (await this.db.episode.findUnique({ where: { id }, select: { projectId: true } }))?.projectId || null;
    if (parts[0] === 'imports' && parts[1] === 'items' && parts[2]) return (await this.db.importItem.findUnique({ where: { id: parts[2] }, select: { batch: { select: { projectId: true } } } }))?.batch.projectId || null;
    if (parts[0] === 'imports' && parts[1] === 'batches' && parts[2]) return (await this.db.importBatch.findUnique({ where: { id: parts[2] }, select: { projectId: true } }))?.projectId || null;
    return null;
  }
}
