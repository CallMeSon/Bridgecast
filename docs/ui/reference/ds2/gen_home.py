from lib import *

W, H = 1536, 1060


def chip(ic, label, on):
    dot = 'var(--color-fg-success-secondary)' if on else 'var(--color-fg-quaternary)'
    return (f'<div style="position: relative; display: inline-flex" title="{label}">{btn("", "tertiary", "md", ic=ic, only=True, aria=label)}'
            f'<span style="position: absolute; right: 6px; top: 6px; width: 7px; height: 7px; border-radius: 9999px; background: {dot}; box-shadow: 0 0 0 2px var(--color-bg-primary)"></span></div>')


def header(hdmi=True):
    right = hrow(chip('Mouse', 'Clicker', False), chip('Monitor', 'HDMI display', hdmi), chip('Broadcast', 'OMT', False), chip('Network', 'NDI', False), chip('SpeakerHigh', 'Sound', True),
                 '<span class="u-sep" style="height: 20px"></span>', btn('', 'tertiary', 'md', ic='Gear', only=True, aria='Settings'), gap=4, wrap=False)
    left = hrow(lockup(16, 'var(--color-text-primary)'), '<span class="u-sep" style="height: 20px; margin: 0 8px"></span>',
                tabs('brand', ['Home']), gap=8, wrap=False)
    return (f'<header style="margin: -48px -48px 0; height: 64px; padding: 0 32px; display: flex; align-items: center; justify-content: space-between; background: var(--color-bg-primary); '
            f'box-shadow: inset 0 -1px 0 var(--color-border-secondary)">{left}{right}</header>')


def actions():
    def a(ic, t, d, k):
        return (f'<div class="u-card" style="padding: 20px; display: flex; gap: 16px; align-items: flex-start; cursor: pointer">{fi(ic, "gray", "outline", "")}'
                f'<div style="flex: 1; display: flex; flex-direction: column; gap: 2px"><span class="t-md fw6 c-primary">{t}</span><span class="t-sm c-tertiary">{d}</span></div>'
                f'{("<span class=\"u-kbd\">" + k + "</span>") if k else ""}</div>')
    return grid('repeat(3, 1fr)', a('Plus', 'New event', 'Start with an empty event.', 'N'), a('UploadSimple', 'Import files', 'PowerPoint, PDF or a folder of videos.', ''),
                a('Globe', 'Add web page', 'Show a live page with its sound.', ''), gap=16)


EV = [('Sunday service · Dec 14', '8 decks', '1920×1080', 'Yesterday', 'warm'), ('Annual Leadership Summit 2026', '6 decks', '1920×1080', 'Today, 09:12', 'cool'),
      ('Product launch rehearsal', '12 decks', '3840×2160', 'Dec 11', 'dark'), ('Wedding · Amara and Daniel', '5 decks', '1920×1080', 'Dec 6', 'plum'),
      ('Quarterly town hall', '9 decks', '1920×1080', 'Nov 28', 'green')]


def events(live=None):
    cols = 'grid-template-columns: 112px 1fr 100px 120px 140px 40px'
    rows = ''
    for i, (n, d, c, o, tone) in enumerate(EV):
        lb = live_badge('LIVE', 'sm') if live == n else ''
        rows += (f'<div style="display: grid; {cols}; gap: 16px; align-items: center; padding: 10px 20px; box-shadow: inset 0 1px 0 var(--color-border-secondary)">{slide("", None, 96, tone)}'
                 f'<div style="display: flex; align-items: center; gap: 10px"><span class="t-sm fw6 c-primary">{n}</span>{lb}</div><span class="t-sm c-tertiary">{d}</span><span class="t-sm c-tertiary">{c}</span>'
                 f'<span class="t-sm c-tertiary">{o}</span>{btn("", "tertiary", "sm", ic="DotsThree", only=True, aria="Event menu")}</div>')
    hd = f'<div style="display: grid; {cols}; gap: 16px; padding: 10px 20px; background: var(--color-bg-secondary_alt); border-radius: 12px 12px 0 0"><span></span>' + ''.join(f'<span class="t-xs fw6 c-tertiary">{t}</span>' for t in ['Event', 'Decks', 'Canvas', 'Last opened', '']) + '</div>'
    bar = (f'<div style="display: flex; justify-content: space-between; align-items: center"><div style="display: flex; align-items: center; gap: 16px"><h2 class="t-lg fw6 c-primary">Events</h2>{tabs("border", [("Recent", 5), ("All", 24), "Archive"])}</div>'
           f'<div style="width: 320px">{inp("", "Search events", lead="MagnifyingGlass", kbd="⌘/", size="sm")}</div></div>')
    return vcol(bar, f'<div class="u-card" style="overflow: hidden">{hd}{rows}</div>', gap=16)


