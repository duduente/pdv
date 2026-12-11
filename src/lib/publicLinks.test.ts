// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPublicUrl, buildTrackingUrl, copyText, openPublicPage, publicPath } from './publicLinks';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('public links', () => {
  it('builds full URLs from the current origin', () => {
    expect(publicPath('agendar', 'barbearia-estilo')).toBe('/agendar/barbearia-estilo');
    expect(buildPublicUrl('agendar', 'barbearia-estilo')).toBe(`${window.location.origin}/agendar/barbearia-estilo`);
    expect(buildPublicUrl('cardapio', 'burger-house')).toBe(`${window.location.origin}/cardapio/burger-house`);
    expect(buildTrackingUrl('abc')).toBe(`${window.location.origin}/acompanhar/abc`);
  });

  it('uses the configured production domain when present', () => {
    vi.stubEnv('VITE_PUBLIC_APP_URL', 'https://pdv.example.com/');
    expect(buildPublicUrl('cardapio', 'burger-house')).toBe('https://pdv.example.com/cardapio/burger-house');
  });

  it('ignores an invalid configured domain', () => {
    vi.stubEnv('VITE_PUBLIC_APP_URL', 'javascript:alert(1)');
    expect(buildPublicUrl('agendar', 'loja')).toBe(`${window.location.origin}/agendar/loja`);
  });

  it('encodes unexpected characters in the slug', () => {
    expect(publicPath('agendar', 'a b/c')).toBe('/agendar/a%20b%2Fc');
  });

  it('opens the public page in an isolated new tab', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    openPublicPage('cardapio', 'burger-house');
    expect(open).toHaveBeenCalledWith(`${window.location.origin}/cardapio/burger-house`, '_blank', 'noopener,noreferrer');
  });

  it('copies with the Clipboard API when available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await copyText('https://x/agendar/a');
    expect(writeText).toHaveBeenCalledWith('https://x/agendar/a');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  });

  it('falls back to a temporary text field without the Clipboard API', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    const execCommand = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    await copyText('https://x/cardapio/a');
    expect(execCommand).toHaveBeenCalledWith('copy');
    execCommand.mockReturnValue(false);
    await expect(copyText('https://x/cardapio/a')).rejects.toThrow();
  });
});
