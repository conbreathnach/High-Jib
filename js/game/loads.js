// Load catalogue: models, masses, rigging. Every load is a rigid body with a rig definition.
import * as THREE from 'three';
import { GeoBuilder, Materials, meshFrom, V } from '../core/geom.js';
import { RNG } from '../core/rng.js';

const WOOD = 0xb08a5a, WOOD_D = 0x8f6c44, RUST = 0x7a3f26, RUST_D = 0x5e2f1c, GALV = 0x9aa0a5, CONC = 0xb6b4ad, PLY = 0xc9792a, FORMY = 0xf2c418;

function pallet(g, w, d, y) {
  // y = bottom of pallet; 0.14 tall
  for (const z of [-d / 2 + 0.05, 0, d / 2 - 0.05]) g.box(w, 0.09, 0.1, 0, y + 0.045, z, WOOD_D);
  for (let i = 0; i < 5; i++) g.box(0.12, 0.025, d, -w / 2 + 0.06 + (i * (w - 0.12)) / 4, y + 0.1, 0, WOOD);
  g.box(w, 0.02, d, 0, y + 0.125, 0, WOOD);
}

function strapBands(g, w, h, d, n, color = 0x1d1d1d, axis = 'x') {
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : -0.5 + i / (n - 1);
    if (axis === 'x') {
      const x = t * w * 0.8;
      g.box(0.04, h + 0.01, d + 0.01, x, 0, 0, color);
    } else {
      const z = t * d * 0.8;
      g.box(w + 0.01, h + 0.01, 0.04, 0, 0, z, color);
    }
  }
}

