import { useEffect, useRef, useState } from 'react';
import {
  CalendarClock, Plus, Clock, DollarSign, Scissors, Users,
  Copy, Check, ExternalLink, Trash2, Calendar as CalIcon, Pencil,
} from 'lucide-react';
import { useApp } from '@/store';
import { useAuth } from '@/auth/AuthContext';
import { services as initialServices, professionals as initialPros, appointments as initialAppts, workingHours as initialHours, formatCurrency } from '@/mockData';
import type { Service, Professional, Appointment, AppointmentStatus, CashRegisterData, WorkingHours } from '@/types';
import { PERSISTENT_STATE_SAVED_EVENT, syncPersistentState, usePersistentState } from '@/hooks/usePersistentState';
import { commitEmployeeRecords } from '@/lib/atomicEmployeeRecords';
import { queueCalendarSync, startGoogleCalendarConnection, syncCalendarAppointment } from '@/lib/googleCalendar';
import { supabase } from '@/lib/supabase';
import { EMPTY_STORE_FINANCES, type StoreFinances } from '@/lib/storeFinances';
import type { EmployeeProfile, EmployeeRosterEntry } from '@/lib/employeeSettlement';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CurrencyInput } from '@/components/ui/currency-input';
import { PaginationControls, usePagination } from '@/components/PaginationControls';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export function AppointmentModule() {
  const { selectedEstablishment, viewPublicPage } = useApp();

  if (!selectedEstablishment) return null;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <CalendarClock className="h-6 w-6 text-primary" />
            Módulo de Agendamentos
          </h1>
          <p className="text-muted-foreground">Acompanhe e gerencie os agendamentos. Serviços e horários ficam em Configurações da loja.</p>
        </div>
        <div className="flex items-center gap-2">
          <CopyLinkButton slug={selectedEstablishment.slug} type="agendar" />
          <Button size="sm" onClick={() => viewPublicPage(selectedEstablishment.slug, 'booking')}>
            <ExternalLink className="h-4 w-4 mr-1" />
            Ver página pública
          </Button>
        </div>
      </div>

      <CalendarTab />
    </div>
  );
}

export function AppointmentSettings() {
  return (
    <Tabs defaultValue="hours" className="space-y-4">
      <TabsList className="flex h-auto flex-wrap justify-start" aria-label="Configurações de agendamento">
        <TabsTrigger value="hours">Horários</TabsTrigger>
        <TabsTrigger value="services">Serviços</TabsTrigger>
        <TabsTrigger value="pros">Profissionais</TabsTrigger>
      </TabsList>
      <TabsContent value="hours"><ConfigTab /></TabsContent>
      <TabsContent value="services"><ServicesTab /></TabsContent>
      <TabsContent value="pros"><ProsTab /></TabsContent>
    </Tabs>
  );
}

type RevenuePeriod = 'day' | 'week' | 'month';

function getRevenuePeriodStart(period: RevenuePeriod) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (period === 'day') return today;
  if (period === 'month') return new Date(today.getFullYear(), today.getMonth(), 1);
  today.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  return today;
}

