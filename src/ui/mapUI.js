// LUMENFALL — the map (menu tab; M / pad Select). Left: the selected zone,
// drawn from its own terrain — hills, water, roads, woods and buildings,
// shrines, exits, people, the Warden and the tracked quest's goal. Right: a
// chart of Vael (zones you have been to, and the ones just beyond them) and
// what you can do there: pick a zone with an attuned shrine and travel to it.
//
//   renderMap(container, { onBack }) -> { setActive(bool), destroy() }
//   bus out: 'menu:close' before a fast-travel jump
import { bus } from '../core/events.js';
import { G } from '../core/state.js';
import { input } from '../core/input.js';
import { game } from '../game/game.js';
import { ZONES, LEVEL_BANDS } from '../data/worldmap.js';
import { NPCS } from '../data/npcs.js';
import { QUESTS } from '../data/quests.js';
import { groundPalette } from '../gfx/materials.js';
import { makeHeightFn } from '../world/terrain.js';
import { currentGoal, firstPortalToward } from '../world/guide.js';
import { isVisited, isAttuned, shrineOf } from '../game/travel.js';
import { makeConfirmNav } from './widgets.js';

const sfx = (name) => bus.emit('ui:sfx', { name });

// Chart of Vael: [column, row], north up — laid out to match the portals.
const CHART = {
  hollowspire: [3, 0], sunkenruins: [3, 1], skyreach: [3, 2], starfallglade: [0, 2],
  whisperwood: [1, 3], gloamcavern: [2, 3], mirrorlake: [3, 3],
  brighthollow: [0, 4], dawnmeadow: [1, 4],
};
const CHART_X = (c) => 46 + c * 96, CHART_Y = (r) => 40 + r * 92;
const BIOME_LABEL = {
  town: 'Home', meadow: 'Meadow', forest: 'Forest', cave: 'Cavern', lake: 'Lake',
  mountain: 'Mountain pass', ruins: 'Ruins', spire: 'Spire', glade: 'Glade',
};

// ------------------------------------------------------------------ zone art
const SAMPLES = 180;   // height samples per side
const ART = 400;       // canvas pixels per side
const artCache = new Map(); // zoneId -> canvas (the live zone's copy also has its props)

