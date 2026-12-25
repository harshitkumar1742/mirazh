/**
 * Ambient bed + salt-squall layer + one-shot cues, all synthesised (no files).
 * Built by CarAudio once its AudioContext exists; it shares that context, the noise buffer and the master bus.
 *
 * Layers:
 * - breeze: soft low-passed noise, always on, a little stronger on the Floor
 * - city hum: brown noise + 50/100 Hz mains hum, gain from `cityness`
 * - gulls (day): short FM chirp calls, random pan, at random intervals; fade out from dusk
 * - rigging clink (night): small high triangle pings in loose clusters
 * - foghorn (night): distant detuned low saw/sine through a low-pass, long envelope, every 40–70 s
 * - squall: gusty band-passed noise (LFO + random gusts) plus a high salt-grain hiss, gain from setSquall(k)
 */
export interface AmbientParams { tod: number; night: number; dusk: number; cityness: number; onFloor: boolean }
export type OneShot = 'impact' | 'nearMiss' | 'stamp' | 'siren' | 'checkpoint' | 'cash' | 'door' | 'whoosh';
export interface OneShotOpts { strength?: number; pan?: number }

export class Ambient {
  private out: GainNode;
  private breezeG: GainNode;
  private breezeF: BiquadFilterNode;
  private humG: GainNode;
  private squallG: GainNode;
  private squallF: BiquadFilterNode;
  private hissG: GainNode;
  private p: AmbientParams = { tod: 0.4, night: 0, dusk: 0, cityness: 0, onFloor: false };
  private squall = 0;
  private gust = 0;
  private gustTarget = 0;
  private nextGust = 0;
  private nextGull = 2;
  private nextClink = 3;
  private nextHorn = 12;
  private lastShot: Record<string, number> = {};

  constructor(private ctx: AudioContext, master: AudioNode, private noise: AudioBuffer) {
    this.out = ctx.createGain();
    this.out.gain.value = 0.9;
    this.out.connect(master);

    const loop = (type: BiquadFilterType, f: number, q: number, buf = noise) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      src.loopStart = 0; src.playbackRate.value = 0.97 + Math.random() * 0.06;
      const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(fl).connect(g).connect(this.out); src.start(0, Math.random() * 1.5);
      return { g, f: fl };
    };

    // breeze base
    const b = loop('lowpass', 520, 0.4); this.breezeG = b.g; this.breezeF = b.f;

    // city hum: brown noise + mains hum, both into one gain
    const brown = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    { const d = brown.getChannelData(0); let l = 0; for (let i = 0; i < d.length; i++) { l = (l + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = l * 3.5; } }
    const h = loop('lowpass', 260, 0.7, brown); this.humG = h.g;
    for (const [f, a] of [[50, 0.05], [100, 0.035], [150, 0.012]] as const) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f + (Math.random() - 0.5) * 0.4;
      const og = ctx.createGain(); og.gain.value = a;
      o.connect(og).connect(this.humG); o.start();
    }

