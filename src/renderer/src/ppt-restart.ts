import type { PptPlayer } from '../../shared/settings'

/**
 * The question after another program was chosen for PowerPoint files, or null when the choice is
 * the one that runs. `onAir` is the name of the event on air, or null off air.
 */
export function restartQuestion(
  chosen: PptPlayer,
  running: PptPlayer,
  onAir: string | null
): { title: string; text: string; destructive: boolean } | null {
  if (chosen === running) return null
  const player = chosen === 'bridgecast'
  const offAirText = player
    ? 'Your choice is saved. Until Bridgecast restarts, PowerPoint files still play with PowerPoint.'
    : 'Your choice is saved. Until Bridgecast restarts, PowerPoint files still play with the Bridgecast player.'
  return {
    title: player ? 'Restart to use the Bridgecast player?' : 'Restart to use PowerPoint?',
    text:
      onAir === null
        ? offAirText
        : `Your choice is saved. ${onAir || 'This event'} is still on air. Restarting stops the output, and you must go on air again after it.`,
    destructive: onAir !== null
  }
}
