// Game orchestrator: renderer, world lifecycle, main loop, cameras, saving, tutorial.
import * as THREE from 'three';
import { clamp, lerp, damp, wrapAngle, Emitter, setUnits, setCurrency, TAU } from '../core/util.js';
import { RNG, randomSeed, hashString } from '../core/rng.js';
import { setMaxAnisotropy } from '../core/textures.js';
import { GeoBuilder, Materials, meshFrom } from '../core/geom.js';
import { Input } from '../core/input.js';
import { AudioEngine } from '../core/audio.js';
import { CollisionWorld } from '../world/collision.js';
import { Environment } from '../world/env.js';
import { Weather, PRESETS } from '../world/weather.js';
import { City } from '../world/city.js';
import { Site, SITE_TYPES } from '../world/site.js';
import { Vehicles } from '../world/vehicles.js';
import { Workers } from '../world/workers.js';
import { Birds } from '../world/birds.js';
import { Crane, JB, CAB_LAYER } from '../crane/crane.js';
import { CRANE_MODELS, LIVERIES } from '../crane/models.js';
import { Hook } from '../crane/hook.js';
import { EYE } from '../crane/cab.js';
import { HEIGHT, heightNeeds, sectionsFor } from '../crane/height.js';
import { Jobs } from './jobs.js';
import { Radio } from './radio.js';
import { Autopilot } from './autopilot.js';
import { Career, loadSettings, saveSettings, loadCareer, newCareer, loadSite, saveSite, clearSite, DIFFICULTY } from './career.js';
import { HUD } from '../ui/hud.js';
import { Menus } from '../ui/menus.js';

const STEP = 1 / 120;
const QUALITY = {
  low: { pr: 0.85, shadows: 0, pip: [224, 168], pipHz: 12, city: 480, aa: false, traffic: 60 },
  medium: { pr: 1.0, shadows: 1, pip: [256, 192], pipHz: 20, city: 640, aa: false, traffic: 110 },
  high: { pr: 1.5, shadows: 2, pip: [320, 240], pipHz: 30, city: 850, aa: true, traffic: 170 },
};
// auto-quality ladder: each step trades a little more image quality for speed
const PERF_STEPS = [
  { prMul: 1.0, pipHz: null, shadows: null },
  { prMul: 1.0, pipHz: 10, shadows: null },
  { prMul: 0.86, pipHz: 10, shadows: 1 },
  { prMul: 0.86, pipHz: 8, shadows: 0 },
  { prMul: 0.76, pipHz: 8, shadows: 0 },
  { prMul: 0.68, pipHz: 6, shadows: 0 },
  { prMul: 0.6, pipHz: 5, shadows: 0 },
];

// Cab view is drawn in two passes: the world with a near plane well out from the eye (10x the depth
// precision, so ground layers never fight), then the cab interior on top with its own close near plane.
const WORLD_NEAR = 0.5, CAB_NEAR = 0.05, WORLD_MASK = 0b11; // layers 0 (site) + 1 (city)

const TUTORIAL = [
  { text: 'Welcome to the cab — <b>50 metres up</b>. You run this tower crane. The <b>banksman</b> on the ground talks you through every lift on the radio (top left).', next: true },
  { text: '<b>Left stick ↔</b>: push it left or right to <b>slew</b> the whole crane round. Give it a go.', check: (g, s) => Math.abs(g.crane.slew - s.slew0) > 0.12 },
  { text: '<b>Left stick ↕</b>: push up to run the <b>trolley out</b> along the jib, down to bring it <b>in</b>.', check: (g, s) => Math.abs(g.crane.trolley - s.trolley0) > 3 },
  { text: '<b>Right stick ↕</b>: push down to <b>lower</b> the hook, up to <b>hoist</b>.', check: (g, s) => Math.abs(g.crane.rope - s.rope0) > 3 },
  { text: 'Drag anywhere else to <b>look around</b> — try looking down through the floor window. <b>Pinch</b> to zoom. <b>TRACK</b> keeps your eyes on the hook.', next: true },
  { text: 'Loads swing like a pendulum. Start and stop gently, and tap <b>FINE</b> for slow, precise moves near the ground. The <b>hook camera</b> (left) looks straight down from the trolley.', next: true },
  { text: 'The <b>LMI</b> panel (right) shows load against capacity at your radius. Capacity drops as you trolley out — at 100% the limiter cuts you out. Sound the <b>HORN</b> before swinging over people.', next: true },
  { text: 'Your first job is coming in on the radio. Follow the <b>yellow marker</b>, then the <b>blue ghost</b> to the drop. Good luck!', next: true, final: true },
];

