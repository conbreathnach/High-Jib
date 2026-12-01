// Construction site generation: layout, buildings, yard, hoarding, gates, bays, stock, props.
import * as THREE from 'three';
import { GeoBuilder, Materials, meshFrom, V } from '../core/geom.js';
import { RNG } from '../core/rng.js';
import { clamp, lerp, Rect, TAU, Emitter } from '../core/util.js';
import { groundTexture, hoardingTexture, textTexture, glowTexture, liveCanvas } from '../core/textures.js';
import { Building, G_SLAB } from './building.js';
import { Load } from '../game/loads.js';
import { Groundworks } from './plant.js';
import { setSnowOn } from './city.js';

export const SITE_TYPES = {
  tower: { name: 'City Tower', icon: '🏙', desc: 'A 24–40 storey skyscraper with a concrete core. The crane climbs with the building.' },
  estate: { name: 'Apartment Estate', icon: '🏘', desc: 'Three to six mid-rise residential blocks around the crane. Brick, render and pitched roofs.' },
  office: { name: 'Business Park', icon: '🏢', desc: 'Two or three glass office buildings. Steel and concrete frames with big floor plates.' },
  hotel: { name: 'Riverside Hotel', icon: '🏨', desc: 'A slender precast hotel slab beside a low podium block.' },
  twin: { name: 'Twin Towers', icon: '🌆', desc: 'Two skyscrapers rising side by side, with one crane climbing between them.' },
  resi: { name: 'Residential Towers', icon: '🏬', desc: 'Three apartment towers with balconies, one on each side of the crane.' },
  carpark: { name: 'Multi-Storey Car Park', icon: '🅿', desc: 'A wide precast car park: wall panels, stair units and hollow-core planks.' },
  warehouse: { name: 'Distribution Centre', icon: '🏭', desc: 'A huge steel-framed shed and its office block: steel beams and big deck pours.' },
};

/** Floor range the building-height slider offers for each project (main building). */
export const FLOOR_RANGE = {
  tower: [6, 70], estate: [2, 12], office: [2, 25], hotel: [4, 40],
  twin: [6, 60], resi: [5, 40], carpark: [2, 12], warehouse: [1, 4],
};

/** Neighbourhoods the city around a site can be. */
export const LOCATIONS = {
  downtown: 'City centre', midtown: 'Midtown', suburban: 'Suburbs', waterfront: 'Waterfront', industrial: 'Docklands', oldtown: 'Old town',
};

const COMPANIES = ['Northgate Build', 'Summit Construct', 'Ironbridge Group', 'Keystone Civils', 'Harbour & Vale', 'Granite Line', 'Beacon Developments', 'Arc Structures', 'Oakfield Construction', 'Meridian Build', 'Stonebridge Contracting', 'Cardinal Works'];
const NAMES = {
  tower: ['Meridian Tower', 'The Spire', 'One Harbour Point', 'Skyline Plaza', 'Northgate Tower', 'The Lantern', 'Aurora Heights', 'Crown Place'],
  estate: ['Willow Park', 'Riverside Gardens', 'Oak Quarter', 'Elm Court', 'Millbrook Village', 'Foxglove Fields', 'Heron Wharf', 'Larkhill'],
  office: ['Gateway Business Park', 'Quayside Campus', 'Kingsway Exchange', 'Atlas Park', 'Station Square', 'Innovation Yard'],
  hotel: ['Riverside Grand', 'The Wharf Hotel', 'Harbour Lights Hotel', 'The Meridian', 'Canal Street Hotel'],
  twin: ['Gemini Towers', 'The Twins', 'Harbour Gate Towers', 'Castle Quay Twins', 'Meridian Pair'],
  resi: ['Parkview Towers', 'Riverside Heights', 'The Trio', 'Canal Quarter', 'Hillcrest Rise'],
  carpark: ['Station Car Park', 'Mill Lane Multi-Storey', 'Park & Ride Central', 'Market Street Car Park'],
  warehouse: ['Gateway Logistics Hub', 'Portway Distribution Centre', 'Northside Depot', 'Interchange Logistics Park'],
};
const AUTO_CITY = {
  twin: ['downtown', 'downtown', 'waterfront'], resi: ['midtown', 'waterfront', 'suburban', 'oldtown'],
  carpark: ['midtown', 'downtown', 'oldtown'], warehouse: ['industrial', 'industrial', 'suburban'],
};
const SCREEN_COLORS = [0x2b5d8c, 0x2e7d4f, 0xb3322a, 0x3b3f44, 0x1f4e79, 0xd38b1c];

// rotate canonical layout (gate on -X) into world by k quarter turns
function rot(x, z, k) {
  for (let i = 0; i < k; i++) { const t = x; x = -z; z = t; }
  return [x, z];
}
function rotRect(r, k) {
  const [ax, az] = rot(r.x0, r.z0, k), [bx, bz] = rot(r.x1, r.z1, k);
  return new Rect(ax, az, bx, bz);
}
const snap = (v, s = 1) => Math.round(v / s) * s;

export class Site {
  constructor(scene, world, opts) {
    this.scene = scene;
    this.world = world;
    this.events = new Emitter();
    this.seed = opts.seed;
    this.type = opts.type || 'tower';
    this.reach = { min: 5.2, max: opts.reachMax || 58 };
    this.rng = new RNG(this.seed + ':' + this.type);
    const rng = this.rng;
    this.company = rng.pick(COMPANIES);
    this.name = rng.pick(NAMES[this.type]);
    this.rotK = rng.int(0, 3);
    this.custom = { ...(opts.custom || {}) }; // player's choices for this site: { floors, location }
    this.cityType = AUTO_CITY[this.type] ? rng.pick(AUTO_CITY[this.type]) : this.type === 'tower' ? rng.pick(['downtown', 'downtown', 'waterfront', 'midtown']) : this.type === 'estate' ? rng.pick(['suburban', 'suburban', 'midtown', 'waterfront']) : rng.pick(['midtown', 'waterfront', 'downtown']);
    if (this.custom.location && LOCATIONS[this.custom.location]) this.cityType = this.custom.location;
    this.group = new THREE.Group();
    this.group.name = 'site';
    scene.add(this.group);
    this.loads = new Set();
    this.buildings = [];
    this.slots = [];
    this.gateLeaves = [];
    this.lights = [];
    this.daysWithoutAccident = opts.daysWithoutAccident ?? rng.int(40, 400);
    this._layout(opts);
    this._buildGround();
    this._buildHoarding();
    this._buildProps();
    this._buildLights();
    this.groundworks = new Map();
    for (const b of this.buildings) if (!b.started) this.groundworks.set(b, new Groundworks(scene, b, world));
    if (opts.state) this._restore(opts.state);
    else this._initialStock();
  }

