import { supabase } from '@/lib/supabase';
import type { CashRegisterData } from '@/types';

export interface AtomicRecordSnapshot<T = unknown> {
  key: string;
  exists: boolean;
  value: T;
}

export interface AtomicRecordOperation {
  snapshot: AtomicRecordSnapshot;
  value?: unknown;
  write: boolean;
}

export class AtomicRecordError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

export function isAtomicEmployeeRecord(key: string) {
  return /^(store-finances|employee-roster|cash-register|menu-orders|commands|appointments|inventory|inventory-movements):/.test(key);
}

export async function commitEmployeeRecords(tenantId: string, operations: AtomicRecordOperation[]) {
  if (!supabase) throw new Error('O banco de dados não está configurado.');
  const { error } = await supabase.rpc('commit_employee_records', {
    target_tenant: tenantId,
    operations: operations.map(({ snapshot, value, write }) => ({
      key: snapshot.key,
      exists: snapshot.exists,
      expected: snapshot.exists ? snapshot.value : null,
      write,
      ...(write ? { value } : {}),
    })),
  });
  if (error) throw new AtomicRecordError(error.message, error.code);
}

export async function commitCashSessionChange(
  tenantId: string, snapshot: AtomicRecordSnapshot<CashRegisterData>, next: CashRegisterData,
) {
  if (!supabase) throw new Error('O banco de dados não está configurado.');
  if (!snapshot.exists) throw new Error('O caixa não foi encontrado. Recarregue e tente novamente.');
  const event = next.auditEvents?.[next.auditEvents.length - 1];
  if (!event || event.entityType !== 'cash_session') throw new Error('Registro de auditoria ausente.');
  const hasReceipt = (register: CashRegisterData) => {
    const session = register.sessions.find((entry) => entry.id === event.entityId);
    if (!session || (event.action === 'closed' && !session.closedAt)) return false;
    return register.auditEvents?.some((entry) => entry.entityType === 'cash_session'
      && entry.id === event.id && entry.entityId === event.entityId && entry.action === event.action) ?? false;
  };
  try {
    if (event.action === 'opened') {
      await commitEmployeeRecords(tenantId, [{ snapshot, value: next, write: true }]);
      return { register: next, confirmed: true };
    }
    const session = next.sessions.find((entry) => entry.id === event.entityId);
    const { data, error } = await supabase.rpc('close_cash_session', {
      target_tenant: tenantId,
      expected_register: snapshot.value,
      counted_cash: session?.countedCash,
      event_id: event.id,
      actor_name: event.actorName,
    });
    if (error) throw new AtomicRecordError(error.message, error.code);
    if (!data || !hasReceipt(data as CashRegisterData)) throw new Error('Resposta de fechamento incompleta.');
    return { register: data as CashRegisterData, confirmed: true };
  } catch (error) {
    // A timeout can happen after COMMIT. Match this attempt, not just the session ID.
    if (error instanceof AtomicRecordError && error.code === 'PGRST202') {
      throw new Error('Atualize o banco e o aplicativo antes de fechar o caixa.');
    }
    if (error instanceof AtomicRecordError && ['22023', '23514', '42501'].includes(error.code)) {
      throw error;
    }
    try {
      const { data, error: readError } = await supabase.from('tenant_records')
        .select('value').eq('storage_key', snapshot.key).single();
      if (readError || !data?.value) throw new Error();
      const register = data.value as CashRegisterData;
      return { register, confirmed: hasReceipt(register) };
    } catch {
      throw new Error('Não foi possível confirmar a operação. Verifique a conexão e recarregue o caixa antes de tentar novamente.');
    }
  }
}
