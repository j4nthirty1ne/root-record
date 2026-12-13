import './styles.css';
import './i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createBrowserRouter } from 'react-router';
import { IS_EMBEDDED } from './lib/env';
import { FEATURES, loadFeatures } from './lib/features';
import { PrefsProvider } from './lib/prefs';
import { listenRemote } from './lib/remote';
import { initZoom } from './lib/zoom';
import { ExchangeProvider } from './realtime/ExchangeProvider';
import Home from './routes/Home';

const Presenter = lazy(() => import('./routes/Presenter'));
const Hospital = lazy(() => import('./routes/Hospital'));
const Commune = lazy(() => import('./routes/Commune'));
const Certificate = lazy(() => import('./routes/Certificate'));
const Citizen = lazy(() => import('./routes/Citizen'));
const Portal = lazy(() => import('./routes/Portal'));
const School = lazy(() => import('./routes/School'));
const IdOffice = lazy(() => import('./routes/IdOffice'));
const PassportOffice = lazy(() => import('./routes/Passport'));
const Police = lazy(() => import('./routes/Police'));
const Verify = lazy(() => import('./routes/Verify'));
const Exchange = lazy(() => import('./routes/Exchange'));
const KbachPreview = lazy(() => import('./routes/KbachPreview'));

const queryClient = new QueryClient({
  defaultOptions: {
    // Backend may be slow during a demo: retry once, never crash, keep showing old data.
    queries: { retry: 1, staleTime: 2_000, refetchOnWindowFocus: false },
  },
});

const page = (el: React.ReactNode) => <Suspense fallback={<div className="p-8 text-slate-500">…</div>}>{el}</Suspense>;

// The family book (/police) is a prototype outside the MVP: the route exists only with the feature on.
const routes = () => [
  { path: '/', element: <Home /> },
  { path: '/presenter', element: page(<Presenter />) },
  { path: '/hospital', element: page(<Hospital />) },
  { path: '/commune', element: page(<Commune />) },
  { path: '/commune/certificate/:rootRecordId', element: page(<Certificate />) },
  { path: '/citizen', element: page(<Citizen />) },
  { path: '/portal', element: page(<Portal />) },
  { path: '/portal/certificate/:rootRecordId', element: page(<Certificate from="portal" />) },
  { path: '/school', element: page(<School />) },
  { path: '/id-office', element: page(<IdOffice />) },
  { path: '/passport', element: page(<PassportOffice />) },
  ...(FEATURES.familyBook ? [{ path: '/police', element: page(<Police />) }] : []),
  { path: '/verify', element: page(<Verify />) },
  { path: '/exchange', element: page(<Exchange />) },
  // Dev page: the portal's Kbach ornaments at several sizes.
  { path: '/kbach-preview', element: page(<KbachPreview />) },
  { path: '*', element: <Home /> },
];

initZoom();

function start() {
  const router = createBrowserRouter(routes());
  // Presenter: move this pane to another URL of the same screen without reloading it (keeps toasts and scroll).
  if (IS_EMBEDDED) {
    listenRemote<{ url: string }>('pane.navigate', async ({ url }) => {
      await router.navigate(url, { replace: true });
    });
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <PrefsProvider>
          <ExchangeProvider>
            <RouterProvider router={router} />
          </ExchangeProvider>
        </PrefsProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

// Which prototype features are on decides the routes and the presenter's steps: read it before the first render.
void loadFeatures().then(start);
