// WebView2 still applies JPEG EXIF with imageOrientation: 'none'. The RAW container
// can also disagree with its embedded JPEG. Decode a temporary JPEG without EXIF
// so all three sizes use the same transform. Preserve ICC and other APP segments.
export async function decodeOriginal(blob: Blob, orientation: number) {
  if (orientation <= 1 || orientation > 8) return createImageBitmap(blob);
  const header = new Uint8Array(await blob.slice(0, 1024 * 1024).arrayBuffer());
  if (header[0] !== 0xff || header[1] !== 0xd8) return createImageBitmap(blob);
  const parts: Blob[] = [];
  let start = 0;
  for (let p = 2; p + 4 <= header.length && header[p] === 0xff; ) {
    const marker = header[p + 1];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0xff) {
      p++;
      continue;
    }
    const n = (header[p + 2] << 8) + header[p + 3];
    const end = p + 2 + n;
    if (n < 2 || end > blob.size) break;
    if (
      marker === 0xe1 &&
      n >= 8 &&
      header[p + 4] === 0x45 &&
      header[p + 5] === 0x78 &&
      header[p + 6] === 0x69 &&
      header[p + 7] === 0x66 &&
      !header[p + 8] &&
      !header[p + 9]
    ) {
      parts.push(blob.slice(start, p));
      start = end;
    }
    p = end;
  }
  if (!parts.length) return createImageBitmap(blob);
  parts.push(blob.slice(start));
  return createImageBitmap(new Blob(parts, { type: 'image/jpeg' }));
}
