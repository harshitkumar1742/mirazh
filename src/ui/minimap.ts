/**
 * Minimap: a square inset torn from the nautical chart (spec 04), not a radar circle.
 * North-up, printed north arrow, the vehicle as a rotating ink arrow at the centre.
 * Shows roads (hairlines; made avenues tinted sulfur), the coast and sea wall, the old
 * sea hatched in ghost cobalt, brine pools, wrecks, the objective (sulfur flag, pinned to
 * the edge with a bearing tick when off-sheet), Authority units (red ink ticks) and named
 * NPCs (ink dots; names when close). Zooms out with speed. Lives in #hud, so it is hidden
 * in menus, overlays and while documents are up.
 */
import { state } from '../core/state';
import { WORLD } from '../core/palette';
import { ROADS_X, ROADS_Z, ROAD_W, RAMPS, PIER } from '../world/city';
import { POOLS } from '../world/terrain';
import { SHIPS } from '../world/ships';
import { vnoise } from '../core/rng';
import { log } from './record';
import { h, INK, SALT, BONE, COBALT, SULFUR, BRINE, SIGNAL, OXIDE } from './paper';

/** static sheet: world rectangle and resolution (px per metre) */
const B = { x0: -1300, x1: 1300, z0: -820, z1: 1500 };
const RES = 0.9;
const SIZE = 208;

export class Minimap {
  el: HTMLElement;
  private cv: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private sheet: HTMLCanvasElement | null = null;
  private zoom = 0.75; // px per metre on screen, eased
  private lastDraw = 0;

  constructor(parent: HTMLElement) {
    this.el = h('div', 'h-mini');
    this.el.innerHTML = `<canvas width="${SIZE * 2}" height="${SIZE * 2}"></canvas>
      <div class="mm-n">N</div>`;
    this.cv = this.el.querySelector('canvas')!;
    this.g = this.cv.getContext('2d')!;
    parent.appendChild(this.el);
    // build the sheet after first paint; fonts are ready by then
    requestAnimationFrame(() => setTimeout(() => (this.sheet = this.buildSheet()), 50));
  }

