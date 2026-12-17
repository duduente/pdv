// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useState, type SetStateAction } from 'react';
import { CashRegisterModule } from './CashRegisterModule';
import { toast } from 'sonner';
import type { PaymentSplit } from '@/types';
import type { AtomicRecordOperation } from '@/lib/atomicEmployeeRecords';

const fixtures = vi.hoisted(() => ({
  commit: vi.fn<(tenant: string, operations: AtomicRecordOperation[]) => Promise<void>>().mockResolvedValue(undefined),
  persistSession: vi.fn(),
  sync: vi.fn(),
  values: {} as Record<string, unknown>,
  setters: {} as Record<string, (value: unknown) => void>,
  tab: 'sales',
  employeesEnabled: true,
  deliveryEnabled: true,
  cardapioEnabled: true,
  estoqueEnabled: true,
  comandasEnabled: true,
  agendamentoEnabled: true,
  isDemo: false,
}));

vi.mock('@/store', () => ({
  useApp: () => ({ selectedEstablishment: {
    id: 'store', slug: 'test', name: 'Teste',
    modules: {
      pdv: true, estoque: fixtures.estoqueEnabled, employees: fixtures.employeesEnabled,
      comandas: fixtures.comandasEnabled, agendamento: fixtures.agendamentoEnabled,
      cardapio: fixtures.cardapioEnabled, delivery: fixtures.deliveryEnabled,
    },
  } }),
}));
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'super-admin', isDemo: fixtures.isDemo, id: 'user', displayName: 'Teste' } }),
}));
vi.mock('@/lib/supabase', () => ({ supabase: {
  from: () => ({ select: () => ({ eq: (_field: string, key: string) => ({
    maybeSingle: async () => ({ data: { value: fixtures.values[key] ?? [] }, error: null }),
  }) }) }),
} }));
vi.mock('@/lib/atomicEmployeeRecords', () => ({ commitEmployeeRecords: fixtures.commit, commitCashSessionChange: fixtures.persistSession }));
vi.mock('recharts', async (importOriginal) => ({
  ...await importOriginal<typeof import('recharts')>(),
  ResponsiveContainer: () => null,
}));
vi.mock('@/hooks/usePersistentState', () => ({
  PERSISTENT_STATE_ERROR_EVENT: 'app:persistent-state-error',
  syncPersistentState: fixtures.sync,
  usePersistentState: <T,>(key: string, initial: T) => {
    const [value, setValue] = useState<T>(() => (fixtures.values[key] ?? initial) as T);
    fixtures.setters[key] = (next) => setValue(next as T);
    return [value, (next: SetStateAction<T>) => setValue(next), true, { key, value, exists: true }];
  },
}));
vi.mock('@/components/modules/PaymentDialog', () => ({
  PaymentDialog: ({ open, total, onConfirm }: { open: boolean; total: number; onConfirm: (splits: PaymentSplit[], change: number) => void }) =>
    open ? <button onClick={() => onConfirm([{ method: 'pix', amount: total }], 0)}>Confirmar teste</button> : null,
}));

afterEach(() => {
  fixtures.tab = 'sales';
  fixtures.employeesEnabled = true;
  fixtures.deliveryEnabled = true;
  fixtures.cardapioEnabled = true;
  fixtures.estoqueEnabled = true;
  fixtures.comandasEnabled = true;
  fixtures.agendamentoEnabled = true;
  fixtures.isDemo = false;
  fixtures.setters = {};
  fixtures.commit.mockReset().mockResolvedValue(undefined);
  fixtures.persistSession.mockReset();
  fixtures.sync.mockClear();
  vi.restoreAllMocks();
});

