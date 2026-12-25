import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Rapier } from '../physics/physics';
import { FACTORY } from '../core/palette';
import { mulberry32 } from '../core/rng';
import { buildVehicleMesh, repaint, type CarMesh, type VehicleKind, type MeshOpts } from '../world/carMesh';
import { SPECS, type Vehicle } from './vehicle';
import { NODES, LANE, JUNCTION_R, CORNICHE_Z, type RNode } from './roads';
import type { Gameplay } from './gameplay';

type Mode = 'drive' | 'parked' | 'wreck';
export interface TrafficCar {
  id: number;
  kind: VehicleKind;
  paint: number;
  mesh: CarMesh;
  body: RAPIER.RigidBody;
  colliders: RAPIER.Collider[];
  mode: Mode;
  // lane following
  pts: THREE.Vector2[];
  lens: number[];
  s: number;
  from: number;
  to: number;
  speed: number;
  cruise: number;
  yaw: number;
  x: number; z: number; y: number;
  /** mission tag: tagged cars never despawn */
  tag?: string;
  wreckT: number;
  hx: number; hz: number;
}

const TRAFFIC_KINDS: [VehicleKind, number][] = [['sedan', 0.4], ['estate', 0.24], ['van', 0.2], ['trike', 0.16]];
const RING_MIN = 110, RING_MAX = 230, DESPAWN = 290;
const MAX_DRIVE = 18, MAX_PARKED = 9;
const _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);

/**
 * Ambient traffic (game design §3.3): lane-following cars on the road grid, junction turns on
 * Bézier curves, spawn/despawn in a ring around the player, pooled meshes, factory paint only.
 * Kinematic until hit (or about to be hit), then a dynamic Rapier body that tumbles for real.
 */
export class Traffic {
  cars: TrafficCar[] = [];
  private pool = new Map<VehicleKind, CarMesh[]>();
  private byCollider = new Map<number, TrafficCar>();
  private rnd = mulberry32(0x7aff1c);
  private nextId = 1;
  private spawnT = 0;
  private seeded = false;

  constructor(private R: Rapier, private world: RAPIER.World, private scene: THREE.Scene) {}

  // ---------- spawning ----------
  private pickKind(): VehicleKind {
    let r = this.rnd();
    for (const [k, p] of TRAFFIC_KINDS) { if ((r -= p) <= 0) return k; }
    return 'sedan';
  }
  private getMesh(kind: VehicleKind, paint: number) {
    const list = this.pool.get(kind);
    const m = list?.pop() ?? buildVehicleMesh(kind, paint);
    if (m.paintMat.color.getHex() !== new THREE.Color(paint).getHex()) repaint(m, paint);
    for (const w of m.wheels) { w.position.y = 0.32; w.rotation.set(0, 0, 0); }
    m.setBrake(0); m.shadow.position.y = 0.035; m.shadow.visible = true;
    this.scene.add(m.group);
    return m;
  }
  private releaseMesh(m: CarMesh) {
    this.scene.remove(m.group);
    if (m.kind === 'patrol' || m.kind === 'ceremonial' || m.group.userData.unique) return;
    if (!this.pool.has(m.kind)) this.pool.set(m.kind, []);
    this.pool.get(m.kind)!.push(m);
  }

