// Secret cheat menu. Opens when you tap the yellow career card in Menu → Career.
import { GRADES, UPGRADES, ACHIEVEMENTS, saveSettings } from '../game/career.js';
import { CRANE_MODELS, LIVERIES } from '../crane/models.js';
import { HEIGHT } from '../crane/height.js';
import { fmtMoney } from '../core/util.js';

const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

/** Mute the radio, toasts, sounds and per-job saves while cheats fast-forward lots of jobs. */
function hush(g) {
  const saved = { say: g.radio.say, toast: g.hud.toast, jobDone: g.hud.jobDone, big: g.hud.big, cash: g.audio.cash, fanfare: g.audio.fanfare, save: g.save, csave: g.career.save };
  const noop = () => {};
  g.radio.say = noop; g.hud.toast = noop; g.hud.jobDone = noop; g.hud.big = noop; g.audio.cash = noop; g.audio.fanfare = noop; g.save = noop; g.career.save = noop;
  return () => {
    g.radio.say = saved.say; g.hud.toast = saved.toast; g.hud.jobDone = saved.jobDone; g.hud.big = saved.big;
    g.audio.cash = saved.cash; g.audio.fanfare = saved.fanfare; g.save = saved.save; g.career.save = saved.csave;
  };
}

/** Fast-forward the site job by job (in small slices so the page stays responsive). */
function fastForward(g, done, maxIter, onProgress, onEnd) {
  const restore = hush(g);
  let n = 0;
  const slice = () => {
    const t0 = performance.now();
    try {
      while (performance.now() - t0 < 28 && n < maxIter && !done()) {
        g.jobs.cooldown = 0;
        g.jobs.debugComplete();
        // wagons that are leaving vanish at once; an empty parked wagon is sent off
        for (const t of [...g.vehicles.trucks]) if (t.state === 'leaving') { t.state = 'gone'; g.vehicles._gone(t); }
        const fb = g.vehicles.flatbed;
        if (fb && fb.state === 'parked' && fb.loads.length === 0) fb.leave();
        n++;
      }
    } catch (e) { console.error(e); n = maxIter; }
    if (n >= maxIter || done()) {
      g.jobs.job = null;
      g.jobs.cooldown = 2;
      restore();
      g.hud.jobChanged(null);
      g.save();
      g.career.save();
      onEnd(done());
      return;
    }
    onProgress(n);
    setTimeout(slice, 0);
  };
  slice();
}

export class CheatMenu {
  constructor(menus) {
    this.menus = menus;
    this.g = menus.g;
    this.busy = false;
  }

  open() {
    this.root = h('div', 'cheats');
    this.render();
    this.menus.modal('🕹 Cheats', this.root, [['Close', 'btn', () => { this.menus._renderBody && this.menus._renderBody(); }]]);
    const box = document.querySelector('#modal .modal-box');
    if (box) { box.classList.add('cheat-box'); box.scrollTop = 0; }
    // the box is reused by other dialogs: drop the wide style when it closes
    const m = document.getElementById('modal');
    const obs = new MutationObserver(() => { if (m.classList.contains('hidden')) { box && box.classList.remove('cheat-box'); obs.disconnect(); } });
    obs.observe(m, { attributes: true, attributeFilter: ['class'] });
  }

  _toast(text, kind = 'ok') { this.g.hud.toast(text, kind, 2.4); this.g.audio.beep('ui'); }