it('commits a stock sale, movement and employee commission together', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  fixtures.commit.mockClear();
  fixtures.sync.mockClear();
  fixtures.values = {
    'cash-register:store': { activeSessionId: 'session', sessions: [{ id: 'session' }], sales: [], movements: [] },
    'inventory:store': [{ id: 'p', name: 'Produto teste', price: 10, unitCost: 4, stock: 5, unit: 'un' }],
    'inventory-movements:store': [],
    'employee-roster:store': [{ id: 'employee', name: 'Pessoa teste', commissionPercent: 10, active: true }],
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<CashRegisterModule mode={fixtures.tab === 'reports' ? 'reports' : 'cash'} />); });
  const origin = [...container.querySelectorAll('select')].find((item) => [...item.options].some((option) => option.value === 'produto_estoque'));
  expect(origin).toBeDefined();
  await act(async () => {
    if (!origin) return;
    origin.value = 'produto_estoque';
    origin.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const employee = [...container.querySelectorAll('select')].find((item) => [...item.options].some((option) => option.value === 'employee'));
  await act(async () => {
    if (!employee) throw new Error('Funcionário não encontrado');
    employee.value = 'employee';
    employee.dispatchEvent(new Event('change', { bubbles: true }));
    [...container.querySelectorAll('button')].find((item) => item.textContent?.includes('Produto teste'))?.click();
  });
  await act(async () => { [...container.querySelectorAll('button')].find((item) => item.textContent?.includes('Informar pagamento'))?.click(); });
  await act(async () => {
    fixtures.setters['inventory:store']([{ id: 'p', name: 'Produto teste', price: 10, unitCost: 6, stock: 5, unit: 'un' }]);
  });
  await act(async () => { [...container.querySelectorAll('button')].find((item) => item.textContent === 'Confirmar teste')?.click(); });
  expect(fixtures.commit).toHaveBeenCalledOnce();
  const operations = fixtures.commit.mock.calls[0][1];
  expect(operations).toHaveLength(4);
  expect(operations.find((entry) => entry.snapshot.key === 'cash-register:store')?.value).toMatchObject({
    sales: [{ employeeId: 'employee', employeeCommissionPercent: 10, total: 10, items: [{ unitCost: 6 }] }],
  });
  expect(operations.find((entry) => entry.snapshot.key === 'inventory:store')?.value).toMatchObject([{ stock: 4 }]);
  expect(operations.find((entry) => entry.snapshot.key === 'inventory-movements:store')?.value).toMatchObject([{ productId: 'p', quantity: 1 }]);
  expect(operations.find((entry) => entry.snapshot.key === 'employee-roster:store')?.write).toBe(false);
  await act(async () => root.unmount());
  container.remove();
});

const command = {
  id: 'command', establishmentId: 'store', number: 1, status: 'open',
  name: 'Mesa 4', customerName: 'Ana',
  items: [{ productId: 'item', name: 'Café', price: 10, quantity: 1 }], total: 10,
};
const appointment = {
  id: 'appointment', clientName: 'Cliente teste', service: 'Corte', professional: 'Ana',
  date: '2026-01-01', time: '10:00', status: 'confirmed', paymentStatus: 'unpaid',
};

async function renderCash() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<CashRegisterModule mode={fixtures.tab === 'reports' ? 'reports' : 'cash'} />); });
  return { container, cleanup: async () => { await act(async () => root.unmount()); container.remove(); } };
}

function setupRecords() {
  fixtures.values = {
    'cash-register:store': { activeSessionId: 'session', sessions: [{ id: 'session' }], sales: [], movements: [] },
    'commands:store': [command],
    'appointments:store': [appointment],
    'services:store': [{ id: 'service', name: 'Corte', price: 10 }],
    'professionals:store': [{ id: 'professional', name: 'Ana' }],
    'employee-roster:store': [{ id: 'employee', name: 'Ana', commissionPercent: 10, active: true }],
  };
}

async function selectOrigin(container: HTMLElement, value: string) {
  const select = [...container.querySelectorAll('select')].find((item) => [...item.options].some((option) => option.value === value));
  if (!select) throw new Error(`Origem não encontrada: ${value}`);
  await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); });
}

async function click(container: HTMLElement, text: string) {
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.includes(text));
  if (!button) throw new Error(`Botão não encontrado: ${text}`);
  await act(async () => { button.click(); });
}

async function selectEmployee(container: HTMLElement) {
  const select = [...container.querySelectorAll('select')].find((item) => [...item.options].some((option) => option.value === 'employee'));
  if (!select) throw new Error('Funcionário não encontrado');
  await act(async () => { select.value = 'employee'; select.dispatchEvent(new Event('change', { bubbles: true })); });
}

