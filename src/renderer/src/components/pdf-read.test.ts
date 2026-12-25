import { pathToFileURL } from 'node:url'
import * as path from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'

// The real pdf.js: only its worker's address differs from the app.
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({
  default: pathToFileURL(path.resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'))
    .href
}))

vi.mock('../../../shared/ipc', async (ipc) => ({
  ...(await ipc<typeof import('../../../shared/ipc')>()),
  SLIDE_IN_PARTS: true
}))

import { acquirePdf, releasePdf } from './pdf-doc'

const PAGES = 6
const pdf = ((): Buffer => {
  const pageOf = (i: number): number => 4 + i * 2
  const kids = Array.from({ length: PAGES }, (_, i) => `${pageOf(i)} 0 R`).join(' ')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${PAGES} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  for (let i = 0; i < PAGES; i++) {
    const draw = `%${'x'.repeat(200_000)}\nBT /F 24 Tf 20 20 Td (Page ${i + 1}) Tj ET`
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents ${pageOf(i) + 1} 0 R /Resources << /Font << /F 3 0 R >> >> >>`,
      `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`
    )
  }
  let file = '%PDF-1.7\n'
  const xref = objects.map((o, i) => {
    const line = `${String(file.length).padStart(10, '0')} 00000 n \n`
    file += `${i + 1} 0 obj\n${o}\nendobj\n`
    return line
  })
  const size = objects.length + 1
  return Buffer.from(
    `${file}xref\n0 ${size}\n0000000000 65535 f \n${xref.join('')}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF`
  )
})()

/** At most 100 kB per answer, as the Tauri slide handler gives at most 2 MB. */
const PART = 100_000
const slide = async (_url: string, init: RequestInit): Promise<Response> => {
  const [begin, end] = new Headers(init.headers).get('range')!.slice('bytes='.length).split('-')
  const at = Number(begin)
  const bytes = new Uint8Array(pdf.subarray(at, Math.min(at + PART, end ? +end + 1 : pdf.length)))
  const range = `bytes ${at}-${at + bytes.length - 1}/${pdf.length}`
  return new Response(bytes, { status: 206, headers: { 'Content-Range': range } })
}
/** An ask of the background read: the next full 2 MB part, not one a page wants. */
const isRest = (init: RequestInit): boolean => {
  const [, at, end] = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init.headers).get('range') ?? '') ?? []
  return +at > 0 && +end - +at + 1 === 2 * 1024 * 1024
}
const fetched = vi.fn(slide)
beforeEach(() => {
  fetched.mockReset().mockImplementation(slide)
  vi.stubGlobal('fetch', fetched)
})

const textOf = async (e: ReturnType<typeof acquirePdf>, page: number): Promise<string> => {
  const { items } = await (await (await e.doc).getPage(page)).getTextContent()
  return items.map((i) => ('str' in i ? i.str : '')).join('')
}

it('a page is there before the rest of the file is read', async () => {
  let goOn = (): void => undefined
  const held = new Promise<void>((r) => (goOn = r))
  fetched.mockImplementation(async (url, init) => {
    if (isRest(init)) await held
    return slide(url, init)
  })
  const e = acquirePdf('http://slide.localhost/a/source.pdf')
  expect(await textOf(e, 5)).toBe('Page 5')
  goOn()
  for (let page = 1; page <= PAGES; page++) expect(await textOf(e, page)).toBe(`Page ${page}`)
  releasePdf(e)
})

it('once the file is read, a page asks for nothing more', async () => {
  const e = acquirePdf('http://slide.localhost/b/source.pdf')
  const rest = Math.ceil(pdf.length / PART) - 1
  await vi.waitFor(() =>
    expect(fetched.mock.calls.filter(([, init]) => isRest(init))).toHaveLength(rest)
  )
  await textOf(e, 1)
  const asked = fetched.mock.calls.length
  expect(await textOf(e, 6)).toBe('Page 6')
  expect(fetched).toHaveBeenCalledTimes(asked)
  releasePdf(e)
})

// The mapped decks folder shows the page no Content-Range and answers an open range with the file.
it('every ask has an end, and the size is found without Content-Range', async () => {
  fetched.mockImplementation(async (url, init) => {
    if (init.method === 'HEAD')
      return new Response(null, { headers: { 'Content-Length': String(pdf.length) } })
    return new Response(await (await slide(url, init)).arrayBuffer(), { status: 206 })
  })
  const e = acquirePdf('https://bridgecast-slides.example/f/source.pdf')
  for (let page = 1; page <= PAGES; page++) expect(await textOf(e, page)).toBe(`Page ${page}`)
  const asked = fetched.mock.calls
    .filter(([, init]) => init.method !== 'HEAD')
    .map(([, init]) => new Headers(init.headers).get('range'))
  expect(asked.filter((range) => !/^bytes=\d+-\d+$/.test(range!))).toEqual([])
  releasePdf(e)
})

it('a file that cannot be read fails the document', async () => {
  fetched.mockImplementation(async () => new Response('gone', { status: 404 }))
  const e = acquirePdf('http://slide.localhost/c/source.pdf')
  await expect(e.doc).rejects.toThrow('404')
  releasePdf(e)
})

it('a page is drawn although the rest of the file is lost', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  fetched.mockImplementation(async (url, init) =>
    isRest(init) ? new Response('gone', { status: 404 }) : slide(url, init)
  )
  const e = acquirePdf('http://slide.localhost/d/source.pdf')
  expect(await textOf(e, 3)).toBe('Page 3')
  expect(log).toHaveBeenCalledTimes(1)
  releasePdf(e)
})

it('stops reading when the last layer goes away', () => {
  const e = acquirePdf('http://slide.localhost/e/source.pdf')
  releasePdf(e)
  expect(fetched.mock.calls[0][1].signal!.aborted).toBe(true)
})