export function ProfessionalRevenueTab() {
  const { selectedEstablishment } = useApp();
  const establishmentId = selectedEstablishment?.id ?? 'default';
  const isBarbershop = selectedEstablishment?.slug === 'barbearia-estilo';
  const [period, setPeriod] = useState<RevenuePeriod>('month');
  const [appointments] = usePersistentState<Appointment[]>(
    `appointments:${establishmentId}`,
    isBarbershop ? initialAppts : [],
    { readOnly: true },
  );
  const [services] = usePersistentState<Service[]>(
    `services:${establishmentId}`,
    isBarbershop ? initialServices : [],
  );
  const [cashRegister] = usePersistentState<CashRegisterData>(
    `cash-register:${establishmentId}`,
    { activeSessionId: null, sessions: [], sales: [], movements: [] },
    { readOnly: true },
  );
  const start = getRevenuePeriodStart(period);
  const appointmentsById = new Map(appointments.map((appointment) => [appointment.id, appointment]));
  const revenueByProfessional = new Map<string, { appointments: number; revenue: number; services: Map<string, number> }>();
  const countedAppointmentIds = new Set<string>();

  for (const sale of cashRegister.sales) {
    if (sale.origin !== 'agendamento' || sale.status === 'cancelled' || new Date(sale.createdAt) < start) continue;
    for (const item of sale.items) {
      const appointment = item.sourceRecordId ? appointmentsById.get(item.sourceRecordId) : undefined;
      if (appointment) countedAppointmentIds.add(appointment.id);
      const professional = item.professional || appointment?.professional || 'Sem profissional';
      const row = revenueByProfessional.get(professional) ?? { appointments: 0, revenue: 0, services: new Map<string, number>() };
      row.appointments += item.quantity;
      row.revenue += item.price * item.quantity;
      const serviceName = appointment?.service ?? item.name;
      row.services.set(serviceName, (row.services.get(serviceName) ?? 0) + item.quantity);
      revenueByProfessional.set(professional, row);
    }
  }

  for (const appointment of appointments) {
    if (appointment.paymentStatus !== 'paid' || countedAppointmentIds.has(appointment.id)) continue;
    const date = new Date(`${appointment.date}T00:00:00`);
    if (date < start) continue;
    const service = services.find((item) => item.name === appointment.service);
    if (!service) continue;
    const professional = appointment.professional || 'Sem profissional';
    const row = revenueByProfessional.get(professional) ?? { appointments: 0, revenue: 0, services: new Map<string, number>() };
    row.appointments += 1;
    row.revenue += service.price;
    row.services.set(service.name, (row.services.get(service.name) ?? 0) + 1);
    revenueByProfessional.set(professional, row);
  }

  const rows = [...revenueByProfessional.entries()].sort((a, b) => b[1].revenue - a[1].revenue);
  const totalRevenue = rows.reduce((sum, [, row]) => sum + row.revenue, 0);
  const totalAppointments = rows.reduce((sum, [, row]) => sum + row.appointments, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="font-semibold">Vendas por profissional</h2><p className="text-sm text-muted-foreground">Atendimentos pagos no caixa, agrupados pelo profissional escolhido no agendamento.</p></div>
        <div className="flex gap-1 rounded-md border p-1">
          {(['day', 'week', 'month'] as const).map((value) => <Button key={value} type="button" size="sm" variant={period === value ? 'default' : 'ghost'} onClick={() => setPeriod(value)}>{value === 'day' ? 'Hoje' : value === 'week' ? 'Esta semana' : 'Este mês'}</Button>)}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Card className="p-6"><p className="text-xs font-medium text-slate-500 dark:text-slate-400">Atendimentos pagos</p><p className="text-3xl font-bold text-slate-900 dark:text-slate-50">{totalAppointments}</p></Card>
        <Card className="p-6"><p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total vendido</p><p className="text-3xl font-bold text-slate-900 dark:text-slate-50">{formatCurrency(totalRevenue)}</p></Card>
      </div>
      <Card className="divide-y p-4">
        <div className="grid grid-cols-[1fr_auto_auto] gap-4 pb-3 text-xs font-semibold uppercase text-muted-foreground"><span>Profissional</span><span className="text-right">Atendimentos</span><span className="text-right">Faturamento</span></div>
        {rows.map(([professional, row]) => (
          <div key={professional} className="grid grid-cols-[1fr_auto_auto] gap-4 py-3">
            <div className="min-w-0"><p className="truncate font-medium">{professional}</p><p className="truncate text-xs text-muted-foreground">{[...row.services].map(([name, count]) => `${name}: ${count}`).join(' · ')}</p></div>
            <span className="text-right">{row.appointments}</span>
            <span className="text-right font-semibold">{formatCurrency(row.revenue)}</span>
          </div>
        ))}
        {!rows.length && <p className="py-8 text-center text-sm text-muted-foreground">Nenhum atendimento pago neste período.</p>}
      </Card>
    </div>
  );
}

function CopyLinkButton({ slug, type }: { slug: string; type: 'agendar' | 'cardapio' }) {
  const [copied, setCopied] = useState(false);
  const link = `${type}/${slug}`;
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        navigator.clipboard?.writeText(link);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
        toast.success('Link copiado!');
      }}
    >
      {copied ? <Check className="h-4 w-4 text-emerald-600 mr-1" /> : <Copy className="h-4 w-4 mr-1" />}
      {link}
    </Button>
  );
}

