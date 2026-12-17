import { useCallback, useEffect, useRef, useState } from 'react';
import type { PublicLoadResult, PublicUnavailableStatus } from '@/lib/publicStore';

export type PublicPageState<T> =
  | { kind: 'loading' }
  | { kind: 'ok'; data: T }
  | { kind: 'unavailable'; status: PublicUnavailableStatus }
  | { kind: 'error' };

/** Loads a store's public data by slug; `reload()` refreshes it (silently when data is already shown). */
export function usePublicPage<T>(slug: string | undefined, loader: (slug: string) => Promise<PublicLoadResult<T>>) {
  const [state, setState] = useState<PublicPageState<T>>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    if (!slug) {
      setState({ kind: 'unavailable', status: 'not_found' });
      return;
    }
    let active = true;
    setState((current) => (current.kind === 'ok' ? current : { kind: 'loading' }));
    loaderRef.current(slug)
      .then((result) => {
        if (!active) return;
        setState(result.status === 'ok' ? { kind: 'ok', data: result.data } : { kind: 'unavailable', status: result.status });
      })
      .catch((error: unknown) => {
        if (active) {
          console.error('Falha ao carregar página pública:', error);
          setState((current) => (current.kind === 'ok' ? current : { kind: 'error' }));
        }
      });
    return () => { active = false; };
  }, [slug, attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  return { state, reload };
}
