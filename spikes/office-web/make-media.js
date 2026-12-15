// Makes the test media for the spike (all generated here, nothing from a client):
//   out/test-video.mp4   6 s, 1280x720 H.264 + AAC (440 Hz tone), moving frame counter
//   out/poster.png       first frame, used as the video poster in the PPTX
// Needs the ffmpeg binary from the `ffmpeg-static` npm package (installed in this folder).
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const ffmpeg = require('ffmpeg-static')
const out = path.join(__dirname, 'out')
fs.mkdirSync(out, { recursive: true })

const video = path.join(out, 'test-video.mp4')
execFileSync(
  ffmpeg,
  [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6',
    '-c:v', 'libx264', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-preset', 'veryfast',
    '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart',
    video
  ],
  { stdio: 'inherit' }
)
execFileSync(
  ffmpeg,
  ['-y', '-i', video, '-frames:v', '1', path.join(out, 'poster.png')],
  { stdio: 'inherit' }
)
console.log('wrote', video)
