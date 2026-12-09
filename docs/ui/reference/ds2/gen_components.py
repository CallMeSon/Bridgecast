from lib import *
import lib, sys, pathlib
lib.CSS = '/_blob/7e05feeb767b84167ecdab711c60f6ec'
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / 'ds3'))
from parts import ztool, minimap, group, tabbar, fslide, bd, CFG  # approved console parts (S/ds3/parts.py)


def state_grid(rows, cols=('Default', 'Hover', 'Focus', 'Disabled'), first=150):
    head = f'<div></div>' + ''.join(cap(c) for c in cols)
    body = ''
    for name, cells in rows:
        body += f'<span class="t-sm fw5 c-secondary">{name}</span>' + ''.join(f'<div>{c}</div>' for c in cells)
    return f'<div style="display: grid; grid-template-columns: {first}px repeat({len(cols)}, 1fr); gap: 14px 16px; align-items: center">{head}{body}</div>'


def build(dark):
    S = []
    # ---------- buttons
    rows = []
    for name, color, lab, ic in [('Primary', 'primary', 'Open console', None), ('Secondary', 'secondary', 'Open another', 'FolderOpen'),
                                  ('Tertiary', 'tertiary', 'Cancel', None), ('Destructive', 'primary-destructive', 'Off air', 'Power'),
                                  ('Destructive secondary', 'secondary-destructive', 'Remove deck', 'Trash'),
                                  ('Destructive tertiary', 'tertiary-destructive', 'Clear slides', None),
                                  ('Link', 'link-color', 'Learn more', 'ArrowRight'), ('Link gray', 'link-gray', 'Skip', None)]:
        rows.append((name, [btn(lab, color, 'md', st, ic=(ic if color != 'link-color' else None), ict=(ic if color == 'link-color' else None)) for st in [(), ('hover',), ('focus',), ('disabled',)]]))
    sizes = hrow(*[cell(s, btn('Take', 'primary', s, ic='Play')) for s in ['xs', 'sm', 'md', 'lg', 'xl']], gap=24, align='flex-end')
    icon_only = hrow(cell('Icon only', btn('', 'secondary', 'md', ic='Gear', only=True, aria='Settings')),
                     cell('Hover', btn('', 'secondary', 'md', ('hover',), ic='Gear', only=True, aria='Settings')),
                     cell('Focus', btn('', 'tertiary', 'md', ('focus',), ic='DotsThree', only=True, aria='More')),
                     cell('Disabled', btn('', 'secondary', 'md', ('disabled',), ic='Gear', only=True, aria='Settings')),
                     cell('Tertiary', btn('', 'tertiary', 'md', ic='DotsThree', only=True, aria='More')), gap=24, align='flex-end')
    hints = hrow(cell('Primary + key hint', btn('Open console', 'primary', 'md', kbd='Enter')),
                 cell('Back to console', btn('Back to console', 'primary', 'md', kbd='Esc')),
                 cell('Off air', btn('Off air', 'primary-destructive', 'md', ic='Power', kbd='B')),
                 cell('Secondary', btn('New event', 'secondary', 'md', ic='Plus', kbd='N')), gap=24, align='flex-end')
    S.append(section('Buttons', 'components/base/buttons/button.tsx. Sizes xs to xl, skeuomorphic primary and secondary. Key hint chip is composed from the Input shortcut chip.',
                     state_grid(rows), '<hr class="u-divider">', sizes, icon_only, hints))
    # ---------- button group + toggle + checkbox
    bg = lambda sel_i, st=None, dis=False: ('<div class="u-bgroup" role="group">' + ''.join(
        f'<button type="button" class="{cls("is-selected" if i == sel_i else "", "is-hover" if st == i else "", "is-focus" if st == -i - 10 else "")}"{" disabled=\"disabled\"" if dis else ""}>{t}</button>'
        for i, t in enumerate(['Fit', 'Fill', 'Stretch'])) + '</div>')
    ig = ('<div class="u-bgroup" role="group">' + ''.join(f'<button type="button" aria-label="{n}" class="{"is-selected" if i == 0 else ""}" style="padding: 10px 12px">{I(ic, 20)}</button>' for i, (ic, n) in enumerate([('SquaresFour', 'Grid'), ('TextAlignLeft', 'List'), ('Stack', 'Strip')])) + '</div>')
    S.append(section('Button group', 'components/base/button-group/button-group.tsx. Display mode (single selection).',
                     hrow(cell('Default (Fit selected)', bg(0)), cell('Hover on Fill', bg(0, 1)), cell('Selected Stretch', bg(2)), cell('Focus', bg(1, -11)), cell('Disabled', bg(0, None, True)), cell('Icon group', ig), gap=32, align='flex-end')))
    tg = hrow(cell('Off', toggle('Show slide numbers')), cell('Off, hover', toggle('Show slide numbers', st=('hover',))), cell('On', toggle('Show slide numbers', True)),
              cell('On, hover', toggle('Show slide numbers', True, ('hover',))), cell('Focus', toggle('Show slide numbers', True, ('focus',))),
              cell('Disabled off', toggle('Show slide numbers', st=('disabled',))), cell('Disabled on', toggle('Show slide numbers', True, ('disabled',))), gap=28, align='flex-start')
    tg2 = hrow(cell('md with hint', toggle('Play sound on this PC', True, hint='Deck volume x master volume.', size='md')),
               cell('md off', toggle('Send over OMT', hint='Anyone on the LAN can pick it up.', size='md')), gap=48)
    S.append(section('Toggle (switch)', 'components/base/toggle/toggle.tsx. Sizes sm and md.', tg, tg2))
    ck = hrow(cell('Unchecked', check('Hide cursor')), cell('Hover', check('Hide cursor', st=('hover',))), cell('Checked', check('Hide cursor', True)),
              cell('Indeterminate', check('Some decks', ind=True)), cell('Focus', check('Hide cursor', True, st=('focus',))),
              cell('Disabled', check('Hide cursor', st=('disabled',))), cell('Disabled checked', check('Hide cursor', True, st=('disabled',))),
              cell('With hint', check('Loop video', True, hint='Restarts when it ends.')), gap=28)
    S.append(section('Checkbox', 'components/base/checkbox/checkbox.tsx.', ck))
    # ---------- radio group
    rg = vcol(
        '<span class="u-label">Canvas</span>',
        radio('Full HD', True, hint='1920×1080, the default for HDMI.'),
        radio('4K UHD', hint='3840×2160'),
        radio('HD', hint='1280×720'),
        radio('Match HDMI display', st=('disabled',), hint='Connect the HDMI display first.'),
        radio('Custom size', hint='Pick your own width and height.'), gap=14)
    rc = vcol(
        '<span class="u-label">Canvas (card style)</span>',
        radio_card('Full HD', True, hint='1920×1080'), radio_card('4K UHD', hint='3840×2160'),
        radio_card('Match HDMI display', st=('disabled',), hint='Connect the HDMI display first.'), gap=10)
    rs = vcol('<span class="u-label">States</span>', radio('Unselected'), radio('Hover', st=('hover',)), radio('Selected', True), radio('Focus', True, st=('focus',)), radio('Disabled', st=('disabled',)), gap=14)
    S.append(section('Radio group', 'components/base/radio-buttons/radio-buttons.tsx (sm). Card style is composed from the radio plus the Card surface.',
                     grid('1.2fr 1fr 1fr', rg, rc, rs)))
    # ---------- slider
    S.append(section('Slider', 'components/base/slider/slider.tsx. Floating value tip variant.',
                     hrow(cell('Default 70%', slider(70)), cell('Value tip', '<div style="padding-top: 36px">' + slider(45, tip='45%') + '</div>'), cell('Focus', slider(70, ('focus',))),
                          cell('Disabled', slider(30, ('disabled',))), gap=48, align='flex-end')))
    # ---------- inputs
    ins = grid('repeat(3, 1fr)',
               field('Event name', inp('Annual Leadership Summit 2026'), 'Shown on Home and in the window title.'),
               field('Event name (hover)', inp('Sunday service · Dec 14', st=('hover',))),
               field('Event name (focus)', inp('Sunday service', st=('focus',)), 'Press Enter to save.'),
               field('Page address', inp('https://', invalid=True), 'Enter a full web address, starting with https://.', err=True),
               field('Event name (disabled)', inp('Sunday service', st=('disabled',))),
               field('Placeholder', inp('', 'Name this event')))
    num = grid('repeat(3, 1fr)',
               field('Width', inp('1920', unit='px')), field('Height', inp('1080', unit='px', st=('focus',))),
               field('Frame rate', inp('60', unit='fps')))
    srch = grid('repeat(3, 1fr)', field('Search events', inp('', 'Search events', lead='MagnifyingGlass', kbd='⌘/')),
                field('Search (focus)', inp('leadership', lead='MagnifyingGlass', kbd='⌘/', st=('focus',))),
                field('Search (small)', inp('', 'Search decks', lead='MagnifyingGlass', size='sm')))
    S.append(section('Input', 'components/base/input/input.tsx, label.tsx, hint-text.tsx. Number with units and search with shortcut chip.', ins, '<hr class="u-divider">', num, '<hr class="u-divider">', srch))
    # ---------- select
    opts = pop(opt('HDMI display 1', '1920×1080', selected=True, ic='Monitor'), opt('HDMI display 2', '2560×1440', st=('hover',), ic='Monitor'),
               opt('Built-in display', '1920×1200', ic='Monitor'), opt('Window on this screen', None, st=('focus',), ic='Rectangle'),
               opt('Remote display', 'Not connected', st=('disabled',), ic='Television'))
    S.append(section('Select', 'components/base/select/select.tsx, popover.tsx, select-item.tsx. Open list shows hover, focus ring, selected and disabled rows.',
                     grid('repeat(4, 1fr)',
                          field('Output display', sel('HDMI display 1', ic='Monitor')),
                          field('Output display (focus)', sel('HDMI display 1', st=('focus',), ic='Monitor')),
                          field('Output display (disabled)', sel('HDMI display 1', st=('disabled',), ic='Monitor')),
                          vcol(field('Output display (open)', sel('HDMI display 1', openp=True, ic='Monitor')), opts, gap=4))))
    # ---------- dropdown
    dm = menu(mi('Rename', 'PencilSimple', 'F2', st=('focus',)), mi('Move up', 'ArrowUp', 'Alt+↑', st=('hover',)), mi('Move down', 'ArrowDown', 'Alt+↓'),
              HR, mi('Sound…', 'SpeakerHigh'), HR, sec('Display mode'), mi('Fit', 'ArrowsIn', check_=True), mi('Fill', 'ArrowsOut'), mi('Stretch', 'ArrowsHorizontal'),
              HR, mi('Remove deck…', 'Trash', danger=True), w=264)
    dm2 = menu(mi('Rename', 'PencilSimple', 'F2'), mi('Move up', 'ArrowUp', 'Alt+↑', st=('disabled',)), mi('Move down', 'ArrowDown', 'Alt+↓'), HR, mi('Sound…', 'SpeakerHigh', st=('disabled',)), w=264)
    S.append(section('Dropdown menu', 'components/base/dropdown/dropdown.tsx. Deck menu with focus and hover rows, a section header, a selected option and a destructive item.',
                     hrow(cell('Deck menu', dm), cell('Disabled items (first deck)', dm2), gap=48, align='flex-start')))
    # ---------- tabs
    tb = vcol(
        hrow(cell('Brand (default, selected Recent)', tabs('brand', [('Recent', 6), ('All', 24), 'Archive'])), cell('Hover on All', tabs('brand', ['Recent', 'All', 'Archive'], 0, {1: ('hover',)}))
             , cell('Focus', tabs('brand', ['Recent', 'All', 'Archive'], 1, {1: ('focus',)})), cell('Disabled Archive', tabs('brand', ['Recent', 'All', 'Archive'], 0, {2: ('disabled',)})), gap=36),
        hrow(cell('Segmented (button-border)', tabs('border', ['Recent', 'All', 'Archive'])), cell('Underline', '<div style="width: 320px">' + tabs('underline', ['Recent', 'All', 'Archive']) + '</div>'), gap=48, align='flex-end'), gap=24)
    S.append(section('Tabs', 'components/application/tabs/tabs.tsx. Types button-brand, button-border and underline.', tb))
    # ---------- badges
    bad = vcol(
        hrow(*[cell(c, badge(c.capitalize(), c)) for c in ['gray', 'brand', 'error', 'warning', 'success', 'blue']], gap=24, align='flex-end'),
        hrow(cell('Sizes', hrow(badge('Ready', 'success', 'sm'), badge('Ready', 'success'), badge('Ready', 'success', 'lg'), gap=10)),
             cell('Badge shape', hrow(badge('Ready', 'success', kind='rect'), badge('Modern', 'gray', kind='modern'), gap=10)),
             cell('With icon', hrow(badge('Connected', 'success', ic='CheckCircle'), badge('HOLD', 'warning', ic='Pause'), badge('Error', 'error', ic='WarningCircle'), gap=10)),
             gap=40, align='flex-end'),
        cell('Status badges (pill-color with leading icon: sm in dense rows, md in titles)', hrow(*[bd(k, 'sm') for k in ['live', 'next', 'preview', 'frozen', 'black', 'kv', 'standby', 'ready', 'loading', 'hold', 'error', 'importing']], gap=10)),
        cell('Same, md', hrow(*[bd(k, 'md') for k in ['live', 'next', 'frozen', 'standby', 'ready', 'hold', 'error']], gap=10)), gap=22)
    S.append(section('Badge', 'components/base/badges/badges.tsx. pill-color, color and modern types; status badges use BadgeWithIcon (pill-color) with Phosphor icons; there is no solid LIVE pill.', bad))
    # ---------- tooltip, toast
    tt = hrow(cell('Tooltip', '<div style="padding-bottom: 8px">' + tooltip('Take to Program') + '</div>'),
              cell('With description', '<div style="padding-bottom: 8px">' + tooltip('Freeze', 'Holds the last frame on the output until you unfreeze.') + '</div>'),
              cell('Bottom placement', '<div style="padding-top: 8px">' + tooltip('Open console · Enter', bottom=True) + '</div>'), gap=48, align='flex-end')
    S.append(section('Tooltip', 'components/base/tooltip/tooltip.tsx (bg-primary-solid, arrow).', tt))
    ts = hrow(cell('Neutral', toast('Black on air', 'The audience sees black.', 'Square', 'gray', act='Undo', key='B')),
              cell('Success', toast('Slides imported', 'Sunday service has 24 slides.', 'CheckCircle', 'success')),
              cell('Error', toast('Import failed', 'Could not open Quarterly town hall.pptx.', 'WarningCircle', 'error', act='Try again')), gap=24, align='flex-start')
    S.append(section('Toast / notification', 'Composed from featured icon, card surface, link button and tertiary icon button (Untitled notifications are PRO).', ts))
    # ---------- modal
    modal = (f'<div class="u-scrim"><div class="u-modal" role="alertdialog" aria-label="Take the show off air?">'
             f'<div style="display: flex; gap: 16px">{fi("Power", "error", "light", "lg")}<div style="display: flex; flex-direction: column; gap: 4px"><h3 class="t-lg fw6 c-primary">Take the show off air?</h3>'
             f'<span class="t-sm c-tertiary">The audience will see black until you go live again. Slides stay where they are.</span></div></div>'
             f'<div class="acts">{btn("Cancel", "secondary", "lg")}{btn("Off air", "primary-destructive", "lg", kbd="B")}</div></div></div>')
    pr = vcol(progress(30, 'Importing Sunday service.pptx'), progress(72, 'Converting slides'), progress(100, 'Done'), gap=18)
    S.append(section('Modal', 'components/application/modals/modal.tsx (overlay bg-overlay at 70%, rounded-2xl panel, shadow-xl).', grid('1.2fr 1fr', modal, '<div></div>')))
    S.append(section('Progress bar', 'components/base/progress-indicators/progress-indicators.tsx.', pr))
    # ---------- featured icons
    fis = vcol(hrow(*[cell(c, fi(ic, c)) for c, ic in [('brand', 'Broadcast'), ('gray', 'Square'), ('error', 'WarningCircle'), ('warning', 'Pause'), ('success', 'CheckCircle')]], gap=24, align='flex-end'),
               hrow(*[cell('dark ' + c, fi(ic, c, 'dark')) for c, ic in [('brand', 'Broadcast'), ('gray', 'Square'), ('error', 'Power'), ('warning', 'Pause'), ('success', 'CheckCircle')]], gap=24, align='flex-end'),
               hrow(*[cell('outline ' + c, fi(ic, c, 'outline')) for c, ic in [('brand', 'Broadcast'), ('gray', 'Square'), ('error', 'Power'), ('warning', 'Pause'), ('success', 'CheckCircle')]], gap=24, align='flex-end'),
               hrow(*[cell(s, fi('Broadcast', 'brand', 'light', s if s != 'md' else '')) for s in ['sm', 'md', 'lg', 'xl']], gap=24, align='flex-end'), gap=20)
    S.append(section('Featured icon', 'components/foundations/featured-icon/featured-icon.tsx: light, dark and outline themes (Phosphor glyphs).', fis))
    # ---------- empty state + card
    empty = (f'<div class="u-empty">{fi("Stack", "gray", "outline", "lg")}<div class="txt"><h3 class="t-md fw6 c-primary">No decks yet</h3>'
             f'<p class="t-sm c-tertiary">Import slides, a PDF or a web page. Everything you add shows up here.</p></div>'
             f'<div class="acts">{btn("Import files", "secondary", "md", ic="UploadSimple")}{btn("Add web page", "primary", "md", ic="Plus")}</div></div>')
    crd = card(f'<div style="display: flex; justify-content: space-between; align-items: flex-start"><div style="display: flex; flex-direction: column; gap: 4px"><h3 class="t-md fw6 c-primary">Sunday service · Dec 14</h3>'
               f'<span class="t-sm c-tertiary">8 decks · 1920×1080 · opened yesterday</span></div>{btn("", "tertiary", "sm", ic="DotsThree", only=True, aria="More")}</div>',
               slide('Welcome', 'Sunday service', 360, 'warm'),
               hrow(btn('Open console', 'primary', 'sm'), btn('Rename', 'secondary', 'sm'), gap=12), pad=20, gap=16, style='width: 400px')
    S.append(section('Empty state and card', 'application/empty-state/empty-state.tsx (composed without the PRO avatar rings); card = bg-primary_alt, ring-secondary_alt, shadow-xs.',
                     grid('1fr 1fr', f'<div class="u-card" style="background: var(--bc-page); box-shadow: inset 0 0 0 1px var(--color-border-secondary)">{empty}</div>', crd)))
    # ---------- Program zoom toolbar
    def mon(zl=1, hover=False):
        inner = fslide('The year ahead', 'Opening keynote', 'warm')
        if zl > 1:
            inner = f'<div style="transform: scale({zl}); transform-origin: 72% 66%; display: flex; align-items: center; justify-content: center">{inner}</div>'
        extra = minimap(zl) if zl > 1 else ''
        return (f'<div style="position: relative; container-type: size; width: 400px; height: 225px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #000; overflow: hidden; '
                f'outline: 2px solid var(--color-border-brand); outline-offset: -2px">{inner}{ztool(f"{zl}×", zl > 1, hover)}{extra}</div>')
    zs = hrow(cell('At rest: 65% opacity', mon()), cell('Hover or focus: full emphasis', mon(1, True)), cell('Zoomed 2×: pan arrows and a mini-map of the visible area', mon(2, True)), gap=24, align='flex-start')
    S.append(section('Program zoom toolbar', 'Sits on the Program preview, 8 px in from its bottom-right corner (Zoom out, level, Zoom in, Reset; pan arrows when zoomed). rgba(0,0,0,.55) with white icons, 6 px radius, no blur. The mini-map sits in the opposite corner.', zs))
    # ---------- Dock tab bar
    stub = '<div class="t-xs c-tertiary" style="height: 24px; display: flex; align-items: center; padding: 0 12px">Panel content</div>'
    tri = ['Deck settings', 'Notes', 'Audio']
    ghost = ('<div class="u-raised" style="position: absolute; left: 230px; top: 8px; z-index: 5; height: 28px; padding: 0 10px; border-radius: 6px; display: flex; align-items: center; font-size: 12px; font-weight: 600; transform: rotate(-3deg)">Notes</div>')
    menu_items = (sec('Add a panel to this group') + mi('Decks', None, None, (), False, True) + mi('Slide strip', None, None, (), False, True) + mi('Up next', None, None, (), False, True)
                  + mi('Deck settings', None, None, (), False, True) + mi('Notes') + mi('Audio', None, None, (), False, True))
    strip = 'var(--bc-page)' if dark else 'var(--color-bg-tertiary)'
    ds_ = grid('1fr 1fr 1fr',
               vcol(cell('Single tab: close and add', group(['Decks'], 0, stub, 'width: 360px')), cell('Three tabs, one active', group(tri, 0, stub, 'width: 360px')), gap=20),
               vcol(cell('Hover on an inactive tab: close appears', group(tri, 0, stub, 'width: 360px', hover=1)),
                    cell('Drag over: drop marker, bar highlighted', f'<div style="position: relative">{group(["Deck settings", "Audio"], 0, stub, "width: 360px", drag=1)}{ghost}</div>'), gap=20),
               cell('The + menu: open panels are checked', f'<div style="position: relative; height: 330px; width: 360px">{group(["Deck settings", "Audio"], 0, stub, "width: 360px", plus_open=True)}<div style="position: absolute; left: 140px; top: 40px; z-index: 5">{menu(menu_items, w=216)}</div></div>'),
               gap=24)
    S.append(section('Dock tab bar', 'One tab bar per dock group: 36 px (32 px in compact density), strip one step darker than the body, active tab = body colour + brand underline + close, + adds a panel to the group, group options at the far right.',
                     f'<div style="--bc-strip: {strip}">{ds_}</div>'))
    return '\n'.join(S)


def header(dark):
    return (f'<div style="display: flex; align-items: center; justify-content: space-between"><div style="display: flex; flex-direction: column; gap: 4px">'
            f'<h1 class="t-dsm fw6 c-primary">Components, {"dark" if dark else "light"}</h1>'
            f'<span class="t-md c-tertiary">Untitled UI React (free, MIT) on react-aria-components, brand scale set to orange. Phosphor icons.</span></div>'
            f'{badge("Untitled UI v2 · " + ("dark" if dark else "light"), "brand")}</div>')


for dark in (False, True):
    write(f'Components-{"Dark" if dark else "Light"}.dc.html', 1440, 8040, header(dark) + build(dark), dark, f'Components {"Dark" if dark else "Light"}')
