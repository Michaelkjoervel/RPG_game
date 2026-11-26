// =============================================================================
// world/shrinePlay.js — rest at a shrine and the whole party comes out to play.
//
// The Kindred not already following the Warden appear around the shrine in a
// puff of light, then bounce, wiggle, trot a few steps and turn to each other
// while you linger. Walk on (or rest at another shrine, or leave the zone) and
// they head back into their charms. A rest together also deepens every bond
// a little — at most every few minutes.
//
//   createShrinePlay(world) -> { onZone(), update(dt), dispose(), get count }
//   bus in: 'shrine:rested' {zoneId, x, y, z}   (world/interactables.js)
// =============================================================================
import * as THREE from 'three';
import { bus } from '../core/events.js';
import { G } from '../core/state.js';
import { dampAngle } from '../core/math.js';
import { Particles } from '../gfx/particles.js';
import { disposeGroup } from '../gfx/materials.js';

const RING_R = 2.9;        // where they gather around the shrine
const LEAVE_R = 12;        // walk this far off and they go home
const MAX_STAY = 75;       // seconds
const BOND_XP = 8;         // resonance XP each, per shared rest...
const BOND_COOLDOWN = 240; // ...at most every four minutes
const SPARK = 0xfff0c0;
const MIN_H = 0.75;        // shown at least this tall

