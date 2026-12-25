import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Rapier } from '../physics/physics';
import { PIER as CITY_PIER, SEAWALL, RAMPS } from '../world/city';
import { P } from '../core/palette';
import { weathered } from '../render/weathered';
import { seabedHeight } from '../world/terrain';

/**
 * The pier that ends in sand (built by the world in seaedge.ts from city.ts PIER): the showpiece jump.
 * Deck top at y≈0.2 from the wall face (z=6) to zEnd, then a long drop onto the Floor.
 */
export const JUMP = { x: CITY_PIER.x, w: CITY_PIER.w, zDeck: SEAWALL.face, zEnd: SEAWALL.face + CITY_PIER.len - 46, deckY: SEAWALL.top };

/**
 * Gameplay props: the objective marker (a tide-gauge staff: the only way anyone in Mirazh still
 * measures the sea) and the procession pennants.
 */
export class MissionProps {
  marker: THREE.Group;
  private markerBeam: THREE.Mesh;
  private pennants: THREE.Group;
  private flagMat: THREE.MeshStandardMaterial;
  private lanternMat!: THREE.MeshStandardMaterial;
  targetBeam!: THREE.Mesh;

  constructor(R: Rapier, world: RAPIER.World, private scene: THREE.Scene) {
    // ---------- invisible fill under each ramp ----------
    // the ramps are 1 m slabs; approached from the side on the Floor a car could slip underneath and
    // reach the wall gap, where there is nothing below. A deep solid wedge under each ramp closes it.
    {
      const body = world.createRigidBody(R.RigidBodyDesc.fixed());
      for (const r of RAMPS) {
        const len = 70, y1 = seabedHeight(r.x, len) + 0.1, dy = 0.02 - y1;
        const L = Math.hypot(len, dy), ang = Math.atan2(dy, len), hy = 5;
        // top surface sits 4 cm under the ramp's top, so wheels still ride the world's slab
        const cy = (0.02 + y1) / 2 - 0.04 - Math.cos(ang) * hy, cz = len / 2 - Math.sin(ang) * hy;
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(ang, 0, 0));
        world.createCollider(R.ColliderDesc.cuboid(r.width / 2, hy, L / 2).setTranslation(r.x, cy, cz).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }).setFriction(0.9), body);
      }
    }
    // ---------- tide-gauge staff marker ----------
    this.marker = new THREE.Group();
    const bandA = new THREE.MeshStandardMaterial({ color: P.salt, roughness: 0.6 });
    const bandB = new THREE.MeshStandardMaterial({ color: P.ink, roughness: 0.6 });
    // a tall staff (14 m) so it reads across the Floor, a lantern on top, a soft column of light
    for (let i = 0; i < 28; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 0.6), i % 2 ? bandB : bandA);
      m.position.y = 0.25 + i * 0.5;
      m.castShadow = true;
      this.marker.add(m);
    }
    this.flagMat = new THREE.MeshStandardMaterial({ color: P.sulfur, roughness: 0.7, side: THREE.DoubleSide, emissive: P.sulfur, emissiveIntensity: 0.15 });
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.0, 8, 1).translate(1.8, 0, 0), this.flagMat);
    flag.position.y = 12.9;
    flag.name = 'flag';
    this.marker.add(flag);
    this.lanternMat = new THREE.MeshStandardMaterial({ color: P.sodium, emissive: P.sodium, emissiveIntensity: 2.5, roughness: 0.3 });
    const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.0, 0.9), this.lanternMat);
    lantern.position.y = 14.4;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.1, 0.8), bandB);
    cap.position.y = 14.8;
    this.marker.add(lantern, cap);
    // up close the column fades out; a crisp ink ring on the ground and a chequered daymark take over
    const ringMat = new THREE.MeshBasicMaterial({ color: P.ink, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, fog: false });
    // the ground ring is its own object: it stays when the staff steps out of the frame on arrival
    const goldMat = new THREE.MeshBasicMaterial({ color: P.sulfur, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: false });
    this.ground = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(5.2, 5.9, 48).rotateX(-Math.PI / 2), ringMat);
    const gold = new THREE.Mesh(new THREE.RingGeometry(5.9, 6.5, 48).rotateX(-Math.PI / 2), goldMat);
    const tick = new THREE.Mesh(new THREE.RingGeometry(3.2, 3.45, 48).rotateX(-Math.PI / 2), ringMat);
    ring.position.y = gold.position.y = tick.position.y = 0.06;
    this.ground.add(ring, gold, tick);
    this.ground.visible = false;
    scene.add(this.ground);
    // a dashed line on the ground: the arc to slide round the staff (M0)
    {
      const dashes: THREE.BufferGeometry[] = [];
      const R = 15, n = 28;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2, a1 = a0 + (Math.PI * 2 / n) * 0.55;
        dashes.push(new THREE.RingGeometry(R - 0.35, R + 0.35, 5, 1, a0, a1 - a0).rotateX(-Math.PI / 2));
      }
      // arrowheads every quarter turn, pointing the way round
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.2;
        const tri = new THREE.BufferGeometry();
        const p = (rr: number, aa: number) => [Math.cos(aa) * rr, 0, -Math.sin(aa) * rr];
        tri.setAttribute('position', new THREE.Float32BufferAttribute([...p(R - 1.5, a), ...p(R + 1.5, a), ...p(R, a + 0.16)], 3));
        tri.setIndex([0, 1, 2]);
        tri.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
        tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
        dashes.push(tri);
      }
      this.arc = new THREE.Mesh(mergeGeometries(dashes.map((g) => g.index ? g.toNonIndexed() : g))!, goldMat);
      this.arc.visible = false;
      scene.add(this.arc);
    }
    // a small bobbing pip over the person or car the job is about
    this.pip = new THREE.Mesh(new THREE.OctahedronGeometry(0.34).scale(1, 1.5, 1), new THREE.MeshStandardMaterial({ color: P.sulfur, emissive: P.sulfur, emissiveIntensity: 0.9, roughness: 0.4 }));
    this.pip.visible = false;
    scene.add(this.pip);
    const chk = document.createElement('canvas'); chk.width = chk.height = 64;
    const cg = chk.getContext('2d')!;
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { cg.fillStyle = (i + j) % 2 ? '#1b1d1f' : '#e6b81c'; cg.fillRect(i * 32, j * 32, 32, 32); }
    const chkTex = new THREE.CanvasTexture(chk); chkTex.colorSpace = THREE.SRGBColorSpace; chkTex.magFilter = THREE.NearestFilter;
    const dayMat = new THREE.MeshStandardMaterial({ map: chkTex, roughness: 0.6, side: THREE.DoubleSide });
    for (const ry of [0, Math.PI / 2]) {
      const d = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.8), dayMat);
      d.position.y = 11.2; d.rotation.y = ry; d.castShadow = true;
      this.marker.add(d);
    }
    this.markerBeam = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 160, 24, 1, true).translate(0, 80, 0), beamMaterial(0.55, 160));
    this.marker.add(this.markerBeam);
    // the take-target highlight: a column of light over the mission car
    this.targetBeam = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 60, 24, 1, true).translate(0, 30, 0), beamMaterial(0.5, 60));
    const tRing = new THREE.Mesh(new THREE.RingGeometry(3.7, 4.15, 48).rotateX(-Math.PI / 2), ringMat);
    tRing.position.y = 0.07;
    this.targetBeam.add(tRing);
    this.targetBeam.visible = false;
    scene.add(this.targetBeam);
    this.marker.visible = false;
    scene.add(this.marker);

    // ---------- procession pennants along the Corniche (shown only during the showpiece) ----------
    this.pennants = new THREE.Group();
    const poleMat = weathered({ color: 0xe9e3d6, variation: 0.06, dust: 0.6 });
    const penMat = new THREE.MeshStandardMaterial({ color: P.sulfur, roughness: 0.75, side: THREE.DoubleSide });
    const penMat2 = new THREE.MeshStandardMaterial({ color: P.cobalt, roughness: 0.75, side: THREE.DoubleSide });
    for (let x = 60; x < 380; x += 22) {
      for (const z of [-22.5, -5.2]) {
        const pole = new THREE.Mesh(new THREE.BoxGeometry(0.12, 6.5, 0.12), poleMat);
        pole.position.set(x, 3.25, z);
        const pen = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 2.6).translate(0.45, -1.3, 0), (x / 22) % 2 < 1 ? penMat : penMat2);
        pen.position.set(x + 0.06, 6.3, z);
        pole.castShadow = pen.castShadow = true;
        this.pennants.add(pole, pen);
      }
    }
    this.pennants.visible = false;
    scene.add(this.pennants);
  }

  ground!: THREE.Group;
  arc!: THREE.Mesh;
  pip!: THREE.Mesh;
  private pipAt: { x: number; y: number; z: number } | null = null;
  /** the staff itself is the thing to drive round (slide step): don't hide it on arrival */
  keepStaff = false;
  /** bobbing pip over a person or a car; null hides it */
  showPip(p: { x: number; y: number; z: number } | null) { this.pipAt = p; this.pip.visible = !!p; }
  /** dashed arc on the ground round a point (the slide line); null hides it */
  showArc(p: { x: number; z: number } | null) {
    this.arc.visible = !!p;
    if (p) this.arc.position.set(p.x, (p.z > 24 ? seabedHeight(p.x, p.z) : 0) + 0.12, p.z);
  }
  private markerShown = false;
  /** the staff steps aside when you're right at it (it would stand in the frame) */
  markerProximity(px: number, pz: number) {
    if (!this.markerShown || this.marker.position.y < -300) return;
    this.marker.visible = this.keepStaff || Math.hypot(px - this.marker.position.x, pz - this.marker.position.z) > 24;
  }
  showMarker(x: number, z: number) {
    this.markerShown = true;
    const y = z > 24 ? seabedHeight(x, z) : 0;
    this.marker.position.set(x, y, z);
    this.marker.visible = true;
    this.ground.position.set(x, y, z);
    this.ground.visible = true;
  }
  hideMarker() { this.marker.visible = false; this.markerShown = false; this.ground.visible = false; }
  /** column of light over a car (the one to take); pass null to hide */
  showTarget(p: { x: number; y: number; z: number } | null) {
    this.targetBeam.visible = !!p;
    if (p) this.targetBeam.position.set(p.x, p.y, p.z);
  }
  showPennants(on: boolean) {
    this.pennants.visible = on;
    if (on && !this.crowd) this.crowd = buildCrowd(this.scene);
    if (this.crowd) this.crowd.visible = on;
  }
  private crowd: THREE.Group | null = null;

  /**
   * Shader warm-up: make every prop that starts hidden visible far below the world, so main.ts's
   * boot-time compileAsync builds their programs. Otherwise the first procession / marker / beam
   * compiles mid-game (a multi-second hitch on a loaded machine). `warmDone()` puts them back.
   */
  warm() {
    if (!this.crowd) this.crowd = buildCrowd(this.scene);
    for (const o of [this.crowd, this.marker, this.targetBeam, this.pennants, this.ground, this.arc, this.pip]) { o.visible = true; o.position.y -= 400; }
  }
  warmDone() {
    for (const o of [this.crowd!, this.marker, this.targetBeam, this.pennants, this.ground, this.arc, this.pip]) if (o.position.y < -300) { o.visible = false; o.position.y += 400; }
  }

  /** onlookers step back from a car that comes at them (they never get run over: §2.7) */
  stepAside(px: number, pz: number, dt: number) {
    const g = this.crowd;
    if (!g || !g.visible || g.position.y < -300) return;
    const ppl = g.userData.people as { x: number; z: number; yaw: number; sc: number; i: number; u: number; wave: boolean; ox: number; oz: number }[];
    const M = g.userData.meshes as Record<string, THREE.InstancedMesh>;
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sv = new THREE.Vector3();
    let dirty = false;
    for (const p of ppl) {
      const dx = p.x + p.ox - px, dz = p.z + p.oz - pz, d = Math.hypot(dx, dz);
      let tx = 0, tz = 0;
      if (d < 4.5) { const push = (4.5 - d) * 1.2; tx = p.ox + (dx / (d || 1)) * push; tz = p.oz + (dz / (d || 1)) * push; }
      else if (Math.abs(p.ox) + Math.abs(p.oz) > 0.01 && d > 9) { tx = p.ox * 0.9; tz = p.oz * 0.9; }
      else continue;
      const k = Math.min(1, dt * 6);
      p.ox += (tx - p.ox) * k; p.oz += (tz - p.oz) * k;
      mtx.compose(v.set(p.x + p.ox, 0.2, p.z + p.oz), q.setFromAxisAngle(up, p.yaw), sv.setScalar(p.sc));
      M.mLow.setMatrixAt(p.i, mtx); M.mHead.setMatrixAt(p.i, mtx);
      if (p.wave) { M.mWave.setMatrixAt(p.u, mtx); M.mFlag.setMatrixAt(p.u, mtx); } else M.mDown.setMatrixAt(p.u, mtx);
      dirty = true;
    }
    if (dirty) for (const m of Object.values(M)) m.instanceMatrix.needsUpdate = true;
  }

  update(_dt: number, elapsed: number) {
    if (this.pipAt && this.pip.visible) { this.pip.position.set(this.pipAt.x, this.pipAt.y + Math.sin(elapsed * 3.2) * 0.18, this.pipAt.z); this.pip.rotation.y = elapsed * 1.6; }
    if (!this.marker.visible) return;
    const flag = this.marker.getObjectByName('flag') as THREE.Mesh;
    const pos = flag.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      pos.setZ(i, Math.sin(elapsed * 4 + x * 3) * 0.12 * x);
    }
    pos.needsUpdate = true;
    this.flagMat.emissiveIntensity = 0.12 + Math.sin(elapsed * 3) * 0.05;
    this.lanternMat.emissiveIntensity = 2.2 + Math.sin(elapsed * 2.4) * 0.8;
  }
}