    // squall: wide gust band + salt hiss
    const s = loop('bandpass', 380, 0.9); this.squallG = s.g; this.squallF = s.f;
    this.hissG = loop('highpass', 5200, 0.6).g;
  }

  setParams(p: AmbientParams) {
    const q = this.p; q.tod = p.tod; q.night = p.night; q.dusk = p.dusk; q.cityness = p.cityness; q.onFloor = p.onFloor;
  }
  setSquall(k: number) { this.squall = Math.max(0, Math.min(1, k)); }

  update(dt: number) {
    const ctx = this.ctx, t = ctx.currentTime, p = this.p;
    const day = Math.max(0, 1 - p.dusk * 1.3) * (1 - p.night);
    const sq = this.squall;

    // breeze: steady, more open on the Floor, ducked a bit under the squall
    this.breezeG.gain.setTargetAtTime((p.onFloor ? 0.05 : 0.03) * (1 - sq * 0.5), t, 0.5);
    this.breezeF.frequency.setTargetAtTime(p.onFloor ? 700 : 480, t, 1.0);
    // city hum: louder at night when the city is quiet otherwise
    this.humG.gain.setTargetAtTime(p.cityness * (0.05 + p.night * 0.025) * (1 - sq * 0.4), t, 0.6);

    // squall gusts: slow LFO + random gust envelope
    if (t > this.nextGust) { this.gustTarget = 0.35 + Math.random() * 0.65; this.nextGust = t + 1.2 + Math.random() * 3.5; }
    this.gust += (this.gustTarget - this.gust) * Math.min(1, dt * 1.4);
    this.gustTarget *= 1 - Math.min(1, dt * 0.35);
    const lfo = 0.5 + 0.5 * Math.sin(t * 0.37) * Math.sin(t * 0.13 + 1.7);
    const g = sq * (0.06 + 0.16 * this.gust + 0.05 * lfo);
    this.squallG.gain.setTargetAtTime(g, t, 0.15);
    this.squallF.frequency.setTargetAtTime(240 + this.gust * 700 + lfo * 200, t, 0.25);
    this.hissG.gain.setTargetAtTime(sq * (0.012 + 0.03 * this.gust), t, 0.2);

    // gulls by day, fewer in the squall and deep on the Floor
    if (t > this.nextGull) {
      this.nextGull = t + 4 + Math.random() * 9;
      if (day > 0.15 && sq < 0.6) this.gullCall(day * (1 - sq) * (p.onFloor ? 0.6 : 1));
    }
    // rigging clinks and the foghorn at night (clinks start at dusk)
    const nightAmt = Math.max(p.night, (p.dusk - 0.5) * 2);
    if (t > this.nextClink) {
      this.nextClink = t + 0.6 + Math.random() * 3.2;
      if (nightAmt > 0.1) this.clinks(nightAmt * (0.6 + (1 - p.cityness) * 0.4));
    }
    if (t > this.nextHorn) {
      this.nextHorn = t + 40 + Math.random() * 30;
      if (nightAmt > 0.3) this.foghorn(nightAmt);
    }
  }

  // ---------- voices ----------
  private env(g: GainNode, at: number, a: number, peak: number, dur: number) {
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), at + a);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  }
  private panner(pan: number, dest: AudioNode = this.out) {
    const p = this.ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(dest); return p;
  }
  private tone(f: number, at: number, dur: number, peak: number, type: OscillatorType, dest: AudioNode, a = 0.01) {
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = f;
    const g = this.ctx.createGain(); this.env(g, at, a, peak, dur);
    o.connect(g).connect(dest); o.start(at); o.stop(at + dur + 0.05);
    return o;
  }
  private burst(at: number, dur: number, peak: number, type: BiquadFilterType, f0: number, f1: number, q: number, dest: AudioNode, a = 0.005) {
    const src = this.ctx.createBufferSource(); src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, at); f.frequency.exponentialRampToValueAtTime(Math.max(f1, 20), at + dur);
    const g = this.ctx.createGain(); this.env(g, at, a, peak, dur);
    src.connect(f).connect(g).connect(dest); src.start(at, Math.random() * 1.5); src.stop(at + dur + 0.05);
  }

  /** a herring-gull style "kyow-kyow": FM-warbled downward chirps, distant and panned */
  private gullCall(level: number) {
    const ctx = this.ctx, t0 = ctx.currentTime + 0.02;
    const dist = 0.4 + Math.random() * 0.6;
    const bus = ctx.createBiquadFilter(); bus.type = 'lowpass'; bus.frequency.value = 2600 + (1 - dist) * 3000;
    bus.connect(this.panner(Math.random() * 1.6 - 0.8));
    const n = 2 + Math.floor(Math.random() * 4), base = 900 + Math.random() * 500;
    for (let i = 0; i < n; i++) {
      const at = t0 + i * (0.22 + Math.random() * 0.08), dur = 0.16 + Math.random() * 0.08;
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(base * 1.35, at); o.frequency.exponentialRampToValueAtTime(base * 0.8, at + dur);
      const m = ctx.createOscillator(); m.frequency.value = 38 + Math.random() * 20;
      const mg = ctx.createGain(); mg.gain.value = base * 0.18; m.connect(mg).connect(o.frequency);
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = base * 2.2; bp.Q.value = 2.5;
      const g = ctx.createGain(); this.env(g, at, 0.025, 0.05 * level * (1.1 - dist * 0.6), dur);
      o.connect(bp).connect(g).connect(bus);
      o.start(at); o.stop(at + dur + 0.05); m.start(at); m.stop(at + dur + 0.05);
    }
  }

  /** halyards against a mast: 1–4 small metallic pings */
  private clinks(level: number) {
    const ctx = this.ctx, t0 = ctx.currentTime + 0.02;
    const dest = this.panner(Math.random() * 1.4 - 0.7);
    const n = 1 + Math.floor(Math.random() * 4), f = 1800 + Math.random() * 1400;
    for (let i = 0; i < n; i++) {
      const at = t0 + i * (0.09 + Math.random() * 0.25), pk = 0.018 * level * (0.5 + Math.random() * 0.5);
      this.tone(f, at, 0.35, pk, 'triangle', dest, 0.002);
      this.tone(f * 2.76, at, 0.18, pk * 0.4, 'sine', dest, 0.002);
    }
  }

  /** a distant two-note foghorn across the empty sea bed */
  private foghorn(level: number) {
    const ctx = this.ctx, t0 = ctx.currentTime + 0.05;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 340; lp.Q.value = 1.2;
    lp.connect(this.panner(0.35 + Math.random() * 0.3));
    const blast = (at: number, f: number, dur: number) => {
      for (const [ff, type, k] of [[f, 'sawtooth', 1], [f * 1.006, 'sawtooth', 0.8], [f * 0.5, 'sine', 1.2]] as const) {
        this.tone(ff, at, dur, 0.06 * level * k, type, lp, 0.6);
      }
    };
    blast(t0, 82, 3.4);
    if (Math.random() < 0.6) blast(t0 + 4.2, 73, 2.6);
  }

  // ---------- one-shots ----------
  play(kind: OneShot, o: OneShotOpts = {}) {
    const ctx = this.ctx, t = ctx.currentTime + 0.005;
    const gap = kind === 'siren' ? 1.2 : kind === 'impact' ? 0.06 : 0.12;
    if (t - (this.lastShot[kind] ?? -9) < gap) return;
    this.lastShot[kind] = t;
    const s = Math.max(0, Math.min(1, o.strength ?? 0.6));
    const dest = this.panner(o.pan ?? 0);
    switch (kind) {
      case 'impact': // body thump + metal crunch
        this.burst(t, 0.25 + s * 0.4, 0.18 + s * 0.4, 'lowpass', 300 + s * 1400, 80, 0.8, dest, 0.003);
        this.tone(55 + s * 30, t, 0.3, 0.2 * s, 'sine', dest, 0.003);
        if (s > 0.4) this.burst(t + 0.01, 0.2, 0.08 * s, 'bandpass', 2600, 1200, 3, dest, 0.002);
        break;
      case 'nearMiss': // doppler-ish swish past the window
        this.burst(t, 0.45, 0.12 + s * 0.12, 'bandpass', 2200, 450, 1.6, dest, 0.12);
        break;
      case 'whoosh':
        this.burst(t, 0.6, 0.1 + s * 0.1, 'bandpass', 600, 2400, 1.0, dest, 0.2);
        break;
      case 'stamp': // rubber stamp on a Harbour Authority form: wood knock + paper slap
        this.tone(140, t, 0.12, 0.25, 'sine', dest, 0.002);
        this.burst(t, 0.09, 0.22, 'bandpass', 1800, 700, 1.2, dest, 0.001);
        this.burst(t + 0.015, 0.16, 0.07, 'highpass', 4000, 3000, 0.7, dest, 0.002);
        break;
      case 'siren': { // Authority beacon: two-tone hi–lo whoop, a little horn-like, no wail
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1900; lp.connect(dest);
        const n = 2 + Math.round(s * 2);
        for (let i = 0; i < n; i++) {
          const at = t + i * 0.52;
          this.tone(i % 2 ? 587 : 784, at, 0.46, 0.05, 'square', lp, 0.03);
          this.tone(i % 2 ? 588.5 : 786, at, 0.46, 0.03, 'sawtooth', lp, 0.03);
        }
        break;
      }
      case 'checkpoint':
        this.tone(988, t, 0.25, 0.08, 'triangle', dest, 0.004);
        this.tone(1319, t + 0.07, 0.35, 0.07, 'triangle', dest, 0.004);
        break;
      case 'cash': // till bell + coin rattle
        this.tone(2093, t, 0.6, 0.06, 'sine', dest, 0.002);
        this.tone(2637, t + 0.02, 0.5, 0.04, 'sine', dest, 0.002);
        for (let i = 0; i < 4; i++) this.burst(t + 0.05 + i * 0.045, 0.05, 0.05, 'bandpass', 5200, 4200, 6, dest, 0.001);
        break;
      case 'door': // old sedan door: latch click + panel thunk
        this.burst(t, 0.04, 0.12, 'highpass', 3000, 2500, 0.8, dest, 0.001);
        this.burst(t + 0.03, 0.2, 0.25, 'lowpass', 500, 120, 1.0, dest, 0.003);
        this.tone(90, t + 0.03, 0.18, 0.15, 'sine', dest, 0.003);
        break;
    }
  }
}
