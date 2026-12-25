/**
 * Reader's preferences and the print scale.
 *  - scale: the whole paper UI is laid out on a 1600×900 sheet and enlarged or reduced to the
 *    window (CSS zoom on #hud / #ui), so type holds its size on the glass from 1280×720 to
 *    2560×1440. "Large type" adds 18 % on top.
 *  - calm: reduce motion. Follows the system setting until the driver chooses; when on, nothing
 *    slides, types, counts or dissolves: sheets are simply there.
 * vw()/vh() are the viewport in sheet units (what canvases inside #ui should lay out in);
 * backing() is how many device pixels one sheet unit covers, for crisp canvases.
 */
const KEY = 'mirazh.prefs.v1';
interface Stored { calm?: boolean; large?: boolean; seen?: string[] }
let stored: Stored = {};
try { stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Stored; } catch { /* private mode */ }
const sysCalm = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const q = new URLSearchParams(location.search);

export const prefs = {
  get calm() { return q.has('calm') || (stored.calm ?? !!sysCalm?.matches); },
  get large() { return q.has('large') || !!stored.large; },
  /** sheet units → CSS px */
  k: 1,
};
/** One-time things (the prologue, each first-minute key hint): shown until done once, then never again. ?fresh forgets them for this visit. */
export const seen = (k: string) => !q.has('fresh') && !!stored.seen?.includes(k);
export function markSeen(k: string) { if (stored.seen?.includes(k)) return; (stored.seen ??= []).push(k); save(); }

const listeners = new Set<() => void>();
export const onPrefs = (f: () => void) => { listeners.add(f); return () => listeners.delete(f); };

export const vw = () => innerWidth / prefs.k;
export const vh = () => innerHeight / prefs.k;
export const backing = () => prefs.k * Math.min(2, devicePixelRatio || 1);

function apply() {
  const fit = Math.min(innerWidth / 1600, innerHeight / 900);
  // never below 0.86 (11 px type must stay legible at 720p), never absurd on a wall display
  prefs.k = Math.round(Math.min(2.4, Math.max(0.86, fit)) * (prefs.large ? 1.18 : 1) * 100) / 100;
  document.documentElement.style.setProperty('--k', String(prefs.k));
  document.body.classList.toggle('calm', prefs.calm);
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(stored)); } catch { /* ignore */ } }

export function setPref(name: 'calm' | 'large', v: boolean) {
  stored[name] = v;
  save(); apply();
  listeners.forEach((f) => f());
  dispatchEvent(new Event('resize')); // canvases re-lay themselves out
}

let installed = false;
export function installPrefs() {
  if (installed) return;
  installed = true;
  apply();
  // capture phase: the scale is settled before any canvas listens to the same resize
  addEventListener('resize', (e) => { if (e.isTrusted) apply(); }, true);
  sysCalm?.addEventListener?.('change', () => { apply(); listeners.forEach((f) => f()); });
}
