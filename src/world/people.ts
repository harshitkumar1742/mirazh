import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { P } from '../core/palette';
import { BoxBatch, buildChunked } from './kit';
import { mats, faded } from './mats';
import { SEAWALL, PROMENADE, RAMPS, ROADS_X, ROAD_W } from './city';
import type { CityCtx } from './city';
import { SHELTERS } from './landmarks';
import { figureRamp, figureMaterialPatch, SKIN } from './characters';

/**
 * The street crowd (art doc §2.6): six silhouettes — the worker in a flat cap, the woman in a long coat and
 * headscarf with a handbag, the resort visitor under a wide sun hat, the lady with a parasol, the sailor with a
 * duffel bag and no ship, the child — in flat painted colours, read at 40–60 px with long shadows.
 *
 * GPU-animated: every figure of a silhouette is ONE instanced draw. Each vertex carries a bone id; the vertex
 * shader poses the bone chain (pelvis → torso → head / shoulder → elbow, hip → knee) from per-instance
 * attributes (gait phase, mode, the time the mode began), so walking, idling, sitting, leaning on the rail,
 * talking, fleeing, falling (ragdoll-lite) and getting up cost the CPU one matrix per visible figure.
 * LOD: near (< 45 m) a turned, detailed figure; far a low-poly one (same skeleton, a fraction of the
 * vertices); beyond 420 m or off-screen, nothing. 6 silhouettes × 2 LODs = 12 meshes for the whole crowd.
 *
 * Written exception to weathered(): figures move and must not carry the world-space tide line; they share the
 * characters' toon/print material (rim light by day, sodium rim and lift at night).
 */

export type Pose = 'stand' | 'sit' | 'walk' | 'lean';
/** what gameplay can ask a pedestrian to do (setPedestrianState) */
export type PedState = 'walk' | 'idle' | 'flee' | 'down';

/** A generic pedestrian. x/y/z/yaw are LIVE (updated every frame as they walk, flee and fall). */
export interface Pedestrian {
  x: number; y: number; z: number; yaw: number; pose: Pose;
  /** current behaviour (read-only; change it with setPedestrianState) */
  state: PedState | 'getup' | 'return';
  /** @deprecated kept for API compatibility: the crowd is GPU-instanced now, there are no per-part meshes */
  parts: never[];
}

