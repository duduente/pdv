export type PublicPageType = 'agendar' | 'cardapio';

function publicOrigin() {
  const configured = import.meta.env.VITE_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin;
    } catch {
      // Invalid configuration falls back to the current origin.
    }
  }
  return window.location.origin;
}

/** Path of a store's public page, e.g. /cardapio/burger-house. */
export function publicPath(type: PublicPageType, slug: string) {
  return `/${type}/${encodeURIComponent(slug)}`;
}

/** Full, shareable URL of a store's public page. */
export function buildPublicUrl(type: PublicPageType, slug: string) {
  return `${publicOrigin()}${publicPath(type, slug)}`;
}

/** Full URL of the public order tracking page. */
export function buildTrackingUrl(token: string) {
  return `${publicOrigin()}/acompanhar/${encodeURIComponent(token)}`;
}

/** Opens a store's public page in a new tab, isolated from the panel. */
export function openPublicPage(type: PublicPageType, slug: string) {
  window.open(buildPublicUrl(type, slug), '_blank', 'noopener,noreferrer');
}

/** Copies text to the clipboard, with a fallback for browsers without the async Clipboard API. */
export async function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  const copied = document.execCommand('copy');
  field.remove();
  if (!copied) throw new Error('Não foi possível copiar o link.');
}
