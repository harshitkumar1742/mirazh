import * as THREE from 'three';
import { P } from '../core/palette';
import { BoxBatch, buildChunked, registerCull } from './kit';
import { mats, faded } from './mats';
import type { Building, CityCtx } from './city';
import { makeSign } from './signs';

/**
 * Architectural dressing for every building the layout placed. Real geometry where the light can find it
 * (fins, ledges, balconies, pergolas, colonnades), instanced per material so the whole city costs a few
 * dozen draw calls. All box-derived: "simple geometry that looks chosen".
 */

const SCHEME = [P.mint, P.apricot, P.skyEnamel, P.bone];
/** cool counter-hues against the tan: one painted surface per block */
const COOL = [faded(P.mint, 0.2, P.bone), faded(P.skyEnamel, 0.1, P.bone), faded(P.oxide, 0.35, P.taupe), faded(P.cobalt, 0.5, P.bone)];
const CLOTH = [P.salt, P.salt, P.mint, P.apricot, P.cobalt, P.sulfur, P.skyEnamel, P.bone];

/** unit saw-tooth roof light: x −0.5..0.5, rising to the vertical face at +x; base y=0; z −0.5..0.5 */
function sawGeo() {
  const s = new THREE.Shape();
  s.moveTo(-0.5, 0); s.lineTo(0.5, 0); s.lineTo(0.5, 1); s.lineTo(-0.5, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
  g.translate(0, 0, -0.5);
  return g;
}
/** shallow dish, facing +z, unit diameter */
function dishGeo() {
  const g = new THREE.SphereGeometry(0.5, 14, 6, 0, Math.PI * 2, 0, 0.55);
  g.rotateX(Math.PI / 2);
  return g;
}
const CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 18).translate(0, 0.5, 0);

export interface Batches {
  slab: BoxBatch; panel: BoxBatch; slabBrick: BoxBatch; panelGrey: BoxBatch; terrace: BoxBatch; concrete: BoxBatch; paint: BoxBatch; glass: BoxBatch;
  steel: BoxBatch; cloth: BoxBatch; dish: BoxBatch; tank: BoxBatch; shed: BoxBatch; saw: BoxBatch;
}

/** Local frame for a building with a long axis: a = along, c = across. */
function frame(b: Building) {
  const ax = b.along === 'x';
  return {
    L: ax ? b.w : b.d,
    T: ax ? b.d : b.w,
    /** world position for local (a, c) */
    wx: (a: number, c: number) => b.x + (ax ? a : c),
    wz: (a: number, c: number) => b.z + (ax ? c : a),
    /** add a box in local coordinates (sizes along a, y, c) */
    add(batch: BoxBatch, a: number, y: number, c: number, sa: number, sy: number, sc: number, color?: number) {
      if (ax) batch.add(b.x + a, y, b.z + c, sa, sy, sc, 0, color);
      else batch.add(b.x + c, y, b.z + a, sc, sy, sa, 0, color);
    },
    /** world grid coordinate along the long axis for local a */
    world: (a: number) => (ax ? b.x : b.z) + a,
    local: (w: number) => w - (ax ? b.x : b.z),
  };
}

let CTX: CityCtx | null = null;
export function dressBuildings(ctx: CityCtx) {
  CTX = ctx;
  const M = mats();
  const B: Batches = {
    slab: new BoxBatch(M.slab),
    panel: new BoxBatch(M.panel),
    slabBrick: new BoxBatch(M.slabBrick),
    panelGrey: new BoxBatch(M.panelGrey),
    terrace: new BoxBatch(M.terrace),
    concrete: new BoxBatch(M.concrete),
    paint: new BoxBatch(M.paint),
    glass: new BoxBatch(M.glass),
    steel: new BoxBatch(M.steel),
    cloth: new BoxBatch(M.cloth),
    dish: new BoxBatch(M.paint, true, dishGeo()),
    tank: new BoxBatch(M.steel, true, CYL),
    shed: new BoxBatch(M.shed),
    saw: new BoxBatch(M.shed, true, sawGeo()),
  };
  for (const b of ctx.buildings) {
    if (b.kind === 'slab') slab(b, B, ctx.rnd);
    else if (b.kind === 'bar') bar(b, B, ctx.rnd);
    else if (b.kind === 'terrace') terrace(b, B, ctx.rnd);
    else if (b.kind === 'shed') shed(b, B, ctx.rnd, ctx);
    else if (b.kind === 'saucer') saucer(b, B, ctx);
  }
  // building bodies stay whole; detail is chunked so frustum and distance culling can drop it
  const RULE: Partial<Record<keyof Batches, [number, boolean]>> = {
    concrete: [600, true], paint: [380, true], glass: [500, false], steel: [280, false], cloth: [200, false],
    dish: [200, false], tank: [500, true],
  };
  for (const k of Object.keys(B) as (keyof Batches)[]) {
    if (!B[k].count) continue;
    const r = RULE[k];
    if (r) { B[k].cast = r[1]; ctx.group.add(buildChunked(B[k], 256, r[0])); } else ctx.group.add(B[k].build());
  }
}