  render() {
    const g = this.g, c = g.career, root = this.root;
    const scroll = root.parentElement ? root.closest('.modal-box').scrollTop : 0;
    root.innerHTML = '';
    root.appendChild(h('p', 'cheat-sub', 'Shh — the site manager never saw this. Changes apply straight away.'));

    // ---------------- money
    this._section('💰 Money', `Balance <b>${fmtMoney(c.money)}</b>`);
    this._buttons([
      ['+ 10,000', () => this._addMoney(10000)],
      ['+ 100,000', () => this._addMoney(100000)],
      ['+ 1,000,000', () => this._addMoney(1000000)],
      ['Back to 0', () => { c.d.money = 0; c.save(); this._toast('Bank balance emptied'); this.render(); }, 'ghost'],
    ]);
    const mrow = h('div', 'cheat-row');
    const inp = h('input');
    inp.type = 'number'; inp.min = '0'; inp.step = '1000'; inp.inputMode = 'numeric'; inp.placeholder = 'Exact amount';
    const set = h('button', 'btn small', 'Set');
    set.addEventListener('click', () => {
      const v = Math.max(0, Math.min(1e12, Math.round(parseFloat(inp.value))));
      if (!isFinite(v)) { this._toast('Type an amount first', 'bad'); return; }
      c.d.money = v; c.save(); this._toast(`Balance set to ${fmtMoney(v)}`); this.render();
    });
    mrow.append(inp, set);
    root.appendChild(mrow);

    // ---------------- career
    const gr = c.grade;
    this._section('🎖 Career', `Grade <b>${gr.index + 1}. ${gr.name}</b> · ${c.d.xp.toLocaleString()} XP`);
    const grow = h('div', 'cheat-row');
    const sel = h('select');
    GRADES.forEach((x, i) => { const o = h('option', '', `${i + 1}. ${x.name}`); o.value = i; if (i === gr.index) o.selected = true; sel.appendChild(o); });
    sel.addEventListener('change', () => {
      const i = +sel.value;
      c.d.xp = GRADES[i].xp; c.save();
      this._toast(`You're now a <b>${GRADES[i].name}</b>`); this.render();
    });
    grow.append(h('span', 'cheat-lab', 'Set grade'), sel);
    root.appendChild(grow);
    this._buttons([
      ['+ 5,000 XP', () => { c.d.xp += 5000; c.save(); this._toast('+5,000 XP'); this.render(); }],
      ['Unlock every upgrade', () => {
        for (const u of UPGRADES) if (!c.has(u.id)) c.d.upgrades[u.id] = Date.now();
        c.save(); g.applyUpgrades();
        this._toast('All upgrades unlocked — cranes and paint jobs are in the Upgrades tab'); this.render();
      }],
      ['Unlock all achievements', () => {
        for (const a of ACHIEVEMENTS) if (!c.d.ach[a.id]) c.d.ach[a.id] = Date.now();
        c.save(); this._toast(`All ${ACHIEVEMENTS.length} achievements unlocked`); this.render();
      }],
    ]);

    // ---------------- crane
    const cr = g.crane;
    this._section('🏗 Crane', `${cr.model.name} · mast ${cr.sections} sections · jib at ${Math.round(cr.jibY)} m`);
    this._toggle('speed', 'Turbo drives', 'Slew, trolley and hoist run more than twice as fast');
    this._toggle('strong', 'Super-strong crane', 'The load limiter never trips: lift anything anywhere');
    this._toggle('steady', 'Rock-steady hook', 'Loads hardly swing at all');
    this._toggle('moon', 'Moon gravity', 'Loads weigh a sixth and swing in slow motion');
    this._buttons([
      ['▲ Instant climb', () => this._height(+1)],
      ['▼ Instant lower', () => this._height(-1)],
    ]);
    const models = Object.values(CRANE_MODELS);
    this._label('Swap crane right now');
    this._buttons(models.map((m) => [m.name.split(' ').slice(0, 2).join(' '), () => this._swap({ model: m.id }, `${m.name} erected`), m.id === cr.model.id ? 'on' : 'ghost']));
    this._label('Repaint right now');
    this._buttons(LIVERIES.map((l) => [`<i class="swatch" style="background:#${l.main.toString(16).padStart(6, '0')}"></i>${l.name || l.id}`, () => this._swap({ livery: l.id }, 'Crane repainted'), l.id === cr.livery.id ? 'on' : 'ghost']));

    // ---------------- jobs & building
    this._section('🧱 Jobs & building', this.busy ? '<b>Working…</b>' : g.jobs.job ? `Current job: ${g.jobs.job.title}` : 'No job running');
    this._buttons([
      ['Finish current job', () => this._finishJob()],
      ['Build next floor', () => this._buildFloor()],
      ['Finish the whole site', () => this._finishSite()],
    ]);
    this._toggleRaw('Autopilot', 'The crane drives itself through the jobs (your sticks are ignored)', () => g.autopilot.enabled, (v) => { g.autopilot.enabled = v; });
    this._toggle('fiveStar', 'Five stars every time', 'Every lift and pour is rated perfect (top pay and XP)');
    this._toggle('noPenalty', 'No penalties', 'Bumps, hard landings and swinging over people cost nothing');
    this._buttons([
      ['Safety board: 365 days', () => { g.site.daysWithoutAccident = 365; g.site._drawSafetyBoard(); this._toast('365 days without an accident'); }, 'ghost'],
    ]);

    // ---------------- world
    this._section('🌤 Time & weather', `${String(Math.floor(g.hour)).padStart(2, '0')}:${String(Math.floor((g.hour % 1) * 60)).padStart(2, '0')} · ${g.weather.presetInfo.label}`);
    this._label('Time of day');
    this._buttons([['Dawn', () => this._hour(6.3)], ['Noon', () => this._hour(12.5)], ['Sunset', () => this._hour(18.7)], ['Night', () => this._hour(22.5)]]);
    this._toggle('freezeTime', 'Freeze time', 'The clock stops where it is');
    this._label('Weather');
    this._buttons(['clear', 'cloudy', 'rain', 'fog', 'windy', 'storm', 'snow'].map((k) => [k[0].toUpperCase() + k.slice(1), () => this._weather(k), g.weather.preset === k ? 'on' : 'ghost']));
    this._toggle('calm', 'Dead calm', 'No wind at all, even in a storm');
    this._label('Game speed');
    this._buttons([1, 2, 4].map((v) => [`${v}×`, () => { g.timeScale = v; this._toast(v === 1 ? 'Normal speed' : `Fast-forward ${v}×`); this.render(); }, g.timeScale === v ? 'on' : 'ghost']));

    this._buttons([['Switch every cheat off', () => {
      for (const k of Object.keys(g.cheats)) g.cheats[k] = false;
      g.autopilot.enabled = false; g.timeScale = 1;
      g.applyCheats(true); this._toast('All cheats off'); this.render();
    }, 'danger']]);
    if (root.parentElement) root.closest('.modal-box').scrollTop = scroll;
  }

