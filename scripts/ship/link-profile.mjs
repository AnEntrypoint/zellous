import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRig, stopRig, spawnPeer, closeAll, evalPoll, wait, report, failures, WITNESS_BASE, RELAY_PORT, require } from './voice-room-rig.mjs';
const WS = require('ws');
const ask = (url, filter, ms = 7000) => new Promise((res) => { const out = []; let ws; const done = () => { try { ws.close(); } catch {} res(out); }; try { ws = new WS(url); } catch { return res(out); } const t = setTimeout(done, ms); ws.on('open', () => ws.send(JSON.stringify(['REQ', 'a', filter]))); ws.on('message', (m) => { try { const d = JSON.parse(m); if (d[0] === 'EVENT') out.push(d[2]); if (d[0] === 'EOSE') { clearTimeout(t); done(); } } catch {} }); ws.on('error', done); });

// The page half of the bridge's /link: the owner of a Zellous account puts the code from /link into About, the bridge
// reads the newest profile (kind 0) of that key and links it; putting discord-unlink:<id> there removes the link.
// The bridge's own IdentityLinks (zellous-discord's build, never changed) judges the profile the page published.
if (WITNESS_BASE) { console.log('LINK_PROFILE_NOT_RUN: local rig only (it publishes profiles)'); process.exit(0); }
const ZD = process.env.ZELLOUS_DISCORD_DIR || '/config/workspace/zellous-discord';
if (!fs.existsSync(ZD + '/dist/live/identity-links.js')) { console.log('LINK_PROFILE_NOT_RUN: no zellous-discord build at ' + ZD); process.exit(0); }
const { IdentityLinks, unlinkWord } = await import(ZD + '/dist/live/identity-links.js');
const DISCORD = '123456789012345678';
await startRig();
const A = await spawnPeer('A', {});
try {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'link-profile-'));
  const links = new IdentityLinks(state);
  const asked = links.ask(DISCORD, A.pubkey);
  report(asked.ok, 'link-ask the bridge asks for a code for this key');
  const relay = 'ws://127.0.0.1:' + RELAY_PORT;
  const newest = async () => (await ask(relay, { authors: [A.pubkey], kinds: [0], limit: 5 })).sort((x, y) => y.created_at - x.created_at)[0];
  const openAbout = async () => {
    await A.page.evaluate(() => { document.querySelector('#frSkip') && document.querySelector('#frSkip').click(); });
    await A.page.locator('.ds-g3-ibtn[aria-label="user settings"]').click({ timeout: 8000 });
    await A.page.waitForSelector('.ds-g3-set', { timeout: 8000 });
    const nav = await A.page.evaluate(() => [...document.querySelectorAll('.ds-g3-set-nav p')].map((x) => x.textContent.trim()));
    await A.page.locator('.ds-g3-set-nav p', { hasText: nav.find((n) => /^profiles?$/i.test(n)) }).first().click();
    await A.page.waitForSelector('textarea[placeholder^="tell people"]', { timeout: 8000 });
  };
  const about = A.page.locator('textarea[placeholder^="tell people"]');
  const saveAbout = async (text) => {
    const before = (await newest())?.created_at || 0;
    await about.fill(text);
    await about.blur();
    for (let i = 0; i < 60; i += 1) { const e = await newest(); if (e && e.created_at >= before && e.content.includes(text.slice(0, 12)) && JSON.parse(e.content).about === text) return e; await wait(500); }
    return null;
  };
  await openAbout();
  if (process.env.DUMP) console.log(JSON.stringify(await A.page.evaluate(() => [...document.querySelectorAll('textarea')].map((t) => t.placeholder + '|' + t.className + '|' + (t.offsetParent ? 'vis' : 'hid')))), JSON.stringify(await A.page.evaluate(() => [...document.querySelectorAll('.ds-g3-set-nav p')].map((x) => x.textContent))));
  const first = await saveAbout('hello there ' + asked.code);
  report(!!first, 'link-save the page published the About text with the code in it, unchanged');
  links.read(first ? [{ pubkey: first.pubkey, created_at: first.created_at, content: first.content }] : []);
  report(links.keysOf(DISCORD).includes(A.pubkey), 'link-read the bridge links the key from the profile the page published');
  await wait(1200);
  const second = await saveAbout('hello there ' + unlinkWord(DISCORD));
  report(!!second && second.created_at > (first?.created_at || 0), 'link-save editing About to the unlink word published a newer profile');
  links.read(second ? [{ pubkey: second.pubkey, created_at: second.created_at, content: second.content }] : []);
  report(!links.keysOf(DISCORD).includes(A.pubkey), 'link-revoke the bridge removes the link when the profile carries the unlink word');
  const long = 'x'.repeat(150) + ' ' + links.ask(DISCORD, A.pubkey).code;
  const lone = await saveAbout(long);
  report(!lone, 'link-limit a code past the 190 character About limit is not published whole (' + long.length + ' characters), so the page must keep room for it');
  console.log('      the About box holds ' + (await about.inputValue()).length + ' of ' + long.length + ' characters');
} catch (e) { report(false, 'link-profile reached the end: ' + String(e.stack || e).split('\n').slice(0, 3).join(' | ')); }
finally { try { await closeAll([A]); } catch {} stopRig(); }
console.log(failures.length ? 'LINK_PROFILE_FAIL ' + failures.length : 'LINK_PROFILE_OK');
process.exit(failures.length ? 1 : 0);
