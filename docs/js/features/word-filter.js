export const HIDDEN_TEXT = 'Hidden by your word filter';

export const hiddenForMe = (text, fromId) => {
  const account = window.nostrAccount;
  return !!account && !!text && fromId !== window.state?.nostrPubkey && account.hides(text);
};

export const veil = (m) => (hiddenForMe(m.content, m.userId) ? { id: m.id, userId: m.userId, timestamp: m.timestamp, type: 'text', content: HIDDEN_TEXT } : m);
