import type { StorePermission } from '@/types';

export type StoreMembershipRevocationError = 'self' | 'forbidden' | 'last_owner';

export interface StoreMembershipRevocationInput {
  actorIsSuperAdmin: boolean;
  /** Actor's permissions in the store; ignored for Super Admin. */
  actorPermissions: readonly StorePermission[];
  targetPermissions: readonly StorePermission[];
  /** Owners ('*') in the store other than the target. */
  otherOwnerCount: number;
  isSelf: boolean;
}

/**
 * Mirrors public.store_membership_revocation_error (migration
 * 20261216000000_protect_store_owner_revocation.sql). The database is the
 * authority; this copy only drives the demo mode and the UI.
 */
export function storeMembershipRevocationError(input: StoreMembershipRevocationInput): StoreMembershipRevocationError | null {
  const actorIsOwner = input.actorPermissions.includes('*');
  if (!input.actorIsSuperAdmin && !actorIsOwner && !input.actorPermissions.includes('manage-users')) return 'forbidden';
  if (input.isSelf) return 'self';
  if (input.targetPermissions.includes('*')) {
    if (!input.actorIsSuperAdmin) return 'forbidden';
    return input.otherOwnerCount > 0 ? null : 'last_owner';
  }
  if (input.actorIsSuperAdmin || actorIsOwner) return null;
  if (input.targetPermissions.includes('manage-users')) return 'forbidden';
  return input.targetPermissions.every((permission) => input.actorPermissions.includes(permission)) ? null : 'forbidden';
}

export const STORE_MEMBERSHIP_REVOCATION_MESSAGES: Record<StoreMembershipRevocationError, string> = {
  self: 'Você não pode remover o próprio acesso.',
  forbidden: 'Você não pode remover o acesso de um responsável ou de alguém com permissões que você não possui.',
  last_owner: 'A loja precisa manter pelo menos um responsável com acesso total.',
};
