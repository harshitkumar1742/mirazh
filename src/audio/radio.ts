/**
 * The car radio. It plays only while the driver is in a car, and never over the opening score.
 *   V      next station: Filmi FM → Retro 90s → Your Tapes → off (stations that are unavailable are skipped)
 *   , .    previous / next track (Retro 90s, Your Tapes)
 *   N      mutes it, like every other sound
 * Filmi FM is an original, endlessly generated filmi dance track, synthesised live in WebAudio:
 * a dholak in keherwa, a bouncing bass, a harmonium, a shehnai or sitar lead with meend, and now
 * and then a tumbi or a tambourine. No samples and no borrowed melody: the tune is written by the
 * code, eight bars at a time, around a hook it keeps coming back to.
 * Retro 90s is the official YouTube embedded player on a label's own playlist. The player stays
 * on screen whenever it plays (YouTube's terms); nothing is downloaded or extracted.
 * Your Tapes plays the player's own files from the git-ignored `radio/` folder at the repo root.
 * The radio ducks under dialogue. Its AudioContext is suspended whenever it is silent.
 */
import { state, bus } from '../core/state';
import { scoreActive } from './score';

/* ------------------------------------------------------------------ Filmi FM ------------------------------------------------------------------ */

const BPM = 118;
const S16 = 60 / BPM / 4;
const SA = 293.66; // D4: the tonic
// Asavari thaat (natural minor) on D; the last fall to Sa borrows Bhairavi's komal Re
const SCALE = [0, 2, 3, 5, 7, 8, 10];
const mod = (a: number, n: number) => ((a % n) + n) % n;
/** scale index (0 = Sa at D4, 7 = Sa an octave up) to Hz; `adj` shifts by semitones */
const hz = (n: number, adj = 0) => SA * Math.pow(2, (SCALE[mod(n, 7)] + 12 * Math.floor(n / 7) + adj) / 12);

// four-bar chord loops, as scale-degree roots (0 = Dm, 2 = F, 3 = Gm, 5 = Bb, 6 = C)
const PROGS = [[0, 0, 5, 6], [0, 6, 5, 6], [0, 3, 6, 0], [0, 2, 6, 0], [0, 5, 3, 6]];
// two-bar melody rhythms: [start, length] in sixteenths
const RHYTHMS: [number, number][][] = [
  [[0, 2], [2, 2], [4, 4], [8, 2], [10, 2], [12, 4], [16, 2], [18, 2], [20, 2], [22, 2], [24, 6]],
  [[0, 3], [3, 3], [6, 2], [8, 4], [12, 4], [16, 3], [19, 3], [22, 2], [24, 6]],
  [[0, 4], [4, 2], [6, 2], [8, 6], [14, 2], [16, 2], [18, 2], [20, 4], [24, 6]],
  [[2, 2], [4, 2], [6, 2], [8, 4], [12, 2], [14, 2], [16, 6], [22, 2], [24, 6]],
  [[0, 2], [2, 1], [3, 1], [4, 4], [8, 2], [10, 1], [11, 1], [12, 4], [16, 2], [18, 2], [20, 2], [22, 2], [24, 4]],
];
// keherwa, one cycle to the bar: Dha Ge Na Ti | Na Ka Dhi Na, with ghost strokes between
type Bol = 'dha' | 'ge' | 'na' | 'tin' | 'ka' | 'dhi';
const KEHERWA: [number, Bol, number][] = [
  [0, 'dha', 1], [2, 'ge', 0.7], [3, 'ka', 0.3], [4, 'na', 0.9], [6, 'tin', 0.7], [7, 'ka', 0.35],
  [8, 'na', 0.85], [10, 'ka', 0.7], [11, 'ge', 0.45], [12, 'dhi', 0.95], [14, 'na', 0.8], [15, 'ge', 0.4],
];
// the turnaround on the eighth bar: ta-ki-ta ta-ki-ta dha
const FILL: [number, Bol, number][] = [
  [0, 'dha', 1], [2, 'na', 0.7], [3, 'na', 0.5], [4, 'ge', 0.9], [6, 'na', 0.8], [7, 'ka', 0.6],
  [8, 'na', 0.9], [9, 'ka', 0.6], [10, 'na', 0.8], [11, 'ge', 0.8], [12, 'na', 0.95], [13, 'ka', 0.7], [14, 'dha', 1], [15, 'dha', 0.9],
];
// bass figures: [step, 0 root | 1 octave | 2 fifth | 3 approach note into the next bar, length]
const BASS: [number, number, number][][] = [
  [[0, 0, 2], [3, 1, 1], [4, 0, 2], [8, 0, 2], [11, 1, 1], [12, 2, 2], [14, 1, 2]],
  [[0, 0, 3], [3, 0, 1], [6, 1, 2], [8, 2, 2], [10, 0, 2], [12, 1, 1], [14, 3, 2]],
];
const TUMBI = [[7, 7, 11, 7, 9, 7, 6, 7], [7, 9, 7, 6, 7, 7, 11, 7], [11, 9, 7, 9, 7, 6, 4, 7]];

