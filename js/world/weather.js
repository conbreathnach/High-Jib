// Weather: wind (with height profile + gusts), clouds, rain, fog, storms, lightning.
import * as THREE from 'three';
import { clamp, lerp, damp, TAU } from '../core/util.js';
import { cloudTexture, flakeTexture } from '../core/textures.js';
import { RNG } from '../core/rng.js';

export const PRESETS = {
  clear:    { label: 'Clear', icon: '☀', cloud: 0.08, rain: 0, fog: 0, wind: 3.0 },
  fair:     { label: 'Fair', icon: '🌤', cloud: 0.32, rain: 0, fog: 0, wind: 5.0 },
  cloudy:   { label: 'Cloudy', icon: '⛅', cloud: 0.62, rain: 0, fog: 0.08, wind: 6.5 },
  overcast: { label: 'Overcast', icon: '☁', cloud: 0.9, rain: 0, fog: 0.18, wind: 7.5 },
  drizzle:  { label: 'Drizzle', icon: '🌦', cloud: 0.95, rain: 0.3, fog: 0.3, wind: 7 },
  rain:     { label: 'Rain', icon: '🌧', cloud: 1, rain: 0.8, fog: 0.38, wind: 9 },
  fog:      { label: 'Fog', icon: '🌫', cloud: 0.8, rain: 0, fog: 1, wind: 1.5 },
  windy:    { label: 'Windy', icon: '💨', cloud: 0.45, rain: 0, fog: 0, wind: 12.5 },
  storm:    { label: 'Storm', icon: '⛈', cloud: 1, rain: 1, fog: 0.45, wind: 19.5 },
  snow:     { label: 'Snow', icon: '🌨', cloud: 0.92, rain: 0, snow: 1, fog: 0.42, wind: 4 },
};
const NEXT = {
  clear: [[4, 'clear'], [4, 'fair'], [1, 'windy'], [1, 'fog']],
  fair: [[3, 'fair'], [3, 'clear'], [3, 'cloudy'], [1, 'windy']],
  cloudy: [[3, 'fair'], [2, 'cloudy'], [3, 'overcast'], [1, 'windy']],
  overcast: [[2, 'cloudy'], [2, 'overcast'], [2, 'drizzle'], [1, 'rain'], [1, 'fog']],
  drizzle: [[2, 'overcast'], [2, 'rain'], [1, 'drizzle'], [1, 'cloudy']],
  rain: [[2, 'drizzle'], [2, 'overcast'], [1, 'rain'], [1, 'storm']],
  fog: [[3, 'cloudy'], [2, 'fair'], [1, 'overcast']],
  windy: [[3, 'fair'], [2, 'cloudy'], [1, 'windy'], [1, 'storm']],
  storm: [[3, 'rain'], [2, 'windy'], [1, 'overcast']],
  snow: [[4, 'snow'], [2, 'overcast'], [1, 'cloudy']], // only ever chosen, never rolled into
};

export const WIND_WARN = 14;   // m/s at jib (~50 km/h)
export const WIND_STOP = 20;   // m/s at jib (72 km/h)