/** soft vertical light column: brightest at the ground, fading upward and toward its silhouette */
function beamMaterial(opacity: number, height: number) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(P.sulfur) }, uOpacity: { value: opacity }, uH: { value: height } },
    vertexShader: `varying float vY; varying vec3 vN; varying vec3 vV; varying float vD;
      void main(){ vY = position.y; vec4 mv = modelViewMatrix * vec4(position,1.0); vD = -mv.z;
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uOpacity; uniform float uH; varying float vY; varying vec3 vN; varying vec3 vV; varying float vD;
      void main(){ float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.0);
        float h = clamp(vY / uH, 0.0, 1.0); float a = uOpacity * edge * pow(1.0 - h, 1.6);
        // gentle up close, HDR-bright far away where the post-process haze would swallow it
        float boost = mix(0.35, 5.0, smoothstep(25.0, 220.0, vD)) * smoothstep(14.0, 32.0, vD); // gone up close
        if (a * boost < 0.004) discard; // invisible parts must not write depth (the haze pass would clear behind them)
        gl_FragColor = vec4(uColor * a * boost, 1.0); }`,
    // HDR additive with depth write: the post-process haze fogs it by its own distance, but a column
    // five times brighter than the sky survives the blend and the tone map, even into the sun
    transparent: true, depthWrite: true, blending: THREE.AdditiveBlending, side: THREE.FrontSide, fog: false,
  });
}

