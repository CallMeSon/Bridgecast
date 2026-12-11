import { autoUpdater } from 'electron-updater'
import type { UpdateInfo } from 'electron-updater'
import {
  newestReleaseFor,
  releaseNotesText,
  type ReleaseSummary,
  type UpdatePlatform
} from '../../shared/update'
import type { UpdateEngine } from './manager'

function normalizeReleaseNotes(notes: UpdateInfo['releaseNotes']): string {
  if (typeof notes === 'string') return releaseNotesText(notes)
  if (Array.isArray(notes)) {
    return notes
      .map((entry) => releaseNotesText(entry.note ?? '').trim())
      .filter(Boolean)
      .join('\n\n')
  }
  return ''
}

// Same repo as `publish` in electron-builder.yml.
const REPO = 'CallMeSon/Bridgecast'

interface GithubRelease {
  tag_name: string
  draft: boolean
  prerelease: boolean
  body: string | null
  assets: { name: string }[]
}

/**
 * Windows and Linux are released separately, so the newest GitHub release may have no files for
 * this OS (electron-updater's github provider would then fail on the missing feed file). Find the
 * newest release that does, and point the updater at its download folder.
 */
async function pointFeedAtNewestRelease(platform: UpdatePlatform): Promise<ReleaseSummary | null> {
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(15_000)
  })
  if (!response.ok) throw new Error(`GitHub releases: HTTP ${response.status}`)
  const releases = ((await response.json()) as GithubRelease[]).map((r) => ({
    tag: r.tag_name,
    draft: r.draft,
    prerelease: r.prerelease,
    body: r.body ?? '',
    assets: r.assets.map((a) => a.name)
  }))
  const release = newestReleaseFor(releases, platform)
  if (release) {
    autoUpdater.setFeedURL({
      provider: 'generic',
      url: `https://github.com/${REPO}/releases/download/${release.tag}`
    })
  }
  return release
}

export function createElectronEngine(): UpdateEngine {
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false

  return {
    async check() {
      const platform: UpdatePlatform | null =
        process.platform === 'win32' ? 'win' : process.platform === 'linux' ? 'linux' : null
      const release = platform ? await pointFeedAtNewestRelease(platform) : null
      if (platform && !release) return null
      const result = await autoUpdater.checkForUpdates()
      if (!result?.isUpdateAvailable) return null
      const info = result.updateInfo
      // The generic feed carries no notes; the GitHub release body does.
      const notes = release
        ? releaseNotesText(release.body)
        : normalizeReleaseNotes(info.releaseNotes)
      return { version: info.version, notes }
    },
    async download(onProgress) {
      const onProgressEvent = (progress: { percent: number }): void => {
        onProgress(Math.round(progress.percent))
      }
      autoUpdater.on('download-progress', onProgressEvent)
      // electron-updater only registers its install-on-quit handler when this flag is set as
      // the download finishes. It is switched off again at once, so nothing installs unless
      // setInstallOnQuit(true) is called while the app is quitting.
      autoUpdater.autoInstallOnAppQuit = true
      try {
        await autoUpdater.downloadUpdate()
      } finally {
        autoUpdater.autoInstallOnAppQuit = false
        autoUpdater.removeListener('download-progress', onProgressEvent)
      }
    },
    quitAndInstall() {
      autoUpdater.quitAndInstall(false, true)
    },
    setInstallOnQuit(enabled) {
      autoUpdater.autoInstallOnAppQuit = enabled
    }
  }
}
