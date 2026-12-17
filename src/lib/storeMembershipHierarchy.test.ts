import { describe, expect, it } from 'vitest';
import type { StorePermission } from '@/types';
import { storeMembershipRevocationError } from './storeMembershipHierarchy';

const manager: StorePermission[] = ['manage-users', 'agendamento', 'dashboard'];
const base = { actorIsSuperAdmin: false, otherOwnerCount: 0, isSelf: false };

describe('storeMembershipRevocationError', () => {
  it('lets a delegated manager remove a subordinate whose permissions are all theirs', () => {
    expect(storeMembershipRevocationError({ ...base, actorPermissions: manager, targetPermissions: ['agendamento'] })).toBeNull();
    expect(storeMembershipRevocationError({ ...base, actorPermissions: manager, targetPermissions: [] })).toBeNull();
  });

  it('protects owners, peers and superiors from delegated managers', () => {
    expect(storeMembershipRevocationError({ ...base, otherOwnerCount: 3, actorPermissions: manager, targetPermissions: ['*'] })).toBe('forbidden');
    expect(storeMembershipRevocationError({ ...base, actorPermissions: manager, targetPermissions: ['manage-users'] })).toBe('forbidden');
    expect(storeMembershipRevocationError({ ...base, actorPermissions: manager, targetPermissions: ['agendamento', 'finance'] })).toBe('forbidden');
  });

  it('requires manage-users or full access from the actor', () => {
    expect(storeMembershipRevocationError({ ...base, actorPermissions: ['agendamento'], targetPermissions: ['agendamento'] })).toBe('forbidden');
  });

  it('lets an owner remove any non-owner but not another owner', () => {
    expect(storeMembershipRevocationError({ ...base, actorPermissions: ['*'], targetPermissions: ['manage-users', 'finance'] })).toBeNull();
    expect(storeMembershipRevocationError({ ...base, otherOwnerCount: 1, actorPermissions: ['*'], targetPermissions: ['*'] })).toBe('forbidden');
  });

  it('lets only the Super Admin remove an owner, keeping at least one', () => {
    const superAdmin = { ...base, actorIsSuperAdmin: true, actorPermissions: [] };
    expect(storeMembershipRevocationError({ ...superAdmin, targetPermissions: ['*'], otherOwnerCount: 0 })).toBe('last_owner');
    expect(storeMembershipRevocationError({ ...superAdmin, targetPermissions: ['*'], otherOwnerCount: 1 })).toBeNull();
  });

  it('refuses self removal', () => {
    expect(storeMembershipRevocationError({ ...base, isSelf: true, actorPermissions: ['*'], targetPermissions: ['*'] })).toBe('self');
  });
});
