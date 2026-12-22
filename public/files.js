// Getting files from someone's computer ready for the project.
export const isMedia = (path) => /\.(png|jpe?g|gif|webp|avif|mp3|wav|ogg|m4a|mp4|webm)$/i.test(path);

// "My Hero (1).PNG" becomes "My-Hero-1.png", so it is easy to write in code.
export function tidyName(name) {
  const dot = name.lastIndexOf('.');
  const clean = (s) => s.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|-+$/g, '');
  const base = clean(dot > 0 ? name.slice(0, dot) : name).slice(0, 80) || 'file';
  return dot > 0 ? `${base}.${clean(name.slice(dot + 1)).toLowerCase()}` : base;
}

// Phone photos are far bigger than a web page needs. Smaller ones load faster for everyone.
export async function shrink(file, side = 2000) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
  const pic = await createImageBitmap(file).catch(() => null);
  if (!pic) return file;
  const by = Math.min(1, side / Math.max(pic.width, pic.height));
  if (by === 1 && file.size < 600000) { pic.close(); return file; }
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(pic.width * by), height: Math.round(pic.height * by) });
  c.getContext('2d').drawImage(pic, 0, 0, c.width, c.height);
  pic.close();
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/webp', 0.86));
  // Some browsers can't write webp and hand back a png. Keep whichever file is smaller.
  if (!blob || blob.size >= file.size) return file;
  const ext = blob.type === 'image/webp' ? 'webp' : 'png';
  return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.${ext}`, { type: blob.type });
}
