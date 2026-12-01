// Bootstrap: loading screen, WebGL check, error reporting, service worker, orientation hint.
import { Game } from './game/game.js';

const TIPS = [
  'Real operators never swing a load over people. Sound the horn first.',
  'Capacity drops the further you trolley out. Watch the LMI.',
  'Lift slowly to take the weight — never snatch a load off the ground.',
  'To kill a swing, move gently with the load as it swings away.',
  'Over 72 km/h at the jib, the crane is winded off. Land the load and wait.',
  'The hook camera looks straight down from the trolley. Great for blind landings.',
  'FINE mode cuts every motion to 30% speed for delicate placing.',
  'A concrete skip gets heavier as it fills: 0.75 m³ of concrete is 1.8 tonnes.',
  'As the tower rises the crane climbs too — one 5 metre mast section at a time.',
  'Turn your phone sideways and add High Jib to your home screen to play fullscreen.',
];

const $ = (id) => document.getElementById(id);
function setProgress(p, text) {
  $('loadFill').style.width = Math.round(p * 100) + '%';
  if (text) $('loadText').textContent = text;
}

function showFatal(msg) {
  const lt = $('loadText');
  if (lt) {
    lt.style.color = '#ff8a7a';
    lt.innerHTML = msg;
  }
  const l = $('loading');
  if (l) l.classList.remove('hidden');
}

function webglOK() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch (e) { return false; }
}

let tipI = Math.floor(Math.random() * TIPS.length);
function rotateTip() { $('loadTip').textContent = TIPS[tipI++ % TIPS.length]; }

async function main() {
  rotateTip();
  const tipTimer = setInterval(rotateTip, 3500);
  setProgress(0.1, 'Loading…');
  if (!webglOK()) { showFatal('Your browser doesn\'t support WebGL, which High Jib needs to draw 3D graphics.'); return; }
  let game;
  try {
    game = new Game($('c'));
    setProgress(0.2, 'Getting the kettle on…');
    await game.boot(setProgress);
  } catch (e) {
    console.error(e);
    showFatal('Something went wrong starting the game:<br><small>' + (e && e.message ? e.message : e) + '</small>');
    return;
  }
  clearInterval(tipTimer);
  game.start();
  window.highJib = { save: () => game.save() };
  setTimeout(() => {
    $('loading').classList.add('hidden');
    game.menus.showTitle(game.hasSave);
  }, 250);
  orientationHint();
  registerSW();
  window.addEventListener('error', (e) => {
    if (game && game.hud && game.debug) game.hud.toast('Error: ' + (e.message || e), 'bad', 6);
  });
}

function orientationHint() {
  const hint = $('rotateHint');
  const touch = matchMedia('(pointer: coarse)').matches;
  let dismissed = false;
  const check = () => {
    const portrait = innerHeight > innerWidth * 1.1;
    hint.classList.toggle('hidden', !(touch && portrait && !dismissed));
  };
  $('rotateDismiss').addEventListener('click', () => { dismissed = true; check(); });
  window.addEventListener('resize', check);
  check();
}

function registerSW() {
  if (!('serviceWorker' in navigator) || window.__HJ_DEFER_BOOT) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;
  // when an update takes over, restart once so the new version runs straight away (progress is saved first)
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    try { window.highJib && window.highJib.save(); } catch (e) { /* ignore */ }
    location.reload();
  });
  // check for a new version on every launch (browsers otherwise only look now and then)
  navigator.serviceWorker.register('sw.js').then((r) => r.update()).catch(() => {});
}

// Embedded hosts can defer start-up (e.g. to restore saved state first) by setting __HJ_DEFER_BOOT.
if (window.__HJ_DEFER_BOOT) window.__HJ_BOOT = main;
else main();
