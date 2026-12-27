import { clipScenario } from './voice-clip-scenario.mjs';
import { soundboardUiScenario } from './soundboard-ui-scenario.mjs';
import { radioUiScenario } from './radio-ui-scenario.mjs';
import { soundboardPlusScenario } from './soundboard-plus-scenario.mjs';
import { soundboardMobileScenario } from './soundboard-mobile-scenario.mjs';
import { silenceScenario } from './soundboard-silence-scenario.mjs';
import { blobScenario } from './soundboard-blob-scenario.mjs';
import { authScenario } from './soundboard-auth-scenario.mjs';
import { failures, report, startRig, stopRig, reapBrowsers } from './voice-room-rig.mjs';

const scenarios = {
  clip: clipScenario,
  sbui: soundboardUiScenario,
  radioui: radioUiScenario,
  sbplus: soundboardPlusScenario,
  sbmobile: soundboardMobileScenario,
  sbsilence: silenceScenario,
  sbblob: blobScenario,
  sbauth: authScenario,
};

const wanted = process.argv.slice(2);
if (!wanted.length || wanted.some((w) => !scenarios[w])) { console.log('usage: node scripts/ship/voice-room.mjs ' + Object.keys(scenarios).join(' ')); process.exit(1); }
await startRig();
try {
  for (const w of wanted) await scenarios[w]();
} catch (e) { report(false, 'error: ' + e.message + '\n' + e.stack); }
reapBrowsers();
stopRig();
console.log(failures.length ? 'VOICE_ROOM_FAIL ' + failures.length : 'VOICE_ROOM_OK');
process.exit(failures.length ? 1 : 0);
