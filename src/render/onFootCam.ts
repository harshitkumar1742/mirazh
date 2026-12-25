import * as THREE from 'three';

/**
 * On-foot camera (art direction §2.5): 40° lens, higher and further than usual so the figure is small
 * in a large frame, mild handheld drift. Mouse-drag orbits; otherwise the camera eases in behind the
 * direction of travel. Shares the chase camera's occlusion probe (never a wall between lens and figure).
 * Added next to ChaseCam by gameplay (spec 04).
 */
export class OnFootCam {
  yaw = 0;
  pitch = 0.32;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private init = false;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private manualT = 0;
  occlude: ((origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number) => number | null) | null = null;

  constructor(public cam: THREE.PerspectiveCamera) {
    addEventListener('pointerdown', (e) => { this.dragging = true; this.lastX = e.clientX; this.lastY = e.clientY; });
    addEventListener('pointerup', () => { this.dragging = false; });
    addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.yaw -= (e.clientX - this.lastX) * 0.006;
      this.pitch = THREE.MathUtils.clamp(this.pitch + (e.clientY - this.lastY) * 0.004, 0.08, 0.9);
      this.lastX = e.clientX; this.lastY = e.clientY;
      this.manualT = 2.5;
    });
  }

  /** call when switching to this rig (keeps continuity with the chase camera) */
  begin(fromPos: THREE.Vector3, heading: number) {
    this.yaw = heading;
    this.pos.copy(fromPos);
    this.init = true;
    this.cam.fov = 40;
    this.cam.updateProjectionMatrix();
  }
  /** call when handing back to the chase camera */
  end() {
    this.cam.fov = 35;
    this.cam.updateProjectionMatrix();
  }

  update(dt: number, target: THREE.Vector3, moveYaw: number | null, t: number) {
    this.manualT = Math.max(0, this.manualT - dt);
    if (moveYaw != null && this.manualT <= 0) {
      let d = moveYaw - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * Math.min(1, dt * 1.6); // settles in behind her, gently
    }
    const dist = 8.5;
    const back = new THREE.Vector3(-Math.cos(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.sin(this.yaw) * Math.cos(this.pitch));
    const focus = target.clone().add(new THREE.Vector3(0, 1.3, 0));
    const want = focus.clone().addScaledVector(back, dist);
    if (this.occlude) {
      const len = dist;
      const hit = this.occlude(focus, back.clone().normalize(), len);
      if (hit !== null) want.copy(focus).addScaledVector(back, Math.max(1.6, hit - 0.5));
    }
    if (!this.init) { this.pos.copy(want); this.init = true; }
    this.pos.lerp(want, 1 - Math.exp(-dt * 5));
    this.look.lerp(focus, 1 - Math.exp(-dt * 8));
    if (this.look.lengthSq() === 0) this.look.copy(focus);
    // mild handheld drift
    this.cam.position.copy(this.pos).add(new THREE.Vector3(Math.sin(t * 0.7) * 0.05, Math.sin(t * 0.9 + 1) * 0.04, Math.cos(t * 0.6) * 0.05));
    this.cam.lookAt(this.look);
  }

  /** camera-relative ground axes for WASD */
  axes() {
    const f = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const r = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    return { f, r };
  }
}
