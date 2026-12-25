// Lithographic travel poster key art (then / now pair, identical composition) and billboard images.
import { press, INK, P, rect, circ, ell, path, strokeP, gradRect } from './litho.mjs';
import { mulberry32 } from '../lib/noise.mjs';

const VW = 1600, VH = 900;
const HZ = 392; // horizon

function mountains(r, y0, amp, step) {
  const pts = [[0, HZ + 2]];
  let y = y0;
  for (let x = 0; x <= VW; x += step) { y = Math.max(y0 - amp, Math.min(y0 + 10, y + (r() - 0.5) * amp * 0.7)); pts.push([x, y]); }
  pts.push([VW, HZ + 2]);
  return P(pts);
}

// The bay. Sea polygon shared by both eras so the dissolve lines up exactly.
const SEA = [[0, HZ], [1090, HZ], [1180, 470], [1270, 600], [1350, 742], [900, 742], [700, 700], [560, 640], [0, 600]];
const HEADLAND = [[1086, HZ + 1], [1150, 356], [1290, 326], [1440, 318], [1600, 300], [1600, 760], [1350, 742], [1270, 600], [1180, 470]];
const PIER = [[872, 742], [904, 742], [1018, 520], [1006, 520]];
const PIER_HEAD = [[985, 512], [1045, 512], [1048, 524], [982, 524]];

function terraces(era) {
  // the sanatorium: stepped white tiers falling toward the viewer, mint balcony panels, teal undersides
  const tiers = [];
  for (let k = 0; k < 4; k++) {
    const top = 400 + k * 92, right = 470 + k * 38, face = 58;
    tiers.push({ top, right, face });
  }
  const white = [], shade = [], mint = [], recess = [], dark = [], awning = [];
  const wr = mulberry32(0x7e44ace); // fixed: identical façade in both eras
  for (const t of tiers) {
    white.push(P([[0, t.top], [t.right, t.top], [t.right + 14, t.top + 8], [t.right + 14, t.top + t.face], [0, t.top + t.face]]));
    shade.push(P([[0, t.top + t.face], [t.right + 14, t.top + t.face], [t.right + 14, t.top + t.face + 22], [0, t.top + t.face + 22]]));
    shade.push(P([[t.right, t.top], [t.right + 14, t.top + 8], [t.right + 14, t.top + t.face], [t.right, t.top + t.face]]));
    // bays of uneven width: glazed-in balconies, open loggias, painted panels, the odd blind wall
    let x = 10 + wr() * 8;
    while (x < t.right - 26) {
      const kind = wr(), bw = kind < 0.12 ? 44 + wr() * 30 : 16 + wr() * 22, gap = 6 + wr() * 9;
      if (x + bw > t.right - 10) break;
      if (kind < 0.12) { /* blind wall: leave paper */ }
      else if (kind < 0.45) { recess.push(rect(x, t.top + 13, bw, t.face - 24)); mint.push(rect(x, t.top + 26 + wr() * 6, bw, t.face - 38)); }
      else if (kind < 0.7) { recess.push(rect(x, t.top + 13, bw, t.face - 24)); dark.push(rect(x + 3, t.top + 16, bw - 6, (t.face - 30) * (0.4 + wr() * 0.4))); }
      else if (kind < 0.85) { recess.push(rect(x, t.top + 13, bw, t.face - 24)); awning.push(P([[x - 2, t.top + 12], [x + bw + 2, t.top + 12], [x + bw + 5, t.top + 22], [x - 5, t.top + 22]])); }
      else recess.push(rect(x, t.top + 18, bw, t.face - 34));
      x += bw + gap;
    }
  }
  return { white: white.join(''), shade: shade.join(''), mint: mint.join(''), recess: recess.join(''), dark: dark.join(''), awning: awning.join(''), tiers };
}