it('uses the employee selected in the sale as the service professional', async () => {
  setupRecords();
  const { container, cleanup } = await renderCash();
  await selectOrigin(container, 'agendamento');
  expect(container.textContent).not.toContain('Profissional que realizou o serviço');
  expect(container.textContent).toContain('Funcionário responsável');
  await click(container, 'Cliente teste');
  await click(container, 'Informar pagamento');
  expect(container.textContent).not.toContain('Confirmar teste');
  await selectEmployee(container);
  await click(container, 'Informar pagamento');
  await click(container, 'Confirmar teste');
  expect(fixtures.commit.mock.calls[0][1].find((entry) => entry.snapshot.key === 'cash-register:store')?.value).toMatchObject({
    sales: [{ employeeId: 'employee', employeeCommissionPercent: 10, items: [{ professional: 'Ana', unitCost: 0 }] }],
  });
  await cleanup();
});

it('retains the service professional selector when employees are disabled', async () => {
  setupRecords();
  fixtures.employeesEnabled = false;
  const { container, cleanup } = await renderCash();
  await selectOrigin(container, 'agendamento');
  expect(container.textContent).toContain('Profissional que realizou o serviço');
  expect(container.textContent).not.toContain('Funcionário responsável');
  await click(container, 'Cliente teste');
  await click(container, 'Informar pagamento');
  await click(container, 'Confirmar teste');
  expect(fixtures.commit.mock.calls[0][1].find((entry) => entry.snapshot.key === 'cash-register:store')?.value).toMatchObject({
    sales: [{ items: [{ professional: 'Ana', unitCost: 0 }] }],
  });
  await cleanup();
});

async function selectReportTab(container: HTMLElement, label: string) {
  const tab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent === label);
  if (!tab) throw new Error(`Aba não encontrada: ${label}`);
  await act(async () => tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
}

it.each([
  ['pedido em produção', [{ status: 'pending', deliveryStatus: 'production' }], [], 'pedido(s)'],
  ['pedido pago em entrega', [{ status: 'paid', deliveryStatus: 'dispatched' }], [], 'pedido(s)'],
  ['pedido finalizado sem pagamento', [{ status: 'pending', deliveryStatus: 'finalized' }], [], 'pedido(s)'],
  ['comanda aberta', [], [{ status: 'open' }], 'comanda(s)'],
])('blocks closing with %s', async (_label, orders, commands, expected) => {
  fixtures.isDemo = true;
  fixtures.values = {
    'cash-register:store': { activeSessionId: 'session', sessions: [{ id: 'session', establishmentId: 'store', openedAt: '2026-01-01T10:00:00Z', openingAmount: 0 }], sales: [], movements: [] },
    'menu-orders:store': orders,
    'commands:store': commands,
  };
  const error = vi.spyOn(toast, 'error');
  const { container, cleanup } = await renderCash();
  await selectReportTab(container, 'Abertura e fechamento');
  await click(container, 'Fechar caixa');
  expect(error).toHaveBeenCalledWith(expect.stringContaining(expected));
  expect(fixtures.commit).not.toHaveBeenCalled();
  expect(fixtures.persistSession).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Sessão aberta');
  await cleanup();
});

it.each([false, true])('waits for opening and ignores a second click (failure: %s)', async (reject) => {
  fixtures.values = { 'cash-register:store': { activeSessionId: null, sessions: [], sales: [], movements: [] } };
  const success = vi.spyOn(toast, 'success');
  const error = vi.spyOn(toast, 'error');
  let finish!: () => void;
  fixtures.persistSession.mockImplementationOnce(async (_tenant, _snapshot, register) => {
    await new Promise<void>((resolve) => { finish = resolve; });
    if (reject) throw new Error('Falha ao abrir');
    return { register, confirmed: true };
  });
  const { container, cleanup } = await renderCash();
  await selectReportTab(container, 'Abertura e fechamento');
  const button = [...container.querySelectorAll('button')].find((entry) => entry.textContent === 'Abrir caixa');
  await act(async () => { button?.click(); button?.click(); });
  expect(fixtures.persistSession).toHaveBeenCalledOnce();
  expect(success).not.toHaveBeenCalled();
  expect(fixtures.sync).not.toHaveBeenCalled();
  await act(async () => { finish(); });
  if (reject) {
    expect(error).toHaveBeenCalledWith('Falha ao abrir');
    expect(success).not.toHaveBeenCalled();
  } else {
    expect(success).toHaveBeenCalledWith('Caixa aberto');
    expect(fixtures.sync).toHaveBeenCalledWith('cash-register:store', expect.objectContaining({
      auditEvents: [expect.objectContaining({ action: 'opened' })],
    }));
  }
  await cleanup();
});

