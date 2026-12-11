import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { Toaster } from './components/ui/sonner';
import { LanguageProvider } from './i18n';
import { appRoutes, routerFuture } from './routes/appRoutes';

const router = createBrowserRouter(appRoutes, { future: routerFuture });

function App() {
  return (
    <LanguageProvider>
      <RouterProvider router={router} future={{ v7_startTransition: true }} />
      <Toaster position="top-right" richColors />
    </LanguageProvider>
  );
}

export default App;
