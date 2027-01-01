import type { Tally } from '../model'

export type AirState = Exclude<Tally, 'idle'>

// The word after "on air" in names and tooltips; plain LIVE adds none.
const WORD: Record<AirState, string> = {
  live: '',
  frozen: ', frozen',
  black: ', black',
  kv: ', key visual'
}

/** "<name>, on air", with the state in words when the output holds something else. */
export const onAirName = (name: string, state: AirState): string => `${name}, on air${WORD[state]}`
