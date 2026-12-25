import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/rng';
import { P, WORLD } from '../core/palette';
import { weathered } from '../render/weathered';
import { registerLightPool } from '../render/lightPools';
import { seabedHeight, POOLS } from './terrain';
import { GeoBatch } from './kit';
import { groundObject } from './ground';
import { loftHull, SHIPS } from './ships';
import { faded } from './mats';
import { addGlint } from './glints';
import { decalCell, placeDecal, stencil } from './decals';
import { RAMPS, SEAWALL, PIER } from './city';
import type { CityCtx } from './city';

/**
 * The Floor, dramatised (world builder, final pass). Everything here answers "the sea left":
 *  - three buoyed channels leave the three ramps in long lines of leaning lateral marks (oxide cans to port,
 *    mint cones to starboard). They are the driving guides by day and two rows of lamps to the horizon at night.
 *  - the fishing fleet, still rafted in its two rows where the moorings were; a knot of barges off the Old Port.
 *  - the lido under the Terraces wall: shuttered beach huts, stacked deckchairs, a pedalo graveyard, a row of
 *    chairs still facing the water; a lifeguard tower there, and its twin stranded 550 m out by a brine pool.
 *  - a white liner aground on the horizon at the end of the East Channel.
 *  - anchor lights and a few lit ports on the hulls somebody still lives in.
 * Cost: everything is merged into a handful of meshes (two prop meshes, one lamp mesh, one ridge instancing,
 * the liner hull) and reuses the shared glint and decal draws.
 * Cut in the subtract pass: salt-ridge strandlines (white on white, they never read from the chase camera).
 */

/** Channel centre-lines (x, z), from each ramp out across the Floor. Exported for the minimap / gameplay. */
export const CHANNELS: { name: string; pts: [number, number][] }[] = [
  { name: 'West Channel', pts: [[-188, 150], [-420, 300], [-800, 545]] },
  { name: 'Corvina Channel', pts: [[2, 160], [-28, 600]] },
  { name: 'East Channel', pts: [[292, 150], [385, 520], [560, 1500], [650, 2160]] },
];
/** The liner aground at the end of the East Channel. */
export const LINER = { x: 700, z: 2420, yaw: 0.12, len: 330 };
/** The stranded lifeguard tower. */
export const LIFEGUARD = { x: 118, z: 556 };

const BOX = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const BOXC = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 10).translate(0, 0.5, 0);
const CONE = new THREE.ConeGeometry(0.5, 1, 10).translate(0, 0.5, 0);

const _v = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new THREE.Matrix4();
const Z = new THREE.Vector3(0, 0, 1);

/** Places primitives into a GeoBatch inside a movable local frame (so whole objects can lean and list). */
export class Kit {
  f = new THREE.Matrix4();
  constructor(public b: GeoBatch) {}
  at(x: number, y: number, z: number, yaw = 0, rx = 0, rz = 0) {
    this.f.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, yaw, rz, 'YXZ')), _s.set(1, 1, 1));
    return this;
  }
  put(geo: THREE.BufferGeometry, x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number, yaw = 0, rx = 0, rz = 0) {
    _m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, yaw, rz, 'YXZ')), _s.set(sx, sy, sz));
    this.b.addMatrix(geo, this.f.clone().multiply(_m), color);
  }
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number, yaw = 0, rx = 0, rz = 0) { this.put(BOX, x, y, z, sx, sy, sz, color, yaw, rx, rz); }
  cyl(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number, yaw = 0, rx = 0, rz = 0) { this.put(CYL, x, y, z, sx, sy, sz, color, yaw, rx, rz); }
  cone(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number, yaw = 0, rx = 0, rz = 0) { this.put(CONE, x, y, z, sx, sy, sz, color, yaw, rx, rz); }
  /** A beam between two local points, cross-section w × h. */
  beam(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number, color: number) {
    const d = new THREE.Vector3(bx - ax, by - ay, bz - az);
    const L = d.length();
    _m.compose(_v.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q.setFromUnitVectors(Z, d.normalize()), _s.set(w, h, L));
    this.b.addMatrix(BOXC, this.f.clone().multiply(_m), color);
  }
  /** local → world */
  world(x: number, y: number, z: number) { return new THREE.Vector3(x, y, z).applyMatrix4(this.f); }
}

const inPool = (x: number, z: number, k = 1.12) => POOLS.some((p) => Math.hypot(x - p.x, z - p.z) < p.r * k);

