import { HttpError } from './lib.js';

export function normalizeIdentification(value) {
  return String(value ?? '').replace(/\D/g, '');
}

export function isValidRnc(value) {
  const digits = normalizeIdentification(value);
  if (!/^\d{9}$/.test(digits)) return false;
  const weights = [7, 9, 8, 6, 5, 4, 3, 2];
  const sum = weights.reduce((total, weight, i) => total + Number(digits[i]) * weight, 0);
  let check = 11 - (sum % 11);
  if (check === 11) check = 2;
  if (check === 10) check = 1;
  return Number(digits[8]) === check;
}

export function isValidCedula(value) {
  const digits = normalizeIdentification(value);
  if (!/^\d{11}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let product = Number(digits[i]) * (i % 2 === 0 ? 1 : 2);
    if (product > 9) product -= 9;
    sum += product;
  }
  return (10 - (sum % 10)) % 10 === Number(digits[10]);
}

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
