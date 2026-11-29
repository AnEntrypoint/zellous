const LEGACY_VOICE_KEYS = { rnnoise: 'rnnoiseEnabled', autoGain: 'autoGainEnabled', forceRelay: 'forceTurnEnabled' };

const migrateLegacyVoiceKeys = () => {
  try {
    for (const [legacy, current] of Object.entries(LEGACY_VOICE_KEYS)) {
      const value = localStorage.getItem(legacy);
      if (value === null) continue;
      if (localStorage.getItem(current) === null) localStorage.setItem(current, value);
      localStorage.removeItem(legacy);
    }
  } catch (e) { console.warn('Could not migrate stored voice settings: ' + e.message); }
};

if (typeof localStorage !== 'undefined') migrateLegacyVoiceKeys();
