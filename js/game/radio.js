// Banksman radio: messages, spoken voice (Web Speech API), directional guidance callouts.
import { clamp, wrapAngle } from '../core/util.js';

const BANKSMEN = ['Dave', 'Mick', 'Sandra', 'Tomasz', 'Raj', 'Kev', 'Paddy', 'Gaz', 'Jo', 'Aisha', 'Liam', 'Marek', 'Niamh', 'Chris', 'Femi'];
const CHATTER = [
  'Lovely day for it up there.',
  'Tea\'s brewing in the canteen if anyone wants one.',
  'Mind the gulls on the jib, they\'re cheeky today.',
  'Site manager\'s doing a walk round, look busy.',
  'Concrete gang say they\'re ready when you are.',
  'Nice and steady, that\'s how we like it.',
  'Delivery schedule\'s on the board in the cabin.',
  'Remember the toolbox talk at half seven tomorrow.',
  'Someone\'s left a van in the loading bay again.',
  'Drink some water up there, it\'s thirsty work.',
  'Scaffolders are on the east side today.',
  'Bacon rolls in the canteen, cheers to the foreman.',
];
const NUM = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
function spokenDist(m) {
  m = Math.abs(m);
  if (m < 0.75) return 'half a metre';
  if (m < 1.5) return 'a metre';
  if (m <= 10) return NUM[Math.round(m)] + ' metres';
  if (m < 30) return 'about ' + Math.round(m / 5) * 5 + ' metres';
  return 'about ' + Math.round(m / 10) * 10 + ' metres';
}

export class Radio {
  constructor(hud, audio, settings, rng) {
    this.hud = hud;
    this.audio = audio;
    this.settings = settings;
    this.name = BANKSMEN[Math.floor(rng.next() * BANKSMEN.length)];
    this.deckName = BANKSMEN[(BANKSMEN.indexOf(this.name) + 3 + Math.floor(rng.next() * 5)) % BANKSMEN.length];
    this.queue = [];
    this.current = null;
    this.t = 0;
    this.lastGuide = 0;
    this.lastKey = '';
    this.lastSpoken = '';
    this.chatterT = 120 + rng.next() * 120;
    this.rng = rng;
    this.signal = 'radio';
    this.voices = [];
    this.voice = null;
    this.synth = typeof window !== 'undefined' && window.speechSynthesis ? window.speechSynthesis : null;
    if (this.synth) {
      const load = () => {
        this.voices = this.synth.getVoices() || [];
        const pref = ['en-IE', 'en-GB', 'en-AU', 'en-US'];
        for (const p of pref) {
          const v = this.voices.find((x) => x.lang && x.lang.replace('_', '-').startsWith(p));
          if (v) { this.voice = v; break; }
        }
        if (!this.voice) this.voice = this.voices.find((v) => v.lang && v.lang.startsWith('en')) || null;
      };
      load();
      try { this.synth.addEventListener('voiceschanged', load); } catch (e) { this.synth.onvoiceschanged = load; }
    }
  }

  /** Show + speak a message. opts: {who, urgent, speak, key} */
  say(text, opts = {}) {
    const who = opts.who || this.name;
    const msg = { text, who, urgent: !!opts.urgent, t: this.t, speak: opts.speak !== false, guide: !!opts.guide };
    this.hud.radio(who, text, msg.urgent);
    this.audio.squelch();
    if (msg.speak && this.settings.voice && this.synth) this._speak(text, msg.urgent, msg.guide, who);
    this.lastMsgT = this.t;
  }

  _speak(text, urgent, guide, who) {
    try {
      if (urgent) this.synth.cancel();
      else if (guide && this.synth.speaking && this.speakingGuide) this.synth.cancel();
      else if (this.synth.pending && guide) return;
      const u = new SpeechSynthesisUtterance(text.replace(/[–—]/g, ', ').replace(/\bt\b/g, 'tonnes'));
      if (this.voice) u.voice = this.voice;
      u.lang = this.voice ? this.voice.lang : 'en-GB';
      u.rate = urgent ? 1.25 : 1.08;
      u.pitch = who === this.name ? 0.95 : who === this.deckName ? 1.15 : 1.05;
      u.volume = clamp(this.settings.volVoice * this.settings.volMaster, 0, 1);
      this.speakingGuide = guide;
      this.synth.speak(u);
    } catch (e) { /* ignore */ }
  }

