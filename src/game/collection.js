// =============================================================================
// game/collection.js — rewards for filling the Codex, and gleaming catches.
//
// Each milestone (Kindred attuned, i.e. caught, in the Codex) pays out once:
// charms, restoratives, Glim — and at 20 the Gleam Lens, which makes gleaming
// Kindred twice as common out in the world (world/wildlife.js reads the
// `codex_gleam_lens` flag). Rewards wait until you are back in the overworld,
// so a catch mid-battle is announced once the battle is over.
//
//   MILESTONES            [{ n, items: [[id, qty]], glim?, lens?, text }]
//   caughtCount()         nextMilestone() -> milestone | null
//   isGleamCaught(id)     (flag `gleam_<speciesId>`)
// Flags: `codex_ms_<n>` per claimed milestone.
// =============================================================================
import { bus } from '../core/events.js';
import { G, setFlag, gainItem, gainGlim } from '../core/state.js';
import { SPECIES_LIST } from '../data/creatures.js';
import { game } from './game.js';

export const MILESTONES = [
  { n: 5, items: [['glazed_charm', 3]], text: '3 Glazed Charms' },
  { n: 10, items: [['gilded_charm', 2], ['honey_drop', 2]], text: '2 Gilded Charms and 2 Honey Drops' },
  { n: 15, items: [['super_tonic', 3], ['vigil_bloom', 1]], glim: 300, text: '3 Super Tonics, a Vigil Bloom and 300 Glim' },
  { n: 20, items: [['starwoven_charm', 1]], lens: true, text: 'the Gleam Lens (gleaming Kindred twice as common) and a Starwoven Charm' },
  { n: 30, items: [['starwoven_charm', 2]], glim: 600, text: '2 Starwoven Charms and 600 Glim' },
  { n: 40, items: [['starwoven_charm', 3], ['lumenstone', 1]], glim: 1200, text: '3 Starwoven Charms, a Lumenstone and 1200 Glim' },
];

export const caughtCount = () => SPECIES_LIST.filter((id) => G.codex?.[id] === 'caught').length;
export const isClaimed = (m) => !!G.flags['codex_ms_' + m.n];
export const nextMilestone = () => MILESTONES.find((m) => !isClaimed(m)) ?? null;
export const isGleamCaught = (id) => !!G.flags['gleam_' + id];

function payOut(tries = 0) {
  if (game.mode !== 'overworld') { // mid-battle or in a cutscene: pay out once back in the world
    if (tries < 40) setTimeout(() => payOut(tries + 1), 1500);
    return;
  }
  const caught = caughtCount();
  for (const m of MILESTONES) {
    if (isClaimed(m) || caught < m.n) continue;
    setFlag('codex_ms_' + m.n);
    for (const [id, qty] of m.items) gainItem(id, qty);
    if (m.glim) gainGlim(m.glim);
    if (m.lens) setFlag('codex_gleam_lens');
    bus.emit('ui:sfx', { name: 'chest' });
    bus.emit('notify', { text: `Codex milestone — ${m.n} Kindred attuned! You receive ${m.text}.`, icon: '📖', duration: 8000 });
  }
}

bus.on('codex:updated', ({ status } = {}) => { if (status === 'caught') payOut(); });
bus.on('battle:end', ({ result } = {}) => {
  const mon = result?.caught;
  if (result?.outcome === 'caught' && mon?.shiny && mon.speciesId) setFlag('gleam_' + mon.speciesId);
  setTimeout(() => payOut(), 1600);
});
bus.on('game:loaded', () => setTimeout(() => payOut(), 2500));