function cypresses() {
  const out = [];
  [[612, 760, 330, 30], [650, 760, 270, 24], [585, 760, 220, 22]].forEach(([x, base, hgt, wd]) => {
    out.push(path(`M ${x} ${base - hgt} C ${x + wd} ${base - hgt * 0.7} ${x + wd * 0.9} ${base - hgt * 0.2} ${x + wd * 0.5} ${base} L ${x - wd * 0.5} ${base} C ${x - wd * 0.9} ${base - hgt * 0.2} ${x - wd} ${base - hgt * 0.7} ${x} ${base - hgt} Z`));
  });
  return out.join('');
}

function ferry(era) {
  // profile, bow to the left. In "now" it lists 6° and sits in the salt.
  const tf = era === 'now' ? 'translate(760 548) rotate(-6) translate(-760 -548)' : '';
  const hull = P([[690, 528], [860, 528], [848, 552], [705, 552]]);
  const deck = P([[712, 510], [830, 510], [834, 528], [708, 528]]) + P([[735, 494], [805, 494], [808, 510], [732, 510]]);
  const funnel = rect(770, 478, 13, 16);
  const ports = Array.from({ length: 8 }, (_, i) => circ(722 + i * 14, 519, 2.6)).join('');
  return { tf, hull, deck, funnel, ports };
}

