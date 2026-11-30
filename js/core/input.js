// Unified input: floating touch joysticks, look-drag + pinch zoom, keyboard, gamepad.
import { clamp } from './util.js';

const KEYMAP = {
  KeyA: ['slew', -1], ArrowLeft: ['slew', -1], KeyD: ['slew', 1], ArrowRight: ['slew', 1],
  KeyW: ['trolley', 1], ArrowUp: ['trolley', 1], KeyS: ['trolley', -1], ArrowDown: ['trolley', -1],
  KeyR: ['hoist', 1], PageUp: ['hoist', 1], KeyI: ['hoist', 1], KeyF: ['hoist', -1], PageDown: ['hoist', -1], KeyK: ['hoist', -1],
};
const KEYBTN = { Space: 'horn', KeyP: 'precision', KeyC: 'view', KeyH: 'hookcam', KeyT: 'track', Escape: 'pause', KeyL: 'lights', KeyX: 'estop', KeyM: 'map', KeyQ: 'lookLeft', KeyE: 'lookRight', Digit1: 'view1', Digit2: 'view2', Digit3: 'view3', KeyB: 'debug' };

class Stick {
  constructor(zone, input, side) {
    this.zone = zone;
    this.input = input;
    this.side = side;
    this.base = zone.querySelector('.joy-base');
    this.knob = zone.querySelector('.joy-knob');
    this.id = null;
    this.x = 0; this.y = 0;
    this.ox = 0; this.oy = 0;
    this.lastStep = [0, 0];
    zone.addEventListener('pointerdown', (e) => this.down(e));
    zone.addEventListener('pointermove', (e) => this.move(e));
    zone.addEventListener('pointerup', (e) => this.up(e));
    zone.addEventListener('pointercancel', (e) => this.up(e));
    zone.addEventListener('lostpointercapture', (e) => this.up(e));
    this.placeDefault();
  }
  get radius() { return this.base.offsetWidth * 0.42; }
  placeDefault() {
    const zr = this.zone.getBoundingClientRect();
    const bw = this.base.offsetWidth || 130;
    const margin = Math.max(18, bw * 0.28);
    const left = this.side === 'L' ? margin + 6 : zr.width - bw - margin - 6;
    const top = zr.height - bw - margin;
    // jump straight to the resting spot (no slide-in animation)
    this.base.style.transition = 'none';
    this.base.style.left = left + 'px';
    this.base.style.top = top + 'px';
    void this.base.offsetWidth;
    this.base.style.transition = '';
    this.defLeft = left; this.defTop = top;
  }
  down(e) {
    if (this.id !== null) return;
    e.preventDefault();
    this.id = e.pointerId;
    try { this.zone.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const zr = this.zone.getBoundingClientRect();
    const bw = this.base.offsetWidth;
    if (this.input.settings.floatingSticks) {
      const left = clamp(e.clientX - zr.left - bw / 2, 4, zr.width - bw - 4);
      const top = clamp(e.clientY - zr.top - bw / 2, 4, zr.height - bw - 4);
      this.base.style.left = left + 'px';
      this.base.style.top = top + 'px';
    }
    const br = this.base.getBoundingClientRect();
    this.ox = br.left + br.width / 2;
    this.oy = br.top + br.height / 2;
    this.zone.classList.add('active');
    this.input.onAnyInput();
    this.move(e);
  }
  move(e) {
    if (e.pointerId !== this.id) return;
    e.preventDefault();
    const R = this.radius;
    let dx = e.clientX - this.ox, dy = e.clientY - this.oy;
    const len = Math.hypot(dx, dy);
    if (len > R) { dx *= R / len; dy *= R / len; }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    let x = dx / R, y = -dy / R;
    const dz = 0.08;
    const sh = (v) => (Math.abs(v) < dz ? 0 : (Math.sign(v) * (Math.abs(v) - dz)) / (1 - dz));
    x = sh(x); y = sh(y);
    // axis lock: reduce cross-talk when mostly on one axis (helps on small screens)
    if (this.input.settings.axisLock) {
      if (Math.abs(x) > Math.abs(y) * 2.2) y = 0;
      else if (Math.abs(y) > Math.abs(x) * 2.2) x = 0;
    }
    if (this.input.settings.stepped) {
      const q = (v) => Math.sign(v) * Math.round(Math.abs(v) * 5) / 5;
      x = q(x); y = q(y);
      if (x !== this.lastStep[0] || y !== this.lastStep[1]) {
        this.lastStep = [x, y];
        this.input.haptic(6);
      }
    }
    this.x = x; this.y = y;
  }
  up(e) {
    if (e.pointerId !== this.id) return;
    this.id = null;
    this.x = 0; this.y = 0;
    this.knob.style.transform = 'translate(0px, 0px)';
    this.zone.classList.remove('active');
    if (this.input.settings.floatingSticks) {
      this.base.style.left = this.defLeft + 'px';
      this.base.style.top = this.defTop + 'px';
    }
  }
  release() { if (this.id !== null) this.up({ pointerId: this.id }); }
}

export class Input {
  constructor({ joyL, joyR, lookTarget }, settings) {
    this.settings = settings;
    this.axes = { slew: 0, trolley: 0, hoist: 0 };
    this.look = { dx: 0, dy: 0, zoom: 1, active: false, lastTime: -10 };
    this.keys = new Set();
    this.kb = { slew: 0, trolley: 0, hoist: 0 };
    this.handlers = {};
    this.held = new Set();
    this.anyInputCb = null;
    this.sticks = { L: new Stick(joyL, this, 'L'), R: new Stick(joyR, this, 'R') };
    this.pointers = new Map();
    this.pinch = null;
    this.gpPrev = [];
    this.time = 0;
    const lt = lookTarget;
    lt.addEventListener('pointerdown', (e) => this._lookDown(e));
    lt.addEventListener('pointermove', (e) => this._lookMove(e));
    lt.addEventListener('pointerup', (e) => this._lookUp(e));
    lt.addEventListener('pointercancel', (e) => this._lookUp(e));
    lt.addEventListener('wheel', (e) => { e.preventDefault(); this.look.zoom *= Math.exp(e.deltaY * 0.0012); this.look.lastTime = this.time; }, { passive: false });
    lt.addEventListener('dblclick', () => this.emit('resetLook'));
    window.addEventListener('keydown', (e) => this._key(e, true));
    window.addEventListener('keyup', (e) => this._key(e, false));
    window.addEventListener('blur', () => { this.keys.clear(); this.held.clear(); this.sticks.L.release(); this.sticks.R.release(); });
    window.addEventListener('resize', () => setTimeout(() => { this.sticks.L.placeDefault(); this.sticks.R.placeDefault(); }, 60));
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    this._lastTap = 0;
  }

