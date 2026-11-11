import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { sha256 } from '@film/schemas';
import { Db } from './db';

@Injectable()
export class DeviceGuard implements CanActivate {
  constructor(@Inject(Db) private db: Db) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
    if (!token) return true;
    let claims: any;
    try { claims = jwt.verify(token, process.env.JWT_SECRET || ''); } catch { return true; }
    if (!claims.deviceId) return true;
    const device = await this.db.importDevice.findUnique({ where: { id: claims.deviceId } });
    if (!device || device.revokedAt || device.tokenHash !== sha256(token) || device.workspaceId !== claims.workspaceId) throw new UnauthorizedException('Device revoked');
    const path = req.path as string; const method = req.method as string;
    let projectId: string | undefined;
    let match = path.match(/^\/v1\/projects\/([^/]+)\/imports$/);
    if (match && ['POST','GET'].includes(method)) projectId = match[1];
    match = path.match(/^\/v1\/imports\/batches\/([^/]+)\/items$/);
    if (match && method === 'POST') { const batch = await this.db.importBatch.findUnique({ where: { id: match[1] } }); projectId = batch?.projectId; }
    match = path.match(/^\/v1\/imports\/items\/([^/]+)\/upload$/);
    if (match && method === 'POST') { const item = await this.db.importItem.findUnique({ where: { id: match[1] }, include: { batch: true } }); projectId = item?.batch.projectId; }
    if (!projectId) throw new ForbiddenException('Device scope does not allow this route');
    const project = await this.db.project.findUnique({ where: { id: projectId } });
    if (!project || project.workspaceId !== device.workspaceId) throw new ForbiddenException('Wrong workspace');
    return true;
  }
}