interface Note { len: number; n: number; adj: number; glide: boolean; grace: boolean; tie: boolean; first: boolean }
interface Section { prog: number[]; lead: 'shehnai' | 'sitar'; notes: (Note | null)[]; tamb: boolean; tumbi: number[] | null; bass: number; claps: boolean }

/** small seeded generator so a run can be reproduced (offline render, tests) */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * The band. It only schedules: `step(i, t)` writes sixteenth `i` at context time `t`. The caller
 * owns the clock, so the same code runs live and in an OfflineAudioContext.
 */
export class FilmiFM {
  readonly out: GainNode;
  private c: BaseAudioContext;
  private rnd: () => number;
  private noise: AudioBuffer;
  private drums: GainNode;
  private echo: GainNode;
  private pluckBus: BiquadFilterNode;
  private tumbiBus: BiquadFilterNode;
  private hatBus: BiquadFilterNode;
  private jawari: PeriodicWave;
  // voices that live as long as the band does
  private bassA: OscillatorNode; private bassB: OscillatorNode; private bassG: GainNode; private bassF: BiquadFilterNode;
  private harm: OscillatorNode[] = []; private harmG: GainNode;
  private reedA: OscillatorNode; private reedB: OscillatorNode; private reedG: GainNode; private vibG: GainNode;
  private hook: [number, number, number][] = [];
  private hookRhythm = 0;
  private sec: Section | null = null;
  private secNo = -1;

  constructor(c: BaseAudioContext, dest: AudioNode, seed = (Math.random() * 1e9) | 0) {
    this.c = c;
    this.rnd = rng(seed);
    this.out = c.createGain(); this.out.gain.value = 0.55; // peaks just under full scale before the set's limiter
    this.out.connect(dest);
    this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.drums = c.createGain(); this.drums.gain.value = 0.9; this.drums.connect(this.out);
    // a dotted-eighth slap echo on the lead: the sound of a 90s film mix
    this.echo = c.createGain(); this.echo.gain.value = 0.22;
    const dl = c.createDelay(1); dl.delayTime.value = S16 * 3;
    const fb = c.createGain(); fb.gain.value = 0.32;
    const dlp = c.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 2600;
    this.echo.connect(dl); dl.connect(dlp); dlp.connect(fb); fb.connect(dl); dlp.connect(this.out);

    // sitar strings: a bright bridge buzz (jawari) baked into the waveform, so one oscillator per note
    const N = 24, re = new Float32Array(N), im = new Float32Array(N);
    for (let k = 1; k < N; k++) im[k] = (1 / k) * (1 + 1.6 * Math.exp(-((k - 7) * (k - 7)) / 10));
    this.jawari = c.createPeriodicWave(re, im);
    this.pluckBus = c.createBiquadFilter(); this.pluckBus.type = 'peaking'; this.pluckBus.frequency.value = 2400; this.pluckBus.Q.value = 1.2; this.pluckBus.gain.value = 6;
    this.pluckBus.connect(this.out); this.pluckBus.connect(this.echo);
    this.tumbiBus = c.createBiquadFilter(); this.tumbiBus.type = 'bandpass'; this.tumbiBus.frequency.value = 2300; this.tumbiBus.Q.value = 2.2;
    this.tumbiBus.connect(this.out);
    this.hatBus = c.createBiquadFilter(); this.hatBus.type = 'highpass'; this.hatBus.frequency.value = 6500;
    this.hatBus.connect(this.out);

    // bass: a saw and a sine under it, through a filter that opens on each note
    this.bassF = c.createBiquadFilter(); this.bassF.type = 'lowpass'; this.bassF.frequency.value = 300; this.bassF.Q.value = 3;
    this.bassG = c.createGain(); this.bassG.gain.value = 0;
    this.bassA = c.createOscillator(); this.bassA.type = 'sawtooth';
    this.bassB = c.createOscillator(); this.bassB.type = 'sine';
    const bs = c.createGain(); bs.gain.value = 0.5;
    this.bassA.connect(bs); bs.connect(this.bassF); this.bassB.connect(this.bassF);
    this.bassF.connect(this.bassG); this.bassG.connect(this.out);
    this.bassA.start(); this.bassB.start();

    // harmonium: three reeds, each a square with a saw an octave up, a little apart in tune
    this.harmG = c.createGain(); this.harmG.gain.value = 0;
    const hf = c.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 2100; hf.Q.value = 0.6;
    const hb = c.createBiquadFilter(); hb.type = 'peaking'; hb.frequency.value = 950; hb.Q.value = 1.4; hb.gain.value = 5;
    for (let k = 0; k < 3; k++) {
      const a = c.createOscillator(); a.type = 'square'; a.detune.value = -4 + k * 3;
      const b = c.createOscillator(); b.type = 'sawtooth'; b.detune.value = 5 - k * 2;
      const bg = c.createGain(); bg.gain.value = 0.45;
      a.connect(hf); b.connect(bg); bg.connect(hf); a.start(); b.start();
      this.harm.push(a, b);
    }
    hf.connect(hb); hb.connect(this.harmG); this.harmG.connect(this.out);

    // shehnai: a nasal double reed, one voice that slides between its notes
    this.reedA = c.createOscillator(); this.reedA.type = 'sawtooth';
    this.reedB = c.createOscillator(); this.reedB.type = 'square'; this.reedB.detune.value = 6;
    const rb = c.createGain(); rb.gain.value = 0.35;
    const rf = c.createBiquadFilter(); rf.type = 'bandpass'; rf.frequency.value = 1500; rf.Q.value = 1.6;
    const rn = c.createBiquadFilter(); rn.type = 'peaking'; rn.frequency.value = 2900; rn.Q.value = 3; rn.gain.value = 9;
    this.reedG = c.createGain(); this.reedG.gain.value = 0;
    this.reedA.connect(rf); this.reedB.connect(rb); rb.connect(rf); rf.connect(rn); rn.connect(this.reedG);
    this.reedG.connect(this.out); this.reedG.connect(this.echo);
    const vib = c.createOscillator(); vib.frequency.value = 5.6;
    this.vibG = c.createGain(); this.vibG.gain.value = 0;
    vib.connect(this.vibG); this.vibG.connect(this.reedA.frequency); this.vibG.connect(this.reedB.frequency);
    this.reedA.start(); this.reedB.start(); vib.start();

    // the hook (mukhda): one two-bar idea the song keeps returning to
    this.hookRhythm = Math.floor(this.rnd() * RHYTHMS.length);
    this.hook = this.motif(RHYTHMS[this.hookRhythm], 4, [0, 0]);
  }