export class Weather {
  constructor(scene, seed = 1, opts = {}) {
    this.scene = scene;
    this.rng = new RNG(seed);
    this.mode = opts.mode || 'dynamic';
    this.preset = opts.preset || this.rng.pick(['clear', 'fair', 'fair', 'cloudy']);
    const p = PRESETS[this.preset];
    this.cloud = p.cloud; this.rain = p.rain; this.fog = p.fog; this.windBase = p.wind;
    this.snow = p.snow || 0;
    this.snowCover = this.snow; // how white the ground is (settles while it snows, melts after)
    this.windDir = this.rng.range(0, TAU);
    this.timer = this.rng.range(240, 600);
    this.t = 0;
    this.gust = 0;
    this.gustEvent = 0;
    this.lightningT = 8;
    this.onLightning = null;

    // rain streaks around the camera
    const N = 1400;
    this.rainN = N;
    const pos = new Float32Array(N * 6);
    this.drops = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      this.drops[i * 3] = (Math.random() - 0.5) * 60;
      this.drops[i * 3 + 1] = Math.random() * 40 - 20;
      this.drops[i * 3 + 2] = (Math.random() - 0.5) * 60;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.rainLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xaebdcc, transparent: true, opacity: 0.0, depthWrite: false, fog: true }));
    this.rainLines.frustumCulled = false;
    scene.add(this.rainLines);

    // snowflakes around the camera
    const SN = 1600;
    this.snowN = SN;
    this.flakes = new Float32Array(SN * 3);
    for (let i = 0; i < SN; i++) {
      this.flakes[i * 3] = (Math.random() - 0.5) * 70;
      this.flakes[i * 3 + 1] = Math.random() * 44 - 22;
      this.flakes[i * 3 + 2] = (Math.random() - 0.5) * 70;
    }
    const sgeo = new THREE.BufferGeometry();
    sgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SN * 3), 3));
    this.snowPts = new THREE.Points(sgeo, new THREE.PointsMaterial({ map: flakeTexture(), color: 0xffffff, size: 0.2, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, fog: true }));
    this.snowPts.frustumCulled = false;
    this.snowPts.visible = false;
    scene.add(this.snowPts);

    // clouds
    this.clouds = [];
    const tex = cloudTexture();
    const NC = opts.clouds || 22;
    for (let i = 0; i < NC; i++) {
      const m = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, fog: false, color: 0xffffff });
      const s = new THREE.Sprite(m);
      const a = this.rng.range(0, TAU), r = this.rng.range(200, 1800);
      s.position.set(Math.cos(a) * r, this.rng.range(380, 650), Math.sin(a) * r);
      const sc = this.rng.range(280, 560) * Math.sqrt(22 / NC);
      s.scale.set(sc, sc * 0.45, 1);
      s.userData.baseOp = this.rng.range(0.5, 0.95);
      s.userData.thresh = i / NC;
      s.renderOrder = -900;
      scene.add(s);
      this.clouds.push(s);
    }
  }

  setMode(mode, preset) {
    this.mode = mode;
    if (mode === 'fixed' && preset) this.setPreset(preset, true);
  }

  setPreset(name, instant = false) {
    this.preset = name;
    if (instant) {
      const p = PRESETS[name];
      this.cloud = p.cloud; this.rain = p.rain; this.fog = p.fog; this.windBase = p.wind;
      this.snow = p.snow || 0;
      this.snowCover = p.snow ? 1 : 0;
    }
  }

  get presetInfo() { return PRESETS[this.preset]; }

  /** Wind speed (m/s) at height y, including gusts. */
  speedAt(y) {
    if (this.calm) return 0; // cheat: dead calm
    const prof = Math.pow(Math.max(y, 2) / 10, 0.16);
    return this.windBase * prof * (1 + this.gust) * (this.windMul ?? 1);
  }

  /** Wind velocity vector at a world position. */
  at(p, out) {
    const s = this.speedAt(p.y) * (1 + 0.08 * Math.sin(p.x * 0.05 + this.t * 0.6) * Math.cos(p.z * 0.04 - this.t * 0.4));
    const d = this.windDir + 0.12 * Math.sin(this.t * 0.11 + p.x * 0.01);
    return out.set(Math.sin(d) * s, 0, Math.cos(d) * s);
  }

  update(dt, cameraPos, nightColor) {
    this.t += dt;
    // weather transitions
    if (this.mode === 'dynamic') {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.preset = this.rng.weighted(NEXT[this.preset] || [[1, 'fair']]);
        this.timer = this.rng.range(300, 780);
        if (this.preset === 'storm') this.timer = this.rng.range(120, 260);
      }
    }
    const p = PRESETS[this.preset];
    const k = 1 - Math.exp(-dt / 45);
    this.cloud = lerp(this.cloud, p.cloud, k);
    this.rain = lerp(this.rain, p.rain, k * 1.4);
    this.fog = lerp(this.fog, p.fog, k);
    this.snow = lerp(this.snow || 0, p.snow || 0, k * 1.4);
    // snow settles over a couple of minutes and melts more slowly once it stops
    this.snowCover = clamp((this.snowCover || 0) + (this.snow > 0.2 ? dt / 90 * this.snow : -dt / 260), 0, 1);
    this.windBase = lerp(this.windBase, p.wind, k * 0.8);
    this.windDir += (Math.sin(this.t * 0.013) * 0.004 + (this.rng.next() - 0.5) * 0.002) * dt * 10;
    // gusts: smooth noise + occasional bursts
    const n = Math.sin(this.t * 0.37) * 0.5 + Math.sin(this.t * 0.91 + 1.3) * 0.3 + Math.sin(this.t * 2.3 + 0.4) * 0.2;
    if (this.gustEvent <= 0 && this.rng.next() < dt * 0.03 * (this.windBase / 6)) this.gustEvent = this.rng.range(3, 7);
    let burst = 0;
    if (this.gustEvent > 0) { this.gustEvent -= dt; burst = Math.sin(Math.min(1, this.gustEvent / 5) * Math.PI) * 0.35; }
    this.gust = 0.16 * n + burst;

    // lightning in storms
    if (this.preset === 'storm' && this.rain > 0.7) {
      this.lightningT -= dt;
      if (this.lightningT <= 0) {
        this.lightningT = this.rng.range(6, 22);
        if (this.onLightning) this.onLightning(this.rng.range(0.5, 3.5));
      }
    }

    // rain particles
    const r = this.rain;
    this.rainLines.visible = r > 0.02;
    if (this.rainLines.visible && cameraPos) {
      this.rainLines.material.opacity = 0.18 + r * 0.32;
      const pos = this.rainLines.geometry.attributes.position.array;
      const wd = this.windDir, ws = this.speedAt(cameraPos.y);
      const wx = Math.sin(wd) * ws, wz = Math.cos(wd) * ws;
      const vy = -11;
      const count = Math.floor(this.rainN * (0.25 + r * 0.75));
      for (let i = 0; i < this.rainN; i++) {
        const j = i * 3;
        let x = this.drops[j] + wx * dt * 0.6, y = this.drops[j + 1] + vy * dt, z = this.drops[j + 2] + wz * dt * 0.6;
        if (y < -20) { y += 40; x = (Math.random() - 0.5) * 60; z = (Math.random() - 0.5) * 60; }
        if (x > 30) x -= 60; if (x < -30) x += 60; if (z > 30) z -= 60; if (z < -30) z += 60;
        this.drops[j] = x; this.drops[j + 1] = y; this.drops[j + 2] = z;
        const o = i * 6;
        if (i < count) {
          pos[o] = cameraPos.x + x; pos[o + 1] = cameraPos.y + y; pos[o + 2] = cameraPos.z + z;
          pos[o + 3] = pos[o] - wx * 0.05; pos[o + 4] = pos[o + 1] - vy * 0.05; pos[o + 5] = pos[o + 2] - wz * 0.05;
        } else {
          pos[o] = pos[o + 3] = cameraPos.x; pos[o + 1] = pos[o + 4] = -999; pos[o + 2] = pos[o + 5] = cameraPos.z;
        }
      }
      this.rainLines.geometry.attributes.position.needsUpdate = true;
    }

    // snowflakes: drift with the wind, wobble as they fall
    const sn = this.snow || 0;
    this.snowPts.visible = sn > 0.02 && !!cameraPos;
    if (this.snowPts.visible) {
      this.snowPts.material.opacity = 0.55 + sn * 0.4;
      const pos = this.snowPts.geometry.attributes.position.array;
      const wd = this.windDir, ws = this.speedAt(cameraPos.y) * 0.45;
      const wx = Math.sin(wd) * ws, wz = Math.cos(wd) * ws;
      const count = Math.floor(this.snowN * (0.3 + sn * 0.7));
      for (let i = 0; i < this.snowN; i++) {
        const j = i * 3;
        const wob = Math.sin(this.t * 1.3 + i * 1.7) * 0.6;
        let x = this.flakes[j] + (wx + wob) * dt, y = this.flakes[j + 1] - 1.3 * dt, z = this.flakes[j + 2] + (wz + Math.cos(this.t * 1.1 + i) * 0.5) * dt;
        if (y < -22) { y += 44; x = (Math.random() - 0.5) * 70; z = (Math.random() - 0.5) * 70; }
        if (x > 35) x -= 70; if (x < -35) x += 70; if (z > 35) z -= 70; if (z < -35) z += 70;
        this.flakes[j] = x; this.flakes[j + 1] = y; this.flakes[j + 2] = z;
        if (i < count) { pos[j] = cameraPos.x + x; pos[j + 1] = cameraPos.y + y; pos[j + 2] = cameraPos.z + z; }
        else { pos[j] = cameraPos.x; pos[j + 1] = -999; pos[j + 2] = cameraPos.z; }
      }
      this.snowPts.geometry.attributes.position.needsUpdate = true;
    }

    // clouds drift with wind and fade in with cover
    const wd = this.windDir, cs = this.windBase * 2.2;
    const dx = Math.sin(wd) * cs * dt, dz = Math.cos(wd) * cs * dt;
    for (const c of this.clouds) {
      c.position.x += dx; c.position.z += dz;
      const rr = Math.hypot(c.position.x, c.position.z);
      if (rr > 2000) { c.position.x *= -0.95; c.position.z *= -0.95; }
      const vis = clamp((this.cloud - c.userData.thresh * 0.9) * 3, 0, 1);
      c.material.opacity = vis * c.userData.baseOp * (0.75 + this.cloud * 0.25);
      c.visible = c.material.opacity > 0.01; // invisible sprites still cost a blended quad
      if (nightColor) c.material.color.copy(nightColor);
    }
  }

  get windAtJib() { return this.speedAt(60); }
}
