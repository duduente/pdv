import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { createAdminUsersHandler, membershipErrorStatus } from './handler';

type Result = { data: unknown; error: { code?: string; message: string; details?: string } | null };

function chain(result: Result) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'neq', 'in', 'order']) builder[method] = () => builder;
  builder.maybeSingle = async () => result;
  builder.then = (resolve: (value: Result) => unknown) => resolve(result);
  return builder;
}

function fakeClients(options: {
  callerId?: string;
  callerRole?: string;
  callerPermissions?: string[] | null;
  targetRole?: string;
  rpc?: (name: string, args: Record<string, unknown>) => Result;
}) {
  const deleteUser = vi.fn(async () => ({ error: null }));
  const createUser = vi.fn(async () => ({ data: { user: { id: 'new-user' } }, error: null }));
  const updateUserById = vi.fn(async () => ({ data: { user: {} }, error: null }));
  const inserts: { table: string; row: unknown }[] = [];
  const adminRpc = vi.fn((name: string, args: Record<string, unknown>) => Promise.resolve(options.rpc?.(name, args) ?? { data: [], error: null }));
  const userRpc = vi.fn((name: string, args: Record<string, unknown>) => Promise.resolve(options.rpc?.(name, args) ?? { data: null, error: null }));
  const admin = {
    from: (table: string) => {
      if (table === 'profiles') {
        let id = '';
        const builder = chain({ data: null, error: null });
        builder.eq = (_column: string, value: string) => { id = value; return builder; };
        builder.maybeSingle = async () => ({
          data: { role: id === (options.callerId ?? 'caller') ? (options.callerRole ?? 'merchant') : (options.targetRole ?? 'merchant') },
          error: null,
        });
        builder.upsert = async (row: unknown) => { inserts.push({ table, row }); return { error: null }; };
        return builder;
      }
      if (table === 'establishment_memberships') {
        const builder = chain({ data: options.callerPermissions === null ? null : { permissions: options.callerPermissions ?? ['manage-users'] }, error: null });
        builder.insert = async (row: unknown) => { inserts.push({ table, row }); return { error: null }; };
        return builder;
      }
      return {
        ...chain({ data: [], error: null }),
        insert: async (row: unknown) => { inserts.push({ table, row }); return { error: null }; },
      };
    },
    rpc: adminRpc,
    auth: { admin: { deleteUser, createUser, updateUserById } },
  } as unknown as SupabaseClient;
  const user = {
    auth: { getUser: async () => ({ data: { user: { id: options.callerId ?? 'caller' } }, error: null }) },
    rpc: userRpc,
  } as unknown as SupabaseClient;
  return { admin, user, deleteUser, createUser, updateUserById, adminRpc, userRpc, inserts };
}

