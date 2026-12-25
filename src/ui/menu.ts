/**
 * Main menu — hero moment 4, the poster dissolve.
 * A lithographic travel poster of the bay with water. On Depart, the poster is
 * re-screened (ordered dither, in hard steps, like a print run) into the "now"
 * edition — the bay a white salt flat — and then screened away cell by cell to
 * reveal the live 3D scene. Menu is a ferry timetable.
 * Uses generated posters from the manifest when present; otherwise a typeset
 * poster printed in code with flat plates.
 */
import { h, place, INK, SALT, BONE, TAUPE, COBALT, SULFUR, OXIDE, BRINE, TEAL, SKY, MINT, APRICOT, HAZE } from './paper';
import { loadManifest, loadImage, find } from './manifest';
import { mulberry32, vnoise as vn } from '../core/rng';
import { state } from '../core/state';
import { prefs } from './prefs';

type Item = { key: 'start' | 'controls' | 'settings'; label: string; time: string };
const ITEMS: Item[] = [
  { key: 'start', label: 'Depart', time: '16:40' },
  { key: 'controls', label: 'Controls', time: '17:05' },
  { key: 'settings', label: 'Settings', time: '17:30' },
];
/** The summer service, as printed. The intro rules each sailing through before the menu is set in its place. */
const SAILINGS: [string, string][] = [['06:10', 'Lido Ferry'], ['09:30', 'Bay Circular'], ['18:00', 'Evening Excursion']];
const RING = `<svg class="ring" viewBox="0 0 400 40" preserveAspectRatio="none" aria-hidden="true"><path d="M330 6 C 380 6, 404 12, 398 26 C 392 38, 240 39, 120 38 C 40 37, 2 34, 3 20 C 4 8, 60 3, 200 3 C 280 3, 350 5, 372 9"/></svg>`;
const rowNew = (it: Item) => `<span class="t mono">${it.time}</span><span class="l">${it.label}</span><span class="dots"></span>${RING}`;
const rowOld = (r: [string, string]) => `<span class="t mono">${r[0]}</span><span class="l">${r[1]}</span><span class="dots"></span><b class="rule"></b>`;

export class Menu {
  el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private A: HTMLCanvasElement | null = null; // "then" plate
  private B: HTMLCanvasElement | null = null; // "now" plate
  private mask: HTMLCanvasElement;
  private tmp: HTMLCanvasElement;
  private sel = 0;
  private busy = false;
  private open = true;
  private imgThen: HTMLImageElement | null = null;
  private imgNow: HTMLImageElement | null = null;
  private onKey = (e: KeyboardEvent) => this.key(e);

  private timers: number[] = [];
  private introDone = false;
  private setAt = -1e9;

  constructor(parent: HTMLElement, private actions: { start: () => void; controls: () => void; settings: () => void; prologue?: () => Promise<void>; isBlocked: () => boolean }) {
    this.el = h('div', 'menu');
    this.canvas = h('canvas', 'menu-poster');
    this.g = this.canvas.getContext('2d')!;
    this.mask = document.createElement('canvas');
    this.tmp = document.createElement('canvas');
    this.el.innerHTML = `
      <div class="mn-word">
        <h1 class="mn-mark" aria-label="Mirazh">${[...'MIRAZH'].map((c) => c === ' ' ? '<span class="sp">&nbsp;</span>' : `<span>${c}</span>`).join('')}</h1>
      </div>
      <div class="mn-table">
        <ol class="mt-rows" role="menu">${SAILINGS.map((_r, i) => `
          <li data-i="${i}" role="menuitem" class="live">${rowNew(ITEMS[i])}</li>`).join('')}
        </ol>
        <div class="mt-foot"><kbd>↑</kbd><kbd>↓</kbd><kbd>ENTER</kbd></div>
      </div>
`;
    this.el.prepend(this.canvas);
    parent.appendChild(this.el);
    document.body.classList.add('in-menu');

    this.el.querySelectorAll<HTMLLIElement>('.mt-rows li[data-i]').forEach((li) => {
      li.addEventListener('mouseenter', () => this.select(+li.dataset.i!));
      li.addEventListener('click', () => { this.select(+li.dataset.i!); this.activate(); });
    });
    addEventListener('keydown', this.onKey, true);
    addEventListener('pointerdown', () => { if (this.open && !this.introDone) this.finishIntro(true); }, true);
    // the intro runs once the loading sheet has lifted (or at once, if there never was one)
    const waitSheet = () => { if (document.querySelector('.ld:not(.lifted)')) setTimeout(waitSheet, 80); else this.intro(); };
    waitSheet();
    addEventListener('resize', () => this.layout());
    this.layout();
    // swap in the generated posters when the pipeline has produced them
    loadManifest().then(async (assets) => {
      // the menu's own two plates, by exact id: the cinema posters in the world must never be picked up here
      const then = assets.find((a) => a.id === 'poster-then');
      const now = assets.find((a) => a.id === 'poster-now');
      [this.imgThen, this.imgNow] = await Promise.all([loadImage(then?.src), loadImage(now && now !== then ? now.src : undefined)]);
      if (this.imgThen) { this.el.classList.add('has-art'); this.layout(); }
    });
  }