  W(x, z) { return rot(x, z, this.rotK); }
  WR(r) { return rotRect(r, this.rotK); }

  // ---------------------------------------------------------------- layout
  _layout(opts) {
    const rng = this.rng;
    const specs = [];
    const R = this.reach.max;
    const fits = (r) => r.maxDist() < R - 3 && r.minDist() > 8.5;
    const overlapsAny = (r, m) => specs.some((s) => Rect.c(s.cx, s.cz, s.w, s.d).intersects(r, m));
    const glassStyles = ['glass', 'glassDark', 'glassGreen'];
    const resStyles = ['brick', 'render', 'brickYellow', 'cladding', 'terracotta', 'oldbrick'];
    let id = 1;
    const screenColor = rng.pick(SCREEN_COLORS);

    if (this.type === 'tower') {
      const W = snap(rng.range(26, 33)), D = snap(rng.range(26, 33));
      const gap = 7.2;
      specs.push({
        id: id++, name: 'Tower', kind: 'tower', cx: gap + W / 2, cz: snap(rng.range(-4, 4)), w: W, d: D,
        floors: rng.int(24, 40), fh: 3.7, style: rng.pick([...glassStyles, 'precast', 'stone']), structure: 'concrete',
        core: { w: snap(W * 0.3), d: snap(D * 0.34), ox: 0, oz: 0 }, colSpacing: 7, screens: true, hoist: true,
        level: rng.int(2, 4), roofType: 'flat', screenColor, platformSide: rng.int(0, 1),
      });
      if (rng.chance(0.6)) {
        const w = snap(rng.range(18, 26)), d = snap(rng.range(12, 16));
        const zSide = rng.sign();
        const r = Rect.c(-6, zSide * (14 + d / 2), w, d);
        if (fits(r) && !overlapsAny(r, 6)) specs.push({ id: id++, name: 'Annex', kind: 'block', cx: r.cx, cz: r.cz, w, d, floors: rng.int(4, 7), fh: 3.5, style: rng.pick(['stone', 'precast', 'cladding']), structure: 'concrete', core: { w: 4, d: 6 }, colSpacing: 6.5, level: rng.int(0, 1), roofType: 'flat', scaffold: true });
      }
    } else if (this.type === 'estate') {
      const n = rng.int(3, 6);
      const style1 = rng.pick(resStyles), style2 = rng.pick(resStyles);
      const pitched = rng.chance(0.55);
      const precast = rng.chance(0.35);
      let tries = 0;
      while (specs.length < n && tries++ < 400) {
        const along = rng.chance(0.5);
        const L = snap(rng.range(22, 38)), D = snap(rng.range(11, 14));
        const w = along ? L : D, d = along ? D : L;
        const a = rng.range(0, TAU), rr = rng.range(14, 40);
        const r = Rect.c(snap(Math.cos(a) * rr), snap(Math.sin(a) * rr), w, d);
        if (!fits(r)) continue;
        if (r.x0 < -30) continue; // keep the yard (gate side) clear
        if (overlapsAny(r, 9)) continue;
        if (Rect.c(0, 0, 16, 16).intersects(r)) continue;
        specs.push({
          id: id++, name: 'Block ' + String.fromCharCode(64 + id - 1), kind: 'block', cx: r.cx, cz: r.cz, w, d,
          floors: rng.int(4, 8), fh: 3.05, style: specs.length % 2 ? style2 : style1, structure: precast ? 'precast' : 'concrete',
          core: { w: 4.5, d: 6.5, ox: 0, oz: 0 }, colSpacing: 6, scaffold: true, hoist: rng.chance(0.4), balconies: rng.chance(0.5),
          level: specs.length === 0 ? rng.int(1, 3) : specs.length === 1 ? rng.int(0, 1) : 0, roofType: pitched ? 'pitched' : 'flat',
          roofColor: rng.pick([0x5a3a2e, 0x3f4448, 0x6b3b2b]), started: specs.length < 2,
        });
      }
    } else if (this.type === 'office') {
      const n = rng.int(2, 3);
      let tries = 0;
      while (specs.length < n && tries++ < 400) {
        const w = snap(rng.range(28, 40)), d = snap(rng.range(18, 26));
        const a = rng.range(-1.9, 1.9), rr = rng.range(18, 34);
        const ww = rng.chance(0.5) ? w : d, dd = ww === w ? d : w;
        const r = Rect.c(snap(Math.cos(a) * rr), snap(Math.sin(a) * rr), ww, dd);
        if (!fits(r) || r.x0 < -26 || overlapsAny(r, 12) || Rect.c(0, 0, 16, 16).intersects(r)) continue;
        specs.push({
          id: id++, name: 'Building ' + specs.length + 1, kind: 'office', cx: r.cx, cz: r.cz, w: ww, d: dd,
          floors: rng.int(7, 14), fh: 3.9, style: rng.pick([...glassStyles, 'cladding']), structure: rng.chance(0.5) ? 'steel' : 'concrete',
          core: { w: snap(ww * 0.22), d: snap(dd * 0.3), ox: 0, oz: 0 }, colSpacing: 7.5, screens: true, hoist: rng.chance(0.6),
          level: specs.length === 0 ? rng.int(1, 3) : 0, roofType: 'flat', screenColor, started: specs.length === 0, platformSide: rng.int(0, 1),
        });
        specs[specs.length - 1].name = 'Building ' + specs.length;
      }
    } else if (this.type === 'twin') {
      // two towers on the far side of the crane, one either side of its centre line
      const W = snap(rng.range(20, 24)), D = snap(rng.range(20, 24));
      const sep = snap(rng.range(5, 8));
      const style = rng.pick([...glassStyles, 'stone', 'precast']);
      const tall = rng.int(22, 34);
      for (const k of [0, 1]) {
        specs.push({
          id: id++, name: k ? 'East Tower' : 'West Tower', kind: 'tower', cx: 7.2 + W / 2, cz: (k ? 1 : -1) * (D / 2 + sep / 2), w: W, d: D,
          floors: k ? Math.max(8, tall - rng.int(2, 6)) : tall, fh: 3.7, style, structure: 'concrete',
          core: { w: snap(W * 0.32), d: snap(D * 0.32), ox: 0, oz: 0 }, colSpacing: 7, screens: true, hoist: true,
          level: k ? 0 : rng.int(2, 3), roofType: 'flat', screenColor, platformSide: k, started: k === 0,
        });
      }
    } else if (this.type === 'resi') {
      // three apartment towers: east, north and south of the crane (the yard is west)
      const style1 = rng.pick(resStyles), style2 = rng.pick(['render', 'cladding', 'precast', 'terracotta']);
      for (const k of [0, 1, 2]) {
        const W = snap(rng.range(15, 19)), D = snap(rng.range(15, 19));
        const cx = k === 0 ? 8.5 + W / 2 : -3, cz = k === 0 ? snap(rng.range(-3, 3)) : (k === 1 ? 1 : -1) * (9 + D / 2);
        specs.push({
          id: id++, name: ['Tower A', 'Tower B', 'Tower C'][k], kind: 'tower', cx, cz, w: W, d: D,
          floors: rng.int(12, 22) - k * rng.int(0, 3), fh: 3.1, style: k === 1 ? style2 : style1, structure: 'concrete',
          core: { w: snap(W * 0.3), d: snap(D * 0.34), ox: 0, oz: 0 }, colSpacing: 6.5, screens: true, hoist: k === 0 || rng.chance(0.5), balconies: true,
          level: k === 0 ? rng.int(1, 3) : 0, roofType: 'flat', screenColor, platformSide: rng.int(0, 1), started: k === 0,
        });
      }
    } else if (this.type === 'carpark') {
      const W = snap(rng.range(28, 33)), D = snap(rng.range(40, 48));
      specs.push({
        id: id++, name: 'Car Park', kind: 'block', cx: 8 + W / 2, cz: snap(rng.range(-3, 3)), w: W, d: D,
        floors: rng.int(5, 9), fh: 3.0, style: 'precast', structure: 'precast', core: { w: 5, d: 7, ox: 0, oz: 0 }, colSpacing: 7.5,
        screens: false, hoist: false, scaffold: false, level: rng.int(1, 2), roofType: 'flat', screenColor, platformSide: 1,
      });
      const r = Rect.c(-6, rng.sign() * 22, 14, 10);
      if (fits(r) && !overlapsAny(r, 5)) specs.push({ id: id++, name: 'Pay Kiosk', kind: 'block', cx: r.cx, cz: r.cz, w: 14, d: 10, floors: 2, fh: 3.4, style: rng.pick(['glass', 'brick']), structure: 'concrete', core: null, colSpacing: 5, level: 0, roofType: 'flat', scaffold: false, started: false });
    } else if (this.type === 'warehouse') {
      const W = snap(rng.range(32, 37)), D = snap(rng.range(40, 46));
      specs.push({
        id: id++, name: 'Warehouse', kind: 'block', cx: 8 + W / 2, cz: snap(rng.range(-2, 2)), w: W, d: D,
        floors: rng.int(2, 3), fh: 5.2, style: 'cladding', structure: 'steel', core: { w: 4, d: 6, ox: 0, oz: 0 }, colSpacing: 9,
        screens: false, hoist: false, scaffold: false, level: 0, roofType: 'flat', screenColor, platformSide: 1,
      });
      const w = snap(rng.range(16, 21)), d = snap(rng.range(11, 14));
      const r = Rect.c(-11, rng.sign() * (15 + d / 2), w, d);
      if (fits(r) && !overlapsAny(r, 6)) specs.push({ id: id++, name: 'Offices', kind: 'office', cx: r.cx, cz: r.cz, w, d, floors: rng.int(3, 5), fh: 3.6, style: rng.pick(glassStyles), structure: 'concrete', core: { w: 4, d: 5, ox: 0, oz: 0 }, colSpacing: 6.5, screens: false, hoist: false, scaffold: true, level: 0, roofType: 'flat', started: false });
    } else {
      // hotel: slab + podium
      const w = snap(rng.range(16, 19)), d = snap(rng.range(38, 46));
      const gap = 8;
      specs.push({
        id: id++, name: 'Hotel', kind: 'hotel', cx: gap + w / 2, cz: snap(rng.range(-5, 5)), w, d, floors: rng.int(14, 24), fh: 3.25,
        style: rng.pick(['precast', 'render', 'cladding', 'terracotta']), structure: 'precast', core: { w: 5, d: 8, ox: 0, oz: 0 }, colSpacing: 6.5,
        screens: true, hoist: true, balconies: rng.chance(0.4), level: rng.int(2, 4), roofType: 'flat', screenColor, platformSide: 1,
      });
      const pw = snap(rng.range(16, 22)), pd = snap(rng.range(18, 26));
      const r = Rect.c(-8, (rng.sign()) * (12 + pd / 2), pw, pd);
      if (fits(r) && !overlapsAny(r, 5)) specs.push({ id: id++, name: 'Podium', kind: 'block', cx: r.cx, cz: r.cz, w: pw, d: pd, floors: rng.int(2, 3), fh: 4.2, style: rng.pick(['glass', 'stone']), structure: 'steel', core: { w: 4, d: 5 }, colSpacing: 7, level: 0, roofType: 'flat', scaffold: false });
    }

    // player-chosen height: the main building gets exactly that many floors, the rest scale with it
    const want = Math.round(this.custom.floors || 0);
    if (want > 0 && specs.length) {
      const ratio = want / specs[0].floors;
      specs.forEach((sp, i) => {
        // the others scale with it, but never outgrow the height the player asked for
        sp.floors = i === 0 ? want : Math.max(1, Math.min(want, Math.max(Math.round(want * 0.5), Math.round(sp.floors * ratio))));
        sp.level = Math.min(sp.level || 0, Math.max(0, sp.floors - 1));
      });
    }

    // site rect (canonical): buildings + yard
    let x0 = -46, x1 = 30, z0 = -42, z1 = 42;
    for (const s of specs) {
      x0 = Math.min(x0, s.cx - s.w / 2 - 8); x1 = Math.max(x1, s.cx + s.w / 2 + 8);
      z0 = Math.min(z0, s.cz - s.d / 2 - 8); z1 = Math.max(z1, s.cz + s.d / 2 + 8);
    }
    this.cRect = new Rect(x0, z0, x1, z1);
    this.rect = this.WR(this.cRect);

    // canonical yard features (gate side = -X)
    const lx = x0 + 7, mx = x0 + 13.5;
    this.c = {
      gateA: { x: x0, z: -22 }, gateB: { x: x0, z: 22 },
      laneX: lx, mixerX: mx,
      flatBay: { x: lx, z: 0 }, mixBay: { x: mx, z: -2 },
      skipSpot: { x: mx + 3.4, z: -2 - 3.5 }, skipStand: { x: x0 + 24, z: -14 },
      wasteArea: { x: x0 + 24, z: 16 },
      streetX: x0 - 4.5 - 10,
    };

    // instantiate buildings (rotated into world)
    for (const s of specs) {
      const [wx, wz] = this.W(s.cx, s.cz);
      const odd = this.rotK % 2 === 1;
      const spec = { ...s, cx: wx, cz: wz, w: odd ? s.d : s.w, d: odd ? s.w : s.d };
      if (spec.core && odd) spec.core = { ...spec.core, w: s.core.d, d: s.core.w };
      if (opts.state && opts.state.buildings) {
        const saved = opts.state.buildings.find((b) => b.id === s.id);
        if (saved) Object.assign(spec, saved);
      }
      this.buildings.push(new Building(spec, this));
    }

    // laydown slots (canonical) — grid candidates in the yard
    const slotRects = [];
    const blocked = (r) => {
      if (!this.cRect.expand(-2.5).contains(r.x0, r.z0) || !this.cRect.expand(-2.5).contains(r.x1, r.z1)) return true;
      if (r.x0 < x0 + 17) return true; // lane + mixer pocket
      for (const s of specs) if (Rect.c(s.cx, s.cz, s.w, s.d).intersects(r, s.scaffold ? 4.5 : 3.5)) return true;
      if (Rect.c(0, 0, 11, 11).intersects(r)) return true;
      for (const p of [this.c.skipStand, this.c.wasteArea]) if (Rect.c(p.x, p.z, 7, 7).intersects(r)) return true;
      if (r.maxDist() > R - 3.5 || r.minDist() < 7) return true;
      return slotRects.some((o) => o.intersects(r, 1.2));
    };
    for (let gx = x0 + 18; gx < x1 - 4; gx += 4.6) for (let gz = z0 + 4; gz < z1 - 4; gz += 4.6) {
      const r = Rect.c(gx + 2, gz + 2, 3.6, 3.6);
      if (!blocked(r)) { slotRects.push(r); this.slots.push({ c: r, kind: 'pallet' }); }
    }
    // long-material racks
    for (let gz = z0 + 6; gz < z1 - 4; gz += 4.2) for (let gx = x0 + 18; gx < x1 - 14; gx += 15) {
      const r = new Rect(gx, gz, gx + 13.5, gz + 2.8);
      if (!blocked(r)) { slotRects.push(r); this.slots.push({ c: r, kind: 'long' }); }
    }
    // big slots for cabins/containers
    for (let gx = x0 + 18; gx < x1 - 8; gx += 8) for (let gz = z0 + 4; gz < z1 - 6; gz += 6) {
      const r = new Rect(gx, gz, gx + 7, gz + 3.4);
      if (!blocked(r) && this.slots.filter((s) => s.kind === 'big').length < 3) { slotRects.push(r); this.slots.push({ c: r, kind: 'big' }); }
    }
    for (const s of this.slots) {
      s.r = this.WR(s.c);
      s.x = s.r.cx; s.z = s.r.cz;
      s.yaw = s.kind === 'pallet' ? 0 : (this.rotK % 2 ? Math.PI / 2 : 0);
      s.load = null;
    }
    // world coords for features
    const wpt = (p) => { const [x, z] = this.W(p.x, p.z); return { x, z }; };
    this.skipSpot = wpt(this.c.skipSpot);
    this.skipStand = wpt(this.c.skipStand);
    this.wasteArea = wpt(this.c.wasteArea);
    this.flatBay = wpt(this.c.flatBay);
    this.mixBay = wpt(this.c.mixBay);
    this.laneYaw = -this.rotK * Math.PI / 2; // truck heading along +Z canonical
    // truck routes (canonical waypoints -> world)
    const sx = this.c.streetX, A = this.c.gateA, B = this.c.gateB;
    const inRoute = (bayX, bayZ) => [[sx + 3, -110], [sx + 3, -40], [sx + 4, A.z - 4], [A.x - 2, A.z], [A.x + 4, A.z + 1.5], [bayX, A.z + 9], [bayX, bayZ]];
    const outRoute = (bayX, bayZ) => [[bayX, bayZ], [bayX, B.z - 9], [B.x + 4, B.z - 1.5], [B.x - 2, B.z], [sx + 4, B.z + 4], [sx + 3, 40], [sx + 3, 110]];
    const toW = (arr) => arr.map(([x, z]) => { const [a, b] = this.W(x, z); return new THREE.Vector3(a, 0, b); });
    this.routes = {
      flatIn: toW(inRoute(lx, this.c.flatBay.z)), flatOut: toW(outRoute(lx, this.c.flatBay.z)),
      mixIn: toW(inRoute(mx, this.c.mixBay.z)), mixOut: toW(outRoute(mx, this.c.mixBay.z)),
    };
    this.gates = [wpt(A), wpt(B)];
  }

