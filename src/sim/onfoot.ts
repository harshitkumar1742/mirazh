import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Rapier } from '../physics/physics';
import { state, bus } from '../core/state';
import { createCharacter, type Character, type CharAction } from '../world/characters';
import { NPCS, type NpcDef } from '../world/npcs';
import { NPC_RUNTIME } from '../world/city';
import { OnFootCam } from '../render/onFootCam';
import type { Gameplay } from './gameplay';
import type { VehicleKind } from '../world/carMesh';

/** where the driver and a passenger sit, per car (car-local; x forward, z right; y from the body origin) */
const SEATS: Record<VehicleKind, { x: number; y: number; dz: number; px?: number; pz?: number }> = {
  sedan: { x: -0.12, y: -0.1, dz: 0.4 },
  patrol: { x: -0.12, y: -0.1, dz: 0.4 },
  estate: { x: -0.05, y: -0.1, dz: 0.4 },
  van: { x: 1.25, y: 0.3, dz: 0.45 },
  trike: { x: 0.72, y: 0.05, dz: 0.2, px: -0.6, pz: 0.25 },
  ceremonial: { x: 0.25, y: -0.05, dz: 0.45, px: -1.3, pz: 0.35 }, // the guest rides on the Chairman's bench
};

const WALK = 4.8, RUN = 8.5; // a brisk jog by default, Shift sprints (user: walking felt too slow)

/**
 * On foot (planning/04-characters-spec.md): the driver gets out (E), walks relative to the camera
 * (WASD, Shift runs), speaks to the named people of Mirazh (E within 3 m; Enter — via the UI's
 * `dialogue:next` — advances each line), and gets back into her car or any car right beside her (E).
 * A passenger NPC rides along, seated and visible through the glass.
 *
 * Physics: a kinematic capsule driven by Rapier's character controller (slopes, steps, walls).
 */
export class OnFoot {
  active = false;
  driver: Character;
  cam: OnFootCam;
  private body: RAPIER.RigidBody;
  private col: RAPIER.Collider;
  private kcc: RAPIER.KinematicCharacterController;
  private vy = 0;
  /** where she is (kept here: the kinematic body only moves on physics steps) */
  private p = new THREE.Vector3(0, -500, 0);
  private yaw = 0;
  speed = 0;
  private camFollow = false;
  private shift = false;
  /** conversation in progress */
  talk: { npc: NpcDef; i: number } | null = null;
  passenger: { id: string; c: Character } | null = null;
  /** NPCs walking somewhere on their own (M3 boarding and leaving) */
  walkers: { id: string; c: Character; to: THREE.Vector3; speed: number; done: () => void }[] = [];
  onTalkDone: ((id: string) => void) | null = null;
  private npcsT = 0;

