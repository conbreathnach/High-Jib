// Tower crane: structure model + slew / trolley / hoist kinematics with ramps,
// limit switches and load-moment-indicator (LMI) cut-outs.
import * as THREE from 'three';
import { GeoBuilder, Materials, meshFrom, V } from '../core/geom.js';
import { clamp, lerp, easeInOut, approach } from '../core/util.js';
import { glowTexture, textTexture } from '../core/textures.js';
import { capacityAt } from './models.js';
import { buildCab } from './cab.js';

export const JB = 4.4; // jib bottom chord height above mast top
export const PIVOT_DROP = 0.78; // sheave bottom below jib chord
export const BASE_Y = 0.2;
export const ROPE_MIN = 2.5; // hook block can't come closer to the trolley than this
export const CW_DROP = 2.2; // counterweights hang this far below the jib chords
export const SHADOW_LAYER = 3; // shadow-only stand-in geometry (never drawn on screen)
export const CAB_LAYER = 2; // cab interior: drawn in its own pass with a close near plane

function rampVel(v, target, acc, dec, dt) {
  // accelerate toward target if |target| > |v| in same direction, otherwise decelerate
  const speedingUp = Math.sign(target) === Math.sign(v) && Math.abs(target) > Math.abs(v);
  const a = (speedingUp || v === 0) ? acc : dec;
  return approach(v, target, a * dt);
}

function buildMastSection(M, color) {
  const g = new GeoBuilder();
  const a = M.mastW / 2 - 0.08, H = M.sectionH;
  const steel = 0x3b3f44;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.barXYZ(sx * a, 0, sz * a, sx * a, H, sz * a, 0.16, color);
    g.box(0.26, 0.22, 0.26, sx * a, 0.11, sz * a, steel); // fishplate joint
  }
  const faces = [
    [V(-a, 0, a), V(a, 0, a)], [V(a, 0, a), V(a, 0, -a)], [V(a, 0, -a), V(-a, 0, -a)], [V(-a, 0, -a), V(-a, 0, a)],
  ];
  for (const [p0, p1] of faces) {
    g.bar(p0.clone().setY(0.3), p1.clone().setY(0.3), 0.08, color);
    g.bar(p0.clone().setY(0.3), p1.clone().setY(H / 2), 0.075, color);
    g.bar(p1.clone().setY(H / 2), p0.clone().setY(H - 0.1), 0.075, color);
    g.bar(p0.clone().setY(H / 2), p1.clone().setY(H / 2), 0.05, color);
  }
  // internal ladder
  const lz = a - 0.22;
  for (const lx of [-0.22, 0.22]) g.barXYZ(lx, 0, lz, lx, H, lz, 0.045, 0x8a8f94);
  for (let y = 0.15; y < H; y += 0.3) g.barXYZ(-0.22, y, lz, 0.22, y, lz, 0.03, 0x8a8f94);
  // ladder hoop guards
  for (let y = 1.2; y < H; y += 1.2) {
    g.barXYZ(-0.32, y, lz, -0.32, y, lz - 0.45, 0.03, 0x8a8f94);
    g.barXYZ(0.32, y, lz, 0.32, y, lz - 0.45, 0.03, 0x8a8f94);
    g.barXYZ(-0.32, y, lz - 0.45, 0.32, y, lz - 0.45, 0.03, 0x8a8f94);
  }
  return g.build();
}

export class Crane {
  constructor(scene, model, livery, opts = {}) {
    this.scene = scene;
    this.model = model;
    this.livery = livery;
    this.origin = new THREE.Vector3(0, 0, 0);
    this.sections = opts.sections || 9;
    this.maxSections = 60;
    this.slew = opts.slew ?? 0;
    this.slewVel = 0;
    this.trolley = opts.trolley ?? 18;
    this.trolleyVel = 0;
    this.rope = opts.rope ?? 20;
    this.hoistVel = 0;
    this.input = { slew: 0, trolley: 0, hoist: 0 };
    this.precision = false;
    this.estop = false;
    this.antiSway = false;
    this.windSlewTorque = 0;
    this.climb = null;
    this.climbOffset = 0;
    this.lmi = { load: 0, cap: model.maxLoad, ratio: 0, cut: false, warn: false, over: false };
    this.rMin = 3.8;
    this.rMax = model.jib - 1.2;
    this.ropeMin = ROPE_MIN;
    this.lightsOn = false;
    this._t = 0;
    this.build();
  }

  get mastTopY() { return BASE_Y + this.sections * this.model.sectionH + this.climbOffset; }
  get jibY() { return this.mastTopY + JB; }
  get pivotY() { return this.jibY - PIVOT_DROP; }
  get ropeMax() { return this.pivotY + 0.6; }
  /** Highest the hook can be raised with n mast sections. */
  hookMaxAt(n = this.sections) { return BASE_Y + n * this.model.sectionH + JB - PIVOT_DROP - this.ropeMin; }
  /** Lowest part of the slewing jib / counter-jib (the counterweights) with n mast sections. */
  slewClearAt(n = this.sections) { return BASE_Y + n * this.model.sectionH + JB - CW_DROP; }
  /** Height of the jib with n sections (for display). */
  jibYAt(n = this.sections) { return BASE_Y + n * this.model.sectionH + JB; }
  capacity(r = this.trolley) { return capacityAt(this.model, r); }

  pivotWorld(out) {
    const r = this.trolley, th = this.slew;
    return out.set(-r * Math.sin(th), this.pivotY, -r * Math.cos(th)).add(this.origin);
  }
  pivotVelocity(out) {
    const r = this.trolley, th = this.slew, dr = this.trolleyVel, dth = this.slewVel;
    const climbV = this.climb ? this.climb.vel : 0;
    return out.set(-dr * Math.sin(th) - r * Math.cos(th) * dth, climbV, -dr * Math.cos(th) + r * Math.sin(th) * dth);
  }
  jibDir(out) { return out.set(-Math.sin(this.slew), 0, -Math.cos(this.slew)); }
  rightDir(out) { return out.set(Math.cos(this.slew), 0, -Math.sin(this.slew)); }

