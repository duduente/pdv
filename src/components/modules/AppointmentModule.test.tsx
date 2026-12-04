// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AppointmentModule, AppointmentSettings } from './AppointmentModule';

const fixtures = vi.hoisted(() => ({
  rpc: vi.fn(), sync: vi.fn(), commit: vi.fn(), set: vi.fn(), errors: vi.fn(), remote: false, keys: [] as string[],
  records: {} as Record<string, unknown>, calendarQuery: vi.fn(), calendarSync: vi.fn(), calendarStart: vi.fn(),
}));
vi.mock('@/store', () => ({
  useApp: () => ({ selectedEstablishment: { id: 'store', slug: 'test' }, viewPublicPage: vi.fn() }),
}));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { isDemo: !fixtures.remote } }) }));
vi.mock('@/lib/supabase', () => ({
  supabase: { rpc: fixtures.rpc, from: () => ({ select: () => ({ eq: fixtures.calendarQuery }) }) },
}));
vi.mock('@/lib/atomicEmployeeRecords', () => ({ commitEmployeeRecords: fixtures.commit }));
vi.mock('@/lib/googleCalendar', () => ({
  queueCalendarSync: (appointment: object) => ({ ...appointment, googleCalendarPendingRevision: 'revision' }),
  syncCalendarAppointment: fixtures.calendarSync,
  startGoogleCalendarConnection: fixtures.calendarStart,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: fixtures.errors } }));
vi.mock('@/hooks/usePersistentState', () => ({
  PERSISTENT_STATE_SAVED_EVENT: 'app:persistent-state-saved',
  syncPersistentState: fixtures.sync,
  usePersistentState: (key: string, initial: unknown) => {
    fixtures.keys.push(key);
    const value = fixtures.records[key] ?? initial;
    return [value, fixtures.set, true, { key, value, exists: true }];
  },
}));

it('keeps the calendar in appointments and moves its configuration to settings', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AppointmentModule />));
  expect(container.textContent).toContain('Configurações da loja');
  expect(container.textContent).not.toContain('Dias e Horários de Funcionamento');
  expect(container.querySelector('[aria-label="Configurações de agendamento"]')).toBeNull();
  await act(async () => root.render(<AppointmentSettings />));
  expect(container.textContent).toContain('Dias e Horários de Funcionamento');
  const services = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent === 'Serviços');
  await act(async () => services?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
  expect(container.textContent).toContain('Cadastrar Novo Serviço');
  const professionals = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent === 'Profissionais');
  await act(async () => professionals?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
  expect(container.textContent).toContain('Adicionar Profissional');
  await act(async () => root.unmount());
  container.remove();
});

async function fillNewAppointment(container: HTMLElement, time = '10:00') {
  const open = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Novo agendamento'));
  if (!open) throw new Error('Botão de agendamento não encontrado');
  await act(async () => { open.click(); });
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
  if (!dialog) throw new Error('Formulário de agendamento não encontrado');
  const setField = async (label: string, value: string) => {
    const field = [...dialog.querySelectorAll('label')].find((item) => item.textContent?.trim().startsWith(label))
      ?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select');
    if (!field) throw new Error(`Campo não encontrado: ${label}`);
    await act(async () => {
      const prototype = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, value);
      field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
  };
  await setField('Cliente', ' Cliente ');
  await setField('Serviço', 'Corte');
  await setField('Profissional', 'Ana');
  await setField('Horário', time);
  return dialog;
}

function setupAppointmentRecords() {
  fixtures.records = {
    'appointments:store': [],
    'services:store': [{ id: 's', name: 'Corte', duration: 30, price: 20 }],
    'professionals:store': [{ id: 'p', name: 'Ana', role: 'Barbeira' }],
    'appointment-slot-mode:store': 'per-professional',
  };
  fixtures.commit.mockReset();
  fixtures.set.mockReset();
  fixtures.sync.mockReset();
  fixtures.errors.mockReset();
  fixtures.calendarQuery.mockResolvedValue({ data: [], error: null });
  fixtures.calendarSync.mockReset().mockResolvedValue({ outcome: 'synchronized' });
  fixtures.calendarStart.mockReset();
}

it('starts the connection once for the current store and reports errors', async () => {
  setupAppointmentRecords();
  fixtures.remote = true;
  let reject!: (error: Error) => void;
  fixtures.calendarStart.mockReturnValue(new Promise<string>((_, fail) => { reject = fail; }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AppointmentModule />));
  const connect = [...container.querySelectorAll('button')].find((item) => item.textContent?.includes('Conectar Google Agenda'));
  expect(connect).toBeTruthy();
  await act(async () => { connect?.click(); connect?.click(); });
  expect(fixtures.calendarStart).toHaveBeenCalledOnce();
  expect(fixtures.calendarStart).toHaveBeenCalledWith('store');
  expect(connect?.disabled).toBe(true);
  await act(async () => { reject(new Error('Funcionário não vinculado')); });
  expect(fixtures.errors).toHaveBeenCalledWith('Funcionário não vinculado');
  expect(connect?.disabled).toBe(false);
  await act(async () => root.unmount());
  container.remove();
  fixtures.remote = false;
  fixtures.records = {};
});

it('creates an appointment only after the remote transaction succeeds', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setupAppointmentRecords();
  fixtures.remote = true;
  let resolve!: () => void;
  fixtures.commit.mockReturnValue(new Promise<void>((done) => { resolve = done; }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AppointmentModule />));
  const dialog = await fillNewAppointment(container);
  const save = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Criar agendamento');
  await act(async () => { save?.click(); });
  expect(fixtures.commit).toHaveBeenCalledOnce();
  expect(fixtures.commit).toHaveBeenCalledWith('store', [expect.objectContaining({
    value: [expect.objectContaining({ clientName: 'Cliente', service: 'Corte', professional: 'Ana', durationMinutes: 30, paymentStatus: 'unpaid', googleCalendarPendingRevision: 'revision' })],
  })]);
  expect(dialog.textContent).toContain('Salvando...');
  expect(fixtures.sync).not.toHaveBeenCalled();
  expect(fixtures.calendarSync).not.toHaveBeenCalled();
  await act(async () => { resolve(); });
  expect(fixtures.sync).toHaveBeenCalledOnce();
  expect(fixtures.calendarSync).toHaveBeenCalledWith('store', expect.objectContaining({ googleCalendarPendingRevision: 'revision' }));
  await act(async () => root.unmount());
  container.remove();
  fixtures.remote = false;
  fixtures.records = {};
});

