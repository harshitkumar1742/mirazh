// "Hand-tinted studio portrait" placeholders, printed on the litho press: a teal halftone key plate does the
// black-and-white photograph, then flat aniline-style tints are laid over it slightly out of register.
// These are stand-ins until an image model (such as Codex) generates the photographic versions.
import { press, INK, P, rect, circ, ell, path, strokeP, gradRect } from './litho.mjs';
import { mulberry32 } from '../lib/noise.mjs';

const VW = 400, VH = 500;

export const CHARACTERS = {
  fixer: { bg: INK.sky, skin: 0.9, head: [62, 80], jaw: 0.86, hair: 'slick', hat: null, glasses: 'shades', tache: false, coat: INK.bone, shirt: INK.apricot, collar: 'open' },
  'harbour-pilot': { bg: INK.mint, skin: 1, head: [58, 76], jaw: 0.8, hair: 'grey', hat: 'pilot', glasses: null, tache: false, coat: INK.cobalt, shirt: INK.salt, collar: 'turtle', female: true },
  'authority-captain': { bg: INK.bone, skin: 0.95, head: [64, 80], jaw: 0.92, hair: 'short', hat: 'peaked', glasses: null, tache: true, coat: INK.teal, shirt: INK.salt, collar: 'tunic' },
  mechanic: { bg: INK.apricot, skin: 1, head: [57, 74], jaw: 0.78, hair: null, hat: 'scarf', glasses: 'goggles', tache: false, coat: INK.mint, shirt: INK.bone, collar: 'overall', female: true },
  protagonist: { bg: INK.salt, skin: 0.95, head: [58, 78], jaw: 0.84, hair: 'crop', hat: null, glasses: null, tache: false, coat: INK.sulfur, shirt: INK.teal, collar: 'work' },
  'syndicate-boss': { bg: INK.oxide, skin: 0.9, head: [70, 82], jaw: 0.98, hair: 'bald', hat: null, glasses: 'round', tache: false, coat: INK.salt, shirt: INK.cobalt, collar: 'suit' },
};

function headPath(cx, cy, rx, ry, jaw) {
  // egg-shaped head with a narrower jaw
  return `M ${cx - rx} ${cy - ry * 0.1} C ${cx - rx} ${cy - ry * 1.1} ${cx + rx} ${cy - ry * 1.1} ${cx + rx} ${cy - ry * 0.1} C ${cx + rx} ${cy + ry * 0.55} ${cx + rx * jaw * 0.6} ${cy + ry} ${cx} ${cy + ry} C ${cx - rx * jaw * 0.6} ${cy + ry} ${cx - rx} ${cy + ry * 0.55} ${cx - rx} ${cy - ry * 0.1} Z`;
}

