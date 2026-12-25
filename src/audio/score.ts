/**
 * Opening score: a desert-epic cue synthesised live in WebAudio, with no samples and no borrowed melody.
 * Four layers: a sub drone that swells, a throat-sung "voice" (a buzzing low tone through moving
 * vowel formants), slow war drums with a long tail, and a reed line in D Hijaz that bends between
 * notes like a duduk. It plays over the menu (from the first key or click; browsers forbid sound
 * before one) and the prologue, accents each prologue panel, and fades into the wind when the
 * player gets control. N mutes it, like every other sound.
 */
let ctx: AudioContext | null = null;
let out: GainNode, wet: GainNode, dry: GainNode;
let running = false, ending = false, muted = false;
const timers: number[] = [];
const voices: { stop: (t: number) => void }[] = [];

const D1 = 36.71, A1 = 55, D2 = 73.42;
// D Hijaz (phrygian dominant): D Eb F# G A Bb C
const HZ = { E4: 329.63, F4: 349.23, Bb4: 466.16, D3: 146.83, Eb3: 155.56, Fs3: 185, G3: 196, A3: 220, Bb3: 233.08, C4: 261.63, D4: 293.66, Eb4: 311.13, Fs4: 369.99, G4: 392, A4: 440 };
// the reed's phrases: [note, beats]; one beat = 1 s
const PHRASES: [keyof typeof HZ, number][][] = [
  // a lament in D minor: falling lines, long last notes
  [['A4', 3], ['G4', 1], ['F4', 2], ['E4', 1], ['D4', 4]],
  [['F4', 2], ['E4', 1], ['D4', 1], ['C4', 2], ['D4', 4.5]],
  [['A4', 2], ['Bb4', 1], ['A4', 1], ['G4', 2], ['F4', 1], ['E4', 1], ['D4', 5]],
];

function impulse(c: AudioContext, seconds: number, decay: number) {
  const len = Math.floor(c.sampleRate * seconds), b = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return b;
}

function noiseBuffer(c: AudioContext) {
  const b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
let noise: AudioBuffer;

function setup() {
  ctx = new AudioContext();
  const c = ctx;
  out = c.createGain(); out.gain.value = muted ? 0 : 0.7;
  const comp = c.createDynamicsCompressor(); comp.threshold.value = -20; comp.ratio.value = 8; comp.knee.value = 10; comp.attack.value = 0.005; comp.release.value = 0.3;
  out.connect(comp).connect(c.destination);
  const verb = c.createConvolver(); verb.buffer = impulse(c, 3.6, 2.2); // a deep hall, but short enough for the audio thread to keep up
  wet = c.createGain(); wet.gain.value = 0.42;
  dry = c.createGain(); dry.gain.value = 0.8;
  wet.connect(verb).connect(out);
  dry.connect(out);
  noise = noiseBuffer(c);
}
const send = (n: AudioNode, wetAmt = 1) => { n.connect(dry); const g = ctx!.createGain(); g.gain.value = wetAmt; n.connect(g).connect(wet); };

function drone(t: number) {
  const c = ctx!, g = c.createGain(), lp = c.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 140; lp.Q.value = 0.7;
  const lfo = c.createOscillator(), lfoG = c.createGain(); lfo.frequency.value = 0.07; lfoG.gain.value = 60;
  lfo.connect(lfoG).connect(lp.frequency);
  const oscs = [[D1, 'sawtooth', -7], [D1, 'sawtooth', 6], [A1, 'sawtooth', 3], [D1 / 2, 'sine', 0], [D1, 'sine', 0]].map(([f, type, det]) => {
    const o = c.createOscillator(); o.type = type as OscillatorType; o.frequency.value = f as number; o.detune.value = det as number; o.connect(lp); o.start(t); return o;
  });
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.18, t + 2.5);
  lp.connect(g); send(g, 0.5); lfo.start(t);
  voices.push({ stop: (e) => { g.gain.setTargetAtTime(0, e, 1.6); oscs.forEach((o) => o.stop(e + 8)); lfo.stop(e + 8); } });
}