// ------------------------------------------------------------------------------------------------
function roofRim(f: ReturnType<typeof frame>, B: Batches, h: number, inset = 0) {
  const L = f.L - inset * 2, T = f.T - inset * 2, t = 0.35, rh = 0.9;
  f.add(B.concrete, 0, h, T / 2 - t / 2, L, rh, t, P.bone);
  f.add(B.concrete, 0, h, -T / 2 + t / 2, L, rh, t, P.bone);
  f.add(B.concrete, L / 2 - t / 2, h, 0, t, rh, T - 2 * t, P.bone);
  f.add(B.concrete, -L / 2 + t / 2, h, 0, t, rh, T - 2 * t, P.bone);
  // coping: a thin projecting cap reads as a crisp line at distance
  f.add(B.concrete, 0, h + rh, T / 2 - t / 2, L + 0.3, 0.12, t + 0.3, P.salt);
  f.add(B.concrete, 0, h + rh, -T / 2 + t / 2, L + 0.3, 0.12, t + 0.3, P.salt);
}

function antenna(f: ReturnType<typeof frame>, B: Batches, a: number, c: number, y: number, hgt: number) {
  f.add(B.steel, a, y, c, 0.12, hgt, 0.12, P.taupe);
  for (let k = 0; k < 3; k++) f.add(B.steel, a, y + hgt - 0.6 - k * 0.9, c, 2.2 - k * 0.5, 0.05, 0.05, P.taupe);
}

