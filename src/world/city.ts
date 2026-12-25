import * as THREE from 'three';
import { mulberry32 } from '../core/rng';
import { P, WORLD } from '../core/palette';
import { weathered } from '../render/weathered';
import { seabedHeight } from './terrain';
import { BoxBatch, GeoBatch, UNIT, installCuller, flushChunks, buildChunked } from './kit';
import { mats } from './mats';
import { dressBuildings } from './buildings';
import { buildStreets } from './streets';
import { buildMurals } from './murals';
import { buildLandmarks } from './landmarks';
import { buildSeaEdge } from './seaedge';
import { buildDebris } from './debris';
import { buildPeople } from './people';
import { buildLife } from './life';
import { buildPersonality } from './personality';
import { buildNpcs } from './npcs';
import { buildCinema } from './cinema';
import type { NpcRuntime } from './npcs';
/** Spawned named NPCs (null until buildCity runs). */
export let NPC_RUNTIME: NpcRuntime | null = null;
import { flushGround } from './ground';
import { buildFloor } from './floor';
import { buildNishita } from './nishita';
import { buildSkyline } from './skyline';
import { buildGlints } from './glints';
import { buildDecals } from './decals';

export interface BoxCollider { cx: number; cy: number; cz: number; hx: number; hy: number; hz: number; rotY: number; }
export interface Ramp { x: number; width: number; }

export const RAMPS: Ramp[] = [{ x: -188, width: 16 }, { x: 4, width: 18 }, { x: 292, width: 16 }];
export const ROAD_W = 14;
export const GRID = 96; // block pitch
/** Road centrelines (x for N–S roads, z for E–W roads) */
export const ROADS_X: number[] = [];
export const ROADS_Z: number[] = [];
for (let x = WORLD.cityMinX; x <= WORLD.cityMaxX + 1; x += GRID) ROADS_X.push(x);
for (let z = WORLD.cityMinZ; z <= -120; z += GRID) ROADS_Z.push(z);
ROADS_Z.push(-14); // the Corniche: coast road along the sea wall

/** Promenade (Corniche walk) between the coast road and the sea wall edge. */
export const PROMENADE = { z0: -7, z1: 6, y: 0.2 };
/** Sea wall: top surface at y=PROMENADE.y, seaward face at z=6, foot on the Floor. */
export const SEAWALL = { face: 6, top: 0.2 };
/** Stairs down the sea wall face to the Floor (x of the stair head). */
export const SEA_STAIRS = [-470, -142, 70, 222, 420, 640];
/** The pier that walks out over the Floor and ends in sand. */
export const PIER = { x: 150, w: 6, len: 200 };

type District = 'mikro' | 'port' | 'terraces';
export function districtAt(x: number, z: number): District {
  if (z > -230) return x < 0 ? 'port' : 'terraces';
  return 'mikro';
}

/** Every building the layout places. The dressing, mural and street passes read this. */
export interface Building {
  kind: 'slab' | 'bar' | 'terrace' | 'saucer' | 'shed' | 'yard' | 'plaza';
  x: number; z: number; w: number; d: number; h: number;
  /** long axis (slabs, bars) */
  along?: 'x' | 'z';
  /** slab variant: 0 egg-crate fins, 1 strip balconies, 2 deep loggias */
  variant?: number;
  /** panel colour scheme for bars */
  scheme?: number;
  /** mural on one end wall: name and which end (+1 or −1 along the long axis) */
  mural?: { name: string; end: 1 | -1 };
  /** ground floor inset (arcade) height */
  podium?: number;
  /** stepped terraces: steps as [w, d, h] measured from the block's north edge z0 */
  steps?: { w: number; d: number; h: number }[];
  z0?: number;
}

/** Block cells (between roads) for street dressing. */
export interface Cell { cx: number; cz: number; w: number; d: number; x0: number; x1: number; z0: number; z1: number; i: number; j: number; }

export interface CityCtx {
  group: THREE.Group;
  colliders: BoxCollider[];
  col: (x: number, y: number, z: number, sx: number, sy: number, sz: number, rotY?: number) => void;
  rnd: () => number;
  buildings: Building[];
  cells: Cell[];
}