it('keeps the form open when the remote write fails', async () => {
  setupAppointmentRecords();
  fixtures.remote = true;
  fixtures.commit.mockRejectedValue(new Error('conflito'));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AppointmentModule />));
  const dialog = await fillNewAppointment(container);
  const save = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Criar agendamento');
  await act(async () => { save?.click(); });
  expect(fixtures.errors).toHaveBeenCalledWith(expect.stringContaining('conflito'));
  expect(fixtures.sync).not.toHaveBeenCalled();
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => root.unmount());
  container.remove();
  fixtures.remote = false;
  fixtures.records = {};
});

it('keeps a failed synchronization pending and permits a retry', async () => {
  setupAppointmentRecords();
  fixtures.remote = true;
  const today = new Date();
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  fixtures.records['appointments:store'] = [{
    id: 'a', clientName: 'Cliente', service: 'Corte', professional: 'Ana', date,
    time: '10:00', whatsapp: '', status: 'confirmed', googleCalendarPendingRevision: 'revision',
  }];
  fixtures.calendarSync.mockRejectedValue(new Error('Falha de rede'));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AppointmentModule />));
  expect(container.textContent).toContain('Google Agenda — sincronização pendente.');
  const retry = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Tentar sincronizar novamente'));
  await act(async () => { retry?.click(); });
  expect(fixtures.calendarSync).toHaveBeenCalledWith('store', expect.objectContaining({ id: 'a' }));
  expect(fixtures.errors).toHaveBeenCalledWith('Falha de rede');
  expect(container.textContent).toContain('Google Agenda — sincronização pendente.');
  await act(async () => root.unmount());
  container.remove();
  fixtures.remote = false;
  fixtures.records = {};
});

it('persists a cancellation before triggering Google synchronization', async () => {
  setupAppointmentRecords();
  fixtures.remote = true;
  const today = new Date();
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  fixtures.records['appointments:store'] = [{
    id: 'a', clientName: 'Cliente', service: 'Corte', professional: 'Ana', date,
    time: '10:00', whatsapp: '', status: 'confirmed',
  }];
  let resolve!: () => void;
  fixtures.commit.mockReturnValue(new Promise<void>((done) => { resolve = done; }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AppointmentModule />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Editar agendamento de Cliente"]')?.click());
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
  const status = [...(dialog?.querySelectorAll('label') ?? [])]
    .find((label) => label.textContent?.trim().startsWith('Status'))?.querySelector('select');
  if (!status || !dialog) throw new Error('Status não encontrado');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(status, 'cancelled');
    status.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const save = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.includes('Salvar alterações'));
  await act(async () => { save?.click(); });
  expect(fixtures.commit).toHaveBeenCalledWith('store', [expect.objectContaining({
    value: [expect.objectContaining({ status: 'cancelled', googleCalendarPendingRevision: 'revision' })],
  })]);
  expect(fixtures.calendarSync).not.toHaveBeenCalled();
  await act(async () => { resolve(); });
  expect(fixtures.calendarSync).toHaveBeenCalledWith('store', expect.objectContaining({ status: 'cancelled' }));
  await act(async () => root.unmount());
  container.remove();
  fixtures.remote = false;
  fixtures.records = {};
});

it('blocks overlapping appointments for the same professional', async () => {
  setupAppointmentRecords();
  const today = new Date();
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  fixtures.records['appointments:store'] = [{
    id: 'existing', clientName: 'Outro', service: 'Corte', professional: 'Ana', date,
    time: '10:00', durationMinutes: 30, whatsapp: '', status: 'confirmed',
  }];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AppointmentModule />));
  const dialog = await fillNewAppointment(container, '10:15');
  const save = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Criar agendamento');
  await act(async () => { save?.click(); });
  expect(fixtures.errors).toHaveBeenCalledWith(expect.stringContaining('neste intervalo'));
  expect(fixtures.set).not.toHaveBeenCalled();
  expect(fixtures.commit).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  container.remove();
  fixtures.records = {};
});

