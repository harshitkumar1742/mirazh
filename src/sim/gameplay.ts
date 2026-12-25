import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Rapier } from '../physics/physics';
import type { Input } from '../core/input';
import { state, bus } from '../core/state';
import { Vehicle, groundShadow, type DriveInput } from './vehicle';
import { OnFoot } from './onfoot';
import type { TrafficCar } from './traffic';
const PARKED: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
import { P } from '../core/palette';
import { buildVehicleMesh, setCarLamps, type CarMesh, type VehicleKind } from '../world/carMesh';
import { Traffic } from './traffic';
import { Heat } from './heat';
import { MissionRunner } from './missions';
import { districtName, costField, NODES, nearestNode, isOnFloor } from './roads';
import { MissionProps, dressChairman, dressCortege } from './props';
import { Sparks } from './fx';
import { POOLS, seabedHeight } from '../world/terrain';
import { RAMPS } from '../world/city';
import { Juice } from './juice';
import { SeaMarks } from './seamarks';
import { Peds } from './peds';
import { Activities } from './activities';
import { Quarry } from './quarry';
import './sfx';

/** F works below ~15 km/h */
const TAKE_SPEED = 4.2;
/** F reaches at most this far, body to body */
const TAKE_RANGE = 6;

export interface GameplayDeps {
  RAPIER: Rapier;
  world: RAPIER.World;
  scene: THREE.Scene;
  input: Input;
  car: Vehicle;
  mesh: CarMesh;
  /** the scene camera (the on-foot rig drives it while walking) */
  camera: THREE.PerspectiveCamera;
  /** called when the player changes car; main.ts swaps its references */
  onSwap: (car: Vehicle, mesh: CarMesh) => void;
  setTod: (t: number) => void;
  /** camera nudge (single impact frame, art direction §2.5) */
  kick: (amount: number) => void;
}

/**
 * Gameplay orchestrator: owns the player car reference, traffic, Harbour Authority pursuit,
 * missions, car swap. main.ts calls fixedStep() inside the physics loop and update() per frame.
 */
export class Gameplay {
  car: Vehicle;
  mesh: CarMesh;
  traffic: Traffic;
  heat: Heat;
  missions: MissionRunner;
  props: MissionProps;
  private lastV = new THREE.Vector3();
  private impactCooldown = 0;
  private swapCooldown = 0;
  private lastDistrict = '';
  private dbgNoShadow = false;
  private warmGroup: THREE.Group | null = null;
  knockable = new Set<number>();
  private knocked = new Map<number, number>();
  sparks: Sparks;
  onfoot!: OnFoot;
  juice!: Juice;
  seaMarks!: SeaMarks;
  peds!: Peds;
  activities!: Activities;
  quarry!: Quarry;
  private headlight: THREE.SpotLight;
  private prevV = new THREE.Vector3();
  private roll = 0;
  private pitch = 0;
  private inPool = false;
  /** authored camera cut (main.ts reads it each frame); null = chase camera */
  camOverride: { pos: THREE.Vector3; look: THREE.Vector3 } | null = null;
  /** set by main.ts: salt plume emitter for non-player cars on the Floor */
  emitPlume: ((x: number, y: number, z: number, vx: number, vy: number, vz: number) => void) | null = null;
  private plumeAcc = new WeakMap<object, number>();
  private auto: { x: number; z: number; cruise: number; field: Float64Array; wp: number; stuck: number; rev: number } | null = null;