  // ---------------------------------------------------------------- building blocks
  _section(title, sub) {
    this.root.appendChild(h('h3', 'cheat-h', title));
    if (sub) this.root.appendChild(h('div', 'cheat-sub', sub));
  }

  _label(text) { this.root.appendChild(h('div', 'cheat-lab', text)); }

  _buttons(items) {
    const row = h('div', 'cheat-btns');
    for (const [label, fn, kind] of items) {
      const b = h('button', 'btn small ' + (kind === 'ghost' ? 'ghost' : kind === 'on' ? 'on' : kind === 'danger' ? 'danger' : ''), label);
      b.addEventListener('click', () => { if (this.busy) return; fn(); });
      row.appendChild(b);
    }
    this.root.appendChild(row);
  }

  _toggleRaw(label, sub, get, set) {
    const row = h('div', 'set-row');
    row.appendChild(h('div', 'lab', `${label}<small>${sub}</small>`));
    const t = h('button', 'toggle' + (get() ? ' on' : ''));
    t.setAttribute('aria-label', label);
    t.addEventListener('click', () => { const v = !get(); set(v); t.classList.toggle('on', v); this.g.audio.beep('ui'); });
    row.appendChild(t);
    this.root.appendChild(row);
  }

  _toggle(key, label, sub) {
    const g = this.g;
    this._toggleRaw(label, sub, () => !!g.cheats[key], (v) => { g.cheats[key] = v; g.applyCheats(true); });
  }

  // ---------------------------------------------------------------- actions
  _addMoney(v) {
    const c = this.g.career;
    c.d.money += v; c.save();
    this._toast(`+${fmtMoney(v)}`);
    this.render();
  }