// ------------------------------------------------------------------------------------------------
/** Slab tower: podium arcade, facade system (fins / strip balconies / loggias), stair core, roof plant. */
function slab(b: Building, B: Batches, rnd: () => number) {
  const f = frame(b);
  const { L, T } = f;
  const pod = b.podium ?? 4;
  const h = b.h;
  // main body above the podium (carries the procedural window facade)
  // a second material family: some towers are white silicate brick
  const brick = !b.mural && Math.abs(Math.sin(b.x * 0.71 + b.z * 0.37)) < 0.45;
  f.add(brick ? B.slabBrick : B.slab, 0, pod, 0, L, h - pod, T);
  // podium: recessed glass shopfronts behind a ring of columns
  f.add(B.glass, 0, 0, 0, L - 3, pod, T - 3);
  // each block owns one cool painted surface: the shop fascia, the awnings, the shop doors
  const cool = COOL[Math.floor(Math.abs(Math.sin(b.x * 0.13 + b.z * 0.29)) * COOL.length) % COOL.length];
  f.add(B.paint, 0, pod - 0.6, 0, L - 2.6, 0.6, T - 2.6, cool); // shop fascia band
  // shop awnings on the long faces: striped canvas over each 6 m bay, a few rolled up
  for (const s of [-1, 1]) for (let a = -L / 2 + 3.5; a < L / 2 - 3; a += 6) {
    if (rnd() < 0.3) continue;
    for (let k = 0; k < 3; k++) {
      const [ax, az] = [f.wx(a - 1.6 + k * 1.6 + 0.8, s * ((T - 3) / 2 + 0.9)), f.wz(a - 1.6 + k * 1.6 + 0.8, s * ((T - 3) / 2 + 0.9))];
      B.cloth.add(ax, pod - 1.0, az, b.along === 'x' ? 1.6 : 1.7, 0.04, b.along === 'x' ? 1.7 : 1.6, 0, k % 2 ? P.salt : faded(cool, 0.1), b.along === 'x' ? s * 0.38 : 0, b.along === 'x' ? 0 : -s * 0.38);
    }
  }
  for (let a = -L / 2 + 0.5; a <= L / 2 - 0.4; a += 6) {
    for (const s of [-1, 1]) f.add(B.concrete, a, 0, s * (T / 2 - 0.45), 0.8, pod, 0.8, P.bone);
  }
  for (const s of [-1, 1]) f.add(B.concrete, L / 2 - 0.45, 0, s * (T / 2 - 4.5), 0.8, pod, 0.8, P.bone);
  for (const s of [-1, 1]) f.add(B.concrete, -L / 2 + 0.45, 0, s * (T / 2 - 4.5), 0.8, pod, 0.8, P.bone);
  // shopfront mullions on the long glass faces
  for (let a = -L / 2 + 2.5; a < L / 2 - 2; a += 2) for (const s of [-1, 1]) f.add(B.steel, a, 0, s * ((T - 3) / 2 + 0.04), 0.08, pod - 0.6, 0.08, P.taupe);

  // stair core on the back (−c) face near one end
  const coreA = (L / 2 - 7) * (b.mural?.end === 1 ? -1 : 1);
  const coreW = 5, coreD = 3.2;
  f.add(B.concrete, coreA, 0, -T / 2 - coreD / 2, coreW, h + 3.2, coreD, P.bone);
  f.add(B.glass, coreA, 3, -T / 2 - coreD - 0.03, 0.9, h - 5, 0.1);
  f.add(B.concrete, coreA, h + 3.2, -T / 2 - coreD / 2, coreW + 0.4, 0.2, coreD + 0.4, P.salt);

  // facade system on both long faces
  const v = b.variant ?? 0;
  const floors = Math.round((h - pod) / 3);
  const a0 = -L / 2, a1 = L / 2;
  const nearCore = (a: number, s: number) => s < 0 && Math.abs(a - coreA) < coreW / 2 + 0.6;
  for (const s of [-1, 1]) {
    const face = s * T / 2;
    if (v === 0) {
      // egg-crate: a fin on every 3 m world grid line + a ledge at every floor
      const p = 0.7;
      const first = Math.ceil((f.world(a0) + 0.6) / 3) * 3;
      for (let w = first; w <= f.world(a1) - 0.6; w += 3) {
        const a = f.local(w);
        if (nearCore(a, s)) continue;
        f.add(B.concrete, a, pod, face + s * p / 2, 0.24, h - pod, p, P.bone);
      }
      for (let n = 1; n < floors; n++) for (let w = first; w < f.world(a1) - 3; w += 3) {
        if (rnd() > 0.1) continue;
        const a = f.local(w) + 1.5 + (rnd() - 0.5) * 0.8;
        if (nearCore(a, s)) continue;
        f.add(B.paint, a, pod + n * 3 + 0.15, face + s * 0.26, 0.75, 0.5, 0.42, faded(P.salt, rnd() * 0.3, P.bone));
      }
      for (let n = 0; n <= floors; n++) {
        const y = pod + n * 3 - (n === floors ? 0 : 0.12);
        if (n === floors) continue;
        // split around the stair core on the back face
        if (s < 0) {
          const l1 = coreA - coreW / 2 - a0, l2 = a1 - (coreA + coreW / 2);
          if (l1 > 0.5) f.add(B.concrete, a0 + l1 / 2, y, face + s * p / 2, l1, 0.24, p, P.bone);
          if (l2 > 0.5) f.add(B.concrete, a1 - l2 / 2, y, face + s * p / 2, l2, 0.24, p, P.bone);
        } else f.add(B.concrete, 0, y, face + s * p / 2, L, 0.24, p, P.bone);
      }
    } else if (v === 1) {
      // strip balconies: continuous slab + solid parapet every floor, dividers every 6 m
      const p = 1.5;
      const tint = SCHEME[Math.floor(rnd() * 4)];
      for (let n = 1; n < floors; n++) {
        const y = pod + n * 3;
        const segs: [number, number][] = s < 0 ? [[a0, coreA - coreW / 2], [coreA + coreW / 2, a1]] : [[a0, a1]];
        for (const [sa, sb] of segs) {
          const len = sb - sa;
          if (len < 1) continue;
          const mid = (sa + sb) / 2;
          f.add(B.concrete, mid, y - 0.2, face + s * p / 2, len, 0.2, p, P.bone);
          f.add(B.paint, mid, y, face + s * (p - 0.05), len, 1.05, 0.1, faded(tint, 0.15 + rnd() * 0.1));
          // laundry strung along some balconies
          if (rnd() < 0.18) laundry(B, rnd, f, mid - len * 0.2, mid + len * 0.2, y + 2.0, face + s * (p * 0.5));
        }
      }
      for (let w = Math.ceil((f.world(a0) + 1) / 6) * 6; w < f.world(a1) - 1; w += 6) {
        const a = f.local(w);
        if (nearCore(a, s)) continue;
        f.add(B.concrete, a, pod + 3, face + s * p / 2, 0.16, h - pod - 3, p, P.bone);
      }
    } else {
      // deep loggias: piers every 6 m and slabs every floor, 1.8 m deep; some glazed in
      const p = 1.8;
      const first = Math.ceil((f.world(a0) + 0.3) / 6) * 6;
      for (let w = first; w <= f.world(a1) - 0.3; w += 6) {
        const a = f.local(w);
        if (nearCore(a, s)) continue;
        f.add(B.concrete, a, pod, face + s * p / 2, 0.5, h - pod, p, P.bone);
      }
      for (let n = 1; n < floors; n++) {
        const y = pod + n * 3;
        const segs: [number, number][] = s < 0 ? [[a0, coreA - coreW / 2], [coreA + coreW / 2, a1]] : [[a0, a1]];
        for (const [sa, sb] of segs) if (sb - sa > 1) f.add(B.concrete, (sa + sb) / 2, y - 0.25, face + s * p / 2, sb - sa, 0.25, p, P.bone);
        for (let w = first; w < f.world(a1) - 6; w += 6) {
          const a = f.local(w) + 3;
          if (nearCore(a, s) || nearCore(a - 3, s) || nearCore(a + 3, s)) continue;
          const r = rnd();
          if (r < 0.22) {
            f.add(B.glass, a, y + 0.9, face + s * (p - 0.1), 5.4, 1.85, 0.06);
            f.add(B.paint, a, y, face + s * (p - 0.1), 5.5, 0.9, 0.08, faded(P.skyEnamel, 0.3));
          } else {
            f.add(B.steel, a, y + 1.0, face + s * (p - 0.05), 5.5, 0.06, 0.06, P.taupe);
            if (r < 0.4) laundry(B, rnd, f, a - 2, a + 2, y + 2.1, face + s * p * 0.5);
          }
        }
      }
    }
  }

  // roof: rim, machine rooms, water tank, antennae, sometimes an empty steel sign frame (the letters are gone)
  roofRim(f, B, h);
  const mr = L * 0.22 * (b.mural?.end === 1 ? -1 : 1);
  f.add(B.concrete, mr, h, 0, 9, 3.8, 7.5, P.bone);
  f.add(B.concrete, mr, h + 3.8, 0, 9.6, 0.25, 8.1, P.salt);
  f.add(B.concrete, -mr * 0.6, h, 1.5, 5, 2.6, 5, P.bone);
  // water tank on legs
  const ta = -mr * 1.4, tc = -2.5;
  for (const [da, dc] of [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]]) f.add(B.steel, ta + da, h, tc + dc, 0.2, 2.4, 0.2, P.taupe);
  if (b.along === 'x') B.tank.add(f.wx(ta, tc), h + 2.4, f.wz(ta, tc), 3.6, 3.2, 3.6, 0, faded(P.oxide, 0.35));
  else B.tank.add(f.wx(ta, tc), h + 2.4, f.wz(ta, tc), 3.6, 3.2, 3.6, 0, faded(P.oxide, 0.35));
  antenna(f, B, mr + 2.5, 2, h + 4.05, 6 + rnd() * 4);
  antenna(f, B, -mr * 0.6, 1.5, h + 2.6, 4 + rnd() * 3);
  if (!b.mural && rnd() < 0.5) {
    const sw = Math.min(L * 0.6, 24), sh = 5.5;
    for (let a = -sw / 2; a <= sw / 2 + 0.01; a += 2) f.add(B.steel, a, h + 0.9, T / 2 - 1.5, 0.14, sh, 0.14, P.taupe);
    for (const y of [h + 0.9 + sh * 0.5, h + 0.9 + sh]) f.add(B.steel, 0, y, T / 2 - 1.5, sw, 0.14, 0.14, P.taupe);
    for (let a = -sw / 2; a < sw / 2; a += 4) f.add(B.steel, a + 1, h + 0.9, T / 2 - 2.6, 0.1, sh * 0.7, 0.1, P.taupe);
  }
}

