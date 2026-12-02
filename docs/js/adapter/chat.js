import { trait } from '../modules/registry.js';
import { composerLock, LOCK_DM, resolveAuthor } from './frame.js';
import { pollsFor } from '../features/polls.js';
import { runCommand } from '../features/commands.js';
import { unfurlText } from '../features/unfurl.js';
import { toggleSaved } from '../features/saved.js';
import { addReminder } from '../features/reminders.js';
import { createDraftStore } from '../features/drafts.js';

const nameOf = (pk) => (window.chat && window.chat.resolveProfile(pk)) || String(pk || '').slice(0, 8);

const lastJoinOf = (uid) => {
  const mem = window.nostrMembership;
  const list = (window.chat && window.chat.messages) || [];
  for (let i = list.length - 1; i >= 0; i--) if (list[i].userId === uid && mem.parseJoin(list[i].content)) return list[i].id;
  return null;
};

const membershipView = (m, base) => {
  const mem = window.nostrMembership;
  const st = window.state || {};
  if (!mem) return null;
  const join = mem.parseJoin(m.content);
  if (join) return { ...base, type: 'system', sys: { name: nameOf(m.userId), text: join, userId: m.userId, canWave: m.userId !== st.nostrPubkey && lastJoinOf(m.userId) === m.id } };
  const wave = mem.parseWave(m.content);
  if (wave) return { ...base, content: '👋 waves at ' + nameOf(wave) };
  const inv = mem.parseInvite(m.content);
  if (!inv) return null;
  if (window.serverManager) window.serverManager.watchTombstone(inv.serverId);
  const here = inv.serverId === st.currentServerId;
  const members = here ? (st.roomMembers || []) : null;
  return { ...base, invite: { name: inv.name, color: inv.color, valid: inv.valid, deleted: (st.deletedServers || []).includes(inv.serverId), serverId: inv.serverId, joined: (st.servers || []).some((x) => x && x.id === inv.serverId), online: members ? members.filter((x) => x.online !== false).length : null, members: members ? members.length : null } };
};

