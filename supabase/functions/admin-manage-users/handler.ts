import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { getCorsHeaders } from './cors.ts';

export interface AdminUsersConfig {
  appOrigin?: string;
  extraOrigins?: string;
}

type RpcError = { code?: string; message?: string; details?: string | null } | null;

const STORE_PERMISSIONS = new Set([
  'dashboard', 'agendamento', 'cardapio', 'estoque', 'comandas', 'delivery',
  'pdv-sales', 'pdv-movements', 'pdv-reports', 'pdv-sessions',
  'finance', 'store-settings', 'manage-users',
]);

export function membershipErrorStatus(error: NonNullable<RpcError>) {
  if (error.details === 'last_owner' || error.details === 'email_in_use' || error.details === 'username_in_use') return 409;
  if (error.details === 'self' || error.details === 'invalid_permissions' || error.code === '22023') return 400;
  if (error.details === 'not_found' || error.code === 'P0002') return 404;
  if (error.details === 'forbidden' || error.code === '42501') return 403;
  return 500;
}

export function createAdminUsersHandler(
  config: AdminUsersConfig,
  adminClient: SupabaseClient,
  createUserClient: (authorization: string) => SupabaseClient,
) {
  return async (request: Request): Promise<Response> => {
    const corsHeaders = getCorsHeaders(request.headers.get('Origin'), config.appOrigin, config.extraOrigins);
    const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
    if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);

    const authorization = request.headers.get('Authorization');
    if (!authorization) return respond({ error: 'Unauthorized' }, 401);

    const userClient = createUserClient(authorization);
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return respond({ error: 'Unauthorized' }, 401);

    const { data: profile } = await adminClient
      .from('profiles')
      .select('role')
      .eq('id', authData.user.id)
      .maybeSingle();

    let payload: Record<string, unknown>;
    try {
      payload = await request.json();
    } catch {
      return respond({ error: 'Invalid request body' }, 400);
    }

    const storeActions = ['list_store', 'create_store', 'delete_store'];
    if (storeActions.includes(String(payload.action))) {
      const establishmentId = typeof payload.establishmentId === 'string' ? payload.establishmentId : '';
      if (!establishmentId) return respond({ error: 'Establishment is required.' }, 400);
      let managerPermissions: string[] = [];
      if (profile?.role !== 'super_admin') {
        const { data: membership, error: membershipError } = await adminClient
          .from('establishment_memberships')
          .select('permissions')
          .eq('user_id', authData.user.id)
          .eq('establishment_id', establishmentId)
          .maybeSingle();
        if (membershipError) return respond({ error: membershipError.message }, 500);
        if (!membership || !(membership.permissions ?? []).some((permission: string) => permission === '*' || permission === 'manage-users')) {
          return respond({ error: 'You do not have permission to manage users for this store.' }, 403);
        }
        managerPermissions = membership.permissions ?? [];
      }

      if (payload.action === 'list_store') {
        // The removal verdict comes from the database rule (store_membership_revocation_error).
        const { data: members, error: membersError } = await userClient
          .rpc('list_store_members', { p_establishment_id: establishmentId });
        if (membersError) return respond({ error: membersError.message }, membershipErrorStatus(membersError));
        return respond({
          users: ((members ?? []) as {
            user_id: string; username: string | null; display_name: string; permissions: string[] | null; removable: boolean;
          }[]).map((item) => ({
            id: item.user_id,
            username: item.username ?? '',
            displayName: item.display_name,
            role: 'merchant',
            establishmentIds: [establishmentId],
            establishmentPermissions: { [establishmentId]: item.permissions ?? [] },
            removable: item.removable === true,
          })),
        });
      }

      if (payload.action === 'create_store') {
        const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
        const username = typeof payload.username === 'string' ? payload.username.trim().toLowerCase() : '';
        const displayName = typeof payload.displayName === 'string' ? payload.displayName.trim() : '';
        const password = typeof payload.password === 'string' ? payload.password : '';
        const permissions = Array.isArray(payload.permissions)
          ? [...new Set(payload.permissions.filter((permission): permission is string => typeof permission === 'string'))]
          : [];
        if (!email || !username || password.length < 8 || !permissions.length || permissions.some((permission) => !STORE_PERMISSIONS.has(permission))) {
          return respond({ error: 'E-mail, usuário, senha de pelo menos 8 caracteres e permissões válidas são obrigatórios.' }, 400);
        }
        if (profile?.role !== 'super_admin'
          && !managerPermissions.includes('*')
          && permissions.some((permission) => !managerPermissions.includes(permission))) {
          return respond({ error: 'Você não pode conceder permissões que não possui.' }, 403);
        }
        const { data: store, error: storeError } = await adminClient
          .from('establishments')
          .select('id')
          .eq('id', establishmentId)
          .maybeSingle();
        if (storeError || !store) return respond({ error: 'Estabelecimento inválido.' }, 400);

        // A user removed from this store keeps the account (revocation never deletes
        // the Auth identity), so the same e-mail can come back. The database decides,
        // as the caller, whether that account may be re-admitted here.
        const { data: restoredId, error: restoreError } = await userClient.rpc('restore_store_membership', {
          p_establishment_id: establishmentId,
          p_email: email,
          p_username: username,
          p_display_name: displayName || username,
          p_permissions: permissions,
        });
        if (restoreError) return respond({ error: restoreError.message }, membershipErrorStatus(restoreError));
        if (typeof restoredId === 'string' && restoredId) {
          const { error: passwordError } = await adminClient.auth.admin.updateUserById(restoredId, {
            password,
            user_metadata: { username, display_name: displayName || username },
          });
          if (passwordError) {
            return respond({ error: `Acesso religado, mas não foi possível definir a nova senha: ${passwordError.message}` }, 500);
          }
          return respond({ id: restoredId, restored: true });
        }

        const { data: created, error: createError } = await adminClient.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: { username, display_name: displayName || username },
        });
        if (createError || !created.user) return respond({ error: createError?.message ?? 'Não foi possível criar a conta.' }, 400);

        const { error: profileError } = await adminClient.from('profiles').upsert({
          id: created.user.id,
          username,
          display_name: displayName || username,
          role: 'merchant',
        });
        if (!profileError) {
          const { error: membershipError } = await adminClient.from('establishment_memberships').insert({
            user_id: created.user.id,
            establishment_id: establishmentId,
            permissions,
          });
          if (!membershipError) return respond({ id: created.user.id, restored: false });
          await adminClient.auth.admin.deleteUser(created.user.id);
          return respond({ error: membershipError.message }, 500);
        }
        await adminClient.auth.admin.deleteUser(created.user.id);
        return respond({ error: profileError.message }, 500);
      }

      if (payload.action === 'delete_store') {
        const userId = typeof payload.userId === 'string' ? payload.userId : '';
        if (!userId || userId === authData.user.id) return respond({ error: 'Usuário inválido.' }, 400);
        // Runs as the caller: the hierarchy, the last-owner rule and the audit
        // event are enforced atomically in the database. The Auth identity is
        // never deleted here; removing the last store only leaves the account
        // without store access.
        const { error: revokeError } = await userClient.rpc('revoke_store_membership', {
          p_establishment_id: establishmentId,
          p_target_user_id: userId,
        });
        if (revokeError) return respond({ error: revokeError.message }, membershipErrorStatus(revokeError));
        return respond({ revoked: true });
      }
    }

    if (profile?.role !== 'super_admin') return respond({ error: 'Forbidden' }, 403);

    if (payload.action === 'list') {
      const { data: profiles, error: profilesError } = await adminClient
        .from('profiles')
        .select('id, username, display_name, role')
        .eq('role', 'merchant')
        .order('created_at');
      if (profilesError) return respond({ error: profilesError.message }, 500);
      const ids = (profiles ?? []).map((item) => item.id);
      const { data: memberships, error: membershipsError } = ids.length
        ? await adminClient.from('establishment_memberships').select('user_id, establishment_id').in('user_id', ids)
        : { data: [], error: null };
      if (membershipsError) return respond({ error: membershipsError.message }, 500);
      const establishmentIds = new Map<string, string[]>();
      for (const membership of memberships ?? []) {
        establishmentIds.set(membership.user_id, [...(establishmentIds.get(membership.user_id) ?? []), membership.establishment_id]);
      }
      return respond({ users: (profiles ?? []).map((item) => ({
        id: item.id,
        username: item.username ?? '',
        displayName: item.display_name,
        role: 'merchant',
        establishmentIds: establishmentIds.get(item.id) ?? [],
      })) });
    }

    if (payload.action === 'create') {
      const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
      const username = typeof payload.username === 'string' ? payload.username.trim().toLowerCase() : '';
      const displayName = typeof payload.displayName === 'string' ? payload.displayName.trim() : '';
      const password = typeof payload.password === 'string' ? payload.password : '';
      const establishmentIds = Array.isArray(payload.establishmentIds)
        ? [...new Set(payload.establishmentIds.filter((id): id is string => typeof id === 'string'))]
        : [];
      if (!email || !username || password.length < 8 || !establishmentIds.length) {
        return respond({ error: 'E-mail, usuário, senha de pelo menos 8 caracteres e lojas são obrigatórios.' }, 400);
      }

      const { data: stores, error: storesError } = await adminClient
        .from('establishments')
        .select('id')
        .in('id', establishmentIds);
      if (storesError || stores?.length !== establishmentIds.length) return respond({ error: 'Estabelecimento inválido.' }, 400);

      const { data: created, error: createError } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { username, display_name: displayName || username },
      });
      if (createError || !created.user) return respond({ error: createError?.message ?? 'Não foi possível criar a conta.' }, 400);

      const { error: profileError } = await adminClient.from('profiles').upsert({
        id: created.user.id,
        username,
        display_name: displayName || username,
        role: 'merchant',
      });
      if (!profileError) {
        const { error: membershipError } = await adminClient.from('establishment_memberships').insert(
          establishmentIds.map((establishmentId) => ({ user_id: created.user!.id, establishment_id: establishmentId })),
        );
        if (!membershipError) return respond({ id: created.user.id });
        await adminClient.auth.admin.deleteUser(created.user.id);
        return respond({ error: membershipError.message }, 500);
      }
      await adminClient.auth.admin.deleteUser(created.user.id);
      return respond({ error: profileError.message }, 500);
    }

    if (payload.action === 'delete') {
      const userId = typeof payload.userId === 'string' ? payload.userId : '';
      const { data: target, error: targetError } = await adminClient
        .from('profiles')
        .select('role')
        .eq('id', userId)
        .maybeSingle();
      if (targetError || target?.role !== 'merchant') return respond({ error: 'Usuário comum não encontrado.' }, 404);

      const { data: soleOwnerStores, error: soleOwnerError } = await adminClient
        .rpc('sole_owner_establishments', { p_user_id: userId });
      if (soleOwnerError) return respond({ error: soleOwnerError.message }, 500);
      const blockingStores = (soleOwnerStores ?? []) as { id: string; name: string }[];
      if (blockingStores.length) {
        return respond({
          error: `Este usuário é o único responsável por: ${blockingStores.map((store) => store.name).join(', ')}. Defina outro responsável antes de excluir a conta.`,
          establishments: blockingStores,
        }, 409);
      }

      const { data: memberships, error: membershipsError } = await adminClient
        .from('establishment_memberships')
        .select('establishment_id, permissions')
        .eq('user_id', userId);
      if (membershipsError) return respond({ error: membershipsError.message }, 500);

      const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId);
      if (deleteError) return respond({ error: deleteError.message }, 500);

      const { error: eventError } = await adminClient.from('store_membership_events').insert({
        actor_id: authData.user.id,
        establishment_id: null,
        target_user_id: userId,
        action: 'account_deleted',
        details: { memberships: memberships ?? [] },
      });
      if (eventError) console.error('Failed to record account deletion event', eventError.message);
      return respond({ deleted: true });
    }

    return respond({ error: 'Unknown action' }, 400);
  };
}
