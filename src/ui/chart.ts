/**
 * Map screen (M): an obsolete Admiralty-style chart of the bay.
 * Soundings and isobaths are computed from the real seabed height field, so the
 * numbers printed across what is now dry land are the actual depths the sea
 * left behind. Old sea cross-hatched in ghost cobalt, roads overprinted in sulfur
 * (slightly off register), wrecks to scale, compass rose, graduated neatline.
 * The driver's own pencil goes on top: their position, the engagement, the sea marks they
 * have recorded, where the side events start, and one mark of their own (click, or move the
 * cross with the arrow keys and press Enter) that the compass and the minimap then follow.
 * Laid out in sheet units (prefs.vw/vh) and zoomed with the rest of the paper UI.
 */
import { state } from '../core/state';
import { WORLD } from '../core/palette';
import { ROADS_X, ROADS_Z, ROAD_W, RAMPS, PIER, SEA_STAIRS, type Building } from '../world/city';
import { LIGHTHOUSE, SHELTERS } from '../world/landmarks';
import { seabedHeight, POOLS } from '../world/terrain';
import { SHIPS } from '../world/ships';
import { mulberry32, vnoise } from '../core/rng';
import { h, esc, INK, SALT, BONE, TAUPE, COBALT, SULFUR, BRINE, SIGNAL, OXIDE } from './paper';
import { loadManifest, loadImage, find } from './manifest';
import { vw, vh, backing, prefs } from './prefs';
import { log } from './record';

const Z_TOP = -745, Z_BOT = 560;

/** Building footprints, handed over by main.ts once the city is laid out. */
let CITY_PLAN: Building[] = [];
export function setCityPlan(b: Building[]) { CITY_PLAN = b; }
const PAD = 44;
/** the side panel is a fixed strip; the chart takes the rest */
function sideW() { return 340; }

export class Chart {
  el: HTMLElement;
  private base: HTMLCanvasElement;
  private over: HTMLCanvasElement;
  private side: HTMLElement;
  private objBox: HTMLElement;
  private open = false;
  private raf = 0;
  private paperImg: HTMLImageElement | null = null;
  private paperBounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null;
  private view = { s: 1, cx: 0, cy: 0, xc: 0, zc: 0, x0: 0, y0: 0, x1: 0, y1: 0 };
  /** world-space pan (metres) from the home framing; arrow keys move it, opening re-centres on the vehicle if it is off-sheet */
  private pan = { x: 0, z: 0 };
  /** visible world bounds of the current framing */
  private wb = { x0: 0, x1: 0, z0: 0, z1: 0 };

