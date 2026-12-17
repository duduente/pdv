import { Building2, LogOut, UserRound, Check, Sun, Moon } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useApp } from '@/store';
import { useAuth } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/i18n';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export function UserMenu() {
  const { user, logout } = useAuth();
  const { currentProfile, establishments, setProfile } = useApp();
  const { theme, setTheme } = useTheme();
  const { t } = useLanguage();

  if (!user) return null;

  return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="shrink-0 rounded-lg" aria-label={t('Abrir menu do usuário')} title={t('Abrir menu do usuário')}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><UserRound className="h-4 w-4" /></span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="bottom" className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto">
          <DropdownMenuLabel>
            <p className="truncate text-sm font-semibold">{user.displayName}</p>
            <p className="text-xs font-normal text-muted-foreground">{user.role === 'super-admin' ? 'Super Admin' : `@${user.username}`}</p>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><Building2 className="h-3.5 w-3.5" />{t('Estabelecimentos permitidos')}</DropdownMenuLabel>
          {user.role === 'super-admin' && (
            <DropdownMenuItem onClick={() => setProfile('super-admin')}>
              {currentProfile === 'super-admin' ? <Check className="mr-2 h-4 w-4" /> : <span className="mr-2 h-4 w-4" />}
              {t('Painel Super Admin')}
            </DropdownMenuItem>
          )}
          {establishments.map((establishment) => (
            <DropdownMenuItem key={establishment.id} onClick={() => setProfile(establishment.slug)}>
              {currentProfile === establishment.slug ? <Check className="mr-2 h-4 w-4" /> : <span className="mr-2 h-4 w-4" />}
              <span className="truncate">{establishment.name}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{t('Tema')}</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => setTheme('light')}>
            {theme === 'light' ? <Check className="mr-2 h-4 w-4" /> : <Sun className="mr-2 h-4 w-4" />}
            {t('Claro')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setTheme('dark')}>
            {theme === 'dark' ? <Check className="mr-2 h-4 w-4" /> : <Moon className="mr-2 h-4 w-4" />}
            {t('Escuro')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={logout}><LogOut className="mr-2 h-4 w-4" />{t('Sair')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
  );
}