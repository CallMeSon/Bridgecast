#!/usr/bin/env python3
"""Builds out/bridgecast-spike-test.pptx by hand (stdlib only, no python-pptx).

Five 16:9 slides, nothing from a client:
  1  title + 3 click animations (fade)
  2  3 coloured boxes, each appears on click (fade)
  3  embedded video (test-video.mp4, 440 Hz tone) that starts on click
  4  2 boxes, each appears on click
  5  3 lines, each appears on click, then the end
Presses of Next from the first slide to the end of the show: 3+1 + 3+1 + 1+1 + 2+1 + 3 = 16 clicks
plus the slide changes; the harness resets to the start with Home and repeats for the
20-press delay measurement.

The XML was written from the OOXML spec and what PowerPoint itself writes for these effects.
It was NOT opened in PowerPoint here: if PowerPoint for the web refuses it, build an equivalent
deck by hand (README, "If the test deck does not open").
"""
import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)

W, H = 12192000, 6858000
NS = (
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
)
XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def box(sid, name, text, x, y, w, h, fill=None, size=3600, color="FFFFFF"):
    fill_xml = (
        f'<a:solidFill><a:srgbClr val="{fill}"/></a:solidFill>' if fill else "<a:noFill/>"
    )
    return (
        f'<p:sp><p:nvSpPr><p:cNvPr id="{sid}" name="{name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
        f'<p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm>'
        f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{fill_xml}</p:spPr>'
        f'<p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/>'
        f'<a:r><a:rPr lang="en-US" sz="{size}" b="1"><a:solidFill><a:srgbClr val="{color}"/></a:solidFill></a:rPr>'
        f"<a:t>{text}</a:t></a:r></a:p></p:txBody></p:sp>"
    )


class Ids:
    def __init__(self):
        self.n = 2

    def next(self):
        self.n += 1
        return self.n


def click_fade(ids, spid):
    a, b, c, d, e = (ids.next() for _ in range(5))
    return (
        f'<p:par><p:cTn id="{a}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>'
        f'<p:par><p:cTn id="{b}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
        f'<p:par><p:cTn id="{c}" presetID="10" presetClass="entr" presetSubtype="0" fill="hold" grpId="0" nodeType="clickEffect">'
        f'<p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
        f'<p:set><p:cBhvr><p:cTn id="{d}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>'
        f'<p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr>'
        f'<p:to><p:strVal val="visible"/></p:to></p:set>'
        f'<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="{e}" dur="500"/>'
        f'<p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl></p:cBhvr></p:animEffect>'
        f"</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>"
    )


def click_play(ids, spid):
    a, b, c, d = (ids.next() for _ in range(4))
    return (
        f'<p:par><p:cTn id="{a}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>'
        f'<p:par><p:cTn id="{b}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
        f'<p:par><p:cTn id="{c}" presetID="1" presetClass="mediacall" presetSubtype="0" fill="hold" nodeType="clickEffect">'
        f'<p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
        f'<p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn id="{d}" dur="1" fill="hold"/>'
        f'<p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl></p:cBhvr></p:cmd>'
        f"</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>"
    )


def timing(ids, clicks, extra="", bld=""):
    return (
        '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>'
        '<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>'
        + "".join(clicks)
        + "</p:childTnLst></p:cTn>"
        '<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>'
        '<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>'
        + extra
        + "</p:childTnLst></p:cTn></p:par></p:tnLst>"
        + (f"<p:bldLst>{bld}</p:bldLst>" if bld else "")
        + "</p:timing>"
    )


def slide(shapes, timing_xml=""):
    return (
        XML
        + f"<p:sld {NS}><p:cSld><p:spTree>"
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
        + "".join(shapes)
        + "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>"
        + timing_xml
        + "</p:sld>"
    )


def bg_title(sid, text):
    return box(sid, "Title", text, 600000, 300000, W - 1200000, 1000000, None, 4400, "222222")


