import { bus } from '../core/state';
import { PEDESTRIANS, pedestriansNear, setPedestrianState } from '../world/people';
import type { Gameplay } from './gameplay';

/**
 * People react to the car (game design §2.7, re-staged: nobody is ever hurt). The crowd itself (figures,
 * animation, falling and getting up) is the world's (world/people.ts); this decides WHEN:
 *  - a car coming at someone: they run clear, sideways off its line
 *  - a fast car passing close: the people nearest it scatter
 *  - a car that actually reaches someone: they go down, away from it, lie a few seconds, get up, walk on
 * Knocking someone down is seen: it counts as reckless driving for the Authority.
 */
export class Peds {
  private cool = new Map<number, number>();
  private scareCool = 0;
  private t = 0;
  /** tallies for tests */
  knocked = 0;
  scared = 0;

  constructor(private g: Gameplay) {}

  update(dt: number) {
    const g = this.g;
    this.t += dt;
    this.scareCool -= dt;
    if (g.onfoot.active) return;
    const t = g.car.body.translation(), lv = g.car.body.linvel();
    const sp = Math.hypot(lv.x, lv.z);
    if (sp < 2.5 || t.y < -2.5) return; // the crowd lives in the city
    const vx = lv.x / sp, vz = lv.z / sp;
    const hx = g.car.spec.half[0], hz = g.car.spec.half[2];
    const reach = Math.max(9, sp * 0.95);
    for (const i of pedestriansNear(t.x, t.z, reach + 4)) {
      const p = PEDESTRIANS[i];
      if (Math.abs(p.y - t.y) > 2.5) continue;
      const dx = p.x - t.x, dz = p.z - t.z;
      const along = dx * vx + dz * vz;        // ahead of the car (+)
      const side = dx * -vz + dz * vx;        // to its right (+)
      const st = p.state;
      if (st === 'down' || st === 'getup') continue;
      // touched by the body
      if (Math.abs(along) < hx + 0.3 && Math.abs(side) < hz + 0.3) {
        setPedestrianState(i, 'down', vx + -vz * Math.sign(side || 1) * 0.6, vz + vx * Math.sign(side || 1) * 0.6);
        this.knock(p.x, p.z, sp);
        continue;
      }
      if ((this.cool.get(i) ?? -9) > this.t - 1.2) continue;
      // in its path, or close beside something fast
      const inPath = along > -1 && along < reach && Math.abs(side) < hz + 1.8 && sp > 4;
      const loud = sp > 17 && Math.hypot(dx, dz) < 8;
      if (!inPath && !loud) continue;
      this.cool.set(i, this.t);
      const s = side >= 0 ? 1 : -1;
      setPedestrianState(i, 'flee', -vz * s + vx * 0.35, vx * s + vz * 0.35);
      this.scared++;
      if (this.scareCool <= 0) { this.scareCool = 0.8; bus.emit({ type: 'ped:scare', x: p.x, z: p.z }); }
    }
    if (this.cool.size > 200) this.cool.clear();
  }

  private knock(x: number, z: number, sp: number) {
    this.knocked++;
    bus.emit({ type: 'ped:knock', x, z });
    this.g.d.kick(0.25);
    // the car loses a little speed; nobody is hurt, everybody saw
    const lv = this.g.car.body.linvel();
    this.g.car.body.setLinvel({ x: lv.x * 0.94, y: lv.y, z: lv.z * 0.94 }, true);
    this.g.heat.onKnockdown();
    void sp;
  }

  debug() {
    const t = this.g.car.body.translation();
    return { knocked: this.knocked, scared: this.scared, total: PEDESTRIANS.length, near: pedestriansNear(t.x, t.z, 60).map((i) => ({ i, x: +PEDESTRIANS[i].x.toFixed(1), z: +PEDESTRIANS[i].z.toFixed(1), state: PEDESTRIANS[i].state })) };
  }
}
