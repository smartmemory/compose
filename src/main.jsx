import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { WorkspaceProvider } from './contexts/WorkspaceContext';
import { startDesktop } from './lib/wsFetch.js';
import { DialogProvider } from './components/ui/DialogProvider.jsx';
import '@fontsource-variable/inter';
import './index.css';

const isMobile = window.location.pathname.startsWith('/m');
const desktopReady = isMobile ? null : startDesktop();
const Root = isMobile
  ? React.lazy(() => import('./mobile/MobileApp'))
  : React.lazy(async () => {
      const app = await import('./App');
      await desktopReady;
      return app;
    });

ReactDOM.createRoot(document.getElementById('root')).render(
  <WorkspaceProvider>
    <DialogProvider>
      <Suspense fallback={null}>
        <Root />
      </Suspense>
    </DialogProvider>
  </WorkspaceProvider>
);
