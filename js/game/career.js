// Settings, career progression, stats, achievements, upgrades and persistence.
import { detectCurrency } from '../core/util.js';

const KEY = 'highjib.v1.';

export const DEFAULT_SETTINGS = {
  quality: 'auto', resScale: 1, hookCam: true, hookCamLarge: false,
  realisticHoist: false, swapSticks: false, stepped: false, floatingSticks: true, axisLock: true, haptics: true,
  lookSens: 1, autoLook: true, cabSway: true, fov: 62,
  volMaster: 0.85, volSfx: 0.9, volAmbient: 0.75, volVoice: 0.9, muted: false, voice: true, radioFx: true, chatter: true,
  guidance: 2, markers: true, dropMarker: true, units: 'metric', currency: null,
  dayLength: 40, timeMode: 'dynamic', weatherMode: 'dynamic', showFps: false, tutorialDone: false, autoLights: true,
  airHorn: false, autoClimb: true,
  difficulty: 'normal', joySize: 'medium', invertLook: false,
};

/** Difficulty: landing accuracy needed, wind strength, help with swing, and pay. */
export const DIFFICULTY = {
  easy: { tol: 1.6, wind: 0.55, sway: 0.45, pay: 0.85 },
  normal: { tol: 1.0, wind: 1.0, sway: 0, pay: 1.0 },
  hard: { tol: 0.7, wind: 1.3, sway: 0, pay: 1.3 },
};

export const GRADES = [
  { name: 'Trainee Operator', xp: 0 },
  { name: 'Crane Operator', xp: 1500 },
  { name: 'Experienced Operator', xp: 6000 },
  { name: 'Senior Operator', xp: 16000 },
  { name: 'Lead Operator', xp: 36000 },
  { name: 'Master Operator', xp: 75000 },
  { name: 'Crane Legend', xp: 150000 },
];

export const UPGRADES = [
  { id: 'antisway', kind: 'tech', name: 'Anti-sway control', desc: 'Drive software that actively damps load swing. Real modern cranes have this. Toggle it in Settings once bought.', price: 9000, grade: 1 },
  { id: 'laser', kind: 'tech', name: 'Hook laser', desc: 'Projects a red cross onto whatever is directly below the hook — perfect for blind landings.', price: 3500, grade: 0 },
  { id: 'leds', kind: 'tech', name: 'LED floodlight package', desc: 'Brighter jib and trolley floodlights for night shifts.', price: 4000, grade: 0 },
  { id: 'airhorn', kind: 'cab', name: 'Air horn', desc: 'A proper two-tone air horn. The ground crew will definitely hear you.', price: 1500, grade: 0 },
  { id: 'mug', kind: 'cab', name: 'Cab coffee machine', desc: 'A steaming mug on the left armrest. Purely for morale.', price: 800, grade: 0 },
  { id: 'bobble', kind: 'cab', name: 'Banksman bobblehead', desc: 'A tiny hi-vis bobblehead on the monitor that nods along with every slew.', price: 600, grade: 0 },
  { id: 'crane_hj280', kind: 'crane', model: 'hj280', name: 'HJ 280 EC-B flat-top', desc: '65 m jib, 12 t max, 3.5 t at the tip and faster drives. Erected on your next site.', price: 60000, grade: 2 },
  { id: 'crane_hj420', kind: 'crane', model: 'hj420', name: 'HJ 420 Hammerhead', desc: 'Classic tower-head crane with pendant ties. 70 m jib, 16 t max. Erected on your next site.', price: 140000, grade: 4 },
  { id: 'livery_white', kind: 'livery', livery: 'white', name: 'White & red livery', desc: 'Repaint your crane in white with red accents (next site).', price: 2500, grade: 0 },
  { id: 'livery_red', kind: 'livery', livery: 'red', name: 'Signal red livery', desc: 'Repaint your crane signal red (next site).', price: 2500, grade: 1 },
  { id: 'livery_orange', kind: 'livery', livery: 'orange', name: 'Hi-vis orange livery', desc: 'Repaint your crane hi-vis orange (next site).', price: 2500, grade: 1 },
  { id: 'livery_blue', kind: 'livery', livery: 'blue', name: 'Harbour blue livery', desc: 'Repaint your crane harbour blue (next site).', price: 3500, grade: 2 },
];

