// Job system: generates work from building stages and runs lift / pour / climb state machines.
import * as THREE from 'three';
import { clamp, lerp, wrapAngle, fmtMass, fmtDistShort, G } from '../core/util.js';
import { Load, LOAD_TYPES } from './loads.js';
import { WIND_STOP, WIND_WARN } from '../world/weather.js';
import { glowTexture } from '../core/textures.js';
import { HOOK_MASS } from '../crane/hook.js';
import { planHeight, HEIGHT } from '../crane/height.js';
import { DIFFICULTY } from './career.js';

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
const POUR_RATE = 0.06; // m3/s
const FILL_RATE = 0.065;

function floorLabel(b, y) {
  const f = Math.round((y - 0.3) / b.fh);
  return f <= 0 ? 'ground' : 'level ' + f;
}

export class Jobs {
  constructor(game) {
    this.g = game;
    this.job = null;
    this.cooldown = 4;
    this.count = 0;
    this.windStop = false;
    this.windT = 0;
    this.calmT = 0;
    this.hornT = 0;
    this.warned = new Map();
    this.miscCounter = 0;
    this.wasteState = { building: null, jobsSince: 0 };
    this.recentStars = [];
    this.cleanups = [];
    this._buildMarkers();
    this._buildPourFx();
    this._buildTagLines();
    const h = game.hook.events;
    h.on('liftoff', (e) => this._onLiftoff(e));
    h.on('landed', (e) => this._onLanded(e));
    h.on('impact', (e) => this._onImpact(e));
    this.crew = null;
    this.climbCollider = null;
  }

  // ---------------------------------------------------------------- crew
  setupCrew() {
    const W = this.g.workers, site = this.g.site;
    W.clear();
    const y0 = 0.08;
    const yard = new THREE.Vector3(site.flatBay.x * 0.6, 0, site.flatBay.z * 0.6);
    const mk = (role, pos, y = y0, name) => { const w = W.add({ pos, role, y, name }); return w; };
    this.crew = {
      banksman: mk('banksman', yard.clone().add(new THREE.Vector3(3, 0, 3)), y0, this.g.radio.name),
      deckBanksman: mk('banksman', yard.clone().add(new THREE.Vector3(-3, 0, 4)), y0, this.g.radio.deckName),
      slingers: [mk('slinger', yard.clone().add(new THREE.Vector3(1, 0, -2))), mk('slinger', yard.clone().add(new THREE.Vector3(-1, 0, -3)))],
      receivers: [mk('slinger', yard.clone().add(new THREE.Vector3(4, 0, -1))), mk('slinger', yard.clone().add(new THREE.Vector3(5, 0, 1)))],
    };
    for (const w of [this.crew.banksman, this.crew.deckBanksman, ...this.crew.slingers, ...this.crew.receivers]) w.crew = true;
    // yard workers & supervisor
    for (let i = 0; i < 4; i++) {
      const s = site.slots[Math.floor(site.rng.next() * site.slots.length)];
      if (!s) break;
      const w = mk(i === 0 ? 'supervisor' : 'worker', new THREE.Vector3(s.x + 2.5, 0, s.z + 1.5));
      w.wanderR = 8;
    }
    // deck gangs on active buildings
    this.deckGangs = new Map();
    for (const b of site.buildings) this._deckGang(b);
  }

  _deckGang(b) {
    const W = this.g.workers;
    if (!b.started || b.done) return;
    let gang = this.deckGangs.get(b);
    if (!gang) {
      gang = [];
      const n = b.w * b.d > 600 ? 4 : 3;
      for (let i = 0; i < n; i++) {
        const w = W.add({ pos: new THREE.Vector3(b.cx + (Math.random() - 0.5) * b.w * 0.6, 0, b.cz + (Math.random() - 0.5) * b.d * 0.6), role: 'worker', y: b.workY });
        if (!w) break;
        w.wanderR = Math.min(b.w, b.d) * 0.3;
        w.pose = Math.random() < 0.6 ? 'work' : 'idle';
        gang.push(w);
      }
      this.deckGangs.set(b, gang);
    }
    for (const w of gang) {
      w.home.set(b.cx + (Math.random() - 0.5) * b.w * 0.5, 0, b.cz + (Math.random() - 0.5) * b.d * 0.5);
      w.homeY = b.workY;
      w.targetY = b.workY;
      if (Math.abs(w.y - b.workY) > 1) { w.y = b.workY; w.pos.copy(w.home); }
    }
  }

  refreshDeckGangs() { for (const b of this.g.site.buildings) this._deckGang(b); }

  _crewTo(list, center, radius, y, face) {
    list.forEach((w, i) => {
      const a = (i / list.length) * Math.PI * 2 + 0.6;
      const p = new THREE.Vector3(center.x + Math.cos(a) * radius, 0, center.z + Math.sin(a) * radius);
      if (Math.abs(w.y - y) > 1.2) w.y = y;
      this.g.workers.walkTo(w, p, y, 1.5);
      w.lookAt = face || center;
      w.busy = true;
    });
  }

  _crewIdle(list) {
    const site = this.g.site;
    list.forEach((w, i) => {
      w.busy = false;
      w.pose = 'idle';
      w.lookAt = null;
      if (w.y > 1) return;
      const p = new THREE.Vector3(site.flatBay.x * 0.55 + i * 1.6, 0, site.flatBay.z * 0.55 + 3 + i);
      this.g.workers.walkTo(w, p, 0.08, 1.2);
    });
  }