// ---------------------------------------------------------------- model builders
// Each builder draws a load centred on the origin with the given dims.
const BUILD = {
  blocks(g, { w, h, d }) {
    pallet(g, w, d, -h / 2);
    const top = h - 0.14;
    g.box(w - 0.04, top, d - 0.04, 0, -h / 2 + 0.14 + top / 2, 0, 0xa9a8a2);
    for (let i = 1; i < 4; i++) g.box(w - 0.02, 0.015, d - 0.02, 0, -h / 2 + 0.14 + (i * top) / 4, 0, 0x8c8b85);
    for (let i = 1; i < 3; i++) g.box(0.015, top, d - 0.02, -w / 2 + 0.02 + (i * w) / 3, -h / 2 + 0.14 + top / 2, 0, 0x8c8b85);
    strapBands(g, w - 0.02, top, d - 0.02, 2, 0x2b2b2b, 'z');
  },
  bricks(g, { w, h, d }) {
    pallet(g, w, d, -h / 2);
    const top = h - 0.14;
    g.box(w - 0.06, top, d - 0.06, 0, -h / 2 + 0.14 + top / 2, 0, 0x9e4a33);
    for (let i = 1; i < 8; i++) g.box(w - 0.05, 0.012, d - 0.05, 0, -h / 2 + 0.14 + (i * top) / 8, 0, 0xb9a493);
    g.box(w - 0.02, 0.02, d - 0.02, 0, h / 2 - 0.01, 0, 0xd6d9db);
    strapBands(g, w - 0.04, top, d - 0.04, 2, 0x1f1f1f, 'x');
    strapBands(g, w - 0.04, top, d - 0.04, 2, 0x1f1f1f, 'z');
  },
  cement(g, { w, h, d }) {
    pallet(g, w, d, -h / 2);
    const layers = 5, lh = (h - 0.14) / layers;
    for (let l = 0; l < layers; l++) {
      const y = -h / 2 + 0.14 + lh * (l + 0.5);
      for (let b = 0; b < 3; b++) {
        g.box(w - 0.08, lh * 0.92, (d - 0.06) / 3 - 0.02, 0, y, -d / 3 + (b * d) / 3, l % 2 ? 0xd9d4c5 : 0xcfc9b8);
        g.box(w - 0.06, lh * 0.25, (d - 0.06) / 3 - 0.01, 0, y, -d / 3 + (b * d) / 3, 0x2f6db5);
      }
    }
  },
  bigbag(g, { w, h, d }) {
    g.box(w, h * 0.85, d, 0, -h * 0.075, 0, 0xeeeeea);
    g.box(w * 0.9, h * 0.12, d * 0.9, 0, h * 0.4, 0, 0xc9b892);
    g.box(w + 0.01, 0.06, d + 0.01, 0, -h * 0.3, 0, 0x3f78c8);
  },
  rebar(g, { w, h, d }, rng) {
    const nx = 5, ny = 4;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const z = -d / 2 + 0.06 + (i * (d - 0.12)) / (nx - 1) + rng.range(-0.02, 0.02);
      const y = -h / 2 + 0.06 + (j * (h - 0.12)) / (ny - 1) + rng.range(-0.02, 0.02);
      g.box(w - rng.range(0, 0.3), 0.032, 0.032, rng.range(-0.1, 0.1), y, z, j % 2 ? RUST : RUST_D);
    }
    for (let k = -2; k <= 2; k++) g.box(0.05, h * 0.95, d * 0.95, (k * w) / 5.5, 0, 0, 0x3a3a3a);
    g.box(0.06, 0.12, d * 0.6, w / 2 - 0.3, h / 2 - 0.06, 0, 0xf2c418); // tag
  },
  cage(g, { w, h, d }) {
    const a = w / 2 - 0.04;
    for (const [x, z] of [[-a, -a], [a, -a], [-a, a], [a, a], [0, -a], [0, a], [-a, 0], [a, 0]]) g.box(0.035, h, 0.035, x, 0, z, RUST);
    for (let y = -h / 2 + 0.1; y < h / 2; y += 0.25) {
      g.box(2 * a, 0.02, 0.02, 0, y, -a, RUST_D); g.box(2 * a, 0.02, 0.02, 0, y, a, RUST_D);
      g.box(0.02, 0.02, 2 * a, -a, y, 0, RUST_D); g.box(0.02, 0.02, 2 * a, a, y, 0, RUST_D);
    }
    // starter laps at top
    for (const [x, z] of [[-a, -a], [a, a]]) g.box(0.035, 0.5, 0.035, x * 0.8, h / 2 + 0.2, z * 0.8, RUST);
  },
  mesh(g, { w, h, d }) {
    g.box(w, h * 0.9, d, 0, -h * 0.05, 0, 0x6a3622);
    for (let i = 0; i <= 12; i++) g.box(0.03, 0.03, d, -w / 2 + (i * w) / 12, h / 2 - 0.02, 0, RUST);
    for (let i = 0; i <= 6; i++) g.box(w, 0.03, 0.03, 0, h / 2 - 0.04, -d / 2 + (i * d) / 6, RUST);
    for (const x of [-w / 3, w / 3]) g.box(0.12, 0.1, d, x, -h / 2 + 0.05, 0, WOOD_D);
  },
  formPanels(g, { w, h, d }) {
    const n = 6, ph = (h - 0.1) / n;
    for (const x of [-w / 3, w / 3]) g.box(0.12, 0.1, d, x, -h / 2 + 0.05, 0, WOOD_D);
    for (let i = 0; i < n; i++) {
      const y = -h / 2 + 0.1 + ph * (i + 0.5);
      g.box(w, ph * 0.9, d, 0, y, 0, FORMY);
      g.box(w - 0.08, ph * 0.92, d - 0.08, 0, y, 0, PLY);
    }
  },
  tableForm(g, { w, h, d }) {
    g.box(w, 0.04, d, 0, h / 2 - 0.02, 0, PLY);
    g.box(w + 0.02, 0.02, d + 0.02, 0, h / 2 - 0.05, 0, 0x9a5c1f);
    for (let i = 0; i < 6; i++) g.box(0.08, 0.2, d - 0.1, -w / 2 + 0.25 + (i * (w - 0.5)) / 5, h / 2 - 0.16, 0, FORMY);
    for (const z of [-d / 2 + 0.3, d / 2 - 0.3]) g.box(w - 0.1, 0.16, 0.1, 0, h / 2 - 0.34, z, 0xbfc3c7);
    for (const x of [-w / 2 + 0.4, w / 2 - 0.4]) for (const z of [-d / 2 + 0.3, d / 2 - 0.3]) g.barXYZ(x, h / 2 - 0.4, z, x + (x > 0 ? -0.5 : 0.5), -h / 2 + 0.05, z, 0.06, 0xbfc3c7);
  },
  colForm(g, { w, h, d }) {
    const t = 0.07;
    g.box(w, h, t, 0, 0, -d / 2 + t / 2, 0x4c6a8a);
    g.box(w, h, t, 0, 0, d / 2 - t / 2, 0x4c6a8a);
    g.box(t, h, d, -w / 2 + t / 2, 0, 0, 0x4c6a8a);
    g.box(t, h, d, w / 2 - t / 2, 0, 0, 0x4c6a8a);
    for (let y = -h / 2 + 0.3; y < h / 2; y += 0.6) g.box(w + 0.06, 0.08, d + 0.06, 0, y, 0, FORMY);
    g.box(w + 0.4, 0.05, 0.6, 0, h / 2 - 0.1, -d / 2 - 0.3, 0x5d6268); // pour platform
  },
  ibeam(g, { w, h, d }, rng, opt) {
    const col = opt.color || 0x8a3b2a;
    g.box(w, 0.035, d, 0, h / 2 - 0.018, 0, col);
    g.box(w, 0.035, d, 0, -h / 2 + 0.018, 0, col);
    g.box(w, h - 0.07, 0.022, 0, 0, 0, col);
    for (const x of [-w / 2 + 0.1, w / 2 - 0.1]) g.box(0.02, h - 0.07, d * 0.9, x, 0, 0, 0x5d6268);
  },
  steelBundle(g, { w, h, d }) {
    for (let j = 0; j < 2; j++) for (let i = 0; i < 3; i++) {
      const z = -d / 2 + d / 6 + (i * d) / 3, y = -h / 2 + h / 4 + (j * h) / 2;
      g.box(w, 0.025, d / 3 - 0.04, 0, y + h / 4 - 0.02, z, 0x6f7a84);
      g.box(w, 0.025, d / 3 - 0.04, 0, y - h / 4 + 0.02, z, 0x6f7a84);
      g.box(w, h / 2 - 0.06, 0.02, 0, y, z, 0x6f7a84);
    }
    for (const x of [-w / 3, 0, w / 3]) g.box(0.12, h + 0.02, d + 0.02, x, 0, 0, WOOD_D);
  },
  precastWall(g, { w, h, d }) {
    g.box(w, h, d, 0, 0, 0, CONC);
    g.box(1.4, 1.3, d + 0.01, w * 0.18, 0.15, 0, 0x6d6c66);
    g.box(w + 0.01, 0.06, d + 0.01, 0, -h / 2 + 0.3, 0, 0xa3a19a);
    for (const x of [-w * 0.3, w * 0.3]) {
      g.cyl(0.05, 0.05, 0.12, x, h / 2 + 0.05, 0, 0x8f949a, 8);
      g.box(0.14, 0.04, 0.04, x, h / 2 + 0.12, 0, 0x8f949a);
    }
    // starter bars at bottom
    for (let i = -3; i <= 3; i++) g.box(0.025, 0.35, 0.025, (i * w) / 7.5, -h / 2 - 0.12, 0, RUST);
  },
  precastStair(g, { w, h, d }) {
    const steps = 8;
    for (let i = 0; i < steps; i++) {
      const sx = -w / 2 + (i + 0.5) * (w / steps);
      const sh = ((i + 1) / steps) * (h - 0.25);
      g.box(w / steps + 0.01, sh, d, sx, -h / 2 + sh / 2 + 0.12, 0, i % 2 ? CONC : 0xc1bfb8);
    }
    g.box(w, 0.25, d, 0, -h / 2 + 0.125, 0, 0xa9a7a0);
    g.box(0.6, h * 0.25, d, w / 2 - 0.3, h / 2 - h * 0.125, 0, CONC);
  },
  hollowcore(g, { w, h, d }) {
    g.box(w, h, d, 0, 0, 0, 0xbfbdb6);
    for (let i = 0; i < 5; i++) {
      const z = -d / 2 + d / 10 + (i * d) / 5;
      g.cyl(0.07, 0.07, 0.02, w / 2 + 0.001, 0, z, 0x55534f, 8, 0, Math.PI / 2);
      g.cyl(0.07, 0.07, 0.02, -w / 2 - 0.001, 0, z, 0x55534f, 8, 0, Math.PI / 2);
    }
    for (let i = 0; i < 3; i++) g.box(w + 0.01, 0.01, 0.02, 0, h / 2, -d / 2 + ((i + 1) * d) / 4, 0x9a9891);
  },
  skip(g, { w, h, d }) {
    // conical concrete bucket on a frame with bottom gate + rubber chute
    const yr = h / 2 - 0.05;
    g.cyl(0.72, 0.26, 0.95, 0, yr - 0.475, 0, 0x5f656b, 16);
    g.cyl(0.76, 0.76, 0.1, 0, yr, 0, 0x45494e, 16);
    g.cyl(0.2, 0.2, 0.22, 0, yr - 1.04, 0, 0x45494e, 10);
    g.cyl(0.13, 0.16, 0.32, 0, yr - 1.28, 0, 0x1c1c1c, 10); // rubber chute
    for (const [x, z] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) g.barXYZ(x * 0.95, yr - 0.05, z * 0.95, x, -h / 2, z, 0.07, 0xf2c418);
    g.box(1.3, 0.06, 0.06, 0, -h / 2 + 0.03, -0.6, 0xf2c418);
    g.box(1.3, 0.06, 0.06, 0, -h / 2 + 0.03, 0.6, 0xf2c418);
    // gate lever
    g.barXYZ(0.2, yr - 1.0, 0, 0.9, yr - 0.2, 0, 0.05, 0xd33b2c);
    g.cyl(0.04, 0.04, 0.12, 0.92, yr - 0.15, 0, 0x1c1c1c, 8);
    // bail
    for (const sx of [-1, 1]) {
      g.box(0.1, 0.25, 0.1, sx * 0.78, yr + 0.05, 0, 0xf2c418);
      g.barXYZ(sx * 0.78, yr + 0.1, 0, sx * 0.12, yr + 0.72, 0, 0.07, 0xf2c418);
    }
    g.box(0.3, 0.08, 0.08, 0, yr + 0.74, 0, 0xf2c418);
  },
  wasteSkip(g, { w, h, d }, rng, opt) {
    const col = opt.color || 0x2e7d4f;
    g.box(w * 0.78, h * 0.95, d, 0, 0, 0, col);
    g.box(w, h * 0.12, d + 0.02, 0, h / 2 - 0.06, 0, col);
    g.barXYZ(-w / 2, h / 2, -d / 2, -w * 0.39, -h / 2, -d / 2, 0.08, col);
    g.barXYZ(w / 2, h / 2, -d / 2, w * 0.39, -h / 2, -d / 2, 0.08, col);
    g.barXYZ(-w / 2, h / 2, d / 2, -w * 0.39, -h / 2, d / 2, 0.08, col);
    g.barXYZ(w / 2, h / 2, d / 2, w * 0.39, -h / 2, d / 2, 0.08, col);
    // sloped ends
    g.box(0.06, h * 0.95, d, -w * 0.445, 0, 0, col, 0, 0, -0.19);
    g.box(0.06, h * 0.95, d, w * 0.445, 0, 0, col, 0, 0, 0.19);
    for (const x of [-w * 0.42, w * 0.42]) for (const z of [-d / 2 - 0.06, d / 2 + 0.06]) g.cyl(0.07, 0.07, 0.14, x, h * 0.2, z, 0x2b2b2b, 8, Math.PI / 2);
    if (opt.full) {
      for (let i = 0; i < 14; i++) g.box(rng.range(0.3, 0.9), rng.range(0.1, 0.4), rng.range(0.2, 0.7), rng.range(-w * 0.32, w * 0.32), h / 2 - 0.05, rng.range(-d * 0.35, d * 0.35), rng.pick([0x8a7660, 0x6b6f73, 0xb08a5a, 0x3c3c3c, 0xc9c4b5]), rng.range(0, 3));
    }
  },
  scaffold(g, { w, h, d }) {
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      g.cyl(0.024, 0.024, w, 0, -h / 2 + 0.1 + j * ((h - 0.2) / 2), -d / 2 + 0.1 + i * ((d - 0.2) / 3), GALV, 6, 0, Math.PI / 2);
    }
    for (const x of [-w / 3, w / 3]) g.box(0.05, h, d, x, 0, 0, 0xd33b2c);
  },
  boards(g, { w, h, d }) {
    const layers = 6;
    for (let l = 0; l < layers; l++) for (let b = 0; b < 5; b++) {
      g.box(w, h / layers - 0.01, d / 5 - 0.01, 0, -h / 2 + (l + 0.5) * (h / layers), -d / 2 + (b + 0.5) * (d / 5), l % 2 ? 0xc9a36a : 0xd4b07a);
    }
    for (const x of [-w / 2 + 0.05, w / 2 - 0.05]) g.box(0.06, h + 0.01, d + 0.01, x, 0, 0, GALV);
  },
  glass(g, { w, h, d }) {
    // A-frame stillage with panes on both sides
    g.box(w, 0.12, d, 0, -h / 2 + 0.06, 0, 0xb3322a);
    for (const x of [-w / 2 + 0.1, w / 2 - 0.1]) {
      g.barXYZ(x, -h / 2 + 0.1, -d / 2 + 0.1, x, h / 2 - 0.05, 0, 0.08, 0xb3322a);
      g.barXYZ(x, -h / 2 + 0.1, d / 2 - 0.1, x, h / 2 - 0.05, 0, 0.08, 0xb3322a);
    }
    g.box(w, 0.08, 0.1, 0, h / 2 - 0.05, 0, 0xb3322a);
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
      g.box(w - 0.3, h - 0.25, 0.02, 0, 0.05, s * (0.18 + i * 0.07), 0x9cc6d3, s * 0.18);
    }
  },
  windows(g, { w, h, d }) {
    g.box(w, 0.12, d, 0, -h / 2 + 0.06, 0, WOOD_D);
    for (let i = 0; i < 6; i++) {
      const z = -d / 2 + 0.15 + (i * (d - 0.3)) / 5;
      g.box(w - 0.2, h - 0.2, 0.08, 0, 0.04, z, 0xf2f2ee);
      g.box(w - 0.4, h - 0.45, 0.085, 0, 0.04, z, 0x88aebe);
    }
    for (const x of [-w / 2 + 0.05, w / 2 - 0.05]) g.box(0.06, h, d, x, 0, 0, 0xb3322a);
  },
  curtainWall(g, { w, h, d }) {
    g.box(w, h, 0.12, 0, 0, 0, 0x8fb8c8);
    for (const x of [-w / 2 + 0.04, 0, w / 2 - 0.04]) g.box(0.08, h, d, x, 0, 0, 0xa7adb2);
    for (const y of [-h / 2 + 0.04, -h / 2 + h * 0.22, h / 2 - 0.04]) g.box(w, 0.08, d, 0, y, 0, 0xa7adb2);
    g.box(w - 0.1, h * 0.2, 0.13, 0, -h / 2 + h * 0.11, 0, 0x2f3a44);
    for (const x of [-w * 0.3, w * 0.3]) g.box(0.06, 0.12, 0.06, x, h / 2 + 0.06, 0, 0x55595e);
  },
  hvac(g, { w, h, d }) {
    g.box(w, 0.18, d, 0, -h / 2 + 0.09, 0, 0x3b3f44);
    g.box(w - 0.06, h - 0.2, d - 0.06, 0, 0.1, 0, 0xc9ced2);
    for (let i = 0; i < 3; i++) g.cyl(0.42, 0.42, 0.08, -w / 3 + (i * w) / 3, h / 2 - 0.02, 0, 0x2b2e32, 14);
    for (let i = 0; i < 3; i++) g.box(0.03, 0.01, 0.8, -w / 3 + (i * w) / 3, h / 2 + 0.03, 0, 0x8f949a);
    for (let i = 0; i < 6; i++) g.box(0.02, h * 0.7, d - 0.02, -w / 2 + 0.3 + i * 0.25, 0.05, 0, 0xa9aeb2);
    g.box(0.8, 0.8, 0.02, w / 2 - 0.6, 0.0, d / 2 - 0.02, 0x8f949a);
  },
  generator(g, { w, h, d }, rng, opt) {
    const col = opt.color || 0x2f6db5;
    g.box(w, 0.15, d, 0, -h / 2 + 0.075, 0, 0x2b2b2b);
    g.box(w - 0.05, h - 0.2, d - 0.05, 0, 0.05, 0, col);
    for (let i = 0; i < 8; i++) g.box(0.6, 0.025, 0.02, -w / 2 + 0.6, -h / 2 + 0.4 + i * 0.1, d / 2 - 0.02, 0x1c1c1c);
    g.cyl(0.06, 0.06, 0.35, w / 2 - 0.4, h / 2 + 0.12, -0.2, 0x3b3f44, 8);
    g.box(0.25, 0.25, 0.25, 0, h / 2 + 0.05, 0, 0x3b3f44);
    g.box(0.4, 0.3, 0.02, w * 0.1, 0.2, d / 2 - 0.02, 0xf2f2ee);
  },
  waterTank(g, { w, h }) {
    g.cyl(w / 2, w / 2, h, 0, 0, 0, 0x2f5f9e, 16);
    for (let i = 1; i < 5; i++) g.cyl(w / 2 + 0.02, w / 2 + 0.02, 0.05, 0, -h / 2 + (i * h) / 5, 0, 0x264f84, 16);
    g.cyl(0.3, 0.3, 0.1, 0, h / 2 + 0.05, 0, 0x1c1c1c, 10);
  },
  cabin(g, { w, h, d }, rng, opt) {
    const col = opt.color || 0x2f6db5;
    g.box(w, h - 0.15, d, 0, -0.05, 0, col);
    g.box(w + 0.06, 0.12, d + 0.06, 0, h / 2 - 0.06, 0, 0xe8e8e4);
    g.box(w + 0.04, 0.12, d + 0.04, 0, -h / 2 + 0.06, 0, 0x2b2b2b);
    for (let i = 0; i < 3; i++) g.box(1.0, 0.8, 0.03, -w / 2 + 1.1 + i * 1.6, 0.25, d / 2 + 0.01, 0x283846);
    g.box(0.9, 1.9, 0.03, w / 2 - 0.8, -0.25, d / 2 + 0.01, 0x8f949a);
    for (const x of [-w / 2, w / 2]) for (const z of [-d / 2, d / 2]) g.box(0.16, h, 0.16, x, 0, z, 0x2b2b2b);
  },
  container(g, { w, h, d }, rng, opt) {
    const col = opt.color || 0x2f6db5;
    g.box(w, h, d, 0, 0, 0, col);
    for (let x = -w / 2 + 0.2; x < w / 2; x += 0.3) {
      g.box(0.12, h - 0.25, 0.04, x, 0, d / 2 + 0.005, col === 0x2f6db5 ? 0x2a62a3 : 0x000000 + (col - 0x101010));
      g.box(0.12, h - 0.25, 0.04, x, 0, -d / 2 - 0.005, col === 0x2f6db5 ? 0x2a62a3 : 0x000000 + (col - 0x101010));
    }
    for (const x of [-w / 2, w / 2]) for (const y of [-h / 2, h / 2]) for (const z of [-d / 2, d / 2]) g.box(0.18, 0.12, 0.16, x, y, z, 0x2b2b2b);
    for (const z of [-0.6, 0.6]) g.box(0.04, h - 0.3, 0.04, w / 2 + 0.03, 0, z, 0x8f949a);
  },
  digger(g, { w, h, d }) {
    const Y = 0xf2b51c;
    for (const z of [-d / 2 + 0.17, d / 2 - 0.17]) {
      g.box(w * 0.75, 0.35, 0.32, -0.1, -h / 2 + 0.18, z, 0x1d1d1d);
      g.cyl(0.17, 0.17, 0.33, -0.1 - w * 0.37, -h / 2 + 0.18, z, 0x1d1d1d, 8, Math.PI / 2);
      g.cyl(0.17, 0.17, 0.33, -0.1 + w * 0.37, -h / 2 + 0.18, z, 0x1d1d1d, 8, Math.PI / 2);
    }
    g.box(w * 0.7, 0.12, d - 0.5, -0.1, -h / 2 + 0.3, 0, 0x3b3f44);
    g.cyl(0.4, 0.4, 0.15, -0.1, -h / 2 + 0.42, 0, 0x3b3f44, 12);
    g.box(1.4, 0.55, d - 0.1, -0.35, -h / 2 + 0.78, 0, Y);
    g.box(0.85, 1.0, 0.9, -0.3, -h / 2 + 1.55, -0.12, 0x2b2b2b);
    g.box(0.8, 0.9, 0.85, -0.28, -h / 2 + 1.55, -0.12, 0x6f8fa3);
    g.box(0.9, 0.05, 0.95, -0.3, -h / 2 + 2.06, -0.12, Y);
    // boom folded
    g.barXYZ(0.35, -h / 2 + 0.95, 0.3, 1.1, -h / 2 + 1.75, 0.3, 0.16, Y);
    g.barXYZ(1.1, -h / 2 + 1.75, 0.3, 1.2, -h / 2 + 0.6, 0.3, 0.13, Y);
    g.box(0.45, 0.4, 0.45, 1.15, -h / 2 + 0.42, 0.3, 0x3b3f44);
    g.box(0.25, 0.1, d - 0.2, w / 2 - 0.15, -h / 2 + 0.2, 0, Y);
  },
  mastSection(g, { w, h, d }, rng, opt) {
    const col = opt.color || 0xf2b51c;
    const a = w / 2 - 0.08;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.barXYZ(sx * a, -h / 2, sz * a, sx * a, h / 2, sz * a, 0.16, col);
    for (const [ax, az, bx, bz] of [[-a, a, a, a], [a, a, a, -a], [a, -a, -a, -a], [-a, -a, -a, a]]) {
      g.barXYZ(ax, -h / 2 + 0.3, az, bx, -h / 2 + 0.3, bz, 0.08, col);
      g.barXYZ(ax, -h / 2 + 0.3, az, bx, 0, bz, 0.075, col);
      g.barXYZ(bx, 0, bz, ax, h / 2 - 0.1, az, 0.075, col);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.box(0.26, 0.22, 0.26, sx * a, -h / 2 + 0.11, sz * a, 0x3b3f44);
  },
  toilet(g, { w, h, d }) {
    g.box(w, h - 0.12, d, 0, -0.06, 0, 0x2f6db5);
    g.box(w + 0.06, 0.12, d + 0.06, 0, h / 2 - 0.06, 0, 0xe8e8e4);
    g.box(0.7, 1.8, 0.03, 0, -0.15, d / 2 + 0.01, 0x285c9a);
    g.box(0.12, 0.06, 0.04, 0.22, 0.0, d / 2 + 0.03, 0xd33b2c);
    g.box(0.15, 0.06, 0.3, 0, h / 2 + 0.03, 0, 0x8f949a);
  },
  timber(g, { w, h, d }) {
    const rows = 6, cols = 6;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      g.box(w, h / rows - 0.012, d / cols - 0.012, 0, -h / 2 + (r + 0.5) * (h / rows), -d / 2 + (c + 0.5) * (d / cols), (r + c) % 3 ? 0xd9b27c : 0xcfa56d);
    }
    for (const x of [-w / 3, 0, w / 3]) g.box(0.04, h + 0.01, d + 0.01, x, 0, 0, 0x2a2a2a);
    g.box(0.01, h * 0.9, d * 0.9, w / 2 + 0.001, 0, 0, 0x2f8f4e);
  },
  plasterboard(g, { w, h, d }) {
    for (const x of [-w / 3, w / 3]) g.box(0.12, 0.1, d, x, -h / 2 + 0.05, 0, WOOD_D);
    g.box(w, h - 0.12, d, 0, 0.06, 0, 0xeae7df);
    for (let i = 1; i < 10; i++) g.box(w + 0.005, 0.008, d + 0.005, 0, -h / 2 + 0.12 + (i * (h - 0.12)) / 10, 0, 0xc9c4b8);
    g.box(w + 0.01, 0.06, d + 0.01, 0, h / 2 - 0.1, 0, 0xd8432f);
  },
  roofTiles(g, { w, h, d }) {
    pallet(g, w, d, -h / 2);
    const top = h - 0.14;
    for (let r = 0; r < 4; r++) g.box(w / 4 - 0.02, top, d - 0.05, -w / 2 + (r + 0.5) * (w / 4), -h / 2 + 0.14 + top / 2, 0, r % 2 ? 0x8a4532 : 0x7a3b2e);
    strapBands(g, w - 0.02, top, d - 0.02, 2, 0x1f1f1f, 'z');
  },
  trusses(g, { w, h, d }) {
    const n = 6;
    for (let i = 0; i < n; i++) {
      const z = -d / 2 + 0.05 + (i * (d - 0.1)) / (n - 1);
      g.barXYZ(-w / 2, -h / 2 + 0.05, z, w / 2, -h / 2 + 0.05, z, 0.07, 0xd9b27c, 0.04);
      g.barXYZ(-w / 2, -h / 2 + 0.05, z, 0, h / 2, z, 0.07, 0xd9b27c, 0.04);
      g.barXYZ(0, h / 2, z, w / 2, -h / 2 + 0.05, z, 0.07, 0xd9b27c, 0.04);
      g.barXYZ(-w / 4, -h / 2 + 0.05, z, -w / 8, h / 4, z, 0.05, 0xcfa56d, 0.04);
      g.barXYZ(w / 4, -h / 2 + 0.05, z, w / 8, h / 4, z, 0.05, 0xcfa56d, 0.04);
      g.barXYZ(0, -h / 2 + 0.05, z, 0, h / 2, z, 0.05, 0xcfa56d, 0.04);
    }
  },
  pipes(g, { w, h, d }, rng, opt) {
    const col = opt.color || 0xd9692a;
    const r = Math.min(h, d) / 4.2;
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) g.cyl(r, r, w, 0, -h / 2 + r + 0.05 + j * 2.05 * r, -d / 2 + r + 0.05 + i * 2.05 * r, col, 10, 0, Math.PI / 2);
    for (const x of [-w / 3, w / 3]) g.box(0.05, h, d, x, 0, 0, 0x2a2a2a);
  },
  liftMotor(g, { w, h, d }) {
    g.box(w, 0.15, d, 0, -h / 2 + 0.075, 0, 0x2b2b2b);
    g.cyl(0.4, 0.4, 0.6, -0.35, 0.0, 0, 0x3f7f5f, 14, 0, Math.PI / 2);
    g.cyl(0.32, 0.32, 0.8, 0.45, -0.05, 0, 0x5d6268, 14, 0, Math.PI / 2);
    g.box(0.5, 0.8, 0.7, 0.05, 0, 0, 0x3f7f5f);
    g.box(0.15, 0.15, 0.15, 0, h / 2 - 0.1, 0, 0x8f949a);
  },
  steelStair(g, { w, h, d }) {
    for (const z of [-d / 2 + 0.05, d / 2 - 0.05]) g.barXYZ(-w / 2, -h / 2, z, w / 2, h / 2, z, 0.25, 0x6f7a84, 0.06);
    for (let i = 1; i < 13; i++) {
      const t = i / 13;
      g.box(0.28, 0.04, d - 0.1, -w / 2 + t * w, -h / 2 + t * h, 0, 0x8f979e);
    }
  },
  balcony(g, { w, h, d }) {
    g.box(w, 0.2, d, 0, -h / 2 + 0.1, 0, CONC);
    g.box(w, h - 0.2, 0.12, 0, 0.1, d / 2 - 0.06, 0xc8c6bf);
    for (let i = -4; i <= 4; i++) g.box(0.025, 0.5, 0.025, (i * w) / 9, -h / 2 + 0.02, -d / 2 + 0.2, RUST);
  },
};

