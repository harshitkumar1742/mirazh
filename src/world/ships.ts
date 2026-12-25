import * as THREE from 'three';
import { P } from '../core/palette';
import { weathered } from '../render/weathered';
import { seabedHeight } from './terrain';
import { BoxBatch } from './kit';
import { groundObject, flushGround } from './ground';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mats, faded } from './mats';
import type { BoxCollider } from './city';

/**
 * Stranded hulls on the Floor (art direction §2.6). Lofted hulls with sheer, flare, a raked stem and a
 * transom; a painted boot-top below the ship's own old waterline, rust runs from every scupper, and the
 * shared world tide line crossing all of them at one height. Superstructures are instanced per material.
 */
export const SHIPS = [
  { x: -60, z: 700, yaw: 0.5, len: 120, kind: 'freighter', hull: P.cobalt },
  { x: 380, z: 1180, yaw: -0.9, len: 150, kind: 'freighter', hull: P.oxide },
  { x: -420, z: 1650, yaw: 1.9, len: 90, kind: 'trawler', hull: P.mint },
  { x: 160, z: 2100, yaw: 0.2, len: 170, kind: 'freighter', hull: 0x2f4a52 },
  { x: -880, z: 600, yaw: 2.6, len: 70, kind: 'trawler', hull: P.apricot },
  { x: 820, z: 520, yaw: -2.2, len: 110, kind: 'ferry', hull: P.salt },
  { x: -300, z: 2600, yaw: -0.4, len: 200, kind: 'freighter', hull: P.oxide },
  // a small trawler stranded just off the sea wall, in the middle ground of the Sea Wall frame
  { x: 52, z: 116, yaw: 2.5, len: 34, kind: 'trawler', hull: P.cobalt },
];

const ss = (e0: number, e1: number, x: number) => THREE.MathUtils.smoothstep(x, e0, e1);

/**
 * Lofted hull along +x (stern at −L/2, bow at +L/2), keel at y=0. Returns geometry and a deck-height function.
 * Normalised section profile (u = half-breadth, v = height) from deck edge to keel centre.
 */
export function loftHull(L: number, B: number, D: number, fine = 1) {
  const PROF: [number, number][] = [[1, 1], [1, 0.62], [0.985, 0.42], [0.95, 0.27], [0.87, 0.15], [0.74, 0.07], [0.55, 0.025], [0.3, 0.004], [0, 0]];
  const N = Math.round(36 * fine);
  const half = (t: number) => {
    let b = 0.86 + 0.14 * ss(0, 0.16, t);
    if (t > 0.62) b *= Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.62) / 0.38, 2.2)));
    return Math.max(b, 0.012) * B / 2;
  };
  const keel = (t: number) => D * 0.42 * Math.pow(ss(0.82, 1, t), 1.4) + D * 0.12 * (1 - ss(0, 0.07, t));
  const deck = (t: number) => D * (1 + 0.16 * Math.pow(ss(0.55, 1, t), 2) + 0.05 * (1 - ss(0, 0.3, t)));
  const vee = (t: number) => ss(0.66, 1, t) * 0.9 + 0.35 * (1 - ss(0, 0.12, t));
  const pos: number[] = [];
  const idx: number[] = [];
  const ring = PROF.length * 2 - 1;
  const rings: THREE.Vector3[][] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const x = -L / 2 + t * L;
    const b = half(t), k = keel(t), d = deck(t), v = vee(t);
    const pts: THREE.Vector3[] = [];
    const sec = (u: number, vv: number, side: number) => {
      // V-shape toward the stem: the lower section narrows faster than the flared top
      const uu = u * THREE.MathUtils.lerp(1, 0.12 + 0.88 * Math.pow(vv, 0.7), v);
      // flare: the top strake leans out a little forward
      const fl = 1 + 0.06 * ss(0.5, 1, t) * vv;
      return new THREE.Vector3(x, k + (d - k) * vv, side * uu * b * fl);
    };
    for (let j = 0; j < PROF.length; j++) pts.push(sec(PROF[j][0], PROF[j][1], 1));
    for (let j = PROF.length - 2; j >= 0; j--) pts.push(sec(PROF[j][0], PROF[j][1], -1));
    rings.push(pts);
  }
  const uvs: number[] = [];
  rings.forEach((r, i) => r.forEach((p, j) => { pos.push(p.x, p.y, p.z); uvs.push(i / N, j / (ring - 1)); }));
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < ring - 1; j++) {
      const a = i * ring + j, b = a + 1, c = a + ring, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const hull = new THREE.BufferGeometry();
  hull.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  hull.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  hull.setIndex(idx);
  hull.computeVertexNormals();
  // transom: fan over the stern ring
  const tp: number[] = [];
  const r0 = rings[0];
  const c0 = r0.reduce((acc, p) => acc.add(p), new THREE.Vector3()).multiplyScalar(1 / r0.length);
  for (let j = 0; j < r0.length - 1; j++) tp.push(c0.x, c0.y, c0.z, r0[j + 1].x, r0[j + 1].y, r0[j + 1].z, r0[j].x, r0[j].y, r0[j].z);
  tp.push(c0.x, c0.y, c0.z, r0[0].x, r0[0].y, r0[0].z, r0[r0.length - 1].x, r0[r0.length - 1].y, r0[r0.length - 1].z);
  const transom = new THREE.BufferGeometry();
  transom.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3));
  transom.computeVertexNormals();
  // deck: strip between the two deck edges
  const dp: number[] = [];
  for (let i = 0; i < N; i++) {
    const a = rings[i][0], b = rings[i][ring - 1], c = rings[i + 1][0], d = rings[i + 1][ring - 1];
    dp.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
  }
  const deckG = new THREE.BufferGeometry();
  deckG.setAttribute('position', new THREE.Float32BufferAttribute(dp, 3));
  deckG.computeVertexNormals();
  return { hull, transom, deck: deckG, rings, deckAt: (x: number) => deck((x + L / 2) / L), halfAt: (x: number) => half((x + L / 2) / L) };
}

