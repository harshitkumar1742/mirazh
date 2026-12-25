import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { vnoise } from '../core/rng';
import { P } from '../core/palette';
import { weathered, globalUniforms } from '../render/weathered';
import { registerLightPool } from '../render/lightPools';
import { seabedHeight } from './terrain';
import { GeoBatch } from './kit';
import { faded } from './mats';
import { addGlint } from './glints';
import { Kit } from './floor';
import type { CityCtx } from './city';

/**
 * NISHITA BRIDGE: a double-leaf bascule out on the Floor, built by the Authority to carry salt lorries over
 * the last dredged cut. Two sand dunes are its approaches, a salt barge sits in the cut between them, and both
 * leaves stand raised, propped on three hydraulic rams whose feet are gripped by three claws on the salt.
 * Mission m1 breaks the claws (breakClaw) and the leaves come down on the barge (dropBridge).
 *
 * Axis runs along z (north leaf toward the city). Everything is axis-aligned around NISHITA.x/z.
 * Draw calls: 1 static steel/concrete, 1 lamps, 1 dunes, 2 leaves, 1 barge load, 3 × (jaws + ram), 1 burst (only while it lasts).
 * The moving parts animate themselves from onBeforeRender, so nothing has to tick this module.
 */
const CX = -262, CZ = 330; // clear of the Salt Mile gates (activities.ts), the painted buoy field, the west brine pool and the grounded barges
const HALF = 26; // pivot to centre of the cut
const DECK = 5.5; // deck top above the cut floor
const UP = THREE.MathUtils.degToRad(62); // raised angle
const SAG = THREE.MathUtils.degToRad(5); // each broken claw lets the leaves settle this much
const CLAW_LOCAL: { x: number; z: number; side: -1 | 1 }[] = [
  { x: -20, z: -14, side: -1 },
  { x: 20, z: -14, side: -1 },
  { x: 20, z: 14, side: 1 },
];

export const NISHITA = {
  x: CX, z: CZ,
  /** foot of the north dune, where the drive out from the ramps arrives */
  approach: { x: CX, z: CZ - 96 },
  /** foot of the south dune */
  far: { x: CX, z: CZ + 96 },
  claws: CLAW_LOCAL.map((c) => ({ x: CX + c.x, z: CZ + c.z })),
  barge: { x: CX, z: CZ },
  deckY: 0, // filled in by buildNishita
};

const CYLX = new THREE.CylinderGeometry(0.5, 0.5, 1, 16).rotateZ(Math.PI / 2); // axis along x, centred

interface Claw { jaws: THREE.Mesh; closed: THREE.BufferGeometry; open: THREE.BufferGeometry; ram: THREE.Mesh; base: THREE.Vector3; side: -1 | 1; attach: THREE.Vector3; broken: boolean; tBreak: number; q0: THREE.Quaternion; len0: number; col?: RAPIER.Collider }
const S = {
  built: false,
  g0: 0,
  leaves: [] as THREE.Group[], // [north, south]
  claws: [] as Claw[],
  load: null as THREE.Group | null,
  burst: null as THREE.Points | null,
  burstVel: null as Float32Array | null,
  burstT: -1,
  angle: UP, angleFrom: UP, angleTo: UP, tSag: -1,
  tDrop: -1, dropped: false, crushed: false,
  last: 0,
  R: null as typeof RAPIER | null, world: null as RAPIER.World | null, body: null as RAPIER.RigidBody | null,
  span: [] as RAPIER.Collider[],
  duneGeo: null as THREE.BufferGeometry | null,
};

const now = () => performance.now() / 1000;
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _qf = new THREE.Quaternion(), _m = new THREE.Matrix4();
const UPV = new THREE.Vector3(0, 1, 0);

