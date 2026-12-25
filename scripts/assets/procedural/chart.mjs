// Obsolete nautical chart of the bay — base art for the map screen. No text: soundings and names are typeset
// in code. Geometry is in WORLD coordinates (see CHART_BOUNDS) and the depth contours come from the same
// seabed function as the game (ported from src/world/terrain.ts), so the brine pools sit in the old deeps.
import { paper, ink, hex, svgMask } from '../lib/raster.mjs';
import { fbm, vnoise, smoothstep, mulberry32 } from '../lib/noise.mjs';
import { INK } from './litho.mjs';

export const CHART_BOUNDS = { minX: -1800, maxX: 1800, minZ: -1000, maxZ: 2600 }; // +z = south = down the image
const POOLS = [
  { x: -160, z: 380, r: 70 }, { x: 240, z: 520, r: 110 }, { x: -520, z: 760, r: 150 },
  { x: 120, z: 980, r: 90 }, { x: 640, z: 900, r: 130 }, { x: -260, z: 1300, r: 180 },
  { x: 420, z: 1560, r: 120 }, { x: -900, z: 1100, r: 90 }, { x: 980, z: 1400, r: 160 },
];
const SHIPS = [[-60, 700, 0.5, 120], [380, 1180, -0.9, 150], [-420, 1650, 1.9, 90], [160, 2100, 0.2, 170], [-880, 600, 2.6, 70], [820, 520, -2.2, 110], [-300, 2600, -0.4, 200]];
const TIDE = -1.1, SEABED = -6;

function seabedHeight(x, z, fine = true) {
  const shelf = smoothstep(0, 260, z);
  let h = SEABED - shelf * 2.2;
  h += (fbm(x / 420, z / 420) - 0.5) * 5.0 * shelf;
  if (fine) h += (vnoise(x / 60, z / 60) - 0.5) * 0.6 * shelf;
  for (const p of POOLS) { const d = Math.hypot(x - p.x, z - p.z) / p.r; if (d < 1.6) h -= (1 - smoothstep(0.6, 1.6, d)) * 1.1; }
  h += smoothstep(2400, 3600, z) * 3.0;
  return h;
}
/** coastline: the straight sea wall in front of the city, a ragged natural shore beyond it */
const coastZ = (x) => (Math.abs(x) < 420 ? 0 : -(fbm(x / 160, 3.7) - 0.45) * 90 * smoothstep(420, 600, Math.abs(x)) - smoothstep(600, 1800, Math.abs(x)) * 40);

