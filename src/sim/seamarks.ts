import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Rapier } from '../physics/physics';
import { state, bus } from '../core/state';
import { P } from '../core/palette';
import { weathered } from '../render/weathered';
import { seabedHeight } from '../world/terrain';
import { JUMPS } from '../world/debris';
import { LIGHTHOUSE } from '../world/landmarks';
import { JUMP } from './props';

/**
 * Sea marks (planning/05: "residents paint where the water used to reach"). Twelve survey stakes hidden
 * around the city and out on the Floor, each with an enamel disc, a year, and what somebody wrote under it.
 * Drive or walk into one to record it: a little cash, a line of text, a counter in state.seaMarks.
 * All twelve pay a bonus. The stakes stay standing after you have recorded them (the disc goes pale).
 */
interface MarkDef { id: string; x: number; z: number; year: string; note: string; where: string; lift?: number; /** stands on a built deck, not on the ground */ deck?: boolean }

/** authored spots; each is nudged to the nearest clear ground at boot (see place()) */
function defs(): MarkDef[] {
  const j = JUMPS[0];
  const out: MarkDef[] = [
    { id: 'door', x: 189.5, z: 266, year: '1961', note: 'Knock before the tide.', where: 'the door in the salt' },
    { id: 'pier', x: JUMP.x, z: JUMP.zEnd - 5, year: '1959', note: 'We dived from here. It was deep enough.', where: 'the end of the Old Pier', deck: true },
    { id: 'corvina', x: -49.5, z: 719, year: '1960', note: 'Corvina, last berth. She floated the night before.', where: 'beside the Corvina' },
    { id: 'vera', x: -884.6, z: 607.7, year: '1961', note: 'Anzor says she will lift on the next spring tide.', where: 'the far side of the Vera' },
    { id: 'ferry', x: 800, z: 492, year: '1962', note: 'Last sailing. On time.', where: 'under the ferry' },
    { id: 'channel', x: -260, z: 1300, year: '1931', note: 'Eleven fathoms. We crossed ourselves here.', where: 'the deep channel pool' },
    { id: 'monument', x: 12.5, z: -761, year: '1958', note: 'The fountain ran salt for a week.', where: 'the dry fish' },
    { id: 'lighthouse', x: LIGHTHOUSE.x - 8, z: LIGHTHOUSE.z + 9, year: '1947', note: 'High water. The lamp-keeper kept his boots on.', where: 'the lighthouse plaza' },
    { id: 'sailor', x: -40, z: 4.3, year: '1961', note: 'He is pointing at where it went.', where: 'behind the pointing sailor' },
    { id: 'office', x: -137, z: 3.4, year: '1963', note: 'Tickets still sold. Ask inside.', where: 'behind the ferry office' },
    { id: 'towers', x: -103.5, z: -444, year: '1961', note: 'STILL WAITING', where: 'under the Mikro towers' },
  ];
  // the twelfth hangs in the air beyond a sand-drift kicker: you have to jump for it
  if (j) out.push({ id: 'kicker', x: j.x, z: j.z + j.length / 2 + 11, year: '1955', note: 'Spring tide. The gulls stood this high.', where: 'over the sand-drift kicker', lift: j.rise + 1.6 });
  else out.push({ id: 'buoys', x: -131, z: 254, year: '1955', note: 'Moorings for forty boats.', where: 'the painted buoys' });
  return out;
}

interface Mark extends MarkDef { y: number; found: boolean; group: THREE.Group; disc: THREE.Mesh; t: number }

export const SEA_MARK_REWARD = 150;
export const SEA_MARK_ALL = 2500;

export class SeaMarks {
  marks: Mark[] = [];
  private discMat: THREE.MeshStandardMaterial;
  private doneMat: THREE.MeshStandardMaterial;
  private hintT = 0;
  private settled = false;
  private frames = 0;