def animated_slide(title, items):
    """Title + one box per item, each fading in on its own click."""
    ids = Ids()
    shapes = [bg_title(2, title)]
    clicks = []
    bld = ""
    y = 1600000
    for i, (text, colour) in enumerate(items):
        spid = 100 + i
        shapes.append(box(spid, f"Item {i + 1}", text, 1500000, y, W - 3000000, 1300000, colour))
        clicks.append(click_fade(ids, spid))
        bld += f'<p:bldP spid="{spid}" grpId="0" animBg="1"/>'
        y += 1550000
    return slide(shapes, timing(ids, clicks, bld=bld))


slides = []
slides.append(
    animated_slide(
        "Bridgecast spike: click animations",
        [("Click 1", "C0392B"), ("Click 2", "2471A3"), ("Click 3", "1E8449")],
    )
)
slides.append(
    animated_slide(
        "Slide 2: three more clicks", [("Alpha", "8E44AD"), ("Bravo", "D68910"), ("Charlie", "117A65")]
    )
)

# Slide 3: the video, starts on click.
ids = Ids()
VID = 50
video_pic = (
    f'<p:pic><p:nvPicPr><p:cNvPr id="{VID}" name="Video 1"><a:hlinkClick r:id="" action="ppaction://media"/></p:cNvPr>'
    '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr><a:videoFile r:link="rId2"/>'
    '<p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}">'
    '<p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="rId3"/>'
    "</p:ext></p:extLst></p:nvPr></p:nvPicPr>"
    '<p:blipFill><a:blip r:embed="rId4"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
    '<p:spPr><a:xfrm><a:off x="1996000" y="1500000"/><a:ext cx="8200000" cy="4612500"/></a:xfrm>'
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
)
video_extra = (
    '<p:video><p:cMediaNode vol="80000"><p:cTn id="900" fill="hold" display="0"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>'
    '<p:endCondLst><p:cond evt="onStopAudio" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst></p:cTn>'
    f'<p:tgtEl><p:spTgt spid="{VID}"/></p:tgtEl></p:cMediaNode></p:video>'
)
slides.append(
    slide(
        [bg_title(2, "Slide 3: video with sound (click to play)"), video_pic],
        timing(ids, [click_play(ids, VID)], extra=video_extra),
    )
)

slides.append(animated_slide("Slide 4: two clicks", [("Left", "A93226"), ("Right", "1F618D")]))
slides.append(
    animated_slide(
        "Slide 5: last slide", [("One", "28B463"), ("Two", "AF7AC5"), ("The end", "566573")]
    )
)

N = len(slides)

content_types = (
    XML
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Default Extension="mp4" ContentType="video/mp4"/>'
    '<Default Extension="png" ContentType="image/png"/>'
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>'
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>'
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
    + "".join(
        f'<Override PartName="/ppt/slides/slide{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
        for i in range(1, N + 1)
    )
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
    "</Types>"
)

root_rels = (
    XML
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    f'<Relationship Id="rId1" Type="{REL}/officeDocument" Target="ppt/presentation.xml"/>'
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
    f'<Relationship Id="rId3" Type="{REL}/extended-properties" Target="docProps/app.xml"/>'
    "</Relationships>"
)

presentation = (
    XML
    + f"<p:presentation {NS}>"
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
    "<p:sldIdLst>"
    + "".join(f'<p:sldId id="{255 + i}" r:id="rId{i + 1}"/>' for i in range(1, N + 1))
    + "</p:sldIdLst>"
    f'<p:sldSz cx="{W}" cy="{H}"/><p:notesSz cx="6858000" cy="9144000"/>'
    "</p:presentation>"
)

pres_rels = (
    XML
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    f'<Relationship Id="rId1" Type="{REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/>'
    + "".join(
        f'<Relationship Id="rId{i + 1}" Type="{REL}/slide" Target="slides/slide{i}.xml"/>'
        for i in range(1, N + 1)
    )
    + f'<Relationship Id="rId{N + 2}" Type="{REL}/theme" Target="theme/theme1.xml"/>'
    "</Relationships>"
)

master = (
    XML
    + f"<p:sldMaster {NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val=\"F4F6F7\"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>"
    '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
    "</p:spTree></p:cSld>"
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
    '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
    "</p:sldMaster>"
)
master_rels = (
    XML
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    f'<Relationship Id="rId1" Type="{REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
    f'<Relationship Id="rId2" Type="{REL}/theme" Target="../theme/theme1.xml"/>'
    "</Relationships>"
)
layout = (
    XML
    + f'<p:sldLayout {NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>'
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
    "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"
)
layout_rels = (
    XML
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    f'<Relationship Id="rId1" Type="{REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/>'
    "</Relationships>"
)


