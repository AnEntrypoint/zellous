import fs from 'node:fs';
import { evalPoll, wait, report, bootRoom, closeAll, WITNESS_BASE } from './voice-room-rig.mjs';
import { startBlossom } from './blossom-local.mjs';
import { wavBytes, hear, waitFor, openPane, closePane, voiceRow, listOf } from './soundboard-ui-scenario.mjs';

const BLOSSOM_PORT = Number(process.env.BLOSSOM_PORT || 7742);
const BOOM = 'builtin:boom';

const toastsOf = (p) => p.page.evaluate(() => window.__toasts.slice());
const started = (p) => p.page.evaluate(() => window.__clipEvents.length);
const caption = (p) => p.page.evaluate(() => (document.querySelector('.ds-g3-sbwait') || {}).textContent || '');
const clickRow = (p, label) => p.page.evaluate((l) => { const el = [...document.querySelectorAll('.ds-g3-sboard [role="button"]')].find((x) => x.textContent.includes(l)); if (!el) return false; el.click(); return true; }, label);
const history = (p) => p.page.evaluate(() => [...document.querySelectorAll('.ds-g3-sbm-hrow')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()));
const forge = (p, key, sha, createdAt = 0) => p.page.evaluate(async ({ key, sha, createdAt }) => {
  const ww = window.__zellous.wireweave; const s = window.nostrVoice.session();
  const [author, ...rest] = key.split(':');
  const sig = await ww.auth.sign({ kind: 30078, created_at: createdAt || Math.floor(Date.now() / 1000), tags: [['d', 'zellous-sound:' + s.roomId], ['s', window.state.currentServerId]], content: JSON.stringify({ v: 1, id: rest.join(':'), author, sha }) });
  ww.pool.publish(sig);
}, { key, sha, createdAt });
const volumeWatch = (p, pk, ms) => p.page.evaluate(async ({ pk, ms }) => {
  const els = () => [...document.querySelectorAll('audio[data-voice-peer]')].filter((e) => e.dataset.voicePeer === pk);
  const base = Math.max(...els().map((e) => e.volume));
  let min = base; const end = performance.now() + ms;
  while (performance.now() < end) { for (const e of els()) min = Math.min(min, e.volume); await new Promise((r) => setTimeout(r, 100)); }
  return { base: +base.toFixed(2), min: +min.toFixed(2), final: els().map((e) => +e.volume.toFixed(2)) };
}, { pk, ms });