function ConfigTab() {
  const { selectedEstablishment } = useApp();
  const establishmentId = selectedEstablishment?.id ?? 'default';
  const [hours, setHours] = usePersistentState<WorkingHours[]>(
    `working-hours:${establishmentId}`,
    initialHours,
  );
  const [defaultDuration, setDefaultDuration] = usePersistentState(
    `appointment-duration:${establishmentId}`,
    30,
  );
  const [slotMode, setSlotMode] = usePersistentState<'per-appointment' | 'per-professional'>(
    `appointment-slot-mode:${establishmentId}`,
    'per-appointment',
  );

  return (
    <div className="space-y-4 max-w-2xl">
      <Card className="p-5">
        <h3 className="font-semibold mb-4 flex items-center gap-2">
          <Clock className="h-4 w-4 text-primary" />
          Modo de Agendamento
        </h3>
        <div className="space-y-4">
          <div className="border rounded-lg p-3 space-y-2">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="radio"
                name="slotMode"
                value="per-appointment"
                checked={slotMode === 'per-appointment'}
                onChange={(e) => setSlotMode(e.target.value as typeof slotMode)}
              />
              <div>
                <p className="font-medium text-sm">1 slot por agendamento</p>
                <p className="text-xs text-muted-foreground">
                  Vários clientes podem marcar o mesmo horário com diferentes funcionários
                </p>
              </div>
            </label>
          </div>
          <div className="border rounded-lg p-3 space-y-2">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="radio"
                name="slotMode"
                value="per-professional"
                checked={slotMode === 'per-professional'}
                onChange={(e) => setSlotMode(e.target.value as typeof slotMode)}
              />
              <div>
                <p className="font-medium text-sm">1 slot por funcionário</p>
                <p className="text-xs text-muted-foreground">
                  Cada funcionário pode ter apenas um agendamento por horário
                </p>
              </div>
            </label>
          </div>
        </div>
      </Card>

      <Card className="p-5">
        <h3 className="font-semibold mb-4 flex items-center gap-2">
          <Clock className="h-4 w-4 text-primary" />
          Dias e Horários de Funcionamento
        </h3>
        <div className="space-y-2">
          {hours.map((h, i) => (
            <div key={h.day} className="flex items-center gap-3 py-1.5 border-b last:border-0">
              <div className="w-24">
                <span className="text-sm font-medium">{h.day}</span>
              </div>
              <Switch
                checked={h.enabled}
                onCheckedChange={(v) => {
                  setHours((prev) => prev.map((x, idx) => idx === i ? { ...x, enabled: v } : x));
                }}
              />
              {h.enabled ? (
                <div className="flex items-center gap-2 ml-auto">
                  <Input
                    type="time"
                    value={h.start}
                    onChange={(e) => {
                      setHours((prev) => prev.map((x, idx) => idx === i ? { ...x, start: e.target.value } : x));
                    }}
                    className="w-28 h-8"
                  />
                  <span className="text-muted-foreground">—</span>
                  <Input
                    type="time"
                    value={h.end}
                    onChange={(e) => {
                      setHours((prev) => prev.map((x, idx) => idx === i ? { ...x, end: e.target.value } : x));
                    }}
                    className="w-28 h-8"
                  />
                </div>
              ) : (
                <span className="ml-auto text-sm text-muted-foreground">Fechado</span>
              )}
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-5">
        <div className="space-y-2">
          <Label>Duração Padrão dos Atendimentos (minutos)</Label>
          <div className="flex items-center gap-3">
            <Input
              type="number"
              value={defaultDuration}
              onChange={(e) => setDefaultDuration(Number(e.target.value))}
              className="w-32"
            />
            <span className="text-sm text-muted-foreground">minutos por agendamento</span>
          </div>
        </div>
      </Card>

      <Button onClick={() => toast.success('Configurações salvas!')}>
        Salvar configurações
      </Button>
    </div>
  );
}

function ServicesTab() {
  const { selectedEstablishment } = useApp();
  const isBarbershop = selectedEstablishment?.slug === 'barbearia-estilo';
  const [items, setItems] = usePersistentState<Service[]>(
    `services:${selectedEstablishment?.id ?? 'default'}`,
    isBarbershop ? initialServices : [],
  );
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [duration, setDuration] = useState('');

  const addService = () => {
    if (!name || !price || !duration) {
      toast.error('Preencha todos os campos');
      return;
    }
    setItems((prev) => [...prev, {
      id: `s${Date.now()}`,
      name,
      price: Number(price),
      duration: Number(duration),
    }]);
    setName(''); setPrice(''); setDuration('');
    toast.success('Serviço adicionado!');
  };

  const removeService = (id: string) => {
    setItems((prev) => prev.filter((s) => s.id !== id));
    toast.success('Serviço removido');
  };

  return (
    <div className="space-y-4 max-w-2xl">
      <Card className="p-5">
        <h3 className="font-semibold mb-4 flex items-center gap-2">
          <Scissors className="h-4 w-4 text-primary" />
          Cadastrar Novo Serviço
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="sm:col-span-2 space-y-1">
            <Label className="text-xs">Nome do Serviço</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: Corte de Cabelo" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Preço (R$)</Label>
            <CurrencyInput value={Number(price) || 0} onValueChange={(value) => setPrice(value === null ? '' : String(value))} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Duração (min)</Label>
            <Input type="number" value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="30" />
          </div>
        </div>
        <Button className="mt-3" size="sm" onClick={addService}>
          <Plus className="h-4 w-4 mr-1" />
          Adicionar serviço
        </Button>
      </Card>

      <div className="space-y-2">
        {items.map((s) => (
          <Card key={s.id} className="p-4 flex items-center justify-between hover:shadow-sm transition-shadow">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Scissors className="h-4 w-4" />
              </div>
              <div>
                <p className="font-medium">{s.name}</p>
                <p className="text-xs text-muted-foreground">{s.duration} minutos</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Badge variant="secondary" className="font-mono">
                <DollarSign className="h-3 w-3 mr-0.5" />
                {formatCurrency(s.price)}
              </Badge>
              <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => removeService(s.id)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

function ProsTab() {
  const { user } = useAuth();
  const remote = Boolean(supabase && user && !user.isDemo);
  return remote ? <RemoteProsTab /> : <LocalProsTab />;
}

function RemoteProsTab() {
  const { selectedEstablishment } = useApp();
  const establishmentId = selectedEstablishment?.id ?? 'default';
  const [items, , loaded] = usePersistentState<Professional[]>(`professionals:${establishmentId}`, [], { readOnly: true });

  const add = async (name: string, role: string) => {
    if (!supabase) throw new Error('O banco de dados não está configurado.');
    const { data, error } = await supabase.rpc('create_appointment_professional', {
      target_tenant: establishmentId, staff_name: name, staff_role: role,
    });
    if (error) throw new Error(error.message);
    if (!Array.isArray(data) || !data.every((item: unknown) =>
      typeof item === 'object' && item !== null
      && 'id' in item && typeof item.id === 'string'
      && 'name' in item && typeof item.name === 'string'
      && 'role' in item && typeof item.role === 'string')) {
      throw new Error('Profissional cadastrado, mas a lista não pôde ser atualizada. Recarregue a página.');
    }
    syncPersistentState(`professionals:${establishmentId}`, data);
  };
  return <ProfessionalsForm items={items} loaded={loaded} add={add} />;
}

function LocalProsTab() {
  const { selectedEstablishment } = useApp();
  const establishmentId = selectedEstablishment?.id ?? 'default';
  const isBarbershop = selectedEstablishment?.slug === 'barbearia-estilo';
  const [items, setItems] = usePersistentState<Professional[]>(
    `professionals:${establishmentId}`, isBarbershop ? initialPros : [],
  );
  const [finances, setFinances, financesLoaded] = usePersistentState<StoreFinances>(`store-finances:${establishmentId}`, EMPTY_STORE_FINANCES);
  const [roster, setRoster, rosterLoaded] = usePersistentState<EmployeeRosterEntry[]>(`employee-roster:${establishmentId}`, []);

  const add = async (name: string, role: string) => {
    const employee: EmployeeProfile = {
      id: crypto.randomUUID(), name, role: role || 'Profissional',
      salaryCents: 0, commissionPercent: 0, consumptionDiscountPercent: 0, active: true,
    };
    const records = finances.employees ?? { employees: [], consumptions: [], settlements: [] };
    setFinances({ ...finances, employees: { ...records, employees: [...records.employees, employee] } });
    setRoster([...roster, { id: employee.id, name, commissionPercent: 0, active: true }]);
    setItems([...items, { id: employee.id, name, role: employee.role ?? 'Profissional' }]);
  };
  return <ProfessionalsForm items={items} loaded={financesLoaded && rosterLoaded} add={add} />;
}

function ProfessionalsForm({ items, loaded, add }: {
  items: Professional[];
  loaded: boolean;
  add: (name: string, role: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const submit = async () => {
    if (!name.trim()) { toast.error('Informe o nome'); return; }
    if (!loaded || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await add(name.trim(), role.trim());
      setName(''); setRole('');
      toast.success('Profissional cadastrado em Funcionários!');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível cadastrar o profissional.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 max-w-2xl">
      <Card className="p-5">
        <h3 className="font-semibold mb-4 flex items-center gap-2">
          <Users className="h-4 w-4 text-primary" />
          Adicionar Profissional
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2 space-y-1">
            <Label className="text-xs">Nome</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: João Silva" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Cargo</Label>
            <Input value={role} onChange={(e) => setRole(e.target.value)} placeholder="Ex: Barbeiro" />
          </div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Os profissionais também são cadastrados em Funcionários. Os dados financeiros começam em zero.</p>
        <p className="mt-1 text-xs text-muted-foreground">Para retirar alguém da agenda, edite seu cadastro em Funcionários e desative-o.</p>
        <Button className="mt-3" size="sm" onClick={submit} disabled={!loaded || saving}>
          <Plus className="h-4 w-4 mr-1" />
          Adicionar
        </Button>
      </Card>

      <div className="space-y-2">
        {items.map((p) => (
          <Card key={p.id} className="p-4 flex items-center justify-between hover:shadow-sm transition-shadow">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold">
                {p.name.charAt(0)}
              </div>
              <div>
                <p className="font-medium">{p.name}</p>
                <p className="text-xs text-muted-foreground">{p.role}</p>
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

function appointmentStart(date: string, time: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const value = Date.UTC(year, month - 1, day, hour, minute);
  const parsed = new Date(value);
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
    ? value / 60_000 : null;
}

function hasProfessionalOverlap(candidate: Appointment, appointments: Appointment[]): boolean {
  const start = appointmentStart(candidate.date, candidate.time);
  const candidateDuration = candidate.durationMinutes;
  if (start === null || candidateDuration === undefined) return true;
  return appointments.some((appointment) => {
    if (appointment.status === 'cancelled'
      || (appointment.professional !== candidate.professional && appointment.professional !== 'Qualquer profissional')) return false;
    const otherStart = appointmentStart(appointment.date, appointment.time);
    if (otherStart === null) return true;
    if (Math.abs(otherStart - start) >= 1440) return false;
    const duration = appointment.durationMinutes;
    if (duration === undefined || !Number.isInteger(duration) || duration < 1 || duration > 1440) return true;
    return start < otherStart + duration && otherStart < start + candidateDuration;
  });
}

function CalendarTab() {
  const { selectedEstablishment } = useApp();
  const { user } = useAuth();
  const isBarbershop = selectedEstablishment?.slug === 'barbearia-estilo';
  const [appts, setAppts, appointmentsLoaded, appointmentsSnapshot] = usePersistentState<Appointment[]>(
    `appointments:${selectedEstablishment?.id ?? 'default'}`,
    isBarbershop ? initialAppts : [],
  );
  const [services, , servicesLoaded] = usePersistentState<Service[]>(
    `services:${selectedEstablishment?.id ?? 'default'}`,
    isBarbershop ? initialServices : [],
  );
  const [professionals, , professionalsLoaded] = usePersistentState<Professional[]>(
    `professionals:${selectedEstablishment?.id ?? 'default'}`,
    isBarbershop ? initialPros : [],
    { readOnly: true },
  );
  const [slotMode] = usePersistentState<'per-appointment' | 'per-professional'>(
    `appointment-slot-mode:${selectedEstablishment?.id ?? 'default'}`,
    'per-appointment',
  );
  const [selectedDate, setSelectedDate] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });
  const [showHistory, setShowHistory] = useState(false);
  const [selectedProfessional, setSelectedProfessional] = useState('');
  const [draft, setDraft] = useState<Appointment | null>(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [calendarReview, setCalendarReview] = useState<Record<string, string[]>>({});
  const [calendarReviewError, setCalendarReviewError] = useState('');
  const [reviewRefresh, setReviewRefresh] = useState(0);
  const [syncingIds, setSyncingIds] = useState<string[]>([]);
  const syncQueues = useRef(new Map<string, Promise<void>>());
  const [connecting, setConnecting] = useState(false);
  const connectingRef = useRef(false);
  const isRemoteUser = Boolean(user && !user.isDemo);

  const connectGoogleCalendar = async () => {
    if (!selectedEstablishment || connectingRef.current) return;
    connectingRef.current = true;
    setConnecting(true);
    try {
      const url = await startGoogleCalendarConnection(selectedEstablishment.id);
      window.location.assign(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível iniciar a conexão com o Google Agenda.');
      connectingRef.current = false;
      setConnecting(false);
    }
  };

  useEffect(() => {
    const tenantId = selectedEstablishment?.id;
    const client = supabase;
    if (!tenantId || !client || !isRemoteUser) return;
    let active = true;
    let requestId = 0;
    const loadReviews = async () => {
      const currentRequest = ++requestId;
      try {
        const { data, error } = await client.from('appointment_staff_links')
          .select('appointment_id, staff_user_id, professional_name, staff_review_reason, sync_review_reason')
          .eq('tenant_id', tenantId);
        if (!active || currentRequest !== requestId) return;
        if (error) {
          setCalendarReviewError(error.message);
          return;
        }
        const reviews: Record<string, string[]> = {};
        for (const row of data ?? []) {
          const staffReason = row.staff_review_reason
            ?? (!row.staff_user_id && row.professional_name !== 'Qualquer profissional' ? 'staff_not_found' : null);
          const reasons = [staffReason, row.sync_review_reason].filter((reason): reason is string => Boolean(reason));
          if (reasons.length) reviews[row.appointment_id] = reasons;
        }
        setCalendarReview(reviews);
        setCalendarReviewError('');
      } catch (error) {
        if (active && currentRequest === requestId) {
          setCalendarReviewError(error instanceof Error ? error.message : 'Erro ao consultar as revisões.');
        }
      }
    };
    void loadReviews();
    const onSaved = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string }>).detail;
      if (detail?.key === `appointments:${tenantId}` || detail?.key === `store-finances:${tenantId}`) {
        void loadReviews();
      }
    };
    window.addEventListener(PERSISTENT_STATE_SAVED_EVENT, onSaved);
    const timer = window.setInterval(() => { void loadReviews(); }, 30_000);
    return () => {
      active = false;
      window.removeEventListener(PERSISTENT_STATE_SAVED_EVENT, onSaved);
      window.clearInterval(timer);
    };
  }, [selectedEstablishment?.id, user?.id, isRemoteUser, reviewRefresh]);

  const reviewMessage = (reason: string) => {
    switch (reason) {
      case 'staff_not_found': return 'Funcionário sem subusuário ativo vinculado. Revise o cadastro em Funcionários.';
      case 'staff_ambiguous': return 'Há mais de um funcionário ativo com esse nome. Revise os cadastros.';
      case 'paid': return 'Alteração no Google Agenda em atendimento pago. Revise manualmente.';
      case 'overlap': return 'Alteração no Google Agenda causa conflito de horário. Revise manualmente.';
      case 'changed_in_pdv': return 'O agendamento mudou no PDV durante a sincronização. Revise manualmente.';
      case 'staff_changed': return 'O profissional mudou durante a sincronização. Revise manualmente.';
      case 'changed_in_google': return 'O evento foi alterado no Google Agenda. Revise manualmente.';
      case 'duration_unknown':
      case 'conflict_unknown': return 'Não foi possível confirmar a duração ou a disponibilidade. Revise manualmente.';
      default: return `A sincronização precisa de revisão: ${reason}`;
    }
  };
  
  const visibleAppointments = appts
    .filter((appointment) => (showHistory || appointment.date === selectedDate))
    .filter((appointment) => !selectedProfessional || appointment.professional === selectedProfessional)
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  const appointmentsPagination = usePagination(visibleAppointments, `${selectedEstablishment?.id}|${showHistory}|${selectedDate}|${selectedProfessional}`);

  const startAppointment = () => {
    setCreating(true);
    setDraft({
      id: globalThis.crypto?.randomUUID?.() ?? `appointment-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      clientName: '', whatsapp: '', service: '', professional: '', date: selectedDate,
      time: '', status: 'confirmed', paymentStatus: 'unpaid',
    });
  };

  const synchronize = (appointment: Appointment) => {
    if (!selectedEstablishment) return;
    const tenantId = selectedEstablishment.id;
    const previous = syncQueues.current.get(appointment.id) ?? Promise.resolve();
    setSyncingIds((ids) => ids.includes(appointment.id) ? ids : [...ids, appointment.id]);
    const next = previous.then(async () => {
      try {
        const result = await syncCalendarAppointment(tenantId, appointment);
        if (result.outcome === 'review') {
          toast.error(`Google Agenda: ${reviewMessage(result.reason)}`);
        } else if (result.outcome === 'changed') {
          toast.error('O agendamento mudou durante a sincronização e continua pendente.');
        } else {
          toast.success('Agendamento sincronizado com o Google Agenda.');
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Falha ao sincronizar com o Google Agenda.');
      } finally {
        setReviewRefresh((value) => value + 1);
      }
    }).finally(() => {
      if (syncQueues.current.get(appointment.id) === next) {
        syncQueues.current.delete(appointment.id);
        setSyncingIds((ids) => ids.filter((id) => id !== appointment.id));
      }
    });
    syncQueues.current.set(appointment.id, next);
  };

  const saveAppointment = async () => {
    if (!draft || savingRef.current) return;

    if (creating) {
      const matchingServices = services.filter((service) => service.name === draft.service);
      if (!draft.clientName.trim() || appointmentStart(draft.date, draft.time) === null || matchingServices.length !== 1
        || !draft.professional || professionals.filter((professional) => professional.name === draft.professional).length !== 1) {
        toast.error('Informe cliente, serviço, profissional, data e horário válidos.');
        return;
      }
      const duration = matchingServices[0].duration;
      if (!Number.isInteger(duration) || duration < 1 || duration > 1440) {
        toast.error('Cadastre uma duração válida para o serviço antes de agendar.');
        return;
      }
      const normalized = { ...draft, clientName: draft.clientName.trim(), whatsapp: draft.whatsapp.trim(), durationMinutes: duration };
      const appointment = supabase && isRemoteUser ? queueCalendarSync(normalized) : normalized;
      if (slotMode === 'per-professional' && hasProfessionalOverlap(appointment, appts)) {
        toast.error('Este profissional já possui um atendimento neste intervalo ou há duração desconhecida.');
        return;
      }
      const updatedAppointments = [...appts, appointment];
      savingRef.current = true;
      setSaving(true);
      try {
        if (supabase && isRemoteUser && selectedEstablishment) {
          await commitEmployeeRecords(selectedEstablishment.id, [{
            snapshot: { ...appointmentsSnapshot, value: appts }, value: updatedAppointments, write: true,
          }]);
          syncPersistentState(`appointments:${selectedEstablishment.id}`, updatedAppointments);
        } else {
          setAppts(updatedAppointments);
        }
        setSelectedDate(appointment.date);
        setSelectedProfessional('');
        setShowHistory(false);
        setDraft(null);
        setCreating(false);
        toast.success('Agendamento criado.');
        if (supabase && isRemoteUser && selectedEstablishment) void synchronize(appointment);
      } catch (error) {
        toast.error(`Não foi possível criar o agendamento. ${error instanceof Error ? error.message : 'Tente novamente.'}`);
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
      return;
    }
    
    const hasConflict = draft.status !== 'cancelled' && appts.some((appointment) =>
      appointment.id !== draft.id && appointment.status !== 'cancelled' &&
      appointment.date === draft.date && appointment.time === draft.time &&
      (slotMode === 'per-professional' 
        ? appointment.professional === draft.professional
        : false)
    );
    
    if (hasConflict && slotMode === 'per-professional') { 
      toast.error('Este profissional já possui um agendamento nesse horário'); 
      return; 
    }
    
    const appointment = supabase && isRemoteUser ? queueCalendarSync(draft) : draft;
    const updatedAppointments = appts.map((item) => item.id === appointment.id ? appointment : item);
    savingRef.current = true;
    setSaving(true);
    try {
      if (supabase && isRemoteUser && selectedEstablishment) {
        await commitEmployeeRecords(selectedEstablishment.id, [{
          snapshot: { ...appointmentsSnapshot, value: appts }, value: updatedAppointments, write: true,
        }]);
        syncPersistentState(`appointments:${selectedEstablishment.id}`, updatedAppointments);
      } else {
        setAppts(updatedAppointments);
      }
      setSelectedDate(appointment.date);
      setShowHistory(false);
      setDraft(null);
      toast.success('Agendamento atualizado');
      if (supabase && isRemoteUser && selectedEstablishment) void synchronize(appointment);
    } catch (error) {
      toast.error(`Não foi possível atualizar o agendamento. ${error instanceof Error ? error.message : 'Tente novamente.'}`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const statusLabel = (appointment: Appointment) => {
    if (appointment.paymentStatus === 'paid') return 'Pago';
    if (appointment.status === 'completed') return 'Concluído';
    if (appointment.status === 'cancelled') return 'Cancelado';
    if (appointment.status === 'pending') return 'Pendente';
    return 'Confirmado';
  };

  if (!appointmentsLoaded) return <p>Carregando agendamentos...</p>;

  return (
    <div className="space-y-4">
      {isRemoteUser && supabase && <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <p className="font-semibold">Google Agenda</p>
          <p className="text-sm text-muted-foreground">
            Cada profissional deve entrar com seu próprio subusuário vinculado a um funcionário ativo e conectar sua conta Google.
          </p>
        </div>
        <Button type="button" variant="outline" disabled={connecting} onClick={() => { void connectGoogleCalendar(); }}>
          {connecting ? 'Conectando...' : 'Conectar Google Agenda'}
        </Button>
      </Card>}
      {calendarReviewError && <p role="alert" className="text-sm text-destructive">
        Não foi possível consultar as revisões da agenda: {calendarReviewError}
      </p>}
      <Card className="p-5">
        <div className="mb-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 font-semibold mb-1">
                <CalIcon className="h-4 w-4 text-primary" />
                Agenda e histórico
              </h3>
              <p className="text-sm text-muted-foreground">
                Filtre atendimentos por data, funcionário e acompanhe pagamento.
              </p>
            </div>
            <Button type="button" onClick={startAppointment} disabled={!servicesLoaded || !professionalsLoaded}>
              <Plus className="mr-1 h-4 w-4" />Novo agendamento
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="space-y-1 text-xs font-medium">
              Data
              <Input 
                type="date" 
                value={selectedDate} 
                onChange={(event) => { 
                  setSelectedDate(event.target.value); 
                  setShowHistory(false); 
                }} 
              />
            </label>
            <label className="space-y-1 text-xs font-medium">
              Funcionário
              <select 
                className="h-10 w-48 rounded-md border border-input bg-background px-3 text-sm"
                value={selectedProfessional}
                onChange={(event) => setSelectedProfessional(event.target.value)}
              >
                <option value="">Todos os funcionários</option>
                {professionals.map((prof) => (
                  <option key={prof.id} value={prof.name}>
                    {prof.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm pt-6">
              <input 
                type="checkbox" 
                checked={showHistory} 
                onChange={(event) => setShowHistory(event.target.checked)} 
              />
              Histórico completo
            </label>
          </div>
        </div>
        <div className="space-y-2">
          {(showHistory ? appointmentsPagination.pageItems : visibleAppointments).map((appointment) => (
            <div key={appointment.id} className="flex flex-wrap items-center gap-3 rounded-md border p-3">
              <div className="flex h-12 w-14 shrink-0 flex-col items-center justify-center rounded-md bg-primary text-primary-foreground">
                <span className="text-lg font-bold">{appointment.time}</span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{appointment.clientName}</p>
                <p className="text-sm text-muted-foreground">
                  {appointment.service} · {appointment.professional}
                </p>
                <p className="text-xs text-muted-foreground">
                  {new Date(`${appointment.date}T00:00:00`).toLocaleDateString('pt-BR')}
                </p>
                {calendarReview[appointment.id] && (
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                    Google Agenda — revisão necessária: {calendarReview[appointment.id].map(reviewMessage).join(' ')}
                  </p>
                )}
                {appointment.googleCalendarPendingRevision && (
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                    Google Agenda — sincronização pendente.
                  </p>
                )}
              </div>
              {appointment.googleCalendarPendingRevision && isRemoteUser && (
                <Button type="button" size="sm" variant="outline" disabled={syncingIds.includes(appointment.id)}
                  onClick={() => { void synchronize(appointment); }}>
                  {syncingIds.includes(appointment.id) ? 'Sincronizando...' : 'Tentar sincronizar novamente'}
                </Button>
              )}
              <Badge 
                variant="outline" 
                className={
                  appointment.paymentStatus === 'paid' || appointment.status === 'completed' 
                    ? 'rounded-full border-emerald-200/60 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700' 
                    : appointment.status === 'cancelled' 
                    ? 'rounded-full border-rose-200/70 bg-rose-50 px-3 py-1 text-xs font-medium text-rose-700' 
                    : appointment.status === 'pending' 
                    ? 'rounded-full border-amber-200/70 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-700' 
                    : 'rounded-full border-slate-200 bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600'
                }
              >
                {statusLabel(appointment)}
              </Badge>
              <Button 
                type="button" 
                size="icon" 
                variant="ghost" 
                onClick={() => { setCreating(false); setDraft({ ...appointment }); }}
                aria-label={`Editar agendamento de ${appointment.clientName}`}
              >
                <Pencil className="h-4 w-4" />
              </Button>
            </div>
          ))}
          {!visibleAppointments.length && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Nenhum agendamento nesta data{selectedProfessional ? ` para ${selectedProfessional}` : ''}.
            </p>
          )}
        </div>
        {showHistory && <PaginationControls pagination={appointmentsPagination} />}
      </Card>

      <Dialog open={draft !== null} onOpenChange={(open) => { if (!open && !saving) { setDraft(null); setCreating(false); } }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{creating ? 'Novo agendamento' : 'Editar agendamento'}</DialogTitle>
            <DialogDescription>
              {creating ? 'Informe os dados do atendimento.' : 'Atualize os dados do atendimento e seu status.'}
              {slotMode === 'per-professional' && (
                <span className="mt-2 block rounded bg-blue-50 p-2 text-xs text-blue-700">
                  <strong>Modo atual:</strong> 1 slot por funcionário. Apenas um agendamento por horário e funcionário.
                </span>
              )}
              {slotMode === 'per-appointment' && (
                <span className="mt-2 block rounded bg-green-50 p-2 text-xs text-green-700">
                  <strong>Modo atual:</strong> 1 slot por agendamento. Múltiplos clientes podem marcar o mesmo horário.
                </span>
              )}
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="grid gap-3 py-2 sm:grid-cols-2">
              <label className="space-y-1 text-sm font-medium">
                Cliente
                <Input 
                  value={draft.clientName} 
                  onChange={(event) => setDraft({ ...draft, clientName: event.target.value })} 
                />
              </label>
              <label className="space-y-1 text-sm font-medium">
                WhatsApp
                <Input 
                  value={draft.whatsapp} 
                  onChange={(event) => setDraft({ ...draft, whatsapp: event.target.value })} 
                />
              </label>
              <label className="space-y-1 text-sm font-medium">
                Serviço
                <select 
                  value={draft.service} 
                  onChange={(event) => {
                    const serviceName = event.target.value;
                    const matches = services.filter((service) => service.name === serviceName);
                    const duration = matches.length === 1 ? matches[0].duration : undefined;
                    setDraft({
                      ...draft,
                      service: serviceName,
                      durationMinutes: duration !== undefined && Number.isInteger(duration) && duration > 0 && duration <= 1440
                        ? duration : undefined,
                    });
                  }}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  {creating && <option value="">Selecione um serviço</option>}
                  {services.map((service) => (
                    <option key={service.id} value={service.name}>
                      {service.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-sm font-medium">
                Profissional
                <select 
                  value={draft.professional} 
                  onChange={(event) => setDraft({ ...draft, professional: event.target.value })} 
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  {creating ? <option value="">Selecione um profissional</option> : <option value="Qualquer profissional">Qualquer profissional</option>}
                  {professionals.map((professional) => (
                    <option key={professional.id} value={professional.name}>
                      {professional.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-sm font-medium">
                Data
                <Input 
                  type="date" 
                  value={draft.date} 
                  onChange={(event) => setDraft({ ...draft, date: event.target.value })} 
                />
              </label>
              <label className="space-y-1 text-sm font-medium">
                Horário
                <Input 
                  type="time" 
                  value={draft.time} 
                  onChange={(event) => setDraft({ ...draft, time: event.target.value })} 
                />
              </label>
              {!creating && (
                <label className="space-y-1 text-sm font-medium sm:col-span-2">
                  Status
                  <select
                    value={draft.status ?? 'confirmed'}
                    onChange={(event) => setDraft({ ...draft, status: event.target.value as AppointmentStatus })}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="pending">Pendente</option>
                    <option value="confirmed">Confirmado</option>
                    <option value="completed">Concluído</option>
                    <option value="cancelled">Cancelado</option>
                  </select>
                </label>
              )}
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Pagamento: {draft.paymentStatus === 'paid' ? 'Pago' : 'Pendente'}. 
                O status de pagamento é atualizado pelo caixa.
              </p>
              {isRemoteUser && <p className="text-xs text-muted-foreground sm:col-span-2">
                O atendimento será salvo no PDV antes de tentar sincronizar com o Google Agenda.
              </p>}
            </div>
          )}
          <DialogFooter>
            <Button 
              type="button" 
              variant="outline" 
              onClick={() => { setDraft(null); setCreating(false); }}
              disabled={saving}
            >
              Cancelar
            </Button>
            <Button 
              type="button" 
              onClick={() => { void saveAppointment(); }}
              disabled={saving}
            >
              {saving ? 'Salvando...' : creating ? 'Criar agendamento' : 'Salvar alterações'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