  /** after a stall, or when the set is switched off: drop whatever the long-lived voices still had queued */
  flush(t: number) {
    for (const p of [this.bassG.gain, this.harmG.gain, this.reedG.gain, this.vibG.gain]) { p.cancelScheduledValues(t); p.setTargetAtTime(0, t, 0.03); }
  }

  /* ---- writing the tune ---- */

  private pick<T>(a: T[]): T { return a[Math.floor(this.rnd() * a.length)]; }
  /** nearest chord tone (root, third, fifth of the bar's chord) to scale index n */
  private snap(n: number, root: number) {
    for (const d of [0, -1, 1, -2, 2]) if ([0, 2, 4].includes(mod(n + d - root, 7))) return n + d;
    return n;
  }
  /** a two-bar phrase as [start, length, scale index]: a stepwise walk that leans on chord tones */
  private motif(rhythm: [number, number][], start: number, roots: number[], lo = 0, hi = 9): [number, number, number][] {
    let n = this.snap(start, roots[0]);
    const outp: [number, number, number][] = [];
    let dir = this.rnd() < 0.5 ? 1 : -1;
    rhythm.forEach(([s, len], i) => {
      if (i > 0) {
        const r = this.rnd();
        if (r < 0.14) dir = -dir;
        n += r > 0.9 ? dir * 2 : r > 0.82 ? 0 : dir;
        if (n > hi) { n = hi - 1; dir = -1; }
        if (n < lo) { n = lo + 1; dir = 1; }
        if (len >= 4 || i === rhythm.length - 1) n = this.snap(n, roots[s >= 16 ? 1 : 0]);
      }
      outp.push([s, len, n]);
    });
    return outp;
  }
  private vary(m: [number, number, number][], root: number): [number, number, number][] {
    const v = m.map((x) => [...x] as [number, number, number]);
    const k = v.length - 1;
    v[k][2] = this.snap(v[k][2] + this.pick([-2, -1, 1, 2]), root);
    if (k > 1) v[k - 1][2] = v[k][2] + this.pick([-1, 1]);
    return v;
  }

  private compose(no: number): Section {
    const isHook = no % 2 === 0;
    const prog = PROGS[isHook ? 0 : 1 + Math.floor(this.rnd() * (PROGS.length - 1))];
    const lead: Section['lead'] = no % 4 < 2 ? 'shehnai' : 'sitar';
    const notes: (Note | null)[] = new Array(128).fill(null);
    const roots = (bar: number) => [prog[bar % 4], prog[(bar + 1) % 4]];
    const rhythm = isHook ? RHYTHMS[this.hookRhythm] : this.pick(RHYTHMS.filter((_, i) => i !== this.hookRhythm));
    const reg = isHook ? 0 : 2 + Math.floor(this.rnd() * 2); // the antara sits higher
    const a = isHook ? this.hook : this.motif(rhythm, 4 + reg, roots(0), 2, 11);
    const b = this.motif(isHook ? this.pick(RHYTHMS) : rhythm, a[0][2] + this.pick([2, 3, 4]), roots(4), 2, 11);
    // the last phrase climbs a little, then falls home to Sa
    const cR = RHYTHMS[2], home = isHook ? 0 : 7;
    let n = home + 4;
    const cph = cR.map(([s, len], i) => { const v: [number, number, number] = [s, len, n]; n += i < 2 ? 1 : -1; return v; });
    cph[cph.length - 1][2] = home; cph[cph.length - 2][2] = home + 1;
    [a, this.vary(a, prog[3]), b, cph].forEach((ph, k) => {
      ph.forEach(([s, len, nn], i) => {
        const next = ph[i + 1], prev = ph[i - 1];
        const fall = k === 3 && i === ph.length - 2; // komal Re on the way down to Sa
        notes[k * 32 + s] = {
          len, n: nn, adj: fall && mod(nn, 7) === 1 ? -1 : 0,
          glide: (!!prev && Math.abs(prev[2] - nn) >= 2) || (len >= 4 && this.rnd() < 0.5),
          grace: len >= 3 && this.rnd() < 0.3,
          tie: !!next && next[0] === s + len,
          first: !prev || prev[0] + prev[1] !== s,
        };
      });
    });
    return {
      prog, lead, notes,
      tamb: !isHook || this.rnd() < 0.35,
      tumbi: this.rnd() < 0.65 ? this.pick(TUMBI) : null,
      bass: isHook ? 0 : 1,
      claps: isHook && no > 0,
    };
  }