/** Laundry line between two local a positions with a few hanging cloths. */
function laundry(B: Batches, rnd: () => number, f: ReturnType<typeof frame>, aa: number, ab: number, y: number, c: number) {
  f.add(B.steel, (aa + ab) / 2, y, c, ab - aa, 0.025, 0.025, P.ink);
  let a = aa + 0.3 + rnd() * 0.4;
  while (a < ab - 0.6) {
    const wdt = 0.45 + rnd() * 0.5, hgt = 0.5 + rnd() * 0.5;
    if (rnd() < 0.8) f.add(B.cloth, a + wdt / 2, y - hgt, c, wdt, hgt, 0.02, faded(CLOTH[Math.floor(rnd() * CLOTH.length)], rnd() * 0.3));
    a += wdt + 0.15 + rnd() * 0.5;
  }
}

// ------------------------------------------------------------------------------------------------
/** Panel housing bar: honeycomb (checkerboard) balconies on the 3.6 m world grid, entrances, roof. */
function bar(b: Building, B: Batches, rnd: () => number) {
  const f = frame(b);
  const { L, T } = f;
  const h = b.h;
  // ... and some bars are raw grey panel with dark seams
  const grey = b.scheme === 3 || Math.abs(Math.sin(b.x * 0.53 + b.z * 0.91)) < 0.25;
  f.add(grey ? B.panelGrey : B.panel, 0, 0, 0, L, h, T);
  const tint = SCHEME[b.scheme ?? 0];
  const floors = Math.round(h / 3);
  const first = Math.ceil((f.world(-L / 2) + 0.2) / 3.6);
  const last = Math.floor((f.world(L / 2) - 0.2) / 3.6) - 1;
  for (const s of [-1, 1]) {
    const face = s * T / 2;
    for (let k = first; k <= last; k++) {
      const a = f.local(k * 3.6 + 1.8);
      for (let n = 1; n < floors; n++) {
        if ((((k + n) % 2) + 2) % 2 !== 0) {
          // window bay: sometimes an air conditioner box under the sill, sometimes a flower box
          const r = rnd();
          if (r < 0.14) f.add(B.paint, a + 0.6, n * 3 + 0.25, face + s * 0.22, 0.8, 0.55, 0.44, faded(P.salt, rnd() * 0.3, P.bone));
          else if (r < 0.2) f.add(B.paint, a, n * 3 + 0.8, face + s * 0.16, 1.4, 0.22, 0.32, faded(P.oxide, 0.4));
          continue;
        }
        const y = n * 3, dp = 1.3, bw = 3.3;
        f.add(B.concrete, a, y - 0.18, face + s * dp / 2, bw, 0.18, dp, P.bone);
        f.add(B.paint, a, y, face + s * (dp - 0.04), bw, 1.0, 0.08, faded(tint, rnd() * 0.25));
        for (const e of [-1, 1]) f.add(B.paint, a + e * (bw / 2 - 0.04), y, face + s * dp / 2, 0.08, 1.0, dp, faded(tint, 0.1));
        const r = rnd();
        if (r < 0.16) {
          // glazed-in balcony
          f.add(B.glass, a, y + 1.0, face + s * (dp - 0.06), bw - 0.1, 1.7, 0.06);
          f.add(B.steel, a, y + 2.7, face + s * dp / 2, bw, 0.08, dp, P.bone);
        } else if (r < 0.55) {
          laundry(B, rnd, f, a - 1.5, a + 1.5, y + 2.15, face + s * dp * 0.55);
        }
        if (rnd() < 0.08) {
          // satellite dish on the parapet, turned to the same bit of sky as all the others
          const aw = a + (rnd() - 0.5) * 2;
          B.dish.add(f.wx(aw, face + s * (dp + 0.25)), y + 0.7, f.wz(aw, face + s * (dp + 0.25)), 0.75, 0.75, 0.75, 0.6 + (b.along === 'x' ? 0 : -Math.PI / 2), P.salt, -0.5);
        }
      }
    }
    // entrances: canopy slab on two posts + door
    for (let k = first + 2; k <= last - 1; k += 5) {
      const a = f.local(k * 3.6 + 1.8);
      f.add(B.concrete, a, 2.6, face + s * 0.9, 3.0, 0.22, 1.8, P.bone);
      for (const e of [-1, 1]) f.add(B.steel, a + e * 1.35, 0, face + s * 1.7, 0.1, 2.6, 0.1, P.taupe);
      f.add(B.paint, a, 0, face + s * 0.03, 1.6, 2.4, 0.1, faded(COOL[(b.scheme ?? 0) % COOL.length], 0.15)); // painted entrance door
    }
  }
  roofRim(f, B, h);
  f.add(B.concrete, -L * 0.25, h, 0, 4.5, 2.4, 4.5, P.bone);
  f.add(B.concrete, L * 0.25, h, 0, 4.5, 2.4, 4.5, P.bone);
  for (let k = 0; k < 3; k++) antenna(f, B, (rnd() - 0.5) * L * 0.8, (rnd() - 0.5) * T * 0.5, h, 2.5 + rnd() * 2.5);
}