  constructor(public d: GameplayDeps) {
    this.car = d.car;
    this.mesh = d.mesh;
    this.props = new MissionProps(d.RAPIER, d.world, d.scene);
    this.traffic = new Traffic(d.RAPIER, d.world, d.scene);
    this.heat = new Heat(this, d.RAPIER, d.world, d.scene);
    this.quarry = new Quarry(this, d.RAPIER, d.world, d.scene);
    this.activities = new Activities(this, d.scene);
    this.missions = new MissionRunner(this);
    this.sparks = new Sparks(d.scene);
    this.onfoot = new OnFoot(this, d.RAPIER, d.world, d.scene, d.camera);
    this.juice = new Juice(this);
    this.seaMarks = new SeaMarks(d.RAPIER, d.world, d.scene);
    this.peds = new Peds(this);
    this.onfoot.onTalkDone = (id) => this.missions.onTalkDone(id);
    // shader warm-up (see MissionProps.warm): one of every vehicle, beacons lit, dressing on
    this.warmGroup = new THREE.Group();
    this.warmGroup.position.y = -400;
    { const m = buildVehicleMesh('van', P.salt, { authority: true }); m.group.position.x = -8; m.beacon?.set(true); this.warmGroup.add(m.group); } // M4's works van
    (['sedan', 'estate', 'van', 'trike', 'patrol', 'ceremonial'] as VehicleKind[]).forEach((k, i) => {
      const m = buildVehicleMesh(k, 0xffffff);
      m.group.position.x = i * 7;
      m.beacon?.set(true);
      if (k === 'ceremonial') dressChairman(m.group);
      if (k === 'sedan') dressCortege(m.group);
      this.warmGroup!.add(m.group);
    });
    d.scene.add(this.warmGroup);
    // small street furniture (benches, bins, bollards, thin poles) becomes knock-over sensors: the car
    // goes through with a jolt instead of wedging on them. Pillars and walls stay solid.
    d.world.forEachCollider((c) => {
      const b = c.parent();
      if (!b || !b.isFixed() || c.isSensor() || c.shapeType() !== d.RAPIER.ShapeType.Cuboid) return;
      const h = c.halfExtents();
      if (!h) return;
      const wide = Math.max(h.x, h.z), narrow = Math.min(h.x, h.z);
      // small things: benches, bins, bollards, crates, buoys, beached rowboats; thin poles
      if ((h.y < 1.4 && wide < 2.6 && narrow < 1.3) || (wide <= 0.32 && h.y < 4.5)) { c.setSensor(true); this.knockable.add(c.handle); }
    });
    this.props.warm();
    // the player's headlights: one spot, always in the scene (intensity 0 by day) so no shader recompiles
    this.headlight = new THREE.SpotLight(0xffe9c8, 0, 70, 0.48, 0.55, 1.4);
    this.headlight.castShadow = false;
    d.scene.add(this.headlight, this.headlight.target);

    // debug surface for the drive test and player-review agents
    (window as any).__sim = {
      vehicle: () => {
        const c = this.car, r = c.body.rotation(), t = c.body.translation(), v = c.body.linvel();
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w));
        const av = c.body.angvel(), inp = this.d.input;
        return { x: t.x, y: t.y, z: t.z, vx: v.x, vy: v.y, vz: v.z, speed: c.speed, lat: c.lat, yaw: c.yaw, upY: up.y, grounded: c.grounded, slip: c.slip, kind: c.kind, steer: c.steer, avY: av.y, power: c.power, inp: [inp.throttle, inp.brake, inp.steer, inp.handbrake ? 1 : 0] };
      },
      spawn: (kind: VehicleKind) => this.spawnPlayerCar(kind),
      simTime: () => this.simTime,
      /** first static hit between two points at height y (null = clear) */
      rayClear: (ax: number, az: number, bx: number, bz: number, y: number) => {
        const dx = bx - ax, dz = bz - az, d = Math.hypot(dx, dz);
        const hit = this.d.world.castRay(new this.d.RAPIER.Ray({ x: ax, y, z: az }, { x: dx / d, y: 0, z: dz / d }), d, true, this.d.RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | this.d.RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC);
        return hit ? hit.timeOfImpact : null;
      },
      /** static cuboid colliders near a point (tests: wedge checks against street furniture) */
      staticNear: (x: number, z: number, r: number) => {
        const out: { x: number; y: number; z: number; hx: number; hy: number; hz: number; sensor: boolean }[] = [];
        this.d.world.forEachCollider((c) => {
          const b = c.parent();
          if (!b || !b.isFixed() || c.shapeType() !== this.d.RAPIER.ShapeType.Cuboid) return;
          const t = c.translation(), h = c.halfExtents()!;
          if (Math.hypot(t.x - x, t.z - z) < r) out.push({ x: t.x, y: t.y, z: t.z, hx: h.x, hy: h.y, hz: h.z, sensor: c.isSensor() });
        });
        return out;
      },
      /** every collider (any shape, any body type) whose origin is near a point: debugging "what am I stuck on" */
      collidersNear: (x: number, z: number, r: number) => {
        const out: { x: number; y: number; z: number; shape: number; body: string; sensor: boolean; knock: boolean }[] = [];
        this.d.world.forEachCollider((c) => {
          const t = c.translation();
          if (Math.hypot(t.x - x, t.z - z) > r) return;
          const b = c.parent();
          out.push({ x: +t.x.toFixed(2), y: +t.y.toFixed(2), z: +t.z.toFixed(2), shape: c.shapeType(), body: !b ? '-' : b.isFixed() ? 'fixed' : b.isKinematic() ? 'kinematic' : 'dynamic', sensor: c.isSensor(), knock: this.knockable.has(c.handle) });
        });
        return out;
      },
      markDone: (id: string) => this.missions.markDone(id),
      marks: () => this.seaMarks.debug(),
      peds: () => this.peds.debug(),
      activities: () => this.activities.debug(),
      quarry: () => { const q = this.quarry, t = q.pos(); return { active: q.active, hits: q.hits, stopped: q.stopped, escaped: q.escaped, x: t?.x, z: t?.z, kmh: q.v ? q.v.speed * 3.6 : 0, vx: q.v?.body.linvel().x ?? 0, vz: q.v?.body.linvel().z ?? 0 }; },
      health: (h?: number) => { if (h != null) this.juice.setHealth(h); return this.juice.health; },
      dbgShadow: (on: boolean) => { this.mesh.shadow.material = on ? this.mesh.shadow.material : this.mesh.shadow.material; this.mesh.shadow.visible = on; this.dbgNoShadow = !on; },
      foot: () => { const p = this.onfoot.pos(); return { active: this.onfoot.active, x: p.x, y: p.y, z: p.z, talk: this.onfoot.talk ? this.onfoot.talk.npc.id + ':' + this.onfoot.talk.i : null, camYaw: this.onfoot.cam.yaw, speak: state.speakTarget, passenger: state.passenger }; },
      cam: () => !!this.camOverride,
      auto: () => (this.auto ? { wp: this.auto.wp >= 0 ? [NODES[this.auto.wp].x, NODES[this.auto.wp].z] : null, ov: this.d.input.override } : null),
      mission: (id: string) => this.missions.start(id),
      skip: () => this.missions.skip(),
      heat: (n: number) => this.heat.set(n),
      state: () => JSON.parse(JSON.stringify(state)),
      traffic: () => this.traffic.debug(),
      patrols: () => this.heat.debug(),
      /** scripted driving for tests/reviewers: follow the road graph to (x, z) at a cruise speed (m/s); null stops */
      autopilot: (x: number | null, z?: number, cruise = 22) => {
        if (x == null) { this.auto = null; this.d.input.override = null; return; }
        if (this.auto && this.auto.x === x && this.auto.z === z) { this.auto.cruise = cruise; return; } // same target: keep the route
        // new target: keep the current waypoint so a moving target doesn't send the car back to the last junction
        this.auto = { x, z: z!, cruise, field: costField(x, z!), wp: this.auto ? this.auto.wp : -1, stuck: this.auto?.stuck ?? 0, rev: this.auto?.rev ?? 0 };
      },
      lineup: () => {
        const kinds: VehicleKind[] = ['sedan', 'estate', 'van', 'trike', 'patrol', 'ceremonial'];
        const paints = [0xf1ece1, 0x9cc5b3, 0xe8a77c, 0x1f4fa3, 0xf1ece1, 0x1b1d1f];
        kinds.forEach((k, i) => this.traffic.spawnParked(k, paints[i], 136 - Math.floor(i / 3) * 9, -19 + (i % 3) * 5, i % 2 ? Math.PI * 0.8 : Math.PI * 0.2, 'lineup'));
        this.spawnPlayerCar('sedan', 0xe6b81c, { x: 150, y: 0.6, z: -14, yaw: Math.PI });
      },
    };
  }

  /** Inside the 60 Hz physics loop, after the player car has stepped and before world.step(). */
  /** physics time (s), for frame-rate-independent tests */
  simTime = 0;
  fixedStep(dt: number) {
    this.simTime += dt;
    this.traffic.fixedStep(dt, this);
    this.heat.fixedStep(dt);
    this.quarry.fixedStep(dt);
  }

  /** After world.step(): collisions are resolved, read contacts. */
  private lastGood = new THREE.Vector3(4, 1, -70);
  postPhysics(dt: number) {
    // safety net: a physics blow-up (NaN) must never black the screen; put the car back where it was fine
    const tt = this.car.body.translation();
    if (!Number.isFinite(tt.x + tt.y + tt.z)) { this.car.reset(this.lastGood.clone().setY(this.lastGood.y + 1), Number.isFinite(this.car.yaw) ? this.car.yaw : 0); this.lastV.set(0, 0, 0); return; }
    // fell out of the world (under a ramp, through a gap): back onto the nearest ramp foot, facing the city
    const floorY = tt.z > 24 ? seabedHeight(tt.x, tt.z) : 0;
    if (tt.y < floorY - 15) { // true falls only (out of the world); walls bounce, they don't teleport
      const r = RAMPS.reduce((a, b) => (Math.abs(b.x - tt.x) < Math.abs(a.x - tt.x) ? b : a));
      this.car.reset(new THREE.Vector3(r.x, seabedHeight(r.x, 90) + 1, 90), Math.PI / 2);
      this.lastV.set(0, 0, 0);
      return;
    }
    if (this.car.grounded >= 2) this.lastGood.set(tt.x, tt.y, tt.z);
    // impacts from the player's velocity change (works for walls, traffic, patrols alike)
    const lv = this.car.body.linvel();
    const v = new THREE.Vector3(lv.x, lv.y * 0.3, lv.z);
    const dv = v.distanceTo(this.lastV);
    const before = this.lastV.clone();
    this.lastV.copy(v);
    this.impactCooldown -= dt;
    if (dv > 4.5 && this.impactCooldown <= 0) {
      const strength = THREE.MathUtils.clamp((dv - 4.5) / 14, 0.05, 1);
      bus.emit({ type: 'impact', strength });
      this.d.kick(0.2 + strength * 0.8);
      this.heat.witness(strength);
      this.juice.damage(strength);
      this.impactCooldown = 0.25;
      this.collisionLife(before, new THREE.Vector3(lv.x, 0, lv.z), strength);
    } else this.wallSlide(before);
    this.knockProps();
    this.traffic.handleContacts(this);
    this.heat.handleContacts();
    this.quarry.postPhysics();
    // a hard landing off a kicker or the pier: one frame of camera, nothing more (art direction §2.5)
    if (this.car.landing > 5) { this.d.kick(Math.min(0.9, this.car.landing * 0.07)); bus.emit({ type: 'impact', strength: Math.min(0.5, this.car.landing * 0.035) }); }
    this.car.landing = 0;
  }

  update(dt: number, elapsed: number) {
    const inp = this.d.input;
    if (this.warmGroup) { this.d.scene.remove(this.warmGroup); this.warmGroup = null; this.props.warmDone(); }
    // car swap: F next to a parked / traffic car (§2.6, simplified: no on-foot)
    this.swapCooldown -= dt;
    if (!this.onfoot.active && inp.hit('KeyF') && this.swapCooldown <= 0) this.trySwap();
    this.onfoot.update(dt);
    if (inp.hit('F9') || inp.hit('BracketRight')) this.missions.skip();
    if (inp.hit('Digit0')) this.missions.start('m0');
    if (inp.hit('Digit1')) this.missions.start('m1');
    if (inp.hit('Digit2')) this.missions.start('m2');
    if (inp.hit('Digit4')) this.missions.start('m4');
    if (inp.hit('KeyH') && inp.override == null) this.heat.set(Math.min(5, state.heat + 1)); // debug: raise heat

    if (this.auto) this.autopilot();
    this.traffic.update(dt, this);
    this.heat.update(dt, elapsed);
    this.missions.update(dt);
    this.activities.update(dt);
    this.quarry.update(elapsed);
    this.juice.update(dt);
    this.peds.update(dt);
    this.props.update(dt, elapsed);
    this.otherPlumes(dt);
    { const pt = this.car.body.translation(); this.props.stepAside(pt.x, pt.z, dt); this.props.markerProximity(state.player.x, state.player.z); }
    this.antiWedge(dt);
    this.returnHint();

    // shared state, every frame (on foot: the walker is the player)
    const foot = this.onfoot.active;
    const t = foot ? this.onfoot.pos() : this.car.body.translation();
    state.player.x = t.x; state.player.y = t.y; state.player.z = t.z;
    state.kmh = foot ? this.onfoot.speed * 3.6 : Math.abs(this.car.speed) * 3.6;
    state.heading = foot ? this.onfoot.heading : this.car.yaw;
    state.vehicle = foot ? undefined : this.car.kind;
    state.airTime = !foot && this.car.airTime > 0.2 ? this.car.airTime : 0;
    const tag = this.missions.takeTag();
    const takeable = foot ? this.traffic.nearestTakeable(t.x, t.z, 2.6, tag, this.onfoot.heading)
      : Math.abs(this.car.speed) < TAKE_SPEED ? this.traffic.nearestTakeable(t.x, t.z, TAKE_RANGE, tag, this.car.yaw) : null;
    state.canTake = !!takeable;
    state.takeKey = foot ? 'E' : 'F';
    { // first-minute facts for the UI's key hints
      const tu = state.tutorial ?? (state.tutorial = { moved: false, enteredCar: false, drove50m: false });
      if (foot) { this.walked += this.onfoot.speed * dt; if (Math.abs(this.walked) > 1.5) tu.moved = true; this.wasFoot = true; }
      else { if (this.wasFoot) tu.enteredCar = true; this.driven += Math.abs(this.car.speed) * dt; if (this.driven > 3) tu.moved = true; if (this.driven > 50) tu.drove50m = true; }
    }
    this.seaMarks.update(dt, t.x, t.y, t.z, elapsed);
    state.takeLabel = takeable && tag && takeable.tag === tag ? this.missions.takeLabel() : undefined;
    const onFloorNow = t.z > 0 && t.y < -2;
    const dn = onFloorNow ? { name: 'The Floor', subtitle: 'Seabed · formerly 11 fathoms' } : districtName(t.x, t.z);
    if (dn.name !== this.lastDistrict) {
      if (this.lastDistrict) bus.emit({ type: 'district:enter', name: dn.name, subtitle: dn.subtitle });
      this.lastDistrict = dn.name;
      state.district = dn.name;
    }

    // brake lights on the player's car
    const braking = inp.brake > 0 && this.car.speed > 1;
    const lampK = THREE.MathUtils.smoothstep(state.tod, 0.7, 0.82); // full from 0.8, and through the night (tod 1–1.25)
    setCarLamps(lampK);
    this.mesh.setBrake(braking ? 1 : inp.handbrake && Math.abs(this.car.speed) > 2 ? 0.6 : 0);
    groundShadow(this.car, this.mesh);
    if (this.dbgNoShadow) this.mesh.shadow.visible = false;
    this.sparks.update(dt);
    this.tickBroken(dt);
    this.bodyMotion(dt);
    const dusk = THREE.MathUtils.smoothstep(state.tod, 0.7, 0.82);
    this.headlight.intensity = dusk * 260;
    // (never toggle .visible: changing the light count recompiles every material)
    if (dusk > 0.01) {
      this.mesh.group.updateMatrixWorld();
      this.headlight.position.copy(this.mesh.group.localToWorld(new THREE.Vector3(2.3, 0.75, 0)));
      this.headlight.target.position.copy(this.mesh.group.localToWorld(new THREE.Vector3(24, -1.5, 0)));
    }
    this.brine(dt);
  }

  /** driving through street furniture: a jolt, some speed lost, dust and sparks, heat if seen */
  private knockProps() {
    const now = this.simTime;
    this.d.world.intersectionPairsWith(this.car.chassis, (c) => {
      if (!this.knockable.has(c.handle)) return;
      if ((this.knocked.get(c.handle) ?? -9) > now - 3) return;
      this.knocked.set(c.handle, now);
      const lv = this.car.body.linvel();
      const sp = Math.hypot(lv.x, lv.z);
      if (sp < 3) return;
      const strength = Math.min(0.6, sp / 45);
      this.car.body.setLinvel({ x: lv.x * 0.86, y: lv.y, z: lv.z * 0.86 }, true);
      bus.emit({ type: 'impact', strength });
      this.d.kick(0.15 + strength * 0.4);
      const p = c.translation();
      this.sparks.burst(p.x, p.y + 0.5, p.z, lv.x / sp, lv.z / sp, 8 + Math.round(strength * 20), 3 + strength * 6);
      if (this.emitPlume) for (let i = 0; i < 6; i++) this.emitPlume(p.x + (Math.random() - 0.5), p.y, p.z + (Math.random() - 0.5), lv.x * 0.15 + (Math.random() - 0.5) * 3, 1 + Math.random() * 2, lv.z * 0.15 + (Math.random() - 0.5) * 3);
      this.heat.witness(strength + 0.2);
    });
  }

  private walked = 0;
  private driven = 0;
  private wasFoot = false;
  private wedgeT = 0;
  /** throttle held, not moving, touching the world for 1 s: nudge the car back out (veteran review) */
  private hungT = 0;
  private freeAt: { p: THREE.Vector3; yaw: number } | null = null;
  private antiWedge(dt: number) {
    const inp = this.d.input;
    if (this.onfoot.active) { this.wedgeT = this.hungT = 0; return; }
    const t = this.car.body.translation();
    // remember the last place it was rolling freely (the rescue point)
    if (this.car.grounded >= 3 && Math.abs(this.car.speed) > 5) { if (!this.freeAt) this.freeAt = { p: new THREE.Vector3(), yaw: 0 }; this.freeAt.p.set(t.x, t.y, t.z); this.freeAt.yaw = this.car.yaw; }
    const trying = inp.throttle > 0.5 || inp.brake > 0.5;
    const still = Math.abs(this.car.speed) < 0.55 && Math.hypot(this.car.body.linvel().x, this.car.body.linvel().z) < 0.8;
    const pushing = trying && still && this.car.grounded >= 2;
    let touching = false;
    if (pushing) this.d.world.contactPairsWith(this.car.chassis, (c) => { if (!c.isSensor()) touching = true; }); // walls, parked cars, anything
    this.wedgeT = pushing && touching ? this.wedgeT + dt : 0;
    if (this.wedgeT > 1) {
      this.wedgeT = 0;
      const yaw = this.car.yaw, dir = inp.throttle > 0.5 ? -1 : 1;
      const m = this.car.mass;
      this.car.body.applyImpulse({ x: Math.cos(yaw) * dir * m * 3, y: 0, z: -Math.sin(yaw) * dir * m * 3 }, true); // a shove back, no hop
      this.car.body.setAngvel({ x: 0, y: (Math.random() < 0.5 ? -1 : 1) * 0.8, z: 0 }, true);
    }
    // hung up: asking to move, going nowhere, for 3 s whatever the wheels are doing (beached on a kerb, a planter,
    // a hull; or pinned so the shove above can't free it). Put it back where it last rolled freely.
    this.hungT = trying && still && this.car.airTime < 0.3 && state.heat === 0 ? this.hungT + dt : Math.max(0, this.hungT - dt * 2);
    if (this.hungT > 3) {
      this.hungT = 0; this.wedgeT = 0;
      if (this.freeAt && this.freeAt.p.distanceTo(new THREE.Vector3(t.x, t.y, t.z)) < 60) this.car.reset(this.freeAt.p.clone().setY(this.freeAt.p.y + 0.4), this.freeAt.yaw);
      else this.car.reset();
      this.lastV.set(0, 0, 0);
    }
  }

  /** free roam: the compass points at whoever is waiting for you, or (out on the Floor) the nearest ramp home */
  private returnHint() {
    const t = this.car.body.translation();
    if (state.missionId || this.activities.active || this.missions.meeting || state.objective?.id.endsWith(':pre')) { state.lead = null; return; } // a handoff owns the objective
    // a failed job waits on R: say so where the objective is read (it used to fall through to "Ramp to the city")
    const retry = this.missions.retryTitle;
    if (retry) { state.lead = null; if (state.objective?.id !== 'retry') state.objective = { id: 'retry', title: `Press R to retry "${retry}"`, hint: 'You were stopped · the job starts again', x: t.x, z: t.z, kind: 'reach' } as unknown as typeof state.objective; return; }
    if (state.objective?.id === 'retry') state.objective = null;
    const lead = this.missions.lead();
    state.lead = lead ? { npc: lead.npc, name: lead.name, x: lead.x, z: lead.z } : null;
    if (lead) {
      this.props.showPip({ x: lead.x, y: lead.y + 2.45, z: lead.z });
      if (state.objective?.id !== 'lead:' + lead.npc) { state.objective = { id: 'lead:' + lead.npc, title: `Speak to ${lead.name}`, x: lead.x, z: lead.z, kind: 'lead' }; this.missions.routeTo(lead.x, lead.z); }
      return;
    }
    if (state.objective?.id.startsWith('lead:')) { this.props.showPip(null); state.objective = null; state.paceNote = null; this.missions.routeTo(null); }
    if (t.z > 30) {
      const r = RAMPS.reduce((a, b) => (Math.hypot(b.x - t.x, 40 - t.z) < Math.hypot(a.x - t.x, 40 - t.z) ? b : a));
      if (state.objective?.id !== 'return' || state.objective.x !== r.x) state.objective = { id: 'return', title: 'Ramp to the city', x: r.x, z: 30, icon: 'pier', kind: 'return' };
    } else if (state.objective?.id === 'return' && t.z < 10) state.objective = null;
  }

  /** the car that won't start (M0): bonnet up, steam, hazards */
  brokenCar: Vehicle | null = null;
  private broken: { mesh: CarMesh; hazard: THREE.MeshStandardMaterial; t: number } | null = null;
  breakCar() {
    const mesh = this.mesh;
    this.brokenCar = this.car;
    // bonnet up: a paint-coloured panel hinged at the windscreen
    const bonnet = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.04, 1.55).translate(0.58, 0, 0), new THREE.MeshStandardMaterial({ color: mesh.paintMat.color, roughness: 0.5 }));
    bonnet.position.set(0.95, 0.9, 0); bonnet.rotation.z = 0.9; bonnet.castShadow = true;
    // hazard blinkers: four amber lamps on their own material
    const hazard = new THREE.MeshStandardMaterial({ color: P.sodium, emissive: P.sodium, emissiveIntensity: 0, roughness: 0.3 });
    const g = new THREE.Group(); g.name = 'broken';
    g.add(bonnet);
    for (const [x, z] of [[2.28, 0.62], [2.28, -0.62], [-2.26, 0.7], [-2.26, -0.7]]) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.07, 0.14), hazard);
      l.position.set(x, x > 0 ? 0.47 : 0.58, z);
      g.add(l);
    }
    mesh.group.add(g);
    this.broken = { mesh, hazard, t: 0 };
    if (!this.onfoot.active) this.onfoot.exitCar(true);
  }
  private tickBroken(dt: number) {
    const b = this.broken;
    if (!b) return;
    b.t += dt;
    b.hazard.emissiveIntensity = Math.sin(b.t * Math.PI * 1.7) > 0 ? 3 : 0;
    // a wisp of steam from under the bonnet
    if (this.emitPlume && Math.random() < dt * 5 && b.mesh.group.parent) {
      b.mesh.group.updateMatrixWorld();
      const p = b.mesh.group.localToWorld(new THREE.Vector3(1.4, 0.95, 0));
      this.emitPlume(p.x + (Math.random() - 0.5) * 0.3, p.y, p.z + (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.4, 0.9 + Math.random() * 0.6, (Math.random() - 0.5) * 0.4);
    }
    if (!b.mesh.group.parent) this.broken = null;
  }

  /** visual body roll/pitch from the car's accelerations (the suspension the physics hides) */
  private bodyMotion(dt: number) {
    if (dt <= 0) return;
    const lv = this.car.body.linvel();
    const v = new THREE.Vector3(lv.x, 0, lv.z);
    const a = v.clone().sub(this.prevV).divideScalar(dt);
    this.prevV.copy(v);
    if (a.length() > 60) return; // teleports, resets
    const yaw = this.car.yaw;
    const fx = Math.cos(yaw), fz = -Math.sin(yaw);
    const along = a.x * fx + a.z * fz, lat = a.x * Math.sin(yaw) + a.z * Math.cos(yaw);
    const grounded = this.car.grounded >= 2;
    const tr = grounded ? THREE.MathUtils.clamp(-lat * 0.0045, -0.055, 0.055) : 0;
    const tp = grounded ? THREE.MathUtils.clamp(along * 0.004, -0.045, 0.035) : 0;
    const k = 1 - Math.exp(-dt * 7);
    this.roll += (tr - this.roll) * k;
    this.pitch += (tp - this.pitch) * k;
    this.mesh.group.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(this.roll, 0, this.pitch)));
  }

  /** brine pools: a splash on entry, puffs while wading, and drag */
  private brine(dt: number) {
    const t = this.car.body.translation();
    if (t.z < 30) { this.inPool = false; return; }
    const pool = POOLS.find((p) => Math.hypot(t.x - p.x, t.z - p.z) < p.r * 1.05);
    const wet = !!pool && this.car.grounded >= 2;
    const lv = this.car.body.linvel();
    const sp = Math.hypot(lv.x, lv.z);
    if (wet) {
      const drag = Math.exp(-dt * 0.45);
      this.car.body.setLinvel({ x: lv.x * drag, y: lv.y, z: lv.z * drag }, true);
      if (this.emitPlume && sp > 4) {
        const n = Math.random() < dt * (4 + sp * 0.6) ? 2 : 0;
        for (let i = 0; i < n; i++) this.emitPlume(t.x + (Math.random() - 0.5) * 2.5, t.y, t.z + (Math.random() - 0.5) * 2.5, (Math.random() - 0.5) * 5, 2 + Math.random() * 2.5, (Math.random() - 0.5) * 5);
      }
      if (!this.inPool && sp > 6) {
        bus.emit({ type: 'impact', strength: Math.min(0.5, sp / 60) });
        if (this.emitPlume) for (let i = 0; i < 18; i++) this.emitPlume(t.x + (Math.random() - 0.5) * 3, t.y, t.z + (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 8 + lv.x * 0.2, 2.5 + Math.random() * 3.5, (Math.random() - 0.5) * 8 + lv.z * 0.2);
      }
    }
    this.inPool = wet;
  }

  /**
   * Scraping along a wall (sea wall, a hull, a building face) at a shallow angle: the solver's friction and the
   * car's own grip (nose still pointing into the wall) used to grind it to a stop. While the chassis touches
   * something fixed at under ~40°, keep the speed along the wall and swing the nose parallel to it.
   * Square hits are left alone (collisionLife and the solver deal with those).
   */
  /** tests can switch the wall-slide assist off to compare */
  wallSlideOn = true;
  private wallSlide(before: THREE.Vector3) {
    if (!this.wallSlideOn) return;
    const b = new THREE.Vector3(before.x, 0, before.z);
    const sp0 = b.length();
    if (sp0 < 5 || this.car.grounded < 2) return;
    // the fixed contact whose (horizontal) normal most opposes the way we were going
    let n: THREE.Vector3 | null = null, worst = -0.02;
    const chassis = this.car.chassis;
    this.d.world.contactPairsWith(chassis, (c) => {
      const pb = c.parent();
      if (!pb || !pb.isFixed() || c.isSensor()) return;
      this.d.world.contactPair(chassis, c, (m) => {
        if (m.numContacts() === 0) return;
        const mn = m.normal();
        if (Math.abs(mn.y) > 0.5) return; // the ground, a kerb top, a ramp
        const h = new THREE.Vector3(mn.x, 0, mn.z).normalize();
        let dot = h.dot(b) / sp0;
        if (dot > 0) { h.negate(); dot = -dot; } // away from the wall, whichever collider came first
        if (dot < worst) { worst = dot; n = h; }
      });
    });
    if (!n) return;
    const nn = n as THREE.Vector3;
    const headOn = -worst;
    if (headOn > 0.65) return;
    const into = headOn * sp0;
    const tangent = b.clone().addScaledVector(nn, into); // what was already going along the wall
    const want = tangent.length() * 0.992;
    const lv = this.car.body.linvel();
    const cur = new THREE.Vector3(lv.x, 0, lv.z);
    const along = cur.dot(tangent) / (tangent.length() || 1);
    if (along < want) {
      const out = tangent.clone().setLength(want).addScaledVector(nn, 0.3); // a breath off the wall
      this.car.body.setLinvel({ x: out.x, y: lv.y, z: out.z }, true);
      this.lastV.set(out.x, lv.y * 0.3, out.z);
    }
    // nose into the wall: bring it round to parallel (steering away from the wall is the player's to do)
    const yaw = this.car.yaw, fx = Math.cos(yaw), fz = -Math.sin(yaw);
    if (fx * nn.x + fz * nn.z < -0.02) {
      const tl = tangent.length() || 1, sgn = (fx * tangent.x + fz * tangent.z) >= 0 ? 1 : -1;
      let err = Math.atan2(-tangent.z / tl * sgn, tangent.x / tl * sgn) - yaw;
      err = Math.atan2(Math.sin(err), Math.cos(err));
      const av = this.car.body.angvel();
      this.car.body.setAngvel({ x: av.x, y: THREE.MathUtils.clamp(err * 10, -3.5, 3.5), z: av.z }, true);
    }
  }

  /**
   * Collisions with life (§2.5: glancing hits keep ~80% of speed; only head-on hits stop you):
   * against static geometry, give back the tangential speed the solver ate and add a small bounce,
   * then sparks, a dust puff and a dent in the player's paint.
   */
  private collisionLife(before: THREE.Vector3, after: THREE.Vector3, strength: number) {
    const b = new THREE.Vector3(before.x, 0, before.z);
    const n = after.clone().sub(b);
    if (n.lengthSq() < 1e-4 || b.lengthSq() < 1) return;
    n.normalize(); // points away from what we hit
    let hitStatic = false;
    this.d.world.contactPairsWith(this.car.chassis, (c) => { const pb = c.parent(); if (pb && pb.isFixed()) hitStatic = true; });
    const into = -b.dot(n);
    const headOn = into / b.length();
    if (hitStatic && into > 0) {
      const tangent = b.clone().addScaledVector(n, into);
      const keep = headOn > 0.85 ? 0.25 : 0.82;
      const out = tangent.multiplyScalar(keep).addScaledVector(n, Math.min(4, into * 0.22));
      const vy = this.car.body.linvel().y;
      this.car.body.setLinvel({ x: out.x, y: vy, z: out.z }, true);
      // turn the nose along the wall a little so it scrapes instead of sticking
      const av = this.car.body.angvel();
      const side = Math.sign(new THREE.Vector3(Math.cos(this.car.yaw), 0, -Math.sin(this.car.yaw)).cross(n).y || 1);
      this.car.body.setAngvel({ x: av.x, y: av.y + side * Math.min(1.5, into * 0.06) * (headOn > 0.85 ? 0 : 1), z: av.z }, true);
    }
    // contact point ≈ the car's skin on the side facing the hit
    const t = this.car.body.translation();
    const reach = Math.abs(n.dot(new THREE.Vector3(Math.cos(this.car.yaw), 0, -Math.sin(this.car.yaw)))) > 0.7 ? this.car.spec.half[0] : this.car.spec.half[2];
    const px = t.x - n.x * reach, pz = t.z - n.z * reach, py = t.y + 0.55;
    if (into > 4) this.sparks.burst(px, py, pz, n.x, n.z, Math.round(10 + strength * 40), 3 + strength * 8);
    if (this.emitPlume) for (let i = 0; i < 4 + strength * 8; i++) this.emitPlume(px + (Math.random() - 0.5), py - 0.4, pz + (Math.random() - 0.5), n.x * 2 + (Math.random() - 0.5) * 3, 0.8 + Math.random() * 1.5, n.z * 2 + (Math.random() - 0.5) * 3);
    this.dent(px, py, pz, strength);
  }

  /** push the player's paint in around a world-space point (cumulative, capped) */
  private dent(x: number, y: number, z: number, strength: number) {
    const mesh = this.mesh.group.children.find((o) => (o as THREE.Mesh).isMesh && (o as THREE.Mesh).material === this.mesh.paintMat) as THREE.Mesh | undefined;
    if (!mesh) return;
    this.mesh.group.updateMatrixWorld(true);
    const local = this.mesh.group.worldToLocal(new THREE.Vector3(x, y, z));
    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
    const depth = Math.min(0.09, 0.03 + strength * 0.07), R = 0.55 + strength * 0.35;
    const v = new THREE.Vector3(), centre = new THREE.Vector3(0, 0.75, 0);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const d = v.distanceTo(local);
      if (d > R) continue;
      const k = (1 - d / R) ** 2 * depth;
      const dir = centre.clone().sub(v); dir.y *= 0.3; dir.normalize();
      v.addScaledVector(dir, k);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    pos.needsUpdate = true;
  }

  /** other cars on the seabed kick up salt too, at a lower rate than the player */
  private otherPlumes(dt: number) {
    if (!this.emitPlume) return;
    const q = new THREE.Quaternion(), r = new THREE.Vector3(), w = new THREE.Vector3();
    const emitFor = (key: object, body: { translation(): { x: number; y: number; z: number }; rotation(): { x: number; y: number; z: number; w: number }; linvel(): { x: number; y: number; z: number } }, rear: number, half: number, grounded: boolean) => {
      const t = body.translation();
      if (!(t.z > 40 && t.y < -2.5) || !grounded) return;
      const v = body.linvel();
      const sp = Math.hypot(v.x, v.z);
      if (sp < 5) return;
      let acc = (this.plumeAcc.get(key) ?? 0) + dt * Math.min(sp, 30) * 0.55;
      const rt = body.rotation();
      q.set(rt.x, rt.y, rt.z, rt.w);
      r.set(0, 0, 1).applyQuaternion(q);
      while (acc > 1) {
        acc -= 1;
        for (const s of [-1, 1]) {
          w.set(rear, 0.05, s * half).applyQuaternion(q).add(t as THREE.Vector3);
          const side = s * (2 + Math.random() * 3);
          this.emitPlume!(w.x + (Math.random() - 0.5), w.y - 0.1, w.z + (Math.random() - 0.5), -v.x * 0.1 + r.x * side, 1.4 + Math.random() * 1.8, -v.z * 0.1 + r.z * side);
        }
      }
      this.plumeAcc.set(key, acc);
    };
    for (const u of this.heat.units) emitFor(u, u.v.body, u.v.wheelPos[2].x, 0.8, u.v.grounded >= 2);
    for (const c of this.traffic.cars) if (c.mode !== 'parked') emitFor(c, c.body, -c.hx * 0.6, c.hz * 0.9, true);
  }

  private autopilot() {
    const a = this.auto!;
    const t = this.car.body.translation();
    let tx = a.x, tz = a.z, vmax = Infinity;
    if (!(isOnFloor(t.z) && isOnFloor(a.z)) && Math.hypot(a.x - t.x, a.z - t.z) > 40) {
      if (a.wp < 0 || Math.hypot(NODES[a.wp].x - t.x, NODES[a.wp].z - t.z) < 9) {
        const here = a.wp >= 0 ? a.wp : nearestNode(t.x, t.z);
        if (a.wp < 0 && Math.hypot(NODES[here].x - t.x, NODES[here].z - t.z) > 12) a.wp = here; // get onto the grid first
        else {
          let best = here, bc = a.field[here];
          for (const nb of NODES[here].nb) if (a.field[nb] < bc) { bc = a.field[nb]; best = nb; }
          a.wp = best;
        }
      }
      tx = NODES[a.wp].x; tz = NODES[a.wp].z;
      // brake for the junction if the route turns there
      const n = NODES[a.wp];
      let nx = -1, nc = a.field[n.id];
      for (const nb of n.nb) if (a.field[nb] < nc) { nc = a.field[nb]; nx = nb; }
      if (nx >= 0) {
        const ax = n.x - t.x, az = n.z - t.z, bx = NODES[nx].x - n.x, bz = NODES[nx].z - n.z;
        const cos = (ax * bx + az * bz) / ((Math.hypot(ax, az) || 1) * (Math.hypot(bx, bz) || 1));
        if (cos < 0.7) vmax = Math.sqrt(81 + 2 * 9 * Math.max(0, Math.hypot(ax, az) - 12));
      }
    }
    const yaw = this.car.yaw, fx = Math.cos(yaw), fz = -Math.sin(yaw);
    const ox = tx - t.x, oz = tz - t.z, od = Math.hypot(ox, oz) || 1;
    const ang = Math.atan2((-fz * ox + fx * oz) / od, (fx * ox + fz * oz) / od);
    const sp = this.car.speed;
    const want = Math.min(vmax, Math.abs(ang) > 0.5 ? 9 : a.cruise);
    // stuck against something: back out with the wheel the other way
    if (a.rev > 0) { a.rev -= 1 / 60 * 2; this.d.input.override = { steer: -THREE.MathUtils.clamp(ang * 2, -1, 1), throttle: 0, brake: 1, handbrake: false }; return; }
    if (Math.abs(sp) < 0.8) { a.stuck += 1 / 30; if (a.stuck > 1.2) { a.stuck = 0; a.rev = 1.4; } } else a.stuck = 0;
    this.d.input.override = { steer: THREE.MathUtils.clamp(ang * 2, -1, 1), throttle: sp < want ? 1 : 0, brake: sp > want + 3 ? 1 : 0, handbrake: false };
    if (Math.hypot(a.x - t.x, a.z - t.z) < 10) { this.auto = null; this.d.input.override = { throttle: 0, brake: 1, steer: 0, handbrake: false }; }
  }

  /** Put the player in a fresh car of this kind at the current position (debug + missions). */
  spawnPlayerCar(kind: VehicleKind, paint?: number, at?: { x: number; y: number; z: number; yaw: number }) {
    const t = this.car.body.translation();
    const pos = at ? new THREE.Vector3(at.x, at.y, at.z) : new THREE.Vector3(t.x, t.y + 0.5, t.z);
    const yaw = at ? at.yaw : this.car.yaw;
    const mesh = buildVehicleMesh(kind, paint);
    this.d.scene.add(mesh.group);
    const v = new Vehicle(this.d.RAPIER, this.d.world, pos, yaw, kind);
    this.d.scene.remove(this.mesh.group);
    this.car.dispose();
    this.setPlayer(v, mesh);
    return v;
  }

  setPlayer(v: Vehicle, mesh: CarMesh) {
    this.car = v;
    this.mesh = mesh;
    const lv = v.body.linvel();
    this.lastV.set(lv.x, lv.y * 0.3, lv.z);
    this.d.onSwap(v, mesh);
    if (this.onfoot) { if (this.onfoot.active) this.onfoot.forceIntoCar(); else this.onfoot.seatDriver(); }
  }

  /** F: take the nearest parked or traffic car within reach. The old car is left parked. */
  trySwap() {
    const t = this.car.body.translation();
    if (Math.abs(this.car.speed) > TAKE_SPEED) { bus.emit({ type: 'toast', text: 'Slow down to take it' }); return; }
    const cand = this.traffic.nearestTakeable(t.x, t.z, TAKE_RANGE, this.missions.takeTag(), this.car.yaw);
    if (!cand) { bus.emit({ type: 'toast', text: 'No car in reach' }); return; }
    this.takeCar(cand);
  }

  /**
   * Take a traffic car (from the wheel, or on foot). Atomic: build the new car first, then retire the
   * traffic car, park the old one, hand over control, camera and objective in the same frame.
   */
  takeCar(cand: TrafficCar) {
    const carry = cand.mode === 'drive' ? cand.speed : 0;
    const tag = cand.tag;
    const { kind, x, y, z, yaw, mesh } = this.traffic.take(cand);
    const v = new Vehicle(this.d.RAPIER, this.d.world, new THREE.Vector3(x, y + 0.15, z), yaw, kind);
    v.body.setLinvel({ x: Math.cos(yaw) * carry, y: 0, z: -Math.sin(yaw) * carry }, true);
    const old = this.car, oldMesh = this.mesh;
    this.setPlayer(v, mesh);
    try { this.traffic.adoptParked(old, oldMesh); } catch (e) { console.error('adoptParked', e); }
    this.swapCooldown = 0.8;
    this.d.kick(0.15);
    if (!(tag && tag === this.missions.takeTag())) this.heat.onTheft(x, z); // a car you were sent for is not a theft report
    bus.emit({ type: 'car:swap', kind });
    this.missions.onSwap(kind, tag);
  }

  /**
   * Second camera occlusion probe (vehicles, lamp posts and other knock-over props): main.ts combines it
   * with the lead's static probe so the chase camera never sits inside a van or behind a post.
   */
  occludeVehicles(o: THREE.Vector3, d: THREE.Vector3, max: number): number | null {
    const ray = new this.d.RAPIER.Ray({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z });
    const me = this.car.body.handle, her = this.onfoot?.bodyHandle, knock = this.knockable;
    const hit = this.d.world.castRay(ray, max, true, undefined, undefined, undefined, undefined, (c) => {
      const b = c.parent();
      if (!b || b.handle === me || b.handle === her) return false;
      if (c.isSensor()) return knock.has(c.handle);
      return b.isKinematic() || b.isDynamic();
    });
    return hit ? hit.timeOfImpact : null;
  }

  /** what main.ts feeds the player's car: nothing while she's on foot */
  carInput(inp: Input): DriveInput { return this.onfoot?.active ? PARKED : inp; }
  /** main.ts camera: true when the on-foot rig has the camera */
  footCamera(dt: number, t: number) { if (!this.onfoot?.active) return false; this.onfoot.camera(dt, t); return true; }
}

