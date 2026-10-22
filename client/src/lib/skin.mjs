export const SKINS = [
  { id: 'default', label: 'CUÁDRATE', description: 'Estilo visual predeterminado de CUÁDRATE.' },
  { id: 'flox', label: 'FLOX', description: 'Estilo visual FLOX.' },
];

export const SKIN_STORAGE_KEY = 'devs_erp_skin';

export function normalizeSkin(value) {
  return value === 'flox' ? 'flox' : 'default';
}