  _height(dir) {
    const g = this.g, c = g.crane;
    if (c.climb) { this._toast('Wait for the climbing gang to finish', 'bad'); return; }
    const n = Math.max(HEIGHT.MIN_SECTIONS, Math.min(HEIGHT.MAX_SECTIONS, c.sections + dir));
    if (n === c.sections) { this._toast(dir > 0 ? 'That\'s as tall as it goes' : 'That\'s as low as it goes', 'bad'); return; }
    // don't cut a climb job off halfway
    const j = g.jobs.job;
    if (j && (j.isClimb || j.kind === 'lower') && g.hook.mode !== 'suspended') g.jobs.cancel();
    c.setSections(n);
    g.craneTarget = n;
    g.onCraneClimbed(dir);
    this.render();
  }

  _swap(change, msg) {
    const g = this.g;
    if (g.hook.load && g.hook.mode === 'suspended') { this._toast('Land the load first', 'bad'); return; }
    if (change.model) { g.career.d.crane = change.model; g.career.d.pendingCrane = null; }
    if (change.livery) { g.career.d.livery = change.livery; g.career.d.pendingLivery = null; }
    g.career.save();
    const ok = g.rebuildSite((saved) => {
      if (change.model) saved.crane.model = change.model;
      if (change.livery) saved.crane.livery = change.livery;
    });
    this._toast(ok ? msg : 'Couldn\'t rebuild the site', ok ? 'ok' : 'bad');
    this.render();
  }

  _finishJob() {
    const g = this.g, j = g.jobs.job;
    if (!j) { this._toast('No job running — one will be along shortly', 'bad'); return; }
    if (g.crane.climb) { this._toast('The climbing gang are mid-jack, give them a moment', 'bad'); return; }
    const restore = hush(g);
    let r;
    try { r = g.jobs.debugComplete(); } finally { restore(); }
    if (r === 'truck') { try { g.jobs.debugComplete(); } catch (e) { /* ignore */ } }
    g.hud.jobChanged(g.jobs.job);
    g.save();
    this._toast('Job done');
    this.render();
  }

  _buildFloor() {
    const g = this.g;
    const b = g.site.buildings.find((x) => x.started && !x.done) || g.site.buildings.find((x) => !x.done);
    if (!b) { this._toast('Every building is already topped out', 'bad'); return; }
    const lvl = b.level;
    this._run(`Building ${b.name}…`, () => b.done || b.level > lvl, 600, () => `${b.name}: floor ${b.level} of ${b.floors} done`);
  }

  _finishSite() {
    const g = this.g;
    if (g.site.summary().complete) { this._toast('This site is already finished', 'bad'); return; }
    this._run('Finishing the site…', () => g.site.summary().complete, 6000, () => 'Site complete!');
  }

  _run(label, done, maxIter, endMsg) {
    const g = this.g;
    if (this.busy) return;
    this.busy = true;
    this.render();
    const status = h('div', 'cheat-progress', label);
    this.root.prepend(status);
    fastForward(g, done, maxIter, (n) => { status.textContent = `${label} (${n} jobs)`; }, (ok) => {
      this.busy = false;
      this._toast(ok ? endMsg() : 'Stopped — something on site needs a real lift first', ok ? 'ok' : 'bad');
      if (ok && g.site.summary().complete && g._checkSiteComplete) g._checkSiteComplete();
      this.render();
    });
  }

  _hour(hr) {
    const g = this.g;
    if (g.settings.timeMode !== 'dynamic') { g.settings.timeMode = 'dynamic'; saveSettings(g.settings); }
    g.hour = hr;
    this._toast('Time changed');
    this.render();
  }

  _weather(k) {
    const g = this.g;
    g.weather.setMode('fixed', k);
    // keep it: the Settings → Weather option only has some of these, so store the closest
    g.settings.weatherMode = ['clear', 'overcast', 'rain', 'fog', 'windy', 'snow'].includes(k) ? k : k === 'cloudy' ? 'overcast' : 'rain';
    saveSettings(g.settings);
    this._toast(`Weather: ${k}`);
    this.render();
  }
}