// ------------------------------------------------------------------------------------------------
const AWNING = [P.apricot, P.mint, P.cobalt, P.apricot, P.skyEnamel];
/** Sanatorium terrace: stepped white floors, striped awnings, balustrades, pergolas, a colonnade at the foot. */
function terrace(b: Building, B: Batches, rnd: () => number) {
  const steps = b.steps!, z0 = b.z0!;
  const awn = AWNING[Math.floor(rnd() * AWNING.length)];
  // each terrace block its own render: chalk white, apricot wash, mint wash or bone
  const tTint = [0xffffff, faded(P.apricot, 0.7, P.salt), faded(P.mint, 0.65, P.salt), faded(P.bone, 0.3, P.salt)][Math.floor(Math.abs(Math.sin(b.x * 0.21 + b.z * 0.4)) * 4) % 4];
  for (let s = 0; s < steps.length; s++) {
    const st = steps[s];
    const front = z0 + st.d;
    B.terrace.add(b.x, 0, z0 + st.d / 2, st.w, st.h, st.d, 0, tTint);
    // cornice line
    B.concrete.add(b.x, st.h - 0.05, z0 + st.d / 2 + 0.15, st.w + 0.3, 0.25, st.d + 0.3, 0, P.salt);
    // striped awnings over the visible band of windows (4 m bays on the world grid)
    const yA = st.h - 3 + 2.55;
    for (let x = b.x - st.w / 2; x < b.x + st.w / 2 - 0.1; x += 4) {
      if (rnd() < 0.12) continue;
      const tilt = 0.42;
      for (let k = 0; k < 4; k++) {
        B.cloth.add(x + 0.3 + 0.85 * k + 0.425, yA, front + 0.75, 0.85, 0.04, 1.6, 0, k % 2 ? P.salt : faded(awn, 0.12 + rnd() * 0.1), tilt);
      }
    }
    // exposed roof of this step (in front of the next one up)
    const next = steps[s + 1];
    const backZ = next ? z0 + next.d : z0;
    const depth = front - backZ;
    // balustrade: low parapet + posts + rail
    B.concrete.add(b.x, st.h + 0.2, front - 0.12, st.w, 0.35, 0.24, 0, P.salt);
    for (let x = b.x - st.w / 2 + 0.1; x <= b.x + st.w / 2; x += 2) B.steel.add(x, st.h + 0.55, front - 0.12, 0.06, 0.6, 0.06, 0, P.salt);
    B.steel.add(b.x, st.h + 1.12, front - 0.12, st.w, 0.07, 0.1, 0, P.salt);
    if (depth > 5 && rnd() < 0.75) {
      // pergola: posts on a 4 m grid, beams front-to-back, slats that throw striped shadows
      const pz0 = backZ + 1.0, pz1 = front - 1.4, ph = 2.8;
      const span = Math.min(st.w - 8, 28 + rnd() * 20);
      const px = b.x + (rnd() - 0.5) * (st.w - span - 8);
      for (let x = px - span / 2; x <= px + span / 2 + 0.01; x += 4) {
        for (const z of [pz0, pz1]) B.concrete.add(x, st.h + 0.2, z, 0.3, ph, 0.3, 0, P.salt);
        B.concrete.add(x, st.h + 0.2 + ph, (pz0 + pz1) / 2, 0.22, 0.32, pz1 - pz0 + 0.8, 0, P.salt);
      }
      for (let z = pz0 - 0.3; z <= pz1 + 0.3; z += 0.55) B.steel.add(px, st.h + 0.52 + ph, z, span + 0.6, 0.14, 0.08, 0, P.salt);
    } else if (depth > 4) {
      // a row of loungers and a parasol or two
      for (let x = b.x - st.w / 2 + 4; x < b.x + st.w / 2 - 4; x += 3.2) {
        if (rnd() < 0.5) continue;
        B.paint.add(x, st.h + 0.2, front - 2.6, 0.7, 0.35, 1.9, 0, faded(awn, 0.4));
      }
    }
  }
  // the side walls get depth too: fins on the 4 m grid and a ledge at every floor (no flat pastel ends)
  for (const st of steps) {
    for (const sd of [-1, 1]) {
      const fx = b.x + sd * (st.w / 2 + 0.3);
      for (let z = Math.ceil((z0 + 1) / 4) * 4; z < z0 + st.d - 0.8; z += 4) B.concrete.add(fx, 0, z, 0.6, st.h - 0.1, 0.2, 0, P.salt);
      for (let y = 3; y < st.h - 0.5; y += 3) B.concrete.add(fx, y - 0.12, z0 + st.d / 2, 0.6, 0.18, st.d, 0, P.salt);
    }
  }
  // colonnade portico at the foot: columns + canopy slab extending the lowest roof
  const s0 = steps[0];
  const front = z0 + s0.d;
  B.concrete.add(b.x, s0.h - 0.35, front + 1.4, s0.w, 0.35, 2.8, 0, P.salt);
  for (let x = b.x - s0.w / 2 + 0.4; x <= b.x + s0.w / 2 - 0.3; x += 4) { B.concrete.add(x, 0, front + 2.5, 0.5, s0.h - 0.35, 0.5, 0, P.salt); CTX?.col(x, 0, front + 2.5, 0.55, s0.h, 0.55); }
}

