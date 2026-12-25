import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { state, bus } from '../core/state';
import { P } from '../core/palette';
import { weathered } from '../render/weathered';
import { seabedHeight } from '../world/terrain';
import type { Gameplay } from './gameplay';

/**
 * Side activities: two repeatable things to do between jobs. Neither is a mission (no brief card, no
 * retry screen); they start where they stand in the world and end with a result line and a little cash.
 *
 *  - THE SALT MILE: a flagged course across the near Floor, raced against the watch. Drive through the
 *    start flags (east of the centre ramp). Brass / silver / tin times, and your own best.
 *  - FERRY TICKETS: the ferry office still sells tickets to ports that can't be reached, and somebody has
 *    to deliver them. Stop at the office post on the Corniche; five doors across the city against the
 *    clock, each door buys a little more time.
 */

// ---------- the Salt Mile ----------
/** gate centres, in order; the first is the start line, the last the finish */
const COURSE: [number, number][] = [
  [-62, 204], [-78, 310], [-14, 466], [96, 566], [72, 706], [168, 812], [312, 708], [392, 440], [250, 356], [112, 204],
];
const GATE_HALF = 9;
const TRIAL = { id: 'salt-mile', title: 'The Salt Mile', limit: 110, brass: 62, silver: 72, tin: 88 };
const TRIAL_PAY = { brass: 600, silver: 350, tin: 150 };

// ---------- ferry tickets ----------
const OFFICE = { x: -124, z: -8.6 };
const DOORS: { name: string; x: number; z: number }[] = [
  { name: 'the cannery sheds', x: -188, z: -144 },
  { name: 'the housing office', x: -92, z: -432 },
  { name: 'the sanatorium steps', x: 196, z: -240 },
  { name: 'the pilot station', x: 4, z: -624 },
  { name: 'the lighthouse', x: 196, z: -192 },
  { name: 'Dilnoza\u2019s kiosk', x: 212, z: -14 },
  { name: 'the dry fish', x: 4, z: -720 },
  { name: 'the crane yard', x: -284, z: -240 },
  { name: 'the east towers', x: 196, z: -528 },
  { name: 'the west steps', x: -380, z: -14 },
  { name: 'the Terraces', x: 100, z: -240 },
  { name: 'the pier head', x: 150, z: -14 },
];
const COURIER = { id: 'ferry-tickets', title: 'Ferry Tickets', drops: 5, start: 30, perDrop: 130 };

type Run =
  | { kind: 'trial'; gate: number; t: number }
  | { kind: 'courier'; route: number[]; i: number; t: number; left: number; earned: number };

export class Activities {
  run: Run | null = null;
  private armed = { trial: true, courier: true };
  private cool = 0;
  private flagMat: THREE.MeshStandardMaterial;
  private posts: THREE.Group;

