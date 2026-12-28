import type { HdmiStatus } from '../shared/ipc'
import type { NetStatus } from '../shared/omt'

export interface OutputStates {
  hdmi: HdmiStatus['state']
  omt: NetStatus['state']
  ndi: NetStatus['state']
}

/**
 * An output is on, whatever it shows: a display that sleeps on STANDBY or in a break goes dark in
 * front of the audience, and Windows may move windows. A network sender counts while it starts: it
 * is also `starting` when it is rebuilt in the middle of a show.
 */
export function outputsOn({ hdmi, omt, ndi }: OutputStates): boolean {
  const sends = (s: NetStatus['state']): boolean => s === 'starting' || s === 'running'
  return hdmi === 'showing' || sends(omt) || sends(ndi)
}

/**
 * Keeps the displays on while an output is on, with one hold at a time. The system drops the
 * hold itself when the app ends, also after a crash.
 */
export function createKeepAwake(
  blocker: Pick<Electron.PowerSaveBlocker, 'start' | 'stop' | 'isStarted'>,
  log: (message: string) => void
): (on: boolean) => void {
  let on = false
  let id: number | null = null
  return (next) => {
    if (next === on) return
    on = next
    if (!on) {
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
