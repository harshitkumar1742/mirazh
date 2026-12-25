// Ultra-wide horizon band with alpha: far ranges dissolving in dust haze, distant idle cranes and stranded
// hulls on the flat. Transparent sky above, so it can sit on a cylinder in front of the sky dome.
import { blank, hex } from '../lib/raster.mjs';
import { fbm, vnoise, mulberry32, smoothstep } from '../lib/noise.mjs';

export async function horizon({ w, h, seed }) {
  const r = mulberry32(seed);
  const img = blank(w, h, hex('#E9DDC6'), true);
  img.a.fill(0);
  const haze = hex('#E9DDC6'), salt = hex('#F1ECE1'), far = hex('#A9B8BE'), mid = hex('#8FA3A6'), near = hex('#7F8A84');
  const base = Math.round(h * 0.8); // horizon line
  // a seamless ridge function (wraps around 360°)
  const ridge = (u, f, oct, o) => { const a = (u / w) * Math.PI * 2; return fbm(o + Math.cos(a) * f, o + Math.sin(a) * f, oct); };
  const layers = [
    { col: far, height: 0.55, f: 3, o: 11, sharp: 1.6, mix: 0.62 },
    { col: mid, height: 0.38, f: 6, o: 37, sharp: 1.3, mix: 0.45 },
    { col: near, height: 0.2, f: 11, o: 73, sharp: 1.1, mix: 0.3 },
  ];
  for (const L of layers) {
    for (let u = 0; u < w; u++) {
      const n = ridge(u, L.f, 5, L.o);
      const mtn = Math.pow(Math.max(0, n - 0.32) / 0.68, L.sharp);
      const top = base - mtn * L.height * h;
      for (let v = Math.max(0, Math.floor(top)); v < base; v++) {
        const i = v * w + u, cover = Math.min(1, top - Math.floor(top) > 0 && v === Math.floor(top) ? 1 - (top - v) : 1);
        // aerial perspective: lower slopes vanish into dust
        const t = (v - top) / Math.max(1, base - top);
        const hz = L.mix + (1 - L.mix) * smoothstep(0.35, 1, t) * 0.85;
        const shade = 0.96 + (vnoise(u * 0.05, v * 0.08 + L.o) - 0.5) * 0.08;
        for (let c = 0; c < 3; c++) {
          const col = (L.col[c] * shade) * (1 - hz) + haze[c] * hz;
          img.rgb[i * 3 + c] = img.rgb[i * 3 + c] * (1 - cover * (img.a[i] > 0 ? 1 : 1)) + col * cover;
        }
        img.a[i] = Math.max(img.a[i], cover);
      }
    }
  }
  // distant cranes and hulls: thin dark silhouettes, softened by haze
  const sil = hex('#6E7775');
  const drawRect = (x0, y0, x1, y1, k = 0.55) => {
    for (let v = Math.max(0, Math.floor(y0)); v < Math.min(h, Math.ceil(y1)); v++) for (let u = Math.max(0, Math.floor(x0)); u < Math.min(w, Math.ceil(x1)); u++) {
      const i = v * w + u; const hz = k + (v / base) * 0.1;
      for (let c = 0; c < 3; c++) img.rgb[i * 3 + c] = sil[c] * (1 - hz) + haze[c] * hz;
      img.a[i] = 1;
    }
  };
  const s = h / 512;
  // three groups of gantry cranes
  for (const gx of [0.12, 0.47, 0.83]) {
    const n = 2 + Math.floor(r() * 3);
    for (let k = 0; k < n; k++) {
      const x = gx * w + k * 46 * s + r() * 10 * s, ht = (70 + r() * 30) * s;
      drawRect(x, base - ht, x + 2.2 * s, base); drawRect(x + 16 * s, base - ht, x + 18.2 * s, base);
      drawRect(x - 26 * s, base - ht - 3 * s, x + 54 * s, base - ht); // boom
      drawRect(x - 4 * s, base - ht - 14 * s, x + 22 * s, base - ht - 3 * s, 0.5); // machinery house
      if (r() > 0.4) for (let q = 0; q < 6; q++) drawRect(x + 2 * s, base - ht + q * ht / 6, x + 16 * s, base - ht + q * ht / 6 + 1.2 * s, 0.6);
    }
  }
  // stranded hulls
  for (const hx of [0.27, 0.36, 0.62, 0.71, 0.95]) {
    const x = hx * w, len = (60 + r() * 90) * s, ht = (8 + r() * 6) * s;
    drawRect(x, base - ht, x + len, base, 0.6);
    drawRect(x + len * 0.65, base - ht * 2.4, x + len * 0.82, base - ht, 0.6);
    drawRect(x + len * 0.7, base - ht * 3.2, x + len * 0.74, base - ht * 2.4, 0.6);
  }
  // the flat: a band of salt below the horizon with a mirage shimmer line
  for (let v = base; v < h; v++) for (let u = 0; u < w; u++) {
    const i = v * w + u; const t = (v - base) / (h - base);
    const shimmer = v - base < 3 * s ? 0.5 + vnoise(u * 0.02, v) * 0.5 : 0;
    for (let c = 0; c < 3; c++) img.rgb[i * 3 + c] = salt[c] * (0.97 + t * 0.03) * (1 - shimmer * 0.08) + hex('#A9C4D4')[c] * shimmer * 0.08;
    img.a[i] = 1;
  }
  // soften the very top of the range into sky so there is no cut-out edge
  for (let v = 0; v < base; v++) for (let u = 0; u < w; u++) { const i = v * w + u; img.a[i] *= 0.82 + 0.18 * smoothstep(base * 0.2, base, v); }
  return img;
}