export class Game {
  constructor(canvas) {
    this.version = '1.0.0';
    this.canvas = canvas;
    this.events = new Emitter();
    this.settings = loadSettings();
    // secret cheat menu switches (Menu → Career, tap the yellow career card); kept between sessions
    this.cheats = Object.assign({ speed: false, strong: false, steady: false, fiveStar: false, noPenalty: false, freezeTime: false, calm: false, moon: false }, this.settings.cheats || {});
    setUnits(this.settings.units);
    setCurrency(this.settings.currency);
    const cd = loadCareer();
    this.career = new Career(cd || newCareer(), this.events);
    this.firstRun = !cd;
    this.hasSave = !!loadSite();
    this.params = new URLSearchParams(location.search);
    this.debug = this.params.has('debug');
    this.timeScale = parseFloat(this.params.get('speed') || '1') || 1;
    this.state = 'loading';
    this.mode = 'cab';
    this.time = 0;
    this.hour = 7.2;
    this.day = 1;
    this.fps = 60;
    this.frameN = 0;
    this.acc = 0;
    this.saveT = 20;
    this.look = { yaw: 0, pitch: -0.38, tYaw: 0, tPitch: -0.38 };
    this.orbit = { yaw: 0.8, pitch: 0.45, dist: 150, target: new THREE.Vector3() };
    this.trackOn = this.settings.autoLook;
    this.pipVisible = this.settings.hookCam;
    this.pipLarge = this.settings.hookCamLarge;
    this.cameraShake = 0;
    this.perf = { lowT: 0, highT: 0 };
    this._initRenderer();
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(this.settings.fov, innerWidth / innerHeight, WORLD_NEAR, 4200);
    this.orbitCam = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 1.0, 5000);
    this.hookCam = new THREE.PerspectiveCamera(45, 4 / 3, 1.0, 600);
    this.camera.layers.mask = WORLD_MASK;
    this.orbitCam.layers.enable(1);
    this.orbitCam.layers.enable(CAB_LAYER);
    this.activeCam = this.orbitCam;
    this.env = new Environment(this.scene, this.renderer, { shadows: this.q.shadows });
    this.weather = new Weather(this.scene, 1, { mode: this.settings.weatherMode === 'dynamic' ? 'dynamic' : 'fixed', preset: this.settings.weatherMode === 'dynamic' ? undefined : this.settings.weatherMode, clouds: this.qName === 'high' ? 22 : this.qName === 'medium' ? 15 : 10 });
    this.weather.onLightning = (d) => { this.env.lightning(); this.audio.thunder(d); };
    this.hud = new HUD();
    this.audio = new AudioEngine(this.settings);
    this.menus = new Menus(this);
    this.input = new Input({ joyL: document.getElementById('joyL'), joyR: document.getElementById('joyR'), lookTarget: canvas }, this.settings);
    this.input.anyInputCb = () => this.audio.unlock();
    this.autopilot = new Autopilot(this);
    this._bindControls();
    this._initPip();
    window.addEventListener('resize', () => this._resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { this.save(); this.audio.suspend(); if (this.state === 'playing') this.pause('site'); }
      else this.audio.resume();
    });
    window.addEventListener('pagehide', () => this.save());
    this.events.on('achievement', (a) => { this.hud.toast(`<div class="sub">ACHIEVEMENT UNLOCKED</div>${a.icon} <b>${a.name}</b><div class="sub">${a.desc}</div>`, 'ach', 4.5); this.audio.fanfare(); });
    this.events.on('promoted', (gr) => { this.hud.big('PROMOTED!', 'ok', 3); this.hud.toast(`You're now a <b>${gr.name}</b>`, 'ok', 5); this.audio.fanfare(); });
    if (this.debug) { window.__hj = this; window.THREE = THREE; }
  }

  _initRenderer() {
    const qName = this.settings.quality === 'auto' ? (this._guessQuality()) : this.settings.quality;
    this.qName = qName;
    this.q = { ...QUALITY[qName] };
    // stencil: true asks for a packed depth-stencil buffer, which guarantees 24-bit depth (some phones
    // hand out a 16-bit depth buffer otherwise, and distant surfaces then flicker through each other)
    const r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: this.q.aa, powerPreference: 'high-performance', stencil: true });
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1.0;
    r.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = r;
    setMaxAnisotropy(r.capabilities.getMaxAnisotropy());
    this.maxPR = Math.min(window.devicePixelRatio || 1, this.q.pr) * this.settings.resScale;
    this.pixelRatio = this.maxPR;
    r.setPixelRatio(this.pixelRatio);
    r.setSize(innerWidth, innerHeight, false);
  }

  _guessQuality() {
    if (this._guessed) return this._guessed;
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
    const cores = navigator.hardwareConcurrency || 4;
    let gpu = '';
    try {
      const gl = document.createElement('canvas').getContext('webgl');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
      const lose = gl && gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    } catch (e) { /* ignore */ }
    const strong = /RTX|GTX 1[06-9]|GTX 9[78]|Radeon RX|Radeon Pro|Apple M[1-9]/i.test(gpu);
    const weak = /Intel|UHD|Iris|HD Graphics|Mali|Adreno [1-5]|PowerVR|SwiftShader|llvmpipe|Microsoft Basic/i.test(gpu);
    let q = 'medium';
    const mem = navigator.deviceMemory || 4;
    if (mobile) q = cores <= 2 || mem <= 2 || /Mali-[GT][0-7]\d|Adreno \(TM\) [1-5]\d\d|PowerVR/i.test(gpu) ? 'low' : 'medium';
    else if (strong && !weak) q = 'high';
    else if (weak) q = 'medium';
    this._guessed = q;
    this.gpuName = gpu;
    return q;
  }

  _initPip() {
    this.pipRT = new THREE.WebGLRenderTarget(this.q.pip[0], this.q.pip[1], { depthBuffer: true });
    this.overlayScene = new THREE.Scene();
    this.overlayCam = new THREE.OrthographicCamera(0, innerWidth, innerHeight, 0, -1, 1);
    this.pipQuad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.pipRT.texture, toneMapped: true, depthTest: false }));
    this.overlayScene.add(this.pipQuad);
    this.pipT = 0;
  }

  // ---------------------------------------------------------------- world lifecycle
  async boot(progress) {
    progress(0.3, 'Surveying the site…');
    await nextFrame();
    const saved = loadSite();
    if (saved) {
      try { this.buildSite(saved.seed, saved.type, saved); }
      catch (e) { console.error('Save restore failed, starting fresh', e); clearSite(); this.buildSite(randomSeed(), 'tower', null); }
    } else { const keys = Object.keys(SITE_TYPES); this.buildSite(randomSeed(), this.firstRun ? 'tower' : keys[Math.floor(Math.random() * keys.length)], null); }
    progress(0.85, 'Erecting the crane…');
    await nextFrame();
    this._resize();
    this.state = 'title';
    this.mode = 'orbit';
    progress(1, 'Ready');
  }

  buildSite(seed, type, saved, custom = null) {
    this._disposeSite();
    const c = this.career.d;
    if (!saved) {
      if (c.pendingCrane) { c.crane = c.pendingCrane; c.pendingCrane = null; }
      if (c.pendingLivery) { c.livery = c.pendingLivery; c.pendingLivery = null; }
    }
    const modelId = saved?.crane?.model || c.crane || 'hj150';
    const model = CRANE_MODELS[modelId] || CRANE_MODELS.hj150;
    const livery = LIVERIES.find((l) => l.id === (saved?.crane?.livery || c.livery)) || LIVERIES[0];
    this.seed = seed;
    this.rng = new RNG(seed + ':game:' + (saved ? saved.jobsDone || 0 : 0) + ':' + Date.now() % 1000);
    this.world = new CollisionWorld(8);
    this.site = new Site(this.scene, this.world, { seed, type, reachMax: model.jib - 2, state: saved?.site, daysWithoutAccident: saved?.site?.daysWithoutAccident, custom: saved ? saved.site?.custom : custom });
    // neighbouring blocks under the jib's swing are kept low-rise, so the crane can start small
    this.city = new City(this.scene, this.site.rect, { seed: hashString(seed), type: this.site.cityType, extent: this.q.city, traffic: this.q.traffic, craneR: model.jib + 4, gates: this.site.gates });
    // crane height: only as tall as the work needs right now; it climbs as the buildings rise
    const needs = heightNeeds(this.site, this.city);
    const minNow = sectionsFor(model, needs, HEIGHT.START_HEAD);
    let sections = minNow, rope = saved?.crane?.rope ?? 22;
    if (saved?.crane?.sections) {
      sections = saved.crane.sections;
      // saves from before height planning had cranes erected to the final height: trim them down
      if (!saved.crane.hv && sections > minNow) {
        rope = Math.max(3, rope - (sections - minNow) * model.sectionH);
        sections = minNow;
      }
    }
    sections = clamp(sections, HEIGHT.MIN_SECTIONS, HEIGHT.MAX_SECTIONS);
    this.crane = new Crane(this.scene, model, livery, { sections, slew: saved?.crane?.slew ?? 0.6, trolley: saved?.crane?.trolley ?? 20, rope: Math.min(rope, sections * model.sectionH) });
    this.craneTarget = saved?.crane?.hv ? (saved.crane.target ?? sections) : sections;
    this.crane.setClimbFrameVisible(true);
    this.crane.cab.setLoadChart(model);
    this._setupLayers();
    this.crane.cab.head.add(this.camera);
    this.crane.cab.setHookCamTexture(this.pipRT.texture);
    this._craneColliders();
    this.hook = new Hook(this.scene, this.world, livery);
    this.hook.reset(this.crane);
    this.birds = new Birds(this.scene, this.crane);
    this.vehicles = new Vehicles(this.scene, this.site, this.world, this.audio);
    this.workers = new Workers(this.scene);
    this.radio = new Radio(this.hud, this.audio, this.settings, this.rng.fork('radio'));
    this.jobs = new Jobs(this);
    this.jobs.setupCrew();
    // a waste skip left up on a deck from a previous session
    const wsUp = [...this.site.loads].find((l) => l.typeId === 'wasteSkip' && l.state === 'wasteOn');
    if (wsUp) {
      let best = null, bd = 1e9;
      for (const b of this.site.buildings) { const d = Math.hypot(b.cx - wsUp.center.x, b.cz - wsUp.center.z); if (d < bd) { bd = d; best = b; } }
      this.jobs.wasteState = { building: best, load: wsUp, jobsSince: 3 };
    }
    this.site.events.on('floorComplete', (b) => this._floorComplete(b));
    this.site.events.on('toppedOut', (b) => this._toppedOut(b));
    this.hour = saved?.hour ?? 8.5;
    this.day = saved?.day ?? 1;
    this.jobsDone = saved?.jobsDone || 0;
    { const st = this.career.d.stats; this.dayStart = { lifts: st.lifts, pours: st.pours, earnings: st.earnings, floors: st.floors }; }
    this.weather.rng = new RNG(seed + ':wx');
    if (saved?.weather && this.settings.weatherMode === 'dynamic') this.weather.setPreset(saved.weather, true);
    this.ties = null;
    this.updateShadowBounds();
    this.siteCompleteShown = this.site.buildings.every((x) => x.done && x.facade >= x.floors);
    this._updateTies();
    this.applyUpgrades();
    this.applyCheats();
    this.applySettings();
    this.hud.jobChanged(null);
    this.orbit.target.set(0, this.crane.mastTopY * 0.4, 0);
    this.env.northOffset = (hashString(seed) % 628) / 100;
    this._nightOn = undefined;
    this._nightLights(false);
    this._snowKey = undefined;
    setTimeout(() => this._warmNightShaders(), 1500);
    if (!saved) { c.stats.sites = c.stats.sites || 0; }
  }

  /** Cab interior on its own layer (drawn in the cab pass); every light shines in both passes. */
  _setupLayers() {
    this.crane.cab.group.traverse((o) => { if (!o.isCamera) o.layers.set(CAB_LAYER); });
    this.scene.traverse((o) => { if (o.isLight) { o.layers.enable(0); o.layers.enable(CAB_LAYER); } });
  }

  _disposeSite() {
    if (!this.site) return;
    this.jobs.abort();
    this.radio.stop();
    for (const k of ['vehicles', 'workers', 'birds']) this[k].dispose();
    this.crane.cab.head.remove(this.camera);
    this.crane.dispose();
    for (const m of [this.hook.block, ...this.hook.ropes, this.hook.linkMesh, this.hook.segMesh, this.hook.master, this.hook.legHooks, this.hook.dropMarker, this.hook.laser]) this.scene.remove(m);
    for (const m of [this.jobs.ring, this.jobs.beam, this.jobs.ghost, this.jobs.arrowTip, this.jobs.stream, this.jobs.splash, this.jobs.tagLines]) this.scene.remove(m);
    if (this.ties) this.scene.remove(this.ties);
    this.site.dispose();
    this.city.dispose();
    this.site = null;
  }

  /** Shadow map covers the site, its buildings and the whole crane (re-fitted as things grow). */
  updateShadowBounds() {
    const r = this.site.rect, c = this.crane;
    let top = c.jibY + 12;
    for (const b of this.site.buildings) top = Math.max(top, b.heightNow + 6);
    const reach = c.model.jib + 4, cj = c.model.counterJib + 4;
    const ext = Math.max(reach, cj);
    const box = new THREE.Box3(new THREE.Vector3(Math.min(r.x0, -ext) - 6, -0.5, Math.min(r.z0, -ext) - 6), new THREE.Vector3(Math.max(r.x1, ext) + 6, top, Math.max(r.z1, ext) + 6));
    this.env.setShadowBounds(box);
  }

  _craneColliders() {
    const c = this.crane, w = c.model.mastW / 2 + 0.05;
    if (this.mastCollider) this.world.remove(this.mastCollider);
    this.mastCollider = this.world.addBox(-w, 0, -w, w, c.mastTopY + 1.2, w, 'mast', c);
    if (this.frameCollider) { this.world.remove(this.frameCollider); this.frameCollider = null; }
    if (c.climbFrame.visible) {
      const f = c.model.mastW / 2 + 0.75;
      this.frameCollider = this.world.addBox(-f, c.mastTopY - (c.climbFrameH || 7.5) - 0.1, -f, f, c.mastTopY - 0.1, f, 'climbframe', c);
    }
  }

  _updateTies() {
    // mast ties to the main building for tall climbing cranes
    if (this.ties) { this.scene.remove(this.ties); this.ties.traverse((o) => o.geometry && o.geometry.dispose()); this.ties = null; }
    const c = this.crane;
    // tie the mast to the nearest building face, if one is close enough for tie bars
    let b = null, nd = 1e9;
    for (const x of this.site.buildings) {
      if (!x.started && !x.done) continue;
      const d = Math.hypot(clamp(0, x.rect.x0, x.rect.x1), clamp(0, x.rect.z0, x.rect.z1));
      if (d < nd) { nd = d; b = x; }
    }
    if (!b || nd > 14) return;
    const g = new GeoBuilder();
    const w = c.model.mastW / 2 + 0.2;
    const near = { x: clamp(0, b.rect.x0, b.rect.x1), z: clamp(0, b.rect.z0, b.rect.z1) };
    for (let y = 32; y < c.mastTopY - 14 && y < b.topY - 1; y += 28) {
      g.box(2 * w, 0.4, 0.3, 0, y, w, 0x3a6fb0); g.box(2 * w, 0.4, 0.3, 0, y, -w, 0x3a6fb0);
      g.box(0.3, 0.4, 2 * w, w, y, 0, 0x3a6fb0); g.box(0.3, 0.4, 2 * w, -w, y, 0, 0x3a6fb0);
      const dx = near.x, dz = near.z;
      const len = Math.hypot(dx, dz);
      const nx = dx / len, nz = dz / len, px = -nz, pz = nx;
      for (const s of [-1, 1]) {
        const ax = nx * w + px * s * w * 0.8, az = nz * w + pz * s * w * 0.8;
        const bx = near.x + px * s * 2.2, bz = near.z + pz * s * 2.2;
        g.barXYZ(ax, y, az, bx, y, bz, 0.22, 0x3a6fb0);
        g.box(0.6, 0.6, 0.6, bx, y, bz, 0x3b3f44);
      }
    }
    if (!g.empty) { this.ties = meshFrom(g); this.scene.add(this.ties); }
  }

  newSite(type, seed, custom = null) {
    this.menus.close();
    this.menus.el.menu.classList.add('hidden');
    const done = this.site && this.site.summary().complete;
    if (done) this.career.d.stats.sites++;
    clearSite();
    this.buildSite(seed || randomSeed(), type, null, custom);
    this.hasSave = true;
    this.save();
    this.career.save();
    this.startPlaying(true);
    this.hud.big(this.site.name.toUpperCase(), 'ok', 3);
    this.radio.say(`Welcome to ${this.site.name}. ${SITE_TYPES[this.site.type].name} for ${this.site.company}. Crane's been certified, first lift coming up.`, { who: 'Site manager' });
  }

  // ---------------------------------------------------------------- state
  startPlaying(fresh = false) {
    this.audio.unlock();
    if (this.radio) this.radio.unlock();
    this.menus.hideTitle();
    this.menus.el.menu.classList.add('hidden');
    this.state = 'playing';
    this.mode = 'cab';
    this.hud.show(true);
    this.hasSave = true;
    this._resize();
    this._wakeLock(true);
    if (!this.settings.tutorialDone) this.startTutorial();
    else if (!fresh && this.radio) this.radio.say(`Morning! ${this.site.name}, ${this.site.buildings.filter((b) => !b.done).length} building${this.site.buildings.filter((b) => !b.done).length === 1 ? '' : 's'} on the go. Radio check — you're loud and clear.`, {});
    if (this.firstRun && this.career.d.stats.lifts === 0) this.jobs.cooldown = 3;
    this.input.sticks.L.placeDefault();
    this.input.sticks.R.placeDefault();
    this._updateButtons();
  }

  pause(tab = 'site') {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.crane.input.slew = this.crane.input.trolley = this.crane.input.hoist = 0;
    this.audio.horn(false);
    this.menus.open(tab);
    this.save();
    this._wakeLock(false);
  }

  resume() {
    if (this.menus.fromTitle) { this.menus.close(); return; }
    this.menus.el.menu.classList.add('hidden');
    if (this.state === 'paused') this.state = 'playing';
    this._wakeLock(true);
  }

  quitToTitle() {
    this.save();
    this.menus.el.menu.classList.add('hidden');
    this.state = 'title';
    this.mode = 'orbit';
    this.hud.show(false);
    this.tutorial = null;
    document.getElementById('tutorial').classList.add('hidden');
    this.menus.showTitle(true);
    this.radio.stop();
  }

  async _wakeLock(on) {
    try {
      if (on && 'wakeLock' in navigator && !this.wl) { this.wl = await navigator.wakeLock.request('screen'); this.wl.addEventListener('release', () => { this.wl = null; }); }
      if (!on && this.wl) { await this.wl.release(); this.wl = null; }
    } catch (e) { /* ignore */ }
  }

  toggleFullscreen() {
    const d = document;
    try {
      if (!d.fullscreenElement) {
        d.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => { try { screen.orientation.lock('landscape').catch(() => {}); } catch (e) { /* ignore */ } }).catch(() => {});
      } else d.exitFullscreen();
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------- controls
  _bindControls() {
    const I = this.input;
    const $ = (id) => document.getElementById(id);
    I.bindButton($('bHorn'), 'horn', { hold: true });
    I.bindButton($('bPrec'), 'precision');
    I.bindButton($('bPip'), 'hookcam');
    I.bindButton($('bView'), 'view');
    I.bindButton($('bLook'), 'track');
    I.bindButton($('bStop'), 'estop');
    $('btnPause').addEventListener('click', () => { this.audio.unlock(); this.pause('site'); });
    $('pip').addEventListener('pointerdown', (e) => { e.stopPropagation(); this.pipLarge = !this.pipLarge; this.settings.hookCamLarge = this.pipLarge; saveSettings(this.settings); });
    I.on('horn', () => { if (this.state !== 'playing') return; this.audio.horn(true); this.jobs.horn(); this.hornHeld = true; });
    I.on('hornUp', () => { this.audio.horn(false); this.hornHeld = false; });
    I.on('precision', () => { if (this.state !== 'playing') return; this.crane.precision = !this.crane.precision; this.hud.toast(this.crane.precision ? 'FINE mode — 30% speed' : 'Normal speed', '', 1.4); this._updateButtons(); });
    I.on('hookcam', () => { if (this.state !== 'playing') return; this.pipVisible = !this.pipVisible; this.settings.hookCam = this.pipVisible; saveSettings(this.settings); this._updateButtons(); });
    I.on('view', () => { if (this.state !== 'playing') return; this.mode = this.mode === 'cab' ? 'orbit' : this.mode === 'orbit' ? 'hook' : 'cab'; this.hud.toast({ cab: 'Cab view', orbit: 'Site view — drag to orbit', hook: 'Hook camera' }[this.mode], '', 1.3); if (this.mode === 'orbit') { this.orbit.yaw = this.crane.slew + Math.PI * 0.8; this.orbit.pitch = 0.78; this.orbit.dist = 110; } });
    I.on('view1', () => { this.mode = 'cab'; }); I.on('view2', () => { this.mode = 'orbit'; }); I.on('view3', () => { this.mode = 'hook'; });
    I.on('track', () => { this.trackOn = !this.trackOn; this.settings.autoLook = this.trackOn; saveSettings(this.settings); this.hud.toast(this.trackOn ? 'Hook tracking on' : 'Hook tracking off', '', 1.3); this._updateButtons(); });
    I.on('estop', () => {
      if (this.state !== 'playing') return;
      this.crane.estop = !this.crane.estop;
      if (this.crane.estop) { this.audio.beep('estop'); this.hud.big('EMERGENCY STOP', 'danger', 9999); this.radio.say('E-stop! Everyone hold!', { urgent: true }); }
      else { this.hud.big('E-STOP RESET', 'ok', 1.5); }
      this._updateButtons();
    });
    I.on('pause', () => { if (this.state === 'playing') this.pause('site'); else if (this.state === 'paused') this.resume(); });
    I.on('map', () => { if (this.state === 'playing') this.pause('site'); });
    I.on('lights', () => { if (!this.crane) return; this.crane.lightsOn = !this.crane.lightsOn; this.manualLights = true; this.hud.toast(this.crane.lightsOn ? 'Floodlights on' : 'Floodlights off', '', 1.2); });
    I.on('resetLook', () => { this.look.tYaw = 0; this.look.tPitch = -0.38; this.input.look.zoom = 1; });
    I.on('debug', () => { if (this.debug) { this.autopilot.enabled = !this.autopilot.enabled; this.hud.toast('Autopilot ' + (this.autopilot.enabled ? 'ON' : 'OFF')); } });
    const tn = $('tutNext'), ts = $('tutSkip');
    tn.addEventListener('click', () => this._tutNext());
    ts.addEventListener('click', () => this._tutEnd());
  }

  _updateButtons() {
    this.hud.setButtons({ precision: this.crane?.precision, pip: this.pipVisible, track: this.trackOn, estop: this.crane?.estop });
  }

  applySettings(key) {
    const S = this.settings;
    this.audio.applyVolumes();
    if (this.hook) {
      this.hook.markerEnabled = S.dropMarker;
      this.pipVisible = S.hookCam;
    }
    if (key === 'resScale' || key === 'quality') {
      const qn = S.quality === 'auto' ? this._guessQuality() : S.quality;
      this.qName = qn;
      this.q = { ...QUALITY[qn] };
      this.maxPR = Math.min(window.devicePixelRatio || 1, this.q.pr) * S.resScale;
      this.pixelRatio = this.maxPR;
      this.renderer.setPixelRatio(this.pixelRatio);
      this.env.setShadows(this.q.shadows);
      this.pipRT.setSize(this.q.pip[0], this.q.pip[1]);
      this.perf = { lowT: 0, highT: 0, level: 0 };
      this._resize();
      if (key === 'quality' && !!this.q.aa !== !!this.renderer.getContextAttributes().antialias) this.hud.toast('Edge smoothing switches over next time you open the game', '', 3.5);
    }
    if (key === 'weatherMode') {
      if (S.weatherMode === 'dynamic') this.weather.setMode('dynamic');
      else this.weather.setMode('fixed', S.weatherMode);
    }
    if (key === 'autoLook') this.trackOn = S.autoLook;
    this.weather.windMul = (DIFFICULTY[S.difficulty] || DIFFICULTY.normal).wind;
    if (!key || key === 'difficulty') this.applyUpgrades();
    if (!key || key === 'joySize') {
      if (this.hud) this.hud._pipCache = null; // the hook camera re-fits around the new stick size
      document.documentElement.style.setProperty('--joyk', { small: 0.82, medium: 1, large: 1.2 }[S.joySize] || 1);
      requestAnimationFrame(() => { for (const st of Object.values(this.input.sticks || {})) st.placeDefault && st.placeDefault(); });
    }
    const rt = document.getElementById('jlRT'), rb = document.getElementById('jlRB');
    if (rt) { rt.textContent = S.realisticHoist ? '▼ LOWER' : '▲ UP'; rb.textContent = S.realisticHoist ? '▲ HOIST' : '▼ DOWN'; }
    this._updateButtons();
  }

  applyUpgrades() {
    const C = this.career;
    if (!this.hook) return;
    this.hook.antiSway = this.cheats.steady ? 3 : C.enabled('antisway') ? 1 : (DIFFICULTY[this.settings.difficulty] || DIFFICULTY.normal).sway;
    this.hook.laserEnabled = C.enabled('laser');
    this.crane.cab.mug.visible = C.has('mug');
    this.crane.cab.bobble.visible = C.has('bobble');
    this.settings.airHorn = C.has('airhorn');
    this.crane.ledBoost = C.has('leds') ? 1.8 : 1;
  }

  /** Push the cheat switches into the crane, hook and weather, and remember them. */
  applyCheats(persist = false) {
    const ch = this.cheats;
    if (this.crane) { this.crane.cheatSpeed = ch.speed ? 2.2 : 1; this.crane.cheatStrong = ch.strong; }
    if (this.hook) this.hook.gScale = ch.moon ? 0.165 : 1;
    if (this.weather) this.weather.calm = ch.calm;
    this.applyUpgrades();
    if (persist) { this.settings.cheats = { ...ch }; saveSettings(this.settings); }
  }

  /** Rebuild the current site from its save with a change applied (cheats: swap crane or paint). */
  rebuildSite(mutate) {
    this.save();
    const saved = loadSite();
    if (!saved) return false;
    mutate(saved);
    this.buildSite(saved.seed, saved.type, saved);
    this.hasSave = true;
    this.save();
    return true;
  }

  // ---------------------------------------------------------------- tutorial
  startTutorial() {
    this.tutorial = { i: 0, slew0: this.crane.slew, trolley0: this.crane.trolley, rope0: this.crane.rope };
    this.jobs.cooldown = 1e9;
    this._tutShow();
  }
  _tutShow() {
    const t = this.tutorial;
    const step = TUTORIAL[t.i];
    document.getElementById('tutorial').classList.remove('hidden');
    document.getElementById('tutText').innerHTML = step.text.replace('50 metres up', `${Math.round(this.crane.jibY)} metres up`);
    const nb = document.getElementById('tutNext');
    nb.classList.toggle('hidden', !step.next);
    nb.textContent = step.final ? 'Let\'s go' : 'Next';
    t.slew0 = this.crane.slew; t.trolley0 = this.crane.trolley; t.rope0 = this.crane.rope;
  }
  _tutNext() {
    const t = this.tutorial;
    if (!t) return;
    this.audio.beep('ui');
    if (TUTORIAL[t.i].final) return this._tutEnd();
    t.i++;
    this._tutShow();
  }
  _tutEnd() {
    this.tutorial = null;
    document.getElementById('tutorial').classList.add('hidden');
    this.settings.tutorialDone = true;
    saveSettings(this.settings);
    this.jobs.cooldown = 2;
  }
  _tutUpdate() {
    const t = this.tutorial;
    if (!t) return;
    const step = TUTORIAL[t.i];
    if (step.check && step.check(this, t)) {
      this.audio.beep('ui');
      t.i++;
      if (t.i >= TUTORIAL.length) this._tutEnd(); else this._tutShow();
    }
  }

  // ---------------------------------------------------------------- events
  onJobComplete(j) {
    this.jobsDone++;
    this._checkSiteComplete();
    this.career.save();
    this.save();
  }
  onCraneClimbed(dir = 1) {
    // an automatic or forced climb raises the target too, so it never drifts back down by itself
    if (dir > 0 && (this.craneTarget == null || this.craneTarget < this.crane.sections)) this.craneTarget = this.crane.sections;
    this._craneColliders();
    this.updateShadowBounds();
    this._updateTies();
    this.hud.big(dir > 0 ? 'CRANE CLIMBED' : 'CRANE LOWERED', 'ok', 2.5);
    this.hud.toast(`Mast: <b>${this.crane.sections}</b> sections · jib at <b>${Math.round(this.crane.jibY)} m</b>`, 'ok', 3);
    if (!this.settings.heightTip) {
      this.settings.heightTip = true;
      saveSettings(this.settings);
      setTimeout(() => this.hud.toast('Tip: set the crane height yourself in <b>Menu → Site → Crane height</b>', '', 6), 3500);
    }
    this.save();
  }
  _floorComplete(b) {
    this.updateShadowBounds();
    this.career.d.stats.floors++;
    this.career.unlock('floor');
    if (this.career.d.stats.floors >= 50) this.career.unlock('floors50');
    this.hud.toast(`<b>${b.name}</b>: floor ${b.level} of ${b.floors} complete`, 'ok', 3.5);
    this.career.earn(150 + b.level * 10, 200);
    this.jobs.refreshDeckGangs();
    this._updateTies();
  }
  _toppedOut(b) {
    this.career.d.stats.buildings++;
    this.career.unlock('topout');
    if (b.floors >= 50) this.career.unlock('supertall');
    this.hud.big('TOPPED OUT!', 'ok', 3.5);
    this.audio.fanfare();
    this.career.earn(2500 + b.floors * 120, 3000);
    this.radio.say(`That's ${b.name} topped out! Tree's going up on the roof. Drinks on the site manager.`, { who: 'Site manager' });
    this.jobs.refreshDeckGangs();
    this._checkSiteComplete();
  }

  _checkSiteComplete() {
    const s = this.site;
    if (this.siteCompleteShown || !s.buildings.every((x) => x.done && x.facade >= x.floors)) return;
    this.siteCompleteShown = true;
    this.career.unlock('siteDone');
    const types = (this.career.d.stats.siteTypes = this.career.d.stats.siteTypes || {});
    types[s.type] = (types[s.type] || 0) + 1;
    if (Object.keys(SITE_TYPES).every((k) => types[k])) this.career.unlock('portfolio');
    this.career.earn(10000, 8000);
    setTimeout(() => {
      this.menus.modal('Project complete! 🎉', `<p><b>${s.name}</b> is finished. Every building is topped out, clad and handed over to the fit-out trades.</p><p>Completion bonus: <b>${this.settings.currency}10,000</b>. Time to dismantle the crane and move to the next job.</p>`, [['Stay a while', 'btn ghost', () => {}], ['Next site', 'btn', () => this.menus.newSiteDialog()]]);
    }, 3000);
  }

  // ---------------------------------------------------------------- saving
  save() {
    if (!this.site || this.state === 'loading') return;
    const c = this.crane;
    const loads = this.site.serializeLoads();
    const hl = this.hook.load;
    if (hl) {
      const o = this.jobs.job && this.jobs.job.origin;
      if (hl.typeId === 'skip') loads.push({ t: 'skip', x: this.site.skipStand.x, y: 0.08, z: this.site.skipStand.z, yaw: 0, m: hl.emptyMass, s: 'parked', b: 0, v: 0, o: {} });
      else if (o && o.state !== 'truck' && o.state !== 'onTruck') loads.push({ t: hl.typeId, x: o.x, y: o.y, z: o.z, yaw: o.yaw, m: hl.mass, s: o.state, b: hl.building ? hl.building.id : 0, v: 0, o: hl.opt });
    }
    const data = {
      v: 2, seed: this.seed, type: this.site.type, hour: this.hour, day: this.day, jobsDone: this.jobsDone, weather: this.weather.preset,
      crane: { model: c.model.id, livery: c.livery.id, sections: c.sections, slew: c.slew, trolley: c.trolley, rope: c.rope, target: this.craneTarget, hv: 2 },
      site: { buildings: this.site.buildings.map((b) => b.serialize()), loads, daysWithoutAccident: this.site.daysWithoutAccident, custom: this.site.custom },
    };
    saveSite(data);
    this.career.save();
    this.hasSave = true;
  }

  // ---------------------------------------------------------------- loop
  start() {
    this.last = performance.now();
    const loop = (t) => {
      requestAnimationFrame(loop);
      this.frame(t);
    };
    requestAnimationFrame(loop);
  }

  frame(now) {
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (!(dt > 0)) dt = 1 / 60;
    dt = Math.min(dt, 0.1);
    this.fps = lerp(this.fps, 1 / Math.max(dt, 1e-3), 0.05);
    this.frameN++;
    if (!this.site) return;
    const playing = this.state === 'playing';
    // paused: render at reduced rate
    if (this.state === 'paused' && this.frameN % 3 !== 0) return;
    const axes = this.input.update(dt);
    const sim = playing || this.state === 'title';
    const sdt = dt * (playing ? this.timeScale : 1);
    if (playing) {
      if (this.autopilot.enabled) {
        const a = this.autopilot.axes(sdt);
        this.crane.input.slew = a.slew; this.crane.input.trolley = a.trolley; this.crane.input.hoist = a.hoist;
      } else {
        this.crane.input.slew = axes.slew; this.crane.input.trolley = axes.trolley; this.crane.input.hoist = axes.hoist;
      }
    } else if (this.state === 'title') {
      // gentle idle slew for the title screen
      this.crane.input.slew = Math.sin(this.time * 0.05) * 0.35;
      this.crane.input.trolley = Math.sin(this.time * 0.07) * 0.3;
      this.crane.input.hoist = Math.sin(this.time * 0.09) * 0.2;
    }
    if (sim) {
      this.acc += sdt;
      let n = 0;
      const wind = (p, out) => this.weather.at(p, out);
      while (this.acc >= STEP && n < 40) {
        this.crane.step(STEP, this.hook.netKg);
        this.hook.step(STEP, this.crane, wind);
        this.acc -= STEP;
        n++;
      }
      if (n >= 40) this.acc = 0;
      this.time += sdt;
      this._advanceClock(sdt);
      if (playing) {
        this.jobs.update(sdt);
        this.radio.update(sdt, !this.jobs.job);
        this._tutUpdate();
        const st = this.career.d.stats;
        st.playTime += dt;
        st.slewDeg += Math.abs(this.crane.slewVel) * sdt * 57.2958;
        st.trolleyM += Math.abs(this.crane.trolleyVel) * sdt;
        st.hoistM += Math.abs(this.crane.hoistVel) * sdt;
        this._lmiAlarms(dt);
        this.saveT -= dt;
        if (this.saveT <= 0) { this.saveT = 25; this.save(); }
      }
      this.weather.update(sdt, this._camPos(), this._cloudTint());
      this.vehicles.update(sdt, this._camPos());
      const hz = this.hook.load && this.hook.mode === 'suspended' ? { x: this.hook.X.x, z: this.hook.X.z, bottom: this.hook.X.y - this.hook.load.dims.h / 2, radius: Math.max(this.hook.load.dims.w, this.hook.load.dims.d) / 2 } : null;
      this.workers.update(sdt, hz, this.hornHeld ? 1 : 0);
      this.city.update(sdt, this.env.night, this._camPos());
      this.birds.update(sdt);
      this.site.update(sdt, this.env.night, this.weather, this.time);
    }
    // lights
    if (this.settings.autoLights && !this.manualLights) {
      if (this.env.night > 0.5) this.crane.lightsOn = true;
      else if (this.env.night < 0.3) this.crane.lightsOn = false;
    }
    this.crane.cab.active = this.mode === 'cab' && (playing || this.state === 'paused');
    this.crane.updateVisuals(dt, this.weather.speedAt(this.crane.jibY), this.env.night);
    this._nightLights(this.env.night > 0.3 || this.crane.lightsOn);
    if (this.crane.ledBoost > 1) this.crane.spot.intensity *= this.crane.ledBoost;
    this.crane.cab.extra.hookH = Math.max(0, this.hook.saddle.y);
    this.crane.cab.extra.wind = this.weather.speedAt(this.crane.jibY);
    this.crane.cab.setRain(this.weather.rain * (this.mode === 'cab' ? 1 : 0));
    this._updateCameras(dt);
    this.hook.render(this.crane, this._camPos());
    // (copy, never alias orbit.target: zeroing its height here used to drag the orbit view down)
    const focus = this.mode === 'cab' ? _focus.copy(this.hook.saddle).multiplyScalar(0.6) : _focus.copy(this.orbit.target);
    focus.y = 0;
    this.env.update(this.hour, this.weather, focus, this.activeCam, dt);
    if (this.city.skyline) this.city.setNightTint(_c.setRGB(1, 1, 1).lerp(_c2.set(0x1a2233), this.env.night * 0.85));
    // snow lying on the ground (only touch the materials when the amount changes)
    const snowKey = Math.round((this.weather.snowCover || 0) * 50) * 100 + Math.round(this.env.night * 20);
    if (snowKey !== this._snowKey) {
      this._snowKey = snowKey;
      this.city.setSnow(this.weather.snowCover || 0, this.env.night);
      this.site.setSnow(this.weather.snowCover || 0, this.env.night);
    }
    this.audio.update(dt, {
      paused: !playing, slew: this.crane.slewVel / this.crane.model.slewMax, trolley: this.crane.trolleyVel / this.crane.model.trolleyMax,
      hoist: this.crane.hoistVel / this.crane.model.hoistFast, load: this.hook.netKg / this.crane.model.maxLoad,
      wind: this.weather.speedAt(this.mode === 'cab' ? this.crane.jibY : 20), rain: this.weather.rain, height: this.crane.jibY, inCab: this.mode === 'cab', night: this.env.night,
    });
    if (playing || this.state === 'paused') this.hud.update(dt, this);
    this._perfAdapt(dt);
    if (this.debug && this.params.get('render') === '0' && this.frameN % 30 !== 0) return;
    this._render(dt);
  }

  /** Spot/flood/cab lights only exist in the scene after dark (or with the crane lights on). */
  _nightLights(on) {
    if (on === this._nightOn) return;
    this._nightOn = on;
    for (const l of this._nightLightList()) l.visible = on;
  }

  _nightLightList() { return [this.crane.spot, this.site.flood, this.crane.cab.interior].filter(Boolean); }

  /** Compile the after-dark shader variants up front so dusk doesn't stutter. */
  async _warmNightShaders() {
    const L = this._nightLightList();
    if (!L.length || this._warming) return;
    this._warming = true;
    const prev = L.map((l) => l.visible);
    try {
      L.forEach((l) => { l.visible = true; });
      if (this.renderer.compileAsync) await this.renderer.compileAsync(this.scene, this.camera);
      else this.renderer.compile(this.scene, this.camera);
    } catch (e) { /* not fatal */ }
    // lights may have been rebuilt meanwhile; re-apply the wanted state
    const want = this._nightOn;
    this._nightOn = undefined;
    if (want === undefined) L.forEach((l, i) => { l.visible = prev[i]; });
    else this._nightLights(want);
    this._warming = false;
  }

  _lmiAlarms(dt) {
    const L = this.crane.lmi;
    this._lmiBeep = (this._lmiBeep || 0) - dt;
    if (L.ratio >= 1 && this.hook.netKg > 200) {
      if (this._lmiBeep <= 0) { this._lmiBeep = 0.45; this.audio.beep('cut'); }
    } else if (L.ratio >= 0.9 && this.hook.netKg > 200) {
      if (this._lmiBeep <= 0) { this._lmiBeep = 0.8; this.audio.beep('warn'); }
    }
  }

  _shiftReport(prevHour, h) {
    if (!(prevHour < 17.5 && h >= 17.5) || this.state !== 'playing') return;
    const st = this.career.d.stats, d0 = this.dayStart || { lifts: 0, pours: 0, earnings: 0, floors: 0 };
    const lifts = st.lifts - d0.lifts, pours = st.pours - d0.pours, earned = st.earnings - d0.earnings, floors = st.floors - d0.floors;
    if (lifts + pours > 0) {
      this.hud.toast(`<div class="sub">END OF SHIFT · DAY ${this.day}</div><b>${lifts}</b> lifts · <b>${pours}</b> pours · <b>${floors}</b> floors<div class="sub">Earned ${this.settings.currency}${Math.round(earned).toLocaleString()} today</div>`, 'ok', 6);
      this.radio.say(`That's the day shift done. ${lifts} lifts and ${pours} pours — good work. Night gang's on, keep going if you fancy it.`, { who: 'Site manager' });
    }
    this.dayStart = { lifts: st.lifts, pours: st.pours, earnings: st.earnings, floors: st.floors };
  }

  _advanceClock(dt) {
    const S = this.settings;
    if (this.cheats.freezeTime) return; // cheat: the clock stands still
    let h = this.hour;
    const prev = h;
    if (S.timeMode === 'day') h = 12.5;
    else if (S.timeMode === 'night') h = 23;
    else if (S.timeMode === 'real') { const d = new Date(); h = d.getHours() + d.getMinutes() / 60; }
    else {
      h += (dt / (S.dayLength * 60)) * 24;
      if (h >= 24) { h -= 24; this.day++; if (this.site) this.site.bumpSafetyDay(); }
      this._shiftReport(prev, h);
    }
    this.hour = h;
  }

  _cloudTint() {
    const n = this.env.night;
    return _c.setRGB(1 - n * 0.78, 1 - n * 0.75, 1 - n * 0.68);
  }

  _camPos() {
    return this.activeCam.getWorldPosition(_camP);
  }

  _updateCameras(dt) {
    const crane = this.crane, cab = crane.cab;
    const S = this.settings;
    const lk = this.input.consumeLook();
    const sens = 0.0042 * S.lookSens;
    if (this.mode === 'cab' || this.state !== 'title') {
      // cab head look
      if (this.mode === 'cab') {
        this.look.tYaw = clamp(this.look.tYaw - lk.dx * sens * (this.camera.fov / 62), -2.7, 2.7);
        this.look.tPitch = clamp(this.look.tPitch - lk.dy * sens * (this.camera.fov / 62) * (S.invertLook ? -1 : 1), -1.48, 0.8);
      }
      if (this.trackOn && this.input.lookIdle > 2.5 && this.mode === 'cab' && !this.tutorialHold) {
        const target = (this.hook.load && this.hook.mode === 'suspended' ? this.hook.X : this.hook.saddle).clone();
        const st = this.jobs.status;
        if (st && st.target && this.jobs.job) {
          // look between hook and target when close, to see both
          const d = Math.hypot(target.x - st.target.x, target.z - st.target.z);
          if (d < 25) target.lerp(new THREE.Vector3(st.target.x, st.targetY ?? target.y, st.target.z), 0.35);
        }
        const local = cab.group.worldToLocal(target).sub(EYE);
        const yaw = Math.atan2(-local.x, -local.z);
        const pitch = Math.atan2(local.y, Math.hypot(local.x, local.z));
        this.look.tYaw = damp(this.look.tYaw, clamp(yaw, -2.7, 2.7), 1.6, dt);
        this.look.tPitch = damp(this.look.tPitch, clamp(pitch, -1.48, 0.6), 1.6, dt);
      }
      this.look.yaw = damp(this.look.yaw, this.look.tYaw, 14, dt);
      this.look.pitch = damp(this.look.pitch, this.look.tPitch, 14, dt);
      cab.head.rotation.set(this.look.pitch, this.look.yaw, 0, 'YXZ');
      const fov = clamp(S.fov * this.input.look.zoom, 16, 88);
      if (Math.abs(this.camera.fov - fov) > 0.01) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
      // cab sway / shake
      const sway = S.cabSway ? 1 : 0;
      const ws = this.weather.speedAt(crane.jibY);
      const gust = this.weather.gust;
      this.cameraShake = Math.max(0, this.cameraShake - dt * 2.5);
      const shake = this.cameraShake * 0.012;
      cab.group.rotation.z = sway * (Math.sin(this.time * 0.9) * 0.0008 * ws * (1 + gust) + crane.slewVel * 0.05) + (Math.random() - 0.5) * shake;
      cab.group.rotation.x = sway * (Math.sin(this.time * 0.63 + 1) * 0.0005 * ws - crane.trolleyVel * 0.002) + (Math.random() - 0.5) * shake;
    }
    // orbit camera
    if (this.mode === 'orbit' || this.state === 'title') {
      const o = this.orbit;
      if (this.state === 'title') { o.yaw += dt * 0.035; o.pitch = 0.5; o.dist = Math.max(100, crane.jibY * 1.9 + 30); o.target.set(-12, crane.mastTopY * 0.45, 0); }
      else {
        o.yaw -= lk.dx * 0.005; o.pitch = clamp(o.pitch + lk.dy * 0.004 * (S.invertLook ? -1 : 1), 0.22, 1.45);
        o.dist = clamp(o.dist * Math.pow(this.input.look.zoom, 0.02 * 60 * dt), 15, 420);
        const ht = this.hook.load ? this.hook.X : this.hook.saddle;
        if (!this.orbitLock) o.target.lerp(_tgt.set(ht.x * 0.6, Math.max(8, ht.y * 0.6), ht.z * 0.6), 1 - Math.exp(-dt * 1.5));
      }
      this.orbitCam.position.set(o.target.x + Math.sin(o.yaw) * Math.cos(o.pitch) * o.dist, o.target.y + Math.sin(o.pitch) * o.dist, o.target.z + Math.cos(o.yaw) * Math.cos(o.pitch) * o.dist);
      this.orbitCam.lookAt(o.target);
    }
    if (this.mode === 'orbit' && this.state !== 'title') this.input.look.zoom = lerp(this.input.look.zoom, 1, 1 - Math.exp(-dt * 3));
    // hook camera: on the trolley looking down
    const P = crane.pivotWorld(_v1);
    this.hookCam.position.set(P.x, P.y - 0.35, P.z);
    const jd = crane.jibDir(_v2);
    this.hookCam.up.copy(jd);
    this.hookCam.lookAt(P.x, P.y - 50, P.z);
    const depth = Math.max(4, P.y - (this.hook.load ? this.hook.X.y - this.hook.load.dims.h / 2 : this.hook.saddle.y));
    const want = clamp((2 * Math.atan(9 / depth) * 180) / Math.PI, 9, 70);
    this.hookCam.fov = damp(this.hookCam.fov, this.mode === 'hook' ? want * 1.3 : want, 3, dt);
    this.hookCam.aspect = this.mode === 'hook' ? innerWidth / innerHeight : 4 / 3;
    this.hookCam.updateProjectionMatrix();
    this.activeCam = this.state === 'title' ? this.orbitCam : this.mode === 'cab' ? this.camera : this.mode === 'orbit' ? this.orbitCam : this.hookCam;
    this.hook.setVisible(true);
  }

  /** Is anything that casts a visible shadow (or shows in the hook camera) moving right now? */
  _sceneMoving() {
    const h = this.hook;
    return this.crane.isMoving() || !!this.crane.climb || h.V.lengthSq() > 0.0009 || this.state === 'title' ||
      this.vehicles.trucks.some((t) => t.state === 'arriving' || t.state === 'leaving');
  }

  _render(dt) {
    const r = this.renderer;
    r.info.autoReset = false;
    r.info.reset();
    // Shadows only need redrawing when a caster moves (or the sun refits). While the crane is
    // still, refresh 10 times a second for walking workers; while moving, at the preset rate.
    const moving = this._sceneMoving();
    this.shadowT = (this.shadowT || 0) - dt;
    let shadowUpd = false;
    if (this.env.shadowLevel > 0 && this.env.shadowStrength > 0.01) {
      if (this.env.shadowDirty) { shadowUpd = true; this.env.shadowDirty = false; }
      else if (this.shadowT <= 0) shadowUpd = true;
      if (shadowUpd) this.shadowT = moving ? (this.env.shadowLevel >= 2 ? 0 : 1 / 30) : 0.1;
    }
    const playing = this.state === 'playing' || this.state === 'paused';
    const showPip = playing && this.pipVisible && this.mode !== 'hook';
    const cabMonitor = playing && this.mode === 'cab';
    // 1) main view. The shadow map is only ever redrawn here, with everything in the scene visible
    //    (the hook-camera pass hides the trolley, which used to make its shadow blink).
    r.shadowMap.needsUpdate = shadowUpd;
    const cam = this.activeCam;
    if (cam === this.camera) {
      cam.layers.mask = WORLD_MASK;
      r.render(this.scene, cam);
      r.shadowMap.needsUpdate = false;
      cam.layers.set(CAB_LAYER);
      cam.near = CAB_NEAR; cam.updateProjectionMatrix();
      r.autoClear = false;
      r.clearDepth();
      r.render(this.scene, cam);
      r.autoClear = true;
      cam.layers.mask = WORLD_MASK;
      cam.near = WORLD_NEAR; cam.updateProjectionMatrix();
    } else if (cam === this.hookCam) {
      // full-screen hook view: the hoist ropes start right at the lens and filled the view with a black X
      for (const rp of this.hook.ropes) rp.visible = false;
      r.render(this.scene, cam);
      for (const rp of this.hook.ropes) rp.visible = true;
    } else r.render(this.scene, cam);
    r.shadowMap.needsUpdate = false;
    // 2) hook camera into its render target (shown in the corner and on the cab monitor)
    this.pipT -= dt;
    if ((showPip || cabMonitor) && this.pipT <= 0) {
      this.pipT = showPip && moving ? 1 / this.q.pipHz : 0.25;
      for (const rp of this.hook.ropes) rp.visible = false;
      this.crane.trolleyGroup.visible = false;
      r.setRenderTarget(this.pipRT);
      r.render(this.scene, this.hookCam);
      r.setRenderTarget(null);
      for (const rp of this.hook.ropes) rp.visible = true;
      this.crane.trolleyGroup.visible = true;
    }
    const rect = this.hud.pipRect(this.pipLarge);
    this.pipRectNow = rect;
    this.hud.placePip(rect, showPip);
    if (showPip) {
      const H = innerHeight;
      this.pipQuad.position.set(rect.x + rect.w / 2, H - (rect.y + rect.h / 2), 0);
      this.pipQuad.scale.set(rect.w, rect.h, 1);
      r.autoClear = false;
      r.clearDepth();
      r.render(this.overlayScene, this.overlayCam);
      r.autoClear = true;
    }
  }

  /** Auto quality: measure the real frame rate over 2 s windows and walk the PERF_STEPS ladder. */
  _perfAdapt(dt) {
    if (this.settings.quality !== 'auto' || this.state !== 'playing' || document.hidden) return;
    const p = this.perf;
    p.frames = (p.frames || 0) + 1;
    p.time = (p.time || 0) + dt;
    p.cool = Math.max(0, (p.cool || 0) - dt);
    if (p.time < 2) return;
    const fps = p.frames / p.time;
    p.frames = 0; p.time = 0;
    p.level = p.level || 0;
    p.best = p.best || 0; // best level this device has proven it can hold
    p.sinceUp = (p.sinceUp ?? 1e9) + 2;
    // step down after two slow windows in a row (one hitch shouldn't cost quality), or at once if awful
    p.badN = fps < 47 ? (p.badN || 0) + 1 : 0;
    if ((fps < 32 || p.badN >= 2) && p.level < PERF_STEPS.length - 1 && p.cool <= 0 && !p.stuck) {
      // a frame-capped device (e.g. phone power-saving at 30 fps) won't speed up: stop degrading
      if (p.lastFps && fps < p.lastFps * 1.08) p.noGain = (p.noGain || 0) + 1; else p.noGain = 0;
      if (p.noGain >= 2) { p.stuck = true; return; }
      p.lastFps = fps;
      // dropping straight back after stepping up means that level is too much: never try it again
      // (stepping back and forth made shadows and sharpness flash on and off)
      if (p.sinceUp < 24) p.best = p.level + 1;
      this._applyPerfLevel(p.level + 1);
      p.cool = 4; p.good = 0; p.badN = 0;
    } else if (fps > 58) {
      p.good = (p.good || 0) + 2;
      if (p.good >= 16 && p.level > p.best && p.cool <= 0) { this._applyPerfLevel(p.level - 1); p.good = 0; p.cool = 12; p.sinceUp = 0; }
    } else p.good = 0;
  }

  _applyPerfLevel(level) {
    const st = PERF_STEPS[level], base = QUALITY[this.qName];
    this.perf.level = level;
    this.pixelRatio = Math.max(0.55, this.maxPR * st.prMul);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.q.pipHz = st.pipHz ?? base.pipHz;
    const sh = st.shadows === null ? base.shadows : Math.min(base.shadows, st.shadows);
    if (sh !== this.env.shadowLevel) this.env.setShadows(sh);
    this._resize();
  }

  _resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    for (const c of [this.camera, this.orbitCam]) { c.aspect = w / h; c.updateProjectionMatrix(); }
    this.overlayCam.left = 0; this.overlayCam.right = w; this.overlayCam.top = h; this.overlayCam.bottom = 0;
    this.overlayCam.updateProjectionMatrix();
  }
}

const _c = new THREE.Color(), _c2 = new THREE.Color();
const _camP = new THREE.Vector3(), _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _focus = new THREE.Vector3(), _tgt = new THREE.Vector3();
function nextFrame() { return new Promise((r) => requestAnimationFrame(() => r())); }
