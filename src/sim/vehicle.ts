import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Rapier } from '../physics/physics';
import type { VehicleKind, CarMesh } from '../world/carMesh';

/** Anything that can drive a Vehicle: the keyboard Input, or an AI. */
export interface DriveInput { throttle: number; brake: number; steer: number; handbrake: boolean }

/**
 * Per-class handling (game design §2.5, re-staged for Mirazh). Speeds in m/s, accel in m/s².
 * The sedan is the baseline everything else is tuned against.
 */
export interface VehicleSpec {
  mass: number;
  half: [number, number, number]; // chassis box half extents (x = length)
  cabin: [number, number, number, number]; // cabin box hx, hy, hz, x offset
  wheels: [number, number][]; // x, z per wheel (FL, FR, RL, RR)
  radius: number;
  top: number;
  accel: number;
  brake: number;
  grip: number; // lateral scrub strength (higher = more planted)
  lockLow: number; // steering lock at walking pace (rad)
  lockHigh: number; // steering lock at top speed
  yaw: number; // yaw-rate authority
  hbYaw: number; // extra yaw on handbrake
  hbGrip: number; // rear lateral grip fraction on handbrake
}

export const SPECS: Record<VehicleKind, VehicleSpec> = {
  sedan: { mass: 1150, half: [2.15, 0.3, 0.84], cabin: [0.9, 0.24, 0.74, -0.3], wheels: [[1.38, 0.8], [1.38, -0.8], [-1.32, 0.8], [-1.32, -0.8]], radius: 0.32, top: 47, accel: 8.8, brake: 20, grip: 4.9, lockLow: 0.66, lockHigh: 0.13, yaw: 1.8, hbYaw: 1.15, hbGrip: 0.3 },
  estate: { mass: 1480, half: [2.25, 0.3, 0.85], cabin: [1.5, 0.25, 0.76, -0.6], wheels: [[1.45, 0.81], [1.45, -0.81], [-1.45, 0.81], [-1.45, -0.81]], radius: 0.32, top: 42, accel: 7.0, brake: 17, grip: 6.3, lockLow: 0.52, lockHigh: 0.12, yaw: 1.2, hbYaw: 1.0, hbGrip: 0.4 },
  van: { mass: 1700, half: [2.35, 0.6, 0.93], cabin: [2.0, 0.3, 0.9, -0.3], wheels: [[1.6, 0.86], [1.6, -0.86], [-1.5, 0.86], [-1.5, -0.86]], radius: 0.34, top: 33, accel: 5.0, brake: 15, grip: 6.0, lockLow: 0.55, lockHigh: 0.12, yaw: 1.0, hbYaw: 0.7, hbGrip: 0.36 },
  trike: { mass: 650, half: [1.3, 0.3, 0.6], cabin: [0.4, 0.3, 0.6, 0.6], wheels: [[1.2, 0.18], [1.2, -0.18], [-1.1, 0.62], [-1.1, -0.62]], radius: 0.28, top: 27, accel: 6.2, brake: 15, grip: 4.6, lockLow: 0.7, lockHigh: 0.2, yaw: 1.9, hbYaw: 1.2, hbGrip: 0.3 },
  patrol: { mass: 1250, half: [2.15, 0.3, 0.84], cabin: [0.9, 0.24, 0.74, -0.3], wheels: [[1.38, 0.8], [1.38, -0.8], [-1.32, 0.8], [-1.32, -0.8]], radius: 0.32, top: 44, accel: 8.8, brake: 18, grip: 5.6, lockLow: 0.6, lockHigh: 0.14, yaw: 1.6, hbYaw: 1.0, hbGrip: 0.32 },
  ceremonial: { mass: 1900, half: [2.75, 0.3, 0.9], cabin: [1.2, 0.2, 0.8, -0.5], wheels: [[1.75, 0.86], [1.75, -0.86], [-1.7, 0.86], [-1.7, -0.86]], radius: 0.36, top: 57, accel: 8.4, brake: 16, grip: 4.3, lockLow: 0.5, lockHigh: 0.11, yaw: 1.4, hbYaw: 1.25, hbGrip: 0.26 },
};

const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion(), _f = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3(), _v = new THREE.Vector3();

/**
 * Arcade-tuned raycast vehicle (game design §2.5, §8).
 *
 * Rapier's raycast controller does suspension and gives the car weight; on top of it:
 *  - longitudinal force is a direct accel curve (punchy launch, soft top end), brakes are direct
 *  - lateral grip is a per-axle scrub we control, so the car never feels like ice or like rails
 *  - yaw-rate tracking makes steering crisp and slides catchable; the handbrake loosens the rear
 *    and the assist auto-countersteers ~60% of what's needed
 *  - roll/pitch damping and a low centre of mass so small bumps never flip it
 *  - air control + landing auto-level; auto-right after 1.5 s on its side or roof
 */
