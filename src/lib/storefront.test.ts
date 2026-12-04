import { describe, expect, it } from 'vitest';
import { getStorefrontSettings, isSafeExternalUrl } from './storefront';

describe('storefront settings', () => {
  it('keeps older stores on the standard template and supplies optional sections', () => {
    const settings = getStorefrontSettings();

    expect(settings.template).toBe('standard');
    expect(settings.sections.map((section) => section.id)).toEqual(['about', 'social', 'location', 'info']);
    expect(settings.sections.every((section) => !section.enabled)).toBe(true);
  });

  it('preserves configured and custom sections while restoring any missing presets', () => {
    const settings = getStorefrontSettings({
      template: 'custom',
      tagline: 'Bem-vindo',
      sections: [
        { id: 'about', type: 'about', title: 'Nossa história', enabled: true, content: 'Desde 2020' },
        { id: 'custom-1', type: 'custom', title: 'Nossa promessa', enabled: true, content: 'Qualidade sempre' },
      ],
    });

    expect(settings.template).toBe('custom');
    expect(settings.tagline).toBe('Bem-vindo');
    expect(settings.sections.find((section) => section.id === 'about')?.content).toBe('Desde 2020');
    expect(settings.sections).toHaveLength(5);
    expect(settings.sections[4]?.id).toBe('custom-1');
  });
});

describe('public links', () => {
  it('allows web links and rejects non-web protocols', () => {
    expect(isSafeExternalUrl('https://example.com')).toBe(true);
    expect(isSafeExternalUrl('http://example.com')).toBe(true);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('not a url')).toBe(false);
  });
});