  constructor(private g: Gameplay, private R: Rapier, private world: RAPIER.World, private scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.driver = createCharacter('protagonist');
    this.driver.autoUpdate = false;
    this.driver.setAction('sit');
    this.cam = new OnFootCam(camera);
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -500, 0));
    this.col = world.createCollider(R.ColliderDesc.capsule(0.55, 0.3).setTranslation(0, 0.85, 0), this.body);
    this.col.setEnabled(false);
    this.kcc = world.createCharacterController(0.04);
    (window as any).__foot = this; // LEAD: debug handle for walk tests
    this.kcc.setUp({ x: 0, y: 1, z: 0 });
    this.kcc.setMaxSlopeClimbAngle(0.8);
    this.kcc.enableAutostep(0.45, 0.2, false);
    this.kcc.enableSnapToGround(0.4);
    this.kcc.setSlideEnabled(true);
    addEventListener('keydown', (e) => { if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.shift = true; });
    addEventListener('keyup', (e) => { if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.shift = false; });
    bus.on((e) => { if (e.type === 'dialogue:next' && this.talk) this.advance(); });
    this.seatDriver();
  }

  /** the protagonist in the driver's seat of whatever car the player has (also after a car swap) */
  seatDriver() {
    if (this.active) return;
    const s = SEATS[this.g.car.kind];
    this.g.mesh.group.add(this.driver.group);
    this.driver.group.position.set(s.x, s.y, -s.dz);
    this.driver.group.rotation.set(0, 0, 0);
    this.driver.setAction('sit');
    if (this.passenger) this.seatPassenger(this.passenger.id, this.passenger.c);
  }
  seatPassenger(id: string, c: Character) {
    const s = SEATS[this.g.car.kind];
    c.autoUpdate = false;
    this.g.mesh.group.add(c.group);
    c.group.position.set(s.px ?? s.x, s.y, s.pz ?? s.dz);
    c.group.rotation.set(0, 0, 0);
    c.setAction('sit');
    c.lookAt(null);
    this.passenger = { id, c };
    state.passenger = id;
  }
  /** passenger out on the kerb side; returns the character */
  unseatPassenger() {
    const p = this.passenger;
    if (!p) return null;
    const grp = this.g.mesh.group;
    grp.updateMatrixWorld(true);
    const out = grp.localToWorld(new THREE.Vector3(0, 0, 2.1));
    this.scene.add(p.c.group);
    p.c.group.position.set(out.x, this.groundY(out.x, out.z, out.y + 1), out.z);
    p.c.group.rotation.set(0, this.g.car.yaw, 0);
    p.c.setAction('idle');
    this.passenger = null;
    state.passenger = null;
    return p.c;
  }

  npcCharacter(id: string) { return NPC_RUNTIME?.characters[id] ?? null; }

  groundY(x: number, z: number, from: number) {
    const ray = new this.R.Ray({ x, y: from + 2, z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.castRay(ray, 40, true, this.R.QueryFilterFlags.EXCLUDE_DYNAMIC | this.R.QueryFilterFlags.EXCLUDE_KINEMATIC | this.R.QueryFilterFlags.EXCLUDE_SENSORS);
    return hit ? from + 2 - hit.timeOfImpact : from;
  }

  /** get out of the car on the driver's side */
  exitCar(force = false) {
    if (!force && Math.abs(this.g.car.speed) > 3) { bus.emit({ type: 'toast', text: 'Stop first' }); return; }
    // from the car's body (its mesh may not have been synced yet this frame, e.g. right after a spawn)
    const bt = this.g.car.body.translation(), br = this.g.car.body.rotation();
    const out = new THREE.Vector3(0, 0, -2.2).applyQuaternion(new THREE.Quaternion(br.x, br.y, br.z, br.w)).add(new THREE.Vector3(bt.x, bt.y, bt.z));
    const y = this.groundY(out.x, out.z, out.y + 1);
    this.scene.add(this.driver.group);
    this.yaw = this.g.car.yaw; // facing the way the car faces, so the camera stays where it was
    this.p.set(out.x, y, out.z);
    this.body.setTranslation({ x: out.x, y, z: out.z }, true);
    this.body.setNextKinematicTranslation({ x: out.x, y, z: out.z });
    this.col.setEnabled(true);
    this.driver.group.position.set(out.x, y, out.z);
    this.driver.group.rotation.set(0, this.yaw, 0);
    this.driver.setAction('idle');
    this.vy = 0;
    this.speed = 0;
    this.active = true;
    state.onFoot = true;
    this.cam.begin(this.cam.cam.position.clone(), this.g.car.yaw);
  }

  /** back into a car: her own, or a parked/traffic car right next to her */
  enterCar() {
    const p = this.pos();
    const own = this.g.car.body.translation();
    const dOwn = Math.hypot(own.x - p.x, own.z - p.z);
    const cand = this.g.traffic.nearestTakeable(p.x, p.z, 2.6, this.g.missions.takeTag(), this.yaw);
    const dCand = cand ? Math.hypot(cand.x - p.x, cand.z - p.z) : Infinity;
    if (dOwn > 4.2 && !cand) return false;
    const ownBroken = this.g.brokenCar === this.g.car;
    if (ownBroken && !cand) { bus.emit({ type: 'toast', text: 'It won\'t start' }); return false; }
    this.active = false;
    state.onFoot = false;
    this.col.setEnabled(false);
    this.body.setTranslation({ x: 0, y: -500, z: 0 }, true);
    this.cam.end();
    // the mission car always wins; otherwise the nearer of her own car and the one beside her
    if (cand && (ownBroken || cand.tag === this.g.missions.takeTag() || dCand + 0.5 < dOwn)) this.g.takeCar(cand); // setPlayer re-seats the driver
    else this.seatDriver();
    return true;
  }

  pos() { return this.p.clone(); }
  get bodyHandle() { return this.body.handle; }

  /** a mission teleported the player into a car: drop the on-foot state at once */
  forceIntoCar() {
    if (this.talk) this.endTalk();
    this.active = false;
    state.onFoot = false;
    this.col.setEnabled(false);
    this.body.setTranslation({ x: 0, y: -500, z: 0 }, true);
    this.cam.end();
    this.seatDriver();
  }

  private npcDist(n: NpcDef, p: THREE.Vector3) {
    const c = this.npcCharacter(n.id);
    if (!c) return Infinity;
    const q = c.group.getWorldPosition(new THREE.Vector3());
    return Math.abs(q.y - p.y) < 2.5 ? Math.hypot(q.x - p.x, q.z - p.z) : Infinity;
  }
  /** NPC within 3 m, if any (on foot only) */
  private nearestNpc(): NpcDef | null {
    if (!this.active) return null;
    const p = this.pos();
    let best: NpcDef | null = null, bd = 4;
    for (const n of NPCS) {
      if ((this.passenger && this.passenger.id === n.id) || this.walkers.some((w) => w.id === n.id)) continue;
      const d = this.npcDist(n, p);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  private speak(n: NpcDef) {
    const c = this.npcCharacter(n.id);
    c?.setAction('talk');
    c?.lookAt(this.pos().add(new THREE.Vector3(0, 1.6, 0)));
    if (c) {
      const q = c.group.getWorldPosition(new THREE.Vector3());
      this.driver.lookAt(q.clone().add(new THREE.Vector3(0, 1.5, 0)));
      this.yaw = Math.atan2(-(q.z - this.p.z), q.x - this.p.x); // turn to face them
    }
    const lines = this.g.missions.npcLines(n) ?? n.lines;
    this.talk = { npc: { ...n, lines }, i: 0 };
    this.emitLine();
  }
  private emitLine() {
    const t = this.talk!;
    const last = t.i >= t.npc.lines.length - 1;
    bus.emit({ type: 'dialogue', speaker: t.npc.name, text: t.npc.lines[t.i], portrait: t.npc.id, seconds: last ? 7 : 60 });
  }
  /** next line, or the end of the conversation */
  advance() {
    const t = this.talk;
    if (!t) return;
    t.i++;
    if (t.i < t.npc.lines.length) { this.emitLine(); return; }
    this.endTalk();
  }
  private endTalk() {
    const t = this.talk!;
    this.talk = null;
    const c = this.npcCharacter(t.npc.id);
    if (c && !this.walkers.some((w) => w.id === t.npc.id) && this.passenger?.id !== t.npc.id) { c.setAction(t.npc.action as CharAction); c.lookAt(null); }
    this.driver.lookAt(null);
    this.onTalkDone?.(t.npc.id);
  }

  /** an NPC walks to a point by itself, then `done` */
  walkTo(id: string, c: Character, to: THREE.Vector3, speed: number, done: () => void) {
    this.walkers = this.walkers.filter((w) => w.id !== id);
    c.autoUpdate = false;
    c.setAction('walk');
    c.lookAt(null);
    this.walkers.push({ id, c, to, speed, done });
  }

  /** per frame, from Gameplay.update */
  update(dt: number) {
    const inp = this.g.d.input;
    // E: out of the car / back in / speak / next line
    if (inp.hit('KeyE')) {
      if (!this.active) this.exitCar();
      else if (this.talk) this.advance();
      else {
        const p = this.pos();
        const n = this.nearestNpc();
        const own = this.g.car.body.translation();
        const dOwn = Math.hypot(own.x - p.x, own.z - p.z);
        if (n && this.npcDist(n, p) <= dOwn) this.speak(n);
        else this.enterCar();
      }
    }
    // walk away from a conversation and it ends
    if (this.talk && this.active) {
      const d = this.npcDist(this.talk.npc, this.pos());
      if (d > 6) this.endTalk();
    }

    if (this.active) this.walk(dt, inp);
    else this.driver.update(dt, 0); // seated: keep the pose (and breath) ticking
    if (this.passenger) this.passenger.c.update(dt, 0);

    for (const w of [...this.walkers]) {
      const gp = w.c.group.position;
      const d = new THREE.Vector3(w.to.x - gp.x, 0, w.to.z - gp.z);
      const len = d.length();
      if (len < 0.6) { this.walkers.splice(this.walkers.indexOf(w), 1); w.c.setAction('idle'); w.c.update(dt, 0); w.done(); continue; }
      d.divideScalar(len);
      const step = Math.min(len, w.speed * dt);
      gp.x += d.x * step; gp.z += d.z * step;
      gp.y = this.groundY(gp.x, gp.z, gp.y + 0.6);
      const yaw = Math.atan2(-d.z, d.x);
      let dy = yaw - w.c.group.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      w.c.group.rotation.y += dy * Math.min(1, dt * 6);
      w.c.update(dt, w.speed);
    }

    // shared state for the HUD and minimap
    const sp = this.nearestNpc();
    state.onFoot = this.active;
    state.speakTarget = sp && !this.talk ? { id: sp.id, name: sp.name } : null;
    this.npcsT -= dt;
    if (this.npcsT <= 0) {
      this.npcsT = 0.5;
      state.npcs = NPCS.map((n) => {
        const c = this.npcCharacter(n.id);
        const q = c ? c.group.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(n.x, n.y, n.z);
        return { id: n.id, name: n.name, x: q.x, z: q.z };
      });
    }
  }

  private walk(dt: number, inp: { throttle: number; brake: number; steer: number }) {
    // camera-relative, like any third-person game: W walks away from the camera, A/D walk left/right,
    // she turns quickly to face where she's going; Shift runs. The camera only swings in behind her while W is held.
    const ix = this.talk ? 0 : inp.steer;
    const iz = this.talk ? 0 : inp.throttle - inp.brake;
    const mag = Math.min(1, Math.hypot(ix, iz));
    if (mag > 0.05) {
      const cy = this.cam.yaw;
      const mx = Math.cos(cy) * iz + Math.cos(cy - Math.PI / 2) * ix;
      const mz = -Math.sin(cy) * iz - Math.sin(cy - Math.PI / 2) * ix;
      let d = Math.atan2(-mz, mx) - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * Math.min(1, dt * 12);
    }
    const want = mag > 0.05 ? (this.shift ? RUN : WALK) * mag : 0;
    this.camFollow = iz > 0.3;
    this.speed += (want - this.speed) * Math.min(1, dt * 12);
    const fwd = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.vy = Math.max(-30, this.vy - 18 * dt);
    const delta = { x: fwd.x * this.speed * dt, y: this.vy * dt, z: fwd.z * this.speed * dt };
    // solid against everything, including the street furniture cars drive through
    const knock = this.g.knockable;
    // LEAD: walk() runs per frame but the collider only moves on world.step(); put it where she is first,
    // or two frames between steps apply the same snap-to-ground twice and sink her into the floor (then she can't move)
    this.body.setTranslation({ x: this.p.x, y: this.p.y, z: this.p.z }, true);
    this.world.propagateModifiedBodyPositionsToColliders();
    this.kcc.computeColliderMovement(this.col, delta, undefined, undefined, (c) => !c.isSensor() || knock.has(c.handle));
    const m = this.kcc.computedMovement();
    if (this.kcc.computedGrounded()) this.vy = 0;
    const t = this.p;
    let nx = t.x + m.x, ny = t.y + m.y, nz = t.z + m.z;
    { const gy = this.groundY(nx, nz, ny + 0.6); if (ny < gy - 0.02 && gy - ny < 0.6) { ny = gy; this.vy = 0; } } // LEAD: never below the ground
    if (ny < -40) { ny = this.groundY(nx, nz, 10); this.vy = 0; this.body.setTranslation({ x: nx, y: ny, z: nz }, true); }
    this.p.set(nx, ny, nz);
    this.body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
    this.driver.group.position.set(nx, ny, nz);
    this.driver.group.rotation.set(0, this.yaw, 0);
    const sp = Math.abs(this.speed);
    this.driver.setAction(sp > 3.5 ? 'run' : sp > 0.2 ? 'walk' : this.talk ? 'talk' : 'idle');
    this.driver.update(dt, sp);
  }

  /** the on-foot camera for main.ts */
  camera(dt: number, t: number) {
    this.cam.update(dt, this.driver.group.position, this.camFollow ? this.yaw : null, t);
  }
  get heading() { return this.yaw; }
}
