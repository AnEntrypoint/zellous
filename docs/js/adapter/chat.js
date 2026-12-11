import { veil } from '../features/word-filter.js';
import { trait } from '../modules/registry.js';
import { composerLock, LOCK_DM, resolveAuthor } from './frame.js';
import { pollsFor } from '../features/polls.js';
import { pollCard, pollPlace } from '../features/poll-controls.js';
import { runCommand } from '../features/commands.js';
import { unfurlText } from '../features/unfurl.js';
import { toggleSaved } from '../features/saved.js';
import { addReminder } from '../features/reminders.js';
import { createDraftStore } from '../features/drafts.js';
import { annotate, completionPeople, outgoingMentions } from '../features/mentions.js';
import { reportFailure } from '../failure.js';
import { parseQuery, matches } from '../features/message-search.js';
import { messageLink } from '../features/message-link.js';
import { botCards } from '../features/bots.js';
import { isSealed } from '../features/private-channels.js';
import { recentEmoji, noteEmoji } from '../features/recent-emoji.js';

const UNDO_MS = 6000;
const THREAD_TITLE_CHARS = 32;
const THREAD_WAIT_MS = 8000;
const openMessageChannel = async (channel) => {
  window.ui.actions.switchChannel(channel, { join: false });
  const end = Date.now() + THREAD_WAIT_MS;
  while (window.chat.activeChannelId !== channel.id && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 100));
  return window.chat.activeChannelId === channel.id;
};

const nameOf = (pk) => (window.chat && window.chat.resolveProfile(pk)) || String(pk || '').slice(0, 8);

