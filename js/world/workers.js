// Site workers: instanced low-poly people with walk cycles, work poses and crane hand signals.
import * as THREE from 'three';
import { GeoBuilder } from '../core/geom.js';
import { clamp, lerp, wrapAngle, damp } from '../core/util.js';

const MAX = 48;
const VESTS = [0xff7a1a, 0xf2e600, 0xff7a1a, 0xd8f000, 0xff5a1a];
const HELMETS = { worker: 0xf2c418, slinger: 0xff7a1a, banksman: 0xff7a1a, supervisor: 0xf4f4f0, visitor: 0x2f6db5, engineer: 0x2e7d4f };
const SKINS = [0xf0c8a0, 0xe0b48f, 0xc68e64, 0x9c6a45, 0x70482c, 0xf5d5b8];
const JACKETS = [0x2b3442, 0x3b3f44, 0x24303e, 0xff7a1a, 0x4a4f55, 0x2e4a6b];

const _m = new THREE.Matrix4(), _r = new THREE.Matrix4(), _t = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();

function geoTorso() {
  const g = new GeoBuilder();
  g.box(0.42, 0.6, 0.25, 0, 0, 0, 0xffffff);
  g.box(0.44, 0.05, 0.27, 0, -0.12, 0, 0xd8dde0);
  g.box(0.44, 0.05, 0.27, 0, 0.05, 0, 0xd8dde0);
  g.box(0.06, 0.6, 0.27, -0.1, 0, 0, 0xe6e6e6);
  g.box(0.06, 0.6, 0.27, 0.1, 0, 0, 0xe6e6e6);
  g.box(0.08, 0.1, 0.04, 0.12, 0.18, 0.14, 0x222222); // radio clip
  return g.build();
}
function geoArm() {
  const g = new GeoBuilder();
  g.box(0.11, 0.6, 0.12, 0, -0.3, 0, 0xffffff);
  g.box(0.1, 0.1, 0.11, 0, -0.64, 0, 0xc9c9a0);
  return g.build();
}
function geoLeg() {
  const g = new GeoBuilder();
  g.box(0.16, 0.8, 0.17, 0, -0.4, 0, 0x2b3442);
  g.box(0.17, 0.12, 0.27, 0, -0.84, 0.04, 0x1a1a1a);
  return g.build();
}
function geoHead() {
  const g = new GeoBuilder();
  g.sphere(0.115, 0, 0, 0, 0xffffff, 8, 6, 1.1);
  return g.build();
}
function geoHelmet() {
  const g = new GeoBuilder();
  g.sphere(0.14, 0, 0, 0, 0xffffff, 10, 5, 0.8, true);
  g.cyl(0.17, 0.17, 0.02, 0, 0.0, 0.03, 0xffffff, 12);
  return g.build();
}

