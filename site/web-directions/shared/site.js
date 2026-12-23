/* Bridgecast Web Directions — shared behavior
   - Theme control (?theme=dark|light, localStorage, prefers-color-scheme)
   - Interactive 6-step Show Walkthrough (Bring in -> Line up -> Check next -> Take live -> Hold room -> Send out)
   - Interactive Console -> Audience Screen live key demo (Space, F, K, B)
   - Interactive Output / Setup switcher (HDMI, NDI, OMT)
   - Download page OS detection & platform switcher
*/

(function () {
  var root = document.documentElement

  function resolveInitialTheme() {
    var params = new URLSearchParams(window.location.search)
    var q = params.get('theme')
    if (q === 'dark' || q === 'light') return q
    try {
      var saved = window.localStorage.getItem('bc-site-theme')
      if (saved === 'dark' || saved === 'light') return saved
    } catch (_) {}
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark'
    }
    return 'light'
  }

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme)
    document.querySelectorAll('[data-theme-toggle]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false')
      btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme')
    })
  }

  applyTheme(resolveInitialTheme())

  document.addEventListener('click', function (e) {
    var toggle = e.target.closest('[data-theme-toggle]')
    if (!toggle) return
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    try {
      window.localStorage.setItem('bc-site-theme', next)
    } catch (_) {}
  })

  /* 1. Interactive 6-step Show Walkthrough */
  var SHOW_STEPS = {
    import: {
      stepName: 'Bring in your files',
      title: 'Drop every speaker’s files into one event',
      body: 'Drop PowerPoint files, PDFs, images, or video folders straight onto the Decks panel, or add a web page. Every file is stored in the event library and converted with still-slide fallbacks without interrupting what is on air.',
      keyHint: 'Drag and drop onto Decks',
      consoleSlot: 'Decks panel during import (16:9)',
      audienceSlot: 'Audience screen stays uninterrupted on Key visual (16:9)',
      audienceBadge: 'STANDBY',
      audienceBadgeClass: ''
    },
    lineup: {
      stepName: 'Line up the event',
      title: 'Order decks, group sections, and set one Key visual',
      body: 'Arrange speakers in show order by dragging or with Alt+Up and Alt+Down. Group decks into sections and drop your event backdrop onto Key visual so it is one press away.',
      keyHint: 'Alt + ↑ / ↓ to reorder · D / Shift+D between decks',
      consoleSlot: 'Console with full event deck list and Key visual (16:9)',
      audienceSlot: 'Audience screen shows Key visual before doors open (16:9)',
      audienceBadge: 'KV',
      audienceBadgeClass: ''
    },
    check: {
      stepName: 'Check the next slide',
      title: 'Look ahead in Info or switch to Preview without touching air',
      body: 'Info always names the slide queued for your next press. Switch Decks to Preview to inspect another speaker’s slides while the current deck keeps running on the big screen.',
      keyHint: 'Live / Preview switch · Info panel',
      consoleSlot: 'Console in Preview mode browsing next speaker deck (16:9)',
      audienceSlot: 'Audience screen stays locked on current speaker slide (16:9)',
      audienceBadge: 'LIVE',
      audienceBadgeClass: 'is-live'
    },
    take: {
      stepName: 'Take it live',
      title: 'One key press moves the next slide from console to screen',
      body: 'Press Space, Right arrow, Down arrow, or PageDown to advance as a cut or a fade. Bridgecast tracks PowerPoint animation steps one click at a time and moves to the next slide when steps finish.',
      keyHint: 'Space · → · ↓ · PageDown',
      consoleSlot: 'Console taking slide 2 live — Clip 1: key press to screen (16:9)',
      audienceSlot: 'Audience screen cuts cleanly to slide 2 (16:9)',
      audienceBadge: 'LIVE',
      audienceBadgeClass: 'is-live'
    },
    hold: {
      stepName: 'Hold the room',
      title: 'Freeze, Key visual, or Black in a single press',
      body: 'Press F to freeze the audience picture while you jump elsewhere. Press K to show your Key visual between talks. Press B or period to fade to Black, with an Undo toast if hit by mistake.',
      keyHint: 'F Freeze · K Key visual · B Black',
      consoleSlot: 'Console with Frozen / KV / Black state active (16:9)',
      audienceSlot: 'Audience screen holds steady on frozen slide or Key visual (16:9)',
      audienceBadge: 'FROZEN',
      audienceBadgeClass: 'is-blue'
    },
    output: {
      stepName: 'Send it out',
      title: 'Fullscreen on HDMI and across the LAN over NDI and OMT',
      body: 'One Program bus drives your second display borderless fullscreen and feeds vMix, OBS, or other receivers at 30 or 60 fps. If HDMI is unplugged, the window hides in place and never jumps to the operator screen.',
      keyHint: 'HDMI · OMT · NDI header controls',
      consoleSlot: 'Console with HDMI, OMT, and NDI output controls open (16:9)',
      audienceSlot: 'Program delivered simultaneously to projector and network receiver (16:9)',
      audienceBadge: 'LIVE',
      audienceBadgeClass: 'is-live'
    }
  }

  document.querySelectorAll('[data-show-steps]').forEach(function (wrap) {
    var btns = wrap.querySelectorAll('[data-step-key]')
    var titleEl = wrap.querySelector('[data-step-title]')
    var bodyEl = wrap.querySelector('[data-step-body]')
    var keyEl = wrap.querySelector('[data-step-keyhint]')
    var consoleLabel = wrap.querySelector('[data-step-console-label]')
    var audienceLabel = wrap.querySelector('[data-step-audience-label]')
    var audienceBadge = wrap.querySelector('[data-step-audience-badge]')
    var pulseEl = wrap.querySelector('[data-signal-pulse]')

    function selectStep(key) {
      var data = SHOW_STEPS[key]
      if (!data) return
      btns.forEach(function (btn) {
        var on = btn.getAttribute('data-step-key') === key
        btn.setAttribute('aria-pressed', on ? 'true' : 'false')
        btn.classList.toggle('is-active', on)
      })
      if (titleEl) titleEl.textContent = data.title
      if (bodyEl) bodyEl.textContent = data.body
      if (keyEl) keyEl.textContent = data.keyHint
      if (consoleLabel) consoleLabel.textContent = data.consoleSlot
      if (audienceLabel) audienceLabel.textContent = data.audienceSlot
      if (audienceBadge) {
        audienceBadge.className = 'status-badge ' + data.audienceBadgeClass
        audienceBadge.innerHTML =
          data.audienceBadge === 'LIVE'
            ? '<span class="status-dot" aria-hidden="true"></span>LIVE'
            : data.audienceBadge
      }
      if (pulseEl) {
        pulseEl.classList.remove('is-firing')
        void pulseEl.offsetWidth
        pulseEl.classList.add('is-firing')
      }
    }

    btns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        selectStep(btn.getAttribute('data-step-key'))
      })
    })
  })

  /* 2. Live Key-to-Screen interactive demo (Space / F / K / B) */
  var CUES = [
    { deck: 'Opening Keynote', num: 1, total: 12, label: 'Welcome to Annual Conference' },
    { deck: 'Opening Keynote', num: 2, total: 12, label: 'Morning agenda' },
    { deck: 'Opening Keynote', num: 3, total: 12, label: 'Stage handover' },
    { deck: 'Panel Discussion', num: 1, total: 8, label: 'Speaker introductions' }
  ]

  document.querySelectorAll('[data-key-demo]').forEach(function (demo) {
    var st = { op: 0, air: 0, mode: 'live' }
    var opSlideEl = demo.querySelector('[data-demo-op]')
    var airSlideEl = demo.querySelector('[data-demo-air]')
    var airBadgeEl = demo.querySelector('[data-demo-badge]')
    var noteEl = demo.querySelector('[data-demo-note]')
    var frameEl = demo.querySelector('[data-demo-frame]')
    var pulseEl = demo.querySelector('[data-demo-pulse]')

    function pulse() {
      if (!pulseEl) return
      pulseEl.classList.remove('is-firing')
      void pulseEl.offsetWidth
      pulseEl.classList.add('is-firing')
    }

    function render() {
      var op = CUES[st.op]
      var air = CUES[st.air]
      if (opSlideEl) {
        opSlideEl.textContent = op.deck + ' · ' + op.num + ' / ' + op.total
      }
      if (frameEl) {
        frameEl.classList.remove('is-program', 'is-frozen')
        if (st.mode === 'live') frameEl.classList.add('is-program')
        if (st.mode === 'frozen') frameEl.classList.add('is-frozen')
      }
      if (st.mode === 'live') {
        if (airSlideEl) airSlideEl.textContent = air.deck + ' · ' + air.num + ' / ' + air.total + ' · ' + air.label
        if (airBadgeEl) {
          airBadgeEl.className = 'status-badge is-live'
          airBadgeEl.innerHTML = '<span class="status-dot" aria-hidden="true"></span>LIVE'
        }
        if (noteEl) noteEl.textContent = 'Audience sees Slide ' + air.num + '. Next press takes the next slide straight to HDMI, NDI, and OMT.'
      } else if (st.mode === 'frozen') {
        if (airSlideEl) airSlideEl.textContent = air.deck + ' · Slide ' + air.num + ' (held on screen)'
        if (airBadgeEl) {
          airBadgeEl.className = 'status-badge is-blue'
          airBadgeEl.textContent = 'FROZEN'
        }
        if (noteEl) noteEl.textContent = 'Audience screen stays held on Slide ' + air.num + ' while the operator inspects Slide ' + op.num + '.'
      } else if (st.mode === 'kv') {
        if (airSlideEl) airSlideEl.textContent = 'Event Key Visual (hold backdrop)'
        if (airBadgeEl) {
          airBadgeEl.className = 'status-badge'
          airBadgeEl.textContent = 'KV'
        }
        if (noteEl) noteEl.textContent = 'Audience sees the Key visual. Press K again to return to the deck.'
      } else if (st.mode === 'black') {
        if (airSlideEl) airSlideEl.textContent = 'Black screen'
        if (airBadgeEl) {
          airBadgeEl.className = 'status-badge'
          airBadgeEl.textContent = 'BLACK'
        }
        if (noteEl) noteEl.textContent = 'Audience sees black. An Undo button stays ready in the console for 4 seconds.'
      }

      demo.querySelectorAll('[data-demo-act]').forEach(function (b) {
        var act = b.getAttribute('data-demo-act')
        if (act === 'freeze' || act === 'kv' || act === 'black') {
          var on = st.mode === (act === 'freeze' ? 'frozen' : act)
          b.setAttribute('aria-pressed', on ? 'true' : 'false')
          b.classList.toggle('is-active', on)
        }
      })
    }

    demo.querySelectorAll('[data-demo-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        var act = b.getAttribute('data-demo-act')
        if (act === 'next') {
          st.op = (st.op + 1) % CUES.length
          if (st.mode === 'live') {
            st.air = st.op
            pulse()
          }
        } else if (act === 'freeze') {
          if (st.mode === 'frozen') {
            st.mode = 'live'
            st.op = st.air
          } else {
            st.mode = 'frozen'
          }
          pulse()
        } else if (act === 'kv') {
          st.mode = st.mode === 'kv' ? 'live' : 'kv'
          pulse()
        } else if (act === 'black') {
          st.mode = st.mode === 'black' ? 'live' : 'black'
          pulse()
        }
        render()
      })
    })

    render()
  })

  /* 3. Setup / Signal routing switcher (Direction B patch bay & output selectors) */
  var ROUTE_INFO = {
    hdmi: {
      title: 'HDMI to projector or LED processor',
      body: 'Borderless fullscreen on your chosen second display. Bridgecast refuses the operator’s main display, never steals keyboard focus, hides in place if the cable comes loose, and returns automatically when the screen reconnects.',
      spec: 'Windows, Linux, macOS · Auto-restore on reconnect · GNOME desktop guard on Linux'
    },
    ndi: {
      title: 'NDI over LAN into vMix or OBS',
      body: 'Sends Program video and audio over the local network using the PC’s installed NDI runtime at 30 or 60 fps. Shares the exact canvas size and frame clock with OMT, and keeps HDMI untouched if the network drops.',
      spec: 'Windows · Uses installed NDI runtime · 30 or 60 fps · Send content only'
    },
    omt: {
      title: 'OMT over LAN into vMix or OBS',
      body: 'Open Media Transport video and audio across the local network at 30 or 60 fps. Turn on Send content only to strip black bars when a 16:9 PowerPoint deck plays on a wider canvas.',
      spec: 'Windows & Linux · Bundled OMT libraries · 30 or 60 fps · Send content only'
    }
  }

  document.querySelectorAll('[data-route-switcher]').forEach(function (wrap) {
    var btns = wrap.querySelectorAll('[data-route-key]')
    var titleEl = wrap.querySelector('[data-route-title]')
    var bodyEl = wrap.querySelector('[data-route-body]')
    var specEl = wrap.querySelector('[data-route-spec]')

    btns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-route-key')
        var data = ROUTE_INFO[key]
        if (!data) return
        btns.forEach(function (b) {
          var on = b === btn
          b.setAttribute('aria-pressed', on ? 'true' : 'false')
          b.classList.toggle('is-active', on)
        })
        if (titleEl) titleEl.textContent = data.title
        if (bodyEl) bodyEl.textContent = data.body
        if (specEl) specEl.textContent = data.spec
      })
    })
  })

  /* 4. Download page OS detection + switcher */
  var PLATFORMS = {
    windows: {
      name: 'Windows',
      badge: 'Main platform',
      badgeClass: 'is-green',
      version: '0.6.1',
      date: 'December 18, 2026',
      requires: 'Windows 10 or 11 (64-bit)',
      primaryLabel: 'Download for Windows (.exe)',
      primaryMeta: '0.6.1 · 124 MB',
      primaryHref: 'https://github.com/CallMeSon/Bridgecast/releases/download/v0.6.1/bridgecast-0.6.1-setup.exe',
      secondary: null,
      includes: [
        'Bridgecast operator console and borderless HDMI output window',
        'PowerPoint slide show bridge (native COM playback with animations and cursor-free mirror capture)',
        'WebView2 web deck bridge for Canva, YouTube, and HTTPS pages',
        'OMT network output libraries (NDI uses the PC’s installed NDI runtime)',
        'Exclusive clicker keyboard hook helper for background control'
      ],
      limits: [
        'Updates itself automatically when a new release is out.',
        'PowerPoint files require Microsoft PowerPoint installed; PowerPoint deck volume is capped at 100% through Windows’ audio session (no boost above 100% and no separate Monitor copy for PowerPoint audio).'
      ]
    },
    linux: {
      name: 'Linux',
      badge: 'Supported',
      badgeClass: 'is-blue',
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
        'Linux builds are currently on version 0.5.1 (0.6.1 is published for Windows and macOS).',
        'AppImage updates itself; the .deb package is updated manually.',
        'PowerPoint files require LibreOffice Impress and python3-uno (X11 or Xwayland needed for animations; videos inside slides are not captured). No NDI output on Linux.'
      ]
    },
    macos: {
      name: 'macOS',
      badge: 'Beta · Not signed',
      badgeClass: 'is-yellow',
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
        'Beta build, not field-checked on event Macs yet, and not signed with an Apple certificate: on first launch, right-click Bridgecast in Applications and choose Open (or run xattr -cr /Applications/Bridgecast.app in Terminal).',
        'Does not update itself — download the new disk image and install over the old app (events and decks stay).',
        'No OMT or NDI network output. Bridgecast sound controls stay off for PowerPoint decks on macOS.'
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
    var versionEl = hero.querySelector('[data-dl-version]')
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
        badgeEl.className = 'status-badge ' + p.badgeClass
        badgeEl.textContent = p.badge
      }
      if (versionEl) versionEl.textContent = 'Version ' + p.version + ' · ' + p.date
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