export function buildNishita(ctx: CityCtx) {
  const g0 = seabedHeight(CX, CZ);
  S.g0 = g0; S.built = true;
  NISHITA.deckY = g0 + DECK;
  const steelM = weathered({ color: 0xffffff, lines: 0, variation: 0.3, roughness: 0.85, rust: 1, streaks: 0.7, streakColor: 0x6a3420, dust: 0.55, tide: 0, duskGlow: P.sodium, duskGlowI: 0.03 }); // a breath of sodium so the steel reads under its own lamps at night
  const lampM = weathered({ color: 0xece4d2, lines: 0, variation: 0.05, roughness: 0.35, tide: 0, dust: 0.1, duskGlow: P.sodium, duskGlowI: 5 });
  const st = new GeoBatch(steelM), lamps = new GeoBatch(lampM, false);
  const K = new Kit(st), KL = new Kit(lamps);
  K.at(CX, g0, CZ); KL.at(CX, g0, CZ);

  const STEEL = faded(P.shadowTeal, 0.3, P.taupe), DARK = faded(P.ink, 0.25, P.oxide), RUST = faded(P.oxide, 0.3, P.taupe);
  const CONC = faded(P.bone, 0.2, P.taupe), WARN = faded(P.sulfur, 0.25, P.bone), RED = faded(P.signal, 0.2, P.oxide), SALT = faded(P.salt, 0.05, P.bone);

  // ------------------------------------------------------------ towers and abutments
  for (const s of [-1, 1] as const) {
    const zp = s * HALF;
    // abutment: a concrete block the dune is banked against, sheet piling on the face over the cut
    K.box(0, -0.6, zp + s * 4, 12, DECK + 0.6, 8, CONC);
    ctx.col(CX, g0 - 0.6, CZ + zp + s * 4, 12, DECK + 0.6, 8);
    for (let k = -5; k <= 5; k++) K.box(k * 1.1, -0.6, zp - s * 0.18, 0.7, DECK + 0.1, 0.36, k % 2 ? RUST : DARK);
    // portal tower
    const zl = zp + s * 1.5, TOP = 17;
    for (const sx of [-1, 1]) {
      K.box(sx * 8.5, -0.8, zl, 1.7, TOP + 0.8, 2.4, STEEL);
      ctx.col(CX + sx * 8.5, g0 - 0.8, CZ + zl, 1.7, TOP + 0.8, 2.4);
      K.box(sx * 8.5, -0.8, zl, 3.0, 1.6, 3.8, CONC); // footing
      // pinion and its motor on the inside of each leg
      K.put(CYLX, sx * 7.55, DECK + 3.3, zl - s * 0.6, 0.5, 1.5, 1.5, WARN);
      K.box(sx * 9.6, DECK + 1.6, zl, 1.0, 2.2, 1.8, DARK);
      // ladder cage
      K.box(sx * 9.5, 1.2, zl + s * 0.9, 0.5, TOP - 2.4, 0.5, DARK);
    }
    K.box(0, TOP - 1.8, zl, 18.7, 1.8, 2.6, STEEL); // portal beam
    K.box(0, TOP - 5.4, zl, 15.4, 0.6, 0.8, STEEL);
    K.beam(-7.7, TOP - 4.8, zl, 0, TOP - 1.9, zl, 0.4, 0.4, STEEL);
    K.beam(7.7, TOP - 4.8, zl, 0, TOP - 1.9, zl, 0.4, 0.4, STEEL);
    K.box(0, TOP, zl, 7, 2.8, 3.2, CONC); // machinery house
    K.box(0, TOP + 2.8, zl, 7.6, 0.3, 3.8, DARK);
    K.box(2, TOP + 0.9, zl - s * 1.62, 1.6, 1.0, 0.06, DARK); // its window
    // hazard chevrons on the portal face toward the cut
    for (let k = -4; k <= 4; k++) K.box(k * 2, TOP - 1.6, zl - s * 1.32, 1.0, 1.4, 0.06, k % 2 ? DARK : WARN);
    // sodium lamps: two on the portal, one under it, one on each leg
    for (const lx of [-8.5, 8.5]) { KL.box(lx, TOP, zl, 0.6, 0.5, 0.6, 0xffffff); addGlint(CX + lx, g0 + TOP + 0.3, CZ + zl, 0.5, 1); }
    KL.box(0, TOP - 2.05, zl, 2.4, 0.22, 0.5, 0xffffff);
    for (const lx of [-9.45, 9.45]) KL.box(lx, 6.5, zl, 0.2, 0.9, 0.5, 0xffffff);
    registerLightPool(CX, g0 + DECK + 0.05, CZ + zp + s * 5, 13, 1);
    registerLightPool(CX - 12, g0 + 0.25, CZ + zp - s * 3, 17, 1);
    registerLightPool(CX + 12, g0 + 0.25, CZ + zp - s * 3, 17, 1);
  }

  // ------------------------------------------------------------ the salt barge in the cut
  {
    K.box(0, -0.7, 0, 27, 4.0, 9, RUST); // hull
    K.box(-14.6, 0.5, 0, 2.6, 2.8, 8.2, RUST, 0, 0, -0.5); K.box(14.6, 0.5, 0, 2.6, 2.8, 8.2, RUST, 0, 0, 0.5); // raked ends
    K.box(0, 3.3, 4.3, 27, 0.5, 0.4, DARK); K.box(0, 3.3, -4.3, 27, 0.5, 0.4, DARK); // coaming
    K.box(0, 1.15, 4.52, 6, 1.1, 0.06, SALT); // the Authority's white band
    K.box(0, 1.15, -4.52, 6, 1.1, 0.06, SALT);
    for (const bx of [-12.5, 12.5]) K.cyl(bx, 3.3, 3.4, 0.5, 0.7, 0.5, DARK); // bollards
    ctx.col(CX, g0 - 0.7, CZ, 30, 4.4, 9);
    registerLightPool(CX - 9, g0 + 0.25, CZ + 7, 11, 0.9);
    registerLightPool(CX + 9, g0 + 0.25, CZ - 7, 11, 0.9);
    // the load and the wheelhouse are their own mesh: the bridge flattens them
    const lb = new GeoBatch(steelM), L = new Kit(lb);
    const HEAP = new THREE.ConeGeometry(0.5, 1, 9).translate(0, 0.5, 0);
    const heaps: [number, number, number, number][] = [[-9.5, 0.3, 4.3, 3.0], [-5.2, -0.6, 3.4, 2.2], [9.6, -0.2, 4.2, 2.8], [5.4, 0.8, 3.2, 2.0], [-12.2, -0.8, 2.4, 1.4], [12.4, 0.9, 2.2, 1.2]];
    for (const [hx, hz, r, h] of heaps) L.put(HEAP, hx, 0, hz, r * 2, h, r * 1.7, SALT);
    L.box(0, 0, 0, 26, 0.35, 8, SALT); // salt to the coaming
    // wheelhouse amidships, right under the span
    L.box(0.6, 0.2, 0, 4.2, 3.3, 5.2, faded(P.salt, 0.3, P.bone));
    L.box(0.6, 3.5, 0, 4.8, 0.25, 5.8, DARK);
    L.box(0.6, 2.0, 2.62, 3.2, 0.9, 0.06, DARK); L.box(0.6, 2.0, -2.62, 3.2, 0.9, 0.06, DARK);
    L.box(2.72, 2.0, 0, 0.06, 0.9, 4.0, DARK);
    L.cyl(-0.6, 3.7, -1.2, 0.9, 2.6, 0.9, RED); // funnel
    L.cyl(1.6, 3.7, 1.4, 0.14, 4.2, 0.14, DARK); // mast
    const load = new THREE.Group();
    load.add(lb.build());
    load.position.set(CX, g0 + 3.3, CZ);
    ctx.group.add(load);
    S.load = load;
    KL.box(1.6, 3.3 + 7.9, 1.4, 0.3, 0.3, 0.3, 0xffffff);
    addGlint(CX + 1.6, g0 + 11.4, CZ + 1.4, 0.3, 1);
  }

  // ------------------------------------------------------------ the two leaves (origin at the pivot, deck top at y = 0)
  for (const s of [-1, 1] as const) {
    const d = -s; // the leaf runs from its pivot toward the centre of the cut
    const b = new GeoBatch(steelM), L = new Kit(b);
    const LEN = HALF - 0.15;
    L.box(0, -0.5, d * LEN / 2, 11, 0.5, LEN, faded(P.asphalt, 0.2, P.taupe)); // deck
    for (let k = 0; k < 5; k++) L.box(0, -1.1, d * (2 + k * 5.6), 11.6, 0.6, 0.5, STEEL); // floor beams
    for (const sx of [-1, 1]) {
      L.box(sx * 5.6, -0.9, d * LEN / 2, 0.6, 2.1, LEN, STEEL); // girder
      // through truss
      const TH = 4.2, N = 4, bay = 21 / N;
      L.beam(sx * 5.6, TH, d * 0.4, sx * 5.6, TH - 0.6, d * 21, 0.45, 0.45, STEEL);
      for (let k = 0; k <= N; k++) {
        L.beam(sx * 5.6, 1.2, d * k * bay + d * 0.4, sx * 5.6, TH - k * 0.15, d * k * bay + d * 0.4, 0.34, 0.34, STEEL);
        if (k < N) L.beam(sx * 5.6, 1.2, d * k * bay + d * 0.4, sx * 5.6, TH - (k + 1) * 0.15, d * (k + 1) * bay + d * 0.4, 0.28, 0.28, STEEL);
      }
      L.beam(sx * 5.6, TH - 0.6, d * 21, sx * 5.6, 1.2, d * LEN, 0.4, 0.4, STEEL);
      // tail arm and counterweight behind the pivot
      L.beam(sx * 6.95, 0.6, d * 2, sx * 6.95, 0.6, -d * 6.2, 0.9, 1.3, STEEL);
      L.box(sx * 6.95, -1.0, -d * 5.4, 1.2, 3.0, 2.8, DARK);
      // quadrant gear on the pivot
      L.put(CYLX, sx * 6.3, 0.2, 0, 0.36, 6.4, 6.4, RUST);
      L.put(CYLX, sx * 6.3, 0.2, 0, 0.6, 1.6, 1.6, DARK);
      for (let k = 0; k < 18; k++) { const a = (k / 18) * Math.PI * 2; L.put(new THREE.BoxGeometry(1, 1, 1), sx * 6.3, 0.2 + Math.sin(a) * 3.3, Math.cos(a) * 3.3, 0.34, 0.5, 0.5, RUST, 0, -a, 0); }
      // the lug the ram pushes on
      L.box(sx * 6.2, -1.3, d * 11 - 0.5, 0.9, 0.9, 1.0, WARN);
    }
    L.box(0, 0, d * (LEN - 0.3), 11, 0.5, 0.3, RED); // toe: the red board a raised leaf shows the road
    for (let k = -2; k <= 2; k++) L.box(k * 2.2, -0.52, d * (LEN - 2), 1.1, 0.03, 2.2, WARN); // hazard bars on the underside... seen from the cut
    const leaf = new THREE.Group();
    leaf.add(b.build());
    leaf.position.set(CX, g0 + DECK, CZ + s * HALF);
    leaf.rotation.x = s * UP;
    ctx.group.add(leaf);
    S.leaves.push(leaf);
  }

  // ------------------------------------------------------------ the three claws and their rams
  {
    const BOXC = new THREE.BoxGeometry(1, 1, 1);
    const ramGeo = (() => {
      const gb = new GeoBatch(steelM);
      const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 12).rotateX(Math.PI / 2).translate(0, 0, 0.5); // along +z, 0..1
      gb.addMatrix(cyl, _m.makeScale(1.0, 1.0, 0.56), WARN);
      gb.addMatrix(cyl, _m.makeScale(1.25, 1.25, 0.03).setPosition(0, 0, 0.54), DARK);
      gb.addMatrix(cyl, _m.makeScale(0.5, 0.5, 0.48).setPosition(0, 0, 0.52), faded(P.bone, 0.1, P.salt));
      return gb.build().geometry;
    })();
    const jawGeo = (open: number) => {
      const gb = new GeoBatch(steelM), J = new Kit(gb);
      for (const sx of [-1, 1]) {
        // each jaw hinges at the foot of the plinth and curls in over the ram's foot
        J.at(sx * 1.25, 1.1, 0, 0, 0, -sx * open);
        J.box(0, 0, 0, 0.7, 2.5, 2.3, RED);
        J.box(-sx * 0.55, 1.9, 0, 0.9, 0.7, 2.3, RED, 0, 0, sx * 0.5);
        J.box(-sx * 0.9, 1.5, 0, 0.5, 0.5, 2.3, DARK, 0, 0, sx * 0.9);
        J.put(BOXC, sx * 0.5, 1.2, 0, 0.5, 1.6, 0.5, DARK, 0, 0, sx * 0.35); // hydraulic slave
      }
      return gb.build().geometry;
    };
    const closed = jawGeo(0), open = jawGeo(1.05);
    CLAW_LOCAL.forEach((c, i) => {
      const x = CX + c.x, z = CZ + c.z, g = seabedHeight(x, z);
      K.at(x, g, z);
      K.box(0, -0.5, 0, 4.6, 1.2, 4.2, CONC); // plinth
      K.box(0, 0.7, 0, 3.4, 0.5, 3.0, WARN); // bed
      for (const sx of [-1, 1]) K.cyl(sx * 1.9, 0.7, 1.6, 0.5, 0.5, 0.5, DARK);
      K.box(-1.9, 0.7, -1.9, 0.9, 1.5, 0.9, DARK); // pump
      const jaws = new THREE.Mesh(closed, steelM);
      jaws.position.set(x, g, z); jaws.castShadow = true; jaws.receiveShadow = true;
      const ram = new THREE.Mesh(ramGeo, steelM);
      ram.castShadow = true;
      const base = new THREE.Vector3(x, g + 2.2, z);
      ram.position.copy(base);
      ctx.group.add(jaws, ram);
      S.claws.push({ jaws, closed, open, ram, base, side: c.side, attach: new THREE.Vector3(Math.sign(c.x) * 6.2, -0.85, -c.side * 11), broken: false, tBreak: -1, q0: new THREE.Quaternion(), len0: 1 });
      registerLightPool(x, g + 0.25, z, 10, 1);
      KL.at(x, g, z); KL.box(-1.9, 2.2, -1.9, 0.34, 0.4, 0.34, 0xffffff);
      addGlint(x - 1.9, g + 2.5, z - 1.9, 0.3, 1);
      void i;
    });
    // the fourth prop went years ago: its ram lies on the salt beside a claw that rusted open
    const x = CX - 20, z = CZ + 14, g = seabedHeight(x, z);
    K.at(x, g, z);
    // drifted over to a kerb's height and not solid: it sits on the straight run in to claw 3 from the west,
    // and a car stopped dead by a prop that isn't part of the job read as an invisible wall
    K.box(0, -1.02, 0, 4.6, 1.2, 4.2, CONC);
    K.box(0, 0.18, 0, 3.4, 0.1, 3.0, RUST);
    K.at(x + 2.5, g + 0.45, z - 3, 0.5);
    K.put(new THREE.CylinderGeometry(0.5, 0.5, 1, 12).rotateX(Math.PI / 2), 0, 0, 4, 0.9, 0.9, 8, RUST);
    K.put(new THREE.CylinderGeometry(0.5, 0.5, 1, 12).rotateX(Math.PI / 2), 0, 0, 10.5, 0.45, 0.45, 6, DARK);
  }

  // ------------------------------------------------------------ the two dunes
  {
    const NA = 30, NX = 20, A0 = -8, A1 = 50, W = 16;
    const pos: number[] = [], idx: number[] = [];
    const ss = (e0: number, e1: number, v: number) => THREE.MathUtils.smoothstep(v, e0, e1);
    for (const s of [-1, 1]) {
      const off = pos.length / 3;
      for (let i = 0; i <= NA; i++) for (let j = 0; j <= NX; j++) {
        const a = A0 + ((A1 - A0) * i) / NA, lx = -W + (2 * W * j) / NX;
        const x = CX + lx, z = CZ + s * (HALF + 8 + a);
        const g = seabedHeight(x, z);
        const road = 1 - ss(5.4, 6.6, Math.abs(lx));
        const along = a < 0 ? THREE.MathUtils.lerp(ss(-8, 0, a), 1, road) : 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, a / (A1 - 2)));
        const across = 1 - ss(5.8, W - 0.5, Math.abs(lx));
        let h = (g0 + DECK - g + 0.25) * along * across;
        h += (vnoise(x / 5, z / 5) - 0.5) * 1.3 * across * (1 - across) * 4 * along; // wind-shaped flanks, flat road
        const edge = i === 0 || i === NA || j === 0 || j === NX;
        pos.push(x, g - 0.25 + (edge ? 0 : h), z);
      }
      for (let i = 0; i < NA; i++) for (let j = 0; j < NX; j++) {
        const p = off + i * (NX + 1) + j, q = p + NX + 1;
        if (s > 0) idx.push(p, q, p + 1, p + 1, q, q + 1); else idx.push(p, p + 1, q, p + 1, q + 1, q);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // sand, not a built thing: no tide line (written reason for tide: 0)
    const sandM = weathered({ color: faded(P.bone, 0.45, P.salt), lines: 0, variation: 0.22, roughness: 0.95, tide: 0, dust: 0.3 });
    const dunes = new THREE.Mesh(geo, sandM);
    dunes.receiveShadow = true; dunes.castShadow = true;
    ctx.group.add(dunes);
    S.duneGeo = geo;
  }

  const stM = st.build();
  // the static mesh drives the animation: it is in view whenever any moving part is
  stM.onBeforeRender = tick;
  stM.frustumCulled = false;
  ctx.group.add(stM, lamps.build());

  // salt burst for the drop: one point cloud, hidden until it is needed
  {
    const N = 260;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    // soft round puff (a square point reads as a pixel block against the night sky)
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const c2 = cv.getContext('2d')!;
    const gr = c2.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    c2.fillStyle = gr; c2.fillRect(0, 0, 64, 64);
    const m = new THREE.PointsMaterial({ color: P.salt, size: 3.2, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, map: new THREE.CanvasTexture(cv) });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false; pts.visible = false; pts.renderOrder = 5;
    ctx.group.add(pts);
    S.burst = pts; S.burstVel = new Float32Array(N * 3);
  }
  poseRams();
}

