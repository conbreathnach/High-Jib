// Site vehicles: flatbed delivery wagons and concrete mixer trucks following spline routes.
import * as THREE from 'three';
import { GeoBuilder, Materials, meshFrom } from '../core/geom.js';
import { clamp, lerp } from '../core/util.js';
import { Load } from '../game/loads.js';

const CAB_COLORS = [0xe8e8e4, 0xc8352a, 0x2f6db5, 0x2e7d4f, 0xf2b51c, 0x3b3f44, 0xee8a1e];

function wheels(g, xs, zs, r = 0.52) {
  for (const z of zs) for (const x of xs) {
    g.cyl(r, r, 0.36, x, r, z, 0x161616, 12, 0, Math.PI / 2);
    g.cyl(r * 0.55, r * 0.55, 0.37, x, r, z, 0x8f949a, 10, 0, Math.PI / 2);
  }
}

function truckCab(g, col, zc) {
  g.box(2.5, 1.0, 2.2, 0, 1.15, zc, 0x2b2b2b);
  g.box(2.5, 2.0, 2.1, 0, 2.15, zc, col);
  g.box(2.3, 0.85, 0.05, 0, 2.55, zc + 1.06, 0x1e2a33);
  for (const sx of [-1, 1]) g.box(0.05, 0.7, 1.0, sx * 1.26, 2.5, zc + 0.4, 0x1e2a33);
  g.box(2.52, 0.3, 0.1, 0, 1.0, zc + 1.12, 0x3b3f44);
  for (const sx of [-0.95, 0.95]) g.box(0.36, 0.18, 0.06, sx, 1.25, zc + 1.13, 0xfff3c4);
  g.box(2.0, 0.5, 0.06, 0, 3.4, zc + 0.6, 0xf2b51c); // roof beacon bar
  for (const sx of [-1.35, 1.35]) g.box(0.08, 0.35, 0.25, sx, 2.6, zc + 1.0, 0x1c1c1c); // mirrors
}

export function buildFlatbed(col) {
  const g = new GeoBuilder();
  truckCab(g, col, 3.6);
  g.box(1.1, 0.35, 9.8, 0, 0.85, -0.6, 0x2b2b2b);
  g.box(2.5, 0.18, 7.6, 0, 1.25, -1.7, 0x6b4f3a);
  g.box(2.52, 0.12, 7.62, 0, 1.12, -1.7, 0x3b3f44);
  g.box(2.5, 1.2, 0.12, 0, 1.9, 2.15, 0x3b3f44); // headboard
  for (let z = -5.2; z < 2; z += 1.2) g.box(0.08, 0.3, 0.08, 1.24, 1.38, z, 0x8f949a);
  wheels(g, [-1.05, 1.05], [3.6, -2.6, -4.0], 0.52);
  g.box(2.4, 0.25, 0.1, 0, 0.75, -5.55, 0xc8352a);
  return g;
}

export function buildMixer(col) {
  const g = new GeoBuilder();
  truckCab(g, col, 3.6);
  g.box(1.1, 0.35, 9.6, 0, 0.85, -0.5, 0x2b2b2b);
  g.box(2.4, 0.3, 7.0, 0, 1.15, -1.4, 0x3b3f44);
  g.box(0.9, 1.0, 0.9, 0, 1.9, 2.0, 0xd9d9d4); // water tank
  for (const z of [1.5, -4.4]) g.box(1.6, 1.2, 0.3, 0, 1.9, z, 0x5d6268); // drum pedestals
  // hopper + chute pivot at rear
  g.box(0.9, 0.7, 0.9, 0, 3.0, -4.7, 0x5d6268);
  wheels(g, [-1.05, 1.05], [3.6, -2.2, -3.5], 0.52);
  return g;
}