  constructor(private g: Gameplay, scene: THREE.Scene) {
    // ---- the course, permanently flagged on the salt: somebody still races here ----
    const pole = weathered({ color: P.salt, roughness: 0.8, variation: 0.1, tide: 0, dust: 0.6 });
    this.flagMat = new THREE.MeshStandardMaterial({ color: P.signal, roughness: 0.8, side: THREE.DoubleSide });
    const startMat = new THREE.MeshStandardMaterial({ color: P.sulfur, roughness: 0.8, side: THREE.DoubleSide });
    const poles: THREE.BufferGeometry[] = [], flags: THREE.BufferGeometry[] = [], startFlags: THREE.BufferGeometry[] = [];
    COURSE.forEach(([x, z], i) => {
      const [nx, nz] = COURSE[Math.min(i + 1, COURSE.length - 1)], [bx, bz] = COURSE[Math.max(i - 1, 0)];
      const dx = nx - bx, dz = nz - bz, dl = Math.hypot(dx, dz) || 1;
      const rx = -dz / dl, rz = dx / dl; // across the course
      const ends = i === 0 || i === COURSE.length - 1;
      for (const s of [-1, 1]) {
        const px = x + rx * GATE_HALF * s, pz = z + rz * GATE_HALF * s, gy = seabedHeight(px, pz);
        const h = ends ? 5.2 : 3.6;
        poles.push(new THREE.BoxGeometry(0.1, h + 0.4, 0.1).translate(px, gy + h / 2 - 0.2, pz));
        const f = new THREE.PlaneGeometry(ends ? 1.7 : 1.2, ends ? 1.0 : 0.7).translate(ends ? 0.85 : 0.6, 0, 0);
        f.rotateY(Math.atan2(-dz, dx) + Math.PI / 2 + (s > 0 ? Math.PI : 0)).translate(px, gy + h - 0.5, pz);
        (ends ? startFlags : flags).push(f);
      }
    });
    this.posts = new THREE.Group();
    this.posts.name = 'activities';
    const pm = new THREE.Mesh(mergeGeometries(poles)!, pole); pm.castShadow = true;
    this.posts.add(pm, new THREE.Mesh(mergeGeometries(flags)!, this.flagMat), new THREE.Mesh(mergeGeometries(startFlags)!, startMat));
    // ---- the ferry office post: a ticket-window stand on the promenade ----
    {
      const cobalt = weathered({ color: P.cobalt, roughness: 0.7, variation: 0.12, tide: 0, dust: 0.5 });
      const stand = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.6, 0.12).translate(0, 1.3, 0), pole); stand.castShadow = true;
      const board = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.7, 0.06).translate(0, 2.25, 0), cobalt); board.castShadow = true;
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.1, 0.07).translate(0, 2.02, 0), startMat);
      const grp = new THREE.Group();
      grp.add(stand, board, stripe);
      grp.position.set(OFFICE.x, 0.2, OFFICE.z + 2.2);
      this.posts.add(grp);
    }
    scene.add(this.posts);
    state.activity = null;
    state.records = {};
    state.activityPosts = [
      { id: TRIAL.id, kind: 'trial', title: TRIAL.title, x: COURSE[0][0], z: COURSE[0][1] },
      { id: COURIER.id, kind: 'courier', title: COURIER.title, x: OFFICE.x, z: OFFICE.z },
    ];
  }

  get active() { return !!this.run; }

  /** a mission began, the car was impounded, or the player wandered off: drop the run without ceremony */
  abort(silent = true) {
    if (!this.run) return;
    const id = this.run.kind === 'trial' ? TRIAL.id : COURIER.id;
    this.run = null;
    state.activity = null;
    if (!state.missionId) { state.objective = null; state.missionTimer = null; state.paceNote = null; this.g.props.hideMarker(); }
    if (!silent) bus.emit({ type: 'activity:end', id, ok: false, time: 0, best: state.records?.[id] ?? null, reward: 0, record: false, note: 'Abandoned' });
    this.cool = 3;
  }

  update(dt: number) {
    const g = this.g;
    this.cool -= dt;
    if (this.run && state.missionId) { this.abort(); return; }
    const foot = g.onfoot.active;
    const t = g.car.body.translation();
    const sp = Math.abs(g.car.speed);

    if (!this.run) {
      if (state.missionId || foot || this.cool > 0) return;
      // --- start lines ---
      const [sx, sz] = COURSE[0];
      const dT = Math.hypot(t.x - sx, t.z - sz);
      if (dT > 40) this.armed.trial = true;
      if (this.armed.trial && dT < GATE_HALF && t.y < -2 && sp > 3) { this.startTrial(); return; }
      const dC = Math.hypot(t.x - OFFICE.x, t.z - OFFICE.z);
      if (dC > 30) this.armed.courier = true;
      if (this.armed.courier && dC < 11 && sp < 1.5) {
        if (state.heat === 0) { this.startCourier(); return; }
        this.armed.courier = false;
        bus.emit({ type: 'toast', text: 'Window shut · lose the Authority first' });
      }
      return;
    }

    const r = this.run;
    r.t += dt;
    if (r.kind === 'trial') {
      const left = TRIAL.limit - r.t;
      state.missionTimer = Math.max(0, left);
      const [gx, gz] = COURSE[r.gate];
      if (Math.hypot(t.x - gx, t.z - gz) < GATE_HALF + 2.5) {
        if (r.gate === COURSE.length - 1) { this.finishTrial(r.t); return; }
        bus.emit({ type: 'activity:gate', id: TRIAL.id, index: r.gate, total: COURSE.length - 1 });
        r.gate++;
        this.trialObjective(r.gate);
      }
      state.activity = { id: TRIAL.id, title: TRIAL.title, step: r.gate, steps: COURSE.length - 1, time: r.t, best: state.records?.[TRIAL.id] ?? null };
      // pace note: bearing to the next flags
      const [nx, nz] = COURSE[r.gate];
      state.paceNote = this.bearingNote(t.x, t.z, g.car.yaw, nx, nz);
      if (left <= 0 || t.z < 20) this.endRun(TRIAL.id, false, r.t, 0, t.z < 20 ? 'Left the course' : 'Out of time');
    } else {
      r.left -= dt;
      state.missionTimer = Math.max(0, r.left);
      const d = DOORS[r.route[r.i]];
      if (Math.hypot(t.x - d.x, t.z - d.z) < 13 && !foot) {
        r.i++;
        const pay = COURIER.perDrop + (r.i - 1) * 25;
        r.earned += pay; state.cash += pay;
        bus.emit({ type: 'activity:gate', id: COURIER.id, index: r.i, total: COURIER.drops });
        if (r.i >= r.route.length) {
          const bonus = 300 + Math.min(60, Math.round(r.left)) * 5;
          state.cash += bonus;
          this.endRun(COURIER.id, true, r.t, r.earned + bonus, `All five · ${Math.round(r.left)} s spare`);
          return;
        }
        const nd = DOORS[r.route[r.i]];
        const add = Math.round(6 + Math.hypot(nd.x - d.x, nd.z - d.z) / 15);
        r.left += add;
        bus.emit({ type: 'toast', text: `+${pay} · +${add} s` });
        this.courierObjective(r);
      }
      state.activity = { id: COURIER.id, title: COURIER.title, step: r.i, steps: COURIER.drops, time: r.t, best: state.records?.[COURIER.id] ?? null };
      if (r.left <= 0) this.endRun(COURIER.id, false, r.t, r.earned, `Out of time · ${r.i}/${COURIER.drops}`);
      else if (state.heat >= 3) this.endRun(COURIER.id, false, r.t, r.earned, 'Run over · too much heat');
    }
  }

  private bearingNote(x: number, z: number, yaw: number, tx: number, tz: number) {
    const fx = Math.cos(yaw), fz = -Math.sin(yaw);
    const ox = tx - x, oz = tz - z, od = Math.hypot(ox, oz) || 1;
    const ang = Math.atan2((-fz * ox + fx * oz) / od, (fx * ox + fz * oz) / od);
    const a = Math.abs(ang);
    const dist = Math.round(od / 10) * 10;
    if (a < 0.12) return `FLAT · ${dist}`;
    const side = ang > 0 ? 'RIGHT' : 'LEFT';
    return `${a > 1.1 ? 'SQUARE ' : a > 0.5 ? '' : 'EASY '}${side} · ${dist}`;
  }

  // ---------- Salt Mile ----------
  private startTrial() {
    this.armed.trial = false;
    this.run = { kind: 'trial', gate: 1, t: 0 };
    const best = state.records?.[TRIAL.id];
    bus.emit({ type: 'activity:start', id: TRIAL.id, title: TRIAL.title, brief: `The salt keeps no records. Set one. Brass under ${TRIAL.brass} s.` });
    bus.emit({ type: 'toast', text: `The Salt Mile · ${best ? `best ${best.toFixed(1)} s` : `brass ${TRIAL.brass} s`}` });
    this.trialObjective(1);
  }
  private trialObjective(i: number) {
    const [x, z] = COURSE[i];
    const last = i === COURSE.length - 1;
    state.objective = { id: `${TRIAL.id}:${i}`, title: last ? 'Finish' : `Flags ${i}/${COURSE.length - 1}`, x, z, wx: x, wz: z, kind: 'gate' };
    this.g.props.showMarker(x, z);
  }
  private finishTrial(time: number) {
    const medal = time <= TRIAL.brass ? 'brass' : time <= TRIAL.silver ? 'silver' : time <= TRIAL.tin ? 'tin' : null;
    const prev = state.records?.[TRIAL.id];
    const record = prev == null || time < prev;
    const reward = (medal ? TRIAL_PAY[medal] : 50) + (record && prev != null ? 100 : 0);
    state.cash += reward;
    if (record) state.records = { ...state.records, [TRIAL.id]: +time.toFixed(2) };
    const note = `${time.toFixed(1)} s${medal ? ' · ' + medal : ''}${record && prev != null ? ' · new best' : ''}`;
    this.endRun(TRIAL.id, true, time, reward, note, record);
  }

  // ---------- ferry tickets ----------
  private startCourier() {
    this.armed.courier = false;
    // five doors, each a real drive from the last
    const route: number[] = [];
    let px = OFFICE.x, pz = OFFICE.z;
    for (let k = 0; k < COURIER.drops; k++) {
      const pool = DOORS.map((d, i) => ({ i, d: Math.hypot(d.x - px, d.z - pz) })).filter((c) => !route.includes(c.i) && c.d > 150 && c.d < 520);
      const pick = pool.length ? pool[Math.floor(Math.random() * pool.length)].i : DOORS.findIndex((_, i) => !route.includes(i));
      route.push(pick); px = DOORS[pick].x; pz = DOORS[pick].z;
    }
    const first = DOORS[route[0]];
    const left = COURIER.start + Math.round(Math.hypot(first.x - OFFICE.x, first.z - OFFICE.z) / 15);
    this.run = { kind: 'courier', route, i: 0, t: 0, left, earned: 0 };
    bus.emit({ type: 'activity:start', id: COURIER.id, title: COURIER.title, brief: 'Five tickets for ships that will not sail. Five doors. The clock is real.' });
    bus.emit({ type: 'toast', text: 'Ferry tickets · five doors' });
    this.courierObjective(this.run);
  }
  private courierObjective(r: Extract<Run, { kind: 'courier' }>) {
    const d = DOORS[r.route[r.i]];
    state.objective = { id: `${COURIER.id}:${r.i}`, title: `Ticket ${r.i + 1}/${COURIER.drops}`, hint: d.name.replace(/^the /, 'The '), x: d.x, z: d.z, kind: 'deliver' };
    this.g.props.showMarker(d.x, d.z);
    this.g.missions.routeTo(d.x, d.z);
  }

  private endRun(id: string, ok: boolean, time: number, reward: number, note: string, record = false) {
    if (id === COURIER.id && ok) {
      const prev = state.records?.[id];
      record = prev == null || time < prev;
      if (record) state.records = { ...state.records, [id]: +time.toFixed(1) };
    }
    this.run = null;
    state.activity = null;
    state.objective = null; state.missionTimer = null; state.paceNote = null;
    this.g.props.hideMarker();
    this.g.missions.routeTo(null);
    this.cool = 4;
    const title = id === TRIAL.id ? TRIAL.title : COURIER.title;
    bus.emit({ type: 'activity:end', id, ok, time, best: state.records?.[id] ?? null, reward, record, note });
    bus.emit({ type: 'toast', text: `${title} · ${note}${reward ? ` · +${reward}` : ''}` });
  }

  debug() { return { run: this.run, course: COURSE, office: OFFICE, doors: DOORS, records: state.records }; }
}
