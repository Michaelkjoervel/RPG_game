// Collection life: Codex milestones pay out (5 → Glazed Charms, 20 → the Gleam
// Lens) and show in the Codex; a gleaming wild Kindred glints in the meadow,
// heralds itself, and its battle is a gleaming one; a gleaming catch is
// remembered; resting at a shrine brings the party out to play around it
// (and they head home when you walk on).
//   node tools/shoot.mjs tools/drivers/collection-test.mjs <outDir>
import { loadIn } from './integration-a.mjs';

const W = 'window.LF.game.overworld';
const M = (m) => `window.LF?.game.mode === '${m}'`;
const inZone = (z) => `${M('overworld')} && ${W}.zone?.id === '${z}' && !!${W}.player && window.LF.game.activeScene === ${W}`;
async function gameWait(page, h, secs) {
  const t0 = await page.evaluate(`${W}._time`);
  await h.waitFor(`${W}._time > ${t0 + secs}`, 120000, 250);
}

export async function run(page, h) {
  if (!await loadIn(page, h)) { console.log('COLL RESULT: FAIL (load)'); return; }
  await h.waitFor(inZone('brighthollow'), 60000, 300);
  await page.evaluate(`(window.__toasts = [], window.LF.bus.on('notify', (p) => window.__toasts.push(p?.text)))`);
  let ok = true;

  // 1) milestones
  const ms = await page.evaluate(`(async () => {
    const { G, markCodex } = await import('/src/core/state.js');
    const { SPECIES_LIST } = await import('/src/data/creatures.js');
    const before = G.bag.glazed_charm ?? 0;
    SPECIES_LIST.slice(9, 13).forEach((id) => { G.codex[id] = 'caught'; });
    markCodex(SPECIES_LIST[13], 'caught');                     // the 5th
    await new Promise((r) => setTimeout(r, 300));
    const after5 = G.bag.glazed_charm ?? 0;
    SPECIES_LIST.slice(14, 28).forEach((id) => { G.codex[id] = 'caught'; });
    markCodex(SPECIES_LIST[28], 'caught');                     // the 20th: 10, 15 and 20 at once
    await new Promise((r) => setTimeout(r, 300));
    return JSON.stringify({ glazed: [before, after5], flags: Object.keys(G.flags).filter((f) => f.startsWith('codex_')), starwoven: G.bag.starwoven_charm ?? 0 });
  })()`).then(JSON.parse);
  const t1 = await page.evaluate(`window.__toasts.splice(0)`);
  console.log('COLL milestones:', JSON.stringify(ms), '| toasts:', t1.length);
  if (ms.glazed[1] - ms.glazed[0] !== 3 || !ms.flags.includes('codex_gleam_lens') || !ms.flags.includes('codex_ms_20')) ok = false;
  await h.press('KeyC');
  await h.waitFor(`!!document.querySelector('.menu-hub.open .codex-root')`, 20000, 200);
  await h.sleep(900);
  const hdr = await page.evaluate(`JSON.stringify({ pips: [...document.querySelectorAll('.cms-pip')].map((p) => p.textContent + (p.classList.contains('claimed') ? '✓' : '')), next: document.querySelector('.cms-next')?.textContent })`);
  console.log('COLL codex header:', hdr);
  await h.shot('codex-milestones');
  await h.press('Escape'); await h.sleep(400); await h.press('Escape'); await h.sleep(600);

  // 2) gleaming roamers: make every body built on this visit gleam
  await page.evaluate(`window.__rnd = Math.random; Math.random = () => 0.004`);
  page.evaluate(`window.LF.game.enterOverworld('dawnmeadow')`).catch(() => {});
  await h.waitFor(inZone('dawnmeadow'), 120000, 300);
  await h.waitFor(`(${W}.wildlife?.census?.().pending ?? 1) === 0`, 120000, 300);
  await page.evaluate(`Math.random = window.__rnd`);
  for (let i = 0; i < 4; i++) { await h.press('Enter'); await h.sleep(250); }
  const c = await page.evaluate(`JSON.stringify(${W}.wildlife.census())`).then(JSON.parse);
  const g = c.list.find((r) => r.gleaming && r.temper === 'bold' && r.state !== 'sleep') ?? c.list.find((r) => r.gleaming);
  console.log(`COLL gleaming roamers: ${c.list.filter((r) => r.gleaming).length}/${c.built}; testing ${g?.id} (${g?.temper}, ${g?.state})`);
  if (!g) { console.log('COLL RESULT: FAIL (no gleaming roamer)'); return; }
  await page.evaluate(`${W}.player.teleport(${g.x + 7}, ${g.z}, Math.atan2(${-7}, 0)); ${W}.cameraRig.recenter()`);
  await gameWait(page, h, 1.2);
  const herald = await h.waitFor(`(window.__toasts ?? []).some((t) => /gleams nearby/.test(t))`, 30000, 300);
  await h.shot('gleaming-roamer');
  // challenge it (E within reach) and read the battle's hint
  await page.evaluate(`for (const m of window.LF.G.party) { m.hp = m.maxHp; m.status = null; }`);
  await page.evaluate(`${W}.player.teleport(${g.x + 1.8}, ${g.z}, Math.atan2(-1.8, 0))`);
  await gameWait(page, h, 0.4);
  await h.press('KeyE');
  const fought = await h.waitFor(M('battle'), 60000, 300);
  const hint = await h.waitFor(`[...document.querySelectorAll('.bui-hint')].map((e) => e.textContent).join(' ') || ''`, 30000, 300);
  console.log(`COLL herald toast ${!!herald}; battle ${!!fought}; battle hint "${hint}"`);
  await h.sleep(2500);
  await h.shot('gleaming-battle');
  if (!herald || !fought || !/gleaming/i.test(hint ?? '')) ok = false;
  for (let i = 0; i < 160; i++) { await h.press('Enter'); await h.sleep(700); if (await page.evaluate(M('overworld'))) break; }
  for (let i = 0; i < 6; i++) { await h.press('Enter'); await h.sleep(300); }
  await h.waitFor(`window.LF.game.activeScene === ${W}`, 60000, 300);
  // a gleaming catch is remembered
  const gl = await page.evaluate(`(window.LF.bus.emit('battle:end', { result: { outcome: 'caught', caught: { speciesId: 'pipwing', shiny: true } } }), !!window.LF.G.flags.gleam_pipwing)`);
  console.log('COLL gleaming catch remembered:', gl);
  if (!gl) ok = false;

  // 3) shrine play in Brighthollow
  page.evaluate(`window.LF.game.enterOverworld('brighthollow')`).catch(() => {});
  await h.waitFor(inZone('brighthollow'), 120000, 300);
  for (let i = 0; i < 4; i++) { await h.press('Enter'); await h.sleep(250); }
  const res0 = await page.evaluate(`JSON.stringify(window.LF.G.party.map((m) => m.resonanceXp))`);
  await page.evaluate(`${W}.player.teleport(0, 0.3, Math.PI); ${W}.cameraRig.recenter()`); // within reach of the plaza shrine
  await gameWait(page, h, 0.6);
  await h.press('KeyE');
  const out = await h.waitFor(`(${W}.shrinePlay?.count ?? 0) >= 3`, 60000, 300);
  await gameWait(page, h, 2.5);
  const res1 = await page.evaluate(`JSON.stringify(window.LF.G.party.map((m) => m.resonanceXp))`);
  console.log(`COLL shrine play: ${await page.evaluate(`${W}.shrinePlay.count`)} Kindred out; resonance XP ${res0} -> ${res1}`);
  await page.evaluate(`${W}.player.teleport(0, 6.5, Math.PI); ${W}.cameraRig.recenter()`);
  await gameWait(page, h, 1.5);
  await h.shot('shrine-play');
  await page.evaluate(`${W}.player.teleport(0, 30, 0)`);
  const home = await h.waitFor(`(${W}.shrinePlay?.count ?? 1) === 0`, 60000, 300);
  console.log('COLL they head home when you walk on:', !!home);
  if (!out || !home || res0 === res1) ok = false;
  console.log('COLL RESULT:', ok ? 'PASS' : 'FAIL');
}
