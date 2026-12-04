const matches = (query) => typeof matchMedia === 'function' && matchMedia(query).matches;

export const prefersReducedMotion = () => matches('(prefers-reduced-motion: reduce)');
export const prefersMoreContrast = () => matches('(prefers-contrast: more)');

export const browserSavesData = () => typeof navigator !== 'undefined' && !!navigator.connection?.saveData;

export const storedFlag = (key, fallback) => {
  if (typeof localStorage === 'undefined') return false;
  const raw = localStorage.getItem(key);
  return raw === null ? fallback() : raw === '1';
};

export const TEXT_SCALES = ['100', '115', '130'];
export const TEXT_SCALE_KEY = 'zellous-text-scale';

export const storedTextScale = () => {
  const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(TEXT_SCALE_KEY);
  return TEXT_SCALES.includes(raw) ? raw : '100';
};

export const applyTextScale = (value) => {
  for (const s of TEXT_SCALES) document.documentElement.classList.toggle('zellous-text-' + s, s === value && s !== '100');
};
