import { evalPoll, wait, report, bootRoom, closeAll, WITNESS_BASE } from './voice-room-rig.mjs';

const waitFor = async (fn, limit = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < limit) { if (await fn()) return Date.now() - t0; await wait(250); } return null; };
const dismissNotice = (peer) => peer.page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {});
const navOf = (peer) => peer.page.evaluate(() => [...document.querySelectorAll('.ds-g3-set-nav p')].map((x) => x.textContent.trim()));
const openSettings = async (peer) => {
  await dismissNotice(peer);
  const narrow = (await peer.page.viewportSize()).width < 760;
  if (narrow) await peer.page.evaluate(() => { window.stateSignals.mobileMenuOpen.value = true; });
  await peer.page.locator('.ds-g3-ibtn[aria-label="user settings"]').click();
  await peer.page.waitForSelector('.ds-g3-set', { timeout: 8000 });
};
const openRadio = async (peer) => {
  await openSettings(peer);
  const narrow = (await peer.page.viewportSize()).width < 760;
  if (narrow) await peer.page.locator('.ds-g3-set select[aria-label="settings section"]').selectOption({ label: 'Radio' });
  else await peer.page.locator('.ds-g3-set-nav p', { hasText: 'Radio' }).click();
  await peer.page.waitForSelector('.ds-g3-rad-card', { timeout: 8000 });
};
const closeSettings = async (peer) => { await peer.page.locator('.ds-g3-set-close').click(); await peer.page.waitForSelector('.ds-g3-set', { state: 'detached', timeout: 5000 }); };
const banner = (peer) => peer.page.evaluate(() => { const el = document.querySelector('.ds-g3-radio-on'); return el ? el.textContent.trim() : null; });
const toasts = (peer) => peer.page.evaluate(() => window.__toasts.slice());

