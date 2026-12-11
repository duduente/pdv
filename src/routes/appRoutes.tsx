import type { RouteObject } from 'react-router-dom';
import { PrivateApp } from '@/PrivateApp';
import {
  PublicBookingRoute, PublicLayout, PublicMenuRoute, PublicNotFoundRoute, PublicTrackingRoute,
} from './PublicRoutes';

/**
 * Application routes.
 * - /agendar/:slug, /cardapio/:slug and /acompanhar/:token are public (no login).
 * - / is the private panel (login required).
 * - Any other path shows "page not found".
 */
export const appRoutes: RouteObject[] = [
  { path: '/', element: <PrivateApp /> },
  {
    element: <PublicLayout />,
    children: [
      { path: '/agendar/:slug', element: <PublicBookingRoute /> },
      { path: '/cardapio/:slug', element: <PublicMenuRoute /> },
      { path: '/acompanhar/:token', element: <PublicTrackingRoute /> },
      { path: '*', element: <PublicNotFoundRoute /> },
    ],
  },
];

export const routerFuture = {
  v7_relativeSplatPath: true,
  v7_fetcherPersist: true,
  v7_normalizeFormMethod: true,
  v7_partialHydration: true,
  v7_skipActionErrorRevalidation: true,
} as const;