BUILD.rebarShort = BUILD.rebar;

// ---------------------------------------------------------------- catalogue
// rig: kind chain/web/wire/none; legs = attach points (fractions of dims at top) ; legLen
export const LOAD_TYPES = {
  blocks:      { name: 'Pallet of blocks', dims: [1.2, 1.05, 1.0], mass: [1250, 1500], rig: 'forks', cat: 'masonry' },
  bricks:      { name: 'Pallet of bricks', dims: [1.0, 1.0, 1.0], mass: [1100, 1300], rig: 'forks', cat: 'masonry' },
  cement:      { name: 'Cement bags', dims: [1.2, 1.1, 1.0], mass: [1400, 1550], rig: 'forks', cat: 'masonry' },
  bigbag:      { name: 'Bulk bag of sand', dims: [1.0, 1.15, 1.0], mass: [900, 1050], rig: { kind: 'web', color: 0xeeeeea, legs: 'corners', legLen: 1.0, inset: 0.4 }, cat: 'masonry' },
  rebar:       { name: 'Rebar bundle (12 m)', dims: [12, 0.42, 0.5], mass: [1700, 2400], rig: { kind: 'chain', legs: [[-0.25, 0], [0.25, 0]], legLen: 4.4 }, cat: 'rebar', yaw: 2.2 },
  rebarShort:  { name: 'Rebar bundle (6 m)', dims: [6, 0.4, 0.45], mass: [900, 1300], rig: { kind: 'chain', legs: [[-0.25, 0], [0.25, 0]], legLen: 2.6 }, cat: 'rebar', yaw: 1.6 },
  cage:        { name: 'Column rebar cage', dims: [0.7, 4.2, 0.7], mass: [650, 900], rig: { kind: 'chain', legs: [[-0.45, -0.45], [0.45, 0.45]], legLen: 1.1 }, cat: 'rebar' },
  mesh:        { name: 'Mesh sheets', dims: [4.8, 0.36, 2.4], mass: [1000, 1300], rig: { kind: 'chain', legs: 'corners', legLen: 3.3 }, cat: 'rebar', wind: 1.4 },
  formPanels:  { name: 'Formwork panels', dims: [2.7, 0.95, 1.35], mass: [1000, 1250], rig: { kind: 'chain', legs: 'corners', legLen: 2.4 }, cat: 'formwork' },
  tableForm:   { name: 'Table form', dims: [4.2, 0.95, 2.6], mass: [1000, 1250], rig: { kind: 'chain', legs: 'corners', legLen: 3.2 }, cat: 'formwork', wind: 2.2, yaw: 1.5 },
  colForm:     { name: 'Column formwork', dims: [1.0, 3.6, 1.0], mass: [800, 1000], rig: { kind: 'chain', legs: [[-0.45, 0], [0.45, 0]], legLen: 1.2 }, cat: 'formwork' },
  ibeam:       { name: 'Steel beam', dims: [9, 0.45, 0.25], mass: [900, 1600], rig: { kind: 'chain', legs: [[-0.25, 0], [0.25, 0]], legLen: 3.6 }, cat: 'steel', yaw: 1.8 },
  steelBundle: { name: 'Steel sections bundle', dims: [6, 0.6, 0.9], mass: [1500, 2200], rig: { kind: 'chain', legs: [[-0.25, 0], [0.25, 0]], legLen: 2.6 }, cat: 'steel' },
  precastWall: { name: 'Precast wall panel', dims: [6, 3, 0.22], mass: [4200, 6200], rig: { kind: 'wire', legs: [[-0.3, 0], [0.3, 0]], legLen: 3.0 }, cat: 'precast', wind: 1.2, yaw: 1.6 },
  precastStair:{ name: 'Precast stair flight', dims: [3.6, 1.6, 1.3], mass: [2800, 3400], rig: { kind: 'chain', legs: 'corners', legLen: 2.6 }, cat: 'precast' },
  hollowcore:  { name: 'Hollow-core plank', dims: [8, 0.25, 1.2], mass: [2200, 2800], rig: { kind: 'wire', legs: [[-0.32, 0], [0.32, 0]], legLen: 3.4 }, cat: 'precast', yaw: 1.8 },
  balcony:     { name: 'Precast balcony', dims: [3.6, 0.6, 1.6], mass: [2200, 2700], rig: { kind: 'chain', legs: 'corners', legLen: 2.5 }, cat: 'precast' },
  skip:        { name: 'Concrete skip', dims: [1.6, 1.4, 1.6], mass: [450, 450], rig: 'bail', cat: 'concrete' },
  wasteSkip:   { name: 'Waste skip', dims: [3.6, 1.6, 1.8], mass: [900, 900], rig: { kind: 'chain', legs: [[-0.42, -0.55], [-0.42, 0.55], [0.42, -0.55], [0.42, 0.55]], legLen: 2.8, attachY: -0.3 }, cat: 'waste' },
  scaffold:    { name: 'Scaffold tubes', dims: [6.4, 0.5, 0.6], mass: [1100, 1400], rig: { kind: 'chain', legs: [[-0.25, 0], [0.25, 0]], legLen: 2.6 }, cat: 'scaffold' },
  boards:      { name: 'Scaffold boards', dims: [3.9, 0.8, 1.2], mass: [800, 1000], rig: { kind: 'web', color: 0x8e44ad, legs: [[-0.3, 0], [0.3, 0]], legLen: 2.0 }, cat: 'scaffold' },
  glass:       { name: 'Glass stillage', dims: [2.8, 2.2, 1.4], mass: [1200, 1600], rig: { kind: 'web', color: 0x2e9b4f, legs: [[-0.42, 0], [0.42, 0]], legLen: 2.2 }, cat: 'facade', fragile: true, wind: 1.3 },
  windows:     { name: 'Window frames crate', dims: [2.4, 1.6, 1.2], mass: [600, 850], rig: { kind: 'web', color: 0x8e44ad, legs: 'corners', legLen: 2.0 }, cat: 'facade', fragile: true },
  curtainWall: { name: 'Curtain wall unit', dims: [3.0, 4.0, 0.35], mass: [650, 900], rig: { kind: 'web', color: 0xf2c418, legs: [[-0.3, 0], [0.3, 0]], legLen: 1.6 }, cat: 'facade', fragile: true, wind: 1.6, yaw: 2.4 },
  hvac:        { name: 'Rooftop AHU', dims: [4.5, 2.2, 2.2], mass: [3200, 4200], rig: { kind: 'wire', legs: 'corners', legLen: 3.6 }, cat: 'mep' },
  generator:   { name: 'Generator', dims: [3.2, 1.8, 1.3], mass: [2200, 2800], rig: 'eye', cat: 'plant' },
  waterTank:   { name: 'Water tank', dims: [2.4, 2.6, 2.4], mass: [900, 1300], rig: { kind: 'chain', legs: 'corners', legLen: 2.2, inset: 0.65 }, cat: 'mep', wind: 1.1 },
  cabin:       { name: 'Site cabin', dims: [6.0, 2.6, 2.4], mass: [3000, 3800], rig: { kind: 'chain', legs: 'corners', legLen: 4.4 }, cat: 'plant', wind: 1.2 },
  container:   { name: 'Shipping container', dims: [6.06, 2.6, 2.44], mass: [2300, 4500], rig: { kind: 'chain', legs: 'corners', legLen: 4.6 }, cat: 'plant', wind: 1.2 },
  digger:      { name: 'Mini excavator', dims: [2.6, 2.4, 1.5], mass: [2600, 3000], rig: { kind: 'chain', legs: 'corners', legLen: 2.8, attachY: -0.9 }, cat: 'plant' },
  mastSection: { name: 'Crane mast section', dims: [2.0, 5.0, 2.0], mass: [2200, 2600], rig: { kind: 'chain', legs: 'corners', legLen: 2.6 }, cat: 'crane' },
  toilet:      { name: 'Portable toilet', dims: [1.2, 2.3, 1.2], mass: [110, 140], rig: 'eye', cat: 'plant', wind: 1.5, yaw: 2.5 },
  timber:      { name: 'Timber pack', dims: [4.8, 0.8, 1.1], mass: [1000, 1300], rig: { kind: 'web', color: 0x2e9b4f, legs: [[-0.3, 0], [0.3, 0]], legLen: 2.2 }, cat: 'timber' },
  plasterboard:{ name: 'Plasterboard pack', dims: [2.4, 0.85, 1.2], mass: [1300, 1600], rig: 'forks', cat: 'fitout' },
  roofTiles:   { name: 'Pallet of roof tiles', dims: [1.2, 1.0, 1.0], mass: [1000, 1200], rig: 'forks', cat: 'roof' },
  trusses:     { name: 'Roof trusses', dims: [9, 1.6, 0.8], mass: [700, 1000], rig: { kind: 'web', color: 0xf2c418, legs: [[-0.3, 0], [0.3, 0]], legLen: 3.6 }, cat: 'roof', wind: 1.5, yaw: 2.2 },
  pipes:       { name: 'Pipe bundle', dims: [6, 0.8, 0.8], mass: [700, 1100], rig: { kind: 'web', color: 0x8e44ad, legs: [[-0.25, 0], [0.25, 0]], legLen: 2.4 }, cat: 'mep' },
  liftMotor:   { name: 'Lift machine', dims: [1.8, 1.4, 1.2], mass: [1800, 2300], rig: { kind: 'chain', legs: 'corners', legLen: 1.8 }, cat: 'mep' },
  steelStair:  { name: 'Steel stair flight', dims: [4.0, 2.2, 1.2], mass: [1100, 1500], rig: { kind: 'chain', legs: [[-0.42, -0.4], [-0.42, 0.4], [0.42, -0.4], [0.42, 0.4]], legLen: 2.8, attachY: -0.5 }, cat: 'steel' },
};
for (const [id, t] of Object.entries(LOAD_TYPES)) t.id = id;

