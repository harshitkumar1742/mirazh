import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { P } from '../core/palette';
import { globalUniforms } from '../render/weathered';

/**
 * Characters (planning/04-characters-spec.md, art direction §2.6). Read at 40–60 px tall: silhouette first.
 * Art-house proportions (~7.5 heads), lathe-turned clothing (coats that flare at the hem, tapered trousers,
 * capsule sleeves), mitt hands, shoes with a toe, ovoid heads with hair masses and hats, no faces — only a
 * nose plane and a shadowed eye band so a head has a direction. Faded print colours with one accent each.
 * A procedural rig only: pelvis → torso → neck → head, shoulder → elbow, hip → knee → ankle.
 * Each bone is ONE merged mesh with vertex colours on ONE shared material (~12 draw calls per character).
 *
 * Written exception to weathered(): characters move between the city and the Floor, so they must not carry
 * the world-space tide line. They use a four-band toon ramp (flat painted clothing, like a hand-tinted print)
 * with a warm rim by day and a sodium rim plus a small lift at night, so figures stay readable after dark.
 * Proportions are elongated (~8 heads, long legs, narrow shoulders): deliberate figures, not mannequins.
 */

export type CharKind = 'protagonist' | 'fisherman' | 'kioskKeeper' | 'mechanic' | 'pilot' | 'widow' | 'boy'
  | 'ferryClerk' | 'saltHarvester' | 'policeman'
  // filmi homages (archetypes only, no likeness): the muscle hero, the romantic hero, the everyman, the brooder
  | 'salman' | 'shahrukh' | 'raju' | 'robert';
/** flee = panicked run (arms up); down = ragdoll-lite fall onto the back (falls away from where it faces), any other action gets back up */
export type CharAction = 'idle' | 'walk' | 'run' | 'sit' | 'fish' | 'talk' | 'wave' | 'flee' | 'down';

export interface Character {
  group: THREE.Group; // feet at y=0, facing +x like cars
  kind: CharKind;
  setAction(a: CharAction): void;
  update(dt: number, speed: number): void; // procedural gait from speed (m/s)
  /** world point the head turns toward (null = straight ahead) */
  lookAt(p: THREE.Vector3 | null): void;
  /** when true the character animates itself every frame (placed NPCs); set false when gameplay drives it */
  autoUpdate: boolean;
  dispose(): void;
}

let sharedMat: THREE.MeshToonMaterial | null = null;
let toonRamp: THREE.DataTexture | null = null;
/** Four soft bands: painted, not shaded. Shared with the street crowd (people.ts). */
export function figureRamp() {
  if (toonRamp) return toonRamp;
  const v = [92, 150, 205, 255];
  const d = new Uint8Array(v.length * 4);
  v.forEach((x, i) => { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = x; d[i * 4 + 3] = 255; });
  toonRamp = new THREE.DataTexture(d, v.length, 1, THREE.RGBAFormat);
  toonRamp.minFilter = toonRamp.magFilter = THREE.LinearFilter; // soft band edges, like a print with slight ink spread
  toonRamp.needsUpdate = true;
  return toonRamp;
}
/**
 * GLSL for the figure rim: a warm rim by day (figures separate from the bright salt), and at dusk/night a
 * stronger sodium-tinted rim plus a small lift so a figure never sinks into the dark. Shared with people.ts.
 */
export const FIGURE_RIM_GLSL = /* glsl */ `
  { float ndv = clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0);
    float rim = pow(1.0 - ndv, 2.6);
    vec3 warm = mix(vec3(1.0, 0.84, 0.64), vec3(1.0, 0.62, 0.3), uDusk);
    totalEmissiveRadiance += warm * rim * (0.2 + uDusk * 0.55 + uNight * 0.5) * (diffuseColor.rgb + 0.25);
    totalEmissiveRadiance += diffuseColor.rgb * (uDusk * 0.06 + uNight * 0.1); }`;
export function figureMaterialPatch(sh: THREE.WebGLProgramParametersWithUniforms) {
  sh.uniforms.uDusk = globalUniforms.uDusk;
  sh.uniforms.uNight = globalUniforms.uNight;
  sh.fragmentShader = 'uniform float uDusk, uNight;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + FIGURE_RIM_GLSL);
}
function mat() {
  if (sharedMat) return sharedMat;
  const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: figureRamp() });
  m.onBeforeCompile = figureMaterialPatch;
  m.customProgramCacheKey = () => 'mz-char-toon';
  return (sharedMat = m);
}

/** Collects coloured primitives for one bone, merged into a single mesh. */
class Part {
  geos: THREE.BufferGeometry[] = [];
  add(g: THREE.BufferGeometry, color: number) {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal'].includes(k)) n.deleteAttribute(k);
    if (!n.attributes.normal) n.computeVertexNormals();
    const c = new THREE.Color(color);
    const arr = new Float32Array(n.attributes.position.count * 3);
    for (let i = 0; i < arr.length; i += 3) { arr[i] = c.r; arr[i + 1] = c.g; arr[i + 2] = c.b; }
    n.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    this.geos.push(n);
    return this;
  }
  mesh() {
    const m = new THREE.Mesh(this.geos.length ? mergeGeometries(this.geos)! : new THREE.BufferGeometry(), mat());
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }
}

// ---- shape helpers (forward = +z, up = +y) ----
/** lathe from a profile of [radius, y] pairs (bottom → top); zs squashes front-back */
function lathe(profile: [number, number][], zs = 1, seg = 16) {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001), y)), seg);
  g.scale(1, 1, zs);
  g.computeVertexNormals();
  return g;
}
/** a tapered capsule hanging down from y=0 to y=−len */
function capsule(r0: number, r1: number, len: number, zs = 1) {
  const pts: [number, number][] = [];
  const n = 6;
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI / 2; pts.push([r1 * Math.sin(a), -len - r1 * Math.cos(a) + r1 * 0.2]); }
  pts.push([r1, -len * 0.5]);
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI / 2; pts.push([r0 * Math.cos(a), r0 * Math.sin(a) * 0.6]); }
  return lathe(pts, zs, 10);
}
const ovoid = (rx: number, ry: number, rz: number) => new THREE.SphereGeometry(1, 16, 12).scale(rx, ry, rz);
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);

interface Look {
  height: number; female: boolean; build: number; stoop: number;
  skin: number; hair: number; top: number; trim: number; bottom: number; shoe: number; hat: number; accent: number;
  coat: 'jacket' | 'longcoat' | 'oilskin' | 'overalls' | 'dress' | 'peacoat' | 'shirt' | 'greatcoat' | 'apron' | 'clerk' | 'vest' | 'bigshirt';
  head: 'flatcap' | 'knitcap' | 'headscarf' | 'cap' | 'captain' | 'bare' | 'peaked' | 'straw' | 'visor' | 'shades' | 'tousled';
  scarf: boolean;
  prop?: 'rod' | 'kite' | 'bag' | 'wrench' | 'ledger' | 'rake' | 'baton' | 'glass';
  /** standing attitude when idle: chest-out swagger, arms flung wide, hands in pockets */
  pose?: 'swagger' | 'arms' | 'brood';
  collarUp?: boolean;
}

const fade = (c: number, k: number, to: number = P.bone) => new THREE.Color(c).lerp(new THREE.Color(to), k).getHex();
const darker = (c: number, k: number) => new THREE.Color(c).lerp(new THREE.Color(P.ink), k).getHex();
/** chalky, desaturated skin: apricot bleached toward bone, then shaded toward taupe (shared with the crowd) */
export const SKIN = fade(fade(P.apricot, 0.4, P.bone), 0.3, P.taupe);
const HAIR = fade(P.ink, 0.35, P.taupe);