  /* ---- the instruments ---- */

  private tone(t: number, f0: number, f1: number, bend: number, vel: number, dec: number, type: OscillatorType = 'sine') {
    const c = this.c, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + bend);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vel, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
    o.connect(g); g.connect(this.drums); o.start(t); o.stop(t + dec + 0.02);
  }
  /** a burst of noise; with freq 0 it goes straight to `dest` (a shared filter) */
  private slap(t: number, freq: number, q: number, vel: number, dec: number, dest: AudioNode = this.drums) {
    const c = this.c, n = c.createBufferSource(), g = c.createGain();
    n.buffer = this.noise;
    g.gain.setValueAtTime(vel, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
    if (freq) { const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q; n.connect(f); f.connect(g); } else n.connect(g);
    g.connect(dest); n.start(t, this.rnd() * 0.8, dec + 0.02);
  }
  /** dholak strokes: the bass head bends upward under the heel of the hand; the treble head is tuned to Pa */
  private bol(t: number, b: Bol, v: number) {
    if (b === 'dha' || b === 'ge' || b === 'dhi') { this.tone(t, 78, 124, 0.11, 0.85 * v, 0.34); this.slap(t, 320, 1, 0.25 * v, 0.04); }
    if (b === 'dha' || b === 'na') { this.tone(t, 452, 440, 0.03, 0.34 * v, 0.11, 'triangle'); this.slap(t, 2600, 1.4, 0.3 * v, 0.03); }
    if (b === 'dhi' || b === 'tin') { this.tone(t, 446, 440, 0.03, 0.3 * v, 0.26); this.tone(t, 884, 880, 0.03, 0.1 * v, 0.16); }
    if (b === 'ka') this.slap(t, 1700, 1.6, 0.42 * v, 0.045);
  }
  private kick(t: number) { this.tone(t, 130, 46, 0.1, 0.8, 0.22); }
  private clap(t: number) { for (const d of [0, 0.011, 0.024]) this.slap(t + d, 1300, 1.1, 0.26, d ? 0.09 : 0.03); }
  private tamb(t: number, v: number) { this.slap(t, 0, 0, 0.13 * v, 0.06, this.hatBus); }

  private bassNote(t: number, f: number, len: number, v: number) {
    this.bassA.frequency.setValueAtTime(f, t); this.bassB.frequency.setValueAtTime(f, t);
    const g = this.bassG.gain, d = len * S16;
    g.setTargetAtTime(0.5 * v, t, 0.006); g.setTargetAtTime(0.0001, t + d * 0.72, 0.035);
    const ff = this.bassF.frequency;
    ff.setValueAtTime(900, t); ff.setTargetAtTime(260, t + 0.01, 0.07);
  }
  private chord(t: number, root: number) {
    [root, root + 2, root + 4].forEach((n, k) => {
      const f = hz((n > 8 ? n - 7 : n) - 7); // keep the hand between D3 and D4
      this.harm[k * 2].frequency.setValueAtTime(f, t); this.harm[k * 2 + 1].frequency.setValueAtTime(f * 2, t);
    });
  }
  /** the bellows: a held chord that the left hand pumps */
  private pump(t: number, v: number) { const g = this.harmG.gain; g.setTargetAtTime(0.085 * v, t, 0.012); g.setTargetAtTime(0.03, t + S16 * 1.3, 0.08); }

  private reed(t: number, nt: Note) {
    const f = hz(nt.n + 7, nt.adj), d = nt.len * S16;
    for (const p of [this.reedA.frequency, this.reedB.frequency]) {
      if (nt.first) p.setValueAtTime(f * 0.94, t); // lean up into the first note of a breath
      if (nt.grace) { p.setTargetAtTime(hz(nt.n + 8), t, 0.008); p.setTargetAtTime(f, t + 0.06, 0.012); } // murki: a flick from the note above
      else p.setTargetAtTime(f, t, nt.glide ? 0.07 : 0.018); // meend
    }
    const g = this.reedG.gain;
    g.setTargetAtTime(0.15, t, 0.02); g.setTargetAtTime(0.11, t + d * 0.5, 0.1);
    if (!nt.tie) g.setTargetAtTime(0, t + d * 0.85, 0.035);
    const v = this.vibG.gain;
    v.setValueAtTime(0, t); if (nt.len >= 4) v.linearRampToValueAtTime(f * 0.011, t + d * 0.8);
  }
  private pluck(t: number, f: number, len: number, v: number, from = 0) {
    const c = this.c, o = c.createOscillator(), g = c.createGain();
    o.setPeriodicWave(this.jawari);
    if (from) { o.frequency.setValueAtTime(from, t); o.frequency.setTargetAtTime(f, t + 0.03, 0.05); } // meend: the string pulled sideways
    else o.frequency.setValueAtTime(f, t);
    const d = Math.max(0.16, len * S16 * 1.5);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.2 * v, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g); g.connect(this.pluckBus); o.start(t); o.stop(t + d + 0.02);
  }
  private tumbi(t: number, n: number) {
    const c = this.c, o = c.createOscillator(), g = c.createGain(), f = hz(n + 7);
    o.type = 'square'; o.frequency.setValueAtTime(f * 1.07, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.03);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    o.connect(g); g.connect(this.tumbiBus); o.start(t); o.stop(t + 0.15);
  }

  /** schedule sixteenth `i` (0 = the first downbeat) at time `t` */
  step(i: number, t: number) {
    const secNo = Math.floor(i / 128), s = mod(i, 128), bar = s >> 4, b = s & 15;
    if (secNo !== this.secNo || !this.sec) { this.sec = this.compose(secNo); this.secNo = secNo; }
    const sec = this.sec, root = sec.prog[bar % 4];
    if (b & 1) t += S16 * 0.1; // the lilt
    const intro = i < 32; // two bars of dholak and harmonium before the band comes in

    // dholak; the turnaround comes on the eighth bar, a half one on the fourth
    const fill = bar === 7 || (bar === 3 && b >= 8);
    for (const [st, bl, v] of fill ? FILL : KEHERWA) if (st === b) this.bol(t, bl, v);
    if (!intro && b % 4 === 0 && !(bar === 7 && b >= 8)) this.kick(t);
    if (sec.claps && (b === 4 || b === 12)) this.clap(t);
    if (!intro && sec.tamb && (b % 4 === 2 || (bar >= 6 && b % 2 === 1))) this.tamb(t, b % 4 === 2 ? 1 : 0.55);

    // harmonium
    if (b === 0) this.chord(t, root);
    if (b === 0 || b === 6 || b === 10 || b === 12) this.pump(t, b === 0 ? 1 : 0.8);

    if (intro) return;
    // bass
    for (const [st, kind, len] of BASS[bar === 7 ? 1 : sec.bass]) {
      if (st !== b) continue;
      const r = root >= 5 ? root - 7 : root; // Bb and C sit under the D, not above it
      const nextR = sec.prog[(bar + 1) % 4], nr = nextR >= 5 ? nextR - 7 : nextR;
      const n = kind === 0 ? r : kind === 1 ? r + 7 : kind === 2 ? r + 4 : nr + (nr >= r ? -1 : 1);
      this.bassNote(t, hz(n - 14), len, b === 0 ? 1 : 0.8);
    }
    // the lead
    const nt = sec.notes[s];
    if (nt) {
      if (sec.lead === 'shehnai') this.reed(t, nt);
      else { this.pluck(t, hz(nt.n + 7, nt.adj), nt.len, 1, nt.glide ? hz(nt.n + 6) : 0); if (nt.len >= 4) this.pluck(t + S16 * 2, hz(14), 1, 0.3); }
    } else if (sec.lead === 'sitar' && b % 4 === 2 && this.rnd() < 0.5) this.pluck(t, hz(14), 1, 0.22); // chikari: the drone strings, struck between notes
    // tumbi answers in the gaps at the end of each half
    if (sec.tumbi && (bar === 3 || bar === 7) && b >= 8) this.tumbi(t, sec.tumbi[b - 8]);
  }
}

