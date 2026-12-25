// Tiny float raster toolkit on top of sharp/librsvg. Images are { w, h, rgb: Float32Array(w*h*3), a?: Float32Array(w*h) } in 0..1.
import sharp from 'sharp';
import { mulberry32, vnoise, fbm } from './noise.mjs';

export const hex = (h) => {
  const n = parseInt(h.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export function blank(w, h, color = [1, 1, 1], withAlpha = false) {
  const rgb = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { rgb[i * 3] = color[0]; rgb[i * 3 + 1] = color[1]; rgb[i * 3 + 2] = color[2]; }
  const img = { w, h, rgb };
  if (withAlpha) img.a = new Float32Array(w * h).fill(1);
  return img;
}

const svgDoc = (w, h, body) =>
  body.trim().startsWith('<svg') ? body
    : `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

/** Render SVG and return its alpha channel (coverage) as Float32Array. */
export async function svgMask(w, h, body) {
  const { data } = await sharp(Buffer.from(svgDoc(w, h, body)), { density: 72 })
    .resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const m = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) m[i] = data[i * 4 + 3] / 255;
  return m;
}

/** Render SVG to an RGBA float image. */
export async function svgImage(w, h, body) {
  const { data } = await sharp(Buffer.from(svgDoc(w, h, body)), { density: 72 })
    .resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = blank(w, h, [0, 0, 0], true);
  for (let i = 0; i < w * h; i++) {
    img.rgb[i * 3] = data[i * 4] / 255; img.rgb[i * 3 + 1] = data[i * 4 + 1] / 255; img.rgb[i * 3 + 2] = data[i * 4 + 2] / 255;
    img.a[i] = data[i * 4 + 3] / 255;
  }
  return img;
}

/** Sample a mask with offset (bilinear, clamped). */
function sampleMask(m, w, h, x, y) {
  x = Math.min(w - 1, Math.max(0, x)); y = Math.min(h - 1, Math.max(0, y));
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const a = m[y0 * w + x0], b = m[y0 * w + x1], c = m[y1 * w + x0], d = m[y1 * w + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/** Uncoated, sun-aged paper: cream base, fibre streaks, foxing blotches, a faint fold. */
export function paper(w, h, seed, base = hex('#F1ECE1'), opts = {}) {
  const { age = 1, fold = false } = opts;
  const img = blank(w, h, base);
  const r = mulberry32(seed);
  const ox = r() * 1000, oy = r() * 1000;
  const s = 900 / Math.max(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    const blot = fbm(ox + x * s * 0.006 * 8, oy + y * s * 0.006 * 8, 4) - 0.5;
    const fibre = vnoise(ox + x * 0.9, oy + y * 0.08) - 0.5;
    const speck = vnoise(x * 0.7 + 31, y * 0.7 + 17);
    // edges yellow more than the centre
    const ex = Math.min(x, w - 1 - x) / w, ey = Math.min(y, h - 1 - y) / h;
    const edge = Math.max(0, 0.06 - Math.min(ex, ey)) / 0.06;
    let k = 1 + blot * 0.05 * age + fibre * 0.018 - edge * 0.05 * age;
    if (speck > 0.985) k -= 0.08 * age;
    if (fold && Math.abs(x - w * 0.5) < 1.5) k -= 0.035;
    img.rgb[i] *= k; img.rgb[i + 1] *= k * (1 - edge * 0.01); img.rgb[i + 2] *= k * (1 - edge * 0.05 * age - blot * 0.02);
  }
  return img;
}

/**
 * Lay one printing ink over the image, multiply-blended like a lithograph pass.
 * mask: coverage 0..1. Misregistration via dx/dy, edge roughness via noise threshold,
 * mottled density via fbm, optional halftone screen for tonal masks.
 */
export function ink(img, mask, color, opts = {}) {
  const { dx = 0, dy = 0, density = 0.94, mottle = 0.14, rough = 0.18, seed = 1, halftone = 0, angle = 0.26, opaque = false } = opts;
  const { w, h, rgb } = img;
  const r = mulberry32(seed); const ox = r() * 500, oy = r() * 500;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = (dx || dy) ? sampleMask(mask, w, h, x - dx, y - dy) : mask[y * w + x];
    if (m <= 0.001) continue;
    if (rough > 0) {
      // roughen edges only: push partial coverage toward 0/1 with noise
      const n = vnoise(ox + x * 0.45, oy + y * 0.45) * 0.6 + vnoise(ox + x * 0.12, oy + y * 0.12) * 0.4;
      if (m < 0.999) m = Math.min(1, Math.max(0, (m - 0.5) * 3 + 0.5 + (n - 0.5) * rough * 4));
    }
    if (halftone > 0) {
      // amplitude-modulated dot screen at `halftone` px pitch
      const u = (x * ca - y * sa) / halftone, v = (x * sa + y * ca) / halftone;
      const fu = u - Math.floor(u) - 0.5, fv = v - Math.floor(v) - 0.5;
      const d = Math.sqrt(fu * fu + fv * fv) * 1.41;
      m = Math.min(1, Math.max(0, (Math.sqrt(m) - d) * halftone * 0.9 + 0.5));
    }
    const mot = 1 - mottle * (fbm(ox + x * 0.02, oy + y * 0.02, 3) * 0.7 + vnoise(ox + x * 0.6, oy + y * 0.6) * 0.3);
    const k = m * density * mot;
    const i = (y * w + x) * 3;
    if (opaque) {
      rgb[i] += (color[0] - rgb[i]) * k; rgb[i + 1] += (color[1] - rgb[i + 1]) * k; rgb[i + 2] += (color[2] - rgb[i + 2]) * k;
    } else {
      rgb[i] *= 1 - k + k * color[0]; rgb[i + 1] *= 1 - k + k * color[1]; rgb[i + 2] *= 1 - k + k * color[2];
    }
  }
  return img;
}

/** Linear blend of b over a by mask */
export function overlay(img, src, mask) {
  for (let p = 0; p < img.w * img.h; p++) {
    const k = mask ? mask[p] : (src.a ? src.a[p] : 1); if (k <= 0) continue;
    for (let c = 0; c < 3; c++) img.rgb[p * 3 + c] += (src.rgb[p * 3 + c] - img.rgb[p * 3 + c]) * k;
  }
  return img;
}

export async function fromFile(file, w, h) {
  let s = sharp(file).removeAlpha();
  if (w && h) s = s.resize(w, h, { fit: 'cover', position: 'attention' });
  const { data, info } = await s.raw().toBuffer({ resolveWithObject: true });
  const img = blank(info.width, info.height);
  for (let i = 0; i < info.width * info.height * 3; i++) img.rgb[i] = data[i] / 255;
  return img;
}

export function toSharp(img) {
  const ch = img.a ? 4 : 3;
  const buf = Buffer.alloc(img.w * img.h * ch);
  for (let p = 0; p < img.w * img.h; p++) {
    for (let c = 0; c < 3; c++) buf[p * ch + c] = Math.max(0, Math.min(255, Math.round(img.rgb[p * 3 + c] * 255)));
    if (ch === 4) buf[p * 4 + 3] = Math.max(0, Math.min(255, Math.round(img.a[p] * 255)));
  }
  return sharp(buf, { raw: { width: img.w, height: img.h, channels: ch } });
}
