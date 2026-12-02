# Audio and video settings

How to reach them: the gear button in the voice room, or Settings, Voice and Audio, "Open voice and video settings". "Advanced voice settings" in that dialog holds everything below. Settings are stored on the device and travel with the settings export file. The audio values, ranges and measurements are in `voice-settings.md`.

## Presets

| Preset | What it sets |
|---|---|
| Voice | 64 kbps mono, noise suppression, echo cancellation and auto gain on, silence not sent |
| Music | 256 kbps stereo, microphone processing off |
| Low data | 24 kbps mono, 60 ms packets, silence not sent |
| Max | 510 kbps stereo, constant bitrate, microphone processing off |

Channel changes apply on rejoin; the dialog offers "Rejoin voice now".

## Other audio controls

Input limiter, input gain, a clipping warning under the microphone test, a test sound on the chosen speaker (local only), and "Share sound with the screen". Shared sound is mixed into your voice stream, so the room and a Discord bridge hear it, also while your microphone is muted. It needs a joined microphone, and the browser decides whether the chosen screen or tab offers sound.

## Camera and screen

Camera: device, resolution to 1080p, frame rate, bitrate cap, codec (only those the browser can send), a preview that sends nothing, a mirrored own picture, background blur where the browser reports it. Screen: resolution, frame rate, detail or motion, bitrate cap. Viewers choose Automatic, Full or Low data for what they receive, and can pin a video tile or open it full screen. The room hub can cap each video stream it relays.

## What cannot be honoured

- The Discord bridge carries audio only: no camera, no screen picture. It re-encodes audio at no more than the Discord server voice bitrate (96 kbps unless the server is boosted) in 20 ms packets.
- Through a room hub your video size, cap and codec shape only your upload to the hub. The hub re-encodes the picture with its own browser's codec and the hub video cap. Your audio is re-encoded at the hub or room policy bitrate.
- Browsers give no control of Opus complexity. RNNoise has no strength setting: mixing the raw microphone back in would comb-filter it.
- The browser cannot read the bridge's local health page, so the Discord limits in the dialog are fixed text. Live figures would need the bridge to publish them to the room.
- A viewer's quality request is ignored by a browser running an older version.

## Witness

`node scripts/ship/voice-av.mjs` (three browsers, fake camera, local relay) reads the live track settings, sender parameters and statistics for each control.
