export const SKINS = [
  { id: 'default', label: 'Esencia', description: 'Estilo visual original de CUÁDRATE con tonos petróleo y esmeralda.' },
  { id: 'flox', label: 'Vanguardia', description: 'Estilo moderno de alto contraste con acentos índigo y cifras amplias.' },
  { id: 'fiscalpro', label: 'Fiscal Pro', description: 'Estilo financiero ligero y optimizado para comprobantes fiscales e-CF.' },
];

export const SKIN_STORAGE_KEY = 'devs_erp_skin';
export const COMPANY_SKIN_STORAGE_KEY = 'devs_erp_company_skin';

export function normalizeSkin(value) {
  return value === 'flox' || value === 'fiscalpro' ? value : 'default';
}

export function normalizeUserSkin(value) {
  return value === 'default' || value === 'flox' || value === 'fiscalpro' || value === 'company' ? value : 'company';
}
export function resolveSkin(userChoice, companySkin) {
  const choice = normalizeUserSkin(userChoice);
  return choice === 'company' ? normalizeSkin(companySkin) : choice;
}
