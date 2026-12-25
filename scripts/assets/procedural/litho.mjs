// A small lithograph press: each ink is a separate SVG plate, printed one after another onto aged paper
// with its own misregistration, edge roughness, density mottling and (for tonal plates) a halftone screen.
import { svgMask, paper, ink, hex } from '../lib/raster.mjs';
import { mulberry32 } from '../lib/noise.mjs';

export const INK = {
  salt: '#F1ECE1', bone: '#CFC6B4', taupe: '#8C8474', teal: '#2F4A52', ink: '#1B1D1F', mint: '#9CC5B3',
  apricot: '#E8A77C', sky: '#A9C4D4', cobalt: '#1F4FA3', sulfur: '#E6B81C', oxide: '#A6452A', zenith: '#6FA3C7',
  brine: '#D98A94', haze: '#E9DDC6', asphalt: '#4A4640',
};

/**
 * plates: [{ color, body (svg fragment in viewBox units), halftone?: px, opaque?: bool, density?, rough? }]
 * Plates are printed in order. `opaque` plates (salt/bone) knock out like an opaque white ink.
 */
export async function press({ w, h, vw, vh, seed, plates, paperColor = INK.salt, misreg = 1, age = 1 }) {
  const r = mulberry32(seed);
  const img = paper(w, h, seed, hex(paperColor), { age });
  const scale = w / vw;
  for (let i = 0; i < plates.length; i++) {
    const p = plates[i];
    if (!p.body) continue;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${vw} ${vh}" preserveAspectRatio="none">${p.defs ? `<defs>${p.defs}</defs>` : ''}<g fill="#000" stroke="none">${p.body}</g></svg>`;
    const mask = await svgMask(w, h, svg);
    const mis = (p.misreg ?? misreg) * scale * 1.6;
    const dx = (r() - 0.5) * 2 * mis, dy = (r() - 0.5) * 2 * mis;
    // knock-out: clear the area to paper first so warm inks don't muddy over the sky
    if (p.knock) ink(img, mask, hex(paperColor), { dx, dy, density: 1, mottle: 0, rough: 0.1, seed: seed + i, opaque: true });
    ink(img, mask, hex(p.color), {
      dx, dy,
      density: p.density ?? (p.opaque ? 0.97 : 0.93), mottle: p.mottle ?? 0.16, rough: p.rough ?? 0.22,
      seed: seed + i * 101, halftone: p.halftone ? p.halftone * scale : 0, angle: p.angle ?? (0.26 + i * 0.52),
      opaque: !!p.opaque,
    });
  }
  return img;
}

export const P = (pts) => `<polygon points="${pts.map((q) => q.map((v) => +v.toFixed(1)).join(',')).join(' ')}"/>`;
export const rect = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`;
export const circ = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
export const ell = (x, y, rx, ry, rot = 0) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(${rot} ${x} ${y})"/>`;
export const path = (d, extra = '') => `<path d="${d}" ${extra}/>`;
export const strokeP = (d, wdt, extra = '') => `<path d="${d}" fill="none" stroke="#000" stroke-width="${wdt}" ${extra}/>`;
/** a gradient-coverage rectangle: produces tonal mask for halftone plates */
export const gradRect = (id, x, y, w, h, stops, vertical = true) => ({
  defs: `<linearGradient id="${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0}">${stops.map(([o, a]) => `<stop offset="${o}" stop-color="#000" stop-opacity="${a}"/>`).join('')}</linearGradient>`,
  body: `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${id})"/>`,
});