  /** Paint the chart once at a fixed scale; each frame crops it. */
  private buildSheet() {
    const W = Math.ceil((B.x1 - B.x0) * RES), H = Math.ceil((B.z1 - B.z0) * RES);
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d')!;
    const X = (x: number) => (x - B.x0) * RES, Z = (z: number) => (z - B.z0) * RES;
    const coast = Z(WORLD.coastZ);
    // paper, land buff, old sea hatched in ghost cobalt
    g.fillStyle = SALT; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(207,198,180,0.5)'; g.fillRect(0, 0, W, coast);
    g.fillStyle = 'rgba(31,79,163,0.10)'; g.fillRect(0, coast, W, H - coast);
    g.strokeStyle = 'rgba(31,79,163,0.34)'; g.lineWidth = 0.8;
    g.beginPath();
    for (let d = -H; d < W + H; d += 7) { g.moveTo(d, coast); g.lineTo(d + (H - coast), H); }
    g.stroke();
    // brine pools: irregular shores, as on the chart
    for (const p of POOLS) {
      g.beginPath();
      for (let k = 0; k <= 40; k++) {
        const a = (k / 40) * Math.PI * 2;
        const rr = p.r * RES * (0.8 + 0.3 * vnoise(Math.cos(a) * 1.6 + p.x * 0.01, Math.sin(a) * 1.6 + p.z * 0.01));
        const qx = X(p.x) + Math.cos(a) * rr * 1.08, qy = Z(p.z) + Math.sin(a) * rr * 0.9;
        if (k) g.lineTo(qx, qy); else g.moveTo(qx, qy);
      }
      g.closePath(); g.fillStyle = SALT; g.fill();
      g.globalAlpha = 0.65; g.fillStyle = BRINE; g.fill(); g.globalAlpha = 1;
    }
    // wrecks to scale
    g.fillStyle = 'rgba(27,29,31,0.55)';
    for (const s of SHIPS) {
      g.save(); g.translate(X(s.x), Z(s.z)); g.rotate(-s.yaw);
      g.fillRect(-s.len * RES / 2, -s.len * 0.08 * RES, s.len * RES, s.len * 0.16 * RES);
      g.restore();
    }
    // roads: made avenues tinted, all as double hairlines
    const xs = [...ROADS_X].sort((a, b) => a - b), zs = [...ROADS_Z].sort((a, b) => a - b);
    const rw = ROAD_W * RES, zA = Z(zs[0]), zB = Z(zs[zs.length - 1]);
    g.fillStyle = 'rgba(230,184,28,0.55)';
    xs.forEach((x, i) => { if (i % 3 === 1 || i === xs.length - 1) g.fillRect(X(x) - rw / 2, zA - rw / 2, rw, zB - zA + rw); });
    zs.forEach((z, j) => { if (j % 2 === 0 || j === zs.length - 1) g.fillRect(X(xs[0]) - rw / 2, Z(z) - rw / 2, X(xs[xs.length - 1]) - X(xs[0]) + rw, rw); });
    g.fillRect(0, Z(-14) - rw / 2, W, rw); // the Corniche runs out of town both ways
    for (const r of RAMPS) g.fillRect(X(r.x) - (r.width * RES) / 2, coast, r.width * RES, 60 * RES);
    g.strokeStyle = 'rgba(27,29,31,0.8)'; g.lineWidth = 0.9;
    g.beginPath();
    for (const x of xs) for (const e of [-1, 1]) { g.moveTo(X(x) + e * rw / 2, zA - rw / 2); g.lineTo(X(x) + e * rw / 2, zB + rw / 2); }
    for (const z of zs) for (const e of [-1, 1]) { g.moveTo(X(xs[0]) - rw / 2, Z(z) + e * rw / 2); g.lineTo(X(xs[xs.length - 1]) + rw / 2, Z(z) + e * rw / 2); }
    for (const e of [-1, 1]) { g.moveTo(0, Z(-14) + e * rw / 2); g.lineTo(W, Z(-14) + e * rw / 2); }
    g.stroke();
    // pier
    g.fillStyle = BONE; g.fillRect(X(PIER.x - PIER.w / 2), coast, PIER.w * RES + 1, PIER.len * RES);
    g.strokeStyle = INK; g.lineWidth = 0.8; g.strokeRect(X(PIER.x - PIER.w / 2), coast, PIER.w * RES + 1, PIER.len * RES);
    // the coast: heavy ink, the sea wall
    g.strokeStyle = INK; g.lineWidth = 2.6;
    g.beginPath(); g.moveTo(0, coast); g.lineTo(W, coast); g.stroke();
    return c;
  }

