/**
 * Pause (Esc), Controls and Settings: one printed notice, three faces. Terse on purpose:
 * a list to choose from, the keys, three switches. Nothing to read.
 */
import { h } from './paper';
import { state } from '../core/state';
import { prefs, setPref } from './prefs';

const KEYS: [string[], string][] = [
  [['W', '↑'], 'Drive'],
  [['S', '↓'], 'Brake / reverse'],
  [['A', 'D'], 'Steer'],
  [['SPACE'], 'Handbrake'],
  [['F'], 'Take a car'],
  [['E'], 'Enter · exit · talk'],
  [['SHIFT'], 'Sprint on foot'],
  [['R'], 'Reset car · retry'],
  [['M'], 'Map'],
  [['J'], 'Log book'],
  [['V'], 'Radio'],
  [[',', '.'], 'Radio track'],
  [['N'], 'Mute'],
  [['L'], 'Night'],
  [['K'], 'Squall'],
  [['ESC'], 'Pause'],
];

export type PauseMode = 'pause' | 'controls' | 'settings';
export type PauseAction = 'resume' | 'restart' | 'chart' | 'logbook' | 'controls' | 'settings' | 'story' | 'back';

/** Night sailing: the same bay under a salt moon. A switch, not a menu entry. */
export function setNight(on: boolean) {
  const w = window as unknown as { __nightSailing?: boolean; __game?: { setTime(t: number): void } };
  w.__nightSailing = on;
  state.nightLock = on;
  w.__game?.setTime(on ? 1.15 : 0.6); // also from the menu: the boot hour follows the switch
}
export const isNight = () => !!state.nightLock;

/** Graphics preset, if the renderer offers one (src/render/quality.ts): Low → Medium → High; "Auto" until the player chooses. */
type Q = 'low' | 'medium' | 'high';
const game = () => (window as unknown as { __game?: { quality?: () => { level: Q; auto: boolean } | Q; setQuality?: (q: Q) => void } }).__game;
function quality(): { level: Q; auto: boolean } | null {
  try {
    const q = game()?.quality?.();
    return !q ? null : typeof q === 'string' ? { level: q, auto: false } : q;
  } catch { return null; }
}
function cycleQuality() {
  const q = quality(), order: Q[] = ['low', 'medium', 'high'];
  if (q) game()?.setQuality?.(order[(order.indexOf(q.level) + 1) % 3]);
}

export class Pause {
  el: HTMLElement;
  private sel = 0;
  private mode: PauseMode = 'pause';
  private open = false;

  constructor(parent: HTMLElement, private act: (a: PauseAction) => void) {
    this.el = h('div', 'pause');
    parent.appendChild(this.el);
    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
      if (b) this.fire(b.dataset.a!);
    });
    this.el.addEventListener('mousemove', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
      if (b) this.select([...this.el.querySelectorAll('[data-a]')].indexOf(b));
    });
    addEventListener('keydown', (e) => {
      if (!this.open) return;
      const n = this.el.querySelectorAll('[data-a]').length;
      if (e.code === 'ArrowDown' || e.code === 'KeyS') this.select((this.sel + 1) % n);
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') this.select((this.sel - 1 + n) % n);
      else if (e.code === 'Enter' || e.code === 'Space') this.fire(this.el.querySelectorAll<HTMLElement>('[data-a]')[this.sel].dataset.a!);
      else return;
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
  }

  isOpen() { return this.open; }
  get kind() { return this.mode; }

  private select(i: number) {
    this.sel = i;
    this.el.querySelectorAll('[data-a]').forEach((b, j) => b.classList.toggle('sel', j === i));
  }

  /** switches flip in place; everything else is the orchestrator's */
  private fire(a: string) {
    if (a === 'calm' || a === 'large' || a === 'night' || a === 'quality') {
      if (a === 'night') setNight(!isNight()); else if (a === 'quality') cycleQuality(); else setPref(a, !prefs[a]);
      const keep = this.sel;
      this.show(this.mode);
      this.select(keep);
    } else this.act(a as PauseAction);
  }

  show(mode: PauseMode) {
    this.mode = mode;
    this.open = true;
    this.sel = 0;
    const row = (a: string, l: string, k = '') => `<li data-a="${a}" role="menuitem"><span class="l">${l}</span>${k ? `<kbd>${k}</kbd>` : ''}</li>`;
    const sw = (a: string, l: string, on: boolean) => `<li data-a="${a}" class="opt" role="switch" aria-checked="${on}"><span class="l">${l}</span><span class="box${on ? ' x' : ''}">${on ? 'ON' : 'OFF'}</span></li>`;
    const body = mode === 'pause'
      ? `<ol class="pz-actions">${row('resume', 'Resume', 'ESC')}${row('chart', 'Map', 'M')}${row('logbook', 'Log book', 'J')}${row('controls', 'Controls')}${row('settings', 'Settings')}${row('story', 'Story')}${row('restart', 'Restart')}</ol>`
      : mode === 'controls'
        ? `<div class="pz-keys">${KEYS.map(([ks, what]) => `<div class="pk"><span class="k">${ks.map((k) => `<b>${k}</b>`).join('')}</span><span class="w">${what}</span></div>`).join('')}</div><ol class="pz-actions">${row('back', 'Back', 'ESC')}</ol>`
        : `<ol class="pz-actions">${quality() ? `<li data-a="quality" class="opt"><span class="l">Graphics</span><span class="box x">${quality()!.auto ? 'AUTO · ' : ''}${quality()!.level.toUpperCase()}</span></li>` : ''}${sw('night', 'Night sailing', isNight())}${sw('calm', 'Reduce motion', prefs.calm)}${sw('large', 'Large type', prefs.large)}${row('back', 'Back', 'ESC')}</ol>`;
    this.el.innerHTML = `<div class="pz-card card pz-${mode}"><h2>${mode === 'pause' ? 'Paused' : mode === 'controls' ? 'Controls' : 'Settings'}</h2>${body}</div>`;
    this.el.classList.add('on');
    this.select(0);
    (this.el.querySelector('.pz-card') as HTMLElement).classList.add('placed');
  }

  hide() {
    this.open = false;
    this.el.classList.remove('on');
  }
}