export async function keyart({ w, h, seed, params }) {
  const era = params.era || 'then';
  const r = mulberry32(seed); // same seed for both eras -> same mountains
  const T = terraces(era), F = ferry(era);
  const sky = gradRect('sky', 0, 0, VW, HZ + 4, [[0, 0.95], [0.55, 0.55], [1, 0.12]]);
  const haze = gradRect('hz', 0, HZ - 70, VW, 90, [[0, 0], [1, 0.9]]);
  const farM = mountains(r, HZ - 24, 40, 40), nearM = mountains(r, HZ - 8, 26, 70);
  const plates = [];
  plates.push({ color: INK.zenith, defs: sky.defs, body: sky.body, halftone: 5.5, rough: 0.05, mottle: 0.1 });
  // second plate: uneven haze banks in pale enamel blue, coarser screen, different angle, printed off-register
  const cr = mulberry32(0x5c1d);
  const banks = Array.from({ length: 9 }, () => ell(cr() * VW, 60 + cr() * 300, 160 + cr() * 340, 14 + cr() * 34, (cr() - 0.5) * 6)).join('');
  plates.push({ color: INK.sky, defs: '<filter id="bl" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="22"/></filter>', body: `<g filter="url(#bl)" opacity="0.8">${banks}${rect(0, HZ - 60, VW, 64)}</g>`, halftone: 7.5, angle: 1.31, misreg: 3.2, density: 0.7, rough: 0.05 });
  plates.push({ color: INK.salt, opaque: true, body: circ(860, 178, 118), rough: 0.05, density: 1 });
  plates.push({ color: INK.sulfur, body: circ(860, 178, 82) });
  plates.push({ color: INK.apricot, body: `<circle cx="860" cy="178" r="104" fill="none" stroke="#000" stroke-width="12"/><circle cx="860" cy="178" r="126" fill="none" stroke="#000" stroke-width="5"/>` });
  plates.push({ color: INK.mint, body: farM, density: 0.7 });
  plates.push({ color: INK.sky, body: nearM, density: 0.85 });
  if (era === 'now') plates.push({ color: INK.haze, opaque: true, defs: haze.defs, body: haze.body, density: 0.8, rough: 0 });
  // headland in apricot stucco, shaded with taupe
  plates.push({ color: INK.apricot, knock: true, body: P(HEADLAND), density: 0.75 });
  plates.push({ color: INK.oxide, body: P([[1086, HZ + 1], [1150, 356], [1290, 326], [1440, 318], [1600, 300], [1600, 352], [1420, 372], [1260, 400], [1180, 470]]), halftone: 4.5, density: 0.5 });
  // hillside town: houses of uneven size and proportion, each with a shaded flank and a roof shadow
  const hr = mulberry32(0x4b1a11); // fixed: identical town in both eras
  const onHill = (x, y, w2) => y > 348 && x > 1162 + Math.max(0, y - 430) * 0.66 && x + w2 < 1596;
  const houses = [], flanks = [], wins = [];
  for (let i = 0; i < 70 && houses.length < 30; i++) {
    const y = 350 + Math.pow(hr(), 0.8) * 360, depth = (y - 340) / 380; // nearer houses bigger
    const wdt = (6 + hr() * 20) * (0.7 + depth * 0.9), hgt = (4 + hr() * 9) * (0.7 + depth * 0.8) * (hr() < 0.2 ? 2.2 : 1);
    const x = 1170 + hr() * 420;
    if (!onHill(x, y, wdt) || (x > 1395 && x < 1480 && y < 420) || (x > 1225 && x < 1290 && y > 440 && y < 505) || (x > 1500 && x < 1550 && y > 515 && y < 600)) continue;
    houses.push(rect(x, y - hgt, wdt, hgt));
    flanks.push(rect(x + wdt, y - hgt + 1.5, Math.max(1.5, wdt * 0.18), hgt - 1.5) + rect(x, y, wdt + wdt * 0.18, 1.6));
    if (wdt > 14) for (let k = 0; k < Math.floor(wdt / 7); k++) if (hr() > 0.35) wins.push(rect(x + 3 + k * 7, y - hgt + hgt * 0.35, 2.2, Math.max(1.5, hgt * 0.3)));
  }
  // hero shapes, placed by hand
  const sanTiers = [0, 1, 2].map((k) => rect(1400 + k * 10, 380 + k * 13, 78 - k * 18, 11)).join('');
  const sanShade = [0, 1, 2].map((k) => rect(1400 + k * 10, 391 + k * 13, 78 - k * 18, 2.4)).join('') + [0, 1, 2].map((k) => Array.from({ length: Math.floor((78 - k * 18) / 8) }, (_, j) => rect(1404 + k * 10 + j * 8, 383 + k * 13, 4, 5)).join('')).join('');
  const domeBase = rect(1232, 478, 50, 22) + rect(1252, 452, 10, 12);
  const dome = path('M 1236 479 A 21 21 0 0 1 1278 479 Z') + rect(1255.5, 446, 3, 8);
  const towerTank = path('M 1508 532 L 1542 532 L 1538 552 L 1512 552 Z') + path('M 1508 532 Q 1525 520 1542 532 Z');
  const towerLegs = rect(1513, 552, 2.4, 40) + rect(1535, 552, 2.4, 40) + rect(1524, 552, 2, 40) + `<path d="M 1515 560 L 1537 580 M 1537 560 L 1515 580" stroke="#000" stroke-width="1.4" fill="none"/>`;
  plates.push({ color: INK.salt, opaque: true, body: houses.join('') + sanTiers + domeBase });
  plates.push({ color: INK.taupe, body: flanks.join(''), density: 0.75 });
  plates.push({ color: INK.teal, body: wins.join('') + sanShade, density: 0.75 });
  plates.push({ color: INK.mint, knock: true, body: dome, density: 0.9 });
  plates.push({ color: INK.oxide, knock: true, body: towerTank, density: 0.85 });
  plates.push({ color: INK.teal, body: towerLegs, density: 0.9 });

  if (era === 'then') {
    plates.push({ color: INK.cobalt, body: P(SEA), density: 0.9 });
    const sh = gradRect('sh', 0, HZ, VW, 120, [[0, 0.9], [1, 0]]);
    plates.push({ color: INK.zenith, opaque: true, defs: sh.defs + `<clipPath id="seaC"><polygon points="${SEA.map((p) => p.join(',')).join(' ')}"/></clipPath>`, body: `<g clip-path="url(#seaC)">${sh.body}</g>`, halftone: 4, density: 0.75 });
    const waves = []; for (let i = 0; i < 70; i++) { const y = HZ + 20 + Math.pow(r(), 1.4) * 330, x = r() * 1300, l = 10 + (y - HZ) * 0.12; waves.push(strokeP(`M ${x} ${y} q ${l / 2} -${l * 0.18} ${l} 0`, 1.6 + (y - HZ) * 0.012, 'stroke-linecap="round"')); }
    plates.push({ color: INK.salt, opaque: true, body: `<clipPath id="sea"><polygon points="${SEA.map((p) => p.join(',')).join(' ')}"/></clipPath><g clip-path="url(#sea)">${waves.join('')}</g>`, rough: 0.1 });
  } else {
    // salt flat: paper white, faint bone furrows, pink brine pools, a taupe stain where the shore was
    const furrows = []; for (let i = 0; i < 90; i++) { const y = HZ + 6 + Math.pow(r(), 1.5) * 340, x = r() * 1300, l = 20 + (y - HZ) * 0.5; furrows.push(strokeP(`M ${x} ${y} l ${l} ${(r() - 0.5) * 2}`, 0.8 + (y - HZ) * 0.01)); }
    plates.push({ color: INK.bone, body: `<clipPath id="sea"><polygon points="${SEA.map((p) => p.join(',')).join(' ')}"/></clipPath><g clip-path="url(#sea)">${furrows.join('')}${P([[0, HZ], [1090, HZ], [1100, HZ + 14], [0, HZ + 14]])}</g>`, density: 0.7 });
    const pr = mulberry32(0xb21e);
    const blob = (cx, cy, rx, ry) => { const n = 22, pts = []; const ph = pr() * 6; for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; const f = 0.72 + 0.28 * Math.sin(a * 3 + ph) * Math.cos(a * 2 - ph) + pr() * 0.18; pts.push([cx + Math.cos(a) * rx * f, cy + Math.sin(a) * ry * f]); } return P(pts); };
    const pools = blob(770, 650, 74, 13) + blob(985, 452, 52, 6) + blob(1075, 640, 42, 9) + blob(728, 462, 36, 5) + blob(830, 720, 38, 7);
    const seaClip = `<clipPath id="pc"><polygon points="${SEA.map((p) => p.join(',')).join(' ')}"/></clipPath>`;
    plates.push({ color: INK.brine, body: `<g clip-path="url(#pc)">${pools}</g>`, defs: seaClip, density: 0.85 });
    plates.push({ color: INK.bone, defs: seaClip, body: `<g clip-path="url(#pc)">${pools.replace(/<polygon /g, '<polygon fill="none" stroke="#000" stroke-width="2.4" ')}</g>`, density: 0.8 });
    plates.push({ color: INK.taupe, body: `<polyline points="${SEA.slice(1).map((p) => p.join(',')).join(' ')}" fill="none" stroke="#000" stroke-width="7"/>` + `<polyline points="${SEA.slice(1).map((p) => [p[0] - 6, p[1] - 9].join(',')).join(' ')}" fill="none" stroke="#000" stroke-width="2.5"/>`, density: 0.6 });
    // mirage: a strip of sky floating just above the horizon
    plates.push({ color: INK.sky, body: P([[0, HZ + 2], [1090, HZ + 2], [1094, HZ + 7], [0, HZ + 7]]), density: 0.8, halftone: 3 });
  }
  // pier, and its piles once the water is gone
  plates.push({ color: INK.bone, opaque: true, body: P(PIER) + P(PIER_HEAD) });
  plates.push({ color: INK.teal, body: P([[904, 742], [908, 742], [1020, 524], [1018, 520]]) + (era === 'now' ? Array.from({ length: 14 }, (_, i) => { const t = i / 13, x = 890 + t * 122, y = 742 - t * 222; return rect(x, y, 1.8, 18 - t * 10); }).join('') : ''), density: 0.85 });
  if (era === 'then') {
    const bathers = []; for (let i = 0; i < 14; i++) { const t = r(), x = 886 + t * 124, y = 738 - t * 220; bathers.push(rect(x, y - 7 + t * 3, 2.4 - t, 7 - t * 3)); }
    plates.push({ color: INK.oxide, body: bathers.join('') });
  }
  // ferry
  const hullCol = era === 'then' ? INK.salt : INK.oxide;
  plates.push({ color: hullCol, opaque: era === 'then', body: `<g transform="${F.tf}">${F.hull}</g>` });
  plates.push({ color: era === 'then' ? INK.salt : INK.bone, opaque: true, body: `<g transform="${F.tf}">${F.deck}</g>` });
  plates.push({ color: era === 'then' ? INK.sulfur : INK.oxide, body: `<g transform="${F.tf}">${F.funnel}</g>` });
  plates.push({ color: INK.teal, body: `<g transform="${F.tf}">${F.ports}${P([[690, 528], [860, 528], [859, 531], [691, 531]])}</g>` + (era === 'now' ? P([[700, 556], [880, 552], [960, 566], [720, 566]]) : ''), density: era === 'now' ? 0.55 : 0.9 });
  if (era === 'now') plates.push({ color: INK.oxide, body: `<g transform="${F.tf}">${Array.from({ length: 12 }, (_, i) => rect(720 + i * 11 + r() * 4, 512, 2 + r() * 2, 14 + r() * 10)).join('')}</g>`, density: 0.55 });
  // sanatorium tiers
  plates.push({ color: INK.salt, opaque: true, body: T.white, rough: 0.1 });
  plates.push({ color: INK.bone, body: T.recess, density: 0.8 });
  plates.push({ color: INK.mint, body: T.mint, density: era === 'now' ? 0.62 : 0.9 });
  plates.push({ color: INK.teal, body: T.shade, density: 0.9 });
  plates.push({ color: INK.teal, body: T.dark, density: 0.7, halftone: 2.2 });
  plates.push({ color: era === 'now' ? INK.bone : INK.apricot, body: T.awning, density: era === 'now' ? 0.7 : 0.9 });
  // parasols on the lowest terrace in the old days; in the present, bare poles
  const lt = T.tiers[3];
  const umb = [], poles = [];
  for (let i = 0; i < 6; i++) { const x = 60 + i * 86, y = lt.top - 4; poles.push(rect(x - 1.2, y - 26, 2.4, 26)); if (era === 'then') umb.push(path(`M ${x - 30} ${y - 24} Q ${x} ${y - 52} ${x + 30} ${y - 24} Z`)); }
  plates.push({ color: INK.teal, body: poles.join('') });
  if (umb.length) { plates.push({ color: INK.apricot, body: umb.filter((_, i) => i % 2 === 0).join('') }); plates.push({ color: INK.mint, body: umb.filter((_, i) => i % 2 === 1).join('') }); }
  plates.push({ color: INK.teal, body: cypresses(), density: 0.92 });
  // bottom band reserved for lettering, ruled in cobalt
  plates.push({ color: INK.salt, opaque: true, body: rect(0, 760, VW, 140), rough: 0, density: 1 });
  plates.push({ color: INK.cobalt, body: rect(0, 760, VW, 6) + rect(0, 772, VW, 2), rough: 0.05 });
  return press({ w, h, vw: VW, vh: VH, seed, plates, age: era === 'now' ? 1.6 : 1 });
}

