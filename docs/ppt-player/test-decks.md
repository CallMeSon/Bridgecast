# The two PowerPoint test decks

Owner's decision, 2 January 2027: on Linux, PowerPoint files play only with our own player
(`native/ppt-player`). These two decks say how ready it is. Nothing in the player was repaired for
this test.

| deck in `fixtures/` | slides | what is in it |
|---|---|---|
| `all-effects.pptx` | 241 | every animation effect and transition PowerPoint would make, video, sound, shapes, WordArt, table, 3D model, links |
| `smartart-charts.pptx` | 257 | 176 SmartArt layouts, 80 chart types, 1 equation |

## How the files are made again

Both scripts need Windows with PowerPoint. Nothing of them runs in CI.

1. `native/ppt-player/tools/make-all-effects.ps1 [-Deck <file>] [-Overwrite]`. No window. Needs
   ffmpeg and `fixtures/journey/clip.mp4`. Prints what PowerPoint refused and checks the slide and
   effect counts. PowerPoint made no Zoom and no Shimmer exit.
2. `native/ppt-player/tools/make-smartart-charts.ps1`. PowerPoint runs minimised and charts open
   Excel. It refuses while PowerPoint or Excel is running. The deck has no animated SmartArt or chart.
3. Copy each file into `fixtures/` under the names above and set the author to `Bridgecast`
   (`docProps/core.xml`). The workbooks inside the chart deck keep the creator `PC`, the generic
   Windows account they were made under.

## How they are played

```
gh workflow run ppt-player.yml --ref <branch> -f decks=true
```

About 30 minutes, on `ubuntu-latest` and `windows-latest` side by side, with the stand-in fonts of the
normal player build. `native/ppt-player/tools/test-decks.py` does the work: every slide at rest
(`ppt-player-host export`), then every transition and animation step from start to end
(`ppt-player-probe --steps`).

Artifacts: `test-decks-Linux` and `test-decks-Windows` (pictures, `steps.jsonl`, times),
`test-decks-compare` (one CSV line per slide, contact sheets).

Run behind this list: https://github.com/CallMeSon/Bridgecast/actions/runs/53277473966

## Result in short

- Both systems open and draw all 498 slides. No crash, panic, hang or empty picture.
- 226 animation steps and 156 transitions played, 240 of 241 slides in the show (233 is hidden).
- SmartArt is drawn. Charts, many animation effects and some transitions are simpler or wrong.
- Slides at rest were then compared with PowerPoint's own pictures of both decks, which showed more
  faults than the first look: charts, eight SmartArt layouts, WordArt and a few shapes.
- The player reports the simpler, wrong and missing items (see "What the player reports itself"). The
  run behind this list is older and shows only some of those notices.

## Time, memory and speed

| at 1920 x 1080: time, most memory | Linux | Windows |
|---|---|---|
| every slide at rest, `all-effects` | 6.0 s, 182 MB | 6.3 s, 107 MB |
| every slide at rest, `smartart-charts` | 3.6 s, 103 MB | 3.5 s, 106 MB |
| playing every step, `all-effects` (in real time) | 1158 s, 375 MB | 1156 s, 137 MB |
| playing every step, `smartart-charts` (no animation) | 56 s, 272 MB | 56 s, 152 MB |

The runners have **no graphics card** (Linux draws Vulkan on the processor, Windows has none), so the
frame times say nothing about the show computer.

Frames over 16.7 ms: 10.6 % on both systems (about 6 000 of 57 100). All are in transitions but 8 on
Windows, one or two to an animation step. The middle frame of a step took at most 6.8 ms on Linux and
9.8 ms on Windows. Slides whose transition was over 16.7 ms in most
frames (the list moves from run to run; the run before had 12.7 % on Windows):

- Linux (53): 42-43, 46, 68, 70-72, 97-103, 105, 114, 116, 118, 120-122, 125-126, 129-130, 139,
  142-149, 151-152, 155-158, 163-166, 175-179, 183, 185-186, 194
- Windows (50): 42-43, 46, 97-103, 105, 107, 114, 116, 118, 120-122, 125-126, 129-130, 139, 142-149,
  151-152, 155-158, 163-166, 175-179, 183, 185-186, 191

## Linux against Windows

