/**
 * Loading sheet: a tide gauge. Shown before the world is built and held until the shaders
 * have compiled, so the first thing a player sees is a drawing, never a blank page.
 * The progress bar is the sea: the water on the gauge rises stage by stage (a CSS transform,
 * so it keeps rising while the main thread is busy building the city). When it reaches the
 * top the sheet is lifted. Four words on the page, no more.
 */
import './loading.css';
import { installPrefs, prefs } from './prefs';
import { bus } from '../core/state';

/** water level (fraction of the gauge wet) once each stage is done: the tide comes in as the world loads */
const LEVEL = [0, 0.04, 0.09, 0.13, 0.18, 0.9];

export interface Loading {
  /** stage i (0..4) has begun; resolves after the sheet has repainted */
  step(i: number): Promise<void>;
  /** the world is ready: stamp the sheet and lift it */
  done(): void;
}

const NOOP: Loading = { step: async () => {}, done: () => {} };

export function showLoading(skip = false): Loading {
  if (skip) return NOOP;
  installPrefs();
  const el = document.createElement('div');
  el.className = 'ld';
  const piles = [34, 92, 318, 376, 434].map((x, i) => `<rect class="pile" x="${x}" y="${40 + (i % 2) * 14}" width="14" height="${470 - (i % 2) * 14}"/><rect class="tide" x="${x - 1}" y="96" width="16" height="9"/>`).join('');
  let staff = '';
  for (let d = 0; d <= 40; d++) {
    const y = 100 + d * 10.4;
    staff += d % 10 === 0
      ? `<rect x="190" y="${y - 1}" width="64" height="2"/><text x="262" y="${y + 5}">${(4 - d / 10).toFixed(0)} M</text>`
      : `<rect x="${d % 2 ? 190 : 222}" y="${y}" width="32" height="10.4" class="${d % 2 ? 'blk' : 'blk2'}"/>`;
  }
  el.innerHTML = `
    <div class="ld-sheet">
      <div class="ld-body">
        <div class="ld-text">
          <h1>Do you ever miss the kebabs?</h1>
          <div class="ld-bar"><div class="ld-water"></div></div>
        </div>
      </div>
    </div>`;
  document.body.appendChild(el);
  const water = el.querySelector<HTMLElement>('.ld-water')!;
  water.style.transitionDuration = '0s';
  water.style.transform = 'scaleX(0)'; // starts empty
  const paint = () => new Promise<void>((res) => requestAnimationFrame(() => setTimeout(res, 0)));
  const level = (f: number, seconds: number) => {
    water.style.transitionDuration = prefs.calm ? '0s' : `${seconds}s`;
    water.style.transform = `scaleX(${Math.max(0, Math.min(1, f)).toFixed(3)})`;
  };
  let finished = false;
  // the renderer reports shader compilation object by object: the last of the water follows it up
  let real = false;
  const off = bus.on((e) => {
    if (e.type !== 'load:progress' || finished) return;
    real = true;
    level(e.stage === 'warm' ? 0.96 : LEVEL[4] + Math.max(0, Math.min(1, e.p)) * (0.9 - LEVEL[4]), 0.35);
  });
  return {
    async step(i) {
      // rise toward this stage's mark while it works; the next step() re-targets from wherever it got to
      if (!(real && i === 4)) level(LEVEL[i + 1], i === 4 ? 7 : 1.6);
      await paint();
    },
    done() {
      if (finished) return;
      finished = true;
      off();
      level(1, 0.5);
      const calm = prefs.calm;
      setTimeout(() => { el.classList.add('lifted'); setTimeout(() => el.remove(), calm ? 0 : 200); }, calm ? 200 : 650);
    },
  };
}
