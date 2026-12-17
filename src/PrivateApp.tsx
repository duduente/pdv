import { useState } from 'react';
import { ChevronLeft, ChevronRight, Layers } from 'lucide-react';
import { ThemeProvider } from 'next-themes';
import { Navigate, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './store';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { LoginPage } from './components/LoginPage';
import { UserMenu } from './components/UserMenu';
import { SuperAdminPanel } from './components/SuperAdminPanel';
import { MerchantPanel } from './components/MerchantPanel';
import { useLanguage } from './i18n';
import { LanguageSelector } from './components/LanguageSelector';
import { GoogleCalendarReturn } from './components/GoogleCalendarReturn';
import { Button } from './components/ui/button';
import { cn } from './lib/utils';

function AppContent() {
  const { screen, selectedEstablishment } = useApp();
  const { user } = useAuth();
  const { t } = useLanguage();
  const [adminSidebarOpen, setAdminSidebarOpen] = useState(true);

  const isAdmin = screen === 'admin' && user?.role === 'super-admin';

  return (
    <div className="app-shell min-h-screen bg-background supports-[height:100dvh]:min-h-[100dvh]">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85 dark:border-slate-800 dark:bg-slate-950/95 dark:supports-[backdrop-filter]:bg-slate-950/85">
        <div className="flex h-14 items-center gap-2 px-3 sm:px-6 lg:px-8">
          <div className="flex shrink-0 items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
              <Layers className="h-4.5 w-4.5" />
            </div>
            <div>
              <span className="block text-sm font-bold leading-tight">Kito PDV</span>
              <span className="block text-[11px] text-muted-foreground">{t('Gestão comercial')}</span>
            </div>
          </div>
          {selectedEstablishment && <span className="ml-2 hidden min-w-0 truncate text-sm font-medium text-muted-foreground sm:block">{selectedEstablishment.name}</span>}
          <LanguageSelector className="ml-auto" />
          <UserMenu />
        </div>
      </header>

      {isAdmin ? (
        <div className="flex min-h-[calc(100vh-3.5rem)] supports-[height:100dvh]:min-h-[calc(100dvh-3.5rem)] md:h-[calc(100vh-3.5rem)] md:min-h-0 md:overflow-hidden md:supports-[height:100dvh]:h-[calc(100dvh-3.5rem)]">
          <aside id="admin-navigation" hidden={!adminSidebarOpen} className={cn('flex min-h-0 w-14 shrink-0 flex-col border-r border-slate-200/80 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900 sm:w-16 md:h-full md:w-64 md:p-4', !adminSidebarOpen && 'hidden')}>
            <div className="mb-6 hidden px-2 pt-2 md:block">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('Administração')}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t('Visão geral do sistema')}</p>
            </div>
            <nav className="min-h-0 flex-1 space-y-1 md:overflow-y-auto">
              <div title={t('Painel geral')} className="flex items-center justify-center gap-3 rounded-lg bg-primary/10 px-2 py-2.5 text-sm font-medium text-primary md:justify-start md:px-3"><Layers className="h-4 w-4 shrink-0" /><span className="hidden md:block">{t('Painel geral')}</span></div>
            </nav>
          </aside>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="sticky top-14 z-20 border-b border-border/70 bg-background px-2 py-1 md:static">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-9 w-9"
                aria-label={t(adminSidebarOpen ? 'Recolher menu de navegação' : 'Abrir menu de navegação')}
                title={t(adminSidebarOpen ? 'Recolher menu de navegação' : 'Abrir menu de navegação')}
                aria-expanded={adminSidebarOpen}
                aria-controls="admin-navigation"
                onClick={() => {
                  if (!adminSidebarOpen && window.innerWidth < 768 && window.scrollY > 0) window.scrollTo({ top: 0 });
                  setAdminSidebarOpen((open) => !open);
                }}
              >
                {adminSidebarOpen ? <ChevronLeft className="h-5 w-5" /> : <ChevronRight className="h-5 w-5" />}
              </Button>
            </div>
            <main className="min-h-0 min-w-0 flex-1 md:overflow-y-auto"><SuperAdminPanel /></main>
          </div>
        </div>
      ) : (
        <main className="min-w-0">
          {screen === 'merchant' && <MerchantPanel />}
        </main>
      )}
    </div>
  );
}

function AuthenticatedApp() {
  const { user, loading } = useAuth();
  const { t } = useLanguage();
  if (loading) return <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">{t('Verificando sessão...')}</div>;
  if (!user) return <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} storageKey="kito-pdv-theme"><LoginPage /></ThemeProvider>;
  return (
    <AppProvider key={user.id}>
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} storageKey="kito-pdv-theme">
        <AppContent />
      </ThemeProvider>
    </AppProvider>
  );
}

/** Private panel (route "/"): requires a session. */
export function PrivateApp() {
  const { search } = useLocation();
  const legacyTrackingToken = new URLSearchParams(search).get('acompanhar');
  if (legacyTrackingToken) return <Navigate to={`/acompanhar/${encodeURIComponent(legacyTrackingToken)}`} replace />;

  return (
    <AuthProvider>
      <GoogleCalendarReturn />
      <AuthenticatedApp />
    </AuthProvider>
  );
}
