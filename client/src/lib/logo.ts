const MAX_DIMENSION = 512;
const MAX_BYTES = 150 * 1024;

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('El archivo no contiene una imagen válida.'));
    image.src = source;
  });
}

function canvasData(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('No se pudo procesar el logo.')), type, quality));
}

function dataUrl(blob: Blob): Promise<string> {
  return readFile(new File([blob], 'logo', { type: blob.type }));
}

export async function processCompanyLogo(file: File): Promise<{ logo: string; pdfLogo: string }> {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type)) {
    throw new Error('Selecciona una imagen PNG, JPG, WEBP o SVG.');
  }
  const image = await loadImage(await readFile(file));
  if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth > 10000 || image.naturalHeight > 10000) {
    throw new Error('La imagen tiene dimensiones inválidas.');
  }
  const scale = Math.min(1, MAX_DIMENSION / image.naturalWidth, MAX_DIMENSION / image.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('El navegador no pudo procesar la imagen.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = await canvasData(canvas, 'image/png');
  let best = png;
  try {
    const webp = await canvasData(canvas, 'image/webp', 0.92);
    if (webp.type === 'image/webp' && webp.size < best.size) best = webp;
  } catch { /* PNG funciona en todos los navegadores compatibles. */ }
  if (best.size > MAX_BYTES) {
    for (const quality of [0.82, 0.68, 0.54]) {
      const webp = await canvasData(canvas, 'image/webp', quality);
      if (webp.type === 'image/webp' && webp.size < best.size) best = webp;
      if (best.size <= MAX_BYTES) break;
    }
  }
  if (best.size > MAX_BYTES) throw new Error('El logo procesado debe pesar 150 KB o menos.');
  let pdfBlob = png;
  if (pdfBlob.size > 200 * 1024) {
    const whiteCanvas = document.createElement('canvas');
    whiteCanvas.width = canvas.width; whiteCanvas.height = canvas.height;
    const whiteContext = whiteCanvas.getContext('2d');
    if (!whiteContext) throw new Error('El navegador no pudo preparar el logo para PDF.');
    whiteContext.fillStyle = '#ffffff'; whiteContext.fillRect(0, 0, whiteCanvas.width, whiteCanvas.height);
    whiteContext.drawImage(canvas, 0, 0);
    pdfBlob = await canvasData(whiteCanvas, 'image/jpeg', 0.88);
    if (pdfBlob.size > 200 * 1024) throw new Error('No se pudo preparar una copia compatible para documentos.');
  }
  return { logo: await dataUrl(best), pdfLogo: await dataUrl(pdfBlob) };
}