// ------------------------------------------------------------------------------------------------
/** Cannery shed: saw-tooth roof lights with north glazing, roller doors, downpipes. */
const SHED_NAMES = [['Cannery Nº 3', 'Mirazh fish combine'], ['Cold Store'], ['Net & Rope Works'], ['Salt Works', 'Floor division'], ['Cannery Nº 1'], ['Ship Chandler']];
let shedN = 0;
function shed(b: Building, B: Batches, rnd: () => number, ctx: CityCtx) {
  const sh = b.h;
  B.shed.add(b.x, 0, b.z, b.w, sh, b.d);
  const teeth = Math.round(b.w / 8);
  for (let t = 0; t < teeth; t++) {
    const tx = b.x - b.w / 2 + 4 + t * 8;
    B.saw.add(tx, sh, b.z, 8, 3.4, b.d);
    // north lights: wired glass, pale with the sky in it (dark glass here read as stripes of shadow)
    B.paint.add(tx + 3.96, sh + 0.25, b.z, 0.08, 2.9, b.d - 1.2, 0, faded(P.skyEnamel, 0.35, P.bone));
    for (let z = b.z - b.d / 2 + 2.4; z < b.z + b.d / 2 - 1; z += 2.4) B.steel.add(tx + 4.0, sh + 0.2, z, 0.1, 3.1, 0.1, 0, P.taupe);
  }
  // parapet + gutter along the long edges
  for (const s of [-1, 1]) B.concrete.add(b.x, sh - 0.4, b.z + s * (b.d / 2 + 0.15), b.w + 0.4, 0.5, 0.3, 0, P.taupe);
  // roller doors on both gable ends and long sides
  const doorCols = [P.oxide, P.cobalt, P.mint, P.oxide];
  for (const s of [-1, 1]) {
    for (let k = 0; k < 2; k++) {
      const z = b.z + (k ? 0.22 : -0.22) * b.d;
      B.paint.add(b.x + s * (b.w / 2 + 0.06), 0, z, 0.12, 5.6, 5.2, 0, faded(doorCols[Math.floor(rnd() * 4)], 0.3));
      B.concrete.add(b.x + s * (b.w / 2 + 0.25), 5.6, z, 0.5, 0.35, 6.0, 0, P.taupe);
    }
    for (let x = b.x - b.w / 2 + 10; x < b.x + b.w / 2 - 6; x += 22) {
      B.paint.add(x, 0, b.z + s * (b.d / 2 + 0.06), 6, 5.0, 0.12, 0, faded(doorCols[Math.floor(rnd() * 4)], 0.25));
      // high strip windows
      B.glass.add(x + 9, 6.0, b.z + s * (b.d / 2 + 0.04), 7, 1.2, 0.08);
    }
    // downpipes
    for (const e of [-1, 1]) B.steel.add(b.x + e * (b.w / 2 - 0.3), 0, b.z + s * (b.d / 2 + 0.15), 0.22, sh, 0.22, 0, P.oxide);
    // pilasters every 8 m break the long wall into bays; a plinth band along the foot
    for (let x = b.x - b.w / 2 + 8; x < b.x + b.w / 2 - 1; x += 8) B.concrete.add(x, 0, b.z + s * (b.d / 2 + 0.2), 0.6, sh - 0.4, 0.4, 0, P.bone);
    B.concrete.add(b.x, 0, b.z + s * (b.d / 2 + 0.12), b.w, 0.9, 0.24, 0, P.taupe);
    // oil drums and stacked pallets by the doors
    for (let k = 0; k < 5; k++) {
      const dx = b.x - b.w / 2 + 6 + rnd() * (b.w - 12), dz = b.z + s * (b.d / 2 + 1.4 + rnd() * 1.5);
      if (rnd() < 0.5) B.tank.add(dx, 0.18, dz, 0.6, 0.9, 0.6, 0, faded([P.cobalt, P.oxide, P.mint][k % 3], 0.4));
      else for (let p = 0; p < 1 + Math.floor(rnd() * 4); p++) B.paint.add(dx, 0.18 + p * 0.16, dz, 1.2, 0.14, 1.0, rnd() * 0.2, faded(P.taupe, 0.3, P.apricot));
    }
  }
  // gable ends: pilasters, a plinth, and the shed's number painted big under the ridge
  const num = String(1 + (shedN % 9));
  for (const s of [-1, 1]) {
    for (let z = b.z - b.d / 2 + 6; z < b.z + b.d / 2 - 1; z += 6) B.concrete.add(b.x + s * (b.w / 2 + 0.2), 0, z, 0.4, sh - 0.4, 0.6, 0, P.bone);
    B.concrete.add(b.x + s * (b.w / 2 + 0.12), 0, b.z, 0.24, 0.9, b.d, 0, P.taupe);
    if (s < 0) continue; // the number only on the gable that faces the avenue (one draw call per shed)
    const g = makeSign({ lines: [num], w: 3.2, h: 4.2, ink: s > 0 ? P.salt : faded(P.cobalt, 0.2), ground: s > 0 ? faded(P.oxide, 0.35, P.taupe) : null, fade: 0.55 });
    g.position.set(b.x + s * (b.w / 2 + 0.43), sh - 2.4, b.z);
    g.rotation.y = s * Math.PI / 2;
    ctx.group.add(g);
    registerCull(g, 320);
  }
  // the painted name along the seaward wall, and a smaller repeat on the other side
  const name = SHED_NAMES[shedN++ % SHED_NAMES.length];
  for (const s of [1]) {
    const w = Math.min(b.w * 0.55, 30), h = s > 0 ? 2.6 : 1.8;
    const sign = makeSign({ lines: name, w, h, ink: s > 0 ? P.salt : P.cobalt, ground: s > 0 ? faded(P.cobalt, 0.35, P.taupe) : null, fade: 0.5 });
    sign.position.set(b.x - b.w * 0.12, sh - 1.9, b.z + s * (b.d / 2 + 0.43));
    if (s < 0) sign.rotation.y = Math.PI;
    ctx.group.add(sign);
    registerCull(sign, 380);
  }
}

