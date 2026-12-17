// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { FinanceModule } from './FinanceModule';

const fixtures = vi.hoisted(() => ({ load: vi.fn(), tab: 'kito', deliveryEnabled: true, values: {} as Record<string, unknown> }));
vi.mock('@/store', () => ({ useApp: () => ({ selectedEstablishment: { id: 'store', name: 'Teste', modules: { delivery: fixtures.deliveryEnabled } } }) }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { isDemo: true } }) }));
vi.mock('@/lib/adminBilling', async (original) => ({ ...await original<typeof import('@/lib/adminBilling')>(), loadAdminBilling: fixtures.load }));
vi.mock('@/hooks/usePersistentState', () => ({
  PERSISTENT_STATE_ERROR_EVENT: 'app:persistent-state-error',
  usePersistentState: (key: string, initial: unknown) => [fixtures.values[key] ?? initial, vi.fn(), true],
}));
vi.mock('@/components/ui/tabs', () => ({
  Tabs: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  TabsList: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  TabsTrigger: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  TabsContent: ({ children, value }: { children: ReactNode; value: string }) => value === fixtures.tab ? <div>{children}</div> : null,
}));
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ children, open }: { children: ReactNode; open: boolean }) => open ? <div role="dialog">{children}</div> : null,
  DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogDescription: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));

it('shows a next monthly bill with disabled payment icons and opens available payment details', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  fixtures.load.mockResolvedValue({
    recurring: { enabled: true, dueDay: 10, amount: 100 },
    bills: [
      { id: 'old', description: 'Mensalidade', amount: 100, dueDate: '2026-01-10', recurringMonth: '2026-01', boletoCode: 'old-code', paidAt: '2026-01-10', validUntil: '' },
      { id: 'extra', description: 'Cobrança avulsa', amount: 50, dueDate: '2026-02-10', boletoCode: 'secret-code', pixCode: 'secret-pix', validUntil: '' },
    ],
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<FinanceModule />); });
  expect(container.textContent).toContain('fevereiro de 2026');
  const next = [...container.querySelectorAll('h3')].find((item) => item.textContent === 'Mensalidade recorrente')?.parentElement?.parentElement;
  expect(next).toBeTruthy();
  expect(next?.querySelector<HTMLButtonElement>('[aria-label="Boleto indisponível"]')?.disabled).toBe(true);
  expect(next?.querySelector<HTMLButtonElement>('[aria-label="Pix indisponível"]')?.disabled).toBe(true);
  expect(container.textContent).not.toContain('secret-code');
  expect(container.textContent).not.toContain('secret-pix');
  const available = container.querySelector<HTMLButtonElement>('[aria-label="Boleto disponível"]');
  expect(available?.className).toContain('text-emerald');
  await act(async () => { available?.click(); });
  expect(container.querySelector('[role="dialog"]')?.textContent).toContain('secret-code');
  const pix = container.querySelector<HTMLButtonElement>('[aria-label="Pix disponível"]');
  expect(pix?.className).toContain('text-emerald');
  await act(async () => { pix?.click(); });
  expect(container.querySelector('[role="dialog"]')?.textContent).toContain('secret-pix');
  await act(async () => root.unmount());
  container.remove();
});

it('shows known CMV and the estimated result separately from cash balance', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  fixtures.tab = 'statement';
  fixtures.values = {
    'store-finances:store': { recurring: { enabled: false }, bills: [
      { id: 'stock', amount: 7, inventoryPurchase: true, paidAt: new Date().toISOString(), dueDate: '2026-11-09' },
    ] },
    'cash-register:store': {
      activeSessionId: null, sessions: [], movements: [], expenses: [],
      sales: [{
        id: 'delivery', createdAt: new Date().toISOString(), origin: 'delivery',
        items: [{ productId: 'item', name: 'Lanche', price: 20, unitCost: 7, quantity: 1 }],
        total: 20, paymentMethod: 'pix',
      }],
    },
  };
  fixtures.load.mockResolvedValue({ recurring: { enabled: false }, bills: [] });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<FinanceModule />); });
  const cardValue = (label: string) => [...container.querySelectorAll('p')]
    .find((item) => item.textContent === label)?.parentElement?.textContent;
  expect(cardValue('Saldo do período · faturamento menos saídas')).toContain('13,00');
  expect(cardValue('Compras de estoque incluídas nas saídas')).toContain('7,00');
  expect(cardValue('CMV conhecido · todas as vendas')).toContain('7,00');
  expect(cardValue('CMV conhecido · delivery e retirada')).toContain('7,00');
  expect(cardValue('Resultado estimado')).toContain('13,00');
  expect(container.textContent).toContain('Compras marcadas como estoque reduzem apenas o saldo');
  await act(async () => root.unmount());
  container.remove();
  fixtures.tab = 'kito';
  fixtures.values = {};
});

