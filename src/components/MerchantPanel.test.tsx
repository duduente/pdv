// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { MerchantPanel } from './MerchantPanel';

const fixtures = vi.hoisted(() => ({
  establishment: {
    id: 'store', name: 'Teste', owner: 'Teste', slug: 'test', plan: 'teste', whatsapp: '', theme: { name: 'Teste', logo: '', accentColor: '#4f46e5' },
    modules: { pdv: true, agendamento: true, cardapio: false, estoque: false, comandas: false, delivery: false, finance: false, employees: false },
  },
  user: { role: 'super-admin', isDemo: true, establishmentPermissions: {}, establishmentIds: [] } as {
    role: 'super-admin' | 'merchant'; isDemo: boolean; establishmentPermissions: Record<string, string[]>; establishmentIds: string[];
  },
  updateEstablishment: vi.fn(),
}));
vi.mock('@/store', () => ({ useApp: () => ({ selectedEstablishment: fixtures.establishment, viewPublicPage: vi.fn(), updateEstablishment: fixtures.updateEstablishment }) }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: fixtures.user }) }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/hooks/usePersistentState', () => ({
  PERSISTENT_STATE_ERROR_EVENT: 'app:persistent-state-error',
  usePersistentState: (_key: string, initial: unknown) => [initial, vi.fn(), true],
}));
vi.mock('@/components/UserMenu', () => ({ UserMenu: () => null }));
vi.mock('@/components/SupportChat', () => ({ SupportChat: () => <button type="button">Ajuda</button> }));
vi.mock('./modules/CashRegisterModule', () => ({ CashRegisterModule: ({ mode }: { mode?: string }) => <div>{mode === 'reports' ? 'Relatório de caixa' : 'Operações do caixa'}</div> }));
vi.mock('./modules/AppointmentModule', () => ({ AppointmentModule: () => null, AppointmentSettings: () => <div>Horários e serviços de agendamento</div>, ProfessionalRevenueTab: () => <div>Relatório por profissional</div> }));
vi.mock('./modules/MyConsumptions', () => ({ MyConsumptions: () => <div>Consulta pessoal protegida</div> }));
vi.mock('recharts', async (original) => ({ ...await original<typeof import('recharts')>(), ResponsiveContainer: () => <div data-testid="chart" /> }));

it('collapses and reopens navigation without changing the selected view', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<MerchantPanel />));
  const reports = container.querySelector<HTMLButtonElement>('button[title="Relatórios"]');
  await act(async () => reports?.click());
  const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="Recolher menu de navegação"]');
  const help = [...container.querySelectorAll('button')].find((item) => item.textContent === 'Ajuda');
  expect(toggle?.parentElement?.contains(help ?? null)).toBe(true);
  expect(toggle?.getAttribute('aria-expanded')).toBe('true');
  await act(async () => toggle?.click());
  expect(container.querySelector<HTMLElement>('#merchant-navigation')?.hidden).toBe(true);
  expect(toggle?.getAttribute('aria-expanded')).toBe('false');
  expect(toggle?.getAttribute('aria-label')).toBe('Abrir menu de navegação');
  expect(container.textContent).toContain('Relatório de caixa');
  vi.stubGlobal('innerWidth', 375);
  vi.stubGlobal('scrollY', 300);
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  await act(async () => toggle?.click());
  expect(scroll).toHaveBeenCalledWith({ top: 0 });
  scroll.mockRestore();
  vi.unstubAllGlobals();
  expect(container.querySelector<HTMLElement>('#merchant-navigation')?.hidden).toBe(false);
  expect(toggle?.getAttribute('aria-expanded')).toBe('true');
  expect(container.textContent).toContain('Relatório de caixa');
  await act(async () => root.unmount());
  container.remove();
});

it('keeps charts out of the dashboard and exposes reports in separate navigation', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<MerchantPanel />); });
  expect(container.textContent).toContain('Agendamentos');
  expect(container.querySelector('[data-testid="chart"]')).toBeNull();
  const reportButton = [...container.querySelectorAll('button')].find((item) => item.title === 'Relatórios');
  expect(reportButton).toBeTruthy();
  await act(async () => { reportButton?.click(); });
  expect(container.textContent).toContain('Relatório de caixa');
  expect(container.textContent).not.toContain('Relatório por profissional');
  expect(container.textContent).not.toContain('Atividade do caixa');
  const selectTab = async (label: string) => {
    const tab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent === label);
    if (!tab) throw new Error(`Aba não encontrada: ${label}`);
    await act(async () => tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
  };
  await selectTab('Movimentações do caixa');
  expect(container.textContent).toContain('Atividade do caixa');
  expect(container.textContent).toContain('Vendas, sangrias e suprimentos');
  expect(container.textContent).not.toContain('Relatório de caixa');
  expect(container.querySelector('[data-testid="chart"]')).toBeTruthy();
  await selectTab('Profissionais');
  expect(container.textContent).toContain('Relatório por profissional');
  expect(container.textContent).not.toContain('Atividade do caixa');
  await act(async () => root.unmount());
  container.remove();
});

