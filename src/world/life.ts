import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { P, WORLD } from '../core/palette';
import { weathered } from '../render/weathered';
import { BoxBatch, buildChunked } from './kit';
import { faded } from './mats';
import { ROADS_X, ROADS_Z, ROAD_W, SEAWALL, RAMPS } from './city';
import type { CityCtx } from './city';

/**
 * Life cues: gulls turning slowly over the port and the Floor edge, dry weed tufts in the kerbs and at the
 * foot of the sea wall, litter specks where people wait. Cheap: three instanced meshes plus one animated one.
 */

const clean = (g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (!['position', 'normal'].includes(k)) n.deleteAttribute(k); return n; };

function tuftGeo() {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 7; i++) {
    const h = 0.25 + (i % 3) * 0.12;
    const b = new THREE.BoxGeometry(0.025, h, 0.012).translate(0, h / 2, 0);
    b.rotateZ((i - 3) * 0.18); b.rotateY(i * 0.9);
    parts.push(clean(b));
  }
  return mergeGeometries(parts)!;
}

function gullGeo() {
  // a shallow gull 'M': two angled wings and a small body, 1.4 m span
  const parts = [
    new THREE.BoxGeometry(0.7, 0.02, 0.18).translate(-0.33, 0, 0).rotateZ(-0.22),
    new THREE.BoxGeometry(0.7, 0.02, 0.18).translate(0.33, 0, 0).rotateZ(0.22),
    new THREE.BoxGeometry(0.1, 0.08, 0.42),
  ];
  return mergeGeometries(parts.map(clean))!;
}

export function buildLife(ctx: CityCtx) {
  const rnd = ctx.rnd;
  const dry = weathered({ color: 0xffffff, lines: 0, variation: 0.4, roughness: 1, tide: 0, dust: 0.4 });
  const tufts = new BoxBatch(dry, false, tuftGeo());
  const litter = new BoxBatch(dry, false);
  const WEED = [faded(P.mint, 0.5, P.taupe), faded(P.taupe, 0.2, P.apricot), faded(P.mint, 0.65, P.bone), faded(P.taupe, 0.4, P.ink)];
  const zN = WORLD.cityMinZ - 30, zS = -21;
  // kerb weeds along the avenues and streets
  for (const x of ROADS_X) for (const s of [-1, 1]) for (let z = zN; z < zS; z += 3 + rnd() * 9) {
    if (rnd() < 0.45) continue;
    tufts.add(x + s * (ROAD_W / 2 + 0.15), 0.04, z, 0.8 + rnd() * 0.9, 0.7 + rnd() * 0.9, 0.8 + rnd() * 0.9, rnd() * 6, WEED[Math.floor(rnd() * 4)]);
  }
  for (const zr of ROADS_Z) for (const s of [-1, 1]) for (let x = WORLD.cityMinX - 20; x < WORLD.cityMaxX + 20; x += 3 + rnd() * 9) {
    if (rnd() < 0.5) continue;
    tufts.add(x, 0.04, zr + s * (ROAD_W / 2 + 0.15), 0.8 + rnd() * 0.9, 0.7 + rnd() * 0.9, 0.8 + rnd() * 0.9, rnd() * 6, WEED[Math.floor(rnd() * 4)]);
  }
  // at the foot of the sea wall, clumps where the damp lingers
  const gaps = RAMPS.map((r) => [r.x - r.width / 2 - 2, r.x + r.width / 2 + 2]);
  for (let x = -700; x < 700; x += 2 + rnd() * 6) {
    if (gaps.some(([a, b]) => x > a && x < b)) continue;
    const n = 1 + Math.floor(rnd() * 3);
    for (let k = 0; k < n; k++) tufts.add(x + rnd(), -6.05 + (rnd() - 0.5) * 0.2, SEAWALL.face + 0.4 + rnd() * 1.6, 1 + rnd(), 0.9 + rnd() * 1.2, 1 + rnd(), rnd() * 6, WEED[Math.floor(rnd() * 4)]);
  }
  // litter specks: paper, a cigarette packet, a bottle cap, around the Corniche benches and the avenues
  for (let i = 0; i < 900; i++) {
    const onCorniche = rnd() < 0.4;
    const x = onCorniche ? -700 + rnd() * 1400 : ROADS_X[Math.floor(rnd() * ROADS_X.length)] + (rnd() < 0.5 ? -1 : 1) * (ROAD_W / 2 + 0.5 + rnd() * 3);
    const z = onCorniche ? SEAWALL.face - 1 - rnd() * 6 : zN + rnd() * (zS - zN);
    const y = onCorniche ? SEAWALL.top + 0.005 : 0.185;
    litter.add(x, y, z, 0.08 + rnd() * 0.16, 0.008, 0.06 + rnd() * 0.12, rnd() * 6, [P.salt, P.salt, P.bone, faded(P.cobalt, 0.4), faded(P.oxide, 0.3)][Math.floor(rnd() * 5)]);
  }
  ctx.group.add(buildChunked(tufts, 256, 220), buildChunked(litter, 256, 120));

  // gulls: three loose flocks turning slowly, wings flexing a little
  const flocks: [number, number, number, number, number][] = [
    // centre x, y, z, radius, count
    [-230, 34, 30, 60, 9], [120, 22, 90, 45, 6], [-40, 48, -260, 80, 5],
  ];
  const birds: { cx: number; cy: number; cz: number; r: number; a: number; w: number; h: number; ph: number }[] = [];
  for (const [cx, cy, cz, r, n] of flocks) for (let i = 0; i < n; i++) {
    birds.push({ cx, cy, cz, r: r * (0.5 + rnd() * 0.6), a: rnd() * Math.PI * 2, w: (0.08 + rnd() * 0.07) * (rnd() < 0.5 ? 1 : -1), h: cy + (rnd() - 0.5) * 10, ph: rnd() * 6 });
  }
  const gm = weathered({ color: P.salt, lines: 0, variation: 0.1, tide: 0, dust: 0, roughness: 0.9 });
  const gulls = new THREE.InstancedMesh(gullGeo(), gm, birds.length);
  gulls.frustumCulled = false;
  gulls.castShadow = false;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const place = (t: number) => {
    birds.forEach((b, i) => {
      const a = b.a + t * b.w;
      v.set(b.cx + Math.cos(a) * b.r, b.h + Math.sin(t * 0.3 + b.ph) * 2, b.cz + Math.sin(a) * b.r);
      // heading along the circle, banked into the turn
      e.set(0, -a + (b.w > 0 ? 0 : Math.PI), (b.w > 0 ? -1 : 1) * 0.35, 'YXZ');
      const flap = 1 + Math.sin(t * 3.2 + b.ph) * 0.25;
      gulls.setMatrixAt(i, m.compose(v, q.setFromEuler(e), sc.set(1, flap, 1)));
    });
    gulls.instanceMatrix.needsUpdate = true;
  };
  place(0);
  gulls.onBeforeRender = (r) => {
    if ((r as THREE.WebGLRenderer).info.render.frame % 2) return;
    place(performance.now() / 1000);
  };
  ctx.group.add(gulls);
}
