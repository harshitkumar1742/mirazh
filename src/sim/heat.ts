import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Rapier } from '../physics/physics';
import { state, bus } from '../core/state';
import { Vehicle, groundShadow, type DriveInput } from './vehicle';
import { buildVehicleMesh, type CarMesh } from '../world/carMesh';
import { seabedHeight } from '../world/terrain';
import { NODES, costField, isOnFloor, nearestNode } from './roads';
import type { Gameplay } from './gameplay';

type UState = 'pursue' | 'search' | 'spun' | 'retired' | 'leave' | 'cruise' | 'block';
export interface Unit {
  id: number;
  v: Vehicle;
  mesh: CarMesh;
  st: UState;
  spins: number;
  spunT: number;
  stuckT: number;
  reverseT: number;
  sees: boolean;
  role: number; // 0 rammer, 1 side squeeze, 2 cut-off ahead
  wp: number; // current graph waypoint
  lifeT: number;
  hitCool: number;
  last?: DriveInput;
  vmax: number;
  stuckCount: number;
  /** has been within 25 m of the player at least once (only then does the salt speed cap apply) */
  closed?: boolean;
  prev?: number; // cruising: node we came from
}

const SIGHT_CITY = 135, SIGHT_FLOOR = 200, SIGHT_PLUME = 110; // (user: the chase felt toothless) they hold on to you longer
const UNITS_FOR_HEAT = [0, 1, 2, 3, 4, 5];

/**
 * Harbour Authority heat + pursuit (game design §2.8, re-staged): heat 0–5 shown as a signal mast.
 * Patrol cars are real raycast vehicles driven by a small AI: road-graph routing when far,
 * direct pursuit with prediction when close, three roles to box the player in.
 * Ramming a patrol's rear quarter spins it out; three spins retire it.
 * Escape by breaking line of sight (search phase), or out-run them on the Floor, where your own
 * salt plume shortens their sight at speed.
 */
export class Heat {
  units: Unit[] = [];
  private nextId = 1;
  private unseenT = 0;
  private searchT = 0;
  private pursuitT = 0;
  private lastSeen = new THREE.Vector3();
  private field: Float64Array | null = null;
  private fieldT = 0;
  private impoundT = 0;
  private retiredCount = 0;
  private spawnCool = 0;
  /** has any unit actually seen the player since heat went up? until then they're "responding" */
  private everSeen = false;
  private sinceRaise = 0;
  /** missions can pin heat (e.g. the showpiece keeps heat ≥ 3 until the jump) */
  floor = 0;
  /** missions can stop natural escalation / clearing */
  locked = false;

  private blockCool = 0;
  private swapNote = 0;

  constructor(private g: Gameplay, private R: Rapier, private world: RAPIER.World, private scene: THREE.Scene) {
    // changing cars while nobody is looking is the oldest trick there is: they are still after the other one
    bus.on((e) => {
      if (e.type !== 'car:swap' || state.heat === 0 || this.locked) return;
      const seen = this.units.some((u) => u.sees && u.st !== 'retired' && u.st !== 'leave');
      if (seen) return;
      const to = Math.max(this.floor, state.heat <= 2 ? 0 : state.heat - 2);
      if (to >= state.heat) return;
      this.set(to);
      bus.emit({ type: 'toast', text: to === 0 ? 'New car · they lost you' : 'New car · fewer on your tail' });
    });
  }

  /** somebody was knocked off their feet: the street saw it */
  onKnockdown() {
    if (state.missionId === 'm0') return;
    if (state.heat === 0) {
      if (this.units.some((u) => u.sees && u.st !== 'retired')) { this.raise(1, 'Reported · knockdown'); return; }
      this.reckless += 0.75;
      if (this.reckless > 1.4) { this.reckless = 0; this.raise(1, 'Reported · knockdown'); }
    } else if (state.heat < 3 && !this.locked && (this.knockdowns = (this.knockdowns ?? 0) + 1) % 2 === 0) this.raise(state.heat + 1, 'More patrols');
  }
  private knockdowns = 0;