function buildDrum(col) {
  const g = new GeoBuilder();
  // drum along local z, tilted later; spiral stripes so rotation is visible
  g.cyl(0.9, 1.25, 2.8, 0, 0, 0.6, col, 14, Math.PI / 2);
  g.cyl(1.25, 0.6, 2.4, 0, 0, -2.0, col, 14, Math.PI / 2);
  g.cyl(0.95, 0.45, 1.2, 0, 0, 2.4, col, 14, Math.PI / 2);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    g.box(0.18, 0.06, 4.6, Math.cos(a) * 1.12, Math.sin(a) * 1.12, 0.2, 0x2b2b2b, 0, 0, a + 0.4);
  }
  return g;
}

function buildChute() {
  const g = new GeoBuilder();
  g.box(0.5, 0.12, 2.4, 0, 0, -1.2, 0x8f949a);
  g.box(0.06, 0.25, 2.4, -0.25, 0.1, -1.2, 0x8f949a);
  g.box(0.06, 0.25, 2.4, 0.25, 0.1, -1.2, 0x8f949a);
  return g;
}

let TRUCK_ID = 1;

export class Truck {
  constructor(vehicles, kind, route, outRoute, opts = {}) {
    this.v = vehicles;
    this.id = TRUCK_ID++;
    this.kind = kind;
    this.state = 'arriving';
    this.loads = [];
    this.group = new THREE.Group();
    const col = opts.color || CAB_COLORS[(this.id * 3) % CAB_COLORS.length];
    this.body = meshFrom(kind === 'mixer' ? buildMixer(col) : buildFlatbed(col));
    this.group.add(this.body);
    if (kind === 'mixer') {
      this.drumPivot = new THREE.Group();
      this.drumPivot.position.set(0, 2.55, -1.3);
      this.drumPivot.rotation.x = -0.2;
      this.drum = meshFrom(buildDrum(opts.drumColor || 0xe8e8e4));
      this.drumPivot.add(this.drum);
      this.group.add(this.drumPivot);
      this.chutePivot = new THREE.Group();
      this.chutePivot.position.set(0, 2.7, -5.1);
      this.chute = meshFrom(buildChute());
      this.chutePivot.add(this.chute);
      this.group.add(this.chutePivot);
      this.drumSpeed = 1.2;
      this.discharging = false;
      // concrete stream from chute end
      this.stream = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 1, 8, 1, true), new THREE.MeshLambertMaterial({ color: 0x8b8880 }));
      this.stream.visible = false;
      this.group.add(this.stream);
      this.load = opts.volume || 6;
    }
    this.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    vehicles.scene.add(this.group);
    this.setRoute(route);
    this.outRoute = outRoute;
    this.speed = 0;
    this.vmax = 7;
    this.colliders = [];
    this.onParked = opts.onParked || null;
    this.onGone = opts.onGone || null;
    this._place();
  }

  setRoute(points) {
    this.curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.5);
    this.length = this.curve.getLength();
    this.s = 0;
  }

  _place() {
    const t = clamp(this.s / this.length, 0, 1);
    const p = this.curve.getPointAt(t);
    const tan = this.curve.getTangentAt(Math.min(0.999, t + 0.0005));
    this.group.position.set(p.x, 0, p.z);
    this.group.rotation.y = Math.atan2(tan.x, tan.z);
  }

  /** Bed slots (local) for loads. */
  bedSlots(n) {
    const out = [];
    const len = 7.2;
    for (let i = 0; i < n; i++) out.push(new THREE.Vector3(0, 1.34, 1.6 - (len * (i + 0.5)) / n));
    return out;
  }

  addLoads(loads) {
    const slots = this.bedSlots(loads.length);
    loads.forEach((l, i) => {
      const s = slots[i];
      const along = l.dims.w > 2.6;
      l.yaw = along ? Math.PI / 2 : 0;
      l.center.set(s.x, s.y + l.dims.h / 2, s.z);
      l.group.position.copy(l.center);
      l.group.rotation.set(0, l.yaw, 0);
      l.state = 'onTruck';
      l.truck = this;
      this.group.add(l.group);
      this.loads.push(l);
    });
  }

  _park() {
    this.state = 'parked';
    this.speed = 0;
    const world = this.v.world;
    const gpos = this.group.position, yaw = this.group.rotation.y;
    const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    // colliders: cab + bed / drum (axis aligned approximations)
    const box = (lz0, lz1, lw, y0, y1, tag) => {
      const pts = [];
      for (const lz of [lz0, lz1]) for (const lx of [-lw / 2, lw / 2]) pts.push(gpos.clone().addScaledVector(fwd, lz).addScaledVector(right, lx));
      const xs = pts.map((p) => p.x), zs = pts.map((p) => p.z);
      this.colliders.push(world.addBox(Math.min(...xs), y0, Math.min(...zs), Math.max(...xs), y1, Math.max(...zs), tag, this));
    };
    box(2.5, 4.7, 2.5, 0, 3.4, 'truckCab');
    if (this.kind === 'mixer') box(-5.0, 2.4, 2.6, 0, 3.8, 'truck');
    else box(-5.5, 2.2, 2.5, 0, 1.34, 'truckBed');
    // move loads to world
    for (const l of this.loads) {
      const wp = l.group.getWorldPosition(new THREE.Vector3());
      this.group.remove(l.group);
      this.v.scene.add(l.group);
      l.center.copy(wp);
      l.yaw = l.yaw + yaw;
      l.state = 'truck';
      l.placeInWorld(world);
    }
    if (this.onParked) this.onParked(this);
  }

  removeLoad(load) {
    const i = this.loads.indexOf(load);
    if (i >= 0) this.loads.splice(i, 1);
    load.truck = null;
  }

  leave() {
    if (this.state === 'leaving' || this.state === 'gone') return;
    for (const c of this.colliders) this.v.world.remove(c);
    this.colliders = [];
    // any loads still on the bed travel away with it
    for (const l of this.loads) {
      if (l.collider) this.v.world.remove(l.collider);
      l.collider = null;
      const local = this.group.worldToLocal(l.center.clone());
      this.v.scene.remove(l.group);
      l.group.position.copy(local);
      l.group.rotation.set(0, l.yaw - this.group.rotation.y, 0);
      this.group.add(l.group);
    }
    this.state = 'leaving';
    this.setRoute(this.outRoute);
    this.speed = 0;
  }

  chuteTarget(p) {
    if (!this.chutePivot) return;
    const local = this.group.worldToLocal(p.clone());
    const dx = local.x - this.chutePivot.position.x, dz = local.z - this.chutePivot.position.z;
    this.chutePivot.rotation.y = Math.atan2(-dx, -dz);
    const dist = Math.hypot(dx, dz);
    this.chutePivot.rotation.x = clamp(Math.atan2(1.0, dist) * 0.9, 0.15, 0.7);
  }

  chuteEnd(out) {
    return this.chute.localToWorld(out.set(0, 0, -2.4));
  }

  update(dt) {
    if (this.state === 'arriving' || this.state === 'leaving') {
      const remain = this.length - this.s;
      const onSite = this.state === 'arriving' ? this.s > this.length - 32 : this.s < 30;
      const vmax = onSite ? 3.2 : this.vmax;
      const brake = this.state === 'arriving' ? Math.sqrt(2 * 1.4 * Math.max(0, remain - 0.3)) : 99;
      const target = Math.min(vmax, brake);
      this.speed += clamp(target - this.speed, -3 * dt, 1.6 * dt);
      this.s += Math.max(0, this.speed) * dt;
      if (this.s >= this.length - 0.05 || (this.state === 'arriving' && remain < 0.45 && this.speed < 0.6)) {
        this.s = this.length;
        this._place();
        if (this.state === 'arriving') this._park();
        else { this.state = 'gone'; if (this.onGone) this.onGone(this); }
      } else this._place();
    }
    if (this.drum) {
      const target = this.discharging ? 4.5 : this.state === 'parked' ? 1.6 : 1.0;
      this.drumSpeed += (target - this.drumSpeed) * Math.min(1, dt * 0.8);
      this.drum.rotation.z += this.drumSpeed * dt;
      this.stream.visible = this.discharging;
    }
  }

  dispose() {
    for (const c of this.colliders) this.v.world.remove(c);
    for (const l of this.loads) l.dispose(this.v.scene, this.v.world);
    this.v.scene.remove(this.group);
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
}

