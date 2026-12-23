/* Bridgecast Web Directions — Round 2 shared & direction-specific interactive behaviors
   - Theme resolution (?theme=dark|light > localStorage > data-default-theme > prefers-color-scheme)
   - Direction A: Scroll-driven "Big screen -> Step back to the Program monitor inside the console"
   - Direction B: Scroll-driven LIVE mark walking down the run sheet times
   - Direction C: Real interactive Space / F / K / B keyboard + click + touch controls
     (including full-page Black overlay with Esc / B / click / touch safe exit and screen-reader live region)
   - Download pages: OS detection + platform switcher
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
     DIRECTION A — "The big screen": scroll pull-back from full-bleed stage
     to the Program monitor inside the operator console
     ===================================================================== */
  var pullback = document.querySelector('[data-stage-pullback]')
  if (pullback) {
    var stageScreen = pullback.querySelector('[data-pullback-screen]')
    var deskLabel = pullback.querySelector('[data-pullback-caption]')
    var viewButtons = pullback.querySelectorAll('[data-pullback-mode]')

    function setPullbackProgress(p) {
      var clamped = Math.max(0, Math.min(1, p))
      if (stageScreen) {
        if (reducedMotion) {
          stageScreen.style.transform = clamped > 0.5 ? 'scale(0.74)' : 'scale(1)'
          stageScreen.style.borderRadius = clamped > 0.5 ? '12px' : '0px'
        } else {
          var scale = 1 - clamped * 0.26
          var radius = clamped * 12
          stageScreen.style.transform = 'scale(' + scale.toFixed(4) + ')'
          stageScreen.style.borderRadius = radius.toFixed(1) + 'px'
        }
        stageScreen.setAttribute('data-stepped-back', clamped > 0.45 ? 'true' : 'false')
      }
      if (deskLabel) {
        deskLabel.textContent =
          clamped > 0.45
            ? 'At the desk: the same live picture inside the Bridgecast operator console.'
            : 'In the room: one live slide edge to edge on the big screen.'
      }
    }

    if (!reducedMotion) {
      var ticking = false
      window.addEventListener(
        'scroll',
        function () {
          if (ticking) return
          ticking = true
          window.requestAnimationFrame(function () {
            ticking = false
            var rect = pullback.getBoundingClientRect()
            var span = Math.max(1, pullback.offsetHeight - window.innerHeight)
            var progress = -rect.top / span
            setPullbackProgress(progress)
          })
        },
        { passive: true }
      )
    }

    viewButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var mode = btn.getAttribute('data-pullback-mode')
        setPullbackProgress(mode === 'desk' ? 1 : 0)
        viewButtons.forEach(function (b) {
          var on = b === btn
          b.setAttribute('aria-pressed', on ? 'true' : 'false')
          b.classList.toggle('is-active', on)
        })
      })
    })
  }

  /* =====================================================================
     DIRECTION B — "The run sheet": LIVE mark walks down the times on scroll
     (and clicking any cue moves the LIVE mark immediately)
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
            if (entry.isIntersecting) {
              markActiveCue(entry.target)
            }
          })
        },
        { rootMargin: '-32% 0px -52% 0px', threshold: 0 }
      )
      sheetRows.forEach(function (r) {
        io.observe(r)
      })
    }
  }

  /* =====================================================================
     DIRECTION C — "Four keys": Space, F, K, B really work on the page
     ===================================================================== */
  var fourKeysRoot = document.querySelector('[data-four-keys]')
  if (fourKeysRoot) {
    var SLIDES = [
      { n: 1, total: 6, title: '01 · Opening Keynote — Welcome', deck: 'Opening Keynote (PowerPoint · Native)', slot: 'Real slide 1 on Program & audience output (16:9)' },
      { n: 2, total: 6, title: '02 · Opening Keynote — Animation step 1 of 3', deck: 'Opening Keynote (PowerPoint · Native)', slot: 'Real slide 2 build step live on screen (16:9)' },
      { n: 3, total: 6, title: '03 · Product Walkthrough — Vector PDF zoomed', deck: 'Product Deck (PDF · Vector)', slot: 'Real zoomed PDF redrawn sharp on HDMI (16:9)' },
      { n: 4, total: 6, title: '04 · Stage Reel — Video playback', deck: 'Sponsor Clips (Video · 100% level)', slot: 'Real video slide playing with Audio Mixer (16:9)' },
      { n: 5, total: 6, title: '05 · Live Poll — Guarded web page', deck: 'Web Deck (HTTPS · Ready)', slot: 'Real web deck live with HOLD fallback ready (16:9)' },
      { n: 6, total: 6, title: '06 · Closing Panel — Next speaker ready', deck: 'Closing Panel (Checked in Preview)', slot: 'Real speaker changeover without leaving Bridgecast (16:9)' }
    ]

    var fkState = {
      slide: 0,
      frozenSlide: 0,
      frozen: false,
      kv: false,
      black: false,
      lastFocusedBeforeBlack: null
    }

    var liveRegion = document.getElementById('fk-live-region')
    var blackOverlay = document.getElementById('fk-black-overlay')
    var blackExitBtn = document.getElementById('fk-black-exit')

    function announce(msg) {
      if (liveRegion) liveRegion.textContent = msg
    }

    function renderFourKeys() {
      var opSlide = SLIDES[fkState.slide]
      var airSlide = SLIDES[fkState.frozen ? fkState.frozenSlide : fkState.slide]

      // Update Space section
      document.querySelectorAll('[data-fk-slide-num]').forEach(function (el) {
        el.textContent = '0' + opSlide.n + ' / 0' + opSlide.total
      })
      document.querySelectorAll('[data-fk-slide-title]').forEach(function (el) {
        el.textContent = opSlide.title
      })
      document.querySelectorAll('[data-fk-slide-deck]').forEach(function (el) {
        el.textContent = opSlide.deck
      })
      document.querySelectorAll('[data-fk-slide-slot]').forEach(function (el) {
        el.textContent = opSlide.slot
      })

      // Update F (Freeze) section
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

      // Update K (Key visual) section
      var kStage = document.querySelector('[data-fk-k-stage]')
      var kLabel = document.querySelector('[data-fk-k-label]')
      var kBadge = document.querySelector('[data-fk-k-badge]')
      if (kStage) kStage.classList.toggle('is-kv-on', fkState.kv)
      if (kLabel) {
        kLabel.textContent = fkState.kv
          ? 'Key visual on air — covering the room while the next speaker sets up'
          : 'Press K or tap to switch the room to your Key visual'
      }
      if (kBadge) {
        kBadge.className = fkState.kv ? 'live-pill' : 'state-pill'
        kBadge.innerHTML = fkState.kv
          ? '<span class="live-dot" aria-hidden="true"></span>KV ON AIR'
          : 'KV READY'
      }

      // Update button pressed states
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

      // Update B (Full-page Black)
      if (blackOverlay) {
        blackOverlay.hidden = !fkState.black
        document.body.classList.toggle('is-blackout', fkState.black)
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
          announce('Frozen on slide ' + SLIDES[fkState.frozenSlide].n + '. Console moved ahead to slide ' + SLIDES[fkState.slide].n + '.')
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

    if (blackExitBtn) {
      blackExitBtn.addEventListener('click', closeBlack)
    }
    if (blackOverlay) {
      blackOverlay.addEventListener('click', function (e) {
        if (e.target === blackOverlay) closeBlack()
      })
    }

    // Real keyboard handling — never traps Space on focused links/buttons/inputs, Escape always exits Black
    document.addEventListener('keydown', function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      var tag = (e.target && e.target.tagName) || ''
      var inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
      if (inField) return

      if (e.key === 'Escape' && fkState.black) {
        e.preventDefault()
        closeBlack()
        return
      }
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
      } else if (e.code === 'Space' && tag !== 'BUTTON' && tag !== 'A' && tag !== 'SUMMARY') {
        e.preventDefault()
        runAction('space')
      }
    })

    renderFourKeys()

    if (!reducedMotion) {
      window.setInterval(function () {
        if (fkState.black || fkState.kv) return
        fkState.slide = (fkState.slide + 1) % SLIDES.length
        if (!fkState.frozen) fkState.frozenSlide = fkState.slide
        renderFourKeys()
      }, 2400)
    }
  }

  /* =====================================================================
     DOWNLOAD PAGES — OS detection + switcher (shared across A, B, C)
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
