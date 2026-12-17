// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { InventoryModule } from './InventoryModule';

const fixtures = vi.hoisted(() => ({
  products: [] as { id: string; name: string; category: string; price: number; stock: number; unit: string }[],
  setProducts: vi.fn(),
}));

const movements = Array.from({ length: 15 }, (_, index) => ({
  id: `movement-${index}`,
  productName: `Produto histórico ${index}`,
  type: 'restock',
  quantity: 1,
  unit: 'un',
  createdAt: `2026-03-15T12:${String(index).padStart(2, '0')}:00Z`,
}));

vi.mock('@/store', () => ({ useApp: () => ({ selectedEstablishment: { id: 'store', slug: 'test' } }) }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { isDemo: true } }) }));
vi.mock('@/i18n', () => ({ useLanguage: () => ({ t: (value: string) => value, language: 'pt-BR' }) }));
vi.mock('@/hooks/usePersistentState', () => ({
  PERSISTENT_STATE_ERROR_EVENT: 'app:persistent-state-error',
  syncPersistentState: vi.fn(),
  usePersistentState: (key: string, initial: unknown) => [
    key === 'inventory-movements:store' ? movements : key === 'inventory:store' ? fixtures.products : initial,
    key === 'inventory:store' ? fixtures.setProducts : vi.fn(),
    true,
    { key, value: initial },
  ],
}));

it('keeps stock adjustments available from the responsive product listing', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  fixtures.products = [{ id: 'p', name: 'Produto teste', category: 'Geral', price: 10, stock: 5, unit: 'un' }];
  fixtures.setProducts.mockClear();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<InventoryModule />));
  const add = container.querySelector<HTMLButtonElement>('[aria-label="Adicionar estoque para Produto teste"]');
  expect(add).toBeTruthy();
  await act(async () => add?.click());
  expect(fixtures.setProducts).toHaveBeenCalledWith([expect.objectContaining({ id: 'p', stock: 6 })]);
  expect(container.querySelector('[aria-label="Registrar saída de estoque para Produto teste"]')).toBeTruthy();
  await act(async () => root.unmount());
  container.remove();
  fixtures.products = [];
});

it('allows navigating to older inventory movements and changing the page size', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<InventoryModule />));
  expect(container.textContent).toContain('1–10 de 15');
  expect(container.textContent).toContain('Produto histórico 14');
  expect(container.textContent).not.toContain('Produto histórico 0');
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Próxima página"]')!.click());
  expect(container.textContent).toContain('11–15 de 15');
  expect(container.textContent).toContain('Produto histórico 0');
  const pageSize = container.querySelector<HTMLSelectElement>('[aria-label="Itens por página"]')!;
  await act(async () => {
    pageSize.value = '25';
    pageSize.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(container.textContent).toContain('1–15 de 15');
  expect(container.textContent).toContain('Produto histórico 14');
  expect(container.textContent).toContain('Produto histórico 0');
  await act(async () => root.unmount());
  container.remove();
});
