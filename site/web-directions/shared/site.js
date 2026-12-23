/* Bridgecast Web Directions: shared and per-direction interactions
   - Theme control (?theme=dark|light > localStorage > data-default-theme > prefers-color-scheme)
   - Direction A: Exact in-place zoom pull-back from full-bleed live-audience into Program monitor of live-dark/light
   - Direction B: Scroll-driven LIVE mark walking down run sheet times
   - Direction C: Real working Space, F, K, B keys with real Fernlight Summit pictures and safe keyboard boundaries
   - Download pages: OS detection and platform switcher
*/

(function () {
  var root = document.documentElement
  var reducedMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  function resolveTheme() {
    var params = new URLSearchParams(window.location.search)
    var q = params.get('theme')
    if (q === 'dark' || q === 'light') return q
    try {
      var saved = window.localStorage.getItem('bc-dir-theme-' + (root.getAttribute('data-dir') || 'a'))
      if (saved === 'dark' || saved === 'light') return saved
    } catch (_) {}
    var def = root.getAttribute('data-default-theme')
    if (def === 'dark' || def === 'light') return def
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark'
    }
    return 'dark'
  }

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme)
    document.querySelectorAll('[data-theme-toggle]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false')
      btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme')
    })
  }

  applyTheme(resolveTheme())

  document.addEventListener('click', function (e) {
    var toggle = e.target.closest('[data-theme-toggle]')
    if (!toggle) return
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    try {
      window.localStorage.setItem('bc-dir-theme-' + (root.getAttribute('data-dir') || 'a'), next)
    } catch (_) {}
  })

  /* =====================================================================
     DIRECTION A: "The big screen"
     Exact in-place pull-back from live-audience (100% edge-to-edge)
     into the Program monitor box of live-dark/light (zero jump).
     Measured exact Program monitor inside 3840x2160 console:
     left=18.958%, top=11.574%, width=58.750%, height=58.704%
     => scaleToFill = 1.702128, transform-origin = 45.96% 28.03%
     ===================================================================== */
  var pullbackTrack = document.querySelector('[data-stage-pullback]')
  if (pullbackTrack) {
    var viewport = pullbackTrack.querySelector('[data-pullback-viewport]')
    var plane = pullbackTrack.querySelector('[data-pullback-plane]')
    var consoleShell = pullbackTrack.querySelector('[data-pullback-console]')
    var captionEl = pullbackTrack.querySelector('[data-pullback-caption]')
    var modeBtns = pullbackTrack.querySelectorAll('[data-pullback-mode]')

    var START_SCALE = 1.702128
    var START_TX = 1.667
    var START_TY = 9.074
    var manualLock = null

    function computeEndScale() {
      if (!viewport || !plane) return 1
      var vh = viewport.clientHeight
      var ph = plane.clientHeight
      if (!vh || !ph) return 1
      return Math.min(1, Math.max(0.5, (vh - 12) / ph))
    }

    function applyPullback(progress) {
      var p = Math.max(0, Math.min(1, progress))
      var endScale = computeEndScale()
      var scale = START_SCALE - p * (START_SCALE - endScale)
      var tx = (1 - p) * START_TX
      var ty = (1 - p) * START_TY
      if (plane) {
        plane.style.transform =
          'scale(' + scale.toFixed(5) + ') translate(' + tx.toFixed(3) + '%, ' + ty.toFixed(3) + '%)'
      }
      if (consoleShell) {
        var shellOpacity = Math.max(0, Math.min(1, (p - 0.08) / 0.55))
        consoleShell.style.opacity = shellOpacity.toFixed(3)
      }
      if (captionEl) {
        captionEl.textContent =
          p > 0.55
            ? 'At the desk: the same Fernlight Summit slide sits live inside Bridgecast.'
            : 'In the room: one live slide edge to edge on the big screen.'
      }
      modeBtns.forEach(function (btn) {
        var isDesk = btn.getAttribute('data-pullback-mode') === 'desk'
        var active = p > 0.55 ? isDesk : !isDesk
        btn.setAttribute('aria-pressed', active ? 'true' : 'false')
        btn.classList.toggle('is-active', active)
      })
    }

    function updateFromScroll() {
      if (manualLock !== null) return
      var rect = pullbackTrack.getBoundingClientRect()
      var travel = Math.max(1, pullbackTrack.offsetHeight - window.innerHeight)
      var raw = -rect.top / travel
      applyPullback(reducedMotion ? (raw > 0.45 ? 1 : 0) : raw)
    }

    var rafPending = false
    window.addEventListener(
      'scroll',
      function () {
        if (manualLock !== null) manualLock = null
        if (rafPending) return
        rafPending = true
        window.requestAnimationFrame(function () {
          rafPending = false
          updateFromScroll()
        })
      },
      { passive: true }
    )
    window.addEventListener('resize', updateFromScroll, { passive: true })

    modeBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var mode = btn.getAttribute('data-pullback-mode')
        manualLock = mode === 'desk' ? 1 : 0
        applyPullback(manualLock)
      })
    })

    applyPullback(0)
  }

  /* =====================================================================
     DIRECTION B: "The run sheet"
     LIVE mark walks down the timestamps on scroll or click
     ===================================================================== */
  var sheetRows = Array.from(document.querySelectorAll('[data-cue-row]'))
  if (sheetRows.length) {
    function markActiveCue(activeRow) {
      sheetRows.forEach(function (row) {
        var isLive = row === activeRow
        row.classList.toggle('is-live-cue', isLive)
        var badge = row.querySelector('[data-cue-live]')
        if (badge) badge.hidden = !isLive
      })
    }

    sheetRows.forEach(function (row) {
      var trigger = row.querySelector('[data-cue-trigger]')
      if (trigger) {
        trigger.addEventListener('click', function () {
          markActiveCue(row)
        })
      }
    })

    if ('IntersectionObserver' in window && !reducedMotion) {
      var io = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting) markActiveCue(entry.target)
          })
        },
        { rootMargin: '-30% 0px -54% 0px', threshold: 0 }
      )
      sheetRows.forEach(function (r) {
        io.observe(r)
      })
    }
  }

  /* =====================================================================
     DIRECTION C: "Four keys"
     Real Fernlight Summit pictures driven by Space, F, K, B.
     Strict keyboard rules:
     - Space scrolls the page normally unless the first screen is in view
       (or the Space trigger button itself has focus).
     - F, K, B never act while a link, button, or input/field with its own
       key use has focus, nor with Ctrl, Alt, or Meta held.
     ===================================================================== */
  var fourKeysRoot = document.querySelector('[data-four-keys]')
  if (fourKeysRoot) {
    var SLIDES = [
      {
        n: 1,
        total: 3,
        title: '01 · Opening: Fernlight Summit',
        src800: '../assets/app/live-audience-800.webp',
        src1600: '../assets/app/live-audience-1600.webp',
        src2400: '../assets/app/live-audience-2400.webp',
        alt: 'Fernlight Summit opening slide: 14 May 2027, Lanternhouse Hall, Ideas for brighter towns, over a warm sunset backdrop.'
      },
      {
        n: 2,
        total: 3,
        title: '02 · Keynote: Small lights, long streets',
        src800: '../assets/app/keynote-audience-800.webp',
        src1600: '../assets/app/keynote-audience-1600.webp',
        src2400: '../assets/app/keynote-audience-1600.webp',
        alt: 'Keynote slide Small lights, long streets by Juniper Vale, street designer, over a dark navy backdrop with glowing street lamps.'
      },
      {
        n: 3,
        total: 3,
        title: '03 · Key visual: Fernlight Summit',
        src800: '../assets/app/keyvisual-audience-800.webp',
        src1600: '../assets/app/keyvisual-audience-1600.webp',
        src2400: '../assets/app/keyvisual-audience-2400.webp',
        alt: 'Fernlight Summit event key visual: botanical green fern fronds and a golden sun on a deep green backdrop.'
      }
    ]

    var fkState = {
      slide: 0,
      frozenSlide: 0,
      frozen: false,
      kv: false,
      black: false,
      lastFocusedBeforeBlack: null
    }

    var firstScreen = document.getElementById('key-space')
    var spaceImg = document.querySelector('[data-fk-space-img]')
    var kvImg = document.querySelector('[data-fk-kv-img]')
    var liveRegion = document.getElementById('fk-live-region')
    var blackOverlay = document.getElementById('fk-black-overlay')
    var blackExitBtn = document.getElementById('fk-black-exit')

    function announce(msg) {
      if (liveRegion) liveRegion.textContent = msg
    }

    function setPicture(imgEl, slide) {
      if (!imgEl || !slide) return
      imgEl.src = slide.src1600
      imgEl.srcset = slide.src800 + ' 800w, ' + slide.src1600 + ' 1600w, ' + slide.src2400 + ' 2400w'
      imgEl.alt = slide.alt
    }

    function isFirstScreenInView() {
      if (!firstScreen) return false
      var rect = firstScreen.getBoundingClientRect()
      return rect.top >= -140 && rect.bottom >= window.innerHeight * 0.45
    }

    function hasOwnKeyUse(el) {
      if (!el || el === document.body || el === document.documentElement) return false
      var tag = el.tagName
      if (
        tag === 'A' ||
        tag === 'BUTTON' ||
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        tag === 'SUMMARY'
      ) {
        return true
      }
      if (el.isContentEditable) return true
      var role = el.getAttribute && el.getAttribute('role')
      return role === 'button' || role === 'link' || role === 'tab' || role === 'textbox'
    }

    function renderFourKeys() {
      var opSlide = SLIDES[fkState.slide]
      var airSlide = SLIDES[fkState.frozen ? fkState.frozenSlide : fkState.slide]

      setPicture(spaceImg, opSlide)

      document.querySelectorAll('[data-fk-slide-num]').forEach(function (el) {
        el.textContent = '0' + opSlide.n + ' / 0' + opSlide.total
      })
      document.querySelectorAll('[data-fk-slide-title]').forEach(function (el) {
        el.textContent = opSlide.title
      })

      // F section
      var fAudience = document.querySelector('[data-fk-f-audience]')
      var fConsole = document.querySelector('[data-fk-f-console]')
      var fBadge = document.querySelector('[data-fk-f-badge]')
      var fRail = document.querySelector('[data-fk-f-rail]')
      if (fAudience) {
        fAudience.textContent = fkState.frozen
          ? 'Held on ' + airSlide.title
          : 'Live on ' + airSlide.title
      }
      if (fConsole) {
        fConsole.textContent = 'Console cursor: ' + opSlide.title
      }
      if (fBadge) {
        fBadge.className = fkState.frozen ? 'state-pill is-blue' : 'live-pill'
        fBadge.innerHTML = fkState.frozen
          ? 'FROZEN'
          : '<span class="live-dot" aria-hidden="true"></span>LIVE'
      }
      if (fRail) {
        fRail.classList.toggle('is-frozen', fkState.frozen)
        var airIdx = fkState.frozen ? fkState.frozenSlide : fkState.slide
        fRail.querySelectorAll('.step-seg').forEach(function (seg, i) {
          seg.classList.toggle('is-air', i === airIdx)
          seg.classList.toggle('is-op', fkState.frozen && i === fkState.slide && i !== airIdx)
        })
      }

      // K section: swaps real picture between live-audience and keyvisual-audience
      var kStage = document.querySelector('[data-fk-k-stage]')
      var kLabel = document.querySelector('[data-fk-k-label]')
      var kBadge = document.querySelector('[data-fk-k-badge]')
      if (kStage) kStage.classList.toggle('is-kv-on', fkState.kv)
      setPicture(kvImg, fkState.kv ? SLIDES[2] : SLIDES[0])
      if (kLabel) {
        kLabel.textContent = fkState.kv
          ? 'Key visual on air. Press K again to return to the opening slide.'
          : 'Press K or tap below to cover the room with the Key visual.'
      }
      if (kBadge) {
        kBadge.className = fkState.kv ? 'live-pill' : 'state-pill'
        kBadge.innerHTML = fkState.kv
          ? '<span class="live-dot" aria-hidden="true"></span>KV ON AIR'
          : 'KV READY'
      }

      document.querySelectorAll('[data-fk-action="freeze"]').forEach(function (b) {
        b.setAttribute('aria-pressed', fkState.frozen ? 'true' : 'false')
        b.classList.toggle('is-on', fkState.frozen)
      })
      document.querySelectorAll('[data-fk-action="kv"]').forEach(function (b) {
        b.setAttribute('aria-pressed', fkState.kv ? 'true' : 'false')
        b.classList.toggle('is-on', fkState.kv)
      })
      document.querySelectorAll('[data-fk-action="black"]').forEach(function (b) {
        b.setAttribute('aria-pressed', fkState.black ? 'true' : 'false')
        b.classList.toggle('is-on', fkState.black)
      })

      if (blackOverlay) {
        blackOverlay.hidden = !fkState.black
      }
    }

    function openBlack() {
      fkState.lastFocusedBeforeBlack = document.activeElement
      fkState.black = true
      renderFourKeys()
      announce('Black on air. The whole page is black. Press B, Escape, or activate Return to screen.')
      if (blackExitBtn) blackExitBtn.focus()
    }

    function closeBlack() {
      if (!fkState.black) return
      fkState.black = false
      renderFourKeys()
      announce('Returned from Black to the live page.')
      if (fkState.lastFocusedBeforeBlack && fkState.lastFocusedBeforeBlack.focus) {
        fkState.lastFocusedBeforeBlack.focus()
      }
    }

    function runAction(act) {
      if (act === 'space') {
        if (fkState.black) closeBlack()
        if (fkState.kv) fkState.kv = false
        fkState.slide = (fkState.slide + 1) % SLIDES.length
        if (!fkState.frozen) fkState.frozenSlide = fkState.slide
        renderFourKeys()
        announce('Took ' + SLIDES[fkState.slide].title + '.')
      } else if (act === 'freeze') {
        if (fkState.black) closeBlack()
        fkState.frozen = !fkState.frozen
        if (fkState.frozen) {
          fkState.frozenSlide = fkState.slide
          fkState.slide = (fkState.slide + 1) % SLIDES.length
          announce('Frozen on slide ' + SLIDES[fkState.frozenSlide].n + '. Console moved ahead.')
        } else {
          fkState.slide = fkState.frozenSlide
          announce('Unfrozen. Audience and console back on slide ' + SLIDES[fkState.slide].n + '.')
        }
        renderFourKeys()
      } else if (act === 'kv') {
        if (fkState.black) closeBlack()
        fkState.kv = !fkState.kv
        renderFourKeys()
        announce(fkState.kv ? 'Key visual on air.' : 'Key visual off. Back to live slide.')
      } else if (act === 'black') {
        if (fkState.black) closeBlack()
        else openBlack()
      }
    }

    document.querySelectorAll('[data-fk-action]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        runAction(btn.getAttribute('data-fk-action'))
      })
    })

    if (blackExitBtn) blackExitBtn.addEventListener('click', closeBlack)
    if (blackOverlay) {
      blackOverlay.addEventListener('click', function (e) {
        if (e.target === blackOverlay) closeBlack()
      })
    }

    document.addEventListener('keydown', function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return

      if (e.key === 'Escape' && fkState.black) {
        e.preventDefault()
        closeBlack()
        return
      }

      var target = e.target
      var isSpaceTrigger =
        target && target.getAttribute && target.getAttribute('data-fk-action') === 'space'

      // Space scrolls the page normally unless first screen is in view (with no interactive element focused)
      // or the Space button on the page has focus (button click handles Space natively, so prevent double fire).
      if (e.code === 'Space') {
        if (isSpaceTrigger) return
        if (!hasOwnKeyUse(target) && isFirstScreenInView()) {
          e.preventDefault()
          runAction('space')
        }
        return
      }

      // F, K, B never act while a link, button, or field with its own key use has focus
      if (hasOwnKeyUse(target)) return

      var k = e.key.toLowerCase()
      if (k === 'b' || e.key === '.') {
        e.preventDefault()
        runAction('black')
      } else if (k === 'f') {
        e.preventDefault()
        runAction('freeze')
      } else if (k === 'k') {
        e.preventDefault()
        runAction('kv')
      }
    })

    renderFourKeys()

    if (!reducedMotion) {
      window.setInterval(function () {
        if (fkState.black || fkState.kv || !fkState.frozen) return
        fkState.slide = (fkState.slide + 1) % SLIDES.length
        renderFourKeys()
      }, 2400)
    }
  }

  /* =====================================================================
     DOWNLOAD PAGES: OS detection and platform switcher
     ===================================================================== */
  var PLATFORMS = {
    windows: {
      name: 'Windows',
      badge: 'Main platform',
      badgeClass: 'live-pill',
      isLive: true,
      version: '0.6.1',
      date: 'December 18, 2026',
      requires: 'Windows 10 or 11 (64-bit)',
      primaryLabel: 'Download for Windows (.exe)',
      primaryMeta: '0.6.1 · 124 MB',
      primaryHref: 'https://github.com/CallMeSon/Bridgecast/releases/download/v0.6.1/bridgecast-0.6.1-setup.exe',
      secondary: null,
      includes: [
        'Bridgecast operator console and borderless HDMI output window',
        'PowerPoint slide show bridge (native playback with animations and cursor-free mirror capture)',
        'WebView2 web deck bridge for Canva, YouTube, and HTTPS pages',
        'OMT network output libraries (NDI uses the PC’s installed NDI runtime)',
        'Exclusive clicker keyboard hook helper for background control'
      ],
      limits: [
        'Updates itself when a new release is out.',
        'PowerPoint files need Microsoft PowerPoint installed; PowerPoint deck volume is capped at 100% through Windows’ audio session (no boost above 100%, no separate Monitor copy for PowerPoint audio).'
      ]
    },
    linux: {
      name: 'Linux',
      badge: 'Supported',
      badgeClass: 'state-pill is-blue',
      isLive: false,
      version: '0.5.1',
      date: 'December 11, 2026',
      requires: '64-bit Linux (x86-64), X11 or Wayland via Xwayland',
      primaryLabel: 'Download AppImage',
      primaryMeta: '0.5.1 · 134 MB',
      primaryHref: 'https://github.com/CallMeSon/Bridgecast/releases/download/v0.5.1/bridgecast-0.5.1.AppImage',
      secondary: {
        label: 'Debian / Ubuntu (.deb)',
        meta: '0.5.1 · 104 MB',
        href: 'https://github.com/CallMeSon/Bridgecast/releases/download/v0.5.1/bridgecast_0.5.1_amd64.deb'
      },
      includes: [
        'Bridgecast operator console and borderless HDMI output window',
        'GNOME HDMI desktop guard (disables Super, hot corners, and screen sleep while HDMI is active)',
        'OMT network output libraries',
        'Optional system Chrome integration for signed-in web decks'
      ],
      limits: [
        'Linux builds are on version 0.5.1 (0.6.1 is out for Windows and macOS).',
        'AppImage updates itself; .deb is updated manually.',
        'PowerPoint files need LibreOffice Impress and python3-uno (videos inside slides are not captured). No NDI output on Linux.'
      ]
    },
    macos: {
      name: 'macOS',
      badge: 'Beta · Not signed',
      badgeClass: 'state-pill is-yellow',
      isLive: false,
      version: '0.6.1',
      date: 'December 18, 2026',
      requires: 'macOS 13 or later (Apple silicon or Intel)',
      primaryLabel: 'Download for Apple silicon (.dmg)',
      primaryMeta: '0.6.1 · 124 MB',
      primaryHref: 'https://github.com/CallMeSon/Bridgecast/releases/download/v0.6.1/bridgecast-0.6.1-arm64.dmg',
      secondary: {
        label: 'Intel Mac (.dmg)',
        meta: '0.6.1 · 131 MB',
        href: 'https://github.com/CallMeSon/Bridgecast/releases/download/v0.6.1/bridgecast-0.6.1-x64.dmg'
      },
      includes: [
        'Bridgecast operator console and borderless HDMI output window',
        'PDF, video, image, and Electron web deck playback',
        'PowerPoint import via PowerPoint for Mac, Keynote, or LibreOffice (plus native PowerPoint helper on macOS 13+)'
      ],
      limits: [
        'Beta and not signed with an Apple certificate yet: on first launch, right-click Bridgecast in Applications and choose Open (or run xattr -cr /Applications/Bridgecast.app in Terminal).',
        'Does not update itself; install new versions over the old app (events and decks stay).',
        'Not field-checked yet. No OMT or NDI output; Bridgecast sound controls stay off for PowerPoint decks.'
      ]
    }
  }

  function detectOS() {
    var params = new URLSearchParams(window.location.search)
    var q = params.get('os')
    if (q && PLATFORMS[q]) return q
    var ua = (navigator.userAgent || '').toLowerCase()
    if (ua.indexOf('mac') !== -1) return 'macos'
    if (ua.indexOf('linux') !== -1 && ua.indexOf('android') === -1) return 'linux'
    return 'windows'
  }

  document.querySelectorAll('[data-download-hero]').forEach(function (hero) {
    var osEl = hero.querySelector('[data-dl-os]')
    var badgeEl = hero.querySelector('[data-dl-badge]')
    var verEl = hero.querySelector('[data-dl-ver]')
    var dateEl = hero.querySelector('[data-dl-date]')
    var reqEl = hero.querySelector('[data-dl-req]')
    var primaryBtn = hero.querySelector('[data-dl-primary]')
    var primaryLabel = hero.querySelector('[data-dl-primary-label]')
    var primaryMeta = hero.querySelector('[data-dl-primary-meta]')
    var secondaryBtn = hero.querySelector('[data-dl-secondary]')
    var secondaryLabel = hero.querySelector('[data-dl-secondary-label]')
    var secondaryMeta = hero.querySelector('[data-dl-secondary-meta]')
    var includesList = hero.querySelector('[data-dl-includes]')
    var limitsList = hero.querySelector('[data-dl-limits]')
    var switchers = hero.querySelectorAll('[data-os-pick]')

    function renderOS(key) {
      var p = PLATFORMS[key] || PLATFORMS.windows
      if (osEl) osEl.textContent = p.name
      if (badgeEl) {
        badgeEl.className = p.badgeClass
        badgeEl.innerHTML = p.isLive
          ? '<span class="live-dot" aria-hidden="true"></span>' + p.badge
          : p.badge
      }
      if (verEl) verEl.textContent = p.version
      if (dateEl) dateEl.textContent = p.date
      if (reqEl) reqEl.textContent = p.requires
      if (primaryBtn) primaryBtn.href = p.primaryHref
      if (primaryLabel) primaryLabel.textContent = p.primaryLabel
      if (primaryMeta) primaryMeta.textContent = p.primaryMeta

      if (secondaryBtn) {
        if (p.secondary) {
          secondaryBtn.hidden = false
          secondaryBtn.href = p.secondary.href
          if (secondaryLabel) secondaryLabel.textContent = p.secondary.label
          if (secondaryMeta) secondaryMeta.textContent = p.secondary.meta
        } else {
          secondaryBtn.hidden = true
        }
      }

      if (includesList) {
        includesList.innerHTML = ''
        p.includes.forEach(function (line) {
          var li = document.createElement('li')
          li.textContent = line
          includesList.appendChild(li)
        })
      }

      if (limitsList) {
        limitsList.innerHTML = ''
        p.limits.forEach(function (line) {
          var li = document.createElement('li')
          li.textContent = line
          limitsList.appendChild(li)
        })
      }

      switchers.forEach(function (btn) {
        var on = btn.getAttribute('data-os-pick') === key
        btn.setAttribute('aria-pressed', on ? 'true' : 'false')
        btn.classList.toggle('is-active', on)
      })
    }

    switchers.forEach(function (btn) {
      btn.addEventListener('click', function () {
        renderOS(btn.getAttribute('data-os-pick'))
      })
    })

    renderOS(detectOS())
  })
})()
