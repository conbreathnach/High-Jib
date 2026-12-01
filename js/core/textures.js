// Procedural canvas textures (no image assets needed).
import * as THREE from 'three';
import { RNG } from './rng.js';

let maxAniso = 4;
export function setMaxAnisotropy(a) { maxAniso = Math.min(8, a || 1); }

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function toTex(c, { repeat = true, srgb = true, aniso = true, mip = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (aniso) t.anisotropy = maxAniso;
  if (!mip) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
  t.needsUpdate = true;
  return t;
}

function speckle(ctx, w, h, n, colors, rng, size = [1, 3], alpha = [0.15, 0.5]) {
  for (let i = 0; i < n; i++) {
    ctx.globalAlpha = rng.range(alpha[0], alpha[1]);
    ctx.fillStyle = rng.pick(colors);
    const s = rng.range(size[0], size[1]);
    ctx.fillRect(rng.range(0, w), rng.range(0, h), s, s);
  }
  ctx.globalAlpha = 1;
}

const cache = new Map();
function cached(key, fn) {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
}

// ---------------------------------------------------------------- facades
// Texture covers COLS bays x ROWS floors. UVs are computed so 1 texture = COLS*bayWidth metres wide.
export const FACADE_COLS = 4;
export const FACADE_ROWS = 4;

const FACADE_STYLES = {
  glass: { wall: '#3b4a57', frame: '#c9d2d9', glassTop: '#9fc1dc', glassBot: '#4d6c87' },
  glassDark: { wall: '#1f262d', frame: '#5d6770', glassTop: '#6f8ea8', glassBot: '#27394a' },
  glassGreen: { wall: '#2c3d3a', frame: '#b8c4c0', glassTop: '#a7d0c9', glassBot: '#3e6660' },
  brick: { wall: '#8d4b36', mortar: '#b9a493', frame: '#f2f0ea', glassTop: '#7b98ae', glassBot: '#2c3b48' },
  brickYellow: { wall: '#b99661', mortar: '#d9ccb0', frame: '#2b2b2b', glassTop: '#7b98ae', glassBot: '#2c3b48' },
  render: { wall: '#e9e4d8', frame: '#3a3f44', glassTop: '#86a3ba', glassBot: '#2d3d4b' },
  precast: { wall: '#b9b7b0', joint: '#8f8d86', frame: '#4a4f54', glassTop: '#86a3ba', glassBot: '#2d3d4b' },
  cladding: { wall: '#5d6770', alt: '#7a858f', frame: '#22272c', glassTop: '#8fb0c8', glassBot: '#31475a' },
  terracotta: { wall: '#b5643e', alt: '#c97a51', frame: '#2a2a2a', glassTop: '#8fb0c8', glassBot: '#31475a' },
  stone: { wall: '#cdbf9f', joint: '#a99c7e', frame: '#5b4a3a', glassTop: '#8aa1b2', glassBot: '#2f3c47' },
  oldbrick: { wall: '#6e3d2e', mortar: '#9b8573', frame: '#e8e4da', glassTop: '#6e8698', glassBot: '#222c35' },
};
export const FACADE_STYLE_NAMES = Object.keys(FACADE_STYLES);

function drawBrick(ctx, x, y, w, h, base, mortar, rng) {
  ctx.fillStyle = mortar;
  ctx.fillRect(x, y, w, h);
  const bh = 5, bw = 14;
  for (let row = 0, yy = y; yy < y + h; row++, yy += bh) {
    const off = row % 2 ? bw / 2 : 0;
    for (let xx = x - off; xx < x + w; xx += bw) {
      const shade = rng.range(-14, 14);
      ctx.fillStyle = shadeHex(base, shade);
      ctx.fillRect(Math.max(x, xx + 1), yy + 1, Math.min(bw - 1.5, x + w - xx - 1), bh - 1.2);
    }
  }
}

export function shadeHex(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) + amt, g = ((n >> 8) & 255) + amt, b = (n & 255) + amt;
  r = Math.max(0, Math.min(255, r)); g = Math.max(0, Math.min(255, g)); b = Math.max(0, Math.min(255, b));
  return 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')';
}

