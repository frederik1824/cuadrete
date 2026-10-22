export type SkinId = 'default' | 'flox';
export const SKINS: { id: SkinId; label: string; description: string }[];
export const SKIN_STORAGE_KEY: 'devs_erp_skin';
export function normalizeSkin(value: unknown): SkinId;
