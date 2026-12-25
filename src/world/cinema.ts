import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { P } from '../core/palette';
import { weathered, globalUniforms } from '../render/weathered';
import { BoxBatch } from './kit';
import { mats, faded } from './mats';
import { makeSign, glowAtNight } from './signs';
import { createCharacter } from './characters';
import type { CharKind, CharAction } from './characters';
import { registerLightPool } from '../render/lightPools';
import { loadManifest, loadImage } from '../ui/manifest';
import type { CityCtx } from './city';

/**
 * Filmi Lucknow on the Corniche: Nazakat Talkies (a small cinema front with a marquee), film hoardings on the
 * main roads, paste-up rows on the terrace walls, and the Tunday Kebab stall.
 *
 * The four film posters are ORIGINAL illustrations from the asset pipeline (assets/prompts/cinema.json →
 * public/generated/cinema/*.webp, listed in the manifest): a homage to hand-painted Bollywood hoardings, with
 * silhouettes only, no real faces and no copy of any real poster. Their painted titles are part of the art,
 * the one written exception to "no text baked into generated images".
 *
 * Each poster is drawn into a canvas with sun fade, paste creases and torn corners (alpha-tested, so the wall
 * shows through), then carried by a weathered() material (dust, variation) with a warm glow after dusk so it
 * reads at night under the light pools. Every sheet in town is a quad in ONE merged mesh per texture (six posters ×
 * two copies: a clean lit one and a torn paste-up one), and boxes go into five shared batches.
 */

export const CINEMA_POSTERS = ['dhurandhar', 'dil-ka-sahil', 'saahil-se-door', 'sholay', '3-idiots'] as const;
export type PosterName = (typeof CINEMA_POSTERS)[number];
/** Where things ended up (debug shots, wayfinding). */
export const CINEMA_SITES: { name: string; x: number; y: number; z: number }[] = [];

const FONT = '"Sofia Sans Extra Condensed", "Arial Narrow", sans-serif';
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const TITLES: Record<PosterName, string> = { 'dhurandhar': 'DHURANDHAR', 'dil-ka-sahil': 'DIL KA SAHIL', 'saahil-se-door': 'SAAHIL SE DOOR', 'sholay': 'SHOLAY', '3-idiots': '3 IDIOTS' };

// ------------------------------------------------------------------------------------------------ posters
interface PosterTex { tex: THREE.CanvasTexture; cv: HTMLCanvasElement; name: PosterName; seed: number; wear: number }
const posterTex = new Map<string, PosterTex>();
const posterMats = new Map<string, THREE.MeshStandardMaterial>();

/** Draw one copy of a poster: the print (or a plain stand-in until it loads), then fade, creases and tears. */
function drawPoster(pt: PosterTex, img: HTMLImageElement | null) {
  const { cv, seed, wear } = pt;
  const g = cv.getContext('2d')!;
  const W = cv.width, H = cv.height;
  let s = seed * 7919 + 13;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  g.clearRect(0, 0, W, H);
  if (img) g.drawImage(img, 0, 0, W, H);
  else {
    // stand-in until the print arrives: a dark sheet with the title typeset
    g.fillStyle = hex(faded(P.oxide, 0.2, P.ink)); g.fillRect(0, 0, W, H);
    g.fillStyle = hex(P.bone); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `900 ${H * 0.09}px ${FONT}`;
    TITLES[pt.name].split(' ').forEach((w, i, a) => g.fillText(w, W / 2, H * 0.75 + (i - (a.length - 1) / 2) * H * 0.075));
  }
  // sun fade: a bleached wash, stronger toward the top where the sun sits on it all day
  const fade = g.createLinearGradient(0, 0, 0, H);
  fade.addColorStop(0, `rgba(233,221,198,${0.2 * wear})`); fade.addColorStop(1, `rgba(233,221,198,${0.07 * wear})`);
  g.fillStyle = fade; g.fillRect(0, 0, W, H);
  // paste creases and the sheet joins of a hoarding printed in parts
  g.strokeStyle = 'rgba(241,236,225,0.22)'; g.lineWidth = 1.5;
  for (const y of [H / 3, (2 * H) / 3]) { g.beginPath(); g.moveTo(0, y + (r() - 0.5) * 6); g.lineTo(W, y + (r() - 0.5) * 6); g.stroke(); }
  g.beginPath(); g.moveTo(W / 2 + (r() - 0.5) * 6, 0); g.lineTo(W / 2 + (r() - 0.5) * 6, H); g.stroke();
  // grime runs from the top edge
  for (let i = 0; i < 7 * wear; i++) {
    const x = r() * W, len = H * (0.1 + r() * 0.35);
    const gr = g.createLinearGradient(0, 0, 0, len);
    gr.addColorStop(0, 'rgba(60,50,40,0.22)'); gr.addColorStop(1, 'rgba(60,50,40,0)');
    g.fillStyle = gr; g.fillRect(x, 0, 3 + r() * 9, len);
  }
  // tears: corners peeled off, a strip gone from one edge, flakes (cut to alpha: the wall shows through)
  g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000';
  const tearCorner = (cx: number, cy: number, size: number) => {
    const sx = cx ? -1 : 1, sy = cy ? -1 : 1;
    g.beginPath(); g.moveTo(cx * W, cy * H);
    const n = 6;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI / 2, rad = size * (0.75 + r() * 0.5);
      g.lineTo(cx * W + sx * Math.cos(a) * rad, cy * H + sy * Math.sin(a) * rad);
    }
    g.closePath(); g.fill();
  };
  const corners: [number, number][] = [[0, 0], [1, 0], [0, 1], [1, 1]];
  for (const [cx, cy] of corners) if (r() < 0.35 + wear * 0.35) tearCorner(cx, cy, W * (0.05 + r() * 0.13 * wear));
  if (r() < 0.6 * wear) {
    // a long strip torn up from the bottom edge
    const x = W * (0.15 + r() * 0.6), w = W * (0.04 + r() * 0.06), h = H * (0.08 + r() * 0.16);
    g.beginPath(); g.moveTo(x, H); g.lineTo(x + w * 0.2, H - h * 0.6); g.lineTo(x + w * 0.55, H - h); g.lineTo(x + w * 0.8, H - h * 0.5); g.lineTo(x + w, H); g.closePath(); g.fill();
  }
  for (let i = 0; i < 26 * wear; i++) { g.beginPath(); g.ellipse(r() * W, r() * H, 1 + r() * 5, 1 + r() * 3, r() * 3, 0, Math.PI * 2); g.fill(); }
  g.globalCompositeOperation = 'source-over';
  pt.tex.needsUpdate = true;
}