it.each([false, true])('saves closing only after the server confirms it (server rejects: %s)', async (reject) => {
  fixtures.values = {
    'cash-register:store': { activeSessionId: 'session', sessions: [{ id: 'session', establishmentId: 'store', openedAt: '2026-01-01T10:00:00Z', openingAmount: 0 }], sales: [], movements: [] },
    'menu-orders:store': reject ? [] : [{ status: 'pending', deliveryStatus: 'production' }],
    'commands:store': [{ status: 'paid' }],
  };
  const error = vi.spyOn(toast, 'error');
  const success = vi.spyOn(toast, 'success');
  if (reject) fixtures.persistSession.mockRejectedValueOnce(new Error('Há pedidos abertos no servidor.'));
  else fixtures.persistSession.mockImplementationOnce(async (_tenant, _snapshot, register) => ({ register, confirmed: true }));
  const { container, cleanup } = await renderCash();
  await selectReportTab(container, 'Abertura e fechamento');
  const input = [...container.querySelectorAll('label')].find((label) => label.textContent?.includes('Valor contado'))?.querySelector('input');
  if (!input) throw new Error('Campo de valor contado não encontrado');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '100');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const closeButton = [...container.querySelectorAll('button')].find((entry) => entry.textContent === 'Fechar caixa');
  await act(async () => { closeButton?.click(); closeButton?.click(); });
  expect(fixtures.persistSession).toHaveBeenCalledOnce();
  if (reject) {
    expect(error).toHaveBeenCalledWith('Há pedidos abertos no servidor.');
    expect(success).not.toHaveBeenCalled();
    expect(fixtures.sync).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Sessão aberta');
  } else {
    expect(fixtures.persistSession.mock.calls[0][2]).toMatchObject({ activeSessionId: null, sessions: [{ countedCash: 1 }] });
    expect(fixtures.sync).toHaveBeenCalledOnce();
    expect(success).toHaveBeenCalledWith('Caixa fechado e fechamento registrado');
  }
  await cleanup();
});

it('allows local closing when orders are completed or cancelled and commands are paid', async () => {
  fixtures.isDemo = true;
  fixtures.values = {
    'cash-register:store': { activeSessionId: 'session', sessions: [{ id: 'session', establishmentId: 'store', openedAt: '2026-01-01T10:00:00Z', openingAmount: 0 }], sales: [], movements: [] },
    'menu-orders:store': [{ status: 'pending', deliveryStatus: 'cancelled' }, { status: 'paid', deliveryStatus: 'finalized' }, { status: 'paid' }],
    'commands:store': [{ status: 'paid' }],
  };
  const { container, cleanup } = await renderCash();
  await selectReportTab(container, 'Abertura e fechamento');
  const input = [...container.querySelectorAll('label')].find((label) => label.textContent?.includes('Valor contado'))?.querySelector('input');
  if (!input) throw new Error('Campo de valor contado não encontrado');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '100');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(container, 'Fechar caixa');
  expect(container.textContent).toContain('Caixa fechado');
  expect(fixtures.persistSession).not.toHaveBeenCalled();
  await cleanup();
});

it('separates report details while retaining the selected period', async () => {
  setupRecords();
  fixtures.tab = 'reports';
  const { container, cleanup } = await renderCash();
  expect(container.textContent).toContain('Vendas e despesas no período');
  expect(container.textContent).not.toContain('Despesas do período');
  await click(container, 'Semanal');
  await selectReportTab(container, 'Despesas');
  expect(container.textContent).toContain('Despesas do período');
  expect(container.textContent).not.toContain('Vendas e despesas no período');
  expect(container.textContent).toContain('Semanal');
  await selectReportTab(container, 'Pagamentos e origens');
  expect(container.textContent).toContain('Por forma de pagamento');
  expect(container.textContent).toContain('Por origem');
  await selectReportTab(container, 'Entregas');
  expect(container.textContent).toContain('Delivery por entregador');
  expect(container.textContent).toContain('CMV conhecido · delivery e retirada');
  await selectReportTab(container, 'Vendas');
  expect(container.textContent).toContain('Vendas do período');
  await cleanup();
});

