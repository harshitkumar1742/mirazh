/**
 * Print-shop helpers for the port-paperwork UI: procedural paper and worn-stamp
 * textures (so no flat CSS fill ever looks like a web card), tiny DOM helpers,
 * and the "paper placed" motion trigger.
 */
import { mulberry32 } from '../core/rng';

export const INK = '#1b1d1f';
export const SALT = '#f1ece1';
export const BONE = '#cfc6b4';
export const TAUPE = '#8c8474';
export const COBALT = '#1f4fa3';
export const SULFUR = '#e6b81c';
export const OXIDE = '#a6452a';
export const SIGNAL = '#c8321e';
export const BRINE = '#d98a94';
export const TEAL = '#2f4a52';
export const SKY = '#a9c4d4';
export const MINT = '#9cc5b3';
export const APRICOT = '#e8a77c';
export const HAZE = '#e9ddc6';

import { vnoise } from '../core/rng';

/**
 * Paper tooth: fibre + speckle whose density drifts with low-frequency noise,
 * so no two square inches of a sheet look the same. Each stock has its own recipe.
 */
interface Stock { size: number; seed: number; speck: number; big: number; fibre: number; fibreA: number; tooth: number; rgb: [number, number, number] }
function paperTexture(k: Stock) {
  const { size } = k;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const r = mulberry32(k.seed);
  const img = g.createImageData(size, size);
  const per = size / 64; // noise period tiles seamlessly-enough at this scale
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    const cloud = vnoise(x / per / 6 + k.seed, y / per / 6) * 0.7 + vnoise(x / per / 1.5, y / per / 1.5 + k.seed) * 0.3;
    const n = r();
    const pSpeck = k.speck * (0.25 + cloud * 1.5);
    const a = n < pSpeck * 0.12 ? 70 + r() * 80 : n < pSpeck ? 14 + r() * 10 : r() * k.tooth * (0.5 + cloud);
    img.data[i * 4] = k.rgb[0]; img.data[i * 4 + 1] = k.rgb[1]; img.data[i * 4 + 2] = k.rgb[2]; img.data[i * 4 + 3] = a;
  }
  g.putImageData(img, 0, 0);
  // occasional larger flecks (bark, ink spatter) — card stocks only
  for (let i = 0; i < k.big; i++) {
    g.fillStyle = `rgba(${k.rgb.join(',')},${0.2 + r() * 0.35})`;
    const x = r() * size, y = r() * size, w = 0.8 + r() * 2.4;
    g.fillRect(x, y, w, w * (0.4 + r()));
  }
  g.strokeStyle = `rgba(${k.rgb.join(',')},${k.fibreA})`;
  g.lineWidth = 0.6;
  for (let i = 0; i < k.fibre; i++) {
    const x = r() * size, y = r() * size, a = r() * Math.PI, l = 3 + r() * 14;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a + 0.4) * l * 0.5, y + Math.sin(a + 0.4) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  return c.toDataURL();
}

/** Rubber-stamp wear: opaque with ragged voids. Used as a mask. Three dies. */
function stampTexture(seed: number, size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const r = mulberry32(seed);
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'destination-out';
  // under-inked side: voids cluster toward one edge of the die
  const side = r() * Math.PI * 2;
  for (let i = 0; i < 1100; i++) {
    const x = r() * size, y = r() * size;
    const bias = 0.5 + 0.5 * Math.cos(Math.atan2(y - size / 2, x - size / 2) - side) * Math.min(1, Math.hypot(x - size / 2, y - size / 2) / (size / 2));
    if (r() > 0.25 + bias * 0.75) continue;
    const s = r() < 0.9 ? r() * 1.8 + 0.4 : r() * 6 + 2;
    g.globalAlpha = 0.45 + r() * 0.55;
    g.fillRect(x, y, s, s * (0.5 + r()));
  }
  g.globalAlpha = 0.3;
  for (let i = 0; i < 8 + r() * 10; i++) g.fillRect(0, r() * size, size, 0.6 + r() * 1.6);
  return c.toDataURL();
}

/**
 * One authored sheet for every in-game card: fibre, a faint cloudy formation, one fold
 * crease and foxed, yellowed edges. Stretched to each card (100% 100%) so the edges and
 * the fold always land on the card's own edges. No speckle: nothing sits over the type.
 */