/** world position of a claw's lug on its leaf at the current angle */
function lug(c: Claw, out: THREE.Vector3) {
  const leaf = S.leaves[c.side < 0 ? 0 : 1];
  leaf.updateMatrix();
  return out.copy(c.attach).applyMatrix4(leaf.matrix);
}

function poseRams() {
  for (const c of S.claws) {
    if (c.broken) continue;
    lug(c, _a);
    const len = _a.distanceTo(c.base);
    _m.lookAt(_a, c.base, UPV); // +z toward the lug
    c.ram.quaternion.setFromRotationMatrix(_m);
    c.ram.scale.set(1, 1, len);
    c.q0.copy(c.ram.quaternion); c.len0 = len;
  }
}

function tick() {
  if (!S.built) return;
  const t = now();
  // settle after a broken claw
  if (S.tSag >= 0 && S.tDrop < 0) {
    const u = Math.min(1, (t - S.tSag) / 0.9);
    S.angle = THREE.MathUtils.lerp(S.angleFrom, S.angleTo, 1 - Math.pow(1 - u, 2) * Math.cos(u * 9));
    if (u >= 1) S.tSag = -1;
  }
  // the drop: falls like a thing with weight, lands, bounces once
  if (S.tDrop >= 0) {
    const FALL = 2.3;
    const u = (t - S.tDrop) / FALL;
    if (u < 1) S.angle = S.angleFrom * (1 - u * u * (0.55 + 0.45 * u));
    else {
      const v = Math.min(1, (t - S.tDrop - FALL) / 0.7);
      S.angle = THREE.MathUtils.degToRad(2.6) * Math.sin(Math.PI * v) * (1 - v);
      if (!S.crushed) crush(t);
      if (v >= 1) { S.angle = 0; S.tDrop = -1; }
    }
  }
  S.leaves[0].rotation.x = -S.angle;
  S.leaves[1].rotation.x = S.angle;
  // barge load flattening
  if (S.crushed && S.load && S.load.scale.y > 0.3) {
    S.load.scale.y = Math.max(0.3, S.load.scale.y - 0.12);
    S.load.rotation.z = 0.04;
  }
  poseRams();
  // broken rams topple onto the salt
  for (const c of S.claws) {
    if (!c.broken || c.tBreak < 0) continue;
    const u = Math.min(1, (t - c.tBreak) / 1.1);
    // lying flat, same heading
    _b.set(0, 0, 1).applyQuaternion(c.q0); _b.y = 0; _b.normalize();
    _m.lookAt(_b, _a.set(0, 0, 0), UPV);
    _qf.setFromRotationMatrix(_m);
    c.ram.quaternion.copy(c.q0).slerp(_qf, u * u);
    c.ram.position.y = c.base.y - 1.75 * u * u;
    c.ram.scale.z = THREE.MathUtils.lerp(c.len0, c.len0 * 0.62, Math.min(1, u * 3)); // the piston runs back in
    if (u >= 1) c.tBreak = -1;
  }
  // salt burst
  if (S.burstT >= 0 && S.burst && S.burstVel) {
    const dt = Math.min(0.05, t - S.last);
    const age = t - S.burstT;
    const p = S.burst.geometry.attributes.position as THREE.BufferAttribute, a = p.array as Float32Array, v = S.burstVel;
    for (let i = 0; i < a.length; i += 3) {
      a[i] += v[i] * dt; a[i + 1] += v[i + 1] * dt; a[i + 2] += v[i + 2] * dt;
      v[i] *= 1 - 1.4 * dt; v[i + 2] *= 1 - 1.4 * dt; v[i + 1] = v[i + 1] * (1 - 1.2 * dt) - 1.6 * dt;
      if (a[i + 1] < S.g0 + 0.2) { a[i + 1] = S.g0 + 0.2; v[i + 1] = 0; }
    }
    p.needsUpdate = true;
    const m = S.burst.material as THREE.PointsMaterial;
    m.opacity = 0.5 * Math.min(1, age * 8) * Math.max(0, 1 - age / 5);
    m.color.set(P.salt).multiplyScalar(1 - 0.72 * globalUniforms.uNight.value);
    m.size = 5 + age * 2.2;
    if (age > 5) { S.burstT = -1; S.burst.visible = false; }
  }
  S.last = t;
}

