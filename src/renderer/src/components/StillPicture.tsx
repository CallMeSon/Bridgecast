import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { layerDecoding, quickWait, smallPicture } from '../warm'
import { decodeLayerImage } from './pdf-page'

interface Props {
  src: string
  /** Extra attributes for the picture (the output's paint mark). */
  imgAttrs?: Record<string, string>
  /** Lies over a canvas: nothing of it shows before it has decoded. */
  over?: boolean
  /** Decoded, or its small version is there: the layer can go on screen. */
  onReady: () => void
  onError: (why: unknown) => void
}

/**
 * A slide's picture in its layer. One not decoded ahead shows its small version first, if the window
 * has it (`smallPicture`), and is read only once the quick clicking has stopped.
 */
export function StillPicture({ src, imgAttrs, over, onReady, onError }: Props): React.JSX.Element {
  const [small] = useState(() => smallPicture(src))
  const [load, setLoad] = useState(small === undefined)
  const [sharp, setSharp] = useState(false)
  const full = useRef<HTMLImageElement>(null)
  const report = useRef({ onReady, onError })
  useLayoutEffect(() => {
    report.current = { onReady, onError }
  })

  useLayoutEffect(() => {
    if (small !== undefined) report.current.onReady()
  }, [small])

  useEffect(() => {
    if (load) return
    const t = setTimeout(() => setLoad(true), quickWait())
    return () => clearTimeout(t)
  }, [load])

  useLayoutEffect(() => {
    if (!load || !full.current) return
    return decodeLayerImage(
      full.current,
      () => {
        setSharp(true)
        report.current.onReady()
      },
      (e) => report.current.onError(e)
    )
  }, [load, src])

  const place = { position: 'absolute', inset: 0 } as const
  return (
    <>
      {load && (
        <img
          ref={full}
          src={src}
          alt=""
          // `sync` on the change to it: the small one stays on screen until this one can be painted.
          decoding={layerDecoding(src) ?? (small !== undefined && sharp ? 'sync' : undefined)}
          {...imgAttrs}
          draggable={false}
          style={{
            ...(over && place),
            opacity: sharp || (!over && small === undefined) ? undefined : 0
          }}
        />
      )}
      {small !== undefined && !sharp && (
        <img src={small} alt="" decoding="sync" draggable={false} style={place} />
      )}
    </>
  )
}