  constructor(parent: HTMLElement) {
    this.el = h('div', 'chart');
    this.base = h('canvas', 'ch-base');
    this.over = h('canvas', 'ch-over');
    this.side = h('aside', 'ch-side');
    this.side.innerHTML = `
      <div class="cs-title"><b>MIRAZH</b></div>
      <div class="cs-stamp"><span>SEA ABSENT</span></div>
      <ul class="cs-legend">
        <li><i class="sw sw-you"><svg viewBox="0 0 14 14"><path d="M7 1 12 13 7 10 2 13Z"/></svg></i>You</li>
        <li><i class="sw sw-obj"></i>Job</li>
        <li><i class="sw sw-way"><svg viewBox="0 0 14 14"><path d="M2 2 12 12M12 2 2 12"/></svg></i>Your mark</li>
        <li><i class="sw sw-mark"><svg viewBox="0 0 14 14"><path d="M7 1.5 13 12.5H1Z"/><circle cx="7" cy="9" r="1.2"/></svg></i>Sea mark</li>
        <li><i class="sw sw-post"><svg viewBox="0 0 14 14"><path d="M3 13V1l9 3-9 3"/></svg></i>Event</li>
        <li><i class="sw sw-unit"><svg viewBox="0 0 14 14"><path d="M3 3 11 11M11 3 3 11"/></svg></i>Patrol</li>
      </ul>
      <div class="cs-tally"></div>
      <div class="cs-obj"></div>
      <div class="cs-scale"><div class="bar"><i></i><i></i><i></i><i></i><i></i></div><div class="lab"><span>0</span><span>250 M</span></div></div>
      <div class="cs-keys"><span><kbd>←↑↓→</kbd><kbd>ENTER</kbd>MARK</span><span><kbd>X</kbd>CLEAR</span><span><kbd>M</kbd>CLOSE</span></div>`;
    this.objBox = this.side.querySelector('.cs-obj')!;
    this.el.append(this.base, this.over, this.side);
    parent.appendChild(this.el);
    addEventListener('resize', () => { if (this.open) this.draw(); });
    addEventListener('keydown', (e) => {
      if (!this.open) return;
      const d = e.shiftKey ? 120 : 30;
      if (e.code === 'ArrowLeft') this.moveCross(-d, 0);
      else if (e.code === 'ArrowRight') this.moveCross(d, 0);
      else if (e.code === 'ArrowUp') this.moveCross(0, -d);
      else if (e.code === 'ArrowDown') this.moveCross(0, d);
      else if (e.code === 'KeyC' || e.code === 'Home') { this.cross = { x: state.player.x, z: state.player.z }; this.recentre(); }
      else if (e.code === 'Enter' || e.code === 'Space') { if (!e.repeat) this.setMark(this.cross.x, this.cross.z); }
      else if (e.code === 'KeyX' || e.code === 'Backspace' || e.code === 'Delete') state.waypoint = null;
      else return;
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
    // the mouse is a pencil: click to mark, click the mark (or right-click) to rub it out
    const toWorld = (e: MouseEvent) => {
      const px = e.clientX / prefs.k, py = e.clientY / prefs.k, v = this.view;
      if (px < v.x0 || px > v.x1 || py < v.y0 || py > v.y1) return null;
      return { x: v.xc + (px - v.cx) / v.s, z: v.zc + (py - v.cy) / v.s };
    };
    this.el.addEventListener('mousemove', (e) => { const p = toWorld(e); if (p) { this.cross = p; this.crossShown = true; } });
    this.el.addEventListener('click', (e) => {
      const p = toWorld(e);
      if (!p) return;
      const w = state.waypoint;
      if (w && Math.hypot(w.x - p.x, w.z - p.z) * this.view.s < 16) state.waypoint = null;
      else this.setMark(p.x, p.z);
    });
    this.el.addEventListener('contextmenu', (e) => { e.preventDefault(); state.waypoint = null; });
    loadManifest().then(async (a) => {
      const c = find(a, ['chart', 'nautical']);
      this.paperImg = await loadImage(c?.src);
      const wb = (c?.raw.meta as { worldBounds?: { minX: number; maxX: number; minZ: number; maxZ: number } } | null)?.worldBounds;
      if (wb) this.paperBounds = wb;
      if (this.open) this.draw();
    });
  }

  isOpen() { return this.open; }

  toggle(v = !this.open) {
    this.open = v;
    this.el.classList.toggle('on', v);
    if (v) { this.frameOnVehicle(); this.cross = { x: state.player.x, z: state.player.z }; this.crossShown = false; }
    if (v) {
      this.draw();
      this.el.classList.remove('placed'); void this.el.offsetWidth; this.el.classList.add('placed');
      const loop = () => { this.drawOverlay(); this.raf = requestAnimationFrame(loop); };
      loop();
    } else cancelAnimationFrame(this.raf);
  }

  /** Home framing unless the vehicle would be off the sheet: then centre the sheet on it. */
  private frameOnVehicle() {
    this.pan = { x: 0, z: 0 };
    const w = vw(), hh = vh();
    const s = (hh - 2 * (PAD + 18)) / (Z_BOT - Z_TOP);
    const hw = (w - sideW() - 2 * (PAD + 18)) / 2 / s, hz = (Z_BOT - Z_TOP) / 2;
    const px = state.player.x, pz = state.player.z, zc = (Z_TOP + Z_BOT) / 2, m = 60;
    if (Math.abs(px) > hw - m) this.pan.x = px;
    if (Math.abs(pz - zc) > hz - m) this.pan.z = pz - zc;
  }

  /** the pencil cross the arrow keys move (world metres); Enter marks where it stands */
  private cross = { x: 0, z: 0 };
  private crossShown = false;
  private setMark(x: number, z: number) { state.waypoint = { x: Math.round(x), z: Math.round(z) }; this.markedAt = performance.now(); }
  private markedAt = 0;
  /** Arrow keys move the cross (Shift: faster); the sheet pans to keep it in view. */
  private moveCross(dx: number, dz: number) {
    this.crossShown = true;
    this.cross.x = Math.max(-1250, Math.min(1250, this.cross.x + dx));
    this.cross.z = Math.max(Z_TOP + 20, Math.min(1400, this.cross.z + dz));
    const m = 70, b = this.wb;
    let px = 0, pz = 0;
    if (this.cross.x < b.x0 + m) px = this.cross.x - (b.x0 + m); else if (this.cross.x > b.x1 - m) px = this.cross.x - (b.x1 - m);
    if (this.cross.z < b.z0 + m) pz = this.cross.z - (b.z0 + m); else if (this.cross.z > b.z1 - m) pz = this.cross.z - (b.z1 - m);
    if (px || pz) this.panBy(px, pz);
  }
  panBy(dx: number, dz: number) { this.pan.x += dx; this.pan.z += dz; this.draw(); }
  recentre() { this.pan = { x: state.player.x, z: state.player.z - (Z_TOP + Z_BOT) / 2 }; this.draw(); }

  /** label rectangles printed this pass; soundings are culled under them */
  private labelRects: [number, number, number, number][] = [];
  /** Print a label with a paper halo knocked out behind it (no boxes), and remember where it went. */
  private halo(g: CanvasRenderingContext2D, t: string, x: number, y: number, pad = 3) {
    const m = g.measureText(t);
    const w = m.width, h = (m.actualBoundingBoxAscent || 10) + (m.actualBoundingBoxDescent || 3);
    const lx = g.textAlign === 'center' ? x - w / 2 : g.textAlign === 'right' ? x - w : x;
    g.save(); g.strokeStyle = SALT; g.lineWidth = 4.5; g.lineJoin = 'round'; g.strokeText(t, x, y); g.restore();
    g.fillText(t, x, y);
    this.labelRects.push([lx - pad, y - h - pad + 3, w + pad * 2, h + pad * 2]);
  }

  private W(x: number) { return this.view.cx + (x - this.view.xc) * this.view.s; }
  private Z(z: number) { return this.view.cy + (z - this.view.zc) * this.view.s; }

  private draw() {
    const w = vw(), hh = vh(), K = backing();
    // canvases are laid out in sheet units and backed at device resolution, so ink stays crisp at any scale
    for (const c of [this.base, this.over]) { c.width = Math.round(w * K); c.height = Math.round(hh * K); c.getContext('2d')!.setTransform(K, 0, 0, K, 0, 0); }
    const x0 = PAD + 18, y0 = PAD + 18, x1 = w - sideW() - PAD - 18, y1 = hh - PAD - 18;
    this.side.style.width = `${sideW() - 44}px`;
    const s = (y1 - y0) / (Z_BOT - Z_TOP);
    this.view = { s, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, xc: this.pan.x, zc: (Z_TOP + Z_BOT) / 2 + this.pan.z, x0, y0, x1, y1 };
    const hw = (x1 - x0) / 2 / s, hz = (y1 - y0) / 2 / s;
    this.wb = { x0: this.view.xc - hw, x1: this.view.xc + hw, z0: this.view.zc - hz, z1: this.view.zc + hz };
    const g = this.base.getContext('2d')!;
    const r = mulberry32(61);
    this.labelRects = [];

    // sheet
    g.fillStyle = SALT; g.fillRect(0, 0, w, hh);
    g.save();
    g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip();
    if (this.paperImg) {
      const im = this.paperImg, b = this.paperBounds;
      g.globalAlpha = b ? 0.92 : 0.6;
      // registered to world coords, and only over the old sea: its land marks never print over the town
      if (b) { g.save(); g.beginPath(); g.rect(x0, this.Z(44), x1 - x0, y1 - this.Z(44)); g.clip(); g.drawImage(im, this.W(b.minX), this.Z(b.minZ), (b.maxX - b.minX) * s, (b.maxZ - b.minZ) * s); g.restore(); }
      else { const k = Math.max((x1 - x0) / im.width, (y1 - y0) / im.height); g.drawImage(im, x0 + (x1 - x0 - im.width * k) / 2, y0 + (y1 - y0 - im.height * k) / 2, im.width * k, im.height * k); }
      g.globalAlpha = 1;
    }
    const coastY = this.Z(WORLD.coastZ);

    // with a registered generated chart as the base, it already carries tint, hatch and isobaths
    const registered = !!(this.paperImg && this.paperBounds);
    // the inshore band the base doesn't cover: a flat shoal tint
    if (registered) { g.fillStyle = 'rgba(31,79,163,0.16)'; g.fillRect(x0, coastY, x1 - x0, this.Z(44) - coastY); }
    // land tint (buff)
    g.fillStyle = 'rgba(207,198,180,0.38)'; g.fillRect(x0, y0, x1 - x0, Math.min(y1, coastY) - y0);
    if (!registered) {

    // old sea: cross-hatch in ghost cobalt; shoal band tinted
    g.fillStyle = 'rgba(31,79,163,0.10)'; g.fillRect(x0, coastY, x1 - x0, this.Z(70) - coastY);
    g.strokeStyle = 'rgba(31,79,163,0.30)'; g.lineWidth = 0.7;
    const span = (x1 - x0) + (y1 - coastY);
    g.beginPath();
    for (let d = -span; d < span; d += 7) {
      g.moveTo(x0 + d, coastY); g.lineTo(x0 + d + (y1 - coastY), y1);
      g.moveTo(x0 + d + (y1 - coastY), coastY); g.lineTo(x0 + d, y1);
    }
    g.stroke();

    // isobaths from the real seabed (marching squares)
    this.isobaths(g);
    }

    // brine pools
    for (const p of POOLS) {
      const px = this.W(p.x), py = this.Z(p.z), pr = p.r * s;
      if (px + pr < x0 || px - pr > x1 || py - pr > y1) continue;
      // the shore of a drying pool is never a circle: radius wanders with noise, the salt crust rims it
      const shore = (grow: number) => {
        g.beginPath();
        for (let k = 0; k <= 64; k++) {
          const a = (k / 64) * Math.PI * 2;
          const rr = pr * (0.78 + 0.34 * vnoise(Math.cos(a) * 1.6 + p.x * 0.01, Math.sin(a) * 1.6 + p.z * 0.01) + 0.08 * vnoise(a * 4, p.r)) + grow;
          const qx = px + Math.cos(a) * rr * 1.08, qy = py + Math.sin(a) * rr * 0.9;
          if (k) g.lineTo(qx, qy); else g.moveTo(qx, qy);
        }
        g.closePath();
      };
      g.fillStyle = SALT; shore(3); g.fill();
      g.fillStyle = BRINE; g.globalAlpha = 0.6; shore(0); g.fill(); g.globalAlpha = 1;
      g.strokeStyle = INK; g.lineWidth = 0.6; g.setLineDash([1.5, 2.5]); shore(3); g.stroke(); g.setLineDash([]);
    }

    // built-up area: a pale buff tint per block, then every building's true footprint
    const xs = [...ROADS_X].sort((a, b) => a - b), zs = [...ROADS_Z].sort((a, b) => a - b);
    const half = ROAD_W / 2;
    const hatch = (ax: number, az: number, bw: number, bh: number, gap: number) => {
      g.save(); g.beginPath(); g.rect(ax, az, bw, bh); g.clip();
      g.beginPath();
      for (let d = ax - bh; d < ax + bw; d += gap) { g.moveTo(d, az + bh); g.lineTo(d + bh, az); }
      g.stroke(); g.restore();
    };
    const plan = CITY_PLAN;
    if (plan.length) {
      for (const b of plan) {
        const ax = this.W(b.x - b.w / 2), az = this.Z(b.z - b.d / 2), bw = b.w * s, bh = b.d * s;
        if (b.kind === 'plaza' || b.kind === 'yard') {
          g.strokeStyle = TAUPE; g.lineWidth = 0.8; g.setLineDash([2, 2]); g.strokeRect(ax + 2, az + 2, bw - 4, bh - 4); g.setLineDash([]);
          continue;
        }
        if (b.kind === 'saucer') {
          const r = (b.w / 2) * s;
          g.fillStyle = BONE; g.strokeStyle = INK; g.lineWidth = 1;
          g.beginPath(); g.arc(this.W(b.x), this.Z(b.z), r, 0, Math.PI * 2); g.fill(); g.stroke();
          g.beginPath(); g.arc(this.W(b.x), this.Z(b.z), r * 0.55, 0, Math.PI * 2); g.stroke();
          continue;
        }
        if (b.kind === 'terrace' && b.steps && b.z0 != null) {
          // steps are measured from the block's north edge: nested footprints, the hill read as contours
          const zMax = b.z + b.d / 2;
          for (const st of [...b.steps].sort((p, q) => q.d - p.d)) {
            const d = Math.min(st.d, zMax - b.z0);
            const sx = this.W(b.x - st.w / 2), sz = this.Z(b.z0);
            g.fillStyle = BONE; g.fillRect(sx, sz, st.w * s, d * s);
            g.strokeStyle = INK; g.lineWidth = 0.8; g.strokeRect(sx + 0.5, sz + 0.5, st.w * s - 1, d * s - 1);
          }
          continue;
        }
        // slabs, bars, sheds: solid ink-ruled footprint (taller = denser ruling)
        g.fillStyle = BONE; g.fillRect(ax, az, bw, bh);
        g.strokeStyle = 'rgba(27,29,31,0.75)'; g.lineWidth = 0.6;
        hatch(ax, az, bw, bh, b.h > 30 ? 2.2 : 3.4);
        g.strokeStyle = INK; g.lineWidth = 1; g.strokeRect(ax + 0.5, az + 0.5, bw - 1, bh - 1);
      }
      // mural names set in the margins either side of the town, each on a leader line,
      // so no label ever sits on a footprint
      const murals = plan.filter((b) => b.mural).map((b) => ({ b, side: b.x < 0 ? -1 : 1, y: this.Z(b.z) }));
      g.font = 'italic 13px "Old Standard TT"';
      for (const side of [-1, 1]) {
        const list = murals.filter((m) => m.side === side).sort((p, q) => p.y - q.y);
        let lastY = -1e9;
        const edgeX = this.W(side < 0 ? Math.min(...xs) - 30 : Math.max(...xs) + 30);
        for (const m of list) {
          const y = Math.max(m.y, lastY + 20);
          lastY = y;
          const b = m.b;
          const name = b.mural!.name.replace(/^the-/, 'The ').replace(/-/g, ' ').replace(/\b(\w)/g, (c) => c.toUpperCase());
          const tw = g.measureText(name).width;
          const bx = this.W(b.x + side * b.w / 2), by = this.Z(b.z);
          g.strokeStyle = INK; g.lineWidth = 0.8;
          g.beginPath(); g.moveTo(bx, by); g.lineTo(edgeX - side * 8, y); g.lineTo(edgeX, y); g.stroke();
          g.fillStyle = INK; g.beginPath(); g.arc(bx, by, 2, 0, Math.PI * 2); g.fill();
          const lx = side < 0 ? edgeX - tw - 10 : edgeX + 4;
          g.fillStyle = INK; g.textAlign = 'left'; this.halo(g, name, lx + (side < 0 ? 0 : 3), y + 1);
        }
      }
    } else {
      // no plan supplied yet: ruled blocks
      g.strokeStyle = 'rgba(140,132,116,0.55)'; g.lineWidth = 0.5;
      for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
        const ax = this.W(xs[i] + half), bx = this.W(xs[i + 1] - half), az = this.Z(zs[j] + half), bz = this.Z(zs[j + 1] - half);
        hatch(ax, az, bx - ax, bz - az, 4);
      }
    }

    // the lighthouse, inland now: chart light star with its characteristic
    {
      const lx = this.W(LIGHTHOUSE.x), lz = this.Z(LIGHTHOUSE.z);
      g.fillStyle = SULFUR; g.strokeStyle = INK; g.lineWidth = 1;
      g.beginPath(); g.moveTo(lx, lz); g.quadraticCurveTo(lx + 22, lz - 6, lx + 26, lz - 20); g.quadraticCurveTo(lx + 10, lz - 16, lx, lz); g.fill(); g.stroke();
      g.fillStyle = INK; g.beginPath();
      for (let k = 0; k < 10; k++) { const r = k % 2 ? 2.5 : 6, a = (k / 10) * Math.PI * 2 - Math.PI / 2; g.lineTo(lx + Math.cos(a) * r, lz + Math.sin(a) * r); }
      g.fill();
    }
    // bus shelters: the concrete ones you collect
    for (const sh of SHELTERS) {
      const px = this.W(sh.x), pz = this.Z(sh.z);
      g.fillStyle = INK; g.fillRect(px - 2.5, pz - 2.5, 5, 5);
    }

    // coastline / sea wall
    g.strokeStyle = INK; g.lineWidth = 2.6;
    g.beginPath(); g.moveTo(x0, coastY); g.lineTo(x1, coastY); g.stroke();
    g.lineWidth = 1;
    g.beginPath();
    for (let x = xs[0]; x <= xs[xs.length - 1]; x += 9) { const px = this.W(x); g.moveTo(px, coastY); g.lineTo(px, coastY + 4); }
    g.stroke();

    // the pleasure pier, now standing on sand, and the sea stairs down the wall
    g.fillStyle = BONE; g.strokeStyle = INK; g.lineWidth = 1;
    g.fillRect(this.W(PIER.x - PIER.w / 2), coastY, PIER.w * s + 1, PIER.len * s);
    g.strokeRect(this.W(PIER.x - PIER.w / 2), coastY, PIER.w * s + 1, PIER.len * s);
    for (const x of SEA_STAIRS) {
      const px = this.W(x);
      if (px < x0 || px > x1) continue;
      g.beginPath(); for (let k = 0; k < 4; k++) { g.moveTo(px - 4, coastY + 2 + k * 2.5); g.lineTo(px + 4, coastY + 2 + k * 2.5); } g.stroke();
    }

    // roads, overprinted in sulfur, a touch off register
    // roads: a pale sulfur tint between two ink hairlines, as a chart draws a made road
    const rw = Math.max(4, ROAD_W * s);
    const zMin = zs[0], zMax = zs[zs.length - 1];
    const roadRects: [number, number, number, number][] = [];
    // only the made avenues carry the sulfur overprint; side streets are plain double rules
    xs.forEach((x, i) => { if (i % 3 === 1 || i === xs.length - 1) roadRects.push([this.W(x) - rw / 2, this.Z(zMin) - rw / 2, rw, this.Z(zMax) - this.Z(zMin) + rw]); });
    zs.forEach((z, j) => { if (j % 2 === 0 || j === zs.length - 1) roadRects.push([this.W(xs[0]) - rw / 2, this.Z(z) - rw / 2, this.W(xs[xs.length - 1]) - this.W(xs[0]) + rw, rw]); });
    for (const rp of RAMPS) roadRects.push([this.W(rp.x) - (rp.width * s) / 2, coastY, rp.width * s, 60 * s]);
    // the old port is yards and quays, not a street grid: its roads print as unmetalled tracks
    const port = [this.W(xs[0] - rw), this.Z(-236), this.W(-46) - this.W(xs[0] - rw), coastY - this.Z(-236)] as const;
    g.save();
    g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.rect(port[0] + port[2], port[1], -port[2], port[3]); g.clip('evenodd');
    g.fillStyle = 'rgba(230,184,28,0.38)';
    for (const [a, b, c, d] of roadRects) g.fillRect(a, b, c, d);
    g.strokeStyle = INK; g.lineWidth = 0.7;
    g.beginPath();
    for (const x of xs) { for (const e of [-1, 1]) { const px = this.W(x) + e * rw / 2; g.moveTo(px, this.Z(zMin) - rw / 2); g.lineTo(px, this.Z(zMax) + rw / 2); } }
    for (const z of zs) { for (const e of [-1, 1]) { const py = this.Z(z) + e * rw / 2; g.moveTo(this.W(xs[0]) - rw / 2, py); g.lineTo(this.W(xs[xs.length - 1]) + rw / 2, py); } }
    g.stroke();
    g.restore();
    g.save();
    g.beginPath(); g.rect(port[0], port[1], port[2], port[3]); g.clip();
    g.strokeStyle = INK; g.lineWidth = 0.9; g.setLineDash([5, 3]);
    g.beginPath();
    for (const x of xs) { g.moveTo(this.W(x), port[1]); g.lineTo(this.W(x), port[1] + port[3]); }
    for (const z of zs) { g.moveTo(port[0], this.Z(z)); g.lineTo(port[0] + port[2], this.Z(z)); }
    g.stroke(); g.setLineDash([]);
    // quay edges and bollards along the old basin
    g.lineWidth = 1.6; g.beginPath(); g.moveTo(port[0], coastY - 6); g.lineTo(port[0] + port[2], coastY - 6); g.stroke();
    g.fillStyle = INK; for (let qx = port[0] + 6; qx < port[0] + port[2]; qx += 14) g.fillRect(qx, coastY - 9, 2, 2);
    g.restore();

    // wrecks, to scale
    for (const sh of SHIPS) {
      const px = this.W(sh.x), py = this.Z(sh.z);
      if (px < x0 - 60 || px > x1 + 60 || py > y1 + 40) continue;
      const L = sh.len * s, B = Math.max(4, sh.len * 0.16 * s);
      g.save(); g.translate(px, py); g.rotate(-sh.yaw);
      g.fillStyle = 'rgba(27,29,31,0.16)'; g.strokeStyle = INK; g.lineWidth = 1;
      g.beginPath(); g.moveTo(-L / 2, -B / 2); g.lineTo(L / 2 - B, -B / 2); g.lineTo(L / 2, 0); g.lineTo(L / 2 - B, B / 2); g.lineTo(-L / 2, B / 2); g.closePath(); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(-L / 2 - 6, 0); g.lineTo(L / 2 + 6, 0);
      for (const k of [-0.25, 0, 0.25]) { g.moveTo(k * L, -B / 2 - 3); g.lineTo(k * L, B / 2 + 3); }
      g.stroke(); g.restore();
    }

    // district names, spaced capitals
    const label = (t: string, x: number, z: number, size: number, col = INK) => {
      g.font = `900 ${size}px "Sofia Sans Extra Condensed"`; g.fillStyle = col; g.textAlign = 'center';
      (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${size * 0.42}px`;
      const px = this.W(x), py = this.Z(z);
      g.save(); g.strokeStyle = SALT; g.lineWidth = 9; g.lineJoin = 'round'; g.strokeText(t, px + size * 0.21, py); g.restore();
      g.fillStyle = col; this.halo(g, t, px + size * 0.21, py, 8);
      (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
    };
    label('MIKRO', 0, -470, 22);
    label('OLD PORT', -190, -150, 16);
    label('THE TERRACES', 200, -150, 16);
    label('THE FLOOR', -360, 250, 26, COBALT);
    label('TUNDAY KEBAB', 44, -52, 9); // [cinema pass] the stall on the spawn avenue (src/world/cinema.ts)
    g.fillStyle = INK; g.beginPath(); g.arc(this.W(15), this.Z(-52), 3, 0, Math.PI * 2); g.fill();
    // soundings printed across what is now land
    g.font = 'italic 13px "Old Standard TT"'; g.textAlign = 'center'; g.fillStyle = 'rgba(27,29,31,0.6)';
    // soundings in survey lines: the launch ran north–south lines 70 m apart, sounding every 34 m
    const zs0 = Math.max(26, Math.floor(this.wb.z0 / 34) * 34 + 26), xs0 = Math.floor(this.wb.x0 / 70) * 70;
    const placed: number[] = [];
    for (let x = xs0; x < this.wb.x1 + 40; x += 70) {
      for (let z = zs0; z < this.wb.z1 + 40; z += 34) {
        const jx = x + (r() - 0.5) * 4 + (z - zs0) * 0.06, jz = z + (r() - 0.5) * 6;
        const px = this.W(jx), py = this.Z(jz);
        if (px < x0 + 12 || px > x1 - 12 || py > y1 - 10) continue;
        if (POOLS.some((p) => Math.hypot(jx - p.x, jz - p.z) < p.r + 12)) continue;
        if (this.labelRects.some(([lx, ly, lw, lh]) => px > lx - 22 && px < lx + lw + 26 && py > ly - 16 && py < ly + lh + 22)) continue;
        const d = WORLD.tide - seabedHeight(jx, jz);
        let near = false;
        for (let k = 0; k < placed.length; k += 2) if (Math.abs(placed[k] - px) < 18 && Math.abs(placed[k + 1] - py) < 14) { near = true; break; }
        if (near) continue;
        placed.push(px, py);
        const whole = Math.floor(d), dec = Math.floor((d - whole) * 10);
        g.font = 'italic 13px "Old Standard TT"'; g.fillText(String(whole), px, py);
        g.font = 'italic 11px "Old Standard TT"'; g.textAlign = 'left'; g.fillText(String(dec), px + 5, py + 4); g.textAlign = 'center';
      }
    }



    // compass rose, in the old sea
    this.rose(g, x1 - 84, y1 - 90, 62);

    g.restore();

    // graduated neatline
    this.neatline(g, x0, y0, x1, y1);
    (this.side.querySelector('.cs-scale .bar') as HTMLElement).style.width = `${250 * s}px`;
  }

  private isobaths(g: CanvasRenderingContext2D) {
    const step = 12;
    const xA = Math.floor(this.wb.x0 / 12) * 12 - 24, xB = this.wb.x1 + 24, zA = Math.max(0, Math.floor(this.wb.z0 / 12) * 12), zB = this.wb.z1 + 24;
    if (zB <= zA) return;
    const nx = Math.ceil((xB - xA) / step), nz = Math.ceil((zB - zA) / step);
    const D = new Float32Array((nx + 1) * (nz + 1));
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) D[j * (nx + 1) + i] = WORLD.tide - seabedHeight(xA + i * step, zA + j * step);
    const levels = [5, 6, 7, 8, 9, 10];
    for (const lv of levels) {
      g.strokeStyle = lv % 2 ? 'rgba(31,79,163,0.55)' : 'rgba(31,79,163,0.85)';
      g.lineWidth = lv % 2 ? 0.7 : 1;
      g.setLineDash(lv % 2 ? [2, 3] : []);
      g.beginPath();
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const a = D[j * (nx + 1) + i], b = D[j * (nx + 1) + i + 1], c = D[(j + 1) * (nx + 1) + i + 1], d = D[(j + 1) * (nx + 1) + i];
        const code = (a > lv ? 1 : 0) | (b > lv ? 2 : 0) | (c > lv ? 4 : 0) | (d > lv ? 8 : 0);
        if (code === 0 || code === 15) continue;
        const x = xA + i * step, z = zA + j * step;
        const lerp = (p: number, q: number) => (lv - p) / (q - p);
        const pts: [number, number][] = [];
        if ((code & 1) !== (code & 2) >> 1) pts.push([x + lerp(a, b) * step, z]);
        if (((code & 2) >> 1) !== ((code & 4) >> 2)) pts.push([x + step, z + lerp(b, c) * step]);
        if (((code & 4) >> 2) !== ((code & 8) >> 3)) pts.push([x + lerp(d, c) * step, z + step]);
        if (((code & 8) >> 3) !== (code & 1)) pts.push([x, z + lerp(a, d) * step]);
        for (let k = 0; k + 1 < pts.length; k += 2) { g.moveTo(this.W(pts[k][0]), this.Z(pts[k][1])); g.lineTo(this.W(pts[k + 1][0]), this.Z(pts[k + 1][1])); }
      }
      g.stroke();
    }
    g.setLineDash([]);
  }

  private rose(g: CanvasRenderingContext2D, cx: number, cy: number, R: number) {
    g.save(); g.translate(cx, cy);
    g.fillStyle = SALT; g.beginPath(); g.arc(0, 0, R + 4, 0, Math.PI * 2); g.fill();
    g.strokeStyle = COBALT; g.lineWidth = 1;
    for (const rr of [R, R - 12, R - 30]) { g.beginPath(); g.arc(0, 0, rr, 0, Math.PI * 2); g.stroke(); }
    for (let d = 0; d < 360; d += 2) {
      const a = (d - 90) * Math.PI / 180, l = d % 30 === 0 ? 9 : d % 10 === 0 ? 6 : 3;
      g.beginPath(); g.moveTo(Math.cos(a) * R, Math.sin(a) * R); g.lineTo(Math.cos(a) * (R - l), Math.sin(a) * (R - l)); g.stroke();
      if (d % 90 === 0) {
        g.save(); g.rotate(a + Math.PI / 2); g.fillStyle = COBALT; g.font = '11px "Martian Mono"'; g.textAlign = 'center';
        g.fillText(String(d).padStart(3, '0'), 0, -R + 22); g.restore();
      }
    }
    // magnetic inner ring offset 4° (variation 1961)
    g.save(); g.rotate(-4 * Math.PI / 180);
    for (let d = 0; d < 360; d += 5) { const a = (d - 90) * Math.PI / 180; g.beginPath(); g.moveTo(Math.cos(a) * (R - 30), Math.sin(a) * (R - 30)); g.lineTo(Math.cos(a) * (R - 34 - (d % 45 ? 0 : 4)), Math.sin(a) * (R - 34 - (d % 45 ? 0 : 4))); g.stroke(); }
    g.restore();
    // star
    const pts = (len: number, wid: number, rot: number, fillA: string, fillB: string) => {
      g.save(); g.rotate(rot);
      g.fillStyle = fillA; g.beginPath(); g.moveTo(0, -len); g.lineTo(wid, 0); g.lineTo(0, 0); g.fill();
      g.fillStyle = fillB; g.beginPath(); g.moveTo(0, -len); g.lineTo(-wid, 0); g.lineTo(0, 0); g.fill();
      g.strokeStyle = INK; g.lineWidth = 0.6; g.beginPath(); g.moveTo(0, -len); g.lineTo(wid, 0); g.lineTo(0, 0); g.lineTo(-wid, 0); g.closePath(); g.stroke();
      g.restore();
    };
    for (let k = 0; k < 4; k++) pts(R - 38, 6, k * Math.PI / 2 + Math.PI / 4, SALT, INK);
    for (let k = 0; k < 4; k++) pts(R - 16, 9, k * Math.PI / 2, k === 0 ? SULFUR : SALT, INK);
    g.fillStyle = INK; g.font = '900 15px "Sofia Sans Extra Condensed"'; g.textAlign = 'center'; g.fillText('N', 0, -R - 8);
    g.restore();
  }

  private neatline(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
    const b = 9;
    g.strokeStyle = INK; g.lineWidth = 1.6; g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    g.lineWidth = 0.8; g.strokeRect(x0 - b, y0 - b, x1 - x0 + 2 * b, y1 - y0 + 2 * b);
    g.lineWidth = 2.2; g.strokeRect(x0 - b - 6, y0 - b - 6, x1 - x0 + 2 * b + 12, y1 - y0 + 2 * b + 12);
    // alternating graduation every 100 m
    g.fillStyle = INK;
    let k = 0;
    for (let x = Math.ceil(this.wb.x0 / 100) * 100; this.W(x) < x1; x += 100, k++) {
      const a = Math.max(x0, this.W(x)), c = Math.min(x1, this.W(x + 100));
      if (k % 2) { g.fillRect(a, y0 - b, c - a, b); g.fillRect(a, y1, c - a, b); }
    }
    k = 0;
    for (let z = Math.ceil(this.wb.z0 / 100) * 100; this.Z(z) < y1; z += 100, k++) {
      const a = Math.max(y0, this.Z(z)), c = Math.min(y1, this.Z(z + 100));
      if (k % 2) { g.fillRect(x0 - b, a, b, c - a); g.fillRect(x1, a, b, c - a); }
    }
  }

  private drawOverlay() {
    const g = this.over.getContext('2d')!;
    const { x0, y0, x1, y1 } = this.view;
    g.clearRect(0, 0, this.over.width, this.over.height);
    g.save(); g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip();
    // pencil annotations, as a navigator marks up a chart: graphite rings, an italic hand, no chips
    const pencil = (cx: number, cy: number, rr: number, seed: number) => {
      g.strokeStyle = 'rgba(74,70,64,0.9)'; g.lineWidth = 1.3; g.lineCap = 'round';
      for (let pass = 0; pass < 2; pass++) {
        g.beginPath();
        for (let k = 0; k <= 40; k++) {
          const a = (k / 40) * Math.PI * 2.15 + seed + pass * 0.4;
          const q = rr * (1 + 0.07 * Math.sin(a * 3 + seed) + pass * 0.05);
          const qx = cx + Math.cos(a) * q, qy = cy + Math.sin(a) * q * 0.92;
          if (k) g.lineTo(qx, qy); else g.moveTo(qx, qy);
        }
        g.stroke();
      }
    };
    const note = (t: string, x: number, y: number) => {
      g.font = 'italic 16px "Old Standard TT"'; g.textAlign = 'left';
      g.save(); g.strokeStyle = SALT; g.lineWidth = 4; g.lineJoin = 'round'; g.strokeText(t, x, y); g.restore();
      g.fillStyle = '#3d3a35'; g.fillText(t, x, y);
    };
    const o = state.objective;
    if (o) {
      const ox = this.W(o.x), oy = this.Z(o.z);
      g.fillStyle = SULFUR; g.beginPath(); g.arc(ox, oy, 5, 0, Math.PI * 2); g.fill();
      g.strokeStyle = INK; g.lineWidth = 1; g.beginPath(); g.moveTo(ox - 9, oy); g.lineTo(ox + 9, oy); g.moveTo(ox, oy - 9); g.lineTo(ox, oy + 9); g.stroke();
      pencil(ox, oy, 15, 1.3);
      g.strokeStyle = 'rgba(74,70,64,0.9)'; g.lineWidth = 1.1; g.beginPath(); g.moveTo(ox + 12, oy - 10); g.quadraticCurveTo(ox + 26, oy - 26, ox + 38, oy - 26); g.stroke();
      note(o.title, ox + 42, oy - 21);
    }
    // sea marks recorded so far: the surveyor's bench mark, with its year
    for (const m of log.seaMarks) {
      const mx = this.W(m.x), my = this.Z(m.z);
      g.fillStyle = SALT; g.strokeStyle = INK; g.lineWidth = 1.3;
      g.beginPath(); g.moveTo(mx, my - 8); g.lineTo(mx + 7, my + 5); g.lineTo(mx - 7, my + 5); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = INK; g.beginPath(); g.arc(mx, my + 1, 1.5, 0, Math.PI * 2); g.fill();
      g.font = '11px "Martian Mono"'; g.textAlign = 'left';
      const yr = m.label.match(/^\d{4}/)?.[0] ?? '';
      if (yr) { g.save(); g.strokeStyle = SALT; g.lineWidth = 3.5; g.lineJoin = 'round'; g.strokeText(yr, mx + 10, my + 5); g.restore(); g.fillStyle = INK; g.fillText(yr, mx + 10, my + 5); }
    }
    if (state.seaMarkNear) { const mx = this.W(state.seaMarkNear.x), my = this.Z(state.seaMarkNear.z); pencil(mx, my, 11, 2.2); note('?', mx - 3, my + 6); }
    // where the side events start: a pennant on a staff, named
    for (const a of state.activityPosts ?? []) {
      const ax = this.W(a.x), ay = this.Z(a.z);
      g.strokeStyle = INK; g.lineWidth = 1.4; g.beginPath(); g.moveTo(ax, ay + 3); g.lineTo(ax, ay - 17); g.stroke();
      g.fillStyle = SALT; g.beginPath(); g.moveTo(ax, ay - 17); g.lineTo(ax + 14, ay - 12.5); g.lineTo(ax, ay - 8); g.closePath(); g.fill(); g.lineWidth = 1.1; g.stroke();
      const rec = state.records?.[a.id];
      note(a.title + (rec != null ? (a.kind === 'trial' ? `, best ${Math.floor(rec / 60)}:${(rec % 60).toFixed(1).padStart(4, '0')}` : `, best ${rec}`) : ''), ax + 18, ay - 7);
    }
    // whoever is asking for the driver
    if (state.lead && !state.objective) {
      const lx = this.W(state.lead.x), ly = this.Z(state.lead.z);
      g.fillStyle = INK; g.beginPath(); g.arc(lx, ly, 3.5, 0, Math.PI * 2); g.fill();
      pencil(lx, ly, 11, 0.6); note(state.lead.name, lx + 16, ly + 5);
    }
    // the Authority, in red ink: units as crosses, roadblocks as bars
    g.strokeStyle = SIGNAL; g.lineWidth = 2.2;
    for (const u of state.pursuerPos ?? []) { const ux = this.W(u.x), uy = this.Z(u.z); g.beginPath(); g.moveTo(ux - 5, uy - 5); g.lineTo(ux + 5, uy + 5); g.moveTo(ux + 5, uy - 5); g.lineTo(ux - 5, uy + 5); g.stroke(); }
    g.fillStyle = SIGNAL;
    for (const b of state.roadblocks ?? []) g.fillRect(this.W(b.x) - 8, this.Z(b.z) - 2.5, 16, 5);
    if (state.quarry) {
      const qx = this.W(state.quarry.x), qy = this.Z(state.quarry.z);
      g.fillStyle = OXIDE; g.strokeStyle = SALT; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(qx, qy - 8); g.lineTo(qx + 8, qy); g.lineTo(qx, qy + 8); g.lineTo(qx - 8, qy); g.closePath(); g.fill(); g.stroke();
    }
    // the driver's own mark: a pencil cross, a ruled pencil line from the vehicle, bearing and distance
    const wp = state.waypoint;
    if (wp) {
      const wx = this.W(wp.x), wy = this.Z(wp.z), vx = this.W(state.player.x), vy = this.Z(state.player.z);
      g.strokeStyle = 'rgba(74,70,64,0.75)'; g.lineWidth = 1.2; g.setLineDash([7, 5]);
      g.beginPath(); g.moveTo(vx, vy); g.lineTo(wx, wy); g.stroke(); g.setLineDash([]);
      g.lineCap = 'round';
      for (const [col, lw] of [[SALT, 6], ['#3d3a35', 2.4]] as const) {
        g.strokeStyle = col; g.lineWidth = lw;
        g.beginPath(); g.moveTo(wx - 8, wy - 8); g.lineTo(wx + 8, wy + 8); g.moveTo(wx + 8, wy - 8); g.lineTo(wx - 8, wy + 8); g.stroke();
      }
      g.lineCap = 'butt';
      const fresh = performance.now() - this.markedAt < 260 && !prefs.calm;
      pencil(wx, wy, fresh ? 22 : 15, 2.9);
      const dx = wp.x - state.player.x, dz = wp.z - state.player.z, dist = Math.hypot(dx, dz);
      note(dist < 1000 ? `${Math.round(dist / 10) * 10} m` : `${(dist / 1000).toFixed(1)} km`, wx + 18, wy + 20);
    }
    // the cross the arrow keys (or the mouse) move: thin ink cross-hairs with a gap at the centre
    if (this.crossShown) {
      const cx = this.W(this.cross.x), cy = this.Z(this.cross.z);
      g.strokeStyle = INK; g.lineWidth = 1;
      g.beginPath();
      for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(cx + ax * 6, cy + ay * 6); g.lineTo(cx + ax * 20, cy + ay * 20); }
      g.stroke();
      g.strokeRect(cx - 2, cy - 2, 4, 4);
    }
    const px = this.W(state.player.x), py = this.Z(state.player.z);
    const deg = 90 - (state.heading * 180) / Math.PI;
    g.save(); g.translate(px, py); g.rotate((deg * Math.PI) / 180);
    g.fillStyle = INK; g.strokeStyle = SALT; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, -13); g.lineTo(8, 10); g.lineTo(0, 5); g.lineTo(-8, 10); g.closePath(); g.stroke(); g.fill();
    g.restore();
    pencil(px, py, 22, 4.1);
    g.restore();

    const tally = this.side.querySelector('.cs-tally') as HTMLElement;
    const found = Math.max(log.seaMarks.length, state.seaMarks?.found ?? 0), total = state.seaMarks?.total ?? log.seaTotal;
    const tk = `${found}/${total}`;
    if (tally.dataset.k !== tk) {
      tally.dataset.k = tk;
      tally.innerHTML = `<div class="cs-h">SEA MARKS</div><div class="tl"><b class="mono">${found} / ${total}</b><span class="boxes">${Array.from({ length: total }, (_, i) => `<i class="${i < found ? 'x' : ''}"></i>`).join('')}</span></div>`;
    }
    const ob = state.objective;
    const key = ob ? `${ob.id}|${Math.round(Math.hypot(ob.x - state.player.x, ob.z - state.player.z) / 10)}` : '';
    if (this.objBox.dataset.k !== key) {
      this.objBox.dataset.k = key;
      this.objBox.innerHTML = ob ? `<div class="cs-h">JOB</div><b>${esc(ob.title)}</b><span class="mono">${Math.round(Math.hypot(ob.x - state.player.x, ob.z - state.player.z) / 10) * 10} M</span>` : '';
    }
  }
}