  // ---------------------------------------------------------------- meshes
  _buildGround() {
    const c = this.cRect;
    const b = new GeoBuilder({ uv: true });
    const quad = (r, y, scale, col = 0xffffff) => {
      const wr = this.WR(r);
      b.quad(V(wr.x0, y, wr.z1), V(wr.x1, y, wr.z1), V(wr.x1, y, wr.z0), V(wr.x0, y, wr.z0), col, [wr.x0 / scale, wr.z1 / scale, wr.x1 / scale, wr.z1 / scale, wr.x1 / scale, wr.z0 / scale, wr.x0 / scale, wr.z0 / scale]);
    };
    quad(c, 0.02, 9);
    const dirt = new THREE.Mesh(b.build(), new THREE.MeshLambertMaterial({ map: groundTexture('dirt', this.seed.length || 3) }));
    dirt.receiveShadow = true;
    this.group.add(dirt);
    // gravel lane + hardstanding
    const gb = new GeoBuilder({ uv: true });
    const gq = (r, y, scale) => {
      const wr = this.WR(r);
      gb.quad(V(wr.x0, y, wr.z1), V(wr.x1, y, wr.z1), V(wr.x1, y, wr.z0), V(wr.x0, y, wr.z0), 0xffffff, [wr.x0 / scale, wr.z1 / scale, wr.x1 / scale, wr.z1 / scale, wr.x1 / scale, wr.z0 / scale, wr.x0 / scale, wr.z0 / scale]);
    };
    gq(new Rect(c.x0 - 4.5, -26, c.x0 + 17, 26), 0.05, 6);
    // gravel and the concrete pads sit a few cm above the dirt; polygon offset makes them win the depth
    // test outright at any distance instead of flickering against it
    const gravel = new THREE.Mesh(gb.build(), new THREE.MeshLambertMaterial({ map: groundTexture('gravel', 7), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
    gravel.receiveShadow = true;
    this.group.add(gravel);
    const cb = new GeoBuilder({ uv: true });
    const cq = (r, y, scale) => {
      const wr = this.WR(r);
      cb.quad(V(wr.x0, y, wr.z1), V(wr.x1, y, wr.z1), V(wr.x1, y, wr.z0), V(wr.x0, y, wr.z0), 0xffffff, [wr.x0 / scale, wr.z1 / scale, wr.x1 / scale, wr.z1 / scale, wr.x1 / scale, wr.z0 / scale, wr.x0 / scale, wr.z0 / scale]);
    };
    for (const s of this.slots) cq(s.c.expand(0.6), 0.07, 8);
    for (const p of [this.c.skipStand, this.c.wasteArea]) cq(Rect.c(p.x, p.z, 6, 6), 0.07, 8);
    const conc = new THREE.Mesh(cb.build(), new THREE.MeshLambertMaterial({ map: groundTexture('concrete', 2), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    conc.receiveShadow = true;
    this.group.add(conc);
    this.snowMats = [[dirt.material, 1], [gravel.material, 0.85], [conc.material, 0.9]];
  }

  _buildHoarding() {
    const c = this.cRect;
    const H = 2.4;
    const tex = hoardingTexture(this.rng.pick(['#2e6b45', '#1f4e79', '#3b3f44', '#7a1f1f', '#e8e8e4']), this.company.toUpperCase());
    const b = new GeoBuilder({ uv: true });
    const posts = new GeoBuilder();
    const seg = (ax, az, bx, bz) => {
      const [wax, waz] = this.W(ax, az), [wbx, wbz] = this.W(bx, bz);
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.5) return;
      const u = len / 9;
      b.quad(V(wax, 0, waz), V(wbx, 0, wbz), V(wbx, H, wbz), V(wax, H, waz), 0xffffff, [0, 0, u, 0, u, 1, 0, 1]);
      b.quad(V(wbx, 0, wbz), V(wax, 0, waz), V(wax, H, waz), V(wbx, H, wbz), 0xdddddd, [0, 0, u, 0, u, 1, 0, 1]);
      const n = Math.ceil(len / 2.6);
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        posts.box(0.1, H + 0.1, 0.1, lerp(wax, wbx, t), H / 2, lerp(waz, wbz, t), 0x5a4a3a);
      }
      // collider
      const minX = Math.min(wax, wbx) - 0.1, maxX = Math.max(wax, wbx) + 0.1, minZ = Math.min(waz, wbz) - 0.1, maxZ = Math.max(waz, wbz) + 0.1;
      this.world.addBox(minX, 0, minZ, maxX, H, maxZ, 'hoarding', this);
    };
    const gA = this.c.gateA.z, gB = this.c.gateB.z, gw = 4.2;
    seg(c.x0, c.z0, c.x0, gA - gw); seg(c.x0, gA + gw, c.x0, gB - gw); seg(c.x0, gB + gw, c.x0, c.z1);
    seg(c.x0, c.z1, c.x1, c.z1); seg(c.x1, c.z1, c.x1, c.z0); seg(c.x1, c.z0, c.x0, c.z0);
    const hm = new THREE.Mesh(b.build(), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
    hm.receiveShadow = true;
    this.group.add(hm);
    // gates (mesh leaves)
    const gateMat = new THREE.MeshLambertMaterial({ color: 0xd9d9d4 });
    for (const gz of [gA, gB]) {
      for (const s of [-1, 1]) {
        const g = new GeoBuilder();
        g.box(0.06, 2.2, gw, 0, 1.1, -s * gw / 2, 0xd9d9d4);
        g.box(0.08, 0.08, gw, 0, 2.15, -s * gw / 2, 0x8f949a);
        g.box(0.08, 0.08, gw, 0, 0.1, -s * gw / 2, 0x8f949a);
        const leaf = meshFrom(g, Materials.vc);
        const pivot = new THREE.Group();
        const [px, pz] = this.W(c.x0, gz + s * gw);
        pivot.position.set(px, 0, pz);
        pivot.rotation.y = -this.rotK * Math.PI / 2;
        const inner = new THREE.Group();
        inner.add(leaf);
        pivot.add(inner);
        inner.userData.sign = s;
        this.group.add(pivot);
        this.gateLeaves.push({ inner, gate: gz === gA ? 0 : 1, sign: s, open: 0 });
      }
      posts.box(0.25, 2.8, 0.25, ...(() => { const [x, z] = this.W(c.x0, gz - gw); return [x, 1.4, z]; })(), 0x3b3f44);
      posts.box(0.25, 2.8, 0.25, ...(() => { const [x, z] = this.W(c.x0, gz + gw); return [x, 1.4, z]; })(), 0x3b3f44);
    }
    void gateMat;
    this.group.add(meshFrom(posts));
    // signage: project board + safety board near gate
    const boardTex = textTexture([
      { text: this.name.toUpperCase(), font: 'bold 64px Arial', color: '#ffffff' },
      { text: SITE_TYPES[this.type].name + ' · ' + this.company, font: '34px Arial', color: '#ffc21a' },
    ], { w: 1024, h: 256, bg: '#1b2229', accent: '#ffc21a' });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.5), new THREE.MeshLambertMaterial({ map: boardTex }));
    const [bx, bz] = this.W(c.x0 - 0.12, 0);
    board.position.set(bx, 3.9, bz);
    board.rotation.y = -this.rotK * Math.PI / 2 - Math.PI / 2;
    this.group.add(board);
    const legs = new GeoBuilder();
    for (const o of [-4, 4]) { const [x, z] = this.W(c.x0 - 0.2, o); legs.box(0.15, 5.2, 0.15, x, 2.6, z, 0x3b3f44); }
    this.group.add(meshFrom(legs));
    this.safety = liveCanvas(512, 256);
    this._drawSafetyBoard();
    const sb = new THREE.Mesh(new THREE.PlaneGeometry(3, 1.5), new THREE.MeshLambertMaterial({ map: this.safety.tex }));
    const [sx, sz] = this.W(c.x0 + 0.12, -11);
    sb.position.set(sx, 1.4, sz);
    sb.rotation.y = -this.rotK * Math.PI / 2 + Math.PI / 2;
    this.group.add(sb);
  }

  _drawSafetyBoard() {
    const { ctx, tex } = this.safety;
    ctx.fillStyle = '#1e7a3c'; ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    ctx.font = 'bold 34px Arial'; ctx.fillText('THIS SITE HAS WORKED', 256, 52);
    ctx.font = 'bold 110px Arial'; ctx.fillText(String(this.daysWithoutAccident), 256, 160);
    ctx.font = 'bold 30px Arial'; ctx.fillText('DAYS WITHOUT AN ACCIDENT', 256, 212);
    tex.needsUpdate = true;
  }

  resetSafetyBoard() { this.daysWithoutAccident = 0; this._drawSafetyBoard(); }
  bumpSafetyDay() { this.daysWithoutAccident++; this._drawSafetyBoard(); }

  _buildProps() {
    const rng = this.rng, c = this.cRect;
    const g = new GeoBuilder();
    const P = (x, z) => this.W(x, z);
    const addBox = (w, h, d, x, y, z, col, collide = true, tag = 'prop') => {
      const [wx, wz] = P(x, z);
      const odd = this.rotK % 2;
      g.box(odd ? d : w, h, odd ? w : d, wx, y, wz, col);
      if (collide) {
        const hw = (odd ? d : w) / 2, hd = (odd ? w : d) / 2;
        this.world.addBox(wx - hw, y - h / 2, wz - hd, wx + hw, y + h / 2, wz + hd, tag, this);
      }
    };
    // welfare cabins (two stacks of two) near gate corners
    const cabCol = rng.pick([0x2f6db5, 0xe8e8e4, 0x2e7d4f]);
    for (const [cz, flip] of [[c.z1 - 5, 1], [c.z0 + 5, -1]]) {
      for (let lvl = 0; lvl < 2; lvl++) {
        for (let k = 0; k < 2; k++) {
          const x = c.x0 + 4 + k * 6.3, y = 1.3 + lvl * 2.65;
          addBox(6, 2.6, 2.5, x, y, cz, cabCol);
          for (let wi = 0; wi < 2; wi++) addBox(1.1, 0.8, 0.05, x - 1.5 + wi * 2.6, y + 0.3, cz - flip * 1.27, 0x283846, false);
          addBox(6.05, 0.08, 2.55, x, y + 1.3, cz, 0xd8d8d4, false);
        }
      }
      // stairs + walkway
      addBox(1.2, 0.08, 1.2, c.x0 + 14, 2.6, cz, 0x5d6268, false);
      for (let s = 0; s < 9; s++) addBox(1.0, 0.06, 0.3, c.x0 + 14 + 1.2 - s * 0.0, 0.28 * s + 0.1, cz - flip * (1.0 + s * 0.28), 0x5d6268, false);
      addBox(12.6, 0.06, 1.0, c.x0 + 7.15, 2.62, cz - flip * 1.8, 0x5d6268, false);
      addBox(12.6, 0.05, 0.05, c.x0 + 7.15, 3.65, cz - flip * 2.3, 0xf2c418, false);
    }
    // portaloos
    for (let k = 0; k < 3; k++) addBox(1.2, 2.3, 1.2, c.x0 + 18 + k * 1.35, 1.15, c.z1 - 3.5, 0x2f6db5);
    // fuel bowser + generator
    addBox(2.2, 1.6, 1.4, c.x0 + 24, 0.8, c.z0 + 3.5, 0xc8352a);
    addBox(3.2, 1.8, 1.3, c.x0 + 28.5, 0.9, c.z0 + 3.5, 0x2f6db5);
    // wheel wash at exit
    addBox(6, 0.3, 4, c.x0 + 6, 0.15, this.c.gateB.z - 5, 0x5d6268, false);
    // concrete washout
    addBox(3, 0.6, 3, this.c.mixerX + 3.5, 0.3, this.c.mixBay.z + 8, 0x7d7b75, true, 'washout');
    // sand / aggregate heaps (cones)
    for (let k = 0; k < 2; k++) {
      const [x, z] = P(c.x0 + 30 + k * 6, c.z0 + 9);
      g.cyl(0.2, 2.6, 1.8, x, 0.9, z, k ? 0xcdb27a : 0x8f8a80, 10);
    }
    // timber / material clutter piles in yard corners
    for (let k = 0; k < 10; k++) {
      const x = rng.range(c.x0 + 18, c.x1 - 4), z = rng.range(c.z0 + 3, c.z1 - 3);
      const rr = Math.hypot(...P(x, z));
      const [wx, wz] = P(x, z);
      if (this.buildings.some((b) => b.rect.expand(3).contains(wx, wz))) continue;
      if (this.slots.some((s) => s.r.expand(1.5).contains(wx, wz))) continue;
      if (rr < 9) continue;
      const kind = rng.int(0, 3);
      if (kind === 0) addBox(rng.range(2, 4), 0.4, rng.range(1, 2), x, 0.2, z, 0xb08a5a);
      else if (kind === 1) { addBox(1.2, 0.15, 1.2, x, 0.08, z, 0x8f6c44); addBox(1.2, 0.15, 1.2, x, 0.23, z, 0x8f6c44); addBox(1.2, 0.15, 1.2, x, 0.38, z, 0x8f6c44); }
      else if (kind === 2) addBox(3, 0.25, 0.3, x, 0.13, z, 0x9aa0a5);
      else { const [a, b] = P(x, z); g.cyl(0.35, 0.35, 0.9, a, 0.45, b, 0x2f5f9e, 10); }
    }
    // barriers along the truck lane (red/white)
    for (let z = -16; z <= 16; z += 2.2) addBox(0.4, 0.8, 2, this.c.laneX + 3.1, 0.4, z, z % 4.4 < 2.2 ? 0xd33b2c : 0xf0f0ec);
    // lighting towers at yard corners
    this.lightTowers = [];
    for (const [x, z] of [[c.x1 - 3, c.z1 - 3], [c.x1 - 3, c.z0 + 3], [c.x0 + 18, 0]]) {
      const [wx, wz] = P(x, z);
      g.box(1.4, 1.0, 2.2, wx, 0.5, wz, 0xf2c418);
      g.cyl(0.08, 0.1, 9, wx, 5, wz, 0x8f949a, 6);
      g.box(1.6, 0.5, 0.3, wx, 9.4, wz, 0x2b2b2b);
      this.lightTowers.push(new THREE.Vector3(wx, 9.3, wz));
    }
    // flag poles at gate
    for (let k = 0; k < 3; k++) {
      const [x, z] = P(c.x0 + 1.5, this.c.gateA.z - 7 - k * 2.2);
      g.cyl(0.05, 0.06, 7, x, 3.5, z, 0xd9d9d4, 6);
    }
    this.flagBase = this.W(c.x0 + 1.5, this.c.gateA.z - 7);
    this.group.add(meshFrom(g));
    // flags (animated)
    this.flags = [];
    const flagCols = [0xc8352a, 0x2f6db5, 0xf2c418];
    for (let k = 0; k < 3; k++) {
      const [x, z] = P(c.x0 + 1.5, this.c.gateA.z - 7 - k * 2.2);
      const geo = new THREE.PlaneGeometry(1.6, 1.0, 6, 1);
      geo.translate(0.8, 0, 0);
      const f = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: flagCols[k], side: THREE.DoubleSide }));
      f.position.set(x, 6.4, z);
      this.group.add(f);
      this.flags.push(f);
    }
    // excavator + dumper for life (animated in update)
    this.digger = null;
  }

