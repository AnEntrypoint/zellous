# Voice quality and the Advanced voice pane

Code: wireweave `src/voice-settings.js` (the schema, defaults, ranges, file format), `src/voice.js` (`setAudioSettings`), `src/clip-bus.js` (input gain and the RNNoise slot), zellous `docs/js/features/rnnoise-worklet.js`; zellous `docs/js/features/voice-settings.js` (store, profiles, export and import), `docs/js/features/output-bus.js` (boost bus and limiter), `docs/js/adapter/voice.js` (the `voiceAdvanced*` actions); design `src/components/voice/advanced-modal.js`. Witness: `node scripts/ship/voice-advanced.mjs` (two browsers on a throwaway server; `WITNESS_BASE` runs it on the deployed page).

Everything is a key in `VOICE_SETTINGS`. The pane is drawn from that list, so a new setting is one entry plus the code that applies it. Stored in `localStorage` `zellous-voice-settings` (one JSON object), `zellous-voice-peers` (per person volume) and `zellous-voice-profiles` (one settings object per input device id). A first run reads the old keys (`vadThreshold`, `masterVolume`, `voiceBitrate`, `autoGainEnabled`, `rnnoiseEnabled`, `zellous-pref-sbvolume`) once. The old Voice settings dialog still works and writes through the same store.

## Defaults, ranges and when they apply

| Key | Default | Range | Applies |
|---|---|---|---|
| bitrateKbps | 96 (was 48) | 8 to 510 | live (sender maxBitrate) |
| sampleRate | 48000 | 16, 24, 32, 44.1, 48 kHz | on rejoin |
| channelMode | stereo | mono, stereo | on rejoin |
| fec | on | on, off | live (renegotiates) |
| dtx | off (was on) | on, off | live (renegotiates) |
| cbr | off | on, off | live (renegotiates) |
| frameMs | 20 | 10, 20, 40, 60 | live (renegotiates) |
| echoCancellation | on | on, off | live (applyConstraints) |
| noiseSuppression | browser | off, browser, rnnoise | live |
| autoGain | on | on, off | live (applyConstraints) |
| inputGain | 1x | 0 to 4x | live |
| vadThreshold | 0.15 | 0 to 1 | live |
| pttReleaseMs | 150 (was 0) | 0 to 2000 ms | live |
| masterVolume | 100% | 0 to 200% | live |
| limiter, limiterThresholdDb | on, -3 dB | -24 to 0 dB | live |
| jitterBufferMs | 60 (was 20) | 0 to 500 ms | live |
| soundboardVolume | 100% | 0 to 100% | live |
| playbackQuality | balanced | lowest latency, balanced, highest stability | on rejoin |
| per person volume | 100% | 0 to 300% | live |
| input and output device | system default | the browser's list | live (output), on next capture (input) |

## What each choice is and what it measured (local rig, two Chromium clients, Opus, localhost; the same script runs on the deployed page)

