const CSS_URL = new URL('../../../vendor/xterm/xterm-6.0.0.css', import.meta.url).href;
const XTERM_URL = new URL('../../../vendor/xterm/xterm-6.0.0.mjs', import.meta.url).href;
const FIT_URL = new URL('../../../vendor/xterm/addon-fit-0.11.0.mjs', import.meta.url).href;

const DRAW_BACKLOG = 1024 * 1024;

let loaded = null;

const load = () => {
  if (!loaded) loaded = Promise.all([import(XTERM_URL), import(FIT_URL), fetch(CSS_URL).then((r) => r.text())]).then(([x, f, css]) => ({ Terminal: x.Terminal, FitAddon: f.FitAddon, css }));
  return loaded;
};

export async function attachTerminal(host, { buffer, size, canType, input, resize, skipped }) {
  const { Terminal, FitAddon, css } = await load();
  const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = css + ':host{display:block;min-height:0;overflow:auto}.mount{height:100%}.xterm{height:100%;padding:8px;box-sizing:border-box}';
  const mount = document.createElement('div');
  mount.className = 'mount';
  shadow.replaceChildren(style, mount);
  const term = new Terminal({ cursorBlink: false, disableStdin: !canType(), fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 13, linkHandler: { activate: () => {} }, theme: { background: '#111214', foreground: '#dbdee1' } });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(mount);
  const first = size();
  if (first) term.resize(first.cols, first.rows);
  for (const chunk of buffer) term.write(chunk);
  const typed = term.onData((text) => { if (canType()) input(text); });
  const refit = () => {
    if (!canType()) return;
    try { fit.fit(); resize(term.cols, term.rows); } catch (e) { console.warn('terminal fit failed', e.message); }
  };
  const watcher = new ResizeObserver(refit);
  watcher.observe(host);
  let waiting = 0;
  const draw = (bytes) => {
    if (waiting + bytes.length > DRAW_BACKLOG) { skipped(); return; }
    waiting += bytes.length;
    term.write(bytes, () => { waiting -= bytes.length; });
  };
  return {
    write: draw,
    size: (next) => { if (next && (next.cols !== term.cols || next.rows !== term.rows)) term.resize(next.cols, next.rows); },
    allow: () => { const may = canType(); if (term.options.disableStdin === may) { term.options.disableStdin = !may; if (may) refit(); } },
    dispose: () => { typed.dispose(); watcher.disconnect(); term.dispose(); },
  };
}