export function buildChat({ v, S, call }) {
  const drafts = createDraftStore();
  const draftKey = () => (window.state.nostrPubkey || '').slice(0, 16) + (window.state.homeMode ? '|dm|' + (v('activeDmPeer', null) || '') : '|ch|' + (window.state.currentServerId || '') + '|' + ((v('currentChannel', null) || {}).id || ''));
  const setDraft = (key, val) => { drafts.set(key, val); if (key === draftKey() && S.chatInputValue) S.chatInputValue.value = val; };
  const reminderOrigin = () => {
    const ch = window.state.homeMode ? null : v('currentChannel', null);
    return ch && ch.id ? { channelId: ch.id, channelName: ch.name, serverId: window.state.currentServerId } : {};
  };
  return {
    snapshot(f) {
      const { dm, curr, pageData, lock } = f;
      return {
        pageHtml: pageData ? pageData.html : '',
        pageAuthor: pageData && pageData.author
          ? ((window.chat && window.chat.resolveProfile(pageData.author)) || (window.auth && window.auth.npubShort(pageData.author)) || '')
          : '',
        pageUpdatedAt: pageData ? pageData.updatedAt : 0,
        composerLockedReason: lock ? lock.reason : '',
        composerLockedNope: !!(lock && lock.permission),
        typingUsers: dm ? [] : (window.chat && window.chat.typingPubkeys ? window.chat.typingPubkeys() : []).map((pk) => nameOf(pk)),
        stickerBase: new URL('../assets/stickers/', location.href).href,
        newAt: curr && window.nostrUnread ? window.nostrUnread.boundaryFor(curr.id) : null,
        recap: (() => {
          const since = curr && window.nostrUnread ? window.nostrUnread.boundaryFor(curr.id) : null;
          if (!since || dm) return [];
          const me = window.state && window.state.nostrPubkey;
          return ((window.chat && window.chat.messages) || []).filter((m) => m.type !== 'system' && m.userId !== me && m.timestamp / 1000 > since).slice(-20).map((m) => ({ id: m.id, name: nameOf(m.userId), content: m.content }));
        })(),
        messages: (dm ? dm.messages : ((window.chat && window.chat.messages) || v('chatMessages', []))).filter((m) => !v('chatSearch', '') || String(m.content || '').toLowerCase().includes(String(v('chatSearch', '')).toLowerCase())).map((m) => {
          const rx = window.nostrReactions && m.id ? window.nostrReactions.getFor(m.id) : [];
          const base = rx.length ? { ...m, reactions: rx.map((r) => ({ emoji: r.content, count: r.count, you: r.mine, users: r.users })) } : m;
          const mv = membershipView(m, base);
          if (mv) return mv;
          const p = pollsFor([m])[0];
          if (!p || !window.nostrPolls) return base;
          const t = window.nostrPolls.tally(p.id, p.options.length);
          window.nostrPolls.subscribe(p.id);
          return { ...base, poll: { id: p.id, question: p.question, options: p.options, counts: t.counts, total: t.total, mine: t.mine } };
        }),
        chatInputValue: (v('chatInputValue', ''), v('currentChannel', null), v('activeDmPeer', null), drafts.get(draftKey())),
        replyTarget: v('replyTarget', null),
        threadPanelOpen: v('threadPanelOpen', false),
        activeThreadId: v('activeThreadId', null),
        threads: v('threads', []),
        resolveAuthor,
      };
    },
    actions: {
      send: (raw, opts) => call(() => {
        const key = draftKey();
        const st = window.state;
        const cmd = runCommand(raw, nameOf(st.nostrPubkey), {
          messages: window.chat ? window.chat.messages : [],
          pubkey: st.nostrPubkey,
          nameOf,
          servers: st.servers || [],
          currentServerId: st.currentServerId,
          inviteContent: (sv) => window.nostrMembership.inviteContent(sv.id, sv.name, sv.iconColor),
        });
        if (cmd.notice) { window.ui.showToast(cmd.notice, 5000, 'info'); setDraft(key, ''); return; }
        if (cmd.remind) {
          addReminder(cmd.remind.minutes, { text: cmd.remind.text, ...reminderOrigin() });
          const mins = cmd.remind.minutes;
          window.ui.showToast('Reminder set', 3000, 'info', 'in ' + (mins >= 60 ? Math.round(mins / 60) + ' h' : mins >= 1 ? Math.round(mins) + ' min' : Math.round(mins * 60) + ' s'));
          setDraft(key, '');
          return;
        }
        const text = cmd.text;
        if (window.state.homeMode) {
          const peer = v('activeDmPeer', null);
          if (!peer) { window.ui.showToast(LOCK_DM.toast, 3500, 'error'); return; }
          window.dm.send(peer, text).then(() => setDraft(key, ''), (e) => window.ui.showToast('Could not send: ' + (e && e.message || 'unknown'), 4000, 'error'));
          return;
        }
        return unfurlText(text).then((previews) => window.chat.send(text, previews.length ? { ...opts, previews } : opts)).then(() => { if (S.replyTarget) S.replyTarget.value = null; setDraft(key, ''); }); }),
      retrySend: (id) => call(() => (window.state.homeMode ? window.dm.retry(id) : window.chat.retrySend(id))),
      toggleSave: (item) => call(() => toggleSaved(item)),
      markChannelRead: () => call(() => { const cur = window.state.currentChannel; if (cur) window.nostrUnread.markRead(cur.id); }),
      markUnread: (id) => call(() => {
        const list = (window.chat && window.chat.messages) || [];
        const i = list.findIndex((m) => m.id === id);
        const prev = i > 0 ? list[i - 1] : null;
        window.nostrUnread.markUnread(window.state.currentChannel.id, prev ? Math.floor(prev.timestamp / 1000) : 0);
      }),
      remindMe: (minutes, item) => call(() => { addReminder(minutes, { ...reminderOrigin(), ...item }); window.ui.showToast('Reminder set', 3000, 'info', 'in ' + (minutes >= 1440 ? '1 day' : minutes >= 60 ? (minutes / 60) + ' hour' + (minutes > 60 ? 's' : '') : minutes + ' minutes')); }),
      setInput: (val) => { if (val && !window.state.homeMode && window.chat && window.chat.sendTyping) window.chat.sendTyping(); setDraft(draftKey(), val); },
      startReply: (msg) => call(() => { if (S.replyTarget) S.replyTarget.value = msg; }),
      cancelReply: () => call(() => { if (S.replyTarget) S.replyTarget.value = null; }),
      deleteMessage: (id) => call(async () => {
        const yes = await window.ui.confirm({ title: 'Delete this message?', message: 'Relays are not required to honor deletion, and other clients may already have cached it.', confirmLabel: 'Delete', danger: true });
        if (!yes) return;
        if (S.replyTarget && S.replyTarget.value && S.replyTarget.value.id === id) S.replyTarget.value = null;
        return window.chat.deleteMessage(id)?.catch?.((e) => window.ui && window.ui.showToast && window.ui.showToast('Delete failed: ' + (e && e.message || 'unknown'), 3000, 'error'));
      }),
      resolveProfile: (id) => (window.chat && window.chat.resolveProfile && window.chat.resolveProfile(id)) || null,
      reactToMessage: (id, authorPubkey, emoji) => call(() => {
        if (!window.nostrReactions) return;
        const mine = window.nostrReactions.getFor(id).find((r) => r.mine);
        if (mine && (!emoji || mine.content === emoji)) return window.nostrReactions.unreact(id);
        return window.nostrReactions.react(id, authorPubkey, emoji || '+').catch((e) => window.ui && window.ui.showToast && window.ui.showToast('Reaction failed: ' + (e && e.message || 'unknown'), 3000, 'error'));
      }),
      attachFiles: (files) => {
        const lock = composerLock(v);
        if (lock) { window.ui.showToast(lock.toast, 3000, 'error'); return Promise.reject(new Error(lock.toast)); }
        if (window.state.homeMode) return window.dm.sendFiles(v('activeDmPeer', null), files);
        return call(() => Promise.all(Array.from(files).map((file) => window.chat.sendImage(file))));
      },
      openThread: (id) => call(() => window.__zellous.threads && window.__zellous.threads.select(id)),
      selectThread: (id) => call(() => window.__zellous.threads && window.__zellous.threads.select(id)),
      createThread: () => call(() => {
        const parentId = v('currentChannel', null)?.id;
        return window.__zellous.threads && window.__zellous.threads.create(parentId);
      }),
      closeThreadPanel: () => call(() => window.__zellous.threads && window.__zellous.threads.closePanel()),
      replyToThread: (text) => call(() => window.__zellous.threads && window.__zellous.threads.replyToForumPost(text)),
      newForumPost: () => call(() => window.channelManager && window.channelManager.showNewForumPostModal()),
      editPage: () => call(() => {
        const ch = v('currentChannel', null);
        if (!ch || !trait(ch.type, 'pageData') || !window.serverPages || !window.serverManager) return;
        const existing = (window.serverPages.getPages(ch._serverId) || []).find(p => p.slug === ch._slug);
        window.serverManager.showEditPageModal(ch._serverId, ch._slug, existing ? existing.title : ch.name, existing ? existing.html : '');
      }),
    },
  };
}
