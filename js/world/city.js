// Procedural city around the site: blocks, textured buildings, roads, traffic with lights,
// street lights, parks, trees, distant cranes, skyline ring, optional waterfront.
import * as THREE from 'three';
import { GeoBuilder, Materials, meshFrom, V } from '../core/geom.js';
import { RNG } from '../core/rng.js';
import { clamp, lerp, Rect, TAU } from '../core/util.js';
import { facadeTextures, FACADE_COLS, FACADE_ROWS, groundTexture, roadTexture, crossingTexture, glowTexture, skylineTexture } from '../core/textures.js';

const STREET = 20;      // street width incl. sidewalks
const CARRIAGE = 12;    // carriageway width
const BAY = 3.0, STOREY = 3.3;

const CITY_STYLES = {
  downtown: ['glass', 'glassDark', 'glassGreen', 'stone', 'precast', 'cladding'],
  midtown: ['brick', 'render', 'precast', 'glass', 'stone', 'cladding', 'terracotta'],
  suburban: ['brick', 'render', 'brickYellow', 'oldbrick', 'cladding'],
  waterfront: ['glass', 'render', 'cladding', 'brick', 'glassGreen', 'terracotta'],
  industrial: ['cladding', 'precast', 'brickYellow', 'oldbrick', 'cladding'],
  oldtown: ['oldbrick', 'brick', 'stone', 'render', 'terracotta', 'brickYellow'],
};

/** Shared by the city and the site: lerp ground materials toward a snowy white. */
export function setSnowOn(list, cover, night) {
  for (const [m, k] of list || []) {
    const c = cover * k;
    if (!m.userData.base) m.userData.base = m.color.clone();
    m.color.copy(m.userData.base).lerp(_snowCol, c * 0.75);
    m.emissive.setRGB(1, 1, 1);
    m.emissiveIntensity = c * 0.42 * (1 - night * 0.85);
  }
}
const _snowCol = new THREE.Color(0xe8edf3);

function treeGeo(g, x, z, s, rng, y = 0.15) {
  const h = s * rng.range(4.5, 7.5);
  g.box(0.3 * s, h * 0.45, 0.3 * s, x, y + h * 0.225, z, 0x5a4330);
  const c = rng.pick([0x4f7a35, 0x5d8a3c, 0x46702f, 0x6a8f41, 0x3f6a2c]);
  if (rng.chance(0.3)) g.cyl(0, s * rng.range(1.6, 2.1), h * 0.75, x, y + h * 0.62, z, 0x3f6a2c, 6);
  else g.sphere(s * rng.range(1.6, 2.3), x, y + h * 0.62, z, c, 6, 4, 1.15);
}

export class City {
  constructor(scene, siteRect, opts = {}) {
    this.scene = scene;
    this.rng = new RNG(opts.seed || 1);
    this.type = opts.type || 'midtown';
    this.extent = opts.extent || 720;
    this.trafficMax = opts.traffic || 170;
    this.craneR = opts.craneR || 0; // radius the crane's jib sweeps (crane at the origin)
    this.gates = opts.gates || []; // site gate positions (world x/z) for pavement crossovers
    this.nearTop = 0; // highest roof (incl. plant / pitched roofs) inside that radius
    this.group = new THREE.Group();
    this.group.name = 'city';
    scene.add(this.group);
    this.siteRect = siteRect;
    // docklands usually sit on the water too
    this.waterSide = this.type === 'waterfront' || (this.type === 'industrial' && this.rng.chance(0.75)) ? this.rng.pick(['n', 's', 'e', 'w']) : null;
    this.lamps = [];
    this.redLights = [];
    this.cranes = [];
    this.facadeMats = [];
    this.lanes = [];
    this._build();
  }

  _intervals(lo, hi, dir) {
    // returns list of [a,b] block intervals going outward from site edge
    const rng = this.rng, out = [];
    let p = dir > 0 ? hi + STREET : lo - STREET;
    while (Math.abs(p) < this.extent) {
      const B = rng.range(70, 125);
      if (dir > 0) { out.push([p, p + B]); p += B + STREET; }
      else { out.push([p - B, p]); p -= B + STREET; }
    }
    return out;
  }