// ---------- the Blessing of the Water: crowd and dressing ----------
const FESTIVE = [P.brine, P.apricot, P.salt, P.sulfur, P.mint, P.cobalt];

/** vertex-coloured merged geometry from parts */
function coloured(parts: [THREE.BufferGeometry, number][]) {
  const geos = parts.map(([g, c]) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const a of Object.keys(n.attributes)) if (a !== 'position' && a !== 'normal') n.deleteAttribute(a);
    const col = new THREE.Color(c), arr = new Float32Array(n.attributes.position.count * 3);
    for (let i = 0; i < arr.length; i += 3) { arr[i] = col.r; arr[i + 1] = col.g; arr[i + 2] = col.b; }
    n.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return n;
  });
  return mergeGeometries(geos, false)!;
}
const festiveMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.75, side: THREE.DoubleSide });

/**
 * Dress the Chairman's landaulet: a flower heap on the bonnet, a garland swagged across the grille,
 * long ribbons streaming from the pennant staffs, a wreath on the boot. One merged mesh.
 */
export function dressChairman(group: THREE.Object3D) {
  if (group.getObjectByName('dressing')) return;
  const parts: [THREE.BufferGeometry, number][] = [];
  let k = 0;
  const flower = (x: number, y: number, z: number, r = 0.07) => { parts.push([new THREE.IcosahedronGeometry(r, 0).translate(x, y, z), FESTIVE[(k++ * 7) % 4]]); };
  // bonnet heap
  for (let i = 0; i < 46; i++) {
    const a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * 0.42;
    flower(2.05 + Math.cos(a) * rr * 1.3, 0.93 + (0.42 - rr) * 0.35 + Math.random() * 0.04, Math.sin(a) * rr, 0.06 + Math.random() * 0.04);
  }
  // garland swag across the grille, wing to wing
  for (let i = 0; i <= 26; i++) {
    const u = i / 26, z = (u - 0.5) * 1.7, y = 0.78 - Math.sin(u * Math.PI) * 0.26;
    flower(2.9, y, z, 0.055);
  }
  // boot wreath
  for (let i = 0; i < 22; i++) { const a = (i / 22) * Math.PI * 2; flower(-2.88, 0.72 + Math.sin(a) * 0.2, Math.cos(a) * 0.2, 0.05); }
  // ribbons from the pennant staffs, streaming back over the car
  for (const sz of [-1, 1]) for (let r = 0; r < 2; r++) {
    const len = 2.4 + r * 0.6;
    const g = new THREE.PlaneGeometry(len, 0.07, 10, 1).translate(-len / 2, 0, 0);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) { const x = pos.getX(i); pos.setY(i, pos.getY(i) + x * 0.12 + Math.sin(x * 2.2 + r) * 0.06); pos.setZ(i, Math.sin(x * 1.7 + r * 2) * 0.08); }
    g.rotateX(Math.PI / 2 * 0.15);
    parts.push([g.translate(2.4, 1.3 - r * 0.06, sz * (0.8 + r * 0.06)), r ? P.cobalt : P.sulfur]);
  }
  // little rear-wing flags
  for (const sz of [-1, 1]) {
    parts.push([new THREE.BoxGeometry(0.02, 0.45, 0.02).translate(-2.3, 1.15, sz * 0.82), P.salt]);
    parts.push([new THREE.PlaneGeometry(0.28, 0.18).translate(-2.44, 1.3, sz * 0.82), P.brine]);
  }
  const m = new THREE.Mesh(coloured(parts), festiveMat);
  m.name = 'dressing';
  m.castShadow = true;
  group.add(m);
}