it('hides delivery CMV when disabled without excluding historical sales from general totals', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  fixtures.tab = 'statement';
  fixtures.deliveryEnabled = false;
  fixtures.values = {
    'cash-register:store': {
      activeSessionId: null, sessions: [], movements: [], expenses: [],
      sales: [{
        id: 'delivery', createdAt: new Date().toISOString(), origin: 'delivery',
        items: [{ productId: 'item', name: 'Lanche', price: 20, unitCost: 7, quantity: 1 }],
        total: 20, paymentMethod: 'pix',
      }],
    },
  };
  fixtures.load.mockResolvedValue({ recurring: { enabled: false }, bills: [] });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<FinanceModule />); });
  expect(container.textContent).not.toContain('delivery');
  const cardValue = (label: string) => [...container.querySelectorAll('p')]
    .find((item) => item.textContent === label)?.parentElement?.textContent;
  expect(cardValue('CMV conhecido · todas as vendas')).toContain('7,00');
  expect(cardValue('Resultado estimado')).toContain('13,00');
  await act(async () => root.unmount());
  container.remove();
  fixtures.tab = 'kito';
  fixtures.deliveryEnabled = true;
  fixtures.values = {};
});

it('shows delivery CMV when enabled even without sales', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  fixtures.tab = 'statement';
  fixtures.deliveryEnabled = true;
  fixtures.values = {};
  fixtures.load.mockResolvedValue({ recurring: { enabled: false }, bills: [] });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<FinanceModule />); });
  const card = [...container.querySelectorAll('p')]
    .find((item) => item.textContent === 'CMV conhecido · delivery e retirada')?.parentElement;
  expect(card?.textContent).toContain('0,00');
  await act(async () => root.unmount());
  container.remove();
  fixtures.tab = 'kito';
});

it('filters store bills by status and due date', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const day = (offset: number) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  fixtures.tab = 'bills';
  fixtures.deliveryEnabled = true;
  fixtures.load.mockResolvedValue({ recurring: { enabled: false }, bills: [] });
  fixtures.values = {
    'store-finances:store': {
      recurring: [],
      bills: [
        { id: 'p', description: 'Conta paga', amount: 10, dueDate: day(-3), paidAt: day(-3) },
        { id: 'o', description: 'Conta vencida', amount: 10, dueDate: day(-2) },
        { id: 'w', description: 'Conta semana', amount: 10, dueDate: day(3) },
        { id: 'l', description: 'Conta depois', amount: 10, dueDate: day(20) },
      ],
    },
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<FinanceModule />); });
  const select = container.querySelector<HTMLSelectElement>('select[class*="h-10"]');
  const filterSelect = [...container.querySelectorAll<HTMLSelectElement>('select')].find((item) => [...item.options].some((option) => option.value === 'later'))!;
  const choose = async (value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(filterSelect, value);
      filterSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  expect(select).toBeTruthy();
  expect(container.textContent).toContain('Conta paga');
  await choose('paid');
  expect(container.textContent).toContain('Conta paga');
  expect(container.textContent).not.toContain('Conta vencida');
  await choose('overdue');
  expect(container.textContent).toContain('Conta vencida');
  expect(container.textContent).not.toContain('Conta semana');
  await choose('week');
  expect(container.textContent).toContain('Conta semana');
  expect(container.textContent).not.toContain('Conta depois');
  await choose('later');
  expect(container.textContent).toContain('Conta depois');
  expect(container.textContent).not.toContain('Conta semana');
  await act(async () => root.unmount());
  container.remove();
});

