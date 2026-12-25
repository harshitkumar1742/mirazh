import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Rapier } from '../physics/physics';
import { state, bus } from '../core/state';
import { Vehicle, groundShadow, type DriveInput } from './vehicle';
import { buildVehicleMesh, type CarMesh, type VehicleKind, type MeshOpts } from '../world/carMesh';
import { seabedHeight } from '../world/terrain';
import type { Gameplay } from './gameplay';

export interface QuarryDef {
  kind: VehicleKind;
  paint: number;
  opts?: MeshOpts;
  /** the run it makes across the Floor; reaching the last point loses the job */
  path: [number, number][];
  /** good knocks needed to stop it */
  hits: number;
  /** traffic tag it gets once stopped (a 'take' step can then ask for it) */
  tag: string;
}

/**
 * The quarry (M4's verb: the chase). A real raycast vehicle that runs a fixed line across the Floor and
 * has to be stopped by ramming, the only weapon Mirazh has. It is heavy and slower than anything the
 * player is likely to be in, it eases off when it has left you far behind (a chase nobody can catch is not
 * a chase), and every good knock costs it speed for a few seconds. Stopped, it becomes an ordinary parked
 * car carrying its tag, so the next step can be "take it".
 */
export class Quarry {
  v: Vehicle | null = null;
  mesh: CarMesh | null = null;
  def: QuarryDef | null = null;
  hits = 0;
  stopped = false;
  escaped = false;
  private wp = 1;
  private hitCool = 0;
  private slowT = 0;
  private stuckT = 0;
  private reverseT = 0;
  private lifeT = 0;
  private last: DriveInput | null = null;

  constructor(private g: Gameplay, private R: Rapier, private world: RAPIER.World, private scene: THREE.Scene) {
    state.quarry = null;
  }

  get active() { return !!this.v; }

  spawn(def: QuarryDef) {
    this.clear();
    this.def = def;
    const [x, z] = def.path[0], [nx, nz] = def.path[1];
    const yaw = Math.atan2(-(nz - z), nx - x);
    this.v = new Vehicle(this.R, this.world, new THREE.Vector3(x, seabedHeight(x, z) + 1.0, z), yaw, def.kind);
    this.mesh = buildVehicleMesh(def.kind, def.paint, def.opts);
    this.mesh.beacon?.set(true);
    this.scene.add(this.mesh.group);
    this.hits = 0; this.stopped = false; this.escaped = false;
    this.wp = 1; this.hitCool = 0; this.slowT = 0; this.stuckT = 0; this.reverseT = 0; this.lifeT = 0;
    state.quarry = { x, z, hits: 0, need: def.hits };
  }

  /** off the board (abort, fail) */
  clear() {
    if (this.v) { this.v.dispose(); this.v = null; }
    if (this.mesh) { this.scene.remove(this.mesh.group); this.mesh = null; }
    this.def = null;
    this.stopped = false; this.escaped = false;
    state.quarry = null;
  }

  /** stopped: hand the car over to traffic as a parked car with the mission tag */
  private park() {
    const v = this.v!, mesh = this.mesh!, def = this.def!;
    mesh.beacon?.set(false);
    this.v = null; this.mesh = null;
    state.quarry = null;
    this.g.traffic.adoptParked(v, mesh, def.tag);
  }

  pos() { return this.v ? this.v.body.translation() : null; }

