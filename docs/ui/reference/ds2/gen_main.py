from lib import *

SH = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950']


def scales():
    out = []
    for name, v in [('Gray', 'neutral'), ('Brand (orange)', 'brand'), ('Error', 'red'), ('Warning', 'yellow'), ('Success', 'green'), ('Blue (NEXT)', 'blue')]:
        sw = ''.join(f'<div style="display: flex; flex-direction: column; gap: 4px; align-items: center; flex: 1"><div style="width: 100%; height: 40px; border-radius: 6px; background: var(--color-{v}-{s}); box-shadow: inset 0 0 0 1px var(--color-border-secondary)"></div><span class="t-xs c-tertiary">{s}</span></div>' for s in SH)
        out.append(f'<div style="display: flex; flex-direction: column; gap: 6px"><span class="t-sm fw6 c-secondary">{name}</span><div style="display: flex; gap: 4px">{sw}</div></div>')
    return vcol(*out, gap=14)


def tokens():
    items = [('bg-primary', 'bg'), ('bg-secondary', 'bg'), ('bg-tertiary', 'bg'), ('bg-quaternary', 'bg'), ('bg-brand-solid', 'bg'), ('bg-error-solid', 'bg'),
             ('border-primary', 'bd'), ('border-secondary', 'bd'), ('border-brand', 'bd'), ('border-error', 'bd'),
             ('text-primary', 'tx'), ('text-secondary', 'tx'), ('text-tertiary', 'tx'), ('text-placeholder', 'tx'), ('text-brand-secondary', 'tx'), ('text-error-primary', 'tx'),
             ('fg-primary', 'fg'), ('fg-secondary', 'fg'), ('fg-quaternary', 'fg'), ('fg-brand-primary', 'fg')]
    cells = []
    for n, k in items:
        if k == 'bg':
            sw = f'<div style="width: 40px; height: 40px; border-radius: 8px; background: var(--color-{n}); box-shadow: inset 0 0 0 1px var(--color-border-secondary)"></div>'
        elif k == 'bd':
            sw = f'<div style="width: 40px; height: 40px; border-radius: 8px; background: var(--color-bg-primary); box-shadow: inset 0 0 0 3px var(--color-{n})"></div>'
        elif k == 'tx':
            sw = f'<div style="width: 40px; height: 40px; border-radius: 8px; background: var(--color-bg-primary); box-shadow: inset 0 0 0 1px var(--color-border-secondary); display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 16px; color: var(--color-{n})">Aa</div>'
        else:
            sw = f'<div style="width: 40px; height: 40px; border-radius: 8px; background: var(--color-bg-primary); box-shadow: inset 0 0 0 1px var(--color-border-secondary); display: flex; align-items: center; justify-content: center; color: var(--color-{n})">{I("Broadcast", 22)}</div>'
        cells.append(f'<div style="display: flex; gap: 10px; align-items: center">{sw}<span class="t-xs fw5 c-secondary">{n}</span></div>')
    return grid('1fr 1fr', *cells, gap=12)


def elevation():
    def box(n, sub, shadow, bg):
        return f'<div style="flex: 1; height: 96px; border-radius: 12px; background: {bg}; box-shadow: {shadow}; padding: 12px; display: flex; flex-direction: column; justify-content: flex-end"><span class="t-sm fw6 c-primary">{n}</span><span class="t-xs c-tertiary">{sub}</span></div>'
    ring = 'inset 0 0 0 1px var(--color-border-secondary_alt)'
    return (f'<div style="display: flex; gap: 14px; padding: 20px; border-radius: 12px; background: var(--bc-page); box-shadow: inset 0 0 0 1px var(--color-border-secondary)">'
            + box('Page', 'bg-secondary_alt', 'none', 'var(--bc-page)') + box('Card', 'shadow-xs', f'{ring}, var(--shadow-xs)', 'var(--bc-card)')
            + box('Raised', 'shadow-lg', f'{ring}, var(--shadow-lg)', 'var(--bc-raised)') + box('Overlay', 'shadow-2xl', f'{ring}, var(--shadow-2xl)', 'var(--bc-raised)') + '</div>')