// ---------- billboards (2:1) ----------
const BW = 1600, BH = 800;

const BILLBOARDS = {
  resort(r) {
    const sky = gradRect('g', 0, 0, BW, 520, [[0, 0.9], [1, 0.2]]);
    const stripes = Array.from({ length: 6 }, (_, i) => `<path d="M 420 300 L ${420 + Math.cos(Math.PI + (i + 0.5) * Math.PI / 6) * 330} ${300 + Math.sin(Math.PI + (i + 0.5) * Math.PI / 6) * 330} A 330 330 0 0 1 ${420 + Math.cos(Math.PI + (i + 1) * Math.PI / 6) * 330} ${300 + Math.sin(Math.PI + (i + 1) * Math.PI / 6) * 330} Z"/>`).filter((_, i) => i % 2 === 0).join('');
    return [
      { color: INK.zenith, ...sky, halftone: 6, rough: 0.05 },
      { color: INK.sulfur, knock: true, body: circ(180, 170, 90) },
      { color: INK.cobalt, body: rect(0, 520, BW, 90) },
      { color: INK.salt, opaque: true, body: Array.from({ length: 30 }, () => strokeP(`M ${r() * BW} ${535 + r() * 60} q 14 -5 28 0`, 3)).join('') },
      { color: INK.apricot, body: rect(0, 610, BW, 190), density: 0.7 },
      { color: INK.oxide, knock: true, body: `<path d="M 90 300 A 330 330 0 0 1 750 300 Z"/>` },
      { color: INK.salt, opaque: true, body: stripes },
      { color: INK.teal, body: rect(414, 290, 12, 430) + P([[230, 700], [330, 560], [345, 568], [250, 712]]) + P([[230, 700], [560, 700], [560, 712], [230, 712]]) },
      { color: INK.mint, knock: true, body: P([[262, 690], [345, 575], [520, 575], [545, 690]]) },
      { color: INK.sulfur, knock: true, body: circ(640, 705, 48) },
      { color: INK.cobalt, knock: true, body: path('M 592 705 A 48 48 0 0 1 688 705 L 640 705 Z') },
    ];
  },
  sardines(r) {
    const check = []; for (let y = 0; y < BH; y += 50) for (let x = 0; x < BW; x += 50) if (((x + y) / 50) % 2 === 0) check.push(rect(x, y, 50, 50));
    const fish = []; const fishHi = [];
    for (let i = 0; i < 5; i++) { const y = 330 + i * 52; fish.push(ell(470, y, 230, 22, (i - 2) * 1.5)); fishHi.push(ell(450, y - 7, 180, 6, (i - 2) * 1.5)); }
    return [
      { color: INK.mint, body: rect(0, 0, BW, BH), density: 0.55, rough: 0 },
      { color: INK.mint, body: check.join(''), density: 0.5, halftone: 5 },
      { color: INK.teal, body: ell(480, 470, 330, 220, -4), density: 0.35 },
      { color: INK.bone, opaque: true, body: ell(460, 440, 320, 205, -4) },
      { color: INK.taupe, body: `<ellipse cx="460" cy="440" rx="300" ry="188" transform="rotate(-4 460 440)" fill="none" stroke="#000" stroke-width="10"/>` },
      { color: INK.oxide, body: ell(460, 440, 290, 178, -4), density: 0.45 },
      { color: INK.sky, body: fish.join('') },
      { color: INK.cobalt, body: fish.map((f) => f.replace(/ry="22"/, 'ry="9"').replace(/cy="(\d+)"/, (m, v) => `cy="${+v - 11}"`)).join(''), density: 0.6 },
      { color: INK.salt, opaque: true, body: fishHi.join('') },
      // the curled lid
      { color: INK.bone, opaque: true, body: path('M 150 260 Q 260 60 560 70 Q 760 80 780 190 Q 640 140 470 160 Q 260 190 150 260 Z') },
      { color: INK.taupe, body: strokeP('M 160 250 Q 270 80 560 85 Q 740 95 770 185', 6) + circ(770, 190, 22), density: 0.8 },
      { color: INK.sulfur, knock: true, body: path('M 760 640 A 90 90 0 0 1 940 640 Z') },
      { color: INK.salt, opaque: true, body: Array.from({ length: 5 }, (_, i) => { const a = Math.PI + (i + 0.5) * Math.PI / 5; return P([[850, 636], [850 + Math.cos(a - 0.12) * 75, 636 + Math.sin(a - 0.12) * 75], [850 + Math.cos(a + 0.12) * 75, 636 + Math.sin(a + 0.12) * 75]]); }).join('') },
    ];
  },
  ferry(r) {
    const sky = gradRect('g', 0, 0, BW, 560, [[0, 0.2], [1, 0.8]]);
    return [
      { color: INK.sky, ...sky, halftone: 6, rough: 0.05 },
      { color: INK.cobalt, body: rect(0, 560, BW, 240) },
      { color: INK.zenith, body: Array.from({ length: 6 }, (_, i) => rect(0, 590 + i * 36, BW, 10)).join(''), density: 0.8 },
      // big bow coming at the viewer, three-quarter view, right side of the board
      { color: INK.salt, opaque: true, body: P([[1000, 300], [1600, 260], [1600, 640], [1240, 690], [1060, 560]]) },
      { color: INK.bone, body: P([[1000, 300], [1060, 560], [1240, 690], [1200, 620], [1110, 520]]), density: 0.8 },
      { color: INK.oxide, body: P([[1060, 560], [1240, 690], [1600, 640], [1600, 600], [1250, 650], [1090, 540]]) },
      { color: INK.salt, opaque: true, body: P([[1180, 120], [1500, 100], [1520, 280], [1190, 300]]) },
      { color: INK.teal, body: Array.from({ length: 6 }, (_, i) => rect(1210 + i * 48, 200, 28, 30)).join('') + Array.from({ length: 7 }, (_, i) => circ(1180 + i * 60, 420 + i * 3, 10)).join(''), density: 0.85 },
      { color: INK.sulfur, knock: true, body: P([[1300, 20], [1400, 14], [1410, 110], [1296, 116]]) },
      { color: INK.teal, body: P([[1300, 20], [1400, 14], [1402, 40], [1300, 46]]) },
      { color: INK.salt, opaque: true, body: path('M 1000 700 Q 1150 640 1300 700 Q 1180 690 1000 720 Z') + path('M 880 650 Q 980 600 1060 600 Q 990 640 900 668 Z') },
      { color: INK.teal, body: [[300, 220], [420, 160], [560, 260]].map(([x, y]) => strokeP(`M ${x - 46} ${y} Q ${x - 20} ${y - 30} ${x} ${y} Q ${x + 20} ${y - 30} ${x + 46} ${y}`, 9, 'stroke-linecap="round"')).join('') },
    ];
  },
  sanatorium(r) {
    const sky = gradRect('g', 0, 0, BW, 600, [[0, 0.85], [1, 0.15]]);
    const tiers = [], shade = [], mint = [];
    for (let k = 0; k < 5; k++) { const x0 = 760 + k * 70, y0 = 230 + k * 80, wd = 760 - k * 30; tiers.push(rect(x0, y0, wd, 60)); shade.push(rect(x0, y0 + 60, wd, 18)); for (let x = x0 + 16; x < x0 + wd - 20; x += 40) mint.push(rect(x, y0 + 16, 24, 34)); }
    return [
      { color: INK.zenith, ...sky, halftone: 6, rough: 0.05 },
      { color: INK.sulfur, knock: true, body: circ(1440, 130, 70) },
      { color: INK.mint, body: path('M 600 800 Q 900 360 1600 330 L 1600 800 Z'), density: 0.75 },
      { color: INK.salt, opaque: true, body: tiers.join('') },
      { color: INK.mint, body: mint.join(''), density: 0.85 },
      { color: INK.teal, body: shade.join('') },
      // staircase
      { color: INK.bone, opaque: true, body: P([[640, 800], [700, 800], [960, 560], [930, 560]]) },
      { color: INK.teal, body: Array.from({ length: 16 }, (_, i) => { const t = i / 15; return rect(650 + t * 290, 790 - t * 230, 46 - t * 16, 2); }).join('') + [700, 1580, 1500].map((x, i) => path(`M ${x} ${800 - 260 - i * 30} C ${x + 26} ${700 - i * 30} ${x + 24} ${780} ${x + 13} 800 L ${x - 13} 800 C ${x - 24} 780 ${x - 26} ${700 - i * 30} ${x} ${800 - 260 - i * 30} Z`)).join(''), density: 0.9 },
      // a figure in a white robe on the stairs
      { color: INK.salt, opaque: true, body: P([[812, 660], [830, 660], [840, 715], [802, 715]]) },
      { color: INK.apricot, body: circ(821, 650, 9) },
    ];
  },
};

export async function billboard({ w, h, seed, params }) {
  const r = mulberry32(seed);
  return press({ w, h, vw: BW, vh: BH, seed, plates: BILLBOARDS[params.motif](r) });
}
