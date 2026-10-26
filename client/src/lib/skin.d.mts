export type SkinId = 'default' | 'flox' | 'fiscalpro';
export const SKINS: { id: SkinId; label: string; description: string }[];
export const SKIN_STORAGE_KEY: 'devs_erp_skin';
export const COMPANY_SKIN_STORAGE_KEY: 'devs_erp_company_skin';
export type UserSkinChoice = SkinId | 'company';
export function normalizeSkin(value: unknown): SkinId;
export function normalizeUserSkin(value: unknown): UserSkinChoice;
export function resolveSkin(userChoice: unknown, companySkin: unknown): SkinId;
