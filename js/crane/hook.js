// Hook physics (pendulum on an elastic rope with slack), hook block, rope falls and slings.
import * as THREE from 'three';
import { GeoBuilder, Materials, meshFrom } from '../core/geom.js';
import { clamp, G, wrapAngle, Emitter } from '../core/util.js';
import { softCircleTexture } from '../core/textures.js';

export const HOOK_MASS = 380;
const EA = 2.4e7;
const K_CAP = 3.0e5;
const ZETA = 0.3;
const RHO = 1.225;
const BLOCK_TOP = 1.62;

const _P = new THREE.Vector3(), _Pv = new THREE.Vector3(), _d = new THREE.Vector3(), _u = new THREE.Vector3();
const _F = new THREE.Vector3(), _rel = new THREE.Vector3(), _w = new THREE.Vector3(), _tmp = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m4 = new THREE.Matrix4();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const _vb = new THREE.Vector3(), _col = new THREE.Color();
const _ptsPool = Array.from({ length: 12 }, () => new THREE.Vector3()), _pts = [];
const _res = {};

function kRope(len) { return Math.min(EA / Math.max(len, 1), K_CAP); }

function buildHookBlock(colorMain) {
  const g = new GeoBuilder();
  const y0 = 0.92;
  // sheave housing
  g.box(0.62, 0.72, 0.86, 0, y0 + 0.36, 0, colorMain);
  // black chevrons on the side plates
  for (let i = 0; i < 3; i++) {
    for (const sx of [-1, 1]) g.box(0.012, 0.08, 0.62, sx * 0.316, y0 + 0.16 + i * 0.22, 0, 0x151515, 0, 0.6 * sx);
  }
  // sheaves visible at top
  for (const sz of [-0.28, 0.28]) g.cyl(0.24, 0.24, 0.5, 0, y0 + 0.62, sz, 0x2b2d30, 14, 0, Math.PI / 2);
  g.box(0.66, 0.06, 0.9, 0, y0 + 0.73, 0, 0x2b2d30);
  // weight block
  g.box(0.52, 0.34, 0.62, 0, y0 - 0.17, 0, 0x2b2d30);
  g.box(0.54, 0.05, 0.64, 0, y0 - 0.01, 0, colorMain);
  // swivel + shank
  g.cyl(0.1, 0.12, 0.12, 0, y0 - 0.4, 0, 0x55595e, 10);
  g.cyl(0.055, 0.055, 0.22, 0, y0 - 0.56, 0, 0x6b6f73, 8);
  // hook (curved)
  const hook = new THREE.TorusGeometry(0.14, 0.055, 6, 14, Math.PI * 1.45);
  const m = new THREE.Matrix4().makeRotationZ(-Math.PI * 0.73);
  m.setPosition(0.0, 0.16, 0);
  g.add(hook, m, 0xc22b20);
  g.box(0.1, 0.12, 0.1, 0.0, 0.34, 0, 0xc22b20);
  g.cyl(0.05, 0.03, 0.07, 0.13, 0.25, 0, 0xc22b20, 8);
  // safety latch
  g.box(0.02, 0.2, 0.06, 0.07, 0.25, 0, 0xf2c418, 0, 0, -0.45);
  return g;
}

