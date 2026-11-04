import { inflateRawSync } from 'node:zlib';

const MAX_FILE = 5 * 1024 * 1024;
const MAX_ROWS = 5000;
const MAX_EXPANDED = 20 * 1024 * 1024;

function readZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length > MAX_FILE) throw new Error('El archivo XLSX supera el límite de 5 MB.');
  let eocd = -1;
  for (let i = Math.max(0, buffer.length - 65557); i <= buffer.length - 22; i++) {
    if (buffer.readUInt32LE(i) === 0x06054b50) eocd = i;
  }
  if (eocd < 0) throw new Error('El archivo XLSX no contiene un directorio ZIP válido.');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const files = new Map(); let expanded = 0;
  for (let i = 0; i < count; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('Directorio ZIP inválido.');
    const method = buffer.readUInt16LE(offset + 10);
    const packed = buffer.readUInt32LE(offset + 20);
    const size = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    expanded += size;
    if (expanded > MAX_EXPANDED || size > MAX_EXPANDED) throw new Error('El XLSX se descomprime por encima del límite permitido.');
    if (buffer.readUInt32LE(local) !== 0x04034b50) throw new Error('Entrada ZIP inválida.');
    const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(dataStart, dataStart + packed);
    if (method === 0) files.set(name, Buffer.from(data));
    else if (method === 8) files.set(name, inflateRawSync(data, { maxOutputLength: MAX_EXPANDED }));
    else throw new Error('El XLSX usa un método de compresión no admitido.');
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

function xmlText(value) {
  return value.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

function columnIndex(reference) {
  const letters = String(reference).match(/^[A-Z]+/i)?.[0] || 'A';
  return [...letters.toUpperCase()].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

export function readXlsx(buffer, depth = 0) {
  const files = readZip(buffer);
  if (!files.get('xl/worksheets/sheet1.xml') && depth === 0) {
    for (const [name, content] of files) {
      if (name.toLowerCase().endsWith('.xlsx') && !name.startsWith('__MACOSX/')) {
        return readXlsx(content, 1);
      }
    }
  }
  const sheet = files.get('xl/worksheets/sheet1.xml');
  if (!sheet) throw new Error('El XLSX no tiene una primera hoja legible.');
  const shared = files.get('xl/sharedStrings.xml');
  const strings = shared ? [...shared.toString().matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) =>
    [...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => xmlText(t[1])).join('')) : [];
  const rows = [];
  for (const match of sheet.toString().matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cell of match[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1];
      const body = cell[2] || '';
      const ref = attrs.match(/\br="([^"]+)"/)?.[1] || `A${rows.length + 1}`;
      const type = attrs.match(/\bt="([^"]+)"/)?.[1];
      const value = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1] ??
        [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => xmlText(t[1])).join('');
      row[columnIndex(ref)] = type === 's' ? (strings[Number(value)] ?? '') : xmlText(value);
    }
    const targetLength = Math.max(row.length, (rows[0] || []).length);
    rows.push(Array.from({ length: targetLength }, (_, i) => row[i] ?? ''));
    if (rows.length > MAX_ROWS + 1) throw new Error('El XLSX supera el límite de 5 000 filas.');
  }
  if (!rows.length) throw new Error('La hoja está vacía.');
  return rows;
}

export const XLSX_LIMITS = { maxFileBytes: MAX_FILE, maxRows: MAX_ROWS, maxExpandedBytes: MAX_EXPANDED };
