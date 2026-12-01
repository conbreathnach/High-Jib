// Title screen, pause menu (site / career / upgrades / settings / help), new-site dialog, modals.
import { fmtMoney, fmtDuration, fmtMass, setUnits, setCurrency } from '../core/util.js';
import { GRADES, UPGRADES, ACHIEVEMENTS, gradeOf, saveSettings, wipeAll } from '../game/career.js';
import { SITE_TYPES, FLOOR_RANGE, LOCATIONS } from '../world/site.js';
import { CRANE_MODELS } from '../crane/models.js';
import { randomSeed } from '../core/rng.js';
import { drawMap } from './map.js';
import { drawHeightView, heightStatus } from './heightview.js';
import { CheatMenu } from './cheats.js';
import { planHeight, jibYAt, hookMaxAt, HEIGHT } from '../crane/height.js';

const $ = (id) => document.getElementById(id);
const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

const SETTINGS_UI = [
  { section: 'Graphics' },
  { key: 'quality', label: 'Graphics quality', sub: 'Auto adapts to your phone', type: 'seg', options: [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Med'], ['high', 'High']] },
  { key: 'resScale', label: 'Resolution', sub: 'Lower runs faster and saves battery', type: 'seg', options: [[0.6, '60%'], [0.8, '80%'], [1, '100%']] },
  { key: 'fov', label: 'Field of view', type: 'range', min: 45, max: 80, step: 1, fmt: (v) => v + '°' },
  { key: 'cabSway', label: 'Cab movement', sub: 'The cab rocks slightly with wind gusts and slewing', type: 'toggle' },
  { key: 'showFps', label: 'Show performance stats', type: 'toggle' },
  { section: 'Gameplay' },
  { key: 'difficulty', label: 'Difficulty', sub: 'Easy: bigger landing marks, gentler wind, a little sway help, less pay. Hard: tight marks, stronger wind, 30% more pay', type: 'seg', options: [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']] },
  { section: 'Controls' },
  { key: 'joySize', label: 'Joystick size', type: 'seg', options: [['small', 'Small'], ['medium', 'Med'], ['large', 'Large']] },
  { key: 'invertLook', label: 'Invert look up/down', sub: 'Drag down to look up, like a flight stick', type: 'toggle' },
  { key: 'realisticHoist', label: 'Realistic hoist lever', sub: 'Push the right stick forward to lower, pull back to hoist — like a real master switch', type: 'toggle' },
  { key: 'swapSticks', label: 'Swap joysticks', sub: 'Hoist on the left, slew & trolley on the right', type: 'toggle' },
  { key: 'stepped', label: 'Stepped master switches', sub: '5-notch speed steps with haptic clicks, like the real thing', type: 'toggle' },
  { key: 'floatingSticks', label: 'Floating joysticks', sub: 'Sticks centre wherever your thumb lands', type: 'toggle' },
  { key: 'axisLock', label: 'Axis assist', sub: 'Filters accidental diagonal input on the left stick', type: 'toggle' },
  { key: 'haptics', label: 'Vibration', sub: 'Android only', type: 'toggle' },
  { key: 'lookSens', label: 'Look sensitivity', type: 'range', min: 0.3, max: 2.5, step: 0.1, fmt: (v) => v.toFixed(1) + '×' },
  { key: 'autoLook', label: 'Hook tracking', sub: 'Your head follows the hook when you are not looking around', type: 'toggle' },
  { section: 'Assists' },
  { key: 'guidance', label: 'Banksman directions', sub: 'How chatty the banksman is with directions', type: 'seg', options: [[0, 'Off'], [1, 'Some'], [2, 'Full']] },
  { key: 'markers', label: 'Target markers', sub: 'Rings, light beams and ghost outlines. Turn off for a hardcore experience', type: 'toggle' },
  { key: 'dropMarker', label: 'Hook drop shadow', sub: 'A soft marker on the surface directly below the hook', type: 'toggle' },
  { key: 'hookCam', label: 'Hook camera', sub: 'Trolley-mounted camera looking straight down', type: 'toggle' },
  { key: 'antisway', label: 'Anti-sway control', sub: 'Upgrade — buy it in the Upgrades tab', type: 'careerToggle' },
  { key: 'laser', label: 'Hook laser', sub: 'Upgrade — buy it in the Upgrades tab', type: 'careerToggle' },
  { section: 'Sound' },
  { key: 'volMaster', label: 'Master volume', type: 'range', min: 0, max: 1, step: 0.05, fmt: (v) => Math.round(v * 100) + '%' },
  { key: 'volSfx', label: 'Crane & effects', type: 'range', min: 0, max: 1, step: 0.05, fmt: (v) => Math.round(v * 100) + '%' },
  { key: 'volAmbient', label: 'Wind & site ambience', type: 'range', min: 0, max: 1, step: 0.05, fmt: (v) => Math.round(v * 100) + '%' },
  { key: 'voice', label: 'Spoken radio', sub: 'The banksman talks using your device\'s voice', type: 'toggle' },
  { key: 'volVoice', label: 'Radio voice volume', type: 'range', min: 0, max: 1, step: 0.05, fmt: (v) => Math.round(v * 100) + '%' },
  { key: 'chatter', label: 'Radio chatter', sub: 'Banter from the site between jobs', type: 'toggle' },
  { key: 'radioFx', label: 'Radio squelch', type: 'toggle' },
  { section: 'World' },
  { key: 'timeMode', label: 'Time of day', type: 'seg', options: [['dynamic', 'Cycle'], ['day', 'Day'], ['night', 'Night'], ['real', 'Clock']] },
  { key: 'dayLength', label: 'Day length', sub: 'Real minutes for a full 24 hours', type: 'seg', options: [[20, '20m'], [40, '40m'], [90, '90m'], [240, '4h']] },
  { key: 'weatherMode', label: 'Weather', type: 'seg', options: [['dynamic', 'Live'], ['clear', 'Clear'], ['overcast', 'Dull'], ['rain', 'Rain'], ['fog', 'Fog'], ['windy', 'Windy'], ['snow', 'Snow']] },
  { key: 'autoLights', label: 'Auto floodlights', sub: 'Jib and trolley lights switch on at dusk', type: 'toggle' },
  { key: 'autoClimb', label: 'Auto-climb', sub: 'The crane climbs by itself as the building rises (set the height yourself in Menu → Site)', type: 'toggle' },
  { key: 'units', label: 'Units', type: 'seg', options: [['metric', 'Metric'], ['imperial', 'Imperial']] },
  { key: 'currency', label: 'Currency', type: 'seg', options: [['$', '$'], ['€', '€'], ['£', '£']] },
  { section: 'Data' },
  { type: 'button', label: 'Replay the tutorial', action: 'tutorial' },
  { type: 'button', label: 'Reset all progress', action: 'wipe', danger: true },
];

const HELP = [
  ['Left joystick', 'Push <b>left/right</b> to <b>slew</b> the whole crane. Push <b>up/down</b> to run the <b>trolley</b> out along the jib or back in.'],
  ['Right joystick', 'Push <b>up</b> to <b>hoist</b> the hook, <b>down</b> to lower. (Turn on "Realistic hoist lever" to swap, like a real master switch.)'],
  ['Look around', 'Drag anywhere else on the screen to turn your head. <b>Pinch</b> to zoom. <b>Double-tap</b> to re-centre. TRACK makes your view follow the hook.'],
  ['FINE mode', 'Cuts all speeds to 30% for delicate landings. Real cranes call this micro-movement.'],
  ['The job loop', 'Follow the banksman: put the hook over the load and lower to the slingers. Hold still while they hook on, then <b>take the weight</b> slowly. Carry it over, land it gently on the marker, then <b>lower a touch more</b> so the slings go slack and the crew can unhook.'],
  ['Stopping the swing', 'Loads swing like a pendulum. Accelerate and stop gently. To kill a swing, move gently in the same direction as the swing as it swings away — "chase the hook". The anti-sway upgrade helps.'],
  ['The LMI', 'The load moment indicator shows the load against the maximum at your current radius. Capacity drops the further out you trolley. At 100% the limiter cuts hoist-up and trolley-out. Trolley in to recover.'],
  ['Concrete pours', 'Pick up the skip, land it by the mixer so it can be filled, then hold it about a metre above the pour mark. The gang opens the gate. On slab pours the mark slowly moves — track it! Repeat for every skip.'],
  ['Wind', 'Watch the anemometer. Over 50 km/h the site warns you. Over 72 km/h at the jib you are winded off: land the load and wait it out.'],
  ['Safety', 'Never swing loads over people — sound the <b>HORN</b> first so they clear out. Don\'t side-pull (lift when you\'re not directly above). Collisions cost money and reset the site\'s safety board.'],
  ['Projects', 'Nine kinds of project: city tower, twin towers, residential towers, apartment estate, business park, riverside hotel, multi-storey car park, distribution centre — or let the game surprise you. In <b>New site</b> you also pick the <b>location</b> (city centre, midtown, suburbs, waterfront, docklands, old town) and the <b>building height</b>, from a few floors up to a 70-storey supertall.'],
  ['Crane height', 'The crane starts only as tall as the work needs and climbs as the building rises. A wagon brings mast sections: land each one on the climbing frame cantilever (slew to the frame side and trolley right in), then the climbing gang jacks the crane up a section. Set your own height in <b>Menu → Site → Crane height</b>: raise it, or climb it down a section at a time (you then lift the spare section down to the yard).'],
  ['Keyboard', '<kbd>A</kbd>/<kbd>D</kbd> slew · <kbd>W</kbd>/<kbd>S</kbd> trolley · <kbd>R</kbd>/<kbd>F</kbd> hoist · hold <kbd>Shift</kbd> fine · <kbd>Space</kbd> horn · <kbd>C</kbd> view · <kbd>H</kbd> hook cam · <kbd>T</kbd> track · <kbd>Q</kbd>/<kbd>E</kbd> look · <kbd>X</kbd> e-stop · <kbd>Esc</kbd> menu. Gamepads work too.'],
];

export class Menus {
  constructor(game) {
    this.g = game;
    this.el = { title: $('title'), titleBtns: $('titleButtons'), titleSite: $('titleSite'), menu: $('menu'), tabs: $('menuTabs'), body: $('menuBody'), modal: $('modal'), modalTitle: $('modalTitle'), modalBody: $('modalBody'), modalBtns: $('modalBtns') };
    $('menuClose').addEventListener('click', () => this.g.resume());
    this.tab = 'site';
    this.newSiteType = 'random';
    $('titleVersion').textContent = 'v' + (game.version || '1.0');
    $('titleCredits').addEventListener('click', (e) => { e.preventDefault(); this.credits(); });
  }

  // ---------------------------------------------------------------- title
  showTitle(hasSave) {
    this.el.title.classList.remove('hidden');
    const b = this.el.titleBtns;
    b.innerHTML = '';
    const g = this.g;
    if (hasSave && g.site) {
      const s = g.site.summary();
      this.el.titleSite.innerHTML = `<b>${s.name}</b> · ${s.type}${s.location ? ' · ' + s.location : ''}<br>${s.company} · ${s.floorsDone}/${s.floorsTotal} floors built<br>${gradeOf(g.career.d.xp).name} · ${fmtMoney(g.career.money)}`;
      b.appendChild(this._btn('Continue shift', 'btn', () => g.startPlaying()));
    } else {
      this.el.titleSite.innerHTML = 'Climb into the cab, 50 metres up.<br>Sling, swing and land loads, pour concrete<br>and build the skyline — one lift at a time.';
      b.appendChild(this._btn('Start your first shift', 'btn', () => g.startPlaying()));
    }
    b.appendChild(this._btn('New site…', 'btn ghost', () => this.newSiteDialog()));
    b.appendChild(this._btn('Career & upgrades', 'btn ghost', () => { this.open('career', true); }));
    b.appendChild(this._btn('Settings', 'btn ghost', () => { this.open('settings', true); }));
    b.appendChild(this._btn('How to play', 'btn ghost', () => { this.open('help', true); }));
    if (document.fullscreenEnabled && !navigator.standalone) b.appendChild(this._btn('Go fullscreen', 'btn ghost small', () => g.toggleFullscreen()));
  }
  hideTitle() { this.el.title.classList.add('hidden'); }

  _btn(label, cls, fn, sub) {
    const b = h('button', cls, label + (sub ? `<span class="sub">${sub}</span>` : ''));
    b.addEventListener('click', (e) => { e.stopPropagation(); this.g.audio.unlock(); this.g.audio.beep('ui'); fn(); });
    return b;
  }

  // ---------------------------------------------------------------- pause menu
  open(tab = 'site', fromTitle = false) {
    this.fromTitle = fromTitle;
    this.tab = tab;
    this.el.menu.classList.remove('hidden');
    this._renderTabs();
    this._renderBody();
  }
  close() { this.el.menu.classList.add('hidden'); if (this.fromTitle) this.showTitle(!!this.g.hasSave); }
  get isOpen() { return !this.el.menu.classList.contains('hidden'); }

  _renderTabs() {
    const tabs = this.fromTitle ? [['career', 'Career'], ['upgrades', 'Upgrades'], ['settings', 'Settings'], ['help', 'How to play']] : [['resume', '▶ Resume'], ['site', 'Site'], ['career', 'Career'], ['upgrades', 'Upgrades'], ['settings', 'Settings'], ['help', 'How to play'], ['quit', 'Quit to title']];
    const t = this.el.tabs;
    t.innerHTML = '';
    for (const [id, label] of tabs) {
      const b = h('button', 'menu-tab' + (id === this.tab ? ' active' : '') + (id === 'resume' ? ' resume' : ''), label);
      b.addEventListener('click', () => {
        this.g.audio.beep('ui');
        if (id === 'resume') return this.g.resume();
        if (id === 'quit') return this.g.quitToTitle();
        this.tab = id;
        this._renderTabs();
        this._renderBody();
      });
      t.appendChild(b);
    }
  }

  _renderBody() {
    const b = this.el.body;
    b.innerHTML = '';
    b.scrollTop = 0;
    if (this._mapTimer) { clearInterval(this._mapTimer); this._mapTimer = null; }
    ({ site: () => this._site(b), career: () => this._career(b), upgrades: () => this._upgrades(b), settings: () => this._settings(b), help: () => this._help(b) })[this.tab]?.();
  }

  _site(b) {
    const g = this.g, s = g.site.summary();
    b.appendChild(h('h2', '', `${s.name}`));
    b.appendChild(h('p', '', `${s.type}${s.location ? ' in the ' + s.location.toLowerCase() : ''} for <b>${s.company}</b> · crane: ${g.crane.model.name} · ${g.site.daysWithoutAccident} days without an accident`));
    const wrap = h('div', 'map-wrap');
    const cv = h('canvas');
    cv.id = 'mapCanvas';
    cv.width = 600; cv.height = 600;
    wrap.appendChild(cv);
    b.appendChild(wrap);
    b.appendChild(h('div', 'map-legend', '<span><i style="background:#ffc21a"></i>Crane reach</span><span><i style="background:#5d8fc9"></i>Buildings</span><span><i style="background:#8a7a5a"></i>Laydown</span><span><i style="background:#3fd27a"></i>Target</span><span><i style="background:#e05a4a"></i>Wagons</span>'));
    const draw = () => drawMap(cv, g);
    draw();
    this._mapTimer = setInterval(() => { if (!this.isOpen || this.tab !== 'site') { clearInterval(this._mapTimer); return; } draw(); }, 500);
    this._craneHeight(b);
    b.appendChild(h('h3', '', 'Buildings'));
    const grid = h('div', 'stat-grid');
    for (const bd of g.site.buildings) {
      const stage = !bd.started ? 'Not started' : bd.done ? 'Topped out ✓' : bd.stage === 'roof' ? 'Roof plant' : bd.stage === 'columns' ? 'Columns & core' : 'Slab';
      grid.appendChild(h('div', 'stat', `<div class="k">${bd.name}</div><div class="v">${bd.level}/${bd.floors}</div><div class="k" style="margin-top:3px">${stage} · facade ${bd.facade}/${bd.floors}</div>`));
    }
    b.appendChild(grid);
    b.appendChild(h('h3', '', 'Conditions'));
    const w = g.weather.presetInfo;
    b.appendChild(h('p', '', `${w.icon} ${w.label} · wind at jib ${Math.round(g.weather.speedAt(g.crane.jibY) * 3.6)} km/h · hook height ${Math.round(g.crane.pivotY - g.crane.ropeMin)} m · ${g.crane.sections} mast sections`));
    const row = h('div', 'modal-btns');
    row.style.justifyContent = 'flex-start';
    if (g.jobs.job) {
      row.appendChild(this._btn('Cancel current job', 'btn ghost small', () => {
        const r = g.jobs.cancel();
        if (r === 'airborne') g.hud.toast('Land the load before cancelling the job', 'bad');
        else if (r === 'climbing') g.hud.toast('Wait for the climb to finish', 'bad');
        this._renderBody();
      }));
    }
    row.appendChild(this._btn('Start a new site…', 'btn ghost small', () => this.newSiteDialog()));
    b.appendChild(row);
  }

  /** Crane height: side view, target stepper and auto-climb switch. */
  _craneHeight(b) {
    const g = this.g, c = g.crane;
    b.appendChild(h('h3', '', 'Crane height'));
    const box = h('div', 'ch-box');
    const cv = h('canvas', 'ch-canvas');
    cv.width = 720; cv.height = 340;
    box.appendChild(cv);
    const info = h('div', 'ch-info');
    box.appendChild(info);
    const ctl = h('div', 'ch-ctl');
    const minus = this._btn('▼ Lower', 'btn ghost small', () => step(-1));
    const val = h('div', 'ch-val');
    const plus = this._btn('▲ Raise', 'btn small', () => step(1));
    ctl.append(minus, val, plus);
    box.appendChild(ctl);
    const status = h('div', 'ch-status');
    box.appendChild(status);
    const row = h('div', 'set-row');
    row.appendChild(h('div', 'lab', `Auto-climb<small>The crane climbs by itself as the building rises. Off: it only climbs when you raise it, or when it can't reach the work at all.</small>`));
    const tg = h('button', 'toggle' + (g.settings.autoClimb !== false ? ' on' : ''));
    tg.setAttribute('aria-label', 'Auto-climb');
    tg.addEventListener('click', () => {
      g.settings.autoClimb = g.settings.autoClimb === false;
      tg.classList.toggle('on', g.settings.autoClimb);
      saveSettings(g.settings);
      render();
    });
    row.appendChild(tg);
    box.appendChild(row);
    b.appendChild(box);
    const render = () => {
      if (!g.crane || g.crane !== c) return;
      const hp = planHeight(g, g.jobs.climbSession);
      drawHeightView(cv, g, hp);
      const M = c.model;
      info.innerHTML = `Mast <b>${hp.n}</b> sections · jib <b>${Math.round(jibYAt(M, hp.n))} m</b> · hook reaches <b>${Math.round(hookMaxAt(M, hp.n))} m</b><br>` +
        (hp.needs.active ? `Highest work <b>${Math.round(hp.needs.work)} m</b>${hp.needs.workName ? ' (' + hp.needs.workName + ')' : ''} · <b>${Math.round(hp.head)} m</b> of headroom` : 'No work under way — height only has to clear the roofs');
      val.innerHTML = `<b>${hp.target}</b> sections<small>target · jib ${Math.round(jibYAt(M, hp.target))} m</small>`;
      minus.disabled = hp.target <= hp.minN || !!c.climb;
      plus.disabled = hp.target >= hp.max || !!c.climb;
      status.textContent = heightStatus(g, hp) + (hp.target <= hp.minN && hp.n > HEIGHT.MIN_SECTIONS ? ` · lowest safe height now: ${hp.minN} sections` : '');
    };
    const step = (d) => {
      const hp = planHeight(g, g.jobs.climbSession);
      const t = hp.target + d;
      if (d < 0 && t < hp.minN) { g.hud.toast("Can't go lower — the hook needs room over the work and the jib must clear the roofs", 'bad'); g.audio.beep('error'); return; }
      if (t > hp.max) return;
      // taking the height back down before a booked climb has really started: call the climb off
      const j = g.jobs.job;
      if (d < 0 && j && j.isClimb && j.reason === 'booked' && t <= c.sections) {
        if (j.phase === 'waitDelivery' || j.phase === 'toPickup' || j.phase === 'slinging') g.jobs.cancel();
        else g.hud.toast('That section is already on its way up — the climb will finish first', '');
      }
      g.craneTarget = t;
      if (!g.jobs.job) g.jobs.cooldown = Math.min(g.jobs.cooldown, 1.5);
      g.save();
      g.audio.beep('ui');
      render();
    };
    render();
    if (this._chTimer) clearInterval(this._chTimer);
    this._chTimer = setInterval(() => { if (!this.isOpen || this.tab !== 'site' || !cv.isConnected) { clearInterval(this._chTimer); this._chTimer = null; return; } render(); }, 500);
  }

  _career(b) {
    const c = this.g.career, st = c.d.stats, gr = c.grade;
    const badge = h('div', 'grade', `<div class="badge">${gr.index + 1}</div><div style="flex:1"><div class="gname">${gr.name}</div><div class="gsub">${c.d.xp.toLocaleString()} XP${gr.next ? ' · next grade at ' + gr.next.toLocaleString() : ' · top grade!'}</div><div class="xpbar"><div style="width:${Math.round(gr.frac * 100)}%"></div></div></div><div style="text-align:right"><div class="gname" style="color:var(--ok)">${fmtMoney(c.money)}</div><div class="gsub">bank balance</div></div>`);
    b.appendChild(badge);
    // secret: tap the career card five times in a row (each within ~1 s) to open the cheat menu.
    // From the third tap a faint tick (and a buzz on Android) says it's counting; nothing shows on screen.
    badge.addEventListener('click', () => {
      const g = this.g, now = performance.now();
      const t = this._cheatTaps || (this._cheatTaps = { n: 0, at: 0 });
      t.n = now - t.at < 1100 ? t.n + 1 : 1;
      t.at = now;
      if (t.n >= 3 && t.n < 5) { g.audio.beep('notch'); g.input.haptic(12); }
      if (t.n >= 5 && g.site && g.crane) { t.n = 0; new CheatMenu(this).open(); }
    });
    const grid = h('div', 'stat-grid');
    const avg = st.rated ? (st.stars / st.rated).toFixed(2) : '—';
    const items = [
      ['Lifts', st.lifts.toLocaleString()], ['Tonnes lifted', Math.round(st.tonnes).toLocaleString()], ['Concrete poured', st.concrete.toFixed(1) + ' m³'], ['Pours', st.pours],
      ['Floors built', st.floors], ['Buildings topped out', st.buildings], ['Sites completed', st.sites], ['Crane climbs', st.climbs],
      ['Average rating', avg + ' ★'], ['5-star lifts', st.fiveStars], ['Best landing', st.best < 50 ? (st.best * 100).toFixed(0) + ' cm' : '—'], ['Time in the cab', fmtDuration(st.playTime)],
      ['Total slewed', Math.round(st.slewDeg).toLocaleString() + '°'], ['Trolley travel', (st.trolleyM / 1000).toFixed(2) + ' km'], ['Hoist travel', (st.hoistM / 1000).toFixed(2) + ' km'], ['Total earnings', fmtMoney(st.earnings)],
      ['Collisions', st.collisions], ['Incidents', st.incidents],
    ];
    for (const [k, v] of items) grid.appendChild(h('div', 'stat', `<div class="k">${k}</div><div class="v">${v}</div>`));
    b.appendChild(grid);
    const got = Object.keys(c.d.ach).length;
    b.appendChild(h('h3', '', `Achievements · ${got}/${ACHIEVEMENTS.length}`));
    const list = h('div', 'ach-list');
    for (const a of ACHIEVEMENTS) list.appendChild(h('div', 'ach' + (c.d.ach[a.id] ? ' got' : ''), `<div class="ic">${a.icon}</div><div><div class="an">${a.name}</div><div class="ad">${a.desc}</div></div>`));
    b.appendChild(list);
    b.appendChild(h('h3', '', 'Grades'));
    b.appendChild(h('p', '', GRADES.map((x, i) => `${i <= gr.index ? '✓' : '·'} ${x.name} (${x.xp.toLocaleString()} XP)`).join('<br>')));
  }

  _upgrades(b) {
    const c = this.g.career;
    b.appendChild(h('h2', '', 'Upgrades'));
    b.appendChild(h('p', '', `Spend your wages on kit for the cab and better cranes. Balance: <b style="color:var(--ok)">${fmtMoney(c.money)}</b> · grade: ${c.grade.name}`));
    const grid = h('div', 'shop-grid');
    for (const u of UPGRADES) {
      const owned = c.has(u.id);
      const locked = c.grade.index < u.grade;
      const card = h('div', 'card' + (owned ? ' owned' : '') + (locked ? ' locked' : ''));
      card.appendChild(h('div', 't', u.name));
      card.appendChild(h('div', 'd', u.desc + (locked ? `<br><span class="tag">Needs ${GRADES[u.grade].name}</span>` : '')));
      const row = h('div', '');
      row.style.display = 'flex'; row.style.alignItems = 'center'; row.style.justifyContent = 'space-between';
      row.appendChild(h('span', 'p', owned ? '<span class="tag ok">OWNED</span>' : fmtMoney(u.price)));
      if (!owned) {
        const btn = this._btn('Buy', 'btn small', () => {
          if (c.buy(u)) {
            this.g.audio.cash();
            this.g.applyUpgrades();
            c.save();
            this.g.hud.toast(`<b>${u.name}</b> purchased`, 'ok');
            this._renderBody();
          } else this.g.audio.beep('error');
        });
        if (locked || c.money < u.price) btn.disabled = true;
        row.appendChild(btn);
      } else if (u.kind === 'crane') {
        const active = (c.d.pendingCrane || c.d.crane) === u.model;
        row.appendChild(this._btn(active ? 'Selected' : 'Use next site', 'btn ghost small', () => { c.d.pendingCrane = u.model; c.save(); this._renderBody(); }));
      } else if (u.kind === 'livery') {
        const active = (c.d.pendingLivery || c.d.livery) === u.livery;
        row.appendChild(this._btn(active ? 'Selected' : 'Use next site', 'btn ghost small', () => { c.d.pendingLivery = u.livery; c.save(); this._renderBody(); }));
      }
      card.appendChild(row);
      grid.appendChild(card);
    }
    b.appendChild(grid);
    if (c.has('crane_hj280') || c.has('crane_hj420')) {
      const row = h('div', 'modal-btns');
      row.style.justifyContent = 'flex-start';
      row.appendChild(this._btn('Back to the HJ 150 next site', 'btn ghost small', () => { c.d.pendingCrane = 'hj150'; c.save(); this._renderBody(); }));
      row.appendChild(this._btn('Default yellow livery', 'btn ghost small', () => { c.d.pendingLivery = 'yellow'; c.save(); this._renderBody(); }));
      b.appendChild(row);
    }
  }

  _settings(b) {
    const g = this.g, S = g.settings;
    for (const it of SETTINGS_UI) {
      if (it.section) { b.appendChild(h('h3', '', it.section)); continue; }
      if (it.type === 'button') {
        const row = h('div', 'set-row');
        row.appendChild(h('div', 'lab', it.label));
        row.appendChild(this._btn(it.danger ? 'Reset' : 'Go', it.danger ? 'btn danger small' : 'btn ghost small', () => this._action(it.action)));
        b.appendChild(row);
        continue;
      }
      if (it.type === 'careerToggle' && !g.career.has(it.key)) continue;
      const row = h('div', 'set-row');
      row.appendChild(h('div', 'lab', it.label + (it.sub ? `<small>${it.sub}</small>` : '')));
      if (it.type === 'toggle' || it.type === 'careerToggle') {
        const cur = it.type === 'careerToggle' ? g.career.d.toggles[it.key] !== false : !!S[it.key];
        const t = h('button', 'toggle' + (cur ? ' on' : ''));
        t.setAttribute('aria-label', it.label);
        t.addEventListener('click', () => {
          if (it.type === 'careerToggle') { g.career.d.toggles[it.key] = !(g.career.d.toggles[it.key] !== false); g.career.save(); t.classList.toggle('on'); g.applyUpgrades(); return; }
          S[it.key] = !S[it.key];
          t.classList.toggle('on', S[it.key]);
          this._changed(it.key);
        });
        row.appendChild(t);
      } else if (it.type === 'seg') {
        const seg = h('div', 'seg');
        for (const [v, label] of it.options) {
          const bt = h('button', S[it.key] === v ? 'on' : '', label);
          bt.addEventListener('click', () => {
            S[it.key] = v;
            for (const c of seg.children) c.classList.remove('on');
            bt.classList.add('on');
            this._changed(it.key);
          });
          seg.appendChild(bt);
        }
        row.appendChild(seg);
      } else if (it.type === 'range') {
        const wrap = h('div', '');
        wrap.style.display = 'flex'; wrap.style.alignItems = 'center'; wrap.style.gap = '8px';
        const val = h('span', '', it.fmt ? it.fmt(S[it.key]) : S[it.key]);
        val.style.fontFamily = 'var(--mono)'; val.style.fontSize = '12px'; val.style.minWidth = '40px'; val.style.textAlign = 'right';
        const r = h('input');
        r.type = 'range'; r.min = it.min; r.max = it.max; r.step = it.step; r.value = S[it.key];
        r.addEventListener('input', () => { S[it.key] = parseFloat(r.value); val.textContent = it.fmt ? it.fmt(S[it.key]) : S[it.key]; this._changed(it.key); });
        wrap.appendChild(r); wrap.appendChild(val);
        row.appendChild(wrap);
      }
      b.appendChild(row);
    }
    b.appendChild(h('p', '', '<small style="color:var(--muted)">Settings and progress are saved on this device.</small>'));
  }

  _changed(key) {
    const g = this.g;
    saveSettings(g.settings);
    if (key === 'units') setUnits(g.settings.units);
    if (key === 'currency') setCurrency(g.settings.currency);
    g.applySettings(key);
  }

  _action(a) {
    if (a === 'tutorial') { this.g.settings.tutorialDone = false; saveSettings(this.g.settings); this.g.resume(); this.g.startTutorial(); }
    if (a === 'wipe') {
      this.confirm('Reset everything?', 'This deletes your career, money, upgrades, achievements and the current site. It can\'t be undone.', 'Reset', () => { wipeAll(); location.reload(); }, true);
    }
  }

  _help(b) {
    b.appendChild(h('h2', '', 'How to play'));
    b.appendChild(h('p', '', 'You\'re the operator of a tower crane, sat in the cab at the top. The banksman on the ground talks you through each lift on the radio. There are no levels — the site just keeps building, floor after floor, and when the project tops out you move the crane to a new site.'));
    const grid = h('div', 'help-grid');
    for (const [t, d] of HELP) grid.appendChild(h('div', 'help-card', `<h4>${t}</h4><p>${d}</p>`));
    b.appendChild(grid);
    b.appendChild(h('h3', '', 'Tips from the old hands'));
    b.appendChild(h('p', '', '• Pick up loads with the hook dead plumb above them.<br>• Bring loads in low and slow for the last few metres, using FINE.<br>• Use the hook camera for blind landings behind screens.<br>• Heavy loads near the tip of the jib leave no margin — bring them in close first, then slew.<br>• Watch the drop shadow under the hook to judge height.<br>• At night switch on the floodlights (they come on automatically if Auto floodlights is on).'));
  }

  // ---------------------------------------------------------------- dialogs
  newSiteDialog() {
    const g = this.g;
    const body = h('div', 'new-site');
    body.appendChild(h('p', '', 'Pick the project, where it is and how tall it goes. Everything else is generated from the seed, so you can share a seed with a mate and work the same site.'));
    const types = h('div', 'site-types');
    const opts = [['random', '🎲 Surprise me', 'Any project, anywhere.'], ...Object.entries(SITE_TYPES).map(([k, v]) => [k, v.icon + ' ' + v.name, v.desc])];
    // building height: slider of floors for the main building (its left end means "random")
    const hRow = h('div', 'set-row');
    hRow.appendChild(h('div', 'lab', 'Building height<small>Floors in the main building; the others scale with it</small>'));
    const hWrap = h('div', 'ns-height');
    const range = h('input');
    range.type = 'range';
    range.step = '1';
    const hVal = h('span', 'ns-val');
    hWrap.append(range, hVal);
    hRow.appendChild(hWrap);
    this.newSiteFloors = this.newSiteFloors || {};
    const showH = () => {
      const v = +range.value;
      hVal.textContent = range.disabled || v < +range.min + 1 ? 'Random' : `${v} floor${v > 1 ? 's' : ''}`;
    };
    const setRange = () => {
      const t = this.newSiteType;
      if (!FLOOR_RANGE[t]) { range.disabled = true; range.min = 0; range.max = 1; range.value = 0; showH(); return; }
      const [lo, hi] = FLOOR_RANGE[t];
      range.disabled = false;
      range.min = lo - 1; // one step left of the minimum = random
      range.max = hi;
      range.value = this.newSiteFloors[t] ?? lo - 1;
      showH();
    };
    range.addEventListener('input', () => { if (FLOOR_RANGE[this.newSiteType]) this.newSiteFloors[this.newSiteType] = +range.value; showH(); });
    for (const [k, t, d] of opts) {
      const b = h('button', 'site-type' + (this.newSiteType === k ? ' on' : ''), `<div class="t">${t}</div><div class="d">${d}</div>`);
      b.addEventListener('click', () => { this.newSiteType = k; for (const c of types.children) c.classList.remove('on'); b.classList.add('on'); setRange(); });
      types.appendChild(b);
    }
    body.appendChild(types);
    // location
    const lRow = h('div', 'set-row');
    lRow.appendChild(h('div', 'lab', 'Location<small>The neighbourhood around the site</small>'));
    const loc = h('select', 'ns-select');
    for (const [k, v] of [['auto', 'To suit the project'], ...Object.entries(LOCATIONS)]) {
      const o = h('option', '', v);
      o.value = k;
      if (k === (this.newSiteLoc || 'auto')) o.selected = true;
      loc.appendChild(o);
    }
    loc.addEventListener('change', () => { this.newSiteLoc = loc.value; });
    lRow.appendChild(loc);
    body.appendChild(lRow);
    body.appendChild(hRow);
    setRange();
    const row = h('div', 'set-row');
    row.appendChild(h('div', 'lab', 'Site seed<small>Leave as is for a random site</small>'));
    const input = h('input');
    input.type = 'text';
    input.value = randomSeed();
    input.maxLength = 24;
    row.appendChild(input);
    body.appendChild(row);
    const c = g.career;
    const model = CRANE_MODELS[c.d.pendingCrane || c.d.crane] || CRANE_MODELS.hj150;
    body.appendChild(h('p', '', `Crane: <b>${model.name}</b> — ${model.desc}`));
    const hasSite = !!g.site && g.hasSave;
    this.modal('New site', body, [
      ['Cancel', 'btn ghost', () => {}],
      ['Erect the crane', 'btn', () => {
        const keys = Object.keys(SITE_TYPES);
        const type = this.newSiteType === 'random' ? keys[Math.floor(Math.random() * keys.length)] : this.newSiteType;
        const seed = (input.value || randomSeed()).trim().toUpperCase();
        const fl = +range.value;
        const custom = {};
        if (FLOOR_RANGE[this.newSiteType] && fl >= FLOOR_RANGE[this.newSiteType][0]) custom.floors = fl;
        if (loc.value !== 'auto') custom.location = loc.value;
        if (hasSite && !g.site.summary().complete) {
          setTimeout(() => this.confirm('Leave this site?', 'Your career, money and upgrades are kept, but this site\'s progress is lost.', 'Leave site', () => g.newSite(type, seed, custom)), 50);
        } else g.newSite(type, seed, custom);
      }],
    ], 'wide-box');
  }

  modal(title, bodyNode, buttons, cls = '') {
    const m = this.el;
    const box = m.modal.querySelector('.modal-box');
    if (box) box.className = 'modal-box' + (cls ? ' ' + cls : '');
    m.modalTitle.textContent = title;
    m.modalBody.innerHTML = '';
    if (typeof bodyNode === 'string') m.modalBody.innerHTML = bodyNode; else m.modalBody.appendChild(bodyNode);
    m.modalBtns.innerHTML = '';
    for (const [label, cls, fn] of buttons) {
      const b = this._btn(label, cls, () => { m.modal.classList.add('hidden'); fn(); });
      m.modalBtns.appendChild(b);
    }
    m.modal.classList.remove('hidden');
  }

  confirm(title, text, okLabel, fn, danger = false) {
    this.modal(title, `<p>${text}</p>`, [['Cancel', 'btn ghost', () => {}], [okLabel, danger ? 'btn danger' : 'btn', fn]]);
  }

  credits() {
    this.modal('High Jib', `<p>An endless tower crane operator simulator.</p><p>Made with <b>three.js</b> (MIT licence). All graphics are generated in code and every sound is synthesised live with the Web Audio API — no asset files.</p><p>Crane behaviour is modelled on real flat-top and hammerhead tower cranes: load-moment limiting, rope stretch, pendulum sway, wind loading, and climbing.</p><p style="color:var(--muted)">Always follow real-world training and regulations when operating actual cranes. This is a game!</p>`, [['Close', 'btn', () => {}]]);
  }
}
