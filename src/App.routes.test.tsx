// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation, useRoutes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({ loadBooking: vi.fn(), loadMenu: vi.fn() }));
vi.mock('@/lib/publicStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/publicStore')>()),
  loadPublicBooking: fixtures.loadBooking,
  loadPublicMenu: fixtures.loadMenu,
}));
vi.mock('@/auth/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => ({ user: null, loading: false }),
}));
vi.mock('@/components/LoginPage', () => ({ LoginPage: () => <p>Tela de login</p> }));
vi.mock('@/components/GoogleCalendarReturn', () => ({ GoogleCalendarReturn: () => null }));
vi.mock('@/components/PublicBookingPage', () => ({
  PublicBookingPage: ({ slug, data }: { slug: string; data: { establishment: { name: string } } }) => <p>Agenda de {data.establishment.name} ({slug})</p>,
}));
vi.mock('@/components/PublicMenuPage', () => ({
  PublicMenuPage: ({ slug, data }: { slug: string; data: { establishment: { name: string } } }) => <p>Cardápio de {data.establishment.name} ({slug})</p>,
}));
vi.mock('@/components/PublicOrderTrackingPage', () => ({
  PublicOrderTrackingPage: ({ token }: { token: string }) => <p>Acompanhamento {token}</p>,
}));

const { appRoutes } = await import('./routes/appRoutes');

// jsdom has no matchMedia (used by next-themes).
window.matchMedia ??= ((query: string) => ({
  matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
  addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
})) as unknown as typeof window.matchMedia;

const location = { pathname: '' };
function TestRoutes() {
  location.pathname = useLocation().pathname;
  return useRoutes(appRoutes);
}

let cleanup: (() => Promise<void>) | null = null;
afterEach(async () => {
  await cleanup?.();
  cleanup = null;
  fixtures.loadBooking.mockReset();
  fixtures.loadMenu.mockReset();
});

async function renderAt(path: string) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><TestRoutes /></MemoryRouter>);
  });
  await act(async () => { await Promise.resolve(); });
  cleanup = async () => { await act(async () => root.unmount()); container.remove(); };
  return { container };
}

const ok = (name: string) => ({ status: 'ok', data: { establishment: { name } } });

describe('application routes', () => {
  it('opens /agendar/:slug without a session and loads only that store', async () => {
    fixtures.loadBooking.mockResolvedValue(ok('Barbearia Estilo'));
    const { container } = await renderAt('/agendar/barbearia-estilo');
    expect(fixtures.loadBooking).toHaveBeenCalledWith('barbearia-estilo');
    expect(container.textContent).toContain('Agenda de Barbearia Estilo (barbearia-estilo)');
    expect(container.textContent).not.toContain('Tela de login');
    expect(document.title).toContain('Barbearia Estilo');
  });

  it('opens /cardapio/:slug without a session', async () => {
    fixtures.loadMenu.mockResolvedValue(ok('Burger House'));
    const { container } = await renderAt('/cardapio/burger-house');
    expect(fixtures.loadMenu).toHaveBeenCalledWith('burger-house');
    expect(container.textContent).toContain('Cardápio de Burger House (burger-house)');
  });

  it.each([
    ['not_found', 'Loja não encontrada'],
    ['inactive', 'Loja indisponível no momento'],
    ['module_disabled', 'Página não disponível'],
  ])('shows the %s status page', async (status, title) => {
    fixtures.loadBooking.mockResolvedValue({ status });
    const { container } = await renderAt('/agendar/qualquer');
    expect(container.textContent).toContain(title);
  });

  it('offers a retry when the data cannot be loaded', async () => {
    const error = new Error('Função do banco indisponível');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    fixtures.loadMenu.mockRejectedValueOnce(error).mockResolvedValueOnce(ok('Burger House'));
    const { container } = await renderAt('/cardapio/burger-house');
    expect(container.textContent).toContain('Não foi possível carregar a página');
    expect(container.textContent).toContain('Não foi possível carregar os dados da loja.');
    expect(container.textContent).not.toContain('Verifique sua conexão com a internet');
    expect(log).toHaveBeenCalledWith('Falha ao carregar página pública:', error);
    const retry = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Tentar novamente');
    await act(async () => { retry?.click(); });
    await act(async () => { await Promise.resolve(); });
    expect(container.textContent).toContain('Cardápio de Burger House');
    log.mockRestore();
  });

  it('keeps the panel behind the login', async () => {
    const { container } = await renderAt('/');
    expect(container.textContent).toContain('Tela de login');
    expect(fixtures.loadBooking).not.toHaveBeenCalled();
  });

  it('opens order tracking and redirects the legacy ?acompanhar= link', async () => {
    const token = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const { container } = await renderAt(`/?acompanhar=${token}`);
    expect(location.pathname).toBe(`/acompanhar/${token}`);
    expect(container.textContent).toContain(`Acompanhamento ${token}`);
  });

  it('shows "page not found" for unknown paths', async () => {
    const { container } = await renderAt('/rota-que-nao-existe');
    expect(container.textContent).toContain('Página não encontrada');
    expect(container.textContent).not.toContain('Tela de login');
  });
});
