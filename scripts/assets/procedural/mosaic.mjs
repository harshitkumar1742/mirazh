// Procedural mosaic murals: a flat "cartoon" is drawn in SVG, then re-laid as glazed ceramic tiles
// (rows with jitter, per-tile glaze, grout, missing tiles, grime streaks, sun-bleached top).
import { svgImage, hex, blank } from '../lib/raster.mjs';
import { mulberry32, vnoise, fbm, smoothstep } from '../lib/noise.mjs';

const C = {
  salt: '#F1ECE1', bone: '#CFC6B4', taupe: '#8C8474', teal: '#2F4A52', ink: '#1B1D1F', mint: '#9CC5B3',
  apricot: '#E8A77C', sky: '#A9C4D4', cobalt: '#1F4FA3', sulfur: '#E6B81C', oxide: '#A6452A', zenith: '#6FA3C7',
};
const VW = 900, VH = 1600; // design space (9:16)
const poly = (pts, fill, extra = '') => `<polygon points="${pts.map((p) => p.join(',')).join(' ')}" fill="${fill}" ${extra}/>`;
const OUT = `stroke="${C.teal}" stroke-width="9" stroke-linejoin="round"`;

function border(seed) {
  // frame of alternating squares, like the tiled reveals on Soviet housing murals
  let s = `<rect x="0" y="0" width="${VW}" height="${VH}" fill="none" stroke="${C.oxide}" stroke-width="56"/>`;
  const step = 40; let k = 0;
  for (let x = 8; x < VW; x += step, k++) { s += `<rect x="${x}" y="10" width="20" height="20" fill="${k % 2 ? C.salt : C.sulfur}"/><rect x="${x}" y="${VH - 30}" width="20" height="20" fill="${k % 2 ? C.sulfur : C.salt}"/>`; }
  for (let y = 48; y < VH - 40; y += step, k++) { s += `<rect x="10" y="${y}" width="20" height="20" fill="${k % 2 ? C.salt : C.sulfur}"/><rect x="${VW - 30}" y="${y}" width="20" height="20" fill="${k % 2 ? C.sulfur : C.salt}"/>`; }
  return s + `<rect x="28" y="28" width="${VW - 56}" height="${VH - 56}" fill="none" stroke="${C.teal}" stroke-width="8"/>`;
}

function fish(x, y, len, rot, body, fin) {
  const h = len * 0.38;
  return `<g transform="translate(${x},${y}) rotate(${rot})" ${OUT.replace('9', '6')}>` +
    poly([[len * 0.35, 0], [len * 0.62, -h * 0.75], [len * 0.62, h * 0.75]], fin) +
    `<ellipse cx="0" cy="0" rx="${len * 0.45}" ry="${h * 0.5}" fill="${body}"/>` +
    poly([[-len * 0.05, -h * 0.5], [len * 0.12, -h * 0.5], [len * 0.12, h * 0.5], [-len * 0.05, h * 0.5]], fin, 'stroke="none"') +
    `<circle cx="${-len * 0.28}" cy="${-h * 0.08}" r="${len * 0.05}" fill="${C.teal}" stroke="none"/></g>`;
}

function sunRays(cx, cy, r0, r1, n, a, b, phase = 0) {
  let s = '';
  for (let i = 0; i < n; i++) {
    const t0 = (i / n) * Math.PI * 2 + phase, t1 = ((i + 0.5) / n) * Math.PI * 2 + phase;
    s += poly([[cx + Math.cos(t0) * r0, cy + Math.sin(t0) * r0], [cx + Math.cos(t0) * r1, cy + Math.sin(t0) * r1], [cx + Math.cos(t1) * r1, cy + Math.sin(t1) * r1], [cx + Math.cos(t1) * r0, cy + Math.sin(t1) * r0]], i % 2 ? a : b);
  }
  return s;
}

