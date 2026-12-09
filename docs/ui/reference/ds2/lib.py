"""Shared helpers for the Untitled-UI based Bridgecast canvas (ds2). Output format = ds/gen.py artboard format."""
import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / 'ds'))
from icons import icon

ROOT = pathlib.Path(__file__).parent / 'canvas' / 'project'
ROOT.mkdir(parents=True, exist_ok=True)
CSS = '/_blob/7e05feeb767b84167ecdab711c60f6ec'
FONT = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&amp;display=swap'


def page(title, w, h, body, dark=False):
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="{CSS}">
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="{FONT}">
<style>
body{{margin:0}}
</style>
</helmet>
<div class="board{' dark' if dark else ''}" style="width: {w}px; min-height: {h}px; background: var(--bc-page); padding: 48px; display: flex; flex-direction: column; gap: 32px">
{body}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{w},"height":{h}}}}}'>
class Component extends DCLogic {{
  renderVals() {{ return {{}}; }}
}}
</script>
</body>
</html>
'''


def cls(*a):
    return ' '.join(x for x in a if x)


def stc(st):
    m = {'hover': 'is-hover', 'focus': 'is-focus', 'disabled': 'is-disabled', 'selected': 'is-selected'}
    return ' '.join(m[s] for s in (st or ()) if s in m)


def I(name, size=20, weight='regular'):
    return icon(name, size, weight)


def btn(label='', color='primary', size='md', st=(), ic=None, ict=None, kbd=None, only=False, aria=None, style=''):
    c = cls('u-btn', f'u-btn--{size}', f'u-btn--{color}', 'u-btn--icon' if only else '', stc(st))
    isz = 16 if size == 'xs' else 20
    inner = (I(ic, isz) if ic else '') + (f'<span>{label}</span>' if label else '') + (I(ict, isz) if ict else '') + (f'<span class="u-keyhint">{kbd}</span>' if kbd else '')
    a = f' aria-label="{aria or ic}"' if only else ''
    d = ' disabled="disabled"' if 'disabled' in st else ''
    s = f' style="{style}"' if style else ''
    return f'<button type="button" class="{c}"{d}{a}{s}>{inner}</button>'


def badge(label, color='gray', size='md', ic=None, kind='', st=''):
    c = cls('u-badge', f'u-badge--{color}', f'u-badge--{size}' if size != 'md' else '', f'u-badge--{kind}' if kind else '')
    return f'<span class="{c}">{I(ic, 12) if ic else ""}{label}</span>'


def live_badge(label='LIVE', size='md'):
    return f'<span class="u-badge u-badge--solid{" u-badge--sm" if size == "sm" else ""}">{I("Circle", 10, "fill")}{label}</span>'


def toggle(label, on=False, st=(), hint=None, size='sm'):
    c = cls('u-toggle', 'u-toggle--md' if size == 'md' else '', 'is-on' if on else '', stc(st))
    h = f'<span class="u-toggle__hint">{hint}</span>' if hint else ''
    return (f'<div class="{c}" role="switch" aria-checked="{"true" if on else "false"}"><div class="u-toggle__track"><div class="u-toggle__knob"></div></div>'
            f'<div style="display: flex; flex-direction: column"><span class="u-toggle__label">{label}</span>{h}</div></div>')


TICK = '<svg class="tick" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M11.6666 3.5L5.24992 9.91667L2.33325 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path></svg>'
DASH = '<svg class="dash" viewBox="0 0 14 14" fill="none" aria-hidden="true" style="position: absolute"><path d="M2.91675 7H11.0834" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path></svg>'


def check(label, on=False, ind=False, st=(), hint=None, ro=False):
    c = cls('u-check', 'is-on' if on else '', 'is-ind' if ind else '', stc(st))
    h = f'<span class="u-check__hint">{hint}</span>' if hint else ''
    s = ' style="cursor: default"' if ro else ''
    return (f'<div class="{c}" role="checkbox" aria-checked="{"mixed" if ind else ("true" if on else "false")}"{s}><div class="u-check__box">{TICK}{DASH}</div>'
            f'<div style="display: flex; flex-direction: column"><span class="u-check__label">{label}</span>{h}</div></div>')


def radio(label, on=False, st=(), hint=None):
    c = cls('u-radio', 'is-on' if on else '', stc(st))
    h = f'<span class="u-radio__hint">{hint}</span>' if hint else ''
    return (f'<div class="{c}" role="radio" aria-checked="{"true" if on else "false"}"><div class="u-radio__dot"><i></i></div>'
            f'<div style="display: flex; flex-direction: column"><span class="u-radio__label">{label}</span>{h}</div></div>')


def radio_card(label, on=False, st=(), hint=None):
    c = cls('u-radio-card', 'is-on' if on else '', stc(st))
    h = f'<span class="u-radio__hint">{hint}</span>' if hint else ''
    inner = (f'<div class="{cls("u-radio", "is-on" if on else "", "is-disabled" if "disabled" in st else "", "is-focus" if "focus" in st else "")}" style="width: 100%"><div class="u-radio__dot"><i></i></div>'
             f'<div style="display: flex; flex-direction: column"><span class="u-radio__label">{label}</span>{h}</div></div>')
    return f'<div class="{c}" role="radio" aria-checked="{"true" if on else "false"}">{inner}</div>'


def slider(pct, st=(), tip=None, w=240):
    c = cls('u-slider', stc(st))
    t = f'<span class="u-slider__tip">{tip}</span>' if tip else ''
    return (f'<div class="{c}" style="width: {w}px" role="slider" aria-valuenow="{pct}" aria-valuemin="0" aria-valuemax="100"><div class="u-slider__track"></div>'
            f'<div class="u-slider__fill" style="width: {pct}%"></div><div class="u-slider__thumb" style="left: {pct}%">{t}</div></div>')


def field(label, control, hint=None, err=False, w=None):
    st = f' style="width: {w}px"' if w else ''
    l = f'<span class="u-label">{label}</span>' if label else ''
    h = f'<span class="u-hint{" err" if err else ""}">{hint}</span>' if hint else ''
    return f'<div class="u-field"{st}>{l}{control}{h}</div>'


def inp(value='', ph='', st=(), lead=None, kbd=None, unit=None, invalid=False, size='md'):
    c = cls('u-input', 'u-input--sm' if size == 'sm' else '', 'has-lead' if lead else '', 'is-invalid' if invalid else '', stc(st))
    if value:
        body = f'<div class="v">{value}</div>'
    else:
        body = f'<div class="v ph">{ph}</div>'
    return (f'<div class="{c}">' + (f'<span class="lead">{I(lead, 20)}</span>' if lead else '') + body +
            (f'<span class="unit">{unit}</span>' if unit else '') + (f'<span class="kbd">{kbd}</span>' if kbd else '') + '</div>')


def sel(value='', ph='', st=(), openp=False, ic=None):
    c = cls('u-select', 'is-open' if openp else '', stc(st))
    v = f'<span>{value}</span>' if value else f'<span class="ph">{ph}</span>'
    return f'<div class="{c}" role="combobox" aria-expanded="{"true" if openp else "false"}"><div class="v">{I(ic, 20) if ic else ""}{v}</div>{I("CaretDown", 20).replace("<svg ", "<svg class=\"chev\" ", 1)}</div>'


def opt(label, desc=None, st=(), ic=None, selected=False):
    c = cls('u-opt', stc(st), 'is-selected' if selected else '')
    d = f'<span class="d">{desc}</span>' if desc else ''
    ck = I('Check', 20).replace('<svg ', '<svg class="chk" ', 1) if selected else ''
    return f'<div class="{c}" role="option" aria-selected="{"true" if selected else "false"}">{I(ic, 20) if ic else ""}<span>{label}</span>{d}{ck}</div>'


def pop(*opts, w=None):
    s = f' style="width: {w}px"' if w else ''
    return f'<div class="u-pop"{s}><div class="grp">{"".join(opts)}</div></div>'


def mi(label, ic=None, acc=None, st=(), danger=False, check_=False):
    c = cls('u-mi', stc(st), 'is-danger' if danger else '')
    return (f'<div class="{c}" role="menuitem"><div>{I(ic, 16) if ic else ""}<span class="t">{label}</span>'
            + (f'<span class="a">{acc}</span>' if acc else '') + (I('Check', 16).replace('<svg ', '<svg class="ck" ', 1) if check_ else '') + '</div></div>')


def menu(*items, w=None):
    s = f' style="width: {w}px"' if w else ''
    return f'<div class="u-menu" role="menu"{s}>{"".join(items)}</div>'


def sec(label):
    return f'<div class="sec">{label}</div>'


HR = '<hr>'


def tabs(kind, items, sel_i=0, st=None):
    st = st or {}
    out = []
    for i, it in enumerate(items):
        n = ''
        if isinstance(it, tuple):
            it, n = it
        c = cls('u-tab', 'is-selected' if i == sel_i else '', stc(st.get(i, ())))
        nn = f'<span class="n">{n}</span>' if n != '' else ''
        out.append(f'<button type="button" class="{c}" role="tab" aria-selected="{"true" if i == sel_i else "false"}"{" disabled=\"disabled\"" if "disabled" in st.get(i, ()) else ""}>{it}{nn}</button>')
    return f'<div class="u-tabs u-tabs--{kind}" role="tablist">{"".join(out)}</div>'


def tooltip(title, desc=None, bottom=False):
    c = cls('u-tip', 'u-tip--desc' if desc else '', 'u-tip--bottom' if bottom else '')
    d = f'<span>{desc}</span>' if desc else ''
    return f'<div class="{c}" role="tooltip"><b>{title}</b>{d}</div>'


def fi(ic, color='brand', theme='light', size=''):
    c = cls('u-fi', f'u-fi--{theme}', color, f'u-fi--{size}' if size else '')
    return f'<span class="{c}">{I(ic)}</span>'


def progress(pct, label=None, w=None):
    s = f' style="width: {w}px"' if w else ''
    bar = f'<div class="u-progress" role="progressbar" aria-valuenow="{pct}" aria-valuemin="0" aria-valuemax="100"><i style="width: {pct}%"></i></div>'
    if label:
        return (f'<div style="display: flex; flex-direction: column; gap: 6px; width: {w or 320}px"><div style="display: flex; justify-content: space-between" class="t-sm fw5 c-secondary"><span>{label}</span><span>{pct}%</span></div>{bar}</div>')
    return f'<div{s} style="width: {w or 320}px">{bar}</div>'


def toast(title, text, ic='Square', color='gray', act=None, key=None, w=None):
    a = ''
    if act:
        a = f'<div class="acts">{btn(act, "link-color", "sm", kbd=None)}{("<span class=\"u-kbd\">" + key + "</span>") if key else ""}</div>'
    return (f'<div class="u-toast" role="status">{fi(ic, color, "light", "")}<div class="body"><span class="t-sm fw6 c-primary">{title}</span>'
            f'<span class="t-sm c-tertiary">{text}</span>{a}</div>{btn("", "tertiary", "xs", ic="X", only=True, aria="Dismiss")}</div>')


def card(*inner, pad=24, gap=16, style=''):
    return f'<div class="u-card" style="padding: {pad}px; display: flex; flex-direction: column; gap: {gap}px; {style}">{"".join(inner)}</div>'


def hrow(*items, gap=16, align='center', wrap=True, style=''):
    return f'<div style="display: flex; flex-wrap: {"wrap" if wrap else "nowrap"}; gap: {gap}px; align-items: {align}; {style}">{"".join(items)}</div>'


def vcol(*items, gap=12, style=''):
    return f'<div style="display: flex; flex-direction: column; gap: {gap}px; {style}">{"".join(items)}</div>'


def cap(t):
    return f'<span class="t-xs fw5 c-tertiary">{t}</span>'


def cell(caption, content, w=None):
    s = f' width: {w}px;' if w else ''
    return f'<div style="display: flex; flex-direction: column; gap: 8px; align-items: flex-start;{s}">{content}{cap(caption)}</div>'


def section(title, note, *content):
    return card(f'<div style="display: flex; flex-direction: column; gap: 2px"><h2 class="t-lg fw6 c-primary">{title}</h2><span class="t-sm c-tertiary">{note}</span></div>', *content, pad=24, gap=20)


def grid(cols, *items, gap=24):
    return f'<div style="display: grid; grid-template-columns: {cols}; gap: {gap}px; align-items: start">{"".join(items)}</div>'


def slide(title, sub=None, w=448, tone='warm', fs=None):
    h = round(w * 9 / 16)
    fs = fs or max(9, round(w * 0.055))
    bg = {'warm': 'linear-gradient(135deg, #1f1a17 0%, #3b2417 60%, #7a2e12 100%)',
          'cool': 'linear-gradient(135deg, #12171f 0%, #1b2a3d 100%)',
          'dark': 'linear-gradient(135deg, #111214 0%, #23252a 100%)',
          'green': 'linear-gradient(135deg, #10201a 0%, #1c3a2c 100%)',
          'plum': 'linear-gradient(135deg, #1c1420 0%, #3a2142 100%)'}[tone]
    subt = f'<span style="font-size: {round(fs * 0.5)}px; line-height: 1.3; color: rgba(255,255,255,.7)">{sub}</span>' if sub else ''
    t = f'<span style="font-size: {fs}px; line-height: 1.15; font-weight: 700; color: #fff; letter-spacing: -0.02em">{title}</span>' if title else ''
    return (f'<div style="width: {w}px; height: {h}px; flex: none; border-radius: {8 if w > 200 else 4}px; background: {bg}; padding: {round(w * 0.07)}px; display: flex; flex-direction: column; justify-content: flex-end; gap: {round(w * 0.015)}px; '
            f'box-shadow: inset 0 0 0 1px rgba(0,0,0,.2)">{t}{subt}</div>')


def write(name, w, h, body, dark=False, title=None):
    p = ROOT / name
    p.write_text(page(title or name.replace('.dc.html', ''), w, h, body, dark), encoding='utf-8')
    print(name, p.stat().st_size)


# ---------------------------------------------------------------- brand (resources/brand/*.svg, docs/brand/README.md)
SIGNAL = '#f26f1c'


def mark(size=24, mono=None, dot=None, label='Bridgecast', style=''):
    """Bridgecast mark: two arches in currentColor (or one colour via mono) + the dot, always #f26f1c unless mono. Never recolour, stretch or outline in product use."""
    arch = mono or 'currentColor'
    d = dot or mono or SIGNAL
    return (f'<svg width="{size}" height="{size}" viewBox="0 7 64 64" role="img" aria-label="{label}" style="flex: none; {style}"><g fill="none" stroke="{arch}" stroke-width="5" stroke-linecap="round">'
            f'<path d="M8 50a24 24 0 0 1 48 0"></path><path d="M18 50a14 14 0 0 1 28 0"></path></g><circle cx="32" cy="50" r="5" fill="{d}"></circle></svg>')


def lockup(word_px=16, color=None):
    """Horizontal lockup: mark 1.4x the wordmark size, gap = dot diameter (10 of 64 units), Inter 600, tracking -0.035em. Text colour from the context (or color)."""
    m = round(word_px * 1.4, 1)
    gap = round(m * 10 / 64, 1)
    c = f'color: {color}; ' if color else ''
    return (f'<span style="display: inline-flex; align-items: center; gap: {gap}px; {c}flex: none">{mark(m, label="")}'
            f'<span style="font-size: {word_px}px; line-height: 1; font-weight: 600; letter-spacing: -0.035em; white-space: nowrap">Bridgecast</span></span>')


def app_icon(size=40):
    """App icon: reverse mark on a dark tile with 22% corners (bridgecast-app-icon.svg)."""
    return (f'<svg width="{size}" height="{size}" viewBox="0 0 64 64" role="img" aria-label="Bridgecast" style="flex: none"><rect width="64" height="64" rx="14" fill="#0e0f12"></rect>'
            f'<g transform="translate(32 32) scale(0.66) translate(-32 -39)"><g fill="none" stroke="#ecedf2" stroke-width="5" stroke-linecap="round"><path d="M8 50a24 24 0 0 1 48 0"></path><path d="M18 50a14 14 0 0 1 28 0"></path></g>'
            f'<circle cx="32" cy="50" r="5" fill="{SIGNAL}"></circle></g></svg>')