export class Workers {
  constructor(scene) {
    this.scene = scene;
    this.list = [];
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const mk = (geo, n) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.frustumCulled = false;
      m.castShadow = true;
      m.count = 0;
      scene.add(m);
      return m;
    };
    this.torso = mk(geoTorso(), MAX);
    this.head = mk(geoHead(), MAX);
    this.helmet = mk(geoHelmet(), MAX);
    this.arms = mk(geoArm(), MAX * 2);
    this.legs = mk(geoLeg(), MAX * 2);
    this.time = 0;
    this.idSeq = 1;
  }

  add({ pos, role = 'worker', y = 0, name = '' } = {}) {
    if (this.list.length >= MAX) return null;
    const i = this.list.length;
    const w = {
      id: this.idSeq++, idx: i, pos: pos.clone(), y, yaw: Math.random() * Math.PI * 2, role, name,
      target: null, targetY: y, speed: 1.3, state: 'idle', phase: Math.random() * 10, pose: 'idle', signal: null,
      lookAt: null, fleeT: 0, busy: false, home: pos.clone(), homeY: y, wanderT: 2 + Math.random() * 8, crouch: 0, armL: 0, armR: 0, spreadL: 0, spreadR: 0, legSwing: 0,
    };
    const helmet = HELMETS[role === 'deck' ? 'worker' : role] || HELMETS.worker;
    this.torso.setColorAt(i, _c.set(role === 'supervisor' ? 0xf2e600 : VESTS[w.id % VESTS.length]));
    this.helmet.setColorAt(i, _c.set(helmet));
    this.head.setColorAt(i, _c.set(SKINS[(w.id * 7) % SKINS.length]));
    const jacket = JACKETS[(w.id * 5) % JACKETS.length];
    this.arms.setColorAt(i * 2, _c.set(jacket));
    this.arms.setColorAt(i * 2 + 1, _c.set(jacket));
    this.legs.setColorAt(i * 2, _c.set(0xffffff));
    this.legs.setColorAt(i * 2 + 1, _c.set(0xffffff));
    for (const m of [this.torso, this.helmet, this.head, this.arms, this.legs]) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    this.list.push(w);
    this._counts();
    return w;
  }

  _counts() {
    const n = this.list.length;
    this.torso.count = n; this.head.count = n; this.helmet.count = n;
    this.arms.count = n * 2; this.legs.count = n * 2;
  }

  clear() {
    this.list = [];
    this._counts();
  }

  walkTo(w, pos, y = w.y, speed = 1.3) {
    w.target = pos.clone();
    w.targetY = y;
    w.speed = speed;
    w.state = 'walk';
  }

  teleport(w, pos, y) {
    w.pos.copy(pos);
    w.y = y;
    w.target = null;
    w.state = 'idle';
  }

  /** hazard: {x,z,bottom,radius} of a suspended load, or null */
  update(dt, hazard, hornT) {
    this.time += dt;
    const t = this.time;
    for (const w of this.list) {
      // evade loads overhead
      if (hazard && w.role !== 'receiver' && w.role !== 'slinger' && !w.busy) {
        const dx = w.pos.x - hazard.x, dz = w.pos.z - hazard.z;
        const d = Math.hypot(dx, dz);
        const above = hazard.bottom - (w.y + 1.8);
        if (d < hazard.radius + 2.5 && above < 14 && above > -1 && (w.fleeT <= 0)) {
          const nx = d > 0.01 ? dx / d : 1, nz = d > 0.01 ? dz / d : 0;
          w.fleeT = 4;
          this.walkTo(w, new THREE.Vector3(w.pos.x + nx * (hazard.radius + 6), 0, w.pos.z + nz * (hazard.radius + 6)), w.y, 2.6);
          w.state = 'flee';
        }
      }
      if (w.fleeT > 0) w.fleeT -= dt;
      // horn makes people look up
      if (hornT > 0 && !w.busy && w.state !== 'flee') w.lookUp = 2.5;
      if (w.lookUp > 0) w.lookUp -= dt;
      // movement
      let moving = false;
      if (w.target) {
        const dx = w.target.x - w.pos.x, dz = w.target.z - w.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.15) {
          w.target = null;
          if (w.state === 'walk' || w.state === 'flee') w.state = 'idle';
        } else {
          const step = Math.min(d, w.speed * dt);
          w.pos.x += (dx / d) * step; w.pos.z += (dz / d) * step;
          const ty = Math.atan2(dx, dz);
          w.yaw += wrapAngle(ty - w.yaw) * Math.min(1, dt * 8);
          moving = true;
        }
        w.y = damp(w.y, w.targetY, 6, dt);
      }
      if (!moving && w.lookAt) {
        const ty = Math.atan2(w.lookAt.x - w.pos.x, w.lookAt.z - w.pos.z);
        w.yaw += wrapAngle(ty - w.yaw) * Math.min(1, dt * 4);
      }
      // idle wandering for general workers
      if (!moving && !w.busy && (w.role === 'worker' || w.role === 'supervisor') && w.state === 'idle') {
        w.wanderT -= dt;
        if (w.wanderT <= 0) {
          w.wanderT = 6 + Math.random() * 14;
          const r = w.wanderR || 6;
          this.walkTo(w, new THREE.Vector3(w.home.x + (Math.random() - 0.5) * r * 2, 0, w.home.z + (Math.random() - 0.5) * r * 2), w.homeY, 1.1);
        }
      }
      // pose targets
      w.phase += dt * (moving ? w.speed * 5.2 : 1);
      let armL = 0, armR = 0, spL = 0.06, spR = 0.06, crouch = 0, legL = 0, legR = 0, lean = 0;
      if (moving) {
        const s = Math.sin(w.phase);
        legL = s * 0.55; legR = -s * 0.55;
        armL = -s * 0.45; armR = s * 0.45;
        if (w.state === 'flee') { armL *= 1.5; armR *= 1.5; lean = 0.2; }
      } else {
        const pose = w.pose;
        if (pose === 'work') { crouch = 0.32; armL = -1.1 + Math.sin(t * 6 + w.id) * 0.25; armR = -1.0 + Math.sin(t * 6 + w.id + 1.5) * 0.3; lean = 0.35; }
        else if (pose === 'rake') { armL = -0.9 + Math.sin(t * 2.2 + w.id) * 0.3; armR = -0.7 + Math.sin(t * 2.2 + w.id) * 0.3; lean = 0.25 + Math.sin(t * 2.2 + w.id) * 0.1; }
        else if (pose === 'guide') { armL = -2.6; armR = -2.4; spL = 0.25; spR = 0.25; lean = -0.05; }
        else if (pose === 'radio') { armR = -2.3; spR = -0.2; armL = 0; }
        else if (pose === 'signal') {
          const sg = w.signal;
          if (sg === 'hoist') { armR = -3.0 + Math.sin(t * 7) * 0.18; spR = 0.15 + Math.cos(t * 7) * 0.12; }
          else if (sg === 'lower') { armR = -0.5 + Math.sin(t * 7) * 0.18; spR = 0.4 + Math.cos(t * 7) * 0.12; }
          else if (sg === 'stop') { armR = 0; spR = 1.5; }
          else if (sg === 'estop') { spL = 1.5; spR = 1.5; armL = Math.sin(t * 8) * 0.25; armR = -Math.sin(t * 8) * 0.25; }
          else if (sg === 'left') { spL = 1.5; armR = -0.3; }
          else if (sg === 'right') { spR = 1.5; armL = -0.3; }
          else if (sg === 'in') { armL = -1.4 + Math.sin(t * 5) * 0.4; armR = -1.4 + Math.sin(t * 5) * 0.4; spL = 0.3; spR = 0.3; }
          else if (sg === 'out') { armL = -1.5; armR = -1.5; spL = 0.6 + Math.sin(t * 5) * 0.3; spR = 0.6 + Math.sin(t * 5) * 0.3; }
          else if (sg === 'slow') { armR = -1.5 + Math.sin(t * 9) * 0.15; spR = 0.1; }
          else { armR = -2.3; spR = -0.2; }
        } else if (w.lookUp > 0) { armR = -2.0; spR = -0.3; }
        else { armL = Math.sin(t * 0.7 + w.id) * 0.04; armR = -Math.sin(t * 0.7 + w.id) * 0.04; }
      }
      const k = Math.min(1, dt * 10);
      w.armL = lerp(w.armL, armL, k); w.armR = lerp(w.armR, armR, k);
      w.spreadL = lerp(w.spreadL, spL, k); w.spreadR = lerp(w.spreadR, spR, k);
      w.crouch = lerp(w.crouch, crouch, k);
      w.legL = lerp(w.legL || 0, legL, k * 1.5); w.legR = lerp(w.legR || 0, legR, k * 1.5);
      w.lean = lerp(w.lean || 0, lean, k);
      this._write(w);
    }
    for (const m of [this.torso, this.head, this.helmet, this.arms, this.legs]) m.instanceMatrix.needsUpdate = true;
  }

  _write(w) {
    const i = w.idx;
    const root = _r.compose(_p.set(w.pos.x, w.y, w.pos.z), _q.setFromAxisAngle(_s.set(0, 1, 0), w.yaw), _s.set(1, 1, 1));
    const hip = 0.92 - w.crouch;
    const lookUp = w.lookUp > 0 ? -0.5 : 0;
    // torso
    _e.set(w.lean, 0, 0);
    _t.compose(_p.set(0, hip + 0.3, 0), _q.setFromEuler(_e), _s.set(1, 1, 1));
    this.torso.setMatrixAt(i, _m.multiplyMatrices(root, _t));
    _e.set(w.lean * 0.6 + lookUp, 0, 0);
    _t.compose(_p.set(0, hip + 0.73, w.lean * 0.2), _q.setFromEuler(_e), _s.set(1, 1, 1));
    this.head.setMatrixAt(i, _m.multiplyMatrices(root, _t));
    _t.compose(_p.set(0, hip + 0.79, w.lean * 0.22 - 0.01), _q.setFromEuler(_e), _s.set(1, 1, 1));
    this.helmet.setMatrixAt(i, _m.multiplyMatrices(root, _t));
    // arms (pivot at shoulders)
    const sh = hip + 0.55;
    _e.set(w.armL, 0, -w.spreadL, 'XZY');
    _t.compose(_p.set(-0.27, sh, w.lean * 0.15), _q.setFromEuler(_e), _s.set(1, 1, 1));
    this.arms.setMatrixAt(i * 2, _m.multiplyMatrices(root, _t));
    _e.set(w.armR, 0, w.spreadR, 'XZY');
    _t.compose(_p.set(0.27, sh, w.lean * 0.15), _q.setFromEuler(_e), _s.set(1, 1, 1));
    this.arms.setMatrixAt(i * 2 + 1, _m.multiplyMatrices(root, _t));
    // legs (pivot at hips); crouch shortens
    const ls = clamp(hip / 0.92, 0.55, 1);
    _e.set(w.legL + w.crouch * 0.6, 0, 0, 'XYZ');
    _t.compose(_p.set(-0.1, hip, 0), _q.setFromEuler(_e), _s.set(1, ls, 1));
    this.legs.setMatrixAt(i * 2, _m.multiplyMatrices(root, _t));
    _e.set(w.legR + w.crouch * 0.6, 0, 0, 'XYZ');
    _t.compose(_p.set(0.1, hip, 0), _q.setFromEuler(_e), _s.set(1, ls, 1));
    this.legs.setMatrixAt(i * 2 + 1, _m.multiplyMatrices(root, _t));
  }

  dispose() {
    for (const m of [this.torso, this.head, this.helmet, this.arms, this.legs]) { this.scene.remove(m); m.geometry.dispose(); }
  }
}
