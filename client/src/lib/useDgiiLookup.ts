import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { isValidFiscalBuyer } from './fiscal-buyer';

export type OdooEnrichment = { source: 'odoo'; address: string; city: string; state: string; phone?: string };

// Keep onName stable and fill only an empty name in the caller's state updater.
export function useDgiiLookup(identificationValue: string | undefined, idType: string | undefined,
  onName: (name: string) => void, silentErrors = false) {
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupResult, setLookupResult] = useState<{ valid: boolean; text: string; dgiiName?: string; enrichment?: OdooEnrichment } | null>(null);
  const lastLookup = useRef('');
  const lookupRequest = useRef(0);
  const lookupIdentification = useCallback(async (identification: string, idType: string | undefined) => {
    if (!isValidFiscalBuyer({ identification, id_type: idType })) return;
    const request = ++lookupRequest.current;
    lastLookup.current = identification;
    setLookupBusy(true); setLookupResult(null);
    try {
      const result = await api.get<any>(`/dgii/rnc/${encodeURIComponent(identification)}`);
      if (request !== lookupRequest.current) return;
      const label = idType === 'RNC' ? 'RNC válido' : 'Cédula válida';
      const name = result.commercial_name || result.name;
      setLookupResult({ valid: result.source !== 'dgii' || result.status === 'ACTIVO', text: result.source === 'dgii' ? (result.status === 'ACTIVO' ? `${label} · DGII: ACTIVO` : `La DGII reporta esta identificación como ${result.status}`) : result.name ? `${label} · ${result.status}` : `${label} · sin coincidencia local`, enrichment: result.enrichment, dgiiName: result.source === 'dgii' ? name : undefined });
      if (name) onName(name);
    } catch (e: any) {
      if (!silentErrors && request === lookupRequest.current) setLookupResult({ valid: false, text: e.message || 'No se pudo validar la identificación.' });
    } finally {
      if (request === lookupRequest.current) setLookupBusy(false);
    }
  }, [onName, silentErrors]);
  useEffect(() => {
    setLookupResult(null);
    setLookupBusy(false);
    const identification = String(identificationValue || '').replace(/\D/g, '');
    const timer = isValidFiscalBuyer({ identification: identificationValue, id_type: idType }) && identification !== lastLookup.current
      ? setTimeout(() => {
        if (identification !== lastLookup.current) void lookupIdentification(identification, idType);
      }, 500)
      : undefined;
    return () => { clearTimeout(timer); ++lookupRequest.current; };
  }, [identificationValue, idType, lookupIdentification]);
  return { enrichment: lookupResult?.enrichment, lookupBusy, lookupResult, setLookupResult, lastLookup, lookupIdentification };
}