/* ------------------------------------------------------------------ Retro 90s ------------------------------------------------------------------ */

const q = new URLSearchParams(location.search);
/**
 * The playlist Retro 90s plays, in YouTube's own embedded player: "Bollywood 90's Original Dance Songs"
 * (15 videos) on the label's own channel, T-Series Bollywood Classics (youtube.com/@tseriesoldisgold).
 * `?yt=<playlistId>` overrides it. A longer one that also works, though it strays past the decade:
 * Tips Official's "Bollywood 90's Hit Songs" (200 videos), PLinVjP-aRmls8uOhkaktXvWZv_fwgGyDz.
 * Both checked to exist and to play embedded, 22 Dec 2026.
 */
const YT_PLAYLIST = q.get('yt') || 'PL6VikFWYkZnufp_WRFbu6LFmBfs4wntV_';
// YouTube's required minimum viewport for an embedded player is 200 × 200
const YT_W = 200, YT_H = 200;

interface YTPlayer {
  playVideo(): void; pauseVideo(): void; nextVideo(): void; previousVideo(): void; setVolume(v: number): void; mute(): void; unMute(): void;
  setShuffle(on: boolean): void; playVideoAt(i: number): void; getVideoData?(): { title?: string }; getPlayerState(): number; destroy(): void;
}

