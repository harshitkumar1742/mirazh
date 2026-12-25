// The identical finishing pass every image goes through, whatever made it (art doc §3.2, §3.4 step 6):
// resize -> palette pull -> shadow tint -> black lift -> grain -> encode.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { hex, toSharp } from './raster.mjs';
import { mulberry32, seedFrom } from './noise.mjs';

/** Pull colours gently toward the nearest Mirazh palette entry, tint shadows teal, lift blacks, add grain. In place. */
export function finishPixels(img, style, name = 'x', overrides = {}) {
  const f = { ...style.finish, ...overrides };
  const pal = Object.values(style.palette).map(hex);
  const teal = hex(style.palette.shadowTeal);
  const floor = hex(f.liftBlacksTo);
  const rnd = mulberry32(seedFrom(name));
  const { rgb } = img;
  for (let p = 0; p < img.w * img.h; p++) {
    const i = p * 3;
    let r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
    if (f.palettePull > 0) {
      let best = 0, bd = 1e9;
      for (let k = 0; k < pal.length; k++) {
        const c = pal[k]; const d = (r - c[0]) ** 2 * 0.3 + (g - c[1]) ** 2 * 0.59 + (b - c[2]) ** 2 * 0.11;
        if (d < bd) { bd = d; best = k; }
      }
      // pull harder when already close, so distant colours are not smeared
      const c = pal[best]; const k = f.palettePull * Math.max(0, 1 - Math.sqrt(bd) * 2.2);
      r += (c[0] - r) * k; g += (c[1] - g) * k; b += (c[2] - b) * k;
    }
    const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (f.pullShadowsToTeal > 0) {
      const s = f.pullShadowsToTeal * Math.max(0, 1 - L * 2.2);
      r += (teal[0] - r) * s; g += (teal[1] - g) * s; b += (teal[2] - b) * s;
    }
    // never print darker than the ink
    r = floor[0] + r * (1 - floor[0]); g = floor[1] + g * (1 - floor[1]); b = floor[2] + b * (1 - floor[2]);
    if (f.grain > 0) {
      const n = (rnd() + rnd() + rnd() - 1.5) * f.grain * (0.6 + 0.8 * L * (1 - L) * 2);
      r += n; g += n; b += n;
    }
    rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = b;
  }
  return img;
}

/** Encode to the output path; format from extension. Returns { bytes, width, height }. */
export async function encode(img, outFile, opts = {}) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const ext = path.extname(outFile).toLowerCase();
  let s = toSharp(img);
  if (ext === '.webp') s = s.webp({ quality: opts.quality ?? 86, effort: 5, alphaQuality: 90 });
  else if (ext === '.jpg' || ext === '.jpeg') s = s.jpeg({ quality: opts.quality ?? 86, mozjpeg: true, chromaSubsampling: '4:4:4' });
  else s = s.png({ compressionLevel: 9, palette: false });
  await s.toFile(outFile);
  return { bytes: fs.statSync(outFile).size, width: img.w, height: img.h };
}

export { sharp };