export class Hook {
  constructor(scene, world, livery) {
    this.scene = scene;
    this.world = world;
    this.events = new Emitter();
    this.mode = 'free';
    this.gScale = 1; // gravity multiplier (cheat: moon gravity)
    this.X = new THREE.Vector3(0, 20, -15);
    this.V = new THREE.Vector3();
    this.saddle = new THREE.Vector3();
    this.u = new THREE.Vector3(0, 1, 0);
    this.load = null;
    this.T = 0;
    this.netKg = 0;
    this.stretch = 0;
    this.slack = false;
    this.slackTime = 0;
    this.slingsTaut = false;
    this.supportTime = 0;
    this.lastSupport = null;
    this.loadYaw = 0;
    this.loadYawVel = 0;
    this.guide = null;          // {yaw, k, steady}
    this.antiSway = 0;
    this.impactCooldown = new Map();
    this.time = 0;
    this.maxSway = 0;
    this.prevMinY = 0;
    this.lastVy = 0;
    this.groundY = 0;

    // ---- visuals
    this.block = meshFrom(buildHookBlock(livery.accent === 0xf2b51c ? 0xf2b51c : 0xf2b51c));
    this.block.castShadow = true;
    scene.add(this.block);

    const ropeGeo = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true);
    ropeGeo.translate(0, 0.5, 0);
    this.ropeMat = new THREE.MeshLambertMaterial({ color: 0x2a2a2a });
    this.ropes = [];
    for (let i = 0; i < 4; i++) {
      const r = new THREE.Mesh(ropeGeo, this.ropeMat);
      r.castShadow = false;
      r.frustumCulled = false;
      scene.add(r);
      this.ropes.push(r);
    }
    // chain links
    const link = new THREE.TorusGeometry(0.034, 0.012, 4, 8);
    link.scale(1, 1.5, 1);
    this.linkMesh = new THREE.InstancedMesh(link, new THREE.MeshLambertMaterial({ color: 0x3c3a36 }), 420);
    this.linkMesh.frustumCulled = false;
    this.linkMesh.castShadow = false;
    this.linkMesh.count = 0;
    scene.add(this.linkMesh);
    // strap / wire segments + chain core lines
    const seg = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true);
    seg.translate(0, 0.5, 0);
    this.segMesh = new THREE.InstancedMesh(seg, new THREE.MeshLambertMaterial({ color: 0xffffff }), 64);
    this.segMesh.frustumCulled = false;
    this.segMesh.count = 0;
    this.segMesh.castShadow = false;
    scene.add(this.segMesh);
    // master link + leg hooks
    const ml = new THREE.TorusGeometry(0.075, 0.02, 6, 12);
    ml.scale(1, 1.55, 1);
    this.master = new THREE.Mesh(ml, new THREE.MeshLambertMaterial({ color: 0x3c3a36 }));
    this.master.visible = false;
    scene.add(this.master);
    const lh = new GeoBuilder();
    lh.box(0.06, 0.12, 0.03, 0, 0.0, 0, 0xc8a21c);
    lh.add(new THREE.TorusGeometry(0.04, 0.014, 4, 8, Math.PI * 1.3), new THREE.Matrix4().makeRotationZ(Math.PI * 0.85).setPosition(0, -0.08, 0), 0xc8a21c);
    this.legHooks = new THREE.InstancedMesh(lh.build(), Materials.vc, 8);
    this.legHooks.frustumCulled = false;
    this.legHooks.count = 0;
    scene.add(this.legHooks);

    // drop marker (vertical projection of hook / load on the surface below)
    this.dropMarker = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: softCircleTexture(), transparent: true, depthWrite: false, opacity: 0.55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, color: 0x000000 }));
    this.dropMarker.rotation.x = -Math.PI / 2;
    this.dropMarker.renderOrder = 2;
    scene.add(this.dropMarker);
    // laser cross (upgrade)
    const lg = new THREE.Group();
    const lm = new THREE.MeshBasicMaterial({ color: 0xff2020, transparent: true, opacity: 0.9, depthWrite: false, fog: false });
    const l1 = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.05), lm);
    const l2 = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.9), lm);
    lg.add(l1, l2);
    lg.rotation.x = -Math.PI / 2;
    lg.visible = false;
    this.laser = lg;
    scene.add(lg);
    this.laserEnabled = false;
    this.markerEnabled = true;
  }

  get hasLoad() { return !!this.load; }

  reset(crane) {
    crane.pivotWorld(_P);
    this.mode = 'free';
    this.load = null;
    this.X.set(_P.x, _P.y - crane.rope, _P.z);
    this.V.set(0, 0, 0);
    this.saddle.copy(this.X);
  }

  /** Called by job system once the slingers have hooked a resting load on. */
  attach(load) {
    // slingers pick chains long enough to reach the hook where it hangs
    const rig = load.rig;
    if (rig._sv0 === undefined) { rig._sv0 = rig.sv; rig._len0 = rig.legLen; }
    const dd = this.X.distanceTo(load.topWorld(_tmp));
    if (dd > rig.sv - 0.05 && dd < rig._sv0 + 1.2) {
      const rho2 = Math.max(0, (rig._len0 || 0) * (rig._len0 || 0) - rig._sv0 * rig._sv0);
      rig.sv = dd + 0.06;
      rig.legLen = Math.sqrt(rig.sv * rig.sv + rho2);
      rig.dcm = rig.topLocal.y + rig.sv;
    }
    this.load = load;
    this.mode = 'resting';
    this.loadYaw = load.yaw;
    this.loadYawVel = 0;
    this.slingsTaut = false;
    load.attached = true;
  }

  /** Unhook (load stays where it is). */
  detach() {
    if (!this.load) return null;
    const l = this.load;
    const rig = l.rig;
    if (rig._sv0 !== undefined) { rig.sv = rig._sv0; rig.legLen = rig._len0; rig.dcm = rig.topLocal.y + rig.sv; }
    l.attached = false;
    if (this.mode === 'suspended') this._toResting(null, true);
    this.load = null;
    this.mode = 'free';
    return l;
  }

  /** Total suspended mass (kg). */
  get mass() { return HOOK_MASS + (this.mode === 'suspended' && this.load ? this.load.mass : 0); }

  step(h, crane, wind, sim) {
    this.time += h;
    crane.pivotWorld(_P);
    crane.pivotVelocity(_Pv);
    if (this.mode === 'suspended') this._stepSuspended(h, crane, wind);
    else this._stepHook(h, crane, wind);
    // measured (tared) load for the LMI, smoothed like a real load cell
    const net = Math.max(0, this.T / G - HOOK_MASS);
    this.netKg += (net - this.netKg) * Math.min(1, h * 6);
    // sway angle (deg) of rope from vertical
    const sway = Math.acos(clamp(this.u.y, -1, 1)) * 57.3;
    this.sway = sway;
    if (this.mode === 'suspended') this.maxSway = Math.max(this.maxSway, sway);
  }

  _drag(area, cd, wind, out) {
    wind(this.X, _w);
    _rel.subVectors(_w, this.V);
    const sp = _rel.length();
    return out.copy(_rel).multiplyScalar(0.5 * RHO * cd * area * sp);
  }

  _stepHook(h, crane, wind) {
    const m = HOOK_MASS;
    const L = crane.rope;
    _d.subVectors(_P, this.X);
    const dist = _d.length();
    _u.copy(_d).divideScalar(Math.max(dist, 1e-4));
    const k = kRope(L);
    const c = 2 * ZETA * Math.sqrt(k * m);
    let stretch = dist - L;
    _rel.subVectors(this.V, _Pv);
    const rate = -_rel.dot(_u);
    let T = stretch > 0 ? Math.max(0, k * stretch + c * rate) : 0;
    _F.set(0, -m * G * this.gScale, 0).addScaledVector(_u, T);
    this._drag(0.35, 1.1, wind, _tmp);
    _F.add(_tmp);
    this.V.addScaledVector(_F, h / m);
    // light damping of swing relative to the pivot (air + reeving friction)
    const damp = 0.015 + this.antiSway * 0.6 + (this.guide && this.guide.steady ? 0.9 : 0);
    _rel.subVectors(this.V, _Pv);
    const vy0 = this.V.y;
    this.V.addScaledVector(_rel, -Math.min(1, damp * h));
    this.V.y = vy0;
    this.X.addScaledVector(this.V, h);

    this.slingsTaut = false;
    this.slingSlack = false;
    if (this.mode === 'resting' && this.load) {
      const top = this.load.topWorld(_tmp);
      const sv = this.load.rig.sv;
      const dd = this.X.distanceTo(top);
      this.slingSlack = dd < sv - Math.min(0.12, sv * 0.5) || (sv < 0.2 && this.stretch < -0.04);
      if (dd >= sv - 0.002) {
        // slings at full length: pinned on the line toward the pivot only while the rope pulls
        _d.subVectors(_P, top).normalize();
        _w.copy(top).addScaledVector(_d, sv);
        const dist2 = _P.distanceTo(_w);
        const stretch2 = dist2 - L;
        if (stretch2 > 0) {
          this.X.copy(_w);
          this.V.set(0, 0, 0);
          stretch = stretch2;
          T = kRope(L) * stretch2;
          this.slingsTaut = true;
          _u.copy(_d);
          if (T >= (m + this.load.mass) * G * this.gScale) {
            this._liftOff(crane);
            return;
          }
        } else {
          // rope slack: keep the hook within sling reach but let it fall freely
          _rel.subVectors(this.X, top);
          const len = _rel.length();
          if (len > sv - 0.004) {
            _rel.multiplyScalar(1 / len);
            this.X.copy(top).addScaledVector(_rel, sv - 0.004);
            const out = this.V.dot(_rel);
            if (out > 0) this.V.addScaledVector(_rel, -out);
          }
          T = 0;
        }
      }
    }
    // collisions for the hook block
    if (!this.slingsTaut) {
      const cy = this.X.y + 0.75;
      const r = this.world.resolve(this.X.x, cy, this.X.z, 0.38, 0.95, 0.46, this.prevMinY, null, _res);
      this.prevMinY = cy - 0.95 + r.py;
      if (r.px || r.py || r.pz) {
        const vn = r.side ? Math.abs(r.nx ? this.V.x : this.V.z) : Math.abs(this.V.y);
        this.X.x += r.px; this.X.y += r.py; this.X.z += r.pz;
        if (r.supported && this.V.y < 0) { this.V.y = 0; this.V.x *= 0.9; this.V.z *= 0.9; }
        if (r.top && this.V.y > 0) this.V.y = 0;
        if (r.nx) this.V.x *= -0.15;
        if (r.nz) this.V.z *= -0.15;
        if (vn > 0.6) this._impact(vn, r.hit, 'hook');
      }
    } else {
      this.prevMinY = this.X.y - 0.2;
    }
    this.T = T;
    this.stretch = stretch;
    this.slack = stretch < -0.05;
    this.slackTime = this.slack ? this.slackTime + h : 0;
    this.u.copy(_u);
    this.saddle.copy(this.X);
  }

  _liftOff(crane) {
    const load = this.load;
    this.mode = 'suspended';
    const top = load.topWorld(_tmp);
    const offset = Math.hypot(_P.x - top.x, _P.z - top.z);
    this.X.copy(load.center);
    this.V.set(0, 0, 0);
    this.loadYaw = load.yaw;
    this.loadYawVel = 0;
    this.supportTime = 0;
    this.maxSway = 0;
    this.prevMinY = load.center.y - load.dims.h / 2;
    load.liftFromWorld(this.world);
    this.events.emit('liftoff', { load, offset });
  }

  _stepSuspended(h, crane, wind) {
    const load = this.load;
    const M = HOOK_MASS + load.mass;
    const dcm = load.rig.dcm;
    const Lam = crane.rope + dcm;
    _d.subVectors(_P, this.X);
    const dist = _d.length();
    _u.copy(_d).divideScalar(Math.max(dist, 1e-4));
    const k = kRope(crane.rope);
    const c = 2 * ZETA * Math.sqrt(k * M);
    const stretch = dist - Lam;
    _rel.subVectors(this.V, _Pv);
    const rate = -_rel.dot(_u);
    const T = stretch > 0 ? Math.max(0, k * stretch + c * rate) : 0;
    _F.set(0, -M * G * this.gScale, 0).addScaledVector(_u, T);
    this._drag(load.windArea, load.cd, wind, _tmp);
    _F.add(_tmp);
    this.V.addScaledVector(_F, h / M);
    const damp = 0.012 + this.antiSway * 0.5 + (this.guide && this.guide.steady ? 1.2 : 0);
    _rel.subVectors(this.V, _Pv);
    const vy = this.V.y;
    this.V.addScaledVector(_rel, -Math.min(1, damp * h));
    this.V.y = vy;
    this.X.addScaledVector(this.V, h);

    // yaw dynamics (swivel hook): drift with wind, damped, crew guidance via tag lines
    const ws = wind(this.X, _w).length();
    const noise = (Math.sin(this.time * 0.7 + load.id) + Math.sin(this.time * 1.9 + load.id * 3)) * 0.004 * ws * load.yawSensitivity;
    let acc = noise - this.loadYawVel * 0.35;
    if (this.guide) {
      const e = wrapAngle(this.guide.yaw - this.loadYaw);
      acc += (e * 0.9 - this.loadYawVel * 1.8) * this.guide.k;
    }
    this.loadYawVel += acc * h;
    this.loadYaw += this.loadYawVel * h;

    // collisions with the load's (yaw-rotated) bounds
    const cs = Math.abs(Math.cos(this.loadYaw)), sn = Math.abs(Math.sin(this.loadYaw));
    const hx = (cs * load.dims.w + sn * load.dims.d) / 2;
    const hz = (sn * load.dims.w + cs * load.dims.d) / 2;
    const hy = load.dims.h / 2;
    const vBefore = _vb.copy(this.V);
    const r = this.world.resolve(this.X.x, this.X.y, this.X.z, hx, hy, hz, this.prevMinY, load, _res);
    if (r.px || r.py || r.pz) {
      this.X.x += r.px; this.X.y += r.py; this.X.z += r.pz;
      if (r.supported) {
        if (this.V.y < 0) { this.lastVy = -this.V.y; this.V.y = 0; }
        // friction while sitting on a surface
        this.V.x *= 1 - Math.min(1, 9 * h);
        this.V.z *= 1 - Math.min(1, 9 * h);
      }
      if (r.top && this.V.y > 0) this.V.y = 0;
      if (r.nx) this.V.x *= -0.1;
      if (r.nz) this.V.z *= -0.1;
      if (r.side) {
        const vn = Math.abs(r.nx ? vBefore.x : vBefore.z);
        if (vn > 0.25) this._impact(vn, r.hit, 'load');
        this.loadYawVel += (Math.random() - 0.5) * vn * 0.4;
      }
      if (r.supported && vBefore.y < -0.9) this._impact(-vBefore.y, r.supportHit, 'drop');
    }
    this.prevMinY = this.X.y - hy;
    this.supportTime = r.supported ? this.supportTime + h : 0;
    this.lastSupport = r.supported ? r.supportHit : this.lastSupport;
    this.T = T;
    this.stretch = stretch;
    this.slack = false;
    this.slackTime = 0;
    this.u.copy(_u);
    this.saddle.copy(this.X).addScaledVector(_u, dcm);
    // landing detection: the surface is carrying most of the weight
    if (this.supportTime > 0.12 && T < 0.62 * M * G * this.gScale && this.V.length() < 0.6) {
      this._toResting(r.supportHit, false);
    }
  }

  _toResting(support, forced) {
    const load = this.load;
    const vy = this.lastVy;
    load.center.copy(this.X);
    load.yaw = this.loadYaw;
    load.placeInWorld(this.world);
    this.mode = 'resting';
    const top = load.topWorld(_tmp);
    this.X.copy(this.saddle);
    if (this.X.distanceTo(top) > load.rig.sv) this.X.copy(top).addScaledVector(this.u, load.rig.sv);
    this.V.set(0, 0, 0);
    this.supportTime = 0;
    if (!forced) this.events.emit('landed', { load, vy, support });
    this.lastVy = 0;
  }

  _impact(speed, collider, kind) {
    const key = collider || 'ground';
    const last = this.impactCooldown.get(key) || -10;
    if (this.time - last < 0.6) return;
    this.impactCooldown.set(key, this.time);
    this.events.emit('impact', { speed, collider, kind, load: this.load, pos: this.X.clone() });
  }

  // ------------------------------------------------------------------ rendering
  render(crane, camPos) {
    crane.pivotWorld(_P);
    const jx = -Math.sin(crane.slew), jz = -Math.cos(crane.slew);
    // hook block orientation: up = rope dir, forward = jib dir
    _y.copy(this.u);
    _z.set(jx, 0, jz);
    _z.addScaledVector(_y, -_z.dot(_y)).normalize();
    _x.crossVectors(_y, _z).normalize();
    _m4.makeBasis(_x, _y, _z);
    this.block.quaternion.setFromRotationMatrix(_m4);
    this.block.position.copy(this.saddle);
    // rope falls
    const rx = Math.cos(crane.slew), rz = -Math.sin(crane.slew);
    let i = 0;
    for (const ox of [-0.18, 0.18]) for (const oz of [-0.28, 0.28]) {
      const a = _tmp.set(_P.x + rx * ox + jx * oz, _P.y, _P.z + rz * ox + jz * oz);
      const b = _d.set(ox, BLOCK_TOP - 0.08, oz).applyQuaternion(this.block.quaternion).add(this.saddle);
      const rope = this.ropes[i++];
      const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
      const len = Math.hypot(dx, dy, dz);
      const midDist = camPos ? Math.hypot((a.x + b.x) / 2 - camPos.x, (a.y + b.y) / 2 - camPos.y, (a.z + b.z) / 2 - camPos.z) : 20;
      const rad = clamp(midDist * 0.00085, 0.016, 0.045);
      rope.position.copy(b);
      rope.scale.set(rad, len, rad);
      rope.quaternion.setFromUnitVectors(UP, _u.set(dx / len, dy / len, dz / len));
    }
    // load transform
    const load = this.load;
    if (load) {
      if (this.mode === 'suspended') {
        _q.setFromUnitVectors(UP, this.u);
        _q2.setFromAxisAngle(UP, this.loadYaw);
        load.group.quaternion.multiplyQuaternions(_q, _q2);
        load.group.position.copy(this.X);
        load.center.copy(this.X);
        load.yaw = this.loadYaw;
        load.tiltQuat.copy(load.group.quaternion);
      }
      this._renderSlings(load, camPos);
    } else {
      this.linkMesh.count = 0;
      this.segMesh.count = 0;
      this.legHooks.count = 0;
      this.master.visible = false;
    }
    // drop marker + laser
    const src = load && this.mode === 'suspended' ? this.X : this.saddle;
    const bottom = load && this.mode === 'suspended' ? this.X.y - load.dims.h / 2 : this.saddle.y - 0.2;
    const top = this.world.topAt(src.x, src.z, bottom, load);
    this.groundY = top.y;
    const hAbove = bottom - top.y;
    const size = load ? Math.max(load.dims.w, load.dims.d) * 1.1 : 1.2;
    // fade in/out with height instead of switching at a threshold (which flickered while hovering at it)
    const fade = clamp((hAbove - 0.1) / 0.35, 0, 1) * clamp((90 - hAbove) / 10, 0, 1);
    const op = clamp(0.65 - hAbove * 0.008, 0.18, 0.65) * fade;
    this.dropMarker.visible = this.markerEnabled && op > 0.01;
    this.dropMarker.position.set(src.x, top.y + 0.03, src.z);
    this.dropMarker.scale.set(size, size, 1);
    this.dropMarker.material.opacity = op;
    this.laser.visible = this.laserEnabled && hAbove > 0.3;
    this.laser.position.set(this.saddle.x, (load ? this.world.topAt(this.saddle.x, this.saddle.z, bottom, load).y : top.y) + 0.05, this.saddle.z);
    this.laser.rotation.z = -crane.slew;
  }

  _renderSlings(load, camPos) {
    const rig = load.rig;
    const legs = rig.legs;
    const q = load.group.quaternion;
    const saddle = this.saddle;
    let links = 0, segs = 0, hooks = 0;
    const taut = this.mode === 'suspended' || this.slingsTaut;
    const camD = camPos ? camPos.distanceTo(saddle) : 20;
    const col = _col;
    // sag eases toward its target: right at the taut/slack boundary the physics can flip state from one
    // step to the next, and an instant sag made the chains flicker between straight and drooping
    const now = performance.now();
    const rdt = Math.min(0.1, Math.max(0, (now - (rig._sagT || now)) / 1000));
    rig._sagT = now;
    if (!rig._sag || rig._sag.length !== legs.length) rig._sag = legs.map(() => 0);
    let li = 0;
    if (rig.kind === 'none' || legs.length === 0) {
      this.master.visible = false;
    } else {
      this.master.visible = rig.kind === 'chain';
      if (this.master.visible) {
        this.master.position.copy(saddle).addScaledVector(this.u, -0.02);
        this.master.quaternion.copy(this.block.quaternion);
      }
      for (const lp of legs) {
        const end = _tmp.copy(lp).applyQuaternion(q).add(load.center);
        const start = _x.copy(saddle).addScaledVector(this.u, -0.1);
        const D = start.distanceTo(end);
        let want = 0;
        if (!taut && rig.legLen > D) want = Math.min(rig.legLen * 0.45, Math.sqrt((3 * D * (rig.legLen - D)) / 8) * 1.3);
        const k = li++;
        rig._sag[k] += (want - rig._sag[k]) * Math.min(1, rdt * 9);
        const sag = rig._sag[k];
        // sample curve
        const N = sag > 0.01 ? 8 : 1;
        const pts = _pts;
        pts.length = N + 1;
        for (let s = 0; s <= N; s++) {
          const t = s / N;
          const p = (pts[s] = _ptsPool[s]).lerpVectors(start, end, t);
          p.y -= sag * 4 * t * (1 - t);
        }
        if (rig.kind === 'chain') {
          // links along polyline
          let carry = 0, alt = 0;
          const pitch = 0.066;
          for (let s = 1; s < pts.length && links < 410; s++) {
            const a = pts[s - 1], b = pts[s];
            const segLen = a.distanceTo(b);
            const dir = _y.subVectors(b, a).divideScalar(segLen || 1);
            _q.setFromUnitVectors(UP, dir);
            let tpos = carry;
            while (tpos < segLen && links < 410) {
              const p = _z.copy(a).addScaledVector(dir, tpos);
              _q2.setFromAxisAngle(UP, (alt++ % 2) * Math.PI / 2);
              const qq = _q2.premultiply(_q);
              _m4.compose(p, qq, _w.set(1, 1, 1));
              this.linkMesh.setMatrixAt(links++, _m4);
              tpos += pitch;
            }
            carry = tpos - segLen;
          }
        }
        // core line / strap / wire segments
        const segColor = rig.kind === 'web' ? rig.color : rig.kind === 'wire' ? 0x6f7377 : 0x3c3a36;
        col.set(segColor);
        const baseR = rig.kind === 'web' ? 0.03 : rig.kind === 'wire' ? 0.012 : 0.011;
        const r = Math.max(baseR, (rig.kind === 'chain' ? camD * 0.0007 : camD * 0.0008));
        for (let s = 1; s < pts.length && segs < 62; s++) {
          const a = pts[s - 1], b = pts[s];
          const len = a.distanceTo(b);
          _q.setFromUnitVectors(UP, _y.subVectors(b, a).divideScalar(len || 1));
          _m4.compose(a, _q, _w.set(r, len, rig.kind === 'web' ? r * 0.35 : r));
          this.segMesh.setMatrixAt(segs, _m4);
          this.segMesh.setColorAt(segs, col);
          segs++;
        }
        if (rig.kind === 'chain' && hooks < 8) {
          const dir = _y.subVectors(end, pts[pts.length - 2]).normalize();
          _q.setFromUnitVectors(UP, dir.negate());
          _m4.compose(end, _q, _w.set(1, 1, 1));
          this.legHooks.setMatrixAt(hooks++, _m4);
        }
      }
    }
    this.linkMesh.count = links;
    this.linkMesh.instanceMatrix.needsUpdate = true;
    this.segMesh.count = segs;
    this.segMesh.instanceMatrix.needsUpdate = true;
    if (this.segMesh.instanceColor) this.segMesh.instanceColor.needsUpdate = true;
    this.legHooks.count = hooks;
    this.legHooks.instanceMatrix.needsUpdate = true;
  }

  setVisible(v) {
    this.block.visible = v;
    for (const r of this.ropes) r.visible = v;
  }
}
