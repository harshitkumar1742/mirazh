import * as THREE from 'three';
import { P } from '../core/palette';
import { BoxBatch, extrude, buildChunked } from './kit';
import { weathered, globalUniforms } from '../render/weathered';
import { registerLightPool } from '../render/lightPools';
import { mats, faded } from './mats';
import { ROADS_X, ROAD_W } from './city';
import type { CityCtx } from './city';

/**
 * Landmarks: four sculptural concrete bus shelters (collectibles, art doc §2.6) and the inland lighthouse,
 * standing on its own plaza three hundred metres from the old water.
 */

export const SHELTERS: { x: number; z: number; variant: number; yaw: number }[] = [];
export const LIGHTHOUSE = { x: 244, z: -192, h: 36 };

export function buildLandmarks(ctx: CityCtx) {
  const M = mats();
  const concrete = new BoxBatch(M.concrete);
  const paint = new BoxBatch(M.paint);
  const steel = new BoxBatch(M.steel);
  const lamp = new BoxBatch(M.lamp);

  // ---------- bus shelters on the avenues ----------
  const spots: [number, number, number][] = [
    // road x index, z, side
    [1, -575, 1], [3, -480, -1], [5, -395, 1], [2, -290, -1], [6, -580, -1], [4, -200, 1], [0, -300, 1], [5, -100, -1],
  ];
  spots.forEach(([ri, z, side], k) => {
    const x = ROADS_X[ri] + side * (ROAD_W / 2 + 2.6);
    // shelters face the road: local +z points at the road
    const yaw = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    const v = k % 4;
    SHELTERS.push({ x, z, variant: v, yaw });
    shelter(ctx, v, x, z, yaw, concrete, paint, steel);
    ctx.col(x, 0.18, z, 3.4, 3.4, 6.4);
  });

  lighthouse(ctx, concrete, paint, steel, lamp);

  for (const b of [concrete, paint, steel, lamp]) if (b.count) ctx.group.add(buildChunked(b, 0, 1200));
}

/** local→world helper for a yawed object */
function place(x: number, z: number, yaw: number) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // three.js Y rotation: local x → (c, 0, −s), local z → (s, 0, c)
  return (lx: number, lz: number) => [x + lx * c + lz * s, z - lx * s + lz * c] as const;
}

// shelter tile bands: palette colours, sun-faded, so they read as old glazed tile and not a rainbow
const MOSAIC = [faded(P.cobalt, 0.35, P.bone), P.salt, faded(P.mint, 0.35, P.bone), P.salt, faded(P.cobalt, 0.55, P.bone)];