// ------------------------------------------------------------------------------------------------ shader
const MODE = { walk: 0, stand: 1, sit: 2, flee: 3, down: 4, lean: 5, talk: 6, getup: 7 } as const;
const POSE_GLSL = /* glsl */ `
uniform float uCrowdTime;
uniform vec3 uPiv[11];
uniform vec4 uTpl; // x: right hand holds a parasol, y: seat height, z: gait amplitude scale, w: has a skirt/coat
attribute float aBone;
attribute float aSlot;
attribute vec4 iAnim; // x phase offset, y mode, z mode start time, w cadence scale
vec3 mzRx(vec3 p, float a){ float c=cos(a), s=sin(a); return vec3(p.x, p.y*c - p.z*s, p.y*s + p.z*c); }
vec3 mzRy(vec3 p, float a){ float c=cos(a), s=sin(a); return vec3(p.x*c + p.z*s, p.y, -p.x*s + p.z*c); }
vec3 mzRz(vec3 p, float a){ float c=cos(a), s=sin(a); return vec3(p.x*c - p.y*s, p.x*s + p.y*c, p.z); }
vec3 mzJointX(vec3 p, vec3 q, float a, float w){ return mzRx(p - q*w, a) + q*w; }
vec3 mzJointXZ(vec3 p, vec3 q, float ax, float az, float w){ return mzRz(mzRx(p - q*w, ax), az) + q*w; }
// A: hipL hipR kneeL kneeR · B: shL shR elL elR · C: shZ torsoX torsoY headX · D: headY pelvisDy pelvisYaw pelvisRoll · E: fall lift
void mzAngles(out vec4 A, out vec4 B, out vec4 C, out vec4 D, out vec2 E){
  float mode = iAnim.y, off = iAnim.x, t = uCrowdTime, since = max(t - iAnim.z, 0.0);
  bool flee = mode > 2.5 && mode < 3.5;
  A = vec4(0.0); B = vec4(0.0, 0.0, -0.12, -0.12); C = vec4(0.07, 0.0, 0.0, 0.0); D = vec4(0.0); E = vec2(0.0);
  if (mode < 0.5 || flee) {
    // walk / flee: legs swing from the hip, the swinging knee folds, arms opposite, twice-per-cycle bob
    float w = (flee ? 9.6 : 5.7) * iAnim.w, amp = (flee ? 0.72 : 0.4) * uTpl.z;
    float p = t * w + off, s = sin(p), c = cos(p);
    A = vec4(s*amp, -s*amp, max(0.0, -c)*amp*(flee?2.2:1.55)+0.05, max(0.0, c)*amp*(flee?2.2:1.55)+0.05);
    B = vec4(-s*amp*1.15, s*amp*1.15, -0.15 - max(0.0, s)*amp*0.6, -0.15 - max(0.0, -s)*amp*0.6);
    C = vec4(0.07, (flee?0.28:0.05), -s*0.16, -abs(c)*0.05);
    D = vec4(0.0, abs(c)*(flee?0.05:0.028) - 0.025 - (flee?0.04:0.0), s*0.11, c*0.04);
    if (flee) { B.x = -2.3 + s*0.5; B.y = -2.3 - s*0.5; B.z = -0.9 + c*0.3; B.w = -0.9 - c*0.3; C.x = 0.4; C.w = -0.25; D.x = sin(t*1.3+off)*0.6; }
  } else if (mode < 1.5 || (mode > 5.5 && mode < 6.5)) {
    // standing: weight shifts slowly hip to hip, a breath, a glance; talkers gesture with one hand
    float sh = sin(t*0.42 + off)*0.035, br = sin(t*1.7 + off)*0.012;
    B = vec4(br, br, -0.12, -0.12); C = vec4(0.07, br*0.5, sin(t*0.23+off)*0.05, 0.0);
    D = vec4(sin(t*0.31 + off*1.7)*0.35, 0.0, 0.0, sh);
    A = vec4(0.0, 0.0, max(sh, 0.0)*2.0, max(-sh, 0.0)*2.0);
    if (mode > 5.5) { B.x = -0.45 + sin(t*2.1+off)*0.2; B.z = -1.1 + sin(t*3.0+off)*0.25; C.z = sin(t*0.8+off)*0.07; D.x = sin(t*0.5+off)*0.2; }
  } else if (mode < 2.5) {
    // seated: thighs level, shins down, hands on knees, a slow look along the promenade
    A = vec4(-1.52, -1.52, 1.52, 1.52); B = vec4(-0.55, -0.55, -0.7, -0.7); C = vec4(0.05, 0.08, 0.0, 0.0);
    D = vec4(sin(t*0.2 + off)*0.5, -1.0, 0.0, 0.0); // pelvisDy = −1 means "drop to the seat height"
  } else if (mode > 4.5 && mode < 5.5) {
    // leaning on the sea-wall rail, forearms on it, looking out
    A = vec4(-0.05, 0.12, 0.05, 0.1); B = vec4(-1.05, -1.0, -0.85, -0.9); C = vec4(0.07, 0.42, 0.0, -0.35);
    D = vec4(sin(t*0.25+off)*0.25, -0.02, 0.0, 0.0);
  }
  if ((mode > 3.5 && mode < 4.5) || mode > 6.5) {
    // ragdoll-lite: topple backwards about the feet (gravity-eased), bounce once, limbs flung; mode 7 reverses it
    float f, bounce = 0.0, flail = 0.0;
    if (mode < 4.5) { float k = clamp(since/0.55, 0.0, 1.0); f = k*k; float land = max(0.0, since - 0.55);
      bounce = exp(-land*9.0)*sin(land*22.0)*0.07*min(1.0, land*20.0); flail = exp(-since*3.0)*sin(since*17.0)*0.5; }
    else { float k = clamp(since/1.1, 0.0, 1.0); f = 1.0 - k*k*(3.0-2.0*k); }
    A = mix(vec4(0.0), vec4(-0.6, -0.12, 1.15, 0.25), f);
    B = mix(vec4(0.0, 0.0, -0.12, -0.12), vec4(-2.4 + flail, -2.0 - flail, -0.5, -0.9), f);
    C = vec4(0.07 + 0.8*f, -0.1*f, 0.25*f, -0.4*f); D = vec4(0.5*f, 0.0, 0.0, 0.0);
    E = vec2(-1.52*f + bounce, 0.11*f);
  }
  if (uTpl.x > 0.5 && !flee && E.x > -0.05 && mode < 4.5) { B.y = -0.55; B.w = -1.25; } // parasol held up
}
vec3 mzPoseVec(vec3 p, float w){
  vec4 A, B, C, D; vec2 E; mzAngles(A, B, C, D, E);
  int b = int(aBone + 0.5);
  float pdy = D.y < -0.5 ? (uTpl.y - uPiv[0].y) : D.y;
  if (b == 9)  p = mzJointX(p, uPiv[9], A.z, w);
  if (b == 10) p = mzJointX(p, uPiv[10], A.w, w);
  if (b == 7 || b == 9)  p = mzJointXZ(p, uPiv[7], A.x, 0.02, w);
  if (b == 8 || b == 10) p = mzJointXZ(p, uPiv[8], A.y, -0.02, w);
  if (b == 5) p = mzJointX(p, uPiv[5], B.z, w);
  if (b == 6) p = mzJointX(p, uPiv[6], B.w, w);
  if (b == 3 || b == 5) p = mzJointXZ(p, uPiv[3], B.x, -C.x, w);
  if (b == 4 || b == 6) p = mzJointXZ(p, uPiv[4], B.y, C.x, w);
  if (b == 2) { p = mzRy(p - uPiv[2]*w, D.x) + uPiv[2]*w; p = mzJointX(p, uPiv[2], C.w, w); }
  if (b >= 1 && b <= 6) { p = mzRy(p - uPiv[1]*w, C.z) + uPiv[1]*w; p = mzJointX(p, uPiv[1], C.y, w); }
  if (b == 0 && uTpl.w > 0.5) p = mzJointX(p, uPiv[0], D.y < -0.5 ? -1.15 : -0.08 * abs(A.x), w); // coat folds over the lap when seated
  p = mzRy(p - uPiv[0]*w, D.z) + uPiv[0]*w;
  p = mzRz(p - uPiv[0]*w, D.w) + uPiv[0]*w;
  p.y += pdy * w;
  p = mzRx(p, E.x); p.y += E.y * w;
  return p;
}
`;
const COLOR_GLSL = /* glsl */ `
attribute vec3 iTop; attribute vec3 iBot; attribute vec3 iHat;
uniform vec3 uSkin; uniform vec3 uShoe; uniform vec3 uHair; uniform vec3 uPale;
varying vec3 vMzCol;
`;

