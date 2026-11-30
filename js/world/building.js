// A building under construction: stage model + procedural visuals + colliders.
import * as THREE from 'three';
import { GeoBuilder, Materials, meshFrom, V } from '../core/geom.js';
import { clamp, lerp, Rect } from '../core/util.js';
import { facadeTextures, FACADE_COLS, FACADE_ROWS, rebarTexture, meshScreenTexture } from '../core/textures.js';

export const G_SLAB = 0.3; // ground slab top
const SLAB_T = 0.28;
const COL = 0x9d9b95, COL_NEW = 0x7e7c77, FORM = 0x4c6a8a, PLY = 0xc9792a, EDGE = 0xf2c418, PROP = 0xbfc3c7;

export class Building {
  constructor(spec, site) {
    Object.assign(this, spec);
    this.site = site;
    this.world = site.world;
    this.rect = Rect.c(spec.cx, spec.cz, spec.w, spec.d);
    this.level = spec.level ?? 0;           // completed slabs
    this.stage = spec.stage ?? 'columns';   // columns | deck | roof | done
    this.facade = spec.facade ?? 0;         // floors enclosed
    this.progress = spec.progress || {};    // per stage requirement progress
    this.bayFill = spec.bayFill || [];      // pour progress per bay (deck)
    this.colFill = spec.colFill || 0;
    this.started = spec.started ?? true;
    this.placed = [];                       // loads sitting on the work surface
    this.colliders = [];
    this.group = new THREE.Group();
    this.group.name = 'building-' + this.id;
    site.scene.add(this.group);
    this._computeGrid();
    this.needs = this._needsFor(this.stage);
    this.platform = null;
    this.hoistT = Math.random() * 100;
    this.rebuild();
  }

  // ---------------------------------------------------------------- geometry helpers
  slabY(i) { return i <= 0 ? G_SLAB : G_SLAB + i * this.fh; }
  get topY() { return this.slabY(this.level); }
  get workY() { return this.stage === 'deck' ? this.slabY(this.level + 1) : this.topY; }
  get done() { return this.stage === 'done'; }
  /** Height the core walls (and the jump-form riding on them) have reached. */
  get coreTop() { return this.stage === 'deck' || this.colFill > 0.99 ? this.slabY(this.level + 2) : this.slabY(this.level + 1); }
  get heightNow() {
    if (this.stage === 'done') return this.slabY(this.floors) + (this.roofType === 'pitched' ? Math.min(this.w, this.d) * 0.32 : 1.2);
    let h = this.stage === 'deck' ? this.slabY(this.level + 1) : this.topY + this.fh;
    if (this.core) h = Math.max(h, this.coreTop + 1.4);
    if (this.screens && this.level >= 2) h = Math.max(h, this.slabY(this.level + 1) + 1.2);
    return h;
  }