function glassGrad(ctx, x, y, w, h, top, bot) {
  const g = ctx.createLinearGradient(x, y, x + w * 0.3, y + h);
  g.addColorStop(0, top);
  g.addColorStop(1, bot);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  // reflection streak
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(x + w * 0.15, y + h);
  ctx.lineTo(x + w * 0.45, y);
  ctx.lineTo(x + w * 0.6, y);
  ctx.lineTo(x + w * 0.3, y + h);
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** Returns {map, emissive} textures for a facade style. litFraction = share of lit windows at night. */
export function facadeTextures(style, litFraction = 0.35, seed = 7) {
  return cached('facade:' + style + ':' + litFraction + ':' + seed, () => {
    const S = FACADE_STYLES[style] || FACADE_STYLES.glass;
    const bw = 128, bh = 128;
    const W = bw * FACADE_COLS, H = bh * FACADE_ROWS;
    const [c, ctx] = canvas(W, H);
    const [ce, cte] = canvas(W, H);
    cte.fillStyle = '#000';
    cte.fillRect(0, 0, W, H);
    const rng = new RNG(seed + style.length * 31);
    for (let row = 0; row < FACADE_ROWS; row++) {
      for (let col = 0; col < FACADE_COLS; col++) {
        const x = col * bw, y = row * bh;
        let win; // window rect in this bay
        if (style.startsWith('glass')) {
          ctx.fillStyle = S.wall;
          ctx.fillRect(x, y, bw, bh);
          const sp = Math.round(bh * 0.2);
          win = [x + 3, y + 3, bw - 6, bh - sp - 6];
          glassGrad(ctx, win[0], win[1], win[2], win[3], S.glassTop, S.glassBot);
          ctx.fillStyle = S.frame;
          ctx.fillRect(x, y, 4, bh);
          ctx.fillRect(x + bw / 2 - 1, y, 2, bh - sp);
          ctx.fillRect(x, y + bh - sp - 3, bw, 3);
          ctx.fillStyle = shadeHex(S.wall, -10);
          ctx.fillRect(x, y + bh - sp, bw, sp);
        } else if (style === 'brick' || style === 'brickYellow' || style === 'oldbrick') {
          drawBrick(ctx, x, y, bw, bh, S.wall, S.mortar, rng);
          win = [x + 30, y + 26, 68, 70];
          ctx.fillStyle = S.frame;
          ctx.fillRect(win[0] - 5, win[1] - 5, win[2] + 10, win[3] + 10);
          glassGrad(ctx, win[0], win[1], win[2], win[3], S.glassTop, S.glassBot);
          ctx.fillStyle = S.frame;
          ctx.fillRect(win[0] + win[2] / 2 - 2, win[1], 4, win[3]);
          ctx.fillRect(win[0], win[1] + win[3] * 0.35, win[2], 3);
          ctx.fillStyle = '#d8d2c4';
          ctx.fillRect(win[0] - 8, win[1] + win[3] + 5, win[2] + 16, 6);
          ctx.fillStyle = shadeHex(S.wall, -25);
          ctx.fillRect(x, y + bh - 6, bw, 6);
        } else if (style === 'render') {
          ctx.fillStyle = S.wall;
          ctx.fillRect(x, y, bw, bh);
          speckle(ctx, bw, bh, 0, ['#000'], rng);
          win = [x + 22, y + 18, 84, 86];
          ctx.fillStyle = S.frame;
          ctx.fillRect(win[0] - 4, win[1] - 4, win[2] + 8, win[3] + 8);
          glassGrad(ctx, win[0], win[1], win[2], win[3], S.glassTop, S.glassBot);
          ctx.fillStyle = S.frame;
          ctx.fillRect(win[0] + win[2] * 0.6, win[1], 3, win[3]);
          ctx.fillStyle = '#cfc9bb';
          ctx.fillRect(x, y + bh - 8, bw, 8);
        } else if (style === 'precast' || style === 'stone') {
          ctx.fillStyle = S.wall;
          ctx.fillRect(x, y, bw, bh);
          ctx.fillStyle = S.joint;
          ctx.fillRect(x, y + bh - 2, bw, 2);
          ctx.fillRect(x + bw - 2, y, 2, bh);
          win = [x + 10, y + 30, bw - 20, 58];
          ctx.fillStyle = S.frame;
          ctx.fillRect(win[0] - 3, win[1] - 3, win[2] + 6, win[3] + 6);
          glassGrad(ctx, win[0], win[1], win[2], win[3], S.glassTop, S.glassBot);
          ctx.fillStyle = S.frame;
          ctx.fillRect(win[0] + win[2] / 3, win[1], 3, win[3]);
          ctx.fillRect(win[0] + (2 * win[2]) / 3, win[1], 3, win[3]);
        } else {
          // cladding / terracotta panels with tall windows
          ctx.fillStyle = S.wall;
          ctx.fillRect(x, y, bw, bh);
          for (let k = 0; k < 4; k++) {
            ctx.fillStyle = rng.chance(0.5) ? S.alt : S.wall;
            ctx.fillRect(x + k * 32, y, 31, bh);
          }
          win = [x + 40, y + 12, 50, 100];
          ctx.fillStyle = S.frame;
          ctx.fillRect(win[0] - 4, win[1] - 4, win[2] + 8, win[3] + 8);
          glassGrad(ctx, win[0], win[1], win[2], win[3], S.glassTop, S.glassBot);
          ctx.fillStyle = 'rgba(0,0,0,0.25)';
          ctx.fillRect(x, y + bh - 4, bw, 4);
        }
        // night emissive window
        if (rng.chance(litFraction)) {
          const warm = rng.pick(['#ffd79a', '#ffe2b8', '#fff1d6', '#d9e6ff', '#ffc978']);
          cte.fillStyle = warm;
          cte.globalAlpha = rng.range(0.55, 1);
          cte.fillRect(win[0], win[1], win[2], win[3]);
          // blinds
          if (rng.chance(0.35)) {
            cte.globalAlpha = 0.55;
            cte.fillStyle = '#000';
            cte.fillRect(win[0], win[1], win[2], win[3] * rng.range(0.2, 0.7));
          }
          cte.globalAlpha = 1;
        } else if (rng.chance(0.25)) {
          cte.fillStyle = '#16181c';
          cte.fillRect(win[0], win[1], win[2], win[3]);
        }
      }
    }
    return { map: toTex(c), emissive: toTex(ce) };
  });
}

// ---------------------------------------------------------------- ground
export function groundTexture(kind = 'dirt', seed = 3) {
  return cached('ground:' + kind + ':' + seed, () => {
    const N = 256;
    const [c, ctx] = canvas(N, N);
    const rng = new RNG(seed);
    const pal = {
      dirt: ['#8a7660', '#7d6a55', '#94806a', '#6f5e4b', '#a08b73'],
      grass: ['#5f7f3e', '#56763a', '#6a8a45', '#4d6a33', '#738f4c'],
      concrete: ['#a9a8a3', '#9d9c97', '#b3b2ad', '#92918c'],
      gravel: ['#8f8a80', '#7f7a71', '#a29d93', '#6e6a62'],
      sidewalk: ['#b4b0a8', '#aaa69e', '#bebab2'],
      park: ['#5d8a3f', '#52803a', '#679347'],
    }[kind] || ['#888'];
    ctx.fillStyle = pal[0];
    ctx.fillRect(0, 0, N, N);
    // blotches
    for (let i = 0; i < 90; i++) {
      ctx.globalAlpha = rng.range(0.08, 0.25);
      ctx.fillStyle = rng.pick(pal);
      ctx.beginPath();
      const x = rng.range(0, N), y = rng.range(0, N), r = rng.range(8, 40);
      for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) {
        ctx.moveTo(x + dx + r, y + dy);
        ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    speckle(ctx, N, N, kind === 'gravel' ? 3500 : 1800, kind === 'grass' || kind === 'park' ? ['#3c5527', '#88a35b', '#2f4220'] : ['#3f372e', '#c9bda9', '#5a5046', '#ffffff'], rng, [1, 2.5], [0.12, 0.4]);
    if (kind === 'sidewalk' || kind === 'concrete') {
      ctx.strokeStyle = 'rgba(60,60,60,0.35)';
      ctx.lineWidth = 1.5;
      const step = kind === 'sidewalk' ? 64 : 128;
      for (let i = 0; i <= N; i += step) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, N); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(N, i); ctx.stroke();
      }
    }
    if (kind === 'dirt') {
      // tyre tracks
      ctx.strokeStyle = 'rgba(70,58,45,0.25)';
      ctx.lineWidth = 6;
      for (let i = 0; i < 3; i++) {
        const y = rng.range(0, N);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.bezierCurveTo(N * 0.3, y + rng.range(-40, 40), N * 0.7, y + rng.range(-40, 40), N, y); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, y + 14); ctx.bezierCurveTo(N * 0.3, y + 14 + rng.range(-40, 40), N * 0.7, y + 14 + rng.range(-40, 40), N, y + 14); ctx.stroke();
      }
    }
    return toTex(c);
  });
}

