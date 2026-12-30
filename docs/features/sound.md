<!-- acceptance: required -->

# Sound

### F-018 Deck and master volume

- Status: active
- Area: output / sound
- Acceptance:
  - AC-018.1 Given the deck sound popover ("Sound…" in the deck menu), then its volume slider
    ranges 0 to 400 with a mark at 100 and its mute is a switch; the master volume in the Sound
    chip popover ranges 0 to 100. [auto-blocked: #18]
  - AC-018.2 Given a saved deck sound, when it loads, then volume is rounded and clamped to
    0 to 400 and mute is kept only when it is a boolean; a missing or invalid value reads 100
    and not muted. [none]
  - AC-018.3 Given no saved master Mute, then it starts off and the output plays with sound.
    [auto: smoke › "Mute audio starts off (the output plays with sound)"]
  - AC-018.4 Given a deck at 50 and master at 50, then the output gain is 0.25 (deck times
    master); at 400 with master 100 it is 4. [auto: smoke › "deck 50 x master 50: output gain 0.25"]
  - AC-018.5 Given the deck is muted, then the output gain is 0 whatever its volume is.
    [auto: smoke › "deck muted: output gain 0.00, still the same <video> and take"]
  - AC-018.6 Given Mute all is off, when it is pressed in the Sound chip popover, then the HDMI
    output's playing video is muted at once and settings.json saves muted true.
    [auto: smoke › "Mute audio mutes the HDMI output's playing video at once and is saved"]
  - AC-018.7 Given Mute all is on, when it is pressed again, then the output video is unmuted
    and the saved flag is false. [auto: smoke › "Mute audio off unmutes the output video again"]
  - AC-018.8 Given a volume change while a video is live, then the same video element and the
    same take keep playing: the video is not replayed. [auto: smoke › "volumes back to 100: output gain 1.00, same <video> and take"]
  - AC-018.9 Given a gain change, then it is applied with a 15 ms time constant
    (setTargetAtTime), never a jump, so it does not click. [manual: test-checklist › "Kontrol suara live"]
  - AC-018.10 Given the deck-on-air sound control in the transport bar, then its mute and level
    edit the deck on air (not the master output sound), never the selected deck, and are saved
    to that deck; with nothing on air both are disabled.
    [manual: test-checklist › "Kontrol suara live"]
  - AC-018.11 Given the transport level is above 100, then its tooltip reads
    "Above 100% boosts the sound and can distort loud parts." [auto-blocked: #14]
  - AC-018.12 Given the mouse wheel over a level, then one notch changes it by 1, with or
    without Shift and whatever the Windows lines-per-scroll setting, up is louder, and Ctrl+wheel changes nothing. [auto-blocked: #14]
  - AC-018.13 Given the level number, when the operator types a percentage, then Enter or
    leaving applies it rounded and clamped (0 to 400 for a deck, 0 to 100 for master), Escape or
    invalid text restores the old value, and Enter or Escape leaves the field.
    [auto-blocked: #14]
  - AC-018.14 Given a deck that is not on air, then its level is set from its menu "Sound…" or
    its strip in the Audio mixer, and a change is saved 150 ms after the last one (flushed when
    the control closes). [auto-blocked: #24]
  - AC-018.15 Given output sound, then it plays through one Web Audio gain node; when Web Audio
    is unavailable, the video's own volume is used instead (never above 100%) and the video
    keeps playing. [none]
  - AC-018.16 Given a PowerPoint deck (Native, not LibreOffice on Linux) is on air, or selected with
    nothing on air, then on Windows the transport bar shows the meter, deck Mute, deck level
    (0 to 100, no boost above 100%), master Mute, and a disabled Monitor button; on macOS it has no
    meter, level, Mute or Monitor, only a speaker-off icon with "PowerPoint plays its own sound.
    Change its volume in macOS." (inside the Sound popover when narrow). [none]
  - AC-018.17 Given the same, then on Windows the master level and Mute outside the transport bar,
    the deck's mixer strip (0 to 100) and deck menu "Sound…" (0 to 100) are enabled with a short
    hint that the level also sets PowerPoint's volume in Windows; on macOS they stay disabled. [none]
  - AC-018.18 (Windows) Given a PowerPoint deck on air, then Bridgecast sets PowerPoint's own
    Windows audio session volume to deck times master (capped at 100%) and mutes it on deck Mute,
    master Mute, Black or KV, and the captured OMT/NDI copy follows the session so PC, HDMI, OMT
    and NDI hear the same level and silence; when the deck leaves air or Bridgecast closes, the
    session volume and mute are restored to what they were before. On macOS, Bridgecast cannot
    control PowerPoint's own playback. [none]
- Code: src/shared/audio-levels.ts, src/renderer/src/output-audio.ts, src/renderer/src/components/VolumeSlider.tsx, src/renderer/src/components/VolumeNumber.tsx, src/renderer/src/components/LiveDeckSound.tsx, src/renderer/src/components/DeckSound.tsx, src/renderer/src/components/useVolumeWheel.ts, src/main/slideshow/audio-pipe.ts, src/main/slideshow/powerpoint-engine.ts
- Tests:
  - src/shared/audio-levels.test.ts
  - src/main/slideshow/audio-pipe.test.ts
  - src/main/slideshow/powerpoint-engine.test.ts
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
  - 2026-12-11 sound controls that do not fit on the transport row collapse into the Sound popover (#89, owner request)
  - 2026-12-18 (Windows) PowerPoint deck and master volume (0 to 100) and Mute control PowerPoint's Windows audio session, with restore on off air and quit; controls re-enabled on Windows (approved by owner, Orca item 28)
  - 2026-12-23 one wheel notch changes a level by 1 (was 5, 1 with Shift), approved by owner


### F-019 Sound devices and routes

- Status: windows-only
- Area: output / Settings > Sound
- Acceptance:
  - AC-019.1 Given the audio device picker, then its first option reads "Default (Windows)" on
    Windows and "Default (system)" on Linux and macOS, followed by the named outputs.
    [auto: smoke › "audio device list starts with the Default option"]
  - AC-019.2 Given the Linux device list, then the private LibreOffice sink `pptshare_lo` is
    never offered as an output. [manual: test-checklist › "Kontrol suara live"]
  - AC-019.3 Given the device list, then Chromium's virtual "default" and "communications"
    outputs are left out (the Default option covers them). [none]
  - AC-019.4 Given Settings > Sound or the Sound chip popover, then both hold the audio device,
    the Monitor device (first option "Same as output device") and Sound to (Local device,
    Network, Both). [auto-blocked: #18]
  - AC-019.5 Given a saved audio device that is not connected, then the picker warns "The saved
    audio device is not connected. Sound plays on the Windows default device." (the "system"
    default off Windows), shows the saved device as a disabled "Saved device (not connected)"
    option, and the output plays on the default device.
    [auto: smoke › "a saved audio device that is gone shows the warning in the HDMI section"]
  - AC-019.6 Given a saved Monitor device that is gone, then the picker warns "The saved
    Monitor device is not connected. Monitor plays on the output device." and Monitor plays on
    the output device. [auto-blocked: #18]
  - AC-019.7 Given HDMI is showing and Sound to = Both, then exactly one window plays sound on
    this PC: the HDMI window; the OMT window taps but never plays locally.
    [auto: network › "HDMI showing: exactly one window plays locally (HDMI), the HDMI window never taps"]
  - AC-019.8 Given HDMI is not showing, Sound to = Both and a network sender runs, then the OMT
    window plays the sound locally and the HDMI window stays silent.
    [auto: network › "HDMI hidden, OMT on: exactly ONE window plays local sound (OMT); the HDMI window never taps"]
  - AC-019.9 Given Sound to = Both, HDMI off and a network sender runs, then the OMT window
    plays locally and taps: exactly one local window.
    [auto: network › "HDMI off, route both: OMT local on, tap on, exactly one local window"]
  - AC-019.10 Given Sound to = Network, HDMI off and a network sender runs, then nobody plays
    locally and the OMT window taps the sound.
    [auto: network › "route OMT: nobody plays locally, the OMT window taps"]
  - AC-019.11 Given Sound to = Local device, HDMI off and a network sender runs, then the OMT
    window plays locally and does not tap.
    [auto: network › "route Local: OMT window local on, tap off"]
  - AC-019.12 Given HDMI is not showing and no network sender runs, then the operator window
    plays the Program sound on the output device.
    [manual: test-checklist › "Program sound meter and operator Monitor (Windows)"]
  - AC-019.13 Given an output window plays sound, when Monitor is on, then the operator window
    plays it too, on the Monitor device, or on the output device when that is not set or is
    gone. [manual: test-checklist › "Program sound meter and operator Monitor (Windows)"]
  - AC-019.14 Given the output sound button, then it mutes the one output gain: HDMI, native
    PowerPoint, web decks and the network tap together. [none]
  - AC-019.15 Given Mute is on, when the app restarts, then it is still on.
    [auto: smoke › "Mute audio is still on after restarting the app"]
  - AC-019.16 Given a saved audio device, when the app restarts, then the same device is still
    selected. [auto: smoke › "the saved audio device is still selected after restarting the app"]
  - AC-019.17 Given the HDMI display is unplugged (the window is hidden), then it plays no
    sound even with Mute off, and with Mute on it stays muted when it shows again.
    [auto: smoke › "unplugged: the hidden output plays no sound though the saved Mute is off"]
  - AC-019.18 (Windows) Given the real device list, an unplugged device or a changed default
    device, then the warning shows and the sound follows the default device (not yet verified
    on real hardware).
    [manual: test-checklist › "Program sound meter and operator Monitor (Windows)"]
  - AC-019.19 Given PowerPoint deck sound, then OMT/NDI keep Bridgecast's captured copy (at the same
    level as PowerPoint's session on Windows) and the operator window never plays a local or Monitor
    copy. [none]
  - AC-019.20 (Windows) Given the same, then an output window adds its copy only when its audio
    device is not the PC's default device, so the sound is not doubled. [none]
  - AC-019.21 (Windows) Given a WebView2 web page on air, then the page plays by itself on the PC's
    default device, output and operator windows add their copy only for a device that is not the
    default, and OMT/NDI keep the captured copy.
    [auto: web-sound › "route Local: the page on air is heard once"]
    [auto: web-sound › "route Both: heard once and sent to the network"]
  - AC-019.22 (Windows) Given the same and route Network, then the page is still heard on this PC.
    [auto: web-sound › "route Network: sent to the network, still heard on this PC"]
  - AC-019.23 (Windows) Given a WebView2 web page on air, then deck volume times master sets the
    page's own level up to 100%, in every frame, for media elements and Web Audio, while it plays
    and after a navigation, a reload or a restart of the web helper; the page still reads the
    volume it set itself. [auto: web-sound › "deck volume 10 % plays and sends 10 %"]
    [auto: web-sound › "a media element follows the level over its own volume"]
    [auto: web-sound › "a media element in a cross-origin frame follows the level"]
    [auto: web-sound › "a media element routed through Web Audio is scaled once"]
    [auto: web-sound › "a detached element that plays by itself follows the level"]
    [auto: web-sound › "the level changes while the page plays"]
    [auto: web-sound › "a reload keeps the level"]
    [auto: web-sound › "a restarted helper keeps the level and one copy"]
  - AC-019.24 (Windows) Given the same, then the network gets the level once (25% sends 25%), and
    only the part above 100% is added for the network or another audio device; this PC's default
    device never goes above 100% for a web page.
    [auto: web-sound › "route Both at 25 % sends exactly 25 %"]
    [auto: web-sound › "deck volume 400 % plays at 100 % and sends 400 %"]
  - AC-019.25 (Windows) Given a page whose player sits in a closed declarative shadow root, then
    the level does not reach it; Mute, Black and KV still silence it (known limit). [none]
- Code: src/renderer/src/components/SoundSection.tsx, src/renderer/src/components/AudioDevicePicker.tsx, src/renderer/src/components/AudioSection.tsx, src/renderer/src/audio.ts, src/renderer/src/use-monitor-sound.ts
- Tests:
  - src/renderer/src/audio.test.ts
  - e2e/smoke.mjs › "choosing an audio device routes the output sound to it via setSinkId"
  - e2e/smoke.mjs › "a saved audio device that is gone shows the warning in the HDMI section"
  - e2e/network.mjs › "HDMI showing: exactly one window plays locally (HDMI), the HDMI window never taps"
  - e2e/network.mjs › "route OMT: nobody plays locally, the OMT window taps"
  - e2e/web-sound.mjs › "route Both: heard once and sent to the network"
  - e2e/tauri-live.mjs › "a late sound reply does not put the console behind the saved sound"
- Manual: docs/test-checklist.md › "Program sound meter and operator Monitor (Windows)"
- Spec: docs/superpowers/specs/2026-10-27-canvas-audio-levels-design.md
- Changed:
  - 2026-11-27 Monitor device added
  - 2026-12-11 no second copy of PowerPoint's sound on the default device or in the operator window
  - 2026-12-18 (Windows) PowerPoint loopback capture follows PowerPoint's session volume and mute; no monitoring copy on the default device or operator window (approved by owner, Orca item 28)
  - 2026-12-24 (owner) a WebView2 web page on air gets no second copy on the default device (#62, #208)
  - 2026-12-24 (owner) deck volume times master sets a WebView2 page's own level, at most 100% on
    the PC


### F-020 Audio mixer and level meter

- Status: windows-only
- Area: operator / Audio panel
- Acceptance:
  - AC-020.1 Given the Audio panel, then it has the Master strip and one strip per deck in
    library order; only the on-air deck's strip says ON AIR, a strip that is not on air and
    cannot make sound says No sound, and an empty event says "This event has no decks yet."
    [auto-blocked: #24]
  - AC-020.2 Given a deck fader set to 250, then audio.volume 250 is saved after the debounce,
    the field reads 250, and the dB readout is +8 dB. [auto-blocked: #24]
  - AC-020.3 Given a fader number, when it is clicked, then its text is selected.
    [auto-blocked: #24]
  - AC-020.4 Given a fader number with a typed value, then Enter applies it and leaves the
    field. [auto-blocked: #24]
  - AC-020.5 Given a fader number with a typed value, then Escape restores the saved level.
    [auto-blocked: #24]
  - AC-020.6 Given a focused fader, then PageUp and PageDown step 10 and the arrows step 1
    without stepping the Program; the wheel steps it like every volume control (1 per notch). [auto-blocked: #24]
  - AC-020.7 Given a deck fader, then a double-click resets it to 100. [auto-blocked: #24]
  - AC-020.8 Given the Master fader, then it tops at 100 and saves masterVolume.
    [auto-blocked: #24]
  - AC-020.9 Given the mixer's Mute and the transport's output sound button, then they show and
    set one shared state (the master mute flag, not the deck-on-air mute).
    [auto-blocked: #24]
  - AC-020.10 Given the limiter, then its ceiling is -1 dBFS with 5 ms lookahead and 150 ms
    release, a signal below the ceiling passes bit-identical, and an overdriven one never
    exceeds the ceiling. [none]
  - AC-020.11 Given the limiter cannot load, then the gain is capped at 100% and the mixer says
    "Limiter unavailable: volume is capped at 100%." [none]
  - AC-020.12 Given the Program meter, then the bar is the post-limiter RMS on a -60 to
    0 dBFS scale, a thin line holds the peak for 1.5 s and the number states it, and the zones
    are clip above 0 dBFS, safety above -12, target above -28 and low above -60 (a level exactly
    on an edge belongs to the zone below). [none]
  - AC-020.13 Given the meter is muted, then it rests empty and says "Muted" in words, not
    colour alone; with no sound it says "No sound".
    [manual: test-checklist › "Program sound meter and operator Monitor (Windows)"]
  - AC-020.14 Given CLIP, when the pre-limiter peak reaches 0 dBFS, then it latches until it is
    clicked or the on-air deck changes. [auto-blocked: #24]
  - AC-020.15 Given a native deck whose sound bypasses Web Audio (fallback or device route),
    then the sound is capped at 100% (the fader still reaches 400) and, only while the fader is
    above 100%, a warning icon stands beside the % value, named and with the tooltip "This deck
    plays at 100% at most right now."; the icon takes keyboard focus, the strip does not move when
    it comes or goes, and no text stands under the strip. (Windows) A web deck's strip does the
    same while its page plays itself on the default device and route Local leaves no copy to boost.
    [manual: test-checklist › "Audio Mixer and limiter (Windows)"]
  - AC-020.16 Given a deck strip's gear, then it opens the deck sound popover and leaves the
    Program unchanged. [auto-blocked: #24]
  - AC-020.17 Given a PowerPoint deck on Windows, then its strip (fader 0 to 100, Mute, gear) and
    the master fader and Mute are enabled with a short hint, while Monitor stays disabled; on macOS
    the strip and master controls stay disabled with one note (AC-018.16). [none]
- Code: src/renderer/src/components/AudioMixer.tsx, src/renderer/src/components/MixerFader.tsx, src/renderer/src/components/AudioMeter.tsx, src/renderer/src/components/ZoneMeter.tsx, src/renderer/src/mixer-model.ts, src/shared/limiter.ts, src/shared/audio-meter.ts, src/renderer/src/limiter.worklet.ts
- Tests:
  - src/renderer/src/mixer-model.test.ts
  - src/shared/limiter.test.ts
  - src/shared/audio-meter.test.ts
  - e2e/mixer.mjs › "a fader at 250 saves audio.volume 250"
- Manual: docs/test-checklist.md › "Audio Mixer and limiter (Windows)"
- Spec: docs/superpowers/specs/2026-11-28-audio-mixer-design.md
- Changed:
  - 2026-12-11 PowerPoint strips and, while one is live, the master controls disabled
  - 2026-12-18 (Windows) PowerPoint mixer strips (0 to 100) and master fader/Mute re-enabled; Monitor stays disabled (approved by owner, Orca item 28)
  - 2026-12-24 (owner) (Windows) a web deck's strip shows the boost note when the boost is heard nowhere
  - 2026-12-28 (owner) the boost note under the strip is gone; a warning icon shows only while the fader is above 100%