function throat(t: number) {
  const c = ctx!, src = c.createOscillator(), sub = c.createOscillator(), mix = c.createGain(), g = c.createGain();
  src.type = 'sawtooth'; src.frequency.value = D2; sub.type = 'square'; sub.frequency.value = D2 / 2;
  const subG = c.createGain(); subG.gain.value = 0.25;
  src.connect(mix); sub.connect(subG).connect(mix);
  // three vowel formants that drift between "oo", "o" and "a"
  const forms = [[320, 600, 2400], [420, 800, 2500], [700, 1150, 2600]];
  const bands = forms[0].map((f, i) => {
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = [9, 11, 14][i];
    const bg = c.createGain(); bg.gain.value = [1, 0.6, 0.25][i];
    mix.connect(bp).connect(bg).connect(g); return bp;
  });
  for (let k = 0, tt = t; k < 40; k++, tt += 3.5) {
    const v = forms[[0, 1, 2, 1][k % 4]];
    bands.forEach((b, i) => b.frequency.setTargetAtTime(v[i], tt, 1.1));
  }
  const vib = c.createOscillator(), vibG = c.createGain(); vib.frequency.value = 4.6; vibG.gain.value = 0.6;
  vib.connect(vibG).connect(src.frequency);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.28, t + 4);
  send(g, 0.8); src.start(t); sub.start(t); vib.start(t);
  voices.push({ stop: (e) => { g.gain.setTargetAtTime(0, e, 1.2); [src, sub, vib].forEach((o) => o.stop(e + 8)); } });
}

