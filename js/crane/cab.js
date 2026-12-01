// Operator cab: shell, glazing, seat, armrest master switches, LMI + hook-cam monitors.
import * as THREE from 'three';
import { GeoBuilder, Materials, meshFrom } from '../core/geom.js';
import { liveCanvas, rainGlassTexture, dirtGlassTexture, textTexture } from '../core/textures.js';
import { clamp, damp } from '../core/util.js';

const W = 0.78;   // half width
const HT = 2.2;   // height
const ZF = -1.15; // front
const ZB = 1.15;  // back
const ZP = 0.2;   // B pillar
export const EYE = new THREE.Vector3(0, 1.3, -0.42);

function loadChartTexture(model) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 360;
  const x = c.getContext('2d');
  x.fillStyle = '#e8e4d6'; x.fillRect(0, 0, 256, 360);
  x.fillStyle = '#c62f24'; x.fillRect(0, 0, 256, 44);
  x.fillStyle = '#fff'; x.font = 'bold 22px Arial'; x.textAlign = 'center';
  x.fillText('LOAD CHART', 128, 30);
  x.fillStyle = '#111'; x.font = 'bold 15px Arial';
  x.fillText(model.name + ' · ' + model.falls + ' falls', 128, 66);
  x.font = '15px monospace'; x.textAlign = 'left';
  const rows = [];
  for (let r = 15; r <= model.jib; r += 5) rows.push(r);
  rows.forEach((r, i) => {
    const cap = Math.min(model.maxLoad, (model.tipLoad * model.jib) / r) / 1000;
    const y = 92 + i * 22;
    x.fillStyle = i % 2 ? '#dcd7c6' : '#e8e4d6'; x.fillRect(16, y - 15, 224, 22);
    x.fillStyle = '#111';
    x.fillText(String(r).padStart(3, ' ') + ' m', 30, y);
    x.fillText(cap.toFixed(2) + ' t', 150, y);
  });
  x.font = 'bold 12px Arial'; x.fillStyle = '#c62f24'; x.textAlign = 'center';
  x.fillText('MAX ' + (model.maxLoad / 1000).toFixed(1) + ' t · WIND STOP 72 km/h', 128, 348);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildJoystick(topColor) {
  const g = new THREE.Group();
  const b = new GeoBuilder();
  b.cyl(0.03, 0.05, 0.045, 0, 0.022, 0, 0x141414, 10);
  b.cyl(0.011, 0.011, 0.085, 0, 0.085, 0, 0x6a6e72, 8);
  b.cyl(0.024, 0.02, 0.11, 0, 0.17, -0.005, 0x1f2226, 10);
  b.sphere(0.024, 0, 0.226, -0.005, 0x1f2226, 10, 6, 0.6);
  b.cyl(0.01, 0.01, 0.012, 0.0, 0.235, -0.014, topColor, 8);
  b.box(0.014, 0.02, 0.012, 0.0, 0.18, -0.03, 0xd8a51c); // dead-man trigger
  const m = meshFrom(b, Materials.vc, { cast: false, receive: false });
  g.add(m);
  return g;
}