The pictures at rest are the same to the eye: the similarity (SSIM, as in `compare.py`) is at least
0.974 on every slide, the median about 0.995. The player's notices are the same, and the same steps
stand still or only appear. Fonts differ: Windows has Arial and Calibri, Linux draws with Liberation
Sans and Carlito (same line breaks). One frame count differs, on the video slide 203.

## The list

"Right" means: nothing wrong to the eye. Whether it matches PowerPoint is **not decided** here.
`5.6` is slide 5, animation step 6. The list is the same for Linux and Windows.

### Slides at rest (`all-effects.pptx`)

Compared with PowerPoint's own pictures (made on the owner's PC, 1080 high, side by side by eye).
"Right" means no difference seen that way.

- **Right:** every slide not named here.
- **Simpler:** 216 WordArt: PowerPoint shows styles 8 to 12 clearly; the player shows 8, 9 and 10
  nearly invisible and 11 and 12 without their blue and green. 222 and 238: action button icons are
  smaller and paler. 227: the soft edge is much blurrier. 228 "3D model: still" to 232: the still
  poster picture, because the model in the deck has no normals (reported).
- **Wrong:** 221 Vertical and Horizontal Scroll: the rolled ends are flat ellipses. 222: the Help and
  Information action buttons are plain circles without "?" and "i".
- Too small to list or report: the reflection on 227 does not mirror the words.

### Entrance (slides 2-10) and exit (slides 16-24)

- **Right:** Appear, Fly, Box, Circle, Diamond, Fade, Peek, Plus, Split, Strips, Wipe, Bounce, Grow And
  Turn, Rise Up, Ascend, Faded Swivel, Descend, Spinner, Expand (entrance and exit), Faded Zoom
  (entrance).
- **Simpler, a plain fade, entrance:** 2.3 Blinds, 2.5 Checkerboard, 3.1 Crawl, 3.3 Dissolve, 4.2
  Random Bars, 4.3 Spiral, 4.5 Stretch, 5.1 Swivel, 5.2 Wedge, 5.3 Wheel, 5.5 Zoom, 6.1 Boomerang, 6.3
  Color Reveal, 6.5 Ease In, 6.6 Float, 7.2 Light Speed, 7.3 Pinwheel, 7.5 Swish, 7.6 Thin Line, 8.1
  Unfold, 8.2 Whip, 8.4 Center Revolve, 9.1 Sling, 9.3 Stretchy, 9.4 Zip, 9.5 Arc Up, 10.1 Glide, 10.3
  Flip, 10.5 Fold.
- **Simpler, a plain fade, exit:** 16.3 Blinds, 16.5 Checkerboard, 17.1 Crawl, 17.3 Dissolve, 18.2
  Random Bars, 18.3 Spiral, 18.5 Stretch, 19.1 Swivel, 19.2 Wedge, 19.3 Wheel, 19.5 Zoom, 20.1
  Boomerang, 20.3 Color Reveal, 20.5 Ease In, 20.6 Float, 21.2 Light Speed, 21.3 Pinwheel, 21.5 Swish,
  21.6 Thin Line, 22.1 Unfold, 22.2 Whip, 22.4 Center Revolve, 23.1 Sling, 23.3 Stretchy, 23.4 Zip,
  23.5 Arc Up, 24.1 Glide, 24.3 Flip, 24.4 Fold.
- **Wrong:** 3.5 and 17.5 Flash Once (a fade, no flash; the entrance stays). 6.4 and 20.4 Credits (a 15
  second fade, no scroll). 5.6 Random Effects only appears; 19.6 Random Effects only disappears. 10.4
  Shimmer: the shape is on the slide before its click. 23.6 Faded Zoom grows huge instead of
  shrinking.

### Emphasis (slides 11-15)

- **Right:** 11.1 Change Fill Color, 11.6 Grow Shrink, 12.2 Spin, 12.3 Transparency, 13.3 Color Blend,
  13.5 Complementary Color, 14.2 Darken, 14.5 Flicker, 15.1 Lighten, 15.3 Teeter, 15.5 Wave.
- **Simpler:** 11.4 Change Font Size (the whole shape grows), 12.5 Blast, 14.4 Flash Bulb, 14.6 Grow
  With Color (no colour), 15.2 Style Emphasis, 15.4 Vertical Grow (grows in both directions).