export function shelter(ctx: CityCtx, v: number, x: number, z: number, yaw: number, concrete: BoxBatch, paint: BoxBatch, steel: BoxBatch) {
  const M = mats();
  const at = place(x, z, yaw);
  const y0 = 0.18;
  const add = (b: BoxBatch, lx: number, y: number, lz: number, sx: number, sy: number, sz: number, col?: number, rx = 0, rz = 0) => {
    const [wx, wz] = at(lx, lz);
    b.add(wx, y, wz, sx, sy, sz, yaw, col, rx, rz);
  };
  const solid = (geo: THREE.BufferGeometry, col: number) => {
    const bb = new BoxBatch(M.concrete, true, geo);
    bb.add(x, y0, z, 1, 1, 1, yaw, col);
    ctx.group.add(bb.build());
  };
  // bench (the porthole has its own seat inside the bore)
  if (v !== 2) {
    add(concrete, 0, y0, -0.9, 3.2, 0.45, 0.5, P.bone);
    add(paint, 0, y0 + 0.45, -0.9, 3.2, 0.06, 0.5, faded(P.oxide, 0.45));
  }
  // stop pole: a disc on a pole, no lettering
  add(steel, 2.6, y0, 1.6, 0.08, 2.9, 0.08, P.taupe);
  add(paint, 2.6, y0 + 2.6, 1.6, 0.06, 0.55, 0.55, P.sulfur);
  add(paint, 2.6, y0 + 2.75, 1.63, 0.07, 0.12, 0.5, faded(P.ink, 0.2));

  if (v === 0) {
    // WAVE: one curved slab rises behind the bench and curls over it (profile in local z–y, extruded along x)
    const ro = 1.35, ri = 1.1, cz = -0.05, cy = 2.1;
    const pts: [number, number][] = [[-1.4, 0], [-1.4, cy]];
    const a1 = 0.15;
    for (let i = 0; i <= 24; i++) { const a = Math.PI - (Math.PI - a1) * (i / 24); pts.push([cz + Math.cos(a) * ro, cy + Math.sin(a) * ro]); }
    for (let i = 24; i >= 0; i--) { const a = Math.PI - (Math.PI - a1) * (i / 24); pts.push([cz + Math.cos(a) * ri, cy + Math.sin(a) * ri]); }
    pts.push([-1.15, 0]);
    const g = extrude(pts, 3.8);
    // extrude profile is in XY: map profile x → local z by rotating −90° about Y
    g.rotateY(-Math.PI / 2);
    solid(g, P.salt);
    // mosaic band along the inside of the curl
    for (let k = 0; k < 8; k++) add(paint, -1.75 + k * 0.5, y0 + 1.0, -1.12, 0.48, 1.2, 0.04, MOSAIC[k % 5]);
  } else if (v === 1) {
    // STACK: three hollow frames, each turned a little, piled into a shelter
    const frames: [number, number, number][] = [[0, -0.12, 0], [2.6, 0.1, 0.25], [5.0, -0.06, -0.15]];
    for (const [yy, turn, off] of frames) {
      const fy = y0 + yy;
      const [wx, wz] = at(off, 0);
      const w = 4.2 - yy * 0.25, h = 2.6, d = 2.6, t = 0.3;
      const fb = (lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, c: number) => {
        const c0 = Math.cos(yaw + turn), s0 = Math.sin(yaw + turn);
        concrete.add(wx + lx * c0 + lz * s0, fy + ly, wz - lx * s0 + lz * c0, sx, sy, sz, yaw + turn, c);
      };
      if (yy > 4) { fb(0, 0, 0, w, 0.3, d, P.salt); fb(0, 0.3, -d / 2 + 0.15, w, 0.6, 0.3, P.sulfur); continue; }
      fb(0, 0, -d / 2 + t / 2, w, h, t, yy ? P.mint : P.salt);
      fb(-w / 2 + t / 2, 0, 0, t, h, d, P.salt);
      fb(w / 2 - t / 2, 0, 0, t, h, d, P.salt);
      fb(0, h - t, 0, w, t, d, P.salt);
    }
  } else if (v === 2) {
    // PORTHOLE: a slab of concrete with a round window bored through it; you sit in the hole
    const W = 5.2, H = 4.0, R = 1.45;
    const hole: [number, number][] = [];
    for (let i = 0; i < 40; i++) { const a = (i / 40) * Math.PI * 2; hole.push([Math.cos(a) * R, 2.0 + Math.sin(a) * R]); }
    const g = extrude([[-W / 2, 0], [W / 2, 0], [W / 2, H], [-W / 2, H]], 1.6, [hole.reverse()]);
    solid(g, P.salt);
    // cobalt-tiled inside of the bore (a thin ring of tiles), and a lip
    const rg = new THREE.CylinderGeometry(R - 0.02, R - 0.02, 1.62, 40, 1, true).rotateX(Math.PI / 2).translate(0, 2.0, 0);
    const inside = weathered({ color: 0xffffff, lines: 0, variation: 0.2, roughness: 0.4, tide: 0 });
    inside.side = THREE.BackSide;
    const ring = new BoxBatch(inside, false, rg);
    ring.add(x, y0, z, 1, 1, 1, yaw, P.cobalt);
    ctx.group.add(ring.build());
    add(concrete, 0, y0 + 2.0 - R - 0.05, 0, 2.2, 0.45, 1.2, P.bone);
  } else {
    // FOLD: one folded concrete plate (a zigzag extruded across the shelter) balanced on a single blade wall
    const top: [number, number][] = [[-3.4, 3.15], [-1.15, 2.55], [1.15, 3.15], [3.4, 2.55]];
    const pts: [number, number][] = [...top, ...top.slice().reverse().map(([px, py]) => [px, py - 0.2] as [number, number])];
    const g = extrude(pts, 3.2);
    g.translate(0, 0, -0.35);
    solid(g, P.salt);
    add(concrete, 0, y0, -1.25, 0.35, 2.66, 1.3, P.salt);
    for (let k = 0; k < 5; k++) add(paint, -1.0 + k * 0.5, y0 + 0.5, -1.06, 0.46, 1.6, 0.04, MOSAIC[(k + 2) % 5]);
  }
}

