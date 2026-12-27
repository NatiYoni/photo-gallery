import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { derivatives } from '../src/image';

describe('derivatives', () => {
  it('makes bounded WebP images without EXIF', async () => {
    const input = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#888' } })
      .jpeg()
      .withExif({ IFD0: { Copyright: 'secret' } })
      .toBuffer();
    const { thumb, preview } = await derivatives(input);
    const meta = await sharp(thumb).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 480, 320]);
    expect((await sharp(preview).metadata()).width).toBe(1800);
    expect((await sharp(preview).metadata()).exif).toBeUndefined();
  });
  it('keeps the size of a photo that is already small', async () => {
    const input = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#888' } }).png().toBuffer();
    for (const image of Object.values(await derivatives(input))) {
      const { width, height } = await sharp(image).metadata();
      expect([width, height]).toEqual([300, 200]);
    }
  });
  it('rejects a GIF, even when it claims to be a JPEG', async () => {
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#888' } }).gif().toBuffer();
    expect(gif.subarray(0, 3).toString()).toBe('GIF');
    await expect(derivatives(gif)).rejects.toThrow('Unsupported');
  });
  it('rejects a valid SVG sent as a photo', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>';
    await expect(derivatives(Buffer.from(svg))).rejects.toThrow('Unsupported');
  });
  it('rejects a file that is not an image', async () => {
    await expect(derivatives(Buffer.from('<svg'))).rejects.toThrow();
  });
});
