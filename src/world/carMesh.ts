import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { P } from '../core/palette';

/**
 * Original three-box late-70s vehicles, built from extruded side profiles (art direction §2.6).
 *
 * What makes them read as finished cars at chase distance:
 *  - bevelled body extrusion with real wheel-arch cut-outs, a separate painted glasshouse with
 *    raked windscreen / rear screen and inset side glass (so pillars are paint, not boxes)
 *  - chrome bumpers standing off the body with a visible gap and rubber over-riders
 *  - inset tail-light clusters: dark surround, ribbed red lens, amber indicator, white reverse
 *  - typeset number plate (canvas, Martian Mono), door seams, handles, mirrors, drip rails
 *  - lathe-turned tyres with rounded sidewalls and chrome hubcaps
 *  - a multiply shadow-catcher under every car so it sits on the ground
 *
 * Draw calls per car ≈ paint, glass, chrome, trim, lamps, tail, plate, shadow + 4 wheels.
 * Trim/lamp parts carry their colour in vertex colours (times a baked AO term), so canvas,
 * rubber, interior and amber/white lenses share materials. Materials are shared across cars.
 *
 * Car forward is local +x, up +y, right +z. Origin is the ground at rest (wheel hubs at y=0.32).
 */
export type VehicleKind = 'sedan' | 'estate' | 'van' | 'trike' | 'patrol' | 'ceremonial';

export interface CarMesh {
  group: THREE.Group;
  /** wheel pivots FL, FR, RL, RR. Each has one child (the spinning wheel). */
  wheels: THREE.Object3D[];
  paintMat: THREE.MeshPhysicalMaterial;
  /** rear lamp material: per-car instance, so brake lights glow independently */
  tail: THREE.MeshStandardMaterial;
  /** 0 = running lights, 1 = full brake */
  setBrake(v: number): void;
  /** ground shadow-catcher; owners of raycast cars lower it to the ground (see gameplay) */
  shadow: THREE.Mesh;
  plate: string;
  /** Harbour Authority beacon (patrol only) */
  beacon?: { root: THREE.Object3D; spin: THREE.Object3D; mat: THREE.MeshStandardMaterial; beam: THREE.Mesh; set(on: boolean): void };
  kind: VehicleKind;
}

// ---------- shared materials ----------
const paintCache = new Map<number, THREE.MeshPhysicalMaterial>();
function paintFor(c: number) {
  let m = paintCache.get(c);
  if (!m) {
    // chalky, low-gloss factory enamel with a faint, tired clearcoat
    m = new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.46, metalness: 0.0, clearcoat: 0.3, clearcoatRoughness: 0.35, vertexColors: true });
    paintCache.set(c, m);
  }
  return m;
}
const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.15, vertexColors: true, emissive: 0xffffff, emissiveIntensity: 0.35 });
// emissive tinted per-vertex (white headlamps, amber indicators share one material)
lampMat.onBeforeCompile = (sh) => {
  sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vColor.rgb;');
};
const M = {
  chrome: new THREE.MeshStandardMaterial({ color: 0xe8e6e0, roughness: 0.13, metalness: 1.0 }),
  glass: new THREE.MeshPhysicalMaterial({ color: 0x1b2629, roughness: 0.05, metalness: 0.0, clearcoat: 1, envMapIntensity: 1.6 }),
  trim: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, vertexColors: true }),
  lamp: lampMat,
  wheel: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.4, vertexColors: true }),
};
const tailMat = () => new THREE.MeshStandardMaterial({ color: 0x9c2416, roughness: 0.25, emissive: P.signal, emissiveIntensity: 0.5 });

// trim tints
const T = { dark: 0x24221f, rubber: 0x181716, grille: 0x141312, canvas: P.taupe, cream: 0xe6dcc4, interior: 0x3b3430, under: 0x161514, plateBack: 0x2a2826 };
// lamp tints
const LT = { head: 0xfff4dc, amber: P.sodium, reverse: 0x9a968c };

// ---------- ground shadow-catcher ----------
let shadowTex: THREE.Texture | null = null;
let shadowMat: THREE.MeshBasicMaterial | null = null;
/**
 * Soft elliptical contact shadow: black with a radial alpha falloff that reaches zero well inside the
 * quad, so no edge can ever show. Plain alpha blending (multiply blending read as an opaque brown slab
 * through the HDR/AO post chain).
 */
function shadowMaterial() {
  if (!shadowMat) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 60);
    grd.addColorStop(0, 'rgba(0,0,0,0.62)');
    grd.addColorStop(0.45, 'rgba(0,0,0,0.5)');
    grd.addColorStop(0.8, 'rgba(0,0,0,0.16)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    shadowTex = new THREE.CanvasTexture(c);
    shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex, color: 0x1b1612, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false,
    });
  }
  return shadowMat;
}
const shadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

