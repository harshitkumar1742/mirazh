import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Shared building kit helpers: instanced boxes and merged arbitrary geometry, one draw call per material.
 * Everything the world artist builds goes through one of these two so the frame stays cheap.
 */

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();

/** unit cube with its base at y=0 */
export const UNIT = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

/** Collects instances of one geometry per material (default: the unit box). */
export class BoxBatch {
  mats: THREE.Matrix4[] = [];
  colors: THREE.Color[] = [];
  constructor(public material: THREE.Material, public cast = true, public geo: THREE.BufferGeometry = UNIT) {}
  /** Box with its base centre at (x,y,z). rotY radians. Optional extra rotations rx, rz (applied YXZ). */
  add(x: number, y: number, z: number, sx: number, sy: number, sz: number, rotY = 0, color?: number | THREE.Color, rx = 0, rz = 0) {
    _e.set(rx, rotY, rz, 'YXZ');
    const m = new THREE.Matrix4().compose(_v.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz));
    this.mats.push(m);
    this.colors.push(color instanceof THREE.Color ? color.clone() : new THREE.Color(color ?? 0xffffff));
  }
  /** A beam from point a to point b (centre-line), cross-section w × h. Uses a unit box centred at origin. */
  beam(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number, color?: number) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const L = Math.hypot(dx, dy, dz);
    const dir = _v.set(dx, dy, dz).normalize();
    _q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    // UNIT has base at y=0: shift so the beam is centred on the line
    const m = new THREE.Matrix4().compose(new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _s.set(w, h, L));
    m.multiply(new THREE.Matrix4().makeTranslation(0, -0.5, 0));
    this.mats.push(m);
    this.colors.push(new THREE.Color(color ?? 0xffffff));
  }
  /** Box in a parent frame: local base-centre (x,y,z), size, local yaw, then the parent matrix. */
  addLocal(parent: THREE.Matrix4, x: number, y: number, z: number, sx: number, sy: number, sz: number, rotY = 0, color?: number | THREE.Color, rx = 0, rz = 0) {
    _e.set(rx, rotY, rz, 'YXZ');
    const m = new THREE.Matrix4().compose(_v.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz));
    this.mats.push(parent.clone().multiply(m));
    this.colors.push(color instanceof THREE.Color ? color.clone() : new THREE.Color(color ?? 0xffffff));
  }
  get count() { return this.mats.length; }
  build() {
    const mesh = new THREE.InstancedMesh(this.geo, this.material, Math.max(1, this.mats.length));
    mesh.count = this.mats.length;
    this.mats.forEach((m, i) => { mesh.setMatrixAt(i, m); mesh.setColorAt(i, this.colors[i]); });
    mesh.castShadow = this.cast;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    mesh.computeBoundingBox();
    return mesh;
  }
}

/** Merges arbitrary geometries (with transform + vertex colour) into one mesh per material. */
export class GeoBatch {
  parts: THREE.BufferGeometry[] = [];
  constructor(public material: THREE.Material, public cast = true) {
    (material as THREE.MeshStandardMaterial).vertexColors = true;
  }
  add(geo: THREE.BufferGeometry, x: number, y: number, z: number, rotY = 0, color: number = 0xffffff, scale = 1, rx = 0, rz = 0) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    _e.set(rx, rotY, rz, 'YXZ');
    g.applyMatrix4(new THREE.Matrix4().compose(_v.set(x, y, z), _q.setFromEuler(_e), _s.setScalar(scale)));
    const c = new THREE.Color(color);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    this.parts.push(g);
  }
  addMatrix(geo: THREE.BufferGeometry, m: THREE.Matrix4, color: number = 0xffffff) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(m);
    const c = new THREE.Color(color);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    this.parts.push(g);
  }
  build() {
    const geo = this.parts.length ? mergeGeometries(this.parts, false)! : new THREE.BufferGeometry();
    this.parts = [];
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.castShadow = this.cast;
    mesh.receiveShadow = true;
    return mesh;
  }
}

/** Simple extrusion of a 2D profile in the XY plane along z, centred on z. */
export function extrude(points: [number, number][], depth: number, holes: [number, number][][] = []) {
  const s = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 24 });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Catenary sag between two points; returns flat [x,y,z,...] line-segment pairs. */
