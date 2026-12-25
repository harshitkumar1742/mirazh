/**
 * Port-paperwork HUD (art direction §2.7), flat ink, no shadows. At rest, while driving, there
 * is the minimap, the speed on a ferry ticket, and nothing else. The rest arrives when it matters
 * and leaves again:
 *  - the compass strip (top) only while there is somewhere to go: bearing ticks, a flag, the
 *    objective in a few words and the distance; the co-driver's call takes the line over
 *  - the signal hoist (top right) only while the Authority is involved: one harbour signal flag
 *    run up the halyard per level of pursuit, and one word
 *  - money on the ticket for a few seconds after it changes; the clock only on a timed job
 *  - punched stubs above the ticket for things measured: a jump, a slide, a close pass, a sea mark
 *  - telegram tape, top left, for one-line notices
 */
import { state, bus, type Objective } from '../core/state';
import { h, esc, place, grouped, inkStamp } from './paper';
import { Minimap } from './minimap';
import { tickRecord, fmtTime } from './record';
import { prefs } from './prefs';
import { Coach } from './coach';

const DEG_PX = 4;

export const ICONS: Record<NonNullable<Objective['icon']>, string> = {
  ship: '<path d="M1 10h14l-2.4 3.6H3.4z M5 10V6.5h5V10 M7 6.5V4h2v2.5"/>',
  crane: '<path d="M3 15V3h1.6v12 M3 3h11 M4.6 5.2 9 3 M12.4 3v5 M11.4 8h2v1.6h-2z M1.5 15h5"/>',
  diver: '<path d="M2.5 12.5c3-7 8-9.5 11.5-9.5 M10.4 1.8l3.6 1.2-1.4 3.4 M2 14.5h12"/><circle cx="3.2" cy="11" r="1.3"/>',
  tower: '<path d="M4 15V2h8v13 M6 4.5h1 M9 4.5h1 M6 7.5h1 M9 7.5h1 M6 10.5h1 M9 10.5h1 M2 15h12"/>',
  lighthouse: '<path d="M5.4 15 6.6 5h2.8l1.2 10z M6 3h4v2H6z M8 1v2 M2 3.2 5 4 M14 3.2 11 4 M3 15h10"/>',
  pool: '<ellipse cx="8" cy="10" rx="6.5" ry="3"/><path d="M4 10h2.5 M8.5 10.5h3"/>',
  pier: '<path d="M2 5h12 M4 5v9 M8 5v9 M12 5v9 M1 11h14"/>',
};

function guessIcon(o: Objective): NonNullable<Objective['icon']> {
  if (o.icon) return o.icon;
  const t = `${o.hint ?? ''} ${o.title}`.toLowerCase();
  if (/diver|mural|mosaic/.test(t)) return 'diver';
  if (/crane|gantry|dock|cannery/.test(t)) return 'crane';
  if (/ship|freighter|trawler|ferry|hull|wreck/.test(t)) return 'ship';
  if (/light/.test(t)) return 'lighthouse';
  if (/pool|brine|salt/.test(t)) return 'pool';
  if (/pier|wall|corniche/.test(t)) return 'pier';
  return 'tower';
}
export const icon = (k: NonNullable<Objective['icon']>, cls = '') =>
  `<svg class="glyph ${cls}" viewBox="0 0 16 16" aria-hidden="true">${ICONS[k]}</svg>`;

/**
 * Harbour signal flags, one per level of pursuit, run up the halyard in this order.
 * Our own code book (not the international one): each flag is two flat inks and reads at 40 px.
 */
const FLAGS = [
  // 1 · sulfur, ink ball: "you have been seen"
  '<rect class="f-y" width="46" height="30"/><circle class="f-k" cx="23" cy="15" r="7.5"/>',
  // 2 · red and salt halves: "stop your vessel"
  '<rect class="f-w" width="46" height="30"/><rect class="f-r" width="23" height="30"/>',
  // 3 · red, salt cross: "units converging"
  '<rect class="f-r" width="46" height="30"/><path class="f-w" d="M18 0h10v10h18v10H28v10H18V20H0V10h18z"/>',
  // 4 · sulfur and red, quartered on the diagonals: "gates closed"
  '<rect class="f-y" width="46" height="30"/><path class="f-r" d="M0 0 23 15 0 30z M46 0 23 15 46 30z"/>',
  // 5 · red and salt bars: "all units"
  '<rect class="f-r" width="46" height="30"/><rect class="f-w" y="6" width="46" height="6"/><rect class="f-w" y="18" width="46" height="6"/>',
];
/** toasts the sim also sends as events that have their own stub: printed once, as the stub */
const STUBBED = /^(Sea mark \d|Slide · |Close pass|Paint-close)/;

