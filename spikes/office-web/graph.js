// Microsoft Graph client for the spike (point 7): sign-in with MSAL Node (public client, PKCE,
// personal accounts only), then upload / download / delete in the app folder (Apps/<app name>).
//
// - The Entra application (client) ID comes from the environment: BRIDGECAST_ENTRA_CLIENT_ID.
//   Nothing here ever asks for, types, logs or stores a password or token. Tokens live in MSAL's
//   in-memory cache only and are gone when the harness exits.
// - The sign-in page is shown in the SAME Electron session (partition) as the PowerPoint web page,
//   so the one sign-in covers both Graph and the slide show page. The owner types in that window.
// - Graph calls use plain `fetch` (no @microsoft/microsoft-graph-client: fewer dependencies for
//   five REST calls).
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const msal = require('@azure/msal-node')

const GRAPH = 'https://graph.microsoft.com/v1.0'
const AUTHORITY = 'https://login.microsoftonline.com/consumers'
// Registered as "Mobile and desktop applications" with this redirect URI. The harness intercepts
// the redirect inside the window, so nothing listens on it.
const REDIRECT = 'http://localhost'
// Smallest scope that fits: only the app's own folder (Apps/<app name>) in the user's OneDrive.
const SCOPES = ['Files.ReadWrite.AppFolder']
const SIMPLE_UPLOAD_MAX = 4 * 1024 * 1024
const CHUNK = 10 * 320 * 1024 // upload session chunks must be multiples of 320 KiB

class GraphClient {
  constructor({ getPageWindow, ses, log }) {
    this.getPageWindow = getPageWindow
    this.ses = ses
    this.log = log
    this.pca = null
    this.account = null
  }

  clientId() {
    const id = process.env.BRIDGECAST_ENTRA_CLIENT_ID
    if (!id) {
      const e = new Error(
        'NEEDS_CLIENT_ID: BRIDGECAST_ENTRA_CLIENT_ID is not set. Register the Entra app (README, "Graph") and start the harness with it.'
      )
      e.code = 'NEEDS_CLIENT_ID'
      throw e
    }
    return id
  }

  app() {
    if (!this.pca) {
      this.pca = new msal.PublicClientApplication({
        auth: { clientId: this.clientId(), authority: AUTHORITY }
        // No cachePlugin on purpose: the token cache stays in memory.
      })
    }
    return this.pca
  }

