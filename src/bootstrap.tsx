import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { initAnalytics } from './services/analytics'
import { discordRuntime } from './discord/runtime'

// The app itself. Loaded by main.tsx — after the Discord Activity start-up when the game
// runs inside Discord (src/discord/boot.ts), straight away otherwise.

initAnalytics()

// When a new deploy replaces hashed JS chunks, any lazy-load of the old chunk
// URLs will fail. Catch it globally and reload to pick up the new assets.
window.addEventListener('unhandledrejection', (e) => {
  const msg = String((e.reason as Error)?.message ?? '');
  // Only chunk-load failures. A bare "Failed to fetch" is any failed network request
  // (Datamuse, dictionary, IP lookup…) and used to reload the page mid-game.
  if (
    msg.includes('dynamically imported module') ||
    msg.includes('Importing a module script failed')
  ) {
    window.location.reload();
  }
});

// Installable PWA / Play Store app (public/sw.js only adds an offline page; it caches nothing else).
// Production builds only, so the dev server and emulators never run a worker.
// Not inside Discord: the Activity runs on Discord's host, where our worker doesn't belong.
// This module loads after main.tsx, so the page's load event may already have fired.
if (import.meta.env.PROD && 'serviceWorker' in navigator && !discordRuntime.active) {
  const register = () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