const crowdTime = { value: 0 };
function crowdMaterial(piv: THREE.Vector3[], tpl: THREE.Vector4) {
  const m = new THREE.MeshToonMaterial({ gradientMap: figureRamp() });
  m.onBeforeCompile = (sh) => {
    figureMaterialPatch(sh);
    sh.uniforms.uCrowdTime = crowdTime;
    sh.uniforms.uPiv = { value: piv };
    sh.uniforms.uTpl = { value: tpl };
    sh.uniforms.uSkin = { value: new THREE.Color(SKIN) };
    sh.uniforms.uShoe = { value: new THREE.Color(faded(P.taupe, 0.65, P.ink)) };
    sh.uniforms.uHair = { value: new THREE.Color(faded(P.ink, 0.35, P.taupe)) };
    sh.uniforms.uPale = { value: new THREE.Color(P.bone) };
    sh.vertexShader = POSE_GLSL + COLOR_GLSL + sh.vertexShader
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(mzPoseVec(normal, 0.0));')
      .replace('#include <begin_vertex>', `vec3 transformed = mzPoseVec(position, 1.0);
        int sl = int(aSlot + 0.5);
        vMzCol = sl == 0 ? iTop : sl == 1 ? iBot : sl == 2 ? uSkin : sl == 3 ? iHat : sl == 4 ? uShoe : sl == 5 ? uHair : uPale;`);
    sh.fragmentShader = 'varying vec3 vMzCol;\n' + sh.fragmentShader.replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * vMzCol, opacity );');
  };
  m.customProgramCacheKey = () => 'mz-crowd';
  const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  d.onBeforeCompile = (sh) => {
    sh.uniforms.uCrowdTime = crowdTime;
    sh.uniforms.uPiv = { value: piv };
    sh.uniforms.uTpl = { value: tpl };
    sh.vertexShader = POSE_GLSL + sh.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = mzPoseVec(position, 1.0);');
  };
  d.customProgramCacheKey = () => 'mz-crowd-depth';
  return { m, d };
}

// ------------------------------------------------------------------------------------------------ figures
type Slot = 0 | 1 | 2 | 3 | 4 | 5 | 6; // top, bottom, skin, hat, shoe, hair, pale (props)
interface Tpl {
  name: string; H: number; female: boolean; build: number;
  coat: 'jacket' | 'long' | 'shirt' | 'dress' | 'pea' | 'kid';
  head: 'flatcap' | 'scarf' | 'sunhat' | 'bun' | 'knit' | 'bare';
  prop?: 'handbag' | 'camera' | 'parasol' | 'duffel';
}
const TPLS: Tpl[] = [
  { name: 'worker', H: 1.8, female: false, build: 1.0, coat: 'jacket', head: 'flatcap' },
  { name: 'coat', H: 1.7, female: true, build: 0.9, coat: 'long', head: 'scarf', prop: 'handbag' },
  { name: 'resort', H: 1.76, female: false, build: 0.98, coat: 'shirt', head: 'sunhat', prop: 'camera' },
  { name: 'parasol', H: 1.68, female: true, build: 0.86, coat: 'dress', head: 'bun', prop: 'parasol' },
  { name: 'sailor', H: 1.84, female: false, build: 1.04, coat: 'pea', head: 'knit', prop: 'duffel' },
  { name: 'child', H: 1.3, female: false, build: 0.85, coat: 'kid', head: 'bare' },
];