def theme():
    def scheme(name, items):
        return f'<a:{name}>' + "".join(items) + f"</a:{name}>"

    colors = "".join(
        f'<a:{n}><a:srgbClr val="{v}"/></a:{n}>'
        for n, v in [
            ("dk1", "000000"), ("lt1", "FFFFFF"), ("dk2", "44546A"), ("lt2", "E7E6E6"),
            ("accent1", "4472C4"), ("accent2", "ED7D31"), ("accent3", "A5A5A5"),
            ("accent4", "FFC000"), ("accent5", "5B9BD5"), ("accent6", "70AD47"),
            ("hlink", "0563C1"), ("folHlink", "954F72"),
        ]
    )
    fonts = (
        '<a:fontScheme name="Spike"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>'
        '<a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>'
    )
    fill3 = "".join(
        '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' for _ in range(3)
    )
    line3 = "".join(
        '<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>' for _ in range(3)
    )
    eff3 = "".join("<a:effectStyle><a:effectLst/></a:effectStyle>" for _ in range(3))
    fmt = (
        f'<a:fmtScheme name="Spike"><a:fillStyleLst>{fill3}</a:fillStyleLst>'
        f"<a:lnStyleLst>{line3}</a:lnStyleLst><a:effectStyleLst>{eff3}</a:effectStyleLst>"
        f"<a:bgFillStyleLst>{fill3}</a:bgFillStyleLst></a:fmtScheme>"
    )
    return (
        XML
        + '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Spike">'
        f'<a:themeElements><a:clrScheme name="Spike">{colors}</a:clrScheme>{fonts}{fmt}</a:themeElements></a:theme>'
    )


core = (
    XML
    + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Bridgecast spike test deck</dc:title>'
    "<dc:creator>spike</dc:creator></cp:coreProperties>"
)
app = (
    XML
    + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
    f"<Application>Bridgecast spike</Application><Slides>{N}</Slides></Properties>"
)

video_path = os.path.join(OUT, "test-video.mp4")
poster_path = os.path.join(OUT, "poster.png")
for f in (video_path, poster_path):
    if not os.path.exists(f):
        raise SystemExit(f"missing {f}: run `node make-media.js` first")

target = os.path.join(OUT, "bridgecast-spike-test.pptx")
with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", content_types)
    z.writestr("_rels/.rels", root_rels)
    z.writestr("docProps/core.xml", core)
    z.writestr("docProps/app.xml", app)
    z.writestr("ppt/presentation.xml", presentation)
    z.writestr("ppt/_rels/presentation.xml.rels", pres_rels)
    z.writestr("ppt/slideMasters/slideMaster1.xml", master)
    z.writestr("ppt/slideMasters/_rels/slideMaster1.xml.rels", master_rels)
    z.writestr("ppt/slideLayouts/slideLayout1.xml", layout)
    z.writestr("ppt/slideLayouts/_rels/slideLayout1.xml.rels", layout_rels)
    z.writestr("ppt/theme/theme1.xml", theme())
    for i, xml in enumerate(slides, 1):
        z.writestr(f"ppt/slides/slide{i}.xml", xml)
        rels = (
            XML
            + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f'<Relationship Id="rId1" Type="{REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
        )
        if i == 3:
            rels += (
                f'<Relationship Id="rId2" Type="{REL}/video" Target="../media/media1.mp4"/>'
                '<Relationship Id="rId3" Type="http://schemas.microsoft.com/office/2007/relationships/media" Target="../media/media1.mp4"/>'
                f'<Relationship Id="rId4" Type="{REL}/image" Target="../media/image1.png"/>'
            )
        rels += "</Relationships>"
        z.writestr(f"ppt/slides/_rels/slide{i}.xml.rels", rels)
    z.write(video_path, "ppt/media/media1.mp4")
    z.write(poster_path, "ppt/media/image1.png")

print("wrote", target, f"({os.path.getsize(target) // 1024} KiB, {N} slides)")
