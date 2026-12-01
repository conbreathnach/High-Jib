// Crane height planning: how tall the crane has to be right now, when it climbs, and how low the
// player may take it. The crane stands at the origin; heights are metres above the yard.
import { JB, PIVOT_DROP, BASE_Y, ROPE_MIN, CW_DROP } from './crane.js';
import { clamp } from '../core/util.js';

export const HEIGHT = {
  START_HEAD: 22, // a freshly erected crane: hook reach above the highest working level
  CLIMB_AT: 15, // auto-climb starts when the hook can't get this far above the work...
  CLIMB_TO: 21, // ...and keeps adding sections (a wagon brings two) until it can get this far
  HARD_MIN: 11, // with auto-climb off the crane still climbs before headroom gets this tight
  JIB_CLEAR: 4, // jib and counterweights pass at least this far over anything they slew across
  MIN_SECTIONS: 4,
  MAX_SECTIONS: 58, // tall enough for a 70-storey tower
};

export const hookMaxAt = (model, n) => BASE_Y + n * model.sectionH + JB - PIVOT_DROP - ROPE_MIN;
export const slewClearAt = (model, n) => BASE_Y + n * model.sectionH + JB - CW_DROP;
export const jibYAt = (model, n) => BASE_Y + n * model.sectionH + JB;

/**
 * What the crane must clear: `work` is the highest level loads are landed on (decks under construction,
 * and the roofs of finished blocks still getting their facades); `top` is the highest thing the jib
 * slews over (structures, jump-forms, screens, neighbouring roofs).
 */
export function heightNeeds(site, city) {
  let work = 0, top = 0, active = false, workName = '';
  for (const b of site.buildings) {
    if (!b.started && !b.done) continue;
    const h = b.heightNow;
    top = Math.max(top, h);
    let w = -1;
    if (!b.done) { active = true; w = b.workY + (b.screens ? 1.5 : 0); }
    else if (b.facade < b.floors) { active = true; w = h; } // facade lifts pass over the roof
    if (w > work) { work = w; workName = b.name; }
  }
  if (city && city.nearTop) top = Math.max(top, city.nearTop);
  return { work, top, active, workName };
}

/** Fewest sections that give `head` metres of hook headroom over the work and clear everything slewed over. */
export function sectionsFor(model, needs, head, maxSections = HEIGHT.MAX_SECTIONS) {
  let n = HEIGHT.MIN_SECTIONS;
  while (n < maxSections && (hookMaxAt(model, n) - needs.work < head || slewClearAt(model, n) - needs.top < HEIGHT.JIB_CLEAR)) n++;
  return n;
}

/**
 * The height plan for the job system and the Site menu.
 * climb: null | 'needed' (can't work safely) | 'auto' (auto-climb) | 'booked' (player raised the target)
 * lower: player asked for less height and it is safe to take a section out.
 */
export function planHeight(g, session = false) {
  const c = g.crane, M = c.model;
  const needs = heightNeeds(g.site, g.city);
  const auto = g.settings.autoClimb !== false;
  const n = c.sections;
  const max = Math.min(HEIGHT.MAX_SECTIONS, c.maxSections - 1);
  const head = hookMaxAt(M, n) - needs.work;
  const gap = slewClearAt(M, n) - needs.top;
  // the lowest the player may take it now (below this auto-climb would only climb straight back up)
  const minN = Math.min(max, sectionsFor(M, needs, auto && needs.active ? HEIGHT.CLIMB_AT + 1 : HEIGHT.HARD_MIN + 2, max));
  const target = clamp(g.craneTarget ?? n, HEIGHT.MIN_SECTIONS, max);
  let climb = null;
  if (n < max) {
    if (head < HEIGHT.HARD_MIN || gap < HEIGHT.JIB_CLEAR) climb = 'needed';
    else if (auto && needs.active && (head < HEIGHT.CLIMB_AT || (session && head < HEIGHT.CLIMB_TO))) climb = 'auto';
    else if (target > n) climb = 'booked';
  }
  const lower = !climb && target < n && n > minN;
  // sections still to add in this climbing session (a wagon can bring two)
  let want = 0;
  if (climb === 'booked') want = target - n;
  else if (climb) want = Math.max(1, sectionsFor(M, needs, HEIGHT.CLIMB_TO, max) - n);
  return { needs, head, gap, minN, max, climb, lower, auto, n, target, want, M };
}
