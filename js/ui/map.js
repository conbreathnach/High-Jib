// Top-down site map drawn on a 2D canvas.
export function drawMap(cv, g) {
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  const site = g.site, crane = g.crane;
  const R = crane.model.jib + 6;
  const r = site.rect;
  const ext = Math.max(R, Math.abs(r.x0), Math.abs(r.x1), Math.abs(r.z0), Math.abs(r.z1)) + 6;
  const s = (W / 2) / ext;
  const X = (x) => W / 2 + x * s, Y = (z) => H / 2 + z * s;
  ctx.fillStyle = '#1d2228';
  ctx.fillRect(0, 0, W, H);
  // street band
  ctx.fillStyle = '#2a2f36';
  ctx.fillRect(X(r.x0) - 22 * s, Y(r.z0) - 22 * s, (r.w + 44) * s, (r.d + 44) * s);
  // site ground
  ctx.fillStyle = '#4a4134';
  ctx.fillRect(X(r.x0), Y(r.z0), r.w * s, r.d * s);
  ctx.strokeStyle = '#7a8a6a';
  ctx.lineWidth = 2;
  ctx.strokeRect(X(r.x0), Y(r.z0), r.w * s, r.d * s);
  // gates
  ctx.fillStyle = '#ffc21a';
  for (const gt of site.gates) ctx.fillRect(X(gt.x) - 4, Y(gt.z) - 4, 8, 8);
  // laydown slots
  for (const sl of site.slots) {
    ctx.fillStyle = sl.load ? '#8a7a5a' : '#3d382f';
    ctx.fillRect(X(sl.r.x0), Y(sl.r.z0), sl.r.w * s, sl.r.d * s);
  }
  // buildings
  for (const b of site.buildings) {
    const f = b.level / b.floors;
    ctx.fillStyle = b.done ? '#6f9fd6' : b.started ? `rgba(93,143,201,${0.45 + f * 0.5})` : '#3a4552';
    ctx.fillRect(X(b.rect.x0), Y(b.rect.z0), b.rect.w * s, b.rect.d * s);
    ctx.strokeStyle = '#9cc3ee';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(X(b.rect.x0), Y(b.rect.z0), b.rect.w * s, b.rect.d * s);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(b.name, X(b.cx), Y(b.cz) - 4);
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillText(b.done ? 'Topped out' : `L${b.level}/${b.floors}`, X(b.cx), Y(b.cz) + 14);
  }
  // loads lying around
  ctx.fillStyle = '#d9c38a';
  for (const l of site.loads) {
    if (l.state === 'onTruck') continue;
    ctx.fillRect(X(l.center.x) - 2, Y(l.center.z) - 2, 4, 4);
  }
  // trucks
  for (const t of g.vehicles.trucks) {
    const p = t.group.position;
    ctx.save();
    ctx.translate(X(p.x), Y(p.z));
    ctx.rotate(-t.group.rotation.y);
    ctx.fillStyle = '#e05a4a';
    ctx.fillRect(-1.3 * s, -5 * s, 2.6 * s, 10 * s);
    ctx.restore();
  }
  // reach circles
  ctx.strokeStyle = 'rgba(255,194,26,0.55)';
  ctx.setLineDash([6, 6]);
  ctx.beginPath(); ctx.arc(X(0), Y(0), crane.rMax * s, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(255,194,26,0.25)';
  ctx.beginPath(); ctx.arc(X(0), Y(0), crane.model.counterJib * s, 0, Math.PI * 2); ctx.stroke();
  // jib + counter jib
  const jx = -Math.sin(crane.slew), jz = -Math.cos(crane.slew);
  ctx.strokeStyle = '#ffc21a';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(X(-jx * crane.model.counterJib), Y(-jz * crane.model.counterJib)); ctx.lineTo(X(jx * (crane.model.jib + 1)), Y(jz * (crane.model.jib + 1))); ctx.stroke();
  ctx.fillStyle = '#ffc21a';
  ctx.fillRect(X(0) - 5, Y(0) - 5, 10, 10);
  // trolley + hook
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(X(jx * crane.trolley), Y(jz * crane.trolley), 5, 0, Math.PI * 2); ctx.fill();
  const hp = g.hook.load && g.hook.mode === 'suspended' ? g.hook.X : g.hook.saddle;
  ctx.fillStyle = '#ff4b3e';
  ctx.beginPath(); ctx.arc(X(hp.x), Y(hp.z), 4, 0, Math.PI * 2); ctx.fill();
  // target
  const st = g.jobs.status;
  if (g.jobs.job && st && st.target) {
    ctx.strokeStyle = '#3fd27a';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(X(st.target.x), Y(st.target.z), 9, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(X(hp.x), Y(hp.z)); ctx.lineTo(X(st.target.x), Y(st.target.z));
    ctx.setLineDash([4, 5]); ctx.stroke(); ctx.setLineDash([]);
  }
  // wind
  const wd = g.weather.windDir, ws = g.weather.speedAt(crane.jibY);
  ctx.save();
  ctx.translate(W - 46, 46);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.arc(0, 0, 34, 0, Math.PI * 2); ctx.fill();
  ctx.rotate(Math.atan2(Math.cos(wd), Math.sin(wd)) * -1 + Math.PI / 2);
  ctx.strokeStyle = '#9cd7ff';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(0, -22); ctx.lineTo(0, 22); ctx.lineTo(-7, 12); ctx.moveTo(0, 22); ctx.lineTo(7, 12); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#9cd7ff';
  ctx.font = 'bold 13px system-ui';
  ctx.textAlign = 'center';
  ctx.fillText(Math.round(ws * 3.6) + ' km/h', W - 46, 98);
}
