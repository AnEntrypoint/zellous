const FILE_URL = /https?:\/\/\S+\.(png|jpe?g|gif|webp|mp4|webm|mov|mp3|ogg|wav|m4a|pdf|zip|txt|csv|docx?|xlsx?)(\?\S*)?(\s|$)/i;
const TOKEN = /(from|has):("[^"]*"?|\S*)|"([^"]*)"?|(\S+)/gi;

const fold = (s) => String(s || '').toLowerCase();
const squash = (s) => fold(s).replace(/^@/, '').replace(/\s+/g, '');

export function parseQuery(raw) {
  const query = { words: [], from: [], file: false };
  for (const m of String(raw || '').matchAll(TOKEN)) {
    const key = fold(m[1]);
    const value = String(m[2] || '').replace(/"/g, '');
    if (key === 'from') { if (squash(value)) query.from.push(squash(value)); }
    else if (key === 'has') { if (fold(value) === 'file') query.file = true; else if (value) query.words.push(fold(m[0])); }
    else { const word = fold(m[3] != null ? m[3] : m[4]); if (word) query.words.push(word); }
  }
  return query;
}

export const isEmptyQuery = (q) => !q.words.length && !q.from.length && !q.file;

export const hasFile = (m) => !!m.media || FILE_URL.test(String(m.content || ''));

export function matches(m, query, author) {
  if (query.file && !hasFile(m)) return false;
  if (query.from.length && !query.from.some((f) => squash(author).includes(f))) return false;
  const text = fold(m.content) + ' ' + fold(m.media && m.media.name);
  return query.words.every((w) => text.includes(w));
}
