// Read only: what each role really gives, as the resolver answers it, and the combinations worth a second look.
const policy = () => window.__zellous.policy;
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter(Boolean)); return node; };
const hint = (textContent) => el('div', { className: 'modal-hint', textContent });
const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);

const said = (warning, label) => {
  const powers = warning.bits.map((b) => lower(label(b))).join('; ') || 'nothing else yet';
  if (warning.kind === 'grants') return 'The role ' + warning.name + ' can edit roles: whoever holds it can hand out anything the role itself has to people ranked below (' + powers + ').';
  return 'Everyone who joins' + (warning.channel ? ', in #' + warning.channel + ',' : '') + ' may: ' + powers + '.';
};

export function permissionMatrix(state, channels, labels) {
  const { rows, warnings } = policy().roleMatrix(state, channels);
  const names = new Map(labels);
  const label = (bit) => names.get(bit) || bit;
  const shown = [...new Set([...labels.map(([bit]) => bit), ...warnings.flatMap((w) => w.bits)])];
  const cell = (text, props = {}) => el('td', { textContent: text, ...props });
  const head = el('tr', {}, el('th', { scope: 'col', textContent: 'Permission' }),
    ...rows.map((r) => el('th', { scope: 'col', textContent: r.name + (r.people === null ? '' : ' (' + r.people + ')') })));
  const body = shown.map((bit) => {
    const row = el('tr', {}, el('th', { scope: 'row', textContent: label(bit) }), ...rows.map((r) => {
      const has = r.bits.includes(bit);
      const c = cell(has ? '✓' : '·', { title: r.name + (has ? ' may: ' : ' may not: ') + label(bit) });
      c.dataset.role = r.id;
      c.dataset.has = has ? '1' : '0';
      return c;
    }));
    row.dataset.bit = bit;
    return row;
  });
  const alerts = el('div', { id: 'matrixWarnings' }, ...(warnings.length ? warnings.map((w) => el('div', { className: 'modal-hint perm-warning', textContent: '⚠ ' + said(w, label) })) : [hint('Nothing looks dangerous: no one who merely joins has power over others.')]));
  // What a channel changes for everyone is said once, not again under every role that inherits it.
  const base = new Map((rows.find((r) => r.id === 'everyone')?.channels || []).map((d) => [d.channel, d]));
  const places = rows.flatMap((r) => r.channels.map((d) => {
    const own = (list, key) => (r.id === 'everyone' ? list : list.filter((b) => !base.get(d.channel)?.[key].includes(b)));
    const added = own(d.added, 'added'), removed = own(d.removed, 'removed');
    if (!added.length && !removed.length) return null;
    const more = added.length ? 'may also: ' + added.map((b) => lower(label(b))).join('; ') + '.' : '';
    const less = removed.length ? 'may not: ' + removed.map((b) => lower(label(b))).join('; ') + '.' : '';
    return hint('In #' + d.name + ', ' + r.name + ' ' + [more, less].filter(Boolean).join(' It '));
  })).filter(Boolean);
  return [
    alerts,
    el('div', { className: 'perm-scroll', tabIndex: 0 }, el('table', { className: 'perm-table', id: 'permMatrix' }, el('thead', {}, head), el('tbody', {}, ...body))),
    el('div', { id: 'matrixChannels' }, ...places),
    hint('The number is how many people hold the role. The owner may do everything. Someone with several roles may do whatever any of them allows; settings for a single person are not shown here.'),
  ];
}
