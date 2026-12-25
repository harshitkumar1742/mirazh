/**
 * UI orchestrator: builds the HUD and every paper overlay, owns the screen
 * state machine (menu → play ⇄ pause / chart / archive) and the UI keys.
 * Reads `state`, listens to `bus`; writes only state.mode and state.paused.
 *
 * Keys: Esc pause/back · M chart · J log book · Enter acknowledge brief.
 * URL: ?shot= or ?nohud skips the menu (screenshots stay deterministic).
 */
import '@fontsource/sofia-sans-extra-condensed/800.css';
import '@fontsource/sofia-sans-extra-condensed/900.css';
import '@fontsource/old-standard-tt/400.css';
import '@fontsource/old-standard-tt/400-italic.css';
import '@fontsource/old-standard-tt/700.css';
import '@fontsource/martian-mono/400.css';
import './hud.css';
import './cards.css';
import './menu.css';
import './overlays.css';
import './press.css';
import { installPrefs } from './prefs';
import { installRecord } from './record';
import { Logbook } from './logbook';
import { playPrologue, preloadPrologue } from './prologue';
import { startScore, endScore, settleScore } from '../audio/score';
import { seen } from './prefs';
import { state, bus } from '../core/state';
import { installPrintTextures } from './paper';
import { Hud } from './hud';
import { Cards } from './cards';
import { Menu } from './menu';
import { Chart, setCityPlan } from './chart';
import { Pause, type PauseAction, type PauseMode } from './pause';

type Overlay = 'none' | PauseMode | 'chart' | 'logbook';
const isCard = (o: Overlay): o is PauseMode => o === 'pause' || o === 'controls' || o === 'settings';

export interface UIOptions {
  /** skip the main menu (screenshots, ?nohud) */
  skipMenu?: boolean;
  /** "Restart from the berth" in the pause card */
  onRestart?: () => void;
}

export function createUI(opts: UIOptions = {}) {
  installPrefs();
  installPrintTextures();
  installRecord();
  if (new URLSearchParams(location.search).has('nohud')) document.body.classList.add('nohud');
  const hudRoot = document.getElementById('hud') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'hud' }));
  const uiRoot = document.getElementById('ui') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'ui' }));

  const hud = new Hud(hudRoot);
  const cards = new Cards(uiRoot);
  const chart = new Chart(uiRoot);
  const logbook = new Logbook(uiRoot);
  let overlay: Overlay = 'none';
  let returnTo: Overlay = 'none';
  let story = false; // the prologue replayed from the pause card owns the keys until it ends

  const setOverlay = (o: Overlay) => {
    overlay = o;
    if (!isCard(o)) pause.hide();
    chart.toggle(o === 'chart');
    logbook.toggle(o === 'logbook');
    if (isCard(o)) pause.show(o);
    const inMenu = !!menu?.isOpen();
    if (!inMenu) {
      state.paused = o !== 'none';
      state.mode = o === 'chart' ? 'map' : 'play';
    }
    document.body.classList.toggle('in-overlay', o !== 'none');
  };

  const pause = new Pause(uiRoot, (a: PauseAction) => {
    if (a === 'resume') setOverlay('none');
    else if (a === 'back') setOverlay(returnTo);
    else if (a === 'restart') { setOverlay('none'); cards.clearAll(); opts.onRestart?.(); }
    else if (a === 'story') { pause.hide(); story = true; void playPrologue(uiRoot).then(() => { story = false; endScore(3); if (overlay === 'pause') pause.show('pause'); }); }
    else { returnTo = 'pause'; setOverlay(a === 'chart' ? 'chart' : a); }
  });

  let menu: Menu | null = null;
  if (opts.skipMenu) {
    state.mode = 'play';
  } else {
    state.mode = 'menu';
    void preloadPrologue();
    // the opening score starts on the first key or click (browsers allow no sound before one)
    const firstGesture = () => { if (state.mode === 'menu') startScore(); removeEventListener('keydown', firstGesture, true); removeEventListener('pointerdown', firstGesture, true); };
    addEventListener('keydown', firstGesture, true);
    addEventListener('pointerdown', firstGesture, true);
    menu = new Menu(uiRoot, {
      start: () => { state.mode = 'play'; state.paused = false; settleScore(); },
      controls: () => { returnTo = 'none'; setOverlay('controls'); },
      settings: () => { returnTo = 'none'; setOverlay('settings'); },
      // every Depart; scripted browsers (soak, shots) skip it unless they ask with ?prologue
      prologue: async () => {
        const q = new URLSearchParams(location.search);
        if (!q.has('noprologue') && (q.has('prologue') || !navigator.webdriver)) await playPrologue(uiRoot); // every new game; Enter skips
      },
      isBlocked: () => overlay !== 'none',
    });
  }

  // night sailing: missions set their own hour when they start; a night departure keeps the night
  bus.on((e) => {
    const w = window as unknown as { __nightSailing?: boolean; __game?: { setTime(t: number): void } };
    if (e.type === 'mission:start' && w.__nightSailing) setTimeout(() => w.__game?.setTime(1.15), 0);
  });
  addEventListener('keydown', (e) => { if (e.code === 'KeyL') { (window as unknown as { __nightSailing?: boolean }).__nightSailing = false; state.nightLock = false; } });
  addEventListener('keydown', (e) => {
    if (e.repeat || story) return;
    const inMenu = !!menu?.isOpen();
    if (e.code === 'Escape') {
      if (overlay === 'pause') setOverlay('none');
      else if (overlay !== 'none') setOverlay(inMenu ? 'none' : returnTo);
      else if (!inMenu && state.mode === 'play') { returnTo = 'none'; setOverlay('pause'); }
      else return;
    } else if (e.code === 'KeyM' && !inMenu) {
      if (overlay === 'chart') setOverlay(returnTo);
      else if (overlay === 'none' || overlay === 'pause') { returnTo = overlay; setOverlay('chart'); }
      else return;
    } else if (e.code === 'KeyJ' && !inMenu) {
      if (overlay === 'logbook') setOverlay(returnTo);
      else if (overlay === 'none' || overlay === 'pause') { returnTo = overlay; setOverlay('logbook'); }
      else return;
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  // debug / harness hooks (player-review agents can fire UI events directly)
  (window as unknown as { __ui: unknown }).__ui = { bus, state, open: (o: Overlay) => setOverlay(o), clear: () => cards.clearAll() };

  return {
    hud,
    /** call once per frame */
    update() { hud.update(); },
    get overlay() { return overlay; },
    /** building footprints for the chart (main.ts passes city.buildings) */
    setCityPlan,
  };
}