it('shows only enabled sale origins and hides delivery reports even with historical sales', async () => {
  setupRecords();
  fixtures.tab = 'reports';
  fixtures.deliveryEnabled = false;
  fixtures.cardapioEnabled = false;
  fixtures.estoqueEnabled = false;
  fixtures.comandasEnabled = false;
  fixtures.values['cash-register:store'] = {
    activeSessionId: null, sessions: [], movements: [],
    sales: [{
      id: 'old-delivery', createdAt: new Date().toISOString(), origin: 'delivery',
      items: [{ productId: 'item', name: 'Lanche', price: 20, unitCost: 7, quantity: 1 }],
      total: 20, paymentMethod: 'pix',
    }],
  };
  const { container, cleanup } = await renderCash();
  expect(container.textContent).not.toContain('Entregas');
  expect(container.textContent).toContain('20,00');
  await selectReportTab(container, 'Pagamentos e origens');
  expect(container.textContent).toContain('Agendamento / serviço');
  expect(container.textContent).toContain('Venda avulsa');
  expect(container.textContent).not.toContain('Produto de estoque');
  expect(container.textContent).not.toContain('Cardápio / comanda');
  expect(container.textContent).not.toContain('Delivery');
  expect(container.textContent).not.toContain('Comanda');
  await cleanup();
});

it('shows delivery reports and enabled origins when there are no sales', async () => {
  setupRecords();
  fixtures.tab = 'reports';
  const { container, cleanup } = await renderCash();
  expect(container.textContent).toContain('Entregas');
  await selectReportTab(container, 'Pagamentos e origens');
  expect(container.textContent).toContain('Delivery');
  expect(container.textContent).toContain('Produto de estoque');
  expect(container.textContent).toContain('Agendamento / serviço');
  expect(container.textContent).toContain('Cardápio');
  await selectReportTab(container, 'Entregas');
  expect(container.textContent).toContain('Nenhuma entrega paga neste período');
  await cleanup();
});

it('keeps payment open until the current menu can be read', async () => {
  setupRecords();
  fixtures.values['commands:store'] = [{
    ...command, items: [{ productId: 'menu:item', name: 'Café', price: 10, quantity: 1 }],
  }];
  const { container, cleanup } = await renderCash();
  await selectOrigin(container, 'comanda');
  await click(container, 'Cobrar comanda');
  await click(container, 'Informar pagamento');
  fixtures.values['menu-items:store'] = 'invalid';
  await click(container, 'Confirmar teste');
  expect(fixtures.commit).not.toHaveBeenCalled();
  fixtures.values['menu-items:store'] = [{ id: 'item', unitCost: 3 }];
  await click(container, 'Confirmar teste');
  expect(fixtures.commit).toHaveBeenCalledOnce();
  await cleanup();
});

it('records menu costs for command items when the sale is paid', async () => {
  setupRecords();
  fixtures.values['commands:store'] = [{
    ...command, items: [{ productId: 'menu:item', name: 'Café', price: 10, quantity: 1, unitCost: 1 }],
  }];
  fixtures.values['menu-items:store'] = [{
    id: 'item', name: 'Café', price: 10, unitCost: 3,
    ingredients: [{ productId: 'coffee', quantity: 0.02 }],
  }];
  fixtures.values['inventory:store'] = [{ id: 'coffee', name: 'Café em grãos', price: 40, stock: 1, unit: 'kg' }];
  fixtures.values['inventory-movements:store'] = [];
  const { container, cleanup } = await renderCash();
  await selectOrigin(container, 'comanda');
  await click(container, 'Cobrar comanda');
  await click(container, 'Informar pagamento');
  fixtures.values['menu-items:store'] = [{
    id: 'item', name: 'Café', price: 10, unitCost: 5,
    ingredients: [{ productId: 'coffee', quantity: 0.02 }],
  }];
  await click(container, 'Confirmar teste');
  const operations = fixtures.commit.mock.calls[0][1];
  expect(operations.find((entry) => entry.snapshot.key === 'cash-register:store')?.value).toMatchObject({
    sales: [{ items: [{ productId: 'menu:item', unitCost: 5, stockConsumptions: [{ productId: 'coffee', quantity: 0.02 }] }] }],
  });
  expect(operations.find((entry) => entry.snapshot.key === 'inventory:store')?.value).toMatchObject([{ stock: 0.98 }]);
  expect(operations.find((entry) => entry.snapshot.key === 'inventory-movements:store')?.value).toMatchObject([
    { productId: 'coffee', quantity: 0.02, reason: 'Ficha técnica: Café' },
  ]);
  await cleanup();
});

