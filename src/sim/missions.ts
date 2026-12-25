import * as THREE from 'three';
import { state, bus } from '../core/state';
import { P } from '../core/palette';
import { MISSIONS, PROCESSION, type Action, type Mission, type Step } from './missionData';
const VERA_FACE = { x: -880, z: 600 }; // he stands facing his boat
import { costField, paceNote, isOnFloor, nextWaypoint, roundCall } from './roads';
import { JUMPS } from '../world/debris';
import { JUMP, dressChairman, dressCortege } from './props';
import { seabedHeight } from '../world/terrain';
import type { Gameplay } from './gameplay';
import { NISHITA, breakClaw, dropBridge, resetNishita, isClawBroken, nishitaPhysics } from '../world/nishita';
import type { VehicleKind } from '../world/carMesh';

interface Snapshot { kind: VehicleKind; paint: number; x: number; y: number; z: number; yaw: number; heat: number }

/**
 * Small data-driven mission runner. Interprets MISSIONS (missionData.ts): one active step at a
 * time, actions on start/done, objective + rally pace notes written to `state`, checkpoints with
 * restart on impound or timer fail, and a checkpoint-skip debug key for the live demo (§5: F9).
 */
export class MissionRunner {
  m: Mission | null = null;
  i = 0;
  private stepT = 0;
  private slideT = 0;
  private camT = 0;
  /** seconds into the bridge-drop cut (-1 = not running) */
  private bridgeCam = -1;
  private ramHintT = 0;
  /** 'ram' steps: the claw the marker points at. Any unbroken claw counts when hit, so the order is the player's. */
  private ramIdx = -1;
  private ramPick() {
    if (this.ramIdx >= 0 && !isClawBroken(this.ramIdx)) return this.ramIdx;
    // nearest unbroken claw to where the car will be in a moment (so it favours the one ahead, not the one behind)
    const t = this.g.car.body.translation(), v = this.g.car.body.linvel();
    let best = -1, bd = Infinity;
    NISHITA.claws.forEach((c, j) => { if (isClawBroken(j)) return; const d = Math.hypot(c.x - t.x - v.x * 1.5, c.z - t.z - v.z * 1.5); if (d < bd) { bd = d; best = j; } });
    return (this.ramIdx = best);
  }
  private bridgeHeat = 0;
  private briefAcked = false;
  private sinceStart = 0;
  private chatterDone = new Set<number>();
  private timedDone = new Set<number>();
  private boarding = false;
  private dropping = false;
  private doneJobs = new Set<string>();
  private todTween: { from: number; to: number; t: number; dur: number } | null = null;
  private slideRot = 0;
  private slideYaw = 0;
  private slideGrace = 0;
  private field: Float64Array | null = null;
  private fieldFor = '';
  private noteT = 0;
  private snap: Snapshot | null = null;
  private wasAir = false;
  private takeoffZ = 0;
  private maxAir = 0;
  private nextT = -1;
  private nextId: string | null = null;
  /** between jobs: drive to the next job-giver (a marker and an objective), and the job starts on arrival */
  private meet: { id: string; x: number; z: number; who: string; line: string } | null = null;
  get meeting() { return !!this.meet; }
  private sayQ: { a: Extract<Action, { do: 'say' }>; t: number }[] = [];

  constructor(private g: Gameplay) {
    nishitaPhysics(g.d.RAPIER, g.d.world); // Nishita Bridge: dunes, claws and (later) the dropped span
    addEventListener('keydown', (e) => { if (e.code === 'KeyR' && this.pendingRetry && state.mode === 'play') this.retry(); });
    bus.on((e) => {
      if (e.type === 'impound' && this.m) this.fail('Impounded');
      if (e.type === 'brief:ack') this.briefAcked = true;
    });
    // ?mission=m2 launches straight into a job (demo launcher)
    const q = new URLSearchParams(location.search).get('mission');
    if (q && MISSIONS[q]) setTimeout(() => this.start(q), 300);
  }

  /**
   * What an NPC says when you speak to them: their own lines, or mission-aware ones (Anzor offers M3,
   * waits while you're busy, and remembers afterwards). undefined = the NPC's default lines.
   */
  npcLines(n: { id: string; missionId?: string; lines: string[] }): string[] | undefined {
    const def = this.jobOf(n.id);
    if (!def || !def.giver) return undefined;
    const gv = def.giver;
    if (this.doneJobs.has(def.id)) return gv.done;
    if (this.m && this.m.id === def.id) return undefined;
    // a teaser until they're available, or while you're on another job
    if (this.m) return gv.busy;
    if (!this.doneJobs.has(gv.after)) return gv.tease;
    return gv.offer.length ? gv.offer : n.lines;
  }
  /** the job this NPC gives on foot, if any */
  private jobOf(npc: string) { return Object.values(MISSIONS).find((m) => m.giver && m.steps[0]?.kind === 'talk' && m.steps[0].npc === npc); }
  /** a conversation finished (on foot) */
  onTalkDone(id: string) {
    const s = this.step;
    if (s?.kind === 'talk' && s.npc === id) { this.stepDone(); return; }
    if (id === 'teodor') this.g.juice.repair();
    // speaking to a job-giver when you're free starts their job (the talk step is the conversation just had)
    if (!this.m && !this.pendingRetry) {
      const def = this.jobOf(id);
      if (def && !this.doneJobs.has(def.id) && this.doneJobs.has(def.giver!.after)) { this.g.activities.abort(); this.start(def.id, false, true); if (this.step?.kind === 'talk') this.stepDone(); }
    }
  }

