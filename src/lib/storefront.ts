import type { StorefrontSection, StorefrontSettings } from '@/types';

export const STOREFRONT_SECTION_PRESETS: StorefrontSection[] = [
  { id: 'about', type: 'about', title: 'Sobre a empresa', enabled: false, content: '' },
  { id: 'social', type: 'social', title: 'Redes sociais', enabled: false, content: '' },
  { id: 'location', type: 'location', title: 'Onde estamos', enabled: false, content: '' },
  { id: 'info', type: 'info', title: 'Informações úteis', enabled: false, content: '' },
];

export function getStorefrontSettings(settings?: Partial<StorefrontSettings>): StorefrontSettings {
  const sections = settings?.sections ?? [];
  const configuredById = new Map(sections.map((section) => [section.id, section]));
  const presets = STOREFRONT_SECTION_PRESETS.map((preset) => ({
    ...preset,
    ...configuredById.get(preset.id),
  }));
  const customSections = sections.filter((section) => !STOREFRONT_SECTION_PRESETS.some((preset) => preset.id === section.id));

  return {
    template: settings?.template === 'custom' ? 'custom' : 'standard',
    coverImage: settings?.coverImage ?? '',
    tagline: settings?.tagline ?? '',
    sections: [...presets, ...customSections],
  };
}

export function isSafeExternalUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}