it('paginates the filtered statement without changing totals and resets on page size and period changes', async () => {
  fixtures.tab = 'statement';
  fixtures.load.mockResolvedValue({ recurring: { enabled: false }, bills: [] });
  fixtures.values = {
    'cash-register:store': {
      activeSessionId: null, sessions: [], movements: [], expenses: [],
      sales: Array.from({ length: 40 }, (_, index) => ({
        id: `sale-${index}`, createdAt: `2026-03-${index < 35 ? '15' : '14'}T12:00:00`,
        items: [{ productId: 'item', name: `Produto ${index}`, price: 10, quantity: 1 }],
        total: 10, paymentMethod: 'pix',
      })),
    },
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<FinanceModule />));
  const date = container.querySelector<HTMLInputElement>('input[type="date"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(date, '2026-03-15');
    date.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const pageSize = container.querySelector<HTMLSelectElement>('[aria-label="Itens por página"]')!;
  const next = container.querySelector<HTMLButtonElement>('[aria-label="Próxima página"]')!;
  const total = () => [...container.querySelectorAll('p')].find((item) => item.textContent === 'Faturamento bruto')?.parentElement?.textContent;
  expect(container.textContent).toContain('1–10 de 40');
  expect(total()).toContain('400,00');
  await act(async () => next.click());
  expect(container.textContent).toContain('11–20 de 40');
  await act(async () => {
    pageSize.value = '25';
    pageSize.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(container.textContent).toContain('1–25 de 40');
  expect(total()).toContain('400,00');
  await act(async () => next.click());
  expect(container.textContent).toContain('26–40 de 40');
  await act(async () => {
    pageSize.value = '50';
    pageSize.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(container.textContent).toContain('1–40 de 40');
  await act(async () => {
    pageSize.value = '25';
    pageSize.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => next.click());
  const period = [...container.querySelectorAll('select')].find((item) => [...item.options].some((option) => option.value === 'day'))!;
  await act(async () => {
    period.value = 'day';
    period.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(container.textContent).toContain('1–25 de 35');
  expect(container.textContent).toContain('Página 1/2');
  expect(total()).toContain('350,00');
  await act(async () => root.unmount());
  container.remove();
  fixtures.tab = 'kito';
  fixtures.values = {};
});

it('provides one pagination control even when all Kito bills are paid', async () => {
  fixtures.tab = 'kito';
  fixtures.values = {};
  fixtures.load.mockResolvedValue({
    recurring: { enabled: false },
    bills: Array.from({ length: 12 }, (_, index) => ({
      id: `bill-${index}`, description: `Cobrança ${index}`, amount: 10,
      dueDate: '2026-03-15', paidAt: '2026-03-15', validUntil: '',
    })),
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<FinanceModule />));
  expect(container.querySelectorAll('[aria-label="Itens por página"]')).toHaveLength(1);
  expect(container.textContent).toContain('1–10 de 12');
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Próxima página"]')!.click());
  expect(container.textContent).toContain('11–12 de 12');
  expect(container.textContent).toContain('Cobrança 11');
  await act(async () => root.unmount());
  container.remove();
});

it('resets the store bills page when changing status and preserves the status when changing page size', async () => {
  fixtures.tab = 'bills';
  fixtures.load.mockResolvedValue({ recurring: { enabled: false }, bills: [] });
  fixtures.values = {
    'store-finances:store': {
      recurring: [],
      bills: Array.from({ length: 30 }, (_, index) => ({
        id: `bill-${index}`, description: `Conta ${index}`, amount: 10,
        dueDate: '2026-03-15', ...(index < 20 ? { paidAt: '2026-03-15' } : {}),
      })),
    },
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<FinanceModule />));
  const next = container.querySelector<HTMLButtonElement>('[aria-label="Próxima página"]')!;
  await act(async () => next.click());
  expect(container.textContent).toContain('11–20 de 30');
  const filter = [...container.querySelectorAll('select')].find((item) => [...item.options].some((option) => option.value === 'paid'))!;
  await act(async () => {
    filter.value = 'paid';
    filter.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(container.textContent).toContain('1–10 de 20');
  await act(async () => next.click());
  const pageSize = container.querySelector<HTMLSelectElement>('[aria-label="Itens por página"]')!;
  await act(async () => {
    pageSize.value = '25';
    pageSize.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(filter.value).toBe('paid');
  expect(container.textContent).toContain('1–20 de 20');
  expect(container.textContent).not.toContain('Conta 20');
  await act(async () => root.unmount());
  container.remove();
  fixtures.tab = 'kito';
  fixtures.values = {};
});
