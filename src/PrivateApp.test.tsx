// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { PrivateApp } from './PrivateApp';

const fixtures = vi.hoisted(() => ({
  setProfile: vi.fn(),
  setTheme: vi.fn(),
}));

vi.mock('./store', () => ({
  AppProvider: ({ children }: { children: ReactNode }) => children,
  useApp: () => ({
    screen: 'admin',
    selectedEstablishment: null,
    currentProfile: 'super-admin',
    establishments: [{ id: 'store', name: 'Loja teste', slug: 'loja-teste' }],
    setProfile: fixtures.setProfile,
  }),
}));
vi.mock('./auth/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({ user: { id: 'user', role: 'super-admin', displayName: 'Admin' }, loading: false, logout: vi.fn() }),
}));
vi.mock('next-themes', () => ({
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
  useTheme: () => ({ theme: 'light', setTheme: fixtures.setTheme }),
}));
vi.mock('./components/SuperAdminPanel', () => ({ SuperAdminPanel: () => <div>Painel administrativo</div> }));
vi.mock('./components/MerchantPanel', () => ({ MerchantPanel: () => <div>Painel da loja</div> }));
vi.mock('./components/GoogleCalendarReturn', () => ({ GoogleCalendarReturn: () => null }));

it('keeps the user menu available while the admin sidebar is collapsed', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><PrivateApp /></MemoryRouter>));

  const toggle = container.querySelector<HTMLButtonElement>('[aria-label="Recolher menu de navegação"]');
  const userMenu = container.querySelector<HTMLButtonElement>('[aria-label="Abrir menu do usuário"]');
  expect(userMenu?.closest('header')).toBeTruthy();
  await act(async () => toggle?.click());
  expect(container.querySelector<HTMLElement>('#admin-navigation')?.hidden).toBe(true);
  expect(toggle?.getAttribute('aria-expanded')).toBe('false');
  expect(userMenu?.isConnected).toBe(true);

  await act(async () => userMenu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(document.body.textContent).toContain('Loja teste');
  expect(document.body.textContent).toContain('Tema');
  const store = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.includes('Loja teste'));
  await act(async () => store?.click());
  expect(fixtures.setProfile).toHaveBeenCalledWith('loja-teste');

  await act(async () => userMenu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  const dark = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.trim() === 'Escuro');
  await act(async () => dark?.click());
  expect(fixtures.setTheme).toHaveBeenCalledWith('dark');

  vi.stubGlobal('innerWidth', 375);
  vi.stubGlobal('scrollY', 300);
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  await act(async () => toggle?.click());
  expect(scroll).toHaveBeenCalledWith({ top: 0 });
  scroll.mockRestore();
  vi.unstubAllGlobals();
  expect(container.querySelector<HTMLElement>('#admin-navigation')?.hidden).toBe(false);
  expect(toggle?.getAttribute('aria-expanded')).toBe('true');
  await act(async () => root.unmount());
  container.remove();
});