class Retro {
  failed = false;
  private player: YTPlayer | null = null;
  private ready = false;
  private box: HTMLElement | null = null;
  private on = false;
  private errors = 0;
  private failTimer = 0;
  private vol = 60;
  private mutedNow = false;
  private stage = 'idle';
  constructor(private onFail: () => void) {}

  private build() {
    const box = document.createElement('div');
    box.className = 'radio-set';
    box.innerHTML = `<div class="rs-head"><span class="rs-name">RETRO 90s</span><span class="rs-keys"><button class="rs-prev" title="Previous (,)" aria-label="Previous">◀</button><button class="rs-next" title="Next (.)" aria-label="Next">▶</button></span></div><div class="rs-screen" style="width:${YT_W}px;height:${YT_H}px"><div class="rs-mount"></div></div><div class="rs-title">TUNING…</div>`;
    document.body.append(box);
    const btn = (sel: string, fn: () => void) => box.querySelector(sel)!.addEventListener('click', (e) => { fn(); (e.currentTarget as HTMLElement).blur(); });
    btn('.rs-prev', () => this.skip(-1)); btn('.rs-next', () => this.skip(1));
    // a click inside the player takes the keyboard with it: hand it back so the car still steers
    addEventListener('blur', () => { if (document.activeElement?.tagName === 'IFRAME' && box.contains(document.activeElement)) setTimeout(() => { (document.activeElement as HTMLElement | null)?.blur(); window.focus(); }, 0); });
    this.box = box;
  }
  private fail() {
    if (this.failed) return;
    this.failed = true; this.on = false;
    clearTimeout(this.failTimer);
    try { this.player?.destroy(); } catch { /* never came up */ }
    this.box?.remove(); this.box = null; this.player = null; this.ready = false;
    bus.emit({ type: 'toast', text: 'No signal' });
    this.onFail();
  }
  private load() {
    if (this.player || this.failed) return;
    if (!navigator.onLine) { this.fail(); return; }
    const w = window as unknown as { YT?: { Player: new (el: Element, o: unknown) => YTPlayer }; onYouTubeIframeAPIReady?: () => void };
    const make = () => {
      if (this.player || this.failed || !this.box) return;
      this.stage = 'api';
      this.player = new w.YT!.Player(this.box.querySelector('.rs-mount')!, {
        width: YT_W, height: YT_H,
        playerVars: { listType: 'playlist', list: YT_PLAYLIST, autoplay: 0, playsinline: 1, rel: 0, fs: 0, disablekb: 1 },
        events: {
          onReady: () => {
            this.ready = true; this.stage = 'ready'; clearTimeout(this.failTimer);
            const p = this.player!;
            p.setShuffle(true); this.level(this.vol, this.mutedNow);
            if (this.on) p.playVideoAt(0);
          },
          onStateChange: (e: { data: number }) => {
            if (e.data === 1) { // playing
              this.errors = 0;
              if (!this.on) { this.player!.pauseVideo(); return; } // it must never play with the set hidden
              const t = this.player!.getVideoData?.().title; if (t && this.box) this.box.querySelector('.rs-title')!.textContent = t;
            }
          },
          // a video that is gone or cannot be embedded: on to the next; a playlist that never plays is no signal
          onError: () => { if (++this.errors > 6) this.fail(); else setTimeout(() => this.player?.nextVideo(), 400); },
        },
      });
    };
    // no API script after 20 s is no signal; once it has arrived, a slow machine gets a minute to bring the player up
    this.failTimer = window.setTimeout(() => { if (this.stage === 'script') this.fail(); else this.failTimer = window.setTimeout(() => { if (!this.ready) this.fail(); }, 40000); }, 20000);
    if (w.YT?.Player) { make(); return; }
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => { prev?.(); make(); };
    this.stage = 'script';
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => this.fail();
    document.head.append(s);
  }
  start() {
    if (this.failed || this.on) return;
    this.on = true;
    if (!this.box) this.build();
    this.box!.classList.add('on');
    if (this.ready) this.player!.playVideo(); else this.load();
  }
  /** out of the car, or the pause sheet is up: the song holds, and the set goes away until it plays again */
  stop() {
    if (!this.on) return;
    this.on = false;
    if (this.ready) this.player!.pauseVideo();
    this.box?.classList.remove('on');
  }
  skip(d: number) { if (this.ready && this.on) { if (d > 0) this.player!.nextVideo(); else this.player!.previousVideo(); } }
  level(vol: number, mute: boolean) {
    this.vol = vol; this.mutedNow = mute;
    if (!this.ready) return;
    this.player!.setVolume(vol); if (mute) this.player!.mute(); else this.player!.unMute();
  }
  info() { return { stage: this.stage, ready: this.ready, failed: this.failed, on: this.on, state: this.ready ? this.player!.getPlayerState() : null, title: this.ready ? this.player!.getVideoData?.().title ?? null : null }; }
}