let NEXT_ID = 1;
const _tmp = new THREE.Vector3();
const _q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

function buildRig(def, dims, extraHeight = 0) {
  const { w, h, d } = dims;
  const r = def.rig;
  if (r === 'forks') {
    return { kind: 'none', legs: [], topLocal: V(0, h / 2 + 0.55, 0), sv: 0.32, frame: 'forks' };
  }
  if (r === 'bail') {
    return { kind: 'none', legs: [], topLocal: V(0, h / 2 - 0.1, 0), sv: 0.74 };
  }
  if (r === 'eye') {
    return { kind: 'none', legs: [], topLocal: V(0, h / 2, 0), sv: 0.26 };
  }
  const attachY = h / 2 + (r.attachY || 0);
  let legs = [];
  if (r.legs === 'corners') {
    const ins = r.inset ?? 0.9;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) legs.push(V(sx * (w / 2) * ins, attachY, sz * (d / 2) * ins));
  } else {
    legs = r.legs.map(([fx, fz]) => V(fx * w, attachY, fz * d));
  }
  let rho = 0;
  for (const l of legs) rho = Math.max(rho, Math.hypot(l.x, l.z));
  const legLen = Math.max(r.legLen, rho * 1.12 + 0.2);
  const sv = Math.sqrt(legLen * legLen - rho * rho);
  return { kind: r.kind, color: r.color || 0xffffff, legs, legLen, topLocal: V(0, attachY, 0), sv };
}

