import { useEffect } from 'react';
import { AlertCircle, CalendarX2, Loader2, SearchX, Store } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { LanguageSelector } from '@/components/LanguageSelector';
import { useLanguage } from '@/i18n';
import type { PublicUnavailableStatus } from '@/lib/publicStore';

export type PublicPageStatus = PublicUnavailableStatus | 'loading' | 'error' | 'page_not_found';

const CONTENT: Record<Exclude<PublicPageStatus, 'loading'>, { title: string; description: string; icon: typeof Store }> = {
  not_found: {
    title: 'Loja não encontrada',
    description: 'Confira se o link foi digitado corretamente ou peça um novo link para a loja.',
    icon: SearchX,
  },
  inactive: {
    title: 'Loja indisponível no momento',
    description: 'Esta loja não está recebendo pedidos ou agendamentos online agora. Tente novamente mais tarde.',
    icon: Store,
  },
  module_disabled: {
    title: 'Página não disponível',
    description: 'Esta loja não oferece este serviço online. Entre em contato diretamente com a loja.',
    icon: CalendarX2,
  },
  error: {
    title: 'Não foi possível carregar a página',
    description: 'Não foi possível carregar os dados da loja. Tente novamente em instantes.',
    icon: AlertCircle,
  },
  page_not_found: {
    title: 'Página não encontrada',
    description: 'O endereço acessado não existe. Confira o link recebido.',
    icon: SearchX,
  },
};

export function PublicStatusPage({ status, onRetry }: { status: PublicPageStatus; onRetry?: () => void }) {
  const { t } = useLanguage();

  useEffect(() => {
    if (status !== 'loading') document.title = `${t(CONTENT[status].title)} · Kito PDV`;
  }, [status, t]);

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-muted-foreground" role="status">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        {t('Carregando...')}
      </div>
    );
  }

  const { title, description, icon: Icon } = CONTENT[status];
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <div className="flex justify-end p-4"><LanguageSelector /></div>
      <main className="flex flex-1 items-center justify-center px-4 pb-16">
        <Card className="w-full max-w-md p-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-slate-100">
            <Icon className="h-7 w-7 text-slate-500" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">{t(title)}</h1>
          <p className="mt-2 text-sm text-slate-500">{t(description)}</p>
          {status === 'error' && onRetry && (
            <Button className="mt-6 w-full" onClick={onRetry}>{t('Tentar novamente')}</Button>
          )}
        </Card>
      </main>
    </div>
  );
}
