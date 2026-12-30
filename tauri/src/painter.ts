/** Puts a BGRA picture on the canvas. False when the canvas cannot take one now. */
export type Paint = (bgra: Uint8Array<ArrayBuffer>, width: number, height: number) => boolean

const SHADERS = [
  [
    'VERTEX_SHADER',
    `#version 300 es
    out vec2 at;
    void main() {
      at = vec2(gl_VertexID & 1, gl_VertexID >> 1);
      gl_Position = vec4(at.x * 2. - 1., 1. - at.y * 2., 0, 1);
    }`
  ],
  [
    'FRAGMENT_SHADER',
    `#version 300 es
    precision mediump float;
    uniform sampler2D picture;
    in vec2 at;
    out vec4 colour;
    void main() { colour = vec4(texture(picture, at).bgr, 1); }`
  ]
] as const

function resize(canvas: HTMLCanvasElement, width: number, height: number): boolean {
  if (canvas.width === width && canvas.height === height) return false
  canvas.width = width
  canvas.height = height
  return true
}

/** WebGL needs about half the processor time of the 2D canvas, which stands in without it. */
export function painter(canvas: HTMLCanvasElement): Paint {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false })
  if (!gl) return flatPainter(canvas)
  const program = gl.createProgram()
  for (const [type, source] of SHADERS) {
    const shader = gl.createShader(gl[type])!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  gl.useProgram(program)
  let texture: WebGLTexture | null = null
  return (bgra, width, height) => {
    if (gl.isContextLost()) return false
    if (resize(canvas, width, height) || !texture) {
      gl.deleteTexture(texture)
      texture = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.viewport(0, 0, width, height)
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bgra)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    return true
  }
}

function flatPainter(canvas: HTMLCanvasElement): Paint {
  const flat = canvas.getContext('2d', { alpha: false })
  return (bgra, codedWidth, codedHeight) => {
    if (!flat) return false
    resize(canvas, codedWidth, codedHeight)
    const frame = new VideoFrame(bgra, { format: 'BGRX', codedWidth, codedHeight, timestamp: 0 })
    flat.drawImage(frame, 0, 0)
    frame.close()
    return true
  }
}
