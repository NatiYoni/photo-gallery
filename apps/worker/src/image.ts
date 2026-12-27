import sharp from 'sharp';

/** Re-encodes to WebP. sharp drops EXIF (including GPS) unless asked to keep it. */
export async function derivatives(input: Buffer) {
  // The upload's MIME type comes from the client, so check the real content (SVG is refused).
  const { format } = await sharp(input).metadata();
  if (!['jpeg', 'png', 'webp'].includes(format ?? '')) throw new Error('Unsupported image format');
  const make = (size: number, quality: number) =>
    sharp(input, { limitInputPixels: 50_000_000 })
      .rotate() // apply EXIF orientation before it is discarded
      .resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality })
      .toBuffer();
  const [thumb, preview] = await Promise.all([make(480, 75), make(1800, 85)]);
  return { thumb, preview };
}
