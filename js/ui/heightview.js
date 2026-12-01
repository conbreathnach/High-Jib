// Side elevation for the Site menu: the crane against the buildings it has to clear.
import { jibYAt, hookMaxAt, HEIGHT } from '../crane/height.js';

export function drawHeightView(cv, g, hp) {
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  const c = g.crane, M = c.model;
  ctx.clearRect(0, 0, W, H);
  const grd = ctx.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, '#1b2c40'); grd.addColorStop(1, '#2a3a4c');
  ctx.fillStyle = grd; ctx.fillRect(0, 0, W, H);
  const nShow = Math.max(hp.n, hp.target);
  const yMax = Math.max(jibYAt(M, nShow) + M.jibH + 6, hp.needs.top + 8, 30);
  const xMin = -(M.counterJib + 6), xMax = M.jib + 5;
  const kk = cv.width / Math.max(240, cv.clientWidth || cv.width);
  const padL = Math.round(34 * kk), padR = 14, padT = Math.round(10 * kk), gy = H - Math.round(14 * kk);
  const s = Math.min((W - padL - padR) / (xMax - xMin), (gy - padT) / yMax);
  const ox = padL + ((W - padL - padR) - (xMax - xMin) * s) / 2 - xMin * s;
  const X = (x) => ox + x * s, Y = (y) => gy - y * s;
  // keep labels readable whatever size the canvas is shown at (tiny on a phone in portrait)
  const k = cv.width / Math.max(240, cv.clientWidth || cv.width);
  const font = `600 ${Math.round(11.5 * k)}px system-ui, sans-serif`;
  // height scale
  ctx.font = font;
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  const step = yMax > 150 ? 50 : yMax > 70 ? 20 : 10;
  for (let y = 0; y <= yMax; y += step) {
    ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL - 4, Y(y)); ctx.lineTo(W - padR, Y(y)); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.fillText(y + ' m', padL - 8, Y(y));
  }
  // neighbouring roofs under the jib's swing
  if (g.city && g.city.nearTop > 0) {
    ctx.fillStyle = 'rgba(150,160,175,0.18)';
    const x0 = Math.max(xMin, -M.counterJib - 4);
    ctx.fillRect(X(x0), Y(g.city.nearTop), X(xMax) - X(x0), Y(0) - Y(g.city.nearTop));
  }
  // buildings, by their distance from the crane (the jib swings over all of them)
  for (const b of g.site.buildings) {
    if (!b.started && !b.done) continue;
    const r = b.rect;
    const near = Math.hypot(Math.max(r.x0, -r.x1, 0), Math.max(r.z0, -r.z1, 0));
    const far = Math.max(Math.hypot(r.x0, r.z0), Math.hypot(r.x1, r.z0), Math.hypot(r.x0, r.z1), Math.hypot(r.x1, r.z1));
    const top = b.heightNow;
    ctx.fillStyle = b.done ? 'rgba(122,150,184,0.75)' : 'rgba(170,190,214,0.55)';
    ctx.fillRect(X(near), Y(top), (far - near) * s, Y(0) - Y(top));
    if (!b.done) {
      ctx.strokeStyle = '#ffb84a'; ctx.setLineDash([5 * k, 4 * k]); ctx.lineWidth = 1.5 * k;
      const wy = b.workY;
      ctx.beginPath(); ctx.moveTo(X(near), Y(wy)); ctx.lineTo(X(far), Y(wy)); ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  // ground
  ctx.fillStyle = '#4a4438'; ctx.fillRect(0, gy, W, H - gy);
  // crane
  const col = '#' + c.livery.main.toString(16).padStart(6, '0');
  const mw = Math.max(5, M.mastW * s);
  const drawCrane = (n, ghost) => {
    const top = jibYAt(M, n) - 4.4, jy = jibYAt(M, n);
    ctx.save();
    if (ghost) { ctx.setLineDash([6 * k, 5 * k]); ctx.strokeStyle = '#ffd34a'; ctx.lineWidth = 1.5 * k; }
    // mast
    if (ghost) ctx.strokeRect(X(0) - mw / 2, Y(top), mw, Y(0) - Y(top));
    else {
      ctx.fillStyle = col; ctx.fillRect(X(0) - mw / 2, Y(top), mw, Y(0) - Y(top));
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1;
      for (let i = 1; i < n; i++) { const y = Y(0.2 + i * M.sectionH); ctx.beginPath(); ctx.moveTo(X(0) - mw / 2, y); ctx.lineTo(X(0) + mw / 2, y); ctx.stroke(); }
      // climbing frame
      ctx.fillStyle = 'rgba(40,44,50,0.85)';
      const fh = Math.min(10.2, top);
      ctx.fillRect(X(0) - mw / 2 - 3, Y(top), mw + 6, (fh) * s);
    }
    // jib + counter-jib
    const jh = Math.max(3, M.jibH * s);
    if (ghost) {
      ctx.strokeRect(X(-M.counterJib), Y(jy) - jh, X(M.jib) - X(-M.counterJib), jh);
    } else {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(X(-1), Y(jy)); ctx.lineTo(X(M.jib), Y(jy)); ctx.lineTo(X(M.jib), Y(jy) - jh * 0.5); ctx.lineTo(X(-1), Y(jy) - jh);
      ctx.closePath(); ctx.fill();
      ctx.fillRect(X(-M.counterJib), Y(jy) - jh * 0.45, X(-1) - X(-M.counterJib), jh * 0.45);
      // counterweights + cab
      ctx.fillStyle = '#a29f98';
      ctx.fillRect(X(-M.counterJib), Y(jy - 2.2), 3.4 * s, 2.2 * s);
      ctx.fillStyle = '#e8edf0';
      ctx.fillRect(X(0.6), Y(top + 3), 2.4 * s, 2.6 * s);
    }
    ctx.restore();
  };
  if (hp.target > hp.n) drawCrane(hp.target, true);
  drawCrane(hp.n, false);
  if (hp.target < hp.n) drawCrane(hp.target, true);
  // hook reach and the work level
  const hm = hookMaxAt(M, hp.n);
  ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  ctx.strokeStyle = '#3fd27a'; ctx.setLineDash([3 * k, 4 * k]); ctx.lineWidth = 1.5 * k;
  ctx.beginPath(); ctx.moveTo(X(2), Y(hm)); ctx.lineTo(X(M.jib), Y(hm)); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#3fd27a'; ctx.fillText(`hook reach ${Math.round(hm)} m`, X(M.jib * 0.42), Y(hm) - 3);
  if (hp.needs.active) {
    ctx.fillStyle = '#ffb84a'; ctx.textBaseline = 'top';
    ctx.fillText(`work ${Math.round(hp.needs.work)} m`, X(M.jib * 0.42), Y(hp.needs.work) + 3);
  }
  ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillStyle = '#fff';
  ctx.fillText(`jib ${Math.round(jibYAt(M, hp.n))} m`, X(-1) - 6, Y(jibYAt(M, hp.n)) - 4);
}

/** One-line description of where the crane height stands. */
export function heightStatus(g, hp) {
  const c = g.crane, j = g.jobs.job;
  if (c.climb) return c.climb.dir < 0 ? 'Climbing down now — hands off the controls' : 'Climbing now — hands off the controls';
  if (j && j.kind === 'lower') return 'Climb-down under way';
  if (j && j.isClimb) return j.phase === 'waitDelivery' ? 'Climb under way: mast section on its way in' : 'Climb under way: land the section on the climbing frame';
  if (j && j.title && /spare mast section/.test(j.title)) return 'Lift the spare section down to the yard';
  const k = Math.abs(hp.target - hp.n);
  if (hp.climb === 'needed') return 'Climb needed now — the hook can\'t get high enough over the work';
  if (hp.climb === 'auto') return 'Auto-climb: the crane climbs at the next job';
  if (hp.climb === 'booked') return `Climb booked: +${k} section${k > 1 ? 's' : ''} — starts at the next job`;
  if (hp.lower) return `Climb-down booked: −${k} section${k > 1 ? 's' : ''} — starts at the next job`;
  if (hp.target < hp.n) return 'Can\'t come down yet — the work is too close under the jib';
  if (hp.auto && hp.needs.active) return `Climbs by itself when headroom drops under ${HEIGHT.CLIMB_AT} m`;
  return 'Holding at this height';
}
