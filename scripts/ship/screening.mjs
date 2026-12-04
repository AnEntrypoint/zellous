import { check, createRig, eventually, failed, NT, redRun, wait } from './term-rig.mjs';

if (process.argv.includes('--red')) {
  const cases = [
    ['screen-join', 'with the join screen not asking, a person with no invite may join', [['/features/invites.js', 'return gate.required && !gate.admitted ?', 'return false ?']]],
    ['screen-receive', 'with receivers not asking, a message from someone not let in is shown', [['/src/policy/decide.js', 'if (!subject || !screened(state, subject, permission)) return bits;', 'return bits;']]],
    ['screen-lock', 'with the composer not asking, a person waiting is offered to type', [['/adapter/frame.js', "if (refused === 'not-admitted') return LOCK_ADMISSION;", '']]],
    ['screen-inviter', 'with the inviter not answering, an invited person waits for ever', [['/modules/admission/index.js', 'if (request.param.startsWith(', 'if (false && request.param.startsWith(']]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'SCREENING_RED_OK' : 'SCREENING_RED_FAIL');
  process.exit(all ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Gate');
  const ids = await rig.channelOf(owner);
  const row = (page, text) => page.locator('.ds-g3-msg', { hasText: text }).first();
  const composer = (page) => page.locator('.ds-g3-comp textarea');
  const composerText = (page) => page.evaluate(() => { const c = document.querySelector('.ds-g3-comp'); const t = c && c.querySelector('textarea'); return c ? c.innerText.replace(/\n/g, ' ') + ' [' + (t ? (t.disabled || t.readOnly ? 'locked ' : 'open ') + t.placeholder : 'no box') + ']' : 'no composer'; });
  const waiting = async (page) => /Waiting to be let in/.test(await composerText(page));
  const type = async (page, text) => { await wait(1100); await composer(page).fill(text, { timeout: 8000 }).catch(() => {}); await page.keyboard.press('Enter'); };
  const says = async (page, text) => { await type(page, text); return eventually(async () => (await row(owner, text).count()) === 1); };
  const menu = (page, label) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) });
  const serverMenu = async (page) => { await page.keyboard.press('Escape'); await page.locator('.ca-rail-servers a[aria-label="Gate"]').first().click({ button: 'right' }); await page.locator('.ds-ep-ctxmenu').first().waitFor({ timeout: 8000 }); };
  const close = (page, id) => page.locator(id + ' button', { hasText: 'Close' }).click();
  const invite = async (page) => {
    await serverMenu(page);
    await menu(page, 'Invites').click();
    await page.locator('#invitesCreate').click();
    await eventually(async () => !!(await page.locator('#invitesLink').inputValue().catch(() => '')));
    const link = await page.locator('#invitesLink').inputValue();
    await close(page, '#invitesModal');
    return new URL(link).searchParams.get('invite');
  };
  const arrive = (param) => rig.open('&room=' + encodeURIComponent(ids.server) + (param ? '&invite=' + param : ''));
  const confirm = (page) => page.locator('#joinPreviewConfirm');
  const refusal = (page) => page.locator('#joinPreviewRefusal').innerText().catch(() => '');
  const enter = async (page) => {
    await eventually(async () => await confirm(page).isEnabled().catch(() => false));
    await confirm(page).click({ timeout: 8000 });
    await page.getByRole('button', { name: 'Skip setup' }).click({ timeout: 4000 }).catch(() => {});
    await page.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'general'), ids.server, { timeout: 25000 });
    await rig.general(page).click();
    await page.locator('.ds-g3-comp').first().waitFor({ timeout: 15000 });
  };
  const keyOf = async (page) => page.evaluate(() => window.state.nostrPubkey);
  const why = async (page) => {
    const key = await keyOf(page);
    const view = (on) => on.evaluate((k) => { const ww = window.__zellous.wireweave; const id = window.state.currentServerId; const s = ww.roles.policy.state(id); return { admitted: s.admitted.has(k), screening: !!s.rules.screening, reason: ww.roles.policy.decide(id, k, 'send').reason, events: ww.roles.policy.events(id).map((e) => e.tags.find((t) => t[0] === 'd')[1].split(':')[0] + (e.tags.find((t) => t[0] === 'd')[1].endsWith(k) ? '(them)' : '')).join(' ') }; }, key);
    const stored = await Promise.all(rig.urls.map(async (url) => (await rig.stored(url, { kinds: [30078], '#d': ['zellous-admit:' + ids.server + ':' + key] })).length));
    return 'theirs ' + JSON.stringify(await view(page)) + ' owner ' + JSON.stringify(await view(owner)) + ' on relays ' + stored.join('/');
  };

  at = 'before';
  const early = await rig.joinServer(ids.server);
  check('control: before screening anyone who joins can post', await says(early, 'here before the gate'));

  at = 'turn on';
  await serverMenu(owner);
  await menu(owner, 'Who may take part').click();
  await owner.locator('#screenOn').check();
  const offered = await owner.locator('#screeningModal').innerText();
  await owner.locator('#screenSave').click();
  await owner.locator('#screeningModal').waitFor({ state: 'detached', timeout: 30000 });
  check('the owner turns screening on and is told it is not secrecy', /not secrecy/.test(offered) && /seen here now/.test(offered), offered.replace(/\n/g, ' ').slice(0, 300));
  await wait(2000);
  const since = Date.now();
  const stayed = await eventually(async () => !(await waiting(early)), 30000);
  check('someone who was already there is let in and keeps posting', stayed && (await says(early, 'still here after the gate')), 'unlocked after ' + (Date.now() - since) + ' ms ' + (await composerText(early)));

  at = 'no invite';
  const stranger = await arrive('');
  await stranger.locator('#serverJoinPreviewModal').waitFor({ timeout: 15000 });
  const told = await eventually(async () => /invite only/.test(await refusal(stranger)));
  check('screen-join without an invite the join screen refuses', told && !(await confirm(stranger).isEnabled()), await refusal(stranger));

  at = 'invited, inviter online';
  const mine = await invite(owner);
  const invited = await arrive(mine);
  await enter(invited);
  const admitted = await eventually(async () => !(await waiting(invited)), 30000) && (await says(invited, 'invited and in'));
  check('screen-inviter a person with an invite is let in while the inviter is online', admitted, (await composerText(invited)) + (admitted ? '' : ' ' + (await why(invited))));

  at = 'inviter offline';
  const theirs = await invite(early);
  await early.close();
  const later = await arrive(theirs);
  await enter(later);
  await wait(5000);
  check('screen-lock with the inviter away the person waits and the composer says so', await waiting(later), await composerText(later));
  const forced = await later.evaluate(async () => {
    const ww = window.__zellous.wireweave;
    const seen = window.state.chatMessages.find((m) => m.content === 'still here after the gate');
    const model = await new Promise((resolve) => { const found = []; ww.pool.subscribe('model', [{ ids: [seen.id] }], (e) => found.push(e)); setTimeout(() => { ww.pool.unsubscribe('model'); resolve(found[0]); }, 3000); });
    if (!model) return '';
    const signed = await ww.auth.sign({ kind: model.kind, created_at: Math.floor(Date.now() / 1000), tags: model.tags, content: 'pushed past the gate' });
    ww.pool.publish(signed);
    return signed.id;
  });
  await wait(5000);
  check('screen-receive a message a waiting person pushes out anyway is shown to nobody else', !!forced && (await row(owner, 'pushed past the gate').count()) === 0 && (await row(invited, 'pushed past the gate').count()) === 0, 'published ' + !!forced);

  at = 'staff';
  const badge = () => owner.locator('[data-admissions]').getAttribute('data-admissions', { timeout: 500 }).catch(() => '');
  check('staff are shown who is waiting', await eventually(async () => (await badge()) === '1'), 'count ' + (await badge()));
  await owner.getByRole('button', { name: 'See who is waiting' }).click({ timeout: 8000 });
  await owner.locator('#admissionList [data-joiner="' + (await keyOf(later)) + '"] button').click({ timeout: 8000 });
  const unlocked = await eventually(async () => !(await waiting(later)), 30000) && (await says(later, 'let in by staff'));
  check('after staff let them in the person can post', unlocked, (await composerText(later)) + (unlocked ? '' : ' ' + (await why(later))));

  at = 'by key';
  const strangerKey = await keyOf(stranger);
  await owner.locator('#admissionKey').fill(NT.nip19.npubEncode(strangerKey));
  await owner.locator('#admissionByKey').click();
  await wait(2500);
  await close(owner, '#admissionModal');
  await stranger.reload();
  await stranger.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await stranger.locator('#frSkip').click({ timeout: 4000 }).catch(() => {});
  await stranger.locator('#serverJoinPreviewModal').waitFor({ timeout: 15000 });
  const opened = await eventually(async () => await confirm(stranger).isEnabled().catch(() => false));
  check('a person let in by key may join without an invite', opened && !(await refusal(stranger)), await refusal(stranger));
  await enter(stranger);
  check('and may post', await says(stranger, 'let in by key'), await composerText(stranger));

  at = 'revoke';
  await serverMenu(owner);
  await menu(owner, 'Invites').click();
  const mineRow = owner.locator('#invitesList [data-code="' + mine.split('.')[1] + '"]');
  await mineRow.getByRole('button', { name: 'Revoke' }).click({ timeout: 15000 });
  await eventually(async () => /revoked/.test(await mineRow.innerText().catch(() => '')));
  await close(owner, '#invitesModal');
  const refused = await arrive(mine);
  await refused.locator('#serverJoinPreviewModal').waitFor({ timeout: 15000 });
  check('a revoked invite lets nobody new in', await eventually(async () => /revoked/.test(await refusal(refused))), await refusal(refused));
  await wait(3000);
  check('whoever it had already let in stays in', !(await waiting(invited)) && (await says(invited, 'still in after revoking')), await composerText(invited));
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'SCREENING_FAIL ' + failed.length : 'SCREENING_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
