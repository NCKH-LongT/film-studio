import Redis from 'ioredis';

export type JobKind = 'drive' | 'generation' | 'render' | 'extract';
export type JobEvent = { at: string; level: 'info' | 'warn' | 'error'; stage: string; message: string; progress?: number };
export function safeJobErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/https?:\/\/\S+/gi, '[URL]').replace(/(key|token|password|secret)\s*[:=]\s*\S+/gi, '$1=[REDACTED]').slice(0, 300);
}
const prefix = 'film:job-events:v1';
const ttl = Math.min(604800, Math.max(300, Number(process.env.JOB_LOG_TTL_SECONDS) || 86400));
const maxLines = 200;
const validId = /^[A-Za-z0-9_-]{1,160}$/;

export class JobTelemetry {
  private redis?: Redis;
  private client() {
    if (!this.redis) {
      this.redis = new Redis(process.env.REDIS_URL || 'redis://localhost:43183', { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 2000 });
      this.redis.on('error', () => {});
    }
    return this.redis;
  }
  private key(projectId: string, kind: JobKind, jobId: string) {
    if (!validId.test(projectId) || !validId.test(jobId)) throw new Error('Invalid job identifier');
    return `${prefix}:${projectId}:${kind}:${jobId}`;
  }
  async append(projectId: string, kind: JobKind, jobId: string, stage: string, message: string, progress?: number, level: JobEvent['level'] = 'info') {
    const event: JobEvent = { at: new Date().toISOString(), level, stage: stage.slice(0, 60), message: message.slice(0, 300), ...(Number.isFinite(progress) ? { progress: Math.max(0, Math.min(100, Math.round(progress!))) } : {}) };
    const key = this.key(projectId, kind, jobId);
    try { await this.client().multi().rpush(key, JSON.stringify(event)).ltrim(key, -maxLines, -1).expire(key, ttl).exec(); }
    catch (error) { console.warn('Job telemetry unavailable:', error instanceof Error ? error.message : String(error)); }
  }
  async read(projectId: string, kind: JobKind, jobId: string) {
    try {
      const key = this.key(projectId, kind, jobId);
      const [lines, expiresInSeconds] = await Promise.all([this.client().lrange(key, 0, -1), this.client().ttl(key)]);
      return { events: lines.flatMap(line => { try { return [JSON.parse(line) as JobEvent]; } catch { return []; } }), expiresInSeconds: Math.max(0, expiresInSeconds) };
    } catch { return { events: [] as JobEvent[], expiresInSeconds: 0 }; }
  }
  async latest(projectId: string, kind: JobKind, jobId: string) {
    try { const line = await this.client().lindex(this.key(projectId, kind, jobId), -1); return line ? JSON.parse(line) as JobEvent : null; }
    catch { return null; }
  }
  async purgeProject(projectId: string) {
    if (!validId.test(projectId)) throw new Error('Invalid project identifier');
    const redis = this.client(); let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}:${projectId}:*`, 'COUNT', 100);
      cursor = next;
      if (keys.length) await redis.unlink(...keys);
    } while (cursor !== '0');
  }
  async close() { if (this.redis) await this.redis.quit(); }
}

export const jobTelemetry = new JobTelemetry();