const hex = (c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function drawZone(zone, world) {
  const live = world?.zone?.id === zone.id;
  const key = zone.id + (live ? ':live' : '');
  if (artCache.has(key)) return artCache.get(key);

  const size = zone.size ?? 200, half = size / 2, n = SAMPLES, cell = size / n;
  const heightAt = live && world.heightAt ? (x, z) => world.heightAt(x, z) : makeHeightFn(zone);
  const H = new Float32Array(n * n);
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const h = heightAt(-half + (i + 0.5) * cell, -half + (j + 0.5) * cell);
    H[j * n + i] = h; if (h < lo) lo = h; if (h > hi) hi = h;
  }
  const pal = groundPalette(zone.biome);
  const grass = hex(pal.grass), grass2 = hex(pal.grass2), stone = hex(pal.stone), snow = hex(pal.snow), sand = hex(pal.sand);
  const deep = hex(0x2f6f9a), shallow = hex(0x5fb0c8);
  const w = zone.water;
  const img = new ImageData(n, n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, h = H[k];
    const x = -half + (i + 0.5) * cell, z = -half + (j + 0.5) * cell;
    const hx = H[j * n + Math.min(n - 1, i + 1)] - H[j * n + Math.max(0, i - 1)];
    const hz = H[Math.min(n - 1, j + 1) * n + i] - H[Math.max(0, j - 1) * n + i];
    const slope = Math.hypot(hx, hz) / (2 * cell);
    let c;
    const inWater = w && Math.abs(x - (w.pos?.[0] ?? 0)) < (w.size ?? 0) / 2 && Math.abs(z - (w.pos?.[1] ?? 0)) < (w.size ?? 0) / 2;
    const depth = inWater ? (w.level ?? 0) - h : -1;
    if (depth > 0) c = mix(shallow, deep, smooth(0, 2.2, depth));
    else {
      c = mix(grass2, grass, smooth(lo, hi, h) * 0.8 + 0.1);
      if (depth > -0.35) c = mix(c, sand, 0.6);                       // shoreline
      c = mix(c, stone, smooth(0.55, 1.2, slope));                     // cliffs and banks
      if (zone.biome === 'mountain') c = mix(c, snow, smooth(11, 14, h));
    }
    // hillshade, light from the north-west
    const shade = depth > 0 ? 1 : Math.max(0.55, Math.min(1.25, 0.95 + (hx + hz) * -0.22 / cell));
    img.data[k * 4] = c[0] * shade; img.data[k * 4 + 1] = c[1] * shade; img.data[k * 4 + 2] = c[2] * shade; img.data[k * 4 + 3] = 255;
  }
  const small = document.createElement('canvas');
  small.width = small.height = n;
  small.getContext('2d').putImageData(img, 0, 0);
  const cv = document.createElement('canvas');
  cv.width = cv.height = ART;
  const g = cv.getContext('2d');
  g.imageSmoothingEnabled = true;
  g.drawImage(small, 0, 0, ART, ART);
  const P = (v) => ((v + half) / size) * ART;

  // roads: a soft dark edge under a dirt-coloured band
  const path = hex(pal.path);
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const pass of [0, 1]) {
    for (const p of zone.paths ?? []) {
      const wpx = ((p.width ?? 3) / size) * ART;
      g.strokeStyle = pass ? `rgb(${path.map((v) => Math.min(255, v * 1.12)).join(',')})` : 'rgba(30, 24, 16, 0.35)';
      g.lineWidth = pass ? Math.max(1.6, wpx) : Math.max(3, wpx + 2.5);
      g.beginPath(); g.moveTo(P(p.from[0]), P(p.from[1])); g.lineTo(P(p.to[0]), P(p.to[1])); g.stroke();
    }
  }
  // woods, rocks and buildings (only known for the zone you stand in)
  if (live) {
    for (const c of world.colliders ?? []) {
      if (!(c.r > 0.15)) continue;
      const r = Math.max(1.1, (c.r / size) * ART);
      g.fillStyle = c.r > 2.2 ? 'rgba(48, 36, 30, 0.75)' : 'rgba(18, 40, 22, 0.42)';
      g.beginPath(); g.arc(P(c.x), P(c.z), r, 0, Math.PI * 2); g.fill();
    }
  }
  // a soft vignette frames the page
  const vg = g.createRadialGradient(ART / 2, ART / 2, ART * 0.35, ART / 2, ART / 2, ART * 0.72);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(8,10,18,0.55)');
  g.fillStyle = vg; g.fillRect(0, 0, ART, ART);
  artCache.set(key, cv);
  return cv;
}

// ------------------------------------------------------------------ helpers
function chartZones() {
  // zones you've been to, plus any one open portal beyond them ("???")
  const shown = new Map();
  for (const id of Object.keys(CHART)) if (isVisited(id)) shown.set(id, 'seen');
  for (const id of [...shown.keys()]) {
    for (const p of ZONES[id]?.portals ?? []) {
      if (p.flag && !G.flags[p.flag]) continue;
      if (!shown.has(p.to) && CHART[p.to]) shown.set(p.to, 'beyond');
    }
  }
  return shown;
}

function goalIn(zoneId) {
  const info = currentGoal();
  const goal = info?.goal;
  if (!goal) return null;
  const out = { name: QUESTS[info.questId]?.name ?? info.questId, text: info.hint, zone: goal.zone ?? null, x: null, z: null };
  if (goal.zone && goal.zone !== zoneId) {
    // only the zone you stand in points the way on: its exit toward the goal
    if (zoneId !== G.pos?.zone) return null;
    const portal = firstPortalToward(zoneId, goal.zone);
    return portal ? { ...out, x: portal.at[0], z: portal.at[1], via: portal.to } : null;
  }
  if (goal.npc) {
    const live = game.overworld?.zone?.id === zoneId ? game.overworld.npcs?.positionOf?.(goal.npc) : null;
    const home = (ZONES[zoneId]?.npcs ?? []).find((p) => p.id === goal.npc)?.at;
    const pos = live ?? (home ? { x: home[0], z: home[1] } : null);
    if (pos) { out.x = pos.x; out.z = pos.z; }
  } else if (goal.at) { out.x = goal.at[0]; out.z = goal.at[1]; }
  return out;
}