- **Missing, stands still:** 11.2 Change Font, 11.5 Change Font Style, 12.6 Bold Reveal, 14.3
  Desaturate.
- **Wrong:** 11.3 Change Font Color and 12.1 Change Line Color (the fill changes). 12.4 Bold Flash (the
  shape darkens). 13.1 Brush On Color, 13.2 Brush On Underline, 13.4 Color Wave, 13.6 Complementary
  Color 2, 14.1 Contrasting Color (only a short change of size).

### Motion paths and timing (slides 25-38)

- **Right:** all 64 motion paths (slides 25-35) move; the exact shape of each path needs PowerPoint.
  36 "start and repeat": on click, with, after, delay, repeat and auto-reverse.
- **Simpler:** 37 "text builds", steps 4 and 5: by word and by letter fade whole paragraphs together.
- **Missing:** 38 "trigger": the target never appears. The player can take a click on a shape
  (`click_shape`), but `ppt-player-host` has no command for it, so nothing can send one.

### Transitions (slides 39-200, each named after its transition)

- **Right:** every transition not named here, from 39 None to 200 Morph letters.
- **Simpler, a plain cross-fade:** 123-124 Conveyor, 127-128 Window, 131-134 Fly Through, 135-136
  Reveal Smooth, 140-141 Ferris Wheel, 159-162 Rotate, 167-170 Orbit, 171-174 Pan. Not reported.
- **Simpler:** 137-138 Reveal Black (a fade through black). 187-190 Page Curl (a straight edge wipes,
  no curl).
- **Wrong:** 61-64 Uncover diagonal (over in about a third of its time). 79 Box Out and 80 Box In (a
  small copy of the slide zooms, and is done half way). 99-102 Wheel 2, 3, 4 and 8 Spokes (one spoke
  only).

### Video, sound, 3D and links

- **Right:** 201 video on click, 202 by itself, 203 trimmed, 205 looping (the repeat itself was not
  watched), 206 play, pause, stop.
- **Wrong:** 207 "Video played from a bookmark" starts at 0 s, not at 2 s: the player does not read
  the bookmark.
- **To confirm in PowerPoint:** 204 "Video fade in and out" shows no fade of the picture.
- **Right, as far as a signal shows:** 208-213 sound on click, by itself, trimmed, fading, looping,
  and play (pause and stop go silent). Nobody heard it.
- **To confirm by ear:** 214 "Sound played from a bookmark" gives sound; where it starts was not
  measured, and after 207 it is likely at 0 s.
- **Simpler:** 229 "3D Arrive": the still picture fades in.
- **Missing:** 230 Turntable, 231 Swing, 232 Jump And Turn: no animation step. This deck's model has
  no normals and is drawn as a still picture, so 3D animation itself is **not tested** by 228-232.
- **Not tested:** 1 contents links and 238 links and action buttons (nothing can click). 239: the deck
  has no Zoom.

### SmartArt (`smartart-charts.pptx`, slides 1 and 3-177)

- **Right:** all 176 layouts are drawn with their shapes and text, in PowerPoint's colours but for
  the eight below. Picture layouts show empty places (the deck puts no pictures in them).
- **Wrong:** 134 Basic Pyramid and 135 Inverted Pyramid: PowerPoint writes in black, the player in
  white, so the word at the tip is cut, white on white. 35 Table List: the heading is black, not
  white. 144, 150 and 151: black text where PowerPoint writes white. 159 and 160 Numbered Dots: some
  numbers are black, not white.

### Charts (slides 2 and 178-256) and equation (257)

- **Right:** 2, 189-190, 195-196 column and stacked bar, 178 XY Scatter, 179 Radar, 186 Line, 200
  Line Stacked, 202 Line Markers, 218 Radar Markers, 252 Waterfall, 254 Box whisker, 256 Funnel.
- **Simpler:** 181-184, 191-193, 197-199, 215 the 3D pie, line, column, bar and area charts are flat.
  185 Area and 219 Radar Filled: the areas are see-through, PowerPoint fills them solid. 206-207 Pie
  Exploded and 217 Doughnut Exploded are not exploded. 229-249 Cylinder, Cone and Pyramid are flat
  bars. 203-204 Line Markers Stacked (and 100) show no markers. 253 Sunburst: other segment order,
  paler, fewer labels.