function drum(t: number, big = 1) {
  const c = ctx!, o = c.createOscillator(), g = c.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(95 * (0.9 + big * 0.1), t); o.frequency.exponentialRampToValueAtTime(32, t + 0.7);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(1.1 * big, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
  o.connect(g); send(g, 1.1); o.start(t); o.stop(t + 1.7);
  // the skin: a short filtered noise slap
  const n = c.createBufferSource(), lp = c.createBiquadFilter(), ng = c.createGain();
  n.buffer = noise; lp.type = 'lowpass'; lp.frequency.value = 900;
  ng.gain.setValueAtTime(0.5 * big, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
  n.connect(lp).connect(ng); send(ng, 1.2); n.start(t); n.stop(t + 0.3);
}

function reedPhrase(t: number, phrase: [keyof typeof HZ, number][]) {
  const c = ctx!, o = c.createOscillator(), o2 = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain();
  o.type = 'sawtooth'; o2.type = 'triangle'; o2.detune.value = 4;
  lp.type = 'lowpass'; lp.frequency.value = 1500; lp.Q.value = 2.5;
  const nasal = c.createBiquadFilter(); nasal.type = 'peaking'; nasal.frequency.value = 1100; nasal.gain.value = 7; nasal.Q.value = 3;
  const o2g = c.createGain(); o2g.gain.value = 0.7;
  o.connect(lp); o2.connect(o2g).connect(lp); lp.connect(nasal).connect(g);
  const vib = c.createOscillator(), vibG = c.createGain(); vib.frequency.value = 5.2; vibG.gain.value = 0;
  vib.connect(vibG); vibG.connect(o.frequency); vibG.connect(o2.frequency);
  let tt = t;
  o.frequency.setValueAtTime(HZ[phrase[0][0]] * 0.94, tt); o2.frequency.setValueAtTime(HZ[phrase[0][0]] * 0.94, tt);
  g.gain.setValueAtTime(0, tt);
  for (const [note, beats] of phrase) {
    const f = HZ[note];
    // bend up into each note from just below, the way a reed player leans on it
    o.frequency.setTargetAtTime(f, tt, 0.09); o2.frequency.setTargetAtTime(f, tt, 0.09);
    g.gain.setTargetAtTime(0.07, tt, 0.15); // the reed sits under her voice
    vibG.gain.setValueAtTime(0, tt); vibG.gain.linearRampToValueAtTime(f * 0.012, tt + beats * 0.8);
    g.gain.setTargetAtTime(0.05, tt + beats * 0.7, 0.2);
    tt += beats;
  }
  g.gain.setTargetAtTime(0, tt - 0.4, 0.5);
  send(g, 0.9); o.start(t); o2.start(t); vib.start(t); o.stop(tt + 3); o2.stop(tt + 3); vib.stop(tt + 3);
}


/** Horn swell (was a distorted BRAAAM; the user heard it as dirt): clean low horns, a slow bloom and release. */
function braam(t: number, big = 1) {
  const c = ctx!, g = c.createGain(), lp = c.createBiquadFilter();
  lp.type = 'lowpass'; lp.Q.value = 0.8;
  lp.frequency.setValueAtTime(220, t); lp.frequency.linearRampToValueAtTime(600 + 300 * big, t + 0.9); lp.frequency.linearRampToValueAtTime(260, t + 4);
  // an open fifth and octave on D, triangle-led so it stays round
  [[D2, 'triangle', 0], [D2, 'sawtooth', 5], [A1 * 2, 'triangle', -4], [D2 * 2, 'triangle', 3]].forEach(([f, type, det], k) => {
    const o = c.createOscillator(); o.type = type as OscillatorType; o.frequency.value = f as number; o.detune.value = det as number;
    const og = c.createGain(); og.gain.value = type === 'sawtooth' ? 0.25 : [1, 0, 0.7, 0.4][k];
    o.connect(og).connect(lp); o.start(t); o.stop(t + 5.5);
  });
  lp.connect(g);
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.16 * big, t + 0.8); g.gain.setTargetAtTime(0.0001, t + 2.4, 0.8);
  send(g, 1.0);
}

/** Taiko ensemble: a low o-daiko and a higher shime answering it. */
function taiko(t: number, pitch: number, vel: number) {
  const c = ctx!, o = c.createOscillator(), g = c.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(pitch * 2.2, t); o.frequency.exponentialRampToValueAtTime(pitch, t + 0.12);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vel * 1.4, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9); // drums forward
  o.connect(g); send(g, 0.9); o.start(t); o.stop(t + 1);
  const n = c.createBufferSource(), bp = c.createBiquadFilter(), ng = c.createGain();
  n.buffer = noise; bp.type = 'bandpass'; bp.frequency.value = pitch * 6; bp.Q.value = 1.2;
  ng.gain.setValueAtTime(vel * 0.7, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  n.connect(bp).connect(ng); send(ng, 1); n.start(t); n.stop(t + 0.15);
}

/** Low strings ostinato: sixteenths on D, accents that shift, a staccato bow. */
function stringNote(t: number, f: number, vel: number) {
  const c = ctx!, o = c.createOscillator(), o2 = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain();
  o.type = 'sawtooth'; o2.type = 'sawtooth'; o.frequency.value = f; o2.frequency.value = f; o2.detune.value = 8;
  lp.type = 'lowpass'; lp.frequency.setValueAtTime(500 + vel * 900, t); lp.frequency.exponentialRampToValueAtTime(260, t + 0.14);
  o.connect(lp); lp.connect(g); void o2;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.15 * vel, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  send(g, 0.4); o.start(t); o.stop(t + 0.2);
}

/** A rising swell of noise and pitch into a downbeat. */
function riser(t: number, len: number) {
  const c = ctx!, n = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain();
  n.buffer = noise; n.loop = true; bp.type = 'bandpass'; bp.Q.value = 4;
  bp.frequency.setValueAtTime(200, t); bp.frequency.exponentialRampToValueAtTime(4000, t + len);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + len); g.gain.linearRampToValueAtTime(0, t + len + 0.05);
  n.connect(bp).connect(g); send(g, 0.6); n.start(t); n.stop(t + len + 0.1);
}


