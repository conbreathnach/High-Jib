// Seagulls: a loose flock circling the site that perches on the jib and scatters when you slew.
import * as THREE from 'three';
import { GeoBuilder } from '../core/geom.js';
import { clamp, wrapAngle, TAU } from '../core/util.js';
import { JB } from '../crane/crane.js';

const N = 11;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _v = new THREE.Vector3(), _e = new THREE.Euler();

function gullGeo() {
  const g = new GeoBuilder();
  g.box(0.09, 0.08, 0.36, 0, 0, 0, 0xf2f2ee);
  g.box(0.05, 0.05, 0.1, 0, 0.02, 0.21, 0xf2f2ee);
  g.box(0.03, 0.02, 0.06, 0, 0.015, 0.29, 0xf2b51c);
  // wings with dihedral, black tips
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  g.quad(V(0.04, 0, 0.08), V(0.38, 0.12, 0.0), V(0.38, 0.12, -0.1), V(0.04, 0, -0.08), 0xd9dcdf);
  g.quad(V(0.38, 0.12, 0.0), V(0.58, 0.16, -0.06), V(0.58, 0.16, -0.12), V(0.38, 0.12, -0.1), 0x2b2b2b);
  g.quad(V(-0.04, 0, -0.08), V(-0.38, 0.12, -0.1), V(-0.38, 0.12, 0.0), V(-0.04, 0, 0.08), 0xd9dcdf);
  g.quad(V(-0.38, 0.12, -0.1), V(-0.58, 0.16, -0.12), V(-0.58, 0.16, -0.06), V(-0.38, 0.12, 0.0), 0x2b2b2b);
  return g.build();
}

export class Birds {
  constructor(scene, crane) {
    this.scene = scene;
    this.crane = crane;
    this.mesh = new THREE.InstancedMesh(gullGeo(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), N);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.t = Math.random() * 100;
    this.birds = [];
    for (let i = 0; i < N; i++) {
      this.birds.push({
        p: new THREE.Vector3((Math.random() - 0.5) * 120, 30 + Math.random() * 40, (Math.random() - 0.5) * 120),
        v: new THREE.Vector3(), phase: Math.random() * TAU, state: 'fly', perch: null, timer: 20 + Math.random() * 80, yaw: 0,
        orbit: 35 + Math.random() * 45, h: 25 + Math.random() * 45, speed: 0.08 + Math.random() * 0.06, off: Math.random() * TAU,
      });
    }
  }

  _perchWorld(b, out) {
    const c = this.crane;
    return c.slewGroup.localToWorld(out.copy(b.perch));
  }

  update(dt, windDir = 0) {
    this.t += dt;
    const c = this.crane;
    const disturbed = Math.abs(c.slewVel) > 0.025 || Math.abs(c.trolleyVel) > 0.5;
    for (let i = 0; i < N; i++) {
      const b = this.birds[i];
      b.timer -= dt;
      let flap = 1;
      if (b.state === 'fly') {
        const a = this.t * b.speed + b.off;
        const tx = Math.cos(a) * b.orbit + Math.sin(this.t * 0.05 + i) * 10;
        const tz = Math.sin(a) * b.orbit + Math.cos(this.t * 0.04 + i) * 10;
        const ty = b.h + Math.sin(this.t * 0.3 + i) * 4;
        _v.set(tx - b.p.x, ty - b.p.y, tz - b.p.z);
        const d = _v.length();
        _v.multiplyScalar(Math.min(1, 8 / Math.max(d, 0.01)));
        b.v.lerp(_v, Math.min(1, dt * 0.8));
        if (b.timer <= 0 && !disturbed && Math.random() < 0.5) {
          b.state = 'land';
          const L = c.model.jib;
          const onJib = Math.random() < 0.75;
          b.perch = onJib ? new THREE.Vector3((Math.random() - 0.5) * 0.1, JB + c.model.jibH + 0.12, -(1 + L * (0.25 + Math.random() * 0.65))) : new THREE.Vector3(1.1, JB + 1.65, 1 + c.model.counterJib * (0.3 + Math.random() * 0.6));
        } else if (b.timer <= 0) b.timer = 10 + Math.random() * 30;
        flap = Math.sin(this.t * 9 + b.phase);
        if (b.v.y < -0.5) flap *= 0.2; // gliding down
      } else if (b.state === 'land') {
        const tp = this._perchWorld(b, _p);
        _v.subVectors(tp, b.p);
        const d = _v.length();
        if (d < 0.25) { b.state = 'perch'; b.timer = 40 + Math.random() * 160; b.v.set(0, 0, 0); }
        else { _v.multiplyScalar(Math.min(7, d * 1.2 + 1) / d); b.v.lerp(_v, Math.min(1, dt * 2.5)); }
        flap = Math.sin(this.t * (d < 4 ? 14 : 9) + b.phase);
        if (disturbed && d < 6) { b.state = 'fly'; b.timer = 20 + Math.random() * 40; }
      } else if (b.state === 'perch') {
        this._perchWorld(b, b.p);
        b.yaw = c.slew + (b.perch.z < 0 ? 0 : Math.PI) + Math.sin(this.t * 0.4 + i) * 0.4;
        flap = 0.85;
        if (disturbed || b.timer <= 0) {
          b.state = 'fly';
          b.timer = 30 + Math.random() * 90;
          b.v.set((Math.random() - 0.5) * 6, 3 + Math.random() * 2, (Math.random() - 0.5) * 6);
        }
      }
      if (b.state !== 'perch') {
        b.p.addScaledVector(b.v, dt);
        if (b.v.lengthSq() > 0.01) b.yaw = Math.atan2(b.v.x, b.v.z);
      }
      _e.set(b.state === 'perch' ? 0 : clamp(-b.v.y * 0.1, -0.5, 0.5), b.yaw, b.state === 'fly' ? Math.sin(this.t * 0.7 + i) * 0.3 : 0, 'YXZ');
      _q.setFromEuler(_e);
      const sc = b.state === 'perch' ? 0.35 : 1;
      _s.set(sc, flap * (b.state === 'perch' ? 1 : 1), 1);
      _m.compose(b.p, _q, _s);
      this.mesh.setMatrixAt(i, _m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); }
}