function buildFigure(T: Tpl, lo: boolean) {
  const seg = lo ? 4 : 8, sph = lo ? 4 : 7;
  const H = T.H, child = T.coat === 'kid', k = H / 1.75;
  const headH = H / (child ? 6.4 : 8.1), legLen = H * (child ? 0.48 : 0.535);
  const thighLen = legLen * 0.5, shinLen = legLen * 0.46, footH = legLen * 0.04;
  const Tl = H - legLen - headH - 0.06 * k, neck = 0.06 * k, headR = headH * 0.47;
  const sw = (T.female ? 0.158 : 0.188) * k * T.build, hw = (T.female ? 0.1 : 0.088) * k * T.build;
  const upperArm = 0.31 * k, foreArm = 0.285 * k;
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const shY = legLen + Tl - 0.05 * k;
  const piv = [
    V(0, legLen, 0), V(0, legLen, 0), V(0, legLen + Tl + neck * 0.5, 0),
    V(-sw, shY, 0), V(sw, shY, 0), V(-sw, shY - upperArm, 0), V(sw, shY - upperArm, 0),
    V(-hw, legLen, 0), V(hw, legLen, 0), V(-hw, legLen - thighLen, 0), V(hw, legLen - thighLen, 0),
  ];
  const geos: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, bone: number, slot: Slot, at?: THREE.Vector3) => {
    let n = g.index ? g.toNonIndexed() : g;
    for (const key of Object.keys(n.attributes)) if (key !== 'position' && key !== 'normal') n.deleteAttribute(key);
    if (!n.attributes.normal) n.computeVertexNormals();
    if (at) n = n.translate(at.x, at.y, at.z);
    const c = n.attributes.position.count;
    n.setAttribute('aBone', new THREE.BufferAttribute(new Float32Array(c).fill(bone), 1));
    n.setAttribute('aSlot', new THREE.BufferAttribute(new Float32Array(c).fill(slot), 1));
    geos.push(n);
  };
  const lathe = (pr: [number, number][], zs = 1) => { const g = new THREE.LatheGeometry(pr.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-4), y)), seg); g.scale(1, 1, zs); g.computeVertexNormals(); return g; };
  const capsule = (r0: number, r1: number, len: number, zs = 1) => {
    const pts: [number, number][] = []; const n = lo ? 1 : 3;
    for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI / 2; pts.push([r1 * Math.sin(a), -len - r1 * Math.cos(a) + r1 * 0.2]); }
    for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI / 2; pts.push([r0 * Math.cos(a), r0 * Math.sin(a) * 0.6]); }
    const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-4), y)), lo ? 4 : 7); g.scale(1, 1, zs); g.computeVertexNormals(); return g;
  };
  const ovoid = (rx: number, ry: number, rz: number) => new THREE.SphereGeometry(1, sph, Math.max(3, sph - 2)).scale(rx, ry, rz);
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);

  // torso (bone 1), from the pelvis pivot up
  const tb = piv[1];
  add(lathe([[hw * 1.75, -0.02], [hw * 1.7, Tl * 0.18], [sw * 0.8, Tl * 0.5], [sw * 0.98, Tl * 0.78], [sw * 1.02, Tl * 0.88], [sw * 0.78, Tl * 0.97], [0.07 * k, Tl], [0.06 * k, Tl * 1.03]], 0.62), 1, 0, tb);
  for (const s of [-1, 1]) add(ovoid(0.062 * k * T.build, 0.058 * k, 0.058 * k), 1, 0, V(s * sw * 0.9, tb.y + Tl * 0.9, 0));
  if (T.coat === 'jacket') add(lathe([[hw * 2.0, -0.13 * k], [hw * 1.95, 0.02], [hw * 1.75, 0.05 * k]], 0.66), 1, 0, tb);
  if (T.coat === 'pea' && !lo) for (let i = 0; i < 3; i++) for (const s of [-1, 1]) add(ovoid(0.012 * k, 0.012 * k, 0.006), 1, 6, V(s * 0.055 * k, tb.y + Tl * (0.3 + i * 0.17), sw * 0.62));
  if (T.coat === 'pea' || T.coat === 'long') add(lathe([[0.085 * k, Tl * 0.94], [0.105 * k, Tl * 1.06]], 0.85), 1, 0, tb);
  if (T.coat === 'kid' && !lo) for (let i = 0; i < 4; i++) add(lathe([[sw * 0.86, Tl * (0.2 + i * 0.18)], [sw * 0.9, Tl * (0.2 + i * 0.18) + 0.025 * k]], 0.64), 1, 6, tb);

  // pelvis (bone 0): coats and dresses flare from the hips to the hem
  const cl = T.coat === 'long' ? legLen * 0.74 : T.coat === 'dress' ? legLen * 0.7 : T.coat === 'pea' ? legLen * 0.36 : 0;
  if (cl > 0) {
    const slot: Slot = T.coat === 'dress' ? 1 : 0;
    add(lathe([[hw * (T.coat === 'dress' ? 2.7 : 2.4), -cl], [hw * 2.45, -cl + 0.03], [hw * 2.05, -cl * 0.4], [hw * 1.8, 0.03]], 0.76), 0, slot, piv[0]);
  } else add(lathe([[hw * 1.95, -0.1 * k], [hw * 2.0, -0.02], [hw * 1.8, 0.04]], 0.7), 0, 1, piv[0]);

  // head (bone 2): neck, skull, jaw, a shadowed eye band so the head has a front; hair and hats
  const hy = piv[2].y + neck * 0.5;
  add(capsule(0.04 * k, 0.045 * k, neck + 0.02), 2, 2, V(0, hy + 0.01, 0));
  add(ovoid(headR * 0.86, headR, headR * 0.95), 2, 2, V(0, hy + headR * 1.05, 0));
  if (!lo) add(ovoid(headR * 0.6, headR * 0.48, headR * 0.68), 2, 2, V(0, hy + headR * 0.45, headR * 0.12));
  if (!lo) add(ovoid(headR * 0.66, headR * 0.12, headR * 0.3), 2, 5, V(0, hy + headR * 1.18, headR * 0.72));
  if (T.head === 'flatcap') {
    add(ovoid(headR * 0.9, headR * 0.8, headR * 0.82), 2, 5, V(0, hy + headR * 1.12, -headR * 0.18));
    add(ovoid(headR * 0.96, headR * 0.42, headR * 1.08), 2, 3, V(0, hy + headR * 1.62, headR * 0.06));
    add(ovoid(headR * 0.72, 0.008, headR * 0.45), 2, 3, V(0, hy + headR * 1.48, headR * 0.86));
  } else if (T.head === 'scarf') {
    add(ovoid(headR * 0.99, headR * 1.08, headR * 1.03), 2, 3, V(0, hy + headR * 1.12, -headR * 0.06));
    add(lathe([[1e-3, -headR * 0.35], [headR * 0.35, headR * 0.1], [headR * 0.5, headR * 0.55]], 0.7), 2, 3, V(0, hy, -headR * 0.7));
  } else if (T.head === 'sunhat') {
    add(ovoid(headR * 0.9, headR * 0.74, headR * 0.96), 2, 5, V(0, hy + headR * 1.4, -headR * 0.06));
    add(lathe([[headR * 2.2, headR * 1.5], [headR * 2.1, headR * 1.58], [headR * 0.95, headR * 1.66], [headR * 0.9, headR * 2.05], [1e-3, headR * 2.1]]), 2, 3, V(0, hy, 0));
    if (!lo) add(lathe([[headR * 0.93, headR * 1.64], [headR * 0.93, headR * 1.78]]), 2, 5, V(0, hy, 0));
  } else if (T.head === 'bun') {
    add(ovoid(headR * 0.95, headR * 0.86, headR * 1.0), 2, 5, V(0, hy + headR * 1.25, -headR * 0.1));
    add(ovoid(headR * 0.42, headR * 0.42, headR * 0.42), 2, 5, V(0, hy + headR * 1.75, -headR * 0.6));
  } else if (T.head === 'knit') {
    add(lathe([[headR * 0.95, headR * 1.2], [headR * 0.97, headR * 1.55], [headR * 0.8, headR * 1.95], [1e-3, headR * 2.08]]), 2, 3, V(0, hy, 0));
    add(ovoid(headR * 0.5, headR * 0.35, headR * 0.3), 2, 5, V(0, hy + headR * 0.68, headR * 0.6)); // beard
  } else {
    add(ovoid(headR * 0.92, headR * 0.72, headR * 0.98), 2, 5, V(0, hy + headR * 1.42, -headR * 0.06));
  }

  // arms (3/4 upper, 5/6 forearm + mitt hand)
  const short = T.coat === 'shirt' || T.coat === 'kid';
  for (const i of [0, 1]) {
    add(capsule(0.052 * k * T.build, 0.045 * k * T.build, upperArm * (short ? 0.55 : 0.9), 0.95), 3 + i, 0, piv[3 + i]);
    if (short) add(capsule(0.038 * k, 0.034 * k, upperArm * 0.95), 3 + i, 2, piv[3 + i]);
    add(capsule(short ? 0.037 * k : 0.045 * k * T.build, short ? 0.032 * k : 0.04 * k * T.build, foreArm * (short ? 0.85 : 0.82), 0.95), 5 + i, short ? 2 : 0, piv[5 + i]);
    add(ovoid(0.031 * k, 0.05 * k, 0.022 * k), 5 + i, 2, V(piv[5 + i].x, piv[5 + i].y - foreArm * 0.9 - 0.03 * k, 0.004));
  }
  const handL = V(piv[5].x, piv[5].y - foreArm * 0.95, 0), handR = V(piv[6].x, piv[6].y - foreArm * 0.95, 0);
  if (T.prop === 'handbag') {
    add(box(0.07 * k, 0.17 * k, 0.21 * k), 5, 3, V(handL.x - 0.03, handL.y - 0.09 * k, 0.02));
    if (!lo) add(new THREE.TorusGeometry(0.06 * k, 0.006, 3, 8).rotateY(Math.PI / 2), 5, 4, V(handL.x - 0.03, handL.y, 0.02));
  }
  if (T.prop === 'camera') add(box(0.13 * k, 0.08 * k, 0.06 * k), 1, 4, V(0, piv[1].y + Tl * 0.6, sw * 0.68));
  if (T.prop === 'parasol') {
    // the shaft runs along the raised forearm's +z (upright when the forearm is level); the canopy opens above the head
    const top = 0.95 * k;
    add(box(0.016, 0.016, top + 0.15), 6, 4, V(handR.x, handR.y, top / 2 - 0.05));
    add(new THREE.ConeGeometry(0.62 * k, 0.24 * k, lo ? 6 : 12, 1, true).rotateX(Math.PI / 2), 6, 3, V(handR.x, handR.y, top));
    if (!lo) add(new THREE.ConeGeometry(0.62 * k, 0.24 * k, 12, 1, true).rotateX(-Math.PI / 2).scale(0.98, 0.98, 0.3), 6, 6, V(handR.x, handR.y, top - 0.12 * k));
  }
  if (T.prop === 'duffel') {
    add(new THREE.CylinderGeometry(0.13 * k, 0.13 * k, 0.5 * k, lo ? 6 : 10).rotateZ(Math.PI / 2).rotateY(0.5), 1, 6, V(-0.02, piv[1].y + Tl * 0.55, -sw * 0.75));
    if (!lo) add(box(0.025, Tl * 0.75, 0.02).rotateZ(0.6), 1, 4, V(0, piv[1].y + Tl * 0.6, sw * 0.64));
  }

  // legs (7/8 thighs, 9/10 shins with the shoe)
  for (const i of [0, 1]) {
    if (T.coat === 'kid') {
      add(capsule(0.07 * k, 0.062 * k, thighLen * 0.62), 7 + i, 1, piv[7 + i]);
      add(capsule(0.048 * k, 0.044 * k, thighLen * 0.98), 7 + i, 2, piv[7 + i]);
      add(capsule(0.044 * k, 0.034 * k, shinLen * 0.95), 9 + i, 2, piv[9 + i]);
    } else {
      // wide trousers, tapering only a little to the hem (stockings under a dress)
      add(capsule(0.085 * k, 0.072 * k, thighLen * 0.98, 0.95), 7 + i, 1, piv[7 + i]);
      add(capsule(T.coat === 'dress' ? 0.048 * k : 0.072 * k, T.coat === 'dress' ? 0.036 * k : 0.075 * k, shinLen * 0.96, 0.95), 9 + i, T.coat === 'dress' ? 2 : 1, piv[9 + i]);
    }
    const a = piv[9 + i];
    add(box(0.085 * k, footH * 1.8, 0.12 * k), 9 + i, 4, V(a.x, a.y - shinLen - footH * 0.3, -0.005));
    add(ovoid(0.046 * k, footH * 1.0, 0.09 * k), 9 + i, 4, V(a.x, a.y - shinLen - footH * 0.45, 0.075 * k));
  }
  const g = mergeGeometries(geos)!;
  g.computeBoundingSphere();
  // seat height (feet to pelvis) for benches whose seat is ~0.42–0.46 above the figure's feet
  const tplU = new THREE.Vector4(T.prop === 'parasol' ? 1 : 0, 0.47 + (H - 1.75) * 0.2, T.coat === 'long' || T.coat === 'dress' ? 0.8 : child ? 1.1 : 1, cl > 0 ? 1 : 0);
  return { g, piv, tplU };
}

