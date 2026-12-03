import { useState } from 'react';
import { Activity } from 'lucide-react';
import type { AuditEvent } from '@/types';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PaginationControls, usePagination } from '@/components/PaginationControls';

const ACTION_LABELS: Record<AuditEvent['action'], string> = {
  created: 'Criado',
  edited: 'Editado',
  status_changed: 'Status alterado',
  cancelled: 'Cancelado / estornado',
  deleted: 'Excluído',
  opened: 'Aberto',
  closed: 'Fechado',
};

const ENTITY_LABELS: Record<AuditEvent['entityType'], string> = {
  order: 'Pedido',
  sale: 'Venda',
  expense: 'Despesa',
  cash_movement: 'Movimentação',
  cash_session: 'Sessão de caixa',
};

export function AuditHistory({ events, title = 'Histórico de alterações' }: {
  events: AuditEvent[];
  title?: string;
}) {
  const [entity, setEntity] = useState('all');
  const [action, setAction] = useState('all');
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const recentEvents = [...events]
    .sort((first, second) => second.occurredAt.localeCompare(first.occurredAt))
    .filter((event) => (entity === 'all' || event.entityType === entity)
      && (action === 'all' || event.action === action)
      && (!term || `${event.summary} ${event.actorName}`.toLowerCase().includes(term)));
  const pagination = usePagination(recentEvents, `${entity}|${action}|${term}`);
  const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

  return (
    <Card className="p-5">
      <div className="mb-3">
        <h3 className="flex items-center gap-2 font-semibold"><Activity className="h-4 w-4" />{title}</h3>
        <p className="text-sm text-muted-foreground">Alterações, cancelamentos e exclusões com responsável e data.</p>
      </div>
      <div className="mb-3 grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-sm font-medium">Tipo
          <select value={entity} onChange={(event) => setEntity(event.target.value)} className={selectClass}>
            <option value="all">Todos</option>
            {Object.entries(ENTITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm font-medium">Ação
          <select value={action} onChange={(event) => setAction(event.target.value)} className={selectClass}>
            <option value="all">Todas</option>
            {Object.entries(ACTION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm font-medium">Buscar<Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Descrição ou responsável" /></label>
      </div>
      {recentEvents.length ? (
        <div className="divide-y">
          {pagination.pageItems.map((event) => (
            <div key={event.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{ENTITY_LABELS[event.entityType]} · {ACTION_LABELS[event.action]}</p>
                <p className="text-sm text-muted-foreground">{event.summary}</p>
                <p className="text-xs text-muted-foreground">
                  {event.actorName} · {new Date(event.occurredAt).toLocaleString('pt-BR')}
                </p>
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">#{event.entityId.slice(0, 8)}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="py-6 text-center text-sm text-muted-foreground">{events.length ? 'Nenhuma alteração encontrada para os filtros.' : 'Nenhuma alteração registrada ainda.'}</p>
      )}
      <PaginationControls pagination={pagination} />
    </Card>
  );
}
