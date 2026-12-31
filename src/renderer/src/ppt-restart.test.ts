import { describe, expect, it } from 'vitest'
import { restartQuestion } from './ppt-restart'

describe('restartQuestion', () => {
  it('asks nothing when the choice is the program that runs', () => {
    expect(restartQuestion('powerpoint', 'powerpoint', null)).toBeNull()
    expect(restartQuestion('bridgecast', 'bridgecast', 'Gala')).toBeNull()
  })

  it('asks in the words of the chosen program', () => {
    expect(restartQuestion('bridgecast', 'powerpoint', null)).toEqual({
      title: 'Restart to use the Bridgecast player?',
      text: 'Your choice is saved. Until Bridgecast restarts, PowerPoint files still play with PowerPoint.',
      destructive: false
    })
    expect(restartQuestion('powerpoint', 'bridgecast', null)).toEqual({
      title: 'Restart to use PowerPoint?',
      text: 'Your choice is saved. Until Bridgecast restarts, PowerPoint files still play with the Bridgecast player.',
      destructive: false
    })
  })

  it('warns on air, with the event name or without one', () => {
    expect(restartQuestion('bridgecast', 'powerpoint', 'Gala')).toEqual({
      title: 'Restart to use the Bridgecast player?',
      text: 'Your choice is saved. Gala is still on air. Restarting stops the output, and you must go on air again after it.',
      destructive: true
    })
    expect(restartQuestion('powerpoint', 'bridgecast', '')?.text).toBe(
      'Your choice is saved. This event is still on air. Restarting stops the output, and you must go on air again after it.'
    )
  })
})
