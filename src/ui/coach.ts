/**
 * First-minute coach: key caps that appear at the moment a key is first needed and lift once it
 * has been used. Each hint is shown until its first success, then never again (prefs.seen).
 *   walk   on foot at the start: W A S D + SHIFT, until the driver has walked a few metres
 *   enter  beside a car that can be taken: E (or F), until they are in it
 *   drive  first time at the wheel: W S / A D, until 50 m have been driven
 *   slide  the slide step: SPACE + A D and one line, until it succeeds or three slides have failed
 *   map    once, after the first objective has been met: M
 * Reads state only. The slide step is recognised by the sim's `slideStep` field when it exists,
 * else by the objective's wording.
 */
import { state, bus } from '../core/state';
import { h, place } from './paper';
import { seen, markSeen } from './prefs';

type Hint = 'walk' | 'enter' | 'drive' | 'slide' | 'map';
const cap = (k: string, wide = false) => `<b class="${wide ? 'w' : ''}">${k}</b>`;
const CAPS: Record<Hint, (k?: string) => string> = {
  walk: () => `<span class="wasd">${cap('W')}${cap('A')}${cap('S')}${cap('D')}</span>${cap('SHIFT', true)}`,
  enter: (k) => cap(k ?? 'E'),
  drive: () => `<span class="wasd">${cap('W')}${cap('A')}${cap('S')}${cap('D')}</span>`,
  slide: () => `${cap('SPACE', true)}<i>+</i>${cap('A')}${cap('D')}<p>Hold Space and steer round the post</p>`,
  map: () => `${cap('M')}<p>Map</p>`,
};

export class Coach {
  el: HTMLElement;
  private cur: Hint | null = null;
  private curKey = '';
  private walkFrom: { x: number; z: number } | null = null;
  private driven = 0;
  private slideTries = 0;
  private wasSliding = false;
  private onSlide = false;
  private slideGone = false;
  private mapUntil = 0;
  private objectivesMet = 0;
  private lastObj = '';

  constructor(parent: HTMLElement) {
    this.el = h('div', 'h-coach');
    parent.appendChild(this.el);
    addEventListener('keydown', (e) => { if (e.code === 'KeyM' && this.cur === 'map') { markSeen('coach:map'); this.mapUntil = 0; } });
    bus.on((e) => { if (e.type === 'checkpoint' || e.type === 'mission:complete') this.objectivesMet++; });
  }

  private isSlideStep() {
    const s = state as unknown as { slideStep?: unknown };
    if (s.slideStep != null) return !!s.slideStep;
    return state.objective?.kind === "slide" || /\b(slide|drift)\b/i.test(state.objective?.title ?? "");
  }

  update(dt: number) {
    const s = state;
    let want: Hint | null = null;
    if (s.mode === 'play' && !s.paused) {
      // objectives met: a change of objective title within a job counts, as do checkpoints
      const ok = s.objective ? `${s.missionId}|${s.objective.title}` : '';
      if (ok !== this.lastObj) { if (this.lastObj && ok && s.missionId && this.lastObj.startsWith(`${s.missionId}|`)) this.objectivesMet++; this.lastObj = ok; }

      // slide step bookkeeping
      const slide = this.isSlideStep();
      if (this.onSlide && !slide && !seen('coach:slide')) markSeen('coach:slide'); // the step moved on: it was done
      this.onSlide = slide;
      const sliding = !!s.drift;
      if (slide && this.wasSliding && !sliding) this.slideTries++;
      this.wasSliding = sliding;
      if (this.slideTries >= 3) this.slideGone = true;

      if (s.onFoot) {
        this.walkFrom ??= { x: s.player.x, z: s.player.z };
        const moved = Math.hypot(s.player.x - this.walkFrom.x, s.player.z - this.walkFrom.z);
        if (moved > 4) markSeen('coach:walk');
        if (s.canTake && !s.speakTarget && !seen('coach:enter')) want = 'enter';
        else if (!seen('coach:walk')) want = 'walk';
      } else {
        if (this.walkFrom && !seen('coach:enter')) markSeen('coach:enter'); // they were on foot and now are not
        if (!seen('coach:drive')) {
          this.driven += (Math.abs(s.kmh) / 3.6) * dt;
          if (this.driven >= 50) markSeen('coach:drive');
        }
        if (slide && !seen('coach:slide') && !this.slideGone) want = 'slide';
        else if (!seen('coach:drive')) want = 'drive';
      }
      if (!want && !seen('coach:map') && this.objectivesMet >= 1) {
        if (!this.mapUntil) this.mapUntil = performance.now() + 7000;
        if (performance.now() < this.mapUntil) want = 'map'; else markSeen('coach:map');
      }
    }
    const key = want === 'enter' ? `enter:${s.takeKey ?? (s.onFoot ? 'E' : 'F')}` : want ?? '';
    if (key === this.curKey) return;
    this.curKey = key; this.cur = want;
    if (!want) { this.el.classList.remove('on'); return; }
    this.el.innerHTML = CAPS[want](want === 'enter' ? key.slice(6) : undefined);
    this.el.className = `h-coach on ${want}`;
    place(this.el);
  }
}
