import { reportFailure } from '../failure.js';

const KINDS = [['audioinput', 'inputDeviceId', 'microphone'], ['audiooutput', 'outputDeviceId', 'speaker']];

export function installDeviceWatch({ activeInput, onLost, onList }) {
  const media = navigator.mediaDevices;
  if (!media || !media.enumerateDevices) return { refresh: () => Promise.resolve() };
  let known = [];
  const list = () => media.enumerateDevices().catch((e) => { reportFailure('Could not list audio devices', e); return null; });
  const refresh = async () => { const devices = await list(); if (devices) { known = devices; onList(devices); } };
  const changed = async () => {
    const devices = await list();
    if (!devices) return;
    const here = new Set(devices.map((d) => d.kind + d.deviceId));
    const before = known;
    known = devices;
    onList(devices);
    for (const [kind, setting, noun] of KINDS) {
      const used = window.state[setting] || (kind === 'audioinput' ? activeInput() : null);
      if (!used || here.has(kind + used)) continue;
      const gone = before.find((d) => d.kind === kind && d.deviceId === used);
      if (gone) onLost({ kind, noun, label: gone.label || 'The ' + noun, chosen: window.state[setting] === used });
    }
  };
  media.addEventListener('devicechange', changed);
  window.addEventListener('pagehide', () => media.removeEventListener('devicechange', changed), { once: true });
  refresh();
  return { refresh };
}