  _build() {
    const rng = this.rng, R = this.siteRect;
    const blk = R.expand(4.5);
    const xs = [...this._intervals(blk.x0, blk.x1, -1).reverse(), [blk.x0, blk.x1], ...this._intervals(blk.x0, blk.x1, 1)];
    const zs = [...this._intervals(blk.z0, blk.z1, -1).reverse(), [blk.z0, blk.z1], ...this._intervals(blk.z0, blk.z1, 1)];
    this.xs = xs; this.zs = zs;
    const siteXi = xs.findIndex((v) => v[0] === blk.x0);
    const siteZi = zs.findIndex((v) => v[0] === blk.z0);
    const minX = xs[0][0] - STREET, maxX = xs[xs.length - 1][1] + STREET;
    const minZ = zs[0][0] - STREET, maxZ = zs[zs.length - 1][1] + STREET;
    this.bounds = { minX, maxX, minZ, maxZ };
    // water
    let waterLine = null;
    if (this.waterSide) {
      const k = 2 + rng.int(0, 1);
      if (this.waterSide === 'n') waterLine = { axis: 'z', v: zs[Math.min(zs.length - 1, siteZi + k)][0] - STREET * 0.5, sign: 1 };
      if (this.waterSide === 's') waterLine = { axis: 'z', v: zs[Math.max(0, siteZi - k)][1] + STREET * 0.5, sign: -1 };
      if (this.waterSide === 'e') waterLine = { axis: 'x', v: xs[Math.min(xs.length - 1, siteXi + k)][0] - STREET * 0.5, sign: 1 };
      if (this.waterSide === 'w') waterLine = { axis: 'x', v: xs[Math.max(0, siteXi - k)][1] + STREET * 0.5, sign: -1 };
    }
    this.waterLine = waterLine;
    const inWater = (x, z) => waterLine && ((waterLine.axis === 'z' ? z : x) - waterLine.v) * waterLine.sign > 0;

    // ---------------- ground plane
    const groundMat = new THREE.MeshLambertMaterial({ color: 0x55574f });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    // the ground is the bottom layer of everything: draw it first and let it never write depth, so no
    // road, pavement or yard surface can ever lose a depth fight against it (that made roads vanish)
    groundMat.depthWrite = false;
    ground.renderOrder = -50;
    this.groundMat = groundMat;
    this.group.add(ground);

    // ---------------- blocks (sidewalk slabs), buildings, parks
    const walkB = new GeoBuilder({ uv: true });
    const grassB = new GeoBuilder({ uv: true });
    const detail = new GeoBuilder();
    const facadeB = {};
    const styles = CITY_STYLES[this.type] || CITY_STYLES.midtown;
    for (const s of styles) facadeB[s] = new GeoBuilder({ uv: true });
    const trees = new GeoBuilder();
    const cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2;

    const uvBox = (b, x0, z0, x1, z1, y, scale) => {
      // top face only quad
      b.quad(V(x0, y, z1), V(x1, y, z1), V(x1, y, z0), V(x0, y, z0), 0xffffff, [x0 / scale, z1 / scale, x1 / scale, z1 / scale, x1 / scale, z0 / scale, x0 / scale, z0 / scale]);
    };
    // A raised slab built as sides + one textured top. (A box plus a top quad just above it made two
    // nearly coplanar surfaces that fought for the same pixels at a distance: the flashing grid.)
    const slab = (b, x0, z0, x1, z1, y0, y1, scale, sides = 'nsew') => {
      uvBox(b, x0, z0, x1, z1, y1, scale);
      const h = (y1 - y0) / scale;
      if (sides.includes('s')) b.quad(V(x0, y0, z1), V(x1, y0, z1), V(x1, y1, z1), V(x0, y1, z1), 0xffffff, [x0 / scale, 0, x1 / scale, 0, x1 / scale, h, x0 / scale, h]);
      if (sides.includes('n')) b.quad(V(x1, y0, z0), V(x0, y0, z0), V(x0, y1, z0), V(x1, y1, z0), 0xffffff, [x1 / scale, 0, x0 / scale, 0, x0 / scale, h, x1 / scale, h]);
      if (sides.includes('e')) b.quad(V(x1, y0, z1), V(x1, y0, z0), V(x1, y1, z0), V(x1, y1, z1), 0xffffff, [z1 / scale, 0, z0 / scale, 0, z0 / scale, h, z1 / scale, h]);
      if (sides.includes('w')) b.quad(V(x0, y0, z0), V(x0, y0, z1), V(x0, y1, z1), V(x0, y1, z0), 0xffffff, [z0 / scale, 0, z1 / scale, 0, z1 / scale, h, z0 / scale, h]);
    };
    const WALK = 0.16; // pavement top

    for (let i = 0; i < xs.length; i++) for (let j = 0; j < zs.length; j++) {
      const [x0, x1] = xs[i], [z0, z1] = zs[j];
      const bcx = (x0 + x1) / 2, bcz = (z0 + z1) / 2;
      if (inWater(bcx, bcz)) continue;
      const dist = Math.hypot(bcx - cx, bcz - cz);
      if (dist > this.extent + 60) continue;
      const isSite = i === siteXi && j === siteZi;
      // site gates: dropped kerbs and a low crossover through the pavement, so wagons drive over it
      const gates = isSite ? this.gates : [];
      const GH = 4.8; // half width of a crossover
      const cutsAlong = (axis, lo, hi, fixedLo, fixedHi) => gates
        .filter((gt) => (axis === 'x' ? gt.z >= fixedLo - 6 && gt.z <= fixedHi + 6 && gt.x > lo && gt.x < hi : gt.x >= fixedLo - 6 && gt.x <= fixedHi + 6 && gt.z > lo && gt.z < hi))
        .map((gt) => (axis === 'x' ? [gt.x - GH, gt.x + GH] : [gt.z - GH, gt.z + GH]))
        .sort((a, b) => a[0] - b[0]);
      // kerbs: a lower lip just outside the pavement (never overlapping it), broken at crossovers
      const kerbRun = (axis, lo, hi, c, cuts) => {
        let p = lo;
        const piece = (a, b) => { if (b - a < 0.05) return; if (axis === 'x') detail.box(b - a, 0.13, 0.25, (a + b) / 2, 0.065, c, 0x9c9a94); else detail.box(0.25, 0.13, b - a, c, 0.065, (a + b) / 2, 0x9c9a94); };
        for (const [a, b] of cuts) { piece(p, a); p = b; }
        piece(p, hi);
      };
      kerbRun('x', x0 - 0.25, x1 + 0.25, z0 - 0.125, cutsAlong('x', x0, x1, z0 - 8, z0 + 8));
      kerbRun('x', x0 - 0.25, x1 + 0.25, z1 + 0.125, cutsAlong('x', x0, x1, z1 - 8, z1 + 8));
      kerbRun('z', z0, z1, x0 - 0.125, cutsAlong('z', z0, z1, x0 - 8, x0 + 8));
      kerbRun('z', z0, z1, x1 + 0.125, cutsAlong('z', z0, z1, x1 - 8, x1 + 8));
      if (isSite) {
        // only a pavement ring round the site (the yard inside has its own ground), with crossovers
        const S = R;
        const strip = (axis, ax0, az0, ax1, az1) => {
          const lo = axis === 'x' ? ax0 : az0, hi = axis === 'x' ? ax1 : az1;
          const cuts = axis === 'x' ? cutsAlong('x', ax0, ax1, az0, az1) : cutsAlong('z', az0, az1, ax0, ax1);
          let p = lo;
          const piece = (a, b, top) => {
            if (b - a < 0.05) return;
            if (axis === 'x') slab(walkB, a, az0, b, az1, 0, top, 4); else slab(walkB, ax0, a, ax1, b, 0, top, 4);
          };
          for (const [a, b] of cuts) { piece(p, a, WALK); piece(Math.max(a, lo), Math.min(b, hi), 0.05); p = Math.min(b, hi); }
          piece(p, hi, WALK);
        };
        strip('x', x0, z0, x1, S.z0);
        strip('x', x0, S.z1, x1, z1);
        strip('z', x0, S.z0, S.x0, S.z1);
        strip('z', S.x1, S.z0, x1, S.z1);
        continue;
      }
      const inner = new Rect(x0 + 4, z0 + 4, x1 - 4, z1 - 4);
      const near = dist < 180;
      let kind = 'build';
      const r = rng.next();
      if (this.type === 'suburban') kind = r < 0.16 ? 'park' : r < 0.22 ? 'parking' : 'build';
      else if (this.type === 'industrial') kind = r < 0.03 ? 'park' : r < 0.15 ? 'parking' : r < 0.34 ? 'containers' : 'build';
      else if (this.type === 'oldtown') kind = r < 0.08 ? 'park' : r < 0.12 ? 'parking' : r < 0.24 ? 'plaza' : 'build';
      else kind = r < (near ? 0.07 : 0.1) ? 'park' : r < 0.15 ? 'parking' : r < 0.18 ? 'plaza' : 'build';
      // pavement: a full slab under buildings and plazas; parks, car parks and container yards get a
      // pavement ring round their own surface instead, so no two ground surfaces are ever stacked
      // (stacked layers a few cm apart can flicker in the distance on phones with a 16-bit depth buffer)
      if (kind === 'park' || kind === 'parking' || kind === 'containers') {
        slab(walkB, x0, z0, x1, inner.z0, 0, WALK, 4);
        slab(walkB, x0, inner.z1, x1, z1, 0, WALK, 4);
        slab(walkB, x0, inner.z0, inner.x0, inner.z1, 0, WALK, 4, 'ew');
        slab(walkB, inner.x1, inner.z0, x1, inner.z1, 0, WALK, 4, 'ew');
      } else slab(walkB, x0, z0, x1, z1, 0, WALK, 4);
      if (kind === 'containers') {
        // a container yard: stacks of shipping containers on a concrete apron (level with the pavement)
        detail.box(inner.w, WALK, inner.d, inner.cx, WALK / 2, inner.cz, 0x77766f);
        const cols = [0xb3322a, 0x2f6db5, 0x2e7d4f, 0xd38b1c, 0x7a7f86, 0x8c2f6d, 0xe0e0da];
        if (this.craneR > 0 && Math.hypot(Math.max(inner.x0, -inner.x1, 0), Math.max(inner.z0, -inner.z1, 0)) < this.craneR) this.nearTop = Math.max(this.nearTop, 11);
        if (dist > 300) {
          // far away: each row of stacks is one block (looks the same from the cab, a fraction of the cost)
          for (let pz = inner.z0 + 3; pz < inner.z1 - 3; pz += 3) {
            if (rng.chance(0.2)) continue;
            const n = rng.int(1, 3);
            detail.box(inner.w - 8, n * 2.6, 2.4, inner.cx, WALK + n * 1.3, pz + 1.2, rng.pick(cols));
          }
        } else {
          for (let px = inner.x0 + 4; px < inner.x1 - 7; px += 7) for (let pz = inner.z0 + 3; pz < inner.z1 - 3; pz += 3) {
            if (rng.chance(0.25)) continue;
            const n = rng.int(1, 3);
            for (let k = 0; k < n; k++) detail.box(6.0, 2.55, 2.4, px + 3, WALK + 1.3 + k * 2.6, pz + 1.2, rng.pick(cols));
          }
        }
        continue;
      }
      if (kind === 'park' || kind === 'plaza') {
        if (kind === 'park') {
          // four lawns (raised beds) with a cross of paths between them, all side by side
          const GT = 0.22, P = 1.5;
          for (const [ax, bx] of [[inner.x0, inner.cx - P], [inner.cx + P, inner.x1]]) for (const [az, bz] of [[inner.z0, inner.cz - P], [inner.cz + P, inner.z1]]) slab(grassB, ax, az, bx, bz, 0, GT, 8);
          slab(walkB, inner.cx - P, inner.z0, inner.cx + P, inner.z1, 0, WALK, 4, '');
          slab(walkB, inner.x0, inner.cz - P, inner.cx - P, inner.cz + P, 0, WALK, 4, '');
          slab(walkB, inner.cx + P, inner.cz - P, inner.x1, inner.cz + P, 0, WALK, 4, '');
          const n = Math.floor((inner.w * inner.d) / (dist < 350 ? 300 : 700));
          for (let t = 0; t < n; t++) {
            const tx = rng.range(inner.x0 + 2, inner.x1 - 2), tz = rng.range(inner.z0 + 2, inner.z1 - 2);
            if (Math.abs(tx - inner.cx) < 3 || Math.abs(tz - inner.cz) < 3) continue;
            treeGeo(trees, tx, tz, rng.range(0.8, 1.4), rng, 0.2);
          }
          // pond / fountain
          if (rng.chance(0.4)) detail.cyl(5, 5, 0.3, inner.cx, 0.25, inner.cz, 0x4b7d95, 16);
        } else {
          for (let t = 0; t < 8; t++) treeGeo(trees, rng.range(inner.x0 + 3, inner.x1 - 3), rng.range(inner.z0 + 3, inner.z1 - 3), 1, rng, 0.16);
          detail.cyl(3, 3.2, 0.6, inner.cx, 0.46, inner.cz, 0xa9a59a, 12);
          // old town squares get a church with a spire (never under the crane's swing)
          const swing = this.craneR > 0 && Math.hypot(Math.max(inner.x0, -inner.x1, 0), Math.max(inner.z0, -inner.z1, 0)) < this.craneR + 10;
          if (this.type === 'oldtown' && !swing && rng.chance(0.5)) {
            const ex = inner.x0 + 8, ez = inner.cz, nave = Math.min(inner.d - 6, 26);
            detail.box(10, 11, nave, ex + 5, 5.66, ez, 0xa8a196);
            detail.box(10.6, 0.5, nave + 0.6, ex + 5, 11.3, ez, 0x5a3a2e);
            detail.box(6, 26, 6, ex + 5, 13.16, ez - nave / 2 - 2, 0x9d968a);
            detail.cyl(0, 4.4, 14, ex + 5, 33.2, ez - nave / 2 - 2, 0x4b5a52, 4, 0, 0, false, Math.PI / 4);
          }
        }
        continue;
      }
      if (kind === 'parking') {
        // asphalt level with the pavement ring (not on top of it); thin bay lines on the asphalt
        detail.box(inner.w, WALK, inner.d, inner.cx, WALK / 2, inner.cz, 0x3f4144);
        for (let px = inner.x0 + 2; px < inner.x1 - 2; px += 2.7) {
          detail.box(0.12, 0.02, 5, px, WALK + 0.01, inner.z0 + 3.5, 0xe8e6df);
          detail.box(0.12, 0.02, 5, px, WALK + 0.01, inner.z1 - 3.5, 0xe8e6df);
          if (rng.chance(0.65)) this._parkedCar(detail, px + 1.35, inner.z0 + 3.5, Math.PI / 2, rng);
          if (rng.chance(0.65)) this._parkedCar(detail, px + 1.35, inner.z1 - 3.5, Math.PI / 2, rng);
        }
        continue;
      }
      // ---- subdivide into lots
      const alongX = inner.w >= inner.d;
      const strips = inner.w * inner.d > 5000 ? 2 : 1;
      for (let s = 0; s < strips; s++) {
        const sz0 = alongX ? lerp(inner.z0, inner.z1, s / strips) : inner.z0, sz1 = alongX ? lerp(inner.z0, inner.z1, (s + 1) / strips) : inner.z1;
        const sx0 = alongX ? inner.x0 : lerp(inner.x0, inner.x1, s / strips), sx1 = alongX ? inner.x1 : lerp(inner.x0, inner.x1, (s + 1) / strips);
        const L = alongX ? sx1 - sx0 : sz1 - sz0;
        let pos = 0;
        while (pos < L - 8) {
          const lw = Math.min(L - pos, this.type === 'oldtown' ? rng.range(8, 15) : this.type === 'industrial' ? rng.range(26, 50) : rng.range(14, 36));
          const lot = alongX ? new Rect(sx0 + pos, sz0, sx0 + pos + lw, sz1) : new Rect(sx0, sz0 + pos, sx1, sz0 + pos + lw);
          pos += lw;
          this._building(lot, dist, styles, facadeB, detail, trees, rng);
        }
      }
      // street trees
      if (rng.chance(this.type === 'suburban' ? 0.8 : 0.45)) {
        for (let tx = x0 + 6; tx < x1 - 4; tx += rng.range(11, 15)) {
          treeGeo(trees, tx, z0 + 1.6, rng.range(0.7, 1.0), rng, 0.16);
          treeGeo(trees, tx, z1 - 1.6, rng.range(0.7, 1.0), rng, 0.16);
        }
      }
    }

    // ---------------- roads
    const roadB = new GeoBuilder({ uv: true });
    const crossB = new GeoBuilder({ uv: true });
    const half = CARRIAGE / 2;
    const roadY = 0.03;
    // streets along X (between z intervals) and along Z (between x intervals)
    const zStreets = [], xStreets = [];
    for (let j = 0; j < zs.length - 1; j++) zStreets.push((zs[j][1] + zs[j + 1][0]) / 2);
    zStreets.unshift(zs[0][0] - STREET / 2); zStreets.push(zs[zs.length - 1][1] + STREET / 2);
    for (let i = 0; i < xs.length - 1; i++) xStreets.push((xs[i][1] + xs[i + 1][0]) / 2);
    xStreets.unshift(xs[0][0] - STREET / 2); xStreets.push(xs[xs.length - 1][1] + STREET / 2);
    this.zStreets = zStreets; this.xStreets = xStreets;
    const segAlong = (axis, c, a, b) => {
      // road segment from a to b along axis at cross coordinate c
      if (b - a < 1) return;
      if (axis === 'x') {
        if (inWater((a + b) / 2, c)) return;
        roadB.quad(V(a, roadY, c + half), V(b, roadY, c + half), V(b, roadY, c - half), V(a, roadY, c - half), 0xffffff, [1, a / 12, 1, b / 12, 0, b / 12, 0, a / 12]);
      } else {
        if (inWater(c, (a + b) / 2)) return;
        roadB.quad(V(c - half, roadY, a), V(c + half, roadY, a), V(c + half, roadY, b), V(c - half, roadY, b), 0xffffff, [0, a / 12, 1, a / 12, 1, b / 12, 0, b / 12]);
      }
    };
    for (const zc of zStreets) {
      for (let i = 0; i < xStreets.length - 1; i++) segAlong('x', zc, xStreets[i] + half, xStreets[i + 1] - half);
    }
    for (const xc of xStreets) {
      for (let j = 0; j < zStreets.length - 1; j++) segAlong('z', xc, zStreets[j] + half, zStreets[j + 1] - half);
    }
    for (const xc of xStreets) for (const zc of zStreets) {
      if (inWater(xc, zc)) continue;
      crossB.quad(V(xc - half, roadY, zc + half), V(xc + half, roadY, zc + half), V(xc + half, roadY, zc - half), V(xc - half, roadY, zc - half), 0xffffff, [0, 0, 1, 0, 1, 1, 0, 1]);
      // street light + traffic signal poles at corners
      if (Math.hypot(xc - cx, zc - cz) < this.extent * 0.8) {
        for (const [sx, sz] of [[-1, -1], [1, 1]]) {
          const px = xc + sx * (half + 1.2), pz = zc + sz * (half + 1.2);
          detail.box(0.16, 4.2, 0.16, px, 2.1, pz, 0x2b2d30);
          detail.box(0.3, 0.9, 0.3, px, 3.8, pz, 0x1c1c1c);
          this.redLights.push({ x: px, y: 3.95, z: pz, axis: sx < 0 ? 'x' : 'z', signal: true });
        }
      }
    }
    // lamps along streets
    const lampSpacing = 38;
    const lampR = Math.min(460, this.extent * 0.75);
    for (const zc of zStreets) for (let x = minX; x < maxX; x += lampSpacing) {
      if (Math.hypot(x - cx, zc - cz) > lampR) continue;
      if (inWater(x, zc)) continue;
      for (const s of [-1, 1]) {
        const pz = zc + s * (half + 1.0);
        detail.box(0.16, 8, 0.16, x, 4.0, pz, 0x3b3f44);
        detail.box(0.12, 0.1, 1.6, x, 8.0, pz - s * 0.7, 0x3b3f44);
        this.lamps.push(x, 7.9, pz - s * 1.4);
      }
    }
    for (const xc of xStreets) for (let z = minZ; z < maxZ; z += lampSpacing) {
      if (Math.hypot(xc - cx, z - cz) > lampR) continue;
      if (inWater(xc, z)) continue;
      for (const s of [-1, 1]) {
        const px = xc + s * (half + 1.0);
        detail.box(0.16, 8, 0.16, px, 4.0, z, 0x3b3f44);
        detail.box(1.6, 0.1, 0.12, px - s * 0.7, 8.0, z, 0x3b3f44);
        this.lamps.push(px - s * 1.4, 7.9, z);
      }
    }

    // ---------------- water
    if (waterLine) {
      const wm = new THREE.MeshPhongMaterial({ color: 0x2b5b74, shininess: 80, specular: 0x6688aa });
      const water = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), wm);
      water.rotation.x = -Math.PI / 2;
      water.position.y = -0.6;
      if (waterLine.axis === 'z') water.position.z = waterLine.v + waterLine.sign * 3000;
      else water.position.x = waterLine.v + waterLine.sign * 3000;
      this.group.add(water);
      this.water = water;
      // quay wall + railing along the line
      const len = 3000;
      if (waterLine.axis === 'z') {
        detail.box(len, 1.4, 1.2, cx, -0.5, waterLine.v, 0x8f8b82);
        detail.box(len, 0.05, 0.05, cx, 1.0, waterLine.v - waterLine.sign * 0.4, 0x2b2d30);
      } else {
        detail.box(1.2, 1.4, len, waterLine.v, -0.5, cz, 0x8f8b82);
        detail.box(0.05, 0.05, len, waterLine.v - waterLine.sign * 0.4, 1.0, cz, 0x2b2d30);
      }
      // boats
      this.boats = [];
      const boatB = new GeoBuilder();
      boatB.box(14, 2.2, 4.5, 0, 0.6, 0, 0xf2f2ee);
      boatB.box(13.6, 0.6, 4.3, 0, -0.5, 0, 0x2f5f9e);
      boatB.box(6, 2.2, 3.6, -1.5, 2.6, 0, 0xe0e0dc);
      boatB.box(5.8, 0.7, 3.65, -1.5, 2.9, 0, 0x2b3a46);
      const bg = boatB.build();
      for (let k = 0; k < 4; k++) {
        const m = new THREE.Mesh(bg, Materials.vc);
        const off = rng.range(60, 400) * waterLine.sign;
        m.userData = { off, t: rng.range(0, 1), speed: rng.range(2, 5) * rng.sign() };
        this.group.add(m);
        this.boats.push(m);
      }
    }

    // ---------------- meshes
    const walkMat = new THREE.MeshLambertMaterial({ map: groundTexture('sidewalk', 5), color: 0xffffff });
    this.snowMats = [[walkMat, 1], [groundMat, 1]];
    const walk = new THREE.Mesh(walkB.build(), walkMat);
    walk.receiveShadow = true;
    this.group.add(walk);
    if (!grassB.empty) {
      const grass = new THREE.Mesh(grassB.build(), new THREE.MeshLambertMaterial({ map: groundTexture('park', 9) }));
      this.snowMats.push([grass.material, 1]);
      grass.receiveShadow = true;
      this.group.add(grass);
    }
    const road = new THREE.Mesh(roadB.build(), new THREE.MeshLambertMaterial({ map: roadTexture() }));
    this.snowMats.push([road.material, 0.35]); // ploughed and gritted: only a little slush
    road.receiveShadow = true;
    this.group.add(road);
    const cross = new THREE.Mesh(crossB.build(), new THREE.MeshLambertMaterial({ map: crossingTexture() }));
    cross.receiveShadow = true;
    this.group.add(cross);
    for (const s of styles) {
      if (facadeB[s].empty) continue;
      const tex = facadeTextures(s, 0.38, 11);
      const mat = new THREE.MeshLambertMaterial({ map: tex.map, emissiveMap: tex.emissive, emissive: 0xffffff, emissiveIntensity: 0, vertexColors: true });
      this.facadeMats.push(mat);
      const m = new THREE.Mesh(facadeB[s].build(), mat);
      m.castShadow = false; m.receiveShadow = true;
      this.group.add(m);
    }
    const det = meshFrom(detail, Materials.vc, { cast: false, receive: true });
    this.group.add(det);
    if (!trees.empty) {
      const tm = meshFrom(trees, Materials.vc, { cast: false, receive: false });
      this.group.add(tm);
    }

    // night lights (points)
    const lampGeo = new THREE.BufferGeometry();
    lampGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.lamps), 3));
    this.lampPoints = new THREE.Points(lampGeo, new THREE.PointsMaterial({ map: glowTexture(), color: 0xffd9a0, size: 9, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.group.add(this.lampPoints);
    const rl = [];
    for (const l of this.redLights) if (!l.signal) rl.push(l.x, l.y, l.z);
    const rlGeo = new THREE.BufferGeometry();
    rlGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rl.length ? rl : [0, -100, 0]), 3));
    this.redPoints = new THREE.Points(rlGeo, new THREE.PointsMaterial({ map: glowTexture(), color: 0xff2a1a, size: 14, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.group.add(this.redPoints);
    // traffic signals
    const sig = this.redLights.filter((l) => l.signal);
    this.signals = sig;
    const sp = new Float32Array(Math.max(1, sig.length) * 3), sc = new Float32Array(Math.max(1, sig.length) * 3);
    sig.forEach((l, k) => { sp[k * 3] = l.x; sp[k * 3 + 1] = l.y; sp[k * 3 + 2] = l.z; });
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    sGeo.setAttribute('color', new THREE.BufferAttribute(sc, 3));
    this.signalPoints = new THREE.Points(sGeo, new THREE.PointsMaterial({ map: glowTexture(), size: 3.2, vertexColors: true, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.group.add(this.signalPoints);

    this._buildSkyline();
    this._buildDistantCranes(cx, cz);
    this._buildTraffic(cx, cz, inWater);
    // everything except the ground lives on layer 1: drawn by the cab / site cameras,
    // skipped by the trolley hook-camera (which only looks straight down at the site)
    this.group.traverse((o) => { if (o !== this.group && o !== ground) o.layers.set(1); });
  }

  _parkedCar(g, x, z, ry, rng) {
    const col = rng.pick([0xc0392b, 0x2c3e50, 0xecf0f1, 0x7f8c8d, 0x2980b9, 0x1e1e1e, 0xd35400, 0x27ae60, 0xbdc3c7]);
    g.box(1.8, 0.75, 4.2, x, 0.6, z, col, ry);
    g.box(1.6, 0.6, 2.2, x, 1.25, z, 0x24303a, ry);
  }

  _building(lot, dist, styles, facadeB, detail, trees, rng) {
    const t = this.type;
    const inset = rng.range(0.5, 2.5);
    const r = new Rect(lot.x0 + inset, lot.z0 + inset, lot.x1 - inset, lot.z1 - inset);
    if (r.w < 6 || r.d < 6) return;
    const centre = clamp(1 - dist / this.extent, 0, 1);
    let H;
    if (t === 'downtown') H = rng.chance(0.18 + centre * 0.25) ? rng.range(70, 120 + centre * 130) : rng.range(18, 55);
    else if (t === 'midtown') H = rng.chance(0.08 + centre * 0.1) ? rng.range(50, 95) : rng.range(12, 38);
    else if (t === 'suburban') H = rng.chance(0.05) ? rng.range(20, 35) : rng.range(6, 13);
    else if (t === 'industrial') H = rng.chance(0.08) ? rng.range(30, 55) : rng.range(8, 16);
    else if (t === 'oldtown') H = rng.chance(0.04) ? rng.range(24, 34) : rng.range(9, 19);
    else H = rng.chance(0.12) ? rng.range(45, 110) : rng.range(12, 40);
    // keep buildings right next to the site modest so the crane can be seen
    if (dist < 170) H = Math.min(H, rng.range(18, 42));
    // lots the jib swings over stay low-rise, so a crane only as tall as the work can slew over them
    const near = this.craneR > 0 && Math.hypot(Math.max(r.x0, -r.x1, 0), Math.max(r.z0, -r.z1, 0)) < this.craneR;
    if (near) H = Math.min(H, rng.range(7, 14));
    H = Math.max(6, Math.round(H / STOREY) * STOREY);
    let roofExtra = 4.5;
    const style = rng.pick(styles);
    const fb = facadeB[style];
    const tint = rng.range(0.82, 1.0);
    const tc = new THREE.Color(tint, tint, tint * rng.range(0.96, 1.03));
    let tiers = H > 60 && rng.chance(0.45) ? 2 : 1;
    let x0 = r.x0, x1 = r.x1, z0 = r.z0, z1 = r.z1, y0 = 0.16, top = H;
    const uo = rng.int(0, 3), vo = rng.int(0, 3);
    for (let k = 0; k < tiers; k++) {
      const yTop = tiers === 2 && k === 0 ? Math.round((H * rng.range(0.55, 0.75)) / STOREY) * STOREY : H;
      this._facadeBox(fb, x0, z0, x1, z1, y0, yTop, uo, vo, tc);
      // roof (+ parapet when near)
      if (dist < 380) {
        detail.box(x1 - x0, 0.25, z1 - z0, (x0 + x1) / 2, yTop + 0.05, (z0 + z1) / 2, 0x6f706b);
        detail.box(x1 - x0 + 0.3, 0.9, 0.25, (x0 + x1) / 2, yTop + 0.45, z0, 0x8a8a84);
        detail.box(x1 - x0 + 0.3, 0.9, 0.25, (x0 + x1) / 2, yTop + 0.45, z1, 0x8a8a84);
        detail.box(0.25, 0.9, z1 - z0, x0, yTop + 0.45, (z0 + z1) / 2, 0x8a8a84);
        detail.box(0.25, 0.9, z1 - z0, x1, yTop + 0.45, (z0 + z1) / 2, 0x8a8a84);
      } else {
        detail.quad(V(x0, yTop, z1), V(x1, yTop, z1), V(x1, yTop, z0), V(x0, yTop, z0), 0x6f706b);
      }
      if (k === 0 && tiers === 2) {
        const sx = (x1 - x0) * rng.range(0.12, 0.25), sz = (z1 - z0) * rng.range(0.12, 0.25);
        x0 += sx; x1 -= sx; z0 += sz; z1 -= sz; y0 = yTop;
      }
      top = yTop;
    }
    const rcx = (x0 + x1) / 2, rcz = (z0 + z1) / 2;
    // rooftop clutter
    if (dist < 300) {
      const n = rng.int(1, 3);
      for (let i = 0; i < n; i++) {
        const w = rng.range(1.5, 4), d = rng.range(1.5, 4), h = rng.range(1, 2.6);
        detail.box(w, h, d, rng.range(x0 + w, x1 - w), top + h / 2 + 0.1, rng.range(z0 + d, z1 - d), rng.pick([0xa8adb1, 0x8f949a, 0xc9ced2, 0x6b6f73]));
      }
      if (rng.chance(0.25)) detail.cyl(1.4, 1.4, 3.2, rcx + (x1 - x0) * 0.25, top + 2.7, rcz, 0x6b4f3a, 6);
    }
    if (H > 70) {
      if (rng.chance(0.5)) {
        detail.box(0.4, 14, 0.4, rcx, top + 7, rcz, 0xb0b4b8);
        this.redLights.push({ x: rcx, y: top + 14, z: rcz });
      } else this.redLights.push({ x: rcx, y: top + 1.2, z: rcz });
      if (rng.chance(0.3) && dist < 500) detail.cyl(5, 5, 0.3, rcx, top + 0.3, rcz, 0x4a4c4f, 10);
    }
    // shop fronts at street level for denser cities
    if (this.type !== 'suburban' && this.type !== 'industrial' && dist < 360 && rng.chance(0.65)) {
      const sc = rng.pick([0xb3322a, 0x2f6db5, 0x2e7d4f, 0x3b3f44, 0xd38b1c, 0x6c3483]);
      const h = 3.8;
      for (const [ax, az, bx, bz] of [[r.x0, r.z0, r.x1, r.z0], [r.x0, r.z1, r.x1, r.z1]]) {
        const zz = az, w = bx - ax;
        detail.box(w - 0.4, h, 0.18, (ax + bx) / 2, h / 2 + 0.16, zz + (zz === r.z0 ? -0.05 : 0.05), 0x27313a);
        detail.box(w - 0.2, 0.5, 1.0, (ax + bx) / 2, h + 0.3, zz + (zz === r.z0 ? -0.5 : 0.5), sc);
      }
    }
    if ((this.type === 'suburban' && H < 14 && rng.chance(0.5)) || (this.type === 'oldtown' && H < 22 && rng.chance(0.8))) {
      // pitched roof
      const ridge = Math.min(r.w, r.d) * 0.35;
      roofExtra = Math.max(roofExtra, ridge + 0.7);
      const alongX = r.w > r.d;
      const g2 = detail;
      const c = rng.pick([0x5a3a2e, 0x3f4448, 0x6b3b2b]);
      if (alongX) {
        g2.box(r.w + 0.4, 0.2, Math.hypot(r.d / 2, ridge) + 0.3, rcx, top + ridge / 2 + 0.3, r.z0 + r.d / 4, c, 0, Math.atan2(ridge, r.d / 2));
        g2.box(r.w + 0.4, 0.2, Math.hypot(r.d / 2, ridge) + 0.3, rcx, top + ridge / 2 + 0.3, r.z1 - r.d / 4, c, 0, -Math.atan2(ridge, r.d / 2));
      } else {
        g2.box(Math.hypot(r.w / 2, ridge) + 0.3, 0.2, r.d + 0.4, r.x0 + r.w / 4, top + ridge / 2 + 0.3, rcz, c, 0, 0, -Math.atan2(ridge, r.w / 2));
        g2.box(Math.hypot(r.w / 2, ridge) + 0.3, 0.2, r.d + 0.4, r.x1 - r.w / 4, top + ridge / 2 + 0.3, rcz, c, 0, 0, Math.atan2(ridge, r.w / 2));
      }
      if (rng.chance(0.6)) treeGeo(trees, lot.x0 + 2, lot.z0 + 2, 0.9, rng, 0.16);
    }
    if (near) this.nearTop = Math.max(this.nearTop, top + roofExtra);
  }

  _facadeBox(b, x0, z0, x1, z1, y0, y1, uo, vo, color) {
    const H = y1 - y0;
    const uW = BAY * FACADE_COLS, vH = STOREY * FACADE_ROWS;
    const v0 = vo / FACADE_ROWS + y0 / vH, v1 = vo / FACADE_ROWS + y1 / vH;
    const wall = (ax, az, bx, bz) => {
      const len = Math.hypot(bx - ax, bz - az);
      const u0 = uo / FACADE_COLS, u1 = u0 + len / uW;
      b.quad(V(ax, y0, az), V(bx, y0, bz), V(bx, y1, bz), V(ax, y1, az), color, [u0, v0, u1, v0, u1, v1, u0, v1]);
    };
    wall(x0, z1, x1, z1);
    wall(x1, z1, x1, z0);
    wall(x1, z0, x0, z0);
    wall(x0, z0, x0, z1);
    if (H < 0) return;
  }

  _buildSkyline() {
    const tex = skylineTexture(this.rng.int(1, 999));
    tex.repeat.set(6, 1);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, fog: false, depthWrite: false, side: THREE.BackSide, color: 0xffffff });
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(1900, 1900, 220, 48, 1, true), mat);
    ring.position.y = 100;
    ring.renderOrder = -950;
    this.skyline = ring;
    this.group.add(ring);
    // hills
    const hb = new GeoBuilder();
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * TAU + this.rng.range(-0.1, 0.1);
      const r = this.rng.range(2300, 2700);
      hb.sphere(this.rng.range(260, 520), Math.cos(a) * r, -60, Math.sin(a) * r, 0x56664d, 10, 5, 0.35);
    }
    this.hills = new THREE.Mesh(hb.build(), new THREE.MeshBasicMaterial({ vertexColors: true, fog: true }));
    this.group.add(this.hills);
  }

  _buildDistantCranes(cx, cz) {
    const rng = this.rng;
    const n = this.type === 'suburban' ? 1 : rng.int(2, 4);
    for (let i = 0; i < n; i++) {
      const a = rng.range(0, TAU), r = rng.range(260, 650);
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      if (this.waterLine && ((this.waterLine.axis === 'z' ? z : x) - this.waterLine.v) * this.waterLine.sign > 0) continue;
      const H = rng.range(45, 110), J = rng.range(40, 65);
      const col = rng.pick([0xf2b51c, 0xe9e9e4, 0xc8352a, 0xee8a1e]);
      const g = new GeoBuilder();
      g.box(1.8, H, 1.8, 0, H / 2, 0, col);
      const top = new GeoBuilder();
      top.box(1.5, 1.6, J, 0, 0.8, -J / 2, col);
      top.box(1.6, 1.2, 15, 0, 0.6, 7.5, col);
      top.box(2.4, 2.6, 3, 0, -1.0, 13.5, 0x9a9790);
      top.box(1.4, 2, 1.6, 1.4, -1.0, -1.5, 0xf0f0ec);
      top.box(0.04, 30, 0.04, 0, -15, -J * rng.range(0.4, 0.9), 0x222222);
      const mast = meshFrom(g, Materials.vc, { cast: false });
      mast.position.set(x, 0, z);
      const tg = meshFrom(top, Materials.vc, { cast: false });
      tg.position.set(x, H + 1.5, z);
      tg.rotation.y = rng.range(0, TAU);
      tg.userData = { speed: rng.range(0.02, 0.05) * rng.sign(), t: rng.range(0, 100), pause: 0 };
      this.group.add(mast, tg);
      this.cranes.push(tg);
      this.redLights.push({ x, y: H + 3, z });
    }
    const rl = [];
    for (const l of this.redLights) if (!l.signal) rl.push(l.x, l.y, l.z);
    if (this.redPoints) {
      this.redPoints.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rl), 3));
    }
  }

  // ------------------------------------------------------------ traffic
  _buildTraffic(cx, cz, inWater) {
    const rng = this.rng;
    const carB = new GeoBuilder();
    carB.box(1.85, 0.7, 4.3, 0, 0.62, 0, 0xffffff);
    carB.box(1.7, 0.62, 2.3, 0, 1.28, -0.15, 0x1e2a33);
    carB.box(1.74, 0.06, 2.34, 0, 1.6, -0.15, 0xffffff);
    for (const sz of [-1.35, 1.35]) carB.box(1.9, 0.62, 0.62, 0, 0.32, sz, 0x111111);
    carB.box(1.5, 0.15, 0.05, 0, 0.75, -2.16, 0xffe9b0);
    carB.box(1.5, 0.15, 0.05, 0, 0.75, 2.16, 0x8a1010);
    const maxCars = this.trafficMax || 170;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.carMesh = new THREE.InstancedMesh(carB.build(), mat, maxCars);
    this.carMesh.frustumCulled = false;
    this.carMesh.castShadow = false;
    this.group.add(this.carMesh);
    const lightPos = new Float32Array(maxCars * 2 * 3);
    const lightCol = new Float32Array(maxCars * 2 * 3);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(lightPos, 3));
    lg.setAttribute('color', new THREE.BufferAttribute(lightCol, 3));
    this.carLights = new THREE.Points(lg, new THREE.PointsMaterial({ map: glowTexture(), size: 3.2, vertexColors: true, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.carLights.frustumCulled = false;
    this.group.add(this.carLights);

    const colors = [0xc0392b, 0x2c3e50, 0xecf0f1, 0x7f8c8d, 0x2980b9, 0x1e1e1e, 0xd35400, 0x27ae60, 0xbdc3c7, 0xf1c40f, 0x8e44ad, 0xffffff, 0x95a5a6];
    const { minX, maxX, minZ, maxZ } = this.bounds;
    // lanes: along x on each zStreet (2 directions), along z on each xStreet
    const lanes = [];
    const addLane = (axis, c, dir, a, b, cross) => {
      lanes.push({ axis, c, dir, a, b, len: b - a, cars: [], cross });
    };
    for (const zc of this.zStreets) {
      if (Math.abs(zc - cz) > this.extent * 0.75) continue;
      if (inWater(cx, zc)) continue;
      addLane('x', zc - 3, 1, minX, maxX, this.xStreets);
      addLane('x', zc + 3, -1, minX, maxX, this.xStreets);
    }
    for (const xc of this.xStreets) {
      if (Math.abs(xc - cx) > this.extent * 0.75) continue;
      if (inWater(xc, cz)) continue;
      addLane('z', xc + 3, 1, minZ, maxZ, this.zStreets);
      addLane('z', xc - 3, -1, minZ, maxZ, this.zStreets);
    }
    let total = 0;
    const perLane = Math.max(2, Math.floor(maxCars / Math.max(1, lanes.length)));
    for (const ln of lanes) {
      const n = Math.min(perLane, Math.floor(ln.len / 45));
      for (let k = 0; k < n && total < maxCars; k++) {
        const car = { s: (k / n) * ln.len + rng.range(0, 10), v: rng.range(6, 11), vmax: rng.range(8, 13), idx: total, len: rng.range(1, 1.25), col: new THREE.Color(rng.pick(colors)) };
        ln.cars.push(car);
        this.carMesh.setColorAt(total, car.col);
        total++;
      }
      // intersection stop positions along lane
      ln.stops = ln.cross.map((v) => v - ln.dir * (CARRIAGE / 2 + 2.5)).filter((v) => v > ln.a && v < ln.b);
    }
    this.carMesh.count = total;
    this.carCount = total;
    this.lanes = lanes;
    this.signalPhase = 0;
    this.signalT = 0;
    if (this.carMesh.instanceColor) this.carMesh.instanceColor.needsUpdate = true;
  }

  update(dt, night, camPos) {
    // traffic signals: phase 0 = x-axis green, 1 = amber, 2 = z-axis green, 3 = amber
    this.signalT += dt;
    const durs = [22, 3, 22, 3];
    if (this.signalT > durs[this.signalPhase]) { this.signalT = 0; this.signalPhase = (this.signalPhase + 1) % 4; }
    const greenAxis = this.signalPhase === 0 ? 'x' : this.signalPhase === 2 ? 'z' : null;
    const sc = this.signalPoints.geometry.attributes.color;
    this.signals.forEach((s, k) => {
      let r = 0, g = 0, b = 0;
      if (greenAxis === s.axis) { g = 1; b = 0.5; } else if (greenAxis === null && ((this.signalPhase === 1 && s.axis === 'x') || (this.signalPhase === 3 && s.axis === 'z'))) { r = 1; g = 0.6; } else { r = 1; g = 0.08; }
      sc.setXYZ(k, r, g, b);
    });
    sc.needsUpdate = true;

    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const lp = this.carLights.geometry.attributes.position.array;
    const lc = this.carLights.geometry.attributes.color.array;
    const UPv = new THREE.Vector3(0, 1, 0);
    for (const ln of this.lanes) {
      const cars = ln.cars, n = cars.length;
      if (!n) continue;
      const red = greenAxis !== ln.axis;
      // order cars by travel coordinate
      const along = (c) => (ln.dir > 0 ? c.s : ln.len - c.s);
      cars.sort((a, b) => along(a) - along(b));
      for (let i = 0; i < n; i++) {
        const c = cars[i];
        const ahead = cars[(i + 1) % n];
        let gap = along(ahead) - along(c);
        if (gap <= 0) gap += ln.len;
        if (n === 1) gap = 1e9;
        let target = c.vmax;
        target = Math.min(target, Math.max(0, (gap - 8) * 0.6));
        if (red) {
          const pos = ln.a + c.s;
          for (const stop of ln.stops) {
            const d = (stop - pos) * ln.dir;
            if (d > 0 && d < 30) { target = Math.min(target, Math.max(0, (d - 0.5) * 0.45)); break; }
          }
        }
        const acc = target > c.v ? 2.2 : 5.5;
        c.v += Math.sign(target - c.v) * Math.min(Math.abs(target - c.v), acc * dt);
        c.s += c.v * dt * ln.dir;
        if (c.s > ln.len) c.s -= ln.len;
        if (c.s < 0) c.s += ln.len;
        const w = ln.a + c.s;
        if (ln.axis === 'x') { p.set(w, 0.03, ln.c); q.setFromAxisAngle(UPv, ln.dir > 0 ? -Math.PI / 2 : Math.PI / 2); }
        else { p.set(ln.c, 0.03, w); q.setFromAxisAngle(UPv, ln.dir > 0 ? Math.PI : 0); }
        s.set(1, 1, c.len);
        m.compose(p, q, s);
        this.carMesh.setMatrixAt(c.idx, m);
        // head / tail lights
        const fx = ln.axis === 'x' ? ln.dir * 2.3 : 0, fz = ln.axis === 'z' ? ln.dir * 2.3 : 0;
        const o = c.idx * 6;
        lp[o] = p.x + fx; lp[o + 1] = 0.8; lp[o + 2] = p.z + fz;
        lp[o + 3] = p.x - fx; lp[o + 4] = 0.8; lp[o + 5] = p.z - fz;
        lc[o] = 1; lc[o + 1] = 0.92; lc[o + 2] = 0.75;
        const brake = c.v < 2 ? 1 : 0.55;
        lc[o + 3] = brake; lc[o + 4] = 0.05; lc[o + 5] = 0.03;
      }
    }
    this.carMesh.instanceMatrix.needsUpdate = true;
    this.carLights.geometry.attributes.position.needsUpdate = true;
    this.carLights.geometry.attributes.color.needsUpdate = true;
    this.carLights.material.opacity = 0.15 + night * 0.85;
    this.lampPoints.material.opacity = night * 0.95;
    this.lampPoints.visible = night > 0.01; // fully transparent glows still cost fill
    this.redPoints.material.opacity = 0.25 + night * 0.75;
    this.signalPoints.material.opacity = 0.55 + night * 0.45;
    for (const mat of this.facadeMats) mat.emissiveIntensity = night * 0.9;
    // distant cranes slew occasionally
    for (const c of this.cranes) {
      const u = c.userData;
      u.t += dt;
      if (u.pause > 0) { u.pause -= dt; continue; }
      c.rotation.y += u.speed * dt;
      if (Math.random() < dt * 0.04) { u.pause = 5 + Math.random() * 20; u.speed = -u.speed * (0.6 + Math.random() * 0.8); }
    }
    if (this.boats) {
      for (const b of this.boats) {
        const u = b.userData;
        u.t += dt * u.speed / 3000;
        const v = ((u.t % 1) + 1) % 1;
        const along = lerp(-1500, 1500, v);
        if (this.waterLine.axis === 'z') { b.position.set(along, 0, this.waterLine.v + u.off); b.rotation.y = u.speed > 0 ? Math.PI / 2 : -Math.PI / 2; }
        else { b.position.set(this.waterLine.v + u.off, 0, along); b.rotation.y = u.speed > 0 ? 0 : Math.PI; }
      }
    }
    if (camPos) { this.skyline.position.x = camPos.x; this.skyline.position.z = camPos.z; }
  }

  setNightTint(c) {
    if (this.skyline) this.skyline.material.color.copy(c);
  }

  /** Snow lying on the ground: fades the ground textures toward white (dimmer at night). */
  setSnow(cover, night) {
    setSnowOn(this.snowMats, cover, night);
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
}