  private makeBody(kind: VehicleKind, x: number, y: number, z: number, yaw: number, dynamic = false) {
    const s = SPECS[kind];
    const q = _q.setFromAxisAngle(_up, yaw);
    const desc = (dynamic ? this.R.RigidBodyDesc.dynamic() : this.R.RigidBodyDesc.kinematicPositionBased())
      .setTranslation(x, y, z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setLinearDamping(0.5).setAngularDamping(1.2);
    const body = this.world.createRigidBody(desc);
    const [hx, , hz] = s.half;
    const hy = kind === 'van' ? 0.9 : 0.4;
    const vol = 8 * hx * hy * hz;
    const c1 = this.world.createCollider(this.R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(0, 0.12 + hy, 0).setDensity(s.mass / vol).setFriction(0.5).setRestitution(0.1), body);
    const cols = [c1];
    if (kind !== 'van' && kind !== 'trike') {
      const [cx, cy, cz, ox] = s.cabin;
      cols.push(this.world.createCollider(this.R.ColliderDesc.cuboid(cx, cy, cz).setTranslation(ox, 0.12 + hy * 2 + cy, 0).setDensity(10).setFriction(0.3), body));
    }
    return { body, cols, hx, hz };
  }

  private register(c: TrafficCar) {
    this.cars.push(c);
    for (const col of c.colliders) this.byCollider.set(col.handle, c);
  }
  private junctions = new Map<number, number>();
  private release(c: TrafficCar) { for (const [k, v] of this.junctions) if (v === c.id) this.junctions.delete(k); }
  private unregister(c: TrafficCar, keepMesh = false) {
    this.release(c);
    for (const col of c.colliders) this.byCollider.delete(col.handle);
    this.world.removeRigidBody(c.body);
    if (!keepMesh) this.releaseMesh(c.mesh);
    this.cars.splice(this.cars.indexOf(c), 1);
  }

  /** no ambient traffic or parked cars spawn inside this circle (a mission start) */
  quiet: { x: number; z: number; r: number } | null = null;
  clearQuiet(x: number, z: number, r: number) {
    this.quiet = { x, z, r };
    for (const c of [...this.cars]) if (!c.tag && Math.hypot(c.x - x, c.z - z) < r) this.unregister(c);
  }
  private inQuiet(x: number, z: number) { return !!this.quiet && Math.hypot(x - this.quiet.x, z - this.quiet.z) < this.quiet.r; }

  private spawnDriving(px: number, pz: number, near = false) {
    // random edge (non-ramp), random point on it inside the ring
    for (let attempt = 0; attempt < 12; attempt++) {
      const a = NODES[Math.floor(this.rnd() * NODES.length)];
      if (a.ramp) continue;
      const cand = a.nb.filter((n) => !NODES[n].ramp);
      if (!cand.length) continue;
      const b = NODES[cand[Math.floor(this.rnd() * cand.length)]];
      const t = 0.2 + this.rnd() * 0.6;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const dx = (b.x - a.x) / len, dz = (b.z - a.z) / len;
      // right of travel = (-dz, dx)
      const lx = a.x + (b.x - a.x) * t - dz * LANE, lz = a.z + (b.z - a.z) * t + dx * LANE;
      const d = Math.hypot(lx - px, lz - pz);
      if (near ? (d < 35 || d > RING_MAX) : (d < RING_MIN || d > RING_MAX)) continue;
      if (this.cars.some((c) => Math.hypot(c.x - lx, c.z - lz) < 16) || this.inQuiet(lx, lz)) continue;
      const kind = this.pickKind();
      const paint = FACTORY[Math.floor(this.rnd() * FACTORY.length)];
      const yaw = Math.atan2(-dz, dx);
      const { body, cols, hx, hz } = this.makeBody(kind, lx, 0.02, lz, yaw);
      const car: TrafficCar = {
        id: this.nextId++, kind, paint, mesh: this.getMesh(kind, paint), body, colliders: cols, mode: 'drive',
        pts: [], lens: [], s: 0, from: a.id, to: b.id, speed: 0, cruise: (b.z === CORNICHE_Z && a.z === CORNICHE_Z ? 15 : 11.5) * (0.85 + this.rnd() * 0.25),
        yaw, x: lx, z: lz, y: 0.02, wreckT: 0, hx, hz,
      };
      car.speed = car.cruise * 0.8;
      this.planLeg(car, new THREE.Vector2(lx, lz));
      this.register(car);
      return car;
    }
    return null;
  }

  private spawnParkedRandom(px: number, pz: number) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const a = NODES[Math.floor(this.rnd() * NODES.length)];
      if (a.ramp) continue;
      const cand = a.nb.filter((n) => !NODES[n].ramp);
      if (!cand.length) continue;
      const b = NODES[cand[Math.floor(this.rnd() * cand.length)]];
      if (a.z === CORNICHE_Z && b.z === CORNICHE_Z && Math.abs(a.x) > 400) continue;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const dx = (b.x - a.x) / len, dz = (b.z - a.z) / len;
      const t = (JUNCTION_R + 10 + this.rnd() * (len - 2 * JUNCTION_R - 20)) / len;
      const x = a.x + (b.x - a.x) * t - dz * 5.9, z = a.z + (b.z - a.z) * t + dx * 5.9;
      const d = Math.hypot(x - px, z - pz);
      if (d < 45 || d > RING_MAX) continue;
      if (this.cars.some((c) => Math.hypot(c.x - x, c.z - z) < 9) || this.inQuiet(x, z)) continue;
      return this.spawnParked(this.pickKind(), FACTORY[Math.floor(this.rnd() * FACTORY.length)], x, z, Math.atan2(-dz, dx));
    }
    return null;
  }

  /** A stationary car at the kerb (also used by missions, with a tag). */
  spawnParked(kind: VehicleKind, paint: number, x: number, z: number, yaw: number, tag?: string, y = 0.02, opts?: MeshOpts) {
    const { body, cols, hx, hz } = this.makeBody(kind, x, y, z, yaw);
    let mesh: CarMesh;
    if (opts) { mesh = buildVehicleMesh(kind, paint, opts); this.scene.add(mesh.group); mesh.group.userData.unique = true; }
    else mesh = this.getMesh(kind, paint);
    const car: TrafficCar = {
      id: this.nextId++, kind, paint, mesh, body, colliders: cols, mode: 'parked',
      pts: [], lens: [], s: 0, from: -1, to: -1, speed: 0, cruise: 0, yaw, x, z, y, tag, wreckT: 0, hx, hz,
    };
    this.register(car);
    this.syncMesh(car);
    return car;
  }

  /** Mission car that drives a fixed polyline at a fixed speed (e.g. the procession). */
  spawnScripted(kind: VehicleKind, paint: number, path: THREE.Vector2[], speed: number, tag: string) {
    const p0 = path[0], p1 = path[1];
    const yaw = Math.atan2(-(p1.y - p0.y), p1.x - p0.x);
    const car = this.spawnParked(kind, paint, p0.x, p0.y, yaw, tag);
    car.mode = 'drive';
    car.cruise = speed; car.speed = speed;
    car.pts = path.map((p) => p.clone());
    car.lens = [0];
    for (let i = 1; i < car.pts.length; i++) car.lens.push(car.lens[i - 1] + car.pts[i].distanceTo(car.pts[i - 1]));
    car.from = -2; // scripted: loops its path
    return car;
  }

  // ---------- lane planning ----------
  private planLeg(car: TrafficCar, start: THREE.Vector2) {
    const A = NODES[car.from], B = NODES[car.to];
    const dAB = dir(A, B);
    // choose the next node after B
    const opts = B.nb.filter((n) => n !== A.id && !NODES[n].ramp);
    let C: RNode;
    if (!opts.length) C = A; // dead end: U-turn
    else {
      // prefer straight on long roads, but turn often enough to fill the grid
      const straight = opts.find((n) => { const d = dir(B, NODES[n]); return d.x * dAB.x + d.y * dAB.y > 0.9; });
      C = NODES[straight != null && this.rnd() < 0.5 ? straight : opts[Math.floor(this.rnd() * opts.length)]];
    }
    const dBC = dir(B, C);
    const rAB = new THREE.Vector2(-dAB.y, dAB.x), rBC = new THREE.Vector2(-dBC.y, dBC.x);
    const entry = new THREE.Vector2(B.x, B.z).addScaledVector(dAB, -JUNCTION_R).addScaledVector(rAB, LANE);
    const exit = new THREE.Vector2(B.x, B.z).addScaledVector(dBC, JUNCTION_R).addScaledVector(rBC, LANE);
    const pts = [start.clone(), entry];
    let ctrl: THREE.Vector2;
    const dot = dAB.dot(dBC);
    if (dot < -0.9) ctrl = new THREE.Vector2(B.x, B.z).addScaledVector(dAB, JUNCTION_R * 0.8);
    else if (dot > 0.9) ctrl = entry.clone().add(exit).multiplyScalar(0.5);
    else ctrl = new THREE.Vector2(B.x, B.z).addScaledVector(rAB, LANE).addScaledVector(rBC, LANE);
    for (let i = 1; i <= 8; i++) {
      const t = i / 8, u = 1 - t;
      pts.push(new THREE.Vector2(u * u * entry.x + 2 * u * t * ctrl.x + t * t * exit.x, u * u * entry.y + 2 * u * t * ctrl.y + t * t * exit.y));
    }
    car.pts = pts;
    car.lens = [0];
    for (let i = 1; i < pts.length; i++) car.lens.push(car.lens[i - 1] + pts[i].distanceTo(pts[i - 1]));
    car.s = 0;
    car.from = B.id; car.to = C.id;
  }

  private sample(car: TrafficCar, s: number, out: THREE.Vector2) {
    const L = car.lens;
    let i = 1;
    while (i < L.length - 1 && L[i] < s) i++;
    const seg = L[i] - L[i - 1] || 1;
    const t = THREE.MathUtils.clamp((s - L[i - 1]) / seg, 0, 1);
    out.lerpVectors(car.pts[i - 1], car.pts[i], t);
    return i;
  }

  // ---------- simulation ----------
  fixedStep(dt: number, g: Gameplay) {
    const p = g.car.body.translation();
    const pv = g.car.body.linvel();
    const pyaw = g.car.yaw;
    const obstacles: { x: number; z: number; yaw: number; hx: number; hz: number; vx: number; vz: number; id: number }[] = [];
    obstacles.push({ x: p.x, z: p.z, yaw: pyaw, hx: g.car.spec.half[0], hz: g.car.spec.half[2], vx: pv.x, vz: pv.z, id: -1 });
    for (const u of g.heat.units) { const t = u.v.body.translation(), v = u.v.body.linvel(); obstacles.push({ x: t.x, z: t.z, yaw: u.v.yaw, hx: 2.15, hz: 0.84, vx: v.x, vz: v.z, id: -2 }); }
    for (const c of this.cars) if (c.mode !== 'drive' || c.from === -2) obstacles.push({ x: c.x, z: c.z, yaw: c.yaw, hx: c.hx, hz: c.hz, vx: 0, vz: 0, id: c.id });
    // the driver on foot: traffic stops for her (which is also how you get to take a moving car, E at its door)
    if (g.onfoot?.active) { const w = g.onfoot.pos(); obstacles.push({ x: w.x, z: w.z, yaw: 0, hx: 0.6, hz: 0.6, vx: 0, vz: 0, id: -3 }); }

    const tmp = new THREE.Vector2(), tmp2 = new THREE.Vector2();
    for (const c of this.cars) {
      if (c.mode === 'wreck') {
        const t = c.body.translation(), r = c.body.rotation();
        c.x = t.x; c.z = t.z; c.y = t.y;
        _q.set(r.x, r.y, r.z, r.w);
        const f = new THREE.Vector3(1, 0, 0).applyQuaternion(_q);
        c.yaw = Math.atan2(-f.z, f.x);
        c.wreckT += dt;
        continue;
      }
      // proactive: an incoming dynamic body turns this car dynamic before contact, so the hit is
      // a real momentum exchange (no "wall" frame)
      for (const o of obstacles) {
        if (o.id >= 0 || o.id === -3) continue;
        if (o.id === -1 && g.onfoot?.active) continue; // her parked car is not an incoming body
        const rel = Math.hypot(o.vx - Math.cos(c.yaw) * c.speed, o.vz + Math.sin(c.yaw) * c.speed);
        if (rel > 2.2 && obbGap(c, o) < 0.25 + rel * dt * 2) { this.wreck(c); break; }
      }
      if (c.mode !== 'drive') continue;

      // desired speed: cruise, slower in curves, follow/stop behind anything ahead
      const fx = Math.cos(c.yaw), fz = -Math.sin(c.yaw);
      let want = c.cruise;
      const seg = this.sample(c, c.s, tmp);
      if (seg > 2 && c.from !== -2) want = Math.min(want, 8);
      for (const o of [...obstacles, ...this.cars.filter((d) => d !== c && d.mode === 'drive').map((d) => ({ x: d.x, z: d.z, yaw: d.yaw, hx: d.hx, hz: d.hz, vx: 0, vz: 0, id: d.id }))]) {
        if (o.id === c.id) continue;
        const ox = o.x - c.x, oz = o.z - c.z;
        const ahead = ox * fx + oz * fz;
        if (ahead < 0 || ahead > 26) continue;
        const side = Math.abs(oz * fx - ox * fz);
        const sameDir = Math.cos(o.yaw - c.yaw) > 0.5;
        const reach = c.hz + o.hz + 0.8;
        if (side > reach + (o.id < 0 ? 1.2 : 0)) continue;
        if (!sameDir && o.id >= 0 && ahead > 10) continue;
        // crossing cars at a junction: lower id goes first
        if (!sameDir && o.id >= 0 && o.id < c.id && ahead > 4) continue;
        const gap = ahead - c.hx - o.hx;
        want = Math.min(want, Math.max(0, (gap - 2.5) * 0.9));
      }
      if (c.tag === 'stopped') want = 0;
      // junction reservation: one car through a junction at a time, so turns never interpenetrate
      if (c.from >= 0 && c.lens.length > 2) {
        const toEntry = c.lens[1] - c.s;
        const occ = this.junctions.get(c.from);
        if (occ !== c.id) {
          if (toEntry < 8 && toEntry > -2) {
            if (occ == null || !this.cars.some((d) => d.id === occ && d.mode === 'drive')) this.junctions.set(c.from, c.id);
            else want = Math.min(want, Math.max(0, (toEntry - 1.5) * 1.1));
          }
        }
      }
      const acc = want > c.speed ? 2.8 : 8;
      c.speed += THREE.MathUtils.clamp(want - c.speed, -acc * dt, acc * dt);
      c.s += c.speed * dt;
      const total = c.lens[c.lens.length - 1];
      if (c.s >= total) {
        if (c.from === -2) c.s -= total; // scripted loop
        else { this.release(c); this.sample(c, total, tmp2); this.planLeg(c, tmp2.clone()); c.s = 0; }
      }
      this.sample(c, c.s, tmp);
      this.sample(c, Math.min(c.s + 3, c.lens[c.lens.length - 1]), tmp2);
      const dx = tmp2.x - tmp.x, dz = tmp2.y - tmp.y;
      if (dx * dx + dz * dz > 0.01) {
        const ty = Math.atan2(-dz, dx);
        let dy = ty - c.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        c.yaw += dy * Math.min(1, dt * 8);
      }
      c.x = tmp.x; c.z = tmp.y;
      c.body.setNextKinematicTranslation({ x: c.x, y: c.y, z: c.z });
      const q = _q.setFromAxisAngle(_up, c.yaw);
      c.body.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    }
  }

  /** Turn a car into a dynamic body (it was hit). */
  wreck(c: TrafficCar) {
    this.release(c);
    if (c.mode === 'wreck') return;
    const wasMoving = c.mode === 'drive';
    c.mode = 'wreck';
    c.body.setBodyType(this.R.RigidBodyType.Dynamic, true);
    if (wasMoving) c.body.setLinvel({ x: Math.cos(c.yaw) * c.speed, y: 0, z: -Math.sin(c.yaw) * c.speed }, true);
  }

  /** Contacts after world.step(): anything touching a kinematic car turns it dynamic. */
  handleContacts(g: Gameplay) {
    const hitters = [g.car.chassis, ...g.heat.units.map((u) => u.v.chassis)];
    for (const h of hitters) {
      this.world.contactPairsWith(h, (other) => {
        const c = this.byCollider.get(other.handle);
        if (c && c.mode !== 'wreck') this.wreck(c);
      });
    }
  }

  update(dt: number, g: Gameplay) {
    const p = g.car.body.translation();
    // populate around the player
    this.spawnT -= dt;
    if (!this.seeded) {
      this.seeded = true;
      for (let i = 0; i < MAX_DRIVE; i++) this.spawnDriving(p.x, p.z, true);
      for (let i = 0; i < MAX_PARKED; i++) this.spawnParkedRandom(p.x, p.z);
    }
    if (this.spawnT <= 0) {
      this.spawnT = 0.3;
      const farOut = p.z > 330; // deep on the Floor: the city is a mirage, no traffic needed
      const drv = this.cars.filter((c) => c.mode === 'drive' && !c.tag).length;
      const prk = this.cars.filter((c) => c.mode === 'parked' && !c.tag).length;
      if (!farOut && drv < MAX_DRIVE) this.spawnDriving(p.x, p.z);
      if (!farOut && prk < MAX_PARKED) this.spawnParkedRandom(p.x, p.z);
      for (const c of [...this.cars]) {
        const d = Math.hypot(c.x - p.x, c.z - p.z);
        if (c.tag) continue;
        if (d > DESPAWN || (c.mode === 'wreck' && c.wreckT > 40 && d > 90) || c.y < -30) this.unregister(c);
      }
    }
    for (const c of this.cars) this.syncMesh(c, dt);
  }

  private syncMesh(c: TrafficCar, dt = 0) {
    const t = c.body.translation(), r = c.body.rotation();
    c.mesh.group.position.set(t.x, t.y, t.z);
    c.mesh.group.quaternion.set(r.x, r.y, r.z, r.w);
    const spin = c.mode === 'drive' ? c.speed : c.mode === 'wreck' ? c.body.linvel().x * Math.cos(c.yaw) - c.body.linvel().z * Math.sin(c.yaw) : 0;
    for (const w of c.mesh.wheels) w.children[0].rotation.z -= (spin / 0.32) * dt;
    // brake lights when slowing in traffic
    c.mesh.setBrake(c.mode === 'drive' && c.speed < c.cruise * 0.6 ? 1 : 0);
  }

  // ---------- car swap ----------
  /** the car the player just stepped out of: never offered back until they've driven away from it */
  justLeft: TrafficCar | null = null;

  /**
   * The car F would take: strictly within `r` metres of the player's car (body-to-body), the mission
   * car (`prefer` tag) wins if it's in range, otherwise the nearest with a bias for cars in front.
   */
  nearestTakeable(x: number, z: number, r: number, prefer?: string, yaw = 0) {
    if (this.justLeft && (!this.cars.includes(this.justLeft) || Math.hypot(this.justLeft.x - x, this.justLeft.z - z) > 14)) this.justLeft = null;
    const fx = Math.cos(yaw), fz = -Math.sin(yaw);
    const gap = (c: TrafficCar) => {
      const dx = c.x - x, dz = c.z - z, d = Math.hypot(dx, dz);
      // body-to-body: subtract roughly half of each car along the line between them
      const along = Math.abs((dx * Math.cos(c.yaw) - dz * Math.sin(c.yaw)) / (d || 1));
      return d - (c.hz + (c.hx - c.hz) * along) - 1.2;
    };
    let best: TrafficCar | null = null, bs = Infinity;
    for (const c of this.cars) {
      if (c === this.justLeft) continue;
      if (c.tag === 'locked' || c.tag?.startsWith('escort') || c.tag?.startsWith('cortege') || c.tag === 'lineup-x') continue;
      const sp = c.mode === 'wreck' ? Math.hypot(c.body.linvel().x, c.body.linvel().z) : c.speed;
      if (sp > 6 && c.tag !== prefer) continue;
      const g = gap(c);
      if (g > r) continue;
      const d = Math.hypot(c.x - x, c.z - z) || 1;
      const front = ((c.x - x) * fx + (c.z - z) * fz) / d; // -1 behind … 1 ahead
      const score = g - front * 1.5 - (prefer && c.tag === prefer ? 100 : 0);
      if (score < bs) { bs = score; best = c; }
    }
    return best;
  }

  take(c: TrafficCar) {
    const t = c.body.translation();
    const out = { kind: c.kind, paint: c.paint, x: t.x, y: t.y + 0.25, z: t.z, yaw: c.yaw, mesh: c.mesh };
    this.unregister(c, true);
    return out;
  }

  /** The car the player just left: becomes a settled dynamic wreck-like parked car. */
  adoptParked(v: Vehicle, mesh: CarMesh, tag?: string) {
    const t = v.body.translation();
    const yaw = v.yaw;
    const kind = v.kind;
    v.dispose();
    const { body, cols, hx, hz } = this.makeBody(kind, t.x, t.y - 0.1, t.z, yaw, true);
    for (const w of mesh.wheels) { w.position.y = 0.32; w.rotation.y = 0; }
    mesh.setBrake(0); mesh.shadow.position.y = 0.035; mesh.shadow.visible = true;
    const car: TrafficCar = {
      id: this.nextId++, kind, paint: mesh.paintMat.color.getHex(), mesh, body, colliders: cols, mode: 'wreck',
      pts: [], lens: [], s: 0, from: -1, to: -1, speed: 0, cruise: 0, yaw, x: t.x, z: t.z, y: t.y, wreckT: 0, hx, hz, tag,
    };
    this.register(car);
    if (tag) mesh.group.userData.unique = true; // a mission car handed over (M4's van): never pooled, and takeable at once
    else this.justLeft = car;
    return car;
  }

  byTag(tag: string) { return this.cars.find((c) => c.tag === tag); }
  remove(c: TrafficCar) { this.unregister(c); }

  debug() {
    return this.cars.map((c) => ({ id: c.id, kind: c.kind, mode: c.mode, x: +c.x.toFixed(1), z: +c.z.toFixed(1), speed: +c.speed.toFixed(1), tag: c.tag }));
  }
}

function dir(a: RNode, b: RNode) { return new THREE.Vector2(b.x - a.x, b.z - a.z).normalize(); }

/** Approximate gap between two oriented boxes on the ground plane (SAT, negative = overlap). */
function obbGap(a: { x: number; z: number; yaw: number; hx: number; hz: number }, b: { x: number; z: number; yaw: number; hx: number; hz: number }) {
  const axes = [a.yaw, a.yaw + Math.PI / 2, b.yaw, b.yaw + Math.PI / 2];
  let gap = -Infinity;
  const dx = b.x - a.x, dz = b.z - a.z;
  for (const ang of axes) {
    const ax = Math.cos(ang), az = -Math.sin(ang);
    const proj = (o: typeof a) => Math.abs(Math.cos(o.yaw) * ax - Math.sin(o.yaw) * az) * o.hx + Math.abs(Math.sin(o.yaw) * ax + Math.cos(o.yaw) * az) * o.hz;
    const d = Math.abs(dx * ax + dz * az) - proj(a) - proj(b);
    gap = Math.max(gap, d);
  }
  return gap;
}