  /** inside the 60 Hz loop, before world.step() */
  fixedStep(dt: number) {
    const v = this.v, def = this.def;
    if (!v || !def) return;
    this.lifeT += dt;
    this.hitCool -= dt; this.slowT -= dt;
    const t = v.body.translation();
    const p = this.g.car.body.translation();
    const dist = Math.hypot(p.x - t.x, p.z - t.z);
    const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    this.last = inp;
    if (this.stopped || this.escaped) { inp.brake = 1; v.step(dt, inp); return; }
    // next point on the run
    let [tx, tz] = def.path[this.wp];
    if (Math.hypot(tx - t.x, tz - t.z) < 22) {
      if (this.wp >= def.path.length - 1) { this.escaped = true; inp.brake = 1; v.step(dt, inp); return; }
      this.wp++;
      [tx, tz] = def.path[this.wp];
    }
    const yaw = v.yaw, fx = Math.cos(yaw), fz = -Math.sin(yaw);
    const ox = tx - t.x, oz = tz - t.z, od = Math.hypot(ox, oz) || 1;
    let ang = Math.atan2((-fz * ox + fx * oz) / od, (fx * ox + fz * oz) / od);
    // jink away from a car right behind and to one side: the knock is something you have to line up
    if (dist < 16 && dist > 5 && this.slowT <= 0) {
      const side = (p.x - t.x) * -fz + (p.z - t.z) * fx;
      ang += THREE.MathUtils.clamp(-side * 0.035, -0.22, 0.22);
    }
    inp.steer = THREE.MathUtils.clamp(ang * 2, -1, 1);
    const sp = Math.abs(v.speed);
    // pace: never faster than ~86% of what the player's car can do; it waits (a little) when far ahead
    const top = Math.min(v.spec.top * 0.9, this.g.car.spec.top * 0.8);
    let want = dist > 260 ? top * 0.45 : dist > 150 ? top * 0.7 : top;
    if (this.slowT > 0) want = Math.min(want, top * 0.45);
    if (Math.abs(ang) > 0.7) want = Math.min(want, 11);
    if (this.lifeT < 2.5) want = Math.min(want, 9); // it pulls away as you arrive, not before
    inp.throttle = sp < want ? 1 : 0;
    inp.brake = sp > want + 4 ? 0.7 : 0;
    v.power = 1.15;
    if (this.reverseT > 0) {
      this.reverseT -= dt;
      inp.throttle = 0; inp.brake = 1; inp.steer = -inp.steer;
    } else if (inp.throttle > 0.5 && sp < 1.2 && this.lifeT > 3) {
      this.stuckT += dt;
      if (this.stuckT > 1.2) { this.reverseT = 1.4; this.stuckT = 0; }
    } else this.stuckT = Math.max(0, this.stuckT - dt);
    v.step(dt, inp);
  }

  /** after world.step(): count the knocks */
  postPhysics() {
    const v = this.v, def = this.def;
    if (!v || !def || this.stopped || this.hitCool > 0) return;
    let touching = false;
    this.world.contactPair(this.g.car.chassis, v.chassis, () => { touching = true; });
    if (!touching) return;
    const pv = this.g.car.body.linvel(), uv = v.body.linvel();
    const rel = Math.hypot(pv.x - uv.x, pv.z - uv.z);
    if (rel < 2.5 || Math.abs(this.g.car.speed) < 6) return;
    this.hitCool = 1.6;
    this.hits++;
    this.slowT = 3.2;
    // it staggers: a shove of yaw away from the side it was hit on
    const t = v.body.translation(), p = this.g.car.body.translation();
    const fx = Math.cos(v.yaw), fz = -Math.sin(v.yaw);
    const side = (p.x - t.x) * -fz + (p.z - t.z) * fx;
    const av = v.body.angvel();
    v.body.setAngvel({ x: av.x, y: av.y + (side > 0 ? 1 : -1) * 1.6, z: av.z }, true);
    bus.emit({ type: 'quarry:hit', hits: this.hits, need: def.hits });
    if (this.hits >= def.hits) { this.stopped = true; bus.emit({ type: 'toast', text: 'Van stopped' }); }
    else bus.emit({ type: 'toast', text: `Hit ${this.hits}/${def.hits}` });
    if (state.quarry) state.quarry.hits = this.hits;
  }

  /** per frame: visuals, minimap position, hand-over once it has rolled to a stop */
  update(elapsed: number) {
    const v = this.v, mesh = this.mesh;
    if (!v || !mesh) return;
    const t = v.body.translation(), r = v.body.rotation();
    mesh.group.position.set(t.x, t.y, t.z);
    mesh.group.quaternion.set(r.x, r.y, r.z, r.w);
    for (let i = 0; i < 4; i++) {
      const w = mesh.wheels[i];
      const susp = v.ctrl.wheelSuspensionLength(i) ?? v.rest;
      w.position.y = v.wheelPos[i].y - susp;
      w.rotation.y = i < 2 ? v.steer : 0;
      w.children[0].rotation.z = -v.wheelSpin[i];
    }
    groundShadow(v, mesh);
    mesh.setBrake(this.last && this.last.brake > 0.3 ? 1 : 0);
    if (mesh.beacon) mesh.beacon.spin.rotation.y = elapsed * 7.5;
    if (state.quarry) { state.quarry.x = t.x; state.quarry.z = t.z; }
    if (t.y < -60) this.escaped = true;
    if (this.stopped && Math.abs(v.speed) < 1.2) this.park();
  }
}
