import type { AirState } from './air-name'
import { EyeOff, Image01, Snowflake01 } from './icons'

// A filled dot when live, else the state badge's icon in its colour, without the box.
const MARK: Record<AirState, React.ReactNode> = {
  live: <span className="size-2 rounded-full bg-utility-brand-500" />,
  frozen: <Snowflake01 className="size-3 text-utility-blue-500" strokeWidth={3} />,
  black: <EyeOff className="size-3 text-utility-neutral-700" strokeWidth={3} />,
  kv: <Image01 className="size-3 text-utility-neutral-700" strokeWidth={3} />
}

/** The one mark of the event on air. The name around it says it in words. */
export function AirMark({ state }: { state: AirState }): React.JSX.Element {
  return (
    <span
      className="mk grid size-5 flex-none place-items-center"
      data-state={state}
      aria-hidden="true"
    >
      {MARK[state]}
    </span>
  )
}
