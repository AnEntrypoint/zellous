import { reportFailure } from '../failure.js';

const DEVICE_ONLY_KEY_HOLDING_A_PASSWORD = 'zellous-turn';
export const turnText = () => localStorage.getItem(DEVICE_ONLY_KEY_HOLDING_A_PASSWORD) || '';

export const applyStoredTurn = (ww) => {
  if (!turnText()) return;
  try { ww.ice.useTurnServers(ww.ice.parseTurnList(turnText())); } catch (e) { reportFailure('The saved relay servers could not be used', e); }
};

export const saveTurn = (ww, text) => {
  const turns = ww.ice.parseTurnList(text);
  if (turns.length) localStorage.setItem(DEVICE_ONLY_KEY_HOLDING_A_PASSWORD, String(text).trim()); else localStorage.removeItem(DEVICE_ONLY_KEY_HOLDING_A_PASSWORD);
  ww.ice.useTurnServers(turns);
  return turns.length ? 'Saved. A relay server is only the last fallback: calls and transfers use it when there is no direct link and nobody can pass them on.' : 'No relay server is set now.';
};

export const checkTurn = async (ww, text) => {
  const turns = ww.ice.parseTurnList(text);
  if (!turns.length) return 'No relay server is set, so there is nothing to check. It would only be the last fallback; without one, people behind strict networks may fail to connect.';
  const results = await Promise.all(turns.map((server) => ww.ice.probeRelay(server)));
  return results.map((r) => r.url + ': ' + (r.granted ? 'a relay was granted (' + r.ms + ' ms)' : 'no relay was granted, ' + r.reason)).join('. ');
};
