import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

// The chat of a voice channel, by clicks, between an owner and a member against a relay on this host: it sits beside
// the room, its messages are the voice channel's own, reading it from elsewhere does not join the call, and typing
// in it neither holds the talk key nor plays a sound.
if (process.argv.includes('--red')) {
  const cases = [
    ['chat-wire', 'with a voice channel holding no history, what is said goes elsewhere', [['/modules/channel-types/index.js', "voice: true, history: true, composer: 'standard'", 'voice: true']]],
    ['chat-elsewhere', 'with a jump to the chat also joining, reading it joins the call', [['/modules/channel-types/index.js', 'if (!join || !ctx.voice) return;', 'if (!ctx.voice) return;']]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'VOICE_CHAT_RED_OK ' + cases.length : 'VOICE_CHAT_RED_FAIL');
  process.exit(all ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Voice talk');
  const ids = await rig.channelOf(owner);
  const member = await rig.joinServer(ids.server);
  const room = await owner.evaluate(() => { const c = window.state.channels.find((x) => x.type === 'voice'); return { id: c.id, name: c.name }; });
  const rail = (page, id) => page.locator('.ca-rail-channels a[data-channel="' + id + '"]').first();
  const side = (page) => page.locator('.ds-g3-vside');
  const box = (page) => side(page).locator('.ds-g3-comp textarea');
  const holds = (page, words) => side(page).locator('.ds-g3-tx', { hasText: words }).count();
  const say = async (page, words) => { await box(page).fill(words); await box(page).press('Enter'); };
  const connected = (page) => page.evaluate(() => !!window.state.voiceConnected);

  at = 'open';
  await rail(owner, room.id).click();
  await rail(member, room.id).click();
  check('chat-panel the room shows its chat beside it', await eventually(async () => (await side(owner).count()) === 1 && (await box(owner).isEnabled()) && (await owner.locator('.ds-g3-voiceroom .ds-g3-voice').count()) === 1));
  const wide = await side(owner).boundingBox();
  const stage = await owner.locator('.ds-g3-voiceroom .vx-view').boundingBox();
  check('chat-panel it sits to the side on a wide screen', !!wide && !!stage && wide.x >= stage.x + stage.width - 2 && stage.width > wide.width, JSON.stringify({ stage: stage && Math.round(stage.width), chat: wide && Math.round(wide.width) }));

  at = 'send';
  await say(owner, 'welcome to the room');
  check('chat-panel the other person in the room reads it', await eventually(async () => (await holds(member, 'welcome to the room')) === 1));
  await say(member, 'glad to be here');
  check('chat-panel and answers', await eventually(async () => (await holds(owner, 'glad to be here')) === 1));
  const wire = await owner.evaluate(async ([server, channel]) => {
    const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(server + ':' + channel)))].map((b) => b.toString(16).padStart(2, '0')).join('');
    return new Promise((resolve) => {
      const ww = window.__zellous.wireweave;
      const found = [];
      ww.pool.subscribe('witness-voice-chat', [{ kinds: [42], '#e': [hex] }], (e) => found.push(e.content));
      setTimeout(() => { ww.pool.unsubscribe('witness-voice-chat'); resolve(found); }, 2000);
    });
  }, [ids.server, room.id]);
  check('chat-wire the messages are ordinary messages of the voice channel', wire.includes('welcome to the room') && wire.includes('glad to be here'), JSON.stringify(wire));

  at = 'typing';
  if (await eventually(() => connected(member), 15000)) {
    await box(member).fill('');
    await box(member).pressSequentially('1 2 3 ');
    const live = await member.evaluate(() => !!window.state.isSpeaking || window.stateSignals.pttState?.value === 'live');
    check('chat-keys typing in the chat neither holds the talk key nor plays a sound', !live && (await box(member).inputValue()) === '1 2 3 ', 'talking ' + live);
    await box(member).fill('');
  } else check('chat-keys the member joined the call', false, JSON.stringify(await member.evaluate(() => ({ connected: window.state.voiceConnected, state: window.state.voiceConnectionState, channel: window.state.voiceChannelName, notice: window.state.voiceNotice, fsm: window.nostrVoice.session?.()?.debug?.()?.fsm, out: document.querySelector('.ds-g3-voice')?.textContent?.slice(0, 200), errors: (window.__zellous.failures || []).slice(-4) }))));

  at = 'elsewhere';
  const text = await member.evaluate(() => { const c = window.state.channels.find((x) => x.type === 'text'); return c.id; });
  await rail(member, text).click();
  await member.evaluate(() => window.nostrVoice.disconnect());
  await eventually(async () => !(await connected(member)));
  check('chat-leak the text channel does not show the room chat', await eventually(async () => (await member.locator('.ds-g3-comp textarea').count()) === 1) && (await member.locator('.ds-g3-tx', { hasText: 'welcome to the room' }).count()) === 0);
  await say(owner, 'one more while you were away');
  check('chat-unread the voice channel is marked unread from elsewhere', await eventually(async () => /(^| )unread( |$)/.test((await rail(member, room.id).getAttribute('class')) || '')));
  await member.evaluate((id) => window.ui.actions.switchChannel(window.state.channels.find((c) => c.id === id), { join: false }), room.id);
  await wait(3000);
  check('chat-elsewhere going to its chat reads it without joining the call', !(await connected(member)) && (await holds(member, 'one more while you were away')) === 1 && (await member.locator('.ds-g3-voice-out').count()) === 1);

  at = 'toggle';
  const toggle = member.locator('.ds-g3-voiceroom .ds-g3-vchat', { hasText: 'Chat' });
  await toggle.click();
  check('the chat can be closed', await eventually(async () => (await side(member).count()) === 0));
  await say(owner, 'did you see this');
  check('chat-new the button says how many arrived while it was closed', await eventually(async () => /Chat \(1\)/.test(await toggle.innerText())));
  await toggle.click();
  check('opening it again shows them', await eventually(async () => (await holds(member, 'did you see this')) === 1));

  at = 'actions';
  const first = (page, words) => side(page).locator('.ds-g3-msg', { hasText: words }).first();
  await first(member, 'welcome to the room').hover();
  await side(member).locator('button[aria-label="react \u{1F44D}"]').first().click();
  check('chat-react a reaction reaches the other person', await eventually(async () => /👍/.test(await side(owner).innerText())));
  await first(member, 'welcome to the room').hover();
  await side(member).locator('button[aria-label="Reply"]:visible').first().click();
  await say(member, 'a reply here');
  const reply = () => owner.evaluate(() => { const all = window.state.chatMessages || []; const m = all.find((x) => x.content === 'a reply here'); const to = all.find((x) => x.content === 'welcome to the room'); return !!(m && to && m.replyTo && m.replyTo.id === to.id); });
  check('chat-reply a reply is tied to the message it answers', await eventually(reply));
  await first(owner, 'welcome to the room').click({ button: 'right' });
  const items = await owner.locator('[role="menuitem"]:visible').allInnerTexts();
  check('chat-thread no thread is offered in a room chat', items.length > 0 && !items.some((t) => /thread/i.test(t)), items.join(' / ').replace(/\n/g, ' ').slice(0, 200));
  await owner.keyboard.press('Escape');
  await owner.setViewportSize({ width: 390, height: 780 });
  await wait(1000);
  const hang = await owner.locator('.ds-g3-voiceroom .ds-g3-vhang').boundingBox();
  if (hang) await owner.locator('.ds-g3-voiceroom .ds-g3-vhang').scrollIntoViewIfNeeded();
  check('chat-narrow the call controls stay reachable on a phone', !!hang && await owner.locator('.ds-g3-voiceroom .ds-g3-vhang').isVisible());
  if (process.env.SHOT_DIR) await owner.screenshot({ path: process.env.SHOT_DIR + '/voice-chat-phone-call.png' });
  await owner.setViewportSize({ width: 1440, height: 900 });

  at = 'moderate';
  const row = side(owner).locator('.ds-g3-msg', { hasText: 'glad to be here' }).first();
  await row.hover();
  await owner.evaluate(() => { const m = window.state.chatMessages.find((x) => x.content === 'glad to be here'); return window.chat.deleteMessage(m.id); });
  check('chat-moderation the owner removes a member message for everyone', await eventually(async () => (await holds(member, 'glad to be here')) === 0 && (await holds(owner, 'glad to be here')) === 0));

  at = 'narrow';
  await member.setViewportSize({ width: 390, height: 780 });
  await wait(1000);
  const under = await side(member).boundingBox();
  const above = await member.locator('.ds-g3-voiceroom .vx-view').boundingBox();
  check('chat-narrow on a phone it opens under the room, within the screen', !!under && !!above && under.y >= above.y + above.height - 2 && under.x + under.width <= 392 && (await box(member).isVisible()), JSON.stringify({ above: above && Math.round(above.height), chat: under && Math.round(under.height) }));
  if (process.env.SHOT_DIR) { await member.screenshot({ path: process.env.SHOT_DIR + '/voice-chat-phone.png' }); await owner.screenshot({ path: process.env.SHOT_DIR + '/voice-chat-wide.png' }); }
} catch (e) { check('voice-chat reached the end', false, at + ': ' + String(e?.message || e).split('\n')[0].slice(0, 300)); }
finally { await rig?.close(); }
console.log(failed.length ? 'VOICE_CHAT_FAIL ' + failed.length : 'VOICE_CHAT_OK');
process.exit(failed.length ? 1 : 0);