  /** free roam: a job-giver who is waiting for you (the compass may point there) */
  lead(): { npc: string; name: string; x: number; y: number; z: number } | null {
    if (this.m || this.pendingRetry || this.nextId) return null;
    for (const def of Object.values(MISSIONS)) {
      if (!def.giver || this.doneJobs.has(def.id) || !this.doneJobs.has(def.giver.after)) continue;
      const st = def.steps[0];
      const c = st.npc ? this.g.onfoot.npcCharacter(st.npc) : null;
      const q = c ? c.group.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(st.x ?? 0, 0, st.z ?? 0);
      return { npc: st.npc!, name: def.speaker, x: q.x, y: q.y, z: q.z };
    }
    return null;
  }

  /**
   * Route guidance for something that is not a mission (side activities, a lead): the compass waypoint and
   * the pace notes follow the road graph to this point. null stops.
   */
  private free: { x: number; z: number } | null = null;
  routeTo(x: number | null, z?: number) { this.free = x == null ? null : { x, z: z! }; }

  /** debug/tests: treat a job as already done (e.g. unlock M3 without playing M1) */
  markDone(id: string) { this.doneJobs.add(id); }

  /** tag of the car the current step wants you to take (F prefers it) */
  takeLabel(): string | undefined { const s = this.step; return s?.kind === 'take' ? s.label : undefined; }
  takeTag(): string | undefined { const s = this.step; return s?.kind === 'take' ? s.tag : undefined; }

  get step(): Step | null { return this.m ? this.m.steps[this.i] ?? null : null; }

  /** chained: the story carries on where you are. inPlace: given on foot, no teleport either */
  start(id: string, chained = false, inPlace = false) {
    const m = MISSIONS[id];
    if (!m) return;
    this.pendingRetry = null;
    this.briefAcked = false; this.sinceStart = 0;
    if (this.nextId === id) this.nextId = null;
    this.abort();
    this.m = m;
    state.missionId = id;
    this.g.heat.clear();
    // chained jobs ease the light along (the day is the story's clock); direct launches cut straight to it
    if (m.tod != null && !state.nightLock) { if (chained) this.todTween = { from: state.tod, to: m.tod, t: 0, dur: 12 }; else { this.todTween = null; this.g.d.setTod(m.tod); } }
    this.g.activities.abort();
    if (m.startAt && !chained && !inPlace) { // chained jobs keep you where you are, in the car you have
      const s = m.startAt;
      this.g.spawnPlayerCar(s.kind, s.paint, { x: s.x, y: s.y, z: s.z, yaw: THREE.MathUtils.degToRad(s.yaw) });
    }
    bus.emit({ type: 'mission:start', id, title: m.title, brief: m.brief, portrait: m.portrait, speaker: m.speaker });
    this.enter(0);
  }

  /** stop without reward (switching missions) */
  abort() {
    this.g.camOverride = null;
    if (!this.m) return;
    this.endProcession(true);
    this.g.props.showPennants(false);
    this.clearMissionCars();
    this.g.heat.floor = 0; this.g.heat.locked = false;
    this.g.quarry.clear();
    this.m = null;
    this.sayQ = [];
    state.missionId = null; state.objective = null; state.paceNote = null; state.missionTimer = null;
    this.g.props.hideMarker();
    this.g.props.showTarget(null);
    this.g.props.showPip(null); this.g.props.showArc(null); this.g.props.keepStaff = false;
    state.coach = null; state.slideStep = null;
  }

  private enter(i: number) {
    const m = this.m!;
    this.i = i;
    this.stepT = 0; this.slideT = 0; this.slideRot = 0; this.maxAir = 0; this.wasAir = false;
    this.chatterDone = new Set(); this.timedDone = new Set(); this.boarding = false; this.dropping = false;
    const s = m.steps[i];
    this.g.props.showPip(null); this.g.props.showArc(null); this.g.props.keepStaff = false;
    state.coach = null; state.slideStep = null; this.slideTries = 0;
    if (!s) return this.complete();
    if (s.checkpoint) this.snapshot();
    for (const a of s.start ?? []) this.run(a);
    if (s.kind === 'chase' && s.quarry) this.g.quarry.spawn(s.quarry);
    this.setObjective();
    if (i > 0) bus.emit({ type: 'checkpoint', id: m.id, index: i, title: s.title });
  }

  private setObjective() {
    const s = this.step!;
    this.g.props.showTarget(null);
    const pos = this.targetPos(s);
    state.objective = pos ? { id: `${this.m!.id}:${this.i}`, title: s.title, hint: s.hint, x: pos.x, z: pos.z, icon: s.icon } : { id: `${this.m!.id}:${this.i}`, title: s.title, hint: s.hint, x: state.player.x, z: state.player.z, icon: s.icon };
    if (state.objective) state.objective.kind = s.kind;
    if (pos && s.kind !== 'take' && s.kind !== 'lose' && s.kind !== 'talk' && s.kind !== 'board' && s.kind !== 'chase') this.g.props.showMarker(pos.x, pos.z); else this.g.props.hideMarker();
    if (s.kind === 'slide' && pos) { this.g.props.showArc(pos); this.g.props.keepStaff = true; state.coach = { kind: 'slide', tries: 0, ok: false }; state.slideStep = { active: true, tries: 0, ok: false }; }
  }