const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const compassOf = (yaw: number) => ((((90 - (yaw * 180) / Math.PI) % 360) + 360) % 360);

export class Hud {
  private root: HTMLElement;
  private brg: HTMLElement;
  private track: HTMLElement;
  private tapeWin: HTMLElement;
  private flag: HTMLElement;
  private objRow: HTMLElement;
  private objDist: HTMLElement;
  private mast: HTMLElement;
  private mastSvg: SVGSVGElement;
  private mastCap: HTMLElement;
  private wflag!: HTMLElement;
  private driftStub!: HTMLElement;
  private actStub!: HTMLElement;
  private warnStub!: HTMLElement;
  private radioStub!: HTMLElement;
  private radioKey = '';
  private radioTimer = 0;
  private mastBar: HTMLElement;
  private pace: HTMLElement;
  private paceNo = 0;
  private ticket: HTMLElement;
  private cashV: HTMLElement;
  private speedV: HTMLElement;
  private stubT: HTMLElement;
  private holes: SVGCircleElement[] = [];
  private tape: HTMLElement;
  private speak!: HTMLElement;
  private mini!: Minimap;
  private lastT = performance.now();
  private speakKey = '';
  private stubs!: HTMLElement;
  private take: HTMLElement;

  private last = { cash: -1, heat: -1, phase: '', drift: -1, act: '', warn: false, obj: '', note: null as string | null, timer: -99, kmh: -1, jobs: -1, deg: -999, search: -1, take: false, dist: -1 };
  private jobsCounted = 0;
  private takeKey = '';
  private paidTimer = 0;
  private coach!: Coach;

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = '';
    root.classList.add('hud');

    // --- bearing card: the tape, backed, with the single objective line beneath
    this.brg = h('div', 'h-brg');
    this.brg.innerHTML = `
      <div class="brg-win"><div class="brg-track"></div><div class="brg-flag brg-way"><span class="fl">✕</span></div><div class="brg-flag brg-obj"><span class="fl"></span></div></div>
      <div class="brg-lubber"></div>
      <div class="brg-row"><span class="call"></span><span class="obj"></span><span class="obj-d mono"></span></div>`;
    this.track = this.brg.querySelector('.brg-track')!;
    this.tapeWin = this.brg.querySelector('.brg-win')!;
    this.flag = this.brg.querySelector('.brg-obj')!;
    this.wflag = this.brg.querySelector('.brg-way')!;
    this.objRow = this.brg.querySelector('.obj')!;
    this.objDist = this.brg.querySelector('.obj-d')!;
    this.pace = this.brg.querySelector('.call')!;
    let ticks = '';
    const cards: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    for (let rep = -1; rep <= 1; rep++) {
      for (let d = 0; d < 360; d += 5) {
        const x = (d + rep * 360) * DEG_PX;
        const c = cards[d];
        const cls = c ? (d % 90 === 0 ? 'k' : 'k2') : d % 15 === 0 ? 'm' : '';
        ticks += `<i class="${cls}" style="left:${x}px">${c ? `<b>${c}</b>` : d % 30 === 0 ? `<s>${String(d).padStart(3, '0')}</s>` : ''}</i>`;
      }
    }
    this.track.innerHTML = ticks;

