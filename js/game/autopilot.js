// Autopilot: drives the crane through jobs (used for automated testing and the demo mode).
import * as THREE from 'three';
import { clamp, wrapAngle } from '../core/util.js';

const _pv = new THREE.Vector3();

export class Autopilot {
  constructor(game) {
    this.g = game;
    this.enabled = false;
    this.stage = '';
  }

  /** Compute joystick axes for the current job. */
  axes(dt) {
    const g = this.g, crane = g.crane, hook = g.hook, jobs = g.jobs;
    const out = { slew: 0, trolley: 0, hoist: 0 };
    const j = jobs.job;
    if (!j || !jobs.status) { this._stuck = null; return this._park(out); }
    // never get stuck for good: if a phase hasn't moved on for 2 game-minutes, lift clear and retry;
    // after 5 minutes, the gang finishes the job by hand
    const key = j.id + ':' + j.phase + ':' + (j.done ?? '');
    const waiting = j.phase === 'waitDelivery' || j.phase === 'climbing' || j.phase === 'lowering' || j.phase === 'filling' || crane.climb;
    if (!this._stuck || this._stuck.key !== key) this._stuck = { key, t: 0 };
    if (!waiting) this._stuck.t += dt;
    const st0 = this._stuck;
    if (st0.t > 300) {
      st0.t = 0;
      try { jobs.debugComplete(); } catch (e) { /* ignore */ }
      return out;
    }
    if (st0.t > 120 && (st0.t % 60) < 7) {
      out.hoist = 1; // lift well clear of whatever it's caught on, then try again
      return out;
    }
    const st = jobs.status;
    let T = st.target ? new THREE.Vector3(st.target.x, st.target.y ?? 0, st.target.z) : null;
    let wantY = null; // desired saddle / load-bottom height
    const load = hook.load;
    const ph = j.phase;
    if (ph === 'toPickup' || ph === 'toSkip') {
      const l = j.kind === 'pour' ? j.skip : j.load;
      const top = l.topWorld(new THREE.Vector3());
      T = top.clone();
      const safe = this._safeHeight(T, hook.saddle) + 1.5;
      const horiz = Math.hypot(hook.saddle.x - T.x, hook.saddle.z - T.z);
      wantY = horiz > 3 ? Math.max(safe, top.y + l.rig.sv + 0.4) : top.y + Math.max(0.35, l.rig.sv - 0.12);
      return this._drive(out, T, wantY, hook.saddle, horiz > 3 ? 1 : 0.5);
    }
    if (ph === 'slinging' || ph === 'slingSkip' || ph === 'unhooking' || ph === 'unhookSkip' || ph === 'filling' || ph === 'climbing' || ph === 'lowering' || ph === 'lowerDone' || ph === 'waitDelivery') {
      return this._hold(out);
    }
    if (ph === 'takeWeight') {
      out.hoist = 0.35;
      this._centre(out, load ? load.center : hook.saddle);
      return out;
    }
    if (ph === 'landed') {
      crane.precision = false;
      out.hoist = hook.slingSlack ? 0 : -0.4;
      return out;
    }
    if (ph === 'returnSkip' || ph === 'toTruck' || ph === 'travel' || ph === 'landing' || ph === 'toPour' || ph === 'pouring') {
      if (!T || !load) return this._hold(out);
      const P = hook.mode === 'suspended' ? hook.X : load.center;
      const horiz = Math.hypot(P.x - T.x, P.z - T.z);
      const bottom = P.y - load.dims.h / 2;
      const tY = st.targetY != null ? st.targetY : T.y;
      let goal;
      if (ph === 'toPour' || ph === 'pouring') goal = horiz > 3 ? Math.max(this._safeHeight(T, P) + 1.5, tY + 3) : tY + 1.0;
      else {
        const tol = (j.dest && j.dest.tol) || 0.9;
        goal = horiz > 2.5 ? Math.max(this._safeHeight(T, P) + 1.5, tY + 3) : horiz < tol * 0.6 ? tY - 0.25 : tY + clamp((horiz - tol * 0.5) * 2.2, 0, 1.4);
      }
      if (hook.mode === 'resting' && (ph === 'toTruck' || ph === 'returnSkip')) { out.hoist = (ph === 'returnSkip' && horiz < 1.5) ? -0.25 : horiz > 1.6 ? 0.5 : 0; return out; }
      if (hook.mode === 'resting' && (ph === 'travel' || ph === 'landing' || ph === 'toPour')) { out.hoist = 0.5; return out; }
      const curY = bottom;
      return this._drive(out, T, goal, P, horiz > 4 ? 1 : 0.45, curY);
    }
    return this._hold(out);
  }