  _computeGrid() {
    const { w, d } = this;
    const sp = this.colSpacing || 6.5;
    const nx = Math.max(2, Math.round((w - 1.2) / sp)), nz = Math.max(2, Math.round((d - 1.2) / sp));
    this.cols = [];
    const cr = this.coreRect();
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
      const x = this.cx - w / 2 + 0.6 + (i * (w - 1.2)) / nx;
      const z = this.cz - d / 2 + 0.6 + (j * (d - 1.2)) / nz;
      if (cr && cr.expand(0.6).contains(x, z)) continue;
      this.cols.push({ x, z });
    }
  }

  coreRect() {
    if (!this.core) return null;
    return Rect.c(this.cx + (this.core.ox || 0), this.cz + (this.core.oz || 0), this.core.w, this.core.d);
  }

  // ---------------------------------------------------------------- stage needs
  _needsFor(stage) {
    const big = this.w * this.d;
    const deckSkips = clamp(Math.round(big / 380), 2, 4);
    const s = this.structure;
    if (stage === 'columns') {
      if (s === 'steel') return [{ kind: 'lift', load: 'steelBundle', n: 1 }, { kind: 'lift', load: 'ibeam', n: 2 }];
      if (s === 'precast') return [{ kind: 'lift', load: 'precastWall', n: 2 }, { kind: 'lift', load: this.level % 2 ? 'precastStair' : 'rebarShort', n: 1 }];
      return [{ kind: 'lift', load: 'cage', n: big > 600 ? 2 : 1 }, { kind: 'lift', load: 'colForm', n: 1 }, { kind: 'pour', target: 'columns', skips: big > 600 ? 3 : 2 }];
    }
    if (stage === 'deck') {
      if (s === 'steel') return [{ kind: 'lift', load: 'mesh', n: 1 }, { kind: 'pour', target: 'deck', skips: Math.max(2, deckSkips - 1) }];
      if (s === 'precast') return [{ kind: 'lift', load: 'hollowcore', n: 2 }, { kind: 'pour', target: 'deck', skips: 1 }];
      const small = Math.min(this.w, this.d) < 18 || Math.max(this.w, this.d) < 32;
      return [{ kind: 'lift', load: this.level % 2 ? 'formPanels' : (small ? 'formPanels' : 'tableForm'), n: 1 }, { kind: 'lift', load: this.level % 3 === 1 ? 'mesh' : (small ? 'rebarShort' : 'rebar'), n: 1 }, { kind: 'pour', target: 'deck', skips: deckSkips }];
    }
    if (stage === 'roof') {
      if (this.roofType === 'pitched') {
        const small = Math.min(this.w, this.d) < 16 || Math.max(this.w, this.d) < 30;
        return [{ kind: 'lift', load: small ? 'timber' : 'trusses', n: small ? 1 : 2 }, { kind: 'lift', load: 'roofTiles', n: 2 }];
      }
      return [{ kind: 'lift', load: 'hvac', n: 1 }, { kind: 'lift', load: this.kind === 'tower' ? 'liftMotor' : 'waterTank', n: 1 }, { kind: 'lift', load: 'generator', n: this.kind === 'tower' ? 1 : 0 }].filter((n) => n.n > 0);
    }
    return [];
  }

  /** Remaining requirement entries (with counts left). */
  openNeeds() {
    const out = [];
    for (let i = 0; i < this.needs.length; i++) {
      const n = this.needs[i];
      const done = this.progress[i] || 0;
      if (done < n.n || (n.kind === 'pour' && !this.progress['pour' + i])) out.push({ ...n, index: i, left: n.kind === 'pour' ? 1 : n.n - done });
      // enforce order: pours only after preceding lifts are done
      if (n.kind === 'pour' && out.length) break;
    }
    return out;
  }

  /** Can a facade job be offered? (floor number to enclose) */
  facadeFloorAvailable() {
    if (this.facadeStyleNeeds === false) return -1;
    const lag = this.kind === 'tower' ? 3 : 2;
    if (this.facade < this.level - lag || (this.stage === 'done' && this.facade < this.floors)) return this.facade;
    return -1;
  }

  facadeLoad() {
    const st = this.style;
    if (st.startsWith('glass')) return this.facade % 2 ? 'curtainWall' : 'glass';
    if (st === 'precast' || st === 'stone') return this.facade % 2 ? 'windows' : 'precastWall';
    if (st === 'brick' || st === 'brickYellow' || st === 'oldbrick') return this.facade % 3 === 2 ? 'windows' : 'bricks';
    return this.facade % 2 ? 'windows' : 'blocks';
  }

  completeNeed(index) {
    const n = this.needs[index];
    if (!n) return;
    if (n.kind === 'pour') this.progress['pour' + index] = true;
    this.progress[index] = (this.progress[index] || 0) + 1;
    this._checkStage();
    this.rebuild();
  }

  completeFacade() {
    this.facade = Math.min(this.floors, this.facade + 1);
    this.rebuild();
  }

  _checkStage() {
    const open = this.needs.some((n, i) => (n.kind === 'pour' ? !this.progress['pour' + i] : (this.progress[i] || 0) < n.n));
    if (open) return;
    this.progress = {};
    this.bayFill = [];
    this.colFill = 0;
    this.consumePlaced();
    if (this.stage === 'columns') this.stage = 'deck';
    else if (this.stage === 'deck') {
      this.level += 1;
      this.stage = this.level >= this.floors ? 'roof' : 'columns';
      this.site.events.emit('floorComplete', this);
    } else if (this.stage === 'roof') {
      this.stage = 'done';
      this.site.events.emit('toppedOut', this);
    }
    this.needs = this._needsFor(this.stage);
    if (this.stage === 'roof' && this.needs.length === 0) { this.stage = 'done'; this.site.events.emit('toppedOut', this); }
  }

  consumePlaced() {
    for (const l of this.placed) this.site.removeLoad(l);
    this.placed = [];
  }

  // ---------------------------------------------------------------- spot finding
  /** Find a free spot on the current work surface for a load footprint. */
  findSpot(load, rng, reach, surface = 'work') {
    return this._findSpot(load, rng, reach, surface, false) || this._findSpot(load, rng, reach, surface, true) || this._findSpot(load, rng, reach, surface, 'scan');
  }

  _findSpot(load, rng, reach, surface, relaxed) {
    const y = surface === 'roof' ? this.slabY(this.floors) : this.workY;
    const m = relaxed ? 1.0 : 1.6;
    const r = this.rect;
    const blockers = [];
    const cr = this.coreRect();
    const onRoof = surface === 'roof' || this.stage === 'roof';
    if (cr) blockers.push(cr.expand(onRoof ? 0.5 : relaxed ? 1.2 : 1.9));
    if (this.stage === 'columns' && surface !== 'roof') for (const c of this.cols) blockers.push(Rect.c(c.x, c.z, relaxed ? 1.5 : 2.0, relaxed ? 1.5 : 2.0));
    if (this.hoistPos) blockers.push(Rect.c(this.hoistPos.x, this.hoistPos.z, 4, 4));
    for (const l of this.site.loads) {
      if (l.attached || !this.rect.contains(l.center.x, l.center.z) || l.bottomY < y - 0.6 || l.bottomY > y + 0.6) continue;
      blockers.push(Rect.c(l.center.x, l.center.z, (l.halfExtents().hx + (relaxed ? 0.4 : 0.7)) * 2, (l.halfExtents().hz + (relaxed ? 0.4 : 0.7)) * 2));
    }
    const cands = [];
    if (relaxed === 'scan') {
      for (const yaw of [0, Math.PI / 2]) {
        const cs = Math.abs(Math.cos(yaw)), sn = Math.abs(Math.sin(yaw));
        const hx = (cs * load.dims.w + sn * load.dims.d) / 2, hz = (sn * load.dims.w + cs * load.dims.d) / 2;
        for (let x = r.x0 + m + hx; x <= r.x1 - m - hx; x += 0.5) for (let z = r.z0 + m + hz; z <= r.z1 - m - hz; z += 0.5) cands.push([x, z, yaw]);
      }
      rng.shuffle(cands);
    }
    for (let tries = 0; tries < (relaxed === 'scan' ? cands.length : 160); tries++) {
      const yaw = relaxed === 'scan' ? cands[tries][2] : load.dims.w > r.w - 2 * m ? Math.PI / 2 : load.dims.d > r.d - 2 * m ? 0 : rng.chance(0.5) ? 0 : Math.PI / 2;
      const cs = Math.abs(Math.cos(yaw)), sn = Math.abs(Math.sin(yaw));
      const hx = (cs * load.dims.w + sn * load.dims.d) / 2, hz = (sn * load.dims.w + cs * load.dims.d) / 2;
      if (2 * hx > r.w - 2 * m || 2 * hz > r.d - 2 * m) continue;
      const x = relaxed === 'scan' ? cands[tries][0] : rng.range(r.x0 + m + hx, r.x1 - m - hx), z = relaxed === 'scan' ? cands[tries][1] : rng.range(r.z0 + m + hz, r.z1 - m - hz);
      const rr = Math.hypot(x, z);
      if (reach && (rr < reach.min + Math.max(hx, hz) || rr > reach.max - Math.max(hx, hz) * 0.5)) continue;
      const fp = Rect.c(x, z, 2 * hx, 2 * hz);
      if (blockers.some((b) => b.intersects(fp))) continue;
      return { x, y, z, yaw };
    }
    if (relaxed === 'scan') this.lastSpotFail = { blockers: blockers.map((b) => [b.x0, b.z0, b.x1, b.z1].map((v) => +v.toFixed(1))), rect: [r.x0, r.z0, r.x1, r.z1], y, reach };
    return null;
  }

  /** Pour target points for the current stage. */
  pourTargets(skips, rng, reach) {
    const out = [];
    if (this.stage === 'columns') {
      const cr = this.coreRect();
      const inner = this.rect.expand(this.screens ? -2.2 : -1.0);
      let cols = this.cols.filter((c) => {
        const rr = Math.hypot(c.x, c.z);
        if (reach && (rr < reach.min + 1 || rr > reach.max - 1)) return false;
        if (cr && cr.expand(2.0).contains(c.x, c.z)) return false;
        return inner.contains(c.x, c.z);
      });
      if (!cols.length) cols = this.cols.filter((c) => !cr || !cr.expand(2.0).contains(c.x, c.z));
      for (let i = 0; i < skips; i++) {
        if (i === skips - 1 && cr && Math.hypot(cr.cx, cr.cz) < reach.max - 2) {
          out.push({ x: cr.cx, z: cr.cz, y: this.slabY(this.level + 1) + 1.35, kind: 'core' });
        } else {
          const c = cols.length ? cols[Math.floor(rng.next() * cols.length)] : { x: this.cx, z: this.cz };
          out.push({ x: c.x, z: c.z, y: this.slabY(this.level + 1) - 0.25, kind: 'column' });
        }
      }
    } else {
      const r = this.rect;
      const alongX = r.w >= r.d;
      for (let i = 0; i < skips; i++) {
        const t0 = i / skips, t1 = (i + 1) / skips;
        const a = alongX ? lerp(r.x0 + 1.5, r.x1 - 1.5, t0) : lerp(r.z0 + 1.5, r.z1 - 1.5, t0);
        const b = alongX ? lerp(r.x0 + 1.5, r.x1 - 1.5, t1) : lerp(r.z0 + 1.5, r.z1 - 1.5, t1);
        const mid = (a + b) / 2;
        // keep within reach: pick lateral line nearest crane
        let lat = alongX ? clamp(0, r.z0 + 3, r.z1 - 3) : clamp(0, r.x0 + 3, r.x1 - 3);
        lat = alongX ? lerp(r.z0 + 3, r.z1 - 3, 0.5 + 0.3 * Math.sin(i * 2.1)) : lerp(r.x0 + 3, r.x1 - 3, 0.5 + 0.3 * Math.sin(i * 2.1));
        const x = alongX ? mid : lat, z = alongX ? lat : mid;
        const sweep = alongX ? { dx: (b - a) * 0.6, dz: 0 } : { dx: 0, dz: (b - a) * 0.6 };
        out.push({ x, z, y: this.slabY(this.level + 1), kind: 'bay', bay: i, sweep, bayRect: alongX ? new Rect(a - 1.5 * (i === 0), r.z0, b + 1.5 * (i === skips - 1), r.z1) : new Rect(r.x0, a - 1.5 * (i === 0), r.x1, b + 1.5 * (i === skips - 1)) });
      }
    }
    return out;
  }

  setBayFill(i, f) {
    this.bayFill[i] = clamp(f, 0, 1);
    this._rebuildActive();
  }
  setColFill(f) {
    this.colFill = clamp(f, 0, 1);
    this._rebuildActive();
  }

  // ---------------------------------------------------------------- visuals
  rebuild() {
    this._rebuildStructure();
    this._rebuildFacade();
    this._rebuildActive();
    this._rebuildColliders();
  }

  _clear(key) {
    if (this[key]) {
      this.group.remove(this[key]);
      this[key].geometry.dispose();
      this[key] = null;
    }
  }

  _rebuildStructure() {
    this._clear('structMesh');
    const g = new GeoBuilder();
    const { cx, cz, w, d, fh } = this;
    // ground slab / foundations
    g.box(w + 1.2, G_SLAB + 0.2, d + 1.2, cx, (G_SLAB - 0.2) / 2, cz, 0x8f8d87);
    const cr = this.coreRect();
    const showFloors = this.level;
    for (let i = 1; i <= showFloors; i++) {
      const enclosed = i <= this.facade;
      const y = this.slabY(i);
      const fresh = i === this.level && this.stage !== 'done';
      g.box(w, SLAB_T, d, cx, y - SLAB_T / 2, cz, fresh ? COL_NEW : COL);
      if (!enclosed || i >= this.facade) {
        // columns of floor i (between slab i-1 and i)
        for (const c of this.cols) g.box(0.5, fh - SLAB_T, 0.5, c.x, this.slabY(i - 1) + (fh - SLAB_T) / 2, c.z, 0xa6a49e);
      }
      if (cr) this._coreWalls(g, cr, this.slabY(i - 1), this.slabY(i), 0x9a9892);
      // balconies for residential
      if (this.balconies && i < this.floors && i % 1 === 0) {
        const n = Math.floor(w / 7);
        for (let k = 0; k < n; k++) {
          const bx = cx - w / 2 + 3.5 + k * 7;
          g.box(3.2, 0.2, 1.4, bx, y - 0.1, cz + d / 2 + 0.7, 0xb8b6af);
          if (i <= this.facade) g.box(3.2, 1.0, 0.06, bx, y + 0.5, cz + d / 2 + 1.37, 0x8fb4c4);
        }
      }
    }
    // roof finishes
    if (this.stage === 'done') {
      const ry = this.slabY(this.floors);
      if (this.roofType === 'pitched') {
        const ridge = Math.min(w, d) * 0.32;
        const along = w > d;
        const c = this.roofColor || 0x5a3a2e;
        if (along) {
          g.box(w + 0.6, 0.22, Math.hypot(d / 2, ridge) + 0.4, cx, ry + ridge / 2, cz - d / 4, c, 0, Math.atan2(ridge, d / 2));
          g.box(w + 0.6, 0.22, Math.hypot(d / 2, ridge) + 0.4, cx, ry + ridge / 2, cz + d / 4, c, 0, -Math.atan2(ridge, d / 2));
        } else {
          g.box(Math.hypot(w / 2, ridge) + 0.4, 0.22, d + 0.6, cx - w / 4, ry + ridge / 2, cz, c, 0, 0, -Math.atan2(ridge, w / 2));
          g.box(Math.hypot(w / 2, ridge) + 0.4, 0.22, d + 0.6, cx + w / 4, ry + ridge / 2, cz, c, 0, 0, Math.atan2(ridge, w / 2));
        }
      } else {
        g.box(w + 0.2, 1.1, 0.25, cx, ry + 0.55, cz - d / 2, 0x8a8a84);
        g.box(w + 0.2, 1.1, 0.25, cx, ry + 0.55, cz + d / 2, 0x8a8a84);
        g.box(0.25, 1.1, d, cx - w / 2, ry + 0.55, cz, 0x8a8a84);
        g.box(0.25, 1.1, d, cx + w / 2, ry + 0.55, cz, 0x8a8a84);
        if (cr) g.box(cr.w, 3.2, cr.d, cr.cx, ry + 1.6, cr.cz, 0xa9a7a1);
      }
      // topping-out tree + flag
      const tx = cx + w * 0.3, tz = cz - d * 0.3;
      const ry2 = this.roofType === 'pitched' ? ry + Math.min(w, d) * 0.32 : ry;
      g.cyl(0.05, 0.05, 3.5, tx, ry2 + 1.75, tz, 0x5a4330, 5);
      g.cyl(0, 0.9, 2.2, tx, ry2 + 3.2, tz, 0x2f6a35, 7);
      g.box(0.9, 0.55, 0.02, tx + 0.48, ry2 + 3.15, tz, 0xc8352a);
    }
    this.structMesh = meshFrom(g);
    this.group.add(this.structMesh);
  }

  _coreWalls(g, cr, y0, y1, color) {
    const t = 0.3, h = y1 - y0 - SLAB_T * 0.5;
    const yc = y0 + h / 2;
    g.box(cr.w, h, t, cr.cx, yc, cr.z0 + t / 2, color);
    g.box(cr.w, h, t, cr.cx, yc, cr.z1 - t / 2, color);
    g.box(t, h, cr.d - 2 * t, cr.x0 + t / 2, yc, cr.cz, color);
    g.box(t, h, cr.d - 2 * t, cr.x1 - t / 2, yc, cr.cz, color);
    g.box(t, h, cr.d - 2 * t, cr.cx, yc, cr.cz, color);
  }

  _rebuildFacade() {
    this._clear('facadeMesh');
    if (this.facade <= 0) return;
    const tex = facadeTextures(this.style, this.done ? 0.45 : 0.06, this.id + 3);
    if (!this.facadeMat) this.facadeMat = new THREE.MeshLambertMaterial({ map: tex.map, emissiveMap: tex.emissive, emissive: 0xffffff, emissiveIntensity: 0 });
    else if (this.done && !this._doneTex) { this._doneTex = true; this.facadeMat.emissiveMap = tex.emissive; this.facadeMat.needsUpdate = true; }
    const b = new GeoBuilder({ uv: true });
    const { cx, cz, w, d } = this;
    const x0 = cx - w / 2 - 0.08, x1 = cx + w / 2 + 0.08, z0 = cz - d / 2 - 0.08, z1 = cz + d / 2 + 0.08;
    const y0 = G_SLAB, y1 = this.slabY(this.facade);
    const uW = 3.0 * FACADE_COLS, vH = this.fh * FACADE_ROWS;
    const v0 = 0, v1 = (y1 - y0) / vH;
    const wall = (ax, az, bx, bz) => {
      const len = Math.hypot(bx - ax, bz - az);
      b.quad(V(ax, y0, az), V(bx, y0, bz), V(bx, y1, bz), V(ax, y1, az), 0xffffff, [0, v0, len / uW, v0, len / uW, v1, 0, v1]);
    };
    wall(x0, z1, x1, z1); wall(x1, z1, x1, z0); wall(x1, z0, x0, z0); wall(x0, z0, x0, z1);
    this.facadeMesh = new THREE.Mesh(b.build(), this.facadeMat);
    this.facadeMesh.castShadow = true;
    this.facadeMesh.receiveShadow = true;
    this.group.add(this.facadeMesh);
  }

  _rebuildActive() {
    this._clear('activeMesh');
    this._clear('rebarMesh');
    this._clear('screenMesh');
    const g = new GeoBuilder();
    const { cx, cz, w, d, fh } = this;
    const r = this.rect;
    const cr = this.coreRect();
    const y0 = this.topY;
    if (this.stage === 'columns' || this.stage === 'deck') {
      const p = this.progress;
      const cagesDone = this.stage === 'columns' ? (p[0] || 0) / Math.max(1, this.needs[0]?.n || 1) : 1;
      const formsDone = this.stage === 'columns' ? (p[1] || 0) >= 1 : true;
      const poured = this.stage === 'deck';
      if (this.structure === 'concrete') {
        this.cols.forEach((c, i) => {
          const frac = (i + 1) / this.cols.length;
          if (poured || (this.colFill > 0 && frac <= this.colFill + 0.001)) {
            g.box(0.5, fh - SLAB_T, 0.5, c.x, y0 + (fh - SLAB_T) / 2, c.z, poured ? 0xa6a49e : COL_NEW);
          } else if (formsDone && frac <= Math.max(cagesDone, 0.999)) {
            g.box(0.72, fh - SLAB_T - 0.1, 0.72, c.x, y0 + (fh - SLAB_T) / 2, c.z, FORM);
            g.box(0.76, 0.08, 0.76, c.x, y0 + fh * 0.3, c.z, EDGE);
            g.box(0.76, 0.08, 0.76, c.x, y0 + fh * 0.7, c.z, EDGE);
          } else if (frac <= cagesDone) {
            for (const [ox, oz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) g.box(0.035, fh - 0.1, 0.035, c.x + ox, y0 + (fh - 0.1) / 2, c.z + oz, 0x7a3f26);
            for (let k = 0.3; k < fh - 0.2; k += 0.35) g.box(0.4, 0.025, 0.4, c.x, y0 + k, c.z, 0x6a3622);
          } else {
            for (const [ox, oz] of [[-0.18, -0.18], [0.18, 0.18]]) g.box(0.035, 0.9, 0.035, c.x + ox, y0 + 0.45, c.z + oz, 0x7a3f26);
          }
        });
      } else if (this.structure === 'steel') {
        const n = this.stage === 'deck' ? 1 : clamp(((p[0] || 0) + (p[1] || 0)) / 3, 0, 1);
        this.cols.forEach((c, i) => {
          if ((i + 1) / this.cols.length <= n + 0.01) g.box(0.35, fh, 0.35, c.x, y0 + fh / 2, c.z, 0x6f7a84);
        });
        if (n > 0.5) {
          for (const c of this.cols) {
            const nb = this.cols.find((o) => Math.abs(o.z - c.z) < 0.1 && o.x > c.x + 0.1 && o.x - c.x < this.colSpacing * 1.5);
            if (nb) g.box(nb.x - c.x, 0.4, 0.22, (c.x + nb.x) / 2, y0 + fh - 0.25, c.z, 0x6f7a84);
          }
        }
      } else if (this.structure === 'precast') {
        const n = this.stage === 'deck' ? 1 : clamp((p[0] || 0) / 2, 0, 1);
        const segs = [[r.x0, r.z0, r.x1, r.z0], [r.x1, r.z0, r.x1, r.z1], [r.x1, r.z1, r.x0, r.z1], [r.x0, r.z1, r.x0, r.z0]];
        segs.forEach((s, i) => {
          if ((i + 1) / 4 > n + 0.01) return;
          const len = Math.hypot(s[2] - s[0], s[3] - s[1]);
          g.box(s[0] === s[2] ? 0.22 : len, fh - SLAB_T, s[0] === s[2] ? len : 0.22, (s[0] + s[2]) / 2, y0 + (fh - SLAB_T) / 2, (s[1] + s[3]) / 2, 0xb6b4ad);
        });
      }
      // core leads by a floor (jump form on top)
      if (cr) {
        const coreTop = this.coreTop;
        if (this.stage === 'deck' || this.colFill > 0.5) this._coreWalls(g, cr, y0, this.slabY(this.level + 1), COL_NEW);
        // jumpform platform
        g.box(cr.w + 1.6, 0.15, cr.d + 1.6, cr.cx, coreTop + 1.2, cr.cz, 0x3b3f44);
        g.box(cr.w + 1.6, 2.4, 0.08, cr.cx, coreTop + 0.1, cr.z0 - 0.8, 0x2b5d8c);
        g.box(cr.w + 1.6, 2.4, 0.08, cr.cx, coreTop + 0.1, cr.z1 + 0.8, 0x2b5d8c);
        g.box(0.08, 2.4, cr.d + 1.6, cr.x0 - 0.8, coreTop + 0.1, cr.cz, 0x2b5d8c);
        g.box(0.08, 2.4, cr.d + 1.6, cr.x1 + 0.8, coreTop + 0.1, cr.cz, 0x2b5d8c);
      }
      // deck formwork + falsework
      if (this.stage === 'deck') {
        const yd = this.slabY(this.level + 1);
        const sp = 2.4;
        for (let x = r.x0 + 1; x < r.x1; x += sp) for (let z = r.z0 + 1; z < r.z1; z += sp) {
          if (cr && cr.contains(x, z)) continue;
          g.box(0.06, fh - SLAB_T - 0.15, 0.06, x, y0 + (fh - SLAB_T - 0.15) / 2, z, PROP);
        }
        for (let x = r.x0 + 1; x < r.x1; x += sp) g.box(0.12, 0.2, d - 0.4, x, yd - SLAB_T - 0.1, cz, EDGE);
        const anyRebar = (this.progress[1] || 0) > 0 || this.structure !== 'concrete';
        g.box(w, 0.05, d, cx, yd - SLAB_T + 0.02, cz, PLY);
        // edge boards
        g.box(w + 0.1, SLAB_T + 0.1, 0.05, cx, yd - SLAB_T / 2, r.z0 - 0.02, 0xa5622a);
        g.box(w + 0.1, SLAB_T + 0.1, 0.05, cx, yd - SLAB_T / 2, r.z1 + 0.02, 0xa5622a);
        g.box(0.05, SLAB_T + 0.1, d + 0.1, r.x0 - 0.02, yd - SLAB_T / 2, cz, 0xa5622a);
        g.box(0.05, SLAB_T + 0.1, d + 0.1, r.x1 + 0.02, yd - SLAB_T / 2, cz, 0xa5622a);
        // poured bays
        const bays = this.bayFillRects();
        for (const b of bays) g.box(b.rect.w, SLAB_T * 0.9 * Math.max(0.15, b.f), b.rect.d, b.rect.cx, yd - SLAB_T + 0.02 + (SLAB_T * 0.9 * Math.max(0.15, b.f)) / 2, b.rect.cz, 0x8b8880);
        if (anyRebar) {
          const rt = rebarTexture();
          if (!this.rebarMat) this.rebarMat = new THREE.MeshLambertMaterial({ map: rt, transparent: true, alphaTest: 0.4, side: THREE.DoubleSide });
          const pg = new THREE.PlaneGeometry(w - 0.3, d - 0.3);
          const uv = pg.attributes.uv;
          for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * (w / 2.2), uv.getY(k) * (d / 2.2));
          this.rebarMesh = new THREE.Mesh(pg, this.rebarMat);
          this.rebarMesh.rotation.x = -Math.PI / 2;
          this.rebarMesh.position.set(cx, yd - SLAB_T + 0.1, cz);
          this.group.add(this.rebarMesh);
        }
      }
      // edge protection around the work surface
      const ye = this.workY;
      const posts = (ax, az, bx, bz) => {
        const len = Math.hypot(bx - ax, bz - az);
        const n = Math.max(1, Math.round(len / 2.4));
        for (let k = 0; k <= n; k++) {
          const t = k / n;
          g.box(0.06, 1.2, 0.06, lerp(ax, bx, t), ye + 0.6, lerp(az, bz, t), EDGE);
        }
        const mx = (ax + bx) / 2, mz = (az + bz) / 2;
        for (const hy of [0.55, 1.15]) g.box(ax === bx ? 0.05 : len, 0.06, ax === bx ? len : 0.05, mx, ye + hy, mz, 0xd33b2c);
        g.box(ax === bx ? 0.04 : len, 0.15, ax === bx ? len : 0.04, mx, ye + 0.08, mz, 0xe8e8e4);
      };
      const e = 0.15;
      posts(r.x0 - e, r.z0 - e, r.x1 + e, r.z0 - e); posts(r.x1 + e, r.z0 - e, r.x1 + e, r.z1 + e);
      posts(r.x1 + e, r.z1 + e, r.x0 - e, r.z1 + e); posts(r.x0 - e, r.z1 + e, r.x0 - e, r.z0 - e);
      // climbing screens (towers/office)
      if (this.screens && this.level >= 2) {
        const sy0 = this.slabY(Math.max(0, this.level - 2)) + 0.4, sy1 = this.slabY(this.level + 1) + 1.2;
        const o = 0.7;
        const sc = this.screenColor || 0x2b5d8c;
        const sh = sy1 - sy0, sm = (sy0 + sy1) / 2;
        g.box(w + 2 * o, sh, 0.12, cx, sm, r.z0 - o, sc); g.box(w + 2 * o, sh, 0.12, cx, sm, r.z1 + o, sc);
        g.box(0.12, sh, d + 2 * o, r.x0 - o, sm, cz, sc); g.box(0.12, sh, d + 2 * o, r.x1 + o, sm, cz, sc);
        for (const fy of [sy0 + 0.2, sm, sy1 - 0.25]) {
          g.box(w + 2 * o + 0.1, 0.35, 0.14, cx, fy, r.z0 - o, 0xf2f2ee); g.box(w + 2 * o + 0.1, 0.35, 0.14, cx, fy, r.z1 + o, 0xf2f2ee);
          g.box(0.14, 0.35, d + 2 * o + 0.1, r.x0 - o, fy, cz, 0xf2f2ee); g.box(0.14, 0.35, d + 2 * o + 0.1, r.x1 + o, fy, cz, 0xf2f2ee);
        }
      }
    }
    // scaffolding (textured shell)
    if (this.scaffold && this.stage !== 'done' && this.level >= 1) {
      const top = this.workY + 1.5;
      const o = 1.3;
      if (!this.scafMat) {
        const t = meshScreenTexture('#9aa0a5');
        this.scafMat = new THREE.MeshLambertMaterial({ map: t, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide });
      }
      const b = new GeoBuilder({ uv: true });
      const x0 = r.x0 - o, x1 = r.x1 + o, z0 = r.z0 - o, z1 = r.z1 + o;
      const quadW = (ax, az, bx, bz) => {
        const len = Math.hypot(bx - ax, bz - az);
        b.quad(V(ax, 0, az), V(bx, 0, bz), V(bx, top, bz), V(ax, top, az), 0xffffff, [0, 0, len / 2.5, 0, len / 2.5, top / 2, 0, top / 2]);
      };
      quadW(x0, z1, x1, z1); quadW(x1, z1, x1, z0); quadW(x1, z0, x0, z0); quadW(x0, z0, x0, z1);
      this.screenMesh = new THREE.Mesh(b.build(), this.scafMat);
      this.group.add(this.screenMesh);
      // ledgers/boards every lift
      for (let y = 2; y < top; y += 2) {
        g.box(x1 - x0, 0.06, 0.6, (x0 + x1) / 2, y, z0 + 0.3, 0xb08a5a); g.box(x1 - x0, 0.06, 0.6, (x0 + x1) / 2, y, z1 - 0.3, 0xb08a5a);
        g.box(0.6, 0.06, z1 - z0, x0 + 0.3, y, (z0 + z1) / 2, 0xb08a5a); g.box(0.6, 0.06, z1 - z0, x1 - 0.3, y, (z0 + z1) / 2, 0xb08a5a);
      }
      for (let x = x0; x <= x1 + 0.01; x += 2.5) { g.box(0.05, top, 0.05, x, top / 2, z0, 0x9aa0a5); g.box(0.05, top, 0.05, x, top / 2, z1, 0x9aa0a5); }
      for (let z = z0; z <= z1 + 0.01; z += 2.5) { g.box(0.05, top, 0.05, x0, top / 2, z, 0x9aa0a5); g.box(0.05, top, 0.05, x1, top / 2, z, 0x9aa0a5); }
    }
    // builder's hoist on the facade
    if (this.hoist && this.level >= 3 && this.stage !== 'done') {
      const hx = r.x0 - 1.8, hz = cz + d * 0.25;
      const top = this.workY + 3;
      this.hoistPos = { x: hx, z: hz, top };
      g.box(0.45, top, 0.45, hx - 0.9, top / 2, hz, 0xd8d8d8);
      for (let y = 1.5; y < top; y += 1.5) g.box(0.5, 0.05, 0.5, hx - 0.9, y, hz, 0x9aa0a5);
      for (let y = this.fh; y < top - 3; y += this.fh * 3) g.box(1.6, 0.1, 0.1, hx, y, hz, 0x9aa0a5);
      g.box(3.2, 0.2, 3.2, hx - 0.2, 0.1, hz, 0x9a9790);
    } else this.hoistPos = null;
    // loading platform
    this.platform = null;
    if ((this.kind === 'tower' || this.kind === 'office' || this.kind === 'hotel') && this.level >= 4 && this.stage !== 'done') {
      const f = clamp(this.facade + 1, 1, this.level - 1);
      const py = this.slabY(f);
      const side = this.platformSide ?? 0;
      let px, pz, pw, pd;
      if (side === 0) { pw = 3.6; pd = 4.0; px = cx + w * 0.22; pz = r.z0 - pd / 2 + 0.3; }
      else { pw = 4.0; pd = 3.6; px = r.x1 + pw / 2 - 0.3; pz = cz - d * 0.2; }
      g.box(pw, 0.12, pd, px, py + 0.06, pz, 0x5d6268);
      const yy = py + 0.06;
      for (const [ax, az, bx, bz] of side === 0 ? [[px - pw / 2, pz - pd / 2, px - pw / 2, pz + pd / 2], [px + pw / 2, pz - pd / 2, px + pw / 2, pz + pd / 2]] : [[px - pw / 2, pz - pd / 2, px + pw / 2, pz - pd / 2], [px - pw / 2, pz + pd / 2, px + pw / 2, pz + pd / 2]]) {
        g.box(ax === bx ? 0.06 : bx - ax, 1.1, ax === bx ? bz - az : 0.06, (ax + bx) / 2, yy + 0.55, (az + bz) / 2, EDGE);
      }
      g.box(side === 0 ? pw : 0.1, 1.6, side === 0 ? 0.1 : pd, side === 0 ? px : px + pw / 2, yy + 0.8, side === 0 ? pz - pd / 2 : pz, 0xf2c418);
      this.platform = { x: px, y: py + 0.12, z: pz, w: pw, d: pd, floor: f };
    }
    if (!g.empty) {
      this.activeMesh = meshFrom(g);
      this.group.add(this.activeMesh);
    }
  }

  bayFillRects() {
    const out = [];
    if (this.stage !== 'deck') return out;
    const n = this.needs.find((x) => x.kind === 'pour');
    if (!n) return out;
    const skips = n.skips;
    const r = this.rect;
    const alongX = r.w >= r.d;
    for (let i = 0; i < skips; i++) {
      const f = this.bayFill[i] || 0;
      if (f <= 0) continue;
      const a = alongX ? lerp(r.x0, r.x1, i / skips) : lerp(r.z0, r.z1, i / skips);
      const b = alongX ? lerp(r.x0, r.x1, (i + Math.min(1, f * 1.0)) / skips) : lerp(r.z0, r.z1, (i + Math.min(1, f)) / skips);
      out.push({ f, rect: alongX ? new Rect(a, r.z0, b, r.z1) : new Rect(r.x0, a, r.x1, b) });
    }
    return out;
  }

  _rebuildColliders() {
    for (const c of this.colliders) this.world.remove(c);
    this.colliders = [];
    const r = this.rect;
    const add = (x0, y0, z0, x1, y1, z1, tag = 'building') => this.colliders.push(this.world.addBox(x0, y0, z0, x1, y1, z1, tag, this));
    // structure solid up to top slab
    add(r.x0, 0, r.z0, r.x1, this.topY, r.z1);
    const cr = this.coreRect();
    const ye = this.workY;
    if (this.stage === 'deck') add(r.x0, this.topY, r.z0, r.x1, this.slabY(this.level + 1), r.z1, 'deck');
    if (this.stage === 'columns' || this.stage === 'deck') {
      if (this.stage === 'columns' && this.structure === 'concrete') {
        const cagesDone = (this.progress[0] || 0) > 0 || (this.progress[1] || 0) > 0 || this.colFill > 0;
        if (cagesDone) for (const c of this.cols) add(c.x - 0.4, this.topY, c.z - 0.4, c.x + 0.4, this.topY + this.fh - SLAB_T, c.z + 0.4, 'column');
      }
      if (cr) add(cr.x0 - 0.8, this.topY, cr.z0 - 0.8, cr.x1 + 0.8, this.coreTop + 1.35, cr.z1 + 0.8, 'core');
      // edge protection rails
      const e = 0.15, t = 0.06;
      add(r.x0 - e - t, ye, r.z0 - e - t, r.x1 + e + t, ye + 1.2, r.z0 - e + t, 'edge');
      add(r.x0 - e - t, ye, r.z1 + e - t, r.x1 + e + t, ye + 1.2, r.z1 + e + t, 'edge');
      add(r.x0 - e - t, ye, r.z0 - e, r.x0 - e + t, ye + 1.2, r.z1 + e, 'edge');
      add(r.x1 + e - t, ye, r.z0 - e, r.x1 + e + t, ye + 1.2, r.z1 + e, 'edge');
      if (this.screens && this.level >= 2) {
        const sy0 = this.slabY(Math.max(0, this.level - 2)) + 0.4, sy1 = this.slabY(this.level + 1) + 1.2, o = 0.7;
        add(r.x0 - o - 0.1, sy0, r.z0 - o - 0.1, r.x1 + o + 0.1, sy1, r.z0 - o + 0.1, 'screen');
        add(r.x0 - o - 0.1, sy0, r.z1 + o - 0.1, r.x1 + o + 0.1, sy1, r.z1 + o + 0.1, 'screen');
        add(r.x0 - o - 0.1, sy0, r.z0 - o, r.x0 - o + 0.1, sy1, r.z1 + o, 'screen');
        add(r.x1 + o - 0.1, sy0, r.z0 - o, r.x1 + o + 0.1, sy1, r.z1 + o, 'screen');
      }
    }
    if (this.stage === 'done') {
      const ry = this.slabY(this.floors);
      if (this.roofType === 'pitched') add(r.x0, ry, r.z0, r.x1, ry + Math.min(this.w, this.d) * 0.3, r.z1, 'roof');
      else {
        add(r.x0 - 0.2, ry, r.z0 - 0.2, r.x1 + 0.2, ry + 1.1, r.z0 + 0.1, 'parapet');
        add(r.x0 - 0.2, ry, r.z1 - 0.1, r.x1 + 0.2, ry + 1.1, r.z1 + 0.2, 'parapet');
        add(r.x0 - 0.2, ry, r.z0, r.x0 + 0.1, ry + 1.1, r.z1, 'parapet');
        add(r.x1 - 0.1, ry, r.z0, r.x1 + 0.2, ry + 1.1, r.z1, 'parapet');
      }
    }
    if (this.scaffold && this.stage !== 'done' && this.level >= 1) {
      const o = 1.3, top = this.workY + 1.5;
      add(r.x0 - o - 0.1, 0, r.z0 - o - 0.1, r.x1 + o + 0.1, top, r.z0 - 0.5, 'scaffold');
      add(r.x0 - o - 0.1, 0, r.z1 + 0.5, r.x1 + o + 0.1, top, r.z1 + o + 0.1, 'scaffold');
      add(r.x0 - o - 0.1, 0, r.z0, r.x0 - 0.5, top, r.z1, 'scaffold');
      add(r.x1 + 0.5, 0, r.z0, r.x1 + o + 0.1, top, r.z1, 'scaffold');
    }
    if (this.platform) {
      const p = this.platform;
      add(p.x - p.w / 2, p.y - 0.15, p.z - p.d / 2, p.x + p.w / 2, p.y, p.z + p.d / 2, 'platform');
    }
    if (this.hoistPos) add(this.hoistPos.x - 1.3, 0, this.hoistPos.z - 0.5, this.hoistPos.x - 0.5, this.hoistPos.top, this.hoistPos.z + 0.5, 'hoist');
  }

  /** Animated parts (builder's hoist cage). */
  update(dt, night) {
    if (this.facadeMat) this.facadeMat.emissiveIntensity = night * (this.done ? 0.95 : 0.35);
    if (this.hoistPos) {
      if (!this.hoistCage) {
        const g = new GeoBuilder();
        g.box(1.5, 2.3, 1.5, 0, 1.15, 0, 0xf2c418);
        g.box(1.3, 1.6, 0.02, 0, 1.3, 0.76, 0x283846);
        g.box(1.55, 0.1, 1.55, 0, 2.35, 0, 0x3b3f44);
        this.hoistCage = meshFrom(g);
        this.group.add(this.hoistCage);
      }
      this.hoistT += dt;
      const top = this.hoistPos.top - 3;
      const cycle = 70, ph = (this.hoistT % cycle) / cycle;
      let y;
      if (ph < 0.15) y = 0.2;
      else if (ph < 0.5) y = lerp(0.2, top, (ph - 0.15) / 0.35);
      else if (ph < 0.65) y = top;
      else y = lerp(top, 0.2, (ph - 0.65) / 0.35);
      this.hoistCage.visible = true;
      this.hoistCage.position.set(this.hoistPos.x, y, this.hoistPos.z);
    } else if (this.hoistCage) this.hoistCage.visible = false;
  }

  serialize() {
    return { id: this.id, level: this.level, stage: this.stage, facade: this.facade, progress: this.progress, bayFill: this.bayFill, colFill: this.colFill, started: this.started };
  }

  dispose() {
    for (const c of this.colliders) this.world.remove(c);
    this.colliders = [];
    this.site.scene.remove(this.group);
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
}
