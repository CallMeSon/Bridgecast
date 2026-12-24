import { parentPort, workerData } from 'worker_threads'
import { FakeSenderBinding } from '../net/fake-binding'
import type { NetId, SenderBinding } from '../net/sender-binding'
import type { OmtStatus } from '../../shared/omt'
import { OmtLoadError, loadLibomt } from './binding'
import { NdiLoadError, loadNdi } from '../ndi/binding'
import { OmtSender, type SendTarget } from './sender'

type In =
  | {
      type: 'start'
      targets: { id: NetId; name: string }[]
      fps: 30 | 60
    }
  | { type: 'targets'; targets: { id: NetId; name: string }[] }
  | { type: 'frame'; width: number; height: number; data: ArrayBuffer }
  | { type: 'audio'; data: Float32Array; samples: number }
  | { type: 'stop' }
  | { type: 'debugGet' }

/** Fake-mode counters for the e2e debug hook. */
export interface FakeDebug {
  /** Frames each fake target received (PPT_OUTPUT_DUMP's __pptNet). */
  targets?: {
    id: NetId
    count: number
    formats: string[]
    last: { width: number; height: number; fps: number } | null
    lastPx: number[][] | null
  }[]
  firstPx: number[][] | null
  lastPx: number[][] | null
  blackAfterContent: number
  audioBlocks: number
  audioPeak: number
  lastAudioLen: number
}

export type WorkerOut =
  | { type: 'status'; id: NetId; status: Partial<OmtStatus> }
  | { type: 'stopped' }
  /** One `frame` or `audio` message was handled (the main process bounds what is in flight). */
  | { type: 'ack'; kind: 'video' | 'audio' }
  | { type: 'debug'; count: number; sizes: string[]; extra?: FakeDebug }

const port = parentPort
if (port) {
  const data = (workerData ?? {}) as {
    fake?: boolean
    /** false: real NDI runtime; true: FakeSenderBinding('ndi'); 'missing': as if the runtime is absent. */
    fakeNdi?: boolean | 'missing'
    libDir?: string
  }
  const sender = new OmtSender()
  const out = (m: WorkerOut): void => port.postMessage(m)

  // Only kept in fake mode, for the PPT_OUTPUT_DUMP debug hook (asked with `debugGet`).
  let fake: FakeSenderBinding | null = null
  let fakeNdi: FakeSenderBinding | null = null

  // Test knob: how many receivers the fake senders report (soak idle mode: 0).
  const receivers = Number(process.env['PPT_NET_FAKE_RECEIVERS'] ?? 1)

  const bindingFor = (id: NetId): (() => SenderBinding) => {
    if (id === 'omt')
      return () => {
        if (data.fake) return (fake = new FakeSenderBinding('omt', { receivers }))
        // The main process resolves the directory (libomtDir()); this graph never loads electron.
        if (!data.libDir) throw new OmtLoadError('workerData.libDir missing')
        return loadLibomt(data.libDir)
      }
    return () => {
      if (data.fakeNdi === 'missing') throw new NdiLoadError('missing', 'simulated missing runtime')
      if (data.fakeNdi) return (fakeNdi = new FakeSenderBinding('ndi', { receivers }))
      return loadNdi()
    }
  }

  const toTargets = (list: { id: NetId; name: string }[]): SendTarget[] =>
    list.map((t) => ({
      id: t.id,
      name: t.name,
      binding: bindingFor(t.id),
      report: (status) => out({ type: 'status', id: t.id, status })
    }))

  port.on('message', (m: In) => {
    switch (m.type) {
      case 'start':
        sender.start({
          targets: toTargets(m.targets),
          fps: m.fps
        })
        break
      case 'targets':
        sender.setTargets(toTargets(m.targets))
        break
      case 'frame':
        sender.frame({ width: m.width, height: m.height, data: m.data })
        out({ type: 'ack', kind: 'video' })
        break
      case 'audio':
        sender.audio(m.data, m.samples)
        out({ type: 'ack', kind: 'audio' })
        break
      case 'stop':
        sender.stop()
        out({ type: 'stopped' })
        break
      case 'debugGet': {
        const sizes = [...new Set([...(fake?.formats ?? [])].map((f) => f.split('@')[0]))]
        const target = (
          id: NetId,
          b: FakeSenderBinding | null
        ): NonNullable<FakeDebug['targets']>[number] => ({
          id,
          count: b?.count ?? 0,
          formats: [...(b?.formats ?? [])],
          last: b?.frames.at(-1) ?? null,
          lastPx: b?.lastPx ?? null
        })
        const extra: FakeDebug = {
          firstPx: fake?.firstPx ?? null,
          lastPx: fake?.lastPx ?? null,
          blackAfterContent: fake?.blackAfterContent ?? 0,
          audioBlocks: fake?.audio ?? 0,
          audioPeak: Math.max(0, ...(fake?.peaks ?? [])),
          lastAudioLen: fake?.lastAudioLen ?? 0,
          targets: [target('omt', fake), target('ndi', fakeNdi)]
        }
        out({ type: 'debug', count: fake?.count ?? 0, sizes, extra })
        break
      }
    }
  })
}
