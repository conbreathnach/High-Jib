// HUD: radio panel, job card, status bar, LMI panel, hook-cam overlay, toasts, target arrow.
import * as THREE from 'three';
import { clamp, fmtMass, fmtDist, fmtDistShort, fmtMoney, fmtTime, fmtSpeedWind, getUnits } from '../core/util.js';
import { WIND_STOP, WIND_WARN } from '../world/weather.js';

const $ = (id) => document.getElementById(id);
const _v = new THREE.Vector3(), _p = new THREE.Vector3(), _cp = new THREE.Vector3(), _cf = new THREE.Vector3(), _cd = new THREE.Vector3();

export class HUD {
  constructor() {
    this.el = {
      hud: $('hud'), radio: $('radio'), radioWho: $('radioWho'), radioMsg: $('radioMsg'), radioCh: $('radioCh'),
      jobTitle: $('jobTitle'), jobStep: $('jobStep'), jobMeta: $('jobMeta'), jobBarFill: $('jobBarFill'),
      money: $('sbMoney'), clock: $('sbClock'), wind: $('sbWind'), windArrow: $('sbWindArrow'), windVal: $('sbWindVal'),
      lmi: $('lmi'), lmiLoad: $('lmiLoad'), lmiMax: $('lmiMax'), lmiFill: $('lmiFill'), lmiRad: $('lmiRad'), lmiHook: $('lmiHook'), lmiSlew: $('lmiSlew'), lmiWind: $('lmiWind'),
      pip: $('pip'), pipInfo: $('pipInfo'), pipTarget: $('pipTarget'),
      toasts: $('toasts'), big: $('bigMsg'), arrow: $('offArrow'), arrowTxt: $('offArrowTxt'), fps: $('fps'),
      bPrec: $('bPrec'), bPip: $('bPip'), bLook: $('bLook'), bStop: $('bStop'), bView: $('bView'),
    };
    this.t = 0;
    this.slowT = 0;
    this.radioT = 0;
    this.bigT = 0;
    this.windStopOn = false;
    this.lastStatus = null;
    this.cache = {};
    this.el.radioCh.textContent = 'CH ' + (2 + Math.floor(Math.random() * 14));
  }

  show(v) { this.el.hud.classList.toggle('hidden', !v); }

  set(key, el, text) {
    if (this.cache[key] === text) return;
    this.cache[key] = text;
    el.textContent = text;
  }

  radio(who, text, urgent) {
    this.el.radioWho.textContent = who;
    this.el.radioMsg.textContent = text;
    this.el.radio.classList.add('tx');
    this.el.radio.classList.toggle('urgent', !!urgent);
    this.el.radio.classList.remove('quiet');
    this.radioT = 3 + text.length * 0.035;
  }

