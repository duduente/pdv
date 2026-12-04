// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { GoogleCalendarReturn } from './GoogleCalendarReturn';

const notices = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: notices }));

it.each([
  ['connected', 'success', 'Conta Google conectada'],
  ['denied', 'error', 'Autorização do Google Agenda cancelada'],
  ['unexpected', 'error', 'Não foi possível confirmar'],
] as const)('reports the %s OAuth return and removes only its query parameter', async (result, method, message) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  notices.success.mockClear();
  notices.error.mockClear();
  window.history.replaceState({ existing: true }, '', `/?other=value&google_calendar=${result}#section`);
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<GoogleCalendarReturn />));
  expect(notices[method]).toHaveBeenCalledWith(expect.stringContaining(message));
  expect(window.location.search).toBe('?other=value');
  expect(window.location.hash).toBe('#section');
  expect(window.history.state).toEqual({ existing: true });
  await act(async () => root.unmount());
  window.history.replaceState(null, '', '/');
});
