import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { ProjectStorageLimitError, releaseProjectBytes, reserveProjectBytes } from '@film/storage-quota';
import { Db } from './db';

@Injectable()
export class StorageQuotaService {
  constructor(@Inject(Db) private db: Db) {}
  async reserve(projectId: string, bytes: number) {
    try { return await reserveProjectBytes(this.db, projectId, bytes); }
    catch (error) { if (error instanceof ProjectStorageLimitError) throw new ConflictException(error.message); throw error; }
  }
  async release(projectId: string, bytes: number) {
    await releaseProjectBytes(this.db, projectId, bytes);
  }
}
