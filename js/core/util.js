// Small math + formatting helpers shared across the game.
export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;
export const G = 9.81;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (b === a ? 0 : (v - a) / (b - a));
export const remap = (v, a, b, c, d) => lerp(c, d, clamp(invLerp(a, b, v), 0, 1));
export const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential smoothing. */
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const approach = (v, target, maxDelta) => {
  if (v < target) return Math.min(v + maxDelta, target);
  return Math.max(v - maxDelta, target);
};
export const wrapAngle = (a) => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};
export const angleDiff = (a, b) => wrapAngle(b - a);
export const sign = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);
export const hypot2 = (x, z) => Math.sqrt(x * x + z * z);

export function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

// ---------- unit formatting ----------
let units = 'metric';
let currency = '$';
export function setUnits(u) { units = u; }
export function getUnits() { return units; }
export function setCurrency(c) { currency = c; }
export function getCurrency() { return currency; }

export function fmtDist(m, digits = 1) {
  if (units === 'imperial') return (m * 3.28084).toFixed(digits === 1 ? 0 : digits) + ' ft';
  return m.toFixed(digits) + ' m';
}
export function fmtDistShort(m) {
  if (units === 'imperial') return Math.round(m * 3.28084) + 'ft';
  return (Math.abs(m) < 10 ? m.toFixed(1) : Math.round(m)) + 'm';
}
export function fmtMass(kg, digits = 1) {
  if (units === 'imperial') return ((kg * 2.20462) / 2000).toFixed(digits) + ' tn';
  return (kg / 1000).toFixed(digits) + ' t';
}
export function fmtSpeedWind(ms) {
  if (units === 'imperial') return Math.round(ms * 2.23694) + ' mph';
  return Math.round(ms * 3.6) + ' km/h';
}
export function fmtMoney(v) {
  const neg = v < 0;
  const s = Math.round(Math.abs(v)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + currency + s;
}
export function fmtTime(hours) {
  const h = Math.floor(hours) % 24;
  const m = Math.floor((hours % 1) * 60);
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}
export function fmtDuration(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h > 0) return h + 'h ' + String(m).padStart(2, '0') + 'm';
  if (m > 0) return m + 'm ' + String(s).padStart(2, '0') + 's';
  return s + 's';
}

export function detectCurrency() {
  try {
    const lang = (navigator.language || 'en-US').toUpperCase();
    if (lang.endsWith('-GB')) return '£';
    const euro = ['-IE', '-DE', '-FR', '-ES', '-IT', '-NL', '-BE', '-AT', '-PT', '-FI', '-GR', '-SK', '-SI', '-EE', '-LV', '-LT', '-LU', '-MT', '-CY', '-HR'];
    if (euro.some((e) => lang.endsWith(e))) return '€';
    if (/^(DE|FR|ES|IT|NL|PT|FI|EL|SK|SL|ET|LV|LT|GA)\b/.test(lang)) return '€';
  } catch (e) { /* ignore */ }
  return '$';
}

/** Simple event emitter. */
export class Emitter {
  constructor() { this._h = {}; }
  on(ev, fn) { (this._h[ev] || (this._h[ev] = [])).push(fn); return () => this.off(ev, fn); }
  off(ev, fn) { const a = this._h[ev]; if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } }
  emit(ev, ...args) { const a = this._h[ev]; if (a) for (const fn of a.slice()) fn(...args); }
}

/** Axis aligned box helper used by the collision world. */
export class AABB {
  constructor(minX, minY, minZ, maxX, maxY, maxZ, tag = 'static', owner = null) {
    this.minX = minX; this.minY = minY; this.minZ = minZ;
    this.maxX = maxX; this.maxY = maxY; this.maxZ = maxZ;
    this.tag = tag; this.owner = owner; this.enabled = true;
  }
  static fromCenter(cx, cy, cz, hx, hy, hz, tag, owner) {
    return new AABB(cx - hx, cy - hy, cz - hz, cx + hx, cy + hy, cz + hz, tag, owner);
  }
  set(minX, minY, minZ, maxX, maxY, maxZ) {
    this.minX = minX; this.minY = minY; this.minZ = minZ;
    this.maxX = maxX; this.maxY = maxY; this.maxZ = maxZ;
    return this;
  }
  overlaps(b) {
    return this.minX < b.maxX && this.maxX > b.minX && this.minY < b.maxY && this.maxY > b.minY && this.minZ < b.maxZ && this.maxZ > b.minZ;
  }
  containsXZ(x, z, m = 0) {
    return x >= this.minX - m && x <= this.maxX + m && z >= this.minZ - m && z <= this.maxZ + m;
  }
}

/** Rectangle on the ground plane (axis aligned). */
export class Rect {
  constructor(x0, z0, x1, z1) {
    this.x0 = Math.min(x0, x1); this.z0 = Math.min(z0, z1);
    this.x1 = Math.max(x0, x1); this.z1 = Math.max(z0, z1);
  }
  static c(cx, cz, w, d) { return new Rect(cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2); }
  get w() { return this.x1 - this.x0; }
  get d() { return this.z1 - this.z0; }
  get cx() { return (this.x0 + this.x1) / 2; }
  get cz() { return (this.z0 + this.z1) / 2; }
  contains(x, z, m = 0) { return x >= this.x0 + m && x <= this.x1 - m && z >= this.z0 + m && z <= this.z1 - m; }
  intersects(r, m = 0) {
    return this.x0 - m < r.x1 && this.x1 + m > r.x0 && this.z0 - m < r.z1 && this.z1 + m > r.z0;
  }
  expand(m) { return new Rect(this.x0 - m, this.z0 - m, this.x1 + m, this.z1 + m); }
  /** min/max distance of rect corners from origin */
  maxDist(x = 0, z = 0) {
    let m = 0;
    for (const px of [this.x0, this.x1]) for (const pz of [this.z0, this.z1]) m = Math.max(m, Math.hypot(px - x, pz - z));
    return m;
  }
  minDist(x = 0, z = 0) {
    const dx = Math.max(this.x0 - x, 0, x - this.x1);
    const dz = Math.max(this.z0 - z, 0, z - this.z1);
    return Math.hypot(dx, dz);
  }
}
