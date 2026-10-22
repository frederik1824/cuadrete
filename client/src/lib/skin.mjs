export const SKINS = [
  { id: 'default', label: 'CUÁDRATE', description: 'Estilo visual predeterminado de CUÁDRATE.' },
  { id: 'flox', label: 'FLOX', description: 'Estilo visual FLOX.' },
];

export const SKIN_STORAGE_KEY = 'devs_erp_skin';
export const COMPANY_SKIN_STORAGE_KEY = 'devs_erp_company_skin';

export function normalizeSkin(value) {
  return value === 'flox' ? 'flox' : 'default';
}

export function normalizeUserSkin(value) { return value === 'default' || value === 'flox' || value === 'company' ? value : 'company'; }
export function resolveSkin(userChoice, companySkin) {
  const choice = normalizeUserSkin(userChoice);
  return choice === 'company' ? normalizeSkin(companySkin) : choice;
}