  /**
   * Roadblock (heat ≥ 3, in the city): two cars parked nose to tail across a junction ahead of you, beacons
   * turning. There is a car's width between them and a kerb's width either side; hit a rear quarter and it
   * spins. They join the chase once you are past, or stand down after half a minute.
   */
  private tryRoadblock() {
    const p = this.g.car.body.translation(), pv = this.g.car.body.linvel();
    const sp = Math.hypot(pv.x, pv.z);
    if (sp < 9 || isOnFloor(p.z)) return false;
    const vx = pv.x / sp, vz = pv.z / sp;
    let best: (typeof NODES)[number] | null = null, bs = Infinity;
    for (const n of NODES) {
      if (n.ramp || Math.abs(n.x) > 400) continue;
      const dx = n.x - p.x, dz = n.z - p.z, d = Math.hypot(dx, dz);
      if (d < 120 || d > 230) continue;
      const cos = (dx * vx + dz * vz) / d;
      if (cos < 0.93) continue;
      if (this.units.some((u) => { const t = u.v.body.translation(); return Math.hypot(t.x - n.x, t.z - n.z) < 30; })) continue;
      const score = d - cos * 60;
      if (score < bs) { bs = score; best = n; }
    }
    if (!best) return false;
    // across the player's line of travel, on the near side of the junction
    const alongX = Math.abs(vx) > Math.abs(vz);
    const s = alongX ? -Math.sign(vx) : -Math.sign(vz);
    const cx = best.x + (alongX ? s * 11 : 0), cz = best.z + (alongX ? 0 : s * 11);
    for (const k of [-1, 1]) {
      const x = cx + (alongX ? 0 : k * 3.35), z = cz + (alongX ? k * 3.35 : 0);
      const yaw = alongX ? Math.PI / 2 * k : (k > 0 ? 0 : Math.PI);
      const u = this.spawnUnitAt(x, z, yaw, 0, 0.6, 'block');
      u.mesh.beacon?.set(true);
    }
    bus.emit({ type: 'roadblock', x: cx, z: cz });
    bus.emit({ type: 'toast', text: 'Roadblock ahead' });
    return true;
  }

  set(n: number, reason?: string) {
    n = THREE.MathUtils.clamp(Math.round(n), 0, 5);
    const from = state.heat;
    if (n === from) return;
    state.heat = n;
    if (n > 0 && from === 0) {
      this.everSeen = false; this.sinceRaise = 0; this.spawnCool = 0;
      const t = this.g.car.body.translation();
      this.lastSeen.set(t.x, t.y, t.z);
      state.heatPhase = 'pursuit';
      this.unseenT = 0;
      for (const u of this.units) if (u.st === 'cruise') u.st = 'pursue'; // the beat patrols answer first
    }
    if (n === 0) { state.heatPhase = 'calm'; state.searchProgress = 0; for (const u of this.units) if (u.st !== 'retired' && u.st !== 'cruise') u.st = 'leave'; }
    this.pursuitT = 0;
    this.searchT = 0;
    bus.emit({ type: 'heat:change', from, to: n });
    if (n > from) bus.emit({ type: 'toast', text: reason ?? (from === 0 ? 'Reported' : 'More patrols') });
  }
  raise(n: number, reason?: string) { if (n > state.heat) this.set(n, reason); }

  /** a theft: if a unit sees it, heat 1 */
  onTheft(x: number, z: number) {
    for (const u of this.units) {
      const t = u.v.body.translation();
      if (Math.hypot(t.x - x, t.z - z) < 70 && u.st !== 'retired') { this.raise(Math.max(1, state.heat), 'Reported · theft'); return; }
    }
  }
  /** a crash: if a unit sees it, heat 1 */
  witness(strength: number) {
    // scrapes never count, and the tutorial is a safe place to learn
    if (strength < 0.4 || state.heat > 0 || state.missionId === 'm0') return;
    if (this.units.some((u) => u.sees && u.st !== 'retired')) { this.raise(1, 'Reported · reckless'); return; }
    // nobody in uniform saw it, but the street did: enough of it and someone calls it in
    const p = this.g.car.body.translation();
    if (p.z < 10) {
      this.reckless += strength;
      if (this.reckless > 1.4) { this.reckless = 0; this.raise(1, 'Reported · reckless'); }
    }
  }
  private reckless = 0;

  private spawnCruiser() {
    const p = this.g.car.body.translation();
    const cands = NODES.filter((n) => !n.ramp && Math.abs(n.x) < 500).map((n) => ({ n, d: Math.hypot(n.x - p.x, n.z - p.z) })).filter((c) => c.d > 120 && c.d < 260);
    if (!cands.length) return;
    const n = cands[Math.floor(Math.random() * cands.length)].n;
    const u = this.spawnUnitAt(n.x, n.z, Math.random() * Math.PI * 2, 0, 0.6, 'cruise');
    u.mesh.beacon?.set(false);
  }

