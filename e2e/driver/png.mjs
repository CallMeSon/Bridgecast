// Minimal pure-Node PNG encoder and decoder (zero external dependencies, uses node:zlib).
// Used by the shared e2e driver and moved suites so pixel inspection and fixture PNG
// generation work identically on both Electron and Tauri without Electron's nativeImage.
import * as fs from 'node:fs'
import * as zlib from 'node:zlib'

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

const CRC_TABLE = new Int32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})

function crc32(buf) {
  let c = -1
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const body = Buffer.concat([typeBuf, data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}

/**
 * Encodes an 8-bit RGB (`channels = 3`) or RGBA (`channels = 4`) pixel buffer into a PNG Buffer.
 */
export function encodePng(width, height, pixels, channels = 4) {
  if (channels !== 3 && channels !== 4) {
    throw new Error(`encodePng: unsupported channels ${channels}`)
  }
  const stride = width * channels
  if (pixels.length < stride * height) {
    throw new Error(`encodePng: buffer too small (${pixels.length} < ${stride * height})`)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = channels === 4 ? 6 : 2 // RGBA or RGB
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1)
    raw[dst] = 0 // filter: None
    const src = y * stride
    raw.set(pixels.subarray(src, src + stride), dst + 1)
  }

  return Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

/** Encodes a solid `[r, g, b]` PNG of size `width x height`. */
export function encodeSolidPng(width, height, [r, g, b]) {
  const row = Buffer.alloc(width * 3)
  for (let x = 0; x < width; x++) {
    row[x * 3] = r
    row[x * 3 + 1] = g
    row[x * 3 + 2] = b
  }
  const pixels = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) row.copy(pixels, y * width * 3)
  return encodePng(width, height, pixels, 3)
}

function paethPredictor(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

/**
 * Decodes a standard 8-bit non-interlaced PNG (color types 0, 2, 3, 4, 6) into RGBA `Uint8Array`.
 */
export function decodePng(buf) {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('decodePng: invalid PNG signature')
  }
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  let palette = null
  const idatChunks = []

  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const dataStart = offset + 8
    const dataEnd = dataStart + len
    if (dataEnd + 4 > buf.length) break
    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart)
      height = buf.readUInt32BE(dataStart + 4)
      bitDepth = buf[dataStart + 8]
      colorType = buf[dataStart + 9]
      interlace = buf[dataStart + 12]
    } else if (type === 'PLTE') {
      palette = buf.subarray(dataStart, dataEnd)
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd))
    } else if (type === 'IEND') {
      break
    }
    offset = dataEnd + 4
  }

  if (bitDepth !== 8 || interlace !== 0) {
    throw new Error(`decodePng: unsupported format (bitDepth=${bitDepth}, interlace=${interlace})`)
  }
  const bpp =
    colorType === 6
      ? 4
      : colorType === 2
        ? 3
        : colorType === 4
          ? 2
          : colorType === 0 || colorType === 3
            ? 1
            : 0
  if (!bpp) throw new Error(`decodePng: unsupported colorType ${colorType}`)

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks))
  const stride = width * bpp
  const recon = new Uint8Array(height * stride)

  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)]
    const srcOff = y * (stride + 1) + 1
    const dstOff = y * stride
    const prevOff = (y - 1) * stride
    for (let x = 0; x < stride; x++) {
      const raw = inflated[srcOff + x]
      const a = x >= bpp ? recon[dstOff + x - bpp] : 0
      const b = y > 0 ? recon[prevOff + x] : 0
      const c = x >= bpp && y > 0 ? recon[prevOff + x - bpp] : 0
      let val
      if (filter === 0) val = raw
      else if (filter === 1) val = (raw + a) & 0xff
      else if (filter === 2) val = (raw + b) & 0xff
      else if (filter === 3) val = (raw + ((a + b) >> 1)) & 0xff
      else if (filter === 4) val = (raw + paethPredictor(a, b, c)) & 0xff
      else throw new Error(`decodePng: unknown filter ${filter}`)
      recon[dstOff + x] = val
    }
  }

  if (colorType === 6) return { width, height, data: recon }

  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0, n = width * height; i < n; i++) {
    const o = i * 4
    if (colorType === 2) {
      rgba[o] = recon[i * 3]
      rgba[o + 1] = recon[i * 3 + 1]
      rgba[o + 2] = recon[i * 3 + 2]
      rgba[o + 3] = 255
    } else if (colorType === 0) {
      const g = recon[i]
      rgba[o] = g
      rgba[o + 1] = g
      rgba[o + 2] = g
      rgba[o + 3] = 255
    } else if (colorType === 4) {
      const g = recon[i * 2]
      rgba[o] = g
      rgba[o + 1] = g
      rgba[o + 2] = g
      rgba[o + 3] = recon[i * 2 + 1]
    } else if (colorType === 3) {
      const idx = recon[i] * 3
      rgba[o] = palette ? palette[idx] : 0
      rgba[o + 1] = palette ? palette[idx + 1] : 0
      rgba[o + 2] = palette ? palette[idx + 2] : 0
      rgba[o + 3] = 255
    }
  }
  return { width, height, data: rgba }
}

/**
 * Samples `[r, g, b]` pixels from a PNG buffer at `points`, scaled from `refW x refH` to the
 * PNG's actual pixel dimensions.
 */
export function samplePngBuffer(pngBuffer, points, refW, refH) {
  const { width, height, data } = decodePng(pngBuffer)
  if (!width || !height) return null
  const fw = refW || width
  const fh = refH || height
  const px = points.map(([x, y]) => {
    const sx = Math.max(0, Math.min(width - 1, Math.floor((x * width) / fw)))
    const sy = Math.max(0, Math.min(height - 1, Math.floor((y * height) / fh)))
    const i = (sy * width + sx) * 4
    return [data[i], data[i + 1], data[i + 2]]
  })
  return { width, height, px }
}

/** Reads `[r, g, b]` at pixel coordinates `points` directly from a PNG file on disk. */
export function readPngPixels(filePath, points) {
  const buf = fs.readFileSync(filePath)
  const { width, height, data } = decodePng(buf)
  return points.map(([x, y]) => {
    const sx = Math.max(0, Math.min(width - 1, Math.floor(x)))
    const sy = Math.max(0, Math.min(height - 1, Math.floor(y)))
    const i = (sy * width + sx) * 4
    return [data[i], data[i + 1], data[i + 2]]
  })
}