export async function chart({ w, h, seed }) {
  const B = CHART_BOUNDS;
  const toW = (u, v) => [B.minX + (u / w) * (B.maxX - B.minX), B.minZ + (v / h) * (B.maxZ - B.minZ)];
  const toP = (x, z) => [((x - B.minX) / (B.maxX - B.minX)) * w, ((z - B.minZ) / (B.maxZ - B.minZ)) * h];
  const img = paper(w, h, seed, hex('#EFE7D6'), { age: 1.5, fold: true });
  const N = w * h;
  const depth = new Float32Array(N), land = new Float32Array(N);
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    const [x, z] = toW(u, v); const i = v * w + u;
    const cz = coastZ(x);
    land[i] = z < cz ? 1 : 0;
    depth[i] = land[i] ? 0 : TIDE - seabedHeight(x, Math.max(z, 0), false); // survey contours: smoothed (no 60 m detail term)
  }
  const px = (B.maxX - B.minX) / w;
  // --- sea tints: shallow band darker cobalt (as old charts tint the shoals), a faint wash elsewhere
  const shoal = new Float32Array(N), wash = new Float32Array(N), cont = new Float32Array(N), contMajor = new Float32Array(N);
  for (let v = 1; v < h - 1; v++) for (let u = 1; u < w - 1; u++) {
    const i = v * w + u; if (land[i]) continue;
    const d = depth[i];
    shoal[i] = 1 - smoothstep(5.0, 7.4, d);
    wash[i] = 0.25 + smoothstep(6, 11, d) * 0.3;
    const step = 0.5; const k = Math.floor(d / step);
    const n = [depth[i + 1], depth[i - 1], depth[i + w], depth[i - w]];
    if (n.some((q, j) => q > 0 && Math.floor(q / step) !== k)) {
      const major = n.some((q) => q > 0 && Math.floor(q / 2) !== Math.floor(d / 2));
      if (major) contMajor[i] = 1; else cont[i] = (Math.floor(u / 3) + Math.floor(v / 3)) % 3 === 0 ? 0 : 1; // dotted minor contours
    }
  }
  const r = mulberry32(seed);
  ink(img, wash, hex(INK.sky), { halftone: w / 340, density: 0.55, rough: 0, seed: 3, angle: 0.785 });
  ink(img, shoal, hex(INK.cobalt), { halftone: w / 400, density: 0.5, rough: 0, seed: 4, angle: 0.26 });
  ink(img, cont, hex(INK.cobalt), { density: 0.55, rough: 0, mottle: 0.1, seed: 5 });
  ink(img, contMajor, hex(INK.cobalt), { density: 0.8, rough: 0, mottle: 0.1, seed: 6 });

  // --- vector overprints
  const W = (x, z) => toP(x, z).map((q) => q.toFixed(1)).join(',');
  let coast = 'M ' + Array.from({ length: 361 }, (_, k) => { const x = B.minX + k * 10; return W(x, coastZ(x)); }).join(' L ');
  const landPath = coast + ` L ${W(B.maxX, B.minZ)} L ${W(B.minX, B.minZ)} Z`;
  const lw = Math.max(1, w / 1400);
  // land tint and built-up hatching
  const hatch = []; for (let k = -60; k < 60; k++) { const [x0, y0] = toP(-380 + k * 18, -720), [x1, y1] = toP(-380 + k * 18 + 720, 0); hatch.push(`M ${x0} ${y0} L ${x1} ${y1}`); }
  const [cx0, cy0] = toP(-380, -720), [cx1, cy1] = toP(380, 0);
  const svgLand = `<path d="${landPath}"/>`;
  const svgBuilt = `<clipPath id="c"><rect x="${cx0}" y="${cy0}" width="${cx1 - cx0}" height="${cy1 - cy0}"/></clipPath><g clip-path="url(#c)"><path d="${hatch.join(' ')}" fill="none" stroke="#000" stroke-width="${lw}"/></g>`;
  // hachures on the Terraces hill (east of the city) and the bluffs
  const hach = [];
  for (let k = 0; k < 6000; k++) {
    const x = (r() * 2 - 1) * 1750, z = -60 - r() * 920; if (z > coastZ(x) - 20) continue;
    const hill = Math.exp(-(((x - 520) / 340) ** 2 + ((z + 260) / 220) ** 2)) + Math.exp(-(((x + 1150) / 420) ** 2 + ((z + 520) / 260) ** 2)) * 0.8;
    if (r() > hill * 1.3) continue;
    const a = Math.atan2(z + 260, x - 520); const [p0x, p0y] = toP(x, z); const L = (3 + hill * 7) * (w / 2048);
    hach.push(`M ${p0x.toFixed(1)} ${p0y.toFixed(1)} l ${(Math.cos(a) * L).toFixed(1)} ${(Math.sin(a) * L).toFixed(1)}`);
  }
  const svgHach = `<path d="${hach.join(' ')}" fill="none" stroke="#000" stroke-width="${lw * 1.1}" stroke-linecap="round"/>`;
  // coastline (double rule) with piers and the old breakwater
  const piers = [-300, -60, 150, 330].map((x) => `M ${W(x, 0)} L ${W(x, 110)} M ${W(x - 14, 110)} L ${W(x + 14, 110)}`).join(' ');
  const breakwater = `M ${W(-420, 0)} Q ${W(-520, 260)} ${W(-240, 300)}`;
  const svgCoast = `<path d="${coast}" fill="none" stroke="#000" stroke-width="${lw * 2.4}"/><path d="${coast}" fill="none" stroke="#000" stroke-width="${lw}" transform="translate(0 ${lw * 4})"/><path d="${piers} ${breakwater}" fill="none" stroke="#000" stroke-width="${lw * 3}"/>`;
  // wreck symbols at the stranded ships: a hull line crossed by three masts
  const wrecks = SHIPS.map(([x, z, yaw, len]) => {
    const [px0, py0] = toP(x, z); const L = (len / px) * 0.55; const a = (-yaw * 180) / Math.PI;
    return `<g transform="translate(${px0} ${py0}) rotate(${a})"><path d="M ${-L} 0 L ${L} 0 M ${-L * 0.5} -6 L ${-L * 0.5} 6 M 0 -8 L 0 8 M ${L * 0.5} -6 L ${L * 0.5} 6" fill="none" stroke="#000" stroke-width="${lw * 2.2}"/></g>`;
  }).join('');
  // compass rose and rhumb lines
  const [rx, ry] = toP(1150, 1950); const R = w * 0.12;
  let rose = '';
  for (let k = 0; k < 32; k++) { const a = (k / 32) * Math.PI * 2; rose += `M ${rx} ${ry} L ${rx + Math.cos(a) * w * 1.6} ${ry + Math.sin(a) * w * 1.6} `; }
  const rhumbs = `<path d="${rose}" fill="none" stroke="#000" stroke-width="${lw * 0.6}"/>`;
  let star = '';
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2 - Math.PI / 2, len = k % 4 === 0 ? R : k % 2 === 0 ? R * 0.7 : R * 0.45, wd = R * (k % 4 === 0 ? 0.11 : 0.07);
    const tip = [rx + Math.cos(a) * len, ry + Math.sin(a) * len], l = [rx + Math.cos(a - Math.PI / 2) * wd, ry + Math.sin(a - Math.PI / 2) * wd];
    star += `<polygon points="${rx},${ry} ${l.join(',')} ${tip.join(',')}"/>`;
  }
  const ring = (rr, sw) => `<circle cx="${rx}" cy="${ry}" r="${rr}" fill="none" stroke="#000" stroke-width="${sw}"/>`;
  let ticks = ''; for (let k = 0; k < 360; k += 5) { const a = (k * Math.PI) / 180, l0 = R * 1.08, l1 = R * (k % 30 === 0 ? 1.2 : 1.14); ticks += `M ${rx + Math.cos(a) * l0} ${ry + Math.sin(a) * l0} L ${rx + Math.cos(a) * l1} ${ry + Math.sin(a) * l1} `; }
  const svgRose = ring(R * 1.08, lw * 1.5) + ring(R * 1.22, lw * 2) + `<path d="${ticks}" fill="none" stroke="#000" stroke-width="${lw}"/>` + star + `<circle cx="${rx}" cy="${ry}" r="${R * 0.05}"/>`;
  // north arrow fleur
  const svgFleur = `<polygon points="${rx},${ry - R * 1.42} ${rx - R * 0.07},${ry - R * 1.26} ${rx + R * 0.07},${ry - R * 1.26}"/>`;
  // anchorages: small anchor glyphs where ferries once lay
  const anchor = (x, z) => { const [p, q] = toP(x, z), s = w / 900; return `<g transform="translate(${p} ${q}) scale(${s})" fill="none" stroke="#000" stroke-width="1.3"><circle cx="0" cy="-5" r="1.6"/><path d="M0 -3.4 V5 M-3 -1 H3 M-4.5 2.5 Q0 7 4.5 2.5"/></g>`; };
  const svgAnch = anchor(-200, 420) + anchor(560, 260) + anchor(-760, 340);
  // lighthouse star with flare (on the east headland)
  const [lx, ly] = toP(560, -40);
  const svgLight = `<path d="M ${lx} ${ly} q ${w * 0.012} ${w * 0.02} 0 ${w * 0.034} q ${-w * 0.012} ${-w * 0.014} 0 ${-w * 0.034} Z" transform="rotate(35 ${lx} ${ly})"/>`;
  // neat-line border with alternating graduation bars
  const m = w * 0.03, bw = w * 0.012;
  let grads = '';
  const segs = 24; for (let k = 0; k < segs; k += 2) {
    const s0 = m + ((w - 2 * m) * k) / segs, s1 = m + ((w - 2 * m) * (k + 1)) / segs;
    grads += `<rect x="${s0}" y="${m - bw}" width="${s1 - s0}" height="${bw}"/><rect x="${s0}" y="${h - m}" width="${s1 - s0}" height="${bw}"/><rect x="${m - bw}" y="${s0}" width="${bw}" height="${s1 - s0}"/><rect x="${w - m}" y="${s0}" width="${bw}" height="${s1 - s0}"/>`;
  }
  const svgFrame = `<path fill-rule="evenodd" d="M0 0 H${w} V${h} H0 Z M${m - bw * 1.6} ${m - bw * 1.6} V${h - m + bw * 1.6} H${w - m + bw * 1.6} V${m - bw * 1.6} Z" fill="#000"/>`;
  const svgRules = `<rect x="${m}" y="${m}" width="${w - 2 * m}" height="${h - 2 * m}" fill="none" stroke="#000" stroke-width="${lw * 1.5}"/><rect x="${m - bw}" y="${m - bw}" width="${w - 2 * m + 2 * bw}" height="${h - 2 * m + 2 * bw}" fill="none" stroke="#000" stroke-width="${lw * 1.5}"/>` + grads;

  const plate = async (body, color, o = {}) => ink(img, await svgMask(w, h, `<g fill="#000">${body}</g>`), hex(color), { rough: 0.08, mottle: 0.1, seed: Math.floor(r() * 1e6), dx: (r() - 0.5) * 2, dy: (r() - 0.5) * 2, ...o });
  await plate(svgLand, INK.apricot, { density: 0.2 });
  await plate(svgBuilt, INK.taupe, { density: 0.55 });
  await plate(svgHach, INK.taupe, { density: 0.75 });
  await plate(rhumbs, INK.oxide, { density: 0.35 });
  await plate(svgCoast, INK.ink, { density: 0.85 });
  await plate(wrecks, INK.ink, { density: 0.85 });
  await plate(svgAnch, INK.ink, { density: 0.75 });
  await plate(svgRose, INK.cobalt, { density: 0.8 });
  await plate(svgFleur + svgLight, INK.oxide, { density: 0.9 });
  await plate(svgFrame, '#EFE7D6', { opaque: true, density: 1, rough: 0, mottle: 0 });
  await plate(svgRules, INK.ink, { density: 0.85 });
  return img;
}
