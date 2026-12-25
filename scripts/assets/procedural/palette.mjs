// Palette card: a flat swatch plate passed as a reference image to every image-model call (art doc §3.4 step 3).
import { svgImage } from '../lib/raster.mjs';
import { press, INK, rect } from './litho.mjs';

export async function paletteCard({ w, h, seed, style }) {
  const pal = style.palette;
  // proportion rule 70/20/10: big neutrals, medium pastels, small accents
  const rows = [
    [['salt', 3], ['bone', 3], ['taupe', 2], ['asphalt', 1.5], ['shadowTeal', 1.5], ['ink', 1]],
    [['mint', 2], ['apricot', 2], ['skyEnamel', 2], ['haze', 2], ['zenith', 1.5]],
    [['cobalt', 1], ['sulfur', 1], ['oxide', 1], ['brine', 1], ['signal', 0.5], ['sodium', 0.5]],
  ];
  const heights = [0.5, 0.3, 0.2];
  const VW = 1000, VH = 1000, m = 40;
  const plates = [];
  let y = m;
  rows.forEach((row, ri) => {
    const total = row.reduce((s, [, k]) => s + k, 0); const hh = (VH - 2 * m) * heights[ri] - 12;
    let x = m;
    for (const [name, k] of row) {
      const ww = ((VW - 2 * m - (row.length - 1) * 12) * k) / total;
      plates.push({ color: pal[name], opaque: true, body: rect(x, y, ww, hh), rough: 0.1, mottle: 0.08, density: 1, misreg: 0.3 });
      x += ww + 12;
    }
    y += hh + 12;
  });
  return press({ w, h, vw: VW, vh: VH, seed, plates, age: 0.6 });
}