function confirmTravel(host, zone) {
  return new Promise((resolve) => {
    const scrim = document.createElement('div');
    scrim.className = 'modal-scrim';
    scrim.innerHTML = `
      <div class="confirm-modal panel">
        <div class="confirm-modal-title"></div>
        <div class="confirm-modal-body">You'll arrive beside its shrine.</div>
        <div class="confirm-modal-actions">
          <button class="btn-ghost" data-a="no">Stay</button>
          <button class="btn-gold" data-a="yes">Travel</button>
        </div>
      </div>`;
    scrim.querySelector('.confirm-modal-title').textContent = `Travel to ${zone.name}?`;
    host.appendChild(scrim);
    sfx('ui_open');
    let done = false;
    const close = (v) => {
      if (done) return;
      done = true;
      nav.destroy();
      scrim.classList.add('out');
      setTimeout(() => scrim.remove(), 200);
      resolve(v);
    };
    const no = scrim.querySelector('[data-a="no"]'), yes = scrim.querySelector('[data-a="yes"]');
    no.addEventListener('click', () => { sfx('ui_cancel'); close(false); });
    yes.addEventListener('click', () => { sfx('ui_confirm'); close(true); });
    scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) close(false); });
    const nav = makeConfirmNav({ buttons: [no, yes], initial: 1, onCancel: () => { sfx('ui_cancel'); close(false); } });
  });
}