export class Vehicles {
  constructor(scene, site, world, audio) {
    this.scene = scene;
    this.site = site;
    this.world = world;
    this.audio = audio;
    this.trucks = [];
  }

  get flatbed() { return this.trucks.find((t) => t.kind === 'flatbed' && t.state !== 'gone'); }
  get mixer() { return this.trucks.find((t) => t.kind === 'mixer' && t.state !== 'gone'); }

  spawnFlatbed(typeIds, rng, onParked, styles = {}, extraOpts = {}) {
    const r = this.site.routes;
    const t = new Truck(this, 'flatbed', r.flatIn, r.flatOut, { onParked, onGone: (tr) => this._gone(tr) });
    const loads = typeIds.map((id) => {
      const l = new Load(id, { rng: rng.fork('truck' + t.id + id), style: styles[id] || {}, ...(extraOpts[id] || {}) });
      this.site.loads.add(l);
      return l;
    });
    t.addLoads(loads);
    t.s = Math.max(0, t.length - 95);
    t._place();
    this.trucks.push(t);
    return t;
  }

  spawnMixer(onParked) {
    const r = this.site.routes;
    const t = new Truck(this, 'mixer', r.mixIn, r.mixOut, { onParked, onGone: (tr) => this._gone(tr), drumColor: [0xe8e8e4, 0xf2b51c, 0xc8352a, 0x2f6db5][Math.floor(Math.random() * 4)] });
    t.s = Math.max(0, t.length - 95);
    t._place();
    this.trucks.push(t);
    return t;
  }