/** Murals: tower cell (i = column index, j = row index from the north) → name and end. Visible from the Floor. */
const MURAL_TOWERS: Record<string, { name: string; along: 'x' | 'z'; end: 1 | -1 }> = {
  // names match public/generated/manifest.json (category "murals")
  // front row of Mikro (j=4, z≈-288): end walls face the sea (+z) over the terraces and port roofs
  '1,4': { name: 'the-diver', along: 'z', end: 1 },
  '4,4': { name: 'the-shoal', along: 'z', end: 1 },
  '6,4': { name: 'the-lighthouse', along: 'z', end: 1 }, // right behind the real lighthouse
  // deeper rows: end walls face west into the low gold sun, seen down the avenues
  '2,3': { name: 'the-anchor', along: 'x', end: -1 },
  '5,2': { name: 'the-tide-clock', along: 'x', end: -1 },
  '3,1': { name: 'the-ferry-sun', along: 'x', end: -1 },
};

export function buildCity(seed = 0x4d495241) {
  const rnd = mulberry32(seed);
  const group = new THREE.Group();
  const colliders: BoxCollider[] = [];
  const col = (x: number, y: number, z: number, sx: number, sy: number, sz: number, rotY = 0) =>
    colliders.push({ cx: x, cy: y + sy / 2, cz: z, hx: sx / 2, hy: sy / 2, hz: sz / 2, rotY });
  const M = mats();
  const buildings: Building[] = [];
  const cells: Cell[] = [];

  const kerb = new BoxBatch(weathered({ color: 0xbdb3a2, lines: 0, variation: 0.1, tide: 0.0, dust: 0.8 }), false);
  const seawall = new BoxBatch(M.seawall);
  const sulfur = new BoxBatch(M.crane); // cranes
  const craneGlass = new BoxBatch(M.glass);
  const rust = new BoxBatch(M.container);

  // ---------- ground plane (land) ----------
  const landMat = weathered({ color: 0xb9ae99, variation: 0.25, tide: 0, dust: 1, roughness: 1 });
  const land = new THREE.Mesh(new THREE.PlaneGeometry(3600, 1400).rotateX(-Math.PI / 2), landMat);
  land.position.set(0, 0, -700);
  land.receiveShadow = true;
  land.frustumCulled = false; // its onBeforeRender drives distance culling every frame
  installCuller(land);
  group.add(land);
  colliders.push({ cx: 0, cy: -2, cz: -700, hx: 1800, hy: 2, hz: 700, rotY: 0 });

  // ---------- roads ----------
  // N–S roads stop at the Corniche; intersections are filled by the E–W strips (same height, same shader: no seam)
  // sun-greyed asphalt (lighter than the palette asphalt) so fresh tar patches, cracks and oil can read darker
  const roadMat = weathered({ color: new THREE.Color(P.asphalt).lerp(new THREE.Color(P.taupe), 0.4).getHex(), variation: 0.3, tide: 0, dust: 0.35, roughness: 0.95, road: 1 });
  const roads = new BoxBatch(roadMat, false);
  const zTop = WORLD.cityMinZ - 30, zBot = -14 - ROAD_W / 2;
  for (const x of ROADS_X) roads.add(x, 0.0, (zTop + zBot) / 2, ROAD_W, 0.04, zBot - zTop);
  for (const z of ROADS_Z.slice(0, -1)) roads.add(0, 0.0, z, WORLD.cityMaxX - WORLD.cityMinX + ROAD_W + 60, 0.04, ROAD_W);
  // the Corniche runs out of town in both directions as the coast highway
  roads.add(0, 0.0, -14, 3600, 0.04, ROAD_W);
  group.add(buildChunked(roads, 0, 5000));

  // ---------- blocks ----------
  const xs = ROADS_X, zs = ROADS_Z;
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < zs.length - 1; j++) {
      const x0 = xs[i] + ROAD_W / 2 + 4, x1 = xs[i + 1] - ROAD_W / 2 - 4;
      const z0 = zs[j] + ROAD_W / 2 + 4, z1 = zs[j + 1] - ROAD_W / 2 - 4;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
      if (w < 10 || d < 10) continue;
      cells.push({ cx, cz, w, d, x0, x1, z0, z1, i, j });
      // pavement slab
      kerb.add(cx, 0, cz, w + 8, 0.18, d + 8);
      const dist = districtAt(cx, cz);
      const r = rnd();
      const key = `${i},${j}`;
      if (dist === 'mikro') {
        const mural = MURAL_TOWERS[key];
        if (mural || r < 0.4) {
          // slab tower: tall, thin, blank end wall (mural canvas), set back in a courtyard
          const floors = mural ? 15 + Math.floor(rnd() * 2) : 11 + Math.floor(rnd() * 5);
          const podium = 4;
          const h = podium + floors * 3;
          const along = mural ? mural.along : (rnd() < 0.5 ? 'x' : 'z');
          const T = 16;
          const L = Math.round((along === 'x' ? w : d) * 0.74 / 3) * 3;
          const tw = along === 'x' ? L : T, td = along === 'x' ? T : L;
          buildings.push({
            kind: 'slab', x: cx, z: cz, w: tw, d: td, h, along, podium,
            variant: mural ? (mural.name === 'the-diver' ? 2 : j === 4 ? 0 : 1) : Math.floor(rnd() * 3),
            mural: mural ? { name: mural.name, end: mural.end } : undefined,
          });
          col(cx, 0, cz, tw, h, td);
        } else if (r < 0.86) {
          // panel bars (5 storeys) around a courtyard: an L or a U
          const h = 15;
          const scheme = Math.floor(rnd() * 4);
          const barW = Math.floor((w * 0.9) / 3.6) * 3.6;
          buildings.push({ kind: 'bar', x: cx, z: z0 + 7, w: barW, d: 12, h, along: 'x', scheme });
          col(cx, 0, z0 + 7, barW, h, 12);
          const barD = Math.floor((d * 0.62) / 3.6) * 3.6;
          buildings.push({ kind: 'bar', x: x1 - 7, z: cz + 6, w: 12, d: barD, h, along: 'z', scheme: (scheme + 1) % 4 });
          col(x1 - 7, 0, cz + 6, 12, h, barD);
          if (rnd() < 0.5) {
            buildings.push({ kind: 'bar', x: x0 + 7, z: cz + 6, w: 12, d: barD, h, along: 'z', scheme: (scheme + 2) % 4 });
            col(x0 + 7, 0, cz + 6, 12, h, barD);
          }
        } else {
          buildings.push({ kind: 'saucer', x: cx, z: cz, w: 44, d: 44, h: 11 });
          col(cx, 0, cz, 30, 11, 30);
        }
      } else if (dist === 'terraces') {
        if (key === '6,5') {
          // the inland lighthouse stands on its own plaza here: the sea used to reach this far
          buildings.push({ kind: 'plaza', x: cx, z: cz, w, d, h: 0 });
          continue;
        }
        // stepped sanatorium terraces, stepping down toward the sea (south = +z)
        const n = 3 + Math.floor(rnd() * 4); // 3–6 steps: no two terrace blocks alike
        const steps: { w: number; d: number; h: number }[] = [];
        for (let s = 0; s < n; s++) {
          const sd = d * (1 - s / (n + 0.6));
          steps.push({ w: Math.floor((w * 0.92 - s * 2.0) / 4) * 4, d: sd, h: 4 + s * 3 + 3 });
        }
        buildings.push({ kind: 'terrace', x: cx, z: cz, w, d, h: steps[n - 1].h, steps, z0 });
        // colliders per step so the car can't drive into the stepped face
        for (const s of steps) col(cx, 0, z0 + s.d / 2, s.w, s.h, s.d);
      } else {
        // Old Port: cannery sheds with saw-tooth roofs, container yards
        if (r < 0.6) {
          const sw = Math.floor(w * 0.85 / 8) * 8, sd = d * 0.7;
          buildings.push({ kind: 'shed', x: cx, z: cz, w: sw, d: sd, h: 9 });
          col(cx, 0, cz, sw, 12.4, sd);
        } else {
          buildings.push({ kind: 'yard', x: cx, z: cz, w, d, h: 0 });
          for (let k = 0; k < 16; k++) {
            const ccol = [P.oxide, P.cobalt, P.mint, P.apricot, 0xbdb3a2, P.oxide][Math.floor(rnd() * 6)];
            const lx = x0 + 7 + (k % 4) * 14, lz = z0 + 6 + Math.floor(k / 4) * 7;
            const stack = 1 + Math.floor(rnd() * 3);
            const yaw = (rnd() - 0.5) * 0.04;
            for (let s = 0; s < stack; s++) {
              const c = s === 0 ? ccol : [P.oxide, P.cobalt, P.mint, P.apricot, 0xbdb3a2][Math.floor(rnd() * 5)];
              rust.add(lx + (rnd() - 0.5) * 0.3, s * 2.6, lz, 12, 2.6, 2.44, yaw, c);
            }
            col(lx, 0, lz, 12, stack * 2.6, 2.44);
          }
        }
      }
    }
  }

  // ---------- sea wall with ramp gaps ----------
  // Promenade slab (raised 20 cm over the Corniche kerb line) runs to the wall's seaward edge.
  const wallTop = SEAWALL.top, wallBot = WORLD.seabed - 2.5;
  let x = -1800;
  const gaps = RAMPS.map((r) => [r.x - r.width / 2, r.x + r.width / 2]).sort((a, b) => a[0] - b[0]);
  for (const [g0, g1] of [...gaps, [1800, 1800]]) {
    const len = g0 - x;
    if (len > 0.5) {
      // promenade + wall core
      seawall.add(x + len / 2, wallBot, (PROMENADE.z0 + SEAWALL.face) / 2, len, wallTop - wallBot, SEAWALL.face - PROMENADE.z0);
      col(x + len / 2, wallBot, (PROMENADE.z0 + SEAWALL.face) / 2, len, wallTop - wallBot, SEAWALL.face - PROMENADE.z0);
    }
    x = g1;
  }
  // parapet at the seaward edge, opened for the ramps, the stairs down and the pier
  {
    const pg = [...gaps, ...SEA_STAIRS.map((sx) => [sx - 1.3, sx + 1.3]), [PIER.x - PIER.w / 2, PIER.x + PIER.w / 2]].sort((a, b) => a[0] - b[0]);
    let px = -1800;
    for (const [g0, g1] of [...pg, [1800, 1800]]) {
      const len = g0 - px;
      if (len > 0.3) {
        seawall.add(px + len / 2, wallTop, SEAWALL.face - 0.45, len, 0.75, 0.9);
        col(px + len / 2, wallTop, SEAWALL.face - 0.45, len, 1.2, 0.9);
      }
      px = g1;
    }
  }

  // ---------- ramps down to the Floor ----------
  const rampMat = weathered({ color: 0xa79d8b, lines: 0.4, variation: 0.2, rust: 0.4 });
  const rampLen = 70;
  for (const r of RAMPS) {
    const endY = seabedHeight(r.x, rampLen) + 0.1;
    const dy = 0 - endY;
    const L = Math.hypot(rampLen, dy);
    const ang = Math.atan2(dy, rampLen);
    const g = new THREE.BoxGeometry(r.width, 1, L);
    const m = new THREE.Mesh(g, rampMat);
    m.position.set(r.x, -dy / 2 - 0.5 * Math.cos(ang) + 0.02, rampLen / 2);
    m.rotation.x = ang;
    m.receiveShadow = m.castShadow = true;
    group.add(m);
    colliders.push({ cx: m.position.x, cy: m.position.y, cz: m.position.z, hx: r.width / 2, hy: 0.5, hz: L / 2, rotY: 0, ...{ rotX: ang } } as any);
    // ramp side walls: low concrete kerbs that follow the slope
    for (const s of [-1, 1]) {
      const k = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.9, L), rampMat);
      k.position.set(r.x + s * (r.width / 2 + 0.3), m.position.y + 0.45, rampLen / 2);
      k.rotation.x = ang;
      k.castShadow = k.receiveShadow = true;
      group.add(k);
    }
  }

  // ---------- port cranes along the Old Port wall ----------
  const craneWire: number[] = [];
  // six cranes, no two alike: different luffing angles and hook heights, one jib fallen onto the Floor,
  // one repainted in oxide red (it rides on the white paint material so the red isn't multiplied by the green)
  const redCrane = new BoxBatch(M.paint);
  // paint: 'olive' rides the grey-green crane enamel (tinted lighter or darker), the others ride white paint
  const COBALT_GREY = new THREE.Color(P.cobalt).lerp(new THREE.Color(P.taupe), 0.38).lerp(new THREE.Color(P.bone), 0.18).getHex();
  const OXIDE_RED = new THREE.Color(P.oxide).lerp(new THREE.Color(P.taupe), 0.3).getHex();
  const CR: [number, number | null, 'olive' | 'olive2' | 'cobalt' | 'oxide'][] = [
    [0.0, 6, 'olive'], [0.18, 15, 'cobalt'], [-0.6, null, 'olive2'], [0.34, 24, 'olive'], [0.06, 2.5, 'cobalt'], [0.5, 11, 'oxide'],
  ];
  CR.forEach(([pitch, hook, paint], i) => crane(paint.startsWith('olive') ? sulfur : redCrane, craneGlass, -360 + i * 62, 8, colliders, craneWire, pitch, hook === null ? null : SEAWALL.top + hook,
    paint === 'oxide' ? OXIDE_RED : paint === 'cobalt' ? (i === 1 ? COBALT_GREY : new THREE.Color(COBALT_GREY).lerp(new THREE.Color(P.salt), 0.3).getHex()) : paint === 'olive2' ? new THREE.Color(0xffffff).multiplyScalar(0.78).getHex() : undefined));
  group.add(buildChunked(redCrane, 0, 5000));
  const cw = new THREE.BufferGeometry();
  cw.setAttribute('position', new THREE.Float32BufferAttribute(craneWire, 3));
  group.add(new THREE.LineSegments(cw, M.wire));

  for (const b of [sulfur, craneGlass, rust, kerb, seawall]) group.add(buildChunked(b, 0, 5000));

  // ---------- dressing passes (each in its own file) ----------
  const ctx: CityCtx = { group, colliders, col, rnd, buildings, cells };
  // ?strip=buildings,streets,... disables a pass (perf debugging)
  const strip = typeof location !== 'undefined' ? (new URLSearchParams(location.search).get('strip') ?? '') : '';
  if (!strip.includes('buildings')) dressBuildings(ctx);
  if (!strip.includes('streets')) buildStreets(ctx);
  if (!strip.includes('murals')) buildMurals(ctx);
  if (!strip.includes('landmarks')) buildLandmarks(ctx);
  if (!strip.includes('seaedge')) buildSeaEdge(ctx);
  if (!strip.includes('debris')) buildDebris(ctx);
  if (!strip.includes('people')) buildPeople(ctx);
  if (!strip.includes('life')) buildLife(ctx);
  if (!strip.includes('personality')) buildPersonality(ctx);
  if (!strip.includes('cinema')) buildCinema(ctx); // Nazakat Talkies, film hoardings and paste-ups, the Tunday Kebab stall
  // world builder: the Floor's channels, wrecks, lido and liner; one skyline landmark per district; then the
  // shared far-light sprites and the painted-lettering atlas those two passes filled
  if (!strip.includes('floor')) buildFloor(ctx);
  if (!strip.includes('nishita')) buildNishita(ctx); // Nishita Bridge, the bascule over the salt barge (mission m1)
  if (!strip.includes('skyline')) buildSkyline(ctx);
  group.add(buildDecals(), buildGlints());
  if (!strip.includes('npcs')) {
    NPC_RUNTIME = buildNpcs(group);
    // the NPCs' props: Dilnoza's kiosk, Ilyas's bench, Teodor's drum
    col(210, 0.2, -3.6, 2.8, 2.6, 2.2); col(52, 0.18, -22.5, 2.1, 1.0, 0.7); col(-199.2, 0.18, -65.8, 0.8, 1.0, 0.8);
    col(112, 0.2, -3.6, 2.6, 2.6, 2.1); col(142, 0.2, -3.5, 2.0, 1.3, 1.6); // Raju's chai kiosk, Salman's bench and rack
  }

  flushGround(group);
  flushChunks(group, 320); // build every queued chunked batch (merged across modules)
  if (typeof window !== 'undefined') (window as any).__city = group; // debug: perf breakdown
  return { group, colliders, buildings };
}

