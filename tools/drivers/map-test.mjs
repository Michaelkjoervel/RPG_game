// Map + fast travel: seeded save (Sigils 1-2: Dawnmeadow and Whisperwood
// shrines back-filled as attuned) → Brighthollow, M opens the map; arrows walk
// the chart to Whisperwood; Enter, Enter travels there (arrive beside its
// shrine); the map then shows the Warden there. Gloamcavern's new waystone
// shrine attunes on a rest (E). M closes the map.
//   node tools/shoot.mjs tools/drivers/map-test.mjs <outDir>
import { loadIn } from './integration-a.mjs';

const W = 'window.LF.game.overworld';
const M = (m) => `window.LF?.game.mode === '${m}'`;
const inZone = (z) => `${M('overworld')} && ${W}.zone?.id === '${z}' && !!${W}.player && window.LF.game.activeScene === ${W}`;

async function gameWait(page, h, secs) {
  const t0 = await page.evaluate(`${W}._time`);
  await h.waitFor(`${W}._time > ${t0 + secs}`, 120000, 250);
}
const info = (page) => page.evaluate(`JSON.stringify({
  open: !!document.querySelector('.menu-hub.open .map-pane'),
  name: document.querySelector('.mi-name')?.textContent,
  meta: document.querySelector('.mi-meta')?.textContent,
  quest: document.querySelector('.mi-quest:not(.hidden)')?.textContent ?? null,
  travel: document.querySelector('.map-travel')?.textContent ?? document.querySelector('.mi-note')?.textContent ?? null,
  nodes: [...document.querySelectorAll('.mc-node')].map((n) => n.dataset.id + (n.classList.contains('beyond') ? '?' : '')),
  marks: ['mk-you', 'mk-shrine', 'mk-exit', 'mk-goal', 'mk-npc'].map((c) => c + ':' + document.querySelectorAll('.' + c).length).join(' '),
})`).then(JSON.parse);

export async function run(page, h) {
  if (!await loadIn(page, h)) { console.log('MAP RESULT: FAIL (load)'); return; }
  await h.waitFor(inZone('brighthollow'), 60000, 300);
  await gameWait(page, h, 1);
  let ok = true;

  await h.press('KeyM');
  await h.waitFor(`!!document.querySelector('.menu-hub.open .map-pane')`, 20000, 200);
  await h.sleep(800);
  const a = await info(page);
  console.log('MAP open in Brighthollow:', JSON.stringify(a));
  await h.shot('map-brighthollow');
  if (!a.open || !a.nodes.includes('whisperwood') || !/mk-you:1/.test(a.marks)) ok = false;

  await h.press('ArrowRight'); await h.sleep(500);
  await h.press('ArrowUp'); await h.sleep(800);
  const b = await info(page);
  console.log('MAP selected:', JSON.stringify(b));
  await h.shot('map-whisperwood-selected');
  if (b.name !== 'Whisperwood' || !/Travel/.test(b.travel ?? '')) ok = false;

  await h.press('Enter'); await h.sleep(700);      // travel → confirm modal
  await h.shot('map-confirm');
  await h.press('Enter');                           // confirm
  const arrived = await h.waitFor(inZone('whisperwood'), 120000, 300);
  await gameWait(page, h, 1.5);
  for (let i = 0; i < 4; i++) { await h.press('Enter'); await h.sleep(300); } // any arrival beat
  const p = await page.evaluate(`({ x: ${W}.player.pos.x, z: ${W}.player.pos.z })`);
  const d = Math.hypot(p.x - 52, p.z + 35);
  console.log(`MAP fast travel: arrived ${!!arrived}, ${d.toFixed(1)} m from the Whisperwood shrine`);
  await h.shot('arrived-whisperwood');
  if (!arrived || d > 6) ok = false;

  await h.press('KeyM');
  await h.waitFor(`!!document.querySelector('.menu-hub.open .map-pane')`, 20000, 200);
  await h.sleep(800);
  const c = await info(page);
  console.log('MAP in Whisperwood:', JSON.stringify(c));
  await h.shot('map-whisperwood');
  await h.press('KeyM'); await h.sleep(600);
  const closed = await page.evaluate(`!document.querySelector('.menu-hub.open')`);
  console.log('MAP M closes it:', closed);
  if (!/mk-you:1/.test(c.marks) || !closed) ok = false;

  // Gloamcavern's new shrine: rest → attuned
  page.evaluate(`window.LF.game.enterOverworld('gloamcavern')`).catch(() => {});
  await h.waitFor(inZone('gloamcavern'), 120000, 300);
  for (let i = 0; i < 6; i++) { await h.press('Enter'); await h.sleep(300); }
  await page.evaluate(`${W}.player.teleport(-24, 3.4, Math.PI); ${W}.cameraRig.recenter()`);
  await gameWait(page, h, 1);
  await h.press('KeyE');
  const attuned = await h.waitFor(`!!window.LF.G.flags.shrine_gloamcavern`, 30000, 300);
  console.log('MAP Gloamcavern shrine attuned on rest:', !!attuned);
  await gameWait(page, h, 1);
  await h.shot('gloamcavern-shrine');
  if (!attuned) ok = false;
  console.log('MAP RESULT:', ok ? 'PASS' : 'FAIL');
}