export const ACHIEVEMENTS = [
  { id: 'first', icon: '🏗', name: 'First Lift', desc: 'Complete your first lift.' },
  { id: 'lifts10', icon: '🔟', name: 'Getting the Hang of It', desc: 'Complete 10 lifts.' },
  { id: 'lifts100', icon: '💯', name: 'Century', desc: 'Complete 100 lifts.' },
  { id: 'lifts500', icon: '🏅', name: 'Seasoned Hand', desc: 'Complete 500 lifts.' },
  { id: 'tonnes100', icon: '⚖', name: 'Heavy Duty', desc: 'Lift 100 tonnes in total.' },
  { id: 'tonnes1000', icon: '🏋', name: 'Kilotonne', desc: 'Lift 1,000 tonnes in total.' },
  { id: 'pour', icon: '🪣', name: 'Concrete Jungle', desc: 'Complete a concrete pour.' },
  { id: 'pour25', icon: '🚛', name: 'Ready-Mix Regular', desc: 'Complete 25 concrete pours.' },
  { id: 'perfect', icon: '🎯', name: 'Pinpoint', desc: 'Land a load within 10 cm of the mark.' },
  { id: 'five5', icon: '⭐', name: 'Five Star Shift', desc: 'Five 5-star lifts in a row.' },
  { id: 'smooth', icon: '🪶', name: 'Silk', desc: 'Complete a lift with under 1° of sway.' },
  { id: 'speed', icon: '⏱', name: 'Quick Hands', desc: 'Complete a lift in under half the par time.' },
  { id: 'heavy', icon: '📈', name: 'Max Moment', desc: 'Lift at over 95% of rated capacity.' },
  { id: 'floor', icon: '🧱', name: 'Floor by Floor', desc: 'Complete a structural floor.' },
  { id: 'floors50', icon: '🏢', name: 'Fifty Storeys', desc: 'Complete 50 floors in total.' },
  { id: 'topout', icon: '🌲', name: 'Topping Out', desc: 'Top out a building.' },
  { id: 'siteDone', icon: '🎉', name: 'Project Complete', desc: 'Finish every building on a site.' },
  { id: 'climb', icon: '⬆', name: 'Going Up', desc: 'Climb the crane with a new mast section.' },
  { id: 'night', icon: '🌙', name: 'Night Shift', desc: 'Complete a lift between midnight and 5 am.' },
  { id: 'snow', icon: '❄', name: 'Snow Day', desc: 'Complete a lift while it is snowing.' },
  { id: 'supertall', icon: '🗼', name: 'Supertall', desc: 'Top out a building of 50 storeys or more.' },
  { id: 'portfolio', icon: '🗺', name: 'Portfolio', desc: 'Complete a site of every project type.' },
  { id: 'storm', icon: '🌪', name: 'Weathered', desc: 'Get winded off by high winds.' },
  { id: 'glass', icon: '🪟', name: 'Glass Act', desc: 'Deliver 10 fragile loads without damage.' },
  { id: 'horn', icon: '📯', name: 'Heads Up!', desc: 'Sound the horn to clear people below a load.' },
  { id: 'money', icon: '💰', name: 'Payday', desc: 'Earn 100,000 in total.' },
  { id: 'grade3', icon: '🎓', name: 'Senior Ticket', desc: 'Reach Senior Operator.' },
];

function load(k, def) {
  try {
    const v = localStorage.getItem(KEY + k);
    if (!v) return def;
    return JSON.parse(v);
  } catch (e) { return def; }
}
function save(k, v) {
  try { localStorage.setItem(KEY + k, JSON.stringify(v)); return true; } catch (e) { return false; }
}

export function loadSettings() {
  const s = { ...DEFAULT_SETTINGS, ...load('settings', {}) };
  if (!s.currency) s.currency = detectCurrency();
  return s;
}
export function saveSettings(s) { save('settings', s); }

export function newCareer() {
  return {
    version: 1, money: 2500, xp: 0, created: Date.now(), crane: 'hj150', livery: 'yellow', pendingCrane: null, pendingLivery: null,
    stats: { lifts: 0, tonnes: 0, concrete: 0, pours: 0, floors: 0, buildings: 0, sites: 0, climbs: 0, playTime: 0, slewDeg: 0, trolleyM: 0, hoistM: 0, best: 99, fiveStars: 0, incidents: 0, collisions: 0, earnings: 0, fragileOK: 0, stars: 0, rated: 0, siteTypes: {} },
    ach: {}, upgrades: {}, streak5: 0, toggles: { antisway: true, laser: true },
  };
}
export function loadCareer() {
  const c = load('career', null);
  if (!c) return null;
  const base = newCareer();
  return { ...base, ...c, stats: { ...base.stats, ...(c.stats || {}) }, ach: c.ach || {}, upgrades: c.upgrades || {}, toggles: { ...base.toggles, ...(c.toggles || {}) } };
}
export function saveCareer(c) { return save('career', c); }
export function loadSite() { return load('site', null); }
export function saveSite(s) { return save('site', s); }
export function clearSite() { try { localStorage.removeItem(KEY + 'site'); } catch (e) { /* ignore */ } }
export function wipeAll() { try { for (const k of ['settings', 'career', 'site']) localStorage.removeItem(KEY + k); } catch (e) { /* ignore */ } }

export function gradeOf(xp) {
  let g = 0;
  for (let i = 0; i < GRADES.length; i++) if (xp >= GRADES[i].xp) g = i;
  const next = GRADES[g + 1];
  return { index: g, name: GRADES[g].name, xp, next: next ? next.xp : null, prev: GRADES[g].xp, frac: next ? (xp - GRADES[g].xp) / (next.xp - GRADES[g].xp) : 1 };
}

export class Career {
  constructor(data, events) {
    this.d = data || newCareer();
    this.events = events;
  }
  get money() { return this.d.money; }
  get grade() { return gradeOf(this.d.xp); }
  has(id) { return !!this.d.upgrades[id]; }
  enabled(id) { return this.has(id) && this.d.toggles[id] !== false; }
  earn(amount, xp = 0) {
    const g0 = this.grade.index;
    this.d.money += amount;
    if (amount > 0) this.d.stats.earnings += amount;
    this.d.xp += Math.max(0, xp);
    const g1 = this.grade.index;
    if (g1 > g0) this.events.emit('promoted', this.grade);
    if (this.d.stats.earnings >= 100000) this.unlock('money');
    if (g1 >= 3) this.unlock('grade3');
  }
  buy(up) {
    if (this.has(up.id) || this.d.money < up.price || this.grade.index < up.grade) return false;
    this.d.money -= up.price;
    this.d.upgrades[up.id] = Date.now();
    if (up.kind === 'crane') this.d.pendingCrane = up.model;
    if (up.kind === 'livery') this.d.pendingLivery = up.livery;
    return true;
  }
  unlock(id) {
    if (this.d.ach[id]) return false;
    this.d.ach[id] = Date.now();
    const a = ACHIEVEMENTS.find((x) => x.id === id);
    if (a) this.events.emit('achievement', a);
    return true;
  }
  save() { return saveCareer(this.d); }
}