  toast(html, kind = '', dur = 3.6) {
    const d = document.createElement('div');
    d.className = 'toast ' + kind;
    d.innerHTML = html;
    this.el.toasts.appendChild(d);
    while (this.el.toasts.children.length > 3) this.el.toasts.firstChild.remove();
    setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 450); }, dur * 1000);
  }

  big(text, kind = '', dur = 2.2) {
    const b = this.el.big;
    b.textContent = text;
    b.className = kind;
    this.bigT = dur;
  }

  windStop(on) {
    this.windStopOn = on;
    if (on) this.big('WIND STOP', 'danger', 9999);
    else { this.bigT = 0; this.el.big.className = 'hidden'; this.big('WIND DROPPED — BACK TO WORK', 'ok', 3); }
  }

  jobChanged(job) {
    this.el.jobBarFill.style.width = '0%';
    if (!job) {
      this.set('jt', this.el.jobTitle, 'Waiting for the next job…');
      this.set('js', this.el.jobStep, '');
      this.set('jm', this.el.jobMeta, '');
      return;
    }
    this.set('jt', this.el.jobTitle, job.title);
  }

  jobUpdate(job, st) {
    if (!st) return;
    this.lastStatus = st;
    this.set('js', this.el.jobStep, st.step || '');
    let meta = st.label || '';
    if (st.horiz != null) {
      const dyTxt = st.dy != null ? (st.dy >= 0 ? ' ↓' : ' ↑') + fmtDistShort(Math.abs(st.dy)) : '';
      meta = '↔ ' + fmtDistShort(st.horiz) + dyTxt + (meta ? ' · ' + meta : '');
    }
    this.set('jm', this.el.jobMeta, meta);
    if (st.progress != null) this.el.jobBarFill.style.width = Math.round(clamp(st.progress, 0, 1) * 100) + '%';
    else this.el.jobBarFill.style.width = '0%';
  }

  jobDone({ title, pay, stars, notes, kind }) {
    const s = '★★★★★'.slice(0, stars) + '<span style="opacity:.25">' + '★★★★★'.slice(stars) + '</span>';
    this.toast(`<div class="stars">${s}</div><b>${fmtMoney(pay)}</b> · ${kind === 'pour' ? 'Pour complete' : 'Lift complete'}${notes && notes.length ? `<div class="sub">${notes.join(' · ')}</div>` : ''}`, 'ok', 4.2);
  }

  setButtons(state) {
    this.el.bPrec.classList.toggle('on', !!state.precision);
    this.el.bPip.classList.toggle('on', !!state.pip);
    this.el.bLook.classList.toggle('on', !!state.track);
    this.el.bStop.classList.toggle('on', !!state.estop);
  }

  /** Rect (css px) for the picture-in-picture hook camera. */
  pipRect(large) {
    const W = window.innerWidth, H = window.innerHeight;
    // layout reads are costly on phones: re-measure only on change or every 30 frames
    this._pipCheck = (this._pipCheck || 0) - 1;
    const c = this._pipCache;
    if (c && c.W === W && c.H === H && c.large === large && this._pipCheck > 0) return c.rect;
    this._pipCheck = 30;
    const portrait = H > W;
    let w, h, x, y;
    if (portrait) {
      w = Math.min(W * (large ? 0.6 : 0.42), 300); h = w * 0.75;
      x = 8; y = Math.min(H * 0.26, 170);
    } else {
      h = Math.min(H * (large ? 0.5 : 0.34), large ? 260 : 170); w = h * 1.33;
      const top = 8 + (this.el.radio.offsetHeight || 54) + 8;
      x = 8 + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sl')) || 0);
      y = top;
      // stay clear of the left joystick and its label (large sticks on short screens)
      const jb = document.querySelector('#joyL .joy-base');
      if (jb) {
        const stickTop = jb.getBoundingClientRect().top - 24;
        if (stickTop > y + 60 && y + h > stickTop) { h = Math.max(84, stickTop - y); w = h * 1.33; }
      }
    }
    const rect = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    this._pipCache = { W, H, large, rect };
    return rect;
  }

  placePip(rect, visible) {
    const p = this.el.pip;
    if (this._pipVis !== visible) { this._pipVis = visible; p.classList.toggle('hidden', !visible); }
    if (!visible) return;
    const k = rect.x + ',' + rect.y + ',' + rect.w + ',' + rect.h;
    if (k === this._pipKey) return;
    this._pipKey = k;
    p.style.left = rect.x + 'px'; p.style.top = rect.y + 'px';
    p.style.width = rect.w + 'px'; p.style.height = rect.h + 'px';
  }

  update(dt, g) {
    this.t += dt;
    if (this.radioT > 0) {
      this.radioT -= dt;
      if (this.radioT <= 0) { this.el.radio.classList.remove('tx', 'urgent'); this.el.radio.classList.add('quiet'); }
    }
    if (this.bigT > 0 && this.bigT < 9000) {
      this.bigT -= dt;
      if (this.bigT <= 0) this.el.big.className = 'hidden';
    }
    this.slowT -= dt;
    const crane = g.crane, hook = g.hook;
    if (this.slowT <= 0) {
      this.slowT = 0.1;
      this.set('money', this.el.money, fmtMoney(g.career.money));
      this.set('clock', this.el.clock, fmtTime(g.hour));
      const wj = g.weather.speedAt(crane.jibY);
      this.set('wind', this.el.windVal, fmtSpeedWind(wj));
      this.el.wind.classList.toggle('warn', wj > WIND_WARN && wj <= WIND_STOP);
      this.el.wind.classList.toggle('danger', wj > WIND_STOP);
      // wind arrow relative to the jib direction
      const rel = g.weather.windDir - (crane.slew + Math.PI);
      const deg = Math.round((-rel * 180) / Math.PI);
      if (this.cache.wdeg !== deg) { this.cache.wdeg = deg; this.el.windArrow.style.transform = `rotate(${deg}deg)`; }
      const L = crane.lmi;
      this.set('ll', this.el.lmiLoad, fmtMass(L.load, 2));
      this.set('lm', this.el.lmiMax, fmtMass(L.cap, 1));
      const pct = (clamp(L.ratio / 1.1, 0, 1) * 100).toFixed(1) + '%';
      if (this.cache.lmiW !== pct) { this.cache.lmiW = pct; this.el.lmiFill.style.width = pct; }
      const cls = L.ratio >= 1 ? 'over' : L.ratio >= 0.9 ? 'warn' : '';
      if (this.cache.lmiC !== cls) { this.cache.lmiC = cls; this.el.lmiFill.className = cls; }
      this.el.lmi.classList.toggle('alarm', L.ratio >= 1);
      this.set('lr', this.el.lmiRad, fmtDist(crane.trolley, 1));
      this.set('lh', this.el.lmiHook, fmtDist(Math.max(0, hook.saddle.y), 1));
      const sdeg = ((((-crane.slew * 180) / Math.PI) % 360) + 360) % 360;
      this.set('ls', this.el.lmiSlew, sdeg.toFixed(0) + '°');
      this.set('lw', this.el.lmiWind, fmtSpeedWind(wj));
      // pip info
      if (g.pipVisible) {
        const load = hook.load;
        const bottom = load && hook.mode === 'suspended' ? hook.X.y - load.dims.h / 2 : hook.saddle.y - 0.2;
        const clear = bottom - hook.groundY;
        const html = `<span>▼ ${fmtDistShort(Math.max(0, clear))}</span><span>${hook.mode === 'suspended' ? 'SWAY ' + (hook.sway || 0).toFixed(1) + '°' : hook.mode === 'resting' ? (hook.slingSlack ? 'SLACK' : 'TAUT') : 'FREE'}</span>`;
        if (this.cache.pipInfo !== html) { this.cache.pipInfo = html; this.el.pipInfo.innerHTML = html; }
      }
      if (g.settings.showFps) {
        this.el.fps.classList.remove('hidden');
        this.el.fps.textContent = `${g.fps.toFixed(0)} fps · ${g.renderer.info.render.calls} dc · ${(g.renderer.info.render.triangles / 1000).toFixed(0)}k tri · ${g.pixelRatio.toFixed(2)}x`;
      } else this.el.fps.classList.add('hidden');
    }
    this._updateArrow(g);
  }

  /** Screen rects of the HUD panels (layout reads are costly on phones: refreshed every 45 frames). */
  _panelRects() {
    this._prT = (this._prT || 0) - 1;
    if (this._prT > 0 && this._pr) return this._pr;
    this._prT = 45;
    const out = [];
    for (const id of ['radio', 'jobCard', 'statusBar', 'lmi', 'pip', 'actionBar', 'tutorial']) {
      const e = document.getElementById(id);
      if (!e || e.offsetParent === null || e.classList.contains('hidden')) continue;
      const r = e.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    }
    this._pr = out;
    return out;
  }

  _showArrow(on) {
    if (this._arrowOn === on) return;
    this._arrowOn = on;
    this.el.arrow.classList.toggle('hidden', !on);
  }

  _pipDot(x, y) {
    const pt = this.el.pipTarget;
    if (x === null) { if (this._dotKey !== 'off') { this._dotKey = 'off'; pt.style.display = 'none'; } return; }
    const k = Math.round(x) + ',' + Math.round(y);
    if (k === this._dotKey) return;
    if (this._dotKey === 'off' || this._dotKey === undefined) pt.style.display = 'block';
    this._dotKey = k;
    pt.style.left = Math.round(x) + 'px';
    pt.style.top = Math.round(y) + 'px';
  }

  _updateArrow(g) {
    const st = this.lastStatus;
    const a = this.el.arrow;
    if (!g.jobs.job || !st || !st.target || g.mode !== 'cab' || !g.settings.markers) { this._showArrow(false); this._pipDot(null); return; }
    const cam = g.camera;
    _v.set(st.target.x, (st.targetY ?? st.target.y ?? 0) + 0.5, st.target.z);
    const p = _p.copy(_v).project(cam);
    cam.getWorldPosition(_cp);
    cam.getWorldDirection(_cf);
    const behind = _cd.copy(_v).sub(_cp).dot(_cf) < 0;
    const W = window.innerWidth, H = window.innerHeight;
    let x = (p.x * 0.5 + 0.5) * W, y = (-p.y * 0.5 + 0.5) * H;
    const on = !behind && x > 30 && x < W - 30 && y > 60 && y < H - 30;
    // pip target dot
    if (g.pipVisible && g.hookCam) {
      const q = _p.copy(_v).project(g.hookCam);
      const r = g.pipRectNow;
      if (r && Math.abs(q.x) < 1 && Math.abs(q.y) < 1 && q.z < 1) this._pipDot((q.x * 0.5 + 0.5) * r.w, (-q.y * 0.5 + 0.5) * r.h);
      else this._pipDot(null);
    } else this._pipDot(null);
    if (on) { this._showArrow(false); return; }
    this._showArrow(true);
    let dx = x - W / 2, dy = y - H / 2;
    if (behind) { dx = -dx; dy = -dy; if (Math.abs(dy) < 1) dy = 1; }
    const ang = Math.atan2(dy, dx);
    // keep the arrow inside the open part of the screen: below the job card, above the button bar and
    // the joysticks (it used to sit on top of the VIEW button on small phones)
    const mSide = 50, mTop = 96, mBottom = Math.min(H * 0.42, Math.max(110, H * 0.3));
    const sn = Math.sin(ang);
    const sx = (W / 2 - mSide) / Math.max(1e-3, Math.abs(Math.cos(ang))), sy = (H / 2 - (sn > 0 ? mBottom : mTop)) / Math.max(1e-3, Math.abs(sn));
    let s = Math.min(sx, sy);
    let ax = W / 2 + Math.cos(ang) * s, ay = H / 2 + Math.sin(ang) * s;
    // slide it in along the same direction until it's clear of every HUD panel
    const rects = this._panelRects();
    for (let k = 0; k < 40 && rects.some((r) => ax > r.left - 26 && ax < r.right + 26 && ay > r.top - 26 && ay < r.bottom + 26); k++) {
      s -= 8;
      ax = W / 2 + Math.cos(ang) * s; ay = H / 2 + Math.sin(ang) * s;
    }
    const tr = `translate(${Math.round(ax)}px, ${Math.round(ay)}px)`;
    if (tr !== this._arrowTr) { this._arrowTr = tr; a.style.transform = tr; }
    const rot = `rotate(${(ang + Math.PI / 2).toFixed(2)}rad)`;
    if (rot !== this._arrowRot) { this._arrowRot = rot; a.firstElementChild.style.transform = rot; }
    const txt = st.horiz != null ? fmtDistShort(st.horiz) : '';
    if (txt !== this._arrowTxt) { this._arrowTxt = txt; this.el.arrowTxt.textContent = txt; }
  }
}