    // --- signal hoist (only while the Authority is involved): mast, yard, halyard, flags, one word
    this.mast = h('div', 'h-sig');
    this.mast.innerHTML = `
      <svg viewBox="0 0 170 196" class="sig-svg" aria-hidden="true">
        <path class="spar halo" d="M152 2V194 M92 10H160"/><path class="spar" d="M152 2V194 M92 10H160"/>
        <line class="halyard" x1="113" y1="10" x2="113" y2="188"/>
        <g class="flags"></g>
      </svg>
      <div class="sig-tag"><b class="f">PURSUIT</b></div>
      <div class="sig-bar"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>`;
    this.mastSvg = this.mast.querySelector('.sig-svg')!;
    this.mastCap = this.mast.querySelector('.sig-tag')!;
    this.mastBar = this.mast.querySelector('.sig-bar')!;

    // --- the ticket: fare + speed + tear-off departure stub
    this.ticket = h('div', 'h-ticket');
    this.ticket.innerHTML = `
      <svg class="tk-bg" viewBox="0 0 400 116" preserveAspectRatio="none" aria-hidden="true">
        <defs><mask id="tk-holes" maskUnits="userSpaceOnUse">
          <rect x="0" y="0" width="400" height="116" fill="#fff"/>
          ${Array.from({ length: 10 }, (_, i) => `<circle cx="0" cy="${6 + i * 11.6}" r="3.6" fill="#000"/>`).join('')}
          <circle cx="292" cy="0" r="7" fill="#000"/><circle cx="292" cy="116" r="7" fill="#000"/>
          <g class="punches"></g>
        </mask></defs>
        <rect x="0" y="0" width="400" height="116" class="tk-card" mask="url(#tk-holes)"/>
        <line x1="292" y1="10" x2="292" y2="106" class="tk-perf"/>
      </svg>
      <div class="tk-tex"></div>
      <div class="tk-main">
        <div class="tk-speed"><span class="v">0</span><span class="l">KM/H</span></div>
        <div class="tk-fare"><span class="tk-cash"><span class="v">0</span></span></div>
      </div>
      <div class="tk-stub"><span class="st mono"></span></div>`;
    this.stubs = h('div', 'h-stubs');
    this.cashV = this.ticket.querySelector('.tk-cash .v')!;
    this.speedV = this.ticket.querySelector('.tk-speed .v')!;
    this.stubT = this.ticket.querySelector('.st')!;
    this.tape = h('div', 'h-tape');
    this.take = h('div', 'stub h-take', `<b class="k">F</b><span>TAKE</span>`);
    this.speak = h('div', 'stub h-take h-speak', `<b class="k">E</b><span>TALK</span>`);
    this.driftStub = h('div', 'stub score live', `<b class="v">0</b><span class="air"><span class="k">SLIDE</span></span>`);
    this.actStub = h('div', 'stub act live');
    this.warnStub = h('div', 'stub warn live', `<span class="k">ENGINE FAILING</span>`);
    // the car radio: the station's name for a few seconds after it changes (audio/radio.ts writes state.radio)
    this.radioStub = h('div', 'stub radio live', `<span class="k">V · RADIO</span><b class="st"></b>`);
    this.stubs.append(this.take, this.speak, this.warnStub, this.radioStub, this.actStub, this.driftStub);
    const foot = h('div', 'h-foot');
    foot.append(this.ticket, this.stubs);

    root.append(this.brg, this.mast, foot, this.tape);
    this.mini = new Minimap(root);
    this.coach = new Coach(root);