  isOpen() { return this.open; }

  /* ---------------- the first five seconds ----------------
     The wordmark is set a letter at a time, like sorts going into a forme; the poster is pulled in
     three passes; the summer timetable of 1974 is ruled through sailing by sailing, stamped
     WITHDRAWN, and the winter service (the menu) is set in its place. Any key skips to the end. */
  private intro() {
    if (prefs.calm || new URLSearchParams(location.search).has('nointro')) { this.finishIntro(); return; }
    const slow = new URLSearchParams(location.search).has('slowmenu') ? 4 : 1; // ?slowmenu: the screenshot harness can catch it mid-way
    const at = (ms: number, f: () => void) => this.timers.push(window.setTimeout(() => { if (this.open && !this.introDone) f(); }, ms * slow));
    const cls = (c: string) => () => this.el.classList.add(c);
    this.el.classList.add('intro');
    const letters = [...this.el.querySelectorAll<HTMLElement>('.mn-mark span')];
    letters.forEach((l, i) => at(200 + i * 125, () => l.classList.add('ink')));
    at(1050, cls('p1')); at(1210, cls('p2')); at(1370, cls('p3'));
    at(1560, cls('tag'));
    // (the user cut the struck-through timetable and its WITHDRAWN stamp: the menu simply sets in)
    at(1800, () => this.el.classList.add('winter'));
    at(2100, () => this.finishIntro());
  }

  private setRow(li: HTMLLIElement, i: number) {
    if (li.classList.contains('live')) return;
    li.innerHTML = rowNew(ITEMS[i]);
    li.classList.remove('struck');
    li.classList.add('live');
    place(li, 'flip');
  }

  private finishIntro(byPress = false) {
    if (this.introDone) return;
    this.timers.forEach(clearTimeout);
    this.el.querySelectorAll('.mn-mark span').forEach((l) => l.classList.add('ink'));
    this.el.querySelectorAll<HTMLLIElement>('.mt-rows li[data-i]').forEach((li, i) => { if (!li.classList.contains('live')) { li.innerHTML = rowNew(ITEMS[i]); li.classList.remove('struck'); li.classList.add('live'); } });
    this.el.classList.remove('intro', 'wd');
    this.el.classList.add('p1', 'p2', 'p3', 'tag', 'winter', 'set');
    this.introDone = true;
    if (byPress) this.setAt = performance.now();
    this.select(0);
  }

  private select(i: number) {
    if (!this.introDone) return;
    this.sel = (i + ITEMS.length) % ITEMS.length;
    this.el.querySelectorAll('.mt-rows li[data-i]').forEach((li, j) => li.classList.toggle('sel', j === this.sel));
  }

