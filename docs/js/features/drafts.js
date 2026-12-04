import { reportFailure } from '../failure.js';

const KEY = 'zellous-drafts';
const LIMIT = 200;
const SAVE_DELAY_MS = 250;

const load = () => {
  try { return new Map(Object.entries(JSON.parse(localStorage.getItem(KEY) || '{}'))); } catch (e) { reportFailure('Could not read saved drafts', e); return new Map(); }
};

export const createDraftStore = () => {
  const drafts = load();
  const unkept = new Set();
  let timer = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...drafts].filter(([key]) => !unkept.has(key))))); } catch (e) { reportFailure('Could not save drafts', e); }
  };
  window.addEventListener('pagehide', () => { if (timer) flush(); });
  return {
    get: (key) => drafts.get(key) || '',
    set(key, value, { keep = true } = {}) {
      if (keep) unkept.delete(key); else unkept.add(key);
      drafts.delete(key);
      if (value) drafts.set(key, value);
      while (drafts.size > LIMIT) drafts.delete(drafts.keys().next().value);
      if (!value) return flush();
      if (!timer) timer = setTimeout(flush, SAVE_DELAY_MS);
    },
  };
};
