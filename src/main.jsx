import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { WorkspaceProvider } from './contexts/WorkspaceContext';
import { adoptStoredPairing } from './lib/wsFetch.js';
import { DialogProvider } from './components/ui/DialogProvider.jsx';
import '@fontsource-variable/inter';
import './index.css';

const isMobile = window.location.pathname.startsWith('/m');
// COMP-OVERVIEW-4: the desktop shell signs in with this browser's device pairing when it has one.
if (!isMobile) adoptStoredPairing();
const Root = isMobile
  ? React.lazy(() => import('./mobile/MobileApp'))
  : React.lazy(() => import('./App'));

ReactDOM.createRoot(document.getElementById('root')).render(
  <WorkspaceProvider>
    <DialogProvider>
      <Suspense fallback={null}>
        <Root />
      </Suspense>
    </DialogProvider>
  </WorkspaceProvider>
);
