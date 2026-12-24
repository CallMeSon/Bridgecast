/* global __LEVEL__ */
/* eslint-disable @typescript-eslint/explicit-function-return-type -- injected into pages as it is */
// The level of a web deck's page on this PC: deck volume times master, at most 1. Media elements
// are scaled through their volume, Web Audio through a gain before the destination, and the page
// still reads its own volume back. A hook that fails leaves that part of the page as it was; Mute
// is the browser's own and does not depend on this script.
// Not reached: autoplay inside a closed declarative shadow root.
;(() => {
  const KEY = '__bridgecastLevel'
  const accepts = (v) => typeof v === 'number' && v >= 0 && v <= 1
  let level = __LEVEL__
  if (!accepts(level)) return
  const hook = (install) => {
    try {
      install()
    } catch {
      // This part of the page plays as it did before.
    }
  }

  // What has to follow a change of the level, held weakly.
  const media = new Set()
  const gains = new Set()
  const each = (list, apply) => {
    for (const ref of list) {
      const it = ref.deref()
      if (it) apply(it)
      else list.delete(ref)
    }
  }

  const proto = HTMLMediaElement.prototype
  const volume = Object.getOwnPropertyDescriptor(proto, 'volume')
  const own = new WeakMap() // element: the volume the page gave it
  const routed = new WeakSet() // played through Web Audio, where the gain scales it
  const write = (el) => volume.set.call(el, own.get(el) * (routed.has(el) ? 1 : level))
  const keep = (el, value) => {
    if (!own.has(el)) media.add(new WeakRef(el))
    own.set(el, value)
    write(el)
  }
  const adopt = (el) => hook(() => own.has(el) || keep(el, volume.get.call(el)))

  hook(() =>
    Object.defineProperty(proto, 'volume', {
      configurable: true,
      enumerable: true,
      get() {
        return own.has(this) ? own.get(this) : volume.get.call(this)
      },
      set(v) {
        const n = Number(v)
        // A value the browser refuses is passed on, so it throws as before.
        if (accepts(n)) keep(this, n)
        else volume.set.call(this, v)
      }
    })
  )
  hook(() => {
    const play = proto.play
    proto.play = function () {
      adopt(this)
      return play.apply(this, arguments)
    }
  })
  // A detached element that plays by itself calls no play() and sends no event to the document.
  for (const name of ['src', 'srcObject', 'autoplay'])
    hook(() => {
      const d = Object.getOwnPropertyDescriptor(proto, name)
      Object.defineProperty(proto, name, {
        ...d,
        set(v) {
          adopt(this)
          d.set.call(this, v)
        }
      })
    })
  const watch = (root) => {
    for (const type of ['loadstart', 'play'])
      root.addEventListener(
        type,
        (e) => e.target instanceof HTMLMediaElement && adopt(e.target),
        true
      )
  }
  hook(() => watch(document))
  hook(() => {
    const attach = Element.prototype.attachShadow
    Element.prototype.attachShadow = function () {
      const root = attach.apply(this, arguments)
      hook(() => watch(root))
      return root
    }
  })

  hook(() => {
    const connect = AudioNode.prototype.connect
    const disconnect = AudioNode.prototype.disconnect
    const before = new WeakMap() // destination: our gain in front of it
    AudioNode.prototype.connect = function (target, ...rest) {
      if (
        !(target instanceof AudioDestinationNode) ||
        target.context instanceof OfflineAudioContext
      )
        return connect.call(this, target, ...rest)
      let gain = before.get(target)
      if (!gain) {
        gain = target.context.createGain()
        gain.gain.value = level
        connect.call(gain, target)
        before.set(target, gain)
        gains.add(new WeakRef(gain))
      }
      connect.call(this, gain, ...rest)
      return target
    }
    AudioNode.prototype.disconnect = function (target, ...rest) {
      if (!before.has(target)) return disconnect.apply(this, arguments)
      return disconnect.call(this, before.get(target), ...rest)
    }
  })
  hook(() => {
    const make = AudioContext.prototype.createMediaElementSource
    AudioContext.prototype.createMediaElementSource = function (el) {
      const node = make.call(this, el)
      hook(() => {
        adopt(el)
        routed.add(el)
        write(el)
      })
      return node
    }
  })

  // From the app (the top page, to itself) or from the parent frame, which passes it on.
  window.addEventListener(
    'message',
    (e) => {
      if (e.source !== window.parent || !e.data || typeof e.data !== 'object') return
      if (!(KEY in e.data)) return
      e.stopImmediatePropagation()
      const v = e.data[KEY]
      if (!accepts(v)) return
      level = v
      each(media, write)
      each(gains, (g) => (g.gain.value = v))
      for (let i = 0; i < window.length; i++) window[i].postMessage({ [KEY]: v }, '*')
    },
    true
  )
})()