  _buildLights() {
    this.siteLights = [];
    const glow = glowTexture();
    for (const p of this.lightTowers) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xfff2d6, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
      sp.position.copy(p);
      sp.scale.set(6, 6, 1);
      this.group.add(sp);
      this.siteLights.push(sp);
    }
    // one real flood light covering the yard + main building at night
    this.flood = new THREE.SpotLight(0xfff1dc, 0, 180, Math.PI / 3, 0.6, 1.0);
    const p = this.lightTowers[0];
    this.flood.position.set(p.x, 22, p.z);
    this.flood.target.position.set(0, 0, 0);
    this.group.add(this.flood, this.flood.target);
  }

  setSnow(cover, night) { setSnowOn(this.snowMats, cover, night); }

  // ---------------------------------------------------------------- loads & stock
  addLoad(load) {
    this.loads.add(load);
    if (!load.group.parent) this.scene.add(load.group);
    return load;
  }

  removeLoad(load) {
    if (!load) return;
    for (const s of this.slots) if (s.load === load) s.load = null;
    this.loads.delete(load);
    load.dispose(this.scene, this.world);
  }

  freeSlot(kind, load) {
    const prefer = this.slots.filter((s) => !s.load && s.kind === kind);
    const list = prefer.length ? prefer : this.slots.filter((s) => !s.load && (kind === 'pallet' ? s.kind !== 'pallet' : s.kind === 'big' || s.kind === 'long'));
    if (!list.length) return null;
    // fit check
    const fits = list.filter((s) => {
      const L = Math.max(load.dims.w, load.dims.d), S = Math.min(load.dims.w, load.dims.d);
      return Math.max(s.r.w, s.r.d) >= L - 0.2 && Math.min(s.r.w, s.r.d) >= S - 0.2;
    });
    const arr = fits.length ? fits : [];
    if (!arr.length) return null;
    return arr[Math.floor(this.rng.next() * arr.length)];
  }

  slotKindFor(typeId, load) {
    const L = Math.max(load.dims.w, load.dims.d);
    if (L > 7) return 'long';
    if (L > 4.2 || typeId === 'cabin' || typeId === 'container' || typeId === 'hvac') return 'big';
    return 'pallet';
  }

  /** Spawn a stock load in a free laydown slot. */
  stock(typeId, opts = {}) {
    const load = new Load(typeId, { rng: this.rng.fork('stock' + this.loads.size + typeId), ...opts });
    const kind = this.slotKindFor(typeId, load);
    const slot = this.freeSlot(kind, load);
    if (!slot) { load.dispose(this.scene, this.world); return null; }
    const alongLong = slot.r.w >= slot.r.d;
    const yaw = load.dims.w >= load.dims.d ? (alongLong ? 0 : Math.PI / 2) : (alongLong ? Math.PI / 2 : 0);
    load.setPose(slot.x, 0.08, slot.z, yaw);
    load.state = 'stock';
    slot.load = load;
    load.slot = slot;
    this.addLoad(load);
    load.placeInWorld(this.world);
    return load;
  }

  _initialStock() {
    const t = this.type;
    const base = ['cage', 'cage', 'colForm', 'tableForm', 'formPanels', 'rebar', 'rebar', 'mesh', 'blocks', 'bricks', 'cement'];
    const extra = t === 'estate' ? ['bricks', 'blocks', 'roofTiles', 'timber', 'windows', 'precastWall'] : t === 'office' ? ['ibeam', 'ibeam', 'steelBundle', 'glass', 'curtainWall'] : t === 'hotel' ? ['hollowcore', 'precastWall', 'precastStair', 'windows'] : ['glass', 'curtainWall', 'pipes'];
    for (const id of [...base, ...extra, 'scaffold', 'toilet', 'generator']) this.stock(id);
    // the concrete skip on its stand + an empty waste skip
    const skip = new Load('skip', { capacity: 0.75 });
    skip.setPose(this.skipStand.x, 0.08, this.skipStand.z, 0);
    skip.state = 'parked';
    this.addLoad(skip);
    skip.placeInWorld(this.world);
    this.skip = skip;
    const ws = new Load('wasteSkip', { style: { color: this.rng.pick([0x2e7d4f, 0xf2b51c, 0x2f6db5]) } });
    ws.setPose(this.wasteArea.x, 0.08, this.wasteArea.z, this.rotK % 2 ? Math.PI / 2 : 0);
    ws.state = 'parked';
    this.addLoad(ws);
    ws.placeInWorld(this.world);
  }

  stockOf(typeId) {
    for (const l of this.loads) if (l.typeId === typeId && l.state === 'stock' && !l.attached) return l;
    return null;
  }

  // ---------------------------------------------------------------- persistence
  serializeLoads() {
    const out = [];
    for (const l of this.loads) {
      if (l.state === 'truck' || l.state === 'onTruck' || l.attached) continue;
      // a mast section mid-climb (on the frame) belongs to the climb, which restarts after a reload
      if (l.typeId === 'mastSection' && l.state !== 'stock') continue;
      out.push({ t: l.typeId, x: +l.center.x.toFixed(2), y: +(l.center.y - l.dims.h / 2).toFixed(2), z: +l.center.z.toFixed(2), yaw: +l.yaw.toFixed(3), m: l.mass, s: l.state, b: l.building ? l.building.id : 0, v: l.volume || 0, o: l.opt });
    }
    return out;
  }

  _restore(state) {
    for (const d of state.loads || []) {
      const load = new Load(d.t, { mass: d.t === 'skip' ? undefined : d.m, style: d.o || {}, capacity: 0.75 });
      load.setPose(d.x, d.y, d.z, d.yaw);
      load.state = d.s;
      this.addLoad(load);
      load.placeInWorld(this.world);
      if (d.t === 'skip') { this.skip = load; load.setVolume(0); }
      if (d.s === 'stock') {
        let best = null, bd = 1e9;
        for (const s of this.slots) { const dd = Math.hypot(s.x - d.x, s.z - d.z); if (!s.load && dd < bd) { bd = dd; best = s; } }
        if (best && bd < 3) { best.load = load; load.slot = best; }
      }
      if (d.b) {
        const b = this.buildings.find((x) => x.id === d.b);
        if (b) { b.placed.push(load); load.building = b; }
      }
    }
    if (!this.skip) {
      const skip = new Load('skip', { capacity: 0.75 });
      skip.setPose(this.skipStand.x, 0.08, this.skipStand.z, 0);
      skip.state = 'parked';
      this.addLoad(skip);
      skip.placeInWorld(this.world);
      this.skip = skip;
    }
  }

  // ---------------------------------------------------------------- update
  setGateOpen(i, open) { this._gateTarget = this._gateTarget || [0, 0]; this._gateTarget[i] = open ? 1 : 0; }

  endGroundworks(b) {
    const gw = this.groundworks.get(b);
    if (gw) { gw.dispose(); this.groundworks.delete(b); }
  }

  update(dt, night, wind, time) {
    for (const b of this.buildings) b.update(dt, night);
    for (const gw of this.groundworks.values()) gw.update(dt);
    const tgt = this._gateTarget || [0, 0];
    for (const leaf of this.gateLeaves) {
      leaf.open += (tgt[leaf.gate] - leaf.open) * Math.min(1, dt * 1.5);
      leaf.inner.rotation.y = leaf.sign * leaf.open * 1.45;
    }
    // flags wave in the wind
    const ws = wind ? wind.speedAt(7) : 3;
    const wd = wind ? wind.windDir : 0;
    for (let k = 0; k < this.flags.length; k++) {
      const f = this.flags[k];
      f.rotation.y = wd - Math.PI / 2; // flag streams downwind
      const pos = f.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        pos.setZ(i, Math.sin(x * 3 - time * (2 + ws * 0.5) + k) * 0.08 * x * Math.min(1.5, ws / 5));
      }
      pos.needsUpdate = true;
    }
    for (const s of this.siteLights) { s.material.opacity = night * 0.9; s.visible = night > 0.01; }
    // work lighting: about a third of daylight across the yard (it used to be ~20x the sun and blew out)
    // ramps up through dusk rather than snapping on
    const k = Math.min(1, Math.max(0, (night - 0.3) / 0.25));
    this.flood.intensity = 44 * night * k * k * (3 - 2 * k);
  }

  /** Summary for UI. */
  summary() {
    const total = this.buildings.reduce((a, b) => a + b.floors, 0);
    const done = this.buildings.reduce((a, b) => a + b.level, 0);
    return { name: this.name, company: this.company, type: SITE_TYPES[this.type].name, location: LOCATIONS[this.cityType] || '', floorsDone: done, floorsTotal: total, buildings: this.buildings.length, complete: this.buildings.every((b) => b.done && b.facade >= b.floors) };
  }

  dispose() {
    for (const gw of this.groundworks.values()) gw.dispose();
    this.groundworks.clear();
    for (const b of this.buildings) b.dispose();
    for (const l of [...this.loads]) this.removeLoad(l);
    this.world.removeOwner(this);
    this.scene.remove(this.group);
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
}
