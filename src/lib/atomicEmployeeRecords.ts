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

export async function commitCashSessionClose(tenantId: string, snapshot: AtomicRecordSnapshot<CashRegisterData>, value: CashRegisterData) {
  if (!supabase) throw new Error('O banco de dados não está configurado.');
  if (!snapshot.exists) throw new Error('O caixa não foi encontrado. Recarregue e tente novamente.');
  const { error } = await supabase.rpc('close_cash_session', {
    target_tenant: tenantId,
    expected_register: snapshot.value,
    updated_register: value,
  });
  if (error) throw new AtomicRecordError(error.message, error.code);
}
