import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import {
  normalizeSkin,
  normalizeUserSkin,
  resolveSkin,
  SKIN_STORAGE_KEY,
  COMPANY_SKIN_STORAGE_KEY,
  SKINS,
  type SkinId,
} from './skin.mjs';
import { useAuth } from './auth';

export {
  SKINS,
  SKIN_STORAGE_KEY,
  COMPANY_SKIN_STORAGE_KEY,
  normalizeSkin,
  normalizeUserSkin,
  resolveSkin,
  type SkinId,
};

interface SkinContextValue {
  skin: 'default' | 'flox' | 'fiscalpro';
  skinChoice: string;
  setSkinChoice: (choice: string) => void;
  appliedSkin: 'default' | 'flox' | 'fiscalpro';
  setAppliedSkin: (skin: 'default' | 'flox' | 'fiscalpro') => void;
}

const SkinContext = createContext<SkinContextValue>({
  skin: 'default',
  skinChoice: 'company',
  setSkinChoice: () => {},
  appliedSkin: 'default',
  setAppliedSkin: () => {},
});

export const useSkin = () => useContext(SkinContext);

export function SkinProvider({ children }: { children: ReactNode }) {
  const { company } = useAuth();

  const [skinChoice, setSkinChoiceState] = useState<string>(() => {
    try {
      return normalizeUserSkin(localStorage.getItem(SKIN_STORAGE_KEY));
    } catch {
      return 'company';
    }
  });

  const [cachedCompanySkin, setCachedCompanySkin] = useState<string>(() => {
    try {
      return normalizeSkin(localStorage.getItem(COMPANY_SKIN_STORAGE_KEY));
    } catch {
      return 'default';
    }
  });

  const setSkinChoice = (choice: string) => {
    const normalized = normalizeUserSkin(choice);
    setSkinChoiceState(normalized);
    try {
      localStorage.setItem(SKIN_STORAGE_KEY, normalized);
    } catch {
      /* noop */
    }
  };

  useEffect(() => {
    if (!company?.ui_skin) return;
    const normalized = normalizeSkin(company.ui_skin);
    setCachedCompanySkin(normalized);
    try {
      localStorage.setItem(COMPANY_SKIN_STORAGE_KEY, company.ui_skin);
    } catch {
      /* noop */
    }
  }, [company?.ui_skin]);

  const targetSkin = (resolveSkin(skinChoice, company?.ui_skin || cachedCompanySkin) || 'default') as
    | 'default'
    | 'flox'
    | 'fiscalpro';

  const [appliedSkin, setAppliedSkin] = useState<'default' | 'flox' | 'fiscalpro'>(() => {
    if (typeof document !== 'undefined') {
      const attr = document.documentElement.getAttribute('data-skin');
      return (attr === 'flox' || attr === 'fiscalpro' ? attr : 'default');
    }
    return targetSkin;
  });

  return (
    <SkinContext.Provider
      value={{
        skin: targetSkin,
        skinChoice,
        setSkinChoice,
        appliedSkin,
        setAppliedSkin,
      }}
    >
      {children}
    </SkinContext.Provider>
  );
}