/** Port gantry crane: four legs on the wall, bracing, portal, machinery house, lattice boom over the old sea. */
function crane(b: BoxBatch, glass: BoxBatch, x: number, z: number, colliders: BoxCollider[], wire: number[], pitch = 0, hookY: number | null = SEAWALL.top + 6, tintOverride?: number) {
  const legH = 26, span = 10, y0 = SEAWALL.top;
  // each crane chalked a little differently; rust collects at every joint as thin gusset plates
  const tint = tintOverride ?? new THREE.Color(0xffffff).lerp(new THREE.Color(P.bone), Math.abs(Math.sin(x * 0.37)) * 0.5).getHex();
  const RUST = new THREE.Color(P.oxide).lerp(new THREE.Color(P.taupe), 0.25).lerp(new THREE.Color(P.ink), 0.2).getHex();
  const IRON = new THREE.Color(P.taupe).lerp(new THREE.Color(P.ink), 0.35).getHex();
  const add = (px: number, py: number, pz: number, sx: number, sy: number, sz: number, ry = 0, c?: number) => b.add(px, py, pz, sx, sy, sz, ry, c ?? tint);
  const beam = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number, c?: number) => b.beam(ax, ay, az, bx, by, bz, w, h, c ?? tint);
  const plate = (px: number, py: number, pz: number, w = 0.9) => {
    b.add(px, py - w / 2, pz, w, w, 0.78, 0, RUST);
    b.add(px, py - w / 2, pz, 0.78, w, w, 0, RUST);
  };
  const zc = z - 8;
  const legs: [number, number][] = [[-span / 2, -5], [span / 2, -5], [-span / 2, 5], [span / 2, 5]];
  for (const [dx, dz] of legs) {
    add(x + dx, y0 + 0.7, zc + dz, 0.7, legH - 0.7, 0.7);
    add(x + dx, y0, zc + dz, 1.3, 0.7, 2.4, 0, IRON); // bogie
    for (const yy of [8.4, 17, legH - 0.4]) plate(x + dx, y0 + yy, zc + dz);
  }
  // portal sill girders and slim X-bracing between leg pairs
  for (const dz of [-5, 5]) {
    add(x, y0 + 8, zc + dz, span, 0.5, 0.5);
    add(x, y0 + 17, zc + dz, span, 0.35, 0.35);
    beam(x - span / 2, y0 + 8.4, zc + dz, x + span / 2, y0 + 17, zc + dz, 0.2, 0.2);
    beam(x + span / 2, y0 + 8.4, zc + dz, x - span / 2, y0 + 17, zc + dz, 0.2, 0.2);
    beam(x - span / 2, y0 + 17, zc + dz, x + span / 2, y0 + legH - 0.6, zc + dz, 0.2, 0.2);
    beam(x + span / 2, y0 + 17, zc + dz, x - span / 2, y0 + legH - 0.6, zc + dz, 0.2, 0.2);
  }
  for (const dx of [-span / 2, span / 2]) {
    beam(x + dx, y0 + 2, zc - 5, x + dx, y0 + legH - 1, zc + 5, 0.18, 0.18);
    add(x + dx, y0 + 14, zc, 0.35, 0.35, 10);
  }
  // portal head: a truss girder (two chords, verticals, diagonals), not a block
  for (const dx of [-span / 2 - 0.4, span / 2 + 0.4]) {
    add(x + dx, y0 + legH - 0.2, zc, 0.45, 0.45, 12.4);
    add(x + dx, y0 + legH + 1.6, zc, 0.45, 0.45, 12.4);
    for (let k = -3; k <= 3; k++) add(x + dx, y0 + legH + 0.2, zc + k * 2, 0.25, 1.4, 0.25);
    for (let k = -3; k < 3; k++) beam(x + dx, y0 + legH, zc + k * 2, x + dx, y0 + legH + 1.8, zc + k * 2 + 2, 0.15, 0.15);
  }
  add(x, y0 + legH + 1.9, zc, span + 1.4, 0.25, 12.6, 0, IRON); // deck plate
  // machinery house: walls with louvres and a window band, a pitched roof, a walkway with a handrail
  const mh = y0 + legH + 2.15, mz = zc - 2;
  add(x, mh, mz, 6.4, 3.4, 7.6);
  glass.add(x + 3.22, mh + 2.0, mz + 1, 0.06, 0.8, 4.6);
  glass.add(x - 3.22, mh + 2.0, mz + 1, 0.06, 0.8, 4.6);
  for (let k = 0; k < 5; k++) add(x + 3.21, mh + 0.5 + k * 0.22, mz - 2.6, 0.04, 0.07, 1.6, 0, IRON); // louvres
  for (const s of [-1, 1]) b.add(x + s * 1.62, mh + 3.35, mz, 3.5, 0.14, 8.0, 0, IRON, 0, s * -0.33); // pitched roof
  for (const s of [-1, 1]) {
    add(x + s * 4.1, mh, mz, 1.4, 0.08, 9, 0, IRON);
    add(x + s * 4.75, mh + 1.05, mz, 0.05, 0.05, 9, 0, IRON);
    for (let k = -4; k <= 4; k += 2) add(x + s * 4.75, mh, mz + k, 0.05, 1.05, 0.05, 0, IRON);
  }
  // operator cab hanging under the boom root: glazed on three sides
  add(x + 1.5, y0 + legH - 3.4, zc + 6.6, 2.4, 2.7, 2.4);
  glass.add(x + 1.5, y0 + legH - 2.4, zc + 7.81, 2.1, 1.3, 0.05);
  for (const s of [-1, 1]) glass.add(x + 1.5 + s * 1.21, y0 + legH - 2.4, zc + 6.6, 0.05, 1.3, 2.0);
  // lattice boom, luffed to its own angle (one has fallen and rests its tip on the Floor)
  const by = y0 + legH + 5.5, z1 = zc + 2, Lb = 64;
  const ca = Math.cos(pitch), sa = Math.sin(pitch);
  const BP = (t: number, off: number, dx = 0) => [x + dx, by + sa * Lb * t + off * ca, z1 + ca * Lb * t - off * sa] as const;
  for (const s of [-1, 1]) { const a0 = BP(0, 1.6, s * 1.1), a1 = BP(1, 1.0, s * 1.1); beam(a0[0], a0[1], a0[2], a1[0], a1[1], a1[2], 0.28, 0.28); }
  { const a0 = BP(0, 0), a1 = BP(1, -0.2); beam(a0[0], a0[1], a0[2], a1[0], a1[1], a1[2], 0.34, 0.34); }
  const seg = 16;
  for (let i = 0; i < seg; i++) {
    const ta = i / seg, tb = (i + 1) / seg;
    const off = 1.6 - 0.6 * ta;
    for (const s of [-1, 1]) {
      const u = BP(i % 2 ? ta : tb, off, s * 1.1), d = BP(i % 2 ? tb : ta, -0.2 * ta);
      beam(u[0], u[1], u[2], d[0], d[1], d[2], 0.1, 0.1);
    }
    const l = BP(ta, off, -1.1), r = BP(ta, off, 1.1);
    beam(l[0], l[1], l[2], r[0], r[1], r[2], 0.09, 0.09);
  }
  { const j = BP(0, 1.0); plate(j[0], j[1], j[2], 1.2); }
  // back stay, counterweight of stacked concrete blocks, A-frame mast and its ties
  for (let k = 0; k < 3; k++) add(x, by - 2.4 + k * 1.0, zc - 16 + (k % 2) * 0.3, 3.0, 0.95, 8.4 - k * 0.6, 0, 0xc9c2b4);
  beam(x, by, zc - 2, x, by, zc - 18, 0.4, 0.4);
  beam(x, y0 + legH + 2, zc - 6, x, y0 + legH + 17, zc - 4, 0.38, 0.38);
  beam(x, y0 + legH + 2, zc - 1, x, y0 + legH + 17, zc - 4, 0.3, 0.3);
  plate(x, y0 + legH + 17.3, zc - 4, 0.7);
  const top = [x, y0 + legH + 17, zc - 4];
  wire.push(top[0], top[1], top[2], x, by - 0.5, zc - 17);
  if (hookY !== null) {
    // tie rods to the boom, hoist cable and hook block at this crane's own height
    for (const t of [0.45, 0.98]) { const p = BP(t, 1.4); wire.push(top[0], top[1], top[2], p[0], p[1], p[2]); }
    const hp = BP(0.62, -0.3);
    for (const dx of [-0.3, 0.3]) wire.push(hp[0] + dx, hp[1], hp[2], hp[0] + dx, hookY, hp[2]);
    add(hp[0], hookY - 1.1, hp[2], 0.9, 1.1, 0.6, 0, IRON);
  } else {
    // the fallen jib: ties snapped, one slack cable trailing to the ground
    const p = BP(0.45, 1.4);
    wire.push(top[0], top[1], top[2], p[0] - 0.5, p[1] - 3, p[2] - 4);
  }
  // colliders that match what you can touch: each leg with its bogie from the ground up, and the portal overhead
  for (const [dx, dz] of legs) colliders.push({ cx: x + dx, cy: y0 + legH / 2, cz: zc + dz, hx: 0.7, hy: legH / 2, hz: 1.25, rotY: 0 });
  colliders.push({ cx: x, cy: y0 + legH + 2, cz: zc, hx: span / 2 + 1, hy: 2.2, hz: 6.3, rotY: 0 });
}

export { UNIT, GeoBatch };
