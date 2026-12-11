# Sound

### F-018 Deck and master volume
- Status: active
- Area: output / sound
- Behavior:
  - Every deck has a volume (0 to 400; above 100 boosts and can distort) and a mute (deck menu, "Sound…"); the Sound chip popover has a master volume next to Mute all. Sound is deck volume times master volume, 0 when either is muted; a change is smooth and does not replay the live video.
  - The transport bar has a mute and a level for the deck on air, never the selected deck; both are saved to that deck. Above 100% the transport level tooltip shows the boost hint.
  - The mouse wheel over a level changes it (5 per notch, 1 with Shift); the number is an editable field clamped to 0 to 400 (decks) or 0 to 100 (master). A deck not on air is set in its menu or the Audio mixer.
  - Output sound goes through the Web Audio API and falls back to the video's own volume.
  - A build older than 2026-11-27 cuts a deck volume above 100 down to 100.
  - PowerPoint decks (Native, not LibreOffice on Linux), for now: PowerPoint plays its own video sound, so while one is on air (or selected with nothing on air) the transport bar has no meter, level, Mute or Monitor, only a speaker-off icon with "PowerPoint plays its own sound. Change its volume in Windows."; the master level and Mute outside the transport bar are disabled. Its mixer strip and its menu "Sound…" are always disabled. No saved deck or master level or mute applies to its copies; Black and KV still stop them. Bridgecast cannot silence PowerPoint's own playback on this PC.
- Code: src/shared/audio-levels.ts, src/renderer/src/output-audio.ts, src/renderer/src/components/VolumeSlider.tsx, src/renderer/src/components/VolumeNumber.tsx, src/renderer/src/components/LiveDeckSound.tsx, src/renderer/src/components/DeckSound.tsx, src/renderer/src/components/useVolumeWheel.ts
- Tests:
  - src/shared/audio-levels.test.ts
  - src/renderer/src/components/volume-input.test.ts
  - src/renderer/src/components/volume.test.ts
  - src/renderer/src/components/live-deck-sound.test.ts
  - src/renderer/src/output-audio.test.ts
  - e2e/smoke.mjs › "Mute audio mutes the HDMI output's playing video at once and is saved"
- Manual: docs/test-checklist.md › "Kontrol suara live"
- Spec: docs/superpowers/specs/2026-11-27-live-sound-controls-design.md
- Changed:
  - 2026-11-27 volume range 0 to 200 and live sound controls
  - 2026-12-03 volume range 0 to 400
  - 2026-12-05 wheel and typed percentage; the level of the deck on air is set only in the transport bar
  - 2026-12-11 sound controls disabled for PowerPoint decks (until #83)
  - 2026-12-11 the transport bar drops its sound controls for a PowerPoint deck and shows one note (owner request)


### F-019 Sound devices and routes
- Status: windows-only
- Area: output / Settings > Sound
- Behavior:
  - Settings > Sound holds the audio device ("Default (Windows)", "Default (system)" on Linux and macOS, or a named device; the private LibreOffice sink `pptshare_lo` is never listed), Monitor device ("Same as output device" or a named one) and Sound to (Local device, Network, Both). The Sound chip popover has the same pickers.
  - Rule: exactly one window plays the sound on this PC (the HDMI window while it shows, otherwise the OMT window while OMT runs); route Network silences this PC, Local keeps it off the network.
  - A saved device that is not connected shows a warning and plays on the default device. Monitor plays on the output device when its own device is gone; the audience never hears Monitor.
  - The transport sound button mutes the output sound (HDMI, native PowerPoint, web decks and the network sound).
  - Windows device lists, unplug and default-follow are unverified.
  - PowerPoint deck video sound: OMT/NDI keep Bridgecast's copy. An output window adds its copy only when its audio device is not the PC's default device (PowerPoint already sounds on the default one, so a copy there doubles it). The operator window never plays it.
- Code: src/renderer/src/components/SoundSection.tsx, src/renderer/src/components/AudioDevicePicker.tsx, src/renderer/src/components/AudioSection.tsx, src/renderer/src/audio.ts, src/renderer/src/use-monitor-sound.ts
- Tests:
  - src/renderer/src/audio.test.ts
  - e2e/smoke.mjs › "choosing an audio device routes the output sound to it via setSinkId"
  - e2e/smoke.mjs › "a saved audio device that is gone shows the warning in the HDMI section"
  - e2e/network.mjs › "HDMI showing: exactly one window plays locally (HDMI), the HDMI window never taps"
  - e2e/network.mjs › "route OMT: nobody plays locally, the OMT window taps"
- Manual: docs/test-checklist.md › "Program sound meter and operator Monitor (Windows)"
- Spec: docs/superpowers/specs/2026-10-27-canvas-audio-levels-design.md
- Changed:
  - 2026-11-27 Monitor device added
  - 2026-12-11 no second copy of PowerPoint's sound on the default device or in the operator window


### F-020 Audio mixer and level meter
- Status: windows-only
- Area: operator / Audio panel
- Behavior:
  - The Audio panel is a mixer with a fader and meter per deck, a master, a limiter and Mute all; the Program sound meter shows the level of what is on air.
  - A fader accepts the wheel and a typed percentage like the other volume controls.
  - A PowerPoint deck's strip is disabled, and while one is on air or selected so are the master level, Mute and Monitor, with one note (see F-018).
- Code: src/renderer/src/components/AudioMixer.tsx, src/renderer/src/components/MixerFader.tsx, src/renderer/src/components/AudioMeter.tsx, src/renderer/src/components/ZoneMeter.tsx, src/renderer/src/mixer-model.ts, src/shared/limiter.ts, src/shared/audio-meter.ts, src/renderer/src/limiter.worklet.ts
- Tests:
  - src/renderer/src/mixer-model.test.ts
  - src/shared/limiter.test.ts
  - src/shared/audio-meter.test.ts
  - e2e/mixer.mjs › "a fader at 250 saves audio.volume 250"
- Manual: docs/test-checklist.md › "Audio Mixer and limiter (Windows)"
- Spec: docs/superpowers/specs/2026-11-28-audio-mixer-design.md
  - 2026-12-11 PowerPoint strips and, while one is live, the master controls disabled
