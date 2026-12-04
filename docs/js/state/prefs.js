import { signal } from '@preact/signals';
import './legacy-keys.js';
import { storedFlag, storedTextScale, prefersReducedMotion, prefersMoreContrast, browserSavesData } from '../features/os-prefs.js';

export const prefSignals = {
  themePref: signal(typeof localStorage === 'undefined' ? 'ink' : localStorage.getItem('zellous-theme') === 'light' ? 'light' : (localStorage.getItem('zellous-g3-theme') || 'ink')),
  roleColorsEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-role-colors') !== '0' : true),
  messagePreviewEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-message-preview') !== '0' : true),
  soundEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-sound') !== '0' : true),
  pref_compact: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-compact') === '1' : false),
  pref_h24: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-h24') === '1' : false),
  pref_motion: signal(storedFlag('zellous-pref-motion', prefersReducedMotion)),
  pref_contrast: signal(storedFlag('zellous-pref-contrast', prefersMoreContrast)),
  pref_textscale: signal(storedTextScale()),
  pref_ulinks: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-ulinks') === '1' : false),
  pref_embeds: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-embeds') !== '0' : true),
  pref_datasaver: signal(storedFlag('zellous-pref-datasaver', browserSavesData)),
  pref_strippics: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-strippics') !== '0' : true),
  pref_jumbo: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-jumbo') !== '0' : true),
  pref_spoilers: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-spoilers') === '1' : false),
  pref_vcsounds: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-vcsounds') !== '0' : true),
  pref_sbsounds: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-sbsounds') !== '0' : true),
  pref_desktop: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-desktop') === '1' : false),
  pref_mentionsonly: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-mentionsonly') === '1' : false),
  pref_devtraffic: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-devtraffic') === '1' : false),
  devTick: signal(0),
  pref_devevents: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-devevents') === '1' : false),
  pref_devinspect: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-devinspect') === '1' : false),
  devEventFilter: signal(''),
  pref_devmode: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-devmode') === '1' : false),

  rnnoiseEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('rnnoiseEnabled') !== '0' : true),
  autoGainEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('autoGainEnabled') !== '0' : true),
  forceTurnEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('forceTurnEnabled') === '1' : false),
  dataChannelEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('dataChannel') === '1' : false),
};