// ------------------------------------------------------------------------------------------------ crowd runtime
interface Ped extends Pedestrian {
  tpl: number; phase: number; cadence: number; scale: number; t0: number; mode: number;
  top: THREE.Color; bot: THREE.Color; hat: THREE.Color;
  /** anchor (where it stands) and, for walkers, the far end of its beat */
  ax: number; az: number; bx: number; bz: number; s: number; dir: number; speed: number; len: number;
  homeYaw: number; basePose: Pose; baseMode: number; walker: boolean;
  /** displacement from the anchor (flee, knock-down, offsetPedestrian) and an extra yaw */
  ox: number; oz: number; oyaw: number;
  timer: number; fdx: number; fdz: number; pause: number; zMax: number;
}
/** Every generic pedestrian in the world (filled by buildPeople). Index into this for the functions below. */
export const PEDESTRIANS: Pedestrian[] = [];
const peds = PEDESTRIANS as Ped[];

/**
 * Move pedestrian i by (dx, dz) metres from its anchor (where it stands, or the point of its beat it has walked
 * to) and turn it by dyaw radians; (0,0,0) restores it. Kept for compatibility; for reactions use setPedestrianState.
 */
export function offsetPedestrian(i: number, dx: number, dz: number, dyaw = 0) {
  const p = peds[i];
  if (!p) return;
  p.ox = dx; p.oz = dz; p.oyaw = dyaw;
}

/**
 * Gameplay hook for crowd reactions. (dirX, dirZ) is a world direction (need not be normalised):
 *  - 'flee': run that way for ~2.6 s (arms up), catch breath, then walk back to the beat and carry on.
 *            Ignored while down or getting up.
 *  - 'down': knocked down — topples AWAY along (dirX, dirZ) (pass the car's velocity), slides a little,
 *            lies ~4.5 s, gets up (1.3 s), walks back. Ignored if already down.
 *  - 'walk' / 'idle': stop reacting now and walk back to the beat.
 */
