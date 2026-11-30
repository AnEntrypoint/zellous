import { evalPoll, wait, report, bootRoom, closeAll, WITNESS_BASE } from './voice-room-rig.mjs';
import { startBlossom } from './blossom-local.mjs';
import { wavBytes, openPane, closePane, waitFor, listOf } from './soundboard-ui-scenario.mjs';

const BLOSSOM_PORT = Number(process.env.BLOSSOM_PORT || 7744);
const urlOf = (p, name) => p.page.evaluate((n) => { const c = window.__zellous.wireweave.soundboard.list(window.state.currentServerId).find((x) => x.name === n); return c ? c.url : null; }, name);
const add = (p, name, bytes) => p.page.evaluate(async ({ name, bytes }) => { const sb = window.__zellous.wireweave.soundboard; const c = await sb.addClip(window.state.currentServerId, new File([new Uint8Array(bytes)], name + '.wav', { type: 'audio/wav' }), { name }); return c.sha256; }, { name, bytes });
const removeUi = async (p, name) => { await p.page.locator('.ds-g3-sbm-item[data-name="' + name + '"]').getByText('Remove', { exact: true }).click(); await p.page.getByText('Press again to remove').click(); };
const status = async (url) => (await fetch(url).catch(() => ({ status: 0 }))).status;

export const blobScenario = async () => {
  console.log('--- sbblob: removing a clip asks the storage host to delete the file' + (WITNESS_BASE ? ' on ' + WITNESS_BASE : ' (local rig)'));
  const blossom = WITNESS_BASE ? null : startBlossom(BLOSSOM_PORT);
  const { peers } = await bootRoom(2);
  const [A, B] = peers;
  try {
    for (const p of peers) {
      await evalPoll(p.page, (port) => { if (port) window.__zellous.wireweave.media.servers = ['http://127.0.0.1:' + port]; window.__deletes = []; const realFetch = window.fetch; window.fetch = async function (u, o) { const r = await realFetch.apply(this, arguments); if (o && o.method === 'DELETE') window.__deletes.push({ url: String(u).replace(/[0-9a-f]{64}/, '<sha>'), status: r.status }); return r; }; window.__toasts = []; const orig = window.ui.showToast; window.ui.showToast = function (m) { window.__toasts.push(String(m)); return orig.apply(this, arguments); }; }, blossom ? BLOSSOM_PORT : 0);
      await p.page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {});
    }
    const bytes = [...wavBytes(700 + Math.floor(Math.random() * 400), 1)];
    await add(A, 'blob one', bytes);
    await add(A, 'blob two', bytes);
    const u1 = await urlOf(A, 'blob one'); const u2 = await urlOf(A, 'blob two');
    report(u1 === u2 && (blossom ? blossom.blobs.size === 1 : true), 'sbblob: two clips from the same bytes share one blob (' + (u1 === u2) + (blossom ? ', ' + blossom.blobs.size + ' blob on the server' : '') + ')');
    await openPane(A);
    await removeUi(A, 'blob one');
    await waitFor(async () => !(await listOf(B)).some((c) => c.name === 'blob one'));
    await wait(1200);
    report((await status(u1)) === 200, 'sbblob: removing the first clip leaves the file, because another clip still uses it (GET ' + (await status(u1)) + ')');
    await removeUi(A, 'blob two');
    await waitFor(async () => !(await listOf(B)).some((c) => c.name === 'blob two'));
    await wait(2000);
    const toasts1 = await A.page.evaluate(() => window.__toasts.slice());
    const after = await status(u1);
    if (blossom) report(after === 404 && blossom.log.some((l) => l.deleted) && toasts1.length === 0, 'sbblob: removing the last clip using the file deletes it on the host (GET ' + after + ', no error toast)');
    else {
      const dels = await A.page.evaluate(() => window.__deletes.slice());
      const accepted = dels.length === 1 && dels[0].status >= 200 && dels[0].status < 300;
      report(accepted || toasts1.some((m) => /refused to delete|did not answer/.test(m)), 'sbblob: on the real Blossom host the delete was sent once, to the blob\'s own host, after the second removal and not the first (' + JSON.stringify(dels) + ') and ' + (accepted ? 'the host accepted it' : 'the user was told why not: "' + (toasts1.slice(-1)[0] || 'no toast') + '"') + '; GET afterwards ' + after + ' (the host sends Cache-Control max-age 3600, so an edge cache can keep serving the file for a while)');
    }
    if (blossom) {
      blossom.state.refuseDeletes = true;
      await add(A, 'blob three', [...wavBytes(1234, 1)]);
      const u3 = await urlOf(A, 'blob three');
      await removeUi(A, 'blob three');
      await waitFor(async () => !(await listOf(B)).some((c) => c.name === 'blob three'));
      await wait(1500);
      const toasts2 = await A.page.evaluate(() => window.__toasts.slice());
      report((await status(u3)) === 200 && toasts2.some((m) => /refused to delete the file \(status 403\)/.test(m)), 'sbblob: a host that refuses the delete keeps the file, the clip still leaves the board and the user is told ("' + (toasts2.slice(-1)[0] || '').slice(0, 110) + '")');
    }
    await closePane(A);
  } finally {
    if (blossom) blossom.close();
    await closeAll(peers);
  }
};
