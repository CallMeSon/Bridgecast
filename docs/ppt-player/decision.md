# PPT Player decision: building Bridgecast's engine on DeckCraft

## Verdict: **GO**, ready for the side-by-side check with PowerPoint

DeckCraft `v0.21.0` (`fc21937dcc043c6bff4f3e393521539db1ef3edc`) is the base of a player that needs
no PowerPoint or LibreOffice and no window, on Windows, Linux and macOS. On the owner's deck it plays
text, the 180 s video with sound and the moving 3D model at 1920x1080, 60 pictures per second, with
PowerPoint's press count (`slide 1, slide 2, step on slide 2, slide 3, end`).

## Measured on the owner's PC (RTX 5050, 12 logical CPUs, PC in use)

| Slide change | First picture | p95 while showing |
|---|---:|---:|
| 1, text (opening the show) | 121-138 ms | under 4 ms |
| 2, video | 31-41 ms | 12-15 ms |
| 3, 3D model | 29-30 ms | 6-7 ms |

- Slide 2 has one picture of 37-41 ms in most runs: the first one, or one while the video plays.
- Transitions (added to local copies, the owner's deck has none): first picture 11-35 ms, after it
  p95 `3.6-10.9 ms`, slowest `13.1 ms`, none over 16.7 ms. Measured: cut through black, fade, push,
  wipe, cover, uncover, split, shape.
- Memory: up to 500 MB resident, 75 MB graphics memory, 2 MB of decoded sound on the owner's deck,
  19 MB for a 15 minute test sound.
- On GitHub's runners (commit `ea0c88c2`, fixtures without transitions) Windows and Linux had no
  picture over 33.3 ms; the macOS virtual machine had a few up to 56 ms.
- The 3D model matches Office's stored picture at time 0: overlap `0.935`, outline within 1 px, mean
  colour difference `18.9/255`.

## What accepting it means

- **DeckCraft is young** (first published October 2026, breaking changes between releases). We pin
  one commit behind our own small interface.
- **Licences** are permissive except `symphonia` (MPL-2.0, unmodified, audio) and the fallback font
  in `epaint_default_fonts` (OFL-1.1 / Ubuntu font licence, needs attribution).
- **We own** the 3D drawing (`gltf` + `wgpu` + `glam`; light fitted to one picture), the drawing of
  transitions and the decoding of long sound in parts.
- **Not drawn:** metal and gloss textures on 3D models (stage 2; reported). Morph is drawn since
  2026-12-27 (`how-it-works.md`); its pictures are not yet compared with PowerPoint.
- **Missing fonts** are replaced and reported; dense slides can then break lines differently.

## Open for the side-by-side check

- A press during a transition: we end it and take the press. No Microsoft description found.
- A transition with only a speed (`spd`) and no exact length: Split took 1.5 s and Shape 2 s for "slow".
- Transitions that move background and content separately (Pan, Rotate, Window and similar) move the
  whole slide.
- 3D in the running show beyond time 0, and whole slides pixel by pixel.

## Not checked

- A second 3D model; the owner's deck on Linux or macOS hardware; a 30 minute soak.

## Next steps

| Step | Scope | Status |
|---|---|---|
| 1-3 | Evaluation, 60 fps, video and 3D model | Done |
| 4 | Side by side with PowerPoint, with captures the owner agrees to | Needs a time from the owner |
| 5 | Transitions, slide timing, long sound | Done |
| 6a | Headless helper program (`ppt-player-host`: `ppt-bridge` protocol, BGRA shared memory, PCM audio pipe) | Done |
| 6b | Bridgecast integration on Windows behind `BRIDGECAST_PPT_PLAYER=1` (`PowerPointEngine`, shared-memory pictures, per-deck sound, `hold`/`start`, ramped volume, crash recovery, `e2e/tauri-player.mjs`) | Done |
| 6c | Setting, pre-show report, import without PowerPoint, installer | Open |