def typo():
    rows = [('Display lg', 'dlg', '48/60', 600), ('Display md', 'dmd', '36/44', 600), ('Display sm', 'dsm', '30/38', 600), ('Display xs', 'dxs', '24/32', 600), ('Text xl', 'xl', '20/30', 600),
            ('Text lg', 'lg', '18/28', 600), ('Text md', 'md', '16/24', 500), ('Text sm', 'sm', '14/20', 500), ('Text xs', 'xs', '12/18', 500)]
    out = ''.join(f'<div style="display: flex; align-items: baseline; gap: 16px"><span class="t-xs c-tertiary" style="width: 110px; flex: none">{n} {s}</span><span class="t-{c} c-primary" style="font-weight: {w}">Annual Leadership Summit</span></div>' for n, c, s, w in rows)
    return vcol(out, f'<span class="t-sm c-secondary">Inter 400 / 500 / 600 / 700. Tabular numbers: 1920×1080 · 24 slides · 00:42:18 · 60 fps</span>', gap=8)


def spacing():
    v = [4, 8, 12, 16, 20, 24, 32, 40, 48, 64]
    return hrow(*[f'<div style="display: flex; flex-direction: column; gap: 6px; align-items: center"><div style="width: {x}px; height: {x}px; background: var(--color-bg-brand-secondary); box-shadow: inset 0 0 0 1px var(--color-border-brand); border-radius: 2px"></div><span class="t-xs c-tertiary">{x}</span></div>' for x in v], gap=14, align='flex-end')


def radii():
    return hrow(*[f'<div style="display: flex; flex-direction: column; gap: 6px; align-items: center"><div style="width: 64px; height: 64px; background: var(--color-bg-tertiary); box-shadow: inset 0 0 0 1px var(--color-border-primary); border-radius: {r}px"></div><span class="t-xs c-tertiary">{n} {r if r < 999 else ""}</span></div>' for n, r in [('md', 6), ('lg', 8), ('xl', 12), ('2xl', 16), ('full', 999)]], gap=18, align='flex-end')


def shadows():
    return hrow(*[f'<div style="display: flex; flex-direction: column; gap: 8px; align-items: center"><div style="width: 76px; height: 76px; border-radius: 12px; background: var(--bc-card); box-shadow: var(--shadow-{s})"></div><span class="t-xs c-tertiary">{s}</span></div>' for s in ['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl']], gap=14, align='flex-end')


def icons():
    names = ['Play', 'Pause', 'Stop', 'Snowflake', 'Square', 'Image', 'Broadcast', 'Monitor', 'Network', 'SpeakerHigh', 'Mouse', 'Gear', 'MagnifyingGlass', 'Plus', 'Minus', 'Check', 'X',
             'CaretDown', 'CaretRight', 'DotsThree', 'PencilSimple', 'Trash', 'ArrowUp', 'ArrowDown', 'ArrowRight', 'FolderOpen', 'FilePlus', 'UploadSimple', 'Globe', 'Presentation',
             'Clock', 'CheckCircle', 'WarningCircle', 'Info', 'CircleNotch', 'Power', 'Keyboard', 'Stack']
    return '<div style="display: grid; grid-template-columns: repeat(8, 1fr); gap: 12px 4px">' + ''.join(
        f'<div style="display: flex; flex-direction: column; gap: 4px; align-items: center; color: var(--color-fg-secondary)">{I(n, 24)}<span class="t-xs c-quaternary">{n}</span></div>' for n in names) + '</div>'


def status():
    b = [live_badge('LIVE'), badge('NEXT', 'blue', ic='ArrowRight'), badge('FROZEN', 'blue', ic='Snowflake'), badge('BLACK', 'gray', ic='Square'), badge('KV', 'gray', ic='Image'),
         badge('STANDBY', 'gray', ic='Pause'), badge('Ready', 'success', ic='CheckCircle'), badge('Loading', 'gray', ic='CircleNotch'), badge('HOLD', 'warning', ic='Pause'), badge('Error', 'error', ic='WarningCircle')]
    return hrow(*b, gap=10)


