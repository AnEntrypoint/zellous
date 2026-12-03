export const auditTheme = (page, light) => page.evaluate((isLight) => {
  const pad = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const known = new Map();
  const rgb = (c) => { if (!known.has(c)) { pad.clearRect(0, 0, 1, 1); pad.fillStyle = 'rgba(0,0,0,0)'; pad.fillStyle = c; pad.fillRect(0, 0, 1, 1); const [r, g, b, a] = pad.getImageData(0, 0, 1, 1).data; known.set(c, { r, g, b, a: a / 255 }); } return known.get(c); };
  const over = (top, base) => ({ r: top.r * top.a + base.r * (1 - top.a), g: top.g * top.a + base.g * (1 - top.a), b: top.b * top.a + base.b * (1 - top.a), a: 1 });
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const bgOf = (el) => { const stack = []; for (let x = el; x; x = x.parentElement) { const s = getComputedStyle(x); if (/url\(|gradient/.test(s.backgroundImage)) return null; const c = rgb(s.backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a === 1) break; } } return stack.reverse().reduce((base, c) => over(c, base), { r: 255, g: 255, b: 255, a: 1 }); };
  const name = (e) => e.tagName.toLowerCase() + (e.classList.length ? '.' + [...e.classList].slice(0, 2).join('.') : e.parentElement && e.parentElement.classList.length ? ' in .' + e.parentElement.classList[0] : '');
  const shown = (e) => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return null; for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) < 0.45) return null; } const px = Math.min(innerWidth - 1, Math.max(0, r.left + Math.min(r.width / 2, 24))); const py = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)); const hit = document.elementFromPoint(px, py); return hit && (e.contains(hit) || hit.contains(e)) ? r : null; };
  const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const text = []; const surfaces = [];
  for (const e of document.querySelectorAll('body *')) {
    if (e.closest('svg, video, canvas, [disabled], [aria-disabled="true"], .ds-g3-vtile, .ds-g3-themes, .ds-g3-swatches, #__boot, [aria-hidden="true"]')) continue;
    const r = shown(e);
    if (!r) continue;
    const s = getComputedStyle(e);
    const own = rgb(s.backgroundColor);
    if (own && own.a > 0.7 && !/scrim|backdrop|overlay/.test(String(e.className)) && r.width * r.height >= 1500 && r.width >= 24 && r.height >= 16) {
      const neutral = Math.max(own.r, own.g, own.b) - Math.min(own.r, own.g, own.b) < 40;
      if (neutral && !e.matches('.ds-g3-vcbtn.off') && (isLight ? lum(own) < 0.16 : lum(own) > 0.55)) surfaces.push(name(e) + ' ' + hex(own) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    }
    const field = /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && !/^(checkbox|radio|range|color|file|hidden)$/.test(e.type);
    const words = field ? (e.value || e.placeholder || '') : [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
    if (!/[A-Za-z0-9]/.test(words)) continue;
    const bg = bgOf(e);
    const fg = rgb(field && !e.value ? getComputedStyle(e, '::placeholder').color : s.color);
    if (!bg || !fg) continue;
    const got = ratio(over(fg, bg), bg);
    if (got < 3) text.push(name(e) + ' ' + got.toFixed(1) + ' ' + hex(over(fg, bg)) + ' on ' + hex(bg) + ' "' + words.slice(0, 24) + '"');
  }
  return { text: [...new Set(text)], surfaces: [...new Set(surfaces)] };
}, light);
