import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { calculateEmployeeSettlement, type EmployeeConsumptionAmount } from '@/lib/employeeSettlement';
import { formatCurrency } from '@/mockData';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PaginationControls, usePagination } from '@/components/PaginationControls';

interface OwnConsumption extends EmployeeConsumptionAmount {
  month: string;
  description: string | null;
  createdAt: string | null;
  cancelled: boolean | null;
}

interface OwnConsumptionResult {
  employeeName: string;
  consumptions: OwnConsumption[];
}

function isOwnConsumptionResult(value: unknown): value is OwnConsumptionResult {
  if (typeof value !== 'object' || value === null || !('employeeName' in value)
    || typeof value.employeeName !== 'string' || !('consumptions' in value) || !Array.isArray(value.consumptions)) return false;
  return value.consumptions.every((item: unknown) =>
    typeof item === 'object' && item !== null && 'consumptionId' in item && typeof item.consumptionId === 'string'
    && 'month' in item && typeof item.month === 'string'
    && 'amountCents' in item && typeof item.amountCents === 'number' && Number.isSafeInteger(item.amountCents) && item.amountCents >= 0
    && 'discountPercent' in item && typeof item.discountPercent === 'number' && Number.isFinite(item.discountPercent)
    && item.discountPercent >= 0 && item.discountPercent <= 100
    && Math.abs(item.discountPercent * 100 - Math.round(item.discountPercent * 100)) < 1e-8
    && 'description' in item && (item.description === null || typeof item.description === 'string')
    && 'createdAt' in item && (item.createdAt === null || typeof item.createdAt === 'string')
    && 'cancelled' in item && (item.cancelled === null || typeof item.cancelled === 'boolean'));
}

export function MyConsumptions({ tenantId, demo }: { tenantId: string; demo: boolean }) {
  const [data, setData] = useState<OwnConsumptionResult | null>(null);
  const [error, setError] = useState('');
  const [month, setMonth] = useState('');
  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    if (demo || !supabase) {
      setError('A consulta individual está disponível para subusuários vinculados no Supabase.');
      return () => { active = false; };
    }
    void supabase.rpc('get_my_employee_consumptions', { target_tenant: tenantId }).then(({ data: result, error: failure }) => {
      if (!active) return;
      if (failure) { setError(failure.message); return; }
      if (!isOwnConsumptionResult(result)) { setError('Resposta inválida ao consultar seus consumos.'); return; }
      setData(result);
    }, () => {
      if (active) setError('Não foi possível consultar seus consumos. Tente novamente.');
    });
    return () => { active = false; };
  }, [tenantId, demo]);
  const visible = data?.consumptions.filter((item) => !month || item.month === month) ?? [];
  const pagination = usePagination(visible, `${tenantId}|${month}`);
  const total = visible.filter((item) => !item.cancelled).reduce((sum, item) => sum + calculateEmployeeSettlement({
    salaryCents: 0, sales: [], consumptions: [item], cancelledCommissions: [], carriedDebtCents: 0,
  }).consumptionCents, 0);
  return <div className="space-y-4">
    <h2 className="text-xl font-semibold">Meus consumos</h2>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {!data && !error && <p>Carregando seus consumos...</p>}
    {data && <>
      <p className="text-sm text-muted-foreground">{data.employeeName} · apenas seus consumos</p>
      <label className="block max-w-48 text-sm">Mês <Input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label>
      <Card className="p-4"><p className="text-sm text-muted-foreground">Total líquido no período (sem cancelados)</p><p className="text-2xl font-semibold">{formatCurrency(total / 100)}</p></Card>
      <Card className="overflow-x-auto p-4"><table className="w-full text-left text-sm">
        <thead><tr><th>Data</th><th>Descrição</th><th>Valor</th><th>Desconto</th><th>Líquido</th><th>Status</th></tr></thead>
        <tbody>{pagination.pageItems.map((item) => {
          const net = calculateEmployeeSettlement({ salaryCents: 0, sales: [], consumptions: [item], cancelledCommissions: [], carriedDebtCents: 0 }).consumptionCents;
          return <tr key={item.consumptionId} className="border-t"><td>{item.createdAt ?? item.month}</td><td>{item.description ?? 'Consumo'}</td><td>{formatCurrency(item.amountCents / 100)}</td><td>{item.discountPercent}%</td><td>{formatCurrency(net / 100)}</td><td>{item.cancelled ? 'Cancelado' : 'Ativo'}</td></tr>;
        })}</tbody>
      </table>{!visible.length && <p className="py-4 text-sm text-muted-foreground">Nenhum consumo neste período.</p>}
        <PaginationControls pagination={pagination} /></Card>
    </>}
  </div>;
}
