import { HttpError } from './lib.js';

import { normalizeIdentification, isValidRnc, isValidCedula } from './lib/rnc-pure.js';
export { normalizeIdentification, isValidRnc, isValidCedula } from './lib/rnc-pure.js';

export function validateIdentification(value, idType = 'RNC') {
  if (!value) return { valid: true, type: idType, normalized: '' };
  const normalized = normalizeIdentification(value);
  if (idType === 'RNC') return { valid: isValidRnc(normalized), type: 'RNC', normalized };
  if (idType === 'Cédula' || idType === 'Cedula') return { valid: isValidCedula(normalized), type: 'Cédula', normalized };
  return { valid: true, type: idType, normalized };
}

export function assertValidIdentification(value, idType = 'RNC') {
  const result = validateIdentification(value, idType);
  if (!result.valid) throw new HttpError(400, 'El RNC/Cédula ingresado no es válido según el algoritmo de la DGII.');
  return result;
}

export const FISCAL_BUYER_PREFIXES = new Set(['B01', 'B14', 'B15', 'E31', 'E44', 'E45']);

export function assertFiscalBuyer(template, contact) {
  if (!FISCAL_BUYER_PREFIXES.has(String(template?.prefix || '').slice(0, 3))) return;
  if (!String(contact?.identification ?? '').trim()
    || !['RNC', 'Cédula', 'Cedula'].includes(contact?.id_type)
    || !validateIdentification(contact.identification, contact.id_type).valid) {
    throw new HttpError(400, 'Este comprobante requiere un cliente con RNC o cédula válidos. Completa los datos del cliente.', 'fiscal_buyer_required');
  }
}
