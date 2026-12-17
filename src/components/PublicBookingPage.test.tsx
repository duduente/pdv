// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { PublicBookingPage } from './PublicBookingPage';
import type { PublicBookingData } from '@/lib/publicStore';

const fixtures = vi.hoisted(() => ({ create: vi.fn(), error: vi.fn(), success: vi.fn() }));
vi.mock('@/lib/publicStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/publicStore')>()),
  createPublicAppointment: fixtures.create,
}));
vi.mock('sonner', () => ({ toast: { success: fixtures.success, error: fixtures.error } }));

const data: PublicBookingData = {
  establishment: { id: 'store', slug: 'teste', name: 'Teste', whatsapp: '5511999990000', theme: { name: '', logo: '', accentColor: '#000' } },
  services: [{ id: 'service', name: 'Corte teste', price: 10, duration: 30 }],
  professionals: [{ id: 'pro', name: 'Ana', role: 'Barbeira' }],
  workingHours: ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
    .map((day) => ({ day, enabled: true, start: '09:00', end: '10:00' })),
  slotIntervalMinutes: 30,
  slotMode: 'per-appointment',
  busySlots: [],
};

afterEach(() => {
  fixtures.create.mockReset();
  fixtures.error.mockReset();
  fixtures.success.mockReset();
});

async function click(container: HTMLElement, label: string) {
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
  if (!button) throw new Error(`Botão não encontrado: ${label}`);
  await act(async () => { button.click(); });
}

async function openConfirmation(onDataChanged = vi.fn(), pageData = data) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<PublicBookingPage slug="teste" data={pageData} onDataChanged={onDataChanged} />); });
  const service = [...container.querySelectorAll('p')].find((item) => item.textContent === 'Corte teste');
  if (!service) throw new Error('Serviço não encontrado');
  await act(async () => { service.click(); });
  await click(container, 'Continuar');
  await click(container, 'Ana');
  // The first enabled day after today: today's slots may already be in the past.
  const dateButton = [...container.querySelectorAll('button')].filter((item) => item.querySelectorAll('span').length === 3)[1];
  if (!dateButton) throw new Error('Data não encontrada');
  await act(async () => { dateButton.click(); });
  await click(container, '09:00');
  await click(container, 'Continuar');
  for (const [id, value] of [['name', 'Cliente'], ['whatsapp', '11999999999']]) {
    const input = container.querySelector<HTMLInputElement>(`#${id}`);
    if (!input) throw new Error(`Campo não encontrado: ${id}`);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  await click(container, 'Continuar');
  return { container, cleanup: async () => { await act(async () => root.unmount()); container.remove(); } };
}

it('allows service selection using a labelled button and exposes its selected state', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<PublicBookingPage slug="teste" data={data} onDataChanged={vi.fn()} />));
  const service = [...container.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('Corte teste'));
  expect(service?.getAttribute('aria-pressed')).toBe('false');
  expect([...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Continuar')?.disabled).toBe(true);
  await act(async () => service?.click());
  expect(service?.getAttribute('aria-pressed')).toBe('true');
  expect([...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Continuar')?.disabled).toBe(false);
  await act(async () => root.unmount());
  container.remove();
});

it('sends the booking through the public function and prevents duplicate submission', async () => {
  let resolve!: (value: unknown) => void;
  fixtures.create.mockReturnValue(new Promise((done) => { resolve = done; }));
  const onDataChanged = vi.fn();
  const { container, cleanup } = await openConfirmation(onDataChanged);
  await click(container, 'Confirmar Agendamento');
  expect(container.textContent).toContain('Confirmando...');
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.includes('Confirmando'));
  expect(button?.disabled).toBe(true);
  expect(fixtures.create).toHaveBeenCalledOnce();
  expect(fixtures.create).toHaveBeenCalledWith('teste', expect.objectContaining({
    serviceId: 'service', professionalId: 'pro', time: '09:00', clientName: 'Cliente', whatsapp: '11999999999',
  }));
  await act(async () => { resolve({ status: 'ok', appointment: {} }); });
  expect(container.textContent).toContain('Agendamento Confirmado!');
  expect(container.textContent).not.toContain('Voltar ao painel');
  expect(onDataChanged).toHaveBeenCalledOnce();
  await cleanup();
});

it('returns to the time step when the slot was taken in the meantime', async () => {
  fixtures.create.mockResolvedValue({ status: 'slot_unavailable' });
  const onDataChanged = vi.fn();
  const { container, cleanup } = await openConfirmation(onDataChanged);
  await click(container, 'Confirmar Agendamento');
  expect(container.textContent).not.toContain('Agendamento Confirmado!');
  expect(container.textContent).toContain('Escolha dia e horário');
  expect(fixtures.error).toHaveBeenCalledWith(expect.stringContaining('acabou de ser reservado'));
  expect(onDataChanged).toHaveBeenCalledOnce();
  await cleanup();
});

it('shows the network error without confirming', async () => {
  const { PublicStoreError } = await import('@/lib/publicStore');
  fixtures.create.mockRejectedValue(new PublicStoreError('sem conexão'));
  const { container, cleanup } = await openConfirmation();
  await click(container, 'Confirmar Agendamento');
  expect(container.textContent).not.toContain('Agendamento Confirmado!');
  expect(fixtures.error).toHaveBeenCalledWith(expect.stringContaining('sem conexão'));
  await cleanup();
});

it('marks busy slots as unavailable without exposing who booked them', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const date = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<PublicBookingPage slug="teste" onDataChanged={vi.fn()} data={{ ...data, busySlots: [{ date, time: '09:00', durationMinutes: 30 }] }} />);
  });
  const service = [...container.querySelectorAll('p')].find((item) => item.textContent === 'Corte teste');
  await act(async () => { service?.click(); });
  await click(container, 'Continuar');
  const dateButton = [...container.querySelectorAll('button')].filter((item) => item.querySelectorAll('span').length === 3)[1];
  await act(async () => { dateButton.click(); });
  const busy = [...container.querySelectorAll('button')].find((item) => item.textContent === '09:00');
  const free = [...container.querySelectorAll('button')].find((item) => item.textContent === '09:30');
  expect(busy?.disabled).toBe(true);
  expect(free?.disabled).toBe(false);
  await act(async () => root.unmount());
  container.remove();
});

it('explains the daily limit without reloading the page or confirming', async () => {
  fixtures.create.mockResolvedValue({ status: 'rate_limited' });
  const onDataChanged = vi.fn();
  const { container, cleanup } = await openConfirmation(onDataChanged);
  await click(container, 'Confirmar Agendamento');
  expect(container.textContent).not.toContain('Agendamento Confirmado!');
  expect(fixtures.error).toHaveBeenCalledWith(expect.stringContaining('limite de agendamentos online de hoje'), { duration: 10000 });
  expect(onDataChanged).not.toHaveBeenCalled();
  await cleanup();
});