const LOOKS: Record<CharKind, Look> = {
  // the driver: work jacket in faded olive, darker trousers, a sulfur scarf (her one accent), flat cap
  protagonist: { height: 1.74, female: true, build: 0.92, stoop: 0, skin: SKIN, hair: HAIR, top: fade(P.mint, 0.25, P.taupe), trim: darker(fade(P.mint, 0.3, P.taupe), 0.25), bottom: darker(fade(P.taupe, 0.1), 0.35), shoe: darker(P.taupe, 0.6), hat: darker(fade(P.taupe, 0.2), 0.45), accent: P.sulfur, coat: 'jacket', head: 'flatcap', scarf: true },
  // Old Anzor: a knee-length oilskin bleached to straw, rubber boots, a knitted cap; a stoop from forty years at the rail
  fisherman: { height: 1.76, female: false, build: 1.08, stoop: 0.16, skin: SKIN, hair: fade(P.salt, 0.2, P.taupe), top: fade(P.sulfur, 0.55, P.bone), trim: fade(P.sulfur, 0.62, P.taupe), bottom: darker(P.taupe, 0.35), shoe: darker(P.taupe, 0.65), hat: fade(P.cobalt, 0.55, P.bone), accent: fade(P.cobalt, 0.45, P.bone), coat: 'oilskin', head: 'knitcap', scarf: false, prop: 'rod' },
  // Dilnoza: a mint headscarf (accent), a long dress in faded apricot under a bone cardigan
  kioskKeeper: { height: 1.66, female: true, build: 0.86, stoop: 0, skin: SKIN, hair: HAIR, top: fade(P.bone, 0.1, P.salt), trim: fade(P.taupe, 0.3), bottom: fade(P.apricot, 0.4, P.taupe), shoe: darker(P.taupe, 0.55), hat: fade(P.mint, 0.15, P.bone), accent: P.mint, coat: 'dress', head: 'headscarf', scarf: false },
  // Teodor: workshop overalls in faded cobalt-grey, an oxide cap (accent), a wrench
  mechanic: { height: 1.8, female: false, build: 1.08, stoop: 0.05, skin: SKIN, hair: HAIR, top: fade(P.cobalt, 0.55, P.taupe), trim: darker(fade(P.cobalt, 0.55, P.taupe), 0.25), bottom: fade(P.cobalt, 0.55, P.taupe), shoe: darker(P.taupe, 0.6), hat: fade(P.oxide, 0.45, P.taupe), accent: fade(P.oxide, 0.45, P.taupe), coat: 'overalls', head: 'cap', scarf: false, prop: 'wrench' },
  // the pilot with no harbour: navy peacoat, white-topped cap, brass buttons (accent)
  pilot: { height: 1.8, female: false, build: 1.0, stoop: 0.06, skin: SKIN, hair: fade(P.salt, 0.3, P.taupe), top: darker(fade(P.cobalt, 0.5, P.taupe), 0.3), trim: darker(fade(P.cobalt, 0.5, P.taupe), 0.45), bottom: darker(P.taupe, 0.5), shoe: darker(P.taupe, 0.7), hat: P.salt, accent: fade(P.sulfur, 0.2), coat: 'peacoat', head: 'captain', scarf: false },
  // the widow: a long coat and headscarf in soft ink, a string bag of bread (the pale accent)
  widow: { height: 1.62, female: true, build: 0.84, stoop: 0.12, skin: SKIN, hair: HAIR, top: darker(fade(P.taupe, 0.1), 0.5), trim: darker(fade(P.taupe, 0.1), 0.6), bottom: darker(fade(P.taupe, 0.1), 0.55), shoe: darker(P.taupe, 0.7), hat: darker(fade(P.taupe, 0.2), 0.4), accent: P.salt, coat: 'longcoat', head: 'headscarf', scarf: false, prop: 'bag' },
  // the boy: shorts, a sailor-striped shirt, bare head, a kite on a long string (oxide accent)
  // the ferry clerk: a cobalt-grey waistcoat over a salt shirt, sleeve garters, a green eyeshade, a ledger and stamp
  ferryClerk: { height: 1.78, female: false, build: 0.88, stoop: 0.1, skin: SKIN, hair: fade(P.ink, 0.5, P.taupe), top: P.salt, trim: darker(fade(P.cobalt, 0.6, P.taupe), 0.2), bottom: darker(fade(P.cobalt, 0.6, P.taupe), 0.35), shoe: darker(P.taupe, 0.7), hat: fade(P.mint, 0.1, P.shadowTeal), accent: P.oxide, coat: 'clerk', head: 'visor', scarf: false, prop: 'ledger' },
  // the salt-harvester: a wide straw hat, a long bleached apron over cobalt work clothes, a salt rake on the shoulder
  saltHarvester: { height: 1.7, female: true, build: 0.94, stoop: 0.08, skin: fade(fade(P.apricot, 0.3, P.bone), 0.3, P.oxide), hair: HAIR, top: fade(P.cobalt, 0.45, P.bone), trim: fade(P.cobalt, 0.35, P.taupe), bottom: fade(P.cobalt, 0.5, P.taupe), shoe: fade(P.salt, 0.25, P.taupe), hat: fade(P.sulfur, 0.55, P.bone), accent: P.salt, coat: 'apron', head: 'straw', scarf: false, prop: 'rake' },
  // the port policeman: a long ink-taupe greatcoat with a belt, a peaked cap with a sulfur band, an amber armband
  policeman: { height: 1.86, female: false, build: 1.04, stoop: -0.04, skin: SKIN, hair: HAIR, top: darker(fade(P.taupe, 0.15, P.shadowTeal), 0.42), trim: darker(P.taupe, 0.7), bottom: darker(fade(P.taupe, 0.15, P.shadowTeal), 0.5), shoe: darker(P.taupe, 0.8), hat: darker(fade(P.taupe, 0.15, P.shadowTeal), 0.5), accent: P.sulfur, coat: 'greatcoat', head: 'peaked', scarf: false, prop: 'baton' },
  // Salman, the muscle hero: a tight vest, bare arms, a silver bracelet, sunglasses, jeans
  salman: { height: 1.82, female: false, build: 1.3, stoop: -0.06, skin: SKIN, hair: darker(HAIR, 0.3), top: darker(fade(P.taupe, 0.1), 0.6), trim: darker(P.taupe, 0.7), bottom: fade(P.cobalt, 0.4, P.taupe), shoe: darker(P.taupe, 0.7), hat: P.ink, accent: fade(P.skyEnamel, 0.5, P.salt), coat: 'vest', head: 'shades', scarf: false, pose: 'swagger' },
  // Shahrukh, the romantic hero: a long coat, a long scarf (apricot accent), arms flung wide at the end of the pier
  shahrukh: { height: 1.76, female: false, build: 0.94, stoop: -0.08, skin: SKIN, hair: darker(HAIR, 0.3), top: darker(fade(P.taupe, 0.2, P.shadowTeal), 0.45), trim: darker(P.taupe, 0.65), bottom: darker(P.taupe, 0.55), shoe: darker(P.taupe, 0.75), hat: P.ink, accent: fade(P.apricot, 0.1, P.oxide), coat: 'longcoat', head: 'tousled', scarf: true, pose: 'arms' },
  // Raju, the everyman: a cap, a shirt two sizes too big in faded sulfur check, a glass of chai
  raju: { height: 1.66, female: false, build: 0.88, stoop: 0.04, skin: SKIN, hair: HAIR, top: fade(P.sulfur, 0.5, P.bone), trim: fade(P.oxide, 0.35, P.bone), bottom: fade(P.taupe, 0.15), shoe: darker(P.taupe, 0.5), hat: fade(P.oxide, 0.25, P.taupe), accent: fade(P.oxide, 0.15), coat: 'bigshirt', head: 'cap', scarf: false, prop: 'glass' },
  // Robert, the brooder: pale, lanky, tousled dark hair, a long black coat with the collar up
  robert: { height: 1.88, female: false, build: 0.84, stoop: 0.07, skin: fade(SKIN, 0.55, P.salt), hair: darker(HAIR, 0.55), top: darker(P.taupe, 0.82), trim: darker(P.taupe, 0.9), bottom: darker(P.taupe, 0.8), shoe: P.ink, hat: P.ink, accent: darker(P.taupe, 0.7), coat: 'longcoat', head: 'tousled', scarf: false, pose: 'brood', collarUp: true },
  boy: { height: 1.34, female: false, build: 0.82, stoop: 0, skin: SKIN, hair: HAIR, top: P.salt, trim: fade(P.cobalt, 0.35, P.bone), bottom: fade(P.taupe, 0.15), shoe: darker(P.taupe, 0.5), hat: P.salt, accent: fade(P.oxide, 0.2), coat: 'shirt', head: 'bare', scarf: false, prop: 'kite' },
};