it('allows a new local appointment immediately after an existing one ends', async () => {
  setupAppointmentRecords();
  const today = new Date();
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  fixtures.records['appointments:store'] = [{
    id: 'existing', clientName: 'Outro', service: 'Corte', professional: 'Ana', date,
    time: '10:00', durationMinutes: 30, whatsapp: '', status: 'confirmed',
  }];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AppointmentModule />));
  const dialog = await fillNewAppointment(container, '10:30');
  const save = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Criar agendamento');
  await act(async () => { save?.click(); });
  expect(fixtures.set).toHaveBeenCalledWith(expect.arrayContaining([
    expect.objectContaining({ clientName: 'Cliente', time: '10:30', durationMinutes: 30 }),
  ]));
  expect(fixtures.errors).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  container.remove();
  fixtures.records = {};
});

it('creates a professional through the restricted server function without loading financial records', async () => {
  fixtures.remote = true;
  fixtures.keys = [];
  fixtures.rpc.mockResolvedValue({ data: [{ id: 'new', name: 'Carlos', role: 'Barbeiro' }], error: null });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AppointmentSettings />));
  const tab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent === 'Profissionais');
  await act(async () => tab?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
  const input = container.querySelector<HTMLInputElement>('input[placeholder="Ex: João Silva"]');
  if (!input) throw new Error('Campo de nome não encontrado');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'Carlos');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const add = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Adicionar');
  await act(async () => { add?.click(); });
  expect(fixtures.rpc).toHaveBeenCalledWith('create_appointment_professional', {
    target_tenant: 'store', staff_name: 'Carlos', staff_role: '',
  });
  expect(fixtures.sync).toHaveBeenCalledWith('professionals:store', [{ id: 'new', name: 'Carlos', role: 'Barbeiro' }]);
  expect(fixtures.keys).not.toContain('store-finances:store');
  expect(fixtures.keys).not.toContain('employee-roster:store');
  await act(async () => root.unmount());
  container.remove();
  fixtures.remote = false;
});

it('reports server failure without updating the professional list', async () => {
  fixtures.remote = true;
  fixtures.sync.mockClear();
  fixtures.errors.mockClear();
  fixtures.rpc.mockResolvedValue({ data: null, error: { message: 'Acesso negado' } });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AppointmentSettings />));
  const tab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent === 'Profissionais');
  await act(async () => tab?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })));
  const input = container.querySelector<HTMLInputElement>('input[placeholder="Ex: João Silva"]');
  if (!input) throw new Error('Campo de nome não encontrado');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'Carlos');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const add = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Adicionar');
  await act(async () => { add?.click(); });
  expect(fixtures.errors).toHaveBeenCalledWith('Acesso negado');
  expect(fixtures.sync).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  container.remove();
  fixtures.remote = false;
});

it('shows staff and calendar review reasons without changing the appointment', async () => {
  fixtures.remote = true;
  const today = new Date();
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  fixtures.records['appointments:store'] = [{
    id: 'a', clientName: 'Cliente', service: 'Corte', professional: 'Ana', date,
    time: '10:00', whatsapp: '', paymentStatus: 'paid',
  }];
  fixtures.calendarQuery.mockResolvedValue({
    data: [{
      appointment_id: 'a', staff_user_id: null, professional_name: 'Ana',
      staff_review_reason: 'staff_ambiguous', sync_review_reason: 'paid',
    }],
    error: null,
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AppointmentModule />));
  expect(container.textContent).toContain('Há mais de um funcionário ativo com esse nome');
  expect(container.textContent).toContain('Alteração no Google Agenda em atendimento pago');
  expect(container.textContent).toContain('10:00');
  await act(async () => root.unmount());
  container.remove();
  fixtures.records = {};
  fixtures.remote = false;
});

it('does not query Google reviews in demo mode', async () => {
  fixtures.remote = false;
  fixtures.calendarQuery.mockClear();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AppointmentModule />));
  expect(fixtures.calendarQuery).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  container.remove();
  fixtures.remote = false;
});