  stop() { try { if (this.synth) this.synth.cancel(); } catch (e) { /* ignore */ } }

  /** iOS only speaks after an utterance started inside a user gesture: prime it with silence. */
  unlock() {
    if (!this.synth || this._unlocked) return;
    this._unlocked = true;
    try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; this.synth.speak(u); } catch (e) { /* ignore */ }
  }

  update(dt, idle) {
    this.t += dt;
    if (idle && this.settings.chatter) {
      this.chatterT -= dt;
      if (this.chatterT <= 0) {
        this.chatterT = 140 + this.rng.next() * 200;
        this.say(CHATTER[Math.floor(this.rng.next() * CHATTER.length)], { who: this.rng.next() < 0.5 ? this.name : 'Site office' });
      }
    }
  }

  /**
   * Directional guidance toward target T for the controlled point H.
   * mode: 'pickup' | 'drop' | 'pour' | 'fill'
   * Returns the hand signal for the banksman.
   */
  guide(crane, H, T, dyWanted, mode, opts = {}) {
    const level = this.settings.guidance; // 0 off, 1 minimal, 2 full
    const thT = Math.atan2(-T.x, -T.z);
    const rT = Math.hypot(T.x, T.z);
    const dth = wrapAngle(thT - crane.slew);
    const arc = dth * rT;
    const dr = rT - crane.trolley;
    const dy = dyWanted;
    const horiz = Math.hypot(H.x - T.x, H.z - T.z);
    let key, text, signal;
    const tolH = opts.tolH ?? 0.8, tolV = opts.tolV ?? 0.5;
    if (Math.abs(arc) > Math.max(1.4, tolH * 1.5)) {
      key = 'slew' + Math.sign(arc) + '|' + bucket(arc);
      text = (arc > 0 ? 'Slew left' : 'Slew right') + ', ' + spokenDist(arc) + (Math.abs(arc) < 6 ? ', slowly' : '');
      signal = arc > 0 ? 'left' : 'right';
    } else if (Math.abs(dr) > Math.max(1.0, tolH)) {
      key = 'trol' + Math.sign(dr) + '|' + bucket(dr);
      text = (dr > 0 ? 'Trolley out' : 'Trolley in') + ', ' + spokenDist(dr);
      signal = dr > 0 ? 'out' : 'in';
    } else if (Math.abs(dy) > tolV) {
      key = 'hoist' + Math.sign(dy) + '|' + bucket(dy);
      if (dy < 0) text = (Math.abs(dy) > 12 ? 'Down you come, ' : Math.abs(dy) > 4 ? 'Lower, ' : 'Down slowly, ') + spokenDist(dy);
      else text = 'Hoist up, ' + spokenDist(dy);
      signal = dy > 0 ? 'hoist' : 'lower';
    } else if (horiz > tolH * 0.6) {
      key = 'nudge|' + Math.round(horiz * 2);
      text = 'Nearly there, ease it in';
      signal = 'slow';
    } else {
      key = 'hold';
      text = mode === 'pour' ? 'Hold it there, she\'s pouring' : mode === 'fill' ? 'Hold there' : 'Stop! Hold it there';
      signal = 'stop';
    }
    this.signal = signal;
    if (level === 0) return signal;
    const near = Math.abs(arc) < 6 && Math.abs(dr) < 6 && Math.abs(dy) < 8;
    const interval = near ? 2.2 : 4.5;
    const changed = key.split('|')[0] !== this.lastKey.split('|')[0];
    const since = this.t - this.lastGuide;
    if ((changed && since > 1.2) || (key !== this.lastKey && since > interval) || since > interval * 2.5) {
      if (level === 1 && !near && !changed && since < 9) return signal;
      if (key === 'hold' && this.lastKey === 'hold' && since < 6) return signal;
      this.lastGuide = this.t;
      this.lastKey = key;
      this.say(text, { who: opts.who, guide: true });
    }
    return signal;
  }

  resetGuide() { this.lastKey = ''; this.lastGuide = -10; }
}

function bucket(v) {
  const a = Math.abs(v);
  if (a < 2) return 1;
  if (a < 4) return 3;
  if (a < 7) return 5;
  if (a < 12) return 10;
  if (a < 25) return 20;
  return Math.round(a / 15);
}
