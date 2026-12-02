const OWNER_OFFLINE_COLOR = '#f0b232';
const STAFF = { admin: { name: 'Admin', color: '#f23f43' }, moderator: { name: 'Moderator', color: '#23a55a' } };
const uiMembers = {
  categories() {
    const voiceKeys = state.voiceConnected && window.__zellous.voice ? [...(window.__zellous.voice.session().sfu?.seen?.keys() || [])] : [];
    const inVoice = (state.voiceParticipants || []).filter((p) => !p.isLocal && /^nostr-/.test(p.key || '')).map((p) => ({ id: voiceKeys.find((k) => k.startsWith(p.key.slice(6))), username: p.identity })).filter((p) => p.id);
    const chatMembers = state.roomMembers || [];
    const voiceIds = new Set(inVoice.map((p) => p.id));
    const members = [...chatMembers.map((m) => (voiceIds.has(m.id) ? { ...m, online: true } : m)), ...inVoice.filter((p) => !chatMembers.some((m) => m.id === p.id)).map((p) => ({ id: p.id, username: p.username, online: true }))];
    const sid = state.currentServerId;
    const getRole = (id) => (window.serverRoles && sid ? window.serverRoles.getRole(sid, id) : null) || 'member';

    const online = members.filter(m => m.online !== false);
    const offline = members.filter(m => m.online === false);
    const selfColor = (id) => { const sr = window.nostrSelfRoles; const ids = sr && sid ? sr.roles(sid, id) : []; return ids.length && sr.colorOf ? sr.colorOf(ids[0]) : null; };
    const toMember = (m) => ({
      identity: m.id,
      name: m.username,
      nameColor: state.roleColorsEnabled !== false ? (selfColor(m.id) || (m.online === false && getRole(m.id) === 'owner' ? OWNER_OFFLINE_COLOR : null)) : null,
      suffix: getRole(m.id) === 'owner' ? 'owner' : null,
      roles: STAFF[getRole(m.id)] ? [STAFF[getRole(m.id)]] : [],
      status: (() => { const st = window.nostrPresence ? window.nostrPresence.statusOf(m.id).status : 'online'; return m.online === false || st === 'invisible' ? 'offline' : st; })(),
      activity: (window.nostrPresence && window.nostrPresence.statusOf(m.id).custom) ? '💬 ' + window.nostrPresence.statusOf(m.id).custom : (m.id === state.nostrPubkey || voiceIds.has(m.id)) && state.voiceConnected && state.voiceChannelName ? '🔊 in ' + state.voiceChannelName : ((state.servers || []).find((x) => x && x.id === state.currentServerId) || {}).name ? 'Playing ' + ((state.servers || []).find((x) => x && x.id === state.currentServerId) || {}).name : '',
    });

    const owners = online.filter(m => getRole(m.id) === 'owner');
    const builders = online.filter(m => getRole(m.id) === 'editor');
    const admins = online.filter(m => getRole(m.id) === 'admin');
    const moderators = online.filter(m => getRole(m.id) === 'moderator');
    const rest = online.filter(m => !['owner', 'editor', 'admin', 'moderator'].includes(getRole(m.id)));
    const cats = [];
    if (owners.length) cats.push({ label: 'Owner', members: owners.map(toMember) });
    if (admins.length) cats.push({ label: 'Admins', members: admins.map(toMember) });
    if (moderators.length) cats.push({ label: 'Moderators', members: moderators.map(toMember) });
    if (builders.length) cats.push({ label: 'Builders', members: builders.map(toMember) });
    if (rest.length) cats.push({ label: 'Online', members: rest.map(toMember) });
    if (offline.length) cats.push({ label: 'Offline', members: offline.map(toMember) });
    return cats;
  }
};

window.__zellous.uiMembers = uiMembers;