export function catenary(a: THREE.Vector3, b: THREE.Vector3, sag: number, segs = 10, out: number[] = []) {
  let px = a.x, py = a.y, pz = a.z;
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
    const y = a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t);
    out.push(px, py, pz, x, y, z);
    px = x; py = y; pz = z;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Distance culling. Small props are built in spatial chunks; a cheap per-frame check (run from the
// land plane's onBeforeRender with the main camera) hides chunks beyond their max distance. The shadow
// pass then skips them too. One-frame lag is invisible.
const culled: { obj: THREE.Object3D; c: THREE.Vector3; r: number; max2: number }[] = [];
export function registerCull(obj: THREE.Object3D, maxDist: number, center?: THREE.Vector3, radius = 0) {
  let c = center;
  if (!c) {
    const box = new THREE.Box3().setFromObject(obj);
    c = box.getCenter(new THREE.Vector3());
    radius = box.getSize(new THREE.Vector3()).length() / 2;
  }
  culled.push({ obj, c, r: radius, max2: (maxDist + radius) * (maxDist + radius) });
}
let lastCullFrame = -1;
export function runCull(camera: THREE.Camera) {
  if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
  const p = camera.position;
  for (const e of culled) e.obj.visible = e.c.distanceToSquared(p) < e.max2;
}
export function installCuller(anchor: THREE.Mesh) {
  anchor.onBeforeRender = (_r, _s, cam) => {
    const f = (_r as THREE.WebGLRenderer).info.render.frame;
    if (f === lastCullFrame) return;
    lastCullFrame = f;
    runCull(cam);
  };
}

/**
 * Chunked, distance-culled instancing with cross-module merging. buildChunked() only queues a batch: every
 * batch that shares a material, a geometry and a shadow flag is merged into one pool (so the buildings', the
 * streets' and the landmarks' concrete all become the same few draw calls), then flushChunks() builds one
 * instanced mesh per pool per spatial cell. Returns an empty group so call sites stay unchanged.
 */
const pools = new Map<string, { geo: THREE.BufferGeometry; mat: THREE.Material; cast: boolean; maxDist: number; mats: THREE.Matrix4[]; colors: THREE.Color[] }>();
export function buildChunked(b: BoxBatch, _cell: number, maxDist: number) {
  const key = `${b.material.uuid}|${b.geo.uuid}|${b.cast ? 1 : 0}`;
  let p = pools.get(key);
  if (!p) { p = { geo: b.geo, mat: b.material, cast: b.cast, maxDist, mats: [], colors: [] }; pools.set(key, p); }
  p.maxDist = Math.max(p.maxDist, maxDist);
  p.mats.push(...b.mats);
  p.colors.push(...b.colors);
  return new THREE.Group();
}
export function flushChunks(parent: THREE.Object3D, cell = 400) {
  const v = new THREE.Vector3();
  let nMesh = 0;
  const names: string[] = [];
  for (const p of pools.values()) {
    const cells = new Map<string, number[]>();
    p.mats.forEach((m, i) => {
      v.setFromMatrixPosition(m);
      const k = `${Math.floor(v.x / cell)},${Math.floor(v.z / cell)}`;
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k)!.push(i);
    });
    for (const [k, idx] of cells) {
      const mesh = new THREE.InstancedMesh(p.geo, p.mat, idx.length);
      idx.forEach((src, i) => { mesh.setMatrixAt(i, p.mats[src]); mesh.setColorAt(i, p.colors[src]); });
      mesh.castShadow = p.cast;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      parent.add(mesh); nMesh++;
      const [cx, cz] = k.split(',').map(Number);
      registerCull(mesh, p.maxDist, new THREE.Vector3((cx + 0.5) * cell, 0, (cz + 0.5) * cell), cell * 0.75);
    }
  }
  for (const p of pools.values()) names.push(`${(p.mat as THREE.MeshStandardMaterial).name || p.mat.uuid.slice(0, 4)}:${p.geo.type}:${p.cast ? 'c' : '-'}:${p.mats.length}`);
  if (typeof window !== 'undefined') (window as any).__chunks = { pools: pools.size, meshes: nMesh, names };
  pools.clear();
}