/** A felt piano note: a few harmonics with a fast decay, slightly out of tune with itself. */
function piano(t: number, f: number, vel: number) {
  const c = ctx!, g = c.createGain(), lp = c.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 2200;
  [1, 2].forEach((h, k) => { const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f * h; o.detune.value = k * 1.5; const og = c.createGain(); og.gain.value = [1, 0.4, 0.18, 0.08][k]; o.connect(og).connect(lp); o.start(t); o.stop(t + 3.2); });
  lp.connect(g);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09 * vel, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + 3);
  send(g, 1.1);
}
// one arpeggio per bar over the pad's chords (Dm, Bb, Gm, A)
const ARP = [[293.66, 349.23, 440, 349.23], [233.08, 293.66, 349.23, 293.66], [196, 233.08, 293.66, 233.08], [220, 277.18, 329.63, 277.18]];

/* the pulse: a look-ahead scheduler for drums and strings at 112 bpm, building in sections */
const SIXTEENTH = 60 / 112 / 4;
let step = 0, nextT = 0, intensity = 0;
// taiko pattern over 2 bars of sixteenths: [step, pitch, vel]
const TAIKO: [number, number, number][] = [[0, 44, 1.1], [8, 44, 1.0], [12, 52, 0.7], [14, 52, 0.8], [16, 44, 1.1], [24, 44, 1.0], [27, 60, 0.5], [28, 52, 0.8], [30, 52, 0.9]]; // stomp, stomp, stomp-stomp
const BASS = [HZ.D3 / 2, HZ.D3 / 2, HZ.Bb3 / 2, HZ.C4 / 2]; // one note per bar
function pulse() {
  if (!running || !ctx) return;
  // a long main-thread stall (the world compiling on Depart) must not dump every missed note at once
  if (nextT < ctx.currentTime - 0.05) { const missed = Math.ceil((ctx.currentTime - nextT) / SIXTEENTH); step += missed; nextT += missed * SIXTEENTH; }
  while (nextT < ctx.currentTime + 0.6) {
    const s32 = step % 32, bar = Math.floor(step / 16);
    if (intensity >= 0.5 && intensity < 2 && (s32 === 0 || s32 === 16)) taiko(nextT, 44, intensity >= 1 ? 0.95 : 0.7); // soft stomps from the start
    if (intensity >= 0.5 && intensity < 2 && (s32 === 12 || s32 === 28) && intensity >= 1) taiko(nextT, 52, 0.55);
    if (intensity >= 1 && s32 % 4 === 0) piano(nextT, ARP[bar % 4][(s32 / 4) % 4], s32 % 16 === 0 ? 1 : 0.7);
    if (intensity >= 1) { const f = BASS[bar % 4]; const acc = s32 % 16 === 0 ? 1 : s32 % 4 === 0 ? 0.75 : s32 % 3 === 0 ? 0.6 : 0.42; stringNote(nextT, f, acc); }
    if (intensity >= 2) for (const [st, pitch, vel] of TAIKO) if (st === s32) taiko(nextT, pitch, vel * 0.9);
    if (intensity >= 3 && s32 % 4 === 2 && !TAIKO.some(([st]) => st === s32)) taiko(nextT, s32 % 4 === 0 ? 66 : 78, s32 % 4 === 0 ? 0.45 : 0.3); // driving toms
    if (intensity >= 2 && s32 === 0 && bar % 4 === 0) braam(nextT, 0.8);
    nextT += SIXTEENTH; step++;
  }
  later(90, pulse);
}


/** A low string pad under everything: Dm, Bb, Gm, A. Slow bows, no hurry. */
const CHORDS = [[146.83, 174.61, 220], [116.54, 146.83, 174.61], [98, 116.54, 146.83], [110, 138.59, 164.81]];
function padChord(t: number, notes: number[], len: number) {
  const c = ctx!, lp = c.createBiquadFilter(), g = c.createGain();
  lp.type = 'lowpass'; lp.frequency.value = 650; lp.Q.value = 0.5;
  notes.forEach((f, k) => [0, 7].forEach((det) => { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det - 3 + k; o.connect(lp); o.start(t); o.stop(t + len + 2); }));
  lp.connect(g);
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.07, t + len * 0.4); g.gain.linearRampToValueAtTime(0.0001, t + len + 1.5);
  send(g, 0.9);
}


