import * as THREE from 'three';
import { mulberry32 } from '../core/rng';
import { P } from '../core/palette';
import { weathered } from '../render/weathered';
import { registerLightPool } from '../render/lightPools';
import { GeoBatch } from './kit';
import { faded } from './mats';
import { addGlint } from './glints';
import { decalCell, placeDecal, stencil } from './decals';
import { Kit } from './floor';
import type { CityCtx } from './city';

/**
 * One silhouette per district, readable from the Floor and down the avenues:
 *  - Mikro: the Tide Clock, a twin-blade concrete campanile closing the tram avenue's north end. Its faces
 *    stopped at the hour the water went out; at night they are the town's second moon.
 *  - Old Port: the fish combine west of the sheds. A banded stack, four silos, a headhouse with the works' name.
 *  - the Terraces: the Wheel at the east end of the Corniche, shut with the lido, a few bulbs still alive.
 * (The Corniche keeps its lighthouse; the Floor has the liner.) Everything is merged: two draw calls.
 */
export const TIDE_CLOCK = { x: 4, z: -794, h: 112 };
export const COMBINE = { x: -440, z: -92 };
export const WHEEL = { x: 452, z: -74, r: 26 };

const CYL24 = new THREE.CylinderGeometry(0.5, 0.5, 1, 24).translate(0, 0.5, 0);
const FRUST = new THREE.CylinderGeometry(0.44, 0.5, 1, 18).translate(0, 0.5, 0);
const CONE24 = new THREE.ConeGeometry(0.5, 1, 24).translate(0, 0.5, 0);
const RIM = new THREE.TorusGeometry(1, 0.008, 5, 44);

