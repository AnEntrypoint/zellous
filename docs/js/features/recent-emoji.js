const KEY = 'zellous:recent-emoji';
const KEEP = 16;

export function recentEmoji() {
  try { const list = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(list) ? list.filter((e) => typeof e === 'string').slice(0, KEEP) : []; }
  catch { return []; }
}

export function noteEmoji(emoji) {
  localStorage.setItem(KEY, JSON.stringify([emoji, ...recentEmoji().filter((e) => e !== emoji)].slice(0, KEEP)));
}