- **Bitrate 96 kbps.** Opus is transparent for speech well below this; the point is headroom for music, the soundboard and noisy rooms, and a ceiling that no longer caps at 64 kbps (the old slider ran to 256 kbps but mapped to four tiers and stopped at 64). Measured with constant bitrate on, getStats `outbound-rtp` over 4 s: 24 kbps set gives 24.4 kbps sent, 64 gives 64.3, 128 gives 128.2, and `sender.getParameters().encodings[0].maxBitrate` reads the value. The cost is real: a speaker uploads up to 96 kbps (was 48) and the hub of a room of three or more downloads and re-encodes every speaker, so the hub's bitrate setting is what the room hears from the others.
- **48 kHz, stereo.** The capture graph (AudioContext) runs at the chosen rate with no resampling to the default device rate, and the send bus has two channels so a stereo source (soundboard clips, a stereo microphone) is not downmixed. Measured: graph 48000 Hz, bus channels 2 by default, 24000 Hz and 1 channel after choosing 24 kHz mono and rejoining. A mono microphone is sent as identical channels. The browser may deliver another rate to the track (the fake device in the witness reports 44100), the graph resamples once at its input.
- **FEC on, DTX off.** The description carries `useinbandfec=1;usedtx=0;stereo=1;sprop-stereo=1;maxplaybackrate=48000;maxaveragebitrate=510000;cbr=0` and `a=ptime:20` (read from `localDescription`; toggling dtx and fec in the pane changes exactly those fields, witnessed). These fields are what a peer asks others to send to it; the sender's own ceiling and channel count come from the sender parameters and the capture track. DTX off keeps the stream continuous; with DTX on a muted-by-silence stream stops sending.
- **Packet length 20 ms.** What a peer asks others to use: B sent 25 packets/s with A asking 60 ms and 100 packets/s with A asking 10 ms.
- **Complexity.** The Opus encoder complexity is not controllable from a browser (libwebrtc fixes it), so it is not offered. Saying otherwise would be a claim without a witness.
- **Input gain.** A gain node in the send bus; level heard by B (rms) 0.0515 at 0.25x, 0.2035 at 1x, 0.4154 at 2x.
- **Echo cancellation, noise suppression Browser, auto gain.** Applied with `applyConstraints` on the live track; `track.getConstraints()` reads back the new values (the fake capture device ignores processing constraints, so `getSettings()` stays false there; on a real microphone it follows).
- **RNNoise.** The vendored RNNoise model runs in an AudioWorklet (`docs/js/features/rnnoise-worklet.js`, built by `rnnoise-factory.js`) in the microphone path at 48 kHz (480 sample frames, one 10 ms block of buffering), with the browser suppressor off, so it no longer shares the main thread. The worklet scope has no `atob`, which the embedded wasm needs, so `rnnoise-worklet-env.js` defines it first. It needs a 48 kHz graph; at another rate the pane keeps browser suppression and warns. Measured (ledger 348): buffering latency about 10 ms against 52 to 57 ms for the earlier ScriptProcessor version, and through a 0.7 s main-thread block the worklet still processed 400 of 412 expected frames, the ScriptProcessor 211 to 217.
- **Push-to-talk release delay 150 ms.** Keeps the microphone open after the key is released so the end of a word is not cut. Measured close time after release: 5 ms at 0, 508 ms at 500, 1515 ms at 1500. Window blur and tab hide close at once.
- **Jitter buffer 60 ms.** `receiver.jitterBufferTarget` and `playoutDelayHint` (was a fixed 20 ms hint): reads 20 then 400 after changing it, and `jitterBufferTargetDelay / jitterBufferEmittedCount` averaged 400 ms at 400. Higher means fewer dropouts and more latency.
- **Volume above 100% and the limiter.** At or below 100% the element volume is used. Above it the stream is routed through a Web Audio gain node and a shared compressor used as a limiter (ratio 20, knee 0, threshold -3 dB by default, adjustable), and the element is set to volume 0 but kept playing (Chromium plays a WebRTC stream through Web Audio only while an element holds it). Witnessed: gain 2 at master 200%, 2.5 for a person at 250%, threshold -12 read back from the node, the element returns to plain volume when the gain drops to 40%. The output device is applied to the elements and to the boost bus context.
- **Playback quality.** The audio context latency hint: base latency 0.0116 s (lowest latency) against 0.0213 s (highest stability).

## Hub encode quality and the room policy

The hub re-encodes every speaker for every listener, so its settings are the room's ceiling. Three keys (group Hub, only used while you are the hub): `hubBitrateKbps` 128 (8 to 510), `hubStereo` on, `hubFec` on. They are applied two ways: the relay senders' `maxBitrate`, and by rewriting the remote description the hub receives so the encoder follows the hub's `maxaveragebitrate`, `stereo` and `useinbandfec` whatever each listener asked for. The hub advertises the effective values in its presence (`hubQuality`), and `window.nostrVoice.roomQuality()` (shown at the top of the Advanced pane) gives every peer the hub, its bitrate, stereo, FEC, who set it and the effective figure for your voice, the lower of your uplink and the hub.

A server admin (rank 3 or above, the radio rule) can set a room policy: kind 30078, d `zellous-voice-quality:<roomId>`, content `{"v":1,"bitrateKbps":..,"stereo":..,"fec":..,"ts":..}` (`{"v":1,"clear":true}` removes it). The newest event by an admin wins and replaces the hub's own values for the whole room; a policy signed by anyone else is held and ignored. Witness `scripts/ship/hub-quality.mjs`.

## Measured audio quality (no listener, ledger 349)

Source: no recorded speech exists on this host (no audio files, no text to speech), so the signal is a **formant-synthesised speech-like sample** (`scripts/ship/audio-lab.mjs`, `synthSpeech`: glottal pulses at a moving 90 to 150 Hz pitch through four resonators with moving vowels, syllable envelope and gaps; a variant adds white-noise fricative bursts), 10 s at 48 kHz. Treat the figures as measurements of the codec and the path on a speech-like signal, not as a statement about perceived quality of a real voice. Metrics (`audio-lab.mjs`): SNR after a least-squares gain fit and block alignment (waveform match, meaningful only for the voiced signal because Opus does not code noise-like content waveform-exactly), log-spectral distance LSD in dB over 100 Hz to 16 kHz on bins within 60 dB of the frame peak (robust to timing and phase), and the highest frequency within 40 dB of the spectral peak.

**Opus encoder through WebCodecs** (exact, no network; `SCENARIO=webcodecs node scripts/ship/audio-quality.mjs`; libopus as in Chromium, complexity 10, FEC on, DTX off, 20 ms frames):