// ---------------------------------------------------------------- roads
/** Asphalt with markings. u spans road width, v along length (1 tile = 12 m). */
export function roadTexture() {
  return cached('road', () => {
    const W = 256, H = 256;
    const [c, ctx] = canvas(W, H);
    const rng = new RNG(11);
    ctx.fillStyle = '#3d3f42';
    ctx.fillRect(0, 0, W, H);
    speckle(ctx, W, H, 3000, ['#2a2c2e', '#55575a', '#6b6d70'], rng, [1, 2], [0.2, 0.5]);
    // patches
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = rng.chance(0.5) ? 'rgba(25,25,27,0.35)' : 'rgba(90,90,92,0.18)';
      ctx.fillRect(rng.range(0, W), rng.range(0, H), rng.range(10, 50), rng.range(10, 60));
    }
    // edge lines
    ctx.fillStyle = '#e8e6df';
    ctx.fillRect(10, 0, 4, H);
    ctx.fillRect(W - 14, 0, 4, H);
    // centre dashes
    ctx.fillStyle = '#efe9d6';
    for (let y = 0; y < H; y += 64) ctx.fillRect(W / 2 - 3, y + 8, 6, 36);
    return toTex(c);
  });
}

export function crossingTexture() {
  return cached('crossing', () => {
    const N = 128;
    const [c, ctx] = canvas(N, N);
    ctx.fillStyle = '#3d3f42';
    ctx.fillRect(0, 0, N, N);
    speckle(ctx, N, N, 800, ['#2a2c2e', '#55575a'], new RNG(5), [1, 2], [0.2, 0.5]);
    ctx.fillStyle = '#e8e6df';
    for (let x = 6; x < N; x += 18) ctx.fillRect(x, 0, 9, 22);
    for (let x = 6; x < N; x += 18) ctx.fillRect(x, N - 22, 9, 22);
    return toTex(c);
  });
}