/** One shared material per (poster, copy, glow): the same sheet can hang in several places. */
function posterMaterial(name: PosterName, copy: number, glow: number, wear: number) {
  const key = `${name}:${copy}:${glow}`;
  const have = posterMats.get(key);
  if (have) return have;
  const tk = `${name}:${copy}`;
  let pt = posterTex.get(tk);
  if (!pt) {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 768;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    pt = { tex, cv, name, seed: CINEMA_POSTERS.indexOf(name) * 31 + copy * 7 + 3, wear };
    posterTex.set(tk, pt);
    drawPoster(pt, null);
  }
  const m = weathered({ color: 0xffffff, lines: 0, tide: 0, dust: 0.3, variation: 0.14, roughness: 0.95, rust: 0 });
  m.map = pt.tex;
  m.alphaTest = 0.5;
  m.polygonOffset = true; m.polygonOffsetFactor = -2;
  if (glow) {
    // the sheet glows warmly after dusk (as signs.ts glowAtNight, but weathered() already declares uDusk / uNight)
    m.emissive = new THREE.Color(0xffd6a0); m.emissiveMap = pt.tex; m.emissiveIntensity = glow;
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r);
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= clamp(uDusk * 0.7 + uNight, 0.0, 1.4);');
    };
  }
  m.customProgramCacheKey = () => `mz-cinema-poster-${glow ? 1 : 0}`;
  posterMats.set(key, m);
  return m;
}

/** Fetch the prints listed in the manifest (cache-busted `?v=` URLs, as the menu and Archive use) and redraw. */
function loadPosters() {
  loadManifest().then(async (assets) => {
    for (const name of CINEMA_POSTERS) {
      const a = assets.find((x) => x.id === name && /cinema/.test(`${x.kind} ${x.src}`));
      const img = await loadImage(a?.src);
      if (!img) continue;
      for (const pt of posterTex.values()) if (pt.name === name) drawPoster(pt, img);
    }
  }).catch(() => {});
}

// ------------------------------------------------------------------------------------------------ figures
/**
 * Stand a few characters in a pose and bake them into ONE static mesh (the kebab queue): the rig costs ~12 draw
 * calls a head, a baked knot of people costs one. Colours are re-tinted so they are not the named NPCs' twins.
 */