function crush(t: number) {
  S.crushed = true; S.dropped = true;
  if (S.burst && S.burstVel) {
    const a = (S.burst.geometry.attributes.position as THREE.BufferAttribute).array as Float32Array, v = S.burstVel;
    for (let i = 0; i < a.length; i += 3) {
      const ang = Math.random() * Math.PI * 2, r = Math.random();
      a[i] = CX + (Math.random() - 0.5) * 22; a[i + 1] = S.g0 + 3.5 + Math.random() * 1.5; a[i + 2] = CZ + (Math.random() - 0.5) * 9;
      const sp = 5 + r * 16;
      v[i] = Math.cos(ang) * sp * 1.3; v[i + 1] = 2 + Math.random() * 9; v[i + 2] = Math.sin(ang) * sp * 0.7;
    }
    S.burst.visible = true; S.burstT = t;
  }
  // the span is road now
  if (S.R && S.world && S.body && !S.span.length) {
    const R = S.R, y = S.g0 + DECK;
    const add = (hx: number, hy: number, hz: number, x: number, yy: number) => S.span.push(S.world!.createCollider(R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(CX + x, yy, CZ).setFriction(0.9), S.body!));
    add(5.5, 0.25, HALF, 0, y - 0.25);
    add(0.3, 0.6, HALF, -5.6, y + 0.6);
    add(0.3, 0.6, HALF, 5.6, y + 0.6);
  }
}

