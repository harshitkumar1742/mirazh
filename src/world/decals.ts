import * as THREE from 'three';
import { glowAtNight } from './signs';

/**
 * Painted lettering atlas: every piece of wall paint the world builder adds (gate numerals, depth gauges,
 * the lido boards, shed numbers) is drawn into one canvas and laid out as quads in one mesh. Two draw calls
 * for the lot (plain, and lit-at-night). Text is typeset in code in the signage face, never baked.
 * Written exception to weathered(): paint on a wall, a decal with no surface of its own; the flaking is
 * drawn into the canvas.
 */
export const SIGN_FONT = '"Sofia Sans Extra Condensed", "Arial Narrow", sans-serif';
const SIZE = 2048;
type Draw = (g: CanvasRenderingContext2D, W: number, H: number) => void;
interface Entry { x: number; y: number; w: number; h: number; draw: Draw; fade: number }
const entries: Entry[] = [];
const quads: { e: Entry; m: THREE.Matrix4; wM: number; hM: number; glow: boolean }[] = [];
let cx = 0, cy = 0, shelf = 0;

/** Reserve a cell of pw × ph pixels and say how to paint it. Returns a handle to place it (many times). */
export function decalCell(pw: number, ph: number, draw: Draw, fade = 0.5): Entry {
  pw = Math.ceil(pw) + 4; ph = Math.ceil(ph) + 4;
  if (cx + pw > SIZE) { cx = 0; cy += shelf; shelf = 0; }
  const e: Entry = { x: cx + 2, y: cy + 2, w: pw - 4, h: ph - 4, draw, fade };
  cx += pw; shelf = Math.max(shelf, ph);
  if (cy + ph > SIZE) console.warn('[decals] atlas full');
  entries.push(e);
  return e;
}

/** Place a cell as a wM × hM quad centred at (x,y,z), facing local +z turned by yaw (and tilted by rx). */
export function placeDecal(e: Entry, x: number, y: number, z: number, wM: number, hM: number, yaw = 0, glow = false, rx = 0) {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, yaw, 0, 'YXZ')), new THREE.Vector3(1, 1, 1));
  quads.push({ e, m, wM, hM, glow });
}

/** Letter-spaced capitals fitted into maxW, centred at (x, y). */
export function stencil(g: CanvasRenderingContext2D, text: string, x: number, y: number, px: number, color: string, maxW = 1e9, weight = 900) {
  g.font = `${weight} ${px}px ${SIGN_FONT}`;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = color;
  const spaced = text.toUpperCase().split('').join(String.fromCharCode(8202));
  const w = g.measureText(spaced).width;
  const s = Math.min(1, maxW / w);
  g.save(); g.translate(x, y); g.scale(s, 1); g.fillText(spaced, 0, 0); g.restore();
}

export function buildDecals(): THREE.Object3D {
  const group = new THREE.Group();
  group.name = 'decals';
  if (!quads.length) return group;
  const cv = document.createElement('canvas'); cv.width = cv.height = SIZE;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const cells = entries.slice(); // the font arrives later and repaints: keep our own list
  const paintAll = () => {
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, SIZE, SIZE);
    let s = 4242;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (const e of cells) {
      g.save();
      g.beginPath(); g.rect(e.x, e.y, e.w, e.h); g.clip();
      g.translate(e.x, e.y);
      e.draw(g, e.w, e.h);
      // flaking and sun fade: knock out speckles and soft patches, the wall shows through
      g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < e.w * e.h * 0.0012 * e.fade; i++) {
        g.globalAlpha = 0.25 + r() * 0.75;
        g.beginPath(); g.arc(r() * e.w, r() * e.h, 1 + r() * 4.5 * e.fade, 0, Math.PI * 2); g.fill();
      }
      for (let i = 0; i < 5 * e.fade; i++) {
        const px = r() * e.w, py = r() * e.h;
        const gr = g.createRadialGradient(px, py, 0, px, py, Math.max(e.w, e.h) * (0.2 + r() * 0.5));
        gr.addColorStop(0, `rgba(0,0,0,${0.5 * e.fade})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.globalAlpha = 1; g.fillRect(0, 0, e.w, e.h);
      }
      g.restore();
    }
    tex.needsUpdate = true;
  };
  paintAll();
  if (typeof document !== 'undefined' && document.fonts) document.fonts.load(`900 120px ${SIGN_FONT}`).then(paintAll).catch(() => {});

  for (const glow of [false, true]) {
    const list = quads.filter((q) => q.glow === glow);
    if (!list.length) continue;
    const pos: number[] = [], uv: number[] = [], nor: number[] = [], idx: number[] = [];
    const v = new THREE.Vector3(), nrm = new THREE.Vector3();
    list.forEach((q, i) => {
      const u0 = q.e.x / SIZE, u1 = (q.e.x + q.e.w) / SIZE, v1 = 1 - q.e.y / SIZE, v0 = 1 - (q.e.y + q.e.h) / SIZE;
      const c: [number, number, number, number][] = [[-0.5, -0.5, u0, v0], [0.5, -0.5, u1, v0], [0.5, 0.5, u1, v1], [-0.5, 0.5, u0, v1]];
      nrm.set(0, 0, 1).transformDirection(q.m);
      for (const [lx, ly, uu, vv] of c) {
        v.set(lx * q.wM, ly * q.hM, 0).applyMatrix4(q.m);
        pos.push(v.x, v.y, v.z); uv.push(uu, vv); nor.push(nrm.x, nrm.y, nrm.z);
      }
      idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setIndex(idx);
    const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });
    if (glow) glowAtNight(mat, tex, 0.28);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    group.add(mesh);
  }
  entries.length = 0; quads.length = 0; cx = cy = shelf = 0;
  return group;
}