def hero_shell(left, right):
    return f'<div class="u-card" style="padding: 24px; display: flex; gap: 32px; align-items: center; border-radius: 16px; box-shadow: inset 0 0 0 1px var(--color-border-secondary_alt), var(--shadow-sm)">{left}{right}</div>'


def lines(*ls):
    return ''.join(ls)


def onair():
    left = vcol(live_badge('LIVE'), '<h1 class="t-dmd fw6 c-primary">Annual Leadership Summit 2026</h1>',
                '<span class="t-md c-tertiary">Opening keynote · slide 2 of 24 · HDMI on</span>',
                hrow(btn('Back to console', 'primary', 'lg', ic='ArrowBendUpLeft', kbd='Esc'), btn('Off air', 'primary-destructive', 'lg', ic='Power'), gap=12, style='margin-top: 12px'), gap=12, style='flex: 1; align-items: flex-start')
    return hero_shell(left, slide('Opening keynote', 'Annual Leadership Summit 2026', 480, 'dark', 30))


def standby():
    left = vcol(f'<span class="t-sm fw6 c-tertiary">Continue where you left off</span>', badge('STANDBY', 'gray', ic='Pause'), '<h1 class="t-dmd fw6 c-primary">Sunday service · Dec 14</h1>',
                '<span class="t-md c-tertiary">8 decks · opened yesterday</span>',
                hrow(badge('HDMI connected', 'success', ic='Monitor'), '<span class="t-sm c-tertiary">1920×1080</span>', badge('OMT off', 'gray', ic='Broadcast'), badge('NDI off', 'gray', ic='Network'), gap=8),
                hrow(btn('Open console', 'primary', 'lg', ic='Play', kbd='Enter'), btn('Open another…', 'secondary', 'lg', ic='FolderOpen'), gap=12, style='margin-top: 12px'), gap=12, style='flex: 1; align-items: flex-start')
    return hero_shell(left, slide('Welcome', 'Sunday service · slide 1', 480, 'warm', 34))


def firstrun():
    steps = [('Connect the HDMI display', True), ('Create your first event', False), ('Import slides or add a web page', False), ('Run a test on the Program output', False)]
    ck = vcol(f'<span class="t-sm fw6 c-primary">Getting started</span>', *[check(t, on, ro=True) for t, on in steps], f'<span class="t-xs c-tertiary">1 of 4 done</span>', gap=14, style='width: 340px; padding: 20px; border-radius: 12px; background: var(--color-bg-secondary_alt); box-shadow: inset 0 0 0 1px var(--color-border-secondary)')
    left = vcol(app_icon(56), '<h1 class="t-dmd fw6 c-primary">Create your first event</h1>',
                '<span class="t-md c-tertiary" style="max-width: 520px">An event holds your decks, the canvas size and the output settings. Make one, add your slides, then take the show live.</span>',
                hrow(btn('New event', 'primary', 'lg', ic='Plus', kbd='N'), btn('Import files', 'secondary', 'lg', ic='UploadSimple'), gap=12, style='margin-top: 12px'), gap=12, style='flex: 1; align-items: flex-start')
    return hero_shell(left, ck)


def empty():
    e = (f'<div class="u-empty" style="padding: 48px 24px">{fi("Presentation", "gray", "outline", "lg")}<div class="txt"><h3 class="t-md fw6 c-primary">No events yet</h3>'
         f'<p class="t-sm c-tertiary">Events you create or import show up here, newest first.</p></div>'
         f'<div class="acts">{btn("Import files", "secondary", "md", ic="UploadSimple")}{btn("New event", "primary", "md", ic="Plus", kbd="N")}</div></div>')
    return vcol(f'<h2 class="t-lg fw6 c-primary">Events</h2>', f'<div class="u-card">{e}</div>', gap=16)


def home(hero, lst, hdmi=True):
    return header(hdmi) + f'<div style="width: 1200px; margin: 8px auto 0; display: flex; flex-direction: column; gap: 28px">{hero}{actions()}{lst}</div>'


write('Home-B-OnAir.dc.html', W, H, home(onair(), events('Annual Leadership Summit 2026')), False, 'Home B on air')
write('Home-B-Standby.dc.html', W, H, home(standby(), events()), False, 'Home B standby')
write('Home-B-FirstRun.dc.html', W, H, home(firstrun(), empty()), False, 'Home B first run')