  on(name, fn) { (this.handlers[name] || (this.handlers[name] = [])).push(fn); }
  emit(name, ...a) { for (const fn of this.handlers[name] || []) fn(...a); }
  onAnyInput() { if (this.anyInputCb) this.anyInputCb(); }

  haptic(ms = 10) {
    if (!this.settings.haptics) return;
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* ignore */ }
  }

  /** Bind a DOM button: press (tap) and/or hold semantics. */
  bindButton(el, name, { hold = false } = {}) {
    const down = (e) => {
      e.preventDefault();
      e.stopPropagation();
      el.classList.add('pressed');
      this.onAnyInput();
      this.haptic(8);
      if (hold) this.held.add(name);
      this.emit(name, true);
    };
    const up = (e) => {
      el.classList.remove('pressed');
      if (hold) { this.held.delete(name); this.emit(name + 'Up'); }
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', up);
  }

  _key(e, down) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    const code = e.code;
    if (KEYMAP[code] || KEYBTN[code] || code === 'ShiftLeft' || code === 'ShiftRight') e.preventDefault();
    if (down) {
      if (this.keys.has(code)) return;
      this.keys.add(code);
      this.onAnyInput();
      const b = KEYBTN[code];
      if (b) {
        if (b === 'horn') this.held.add('horn');
        this.emit(b, true);
      }
    } else {
      this.keys.delete(code);
      if (KEYBTN[code] === 'horn') { this.held.delete('horn'); this.emit('hornUp'); }
    }
  }

  _isLookPointer(e) { return e.pointerType !== 'mouse' || e.buttons & 1 || e.buttons & 2; }

