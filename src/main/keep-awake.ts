import type { HdmiStatus } from '../shared/ipc'
import type { NetStatus } from '../shared/omt'
import type { ProgramState } from '../shared/program'

export interface OutputStates {
  hdmi: HdmiStatus['state']
  omt: NetStatus['state']
  ndi: NetStatus['state']
}

/**
 * The audience sees a program: something is on air (STANDBY and Off air are not) and an output
 * carries it. A network sender counts while it starts: it is also `starting` when it is rebuilt
 * in the middle of a show.
 */
export function programLive(
  outputs: OutputStates,
  program: Pick<ProgramState, 'shown' | 'black' | 'kv'>
): boolean {
  const sends = (s: NetStatus['state']): boolean => s === 'starting' || s === 'running'
  return (
    (outputs.hdmi === 'showing' || sends(outputs.omt) || sends(outputs.ndi)) &&
    (program.shown !== null || program.black || program.kv)
  )
}

/**
 * Keeps the displays on while the program is live, with one hold at a time. The system drops the
 * hold itself when the app ends, also after a crash.
 */
export function createKeepAwake(
  blocker: Pick<Electron.PowerSaveBlocker, 'start' | 'stop' | 'isStarted'>,
  log: (message: string) => void
): (live: boolean) => void {
  let live = false
  let id: number | null = null
  return (next) => {
    if (next === live) return
    live = next
    if (!live) {
      if (id !== null) blocker.stop(id)
      id = null
      return
    }
    try {
      id = blocker.start('prevent-display-sleep')
      if (!blocker.isStarted(id)) throw new Error('refused')
    } catch (err) {
      id = null
      log(`the displays may turn off during the show: ${String(err)}`)
    }
  }
}
