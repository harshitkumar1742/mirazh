import * as THREE from 'three';
import { P } from '../core/palette';
import { weathered } from '../render/weathered';
import { seabedHeight } from './terrain';
import { BoxBatch, buildChunked } from './kit';
import { groundObject } from './ground';
import { mats, faded } from './mats';
import { loftHull } from './ships';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { registerLightPool } from '../render/lightPools';
import { shelter } from './landmarks';
import { buildVehicleMesh } from './carMesh';
import type { CityCtx } from './city';

/**
 * What the water left at the city's edge, and one staged story object per hero frame:
 * nets drying over nothing, fish crates, tyre fenders, a rowboat on its side, an anchor and its chain,
 * and a typeset district sign on the Corniche. Sparse on purpose; the far Floor stays empty.
 */

/** a net: a draped, noise-displaced sheet with a knotted-mesh alpha texture */
function netMaterial() {
  // a bundled net reads as a mass of rope: a solid draped sheet with a coarse rope-mesh texture, no alpha dither
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#b8ad98'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#5c5446'; g.lineWidth = 5;
  for (let i = -128; i < 256; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 128, 128); g.stroke();
    g.beginPath(); g.moveTo(i, 128); g.lineTo(i + 128, 0); g.stroke();
  }
  g.fillStyle = '#4a4338';
  for (let i = 0; i < 128; i += 32) for (let j = 0; j < 128; j += 32) { g.beginPath(); g.arc(i, j, 5, 0, Math.PI * 2); g.fill(); } // knots
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2.5, 2.5);
  t.colorSpace = THREE.SRGBColorSpace;
  const m = weathered({ color: 0xffffff, lines: 0, variation: 0.3, roughness: 1, tide: 0, dust: 0.5 });
  m.map = t;
  m.side = THREE.DoubleSide;
  return m;
}

function netGeo(w: number, d: number, seed: number, drape = 0.6) {
  const g = new THREE.PlaneGeometry(w, d, 24, 24).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const h = (Math.sin(x * 1.7 + seed) * Math.cos(z * 2.3 + seed * 2) * 0.5 + 0.5) * drape + Math.max(0, 1 - Math.hypot(x, z) / (w * 0.35)) * drape * 1.2;
    p.setY(i, h + 0.03);
  }
  g.computeVertexNormals();
  return g;
}

function anchorGeo() {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(new THREE.BoxGeometry(0.3, 3.6, 0.3).translate(0, 1.8, 0));
  parts.push(new THREE.BoxGeometry(2.2, 0.26, 0.26).translate(0, 3.2, 0));
  parts.push(new THREE.TorusGeometry(1.3, 0.16, 6, 18, Math.PI).rotateZ(Math.PI).translate(0, 1.3, 0));
  for (const s of [-1, 1]) parts.push(new THREE.ConeGeometry(0.28, 0.7, 6).rotateZ(-s * 0.6).translate(s * 1.35, 1.55, 0));
  parts.push(new THREE.TorusGeometry(0.32, 0.07, 6, 14).translate(0, 3.8, 0));
  return mergeGeometries(parts.map((g) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; }))!;
}

/** strakes with gaps and missing planks: an alpha map over the hull's (length, girth) uv */
function strakeAlpha(seed: number) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 256;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const strakes = 16;
  g.fillStyle = '#000';
  for (let k = 0; k <= strakes; k++) g.fillRect(0, (k / strakes) * 256 - 1, 256, 2); // seams
  // missing planks: mostly in the upper strakes on the exposed (upper) side, plus one ragged hole
  for (let i = 0; i < 26; i++) {
    const k = r() < 0.75 ? Math.floor(r() * 5) : Math.floor(5 + r() * 6);
    const u0 = 0.12 + r() * 0.7, len = 0.05 + r() * 0.25;
    g.fillRect(u0 * 256, (k / strakes) * 256, len * 256, 256 / strakes);
  }
  g.beginPath(); g.ellipse(150, 70, 40, 30, 0.3, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(cv);
  t.magFilter = THREE.NearestFilter;
  return t;
}