  private targetPos(s: Step): { x: number; z: number } | null {
    if (s.kind === 'take' && s.tag) { const c = this.g.traffic.byTag(s.tag); return c ? { x: c.x, z: c.z } : null; }
    if (s.kind === 'chase') { const q = this.g.quarry.pos(); return q ? { x: q.x, z: q.z } : null; }
    if ((s.kind === 'talk' || s.kind === 'board') && s.npc) {
      const c = this.g.onfoot.npcCharacter(s.npc);
      if (c) { const q = c.group.getWorldPosition(new THREE.Vector3()); return { x: q.x, z: q.z }; }
    }
    if (s.kind === 'ram') { const c = NISHITA.claws[this.ramPick()]; if (c) return { x: c.x, z: c.z }; }
    if (s.x != null && s.z != null) return { x: s.x, z: s.z };
    return null;
  }

  private stepDone() {
    const s = this.step!;
    // lines from the finished step that haven't started yet are dropped: the story moved on
    this.sayQ = this.sayQ.filter((q) => q.t > 0);
    for (const q of this.sayQ) q.t = Math.max(q.t, (q.a.seconds ?? 5) - 0.2);
    for (const a of s.done ?? []) this.run(a);
    this.enter(this.i + 1);
  }

  /** procession, cortège and mission cars off the board (pooled meshes are stripped of their dressing) */
  private clearMissionCars() {
    this.endProcession(true);
    for (const tag of ['m0-estate', 'chairman', 'cortege-1', 'cortege-2', 'm4-van']) {
      const c = this.g.traffic.byTag(tag);
      if (c) { stripDressing(c.mesh.group); this.g.traffic.remove(c); }
    }
  }

  private complete() {
    const m = this.m!;
    this.doneJobs.add(m.id);
    for (const tag of ['cortege-1', 'cortege-2']) { const c = this.g.traffic.byTag(tag); if (c) { stripDressing(c.mesh.group); this.g.traffic.remove(c); } }
    state.cash += m.reward - this.rewardCut; this.rewardCut = 0;
    state.jobsDone = (state.jobsDone ?? 0) + 1;
    bus.emit({ type: 'mission:complete', id: m.id, reward: m.reward, note: m.certificate });
    const next = m.next;
    this.g.heat.floor = 0; this.g.heat.locked = false;
    this.m = null;
    state.missionId = null; state.objective = null; state.paceNote = null; state.missionTimer = null;
    this.g.props.hideMarker();
    this.g.props.showPennants(false);
    if (next) {
      if (m.id === 'm0') {
        // you are standing with Oda: her next job follows straight on, in place
        this.nextId = next; this.nextT = 6;
        state.objective = { id: `${next}:pre`, title: 'Oda has another job for you', hint: 'Listen', x: -188, z: -144, kind: 'lead' } as unknown as typeof state.objective;
        return;
      }
      this.nextId = next;
      this.nextT = m.id === 'm1' ? 28 : 5;
      // say what comes next, so the gap after a result never feels like the game has stopped
      const nm = MISSIONS[next];
      if (nm) state.objective = { id: `${next}:pre`, title: `Next job: ${nm.title}`, hint: 'Starting…', kind: 'reach' } as unknown as typeof state.objective;
    }
    // somebody new will talk to you now
    for (const def of Object.values(MISSIONS)) if (def.giver?.after === m.id && !this.doneJobs.has(def.id)) bus.emit({ type: 'toast', text: `${def.speaker} wants a word` });
  }

  /** a failed job waits for R: "R · TRY AGAIN" (UI listens for mission:retry), then restarts from its first step */
  private pendingRetry: string | null = null;
  /** title of the job waiting on R after a fail, if any (free-roam objective line) */
  get retryTitle() { return this.pendingRetry ? MISSIONS[this.pendingRetry]?.title ?? null : null; }
  private slideTries = 0;
  private rewardCut = 0;
  private fail(reason: string) {
    this.g.camOverride = null;
    const m = this.m;
    if (!m) return;
    bus.emit({ type: 'mission:fail', id: m.id, reason });
    bus.emit({ type: 'mission:retry', id: m.id, reason });
    this.failedAt = this.i;
    this.abort();
    this.g.heat.clear();
    this.pendingRetry = m.id;
  }
  /** step index the last fail happened at (retry skips a scripted 'take' opening you already did) */
  private failedAt = 0;
  /** R pressed after a fail (also callable from UI / tests) */
  retry() {
    const id = this.pendingRetry;
    if (!id) return;
    this.pendingRetry = null;
    this.start(id);
    // a job given in conversation doesn't make you have the conversation twice
    if (this.step?.kind === 'talk') this.stepDone();
    // failed after the car was already stolen (M2: impounded in the Terraces, fell off the pier): don't make the
    // player wait a minute for the procession again; start at the wheel of the car, the chase on
    else if (this.failedAt > 0 && this.step?.kind === 'take' && this.step.tag && this.g.traffic.byTag(this.step.tag)) this.skip();
    this.failedAt = 0;
  }

  private snapshot() {
    const c = this.g.car;
    const t = c.body.translation();
    this.snap = { kind: c.kind, paint: this.g.mesh.paintMat.color.getHex(), x: t.x, y: t.y, z: t.z, yaw: c.yaw, heat: state.heat };
  }

  onSwap(kind: VehicleKind, tag?: string) {
    void kind;
    const s = this.step;
    if (s?.kind === 'take' && tag && tag === s.tag) this.stepDone();
  }
  onImpound() { /* handled via bus */ }

