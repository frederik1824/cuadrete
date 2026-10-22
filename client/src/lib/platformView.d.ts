export type PlatformView = 'platform' | 'company';
export function resolvePlatformView(value: string | null): PlatformView;
export function readPlatformView(storage: Pick<Storage, 'getItem'>): PlatformView;
export function clearPlatformView(storage: Pick<Storage, 'removeItem'>): void;