// ------------------------------------------------------------------------------------------------
/** The "saucer" hall: inverted cone, a continuous glass band behind radial fins, a flat lid. */
function saucer(b: Building, B: Batches, ctx: CityCtx) {
  const M = mats();
  const cyl = new BoxBatch(M.concrete, true, new THREE.CylinderGeometry(0.5, 0.5, 1, 48).translate(0, 0.5, 0));
  const cone = new BoxBatch(M.concrete, true, new THREE.CylinderGeometry(0.5, 0.41, 1, 48).translate(0, 0.5, 0));
  const glass = new BoxBatch(M.glass, true, new THREE.CylinderGeometry(0.5, 0.5, 1, 48).translate(0, 0.5, 0));
  // pedestal with a glazed foyer
  cyl.add(b.x, 0, b.z, 13, 4, 13, 0, P.bone);
  glass.add(b.x, 0, b.z, 15, 3.4, 15);
  // lower cone, glass band behind radial fins, flat lid with a stepped crown
  cone.add(b.x, 4, b.z, 44, 3.2, 44, 0, P.salt);
  glass.add(b.x, 7.2, b.z, 42.4, 2.4, 42.4);
  cyl.add(b.x, 9.6, b.z, 45, 1.4, 45, 0, P.salt);
  cyl.add(b.x, 11, b.z, 30, 0.8, 30, 0, P.bone);
  ctx.group.add(cyl.build(), cone.build(), glass.build());
  for (let k = 0; k < 36; k++) {
    const a = (k / 36) * Math.PI * 2;
    const r = 21.9;
    B.concrete.add(b.x + Math.cos(a) * r, 7.2, b.z + Math.sin(a) * r, 1.4, 2.4, 0.22, -a, P.salt);
  }
}
