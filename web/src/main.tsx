import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { createBrowserRuntime } from './runtime/browser';
import '@fontsource-variable/anek-latin/wdth.css';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
// Created once, outside React, so StrictMode's double effects cannot open an account twice.
const runtime = createBrowserRuntime();
if (!location.pathname.startsWith('/dev/')) runtime.start();
createRoot(root).render(
  <StrictMode>
    <App runtime={runtime} />
  </StrictMode>,
);