it.each([
  ['comanda', 'Cobrar comanda', 'commands:store', { status: 'paid' }],
  ['agendamento', 'Cliente teste', 'appointments:store', { status: 'completed', paymentStatus: 'paid' }],
])('commits %s sale and source in one transaction', async (origin, button, key, expected) => {
  setupRecords();
  const { container, cleanup } = await renderCash();
  await selectOrigin(container, origin);
  if (origin === 'comanda') expect(container.textContent).toContain('Comanda 1 · Mesa 4 · Ana');
  await click(container, button);
  if (origin === 'agendamento') await selectEmployee(container);
  await click(container, 'Informar pagamento');
  await click(container, 'Confirmar teste');
  expect(fixtures.commit).toHaveBeenCalledOnce();
  const operations = fixtures.commit.mock.calls[0][1];
  expect(operations.find((entry) => entry.snapshot.key === 'cash-register:store')?.value).toMatchObject({ sales: [{ origin, total: 10 }] });
  if (origin === 'comanda') {
    expect(operations.find((entry) => entry.snapshot.key === 'cash-register:store')?.value).toMatchObject({
      sales: [{ commandId: 'command', commandNumber: 1, paymentMethod: 'pix', paymentSplits: [{ method: 'pix', amount: 10 }] }],
    });
  }
  expect(operations.find((entry) => entry.snapshot.key === key)?.value).toMatchObject([expected]);
  await cleanup();
});

it.each([
  ['comanda', 'Cobrar comanda', 'commands:store', [{ ...command, total: 20 }]],
  ['agendamento', 'Cliente teste', 'appointments:store', [{ ...appointment, status: 'cancelled' }]],
])('does not charge a changed %s while payment is open', async (origin, button, key, changed) => {
  setupRecords();
  const { container, cleanup } = await renderCash();
  await selectOrigin(container, origin);
  await click(container, button);
  if (origin === 'agendamento') await selectEmployee(container);
  await click(container, 'Informar pagamento');
  await act(async () => { fixtures.setters[key](changed); });
  await click(container, 'Confirmar teste');
  expect(fixtures.commit).not.toHaveBeenCalled();
  await cleanup();
});

it('does not apply either side when a linked sale fails', async () => {
  setupRecords();
  fixtures.commit.mockRejectedValueOnce(new Error('conflito'));
  const { container, cleanup } = await renderCash();
  await selectOrigin(container, 'comanda');
  await click(container, 'Cobrar comanda');
  await click(container, 'Informar pagamento');
  await click(container, 'Confirmar teste');
  expect(fixtures.commit).toHaveBeenCalledOnce();
  expect(fixtures.sync).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Comanda 1');
  await cleanup();
});