export function setPedestrianState(i: number, s: PedState, dirX = 0, dirZ = 0) {
  const p = peds[i];
  if (!p) return;
  const L = Math.hypot(dirX, dirZ);
  const ux = L > 1e-4 ? dirX / L : -Math.sin(p.yaw), uz = L > 1e-4 ? dirZ / L : -Math.cos(p.yaw);
  if (s === 'down') {
    if (p.state === 'down') return;
    p.state = 'down'; p.mode = MODE.down; p.t0 = crowdTime.value; p.timer = 4.5;
    p.yaw = Math.atan2(-ux, -uz); p.fdx = ux; p.fdz = uz; // faces the push so the back lands along it
  } else if (s === 'flee') {
    if (p.state === 'down' || p.state === 'getup') return;
    p.state = 'flee'; p.mode = MODE.flee; p.t0 = crowdTime.value; p.timer = 2.6; p.fdx = ux; p.fdz = uz;
    p.yaw = Math.atan2(ux, uz);
  } else if (p.state !== 'walk' && p.state !== 'idle') {
    if (p.state === 'down') { p.state = 'getup'; p.mode = MODE.getup; p.t0 = crowdTime.value; p.timer = 1.3; }
    else { p.state = 'return'; p.timer = 0; }
  }
}
/** Current behaviour of pedestrian i: 'walk' | 'idle' | 'flee' | 'down' | 'getup' | 'return' (undefined if out of range). */
export function getPedestrianState(i: number) { return peds[i]?.state; }
/** Indices of pedestrians within r metres of (x, z), by live position. */
export function pedestriansNear(x: number, z: number, r: number) {
  const out: number[] = [];
  const r2 = r * r;
  for (let i = 0; i < peds.length; i++) { const p = peds[i]; const dx = p.x - x, dz = p.z - z; if (dx * dx + dz * dz < r2) out.push(i); }
  return out;
}

const CROWD = { near: 45, far: 420 };
let statsFn: () => { mesh: string; verts: number; drawn: number }[] = () => [];
/** Debug: per crowd mesh, its vertex count and how many figures it drew last frame. */
export function crowdStats() { return { total: peds.length, meshes: statsFn() }; }