  /** F9 / ]: jump to the next step (live-demo safety net) */
  skip() {
    const s = this.step;
    if (!s) return;
    const m = this.m!;
    if (s.kind === 'talk') { this.stepDone(); return; }
    if (s.kind === 'board' && s.npc) {
      const c = this.g.onfoot.npcCharacter(s.npc);
      if (this.g.onfoot.active) this.g.onfoot.forceIntoCar();
      if (c) this.g.onfoot.seatPassenger(s.npc, c);
      this.stepDone();
      return;
    }
    if (s.kind === 'take' && s.tag) {
      const c = this.g.traffic.byTag(s.tag);
      if (c) {
        const { kind, paint, x, z, yaw } = c;
        this.g.traffic.remove(c);
        this.g.spawnPlayerCar(kind, paint, { x: x + 0, y: 0.7, z, yaw });
      }
      this.stepDone();
      return;
    }
    if (s.kind === 'chase') {
      // the van, stopped, right ahead of you
      const q = this.g.quarry;
      const t = this.g.car.body.translation();
      if (q.v) { const yaw = this.g.car.yaw; q.v.reset(new THREE.Vector3(t.x + Math.cos(yaw) * 12, t.y + 0.6, t.z - Math.sin(yaw) * 12), yaw); q.stopped = true; }
      return;
    }
    if (s.kind === 'ram') { this.ramClaw(this.ramPick()); return; }
    if (s.kind === 'lose') { this.g.heat.floor = 0; this.g.heat.locked = false; this.g.heat.clear(); this.stepDone(); return; }
    if (s.kind === 'jump') {
      // put the car on the pier, lined up and fast: the jump plays out for real
      this.g.spawnPlayerCar(this.g.car.kind, this.g.mesh.paintMat.color.getHex(), { x: JUMP.x, y: JUMP.deckY + 0.7, z: JUMP.zDeck + 10, yaw: -Math.PI / 2 });
      this.g.car.body.setLinvel({ x: 0, y: 0, z: 30 }, true);
      return;
    }
    if (s.x != null && s.z != null) {
      // drop the car just short of the target, facing it
      const t = this.g.car.body.translation();
      const ang = Math.atan2(-(s.z - t.z), s.x - t.x);
      const floor = isOnFloor(s.z);
      const back = s.tag === 'onto-floor' ? -8 : Math.min(18, (s.r ?? 14) * 0.5);
      const x = s.x - Math.cos(ang) * back, z = s.z + Math.sin(ang) * back;
      this.g.spawnPlayerCar(this.g.car.kind, this.g.mesh.paintMat.color.getHex(), { x, y: floor ? -4 : 0.7, z, yaw: ang });
      if (floor) this.g.car.reset();
    }
    if (s.kind === 'slide') this.stepDone();
    void m;
  }

