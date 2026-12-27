const scopes = new Map();

const elementFor = (id, role) => {
  const found = document.getElementById(id);
  if (found) return found;
  const made = document.createElement('div');
  made.id = id;
  made.setAttribute('role', role);
  made.hidden = true;
  document.body.appendChild(made);
  return made;
};

const show = (id, role, lines) => {
  const node = elementFor(id, role);
  const text = lines.join('\n');
  if (node.textContent !== text) node.textContent = text;
  if (node.hidden === !!lines.length) node.hidden = !lines.length;
};

const paint = () => {
  const all = [...scopes.values()].flat();
  const relayed = all.filter((p) => p.path === 'turn').map((p) => 'Traffic with ' + p.name + ' goes through a TURN relay server, the last fallback' + (p.why ? ': ' + p.why : '.'));
  show('zl-turn-warning', 'alert', relayed.length ? ['WARNING: NOT A DIRECT CONNECTION', ...relayed] : []);
  show('zl-forwarded-note', 'status', all.filter((p) => p.path === 'forwarded').map((p) => p.name + ': passed on through ' + p.viaName));
};

export const showPaths = (scope, paths, nameOf) => {
  const notDirect = paths.filter((p) => p.path === 'turn' || p.path === 'forwarded').map((p) => ({ path: p.path, why: p.why, name: nameOf(p.peerPubkey), viaName: p.via ? nameOf(p.via) : 'another person' }));
  if (notDirect.length) scopes.set(scope, notDirect); else scopes.delete(scope);
  paint();
};

export const watchGuestPaths = (guest, scope, nameOf) => {
  const data = guest.data;
  if (!data) return;
  const update = () => showPaths(scope, data.peerPaths(), nameOf);
  data.addEventListener('peer-path', update);
  guest.addEventListener('state', () => { if (guest.state === 'ended') showPaths(scope, [], nameOf); });
  update();
};