export function buildSkyline(ctx: CityCtx) {
  const rnd = mulberry32(0x534b594c);
  const concM = weathered({ color: 0xffffff, lines: 0.6, variation: 0.2, roughness: 0.92, rust: 0.7, streaks: 0.4, streakColor: 0x7a6a58, dust: 0.5, panels: 7 });
  const faceM = weathered({ color: 0xf1ece1, lines: 0, variation: 0.06, roughness: 0.7, tide: 0, dust: 0.15, duskGlow: 0xffd9a8, duskGlowI: 0.7 });
  // one mesh per landmark: they stand a kilometre apart, so each can be culled on its own
  const clockB = new GeoBatch(concM), combineB = new GeoBatch(concM), wheelB = new GeoBatch(concM), face = new GeoBatch(faceM, false);
  const K = new Kit(clockB), KF = new Kit(face);
  const IRON = faded(P.ink, 0.3, P.taupe), INK = faded(P.ink, 0.1, P.taupe);
  const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');

  // ------------------------------------------------------------------ Mikro: the Tide Clock
  {
    const { x, z, h } = TIDE_CLOCK;
    const BL = h - 16; // blade height
    K.at(x, 0, z);
    K.box(0, 0, 0, 30, 0.5, 22, faded(P.bone, 0.2, P.taupe)); // plinth
    K.box(0, 0.5, 0, 24, 0.4, 16, faded(P.salt, 0.1, P.bone));
    for (const s of [-1, 1]) {
      K.box(s * 4.6, 0.9, 0, 3.0, BL, 9.0, P.bone);
      K.box(s * 4.6, 0.9, 4.52, 1.0, BL * 0.72, 0.1, faded(P.cobalt, 0.3, P.bone)); // a cobalt tile ribbon up each blade
      ctx.col(x + s * 4.6, 0, z, 3.0, BL, 9.0);
    }
    for (let y = 14; y < BL - 6; y += 15) K.box(0, y, 0, 6.2, 1.3, 3.2, faded(P.bone, 0.25, P.taupe)); // ties
    K.box(0, BL - 1.2, 0, 13.6, 2.1, 9.6, faded(P.bone, 0.15, P.taupe)); // yoke under the drum
    // the drum: a concrete ring with a pale face on both sides
    const cy = BL + 0.9 + 8.2, R = 8.2;
    K.put(CYL24, 0, cy, -1.6, R * 2, 3.2, R * 2, P.bone, 0, Math.PI / 2);
    for (const s of [-1, 1]) {
      KF.at(x, 0, z, s > 0 ? 0 : Math.PI);
      KF.put(CYL24, 0, cy, 1.6, R * 2 - 1.5, 0.12, R * 2 - 1.5, 0xffffff, 0, Math.PI / 2);
      K.at(x, 0, z, s > 0 ? 0 : Math.PI);
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2, r0 = R - 2.2;
        K.box(Math.sin(a) * r0, cy + Math.cos(a) * r0, 1.74, k % 3 ? 0.3 : 0.55, k % 3 ? 1.0 : 1.5, 0.08, INK, 0, 0, -a);
      }
      // stopped at 4.47: the hour of the last tide table anyone printed
      K.box(0, cy, 1.76, 0.62, 4.0, 0.1, INK, 0, 0, -(4.78 / 12) * Math.PI * 2);
      K.box(0, cy, 1.8, 0.4, 6.1, 0.1, INK, 0, 0, -(47 / 60) * Math.PI * 2);
      K.put(CYL24, 0, cy, 1.74, 1.1, 0.2, 1.1, INK, 0, Math.PI / 2);
    }
    K.at(x, 0, z);
    for (const s of [-1, 1]) { K.box(s * 4.6, cy + R - 0.2, 0, 0.18, 2.6, 0.18, IRON); addGlint(x + s * 4.6, cy + R + 2.6, z, 0.7, 1); }
    registerLightPool(x, 0.95, z + 13, 15, 0.9);
    registerLightPool(x, 0.95, z - 13, 15, 0.9);
    ctx.col(x, 0, z, 30, 0.9, 22);
  }

  // ------------------------------------------------------------------ Old Port: the fish combine
  {
    const { x, z } = COMBINE;
    K.b = combineB;
    const BRICK = faded(P.apricot, 0.45, P.taupe), OX = faded(P.oxide, 0.15, P.taupe), WHITE = faded(P.salt, 0.12, P.bone);
    // silos in a row, broadside to the Floor
    K.at(x, 0, z);
    for (let k = 0; k < 4; k++) {
      const sx = -16.5 + k * 11;
      K.put(CYL24, sx, 0, 0, 10.4, 30, 10.4, k === 2 ? faded(P.bone, 0.25, P.taupe) : P.bone);
      K.put(CONE24, sx, 30, 0, 10.6, 2.6, 10.6, faded(P.bone, 0.3, P.taupe));
      K.put(CYL24, sx, 11.2, 0, 10.5, 0.5, 10.5, faded(P.mint, 0.35, P.taupe)); // the works' colour, one band
    }
    K.box(0, 32.4, 0, 46, 4.6, 5.2, WHITE); // headhouse gallery over the bins
    K.box(0, 37.0, 0, 46.8, 0.3, 6.0, faded(P.oxide, 0.4, P.taupe));
    for (let k = -5; k <= 5; k++) K.box(k * 4, 33.0, 2.62, 1.6, 1.3, 0.06, P.shadowTeal);
    K.box(-26.5, 0, 0, 6.5, 44, 6.5, faded(P.bone, 0.12, P.taupe)); // elevator leg
    K.box(-26.5, 44, 0, 7.3, 0.35, 7.3, faded(P.oxide, 0.4, P.taupe));
    K.beam(-26.5, 40, 3.5, -26.5, 6.5, 56, 2.4, 2.6, faded(P.mint, 0.4, P.taupe)); // conveyor gallery down to the loading hopper
    for (const d of [0.33, 0.66]) K.box(-26.5, 0, 3.5 + d * 52.5, 0.5, 40 - d * 33.5 - 1.2, 0.5, IRON);
    K.box(-26.5, 0, 57.5, 5.5, 8.5, 5.5, faded(P.bone, 0.2, P.taupe));
    ctx.col(x - 26.5, 0, z + 57.5, 5.5, 8.5, 5.5);
    ctx.col(x, 0, z, 44, 30, 10.4); ctx.col(x - 26.5, 0, z, 6.5, 44, 6.5);
    // boiler house and the stack behind
    K.box(14, 0, -30, 30, 11, 16, BRICK);
    K.box(14, 11, -30, 31, 0.5, 17, faded(P.bone, 0.3, P.taupe));
    for (let k = -3; k <= 3; k++) K.box(14 + k * 4, 2.4, -21.96, 1.7, 6.4, 0.08, P.shadowTeal);
    ctx.col(x + 14, 0, z - 30, 30, 11, 16);
    const sx = -12, sz = -34;
    let y = 0, d = 8.4;
    for (let k = 0; k < 8; k++) {
      const hh = 9.5;
      K.put(FRUST, sx, y, sz, d, hh, d, k >= 6 ? (k % 2 ? OX : WHITE) : k === 5 ? OX : BRICK);
      y += hh; d *= 0.88;
    }
    K.put(CYL24, sx, y, sz, d * 1.12, 0.8, d * 1.12, faded(P.ink, 0.25, P.taupe));
    K.beam(sx, 7, sz, 4, 7, -30, 2.0, 2.0, faded(P.ink, 0.4, P.taupe)); // flue
    ctx.col(x + sx, 0, z + sz, 8, 76, 8);
    for (const a of [0, 2.1, 4.2]) addGlint(x + sx + Math.cos(a) * 2, y + 0.6, z + sz + Math.sin(a) * 2, 0.6, 1);
    addGlint(x - 26.5, 45.2, z, 0.5, 1);
    registerLightPool(x - 5, 0.06, z + 12, 16, 0.9);
    // the name along the gallery, seaward side
    const name = decalCell(900, 62, (g, W, H) => {
      stencil(g, 'FISH COMBINE 2', W * 0.5, H * 0.54, H * 0.86, hex(faded(P.cobalt, 0.1, P.ink)), W * 0.97);
    }, 0.55);
    placeDecal(name, x, 35.75, z + 2.67, 34, 2.3, 0);
  }

  // ------------------------------------------------------------------ the Terraces: the Wheel
  {
    const { x, z, r: R } = WHEEL;
    K.b = wheelB;
    const yaw = -0.69, hub = R + 5;
    const FRAME = faded(P.skyEnamel, 0.35, P.bone), CAB = [faded(P.apricot, 0.25), faded(P.mint, 0.25), faded(P.sulfur, 0.4, P.bone), faded(P.skyEnamel, 0.15), faded(P.salt, 0.1, P.bone)];
    K.at(x, 0.1, z, yaw);
    K.box(0, 0, 0, 34, 0.5, 12, faded(P.bone, 0.25, P.taupe)); // boarding platform
    for (const sz of [-1, 1]) {
      for (const sx of [-1, 1]) {
        K.beam(sx * 14, 0.4, sz * 4.2, 0, hub, sz * 2.3, 0.8, 0.8, FRAME);
        const f = K.world(sx * 13.4, 0, sz * 4.1);
        ctx.col(f.x, 0, f.z, 2.0, 5, 2.0, yaw);
      }
      K.beam(-9.6, hub * 0.3, sz * 3.6, 9.6, hub * 0.3, sz * 3.6, 0.3, 0.3, FRAME);
      K.put(RIM, 0, hub, sz * 1.5, R, R, R * 3.2, FRAME);
      K.put(RIM, 0, hub, sz * 1.5, R * 0.62, R * 0.62, R * 3.2, FRAME);
    }
    K.put(CYL24, 0, hub, -3.0, 2.6, 6.0, 2.6, faded(P.oxide, 0.25, P.taupe), 0, Math.PI / 2);
    const N = 18;
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2 + 0.11, cx = Math.sin(a) * R, cy = hub + Math.cos(a) * R;
      for (const sz of [-1.5, 1.5]) K.beam(0, hub, sz, cx, cy, sz, 0.12, 0.12, FRAME);
      K.beam(cx, cy, -1.5, cx, cy, 1.5, 0.16, 0.16, FRAME);
      // three cars are gone; one hangs by a single arm
      if (k === 4 || k === 11 || k === 12) continue;
      const tilt = k === 7 ? 0.55 : 0;
      const kf = K.f.clone();
      K.f.multiply(new THREE.Matrix4().compose(new THREE.Vector3(cx, cy, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, tilt)), new THREE.Vector3(1, 1, 1)));
      for (const sz of [-0.95, 0.95]) K.box(0, -1.5, sz, 0.07, 1.5, 0.07, IRON);
      K.box(0, -1.62, 0, 2.3, 0.14, 2.2, faded(CAB[k % 5], 0.2, P.taupe));
      K.box(0, -3.5, 0, 2.0, 1.0, 1.9, CAB[k % 5]);
      for (const sx of [-0.95, 0.95]) for (const sz of [-0.9, 0.9]) K.box(sx, -2.5, sz, 0.07, 0.9, 0.07, IRON);
      K.f.copy(kf);
      if (rnd() < 0.42) { const w = K.world(cx, cy, 1.75); addGlint(w.x, w.y, w.z, 0.4, 0.3); }
    }
    { const w = K.world(0, hub, 3.2); addGlint(w.x, w.y, w.z, 0.5, 0.4); }
    // the pay booth, shuttered, and what its board still promises
    K.box(-19.5, 0.5, 5.2, 3.2, 2.9, 2.6, faded(P.apricot, 0.3, P.bone));
    K.box(-19.5, 3.4, 5.2, 3.9, 0.16, 3.3, faded(P.oxide, 0.35, P.taupe));
    K.box(-19.5, 1.5, 6.52, 2.2, 1.3, 0.06, faded(P.oxide, 0.4, P.taupe)); // roller shutter
    for (const sx of [-1, 1]) K.box(-19.5 + sx * 3.6, 0.5, 6.4, 0.14, 5.3, 0.14, IRON);
    K.box(-19.5, 4.2, 6.4, 7.6, 1.7, 0.1, faded(P.salt, 0.15, P.bone));
    const board = decalCell(660, 150, (g, W, H) => {
      const ink = hex(faded(P.oxide, 0.1, P.ink));
      stencil(g, 'THE WHEEL', W * 0.5, H * 0.54, H * 0.84, ink, W * 0.9);
    }, 0.5);
    { const w = K.world(-19.5, 5.05, 6.46); placeDecal(board, w.x, w.y, w.z, 7.4, 1.6, yaw, true); }
    { const w = K.world(-19.5, 0, 5.2); ctx.col(w.x, 0, w.z, 3.2, 3.4, 2.6, yaw); registerLightPool(w.x + 2, 0.2, w.z + 5, 9, 0.8); }
  }

  for (const b of [clockB, combineB, wheelB, face]) ctx.group.add(b.build());
}