  // ---------------------------------------------------------------- markers & fx
  _buildMarkers() {
    const scene = this.g.scene;
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffc21a, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.15, 40), ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.renderOrder = 3;
    scene.add(this.ring);
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xffc21a, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1, 8, 1, true), beamMat);
    this.beam.renderOrder = 3;
    scene.add(this.beam);
    const ghostMat = new THREE.LineBasicMaterial({ color: 0x7fe3ff, transparent: true, opacity: 0.9, depthWrite: false, fog: false });
    this.ghost = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), ghostMat);
    this.ghost.renderOrder = 4;
    scene.add(this.ghost);
    this.arrowTip = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffc21a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    this.arrowTip.scale.set(2.2, 2.2, 1);
    scene.add(this.arrowTip);
    this._hideMarkers();
  }
  _hideMarkers() { this.ring.visible = false; this.beam.visible = false; this.ghost.visible = false; this.arrowTip.visible = false; }

  _showMarker(p, y, size = 1, ghost = null, color = 0xffc21a) {
    if (!this.g.settings.markers) { this._hideMarkers(); return; }
    const t = this.g.time;
    this.ring.visible = true;
    this.ring.position.set(p.x, y + 0.06, p.z);
    const s = size * (1 + 0.08 * Math.sin(t * 4));
    this.ring.scale.set(s, s, s);
    this.ring.material.color.set(color);
    const top = Math.min(this.g.crane.jibY + 8, y + 60);
    this.beam.visible = true;
    this.beam.position.set(p.x, (y + top) / 2, p.z);
    this.beam.scale.set(1 + size * 0.3, top - y, 1 + size * 0.3);
    this.beam.material.color.set(color);
    this.beam.material.opacity = 0.14 + 0.06 * Math.sin(t * 3);
    this.arrowTip.visible = true;
    this.arrowTip.position.set(p.x, y + 0.6, p.z);
    this.arrowTip.material.color.set(color);
    if (ghost) {
      this.ghost.visible = true;
      this.ghost.position.set(p.x, y + ghost.h / 2 + 0.02, p.z);
      this.ghost.scale.set(ghost.w, ghost.h, ghost.d);
      this.ghost.rotation.set(0, ghost.yaw || 0, 0);
    } else this.ghost.visible = false;
  }

  _buildTagLines() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
    this.tagLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xe8e2c8 }));
    this.tagLines.frustumCulled = false;
    this.tagLines.visible = false;
    this.g.scene.add(this.tagLines);
  }

  _updateTagLines(on) {
    const tl = this.tagLines;
    if (!tl) return;
    const hook = this.g.hook, load = hook.load;
    if (!on || !load || hook.mode !== 'suspended') { tl.visible = false; return; }
    const pos = tl.geometry.attributes.position.array;
    const q = load.group.quaternion;
    const corners = [new THREE.Vector3(load.dims.w / 2, -load.dims.h / 2, load.dims.d / 2), new THREE.Vector3(-load.dims.w / 2, -load.dims.h / 2, -load.dims.d / 2)];
    this.crew.receivers.forEach((w, i) => {
      const c = corners[i].clone().applyQuaternion(q).add(load.center);
      const hy = Math.max(w.y + 1.5, Math.min(w.y + 2.3, c.y));
      pos.set([c.x, c.y, c.z, w.pos.x, hy, w.pos.z], i * 6);
    });
    tl.geometry.attributes.position.needsUpdate = true;
    tl.visible = true;
  }

  _buildPourFx() {
    const scene = this.g.scene;
    this.stream = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.2, 1, 8, 1, true), new THREE.MeshLambertMaterial({ color: 0x8b8880 }));
    this.stream.visible = false;
    scene.add(this.stream);
    this.splash = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.12, 14), new THREE.MeshLambertMaterial({ color: 0x86837b }));
    this.splash.visible = false;
    scene.add(this.splash);
  }

  _streamBetween(a, b, w = 1) {
    const len = Math.max(0.05, a.y - b.y);
    this.stream.visible = true;
    this.stream.position.set(a.x, (a.y + b.y) / 2, a.z);
    this.stream.scale.set(w, len, w);
  }

  // ---------------------------------------------------------------- job generation
  get busy() { return !!this.job; }

  _reach() { return { min: this.g.crane.rMin + 0.8, max: this.g.crane.rMax - 1.0 }; }

  _cap(r) { return this.g.crane.capacity(r); }

  /** Clamp a load's mass so the lift is possible (with a margin) between two radii. */
  _fitMass(load, r1, r2, allowHeavy = true) {
    const cap = Math.min(this._cap(r1), this._cap(r2));
    const natural = load.def.mass[1] * 1.2;
    const heavy = allowHeavy && natural >= cap * 0.85 && this.g.rng.chance(0.35);
    const limit = cap * (heavy ? this.g.rng.range(0.88, 0.97) : 0.86);
    if (load.mass > limit) load.mass = Math.max(150, Math.round(limit));
    else if (heavy && load.typeId !== 'skip') load.mass = Math.round(Math.min(natural, Math.max(load.mass, limit * 0.98)));
    load.heavy = load.mass / cap > 0.85;
  }

  /** Current crane height plan; keeps the auto-climb session going until there's proper headroom. */
  heightPlan() {
    const g = this.g;
    let hp = planHeight(g, this.climbSession);
    if (hp.climb === 'auto' || hp.climb === 'needed') this.climbSession = true;
    else if (this.climbSession) { this.climbSession = false; hp = planHeight(g, false); }
    return hp;
  }

  _startBuildings() {
    const bs = this.g.site.buildings;
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (b.started) continue;
      const prev = bs.slice(0, i).filter((x) => x.started);
      if (!prev.length || prev.some((p) => p.level >= 2 || p.done)) {
        b.started = true;
        this.g.site.endGroundworks(b);
        b.rebuild();
        this._deckGang(b);
        this.g.radio.say(`${b.name} is starting today — gang's on the foundations.`, { who: 'Site office' });
        break;
      }
    }
  }

  /** When the laydown is nearly full, surplus stock gets used elsewhere on site. */
  _tidyLaydown() {
    const site = this.g.site;
    const free = site.slots.filter((s) => !s.load && !s.reserved).length;
    if (free >= 3) return;
    const needed = new Set();
    for (const b of site.buildings) for (const n of b.openNeeds()) if (n.load) needed.add(n.load);
    const keep = new Set(['skip', 'wasteSkip', 'cabin', 'container', 'toilet', 'generator', 'digger']);
    let removed = 0;
    for (const l of [...site.loads]) {
      if (removed >= 3) break;
      if (l.state !== 'stock' || l.attached || needed.has(l.typeId) || keep.has(l.typeId)) continue;
      site.removeLoad(l);
      removed++;
    }
  }

  next() {
    const g = this.g, rng = g.rng;
    this._startBuildings();
    this._tidyLaydown();
    // crane height first: climbs (needed, automatic or booked by the player), then a booked climb-down
    // (if the delivery bay is busy, carry on with other work until it frees up)
    const hp = this.heightPlan();
    if (hp.climb) { const cj = this._climbJob(hp); if (cj) return cj; }
    else if (hp.lower) { const lj = this._lowerJob(hp); if (lj) return lj; }
    // wagon waiting to be unloaded
    const fb = g.vehicles.flatbed;
    if (fb && fb.state === 'parked' && fb.loads.length) return this._unloadJob(fb);
    // waste skip cycle
    this.wasteState.jobsSince++;
    if (this.wasteState.building && this.wasteState.jobsSince > 5) {
      const j = this._wasteDownJob();
      if (j) return j;
    }
    const cands = [];
    for (const b of g.site.buildings) {
      if (!b.started) continue;
      if (!b.done) for (const n of b.openNeeds()) cands.push([n.kind === 'pour' ? 2.2 : 3, { b, n }]);
      if (b.facadeFloorAvailable() >= 0) cands.push([b.done ? 3 : 1.2, { b, facade: true }]);
    }
    this.miscCounter++;
    if (this.miscCounter >= 5 && rng.chance(0.55)) {
      this.miscCounter = 0;
      const j = this._miscJob();
      if (j) return j;
    }
    if (!cands.length) {
      const j = this._miscJob();
      if (j) return j;
      return null;
    }
    // a brand-new operator starts with a simple lift, not a multi-skip pour
    const rookie = g.career.d.stats.lifts < 2;
    const pool = rookie && cands.some((c) => c[1].n && c[1].n.kind === 'lift') ? cands.filter((c) => c[1].n && c[1].n.kind === 'lift') : cands;
    const pick = rng.weighted(pool);
    if (pick.facade) return this._facadeJob(pick.b) || this._miscJob();
    if (pick.n.kind === 'pour') return this._pourJob(pick.b, pick.n);
    return this._buildLiftJob(pick.b, pick.n);
  }

  _baseJob(kind, title) {
    return { id: ++this.count, kind, title, phase: 'start', t: 0, started: this.g.time, stats: { minorHits: 0, majorHits: 0, overPeople: 0, sidePull: false, hardLanding: false, overload: false, estop: false, spill: 0, maxSway: 0, err: null, damage: 0 } };
  }

  _pay(load, r1, r2, h, extra = 1) {
    const t = load.mass / 1000;
    const dist = Math.abs(r1 - r2) + 20;
    return Math.round((80 + t * 32 + dist * 1.1 + h * 1.6) * (load.fragile ? 1.35 : 1) * (load.heavy ? 1.3 : 1) * extra * this._diff().pay);
  }

  /** Current difficulty settings (landing accuracy, wind, swing help, pay). */
  _diff() { return DIFFICULTY[this.g.settings.difficulty] || DIFFICULTY.normal; }

  _par(fromP, toP, hUp) {
    const c = this.g.crane;
    const th1 = Math.atan2(-fromP.x, -fromP.z), th2 = Math.atan2(-toP.x, -toP.z);
    const dth = Math.abs(wrapAngle(th2 - th1));
    const dr = Math.abs(Math.hypot(fromP.x, fromP.z) - Math.hypot(toP.x, toP.z));
    const rNow = c.trolley, thNow = c.slew;
    const toPick = Math.abs(wrapAngle(th1 - thNow)) / c.model.slewMax + Math.abs(Math.hypot(fromP.x, fromP.z) - rNow) / c.model.trolleyMax;
    return 70 + toPick * 0.7 + dth / c.model.slewMax + dr / c.model.trolleyMax + hUp / (c.model.hoistFast * 0.7);
  }

  /** Generic lift job builder. */
  _liftJob({ load, dest, title, onDone, why }) {
    const j = this._baseJob('lift', title);
    j.load = load;
    j.dest = dest;
    j.onDone = onDone;
    const rp = Math.hypot(load.center.x, load.center.z), rd = Math.hypot(dest.x, dest.z);
    this._fitMass(load, rp, rd, !load.fragile);
    j.pay = this._pay(load, rp, rd, Math.abs(dest.y - load.bottomY));
    const hUp = Math.max(dest.y, load.topY) + 6 - load.bottomY;
    j.par = this._par(load.center, dest, hUp);
    j.phase = 'toPickup';
    j.origin = { x: load.center.x, y: load.bottomY, z: load.center.z, yaw: load.yaw, state: load.state };
    j.why = why;
    return j;
  }

  _destOnBuilding(b, load, surface = 'work') {
    const spot = b.findSpot(load, this.g.rng, this._reach(), surface);
    if (!spot) return null;
    return { x: spot.x, y: spot.y, z: spot.z, yaw: spot.yaw, tol: 0.9, building: b, label: `${b.name}, ${floorLabel(b, spot.y)}`, kind: 'deck' };
  }

  _destSlot(load) {
    const site = this.g.site;
    const kind = site.slotKindFor(load.typeId, load);
    const slot = site.freeSlot(kind, load);
    if (!slot) return null;
    const alongLong = slot.r.w >= slot.r.d;
    const yaw = load.dims.w >= load.dims.d ? (alongLong ? 0 : Math.PI / 2) : (alongLong ? Math.PI / 2 : 0);
    slot.reserved = true;
    return { x: slot.x, y: 0.08, z: slot.z, yaw, tol: 1.0, slot, label: 'the laydown area', kind: 'slot' };
  }

  _sourceFor(typeId) {
    const site = this.g.site;
    const s = site.stockOf(typeId);
    if (s) return { load: s, from: 'the laydown' };
    return null;
  }

  _orderDelivery(types, why) {
    const v = this.g.vehicles;
    if (v.flatbed) return v.flatbed;
    const truck = v.spawnFlatbed(types, this.g.rng, (t) => this._truckParked(t));
    this.g.radio.say(`Wagon's on its way in with ${types.length > 1 ? 'a mixed load' : LOAD_TYPES[types[0]].name.toLowerCase()}${why ? ' for ' + why : ''}.`, { who: 'Gate' });
    return truck;
  }

  _truckParked(t) {
    this.g.radio.say('Wagon\'s in the bay, ready to unload.', { who: 'Driver' });
    if (this.job && this.job.phase === 'waitDelivery' && this.job.truck === t) {
      const want = this.job.wantType;
      const load = t.loads.find((l) => l.typeId === want) || t.loads[0];
      if (load) {
        const j = this.job;
        const nj = this._liftJob({ load, dest: j.dest, title: j.title, onDone: j.onDone, why: j.why });
        nj.id = j.id;
        nj.started = j.started;
        nj.fromTruck = t;
        if (j.kind === 'climb' || j.isClimb) { nj.kind = 'climb'; nj.isClimb = true; nj.reason = j.reason; }
        this.job = nj;
        this._beginPhase();
      }
    }
  }

  _buildLiftJob(b, n) {
    const g = this.g;
    const typeId = n.load;
    const src = this._sourceFor(typeId);
    const stageKey = b.level + ':' + b.stage;
    const onDone = (job) => {
      // the stage may have moved on while this lift was under way: then it is a leftover, not progress
      const cur = b.needs[n.index];
      const valid = b.level + ':' + b.stage === stageKey && cur && cur.load === typeId && (!job.load || job.load.typeId === typeId);
      if (job.load) {
        job.load.state = 'placed';
        if (valid) {
          job.load.building = b;
          if (!b.placed.includes(job.load)) b.placed.push(job.load);
        } else this._cleanupLater(job.load, 60);
      }
      if (valid) b.completeNeed(n.index);
    };
    const proto = src ? src.load : new Load(typeId, { rng: g.rng.fork('probe' + this.count) });
    let dest = this._destOnBuilding(b, proto);
    if (!dest) {
      // deck is cramped: the gang clears leftovers (anything not part of this stage) and we try again
      this._runCleanups(true);
      const wantedHere = new Set(b.needs.filter((x) => x.load).map((x) => x.load));
      for (const l of [...g.site.loads]) {
        if (l.attached || l.state === 'wasteOn') continue;
        if (b.placed.includes(l) && wantedHere.has(l.typeId)) continue;
        if (b.rect.contains(l.center.x, l.center.z) && l.bottomY > b.topY - 0.5) {
          const k = b.placed.indexOf(l);
          if (k >= 0) b.placed.splice(k, 1);
          g.site.removeLoad(l);
        }
      }
      dest = this._destOnBuilding(b, proto);
    }
    if (!src) proto.dispose(g.scene, g.world);
    if (!dest) {
      // safety net: if a deck truly has no room for this load, the gang hauls it up the hoist by hand
      // after a few tries, so a building can never get stuck waiting for a lift that can't happen
      b._spotFails = (b._spotFails || 0) + 1;
      if (b._spotFails >= 3) {
        b._spotFails = 0;
        g.radio.say(`No room to land the ${LOAD_TYPES[typeId].name.toLowerCase()} on ${b.name} — the gang will take it up the hoist.`, { who: 'Site office' });
        b.completeNeed(n.index);
      }
      return this._miscJob();
    }
    b._spotFails = 0;
    const title = `${LOAD_TYPES[typeId].name} → ${dest.label}`;
    if (src) return this._liftJob({ load: src.load, dest, title, onDone, why: b.name });
    // straight off a wagon (only if no other wagon is already on its way)
    if (g.vehicles.flatbed && !g.vehicles.flatbed.loads.some((l) => l.typeId === typeId)) return null;
    const extras = [typeId];
    const wanted = [];
    for (const ob of g.site.buildings) if (ob.started && !ob.done) for (const on of ob.openNeeds()) if (on.load && on.load !== typeId && !g.site.stockOf(on.load)) wanted.push(on.load);
    if (wanted.length) extras.push(g.rng.pick(wanted));
    const truck = this._orderDelivery(extras, b.name);
    const j = this._baseJob('lift', title + ' (off the wagon)');
    j.phase = 'waitDelivery';
    j.truck = truck;
    j.wantType = typeId;
    j.dest = dest;
    j.onDone = onDone;
    j.why = b.name;
    if (truck.state === 'parked') {
      const load = truck.loads.find((l) => l.typeId === typeId) || truck.loads[0];
      if (load) { const nj = this._liftJob({ load, dest, title: j.title, onDone, why: b.name }); nj.fromTruck = truck; return nj; }
    }
    return j;
  }

  _unloadJob(truck) {
    const load = truck.loads[0];
    const dest = this._destSlot(load);
    if (!dest) {
      // laydown full: send it to a building deck if possible, else let the wagon go
      const b = this.g.site.buildings.find((x) => x.started && !x.done);
      const d2 = b ? this._destOnBuilding(b, load) : null;
      if (!d2) { truck.leave(); return null; }
      // not part of the stage's work: it's left for the gang to clear, so it can never block the deck
      const j = this._liftJob({ load, dest: d2, title: `Unload wagon: ${load.name} → ${d2.label}`, onDone: (job) => { job.load.state = 'placed'; this._cleanupLater(job.load, 90); } });
      j.fromTruck = truck;
      return j;
    }
    const j = this._liftJob({
      load, dest, title: `Unload wagon: ${load.name}`,
      onDone: (job) => {
        const l = job.load;
        l.state = 'stock';
        dest.slot.load = l;
        dest.slot.reserved = false;
        l.slot = dest.slot;
      },
    });
    j.fromTruck = truck;
    j.pay = Math.round(j.pay * 0.85);
    return j;
  }

  _facadeJob(b) {
    const g = this.g;
    const typeId = b.facadeLoad();
    let src = this._sourceFor(typeId);
    if (!src) {
      const truck = this._orderDelivery([typeId, typeId], b.name + ' facade');
      if (truck.state !== 'parked') {
        const j = this._baseJob('lift', `${LOAD_TYPES[typeId].name} → ${b.name} facade`);
        j.phase = 'waitDelivery'; j.truck = truck; j.wantType = typeId;
        const proto = new Load(typeId, { rng: g.rng.fork('fp' + this.count) });
        j.dest = this._facadeDest(b, proto);
        proto.dispose(g.scene, g.world);
        if (!j.dest) return null;
        j.onDone = (job) => this._facadeDone(b, job);
        return j;
      }
      const l = truck.loads.find((x) => x.typeId === typeId) || truck.loads[0];
      src = { load: l };
    }
    const dest = this._facadeDest(b, src.load);
    if (!dest) return null;
    const j = this._liftJob({ load: src.load, dest, title: `${src.load.name} → ${dest.label}`, onDone: (job) => this._facadeDone(b, job) });
    if (src.load.truck) j.fromTruck = src.load.truck;
    return j;
  }

  _cleanupLater(load, secs) { this.cleanups.push({ load, at: this.g.time + secs }); }

  _runCleanups(all = false) {
    const site = this.g.site;
    this.cleanups = this.cleanups.filter((c) => {
      if (!all && this.g.time < c.at) return true;
      if (site.loads.has(c.load) && !c.load.attached) site.removeLoad(c.load);
      return false;
    });
  }

  _platformBusy(b) {
    const p = b.platform;
    if (!p) return true;
    for (const l of this.g.site.loads) if (Math.abs(l.center.x - p.x) < p.w / 2 && Math.abs(l.center.z - p.z) < p.d / 2 && Math.abs(l.bottomY - p.y) < 0.5) return true;
    return false;
  }

  _facadeDest(b, load) {
    if (b.platform && Math.max(load.dims.w, load.dims.d) < 3.6 && !this._platformBusy(b)) {
      const p = b.platform;
      const yaw = p.w >= p.d ? (load.dims.w >= load.dims.d ? 0 : Math.PI / 2) : (load.dims.w >= load.dims.d ? Math.PI / 2 : 0);
      return { x: p.x, y: p.y, z: p.z, yaw, tol: 0.7, building: b, label: `${b.name} loading bay, level ${p.floor}`, kind: 'platform' };
    }
    return this._destOnBuilding(b, load);
  }

  _facadeDone(b, job) {
    const l = job.load;
    l.state = 'placed';
    b.completeFacade();
    // the gang take it inside after a while
    this._cleanupLater(l, 25);
  }

  _miscJob() {
    const g = this.g, site = g.site, rng = g.rng;
    const options = [];
    // waste skip up to an active deck
    const ws = [...site.loads].find((l) => l.typeId === 'wasteSkip' && l.state === 'parked');
    if (ws && !this.wasteState.building) options.push([2, 'wasteUp']);
    // move site equipment between slots
    const movable = [...site.loads].filter((l) => l.state === 'stock' && ['toilet', 'generator', 'cabin', 'container'].includes(l.typeId));
    if (movable.length) options.push([1, 'move']);
    // restock if laydown is thin
    const stockCount = [...site.loads].filter((l) => l.state === 'stock').length;
    if (stockCount < 9 && !g.vehicles.flatbed) options.push([3, 'restock']);
    // fit-out deliveries
    const fit = site.buildings.filter((b) => b.started && !b.done && b.level >= 3);
    if (fit.length) options.push([1.5, 'fitout']);
    if (!options.length) options.push([1, 'restock']);
    const what = rng.weighted(options);
    if (what === 'wasteUp' && ws) {
      const b = rng.pick(site.buildings.filter((x) => x.started && !x.done && x.level >= 1) || []);
      if (b) {
        const dest = this._destOnBuilding(b, ws);
        if (dest) {
          return this._liftJob({
            load: ws, dest, title: `Empty waste skip → ${dest.label}`,
            onDone: (job) => { job.load.state = 'wasteOn'; this.wasteState.building = b; this.wasteState.jobsSince = 0; this.wasteState.load = job.load; },
          });
        }
      }
    }
    if (what === 'move' && movable.length) {
      const l = rng.pick(movable);
      const dest = this._destSlot(l);
      if (dest && Math.hypot(dest.x - l.center.x, dest.z - l.center.z) > 8) {
        const oldSlot = l.slot;
        return this._liftJob({
          load: l, dest, title: `Move the ${l.name.toLowerCase()} across the yard`,
          onDone: (job) => {
            if (oldSlot) oldSlot.load = null;
            dest.slot.load = job.load; dest.slot.reserved = false; job.load.slot = dest.slot; job.load.state = 'stock';
          },
        });
      }
      if (dest) dest.slot.reserved = false;
    }
    if (what === 'fitout' && fit.length) {
      const b = rng.pick(fit);
      const typeId = rng.pick(['plasterboard', 'pipes', 'boards', 'timber', 'steelStair', 'scaffold']);
      const src = this._sourceFor(typeId);
      if (src) {
        const dest = b.platform && Math.max(src.load.dims.w, src.load.dims.d) < 3.6 && !this._platformBusy(b) ? this._facadeDest(b, src.load) : null;
        if (dest) return this._liftJob({ load: src.load, dest, title: `${src.load.name} → ${dest.label}`, onDone: (job) => { job.load.state = 'placed'; this._cleanupLater(job.load, 30); } });
      } else {
        this._orderDelivery([typeId, rng.pick(['plasterboard', 'pipes', 'timber'])], 'fit-out');
      }
    }
    // restock: order a wagon of stage-relevant materials
    if (!g.vehicles.flatbed) {
      const types = [];
      for (const b of site.buildings) for (const n of b.openNeeds ? b.openNeeds() : []) if (n.load) types.push(n.load);
      while (types.length < 3) types.push(rng.pick(['cage', 'rebar', 'tableForm', 'colForm', 'blocks', 'bricks', 'cement', 'mesh', 'scaffold', 'pipes']));
      this._orderDelivery(types.slice(0, 3), 'the laydown');
    }
    return null;
  }

  _wasteDownJob() {
    const st = this.wasteState;
    const l = st.load;
    if (!l || !this.g.site.loads.has(l)) { st.building = null; return null; }
    // it's full now
    l.mass += 1400;
    const site = this.g.site;
    const dest = { x: site.wasteArea.x, y: 0.08, z: site.wasteArea.z, yaw: site.rotK % 2 ? Math.PI / 2 : 0, tol: 1.2, label: 'the waste area', kind: 'waste' };
    const j = this._liftJob({ load: l, dest, title: 'Full waste skip down to the yard', onDone: (job) => { job.load.state = 'parked'; job.load.mass = Math.max(900, job.load.mass - 1400); st.building = null; st.load = null; } });
    // remove from the building's placed list so it is not consumed
    if (st.building) st.building.placed = st.building.placed.filter((x) => x !== l);
    return j;
  }

  _pourJob(b, n) {
    const g = this.g;
    const j = this._baseJob('pour', `Concrete pour: ${b.name} ${b.stage === 'columns' ? 'columns & core' : 'slab'}, ${floorLabel(b, b.stage === 'columns' ? b.slabY(b.level + 1) : b.slabY(b.level + 1))}`);
    j.building = b;
    j.need = n;
    j.skips = n.skips;
    j.done = 0;
    j.targets = b.pourTargets(n.skips, g.rng, this._reach());
    const skip = g.site.skip;
    j.skip = skip;
    const capFull = skip.emptyMass + skip.capacity * 2400;
    // make sure every target is liftable with a full skip; pull targets in if needed
    for (const t of j.targets) {
      const r = Math.hypot(t.x, t.z);
      const rMax = Math.min(this._reach().max, g.crane.model.tipLoad * g.crane.model.jib / (capFull + HOOK_MASS * 0) * 0.97);
      if (r > rMax) { const k = rMax / r; t.x *= k; t.z *= k; }
    }
    j.pay = Math.round((110 + n.skips * 120) * (b.stage === 'columns' ? 1.1 : 1));
    j.par = 140 * n.skips + 60;
    j.phase = this.g.hook.load === skip ? 'toTruck' : 'toSkip';
    if (!g.vehicles.mixer) {
      g.vehicles.spawnMixer(() => g.radio.say('Mixer\'s on the bay, chute\'s out.', { who: 'Driver' }));
      g.radio.say('Ready-mix is on its way, about a minute out.', { who: 'Gate' });
    }
    j.onDone = () => {
      b.completeNeed(n.index);
      const mixer = g.vehicles.mixer;
      if (mixer) setTimeout(() => mixer.leave(), 4000);
    };
    return j;
  }

  _climbJob(hp) {
    const g = this.g, c = g.crane;
    const fb = g.vehicles.flatbed;
    const truck = fb && fb.loads.some((l) => l.typeId === 'mastSection' && g.site.loads.has(l)) ? fb : null;
    const stock = !truck ? g.site.stockOf('mastSection') : null;
    const j = this._baseJob('climb', 'Climb the crane: new mast section to the climbing frame');
    const land = c.climbLandingWorld(new THREE.Vector3());
    j.dest = { x: land.x, y: land.y, z: land.z, yaw: 0, tol: 0.7, label: 'the climbing frame', kind: 'climb' };
    j.onDone = () => {
      // climbing sequence
      j.phase = 'climbing';
    };
    j.isClimb = true;
    j.reason = hp ? hp.climb : 'auto';
    if (!truck && !stock) {
      if (fb) return null;
      const n = clamp(hp ? hp.want : 1, 1, 2);
      const types = n > 1 ? ['mastSection', 'mastSection'] : ['mastSection'];
      const t = g.vehicles.spawnFlatbed(types, g.rng, (tt) => this._truckParked(tt), { mastSection: this._sectionStyle() }, { mastSection: { dims: this._sectionDims() } });
      const what = n > 1 ? 'Two mast sections are' : 'Mast section is';
      g.radio.say(j.reason === 'needed' ? `Hook can't get high enough over the work any more. ${what} on the wagon — we're climbing.`
        : j.reason === 'booked' ? `You wanted more height: ${what.toLowerCase()} on the wagon, climbing gang are getting set up.`
          : `Building's catching the crane up. ${what} on the wagon, climbing gang are getting set up.`, { who: 'Site office' });
      j.truck = t;
      j.wantType = 'mastSection';
      j.phase = 'waitDelivery';
      return j;
    }
    const load = truck ? truck.loads.find((l) => l.typeId === 'mastSection' && g.site.loads.has(l)) : stock;
    const nj = this._liftJob({ load, dest: j.dest, title: j.title, onDone: j.onDone });
    if (truck) nj.fromTruck = truck;
    nj.isClimb = true;
    nj.kind = 'climb';
    nj.reason = j.reason;
    return nj;
  }

  _sectionDims() { const M = this.g.crane.model; return [M.mastW, M.sectionH, M.mastW]; }
  _sectionStyle() { return { color: this.g.crane.livery.main, dims: this._sectionDims() }; }

  /** Climb-down: the gang jacks the top down a section, then the spare section goes down to the yard. */
  _lowerJob() {
    const g = this.g, c = g.crane;
    if (c.climb || g.hook.load || c.sections <= HEIGHT.MIN_SECTIONS) return null;
    const j = this._baseJob('lower', 'Climb the crane down one section');
    j.phase = 'lowering';
    j.isLower = true;
    j.par = 60;
    j.pay = 0;
    return j;
  }

  /** After a climb-down: the freed section sits on the climbing-frame landing, ready to lift down. */
  _spareSectionJob(prev) {
    const g = this.g, c = g.crane;
    this._ensureClimbCollider();
    const land = c.climbLandingWorld(new THREE.Vector3());
    const sec = new Load('mastSection', { rng: g.rng.fork('spare' + this.count), dims: this._sectionDims(), style: this._sectionStyle() });
    sec.setPose(land.x, land.y, land.z, 0);
    sec.state = 'placed';
    g.site.addLoad(sec);
    sec.placeInWorld(g.world);
    let dest = this._destSlot(sec);
    if (!dest) { this._tidyLaydown(); dest = this._destSlot(sec); }
    if (!dest) {
      // laydown's full: the gang strips it down and it goes out on the next wagon
      g.site.removeLoad(sec);
      if (this.climbCollider) { g.world.remove(this.climbCollider); this.climbCollider = null; }
      return null;
    }
    const j = this._liftJob({
      load: sec, dest, title: 'Lift the spare mast section down to the yard',
      onDone: (job) => {
        const l = job.load;
        l.state = 'stock';
        dest.slot.load = l; dest.slot.reserved = false; l.slot = dest.slot;
        if (this.climbCollider) { g.world.remove(this.climbCollider); this.climbCollider = null; }
      },
    });
    j.id = prev.id;
    j.started = prev.started;
    return j;
  }

  // ---------------------------------------------------------------- lifecycle
  start(job) {
    if (!job) return;
    this.job = job;
    const g = this.g;
    g.radio.resetGuide();
    if (job.kind === 'pour') {
      g.radio.say(`Pour's on: ${job.skips} skips for the ${job.building.stage === 'columns' ? 'columns and core' : 'slab'} on ${job.building.name}. Grab the skip.`, {});
    } else if (job.kind === 'lower') {
      g.radio.say('Climbing gang are up the mast to take a section out. Hands off the controls while she comes down.', { who: 'Climbing gang' });
    } else if (job.phase === 'waitDelivery') {
      g.radio.say(`Next up: ${LOAD_TYPES[job.wantType].name.toLowerCase()} for ${job.dest ? job.dest.label : 'the job'}, straight off the wagon when it lands.`, {});
    } else {
      const l = job.load;
      const from = l.state === 'truck' ? 'off the wagon' : l.state === 'stock' ? 'from the laydown' : l.building ? 'from ' + l.building.name : 'from the yard';
      g.radio.say(`Crane, next lift: ${l.name.toLowerCase()}, ${(l.mass / 1000).toFixed(1)} tonnes, ${from} to ${job.dest.label}.${l.heavy ? ' She\'s a heavy one, watch your radius.' : ''}${l.fragile ? ' Glass — gently does it.' : ''}`, {});
    }
    if (job.kind === 'climb' && g.crane.climbFrame.visible) this._ensureClimbCollider();
    this._beginPhase();
    g.hud.jobChanged(job);
  }

  _beginPhase() {
    const j = this.job;
    if (!j) return;
    j.t = 0;
    const g = this.g, crew = this.crew;
    const pickupCrew = () => {
      const l = j.kind === 'pour' ? j.skip : j.load;
      if (!l) return;
      const y = l.state === 'truck' ? 0.08 : l.bottomY;
      const onTruck = l.state === 'truck';
      this._crewTo(crew.slingers, l.center, Math.max(l.dims.w, l.dims.d) / 2 + 1.0, onTruck ? 0.08 : y, l.center);
      const bPos = new THREE.Vector3(l.center.x + 6, 0, l.center.z + 5);
      g.workers.walkTo(crew.banksman, bPos, onTruck ? 0.08 : y, 1.6);
      crew.banksman.lookAt = l.center;
      crew.banksman.busy = true;
      crew.banksman.pose = 'signal';
    };
    const destCrew = (dest) => {
      if (!dest) return;
      const p = new THREE.Vector3(dest.x, 0, dest.z);
      const y = dest.y;
      for (const w of crew.receivers) { if (Math.abs(w.y - y) > 1.2) { w.y = y; w.pos.set(dest.x + 3, 0, dest.z + 3); } }
      this._crewTo(crew.receivers, p, 2.6, y, p);
      const db = crew.deckBanksman;
      if (Math.abs(db.y - y) > 1.2) { db.y = y; db.pos.set(dest.x - 4, 0, dest.z - 4); }
      g.workers.walkTo(db, new THREE.Vector3(dest.x - 4.5, 0, dest.z + 4), y, 1.4);
      db.lookAt = p; db.busy = true; db.pose = 'signal';
    };
    switch (j.phase) {
      case 'toPickup': case 'toSkip': pickupCrew(); break;
      case 'travel': case 'toPour': case 'toTruck': {
        const d = j.kind === 'pour' ? (j.phase === 'toTruck' ? { x: g.site.skipSpot.x, y: 0.08, z: g.site.skipSpot.z } : j.targets[j.done]) : j.dest;
        destCrew(d);
        if (j.phase === 'travel' || j.phase === 'toPour') this._crewIdle(crew.slingers);
        break;
      }
      default: break;
    }
  }

  _complete() {
    const j = this.job, g = this.g;
    const s = j.stats;
    s.time = g.time - j.started;
    // cheat: bumps, swings over people and hard landings don't count
    if (g.cheats.noPenalty) Object.assign(s, { minorHits: 0, majorHits: 0, overPeople: 0, sidePull: false, hardLanding: false, overload: false, estop: false, spill: 0, damage: 0 });
    // score
    let mult = 1;
    const notes = [];
    if (s.err != null) {
      if (s.err < 0.12) { mult += 0.3; notes.push('pinpoint'); }
      else if (s.err < 0.3) mult += 0.18;
      else if (s.err < 0.6) mult += 0.08;
      else mult -= 0.04;
    }
    if (s.maxSway < 1.2) { mult += 0.15; notes.push('silky smooth'); }
    else if (s.maxSway < 3.5) mult += 0.07;
    else if (s.maxSway > 10) { mult -= 0.12; notes.push('swinging'); }
    const tf = s.time / j.par;
    if (tf < 0.55) { mult += 0.2; notes.push('quick'); } else if (tf < 0.85) mult += 0.1; else if (tf > 1.7) mult -= 0.1;
    mult -= s.minorHits * 0.05 + s.majorHits * 0.18 + s.overPeople * 0.15 + (s.sidePull ? 0.1 : 0) + (s.hardLanding ? 0.1 : 0) + (s.overload ? 0.12 : 0) + (s.estop ? 0.05 : 0) + s.spill * 0.04;
    mult = clamp(mult, 0.25, 1.8);
    if (g.cheats.fiveStar) mult = 1.8; // cheat: every lift is perfect
    const stars = mult >= 1.42 ? 5 : mult >= 1.22 ? 4 : mult >= 1.0 ? 3 : mult >= 0.7 ? 2 : 1;
    const pay = Math.max(20, Math.round(j.pay * mult - s.damage));
    const xp = Math.round(j.pay * 0.5 * (0.5 + stars * 0.22));
    const C = g.career, st = C.d.stats;
    C.earn(pay, xp);
    st.lifts += j.kind === 'pour' ? 0 : 1;
    if (j.load) st.tonnes += j.load.mass / 1000;
    st.stars += stars; st.rated += 1;
    if (s.err != null) st.best = Math.min(st.best, s.err);
    if (stars === 5) { st.fiveStars++; C.d.streak5++; } else C.d.streak5 = 0;
    if (j.kind === 'pour') { st.pours++; st.concrete += j.skips * g.site.skip.capacity; C.unlock('pour'); if (st.pours >= 25) C.unlock('pour25'); }
    if (j.load && j.load.fragile && s.damage === 0) { st.fragileOK++; if (st.fragileOK >= 10) C.unlock('glass'); }
    if (st.lifts >= 1) C.unlock('first');
    if (st.lifts >= 10) C.unlock('lifts10');
    if (st.lifts >= 100) C.unlock('lifts100');
    if (st.lifts >= 500) C.unlock('lifts500');
    if (st.tonnes >= 100) C.unlock('tonnes100');
    if (st.tonnes >= 1000) C.unlock('tonnes1000');
    if (s.err != null && s.err < 0.1) C.unlock('perfect');
    if (C.d.streak5 >= 5) C.unlock('five5');
    if (s.maxSway < 1 && j.kind === 'lift') C.unlock('smooth');
    if (tf < 0.5) C.unlock('speed');
    if (j.load && j.load.heavy && j.peakRatio > 0.95) C.unlock('heavy');
    const hr = g.hour % 24;
    if (hr < 5) C.unlock('night');
    if ((g.weather.snow || 0) > 0.5 && j.kind !== 'pour') C.unlock('snow');
    g.audio.cash();
    this.lastDone = { title: j.title, pay, stars, mult: +mult.toFixed(2), par: Math.round(j.par), time: Math.round(s.time), err: s.err, sway: +s.maxSway.toFixed(1), hits: s.minorHits + '/' + s.majorHits, people: s.overPeople, side: s.sidePull, hard: s.hardLanding, over: s.overload };
    g.hud.jobDone({ title: j.title, pay, stars, notes, stats: s, kind: j.kind });
    const praise = stars >= 5 ? ['Spot on, lovely job.', 'Textbook. Cheers.', 'Perfect, couldn\'t have done it better myself.'] : stars >= 4 ? ['Nice one.', 'Good lift, cheers.', 'That\'ll do nicely.'] : stars >= 3 ? ['That\'s landed. Thanks.', 'Sound, cheers.', 'Grand, that\'s done.'] : ['Bit rough that one, mind the swing.', 'Easy does it next time, eh?', 'That was a bit lively up there.'];
    g.radio.say((j.kind === 'pour' ? 'Pour\'s finished. ' : '') + g.rng.pick(praise) + ' Hook\'s free.', { who: j.kind === 'pour' ? g.radio.deckName : undefined });
    if (j.onDone) j.onDone(j);
    this._crewIdle([...this.crew.slingers, ...this.crew.receivers, this.crew.banksman, this.crew.deckBanksman]);
    this.job = null;
    this.cooldown = 4 + g.rng.range(0, 3);
    this.warned.clear();
    this._hideMarkers();
    this._updateTagLines(false);
    g.hook.guide = null;
    g.hud.jobChanged(null);
    if (j.fromTruck && j.fromTruck.state === 'parked' && j.fromTruck.loads.length === 0) setTimeout(() => j.fromTruck.leave(), 2500);
    g.onJobComplete(j);
  }

  /** Debug/test helper: instantly finish the current job (or start the next). */
  debugComplete() {
    const g = this.g, j = this.job;
    if (!j) {
      this._runCleanups(true);
      const nj = this.next();
      if (nj) { this.start(nj); return 'started:' + nj.kind; }
      for (const t of g.vehicles.trucks) if (t.state === 'arriving') { t.s = t.length; t._place(); t._park(); }
      return 'nojob';
    }
    if (j.phase === 'waitDelivery') {
      const t = j.truck;
      if (t && t.state !== 'parked') { t.s = t.length; t._place(); t._park(); }
      if (this.job === j) { this.job = null; this.cooldown = 0; }
      return 'truck';
    }
    if (g.hook.load) { g.hook.load.setAttachedVisual(false); g.hook.detach(); }
    if (j.kind === 'pour') {
      const b = j.building;
      if (b.stage === 'deck') { for (let i = 0; i < j.skips; i++) b.bayFill[i] = 1; } else b.colFill = 1;
      j.skip.state = 'parked';
      j.stats.err = 0.2;
      this._complete();
      return 'pour';
    }
    if (j.kind === 'climb' || j.isClimb) {
      if (j.load) {
        const t = j.load.truck;
        if (t) { t.removeLoad(j.load); if (!t.loads.length && t.state === 'parked') t.leave(); }
        g.site.removeLoad(j.load);
      }
      if (g.crane.climb) { g.crane.climbOffset = 0; g.crane.climb = null; }
      g.crane.sections++;
      g.crane._updateMast();
      g.onCraneClimbed();
      j.onDone = null;
      this._complete();
      return 'climb';
    }
    if (j.kind === 'lower') {
      if (g.crane.climb) { g.crane.climbOffset = 0; g.crane.climb = null; }
      g.crane.sections--;
      g.crane._updateMast();
      g.onCraneClimbed(-1);
      this.job = null;
      this.cooldown = 1;
      g.hud.jobChanged(null);
      return 'lower';
    }
    const l = j.load, d = j.dest;
    if (!l || !d) { this.job = null; return 'skip'; }
    if (l.truck) l.truck.removeLoad(l);
    if (l.slot && l.slot.load === l) { l.slot.load = null; l.slot = null; }
    l.setPose(d.x, d.y, d.z, d.yaw);
    l.placeInWorld(g.world);
    l.state = 'placed';
    j.stats.err = 0.1;
    this._complete();
    return 'lift';
  }

  /** Player cancels the current job from the menu (load must not be in the air). */
  cancel() {
    const g = this.g, j = this.job;
    if (!j) return 'none';
    if (g.hook.mode === 'suspended') return 'airborne';
    if (g.crane.climb) return 'climbing';
    if (g.hook.load) {
      const l = g.hook.load;
      l.setAttachedVisual(false);
      g.hook.detach();
      if (j.kind === 'pour' || l.typeId === 'skip') { l.state = 'parked'; l.setVolume(0); }
      else if (l.state !== 'truck' && l.state !== 'stock') l.state = 'stock';
    }
    if (j.dest && j.dest.slot) j.dest.slot.reserved = false;
    // a cancelled climb / climb-down that the player booked is un-booked
    if ((j.isClimb && j.reason === 'booked') || j.kind === 'lower') g.craneTarget = g.crane.sections;
    this.job = null;
    this.cooldown = 6;
    this._hideMarkers();
    this.stream.visible = false;
    this.splash.visible = false;
    g.audio.setPour(false);
    g.hook.guide = null;
    this._crewIdle([...this.crew.slingers, ...this.crew.receivers, this.crew.banksman, this.crew.deckBanksman]);
    g.hud.jobChanged(null);
    g.radio.say('No bother, we\'ll re-plan that one. Stand by for the next lift.', { who: 'Site manager' });
    return 'ok';
  }

  /** Abort current job (e.g. new site). */
  abort() {
    const j = this.job;
    if (!j) return;
    if (this.g.hook.load) {
      this.g.hook.detach();
    }
    this.job = null;
    this._hideMarkers();
    this.stream.visible = false;
    this.splash.visible = false;
    this.g.audio.setPour(false);
  }

  _ensureClimbCollider() {
    const c = this.g.crane;
    const p = c.climbLandingWorld(new THREE.Vector3());
    if (this.climbCollider) this.g.world.remove(this.climbCollider);
    this.climbCollider = this.g.world.addBox(p.x - 1.8, p.y - 0.3, p.z - 1.3, p.x + 1.8, p.y, p.z + 1.3, 'climbframe', c);
  }

  // ---------------------------------------------------------------- events
  _onLiftoff(e) {
    const j = this.job, g = this.g;
    if (!j) return;
    if (e.offset > 1.2) {
      j.stats.sidePull = true;
      g.radio.say('Whoa — you weren\'t plumb over it! Never side-pull a load.', { urgent: true });
      g.hud.toast('Side pull: hook wasn\'t over the load', 'bad');
    }
    const l = e.load;
    if (l.truck) { l.truck.removeLoad(l); }
    if (l.slot) { if (l.slot.load === l) l.slot.load = null; l.slot = null; }
    if (l.building && l.state !== 'wasteOn') { /* stays referenced */ }
    if (j.kind === 'pour') {
      if (j.phase === 'filling') { j.stats.spill++; g.radio.say('Hang on, she\'s not full yet!', { urgent: true }); j.phase = 'toTruck'; this.g.vehicles.mixer && (this.g.vehicles.mixer.discharging = false); }
      return;
    }
    if (j.phase === 'takeWeight' || j.phase === 'landing' || j.phase === 'travel') {
      if (j.phase === 'takeWeight') g.radio.say(g.rng.pick(['She\'s up. Take her away.', 'All clear, up you go.', 'Load\'s free, away you go.']), {});
      j.phase = 'travel';
      j.landedOnce = false;
      this._beginPhase();
    } else if (j.phase === 'landed' || j.phase === 'unhooking') {
      g.radio.say('Hold it! We\'re still hooked on — back down.', { urgent: true });
      j.phase = 'travel';
    }
  }

  _onLanded(e) {
    const j = this.job, g = this.g;
    const hard = e.vy > 0.55;
    g.audio.thud(clamp(e.vy, 0.2, 1.2));
    if (!j) return;
    if (hard) {
      j.stats.hardLanding = true;
      g.hud.toast('Hard landing!', 'bad');
      g.radio.say('Easy! You nearly put it through the floor!', { urgent: true });
      if (e.load.fragile) { j.stats.damage += 400; g.hud.toast('Fragile load damaged — $400 deducted', 'bad'); }
    }
    if (j.kind === 'pour') return;
    if (j.phase !== 'travel' && j.phase !== 'landing') return;
    const l = e.load, d = j.dest;
    const err = Math.hypot(l.center.x - d.x, l.center.z - d.z);
    const dy = Math.abs(l.bottomY - d.y);
    if (dy < 0.4 && err < d.tol * this._diff().tol) {
      j.stats.err = err;
      j.phase = 'landed';
      j.t = 0;
      // crew nudges it onto the mark
      j.snap = { from: l.center.clone(), yawFrom: l.yaw, t: 0 };
      g.radio.say(err < 0.25 ? 'Landed. Bang on the mark. Slack off.' : 'Landed, we\'ll knock it over. Slack off the hook.', { who: d.kind === 'deck' || d.kind === 'platform' || d.kind === 'climb' ? g.radio.deckName : undefined });
    } else if (dy < 0.6 && err < 3.5) {
      g.radio.say('That\'s a bit out. Pick it up and put it back on the mark.', { who: g.radio.deckName });
    } else if (!j.landedOnce) {
      g.radio.say('That\'s not where it\'s going! Pick it back up.', { urgent: true });
    }
    j.landedOnce = true;
  }

  _onImpact(e) {
    const g = this.g, j = this.job;
    const sev = e.speed;
    g.audio.clang(clamp(sev, 0.3, 1.4));
    g.cameraShake = Math.min(1, (g.cameraShake || 0) + sev * 0.4);
    const tag = e.collider ? e.collider.tag : 'ground';
    if (!j) return;
    if (e.kind === 'hook' && sev < 1.0) return;
    if (sev > 0.9) {
      j.stats.majorHits++;
      g.career.d.stats.collisions++;
      g.radio.say(g.rng.pick(['STOP STOP STOP!', 'WHOA! Stop!', 'Bloody hell, STOP!']), { urgent: true });
      g.hud.toast(`Collision with ${tagName(tag)}!`, 'bad');
      if (e.load && e.load.fragile) { j.stats.damage += 600; g.hud.toast('Glass damaged — $600 deducted', 'bad'); }
      if (sev > 1.6) this._incident('Serious collision');
      g.input.haptic(80);
    } else if (sev > 0.3) {
      j.stats.minorHits++;
      g.radio.say(g.rng.pick(['Careful, you clipped it.', 'Mind it! You\'re touching.', 'Easy, you\'re catching the ' + tagName(tag) + '.']), {});
      g.input.haptic(30);
    }
  }

  _incident(what) {
    const g = this.g;
    if (g.cheats.noPenalty) return;
    g.career.d.stats.incidents++;
    g.site.resetSafetyBoard();
    g.hud.toast(`${what} — safety board reset to 0 days`, 'bad');
  }

  // ---------------------------------------------------------------- per-frame
  update(dt) {
    const g = this.g;
    this.hornT = Math.max(0, this.hornT - dt);
    if (this.cleanups.length) this._runCleanups();
    // wind
    const wj = g.weather.speedAt(g.crane.jibY);
    if (!this.windStop) {
      if (wj > WIND_STOP) { this.windT += dt; if (this.windT > 5) { this.windStop = true; this.windT = 0; g.radio.say('Anemometer\'s over 72 k. That\'s it, we\'re winded off — get anything on the hook down safe.', { urgent: true, who: 'Site office' }); g.career.unlock('storm'); g.hud.windStop(true); } }
      else this.windT = Math.max(0, this.windT - dt);
      if (wj > WIND_WARN && !this._windWarned) { this._windWarned = true; g.radio.say('Wind\'s picking up, keep an eye on the anemometer.', { who: 'Site office' }); }
      if (wj < WIND_WARN - 3) this._windWarned = false;
    } else {
      if (wj < WIND_STOP - 4) { this.calmT += dt; if (this.calmT > 20) { this.windStop = false; this.calmT = 0; g.radio.say('Wind\'s dropped off. Back to work, lads.', { who: 'Site office' }); g.hud.windStop(false); } }
      else this.calmT = 0;
    }
    if (!this.job) {
      this._hideMarkers();
      if (this.windStop || g.crane.climb) return;
      this.cooldown -= dt;
      if (this.cooldown <= 0) {
        const j = this.next();
        if (j) this.start(j);
        else this.cooldown = 6;
      }
      return;
    }
    const j = this.job;
    j.t += dt;
    const hook = g.hook, crane = g.crane;
    if (crane.lmi.over && hook.mode === 'suspended' && !j._overT) { j._overT = true; j.stats.overload = true; g.hud.toast('Overload — moment limiter tripped', 'bad'); g.radio.say('LMI\'s tripped! Trolley in, trolley in!', { urgent: true }); }
    if (hook.mode === 'suspended') {
      j.stats.maxSway = Math.max(j.stats.maxSway, hook.sway || 0);
      j.peakRatio = Math.max(j.peakRatio || 0, crane.lmi.ratio);
      this._checkPeople(dt);
    }
    if (crane.estop) j.stats.estop = true;
    if (j.kind === 'pour') this._updatePour(dt);
    else this._updateLift(dt);
    g.hud.jobUpdate(j, this.status);
  }

  _hookTarget(load) {
    const top = load.topWorld(_v);
    return { p: top.clone(), y: top.y + Math.max(0.35, load.rig.sv - 0.12) };
  }

  _pickupLogic(dt, load, onHooked, label = 'Hook on') {
    const g = this.g, hook = g.hook, crane = g.crane, j = this.job;
    const ht = this._hookTarget(load);
    const H = hook.saddle;
    const horiz = Math.hypot(H.x - ht.p.x, H.z - ht.p.z);
    const dy = ht.y - H.y;
    const sig = g.radio.guide(crane, H, ht.p, dy, 'pickup', { tolH: 0.9, tolV: 0.9 });
    this.crew.banksman.signal = sig;
    this.status = { step: 'Go to pickup', target: ht.p, targetY: ht.y, horiz, dy: -dy, label: load.name };
    this._showMarker(ht.p, load.bottomY, Math.max(load.dims.w, load.dims.d) * 0.55 + 0.5, null, 0xffc21a);
    j.spd = (j.spd ?? 0) + (Math.hypot(hook.V.x, hook.V.z) - (j.spd ?? 0)) * Math.min(1, dt * 3);
    // slingers grab and steady the hook block once it is low enough to reach
    hook.guide = hook.mode === 'free' && horiz < 3.2 && dy > -1.6 && dy < 1.8 ? { steady: true, k: 0, yaw: 0 } : null;
    const okH = horiz < 1.4, okV = dy > -1.0 && dy < 0.6;
    if (hook.mode === 'free' && okH && okV && j.spd < 0.9) {
      j.holdT = (j.holdT || 0) + dt;
      if (j.holdT > 0.7) {
        j.holdT = 0;
        j.phase = j.phase === 'toSkip' ? 'slingSkip' : 'slinging';
        j.t = 0;
        hook.guide = null;
        g.audio.chain();
        g.radio.say(g.rng.pick(['Hold it there, hooking on.', 'Stop there. Slinging up.', 'That\'s it, hold. Putting the chains on.']), {});
        for (const w of this.crew.slingers) w.pose = 'work';
      }
    } else j.holdT = Math.max(0, (j.holdT || 0) - dt * 2);
    if (dy < -1.0 && horiz < 1.5 && hook.slack) {
      if (!j._tooLowT || g.time - j._tooLowT > 6) { j._tooLowT = g.time; g.radio.say('Whoa, you\'re sat on it! Up a touch.', {}); }
    }
  }

  _slingLogic(dt, load, dur, onDone) {
    const g = this.g, hook = g.hook, j = this.job;
    const ht = this._hookTarget(load);
    const horiz = Math.hypot(hook.saddle.x - ht.p.x, hook.saddle.z - ht.p.z);
    this.status = { step: 'Slinging…', progress: clamp(j.t / dur, 0, 1), label: load.name };
    this._showMarker(ht.p, load.bottomY, Math.max(load.dims.w, load.dims.d) * 0.55 + 0.5, null, 0x3fd27a);
    if (horiz > 2.4 || hook.mode !== 'free') {
      if (!j._moveWarn || g.time - j._moveWarn > 4) { j._moveWarn = g.time; g.radio.say('Hold still! We\'re trying to hook on.', { urgent: true }); }
      j.t = Math.max(0, j.t - dt * 2);
      return;
    }
    if (j.t >= dur) {
      hook.attach(load);
      load.setAttachedVisual(true);
      g.audio.chain();
      for (const w of this.crew.slingers) { w.pose = 'idle'; const away = new THREE.Vector3().subVectors(w.pos, load.center).setY(0).normalize().multiplyScalar(4); g.workers.walkTo(w, w.pos.clone().add(away), w.y, 1.4); w.lookAt = load.center.clone(); }
      onDone();
    }
  }

  _updateLift(dt) {
    const g = this.g, j = this.job, hook = g.hook, crane = g.crane;
    if (j.phase === 'waitDelivery') {
      const t = j.truck;
      this.status = { step: 'Waiting for the wagon', label: t ? (t.state === 'parked' ? 'Wagon in the bay' : 'Wagon arriving…') : '' };
      if (t && t.state === 'parked' && j.kind !== 'climb' && !j._swapped) { j._swapped = true; this._truckParked(t); }
      if (t && t.state === 'parked' && j.kind === 'climb') {
        const load = t.loads.find((l) => l.typeId === 'mastSection');
        if (load) {
          const nj = this._liftJob({ load, dest: j.dest, title: j.title, onDone: j.onDone });
          nj.fromTruck = t; nj.isClimb = true; nj.kind = 'climb'; nj.id = j.id; nj.reason = j.reason;
          this.job = nj;
          this._beginPhase();
        }
      }
      if (t && t.state === 'gone') { this.job = null; this.cooldown = 2; }
      this._hideMarkers();
      return;
    }
    if (j.phase === 'climbing') {
      this.status = { step: 'Climbing the crane', progress: crane.climb ? clamp(crane.climb.t / crane.climb.dur, 0, 1) : 1, label: 'Hands off the controls' };
      this._hideMarkers();
      if (!j._climbStarted) {
        j._climbStarted = true;
        const sec = j.load;
        g.radio.say('Section\'s in the frame. Climbing gang\'s jacking — hands off the controls.', { who: 'Climbing gang' });
        crane.startClimb(() => {
          if (sec) g.site.removeLoad(sec);
          if (this.climbCollider) { g.world.remove(this.climbCollider); this.climbCollider = null; }
          g.career.d.stats.climbs++;
          g.career.unlock('climb');
          g.radio.say(`Climb complete. Hook height is now ${Math.round(crane.pivotY - crane.ropeMin)} metres.`, { who: 'Climbing gang' });
          g.onCraneClimbed();
          j.phase = 'climbDone';
        });
      }
      return;
    }
    if (j.phase === 'climbDone') { this.job.onDone = null; this._complete(); return; }
    if (j.phase === 'lowering') {
      this.status = { step: 'Climbing the crane down', progress: crane.climb ? clamp(crane.climb.t / crane.climb.dur, 0, 1) : 0, label: 'Hands off the controls' };
      this._hideMarkers();
      if (!j._lowerStarted) {
        if (hook.load) { this.job = null; this.cooldown = 3; return; }
        j._lowerStarted = true;
        crane.startClimb(() => {
          g.career.d.stats.climbs++;
          g.radio.say(`She's down a section. Jib's at ${Math.round(crane.jibY)} metres now — spare section's on the frame, bring it down to the yard.`, { who: 'Climbing gang' });
          g.onCraneClimbed(-1);
          j.phase = 'lowerDone';
        }, -1);
      }
      return;
    }
    if (j.phase === 'lowerDone') {
      const nj = this._spareSectionJob(j);
      if (nj) { this.job = nj; this._beginPhase(); g.hud.jobChanged(nj); }
      else { j.onDone = null; this.job = null; this.cooldown = 3; g.hud.jobChanged(null); }
      return;
    }
    const load = j.load;
    if (!load || !g.site.loads.has(load)) { this.job = null; this.cooldown = 3; return; }
    switch (j.phase) {
      case 'toPickup':
        this._pickupLogic(dt, load);
        break;
      case 'slinging':
        this._slingLogic(dt, load, load.rig.kind === 'none' ? 3 : 5, () => {
          j.phase = 'takeWeight';
          g.radio.say(g.rng.pick(['Hooked on. Take the weight… slowly.', 'All hooked up. Take the strain, nice and gentle.', 'You\'re on. Up slowly and take the weight.']), {});
        });
        break;
      case 'takeWeight': {
        const ht = this._hookTarget(load);
        this.status = { step: 'Take the weight', label: `${fmtMass(hook.netKg)} / ${fmtMass(load.mass)}`, progress: clamp(hook.netKg / load.mass, 0, 1) };
        this._showMarker(ht.p, load.bottomY, Math.max(load.dims.w, load.dims.d) * 0.55 + 0.5, null, 0x3fd27a);
        g.radio.guide(crane, hook.saddle, ht.p, 3, 'pickup', { tolH: 0.8, tolV: 99 });
        this.crew.banksman.signal = 'hoist';
        if (crane.lmi.cut && hook.slingsTaut && (!j._cutT || g.time - j._cutT > 8)) { j._cutT = g.time; g.radio.say('She\'s not coming — the limiter\'s cut you out. Too heavy at that radius.', { urgent: true }); }
        break;
      }
      case 'travel': case 'landing': {
        const d = j.dest;
        const P = load.center;
        const horiz = Math.hypot(P.x - d.x, P.z - d.z);
        const dy = d.y + load.dims.h / 2 - P.y;
        const near = horiz < 8;
        if (near && j.phase === 'travel') j.phase = 'landing';
        if (!near && j.phase === 'landing') j.phase = 'travel';
        const sig = g.radio.guide(crane, P, d, dy, 'drop', { tolH: d.tol * this._diff().tol * 0.6, tolV: 0.35, who: d.kind === 'slot' || d.kind === 'waste' ? undefined : g.radio.deckName });
        this.crew.deckBanksman.signal = sig;
        this.crew.banksman.signal = sig;
        this.status = { step: hook.mode === 'resting' ? 'Lift it back up' : near ? 'Land the load' : 'Take it to the drop', target: d, targetY: d.y, horiz, dy: P.y - load.dims.h / 2 - d.y, label: d.label };
        this._showMarker(d, d.y, Math.max(load.dims.w, load.dims.d) * 0.55 + 0.4, { w: load.dims.w, h: load.dims.h, d: load.dims.d, yaw: d.yaw }, 0x7fe3ff);
        // tag-line guidance from the receiving crew when close
        const above = P.y - load.dims.h / 2 - d.y;
        if (hook.mode === 'suspended' && horiz < 4 && above < 4.5) {
          hook.guide = { yaw: d.yaw, k: 1.2, steady: above < 2.5 && horiz < 2.5 };
          for (const w of this.crew.receivers) w.pose = above < 3 ? 'guide' : 'idle';
          this._updateTagLines(above < 3.5);
        } else {
          hook.guide = null;
          this._updateTagLines(false);
        }
        break;
      }
      case 'landed': {
        this._updateTagLines(false);
        // crew nudges the load onto the exact mark
        const d = j.dest;
        if (j.snap && j.snap.t < 1) {
          j.snap.t = Math.min(1, j.snap.t + dt * 0.9);
          const k = j.snap.t;
          load.center.x = lerp(j.snap.from.x, d.x, k);
          load.center.z = lerp(j.snap.from.z, d.z, k);
          load.yaw = j.snap.yawFrom + wrapAngle(d.yaw - j.snap.yawFrom) * k;
          load.placeInWorld(g.world);
        }
        for (const w of this.crew.receivers) w.pose = 'work';
        this.status = { step: 'Slack off the hook', label: 'Lower until the slings go slack', progress: 0 };
        this._showMarker(d, d.y, Math.max(load.dims.w, load.dims.d) * 0.55 + 0.4, null, 0x3fd27a);
        hook.guide = null;
        if (hook.mode === 'resting' && hook.slingSlack) {
          j.slackT = (j.slackT || 0) + dt;
          if (j.slackT > 0.5) {
            j.phase = 'unhooking'; j.t = 0;
            g.audio.chain();
            g.radio.say(g.rng.pick(['That\'s slack. Unhooking.', 'Lovely, that\'s slack — chains off.', 'Hold there, taking the chains off.']), { who: g.radio.deckName });
          }
        } else {
          j.slackT = 0;
          if (hook.mode === 'resting' && j.t > 1.5) { this.crew.deckBanksman.signal = 'lower'; g.radio.guide(crane, hook.saddle, hook.saddle, -0.6, 'drop', { tolH: 99, tolV: 0.1, who: g.radio.deckName }); }
        }
        break;
      }
      case 'unhooking': {
        const dur = load.rig.kind === 'none' ? 2.5 : 4;
        this.status = { step: 'Unhooking…', progress: clamp(j.t / dur, 0, 1), label: 'Keep the hook still' };
        this._hideMarkers();
        if (!hook.slingSlack && hook.mode === 'resting') {
          if (!j._tightT || g.time - j._tightT > 4) { j._tightT = g.time; g.radio.say('Hold it! Keep it slack, we\'re not off yet.', { urgent: true }); }
          j.t = Math.max(0, j.t - dt);
          break;
        }
        if (j.t >= dur) {
          load.setAttachedVisual(false);
          hook.detach();
          g.audio.chain();
          if (j.kind === 'climb') { j.phase = 'climbing'; j._climbStarted = false; return; }
          this._complete();
        }
        break;
      }
      default: break;
    }
  }

  _updatePour(dt) {
    const g = this.g, j = this.job, hook = g.hook, crane = g.crane, site = g.site;
    const skip = j.skip;
    const mixer = g.vehicles.mixer;
    this.stream.visible = false;
    this.splash.visible = false;
    g.audio.setPour(false);
    if (mixer) mixer.discharging = false;
    switch (j.phase) {
      case 'toSkip':
        this._pickupLogic(dt, skip);
        this.status.step = 'Pick up the concrete skip';
        break;
      case 'slingSkip':
        this._slingLogic(dt, skip, 2.5, () => { j.phase = 'toTruck'; g.radio.say('Skip\'s on. Take it to the wagon.', {}); this._beginPhase(); });
        break;
      case 'toTruck': {
        const spot = site.skipSpot;
        const P = skip.center;
        const T = new THREE.Vector3(spot.x, 0.08, spot.z);
        const dy = 0.08 + skip.dims.h / 2 - P.y;
        const horiz = Math.hypot(P.x - T.x, P.z - T.z);
        this._showMarker(T, 0.08, 1.4, { w: skip.dims.w, h: skip.dims.h, d: skip.dims.d, yaw: 0 }, 0x7fe3ff);
        if (hook.mode === 'suspended') g.radio.guide(crane, P, T, dy, 'drop', { tolH: 0.9, tolV: 0.3 });
        this.status = { step: `Skip ${j.done + 1}/${j.skips}: land it at the mixer`, target: T, targetY: 0.08, horiz, dy: P.y - skip.dims.h / 2 - 0.08, label: mixer ? (mixer.state === 'parked' ? 'Mixer ready' : 'Mixer arriving…') : 'Waiting for ready-mix' };
        if (hook.mode === 'resting' && horiz < 1.6) {
          if (mixer && mixer.state === 'parked') {
            j.phase = 'filling'; j.t = 0;
            g.radio.say('Lovely. Filling her up.', { who: 'Driver' });
          } else if (!j._waitSaid) { j._waitSaid = true; g.radio.say('Mixer\'s not on the bay yet, hold there.', {}); }
        }
        if (!mixer && j.t > 5 && !j._mixReq) { j._mixReq = true; g.vehicles.spawnMixer(() => g.radio.say('Mixer\'s on the bay.', { who: 'Driver' })); }
        break;
      }
      case 'filling': {
        if (mixer && mixer.state === 'parked') {
          mixer.discharging = true;
          const top = skip.topWorld(_v);
          mixer.chuteTarget(top);
          const end = mixer.chuteEnd(_v2);
          this._streamBetween(end, top, 0.9);
          g.audio.setPour(true);
          skip.setVolume(skip.volume + FILL_RATE * dt);
          this.status = { step: 'Filling the skip', progress: skip.volume / skip.capacity, label: `${skip.volume.toFixed(2)} / ${skip.capacity.toFixed(2)} m³` };
          if (skip.volume >= skip.capacity - 0.001) {
            mixer.discharging = false;
            j.phase = 'toPour'; j.t = 0;
            g.radio.say('Skip\'s full. Away you go, gently.', { who: 'Driver' });
            this._beginPhase();
          }
        } else {
          this.status = { step: 'Waiting for the mixer', label: '' };
        }
        break;
      }
      case 'toPour': case 'pouring': {
        const tgt = j.targets[j.done];
        const sweep = tgt.sweep && j.phase === 'pouring' ? clamp(1 - skip.volume / skip.capacity, 0, 1) : 0;
        const T = new THREE.Vector3(tgt.x + (tgt.sweep ? tgt.sweep.dx * (sweep - 0.5) : 0), tgt.y, tgt.z + (tgt.sweep ? tgt.sweep.dz * (sweep - 0.5) : 0));
        const P = skip.center;
        const bottom = P.y - skip.dims.h / 2;
        const above = bottom - tgt.y;
        const horiz = Math.hypot(P.x - T.x, P.z - T.z);
        const tolH = (tgt.kind === 'bay' ? 1.6 : 0.9) * this._diff().tol;
        const inPos = hook.mode === 'suspended' && horiz < tolH && above > 0.15 && above < 3.0 && hook.V.length() < 0.8;
        const wantDy = (1.0 - above);
        const sig = g.radio.guide(crane, P, T, wantDy, inPos ? 'pour' : 'drop', { tolH: tolH * 0.7, tolV: 0.9, who: g.radio.deckName });
        this.crew.deckBanksman.signal = sig;
        this._showMarker(T, tgt.y, tgt.kind === 'bay' ? 2.2 : 1.0, null, inPos ? 0x3fd27a : 0xffc21a);
        const gang = this.crew.receivers;
        for (const w of gang) w.pose = j.phase === 'pouring' ? 'rake' : 'idle';
        if (hook.mode === 'resting') {
          if (!j._restWarn || g.time - j._restWarn > 5) { j._restWarn = g.time; g.radio.say('Don\'t land the skip! Keep it a metre above.', { who: g.radio.deckName }); }
        }
        if (inPos) {
          if (j.phase !== 'pouring') { j.phase = 'pouring'; g.radio.say(g.rng.pick(['Hold it there. Opening the gate!', 'That\'s the spot, pouring now.', 'Lovely, gate\'s open.']), { who: g.radio.deckName }); }
          const vol = Math.min(skip.volume, POUR_RATE * dt);
          skip.setVolume(skip.volume - vol);
          const outlet = new THREE.Vector3(P.x, bottom + 0.05, P.z);
          this._streamBetween(outlet, new THREE.Vector3(P.x, tgt.y, P.z), 0.75);
          this.splash.visible = true;
          const sf = 0.4 + (1 - skip.volume / skip.capacity) * 0.8;
          this.splash.position.set(P.x, tgt.y + 0.06, P.z);
          this.splash.scale.set(sf, 1, sf);
          g.audio.setPour(true);
          const totalFrac = (j.done + (1 - skip.volume / skip.capacity)) / j.skips;
          if (tgt.kind === 'bay') { const q = Math.floor((1 - skip.volume / skip.capacity) * 20); if (q !== j._lastBayQ) { j._lastBayQ = q; j.building.setBayFill(tgt.bay, q / 20); } }
          else if (Math.floor(totalFrac * 20) !== j._lastFill) { j._lastFill = Math.floor(totalFrac * 20); j.building.setColFill(totalFrac); }
          if (hook.V.length() > 0.6) j.stats.spill += dt * 0.5;
          if (skip.volume <= 0.001) {
            j.done++;
            j._lastBayQ = -1;
            j.phase = j.done >= j.skips ? 'returnSkip' : 'toTruck';
            j._waitSaid = false;
            g.radio.say(j.done >= j.skips ? 'That\'s the last of it. Skip back on the stand please.' : `Empty. Back to the wagon — ${j.skips - j.done} to go.`, { who: g.radio.deckName });
            this._beginPhase();
          }
        } else if (j.phase === 'pouring') {
          j.phase = 'toPour';
          if (horiz >= tolH) g.radio.say('Gate shut — you\'ve drifted off. Bring it back.', { who: g.radio.deckName });
        }
        this.status = { step: j.phase === 'pouring' ? 'Pouring!' : `Skip ${j.done + 1}/${j.skips}: to the pour`, target: T, targetY: tgt.y, horiz, dy: above, progress: (j.done + (1 - skip.volume / skip.capacity)) / j.skips, label: `${j.building.name} · ${tgt.kind === 'bay' ? 'slab bay ' + (tgt.bay + 1) : tgt.kind === 'core' ? 'core walls' : 'column'}` };
        break;
      }
      case 'returnSkip': {
        const st = site.skipStand;
        const T = new THREE.Vector3(st.x, 0.08, st.z);
        const P = skip.center;
        const horiz = Math.hypot(P.x - T.x, P.z - T.z);
        const dy = 0.08 + skip.dims.h / 2 - P.y;
        this._showMarker(T, 0.08, 1.4, { w: skip.dims.w, h: skip.dims.h, d: skip.dims.d, yaw: 0 }, 0x7fe3ff);
        if (hook.mode === 'suspended') g.radio.guide(crane, P, T, dy, 'drop', { tolH: 0.9, tolV: 0.3 });
        this.status = { step: 'Skip back on its stand', target: T, targetY: 0.08, horiz, dy: P.y - skip.dims.h / 2 - 0.08, label: 'Skip stand' };
        if (hook.mode === 'resting' && horiz < 1.5) {
          if (hook.slingSlack) {
            j.slackT = (j.slackT || 0) + dt;
            if (j.slackT > 0.6) { j.phase = 'unhookSkip'; j.t = 0; g.audio.chain(); }
          } else { j.slackT = 0; this.status.step = 'Slack off the hook'; }
        }
        break;
      }
      case 'unhookSkip':
        this.status = { step: 'Unhooking…', progress: clamp(j.t / 2.5, 0, 1), label: '' };
        this._hideMarkers();
        if (j.t > 2.5) {
          skip.state = 'parked';
          hook.detach();
          j.stats.err = 0.3;
          this._complete();
        }
        break;
      default: break;
    }
  }

  _checkPeople(dt) {
    const g = this.g, hook = g.hook, j = this.job;
    const load = hook.load;
    if (!load) return;
    const P = load.center;
    const bottom = P.y - load.dims.h / 2;
    const r = Math.max(load.dims.w, load.dims.d) / 2;
    for (const w of g.workers.list) {
      if (w.crew) continue;
      const d = Math.hypot(w.pos.x - P.x, w.pos.z - P.z);
      const above = bottom - (w.y + 1.8);
      if (d < r + 0.8 && above < 10 && above > -0.5) {
        const last = this.warned.get(w.id);
        if (last !== undefined) continue;
        this.warned.set(w.id, g.time);
        if (this.hornT > 0) continue; // horn warned them in time
        j.stats.overPeople++;
        g.radio.say(g.rng.pick(['Oi! Don\'t swing it over people!', 'Load over the lads! Watch it!', 'Never carry loads over people!']), { urgent: true });
        g.hud.toast('Load over people — sound the horn first!', 'bad');
      }
    }
  }

  horn() {
    const g = this.g;
    this.hornT = 12;
    const load = g.hook.load;
    if (!load || g.hook.mode !== 'suspended') return;
    let cleared = 0;
    for (const w of g.workers.list) {
      if (w.crew) continue;
      const d = Math.hypot(w.pos.x - load.center.x, w.pos.z - load.center.z);
      if (d < 22) {
        const away = new THREE.Vector3(w.pos.x - load.center.x, 0, w.pos.z - load.center.z).normalize();
        g.workers.walkTo(w, new THREE.Vector3(w.pos.x + away.x * 7, 0, w.pos.z + away.z * 7), w.y, 2.2);
        cleared++;
      }
    }
    if (cleared > 0) g.career.unlock('horn');
  }
}

function tagName(tag) {
  return ({ building: 'building', deck: 'deck', column: 'column', core: 'core walls', edge: 'edge protection', screen: 'climbing screen', scaffold: 'scaffold', platform: 'loading bay', hoist: 'hoist', hoarding: 'hoarding', prop: 'site cabins', load: 'another load', truckCab: 'wagon', truck: 'wagon', truckBed: 'wagon', washout: 'washout', parapet: 'parapet', roof: 'roof', climbframe: 'climbing frame', ground: 'ground', mast: 'crane mast' })[tag] || tag;
}
