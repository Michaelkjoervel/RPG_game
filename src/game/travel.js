// =============================================================================
// game/travel.js — where the Warden has been, and where they can travel back to.
//
// A zone is marked visited when it loads (flag `visited_<zone>`); a shrine is
// attuned the first time the Warden rests at it (flag `shrine_<zone>`).
// Brighthollow's plaza shrine is home and always attuned. The map's fast
// travel goes to any attuned shrine.
//
//   isVisited(zoneId)   isAttuned(zoneId)   travelTargets() -> [zoneId]
//   shrineOf(zone) -> [x, z] | null         landingOf(zone) -> [x, z]
//   markVisited(zoneId)                      attune(zoneId) -> true when new
//
// Saves from before the map existed are back-filled on load from how far the
// story has already taken the Warden.
// =============================================================================
import { bus } from '../core/events.js';
import { G, setFlag } from '../core/state.js';
import { ZONES, ZONE_ORDER } from '../data/worldmap.js';

export const HOME = 'brighthollow';

export const isVisited = (id) => id === HOME || G.pos?.zone === id || !!G.flags['visited_' + id];
export const isAttuned = (id) => id === HOME || !!G.flags['shrine_' + id];

export function shrineOf(zone) {
  return (zone?.interactables ?? []).find((i) => i.kind === 'shrine')?.at ?? null;
}

export function travelTargets() {
  return ZONE_ORDER.filter((id) => shrineOf(ZONES[id]) && isAttuned(id));
}

// Arrive a few steps from the shrine on the side toward the zone's own
// arrival point — open ground by construction.
export function landingOf(zone) {
  const s = shrineOf(zone);
  if (!s) return zone?.spawn ?? [0, 0];
  const [sx, sz] = zone.spawn ?? [0, 0];
  const dx = sx - s[0], dz = sz - s[1], d = Math.hypot(dx, dz) || 1;
  return [s[0] + (dx / d) * 3.2, s[1] + (dz / d) * 3.2];
}

export function markVisited(id) {
  if (id && ZONES[id] && !G.flags['visited_' + id]) setFlag('visited_' + id);
}

export function attune(id) {
  if (!id || id === HOME || G.flags['shrine_' + id] || !shrineOf(ZONES[id])) return false;
  setFlag('shrine_' + id);
  return true;
}

function backfill() {
  const f = G.flags ?? {}, s = G.sigils ?? [];
  const reached = {
    dawnmeadow: f.dm_tip_shown || s[0] || f.kb_beat,
    whisperwood: f.ww_hollowed_seen || s[1],
    gloamcavern: f.gloam_ambush_done,
    mirrorlake: s[2] || f.bryn_3,
    skyreach: s[3] || f.storm_calmed || f.bryn_4,
    sunkenruins: s[4] || f.ruins_revelation_seen,
  };
  for (const [id, yes] of Object.entries(reached)) if (yes) markVisited(id);
  markVisited(G.pos?.zone);
  if (f.last_shrine) markVisited(f.last_shrine);
  // each Keeper's Sigil is earned beside that zone's shrine
  ['dawnmeadow', 'whisperwood', 'mirrorlake', 'skyreach'].forEach((id, i) => { if (s[i]) attune(id); });
}
bus.on('game:loaded', backfill);