export function buildCab(livery) {
  const group = new THREE.Group();
  group.name = 'cab';
  const g = new GeoBuilder();
  const frame = 0x4a5057, shell = livery.cab, trim = 0x565c63, inner = 0x9aa1a7, floorC = 0x5a5f65;

  // ---- floor (solid behind the floor window)
  g.box(2 * W, 0.08, ZB - (-0.62), 0, 0.04, (ZB + -0.62) / 2, floorC);
  g.box(2 * W - 0.2, 0.012, 1.4, 0, 0.088, 0.35, 0x1c1d1f); // rubber mat
  // floor window frame + guard bars
  g.box(2 * W, 0.08, 0.06, 0, 0.04, ZF + 0.03, frame);
  g.box(0.06, 0.08, -0.62 - ZF, -W + 0.03, 0.04, (ZF - 0.62) / 2, frame);
  g.box(0.06, 0.08, -0.62 - ZF, W - 0.03, 0.04, (ZF - 0.62) / 2, frame);
  for (const x of [-0.26, 0.26]) g.box(0.025, 0.025, -0.62 - ZF, x, 0.07, (ZF - 0.62) / 2, 0x6b7077);

  // ---- front frame
  for (const sx of [-1, 1]) g.box(0.06, HT, 0.06, sx * (W - 0.03), HT / 2, ZF + 0.03, frame);
  // (no cross bar: one tall front pane keeps the operator's main sightline, down to the hook, clear)
  g.box(2 * W, 0.08, 0.08, 0, HT - 0.04, ZF + 0.04, frame);
  // ---- side frames
  for (const sx of [-1, 1]) {
    const x = sx * (W - 0.03);
    g.box(0.06, HT, 0.06, x, HT / 2, ZP, frame);
    g.box(0.06, HT, 0.06, x, HT / 2, ZB - 0.03, frame);
    g.box(0.06, 0.06, ZB - ZF, x, HT - 0.03, 0, frame);
    g.box(0.06, 0.05, ZP - ZF, x, 0.95, (ZF + ZP) / 2, frame);
    // solid lower panel behind B pillar
    g.box(0.04, 1.0, ZB - ZP, sx * (W - 0.02), 0.5, (ZP + ZB) / 2, shell);
    g.box(0.02, 1.0, ZB - ZP, sx * (W - 0.05), 0.5, (ZP + ZB) / 2, inner);
  }
  // ---- back wall with door
  g.box(2 * W, HT, 0.05, 0, HT / 2, ZB, shell);
  g.box(2 * W - 0.08, HT - 0.1, 0.02, 0, HT / 2, ZB - 0.035, inner);
  g.box(0.62, 1.85, 0.015, 0.32, 0.98, ZB - 0.05, 0x7d8287);
  g.box(0.42, 0.42, 0.012, 0.32, 1.45, ZB - 0.06, 0x23313b);
  g.box(0.12, 0.03, 0.04, 0.08, 1.0, ZB - 0.08, 0x111111);
  // ---- roof (solid rear part + window frame)
  g.box(2 * W, 0.07, ZB - 0.0, 0, HT + 0.03, ZB / 2, shell);
  g.box(2 * W - 0.1, 0.02, ZB - 0.05, 0, HT - 0.02, ZB / 2, inner);
  g.box(2 * W, 0.07, 0.06, 0, HT + 0.02, 0, frame);
  g.box(0.05, 0.05, -ZF, 0, HT + 0.0, ZF / 2, frame);
  for (const z of [-0.85, -0.55, -0.25]) g.box(2 * W - 0.1, 0.025, 0.025, 0, HT + 0.03, z, 0x55595e);
  // exterior livery stripe + rain gutter
  for (const sx of [-1, 1]) g.box(0.05, 0.16, ZB - ZP, sx * (W + 0.005), 0.78, (ZP + ZB) / 2, livery.stripe);
  g.box(2 * W + 0.06, 0.04, 0.08, 0, HT + 0.07, ZF - 0.02, trim);
  // exterior base / undercarriage
  g.box(2 * W + 0.1, 0.12, ZB + 0.62 + 0.05, 0, -0.06, (ZB - 0.62) / 2, trim);

  // ---- seat
  g.cyl(0.05, 0.07, 0.36, 0, 0.27, 0.0, 0x2b2b2b, 10);
  g.box(0.5, 0.11, 0.48, 0, 0.5, 0.02, 0x2f3338);
  g.box(0.46, 0.04, 0.44, 0, 0.57, 0.02, 0x3a3f45);
  g.box(0.5, 0.7, 0.12, 0, 0.94, 0.3, 0x2f3338, 0, -0.12);
  g.box(0.3, 0.2, 0.1, 0, 1.42, 0.37, 0x2f3338, 0, -0.12);
  // armrest consoles
  for (const sx of [-1, 1]) {
    const x = sx * 0.36;
    g.box(0.16, 0.12, 0.56, x, 0.69, 0.02, 0x41464c);
    g.box(0.17, 0.02, 0.57, x, 0.76, 0.02, 0x555b61);
    g.box(0.06, 0.42, 0.06, x, 0.42, -0.05, 0x2b2b2b);
    // switch panels
    for (let i = 0; i < 4; i++) g.box(0.022, 0.012, 0.022, x + sx * 0.05, 0.775, 0.08 + i * 0.045, [0x3fd27a, 0xffb020, 0x5bb8ff, 0xd8d8d8][i]);
    g.box(0.05, 0.012, 0.09, x - sx * 0.04, 0.775, 0.14, 0x111111);
  }
  // emergency stop on right console
  g.cyl(0.03, 0.03, 0.02, 0.43, 0.78, 0.2, 0xf2c418, 12);
  g.cyl(0.024, 0.028, 0.03, 0.43, 0.805, 0.2, 0xd62a1e, 12);
  // ---- monitors
  // arm + LMI body (right)
  g.box(0.04, 0.3, 0.04, 0.72, 1.85, -1.1, trim);
  g.box(0.04, 0.3, 0.04, -0.72, 1.85, -1.1, trim);
  // ---- radio on side wall
  g.box(0.06, 0.12, 0.22, W - 0.08, 1.0, 0.55, 0x1f2124);
  g.box(0.01, 0.05, 0.14, W - 0.115, 1.02, 0.55, 0x3fd27a);
  g.box(0.012, 0.22, 0.012, W - 0.09, 1.17, 0.62, 0x111111);
  g.box(0.05, 0.14, 0.06, W - 0.09, 0.9, 0.35, 0x151515); // handset
  // fire extinguisher
  g.cyl(0.065, 0.065, 0.42, 0.58, 0.29, 0.95, 0xc8281e, 10);
  g.cyl(0.03, 0.03, 0.08, 0.58, 0.54, 0.95, 0x222222, 8);
  // heater under seat
  g.box(0.42, 0.18, 0.2, 0, 0.17, 0.35, 0x55595e);
  // hi-vis jacket on hook
  g.box(0.34, 0.5, 0.07, -0.5, 1.4, ZB - 0.08, 0xff7a1a);
  g.box(0.35, 0.04, 0.075, -0.5, 1.35, ZB - 0.08, 0xd8dde0);
  g.box(0.35, 0.04, 0.075, -0.5, 1.22, ZB - 0.08, 0xd8dde0);
  // lunch shelf with lunchbox + flask
  g.box(0.5, 0.03, 0.22, -0.48, 0.95, ZB - 0.15, 0x4a4e53);
  g.box(0.24, 0.14, 0.14, -0.55, 1.04, ZB - 0.15, 0x2f6db5);
  g.cyl(0.04, 0.04, 0.24, -0.33, 1.09, ZB - 0.15, 0x8a8f94, 10);
  // ceiling light
  g.box(0.3, 0.03, 0.12, 0, HT - 0.05, 0.6, 0xf3f3f0);
  // sun visor bracket
  g.box(0.75, 0.02, 0.02, -0.2, HT - 0.1, ZF + 0.08, trim);

  const body = meshFrom(g, Materials.vc, { cast: false, receive: false });
  group.add(body);

  // ---- glazing
  // tint + dust baked into one texture so the windows cost a single see-through layer
  const dirtMat = new THREE.MeshBasicMaterial({ map: dirtGlassTexture(), transparent: true, opacity: 1, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const rainMat = new THREE.MeshBasicMaterial({ map: rainGlassTexture(3), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const glassB = new GeoBuilder({ uv: true });
  const rainB = new GeoBuilder({ uv: true });
  const _pm = new THREE.Matrix4(), _pe = new THREE.Euler(), _pq = new THREE.Quaternion();
  const pane = (w, h, x, y, z, ry = 0, rx = 0, rain = true) => {
    const geo = new THREE.PlaneGeometry(w, h);
    _pe.set(rx, ry, 0, 'YXZ');
    _pm.compose(new THREE.Vector3(x, y, z), _pq.setFromEuler(_pe), new THREE.Vector3(1, 1, 1));
    glassB.add(geo, _pm, 0xffffff);
    if (rain) rainB.add(geo, _pm, 0xffffff);
  };
  pane(2 * W - 0.06, HT - 0.06, 0, HT / 2, ZF + 0.01);                            // front (one tall pane)
  pane(2 * W - 0.06, -0.62 - ZF, 0, 0.085, (ZF - 0.62) / 2, 0, -Math.PI / 2, false); // floor
  pane(2 * W - 0.06, -ZF - 0.05, 0, HT + 0.02, ZF / 2, 0, -Math.PI / 2);         // roof
  for (const sx of [-1, 1]) {
    pane(ZP - ZF - 0.05, HT - 0.06, sx * (W - 0.01), HT / 2, (ZF + ZP) / 2, Math.PI / 2);
    pane(ZB - ZP - 0.06, HT - 1.05, sx * (W - 0.01), 1.0 + (HT - 1.0) / 2, (ZP + ZB) / 2, Math.PI / 2);
  }
  const glassGeo = glassB.build(), rainGeo = rainB.build();
  const panes = [new THREE.Mesh(glassGeo, dirtMat), new THREE.Mesh(rainGeo, rainMat)];
  const rainPane = panes[1];
  rainPane.visible = false;
  for (const m of panes) { m.renderOrder = 5; m.frustumCulled = false; group.add(m); }
  // sun visor (tinted)
  const visor = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.26), new THREE.MeshBasicMaterial({ color: 0x1a1d22, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
  visor.position.set(-0.2, HT - 0.24, ZF + 0.07);
  group.add(visor);

  // ---- wiper (outside the front glass)
  const wiper = new THREE.Group();
  const wb = new GeoBuilder();
  // top-mounted and hanging down: parked, it lies along the top frame, out of the operator's sightline
  wb.box(0.025, 0.72, 0.02, 0, -0.36, 0, 0x151515);
  wb.box(0.03, 0.66, 0.025, 0, -0.42, -0.015, 0x0d0d0d);
  wb.box(0.06, 0.06, 0.04, 0, 0, 0, 0x151515); // spindle
  wiper.add(meshFrom(wb, Materials.vc, { cast: false }));
  wiper.position.set(0, HT - 0.07, ZF - 0.03);
  wiper.rotation.z = 1.35;
  group.add(wiper);

  // ---- load chart plate on left pillar
  const chart = new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.27), new THREE.MeshBasicMaterial({ map: loadChartTexture({ name: 'CRANE', falls: 4, jib: 60, maxLoad: 10000, tipLoad: 2500 }) }));
  chart.position.set(-W + 0.07, 1.5, ZF + 0.12);
  chart.rotation.y = Math.PI / 2 - 0.5;
  group.add(chart);

  // ---- monitors
  const lmiScreen = liveCanvas(320, 200);
  // monitors hang in the upper front corners, screens facing the operator
  const monBody = new GeoBuilder();
  monBody.box(0.26, 0.18, 0.045, 0, 0, -0.026, 0x17191c);
  monBody.box(0.03, 0.03, 0.16, 0, 0.0, -0.12, 0x2b2e32);
  const lmiMon = new THREE.Group();
  lmiMon.add(meshFrom(monBody, Materials.vc, { cast: false }));
  const lmiPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.15), new THREE.MeshBasicMaterial({ map: lmiScreen.tex, toneMapped: false }));
  lmiPlane.position.z = 0.002;
  lmiMon.add(lmiPlane);
  lmiMon.position.set(0.56, 1.62, -0.98);
  lmiMon.rotation.set(0.35, -0.7, 0, 'YXZ');
  group.add(lmiMon);

  const camMon = new THREE.Group();
  camMon.add(meshFrom(monBody, Materials.vc, { cast: false }));
  const camPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.15), new THREE.MeshBasicMaterial({ color: 0x111111, toneMapped: true }));
  camPlane.position.z = 0.002;
  camMon.add(camPlane);
  camMon.position.set(-0.56, 1.62, -0.98);
  camMon.rotation.set(0.35, 0.7, 0, 'YXZ');
  group.add(camMon);

  // ---- joysticks
  const joyL = buildJoystick(0xd62a1e);
  joyL.position.set(-0.36, 0.77, -0.17);
  group.add(joyL);
  const joyR = buildJoystick(0xf2c418);
  joyR.position.set(0.36, 0.77, -0.17);
  group.add(joyR);

  // ---- cosmetics (unlockables)
  const mug = new THREE.Group();
  const mb = new GeoBuilder();
  mb.cyl(0.04, 0.035, 0.1, 0, 0.05, 0, 0xf2f2ee, 12);
  mb.cyl(0.036, 0.036, 0.004, 0, 0.098, 0, 0x3b2414, 12);
  mb.box(0.012, 0.05, 0.035, 0.045, 0.055, 0, 0xf2f2ee);
  mug.add(meshFrom(mb, Materials.vc, { cast: false }));
  mug.position.set(-0.33, 0.77, 0.16);
  mug.visible = false;
  group.add(mug);

  const bobble = new THREE.Group();
  const bbBody = new GeoBuilder();
  bbBody.box(0.06, 0.012, 0.06, 0, 0.006, 0, 0x222222);
  bbBody.cyl(0.018, 0.022, 0.07, 0, 0.045, 0, 0xff7a1a, 8);
  bobble.add(meshFrom(bbBody, Materials.vc, { cast: false }));
  const bbHead = new THREE.Group();
  const bh = new GeoBuilder();
  bh.sphere(0.028, 0, 0.028, 0, 0xe0b48f, 10, 8);
  bh.sphere(0.031, 0, 0.04, 0, 0xf2c418, 10, 6, 0.75, true);
  bh.box(0.07, 0.006, 0.05, 0, 0.04, -0.012, 0xf2c418);
  bbHead.add(meshFrom(bh, Materials.vc, { cast: false }));
  bbHead.position.y = 0.08;
  bobble.add(bbHead);
  bobble.position.set(0.5, 1.72, -1.06);
  bobble.visible = false;
  group.add(bobble);

  // ---- head rig
  const head = new THREE.Object3D();
  head.position.copy(EYE);
  head.rotation.order = 'YXZ';
  group.add(head);

  // interior night light
  const interior = new THREE.PointLight(0xffe7c4, 0, 3.2, 2);
  interior.position.set(0, HT - 0.15, 0.3);
  group.add(interior);

  const state = { joy: { lx: 0, ly: 0, rx: 0, ry: 0 }, wiperT: 0, wiping: false, rain: 0, bob: { x: 0, z: 0, vx: 0, vz: 0 }, lmiT: 0, prevSlewVel: 0, prevTrolleyVel: 0 };

  function drawLMI(crane, extra) {
    const { ctx } = lmiScreen;
    const L = crane.lmi;
    ctx.fillStyle = '#061018'; ctx.fillRect(0, 0, 320, 200);
    ctx.fillStyle = '#0d2233'; ctx.fillRect(0, 0, 320, 26);
    ctx.fillStyle = '#7fd3ff'; ctx.font = 'bold 15px monospace'; ctx.textAlign = 'left';
    ctx.fillText('LMI  ' + crane.model.name, 8, 18);
    ctx.textAlign = 'right';
    ctx.fillStyle = crane.precision ? '#ffc21a' : '#4a6a80';
    ctx.fillText(crane.precision ? 'FINE' : 'NORM', 312, 18);
    const big = (label, val, unit, x, y, color = '#e8f6ff') => {
      ctx.textAlign = 'left'; ctx.fillStyle = '#5b8aa6'; ctx.font = '11px monospace'; ctx.fillText(label, x, y);
      ctx.fillStyle = color; ctx.font = 'bold 26px monospace'; ctx.fillText(val, x, y + 26);
      ctx.fillStyle = '#5b8aa6'; ctx.font = '12px monospace'; ctx.fillText(unit, x + ctx.measureText(val).width * 0 + 92, y + 26);
    };
    const ratio = L.ratio;
    const col = ratio >= 1 ? '#ff4b3e' : ratio >= 0.9 ? '#ffb020' : '#e8f6ff';
    big('LOAD', (L.load / 1000).toFixed(2), 't', 10, 44, col);
    big('MAX', (L.cap / 1000).toFixed(2), 't', 170, 44);
    big('RADIUS', crane.trolley.toFixed(1), 'm', 10, 104);
    big('HOOK', (extra.hookH || 0).toFixed(1), 'm', 170, 104);
    // bar
    ctx.fillStyle = '#12303f'; ctx.fillRect(10, 166, 300, 12);
    ctx.fillStyle = ratio >= 1 ? '#ff4b3e' : ratio >= 0.9 ? '#ffb020' : '#3fd27a';
    ctx.fillRect(10, 166, 300 * clamp(ratio / 1.1, 0, 1), 12);
    ctx.fillStyle = '#fff'; ctx.fillRect(10 + 300 * (0.9 / 1.1), 164, 2, 16); ctx.fillRect(10 + 300 * (1 / 1.1), 164, 2, 16);
    ctx.textAlign = 'left'; ctx.fillStyle = '#5b8aa6'; ctx.font = '11px monospace';
    ctx.fillText('WIND ' + Math.round((extra.wind || 0) * 3.6) + ' km/h', 10, 194);
    ctx.textAlign = 'right';
    const deg = ((((-crane.slew * 180) / Math.PI) % 360) + 360) % 360;
    ctx.fillText('SLEW ' + deg.toFixed(0) + '°', 312, 194);
    if (L.cut) { ctx.fillStyle = '#ff4b3e'; ctx.font = 'bold 13px monospace'; ctx.textAlign = 'center'; ctx.fillText('MOMENT LIMIT', 160, 160); }
    lmiScreen.tex.needsUpdate = true;
  }

  const api = {
    group, head, joyL, joyR, wiper, panes, rainMat, dirtMat, lmiScreen, camPlane, mug, bobble, interior, chart,
    setLoadChart(model) {
      chart.material.map = loadChartTexture(model);
      chart.material.needsUpdate = true;
    },
    setHookCamTexture(tex) {
      camPlane.material.map = tex;
      camPlane.material.color.set(0xffffff);
      camPlane.material.needsUpdate = true;
    },
    setRain(v) { state.rain = v; },
    extra: { hookH: 0, wind: 0 },
    update(dt, crane) {
      // joystick animation (smoothed toward input)
      const inp = crane.input;
      const j = state.joy;
      j.lx = damp(j.lx, inp.slew, 18, dt);
      j.ly = damp(j.ly, inp.trolley, 18, dt);
      j.ry = damp(j.ry, inp.hoist, 18, dt);
      joyL.rotation.set(-j.ly * 0.38, 0, -j.lx * 0.38);
      joyR.rotation.set(j.ry * 0.38, 0, 0);
      // wiper
      if (state.rain > 0.05 || state.wiping) {
        state.wiperT += dt * 1.6;
        const ph = state.wiperT % (Math.PI * 2);
        wiper.rotation.z = 1.35 - (1 - Math.cos(ph)) * 1.35;
        state.wiping = ph > 0.2 && state.rain > 0.05;
        // wiped area cleans: rain opacity dips right after each sweep
        const clean = Math.max(0, Math.cos(ph * 0.5));
        rainMat.opacity = state.rain * (0.35 + 0.65 * (1 - clean * 0.7));
        rainMat.map.offset.y -= dt * 0.03;
      } else {
        wiper.rotation.z = damp(wiper.rotation.z, 1.35, 3, dt);
        rainMat.opacity = damp(rainMat.opacity, 0, 0.4, dt);
      }
      // a fully clear rain layer would still cost a full-screen blend: skip it
      rainPane.visible = rainMat.opacity > 0.004;
      // bobblehead physics (driven by crane accelerations)
      if (bobble.visible) {
        const b = state.bob;
        const ax = (crane.slewVel - state.prevSlewVel) / Math.max(dt, 1e-3) * 14;
        const az = (crane.trolleyVel - state.prevTrolleyVel) / Math.max(dt, 1e-3) * 0.6;
        b.vx += (-b.x * 140 - b.vx * 3.2 + ax) * dt;
        b.vz += (-b.z * 140 - b.vz * 3.2 + az) * dt;
        b.x += b.vx * dt; b.z += b.vz * dt;
        b.x = clamp(b.x, -0.6, 0.6); b.z = clamp(b.z, -0.6, 0.6);
        bbHead.rotation.set(b.z, 0, b.x);
      }
      state.prevSlewVel = crane.slewVel;
      state.prevTrolleyVel = crane.trolleyVel;
      // screen refresh at ~5 Hz (only when someone is in the cab to read it)
      state.lmiT -= dt;
      if (state.lmiT <= 0 && api.active !== false) {
        state.lmiT = 0.2;
        drawLMI(crane, api.extra);
      }
    },
  };
  return api;
}