  _safeHeight(p, from = null) {
    // highest obstacle near the straight path from `from` to `p`
    const w = this.g.world, ign = this.g.hook.load;
    let y = 1;
    const a = from || p;
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const x = a.x + (p.x - a.x) * t, z = a.z + (p.z - a.z) * t;
      for (const [dx, dz] of [[0, 0], [2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]]) {
        const top = w.topAt(x + dx, z + dz, 1e9, ign);
        if (top.hit && top.hit.tag !== 'mast') y = Math.max(y, top.y);
      }
    }
    return y + 1.5;
  }

  _drive(out, T, wantY, P, gain, curY = null) {
    const crane = this.g.crane, hook = this.g.hook;
    const thT = Math.atan2(-T.x, -T.z);
    const rT = clamp(Math.hypot(T.x, T.z), crane.rMin, crane.rMax);
    const dth = wrapAngle(thT - crane.slew);
    const arc = dth * rT;
    const dr = rT - crane.trolley;
    // sway control ("chase the hook"): drive the pivot toward where the hook/load actually is.
    // Commanding pivot velocity proportional to the swing displacement damps the pendulum.
    const piv = crane.pivotWorld(_pv);
    const swingPt = hook.mode === 'suspended' ? hook.X : hook.saddle;
    const ex = swingPt.x - piv.x, ez = swingPt.z - piv.z;
    const jx = -Math.sin(crane.slew), jz = -Math.cos(crane.slew);
    const rx = Math.cos(crane.slew), rz = -Math.sin(crane.slew);
    const eRad = ex * jx + ez * jz, eTan = ex * rx + ez * rz;
    const near = Math.abs(arc) < 4 && Math.abs(dr) < 4;
    // close to the mast a big slew angle is only a short arc: steer on an effective radius so it still turns
    const arcEff = dth * Math.max(rT, 12);
    let slewCmd = clamp(-arcEff * (near ? 0.22 : 0.09) * gain, -1, 1) + clamp(eTan * 0.3, -0.6, 0.6);
    let trolCmd = clamp(dr * (near ? 0.35 : 0.22) * gain, -1, 1) + clamp(eRad * 0.3, -0.6, 0.6);
    const cy = curY != null ? curY : P.y;
    const dy = wantY - cy;
    let hoist = clamp(dy * 0.35, -1, 1);
    // hold off descending while far away horizontally
    const horiz = Math.hypot(P.x - T.x, P.z - T.z);
    if (horiz > 3 && dy < 0) hoist *= 0.35;
    // climb first if below safe height
    if (dy > 2 && horiz > 3) { slewCmd *= 0.3; trolCmd *= 0.3; }
    out.slew = Math.abs(arc) < 0.08 ? 0 : slewCmd;
    out.trolley = Math.abs(dr) < 0.06 ? 0 : trolCmd;
    out.hoist = Math.abs(dy) < 0.08 ? 0 : hoist;
    crane.precision = horiz < 2.5 && Math.abs(dy) < 3;
    return out;
  }

  _centre(out, p) {
    const crane = this.g.crane;
    const thT = Math.atan2(-p.x, -p.z);
    const rT = Math.hypot(p.x, p.z);
    const arc = wrapAngle(thT - crane.slew) * rT;
    out.slew = clamp(-arc * 0.1, -0.4, 0.4);
    out.trolley = clamp((rT - crane.trolley) * 0.3, -0.4, 0.4);
  }

  _hold(out) { out.slew = 0; out.trolley = 0; out.hoist = 0; return out; }
  _park(out) { return this._hold(out); }
}