  /** Auth code + PKCE in the page window. Resolves once the owner has signed in and consented. */
  async signIn({ timeoutMs = 10 * 60 * 1000 } = {}) {
    const pca = this.app()
    const win = this.getPageWindow()
    const cp = new msal.CryptoProvider()
    const { verifier, challenge } = await cp.generatePkceCodes()
    const state = crypto.randomBytes(8).toString('hex')
    const url = await pca.getAuthCodeUrl({
      scopes: SCOPES,
      redirectUri: REDIRECT,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      state,
      prompt: 'select_account'
    })
    const returnTo = win.webContents.getURL()
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ses.webRequest.onBeforeRequest({ urls: [REDIRECT + '/*'] }, null)
        reject(new Error('sign-in timed out'))
      }, timeoutMs)
      this.ses.webRequest.onBeforeRequest({ urls: [REDIRECT + '/*', REDIRECT + '?*'] }, (details, cb) => {
        cb({ cancel: true })
        const u = new URL(details.url)
        clearTimeout(timer)
        this.ses.webRequest.onBeforeRequest({ urls: [REDIRECT + '/*'] }, null)
        if (u.searchParams.get('state') !== state) return reject(new Error('state mismatch'))
        if (u.searchParams.get('error')) {
          return reject(new Error(`${u.searchParams.get('error')}: ${u.searchParams.get('error_description')}`))
        }
        resolve(u.searchParams.get('code'))
      })
      win.webContents.loadURL(url).catch(() => {})
    })
    const res = await pca.acquireTokenByCode({
      code,
      scopes: SCOPES,
      redirectUri: REDIRECT,
      codeVerifier: verifier
    })
    this.account = res.account
    this.log('graph: signed in as', res.account?.username ?? '(unknown)')
    if (returnTo && !returnTo.startsWith('http://localhost')) win.webContents.loadURL(returnTo).catch(() => {})
    return { account: res.account?.username, scopes: res.scopes, expiresOn: res.expiresOn }
  }

  async token() {
    if (!this.account) throw new Error('not signed in to Graph: run `graph-login` first')
    const res = await this.app().acquireTokenSilent({ account: this.account, scopes: SCOPES })
    return res.accessToken
  }

  async call(method, url, { body, headers, raw } = {}) {
    const res = await fetch(url.startsWith('http') ? url : GRAPH + url, {
      method,
      headers: { Authorization: `Bearer ${await this.token()}`, ...headers },
      body
    })
    if (raw) return res
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      /* not JSON */
    }
    if (!res.ok) {
      const err = new Error(`Graph ${method} ${url.split('?')[0]} -> ${res.status} ${json?.error?.code ?? ''} ${json?.error?.message ?? text.slice(0, 200)}`)
      err.status = res.status
      throw err
    }
    return json
  }

  /** The app folder (created on first use). */
  async drive() {
    return this.call('GET', '/me/drive/special/approot?$select=id,name,webUrl,parentReference')
  }

  async list() {
    const r = await this.call('GET', '/me/drive/special/approot/children?$select=id,name,size,webUrl,lastModifiedDateTime')
    return r.value
  }

  async upload(file, name = path.basename(file)) {
    const data = fs.readFileSync(file)
    const sha256 = crypto.createHash('sha256').update(data).digest('hex')
    const enc = encodeURIComponent(name)
    let item
    if (data.length <= SIMPLE_UPLOAD_MAX) {
      item = await this.call(
        'PUT',
        `/me/drive/special/approot:/${enc}:/content?@microsoft.graph.conflictBehavior=rename`,
        { body: data, headers: { 'Content-Type': 'application/octet-stream' } }
      )
    } else {
      const session = await this.call('POST', `/me/drive/special/approot:/${enc}:/createUploadSession`, {
        body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename' } }),
        headers: { 'Content-Type': 'application/json' }
      })
      for (let off = 0; off < data.length; off += CHUNK) {
        const end = Math.min(off + CHUNK, data.length)
        // The upload URL is pre-authenticated: no Authorization header.
        const res = await fetch(session.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Length': String(end - off), 'Content-Range': `bytes ${off}-${end - 1}/${data.length}` },
          body: data.subarray(off, end)
        })
        if (!res.ok && res.status !== 202) throw new Error(`upload chunk ${off} -> ${res.status}`)
        if (end === data.length) item = await res.json()
      }
    }
    return { id: item.id, name: item.name, size: item.size, webUrl: item.webUrl, driveId: item.parentReference?.driveId, sha256 }
  }

  async download(id, out) {
    const res = await this.call('GET', `/me/drive/items/${encodeURIComponent(id)}/content`, { raw: true })
    if (!res.ok) throw new Error(`download -> ${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, buf)
    return { out, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') }
  }

  async delete(id) {
    await this.call('DELETE', `/me/drive/items/${encodeURIComponent(id)}`)
    let gone = false
    try {
      await this.call('GET', `/me/drive/items/${encodeURIComponent(id)}?$select=id`)
    } catch (e) {
      gone = e.status === 404
    }
    return { deleted: true, confirmedGone: gone }
  }

  /**
   * URLs worth trying in the page window for points 2 and 5. These are guesses from how
   * OneDrive personal builds its links; which one really opens Slide Show is what the spike
   * finds out. `embed` creates a view-only link that anyone with the URL can open: only
   * run it on the test deck (it is not created unless asked for).
   */
  async candidates(id, { embed = false } = {}) {
    const it = await this.call('GET', `/me/drive/items/${encodeURIComponent(id)}?$select=id,name,webUrl,parentReference`)
    const cid = (it.parentReference?.driveId ?? '').toLowerCase()
    const out = { webUrl: it.webUrl }
    out.editByResid = `https://onedrive.live.com/edit?resid=${encodeURIComponent(it.id)}&cid=${cid}&app=PowerPoint`
    out.presentByResid = `https://onedrive.live.com/present?resid=${encodeURIComponent(it.id)}&cid=${cid}`
    if (embed) {
      const l = await this.call('POST', `/me/drive/items/${encodeURIComponent(id)}/createLink`, {
        body: JSON.stringify({ type: 'embed' }),
        headers: { 'Content-Type': 'application/json' }
      })
      out.embedLink = l.link?.webUrl
    }
    return out
  }
}

module.exports = { GraphClient, SCOPES, REDIRECT }