const MOTIFS = {
  diver(r) {
    let s = `<rect width="${VW}" height="${VH}" fill="${C.sky}"/>`;
    // sky bands raking down-left like light
    for (let i = 0; i < 7; i++) s += poly([[VW, 120 + i * 150], [VW, 190 + i * 150], [0, 560 + i * 150], [0, 490 + i * 150]], i % 2 ? C.salt : C.zenith, 'opacity="1"');
    s += `<circle cx="690" cy="250" r="170" fill="${C.apricot}"/>` + sunRays(690, 250, 120, 230, 18, C.sulfur, C.apricot) + `<circle cx="690" cy="250" r="118" fill="${C.sulfur}" ${OUT}/>`;
    // the sea: concentric splash rings where the hands meet the water
    s += `<rect y="1290" width="${VW}" height="${VH - 1290}" fill="${C.cobalt}"/>`;
    const rings = [C.sky, C.cobalt, C.salt, C.cobalt, C.mint, C.cobalt, C.sky];
    rings.forEach((c, i) => { s += `<ellipse cx="600" cy="1318" rx="${400 - i * 54}" ry="${96 - i * 13}" fill="${c}" ${i === 0 ? OUT : ''}/>`; });
    for (let i = 0; i < 4; i++) s += `<path d="M ${-20 + i * 30} ${1420 + i * 44} Q ${225} ${1385 + i * 44} ${450} ${1420 + i * 44} T ${940} ${1420 + i * 44}" fill="none" stroke="${i % 2 ? C.sky : C.mint}" stroke-width="22"/>`;
    // fish rising from the deep in an arc
    for (let i = 0; i < 9; i++) { const t = i / 8; s += fish(110 + t * 680, 1540 - Math.sin(t * Math.PI) * 90, 80 - Math.abs(t - 0.5) * 40, -20 + t * 40, [C.sulfur, C.salt, C.mint][i % 3], C.oxide); }
    // the diver: head down, arms forward, drawn in local space then tilted
    const skin = C.apricot, shade = C.oxide;
    s += `<g transform="translate(455,690) rotate(-14) scale(1.2)" ${OUT}>` +
      poly([[-26, -560], [-4, -566], [28, -130], [-44, -118]], skin) + poly([[2, -566], [22, -560], [56, -122], [16, -132]], shade) +
      poly([[-54, -150], [58, -150], [70, 150], [-66, 150]], skin) + poly([[10, -150], [58, -150], [70, 150], [14, 150]], shade, 'stroke="none"') +
      poly([[-54, -150], [58, -150], [62, -20], [-58, -20]], C.cobalt) +
      poly([[-60, -20], [62, -20], [63, 10], [-61, 10]], C.sulfur) +
      poly([[-64, 140], [-36, 140], [-16, 470], [-34, 470]], skin) + poly([[38, 140], [68, 140], [30, 470], [12, 470]], shade) +
      poly([[-34, 466], [30, 466], [0, 540]], skin) +
      `<circle cx="0" cy="222" r="50" fill="${skin}"/>` + `<path d="M -50 222 A 50 50 0 0 1 50 222 Z" fill="${C.mint}"/>` +
      `</g>`;
    // bubbles trailing
    for (let i = 0; i < 12; i++) s += `<circle cx="${130 + r() * 150}" cy="${640 + i * 52}" r="${8 + r() * 14}" fill="${C.salt}" ${OUT.replace('9', '5')}/>`;
    return s + border();
  },
  ferrySun(r) {
    let s = `<rect width="${VW}" height="${VH}" fill="${C.salt}"/>`;
    s += sunRays(450, 520, 0, 1400, 28, C.sulfur, C.salt, 0.05);
    [C.oxide, C.apricot, C.sulfur, C.apricot, C.salt].forEach((c, i) => { s += `<circle cx="450" cy="520" r="${330 - i * 62}" fill="${c}" ${i === 0 ? OUT : ''}/>`; });
    // scale-pattern sea
    const cols = [C.cobalt, C.zenith, C.mint, C.sky];
    for (let row = 0; row < 12; row++) for (let i = -1; i < 11; i++) {
      const y = 960 + row * 58, x = i * 100 + (row % 2) * 50;
      s += `<path d="M ${x - 50} ${y + 58} A 50 50 0 0 1 ${x + 50} ${y + 58} Z" fill="${cols[(row + (i & 1)) % 4]}" stroke="${C.teal}" stroke-width="6"/>`;
    }
    // the white ferry, in profile
    s += `<g ${OUT}>` + poly([[110, 900], [800, 900], [740, 1010], [170, 1010]], C.salt) +
      poly([[110, 900], [800, 900], [790, 925], [118, 925]], C.oxide) +
      poly([[230, 820], [680, 820], [700, 900], [210, 900]], C.salt) + poly([[300, 760], [600, 760], [620, 820], [290, 820]], C.salt) +
      poly([[380, 650], [440, 650], [446, 760], [374, 760]], C.salt) + poly([[380, 650], [440, 650], [442, 690], [378, 690]], C.oxide) +
      poly([[480, 650], [540, 650], [546, 760], [474, 760]], C.salt) + poly([[480, 650], [540, 650], [542, 690], [478, 690]], C.oxide) + `</g>`;
    for (let i = 0; i < 9; i++) s += `<circle cx="${250 + i * 50}" cy="860" r="12" fill="${C.cobalt}"/>`;
    for (let i = 0; i < 12; i++) s += `<circle cx="${190 + i * 48}" cy="965" r="10" fill="${C.teal}"/>`;
    for (let i = 0; i < 7; i++) { const x = 120 + r() * 660, y = 120 + r() * 300; s += `<path d="M ${x - 40} ${y} Q ${x - 18} ${y - 26} ${x} ${y} Q ${x + 18} ${y - 26} ${x + 40} ${y}" fill="none" stroke="${C.teal}" stroke-width="14" stroke-linecap="round"/>`; }
    return s + border();
  },
  shoal(r) {
    let s = `<rect width="${VW}" height="${VH}" fill="${C.cobalt}"/>`;
    for (let i = 0; i < 14; i++) s += `<circle cx="450" cy="820" r="${1100 - i * 80}" fill="${i % 2 ? C.cobalt : C.zenith}"/>`;
    s += `<circle cx="450" cy="820" r="90" fill="${C.sulfur}" ${OUT}/><circle cx="450" cy="820" r="40" fill="${C.salt}"/>`;
    const cols = [C.sulfur, C.salt, C.mint, C.apricot];
    for (let i = 0; i < 52; i++) {
      const t = i / 52, a = t * Math.PI * 6.2, rad = 150 + t * 640;
      const x = 450 + Math.cos(a) * rad * 0.82, y = 820 + Math.sin(a) * rad;
      if (x < 40 || x > VW - 40 || y < 40 || y > VH - 40) continue;
      s += fish(x, y, 70 + t * 150, (a * 180) / Math.PI + 90 + 180, cols[i % 4], i % 3 ? C.oxide : C.teal);
    }
    return s + border();
  },
  lighthouse(r) {
    let s = `<rect width="${VW}" height="${VH}" fill="${C.sky}"/>`;
    const lx = 330, ly = 470;
    for (let i = 0; i < 14; i++) {
      const a0 = -1.25 + i * 0.2, a1 = a0 + 0.1;
      s += poly([[lx, ly], [lx + Math.cos(a0) * 1500, ly + Math.sin(a0) * 1500], [lx + Math.cos(a1) * 1500, ly + Math.sin(a1) * 1500]], i % 2 ? C.sulfur : C.salt);
    }
    s += `<circle cx="${lx}" cy="${ly}" r="120" fill="${C.salt}"/>`;
    // tower, striped
    s += `<g ${OUT}>` + poly([[270, 560], [390, 560], [440, 1260], [220, 1260]], C.salt);
    for (let i = 0; i < 4; i++) { const y0 = 620 + i * 170, y1 = y0 + 80; const f = (y) => 60 + (y - 560) * (110 - 60) / 700; s += poly([[330 - f(y0), y0], [330 + f(y0), y0], [330 + f(y1), y1], [330 - f(y1), y1]], C.oxide); }
    s += poly([[250, 540], [410, 540], [410, 570], [250, 570]], C.teal) + `<rect x="280" y="400" width="100" height="140" fill="${C.sulfur}"/>` +
      poly([[260, 400], [400, 400], [330, 330]], C.oxide) + `</g>`;
    // angular rocks and the sea
    s += poly([[0, 1180], [180, 1120], [300, 1200], [480, 1150], [560, 1260], [0, 1300]], C.taupe, OUT) + poly([[120, 1180], [180, 1120], [240, 1170]], C.bone);
    for (let i = 0; i < 7; i++) s += `<path d="M -20 ${1250 + i * 52} Q 110 ${1205 + i * 52} 230 ${1250 + i * 52} T 470 ${1250 + i * 52} T 710 ${1250 + i * 52} T 950 ${1250 + i * 52} L 950 ${1600} L -20 1600 Z" fill="${[C.cobalt, C.zenith, C.cobalt, C.mint][i % 4]}" stroke="${C.teal}" stroke-width="7"/>`;
    for (let i = 0; i < 6; i++) { const x = 520 + r() * 300, y = 200 + r() * 600; s += `<path d="M ${x - 34} ${y} Q ${x - 15} ${y - 22} ${x} ${y} Q ${x + 15} ${y - 22} ${x + 34} ${y}" fill="none" stroke="${C.teal}" stroke-width="12" stroke-linecap="round"/>`; }
    return s + border();
  },
  anchor(r) {
    let s = `<rect width="${VW}" height="${VH}" fill="${C.mint}"/>`;
    for (let i = 0; i < 20; i++) s += `<rect x="0" y="${i * 80}" width="${VW}" height="40" fill="${C.sky}"/>`;
    s += `<circle cx="450" cy="760" r="400" fill="${C.cobalt}" ${OUT}/><circle cx="450" cy="760" r="340" fill="none" stroke="${C.salt}" stroke-width="14" stroke-dasharray="30 22"/>`;
    // anchor
    s += `<g ${OUT}>` +
      `<circle cx="450" cy="420" r="62" fill="none" stroke="${C.sulfur}" stroke-width="34"/>` +
      `<rect x="420" y="470" width="60" height="640" fill="${C.sulfur}"/>` +
      `<rect x="290" y="540" width="320" height="52" fill="${C.sulfur}"/>` +
      `<path d="M 190 900 Q 220 1150 450 1160 Q 680 1150 710 900 L 650 930 Q 640 1080 450 1090 Q 260 1080 250 930 Z" fill="${C.sulfur}"/>` +
      poly([[160, 880], [250, 870], [215, 960]], C.sulfur) + poly([[740, 880], [650, 870], [685, 960]], C.sulfur) + `</g>`;
    // rope coil, salt-white, wrapping the shank
    for (let i = 0; i < 6; i++) s += `<ellipse cx="450" cy="${640 + i * 34}" rx="70" ry="16" fill="none" stroke="${C.salt}" stroke-width="16"/>`;
    s += `<path d="M 520 760 Q 760 820 700 1000 Q 640 1200 820 1320" fill="none" stroke="${C.salt}" stroke-width="18"/>`;
    // starfish and shells along the foot
    for (let i = 0; i < 5; i++) { const x = 120 + i * 165, y = 1400 + (i % 2) * 60; let p = []; for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2 - Math.PI / 2; const rr = k % 2 ? 22 : 56; p.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]); } s += poly(p, i % 2 ? C.apricot : C.oxide, OUT.replace('9', '6')); }
    return s + border();
  },
  tideClock(r) {
    let s = `<rect width="${VW}" height="${VH}" fill="${C.salt}"/>`;
    s += `<rect y="0" width="${VW}" height="1080" fill="${C.sky}"/>`;
    const cx = 450, cy = 620;
    [C.teal, C.cobalt, C.sky, C.cobalt, C.salt, C.sulfur].forEach((c, i) => { s += `<circle cx="${cx}" cy="${cy}" r="${380 - i * 52}" fill="${c}" ${i === 0 ? OUT : ''}/>`; });
    // ring of moon phases
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 - Math.PI / 2, x = cx + Math.cos(a) * 326, y = cy + Math.sin(a) * 326;
      const ph = Math.cos((i / 12) * Math.PI * 2) * 30;
      s += `<circle cx="${x}" cy="${y}" r="30" fill="${C.salt}"/><circle cx="${x + ph}" cy="${y}" r="30" fill="${C.teal}" clip-path="url(#c${i})"/>` +
        `<clipPath id="c${i}"><circle cx="${x}" cy="${y}" r="30"/></clipPath>`;
    }
    // ticks
    for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2; s += `<line x1="${cx + Math.cos(a) * 236}" y1="${cy + Math.sin(a) * 236}" x2="${cx + Math.cos(a) * (i % 4 ? 256 : 272)}" y2="${cy + Math.sin(a) * (i % 4 ? 256 : 272)}" stroke="${C.salt}" stroke-width="8"/>`; }
    s += sunRays(cx, cy, 70, 170, 16, C.apricot, C.sulfur) + `<circle cx="${cx}" cy="${cy}" r="72" fill="${C.oxide}" ${OUT}/>`;
    s += poly([[cx - 12, cy], [cx + 12, cy], [cx + 4, cy - 300], [cx - 4, cy - 300]], C.teal) + poly([[cx, cy - 14], [cx, cy + 14], [cx + 200, cy + 120]], C.teal);
    // falling tide: stepped bands, the lowest one dry
    const bands = [C.cobalt, C.zenith, C.sky, C.mint, C.bone, C.salt];
    bands.forEach((c, i) => { s += `<rect x="0" y="${1080 + i * 80}" width="${VW}" height="80" fill="${c}"/><path d="M 0 ${1080 + i * 80} ${Array.from({ length: 19 }, (_, k) => `L ${k * 50} ${1080 + i * 80 + (k % 2 ? -18 : 0)}`).join(' ')} L ${VW} ${1080 + i * 80}" fill="none" stroke="${C.teal}" stroke-width="6"/>`; });
    for (let i = 0; i < 4; i++) s += `<circle cx="${160 + i * 190}" cy="1530" r="${20 + (i % 2) * 10}" fill="${C.oxide}"/>`;
    return s + border();
  },
};

