// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Establishment } from '@/types';

const rpc = vi.hoisted(() => ({ client: null as null | { rpc: ReturnType<typeof vi.fn> } }));
vi.mock('@/lib/supabase', () => ({ get supabase() { return rpc.client; } }));

const {
  bookingSlots, createPublicAppointment, createPublicOrder, isSlotTaken, loadPublicBooking, loadPublicMenu, PublicStoreError,
} = await import('./publicStore');

const store = (overrides: Partial<Establishment>): Establishment => ({
  id: 'store-1', slug: 'loja', name: 'Loja', owner: '', email: '', plan: '', monthlyRevenue: 0, status: 'active',
  modules: { agendamento: true, cardapio: true, pdv: false, estoque: false, comandas: false, delivery: true, finance: false, employees: false },
  theme: { name: '', logo: '', accentColor: '#000' }, whatsapp: '', ...overrides,
});

beforeEach(() => {
  rpc.client = null;
  window.localStorage.clear();
});

describe('slot rules', () => {
  const day = { day: 'Segunda', enabled: true, start: '09:00', end: '10:30' };

  it('creates start times from opening to closing and hides past times of today', () => {
    expect(bookingSlots(day, '2026-12-14', 30, new Date(2026, 11, 10, 12))).toEqual(['09:00', '09:30', '10:00']);
    expect(bookingSlots(day, '2026-12-10', 30, new Date(2026, 11, 10, 9, 30))).toEqual(['10:00']);
    expect(bookingSlots({ ...day, enabled: false }, '2026-12-14', 30)).toEqual([]);
  });

  it('blocks the same start time in per-appointment mode', () => {
    const busy = [{ date: '2026-12-14', time: '09:00', durationMinutes: 60, professional: 'Ana' }];
    expect(isSlotTaken(busy, 'per-appointment', '2026-12-14', '09:00', 'Bia', 30)).toBe(true);
    expect(isSlotTaken(busy, 'per-appointment', '2026-12-14', '09:30', 'Bia', 30)).toBe(false);
  });

  it('blocks overlaps of the same professional in per-professional mode', () => {
    const busy = [{ date: '2026-12-14', time: '09:00', durationMinutes: 60, professional: 'Ana' }];
    expect(isSlotTaken(busy, 'per-professional', '2026-12-14', '09:30', 'Ana', 30)).toBe(true);
    expect(isSlotTaken(busy, 'per-professional', '2026-12-14', '09:30', 'Bia', 30)).toBe(false);
    expect(isSlotTaken(busy, 'per-professional', '2026-12-14', '10:00', 'Ana', 30)).toBe(false);
    expect(isSlotTaken(busy, 'per-professional', '2026-12-14', '09:30', undefined, 30)).toBe(true);
    expect(isSlotTaken(busy, 'per-professional', '2026-12-14', '11:00', 'Ana', undefined)).toBe(true);
  });
});

describe('Supabase mode', () => {
  it('calls the public functions and maps unavailable stores', async () => {
    rpc.client = { rpc: vi.fn().mockResolvedValue({ data: { status: 'inactive' }, error: null }) };
    await expect(loadPublicBooking('loja')).resolves.toEqual({ status: 'inactive' });
    expect(rpc.client.rpc).toHaveBeenCalledWith('get_public_booking', { p_slug: 'loja' });

    rpc.client.rpc.mockResolvedValue({ data: { status: 'ok', establishment: { name: 'Loja' }, menuItems: [] }, error: null });
    const menu = await loadPublicMenu('loja');
    expect(menu.status).toBe('ok');
    expect(rpc.client.rpc).toHaveBeenLastCalledWith('get_public_menu', { p_slug: 'loja' });
  });

  it('turns server and connection failures into PublicStoreError', async () => {
    rpc.client = { rpc: vi.fn().mockResolvedValue({ data: null, error: { message: 'falha' } }) };
    await expect(loadPublicMenu('loja')).rejects.toBeInstanceOf(PublicStoreError);
    rpc.client.rpc.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(loadPublicBooking('loja')).rejects.toBeInstanceOf(PublicStoreError);
    rpc.client.rpc.mockResolvedValue({ data: 'texto', error: null });
    await expect(loadPublicBooking('loja')).rejects.toBeInstanceOf(PublicStoreError);
  });

  it('sends writes with the slug and the visitor input', async () => {
    rpc.client = { rpc: vi.fn().mockResolvedValue({ data: { status: 'slot_unavailable' }, error: null }) };
    const input = { serviceId: 's', date: '2026-12-14', time: '09:00', clientName: 'Ana', whatsapp: '11999999999' };
    await expect(createPublicAppointment('loja', input)).resolves.toEqual({ status: 'slot_unavailable' });
    expect(rpc.client.rpc).toHaveBeenCalledWith('create_public_appointment', { p_slug: 'loja', p_input: input });
  });

  it('passes the daily limit refusal through to the page', async () => {
    rpc.client = { rpc: vi.fn().mockResolvedValue({ data: { status: 'rate_limited' }, error: null }) };
    const input = { serviceId: 's', date: '2026-12-14', time: '09:00', clientName: 'Ana', whatsapp: '11999999999' };
    await expect(createPublicAppointment('loja', input)).resolves.toEqual({ status: 'rate_limited' });
    const order = {
      items: [{ productId: 'i', quantity: 1 }], customerName: 'Ana', address: 'Rua A, 1', postalCode: '',
      phone: '11999999999', document: '12345678909', paymentSplits: [{ method: 'pix' as const, amount: 10 }],
    };
    await expect(createPublicOrder('loja', order)).resolves.toEqual({ status: 'rate_limited' });
    expect(rpc.client.rpc).toHaveBeenLastCalledWith('create_public_order', { p_slug: 'loja', p_input: order });
  });
});