  // ------------------------------------------------------------------ model
  build() {
    const M = this.model, L = this.livery;
    const col = L.main, steel = 0x3b3f44, grate = 0x5d6268, galv = 0x9aa0a5;
    this.root = new THREE.Group();
    this.root.name = 'crane';
    this.scene.add(this.root);

    // foundation + base
    const base = new GeoBuilder();
    base.box(7, 1.6, 7, 0, -0.6, 0, 0xa6a49d);
    base.box(7.2, 0.05, 7.2, 0, 0.21, 0, 0x8d8b85);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      base.box(0.6, 0.35, 0.6, sx * (M.mastW / 2 - 0.08), 0.35, sz * (M.mastW / 2 - 0.08), steel);
    }
    // power cabinet & cable drum at base
    base.box(1.1, 1.7, 0.6, 3.0, 1.05, 1.8, 0xc9cdd0);
    base.box(1.12, 0.1, 0.62, 3.0, 1.95, 1.8, 0x7d8287);
    base.cyl(0.55, 0.55, 0.5, 3.0, 0.75, -1.6, 0x2b2b2b, 14, Math.PI / 2);
    base.cyl(0.62, 0.62, 0.06, 3.0, 0.75, -1.33, 0xd33b2c, 14, Math.PI / 2);
    base.cyl(0.62, 0.62, 0.06, 3.0, 0.75, -1.87, 0xd33b2c, 14, Math.PI / 2);
    // access gate cage around mast base
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) base.box(0.06, 2.2, 0.06, sx * 2.0, 1.3, sz * 2.0, 0xd8d8d8);
    for (const y of [0.5, 1.4, 2.3]) {
      base.box(4.0, 0.05, 0.05, 0, y, 2.0, 0xd8d8d8); base.box(4.0, 0.05, 0.05, 0, y, -2.0, 0xd8d8d8);
      base.box(0.05, 0.05, 4.0, 2.0, y, 0, 0xd8d8d8); base.box(0.05, 0.05, 4.0, -2.0, y, 0, 0xd8d8d8);
    }
    this.baseMesh = meshFrom(base);
    this.root.add(this.baseMesh);

    // mast (instanced sections)
    const secGeo = buildMastSection(M, col);
    this.mast = new THREE.InstancedMesh(secGeo, Materials.vc, this.maxSections + 2);
    // the lattice is thinner than a shadow texel: chunky stand-ins cast its shadow instead (see
    // _buildShadowProxies); it doesn't receive shadows either, or the stand-ins would darken it
    this.mast.castShadow = false;
    this.mast.receiveShadow = false;
    this.mast.frustumCulled = false;
    this.root.add(this.mast);
    this._updateMast();

    // top group: climbs with the crane
    this.topGroup = new THREE.Group();
    this.root.add(this.topGroup);
    const top = new GeoBuilder();
    top.box(M.mastW + 0.35, 0.3, M.mastW + 0.35, 0, 0.15, 0, steel);
    top.cyl(1.2, 1.2, 0.36, 0, 0.48, 0, 0x2c2f33, 24);
    this.topGroup.add(meshFrom(top));

    // climbing frame (only shown on climbing sites)
    this.climbFrame = this._buildClimbFrame(col);
    this.climbFrame.visible = false;
    this.topGroup.add(this.climbFrame);

    // slewing group
    this.slewGroup = new THREE.Group();
    this.topGroup.add(this.slewGroup);
    const s = new GeoBuilder();
    this._buildSlewingPart(s, col, steel, grate, galv);
    this._buildJib(s, col);
    this._buildCounterJib(s, col, steel, grate, galv);
    if (M.type === 'hammerhead') this._buildTowerHead(s, col);
    this.structure = meshFrom(s, Materials.vc, { cast: false, receive: false });
    this.slewGroup.add(this.structure);

    // winch drum (rotating)
    const cl = M.counterJib, zW = 1 + cl * 0.42;
    const dg = new GeoBuilder();
    dg.cyl(0.42, 0.42, 1.3, 0, 0, 0, 0x3d4247, 14, 0, Math.PI / 2);
    for (let i = 0; i < 7; i++) dg.cyl(0.435, 0.435, 0.05, -0.55 + i * 0.18, 0, 0, 0x6b6f73, 14, 0, Math.PI / 2);
    dg.box(1.25, 0.06, 0.06, 0, 0.42, 0, 0x8f949a);
    this.drum = meshFrom(dg);
    this.drum.position.set(0, JB + 1.05, zW);
    this.slewGroup.add(this.drum);

    // anemometer
    this.anemo = new THREE.Group();
    const ag = new GeoBuilder();
    ag.box(0.2, 0.02, 0.02, 0.1, 0, 0, 0x222222);
    ag.box(0.02, 0.02, 0.2, 0, 0, 0.1, 0x222222);
    ag.box(0.2, 0.02, 0.02, -0.1, 0, 0, 0x222222);
    ag.sphere(0.045, 0.2, 0, 0, 0x222222, 6, 4);
    ag.sphere(0.045, -0.2, 0, 0, 0x222222, 6, 4);
    ag.sphere(0.045, 0, 0, 0.2, 0x222222, 6, 4);
    this.anemo.add(meshFrom(ag, Materials.vc, { cast: false }));
    const topY = M.type === 'hammerhead' ? JB + M.jibH + 9.2 : JB + M.jibH + 1.3;
    this.anemo.position.set(M.type === 'hammerhead' ? 0.3 : 0.7, topY, M.type === 'hammerhead' ? 0 : 0.9);
    this.slewGroup.add(this.anemo);

    // trolley
    this.trolleyGroup = new THREE.Group();
    this.trolleyGroup.position.set(0, JB, -this.trolley);
    this.slewGroup.add(this.trolleyGroup);
    this.trolleyGroup.add(meshFrom(this._buildTrolley(col)));

    // jib-side ropes (hoist + trolley drive)
    const ropeMat = new THREE.MeshLambertMaterial({ color: 0x2b2b2b });
    const ropeGeo = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true);
    ropeGeo.translate(0, 0.5, 0);
    this.jibRopes = [];
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(ropeGeo, ropeMat);
      m.castShadow = false;
      this.slewGroup.add(m);
      this.jibRopes.push(m);
    }

    // cab
    this.cab = buildCab(this.livery);
    this.cab.group.position.set(M.mastW / 2 + 0.95, JB - 2.55, -1.25);
    this.slewGroup.add(this.cab.group);

    // lights
    this._buildLights();
    this._buildShadowProxies();

    // crane name board
    const board = textTexture([{ text: M.name.split(' ').slice(0, 2).join(' '), font: 'bold 64px Arial', color: '#fff' }], { w: 512, h: 128, bg: '#1d2228', accent: '#' + new THREE.Color(L.main).getHexString() });
    const bm = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 1.35), new THREE.MeshLambertMaterial({ map: board }));
    bm.position.set(1.12, JB + 1.4, 1 + M.counterJib * 0.6);
    bm.rotation.y = Math.PI / 2;
    this.slewGroup.add(bm);
    const bm2 = bm.clone();
    bm2.position.x = -1.12;
    bm2.rotation.y = -Math.PI / 2;
    this.slewGroup.add(bm2);

    this._buildLoadBoards();
    // solid parts cast and receive; the lattice and its stand-ins were set up explicitly
    const own = new Set([this.mast, this.structure, this.mastShadow, this.slewShadow]);
    this.climbFrame.traverse((o) => own.add(o));
    this.root.traverse((o) => { if (o.isMesh && o.material === Materials.vc && !own.has(o)) { o.castShadow = true; o.receiveShadow = true; } });
    this.cab.group.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
    this.updateVisuals(0);
  }

  _buildSlewingPart(s, col, steel, grate, galv) {
    const M = this.model, W = M.mastW, a = W / 2 - 0.08;
    s.box(2.7, 0.45, 2.7, 0, 0.88, 0, col);
    s.box(2.75, 0.06, 2.75, 0, 1.13, 0, steel);
    // slew motors
    for (const sx of [-1, 1]) {
      s.cyl(0.17, 0.17, 0.8, sx * 0.95, 1.55, -0.95, 0x55595e, 10);
      s.cyl(0.2, 0.2, 0.18, sx * 0.95, 2.0, -0.95, 0xc53a2c, 10);
    }
    // slewing section lattice (cab support)
    const y0 = 1.15, y1 = JB;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) s.barXYZ(sx * a, y0, sz * a, sx * a, y1 + 0.1, sz * a, 0.18, col);
    for (const [ax, az, bx, bz] of [[-a, a, a, a], [a, a, a, -a], [a, -a, -a, -a], [-a, -a, -a, a]]) {
      s.barXYZ(ax, y0 + 0.2, az, bx, y1 - 0.2, bz, 0.09, col);
      s.barXYZ(ax, y1 - 0.1, az, bx, y1 - 0.1, bz, 0.1, col);
    }
    // top platform with grating + handrails
    s.box(3.6, 0.06, 3.4, 0, y1 - 0.25, 0.1, grate);
    for (const [x, z, w, d] of [[0, 1.8, 3.6, 0.05], [-1.8, 0.1, 0.05, 3.4], [1.8, 0.6, 0.05, 2.4]]) {
      s.box(w, 0.05, d, x, y1 + 0.85, z, col);
      s.box(w, 0.05, d, x, y1 + 0.35, z, col);
    }
    for (const [x, z] of [[-1.8, 1.8], [1.8, 1.8], [-1.8, -1.6], [0, 1.8], [-1.8, 0.1], [1.8, 0.6]]) s.box(0.05, 1.1, 0.05, x, y1 + 0.3, z, col);
    // cab support brackets
    const cx = W / 2 + 0.95;
    s.box(2.2, 0.16, 0.16, cx - 0.9, JB - 0.05, -0.6, steel);
    s.box(2.2, 0.16, 0.16, cx - 0.9, JB - 0.05, -2.0, steel);
    s.box(0.16, 0.16, 1.6, cx + 0.2, JB - 0.05, -1.3, steel);
    // walkway to cab door
    s.box(1.2, 0.05, 1.4, cx, JB - 2.62, 0.4, grate);
    s.box(0.05, 1.0, 0.05, cx + 0.6, JB - 2.1, 1.1, col);
    s.box(0.05, 0.05, 1.4, cx + 0.6, JB - 1.6, 0.4, col);
    // ladder from slewing platform down to cab walkway
    for (const lx of [cx - 0.2, cx + 0.2]) s.barXYZ(lx, JB - 2.6, 1.15, lx, y0 + 0.3, 1.15, 0.04, galv);
  }

  _buildJib(s, col) {
    const M = this.model, Ln = M.jib, x = M.jibW / 2, H = M.jibH;
    const y0 = JB, y1 = JB + H, z0 = -1.0, z1 = -(1.0 + Ln);
    s.barXYZ(-x, y0, z0, -x, y0, z1, 0.17, col, 0.22);
    s.barXYZ(x, y0, z0, x, y0, z1, 0.17, col, 0.22);
    s.barXYZ(0, y1, z0, 0, y1, z1 + 1.6, 0.16, col);
    // rail flanges (darker)
    s.barXYZ(-x, y0 + 0.12, z0, -x, y0 + 0.12, z1, 0.22, 0x8b6c12, 0.03);
    s.barXYZ(x, y0 + 0.12, z0, x, y0 + 0.12, z1, 0.22, 0x8b6c12, 0.03);
    const n = Math.round(Ln / 2.5), p = Ln / n;
    for (let i = 0; i < n; i++) {
      const za = z0 - i * p, zm = za - p / 2, zb = za - p;
      const topOK = zm > z1 + 1.6;
      const yt = topOK ? y1 : lerp(y0, y1, 0.4);
      s.barXYZ(-x, y0, za, 0, yt, zm, 0.085, col);
      s.barXYZ(0, yt, zm, -x, y0, zb, 0.085, col);
      s.barXYZ(x, y0, za, 0, yt, zm, 0.085, col);
      s.barXYZ(0, yt, zm, x, y0, zb, 0.085, col);
      s.barXYZ(-x, y0 - 0.05, za, x, y0 - 0.05, za, 0.08, col);
      if (i % 2 === 0) s.barXYZ(-x, y0 - 0.05, za, x, y0 - 0.05, zb, 0.06, col);
      else s.barXYZ(x, y0 - 0.05, za, -x, y0 - 0.05, zb, 0.06, col);
      // section joints every 4 panels
      if (i % 4 === 0 && i > 0) {
        s.box(0.32, 0.32, 0.25, -x, y0, za, 0x3b3f44);
        s.box(0.32, 0.32, 0.25, x, y0, za, 0x3b3f44);
        s.box(0.3, 0.3, 0.25, 0, y1, za, 0x3b3f44);
      }
    }
    // jib head
    s.barXYZ(-x, y0, z1, x, y0, z1, 0.14, col);
    s.barXYZ(-x, y0, z1, 0, lerp(y0, y1, 0.4), z1 + 0.6, 0.1, col);
    s.barXYZ(x, y0, z1, 0, lerp(y0, y1, 0.4), z1 + 0.6, 0.1, col);
    s.box(0.5, 0.5, 0.4, 0, y0 + 0.35, z1 + 0.25, 0x3b3f44);
    // jib-root sheave block
    s.cyl(0.3, 0.3, 0.12, 0, y1 - 0.15, z0 - 0.3, 0x3b3f44, 12, 0, Math.PI / 2);
    // floodlight housings along the jib
    for (const zf of [-14, -30]) {
      s.box(0.5, 0.25, 0.35, x + 0.25, y0 - 0.2, zf, 0x2b2b2b);
      s.box(0.42, 0.04, 0.28, x + 0.25, y0 - 0.34, zf, 0xe8edf0);
    }
    // trolley drive end stops
    s.box(0.25, 0.3, 0.3, -x, y0 + 0.2, z1 + 1.0, 0xc7362b);
    s.box(0.25, 0.3, 0.3, x, y0 + 0.2, z1 + 1.0, 0xc7362b);
  }

  _buildCounterJib(s, col, steel, grate, galv) {
    const M = this.model, CL = M.counterJib;
    const z0 = 1.0, z1 = 1.0 + CL, zm = (z0 + z1) / 2;
    for (const sx of [-1, 1]) {
      s.box(0.24, 0.55, CL, sx * 0.98, JB + 0.25, zm, col);
      s.box(0.05, 0.05, CL, sx * 1.1, JB + 1.6, zm, col);
      s.box(0.05, 0.05, CL, sx * 1.1, JB + 1.05, zm, col);
      for (let z = z0; z <= z1 + 0.01; z += 2) s.box(0.05, 1.1, 0.05, sx * 1.1, JB + 1.05, z, col);
    }
    for (let z = z0 + 0.5; z < z1; z += 2) s.box(1.95, 0.16, 0.14, 0, JB + 0.08, z, col);
    s.box(1.95, 0.04, CL, 0, JB + 0.52, zm, grate);
    // back stays from slewing section to counter-jib (flat-top style tie)
    if (M.type !== 'hammerhead') {
      s.barXYZ(-0.9, JB + M.jibH, 0.6, -0.95, JB + 0.5, z0 + CL * 0.55, 0.1, col);
      s.barXYZ(0.9, JB + M.jibH, 0.6, 0.95, JB + 0.5, z0 + CL * 0.55, 0.1, col);
      s.barXYZ(-0.9, JB + M.jibH, -0.6, 0.9, JB + M.jibH, -0.6, 0.12, col);
      s.barXYZ(-0.9, JB + M.jibH, 0.6, 0.9, JB + M.jibH, 0.6, 0.12, col);
      s.barXYZ(-0.9, JB + M.jibH, -0.6, -0.9, JB + M.jibH, 0.6, 0.12, col);
      s.barXYZ(0.9, JB + M.jibH, -0.6, 0.9, JB + M.jibH, 0.6, 0.12, col);
      for (const sx of [-1, 1]) {
        s.barXYZ(sx * 0.9, JB, -0.6, sx * 0.9, JB + M.jibH, -0.6, 0.12, col);
        s.barXYZ(sx * 0.9, JB, 0.6, sx * 0.9, JB + M.jibH, 0.6, 0.12, col);
        s.barXYZ(sx * 0.9, JB, -0.6, sx * 0.9, JB + M.jibH, 0.6, 0.08, col);
      }
    }
    // counterweights
    const n = M.counterweights;
    for (let i = 0; i < n; i++) {
      const zc = z1 - 0.45 - i * 0.6;
      const shade = 0xa29f98 - (i % 2) * 0x080808;
      s.box(2.3, 2.7, 0.55, 0, JB - 0.75, zc, shade);
      s.box(2.32, 0.12, 0.57, 0, JB - 2.05, zc, 0x8a8780);
      s.box(0.2, 0.3, 0.6, -0.8, JB + 0.65, zc, steel);
      s.box(0.2, 0.3, 0.6, 0.8, JB + 0.65, zc, steel);
    }
    // winch assembly
    const zW = z0 + CL * 0.42;
    s.box(2.5, 0.16, 1.4, 0, JB + 0.6, zW, steel);
    for (const sx of [-1, 1]) s.cyl(0.56, 0.56, 0.06, sx * 0.68, JB + 1.05, zW, 0x55595e, 16, 0, Math.PI / 2);
    s.cyl(0.3, 0.3, 0.95, 1.3, JB + 1.05, zW, 0x2d5e8e, 12, 0, Math.PI / 2);
    s.box(0.12, 0.65, 0.65, 1.8, JB + 1.05, zW, 0x2d5e8e);
    s.box(0.42, 0.75, 0.62, -0.98, JB + 1.0, zW, 0x45494e);
    s.box(1.0, 0.5, 0.5, 0, JB + 0.88, zW + 0.95, 0x45494e);
    // trolley winch at jib root
    s.cyl(0.22, 0.22, 0.7, 0, JB + 0.35, -0.2, 0x3d4247, 10, 0, Math.PI / 2);
    // electrical cabinet + resistor bank
    const zE = z0 + CL * 0.2;
    s.box(1.5, 1.5, 0.7, 0, JB + 1.27, zE, 0xd6d9dc);
    s.box(1.52, 0.08, 0.72, 0, JB + 2.05, zE, 0x8f949a);
    s.box(0.04, 1.2, 0.3, 0.1, JB + 1.27, zE - 0.36, 0x8f949a);
    s.box(0.9, 0.6, 0.6, 0, JB + 0.85, zE + 1.4, 0x6b6f73);
  }

  _buildTowerHead(s, col) {
    const M = this.model;
    const apexY = JB + M.jibH + 8.8, base = JB + M.jibH;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) s.barXYZ(sx * 0.85, base, sz * 0.85, sx * 0.15, apexY, sz * 0.15, 0.16, col);
    for (let k = 1; k < 4; k++) {
      const y = lerp(base, apexY, k / 4), w = lerp(0.85, 0.15, k / 4);
      s.barXYZ(-w, y, -w, w, y, -w, 0.07, col); s.barXYZ(-w, y, w, w, y, w, 0.07, col);
      s.barXYZ(-w, y, -w, -w, y, w, 0.07, col); s.barXYZ(w, y, -w, w, y, w, 0.07, col);
    }
    s.box(0.6, 0.4, 0.6, 0, apexY + 0.1, 0, 0x3b3f44);
    // pendants (tie bars) to jib and counter-jib
    const zJ = -(1 + M.jib * 0.64), zJ2 = -(1 + M.jib * 0.3);
    s.barXYZ(0, apexY, -0.1, 0, JB + M.jibH, zJ, 0.09, 0x3b3f44);
    s.barXYZ(0, apexY, -0.1, 0, JB + M.jibH, zJ2, 0.09, 0x3b3f44);
    const zC = 1 + M.counterJib - 2.2;
    s.barXYZ(-0.15, apexY, 0.1, -0.95, JB + 0.5, zC, 0.09, 0x3b3f44);
    s.barXYZ(0.15, apexY, 0.1, 0.95, JB + 0.5, zC, 0.09, 0x3b3f44);
    // cat ladder
    s.barXYZ(0.5, base, 0.87, 0.12, apexY - 0.3, 0.18, 0.04, 0x9aa0a5);
  }

  _buildTrolley(col) {
    const M = this.model, x = M.jibW / 2;
    const g = new GeoBuilder();
    for (const sx of [-1, 1]) {
      g.box(0.1, 0.8, 2.3, sx * (x + 0.17), -0.18, 0, col);
      for (const sz of [-0.8, 0.8]) g.cyl(0.13, 0.13, 0.12, sx * x, 0.28, sz, 0x2c2c2c, 10, 0, Math.PI / 2);
      g.box(0.36, 0.08, 2.3, sx * (x + 0.02), 0.42, 0, col);
    }
    for (const z of [-0.95, 0.95]) g.box(M.jibW + 0.45, 0.16, 0.18, 0, -0.5, z, col);
    g.box(M.jibW + 0.45, 0.1, 0.16, 0, -0.5, 0, 0x3b3f44);
    for (const sx of [-0.2, 0.2]) for (const sz of [-0.3, 0.3]) g.cyl(0.23, 0.23, 0.09, sx, -0.55, sz, 0x2f3236, 12, 0, 0, false, 0);
    // sheave guards
    g.box(0.75, 0.32, 0.12, 0, -0.55, -0.3, 0x45494e);
    g.box(0.75, 0.32, 0.12, 0, -0.55, 0.3, 0x45494e);
    // maintenance basket
    const bx = x + 0.75;
    g.box(0.9, 0.05, 1.6, bx, -1.9, 0, 0x5d6268);
    for (const sz of [-0.8, 0.8]) for (const ox of [-0.45, 0.45]) g.barXYZ(bx + ox, -1.9, sz, bx + ox, -0.45, sz, 0.05, col);
    for (const y of [-1.45, -0.95]) {
      g.box(0.05, 0.05, 1.6, bx + 0.45, y, 0, col); g.box(0.9, 0.05, 0.05, bx, y, 0.8, col); g.box(0.9, 0.05, 0.05, bx, y, -0.8, col);
    }
    g.box(0.08, 0.08, 0.9, x + 0.25, -0.4, 0, col);
    // red/white end marker
    g.box(0.3, 0.3, 0.05, x + 0.3, -0.15, -1.18, 0xd33b2c);
    return g;
  }

  _buildClimbFrame(col) {
    const M = this.model, w = M.mastW / 2 + 0.55, H = 10.2;
    this.climbFrameH = H;
    const g = new GeoBuilder();
    const c = 0x3a6fb0;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.barXYZ(sx * w, -H, sz * w, sx * w, -0.2, sz * w, 0.2, c);
    for (const y of [-H + 0.2, -H / 2, -0.4]) {
      g.box(2 * w, 0.18, 0.18, 0, y, w, c); g.box(2 * w, 0.18, 0.18, 0, y, -w, c);
      g.box(0.18, 0.18, 2 * w, w, y, 0, c); g.box(0.18, 0.18, 2 * w, -w, y, 0, c);
    }
    for (const sz of [-1, 1]) {
      g.barXYZ(-w, -H + 0.2, sz * w, w, -H / 2, sz * w, 0.1, c);
      g.barXYZ(w, -H / 2, sz * w, -w, -0.4, sz * w, 0.1, c);
    }
    // working platform + monorail; new sections are landed on the lower cantilever
    const yl = -H + 0.45;
    g.box(2 * w + 1.4, 0.06, 2 * w + 1.4, 0, -H / 2 - 0.05, 0, 0x5d6268);
    g.box(5.2, 0.3, 0.25, w + 2.6, -0.25, 0, c);
    g.box(3.6, 0.08, 2.6, w + 2.3, yl, 0, 0x5d6268);
    for (const sz of [-1.25, 1.25]) g.barXYZ(w, yl - 0.05, sz, w + 4.1, yl - 0.05, sz, 0.14, c);
    for (const sz of [-1.25, 1.25]) g.barXYZ(w + 4.1, yl, sz, w, yl + 3.2, sz * 0.8, 0.1, c);
    for (const y of [yl + 0.55, yl + 1.1]) {
      g.box(0.05, 0.05, 2.6, w + 4.1, y, 0, 0xf2c418);
      g.box(3.6, 0.05, 0.05, w + 2.3, y, 1.3, 0xf2c418);
      g.box(3.6, 0.05, 0.05, w + 2.3, y, -1.3, 0xf2c418);
    }
    // hydraulic rams
    for (const sz of [-1, 1]) g.cyl(0.1, 0.1, 3.2, w - 0.2, -H + 2.0, sz * (w - 0.25), 0x9aa0a5, 8);
    const grp = new THREE.Group();
    grp.add(meshFrom(g, Materials.vc, { cast: false, receive: false }));
    // shadow stand-in: chunky posts, rings and the decks (the real bars would alias and flicker)
    const T = 0.3, sp = new GeoBuilder();
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) sp.box(T, H - 0.2, T, sx * w, -H / 2 - 0.1, sz * w, 0x777777);
    for (const y of [-H + 0.2, -H / 2, -0.4]) {
      sp.box(2 * w, T, T, 0, y, w, 0x777777); sp.box(2 * w, T, T, 0, y, -w, 0x777777);
      sp.box(T, T, 2 * w, w, y, 0, 0x777777); sp.box(T, T, 2 * w, -w, y, 0, 0x777777);
    }
    sp.box(2 * w + 1.4, 0.1, 2 * w + 1.4, 0, -H / 2 - 0.05, 0, 0x777777);
    sp.box(3.6, 0.12, 2.6, w + 2.3, yl, 0, 0x777777);
    sp.box(5.2, 0.3, 0.3, w + 2.6, -0.25, 0, 0x777777);
    grp.add(this._shadowOnly(meshFrom(sp)));
    // landing spot (world-fixed direction +X), top of the lower cantilever deck
    this.climbLanding = new THREE.Vector3(w + 2.3, yl + 0.04, 0);
    return grp;
  }

  _buildLights() {
    const M = this.model;
    const glow = glowTexture();
    const mk = (x, y, z, size = 1.6) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xff2a1a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      sp.position.set(x, y, z);
      sp.scale.set(size, size, 1);
      this.slewGroup.add(sp);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3020 }));
      bulb.position.set(x, y, z);
      this.slewGroup.add(bulb);
      return { sp, bulb };
    };
    this.obstLights = [
      mk(0, JB + M.jibH * 0.45 + 0.4, -(1 + M.jib) + 0.5),
      mk(0, JB + 2.2, 1 + M.counterJib),
      M.type === 'hammerhead' ? mk(0, JB + M.jibH + 9.4, 0) : mk(0, JB + M.jibH + 0.5, 0),
    ];
    // trolley spot light for night work
    this.spot = new THREE.SpotLight(0xfff1d8, 0, 160, Math.PI / 5.5, 0.6, 1.0);
    this.spot.position.set(0, -0.4, 0);
    this.spot.target.position.set(0, -30, 0);
    this.trolleyGroup.add(this.spot);
    this.trolleyGroup.add(this.spot.target);
    this.spot.castShadow = false;
    this.floodGlows = [];
    for (const zf of [-14, -30]) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xfff0d0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
      sp.position.set(M.jibW / 2 + 0.25, JB - 0.4, zf);
      sp.scale.set(2.6, 2.6, 1);
      this.slewGroup.add(sp);
      this.floodGlows.push(sp);
    }
  }

  /** Rated-capacity boards hung along the jib (like real cranes), one texture atlas, one draw call. */
  _buildLoadBoards() {
    const M = this.model;
    const marks = [];
    for (let r = 20; r <= M.jib - 2; r += 10) marks.push(r);
    marks.push(M.jib);
    const cw = 256, ch = 128;
    const c = document.createElement('canvas');
    c.width = cw * marks.length; c.height = ch;
    const x = c.getContext('2d');
    marks.forEach((r, i) => {
      const ox = i * cw;
      x.fillStyle = '#f4f4f0'; x.fillRect(ox, 0, cw, ch);
      x.fillStyle = '#c8281e'; x.fillRect(ox, 0, cw, 10); x.fillRect(ox, ch - 10, cw, 10);
      x.fillStyle = '#111'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.font = 'bold 54px Arial'; x.fillText((capacityAt(M, r) / 1000).toFixed(1) + ' t', ox + cw / 2, 52);
      x.font = 'bold 30px Arial'; x.fillText('@ ' + r + ' m', ox + cw / 2, 98);
    });
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const g = new GeoBuilder({ uv: true });
    const bw = 1.5, bh = 0.75, side = M.jibW / 2 + 0.12;
    marks.forEach((r, i) => {
      const z = -(1 + r) + 0.6, y0 = JB + M.jibH * 0.35, u0 = i / marks.length, u1 = (i + 1) / marks.length;
      for (const sx of [-1, 1]) {
        const xx = sx * side;
        const a = V(xx, y0 - bh / 2, z + (sx > 0 ? bw / 2 : -bw / 2)), b = V(xx, y0 - bh / 2, z - (sx > 0 ? bw / 2 : -bw / 2));
        const cc = V(b.x, y0 + bh / 2, b.z), d = V(a.x, y0 + bh / 2, a.z);
        g.quad(a, b, cc, d, 0xffffff, [u0, 0, u1, 0, u1, 1, u0, 1]);
      }
    });
    const m = new THREE.Mesh(g.build(), new THREE.MeshLambertMaterial({ map: tex }));
    this.slewGroup.add(m);
  }

  setClimbFrameVisible(v) { this.climbFrame.visible = v; }

  _shadowOnly(m) {
    m.castShadow = true;
    m.receiveShadow = false;
    m.layers.set(SHADOW_LAYER);
    return m;
  }

  /**
   * Shadow stand-ins for the lattice (shadow pass only). Real chords and bracing are 5-20 cm thick, less
   * than one shadow-map texel, so their shadow broke up into a crawling, flashing grid. These chunky
   * chords, girts and blocks rasterise cleanly and still read as a lattice crane's shadow.
   */
  _buildShadowProxies() {
    const M = this.model, T = 0.32, c = 0x777777;
    // mast: one instance per section (four corner chords + a girt ring), kept in step by _updateMast
    const a = M.mastW / 2 - 0.08, H = M.sectionH;
    const ms = new GeoBuilder();
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) ms.box(T, H, T, sx * a, H / 2, sz * a, c);
    for (const [w, d, x, z] of [[2 * a, T, 0, a], [2 * a, T, 0, -a], [T, 2 * a, a, 0], [T, 2 * a, -a, 0]]) ms.box(w, T, d, x, 0.3, z, c);
    this.mastShadow = this._shadowOnly(new THREE.InstancedMesh(ms.build(), Materials.vc, this.maxSections + 2));
    this.mastShadow.frustumCulled = false;
    this.root.add(this.mastShadow);
    this._updateMast();
    // slewing assembly: slewing unit, cab, jib chords + rungs, counter-jib beams + rungs, ballast, winch
    const sp = new GeoBuilder();
    const y1 = JB;
    sp.box(2.7, 0.6, 2.7, 0, 0.88, 0, c);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) sp.box(T, y1 - 1.15, T, sx * a, (1.15 + y1) / 2, sz * a, c);
    sp.box(3.6, 0.12, 3.4, 0, y1 - 0.25, 0.1, c);
    sp.box(1.56, 2.2, 2.3, M.mastW / 2 + 0.95, JB - 2.55 + 1.1, -1.25, c); // cab
    const x = M.jibW / 2, Ln = M.jib, z0 = -1.0, z1 = -(1.0 + Ln);
    sp.box(T, T, Ln, -x, JB, (z0 + z1) / 2, c);
    sp.box(T, T, Ln, x, JB, (z0 + z1) / 2, c);
    sp.box(T * 0.9, T * 0.9, Ln - 1.6, 0, JB + M.jibH, (z0 + z1 + 1.6) / 2, c);
    for (let z = z0 - 2.5; z > z1 + 0.5; z -= 5) sp.box(M.jibW, T * 0.8, T * 0.8, 0, JB, z, c);
    const CL = M.counterJib, cz0 = 1.0, cz1 = 1.0 + CL;
    for (const sx of [-1, 1]) sp.box(0.34, 0.55, CL, sx * 0.98, JB + 0.25, (cz0 + cz1) / 2, c);
    for (let z = cz0 + 0.5; z < cz1; z += 2) sp.box(1.95, T * 0.8, T * 0.8, 0, JB + 0.08, z, c);
    const n = M.counterweights;
    sp.box(2.3, 2.7, n * 0.6, 0, JB - 0.75, cz1 - 0.45 - (n - 1) * 0.3, c);
    sp.box(2.5, 0.9, 1.4, 0, JB + 1.05, cz0 + CL * 0.42, c);
    if (M.type === 'hammerhead') {
      const apexY = JB + M.jibH + 8.8, base = JB + M.jibH;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) sp.barXYZ(sx * 0.85, base, sz * 0.85, sx * 0.15, apexY, sz * 0.15, T, c);
      sp.barXYZ(0, apexY, -0.1, 0, JB + M.jibH, -(1 + M.jib * 0.64), 0.24, c);
      sp.barXYZ(0, apexY, -0.1, 0, JB + M.jibH, -(1 + M.jib * 0.3), 0.24, c);
      for (const sx of [-1, 1]) sp.barXYZ(sx * 0.15, apexY, 0.1, sx * 0.95, JB + 0.5, cz1 - 2.2, 0.24, c);
    } else {
      for (const sx of [-1, 1]) sp.barXYZ(sx * 0.9, JB + M.jibH, 0.6, sx * 0.95, JB + 0.5, cz0 + CL * 0.55, 0.24, c);
    }
    this.slewShadow = this._shadowOnly(meshFrom(sp));
    this.slewGroup.add(this.slewShadow);
  }

  /** World position of the climbing-frame landing platform (for mast section delivery). */
  climbLandingWorld(out) {
    return out.copy(this.climbLanding).add(new THREE.Vector3(0, this.mastTopY, 0)).add(this.origin);
  }

  /** Jack the top up (dir 1, a new section goes in) or down (dir -1, the top section comes out). */
  startClimb(onDone, dir = 1) {
    if (this.climb) return;
    this.climb = { t: 0, dur: 26, onDone, vel: 0, dir: dir < 0 ? -1 : 1 };
  }

  setSections(n) {
    this.sections = clamp(n, 3, this.maxSections);
    this._updateMast();
  }

  _updateMast() {
    const H = this.model.sectionH;
    const m = new THREE.Matrix4();
    let count = this.sections;
    for (let i = 0; i < this.sections; i++) {
      m.makeTranslation(0, BASE_Y + i * H, 0);
      this.mast.setMatrixAt(i, m);
    }
    if (this.climb && this.climbOffset < -0.01) {
      // climbing down: the top section is drawn out of the mast as the top settles
      const k = clamp((H + this.climbOffset) / H, 0.001, 1);
      m.makeScale(1, k, 1);
      m.setPosition(0, BASE_Y + (this.sections - 1) * H, 0);
      this.mast.setMatrixAt(this.sections - 1, m);
    }
    if (this.climb && this.climbOffset > 0.05) {
      // a new section grows into the gap (hidden mostly by the climbing frame)
      m.makeScale(1, this.climbOffset / H, 1);
      m.setPosition(0, BASE_Y + this.sections * H, 0);
      this.mast.setMatrixAt(count++, m);
    }
    this.mast.count = count;
    this.mast.instanceMatrix.needsUpdate = true;
    if (this.mastShadow) {
      for (let i = 0; i < count; i++) { this.mast.getMatrixAt(i, m); this.mastShadow.setMatrixAt(i, m); }
      this.mastShadow.count = count;
      this.mastShadow.instanceMatrix.needsUpdate = true;
    }
  }

  // ------------------------------------------------------------------ simulation
  step(dt, loadKg) {
    const M = this.model;
    const inp = this.input;
    if (this.climb) {
      const c = this.climb;
      c.t += dt;
      const k = clamp(c.t / c.dur, 0, 1);
      const prev = this.climbOffset;
      this.climbOffset = easeInOut(k) * M.sectionH * (c.dir || 1);
      c.vel = (this.climbOffset - prev) / Math.max(dt, 1e-4);
      this.slewVel = approach(this.slewVel, 0, 0.05 * dt);
      this.trolleyVel = 0;
      this.hoistVel = 0;
      this.rope += this.climbOffset - prev; // hook keeps its height while the crane climbs
      if (this.rope < this.ropeMin) this.rope = this.ropeMin; // (climbing down: block rides down with the trolley)
      if (k >= 1) {
        this.climbOffset = 0;
        this.sections += c.dir || 1;
        this.climb = null;
        if (c.onDone) c.onDone();
      }
      this._updateMast();
      return;
    }
    // LMI (cheat: a super-strong crane never reaches its limit)
    const cap = this.capacity() * (this.cheatStrong ? 50 : 1);
    const ratio = loadKg / cap;
    const L = this.lmi;
    L.load = loadKg; L.cap = cap; L.ratio = ratio;
    if (ratio >= 1.0) L.cut = true; else if (ratio < 0.96) L.cut = false;
    L.warn = ratio >= 0.9;
    L.over = ratio >= 1.1;

    if (this.estop) {
      this.slewVel = 0; this.trolleyVel = 0; this.hoistVel = 0;
      return;
    }
    const prec = this.precision ? 0.3 : 1.0;
    const sp = this.cheatSpeed || 1; // cheat: faster drives
    const curve = (v) => Math.sign(v) * Math.pow(Math.abs(v), 1.45);
    const loadFrac = clamp(loadKg / M.maxLoad, 0, 1);

    // slew (input +1 = slew right => negative angular velocity)
    const sCmd = -curve(inp.slew) * M.slewMax * prec * sp;
    const sAcc = M.slewAcc * (1 - 0.5 * loadFrac) * (this.precision ? 0.7 : 1) * sp;
    this.slewVel = rampVel(this.slewVel, sCmd, sAcc, sAcc * 0.85, dt);
    if (inp.slew === 0) this.slewVel += this.windSlewTorque * dt;
    this.slew += this.slewVel * dt;

    // trolley (input +1 = out)
    let tCmd = curve(inp.trolley) * M.trolleyMax * prec * sp;
    if (L.cut && tCmd > 0) tCmd = 0;
    const slowZone = (d) => (d <= 0 ? 0 : Math.min(M.trolleyMax * sp, 0.1 + d * 0.28 * sp));
    if (tCmd > 0) tCmd = Math.min(tCmd, slowZone(this.rMax - this.trolley));
    if (tCmd < 0) tCmd = -Math.min(-tCmd, slowZone(this.trolley - this.rMin));
    this.trolleyVel = rampVel(this.trolleyVel, tCmd, M.trolleyAcc * (this.precision ? 0.6 : 1) * sp, M.trolleyAcc * 1.25 * sp, dt);
    this.trolley += this.trolleyVel * dt;
    if (this.trolley >= this.rMax) { this.trolley = this.rMax; if (this.trolleyVel > 0) this.trolleyVel = 0; }
    if (this.trolley <= this.rMin) { this.trolley = this.rMin; if (this.trolleyVel < 0) this.trolleyVel = 0; }

    // hoist (input +1 = hoist up = shorter rope)
    const vMax = lerp(M.hoistFast, M.hoistSlow, loadFrac) * prec * sp;
    let hCmd = curve(inp.hoist) * vMax;
    if (L.cut && hCmd > 0) hCmd = 0;
    const upSlow = (d) => (d <= 0 ? 0 : Math.min(M.hoistFast * sp, 0.08 + d * 0.3 * sp));
    if (hCmd > 0) hCmd = Math.min(hCmd, upSlow(this.rope - this.ropeMin));
    if (hCmd < 0) hCmd = -Math.min(-hCmd, upSlow(this.ropeMax - this.rope));
    this.hoistVel = rampVel(this.hoistVel, hCmd, M.hoistAcc * sp, M.hoistAcc * 1.3 * sp, dt);
    this.rope -= this.hoistVel * dt;
    if (this.rope <= this.ropeMin) { this.rope = this.ropeMin; if (this.hoistVel > 0) this.hoistVel = 0; }
    if (this.rope >= this.ropeMax) { this.rope = this.ropeMax; if (this.hoistVel < 0) this.hoistVel = 0; }
  }

  isMoving() {
    return Math.abs(this.slewVel) > 1e-4 || Math.abs(this.trolleyVel) > 0.01 || Math.abs(this.hoistVel) > 0.01;
  }

  updateVisuals(dt, windSpeed = 0, night = 0) {
    this._t += dt;
    const M = this.model;
    this.topGroup.position.y = this.mastTopY;
    this.slewGroup.rotation.y = this.slew;
    this.trolleyGroup.position.z = -this.trolley;
    this.anemo.rotation.y += (0.5 + windSpeed * 1.4) * dt;
    this.drum.rotation.x -= (this.hoistVel / 0.42) * dt;
    // jib ropes: hoist rope root sheave -> trolley, trolley -> jib tip, trolley drive
    const tz = -this.trolley;
    const rope = (m, ax, ay, az, bx, by, bz, r) => {
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const len = Math.hypot(dx, dy, dz);
      m.position.set(ax, ay, az);
      m.scale.set(r, len, r);
      m.quaternion.setFromUnitVectors(_up, _tmp.set(dx / len, dy / len, dz / len));
    };
    rope(this.jibRopes[0], 0, JB + M.jibH - 0.3, -1.3, 0.15, JB - 0.3, tz + 0.3, 0.02);
    rope(this.jibRopes[1], -0.15, JB - 0.3, tz - 0.3, 0, JB + 0.35, -(1 + M.jib) + 0.25, 0.02);
    rope(this.jibRopes[2], 0, JB + 0.35, -0.2, 0, JB + 0.1, tz + 1.0, 0.014);
    // lights
    const blink = (Math.sin(this._t * Math.PI * 2 * 0.5) > 0) ? 1 : 0.15;
    for (const l of this.obstLights) {
      const on = night > 0.3 ? blink : 0.55;
      l.sp.material.opacity = on * (0.4 + night * 0.6);
      l.sp.scale.setScalar(1.2 + night * 2.2);
      l.bulb.material.color.setRGB(on > 0.5 ? 1 : 0.35, 0.12, 0.08);
    }
    const flood = this.lightsOn ? 1 : 0;
    this.spot.intensity = flood * 34; // a bright pool round the hook, not a white-out
    for (const g of this.floodGlows) { g.material.opacity = flood * 0.9; g.visible = flood > 0.01; }
    this.cab.interior.intensity = night > 0.4 ? 0.22 * night : 0; // dim cab light: the frame sits 0.5 m from it
    this.cab.update(dt, this);
  }

  dispose() {
    this.scene.remove(this.root);
    this.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
}

const _up = new THREE.Vector3(0, 1, 0);
const _tmp = new THREE.Vector3();