    bus.on((e) => {
      if (e.type === 'mission:complete') this.jobsCounted++;
      if (e.type === 'toast') this.toast(e.text);
      if (e.type === 'impact' && e.strength > 0.35) place(this.root, 'jolt');
      if (e.type === 'jump' && e.air >= 0.4) this.jumpStub(e.distance, e.air);
      if (e.type === 'drift') this.stub('score', `<b class="v">${grouped(e.score)}</b><span class="air"><span class="mono">+${grouped(e.bonus)}</span><span class="k">SLIDE</span></span>`);
      if (e.type === 'nearmiss') this.stub('score near', `<b class="v">${e.chain > 1 ? `×${e.chain}` : '1'}</b><span class="air"><span class="mono">+${grouped(e.bonus)}</span><span class="k">CLOSE PASS</span></span>`, 2200);
      if (e.type === 'quarry:hit') this.stub('score', `<b class="v">${e.hits}<small>/${e.need}</small></b><span class="air"><span class="k">RAMS</span></span>`, 2600);
      if (e.type === 'seamark') this.stub('mark', `<b class="v">${e.found}<small>/${e.total}</small></b><span class="air"><span class="k">SEA MARK · +${grouped(e.reward)}</span><span class="boxes">${Array.from({ length: e.total }, (_, i) => `<i class="${i < e.found ? 'x' : ''}"></i>`).join('')}</span></span>`, 4000);
      if (e.type === 'activity:gate') place(this.actStub, 'punched');
    });
  }

  /** Telegram tape, top-left: pasted strips of capitals. */
  toast(text: string) {
    if (STUBBED.test(text)) return;
    const strip = h('div', 'tape-strip', esc(text.toUpperCase()));
    strip.style.setProperty('--tr', `${(Math.random() - 0.5) * 1.6}deg`);
    this.tape.appendChild(strip);
    place(strip);
    setTimeout(() => { strip.classList.add('lifted'); setTimeout(() => strip.remove(), 160); }, 3600);
    while (this.tape.children.length > 3) this.tape.firstElementChild!.remove();
  }

  update() {
    const s = state;
    const L = this.last;

    // bearing
    const deg = compassOf(s.heading);
    if (Math.abs(deg - L.deg) > 0.05) {
      this.track.style.transform = `translate3d(${(-deg * DEG_PX).toFixed(1)}px,0,0)`;
      L.deg = deg;
    }

    // what the compass points at: the engagement; failing that the driver's own chart mark;
    // failing that whoever in town is asking for them
    const way = s.waypoint ?? null;
    const o: Objective | null = s.objective
      ?? (way ? { id: 'way', title: 'Your mark', x: way.x, z: way.z } : null)
      ?? (s.lead && !s.onFoot ? { id: `lead:${s.lead.npc}`, title: `See ${s.lead.name}`, x: s.lead.x, z: s.lead.z } : null);
    const objKey = o ? `${o.id}|${o.title}` : '';
    if (objKey !== L.obj) {
      L.obj = objKey;
      if (o) {
        const ic = guessIcon(o);
        this.flag.querySelector('.fl')!.innerHTML = o.id === 'way' ? '✕' : icon(ic);
        this.objRow.innerHTML = `<span class="t">${esc(o.title)}</span>`;
        requestAnimationFrame(() => this.fitObj());
        place(this.brg, 'nudge');
      } else { this.objRow.innerHTML = ''; this.objDist.textContent = ''; }
      this.brg.classList.toggle('has-obj', !!o);
      this.flag.classList.toggle('pencil', o?.id === 'way');
      L.dist = -1;
    }
    const lim = ((this.tapeWin.offsetWidth || 500) / 2 - 18) / DEG_PX;
    const aim = (el: HTMLElement, x: number, z: number) => {
      const dx = x - s.player.x, dz = z - s.player.z;
      const rel = wrap180((((Math.atan2(dx, -dz) * 180) / Math.PI) + 360) % 360 - deg);
      const off = Math.abs(rel) > lim;
      el.style.transform = `translate3d(${(Math.max(-lim, Math.min(lim, rel)) * DEG_PX).toFixed(1)}px,0,0)`;
      el.classList.toggle('off', off);
      el.classList.toggle('l', off && rel < 0);
      el.classList.toggle('r', off && rel > 0);
      return Math.hypot(dx, dz);
    };
    if (o) {
      // the compass points along the route (wx/wz: next waypoint or the nearest ramp), else at the target
      const dist = aim(this.flag, o.wx ?? o.x, o.wz ?? o.z);
      const d = Math.round((o.wx != null ? Math.hypot(o.x - s.player.x, o.z - s.player.z) : dist) / 10) * 10;
      if (d !== L.dist) { L.dist = d; this.objDist.textContent = d < 1000 ? `${d} M` : `${(d / 1000).toFixed(1)} KM`; }
    }
    // the driver's own mark keeps a second, pencilled flag on the tape while an engagement holds the line
    const second = !!way && !!s.objective;
    this.wflag.classList.toggle('on', second);
    if (second) aim(this.wflag, way!.x, way!.z);

    // signal hoist
    const heat = Math.max(0, Math.min(5, Math.round(s.heat)));
    if (heat !== L.heat || s.heatPhase !== L.phase) {
      const raised = heat > L.heat && L.heat >= 0;
      if (heat !== L.heat) this.drawMast(heat, raised);
      const search = s.heatPhase === 'search';
      this.mast.classList.toggle('on', heat > 0);
      this.mast.classList.toggle('search', search);
      this.mast.classList.toggle('pursuit', s.heatPhase === 'pursuit');
      this.mastCap.querySelector('.f')!.textContent = search ? 'SEARCHING' : s.heatPhase === 'pursuit' ? 'PURSUIT' : 'REPORTED';
      if (heat > 0 && L.heat <= 0) place(this.mast);
      L.heat = heat; L.phase = s.heatPhase;
    }
    const sp = s.heatPhase === 'search' ? Math.round((s.searchProgress ?? 0) * 10) : -1;
    if (sp !== L.search) {
      L.search = sp;
      this.mastBar.querySelectorAll('i').forEach((el, i) => el.classList.toggle('x', i < sp));
    }

    // departure stub
    const t = s.missionTimer;
    const tk = t == null ? -1 : Math.ceil(t);
    if (tk !== L.timer) {
      L.timer = tk;
      this.ticket.classList.toggle('timed', t != null);
      if (t != null) {
        const m = Math.floor(Math.max(0, tk) / 60), sec = Math.max(0, tk) % 60;
        this.stubT.textContent = `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
        this.ticket.classList.toggle('late', tk <= 10);
        if (tk <= 10) place(this.stubT, 'flip');
      } else this.stubT.textContent = '';
    }

    // pace note
    if (s.paceNote !== L.note) {
      L.note = s.paceNote;
      if (s.paceNote) this.showPace(s.paceNote);
      else this.pace.innerHTML = '';
      this.brg.classList.toggle('has-call', !!s.paceNote);
    }

    // fare
    if (s.cash !== L.cash) {
      const delta = L.cash >= 0 ? s.cash - L.cash : 0;
      L.cash = s.cash;
      this.cashV.innerHTML = grouped(s.cash);
      if (delta !== 0) {
        this.stampDelta(delta);
        // the money shows for a few seconds after it changes, then the ticket is speed alone again
        this.ticket.classList.add('paid');
        clearTimeout(this.paidTimer);
        this.paidTimer = window.setTimeout(() => this.ticket.classList.remove('paid'), 4200);
      }
    }
    const jobs = Math.min(10, s.jobsDone ?? this.jobsCounted);
    if (jobs !== L.jobs) {
      this.holes.forEach((c, i) => (c.style.display = i < jobs ? '' : 'none'));
      if (L.jobs >= 0 && jobs > L.jobs) place(this.ticket, 'punched');
      L.jobs = jobs;
    }

    // speed
    const kmh = Math.round(Math.abs(s.kmh));
    if (kmh !== L.kmh) { L.kmh = kmh; this.speedV.textContent = String(kmh); }

    // speak prompt: names who you would talk to
    const sk = s.speakTarget ? s.speakTarget.name : '';
    if (sk !== this.speakKey) {
      this.speakKey = sk;
      this.speak.classList.toggle('on', !!sk);
      if (sk) place(this.speak);
    }
    // on foot the ticket stops counting speed and says where you are standing
    this.ticket.classList.toggle('walking', !!s.onFoot);
    const nowT = performance.now();
    const dt = Math.min(0.1, (nowT - this.lastT) / 1000);
    this.mini.update(dt);
    tickRecord(dt);
    this.coach.update(dt);
    this.lastT = nowT;

    // a slide being scored: the stub counts while it lasts
    const dr = s.drift ? Math.round(s.drift.score / 10) * 10 : -1;
    if (dr !== L.drift) {
      if (dr >= 0) this.driftStub.querySelector('.v')!.textContent = grouped(dr);
      if ((dr >= 0) !== (L.drift >= 0)) { this.driftStub.classList.toggle('on', dr >= 0); if (dr >= 0) place(this.driftStub); }
      L.drift = dr;
    }
    // a side activity in progress: its clock, gate count and the time to beat
    const a = s.activity ?? null;
    const aKey = a ? `${a.id}|${a.step}|${Math.floor(a.time * 10)}` : '';
    if (aKey !== L.act) {
      if (a) this.actStub.innerHTML = `<b class="v mono">${fmtTime(a.time)}</b><span class="air"><span class="k">${esc(a.title.toUpperCase())}${a.steps > 1 ? ` · ${Math.min(a.step + 1, a.steps)} OF ${a.steps}` : ''}</span><span class="mono">${a.best != null ? `TO BEAT ${fmtTime(a.best)}` : 'NO TIME SET'}</span></span>`;
      if (!!a !== !!L.act) { this.actStub.classList.toggle('on', !!a); if (a) place(this.actStub); }
      L.act = aKey;
    }
    const warn = !s.onFoot && s.carHealth != null && s.carHealth < 0.35;
    if (warn !== L.warn) { L.warn = warn; this.warnStub.classList.toggle('on', warn); if (warn) place(this.warnStub); }
    const rk = s.radio?.station ?? '';
    if (rk !== this.radioKey) {
      this.radioKey = rk;
      clearTimeout(this.radioTimer);
      this.radioStub.classList.toggle('on', !!rk);
      if (rk) { this.radioStub.querySelector('.st')!.textContent = rk.toUpperCase(); place(this.radioStub); this.radioTimer = window.setTimeout(() => this.radioStub.classList.remove('on'), 6000); }
    }
    const take = !!s.canTake && !s.speakTarget;
    const takeKey = take ? (s.takeLabel ?? '') : '';
    if (take !== L.take || takeKey !== this.takeKey) {
      L.take = take; this.takeKey = takeKey;
      this.take.querySelector('.k')!.textContent = s.takeKey ?? 'F';
      this.take.classList.toggle('on', take);
      if (take) place(this.take);
    }

    const dusk = s.tod > 0.8 || s.tod < 0.12;
    this.root.classList.toggle('dusk', dusk);
    document.body.classList.toggle('dusk', dusk);
    document.body.classList.toggle('night', s.tod > 1.0);
  }

  /** One flag run up the halyard per level; the empty toggles below show how far it can go. */
  private drawMast(heat: number, raised: boolean) {
    const g = this.mastSvg.querySelector('.flags')!;
    let svg = '';
    for (let i = 0; i < 5; i++) {
      const y = 18 + i * 34;
      svg += i < heat
        ? `<g class="fl${raised && i === heat - 1 ? ' hoist' : ''}" transform="translate(90 ${y})"><rect class="f-halo" x="-2" y="-2" width="50" height="34"/>${FLAGS[i]}<rect class="f-edge" width="46" height="30"/></g>`
        : `<circle class="toggle" cx="113" cy="${y + 15}" r="2.5"/>`;
    }
    g.innerHTML = svg;
  }

  /** The co-driver's call, printed into the compass strip's band, action first. */
  private showPace(note: string) {
    const parts = note.split(/\s*[·|•]\s*/).filter(Boolean);
    const head = parts[0] ?? note;
    const up = head.toUpperCase();
    const dm = up.match(/\b(LEFT|RIGHT)\b/);
    const nm = up.match(/\b(?:LEFT|RIGHT)\s*(\d)\b/) ?? up.match(/\b(\d)\s*(?:LEFT|RIGHT)\b/);
    const dir = dm ? (dm[1] === 'LEFT' ? -1 : 1) : 0;
    const sev = nm ? parseInt(nm[1], 10) : /HAIRPIN/.test(note.toUpperCase()) ? 1 : /SQUARE/.test(up) ? 2 : /EASY|FLAT/.test(up) ? 6 : 4;
    this.paceNo++;
    this.pace.innerHTML = `${dir ? this.paceGlyph(dir, sev) : '<span class="pc-glyph"><svg viewBox="0 0 60 60"><path d="M30 54V8 M20 18 30 6 40 18"/></svg></span>'}
      <span class="pc-head">${esc(head.toUpperCase())}</span>${parts.length > 1 ? `<span class="pc-sub">${parts.slice(1).map((p) => esc(p.toUpperCase())).join(' · ')}</span>` : ''}`;
    place(this.pace);
    this.fitCall();
  }

  /** The objective line never truncates: the title steps down in size, then the hint drops. */
  private fitObj() {
    const t = this.objRow.querySelector<HTMLElement>('.t');
    if (!t) return;
    let size = 22;
    t.style.fontSize = `${size}px`;
    const over = () => this.objRow.scrollWidth > this.objRow.clientWidth + 1;
    while (over() && size > 13) { size -= 1; t.style.fontSize = `${size}px`; }
  }

  /** Scale the call to fit by font size (never by transform, which smears type). */
  private fitCall() {
    const head = this.pace.querySelector<HTMLElement>('.pc-head');
    if (!head) return;
    let size = 38;
    head.style.fontSize = `${size}px`;
    while (this.pace.scrollWidth > this.pace.clientWidth + 1 && size > 22) { size -= 2; head.style.fontSize = `${size}px`; }
  }

  /** A punched stub above the ticket: something measured (a jump, a slide, a close pass, a sea mark). */
  private stub(cls: string, html: string, ms = 2600) {
    const st = h('div', `stub ${cls}`, html);
    this.stubs.append(st);
    place(st);
    setTimeout(() => { st.classList.add('lifted'); setTimeout(() => st.remove(), prefs.calm ? 0 : 140); }, ms);
    const all = this.stubs.querySelectorAll('.stub:not(.live):not(.h-take)');
    for (let i = 0; i < all.length - 3; i++) all[i].remove();
  }
  private jumpStub(distance: number, air: number) {
    this.stub('jump', `<b class="v">${Math.max(0, Math.round(distance))}<small>M</small></b><span class="air"><span class="mono">${air.toFixed(2)} S</span><span class="k">AIRBORNE</span></span>`);
  }

  /** Rally corner glyph: severity 1 (hairpin) … 6 (flat), drawn as the bend itself. */
  private paceGlyph(dir: number, sev: number) {
    const turn = (7 - Math.max(1, Math.min(6, sev))) / 6;
    const ang = (24 + turn * 146) * (Math.PI / 180);
    const r = 32 - turn * 16;
    const sx = 30 - dir * (4 + turn * 10);
    const startY = 54, bendY = 32;
    const ox = sx + dir * r;
    const ex = ox - dir * r * Math.cos(ang);
    const ey = bendY - r * Math.sin(ang);
    const tx = dir * Math.sin(ang), ty = -Math.cos(ang);
    const nx = Math.cos(ang), ny = dir * Math.sin(ang);
    const f = (n: number) => n.toFixed(1);
    const a1 = `${f(ex - tx * 9 + nx * 6)} ${f(ey - ty * 9 + ny * 6)}`;
    const a2 = `${f(ex - tx * 9 - nx * 6)} ${f(ey - ty * 9 - ny * 6)}`;
    return `<span class="pc-glyph"><svg viewBox="0 0 60 60" aria-hidden="true">
      <path d="M${f(sx)} ${startY} L${f(sx)} ${bendY} A ${f(r)} ${f(r)} 0 ${ang > Math.PI ? 1 : 0} ${dir > 0 ? 1 : 0} ${f(ex)} ${f(ey)}"/>
      <path class="ah" d="M${a1} L${f(ex)} ${f(ey)} L${a2}"/>
    </svg><b>${sev}</b></span>`;
  }

  /** Remittance stamped onto the ticket itself, in cobalt (stamps are the only cobalt). */
  private stampDelta(delta: number) {
    const st = h('div', `tk-stamp ${delta < 0 ? 'neg' : ''}`, `${delta > 0 ? '+' : '−'}${grouped(Math.abs(delta))}`);
    st.style.setProperty('--rot', `${-9 + Math.random() * 7}deg`);
    inkStamp(st);
    this.ticket.querySelectorAll('.tk-stamp').forEach((o) => o.remove());
    this.ticket.appendChild(st);
    place(st);
    setTimeout(() => st.remove(), 2600);
  }
}
