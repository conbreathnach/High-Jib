// Procedural WebAudio sound design — every sound is synthesised at runtime.
import { clamp } from './util.js';

export class AudioEngine {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.ready = false;
    this.motors = {};
    this.t = 0;
    this.nextAmb = 2;
    this.reverseOn = false;
    this.pouring = false;
  }

  /** Must be called from a user gesture. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC({ latencyHint: 'interactive' });
    } catch (e) { return; }
    // iOS: play a silent media element so Web Audio isn't muted by the ringer switch
    try {
      const a = document.createElement('audio');
      a.setAttribute('playsinline', '');
      a.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
      a.loop = true; a.volume = 0.01;
      a.play().catch(() => {});
      this._silent = a;
    } catch (e) { /* ignore */ }
    const c = this.ctx;
    this.comp = c.createDynamicsCompressor();
    this.comp.threshold.value = -14; this.comp.ratio.value = 4;
    this.master = c.createGain();
    this.master.connect(this.comp);
    this.comp.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.connect(this.master);
    this.amb = c.createGain(); this.amb.connect(this.master);
    this.applyVolumes();
    // noise buffers
    const len = c.sampleRate * 2;
    this.white = c.createBuffer(1, len, c.sampleRate);
    const d = this.white.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.brown = c.createBuffer(1, len, c.sampleRate);
    const b = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; b[i] = last * 3.5; }
    this._buildLoops();
    this.ready = true;
  }

  applyVolumes() {
    if (!this.ctx) return;
    const s = this.settings;
    this.master.gain.value = s.muted ? 0 : s.volMaster;
    this.sfx.gain.value = s.volSfx;
    this.amb.gain.value = s.volAmbient;
  }

  _noise(buf = this.white) {
    const n = this.ctx.createBufferSource();
    n.buffer = buf; n.loop = true;
    n.loopStart = Math.random();
    n.start(0, Math.random() * 1.5);
    return n;
  }

  _buildLoops() {
    const c = this.ctx;
    const mk = (base) => {
      const o1 = c.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = base;
      const o2 = c.createOscillator(); o2.type = 'square'; o2.frequency.value = base * 1.5;
      const whine = c.createOscillator(); whine.type = 'sine'; whine.frequency.value = 1200;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 400; f.Q.value = 2;
      const g = c.createGain(); g.gain.value = 0;
      const wg = c.createGain(); wg.gain.value = 0;
      const g2 = c.createGain(); g2.gain.value = 0.35;
      o1.connect(f); o2.connect(g2); g2.connect(f); f.connect(g); g.connect(this.sfx);
      whine.connect(wg); wg.connect(this.sfx);
      o1.start(); o2.start(); whine.start();
      return { o1, o2, whine, f, g, wg, base, level: 0, moving: false };
    };
    this.motors.slew = mk(52);
    this.motors.trolley = mk(74);
    this.motors.hoist = mk(46);
    // wind
    const wn = this._noise();
    this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.frequency.value = 500; this.windF.Q.value = 0.6;
    this.windG = c.createGain(); this.windG.gain.value = 0;
    wn.connect(this.windF); this.windF.connect(this.windG); this.windG.connect(this.amb);
    const wh = this._noise();
    this.whistleF = c.createBiquadFilter(); this.whistleF.type = 'bandpass'; this.whistleF.frequency.value = 1700; this.whistleF.Q.value = 14;
    this.whistleG = c.createGain(); this.whistleG.gain.value = 0;
    wh.connect(this.whistleF); this.whistleF.connect(this.whistleG); this.whistleG.connect(this.amb);
    // rain
    const rn = this._noise();
    const rf = c.createBiquadFilter(); rf.type = 'highpass'; rf.frequency.value = 1300;
    this.rainG = c.createGain(); this.rainG.gain.value = 0;
    rn.connect(rf); rf.connect(this.rainG); this.rainG.connect(this.amb);
    // city rumble
    const cn = this._noise(this.brown);
    const cf = c.createBiquadFilter(); cf.type = 'lowpass'; cf.frequency.value = 320;
    this.cityG = c.createGain(); this.cityG.gain.value = 0.12;
    cn.connect(cf); cf.connect(this.cityG); this.cityG.connect(this.amb);
    // cab hum
    const hum = c.createOscillator(); hum.type = 'sine'; hum.frequency.value = 50;
    this.humG = c.createGain(); this.humG.gain.value = 0.012;
    hum.connect(this.humG); this.humG.connect(this.amb); hum.start();
    // concrete pour
    const pn = this._noise(this.brown);
    const pf = c.createBiquadFilter(); pf.type = 'lowpass'; pf.frequency.value = 700;
    this.pourG = c.createGain(); this.pourG.gain.value = 0;
    pn.connect(pf); pf.connect(this.pourG); this.pourG.connect(this.sfx);
    // horn
    const h1 = c.createOscillator(); h1.type = 'square'; h1.frequency.value = 415;
    const h2 = c.createOscillator(); h2.type = 'square'; h2.frequency.value = 523;
    const hf = c.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 1800;
    this.hornG = c.createGain(); this.hornG.gain.value = 0;
    h1.connect(hf); h2.connect(hf); hf.connect(this.hornG); this.hornG.connect(this.sfx);
    h1.start(); h2.start();
    this.hornOsc = [h1, h2];
    // reversing beeper (gated)
    const rb = c.createOscillator(); rb.type = 'square'; rb.frequency.value = 1150;
    this.revG = c.createGain(); this.revG.gain.value = 0;
    const rbf = c.createBiquadFilter(); rbf.type = 'bandpass'; rbf.frequency.value = 1150; rbf.Q.value = 3;
    rb.connect(rbf); rbf.connect(this.revG); this.revG.connect(this.amb); rb.start();
    // engine rumble (trucks)
    const en = c.createOscillator(); en.type = 'sawtooth'; en.frequency.value = 38;
    const ef = c.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 180;
    this.engG = c.createGain(); this.engG.gain.value = 0;
    en.connect(ef); ef.connect(this.engG); this.engG.connect(this.amb); en.start();
    this.engOsc = en;
    // mixer drum
    const dn = this._noise(this.brown);
    const df = c.createBiquadFilter(); df.type = 'bandpass'; df.frequency.value = 220; df.Q.value = 1.2;
    this.drumG = c.createGain(); this.drumG.gain.value = 0;
    dn.connect(df); df.connect(this.drumG); this.drumG.connect(this.amb);
  }

  update(dt, s) {
    if (!this.ready) return;
    this.t += dt;
    const c = this.ctx, now = c.currentTime;
    // only schedule real changes: dozens of automation events per frame load the audio thread on phones
    const set = (param, v, tc = 0.08) => {
      const last = param._hjLast;
      if (last !== undefined && Math.abs(v - last) <= Math.max(2e-4, Math.abs(last) * 0.01)) return;
      param._hjLast = v;
      param.setTargetAtTime(v, now, tc);
    };
    const paused = s.paused;
    const cabMuffle = s.inCab ? 1 : 0.6;
    // motors
    const drive = (m, sp, extra = 0) => {
      sp = paused ? 0 : clamp(Math.abs(sp), 0, 1);
      const moving = sp > 0.01;
      if (moving && !m.moving) this._brake(0.5 + extra);
      if (!moving && m.moving) this._brake(0.35);
      m.moving = moving;
      const f = m.base * (1 + sp * 2.6) * (1 - extra * 0.12);
      set(m.o1.frequency, f, 0.15); set(m.o2.frequency, f * 1.5, 0.15);
      set(m.f.frequency, 200 + sp * 900, 0.15);
      set(m.g.gain, moving ? (0.03 + sp * 0.1 + extra * 0.04) * cabMuffle : 0, 0.12);
      set(m.whine.frequency, 900 + sp * 2600, 0.12);
      set(m.wg.gain, moving ? 0.004 + sp * 0.012 : 0, 0.1);
    };
    drive(this.motors.slew, s.slew * 1.1);
    drive(this.motors.trolley, s.trolley);
    drive(this.motors.hoist, s.hoist, clamp(s.load || 0, 0, 1));
    // wind (louder up high, gusts)
    const w = paused ? 0 : s.wind || 0;
    set(this.windF.frequency, 250 + w * 38, 0.4);
    set(this.windG.gain, clamp(0.015 + w * 0.012, 0, 0.32) * (s.inCab ? 0.75 : 1), 0.4);
    set(this.whistleF.frequency, 1300 + w * 60 + Math.sin(this.t * 0.7) * 150, 0.3);
    set(this.whistleG.gain, clamp((w - 9) * 0.006, 0, 0.09), 0.4);
    set(this.rainG.gain, paused ? 0 : clamp((s.rain || 0) * 0.14, 0, 0.14), 0.5);
    set(this.cityG.gain, paused ? 0.02 : 0.07 + (1 - clamp((s.height || 40) / 150, 0, 0.7)) * 0.06, 0.5);
    set(this.humG.gain, s.inCab && !paused ? 0.014 : 0, 0.3);
    set(this.pourG.gain, this.pouring && !paused ? 0.16 + Math.sin(this.t * 9) * 0.04 : 0, 0.15);
    // reversing beeper: 0.5 s on/off
    const rev = this.reverseOn && !paused && Math.floor(this.t * 2) % 2 === 0;
    set(this.revG.gain, rev ? 0.05 * this.revVol : 0, 0.01);
    set(this.engG.gain, paused ? 0 : (this.engVol || 0) * 0.12, 0.3);
    set(this.engOsc.frequency, 34 + (this.engRev || 0) * 30, 0.4);
    set(this.drumG.gain, paused ? 0 : (this.drumVol || 0) * 0.08, 0.3);
    // random distant site sounds
    if (!paused) {
      this.nextAmb -= dt;
      if (this.nextAmb <= 0) {
        this.nextAmb = 1.5 + Math.random() * 5;
        const r = Math.random();
        if (r < 0.45) this._hammer(); else if (r < 0.6) this._grinder(); else if (r < 0.7) this._carHorn(); else if (r < 0.74 && (s.night || 0) < 0.5) this._siren(); else this._clink();
      }
    }
  }

  _env(node, peak, a, d, when = 0) {
    const t = this.ctx.currentTime + when;
    node.gain.setValueAtTime(0, t);
    node.gain.linearRampToValueAtTime(peak, t + a);
    node.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  _burst(freq, q, peak, a, d, when = 0, type = 'bandpass', dest = this.sfx) {
    const c = this.ctx;
    const n = c.createBufferSource(); n.buffer = this.white;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    n.connect(f); f.connect(g); g.connect(dest);
    this._env(g, peak, a, d, when);
    const t = c.currentTime + when;
    n.start(t, Math.random()); n.stop(t + a + d + 0.05);
  }

  _tone(freq, type, peak, a, d, when = 0, dest = this.sfx, slideTo = null) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = c.createGain();
    o.connect(g); g.connect(dest);
    const t = c.currentTime + when;
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + a + d);
    this._env(g, peak, a, d, when);
    o.start(t); o.stop(t + a + d + 0.05);
  }

  _brake(v) { this._burst(160, 1.2, 0.05 * v, 0.003, 0.08); this._burst(900, 4, 0.02 * v, 0.002, 0.05); }
  _hammer() { const n = 1 + Math.floor(Math.random() * 4); for (let i = 0; i < n; i++) this._burst(2400 + Math.random() * 1500, 6, 0.012, 0.001, 0.06, i * 0.42, 'bandpass', this.amb); }
  _clink() { this._tone(1800 + Math.random() * 1200, 'sine', 0.008, 0.002, 0.3, 0, this.amb); }
  _grinder() {
    const c = this.ctx;
    const n = c.createBufferSource(); n.buffer = this.white;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 8; f.frequency.value = 3500;
    const g = c.createGain();
    n.connect(f); f.connect(g); g.connect(this.amb);
    const t = c.currentTime, dur = 1.5 + Math.random() * 3;
    f.frequency.setValueAtTime(3200, t); f.frequency.linearRampToValueAtTime(4600, t + 0.4); f.frequency.linearRampToValueAtTime(3900, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.01, t + 0.3); g.gain.linearRampToValueAtTime(0.0001, t + dur);
    n.start(t); n.stop(t + dur + 0.1);
  }
  _carHorn() { this._tone(420, 'square', 0.006, 0.01, 0.25, 0, this.amb); this._tone(530, 'square', 0.005, 0.01, 0.25, 0, this.amb); }
  _siren() {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = 'triangle';
    const g = c.createGain();
    o.connect(g); g.connect(this.amb);
    const t = c.currentTime;
    for (let i = 0; i < 6; i++) { o.frequency.setValueAtTime(650, t + i * 0.9); o.frequency.linearRampToValueAtTime(980, t + i * 0.9 + 0.45); o.frequency.linearRampToValueAtTime(650, t + i * 0.9 + 0.9); }
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.006, t + 1); g.gain.linearRampToValueAtTime(0.0001, t + 5.4);
    o.start(t); o.stop(t + 5.5);
  }

  // ---------------------------------------------------------------- public one-shots
  horn(on) {
    if (!this.ready) return;
    const now = this.ctx.currentTime;
    this.hornG.gain.cancelScheduledValues(now);
    this.hornG.gain.setTargetAtTime(on ? 0.13 * (this.settings.airHorn ? 1.4 : 1) : 0, now, on ? 0.02 : 0.05);
    if (this.settings.airHorn) { this.hornOsc[0].frequency.value = 330; this.hornOsc[1].frequency.value = 392; }
  }
  beep(kind) {
    if (!this.ready) return;
    if (kind === 'warn') this._tone(2300, 'square', 0.03, 0.005, 0.09);
    else if (kind === 'cut') { this._tone(1500, 'square', 0.05, 0.005, 0.18); this._tone(1150, 'square', 0.05, 0.005, 0.18, 0.2); }
    else if (kind === 'ui') this._tone(900, 'sine', 0.04, 0.003, 0.06);
    else if (kind === 'notch') this._tone(1400, 'sine', 0.02, 0.002, 0.03);
    else if (kind === 'estop') { this._burst(120, 1, 0.3, 0.005, 0.4); this._tone(700, 'square', 0.06, 0.01, 0.6); }
    else if (kind === 'error') { this._tone(320, 'square', 0.05, 0.005, 0.15); this._tone(240, 'square', 0.05, 0.005, 0.2, 0.15); }
  }
  clang(intensity = 1) {
    if (!this.ready) return;
    const v = clamp(intensity, 0.1, 1.5);
    for (const [f, d] of [[196, 1.4], [287, 1.0], [433, 0.8], [612, 0.6], [905, 0.4]]) this._tone(f * (0.95 + Math.random() * 0.1), 'sine', 0.05 * v, 0.002, d * v);
    this._burst(1800, 0.8, 0.12 * v, 0.001, 0.12);
    this._burst(300, 0.7, 0.2 * v, 0.002, 0.25);
  }
  thud(intensity = 1) {
    if (!this.ready) return;
    this._burst(140, 0.8, 0.25 * clamp(intensity, 0.2, 1.5), 0.003, 0.3);
    this._tone(70, 'sine', 0.2 * clamp(intensity, 0.2, 1.5), 0.003, 0.35);
  }
  chain() {
    if (!this.ready) return;
    const n = 9 + Math.floor(Math.random() * 7);
    for (let i = 0; i < n; i++) this._burst(3500 + Math.random() * 3000, 9, 0.025, 0.001, 0.03 + Math.random() * 0.03, i * (0.03 + Math.random() * 0.05));
  }
  squelch() {
    if (!this.ready || !this.settings.radioFx) return;
    this._burst(2600, 1.5, 0.05, 0.002, 0.09);
    this._tone(1450, 'sine', 0.015, 0.002, 0.05, 0.02);
  }
  cash() {
    if (!this.ready) return;
    this._tone(988, 'sine', 0.06, 0.005, 0.25);
    this._tone(1319, 'sine', 0.06, 0.005, 0.35, 0.09);
    this._tone(1976, 'sine', 0.03, 0.005, 0.4, 0.18);
  }
  fanfare() {
    if (!this.ready) return;
    [523, 659, 784, 1047].forEach((f, i) => this._tone(f, 'triangle', 0.07, 0.01, 0.4, i * 0.12));
    this._tone(1047, 'sine', 0.05, 0.01, 1.0, 0.5);
  }
  thunder(delay = 1) {
    if (!this.ready) return;
    const c = this.ctx;
    const n = c.createBufferSource(); n.buffer = this.brown;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 260;
    const g = c.createGain();
    n.connect(f); f.connect(g); g.connect(this.amb);
    const t = c.currentTime + delay, dur = 3 + Math.random() * 3;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.5, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.15, t + 0.6);
    g.gain.linearRampToValueAtTime(0.3, t + 1.2);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    n.start(t); n.stop(t + dur + 0.1);
  }
  setPour(on) { this.pouring = on; }
  setReverse(on, vol = 1) { this.reverseOn = on; this.revVol = vol; }
  setEngine(vol, rev = 0) { this.engVol = vol; this.engRev = rev; }
  setDrum(vol) { this.drumVol = vol; }
  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); }
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }
}
