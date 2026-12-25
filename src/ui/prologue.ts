/**
 * Prologue: what this game is. Plays once, after Depart and before the player has control (and
 * again from the pause notice, "Story"). First a paper sheet with an epigraph from an in-world
 * text; then four full-bleed plates, one line each. Each holds about four seconds, pushes in
 * slowly and cross-dissolves into the next. Enter / Space / click skips all of it.
 * Voice (binding for all story text): terse, aphoristic, political. No asides, no explaining.
 * Plates: public/generated/prologue/p1..p4.webp when the asset pipeline has made them (also
 * found through the manifest); until then the travel poster and the murals, cropped differently
 * for each panel, so the prologue never shows an empty frame.
 */
import { h, esc } from './paper';
import { loadManifest, loadImage, find, type Asset } from './manifest';
import { markSeen } from './prefs';
import { startScore, scoreAccent, titleDrop } from '../audio/score';
import { narrate, narrationOn, stopNarration } from './narrator';

const EPIGRAPH = ['Water, water, every where, nor any drop to drink', '— Samuel Taylor Coleridge, The Rime of the Ancient Mariner, 1798'];
/**
 * The story: eight plates, one line each. Every line fades in, holds, and fades out before the plate
 * changes, so the telling has one steady rhythm. `file` is the plate number in public/generated/prologue/.
 */
const STORY: { file: number; line: string }[] = [
  // the world we had
  { file: 1, line: 'Once upon a time, Mirazh was a seaside town, with ferries at dawn and a band on the pier every night' },
  { file: 5, line: 'You were born the summer the sea was still the colour of postcards' },
  // the crime
  { file: 9, line: 'Then came men who wanted more than the gods allow, and they sold the rivers that fed the sea to the cotton fields inland' },
  // the curse
  { file: 13, line: 'The old stories warned of Tantalus, who stole from the gods and was cursed to watch the water flee from his lips, and we did not listen' },
  { file: 2, line: 'The sea fled from us the same way, a metre a year, then a street, then the whole bay' },
  { file: 6, line: 'Whoever could afford it followed the water, and the rest of us stayed behind with the ships' },
  { file: 10, line: 'The Harbour Authority grew fat selling water back to the thirsty by the bucket, and wrote every debt into its ledgers' },
  // tonight
  { file: 3, line: 'Tonight they burn those ledgers, the last proof that the Floor was ever ours' },
  { file: 7, line: 'By morning every roof, every boat and every square of salt will be theirs, and no court on earth will say otherwise' },
  // you
  { file: 8, line: 'You are no hero, just a driver who owes Teodor money, and Teodor has a car' },
  { file: 11, line: 'But Oda Brenn, the last harbour pilot, has pulled a few boxes from the fire, and she needs someone fast' },
  { file: 4, line: 'An old book says a man has a right to his work but never to its fruits, so do the work' },
  { file: 12, line: 'Drive' },
];
const LINES = STORY.map((s) => s.line);
const HOLD = 4600;      // the epigraph
const PLATE_MS = 6800;  // each plate: fade in the line, hold it, fade it out
const LINE_IN = 700, LINE_OUT = 5600; // when the line appears and leaves within a plate (ms)
const CROPS: [string, number][] = [['62% 58%', 1.5], ['12% 60%', 1.7], ['50% 40%', 1.2], ['50% 85%', 1.6], ['30% 40%', 1.4], ['70% 50%', 1.5], ['40% 70%', 1.3], ['50% 50%', 1.1], ['20% 30%', 1.5], ['80% 40%', 1.4], ['45% 60%', 1.6], ['55% 35%', 1.3], ['50% 30%', 1.4]];

let plates: Promise<{ src: string; own: boolean }[]> | null = null;
/** Resolve the plates once (and start their download early, while the menu is up). Missing plates borrow a neighbour, cropped. */
export function preloadPrologue() {
  return (plates ??= (async () => {
    const assets = await loadManifest();
    const pick = (...g: string[][]) => find(assets, ...g)?.src;
    const poster = assets.find((a) => a.id === 'poster-then')?.src;
    const own = await Promise.all(STORY.map(async ({ file }) => {
      const src = pick([`prologue/p${file}`, `prologue-p${file}`]) ?? `/generated/prologue/p${file}.webp`;
      return (await loadImage(src)) ? src : null;
    }));
    return STORY.map((_, i) => {
      if (own[i]) return { src: own[i]!, own: true };
      const near = own[i - 1] ?? own[i + 1] ?? own.find(Boolean) ?? poster ?? '';
      return { src: near, own: false };
    });
  })());
}

