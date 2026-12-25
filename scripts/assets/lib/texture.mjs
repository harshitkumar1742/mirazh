// Texture stage for vector art authored by a model (the `claude` provider). A raw SVG is clean vector; this stage
// prints it the same way the procedural stand-ins are made, so both kinds of image sit in one world:
//   litho   colour-separate the raster into palette plates, then print each plate onto aged paper with its own
//           misregistration, edge roughness and density mottle (the same ink() the litho press uses)
//   mosaic  re-lay the raster as glazed ceramic tiles (the same tile pass the procedural murals use)
//   haze    light touch for the alpha horizon band: dust mottle only, alpha kept, edges cross-faded so it wraps 360°
import { paper, ink, hex, blank } from './raster.mjs';
import { mulberry32, fbm, vnoise } from './noise.mjs';
import { tileRelay } from '../procedural/mosaic.mjs';

const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** Split an image into palette plates: returns [{ color, mask }] ordered light to dark. */
export function separate(img, paletteHexes, { minShare = 0.0015 } = {}) {
  const pal = [...new Set(paletteHexes)].map((h) => ({ hex: h, c: hex(h) }));
  const { w, h, rgb } = img;
  const idx = new Uint8Array(w * h), count = new Array(pal.length).fill(0);
  for (let p = 0; p < w * h; p++) {
    const r = rgb[p * 3], g = rgb[p * 3 + 1], b = rgb[p * 3 + 2];
    let best = 0, bd = 1e9;
    for (let k = 0; k < pal.length; k++) {
      const c = pal[k].c; const d = (r - c[0]) ** 2 * 0.3 + (g - c[1]) ** 2 * 0.59 + (b - c[2]) ** 2 * 0.11;
      if (d < bd) { bd = d; best = k; }
    }
    idx[p] = best; count[best]++;
  }
  const plates = [];
  for (let k = 0; k < pal.length; k++) {
    if (count[k] < w * h * minShare) continue;
    // indicator, softened by a 3x3 box so ink() has partial coverage at edges to roughen
    const m = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; n++; if (idx[yy * w + xx] === k) s++; } }
      m[y * w + x] = s / n;
    }
    plates.push({ color: pal[k].hex, c: pal[k].c, mask: m, share: count[k] / (w * h) });
  }
  return plates.sort((a, b) => lum(b.c) - lum(a.c));
}

/** Print the image as a lithograph: palette plates on aged paper. */
export function litho(img, { seed, palette, paperColor = '#F1ECE1', misreg = 1, age = 1 }) {
  const { w, h } = img;
  const plates = separate(img, palette);
  const out = paper(w, h, seed, hex(paperColor), { age });
  const r = mulberry32(seed ^ 0x5eed);
  const scale = w / 1600;
  plates.forEach((p, i) => {
    const L = lum(p.c);
    if (Math.abs(L - lum(hex(paperColor))) < 0.03 && p.share > 0.05) return; // the paper itself
    const mis = misreg * scale * 1.6;
    const dx = (r() - 0.5) * 2 * mis, dy = (r() - 0.5) * 2 * mis;
    const opaque = L > 0.72; // pale inks are printed as opaque whites that knock out
    ink(out, p.mask, p.c, { dx, dy, density: opaque ? 0.97 : 0.93, mottle: 0.15, rough: 0.2, seed: seed + i * 101, opaque });
  });
  return out;
}

/** Glazed-tile re-lay (murals). */
export function mosaic(img, { seed, params = {} }) {
  return tileRelay(img, img.w, img.h, mulberry32(seed), params);
}

/**
 * Horizon band: dust mottle, alpha kept, and a wrap-around cross-fade so the band tiles through 360°:
 * the last `fade` columns are blended over the first ones, the band is trimmed by `fade` and stretched back to w.
 */
export function haze(img, { seed, fadeFrac = 0.03 }) {
  const { w, h } = img;
  const fade = Math.round(w * fadeFrac), cw = w - fade;
  const r = mulberry32(seed); const ox = r() * 900, oy = r() * 900;
  const out = blank(w, h, [0, 0, 0], !!img.a);
  const src = (x, y) => {
    // the cropped, cross-faded band at integer column x in [0, cw)
    let t = x < fade ? x / fade : 1; t = t * t * (3 - 2 * t);
    const a = y * w + x, b = y * w + cw + x;
    const px = [0, 0, 0, 1];
    for (let c = 0; c < 3; c++) { const va = img.rgb[a * 3 + c], vb = x < fade ? img.rgb[b * 3 + c] : va; px[c] = vb + (va - vb) * t; }
    if (img.a) { const aa = img.a[a], ab = x < fade ? img.a[b] : aa; px[3] = ab + (aa - ab) * t; }
    return px;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x * cw) / w, x0 = Math.floor(u), x1 = (x0 + 1) % cw, f = u - x0; // wraps, so the seam stays seamless
    const p0 = src(x0, y), p1 = src(x1, y);
    const mot = 1 + (fbm(ox + x * 0.004, oy + y * 0.02, 3) - 0.5) * 0.05 + (vnoise(x * 0.5, y * 0.5) - 0.5) * 0.02;
    const o = y * w + x;
    for (let c = 0; c < 3; c++) out.rgb[o * 3 + c] = (p0[c] + (p1[c] - p0[c]) * f) * mot;
    if (img.a) out.a[o] = p0[3] + (p1[3] - p0[3]) * f;
  }
  return out;
}

export const TEXTURES = { litho, mosaic, haze };
