import { supabase } from '@/lib/supabase';
import {
  appointments as demoAppointments, establishments as demoEstablishments, menuCategories as demoMenuCategories,
  menuItems as demoMenuItems, professionals as demoProfessionals, services as demoServices, workingHours as defaultHours,
} from '@/mockData';
import type {
  Appointment, DeliverySettings, Establishment, EstablishmentTheme, MenuCategory, MenuItem, MenuOrder,
  PaymentMethod, PaymentSplit, Professional, SaleItem, Service, WorkingHours,
} from '@/types';

/** Reasons a public page cannot be shown. */
export type PublicUnavailableStatus = 'not_found' | 'inactive' | 'module_disabled';

/**
 * The contact (WhatsApp/phone) reached today's limit of online bookings or orders in this store.
 * Only the database applies it; the local demo mode has no limit.
 */
export type PublicRateLimitedStatus = 'rate_limited';

export interface PublicEstablishment {
  id: string;
  slug: string;
  name: string;
  theme: EstablishmentTheme;
  whatsapp: string;
}

export interface BusySlot {
  date: string;
  time: string;
  durationMinutes?: number;
  professional?: string;
}

export type SlotMode = 'per-appointment' | 'per-professional';

export interface PublicBookingData {
  establishment: PublicEstablishment;
  services: Service[];
  professionals: Professional[];
  workingHours: WorkingHours[];
  slotIntervalMinutes: number;
  slotMode: SlotMode;
  busySlots: BusySlot[];
}

export type PublicMenuItem = Pick<MenuItem, 'id' | 'name' | 'description' | 'price' | 'category' | 'image'>;

export interface PublicMenuData {
  establishment: PublicEstablishment;
  menuItems: PublicMenuItem[];
  menuCategories: MenuCategory[];
  deliverySettings: DeliverySettings;
}

export type PublicLoadResult<T> = { status: 'ok'; data: T } | { status: PublicUnavailableStatus };

export interface PublicAppointmentInput {
  serviceId: string;
  professionalId?: string;
  date: string;
  time: string;
  clientName: string;
  whatsapp: string;
}

export interface PublicAppointment {
  id: string;
  clientName: string;
  service: string;
  durationMinutes?: number;
  professional: string;
  date: string;
  time: string;
}

export type PublicAppointmentResult =
  | { status: 'ok'; appointment: PublicAppointment }
  | { status: PublicUnavailableStatus | 'slot_unavailable' | 'invalid_input' | PublicRateLimitedStatus };

export interface PublicOrderInput {
  items: { productId: string; quantity: number }[];
  customerName: string;
  address: string;
  postalCode: string;
  phone: string;
  document: string;
  paymentSplits: PaymentSplit[];
}

