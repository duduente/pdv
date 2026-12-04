import { useEffect } from 'react';
import { toast } from 'sonner';

export function GoogleCalendarReturn() {
  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get('google_calendar');
    if (!result) return;
    url.searchParams.delete('google_calendar');
    window.history.replaceState(window.history.state, '', url.href);
    if (result === 'connected') {
      toast.success('Conta Google conectada. Volte à agenda para reprocessar eventuais pendências.');
    } else if (result === 'denied') {
      toast.error('Autorização do Google Agenda cancelada. Tente conectar novamente quando desejar.');
    } else {
      toast.error('Não foi possível confirmar o retorno do Google Agenda.');
    }
  }, []);
  return null;
}
