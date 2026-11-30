// Seeded random number generation so sites can be regenerated from a seed.
export function hashString(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

export class RNG {
  constructor(seed = 1) {
    this.s = (typeof seed === 'string' ? hashString(seed) : seed >>> 0) || 0x9e3779b9;
  }
  next() {
    // mulberry32
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a, b) { return a + (b - a) * this.next(); }
  int(a, b) { return Math.floor(this.range(a, b + 1)); }
  chance(p) { return this.next() < p; }
  pick(arr) { return arr[Math.floor(this.next() * arr.length)]; }
  sign() { return this.next() < 0.5 ? -1 : 1; }
  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  /** items: array of [weight, value] */
  weighted(items) {
    let total = 0;
    for (const it of items) total += it[0];
    let r = this.next() * total;
    for (const it of items) { r -= it[0]; if (r <= 0) return it[1]; }
    return items[items.length - 1][1];
  }
  gauss() {
    let u = 0, v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  fork(salt) { return new RNG(hashString(String(this.s) + ':' + salt)); }
  get state() { return this.s; }
  set state(v) { this.s = v >>> 0; }
}

export function randomSeed() {
  const words = ['NORTH', 'RIVER', 'OAK', 'IRON', 'STONE', 'HARBOUR', 'SUMMIT', 'BRIDGE', 'MILL', 'QUAY', 'PARK', 'CROWN', 'ELM', 'DOCK', 'FORGE', 'VALE', 'CLIFF', 'HILL', 'GATE', 'MARKET'];
  const w = words[Math.floor(Math.random() * words.length)];
  return w + '-' + Math.floor(1000 + Math.random() * 9000);
}
