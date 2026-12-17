import { useMemo, useRef, useState } from 'react';
import {
  Check, Calendar, Clock, Scissors, User,
  MessageCircle, ChevronRight, ChevronLeft, Phone,
} from 'lucide-react';
import { formatCurrency } from '@/mockData';
import type { Establishment, Service } from '@/types';
import {
  bookingDates, bookingSlots, createPublicAppointment, isSlotTaken, PublicStoreError, type PublicBookingData,
} from '@/lib/publicStore';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card } from '@/components/ui/card';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { PublicStorefrontHero, PublicStorefrontSections } from '@/components/PublicStorefront';
import { useLanguage } from '@/i18n';
import { LanguageSelector } from '@/components/LanguageSelector';

const STEPS = ['Serviço', 'Horário', 'Dados', 'Confirmação'] as const;

export function PublicBookingPage({ slug, data, onDataChanged }: {
  slug: string;
  data: PublicBookingData;
  onDataChanged: () => void;
}) {
  const { t, language } = useLanguage();
  const { services, professionals, workingHours: hours, slotIntervalMinutes, slotMode, busySlots } = data;
  const [step, setStep] = useState(0);
  const [selectedService, setSelectedService] = useState<Service | null>(null);
  const [selectedProId, setSelectedProId] = useState<string>('');
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [selectedTime, setSelectedTime] = useState<string>('');
  const [clientName, setClientName] = useState('');
  const [clientWhatsapp, setClientWhatsapp] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  // The storefront components only read the public fields (name, theme, whatsapp).
  const est = data.establishment as Establishment;
  const accent = est.theme.accentColor;
  const selectedPro = professionals.find((professional) => professional.id === selectedProId)?.name ?? '';
  const serviceDuration = selectedService && Number.isInteger(selectedService.duration)
    && selectedService.duration > 0 && selectedService.duration <= 1440 ? selectedService.duration : undefined;

  const dates = useMemo(() => bookingDates(hours), [hours]);
  const selectedDayName = dates.find((date) => date.value === selectedDate)?.dayName;
  const selectedDayHours = hours.find((day) => day.day === selectedDayName);
  const slots = selectedDate ? bookingSlots(selectedDayHours, selectedDate, slotIntervalMinutes) : [];
  const slotTaken = (slot: string) => isSlotTaken(busySlots, slotMode, selectedDate, slot, selectedPro, serviceDuration);

  const canProceed = () => {
    if (step === 0) return selectedService !== null;
    if (step === 1) return selectedDate !== '' && selectedTime !== '' && !slotTaken(selectedTime);
    if (step === 2) return clientName.trim().length >= 2 && clientWhatsapp.replace(/\D/g, '').length >= 8;
    return true;
  };

  const handleConfirm = async () => {
    if (savingRef.current || !selectedService) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const result = await createPublicAppointment(slug, {
        serviceId: selectedService.id,
        professionalId: selectedProId || undefined,
        date: selectedDate,
        time: selectedTime,
        clientName: clientName.trim(),
        whatsapp: clientWhatsapp.trim(),
      });
      if (result.status === 'ok') {
        setConfirmed(true);
        toast.success(t('Agendamento confirmado!'));
        onDataChanged();
      } else if (result.status === 'slot_unavailable') {
        toast.error(t('Este horário acabou de ser reservado. Escolha outro horário.'));
        setSelectedTime('');
        setStep(1);
        onDataChanged();
      } else if (result.status === 'invalid_input') {
        toast.error(t('Confira os dados informados e tente novamente.'));
      } else if (result.status === 'rate_limited') {
        toast.error(t('Você atingiu o limite de agendamentos online de hoje nesta loja. Para agendar de novo, fale com a loja pelo WhatsApp.'), { duration: 10000 });
      } else {
        toast.error(t('Esta loja não está aceitando agendamentos online no momento.'));
        onDataChanged();
      }
    } catch (error) {
      toast.error(t('Não foi possível confirmar o agendamento.') + ` ${error instanceof PublicStoreError ? t(error.message) : t('Tente novamente.')}`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const startOver = () => {
    setConfirmed(false);
    setStep(0);
    setSelectedService(null);
    setSelectedProId('');
    setSelectedDate('');
    setSelectedTime('');
  };

  const sendWhatsApp = () => {
    const msg = `${t('Olá')} ${est.name}! ${t('Confirme meu agendamento')}:\n\n*${t('Serviço')}:* ${selectedService?.name}\n*${t('Profissional')}:* ${selectedPro || t('Qualquer')}\n*${t('Data')}:* ${dates.find((d) => d.value === selectedDate)?.label}\n*${t('Horário')}:* ${selectedTime}\n*${t('Nome')}:* ${clientName}\n*WhatsApp:* ${clientWhatsapp}`;
    window.open(`https://wa.me/${est.whatsapp}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  if (confirmed) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="w-full max-w-2xl">
          <Card className="p-8 text-center animate-scale-in">
            <div
              className="mx-auto flex h-16 w-16 items-center justify-center rounded-full mb-4"
              style={{ backgroundColor: accent }}
            >
              <Check className="h-8 w-8 text-white" />
            </div>
            <h1 className="text-xl font-bold mb-2">{t('Agendamento Confirmado!')}</h1>
            <p className="text-muted-foreground mb-6">
              {selectedService?.name} {t('em')} {dates.find((d) => d.value === selectedDate)?.label} {t('às')} {selectedTime}
            </p>
            <div className="rounded-lg border p-4 text-left space-y-2 mb-6">
              <InfoRow icon={Scissors} label="Serviço" value={selectedService?.name ?? ''} />
              <InfoRow icon={User} label={t('Profissional')} value={selectedPro || t('Qualquer profissional')} />
              <InfoRow icon={Calendar} label={t('Data')} value={dates.find((d) => d.value === selectedDate)?.label ?? ''} />
              <InfoRow icon={Clock} label={t('Horário')} value={selectedTime} />
              <InfoRow icon={User} label={t('Nome')} value={clientName} />
            </div>
            <Button className="w-full mb-2" style={{ backgroundColor: '#25D366' }} onClick={sendWhatsApp}>
              <MessageCircle className="h-4 w-4 mr-2" />
              {t('Receber aviso no WhatsApp')}
            </Button>
            <Button variant="outline" className="w-full" onClick={startOver}>
              {t('Fazer outro agendamento')}
            </Button>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="sticky top-0 z-10 px-4 py-3 shadow-sm" style={{ backgroundColor: accent }}>
        <div className="mx-auto flex max-w-5xl items-center gap-3 text-white sm:px-2">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/20 text-lg font-bold text-white">
              {est.theme.logo ? <img src={est.theme.logo} alt={`Logo de ${est.name}`} className="h-full w-full rounded-lg object-cover" /> : est.name.charAt(0)}
            </div>
            <div className="min-w-0">
              <p className="break-words font-semibold leading-tight">{est.name}</p>
              <p className="text-xs text-white/80">{t('Agendamento Online')}</p>
            </div>
          </div>
          <LanguageSelector className="ml-auto shrink-0" />
        </div>
      </div>

      <main className="mx-auto max-w-5xl px-4 pb-28 pt-6 sm:px-6 lg:px-8">
        <div className="mb-6">
          <PublicStorefrontHero
            establishment={est}
            pageType="booking"
            subtitle="Escolha o serviço e encontre o melhor horário para você."
            detail={t('Agendamento online')}
          />
        </div>
        {/* Progress */}
        <div className="mb-6 flex items-center justify-between rounded-2xl border bg-white px-4 py-4 shadow-sm sm:px-6">
          {STEPS.map((s, i) => (
            <div key={s} className="flex min-w-0 flex-1 items-center">
              <div className="flex min-w-0 flex-col items-center gap-1">
                <div
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-colors',
                    i <= step ? 'text-white' : 'bg-muted text-muted-foreground'
                  )}
                  style={i <= step ? { backgroundColor: accent } : undefined}
                >
                  {i < step ? <Check className="h-4 w-4" /> : i + 1}
                </div>
                <span className={cn('break-words text-center text-[10px] font-medium', i <= step ? '' : 'text-muted-foreground')}>
                  {t(s)}
                </span>
              </div>
              {i < STEPS.length - 1 && (
                <div className={cn('h-0.5 flex-1 mx-1 rounded transition-colors', i < step ? 'bg-primary' : 'bg-muted')} />
              )}
            </div>
          ))}
        </div>

        {/* Step 0: Service */}
        {step === 0 && (
          <div className="animate-slide-up">
            <h2 className="mb-4 text-lg font-bold">{t('Escolha o serviço')}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {services.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={selectedService?.id === s.id}
                className={cn(
                  'w-full rounded-2xl border-2 bg-white p-5 text-left text-card-foreground shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                  selectedService?.id === s.id ? 'border-primary shadow-md' : 'border-transparent hover:border-muted'
                )}
                onClick={() => setSelectedService(s)}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words font-medium">{s.name}</p>
                    <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                      <Clock className="h-3 w-3" />
                      {s.duration} min
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-bold" style={{ color: accent }}>{formatCurrency(s.price)}</p>
                    {selectedService?.id === s.id && (
                      <Check className="h-4 w-4 text-primary ml-auto mt-1" />
                    )}
                  </div>
                </div>
              </button>
            ))}
            </div>
            {!services.length && <Card className="p-8 text-center text-sm text-muted-foreground">{t('Nenhum serviço disponível para agendamento.')}</Card>}
          </div>
        )}

        {/* Step 1: Date & Time */}
        {step === 1 && (
          <div className="space-y-4 animate-slide-up">
            <h2 className="text-lg font-bold">{t('Escolha dia e horário')}</h2>
            <div>
              <Label className="text-xs text-muted-foreground mb-2">{t('Profissional (opcional)')}</Label>
              <div className="flex flex-wrap gap-2 mb-4">
                <button
                  onClick={() => { setSelectedProId(''); setSelectedTime(''); }}
                  className={cn(
                    'rounded-full px-3 py-1.5 text-sm border transition-colors',
                    selectedProId === '' ? 'text-white border-transparent' : 'border-border hover:bg-muted'
                  )}
                  style={selectedProId === '' ? { backgroundColor: accent } : undefined}
                >
                  {t('Qualquer')}
                </button>
                {professionals.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => { setSelectedProId(p.id); setSelectedTime(''); }}
                    className={cn(
                      'rounded-full px-3 py-1.5 text-sm border transition-colors',
                      selectedProId === p.id ? 'text-white border-transparent' : 'border-border hover:bg-muted'
                    )}
                    style={selectedProId === p.id ? { backgroundColor: accent } : undefined}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground mb-2">{t('Selecione o dia')}</Label>
              <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-thin">
                {dates.map((d) => (
                  <button
                    key={d.value}
                    onClick={() => { setSelectedDate(d.value); setSelectedTime(''); }}
                    className={cn(
                      'flex flex-col items-center justify-center min-w-[60px] rounded-lg border-2 p-2 transition-all',
                      selectedDate === d.value ? 'text-white border-transparent' : 'border-border hover:border-muted'
                    )}
                    style={selectedDate === d.value ? { backgroundColor: accent } : undefined}
                  >
                    <span className="text-[10px]">{t(d.dayName).substring(0, 3)}</span>
                    <span className="text-lg font-bold">{d.label.split('/')[0]}</span>
                    <span className="text-[10px]">{new Date(`${d.value}T00:00:00`).toLocaleDateString(language, { month: 'short' })}</span>
                  </button>
                ))}
              </div>
            </div>
            {selectedDate && (
              <div className="animate-fade-in">
                <Label className="text-xs text-muted-foreground mb-2">{t('Horários disponíveis')}</Label>
                {!slots.length && <p className="text-sm text-muted-foreground">{t('Nenhum horário disponível neste dia.')}</p>}
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {slots.map((slot) => {
                    const taken = slotTaken(slot);
                    return (
                      <button
                        key={slot}
                        disabled={taken}
                        onClick={() => setSelectedTime(slot)}
                        className={cn(
                          'rounded-lg border py-2 text-sm font-medium transition-colors',
                          taken
                            ? 'bg-muted text-muted-foreground line-through cursor-not-allowed'
                            : selectedTime === slot
                              ? 'text-white border-transparent'
                              : 'border-border hover:border-primary'
                        )}
                        style={selectedTime === slot && !taken ? { backgroundColor: accent } : undefined}
                      >
                        {slot}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Step 2: Client data */}
        {step === 2 && (
          <div className="space-y-4 animate-slide-up">
            <h2 className="text-lg font-bold">{t('Seus dados')}</h2>
            <Card className="p-5 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="name">{t('Nome completo')}</Label>
                <Input
                  id="name"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder={t('Seu nome')}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="whatsapp">WhatsApp</Label>
                <Input
                  id="whatsapp"
                  value={clientWhatsapp}
                  onChange={(e) => setClientWhatsapp(e.target.value)}
                  placeholder="(11) 99999-9999"
                />
              </div>
            </Card>
            <div className="rounded-lg border p-4 space-y-2 text-sm">
              <p className="font-semibold mb-1">{t('Resumo:')}</p>
              <InfoRow icon={Scissors} label={t('Serviço')} value={selectedService?.name ?? ''} />
              <InfoRow icon={Calendar} label={t('Data')} value={dates.find((d) => d.value === selectedDate)?.label ?? ''} />
              <InfoRow icon={Clock} label={t('Horário')} value={selectedTime} />
              <InfoRow icon={User} label={t('Profissional')} value={selectedPro || t('Qualquer')} />
            </div>
          </div>
        )}

        {/* Step 3: Confirmation */}
        {step === 3 && (
          <div className="space-y-4 animate-slide-up">
            <h2 className="text-lg font-bold">{t('Confirme seu agendamento')}</h2>
            <Card className="p-5">
              <div className="flex items-center gap-3 mb-4">
                <div className="flex h-14 w-14 items-center justify-center rounded-xl text-white font-bold" style={{ backgroundColor: accent }}>
                  {est.name.charAt(0)}
                </div>
                <div>
                  <p className="font-semibold">{est.name}</p>
                  <p className="text-xs text-muted-foreground">{est.whatsapp}</p>
                </div>
              </div>
              <div className="space-y-2 border-t pt-4">
                <InfoRow icon={Scissors} label={t('Serviço')} value={selectedService?.name ?? ''} />
                <InfoRow icon={User} label={t('Profissional')} value={selectedPro || t('Qualquer')} />
                <InfoRow icon={Calendar} label={t('Data')} value={dates.find((d) => d.value === selectedDate)?.label ?? ''} />
                <InfoRow icon={Clock} label={t('Horário')} value={selectedTime} />
                <InfoRow icon={User} label={t('Nome')} value={clientName} />
                <InfoRow icon={Phone} label="WhatsApp" value={clientWhatsapp} />
                <div className="flex items-center justify-between border-t pt-2 mt-2">
                  <span className="font-semibold">{t('Total')}</span>
                  <span className="font-bold text-lg" style={{ color: accent }}>
                    {selectedService ? formatCurrency(selectedService.price) : '—'}
                  </span>
                </div>
              </div>
            </Card>
          </div>
        )}
        <PublicStorefrontSections establishment={est} />
      </main>

      {/* Bottom nav */}
      <div className="fixed bottom-0 left-0 right-0 border-t bg-white/95 p-4 shadow-[0_-8px_24px_rgba(15,23,42,0.06)] backdrop-blur">
        <div className="mx-auto flex max-w-5xl gap-3 sm:px-2">
          {step > 0 && !confirmed && (
            <Button variant="outline" disabled={saving} onClick={() => setStep((s) => s - 1)} className="flex-1">
              <ChevronLeft className="h-4 w-4 mr-1" />
              {t('Voltar')}
            </Button>
          )}
          {step < 3 && !confirmed && (
            <Button
              className="flex-1"
              disabled={!canProceed()}
              onClick={() => setStep((s) => s + 1)}
              style={canProceed() ? { backgroundColor: accent } : undefined}
            >
              {t('Continuar')}
              <ChevronRight className="h-4 w-4 ml-1" />
            </Button>
          )}
          {step === 3 && !confirmed && (
            <Button className="flex-1" disabled={saving} onClick={() => void handleConfirm()} style={{ backgroundColor: accent }}>
              <Check className="h-4 w-4 mr-1" />
              {saving ? t('Confirmando...') : t('Confirmar Agendamento')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function InfoRow({ icon: Icon, label, value }: { icon: typeof User; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
      <span className="text-muted-foreground">{label}:</span>
      <span className="min-w-0 break-words font-medium">{value}</span>
    </div>
  );
}