// ---------------------------------------------------------------- signs / text
export function textTexture(lines, { w = 512, h = 128, bg = '#ffffff', fg = '#111111', font = 'bold 56px Arial', accent = null, border = null, align = 'center' } = {}) {
  const [c, ctx] = canvas(w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  if (accent) {
    ctx.fillStyle = accent;
    ctx.fillRect(0, h - h * 0.14, w, h * 0.14);
  }
  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = Math.max(4, h * 0.04);
    ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);
  }
  ctx.fillStyle = fg;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  const arr = Array.isArray(lines) ? lines : [lines];
  const lh = h / (arr.length + 0.4);
  arr.forEach((ln, i) => {
    if (typeof ln === 'object') {
      ctx.font = ln.font || font;
      ctx.fillStyle = ln.color || fg;
      ctx.fillText(ln.text, align === 'center' ? w / 2 : 20, lh * (i + 0.7), w - 24);
    } else {
      ctx.font = font;
      ctx.fillStyle = fg;
      ctx.fillText(ln, align === 'center' ? w / 2 : 20, lh * (i + 0.7), w - 24);
    }
  });
  return toTex(c, { repeat: false });
}

/** Soft white dot for snowflakes. */
export function flakeTexture() {
  return cached('flake', () => {
    const N = 32;
    const [c, ctx] = canvas(N, N);
    const g = ctx.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.85)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, N, N);
    return toTex(c, { repeat: false, aniso: false });
  });
}