describe('local demo mode (no Supabase)', () => {
  it('respects status and contracted modules', async () => {
    window.localStorage.setItem('establishments', JSON.stringify([
      store({}),
      store({ id: 's2', slug: 'inativa', status: 'inactive' }),
      store({ id: 's3', slug: 'sem-agenda', modules: { ...store({}).modules, agendamento: false, delivery: false } }),
    ]));
    expect((await loadPublicBooking('loja')).status).toBe('ok');
    expect(await loadPublicBooking('nao-existe')).toEqual({ status: 'not_found' });
    expect(await loadPublicMenu('inativa')).toEqual({ status: 'inactive' });
    expect(await loadPublicBooking('sem-agenda')).toEqual({ status: 'module_disabled' });
    expect(await loadPublicMenu('sem-agenda')).toEqual({ status: 'module_disabled' });
  });

  it('never returns client data or item costs', async () => {
    window.localStorage.setItem('establishments', JSON.stringify([store({})]));
    window.localStorage.setItem('appointments:store-1', JSON.stringify([
      { id: 'a', clientName: 'Cliente Secreto', whatsapp: '119', service: 'Corte', professional: 'Ana', date: '2026-12-14', time: '09:00' },
    ]));
    window.localStorage.setItem('menu-items:store-1', JSON.stringify([
      { id: 'i', name: 'Burger', description: '', price: 20, unitCost: 8, category: '', image: '', ingredients: [] },
    ]));
    const booking = await loadPublicBooking('loja');
    const menu = await loadPublicMenu('loja');
    expect(JSON.stringify(booking)).not.toContain('Cliente Secreto');
    expect(JSON.stringify(booking)).not.toContain('"119"');
    expect(JSON.stringify(menu)).not.toContain('unitCost');
    expect(JSON.stringify(menu)).not.toContain('ingredients');
  });

  it('prices orders from the menu and rejects a wrong total', async () => {
    window.localStorage.setItem('establishments', JSON.stringify([store({})]));
    window.localStorage.setItem('menu-items:store-1', JSON.stringify([{ id: 'i', name: 'Burger', description: '', price: 20, category: '', image: '' }]));
    window.localStorage.setItem('delivery-settings:store-1', JSON.stringify({ deliveryFee: 5 }));
    const input = {
      items: [{ productId: 'i', quantity: 2 }], customerName: 'Ana', address: 'Rua A, 1', postalCode: '01001-000',
      phone: '11999999999', document: '12345678909', paymentSplits: [{ method: 'pix' as const, amount: 10 }],
    };
    expect(await createPublicOrder('loja', input)).toEqual({ status: 'total_mismatch', total: 45 });
    const result = await createPublicOrder('loja', { ...input, paymentSplits: [{ method: 'pix', amount: 45 }] });
    expect(result.status).toBe('ok');
    const stored = JSON.parse(window.localStorage.getItem('menu-orders:store-1') ?? '[]');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ total: 40, deliveryFee: 5, channel: 'website', orderType: 'delivery', postalCode: '01001000' });
  });
});