  private ramClaw(idx: number) {
    const p = breakClaw(idx);
    this.ramIdx = -1;
    if (p) {
      const lv = this.g.car.body.linvel(), sp = Math.hypot(lv.x, lv.z) || 1;
      this.g.sparks.burst(p.x, p.y, p.z, lv.x / sp, lv.z / sp, 46, 9);
      this.g.d.kick(0.7);
      bus.emit({ type: 'impact', strength: 0.4 });
      for (let i = 0; i < 14; i++) this.g.emitPlume?.(p.x + (Math.random() - 0.5) * 3, p.y - 1.6, p.z + (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 6, 1 + Math.random() * 3, (Math.random() - 0.5) * 6);
    }
    this.stepDone();
  }

  // ---------- actions ----------
  private run(a: Action) {
    switch (a.do) {
      case 'say': this.sayQ.push({ a, t: 0 }); break;
      case 'heat': this.g.heat.set(a.n); break;
      case 'heatClear': this.g.heat.floor = 0; this.g.heat.locked = false; this.g.heat.clear(); break;
      case 'alarm': this.g.heat.spawnNear(a.k); break;
      case 'addTime': if (state.missionTimer != null) { state.missionTimer += a.s; bus.emit({ type: 'toast', text: `+${a.s} s` }); } break;
      case 'heatFloor': this.g.heat.floor = a.n; if (a.lock != null) this.g.heat.locked = a.lock; break;
      case 'tod': if (!state.nightLock) this.todTween = { from: state.tod, to: a.t, t: 0, dur: 20 }; break; // night sailing keeps its night // a designed transition, not a jump
      case 'timer': state.missionTimer = a.s; break;
      case 'parked': if (!this.g.traffic.byTag(a.tag)) this.g.traffic.spawnParked(a.kind, a.paint, a.x, a.z, a.yaw, a.tag, 0.02, a.opts); break;
      case 'brokenStart': this.g.breakCar(); break;
      case 'quiet': this.g.traffic.clearQuiet(a.x, a.z, a.r); break;
      case 'unquiet': this.g.traffic.quiet = null; break;
      case 'procession': this.startProcession(); break;
      case 'endProcession': this.endProcession(false); break;
      case 'pennants': this.g.props.showPennants(a.on); break;
      case 'player': this.g.spawnPlayerCar(a.kind, a.paint, { x: a.x, y: a.y, z: a.z, yaw: a.yaw }); break;
      case 'toast': bus.emit({ type: 'toast', text: a.text }); break;
      case 'bridgeReset': resetNishita(); this.ramIdx = -1; break;
      case 'bridgeDrop': {
        dropBridge();
        // the authored cut: low on the salt beside the cut, both leaves coming down across the frame
        this.g.props.hideMarker();
        this.g.camOverride = {
          pos: new THREE.Vector3(NISHITA.x + 64, seabedHeight(NISHITA.x + 64, NISHITA.z + 30) + 2.4, NISHITA.z + 30),
          look: new THREE.Vector3(NISHITA.x, NISHITA.deckY + 3, NISHITA.z),
        };
        this.bridgeCam = 0; this.bridgeHeat = a.heat ?? 0;
        break;
      }
    }
  }

  private startProcession() {
    if (this.g.traffic.byTag('chairman')) return;
    const z = PROCESSION.z;
    const path = (x0: number) => [new THREE.Vector2(x0, z), new THREE.Vector2(PROCESSION.endX, z)];
    // the cortège, front to back: escort, dressed saloon, the Chairman, dressed estate, escort
    const x0 = PROCESSION.startX - 20;
    this.g.traffic.spawnScripted('patrol', P.salt, path(x0), PROCESSION.speed, 'escort-a');
    const c1 = this.g.traffic.spawnScripted('sedan', P.salt, path(x0 + 9.5), PROCESSION.speed, 'cortege-1');
    const ch = this.g.traffic.spawnScripted('ceremonial', P.ink, path(x0 + 20), PROCESSION.speed, 'chairman');
    const c2 = this.g.traffic.spawnScripted('estate', P.salt, path(x0 + 30.5), PROCESSION.speed, 'cortege-2');
    this.g.traffic.spawnScripted('patrol', P.salt, path(x0 + 40), PROCESSION.speed, 'escort-b');
    dressChairman(ch.mesh.group);
    dressCortege(c1.mesh.group); dressCortege(c2.mesh.group);
    for (const tag of ['escort-a', 'escort-b']) this.g.traffic.byTag(tag)?.mesh.beacon?.set(true);
  }

  /** the take: escorts become real pursuit units right where they are */
  private endProcession(silent: boolean) {
    // the cortège stops dead where it is; on a silent end (abort/fail) it is cleared away
    for (const tag of ['cortege-1', 'cortege-2']) {
      const c = this.g.traffic.byTag(tag);
      if (!c) continue;
      if (silent) { stripDressing(c.mesh.group); this.g.traffic.remove(c); } else c.cruise = 0;
    }
    for (const tag of ['escort-a', 'escort-b']) {
      const c = this.g.traffic.byTag(tag);
      if (!c) continue;
      const { x, z, yaw } = c;
      this.g.traffic.remove(c);
      if (!silent) this.g.heat.spawnUnitAt(x, z, yaw + Math.PI);
    }
  }

  private autoStarted = false;

  update(dt: number) {
    if (this.todTween && state.nightLock) this.todTween = null;
    if (this.todTween) {
      const tw = this.todTween;
      tw.t = Math.min(tw.dur, tw.t + dt);
      this.g.d.setTod(THREE.MathUtils.lerp(tw.from, tw.to, THREE.MathUtils.smootherstep(tw.t / tw.dur, 0, 1)));
      if (tw.t >= tw.dur) this.todTween = null;
    }
    // a fresh game (menu → play) opens on the tutorial; harness/debug URLs (?shot, ?nohud, ?mission, ?free) don't
    if (!this.autoStarted) {
      this.autoStarted = true;
      const q = new URLSearchParams(location.search);
      if (!['shot', 'nohud', 'mission', 'free'].some((k) => q.has(k)) && !this.m) this.start('m0');
    }
    // between jobs: arrive at the job-giver and the next job begins
    if (this.meet && !this.m) {
      const mt = this.meet;
      const foot = this.g.onfoot.active;
      const p = foot ? this.g.onfoot.pos() : this.g.car.body.translation();
      state.paceNote = null; // the title, not a pace note, is what matters here
      if (!state.objective) state.objective = { id: `${mt.id}:meet`, title: 'Meet Oda at the sea wall', hint: 'Back up the ramp', x: mt.x, z: mt.z, wx: mt.x, wz: mt.z, kind: 'reach' } as unknown as typeof state.objective;
      if (Math.hypot(p.x - mt.x, p.z - mt.z) < 18 && state.heat === 0) {
        this.meet = null;
        this.g.props.hideMarker();
        this.start(mt.id, true);
        this.sayQ.push({ a: { do: 'say', speaker: mt.who, portrait: 'pilot', text: mt.line, seconds: 7 }, t: 0 });
      }
    }
    // chained missions
    if (this.nextId) {
      this.nextT -= dt;
      // waits through a side job (M3) or a chase, then the story picks up again
      if (this.nextT <= 0 && !this.m && !this.pendingRetry && !this.g.onfoot.talk && !this.g.activities.active) {
        if (state.heat === 0) { const id = this.nextId; this.nextId = null; this.start(id, true); } else this.nextT = 2;
      }
    }
    // dialogue queue: one line at a time
    if (this.sayQ.length) {
      const q = this.sayQ[0];
      if (q.t === 0) bus.emit({ type: 'dialogue', speaker: q.a.speaker, text: q.a.text, portrait: q.a.portrait, seconds: q.a.seconds ?? 5 });
      q.t += dt;
      if (q.t > (q.a.seconds ?? 5) + 0.4) this.sayQ.shift();
    }
    // spinning procession beacons
    for (const tag of ['escort-a', 'escort-b']) { const c = this.g.traffic.byTag(tag); if (c?.mesh.beacon) c.mesh.beacon.spin.rotation.y += dt * 2.5; }

    // Nishita Bridge drop: hold the cut until the leaves have landed, then one kick and back to the car
    if (this.bridgeCam >= 0) {
      const was = this.bridgeCam;
      this.bridgeCam += dt;
      // the camera is on the bridge, not the car: bring the car to a stop instead of letting it run on blind
      // (it used to carry on into the south abutment during the cut, and the patrols arrived on a wedged car)
      this.g.d.input.override = { throttle: 0, brake: 1, steer: 0, handbrake: false };
      if (was < 2.3 && this.bridgeCam >= 2.3) { this.g.d.kick(1); bus.emit({ type: 'impact', strength: 0.5 }); }
      if (this.bridgeCam > 4.4) {
        this.bridgeCam = -1; this.g.camOverride = null; this.g.d.input.override = null;
        if (this.bridgeHeat && this.m) { this.g.heat.set(this.bridgeHeat); this.g.heat.spawnNear(this.bridgeHeat); }
        this.bridgeHeat = 0;
      }
    }
    const s = this.step;
    if (!s || !this.m) { this.freeRoute(dt); return; }
    this.stepT += dt;
    const car = this.g.car;
    const t = car.body.translation();

    this.sinceStart += dt;
    // the clock only runs once the brief has been read (UI: brief:ack), with a fallback if no card shows
    if (state.missionTimer != null && (this.briefAcked || this.sinceStart > 30)) {
      state.missionTimer = Math.max(0, state.missionTimer - dt);
      if (state.missionTimer <= 0) { state.missionTimer = null; this.fail('Out of time'); return; }
    }

    // the pip over whoever, or whatever, this step is about
    if (s.kind === 'talk' || s.kind === 'board') {
      const c = s.npc ? this.g.onfoot.npcCharacter(s.npc) : null;
      if (c && !this.boarding) { const q = c.group.getWorldPosition(new THREE.Vector3()); this.g.props.showPip({ x: q.x, y: q.y + 2.45, z: q.z }); } else this.g.props.showPip(null);
    } else if (s.kind === 'take') {
      const tc = s.tag ? this.g.traffic.byTag(s.tag) : undefined;
      this.g.props.showPip(tc ? { x: tc.x, y: tc.y + (tc.kind === 'van' ? 3.6 : 2.3), z: tc.z } : null);
    } else if (s.kind === 'chase') {
      const q = this.g.quarry.pos();
      this.g.props.showPip(q ? { x: q.x, y: q.y + 4.0, z: q.z } : null);
    }
    // keep moving targets on the strip
    if (s.kind === 'take') {
      const pos = this.targetPos(s);
      if (pos && state.objective) { state.objective.x = pos.x; state.objective.z = pos.z; }
      const tc = s.tag ? this.g.traffic.byTag(s.tag) : undefined;
      this.g.props.showTarget(tc ? { x: tc.x, y: tc.y, z: tc.z } : null);
      if (!pos && this.stepT > 1) { this.fail('The car is gone'); return; }
    }

    // completion
    const d = s.x != null && s.z != null ? Math.hypot(t.x - s.x, t.z - s.z) : Infinity;
    // lines on the way, and timed beats
    (s.chatter ?? []).forEach((c, k) => {
      if (this.chatterDone.has(k)) return;
      if ((c.after != null && this.stepT >= c.after) || (c.near != null && d < c.near)) {
        this.chatterDone.add(k);
        this.sayQ.push({ a: { do: 'say', speaker: c.speaker ?? this.m!.speaker, portrait: c.portrait ?? this.m!.portrait, text: c.text, seconds: 6 }, t: 0 });
      }
    });
    (s.timed ?? []).forEach((tm, k) => { if (!this.timedDone.has(k) && this.stepT >= tm.after) { this.timedDone.add(k); this.run(tm.action); } });

    if (s.kind === 'chase') {
      const q = this.g.quarry;
      const pos = q.pos();
      if (pos && state.objective) { state.objective.x = pos.x; state.objective.z = pos.z; }
      this.g.props.showTarget(pos ? { x: pos.x, y: pos.y, z: pos.z } : null);
      if (q.escaped) { this.fail('The van got away'); return; }
      if (q.stopped && !q.active) { this.stepDone(); return; }
      if (!q.active && this.stepT > 1) { this.fail('The van got away'); return; }
    }

    switch (s.kind) {
      case 'talk': break; // completed by onTalkDone
      case 'board': {
        // when you've stopped a car near them, the NPC walks to the passenger door and gets in
        const c = s.npc ? this.g.onfoot.npcCharacter(s.npc) : null;
        if (!c) break;
        const q = c.group.getWorldPosition(new THREE.Vector3());
        const near = Math.hypot(q.x - t.x, q.z - t.z) < 40;
        const ready = !this.g.onfoot.active && Math.abs(car.speed) < 1.5 && near;
        if (ready && !this.boarding) {
          this.boarding = true;
          const grp = this.g.mesh.group; grp.updateMatrixWorld(true);
          const door = grp.localToWorld(new THREE.Vector3(0, 0, 1.9));
          this.g.onfoot.walkTo(s.npc!, c, door, 1.5, () => {
            if (this.step !== s) return;
            this.g.onfoot.seatPassenger(s.npc!, c);
            this.stepDone();
          });
        } else if (this.boarding && (!near || Math.abs(car.speed) > 3)) {
          // drove off: he stops and waits
          this.boarding = false;
          this.g.onfoot.walkers = this.g.onfoot.walkers.filter((w) => w.id !== s.npc);
          c.setAction('idle');
        }
        if (this.g.onfoot.active && this.stepT > 1 && Math.floor(this.stepT) % 15 === 0 && this.stepT % 1 < dt) bus.emit({ type: 'toast', text: 'Bring a car' });
        break;
      }
      case 'drop': {
        if (!this.dropping && d < (s.r ?? 30) && Math.abs(car.speed) < 2 && !this.g.onfoot.active) {
          this.dropping = true;
          const c = this.g.onfoot.unseatPassenger();
          if (!c || !s.at) { this.stepDone(); break; }
          const at = s.at;
          this.g.onfoot.walkTo(s.npc ?? '', c, new THREE.Vector3(at.x, 0, at.z), 1.1, () => {
            c.setAction('idle');
            c.group.rotation.y = Math.atan2(-(VERA_FACE.z - at.z), VERA_FACE.x - at.x);
            if (this.step === s) this.stepDone();
          });
        }
        break;
      }
      case 'reach':
        if (s.tag === 'onto-floor') {
          // done the moment the wheels touch salt at the foot of a ramp
          if (t.z > 66 && t.y < -4 && car.grounded >= 2) this.stepDone();
        } else if (d < (s.r ?? 14) && (s.tag !== 'floor' || t.y < -3)) this.stepDone();
        break;
      case 'ram': {
        // hit the claw at speed: it lets go. Too slow and the car just stops against it.
        // (s.claw is the count so far: step n is done once more than n claws are open, whichever they were)
        if (NISHITA.claws.filter((_, j) => isClawBroken(j)).length > (s.claw ?? 0)) { this.stepDone(); break; }
        const sp = Math.hypot(car.speed, car.lat);
        this.ramHintT -= dt;
        for (let j = 0; j < NISHITA.claws.length; j++) {
          if (isClawBroken(j)) continue;
          const c = NISHITA.claws[j];
          if (Math.hypot(c.x - t.x, c.z - t.z) >= 4.7) continue;
          if (sp > 6.9) this.ramClaw(j);
          else if (this.ramHintT <= 0) { this.ramHintT = 4; bus.emit({ type: 'toast', text: 'Too slow · back up and hit it above 25 km/h' }); }
          break;
        }
        break;
      }
      case 'lose':
        if (state.heat === 0 && this.stepT > 0.5 && this.bridgeCam < 0) this.stepDone();
        break;
      case 'slide': {
        // one continuous slide: enough angle, held long enough, rotating the car at least 70°
        const sliding = d < (s.r ?? 60) && car.slip > 0.4 && Math.hypot(car.speed, car.lat) > 7;
        const y = car.yaw;
        if (sliding) {
          let dy = y - this.slideYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
          this.slideT += dt; this.slideRot += dy; this.slideGrace = 0.35;
        } else if ((this.slideGrace -= dt) <= 0 && this.slideT > 0) {
          if (this.slideT > 0.25) {
            // a real attempt that fell short; three of those is close enough for a first lesson
            this.slideTries++;
            state.coach = { kind: 'slide', tries: this.slideTries, ok: false }; state.slideStep = { active: true, tries: this.slideTries, ok: false };
            if (this.slideTries >= 3) { this.rewardCut = 100; state.coach = { kind: 'slide', tries: this.slideTries, ok: true }; state.slideStep = { active: true, tries: this.slideTries, ok: true }; bus.emit({ type: 'toast', text: 'Close enough' }); this.stepDone(); break; }
            bus.emit({ type: 'toast', text: 'Hold Space longer' });
          }
          this.slideT = 0; this.slideRot = 0;
        }
        this.slideYaw = y;
        if (this.slideT >= (s.seconds ?? 1) && Math.abs(this.slideRot) > 0.5) {
          state.coach = { kind: 'slide', tries: this.slideTries, ok: true }; state.slideStep = { active: true, tries: this.slideTries, ok: true };
          bus.emit({ type: 'toast', text: 'Clean slide' });
          this.stepDone();
        }
        break;
      }
      case 'jump': {
        const air = car.airTime;
        if (air > 0.15 && !this.wasAir) {
          this.wasAir = true; this.takeoffZ = t.z;
          // the authored cut: a locked-off telephoto from the salt beside the pier end; the car crosses the frame
          if (t.z > JUMP.zEnd - 6) {
            const cz = JUMP.zEnd + 30;
            this.g.props.hideMarker(); // the frame belongs to the car
            this.g.camOverride = {
              pos: new THREE.Vector3(JUMP.x + 72, seabedHeight(JUMP.x + 72, cz) + 2.0, cz + 6),
              look: new THREE.Vector3(JUMP.x, JUMP.deckY - 2.5, cz),
            };
            this.camT = 0;
          }
        }
        if (this.g.camOverride && (this.camT += dt) > 4.5) this.g.camOverride = null;
        if (this.wasAir) this.maxAir = Math.max(this.maxAir, air);
        if (this.wasAir && car.grounded >= 2) {
          this.wasAir = false;
          if (this.g.camOverride) {
            // cut back on the landing frame: one impact kick and a burst of salt
            this.g.camOverride = null;
            this.g.d.kick(0.9);
            const lv = car.body.linvel();
            for (let i = 0; i < 36; i++) this.g.emitPlume?.(t.x + (Math.random() - 0.5) * 4, t.y - 0.2, t.z + (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 10 + lv.x * 0.15, 1.5 + Math.random() * 4, (Math.random() - 0.5) * 10 + lv.z * 0.15);
          }
          if (this.maxAir > 0.8 && t.z > JUMP.zEnd) {
            bus.emit({ type: 'jump', air: this.maxAir, distance: t.z - this.takeoffZ });
            bus.emit({ type: 'toast', text: `${(t.z - this.takeoffZ).toFixed(0)} m jump` });
            this.stepDone();
            break;
          }
          this.maxAir = 0;
        }
        // hidden assist (§5): anything above 90 km/h on the deck makes the jump
        if (Math.abs(t.x - JUMP.x) < JUMP.w / 2 && t.z > JUMP.zDeck && t.z < JUMP.zEnd && t.y > JUMP.deckY - 0.6 && car.speed > 20) {
          const lv = car.body.linvel();
          const want = 37;
          if (lv.z < want) car.body.setLinvel({ x: lv.x * 0.9, y: lv.y, z: Math.min(want, lv.z + 30 * dt) }, true);
          // keep it straight and centred on the narrow deck
          const av = car.body.angvel();
          car.body.setAngvel({ x: av.x, y: av.y * 0.9, z: av.z }, true);
          const lv2 = car.body.linvel();
          car.body.setLinvel({ x: lv2.x * 0.9 + (JUMP.x - t.x) * 0.6 * dt * 10, y: lv2.y, z: lv2.z }, true);
        }
        // fell off the side or stopped short on the Floor: restart from the checkpoint
        if (t.z > JUMP.zDeck + 4 && t.z < JUMP.zEnd - 4 && t.y < -3.5 && !this.wasAir && this.stepT > 2) this.fail('Fell off the pier');
        break;
      }
    }

    // pace notes, ~3 per second
    this.noteT -= dt;
    if (this.noteT <= 0 && this.step) {
      this.noteT = 0.33;
      state.paceNote = this.g.onfoot.active ? null : this.computeNote(this.step, t.x, t.z, car.yaw); // no rally calls on foot
      // the compass follows the route, never straight through a wall
      let tp = this.targetPos(this.step);
      // the pier jump: its marker is out past the pier end (a Floor point), which sent the compass to the
      // nearest ramp instead. From the land the way there is the pier mouth on the Corniche, then straight out.
      if (tp && this.step.kind === 'jump' && state.player.y > -2 && state.player.z < JUMP.zDeck && Math.abs(state.player.x - JUMP.x) > JUMP.w / 2) tp = { x: JUMP.x, z: -14 };
      if (tp && state.objective) {
        const key = `${Math.round(tp.x / 10)},${Math.round(tp.z / 10)}`;
        if (!this.field || this.fieldFor !== key) { this.field = costField(tp.x, tp.z); this.fieldFor = key; }
        const p = state.player;
        const w = nextWaypoint(p.x, p.z, p.y, state.heading, tp.x, tp.z, this.field);
        state.objective.wx = w.x; state.objective.wz = w.z;
        if (this.step.kind === 'jump' && Math.abs(p.x - JUMP.x) <= JUMP.w / 2 + 4 && p.y > -2) { state.objective.wx = JUMP.x; state.objective.wz = JUMP.zEnd + 50; } // on the pier (or at its mouth): straight out
      }
    }
  }

  /** compass waypoint + pace notes toward routeTo()'s point while no job is running */
  private freeRoute(dt: number) {
    const f = this.free;
    if (!f || !state.objective) return;
    this.noteT -= dt;
    if (this.noteT > 0) return;
    this.noteT = 0.33;
    const key = `${Math.round(f.x / 10)},${Math.round(f.z / 10)}`;
    if (!this.field || this.fieldFor !== key) { this.field = costField(f.x, f.z); this.fieldFor = key; }
    const p = state.player;
    const w = nextWaypoint(p.x, p.z, p.y, state.heading, f.x, f.z, this.field);
    state.objective.wx = w.x; state.objective.wz = w.z;
    state.paceNote = this.g.onfoot.active ? null : paceNote(p.x, p.z, this.g.car.yaw, f.x, f.z, this.field).text;
  }

  private computeNote(s: Step, x: number, z: number, yaw: number): string | null {
    for (const n of s.notes ?? []) if (Math.hypot(x - n.x, z - n.z) < n.r) return n.text;
    // the sand-drift kickers on the Floor get a call when you're lined up on one
    const fx = Math.cos(yaw), fz = -Math.sin(yaw);
    for (const j of JUMPS) {
      const ox = j.x - x, oz = j.z - z, d = Math.hypot(ox, oz);
      if (d < 90 && d > 6 && (ox * fx + oz * fz) / d > 0.92) return `JUMP · ${roundCall(d)} · DON'T LIFT`;
    }
    if (s.kind === 'lose') return state.heatPhase === 'search' ? 'STAY UNSEEN · KEEP MOVING' : 'BREAK THEIR LINE · TURN OFF';
    if (s.kind === 'chase') {
      const q = this.g.quarry.pos();
      if (!q) return null;
      const d = Math.hypot(q.x - x, q.z - z);
      return d < 30 ? 'ALONGSIDE · TURN IN' : `FLAT · ${roundCall(d)}`;
    }
    if (s.kind === 'slide') {
      const d = Math.hypot(x - (s.x ?? 0), z - (s.z ?? 0));
      if (d < (s.r ?? 60)) return 'HANDBRAKE · TURN IN · CATCH IT';
    }
    const pos = this.targetPos(s);
    if (!pos) return null;
    // on open salt only call when it matters: a real correction, or the final approach
    if (isOnFloor(z) && isOnFloor(pos.z)) {
      const fx = Math.cos(yaw), fz = -Math.sin(yaw), ox = pos.x - x, oz = pos.z - z, od = Math.hypot(ox, oz) || 1;
      const ang = Math.abs(Math.atan2((-fz * ox + fx * oz) / od, (fx * ox + fz * oz) / od));
      if (ang < 0.35 && od > 160) return null;
    }
    const key = `${Math.round(pos.x / 10)},${Math.round(pos.z / 10)}`;
    if (!this.field || this.fieldFor !== key) { this.field = costField(pos.x, pos.z); this.fieldFor = key; }
    return paceNote(x, z, yaw, pos.x, pos.z, this.field).text;
  }
}

function stripDressing(g: THREE.Object3D) { const d = g.getObjectByName('dressing'); if (d) g.remove(d); }