// ---------- number plates ----------
const plateCache = new Map<string, THREE.MeshStandardMaterial>();
let plateSeq = 0x2f19;
function nextPlate() {
  plateSeq = (plateSeq * 1103515245 + 12345) & 0x7fffffff;
  const a = 10 + (plateSeq % 89), b = 10 + ((plateSeq >> 8) % 89);
  return `MZ ${a}-${b}`;
}
function plateMaterial(text: string) {
  let m = plateCache.get(text);
  if (m) return m;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const draw = () => {
    const g = c.getContext('2d')!;
    g.fillStyle = '#efe7d4'; g.fillRect(0, 0, 256, 64);
    g.strokeStyle = '#1b1d1f'; g.lineWidth = 5; g.strokeRect(5, 5, 246, 54);
    // the Harbour Authority stamp: a thin blue band on the left with the anchor-less "MZ"
    g.fillStyle = '#1f4fa3'; g.fillRect(8, 8, 26, 48);
    g.fillStyle = '#efe7d4'; g.font = '700 13px "Martian Mono", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('MZ', 21, 32);
    g.fillStyle = '#1b1d1f'; g.font = '500 34px "Martian Mono", monospace';
    g.fillText(text.replace(/^MZ /, ''), 146, 35);
  };
  draw();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  document.fonts?.load('500 34px "Martian Mono"').then(() => { draw(); tex.needsUpdate = true; }).catch(() => {});
  m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 });
  plateCache.set(text, m);
  return m;
}

// ---------- builder: collects geometry per material, then merges ----------
type Key = 'paint' | 'paint2' | 'chrome' | 'glass' | 'trim' | 'lamp' | 'tail' | 'plate';
class Kit {
  parts: Partial<Record<Key, { g: THREE.BufferGeometry; tint: number }[]>> = {};
  add(k: Key, g: THREE.BufferGeometry, x = 0, y = 0, z = 0, rz = 0, tint = 0xffffff, ry = 0) {
    const geo = g.index ? g.toNonIndexed() : g.clone();
    for (const a of Object.keys(geo.attributes)) if (a !== 'position' && a !== 'normal' && a !== 'uv') geo.deleteAttribute(a);
    if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    if (rz) geo.rotateZ(rz);
    if (ry) geo.rotateY(ry);
    geo.translate(x, y, z);
    (this.parts[k] ??= []).push({ g: geo, tint });
  }
  box(k: Key, sx: number, sy: number, sz: number, x: number, y: number, z: number, tint = 0xffffff, rz = 0) {
    this.add(k, new THREE.BoxGeometry(sx, sy, sz), x, y, z, rz, tint);
  }
  /** mirrored pair at ±z */
  pair(k: Key, sx: number, sy: number, sz: number, x: number, y: number, z: number, tint = 0xffffff, rz = 0) {
    this.box(k, sx, sy, sz, x, y, z, tint, rz);
    this.box(k, sx, sy, sz, x, y, -z, tint, rz);
  }
  /** extrude a closed side shape to width w centred on z=0 */
  extrude(k: Key, shape: THREE.Shape, w: number, bevel = 0.05, tint = 0xffffff, segs = 3) {
    const g = new THREE.ExtrudeGeometry(shape, { depth: w - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: segs, curveSegments: 14 });
    g.translate(0, 0, -(w - bevel * 2) / 2);
    this.add(k, g, 0, 0, 0, 0, tint);
  }
  /** thin flat pane (side glass, seams) from a polygon, at ±z */
  pane(k: Key, pts: [number, number][], z: number, t = 0.012, tint = 0xffffff, both = true) {
    const g = new THREE.ExtrudeGeometry(poly(pts), { depth: t, bevelEnabled: false });
    this.add(k, g, 0, 0, z - t / 2, 0, tint);
    if (both) this.add(k, g, 0, 0, -z - t / 2, 0, tint);
  }
  /** a flat panel lying on the segment (x0,y0)→(x1,y1), width w across the car, pushed out along its normal */
  slope(k: Key, x0: number, y0: number, x1: number, y1: number, w: number, out = 0.012, t = 0.012, inset = 0.04) {
    const len = Math.hypot(x1 - x0, y1 - y0) - inset * 2;
    const ang = Math.atan2(y1 - y0, x1 - x0);
    const nx = -Math.sin(ang), ny = Math.cos(ang);
    const sgn = ny >= 0 ? 1 : -1; // outward = upward-ish
    this.box(k, len, t, w, (x0 + x1) / 2 + nx * out * sgn, (y0 + y1) / 2 + ny * out * sgn, 0, 0xffffff, ang);
  }
  build(group: THREE.Group, mats: Partial<Record<Key, THREE.Material>>) {
    for (const [k, list] of Object.entries(this.parts) as [Key, { g: THREE.BufferGeometry; tint: number }[]][]) {
      if (!list?.length || !mats[k]) continue;
      const tc = new THREE.Color();
      for (const { g, tint } of list) {
        tc.set(tint);
        const pos = g.attributes.position, nor = g.attributes.normal;
        const col = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i), ny = nor.getY(i);
          // baked AO: darker toward the sills and under the car, a lift on the roof
          let ao = THREE.MathUtils.clamp(0.62 + (y - 0.3) * 0.5, 0.62, 1.0);
          if (ny < -0.5) ao *= 0.55;
          col[i * 3] = tc.r * ao; col[i * 3 + 1] = tc.g * ao; col[i * 3 + 2] = tc.b * ao;
        }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      }
      const geo = mergeGeometries(list.map((p) => p.g), false)!;
      const mesh = new THREE.Mesh(geo, mats[k]);
      // only the big volumes cast: the shadow pass stays ~2 draws per car
      mesh.castShadow = k === 'paint' || k === 'trim';
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
}

function poly(pts: [number, number][]) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  return s;
}

/**
 * Side shape: `top` runs from the rear bottom corner over the top to the front bottom corner;
 * the sill line runs back at `sill` height with semicircular arches cut around each wheel.
 */