export interface PublicOrderReceipt {
  id: string;
  trackingToken: string;
  items: Pick<SaleItem, 'productId' | 'name' | 'price' | 'quantity'>[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  paymentSplits: PaymentSplit[];
}

export type PublicOrderResult =
  | { status: 'ok'; order: PublicOrderReceipt }
  | { status: 'total_mismatch'; total: number }
  | { status: PublicUnavailableStatus | 'invalid_input' | PublicRateLimitedStatus };

/** Network or server failure (as opposed to a business refusal, which is a result status). */
export class PublicStoreError extends Error {}

const UNAVAILABLE = new Set<string>(['not_found', 'inactive', 'module_disabled']);
const DAY_NAMES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const PAYMENT_METHODS = new Set<PaymentMethod>(['dinheiro', 'pix', 'credito', 'debito', 'outro']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function callRpc(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!supabase) throw new PublicStoreError('O banco de dados não está configurado.');
  let response;
  try {
    response = await supabase.rpc(name, args);
  } catch {
    throw new PublicStoreError('Não foi possível conectar. Verifique sua internet e tente novamente.');
  }
  if (response.error) throw new PublicStoreError(response.error.message || 'Não foi possível carregar os dados da loja.');
  if (!isRecord(response.data) || typeof response.data.status !== 'string') {
    throw new PublicStoreError('Resposta inesperada do servidor.');
  }
  return response.data;
}

// ---------- Local demo mode (no Supabase configured): browser storage, same keys as the panel ----------

function readLocal<T>(key: string, fallback: T): T {
  try {
    const stored = window.localStorage.getItem(key);
    return stored === null ? fallback : JSON.parse(stored) as T;
  } catch {
    return fallback;
  }
}

function writeLocal(key: string, value: unknown) {
  window.localStorage.setItem(key, JSON.stringify(value));
}

function findLocalStore(slug: string, kind: 'booking' | 'menu'): PublicLoadResult<Establishment> {
  const store = readLocal<Establishment[]>('establishments', demoEstablishments).find((item) => item.slug === slug);
  if (!store) return { status: 'not_found' };
  if (store.status !== 'active') return { status: 'inactive' };
  const modules = store.modules ?? {};
  const enabled = kind === 'booking'
    ? modules.agendamento === true
    : modules.cardapio === true && (modules.delivery ?? modules.cardapio) === true;
  return enabled ? { status: 'ok', data: store } : { status: 'module_disabled' };
}

function toPublicEstablishment(store: Establishment): PublicEstablishment {
  return { id: store.id, slug: store.slug, name: store.name, theme: store.theme, whatsapp: store.whatsapp };
}

function localBooking(slug: string): PublicLoadResult<PublicBookingData> {
  const found = findLocalStore(slug, 'booking');
  if (found.status !== 'ok') return found;
  const store = found.data;
  const isDemoBarbershop = store.slug === 'barbearia-estilo';
  const appointments = readLocal<Appointment[]>(`appointments:${store.id}`, isDemoBarbershop ? demoAppointments : []);
  const interval = readLocal<number>(`appointment-duration:${store.id}`, 30);
  return {
    status: 'ok',
    data: {
      establishment: toPublicEstablishment(store),
      services: readLocal<Service[]>(`services:${store.id}`, isDemoBarbershop ? demoServices : []),
      professionals: readLocal<Professional[]>(`professionals:${store.id}`, isDemoBarbershop ? demoProfessionals : [])
        .map(({ id, name, role }) => ({ id, name, role })),
      workingHours: readLocal<WorkingHours[]>(`working-hours:${store.id}`, defaultHours),
      slotIntervalMinutes: Number.isInteger(interval) && interval >= 5 && interval <= 720 ? interval : 30,
      slotMode: readLocal<string>(`appointment-slot-mode:${store.id}`, 'per-appointment') === 'per-professional'
        ? 'per-professional' : 'per-appointment',
      busySlots: appointments
        .filter((appointment) => appointment.status !== 'cancelled')
        .map(({ date, time, durationMinutes, professional }) => ({ date, time, durationMinutes, professional })),
    },
  };
}

function localMenu(slug: string): PublicLoadResult<PublicMenuData> {
  const found = findLocalStore(slug, 'menu');
  if (found.status !== 'ok') return found;
  const store = found.data;
  const isDemoBurgerHouse = store.slug === 'burger-house';
  const settings = readLocal<DeliverySettings>(`delivery-settings:${store.id}`, { deliveryFee: 0 });
  return {
    status: 'ok',
    data: {
      establishment: toPublicEstablishment(store),
      menuItems: readLocal<MenuItem[]>(`menu-items:${store.id}`, isDemoBurgerHouse ? demoMenuItems : [])
        .map(({ id, name, description, price, category, image }) => ({ id, name, description, price, category, image })),
      menuCategories: readLocal<MenuCategory[]>(`menu-categories:${store.id}`, isDemoBurgerHouse ? demoMenuCategories : []),
      deliverySettings: { ...settings, deliveryFee: Number(settings.deliveryFee) || 0 },
    },
  };
}

// ---------- Slot rules shared by the page and the local demo (the database applies the same rules) ----------

function toMinutes(time: string) {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function formatDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Bookable days: today and the next 13 days whose working hours are enabled. */
export function bookingDates(hours: WorkingHours[], now = new Date()) {
  const dates: { label: string; value: string; dayName: string }[] = [];
  const base = new Date(now);
  base.setHours(0, 0, 0, 0);
  for (let offset = 0; offset < 14; offset += 1) {
    const day = new Date(base);
    day.setDate(day.getDate() + offset);
    const dayName = DAY_NAMES[day.getDay()];
    if (hours.find((item) => item.day === dayName)?.enabled) {
      dates.push({
        label: `${String(day.getDate()).padStart(2, '0')}/${String(day.getMonth() + 1).padStart(2, '0')}`,
        value: formatDate(day),
        dayName,
      });
    }
  }
  return dates;
}

/** Start times for a day, every `interval` minutes from opening until closing; past times of today are left out. */
export function bookingSlots(day: WorkingHours | undefined, date: string, interval: number, now = new Date()) {
  if (!day?.enabled || interval <= 0) return [];
  const start = toMinutes(day.start);
  const end = toMinutes(day.end);
  if (start === null || end === null) return [];
  const isToday = date === formatDate(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const slots: string[] = [];
  for (let minutes = start; minutes < end; minutes += interval) {
    if (isToday && minutes <= nowMinutes) continue;
    slots.push(`${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`);
  }
  return slots;
}

const ANY_PROFESSIONAL = 'Qualquer profissional';

/** Whether a start time is already taken, following the store's slot mode. */
export function isSlotTaken(
  busySlots: BusySlot[], slotMode: SlotMode, date: string, time: string,
  professional: string | undefined, durationMinutes: number | undefined,
) {
  if (slotMode === 'per-appointment') {
    return busySlots.some((slot) => slot.date === date && slot.time === time);
  }
  const start = toMinutes(time);
  if (start === null || !durationMinutes) return true;
  const candidate = professional || ANY_PROFESSIONAL;
  return busySlots.some((slot) => {
    if (slot.date !== date) return false;
    if (candidate !== ANY_PROFESSIONAL && slot.professional !== candidate && slot.professional !== ANY_PROFESSIONAL) return false;
    const otherStart = toMinutes(slot.time);
    if (otherStart === null || !slot.durationMinutes) return true;
    return start < otherStart + slot.durationMinutes && otherStart < start + durationMinutes;
  });
}

function localCreateAppointment(slug: string, input: PublicAppointmentInput): PublicAppointmentResult {
  const loaded = localBooking(slug);
  if (loaded.status !== 'ok') return loaded;
  const { establishment, services, professionals, workingHours, slotIntervalMinutes, slotMode, busySlots } = loaded.data;
  const service = services.find((item) => item.id === input.serviceId);
  const professional = input.professionalId ? professionals.find((item) => item.id === input.professionalId) : undefined;
  if (!service || (input.professionalId && !professional) || input.clientName.trim().length < 2
    || input.whatsapp.replace(/\D/g, '').length < 8) {
    return { status: 'invalid_input' };
  }
  const day = workingHours.find((item) => item.day === bookingDates(workingHours).find((date) => date.value === input.date)?.dayName);
  const duration = Number.isInteger(service.duration) && service.duration > 0 && service.duration <= 1440 ? service.duration : undefined;
  if (!bookingSlots(day, input.date, slotIntervalMinutes).includes(input.time)
    || isSlotTaken(busySlots, slotMode, input.date, input.time, professional?.name, duration)) {
    return { status: 'slot_unavailable' };
  }
  const appointment: Appointment = {
    id: globalThis.crypto?.randomUUID?.() ?? `appointment-${Date.now()}`,
    clientName: input.clientName.trim(),
    service: service.name,
    durationMinutes: duration,
    professional: professional?.name ?? ANY_PROFESSIONAL,
    date: input.date,
    time: input.time,
    whatsapp: input.whatsapp.trim(),
    status: 'confirmed',
    paymentStatus: 'unpaid',
  };
  const key = `appointments:${establishment.id}`;
  writeLocal(key, [...readLocal<Appointment[]>(key, establishment.slug === 'barbearia-estilo' ? demoAppointments : []), appointment]);
  return {
    status: 'ok',
    appointment: {
      id: appointment.id, clientName: appointment.clientName, service: appointment.service,
      durationMinutes: appointment.durationMinutes, professional: appointment.professional,
      date: appointment.date, time: appointment.time,
    },
  };
}

function localCreateOrder(slug: string, input: PublicOrderInput): PublicOrderResult {
  const loaded = localMenu(slug);
  if (loaded.status !== 'ok') return loaded;
  const { establishment, menuItems, deliverySettings } = loaded.data;
  const items = input.items.map((line) => {
    const item = menuItems.find((menuItem) => menuItem.id === line.productId);
    return item && Number.isInteger(line.quantity) && line.quantity >= 1 && line.quantity <= 99
      ? { productId: item.id, name: item.name, price: Math.round(item.price * 100) / 100, quantity: line.quantity }
      : null;
  });
  if (!items.length || items.some((item) => item === null)
    || input.paymentSplits.some((split) => !PAYMENT_METHODS.has(split.method) || !(split.amount > 0))) {
    return { status: 'invalid_input' };
  }
  const orderItems = items as PublicOrderReceipt['items'];
  const subtotal = Math.round(orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0) * 100) / 100;
  const deliveryFee = Math.round(deliverySettings.deliveryFee * 100) / 100;
  const total = Math.round((subtotal + deliveryFee) * 100) / 100;
  const paid = Math.round(input.paymentSplits.reduce((sum, split) => sum + split.amount, 0) * 100) / 100;
  if (paid !== total) return { status: 'total_mismatch', total };
  const trackingToken = globalThis.crypto.randomUUID();
  const order: MenuOrder = {
    id: globalThis.crypto.randomUUID(),
    establishmentId: establishment.id,
    createdAt: new Date().toISOString(),
    items: orderItems,
    total: subtotal,
    status: 'pending',
    channel: 'website',
    orderType: 'delivery',
    trackingToken,
    customerName: input.customerName.trim(),
    address: input.address.trim(),
    postalCode: input.postalCode.replace(/\D/g, ''),
    phone: input.phone.trim(),
    document: input.document.replace(/\D/g, ''),
    deliveryFee,
    paymentMethod: input.paymentSplits[0].method,
    paymentSplits: input.paymentSplits,
    deliveryStatus: 'production',
  };
  const key = `menu-orders:${establishment.id}`;
  writeLocal(key, [...readLocal<MenuOrder[]>(key, []), order]);
  return {
    status: 'ok',
    order: { id: order.id, trackingToken, items: orderItems, subtotal, deliveryFee, total, paymentSplits: input.paymentSplits },
  };
}

// ---------- Public API ----------

export async function loadPublicBooking(slug: string): Promise<PublicLoadResult<PublicBookingData>> {
  if (!supabase) return localBooking(slug);
  const data = await callRpc('get_public_booking', { p_slug: slug });
  if (UNAVAILABLE.has(data.status as string)) return { status: data.status as PublicUnavailableStatus };
  if (data.status !== 'ok') throw new PublicStoreError('Resposta inesperada do servidor.');
  return { status: 'ok', data: data as unknown as PublicBookingData };
}

export async function loadPublicMenu(slug: string): Promise<PublicLoadResult<PublicMenuData>> {
  if (!supabase) return localMenu(slug);
  const data = await callRpc('get_public_menu', { p_slug: slug });
  if (UNAVAILABLE.has(data.status as string)) return { status: data.status as PublicUnavailableStatus };
  if (data.status !== 'ok') throw new PublicStoreError('Resposta inesperada do servidor.');
  return { status: 'ok', data: data as unknown as PublicMenuData };
}

export async function createPublicAppointment(slug: string, input: PublicAppointmentInput): Promise<PublicAppointmentResult> {
  if (!supabase) return localCreateAppointment(slug, input);
  return await callRpc('create_public_appointment', { p_slug: slug, p_input: input }) as unknown as PublicAppointmentResult;
}

export async function createPublicOrder(slug: string, input: PublicOrderInput): Promise<PublicOrderResult> {
  if (!supabase) return localCreateOrder(slug, input);
  return await callRpc('create_public_order', { p_slug: slug, p_input: input }) as unknown as PublicOrderResult;
}