  _lookDown(e) {
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { e.target.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    this.onAnyInput();
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.look.zoom };
    }
    const now = performance.now();
    if (e.pointerType !== 'mouse' && now - this._lastTap < 300 && this.pointers.size === 1) this.emit('resetLook');
    this._lastTap = now;
    this.emit('tap', e.clientX, e.clientY);
  }
  _lookMove(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    if (this.pointers.size >= 2 && this.pinch) {
      p.x = e.clientX; p.y = e.clientY;
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      this.look.zoom = clamp(this.pinch.zoom * (this.pinch.d / Math.max(20, d)), 0.3, 1.6);
      this.look.lastTime = this.time;
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    this.look.dx += dx;
    this.look.dy += dy;
    if (Math.abs(dx) + Math.abs(dy) > 0.5) this.look.lastTime = this.time;
  }
  _lookUp(e) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
  }

  consumeLook() {
    const r = { dx: this.look.dx, dy: this.look.dy };
    this.look.dx = 0; this.look.dy = 0;
    return r;
  }

  update(dt) {
    this.time += dt;
    // keyboard axes ramp
    const target = { slew: 0, trolley: 0, hoist: 0 };
    for (const k of this.keys) { const m = KEYMAP[k]; if (m) target[m[0]] += m[1]; }
    const fine = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    for (const a of ['slew', 'trolley', 'hoist']) {
      const t = clamp(target[a], -1, 1) * (fine ? 0.35 : 1);
      const v = this.kb[a];
      const rate = t === 0 ? 5 : 2.8;
      this.kb[a] = v + clamp(t - v, -rate * dt, rate * dt);
    }
    if (this.keys.has('KeyQ')) this.look.dx -= 300 * dt;
    if (this.keys.has('KeyE')) this.look.dx += 300 * dt;
    // gamepad
    const gp = this._gamepad(dt);
    // sticks
    const L = this.settings.swapSticks ? this.sticks.R : this.sticks.L;
    const R = this.settings.swapSticks ? this.sticks.L : this.sticks.R;
    const hoistSign = this.settings.realisticHoist ? -1 : 1;
    const pick = (a, b, c) => { const arr = [a, b, c]; let best = 0; for (const v of arr) if (Math.abs(v) > Math.abs(best)) best = v; return best; };
    this.axes.slew = pick(L.x, this.kb.slew, gp.slew);
    this.axes.trolley = pick(L.y, this.kb.trolley, gp.trolley);
    this.axes.hoist = pick(R.y * hoistSign, this.kb.hoist, gp.hoist);
    return this.axes;
  }

  _gamepad(dt) {
    const out = { slew: 0, trolley: 0, hoist: 0 };
    if (!navigator.getGamepads) return out;
    let pads;
    try { pads = navigator.getGamepads(); } catch (e) { return out; }
    const gp = pads && [...pads].find((p) => p && p.connected);
    if (!gp) return out;
    const dz = (v) => (Math.abs(v) < 0.14 ? 0 : (Math.sign(v) * (Math.abs(v) - 0.14)) / 0.86);
    out.slew = dz(gp.axes[0] || 0);
    out.trolley = -dz(gp.axes[1] || 0);
    out.hoist = -dz(gp.axes[3] || 0) * (this.settings.realisticHoist ? -1 : 1);
    const lx = dz(gp.axes[2] || 0);
    if (lx) { this.look.dx += lx * 500 * dt; this.look.lastTime = this.time; }
    const btn = (i) => gp.buttons[i] && gp.buttons[i].pressed;
    const map = { 0: 'horn', 1: 'precision', 2: 'hookcam', 3: 'view', 9: 'pause', 8: 'map', 4: 'zoomOut', 5: 'zoomIn' };
    for (const [i, name] of Object.entries(map)) {
      const now = btn(+i), prev = this.gpPrev[i];
      if (now && !prev) {
        this.onAnyInput();
        if (name === 'horn') this.held.add('horn');
        if (name === 'zoomIn') this.look.zoom = clamp(this.look.zoom * 0.8, 0.3, 1.6);
        else if (name === 'zoomOut') this.look.zoom = clamp(this.look.zoom * 1.25, 0.3, 1.6);
        else this.emit(name, true);
      }
      if (!now && prev && name === 'horn') { this.held.delete('horn'); this.emit('hornUp'); }
      this.gpPrev[i] = now;
    }
    for (const [i, dx, dy] of [[12, 0, -1], [13, 0, 1], [14, -1, 0], [15, 1, 0]]) if (btn(i)) { this.look.dx += dx * 300 * dt; this.look.dy += dy * 300 * dt; this.look.lastTime = this.time; }
    return out;
  }

  get lookIdle() { return this.time - this.look.lastTime; }
}