  /** a scripted alarm: units arrive from close by, behind the player, so the chase reliably starts */
  spawnNear(k: number) {
    const p = this.g.car.body.translation();
    const yaw = this.g.car.yaw, fx = Math.cos(yaw), fz = -Math.sin(yaw);
    const cands = NODES.filter((n) => !n.ramp).map((n) => ({ n, d: Math.hypot(n.x - p.x, n.z - p.z), ahead: ((n.x - p.x) * fx + (n.z - p.z) * fz) }))
      .filter((c) => c.d > 35 && c.d < 120).sort((a, b) => a.ahead - b.ahead);
    for (let i = 0; i < k && i < cands.length; i++) {
      const n = cands[i].n;
      this.spawnUnitAt(n.x, n.z, Math.atan2(-(p.z - n.z), p.x - n.x));
    }
    // out on the Floor there are no road nodes to arrive from: bring them in over the salt, in sight
    if (isOnFloor(p.z)) for (let i = this.units.filter((u) => u.st === 'pursue').length; i < k; i++) this.spawnUnit(i % 3);
    this.spawnCool = 2.5;
    // (everSeen is left to real sight: until a unit has eyes on her the report keeps them coming, see update)
  }

  // ---------- units ----------
  private spawnUnit(role: number) {
    const p = this.g.car.body.translation();
    const pv = this.g.car.body.linvel();
    let x: number, z: number, y: number, yaw: number;
    if (isOnFloor(p.z)) {
      // come down the ramps, or out of the plume behind the player
      const back = new THREE.Vector2(-pv.x, -pv.z);
      if (back.length() < 1) back.set(0, -1);
      back.normalize();
      // a spot they can see the player from: a patrol dropped behind the bridge or a hull never got eyes on
      // her, sat there, and the chase was "lost" in fifteen seconds without ever starting
      x = p.x; z = p.z;
      for (let k = 0; k < 10; k++) {
        const dir = back.clone().rotateAround(new THREE.Vector2(), (Math.random() - 0.5) * (1.2 + k * 0.5));
        x = p.x + dir.x * 62; z = Math.max(60, p.z + dir.y * 62);
        const gy = seabedHeight(x, z) + 1.3, dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz) || 1;
        const up = this.world.castRay(new this.R.Ray({ x, y: gy + 30, z }, { x: 0, y: -1, z: 0 }), 29.5, true, this.R.QueryFilterFlags.EXCLUDE_DYNAMIC | this.R.QueryFilterFlags.EXCLUDE_KINEMATIC);
        const los = this.world.castRay(new this.R.Ray({ x, y: gy, z }, { x: dx / d, y: (p.y + 0.6 - gy) / d, z: dz / d }), d - 4, true, this.R.QueryFilterFlags.EXCLUDE_DYNAMIC | this.R.QueryFilterFlags.EXCLUDE_KINEMATIC);
        if (!up && !los) break; // nothing built over the spot, nothing between it and her
      }
      y = seabedHeight(x, z) + 0.9;
    } else {
      // a road node 110–210 m away, preferably out of sight
      const cands = NODES.filter((n) => !n.ramp && Math.abs(n.x) < 500).map((n) => ({ n, d: Math.hypot(n.x - p.x, n.z - p.z) }))
        .filter((c) => c.d > (this.units.length ? 55 : 40) && c.d < (this.units.length ? 120 : 95)); // close enough to be in the mirror quickly
      const pick = cands.length ? cands[Math.floor(Math.random() * cands.length)].n : NODES[nearestNode(p.x - 150, p.z)];
      x = pick.x + (Math.random() - 0.5) * 4; z = pick.z + (Math.random() - 0.5) * 4; y = 0.6;
    }
    yaw = Math.atan2(-(p.z - z), p.x - x);
    const u = this.spawnUnitAt(x, z, yaw, role, y);
    // on the salt they arrive already rolling, a little quicker than she is: a car doing 130 used to leave a
    // patrol that started from rest 60 m back without ever seeing it close (chase over in 15 s, no contact)
    const psp = Math.hypot(pv.x, pv.z);
    if (isOnFloor(p.z) && psp > 8) { const d = Math.hypot(p.x - x, p.z - z) || 1, v0 = Math.min(44, psp + 9); u.v.body.setLinvel({ x: ((p.x - x) / d) * v0, y: 0, z: ((p.z - z) / d) * v0 }, true); }
    return u;
  }

  /** a unit at a given spot (the procession escorts turning on you) */
  spawnUnitAt(x: number, z: number, yaw: number, role = this.units.length % 3, y = 0.6, st: UState = 'pursue') {
    const v = new Vehicle(this.R, this.world, new THREE.Vector3(x, y, z), yaw, 'patrol');
    const mesh = buildVehicleMesh('patrol');
    mesh.beacon?.set(true);
    this.scene.add(mesh.group);
    const u: Unit = { id: this.nextId++, v, mesh, st, spins: 0, spunT: 0, stuckT: 0, reverseT: 0, sees: false, role, wp: -1, lifeT: 0, hitCool: 0, vmax: Infinity, stuckCount: 0 };
    this.units.push(u);
    return u;
  }

  private removeUnit(u: Unit) {
    this.scene.remove(u.mesh.group);
    u.v.dispose();
    this.units.splice(this.units.indexOf(u), 1);
  }

  /** remove every unit (mission restarts, impound) */
  clear() { for (const u of [...this.units]) this.removeUnit(u); this.set(0); }

  private lineOfSight(u: Unit, range: number) {
    const a = u.v.body.translation(), b = this.g.car.body.translation();
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > range) return false;
    if (d < 8) return true;
    const ray = new this.R.Ray({ x: a.x, y: a.y + 1.3, z: a.z }, { x: dx / d, y: (dy - 0.2) / d, z: dz / d });
    const me = u.v.body.handle, pl = this.g.car.body.handle;
    const hit = this.world.castRay(ray, d - 3, true, undefined, undefined, undefined, undefined,
      (c) => { const pb = c.parent(); return !pb || (pb.handle !== me && pb.handle !== pl && !pb.isKinematic() && !pb.isDynamic()); });
    return !hit;
  }

  fixedStep(dt: number) {
    const p = this.g.car.body.translation();
    const pv = this.g.car.body.linvel();
    const pyaw = this.g.car.yaw;
    const pfx = Math.cos(pyaw), pfz = -Math.sin(pyaw);
    const playerFloor = isOnFloor(p.z);
    for (const u of this.units) {
      const v = u.v;
      const t = v.body.translation();
      const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
      u.hitCool -= dt;
      if (u.st === 'spun') {
        u.spunT -= dt;
        inp.brake = 0.3;
        if (u.spunT <= 0) u.st = u.spins >= 3 ? 'retired' : state.heat > 0 ? 'pursue' : 'leave';
      } else if (u.st === 'retired') {
        inp.brake = 1;
      } else if (u.st === 'block') {
        // parked across the road; breaks into the chase once the player is on top of it or past it
        inp.brake = 1; inp.handbrake = true;
        const d = Math.hypot(p.x - t.x, p.z - t.z);
        const closing = (t.x - p.x) * pv.x + (t.z - p.z) * pv.z;
        if (d < 16 || (d < 45 && closing < 0)) u.st = 'pursue';
        else if (u.lifeT > 32 || state.heat === 0) u.st = state.heat > 0 ? 'pursue' : 'leave';
      } else if (u.st === 'cruise') {
        // a beat patrol: wander the grid at a steady 45 km/h, beacon dark
        if (u.wp < 0) { u.wp = nearestNode(t.x, t.z, (n) => !n.ramp); u.prev = -1; }
        const n = NODES[u.wp];
        if (Math.hypot(n.x - t.x, n.z - t.z) < 10) {
          const opts = n.nb.filter((m) => m !== u.prev && !NODES[m].ramp && Math.abs(NODES[m].x) < 500);
          u.prev = u.wp;
          u.wp = opts.length ? opts[Math.floor(Math.random() * opts.length)] : (u.prev ?? u.wp);
        }
        const w = NODES[u.wp];
        const yaw = v.yaw, fx = Math.cos(yaw), fz = -Math.sin(yaw);
        const ox = w.x - t.x, oz = w.z - t.z, od = Math.hypot(ox, oz) || 1;
        const ang = Math.atan2((-fz * ox + fx * oz) / od, (fx * ox + fz * oz) / od);
        inp.steer = THREE.MathUtils.clamp(ang * 2, -1, 1);
        const want = Math.abs(ang) > 0.5 ? 6 : 12.5;
        inp.throttle = Math.abs(v.speed) < want ? 0.7 : 0;
        inp.brake = Math.abs(v.speed) > want + 2 ? 0.6 : 0;
        v.power = 1;
      } else {
        // target
        let tx = p.x, tz = p.z;
        const dist = Math.hypot(p.x - t.x, p.z - t.z);
        if (u.st === 'leave') {
          tx = t.x + (t.x - p.x); tz = t.z + (t.z - p.z);
        } else if (u.st === 'search' || !u.sees) {
          tx = this.lastSeen.x; tz = this.lastSeen.z;
          // fan out around the last known position
          tx += Math.cos(u.id * 2.1) * 25; tz += Math.sin(u.id * 2.1) * 25;
        } else {
          const lead = THREE.MathUtils.clamp(dist / 30, 0.3, 1.5);
          tx = p.x + pv.x * lead; tz = p.z + pv.z * lead;
          const rx = -pfz, rz = pfx; // player's right
          if (playerFloor && isOnFloor(t.z) && dist > 22) {
            // on the open salt they fan out into a wide line abreast behind you: their plume lines
            // run beside and cross yours (the trailer shot), then close in once alongside
            const slot = this.units.filter((o) => o.st === 'pursue').indexOf(u);
            const lat = [0, -14, 14, -28, 28, -42][Math.max(0, slot) % 6];
            const back = [8, 14, 14, 22, 22, 30][Math.max(0, slot) % 6] * THREE.MathUtils.clamp((dist - 22) / 60, 0, 1);
            tx += rx * lat * THREE.MathUtils.clamp(dist / 80, 0.3, 1) - pfx * back;
            tz += rz * lat * THREE.MathUtils.clamp(dist / 80, 0.3, 1) - pfz * back;
          } else {
            if (u.role === 1 && dist < 45) { const side = (u.id % 2 ? 1 : -1) * 2.6; tx += rx * side + pfx * 2; tz += rz * side + pfz * 2; }
            if (u.role === 2 && dist < 70) { tx += pfx * 22; tz += pfz * 22; }
          }
        }
        // in the city and far or unseen: follow the road graph
        const unitFloor = isOnFloor(t.z);
        if (!unitFloor && (!u.sees || dist > 55)) {
          if (!this.field || this.fieldT <= 0) { this.field = costField(this.lastSeen.x, this.lastSeen.z); this.fieldT = 0.6; }
          if (u.wp < 0 || Math.hypot(NODES[u.wp].x - t.x, NODES[u.wp].z - t.z) < 11) {
            const here = u.wp >= 0 ? u.wp : nearestNode(t.x, t.z, (n) => !n.ramp || playerFloor);
            let best = here, bc = this.field[here];
            for (const nb of NODES[here].nb) if (this.field[nb] < bc) { bc = this.field[nb]; best = nb; }
            u.wp = best === here && u.wp >= 0 ? -1 : best;
          }
          if (u.wp >= 0 && Math.hypot(tx - t.x, tz - t.z) > 40) {
            const n = NODES[u.wp];
            tx = n.x; tz = n.z;
            if (n.ramp) { tz = n.z + 30; }
            // brake for the junction if the route turns there (they used to overshoot into the blocks)
            let nx = -1, nc = this.field[n.id];
            for (const nb of n.nb) if (this.field[nb] < nc) { nc = this.field[nb]; nx = nb; }
            if (nx >= 0) {
              const ax = n.x - t.x, az = n.z - t.z, bx = NODES[nx].x - n.x, bz = NODES[nx].z - n.z;
              const cos = (ax * bx + az * bz) / ((Math.hypot(ax, az) || 1) * (Math.hypot(bx, bz) || 1));
              const d = Math.hypot(ax, az);
              if (cos < 0.7) u.vmax = Math.sqrt(10 * 10 + 2 * 10 * Math.max(0, d - 12));
            }
          }
        } else u.wp = -1;

        const yaw = v.yaw;
        const fx = Math.cos(yaw), fz = -Math.sin(yaw);
        const vmax = u.vmax; u.vmax = Infinity;
        const ox = tx - t.x, oz = tz - t.z;
        const od = Math.hypot(ox, oz) || 1;
        const cross = (-fz * ox + fx * oz) / od, dot = (fx * ox + fz * oz) / od;
        const ang = Math.atan2(cross, dot);
        inp.steer = THREE.MathUtils.clamp(ang * 2.2, -1, 1);
        inp.throttle = 1;
        const sp = Math.abs(v.speed);
        if (Math.abs(ang) > 0.9 && sp > 16) { inp.throttle = 0.2; inp.brake = 0.5; }
        if (Math.abs(ang) > 1.3 && sp > 9) inp.handbrake = true;
        if (u.st === 'search' && od < 15) { inp.throttle = 0.3; }
        if (sp > vmax) { inp.throttle = 0; inp.brake = 1; }
        // on the open salt a patrol tops out a little under whatever the player is driving, so flat out in a
        // straight line is a way out (a patrol's top speed is above the estate's: three of them used to sit on
        // the bumper at 148 km/h for ever, always in sight, and the "lose them" step could not be finished)
        if (dist < 25) u.closed = true; // each patrol gets one real go at her before it starts to fall back
        if (unitFloor && playerFloor && u.st === 'pursue' && (u.closed || u.lifeT > 45) && sp > this.g.car.spec.top * 0.87) inp.throttle = 0; // the same at every heat: more cars is the escalation, not an uncatchable one
        // rubber band (§2.8: ±10%), and city tyres on the salt
        v.power = (dist > 90 ? 1.4 : dist > 45 ? 1.22 : dist < 18 ? 0.95 : 1.05) * (unitFloor ? 0.93 : 1) * (state.heat >= 4 ? 1.07 : 1);
        // don't plough through the player at a standstill: ease off when touching and slow
        // close in, don't T-bone: match the player's speed plus a squeeze margin; park against a stopped car
        const psp = Math.hypot(pv.x, pv.z);
        const margin = state.heat >= 3 ? 9 : 5; // at three shapes on the mast they stop being polite about it
        if (u.st === 'pursue' && u.sees && sp > psp + margin + Math.sqrt(2 * 12 * Math.max(0, dist - 7))) { inp.throttle = 0; inp.brake = 1; }
        if (u.st === 'pursue' && ((dist < 9 && psp < 3) || (dist < 6.5 && psp < 9))) { inp.throttle = 0; inp.brake = 1; inp.handbrake = false; }
        // never pin a stopped car against a wall or railing: ease back and leave it room to drive out
        if (u.st === 'pursue' && dist < 3.4 && psp < 1) { inp.throttle = 0; inp.brake = sp < 1 ? 0.35 : 1; inp.steer = 0; }
        // stuck: reverse out
        if (u.reverseT > 0) {
          u.reverseT -= dt;
          inp.throttle = 0; inp.brake = 1; inp.steer = -inp.steer; inp.handbrake = false;
        } else if (inp.throttle > 0.5 && sp < 1.2 && dist > 9) {
          u.stuckT += dt;
          if (u.stuckT > 1.4) { u.reverseT = 1.3; u.stuckT = 0; u.stuckCount++; u.wp = -1; }
        } else u.stuckT = Math.max(0, u.stuckT - dt);
      }
      u.last = inp;
      v.step(dt, inp);
    }
  }

  /** After world.step: ramming, spin-outs, heat from hitting patrols. */
  handleContacts() {
    const pc = this.g.car.chassis;
    for (const u of this.units) {
      let touching = false;
      this.world.contactPair(pc, u.v.chassis, () => { touching = true; });
      if (!touching) continue;
      // a shunt costs speed and paint, never the steering: while a patrol is on the bodywork the car's yaw rate
      // is held to what the wheel could ask for (a PIT at 100 km/h used to spin her to a stop and into an impound)
      if (!this.g.d.input.handbrake) {
        const av = this.g.car.body.angvel();
        if (Math.abs(av.y) > 1.3) this.g.car.body.setAngvel({ x: av.x, y: Math.sign(av.y) * 1.3, z: av.z }, true);
      }
      if (u.hitCool > 0) continue;
      u.hitCool = 0.6;
      const pv = this.g.car.body.linvel(), uv = u.v.body.linvel();
      const rel = Math.hypot(pv.x - uv.x, pv.z - uv.z);
      if (rel < 3) continue;
      // only the player's own ramming counts (being hit by them doesn't raise heat)
      const pfwd = Math.abs(this.g.car.speed);
      // their ram costs the car
      const usp = Math.abs(u.v.speed);
      if (u.st === 'pursue' && usp > pfwd + 2.5 && rel > 4.5) {
        const strength = THREE.MathUtils.clamp(rel / 26, 0.15, 0.7);
        this.g.juice.damage(strength * 0.7 + 0.15);
        this.g.d.kick(0.3 + strength * 0.6);
        // (no yaw kick on the player: a ram costs the car and shakes the camera, but the steering stays hers)
      }
      if (pfwd > 5) this.raise(Math.max(2, state.heat), 'Reported · ramming');
      // where did we hit it? rear quarter / side at speed = spin-out (§2.7 PIT)
      const t = u.v.body.translation(), p = this.g.car.body.translation();
      const fx = Math.cos(u.v.yaw), fz = -Math.sin(u.v.yaw);
      const along = (p.x - t.x) * fx + (p.z - t.z) * fz; // <0: we're behind its centre
      const side = (p.x - t.x) * -fz + (p.z - t.z) * fx;
      if (rel > 9 && along < 1.2 && u.st !== 'retired') {
        u.spins++;
        u.st = 'spun';
        u.spunT = 3.5;
        const av = u.v.body.angvel();
        u.v.body.setAngvel({ x: av.x, y: av.y + (side > 0 ? 1 : -1) * (4.5 + rel * 0.08), z: av.z }, true);
        const retired = u.spins >= 3;
        if (retired) {
          this.retiredCount++;
          u.mesh.beacon?.set(false);
          if (this.retiredCount % 2 === 0 && !this.locked) this.raise(Math.min(5, state.heat + 1), 'More patrols');
        }
        bus.emit({ type: 'spinout', x: t.x, z: t.z, retired });
        bus.emit({ type: 'toast', text: retired ? 'Patrol out' : 'Spun' });
      }
    }
  }

  update(dt: number, elapsed: number) {
    const p = this.g.car.body.translation();
    this.fieldT -= dt;
    this.spawnCool -= dt;
    const heat = state.heat;
    // line of sight
    const sp = Math.abs(this.g.car.speed);
    const range = isOnFloor(p.z) ? (sp > 28 ? SIGHT_PLUME : SIGHT_FLOOR) : SIGHT_CITY;
    let seen = false;
    for (const u of this.units) {
      u.lifeT += dt;
      u.sees = u.st !== 'retired' && u.st !== 'spun' && this.lineOfSight(u, range);
      // on the salt a moving car stands under its own dust column: a hull or the bridge between you and them
      // hides a parked car, not a plume. (Ducking round the bridge at speed used to end the chase in 15 s.)
      if (!u.sees && u.st !== 'retired' && u.st !== 'spun' && sp > 10 && isOnFloor(p.z)) { const t = u.v.body.translation(); u.sees = Math.hypot(t.x - p.x, t.z - p.z) < SIGHT_PLUME; }
      if (u.sees && u.st !== 'leave') seen = true;
    }
    this.sinceRaise += dt;
    if (seen) this.everSeen = true;
    // the report came in by radio: responders know roughly where you are for the first seconds
    if (heat > 0 && !this.everSeen && this.sinceRaise < 9) this.lastSeen.set(p.x, p.y, p.z);
    if (heat > 0) {
      if (seen) {
        this.lastSeen.set(p.x, p.y, p.z);
        this.unseenT = 0;
        if (state.heatPhase !== 'pursuit') { state.heatPhase = 'pursuit'; this.searchT = 0; }
        for (const u of this.units) if (u.st === 'search') u.st = 'pursue';
        this.pursuitT += dt;
        // more patrols are called in by the ones that are on her. Out on the salt, a car that is already pulling
        // clear (nobody within 60 m) is not reinforced: each new arrival used to reset a run that was nearly won
        let near = Infinity;
        for (const u of this.units) if (u.st === 'pursue') { const t = u.v.body.translation(); near = Math.min(near, Math.hypot(t.x - p.x, t.z - p.z)); }
        const pressed = !isOnFloor(p.z) || near < 60;
        if (this.pursuitT > 35 && heat < 3 && !this.locked && pressed) { this.set(heat + 1, 'More patrols'); }
        else if (this.pursuitT > 55 && heat === 3 && !this.locked && pressed) { this.set(4, 'More patrols'); }
        // roadblocks: one standing at a time at heat 3, two from heat 4
        this.blockCool -= dt;
        const blocks = this.units.filter((u) => u.st === 'block').length;
        if (heat >= 3 && this.blockCool <= 0 && blocks < 2 && this.units.length <= (heat >= 4 ? 5 : 4)) this.blockCool = this.tryRoadblock() ? (heat >= 4 ? 14 : 22) : 2;
      } else {
        this.unseenT += dt;
        // units are still responding: hold the pursuit until someone has eyes on you (or 14 s pass)
        if (this.unseenT > 3 && (this.everSeen || this.sinceRaise > 14)) {
          if (state.heatPhase !== 'search') { state.heatPhase = 'search'; for (const u of this.units) if (u.st === 'pursue') u.st = 'search'; }
          // first-time fair: at heat ≤ 2, six unseen seconds on the open Floor (or a little more in town) lose them
          const need = heat <= 2 ? (isOnFloor(p.z) ? 6 : 5 + 2 * heat) : 4 + 3 * heat;
          // lying low works: parked and unseen, they give up half as fast again
          if (heat > this.floor) this.searchT += dt * (sp < 1 ? 1.5 : 1);
          state.searchProgress = Math.min(1, this.searchT / need);
          if (this.searchT >= need && !this.locked) {
            this.set(this.floor);
            if (this.floor === 0) {
              // the end of the chase is a beat of its own
              bus.emit({ type: 'toast', text: 'Lost them' });
            }
          }
        }
      }
      // keep the right number of units on the board
      const want = UNITS_FOR_HEAT[heat];
      const active = this.units.filter((u) => u.st !== 'retired' && u.st !== 'leave' && u.st !== 'block').length;
      if (active < want && this.spawnCool <= 0 && this.units.length < 8) { this.spawnUnit(active % 3); this.spawnCool = 2.5; }
    } else {
      state.heatPhase = 'calm';
      state.searchProgress = 0;
      for (const u of this.units) if (u.st === 'pursue' || u.st === 'search' || u.st === 'block') u.st = 'leave';
      // the Authority is always about: two beat patrols in the city
      const cruisers = this.units.filter((u) => u.st === 'cruise').length;
      if (p.z < 30 && cruisers < 2 && this.spawnCool <= 0) { this.spawnCruiser(); this.spawnCool = 4; }
      // speeding past one of them
      if (sp > 31 && !isOnFloor(p.z) && this.units.some((u) => u.st === 'cruise' && u.sees && Math.hypot(u.v.body.translation().x - p.x, u.v.body.translation().z - p.z) < 75)) this.raise(1, 'Reported · speeding');
    }
    // despawn: leaving units out of sight, retired units far away, anything very far
    for (const u of [...this.units]) {
      const t = u.v.body.translation();
      const d = Math.hypot(t.x - p.x, t.z - p.z);
      if ((u.st === 'cruise' && d > 380) || (u.stuckCount >= 3 && !u.sees && d > 40) || (u.st === 'leave' && (d > 110 || !u.sees) && u.lifeT > 2) || (u.st === 'retired' && d > 160) || d > 520 || t.y < -40) this.removeUnit(u);
    }

    // impound (fair version): fully stopped for 4 s with a patrol within ~4 m of you, and only at heat ≥ 2
    let pinned = false;
    if (heat >= 1 && sp < 2 && this.sinceRaise > 8 && !this.g.onfoot?.active) {
      let near5 = 0, near8 = 0;
      for (const u of this.units) {
        if (u.st !== 'pursue' || !u.sees) continue;
        const t = u.v.body.translation();
        const d = Math.hypot(t.x - p.x, t.z - p.z);
        if (d < 5.5) near5++;
        if (d < 9.5) near8++;
      }
      // one car close enough to open your door is enough (a lone patrol used to sit 8 m off for ever)
      pinned = near5 >= 1 || near8 >= 1;
    }
    // boxed in and barely moving (being shunted about still counts); a moment of free rolling doesn't wipe the count
    this.impoundT = pinned ? this.impoundT + dt : Math.max(0, this.impoundT - dt * 2);
    if (this.impoundT > (heat >= 4 ? 3 : 4)) this.impound();

    state.pursuers = this.units.filter((u) => u.st === 'pursue' || u.st === 'search').length;
    { const bl = this.units.filter((u) => u.st === 'block'); state.roadblocks = bl.length ? bl.map((u) => { const t = u.v.body.translation(); return { x: t.x, z: t.z }; }) : []; }
    state.pursuerPos = this.units.filter((u) => u.st === 'pursue' || u.st === 'search' || u.st === 'spun').map((u) => { const t = u.v.body.translation(); return { x: t.x, z: t.z }; });

    // visuals: sync meshes, spin beacons
    for (const u of this.units) {
      const t = u.v.body.translation(), r = u.v.body.rotation();
      u.mesh.group.position.set(t.x, t.y, t.z);
      u.mesh.group.quaternion.set(r.x, r.y, r.z, r.w);
      for (let i = 0; i < 4; i++) {
        const w = u.mesh.wheels[i];
        const susp = u.v.ctrl.wheelSuspensionLength(i) ?? u.v.rest;
        w.position.y = u.v.wheelPos[i].y - susp;
        w.rotation.y = i < 2 ? u.v.steer : 0;
        w.children[0].rotation.z = -u.v.wheelSpin[i];
      }
      groundShadow(u.v, u.mesh);
      u.mesh.setBrake(u.last && u.last.brake > 0.3 ? 1 : 0);
      const on = u.st === 'pursue' || u.st === 'search' || u.st === 'spun' || u.st === 'block';
      u.mesh.beacon?.set(on);
      if (u.mesh.beacon && on) u.mesh.beacon.spin.rotation.y = elapsed * 7.5 + u.id;
    }
  }

  impound() {
    this.impoundT = 0;
    const fine = Math.max(100, Math.round(state.cash * 0.1));
    state.cash = Math.max(0, state.cash - fine);
    for (const u of [...this.units]) this.removeUnit(u);
    this.floor = 0; this.locked = false;
    this.set(0);
    bus.emit({ type: 'impound', fine });
    this.g.missions.onImpound();
  }

  debug() {
    return { heat: state.heat, phase: state.heatPhase, search: state.searchProgress, units: this.units.map((u) => { const t = u.v.body.translation(); return { id: u.id, st: u.st, sees: u.sees, spins: u.spins, x: +t.x.toFixed(1), z: +t.z.toFixed(1), kmh: Math.round(u.v.speed * 3.6), wp: u.wp >= 0 ? [NODES[u.wp].x, NODES[u.wp].z] : null, yaw: Math.round(u.v.yaw * 57.3), inp: u.last, rev: +u.reverseT.toFixed(1) }; }) };
  }
}
