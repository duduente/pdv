import { useEffect } from 'react';
import { Outlet, useParams } from 'react-router-dom';
import { ThemeProvider } from 'next-themes';
import { PublicBookingPage } from '@/components/PublicBookingPage';
import { PublicMenuPage } from '@/components/PublicMenuPage';
import { PublicOrderTrackingPage } from '@/components/PublicOrderTrackingPage';
import { PublicStatusPage } from '@/components/public/PublicStatusPage';
import { loadPublicBooking, loadPublicMenu } from '@/lib/publicStore';
import { useLanguage } from '@/i18n';
import { usePublicPage, type PublicPageState } from './usePublicPage';

/** Public pages never depend on the panel's session or theme. */
export function PublicLayout() {
  return (
    <ThemeProvider attribute="class" forcedTheme="light" enableSystem={false} storageKey="kito-pdv-public-theme">
      <Outlet />
    </ThemeProvider>
  );
}

function useStoreTitle(state: PublicPageState<{ establishment: { name: string } }>, section: string) {
  const { t } = useLanguage();
  useEffect(() => {
    if (state.kind === 'ok') document.title = `${state.data.establishment.name} · ${t(section)}`;
  }, [state, section, t]);
}

function StatusFor({ state, reload }: { state: PublicPageState<unknown>; reload: () => void }) {
  if (state.kind === 'loading') return <PublicStatusPage status="loading" />;
  if (state.kind === 'unavailable') return <PublicStatusPage status={state.status} />;
  return <PublicStatusPage status="error" onRetry={reload} />;
}

export function PublicBookingRoute() {
  const { slug } = useParams();
  const { state, reload } = usePublicPage(slug, loadPublicBooking);
  useStoreTitle(state, 'Agendamento Online');
  if (state.kind !== 'ok' || !slug) return <StatusFor state={state} reload={reload} />;
  return <PublicBookingPage key={slug} slug={slug} data={state.data} onDataChanged={reload} />;
}

export function PublicMenuRoute() {
  const { slug } = useParams();
  const { state, reload } = usePublicPage(slug, loadPublicMenu);
  useStoreTitle(state, 'Cardápio Digital');
  if (state.kind !== 'ok' || !slug) return <StatusFor state={state} reload={reload} />;
  return <PublicMenuPage key={slug} slug={slug} data={state.data} onDataChanged={reload} />;
}

export function PublicTrackingRoute() {
  const { token = '' } = useParams();
  return <PublicOrderTrackingPage token={token} />;
}

export function PublicNotFoundRoute() {
  return <PublicStatusPage status="page_not_found" />;
}
