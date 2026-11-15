import { describe, expect, it, vi } from 'vitest';
import { StudioService } from '../apps/api/src/studio.service';
import type { Db } from '../apps/api/src/db';
import type { FirebaseStorageService } from '../apps/api/src/firebase-storage.service';
import type { StorageQuotaService } from '../apps/api/src/storage-quota.service';
import type { NotificationService } from '../apps/api/src/notification.service';

function service(actorRole: 'ADMIN' | 'USER') {
  const db = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; email?: string } }) => where.id ? { id: where.id, role: actorRole, email: where.id === 'primary' ? 'truonglongkt2021@gmail.com' : 'other@example.test' } : null),
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: { data: { email: string; role: string } }) => ({ id: 'created', email: data.email, role: data.role })),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: { role: string } }) => ({ id: where.id, role: data.role })),
    },
    workspaceMember: { findUnique: vi.fn(async () => ({ role: 'OWNER' })) },
    project: { findMany: vi.fn(async () => [{ id: 'film-1', name: 'Film 1' }]) },
  };
  return { db, studio: new StudioService(db as unknown as Db, {} as FirebaseStorageService, {} as StorageQuotaService, { queueAdmin: vi.fn(async () => undefined) } as unknown as NotificationService) };
}

describe('system account roles', () => {
  it('refuses user management for ordinary users', async () => {
    const { studio, db } = service('USER');
    await expect(studio.listUsers('ordinary')).rejects.toMatchObject({ status: 403 });
    await expect(studio.createUser('ordinary', { email: 'new@example.test', password: 'long-test-password', workspaceName: 'New studio' })).rejects.toMatchObject({ status: 403 });
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it('lets admin create a USER in an owned workspace without issuing login tokens', async () => {
    const { studio, db } = service('ADMIN');
    const created = await studio.createUser('admin', { email: '  New@Example.test ', password: 'long-test-password', role: 'USER', workspaceId: 'workspace-1' });
    expect(created).toMatchObject({ email: 'new@example.test', role: 'USER' });
    expect(db.workspaceMember.findUnique).toHaveBeenCalled();
    expect(db.user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ memberships: { create: { workspaceId: 'workspace-1', role: 'EDITOR' } } }) }));
    expect(created).not.toHaveProperty('passwordHash');
    expect(created).not.toHaveProperty('accessToken');
  });

  it('keeps the primary admin and current admin from being demoted', async () => {
    const { studio } = service('ADMIN');
    await expect(studio.setUserRole('primary', 'primary', 'USER')).rejects.toMatchObject({ status: 400 });
    await expect(studio.setUserRole('admin', 'primary', 'USER')).rejects.toMatchObject({ status: 400 });
    expect(await studio.setUserRole('admin', 'other', 'ADMIN')).toMatchObject({ role: 'ADMIN' });
  });

  it('rejects malformed account data before hashing a password', async () => {
    const { studio, db } = service('ADMIN');
    await expect(studio.createUser('admin', { email: 'invalid', password: 'long-test-password', workspaceName: 'New' })).rejects.toMatchObject({ status: 400 });
    await expect(studio.createUser('admin', { email: 'valid@example.test', password: 'short', workspaceName: 'New' })).rejects.toMatchObject({ status: 400 });
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it('lets admin read other workspaces but does not grant edit rights', async () => {
    const { studio, db } = service('ADMIN');
    db.workspaceMember.findUnique.mockResolvedValue(null as never);
    await expect(studio.member('admin', 'another-workspace', 'VIEWER')).resolves.toMatchObject({ role: 'VIEWER' });
    await expect(studio.member('admin', 'another-workspace', 'EDITOR')).rejects.toMatchObject({ status: 403 });
    const ordinary = service('USER');
    ordinary.db.workspaceMember.findUnique.mockResolvedValue(null as never);
    await expect(ordinary.studio.member('ordinary', 'another-workspace', 'VIEWER')).rejects.toMatchObject({ status: 403 });
  });

  it('limits student project details to admins and the selected user', async () => {
    const ordinary = service('USER');
    await expect(ordinary.studio.listUserProjects('ordinary', 'student')).rejects.toMatchObject({ status: 403 });
    expect(ordinary.db.project.findMany).not.toHaveBeenCalled();
    const { studio, db } = service('ADMIN');
    await expect(studio.listUserProjects('admin', 'student')).resolves.toMatchObject([{ id: 'film-1' }]);
    expect(db.project.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { OR: [{ createdByUserId: 'student' }, { workspace: { members: { some: { userId: 'student' } } } }] } }));
  });
});