interface CardOpts { seed?: number; cloud?: number; fibres?: number; fibreLen?: number; grain?: number | null; fold?: boolean; tint?: [number, number, number] }
/** grain: null = fibres point every way; a number = the machine direction they lie along (radians) */
function cardTexture(W = 1024, H = 720, o: CardOpts = {}) {
  const seed = o.seed ?? 1974, cloudScale = o.cloud ?? 140, nFib = o.fibres ?? 260, fLen = o.fibreLen ?? 26;
  const [TR, TG, TB] = o.tint ?? [120, 96, 60];
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const r = mulberry32(seed);
  const img = g.createImageData(W, H);
  const foldY = Math.round(H * 0.43), foldX = Math.round(W * 0.64);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    // formation: soft clouds in the pulp
    const cloud = vnoise(x / cloudScale + seed, y / cloudScale) * 0.65 + vnoise(x / (cloudScale * 0.27) + 9, y / (cloudScale * 0.27)) * 0.35;
    let a = cloud * 9;
    let R = TR, G = TG, B = TB;
    // foxing at the edges: painted with noise so it never reads as a CSS gradient
    const d = Math.min(x, y, W - 1 - x, H - 1 - y);
    const edge = Math.max(0, 1 - d / 46);
    const ragged = vnoise(x / 22, y / 22 + 40);
    a += edge * edge * (14 + ragged * 30);
    // fold crease: a lit ridge with a shadowed valley, fading out where the fold softens
    const fy = y - foldY, fx = x - foldX;
    if (o.fold !== false && Math.abs(fy) <= 2) {
      const k = (0.55 + 0.45 * vnoise(x / 90, 3)) * (fy <= 0 ? -1 : 1);
      if (k < 0) { R = 255; G = 252; B = 240; a = 34 * -k; } else a += 22 * k;
    }
    if (o.fold !== false && Math.abs(fx) <= 1 && y < foldY) { a += 10 * vnoise(y / 60, 7); }
    img.data[i] = R; img.data[i + 1] = G; img.data[i + 2] = B; img.data[i + 3] = Math.min(255, a);
  }
  g.putImageData(img, 0, 0);
  // long pulp fibres, very faint
  g.lineWidth = 0.7;
  for (let i = 0; i < nFib; i++) {
    g.strokeStyle = `rgba(${TR - 10},${TG - 6},${TB},${0.05 + r() * 0.06})`;
    const x = r() * W, y = r() * H, a = o.grain == null ? r() * Math.PI * 2 : o.grain + (r() - 0.5) * 0.5, l = fLen * 0.3 + r() * fLen;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a + 0.6) * l * 0.5, y + Math.sin(a + 0.6) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  return c.toDataURL('image/png');
}

let installed = false;
/** Writes the stock textures and stamp dies onto :root once. */
export function installPrintTextures() {
  if (installed) return;
  installed = true;
  const root = document.documentElement.style;
  // large surfaces (archive, chart margin, menu band): fibre and formation only, no speckle
  root.setProperty('--paper', `url(${paperTexture({ size: 384, seed: 7, speck: 0, big: 0, fibre: 120, fibreA: 0.07, tooth: 6, rgb: [90, 72, 44] })})`);
  // each stock its own sheet: bond has a fold and fibres every way; buff card is coarse with a
  // horizontal machine grain; onion-skin is fine, cloudless, long fibres running vertically
  root.setProperty('--card', `url(${cardTexture()})`);
  root.setProperty('--card-buff', `url(${cardTexture(800, 300, { seed: 77, cloud: 60, fibres: 420, fibreLen: 14, grain: 0, fold: false, tint: [130, 90, 40] })})`);
  root.setProperty('--card-onion', `url(${cardTexture(600, 600, { seed: 31, cloud: 260, fibres: 180, fibreLen: 44, grain: Math.PI / 2, fold: false, tint: [70, 90, 110] })})`);
  STAMPS.push(stampTexture(31), stampTexture(47), stampTexture(83));
  root.setProperty('--stamp', `url(${STAMPS[0]})`);
}
const STAMPS: string[] = [];
/** Give a stamp element its own die and inking position. */
export function inkStamp(el: HTMLElement) {
  const d = STAMPS[Math.floor(Math.random() * STAMPS.length)];
  if (!d) return;
  el.style.setProperty('-webkit-mask-image', `url(${d})`);
  el.style.setProperty('mask-image', `url(${d})`);
  const pos = `${Math.floor(Math.random() * 256)}px ${Math.floor(Math.random() * 256)}px`;
  el.style.setProperty('-webkit-mask-position', pos);
  el.style.setProperty('mask-position', pos);
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

export function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Restart a CSS "placed" animation on an element (hard stepped motion lives in CSS). */
export function place(el: HTMLElement, cls = 'placed') {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

/** Group digits with thin spaces: 12480 -> 12 480 */
export function grouped(n: number) {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