function bakeFigures(defs: { kind: CharKind; x: number; y: number; z: number; yawDeg: number; action?: CharAction; tint: number; t?: number }[]) {
  const geos: THREE.BufferGeometry[] = [];
  let mat: THREE.Material | null = null;
  for (const d of defs) {
    const c = createCharacter(d.kind);
    c.group.position.set(d.x, d.y, d.z);
    c.group.rotation.y = THREE.MathUtils.degToRad(d.yawDeg);
    c.setAction(d.action ?? 'idle');
    c.update(d.t ?? 0.4, 0);
    c.group.updateMatrixWorld(true);
    const tint = new THREE.Color(d.tint);
    c.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.visible || !m.geometry.attributes.color || !m.geometry.attributes.normal || !m.geometry.attributes.position?.count) return;
      if (!(m.material as THREE.Material & { isMeshToonMaterial?: boolean }).isMeshToonMaterial) return; // kites, lines
      mat ??= m.material as THREE.Material;
      const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
      const col = g.attributes.color as THREE.BufferAttribute;
      const k = new THREE.Color();
      for (let i = 0; i < col.count; i++) {
        k.fromBufferAttribute(col, i);
        // clothes take the tint; skin and near-neutrals mostly keep their own colour
        const sat = Math.max(k.r, k.g, k.b) - Math.min(k.r, k.g, k.b);
        k.lerp(tint, 0.25 + Math.min(0.4, sat * 1.2));
        col.setXYZ(i, k.r, k.g, k.b);
      }
      geos.push(g);
    });
    c.dispose();
  }
  if (!geos.length || !mat) return null;
  const mesh = new THREE.Mesh(mergeGeometries(geos)!, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// ------------------------------------------------------------------------------------------------ build
export function buildCinema(ctx: CityCtx) {
  if (typeof document === 'undefined') return;
  const M = mats();
  const root = new THREE.Group();
  root.name = 'cinema';
  ctx.group.add(root);
  const concrete = new BoxBatch(M.concrete), paint = new BoxBatch(M.paint), steel = new BoxBatch(M.steel), cloth = new BoxBatch(M.cloth, false), lamp = new BoxBatch(M.lamp, false);
  const IRON = faded(P.ink, 0.3, P.taupe);
  const put = (m: THREE.Object3D, x: number, y: number, z: number, ry = 0, rz = 0) => { m.position.set(x, y, z); m.rotation.set(0, ry, rz); root.add(m); return m; };
  const frame = (x: number, z: number, ry: number, y = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(1, 1, 1));
  const terraceAt = (x: number) => ctx.buildings.find((q) => q.kind === 'terrace' && q.z0 !== undefined && q.z > -100 && Math.abs(q.x - x) < q.w / 2);

  // ---- every sheet in town: quads collected per (poster, copy), merged into one mesh per texture at the end ----
  // copy 0 = a clean sheet under a lamp (hoardings, cinema cases); copy 1 = a torn, faded paste-up
  const sheets = new Map<string, THREE.BufferGeometry[]>();
  const sheet = (name: PosterName, w: number, copy: 0 | 1, m: THREE.Matrix4) => {
    const key = `${name}:${copy}`;
    let list = sheets.get(key);
    if (!list) sheets.set(key, (list = []));
    list.push(new THREE.PlaneGeometry(w, w * 1.5).applyMatrix4(m));
  };
  const sheetAt = (name: PosterName, w: number, copy: 0 | 1, x: number, y: number, z: number, ry = 0, rz = 0) =>
    sheet(name, w, copy, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, rz)), new THREE.Vector3(1, 1, 1)));
  /** a poster in a thin painted frame, flat on a wall facing +z */
  const framed = (name: PosterName, x: number, yMid: number, z: number, w: number, col: number) => {
    paint.add(x, yMid - w * 0.75 - 0.08, z, w + 0.16, w * 1.5 + 0.16, 0.05, 0, col);
    sheetAt(name, w, 0, x, yMid, z + 0.045);
  };

  // ---------------------------------------------------------------- Nazakat Talkies: the cinema front and its marquee
  // The terrace fronts carry a colonnade (columns every 4 m, 2.5 m out from the wall, roof slab at 6.65 m), so the
  // cinema is built around it: the lobby is the walk behind four bays of columns, the marquee hangs on the
  // colonnade's roof edge, and a painted frontispiece with the three big sheets stands on that roof.
  {
    const b = terraceAt(150);
    const WZ = b ? b.z0! + b.steps![0].d : -25, Y = 0.18;
    const CX = b ? b.x - b.steps![0].w / 2 + 0.4 + Math.round((150 - (b.x - b.steps![0].w / 2 + 0.4)) / 4) * 4 : 150.4; // on a column
    const ROOF = (b ? b.steps![0].h : 7), FZ = WZ + 2.8; // colonnade roof top, and its front edge
    const APRICOT = faded(P.apricot, 0.3, P.bone), OXIDE = faded(P.oxide, 0.25, P.bone), CREAM = faded(P.bone, 0.4, P.salt), DARK = faded(P.oxide, 0.1, P.ink);
    // frontispiece on the colonnade roof: a wide panel, a stepped central pylon, three fins, corner pilasters, a cornice
    paint.add(CX, ROOF, FZ - 0.6, 16, 5.6, 0.5, 0, APRICOT);
    paint.add(CX, ROOF, FZ - 0.52, 4.4, 7.3, 0.66, 0, OXIDE);
    for (const s of [-1, 1]) paint.add(CX + s * 2.95, ROOF, FZ - 0.56, 1.5, 6.3, 0.58, 0, faded(OXIDE, 0.3, P.bone));
    for (const fx of [-1.2, 0, 1.2]) concrete.add(CX + fx, ROOF + 7.3, FZ - 0.52, 0.24, fx ? 0.9 : 1.6, 0.66, 0, CREAM);
    for (const s of [-1, 1]) paint.add(CX + s * 7.85, ROOF, FZ - 0.56, 0.34, 5.9, 0.58, 0, CREAM);
    paint.add(CX, ROOF + 5.6, FZ - 0.6, 16.3, 0.2, 0.6, 0, CREAM);
    // the marquee: a deep fascia on the roof edge, bulbs under it, the name in lights
    paint.add(CX, ROOF - 1.55, FZ + 0.02, 16.4, 1.6, 0.22, 0, DARK);
    for (const yy of [ROOF - 1.6, ROOF + 0.02]) paint.add(CX, yy, FZ + 0.04, 16.5, 0.07, 0.26, 0, faded(P.sulfur, 0.35, P.bone));
    for (let k = 0; k < 16; k++) lamp.add(CX - 7.5 + k, ROOF - 1.74, FZ - 0.05, 0.16, 0.12, 0.16);
    const marquee = makeSign({ lines: ['Nazakat Talkies', 'now showing · four shows daily · balcony extra'], w: 14.5, h: 1.4, ink: P.salt, ground: null, fade: 0.15, glow: 1.4 });
    put(marquee, CX, ROOF - 0.75, FZ + 0.25);
    // the lobby wall behind the columns: a painted dado, two pairs of doors, a ticket window, "coming soon" cases
    paint.add(CX, Y, WZ + 0.04, 16, ROOF - 2.0, 0.08, 0, APRICOT);
    paint.add(CX, Y, WZ + 0.07, 16, 0.9, 0.06, 0, faded(P.cobalt, 0.45, P.taupe));
    for (const dx of [-2, 2]) for (const s of [-1, 1]) {
      paint.add(CX + dx + s * 0.62, Y, WZ + 0.11, 1.18, 2.6, 0.05, 0, faded(P.shadowTeal, 0.1, P.ink));
      paint.add(CX + dx + s * 0.14, Y + 1.15, WZ + 0.15, 0.06, 0.5, 0.05, 0, faded(P.sulfur, 0.4, P.bone));
    }
    paint.add(CX + 7.0, 1.2, WZ + 0.1, 1.2, 1.0, 0.05, 0, P.shadowTeal);
    paint.add(CX + 7.0, 1.1, WZ + 0.22, 1.4, 0.08, 0.3, 0, CREAM);
    const CASE = faded(P.sulfur, 0.45, P.bone);
    framed('saahil-se-door', CX - 6.7, 2.0, WZ + 0.1, 1.3, CASE);
    framed('dil-ka-sahil', CX - 5.2, 2.0, WZ + 0.1, 1.3, CASE);
    framed('dil-ka-sahil', CX + 5.3, 2.0, WZ + 0.1, 1.3, CASE);
    framed('3-idiots', CX, 2.0, WZ + 0.1, 1.3, CASE);
    // the big three on the frontispiece: DHURANDHAR on the pylon, flanked by the western and the comedy
    framed('dhurandhar', CX, ROOF + 3.75, FZ - 0.19, 3.6, CREAM);
    framed('sholay', CX - 5.5, ROOF + 2.85, FZ - 0.35, 3.0, CREAM);
    framed('3-idiots', CX + 5.5, ROOF + 2.85, FZ - 0.35, 3.0, CREAM);
    registerLightPool(CX - 4, 0.18, FZ + 0.9, 7, 0.85);
    registerLightPool(CX + 4, 0.18, FZ + 0.9, 7, 0.85);
    registerLightPool(CX, 0.18, WZ + 1.3, 6, 0.9);
    CINEMA_SITES.push({ name: 'cinema', x: CX, y: 4, z: WZ });
  }

  // ---------------------------------------------------------------- hoardings: a sheet on two posts, lit from above
  const hoarding = (x: number, z: number, ry: number, name: PosterName, w = 3.6) => {
    const Mx = frame(x, z, ry, 0.18);
    const h = w * 1.5, y0 = 2.5;
    for (const s of [-1, 1]) {
      steel.addLocal(Mx, s * (w / 2 - 0.3), 0, -0.2, 0.16, y0 + h + 0.3, 0.16, 0, IRON);
      steel.addLocal(Mx, s * (w / 2 - 0.3), 0, -1.1, 0.1, y0 + h * 0.55, 0.1, 0, IRON, -0.36); // raking strut behind
      steel.addLocal(Mx, s * w * 0.3, y0 + h + 0.22, -0.1, 0.05, 0.05, 1.3, 0, IRON); // lamp arms
    }
    paint.addLocal(Mx, 0, y0 - 0.15, -0.1, w + 0.3, h + 0.3, 0.1, 0, faded(P.bone, 0.3, P.taupe));
    for (const yy of [y0 + 0.4, y0 + h - 0.6]) steel.addLocal(Mx, 0, yy, -0.2, w, 0.1, 0.08, 0, IRON);
    lamp.addLocal(Mx, 0, y0 + h + 0.2, 1.15, w * 0.8, 0.08, 0.22);
    sheet(name, w, 0, Mx.clone().multiply(new THREE.Matrix4().makeTranslation(0, y0 + h / 2, -0.03)));
    const f = new THREE.Vector3(0, 0, 2.4).applyMatrix4(Mx);
    registerLightPool(f.x, 0.18, f.z, 5.5, 0.9);
    ctx.col(x, 0.18, z, 0.5, 3, 0.5);
    CINEMA_SITES.push({ name: `hoarding:${name}`, x, y: y0 + h / 2, z });
  };
  // ---------------------------------------------------------------- bill walls: a board fence plastered two rows deep
  /** A site fence of rough boards on posts, facing local +z, plastered with the same few sheets over and over. */
  const billWall = (x: number, z: number, ry: number, names: PosterName[], seed = 1) => {
    const Mx = frame(x, z, ry, 0.18);
    const w = 1.0, gap = 0.06, n = names.length, L = n * (w + gap) + 0.4;
    paint.addLocal(Mx, 0, 0.12, -0.06, L, 3.5, 0.08, 0, faded(P.taupe, 0.45, P.bone));
    for (let k = 0; k <= Math.ceil(L / 2.4); k++) steel.addLocal(Mx, -L / 2 + Math.min(L, k * 2.4), 0, -0.16, 0.1, 3.75, 0.1, 0, IRON);
    lamp.addLocal(Mx, 0, 3.85, 0.5, Math.min(L * 0.5, 3.2), 0.07, 0.2);
    steel.addLocal(Mx, 0, 3.8, 0.0, 0.05, 0.05, 0.55, 0, IRON);
    let s = seed * 9301 + 49297;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let row = 0; row < 2; row++) for (let i = 0; i < n; i++) {
      if (r() < 0.08) continue; // one torn off entirely
      const nm = names[(i + row * 2 + (seed % 3)) % n];
      const m = Mx.clone().multiply(new THREE.Matrix4().compose(
        new THREE.Vector3(-L / 2 + 0.2 + w / 2 + i * (w + gap) + (r() - 0.5) * 0.03, 1.0 + row * (w * 1.5 + 0.05) + (r() - 0.5) * 0.04, 0.03 + (i % 3) * 0.002 + row * 0.001),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, (r() - 0.5) * 0.035)), new THREE.Vector3(1, 1, 1)));
      sheet(nm, w, 1, m);
    }
    const f = new THREE.Vector3(0, 0, 1.6).applyMatrix4(Mx);
    registerLightPool(f.x, 0.18, f.z, Math.min(7, L * 0.7), 0.85);
    const along = Math.abs(Math.sin(ry)) > 0.7;
    ctx.col(x, 0.18, z, along ? 0.3 : L, 3.6, along ? L : 0.3);
    CINEMA_SITES.push({ name: 'bill-wall', x, y: 2, z });
  };
  /** three paste-ups on a terrace wall, centred in a colonnade bay near x */
  const pasteUps = (x: number, names: PosterName[]) => {
    const b = terraceAt(x);
    if (!b) return;
    const wz = b.z0! + b.steps![0].d, col0 = b.x - b.steps![0].w / 2 + 0.4;
    const cx = col0 + Math.floor((x - col0) / 4) * 4 + 2;
    if (cx + 2 > b.x + b.steps![0].w / 2) return;
    names.slice(0, 3).forEach((n, i) => sheetAt(n, 1.05, 1, cx + (i - 1) * 1.12, 1.75 + ((i * 37) % 5) * 0.012, wz + 0.035 + i * 0.002, 0, ((i * 53) % 7 - 3) * 0.006));
    registerLightPool(cx, 0.18, wz + 1.8, 4, 0.8);
  };

  const E = -Math.PI / 2, W = Math.PI / 2; // a wall on the east pavement faces west (−x), and the reverse
  // ---- the spawn avenue (x = 4) from the Mikro edge down to the sea wall: the first minute of the game ----
  billWall(-9.0, -66, W, ['sholay', '3-idiots', 'dhurandhar', 'sholay', 'dhurandhar', 'dil-ka-sahil', '3-idiots', 'dhurandhar', 'saahil-se-door'], 1);
  billWall(16.8, -84, E, ['dhurandhar', 'dhurandhar', 'sholay', '3-idiots', 'sholay', 'saahil-se-door', 'dil-ka-sahil'], 2);
  billWall(-9.0, -106, W, ['3-idiots', 'sholay', 'sholay', 'dil-ka-sahil', 'dhurandhar', 'saahil-se-door'], 3);
  billWall(16.8, -31, E, ['3-idiots', 'sholay', '3-idiots', 'dhurandhar', 'dhurandhar'], 4);
  hoarding(13.2, -100, Math.PI + 0.5, 'dhurandhar');
  hoarding(-5.2, -40, Math.PI - 0.5, 'sholay');
  hoarding(13.2, -24.5, Math.PI + 0.7, '3-idiots');
  hoarding(-5.2, -122, Math.PI - 0.5, 'dil-ka-sahil');
  // ---- the Corniche, city side, at the street corners: turned to face the oncoming lane, both ways ----
  hoarding(91, -23.2, -1.0, 'saahil-se-door');
  hoarding(187, -23.2, -1.0, 'dil-ka-sahil');
  hoarding(283, -23.2, -1.0, 'sholay');           // by the east ramp
  hoarding(301, -23.2, 1.0, 'dhurandhar');
  hoarding(-83, -23.2, 1.0, 'dhurandhar');
  hoarding(-179, -23.2, 1.0, '3-idiots');          // by the Old Port ramp
  hoarding(-197, -23.2, -1.0, 'sholay');
  hoarding(-275, -23.2, 1.0, 'dil-ka-sahil');
  for (const [x, names] of [
    [44, ['sholay', 'sholay', '3-idiots']], [71, ['dhurandhar', 'saahil-se-door', 'sholay']], [122, ['3-idiots', 'dil-ka-sahil', 'sholay']],
    [174, ['saahil-se-door', 'dhurandhar', 'dhurandhar']], [215, ['dil-ka-sahil', 'dhurandhar', 'sholay']], [262, ['3-idiots', '3-idiots', 'saahil-se-door']],
    [-13.5, ['sholay', 'dil-ka-sahil', 'dhurandhar']], [-58, ['3-idiots', '3-idiots', 'dhurandhar']],
  ] as [number, PosterName[]][]) pasteUps(x, names);
  // ---- Mikro: the avenue and the next road east, north of the first cross street; the Old Port roads ----
  hoarding(13.2, -158, Math.PI + 0.5, 'sholay');
  billWall(-5.6, -172, W, ['dhurandhar', '3-idiots', 'dil-ka-sahil', 'sholay', 'dil-ka-sahil'], 5);
  hoarding(109.2, -250, Math.PI + 0.5, '3-idiots');
  hoarding(-5.2, -254, Math.PI - 0.5, 'dhurandhar');
  billWall(109.6, -172, E, ['sholay', 'saahil-se-door', 'dhurandhar', '3-idiots'], 6);
  hoarding(-178.8, -60, Math.PI + 0.5, 'dhurandhar'); // Old Port: the road down to the west ramp
  billWall(-197.6, -90, W, ['dhurandhar', 'sholay', 'sholay', '3-idiots', 'dil-ka-sahil', 'saahil-se-door'], 7);
  hoarding(-274.8, -46, Math.PI + 0.5, 'saahil-se-door');
  billWall(-101.6, -62, W, ['3-idiots', 'sholay', 'dhurandhar', 'sholay'], 8);

  // ---------------------------------------------------------------- Tunday Kebab
  /**
   * The stall, built in its own frame: origin at the foot of its back wall, facing local +z, `half` metres to each
   * side. `standalone` adds its own back wall, roof and sign posts (on the avenue); otherwise it sits in two bays
   * of a terrace colonnade and borrows the columns (on the Corniche).
   */
  const kebabStall = (ox: number, oz: number, ry: number, half: number, standalone: boolean, bright: number) => {
    const Mx = frame(ox, oz, ry, 0);
    const Y = 0.18, CZ = 2.5; // the counter line
    const MINT = faded(P.mint, 0.35, P.bone), COB = faded(P.cobalt, 0.45, P.bone), OX = faded(P.oxide, 0.25, P.bone), SOOT = faded(P.ink, 0.15, P.taupe);
    const world = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(Mx);
    const putL = (m: THREE.Object3D, x: number, y: number, z: number) => { m.applyMatrix4(Mx.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z))); root.add(m); };
    const pool = (x: number, z: number, r: number, warm: number) => { const p = world(x, 0, z); registerLightPool(p.x, 0.18, p.z, r, warm); };
    const colL = (x: number, z: number, sx: number, sy: number, sz: number) => { const p = world(x, 0, z); const t = Math.abs(Math.sin(ry)) > 0.7; ctx.col(p.x, Y, p.z, t ? sz : sx, sy, t ? sx : sz); };
    for (const s of [-1, 1]) paint.addLocal(Mx, s * (half + 0.1), Y, 1.1, 0.1, 3.2, 2.2, 0, MINT); // partitions
    if (standalone) {
      paint.addLocal(Mx, 0, Y, 0.06, half * 2 + 0.3, 3.4, 0.12, 0, MINT);
      concrete.addLocal(Mx, 0, 3.5, 1.5, half * 2 + 0.7, 0.16, 3.3, 0, faded(P.bone, 0.3, P.salt));
      for (const px of [-half, 0, half]) concrete.addLocal(Mx, px, Y, CZ, 0.3, 3.35, 0.3, 0, faded(P.bone, 0.2, P.salt));
      colL(0, 0.6, half * 2 + 0.3, 3.4, 1.2);
    }
    // the open counter with its tawa (a wide iron griddle of kebabs), parathas stacked beside it
    const cw = half * 2 - 2.0, cx = -0.9;
    paint.addLocal(Mx, cx, Y, CZ, cw, 1.0, 0.6, 0, COB);
    concrete.addLocal(Mx, cx, Y + 1.0, CZ, cw + 0.2, 0.06, 0.74, 0, P.salt);
    paint.addLocal(Mx, -2.0, Y + 1.06, CZ, 1.1, 0.05, 0.62, 0, SOOT);
    for (let k = 0; k < 10; k++) paint.addLocal(Mx, -2.38 + (k % 5) * 0.19, Y + 1.11, CZ - 0.12 + Math.floor(k / 5) * 0.24, 0.14, 0.035, 0.14, k * 0.4, faded(P.oxide, 0.25, P.ink));
    for (let k = 0; k < 5; k++) paint.addLocal(Mx, -0.8, Y + 1.06 + k * 0.025, CZ, 0.36, 0.022, 0.36, k * 0.5, faded(P.apricot, 0.35, P.bone));
    for (let k = 0; k < 3; k++) steel.addLocal(Mx, 0.7 + k * 0.22, Y + 1.06, CZ + 0.05, 0.12, 0.16, 0.12, 0, faded(P.bone, 0.2, P.taupe)); // steel tumblers
    // the charcoal sigri at one end, out on the pavement: an iron trough on legs, skewers across the coals
    const GX = half - 0.8, GZ = CZ + 0.45;
    for (const sx of [-0.5, 0.5]) for (const sz of [-0.22, 0.22]) steel.addLocal(Mx, GX + sx, Y, GZ + sz, 0.05, 0.85, 0.05, 0, IRON);
    steel.addLocal(Mx, GX, Y + 0.82, GZ, 1.2, 0.24, 0.56, 0, SOOT);
    for (let k = 0; k < 7; k++) {
      steel.addLocal(Mx, GX - 0.48 + k * 0.16, Y + 1.09, GZ, 0.018, 0.018, 0.9, 0, P.bone);
      paint.addLocal(Mx, GX - 0.48 + k * 0.16, Y + 1.075, GZ - 0.02, 0.055, 0.055, 0.42, 0, faded(P.oxide, 0.15 + (k % 3) * 0.1, P.ink));
    }
    // coals: written exception to weathered(): an emissive bed that glows day and night
    const coals = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.03, 0.46), new THREE.MeshStandardMaterial({ color: 0x2a1a14, emissive: new THREE.Color(P.sodium).lerp(new THREE.Color(P.signal), 0.45), emissiveIntensity: 2.2, roughness: 1 }));
    putL(coals, GX, Y + 1.05, GZ);
    // the hand-painted board across the front, and a striped awning hung under it
    const sw = half * 2 + 0.2, sh = standalone ? 1.9 : 1.4, sy = standalone ? 3.7 : 3.45;
    paint.addLocal(Mx, 0, sy, CZ + 0.3, sw + 0.2, sh + 0.1, 0.08, 0, faded(P.bone, 0.2, P.taupe));
    putL(kebabSign(sw, sh, bright), 0, sy + 0.05 + sh / 2, CZ + 0.39);
    const strips = Math.round((half * 2) / 0.5);
    for (let k = 0; k < strips; k++) cloth.addLocal(Mx, -half + 0.25 + k * 0.5, 3.12, CZ + 0.95, 0.5, 0.035, 1.3, 0, k % 2 ? P.salt : OX, 0.32);
    for (let k = 0; k < strips; k++) cloth.addLocal(Mx, -half + 0.25 + k * 0.5, 2.68, CZ + 1.55, 0.5, 0.24, 0.03, 0, k % 2 ? P.salt : OX); // valance
    // the lit inside of the stall on the back wall: shelves of jars and pans, glowing tungsten after dusk
    putL(stallInterior(half * 2 - 0.1, 2.6, bright * 1.15), 0, 1.95, standalone ? 0.14 : 0.06);
    for (let k = 0; k < (standalone ? 5 : 2); k++) lamp.addLocal(Mx, -half + (k + 0.5) * (half * 2) / (standalone ? 5 : 2), 3.0, CZ - 0.5 + (standalone ? 1.9 : 0), 0.16, 0.16, 0.16);
    pool(0, CZ + 0.8, standalone ? 9 : 6.5, 0.75);
    pool(0, 1.2, 4.5, 0.75);
    if (standalone) { pool(-half * 0.6, CZ + 2.2, 6, 0.8); pool(half * 0.6, CZ + 2.2, 6, 0.8); }
    const g = world(GX, Y + 1.15, GZ);
    root.add(smoke(g.x, g.y, g.z));
    // the cook behind the counter, and a queue on the pavement (baked into one mesh)
    const deg = THREE.MathUtils.radToDeg(ry);
    const who = (kind: CharKind, x: number, z: number, yawDeg: number, tint: number, t: number, action?: CharAction) => { const p = world(x, 0, z); return { kind, x: p.x, y: Y, z: p.z, yawDeg: yawDeg + deg, tint, t, action }; };
    const people = bakeFigures([
      who('mechanic', -1.9, CZ - 0.85, -90, P.salt, 0.3, 'talk'),
      who('ferryClerk', -1.9, CZ + 0.95, 90, faded(P.apricot, 0.2), 1.1),
      who('kioskKeeper', -2.9, CZ + 1.1, 55, faded(P.cobalt, 0.4), 2.3, 'talk'),
      who('pilot', -3.9, CZ + 1.15, 20, faded(P.oxide, 0.3, P.taupe), 3.1),
      who('boy', 1.6, CZ + 1.0, 60, P.mint, 0.9),
      ...(standalone ? [who('widow', 0.4, CZ + 1.05, 80, faded(P.sulfur, 0.4), 1.7), who('fisherman', 2.6, CZ - 0.9, -90, P.bone, 2.0)] : []),
    ]);
    if (people) root.add(people);
    colL(cx, CZ, cw + 0.1, 1.1, 0.7);
    colL(GX, GZ, 1.2, 1.1, 0.6);
    const o = world(0, 2, CZ);
    CINEMA_SITES.push({ name: 'tunday-kebab', x: o.x, y: 2, z: o.z });
  };
  // the big one on the spawn avenue: east pavement, back to the terrace's side wall, facing the road; the first
  // drive of the game (south from z = −70) passes it within seconds
  kebabStall(17.4, -52, E, 4.7, true, 1.5);
  // and the original in two bays of the Corniche colonnade
  {
    const b = terraceAt(82);
    const col0 = b ? b.x - b.steps![0].w / 2 + 0.4 : 18.4;
    kebabStall(col0 + Math.round((82.4 - col0) / 4) * 4, b ? b.z0! + b.steps![0].d : -25, 0, 3.6, false, 1.0);
  }

  // ---- one merged mesh per poster texture ----
  for (const [key, geos] of sheets) {
    const [name, copy] = key.split(':') as [PosterName, string];
    const lit = copy === '0';
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, posterMaterial(name, Number(copy), lit ? 0.6 : 0.28, lit ? 0.4 : 1));
    mesh.receiveShadow = true;
    mesh.name = `posters:${key}`;
    root.add(mesh);
  }
  for (const b of [concrete, paint, steel, cloth, lamp]) if (b.count) root.add(b.build());
  loadPosters();
}