it.each([
  ['comanda', 'commands:store', { ...command, status: 'paid' }, { status: 'open' }],
  ['agendamento', 'appointments:store', { ...appointment, status: 'completed', paymentStatus: 'paid' }, { status: 'confirmed', paymentStatus: 'unpaid' }],
])('reopens %s atomically when its sale is cancelled', async (origin, key, source, expected) => {
  setupRecords();
  fixtures.tab = 'reports';
  fixtures.values[key] = [source];
  fixtures.values['inventory:store'] = [{ id: 'bread', name: 'Pão', price: 2, stock: 8, unit: 'un' }];
  fixtures.values['inventory-movements:store'] = [];
  fixtures.values['cash-register:store'] = {
    activeSessionId: 'session', sessions: [{ id: 'session' }], movements: [],
    sales: [{
      id: 'sale', sessionId: 'session', origin, status: 'completed', total: 10,
      createdAt: new Date().toISOString(), paymentMethod: 'pix',
      commandId: origin === 'comanda' ? 'command' : undefined,
      items: [{
        productId: 'item', name: 'Teste', price: 10, quantity: 1,
        sourceRecordId: origin === 'agendamento' ? 'appointment' : undefined,
        ...(origin === 'comanda' ? { stockConsumptions: [{ productId: 'bread', quantity: 2 }] } : {}),
      }],
    }],
  };
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.spyOn(window, 'prompt').mockReturnValue('teste');
  const { container, cleanup } = await renderCash();
  await selectReportTab(container, 'Vendas');
  await click(container, 'Estornar');
  expect(fixtures.commit).toHaveBeenCalledOnce();
  const operations = fixtures.commit.mock.calls[0][1];
  expect(operations.find((entry) => entry.snapshot.key === 'cash-register:store')?.value).toMatchObject({ sales: [{ status: 'cancelled' }] });
  expect(operations.find((entry) => entry.snapshot.key === key)?.value).toMatchObject([expected]);
  if (origin === 'comanda') {
    expect(operations.find((entry) => entry.snapshot.key === 'inventory:store')?.value).toMatchObject([{ stock: 10 }]);
    expect(operations.find((entry) => entry.snapshot.key === 'inventory-movements:store')?.value).toMatchObject([
      { productId: 'bread', type: 'return', quantity: 2 },
    ]);
  }
  await cleanup();
});

it.each([
  ['comanda', 'commands:store', { ...command, status: 'paid' }, { status: 'open' }],
  ['agendamento', 'appointments:store', { ...appointment, status: 'completed', paymentStatus: 'paid' }, { status: 'confirmed', paymentStatus: 'unpaid' }],
])('reopens %s atomically when its sale is deleted', async (origin, key, source, expected) => {
  setupRecords();
  fixtures.tab = 'reports';
  fixtures.values[key] = [source];
  fixtures.values['cash-register:store'] = {
    activeSessionId: 'session', sessions: [{ id: 'session' }], movements: [],
    sales: [{
      id: 'sale', sessionId: 'session', origin, status: 'completed', total: 10,
      createdAt: new Date().toISOString(), paymentMethod: 'pix',
      commandId: origin === 'comanda' ? 'command' : undefined,
      items: [{ productId: 'item', name: 'Teste', price: 10, quantity: 1, sourceRecordId: origin === 'agendamento' ? 'appointment' : undefined }],
    }],
  };
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.spyOn(window, 'prompt').mockReturnValue('teste');
  const { container, cleanup } = await renderCash();
  await selectReportTab(container, 'Vendas');
  const button = container.querySelector<HTMLButtonElement>('[aria-label^="Excluir venda"]');
  if (!button) throw new Error('Botão de exclusão não encontrado');
  await act(async () => { button.click(); });
  expect(fixtures.commit).toHaveBeenCalledOnce();
  const operations = fixtures.commit.mock.calls[0][1];
  expect(operations.find((entry) => entry.snapshot.key === 'cash-register:store')?.value).toMatchObject({ sales: [] });
  expect(operations.find((entry) => entry.snapshot.key === key)?.value).toMatchObject([expected]);
  await cleanup();
});

it('allows a previously cancelled appointment to be charged again', async () => {
  setupRecords();
  fixtures.values['cash-register:store'] = {
    activeSessionId: 'session', sessions: [{ id: 'session' }], movements: [],
    sales: [{ id: 'old', origin: 'agendamento', status: 'cancelled', items: [{ sourceRecordId: 'appointment' }] }],
  };
  const { container, cleanup } = await renderCash();
  await selectOrigin(container, 'agendamento');
  await click(container, 'Cliente teste');
  await selectEmployee(container);
  await click(container, 'Informar pagamento');
  await click(container, 'Confirmar teste');
  expect(fixtures.commit).toHaveBeenCalledOnce();
  await cleanup();
});
