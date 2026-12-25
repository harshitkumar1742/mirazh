import * as THREE from 'three';
import { P, WORLD } from '../core/palette';
import { weathered } from '../render/weathered';
import { seabedHeight } from './terrain';
import { BoxBatch, extrude, buildChunked } from './kit';
import { mats, faded } from './mats';
import { RAMPS, SEAWALL, SEA_STAIRS, PIER } from './city';
import { loftHull } from './ships';
import { groundObject } from './ground';
import { registerLightPool } from '../render/lightPools';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CityCtx } from './city';

/**
 * The edge where the sea used to be: a monumental sea wall (buttresses, cornice, outfalls with rust
 * stains, mooring rings just under the old waterline, stairs down to nothing), a pier that ends in sand,
 * and a thin scatter of what the water left behind near the city. The far Floor stays empty on purpose.
 */

const CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 20).translate(0, 0.5, 0);
const CONE = new THREE.ConeGeometry(0.5, 1, 16).translate(0, 0.5, 0);
const TORUS = new THREE.TorusGeometry(0.32, 0.06, 6, 18);

/** small boat hull: the lofted ship hull at unit length (keel y=0, bow +x), hull + transom + deck merged */
function smallHull() {
  const h = loftHull(1, 0.36, 0.17, 0.6);
  return mergeGeometries([h.hull.toNonIndexed(), h.transom, h.deck].map((g) => { g.deleteAttribute('uv'); return g; }))!;
}