  private key(e: KeyboardEvent) {
    if (!this.open || this.busy || this.actions.isBlocked()) return;
    if (!this.introDone) { // any key sets the rest of the page at once
      if (/^(Shift|Control|Alt|Meta)/.test(e.code)) return;
      this.finishIntro(true);
      // Enter during the intro means "just go": set the page and depart in one press
      if (e.code === 'Enter' || e.code === 'Space') { this.setAt = -1e9; this.activate(); }
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
    // one press, one item: held keys don't race down the timetable
    if (e.repeat && /Arrow|Key[WASD]/.test(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (['ArrowDown', 'ArrowRight', 'KeyS', 'KeyD'].includes(e.code)) this.select(this.sel + 1);
    else if (['ArrowUp', 'ArrowLeft', 'KeyW', 'KeyA'].includes(e.code)) this.select(this.sel - 1);
    else if (e.code === 'Enter' || e.code === 'Space') this.activate();
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  private activate() {
    if (this.busy || !this.introDone || performance.now() - this.setAt < 250) return; // the press that skipped the intro does nothing else
    const k = ITEMS[this.sel].key;
    if (k === 'start') this.depart(!!state.nightLock);
    else if (k === 'controls') this.actions.controls();
    else this.actions.settings();
  }

  /* ---------------- plates ---------------- */
  private layout() {
    const w = innerWidth, hh = innerHeight;
    for (const c of [this.canvas, this.tmp]) { c.width = w; c.height = hh; }
    this.A = this.plate(false);
    this.B = this.imgThen ? (this.imgNow ? this.plate(true) : null) : this.plate(true);
    if (!this.busy) { this.g.clearRect(0, 0, w, hh); this.g.drawImage(this.A, 0, 0); }
  }

  private plate(now: boolean) {
    const c = document.createElement('canvas');
    c.width = innerWidth; c.height = innerHeight;
    const g = c.getContext('2d')!;
    const img = now ? this.imgNow : this.imgThen;
    if (img) {
      const s = Math.max(c.width / img.width, c.height / img.height);
      const dw = img.width * s, dh = img.height * s;
      g.drawImage(img, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
    } else drawPoster(g, c.width, c.height, now);
    // paper tooth over everything, so the plate reads as print
    const tex = getComputedStyle(document.documentElement).getPropertyValue('--paper');
    const m = tex.match(/url\("?(.*?)"?\)/);
    if (m) {
      const t = new Image();
      t.src = m[1];
      if (t.complete) { g.globalCompositeOperation = 'multiply'; g.fillStyle = g.createPattern(t, 'repeat')!; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'source-over'; }
    }
    return c;
  }

  /** Ordered-dither screen from `from` to `to` (null = transparent), in hard steps. */
  /**
   * Halftone drain from `from` to `to` (null = the live scene). The outgoing plate is
   * re-screened as a 45° dot screen and the dots shrink to nothing, top of the sheet first,
   * like ink draining off a litho stone. Advances in hard steps.
   */
  private screen(from: HTMLCanvasElement, to: HTMLCanvasElement | null, ms: number, cell: number, steps: number) {
    const w = this.canvas.width, hh = this.canvas.height;
    this.mask.width = w; this.mask.height = hh;
    const mg = this.mask.getContext('2d')!;
    const jitter = mulberry32(5);
    // dot centres on a 45° screen, each with its own drain time
    const ca = Math.SQRT1_2, R = Math.hypot(w, hh) / 2 + cell;
    const dots: number[] = [];
    for (let v = -R; v < R; v += cell) for (let u = -R; u < R; u += cell) {
      const x = (u - v) * ca + w / 2, y = (u + v) * ca + hh / 2;
      if (x < -cell || y < -cell || x > w + cell || y > hh + cell) continue;
      const thr = (y / hh) * 0.55 + jitter() * 0.12 + (vn(x / 260, y / 260)) * 0.18;
      dots.push(x, y, thr);
    }
    const maxR = cell * 0.74;
    const tg = this.tmp.getContext('2d')!;
    return new Promise<void>((res) => {
      const t0 = performance.now();
      let lastStep = -1;
      const tick = () => {
        const k = Math.min(1, (performance.now() - t0) / ms);
        const step = Math.floor(k * steps);
        if (step !== lastStep) {
          lastStep = step;
          const t = (step / steps) * 1.25;
          mg.clearRect(0, 0, w, hh);
          mg.fillStyle = '#000';
          mg.beginPath();
          for (let i = 0; i < dots.length; i += 3) {
            const f = Math.min(1, Math.max(0, (t - dots[i + 2]) / 0.38));
            const r = maxR * (1 - f);
            if (r < 0.3) continue;
            mg.moveTo(dots[i] + r, dots[i + 1]);
            mg.arc(dots[i], dots[i + 1], r, 0, Math.PI * 2);
          }
          mg.fill();
          tg.globalCompositeOperation = 'source-over';
          tg.clearRect(0, 0, w, hh);
          tg.drawImage(from, 0, 0);
          tg.globalCompositeOperation = 'destination-in';
          tg.drawImage(this.mask, 0, 0);
          const g = this.g;
          g.clearRect(0, 0, w, hh);
          if (to) g.drawImage(to, 0, 0);
          g.drawImage(this.tmp, 0, 0);
        }
        if (k < 1) requestAnimationFrame(tick);
        else res();
      };
      requestAnimationFrame(tick);
    });
  }

  private wait(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

  private async depart(night = false) {
    this.busy = true;
    // ?slowmenu stretches the dissolve 4x so the screenshot harness can catch it mid-transition
    const k = new URLSearchParams(location.search).has('slowmenu') ? 8 : 1;
    if (prefs.calm) { // reduced motion: no dissolve, the poster is simply taken down
      await this.actions.prologue?.();
      this.actions.start();
      if (night) { (window as unknown as { __nightSailing?: boolean }).__nightSailing = true; state.nightLock = true; (window as unknown as { __game?: { setTime(t: number): void } }).__game?.setTime(1.15); }
      this.close();
      return;
    }
    this.el.classList.add('departing');
    let cur = this.A!;
    if (this.B) {
      await this.screen(cur, this.B, 1300 * k, 9, 14);
      cur = this.B;
      this.el.classList.add('dry');
      await this.wait(900 * k);
    }
    await this.actions.prologue?.(); // the story so far, over the dry poster, before the scene is shown
    this.el.classList.add('leaving');
    await this.wait(160);
    this.actions.start();
    // the night sailing: Moon Salt (tod 1.15), set the moment the scene is revealed
    if (night) { (window as unknown as { __nightSailing?: boolean }).__nightSailing = true; state.nightLock = true; (window as unknown as { __game?: { setTime(t: number): void } }).__game?.setTime(1.15); }
    await this.screen(cur, null, 1500 * k, 11, 16);
    this.close();
  }

  /** Skip straight to play (shots, ?nohud, restart). */
  close() {
    this.open = false;
    this.busy = false;
    removeEventListener('keydown', this.onKey, true);
    this.el.remove();
    document.body.classList.remove('in-menu');
  }
}

/* ---------------- the typeset poster, printed in flat plates ---------------- */
function drawPoster(g: CanvasRenderingContext2D, w: number, hh: number, now: boolean) {
  const r = mulberry32(1974);
  const H = (f: number) => f * hh, W = (f: number) => f * w;
  const horizon = H(0.6);
  const fill = (c: string, f: () => void) => { g.fillStyle = c; g.beginPath(); f(); g.fill(); };

  // paper + sky plate
  g.fillStyle = now ? HAZE : SALT; g.fillRect(0, 0, w, hh);
  g.fillStyle = now ? HAZE : SKY; g.fillRect(0, 0, w, horizon);

  // sun: sulfur disc, lower half cut by salt bars (four-colour litho trope)
  const sx = W(0.7), sy = H(0.42), sr = H(0.16);
  fill(SULFUR, () => g.arc(sx, sy, sr, 0, Math.PI * 2));
  g.fillStyle = now ? HAZE : SKY;
  for (let i = 0; i < 6; i++) { const y = sy + sr * (0.1 + i * 0.16); g.fillRect(sx - sr, y, sr * 2, 2 + i * 1.6); }

  // far headland and cranes, teal plate
  g.fillStyle = TEAL;
  g.beginPath(); g.moveTo(W(0.78), horizon); g.lineTo(W(0.84), H(0.555)); g.lineTo(W(0.9), H(0.565)); g.lineTo(W(0.95), H(0.545)); g.lineTo(w, H(0.56)); g.lineTo(w, horizon); g.fill();
  for (let i = 0; i < 3; i++) {
    const cx = W(0.86 + i * 0.035), top = H(0.5 + (i % 2) * 0.012);
    g.fillRect(cx, top, 2, horizon - top); g.fillRect(cx - W(0.012), top, W(0.03), 2); g.fillRect(cx + W(0.014), top, 1, H(0.02));
  }

  // the bay
  const seaTop = horizon, seaBot = H(0.84);
  if (!now) {
    g.fillStyle = COBALT; g.fillRect(0, seaTop, w, seaBot - seaTop);
    g.fillStyle = SALT;
    for (let row = 0; row < 28; row++) {
      const y = seaTop + Math.pow(row / 28, 1.6) * (seaBot - seaTop) + 3;
      const len = 6 + row * 2.4;
      for (let x = -r() * 80; x < w; x += len * (2.2 + r() * 3)) g.fillRect(x, y, len, 1 + row * 0.08);
    }
    // sun's path on water
    g.fillStyle = SULFUR;
    for (let row = 0; row < 16; row++) { const y = seaTop + 4 + row * 9; const lw = W(0.02) + row * 6; g.fillRect(sx - lw / 2 + (r() - 0.5) * 10, y, lw, 2); }
  } else {
    g.fillStyle = SALT; g.fillRect(0, seaTop, w, seaBot - seaTop);
    // crazing in the salt crust
    g.strokeStyle = BONE; g.lineWidth = 1.2;
    for (let i = 0; i < 160; i++) {
      const y = seaTop + Math.pow(r(), 0.7) * (seaBot - seaTop), x = r() * w, l = 10 + (y - seaTop) * 0.25;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + l, y + (r() - 0.5) * 4); g.lineTo(x + l * 1.6, y + (r() - 0.5) * 6); g.stroke();
    }
    // brine pools
    for (const [px, py, pr] of [[0.42, 0.7, 0.08], [0.86, 0.78, 0.11], [0.18, 0.84, 0.06]] as const) {
      fill(BRINE, () => g.ellipse(W(px), H(py), W(pr), H(pr) * 0.18, 0, 0, Math.PI * 2));
      g.strokeStyle = SALT; g.lineWidth = 3; g.beginPath(); g.ellipse(W(px), H(py), W(pr) * 0.98, H(pr) * 0.17, 0, 0, Math.PI * 2); g.stroke();
    }
    // the old waterline still printed as a ghost
    g.fillStyle = COBALT; g.globalAlpha = 0.18; g.fillRect(0, seaTop, w, 3); g.globalAlpha = 1;
  }

  // hill + sanatorium terraces (left)
  fill(now ? BONE : APRICOT, () => { g.moveTo(0, H(0.37)); g.lineTo(W(0.12), H(0.4)); g.lineTo(W(0.3), H(0.6)); g.lineTo(W(0.36), H(0.68)); g.lineTo(0, H(0.68)); });
  const steps = 6;
  for (let i = 0; i < steps; i++) {
    const x = W(0.02 + i * 0.045), y = H(0.375 + i * 0.046), ww = W(0.16 - i * 0.008), hh2 = H(0.058);
    g.fillStyle = TEAL; g.fillRect(x + 6, y + 6, ww, hh2); // printed shadow plate, offset
    g.fillStyle = SALT; g.fillRect(x, y, ww, hh2);
    g.fillStyle = TEAL;
    for (let k = 0; k < 2; k++) g.fillRect(x + 6, y + hh2 * (0.28 + k * 0.36), ww - 12, hh2 * 0.12);
    g.fillStyle = MINT; g.fillRect(x, y - 3, ww, 3);
    if (now) { g.fillStyle = SALT; g.fillRect(x, H(0.66), ww, 2); }
  }
  // tide line across the terrace foot when dry
  if (now) { g.fillStyle = SALT; g.fillRect(0, H(0.655), W(0.36), 4); }

  // pier
  g.fillStyle = BONE; g.fillRect(W(0.18), H(0.665), W(0.34), H(0.018));
  g.fillStyle = TEAL; g.fillRect(W(0.18), H(0.683), W(0.34), H(0.008));
  for (let i = 0; i < 9; i++) g.fillRect(W(0.2 + i * 0.038), H(0.69), 3, now ? H(0.12) : H(0.03));
  // bathers: tiny ink figures on the pier (then only)
  if (!now) { g.fillStyle = INK; for (let i = 0; i < 7; i++) { const x = W(0.22 + r() * 0.28); g.fillRect(x, H(0.648), 2, H(0.017)); g.fillRect(x - 1, H(0.643), 4, 4); } }

  // ferry
  g.save();
  const fx = W(0.56), fy = now ? H(0.75) : H(0.69);
  g.translate(fx, fy);
  if (now) {
    g.fillStyle = TEAL; g.globalAlpha = 0.55; g.beginPath(); g.ellipse(W(0.03), H(0.02), W(0.11), H(0.012), 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
    g.rotate(-0.07);
  }
  const L = W(0.16), D = H(0.04);
  fill(now ? OXIDE : SALT, () => { g.moveTo(-L / 2, 0); g.lineTo(L / 2, 0); g.lineTo(L / 2 - L * 0.08, D); g.lineTo(-L / 2 + L * 0.04, D); });
  g.fillStyle = now ? TAUPE : COBALT; g.fillRect(-L / 2 + 4, D * 0.35, L - 14, D * 0.16);
  g.fillStyle = SALT; g.fillRect(-L * 0.25, -D * 0.9, L * 0.48, D * 0.9);
  g.fillStyle = TEAL; for (let i = 0; i < 7; i++) g.fillRect(-L * 0.22 + i * L * 0.065, -D * 0.65, L * 0.035, D * 0.28);
  g.fillStyle = now ? TAUPE : SULFUR; g.fillRect(L * 0.06, -D * 1.6, L * 0.06, D * 0.7);
  g.fillStyle = INK; g.fillRect(L * 0.06, -D * 1.6, L * 0.06, D * 0.12);
  if (now) { g.fillStyle = SALT; g.fillRect(-L / 2, D * 0.52, L * 0.95, 3); }
  g.restore();

  // lettering band at the foot, plain paper (the timetable sits on it)
  g.fillStyle = now ? HAZE : SALT; g.fillRect(0, seaBot, w, hh - seaBot);
  g.fillStyle = INK; g.fillRect(0, seaBot, w, 3);

  // misregistration: the cobalt plate printed 2 px off along the horizon
  g.fillStyle = COBALT; g.globalAlpha = 0.5; g.fillRect(0, horizon - 2, w, 1.5); g.globalAlpha = 1;
}
