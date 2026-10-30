import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './lib/auth';
import { ToastProvider } from './components/ui';
import './fonts.css';
import './styles.css';
import { installNumberInputBehavior } from './lib/numberInputs';
import { normalizeSkin, normalizeUserSkin, resolveSkin, SKIN_STORAGE_KEY } from './lib/skin.mjs';

import { SkinProvider } from './lib/skin-context';

installNumberInputBehavior();
try {
  const savedTheme = localStorage.getItem('devs_erp_theme');
  if (savedTheme === 'light' || savedTheme === 'dark') document.documentElement.setAttribute('data-theme', savedTheme);
  const skin = resolveSkin(normalizeUserSkin(localStorage.getItem(SKIN_STORAGE_KEY)), normalizeSkin(localStorage.getItem('devs_erp_company_skin')));
  if (skin !== 'default') document.documentElement.setAttribute('data-skin', skin);
} catch { /* tema del sistema */ }

// Al imprimir (facturas, reportes) siempre se usa el tema claro: el papel es blanco aunque la pantalla esté en modo oscuro.
let themeBeforePrint: string | null | undefined;
let skinBeforePrint: string | null | undefined;
window.addEventListener('beforeprint', () => {
  themeBeforePrint = document.documentElement.getAttribute('data-theme');
  skinBeforePrint = document.documentElement.getAttribute('data-skin');
  document.documentElement.setAttribute('data-theme', 'light');
  document.documentElement.removeAttribute('data-skin');
});
window.addEventListener('afterprint', () => {
  if (themeBeforePrint === undefined) return;
  if (themeBeforePrint) document.documentElement.setAttribute('data-theme', themeBeforePrint);
  else document.documentElement.removeAttribute('data-theme');
  if (skinBeforePrint) document.documentElement.setAttribute('data-skin', skinBeforePrint);
  else document.documentElement.removeAttribute('data-skin');
  themeBeforePrint = undefined;
  skinBeforePrint = undefined;
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthProvider>
        <SkinProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </SkinProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);

// Bandera apagada por defecto. El worker publicado solo retira instalaciones antiguas.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      if (import.meta.env.PROD && import.meta.env.VITE_POS_SW_ENABLED === 'true') {
        await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      } else {
        for (const registration of await navigator.serviceWorker.getRegistrations()) {
          const worker = registration.active || registration.waiting || registration.installing;
          if (worker && new URL(worker.scriptURL).pathname === '/sw.js') {
            await registration.update();
            await registration.unregister();
          }
        }
      }
      for (const key of await caches.keys()) if (key.startsWith('devs-erp-pos-')) await caches.delete(key);
    } catch (error) { window.dispatchEvent(new CustomEvent('offline-cleanup-error', { detail: String(error) })); }
  });
}