/** a vertical rust-stain decal texture (oxide streaks fading downward) */
function stainTexture() {
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 256;
  const g = cv.getContext('2d')!;
  for (let i = 0; i < 40; i++) {
    const x = 32 + (Math.random() - 0.5) * 40 * (i / 40 + 0.3);
    const w = 2 + Math.random() * 6;
    const len = 80 + Math.random() * 170;
    const grd = g.createLinearGradient(0, 0, 0, len);
    grd.addColorStop(0, 'rgba(166,69,42,0.38)');
    grd.addColorStop(0.5, 'rgba(140,90,60,0.25)');
    grd.addColorStop(1, 'rgba(140,132,116,0)');
    g.fillStyle = grd;
    g.fillRect(x - w / 2, 0, w, len);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildSeaEdge(ctx: CityCtx) {
  const M = mats();
  const rnd = ctx.rnd;
  const wallMat = M.seawall;
  const wall = new BoxBatch(wallMat);
  const concrete = new BoxBatch(M.concrete);
  const steel = new BoxBatch(M.steel);
  const paint = new BoxBatch(M.paint);
  const cyl = new BoxBatch(M.concrete, true, CYL);
  const pipe = new BoxBatch(M.steel, true, CYL);
  const rings = new BoxBatch(M.steel, true, TORUS);
  const cone = new BoxBatch(M.paint, true, CONE);
  const buoy = new BoxBatch(M.paint, true, CYL);
  const hulls = new BoxBatch(M.paint, true, smallHull());
  const lampHead = new BoxBatch(M.lamp);
  const face = SEAWALL.face, top = SEAWALL.top;
  const gaps = RAMPS.map((r) => [r.x - r.width / 2, r.x + r.width / 2]);
  const inGap = (x: number, pad = 0) => gaps.some(([a, b]) => x > a - pad && x < b + pad);
  const stairAt = (x: number, pad = 0) => SEA_STAIRS.some((s) => x > s - 1.5 - pad && x < s + 12 + pad);

  const band = new BoxBatch(weathered({ color: 0xffffff, lines: 0, variation: 0.35, tide: 0, dust: 0.2, roughness: 0.95 }), false);
  const apronTex = (() => {
    const cv = document.createElement('canvas'); cv.width = 4; cv.height = 64;
    const g = cv.getContext('2d')!;
    const gr = g.createLinearGradient(0, 0, 0, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0.85)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.4)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 4, 64);
    return new THREE.CanvasTexture(cv);
  })();
  // written exception to weathered(): a ground decal; v=1 (canvas top) sits against the wall
  const apron = new BoxBatch(new THREE.MeshBasicMaterial({ color: 0x4a443a, alphaMap: apronTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, opacity: 0.7 }), false,
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5));
  // ---------- cornice: a heavy projecting cap that draws one crisp line along the whole coast ----------
  {
    const edges = [-1800, ...gaps.flat(), 1800].sort((a, b) => a - b);
    for (let i = 0; i < edges.length; i += 2) {
      const a = edges[i], b = edges[i + 1], len = b - a;
      if (len < 1) continue;
      wall.add((a + b) / 2, top - 0.7, face + 0.35, len, 0.7, 0.7);
      wall.add((a + b) / 2, top - 1.05, face + 0.2, len, 0.35, 0.4);
      // the tide band, hard and legible from 200 m out on the Floor: a dark weed-and-oil band under the old
      // waterline and a white salt line on top of it, along the whole coast (ragged by short random segments)
      const ca = Math.max(a, -1200), cb = Math.min(b, 1200);
      for (let x0 = ca; x0 < cb - 0.5; ) {
        const seg = Math.min(cb - x0, 3 + rnd() * 9);
        const dip = (rnd() - 0.5) * 0.12;
        band.add(x0 + seg / 2, WORLD.tide - 1.35 + dip, face + 0.04, seg, 1.3 - dip, 0.06, 0, new THREE.Color(0x2c2c24).lerp(new THREE.Color(0x3d3a2c), rnd()).getHex());
        band.add(x0 + seg / 2, WORLD.tide - 0.05 + dip, face + 0.05, seg, 0.26 + rnd() * 0.08, 0.07, 0, faded(P.salt, rnd() * 0.08));
        x0 += seg;
      }
      // a dark scour apron along the foot: the wall reads taller standing on darker, deeper sand
      apron.add((ca + cb) / 2, seabedHeight((ca + cb) / 2, face + 4) + 0.06, face + 0.2, cb - ca, 1, 9, 0);
    }
  }

  // ---------- buttresses: three profiles, irregular spacing and widths (the wall was built in campaigns) ----------
  const prof = (pts: [number, number][]) => { const g = extrude(pts, 1); g.rotateY(-Math.PI / 2); return g; };
  const butts = [
    new BoxBatch(wallMat, true, prof([[0, 0], [3.4, 0], [3.4, 0.6], [0.5, 1], [0, 1]])),            // battered wedge
    new BoxBatch(wallMat, true, prof([[0, 0], [3.0, 0], [3.0, 0.35], [2.0, 0.35], [2.0, 0.7], [1.0, 0.7], [1.0, 1], [0, 1]])), // stepped
    new BoxBatch(wallMat, true, prof([[0, 0], [1.6, 0], [1.2, 1], [0, 1]])),                      // slim pier
  ];
  const BUTT_COL = [P.salt, 0xe9e2d4, 0xd8cfbf, 0xf3efe6];
  {
    let x = -760, k = 0;
    while (x < 760) {
      x += 11 + rnd() * 12;
      k++;
      if (inGap(x, 3) || stairAt(x, 1) || Math.abs(x - PIER.x) < 5) continue;
      if (rnd() < 0.08) continue; // a missing one, demolished for an outfall that never came
      const v = rnd() < 0.55 ? 0 : rnd() < 0.6 ? 1 : 2;
      const foot = seabedHeight(x, face + 2) - 1.2;
      const h = top - 1.05 - foot;
      const w = v === 2 ? 1.0 + rnd() * 0.4 : 1.4 + rnd() * 1.0;
      butts[v].add(x, foot, face, w, h, 1, 0, BUTT_COL[k % 4]);
      ctx.col(x, foot, face + 1.2, w, h * 0.6, v === 2 ? 1.6 : 3.0);
    }
  }

  // ---------- outfalls: pipe stubs with stains running down to the Floor ----------
  const stainMat = new THREE.MeshStandardMaterial({ map: stainTexture(), transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -4 });
  // written exception to weathered(): a decal that only darkens the wall; it has no surface of its own
  const stainGeo = new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0);
  const stains = new BoxBatch(stainMat, false, stainGeo);
  // scour pit: a soft dark ring of damp sand (decal, written exception like the stains)
  const scourMat = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const g = cv.getContext('2d')!;
    const gr = g.createRadialGradient(64, 64, 20, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0.75)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.4)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    return new THREE.MeshStandardMaterial({ color: 0x6d6456, alphaMap: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -4 });
  })();
  for (let x = -720; x < 720; x += 48 + Math.floor(rnd() * 3) * 8) {
    const xx = x + 8;
    if (inGap(xx, 4) || stairAt(xx, 2) || Math.abs(xx - PIER.x) < 6) continue;
    const y = -3.2 - rnd() * 0.8;
    // surround, dark mouth, pipe stub
    concrete.add(xx, y - 1.1, face + 0.15, 2.6, 2.2, 0.3, 0, P.bone);
    pipe.add(xx, y, face - 0.2, 1.3, 1.1, 1.3, 0, faded(P.oxide, 0.55, P.ink), Math.PI / 2);
    cyl.add(xx, y, face + 0.85, 0.9, 0.05, 0.9, 0, P.ink, Math.PI / 2);
    const len = y - seabedHeight(xx, face + 1) + 0.6;
    stains.add(xx, y - 0.5, face + 0.32, 2.2, len, 1);
  }

  // ---------- mooring rings just below the old waterline, every 11 m ----------
  for (let x = -720; x < 720; x += 11) {
    if (inGap(x, 2) || stairAt(x, 0) || Math.abs(x - PIER.x) < 5) continue;
        concrete.add(x, -1.75, face + 0.06, 0.5, 0.5, 0.12, 0, P.taupe);
    rings.add(x, -2.05, face + 0.2, 1, 1, 1, 0, faded(P.oxide, 0.6, P.ink), 0.35);
    // rust bleeding down the wall from each ring
    stains.add(x, -2.3, face + 0.08, 0.9, -2.3 - seabedHeight(x, face + 1) + 0.3, 1);
  }

  // ---------- stairs down the face to the Floor ----------
  for (const sx of SEA_STAIRS) {
    let y = top, x = sx;
    const w = 2.3;
    const z = face + w / 2;
    while (y > seabedHeight(x, z) - 0.2) {
      const foot = seabedHeight(x, z) - 0.6;
      y -= 0.22;
      concrete.add(x + 0.18, foot, z, 0.36, y - foot, w, 0, P.bone);
      x += 0.36;
    }
    // landing at the top + the outer stair wall following the flight
    const runLen = x - sx;
    const drop = top - y;
    const ang = Math.atan2(drop, runLen);
    const L = Math.hypot(drop, runLen);
    wall.add(sx + runLen / 2, (top + y) / 2 - 0.4, face + w + 0.2, L, 1.5, 0.4, 0, undefined, 0, -ang);
    steel.add(sx + runLen / 2, (top + y) / 2 + 0.6, face + w + 0.2, L, 0.06, 0.08, 0, P.salt, 0, -ang);
    ctx.col(sx + runLen / 2, seabedHeight(sx, z) - 1, z + 0.2, runLen + 0.5, (top - seabedHeight(sx, z)) * 0.5, w + 0.6);
  }

  // ---------- ramp gate piers: monumental pylons on both sides of each ramp head ----------
  for (const r of RAMPS) {
    for (const s of [-1, 1]) {
      const x = r.x + s * (r.width / 2 + 2.4); // a metre clear of the ramp edge
      wall.add(x, top, face - 1.0, 2.0, 6.5, 2.0);
      wall.add(x, top + 6.5, face - 1.0, 2.5, 0.4, 2.5);
      lampHead.add(x, top + 6.9, face - 1.0, 1.2, 0.25, 1.2);
      registerLightPool(x, top, face - 2.5, 10, 1);
      // collider turned 45°: a car that clips the pylon glances off the chamfer instead of stopping dead
      ctx.colliders.push({ cx: x, cy: top + 3.25, cz: face - 1.0, hx: 0.72, hy: 3.25, hz: 0.72, rotY: Math.PI / 4 });
    }
  }

  // ---------- railing on the parapet (thin steel, salt-white) ----------
  {
    const pg = [...gaps, ...SEA_STAIRS.map((s) => [s - 1.3, s + 1.3]), [PIER.x - PIER.w / 2, PIER.x + PIER.w / 2]].sort((a, b) => a[0] - b[0]);
    let px = -760;
    for (const [g0, g1] of [...pg, [760, 760]]) {
      if (g0 - px > 1) {
        steel.add((px + g0) / 2, top + 1.62, face - 0.45, g0 - px, 0.06, 0.06, 0, P.salt);
        for (let x = px + 0.5; x < g0; x += 2.2) steel.add(x, top + 0.75, face - 0.45, 0.05, 0.88, 0.05, 0, P.salt);
      }
      px = g1;
    }
  }

  // ---------- the pier: walks out over the Floor and stops in the sand ----------
  {
    const { x, w, len } = PIER;
    const intact = len - 46;
    const deckY = top;
    for (let z = face; z < face + intact; z += 9) {
      const seg = Math.min(9, face + intact - z);
      concrete.add(x, deckY - 0.7, z + seg / 2, w, 0.7, seg, 0, P.bone);
      // pylon pair + cross-head
      for (const s of [-1, 1]) {
        const foot = seabedHeight(x + s * (w / 2 - 0.6), z + seg) - 1;
        cyl.add(x + s * (w / 2 - 0.6), foot, z + seg, 0.9, deckY - 0.7 - foot, 0.9, 0, P.bone);
      }
      concrete.add(x, deckY - 1.4, z + seg, w + 0.6, 0.7, 0.9, 0, P.bone);
    }
    ctx.col(x, deckY - 0.7, face + intact / 2, w, 0.7, intact);
    // rails along both edges with posts, and lamps
    for (const s of [-1, 1]) {
      steel.add(x + s * (w / 2 - 0.1), deckY + 1.0, face + intact / 2, 0.06, 0.06, intact, 0, P.salt);
      steel.add(x + s * (w / 2 - 0.1), deckY + 0.5, face + intact / 2, 0.04, 0.04, intact, 0, P.salt);
      for (let z = face + 0.5; z < face + intact; z += 2.5) steel.add(x + s * (w / 2 - 0.1), deckY, z, 0.05, 1.0, 0.05, 0, P.salt);
      ctx.col(x + s * (w / 2 - 0.1), deckY, face + intact / 2, 0.2, 1.1, intact);
    }
    for (let z = face + 14; z < face + intact; z += 28) {
      for (const s of [-1, 1]) {
        concrete.add(x + s * (w / 2 - 0.35), deckY, z, 0.3, 6.2, 0.22, 0, P.bone);
        concrete.add(x + s * (w / 2 - 1.1), deckY + 6.1, z, 1.6, 0.12, 0.18, 0, P.bone);
        paint.add(x + s * (w / 2 - 1.8), deckY + 6.0, z, 0.9, 0.12, 0.36, 0, P.salt);
        lampHead.add(x + s * (w / 2 - 1.8), deckY + 5.95, z, 0.75, 0.05, 0.28);
        registerLightPool(x + s * (w / 2 - 1.8), deckY, z, 6, 1);
      }
    }
    // the end: three deck slabs that slid off their pylons and lie half-buried, one pylon standing alone
    const z0 = face + intact;
    const pieces: [number, number, number, number][] = [[3, 0.18, 0.05, 0.6], [12, 0.32, -0.12, -0.4], [22, 0.12, 0.2, 1.2]];
    for (const [dz, rx, rz, dx] of pieces) {
      const zc = z0 + dz;
      const g = seabedHeight(x + dx, zc);
      const yC = THREE.MathUtils.lerp(deckY - 0.7, g, Math.min(1, dz / 12)) - (dz > 10 ? 0.25 : 0) - 2.5;
      concrete.add(x + dx, Math.max(yC, g - 0.3), zc, w, 0.7, 9, rz * 0.5, P.bone, rx, rz);
      ctx.colliders.push({ cx: x + dx, cy: Math.max(yC, g - 0.3) + 0.35, cz: zc, hx: w / 2, hy: 0.35, hz: 4.5, rotY: rz * 0.5, ...{ rotX: rx } } as any);
    }
    const lone = seabedHeight(x - 2.4, z0 + 30) - 1;
    cyl.add(x - 2.4, lone, z0 + 30, 0.9, deckY - 1.6 - lone, 0.9, 0, P.bone, 0.04, 0.03);
    ctx.col(x - 2.4, lone, z0 + 30, 0.9, deckY - lone, 0.9);
  }

  // ---------- mooring dolphins in front of the Old Port: they carry the tide line like everything else ----------
  for (let k = 0; k < 7; k++) {
    const x = -330 + k * 34, z = 26 + (k % 2) * 3;
    const g = seabedHeight(x, z);
    cyl.add(x, g - 0.5, z, 2.2, 0.2 - (g - 0.5) + 0.4, 2.2, 0, P.bone);
    cyl.add(x, 0.6, z, 2.6, 0.35, 2.6, 0, P.taupe);
    pipe.add(x + 0.3, 0.95, z, 0.45, 0.55, 0.45, 0, faded(P.ink, 0.2, P.oxide));
    pipe.add(x + 0.3, 1.45, z, 0.65, 0.12, 0.65, 0, faded(P.ink, 0.2, P.oxide));
    ctx.col(x, g - 0.5, z, 2.2, 1.5 - g, 2.2);
  }

  // ---------- trawler on keel blocks by the Old Port wall (the Tide Line still) ----------
  {
    const x = -205, z = 44, yaw = 0.06, L = 26;
    const g = seabedHeight(x, z);
    const hullCol = faded(P.oxide, 0.12, P.taupe);
    const blockY = g;
    for (let k = -3; k <= 3; k++) concrete.add(x + k * 3.4, blockY - 0.4, z + k * 3.4 * Math.sin(-yaw), 1.4, 1.6, 2.0, yaw, P.taupe);
    {
      const D = 4.4;
      const lh = loftHull(L, 7.4, D);
      const mat = weathered({ color: hullCol, roughness: 0.85, variation: 0.3, rust: 1, streaks: 0.75, streakColor: 0x5e2e1c, bootTop: D * 0.42, bootColor: faded(P.ink, 0.3, P.oxide) });
      const deckM = weathered({ color: faded(P.taupe, 0.2, P.oxide), variation: 0.3, dust: 0.9 });
      const tr = new THREE.Group();
      tr.add(new THREE.Mesh(lh.hull, mat), new THREE.Mesh(lh.transom, mat), new THREE.Mesh(lh.deck, deckM));
      tr.position.set(x, blockY + 1.2, z);
      tr.rotation.set(0.035, yaw, 0, 'YXZ');
      tr.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
      ctx.group.add(tr);
    }
    // deckhouse, wheelhouse windows, mast and gantry
    const deckY = blockY + 1.2 + 4.4;
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    const at = (dx: number) => [x + ca * dx, z - sa * dx] as const;
    const [wx, wz] = at(3.5);
    // a lived-in deckhouse: rust-run white paint, a window band and portholes, a wheelhouse with a wraparound
    // front, a door, roof rails, and a mast lamp — not a pair of cream boxes
    const house = new BoxBatch(weathered({ color: 0xe6dfd2, roughness: 0.85, variation: 0.3, rust: 1, streaks: 0.8, streakColor: 0x6e3a22, dust: 0.6 }));
    const win = new BoxBatch(M.glass);
    const loc = (dx: number, dz: number) => [x + ca * dx + sa * dz, z - sa * dx + ca * dz] as const;
    const hb = (dx: number, y: number, dz: number, sx: number, sy: number, sz: number, c?: number) => { const [px, pz] = loc(dx, dz); house.add(px, y, pz, sx, sy, sz, yaw, c); };
    const gb = (dx: number, y: number, dz: number, sx: number, sy: number, sz: number) => { const [px, pz] = loc(dx, dz); win.add(px, y, pz, sx, sy, sz, yaw); };
    hb(3.5, deckY, 0, 6.5, 3.0, 4.4);
    hb(3.5, deckY + 3.0, 0, 7.0, 0.18, 4.8, faded(P.oxide, 0.5, P.taupe)); // rain lip
    for (const sd of [-1, 1]) for (let k = 0; k < 4; k++) gb(1.3 + k * 1.5, deckY + 1.5, sd * 2.22, 0.6, 0.6, 0.05); // portholes
    hb(1.0, deckY, 2.23, 0.9, 2.1, 0.06, faded(P.mint, 0.35, P.taupe)); // door
    hb(4.4, deckY + 3.18, 0, 4.0, 2.1, 3.8);
    gb(6.42, deckY + 4.0, 0, 0.06, 0.9, 3.4);
    for (const sd of [-1, 1]) gb(4.4, deckY + 4.0, sd * 1.92, 3.2, 0.9, 0.05);
    hb(4.4, deckY + 5.28, 0, 4.4, 0.14, 4.2, faded(P.oxide, 0.5, P.taupe));
    for (const sd of [-1, 1]) hb(4.4, deckY + 5.42, sd * 1.95, 4.2, 0.06, 0.06, faded(P.ink, 0.3)); // roof rails
    ctx.group.add(house.build(), win.build());
    const [mx, mz] = at(-1.5);
    steel.add(mx, deckY, mz, 0.3, 9, 0.3, yaw, faded(P.oxide, 0.3));
    steel.add(mx, deckY + 6.5, mz, 0.18, 0.18, 4.5, yaw, faded(P.oxide, 0.3));
    const [ax, az] = at(-10);
    for (const s of [-1, 1]) steel.add(ax + sa * s * 2, deckY, az + ca * s * 2, 0.3, 5.5, 0.3, yaw, faded(P.oxide, 0.3));
    steel.add(ax, deckY + 5.5, az, 0.3, 0.3, 4.3, yaw, faded(P.oxide, 0.3));
    ctx.col(x, g, z, L * 0.95, deckY - g, L * 0.34, yaw);
  }

  // ---------- what the water left near the city: boats on their sides, buoys, a beached marker ----------
  const BOATS: [number, number, number, number, number][] = [
    // x, z, len, yaw, colour
    [-96, 64, 7.5, 0.9, P.cobalt], [-70, 118, 6, -0.4, P.apricot], [48, 92, 8, 2.1, P.mint],
    [118, 58, 5.5, 1.4, P.salt], [212, 140, 7, -1.1, P.cobalt], [262, 82, 6.5, 0.3, P.apricot], [-140, 170, 9, 2.6, P.salt],
  ];
  for (const [x, z, len, yaw, col] of BOATS) {
    groundObject(x, z, len, len * 0.36, yaw, len * 0.17, 1);
    const g = seabedHeight(x, z);
    // beached and listing, not capsized: the sheer line and the bow must read from the road above
    const roll = (rnd() < 0.5 ? 1 : -1) * (0.18 + rnd() * 0.3);
    const y0 = g - len * 0.03;
    hulls.add(x, y0, z, len, len, len, yaw, faded(col, 0.25 + rnd() * 0.2), 0, roll);
    // gunwale band in a second colour, riding the hull's top edge
    const h = len * 0.17 * 0.86;
    const ox = -h * Math.sin(roll) * Math.cos(yaw), oy = h * Math.cos(roll), oz = h * Math.sin(roll) * Math.sin(yaw);
    hulls.add(x + ox, y0 + oy, z + oz, len * 1.015, len * 0.18, len * 1.015, yaw, col === P.salt ? faded(P.cobalt, 0.3) : faded(P.salt, 0.15), 0, roll);
    if (len > 7) {
      // a small wheelhouse, also listing
      const hh = len * 0.17;
      const cx = x + Math.cos(yaw) * -len * 0.12 - hh * Math.sin(roll) * Math.cos(yaw), cz = z - Math.sin(yaw) * -len * 0.12 + hh * Math.sin(roll) * Math.sin(yaw);
      paint.add(cx, y0 + hh * Math.cos(roll), cz, len * 0.22, len * 0.16, len * 0.2, yaw, faded(P.salt, 0.2), 0, roll);
    }
    ctx.col(x, g, z, len * 0.85, len > 8 ? len * 0.2 : 0.3, len * 0.32, yaw); // small boats: low, the car bumps over
  }
  const BUOYS: [number, number, number][] = [[-30, 150, 0.4], [20, 214, 1.7], [190, 60, -0.8], [-180, 110, 2.4], [300, 170, 1.1]];
  for (const [x, z, yaw] of BUOYS) {
    const g = seabedHeight(x, z);
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    const c1 = rnd() < 0.5 ? P.sulfur : P.oxide;
    buoy.add(x, g + 0.75, z, 1.5, 1.4, 1.5, yaw, faded(c1, 0.2), 0, Math.PI / 2);
    buoy.add(x - ca * 1.4, g + 0.75, z + sa * 1.4, 1.55, 0.35, 1.55, yaw, faded(P.salt, 0.2), 0, Math.PI / 2);
    cone.add(x - ca * 1.75, g + 0.75, z + sa * 1.75, 0.9, 1.4, 0.9, yaw, faded(c1, 0.2), 0, Math.PI / 2);
    ctx.col(x - ca * 0.8, g, z + sa * 0.8, 2.8, 0.3, 1.2, yaw); // a lying buoy is a bump, not a wall
  }
  // beached navigation marker: concrete foot, banded pole leaning hard, double-cone topmark
  {
    const x = 70, z = 168, g = seabedHeight(x, z);
    const tilt = 0.32, yaw = 0.7;
    cyl.add(x, g - 0.6, z, 3.2, 1.6, 3.2, 0, P.bone, 0.08, 0.05);
    // a salt crust skirt where the foot meets the Floor, and a dark scour pit dug around it by the last currents
    cyl.add(x, g - 0.05, z, 3.9, 0.22, 3.9, 0, P.salt, 0.04, 0.02);
    const pit = new THREE.Mesh(new THREE.RingGeometry(2.0, 4.6, 40).rotateX(-Math.PI / 2), scourMat);
    pit.position.set(x, g + 0.03, z);
    ctx.group.add(pit);
    const H = 11;
    // the marker's own paint: sun-bleached, chipped to primer, rust running from every band edge
    const mk = new BoxBatch(weathered({ color: 0xffffff, roughness: 0.9, variation: 0.4, rust: 1, streaks: 0.75, streakColor: 0x6a3a24, dust: 0.6 }), true, CYL);
    const mkc = new BoxBatch(mk.material, true, CONE);
    const BLEACH = faded(P.sulfur, 0.5, P.bone), INK = faded(P.ink, 0.45, P.taupe);
    // pole bands
    for (let k = 0; k < 6; k++) {
      const y0 = (H / 6) * k;
      const px = x + Math.sin(tilt) * y0 * Math.cos(yaw), pz = z - Math.sin(tilt) * y0 * Math.sin(yaw);
      mk.add(px, g + 0.9 + Math.cos(tilt) * y0, pz, 0.55, H / 6 + 0.02, 0.55, yaw, k % 2 ? INK : BLEACH, 0, -tilt);
    }
    const tx = x + Math.sin(tilt) * H * Math.cos(yaw), tz = z - Math.sin(tilt) * H * Math.sin(yaw), ty = g + 0.9 + Math.cos(tilt) * H;
    mkc.add(tx, ty, tz, 1.4, 1.3, 1.4, yaw, INK, 0, -tilt);
    mkc.add(tx + Math.sin(tilt) * 2.6 * Math.cos(yaw), ty + Math.cos(tilt) * 2.6, tz - Math.sin(tilt) * 2.6 * Math.sin(yaw), 1.4, 1.3, 1.4, yaw, INK, Math.PI, tilt);
    ctx.group.add(mk.build(), mkc.build());
    ctx.col(x, g - 0.6, z, 3.2, 2.5, 3.2);
    groundObject(x, z, 4.5, 4.5, 0.6, 1.4, -1);
  }

  ctx.group.add(buildChunked(stains, 256, 350), band.build(), apron.build());
  for (const b of [wall, ...butts, concrete, steel, paint, cyl, pipe, rings, cone, buoy, hulls, lampHead]) if (b.count) { if (b === rings || b === pipe) b.cast = false; ctx.group.add(buildChunked(b, 0, b === rings || b === pipe ? 400 : 3000)); }
}