export function buildFloor(ctx: CityCtx) {
  const rnd = mulberry32(0x464c4f52);
  const gY = seabedHeight;
  // one enamel for every painted thing the water left: chalked, chipped, rust running from each edge
  const paintM = weathered({ color: 0xffffff, lines: 0, variation: 0.32, roughness: 0.9, rust: 1, streaks: 0.5, streakColor: 0x6a3a24, dust: 0.65 });
  // one mesh per place, so the camera and the shadow cascades can drop the places they are not looking at
  const near = new GeoBatch(paintM), far = new GeoBatch(paintM), fleetB = new GeoBatch(paintM), lidoB = new GeoBatch(paintM), westB = new GeoBatch(paintM);
  const lampM = weathered({ color: 0xece4d2, lines: 0, variation: 0.05, roughness: 0.35, tide: 0, dust: 0.1, duskGlow: 0xffb866, duskGlowI: 4.5 });
  const lamps = new GeoBatch(lampM, false);
  const K = new Kit(near), KL = new Kit(lamps);
  const IRON = faded(P.ink, 0.3, P.oxide), TIMBER = faded(P.taupe, 0.25, P.ink), BONE = faded(P.bone, 0.15, P.taupe);
  const PASTEL = [faded(P.mint, 0.3), faded(P.apricot, 0.3), faded(P.skyEnamel, 0.25), faded(P.sulfur, 0.45, P.bone), faded(P.salt, 0.1, P.bone)];

  // ------------------------------------------------------------------ the three channels
  {
    const PORT = faded(P.oxide, 0.22, P.taupe), STBD = faded(P.mint, 0.3, P.taupe), WHITE = faded(P.salt, 0.2, P.bone);
    const HALF = 11;
    let n = 0;
    for (const ch of CHANNELS) {
      let carry = 0, run = 0;
      for (let i = 0; i < ch.pts.length - 1; i++) {
        const [ax, az] = ch.pts[i], [bx, bz] = ch.pts[i + 1];
        const L = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / L, dz = (bz - az) / L;
        let d = carry;
        while (d < L) {
          const cx = ax + dx * d, cz = az + dz * d;
          K.b = cz > 640 ? far : ch === CHANNELS[0] ? westB : near;
          for (const side of [-1, 1]) {
            // port hand (cans) on the left going out to sea, starboard (cones) on the right
            const x = cx + side * dz * HALF + (rnd() - 0.5) * 1.6, z = cz - side * dx * HALF + (rnd() - 0.5) * 1.6;
            n++;
            if (inPool(x, z)) continue;
            const g = gY(x, z);
            const yaw = rnd() * Math.PI * 2, lean = 0.05 + rnd() * rnd() * 0.3;
            const col = side < 0 ? PORT : STBD;
            const H = 6.6 + rnd() * 1.4;
            // sinker: a cast block the mark was chained to, now its plinth
            K.at(x, g - 0.45, z, rnd() * 3, (rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.12);
            K.box(0, 0, 0, 1.7, 1.0, 1.7, BONE);
            K.at(x, g + 0.45, z, yaw, 0, lean);
            for (let k = 0; k < 4; k++) K.cyl(0, (H / 4) * k, 0, 0.3, H / 4 + 0.02, 0.3, k % 2 ? WHITE : col);
            K.cyl(0, 0, 0, 0.62, 0.3, 0.62, IRON); // foot flange
            if (side < 0) K.cyl(0, H, 0, 1.15, 1.25, 1.15, col);
            else K.cone(0, H, 0, 1.3, 1.5, 1.3, col);
            KL.f.copy(K.f);
            KL.box(0, H + (side < 0 ? 1.25 : 1.5), 0, 0.26, 0.3, 0.26, 0xffffff);
            // three in four lamps still work
            if (rnd() < 0.76) {
              const w = K.world(0, H + (side < 0 ? 1.4 : 1.65), 0);
              addGlint(w.x, w.y, w.z, 0.34, side < 0 ? 1 : 0.35);
              if (cz < 1100) registerLightPool(x, g + 0.3, z, 15, side < 0 ? 0.95 : 0.7);
            }
            ctx.col(x, g - 0.45, z, 1.1, 3.6, 1.1);
            groundObject(x, z, 2.4, 2.4, yaw, 0.9, n % 2 ? 1 : -1);
          }
          const step = run < 500 ? 55 : run < 1200 ? 85 : 130;
          d += step; run += step;
        }
        carry = d - L;
      }
    }
  }

  // ------------------------------------------------------------------ the fishing fleet, still in its rows
  const hullGeo = (() => {
    const h = loftHull(1, 0.34, 0.2, 0.45);
    const hh = h.hull.toNonIndexed(); hh.deleteAttribute('uv');
    return mergeGeometries([hh, h.transom, h.deck])!;
  })();
  const boat = (x: number, z: number, len: number, yaw: number, roll: number, col: number, mast = true) => {
    const g = gY(x, z);
    K.at(x, g - len * 0.035, z, yaw, roll, 0.02);
    K.put(hullGeo, 0, 0, 0, len, len, len, faded(col, 0.3 + rnd() * 0.25, P.taupe));
    const dk = len * 0.2;
    K.box(-len * 0.16, dk, 0, len * 0.2, len * 0.15, len * 0.19, faded(P.salt, 0.15 + rnd() * 0.2, P.bone)); // wheelhouse
    K.box(-len * 0.16 + len * 0.101, dk + len * 0.07, 0, 0.05, len * 0.05, len * 0.15, P.shadowTeal);
    K.box(-len * 0.16, dk + len * 0.15, 0, len * 0.23, 0.08, len * 0.22, faded(P.oxide, 0.4, P.taupe));
    if (mast) {
      const mh = len * (0.38 + rnd() * 0.2);
      K.box(len * 0.12, dk, 0, 0.14, mh, 0.14, TIMBER);
      K.beam(len * 0.12, dk + mh * 0.82, 0, len * 0.36, dk + mh * 0.3, 0, 0.09, 0.09, TIMBER); // derrick boom
    }
    K.box(len * 0.34, dk, 0, len * 0.05, len * 0.04, len * 0.12, IRON); // winch
    ctx.col(x, g, z, len * 0.86, len * 0.2, len * 0.3, yaw);
    groundObject(x, z, len, len * 0.34, yaw, len * 0.2, roll > 0 ? 1 : -1);
  };
  {
    K.b = fleetB;
    const FLEET = [P.cobalt, P.oxide, P.mint, P.apricot, P.salt, P.cobalt, P.sulfur];
    for (let row = 0; row < 2; row++) for (let k = 0; k < 6; k++) {
      if (row === 1 && k === 3) continue; // one berth empty: somebody got their boat out in time
      const len = 11 + rnd() * 5;
      const x = 168 + k * 19 + (rnd() - 0.5) * 3, z = 306 + row * 21 + (rnd() - 0.5) * 2.5;
      boat(x, z, len, 0.1 + (rnd() - 0.5) * 0.28, 0.26 + rnd() * 0.2, FLEET[(row * 3 + k) % FLEET.length], rnd() < 0.8);
      // each berth's mooring buoy lies off the bow
      const bx = x + len * 0.5 + 3.5, bz = z - 2 + rnd() * 4, bg = gY(bx, bz);
      K.at(bx, bg + 0.3, bz, rnd() * 3, 0, Math.PI / 2 + (rnd() - 0.5) * 0.4);
      K.cyl(0, -0.5, 0, 0.8, 1.0, 0.8, faded(k % 2 ? P.sulfur : P.oxide, 0.35, P.bone));
    }
    // off the Old Port: three dumb barges that grounded on top of each other
    K.b = westB;
    const BARGE = [faded(P.oxide, 0.3, P.taupe), faded(P.shadowTeal, 0.25, P.taupe), faded(P.oxide, 0.45, P.ink)];
    const barges: [number, number, number, number, number, number][] = [[-352, 336, 0.25, 0, 0.03, 0], [-338, 349, 0.62, 2.7, -0.07, 0.11], [-378, 322, -0.3, 0, -0.04, 0]];
    barges.forEach(([x, z, yaw, lift, rx, rz], i) => {
      const g = gY(x, z);
      K.at(x, g - 0.5 + lift, z, yaw, rx, rz);
      K.box(0, 0, 0, 30, 3.0, 8.6, BARGE[i]);
      K.box(0, 3.0, 0, 26, 0.5, 6.4, faded(BARGE[i], 0.3, P.ink)); // hatch coaming
      for (const s of [-1, 1]) { K.box(s * 14.2, 3.0, 2.8, 0.5, 0.7, 0.5, IRON); K.box(s * 14.2, 3.0, -2.8, 0.5, 0.7, 0.5, IRON); }
      K.box(-12.5, 3.5, 0, 3.2, 2.4, 3.6, faded(P.salt, 0.25, P.bone)); // a hut for the bargeman
      ctx.col(x, g - 0.5 + lift, z, 30, 3.2, 8.6, yaw);
      if (lift < 1) groundObject(x, z, 30, 8.6, yaw, 3, 1);
    });
  }

  // ------------------------------------------------------------------ the lido under the Terraces wall
  {
    K.b = lidoB;
    const face = SEAWALL.face;
    // beach huts in a row, their backs to the wall: shuttered, striped, one door hanging open, one hut fallen
    const hut = (x: number, z: number, col: number, yaw: number, fallen = false) => {
      const g = gY(x, z);
      K.at(x, g - 0.1, z, yaw, 0, fallen ? 0.5 : (rnd() - 0.5) * 0.03);
      for (const sx of [-1.4, 1.4]) for (const sz of [-1.1, 1.1]) K.box(sx, 0, sz, 0.18, 0.7, 0.18, TIMBER); // stilts
      K.box(0, 0.6, 0, 3.3, 2.5, 2.8, faded(P.salt, 0.12, P.bone));
      for (const sx of [-1.24, -0.42, 0.42, 1.24]) K.box(sx, 0.6, 1.41, 0.4, 2.5, 0.04, col); // painted boards
      K.box(0, 0.75, 1.44, 0.95, 1.95, 0.05, faded(col, 0.25, P.ink)); // door
      for (const s of [-1, 1]) K.box(s * 0.92, 3.55, 0, 2.2, 0.1, 3.3, faded(P.oxide, 0.35, P.taupe), 0, 0, s * -0.5); // pitched roof
      for (const sz of [-1.36, 1.36]) { K.box(0, 3.1, sz, 3.0, 0.3, 0.08, col); K.box(0, 3.4, sz, 1.9, 0.3, 0.08, col); K.box(0, 3.7, sz, 0.9, 0.26, 0.08, col); } // gables
      K.box(0, 0.45, 2.1, 1.6, 0.14, 1.3, TIMBER); // step
    };
    let k = 0;
    for (let x = 88; x < 141; x += 4.4) {
      if (k === 7) { k++; continue; } // a gap where one was taken for firewood
      hut(x, face + 9.6 + (rnd() - 0.5) * 0.3, PASTEL[k % 4], (rnd() - 0.5) * 0.05, k === 10);
      k++;
    }
    ctx.col(103, gY(103, face + 9.6) - 0.1, face + 9.6, 31, 3.4, 3.0);
    ctx.col(131.5, gY(131.5, face + 9.6) - 0.1, face + 9.6, 16, 3.4, 3.0);
    // deckchairs: stacks of folded frames by the huts, and one row left open, still facing the water
    const CANVAS = [faded(P.cobalt, 0.3), faded(P.oxide, 0.3), faded(P.mint, 0.2), faded(P.sulfur, 0.3, P.bone)];
    for (let s = 0; s < 7; s++) {
      const x = 90 + s * 7.4 + rnd() * 2, z = face + 14.2 + rnd() * 1.6, g = gY(x, z), yaw = (rnd() - 0.5) * 0.5;
      const nst = 5 + Math.floor(rnd() * 7);
      K.at(x, g, z, yaw, 0, 0);
      for (let c = 0; c < nst; c++) {
        K.box((rnd() - 0.5) * 0.1, c * 0.085, (rnd() - 0.5) * 0.1, 1.25, 0.05, 0.6, TIMBER, (rnd() - 0.5) * 0.08);
        K.box((rnd() - 0.5) * 0.1, c * 0.085 + 0.04, 0, 0.8, 0.035, 0.52, CANVAS[(s + c) % 4], (rnd() - 0.5) * 0.08);
      }
    }
    for (let c = 0; c < 6; c++) {
      if (c === 4) continue;
      const x = 98 + c * 2.3, z = face + 27 + Math.sin(c * 1.7) * 0.5, g = gY(x, z);
      K.at(x, g, z, (rnd() - 0.5) * 0.2, 0, c === 2 ? 1.2 : 0); // one blown over
      K.box(0, 0.05, 0.1, 0.58, 0.04, 1.05, CANVAS[c % 4], 0, -0.62); // sling, leaning back from the sea
      K.beam(-0.3, 0, -0.45, -0.3, 0.75, 0.55, 0.04, 0.04, TIMBER); K.beam(0.3, 0, -0.45, 0.3, 0.75, 0.55, 0.04, 0.04, TIMBER);
      K.beam(-0.3, 0, 0.5, -0.3, 0.55, -0.2, 0.04, 0.04, TIMBER); K.beam(0.3, 0, 0.5, 0.3, 0.55, -0.2, 0.04, 0.04, TIMBER);
    }
    // parasols furled and tied, standing where they were planted
    for (let p = 0; p < 5; p++) {
      const x = 96 + p * 4.6 + rnd(), z = face + 25.4 + rnd() * 1.2, g = gY(x, z), lean = (rnd() - 0.5) * 0.24;
      K.at(x, g - 0.3, z, rnd() * 3, 0, lean);
      K.box(0, 0, 0, 0.06, 2.7, 0.06, TIMBER);
      K.cone(0, 1.1, 0, 0.36, 1.65, 0.36, CANVAS[(p + 1) % 4]); // furled canopy, tied at the foot
    }
    // the pedalo graveyard: hauled up for the winter, never launched again
    const pedalo = (x: number, y: number, z: number, yaw: number, rx: number, rz: number, col: number) => {
      K.at(x, y, z, yaw, rx, rz);
      for (const s of [-1, 1]) {
        K.cyl(-1.45, 0.3, s * 0.72, 0.56, 2.9, 0.56, faded(P.salt, 0.18, P.bone), 0, 0, -Math.PI / 2); // floats
        K.cone(1.45, 0.3, s * 0.72, 0.56, 0.7, 0.56, faded(P.salt, 0.18, P.bone), 0, 0, -Math.PI / 2);
      }
      K.box(-0.1, 0.55, 0, 2.3, 0.12, 1.9, col);
      K.box(-0.75, 0.67, 0, 0.12, 0.62, 1.7, col, 0, 0, 0.2); // seat back
      K.box(-0.4, 0.67, 0, 0.6, 0.1, 1.7, faded(col, 0.3, P.bone)); // seat
      K.box(0.6, 0.67, 0, 0.5, 0.42, 0.5, faded(col, 0.2, P.ink)); // paddle housing
    };
    let pi = 0;
    for (let ix = 0; ix < 5; ix++) for (let iz = 0; iz < 3; iz++) {
      const x = 168 + ix * 4.3 + (rnd() - 0.5) * 1.2, z = face + 12 + iz * 3.1 + (rnd() - 0.5) * 0.8, g = gY(x, z);
      pedalo(x, g - 0.08, z, Math.PI / 2 + (rnd() - 0.5) * 0.35, 0, 0, PASTEL[pi++ % 4]);
      // a second and third layer, stacked askew and one upside down
      if ((ix + iz) % 2 === 0) pedalo(x + 0.3, g + 0.72, z + 0.2, Math.PI / 2 + (rnd() - 0.5) * 0.7, (rnd() - 0.5) * 0.3, (ix === 2 ? Math.PI : 0) + (rnd() - 0.5) * 0.2, PASTEL[pi++ % 4]);
      if (ix === 1 && iz === 1) pedalo(x, g + 1.5, z, 0.4, 0.2, -0.15, PASTEL[2]);
    }
    for (let s = 0; s < 4; s++) { const x = 192 + s * 5.5 + rnd() * 2, z = face + 22 + rnd() * 9, g = gY(x, z); pedalo(x, g - 0.2, z, rnd() * 6, (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.25, PASTEL[(s + 1) % 4]); ctx.col(x, g, z, 2.6, 0.3, 2.0); }
    ctx.col(176.5, gY(176, face + 15) - 0.1, face + 15.2, 21, 1.5, 9.5);
    groundObject(176.5, face + 15.2, 23, 10, 0, 1.2, 1);

    // the lido's board on the parapet, readable from the Floor; and the hire board by the pedalos
    const INK = '#' + faded(P.cobalt, 0.15, P.ink).toString(16).padStart(6, '0');
    const board = decalCell(640, 176, (g, W, H) => {
      g.fillStyle = '#e9e2d2'; g.fillRect(0, 0, W, H);
      g.fillStyle = INK; g.fillRect(0, 0, W, 10); g.fillRect(0, H - 10, W, 10);
      stencil(g, 'LIDO', W * 0.5, H * 0.52, H * 0.8, INK, W * 0.9);
      // the paper strip pasted across it one autumn
      g.save(); g.translate(W * 0.5, H * 0.52); g.rotate(-0.045);
      g.fillStyle = '#f4efe2'; g.fillRect(-W * 0.2, -H * 0.13, W * 0.4, H * 0.26);
      stencil(g, 'CLOSED', 0, H * 0.01, H * 0.22, '#a6452a', W * 0.68);
      g.restore();
    }, 0.45);
    {
      const x = 113, y = SEAWALL.top + 1.5, z = face - 0.5;
      K.at(x, SEAWALL.top, z, 0, 0, 0);
      for (const s of [-1, 1]) { K.box(s * 4.2, 0, -0.2, 0.2, 4.4, 0.2, IRON); K.beam(s * 4.2, 2.2, -0.2, s * 4.2, 0.1, -1.9, 0.1, 0.1, IRON); }
      K.box(0, 1.5, 0, 9.4, 2.7, 0.14, faded(P.salt, 0.2, P.bone));
      placeDecal(board, x, y + 1.35, z + 0.085, 9.2, 2.53, 0, true);
      ctx.col(x, SEAWALL.top, z - 0.2, 9.4, 4.4, 0.5);
    }
    const hire = decalCell(300, 220, (g, W, H) => {
      g.fillStyle = '#e9e2d2'; g.fillRect(0, 0, W, H);
      stencil(g, 'PEDALOS', W * 0.5, H * 0.34, H * 0.46, INK, W * 0.88);
      stencil(g, '2.00', W * 0.5, H * 0.74, H * 0.3, INK, W * 0.8, 800);
    }, 0.5);
    {
      const x = 163.5, z = face + 21, g = gY(x, z), yaw = 0.28;
      K.at(x, g - 0.3, z, yaw, -0.06, 0.05);
      for (const s of [-1, 1]) K.box(s * 1.0, 0, 0, 0.1, 2.6, 0.1, TIMBER);
      K.box(0, 1.1, 0, 2.4, 1.7, 0.07, faded(P.salt, 0.2, P.bone));
      const w = K.world(0, 1.95, 0.045);
      placeDecal(hire, w.x, w.y, w.z, 2.3, 1.62, yaw, false, -0.06);
    }
  }

  // ------------------------------------------------------------------ lifeguard towers: one at the lido, its twin stranded far out
  const tower = (x: number, z: number, yaw: number, lit: boolean, lean = 0) => {
    const g = gY(x, z);
    K.at(x, g - 0.3, z, yaw, lean * 0.6, lean);
    const H = 4.6, col = faded(P.sulfur, 0.35, P.bone);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.beam(sx * 2.0, 0, sz * 2.0, sx * 1.35, H, sz * 1.35, 0.2, 0.2, TIMBER);
    for (const s of [-1, 1]) {
      K.beam(s * 1.9, 0.5, -1.9, s * 1.45, H - 0.4, 1.45, 0.09, 0.09, TIMBER); K.beam(s * 1.9, 0.5, 1.9, s * 1.45, H - 0.4, -1.45, 0.09, 0.09, TIMBER);
      K.beam(-1.9, 0.5, s * 1.9, 1.45, H - 0.4, s * 1.45, 0.09, 0.09, TIMBER); K.beam(1.9, 0.5, s * 1.9, -1.45, H - 0.4, s * 1.45, 0.09, 0.09, TIMBER);
    }
    K.box(0, H, 0, 4.2, 0.16, 4.2, TIMBER); // deck
    K.box(0, H + 0.16, -0.5, 2.7, 2.2, 2.4, faded(P.salt, 0.1, P.bone)); // hut
    K.box(0, H + 0.9, 0.72, 1.9, 0.9, 0.05, P.shadowTeal); // watch window
    for (const sx of [-1.05, -0.35, 0.35, 1.05]) K.box(sx, H + 0.16, -1.72, 0.34, 2.2, 0.04, col);
    K.box(0, H + 2.36, -0.3, 3.5, 0.12, 3.6, faded(P.oxide, 0.3, P.taupe), 0, 0.12); // roof, tipped to the sea
    for (const sx of [-2.0, 2.0]) { K.box(sx, H + 0.16, 0.6, 0.07, 1.0, 0.07, TIMBER); K.box(sx, H + 0.16, 2.0, 0.07, 1.0, 0.07, TIMBER); K.box(sx, H + 1.1, 1.3, 0.07, 0.07, 1.5, TIMBER); }
    K.box(0, H + 1.1, 2.0, 4.1, 0.07, 0.07, TIMBER);
    K.beam(0, 0.1, 5.6, 0, H + 0.1, 2.1, 1.1, 0.12, TIMBER); // the ramp down to a sea that is not there
    K.box(1.9, H + 0.16, -1.9, 0.08, 4.6, 0.08, TIMBER); // flag staff
    K.box(1.9 + 0.62, H + 4.0, -1.9, 1.2, 0.7, 0.03, faded(P.sulfur, 0.15)); // the yellow flag: bathe with caution
    K.cyl(-0.9, H + 0.52, 0.71, 0.6, 0.12, 0.6, faded(P.oxide, 0.2), 0, Math.PI / 2); // lifebelt under the window
    if (lit) {
      KL.f.copy(K.f);
      KL.box(1.0, H + 2.0, 0.85, 0.22, 0.3, 0.22, 0xffffff);
      const w = K.world(1.0, H + 2.1, 0.95);
      addGlint(w.x, w.y, w.z, 0.3, 0.2);
      registerLightPool(x, g + 0.3, z + 3, 11, 0.85);
    }
    ctx.col(x, g - 0.3, z, 3.6, H + 2.6, 3.6, yaw);
    groundObject(x, z, 4.6, 4.6, yaw, 1.0, 1);
  };
  K.b = lidoB;
  tower(152 + 14, SEAWALL.face + 40, 0.12, false);
  K.b = far;
  tower(LIFEGUARD.x, LIFEGUARD.z, -0.5, true, 0.07);
  // somebody camps under the far one: a drum fire, two chairs, a boat pulled up as a windbreak
  {
    const x = LIFEGUARD.x + 6.5, z = LIFEGUARD.z + 5, g = gY(x, z);
    K.at(x, g, z);
    K.cyl(0, 0, 0, 0.62, 0.86, 0.62, faded(P.oxide, 0.3, P.ink));
    KL.at(x, g, z); KL.cyl(0, 0.8, 0, 0.5, 0.1, 0.5, 0xffffff);
    addGlint(x, g + 1.0, z, 0.55, 1);
    registerLightPool(x, g + 0.3, z, 13, 1);
    ctx.col(x, g, z, 0.7, 0.9, 0.7);
    boat(x - 9, z + 3, 8, 1.2, 0.5, P.apricot, false);
  }

  // ------------------------------------------------------------------ the liner on the horizon
  {
    const { x, z, yaw, len: L } = LINER;
    const B = L * 0.125, D = L * 0.082;
    const lh = loftHull(L, B, D);
    const hullM = weathered({ color: faded(P.salt, 0.12, P.bone), roughness: 0.85, variation: 0.3, rust: 1, dust: 0.4, streaks: 0.85, streakColor: 0x6a3420, bootTop: D * 0.4, bootColor: faded(P.oxide, 0.15, P.ink) });
    const hn = lh.hull.toNonIndexed(); hn.deleteAttribute('uv');
    const hull = new THREE.Mesh(mergeGeometries([hn, lh.transom, lh.deck])!, hullM);
    const g = gY(x, z);
    hull.position.set(x, g - D * 0.2, z);
    hull.rotation.set(0.075, yaw, 0.012, 'YXZ');
    hull.castShadow = hull.receiveShadow = true;
    ctx.group.add(hull);
    hull.updateMatrixWorld(true);
    K.b = far;
    K.f.copy(hull.matrixWorld);
    KL.f.copy(hull.matrixWorld);
    const WHITE = faded(P.salt, 0.08, P.bone), dk = lh.deckAt(0);
    // a cobalt riband under the sheer, the way the company painted all its ships
    for (const s of [-1, 1]) K.box(-L * 0.02, D * 0.9, s * (B / 2 + 0.05), L * 0.8, D * 0.035, 0.12, faded(P.cobalt, 0.2, P.taupe));
    // superstructure: five decks stepping in and back, window bands, an open promenade
    const tiers = 5, th = 3.5;
    for (let k = 0; k < tiers; k++) {
      const w = L * (0.7 - k * 0.07), bb = B * (0.9 - k * 0.07), y = dk + k * th, xo = -L * 0.03 - k * L * 0.012;
      K.box(xo, y, 0, w, th, bb, WHITE);
      for (const s of [-1, 1]) K.box(xo, y + 1.25, s * (bb / 2 + 0.03), w * 0.95, 1.05, 0.08, P.shadowTeal);
      K.box(xo + w / 2 + 0.04, y + 1.25, 0, 0.08, 1.05, bb * 0.85, P.shadowTeal);
      K.box(xo, y + th, 0, w + 1.2, 0.18, bb + 1.6, faded(P.bone, 0.2, P.taupe)); // deck edge
    }
    const top = dk + tiers * th;
    K.box(L * 0.2, top, 0, L * 0.06, 3.0, B * 0.95, WHITE); // bridge with wings
    K.box(L * 0.2 + L * 0.03 + 0.05, top + 1.2, 0, 0.08, 1.1, B * 0.9, P.shadowTeal);
    // three raked funnels: oxide, a salt band, soot caps. The silhouette you steer for.
    for (let f = 0; f < 3; f++) {
      const fx = L * (0.1 - f * 0.105), fh = L * 0.062, fw = L * 0.036;
      K.cyl(fx, top, 0, fw, fh, fw * 0.8, faded(P.oxide, 0.12, P.taupe), 0, 0, 0.16);
      K.cyl(fx - fh * 0.118, top + fh * 0.72, 0, fw * 1.03, fh * 0.1, fw * 0.83, faded(P.salt, 0.1), 0, 0, 0.16);
      K.cyl(fx - fh * 0.143, top + fh * 0.87, 0, fw * 1.02, fh * 0.14, fw * 0.82, faded(P.ink, 0.2), 0, 0, 0.16);
    }
    // masts fore and aft, and the boats still in their davits (two gone)
    K.box(L * 0.36, lh.deckAt(L * 0.36), 0, 0.7, L * 0.13, 0.7, faded(P.sulfur, 0.5, P.bone), 0, 0, 0.1);
    K.box(-L * 0.34, lh.deckAt(-L * 0.34), 0, 0.7, L * 0.11, 0.7, faded(P.sulfur, 0.5, P.bone), 0, 0, 0.1);
    for (const s of [-1, 1]) for (let b = 0; b < 9; b++) {
      if ((b === 3 && s > 0) || (b === 6 && s < 0)) continue;
      K.box(-L * 0.2 + b * L * 0.048, dk + 3 * th + 0.6, s * (B * 0.36), L * 0.034, 1.5, 2.4, faded(P.apricot, 0.3, P.bone));
    }
    // the few lit ports of whoever stayed aboard, and her anchor lights
    for (const [lx, ly] of [[-L * 0.21, dk + 1.6], [-L * 0.2, dk + 1.6], [-L * 0.06, dk + th + 1.6], [L * 0.11, dk + 2 * th + 1.6], [L * 0.2, top + 1.6]] as [number, number][]) {
      const w = K.world(lx, ly, -B * 0.5);
      addGlint(w.x, w.y, w.z, 1.0, 0.25);
    }
    for (const [lx, ly] of [[L * 0.36, lh.deckAt(L * 0.36) + L * 0.13], [-L * 0.34, lh.deckAt(-L * 0.34) + L * 0.11]]) {
      const w = K.world(lx, ly + 0.4, 0);
      addGlint(w.x, w.y, w.z, 1.3, 0);
    }
    ctx.colliders.push({ cx: x, cy: g + D * 0.4, cz: z, hx: L * 0.47, hy: D * 0.75, hz: B * 0.47, rotY: yaw });
    groundObject(x, z, L, B, yaw, D, 1);
  }

  // ------------------------------------------------------------------ anchor lights on the stranded ships
  SHIPS.forEach((s, i) => {
    const L = s.len, D = L * (s.kind === 'trawler' ? 0.12 : 0.1), g = gY(s.x, s.z);
    const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
    const along = (d: number, up: number, off = 0) => [s.x + c * d + sn * off, g + up, s.z - sn * d + c * off] as const;
    // masthead light forward, a lower one aft (the rule for a vessel at anchor, kept out of habit)
    const [fx, fy, fz] = along(L * 0.4, D * 0.95 + L * 0.12);
    addGlint(fx, fy, fz, 0.7, 0);
    if (L > 60) { const [ax, ay, az] = along(-L * 0.36, D + L * 0.13); addGlint(ax, ay, az, 0.6, 0.15); }
    // a lit port or two, and a pool of lamplight on the salt by the gangway, on the hulls people live in
    if (i === 0 || i === 4 || i === 5 || i === 7) {
      const side = c > 0 ? -1 : 1; // the side that looks back at the city
      const B = L * (s.kind === 'trawler' ? 0.2 : 0.15);
      for (const d of [-0.3, -0.26, 0.05]) { const [px, py, pz] = along(L * d, D * 0.78, side * B * 0.53); addGlint(px, py, pz, 0.45, 0.3); }
      const [lx, , lz] = along(-L * 0.28, 0, side * (B * 0.5 + 5));
      registerLightPool(lx, gY(lx, lz) + 0.3, lz, Math.min(16, 6 + L * 0.08), 0.8);
    }
  });

  // ------------------------------------------------------------------ gate numerals and depth scales on the sea wall
  {
    const face = SEAWALL.face;
    const SALT = '#efe9dc', GROUND = '#' + faded(P.cobalt, 0.3, P.taupe).toString(16).padStart(6, '0');
    const TOP = WORLD.tide, BOT = -6.4, hM = TOP - BOT;
    // a depth scale beside each ramp, zero at the old waterline
    const scale = decalCell(96, hM * 92, (g, W, H) => {
      g.fillStyle = SALT;
      g.fillRect(W * 0.1, 0, W * 0.12, H);
      for (let m = 0; m <= 5; m++) {
        const y = (m / hM) * H;
        g.fillRect(W * 0.1, Math.max(0, y - 3), W * 0.6, 6);
        if (m > 0) stencil(g, String(m), W * 0.62, y - H * 0.05, H * 0.07, SALT, W * 0.6, 800);
        if (m < 5) g.fillRect(W * 0.1, y + (0.5 / hM) * H - 2, W * 0.34, 4);
      }
    }, 0.5);
    RAMPS.forEach((r, i) => {
      // the gate's number on both pylons, hull-number size: the way home, read from far out on the Floor
      const num = decalCell(150, 400, (g, W, H) => {
        g.fillStyle = GROUND; g.fillRect(0, 0, W, H);
        stencil(g, String(i + 1), W * 0.5, H * 0.53, H * 0.9, SALT, W * 0.8);
      }, 0.35);
      for (const s of [-1, 1]) {
        placeDecal(num, r.x + s * (r.width / 2 + 2.4), SEAWALL.top + 3.5, face + 0.03, 1.8, 4.8, 0, true);
        placeDecal(scale, r.x + s * (r.width / 2 + 1.3), (TOP + BOT) / 2, face + 0.07, 1.0, hM, 0);
      }
    });
  }

  // the pier end gets one working lamp out of habit: a tungsten point over the place where the deck gives up
  addGlint(PIER.x - 2.4, SEAWALL.top - 0.9, SEAWALL.face + PIER.len - 16, 0.4, 0.1);

  for (const b of [near, far, fleetB, lidoB, westB, lamps]) {
    const mesh = b.build();
    mesh.frustumCulled = true;
    ctx.group.add(mesh);
  }
}