| Opus | SNR voiced (dB) | LSD voiced (dB) | LSD with fricatives (dB) | bandwidth with fricatives (Hz) |
|---|---|---|---|---|
| 1ch voip 24 kbps | 2.4 | 6.3 | 6.6 | 20602 |
| 1ch voip 48 kbps | 2.7 | 4.7 | 4.7 | 20602 |
| 1ch voip 96 kbps | 3.9 | 3.2 | 2.7 | 20625 |
| 1ch voip 128 kbps | 3.8 | 2.6 | 1.9 | 20625 |
| 1ch voip 510 kbps | 4 | 1.5 | 0.7 | 20625 |
| 1ch audio 24 kbps | 10.5 | 6.3 | 6.6 | 20602 |
| 1ch audio 48 kbps | 11.8 | 4.6 | 4.8 | 20602 |
| 1ch audio 64 kbps | 12 | 3.9 | 3.8 | 20625 |
| 1ch audio 96 kbps | 12.5 | 2.9 | 2.7 | 20602 |
| 1ch audio 128 kbps | 12.5 | 2.2 | 2 | 20602 |
| 1ch audio 192 kbps | 12.7 | 1.4 | 1.1 | 20625 |
| 1ch audio 256 kbps | 12.7 | 1 | 0.7 | 20625 |
| 1ch audio 510 kbps | 12.7 | 0.9 | 0.7 | 20625 |
| 2ch audio 96 kbps | 12.4 | 2.9 | 2.8 | 20625 |
| 2ch audio 128 kbps | 12.5 | 2.2 | 2.1 | 20625 |
| 2ch audio 510 kbps | 12.7 | 0.9 | 0.7 | 20625 |

Reading: the waveform SNR of the voiced signal reaches 12.5 dB at 96 kbps and does not rise afterwards (12.7 at 510); the spectral distance keeps falling (2.9 at 96, 2.2 at 128, 1.4 at 192, 1.0 at 256, 0.9 at 510). The voice application mode at 96 kbps and above is worse than the audio mode on SNR (3.9 against 12.5) and slightly worse on LSD (3.2 against 2.9). Below 64 kbps the audio mode loses bandwidth first. Stereo costs nothing at 128 kbps and above on this mono signal. A pure two-tone calibration gave 27.3 dB at 64 kbps and 27.5 dB at 510 kbps, so about 27 dB is this pipeline's ceiling, not a defect of the settings.

**Through the real WebRTC path** (two Chromium clients, sender bus tapped before the encoder and the receiver tapped after decode, LSD of receiver against sender; single runs, differences under about 1 dB are inside the run to run noise): direct, 48 kbps 6.0 dB, 96 kbps 4.6, 128 kbps 4.3, 510 kbps 4.3; DTX on 4.4; FEC off 5.5 (against 4.6 with FEC on). Through a hub with a member speaking at 96 kbps: hub 48 kbps 6.9, hub 96 kbps 6.2, hub 128 kbps 6.6, hub 256 kbps 3.8, speaker and hub both 510 kbps 3.0. Delay sender to listener: about 75 to 98 ms direct and 140 to 170 ms through the hub.

**Why 96 kbps and 128 kbps**: the codec's own SNR stops improving at 96 kbps and the spectral distance reaches 2.2 at 128 kbps; going to 256 kbps buys about 1 dB of LSD for 2x the bandwidth, and the hub multiplies it by the listeners. The hub default of 128 kbps is therefore the knee, 192 or 256 are choices for a music room. The WebRTC path adds a floor of about 3.6 dB of LSD that no bitrate removes (time stretching and packet loss concealment in the receiver).

**Noise suppression** (speech sample plus a 10 dB pink noise and 50 Hz hum mix; mean energy of the loudest 12 percent of 20 ms frames against the quietest 30 percent, read on the sender bus; the fake capture device cannot apply browser processing, so Browser equals Off here): Off, speech frames -15.0 dB, noise-only frames -33.8 dB, difference 18.8 dB. RNNoise: noise-only frames -68.8 and -65.9 dB in two runs (a 32 to 35 dB reduction), difference 32.0 to 34.5 dB, but speech frames also fell to -34.3 and -33.9 dB (about 19 dB lower), because the model does not accept the synthetic voice as speech. That speech loss is a property of the test signal; a real voice is the thing still to measure.

## Not provided

- **Radio volume.** The radio is played by the Discord bridge into Discord; no radio audio reaches the Zellous client, so there is nothing for a client control to change. The station's own volume stays in the radio panel (admin).
- **Opus complexity** (see above) and encoder application mode (voice or audio): not exposed by browsers.

## Settings file

`{"kind":"zellous-voice-settings","version":1,"exportedAt":...,"settings":{...},"peerVolumes":{pubkey:volume},"profiles":{deviceId:{...}}}`. Import checks the kind and the version (a newer version is refused), clamps every value to its range, ignores unknown keys, and merges profiles. Reset puts one setting, or all, back to the default in the table.
