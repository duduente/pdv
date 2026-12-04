// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ConsumptionReport } from './ConsumptionReport';

vi.mock('recharts', async (original) => ({ ...await original<typeof import('recharts')>(), ResponsiveContainer: () => null }));

it('filters the table and export while excluding cancelled entries from totals', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const exportRows = vi.fn();
  const employees = [
    { id: 'a', name: 'Ana', salaryCents: 0, commissionPercent: 0, consumptionDiscountPercent: 0, active: true },
    { id: 'b', name: 'Bia', salaryCents: 0, commissionPercent: 0, consumptionDiscountPercent: 0, active: true },
  ];
  const consumptions = [
    { consumptionId: '1', employeeId: 'a', month: '2026-01', amountCents: 1000, discountPercent: 20 },
    { consumptionId: '2', employeeId: 'a', month: '2026-01', amountCents: 5000, discountPercent: 0, cancelled: true },
    { consumptionId: '3', employeeId: 'b', month: '2026-02', amountCents: 2000, discountPercent: 0 },
  ];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<ConsumptionReport employees={employees} consumptions={consumptions} ready exporting={false} onExport={exportRows} onCancel={vi.fn()} />));
  expect(container.textContent).toContain('28,00');
  const select = container.querySelector('select');
  if (!select) throw new Error('Filtro não encontrado');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(select, 'a');
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(container.textContent).toContain('8,00');
  expect(container.textContent).toContain('Cancelado');
  expect(container.querySelector('tbody')?.textContent).not.toContain('Bia');
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.includes('Exportar Excel'));
  await act(async () => button?.click());
  expect(exportRows).toHaveBeenCalledWith(consumptions.slice(0, 2));
  await act(async () => root.unmount());
  container.remove();
});

it('keeps totals and exports over all filtered consumptions while changing pages and filters', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const exportRows = vi.fn();
  const employees = [
    { id: 'a', name: 'Ana', salaryCents: 0, commissionPercent: 0, consumptionDiscountPercent: 0, active: true },
    { id: 'b', name: 'Bia', salaryCents: 0, commissionPercent: 0, consumptionDiscountPercent: 0, active: true },
  ];
  const consumptions = Array.from({ length: 30 }, (_, index) => ({
    consumptionId: String(index), employeeId: index < 26 ? 'a' : 'b',
    month: index < 24 ? '2026-01' : '2026-02', amountCents: 100, discountPercent: 0,
    description: `Item ${index}`,
  }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<ConsumptionReport employees={employees} consumptions={consumptions} ready exporting={false} onExport={exportRows} onCancel={vi.fn()} />));
  const next = container.querySelector<HTMLButtonElement>('[aria-label="Próxima página"]')!;
  await act(async () => next.click());
  expect(container.textContent).toContain('11–20 de 30');
  expect(container.textContent).toContain('30,00');
  const employee = container.querySelector<HTMLSelectElement>('label select')!;
  await act(async () => {
    employee.value = 'a';
    employee.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(container.textContent).toContain('1–10 de 26');
  expect(container.textContent).toContain('26,00');
  await act(async () => next.click());
  const month = container.querySelector<HTMLInputElement>('input[type="month"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(month, '2026-01');
    month.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(container.textContent).toContain('1–10 de 24');
  expect(container.textContent).toContain('24,00');
  await act(async () => [...container.querySelectorAll('button')].find((item) => item.textContent?.includes('Exportar Excel'))!.click());
  expect(exportRows).toHaveBeenCalledWith(consumptions.slice(0, 24));
  await act(async () => root.unmount());
  container.remove();
});