export function glowTexture() {
  return cached('glow', () => {
    const N = 64;
    const [c, ctx] = canvas(N, N);
    const g = ctx.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.2, 'rgba(255,255,255,0.8)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.18)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, N, N);
    return toTex(c, { repeat: false, aniso: false });
  });
}

export function softCircleTexture() {
  return cached('softcircle', () => {
    const N = 64;
    const [c, ctx] = canvas(N, N);
    const g = ctx.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.75)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, N, N);
    return toTex(c, { repeat: false, srgb: false, aniso: false });
  });
}

/** Rebar mesh pattern (transparent) for slabs awaiting concrete. */
export function rebarTexture() {
  return cached('rebar', () => {
    const N = 128;
    const [c, ctx] = canvas(N, N);
    ctx.clearRect(0, 0, N, N);
    ctx.strokeStyle = '#7a3f22';
    ctx.lineWidth = 3;
    for (let i = 4; i < N; i += 16) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, N); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(N, i); ctx.stroke();
    }
    ctx.fillStyle = '#9b5a34';
    for (let i = 4; i < N; i += 16) for (let j = 4; j < N; j += 16) ctx.fillRect(i - 2, j - 2, 4, 4);
    return toTex(c, { srgb: true });
  });
}

/** Mesh netting / perforated screens. */
export function meshScreenTexture(color = '#f2c418') {
  return cached('meshscreen:' + color, () => {
    const N = 64;
    const [c, ctx] = canvas(N, N);
    ctx.clearRect(0, 0, N, N);
    ctx.fillStyle = color;
    for (let y = 0; y < N; y += 4) for (let x = (y / 4) % 2 ? 2 : 0; x < N; x += 4) ctx.fillRect(x, y, 2, 2);
    ctx.fillRect(0, 0, N, 3);
    ctx.fillRect(0, 0, 3, N);
    return toTex(c);
  });
}

/** Raindrops on glass (alpha texture). */
export function rainGlassTexture(seed = 1) {
  return cached('rainglass:' + seed, () => {
    const N = 512;
    const [c, ctx] = canvas(N, N);
    const rng = new RNG(seed);
    ctx.clearRect(0, 0, N, N);
    for (let i = 0; i < 420; i++) {
      const x = rng.range(0, N), y = rng.range(0, N), r = rng.range(1.2, 4.5);
      const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.85)');
      g.addColorStop(0.6, 'rgba(200,215,230,0.35)');
      g.addColorStop(1, 'rgba(120,140,160,0.05)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * rng.range(1, 1.5), 0, 0, Math.PI * 2);
      ctx.fill();
      if (rng.chance(0.08)) {
        ctx.strokeStyle = 'rgba(220,230,240,0.25)';
        ctx.lineWidth = r * 0.6;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + rng.range(-3, 3), y + rng.range(12, 40)); ctx.stroke();
      }
    }
    return toTex(c, { srgb: true, aniso: false });
  });
}