  update(dt: number) {
    const s = state;
    // zoom out with speed: 0.75 px/m at rest down to 0.32 px/m flat out (eased, not snapped)
    const target = 0.75 - Math.min(1, Math.abs(s.kmh) / 130) * 0.43;
    this.zoom += (target - this.zoom) * Math.min(1, dt * 1.6);
    const now = performance.now();
    if (now - this.lastDraw < 50) return; // 20 fps is plenty for a chart
    this.lastDraw = now;
    if (!this.sheet) return;
    const g = this.g, S = SIZE * 2; // drawn at 2x for crisp lines
    const k = (this.zoom * 2) / RES; // sheet px -> canvas px
    const cx = (s.player.x - B.x0) * RES, cz = (s.player.z - B.z0) * RES;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = SALT; g.fillRect(0, 0, S, S);
    g.imageSmoothingEnabled = true;
    const sw = S / k;
    g.drawImage(this.sheet, cx - sw / 2, cz - sw / 2, sw, sw, 0, 0, S, S);
    const toC = (x: number, z: number): [number, number] => [S / 2 + (x - s.player.x) * this.zoom * 2, S / 2 + (z - s.player.z) * this.zoom * 2];
    const inside = (p: [number, number], m = 10) => p[0] > m && p[0] < S - m && p[1] > m && p[1] < S - m;

    // named NPCs: ink dots; names when close
    for (const n of s.npcs ?? []) {
      const p = toC(n.x, n.z);
      if (!inside(p, 4)) continue;
      g.fillStyle = INK; g.beginPath(); g.arc(p[0], p[1], 4.5, 0, Math.PI * 2); g.fill();
      g.strokeStyle = SALT; g.lineWidth = 1.5; g.stroke();
      if (Math.hypot(n.x - s.player.x, n.z - s.player.z) < 140) {
        g.font = 'italic 22px "Old Standard TT"'; g.textAlign = 'left';
        g.save(); g.strokeStyle = SALT; g.lineWidth = 5; g.lineJoin = 'round'; g.strokeText(n.name, p[0] + 9, p[1] + 7); g.restore();
        g.fillStyle = INK; g.fillText(n.name, p[0] + 9, p[1] + 7);
      }
    }
    // sea marks already recorded: the surveyor's bench-mark triangle
    for (const m of log.seaMarks) {
      const p = toC(m.x, m.z);
      if (!inside(p, 6)) continue;
      g.fillStyle = SALT; g.strokeStyle = INK; g.lineWidth = 2;
      g.beginPath(); g.moveTo(p[0], p[1] - 9); g.lineTo(p[0] + 8, p[1] + 6); g.lineTo(p[0] - 8, p[1] + 6); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = INK; g.beginPath(); g.arc(p[0], p[1] + 1, 2, 0, Math.PI * 2); g.fill();
    }
    // a mark not yet recorded, close by: a pencilled query
    if (s.seaMarkNear) {
      const p = toC(s.seaMarkNear.x, s.seaMarkNear.z);
      if (inside(p, 8)) {
        g.strokeStyle = 'rgba(61,58,53,0.9)'; g.lineWidth = 2; g.setLineDash([4, 3]);
        g.beginPath(); g.arc(p[0], p[1], 13, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
        g.font = 'italic 24px "Old Standard TT"'; g.textAlign = 'center'; g.fillStyle = '#3d3a35'; g.fillText('?', p[0], p[1] + 8);
      }
    }
    // side activities: a pennant on a staff where each one starts
    for (const a of s.activityPosts ?? []) {
      const p = toC(a.x, a.z);
      if (!inside(p, 8)) continue;
      g.strokeStyle = INK; g.lineWidth = 2; g.beginPath(); g.moveTo(p[0], p[1] + 4); g.lineTo(p[0], p[1] - 22); g.stroke();
      g.fillStyle = SALT; g.beginPath(); g.moveTo(p[0], p[1] - 22); g.lineTo(p[0] + 18, p[1] - 16); g.lineTo(p[0], p[1] - 10); g.closePath(); g.fill(); g.lineWidth = 1.5; g.stroke();
    }
    // whoever in town is asking for the driver: a ringed ink dot
    if (s.lead && !s.objective) {
      const p = toC(s.lead.x, s.lead.z);
      if (inside(p, 8)) { g.strokeStyle = INK; g.lineWidth = 2; g.beginPath(); g.arc(p[0], p[1], 10, 0, Math.PI * 2); g.stroke(); }
    }
    // Authority roadblocks: a red bar across the road
    for (const b of s.roadblocks ?? []) {
      const p = toC(b.x, b.z);
      if (!inside(p, 6)) continue;
      g.fillStyle = SIGNAL; g.fillRect(p[0] - 12, p[1] - 4, 24, 8);
      g.strokeStyle = SALT; g.lineWidth = 1.5; g.strokeRect(p[0] - 12, p[1] - 4, 24, 8);
    }
    // the quarry (the van being run down): an oxide diamond
    if (s.quarry) {
      const p = toC(s.quarry.x, s.quarry.z);
      if (inside(p, 8)) {
        g.fillStyle = OXIDE; g.strokeStyle = SALT; g.lineWidth = 2;
        g.beginPath(); g.moveTo(p[0], p[1] - 11); g.lineTo(p[0] + 11, p[1]); g.lineTo(p[0], p[1] + 11); g.lineTo(p[0] - 11, p[1]); g.closePath(); g.fill(); g.stroke();
      }
    }
    // the driver's own mark: a pencil cross, and a pencil line to it
    if (s.waypoint) {
      let p = toC(s.waypoint.x, s.waypoint.z);
      if (!inside(p, 14)) {
        const dx = p[0] - S / 2, dz = p[1] - S / 2, m = Math.max(Math.abs(dx), Math.abs(dz)) / (S / 2 - 18);
        p = [S / 2 + dx / m, S / 2 + dz / m];
      }
      g.strokeStyle = 'rgba(61,58,53,0.6)'; g.lineWidth = 2; g.setLineDash([6, 5]);
      g.beginPath(); g.moveTo(S / 2, S / 2); g.lineTo(p[0], p[1]); g.stroke(); g.setLineDash([]);
      g.strokeStyle = SALT; g.lineWidth = 7; g.lineCap = 'round';
      for (let pass = 0; pass < 2; pass++) {
        g.beginPath(); g.moveTo(p[0] - 9, p[1] - 9); g.lineTo(p[0] + 9, p[1] + 9); g.moveTo(p[0] + 9, p[1] - 9); g.lineTo(p[0] - 9, p[1] + 9); g.stroke();
        g.strokeStyle = '#3d3a35'; g.lineWidth = 3;
      }
      g.lineCap = 'butt';
    }
    // Authority units: red ink ticks
    for (const u of s.pursuerPos ?? []) {
      const p = toC(u.x, u.z);
      if (!inside(p, 4)) continue;
      g.strokeStyle = SIGNAL; g.lineWidth = 4;
      g.beginPath(); g.moveTo(p[0] - 7, p[1] - 7); g.lineTo(p[0] + 7, p[1] + 7); g.moveTo(p[0] + 7, p[1] - 7); g.lineTo(p[0] - 7, p[1] + 7); g.stroke();
    }
    // objective: a sulfur flag; pinned to the torn edge with a tick when off-sheet
    const o = s.objective;
    if (o && o.wx != null && o.wz != null) {
      // the route's next point: a faint pencil line from the vehicle to it
      const w = toC(o.wx, o.wz);
      g.strokeStyle = 'rgba(61,58,53,0.55)'; g.lineWidth = 2; g.setLineDash([6, 5]);
      g.beginPath(); g.moveTo(S / 2, S / 2); g.lineTo(w[0], w[1]); g.stroke(); g.setLineDash([]);
    }
    if (o) {
      let p = toC(o.x, o.z);
      const off = !inside(p, 18);
      if (off) {
        const dx = p[0] - S / 2, dz = p[1] - S / 2, m = Math.max(Math.abs(dx), Math.abs(dz)) / (S / 2 - 22);
        p = [S / 2 + dx / m, S / 2 + dz / m];
      }
      g.strokeStyle = INK; g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(p[0], p[1] - 30); g.stroke();
      g.fillStyle = SULFUR; g.beginPath(); g.moveTo(p[0], p[1] - 30); g.lineTo(p[0] + 22, p[1] - 23); g.lineTo(p[0], p[1] - 16); g.closePath(); g.fill();
      g.lineWidth = 1.5; g.stroke();
      if (!off) { g.fillStyle = INK; g.beginPath(); g.arc(p[0], p[1], 4, 0, Math.PI * 2); g.fill(); }
    }
    // the vehicle (or the driver on foot): an ink arrow, salt-rimmed, always at the centre
    const deg = 90 - (s.heading * 180) / Math.PI;
    g.save(); g.translate(S / 2, S / 2); g.rotate((deg * Math.PI) / 180);
    g.fillStyle = INK; g.strokeStyle = SALT; g.lineWidth = 4; g.lineJoin = 'round';
    const r = s.onFoot ? 0.7 : 1;
    g.beginPath(); g.moveTo(0, -22 * r); g.lineTo(14 * r, 16 * r); g.lineTo(0, 8 * r); g.lineTo(-14 * r, 16 * r); g.closePath(); g.stroke(); g.fill();
    g.restore();
  }
}

void COBALT;
