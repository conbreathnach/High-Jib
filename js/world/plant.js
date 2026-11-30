// Groundworks on plots that haven't started yet: an excavator digging out the foundations.
import * as THREE from 'three';
import { GeoBuilder, Materials, meshFrom, V } from '../core/geom.js';
import { lerp, clamp } from '../core/util.js';

const Y = 0xf2b51c, DARK = 0x2b2b2b, STEEL = 0x3b3f44;

export class Groundworks {
  constructor(scene, building, world) {
    this.scene = scene;
    this.building = building;
    this.world = world;
    this.group = new THREE.Group();
    const b = building;
    // excavation (dark earth inside the footprint) + spoil heap
    const g = new GeoBuilder();
    g.box(b.w - 1, 0.06, b.d - 1, b.cx, 0.33, b.cz, 0x5a4a3a);
    g.box(b.w - 3, 0.06, b.d - 3, b.cx, 0.35, b.cz, 0x4a3c2e);
    const hx = b.cx + (b.w / 2 + 4) * (b.cx > 0 ? -1 : 1) * 0.0 + b.w * 0.25, hz = b.cz + (b.d / 2 - 2) * Math.sign(b.cz || 1);
    this.heap = new THREE.Vector3(hx, 0.3, hz);
    g.cyl(0.4, 4.2, 2.8, hx, 1.5, hz, 0x6e5a44, 10);
    g.cyl(0.3, 2.6, 1.6, hx + 2.5, 1.1, hz - 1.5, 0x7a6450, 9);
    // timber pegs + string lines for setting out
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) g.box(0.08, 0.9, 0.08, b.cx + sx * (b.w / 2 + 0.6), 0.75, b.cz + sz * (b.d / 2 + 0.6), 0xb08a5a);
    this.group.add(meshFrom(g, Materials.vc, { cast: false }));
    // excavator
    const ex = new THREE.Group();
    const base = new GeoBuilder();
    for (const z of [-0.95, 0.95]) {
      base.box(3.4, 0.7, 0.6, 0, 0.35, z, DARK);
      base.cyl(0.35, 0.35, 0.62, -1.7, 0.35, z, DARK, 8, Math.PI / 2);
      base.cyl(0.35, 0.35, 0.62, 1.7, 0.35, z, DARK, 8, Math.PI / 2);
    }
    base.box(2.2, 0.3, 1.4, 0, 0.75, 0, STEEL);
    ex.add(meshFrom(base));
    const upper = new THREE.Group();
    upper.position.y = 0.95;
    const ub = new GeoBuilder();
    ub.box(3.0, 1.1, 2.2, -0.5, 0.55, 0, Y);
    ub.box(1.4, 0.9, 2.21, -1.5, 0.45, 0, 0x8f949a);
    ub.box(1.0, 1.3, 0.9, 0.55, 1.65, 0.55, Y);
    ub.box(0.9, 1.0, 0.85, 0.6, 1.7, 0.55, 0x6f8fa3);
    ub.box(0.12, 0.6, 0.12, -1.2, 1.4, -0.6, DARK);
    upper.add(meshFrom(ub));
    const boomPivot = new THREE.Group();
    boomPivot.position.set(1.0, 0.8, -0.3);
    const bb = new GeoBuilder();
    bb.box(3.6, 0.45, 0.4, 1.8, 0, 0, Y);
    boomPivot.add(meshFrom(bb));
    const stickPivot = new THREE.Group();
    stickPivot.position.set(3.6, 0, 0);
    const sb = new GeoBuilder();
    sb.box(0.35, 2.4, 0.35, 0, -1.2, 0, Y);
    stickPivot.add(meshFrom(sb));
    const bucket = new GeoBuilder();
    bucket.box(0.9, 0.6, 1.0, 0.3, -2.55, 0, DARK);
    bucket.box(0.1, 0.25, 1.0, 0.75, -2.85, 0, 0x8f949a);
    stickPivot.add(meshFrom(bucket));
    boomPivot.add(stickPivot);
    upper.add(boomPivot);
    ex.add(upper);
    ex.position.set(b.cx - b.w * 0.15, 0.3, b.cz);
    this.ex = ex; this.upper = upper; this.boom = boomPivot; this.stick = stickPivot;
    this.digYaw = Math.atan2(-(b.cz - ex.position.z), b.cx + b.w * 0.2 - ex.position.x);
    this.dumpYaw = Math.atan2(-(hz - ex.position.z), hx - ex.position.x);
    this.group.add(ex);
    // dumper
    const d = new GeoBuilder();
    d.box(1.6, 0.9, 2.6, 0, 0.9, 0, 0xee8a1e);
    d.box(1.5, 0.7, 1.4, 0, 1.6, -0.5, 0xee8a1e);
    d.box(0.9, 0.9, 0.8, 0, 1.4, 1.3, DARK);
    for (const sx of [-0.8, 0.8]) for (const sz of [-0.8, 0.9]) d.cyl(0.45, 0.45, 0.4, sx, 0.45, sz, DARK, 8, 0, Math.PI / 2);
    const dm = meshFrom(d);
    dm.position.set(hx - 3.5, 0.3, hz + 2.5);
    dm.rotation.y = 0.6;
    this.group.add(dm);
    this.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    scene.add(this.group);
    this.t = Math.random() * 10;
    this.collider = world.addBox(ex.position.x - 2, 0, ex.position.z - 1.5, ex.position.x + 2, 3.2, ex.position.z + 1.5, 'plant', this);
  }

  update(dt) {
    this.t += dt;
    const cyc = 11, p = (this.t % cyc) / cyc;
    // dig -> lift -> swing -> dump -> swing back
    let yaw, boom, stick;
    const swingTo = (a, b, k) => a + (b - a) * (0.5 - 0.5 * Math.cos(Math.PI * clamp(k, 0, 1)));
    if (p < 0.25) { const k = p / 0.25; yaw = this.digYaw; boom = lerp(-0.1, -0.45, Math.sin(k * Math.PI)); stick = lerp(0.2, 1.0, k); }
    else if (p < 0.45) { const k = (p - 0.25) / 0.2; yaw = swingTo(this.digYaw, this.dumpYaw, k); boom = lerp(-0.1, 0.35, k); stick = 1.0; }
    else if (p < 0.6) { const k = (p - 0.45) / 0.15; yaw = this.dumpYaw; boom = 0.35; stick = lerp(1.0, 0.1, k); }
    else { const k = (p - 0.6) / 0.4; yaw = swingTo(this.dumpYaw, this.digYaw, k); boom = lerp(0.35, -0.1, k); stick = lerp(0.1, 0.2, k); }
    this.upper.rotation.y = yaw;
    this.boom.rotation.z = boom;
    this.stick.rotation.z = -stick;
  }

  dispose() {
    this.world.remove(this.collider);
    this.scene.remove(this.group);
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
}