export function createCharacter(kind: CharKind): Character {
  const L = LOOKS[kind];
  const H = L.height;
  const child = kind === 'boy';
  const headH = H / (child ? 6.4 : 8.1);
  const k = H / 1.75;
  const legLen = H * (child ? 0.48 : 0.535), thighLen = legLen * 0.5, shinLen = legLen * 0.46, footH = legLen * 0.04;
  const torsoLen = H - legLen - headH - 0.06 * k, neck = 0.06 * k;
  const headR = headH * 0.47;
  const shoulderW = (L.female ? 0.158 : 0.188) * k * L.build, hipW = (L.female ? 0.1 : 0.088) * k * L.build;
  const upperArm = 0.31 * k, foreArm = 0.285 * k;

  const group = new THREE.Group();
  // fall pivots at the feet (ragdoll-lite knock-down); body is built facing +z and turned to face +x
  const fall = new THREE.Group();
  group.add(fall);
  const body = new THREE.Group();
  body.rotation.y = Math.PI / 2;
  fall.add(body);

  // ---- bones ----
  const pelvis = new THREE.Group(); pelvis.position.y = legLen; body.add(pelvis);
  const torso = new THREE.Group(); pelvis.add(torso);
  const neckJ = new THREE.Group(); neckJ.position.y = torsoLen; torso.add(neckJ);
  const head = new THREE.Group(); head.position.y = neck; neckJ.add(head);
  const sh = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * shoulderW, torsoLen - 0.05 * k, 0); torso.add(g); return g; });
  const elbow = sh.map((g) => { const e = new THREE.Group(); e.position.y = -upperArm; g.add(e); return e; });
  const hip = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * hipW, 0, 0); pelvis.add(g); return g; });
  const knee = hip.map((g) => { const e = new THREE.Group(); e.position.y = -thighLen; g.add(e); return e; });
  const ankle = knee.map((g) => { const e = new THREE.Group(); e.position.y = -shinLen; g.add(e); return e; });

  const torsoP = new Part(), headP = new Part(), pelvisP = new Part(), skirtP = new Part();
  const uaP = [new Part(), new Part()], faP = [new Part(), new Part()], thP = [new Part(), new Part()], shP = [new Part(), new Part()], ftP = [new Part(), new Part()];
  const T = torsoLen, sw = shoulderW, hw = hipW;

  // ---- torso: a turned profile, waist → chest → rounded shoulders → collar ----
  const chest = L.female ? 0.95 : 1.0;
  torsoP.add(lathe([
    [hw * 1.75, -0.02], [hw * 1.7, T * 0.18], [sw * 0.82 * chest, T * 0.5], [sw * 0.98, T * 0.78],
    [sw * 1.02, T * 0.88], [sw * 0.8, T * 0.97], [0.075 * k, T * 1.0], [0.06 * k, T * 1.03],
  ], 0.62), L.top);
  // shoulder caps so the arm joins round, not at a corner
  for (const s of [-1, 1]) torsoP.add(ovoid(0.065 * k * L.build, 0.06 * k, 0.06 * k).translate(s * sw * 0.9, T * 0.9, 0), L.top);
  if (L.coat === 'jacket') {
    torsoP.add(lathe([[hw * 2.0, -0.12 * k], [hw * 1.95, 0.02], [hw * 1.75, 0.05 * k]], 0.66), L.top); // jacket hem over the hips
    torsoP.add(box(0.012, T * 0.85, 0.01).translate(0, T * 0.45, sw * 0.62 * 0.98), L.trim); // zip
    for (const s of [-1, 1]) torsoP.add(box(0.1 * k, 0.07 * k, 0.012).translate(s * 0.075 * k, T * 0.32, hw * 1.85 * 0.66), L.trim); // pockets
    torsoP.add(lathe([[0.085 * k, T * 0.96], [0.095 * k, T * 1.06]], 0.8), L.trim); // collar
  }
  if (L.coat === 'overalls') {
    for (const s of [-1, 1]) torsoP.add(box(0.035 * k, T * 0.55, 0.012).translate(s * 0.07 * k, T * 0.7, sw * 0.6), L.trim);
    torsoP.add(box(0.17 * k, 0.15 * k, 0.012).translate(0, T * 0.42, sw * 0.58), L.trim);
  }
  if (L.coat === 'peacoat') {
    for (let i = 0; i < 3; i++) for (const s of [-1, 1]) torsoP.add(ovoid(0.011 * k, 0.011 * k, 0.006).translate(s * 0.055 * k, T * (0.3 + i * 0.17), sw * 0.62), L.accent);
    torsoP.add(lathe([[0.09 * k, T * 0.94], [0.11 * k, T * 1.05]], 0.85), L.trim); // turned-up collar
  }
  if (L.coat === 'shirt') for (let i = 0; i < 6; i++) torsoP.add(lathe([[sw * 0.85 + 0.004, T * (0.15 + i * 0.13)], [sw * 0.9 + 0.004, T * (0.15 + i * 0.13) + 0.025 * k]], 0.64), L.trim);
  if (L.coat === 'dress') torsoP.add(lathe([[hw * 1.85, T * 0.05], [sw * 0.9, T * 0.6], [sw * 1.0, T * 0.85], [0.08 * k, T * 0.98]], 0.66), L.top); // cardigan
  if (L.coat === 'oilskin') torsoP.add(lathe([[0.08 * k, T * 0.95], [0.1 * k, T * 1.1]], 0.9), L.trim); // high collar
  if (L.coat === 'greatcoat') {
    // double-breasted greatcoat: two button rows, a belt, epaulettes, a stand collar
    for (let i = 0; i < 4; i++) for (const s of [-1, 1]) torsoP.add(ovoid(0.012 * k, 0.012 * k, 0.006).translate(s * 0.06 * k, T * (0.12 + i * 0.2), sw * 0.63), L.accent);
    torsoP.add(lathe([[hw * 1.82, T * 0.02], [hw * 1.82, T * 0.1]], 0.66), L.trim); // belt
    torsoP.add(box(0.05 * k, 0.04 * k, 0.014).translate(0, T * 0.06, hw * 1.82 * 0.66), L.accent); // buckle
    for (const s of [-1, 1]) torsoP.add(box(0.1 * k, 0.018, 0.06 * k).translate(s * sw * 0.78, T * 0.99, 0), L.trim); // epaulettes
    torsoP.add(lathe([[0.08 * k, T * 0.95], [0.085 * k, T * 1.08]], 0.85), L.trim);
  }
  if (L.coat === 'clerk') {
    // a waistcoat over the shirt, a narrow tie, four small buttons
    torsoP.add(lathe([[hw * 1.8, -0.04 * k], [sw * 0.86, T * 0.5], [sw * 0.92, T * 0.74], [0.09 * k, T * 0.86]], 0.66), L.trim);
    torsoP.add(box(0.022 * k, T * 0.3, 0.01).translate(0, T * 0.8, sw * 0.6), L.accent);
    for (let i = 0; i < 4; i++) torsoP.add(ovoid(0.009 * k, 0.009 * k, 0.005).translate(0, T * (0.12 + i * 0.12), sw * 0.6), P.bone);
    torsoP.add(lathe([[0.07 * k, T * 0.96], [0.08 * k, T * 1.04]], 0.85), L.top); // shirt collar
  }
  if (L.coat === 'apron') {
    // a bib apron, bleached by brine, tied at the back
    torsoP.add(box(sw * 1.05, T * 0.62, 0.014).translate(0, T * 0.5, sw * 0.6), L.accent);
    for (const s of [-1, 1]) torsoP.add(box(0.02 * k, T * 0.3, 0.012).rotateZ(s * 0.35).translate(s * sw * 0.35, T * 0.88, sw * 0.5), L.accent);
    torsoP.add(lathe([[0.075 * k, T * 0.96], [0.085 * k, T * 1.04]], 0.85), L.trim);
  }
  if (L.coat === 'vest') {
    // a tight vest cut away at the shoulders: bare shoulder caps and collarbones over the top colour
    for (const s of [-1, 1]) torsoP.add(ovoid(0.072 * k * L.build, 0.066 * k, 0.066 * k).translate(s * sw * 0.92, T * 0.9, 0), L.skin);
    torsoP.add(ovoid(sw * 0.5, T * 0.09, sw * 0.5).translate(0, T * 0.97, sw * 0.1), L.skin);
    torsoP.add(lathe([[hw * 1.84, T * 0.0], [hw * 1.84, T * 0.07]], 0.66), L.trim); // belt
    torsoP.add(box(0.05 * k, 0.04 * k, 0.014).translate(0, T * 0.035, hw * 1.84 * 0.66), L.accent); // buckle
  }
  if (L.coat === 'bigshirt') {
    // two sizes too big: a wide hem hanging over the hips, a soft collar, a chest pocket, check lines
    torsoP.add(lathe([[hw * 2.5, -0.2 * k], [hw * 2.45, 0.0], [sw * 1.08, T * 0.5], [sw * 1.1, T * 0.8], [0.085 * k, T * 0.97]], 0.7), L.top);
    for (let i = 0; i < 4; i++) torsoP.add(lathe([[sw * 1.1 + 0.004, T * (0.12 + i * 0.2)], [sw * 1.1 + 0.004, T * (0.12 + i * 0.2) + 0.014 * k]], 0.7), L.trim);
    torsoP.add(lathe([[0.085 * k, T * 0.95], [0.105 * k, T * 1.03]], 0.85), L.top);
    torsoP.add(box(0.075 * k, 0.07 * k, 0.012).translate(-0.07 * k, T * 0.66, sw * 1.1 * 0.7 * 0.93), L.trim);
  }
  if (L.collarUp) torsoP.add(lathe([[0.085 * k, T * 0.93], [0.125 * k, T * 1.13]], 0.9), L.top); // collar turned up to the ears
  if (L.scarf) {
    torsoP.add(new THREE.TorusGeometry(0.07 * k, 0.03 * k, 8, 16).rotateX(Math.PI / 2).scale(1, 1, 0.85).translate(0, T * 0.99, 0), L.accent);
    // one tail over the chest, one trailing down the back (the back one lifts with speed: see update)
    torsoP.add(box(0.06 * k, 0.3 * k, 0.02 * k).translate(0.05 * k, T * 0.82, sw * 0.6), L.accent);
  }
  let scarfTail: THREE.Mesh | null = null;
  if (L.scarf) {
    const st = new Part().add(box(0.055 * k, 0.36 * k, 0.018 * k).translate(0, -0.18 * k, 0), L.accent);
    scarfTail = st.mesh();
    scarfTail.position.set(-0.04 * k, T * 0.98, -sw * 0.5);
    torso.add(scarfTail);
  }

  // ---- pelvis: long coats flare to the hem (they hang from the pelvis and don't swing with the legs) ----
  const coatLen: Record<Look['coat'], number> = { vest: 0, bigshirt: 0, jacket: 0, overalls: 0, shirt: 0, clerk: 0, apron: 0, peacoat: legLen * 0.42, oilskin: legLen * 0.62, longcoat: legLen * 0.76, dress: legLen * 0.8, greatcoat: legLen * 0.7 };
  const cl = coatLen[L.coat];
  if (cl > 0) {
    const col = L.coat === 'dress' ? L.bottom : L.top;
    skirtP.add(lathe([[hw * 2.45, -cl], [hw * 2.5, -cl + 0.03], [hw * 2.05, -cl * 0.4], [hw * 1.8, 0.03]], 0.74, 18), col);
    skirtP.add(lathe([[hw * 2.47, -cl - 0.015], [hw * 2.52, -cl + 0.02]], 0.75, 18), L.coat === 'dress' ? darker(col, 0.15) : L.trim); // hem band
  } else {
    pelvisP.add(lathe([[hw * 1.95, -0.1 * k], [hw * 2.0, -0.02], [hw * 1.8, 0.04]], 0.7), L.coat === 'overalls' ? L.top : L.bottom);
  }
  if (L.coat === 'apron') {
    // the apron's skirt: a flat front panel to the shin, hung from the pelvis (it stays put while the legs swing)
    skirtP.add(box(hw * 3.4, legLen * 0.72, 0.016).translate(0, -legLen * 0.36 + 0.03, hw * 1.55), L.accent);
    skirtP.add(box(hw * 3.42, 0.03 * k, 0.018).translate(0, -legLen * 0.72 + 0.03, hw * 1.56), darker(L.accent, 0.12));
  }

  // ---- head: ovoid skull, jaw, neck; a nose plane and a shadowed eye band so it has a front; hair and hats ----
  headP.add(capsule(0.04 * k, 0.045 * k, neck + 0.02).translate(0, neck + 0.01, 0), L.skin);
  headP.add(ovoid(headR * 0.86, headR, headR * 0.95).translate(0, headR * 1.05, 0), L.skin);
  headP.add(ovoid(headR * 0.62, headR * 0.5, headR * 0.7).translate(0, headR * 0.45, headR * 0.12), L.skin); // jaw
  headP.add(new THREE.ConeGeometry(headR * 0.14, headR * 0.34, 4).rotateX(Math.PI / 2).translate(0, headR * 0.92, headR * 0.98), darker(L.skin, 0.05)); // nose plane
  headP.add(ovoid(headR * 0.66, headR * 0.12, headR * 0.3).translate(0, headR * 1.18, headR * 0.72), darker(L.skin, 0.28)); // eye-shadow band
  const hairBack = () => headP.add(ovoid(headR * 0.9, headR * 0.82, headR * 0.82).translate(0, headR * 1.12, -headR * 0.18), L.hair);
  const brim = (w: number, d: number, y: number, z: number, col: number) => headP.add(ovoid(w, 0.008, d).translate(0, y, z), col);
  if (L.head === 'flatcap') {
    hairBack();
    headP.add(ovoid(headR * 0.95, headR * 0.42, headR * 1.08).translate(0, headR * 1.62, headR * 0.06), L.hat);
    brim(headR * 0.72, headR * 0.45, headR * 1.48, headR * 0.86, L.hat);
  } else if (L.head === 'knitcap') {
    headP.add(lathe([[headR * 0.95, headR * 1.2], [headR * 0.97, headR * 1.55], [headR * 0.8, headR * 2.0], [headR * 0.3, headR * 2.15], [0.001, headR * 2.16]], 1), L.hat);
    headP.add(lathe([[headR * 0.99, headR * 1.15], [headR * 0.99, headR * 1.45]], 1), darker(L.hat, 0.12)); // turned-up brim
    headP.add(ovoid(headR * 0.5, headR * 0.35, headR * 0.3).translate(0, headR * 0.7, headR * 0.6), L.hair); // beard
  } else if (L.head === 'headscarf') {
    headP.add(ovoid(headR * 0.98, headR * 1.08, headR * 1.02).translate(0, headR * 1.12, -headR * 0.06), L.hat);
    headP.add(lathe([[0.001, -headR * 0.35], [headR * 0.35, headR * 0.1], [headR * 0.5, headR * 0.55]], 0.7).translate(0, 0, -headR * 0.7), L.hat); // the knot falling at the nape
  } else if (L.head === 'cap') {
    hairBack();
    headP.add(ovoid(headR * 0.92, headR * 0.55, headR * 0.98).translate(0, headR * 1.55, 0), L.hat);
    brim(headR * 0.6, headR * 0.55, headR * 1.42, headR * 0.95, L.hat);
  } else if (L.head === 'captain') {
    hairBack();
    headP.add(lathe([[headR * 0.95, headR * 1.38], [headR * 0.96, headR * 1.62], [headR * 1.15, headR * 1.92], [headR * 1.12, headR * 2.02], [0.001, headR * 2.04]], 1), L.hat);
    headP.add(lathe([[headR * 0.97, headR * 1.36], [headR * 0.97, headR * 1.62]], 1), darker(fade(P.cobalt, 0.4, P.taupe), 0.45)); // band
    brim(headR * 0.62, headR * 0.42, headR * 1.38, headR * 0.92, darker(P.taupe, 0.7));
  } else if (L.head === 'peaked') {
    // Authority cap: a wide flat crown, a sulfur band, a black patent peak
    hairBack();
    headP.add(lathe([[headR * 0.94, headR * 1.4], [headR * 0.95, headR * 1.62], [headR * 1.22, headR * 1.86], [headR * 1.2, headR * 1.95], [0.001, headR * 1.97]], 1), L.hat);
    headP.add(lathe([[headR * 0.965, headR * 1.4], [headR * 0.965, headR * 1.58]], 1), L.accent);
    brim(headR * 0.66, headR * 0.5, headR * 1.4, headR * 0.95, P.ink);
  } else if (L.head === 'straw') {
    // salt-pan hat: a low crown and a brim wide enough to shade the shoulders
    headP.add(ovoid(headR * 0.98, headR * 1.04, headR * 1.0).translate(0, headR * 1.1, -headR * 0.06), L.hair);
    headP.add(lathe([[headR * 2.5, headR * 1.48], [headR * 2.4, headR * 1.56], [headR * 0.95, headR * 1.66], [headR * 0.9, headR * 2.05], [0.001, headR * 2.12]], 1, 20), L.hat);
    headP.add(lathe([[headR * 0.93, headR * 1.64], [headR * 0.93, headR * 1.78]], 1, 20), L.trim); // ribbon
  } else if (L.head === 'visor') {
    // eyeshade on a band over neat hair
    headP.add(ovoid(headR * 0.92, headR * 0.74, headR * 0.98).translate(0, headR * 1.4, -headR * 0.06), L.hair);
    headP.add(lathe([[headR * 0.97, headR * 1.32], [headR * 0.97, headR * 1.44]], 1), L.hat);
    headP.add(ovoid(headR * 0.75, 0.01, headR * 0.6).rotateX(0.25).translate(0, headR * 1.36, headR * 0.92), L.hat);
  } else if (L.head === 'shades') {
    // short hair swept back, and dark glasses: one flat band across the eyes
    headP.add(ovoid(headR * 0.93, headR * 0.74, headR * 1.0).translate(0, headR * 1.44, -headR * 0.1), L.hair);
    headP.add(box(headR * 1.5, headR * 0.3, headR * 0.12).translate(0, headR * 1.18, headR * 0.86), L.hat);
    for (const s of [-1, 1]) headP.add(box(headR * 0.06, headR * 0.1, headR * 0.9).translate(s * headR * 0.8, headR * 1.2, headR * 0.4), L.hat);
  } else if (L.head === 'tousled') {
    // a mass of hair that has not seen a comb: a cap of hair plus tufts pushed up and to one side
    headP.add(ovoid(headR * 0.96, headR * 0.78, headR * 1.02).translate(0, headR * 1.44, -headR * 0.08), L.hair);
    for (const [tx, ty, tz, r] of [[-0.35, 1.95, 0.35, 0.42], [0.3, 2.0, 0.2, 0.46], [0.05, 2.05, -0.25, 0.44], [-0.5, 1.8, -0.2, 0.4], [0.55, 1.75, -0.1, 0.38], [0.1, 1.82, 0.62, 0.36]] as [number, number, number, number][])
      headP.add(ovoid(headR * r, headR * r * 0.8, headR * r).translate(headR * tx, headR * ty, headR * tz), L.hair);
  } else {
    headP.add(ovoid(headR * 0.92, headR * 0.72, headR * 0.98).translate(0, headR * 1.42, -headR * 0.06), L.hair); // short hair
  }

  // ---- arms: capsule sleeves, mitt hands ----
  for (const i of [0, 1]) {
    const sleeve = L.coat === 'shirt' ? L.top : L.top;
    const bare = L.coat === 'shirt' || L.coat === 'vest' || L.coat === 'bigshirt';
    uaP[i].add(capsule(0.055 * k * L.build, 0.047 * k * L.build, upperArm * 0.9, 0.95), L.coat === 'vest' ? L.skin : sleeve);
    if (L.coat === 'bigshirt') uaP[i].add(capsule(0.075 * k, 0.07 * k, upperArm * 0.62, 0.95), sleeve); // a short sleeve to the elbow, far too wide
    if (L.coat === 'vest' && i === 1) faP[i].add(lathe([[0.04 * k, -foreArm * 0.8], [0.043 * k, -foreArm * 0.72]], 1, 10), L.accent); // the bracelet
    if (L.coat === 'vest' || L.coat === 'bigshirt') faP[i].add(capsule(0.045 * k * Math.min(L.build, 1.15), 0.036 * k, foreArm * 0.85), L.skin);
    if (L.coat === 'shirt') faP[i].add(capsule(0.04 * k, 0.034 * k, foreArm * 0.85), L.skin);
    else if (!bare) faP[i].add(capsule(0.047 * k * L.build, 0.041 * k * L.build, foreArm * 0.82, 0.95), sleeve);
    if (!bare) faP[i].add(lathe([[0.043 * k, -foreArm * 0.82], [0.046 * k, -foreArm * 0.74]], 1, 10), L.trim); // cuff
    if (L.coat === 'clerk') uaP[i].add(lathe([[0.056 * k, -upperArm * 0.5], [0.056 * k, -upperArm * 0.42]], 1, 10), L.accent); // sleeve garters
    if (L.coat === 'greatcoat' && i === 0) uaP[i].add(lathe([[0.06 * k * L.build, -upperArm * 0.42], [0.06 * k * L.build, -upperArm * 0.22]], 1, 10), P.sodium); // amber Authority armband
    faP[i].add(ovoid(0.032 * k, 0.05 * k, 0.022 * k).translate(0, -foreArm * 0.9 - 0.03 * k, 0.004), L.skin); // mitt
    faP[i].add(ovoid(0.012 * k, 0.025 * k, 0.012 * k).rotateZ((i ? -1 : 1) * 0.6).translate((i ? -1 : 1) * 0.028 * k, -foreArm * 0.88 - 0.02 * k, 0.012 * k), L.skin); // thumb
  }

  // ---- legs: tapered trousers (wide), shoes with a toe ----
  for (const i of [0, 1]) {
    const tr = L.coat === 'shirt' ? L.bottom : L.coat === 'overalls' ? L.bottom : L.bottom;
    if (L.coat === 'shirt') {
      thP[i].add(capsule(0.072 * k, 0.062 * k, thighLen * 0.62), tr); // shorts
      thP[i].add(capsule(0.05 * k, 0.045 * k, thighLen * 0.98), L.skin);
      shP[i].add(capsule(0.045 * k, 0.034 * k, shinLen * 0.95), L.skin);
    } else {
      thP[i].add(capsule(0.085 * k, 0.07 * k, thighLen * 0.98, 0.95), tr);
      const boot = L.coat === 'oilskin';
      shP[i].add(capsule(0.07 * k, boot ? 0.065 * k : 0.072 * k, shinLen * 0.96, 0.95), boot ? L.shoe : tr);
      if (!boot && L.coat !== 'dress') shP[i].add(lathe([[0.074 * k, -shinLen * 0.98], [0.075 * k, -shinLen * 0.9]], 0.95, 10), darker(tr, 0.12)); // turn-up
    }
    // shoe: a heel block and a rounded toe, sole flat at the ankle joint's ground
    ftP[i].add(box(0.085 * k, footH * 1.6, 0.11 * k).translate(0, -footH * 0.2, -0.01 * k), L.shoe);
    ftP[i].add(ovoid(0.047 * k, footH * 0.95, 0.09 * k).translate(0, -footH * 0.45, 0.08 * k), L.shoe);
    ftP[i].add(box(0.09 * k, 0.012, 0.24 * k).translate(0, -footH * 1.0, 0.04 * k), darker(L.shoe, 0.3)); // sole
  }

  pelvis.add(pelvisP.mesh());
  const skirt = skirtP.mesh();
  pelvis.add(skirt);
  torso.add(torsoP.mesh());
  head.add(headP.mesh());
  sh.forEach((g, i) => g.add(uaP[i].mesh()));
  elbow.forEach((g, i) => g.add(faP[i].mesh()));
  hip.forEach((g, i) => g.add(thP[i].mesh()));
  knee.forEach((g, i) => g.add(shP[i].mesh()));
  ankle.forEach((g, i) => { const m = ftP[i].mesh(); m.position.y = footH * 0.0; g.add(m); });

  // ---- props ----
  const own: THREE.BufferGeometry[] = [];
  let rod: THREE.Mesh | null = null, kite: THREE.Group | null = null, line: THREE.Line | null = null, fishLine: THREE.Line | null = null;
  const handY = -foreArm * 0.9 - 0.03 * k;
  if (L.prop === 'rod') {
    rod = new Part().add(capsule(0.016, 0.008, 3.6 * k).rotateX(Math.PI).rotateX(0.85), darker(P.taupe, 0.55)).mesh();
    rod.visible = false; rod.position.y = handY; elbow[1].add(rod);
    const fl = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    own.push(fl);
    fishLine = new THREE.Line(fl, new THREE.LineBasicMaterial({ color: P.ink, transparent: true, opacity: 0.45 }));
    fishLine.frustumCulled = false; fishLine.visible = false;
    group.add(fishLine);
  }
  if (L.prop === 'wrench') {
    const w = new Part().add(box(0.025, 0.24, 0.012).translate(0, -0.1, 0), P.bone).add(box(0.055, 0.035, 0.012).translate(0, -0.22, 0), P.bone).mesh();
    w.position.y = handY; elbow[0].add(w);
  }
  if (L.prop === 'ledger') {
    // a cloth-bound ferry ledger in the left hand, a rubber stamp in the right
    const lg = new Part().add(box(0.035, 0.3 * k, 0.22 * k).translate(0, -0.08 * k, 0.04 * k), darker(fade(P.oxide, 0.3, P.taupe), 0.2))
      .add(box(0.038, 0.29 * k, 0.012).translate(0, -0.08 * k, 0.15 * k), P.bone).mesh();
    lg.position.y = handY; elbow[0].add(lg);
    const st = new Part().add(box(0.035, 0.05, 0.035).translate(0, -0.03, 0.02), P.ink).add(ovoid(0.022, 0.03, 0.022).translate(0, 0.01, 0.02), fade(P.oxide, 0.2)).mesh();
    st.position.y = handY; elbow[1].add(st);
  }
  if (L.prop === 'rake') {
    // a salt rake: a 2.6 m pole with a wide wooden head, carried over the right shoulder
    // built along +y (head at the top), turned to the forearm's +z so it stands upright when the forearm is level
    const rk = new Part().add(box(0.03, 2.5 * k, 0.03).translate(0, 0.75 * k, 0), fade(P.taupe, 0.25, P.bone))
      .add(box(0.62 * k, 0.07 * k, 0.045 * k).translate(0, 2.0 * k, 0), fade(P.taupe, 0.3, P.bone));
    for (let i = -3; i <= 3; i++) rk.add(box(0.016, 0.1 * k, 0.022).translate(i * 0.09 * k, 2.08 * k, 0.02), fade(P.taupe, 0.35, P.bone));
    const rm = rk.mesh(); rm.geometry.rotateX(Math.PI / 2); rm.position.y = handY; elbow[1].add(rm);
    // a woven basket on the hip
    const bk = new Part().add(lathe([[0.1 * k, -0.12 * k], [0.13 * k, 0.04 * k], [0.12 * k, 0.06 * k]], 1, 12), fade(P.sulfur, 0.6, P.taupe)).add(ovoid(0.1 * k, 0.03 * k, 0.1 * k).translate(0, 0.04 * k, 0), P.salt).mesh();
    bk.position.set(-hipW * 2.6, -0.02, 0.02); pelvis.add(bk);
  }
  if (L.prop === 'baton') {
    // a short baton and a whistle lanyard at the belt; a clipboard of fines in the left hand
    const bt = new Part().add(capsule(0.018, 0.016, 0.42 * k), darker(P.taupe, 0.75)).mesh();
    bt.position.set(hipW * 2.2, 0.02, 0.03); bt.rotation.set(0.25, 0, 0.12); pelvis.add(bt);
    const cb = new Part().add(box(0.02, 0.3 * k, 0.22 * k).translate(0, -0.06 * k, 0.04 * k), fade(P.taupe, 0.3)).add(box(0.022, 0.27 * k, 0.2 * k).translate(0.003, -0.07 * k, 0.04 * k), P.salt)
      .add(box(0.024, 0.03, 0.06).translate(0.004, 0.08 * k, 0.04 * k), P.ink).mesh();
    cb.position.y = handY; elbow[0].add(cb);
  }
  if (L.prop === 'glass') {
    // a small glass of chai in the right hand
    const gl = new Part().add(lathe([[0.022, -0.05], [0.028, 0.03]], 1, 8), fade(P.oxide, 0.3, P.apricot)).add(lathe([[0.029, 0.03], [0.03, 0.045]], 1, 8), P.salt).mesh();
    gl.position.set(0, handY, 0.05); elbow[1].add(gl);
  }
  if (L.prop === 'bag') {
    const b = new Part().add(ovoid(0.1 * k, 0.08 * k, 0.07 * k).translate(0, -0.12 * k, 0), fade(P.bone, 0.2)).add(new THREE.TorusGeometry(0.05 * k, 0.006, 4, 10).translate(0, -0.02, 0), darker(P.taupe, 0.3)).mesh();
    b.position.y = handY; elbow[0].add(b);
  }
  if (L.prop === 'kite') {
    kite = new THREE.Group();
    const kp = new Part();
    const shape = new THREE.Shape([new THREE.Vector2(0, 0.55), new THREE.Vector2(0.35, 0), new THREE.Vector2(0, -0.75), new THREE.Vector2(-0.35, 0)]);
    kp.add(new THREE.ShapeGeometry(shape), L.accent).add(new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(0, 0.55), new THREE.Vector2(0.35, 0), new THREE.Vector2(0, 0)])).translate(0, 0, 0.002), P.salt);
    for (let i = 0; i < 4; i++) kp.add(box(0.12, 0.08, 0.005).translate(0, -0.85 - i * 0.22, 0).rotateZ((i % 2 ? 1 : -1) * 0.3), i % 2 ? fade(P.sulfur, 0.3) : P.salt);
    const km = kp.mesh(); (km as THREE.Mesh).material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }); km.castShadow = false;
    kite.add(km);
    kite.position.set(-9, 13, 6);
    body.add(kite);
    const lg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    own.push(lg);
    line = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: P.ink, transparent: true, opacity: 0.5 }));
    line.frustumCulled = false;
    body.add(line);
  }

  // ---- animation ----
  let action: CharAction = 'idle';
  let phase = Math.random() * 10, t = Math.random() * 10, gait = 0;
  let look: THREE.Vector3 | null = null;
  let downT = 0, downK = 0;
  const tmpV = new THREE.Vector3(), handW = new THREE.Vector3(), q = new THREE.Quaternion();
  const set = (o: THREE.Object3D, x: number, y = 0, z = 0) => o.rotation.set(x, y, z);
  const lerp = THREE.MathUtils.lerp;
  // stride: a full gait cycle (2π of phase) covers two steps; feet plant if phase advances by distance / stride
  const stepLen = (amp: number) => 2 * legLen * Math.sin(Math.max(amp, 0.05)) * 0.92;

  const ch: Character = {
    group, kind, autoUpdate: false,
    setAction(a) { action = a; if (rod) rod.visible = a === 'fish'; if (fishLine) fishLine.visible = a === 'fish'; },
    lookAt(p) { look = p ? p.clone() : null; },
    update(dt, speed) {
      t += dt;
      const sp = Math.abs(speed);
      const flee = action === 'flee';
      const forced = action === 'walk' || action === 'run' || flee;
      const moving = forced || ((action === 'idle' || action === 'talk' || action === 'wave') && sp > 0.25);
      const run = action === 'run' || flee || sp > 3.2;
      gait = lerp(gait, moving ? 1 : 0, Math.min(1, dt * 6));
      const amp = gait * (run ? 0.75 : 0.42);
      // feet planted: phase advances with distance travelled (in-place cadence when forced without speed)
      const v = forced && sp < 0.2 ? (run ? 4.2 : 1.35) : sp;
      phase += dt * v * Math.PI / Math.max(stepLen(run ? 0.75 : 0.42), 0.2);
      const s = Math.sin(phase), c = Math.cos(phase);
      const breathe = Math.sin(t * 1.6) * 0.01;
      pelvis.position.set(0, legLen, 0);
      pelvis.rotation.set(0, 0, 0);
      torso.rotation.set(L.stoop + gait * (run ? 0.22 : 0.05) + breathe * 0.5, 0, 0);
      for (const a of ankle) a.rotation.set(0, 0, 0);
      skirt.rotation.x = -gait * 0.08; skirt.scale.y = 1;
      if (action === 'sit') {
        // seated (seat ~0.46 m): thighs level, shins down, feet flat, hands on knees
        pelvis.position.y = 0.46 * k + 0.04;
        skirt.rotation.x = -1.2; skirt.scale.y = 0.75; // the coat folds forward over the lap
        set(hip[0], -1.5, 0, 0.05); set(hip[1], -1.5, 0, -0.05);
        set(knee[0], 1.5); set(knee[1], 1.5);
        set(sh[0], -0.5 + breathe, 0, 0.06); set(sh[1], -0.5 + breathe, 0, -0.06);
        set(elbow[0], -0.75); set(elbow[1], -0.75);
        torso.rotation.x = 0.1 + L.stoop + breathe;
      } else {
        // legs swing from the hip; the swinging knee folds; the stance foot stays flat (ankle counter-rotates)
        const hl = s * amp, hr = -s * amp;
        const kl = Math.max(0, -c) * amp * (run ? 2.2 : 1.5) + gait * 0.06, kr = Math.max(0, c) * amp * (run ? 2.2 : 1.5) + gait * 0.06;
        set(hip[0], hl, 0, 0.015); set(hip[1], hr, 0, -0.015);
        set(knee[0], kl); set(knee[1], kr);
        set(ankle[0], -(hl + kl) * 0.85); set(ankle[1], -(hr + kr) * 0.85);
        // vertical bob twice per cycle, hip sway, counter-rotating shoulders, a little head bob
        const leg = Math.cos(amp); // pelvis drops as the legs open
        pelvis.position.y = legLen * (gait > 0.01 ? lerp(1, leg, 0.9) : 1) + Math.abs(c) * 0.025 * gait * (run ? 1.6 : 1) - (run ? 0.03 : 0) * gait + breathe * 0.2;
        pelvis.rotation.y = s * 0.12 * gait; pelvis.rotation.z = c * 0.045 * gait;
        torso.rotation.y = -s * 0.18 * gait;
        // arms opposite the legs
        set(sh[0], -s * amp * 1.1 + breathe, 0, 0.07); set(sh[1], s * amp * 1.1 + breathe, 0, -0.07);
        set(elbow[0], -0.12 - gait * (run ? 1.3 : 0.3) - Math.max(0, s) * amp * 0.5); set(elbow[1], -0.12 - gait * (run ? 1.3 : 0.3) - Math.max(0, -s) * amp * 0.5);
        if (!moving) {
          const shift = Math.sin(t * 0.45) * 0.03;
          pelvis.rotation.z = shift; set(hip[0], 0, 0, 0.015 - shift); set(hip[1], 0, 0, -0.015 - shift);
          set(ankle[0], 0, 0, shift); set(ankle[1], 0, 0, shift);
          if (action === 'idle' && L.pose === 'swagger') {
            // chest out, arms held wide of the body as if the lats will not let them hang, a slow roll of the shoulders
            const roll = Math.sin(t * 0.9) * 0.05;
            set(sh[0], 0.12 + roll, 0, -0.42); set(sh[1], 0.12 - roll, 0, 0.42);
            set(elbow[0], -0.55); set(elbow[1], -0.55);
            torso.rotation.y = Math.sin(t * 0.45) * 0.14; torso.rotation.x = L.stoop - 0.05;
          } else if (action === 'idle' && L.pose === 'arms') {
            // arms flung wide, leaning back into the wind, held (and held, and held)
            const sway = Math.sin(t * 0.7) * 0.05;
            set(sh[0], -0.1, 0, -1.42 + sway); set(sh[1], -0.1, 0, 1.42 - sway);
            set(elbow[0], -0.12); set(elbow[1], -0.12);
            torso.rotation.x = L.stoop - 0.1 + breathe;
          } else if (action === 'idle' && L.pose === 'brood') {
            // hands in the coat pockets, shoulders up, very still
            set(sh[0], 0.1, 0, -0.1); set(sh[1], 0.1, 0, 0.1);
            set(elbow[0], -0.5); set(elbow[1], -0.5);
            pelvis.rotation.z = shift * 0.3;
          } else if (action === 'idle' && L.prop === 'glass') {
            set(sh[1], -0.35 + Math.sin(t * 0.5) * 0.04, 0, -0.05); set(elbow[1], -1.5 + Math.max(0, Math.sin(t * 0.35) - 0.8) * -2.5);
          } else if (action === 'fish') {
            set(sh[1], -0.95 + Math.sin(t * 0.6) * 0.03, 0, -0.12); set(elbow[1], -0.55);
            set(sh[0], -0.6, 0, 0.28); set(elbow[0], -1.25);
          } else if (action === 'talk') {
            set(sh[0], -0.4 + Math.sin(t * 2.2) * 0.18, 0, 0.12); set(elbow[0], -1.15 + Math.sin(t * 3.1) * 0.25);
            set(sh[1], -0.18 + Math.sin(t * 1.6 + 1) * 0.1, 0, -0.1); set(elbow[1], -0.6 + Math.sin(t * 1.3) * 0.15);
            torso.rotation.y = Math.sin(t * 0.8) * 0.06;
          } else if (action === 'wave') {
            set(sh[1], -2.7, 0, -0.3 + Math.sin(t * 6.5) * 0.22); set(elbow[1], -0.45 + Math.sin(t * 6.5) * 0.3);
          }
        }
      }
      if (flee) {
        // panic: arms thrown up and flapping, chest forward, a glance back over the shoulder
        set(sh[0], -2.2 + Math.sin(phase * 1.0) * 0.5, 0, 0.35); set(sh[1], -2.2 - Math.sin(phase * 1.0) * 0.5, 0, -0.35);
        set(elbow[0], -0.9 + Math.cos(phase) * 0.3); set(elbow[1], -0.9 - Math.cos(phase) * 0.3);
        torso.rotation.x += 0.12;
      }
      if (L.prop === 'rake' && action !== 'sit' && downK < 0.05) {
        // the rake stays upright in the right hand; the left arm swings
        set(sh[1], -0.28 - gait * 0.08, 0, -0.08); set(elbow[1], -1.32 + Math.sin(phase) * 0.06 * gait);
      }
      // ragdoll-lite knock-down: the body topples backwards about the feet (gravity-eased, one bounce),
      // limbs flung out; any other action brings it back up
      if (action === 'down') { downT += dt; downK = Math.min(1, downT / 0.55); }
      else { downT = 0; downK = Math.max(0, downK - dt * 1.3); }
      if (downK > 0) {
        const f = action === 'down' ? downK * downK : downK * downK * (3 - 2 * downK);
        const land = action === 'down' ? Math.max(0, downT - 0.55) : 1;
        const bounce = action === 'down' ? Math.exp(-land * 9) * Math.sin(land * 22) * 0.06 * Math.min(1, land * 20) : 0;
        fall.rotation.z = f * 1.5 - bounce;
        fall.position.y = f * 0.12;
        const w = f;
        const flail = action === 'down' ? Math.exp(-land * 4) * Math.sin(t * 17) * 0.4 : 0;
        set(sh[0], lerp(sh[0].rotation.x, -2.4 + flail, w), 0, lerp(sh[0].rotation.z, 0.9, w));
        set(sh[1], lerp(sh[1].rotation.x, -2.0 - flail, w), 0, lerp(sh[1].rotation.z, -0.7, w));
        set(elbow[0], lerp(elbow[0].rotation.x, -0.5, w)); set(elbow[1], lerp(elbow[1].rotation.x, -0.9, w));
        set(hip[0], lerp(hip[0].rotation.x, -0.55, w), 0, 0.12 * w); set(hip[1], lerp(hip[1].rotation.x, -0.15, w), 0, -0.1 * w);
        set(knee[0], lerp(knee[0].rotation.x, 1.1, w)); set(knee[1], lerp(knee[1].rotation.x, 0.25, w));
        torso.rotation.x = lerp(torso.rotation.x, -0.12, w); torso.rotation.y = lerp(torso.rotation.y, 0.25, w);
        pelvis.position.y = lerp(pelvis.position.y, legLen, w);
      } else { fall.rotation.z = 0; fall.position.y = 0; }
      // scarf tail trails and lifts with speed
      if (scarfTail) scarfTail.rotation.x = -0.15 - gait * (run ? 0.9 : 0.35) - Math.sin(t * 3 + phase) * 0.08 * gait;
      // head: look-at, else idle glances; a nod with the step
      let hy = Math.sin(t * 0.3) * 0.12 * (1 - gait), hx = -Math.abs(c) * 0.03 * gait;
      if (look) {
        head.getWorldPosition(tmpV);
        const dir = look.clone().sub(tmpV);
        torso.getWorldQuaternion(q).invert();
        dir.applyQuaternion(q);
        hy = THREE.MathUtils.clamp(Math.atan2(dir.x, dir.z), -1.1, 1.1);
        hx = THREE.MathUtils.clamp(-Math.atan2(dir.y, Math.hypot(dir.x, dir.z)), -0.5, 0.5);
      }
      if (downK > 0) { hx = lerp(hx, -0.45, downK); hy = lerp(hy, 0.5, downK); }
      head.rotation.set(hx - L.stoop * 0.7, hy, 0);
      // fishing line from the rod tip straight down to the salt
      if (fishLine && fishLine.visible && rod) {
        rod.updateWorldMatrix(true, false);
        const tip = new THREE.Vector3(0, 3.6 * k * Math.cos(0.85), 3.6 * k * Math.sin(0.85)).applyMatrix4(rod.matrixWorld);
        group.updateWorldMatrix(true, false);
        const a = group.worldToLocal(tip.clone());
        const b = group.worldToLocal(tip.clone().setY(-6.2));
        const pos = fishLine.geometry.attributes.position as THREE.BufferAttribute;
        pos.setXYZ(0, a.x, a.y, a.z); pos.setXYZ(1, b.x + Math.sin(t * 0.7) * 0.15, b.y, b.z); pos.needsUpdate = true;
      }
      // kite on its string
      if (kite && line) {
        kite.position.set(-9 + Math.sin(t * 0.5) * 1.5, 13 + Math.sin(t * 0.9) * 1.2, 6 + Math.cos(t * 0.4));
        kite.rotation.set(0.2, 0.6 + Math.sin(t * 0.7) * 0.2, Math.sin(t * 1.1) * 0.25);
        if (action === 'idle' && !moving) { set(sh[1], -1.7, 0, -0.2); set(elbow[1], -0.3); }
        elbow[1].updateWorldMatrix(true, false);
        handW.set(0, handY, 0).applyMatrix4(elbow[1].matrixWorld); body.worldToLocal(handW);
        const pos = line.geometry.attributes.position as THREE.BufferAttribute;
        pos.setXYZ(0, handW.x, handW.y, handW.z); pos.setXYZ(1, kite.position.x, kite.position.y - 0.7, kite.position.z);
        pos.needsUpdate = true;
      }
    },
    dispose() {
      group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.geometry) m.geometry.dispose(); });
      own.forEach((g) => g.dispose());
      group.removeFromParent();
    },
  };
  ch.update(0, 0);
  return ch;
}
