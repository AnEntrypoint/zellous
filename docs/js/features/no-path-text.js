const BLOCKED = 'one of your networks does not allow it';

// What to say when someone in the room cannot be heard by any route.
export const noPathText = (list, nameOf) => {
  if (!list.length) return '';
  const names = list.map((e) => nameOf(e.pubkey));
  const who = names.length > 2 ? names.slice(0, 2).join(', ') + ' and ' + (names.length - 2) + ' more' : names.join(' and ');
  const why = list[0].why;
  if (why === 'alone') return 'You and ' + who + ' cannot connect: ' + BLOCKED + '. If a third person who can reach you both joins, their device passes the sound on.';
  if (why === 'off') return 'No direct connection to ' + who + ': ' + BLOCKED + '. Passing sound through another person is switched off on this device (voice settings).';
  if (why === 'unsupported') return 'No direct connection to ' + who + ': ' + BLOCKED + '. This browser cannot send sound through another person; Chrome or Edge can.';
  return 'No connection to ' + who + ': ' + BLOCKED + ', and nobody else here can reach you both to pass the sound on.';
};