// ------------------------------------------------------------------------------------------------ kebab stall parts
let fontsIn = false;
const redraw: (() => void)[] = [];
if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.load(`900 120px ${FONT}`).then(() => { fontsIn = true; redraw.splice(0).forEach((f) => f()); }).catch(() => {});
}
function canvasBoard(w: number, h: number, draw: (g: CanvasRenderingContext2D, W: number, H: number) => void, glow: number) {
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * 160); cv.height = Math.round(h * 160);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const run = () => { const g = cv.getContext('2d')!; g.clearRect(0, 0, cv.width, cv.height); draw(g, cv.width, cv.height); tex.needsUpdate = true; };
  run();
  if (!fontsIn) redraw.push(run);
  // written exception to weathered(): a painted board is a decal (as signs.ts); its wear is painted into the canvas
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 });
  glowAtNight(mat, tex, glow);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.receiveShadow = true;
  return m;
}

/** TUNDAY KEBAB: an original sign-painter's board (homage by name only, no real logo): wobbly capitals, a shadow, flames. */
function kebabSign(w: number, h: number, glow = 1.0) {
  return canvasBoard(w, h, (g, W, H) => {
    let s = 4242;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    g.fillStyle = hex(faded(P.signal, 0.25, P.oxide)); g.fillRect(0, 0, W, H);
    // brushy ground: darker strokes left by a wide brush
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(60,20,12,${0.04 + r() * 0.06})`; g.fillRect(0, r() * H, W, 2 + r() * 8); }
    // double border, hand-ruled
    g.strokeStyle = hex(faded(P.sulfur, 0.25, P.bone)); g.lineWidth = H * 0.035; g.strokeRect(H * 0.06, H * 0.06, W - H * 0.12, H - H * 0.12);
    g.strokeStyle = hex(P.salt); g.lineWidth = H * 0.012; g.strokeRect(H * 0.115, H * 0.115, W - H * 0.23, H - H * 0.23);
    // the name: one letter at a time, each a little off level, sulfur shadow under salt
    const text = 'TUNDAY KEBAB';
    g.font = `900 ${H * 0.56}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    const adv = text.split('').map((c) => (c === ' ' ? H * 0.18 : g.measureText(c).width + H * 0.035));
    const total = adv.reduce((a, b) => a + b, 0);
    const sc = Math.min(1, (W * 0.74) / total);
    let x = W / 2 - (total * sc) / 2;
    text.split('').forEach((c, i) => {
      const cx = x + (adv[i] * sc) / 2, cy = H * 0.42 + (r() - 0.5) * H * 0.035, rot = (r() - 0.5) * 0.07;
      x += adv[i] * sc;
      if (c === ' ') return;
      for (const [dx, dy, col] of [[H * 0.045, H * 0.05, hex(faded(P.ink, 0.1, P.oxide))], [H * 0.02, H * 0.022, hex(faded(P.sulfur, 0.1, P.bone))], [0, 0, hex(P.salt)]] as [number, number, string][]) {
        g.save(); g.translate(cx + dx, cy + dy); g.rotate(rot); g.scale(sc, 1.05); g.fillStyle = col; g.fillText(c, 0, 0); g.restore();
      }
    });
    g.font = `800 ${H * 0.15}px ${FONT}`; g.fillStyle = hex(faded(P.sulfur, 0.3, P.bone));
    g.fillText('GALAWATI  ·  PARATHA  ·  SHEERMAL  ·  SINCE THE SEA', W / 2, H * 0.8);
    // a painted flame at each end
    const flame = (fx: number, flip: number) => {
      for (const [k, col] of [[1, hex(faded(P.sulfur, 0.1, P.bone))], [0.6, hex(P.sodium)], [0.3, hex(P.salt)]] as [number, string][]) {
        g.fillStyle = col; g.beginPath();
        g.moveTo(fx, H * 0.7);
        g.bezierCurveTo(fx - flip * H * 0.22 * k, H * 0.6, fx - flip * H * 0.12 * k, H * 0.4, fx + flip * H * 0.03, H * (0.7 - 0.5 * k));
        g.bezierCurveTo(fx + flip * H * 0.2 * k, H * 0.45, fx + flip * H * 0.2 * k, H * 0.62, fx, H * 0.7);
        g.fill();
      }
    };
    flame(W * 0.085, 1); flame(W * 0.915, -1);
    // flaking and sun fade
    g.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(207,198,180,${0.25 + r() * 0.45})`; g.beginPath(); g.ellipse(r() * W, r() * H, 1 + r() * 5, 1 + r() * 2.5, r() * 3, 0, Math.PI * 2); g.fill(); }
    g.globalCompositeOperation = 'source-over';
  }, glow);
}

/** The inside of the stall as a lit backdrop: warm wall, shelves, jars, hanging pans. */
function stallInterior(w: number, h: number, glow = 1.15) {
  return canvasBoard(w, h, (g, W, H) => {
    const gr = g.createRadialGradient(W * 0.45, H * 0.25, 0, W * 0.45, H * 0.25, W * 0.6);
    gr.addColorStop(0, '#f1d9a6'); gr.addColorStop(1, '#8a6a44');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.fillStyle = hex(faded(P.taupe, 0.1, P.ink));
    for (const y of [0.34, 0.62]) g.fillRect(W * 0.04, H * y, W * 0.92, H * 0.025);
    let s = 99;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const cols = [P.oxide, P.sulfur, P.mint, P.bone, P.apricot, P.cobalt];
    for (const y of [0.34, 0.62]) for (let x = 0.07; x < 0.93; x += 0.05 + r() * 0.04) {
      const jh = H * (0.1 + r() * 0.1), jw = W * (0.022 + r() * 0.012);
      g.fillStyle = hex(faded(cols[Math.floor(r() * cols.length)], 0.3, P.taupe));
      g.fillRect(W * x, H * y - jh, jw, jh);
    }
    g.fillStyle = hex(faded(P.ink, 0.25, P.taupe));
    for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(W * (0.62 + k * 0.09), H * 0.8, H * (0.07 + (k % 2) * 0.02), 0, Math.PI * 2); g.fill(); g.fillRect(W * (0.62 + k * 0.09) - 2, H * 0.66, 4, H * 0.08); }
  }, glow);
}

/** Charcoal smoke: a dozen soft points rising and drifting from the grill, one draw call, no CPU work per frame. */
function smoke(x: number, y: number, z: number) {
  const N = 14;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) { pos[i * 3] = x + ((i * 0.37) % 1 - 0.5) * 0.8; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z + ((i * 0.61) % 1 - 0.5) * 0.3; seed[i] = (i + 0.5) / N; }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(x + 1, y + 2.5, z), 5);
  // written exception to weathered(): smoke is not a surface
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: globalUniforms.uTime, uNight: globalUniforms.uNight, uDusk: globalUniforms.uDusk, uScale: { value: 900 } },
    transparent: true, depthWrite: false,
    vertexShader: /* glsl */ `
      attribute float aSeed; uniform float uTime, uScale; varying float vT; varying float vSeed;
      void main(){
        float t = fract(uTime * 0.13 + aSeed * 7.31); vT = t; vSeed = aSeed;
        vec3 p = position;
        p.y += t * (2.6 + aSeed * 1.4);
        p.x += t * t * 1.5 + sin(t * 5.0 + aSeed * 40.0) * 0.16 * t;   // the breeze off the Floor leans it east
        p.z += sin(t * 3.0 + aSeed * 17.0) * 0.14 * t - t * 0.25;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = uScale * (0.22 + t * 0.95) / max(1.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uNight, uDusk; varying float vT; varying float vSeed;
      void main(){
        vec2 c = gl_PointCoord * 2.0 - 1.0; float r = dot(c, c);
        float a = smoothstep(1.0, 0.0, r); a *= a;
        float life = smoothstep(0.0, 0.12, vT) * (1.0 - vT);
        vec3 day = vec3(0.86, 0.83, 0.77), night = vec3(0.62, 0.42, 0.26);   // lit from below by the coals and the bulb after dark
        gl_FragColor = vec4(mix(day, night, clamp(uDusk * 0.5 + uNight, 0.0, 1.0)), a * life * (0.3 + vSeed * 0.14));
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.name = 'kebab-smoke';
  pts.renderOrder = 3;
  return pts;
}
