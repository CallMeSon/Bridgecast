// What the console draws while the Preview switch is on: the still picture of the previewed
// slide, the notice, and the running show (in Info, or in a corner box when Info is not on screen).
import { useState } from 'react'
import { canNext, canPrev, tally, type OutputMedia } from '../model'
import { posterWithVersion } from '../stream'
import { slideUrl, thumbUrl } from '../../../shared/ipc'
import { kvOnAir, type Action, type ProgramState } from '../../../shared/program'
import type { DeckMeta, SectionMeta } from '../../../shared/types'
import { audienceSentence, previewMedia, type PreviewPosition } from '../preview'
import { useDensity } from '../use-density'
import { Eye } from './icons'
import { SlideLayers } from './SlideLayers'
import { Button } from './ui-v2/base/buttons/button'
import { headerPress, headerPressStart } from './ui-v2/bridgecast/header-press'
import { UpNextCard } from './ui-v2/bridgecast'
import { Alert, BANNER_PLACE } from './ui-v2/patterns/alert'
import { StatusBadge } from './ui-v2/status-badge'

export function PreviewNotice({
  program,
  decks,
  onBack
}: {
  program: ProgramState
  decks: DeckMeta[]
  onBack(): void
}): React.JSX.Element {
  // A narrow window gets one line and the button, so the picture keeps its height.
  const short = useDensity() === 'compact'
  return (
    <Alert
      role="status"
      className={BANNER_PLACE}
      data-testid="preview-notice"
      icon={Eye}
      title={audienceSentence(program, decks, short)}
      description={short ? undefined : 'Arrows move the preview. PageDown moves the show.'}
      actions={
        <Button
          color="secondary"
          size="sm"
          onPressStart={headerPressStart}
          onPress={headerPress(onBack)}
        >
          Back to Live
        </Button>
      }
    />
  )
}

/** The previewed slide, laid over the Program monitor (which stays mounted underneath). */
export function PreviewPicture({
  deck,
  position,
  version,
  onAir
}: {
  deck: DeckMeta
  position: PreviewPosition
  version: number
  /** The audience sees this very slide now: it takes the live outline. */
  onAir: boolean
}): React.JSX.Element {
  const [failed, setFailed] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const url = posterWithVersion(slideUrl(deck.id, position.file), version)
  const media = previewMedia(deck, position, version)
  return (
    <div
      className="preview-picture"
      data-testid="preview-picture"
      data-file={position.file}
      data-on-air={onAir || undefined}
    >
      {failed === url ? (
        <div className="flex size-full flex-col items-center justify-center gap-3 bg-secondary p-4 text-center">
          <p className="m-0 text-sm text-tertiary">This slide can&apos;t be shown here.</p>
          <Button
            color="secondary"
            size="sm"
            onPressStart={headerPressStart}
            onPress={headerPress(() => {
              setFailed(null)
              setAttempt((n) => n + 1)
            })}
          >
            Try again
          </Button>
        </div>
      ) : (
        <div key={`${deck.id}:${attempt}`} className="slide">
          {/* The thumbnail holds the place until the full picture has decoded. */}
          <img
            className="preview-thumb"
            src={posterWithVersion(thumbUrl(deck.id, position.file), version)}
            alt=""
          />
          <SlideLayers
            media={media}
            fade={false}
            muted
            layerClass="preview-layer"
            imgAttrs={() => ({ alt: `Slide ${position.index + 1} of ${deck.name}, preview` })}
          />
          {/* A layer that cannot load stays pending without a word: this probe says so. */}
          <img hidden src={url} alt="" onError={() => setFailed(url)} />
        </div>
      )}
    </div>
  )
}

function audienceMedia(program: ProgramState): OutputMedia | null {
  if (program.black) return null
  if (kvOnAir(program) && program.kvUrl) return { kind: 'image', url: program.kvUrl, fit: 'fit' }
  const { shown } = program
  return shown
    ? { kind: 'image', url: slideUrl(shown.deckId, shown.file), fit: shown.fit ?? 'fit' }
    : null
}

export interface LiveViewProps {
  program: ProgramState
  decks: DeckMeta[]
  sections: SectionMeta[]
  onAction(a: Action): void
}

/** The running show while Preview is on: the audience picture as a muted still, with Prev and Next. */
export function LiveView({
  program,
  decks,
  sections,
  onAction,
  compact = false
}: LiveViewProps & { compact?: boolean }): React.JSX.Element {
  const t = tally(program)
  const { shown } = program
  const deck = shown ? decks.find((d) => d.id === shown.deckId) : undefined
  const media = audienceMedia(program)
  const step = (type: 'prev' | 'next', can: boolean): React.JSX.Element => (
    <Button
      size="xs"
      color="secondary"
      className="up-next-deck-button"
      // While frozen a move would not reach the audience.
      isDisabled={program.frozen || !can}
      onPressStart={headerPressStart}
      onPress={headerPress(() => onAction({ type }))}
    >
      {type === 'prev' ? 'Prev' : 'Next'}
    </Button>
  )
  const picture = (
    <div className="slide next-slide" data-testid="live-picture">
      {media && (
        <SlideLayers
          media={media}
          fade={false}
          muted
          layerClass="next-layer"
          imgAttrs={() => ({ alt: 'What the audience sees' })}
        />
      )}
    </div>
  )
  const badge = <StatusBadge status={t === 'idle' ? 'standby' : t} size="sm" />
  const buttons = (
    <div className="decks-nav">
      {step('prev', canPrev(decks, program, sections))}
      {step('next', canNext(decks, program, sections))}
    </div>
  )
  if (compact) {
    return (
      <div
        className="preview-corner next-card absolute top-2 right-2 z-20 flex flex-col gap-2 rounded-lg bg-primary_alt p-2 shadow-lg ring-1 ring-secondary_alt"
        data-testid="preview-corner"
        data-live={t}
      >
        <div className="up-next-preview">
          {picture}
          <div className="up-next-badge">{badge}</div>
        </div>
        {buttons}
      </div>
    )
  }
  return (
    <div className="next-card" data-testid="next-card" data-kind="live" data-live={t}>
      <UpNextCard
        preview={picture}
        badge={badge}
        deckName={deck?.name ?? ''}
        position={shown && deck && !shown.web ? `${shown.index + 1} / ${deck.slides.length}` : ''}
        caption={<span>{audienceSentence(program, decks, true)}</span>}
        navigation={<div className="controls-extra">{buttons}</div>}
      />
    </div>
  )
}