export class Load {
  constructor(typeId, opts = {}) {
    const def = LOAD_TYPES[typeId];
    if (!def) throw new Error('Unknown load type ' + typeId);
    this.def = def;
    this.typeId = typeId;
    this.id = NEXT_ID++;
    const rng = opts.rng || new RNG(this.id * 7919);
    this.rng = rng;
    const dims = opts.dims || (opts.style && opts.style.dims) || def.dims;
    this.dims = { w: dims[0], h: dims[1], d: dims[2] };
    this.mass = Math.round(opts.mass ?? rng.range(def.mass[0], def.mass[1]));
    this.emptyMass = this.mass;
    this.name = opts.name || def.name;
    this.center = new THREE.Vector3();
    this.yaw = 0;
    this.tiltQuat = new THREE.Quaternion();
    this.rig = buildRig(def, this.dims);
    this.rig.dcm = this.rig.topLocal.y + this.rig.sv;
    const area = Math.max(this.dims.w * this.dims.h, this.dims.d * this.dims.h) * 0.85;
    this.windArea = area * (def.wind || 1);
    this.cd = 1.2;
    this.yawSensitivity = def.yaw || 1;
    this.fragile = !!def.fragile;
    this.state = 'new';
    this.attached = false;
    this.collider = null;
    this.meta = {};
    this.opt = opts.style || {};
    // contents (concrete skip)
    if (typeId === 'skip') {
      this.capacity = opts.capacity || 0.75;
      this.volume = 0;
    }
    if (typeId === 'wasteSkip' && this.opt.full) this.mass += 1500;
    this.group = new THREE.Group();
    this.group.name = 'load-' + typeId;
    const g = new GeoBuilder();
    BUILD[typeId](g, this.dims, rng, this.opt);
    this.mesh = meshFrom(g);
    this.group.add(this.mesh);
    if (this.rig.frame === 'forks') {
      const f = new GeoBuilder();
      const { w, h, d } = this.dims;
      const px = -w / 2 - 0.12, topY = h / 2 + 0.55;
      f.box(0.12, 0.12, 0.5, px, -h / 2 + 0.3, 0, 0xf2c418);
      f.barXYZ(px, -h / 2 + 0.07, 0, px, topY, 0, 0.12, 0xf2c418);
      f.barXYZ(px, topY, 0, 0.05, topY, 0, 0.12, 0xf2c418);
      f.cyl(0.08, 0.08, 0.04, 0.05, topY + 0.1, 0, 0x2b2b2b, 10, Math.PI / 2);
      for (const z of [-0.28, 0.28]) f.box(w + 0.15, 0.05, 0.12, 0.0, -h / 2 + 0.07, z, 0x3b3f44);
      this.forks = meshFrom(f);
      this.forks.visible = false;
      this.group.add(this.forks);
    }
    if (typeId === 'skip') {
      const fill = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.04, 16), new THREE.MeshLambertMaterial({ color: 0x8b8880 }));
      fill.visible = false;
      this.fillMesh = fill;
      this.group.add(fill);
      this.setVolume(0);
    }
    this.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  }

  get topY() { return this.center.y + this.dims.h / 2; }
  get bottomY() { return this.center.y - this.dims.h / 2; }
  get footprint() { return Math.max(this.dims.w, this.dims.d); }

  setVolume(v) {
    if (this.typeId !== 'skip') return;
    this.volume = Math.max(0, Math.min(this.capacity, v));
    this.mass = this.emptyMass + Math.round(this.volume * 2400);
    const f = this.volume / this.capacity;
    if (this.fillMesh) {
      this.fillMesh.visible = f > 0.01;
      const yTop = this.dims.h / 2 - 0.05;
      const y = yTop - 0.95 + 0.95 * Math.sqrt(f) * 0.95;
      const r = 0.26 + (0.72 - 0.26) * ((y - (yTop - 0.95)) / 0.95);
      this.fillMesh.position.y = y;
      this.fillMesh.scale.set(r * 0.97, 1, r * 0.97);
    }
  }

  setAttachedVisual(on) {
    if (this.forks) this.forks.visible = on;
  }

  /** Place resting with bottom at y (x,z centre). */
  setPose(x, yBottom, z, yaw = 0) {
    this.center.set(x, yBottom + this.dims.h / 2, z);
    this.yaw = yaw;
    this.tiltQuat.setFromAxisAngle(UP, yaw);
    this.group.position.copy(this.center);
    this.group.quaternion.copy(this.tiltQuat);
  }

  topWorld(out) {
    _q.setFromAxisAngle(UP, this.yaw);
    return out.copy(this.rig.topLocal).applyQuaternion(_q).add(this.center);
  }

  halfExtents() {
    const cs = Math.abs(Math.cos(this.yaw)), sn = Math.abs(Math.sin(this.yaw));
    return { hx: (cs * this.dims.w + sn * this.dims.d) / 2, hy: this.dims.h / 2, hz: (sn * this.dims.w + cs * this.dims.d) / 2 };
  }

  placeInWorld(world) {
    this.tiltQuat.setFromAxisAngle(UP, this.yaw);
    this.group.position.copy(this.center);
    this.group.quaternion.copy(this.tiltQuat);
    const { hx, hy, hz } = this.halfExtents();
    const c = this.center;
    if (this.collider) world.remove(this.collider);
    this.collider = world.addBox(c.x - hx, c.y - hy, c.z - hz, c.x + hx, c.y + hy, c.z + hz, 'load', this);
  }

  liftFromWorld(world) {
    if (this.collider) { world.remove(this.collider); this.collider = null; }
  }

  dispose(scene, world) {
    if (this.collider && world) world.remove(this.collider);
    this.collider = null;
    if (this.group.parent) this.group.parent.remove(this.group);
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
}

/** Pick a load type list by building stage. */
export const STAGE_LOADS = {
  columns: ['cage', 'cage', 'colForm', 'rebarShort', 'formPanels'],
  deck: ['tableForm', 'rebar', 'mesh', 'formPanels', 'rebarShort'],
  steel: ['ibeam', 'steelBundle', 'ibeam'],
  precast: ['hollowcore', 'precastStair', 'balcony', 'precastWall'],
  facade: ['glass', 'windows', 'curtainWall', 'bricks', 'blocks'],
  facadeBrick: ['bricks', 'bricks', 'blocks', 'windows', 'cement', 'bigbag'],
  roof: ['hvac', 'waterTank', 'liftMotor', 'generator', 'roofTiles', 'trusses'],
  fitout: ['plasterboard', 'pipes', 'boards', 'timber', 'steelStair'],
  scaffold: ['scaffold', 'boards'],
  misc: ['toilet', 'cabin', 'container', 'digger', 'generator', 'wasteSkip'],
};
