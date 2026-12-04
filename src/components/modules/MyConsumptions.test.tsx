// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { MyConsumptions } from './MyConsumptions';

const fixtures = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: fixtures.rpc } }));

it('loads only the current user projection and calculates active consumption totals', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  fixtures.rpc.mockResolvedValue({ data: {
    employeeName: 'Ana',
    consumptions: [
      { consumptionId: '1', month: '2026-01', description: 'Café', createdAt: '2026-01-03', amountCents: 1000, discountPercent: 20, cancelled: null },
      { consumptionId: '2', month: '2026-01', description: 'Cancelado', createdAt: null, amountCents: 5000, discountPercent: 0, cancelled: true },
    ],
  }, error: null });
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<MyConsumptions tenantId="store" demo={false} />));
  expect(fixtures.rpc).toHaveBeenCalledWith('get_my_employee_consumptions', { target_tenant: 'store' });
  expect(container.textContent).toContain('8,00');
  expect(container.textContent).toContain('Cancelado');
  await act(async () => root.unmount());
});

it('shows authorization failures without rendering another user’s data', async () => {
  fixtures.rpc.mockResolvedValue({ data: null, error: { message: 'Subusuário sem vínculo' } });
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<MyConsumptions tenantId="other" demo={false} />));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Subusuário sem vínculo');
  expect(container.querySelector('table')).toBeNull();
  await act(async () => root.unmount());
});
