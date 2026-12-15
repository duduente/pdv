import { beforeEach, expect, it, vi } from 'vitest';
import type { CashRegisterData } from '@/types';
import { commitCashSessionChange } from './atomicEmployeeRecords';

const db = vi.hoisted(() => ({ rpc: vi.fn(), single: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: { rpc: db.rpc, from: () => ({ select: () => ({ eq: () => ({ single: db.single }) }) }) },
}));

const session = { id: 's', establishmentId: 'store', openedAt: '2026-01-01', openingAmount: 10 };
const register: CashRegisterData = { activeSessionId: 's', sessions: [session], sales: [], movements: [] };
const snapshot = { key: 'cash-register:store', exists: true, value: register };
const event = {
  id: 'attempt', action: 'closed', entityType: 'cash_session', entityId: 's',
  actorName: 'Ana', actorId: 'a', occurredAt: '2026-01-02', summary: 'Fechamento',
} as const;
const closed = {
  ...register, activeSessionId: null, auditEvents: [event],
  sessions: [{ ...session, countedCash: 12, expectedCash: 10, difference: 2, closedAt: event.occurredAt }],
};
beforeEach(() => { db.rpc.mockReset(); db.single.mockReset(); });

it('synchronizes the server settlement instead of the local estimate', async () => {
  db.rpc.mockResolvedValue({ data: closed });
  const result = await commitCashSessionChange('store', snapshot, {
    ...closed, sessions: [{ ...closed.sessions[0], expectedCash: 99 }],
  });
  expect(result.register).toEqual(closed);
  expect(db.rpc).toHaveBeenCalledWith('close_cash_session', {
    target_tenant: 'store', expected_register: register, counted_cash: 12, actor_name: 'Ana', event_id: 'attempt',
  });
});

it.each([true, false])('reconciles a lost reply by audit event (same terminal: %s)', async (same) => {
  db.rpc.mockRejectedValue(new Error('timeout'));
  const value = { ...closed, auditEvents: [{ ...event, id: same ? 'attempt' : 'other' }] };
  db.single.mockResolvedValue({ data: { value } });
  expect(await commitCashSessionChange('store', snapshot, closed)).toEqual({ register: value, confirmed: same });
  expect(db.rpc).toHaveBeenCalledOnce();
});

it('refreshes stale cash data on a conflicting payment', async () => {
  db.rpc.mockResolvedValue({ error: { code: '40001', message: 'Conflito' } });
  db.single.mockResolvedValue({ data: { value: register } });
  expect(await commitCashSessionChange('store', snapshot, closed)).toEqual({ register, confirmed: false });
});

it('does not retry a write when both the reply and the read are lost', async () => {
  db.rpc.mockRejectedValue(new Error('offline'));
  db.single.mockRejectedValue(new Error('offline'));
  await expect(commitCashSessionChange('store', snapshot, closed)).rejects.toThrow('recarregue');
  expect(db.rpc).toHaveBeenCalledOnce();
});

it('keeps the pending order message returned by the server', async () => {
  db.rpc.mockResolvedValue({ error: { code: '23514', message: '1 pedido pendente' } });
  await expect(commitCashSessionChange('store', snapshot, closed)).rejects.toThrow('1 pedido pendente');
  expect(db.single).not.toHaveBeenCalled();
});

it('recovers opening after a lost confirmation without creating another session', async () => {
  const opened = { ...register, auditEvents: [{ ...event, action: 'opened' as const }] };
  db.rpc.mockRejectedValue(new Error('timeout'));
  db.single.mockResolvedValue({ data: { value: opened } });
  const previous = { ...snapshot, value: { ...register, activeSessionId: null, sessions: [] } };
  expect(await commitCashSessionChange('store', previous, opened)).toEqual({ register: opened, confirmed: true });
  expect(db.rpc).toHaveBeenCalledOnce();
});

it('does not confirm a close with no closure timestamp', async () => {
  const incomplete = { ...closed, sessions: [session] };
  db.rpc.mockResolvedValue({ data: incomplete });
  db.single.mockResolvedValue({ data: { value: incomplete } });
  expect((await commitCashSessionChange('store', snapshot, closed)).confirmed).toBe(false);
});