function lighthouse(ctx: CityCtx, concrete: BoxBatch, paint: BoxBatch, steel: BoxBatch, lamp: BoxBatch) {
  const M = mats();
  const { x, z, h } = LIGHTHOUSE;
  const y0 = 0.18;
  // plaza: a salt-white paved disc with a ring of darker stone, benches around
  const disc = new BoxBatch(M.concrete, false, new THREE.CylinderGeometry(0.5, 0.5, 1, 64).translate(0, 0.5, 0));
  disc.add(x, y0, z, 52, 0.04, 52, 0, faded(P.salt, 0.1, P.bone));
  disc.add(x, y0, z, 40, 0.08, 40, 0, faded(P.bone, 0.2, P.taupe));
  disc.add(x, y0, z, 38, 0.12, 38, 0, faded(P.salt, 0.05, P.bone));
  ctx.group.add(disc.build());
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2 + 0.3;
    const bx = x + Math.cos(a) * 22, bz = z + Math.sin(a) * 22;
    concrete.add(bx, y0, bz, 2.4, 0.45, 0.6, -a + Math.PI / 2, P.bone);
  }
  // four low lamp bollards around the plaza ring
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const lx = x + Math.cos(a) * 19, lz = z + Math.sin(a) * 19;
    steel.add(lx, y0, lz, 0.14, 3.2, 0.14, 0, faded(P.ink, 0.28, P.taupe));
    lamp.add(lx, y0 + 3.2, lz, 0.5, 0.22, 0.5);
    registerLightPool(lx, y0 + 0.12, lz, 8, 1);
  }
  // tower: octagonal, tapered, salt white with two oxide bands
  const tower = new BoxBatch(M.concrete, true, new THREE.CylinderGeometry(0.5 * 0.68, 0.5, 1, 8, 1).translate(0, 0.5, 0));
  tower.add(x, y0 + 3, z, 8, h, 8, Math.PI / 8, P.salt);
  ctx.group.add(tower.build());
  const band = new BoxBatch(M.paint, true, new THREE.CylinderGeometry(0.5, 0.5, 1, 8, 1).translate(0, 0.5, 0));
  for (const [f, hh] of [[0.42, 3.2], [0.78, 3.2]]) {
    const r = 8 * (1 - 0.32 * f) + 0.06;
    band.add(x, y0 + 3 + h * f, z, r, hh, r, Math.PI / 8, P.oxide);
  }
  // base drum and door
  band.add(x, y0, z, 11, 3, 11, Math.PI / 8, P.bone);
  band.add(x, y0 + 3, z, 11.6, 0.35, 11.6, Math.PI / 8, P.salt);
  paint.add(x, y0, z + 5.45, 1.6, 2.4, 0.12, 0, P.cobalt);
  // gallery, railing, lantern, cap
  const top = y0 + 3 + h;
  band.add(x, top, z, 8.4, 0.45, 8.4, Math.PI / 8, P.salt);
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    steel.add(x + Math.cos(a) * 4.0, top + 0.45, z + Math.sin(a) * 4.0, 0.06, 1.1, 0.06, 0, P.salt);
  }
  const ringRail = new BoxBatch(M.steel, true, new THREE.TorusGeometry(4.0, 0.05, 4, 32).rotateX(Math.PI / 2));
  ringRail.add(x, top + 1.55, z, 1, 1, 1, 0, P.salt);
  ctx.group.add(ringRail.build());
  // the lantern glazing itself glows sodium at dusk (the lamp material), pale glass by day
  const glassCyl = new BoxBatch(M.lamp, true, new THREE.CylinderGeometry(0.5, 0.5, 1, 12).translate(0, 0.5, 0));
  glassCyl.add(x, top + 0.45, z, 4.2, 3.0, 4.2);
  ctx.group.add(glassCyl.build());
  // mullions
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    steel.add(x + Math.cos(a) * 2.12, top + 0.45, z + Math.sin(a) * 2.12, 0.1, 3.0, 0.1, 0, P.ink);
  }
  lighthouseBeam(ctx, x, top + 1.9, z);
  const cone = new BoxBatch(M.paint, true, new THREE.ConeGeometry(0.5, 1, 12).translate(0, 0.5, 0));
  cone.add(x, top + 3.45, z, 5.0, 2.0, 5.0, 0, P.oxide);
  cone.add(x, top + 5.4, z, 0.5, 1.6, 0.5, 0, P.ink);
  ctx.group.add(cone.build(), band.build());
  ctx.col(x, 0, z, 11, h + 8, 11);

  // keeper's house: a low white box with a deep cobalt doorway, now a kiosk nobody runs
  const hx = x - 16, hz = z - 10;
  concrete.add(hx, y0, hz, 9, 3.4, 6, 0, P.salt);
  concrete.add(hx, y0 + 3.4, hz, 9.6, 0.3, 6.6, 0, P.bone);
  paint.add(hx + 1.5, y0, hz + 3.02, 1.2, 2.3, 0.08, 0, P.cobalt);
  for (const dx of [-2.8, 3.6]) paint.add(hx + dx, y0 + 1.2, hz + 3.02, 1.4, 1.2, 0.08, 0, P.shadowTeal);
  ctx.col(hx, y0, hz, 9, 3.4, 6);

  // the old anchor on a plinth: the sea's receipt
  const ax = x + 14, az = z + 9;
  concrete.add(ax, y0, az, 3.2, 1.2, 2.0, 0.3, P.bone);
  const iron = faded(P.ink, 0.25, P.oxide);
  steel.add(ax, y0 + 1.2, az, 0.35, 4.2, 0.35, 0.3, iron);
  steel.add(ax, y0 + 4.5, az, 2.4, 0.3, 0.3, 0.3, iron);
  const arm = new BoxBatch(M.steel, true, new THREE.TorusGeometry(1.5, 0.18, 6, 20, Math.PI).rotateZ(Math.PI));
  arm.add(ax, y0 + 2.9, az, 1, 1, 1, 0.3, iron);
  ctx.group.add(arm.build());
  const ring = new BoxBatch(M.steel, true, new THREE.TorusGeometry(0.4, 0.08, 6, 16));
  ring.add(ax, y0 + 5.55, az, 1, 1, 1, 0.3, iron);
  ctx.group.add(ring.build());
  ctx.col(ax, y0, az, 3.2, 5, 2.0, 0.3);
}

