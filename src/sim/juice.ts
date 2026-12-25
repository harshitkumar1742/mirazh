import * as THREE from 'three';
import { state, bus } from '../core/state';
import type { Gameplay } from './gameplay';

/**
 * The small rewards for driving well, and the price of driving badly:
 *  - slide score: one continuous slide earns points (angle × speed × time); it pays when you catch it,
 *    and is lost if you hit something first
 *  - close passes: skim a moving car at speed without touching it; chains pay more
 *  - car condition: hard hits wear the car down; below 35% it steams and loses power. Take another car
 *    (F / E) or talk to Teodor at his shed to put it right
 */
export class Juice {
  // slide
  private driftScore = 0;
  private driftT = 0;
  private driftGrace = 0;
  private driftPeak = 0;
  // close passes
  private pending = new Map<number, { t: number; min: number }>();
  private chain = 0;
  private chainT = 0;
  private sinceImpact = 9;
  // condition
  health = 1;
  private steamAcc = 0;
  private warned = 0;

  constructor(private g: Gameplay) {
    state.carHealth = 1;
    state.drift = null;
    state.nearMissChain = 0;
    bus.on((e) => {
      if (e.type === 'impact' && e.strength > 0.18) this.onImpact();
      if (e.type === 'car:swap') this.setHealth(1);
    });
  }

  private onImpact() {
    this.sinceImpact = 0;
    this.pending.clear();
    this.chain = 0; state.nearMissChain = 0;
    this.driftScore = 0; this.driftT = 0; state.drift = null;
  }

  /** a hard knock on the player's car (0..1): walls, traffic, an Authority ram */
  damage(strength: number) {
    if (strength < 0.22 || this.g.onfoot.active) return;
    // the tutorial car is on loan: Teodor would never forgive it
    const k = state.missionId === 'm0' ? 0.3 : 1;
    this.setHealth(this.health - strength * 0.08 * k);
    bus.emit({ type: 'car:damage', health: this.health });
  }
  setHealth(h: number) {
    // on a job the car you were told to bring home always limps on
    const floor = state.missionId ? 0.12 : 0;
    const was = this.health;
    this.health = THREE.MathUtils.clamp(h, floor, 1);
    state.carHealth = this.health;
    if (this.health >= 0.99) this.warned = 0;
    if (was >= 0.35 && this.health < 0.35 && this.warned < 1) { this.warned = 1; bus.emit({ type: 'toast', text: 'Engine failing · change cars' }); }
  }
  /** Teodor puts it right (speaking to him at the shed) */
  repair() {
    if (this.health > 0.95) return false;
    const cost = Math.min(state.cash, 150);
    state.cash -= cost;
    this.setHealth(1);
    bus.emit({ type: 'toast', text: cost ? `Repaired · −${cost}` : 'Repaired' });
    return true;
  }

  update(dt: number) {
    const g = this.g, car = g.car;
    const foot = g.onfoot.active;
    this.sinceImpact += dt;

    // ---------- condition ----------
    const h = this.health;
    car.power = foot ? 1 : h < 0.35 ? THREE.MathUtils.lerp(0.8, 1, h / 0.35) : 1; // a tired engine, never a different car: handling is untouched
    if (h < 0.35 && g.emitPlume && g.mesh.group.parent) {
      this.steamAcc += dt * THREE.MathUtils.lerp(9, 2.5, h / 0.35);
      while (this.steamAcc > 1) {
        this.steamAcc -= 1;
        g.mesh.group.updateMatrixWorld();
        const p = g.mesh.group.localToWorld(new THREE.Vector3(car.spec.half[0] * 0.72, 0.85, (Math.random() - 0.5) * 0.5));
        const lv = car.body.linvel();
        g.emitPlume(p.x, p.y, p.z, lv.x * 0.4 + (Math.random() - 0.5) * 0.5, 1.0 + Math.random() * 0.8, lv.z * 0.4 + (Math.random() - 0.5) * 0.5);
      }
    }

    if (foot) { state.drift = null; this.driftScore = 0; this.driftT = 0; return; }

    // ---------- slide score ----------
    const sp = Math.hypot(car.speed, car.lat);
    const sliding = car.grounded >= 2 && car.slip > 0.4 && sp > 9 && car.speed > 2;
    if (sliding) {
      const ang = Math.abs(Math.atan2(car.lat, Math.max(Math.abs(car.speed), 1)));
      this.driftT += dt;
      this.driftGrace = 0.7;
      this.driftScore += dt * (25 + ang * 160) * (0.6 + sp / 22);
      this.driftPeak = Math.max(this.driftPeak, ang);
      if (this.driftT > 0.5) state.drift = { score: Math.round(this.driftScore) };
    } else if (this.driftScore > 0 && (this.driftGrace -= dt) <= 0) {
      const score = Math.round(this.driftScore);
      if (score >= 120 && this.driftT > 0.9) {
        const bonus = Math.min(400, Math.round(score / 8 / 5) * 5);
        state.cash += bonus;
        bus.emit({ type: 'drift', score, bonus });
        bus.emit({ type: 'toast', text: `Slide ${score} · +${bonus}` });
      }
      this.driftScore = 0; this.driftT = 0; this.driftPeak = 0; state.drift = null;
    }

    // ---------- close passes ----------
    this.chainT -= dt;
    if (this.chainT <= 0 && this.chain) { this.chain = 0; state.nearMissChain = 0; }
    const p = car.body.translation();
    const fast = Math.abs(car.speed) > 15;
    const hx = car.spec.half[0], hz = car.spec.half[2];
    const fx = Math.cos(car.yaw), fz = -Math.sin(car.yaw);
    for (const c of g.traffic.cars) {
      if (c.mode !== 'drive' || c.from === -2) continue;
      const dx = c.x - p.x, dz = c.z - p.z;
      const d2 = dx * dx + dz * dz;
      const pend = this.pending.get(c.id);
      if (d2 > 30 * 30) { if (pend) this.pending.delete(c.id); continue; }
      const d = Math.sqrt(d2) || 1;
      // body-to-body gap, roughly: subtract each car's extent along the line between them
      const mine = hz + (hx - hz) * Math.abs((dx * fx + dz * fz) / d);
      const theirs = c.hz + (c.hx - c.hz) * Math.abs((dx * Math.cos(c.yaw) - dz * Math.sin(c.yaw)) / d);
      const gap = d - mine - theirs;
      if (fast && gap < 1.5) {
        if (!pend) this.pending.set(c.id, { t: 0, min: gap }); else pend.min = Math.min(pend.min, gap);
      } else if (pend && gap > 5) {
        // clear of it, and nothing was touched on the way past
        this.pending.delete(c.id);
        if (this.sinceImpact > 1 && Math.abs(car.speed) > 10) {
          this.chain = this.chainT > 0 ? this.chain + 1 : 1;
          this.chainT = 7;
          const bonus = Math.min(250, 20 * this.chain + (pend.min < 0.6 ? 15 : 0));
          state.cash += bonus;
          state.nearMissChain = this.chain;
          bus.emit({ type: 'nearmiss', bonus, chain: this.chain });
          bus.emit({ type: 'toast', text: `Close pass${this.chain > 1 ? ` ×${this.chain}` : ''} · +${bonus}` });
        }
      }
      if (pend && (pend.t += dt) > 4) this.pending.delete(c.id);
    }
  }
}
