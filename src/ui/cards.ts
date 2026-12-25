/**
 * Paper that lands on screen during play. Every sheet is terse: a player reads it at 80 km/h.
 *  - brief: the job's name, one line, the giver's photograph. Enter (or driving off) docks it.
 *  - dialogue: subtitles, bottom centre under the car: the speaker's photograph, their name, and
 *    the line set word by word at speaking pace, so a job feels voiced without audio.
 *  - result: the payoff, with ceremony: one typed line, the money counted up, then the stamp
 *    slammed across it (mission:complete / mission:fail / impound / activity:end). Enter files it.
 *  - district: an enamel street plate with the name, for two seconds.
 * Priority: while a brief or result is open the HUD and dialogue step aside (body.form-open).
 */
import { state, bus, type GameEvent } from '../core/state';
import { h, esc, place, grouped, inkStamp } from './paper';
import { portraitFor, loadImage } from './manifest';
import { prefs } from './prefs';
import { fmtTime } from './record';

/** Is the speaker one of the town's people standing here (spoken face to face), rather than on the radio? */
const isHere = (speaker: string) => state.speakTarget?.name === speaker || (state.npcs ?? []).some((n) => n.name === speaker);

/** Re-screen a photograph as an ink halftone on the card stock: an ID photo off a duplicator. */
async function halftone(src: string, w = 300, hh = 372): Promise<string | null> {
  const img = await loadImage(src);
  if (!img) return null;
  const a = document.createElement('canvas');
  a.width = w; a.height = hh;
  const g = a.getContext('2d')!;
  const k = Math.max(w / img.width, hh / img.height);
  g.drawImage(img, (w - img.width * k) / 2, (hh - img.height * k) / 2, img.width * k, img.height * k);
  const px = g.getImageData(0, 0, w, hh).data;
  const out = document.createElement('canvas');
  out.width = w; out.height = hh;
  const o = out.getContext('2d')!;
  o.fillStyle = '#ebe3d3'; o.fillRect(0, 0, w, hh);
  o.fillStyle = '#1b1d1f';
  const cell = 5, ang = Math.PI / 4, ca = Math.cos(ang), sa = Math.sin(ang);
  const R = Math.hypot(w, hh);
  for (let v = -R; v < R; v += cell) for (let u = -R; u < R; u += cell) {
    const x = u * ca - v * sa + w / 2, y = u * sa + v * ca + hh / 2;
    if (x < 0 || y < 0 || x >= w || y >= hh) continue;
    const i = (Math.floor(y) * w + Math.floor(x)) * 4;
    const lum = (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255;
    const r = Math.sqrt(1 - Math.min(1, lum * 1.08)) * cell * 0.72;
    if (r > 0.25) { o.beginPath(); o.arc(x, y, r, 0, Math.PI * 2); o.fill(); }
  }
  return out.toDataURL('image/png');
}

export class Cards {
  private layer: HTMLElement;
  private brief: HTMLElement | null = null;
  private briefTimer = 0;
  private dlg: HTMLElement;
  private dlgTimer = 0;
  private result: HTMLElement | null = null;
  private district: HTMLElement;
  private districtTimer = 0;
  private districtTok = 0;
  private districtQueue: { name: string; subtitle?: string }[] = [];
  private seenDistricts = new Set<string>();
  private titles = new Map<string, string>();
  private actTitles = new Map<string, string>();
  private resultBusy = false;
  private resultSkip = false;
  private faces = new Map<string, Promise<string | null>>();
  private msgNo = 0;

  constructor(layer: HTMLElement) {
    this.layer = layer;
    this.dlg = h('div', 'dlg onion');
    this.district = h('div', 'district enamel');
    layer.append(this.dlg, this.district);
    bus.on((e) => this.on(e));
    // the brief docks to a slim slip once the car is moving, so it never covers the road
    setInterval(() => { if (this.brief) this.brief.classList.toggle('slim', Math.abs(state.kmh) > 10 || !!state.onFoot && Math.abs(state.kmh) > 4); }, 200);
    // capture phase, no repeat filter: any Enter press, however quick, acknowledges the brief
    addEventListener('keydown', (e) => {
      // Enter on a certificate: first press finishes the clerk's typing, the second files it
      if (e.code === 'Enter' && !e.repeat && this.result && !this.result.classList.contains('awaiting') && !document.body.classList.contains('in-overlay')) {
        if (this.resultBusy) this.resultSkip = true; else this.liftResult(this.result);
        e.stopImmediatePropagation(); e.preventDefault(); return;
      }
      if (e.code === 'Enter' && this.brief && !document.body.classList.contains('in-overlay') && !document.body.classList.contains('in-menu')) { this.closeBrief(); e.stopImmediatePropagation(); e.preventDefault(); }
    }, true);
    addEventListener('keydown', (e) => {
      if (e.code === 'KeyR' && !e.repeat && this.result?.classList.contains('awaiting')) { this.liftAwaiting(); return; }
      // Enter on a spoken line: lift it and let the speaker go on
      if (e.code === 'Enter' && !e.repeat && this.npcLine && this.dlg.classList.contains('on') && state.mode === 'play') {
        clearTimeout(this.dlgTimer);
        this.dlg.classList.remove('on');
        this.npcLine = false;
        bus.emit({ type: 'dialogue:next' });
        const next = this.dlgQueue.shift();
        if (next) this.showDialogue(next[0], next[1], undefined, next[2]);
        e.stopPropagation();
      }
    });
  }

  private on(e: GameEvent) {
    switch (e.type) {
      case 'mission:retry': this.awaitRetry(); break;
      case 'mission:start': this.liftAwaiting(); this.titles.set(e.id, e.title); { const tok = ++this.briefToken; this.whenWorldShown(() => { if (tok === this.briefToken) this.showBrief(e); }); } break;
      case 'mission:complete': this.showResult('ok', this.titles.get(e.id) ?? e.id, e.reward); break;
      case 'mission:fail': this.showResult('void', e.reason || (this.titles.get(e.id) ?? e.id), 0); break;
      case 'impound': this.showResult('impound', 'Car impounded', e.fine); break;
      case 'activity:start': this.actTitles.set(e.id, e.title); this.whenWorldShown(() => this.showDialogue(e.title, e.brief, undefined, 6)); break;
      case 'activity:end': this.showResult(e.ok ? 'ok' : 'void', `${this.actTitles.get(e.id) ?? e.id}${e.ok ? ` · ${fmtTime(e.time)}` : ''}`, e.reward, e.ok ? (e.record ? 'RECORD' : 'TIMED') : 'NO TIME'); break;
      case 'dialogue': this.whenWorldShown(() => this.showDialogue(e.speaker, e.text, e.portrait, e.seconds)); break;
      case 'district:enter': this.queueDistrict(e.name, e.subtitle); break;
    }
  }

  /** The first impression is the world: hold documents until the menu has gone and the live scene has had ~0.8 s. */
  private worldShownAt = 0;
  private briefToken = 0;
  private whenWorldShown(fn: () => void) {
    const tick = () => {
      if (document.body.classList.contains('in-menu')) { this.worldShownAt = 0; setTimeout(tick, 100); return; }
      if (!this.worldShownAt) this.worldShownAt = performance.now();
      const wait = this.worldShownAt + 800 - performance.now();
      if (wait > 0) setTimeout(tick, wait); else fn();
    };
    tick();
  }

  private syncPriority() {
    const open = !!(this.brief || this.result);
    document.body.classList.toggle('form-open', open);
    if (!open && this.dlgQueue.length && !this.dlg.classList.contains('on')) {
      const next = this.dlgQueue.shift()!;
      setTimeout(() => this.showDialogue(next[0], next[1], undefined, next[2]), 300);
    }
    if (!open && this.districtQueue.length) {
      const d = this.districtQueue.shift()!;
      setTimeout(() => this.showDistrict(d.name, d.subtitle), 250);
    }
  }

  /** A failed job waits for R: the VOID form stays up with the instruction printed on it. */
  private awaitRetry() {
    const f = this.result;
    if (!f || !f.classList.contains('void')) return;
    f.classList.add('awaiting');
    if (!f.querySelector('.retry')) {
      const r = h('div', 'retry', `<b class="k">R</b><span>TRY AGAIN</span>`);
      f.appendChild(r);
      place(r);
    }
  }
  private liftAwaiting() {
    const f = this.result;
    if (!f || !f.classList.contains('awaiting')) return;
    f.classList.remove('awaiting');
    f.classList.add('lifted');
    this.result = null;
    this.syncPriority();
    setTimeout(() => f.remove(), 140);
  }

  /** Withdraw every document (harness / restart). */
  clearAll() {
    this.closeBrief(true);
    this.result?.remove(); this.result = null;
    this.dlg.classList.remove('on');
    this.district.classList.remove('on');
    this.districtQueue = [];
    this.syncPriority();
  }

  /* ---------------- mission brief ---------------- */
  private async showBrief(e: Extract<GameEvent, { type: 'mission:start' }>) {
    this.closeBrief(true);
    const doc = h('section', 'doc brief card');
    doc.dataset.id = e.id;
    // one line: the first sentence of whatever the job-giver said
    const line = (e.brief.trim().match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? e.brief).replace(/\s+/g, ' ').trim();
    doc.innerHTML = `
      <div class="br-main">
        <div class="br-kicker">${(() => { const story = ['m0', 'm1', 'm2']; const k = story.indexOf(e.id); return k >= 0 ? `MISSION ${k + 1} OF ${story.length}` : 'SIDE JOB'; })()}</div>
        <h2 class="doc-title">${esc(e.title)}</h2>
        <p class="br-line">${e.speaker ? `<b>${esc(e.speaker.toUpperCase())}</b>` : ''}${esc(line)}</p>
        <div class="br-foot"><kbd>ENTER</kbd></div>
      </div>`;
    this.layer.appendChild(doc);
    this.brief = doc;
    this.syncPriority();
    place(doc);
    clearTimeout(this.briefTimer);
    this.briefTimer = window.setTimeout(() => this.closeBrief(), 25000);

    const src = await portraitFor(e.speaker, e.portrait);
    const ht = src ? await halftone(src) : null;
    if (ht && this.brief === doc) {
      doc.prepend(h('figure', 'doc-portrait', `<img src="${ht}" alt="">`));
      doc.classList.add('has-portrait');
    }
  }

  closeBrief(instant = false) {
    const d = this.brief;
    if (!d) return;
    this.brief = null;
    if (!instant) bus.emit({ type: 'brief:ack', id: d.dataset.id ?? '' });
    clearTimeout(this.briefTimer);
    this.syncPriority();
    if (instant) { d.remove(); return; }
    d.classList.add('lifted');
    setTimeout(() => d.remove(), 140);
  }

  /* ---------------- dialogue: radio telegram ---------------- */
  private dlgQueue: [string, string, number | undefined][] = [];
  private npcLine = false;
  private sayTimer = 0;
  private showDialogue(speaker: string, text: string, _portrait?: string, seconds?: number) {
    // a telegram that arrives under a document waits for it, so it is always read
    if (this.brief || this.result) { this.dlgQueue.push([speaker, text, seconds]); return; }
    // someone standing in front of you (an NPC) is spoken, not wired: a face-to-face slip, Enter to go on
    this.npcLine = isHere(speaker);
    const dur = this.npcLine ? 25000 : (seconds ?? 2.4 + text.split(/\s+/).length * 0.34) * 1000;
    this.msgNo++;
    this.dlg.classList.toggle('spoken', this.npcLine);
    this.dlg.classList.toggle('onion', !this.npcLine);
    this.dlg.classList.remove('has-face');
    const words = text.trim().split(/\s+/);
    this.dlg.innerHTML = `
      <figure class="sb-ph"></figure>
      <div class="sb-main">
        <div class="sb-who"><b>${esc(speaker.toUpperCase())}</b></div>
        <p class="sb-text">${words.map((w) => `<span>${esc(w)}</span>`).join(' ')}</p>
      </div>
      ${this.npcLine ? '<div class="sb-next"><kbd>ENTER</kbd></div>' : ''}`;
    // the line is set word by word at speaking pace (about 190 words a minute); reduced motion sets it at once
    const spans = [...this.dlg.querySelectorAll<HTMLElement>('.sb-text span')];
    clearInterval(this.sayTimer);
    if (prefs.calm) spans.forEach((sp) => sp.classList.add('said'));
    else {
      let i = 0;
      const step = Math.max(45, Math.min(150, 2600 / words.length));
      const say = () => { spans[i++]?.classList.add('said'); if (i >= spans.length) clearInterval(this.sayTimer); };
      say();
      this.sayTimer = window.setInterval(say, step);
    }
    // the speaker's photograph on file, re-screened as a halftone, once per speaker
    const tok = this.msgNo;
    let face = this.faces.get(speaker);
    if (!face) { face = portraitFor(speaker, _portrait).then((src) => (src ? halftone(src, 132, 164) : null)).catch(() => null); this.faces.set(speaker, face); }
    void face.then((url) => {
      if (!url || tok !== this.msgNo) return;
      this.dlg.querySelector('.sb-ph')!.innerHTML = `<img src="${url}" alt="">`;
      this.dlg.classList.add('has-face');
    });
    this.dlg.classList.add('on');
    this.dlg.classList.remove('lifted');
    place(this.dlg);
    clearTimeout(this.dlgTimer);
    this.dlgTimer = window.setTimeout(() => {
      this.dlg.classList.add('lifted');
      setTimeout(() => {
        this.dlg.classList.remove('on', 'lifted');
        const next = this.dlgQueue.shift();
        if (next && !this.brief && !this.result) this.showDialogue(next[0], next[1], undefined, next[2]);
      }, 130);
    }, dur);
  }

  /* ---------------- the payoff: clearance / void / impoundment / time sheet ---------------- */
  private liftResult(f: HTMLElement) {
    if (this.result !== f) return;
    f.classList.add('lifted');
    this.result = null;
    this.syncPriority();
    setTimeout(() => f.remove(), 140);
  }

  /**
   * The ceremony: a stamp and a score. The sheet is placed; one line is typed; the money is
   * counted up; then the stamp comes down and the sheet and the screen take one hard frame of it.
   * Enter skips the count, then files the sheet.
   */
  private async showResult(kind: 'ok' | 'void' | 'impound', line: string, amount: number, stampWord?: string) {
    this.briefToken++; // a pending brief for a finished engagement is never shown
    this.closeBrief(true);
    this.result?.remove();
    const f = h('section', `doc result card ${kind}`);
    const stamp = stampWord ?? (kind === 'ok' ? 'CLEARED' : kind === 'void' ? 'VOID' : 'IMPOUNDED');
    const pays = amount > 0 && kind !== 'void';
    f.innerHTML = `
      <div class="res-line typed"></div>
      ${pays ? `<div class="remit"><span class="rv">${kind === 'ok' ? '+' : '−'}<span class="n">0</span></span></div>` : ''}
      <div class="res-stamp"><span>${stamp}</span></div>`;
    this.layer.appendChild(f);
    this.result = f;
    this.syncPriority();
    place(f);
    const st = f.querySelector('.res-stamp') as HTMLElement;
    inkStamp(st);
    const alive = () => this.result === f;
    const quick = () => prefs.calm || this.resultSkip || !alive();
    const frame = () => new Promise((res) => requestAnimationFrame(res));
    const wait = async (ms: number) => { const t0 = performance.now(); while (!quick() && performance.now() - t0 < ms) await frame(); };
    this.resultBusy = true; this.resultSkip = false;
    await wait(200);
    // one line, typed
    const cell = f.querySelector('.res-line') as HTMLElement, text = line.replace(/[-_]/g, ' ').toUpperCase();
    const per = Math.max(9, Math.min(34, 560 / text.length)), tT = performance.now();
    for (;;) {
      const n = quick() ? text.length : Math.min(text.length, Math.floor((performance.now() - tT) / per) + 1);
      if (cell.textContent!.length !== n) cell.textContent = text.slice(0, n);
      if (n >= text.length) break;
      await frame();
    }
    cell.classList.remove('typed');
    await wait(140);
    // the money, counted up (ease-out, whole figures)
    if (pays) {
      const nEl = f.querySelector('.rv .n') as HTMLElement;
      const dur = Math.min(1100, 500 + amount / 4), t0 = performance.now();
      for (;;) {
        const k = quick() ? 1 : Math.min(1, (performance.now() - t0) / dur);
        nEl.textContent = grouped(Math.round(amount * (1 - Math.pow(1 - k, 3))));
        if (k >= 1) break;
        await frame();
      }
      await wait(220);
    }
    this.resultBusy = false; this.resultSkip = false;
    if (!alive()) return;
    // the slam
    place(st, 'stamped');
    f.classList.add('done');
    if (!prefs.calm) setTimeout(() => place(f, 'slammed'), 90);
    setTimeout(() => { if (alive() && !f.classList.contains('awaiting')) this.liftResult(f); }, 4200);
  }

  /* ---------------- district: an enamel street plate ---------------- */
  private queueDistrict(name: string, subtitle?: string) {
    // on the seabed only the Floor announces itself; a city district card there is a stale trigger
    const onFloor = state.player.z > 0 && state.player.y < -2;
    if (onFloor && !/floor/i.test(name)) return;
    if (this.seenDistricts.has(name)) return;
    this.seenDistricts.add(name);
    if (this.brief || this.result) this.districtQueue.push({ name, subtitle });
    else this.showDistrict(name, subtitle);
  }

  private showDistrict(name: string, _subtitle?: string) {
    const d = this.district;
    d.innerHTML = `<i class="screw s1"></i><i class="screw s2"></i><div class="ds-name">${esc(name.toUpperCase())}</div>`;
    d.classList.remove('lifted');
    d.classList.add('on');
    this.dlg.classList.remove('on');
    place(d);
    clearTimeout(this.districtTimer);
    const tok = ++this.districtTok;
    this.districtTimer = window.setTimeout(() => {
      d.classList.add('lifted');
      setTimeout(() => { if (tok === this.districtTok) d.classList.remove('on', 'lifted'); }, 140);
    }, 2000);
  }
}
