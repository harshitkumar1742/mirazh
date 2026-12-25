export class Input {
  throttle = 0;
  brake = 0;
  steer = 0; // -1 left .. 1 right
  handbrake = false;
  private keys = new Set<string>();
  private pressed = new Set<string>();
  /** When set, the harness drives the car (screenshots / player reviewers). */
  override: Partial<Pick<Input, 'throttle' | 'brake' | 'steer' | 'handbrake'>> | null = null;

  constructor() {
    addEventListener('keydown', (e) => {
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  sample() {
    const k = this.keys;
    this.throttle = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
    this.brake = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
    this.steer = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    this.handbrake = k.has('Space');
    const pads = navigator.getGamepads?.() ?? [];
    for (const p of pads) {
      if (!p) continue;
      this.throttle = Math.max(this.throttle, p.buttons[7]?.value ?? 0);
      this.brake = Math.max(this.brake, p.buttons[6]?.value ?? 0);
      if (Math.abs(p.axes[0]) > 0.12) this.steer = p.axes[0];
      this.handbrake ||= !!p.buttons[0]?.pressed;
    }
    if (this.override) Object.assign(this, this.override);
  }

  /** true once per key press */
  hit(code: string) {
    const h = this.pressed.has(code);
    this.pressed.delete(code);
    return h;
  }
  endFrame() { this.pressed.clear(); }
}
