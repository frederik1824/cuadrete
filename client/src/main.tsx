import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './lib/auth';
import { ToastProvider } from './components/ui';
import './fonts.css';
import './styles.css';
import { installNumberInputBehavior } from './lib/numberInputs';

installNumberInputBehavior();
try {
  const savedTheme = localStorage.getItem('devs_erp_theme');
  if (savedTheme === 'light' || savedTheme === 'dark') document.documentElement.setAttribute('data-theme', savedTheme);
} catch { /* tema del sistema */ }

// Al imprimir (facturas, reportes) siempre se usa el tema claro: el papel es blanco aunque la pantalla esté en modo oscuro.
let themeBeforePrint: string | null | undefined;
window.addEventListener('beforeprint', () => {
  themeBeforePrint = document.documentElement.getAttribute('data-theme');
  document.documentElement.setAttribute('data-theme', 'light');
});
window.addEventListener('afterprint', () => {
  if (themeBeforePrint === undefined) return;
  if (themeBeforePrint) document.documentElement.setAttribute('data-theme', themeBeforePrint);
  else document.documentElement.removeAttribute('data-theme');
  themeBeforePrint = undefined;
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
