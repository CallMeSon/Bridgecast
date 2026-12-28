// Does the output follow the show? Each key's picture is held against the slides' own pictures
// from the import, so a picture that stands still fails at the first key that should change it.
// Run alone on a finished run's folder to judge its saved pictures again, with no app started:
//   node e2e/short-test/follows.mjs <work folder>
import * as fs from 'node:fs'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import { decodePng } from '../driver/png.mjs'
import { diffImages } from '../compare-lib.mjs'

/**
 * Every picture at one size, averaged, so that two renderings of the same text come out the same.
 * `edge`: the share of each side left out, where the app draws its own ring over the picture.
 */
function small(image, edge, width = 480, height = 270) {
  const data = new Uint8Array(width * height * 4)
  // The source pixels of each cell, at least one: a picture may be smaller than the cells.
  const span = (i, cells, size) => {
    const from = Math.floor((i * size) / cells)
    return [from, Math.max(from + 1, Math.floor(((i + 1) * size) / cells))]
  }
  for (let ty = Math.round(height * edge); ty < height - Math.round(height * edge); ty++) {
    const [y0, y1] = span(ty, height, image.height)
    for (let tx = Math.round(width * edge); tx < width - Math.round(width * edge); tx++) {
      const [x0, x1] = span(tx, width, image.width)
      const sum = [0, 0, 0, 0]
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          for (let c = 0; c < 4; c++) sum[c] += image.data[(y * image.width + x) * 4 + c]
        }
      }
      const n = (y1 - y0) * (x1 - x0)
      for (let c = 0; c < 4; c++) data[(ty * width + tx) * 4 + c] = sum[c] / n
    }
  }
  return { width, height, data }
}

/** The share of the picture that differs. */
const differ = (a, b) => diffImages(a, b).share
const CHANGED = 0.0005 // one line of text is about 0.003 of a slide
const SAME = 0.05

/**
 * What is wrong with the pictures of one deck's walk, one line per key; empty = the output followed.
 * `facts`: per key { step, key, at: 'slide n, click m', index, moving, image }.
 * `slides`: the deck's own { image, clicks, hidden }.
 */
export function follows(facts, slides, edge = 0) {
  const pages = slides.map((s) => ({ ...s, image: small(s.image, edge) }))
  const wrong = []
  let before = null
  for (const f of facts) {
    const click = Number(f.at.split('click ')[1])
    const own = pages[f.index]
    const label = `${String(f.step).padStart(2, '0')}-${f.key} (${f.at})`
    if (!own) {
      wrong.push(`${label}: no slide named`)
      continue
    }
    const picture = small(f.image, edge)
    const keyed = before && (before.index !== f.index || before.click !== click)
    const looksNew =
      keyed && (before.index === f.index || differ(pages[before.index].image, own.image) > 0)
    if (looksNew && !f.moving && differ(picture, before.picture) <= CHANGED) {
      wrong.push(`${label}: the picture did not change`)
    } else if (!f.moving && click >= own.clicks) {
      // The slide's picture shows every click done, so a slide part way through is not held to it.
      // Which slide the picture is nearest to says more than how far it is from its own: a show
      // draws some things apart from the export, by more than two look-alike slides differ.
      const off = differ(picture, own.image)
      const nearer = pages.some(
        (p, i) =>
          i !== f.index &&
          !p.hidden &&
          differ(p.image, own.image) > 0 &&
          differ(p.image, picture) <= off
      )
      // A slide with clicks may hold a video, which need not show its poster: no limit there.
      if (nearer || (own.clicks === 0 && off >= SAME)) {
        wrong.push(`${label}: not that slide's picture, ${(off * 100).toFixed(2)}% differs`)
      }
    }
    before = { index: f.index, click, picture }
  }
  return wrong
}

/** A deck folder's slides as `follows` takes them. */
export function deckSlides(folder) {
  const { slides } = JSON.parse(fs.readFileSync(path.join(folder, 'deck.json'), 'utf8'))
  return slides.map((s) => ({
    clicks: s.clicks ?? 0,
    hidden: !!s.hidden,
    image: decodePng(fs.readFileSync(path.join(folder, s.file)))
  }))
}

// ---------- alone: judge the saved pictures of a run

function replay(work) {
  const logs = path.join(work, 'logs')
  let failed = false
  for (const file of fs.readdirSync(logs).filter((f) => /^steps-\w+-\d\.json$/.test(f))) {
    const [, backend, n] = /^steps-(\w+)-(\d)\.json$/.exec(file)
    const facts = JSON.parse(fs.readFileSync(path.join(logs, file), 'utf8')).steps
    if (!facts.length) continue
    // The newest run of that app; its animation deck is the one named after the fixture.
    const data = fs
      .readdirSync(work)
      .filter((d) => d.startsWith(`ppt-${backend}-`))
      .map((d) => path.join(work, d))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
    const folder = fs
      .readdirSync(path.join(data, 'decks'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(data, 'decks', d.name))
      .find((d) => {
        const { name } = JSON.parse(fs.readFileSync(path.join(d, 'deck.json'), 'utf8'))
        return (name === 'sample-anim') === (n === '2')
      })
    const shots = facts.map((f) => {
      const label = `${String(f.step).padStart(2, '0')}-${f.key.replaceAll(' ', '-')}`
      const png = fs.readFileSync(path.join(work, 'pictures', `ppt-${backend}-${n}-${label}.png`))
      return { ...f, image: decodePng(png) }
    })
    const wrong = follows(shots, deckSlides(folder))
    failed ||= wrong.length > 0
    console.log(
      `${wrong.length ? 'FAIL' : 'pass'} - ${backend}, ${facts[0].deck}: ${wrong.length} of ${facts.length} keys wrong`
    )
    for (const line of wrong) console.log(`  ${line}`)
  }
  process.exitCode = failed ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  replay(process.argv[2])
}
