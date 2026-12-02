import { reportFailure } from '../failure.js';

const DEVICE_KEY = 'zellous-video-device';
const read = () => { try { return localStorage.getItem(DEVICE_KEY) || null; } catch (e) { reportFailure('Could not read the camera choice', e); return null; } };

export const createCamera = ({ ww, state, getVoice, setVideo, settings }) => {
  let deviceId = read();
  let preview = null;
  let wanted = false;
  const changed = () => { state.voiceSettingsVersion = (state.voiceSettingsVersion || 0) + 1; };
  const say = (what, e) => { reportFailure(what, e); if (window.ui) window.ui.showToast(what + ': ' + ((e && e.message) || 'unknown error'), 5000, 'error'); };
  const constraints = () => ww.voiceVideo.cameraConstraints(settings(), deviceId);
  const track = () => {
    const voice = getVoice();
    const stream = preview || (voice && !voice.screenSharing ? voice.cameraStream : null);
    return stream ? stream.getVideoTracks()[0] || null : null;
  };
  const stop = () => {
    wanted = false;
    if (!preview) return;
    preview.getTracks().forEach((t) => t.stop());
    preview = null;
    changed();
    setVideo('preview', null);
  };
  const start = async () => {
    wanted = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: constraints() });
      if (!wanted) { stream.getTracks().forEach((t) => t.stop()); return; }
      if (preview) preview.getTracks().forEach((t) => t.stop());
      preview = stream;
      changed();
      setVideo('preview', stream);
    } catch (e) { wanted = false; say('Could not open the camera', e); }
  };
  window.addEventListener('pagehide', stop);
  return {
    deviceId: () => deviceId,
    previewing: () => !!preview,
    track,
    preview: (on) => (on ? start() : stop()),
    apply() {
      const voice = getVoice();
      if (voice) voice.videoDeviceId = deviceId;
      if (preview) preview.getVideoTracks()[0].applyConstraints(constraints()).catch((e) => say('Could not change the preview', e));
    },
    async select(id) {
      deviceId = id || null;
      try { if (deviceId) localStorage.setItem(DEVICE_KEY, deviceId); else localStorage.removeItem(DEVICE_KEY); } catch (e) { reportFailure('Could not save the camera choice', e); }
      const voice = getVoice();
      if (voice) { await voice.switchCamera(deviceId).then((swapped) => { if (swapped) setVideo('local', voice.cameraStream); }).catch((e) => say('Could not switch the camera', e)); }
      if (preview) await start();
      changed();
    },
  };
};