export async function portrait({ w, h, seed, params }) {
  const c = CHARACTERS[params.character];
  const r = mulberry32(seed);
  const cx = 200, cy = 205, [rx, ry] = c.head;
  const head = headPath(cx, cy, rx, ry, c.jaw);
  const neck = P([[cx - 26, cy + ry * 0.6], [cx + 26, cy + ry * 0.6], [cx + 30, cy + ry + 40], [cx - 30, cy + ry + 40]]);
  const shoulders = path(`M 40 500 C 50 ${cy + ry + 70} 110 ${cy + ry + 40} ${cx - 34} ${cy + ry + 30} L ${cx + 34} ${cy + ry + 30} C 290 ${cy + ry + 40} 350 ${cy + ry + 70} 360 500 Z`);
  const shirtV = P([[cx - 40, cy + ry + 28], [cx + 40, cy + ry + 28], [cx, cy + ry + 110]]);
  const bgGrad = gradRect('v', 0, 0, VW, VH, [[0, 0.15], [0.6, 0.35], [1, 0.75]]);
  // key plate: the "photograph" — shade side of the face, under the brows, under the jaw, background falloff
  const shadeFace = `<clipPath id="hd"><path d="${head}"/></clipPath><g clip-path="url(#hd)">${path(`M ${cx + 6} ${cy - ry} Q ${cx + 18} ${cy} ${cx + 4} ${cy + ry} L ${cx + rx + 5} ${cy + ry} L ${cx + rx + 5} ${cy - ry} Z`)}</g>`;
  const features = [];
  const eyeY = cy - ry * 0.05, eyeDX = rx * 0.4;
  // brows, eyes, nose, mouth — drawn plainly; a studio print at this size shows little more
  features.push(strokeP(`M ${cx - eyeDX - 16} ${eyeY - 16} q 16 -7 30 0`, 5, 'stroke-linecap="round"'));
  features.push(strokeP(`M ${cx + eyeDX - 14} ${eyeY - 16} q 16 -7 30 0`, 5, 'stroke-linecap="round"'));
  features.push(ell(cx - eyeDX, eyeY, 8, 4.2) + ell(cx + eyeDX, eyeY, 8, 4.2));
  features.push(path(`M ${cx + 2} ${eyeY + 6} L ${cx + 14} ${cy + ry * 0.38} L ${cx - 4} ${cy + ry * 0.4} Z`));
  features.push(strokeP(`M ${cx - 18} ${cy + ry * 0.6} q 18 ${c.female ? 4 : 2} 36 0`, 4, 'stroke-linecap="round"'));
  if (c.tache) features.push(path(`M ${cx - 30} ${cy + ry * 0.55} Q ${cx} ${cy + ry * 0.38} ${cx + 30} ${cy + ry * 0.55} Q ${cx} ${cy + ry * 0.5} ${cx - 30} ${cy + ry * 0.55} Z`));
  const hair = [], hat = [], hatTint = [], hatBand = [], glass = [];
  switch (c.hair) {
    case 'slick': hair.push(path(`M ${cx - rx - 2} ${cy - 10} C ${cx - rx} ${cy - ry * 1.2} ${cx + rx} ${cy - ry * 1.25} ${cx + rx + 2} ${cy - 14} C ${cx + rx - 12} ${cy - ry * 0.75} ${cx - rx + 20} ${cy - ry * 0.85} ${cx - rx - 2} ${cy - 10} Z`)); break;
    case 'grey': hair.push(path(`M ${cx - rx - 6} ${cy + 20} C ${cx - rx - 10} ${cy - 30} ${cx - rx} ${cy - 50} ${cx - rx + 10} ${cy - 40} L ${cx - rx + 8} ${cy + 10} Z`) + path(`M ${cx + rx + 6} ${cy + 20} C ${cx + rx + 10} ${cy - 30} ${cx + rx} ${cy - 50} ${cx + rx - 10} ${cy - 40} L ${cx + rx - 8} ${cy + 10} Z`)); break;
    case 'short': case 'crop': hair.push(path(`M ${cx - rx - 2} ${cy - 18} C ${cx - rx} ${cy - ry * 1.2} ${cx + rx} ${cy - ry * 1.2} ${cx + rx + 2} ${cy - 18} L ${cx + rx - 6} ${cy - ry * 0.55} Q ${cx} ${cy - ry * 0.8} ${cx - rx + 6} ${cy - ry * 0.55} Z`)); break;
    default: break;
  }
  switch (c.hat) {
    case 'pilot':
      hat.push(path(`M ${cx - rx - 14} ${cy - ry * 0.55} C ${cx - rx - 10} ${cy - ry * 1.5} ${cx + rx + 10} ${cy - ry * 1.5} ${cx + rx + 14} ${cy - ry * 0.55} Z`));
      hatBand.push(P([[cx - rx - 16, cy - ry * 0.62], [cx + rx + 16, cy - ry * 0.62], [cx + rx + 12, cy - ry * 0.48], [cx - rx - 12, cy - ry * 0.48]]));
      hatBand.push(path(`M ${cx - rx + 6} ${cy - ry * 0.5} Q ${cx} ${cy - ry * 0.2} ${cx + rx - 6} ${cy - ry * 0.5} Z`));
      hatTint.push(circ(cx, cy - ry * 0.85, 9)); break;
    case 'peaked':
      hat.push(path(`M ${cx - rx - 26} ${cy - ry * 1.25} C ${cx - rx} ${cy - ry * 1.75} ${cx + rx} ${cy - ry * 1.75} ${cx + rx + 26} ${cy - ry * 1.25} L ${cx + rx + 4} ${cy - ry * 0.62} L ${cx - rx - 4} ${cy - ry * 0.62} Z`));
      hatBand.push(path(`M ${cx - rx + 4} ${cy - ry * 0.6} Q ${cx} ${cy - ry * 0.22} ${cx + rx - 4} ${cy - ry * 0.6} Z`));
      hatTint.push(P([[cx - rx - 4, cy - ry * 0.86], [cx + rx + 4, cy - ry * 0.86], [cx + rx + 4, cy - ry * 0.68], [cx - rx - 4, cy - ry * 0.68]])); break;
    case 'scarf':
      hat.push(path(`M ${cx - rx - 10} ${cy + 10} C ${cx - rx - 16} ${cy - ry * 1.4} ${cx + rx + 16} ${cy - ry * 1.4} ${cx + rx + 10} ${cy + 10} L ${cx + rx - 4} ${cy - ry * 0.45} Q ${cx} ${cy - ry * 0.75} ${cx - rx + 4} ${cy - ry * 0.45} Z`));
      hat.push(path(`M ${cx + rx - 6} ${cy - ry * 0.9} q 30 -14 40 6 q -16 6 -36 10 Z`)); break;
    default: break;
  }
  switch (c.glasses) {
    case 'shades': glass.push(rect(cx - eyeDX - 20, eyeY - 10, 38, 20) + rect(cx + eyeDX - 18, eyeY - 10, 38, 20) + rect(cx - 6, eyeY - 6, 12, 3)); break;
    case 'round': glass.push(`<circle cx="${cx - eyeDX}" cy="${eyeY}" r="15" fill="none" stroke="#000" stroke-width="3"/><circle cx="${cx + eyeDX}" cy="${eyeY}" r="15" fill="none" stroke="#000" stroke-width="3"/>` + rect(cx - 9, eyeY - 2, 18, 2.5)); break;
    case 'goggles': glass.push(`<rect x="${cx - rx}" y="${cy - ry * 0.82}" width="${rx * 2}" height="9"/>` + circ(cx - 22, cy - ry * 0.8, 17) + circ(cx + 22, cy - ry * 0.8, 17)); break;
    default: break;
  }
  const collar = [];
  if (c.collar === 'open' || c.collar === 'suit') collar.push(P([[cx - 40, cy + ry + 26], [cx - 4, cy + ry + 112], [cx - 70, cy + ry + 60]]) + P([[cx + 40, cy + ry + 26], [cx + 4, cy + ry + 112], [cx + 70, cy + ry + 60]]));
  if (c.collar === 'tunic') collar.push(rect(cx - 36, cy + ry + 18, 72, 30));
  if (c.collar === 'turtle') collar.push(path(`M ${cx - 42} ${cy + ry + 18} Q ${cx} ${cy + ry + 34} ${cx + 42} ${cy + ry + 18} L ${cx + 46} ${cy + ry + 52} Q ${cx} ${cy + ry + 64} ${cx - 46} ${cy + ry + 52} Z`));
  if (c.collar === 'overall') collar.push(rect(cx - 70, cy + ry + 70, 22, 200) + rect(cx + 48, cy + ry + 70, 22, 200));
  const epaulettes = c.collar === 'tunic' ? rect(60, cy + ry + 70, 70, 14) + rect(270, cy + ry + 70, 70, 14) : '';
  const tie = c.collar === 'suit' ? P([[cx - 9, cy + ry + 36], [cx + 9, cy + ry + 36], [cx + 14, cy + ry + 120], [cx, cy + ry + 135], [cx - 14, cy + ry + 120]]) : '';

  // Silhouette treatment (Saul Bass / cut-paper dossier): an image model will supply real faces later;
  // a procedural face reads as clip-art, a silhouette reads as a choice.
  const sil = `<path d="${head}"/>` + neck + shoulders + hair.join('') + hat.join('') + hatBand.join('');
  const accent = c.hat === 'scarf' ? INK.oxide : c.hat === 'pilot' ? INK.cobalt : c.hat === 'peaked' ? INK.sulfur : c.coat;
  const lowGrad = gradRect('lg', 0, cy + ry, VW, VH - cy - ry, [[0, 0], [1, 0.9]]);
  const plates = [
    { color: c.bg, body: rect(0, 0, VW, VH), density: 0.62, rough: 0 },
    { color: INK.teal, defs: bgGrad.defs, body: bgGrad.body, halftone: 4, density: 0.5, rough: 0 },
    // studio light pool behind the sitter
    { color: INK.salt, opaque: true, body: ell(cx - 30, cy - 10, 150, 170), density: 0.35, rough: 0.6 },
    { color: INK.ink, body: sil, density: 0.86, rough: 0.12 },
    // coat colour bleeding up from the bottom of the bust, like a hand tint
    { color: c.coat, defs: lowGrad.defs, body: `<clipPath id="sh2"><path d="${shoulders.match(/d="([^"]+)"/)[1]}"/></clipPath><g clip-path="url(#sh2)">${lowGrad.body}</g>`, opaque: true, halftone: 3.2, density: 0.8 },
    // rim light down the lit side of the face
    { color: INK.apricot, opaque: true, body: `<clipPath id="hd2"><path d="${head}"/></clipPath><g clip-path="url(#hd2)"><path d="${headPath(cx + 7, cy + 2, rx, ry, c.jaw)}" fill-rule="evenodd" transform="translate(0 0)"/></g>`.replace('<g clip-path="url(#hd2)">', `<g clip-path="url(#hd2)"><rect x="0" y="0" width="${VW}" height="${VH}"/><g fill="#fff">`).replace('</g>', '</g></g>'), density: 0 },
    { color: accent, knock: true, body: hatTint.join('') + (c.collar === 'tunic' ? epaulettes : ''), density: 0.9 },
    { color: c.shirt, knock: true, body: tie, density: 0.9 },
    { color: INK.salt, opaque: true, body: glass.join(''), density: 0.55 },
  ];
  // rim light as an explicit crescent (left edge of the head)
  plates.splice(5, 1, { color: INK.apricot, opaque: true, body: `<mask id="rm"><rect width="${VW}" height="${VH}" fill="#fff"/><path d="${headPath(cx + 8, cy + 3, rx, ry, c.jaw)}" fill="#000"/></mask><path d="${head}" mask="url(#rm)"/>`, density: 0.85, rough: 0.2 });
  // white studio border, like a cabinet card
  plates.push({ color: INK.salt, opaque: true, body: `<path fill-rule="evenodd" d="M0 0 H${VW} V${VH} H0 Z M16 16 V${VH - 16} H${VW - 16} V16 Z"/>`, rough: 0.05, density: 1 });
  return press({ w, h, vw: VW, vh: VH, seed, plates, age: 1.4, misreg: 0.8 });
}
