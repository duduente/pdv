import { useLanguage } from '@/i18n';

export function LanguageSelector({ className = '' }: { className?: string }) {
  const { language, setLanguage, t } = useLanguage();

  return (
    <label className={`inline-flex items-center gap-2 text-sm ${className}`}>
      <span className="sr-only">{t('Idioma')}</span>
      <select
        aria-label={t('Idioma')}
        value={language}
        onChange={(event) => {
          const value = event.target.value;
          if (value === 'pt-BR' || value === 'en' || value === 'es') setLanguage(value);
        }}
        className="h-9 rounded-md border border-input bg-background px-2 text-foreground"
      >
        <option value="pt-BR">Português</option>
        <option value="en">English</option>
        <option value="es">Español</option>
      </select>
    </label>
  );
}
