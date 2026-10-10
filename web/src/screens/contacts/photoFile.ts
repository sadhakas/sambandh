/** Longest side of a stored photo; phone cameras produce pictures far over the 5 MiB bucket limit. */
const MAX_SIDE = 1024;

export class PhotoFileError extends Error {}

/** Decodes a picked picture and scales it down to a JPEG for upload; throws `PhotoFileError` for non-pictures. */
export async function preparePhoto(file: Blob): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new PhotoFileError('not an image');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new PhotoFileError('unreadable image');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new PhotoFileError('encoding failed'))), 'image/jpeg', 0.85),
  );
}
