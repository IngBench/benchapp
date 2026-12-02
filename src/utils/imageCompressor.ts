const MAX_PREFERRED_BYTES = 250 * 1024; // 250 KB
const MAX_ALLOWED_BYTES = 350 * 1024;   // 350 KB
const FALLBACK_QUALITY = 0.52;

function getStringByteSize(str: string): number {
  return new Blob([str]).size;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer el archivo de imagen seleccionado.'));
      }
    };
    reader.onerror = () => {
      reject(new Error('Error al leer la imagen desde tu dispositivo.'));
    };
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('El archivo seleccionado no es una imagen válida o está dañado.'));
    img.src = src;
  });
}

function exportCanvas(canvas: HTMLCanvasElement, quality: number): string {
  // Preferir WebP si el navegador lo soporta; de lo contrario usar JPEG
  const webpDataUrl = canvas.toDataURL('image/webp', quality);
  if (webpDataUrl.startsWith('data:image/webp')) {
    return webpDataUrl;
  }
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Comprime y redimensiona una imagen en el navegador a Base64 (WebP/JPEG)
 * para almacenamiento directo y seguro en Firestore (<250 KB objetivo, <350 KB máximo).
 */
export async function compressImageToBase64(
  file: File,
  maxDimension = 900,
  quality = 0.72
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Por favor selecciona un archivo de imagen válido (JPG, PNG o WebP).');
  }

  const dataUrl = await readFileAsDataUrl(file);
  const img = await loadImage(dataUrl);

  let targetWidth = img.naturalWidth || img.width;
  let targetHeight = img.naturalHeight || img.height;

  if (targetWidth <= 0 || targetHeight <= 0) {
    throw new Error('La imagen no tiene dimensiones válidas.');
  }

  if (targetWidth > maxDimension || targetHeight > maxDimension) {
    const scale = maxDimension / Math.max(targetWidth, targetHeight);
    targetWidth = Math.round(targetWidth * scale);
    targetHeight = Math.round(targetHeight * scale);
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Tu navegador no permite procesar imágenes en Canvas.');
  }

  // Fondo blanco para evitar fondos negros si la imagen original es PNG transparente
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  let compressed = exportCanvas(canvas, quality);

  if (getStringByteSize(compressed) > MAX_PREFERRED_BYTES) {
    compressed = exportCanvas(canvas, FALLBACK_QUALITY);
  }

  if (getStringByteSize(compressed) > MAX_ALLOWED_BYTES) {
    const sizeKb = Math.round(getStringByteSize(compressed) / 1024);
    throw new Error(
      `La imagen pesa ${sizeKb} KB después de comprimirla y supera el límite permitido de 350 KB. Intenta con una imagen más ligera o recortada.`
    );
  }

  return compressed;
}
