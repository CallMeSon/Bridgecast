/* eslint-disable @typescript-eslint/explicit-function-return-type */
// A real OMT or NDI receiver, so the app shows its senders as they are with somebody watching.
// Runs until killed:  node site/media-kit/receive.mjs <built checkout> <omt|ndi> <source name>
import { createRequire } from 'node:module'
import * as path from 'node:path'

const [appDir, kind, source] = process.argv.slice(2)
const koffi = createRequire(path.resolve(appDir, 'package.json'))('koffi')

if (kind === 'omt') {
  const dir = process.env.PPT_LIBOMT_DIR
  koffi.load(path.join(dir, 'libvmx.dll'))
  const lib = koffi.load(path.join(dir, 'libomt.dll'))
  const create = lib.func(
    'void *omt_receive_create(const char *address, int types, int f, int flags)'
  )
  const receive = lib.func('void *omt_receive(void *instance, int types, int timeoutMs)')
  const VIDEO = 2
  const receiver = create(source, VIDEO, 0, 0)
  for (;;) receive(receiver, VIDEO, 500)
} else {
  const root = process.env.ProgramW6432 ?? process.env.ProgramFiles
  const lib = koffi.load(
    path.join(root, 'NDI', 'NDI 6 Runtime', 'v6', 'Processing.NDI.Lib.x64.dll')
  )
  koffi.struct('source_t', { name: 'const char *', url: 'const char *' })
  koffi.struct('recv_t', {
    source: 'source_t',
    colorFormat: 'int',
    bandwidth: 'int',
    fields: 'bool',
    name: 'const char *'
  })
  lib.func('bool NDIlib_initialize()')()
  const create = lib.func('void *NDIlib_recv_create_v3(_In_ recv_t *settings)')
  const capture = lib.func(
    'int NDIlib_recv_capture_v2(void *r, void *video, void *audio, void *meta, uint32_t ms)'
  )
  const receiver = create({
    source: { name: source, url: null },
    colorFormat: 100,
    bandwidth: 0,
    fields: true,
    name: 'Venue screen'
  })
  for (;;) capture(receiver, null, null, null, 500)
}
