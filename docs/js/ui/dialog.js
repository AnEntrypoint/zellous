ui.dialog = (function () {
  const FOCUSABLE = 'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';
  const open = [];
  const entries = new WeakMap();
  let titleSeq = 0;

  const isShown = (modal) => modal.isConnected && getComputedStyle(modal).display !== 'none';
  const focusables = (modal) => [...modal.querySelectorAll(FOCUSABLE)].filter((el) => el.getClientRects().length);
  const topmost = () => open.findLast((d) => isShown(d.modal)) || null;

  function onKeydown(e) {
    const dialog = topmost();
    if (!dialog) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dialog.close(); return; }
    if (e.key !== 'Tab') return;
    const items = focusables(dialog.modal);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    const inside = dialog.modal.contains(document.activeElement);
    if (!inside || (e.shiftKey && document.activeElement === first)) { e.preventDefault(); (e.shiftKey && inside ? last : first).focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  document.addEventListener('keydown', onKeydown, true);

  function name(modal, label) {
    if (modal.hasAttribute('aria-labelledby') || modal.hasAttribute('aria-label')) return;
    const title = modal.querySelector('.modal-title, h2');
    if (title) { title.id = title.id || 'dialog-title-' + (++titleSeq); modal.setAttribute('aria-labelledby', title.id); }
    else if (label) modal.setAttribute('aria-label', label);
  }

  function attach(modal, { role = 'dialog', label, onClose, focus } = {}) {
    modal.setAttribute('role', role);
    modal.setAttribute('aria-modal', 'true');
    name(modal, label);
    let entry = entries.get(modal);
    if (!entry) {
      entry = { modal };
      entries.set(modal, entry);
      open.push(entry);
      const remove = modal.remove.bind(modal);
      modal.remove = () => {
        const at = open.indexOf(entry);
        if (at >= 0) open.splice(at, 1);
        remove();
        ui.refocus(entry.opener);
      };
    }
    entry.opener = ui.focusRef(document.activeElement);
    entry.close = onClose || (() => modal.remove());
    setTimeout(() => {
      const target = typeof focus === 'string' ? modal.querySelector(focus) : focus;
      (target || focusables(modal)[0] || modal).focus();
    }, 0);
    return entry;
  }

  function release(modal) {
    const entry = entries.get(modal);
    if (entry) ui.refocus(entry.opener);
  }

  return { attach, release };
})();