function bodyShape(top: [number, number][], sill: number, arches: { x: number; r: number }[]) {
  const s = new THREE.Shape();
  s.moveTo(top[0][0], top[0][1]);
  for (let i = 1; i < top.length; i++) s.lineTo(top[i][0], top[i][1]);
  const cy = 0.32;
  for (const a of [...arches].sort((p, q) => q.x - p.x)) {
    const dy = Math.sqrt(Math.max(0, a.r * a.r - (sill - cy) ** 2));
    s.lineTo(a.x + dy, sill);
    const a0 = Math.atan2(sill - cy, dy), a1 = Math.PI - a0;
    s.absarc(a.x, cy, a.r, a0, a1, false);
  }
  s.lineTo(top[0][0], sill);
  s.closePath();
  return s;
}

// ---------- wheels ----------
function wheelGeo(r: number, w: number, whitewall = false) {
  const k = r / 0.32, h = w / 2;
  const tyreProfile = [[0.19, -h * 0.92], [0.27, -h], [0.305, -h * 0.85], [0.32, -h * 0.45], [0.32, h * 0.45], [0.305, h * 0.85], [0.27, h], [0.19, h * 0.92]]
    .map(([x, y]) => new THREE.Vector2(x * k, y));
  const tyre = new THREE.LatheGeometry(tyreProfile, 22).rotateX(Math.PI / 2).toNonIndexed();
  const capProfile = [[0.0, h * 0.97], [0.06, h * 0.96], [0.12, h * 0.93], [0.17, h * 0.86], [0.195, h * 0.8], [0.195, -h * 0.8], [0.17, -h * 0.86], [0.12, -h * 0.93], [0.06, -h * 0.96], [0.0, -h * 0.97]]
    .map(([x, y]) => new THREE.Vector2(x * k, y));
  const cap = new THREE.LatheGeometry(capProfile, 18).rotateX(Math.PI / 2).toNonIndexed();
  const parts: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, c: number) => {
    for (const a of Object.keys(g.attributes)) if (a !== 'position' && a !== 'normal') g.deleteAttribute(a);
    const col = new THREE.Color(c);
    const arr = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < arr.length; i += 3) { arr[i] = col.r; arr[i + 1] = col.g; arr[i + 2] = col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    parts.push(g);
  };
  paint(tyre, 0x1b1a19);
  paint(cap, 0xc9c4b9);
  if (whitewall) for (const s of [-1, 1]) paint(new THREE.RingGeometry(0.22 * k, 0.28 * k, 22).rotateY(s > 0 ? 0 : Math.PI).translate(0, 0, s * (h + 0.004)).toNonIndexed(), 0xece6d8);
  // five dark vent slots + centre nut on each face give the spin something to show
  for (const s of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const b = new THREE.BoxGeometry(0.06 * k, 0.025 * k, 0.01).rotateZ(a).translate(Math.cos(a) * 0.13 * k, Math.sin(a) * 0.13 * k, s * (h * 0.9 + 0.005)).toNonIndexed();
      paint(b, 0x2a2826);
    }
    paint(new THREE.CylinderGeometry(0.035 * k, 0.035 * k, 0.02, 8).rotateX(Math.PI / 2).translate(0, 0, s * h * 0.98).toNonIndexed(), 0x8a867e);
  }
  return mergeGeometries(parts, false)!;
}
const wheelGeoCache = new Map<string, THREE.BufferGeometry>();

function addWheels(g: THREE.Group, pos: [number, number][], r: number, w = 0.22, hidden: number[] = [], whitewall = false) {
  const key = `${r}:${w}:${whitewall}`;
  let geo = wheelGeoCache.get(key);
  if (!geo) { geo = wheelGeo(r, w, whitewall); wheelGeoCache.set(key, geo); }
  const wheels: THREE.Object3D[] = [];
  pos.forEach(([x, z], i) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.32, z);
    const spin = new THREE.Group();
    if (!hidden.includes(i)) spin.add(new THREE.Mesh(geo, M.wheel));
    pivot.add(spin);
    g.add(pivot);
    wheels.push(pivot);
  });
  return wheels;
}

