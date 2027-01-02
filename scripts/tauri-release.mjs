// What a release of the Rust app needs beside the build (tauri-installer.yml with `release` on):
//   node scripts/tauri-release.mjs            may this version be released from here?
//   node scripts/tauri-release.mjs <folder>   the same, then prepares the installer and .sig in it
import { execFileSync } from 'node:child_process'
import { createHash, createPublicKey, verify } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'

/** `taken`: the tags that exist and those of all releases, drafts too. */
export function assertReleasable({ ref, version, notes, taken }) {
  if (ref !== 'refs/heads/main') throw new Error(`A release is built from main only, not ${ref}`)
  const tag = `tauri-v${version}`
  if (taken.includes(tag)) throw new Error(`A release or tag ${tag} exists already`)
  if (!notes.startsWith(`Bridgecast Tauri ${version} `)) {
    throw new Error(`tauri/RELEASE_NOTES.md has to start with "Bridgecast Tauri ${version} "`)
  }
}

/** Minisign, with the same checks as the app's updater: key id, file, and the signed comment. */
export function signatureFits(data, signature, pubkey) {
  const lines = (text) => Buffer.from(text, 'base64').toString().split(/\r?\n/)
  const key = Buffer.from(lines(pubkey)[1], 'base64')
  const [, main, comment, global] = lines(signature)
  const head = Buffer.from(main, 'base64')
  const signed = head.subarray(10)
  if (head.toString('latin1', 0, 2) !== 'ED') return false
  if (!head.subarray(2, 10).equals(key.subarray(2, 10))) return false
  const ed25519 = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: key.subarray(10).toString('base64url') },
    format: 'jwk'
  })
  const trusted = Buffer.from(comment.replace('trusted comment: ', ''))
  return (
    verify(null, createHash('blake2b512').update(data).digest(), ed25519, signed) &&
    verify(null, Buffer.concat([signed, trusted]), ed25519, Buffer.from(global, 'base64'))
  )
}

/** Checks the signed installer in `folder`, then writes the feed that installed apps read. */
export function prepareRelease(folder, { conf, notes, repo }) {
  const { version, productName } = conf
  const built = path.join(folder, `${productName}_${version}_x64-setup.exe`)
  const signature = fs.readFileSync(`${built}.sig`, 'utf8').trim()
  if (!signatureFits(fs.readFileSync(built), signature, conf.plugins.updater.pubkey)) {
    throw new Error('The installer is not signed with the key that tauri.conf.json names')
  }
  // Installed apps refuse a signature without the version (requireSignedVersion).
  if (!Buffer.from(signature, 'base64').toString().includes(`\tversion:${version}\n`)) {
    throw new Error(`The signature does not name version ${version}`)
  }
  // GitHub turns the spaces of a file name into dots, and the address has to fit.
  const name = path.basename(built).replaceAll(' ', '.')
  fs.renameSync(built, path.join(folder, name))
  fs.renameSync(`${built}.sig`, path.join(folder, `${name}.sig`))
  const url = `https://github.com/${repo}/releases/download/tauri-v${version}/${name}`
  const feed = {
    version,
    notes,
    pub_date: new Date().toISOString(),
    platforms: { 'windows-x86_64': { signature, url } }
  }
  fs.writeFileSync(path.join(folder, 'latest-tauri.json'), JSON.stringify(feed, null, 2))
  return feed
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const conf = JSON.parse(fs.readFileSync('tauri/src-tauri/tauri.conf.json', 'utf8'))
  const notes = fs.readFileSync('tauri/RELEASE_NOTES.md', 'utf8')
  const repo = process.env.GITHUB_REPOSITORY
  const list = (what, field) =>
    execFileSync('gh', ['api', '--paginate', `repos/${repo}/${what}`, '--jq', `.[].${field}`], {
      encoding: 'utf8'
    }).split('\n')
  const taken = [...list('releases?per_page=100', 'tag_name'), ...list('tags?per_page=100', 'name')]
  assertReleasable({ ref: process.env.GITHUB_REF, version: conf.version, notes, taken })
  console.log(`tauri-v${conf.version} may be released`)
  const folder = process.argv[2]
  if (folder) console.log(prepareRelease(folder, { conf, notes, repo }))
}
