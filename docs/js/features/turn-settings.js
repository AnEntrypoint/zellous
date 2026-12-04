import { reportFailure } from '../failure.js';

// Kept on this device only: the text holds a password, so it is outside the synced preference keys.
const KEY = 'zellous-turn';
export const turnText = () => localStorage.getItem(KEY) || '';

export const applyStoredTurn = (ww) => {
  if (!turnText()) return;
  try { ww.ice.useTurnServers(ww.ice.parseTurnList(turnText())); } catch (e) { reportFailure('The saved relay servers could not be used', e); }
};

export const saveTurn = (ww, text) => {
  const turns = ww.ice.parseTurnList(text);
  if (turns.length) localStorage.setItem(KEY, String(text).trim()); else localStorage.removeItem(KEY);
  ww.ice.useTurnServers(turns);
  return turns.length ? 'Saved. Used by calls and transfers that connect from now on.' : 'No relay server is set now.';
};

export const checkTurn = async (ww, text) => {
  const turns = ww.ice.parseTurnList(text);
  if (!turns.length) return 'No relay server is set, so there is nothing to check. Without one, people behind strict networks may fail to connect.';
  const results = await Promise.all(turns.map((server) => ww.ice.probeRelay(server)));
  return results.map((r) => r.url + ': ' + (r.granted ? 'a relay was granted (' + r.ms + ' ms)' : 'no relay was granted, ' + r.reason)).join('. ');
};
