const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const line = (kind, label, value) => el('div', { className: 'modal-field' },
  el('div', { className: 'modal-hint', textContent: label }),
  el('textarea', { className: 'modal-input modal-input-code sharesies-' + kind, readOnly: true, rows: 3, value, ariaLabel: label }));

// What goes beside a printed sharesies command: its file's sum, that npx checks none, and the two other ways to run it.
export const commandNotes = (command) => {
  const caps = window.__zellous.capabilities;
  const other = caps.sharesiesOtherCommands(command);
  return el('div', { className: 'sharesies-notes' },
    el('div', { className: 'modal-hint sharesies-sum', textContent: 'SHA-256 of ' + caps.SHARESIES_FILE + ': ' + caps.SHARESIES_SHA256 + '. npx does not check it. The sum is published where the file is, so it does not protect against the owner of that account.' }),
    line('checked', 'To check the file first and run the very copy you checked (on macOS write shasum -a 256 -c for sha256sum -c; on Windows download it and compare what Get-FileHash prints):', other.checked),
    line('github', 'If the release file will not run, this runs the same release from the repository, without the tested dependency versions:', other.github));
};
