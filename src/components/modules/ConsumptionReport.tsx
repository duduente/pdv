import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download } from 'lucide-react';
import { calculateEmployeeSettlement, type EmployeeConsumption, type EmployeeProfile } from '@/lib/employeeSettlement';
import { formatCurrency } from '@/mockData';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PaginationControls, usePagination } from '@/components/PaginationControls';

export function ConsumptionReport({ employees, consumptions, ready, exporting, onExport, onCancel }: {
  employees: EmployeeProfile[];
  consumptions: EmployeeConsumption[];
  ready: boolean;
  exporting: boolean;
  onExport: (items: EmployeeConsumption[]) => void;
  onCancel: (id: string) => void;
}) {
  const [employeeId, setEmployeeId] = useState('');
  const [month, setMonth] = useState('');
  const visible = consumptions.filter((item) => (!employeeId || item.employeeId === employeeId) && (!month || item.month === month));
  const pagination = usePagination(visible, `${employeeId}|${month}`);
  const net = (item: EmployeeConsumption) => calculateEmployeeSettlement({
    salaryCents: 0, sales: [], consumptions: [item], cancelledCommissions: [], carriedDebtCents: 0,
  }).consumptionCents;
  const totals = new Map<string, number>();
  for (const item of visible) {
    if (!item.cancelled) totals.set(item.employeeId, (totals.get(item.employeeId) ?? 0) + net(item));
  }
  const chart = [...totals].map(([id, cents]) => ({
    name: employees.find((employee) => employee.id === id)?.name ?? `Funcionário ${id}`, total: cents / 100,
  }));
  const total = [...totals.values()].reduce((sum, value) => sum + value, 0);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-sm">Filtrar funcionário
        <select className="h-10 w-48 rounded-md border border-input bg-background px-3 text-sm" value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
          <option value="">Todos</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">Filtrar mês<Input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label>
      <Button type="button" variant="outline" disabled={!ready || !visible.length || exporting} onClick={() => onExport(visible)}>
        <Download className="mr-2 h-4 w-4" />{exporting ? 'Exportando...' : 'Exportar Excel'}
      </Button>
    </div>
    <p className="text-sm text-muted-foreground">A tabela e a exportação incluem cancelados; totais e gráfico consideram somente consumos ativos.</p>
    <Card className="p-4"><p className="text-sm text-muted-foreground">Total líquido no período</p><p className="text-2xl font-semibold">{formatCurrency(total / 100)}</p></Card>
    {chart.length > 0 && <Card className="p-4"><h3 className="mb-3 font-semibold">Consumo líquido por funcionário</h3>
      <div className="h-64"><ResponsiveContainer width="100%" height="100%"><BarChart data={chart}>
        <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" /><YAxis /><Tooltip formatter={(value: number) => formatCurrency(value)} /><Bar dataKey="total" name="Consumo líquido" fill="#3b82f6" />
      </BarChart></ResponsiveContainer></div>
    </Card>}
    <Card className="overflow-x-auto p-4"><table className="w-full text-left text-sm">
      <thead><tr><th>Funcionário</th><th>Data</th><th>Descrição</th><th>Valor</th><th>Desconto</th><th>Líquido</th><th>Status</th><th>Ação</th></tr></thead>
      <tbody>{pagination.pageItems.map((item) => <tr key={item.consumptionId} className="border-t">
        <td>{employees.find((employee) => employee.id === item.employeeId)?.name ?? 'Funcionário não encontrado'}</td>
        <td>{item.createdAt ?? item.month}</td><td>{item.description ?? 'Consumo'}</td><td>{formatCurrency(item.amountCents / 100)}</td><td>{item.discountPercent}%</td><td>{formatCurrency(net(item) / 100)}</td>
        <td>{item.cancelled ? 'Cancelado' : 'Ativo'}</td><td>{!item.cancelled && <Button type="button" size="sm" variant="outline" disabled={!ready} onClick={() => onCancel(item.consumptionId)}>Cancelar</Button>}</td>
      </tr>)}</tbody>
    </table>{!visible.length && <p className="py-4 text-sm text-muted-foreground">Nenhum consumo para os filtros selecionados.</p>}
      <PaginationControls pagination={pagination} /></Card>
  </div>;
}
