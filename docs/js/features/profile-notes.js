import { reportFailure } from '../failure.js';

const KEY = 'zellous-profile-notes';
const LIMIT = 500;

const all = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { reportFailure('Could not read your notes', e); return {}; } };

export const noteFor = (id) => all()[id] || '';

export function saveNote(id, text) {
  const next = all();
  const value = String(text || '').slice(0, LIMIT);
  if (value) next[id] = value; else delete next[id];
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch (e) { reportFailure('Could not save the note', e); }
}