export const radioUiScenario = async () => {
  console.log('--- radioui: per-channel radio admin panel' + (WITNESS_BASE ? ' on ' + WITNESS_BASE : ' (local rig)'));
  const { peers } = await bootRoom(2);
  const [A, B] = peers;
  try {
    for (const p of peers) {
      await evalPoll(p.page, () => {
        window.__toasts = []; const orig = window.ui.showToast; window.ui.showToast = function (m) { window.__toasts.push(String(m)); return orig.apply(this, arguments); };
        window.__radioEvents = [];
        const s = window.nostrVoice.session();
        window.__zellous.wireweave.pool.subscribe('radio-witness', [{ kinds: [30078], '#d': ['zellous-radio:' + s.roomId], limit: 20 }], (e) => window.__radioEvents.push({ pubkey: e.pubkey, tags: e.tags, content: e.content, id: e.id }));
        s.setMuted(true);
      });
    }
    await wait(1200);
    const navA = await (async () => { await openSettings(A); return navOf(A); })();
    const navB = await (async () => { await openSettings(B); return navOf(B); })();
    await closeSettings(B);
    report(navA.includes('Radio') && navA.includes('Soundboard') && !navB.includes('Radio') && navB.includes('Soundboard'), 'radioui: the Radio pane is listed for the owner and not for the member (A: ' + navA.filter((n) => /Radio|Soundboard/.test(n)).join(', ') + '; B: ' + navB.filter((n) => /Radio|Soundboard/.test(n)).join(', ') + ')');

    await openRadio(A).catch(async () => { await A.page.locator('.ds-g3-set-nav p', { hasText: 'Radio' }).click(); });
    const card = A.page.locator('.ds-g3-rad-card[data-channel="voice-one"]');
    report(await card.count() === 1, 'radioui: the panel has one card per voice channel (voice-one)');

    await card.locator('.ds-g3-rad-url').fill('not a url');
    await card.locator('.ds-g3-rad-url').press('Enter');
    await card.locator('.ds-g3-rad-url').blur();
    const bad = await waitFor(async () => (await toasts(A)).some((m) => /valid http/.test(m)));
    report(bad !== null, 'radioui: an invalid address is refused with a toast (' + (await toasts(A)).slice(-1)[0] + ')');
    await card.locator('.ds-g3-tgl').click();
    const noUrl = await waitFor(async () => (await toasts(A)).some((m) => /station address before turning/.test(m)));
    report(noUrl !== null, 'radioui: turning the radio on with no address is refused (' + (await toasts(A)).slice(-1)[0] + ')');
    const before = (await A.page.evaluate(() => window.__radioEvents.length));
    report(before === 0, 'radioui: neither refusal published an event (' + before + ' events)');

    await card.locator('.ds-g3-rad-name').fill('Test FM');
    await card.locator('.ds-g3-rad-name').blur();
    await card.locator('.ds-g3-rad-url').fill('http://127.0.0.1:9/stream.mp3');
    await card.locator('.ds-g3-rad-url').blur();
    await card.locator('.ds-g3-rad-vol').evaluate((el) => { el.value = '40'; el.dispatchEvent(new Event('change', { bubbles: true })); });
    await card.locator('.ds-g3-tgl').click();
    const evs = await waitFor(async () => (await B.page.evaluate(() => window.__radioEvents.length)) >= 4);
    const last = await B.page.evaluate(() => window.__radioEvents.slice().sort((x, y) => 0).pop());
    const all = await B.page.evaluate(() => window.__radioEvents.map((e) => JSON.parse(e.content)));
    const final = all.find((c) => c.on === true && c.volume === 0.4);
    report(!!final && final.url === 'http://127.0.0.1:9/stream.mp3' && final.name === 'Test FM' && final.v === 1, 'radioui: B sees a radio event with {v:1,on:true,url,name:"Test FM",volume:0.4} (' + JSON.stringify(final) + ')');
    const tagInfo = await B.page.evaluate((a) => { const e = window.__radioEvents.find((x) => x.pubkey === a); return e ? { d: e.tags.find((t) => t[0] === 'd')[1], s: (e.tags.find((t) => t[0] === 's') || [])[1] || null, pubkey: e.pubkey } : null; }, A.pubkey);
    report(!!tagInfo && /^zellous-radio:zellous[0-9a-f]{16}$/.test(tagInfo.d) && !!tagInfo.s && tagInfo.pubkey === A.pubkey, 'radioui: the event is kind 30078 signed by A with d=' + (tagInfo && tagInfo.d.slice(0, 22)) + '... and an s tag (' + (tagInfo && tagInfo.s && tagInfo.s.slice(0, 12)) + '...)');
    const cardRoom = await A.page.evaluate(() => (document.querySelector('.ds-g3-rad-card[data-channel="voice-one"]') || {}).dataset && document.querySelector('.ds-g3-rad-card[data-channel="voice-one"]').dataset.roomId);
    report(!!tagInfo && cardRoom === tagInfo.d.replace('zellous-radio:', ''), 'radioui: the card shows the room id ' + cardRoom + ' and it is the id in the event d tag the bridge reads');
    const bBanner = await waitFor(async () => /Test FM is playing in voice-one/.test((await banner(B)) || ''));
    const aBanner = await banner(A);
    report(bBanner !== null, 'radioui: B\'s voice view shows "' + (await banner(B)) + '"');
    await closeSettings(A);

    const forged = await B.page.evaluate(async () => {
      const ww = window.__zellous.wireweave; const s = window.nostrVoice.session();
      const sig = await ww.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000) + 5, tags: [['d', 'zellous-radio:' + s.roomId], ['s', window.state.currentServerId]], content: JSON.stringify({ v: 1, on: false, url: 'http://127.0.0.1:9/evil.mp3', name: 'Evil FM', volume: 1 }) });
      ww.pool.publish(sig);
      return sig.id;
    });
    await wait(2500);
    const afterForged = await banner(A);
    report(/Test FM is playing/.test(afterForged || ''), 'radioui: a radio event forged by member B is ignored by A (banner still "' + afterForged + '")');

    const radioButtons = (peer) => peer.page.evaluate(() => [...document.querySelectorAll('.ds-g3-vchat')].map((el) => el.textContent.trim()).filter((t) => /radio/i.test(t)));
    const bOffered = await radioButtons(B);
    const refused = await B.page.evaluate(async () => { try { const ww = window.__zellous.wireweave; await ww.modules.protocolFor('voice-rooms').createVoiceRooms({ relayPool: ww.pool, auth: ww.auth, roles: ww.roles }).setRadio(window.state.currentServerId, 'voice-one', { on: false }); return 'accepted'; } catch (e) { return e.message; } });
    report(bOffered.length === 0 && /Only an admin/.test(refused), 'radioui: a member is offered no radio button and the call is refused (' + JSON.stringify(bOffered) + ', ' + refused + ')');

    await A.page.evaluate(() => [...document.querySelectorAll('.ds-g3-vchat')].find((el) => /radio/i.test(el.textContent)).click());
    const off = await waitFor(async () => (await banner(B)) === null);
    report(off !== null, 'radioui: A pressing Stop radio in the voice view clears B\'s banner in ' + off + ' ms');

    await A.page.setViewportSize({ width: 390, height: 800 });
    await openRadio(A);
    const fit = await A.page.evaluate(() => {
      const pane = document.querySelector('.ds-g3-set-pane');
      const over = [...pane.querySelectorAll('.ds-g3-rad-card, .ds-g3-rad-card input, .ds-g3-rad-card .ds-g3-tgl')].filter((el) => { const r = el.getBoundingClientRect(); return r.right > window.innerWidth + 1 || r.left < -1; }).length;
      return { overflowing: over, paneScroll: pane.scrollWidth - pane.clientWidth, doc: document.documentElement.scrollWidth - window.innerWidth };
    });
    report(fit.overflowing === 0 && fit.paneScroll <= 1 && fit.doc <= 1, 'radioui: at 390 px wide nothing overflows (' + JSON.stringify(fit) + ')');
  } finally {
    await closeAll(peers);
  }
};
