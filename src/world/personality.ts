import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { P } from '../core/palette';
import { weathered } from '../render/weathered';
import { seabedHeight } from './terrain';
import { BoxBatch, buildChunked, catenary } from './kit';
import { mats, faded } from './mats';
import { makeSign, glowAtNight } from './signs';
import { loftHull } from './ships';
import { createCharacter } from './characters';
import { registerLightPool } from '../render/lightPools';
import { RAMPS, SEAWALL } from './city';
import type { CityCtx } from './city';

/**
 * The city's fingerprints (planning/05-world-personality.md): evidence that people live here, remember the sea
 * and have opinions about it. Sparse: one strong detail per block face. Every piece says "the sea left" or
 * "we stayed anyway". All text is typeset in code.
 *
 * Mikro: the dry fish monument, STILL WAITING. Terraces: Tide Day bunting, the café and the cinema.
 * Old Port: the ferry office, the upturned-hull shelter. Corniche: the pointing sailor, sea marks, the banner.
 * Floor: a painted buoy field, a single standing door frame.
 */

const FONT = '"Sofia Sans Extra Condensed", "Arial Narrow", sans-serif';
const SERIF = '"Old Standard TT", Georgia, serif';
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
let fontsReady = false;
const redraws: (() => void)[] = [];
if (typeof document !== 'undefined' && document.fonts) {
  Promise.all([document.fonts.load(`900 64px ${FONT}`), document.fonts.load(`400 32px ${SERIF}`)]).then(() => { fontsReady = true; redraws.splice(0).forEach((f) => f()); }).catch(() => {});
}

/** A canvas-drawn plane (posters, boards, banners). draw() is re-run once the fonts are in. */
function canvasPlane(w: number, h: number, draw: (g: CanvasRenderingContext2D, W: number, H: number) => void, opts: { glow?: number; transparent?: boolean; px?: number } = {}) {
  const px = opts.px ?? 96;
  const cv = document.createElement('canvas');
  cv.width = Math.min(2048, Math.round(w * px)); cv.height = Math.min(2048, Math.round(h * px));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const run = () => { const g = cv.getContext('2d')!; g.clearRect(0, 0, cv.width, cv.height); draw(g, cv.width, cv.height); tex.needsUpdate = true; };
  run();
  if (!fontsReady) redraws.push(run);
  // written exception to weathered(): printed paper and painted boards are decals
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, transparent: opts.transparent ?? false, polygonOffset: true, polygonOffsetFactor: -2 });
  if (opts.glow) glowAtNight(mat, tex, opts.glow);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.receiveShadow = true;
  return m;
}
const place = (parent: THREE.Object3D, m: THREE.Object3D, x: number, y: number, z: number, ry = 0) => { m.position.set(x, y, z); m.rotation.y = ry; parent.add(m); return m; };
const font = (weight: number, px: number, serif = false) => `${weight} ${px}px ${serif ? SERIF : FONT}`;

