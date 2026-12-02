export const isDnd = () => {
  const me = window.state && window.state.nostrPubkey;
  return !!(me && window.nostrPresence && window.nostrPresence.statusOf(me).status === 'dnd');
};