it('allows a reports-only user to access reports without exposing the cash register', async () => {
  fixtures.user = { role: 'merchant', isDemo: false, establishmentIds: ['store'], establishmentPermissions: { store: ['pdv-reports'] } };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<MerchantPanel />); });
  expect(container.textContent).toContain('Relatório de caixa');
  expect(container.textContent).not.toContain('Operações do caixa');
  expect(container.textContent).not.toContain('Relatório por profissional');
  expect(container.textContent).not.toContain('Esta conta não tem permissões');
  expect([...container.querySelectorAll('button')].some((button) => button.title === 'Frente de Caixa')).toBe(false);
  await act(async () => root.unmount());
  container.remove();
  fixtures.user = { role: 'super-admin', isDemo: true, establishmentIds: [], establishmentPermissions: {} };
});

it('shows professionals without cash report permission and hides cash report tabs', async () => {
  fixtures.user = { role: 'merchant', isDemo: false, establishmentIds: ['store'], establishmentPermissions: { store: ['agendamento'] } };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<MerchantPanel />));
  const reportButton = [...container.querySelectorAll('button')].find((item) => item.title === 'Relatórios');
  await act(async () => reportButton?.click());
  expect(container.textContent).toContain('Relatório por profissional');
  expect(container.textContent).not.toContain('Movimentações do caixa');
  expect(container.textContent).not.toContain('Relatório de caixa');
  const settings = [...container.querySelectorAll('button')].find((item) => item.title === 'Configurações da loja');
  expect(settings).toBeTruthy();
  await act(async () => settings?.click());
  expect(container.textContent).toContain('Horários e serviços de agendamento');
  expect(container.textContent).not.toContain('Salvar alterações');
  await act(async () => root.unmount());
  container.remove();
  fixtures.user = { role: 'super-admin', isDemo: true, establishmentIds: [], establishmentPermissions: {} };
});

it('allows a member without finance permission to open only the personal consumption view', async () => {
  fixtures.establishment.modules.employees = true;
  fixtures.user = { role: 'merchant', isDemo: false, establishmentIds: ['store'], establishmentPermissions: { store: [] } };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<MerchantPanel />));
  expect(container.textContent).toContain('Consulta pessoal protegida');
  expect([...container.querySelectorAll('button')].some((button) => button.title === 'Funcionários')).toBe(false);
  expect([...container.querySelectorAll('button')].some((button) => button.title === 'Finanças')).toBe(false);
  await act(async () => root.unmount());
  container.remove();
  fixtures.establishment.modules.employees = false;
  fixtures.user = { role: 'super-admin', isDemo: true, establishmentIds: [], establishmentPermissions: {} };
});

it('removes the store logo only when the identity is saved', async () => {
  fixtures.establishment.theme.logo = 'https://example.com/logo.jpg';
  fixtures.updateEstablishment.mockClear();
  fixtures.updateEstablishment.mockImplementationOnce(async (_id: string, data: { theme: typeof fixtures.establishment.theme }) => {
    fixtures.establishment.theme = data.theme;
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<MerchantPanel />));
  const settings = [...container.querySelectorAll('button')].find((button) => button.title === 'Configurações da loja');
  expect(settings).toBeTruthy();
  await act(async () => settings?.click());
  expect(container.querySelector('img[alt="Prévia da foto de Teste"]')).toBeTruthy();
  const remove = container.querySelector<HTMLButtonElement>('button[aria-label="Remover foto"]');
  expect(remove).toBeTruthy();
  await act(async () => remove?.click());
  expect(container.querySelector('img[alt="Prévia da foto de Teste"]')).toBeNull();
  expect(fixtures.updateEstablishment).not.toHaveBeenCalled();
  const save = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Salvar alterações');
  expect(save).toBeTruthy();
  await act(async () => save?.click());
  expect(fixtures.updateEstablishment).toHaveBeenCalledWith('store', expect.objectContaining({
    theme: expect.objectContaining({ name: 'Teste', logo: '', accentColor: '#4f46e5' }),
  }));
  const dashboard = [...container.querySelectorAll('button')].find((button) => button.title === 'Dashboard');
  expect(dashboard).toBeTruthy();
  await act(async () => dashboard?.click());
  const settingsAgain = [...container.querySelectorAll('button')].find((button) => button.title === 'Configurações da loja');
  await act(async () => settingsAgain?.click());
  expect(container.querySelector('img[alt="Prévia da foto de Teste"]')).toBeNull();
  expect(container.querySelector('button[aria-label="Remover foto"]')).toBeNull();
  await act(async () => root.unmount());
  container.remove();
  fixtures.establishment.theme.logo = '';
});