/** A woman humming: a soft glottal source through "oo/mm" formants, a little breath, late vibrato, legato. */
function hum(t: number, phrase: [keyof typeof HZ, number][], octave = 1) {
  const c = ctx!, src = c.createOscillator(), src2 = c.createOscillator(), mix = c.createGain(), g = c.createGain();
  src.type = 'triangle'; src2.type = 'sawtooth';
  const s2g = c.createGain(); s2g.gain.value = 0.18; // a touch of edge so the formants have something to shape
  src.connect(mix); src2.connect(s2g).connect(mix);
  // female "oo" / closed-mouth hum formants
  const F = [[320, 8, 1], [900, 9, 0.5], [2700, 10, 0.16]]; // a brighter 'oo' with a singer's ring
  F.forEach(([f, q, a]) => { const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q; const bg = c.createGain(); bg.gain.value = a * 3; mix.connect(bp).connect(bg).connect(g); });
  // nasal "mm" body: a low pass under it
  const body = c.createBiquadFilter(); body.type = 'lowpass'; body.frequency.value = 420; const bodyG = c.createGain(); bodyG.gain.value = 0.5; mix.connect(body).connect(bodyG).connect(g);
  // breath
  const n = c.createBufferSource(), nb = c.createBiquadFilter(), ng = c.createGain();
  n.buffer = noise; n.loop = true; nb.type = 'bandpass'; nb.frequency.value = 1800; nb.Q.value = 0.8; ng.gain.value = 0.012;
  n.connect(nb).connect(ng).connect(g);
  const vib = c.createOscillator(), vibG = c.createGain(); vib.frequency.value = 5.4; vibG.gain.value = 0;
  vib.connect(vibG); vibG.connect(src.frequency); vibG.connect(src2.frequency);
  let tt = t;
  const f0 = HZ[phrase[0][0]] * octave;
  src.frequency.setValueAtTime(f0, tt); src2.frequency.setValueAtTime(f0, tt);
  g.gain.setValueAtTime(0.0001, tt);
  for (const [note, beats] of phrase) {
    const f = HZ[note] * octave;
    src.frequency.setTargetAtTime(f, tt, 0.07); src2.frequency.setTargetAtTime(f, tt, 0.07); // legato slide
    g.gain.setTargetAtTime(0.55, tt, 0.25);
    vibG.gain.setValueAtTime(0, tt); vibG.gain.linearRampToValueAtTime(f * 0.009, tt + Math.min(1.2, beats * 0.7));
    g.gain.setTargetAtTime(0.42, tt + beats * 0.75, 0.3);
    tt += beats;
  }
  g.gain.setTargetAtTime(0.0001, tt - 0.5, 0.6);
  send(g, 0.9);
  [src, src2, vib].forEach((o) => { o.start(t); o.stop(tt + 3); }); n.start(t); n.stop(tt + 3);
}


/** High strings: a swelling tremolo cluster on D and A, the sound of the top of the climb. */
function highStrings(t: number, len: number, peak = 0.11) {
  const c = ctx!, g = c.createGain(), lp = c.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 3800;
  const trem = c.createOscillator(), tremG = c.createGain(); trem.frequency.value = 11; tremG.gain.value = 0.35;
  const amp = c.createGain(); amp.gain.value = 0.65; trem.connect(tremG).connect(amp.gain);
  [587.33, 880, 1174.66, 587.33 * 1.003, 880 * 0.997].forEach((f, k) => { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = (k - 2) * 6; o.connect(amp); o.start(t); o.stop(t + len + 3); });
  amp.connect(lp).connect(g);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + len * 0.85); g.gain.setTargetAtTime(0.0001, t + len, 1.2);
  trem.start(t); trem.stop(t + len + 3);
  send(g, 1.2);
}

