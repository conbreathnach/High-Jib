// HUD: radio panel, job card, status bar, LMI panel, hook-cam overlay, toasts, target arrow.
import * as THREE from 'three';
import { clamp, fmtMass, fmtDist, fmtDistShort, fmtMoney, fmtTime, fmtSpeedWind, getUnits } from '../core/util.js';
import { WIND_STOP, WIND_WARN } from '../world/weather.js';

const $ = (id) => document.getElementById(id);
const _v = new THREE.Vector3();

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
    }
    return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
  }

  placePip(rect, visible) {
    const p = this.el.pip;
    p.classList.toggle('hidden', !visible);
    if (!visible) return;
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
      const pct = clamp(L.ratio / 1.1, 0, 1) * 100;
      this.el.lmiFill.style.width = pct.toFixed(1) + '%';
      this.el.lmiFill.className = L.ratio >= 1 ? 'over' : L.ratio >= 0.9 ? 'warn' : '';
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
        this.el.pipInfo.innerHTML = `<span>▼ ${fmtDistShort(Math.max(0, clear))}</span><span>${hook.mode === 'suspended' ? 'SWAY ' + (hook.sway || 0).toFixed(1) + '°' : hook.mode === 'resting' ? (hook.slingSlack ? 'SLACK' : 'TAUT') : 'FREE'}</span>`;
      }
      if (g.settings.showFps) {
        this.el.fps.classList.remove('hidden');
        this.el.fps.textContent = `${g.fps.toFixed(0)} fps · ${g.renderer.info.render.calls} dc · ${(g.renderer.info.render.triangles / 1000).toFixed(0)}k tri · ${g.pixelRatio.toFixed(2)}x`;
      } else this.el.fps.classList.add('hidden');
    }
    this._updateArrow(g);
  }

  _updateArrow(g) {
    const st = this.lastStatus;
    const a = this.el.arrow;
    if (!g.jobs.job || !st || !st.target || g.mode !== 'cab' || !g.settings.markers) { a.classList.add('hidden'); this.el.pipTarget.style.display = 'none'; return; }
    const cam = g.camera;
    _v.set(st.target.x, (st.targetY ?? st.target.y ?? 0) + 0.5, st.target.z);
    const p = _v.clone().project(cam);
    const behind = (() => { const d = _v.clone().sub(cam.getWorldPosition(new THREE.Vector3())); const f = new THREE.Vector3(); cam.getWorldDirection(f); return d.dot(f) < 0; })();
    const W = window.innerWidth, H = window.innerHeight;
    let x = (p.x * 0.5 + 0.5) * W, y = (-p.y * 0.5 + 0.5) * H;
    const on = !behind && x > 30 && x < W - 30 && y > 60 && y < H - 30;
    // pip target dot
    if (g.pipVisible && g.hookCam) {
      const q = _v.clone().project(g.hookCam);
      const r = g.pipRectNow;
      if (r && Math.abs(q.x) < 1 && Math.abs(q.y) < 1 && q.z < 1) {
        this.el.pipTarget.style.display = 'block';
        this.el.pipTarget.style.left = ((q.x * 0.5 + 0.5) * r.w) + 'px';
        this.el.pipTarget.style.top = ((-q.y * 0.5 + 0.5) * r.h) + 'px';
      } else this.el.pipTarget.style.display = 'none';
    }
    if (on) { a.classList.add('hidden'); return; }
    a.classList.remove('hidden');
    let dx = x - W / 2, dy = y - H / 2;
    if (behind) { dx = -dx; dy = -dy; if (Math.abs(dy) < 1) dy = 1; }
    const ang = Math.atan2(dy, dx);
    const m = 46;
    const sx = (W / 2 - m) / Math.max(1e-3, Math.abs(Math.cos(ang))), sy = (H / 2 - m) / Math.max(1e-3, Math.abs(Math.sin(ang)));
    const s = Math.min(sx, sy);
    const ax = W / 2 + Math.cos(ang) * s, ay = H / 2 + Math.sin(ang) * s;
    a.style.transform = `translate(${ax}px, ${ay}px)`;
    a.firstElementChild.style.transform = `rotate(${ang + Math.PI / 2}rad)`;
    this.el.arrowTxt.textContent = st.horiz != null ? fmtDistShort(st.horiz) : '';
  }
}
