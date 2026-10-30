/**
 * POS sin conexión deshabilitado: no hay almacenamiento ni sincronización de ventas.
 * La versión WIP guardaba en IndexedDB `devs_erp_pos_offline` catálogo (precios,
 * clientes e impuestos), ventas pendientes (contacto, líneas, pagos) e historial.
 * No usaba localStorage. Se purgan los tres almacenes al arrancar y cerrar sesión.
 * Rehabilitar requiere aislamiento empresa/usuario, clave estable por venta,
 * borrado confirmado tras sincronizar y revisión de conflictos de precio/existencia.
 */
export const POS_OFFLINE_ENABLED = false;
export interface OfflineSale {
  offline_id: string;
  created_at: string;
  shift_id: number;
  register_id: number;
  total: number;
  item_count: number;
  contact_name: string;
  body: any;
  receipt_data: {
    temp_number: string;
    items: Array<{ name: string; quantity: number; price: number; total: number }>;
    subtotal: number;
    taxes: number;
    total: number;
    payments: Array<{ method: string; amount: number }>;
    change: number;
  };
  synced?: boolean;
  sync_error?: string;
  invoice_id?: number;
  server_number?: string;
}

export async function clearOfflineData(): Promise<void> {
  if (!('indexedDB' in window)) return;
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('devs_erp_pos_offline');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Cierra otras pestañas del POS para borrar los datos sin conexión.'));
  });
}
export async function cacheCatalogOffline(_registerId: number, _catalog: any): Promise<void> {}
export async function getCachedCatalogOffline(_registerId: number): Promise<any | null> { return null; }
export async function getPendingSalesOffline(_shiftId?: number): Promise<OfflineSale[]> { return []; }
export async function countPendingSalesOffline(_shiftId?: number): Promise<number> { return 0; }
export async function savePendingSaleOffline(_sale: OfflineSale): Promise<void> {
  throw new Error('Las ventas sin conexión están deshabilitadas. Conéctate para continuar.');
}
export async function markSaleSyncedOffline(_id: string, _data: { invoice_id: number; number: string }): Promise<void> { await clearOfflineData(); }
export async function deletePendingSaleOffline(_id: string): Promise<void> { await clearOfflineData(); }