/** A cymbal swell: high noise rising into the downbeat. */
function swell(t: number, len: number) {
  const c = ctx!, n = c.createBufferSource(), hp = c.createBiquadFilter(), g = c.createGain();
  n.buffer = noise; n.loop = true; hp.type = 'highpass'; hp.frequency.value = 5000;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + len); g.gain.setTargetAtTime(0.0001, t + len, 0.6);
  n.connect(hp).connect(g); send(g, 1.3); n.start(t); n.stop(t + len + 3);
}

/** A sub drop: the floor falls out under the hit. */
function subDrop(t: number) {
  const c = ctx!, o = c.createOscillator(), g = c.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(80, t); o.frequency.exponentialRampToValueAtTime(28, t + 2.5);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.8, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.5);
  o.connect(g).connect(dry); o.start(t); o.stop(t + 3.6);
}

/** The rise on the last line: the cymbal climbs, the high strings open, the voice soars. The drop comes with the title. */
function rise() {
  if (!ctx) return;
  const t = ctx.currentTime;
  swell(t, 3.2); highStrings(t, 4, 0.12);
  hum(t + 0.2, [['A4', 2], ['Bb4', 1], ['A4', 2]], 2);
  intensity = 3;
}

/** Title drop: a breath of near-silence, then the floor falls out and the drums hammer. Returns ms until the hit. */
export function titleDrop(): number {
  if (!ctx || !running) return 700;
  climaxed = true;
  const t = ctx.currentTime, hit = t + 0.75;
  out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(out.gain.value, t); out.gain.linearRampToValueAtTime(muted ? 0 : 0.04, t + 0.18);
  out.gain.setValueAtTime(muted ? 0 : 1.0, hit - 0.005);
  subDrop(hit); braam(hit, 1.9); highStrings(hit, 7, 0.14);
  [0, 1.0, 2.0, 2.5, 3.0, 3.25, 3.5].forEach((d, k) => { taiko(hit + d, 36, 1.5 - k * 0.06); drum(hit + d, 1.35); if (k === 0 || k === 2) subDrop(hit + d); });
  hum(hit + 0.4, [['A4', 2.5], ['G4', 1], ['A4', 4]], 2);
  return 750;
}

/** The high point: swell into a wall of drums, horns and strings, the voice an octave up. */
let climaxed = false;
function climax() {
  if (!ctx || climaxed) return;
  climaxed = true;
  const t = ctx.currentTime;
  swell(t, 2.2);
  const hit = t + 2.2;
  subDrop(hit);
  [0, 0.42, 0.84].forEach((d, k) => { taiko(hit + d, 40, 1.3 - k * 0.15); drum(hit + d, 1.2); });
  braam(hit, 1.7);
  highStrings(hit, 9, 0.13);
  hum(hit + 0.2, [['A4', 2], ['Bb4', 1], ['A4', 1.5], ['G4', 1], ['A4', 4]], 2); // she soars an octave up
  intensity = 3;
  out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(out.gain.value, t); if (!muted) out.gain.linearRampToValueAtTime(1.0, hit + 0.1);
}

/** True while the opening cue is sounding, including its fade-out (the car radio waits for it). */
export const scoreActive = () => running || ending;

function later(ms: number, fn: () => void) { timers.push(window.setTimeout(fn, ms)); }