export const motifs = Object.keys(MOTIFS);

export async function mosaic({ w, h, seed, params }) {
  const r = mulberry32(seed);
  const design = MOTIFS[params.motif](r);
  const cart = await svgImage(w, h, `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${VW} ${VH}" preserveAspectRatio="none">${design}</svg>`);
  return tileRelay(cart, w, h, r, params);
}

/** Re-lay a flat "cartoon" raster as glazed ceramic tiles. Shared with the claude provider (lib/texture.mjs). */
export function tileRelay(cart, w, h, r, params = {}) {
  const img = blank(w, h, hex(C.bone));
  const tile = params.tile ?? Math.round(w / 84), gap = Math.max(2, Math.round(tile * 0.16));
  const grout = hex('#B9B09E'), concrete = hex('#A79F8E');
  const ox = r() * 100, oy = r() * 100;

  // grout + concrete underlay
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const n = vnoise(x * 0.3 + ox, y * 0.3 + oy) * 0.08 + fbm(x * 0.01, y * 0.01) * 0.1;
    const i = (y * w + x) * 3; for (let c = 0; c < 3; c++) img.rgb[i + c] = grout[c] * (0.9 + n);
  }
  const missing = (x, y) => {
    const edge = smoothstep(0.86, 1, y / h) * 0.45 + smoothstep(0.1, 0, x / w) * 0.2 + smoothstep(0.9, 1, x / w) * 0.2;
    return fbm(ox + x * 0.012, oy + y * 0.012, 4) + edge * 0.5 > 0.74;
  };
  for (let row = 0, y0 = 0; y0 < h; row++) {
    const th = Math.round(tile * (0.92 + r() * 0.16));
    let x0 = -Math.round(r() * tile);
    while (x0 < w) {
      const tw = Math.round(tile * (0.8 + r() * 0.4));
      const cx = Math.min(w - 1, Math.max(0, x0 + (tw >> 1))), cy = Math.min(h - 1, y0 + (th >> 1));
      const pi = (cy * w + cx) * 3;
      let col = [cart.rgb[pi], cart.rgb[pi + 1], cart.rgb[pi + 2]];
      const lost = missing(cx, cy) && r() > 0.2;
      const v = 0.9 + r() * 0.17, hueJ = (r() - 0.5) * 0.04;
      const glint = r() > 0.93;
      const jx = Math.round((r() - 0.5) * gap), jy = Math.round((r() - 0.5) * gap);
      for (let y = y0 + jy; y < y0 + th - gap + jy; y++) {
        if (y < 0 || y >= h) continue;
        for (let x = x0 + jx; x < x0 + tw - gap + jx; x++) {
          if (x < 0 || x >= w) continue;
          const i = (y * w + x) * 3;
          if (lost) { const n = vnoise(x * 0.2, y * 0.2) * 0.12; for (let c = 0; c < 3; c++) img.rgb[i + c] = concrete[c] * (0.86 + n); continue; }
          const u = (x - x0 - jx) / (tw - gap), t = (y - y0 - jy) / (th - gap);
          // glaze: slight dome, lit from upper left, darker rim
          const rim = Math.min(u, 1 - u, t, 1 - t);
          let k = v * (1.04 - (u + t) * 0.05) * (rim < 0.12 ? 0.9 + rim : 1);
          if (glint && u < 0.45 && t < 0.45) k += 0.12 * (1 - (u + t) / 0.9);
          img.rgb[i] = col[0] * k * (1 + hueJ); img.rgb[i + 1] = col[1] * k; img.rgb[i + 2] = col[2] * k * (1 - hueJ);
        }
      }
      x0 += tw;
    }
    y0 += th;
  }
  // weather: rain-grime streaks from the coping and a sun-bleached top
  const streaks = Array.from({ length: 12 }, () => ({ x: r() * w, wd: 2 + r() * tile * 1.2, len: (0.1 + r() * 0.45) * h, a: 0.04 + r() * 0.08 }));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    let dark = 0;
    for (const s of streaks) { const d = Math.abs(x - s.x) / s.wd; if (d < 1 && y < s.len) dark += s.a * (1 - d) * (1 - y / s.len) * (0.6 + vnoise(x * 0.05, y * 0.01) * 0.8); }
    const bleach = (1 - y / h) * 0.22;
    for (let c = 0; c < 3; c++) {
      let v = img.rgb[i + c];
      const L = (img.rgb[i] + img.rgb[i + 1] + img.rgb[i + 2]) / 3;
      v = v + (L * 1.06 - v) * bleach + (0.95 - v) * bleach * 0.35;
      v *= 1 - Math.min(0.35, dark);
      img.rgb[i + c] = v;
    }
  }
  return img;
}