export function createShrinePlay(world) {
  const scene = world.scene;
  const fx = new Particles(scene, { capacity: 240 });
  let registry = null;
  let site = null;         // { x, y, z, t }
  let pending = [];        // { mon, x, z } still to build
  const pals = [];         // live bodies
  let clock = 0, lastBond = -1e9;

  const heightAt = (x, z) => (world.heightAt ? world.heightAt(x, z) : 0);
  const offRest = bus.on('shrine:rested', (e) => start(e));

  function open(x, z) {
    for (const c of world.colliders ?? []) {
      const rr = (c.r ?? 0) + 0.65;
      if ((c.x - x) ** 2 + (c.z - z) ** 2 < rr * rr) return false;
    }
    const w = world.zone?.water;
    if (w && heightAt(x, z) < (w.level ?? 0) - 0.15) return false;
    return Math.abs(heightAt(x + 0.8, z) - heightAt(x - 0.8, z)) + Math.abs(heightAt(x, z + 0.8) - heightAt(x, z - 0.8)) < 0.9;
  }

  // places flanking the shrine on both sides, angled toward the Warden so the
  // camera (behind the Warden) sees them all, with the way to the shrine open
  function places(n, x, z) {
    const p = world.player?.pos;
    const toward = p ? Math.atan2(p.x - x, p.z - z) : 0;
    const out = [];
    for (let i = 0; i < n; i++) {
      const base = toward + (i % 2 ? -1 : 1) * (1.05 + Math.floor(i / 2) * 0.62);
      let spot = null;
      for (const [dr, da] of [[0, 0], [-0.7, 0.2], [0.9, -0.2], [0, 0.45], [0, -0.45], [1.6, 0]]) {
        const r = RING_R + dr, a = base + da;
        const sx = x + Math.sin(a) * r, sz = z + Math.cos(a) * r;
        if (open(sx, sz) && !out.some((o) => (o.x - sx) ** 2 + (o.z - sz) ** 2 < 1.4)) { spot = { x: sx, z: sz }; break; }
      }
      if (spot) out.push(spot);
    }
    return out;
  }

  function start({ x, y, z } = {}) {
    if (x == null) return;
    if (site && Math.hypot(site.x - x, site.z - z) < 1.5) { site.t = 0; return; } // same shrine: they stay on
    endAll(true);
    const mons = (G.party ?? []).slice(1, 5).filter((m) => m && m.hp > 0);
    site = { x, y: y ?? heightAt(x, z), z, t: 0 };
    const spots = places(mons.length, x, z);
    pending = spots.map((s, i) => ({ mon: mons[i], x: s.x, z: s.z }));
    if (pending.length && !registry) {
      import('../creatures/registry.js').then((m) => { registry = m; }).catch((e) => console.warn('[shrinePlay] registry unavailable', e));
    }
    if (clock - lastBond > BOND_COOLDOWN && G.party?.length) {
      lastBond = clock;
      import('../game/creatures.js').then((m) => {
        for (const mon of G.party) m.addResonanceXp?.(mon, BOND_XP);
      }).catch(() => { /* helpers not present */ });
      if (pending.length) bus.emit('notify', { text: 'Your Kindred come out to play around the shrine — every bond grows a little.', icon: '♥', duration: 6000 });
    }
  }

  function play(p, name) { try { p.animator?.play?.(name); } catch (e) { /* tolerate */ } }

  function buildOne({ mon, x, z }) {
    let built;
    try { built = registry.buildCreature(mon.speciesId, { hollowed: !!mon.hollowed, gleaming: !!mon.shiny }); }
    catch (e) { console.error('[shrinePlay] build failed', e); return; }
    if (!built?.group) return;
    const y = heightAt(x, z);
    const face = Math.atan2(site.x - x, site.z - z);
    // knee-high ones stand a little taller out here so they read from the camera (as wild ones do)
    const top = new THREE.Box3().setFromObject(built.group).max.y;
    if (Number.isFinite(top) && top > 0 && top < MIN_H) built.group.scale.multiplyScalar(Math.min(2.2, MIN_H / top));
    built.group.position.set(x, y, z);
    built.group.rotation.y = face;
    const base = built.group.scale.x;
    built.group.scale.setScalar(base * 0.01);
    scene.add(built.group);
    play({ animator: built.animator }, 'happy');
    fx.emitBurst({ at: { x, y: y + 0.4, z }, count: 18, color: SPARK, color2: 0xffd27a, size: 0.09, life: 0.7, speed: 1.6, up: 1.2 });
    fx.flash({ at: { x, y: y + 0.5, z }, color: 0xfff2c8, size: 0.9, life: 0.3 });
    pals.push({
      mon, group: built.group, animator: built.animator, base, grow: 0, shrink: -1,
      x, z, y, face, home: { x, z }, target: null, t: 0.8 + Math.random() * 1.2, happyT: 1.2,
    });
  }

  function think(p) {
    const r = Math.random();
    if (r < 0.4) {
      p.happyT = 1.4; play(p, 'happy');
      fx.emitBurst({ at: { x: p.x, y: p.y + 1.0, z: p.z }, count: 1, color: 0xff8fb0, color2: 0xffc2d4, size: 0.16, sizeEnd: 0.05, life: 1.2, speed: 0.3, up: 1.8, gravity: -0.3, drag: 1.2 });
    } else if (r < 0.72 && site) {
      // trot a few steps around the shrine
      const a = Math.atan2(p.home.x - site.x, p.home.z - site.z) + (Math.random() - 0.5) * 1.1;
      const rr = RING_R + (Math.random() - 0.5) * 1.2;
      const tx = site.x + Math.sin(a) * rr, tz = site.z + Math.cos(a) * rr;
      if (open(tx, tz)) { p.target = { x: tx, z: tz }; play(p, 'walk'); }
    } else {
      // turn to a friend, or to the Warden
      const others = pals.filter((o) => o !== p && o.shrink < 0);
      const o = others.length && Math.random() < 0.6 ? others[Math.floor(Math.random() * others.length)] : null;
      const tp = o ?? world.player?.pos;
      if (tp) p.lookAt = Math.atan2(tp.x - p.x, tp.z - p.z);
      play(p, 'idle');
    }
    p.t = 1.6 + Math.random() * 1.9;
  }

  function endAll(immediate) {
    pending = [];
    site = null;
    for (const p of pals) {
      if (immediate) { scene.remove(p.group); disposeGroup(p.group); p.gone = true; }
      else if (p.shrink < 0) {
        p.shrink = 0;
        fx.emitBurst({ at: { x: p.x, y: p.y + 0.4, z: p.z }, count: 14, color: SPARK, color2: 0xffd27a, size: 0.08, life: 0.6, speed: 1.4, up: 1.4 });
      }
    }
    if (immediate) pals.length = 0;
  }

  function update(dt) {
    clock += dt;
    fx.update(dt);
    if (site) {
      site.t += dt;
      const pp = world.player?.pos;
      if (site.t > MAX_STAY || (pp && Math.hypot(pp.x - site.x, pp.z - site.z) > LEAVE_R)) endAll(false);
    }
    if (site && registry && pending.length) buildOne(pending.shift());

    for (const p of pals) {
      if (p.shrink >= 0) { // heading home: shrink into a spark
        p.shrink += dt / 0.35;
        p.group.scale.setScalar(p.base * Math.max(0.01, 1 - p.shrink));
        if (p.shrink >= 1) { scene.remove(p.group); disposeGroup(p.group); p.gone = true; }
        continue;
      }
      if (p.grow < 1) { p.grow = Math.min(1, p.grow + dt / 0.4); const k = 1 - (1 - p.grow) ** 3; p.group.scale.setScalar(p.base * Math.max(0.01, k * (1 + 0.12 * Math.sin(p.grow * Math.PI)))); }
      if (p.happyT > 0 && (p.happyT -= dt) <= 0) play(p, 'idle');
      if (p.target) {
        const dx = p.target.x - p.x, dz = p.target.z - p.z, d = Math.hypot(dx, dz);
        if (d < 0.08) { p.target = null; play(p, 'idle'); }
        else {
          const step = Math.min(d, 1.3 * dt);
          p.x += (dx / d) * step; p.z += (dz / d) * step;
          p.face = dampAngle(p.face, Math.atan2(dx, dz), 8, dt);
        }
      } else if (p.lookAt != null) {
        p.face = dampAngle(p.face, p.lookAt, 5, dt);
      }
      if ((p.t -= dt) <= 0) think(p);
      p.y = heightAt(p.x, p.z);
      p.group.position.set(p.x, p.y, p.z);
      p.group.rotation.y = p.face;
      try { p.animator?.update?.(dt); } catch (e) { /* tolerate */ }
    }
    for (let i = pals.length - 1; i >= 0; i--) if (pals[i].gone) pals.splice(i, 1);
  }

  return {
    onZone() { endAll(true); },
    update,
    dispose() { offRest(); endAll(true); fx.dispose(); },
    get count() { return pals.length; },
  };
}
