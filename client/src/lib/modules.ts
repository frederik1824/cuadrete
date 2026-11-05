import { useAuth, type Company, type ContractModuleKey } from './auth';

// Solo para mostrar u ocultar menús: el servidor vuelve a comprobar con requireModule.
export const hasModule = (company: Company | null | undefined, ...keys: ContractModuleKey[]) =>
  keys.some((key) => company?.modules?.[key] === true);

export function useModule(...keys: ContractModuleKey[]) {
  const { company } = useAuth();
  return hasModule(company, ...keys);
}