export function buildPersonality(ctx: CityCtx) {
  const M = mats();
  const root = new THREE.Group();
  root.name = 'personality';
  ctx.group.add(root);
  const concrete = new BoxBatch(M.concrete), paint = new BoxBatch(M.paint), steel = new BoxBatch(M.steel), cloth = new BoxBatch(M.cloth, false);
  const IRON = faded(P.ink, 0.3, P.taupe);
  const terraces = ctx.buildings.filter((b) => b.kind === 'terrace' && b.z0 !== undefined);
  // the Corniche-facing terraces (front of the lowest step at z ≈ −25)
  const front = terraces.filter((b) => b.z > -100).sort((a, b) => a.x - b.x);

  // ---------------------------------------------------------------- shopfronts on the Corniche terraces
  const SHOPS: { name: string[]; ink: number; ground: number; glow: number }[] = [
    { name: ['The Low Water', 'café · tea · dominoes'], ink: P.salt, ground: faded(P.cobalt, 0.3, P.taupe), glow: 0.9 },
    { name: ['Salt & Scissors', 'barber'], ink: P.ink, ground: faded(P.mint, 0.25, P.bone), glow: 0.7 },
    { name: ['Kino Mayak'], ink: P.salt, ground: faded(P.oxide, 0.35, P.taupe), glow: 1.2 },
    { name: ['Radio Repair', 'valves · aerials · patience'], ink: P.ink, ground: faded(P.skyEnamel, 0.2, P.bone), glow: 0.6 },
    { name: ['Tinned Fish', 'the only fish in town'], ink: P.salt, ground: faded(P.cobalt, 0.45, P.taupe), glow: 0.7 },
    { name: ['Pharmacy'], ink: faded(P.mint, 0.1, P.ink), ground: P.salt, glow: 0.8 },
  ];
  const shopSpots: { x: number; z: number; shop: number }[] = [];
  front.forEach((b, i) => {
    const s0 = b.steps![0];
    const fz = b.z0! + s0.d;
    const xs = [b.x - s0.w * 0.28, b.x + s0.w * 0.22];
    xs.forEach((x, j) => shopSpots.push({ x, z: fz, shop: (i * 2 + j) % SHOPS.length }));
  });
  for (const s of shopSpots) {
    const sh = SHOPS[s.shop];
    const sign = makeSign({ lines: sh.name, w: s.shop === 2 ? 7 : 5.5, h: 1.0, ink: sh.ink, ground: sh.ground, fade: 0.2, glow: sh.glow });
    place(root, sign, s.x, 4.35, s.z + 0.06);
    registerLightPool(s.x, 0.18, s.z + 2.4, 4, 0.9);
    if (s.shop === 0) cafe(s.x, s.z);
    if (s.shop === 1) { // barber pole
      for (let k = 0; k < 6; k++) paint.add(s.x + 3.0, 1.0 + k * 0.22, s.z + 0.18, 0.16, 0.22, 0.16, 0, k % 2 ? P.salt : faded(P.cobalt, 0.3));
    }
    if (s.shop === 2) cinema(s.x, s.z);
    if (s.shop === 4) for (let k = 0; k < 4; k++) paint.add(s.x - 1.5 + k * 0.7, 0.18 + (k % 2) * 0.32, s.z + 1.1, 0.6, 0.32, 0.45, 0.1, faded([P.cobalt, P.oxide, P.sulfur, P.mint][k], 0.35, P.taupe)); // crates of tins
    if (s.shop === 5) { // enamel cross on a bracket
      const cross = new BoxBatch(weathered({ color: faded(P.mint, 0.1), roughness: 0.4, variation: 0.05, duskGlow: P.mint, duskGlowI: 1.4 }));
      cross.add(s.x + 2.4, 3.1, s.z + 0.9, 0.18, 0.9, 0.12); cross.add(s.x + 2.4, 3.46, s.z + 0.9, 0.9, 0.18, 0.12);
      root.add(cross.build());
      steel.add(s.x + 2.4, 3.9, s.z + 0.45, 0.05, 0.05, 0.9, 0, IRON);
    }
  }

  function cafe(x: number, z: number) {
    // chairs and tables under the colonnade, dominoes left mid-game, a buoy painted as a flower pot
    for (let t = 0; t < 3; t++) {
      const tx = x - 2.2 + t * 2.2, tz = z + 1.4;
      steel.add(tx, 0.18, tz, 0.06, 0.72, 0.06, 0, IRON);
      paint.add(tx, 0.9, tz, 0.75, 0.03, 0.75, 0.2, P.salt);
      for (const [dx, dz, r] of [[-0.6, 0, 0], [0.6, 0, Math.PI], [0, 0.6, -Math.PI / 2]] as [number, number, number][]) {
        paint.add(tx + dx, 0.62, tz + dz, 0.4, 0.04, 0.4, r, faded(P.mint, 0.3, P.bone));
        paint.add(tx + dx * 1.25, 0.62, tz + dz * 1.25, dz ? 0.4 : 0.04, 0.45, dz ? 0.04 : 0.4, r, faded(P.mint, 0.3, P.bone));
      }
      if (t === 1) for (let k = 0; k < 7; k++) paint.add(tx - 0.2 + (k % 4) * 0.1, 0.94, tz - 0.12 + Math.floor(k / 4) * 0.18, 0.045, 0.02, 0.09, k * 0.3, P.ink); // dominoes
    }
    const pot = new BoxBatch(M.paint, true, new THREE.SphereGeometry(0.5, 14, 10));
    pot.add(x + 3.4, 0.55, z + 1.0, 1.0, 1.0, 1.0, 0, P.sulfur);
    root.add(pot.build());
    paint.add(x + 3.4, 1.0, z + 1.0, 0.7, 0.35, 0.7, 0.3, faded(P.mint, 0.35, P.taupe)); // the geraniums, mostly stems
  }

  function cinema(x: number, z: number) {
    // a marquee: a projecting box with the one film it has ever shown
    concrete.add(x, 5.0, z + 1.2, 7.6, 0.25, 2.6, 0, P.salt);
    const board = canvasPlane(7.0, 1.1, (g, W, H) => {
      g.fillStyle = hex(P.salt); g.fillRect(0, 0, W, H);
      g.fillStyle = hex(P.ink); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = font(900, H * 0.62); g.fillText('THE SEA · SOLD OUT', W / 2, H * 0.56);
      // marquee bulbs
      for (let i = 0; i < 40; i++) { g.fillStyle = hex(P.sulfur); g.beginPath(); g.arc((i + 0.5) * W / 40, H * 0.06, H * 0.035, 0, Math.PI * 2); g.fill(); }
    }, { glow: 1.6 });
    place(root, board, x, 4.6, z + 2.52);
    registerLightPool(x, 0.18, z + 3.2, 6, 1);
  }

  // ---------------------------------------------------------------- the ferry office (Old Port end of the Corniche)
  {
    const fx = -132, fz = -1.0;
    concrete.add(fx, SEAWALL.top, fz, 9, 3.6, 5, 0, faded(P.skyEnamel, 0.4, P.bone));
    concrete.add(fx, SEAWALL.top + 3.6, fz, 10, 0.3, 6, 0, P.salt);
    paint.add(fx - 2.5, SEAWALL.top, fz - 2.52, 1.2, 2.3, 0.06, 0, faded(P.cobalt, 0.3, P.taupe)); // door
    place(root, makeSign({ lines: ['Harbour Ferries'], w: 7, h: 0.9, ink: P.salt, ground: faded(P.cobalt, 0.35, P.taupe), fade: 0.25, glow: 0.8 }), fx, SEAWALL.top + 3.2, fz - 2.56, Math.PI);
    const board = canvasPlane(3.6, 2.2, (g, W, H) => {
      g.fillStyle = hex(P.ink); g.fillRect(0, 0, W, H);
      g.fillStyle = hex(P.sulfur); g.font = font(900, H * 0.1); g.textBaseline = 'middle'; g.textAlign = 'left';
      g.fillText('DEPARTURES', W * 0.05, H * 0.09);
      const rows: [string, string, string][] = [
        ['07:40', 'KARAVAN ISLAND', 'CANCELLED'], ['09:15', 'NEW PORT', 'CANCELLED'], ['10:30', 'THE SALT LAKES', 'CANCELLED'],
        ['12:00', 'OLD SHIPYARD', 'CANCELLED'], ['14:40', '— — — — —', 'ON TIME'], ['16:20', 'THE OTHER SHORE', 'CANCELLED'], ['18:05', 'HOME', 'CANCELLED'],
      ];
      rows.forEach(([tm, dest, st], i) => {
        const y = H * (0.24 + i * 0.105);
        g.font = font(800, H * 0.075); g.fillStyle = hex(P.salt);
        g.fillText(tm, W * 0.05, y); g.fillText(dest, W * 0.22, y);
        g.fillStyle = st === 'ON TIME' ? hex(P.mint) : hex(faded(P.salt, 0.3, P.ink)); g.textAlign = 'right';
        g.fillText(st, W * 0.95, y); g.textAlign = 'left';
      });
    }, { glow: 1.3 });
    place(root, board, fx + 2.0, SEAWALL.top + 1.5, fz - 2.53, Math.PI);
    registerLightPool(fx, SEAWALL.top, fz - 4, 5, 0.25);
    poster(fx - 4.0, SEAWALL.top + 1.5, fz - 2.53, Math.PI, 'tides');
    ctx.col(fx, SEAWALL.top, fz, 9, 3.6, 5);
  }

  // ---------------------------------------------------------------- the upturned-hull bus shelter (Old Port road)
  {
    const sx = -200.5, sz = -172;
    const h = loftHull(7, 2.6, 1.0, 0.6);
    const hullM = weathered({ color: faded(P.cobalt, 0.4, P.taupe), roughness: 0.9, variation: 0.35, rust: 1, streaks: 0.6, bootTop: 0.45, bootColor: faded(P.oxide, 0.3, P.ink) });
    const hull = new THREE.Mesh(mergeGeometries([h.hull.toNonIndexed().deleteAttribute('uv'), h.transom])!, hullM);
    hull.rotation.set(Math.PI, Math.PI / 2, 0); // keel up, along the road
    hull.position.set(sx, 0.18 + 2.75, sz);
    hull.castShadow = hull.receiveShadow = true;
    root.add(hull);
    for (const [dx, dz] of [[-0.9, -2.6], [0.9, -2.6], [-0.9, 2.6], [0.9, 2.6]]) steel.add(sx + dx, 0.18, sz + dz, 0.12, 2.6, 0.12, 0, IRON);
    concrete.add(sx - 0.6, 0.18, sz, 0.5, 0.45, 4.6, 0, P.bone);
    paint.add(sx - 0.6, 0.63, sz, 0.5, 0.05, 4.6, 0, faded(P.oxide, 0.45));
    place(root, makeSign({ lines: ['Port Gate'], w: 1.4, h: 0.4, ink: P.salt, ground: faded(P.cobalt, 0.3, P.taupe), fade: 0.3 }), sx + 1.2, 2.2, sz + 2.66, Math.PI / 2);
    steel.add(sx + 1.2, 0.18, sz + 2.66, 0.07, 2.4, 0.07, 0, IRON);
    ctx.col(sx, 0.18, sz, 2.4, 3, 6);
  }

  // ---------------------------------------------------------------- Tide Day: bunting, fish lanterns, the banner
  {
    const flags = new BoxBatch(M.cloth, false, new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-0.16, 0, 0, 0.16, 0, 0, 0, -0.38, 0], 3)).setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3)));
    (flags.material as THREE.Material).side = THREE.DoubleSide;
    const fishGeo = (() => {
      const body = new THREE.SphereGeometry(0.22, 10, 8).scale(1.6, 0.8, 0.7);
      const tail = new THREE.ConeGeometry(0.16, 0.3, 4).rotateZ(Math.PI / 2).translate(-0.45, 0, 0);
      return mergeGeometries([body.toNonIndexed(), tail.toNonIndexed()].map((g) => { g.deleteAttribute('uv'); return g; }))!;
    })();
    const lanterns = new BoxBatch(weathered({ color: 0xffffff, lines: 0, variation: 0.1, roughness: 1, tide: 0, dust: 0, duskGlow: 0xffcf9a, duskGlowI: 0.6 }), false, fishGeo);
    const wire: number[] = [];
    const FLAGS = [P.salt, faded(P.mint, 0.1), faded(P.apricot, 0.1), faded(P.cobalt, 0.3), faded(P.sulfur, 0.2), P.salt];
    const LANT = [faded(P.apricot, 0.2, P.salt), faded(P.sulfur, 0.4, P.salt), P.salt, faded(P.mint, 0.4, P.salt)];
    const string = (a: THREE.Vector3, b: THREE.Vector3, sag: number) => {
      catenary(a, b, sag, 14, wire);
      const L = a.distanceTo(b);
      const n = Math.floor(L / 0.55);
      const yaw = Math.atan2(-(b.z - a.z), b.x - a.x);
      for (let i = 1; i < n; i++) {
        const t = i / n;
        const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
        const y = a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t);
        flags.add(x, y, z, 1, 1, 1, yaw, FLAGS[i % FLAGS.length]);
        if (i % 6 === 3) { lanterns.add(x, y - 0.9, z, 1, 1, 1, yaw + Math.PI / 2 + Math.sin(i) * 0.4, LANT[i % LANT.length]); wire.push(x, y, z, x, y - 0.7, z); }
      }
    };
    const gaps = RAMPS.map((r) => [r.x - r.width / 2 - 4, r.x + r.width / 2 + 4]);
    for (let x = -380; x <= 380; x += 52) {
      if (gaps.some(([a, b]) => x > a && x < b)) continue;
      string(new THREE.Vector3(x, 8.2, SEAWALL.face - 1.6), new THREE.Vector3(x + 6, 7.2, -22.5), 1.4);
    }
    for (let z = -700; z < -160; z += 48) string(new THREE.Vector3(-3.6, 7.8, z), new THREE.Vector3(11.6, 7.8, z + 4), 1.1);
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
    const wl = new THREE.LineSegments(wg, M.wire); wl.frustumCulled = false; root.add(wl);
    root.add(flags.build(), lanterns.build());
    // the banner across the Corniche, between two poles, corrected in pencil
    const bx = 60;
    for (const z of [SEAWALL.face - 2.2, -22.6]) steel.add(bx, 0.18, z, 0.14, 7.6, 0.14, 0, IRON);
    const banner = canvasPlane(14, 1.8, (g, W, H) => {
      g.fillStyle = hex(faded(P.salt, 0.05)); g.fillRect(0, 0, W, H);
      g.fillStyle = hex(faded(P.cobalt, 0.15)); g.fillRect(0, 0, W, H * 0.08); g.fillRect(0, H * 0.92, W, H * 0.08);
      g.fillStyle = hex(faded(P.cobalt, 0.1)); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = font(900, H * 0.66);
      g.fillText('TIDE DAY', W / 2, H * 0.52);
    });
    place(root, banner, bx + 0.08, 6.2, (SEAWALL.face - 2.2 - 22.6) / 2, Math.PI / 2);
    const banner2 = banner.clone(); place(root, banner2, bx - 0.08, 6.2, (SEAWALL.face - 2.2 - 22.6) / 2, -Math.PI / 2);
  }

  // ---------------------------------------------------------------- monuments
  // the dry fish: a monumental concrete fish on a plinth at the head of the avenue, its mouth a fountain gone dry
  {
    const mx = 4, mz = -768;
    const disc = new BoxBatch(M.concrete, false, new THREE.CylinderGeometry(0.5, 0.5, 1, 48).translate(0, 0.5, 0));
    disc.add(mx, 0.0, mz, 34, 0.18, 34, 0, faded(P.salt, 0.1, P.bone)); disc.add(mx, 0.0, mz, 30, 0.2, 30, 0, faded(P.bone, 0.2, P.taupe));
    disc.add(mx, 0.2, mz, 9, 0.7, 9, 0, P.bone); // the basin rim
    root.add(disc.build());
    paint.add(mx, 0.21, mz, 6.0, 0.05, 6.0, 0.4, faded(P.cobalt, 0.45, P.bone)); // its tiled floor, dry
    concrete.add(mx, 0.2, mz, 2.2, 2.6, 4.0, 0, P.bone); // plinth
    const fish = buildFishSculpture();
    fish.position.set(mx, 2.8 + 1.7, mz); fish.rotation.set(0.0, 0.25, 0.38); // leaping, side-on to the avenue, mouth up toward the old sea
    root.add(fish);
    // salt crust heaped around the plinth's foot, where the fountain once overflowed
    const crust = new BoxBatch(weathered({ color: P.salt, roughness: 1, variation: 0.15, tide: 0, dust: 1 }), true, new THREE.IcosahedronGeometry(0.5, 0));
    for (let k = 0; k < 26; k++) {
      const a = (k / 26) * Math.PI * 2, r = 2.3 + Math.sin(k * 2.3) * 0.35;
      crust.add(mx + Math.cos(a) * r * 0.75, 0.88, mz + Math.sin(a) * r, 0.7 + (k % 3) * 0.25, 0.25 + (k % 2) * 0.15, 0.6 + (k % 4) * 0.15, k);
    }
    root.add(crust.build());
    ctx.col(mx, 0.2, mz, 9, 2.8, 9);
  }
  // the sailor on the Corniche, pointing at the horizon (stone)
  {
    const sx = -40, sz = 1.6;
    concrete.add(sx, SEAWALL.top, sz, 2.0, 2.2, 2.0, 0, P.bone);
    concrete.add(sx, SEAWALL.top + 2.2, sz, 2.3, 0.25, 2.3, 0, P.salt);
    const statue = createCharacter('pilot');
    statue.setAction('wave');
    statue.update(0.5, 0);
    const stone = weathered({ color: P.bone, lines: 0.4, variation: 0.25, streaks: 0.4, streakColor: 0x7a6e5c });
    statue.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.material = stone; });
    statue.group.scale.setScalar(1.7);
    statue.group.position.set(sx, SEAWALL.top + 2.45, sz);
    statue.group.rotation.y = -Math.PI / 2; // facing the Floor
    root.add(statue.group);
    ctx.col(sx, SEAWALL.top, sz, 2.0, 5, 2.0);
  }

  // ---------------------------------------------------------------- sea marks: where the water reached, painted by residents
  {
    const mark = (x: number, y: number, z: number, ry: number, year: string, w = 2.4, faint = false) => {
      const sign = canvasPlane(w, 0.5, (g, W, H) => {
        g.fillStyle = hex(faded(P.cobalt, faint ? 0.5 : 0.15)); g.fillRect(0, H * 0.06, W, H * 0.14);
        g.font = font(900, H * 0.55); g.textBaseline = 'top'; g.textAlign = 'left';
        g.fillText(year, W * 0.02, H * 0.28);
      }, { transparent: true });
      place(root, sign, x, y, z, ry);
    };
    // the lighthouse drum, two years
    mark(244, 1.55, -192 + 5.62, 0, '1961');
    mark(244, 2.5, -192 + 5.62, 0, '1958', 1.6, true);
    // terrace fronts and the ferry office
    for (const b of front.slice(0, 2)) mark(b.x + 6, 1.7, b.z0! + b.steps![0].d + 0.05, 0, '1961');
    mark(-136, SEAWALL.top + 1.9, -3.53, Math.PI, '1961');
    // Mikro: a line at head height on the Diver tower's end wall, and the words
    const diver = ctx.buildings.find((b) => b.mural?.name === 'the-diver');
    if (diver) {
      const zf = diver.z + diver.d / 2 + 0.05;
      const st = canvasPlane(6, 1.2, (g, W, H) => {
        g.fillStyle = hex(faded(P.cobalt, 0.2)); g.fillRect(0, H * 0.06, W, H * 0.07);
        g.font = font(900, H * 0.42); g.textAlign = 'left'; g.textBaseline = 'top';
        g.fillText('STILL WAITING', W * 0.03, H * 0.24);
        g.font = `italic 400 ${H * 0.18}px ${SERIF}`; g.fillText('— 1961 —', W * 0.62, H * 0.32);
      }, { transparent: true });
      place(root, st, diver.x - 2, 1.95, zf);
    }
    // a few Corniche lamp posts with a painted band and a year
    for (const x of [-282, -126, 130, 338]) {
      paint.add(x, SEAWALL.top + 1.35, SEAWALL.face - 1.6, 0.22, 0.07, 0.22, 0, faded(P.cobalt, 0.15));
      place(root, canvasPlane(0.4, 0.16, (g, W, H) => { g.fillStyle = hex(faded(P.cobalt, 0.15)); g.font = font(900, H * 0.9); g.textBaseline = 'top'; g.fillText('1961', 0, 0); }, { transparent: true }), x, SEAWALL.top + 1.18, SEAWALL.face - 1.6 - 0.12, Math.PI);
    }
  }

  // ---------------------------------------------------------------- posters: tide tables, Neptune, the Authority (with moustaches)
  function poster(x: number, y: number, z: number, ry: number, kind: 'tides' | 'dog' | 'election') {
    const p = canvasPlane(0.6, 0.85, (g, W, H) => {
      g.fillStyle = hex(faded(P.salt, 0.05)); g.fillRect(0, 0, W, H);
      g.fillStyle = hex(P.ink); g.textAlign = 'center'; g.textBaseline = 'top';
      if (kind === 'tides') {
        g.font = font(900, H * 0.09); g.fillText('TIDE TABLE · DECEMBER', W / 2, H * 0.04);
        g.font = font(800, H * 0.045);
        for (let i = 0; i < 14; i++) g.fillText(`${String(i + 1).padStart(2, '0')}   HIGH —   LOW —`, W / 2, H * (0.17 + i * 0.056));
      } else if (kind === 'dog') {
        g.font = font(900, H * 0.14); g.fillText('LOST DOG', W / 2, H * 0.04);
        g.fillStyle = hex(faded(P.taupe, 0.2)); g.fillRect(W * 0.2, H * 0.22, W * 0.6, H * 0.36);
        g.fillStyle = hex(P.ink); g.beginPath(); g.ellipse(W / 2, H * 0.42, W * 0.18, H * 0.1, 0, 0, Math.PI * 2); g.fill();
        g.font = font(900, H * 0.11); g.fillText('“NEPTUNE”', W / 2, H * 0.62);
      } else {
        g.fillStyle = hex(faded(P.cobalt, 0.3)); g.fillRect(0, 0, W, H * 0.16);
        g.fillStyle = hex(P.salt); g.font = font(900, H * 0.1); g.fillText('VOTE ORDER', W / 2, H * 0.03);
        g.fillStyle = hex(faded(P.taupe, 0.2)); g.beginPath(); g.ellipse(W / 2, H * 0.45, W * 0.22, H * 0.2, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = hex(P.ink); g.lineWidth = 4; g.strokeStyle = hex(P.ink);
        g.beginPath(); g.moveTo(W * 0.38, H * 0.5); g.quadraticCurveTo(W * 0.44, H * 0.46, W * 0.5, H * 0.5); g.quadraticCurveTo(W * 0.56, H * 0.46, W * 0.62, H * 0.5); g.stroke(); // drawn-on moustache
        g.font = font(900, H * 0.08); g.fillText('HARBOUR AUTHORITY', W / 2, H * 0.72);
      }
    });
    place(root, p, x, y, z, ry);
  }
  if (front[0]) { const b = front[0], fz = b.z0! + b.steps![0].d + 0.06; poster(b.x - 6, 1.6, fz, 0, 'dog'); poster(b.x - 5.2, 1.65, fz, 0, 'election'); }
  if (front[1]) { const b = front[1], fz = b.z0! + b.steps![0].d + 0.06; poster(b.x + 10, 1.6, fz, 0, 'election'); poster(b.x + 10.8, 1.55, fz, 0, 'tides'); }
  if (front[2]) { const b = front[2], fz = b.z0! + b.steps![0].d + 0.06; poster(b.x - 9, 1.6, fz, 0, 'dog'); }
  poster(210 + 1.31, 1.4, -3.6, Math.PI / 2, 'dog'); // on Dilnoza's kiosk

  // ---------------------------------------------------------------- rowboats as planters on the terrace roofs
  {
    const boat = (() => { const h = loftHull(1, 0.36, 0.17, 0.5); return mergeGeometries([h.hull.toNonIndexed().deleteAttribute('uv'), h.transom])!; })();
    const boats = new BoxBatch(M.paint, true, boat);
    const greens = new BoxBatch(M.leaf, true, new THREE.IcosahedronGeometry(0.5, 1).scale(1, 0.55, 1));
    let n = 0;
    for (const b of terraces) for (let si = 0; si < b.steps!.length - 1 && n < 14; si++) {
      if ((si + Math.round(b.x)) % 2) continue;
      const st = b.steps![si], fz = b.z0! + st.d - 1.6;
      const x = b.x + (si % 2 ? -1 : 1) * st.w * 0.3;
      boats.add(x, st.h + 0.2, fz, 3.6, 3.6, 3.6, 0.05, faded([P.cobalt, P.apricot, P.mint, P.salt][n % 4], 0.35));
      for (let k = 0; k < 4; k++) greens.add(x - 1.0 + k * 0.65, st.h + 0.75, fz, 0.6, 0.6, 0.6, k, new THREE.Color(P.mint).lerp(new THREE.Color(P.taupe), 0.35 + (k % 2) * 0.15).getHex());
      n++;
    }
    root.add(boats.build(), greens.build());
  }

  // ---------------------------------------------------------------- small life: cats, pigeons, hopscotch, a sun dish
  {
    const catGeo = (() => {
      const body = new THREE.SphereGeometry(0.15, 10, 8).scale(1.6, 0.9, 0.9);
      const head = new THREE.SphereGeometry(0.085, 8, 6).translate(0.24, 0.1, 0);
      const ears = [-1, 1].map((s) => new THREE.ConeGeometry(0.03, 0.07, 4).translate(0.26, 0.2, s * 0.045));
      const tail = new THREE.CylinderGeometry(0.018, 0.014, 0.36, 5).rotateZ(-0.9).translate(-0.3, 0.12, 0);
      return mergeGeometries([body, head, ...ears, tail].map((g) => { const n = g.toNonIndexed(); n.deleteAttribute('uv'); return n; }))!;
    })();
    const cats = new BoxBatch(M.cloth, true, catGeo);
    const CAT = [faded(P.ink, 0.2), faded(P.apricot, 0.2, P.taupe), P.salt, faded(P.taupe, 0.1)];
    const catSpots: [number, number, number, number][] = [
      [-96, SEAWALL.top + 1.0, SEAWALL.face - 0.45, 0.3], [180, SEAWALL.top + 1.0, SEAWALL.face - 0.45, 2.6], [211, 2.88, -3.6, 1.2],
      [-131, SEAWALL.top + 3.9, -1, 0.4], [-200.5, 3.8, -171.5, 1.6],
    ];
    catSpots.forEach(([x, y, z, r], i) => cats.add(x, y, z, 1, 1, 1, r, CAT[i % CAT.length]));
    for (const b of front) cats.add(b.x + 12, b.steps![0].h + 0.55, b.z0! + b.steps![0].d - 0.12, 1, 1, 1, 0.2, CAT[Math.round(b.x) % 4 < 0 ? 0 : Math.round(b.x) % 4]);
    root.add(cats.build());
    const pig = new BoxBatch(M.cloth, true, new THREE.SphereGeometry(0.09, 8, 6).scale(1.5, 1, 1));
    for (const b of front) for (let k = 0; k < 9; k++) pig.add(b.x - 15 + k * 1.1 + (k % 3) * 0.3, b.steps![0].h + 0.08, b.z0! + b.steps![0].d + 0.25, 1, 1, 1, k, faded(P.taupe, 0.3 + (k % 3) * 0.1, P.bone));
    root.add(pig.build());
    // chalk hopscotch on the pavement outside the café
    if (front[0]) {
      const b = front[0];
      const hop = canvasPlane(1.4, 4.2, (g, W, H) => {
        g.strokeStyle = 'rgba(241,236,225,0.85)'; g.lineWidth = W * 0.025; g.fillStyle = 'rgba(241,236,225,0.85)';
        g.font = font(800, W * 0.22); g.textAlign = 'center'; g.textBaseline = 'middle';
        const cells: [number, number, number][] = [[0.5, 0.92, 1], [0.5, 0.78, 2], [0.5, 0.64, 3], [0.27, 0.5, 4], [0.73, 0.5, 5], [0.5, 0.36, 6], [0.27, 0.22, 7], [0.73, 0.22, 8]];
        for (const [cx, cy, n] of cells) { const s = W * 0.44; g.strokeRect(cx * W - s / 2, cy * H - s / 2, s, s); g.fillText(String(n), cx * W, cy * H); }
        g.beginPath(); g.arc(W / 2, H * 0.07, W * 0.24, Math.PI, 0); g.stroke(); g.fillText('SEA', W / 2, H * 0.06);
      }, { transparent: true });
      hop.rotation.x = -Math.PI / 2;
      place(root, hop, b.x - 20, 0.19, b.z0! + b.steps![0].d + 2.0); hop.rotation.x = -Math.PI / 2;
    }
    // a satellite dish somebody painted as the sun, on the second terrace's roof edge
    if (front[1]) {
      const b = front[1], st = b.steps![0];
      const dish = new THREE.Mesh(new THREE.CircleGeometry(0.7, 28), new THREE.MeshStandardMaterial({ roughness: 0.6, map: (() => {
        const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d')!;
        g.fillStyle = hex(P.sulfur); g.beginPath(); g.arc(64, 64, 64, 0, Math.PI * 2); g.fill();
        g.strokeStyle = hex(faded(P.oxide, 0.2)); g.lineWidth = 6; for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; g.beginPath(); g.moveTo(64 + Math.cos(a) * 30, 64 + Math.sin(a) * 30); g.lineTo(64 + Math.cos(a) * 58, 64 + Math.sin(a) * 58); g.stroke(); }
        g.fillStyle = hex(faded(P.oxide, 0.2)); g.beginPath(); g.arc(64, 64, 18, 0, Math.PI * 2); g.fill();
        const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
      })() }));
      dish.position.set(b.x + 18, st.h + 1.4, b.z0! + st.d - 0.4); dish.rotation.set(-0.35, 0.3, 0);
      dish.castShadow = true;
      root.add(dish);
      steel.add(b.x + 18, st.h + 0.2, b.z0! + st.d - 0.6, 0.06, 1.2, 0.06, 0, IRON);
    }
  }

  // ---------------------------------------------------------------- the Floor: a painted buoy field and a lone door frame
  {
    const buoy = new BoxBatch(M.paint, true, new THREE.CylinderGeometry(0.45, 0.55, 1.5, 12).translate(0, 0.75, 0));
    const tops = new BoxBatch(M.paint, true, new THREE.ConeGeometry(0.45, 0.6, 12).translate(0, 0.3, 0));
    const BC = [P.sulfur, faded(P.oxide, 0.2), P.salt, faded(P.cobalt, 0.2), faded(P.mint, 0.2), faded(P.apricot, 0.1)];
    let i = 0;
    for (let gx = 0; gx < 6; gx++) for (let gz = 0; gz < 4; gz++) {
      const x = -150 + gx * 7 + (gz % 2) * 3.5, z = 225 + gz * 7, g = seabedHeight(x, z);
      buoy.add(x, g - 0.25, z, 1, 1, 1, i * 0.7, BC[i % BC.length]);
      tops.add(x, g + 1.25, z, 1, 1, 1, 0, BC[(i + 2) % BC.length]);
      ctx.col(x, g - 0.25, z, 1.0, 1.6, 1.0);
      i++;
    }
    root.add(buoy.build(), tops.build());
    // a single door frame standing in the salt, door ajar onto nothing
    const dx = 186, dz = 262, g = seabedHeight(dx, dz);
    concrete.add(dx - 0.6, g - 0.3, dz, 0.16, 2.5, 0.16, 0.3, faded(P.cobalt, 0.4, P.bone));
    concrete.add(dx + 0.6, g - 0.3, dz, 0.16, 2.5, 0.16, 0.3, faded(P.cobalt, 0.4, P.bone));
    concrete.add(dx, g + 2.2, dz, 1.4, 0.16, 0.18, 0.3, faded(P.cobalt, 0.4, P.bone));
    paint.add(dx + 0.2, g - 0.1, dz - 0.45, 0.06, 2.2, 0.95, 0.3 - 0.9, faded(P.mint, 0.35, P.taupe));
  }

  for (const b of [concrete, paint, steel, cloth]) if (b.count) root.add(buildChunked(b, 0, 2000));
}