export function buildPeople(ctx: CityCtx) {
  const M = mats();
  const rnd = ctx.rnd;
  PEDESTRIANS.length = 0;

  const TOPS = [P.mint, P.apricot, P.salt, P.skyEnamel, faded(P.cobalt, 0.35), P.bone, faded(P.oxide, 0.35), faded(P.sulfur, 0.45), faded(P.taupe, 0.2, P.ink)];
  const BOTTOMS = [P.taupe, faded(P.asphalt, 0.2), P.bone, faded(P.cobalt, 0.5, P.taupe), faded(P.ink, 0.3, P.taupe), faded(P.apricot, 0.5, P.taupe)];
  const HATS = [P.salt, P.bone, faded(P.sulfur, 0.5, P.bone), faded(P.mint, 0.2), faded(P.oxide, 0.4), faded(P.cobalt, 0.5, P.bone), faded(P.ink, 0.3, P.taupe)];
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  type Where = 'prom' | 'street' | 'shelter';
  const tplFor = (where: Where) => {
    const r = rnd();
    if (where === 'prom') return r < 0.2 ? 3 : r < 0.38 ? 2 : r < 0.56 ? 1 : r < 0.7 ? 4 : r < 0.85 ? 0 : 5;
    if (where === 'street') return r < 0.32 ? 0 : r < 0.6 ? 1 : r < 0.7 ? 4 : r < 0.82 ? 2 : r < 0.9 ? 3 : 5;
    return r < 0.45 ? 0 : r < 0.8 ? 1 : r < 0.9 ? 4 : 2;
  };
  const person = (x: number, y: number, z: number, yaw: number, pose: Pose, where: Where, walkTo?: [number, number]) => {
    let tpl = tplFor(where);
    if (pose === 'lean' && (tpl === 3 || tpl === 5)) tpl = 2; // no parasols or children on the rail
    const top = pick(TOPS);
    let bot = pick(BOTTOMS);
    if (bot === top) bot = BOTTOMS[0];
    const walker = !!walkTo;
    const len = walkTo ? Math.hypot(walkTo[0] - x, walkTo[1] - z) : 0;
    const mode = pose === 'sit' ? MODE.sit : pose === 'lean' ? MODE.lean : walker ? MODE.walk : MODE.stand;
    const p: Ped = {
      x, y, z, yaw, pose, state: walker ? 'walk' : 'idle', parts: [],
      tpl, phase: rnd() * 6.28, cadence: 0.92 + rnd() * 0.16, scale: 0.95 + rnd() * 0.09, t0: 0, mode, baseMode: mode,
      top: new THREE.Color(top), bot: new THREE.Color(bot), hat: new THREE.Color(pick(HATS)),
      ax: x, az: z, bx: walkTo?.[0] ?? x, bz: walkTo?.[1] ?? z, s: rnd() * len, dir: rnd() < 0.5 ? 1 : -1, speed: 1.15 + rnd() * 0.35, len,
      homeYaw: yaw, basePose: pose, walker, ox: 0, oz: 0, oyaw: 0, timer: 0, fdx: 0, fdz: 0, pause: 0,
      zMax: z < SEAWALL.face ? SEAWALL.face - 0.7 : 1e9,
    };
    if (tpl === 5) p.speed *= 0.9;
    peds.push(p);
    return p;
  };
  const talkers = (x: number, y: number, z: number, n: number, where: Where) => {
    // a knot of 2–3 people turned toward each other; one of them talks with her hands
    for (let j = 0; j < n; j++) {
      const a = (j / n) * Math.PI * 2 + rnd() * 0.4;
      const px = x + Math.sin(a) * 0.62, pz = z + Math.cos(a) * 0.62;
      const p = person(px, y, pz, Math.atan2(x - px, z - pz), 'stand', where);
      if (j === 0) p.mode = p.baseMode = MODE.talk;
    }
  };

  // ---- the Corniche: benches facing the Floor, people at the rail, strollers, knots under the lamps ----
  const gaps = RAMPS.map((r) => [r.x - r.width / 2 - 2, r.x + r.width / 2 + 2]);
  const inGap = (x: number) => gaps.some(([a, b]) => x > a && x < b);
  const py = PROMENADE.y;
  for (let x = -760; x < 760; x += 26) {
    // benches sit at x+6.5 and x+19.5 in each 26 m bay (streets.ts); sitters face the sea (+z)
    for (const bx of [x + 6.5, x + 19.5]) {
      if (inGap(bx) || inGap(x) || inGap(x + 13) || rnd() > 0.3) continue;
      person(bx + (rnd() - 0.5) * 1.0 - 0.35, py, SEAWALL.face - 3.25, 0, 'sit', 'prom');
      if (rnd() < 0.45) person(bx + 0.55, py, SEAWALL.face - 3.25, 0, 'sit', 'prom');
    }
    if (rnd() < 0.3 && !inGap(x + 3)) person(x + 3 + rnd() * 6, py, SEAWALL.face - 0.95, 0, 'lean', 'prom');
    // under the Corniche lamp (its pool lands at x, z ≈ 1): a knot of talkers, readable at night
    if (rnd() < 0.22 && !inGap(x)) talkers(x + 0.8, py, 1.2, 2 + (rnd() < 0.4 ? 1 : 0), 'prom');
  }
  // strollers: walk a stretch of promenade and back, in two lanes; some in pairs
  for (let k = 0; k < 90; k++) {
    const x0 = -740 + rnd() * 1480;
    if (inGap(x0)) continue;
    const L = 30 + rnd() * 60;
    let x1 = x0 + (rnd() < 0.5 ? L : -L);
    for (const [a, b] of gaps) { if (x0 < a && x1 > a) x1 = a - 1; if (x0 > b && x1 < b) x1 = b + 1; }
    const z = (rnd() < 0.5 ? -0.6 : 2.6) + (rnd() - 0.5) * 0.8;
    const p0 = person(x0, py, z, 0, 'walk', 'prom', [x1, z]);
    if (rnd() < 0.25) { const q = person(x0, py, z + 0.7, 0, 'walk', 'prom', [x1, z + 0.7]); q.s = p0.s; q.dir = p0.dir; q.speed = p0.speed; }
  }
  // fishermen at the parapet, rods out over a sea that isn't there, lines hanging down onto the salt
  {
    const rods = new BoxBatch(M.steel, false);
    const lines: number[] = [];
    for (const fx of [-412, 118, 236, 512]) { // (−76 is Old Anzor's spot: a named NPC, see npcs.ts)
      if (inGap(fx)) continue;
      const z = SEAWALL.face - 1.0;
      const p = person(fx, py, z, 0, 'lean', 'prom');
      p.tpl = rnd() < 0.5 ? 4 : 0;
      const tipY = py + 4.6, tipZ = SEAWALL.face + 3.4;
      rods.beam(fx + 0.25, py + 1.15, z + 0.25, fx + 0.6, tipY, tipZ, 0.035, 0.035, faded(P.ink, 0.3, P.taupe));
      lines.push(fx + 0.6, tipY, tipZ, fx + 0.65, -5.6, tipZ + 0.6);
      rods.add(fx - 0.7, py, z - 0.2, 0.32, 0.36, 0.32, 0, faded(P.cobalt, 0.4, P.taupe)); // bucket
    }
    ctx.group.add(buildChunked(rods, 256, 400));
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    ctx.group.add(new THREE.LineSegments(lg, M.wire));
  }
  // Dilnoza's kiosk (npcs.ts, x 210): a short queue on the road side of the hatch
  for (let j = 0; j < 3; j++) person(210.4 + (rnd() - 0.5) * 0.3, py, -6.1 - j * 0.85, Math.PI, 'stand', 'prom');
  // waiting at the shelters, sometimes a pair talking
  for (const s of SHELTERS) {
    if (rnd() < 0.25) continue;
    const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
    const n = 1 + Math.floor(rnd() * 3);
    for (let j = 0; j < n; j++) {
      const lx = (rnd() - 0.5) * 2.4, lz = 0.6 + rnd() * 0.5;
      const p = person(s.x + lx * c + lz * sn, 0.18, s.z - lx * sn + lz * c, s.yaw + (rnd() - 0.5) * 0.8, 'stand', 'shelter');
      if (j === 1 && rnd() < 0.5) p.mode = p.baseMode = MODE.talk;
    }
  }
  // the avenues: walkers on both pavements, up and down a block or so
  for (let k = 0; k < 120; k++) {
    const rx = ROADS_X[Math.floor(rnd() * ROADS_X.length)];
    const side = rnd() < 0.5 ? -1 : 1;
    const z0 = -690 + rnd() * 640, L = 25 + rnd() * 70;
    const x = rx + side * (ROAD_W / 2 + 1.6 + rnd() * 1.6);
    const r = rnd();
    if (r < 0.82) person(x, 0.18, z0, 0, 'walk', 'street', [x, Math.min(-30, z0 + L)]);
    else if (r < 0.91) talkers(x, 0.18, z0, 2, 'street');
    else person(x, 0.18, z0, rnd() * 6.28, 'stand', 'street');
  }

  // ---- meshes: per silhouette, a near and a far instanced mesh ----
  const cap = Math.max(1, peds.length);
  const groups = TPLS.map((T) => [false, true].map((lo) => {
    const { g, piv, tplU } = buildFigure(T, lo);
    const attr = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(cap * n), n).setUsage(THREE.DynamicDrawUsage);
    const anim = attr(4), top = attr(3), bot = attr(3), hat = attr(3);
    g.setAttribute('iAnim', anim); g.setAttribute('iTop', top); g.setAttribute('iBot', bot); g.setAttribute('iHat', hat);
    const { m, d } = crowdMaterial(piv, tplU);
    const mesh = new THREE.InstancedMesh(g, m, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.customDepthMaterial = d;
    mesh.castShadow = true; mesh.receiveShadow = !lo;
    mesh.frustumCulled = false; // culled per figure on the CPU
    mesh.count = 0;
    mesh.name = `crowd:${T.name}${lo ? ':far' : ''}`;
    ctx.group.add(mesh);
    return { mesh, anim, top, bot, hat, n: 0 };
  }));

  statsFn = () => groups.flat().map((l) => ({ mesh: l.mesh.name, verts: l.mesh.geometry.attributes.position.count, drawn: l.n }));

  const along = (p: Ped) => (p.len > 0 ? p.s / p.len : 0);
  const behave = (p: Ped, dt: number) => {
    if (p.state === 'walk' && p.walker) {
      if (p.pause > 0) { p.pause -= dt; p.mode = MODE.stand; if (p.pause <= 0) { p.dir = -p.dir; p.mode = MODE.walk; } }
      else {
        p.s += p.dir * p.speed * dt;
        if (p.s > p.len || p.s < 0) { p.s = THREE.MathUtils.clamp(p.s, 0, p.len); p.pause = 0.8 + Math.random() * 2.5; }
        p.mode = MODE.walk;
      }
      p.yaw = Math.atan2((p.bx - p.ax) * p.dir, (p.bz - p.az) * p.dir) + p.oyaw;
    } else if (p.state === 'idle' || p.state === 'walk') {
      p.yaw = p.homeYaw + p.oyaw;
    } else if (p.state === 'flee') {
      p.timer -= dt;
      const sp = 5.2 * Math.min(1, p.timer + 0.4);
      p.ox += p.fdx * sp * dt; p.oz += p.fdz * sp * dt;
      if (p.timer <= 0) { p.state = 'return'; p.timer = 1.6; p.mode = MODE.stand; }
    } else if (p.state === 'down') {
      p.timer -= dt;
      if (p.timer > 3.9) { const sl = (p.timer - 3.9) * 3; p.ox += p.fdx * sl * dt; p.oz += p.fdz * sl * dt; } // slides on landing
      if (p.timer <= 0) { p.state = 'getup'; p.mode = MODE.getup; p.t0 = crowdTime.value; p.timer = 1.3; }
    } else if (p.state === 'getup') {
      p.timer -= dt;
      if (p.timer <= 0) { p.state = 'return'; p.timer = 1.4; p.mode = MODE.stand; }
    } else if (p.state === 'return') {
      if (p.timer > 0) { p.timer -= dt; p.mode = MODE.stand; }
      else {
        const d = Math.hypot(p.ox, p.oz);
        if (d < 0.08) {
          p.ox = p.oz = 0;
          p.state = p.walker ? 'walk' : 'idle';
          p.mode = p.baseMode;
        } else {
          const st = Math.min(d, 1.3 * dt);
          p.ox -= (p.ox / d) * st; p.oz -= (p.oz / d) * st;
          p.mode = MODE.walk; p.yaw = Math.atan2(-p.ox, -p.oz);
        }
      }
    }
    const u = along(p);
    const bx = p.ax + (p.bx - p.ax) * u, bz = p.az + (p.bz - p.az) * u;
    if (bz + p.oz > p.zMax) p.oz = p.zMax - bz; // nobody runs off the sea wall
    p.x = bx + p.ox; p.z = bz + p.oz;
  };

  const frustum = new THREE.Frustum(), pm = new THREE.Matrix4(), sphere = new THREE.Sphere(new THREE.Vector3(), 1.3);
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), vS = new THREE.Vector3(), vP = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  let lastNow = performance.now();
  const update = (camera: THREE.Camera) => {
    const now = performance.now();
    const dt = Math.min((now - lastNow) / 1000, 0.1);
    if (dt < 0.004) return; // already ran this frame
    lastNow = now;
    crowdTime.value += dt;
    pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pm);
    const cx = camera.position.x, cz = camera.position.z;
    for (const lods of groups) for (const l of lods) l.n = 0;
    for (const p of peds) {
      behave(p, dt);
      const dx = p.x - cx, dz = p.z - cz, d = Math.sqrt(dx * dx + dz * dz);
      if (d > CROWD.far) continue;
      sphere.center.set(p.x, p.y + 0.9, p.z);
      if (!frustum.intersectsSphere(sphere)) continue;
      const l = groups[p.tpl][d < CROWD.near ? 0 : 1];
      const i = l.n++;
      q.setFromAxisAngle(up, p.yaw);
      mtx.compose(vP.set(p.x, p.y, p.z), q, vS.setScalar(p.scale));
      l.mesh.setMatrixAt(i, mtx);
      l.anim.setXYZW(i, p.phase, p.mode, p.t0, p.cadence / p.scale);
      l.top.setXYZ(i, p.top.r, p.top.g, p.top.b);
      l.bot.setXYZ(i, p.bot.r, p.bot.g, p.bot.b);
      l.hat.setXYZ(i, p.hat.r, p.hat.g, p.hat.b);
    }
    for (const lods of groups) for (const l of lods) {
      l.mesh.count = l.n;
      if (!l.n) continue;
      l.mesh.instanceMatrix.clearUpdateRanges(); l.mesh.instanceMatrix.addUpdateRange(0, l.n * 16); l.mesh.instanceMatrix.needsUpdate = true;
      for (const [a, w] of [[l.anim, 4], [l.top, 3], [l.bot, 3], [l.hat, 3]] as [THREE.InstancedBufferAttribute, number][]) { a.clearUpdateRanges(); a.addUpdateRange(0, l.n * w); a.needsUpdate = true; }
    }
  };
  // driven from the render loop without a main.ts hook: the first perspective-camera render each frame
  const tick = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  tick.frustumCulled = false;
  tick.name = 'crowd:tick';
  tick.onBeforeRender = (_r, _s, camera) => { if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) update(camera); };
  ctx.group.add(tick);
}