export class Vehicle {
  body: RAPIER.RigidBody;
  ctrl: RAPIER.DynamicRayCastVehicleController;
  chassis: RAPIER.Collider;
  spec: VehicleSpec;
  steer = 0;
  speed = 0; // m/s forward
  lat = 0; // m/s sideways
  slip = 0; // 0..1 slide amount
  airTime = 0;
  grounded = 0;
  wheelSpin = [0, 0, 0, 0];
  readonly wheelPos: THREE.Vector3[];
  readonly radius: number;
  readonly rest = 0.32;
  /** throttle multiplier: AI rubber-banding, spin-out cut, etc. */
  power = 1;
  private hbHeld = 0;
  private hbRelease = 1; // 0 → 1 over 0.3 s after letting go
  private upsideT = 0;
  /** last landing impact (m/s downward) for camera/hud feel; consumed by the reader */
  landing = 0;

  constructor(private R: Rapier, private world: RAPIER.World, pos: THREE.Vector3, yaw: number, public kind: VehicleKind = 'sedan') {
    const s = this.spec = SPECS[kind];
    this.radius = s.radius;
    this.wheelPos = s.wheels.map(([x, z]) => new THREE.Vector3(x, 0.5, z));
    const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
    const [hx, hy, hz] = s.half;
    // explicit mass properties: low centre of mass, generous roll inertia = no flips on kerbs
    const m = s.mass;
    const L = hx * 2, H = 1.2, Wd = hz * 2;
    const inertia = { x: (m / 12) * (H * H + Wd * Wd) * 2.4, y: (m / 12) * (L * L + Wd * Wd) * 1.0, z: (m / 12) * (L * L + H * H) * 1.3 };
    this.body = world.createRigidBody(
      R.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y, pos.z).setRotation(q).setCanSleep(false)
        .setLinearDamping(0.02).setAngularDamping(0.6).setAdditionalSolverIterations(4).setCcdEnabled(true)
        .setAdditionalMassProperties(m, { x: 0, y: 0.25, z: 0 }, inertia, { x: 0, y: 0, z: 0, w: 1 }),
    );
    this.chassis = world.createCollider(R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(0, 0.38 + hy, 0).setDensity(0).setFriction(0.25).setRestitution(0.15), this.body);
    const [cx, cy, cz, ox] = s.cabin;
    world.createCollider(R.ColliderDesc.cuboid(cx, cy, cz).setTranslation(ox, 0.38 + hy * 2 + cy, 0).setDensity(0).setFriction(0.2), this.body);
    this.ctrl = world.createVehicleController(this.body);
    for (const p of this.wheelPos) this.ctrl.addWheel(p, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: -1 }, this.rest, this.radius);
    for (let i = 0; i < 4; i++) {
      this.ctrl.setWheelSuspensionStiffness(i, 30);
      this.ctrl.setWheelSuspensionCompression(i, 3.4);
      this.ctrl.setWheelSuspensionRelaxation(i, 4.2);
      this.ctrl.setWheelMaxSuspensionTravel(i, 0.32);
      this.ctrl.setWheelMaxSuspensionForce(i, m * 60);
      // the controller only does suspension + a little friction; grip is ours (see step)
      this.ctrl.setWheelFrictionSlip(i, 0.6);
      this.ctrl.setWheelSideFrictionStiffness(i, 0.02);
    }
  }

  get mass() { return this.spec.mass; }

  /** yaw in radians (0 = +x / east, +ccw seen from above) */
  get yaw() {
    const r = this.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _f.set(1, 0, 0).applyQuaternion(_q);
    return Math.atan2(-_f.z, _f.x);
  }

  step(dt: number, inp: DriveInput) {
    const s = this.spec, m = s.mass;
    const v = this.body.linvel();
    const rot = this.body.rotation();
    _q.set(rot.x, rot.y, rot.z, rot.w);
    const fwd = _f.set(1, 0, 0).applyQuaternion(_q);
    const right = _r.set(0, 0, 1).applyQuaternion(_q);
    const up = _u.set(0, 1, 0).applyQuaternion(_q);
    const vel = _v.set(v.x, v.y, v.z);
    this.speed = vel.dot(fwd);
    this.lat = vel.dot(right);
    const absV = Math.abs(this.speed);
    const kmh = absV * 3.6;

    // speed-sensitive steering, smoothed; quicker to centre than to turn in
    const k = THREE.MathUtils.clamp(kmh / 140, 0, 1);
    const maxSteer = THREE.MathUtils.lerp(s.lockLow, s.lockHigh, Math.sqrt(k));
    const target = -inp.steer * maxSteer;
    this.steer += (target - this.steer) * Math.min(1, dt * (Math.abs(inp.steer) < 0.05 ? 10 : 7));
    this.ctrl.setWheelSteering(0, this.steer);
    this.ctrl.setWheelSteering(1, this.steer);
    for (let i = 0; i < 4; i++) { this.ctrl.setWheelEngineForce(i, 0); this.ctrl.setWheelBrake(i, 0); }

    // handbrake state with a 0.3 s grip restore on release
    const hb = inp.handbrake && absV > 2;
    if (hb) { this.hbHeld += dt; this.hbRelease = 0; } else { this.hbHeld = 0; this.hbRelease = Math.min(1, this.hbRelease + dt / 0.3); }

    this.ctrl.updateVehicle(dt, this.R.QueryFilterFlags.EXCLUDE_SENSORS); // knock-over props are sensors: wheels don't ride on them
    let grounded = 0;
    for (let i = 0; i < 4; i++) if (this.ctrl.wheelIsInContact(i)) grounded++;
    this.grounded = grounded;
    const onGround = grounded >= 2 && up.y > 0.5;

    if (onGround) {
      if (this.airTime > 0.35) this.landing = Math.max(this.landing, -v.y);
      this.airTime = 0;
      // flatten forward/right onto the ground plane so forces never push the nose into the floor
      const gf = fwd.clone().addScaledVector(up, -fwd.dot(up)).normalize();
      const gr = right.clone().addScaledVector(up, -right.dot(up)).normalize();
      const imp = new THREE.Vector3();

      // --- longitudinal ---
      let a = 0;
      if (inp.throttle > 0) {
        if (this.speed < -1.5) a = s.brake * inp.throttle; // braking out of reverse
        else {
          const x = Math.max(this.speed, 0) / s.top;
          a = inp.throttle * s.accel * this.power * Math.max(0, 1 - Math.pow(x, 2.2)) * (x < 0.15 ? 1.15 : 1);
        }
      }
      if (inp.brake > 0) {
        if (this.speed > 1.0) a -= s.brake * inp.brake;
        else if (this.speed > -12) a -= inp.brake * s.accel * 0.85; // reverse engages as soon as you're stopped
      }
      if (inp.throttle === 0 && inp.brake === 0) a -= Math.sign(this.speed) * Math.min(absV / dt, 2.4 + absV * 0.05); // engine braking: lifting slows you, no long coasting
      if (hb) a -= Math.sign(this.speed) * Math.min(absV / dt, 1.1); // handbrake: light rear lock, the car keeps its speed and slides (§2.5)
      // drift exit kick
      if (!hb && this.hbRelease < 1 && inp.throttle > 0) a += 2.5 * (1 - this.hbRelease);
      imp.addScaledVector(gf, a * m * dt);
      // cornering drag: hard lateral load scrubs a little speed
      imp.addScaledVector(gf, -Math.sign(this.speed) * Math.min(absV, Math.abs(this.lat) * 0.25) * m * dt);

      // --- lateral grip (per axle, as one scrub on the body) ---
      const rearGrip = hb ? s.hbGrip : THREE.MathUtils.lerp(s.hbGrip, 1, this.hbRelease);
      // rearGrip: hbGrip on the handbrake → 1 over 0.3 s after release
      const gripK = s.grip * THREE.MathUtils.lerp(0.3, 1, (rearGrip - s.hbGrip) / (1 - s.hbGrip));
      const maxLat = 17 * THREE.MathUtils.lerp(0.42, 1, (rearGrip - s.hbGrip) / (1 - s.hbGrip)); // m/s² the tyres can give
      const want = -this.lat * gripK;
      const latA = THREE.MathUtils.clamp(want, -maxLat, maxLat);
      imp.addScaledVector(gr, latA * m * dt);
      // conserve some speed in a slide: sideways velocity bleeds partly into forward (feels like carving)
      if (hb || this.slip > 0.3) imp.addScaledVector(gf, Math.sign(this.speed) * Math.abs(latA) * (hb ? 0.5 : 0.18) * m * dt); // a slide carves: sideways speed bleeds into forward
      this.body.applyImpulse(imp, true);

      // downforce keeps it planted over crests at speed (forces persist in Rapier: reset first)
      this.body.resetForces(false);
      this.body.addForce({ x: -up.x * m * absV * 0.12, y: -up.y * m * absV * 0.12, z: -up.z * m * absV * 0.12 }, true);

      // --- yaw: track a target yaw rate from steering ---
      const av = this.body.angvel();
      const yawRateAuth = THREE.MathUtils.clamp(absV / 4.5, 0, 1) * (1 / (1 + absV / 55)); // crisp from walking pace
      const dir = this.speed >= -0.5 ? 1 : -1;
      // yaw rate from steering, capped at what the tyres can actually carry (a = v·ω)
      let yawTarget = -inp.steer * Math.min(s.yaw * 1.0 * yawRateAuth, 15.5 / Math.max(absV, 1)) * dir;
      if (hb) yawTarget = -inp.steer * s.hbYaw * 1.25 * THREE.MathUtils.clamp(absV / 12, 0, 1) * dir;
      // auto-countersteer: when sliding without input, pull the nose toward the velocity vector
      const slideAng = Math.atan2(this.lat, Math.max(absV, 1));
      if (!hb) yawTarget += slideAng * 1.6 * (Math.abs(inp.steer) < 0.1 ? 1 : 0.6);
      const yawResp = hb ? 4.5 : absV < 12 ? 11 : 7.5;
      const avUp = av.x * up.x + av.y * up.y + av.z * up.z;
      const dYaw = (yawTarget - avUp) * Math.min(1, dt * yawResp);
      const iy = (m / 12) * ((s.half[0] * 2) ** 2 + (s.half[2] * 2) ** 2);
      this.body.applyTorqueImpulse({ x: up.x * dYaw * iy, y: up.y * dYaw * iy, z: up.z * dYaw * iy }, true);

      // roll/pitch damping: the suspension rolls, the body never tips (re-read: the yaw impulse changed it)
      const av2 = this.body.angvel();
      const rollRate = av2.x * fwd.x + av2.y * fwd.y + av2.z * fwd.z;
      const pitchRate = av2.x * right.x + av2.y * right.y + av2.z * right.z;
      const rollK = 0.35, pitchK = 0.15;
      this.body.setAngvel({
        x: av2.x - fwd.x * rollRate * rollK - right.x * pitchRate * pitchK,
        y: av2.y - fwd.y * rollRate * rollK - right.y * pitchRate * pitchK,
        z: av2.z - fwd.z * rollRate * rollK - right.z * pitchRate * pitchK,
      }, true);
      // anti-roll: if leaning past ~18°, push it back upright
      const lean = up.dot(right);
      if (Math.abs(lean) > 0.3) {
        const t = -lean * m * 6 * dt;
        this.body.applyTorqueImpulse({ x: fwd.x * t, y: fwd.y * t, z: fwd.z * t }, true);
      }
    } else {
      this.body.resetForces(false);
      this.airTime += dt;
      // air control: slight pitch/yaw from input; auto-level toward upright
      const corr = new THREE.Vector3().crossVectors(up, UP);
      const av = this.body.angvel();
      const lvl = this.airTime > 0.2 ? 3.5 : 1.5;
      this.body.setAngvel({
        x: av.x * 0.985 + corr.x * lvl * dt * 4,
        y: av.y * 0.99 - inp.steer * 1.4 * dt,
        z: av.z * 0.985 + corr.z * lvl * dt * 4,
      }, true);
    }

    // auto-right after 1.5 s on side or roof (§2.5: no manual reset needed)
    if (up.y < 0.35 && absV < 4) this.upsideT += dt; else this.upsideT = 0;
    if (this.upsideT > 1.5) { this.upsideT = 0; this.reset(); }

    this.slip = THREE.MathUtils.clamp((Math.abs(this.lat) - 1) / 7, 0, 1);
    for (let i = 0; i < 4; i++) this.wheelSpin[i] += (this.speed / this.radius) * dt * (hb && i >= 2 ? 0 : 1);
  }

  /** Safe reset: lift, level, keep heading, zero velocity. Raycasts down so it never spawns inside geometry. */
  reset(pos?: THREE.Vector3, yaw?: number) {
    const t = this.body.translation();
    const y0 = yaw ?? this.yaw;
    const q = new THREE.Quaternion().setFromAxisAngle(UP, y0);
    let p = pos;
    if (!p) {
      p = new THREE.Vector3(t.x, t.y, t.z);
      const ray = new this.R.Ray({ x: p.x, y: p.y + 4, z: p.z }, { x: 0, y: -1, z: 0 });
      const hit = this.world.castRay(ray, 60, false, undefined, undefined, undefined, this.body);
      p.y = hit ? p.y + 4 - hit.timeOfImpact + 0.5 : p.y + 2;
    }
    this.body.setTranslation(p, true);
    this.body.setRotation(q, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steer = 0;
  }

  /** Remove from the physics world (car swap, despawn). */
  dispose() {
    this.world.removeVehicleController(this.ctrl);
    this.world.removeRigidBody(this.body);
  }
}

/** Keep a raycast car's contact shadow on the ground under its wheels; hide it in the air. */
export function groundShadow(v: Vehicle, mesh: CarMesh) {
  let susp = 0, n = 0;
  for (let i = 0; i < 4; i++) if (v.ctrl.wheelIsInContact(i)) { susp += v.ctrl.wheelSuspensionLength(i) ?? v.rest; n++; }
  mesh.shadow.visible = n >= 2;
  if (n) mesh.shadow.position.y = v.wheelPos[0].y - susp / n - v.radius + 0.03;
}