  _gone(t) {
    const i = this.trucks.indexOf(t);
    if (i >= 0) this.trucks.splice(i, 1);
    for (const l of t.loads) this.site.loads.delete(l);
    t.dispose();
  }

  update(dt, camPos) {
    let eng = 0, rev = 0;
    for (const t of [...this.trucks]) {
      t.update(dt);
      if (camPos && (t.state === 'arriving' || t.state === 'leaving')) {
        const d = camPos.distanceTo(t.group.position);
        eng = Math.max(eng, clamp(1 - d / 150, 0, 1));
        rev = Math.max(rev, clamp(t.speed / 7, 0, 1));
      }
      if (camPos && t.kind === 'mixer' && t.state === 'parked') this.audio.setDrum(clamp(1 - camPos.distanceTo(t.group.position) / 120, 0, 1) * (t.discharging ? 1 : 0.4));
    }
    if (!this.mixer) this.audio.setDrum(0);
    this.audio.setEngine(eng, rev);
    // site vehicles sound a movement alarm while manoeuvring inside the hoarding
    let beep = 0;
    const r = this.site.rect;
    for (const t of this.trucks) {
      const p = t.group.position;
      if ((t.state === 'arriving' || t.state === 'leaving') && r.contains(p.x, p.z, -2) && t.speed > 0.2 && camPos) beep = Math.max(beep, clamp(1 - camPos.distanceTo(p) / 120, 0, 1));
    }
    this.audio.setReverse(beep > 0, beep);
    // gates open when a truck is near
    const gates = this.site.gates;
    for (let i = 0; i < gates.length; i++) {
      const g = gates[i];
      const near = this.trucks.some((t) => (t.state === 'arriving' || t.state === 'leaving') && Math.hypot(t.group.position.x - g.x, t.group.position.z - g.z) < 22);
      this.site.setGateOpen(i, near);
    }
  }

  dispose() {
    for (const t of this.trucks) t.dispose();
    this.trucks = [];
  }
}
