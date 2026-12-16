// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { PublicMenuPage } from './PublicMenuPage';
import type { PublicMenuData } from '@/lib/publicStore';

const fixtures = vi.hoisted(() => ({
  create: vi.fn(), error: vi.fn(), success: vi.fn(), warning: vi.fn(),
  confirmPayment: null as null | ((splits: unknown[]) => Promise<boolean>),
}));
vi.mock('@/lib/publicStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/publicStore')>()),
  createPublicOrder: fixtures.create,
}));
vi.mock('sonner', () => ({ toast: { success: fixtures.success, error: fixtures.error, warning: fixtures.warning } }));
vi.mock('@/lib/brazil', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/brazil')>()),
  lookupPostalAddress: vi.fn().mockResolvedValue('Rua A'),
}));
// The payment dialog is tested on its own: here it confirms the total in Pix.
vi.mock('@/components/modules/PaymentDialog', () => ({
  PaymentDialog: ({ open, total, onConfirm }: { open: boolean; total: number; onConfirm: (splits: unknown[]) => Promise<boolean> }) => {
    fixtures.confirmPayment = onConfirm;
    return open ? <button type="button" onClick={() => void onConfirm([{ method: 'pix', amount: total }])}>Pagar {total}</button> : null;
  },
}));

const data: PublicMenuData = {
  establishment: { id: 'store', slug: 'burger', name: 'Burger', whatsapp: '5511999990000', theme: { name: '', logo: '', accentColor: '#000' } },
  menuItems: [{ id: 'item-1', name: 'X-Burger', description: '', price: 20, category: 'Lanches', image: '' }],
  menuCategories: [{ id: 'c1', name: 'Lanches' }],
  deliverySettings: { deliveryFee: 5 },
};

afterEach(() => {
  fixtures.create.mockReset();
  fixtures.error.mockReset();
  fixtures.success.mockReset();
  fixtures.warning.mockReset();
  vi.restoreAllMocks();
});

async function click(container: HTMLElement, label: string) {
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim().startsWith(label));
  if (!button) throw new Error(`Botão não encontrado: ${label}`);
  await act(async () => { button.click(); });
}