/** Begin the cue (needs a user gesture to have happened). Safe to call repeatedly. */
export function startScore() {
  if (running || ending) return;
  if (!ctx) setup();
  if (ctx!.state === 'suspended') void ctx!.resume();
  running = true; climaxed = false;
  const t = ctx!.currentTime + 0.05;
  braam(t, 0.6); drum(t, 1); // a low, tired BRAAAM so even a quick Depart hears something
  drone(t);
  // the drums start at once and never stop: soft stomps first, the full pattern once everything has come in
  step = 0; nextT = t + 0.6; intensity = 0.5; pulse();
  const pads = (k: number) => { if (!running) return; padChord(ctx!.currentTime + 0.05, CHORDS[k % 4], 4); later(4000, () => pads(k + 1)); };
  later(600, () => pads(0));
  // she hums the lament first; the reed answers her, six seconds behind, a phrase later
  const voice = (k: number) => { if (!running) return; const ph = PHRASES[k % PHRASES.length], at = ctx!.currentTime + 0.05; hum(at, ph); later(12000, () => voice(k + 1)); }; // doubled from the second phrase: a fuller voice
  later(1500, () => voice(0));
  const reed = (k: number) => { if (!running) return; reedPhrase(ctx!.currentTime + 0.05, PHRASES[(k + 1) % PHRASES.length]); later(12000, () => reed(k + 1)); };
  later(8500, () => reed(0));
  later(12000, () => { if (intensity < 1) intensity = 1; });    // strings pulse in, piano answers
  later(28000, () => { if (intensity < 2) intensity = 2; });   // full stomp, horns every four bars
  later(44000, () => { if (intensity < 3) intensity = 3; });   // the toms double up: it all drives toward "Drive."
  // it gets louder and louder as it builds (user, 22 Dec)
  out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(muted ? 0 : 0.28, t); if (!muted) out.gain.linearRampToValueAtTime(0.8, t + 55);
}

/** A drum hit to mark a prologue panel; the last one ("Drive.") lands twice. */
export function scoreAccent(last = false, progress = 0) {
  if (!running || !ctx) return;
  const t = ctx.currentTime;
  drum(t, 0.9 + progress * 0.5);
  // the prologue drives the build: each plate climbs a step
  const want = progress >= 0.7 ? 3 : progress >= 0.45 ? 2 : progress >= 0.15 ? 1 : 0.5;
  if (want > intensity) intensity = want;
  if (!muted) { out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(out.gain.value, t); out.gain.linearRampToValueAtTime(0.35 + progress * 0.5, t + 5); }
  if (last) rise();
}

/** Fade the whole cue out over a few seconds (the player has control). */
export function endScore(seconds = 5) {
  if (!running || !ctx || ending) return;
  running = false; ending = true;
  timers.splice(0).forEach(clearTimeout);
  const c = ctx, t = c.currentTime;
  out.gain.cancelScheduledValues(t);
  out.gain.setValueAtTime(out.gain.value, t);
  out.gain.linearRampToValueAtTime(0, t + seconds); // to true silence, so closing makes no click
  voices.splice(0).forEach((v) => v.stop(t + seconds));
  window.setTimeout(() => { void c.close(); if (ctx === c) ctx = null; ending = false; }, (seconds + 1.5) * 1000);
}

/** Play on under the first minute of driving, quieter, then fade out slowly. */
export function settleScore() {
  if (!running || !ctx) return;
  climax(); // skipped the story? the high point still lands as you take the wheel
  // then it lets go: a long, clean fade into the game's own sound (no cut, no click)
  later(9000, () => endScore(10));
}

addEventListener('keydown', (e) => {
  if (e.code !== 'KeyN') return;
  muted = !muted;
  if (ctx && !ending) { out.gain.cancelScheduledValues(ctx.currentTime); out.gain.setTargetAtTime(muted ? 0 : 0.7, ctx.currentTime, 0.05); }
});

/** Duck the score under the narrator's voice. */
let ducked = false;
export function duckScore(on: boolean) {
  if (!ctx || ending || on === ducked) return;
  ducked = on;
  dry.gain.setTargetAtTime(on ? 0.45 : 0.8, ctx.currentTime, 0.25);
  wet.gain.setTargetAtTime(on ? 0.22 : 0.42, ctx.currentTime, 0.25);
}

// debug handle for the harness: is the score alive, how loud, how far in
(window as unknown as { __score: unknown }).__score = { state: () => ({ running, ending, intensity, ctx: ctx?.state, gain: ctx ? +out.gain.value.toFixed(3) : null, t: ctx ? +ctx.currentTime.toFixed(1) : null }) };