/** Dirt / smudge on cab glass. */
/** Cab glazing in one layer: faint blue-grey tint with road dust towards the bottom and speckles. */
export function dirtGlassTexture() {
  return cached('dirtglass', () => {
    const N = 256;
    const [c, ctx] = canvas(N, N);
    const rng = new RNG(99);
    ctx.clearRect(0, 0, N, N);
    ctx.fillStyle = 'rgba(196,219,230,0.07)';
    ctx.fillRect(0, 0, N, N);
    for (let i = 0; i < 40; i++) {
      const x = rng.range(0, N), y = rng.range(N * 0.4, N), r = rng.range(10, 50);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(120,110,90,0.045)');
      g.addColorStop(1, 'rgba(120,110,90,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    speckle(ctx, N, N, 300, ['#a09880', '#ffffff'], rng, [1, 2], [0.02, 0.07]);
    return toTex(c, { aniso: false });
  });
}

/** Stripes for hazard tape etc. */
export function hazardTexture() {
  return cached('hazard', () => {
    const N = 64;
    const [c, ctx] = canvas(N, N);
    ctx.fillStyle = '#f5c400';
    ctx.fillRect(0, 0, N, N);
    ctx.fillStyle = '#151515';
    for (let i = -N; i < N * 2; i += 22) {
      ctx.beginPath();
      ctx.moveTo(i, 0); ctx.lineTo(i + 11, 0); ctx.lineTo(i + 11 - N, N); ctx.lineTo(i - N, N);
      ctx.fill();
    }
    return toTex(c);
  });
}

/** Wood planks texture (hoarding, pallets). */
export function hoardingTexture(color = '#2e6b45', label = '') {
  return cached('hoard:' + color + label, () => {
    const W = 512, H = 128;
    const [c, ctx] = canvas(W, H);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    for (let x = 0; x < W; x += 64) ctx.fillRect(x, 0, 2, H);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(0, 0, W, 6);
    if (label) {
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 34px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, W / 2, H / 2);
    }
    return toTex(c);
  });
}

/** Skyline silhouette strip for the far horizon. */
export function skylineTexture(seed = 1) {
  return cached('skyline:' + seed, () => {
    const W = 1024, H = 128;
    const [c, ctx] = canvas(W, H);
    const rng = new RNG(seed);
    ctx.clearRect(0, 0, W, H);
    for (let layer = 0; layer < 2; layer++) {
      ctx.fillStyle = layer === 0 ? 'rgba(120,135,150,0.55)' : 'rgba(95,108,122,0.8)';
      let x = 0;
      while (x < W) {
        const w = rng.range(8, 40), h = rng.range(10, layer === 0 ? 110 : 70);
        ctx.fillRect(x, H - h, w, h);
        if (rng.chance(0.15)) ctx.fillRect(x + w / 2 - 1, H - h - rng.range(5, 18), 2, 18);
        x += w + rng.range(0, 6);
      }
    }
    return toTex(c, { repeat: true, aniso: false });
  });
}

/** Cloud puff sprite. */
export function cloudTexture() {
  return cached('cloud', () => {
    const N = 128;
    const [c, ctx] = canvas(N, N);
    const rng = new RNG(4);
    for (let i = 0; i < 18; i++) {
      const x = rng.range(25, N - 25), y = rng.range(40, N - 30), r = rng.range(14, 30);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    return toTex(c, { repeat: false, aniso: false });
  });
}

/** A live canvas texture helper (for in-cab LMI screen etc). */
export function liveCanvas(w, h) {
  const [c, ctx] = canvas(w, h);
  const tex = toTex(c, { repeat: false, aniso: false, mip: false });
  return { canvas: c, ctx, tex };
}