function post(body: unknown) {
  return new Request('https://project.supabase.co/functions/v1/admin-manage-users', {
    method: 'POST',
    headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('admin-manage-users delete_store', () => {
  it('revokes through the database as the caller and never deletes the Auth identity', async () => {
    const clients = fakeClients({});
    const handler = createAdminUsersHandler({}, clients.admin, () => clients.user);
    const response = await handler(post({ action: 'delete_store', establishmentId: 'store', userId: 'target' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ revoked: true });
    expect(clients.userRpc).toHaveBeenCalledWith('revoke_store_membership', { p_establishment_id: 'store', p_target_user_id: 'target' });
    expect(clients.deleteUser).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: '42501', message: 'forbidden', details: 'forbidden' }, 403],
    [{ code: 'P0002', message: 'not found', details: 'not_found' }, 404],
    [{ code: 'P0001', message: 'last owner', details: 'last_owner' }, 409],
    [{ code: '22023', message: 'self', details: 'self' }, 400],
  ])('maps database refusal %o to HTTP %i', async (error, status) => {
    const clients = fakeClients({ rpc: () => ({ data: null, error }) });
    const handler = createAdminUsersHandler({}, clients.admin, () => clients.user);
    const response = await handler(post({ action: 'delete_store', establishmentId: 'store', userId: 'owner' }));
    expect(response.status).toBe(status);
    expect(clients.deleteUser).not.toHaveBeenCalled();
  });

  it('rejects callers without manage-users before reaching the database', async () => {
    const clients = fakeClients({ callerPermissions: ['agendamento'] });
    const handler = createAdminUsersHandler({}, clients.admin, () => clients.user);
    const response = await handler(post({ action: 'delete_store', establishmentId: 'store', userId: 'target' }));
    expect(response.status).toBe(403);
    expect(clients.userRpc).not.toHaveBeenCalled();
  });
});

describe('admin-manage-users list_store', () => {
  it('returns the server-side removal verdict', async () => {
    const clients = fakeClients({
      rpc: () => ({
        data: [
          { user_id: 'owner', username: 'dono', display_name: 'Dono', permissions: ['*'], removable: false },
          { user_id: 'sub', username: 'sub', display_name: 'Sub', permissions: ['dashboard'], removable: true },
        ],
        error: null,
      }),
    });
    const handler = createAdminUsersHandler({}, clients.admin, () => clients.user);
    const response = await handler(post({ action: 'list_store', establishmentId: 'store' }));
    const body = await response.json() as { users: { id: string; removable: boolean }[] };
    expect(clients.userRpc).toHaveBeenCalledWith('list_store_members', { p_establishment_id: 'store' });
    expect(body.users.map((item) => [item.id, item.removable])).toEqual([['owner', false], ['sub', true]]);
  });
});

describe('admin-manage-users delete (Super Admin)', () => {
  it('refuses to delete the only owner of a store', async () => {
    const clients = fakeClients({
      callerRole: 'super_admin',
      rpc: (name) => name === 'sole_owner_establishments'
        ? { data: [{ id: 'store', name: 'Loja Centro' }], error: null }
        : { data: null, error: null },
    });
    const handler = createAdminUsersHandler({}, clients.admin, () => clients.user);
    const response = await handler(post({ action: 'delete', userId: 'owner' }));
    expect(response.status).toBe(409);
    expect((await response.json() as { error: string }).error).toContain('Loja Centro');
    expect(clients.deleteUser).not.toHaveBeenCalled();
  });

  it('deletes other accounts and records the event', async () => {
    const clients = fakeClients({ callerRole: 'super_admin' });
    const handler = createAdminUsersHandler({}, clients.admin, () => clients.user);
    const response = await handler(post({ action: 'delete', userId: 'sub' }));
    expect(response.status).toBe(200);
    expect(clients.deleteUser).toHaveBeenCalledWith('sub');
    expect(clients.inserts).toEqual([expect.objectContaining({
      table: 'store_membership_events',
      row: expect.objectContaining({ action: 'account_deleted', target_user_id: 'sub', actor_id: 'caller' }),
    })]);
  });
});

describe('membershipErrorStatus', () => {
  it('falls back to 500 for unexpected errors', () => {
    expect(membershipErrorStatus({ code: 'XX000', message: 'boom' })).toBe(500);
  });
});

describe('admin-manage-users create_store with a previously removed user', () => {
  const body = {
    action: 'create_store', establishmentId: 'store', email: 'ex@example.test', username: 'ex',
    displayName: 'Ex Funcionário', password: 'nova-senha-123', permissions: ['manage-users'],
  };

  it('re-admits the existing account and sets the new password instead of failing on the e-mail', async () => {
    const clients = fakeClients({ rpc: (name) => name === 'restore_store_membership' ? { data: 'existing-user', error: null } : { data: null, error: null } });
    const handler = createAdminUsersHandler({}, clients.admin, () => clients.user);
    const response = await handler(post(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: 'existing-user', restored: true });
    expect(clients.userRpc).toHaveBeenCalledWith('restore_store_membership', {
      p_establishment_id: 'store', p_email: 'ex@example.test', p_username: 'ex',
      p_display_name: 'Ex Funcionário', p_permissions: ['manage-users'],
    });
    expect(clients.updateUserById).toHaveBeenCalledWith('existing-user', expect.objectContaining({ password: 'nova-senha-123' }));
    expect(clients.createUser).not.toHaveBeenCalled();
  });

  it('creates a new account when no account uses the e-mail', async () => {
    const clients = fakeClients({});
    const handler = createAdminUsersHandler({}, clients.admin, () => clients.user);
    const response = await handler(post(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: 'new-user', restored: false });
    expect(clients.createUser).toHaveBeenCalledOnce();
    expect(clients.updateUserById).not.toHaveBeenCalled();
  });

  it('refuses e-mails of accounts that cannot be re-admitted here', async () => {
    const clients = fakeClients({
      rpc: () => ({ data: null, error: { code: '23505', message: 'Este e-mail já pertence a outra conta.', details: 'email_in_use' } }),
    });
    const handler = createAdminUsersHandler({}, clients.admin, () => clients.user);
    const response = await handler(post(body));
    expect(response.status).toBe(409);
    expect(clients.createUser).not.toHaveBeenCalled();
    expect(clients.updateUserById).not.toHaveBeenCalled();
  });
});
