let api = null;
const bridged = new Map();

export const installMentions = (ww) => { api = ww.mentions; };

const resolve = (pubkey) => (window.chat && window.chat.resolveProfile(pubkey)) || '';

export const noteBridged = (messages) => {
  for (const m of messages || []) {
    const name = m.bridgeUser && m.bridgeUser.name;
    if (name) bridged.set(m.userId + '|' + name, { name, pubkey: m.userId });
  }
};

export const mentionPeople = () => {
  const st = window.state || {};
  const out = new Map();
  const add = (name, pubkey) => { if (name && pubkey) out.set(pubkey + '|' + name, { name, pubkey }); };
  if (st.nostrPubkey) add(resolve(st.nostrPubkey), st.nostrPubkey);
  for (const m of st.roomMembers || []) add(resolve(m.id), m.id);
  for (const m of st.chatMessages || []) if (!(m.bridgeUser && m.bridgeUser.name)) add(resolve(m.userId), m.userId);
  noteBridged(st.chatMessages);
  for (const p of bridged.values()) add(p.name, p.pubkey);
  return [...out.values()];
};

export const findIn = (content, tagged, people) => (api ? api.findMentions(content, people || mentionPeople(), tagged || []) : []);

export const isMentioned = (content, tagged, people) => {
  const me = window.state && window.state.nostrPubkey;
  return !!me && findIn(content, tagged, people).some((m) => m.pubkeys.includes(me));
};

export const eventMentionsMe = (event) => isMentioned(event.content, api ? api.mentionTagsOf(event.tags) : []);

export const annotate = (messages) => {
  const people = mentionPeople();
  const me = window.state && window.state.nostrPubkey;
  return messages.map((m) => {
    if (!m.content || m.content.indexOf('@') === -1) return m;
    const found = findIn(m.content, m.mentions, people);
    return { ...m, mentionTexts: found.map((f) => f.text), mentionsMe: !!me && found.some((f) => f.pubkeys.includes(me)) };
  });
};

export const completionPeople = () => {
  const me = window.state && window.state.nostrPubkey;
  const people = mentionPeople().filter((p) => p.pubkey !== me);
  const counts = new Map();
  for (const p of people) counts.set(p.name.toLowerCase(), (counts.get(p.name.toLowerCase()) || 0) + 1);
  return people.map((p) => (counts.get(p.name.toLowerCase()) > 1 ? { ...p, note: p.pubkey.slice(0, 8) } : p)).sort((a, b) => a.name.localeCompare(b.name));
};

export const outgoingMentions = (content, picked) => {
  if (!api) return [];
  const me = window.state && window.state.nostrPubkey;
  return api.resolveMentions(content, mentionPeople(), picked || []).filter((m) => m.pubkey !== me);
};