/** a cortege car: a short staff with two ribbons on each front wing */
export function dressCortege(group: THREE.Object3D) {
  if (group.getObjectByName('dressing')) return;
  const parts: [THREE.BufferGeometry, number][] = [];
  for (const sz of [-1, 1]) {
    parts.push([new THREE.BoxGeometry(0.02, 0.5, 0.02).translate(1.9, 1.1, sz * 0.75), P.salt]);
    parts.push([new THREE.PlaneGeometry(0.34, 0.2).translate(1.72, 1.26, sz * 0.75), sz > 0 ? P.sulfur : P.cobalt]);
    parts.push([new THREE.PlaneGeometry(1.2, 0.05).translate(1.3, 1.22, sz * 0.76), P.brine]);
  }
  const m = new THREE.Mesh(coloured(parts), festiveMat);
  m.name = 'dressing';
  group.add(m);
}

/**
 * Onlookers lining the Corniche for the blessing (silhouette first, art doc §2.6): wide trousers, work
 * jackets, headscarves, a few children, small paper flags. Instanced: legs, torso, head, flag.
 */
function buildCrowd(scene: THREE.Scene) {
  const g = new THREE.Group();
  let seed = 7;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // spots: x, z, yaw, scale, waving
  const spots: [number, number, number, number, boolean][] = [];
  const add = (x: number, z: number, yaw: number) => spots.push([x, z, yaw + (r() - 0.5) * 0.6, r() < 0.14 ? 0.6 : 0.82 + r() * 0.13, r() < 0.28]);
  for (let x = 92; x < 384; x += 0.75 + r() * 1.1) {
    if (r() < 0.55) add(x + r() * 0.5, -23.6 - r() * 0.8, Math.PI); // north pavement, facing the road
    if (r() < 0.7) add(x + r() * 0.5, -5.9 + r() * 0.5, 0); // promenade, front row
    if (r() < 0.35) add(x + r() * 0.5, -4.6 + r() * 0.6, 0); // promenade, second row
  }
  const n = spots.length;
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, rz = 0) => new THREE.BoxGeometry(w, h, d).translate(0, -h / 2, 0).rotateZ(rz).translate(x, y, z);
  const merge = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts.map((p) => { const q = p.index ? p.toNonIndexed() : p; q.deleteAttribute('uv'); return q; }))!;
  // wide trousers, work jacket with shoulders, arms; one variant with an arm up holding a paper flag
  const lower = merge([box(0.34, 0.16, 0.22, 0, 0.95, 0),
    new THREE.CylinderGeometry(0.06, 0.1, 0.9, 6).translate(-0.09, 0.45, 0), new THREE.CylinderGeometry(0.06, 0.1, 0.9, 6).translate(0.09, 0.45, 0)]);
  const torso = () => new THREE.CylinderGeometry(0.2, 0.17, 0.7, 7).translate(0, 1.24, 0);
  const upDown = merge([torso(), box(0.09, 0.58, 0.1, -0.25, 1.52, 0, 0.08), box(0.09, 0.58, 0.1, 0.25, 1.52, 0, -0.08)]);
  const upWave = merge([torso(), box(0.09, 0.58, 0.1, -0.25, 1.52, 0, 0.08), box(0.09, 0.6, 0.1, 0.27, 1.5, 0, Math.PI - 0.25).translate(0, 0.62, 0)]);
  const head = new THREE.SphereGeometry(0.1, 8, 6).translate(0, 1.72, 0);
  const flag = coloured([[new THREE.BoxGeometry(0.014, 0.42, 0.014).translate(0.4, 2.25, 0), P.salt], [new THREE.PlaneGeometry(0.24, 0.15).translate(0.52, 2.38, 0), P.sulfur]]);
  const TOPS = [P.mint, P.apricot, P.salt, P.skyEnamel, P.bone, P.brine, P.sulfur, P.cobalt];
  const BOTTOMS = [P.taupe, P.bone, P.asphalt, P.shadowTeal, P.ink];
  const SKIN = new THREE.Color(P.apricot).lerp(new THREE.Color(P.taupe), 0.45).getHex();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const nWave = spots.filter((p) => p[4]).length;
  const mLow = new THREE.InstancedMesh(lower, mat, n), mHead = new THREE.InstancedMesh(head, mat, n);
  const mDown = new THREE.InstancedMesh(upDown, mat, n - nWave), mWave = new THREE.InstancedMesh(upWave, mat, nWave);
  const mFlag = new THREE.InstancedMesh(flag, festiveMat, nWave);
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
  let iD = 0, iW = 0;
  spots.forEach(([x, z, yaw, sc, wave], i) => {
    mtx.compose(new THREE.Vector3(x, 0.2, z), q.setFromAxisAngle(up, yaw), new THREE.Vector3(sc, sc, sc));
    mLow.setMatrixAt(i, mtx); mLow.setColorAt(i, c.set(BOTTOMS[Math.floor(r() * BOTTOMS.length)]));
    mHead.setMatrixAt(i, mtx); mHead.setColorAt(i, c.set(r() < 0.4 ? TOPS[Math.floor(r() * 5)] : SKIN)); // headscarves and caps read as colour
    const top = c.set(TOPS[Math.floor(r() * TOPS.length)]);
    if (wave) { mWave.setMatrixAt(iW, mtx); mWave.setColorAt(iW, top); mFlag.setMatrixAt(iW, mtx); iW++; }
    else { mDown.setMatrixAt(iD, mtx); mDown.setColorAt(iD, top); iD++; }
  });
  for (const m of [mLow, mHead, mDown, mWave, mFlag]) { m.castShadow = true; m.receiveShadow = true; m.computeBoundingSphere(); g.add(m); }
  // for stepping aside: base transforms and which instance of each mesh belongs to each person
  let jd = 0, jw = 0;
  g.userData.people = spots.map(([x, z, yaw, sc, wave], i) => ({ x, z, yaw, sc, i, u: wave ? jw++ : jd++, wave, ox: 0, oz: 0 }));
  g.userData.meshes = { mLow, mHead, mDown, mWave, mFlag };
  g.visible = false;
  scene.add(g);
  return g;
}