// ------------------------------------------------------------------ the pane
export function renderMap(container, opts = {}) {
  let active = false, busy = false;
  const world = game.overworld;
  const here = world?.zone?.id ?? G.pos?.zone;
  let selected = here;

  const wrap = document.createElement('div');
  wrap.className = 'map-pane';
  wrap.innerHTML = `
    <div class="map-zone"><div class="map-art"></div><div class="map-marks"></div><div class="map-fog hidden"><span>Unexplored</span></div></div>
    <div class="map-side">
      <svg class="map-chart" viewBox="0 0 380 420" preserveAspectRatio="xMidYMid meet" aria-label="Map of Vael"></svg>
      <div class="map-info">
        <div class="mi-name"></div>
        <div class="mi-meta"></div>
        <div class="mi-quest hidden"></div>
        <div class="mi-travel"></div>
      </div>
      <div class="map-keys">[Arrows] Zone &middot; [Enter] Travel &middot; [Q] Back</div>
    </div>`;
  container.appendChild(wrap);
  const el = {
    art: wrap.querySelector('.map-art'), marks: wrap.querySelector('.map-marks'), fog: wrap.querySelector('.map-fog'),
    chart: wrap.querySelector('.map-chart'), name: wrap.querySelector('.mi-name'), meta: wrap.querySelector('.mi-meta'),
    quest: wrap.querySelector('.mi-quest'), travel: wrap.querySelector('.mi-travel'),
  };
  const shown = chartZones();

  function canTravel(id) {
    return !!shrineOf(ZONES[id]) && isAttuned(id) && isVisited(id);
  }

  function mark(cls, x, z, size, text, title) {
    const m = document.createElement('div');
    m.className = 'map-mk ' + cls;
    m.style.left = `${((x + size / 2) / size) * 100}%`;
    m.style.top = `${((z + size / 2) / size) * 100}%`;
    if (text) m.innerHTML = text;
    if (title) m.title = title;
    el.marks.appendChild(m);
    return m;
  }

  function drawSelectedZone() {
    const zone = ZONES[selected];
    el.marks.innerHTML = '';
    el.art.innerHTML = '';
    const seen = isVisited(selected);
    el.fog.classList.toggle('hidden', seen);
    if (!zone || !seen) return;
    el.art.appendChild(drawZone(zone, world));
    const size = zone.size ?? 200;
    // exits
    for (const p of zone.portals ?? []) {
      if (p.flag && !G.flags[p.flag]) continue;
      const known = isVisited(p.to);
      const m = mark('mk-exit', p.at[0], p.at[1], size, `<span class="mk-exit-arrow">➜</span><span class="mk-label"></span>`);
      m.querySelector('.mk-label').textContent = known ? ZONES[p.to]?.name ?? p.to : '???';
      const ang = Math.atan2(p.at[1], p.at[0]); // point outward
      m.querySelector('.mk-exit-arrow').style.transform = `rotate(${ang}rad)`;
      m.classList.add(Math.abs(p.at[0]) > Math.abs(p.at[1]) ? (p.at[0] > 0 ? 'east' : 'west') : (p.at[1] > 0 ? 'south' : 'north'));
    }
    // people worth finding (villagers stay off the map)
    for (const n of zone.npcs ?? []) {
      if (!n.at || /^v_/.test(n.id)) continue;
      const pos = world?.zone?.id === selected ? world.npcs?.positionOf?.(n.id) : null;
      mark('mk-npc', pos?.x ?? n.at[0], pos?.z ?? n.at[1], size, '', NPCS[n.id]?.name ?? '');
    }
    // the shrine
    const s = shrineOf(zone);
    if (s) mark('mk-shrine' + (isAttuned(selected) ? ' attuned' : ''), s[0], s[1], size, '✦', isAttuned(selected) ? 'Shrine — attuned' : 'Shrine — rest here to attune it');
    // the quest goal
    const goal = goalIn(selected);
    if (goal && goal.x != null) mark('mk-goal', goal.x, goal.z, size, '★', goal.name);
    // the Warden
    if (selected === here && world?.player) {
      const p = world.player.pos;
      const m = mark('mk-you', p.x, p.z, size, '<span>▲</span>', 'You');
      m.firstElementChild.style.transform = `rotate(${Math.PI - world.player.face}rad)`;
    }
  }

  function drawChart() {
    const goalZone = currentGoal()?.goal?.zone;
    let svg = '';
    const drawn = new Set();
    for (const [id] of shown) {
      for (const p of ZONES[id]?.portals ?? []) {
        if (!shown.has(p.to) || !CHART[p.to]) continue;
        const k = [id, p.to].sort().join('|');
        if (drawn.has(k)) continue;
        drawn.add(k);
        const [c1, r1] = CHART[id], [c2, r2] = CHART[p.to];
        const locked = p.flag && !G.flags[p.flag];
        svg += `<line class="mc-edge${locked ? ' locked' : ''}" x1="${CHART_X(c1)}" y1="${CHART_Y(r1)}" x2="${CHART_X(c2)}" y2="${CHART_Y(r2)}"/>`;
      }
    }
    for (const [id, state] of shown) {
      const [c, r] = CHART[id];
      const x = CHART_X(c), y = CHART_Y(r);
      const pal = groundPalette(ZONES[id]?.biome);
      const fill = state === 'seen' ? `#${pal.grass2.toString(16).padStart(6, '0')}` : '#2a2e3d';
      const label = state === 'seen' ? ZONES[id]?.name ?? id : '???';
      svg += `<g class="mc-node${id === selected ? ' selected' : ''}${id === here ? ' here' : ''}${state === 'beyond' ? ' beyond' : ''}" data-id="${id}">`;
      if (id === here) svg += `<circle class="mc-pulse" cx="${x}" cy="${y}" r="21"/>`;
      svg += `<circle class="mc-dot" cx="${x}" cy="${y}" r="17" fill="${fill}"/>`;
      if (state === 'seen' && shrineOf(ZONES[id]) && isAttuned(id)) svg += `<text class="mc-badge shrine" x="${x + 15}" y="${y + 18}">✦</text>`;
      if (goalZone === id) svg += `<text class="mc-badge goal" x="${x + 13}" y="${y - 9}">★</text>`;
      if (id === here) svg += `<text class="mc-you" x="${x}" y="${y + 5}">●</text>`;
      svg += `<text class="mc-label" x="${x}" y="${y + 33}">${label.replace(/^The /, '')}</text></g>`;
    }
    el.chart.innerHTML = svg;
    // frame just the zones on the chart, so it fills the column however far you've come
    const xs = [...shown.keys()].map((id) => CHART_X(CHART[id][0])), ys = [...shown.keys()].map((id) => CHART_Y(CHART[id][1]));
    const x0 = Math.min(...xs) - 62, x1 = Math.max(...xs) + 62, y0 = Math.min(...ys) - 34, y1 = Math.max(...ys) + 46;
    el.chart.setAttribute('viewBox', `${x0} ${y0} ${Math.max(200, x1 - x0)} ${y1 - y0}`);
    el.chart.querySelectorAll('.mc-node').forEach((node) => {
      node.addEventListener('click', () => select(node.dataset.id));
      node.addEventListener('dblclick', () => { select(node.dataset.id); travel(); });
    });
  }

  function drawInfo() {
    const zone = ZONES[selected];
    const seen = isVisited(selected);
    el.name.textContent = seen ? zone.name : 'Unexplored';
    const band = LEVEL_BANDS[selected];
    el.meta.textContent = !seen ? 'Somewhere past the next gate.'
      : [BIOME_LABEL[zone.biome] ?? '', band && (zone.encounters?.table?.length ?? 0) ? `Wild Kindred Lv ${band[0]}–${band[1]}` : ''].filter(Boolean).join(' · ');
    const goal = goalIn(selected);
    const goalHere = goal && (goal.zone === selected || goal.via);
    el.quest.classList.toggle('hidden', !goalHere);
    if (goalHere) el.quest.textContent = goal.via ? `★ ${goal.name}: the way on is through ${ZONES[goal.via]?.name ?? goal.via}.` : `★ ${goal.name}: ${goal.text}`;
    el.travel.innerHTML = '';
    if (!seen) return;
    if (canTravel(selected)) {
      const b = document.createElement('button');
      b.className = 'btn-gold map-travel';
      b.textContent = selected === here ? 'Return to the shrine' : `Travel here`;
      b.addEventListener('click', () => travel());
      el.travel.appendChild(b);
    } else {
      const note = document.createElement('div');
      note.className = 'mi-note';
      note.textContent = !shrineOf(zone) ? 'No shrine here — travel to a neighbouring zone.'
        : 'Rest at this zone’s shrine to attune it for travel.';
      el.travel.appendChild(note);
    }
  }

  function select(id) {
    if (!shown.has(id) || id === selected) return;
    selected = id;
    sfx('ui_move');
    drawChart(); drawSelectedZone(); drawInfo();
  }

  // spatial nav on the chart: the nearest shown zone in the pressed direction
  function step(dx, dy) {
    const [c0, r0] = CHART[selected];
    let best = null, bd = Infinity;
    for (const [id] of shown) {
      if (id === selected) continue;
      const [c, r] = CHART[id];
      const vx = c - c0, vy = r - r0;
      const along = vx * dx + vy * dy;
      if (along <= 0) continue;
      const d = along + Math.abs(vx * dy - vy * dx) * 1.6;
      if (d < bd) { bd = d; best = id; }
    }
    if (best) select(best);
  }

  async function travel() {
    if (busy || !canTravel(selected)) { if (!busy) sfx('ui_cancel'); return; }
    busy = true;
    const ok = await confirmTravel(wrap.closest('.menu-hub') ?? document.getElementById('ui-root'), ZONES[selected]);
    busy = false;
    if (!ok) return;
    const target = selected;
    bus.emit('menu:close');
    game.overworld?.fastTravel?.(target);
  }

  drawChart(); drawSelectedZone(); drawInfo();

  const offs = [
    input.onAction('left', () => { if (active && !busy) step(-1, 0); }),
    input.onAction('right', () => { if (active && !busy) step(1, 0); }),
    input.onAction('up', () => { if (active && !busy) step(0, -1); }),
    input.onAction('down', () => { if (active && !busy) step(0, 1); }),
    input.onAction('confirm', () => { if (active && !busy) travel(); }),
    input.onAction('interact', () => { if (active && !busy) travel(); }),
    input.onAction('cancel', () => { if (active && !busy) opts.onBack?.(); }),
  ];

  return {
    setActive(v) { active = v; wrap.classList.toggle('active', v); },
    destroy() { offs.forEach((f) => f()); wrap.remove(); },
  };
}