def panel(dark):
    def blk(t, c):
        return f'<div style="display: flex; flex-direction: column; gap: 12px"><h2 class="t-md fw6 c-primary">{t}</h2>{c}</div>'
    body = vcol(f'<h1 class="t-dxs fw6 c-primary">{"Dark" if dark else "Light"}</h1>', blk('Colour scales', scales()), blk('Semantic tokens', tokens()), blk('Elevation: page, card, raised, overlay', elevation()),
                blk('Status badges', status()), blk('Type scale', typo()), blk('Spacing', spacing()), blk('Radius', radii()), blk('Shadows', shadows()), blk('Phosphor icons (regular, one pack)', icons()), gap=32)
    return f'<div class="board{" dark" if dark else ""}" style="flex: 1; min-width: 0; background: var(--bc-page); padding: 32px; border-radius: 16px; box-shadow: inset 0 0 0 1px var(--color-border-secondary); color: var(--color-text-primary)">{body}</div>'


def brand_section():
    def tile(inner, bg, caption, w=220, h=150, ring=True, color=None):
        r = 'box-shadow: inset 0 0 0 1px var(--color-border-secondary); ' if ring else ''
        c = f'color: {color}; ' if color else ''
        return (f'<div style="display: flex; flex-direction: column; gap: 8px; width: {w}px; flex: none"><div style="display: flex; align-items: center; justify-content: center; width: {w}px; height: {h}px; border-radius: 12px; background: {bg}; {r}{c}">{inner}</div>'
                f'<span class="t-xs c-tertiary">{caption}</span></div>')
    LIGHT, DARK = '#ffffff', '#0e0f12'
    ink, rev = '#1a1c24', '#ecedf2'
    row1 = hrow(tile(mark(80), LIGHT, 'Mark on light: arches in ink, dot #f26f1c', color=ink), tile(mark(80), DARK, 'Reverse mark on dark: arches #ecedf2', ring=False, color=rev),
                tile(mark(80, mono='#000000'), LIGHT, 'One colour, black: print, stamps', color='#000'), tile(mark(80, mono='#ffffff'), SIGNAL, 'One colour, white: on the orange or on photography', ring=False),
                tile(app_icon(96), 'var(--bc-page)', 'App icon: reverse mark on a dark tile, 22% corners'), gap=24, align='flex-start')
    lk = hrow(tile(lockup(24), LIGHT, 'Horizontal lockup, 24 px wordmark', w=300, h=110, color=ink), tile(lockup(40), LIGHT, 'Horizontal lockup, 40 px wordmark', w=380, h=110, color=ink),
              tile(lockup(32), DARK, 'Reverse lockup on dark', w=340, h=110, ring=False, color=rev), gap=24, align='flex-start')
    dot = 96 * 10 / 64
    clear = (f'<div style="display: flex; flex-direction: column; gap: 8px; align-items: flex-start"><div style="position: relative; padding: {dot:.0f}px; border-radius: 4px; outline: 1px dashed var(--color-border-brand); outline-offset: 0; background: {LIGHT}; color: {ink}">'
             f'{mark(96)}<span style="position: absolute; left: 2px; top: 1px; font-size: 12px; line-height: 12px; color: var(--color-text-brand-secondary)">x</span></div>'
             f'<span class="t-xs c-tertiary">Clear space = the dot diameter (x = 10 of 64 units) on every side</span></div>')
    mins = (f'<div style="display: flex; flex-direction: column; gap: 8px"><div style="display: flex; align-items: flex-end; gap: 24px; padding: 20px 24px; border-radius: 12px; background: {LIGHT}; box-shadow: inset 0 0 0 1px var(--color-border-secondary); color: {ink}">'
            f'<div style="display: flex; flex-direction: column; align-items: center; gap: 6px">{mark(16)}<span class="t-xs c-tertiary">16</span></div><div style="display: flex; flex-direction: column; align-items: center; gap: 6px">{mark(24)}<span class="t-xs c-tertiary">24</span></div>'
            f'<div style="display: flex; flex-direction: column; align-items: center; gap: 6px">{mark(32)}<span class="t-xs c-tertiary">32</span></div><div style="display: flex; flex-direction: column; align-items: center; gap: 6px">{app_icon(24)}<span class="t-xs c-tertiary">icon</span></div></div>'
            f'<span class="t-xs c-tertiary">Minimum 16 px wide. Below 24 px use the app icon.</span></div>')
    sw = (f'<div style="display: flex; gap: 16px; align-items: flex-start"><div style="width: 88px; height: 88px; border-radius: 12px; background: {SIGNAL}; flex: none"></div><div style="display: flex; flex-direction: column; gap: 4px; max-width: 360px">'
          f'<span class="t-sm fw6 c-primary">Brand signal #f26f1c</span><span class="t-sm c-tertiary">The logo dot only. Inside the product the state colour is the operator accent; the dot never follows it. Orange text on light uses the accent ink tokens (the signal is 2.7:1).</span></div></div>')
    tag = f'<div style="display: flex; flex-direction: column; gap: 4px"><span class="t-xs fw6 c-tertiary">Tagline</span><span class="t-dxs fw6 c-primary" style="letter-spacing: -0.02em">From slide to screen, live.</span><span class="t-sm c-tertiary">Sentence case, one idea, no full stop in headlines. Inter 600, no monospace.</span></div>'

    def dd(ok, inner, bg, caption):
        c = 'var(--color-fg-success-primary)' if ok else 'var(--color-fg-error-primary)'
        return (f'<div style="display: flex; flex-direction: column; gap: 8px; width: 150px; flex: none"><div style="display: flex; align-items: center; justify-content: center; width: 150px; height: 100px; border-radius: 12px; overflow: hidden; background: {bg}; box-shadow: inset 0 0 0 1px var(--color-border-secondary); color: {ink}">{inner}</div>'
                f'<span class="t-xs c-secondary" style="display: flex; gap: 4px; align-items: flex-start"><span style="color: {c}">{I("Check" if ok else "X", 14)}</span>{caption}</span></div>')
    stripes = 'repeating-linear-gradient(45deg, #fca5a5 0 10px, #93c5fd 10px 20px, #fde68a 20px 30px)'
    dos = hrow(dd(True, mark(56), LIGHT, 'Plain ground, mark as supplied'), dd(False, mark(56, dot='#2563eb'), LIGHT, 'Recolour the dot or the arches'),
               dd(False, mark(56, style='transform: scaleX(1.6)'), LIGHT, 'Stretch or rotate'),
               dd(False, f'<svg width="56" height="56" viewBox="0 7 64 64" aria-label="Outlined mark" style="flex: none"><g fill="none" stroke="#1a1c24" stroke-width="1.5"><path d="M8 50a24 24 0 0 1 48 0"></path><path d="M18 50a14 14 0 0 1 28 0"></path><circle cx="32" cy="50" r="5"></circle></g></svg>', LIGHT, 'Outline the arches or swap the dot'),
               dd(False, mark(56), stripes, 'Place on a busy background'), gap=24, align='flex-start')
    body = vcol(f'<h2 class="t-lg fw6 c-primary">Brand</h2><span class="t-sm c-tertiary">Real files from resources/brand. The mark is inline SVG: arches in currentColor, the dot always #f26f1c.</span>',
                row1, lk, hrow(clear, mins, vcol(tag, sw, gap=20), gap=40, align='flex-start'), vcol(f'<span class="t-sm fw6 c-secondary">Do and do not</span>', dos, gap=12), gap=28)
    return f'<div class="u-card" style="padding: 32px">{body}</div>'


head = (f'<div style="display: flex; flex-direction: column; gap: 4px"><h1 class="t-dsm fw6 c-primary">Bridgecast UI v2 · Foundations</h1>'
        f'<span class="t-md c-tertiary">Untitled UI React tokens, brand scale = Untitled orange, gray = neutral, Inter, Phosphor icons. Light left, dark right.</span></div>')
write('Main.dc.html', 1600, 4200, head + brand_section() + f'<div style="display: flex; gap: 24px; align-items: flex-start">{panel(False)}{panel(True)}</div>', False, 'Foundations')