/** Runtime colliders (the dunes as a trimesh, the claws as removable blocks). Called once by the mission runner. */
export function nishitaPhysics(R: typeof RAPIER, world: RAPIER.World) {
  if (!S.built || S.body || !S.duneGeo) return;
  S.R = R; S.world = world;
  S.body = world.createRigidBody(R.RigidBodyDesc.fixed());
  const g = S.duneGeo;
  world.createCollider(R.ColliderDesc.trimesh(new Float32Array(g.attributes.position.array), new Uint32Array(g.index!.array)).setFriction(0.9), S.body);
  for (const c of S.claws) addClawCollider(c);
}
function addClawCollider(c: Claw) {
  if (!S.R || !S.world || !S.body || c.col) return;
  c.col = S.world.createCollider(S.R.ColliderDesc.cuboid(1.7, 1.9, 1.5).setTranslation(c.base.x, c.base.y - 0.6, c.base.z).setFriction(0.6), S.body);
}

export function isClawBroken(i: number) { return !!S.claws[i]?.broken; }
export function isBridgeDown() { return S.dropped || S.tDrop >= 0; }

/** Claw i snaps open, its ram topples, and the leaves settle a few degrees. Returns the claw's world position for sparks. */
export function breakClaw(i: number) {
  const c = S.claws[i];
  if (!c || c.broken) return null;
  poseRams();
  c.broken = true; c.tBreak = now();
  c.jaws.geometry = c.open;
  if (c.col && S.world) { S.world.removeCollider(c.col, true); c.col = undefined; }
  if (S.tDrop < 0 && !S.dropped) { S.angleFrom = S.angle; S.angleTo = Math.max(0.2, (S.tSag >= 0 ? S.angleTo : S.angle) - SAG); S.tSag = now(); }
  return { x: c.base.x, y: c.base.y, z: c.base.z };
}

/** Both leaves swing down onto the barge over ~2.5 s; the span becomes drivable when it lands. */
export function dropBridge() {
  if (!S.built || S.dropped || S.tDrop >= 0) return;
  for (let i = 0; i < S.claws.length; i++) breakClaw(i);
  S.tSag = -1; S.angleFrom = S.angle; S.tDrop = now();
}

/** Back to raised and clamped (mission restart). */
export function resetNishita() {
  if (!S.built) return;
  S.angle = S.angleFrom = S.angleTo = UP; S.tSag = -1; S.tDrop = -1; S.dropped = false; S.crushed = false;
  if (S.load) { S.load.scale.y = 1; S.load.rotation.z = 0; }
  for (const col of S.span) S.world?.removeCollider(col, true);
  S.span = [];
  S.leaves[0].rotation.x = -UP; S.leaves[1].rotation.x = UP;
  for (const c of S.claws) { c.broken = false; c.tBreak = -1; c.jaws.geometry = c.closed; c.ram.position.copy(c.base); addClawCollider(c); }
  poseRams();
}