function beacon(g: THREE.Group, x: number, y: number) {
  const root = new THREE.Group();
  root.position.set(x, y, 0);
  const mat = new THREE.MeshStandardMaterial({ color: P.sodium, roughness: 0.25, emissive: P.sodium, emissiveIntensity: 0.15, transparent: true, opacity: 0.92 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.06, 16), M.chrome);
  const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.2, 16), mat);
  dome.position.y = 0.13;
  const spin = new THREE.Group();
  spin.position.y = 0.13;
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.14, 0.2), new THREE.MeshBasicMaterial({ color: 0xfff0c8 }));
  // soft sweeping beam: fades along its length and toward its silhouette, so it reads as light in dust
  const beamMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(P.sodium) }, uOpacity: { value: 0 } },
    vertexShader: `varying float vT; varying vec3 vN; varying vec3 vV;
      void main(){ vT = clamp(position.x / 12.0, 0.0, 1.0); vec4 mv = modelViewMatrix * vec4(position,1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uOpacity; varying float vT; varying vec3 vN; varying vec3 vV;
      void main(){ float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.5);
        float a = uOpacity * pow(1.0 - vT, 2.2) * edge; gl_FragColor = vec4(uColor * a, a); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const beamGeo = new THREE.ConeGeometry(2.0, 12, 20, 1, true).rotateZ(Math.PI / 2).translate(6, 0, 0);
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.renderOrder = 5;
  spin.add(blade, beam);
  root.add(base, dome, spin);
  g.add(root);
  const set = (on: boolean) => {
    mat.userData.on = on;
    mat.emissiveIntensity = on ? 3.2 * (1 + LAMPS.night * 1.5) : 0.15;
    beamMat.uniforms.uOpacity.value = on ? 0.8 * (1 + LAMPS.night * 0.8) : 0;
    blade.visible = on;
  };
  set(false);
  // at night the beacon is the brightest thing in the street: stronger dome and beam (set by setCarLamps)
  beacons.push({ mat, beamMat });
  return { root, spin, mat, beam, set };
}

// ---------- shared details ----------
/** chrome bumper standing 5 cm off the body, wrapping round the corners, rubber strip + over-riders */
function bumper(k: Kit, x: number, W: number, y = 0.42, dir = 1) {
  const off = dir * 0.05;
  k.box('chrome', 0.1, 0.12, W - 0.1, x + off, y, 0);
  k.pair('chrome', 0.32, 0.12, 0.08, x + off - dir * 0.13, y, W / 2 - 0.06);
  k.box('trim', 0.03, 0.025, W - 0.16, x + off + dir * 0.05, y + 0.015, 0, T.rubber);
  k.pair('trim', 0.12, 0.1, 0.07, x + off + dir * 0.02, y + 0.01, W * 0.27, T.rubber);
  // dark gap between bumper and body (mounting irons)
  k.pair('trim', 0.06, 0.04, 0.04, x + off * 0.4, y, W * 0.32, T.under);
}

/** inset tail-light cluster on the rear face (x = rear face), segmented lenses */
function tailCluster(k: Kit, x: number, y: number, zc: number, w = 0.46, h = 0.17) {
  for (const s of [-1, 1]) {
    const z = s * zc;
    k.box('trim', 0.03, h + 0.04, w + 0.04, x - 0.005, y, z, T.dark); // surround (stands proud)
    const red = w * 0.6, amb = w * 0.22, rev = w * 0.18;
    const zo = z + s * (w / 2 - red / 2);
    k.box('tail', 0.03, h, red, x - 0.012, y, zo);
    // horizontal ribs across the red lens
    for (let i = 1; i < 3; i++) k.box('trim', 0.035, 0.008, red, x - 0.014, y - h / 2 + (h * i) / 3, zo, T.dark);
    k.box('lamp', 0.03, h, amb, x - 0.012, y, z - s * (w / 2 - rev - amb / 2), LT.amber);
    k.box('lamp', 0.03, h, rev, x - 0.012, y, z - s * (w / 2 - rev / 2), LT.reverse);
  }
}

function headlamps(k: Kit, x: number, y: number, zc: number, round = false, W = 1.72) {
  // grille: dark field with chrome slats and a bright frame
  k.box('trim', 0.03, 0.2, W * 0.5, x, y - 0.01, 0, T.grille);
  for (let i = 0; i < 5; i++) k.box('chrome', 0.035, 0.012, W * 0.48, x + 0.004, y - 0.08 + i * 0.04, 0);
  k.box('chrome', 0.035, 0.22, 0.02, x + 0.002, y - 0.01, W * 0.25);
  k.box('chrome', 0.035, 0.22, 0.02, x + 0.002, y - 0.01, -W * 0.25);
  for (const s of [-1, 1]) {
    if (round) {
      k.add('chrome', new THREE.CylinderGeometry(0.1, 0.1, 0.04, 18).rotateZ(Math.PI / 2), x, y, s * zc);
      k.add('lamp', new THREE.CylinderGeometry(0.082, 0.082, 0.045, 18).rotateZ(Math.PI / 2), x + 0.005, y, s * zc, 0, LT.head);
    } else {
      k.box('chrome', 0.035, 0.2, 0.32, x, y, s * zc);
      k.box('lamp', 0.04, 0.16, 0.13, x + 0.004, y, s * (zc - 0.075), 0, LT.head);
      k.box('lamp', 0.04, 0.16, 0.13, x + 0.004, y, s * (zc + 0.075), 0, LT.head);
    }
    k.box('lamp', 0.035, 0.05, 0.14, x - 0.01, y - 0.16, s * zc, 0, LT.amber); // indicator under the lamp
  }
}

function plates(k: Kit, xr: number, yr: number, xf: number | null, yf: number) {
  // rear plate in a dark recess, front plate on the bumper
  k.box('trim', 0.02, 0.13, 0.44, xr - 0.005, yr, 0, T.plateBack);
  const pg = new THREE.PlaneGeometry(0.4, 0.1).rotateY(-Math.PI / 2);
  k.add('plate', pg, xr - 0.018, yr, 0);
  if (xf != null) k.add('plate', new THREE.PlaneGeometry(0.4, 0.1).rotateY(Math.PI / 2), xf + 0.002, yf, 0);
}

/** door seams, handles, sill rubbing strip on both sides at |z| */
function sides(k: Kit, z: number, seams: number[], yLow: number, yHigh: number, handles: number[], strip: [number, number] | null) {
  for (const x of seams) k.pair('trim', 0.012, yHigh - yLow, 0.006, x, (yLow + yHigh) / 2, z + 0.002, T.dark);
  for (const x of handles) k.pair('chrome', 0.14, 0.025, 0.02, x, yHigh - 0.07, z + 0.008);
  if (strip) k.pair('trim', strip[1] - strip[0], 0.045, 0.025, (strip[0] + strip[1]) / 2, 0.55, z + 0.006, T.rubber);
}

function mirrors(k: Kit, x: number, y: number, z: number) {
  k.pair('chrome', 0.03, 0.03, 0.12, x, y - 0.03, z + 0.05);
  k.pair('paint', 0.06, 0.09, 0.13, x - 0.02, y + 0.02, z + 0.13);
}

// ---------- the vehicles ----------
/** optional dressing: a second paint on the lower body (two-tone), a heavier roof rack */
export interface MeshOpts { lower?: number; rack?: boolean; /** van only: Harbour Authority livery, a beacon, and a lashed crate on the roof (M4) */ authority?: boolean }
export function buildVehicleMesh(kind: VehicleKind, paint: number = P.mint, opts: MeshOpts = {}): CarMesh {
  const g = new THREE.Group();
  const k = new Kit();
  const tail = tailMat();
  let wheels: THREE.Object3D[];
  let beaconObj: CarMesh['beacon'];
  let paint2 = paint;
  let L = 4.4, W = 1.72;
  const plate = nextPlate();

  if (kind === 'sedan' || kind === 'patrol') {
    // ----- the saloon: notchback, upright glass, long flat boot -----
    L = 4.4; W = 1.72;
    const hw = W - 0.2, zs = W / 2;
    k.extrude('paint', bodyShape([[-2.2, 0.3], [-2.24, 0.5], [-2.22, 0.74], [-2.12, 0.85], [-1.42, 0.88], [0.9, 0.87], [2.08, 0.8], [2.2, 0.72], [2.25, 0.5], [2.2, 0.3]], 0.3, [{ x: 1.38, r: 0.41 }, { x: -1.32, r: 0.41 }]), W, 0.07);
    const house: [number, number][] = [[0.9, 0.85], [0.26, 1.34], [-0.96, 1.36], [-1.42, 0.86]];
    k.extrude('paint', poly(house), hw, 0.035, 0xffffff, 2);
    k.slope('glass', 0.9, 0.86, 0.26, 1.34, hw - 0.1, 0.04);
    k.slope('glass', -0.96, 1.36, -1.42, 0.87, hw - 0.1, 0.04);
    k.pane('glass', [[0.79, 0.91], [0.27, 1.3], [-0.31, 1.31], [-0.31, 0.91]], hw / 2 + 0.008);
    k.pane('glass', [[-0.41, 0.91], [-0.41, 1.31], [-0.93, 1.32], [-1.26, 0.91]], hw / 2 + 0.008);
    k.pair('chrome', 1.25, 0.018, 0.02, -0.35, 1.355, hw / 2 + 0.04); // drip rail
    k.pair('chrome', 2.1, 0.02, 0.018, -0.26, 0.885, zs + 0.004); // waist chrome
    sides(k, zs, [0.92, -0.36, -1.36], 0.34, 0.86, [0.62, -0.62], [-1.95, 1.95]);
    mirrors(k, 0.82, 0.92, zs);
    bumper(k, 2.25, W, 0.42, 1);
    bumper(k, -2.25, W, 0.42, -1);
    headlamps(k, 2.24, 0.62, 0.62, false, W);
    tailCluster(k, -2.23, 0.68, 0.58);
    plates(k, -2.22, 0.5, 2.36, 0.42);
    k.box('trim', L - 0.5, 0.16, W - 0.12, 0, 0.3, 0, T.under);
    k.pair('trim', 0.25, 0.06, 0.06, -1.9, 0.27, 0.45, T.under); // exhaust side
    k.add('chrome', new THREE.CylinderGeometry(0.03, 0.03, 0.2, 8).rotateZ(Math.PI / 2), -2.28, 0.3, 0.5);
    wheels = addWheels(g, [[1.38, 0.8], [1.38, -0.8], [-1.32, 0.8], [-1.32, -0.8]], 0.32);
    if (kind === 'patrol') {
      // Harbour Authority livery: salt body, shadow-teal door band, one amber beacon, push bar
      paint = P.salt; paint2 = P.shadowTeal;
      k.pair('paint2', 2.1, 0.2, 0.012, -0.22, 0.7, zs + 0.006);
      k.pair('trim', 0.42, 0.06, 0.006, -0.22, 0.7, zs + 0.014, P.salt); // stencil plate
      k.box('paint2', 0.7, 0.012, W * 0.62, 1.5, 0.815, 0);
      k.box('trim', 0.5, 0.04, 0.9, -0.34, 1.4, 0, T.dark);
      beaconObj = beacon(g, -0.34, 1.42);
      k.box('trim', 0.06, 0.3, W * 0.62, 2.42, 0.52, 0, T.dark);
      k.pair('trim', 0.18, 0.05, 0.05, 2.36, 0.62, W * 0.28, T.dark);
    }
  } else if (kind === 'estate') {
    // ----- the estate: long roof to a near-vertical tailgate, roof rails, a tarp bundle -----
    L = 4.6; W = 1.74;
    const hw = W - 0.2, zs = W / 2;
    k.extrude('paint', bodyShape([[-2.3, 0.3], [-2.34, 0.5], [-2.32, 0.88], [1.0, 0.87], [2.18, 0.8], [2.3, 0.72], [2.35, 0.5], [2.3, 0.3]], 0.3, [{ x: 1.45, r: 0.41 }, { x: -1.45, r: 0.41 }]), W, 0.07);
    k.extrude('paint', poly([[1.0, 0.85], [0.36, 1.36], [-2.2, 1.38], [-2.3, 0.86]]), hw, 0.035, 0xffffff, 2);
    k.slope('glass', 1.0, 0.86, 0.36, 1.36, hw - 0.1, 0.04);
    k.slope('glass', -2.2, 1.38, -2.3, 0.87, hw - 0.12, 0.04);
    k.pane('glass', [[0.89, 0.91], [0.37, 1.32], [-0.22, 1.33], [-0.22, 0.91]], hw / 2 + 0.008);
    k.pane('glass', [[-0.32, 0.91], [-0.32, 1.33], [-1.2, 1.34], [-1.2, 0.91]], hw / 2 + 0.008);
    k.pane('glass', [[-1.3, 0.91], [-1.3, 1.34], [-2.12, 1.35], [-2.18, 0.91]], hw / 2 + 0.008);
    k.pair('chrome', 2.5, 0.04, 0.04, -0.9, 1.44, 0.66);
    for (const x of [0.25, -0.9, -2.05]) k.pair('chrome', 0.04, 0.06, 0.04, x, 1.41, 0.66);
    k.box('trim', 1.1, 0.24, 1.05, -1.0, 1.56, 0, T.canvas);
    k.box('trim', 0.04, 0.26, 1.1, -0.6, 1.56, 0, T.dark); // strap
    if (opts.rack) {
      // a proper wooden roof rack with a spare wheel lashed on: Teodor's estate, you can't miss it
      for (const x of [0.15, -0.55, -1.25, -1.95]) k.box('trim', 0.05, 0.05, 1.34, x, 1.49, 0, T.canvas);
      k.pair('trim', 2.3, 0.08, 0.05, -0.9, 1.53, 0.66, T.canvas);
      k.add('trim', new THREE.CylinderGeometry(0.3, 0.3, 0.16, 16), -1.7, 1.6, 0.2, 0, T.rubber);
    }
    if (opts.lower) {
      // two-tone: cream lower body below the rubbing strip, a thin chrome divider
      k.pair('paint2', 4.45, 0.24, 0.012, 0, 0.44, zs + 0.004);
      k.pair('chrome', 4.45, 0.015, 0.016, 0, 0.565, zs + 0.012);
      paint2 = opts.lower;
    }
    k.pair('chrome', 2.2, 0.02, 0.018, -0.15, 0.885, zs + 0.004);
    sides(k, zs, [1.02, -0.27, -1.25], 0.34, 0.86, [0.7, -0.55], [-2.05, 2.05]);
    mirrors(k, 0.92, 0.92, zs);
    bumper(k, 2.35, W, 0.42, 1);
    bumper(k, -2.35, W, 0.42, -1);
    headlamps(k, 2.34, 0.62, 0.6, true, W);
    tailCluster(k, -2.33, 0.72, 0.6, 0.36, 0.26);
    plates(k, -2.32, 0.52, 2.46, 0.42);
    k.box('trim', L - 0.5, 0.16, W - 0.12, 0, 0.3, 0, T.under);
    wheels = addWheels(g, [[1.45, 0.81], [1.45, -0.81], [-1.45, 0.81], [-1.45, -0.81]], 0.32);
  } else if (kind === 'van') {
    // ----- forward-control panel van: snub nose, tall box, barn doors -----
    L = 4.8; W = 1.9;
    const zs = W / 2;
    k.extrude('paint', bodyShape([[-2.4, 0.3], [-2.44, 0.6], [-2.42, 2.08], [-2.3, 2.16], [1.38, 2.16], [1.6, 2.06], [1.96, 1.22], [2.32, 1.1], [2.42, 0.8], [2.45, 0.5], [2.4, 0.3]], 0.3, [{ x: 1.6, r: 0.43 }, { x: -1.5, r: 0.43 }]), W, 0.08);
    k.slope('glass', 1.96, 1.22, 1.6, 2.04, W - 0.26, 0.01);
    k.pane('glass', [[1.83, 1.26], [1.57, 1.94], [0.92, 1.94], [0.92, 1.26]], zs + 0.002, 0.012);
    k.box('trim', 0.012, 0.012, 1.0, 1.82, 1.6, 0, T.dark); // windscreen split
    sides(k, zs, [0.85, 0.15, -1.2], 0.34, 1.98, [0.6, -0.95], [-2.2, 2.2]);
    k.pair('trim', 1.4, 0.03, 0.01, -0.5, 1.88, zs + 0.004, T.dark); // sliding door rail
    k.box('trim', 0.01, 1.6, 0.012, -2.445, 1.2, 0, T.dark); // barn door split
    k.pair('chrome', 0.02, 0.12, 0.04, -2.45, 1.2, 0.08);
    k.box('glass', 0.012, 0.42, 0.6, -2.445, 1.75, 0.38); k.box('glass', 0.012, 0.42, 0.6, -2.445, 1.75, -0.38);
    mirrors(k, 1.78, 1.32, zs);
    k.pair('chrome', 0.02, 0.4, 0.02, 1.8, 1.45, zs + 0.18);
    bumper(k, 2.45, W, 0.42, 1);
    bumper(k, -2.45, W, 0.42, -1);
    headlamps(k, 2.43, 0.78, 0.7, true, W);
    tailCluster(k, -2.44, 0.72, 0.72, 0.3, 0.3);
    plates(k, -2.44, 0.5, 2.56, 0.42);
    k.box('trim', 1.6, 0.06, 1.3, -0.6, 2.2, 0, T.canvas); // roof boards
    if (opts.authority) {
      // Harbour Authority works van: salt body, shadow-teal band, a beacon, and the crate roped to the roof
      paint = P.salt; paint2 = P.shadowTeal;
      k.pair('paint2', 3.9, 0.26, 0.012, -0.35, 1.05, zs + 0.006);
      k.pair('trim', 0.5, 0.07, 0.006, -0.9, 1.05, zs + 0.014, P.salt); // stencil plate
      k.box('trim', 1.25, 0.72, 1.1, -0.75, 2.58, 0, T.canvas); // the crate
      for (const x of [-1.15, -0.35]) k.box('trim', 0.05, 0.75, 1.14, x, 2.585, 0, T.dark); // straps
      k.box('trim', 1.29, 0.05, 0.05, -0.75, 2.6, 0.56, T.dark); k.box('trim', 1.29, 0.05, 0.05, -0.75, 2.6, -0.56, T.dark);
      beaconObj = beacon(g, 1.1, 2.18);
    }
    k.box('trim', L - 0.5, 0.16, W - 0.12, 0, 0.3, 0, T.under);
    wheels = addWheels(g, [[1.6, 0.87], [1.6, -0.87], [-1.5, 0.87], [-1.5, -0.87]], 0.34, 0.24);
  } else if (kind === 'trike') {
    // ----- three-wheeled cargo trike: rounded cab up front, drop-side bed behind -----
    L = 3.4; W = 1.3;
    k.extrude('paint', bodyShape([[0.15, 0.4], [0.15, 1.78], [0.95, 1.8], [1.15, 1.6], [1.3, 1.12], [1.58, 1.0], [1.65, 0.7], [1.6, 0.4]], 0.4, [{ x: 1.2, r: 0.37 }]), W, 0.1, 0xffffff, 4);
    k.slope('glass', 1.3, 1.12, 1.15, 1.6, W - 0.32, 0.01);
    k.pane('glass', [[1.12, 1.18], [1.0, 1.62], [0.62, 1.64], [0.62, 1.18]], W / 2 + 0.002);
    k.box('trim', 0.86, 0.06, W + 0.12, 0.56, 1.83, 0, T.canvas);
    sides(k, W / 2, [0.55], 0.45, 1.6, [0.75], null);
    mirrors(k, 1.25, 1.18, W / 2 - 0.05);
    // bed
    k.box('trim', 1.95, 0.08, 1.42, -0.85, 0.62, 0, T.dark);
    k.pair('paint', 1.95, 0.36, 0.05, -0.85, 0.84, 0.7);
    k.box('paint', 0.05, 0.36, 1.42, -1.82, 0.84, 0);
    for (const x of [-0.2, -0.85, -1.5]) k.pair('trim', 0.03, 0.36, 0.01, x, 0.84, 0.728, T.dark); // drop-side hinges
    k.box('trim', 0.7, 0.4, 0.6, -0.6, 0.86, 0.2, T.canvas); // sacks
    k.box('trim', 0.5, 0.3, 0.5, -1.3, 0.81, -0.25, T.cream);
    k.box('trim', 2.6, 0.14, 0.3, 0.0, 0.42, 0, T.under);
    k.pair('paint', 0.5, 0.05, 0.3, -1.1, 0.68, 0.62); // mudguards
    k.box('chrome', 0.08, 0.1, 0.9, 1.68, 0.48, 0);
    k.add('chrome', new THREE.CylinderGeometry(0.11, 0.11, 0.04, 18).rotateZ(Math.PI / 2), 1.64, 0.9, 0);
    k.add('lamp', new THREE.CylinderGeometry(0.09, 0.09, 0.045, 18).rotateZ(Math.PI / 2), 1.65, 0.9, 0, 0, LT.head);
    k.pair('lamp', 0.03, 0.05, 0.1, 1.62, 0.72, 0.5, LT.amber);
    tailCluster(k, -1.85, 0.74, 0.52, 0.18, 0.1);
    plates(k, -1.86, 0.52, null, 0);
    wheels = addWheels(g, [[1.2, 0.0], [1.2, -0.01], [-1.1, 0.62], [-1.1, -0.62]], 0.28, 0.2, [1]);
  } else {
    // ----- ceremonial: the Chairman's long open landaulet, ink black and chrome, whitewalls -----
    L = 5.6; W = 1.86;
    const zs = W / 2;
    k.extrude('paint', bodyShape([[-2.8, 0.3], [-2.86, 0.55], [-2.8, 0.84], [-2.6, 0.93], [-1.9, 0.95], [1.1, 0.93], [2.6, 0.86], [2.8, 0.78], [2.88, 0.55], [2.82, 0.3]], 0.3, [{ x: 1.75, r: 0.46 }, { x: -1.7, r: 0.46 }]), W, 0.09, 0xffffff, 4);
    k.box('trim', 0.7, 0.3, W - 0.24, -2.1, 1.08, 0, T.canvas); // folded hood
    k.box('trim', 0.6, 0.34, W - 0.34, 0.3, 1.1, 0, T.cream); // front bench
    k.box('trim', 0.75, 0.4, W - 0.34, -1.3, 1.13, 0, T.cream); // rear bench (the Chairman's)
    k.box('trim', 3.2, 0.04, W - 0.3, -0.5, 0.955, 0, T.interior);
    k.slope('glass', 1.12, 0.93, 1.04, 1.36, W - 0.34, 0.0);
    k.pair('chrome', 0.03, 0.46, 0.03, 1.08, 1.15, (W - 0.32) / 2);
    k.box('chrome', 0.03, 0.03, W - 0.3, 1.04, 1.37, 0);
    k.pair('chrome', L - 0.6, 0.025, 0.02, -0.1, 0.9, zs + 0.004);
    k.pair('chrome', L - 1.0, 0.02, 0.02, 0, 0.58, zs + 0.004);
    k.pair('trim', 2.3, 0.05, 0.22, -0.02, 0.33, zs + 0.06, T.rubber); // running boards
    sides(k, zs, [0.95, -0.55], 0.35, 0.9, [0.7, -0.75], null);
    bumper(k, 2.88, W, 0.44, 1);
    bumper(k, -2.86, W, 0.44, -1);
    // tall waterfall grille and separate chrome lamp pods
    k.box('trim', 0.04, 0.36, 0.52, 2.87, 0.64, 0, T.grille);
    for (let i = 0; i < 9; i++) k.box('chrome', 0.045, 0.34, 0.012, 2.875, 0.64, -0.24 + i * 0.06);
    for (const s of [-1, 1]) {
      k.add('chrome', new THREE.CylinderGeometry(0.13, 0.12, 0.2, 18).rotateZ(Math.PI / 2), 2.74, 0.86, s * 0.62);
      k.add('lamp', new THREE.CylinderGeometry(0.11, 0.11, 0.03, 18).rotateZ(Math.PI / 2), 2.85, 0.86, s * 0.62, 0, LT.head);
      k.box('chrome', 0.02, 0.52, 0.02, 2.4, 1.13, s * 0.8);
      k.box('paint2', 0.34, 0.2, 0.01, 2.23, 1.27, s * 0.8);
    }
    tailCluster(k, -2.85, 0.7, 0.62, 0.28, 0.14);
    plates(k, -2.85, 0.52, 3.0, 0.44);
    k.box('trim', L - 0.6, 0.16, W - 0.14, 0, 0.3, 0, T.under);
    paint2 = P.sulfur;
    wheels = addWheels(g, [[1.75, 0.86], [1.75, -0.86], [-1.7, 0.86], [-1.7, -0.86]], 0.36, 0.24, [], true);
  }

  // inner arch liners so you never see through the wheel cut-outs
  for (const w of wheels) if (w.children[0].children.length) k.box('trim', 0.82, 0.5, 0.06, w.position.x, 0.52, Math.sign(w.position.z || 1) * (W / 2 - 0.2), T.under);

  const paintMat = paintFor(paint);
  k.build(g, { paint: paintMat, paint2: paintFor(paint2), chrome: M.chrome, glass: M.glass, trim: M.trim, lamp: M.lamp, tail, plate: plateMaterial(plate) });

  // contact shadow
  const shadow = new THREE.Mesh(shadowGeo, shadowMaterial());
  shadow.scale.set(L * 1.05, 1, W * 1.25); // falloff ends inside the footprint's outline
  shadow.position.y = 0.035;
  shadow.renderOrder = 1;
  shadow.castShadow = false; shadow.receiveShadow = false;
  g.add(shadow);

  const car: CarMesh = {
    group: g, wheels, paintMat, tail, shadow, plate, beacon: beaconObj, kind,
    setBrake(v: number) { tail.emissiveIntensity = THREE.MathUtils.lerp(LAMPS.tail, LAMPS.brake, THREE.MathUtils.clamp(v, 0, 1)); },
  };
  car.setBrake(0);
  return car;
}

/** Back-compat for main.ts: the player's starting sedan. */
export function buildSedan(paint: number = P.mint) {
  return buildVehicleMesh('sedan', paint);
}

/** Re-use a pooled car mesh with another paint (swaps the shared paint material). */
export function repaint(car: CarMesh, color: number) {
  const next = paintFor(color);
  car.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.material === car.paintMat) m.material = next;
  });
  car.paintMat = next;
}

/** Lamp levels shared by every car; `dusk` 0 (day) → 1 (Blue Salt). */
export const LAMPS = { tail: 0.5, brake: 2.6, night: 0 };
const beacons: { mat: THREE.MeshStandardMaterial; beamMat: THREE.ShaderMaterial }[] = [];
export function setCarLamps(dusk: number) {
  if (Math.abs(dusk - LAMPS.night) > 0.02) {
    LAMPS.night = dusk;
    for (const b of beacons) if (b.mat.userData.on) { b.mat.emissiveIntensity = 3.2 * (1 + dusk * 1.5); b.beamMat.uniforms.uOpacity.value = 0.8 * (1 + dusk * 0.8); }
  }
  M.lamp.emissiveIntensity = 0.35 + dusk * 4.5;
  LAMPS.tail = 0.45 + dusk * 1.6;
  LAMPS.brake = 2.6 + dusk * 2.0;
}
