export function resolvePlatformView(value) {
  return value === 'company' ? 'company' : 'platform';
}

export function readPlatformView(storage) {
  try { return resolvePlatformView(storage.getItem('devs_erp_platform_view')); }
  catch { return 'platform'; }
}

export function clearPlatformView(storage) {
  try { storage.removeItem('devs_erp_platform_view'); } catch { /* storage unavailable */ }
}