/* ------------------------------------------------------------------ Your Tapes ------------------------------------------------------------------ */

// the player's own files; an empty or missing folder gives an empty object and the station is skipped
const TAPE_URLS = Object.values(import.meta.glob('/radio/*.{mp3,m4a,ogg,wav}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>);
const XFADE = 3;

class Tapes {
  private order: string[] = [];
  private cur: { el: HTMLAudioElement; g: GainNode } | null = null;
  private on = false;
  constructor(private c: AudioContext, private dest: AudioNode) {}

  private nextUrl() {
    if (!this.order.length) {
      this.order = [...TAPE_URLS];
      for (let i = this.order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [this.order[i], this.order[j]] = [this.order[j], this.order[i]]; }
    }
    return this.order.pop()!;
  }
  /** crossfade into the next file of the shuffle */
  advance(fails = 0) {
    if (!this.on || fails > TAPE_URLS.length) return;
    const t = this.c.currentTime, old = this.cur;
    if (old) { old.g.gain.cancelScheduledValues(t); old.g.gain.setTargetAtTime(0, t, XFADE / 3); setTimeout(() => { old.el.pause(); old.el.removeAttribute('src'); old.g.disconnect(); }, XFADE * 1500); }
    const el = new Audio(this.nextUrl()), g = this.c.createGain();
    el.preload = 'auto';
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.9, t + (old ? XFADE : 0.4));
    this.c.createMediaElementSource(el).connect(g); g.connect(this.dest);
    const me = { el, g };
    this.cur = me;
    let moved = false;
    const go = (bad = false) => { if (moved || this.cur !== me) return; moved = true; this.advance(bad ? fails + 1 : 0); };
    el.addEventListener('timeupdate', () => { if (el.duration && el.duration - el.currentTime < XFADE && el.duration > XFADE * 3) go(); });
    el.addEventListener('ended', () => go());
    el.addEventListener('error', () => go(true));
    void el.play().catch(() => go(true));
  }
  start() { if (this.on) return; this.on = true; if (this.cur) void this.cur.el.play().catch(() => {}); else this.advance(); }
  /** leaving the car: the tape stops where it was and picks up there next time */
  stop() { this.on = false; this.cur?.el.pause(); }
  title() { const u = this.cur?.el.src ?? ''; return decodeURIComponent(u.split('/').pop() ?? '').replace(/\?.*$/, '').replace(/\.[a-z0-9]+$/i, ''); }
}

/* ------------------------------------------------------------------ the set in the dashboard ------------------------------------------------------------------ */

type Station = 'Filmi FM' | 'Retro 90s' | 'Your Tapes';
const ORDER: Station[] = ['Filmi FM', 'Retro 90s', 'Your Tapes'];
const KEY = 'lg:radio';
let retro: Retro | null = null;
const available = (s: Station) => s === 'Filmi FM' || (s === 'Retro 90s' ? !retro?.failed : TAPE_URLS.length > 0);
/** the station after `s` in the dial, skipping any that cannot play; null = off */
function after(s: Station | null): Station | null {
  for (let i = (s ? ORDER.indexOf(s) : -1) + 1; i < ORDER.length; i++) if (available(ORDER[i])) return ORDER[i];
  return null;
}
// a real player gets Filmi FM the first time they drive; a test harness has to ask (?radio, or press V)
let want: Station | null = (() => {
  let saved: string | null = null;
  try { saved = localStorage.getItem(KEY); } catch { /* private mode */ }
  if (q.has('noradio') || saved === 'off') return null;
  if (saved && (ORDER as string[]).includes(saved) && available(saved as Station)) return saved as Station;
  return navigator.webdriver && !q.has('radio') ? null : 'Filmi FM';
})();
let playing: Station | null = null;
let ctx: AudioContext | null = null;
let master: GainNode, filmiBus: GainNode, tapeBus: GainNode;
let band: FilmiFM | null = null;
let tapes: Tapes | null = null;
let muted = false, duckUntil = 0, ducked = false;
let step = 0, nextT = 0, timer = 0, sleepTimer = 0;
const LEVEL = 0.5, DUCK = 0.3;
const remember = () => { try { localStorage.setItem(KEY, want ?? 'off'); } catch { /* private mode */ } };

function setup() {
  ctx = new AudioContext({ latencyHint: 'playback' });
  master = ctx.createGain(); master.gain.value = 0;
  // the set itself: a small speaker in a door card, so no deep bass and no air, and a limiter
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 55;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 9000;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.18;
  master.connect(hp); hp.connect(lp); lp.connect(comp); comp.connect(ctx.destination);
  filmiBus = ctx.createGain(); filmiBus.gain.value = 0; filmiBus.connect(master);
  tapeBus = ctx.createGain(); tapeBus.gain.value = 0; tapeBus.connect(master);
}

/** look-ahead scheduler; after a stall it skips what was missed rather than playing it all at once */
function pulse() {
  timer = 0;
  if (playing !== 'Filmi FM' || !ctx || !band) return;
  const now = ctx.currentTime;
  if (nextT < now - 0.03) { const missed = Math.ceil((now + 0.05 - nextT) / S16); step += missed; nextT += missed * S16; band.flush(now); }
  while (nextT < now + 0.3) { band.step(step, nextT); nextT += S16; step++; }
  timer = window.setTimeout(pulse, 70);
}

const level = () => (muted ? 0 : ducked ? LEVEL * DUCK : LEVEL);
/** push the current loudness (mute, ducking) to whatever is sounding */
function applyLevel(tc = 0.2) {
  if (ctx && (playing === 'Filmi FM' || playing === 'Your Tapes')) master.gain.setTargetAtTime(level(), ctx.currentTime, tc);
  retro?.level(ducked ? 22 : 65, muted);
}

function tune(to: Station | null) {
  if (to === playing) return;
  const web = to === 'Filmi FM' || to === 'Your Tapes'; // the stations that sound through our own AudioContext
  if (web && !ctx) setup();
  if (ctx) {
    const c = ctx, t = c.currentTime;
    clearTimeout(sleepTimer);
    master.gain.cancelScheduledValues(t);
    if (web) {
      if (c.state !== 'running') void c.resume();
      master.gain.setTargetAtTime(level(), t, 0.25);
    } else {
      master.gain.setTargetAtTime(0, t, 0.12);
      // silent: stop the context so the oscillators cost nothing
      sleepTimer = window.setTimeout(() => { if (playing !== 'Filmi FM' && playing !== 'Your Tapes') void c.suspend(); }, 900);
    }
    filmiBus.gain.setTargetAtTime(to === 'Filmi FM' ? 1 : 0, t, 0.15);
    tapeBus.gain.setTargetAtTime(to === 'Your Tapes' ? 1 : 0, t, 0.15);
    if (to === 'Filmi FM') {
      band ??= new FilmiFM(c, filmiBus);
      playing = to;
      if (!timer) { nextT = Math.max(nextT, t + 0.12); pulse(); }
    } else if (playing === 'Filmi FM') { clearTimeout(timer); timer = 0; band?.flush(t + 0.3); }
    if (to === 'Your Tapes') { tapes ??= new Tapes(c, tapeBus); tapes.start(); } else tapes?.stop();
  }
  if (to === 'Retro 90s') {
    // no signal (offline, or the playlist will not play): move along the dial
    retro ??= new Retro(() => { want = after('Retro 90s'); remember(); playing = null; tick(); });
    retro.start(); applyLevel();
    if (retro.failed) return;
  } else retro?.stop();
  playing = to;
}

/** in a car, in play, and the opening score has finished */
const canPlay = () => state.mode === 'play' && !state.paused && !state.onFoot && !scoreActive();

function tick() {
  const d = performance.now() < duckUntil;
  if (d !== ducked) { ducked = d; applyLevel(d ? 0.12 : 0.5); }
  if (want && !available(want)) { want = after(want); remember(); }
  tune(canPlay() ? want : null);
  const label = playing ?? (want && state.mode === 'play' && !state.onFoot ? want : null);
  if ((state.radio?.station ?? null) !== label) state.radio = label ? { station: label } : null;
}
setInterval(tick, 120);

addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'KeyN') { muted = !muted; applyLevel(0.05); return; }
  if (state.mode !== 'play' || state.paused || state.onFoot) return;
  if (e.code === 'Period' || e.code === 'Comma') {
    if (playing === 'Retro 90s') retro?.skip(e.code === 'Period' ? 1 : -1);
    else if (playing === 'Your Tapes' && e.code === 'Period') tapes?.advance();
    return;
  }
  if (e.code !== 'KeyV') return;
  want = after(want);
  remember();
  if (!want) bus.emit({ type: 'toast', text: 'Radio off' });
  tick();
});

// someone is speaking: sit under them for as long as the line is up (capped: NPC lines can stay for a minute)
bus.on((e) => {
  if (e.type === 'dialogue') duckUntil = performance.now() + Math.min(e.seconds ?? 5, 7) * 1000;
  else if (e.type === 'mission:start') duckUntil = performance.now() + 5000;
});

/** Render Filmi FM offline (tests, and for listening to a seed): returns mono samples at 44.1 kHz. */
export async function renderFilmi(seconds: number, seed = 1) {
  const off = new OfflineAudioContext(1, Math.ceil(seconds * 44100), 44100);
  const b = new FilmiFM(off, off.destination, seed);
  for (let i = 0, t = 0.1; t < seconds; i++, t += S16) b.step(i, t);
  return (await off.startRendering()).getChannelData(0);
}

// debug handle for the harness
(window as unknown as { __radio: unknown }).__radio = {
  state: () => ({ want, playing, muted, ducked, tapes: TAPE_URLS.length, tape: tapes?.title() ?? null, retro: retro?.info() ?? null, playlist: YT_PLAYLIST, step, ctx: ctx?.state ?? null, t: ctx ? ctx.currentTime : null, gain: ctx ? +master.gain.value.toFixed(3) : null }),
  render: renderFilmi,
};