export function buildShips() {
  const group = new THREE.Group();
  const colliders: BoxCollider[] = [];
  const M = mats();
  const white = new BoxBatch(weathered({ color: 0xece6da, variation: 0.12, rust: 0.9, streaks: 0.45, streakColor: 0x7a4a30 }));
  const rust = new BoxBatch(M.container);
  const glass = new BoxBatch(M.glass);
  const steel = new BoxBatch(M.steel);
  const ochre = new BoxBatch(M.ochre);
  const deckMat = weathered({ color: faded(P.oxide, 0.45, P.taupe), variation: 0.35, rust: 1, dust: 0.9, streaks: 0.3 });
  const cyl = new BoxBatch(M.paint, true, new THREE.CylinderGeometry(0.5, 0.5, 1, 16).translate(0, 0.5, 0));
  const lifeboat = new BoxBatch(M.paint, true, loftHull(1, 0.32, 0.16, 0.4).hull);

  const decks: THREE.BufferGeometry[] = [];
  const ringTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const g = cv.getContext('2d')!;
    const gr = g.createRadialGradient(64, 64, 26, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(cv);
  })();
  const ringGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  // written exception to weathered(): ground decals with no surface of their own
  const scour = new BoxBatch(new THREE.MeshStandardMaterial({ color: 0x5e574b, alphaMap: ringTex, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -4 }), false, ringGeo);
  const salt = new BoxBatch(new THREE.MeshStandardMaterial({ color: P.salt, alphaMap: ringTex, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -3, opacity: 0.8 }), false, ringGeo);
  let shipIdx = 0;
  for (const s of SHIPS) {
    const sv = shipIdx++ % 3; // superstructure variant: 0 aft house, 1 midships house, 2 aft house with a tall stack
    const L = s.len, B = L * (s.kind === 'trawler' ? 0.2 : 0.15), D = L * (s.kind === 'trawler' ? 0.12 : 0.1);
    const hullMat = weathered({
      color: s.hull, roughness: 0.82, variation: 0.3, rust: 1, dust: 0.5, streaks: 0.7, streakColor: 0x6a3420,
      bootTop: D * 0.46, bootColor: faded(P.oxide, 0.2, P.ink),
    });
    const lh = loftHull(L, B, D);
    const ship = new THREE.Group();
    // one draw call per hull (planking + transom merged); every deck goes into one shared mesh below
    const hn = lh.hull.toNonIndexed(); hn.deleteAttribute('uv');
    ship.add(new THREE.Mesh(mergeGeometries([hn, lh.transom])!, hullMat));
    const ground = seabedHeight(s.x, s.z);
    const sink = D * (L < 50 ? 0.38 : 0.22); // small hulls settle deep into the salt
    ship.position.set(s.x, ground - sink, s.z);
    const list = 0.055 + 0.085 * Math.abs(Math.cos(s.z)); // 3–8°
    ship.rotation.set(list * (s.x > 0 ? 1 : -1), s.yaw, 0.015 * Math.sin(s.x), 'YXZ');
    ship.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    group.add(ship);
    ship.updateMatrixWorld(true);
    const W = ship.matrixWorld;
    decks.push(lh.deck.clone().applyMatrix4(W));
    // contact: a dark scour ring dug around the hull and a pale salt crust ring just outside it
    scour.add(s.x, ground + 0.04, s.z, L * 0.62, 1, B * 1.6, s.yaw);
    salt.add(s.x, ground + 0.05, s.z, L * 0.78, 1, B * 2.4, s.yaw);
    groundObject(s.x, s.z, L, B, s.yaw, D, s.x > 0 ? 1 : -1);
    const dk = (x: number) => lh.deckAt(x);
    const hb = (x: number) => lh.halfAt(x);
    const sup = faded(P.salt, 0.1, P.bone);
    // bulwark rails along the deck edge
    for (let x = -L * 0.48; x < L * 0.44; x += L / 40) {
      for (const side of [-1, 1]) steel.addLocal(W, x, dk(x), side * (hb(x) - 0.15), 0.12, 1.1, 0.12, 0, faded(P.oxide, 0.4, P.ink));
    }
    if (s.kind === 'freighter') {
      // forecastle, hatch covers with ribs, kingposts and derricks, aft accommodation stepping up to the bridge
      white.addLocal(W, L * 0.4, dk(L * 0.4) - 0.2, 0, L * 0.12, 2.6, hb(L * 0.4) * 1.7, 0, sup);
      for (let h = 0; h < 4; h++) {
        const hx = -L * 0.14 + h * L * 0.13;
        rust.addLocal(W, hx, dk(hx) - 0.1, 0, L * 0.1, 1.9, B * 0.62, 0, faded(h % 2 ? P.oxide : P.cobalt, 0.4, P.taupe));
        for (let r = -2; r <= 2; r++) rust.addLocal(W, hx + r * L * 0.019, dk(hx) + 1.8, 0, 0.35, 0.3, B * 0.64, 0, faded(P.oxide, 0.5, P.ink));
      }
      for (const kx of (sv === 1 ? [-L * 0.3, L * 0.28] : sv === 2 ? [L * 0.05, L * 0.3] : [-L * 0.2, L * 0.07, L * 0.33])) {
        for (const side of [-1, 1]) ochre.addLocal(W, kx, dk(kx), side * B * 0.3, 0.9, L * 0.1, 0.9, 0, 0xffffff);
        ochre.addLocal(W, kx, dk(kx) + L * 0.1 - 0.6, 0, 0.6, 0.6, B * 0.66, 0);
        ochre.addLocal(W, kx + L * 0.06, dk(kx) + L * 0.055, side(kx) * 0.2, L * 0.13, 0.4, 0.4, 0, 0xffffff, 0, -0.55);
      }
      const ax = sv === 1 ? -L * 0.04 : -L * 0.38, ad = dk(ax);
      const tiers = sv === 2 ? 3 : sv === 1 ? 5 : 4;
      for (let k = 0; k < tiers; k++) {
        const w = L * (0.13 - k * 0.012), bb = B * (0.86 - k * 0.04), y = ad + k * 2.9;
        white.addLocal(W, ax - k * 0.6, y, 0, w, 2.9, bb, 0, sup);
        for (const side of [-1, 1]) glass.addLocal(W, ax - k * 0.6, y + 1.2, side * (bb / 2 + 0.03), w * 0.86, 0.9, 0.06);
        glass.addLocal(W, ax - k * 0.6 + w / 2 + 0.03, y + 1.2, 0, 0.06, 0.9, bb * 0.8);
      }
      const bridgeY = ad + tiers * 2.9;
      white.addLocal(W, ax - 1.2, bridgeY, 0, L * 0.09, 2.6, B * 1.08, 0, sup); // bridge with wings
      glass.addLocal(W, ax - 1.2 + L * 0.045 + 0.04, bridgeY + 1.0, 0, 0.08, 1.2, B * 0.9);
      // funnel: tapered, cobalt band, soot at the top
      const fx = ax - L * (sv === 1 ? 0.1 : 0.07);
      // funnel proportions differ per ship: squat, standard, or a tall thin stack
      const fh = L * (sv === 2 ? 0.13 : sv === 1 ? 0.06 : 0.08), fw = L * (sv === 2 ? 0.03 : sv === 1 ? 0.07 : 0.05);
      white.addLocal(W, fx, bridgeY - 2.9, 0, fw, fh, fw * 0.85, 0, faded(s.hull === P.oxide ? P.cobalt : P.oxide, 0.25, P.taupe));
      white.addLocal(W, fx, bridgeY - 2.9 + fh * 0.68, 0, fw * 1.04, L * 0.012, fw * 0.88, 0, faded(P.salt, 0.1));
      white.addLocal(W, fx, bridgeY - 2.9 + fh, 0, fw, 0.8, fw * 0.85, 0, faded(P.ink, 0.2));
      // radar mast on the bridge, lifeboats on davits
      steel.addLocal(W, ax - 1.5, bridgeY + 2.6, 0, 0.4, L * 0.07, 0.4, 0, faded(P.salt, 0.2));
      steel.addLocal(W, ax - 1.5, bridgeY + 2.6 + L * 0.05, 0, 0.2, 0.2, B * 0.5, 0, faded(P.salt, 0.2));
      for (const side of [-1, 1]) {
        lifeboat.addLocal(W, ax + 1, ad + 6.6, side * (B * 0.47), 7, 7, 7, 0, faded(P.apricot, 0.25));
        for (const dx of [-2.4, 3.6]) steel.addLocal(W, ax + dx, ad + 5.8, side * (B * 0.45), 0.25, 3.2, 0.25, 0, faded(P.oxide, 0.3));
      }
      // fore mast
      steel.addLocal(W, L * 0.42, dk(L * 0.42) + 2.4, 0, 0.5, L * 0.09, 0.5, 0, faded(P.salt, 0.2));
    } else if (s.kind === 'ferry') {
      for (let k = 0; k < 3; k++) {
        const w = L * (0.62 - k * 0.12), bb = B * (0.94 - k * 0.07), y = dk(0) + k * 3.2, xo = -L * 0.04 - k * L * 0.02;
        white.addLocal(W, xo, y, 0, w, 3.2, bb, 0, sup);
        for (const side of [-1, 1]) glass.addLocal(W, xo, y + 1.1, side * (bb / 2 + 0.03), w * 0.92, 1.3, 0.06);
        // rounded front to each deck
        cyl.addLocal(W, xo + w / 2, y, 0, bb * 0.5, 3.2, bb, 0, sup);
        // promenade rail on each deck
        for (const side of [-1, 1]) steel.addLocal(W, xo, y + 3.2, side * (bb / 2 - 0.1), w, 0.08, 0.08, 0, faded(P.salt, 0.2));
      }
      for (const fx of [-L * 0.2, -L * 0.1]) {
        white.addLocal(W, fx, dk(0) + 9.6, 0, L * 0.05, 7, L * 0.04, 0, faded(P.apricot, 0.25));
        white.addLocal(W, fx, dk(0) + 16.6, 0, L * 0.05, 0.9, L * 0.04, 0, faded(P.ink, 0.2));
      }
      for (const side of [-1, 1]) for (let k = 0; k < 4; k++) lifeboat.addLocal(W, -L * 0.25 + k * L * 0.1, dk(0) + 3.6, side * (B * 0.5 + 0.6), 6, 6, 6, 0, faded(P.apricot, 0.2));
    } else {
      // trawler: wheelhouse forward, net drum and stern gantry aft, mast with crosstree
      const wx = L * 0.12;
      white.addLocal(W, wx, dk(wx), 0, L * 0.16, L * 0.06, B * 0.7, 0, sup);
      white.addLocal(W, wx + 0.5, dk(wx) + L * 0.06, 0, L * 0.11, L * 0.045, B * 0.6, 0, sup);
      glass.addLocal(W, wx + 0.5 + L * 0.055 + 0.03, dk(wx) + L * 0.075, 0, 0.06, L * 0.018, B * 0.5);
      for (const side of [-1, 1]) glass.addLocal(W, wx + 0.5, dk(wx) + L * 0.075, side * (B * 0.3 + 0.03), L * 0.09, L * 0.018, 0.06);
      steel.addLocal(W, wx - L * 0.02, dk(wx) + L * 0.1, 0, 0.5, L * 0.18, 0.5, 0, faded(P.oxide, 0.3));
      steel.addLocal(W, wx - L * 0.02, dk(wx) + L * 0.24, 0, 0.3, 0.3, B * 0.7, 0, faded(P.oxide, 0.3));
      const gx = -L * 0.44;
      for (const side of [-1, 1]) ochre.addLocal(W, gx, dk(gx), side * B * 0.38, 0.7, L * 0.1, 0.7, 0, 0xffffff);
      ochre.addLocal(W, gx, dk(gx) + L * 0.1, 0, 0.7, 0.7, B * 0.8, 0, 0xffffff);
      cyl.addLocal(W, -L * 0.28, dk(-L * 0.28) + 0.4, 0, 3.2, B * 0.6, 3.2, 0, faded(P.mint, 0.3, P.taupe), Math.PI / 2);
    }
    colliders.push({ cx: s.x, cy: ground + D * 0.4, cz: s.z, hx: L * 0.46, hy: D * 0.7, hz: B * 0.46, rotY: s.yaw });
  }
  for (const b of [white, rust, glass, steel, ochre, cyl, lifeboat, salt, scour]) if (b.count) group.add(b.build());
  flushGround(group);
  const deckMesh = new THREE.Mesh(mergeGeometries(decks)!, deckMat);
  deckMesh.castShadow = deckMesh.receiveShadow = true;
  group.add(deckMesh);
  return { group, colliders };
}

function side(x: number) { return Math.sin(x) > 0 ? 1 : -1; }
