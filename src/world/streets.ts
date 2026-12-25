import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { P, FACTORY, WORLD } from '../core/palette';
import { BoxBatch, catenary, buildChunked, registerCull } from './kit';
import { mats, faded } from './mats';
import { buildVehicleMesh } from './carMesh';
import type { VehicleKind } from './carMesh';
import { ROADS_X, ROADS_Z, ROAD_W, PROMENADE, SEAWALL, RAMPS, districtAt } from './city';
import type { CityCtx, Cell } from './city';
import { registerLightPool } from '../render/lightPools';
import { globalUniforms } from '../render/weathered';

/**
 * Street life without clutter: faded markings, painted kerbs at corners, the "Heron" lamp post,
 * tram catenary on the central avenue, kiosks, benches, dry palms, courtyard parking.
 * Everything is instanced; overhead wires are one LineSegments object.
 */

const CORN = -14; // Corniche centreline

// ---------- shared prop geometry ----------
/** Tapered unit post: base 1×1, top 0.55×0.55, height 1, base at y=0. */
function taperGeo(top = 0.55) {
  const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.5) { p.setX(i, p.getX(i) * top); p.setZ(i, p.getZ(i) * top); }
  g.computeVertexNormals();
  return g;
}

/** Palm trunk: slightly bulged, ringed tapered cylinder, height 1. */
function trunkGeo() {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const r = 0.5 * (1 - t * 0.45) * (1 + 0.12 * Math.exp(-t * 12)) * (1 + 0.04 * Math.sin(t * 70));
    pts.push(new THREE.Vector2(r, t));
  }
  return new THREE.LatheGeometry(pts, 7);
}

/** Palm crown: fronds as chains of thin blades drooping from the top. dead=true → hanging skirt. */
function crownGeo(dead: boolean, seed: number) {
  const parts: THREE.BufferGeometry[] = [];
  const n = dead ? 14 : 11;
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < n; k++) {
    const yaw = (k / n) * Math.PI * 2 + r() * 0.4;
    let pitch = dead ? -1.25 - r() * 0.25 : 0.55 - r() * 0.5 - (k % 2) * 0.3;
    const len = dead ? 1.6 + r() * 0.6 : 2.6 + r() * 0.9;
    const segs = 4;
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < segs; i++) {
      const sl = len / segs;
      const w = (dead ? 0.32 : 0.55) * (1 - i / (segs + 1));
      const b = new THREE.BoxGeometry(sl, 0.03, w).translate(sl / 2, 0, 0);
      // leaflets: a slight V by rolling the blade
      b.rotateX((k % 2 ? 1 : -1) * 0.25);
      b.rotateZ(pitch);
      b.rotateY(yaw);
      b.translate(x, y, z);
      parts.push(b);
      x += Math.cos(pitch) * sl * Math.cos(yaw);
      z += -Math.cos(pitch) * sl * Math.sin(yaw);
      y += Math.sin(pitch) * sl;
      pitch -= dead ? 0.08 : 0.32;
    }
  }
  return mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
}

/** Tamarisk: a short twisted trunk, a few splayed branches, and drooping feathery strands. Returns [wood, foliage]. */
function tamariskGeo(seed: number): [THREE.BufferGeometry, THREE.BufferGeometry] {
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const wood: THREE.BufferGeometry[] = [], leaf: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const n = 5 + Math.floor(r() * 3);
  for (let b = 0; b < n; b++) {
    const a = (b / n) * Math.PI * 2 + r() * 0.6;
    const rad = 1.0 + r() * 1.0, rise = 0.8 + r() * 1.1;
    const tip = new THREE.Vector3(Math.cos(a) * rad, rise, Math.sin(a) * rad);
    const len = tip.length();
    const c = new THREE.CylinderGeometry(0.04, 0.08, len, 5).translate(0, len / 2, 0);
    c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, tip.clone().normalize()));
    wood.push(c);
    for (const f of [0.55, 1.0]) {
      const cx = tip.x * f, cy = tip.y * f + 0.25, cz = tip.z * f;
      const k = f > 0.9 ? 8 : 5;
      for (let i = 0; i < k; i++) {
        const sl = 0.35 + r() * 0.55;
        const g = new THREE.BoxGeometry(0.09, sl, 0.09).translate(0, -sl / 2, 0);
        g.rotateX((r() - 0.5) * 0.7); g.rotateZ((r() - 0.5) * 0.7);
        g.translate(cx + (r() - 0.5) * 1.1, cy + r() * 0.4, cz + (r() - 0.5) * 1.1);
        leaf.push(g);
      }
      // a few irregular soft lumps per tip so the crown reads as a feathery cloud, not a cap
      for (let q = 0; q < 3; q++) {
        const rr = 0.32 + r() * 0.3;
        leaf.push(new THREE.IcosahedronGeometry(rr, 0).scale(1.2 + r() * 0.5, 0.6 + r() * 0.3, 1.2 + r() * 0.5).rotateY(r() * 3).translate(cx + (r() - 0.5) * 1.0, cy + 0.1 + r() * 0.35, cz + (r() - 0.5) * 1.0));
      }
    }
  }
  const clean = (g: THREE.BufferGeometry) => { const nn = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(nn.attributes)) if (!['position', 'normal'].includes(k)) nn.deleteAttribute(k); return nn; };
  return [mergeGeometries(wood.map(clean))!, mergeGeometries(leaf.map(clean))!];
}

