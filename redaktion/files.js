import { FILES, fileError, tooLarge } from './validation.js';
const MAX_EDGE = 2400;
async function toJpeg(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
}
const slug = (t) => t.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[^a-z0-9]+/g, '-').slice(0, 30).replace(/^-+|-+$/g, '') || 'presse';
export async function prepare(kind, file, medium) {
  if (kind === 'pdf' && tooLarge(file.size)) return { message: tooLarge(file.size) };
  try {
    const content = new Uint8Array(await (kind === 'image' ? await toJpeg(file) : file).arrayBuffer());
    const message = fileError(kind, content);
    if (message) return { message };
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', content));
    const id = Array.from(hash.slice(0, 4), (b) => b.toString(16).padStart(2, '0')).join('');
    return { name: `${slug(medium)}-${id}.${FILES[kind].extension}`, content, original: file.name };
  } catch { return { message: FILES[kind].message }; }
}