const mayModerateHere = () => {
  const ww = window.__zellous && window.__zellous.wireweave;
  const channel = window.state.currentChannel;
  return !!ww && !!channel && ww.roles.policy.decide(window.state.currentServerId, ww.auth.pubkey, 'manage-messages', { channel: channel.id }).allow;
};
const ranked = (dm, messages) => {
  if (dm || !window.serverRoles || window.serverRoles.isAdmin(window.state.currentServerId) || !mayModerateHere()) return messages;
  const ww = window.__zellous.wireweave;
  return messages.map((m) => (m.userId === ww.auth.pubkey || ww.chat.canModerate(window.state.currentServerId, m) ? m : { ...m, guarded: true }));
};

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
  const picks = new Map();
  const mentionsFor = (key, text) => { const found = outgoingMentions(text, picks.get(key)); picks.delete(key); return found; };
  const draftKey = () => (window.state.nostrPubkey || '').slice(0, 16) + (window.state.homeMode ? '|dm|' + (v('activeDmPeer', null) || '') : '|ch|' + (window.state.currentServerId || '') + '|' + ((v('currentChannel', null) || {}).id || ''));
  // Nothing typed or read in a private channel is written to this device.
  const sealedHere = () => !window.state.homeMode && isSealed(v('currentChannel', null));
  const unbuilt = (what) => window.ui.showToast(what + ' not built for private channels yet', 3000, 'info');
  const withoutText = (item) => (sealedHere() ? { ...item, text: 'a message in a private channel', channelName: 'private channel' } : item);
  const setDraft = (key, val) => { drafts.set(key, val, { keep: !(key.includes('|ch|') && key === draftKey() && sealedHere()) }); if (key === draftKey() && S.chatInputValue) S.chatInputValue.value = val; };
  // The composer empties itself on send, and the view only writes a value that differs from the last one it drew:
  // a draft is given back after the empty one has been drawn, and only if nothing new has been typed.
  const giveBack = (key, text) => requestAnimationFrame(() => requestAnimationFrame(() => { if (!drafts.get(key)) setDraft(key, text); }));
  const editFor = () => { const e = v('editTarget', null); return e && e.key === draftKey() ? e : null; };
  const endEdit = () => {
    const e = v('editTarget', null);
    if (!e) return;
    if (S.editTarget) S.editTarget.value = null;
    setDraft(e.key, e.before);
  };
  const held = new Map();
  const heldChanged = () => { if (S.heldDeletes) S.heldDeletes.value += 1; };
  const publishDelete = (id) => {
    const entry = held.get(id);
    if (entry) clearTimeout(entry);
    held.delete(id);
    return window.chat.deleteMessage(id)?.catch?.((e) => { reportFailure('Could not delete a message', e); window.ui.showToast('Delete failed: ' + (e && e.message || 'unknown'), 4000, 'error'); }).finally(heldChanged);
  };
  const undoDelete = (id) => { const entry = held.get(id); if (!entry) return; clearTimeout(entry); held.delete(id); heldChanged(); };
  let notice = null;
  const showNotice = () => {
    window.ui.showToast('Message deleted', Math.max(1000, notice.until - Date.now()), 'info', window.matchMedia && window.matchMedia('(hover: none)').matches ? 'Relays may keep copies.' : 'Relays may keep copies. Shift+delete skips this wait.', { label: 'Undo', onClick: () => undoDelete(notice.id) });
    notice.el = document.getElementById('uiToast');
    notice.away = false;
  };
  const scopeNotice = () => {
    if (!notice) return;
    if (!held.has(notice.id)) { if (!notice.away) notice.el?.remove(); notice = null; return; }
    const here = notice.key === draftKey();
    if (!here && notice.el?.isConnected) { notice.el.remove(); notice.away = true; }
    else if (here && notice.away && !document.getElementById('uiToast')) showNotice();
  };
  window.addEventListener('pagehide', () => { for (const id of [...held.keys()]) publishDelete(id); });
  const reminderOrigin = () => {
    const ch = window.state.homeMode ? null : v('currentChannel', null);
    return ch && ch.id ? { channelId: ch.id, channelName: ch.name, serverId: window.state.currentServerId } : {};
  };
  return {
    snapshot(f) {
      const { dm, curr, pageData, lock } = f;
      v('heldDeletes', 0);
      queueMicrotask(scopeNotice);
      v('historyVersion', 0);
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
          return ((window.chat && window.chat.messages) || []).filter((m) => m.type !== 'system' && m.userId !== me && m.timestamp / 1000 > since).map(veil).slice(-20).map((m) => ({ id: m.id, name: nameOf(m.userId), content: m.content }));
        })(),
        history: dm || !window.chat || !window.chat.history ? null : window.chat.history(),
        canDeleteOthers: !dm && !!window.serverRoles && (!!window.serverRoles.isAdmin(window.state.currentServerId) || mayModerateHere()),
        recentEmoji: recentEmoji(),
        canThread: !dm && !!curr && trait(curr.type, 'history') && !trait(curr.type, 'voice') && !curr.parentChannelId && !!window.channelManager && window.channelManager.canCreateThread(curr.id),
        mentionPeople: (v('accountVersion', 0), completionPeople()),
        messages: ranked(dm, annotate((dm ? dm.messages : ((window.chat && window.chat.messages) || v('chatMessages', []))).filter((m) => !held.has(m.id)).map(veil).filter((m) => !dm || !v('chatSearch', '') || matches(m, parseQuery(v('chatSearch', '')), nameOf(m.userId))).map((m) => {
          const rx = window.nostrReactions && m.id ? window.nostrReactions.getFor(m.id) : [];
          const base = rx.length ? { ...m, reactions: rx.map((r) => ({ emoji: r.content, count: r.count, you: r.mine, users: r.users })) } : m;
          const mv = membershipView(m, base);
          if (mv) return mv;
          const p = sealedHere() ? null : pollsFor([m])[0];
          if (!p || !window.nostrPolls) return base;
          const serverId = dm ? null : window.state.currentServerId;
          window.nostrPolls.subscribe(p.id, pollPlace(m, serverId, window.state.currentChannelId, p.question));
          return { ...base, poll: pollCard(p, window.nostrPolls.tally(p.id, p.options.length), serverId, nameOf) };
        }))),
        chatInputValue: (v('chatInputValue', ''), v('currentChannel', null), v('activeDmPeer', null), drafts.get(draftKey())),
        replyTarget: v('replyTarget', null),
        editTarget: editFor(),
        threadPanelOpen: v('threadPanelOpen', false),
        activeThreadId: v('activeThreadId', null),
        threads: v('threads', []),
        resolveAuthor,
        botsByKey: dm ? {} : botCards(window.state.currentServerId),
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
          addReminder(cmd.remind.minutes, withoutText({ text: cmd.remind.text, ...reminderOrigin() }));
          const mins = cmd.remind.minutes;
          window.ui.showToast('Reminder set', 3000, 'info', 'in ' + (mins >= 60 ? Math.round(mins / 60) + ' h' : mins >= 1 ? Math.round(mins) + ' min' : Math.round(mins * 60) + ' s'));
          setDraft(key, '');
          return;
        }
        const text = cmd.text;
        const editing = editFor();
        if (editing) {
          if (S.editTarget) S.editTarget.value = null;
          setDraft(key, editing.before);
          return window.chat.editMessage(editing.id, text, { mentions: mentionsFor(key, text) }).catch((e) => { setDraft(key, text); if (S.editTarget) S.editTarget.value = editing; throw e; });
        }
        if (window.state.homeMode) {
          const peer = v('activeDmPeer', null);
          if (!peer) { window.ui.showToast(LOCK_DM.toast, 3500, 'error'); return; }
          window.dm.send(peer, text).then(() => setDraft(key, ''), (e) => window.ui.showToast('Could not send: ' + (e && e.message || 'unknown'), 4000, 'error'));
          return;
        }
        const mentions = mentionsFor(key, text);
        return (sealedHere() || window.state.messagePreviewEnabled === false || window.state.pref_datasaver === true ? Promise.resolve([]) : unfurlText(text)).then((previews) => window.chat.send(text, { ...opts, ...(previews.length ? { previews } : {}), ...(mentions.length ? { mentions } : {}) })).then((sent) => { if (sent === false) { giveBack(key, text); return; } if (S.replyTarget) S.replyTarget.value = null; setDraft(key, ''); }, (e) => { giveBack(key, text); throw e; }); }),
      retrySend: (id) => call(() => (window.state.homeMode ? window.dm.retry(id) : window.chat.retrySend(id))),
      toggleSave: (item) => call(() => toggleSaved({ ...reminderOrigin(), ...withoutText(item) })),
      markChannelRead: () => call(() => { const cur = window.state.currentChannel; if (cur) window.nostrUnread.markRead(cur.id); }),
      markUnread: (id) => call(() => {
        const list = (window.chat && window.chat.messages) || [];
        const i = list.findIndex((m) => m.id === id);
        const prev = i > 0 ? list[i - 1] : null;
        window.nostrUnread.markUnread(window.state.currentChannel.id, prev ? Math.floor(prev.timestamp / 1000) : 0);
      }),
      remindMe: (minutes, item) => call(() => { addReminder(minutes, { ...reminderOrigin(), ...withoutText(item) }); window.ui.showToast('Reminder set', 3000, 'info', 'in ' + (minutes >= 1440 ? '1 day' : minutes >= 60 ? (minutes / 60) + ' hour' + (minutes > 60 ? 's' : '') : minutes + ' minutes')); }),
      setInput: (val) => { if (val && !window.state.homeMode && window.chat && window.chat.sendTyping) window.chat.sendTyping(); setDraft(draftKey(), val); },
      startReply: (msg) => call(() => { if (S.replyTarget) S.replyTarget.value = msg; }),
      cancelReply: () => call(() => { if (S.replyTarget) S.replyTarget.value = null; }),
      deleteMessage: (id, opts) => call(() => {
        if (S.replyTarget && S.replyTarget.value && S.replyTarget.value.id === id) S.replyTarget.value = null;
        if (opts && opts.fast) return publishDelete(id);
        if (held.has(id)) return;
        held.set(id, setTimeout(() => publishDelete(id), UNDO_MS));
        heldChanged();
        notice = { id, key: draftKey(), until: Date.now() + UNDO_MS };
        showNotice();
      }),
      loadOlder: () => call(() => window.chat.loadOlder()),
      pickMention: (person) => call(() => {
        const key = draftKey();
        picks.set(key, [...(picks.get(key) || []).filter((p) => p.name !== person.name), { name: person.name, pubkey: person.pubkey }]);
      }),
      startEdit: (msg) => call(() => {
        if (!msg || !S.editTarget) return;
        const key = draftKey();
        const current = editFor();
        S.editTarget.value = { id: msg.id, key, before: current ? current.before : drafts.get(key) };
        setDraft(key, msg.content);
        setTimeout(() => { const box = document.querySelector('.ds-g3-comp textarea'); if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); } }, 50);
      }),
      cancelEdit: () => call(endEdit),
      resolveProfile: (id) => (window.chat && window.chat.resolveProfile && window.chat.resolveProfile(id)) || null,
      reactToMessage: (id, authorPubkey, emoji) => call(() => {
        if (sealedHere()) return unbuilt('Reactions are');
        if (!window.nostrReactions) return;
        const mine = window.nostrReactions.getFor(id).find((r) => r.mine);
        if (mine && (!emoji || mine.content === emoji)) return window.nostrReactions.unreact(id);
        return window.nostrReactions.react(id, authorPubkey, emoji || '+').catch((e) => window.ui && window.ui.showToast && window.ui.showToast('Reaction failed: ' + (e && e.message || 'unknown'), 3000, 'error'));
      }),
      attachFiles: (files, opts) => {
        const lock = composerLock(v);
        if (lock) { window.ui.showToast(lock.toast, 3000, 'error'); return Promise.reject(new Error(lock.toast)); }
        if (window.state.homeMode) return window.dm.sendFiles(v('activeDmPeer', null), files, opts);
        return Promise.all(Array.from(files).map((file) => window.chat.sendFile(file, opts))).catch((e) => {
          if (e && e.name !== 'AbortError') { reportFailure('Could not send a file', e); window.ui.showToast('Upload failed: ' + (e.message || 'unknown error'), 4000, 'error'); }
          throw e;
        });
      },
      noteEmoji: (emoji) => call(() => noteEmoji(emoji)),
      copyMessageLink: (id) => call(() => {
        const st = window.state;
        const link = messageLink({ serverId: st.currentServerId, channelId: v('currentChannel', null).id, id });
        return navigator.clipboard.writeText(link).then(() => window.ui.showToast('Message link copied', 2500, 'info'), (e) => reportFailure('Could not copy the link', e));
      }),
      replyInThread: ({ id, username, text }) => call(async () => {
        if (sealedHere()) return unbuilt('Threads are');
        const st = window.state;
        const parent = v('currentChannel', null);
        const serverId = st.currentServerId;
        const plain = String(text || '').replace(/\s+/g, ' ').trim();
        const title = 'thread: ' + (plain ? plain.slice(0, THREAD_TITLE_CHARS) : id.slice(0, 8));
        const threads = window.__zellous.threads;
        const existing = (st.channels || []).find((c) => c.parentChannelId === parent.id && c.name === title);
        if (existing) { window.ui.actions.switchChannel(existing); return; }
        const quote = 'Thread on a message by ' + username + ': ' + messageLink({ serverId, channelId: parent.id, id });
        const created = await threads.create(parent.id, title);
        if (!created) { window.ui.showToast('Could not create the thread', 3500, 'error'); return; }
        const end = Date.now() + THREAD_WAIT_MS;
        const listed = () => (window.state.channels || []).find((c) => c.id === created.id);
        while (!listed() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 100));
        if (!listed() || window.state.currentServerId !== serverId) return;
        if (!await openMessageChannel(listed())) { window.ui.showToast('The thread was made but did not open. Open it from the channel list.', 5000, 'error'); return; }
        await window.chat.send(quote);
      }),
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