async function fill(container: HTMLElement, autoComplete: string | null, value: string, index = 0) {
  const inputs = [...container.querySelectorAll<HTMLInputElement>('input')]
    .filter((input) => (autoComplete ? input.autocomplete === autoComplete : !input.autocomplete));
  const input = inputs[index];
  if (!input) throw new Error(`Campo não encontrado: ${autoComplete}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function checkout(onDataChanged = vi.fn()) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = async (pageData: PublicMenuData) => {
    await act(async () => { root.render(<PublicMenuPage slug="burger" data={pageData} onDataChanged={onDataChanged} />); });
  };
  await render(data);
  await click(container, 'Adicionar');
  await click(container, '1 item na sacola');
  await click(container, 'Finalizar Pedido');
  await fill(container, 'name', 'Carlos');
  await fill(container, 'tel', '11 96666-3333');
  await fill(container, 'street-address', 'Rua A, 100');
  await fill(container, null, '12345678909');
  await click(container, 'Informar pagamento');
  return { container, render, cleanup: async () => { await act(async () => root.unmount()); container.remove(); } };
}

it('sends the order with ids and quantities only, and links the tracking page', async () => {
  const whatsappWindow = { location: { href: '' }, close: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue(whatsappWindow as unknown as Window);
  fixtures.create.mockResolvedValue({
    status: 'ok',
    order: {
      id: 'o1', trackingToken: '0f8fad5b-d9cb-469f-a165-70867728950e',
      items: [{ productId: 'item-1', name: 'X-Burger', price: 20, quantity: 1 }],
      subtotal: 20, deliveryFee: 5, total: 25, paymentSplits: [{ method: 'pix', amount: 25 }],
    },
  });
  const { container, cleanup } = await checkout();
  await click(container, 'Pagar 25');
  expect(fixtures.create).toHaveBeenCalledWith('burger', expect.objectContaining({
    items: [{ productId: 'item-1', quantity: 1 }],
    customerName: 'Carlos', document: '12345678909', paymentSplits: [{ method: 'pix', amount: 25 }],
  }));
  expect(JSON.stringify(fixtures.create.mock.calls[0][1].items)).not.toContain('price');
  expect(container.textContent).toContain('Pedido enviado!');
  const tracking = container.querySelector<HTMLAnchorElement>('a[target="_blank"]');
  expect(tracking?.href).toBe(`${window.location.origin}/acompanhar/0f8fad5b-d9cb-469f-a165-70867728950e`);
  expect(decodeURIComponent(whatsappWindow.location.href)).toContain('/acompanhar/0f8fad5b');
  await cleanup();
});

it('asks to review the payment when the menu prices changed', async () => {
  const whatsappWindow = { location: { href: '' }, close: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue(whatsappWindow as unknown as Window);
  fixtures.create.mockResolvedValue({ status: 'total_mismatch', total: 30 });
  const onDataChanged = vi.fn();
  const { container, cleanup } = await checkout(onDataChanged);
  await click(container, 'Pagar 25');
  expect(whatsappWindow.close).toHaveBeenCalled();
  expect(container.textContent).not.toContain('Pedido enviado!');
  expect(fixtures.error).toHaveBeenCalledWith(expect.stringContaining('preços do cardápio foram atualizados'));
  expect(onDataChanged).toHaveBeenCalledOnce();
  await cleanup();
});

it('retries with the reloaded menu price after a total mismatch', async () => {
  const whatsappWindow = { location: { href: '' }, close: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue(whatsappWindow as unknown as Window);
  fixtures.create
    .mockResolvedValueOnce({ status: 'total_mismatch', total: 30 })
    .mockImplementationOnce(async (_slug: string, input: { paymentSplits: { method: string; amount: number }[] }) => ({
      status: 'ok',
      order: {
        id: 'o1', trackingToken: '0f8fad5b-d9cb-469f-a165-70867728950e',
        items: [{ productId: 'item-1', name: 'X-Burger', price: 25, quantity: 1 }],
        subtotal: 25, deliveryFee: 5, total: 30, paymentSplits: input.paymentSplits,
      },
    }));
  const onDataChanged = vi.fn();
  const { container, render, cleanup } = await checkout(onDataChanged);
  await click(container, 'Pagar 25');
  expect(onDataChanged).toHaveBeenCalledOnce();

  // The page reloads the menu with the new price: the bag and the total follow it.
  await render({ ...data, menuItems: [{ ...data.menuItems[0], price: 25 }] });
  await click(container, 'Pagar 30');
  expect(fixtures.create).toHaveBeenCalledTimes(2);
  expect(fixtures.create.mock.calls[1][1]).toMatchObject({
    items: [{ productId: 'item-1', quantity: 1 }], paymentSplits: [{ method: 'pix', amount: 30 }],
  });
  expect(container.textContent).toContain('Pedido enviado!');
  await cleanup();
});

it('removes items that left the menu from the bag, with a notice', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const twoItems: PublicMenuData = {
    ...data,
    menuItems: [...data.menuItems, { id: 'item-2', name: 'Refri', description: '', price: 6, category: 'Lanches', image: '' }],
  };
  await act(async () => { root.render(<PublicMenuPage slug="burger" data={twoItems} onDataChanged={vi.fn()} />); });
  const addButtons = [...container.querySelectorAll('button')].filter((item) => item.textContent?.trim() === 'Adicionar');
  await act(async () => { addButtons[0].click(); });
  await act(async () => { addButtons[1].click(); });
  expect(container.textContent).toContain('2 itens na sacola');

  await act(async () => { root.render(<PublicMenuPage slug="burger" data={data} onDataChanged={vi.fn()} />); });
  expect(fixtures.warning).toHaveBeenCalledOnce();
  expect(fixtures.warning).toHaveBeenCalledWith(expect.stringContaining('saiu do cardápio'), { id: 'public-menu-removed-items' });
  expect(container.textContent).toContain('1 item na sacola');
  await click(container, '1 item na sacola');
  expect(container.textContent).not.toContain('Refri');
  expect(container.textContent).toContain('X-Burger');
  await act(async () => root.unmount());
  container.remove();
});

it('explains the daily order limit without reloading the menu', async () => {
  const whatsappWindow = { location: { href: '' }, close: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue(whatsappWindow as unknown as Window);
  fixtures.create.mockResolvedValue({ status: 'rate_limited' });
  const onDataChanged = vi.fn();
  const { container, cleanup } = await checkout(onDataChanged);
  await click(container, 'Pagar 25');
  expect(whatsappWindow.close).toHaveBeenCalled();
  expect(container.textContent).not.toContain('Pedido enviado!');
  expect(fixtures.error).toHaveBeenCalledWith(expect.stringContaining('limite de pedidos online de hoje'), { duration: 10000 });
  expect(onDataChanged).not.toHaveBeenCalled();
  await cleanup();
});

it('requires a CPF or CNPJ with a valid length before payment', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<PublicMenuPage slug="burger" data={data} onDataChanged={vi.fn()} />); });
  await click(container, 'Adicionar');
  await click(container, '1 item na sacola');
  await click(container, 'Finalizar Pedido');
  await fill(container, 'name', 'Carlos');
  await fill(container, 'tel', '11 96666-3333');
  await fill(container, 'street-address', 'Rua A, 100');
  await fill(container, null, '1234');
  await click(container, 'Informar pagamento');
  expect(fixtures.error).toHaveBeenCalledWith(expect.stringContaining('CPF (11 dígitos)'));
  expect(container.textContent).not.toContain('Pagar');
  await act(async () => root.unmount());
  container.remove();
});

it('closes the checkout and refuses to send when every item left the menu', async () => {
  const open = vi.spyOn(window, 'open');
  const { container, render, cleanup } = await checkout();
  expect(container.textContent).toContain('Pagar 25');

  await render({ ...data, menuItems: [] });
  expect(fixtures.warning).toHaveBeenCalledOnce();
  expect(container.textContent).not.toContain('Pagar');
  expect(container.textContent).not.toContain('Confirmar Pedido');
  expect(container.textContent).not.toContain('na sacola');

  // Even if a stale payment confirmation arrives, nothing is sent.
  let sent: boolean | undefined;
  await act(async () => { sent = await fixtures.confirmPayment?.([{ method: 'pix', amount: 25 }]); });
  expect(sent).toBe(false);
  expect(fixtures.create).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  expect(fixtures.error).toHaveBeenCalledWith('Sacola vazia');
  await cleanup();
});