/**
 * A real wreck: an open hull of planks with missing strakes, ribs showing through, keel and stem, a
 * paint-to-rust gradient and the tide bands across it; half-buried and listing.
 */
function wreckBoat(ctx: CityCtx, x: number, z: number, L: number, yaw: number, roll: number, col: number, seed: number) {
  const B = L * 0.34, D = L * 0.17;
  const h = loftHull(L, B, D, 0.7);
  const ground = seabedHeight(x, z);
  const g = new THREE.Group();
  const shellM = weathered({ color: faded(col, 0.62, P.taupe), roughness: 0.95, variation: 0.4, rust: 1, streaks: 0.6, streakColor: 0x5e3a26, bootTop: D * 0.38, bootColor: faded(P.oxide, 0.25, P.ink), dust: 0.8 });
  shellM.alphaMap = strakeAlpha(seed);
  shellM.alphaTest = 0.5;
  shellM.side = THREE.DoubleSide;
  const shell = new THREE.Mesh(h.hull, shellM);
  g.add(shell);
  // ribs: tubes following the section, a little inside the planking
  const ribM = weathered({ color: faded(P.taupe, 0.2, P.ink), roughness: 1, variation: 0.3, dust: 0.7 });
  const parts: THREE.BufferGeometry[] = [];
  const N = h.rings.length - 1;
  let sr = seed * 7 + 3;
  const rr = () => ((sr = (sr * 16807) % 2147483647) / 2147483647);
  for (let i = 2; i < N - 2; i += 1 + Math.floor(rr() * 3)) {
    if (rr() < 0.18) continue; // a rib gone
    const lean = (rr() - 0.5) * 0.25, broken = rr() < 0.3;
    let pts = h.rings[i].map((p) => new THREE.Vector3(p.x + lean * (p.y - D * 0.5), p.y + 0.03, p.z * 0.96));
    if (broken) pts = pts.slice(0, Math.floor(pts.length * (0.4 + rr() * 0.3))); // snapped off on one side
    parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, L * (0.006 + rr() * 0.005), 5, false));
  }
  // gunwales and keel
  for (const side of [0, h.rings[0].length - 1]) {
    const pts = h.rings.map((r) => r[side].clone());
    parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, L * 0.011, 5, false));
  }
  const mid = Math.floor(h.rings[0].length / 2);
  parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(h.rings.map((r) => r[mid].clone().add(new THREE.Vector3(0, -0.05, 0)))), 40, L * 0.016, 5, false));
  // stem post standing proud at the bow
  const bow = h.rings[N][0];
  parts.push(new THREE.BoxGeometry(L * 0.02, D * 1.5, L * 0.02).translate(bow.x, bow.y - D * 0.2, 0));
  const ribs = new THREE.Mesh(mergeGeometries(parts.map((p) => { const n = p.index ? p.toNonIndexed() : p; for (const k of Object.keys(n.attributes)) if (!['position', 'normal'].includes(k)) n.deleteAttribute(k); return n; }))!, ribM);
  g.add(ribs);
  g.position.set(x, ground - D * 0.42, z);
  g.rotation.set(0.06, yaw, roll, 'YXZ');
  g.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
  ctx.group.add(g);
  // a scour of darker damp sand around it
  ctx.col(x, ground, z, L * 0.9, D * 0.8, B * 0.9, yaw);
  groundObject(x, z, L, B, yaw, D * 0.8, -1);
}

/** Sand-drift jump ramps on the Floor (centre x,z; heading 0 = launching toward +z, the old sea). */
export const JUMPS: { x: number; z: number; heading: number; length: number; rise: number }[] = [];

