import * as THREE from 'three';

/**
 * Telephoto chase camera (art direction §2.5): 35° lens, far back and low.
 * Speed pulls the camera back and down; FOV never changes. No speed lines, no shake beyond one impact frame.
 */
export class ChaseCam {
  yaw = 0;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private init = false;
  kick = 0;
  constructor(public cam: THREE.PerspectiveCamera) {
    cam.fov = 35;
    cam.near = 2.0;
    cam.far = 9500;
    cam.updateProjectionMatrix();
  }

  /** optional occlusion probe: returns distance to the first static hit along the ray, or null */
  occlude: ((origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number) => number | null) | null = null;
  private pulled = 0;

  update(dt: number, target: THREE.Vector3, heading: number, speed: number) {
    // yaw follows heading with lag; lag grows with speed so slides are visible from the side
    let d = heading - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const follow = THREE.MathUtils.lerp(4.0, 2.2, THREE.MathUtils.clamp(Math.abs(speed) / 40, 0, 1));
    this.yaw += d * Math.min(1, dt * follow);
    if (!this.init) this.yaw = heading;

    const s = THREE.MathUtils.clamp(Math.abs(speed) / 45, 0, 1);
    const dist = THREE.MathUtils.lerp(13, 17.5, s);
    const height = THREE.MathUtils.lerp(2.9, 2.2, s);
    const back = new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    const want = target.clone().addScaledVector(back, dist);
    want.y = target.y + height;
    const wantLook = target.clone().addScaledVector(back, -6).add(new THREE.Vector3(0, 1.1, 0));
    // never put a wall between the lens and the car: pull in along the boom (snap in, ease out)
    let snap = false;
    if (this.occlude) {
      const origin = target.clone().add(new THREE.Vector3(0, 1.4, 0));
      const toCam = want.clone().sub(origin);
      const len = toCam.length();
      const hit = this.occlude(origin, toCam.divideScalar(len), len);
      if (hit !== null) {
        const d = Math.max(2.5, hit - 0.8);
        want.copy(origin).addScaledVector(toCam, d);
        want.y = Math.max(want.y, target.y + 1.6);
        snap = true;
        this.pulled = 0.4;
      }
    }
    if (!this.init) { this.pos.copy(want); this.look.copy(wantLook); this.init = true; }
    this.pulled = Math.max(0, this.pulled - dt);
    this.pos.lerp(want, 1 - Math.exp(-dt * (snap ? 30 : this.pulled > 0 ? 3 : 7)));
    this.look.lerp(wantLook, 1 - Math.exp(-dt * 10));
    this.cam.position.copy(this.pos);
    if (this.kick > 0) {
      this.cam.position.y += (Math.random() - 0.5) * this.kick;
      this.kick = Math.max(0, this.kick - dt * 6);
    }
    this.cam.lookAt(this.look);
  }
}
