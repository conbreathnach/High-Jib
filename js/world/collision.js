// Static collision world: AABBs in a uniform XZ grid, with box-vs-world resolution.
import { AABB } from '../core/util.js';

export class CollisionWorld {
  constructor(cell = 8) {
    this.cell = cell;
    this.grid = new Map();
    this.items = new Set();
    this._stamp = 0;
  }
  _keys(b) {
    const c = this.cell;
    const x0 = Math.floor(b.minX / c), x1 = Math.floor(b.maxX / c);
    const z0 = Math.floor(b.minZ / c), z1 = Math.floor(b.maxZ / c);
    const keys = [];
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) keys.push(x * 73856093 ^ z * 19349663);
    return keys;
  }
  add(b) {
    if (this.items.has(b)) this.remove(b);
    this.items.add(b);
    b._keys = this._keys(b);
    for (const k of b._keys) {
      let arr = this.grid.get(k);
      if (!arr) { arr = []; this.grid.set(k, arr); }
      arr.push(b);
    }
    return b;
  }
  addBox(minX, minY, minZ, maxX, maxY, maxZ, tag = 'static', owner = null) {
    return this.add(new AABB(minX, minY, minZ, maxX, maxY, maxZ, tag, owner));
  }
  remove(b) {
    if (!b || !this.items.has(b)) return;
    this.items.delete(b);
    for (const k of b._keys || []) {
      const arr = this.grid.get(k);
      if (arr) { const i = arr.indexOf(b); if (i >= 0) arr.splice(i, 1); }
    }
  }
  update(b) { this.add(b); }
  removeOwner(owner) {
    for (const b of [...this.items]) if (b.owner === owner) this.remove(b);
  }
  query(minX, minZ, maxX, maxZ, out = []) {
    out.length = 0;
    const st = ++this._stamp;
    const c = this.cell;
    const x0 = Math.floor(minX / c), x1 = Math.floor(maxX / c);
    const z0 = Math.floor(minZ / c), z1 = Math.floor(maxZ / c);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const arr = this.grid.get(x * 73856093 ^ z * 19349663);
      if (!arr) continue;
      for (const b of arr) {
        if (b._st === st || !b.enabled) continue;
        b._st = st;
        if (b.maxX > minX && b.minX < maxX && b.maxZ > minZ && b.minZ < maxZ) out.push(b);
      }
    }
    return out;
  }
  /** Highest surface top at point x,z (below maxY). */
  topAt(x, z, maxY = 1e9, ignore = null) {
    let best = 0, hit = null;
    const arr = this.query(x - 0.01, z - 0.01, x + 0.01, z + 0.01, _q);
    for (const b of arr) {
      if (ignore && (b === ignore || b.owner === ignore)) continue;
      if (b.maxY <= maxY + 0.05 && b.maxY > best) { best = b.maxY; hit = b; }
    }
    return { y: best, hit };
  }
  /**
   * Resolve a dynamic box (half extents hx,hy,hz centred at c) against the world.
   * prevMinY: bottom of the box last step (to prefer vertical resolution when coming from above).
   * Returns accumulated push and contact flags in `res`.
   */
  resolve(cx, cy, cz, hx, hy, hz, prevMinY, ignoreOwner, res) {
    res.px = 0; res.py = 0; res.pz = 0; res.supported = false; res.side = false; res.top = false; res.hit = null; res.supportHit = null; res.nx = 0; res.nz = 0;
    // ground
    if (cy - hy < 0) { res.py = -(cy - hy); cy += res.py; res.supported = true; res.supportHit = null; }
    const arr = this.query(cx - hx, cz - hz, cx + hx, cz + hz, _q);
    for (let pass = 0; pass < 2; pass++) {
      for (const b of arr) {
        if (ignoreOwner && b.owner === ignoreOwner) continue;
        const minX = cx - hx, maxX = cx + hx, minY = cy - hy, maxY = cy + hy, minZ = cz - hz, maxZ = cz + hz;
        if (!(minX < b.maxX && maxX > b.minX && minY < b.maxY && maxY > b.minY && minZ < b.maxZ && maxZ > b.minZ)) continue;
        const oxp = b.maxX - minX, oxn = maxX - b.minX;
        const oyp = b.maxY - minY, oyn = maxY - b.minY;
        const ozp = b.maxZ - minZ, ozn = maxZ - b.minZ;
        const ox = Math.min(oxp, oxn), oy = Math.min(oyp, oyn), oz = Math.min(ozp, ozn);
        const fromAbove = prevMinY >= b.maxY - 0.08;
        if (fromAbove || (oy <= ox && oy <= oz)) {
          if (fromAbove || oyp < oyn) { cy += oyp; res.py += oyp; res.supported = true; res.supportHit = b; }
          else { cy -= oyn; res.py -= oyn; res.top = true; }
        } else if (ox <= oz) {
          if (oxp < oxn) { cx += oxp; res.px += oxp; res.nx = 1; } else { cx -= oxn; res.px -= oxn; res.nx = -1; }
          res.side = true;
        } else {
          if (ozp < ozn) { cz += ozp; res.pz += ozp; res.nz = 1; } else { cz -= ozn; res.pz -= ozn; res.nz = -1; }
          res.side = true;
        }
        res.hit = b;
      }
    }
    return res;
  }
}
const _q = [];
