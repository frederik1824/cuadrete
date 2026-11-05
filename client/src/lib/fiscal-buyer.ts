// Mantener en paridad con server/src/dgii.js.
export const FISCAL_BUYER_PREFIXES = new Set(['B01', 'B14', 'B15', 'E31', 'E44', 'E45']);

export function splitSearchForContact(text: string): { identification: string; id_type: 'RNC' | 'Cédula'; name: string } {
  const identification = text.replace(/[\s-]/g, '');
  if (/^\d{9}$/.test(identification)) return { identification, id_type: 'RNC', name: '' };
  if (/^\d{11}$/.test(identification)) return { identification, id_type: 'Cédula', name: '' };
  return { name: text.trim(), identification: '', id_type: 'RNC' };
}

export function requiresFiscalBuyer(template?: { prefix?: string } | null): boolean {
  return FISCAL_BUYER_PREFIXES.has((template?.prefix || '').slice(0, 3));
}

export function isValidFiscalBuyer(contact?: { identification?: string | null; id_type?: string } | null): boolean {
  if (!contact?.identification?.trim() || !['RNC', 'Cédula', 'Cedula'].includes(contact.id_type || '')) return false;
  const digits = contact.identification.replace(/\D/g, '');
  if (contact.id_type === 'RNC') {
    if (!/^\d{9}$/.test(digits)) return false;
    const sum = [7, 9, 8, 6, 5, 4, 3, 2].reduce((total, weight, i) => total + Number(digits[i]) * weight, 0);
    let check = 11 - (sum % 11);
    if (check === 11) check = 2;
    if (check === 10) check = 1;
    return Number(digits[8]) === check;
  }
  if (!/^\d{11}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let product = Number(digits[i]) * (i % 2 === 0 ? 1 : 2);
    if (product > 9) product -= 9;
    sum += product;
  }
  return (10 - (sum % 10)) % 10 === Number(digits[10]);
}

export function formatFiscalIdentification(identification: string): string {
  const digits = identification.replace(/\D/g, '');
  if (digits.length === 9) return digits.replace(/^(\d{3})(\d{5})(\d)$/, '$1-$2-$3');
  if (digits.length === 11) return digits.replace(/^(\d{3})(\d{7})(\d)$/, '$1-$2-$3');
  return identification;
}
