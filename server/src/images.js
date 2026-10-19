import sharp from 'sharp';
import { get } from './db.js';
import { HttpError } from './lib.js';

// El servidor no confía en lo que manda el navegador: toda imagen se decodifica, se reduce y se vuelve a codificar
// (WebP, sin metadatos ni EXIF). Así el peso por producto es pequeño y predecible aunque alguien suba un archivo enorme o manipulado.
export const IMAGE_MAX_UPLOAD_BYTES = 1.5 * 1024 * 1024; // lo que se acepta de entrada (ya reducido por el navegador)
const FULL = { size: 480, quality: 72 };
const THUMB = { size: 96, quality: 70 };

// Cupo de almacenamiento de imágenes por empresa según el plan (MB). Personalizado = sin tope.
const QUOTA_MB = { free: 25, basic: 250, pro: 1000, advanced: 3000 };
const quotaMb = (code) => (code in QUOTA_MB ? QUOTA_MB[code] : code === 'custom' ? null : QUOTA_MB.free);

export function imageUsage(companyId) {
  const row = get('SELECT COUNT(*) n, COALESCE(SUM(LENGTH(data)),0) bytes FROM item_images WHERE company_id=?', companyId);
  const plan = get('SELECT p.code FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.company_id=?', companyId);
  const mb = quotaMb(plan?.code || 'free');
  return { images: row.n, bytes: row.bytes, quota_bytes: mb == null ? null : mb * 1024 * 1024 };
}

async function encode(buffer, { size, quality }) {
  const out = await sharp(buffer, { failOn: 'error', limitInputPixels: 40_000_000 })
    .rotate() // respeta la orientación de la foto y descarta el resto de metadatos
    .resize(size, size, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .webp({ quality, effort: 4 })
    .toBuffer();
  return `data:image/webp;base64,${out.toString('base64')}`;
}

/** Valida y normaliza una imagen en data URL (PNG, JPG o WEBP). Devuelve la versión mostrable y la miniatura. */
export async function normalizeProductImage(dataUrl) {
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/.exec(String(dataUrl || ''));
  if (!match) throw new HttpError(400, 'La imagen debe ser PNG, JPG o WEBP.');
  const input = Buffer.from(match[2], 'base64');
  if (!input.length || input.length > IMAGE_MAX_UPLOAD_BYTES) throw new HttpError(400, 'La imagen es demasiado pesada (máximo 1.5 MB).');
  try {
    const meta = await sharp(input, { limitInputPixels: 40_000_000 }).metadata();
    if (!['png', 'jpeg', 'webp'].includes(meta.format)) throw new Error('formato');
    return { image: await encode(input, FULL), thumb: await encode(input, THUMB) };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'No se pudo leer la imagen. Usa un archivo PNG, JPG o WEBP válido.');
  }
}