/** small solids the walker and car can hit (posts, trunks, benches): flushed to colliders at the end of buildStreets */
const COLS: [number, number, number, number, number, number][] = [];

export function buildStreets(ctx: CityCtx) {
  COLS.length = 0;
  const M = mats();
  const rnd = ctx.rnd;
  const mark = new BoxBatch(M.marking, false);
  const concrete = new BoxBatch(M.concrete);
  const paint = new BoxBatch(M.paint);
  const steel = new BoxBatch(M.steel);
  const glass = new BoxBatch(M.glass);
  const lampHead = new BoxBatch(M.lamp);
  const post = new BoxBatch(M.concrete, true, taperGeo(0.5));
  const trunk = new BoxBatch(M.leaf, true, trunkGeo());
  // [0,1] tamarisk foliage, [2] dead palm skirt, [3,4] tamarisk branches
  const tA = tamariskGeo(31), tB = tA;
  const crowns = [tA[1], tB[1], crownGeo(true, 5), tA[0], tB[0]].map((g) => new BoxBatch(M.leaf, true, g));
  const wire: number[] = [];
  // soft sodium cones under every lamp head at dusk: one instanced additive mesh
  const coneMat = new THREE.ShaderMaterial({
    uniforms: { uDusk: globalUniforms.uDusk },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying float vH;
      void main(){
        vH = position.y;
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * mat3(instanceMatrix) * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uDusk; varying vec3 vN; varying vec3 vV; varying float vH;
      void main(){
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.0);
        float fall = smoothstep(0.0, 0.6, vH) * pow(vH, 1.4);
        gl_FragColor = vec4(vec3(1.0, 0.62, 0.3) * edge * fall * uDusk * 0.16, 1.0);
      }`,
  });
  // unit cone: apex at y=1 (the lamp), base radius 3.2 at y=0
  const cones = new BoxBatch(coneMat, false, new THREE.CylinderGeometry(0.12, 3.2, 1, 20, 1, true).translate(0, 0.5, 0));

  const xs = ROADS_X, zs = ROADS_Z;
  const zN = WORLD.cityMinZ - 30, zS = CORN - ROAD_W / 2;
  const fade = () => faded(faded(P.salt, 0.25, P.bone), 0.3 + rnd() * 0.35, P.asphalt);
  const inJunctionZ = (z: number) => zs.some((r) => Math.abs(z - r) < ROAD_W / 2 + 1);
  const inJunctionX = (x: number) => xs.some((r) => Math.abs(x - r) < ROAD_W / 2 + 1);

  // ---------- road markings ----------
  const MY = 0.041;
  for (const x of xs) {
    for (let z = zN; z < zS; z += 9) {
      if (inJunctionZ(z + 1.8) || rnd() < 0.12) continue;
      mark.add(x, MY, z + 1.8, 0.16, 0.004, 3.6, 0, fade());
    }
    // edge lines
    for (const s of [-1, 1]) for (let z = zN; z < zS; z += 6) {
      if (inJunctionZ(z + 3) || rnd() < 0.2) continue;
      mark.add(x + s * (ROAD_W / 2 - 0.5), MY, z + 3, 0.12, 0.004, 6.02, 0, fade());
    }
  }
  for (const z of zs) {
    const span = z === CORN ? [-1700, 1700] : [WORLD.cityMinX - 40, WORLD.cityMaxX + 40];
    for (let x = span[0]; x < span[1]; x += 9) {
      if (inJunctionX(x + 1.8) || rnd() < 0.12) continue;
      if (z === CORN) {
        // the Corniche gets a double centre line
        for (const o of [-0.18, 0.18]) mark.add(x + 1.8, MY, z + o, 3.6, 0.004, 0.12, 0, fade());
      } else mark.add(x + 1.8, MY, z, 3.6, 0.004, 0.16, 0, fade());
    }
  }
  // zebra crossings on the arms of junctions in Mikro, at the Corniche and around the lighthouse
  for (const x of xs) for (const z of zs) {
    if (z !== CORN && districtAt(x, z) !== 'mikro' && rnd() < 0.5) continue;
    for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      if (z === CORN && dz > 0) continue;
      if (rnd() < 0.3) continue;
      const cx = x + dx * (ROAD_W / 2 + 2.6), cz = z + dz * (ROAD_W / 2 + 2.6);
      for (let k = -5; k <= 5; k++) {
        if (rnd() < 0.08) continue;
        if (dz !== 0) mark.add(cx + k * 1.2, MY, cz, 0.6, 0.004, 3.6, 0, fade());
        else mark.add(cx, MY, cz + k * 1.2, 3.6, 0.004, 0.6, 0, fade());
      }
    }
  }
  // tram rails along the central avenue (x=4), set into the asphalt
  for (const o of [-2.6, -1.1, 1.1, 2.6]) mark.add(4 + o, MY, (zN + zS) / 2, 0.1, 0.004, zS - zN, 0, faded(P.taupe, 0.2, P.asphalt));

  // ---------- sand drifted against the kerbs (soft decals) ----------
  {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 32;
    const g = cv.getContext('2d')!;
    for (let i = 0; i < 90; i++) {
      const x = Math.random() * 128, y = 4 + Math.random() * 10, r = 4 + Math.random() * 14;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 32);
    }
    const fadeX = g.createLinearGradient(0, 0, 128, 0);
    fadeX.addColorStop(0, 'rgba(0,0,0,1)'); fadeX.addColorStop(0.15, 'rgba(0,0,0,0)'); fadeX.addColorStop(0.85, 'rgba(0,0,0,0)'); fadeX.addColorStop(1, 'rgba(0,0,0,1)');
    g.globalCompositeOperation = 'destination-out'; g.fillStyle = fadeX; g.fillRect(0, 0, 128, 32);
    const tex = new THREE.CanvasTexture(cv);
    // written exception to weathered(): a sand decal with no surface of its own
    const sandMat = new THREE.MeshStandardMaterial({ color: 0xd8c9ab, alphaMap: tex, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -3 });
    const sand = new BoxBatch(sandMat, false, new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5));
    // plane geometry: v=0 at the kerb edge (local z = 0..1 → across the road)
    for (const x of xs) for (const s of [-1, 1]) {
      for (let z = zN; z < zS; z += 9 + rnd() * 18) {
        if (inJunctionZ(z)) continue;
        const len = 5 + rnd() * 12;
        sand.add(x + s * (ROAD_W / 2), 0.043, z, len, 1, 1.6 + rnd() * 1.4, s > 0 ? -Math.PI / 2 : Math.PI / 2);
      }
    }
    for (const zr of zs) for (const s of [-1, 1]) {
      if (zr === CORN && s > 0) continue;
      for (let x = WORLD.cityMinX - 40; x < WORLD.cityMaxX + 40; x += 9 + rnd() * 18) {
        if (inJunctionX(x)) continue;
        sand.add(x, 0.043, zr + s * (ROAD_W / 2), 5 + rnd() * 12, 1, 1.6 + rnd() * 1.4, s > 0 ? Math.PI : 0);
      }
    }
    ctx.group.add(buildChunked(sand, 256, 250));
  }

  // ---------- painted kerbs at corners (salt / asphalt bands) ----------
  for (const c of ctx.cells) {
    const ex0 = c.x0 - 4, ex1 = c.x1 + 4, ez0 = c.z0 - 4, ez1 = c.z1 + 4;
    for (const [cx, cz, sx, sz] of [[ex0, ez0, 1, 1], [ex1, ez0, -1, 1], [ex0, ez1, 1, -1], [ex1, ez1, -1, -1]]) {
      for (let k = 0; k < 10; k++) {
        const col = k % 2 ? faded(P.asphalt, 0.2) : faded(P.salt, rnd() * 0.25, P.bone);
        paint.add(cx + sx * (k + 0.5), 0, cz - sz * 0.03, 1, 0.19, 0.08, 0, col);
        paint.add(cx - sx * 0.03, 0, cz + sz * (k + 0.5), 0.08, 0.19, 1, 0, col);
      }
    }
  }

  // ---------- the "Heron" lamp post: tapered concrete blade, cantilevered arm, flat sodium head, sulfur collar ----------
  // Slender dark steel: a tapered tube, a thin rising arm with a diagonal brace, a flat head, one sulfur collar.
  const IRON = faded(P.ink, 0.28, P.taupe);
  const heron = (x: number, z: number, yaw: number, y0 = 0.18, H = 8.8) => {
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    post.add(x, y0, z, 0.2, H, 0.2, yaw, IRON);
    COLS.push([x, y0, z, 0.4, 3, 0.4]);
    post.add(x, y0, z, 0.36, 0.5, 0.36, yaw, IRON); // base shoe
    paint.add(x, y0 + 2.4, z, 0.24, 0.18, 0.24, yaw, P.sulfur);
    // arm reaching over the road (+local x), climbing slightly, braced back to the post
    const A = 3.3 * (0.75 + 0.25 * (H / 8.8) + (H - 8.8) * 0.12); // arm length varies a little with the post
    steel.beam(x, y0 + H - 0.1, z, x + ca * A, y0 + H + 0.25, z - sa * A, 0.07, 0.07, IRON);
    steel.beam(x, y0 + H - 1.4, z, x + ca * 1.5, y0 + H + 0.05, z - sa * 1.5, 0.045, 0.045, IRON);
    steel.add(x, y0 + H, z, 0.06, 0.5, 0.06, yaw, IRON); // finial
    const hx = x + ca * (A + 0.05), hz = z - sa * (A + 0.05);
    steel.add(hx, y0 + H + 0.12, hz, 0.95, 0.09, 0.3, yaw, IRON);
    lampHead.add(hx, y0 + H + 0.05, hz, 0.88, 0.08, 0.26, yaw);
    registerLightPool(hx, y0, hz, 9.5, 1);
    cones.add(hx, y0, hz, 1, H + 0.05, 1);
  };
  const LAMP = 34;
  for (const x of xs) {
    for (const s of [-1, 1]) {
      for (let z = zN + (s > 0 ? 0 : LAMP / 2); z < zS - 4; z += LAMP) {
        if (inJunctionZ(z) || zs.some((r) => Math.abs(z - r) < ROAD_W / 2 + 6)) continue;
        if (x === 4) continue; // the tram avenue gets catenary poles instead
        heron(x + s * (ROAD_W / 2 + 0.9), z, s > 0 ? Math.PI : 0);
      }
    }
  }
  for (const z of zs) {
    if (z === CORN) continue;
    for (const s of [-1, 1]) {
      for (let x = WORLD.cityMinX - 20 + (s > 0 ? 0 : LAMP / 2); x < WORLD.cityMaxX + 20; x += LAMP) {
        if (xs.some((r) => Math.abs(x - r) < ROAD_W / 2 + 6)) continue;
        heron(x, z + s * (ROAD_W / 2 + 0.9), s > 0 ? Math.PI / 2 : -Math.PI / 2);
      }
    }
  }

  // ---------- tram catenary on the central avenue ----------
  {
    const x = 4, ph = 8.2, span = 32;
    let prev: THREE.Vector3[] | null = null;
    for (let z = zN + 10; z < zS - 2; z += span) {
      if (zs.some((r) => Math.abs(z - r) < ROAD_W / 2 + 2)) { prev = null; continue; }
      for (const s of [-1, 1]) {
        post.add(x + s * (ROAD_W / 2 + 0.7), 0.18, z, 0.22, ph, 0.22, 0, faded(P.mint, 0.55, P.ink));
        steel.add(x + s * (ROAD_W / 2 + 0.7), 0.18 + ph, z, 0.26, 0.2, 0.26, 0, IRON);
        // drop-arm with a flat head facing the road, so the avenue is lit too
        lampHead.add(x + s * (ROAD_W / 2 - 1.2), 7.18, z, 0.22, 0.04, 0.8, 0);
        steel.add(x + s * (ROAD_W / 2 - 1.2), 7.22, z, 0.3, 0.09, 0.95, 0, IRON);
        steel.add(x + s * (ROAD_W / 2 - 0.25), 7.3, z, 1.9, 0.06, 0.06, 0, IRON);
        registerLightPool(x + s * (ROAD_W / 2 - 1.2), 0.04, z, 9, 1);
      }
      // cross span wire and the two contact wires hanging from it
      catenary(new THREE.Vector3(x - ROAD_W / 2 - 0.7, ph - 0.2, z), new THREE.Vector3(x + ROAD_W / 2 + 0.7, ph - 0.2, z), 0.6, 8, wire);
      const cur = [new THREE.Vector3(x - 1.85, 6.6, z), new THREE.Vector3(x + 1.85, 6.6, z)];
      for (const c of cur) wire.push(c.x, c.y, c.z, c.x, ph - 0.7, c.z);
      if (prev) for (let k = 0; k < 2; k++) catenary(prev[k], cur[k], 0.25, 6, wire);
      prev = cur;
    }
  }

  // ---------- power lines through Mikro on timber-grey concrete poles ----------
  for (const z of zs) {
    if (z === CORN || districtAt(0, z + 30) !== 'mikro') continue;
    if (rnd() < 0.4) continue;
    const zz = z - ROAD_W / 2 - 2.6;
    let last: THREE.Vector3[] | null = null;
    for (let x = WORLD.cityMinX - 20; x < WORLD.cityMaxX + 20; x += 38) {
      if (xs.some((r) => Math.abs(x - r) < ROAD_W / 2 + 2)) { last = null; continue; }
      post.add(x, 0.18, zz, 0.32, 9.5, 0.32, 0, P.taupe);
      concrete.add(x, 9.2, zz, 0.14, 0.14, 2.2, 0, P.taupe);
      const cur = [-0.9, 0, 0.9].map((o) => new THREE.Vector3(x, 9.42, zz + o));
      for (const c of cur) steel.add(c.x, 9.28, c.z, 0.1, 0.16, 0.1, 0, P.salt);
      if (last) for (let k = 0; k < 3; k++) catenary(last[k], cur[k], 0.9, 8, wire);
      last = cur;
    }
  }

  // ---------- kiosks at some corners ----------
  const KIOSK = [P.sulfur, P.mint, P.cobalt, P.apricot, P.skyEnamel];
  for (const c of ctx.cells) {
    if (rnd() > 0.32) continue;
    const corner = Math.floor(rnd() * 4);
    const sx = corner % 2 ? -1 : 1, sz = corner < 2 ? 1 : -1;
    const kx = (sx > 0 ? c.x0 - 4 : c.x1 + 4) + sx * 4.2, kz = (sz > 0 ? c.z0 - 4 : c.z1 + 4) + sz * 6.5;
    const col = KIOSK[Math.floor(rnd() * KIOSK.length)];
    paint.add(kx, 0.18, kz, 2.4, 2.5, 2.0, 0, faded(col, 0.2));
    glass.add(kx, 1.1, kz - sz * 1.01, 1.9, 1.1, 0.04);
    paint.add(kx, 2.68, kz, 3.1, 0.18, 2.7, 0, P.salt); // roof slab overhang
    paint.add(kx, 1.08, kz - sz * 1.2, 2.4, 0.06, 0.4, 0, P.salt); // counter
    lampHead.add(kx, 2.62, kz - sz * 1.15, 2.2, 0.04, 0.2);
    registerLightPool(kx, 0.18, kz - sz * 2.0, 4.5, 0.2);
    ctx.col(kx, 0, kz, 2.6, 2.8, 2.2);
  }

  // ---------- courtyard parking + benches + palms inside Mikro blocks ----------
  const parked: [number, number, number, number][] = [];
  const cloth = new BoxBatch(M.cloth, false);
  const basin = new BoxBatch(M.concrete, true, new THREE.CylinderGeometry(0.5, 0.5, 1, 28, 1, true).translate(0, 0.5, 0));
  const basinIn = basin; void basinIn;
  for (const c of ctx.cells) {
    const d = districtAt(c.cx, c.cz);
    if (d === 'mikro') { courtyard(c, ctx, parked, concrete, paint, mark, trunk, crowns, rnd); courtyardLife(c, ctx, concrete, paint, steel, cloth, basin, rnd); }
  }

  // ---------- the Corniche: lamps on the sea side, palms, benches facing the Floor ----------
  const gaps = RAMPS.map((r) => [r.x - r.width / 2 - 2, r.x + r.width / 2 + 2]);
  const inGap = (x: number) => gaps.some(([a, b]) => x > a && x < b);
  const pz = PROMENADE.y;
  for (let x = -760; x < 760; x += 26) {
    if (inGap(x) || inGap(x + 13)) continue;
    heron(x, SEAWALL.face - 1.6, Math.PI / 2, pz, 8.0 + Math.abs(Math.sin(x * 1.7)) * 1.8); // arm reaches back over the promenade toward the road
    // benches face the empty seabed
    for (const bx of [x + 6.5, x + 19.5]) {
      if (inGap(bx)) continue;
      COLS.push([bx, pz, SEAWALL.face - 3.3, 2.1, 0.9, 0.6]);
      // cast-iron legs, three thin slats on the seat and two on the back
      for (const e of [-0.85, 0.85]) {
        steel.add(bx + e, pz, SEAWALL.face - 3.2, 0.06, 0.44, 0.5, 0, IRON);
        steel.add(bx + e, pz + 0.44, SEAWALL.face - 3.46, 0.06, 0.5, 0.06, 0, IRON, -0.18);
      }
      for (const k of [-0.16, 0, 0.16]) paint.add(bx, pz + 0.42, SEAWALL.face - 3.2 + k, 2.1, 0.04, 0.11, 0, faded(P.cobalt, 0.5));
      for (const k of [0.62, 0.82]) paint.add(bx, pz + k, SEAWALL.face - 3.5 - (k - 0.5) * 0.18, 2.1, 0.1, 0.035, 0, faded(P.cobalt, 0.5), -0.18);
    }
    // a palm every other bay, in a round tree grate
    if (Math.floor(x / 26) % 2 === 0) palm(x + 13, pz, PROMENADE.z0 + 2.2, trunk, crowns, rnd, concrete, 'palm'); // the Corniche keeps its dead palms
  }

  // ---------- terraces: palm rows on the pavements ----------
  for (const c of ctx.cells) {
    if (districtAt(c.cx, c.cz) !== 'terraces') continue;
    for (let x = c.x0 + 4; x < c.x1 - 2; x += 14) {
      if (rnd() < 0.25) continue;
      palm(x, 0.18, c.z1 + 2.2, trunk, crowns, rnd, concrete);
    }
  }

  // ---------- parked cars (instanced copies of the player's sedan) ----------
  if (parked.length) ctx.group.add(...instancedSedans(parked));

  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
  const wires = new THREE.LineSegments(wg, M.wire);
  wires.frustumCulled = false;
  ctx.group.add(wires);

  // all street furniture chunked and distance-culled; only posts and trees cast shadows
  const rules: [BoxBatch, number, boolean][] = [[mark, 300, false], [concrete, 450, true], [paint, 300, true], [steel, 400, false], [glass, 300, false],
    [lampHead, 700, false], [post, 520, true], [trunk, 400, true], ...crowns.map((c) => [c, 400, true] as [BoxBatch, number, boolean])];
  rules.push([cloth, 220, false], [basin, 400, true]);
  for (const [b, d, cast] of rules) if (b.count) { b.cast = cast; ctx.group.add(buildChunked(b, 256, d)); }
  if (cones.count) ctx.group.add(buildChunked(cones, 256, 500));
  for (const [x, y, z, sx, sy, sz] of COLS) ctx.col(x, y, z, sx, sy, sz);
}

/** Street tree: either a tamarisk (low, twisted, feathery) or a dead palm with a drooping skirt. */
function palm(x: number, y: number, z: number, trunk: BoxBatch, crowns: BoxBatch[], rnd: () => number, concrete: BoxBatch, kind: 'any' | 'palm' = 'any') {
  const bark = faded(P.taupe, 0.25, P.ink);
  if (kind === 'any' && rnd() < 0.55) {
    const H = 2.2 + rnd() * 1.3, yaw = rnd() * 6;
    const lean = (rnd() - 0.5) * 0.3, leanZ = (rnd() - 0.5) * 0.3;
    trunk.add(x, y, z, 0.42, H, 0.42, yaw, bark, leanZ, lean);
    COLS.push([x, y, z, 0.5, 2, 0.5]);
    const tx = x - Math.sin(lean) * H, tz = z + Math.sin(leanZ) * H;
    const k = rnd() < 0.5 ? 0 : 1;
    const sc = 0.85 + rnd() * 0.4;
    crowns[3 + k].add(tx, y + H * 0.95, tz, sc, sc, sc, yaw, bark);
    crowns[k].add(tx, y + H * 0.95, tz, sc, sc, sc, yaw, new THREE.Color(P.mint).lerp(new THREE.Color(P.taupe), 0.45 + rnd() * 0.2).lerp(new THREE.Color(P.salt), 0.12).getHex());
  } else {
    // a dead palm: tall bare ringed trunk, the old fronds hanging in a skirt, nothing green left
    const H = 7 + rnd() * 4;
    const lean = (rnd() - 0.5) * 0.14, leanZ = (rnd() - 0.5) * 0.14;
    trunk.add(x, y, z, 0.5, H, 0.5, rnd() * 6, faded(P.taupe, 0.3, P.bone), leanZ, lean);
    COLS.push([x, y, z, 0.55, 3, 0.55]);
    const tx = x - Math.sin(lean) * H, tz = z + Math.sin(leanZ) * H;
    crowns[2].add(tx, y + H * 0.99, tz, 1, 1.2, 1, rnd() * 6, faded(P.taupe, 0.25, P.apricot));
    if (rnd() < 0.5) crowns[2].add(tx, y + H * 0.93, tz, 0.85, 0.9, 0.85, rnd() * 6, faded(P.taupe, 0.4, P.ink));
  }
  concrete.add(x, y, z, 1.4, 0.06, 1.4, 0, P.taupe);
}

/** Mid-scale life between the blocks: a garage row, a playground frame, washing lines, a dry fountain. */
function courtyardLife(c: Cell, ctx: CityCtx, concrete: BoxBatch, paint: BoxBatch, steel: BoxBatch, cloth: BoxBatch, basin: BoxBatch, rnd: () => number) {
  const inCell = ctx.buildings.filter((b) => b.x > c.x0 - 1 && b.x < c.x1 + 1 && b.z > c.z0 - 1 && b.z < c.z1 + 1);
  const free = (x: number, z: number, hw: number, hd: number) => !inCell.some((b) => Math.abs(x - b.x) < b.w / 2 + hw + 2.5 && Math.abs(z - b.z) < b.d / 2 + hd + 2.5);
  const IRON = faded(P.ink, 0.3, P.taupe);
  const DOORS = [faded(P.mint, 0.3, P.taupe), faded(P.oxide, 0.35, P.taupe), faded(P.skyEnamel, 0.3, P.taupe), faded(P.cobalt, 0.5, P.taupe)];
  // garage row along the courtyard's west edge: concrete cells, painted steel doors, a few left open
  {
    const n = 7, w = 3.2, gx = c.x0 + 4, gz0 = c.z0 + 10;
    if (free(gx, gz0 + (n * w) / 2, 3.5, (n * w) / 2)) {
      concrete.add(gx, 0.18, gz0 + (n * w) / 2, 6, 2.5, n * w, 0, P.bone);
      concrete.add(gx - 0.2, 2.68, gz0 + (n * w) / 2, 6.6, 0.18, n * w + 0.4, 0, P.salt);
      for (let k = 0; k < n; k++) {
        const z = gz0 + w * (k + 0.5);
        if (rnd() < 0.15) paint.add(gx + 3.01, 0.18, z, 0.06, 2.2, w - 0.5, 0, faded(P.ink, 0.1)); // open: dark mouth
        else paint.add(gx + 3.03, 0.18, z, 0.06, 2.2, w - 0.5, 0, DOORS[Math.floor(rnd() * DOORS.length)]);
      }
      ctx.col(gx, 0.18, gz0 + (n * w) / 2, 6, 2.5, n * w);
    }
  }
  // playground: a climbing frame of steel tubes and a swing frame
  {
    const px = c.x0 + 18, pz = c.cz - 4;
    if (free(px, pz, 4, 3)) {
      const col = faded(rnd() < 0.5 ? P.mint : P.oxide, 0.35, P.taupe);
      for (const dx of [-1.2, 0, 1.2]) for (const dz of [-1, 1]) steel.add(px + dx, 0.18, pz + dz, 0.07, 2.4, 0.07, 0, col);
      for (const y of [0.9, 1.7, 2.5]) for (const dz of [-1, 1]) steel.add(px, 0.18 + y, pz + dz, 2.5, 0.06, 0.06, 0, col);
      for (const dx of [-1.2, 0, 1.2]) steel.add(px + dx, 2.68, pz, 0.06, 0.06, 2.1, 0, col);
      // swing: two A-frames, a top bar, two seats on rods
      const sx = px + 5;
      for (const dz of [-1.6, 1.6]) for (const t of [-1, 1]) steel.add(sx, 0.18, pz + dz, 0.07, 2.7, 0.07, 0, col, 0, t * 0.28);
      steel.add(sx, 2.75, pz, 0.08, 0.08, 3.3, 0, col);
      for (const dz of [-0.6, 0.6]) {
        for (const e of [-0.22, 0.22]) steel.add(sx, 0.62, pz + dz + e, 0.025, 2.13, 0.025, 0, IRON);
        paint.add(sx, 0.6, pz + dz, 0.25, 0.05, 0.5, 0, faded(P.oxide, 0.3, P.taupe));
      }
    }
  }
  // washing lines between T-posts, sheets and shirts drying in the dust
  {
    const wx = c.x1 - 14, wz = c.cz + 6;
    if (free(wx, wz, 4, 2)) {
      for (const dx of [-4, 4]) { steel.add(wx + dx, 0.18, wz, 0.08, 2.1, 0.08, 0, IRON); steel.add(wx + dx, 2.2, wz, 0.06, 0.06, 1.6, 0, IRON); }
      for (const dz of [-0.6, 0, 0.6]) {
        steel.add(wx, 2.24, wz + dz, 8, 0.015, 0.015, 0, IRON);
        let x = wx - 3.6;
        while (x < wx + 3.4) {
          const w = 0.5 + rnd() * 0.9, hgt = 0.5 + rnd() * 0.7;
          if (rnd() < 0.75) cloth.add(x + w / 2, 2.24 - hgt, wz + dz, w, hgt, 0.02, 0, faded([P.salt, P.salt, P.mint, P.apricot, P.skyEnamel, P.cobalt][Math.floor(rnd() * 6)], rnd() * 0.35));
          x += w + 0.2;
        }
      }
    }
  }
  // a dry fountain: a round basin of cobalt tile around a stub pedestal, sand in the bottom
  {
    const fx = c.cx + 6, fz = c.cz + 14;
    if (free(fx, fz, 4, 4)) {
      basin.add(fx, 0.18, fz, 7, 0.7, 7, 0, P.bone);
      paint.add(fx, 0.2, fz, 4.7, 0.04, 4.7, 0.39, faded(P.cobalt, 0.45, P.bone)); // tiled floor, sand drifted in one corner
      paint.add(fx + 1.0, 0.24, fz - 0.8, 2.2, 0.06, 1.6, 0.6, P.bone);
      concrete.add(fx, 0.18, fz, 0.9, 1.6, 0.9, 0.4, P.bone);
      concrete.add(fx, 1.78, fz, 1.5, 0.18, 1.5, 0.4, P.salt);
      ctx.col(fx, 0.18, fz, 7, 0.8, 7);
    }
  }
}

function courtyard(c: Cell, ctx: CityCtx, parked: [number, number, number, number][], concrete: BoxBatch, paint: BoxBatch, mark: BoxBatch,
  trunk: BoxBatch, crowns: BoxBatch[], rnd: () => number) {
  // which buildings stand in this cell?
  const inCell = ctx.buildings.filter((b) => b.x > c.x0 - 1 && b.x < c.x1 + 1 && b.z > c.z0 - 1 && b.z < c.z1 + 1);
  const hit = (x: number, z: number, r: number) => inCell.some((b) => Math.abs(x - b.x) < b.w / 2 + r + (b.kind === 'slab' ? 3.6 : 1.8) && Math.abs(z - b.z) < b.d / 2 + r + (b.kind === 'slab' ? 3.6 : 1.8));
  // a row of perpendicular parking bays along the south edge of the courtyard
  const rowZ = c.z1 - 4;
  for (let x = c.x0 + 4; x < c.x1 - 4; x += 3.0) {
    if (hit(x, rowZ, 2.5)) continue;
    // bay lines
    mark.add(x - 1.5, 0.185, rowZ, 0.1, 0.004, 5, 0, faded(P.salt, 0.3, P.taupe));
    if (rnd() < 0.38) {
      const yaw = (rnd() < 0.5 ? Math.PI / 2 : -Math.PI / 2) + (rnd() - 0.5) * 0.06;
      parked.push([x, 0.18, rowZ + (rnd() - 0.5) * 0.3, yaw]);
      ctx.col(x, 0.18, rowZ, 1.9, 1.4, 4.5);
    }
  }
  // benches and a couple of palms where there is room
  for (let k = 0; k < 6; k++) {
    const x = c.x0 + 8 + rnd() * (c.w - 16), z = c.z0 + 10 + rnd() * (c.d - 24);
    if (hit(x, z, 3)) continue;
    if (k % 2) palm(x, 0.18, z, trunk, crowns, rnd, concrete);
    else {
      for (const e of [-0.85, 0.85]) concrete.add(x + e, 0.18, z, 0.14, 0.42, 0.45, 0, P.bone);
      for (const k of [-0.14, 0, 0.14]) paint.add(x, 0.6, z + k, 2.1, 0.04, 0.11, 0, faded(P.oxide, 0.5));
    }
  }
}

/**
 * Parked cars: the same vehicle meshes traffic uses (sedan, estate, van), merged per material and instanced.
 * Written exception to the weathered() rule: vehicles keep their paint/chrome/glass materials so a parked
 * car reads like the one you drive.
 */
function instancedSedans(list: [number, number, number, number][]) {
  const out: THREE.Object3D[] = [];
  // one body type keeps parked cars to ~7 draw calls per chunk (traffic supplies the variety)
  const kinds: VehicleKind[] = ['sedan'];
  const groups = new Map<VehicleKind, [number, number, number, number][]>();
  list.forEach((p, i) => {
    const k = kinds[(i * 7 + Math.abs(Math.floor(p[0] * 13))) % kinds.length];
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(p);
  });
  let s = 7;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const noTaxi = FACTORY.filter((c) => c !== P.sulfur);
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
  for (const [kind, items] of groups) {
    const tpl = buildVehicleMesh(kind, 0xffffff);
    tpl.group.updateMatrixWorld(true);
    const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
    tpl.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.visible) return;
      const mat = m.material as THREE.Material;
      if ((mat as THREE.MeshBasicMaterial).transparent) return; // beacon beams etc.
      let src = m.geometry;
      // parked cars never turn their wheels: a 10-sided dark disc instead of the 3k-triangle driving wheel
      if (tpl.wheels.some((w) => w.children[0] === m.parent)) {
        src.computeBoundingBox();
        const bb = src.boundingBox!;
        const r = (bb.max.y - bb.min.y) / 2, wd = bb.max.z - bb.min.z;
        src = new THREE.CylinderGeometry(r, r, wd, 10).rotateX(Math.PI / 2);
        const n = src.attributes.position.count;
        src.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(0.16), 3));
      }
      const g = (src.index ? src.toNonIndexed() : src.clone()).applyMatrix4(m.matrixWorld);
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!g.attributes.color) g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
      if (!byMat.has(mat)) byMat.set(mat, []);
      byMat.get(mat)!.push(g);
    });
    const paints = items.map(() => new THREE.Color(noTaxi[Math.floor(r() * noTaxi.length)]).lerp(new THREE.Color(P.salt), r() * 0.25));
    for (const [mat, geos] of byMat) {
      const geo = mergeGeometries(geos);
      if (!geo) continue;
      if (!(mat as THREE.MeshStandardMaterial).vertexColors) geo.deleteAttribute('color');
      // chunked by 256 m and distance-culled at 240 m: parked cars are close-up detail
      const bb = new BoxBatch(mat, true, geo);
      items.forEach(([x, y, z, yaw], i) => {
        bb.mats.push(mtx.clone().compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, yaw), one));
        bb.colors.push(mat === tpl.paintMat ? paints[i] : new THREE.Color(0xffffff));
      });
      out.push(buildChunked(bb, 256, 170));
    }
  }
  return out;
}
