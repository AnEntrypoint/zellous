import { check, createRig, eventually, failed, redRun } from './term-rig.mjs';

// The forum view and removals: a post or reply its author or a moderator deletes leaves the panel of a browser that
// already shows it, and stays out after a reload; a stranger's deletion removes nothing. Two browsers by clicks over
// a relay on this host; there is no delete button for forum posts, so the deletions are signed in the pages.
if (process.argv.includes('--red')) {
  const results = [
    ['with removals ignored by the view', ['/src/forum.js', 'return this.deletions.covers({ id, userId: author, channelRefs: hex ? [hex] : [] }, this._serverOf(channelId));', 'return false;'], 'forum-reply-gone'],
    ['with anyone allowed to remove', ['/src/deletions.js', 'return authors.has(msg.userId) ||', 'return authors.size > 0 ||'], 'forum-stranger'],
    ['without listening for removals while the view is open', ['/src/forum.js', 'if (this.deletions.claim(ev)) this.refresh();', ''], 'forum-reply-gone'],
    ['without the open post following its replies', ['/bridge/forum.js', 'window.__zellous.threads?.forumChanged();', ''], 'forum-reply-seen'],
  ].map(([name, change, expect]) => redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }));
  console.log(results.every(Boolean) ? 'FORUM_DELETED_RED_OK ' + results.length : 'FORUM_DELETED_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Forum house');
  at = 'channel';
  await owner.locator('.ca-rail-channels .shead').first().click();
  await owner.getByRole('menuitem', { name: 'Create Channel' }).first().click();
  await owner.locator('#ccName').waitFor({ timeout: 8000 });
  await owner.selectOption('#ccType', 'forum');
  await owner.locator('#ccName').fill('ideas');
  await owner.locator('#ccSubmit').click();
  await owner.locator('#channelCreateModal').waitFor({ state: 'detached', timeout: 10000 });
  const ids = await rig.channelOf(owner);
  const member = await rig.joinServer(ids.server);
  const open = async (page) => { await page.locator('.ca-rail-channels a', { hasText: 'ideas' }).first().click(); await page.locator('.cm-forum').waitFor({ timeout: 15000 }); };
  const post = async (page, title) => {
    await page.getByRole('button', { name: /new post/i }).first().click();
    const box = page.locator('.modal-overlay.open');
    await box.locator('input').first().fill(title);
    await box.locator('textarea').first().fill('the body of ' + title);
    await box.locator('button[type=submit]').click();
    await box.waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
  };
  const item = (page, title) => page.locator('.cm-forum-item', { hasText: title });
  const text = (page, what) => page.getByText(what, { exact: true });
  const shown = (locator, n) => eventually(async () => (await locator.count()) === n, 20000);
  const reply = async (page, words) => { const box = page.getByPlaceholder(/^Reply/).first(); await box.waitFor({ timeout: 8000 }); await box.fill(words); await box.press('Enter'); };
  const idOf = (page, title) => page.evaluate((t) => window.nostrForum.listFor(window.state.currentChannel.id).find((p) => p.title === t).id, title);
  const replyId = (page, post, words) => page.evaluate(([p, w]) => window.nostrForum.repliesFor(p).find((r) => r.content === w).id, [post, words]);
  const remove = (page, id) => page.evaluate(async (target) => { const ww = window.__zellous.wireweave; ww.pool.publish(await ww.auth.sign({ kind: 5, created_at: Math.floor(Date.now() / 1000), tags: [['e', target]], content: 'deleted' })); }, id);

  at = 'posts';
  await open(owner);
  await open(member);
  await post(member, 'otter notes');
  await post(member, 'badger plans');
  await post(owner, 'owner words');
  check('forum-listed both browsers list the three posts', await shown(item(owner, 'otter notes'), 1) && await shown(item(owner, 'badger plans'), 1) && await shown(item(member, 'owner words'), 1));
  at = 'replies';
  await item(member, 'otter notes').first().click();
  await reply(member, 'heron reply');
  await shown(text(member, 'heron reply'), 1);
  await reply(member, 'stoat reply');
  await shown(text(member, 'stoat reply'), 1);
  await item(owner, 'otter notes').first().click();
  check('forum-reply-seen opening a post shows the replies others wrote', await shown(text(owner, 'heron reply'), 1) && await shown(text(owner, 'stoat reply'), 1));
  at = 'typed';
  await member.getByPlaceholder(/^Reply/).first().fill('finch reply');
  await reply(owner, 'crow reply');
  await shown(text(member, 'crow reply'), 1);
  await member.getByPlaceholder(/^Reply/).first().press('Enter');
  check('forum-typed a reply being typed is still sent after the panel redraws for another\u2019s', await shown(text(owner, 'finch reply'), 1));
  const otter = await idOf(member, 'otter notes');
  const heron = await replyId(member, otter, 'heron reply');
  const stoat = await replyId(member, otter, 'stoat reply');
  at = 'stranger';
  const stranger = await rig.open();
  await remove(stranger, stoat);
  await remove(member, await idOf(member, 'owner words'));
  await owner.waitForTimeout(3000);
  check('forum-stranger a deletion by someone who may not remove changes nothing', (await text(owner, 'stoat reply').count()) === 1 && (await item(member, 'owner words').count()) + (await member.evaluate(() => window.nostrForum.listFor(window.state.currentChannel.id).filter((p) => p.title === 'owner words').length)) > 0);
  at = 'author';
  await remove(member, heron);
  check('forum-reply-gone a reply its author deletes leaves the open post of a browser that shows it', await shown(text(owner, 'heron reply'), 0) && (await text(owner, 'stoat reply').count()) === 1);
  at = 'moderator';
  await remove(owner, await idOf(owner, 'badger plans'));
  check('forum-mod-gone a post a moderator deletes leaves the author\u2019s own list', await eventually(async () => (await member.evaluate(() => window.nostrForum.listFor(window.state.currentChannel.id).map((p) => p.title).sort().join())) === 'otter notes,owner words', 20000));
  at = 'reload';
  await owner.reload();
  await owner.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await owner.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'ideas'), ids.server, { timeout: 30000 });
  await open(owner);
  await shown(item(owner, 'otter notes'), 1);
  await owner.waitForTimeout(2000);
  await item(owner, 'otter notes').first().click();
  await shown(text(owner, 'stoat reply'), 1);
  check('forum-reload after a reload what was deleted is still gone and the rest is there', (await item(owner, 'badger plans').count()) === 0 && (await text(owner, 'heron reply').count()) === 0 && (await text(owner, 'stoat reply').count()) === 1 && (await item(owner, 'owner words').count()) === 1);
  check('forum-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('forum-run reached the end', false, 'at ' + at + ': ' + String(e && e.message || e).split('\n')[0].slice(0, 500));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'FORUM_DELETED_FAIL ' + failed.length : 'FORUM_DELETED_OK');
process.exit(failed.length ? 1 : 0);
