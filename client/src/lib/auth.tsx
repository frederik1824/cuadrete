import { clearOfflineData } from './pos-offline';
import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken } from './api';
import { clearPlatformView, readPlatformView } from './platformView.js';

export type ModuleKey = 'sales' | 'purchases' | 'contacts' | 'inventory' | 'banks' | 'accounting' | 'reports' | 'settings' | 'pos' | 'fixed_assets' | 'ecf' | 'payroll' | 'projects' | 'apu' | 'hospitality';
export type User = { id: number; name: string; email: string; role: string; company_id: number; email_verified_at?: string | null; legal_pending?: { slug: string; title: string; version: string }[]; platform_admin?: boolean; mfa_enabled?: boolean; mfa_verified?: boolean; permissions: Record<ModuleKey, 'none' | 'read' | 'write'>; profile: { id: number | null; name: string } };
export type Company = { id: number; name: string; logo?: string | null; rnc?: string; address?: string; city?: string; phone?: string; email?: string; currency: string; invoice_terms?: string; trade_name?: string; website?: string; regime?: string; ui_mode?: 'simple' | 'advanced'; ui_mode_pending?: number; ui_skin?: 'default' | 'flox' | 'fiscalpro'; modules?: Partial<Record<ContractModuleKey, boolean>> };
// Módulos contratables por empresa (no confundir con ModuleKey de permisos por rol).
export type ContractModuleKey = 'projects' | 'apu' | 'hospitality_restaurant' | 'hospitality_bar';

type Ctx = {
  user: User | null;
  company: Company | null;
  ready: boolean;
  login: (email: string, password: string) => Promise<any>;
  finishLogin: (data: { token: string; user: User; company: Company }) => void;
  /** Devuelve true si la cuenta quedó pendiente de verificar el correo (no hay sesión todavía). */
  register: (data: Record<string, unknown>) => Promise<boolean>;
  logout: () => void;
  setCompany: (c: Company) => void;
  updateUser: (changes: Partial<User>) => void;
  platformView: 'platform' | 'company';
  setPlatformView: (view: 'platform' | 'company') => void;
};

export function initialPlatformView(): 'platform' | 'company' {
  try { return readPlatformView(window.sessionStorage); } catch { return 'platform'; }
}

const AuthCtx = createContext<Ctx>(null as unknown as Ctx);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [ready, setReady] = useState(false);
  const [platformView, setPlatformViewState] = useState<'platform' | 'company'>(initialPlatformView);

  useEffect(() => {
    if (!company?.ui_skin) return;
    try { localStorage.setItem('devs_erp_company_skin', company.ui_skin); } catch { /* noop */ }
  }, [company?.ui_skin]);

  const setPlatformView = (view: 'platform' | 'company') => {
    setPlatformViewState(view);
    try { sessionStorage.setItem('devs_erp_platform_view', view); } catch { /* noop */ }
  };

  const resetPlatformView = () => {
    setPlatformViewState('platform');
    try { clearPlatformView(sessionStorage); } catch { /* noop */ }
  };

  useEffect(() => {
    if (user?.platform_admin && user.mfa_verified) setPlatformViewState(initialPlatformView());
  }, [user?.id, user?.platform_admin, user?.mfa_verified]);

  useEffect(() => {
    clearOfflineData().catch((e) => window.dispatchEvent(new CustomEvent('offline-cleanup-error', { detail: e.message })));
    if (!getToken()) { setReady(true); return; }
    api.get('/auth/me')
      .then((d) => { setUser(d.user); setCompany(d.company); })
      .catch(() => { setToken(null); resetPlatformView(); })
      .finally(() => setReady(true));
  }, []);

  const accept = (d: { token: string; user: User; company: Company }) => {
    resetPlatformView();
    setToken(d.token);
    setUser(d.user);
    setCompany(d.company);
  };

  return (
    <AuthCtx.Provider value={{
      user, company, ready, setCompany, platformView, setPlatformView, updateUser: (changes) => setUser((current) => current ? { ...current, ...changes } : current),
      login: async (email, password) => { const result = await api.post('/auth/login', { email, password }); if (result.token) accept(result); return result; },
      finishLogin: accept,
      register: async (data) => {
        const result = await api.post('/auth/register', data);
        if (result.needs_verification) return true;
        accept(result);
        return false;
      },
      logout: () => {
        clearOfflineData().catch((e) => window.dispatchEvent(new CustomEvent('offline-cleanup-error', { detail: e.message })));
        api.post('/auth/logout').catch(() => {});
        try {
          const skin = company?.ui_skin || localStorage.getItem('devs_erp_company_skin');
          if (skin === 'flox') document.documentElement.setAttribute('data-skin', 'flox');
          else document.documentElement.removeAttribute('data-skin');
        } catch { document.documentElement.removeAttribute('data-skin'); }
        resetPlatformView();
        setToken(null);
        setUser(null);
        setCompany(null);
      },
    }}>
      {children}
    </AuthCtx.Provider>
  );
}
