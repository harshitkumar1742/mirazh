import { bus } from '../core/state';
import { playOneShot } from '../audio/audio';

/**
 * Gameplay sound hooks: maps gameplay events onto the audio module's one-shot cues (src/audio/audio.ts
 * owns every sound, the mute key and the single AudioContext). The impact thump is played by the audio
 * module itself from bus 'impact', so it is not repeated here.
 */
let last: Record<string, number> = {};
/** rate limit per cue so a burst of events never stacks into a buzz */
function cue(kind: Parameters<typeof playOneShot>[0], gap: number, strength?: number) {
  const now = performance.now() / 1000;
  if (now - (last[kind] ?? -9) < gap) return;
  last[kind] = now;
  playOneShot(kind, strength == null ? undefined : { strength });
}

bus.on((e) => {
  switch (e.type) {
    case 'seamark': cue('cash', 0.2, 1); break;
    case 'drift': cue('cash', 0.3, 0.6); break;
    case 'nearmiss': cue('nearMiss', 0.25, Math.min(1, 0.5 + e.chain * 0.1)); break;
    case 'activity:start': cue('checkpoint', 0.2, 1); break;
    case 'activity:gate': cue('checkpoint', 0.1, 0.7); break;
    case 'activity:end': cue(e.ok ? 'stamp' : 'whoosh', 0.3, 1); break;
    case 'checkpoint': cue('checkpoint', 0.2, 0.8); break;
    case 'mission:complete': cue('stamp', 0.5, 1); break;
    case 'heat:change': if (e.to > e.from) cue('siren', 1.5, Math.min(1, e.to / 4)); break;
    case 'roadblock': cue('siren', 1.5, 1); break;
    case 'ped:scare': cue('whoosh', 0.8, 0.4); break;
    case 'ped:knock': cue('impact', 0.2, 0.3); break;
    case 'quarry:hit': cue('impact', 0.3, 0.8); break;
    case 'car:swap': cue('door', 0.3, 1); break;
  }
});