/** Play the prologue over everything; resolves when it has finished or been skipped. */
export async function playPrologue(parent: HTMLElement): Promise<void> {
  const imgs = await preloadPrologue();
  markSeen('prologue');
  startScore(); // also covers the replay from the pause notice
  return new Promise<void>((done) => {
    const el = h('div', 'prologue');
    el.innerHTML = `
      <div class="pg-epi"><blockquote>${esc(EPIGRAPH[0])}</blockquote><cite>${esc(EPIGRAPH[1])}</cite></div>
      <div class="pg-plates">${imgs.map((im, i) => `<div class="pg-plate${im.own ? '' : ' fb'}" data-k="${i % 4}">${im.src
        ? `<img src="${esc(im.src)}" alt="" style="${im.own ? '' : `object-position:${CROPS[i][0]};--s:${CROPS[i][1]}`}">` : ''}</div>`).join('')}</div>
      <div class="pg-cap"><p class="pg-line"></p><span class="boxes">${LINES.map(() => '<i></i>').join('')}</span></div>
      <div class="pg-title"><h1>${[...'MIRAZH'].map((c) => c === ' ' ? '<span class="sp">&nbsp;</span>' : `<span>${c}</span>`).join('')}</h1></div>
      <div class="pg-skip"><kbd>ENTER</kbd> next &nbsp; <kbd>ESC</kbd> skip</div>`;
    parent.appendChild(el);
    const platesEl = [...el.querySelectorAll<HTMLElement>('.pg-plate')];
    const cap = el.querySelector('.pg-cap') as HTMLElement, line = cap.querySelector('.pg-line') as HTMLElement, boxes = [...cap.querySelectorAll('i')];
    const startedAt = performance.now();
    let i = -2, over = false;
    const timers: number[] = [];
    const clear = () => { timers.splice(0).forEach(clearTimeout); };
    const at = (ms: number, f: () => void) => timers.push(window.setTimeout(f, ms));
    const finish = () => {
      if (over) return;
      over = true;
      clear();
      stopNarration();
      removeEventListener('keydown', onKey, true);
      el.classList.add('out');
      window.setTimeout(() => { el.remove(); done(); }, 600);
    };
    const next = () => {
      clear();
      if (++i >= STORY.length) {
        if (i === STORY.length) { // the title drop: a breath, then MIRAZH lands with the drums
          stopNarration();
          const ms = titleDrop();
          el.classList.add('titling');
          at(ms, () => el.classList.add('titled'));
          at(ms + 4800, finish);
          return;
        }
        finish(); return;
      }
      el.classList.toggle('epi', i < 0);
      if (i < 0) {
        at(Math.max(HOLD, 6500), next); // the quote is read, not narrated (user, 22 Dec)
        return;
      }
      platesEl.forEach((p, j) => { p.classList.toggle('on', j === i); p.classList.toggle('was', j === i - 1); });
      boxes.forEach((b, j) => b.classList.toggle('x', j <= i));
      line.classList.remove('in', 'gone');
      line.textContent = STORY[i].line;
      line.classList.toggle('big', STORY[i].line.split(' ').length <= 2);
      scoreAccent(i === STORY.length - 1, i / (STORY.length - 1));
      at(LINE_IN, () => line.classList.add('in'));
      if (narrationOn()) {
        // she reads the line; the plate turns when she has finished, with a breath after
        const me = i;
        at(LINE_IN, () => { void narrate(STORY[me].line, STORY[me].line === 'Drive' ? { rate: 0.75, pitch: 0.85 } : {}).then(() => {
          if (i !== me || over) return;
          clear();
          at(700, () => line.classList.add('gone'));
          at(1700, next);
        }); });
        at(30000, next); // safety
      } else {
        at(LINE_OUT, () => line.classList.add('gone'));
        at(PLATE_MS, next);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      // Enter / Space / → turn the page; Esc skips all of it
      if (e.code === 'Escape') { if (!e.repeat) finish(); }
      else if ((e.code === 'Enter' || e.code === 'Space' || e.code === 'ArrowRight') && !e.repeat && performance.now() - startedAt > 1200 && !el.classList.contains('titling')) next(); // the title drop always plays
      e.preventDefault(); e.stopImmediatePropagation();
    };
    addEventListener('keydown', onKey, true);
    el.addEventListener('click', () => { if (performance.now() - startedAt > 1200 && !el.classList.contains('titling')) next(); });
    next();
  });
}