export function buildDebris(ctx: CityCtx) {
  JUMPS.length = 0;
  const M = mats();
  const rnd = ctx.rnd;
  const paint = new BoxBatch(M.paint);
  const steel = new BoxBatch(M.steel);
  const tyre = new BoxBatch(weathered({ color: 0x2a2826, roughness: 0.95, variation: 0.2, tide: 0.6, dust: 0.6 }), true, new THREE.TorusGeometry(0.42, 0.17, 8, 18));
  const drum = new BoxBatch(M.paint, true, new THREE.CylinderGeometry(0.3, 0.3, 0.9, 14));
  const chain = new BoxBatch(M.steel, true, new THREE.TorusGeometry(0.1, 0.03, 5, 10));
  const anchor = new BoxBatch(M.steel, true, anchorGeo());
  const boatGeo = (() => { const h = loftHull(1, 0.36, 0.17, 0.6); const hh = h.hull.toNonIndexed(); hh.deleteAttribute('uv'); return mergeGeometries([hh, h.transom, h.deck])!; })();
  const boats = new BoxBatch(M.paint, true, boatGeo);
  const netM = netMaterial();
  const IRON = faded(P.ink, 0.25, P.oxide);
  const gY = (x: number, z: number) => seabedHeight(x, z);

  const crates = (x: number, z: number, n: number) => {
    for (let k = 0; k < n; k++) {
      const cx = x + (rnd() - 0.5) * 3, cz = z + (rnd() - 0.5) * 3;
      const stack = 1 + Math.floor(rnd() * 3);
      for (let s = 0; s < stack; s++) paint.add(cx, gY(cx, cz) + s * 0.34, cz, 0.9, 0.32, 0.6, rnd() * 0.5, faded([P.cobalt, P.oxide, P.mint, P.apricot][Math.floor(rnd() * 4)], 0.35 + rnd() * 0.3, P.taupe));
    }
  };
  const net = (x: number, z: number, w: number, d: number, yaw: number, col: number, drape = 0.6) => {
    const m = new THREE.Mesh(netGeo(w, d, x * 0.1 + z, drape), netM);
    m.position.set(x, gY(x, z), z);
    m.rotation.y = yaw;
    m.castShadow = m.receiveShadow = true;
    m.userData.tone = col; // nets are re-materialed by tone at the end
    ctx.group.add(m);
  };
  const rowboat = (x: number, z: number, len: number, yaw: number, roll: number, col: number) => {
    const g = gY(x, z);
    boats.add(x, g - 0.05, z, len, len, len, yaw, faded(col, 0.3), 0, roll);
    // a low collider: the car rides up and over a beached rowboat instead of stopping dead (player round 3)
    ctx.col(x, g, z, len * 0.8, 0.3, len * 0.3, yaw);
    groundObject(x, z, len, len * 0.36, yaw, len * 0.17, 1);
  };
  const chainRun = (x0: number, z0: number, x1: number, z1: number) => {
    const L = Math.hypot(x1 - x0, z1 - z0), n = Math.floor(L / 0.17), yaw = Math.atan2(-(z1 - z0), x1 - x0);
    for (let i = 0; i < n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t + Math.sin(t * 9) * 0.3, z = z0 + (z1 - z0) * t + Math.cos(t * 7) * 0.3;
      chain.add(x, gY(x, z) + 0.05, z, 1, 1, 1, yaw, IRON, i % 2 ? Math.PI / 2 : 0, 0);
    }
  };

  // ---------- tyre fenders still chained to the wall foot ----------
  for (let x = -460; x < 460; x += 7 + rnd() * 9) {
    if (rnd() < 0.5) continue;
    const z = 6.6;
    tyre.add(x, -2.6 - rnd() * 0.8, z, 1, 1, 1, 0, 0xffffff);
    if (rnd() < 0.3) tyre.add(x + 0.6, gY(x, 7.5) + 0.17, 7.5 + rnd() * 2, 1, 1, 1, rnd() * 3, 0xffffff, Math.PI / 2);
  }

  // ---------- Old Port edge (tideline frame): crates, nets, drums, a rowboat on its side, an anchor and chain ----------
  crates(-238, 70, 6);
  crates(-178, 30, 4);
  net(-243, 92, 5, 4, 0.4, P.taupe, 0.35);
  net(-190, 64, 5, 4, 1.2, P.taupe, 0.4);
  wreckBoat(ctx, -249, 95, 9, 0.5, 0.28, P.cobalt, 41);
  for (let k = 0; k < 6; k++) {
    const x = -232 + rnd() * 8, z = 58 + rnd() * 6;
    if (rnd() < 0.5) drum.add(x, gY(x, z) + 0.45, z, 1, 1, 1, rnd() * 3, faded([P.oxide, P.cobalt, P.mint][k % 3], 0.4));
    else drum.add(x, gY(x, z) + 0.3, z, 1, 1, 1, rnd() * 3, faded(P.oxide, 0.4), Math.PI / 2);
  }
  chainRun(-248, 95, -226, 76);

  // ---------- mirage frame: a rowboat on its side by the brine pool, a net, a buoy ----------
  rowboat(-226, 396, 6.5, -0.9, 0.5, P.apricot);
  net(-228, 372, 5, 4, 0.2, P.taupe, 0.35);
  crates(-224, 378, 2);
  anchor.add(-221, gY(-221, 386) - 0.15, 386, 0.8, 0.8, 0.8, 2.2, IRON, 0, 1.5);
  chainRun(-221, 386, -234, 404);

  // ---------- things to steer around near the routes off the ramps (player round 3: "the seabed has nothing") ----------
  {
    // a field of old mooring posts below the centre ramp; they carry the tide bands like everything else
    const posts = new BoxBatch(M.concrete, true, new THREE.CylinderGeometry(0.42, 0.5, 1, 10).translate(0, 0.5, 0));
    for (let ix = 0; ix < 4; ix++) for (let iz = 0; iz < 3; iz++) {
      const x = -16 + ix * 10 + (iz % 2) * 5, z = 118 + iz * 11;
      if (x > -3 && x < 11 && iz === 0) continue; // keep the line off the ramp clear
      const g = gY(x, z), h = 1.2 + ((ix + iz) % 3) * 0.35;
      posts.add(x, g - 0.3, z, 1, h + 0.3, 1, 0, P.bone);
      ctx.col(x, g - 0.3, z, 0.95, h + 0.3, 0.95);
    }
    ctx.group.add(buildChunked(posts, 0, 900));
    // a big anchor and its chain run out across the route east of the centre ramp
    anchor.add(42, gY(42, 102) + 0.1, 102, 1.4, 1.4, 1.4, 0.4, IRON, 0, 1.52);
    chainRun(41, 102, 22, 124);
    ctx.col(42, gY(42, 102), 102, 3.6, 0.6, 2.0, 0.4);
    // a second small wreck west of the centre ramp
    wreckBoat(ctx, -34, 172, 10, 2.3, -0.32, P.mint, 91);
    // sand drifts banked against half-buried hulls: they work as jump ramps (approach heading +z, off the ramps)
    const sandM = weathered({ color: new THREE.Color(P.bone).lerp(new THREE.Color(P.salt), 0.45).getHex(), roughness: 1, variation: 0.25, tide: 0, dust: 1 });
    const kick = (x: number, z: number, hullSide: number, col: number) => {
      const L = 11, rise = 1.9, W = 6;
      const ang = Math.atan2(rise, L);
      const g = gY(x, z);
      // the drift: a wedge whose top rises toward +z, buried at its low end
      const wedge = new THREE.Mesh(new THREE.BoxGeometry(W, 1.2, Math.hypot(L, rise)), sandM);
      wedge.position.set(x, g + rise / 2 - 0.55, z);
      wedge.rotation.x = -ang;
      wedge.castShadow = wedge.receiveShadow = true;
      ctx.group.add(wedge);
      // softened shoulders so it reads as sand, not a box
      for (const s of [-1, 1]) {
        const sh = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.4, rise * 0.7, L * 0.55), sandM);
        sh.position.set(x + s * (W / 2), g - 0.1, z + 0.5);
        sh.receiveShadow = true;
        ctx.group.add(sh);
      }
      ctx.colliders.push({ cx: x, cy: g + rise / 2 - 0.55, cz: z, hx: W / 2, hy: 0.6, hz: Math.hypot(L, rise) / 2, rotY: 0, ...{ rotX: -ang } } as any);
      // the hull it banked against, off to one side, mostly buried
      rowboat(x + hullSide * (W / 2 + 2.2), z + 2, 7, Math.PI / 2 + 0.2 * hullSide, hullSide * 0.4, col);
      JUMPS.push({ x, z, heading: 0, length: L, rise });
    };
    kick(4, 236, 1, P.apricot);
    kick(292, 206, -1, P.cobalt);
    kick(-188, 214, 1, P.salt);
  }

  // ---------- an old fish weir: a line of leaning stakes walking out toward the sea that left ----------
  {
    const stake = new BoxBatch(weathered({ color: faded(P.taupe, 0.3, P.ink), roughness: 1, variation: 0.4, streaks: 0.3 }));
    for (let k = 0; k < 26; k++) {
      const x = 88 - k * 1.2 + (rnd() - 0.5) * 0.6, z = 150 - k * 4.3 + (rnd() - 0.5) * 0.6;
      if (rnd() < 0.15) continue;
      const g = gY(x, z), hgt = 1.4 + rnd() * 1.8;
      stake.add(x, g - 0.4, z, 0.22, hgt + 0.4, 0.22, rnd() * 3, 0xffffff, (rnd() - 0.5) * 0.25, (rnd() - 0.5) * 0.25);
      if (k % 3 === 0) stake.add(x - 0.6, g + hgt * 0.6, z - 2.15, 0.08, 0.08, 4.4, 0.27, 0xffffff); // a rail between stakes
    }
    ctx.group.add(buildChunked(stake, 0, 900));
  }

  // ---------- seawall frame and the pier foot: a net over the marker's base, crates by the stairs ----------
  // the marker's mooring chain, still shackled to its concrete sinker
  paint.add(80, gY(80, 177) - 0.72, 177, 2.2, 0.9, 1.6, 0.4, faded(P.bone, 0.3, P.taupe));
  chainRun(71.5, 169.5, 79, 176.5);
  net(66, 164, 4, 3, 0.8, P.mint, 0.3);
  crates(76, 12, 3);
  crates(226, 11, 3);

  // ---------- the district stele at the east end of the Corniche (dusk foreground), uplit at dusk ----------
  {
    const x = 344, z = -27, y0 = 0.18, yaw = 0.55;
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const at = (lx: number, lz: number) => [x + lx * c + lz * sn, z - lx * sn + lz * c] as const;
    const stoneM = weathered({ color: P.bone, lines: 1, variation: 0.18, rust: 0.4, streaks: 0.25, streakColor: 0x8a7a64 });
    // the stele: a leaning, cut slab with a sloped crown on a low plinth
    const prof: [number, number][] = [[-2.5, 0], [2.5, 0], [2.35, 2.5], [1.2, 3.2], [-2.35, 2.85]];
    const sh = new THREE.Shape(prof.map(([px, py]) => new THREE.Vector2(px, py)));
    const sg = new THREE.ExtrudeGeometry(sh, { depth: 0.55, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 1 });
    sg.translate(0, 0, -0.275);
    const stele = new THREE.Mesh(sg, stoneM);
    stele.position.set(x, y0 + 0.5, z);
    stele.rotation.y = yaw;
    stele.castShadow = stele.receiveShadow = true;
    ctx.group.add(stele);
    paint.add(x, y0, z, 5.8, 0.5, 1.2, yaw, P.taupe); // plinth
    // relief lettering: a bump-mapped face of the same stone, the letters standing proud
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 256;
    const cc = document.createElement('canvas'); cc.width = 1024; cc.height = 256;
    const text = (g: CanvasRenderingContext2D, dx: number, dy: number) => {
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '900 136px "Sofia Sans Extra Condensed", "Arial Narrow", sans-serif';
      g.fillText('THE TERRACES'.split('').join(String.fromCharCode(8202)), 512 + dx, 128 + dy);
    };
    const draw = () => {
      const g = cv.getContext('2d')!;
      g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 256);
      g.fillStyle = '#fff'; text(g, 0, 0);
      g.strokeStyle = '#000'; g.lineWidth = 10; g.strokeRect(14, 12, 996, 232); // incised border
      bump.needsUpdate = true;
      // colour: the stone, a cast shadow under each raised letter, the letter faces a little paler
      const c2 = cc.getContext('2d')!;
      c2.fillStyle = '#cfc6b4'; c2.fillRect(0, 0, 1024, 256);
      c2.fillStyle = '#4f4a40'; text(c2, 6, 7);
      c2.fillStyle = '#f1ece1'; text(c2, 0, 0);
      c2.strokeStyle = '#7d7466'; c2.lineWidth = 8; c2.strokeRect(14, 12, 996, 232);
      cmap.needsUpdate = true;
    };
    const bump = new THREE.CanvasTexture(cv);
    const cmap = new THREE.CanvasTexture(cc);
    cmap.colorSpace = THREE.SRGBColorSpace;
    draw();
    document.fonts?.load('900 150px "Sofia Sans Extra Condensed"').then(draw).catch(() => {});
    const faceM = weathered({ color: 0xffffff, lines: 0.6, variation: 0.18, rust: 0.4 });
    faceM.map = cmap;
    faceM.bumpMap = bump;
    faceM.bumpScale = 14;
    faceM.polygonOffset = true; faceM.polygonOffsetFactor = -2;
    for (const side of [1, -1]) {
      const face = new THREE.Mesh(new THREE.PlaneGeometry(4.3, 1.08), faceM);
      const [fx, fz] = at(0, side * 0.335);
      face.position.set(fx, y0 + 0.5 + 1.6, fz);
      face.rotation.y = yaw + (side < 0 ? Math.PI : 0);
      ctx.group.add(face);
    }
    // a carved border line around the lettering field (in the bump) instead of a painted stripe
    // uplight in the plinth
    const lampB = new BoxBatch(M.lamp);
    const [ux, uz] = at(0, 0.9);
    lampB.add(ux, y0 + 0.02, uz, 0.5, 0.06, 0.2, yaw);
    ctx.group.add(buildChunked(lampB, 0, 900));
    registerLightPool(ux, y0, uz + 0.5, 6, 1);
    ctx.col(x, y0, z, 5.6, 3.6, 1.0, yaw); // the stele is solid
  }
  // ---------- and beside it a sculptural shelter, a kerb, and a parked car (dusk foreground) ----------
  {
    const cb = new BoxBatch(M.concrete), pb = new BoxBatch(M.paint), sb = new BoxBatch(M.steel);
    shelter(ctx, 0, 330, -25.2, 0, cb, pb, sb);
    // the hero shelter is lit: a lamp strip tucked under the curl, a warm pool on the pavement
    const sl = new BoxBatch(M.lamp, false);
    sl.add(330, 0.18 + 2.75, -25.2 + 0.4, 3.4, 0.06, 0.18);
    sl.add(330, 0.25, -25.2 - 0.55, 3.0, 0.05, 0.08); // a glow line under the bench
    ctx.group.add(buildChunked(sl, 0, 900));
    registerLightPool(330, 0.18, -24.4, 5.5, 1);
    ctx.col(330, 0.18, -25.2, 6.4, 3.4, 3.4);
    for (const b of [cb, pb, sb]) if (b.count) ctx.group.add(buildChunked(b, 0, 900));
    const car = buildVehicleMesh('sedan', faded(P.apricot, 0.15));
    car.group.position.set(324, 0.04, -19.3);
    car.group.rotation.y = Math.PI + 0.03;
    ctx.group.add(car.group);
    ctx.col(324, 0.04, -19.3, 4.6, 1.4, 1.9);
  }

  // nets in three tones (one material each, cloned from the shared alpha net)
  const tones = new Map<number, THREE.Material>();
  ctx.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.material === netM) {
      const tone = m.userData.tone as number;
      if (!tones.has(tone)) {
        const nm = netMaterial();
        nm.color.set(new THREE.Color(faded(tone, 0.55, P.salt)));
        tones.set(tone, nm);
      }
      m.material = tones.get(tone)!;
    }
  });

  for (const b of [paint, steel, tyre, drum, chain, anchor, boats]) if (b.count) { b.cast = b === boats || b === anchor || b === paint; ctx.group.add(buildChunked(b, 256, 380)); }
}
