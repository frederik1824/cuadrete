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

export function parseCsvLine(line) {
  const fields = []; let field = ''; let quoted = false; let closed = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else field += c;
    } else if (c === ',') { fields.push(field); field = ''; closed = false; }
    else if (c === '"' && !field && !closed) quoted = true;
    else if (c === '"' || (closed && !/\s/.test(c))) throw new Error('CSV inválido.');
    else field += c;
  }
  if (quoted) throw new Error('CSV inválido.');
  fields.push(field);
  return fields;
}

