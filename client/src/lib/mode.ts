import { useAuth } from './auth';
import { api } from './api';

export type UiMode = 'simple' | 'advanced';

export function useUiMode() {
  const { company, user, setCompany } = useAuth();
  const mode: UiMode = company?.ui_mode === 'simple' ? 'simple' : 'advanced';
  const canChange = user?.role === 'admin';

  const changeMode = async (nextMode: UiMode) => {
    if (!canChange) throw new Error('Solo un administrador puede cambiar el modo.');
    const result = await api.put<{ ui_mode: UiMode; ui_mode_pending: number }>('/company/ui-mode', { mode: nextMode });
    if (company) setCompany({ ...company, ...result });
  };

  return {
    mode,
    isSimple: mode === 'simple',
    isAdvanced: mode === 'advanced',
    pending: Boolean(company?.ui_mode_pending),
    canChange,
    setMode: changeMode,
  };
}
