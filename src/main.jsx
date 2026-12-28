import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { WorkspaceProvider } from './contexts/WorkspaceContext';
import { adoptStoredPairing, startDesktop } from './lib/wsFetch.js';
import { watchForMissingScripts } from './lib/missingScriptNotice.js';
import { normalizeEntryAddress } from '../lib/url-state.js';
import { DialogProvider } from './components/ui/DialogProvider.jsx';
import '@fontsource-variable/inter';
import './index.css';
import './display.css';

normalizeEntryAddress(window);
watchForMissingScripts();
const isMobile = window.location.pathname.startsWith('/m');
if (isMobile) adoptStoredPairing();
const Root = isMobile
  ? React.lazy(() => import('./mobile/MobileApp'))
  : React.lazy(() => import('./App'));

async function mount() {
  if (!isMobile) await startDesktop();
  ReactDOM.createRoot(document.getElementById('root')).render(
    <WorkspaceProvider>
      <DialogProvider>
        <Suspense fallback={null}>
          <Root />
        </Suspense>
      </DialogProvider>
    </WorkspaceProvider>
  );
}
mount();