/**
 * The lighthouse beam: two soft additive cones turning slowly, visible only at Blue Salt. Fades along its
 * length and toward its silhouette edges so it reads as light in dust, not as geometry.
 */
function lighthouseBeam(ctx: CityCtx, x: number, y: number, z: number) {
  const len = 260;
  const geo = new THREE.CylinderGeometry(0.5, 7, len, 32, 1, true);
  geo.translate(0, len / 2, 0);
  geo.rotateZ(-Math.PI / 2); // axis along +x
  const mat = new THREE.ShaderMaterial({
    uniforms: { uDusk: globalUniforms.uDusk, uLen: { value: len } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying float vT;
      void main(){
        vT = position.x / ${len.toFixed(1)};
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uDusk; varying vec3 vN; varying vec3 vV; varying float vT;
      void main(){
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 3.0);
        float fall = pow(1.0 - clamp(vT, 0.0, 1.0), 2.2) * smoothstep(0.0, 0.03, vT);
        float a = edge * fall * uDusk * 0.17;
        gl_FragColor = vec4(vec3(1.0, 0.86, 0.62) * a, 1.0);
      }`,
  });
  const pivot = new THREE.Object3D();
  pivot.position.set(x, y, z);
  const a = new THREE.Mesh(geo, mat), b = new THREE.Mesh(geo, mat);
  // layered soft cones: a narrow core and wider, fainter shells read as light in dust, not a wedge
  for (const [r0, r1, l] of [[0.6, 3.2, 0.75]] as [number, number, number][]) {
    const g2 = new THREE.CylinderGeometry(r0, r1, len * l, 28, 1, true).translate(0, len * l / 2, 0).rotateZ(-Math.PI / 2);
    for (const m of [a, b]) { const c = new THREE.Mesh(g2, mat); c.frustumCulled = false; m.add(c); }
  }
  a.rotation.z = b.rotation.z = -0.04; // dipping slightly toward the old sea
  a.frustumCulled = b.frustumCulled = false;
  a.renderOrder = b.renderOrder = 5;
  pivot.add(a, b);
  // turn with wall-clock time; no main-loop hook needed
  a.onBeforeRender = () => { pivot.rotation.y = (performance.now() / 1000) * 0.55; pivot.updateMatrixWorld(true); };
  ctx.group.add(pivot);
}