export const soundboardPlusScenario = async () => {
  console.log('--- sbplus: anti-spam, volumes, history, mod mute, keyboard, import and export' + (WITNESS_BASE ? ' on ' + WITNESS_BASE : ' (local rig)'));
  const blossom = WITNESS_BASE ? null : startBlossom(BLOSSOM_PORT);
  const { peers } = await bootRoom(2);
  const [A, B] = peers;
  try {
    for (const p of peers) {
      await evalPoll(p.page, (port) => {
        if (port) window.__zellous.wireweave.media.servers = ['http://127.0.0.1:' + port];
        window.__toasts = []; const orig = window.ui.showToast; window.ui.showToast = function (m) { window.__toasts.push(String(m)); return orig.apply(this, arguments); };
        window.__clipEvents = []; window.nostrVoice.session().addEventListener('clip-started', () => window.__clipEvents.push(Date.now()));
        window.nostrVoice.session().setMuted(true);
      }, blossom ? BLOSSOM_PORT : 0);
      await p.page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {});
    }
    await wait(1500);
    const boomSha = await A.page.evaluate(() => window.__zellous.wireweave.soundboard.list(window.state.currentServerId).find((c) => c.key === 'builtin:boom').sha256);

    await clickRow(A, 'boom');
    await wait(900);
    const cap1 = await caption(A);
    const disabled = await A.page.evaluate(() => [...document.querySelectorAll('.ds-g3-sboard [role="button"]')].every((x) => x.getAttribute('aria-disabled') === 'true'));
    report(/cooldown, ready in [123] s/.test(cap1) && disabled, 'sbplus: after a play the voice row shows the cooldown ("' + cap1 + '") and every sound is aria-disabled');
    await clickRow(A, 'airhorn');
    await wait(1000);
    const t1 = (await toastsOf(A)).filter((m) => /sound cooldown/i.test(m)).length;
    report(t1 === 1 && (await started(A)) === 1, 'sbplus: a second play during the cooldown is refused on send with a toast (' + (await toastsOf(A)).slice(-1)[0] + ') and only 1 clip started');
    const cleared = await waitFor(async () => (await caption(A)) === '', 6000);
    report(cleared !== null, 'sbplus: the cooldown caption clears after ' + cleared + ' ms');

    await wait(11000);
    await openPane(A);
    const base = Math.floor(Date.now() / 1000) + 1;
    await forge(B, BOOM, boomSha, base); await wait(500); await forge(B, BOOM, boomSha, base + 1);
    await wait(2500);
    let h1 = await history(A);
    const okRows = h1.filter((r) => /Mute sounds/.test(r) && /played boom/.test(r) && !/refused/.test(r)).length;
    const fastRows = h1.filter((r) => /refused: too fast/.test(r)).length;
    report(okRows === 1 && fastRows === 1, 'sbplus: two forged plays 0.5 s apart: the receiver accepts one and refuses one ("too fast"): ' + JSON.stringify(h1.slice(0, 3)));

    await wait(11000);
    const t0 = Date.now();
    const plan = [[A, 0], [B, 800], [A, 2600], [B, 3400], [A, 5200], [B, 6000], [A, 7800]];
    for (const [p, at] of plan) { const delay = at - (Date.now() - t0); if (delay > 0) await wait(delay); await forge(p, BOOM, boomSha); }
    await wait(2500);
    h1 = await history(A);
    const busy = h1.filter((r) => /refused: room busy/.test(r)).length;
    const accepted = h1.filter((r) => /played boom/.test(r) && !/refused/.test(r)).length;
    report(busy >= 1 && accepted >= 7, 'sbplus: the seventh play inside 10 s is refused ("room busy"), ' + busy + ' busy and ' + accepted + ' accepted rows in history');
    await wait(11000);

    const up = await A.page.evaluate(async (bytes) => {
      const sb = window.__zellous.wireweave.soundboard; const sid = window.state.currentServerId;
      const f = new File([new Uint8Array(bytes)], 'loud.wav', { type: 'audio/wav' });
      const a = await sb.addClip(sid, f, { name: 'loud tone' });
      const b = await sb.addClip(sid, new File([new Uint8Array(bytes)], 'soft.wav', { type: 'audio/wav' }), { name: 'soft tone' });
      return { a: a.id, b: b.id };
    }, [...wavBytes(1500, 2.5)]);
    await wait(1500);
    const sliderOk = await A.page.locator('.ds-g3-sbm-item[data-name="soft tone"] .ds-g3-sbm-vol').evaluate((el) => { el.value = '25'; el.dispatchEvent(new Event('change', { bubbles: true })); return true; }).catch(() => false);
    const vol = await waitFor(async () => (await listOf(B)).length > 0 && (await B.page.evaluate(() => { const c = window.__zellous.wireweave.soundboard.list(window.state.currentServerId).find((x) => x.name === 'soft tone'); return c && c.volume === 0.25; })));
    report(sliderOk && vol !== null, 'sbplus: the volume slider on a clip publishes volume 0.25 and B sees it in ' + vol + ' ms');
    await closePane(A);
    const loud = hear(B, A, 3600); await wait(300); await clickRow(A, 'loud tone'); const l = await loud;
    await wait(3000);
    const soft = hear(B, A, 3600); await wait(300); await clickRow(A, 'soft tone'); const s = await soft;
    const ratio = s.rms / l.rms;
    report(l.rms > 0.02 && ratio > 0.17 && ratio < 0.34, 'sbplus: at B the 25 percent clip measures rms ' + s.rms + ' against ' + l.rms + ' for the 100 percent clip (ratio ' + ratio.toFixed(2) + ', want about 0.25)');
    await wait(3000);

    await openPane(B);
    await B.page.locator('.ds-g3-sbm-listen').evaluate((el) => { el.value = '30'; el.dispatchEvent(new Event('change', { bubbles: true })); });
    await closePane(B);
    await wait(3000);
    const w1 = volumeWatch(B, A.pubkey, 6500); await wait(300); await clickRow(A, 'loud tone'); const v1 = await w1;
    report(Math.abs(v1.min - v1.base * 0.3) < 0.02 && v1.final.every((x) => Math.abs(x - v1.base) < 0.01), 'sbplus: with B\'s clip volume at 30 percent B\'s audio element for A drops from ' + v1.base + ' to ' + v1.min + ' during the clip and returns to ' + v1.final.join(',') + ' after');
    await wait(3000);
    await openPane(B);
    await B.page.locator('.ds-g3-set-pane .ds-g3-tgl[aria-label="hear other people\'s clips"]').click();
    await closePane(B);
    await wait(2500);
    const w2 = volumeWatch(B, A.pubkey, 6500); await wait(300); await clickRow(A, 'loud tone'); const v2 = await w2;
    report(v2.min === 0 && v2.final.every((x) => Math.abs(x - v2.base) < 0.01), 'sbplus: with "hear other people\'s clips" off B\'s element for A is silenced during the clip (' + v2.min + ') and restored (' + v2.final.join(',') + ')');
    await openPane(B);
    await B.page.locator('.ds-g3-set-pane .ds-g3-tgl[aria-label="hear other people\'s clips"]').click();
    await B.page.locator('.ds-g3-sbm-listen').evaluate((el) => { el.value = '100'; el.dispatchEvent(new Event('change', { bubbles: true })); });
    await closePane(B);
    await wait(2500);

    await openPane(A);
    const h2 = await history(A);
    report(h2.some((r) => /played loud tone/.test(r)) && h2.some((r) => /played soft tone/.test(r)), 'sbplus: Recent plays lists who played what: ' + JSON.stringify(h2.slice(0, 3)));
    const mutedBefore = await A.page.locator('.ds-g3-sbm-hrow').filter({ hasText: 'Mute sounds' }).first().getByText('Mute sounds', { exact: true }).click().then(() => true, () => false);
    const bMuted = await waitFor(async () => (await B.page.evaluate((pk) => window.__zellous.wireweave.soundboard.isPlayerMuted(window.state.currentServerId, pk), B.pubkey)));
    report(mutedBefore && bMuted !== null, 'sbplus: the owner mutes B\'s sounds from the history row and B sees it in ' + bMuted + ' ms');
    await closePane(A);
    await clickRow(B, 'boom');
    await wait(900);
    const refusal = (await toastsOf(B)).filter((m) => /moderator muted your soundboard plays/.test(m)).length;
    report(refusal === 1 && (await started(B)) === 0, 'sbplus: a muted B is refused on send ("' + (await toastsOf(B)).slice(-1)[0] + '")');
    await forge(B, BOOM, boomSha);
    await wait(2000);
    await openPane(A);
    const h3 = await history(A);
    report(h3.some((r) => /refused: muted by a moderator/.test(r)), 'sbplus: a forged play by muted B is refused on receive and logged: ' + JSON.stringify(h3.slice(0, 2)));
    await A.page.locator('.ds-g3-sbm-hrow').filter({ hasText: 'Allow sounds' }).first().getByText('Allow sounds', { exact: true }).click();
    const unm = await waitFor(async () => !(await B.page.evaluate((pk) => window.__zellous.wireweave.soundboard.isPlayerMuted(window.state.currentServerId, pk), B.pubkey)));
    report(unm !== null, 'sbplus: Allow sounds lifts the mute in ' + unm + ' ms');
    await closePane(A);
    await wait(3000);

    await A.page.evaluate(() => { window.__clipEvents.length = 0; });
    await A.page.locator('.ds-g3-sboard [role="button"]').first().focus();
    await A.page.keyboard.press('Enter');
    await wait(900);
    const k1 = await started(A);
    await wait(3200);
    await A.page.evaluate(() => document.activeElement && document.activeElement.blur());
    await A.page.keyboard.press('2');
    await wait(900);
    const k2 = await started(A);
    await wait(3200);
    await A.page.locator('.ds-g3-sboard [role="button"]').nth(2).focus();
    await A.page.keyboard.press(' ');
    await wait(900);
    const k3 = await started(A);
    report(k1 === 1 && k2 === 2 && k3 === 3, 'sbplus: Enter on a focused sound, the 2 key and Space on a focused sound each play one clip (' + [k1, k2, k3].join(',') + ')');
    const labels = await A.page.evaluate(() => [...document.querySelectorAll('.ds-g3-sboard [role="button"]')].map((x) => x.getAttribute('aria-label')));
    report(labels.length >= 6 && labels.every((l) => /^play .+/.test(l)) && /key 1/.test(labels[0]), 'sbplus: every sound has a spoken label ("' + labels[0] + '", "' + labels[1] + '")');
    await wait(3000);

    await openPane(A);
    const unnamed = await A.page.evaluate(() => [...document.querySelectorAll('.ds-g3-set-pane [role="button"], .ds-g3-set-pane input, .ds-g3-set-pane select, .ds-g3-set-pane [role="switch"]')].filter((el) => { const n = (el.getAttribute('aria-label') || el.textContent || '').trim(); return !n && !(el.closest('label') && el.closest('label').textContent.trim()); }).length);
    const lists = await A.page.evaluate(() => [...document.querySelectorAll('.ds-g3-sbm-list')].every((l) => l.getAttribute('role') === 'list' && l.getAttribute('aria-label')));
    report(unnamed === 0 && lists, 'sbplus: every control in the Soundboard pane has an accessible name (' + unnamed + ' without) and the lists are labelled lists');

    const dl = A.page.waitForEvent('download');
    await A.page.getByText('Export my clips', { exact: true }).click();
    const download = await dl;
    const exportPath = (process.env.OUT_DIR || '/tmp') + '/zellous-soundboard-export-' + Date.now() + '.json';
    await download.saveAs(exportPath);
    const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
    report(exported.format === 'zellous-soundboard' && exported.clips.length === 2 && exported.clips.every((c) => /^[0-9a-f]{64}$/.test(c.sha256) && c.url), 'sbplus: Export my clips downloads ' + download.suggestedFilename() + ' with ' + exported.clips.length + ' clips, each with url and sha256');

    if (blossom) blossom.state.refuseDeletes = true;
    for (const name of ['loud tone', 'soft tone']) {
      await A.page.locator('.ds-g3-sbm-item[data-name="' + name + '"]').getByText('Remove', { exact: true }).click();
      await A.page.getByText('Press again to remove').click();
      await wait(600);
    }
    const focused = await A.page.evaluate(() => document.activeElement && document.activeElement.id);
    report(focused === 'ds-g3-sbm-mine', 'sbplus: after Remove focus moves to the "Your clips" heading (' + focused + ')');
    const gone = await waitFor(async () => (await listOf(B)).length === 0);
    const emptyText = await A.page.evaluate(() => document.body.innerText.includes('none yet'));
    report(gone !== null && emptyText, 'sbplus: with no clips left the pane shows its empty state and B\'s board is empty');

    await A.page.setInputFiles('input[aria-label="import clips from a file"]', exportPath);
    const back = await waitFor(async () => (await listOf(B)).length === 2);
    const rep = await A.page.evaluate(() => (document.querySelector('.ds-g3-sbm-report') || {}).textContent);
    report(back !== null && /Imported 2 clips/.test(rep || ''), 'sbplus: importing the file restores both clips, B sees them in ' + back + ' ms ("' + rep + '")');

    const bad = JSON.parse(JSON.stringify(exported)); bad.clips[0].sha256 = 'f'.repeat(64);
    fs.writeFileSync(exportPath + '.bad.json', JSON.stringify(bad));
    await A.page.setInputFiles('input[aria-label="import clips from a file"]', exportPath + '.bad.json');
    const badRep = await waitFor(async () => /Skipped [12]/.test((await A.page.evaluate(() => (document.querySelector('.ds-g3-sbm-report') || {}).textContent)) || ''));
    const badText = await A.page.evaluate(() => { const r = document.querySelector('.ds-g3-sbm-report'); return { text: r.textContent, role: r.getAttribute('role') }; });
    report(badRep !== null && badText.role === 'alert' && /does not match its recorded hash/.test(badText.text), 'sbplus: a tampered import is skipped and reported as an alert ("' + badText.text.slice(0, 120) + '")');
    fs.writeFileSync(exportPath + '.junk.json', 'not json');
    await A.page.setInputFiles('input[aria-label="import clips from a file"]', exportPath + '.junk.json');
    const junk = await waitFor(async () => /not a soundboard export/.test((await A.page.evaluate(() => (document.querySelector('.ds-g3-sbm-report') || {}).textContent)) || ''));
    report(junk !== null, 'sbplus: a file that is not a board export is refused with an error state');
    const loadingSeen = await A.page.evaluate(() => window.__zellous.wireweave.soundboard.status('0'.repeat(64) + ':never'));
    report(loadingSeen === 'loading', 'sbplus: a server whose board has not answered reports status "loading" (' + loadingSeen + ')');
    const hint = await A.page.evaluate(() => document.body.innerText.includes('asks the storage host'));
    report(hint, 'sbplus: the pane explains that removal asks the storage host to delete the file');
  } finally {
    if (blossom) blossom.close();
    await closeAll(peers);
  }
};
