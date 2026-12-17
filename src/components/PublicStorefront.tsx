import { Facebook, Globe2, MapPin, Instagram, Music2 } from 'lucide-react';
import type { Establishment, StorefrontSection } from '@/types';
import { getStorefrontSettings, isSafeExternalUrl } from '@/lib/storefront';
import { useLanguage } from '@/i18n';

export function PublicStorefrontHero({
  establishment,
  pageType,
  subtitle,
  detail,
}: {
  establishment: Establishment;
  pageType: 'menu' | 'booking';
  subtitle: string;
  detail: string;
}) {
  const { t } = useLanguage();
  const settings = getStorefrontSettings(establishment.theme.storefront);
  const customized = settings.template === 'custom';
  const coverIsSafe = settings.coverImage.startsWith('data:image/jpeg;base64,') || isSafeExternalUrl(settings.coverImage);
  const hasCover = customized && Boolean(settings.coverImage) && coverIsSafe;

  return (
    <section
      className="relative overflow-hidden rounded-3xl border shadow-sm"
      style={{
        backgroundColor: hasCover ? '#172033' : customized ? establishment.theme.accentColor : '#fff',
        backgroundImage: hasCover
          ? `linear-gradient(90deg, rgba(15, 23, 42, .82), rgba(15, 23, 42, .24)), url("${settings.coverImage}")`
          : undefined,
        backgroundPosition: 'center',
        backgroundSize: 'cover',
      }}
    >
      <div className={`flex min-h-52 flex-col justify-between gap-5 p-6 sm:min-h-60 sm:flex-row sm:items-end sm:p-9 ${customized ? 'text-white' : ''}`}>
        <div className="min-w-0 max-w-2xl break-words">
          <p
            className={`mb-2 text-sm font-semibold uppercase tracking-[0.18em] ${customized ? 'text-white/80' : ''}`}
            style={!customized ? { color: establishment.theme.accentColor } : undefined}
          >
            {t(pageType === 'menu' ? 'Peça agora' : 'Agendamento online')}
          </p>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{establishment.name}</h1>
          <p className={`mt-3 max-w-xl text-sm leading-6 sm:text-base ${customized ? 'text-white/90' : 'text-slate-600'}`}>
            {settings.tagline.trim() || t(subtitle)}
          </p>
        </div>
        <span className={`max-w-full w-fit break-words rounded-full px-3 py-1.5 text-sm ${customized ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-600'}`}>
          {detail}
        </span>
      </div>
    </section>
  );
}

export function PublicStorefrontSections({ establishment }: { establishment: Establishment }) {
  const { t } = useLanguage();
  const sections = getStorefrontSettings(establishment.theme.storefront).sections.filter((section) => {
    if (!section.enabled) return false;
    if (section.type === 'social') {
      return [section.instagram, section.facebook, section.tiktok, section.website].some((url) => url && isSafeExternalUrl(url));
    }
    if (section.type === 'location') return Boolean(section.address?.trim() || (section.mapsUrl && isSafeExternalUrl(section.mapsUrl)));
    return Boolean(section.content.trim());
  });
  if (!sections.length) return null;

  return (
    <aside className="mt-10 grid gap-4 sm:grid-cols-2" aria-label={t('Informações da loja')}>
      {sections.map((section) => <SectionCard key={section.id} section={section} />)}
    </aside>
  );
}

function SectionCard({ section }: { section: StorefrontSection }) {
  const { t } = useLanguage();
  const socialLinks = [
    { label: 'Instagram', value: section.instagram, icon: Instagram },
    { label: 'Facebook', value: section.facebook, icon: Facebook },
    { label: 'TikTok', value: section.tiktok, icon: Music2 },
    { label: 'Site', value: section.website, icon: Globe2 },
  ].filter((link) => link.value && isSafeExternalUrl(link.value));
  const mapUrl = section.mapsUrl && isSafeExternalUrl(section.mapsUrl) ? section.mapsUrl : '';

  return (
    <section className="min-w-0 break-words rounded-2xl border bg-white p-5 shadow-sm">
      <h2 className="mb-2 font-semibold text-slate-900">{t(section.title)}</h2>
      {section.content && <p className="whitespace-pre-line text-sm leading-6 text-slate-600">{section.content}</p>}
      {section.type === 'location' && section.address && (
        <div className="mt-3 flex items-start gap-2 text-sm text-slate-600">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{section.address}</span>
        </div>
      )}
      {section.type === 'location' && mapUrl && (
        <a className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline" href={mapUrl} target="_blank" rel="noreferrer">
          <MapPin className="h-4 w-4" /> {t('Ver no mapa')}
        </a>
      )}
      {section.type === 'social' && socialLinks.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {socialLinks.map(({ label, value, icon: Icon }) => (
            <a key={label} className="inline-flex items-center gap-2 rounded-full border px-3 py-2 text-sm text-slate-700 hover:bg-slate-50" href={value} target="_blank" rel="noreferrer">
              <Icon className="h-4 w-4" /> {t(label)}
            </a>
          ))}
        </div>
      )}
    </section>
  );
}