- **Wrong:** 180 and 217 Doughnut: one ring of three. 181, 187 and 205-208 the pie charts have no
  title "Series 1". 188 Bubble and 224 Bubble 3D (a line with points, no bubbles). 194, 197, 232, 239
  and 246 clustered bars: the series of each group are in the opposite order. 201 and 204 Line Stacked
  100, 214 and 216 Area Stacked 100 (the axis runs to 1400 %). 213-216 stacked areas: the upper series cover
  the lower ones, see-through, and the colours mix. 205 Pie of Pie and 208 Bar of Pie (the second plot is missing). 209-212 XY
  Scatter smooth and lines (dots only). 220-223 Surface (drawn as line charts). 225-228 Stock: the
  dates under the chart are numbers such as 37377. 227-228 Stock VHLC and VOHLC also show volume bars
  only, no prices. 250 Treemap: extra headings and numbers, paler colours. 251 Histogram: the bins
  are labelled "(5.04, 9.07]" where PowerPoint has "(5, 9]". 255 Pareto (one bar, no categories, no
  line).
- **Wrong:** 257 Equation: tiny instead of 40 pt.
- Not listed or reported: many value axes have other steps and another top value (5.5 in steps of
  0.5 where PowerPoint has 6 in steps of 1; on radar 6 where PowerPoint has 5). The values read the
  same.

### What the player reports itself

Its notices name everything above that is simpler, wrong or missing, read from the file, plus the
stand-in fonts. The one table is `native/ppt-player/src/notices.rs` (3D stills stay in `model3d/`);
a repaired effect, transition or chart loses its line there. `native/ppt-player/tests/notices.txt`
is what both decks say, slide by slide.

- A slide says one line for all effects that show the same thing.
- 4.6 Strips has no notice: it draws a wipe.
- 10.4 Shimmer is an emphasis in the file, so the shape is rightly there before its click. The notice
  says that a short change of size plays instead.
- 228-232 say "3D model shows as a still picture", which covers the missing 3D animation.
- SmartArt notices go by layout, so they name the eight layouts of the deck and no other.
- No notice for "To confirm in PowerPoint" or "by ear" (204, 214), nor for what was not tested.
- The words, the chart type and the transition are read from the file, not from the drawing: a fault
  that is not in the table stays silent.

## Before the player can be the only way on Linux

- **Fonts.** Linux has no Microsoft fonts. Carlito, Liberation and Caladea keep the line breaks of
  Calibri, Arial, Times New Roman, Courier New and Cambria; Aptos is only close. There is no Chinese
  or Japanese stand-in: such text is empty boxes unless the computer or the file has the font.
- **Video formats.** This test played one MP4 (H.264) only. WMV (ASF) does not play; other formats
  were not tried.
- **Graphics.** On a computer without a graphics card many transitions are over 16.7 ms a frame, and
  3D needs a working graphics driver. Not measured on a real show computer.
- **Sound.** Every sound slide gives a signal on both systems (one WAV). Loudness, trim, fade, loop
  and start time are not checked, the test video has no sound track, and the way from
  `ppt-player-host` to Bridgecast's mixer was not run.
- **Faults.** The wrong and missing items above. The player names them, but does not repair them.

## PowerPoint's own pictures

On the owner's PC, with PowerPoint closed, this writes only the slide pictures of both decks, no video:

```
powershell -ExecutionPolicy Bypass -File native/ppt-player/tools/powerpoint-reference.ps1 -SlidesOnly -Out <folder>
```

It writes `<folder>/all-effects/` and `<folder>/smartart-charts/`. The list above was compared with
one such run (241 and 257 pictures). The pictures show slides at rest, so they settle charts,
SmartArt, WordArt and shapes, not animations and transitions.

## Not checked

- Animations and transitions against PowerPoint itself: only slides at rest were compared.
- Sound by ear: loudness, start time, trim, fade and loop.
- Real show hardware, any graphics card, macOS.
- Animated SmartArt and charts (none in the decks), Zoom, clicks on links and triggers.
- The transition into a slide after a crash restart (no crash happened).