  constructor(private R: Rapier, private world: RAPIER.World, scene: THREE.Scene) {
    const post = weathered({ color: P.salt, roughness: 0.8, variation: 0.1, tide: 0, dust: 0.5 });
    const band = weathered({ color: P.cobalt, roughness: 0.7, variation: 0.1, tide: 0, dust: 0.4 });
    // the enamel disc glints (its own material: the emissive pulse is what makes a hidden stake findable at dusk)
    this.discMat = new THREE.MeshStandardMaterial({ color: P.cobalt, emissive: P.cobalt, emissiveIntensity: 0.5, roughness: 0.25, metalness: 0.1 });
    this.doneMat = new THREE.MeshStandardMaterial({ color: P.bone, emissive: P.sulfur, emissiveIntensity: 0.05, roughness: 0.6 });
    const postG = new THREE.BoxGeometry(0.11, 1.7, 0.11).translate(0, 0.85, 0);
    const bandG = new THREE.BoxGeometry(0.13, 0.22, 0.13);
    const discG = new THREE.CylinderGeometry(0.34, 0.34, 0.04, 20).rotateX(Math.PI / 2);
    const rimG = new THREE.TorusGeometry(0.34, 0.025, 6, 20);
    const root = new THREE.Group();
    root.name = 'seaMarks';
    for (const d of defs()) {
      const { x, y, z } = this.place(d);
      const g = new THREE.Group();
      g.position.set(x, y, z);
      if (d.lift) {
        // hung from a tall, thin gauge pole so it reads from the approach
        const pole = new THREE.Mesh(new THREE.BoxGeometry(0.09, d.lift + 0.6, 0.09).translate(0, (d.lift + 0.6) / 2, 0), post);
        pole.position.x = 3.4; pole.castShadow = true;
        const arm = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.07, 0.07).translate(1.7, d.lift + 0.55, 0), post);
        g.add(pole, arm);
      } else {
        const p = new THREE.Mesh(postG, post); p.castShadow = true;
        g.add(p);
        for (const by of [0.5, 1.02]) { const b = new THREE.Mesh(bandG, band); b.position.y = by; g.add(b); }
      }
      const disc = new THREE.Mesh(discG, this.discMat);
      disc.add(new THREE.Mesh(rimG, post));
      disc.position.y = d.lift ? d.lift : 1.48;
      disc.castShadow = true;
      g.add(disc);
      root.add(g);
      this.marks.push({ ...d, x, z, y: y + (d.lift ?? 0), found: false, group: g, disc, t: Math.random() * 6 });
    }
    scene.add(root);
    state.seaMarks = { found: 0, total: this.marks.length };
    state.seaMarkNear = null;
  }

  /** ground height under a point (static world only) and whether a stake can stand there */
  private probe(x: number, z: number, deck = false): { y: number; ok: boolean } {
    const floor = z > 24;
    const base = floor ? seabedHeight(x, z) : 0;
    const flags = this.R.QueryFilterFlags.EXCLUDE_DYNAMIC | this.R.QueryFilterFlags.EXCLUDE_KINEMATIC | this.R.QueryFilterFlags.EXCLUDE_SENSORS;
    const hit = this.world.castRay(new this.R.Ray({ x, y: base + 30, z }, { x: 0, y: -1, z: 0 }), 60, true, flags);
    const y = hit ? base + 30 - hit.timeOfImpact : base;
    // standing on a roof, a hull or a crate is not "ground"
    let ok = deck ? y - base > 3 : y - base < 0.9 && y - base > -1.2;
    if (ok) {
      // nothing solid within arm's reach at knee and chest height
      for (let a = 0; a < 8 && ok; a++) {
        const dx = Math.cos(a * Math.PI / 4), dz = Math.sin(a * Math.PI / 4);
        for (const h of [0.5, 1.3]) if (this.world.castRay(new this.R.Ray({ x, y: y + h, z }, { x: dx, y: 0, z: dz }), 1.3, true, flags)) { ok = false; break; }
      }
    }
    return { y, ok };
  }

  /** the authored spot, or the nearest clear ground on a small spiral around it */
  private place(d: MarkDef) {
    for (let r = 0; r <= 14; r += 1.5) {
      const n = r === 0 ? 1 : 10;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + r;
        const x = d.x + Math.cos(a) * r, z = d.z + Math.sin(a) * r;
        const p = this.probe(x, z, d.deck);
        if (p.ok || d.lift) return { x, y: p.y, z };
      }
    }
    const p = this.probe(d.x, d.z, d.deck);
    return { x: d.x, y: p.y, z: d.z };
  }

  /** once the physics world has stepped (ray queries work): move every stake onto clear ground */
  private settle() {
    this.settled = true;
    for (const m of this.marks) {
      const p = this.place(m);
      m.x = p.x; m.z = p.z; m.y = p.y + (m.lift ?? 0);
      m.group.position.set(p.x, p.y, p.z);
    }
  }

  /** px,py,pz: the player (car body or walker) */
  update(dt: number, px: number, py: number, pz: number, elapsed: number) {
    if (!this.settled) { if (++this.frames < 30) return; this.settle(); } // ~half a second of physics first
    this.discMat.emissiveIntensity = 0.45 + Math.sin(elapsed * 2.2) * 0.3;
    let near: Mark | null = null, nd = 60;
    for (const m of this.marks) {
      const dx = m.x - px, dz = m.z - pz;
      const d = Math.hypot(dx, dz);
      if (d > 140) continue;
      m.t += dt;
      if (!m.found) {
        m.disc.rotation.y = m.t * 1.4;
        if (d < nd) { nd = d; near = m; }
        // the car body's origin sits ~0.5 m above the ground; a hung disc needs real height
        if (d < (m.lift ? 3.6 : 2.6) && Math.abs(m.y + (m.lift ? 0 : 1) - (py + 0.6)) < (m.lift ? 2.6 : 3)) this.collect(m);
      }
    }
    this.hintT -= dt;
    if (this.hintT <= 0) { this.hintT = 0.4; state.seaMarkNear = near ? { x: near.x, z: near.z } : null; }
  }

  private collect(m: Mark) {
    m.found = true;
    m.disc.material = this.doneMat;
    m.disc.rotation.y = 0.4;
    const found = this.marks.filter((k) => k.found).length, total = this.marks.length;
    state.seaMarks = { found, total };
    state.cash += SEA_MARK_REWARD;
    bus.emit({ type: 'seamark', id: m.id, found, total, label: `${m.year} · ${m.note}`, reward: SEA_MARK_REWARD });
    bus.emit({ type: 'toast', text: `Sea mark ${found}/${total} · “${m.note}”` });
    if (found === total) {
      state.cash += SEA_MARK_ALL;
      bus.emit({ type: 'toast', text: `All ${total} sea marks · +${SEA_MARK_ALL}` });
    }
  }

  debug() { return this.marks.map((m) => ({ id: m.id, x: +m.x.toFixed(1), y: +m.y.toFixed(1), z: +m.z.toFixed(1), found: m.found, where: m.where })); }
}
