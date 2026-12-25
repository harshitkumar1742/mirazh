/**
 * The narrator: a woman's voice reads the prologue aloud, using the browser's own speech voices
 * (no recordings ship with the game). Prefers the most natural English female voice the system has.
 * The score ducks under her while she speaks. Silent when muted (N), when ?nonarration is set,
 * or when the browser has no speech synthesis.
 */
import { duckScore } from '../audio/score';

const PREFER = ['Google UK English Female', 'Serena', 'Kate', 'Moira', 'Martha', 'Stephanie', 'Samantha', 'Karen', 'Tessa', 'Fiona', 'Flo (English (UK))', 'Microsoft Libby', 'Microsoft Sonia', 'Microsoft Aria', 'Google US English'];
let muted = false;
addEventListener('keydown', (e) => { if (e.code === 'KeyN') { muted = !muted; if (muted) speechSynthesis?.cancel(); } });

function pickVoice(): SpeechSynthesisVoice | null {
  const all = typeof speechSynthesis !== 'undefined' ? speechSynthesis.getVoices() : [];
  const en = all.filter((v) => /^en/i.test(v.lang));
  for (const name of PREFER) { const v = en.find((x) => x.name === name) ?? en.find((x) => x.name.startsWith(name)); if (v) return v; }
  return en.find((v) => /female|woman|serena|kate|moira|samantha|karen|tessa|fiona/i.test(v.name)) ?? en[0] ?? null;
}
// voices load asynchronously in Chrome
if (typeof speechSynthesis !== 'undefined') speechSynthesis.onvoiceschanged = () => { pickVoice(); };

export const narrationOn = () => typeof speechSynthesis !== 'undefined' && !muted && !new URLSearchParams(location.search).has('nonarration') && !!pickVoice();

/** Speak a line; resolves when she has finished (or at once if narration is off). */
export function narrate(text: string, opts: { rate?: number; pitch?: number } = {}): Promise<void> {
  if (!narrationOn()) return Promise.resolve();
  return new Promise((done) => {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = opts.rate ?? 0.86;   // unhurried, like a story read aloud
    u.pitch = opts.pitch ?? 0.92; // a little lower, a little graver
    u.volume = 1;
    let over = false;
    const end = () => { if (over) return; over = true; duckScore(false); done(); };
    u.onend = end; u.onerror = end;
    duckScore(true);
    speechSynthesis.speak(u);
    window.setTimeout(end, 4000 + text.length * 110); // never hang the story on a stuck voice
  });
}

export function stopNarration() { if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); duckScore(false); }