/**
 * The dry fish: an angular concrete sculpture. A faceted lofted body clad in mosaic scales (cobalt, sulfur,
 * mint and salt tiles with grout), ribbed dorsal, pectoral and tail fins in raw concrete, an open mouth with a
 * bronze spout that has not run in years. ~5 draw calls.
 */
function buildFishSculpture() {
  const g = new THREE.Group();
  // ---- mosaic scale texture (typeset-free, drawn in code) ----
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
  const c = cv.getContext('2d')!;
  c.fillStyle = hex(faded(P.bone, 0.2, P.taupe)); c.fillRect(0, 0, 512, 256); // grout
  const TILES = [faded(P.cobalt, 0.1), faded(P.cobalt, 0.3), faded(P.sulfur, 0.15), faded(P.mint, 0.15), P.salt];
  const ts = 24;
  for (let y = 0; y < 256; y += ts) for (let x = 0; x < 512; x += ts) {
    // back dark cobalt, flanks in scale bands (cobalt, sulfur, mint), a salt belly; a few tiles missing
    const row = Math.floor(y / ts), col = Math.floor(x / ts);
    const dv = Math.abs((y + ts / 2) / 256 - 0.5); // 0 at the belly, 0.5 along the spine
    let k: number;
    if (dv < 0.12) k = 4;
    else if (dv > 0.4) k = 0;
    else k = [1, 2, 3, 1][(row + Math.floor((col + (row % 2) * 0.5) / 2)) % 4];
    const r = Math.sin(row * 12.9 + col * 78.2) * 43758.5;
    if (r - Math.floor(r) < 0.05) continue; // missing tile
    c.fillStyle = hex(TILES[k]);
    c.beginPath(); c.arc(x + ts / 2, y + ts * 0.35, ts * 0.52, 0, Math.PI); c.lineTo(x + 2, y + 2); c.lineTo(x + ts - 2, y + 2); c.closePath(); c.fill(); // a scale: square top, round bottom
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  // written exception to weathered(): glazed mosaic cladding on a sculpture (as with the murals)
  const tileM = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35, flatShading: true });
  const concreteM = weathered({ color: P.bone, lines: 0.8, variation: 0.2, rust: 0.3, streaks: 0.4, streakColor: 0x8a7a64 });
  concreteM.flatShading = true;

  // ---- faceted body: 9 stations, 7-sided sections, open at the mouth ----
  const L = 7.4, sides = 7, N = 9;
  const prof = (t: number) => { // half-height and half-width along the body (t=0 tail → 1 head)
    const s = Math.sin(Math.PI * (0.06 + 0.86 * t));
    return [Math.max(0.18, 1.45 * Math.pow(s, 0.75)), Math.max(0.14, 0.95 * Math.pow(s, 0.8))];
  };
  const pos: number[] = [], uv: number[] = [];
  const ring = (i: number) => {
    const t = i / (N - 1), x = -L / 2 + t * L;
    let [h, w] = prof(t);
    if (i === N - 1) { h *= 0.55; w *= 0.55; } // the open mouth
    const pts: THREE.Vector3[] = [];
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2 + 0.2;
      pts.push(new THREE.Vector3(x, Math.cos(a) * h + (t > 0.7 ? (t - 0.7) * 0.6 : 0), Math.sin(a) * w));
    }
    return pts;
  };
  const rings = Array.from({ length: N }, (_, i) => ring(i));
  for (let i = 0; i < N - 1; i++) for (let j = 0; j < sides; j++) {
    const a = rings[i][j], b = rings[i][j + 1], cc = rings[i + 1][j], d = rings[i + 1][j + 1];
    const u0 = i / (N - 1), u1 = (i + 1) / (N - 1), v0 = j / sides, v1 = (j + 1) / sides;
    pos.push(a.x, a.y, a.z, cc.x, cc.y, cc.z, b.x, b.y, b.z, b.x, b.y, b.z, cc.x, cc.y, cc.z, d.x, d.y, d.z);
    uv.push(u0, v0, u1, v0, u0, v1, u0, v1, u1, v0, u1, v1);
  }
  const bodyG = new THREE.BufferGeometry();
  bodyG.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  bodyG.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  bodyG.computeVertexNormals();
  const body = new THREE.Mesh(bodyG, tileM);
  body.material.side = THREE.DoubleSide; // the open mouth shows the inside
  body.castShadow = body.receiveShadow = true;
  g.add(body);

  // ---- raw concrete parts: mouth lip, spout, eyes, ribbed fins ----
  const parts: THREE.BufferGeometry[] = [];
  const add = (geo: THREE.BufferGeometry) => { const n = geo.index ? geo.toNonIndexed() : geo; n.deleteAttribute('uv'); parts.push(n); };
  const headX = L / 2;
  add(new THREE.TorusGeometry(0.62, 0.12, 5, 7).rotateY(Math.PI / 2).scale(1, 1.2, 0.85).translate(headX, 0.4, 0)); // mouth lip
  for (const sd of [-1, 1]) add(new THREE.CylinderGeometry(0.24, 0.24, 0.12, 7).rotateX(Math.PI / 2).translate(headX - 1.1, 0.75, sd * 0.68)); // eye discs
  // fins: extruded triangles with ribs (raised bars) radiating from the root
  const fin = (pts: [number, number][], depth: number, ribs: number) => {
    const shp = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    const fg = new THREE.ExtrudeGeometry(shp, { depth, bevelEnabled: false });
    fg.translate(0, 0, -depth / 2);
    const out = [fg.toNonIndexed()];
    const [r0, ...rest] = pts;
    for (let k = 1; k <= ribs; k++) {
      const t = k / (ribs + 1);
      const tip = new THREE.Vector2().lerpVectors(new THREE.Vector2(...rest[0]), new THREE.Vector2(...rest[rest.length - 1]), t);
      const len = tip.distanceTo(new THREE.Vector2(...r0));
      out.push(new THREE.BoxGeometry(len, 0.07, depth + 0.06).translate(len / 2, 0, 0).rotateZ(Math.atan2(tip.y - r0[1], tip.x - r0[0])).translate(r0[0], r0[1], 0).toNonIndexed());
    }
    return mergeGeometries(out.map((o) => { o.deleteAttribute('uv'); return o; }))!;
  };
  add(fin([[0.6, 1.3], [-1.9, 2.6], [-1.3, 1.25]], 0.12, 5)); // dorsal, raked back
  add(fin([[-3.4, 0.0], [-5.2, 1.7], [-4.6, 0.0]], 0.16, 4)); // tail upper lobe
  add(fin([[-3.4, 0.0], [-5.0, -1.4], [-4.5, 0.0]], 0.16, 3)); // tail lower lobe
  for (const sd of [-1, 1]) {
    const pf = fin([[1.6, -0.3], [0.2, -1.4], [0.6, -0.3]], 0.1, 3);
    pf.rotateX(sd * 0.7); pf.translate(0, 0, sd * 0.75);
    add(pf);
  }
  add(fin([[-1.0, -1.15], [-2.3, -1.9], [-2.0, -1.0]], 0.1, 2)); // anal fin
  const concrete = new THREE.Mesh(mergeGeometries(parts)!, concreteM);
  concrete.castShadow = concrete.receiveShadow = true;
  g.add(concrete);
  // the dark throat and the bronze spout that hasn't run in years
  const throat = new THREE.Mesh(new THREE.CircleGeometry(0.55, 7).rotateY(Math.PI / 2).translate(headX - 0.15, 0.4, 0), new THREE.MeshStandardMaterial({ color: faded(P.ink, 0.15), roughness: 1 }));
  g.add(throat);
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.9, 8).rotateZ(-Math.PI / 2).translate(headX + 0.2, 0.4, 0), weathered({ color: faded(P.oxide, 0.5, P.ink), roughness: 0.5, metalness: 0.4, streaks: 0.5 }));
  spout.castShadow = true;
  g.add(spout);
  return g;
}
