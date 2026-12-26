//! Pre-show inspection: collects kinds found, unsupported items (from both the DeckCraft model
//! and the raw PPTX XML), font resolution, and laid-out text lines.

use std::collections::{BTreeMap, BTreeSet};

use deckcraft_fonts::FontDb;
use deckcraft_model::{Presentation, Shape, ShapeKind, Slide, resolve};
use deckcraft_text::{NoFields, Opts};
use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct UnsupportedItem {
    /// 1-based slide number (0 for deck-level warnings).
    pub slide: usize,
    pub kind: String,
    pub detail: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct FontUsage {
    pub requested: String,
    pub installed: bool,
    pub embedded: bool,
    pub resolved_family: String,
    pub resolved_style: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct SlideSummary {
    pub slide: usize,
    pub hidden: bool,
    pub steps: usize,
    pub transition: Option<String>,
    pub kinds: BTreeMap<String, usize>,
    pub animations: Vec<String>,
    pub media_codecs: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct DeckReport {
    pub slide_count: usize,
    pub width_pt: u32,
    pub height_pt: u32,
    pub kinds_found: BTreeMap<String, usize>,
    pub slides: Vec<SlideSummary>,
    pub fonts: Vec<FontUsage>,
    pub unsupported: Vec<UnsupportedItem>,
    pub lost_slides: Vec<String>,
    pub import_warnings: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct TextBlockLines {
    pub shape_id: u32,
    pub shape_name: String,
    pub line_count: usize,
    pub lines: Vec<String>,
    pub resolved_families: Vec<String>,
}

pub fn find_unsupported(
    pres: &Presentation,
    raw_bytes: &[u8],
    lost_slides: &[String],
    import_warnings: &[String],
) -> Vec<UnsupportedItem> {
    let mut out = Vec::new();

    for lost in lost_slides {
        out.push(UnsupportedItem {
            slide: 0,
            kind: "lost_slide".into(),
            detail: lost.clone(),
        });
    }
    for warn in import_warnings {
        out.push(UnsupportedItem {
            slide: 0,
            kind: "import_warning".into(),
            detail: warn.clone(),
        });
    }

    // 1. Model-level scan.
    let mut model3d_slides = BTreeSet::new();
    for (idx, slide) in pres.slides.iter().enumerate() {
        let slide_num = idx + 1;
        deckcraft_model::walk(&slide.shapes, &mut |shape, _| {
            match &shape.kind {
                ShapeKind::Model3d { poster, .. } => {
                    model3d_slides.insert(slide_num);
                    let fallback = if poster.is_some() {
                        "shows fallback picture only"
                    } else {
                        "no fallback picture"
                    };
                    out.push(UnsupportedItem {
                        slide: slide_num,
                        kind: "model3d".into(),
                        detail: format!("3D model '{}' ({fallback})", shape.name),
                    });
                }
                ShapeKind::Opaque { label, preview, .. } => {
                    let fallback = if preview.is_some() { "preview picture only" } else { "not drawn" };
                    out.push(UnsupportedItem {
                        slide: slide_num,
                        kind: "opaque_object".into(),
                        detail: format!("unmodeled object '{}' ({label}, {fallback})", shape.name),
                    });
                }
                ShapeKind::Media(clip) => {
                    if let Some(item) = pres.media(clip.media) {
                        if let Some(link) = &item.link {
                            out.push(UnsupportedItem {
                                slide: slide_num,
                                kind: "external_media".into(),
                                detail: format!("linked media not embedded ({link})"),
                            });
                        } else if !item.data.is_empty() {
                            let container = deckcraft_media::Container::sniff(&item.data);
                            if matches!(
                                container,
                                deckcraft_media::Container::Asf | deckcraft_media::Container::Unknown
                            ) {
                                out.push(UnsupportedItem {
                                    slide: slide_num,
                                    kind: "unsupported_media".into(),
                                    detail: format!(
                                        "media '{}' has unsupported container {}",
                                        item.name,
                                        container.name()
                                    ),
                                });
                            }
                        }
                    }
                }
                _ => {}
            }
        });
    }

    // 2. Raw PPTX XML scan for elements craft-pptx silently degrades into mc:Fallback
    //    (notably PowerPoint's am3d:model3d inside p:graphicFrame and a3danim:embedAnim).
    scan_raw_pptx_xml(raw_bytes, &model3d_slides, &mut out);

    // 3. Missing fonts check.
    for font in collect_font_usage(pres) {
        if !font.installed && !font.embedded {
            out.push(UnsupportedItem {
                slide: 0,
                kind: "missing_font".into(),
                detail: format!(
                    "'{}' is not installed or embedded (substitutes '{}')",
                    font.requested, font.resolved_family
                ),
            });
        }
    }

    out
}

fn scan_raw_pptx_xml(
    bytes: &[u8],
    already_reported_3d: &BTreeSet<usize>,
    out: &mut Vec<UnsupportedItem>,
) {
    let limits = craft_opc::Limits::new(20_000, 128 << 20, 512 << 20);
    let Ok(mut pkg) = craft_opc::LazyPackage::open(bytes, &limits) else {
        return;
    };
    let root_rels = pkg.rels("").unwrap_or_default();
    let pres_path = root_rels
        .first("officeDocument")
        .map(|r| r.target.clone())
        .unwrap_or_else(|| "ppt/presentation.xml".into());
    let Ok(Some(pres_bytes)) = pkg.read_limited(&pres_path, 16 << 20) else {
        return;
    };
    let Ok(pres_doc) = deckcraft_pptx::parse_xml(&pres_bytes) else {
        return;
    };
    let pres_rels = pkg.rels(&pres_path).unwrap_or_default();
    let Some(list) = pres_doc.root.child("sldIdLst") else {
        return;
    };

    for (idx, sld_id) in list.children_named("sldId").enumerate() {
        let slide_num = idx + 1;
        let Some(rid) = sld_id.attr("r:id").or_else(|| sld_id.attr("id")) else { continue };
        let Some(target) = pres_rels.target(rid).map(str::to_string) else { continue };
        let Ok(Some(slide_bytes)) = pkg.read_limited(&target, 16 << 20) else { continue };
        let Ok(slide_doc) = deckcraft_pptx::parse_xml(&slide_bytes) else { continue };

        let root = &slide_doc.root;
        let has_am3d = !already_reported_3d.contains(&slide_num) && has_tag_recursive(root, "model3d", 0);
        if has_am3d {
            let has_fallback = has_tag_recursive(root, "Fallback", 0);
            let note = if has_fallback {
                "PowerPoint am3d:model3d fell back to static raster image"
            } else {
                "PowerPoint am3d:model3d has no fallback image"
            };
            out.push(UnsupportedItem {
                slide: slide_num,
                kind: "model3d".into(),
                detail: note.into(),
            });
        }
        if has_tag_recursive(root, "embedAnim", 0) {
            out.push(UnsupportedItem {
                slide: slide_num,
                kind: "model3d_animation".into(),
                detail: "3D embedded animation (a3danim:embedAnim) is not supported".into(),
            });
        }
    }
}

fn has_tag_recursive(el: &deckcraft_pptx::XmlEl, local_name: &str, depth: usize) -> bool {
    if depth > 64 {
        return false;
    }
    if el.local() == local_name {
        return true;
    }
    el.elements().any(|child| has_tag_recursive(child, local_name, depth + 1))
}

pub fn build_report(
    pres: &Presentation,
    unsupported: &[UnsupportedItem],
    lost_slides: &[String],
    import_warnings: &[String],
) -> DeckReport {
    let mut kinds_found: BTreeMap<String, usize> = BTreeMap::new();
    let mut slides = Vec::with_capacity(pres.slides.len());

    for (idx, slide) in pres.slides.iter().enumerate() {
        let mut slide_kinds: BTreeMap<String, usize> = BTreeMap::new();
        let mut media_codecs = Vec::new();
        deckcraft_model::walk(&slide.shapes, &mut |shape, _| {
            let kind = shape.kind_name().to_string();
            *slide_kinds.entry(kind.clone()).or_insert(0) += 1;
            *kinds_found.entry(kind).or_insert(0) += 1;
            if let ShapeKind::Media(clip) = &shape.kind
                && let Some(item) = pres.media(clip.media)
                && let Ok(info) = deckcraft_media::probe(&item.data)
            {
                let mut desc = format!("{} ({:.2}s)", info.container, info.duration());
                if let Some(v) = &info.video {
                    desc.push_str(&format!(" video={} {}x{}", v.codec, v.width, v.height));
                }
                if let Some(a) = &info.audio {
                    desc.push_str(&format!(
                        " audio={} {}Hz {}ch",
                        a.codec, a.sample_rate, a.channels
                    ));
                }
                media_codecs.push(desc);
            }
        });

        let tl = crate::build_timeline(pres, idx);
        let animations = slide
            .animations
            .iter()
            .map(|a| {
                let trig = a
                    .trigger
                    .map(|t| format!(" trigger=shape:{}", t.0))
                    .unwrap_or_default();
                format!(
                    "{:?}:{} start={:?} shape={}{}",
                    a.class, a.effect, a.start, a.shape.0, trig
                )
            })
            .collect();

        slides.push(SlideSummary {
            slide: idx + 1,
            hidden: slide.hidden,
            steps: tl.steps(),
            transition: slide.transition.as_ref().map(|t| t.kind.clone()),
            kinds: slide_kinds,
            animations,
            media_codecs,
        });
    }

    DeckReport {
        slide_count: pres.slides.len(),
        width_pt: pres.slide_size.width.round() as u32,
        height_pt: pres.slide_size.height.round() as u32,
        kinds_found,
        slides,
        fonts: collect_font_usage(pres),
        unsupported: unsupported.to_vec(),
        lost_slides: lost_slides.to_vec(),
        import_warnings: import_warnings.to_vec(),
    }
}

fn collect_font_usage(pres: &Presentation) -> Vec<FontUsage> {
    let mut families = BTreeSet::new();
    for master in &pres.masters {
        push_font(&mut families, &master.theme.fonts.major.latin);
        push_font(&mut families, &master.theme.fonts.minor.latin);
        collect_shapes_fonts(&master.shapes, &mut families);
        for layout in &master.layouts {
            collect_shapes_fonts(&layout.shapes, &mut families);
        }
    }
    for slide in &pres.slides {
        collect_shapes_fonts(&slide.shapes, &mut families);
    }

    let embedded_set: BTreeSet<String> = pres
        .embedded_fonts
        .iter()
        .map(|f| f.typeface.to_ascii_lowercase())
        .collect();
    let db = FontDb::global();

    families
        .into_iter()
        .map(|requested| {
            let embedded = embedded_set.contains(&requested.to_ascii_lowercase());
            let installed = db.has_family(&requested);
            let face = db.document_face(&requested, "Regular");
            FontUsage {
                requested,
                installed,
                embedded,
                resolved_family: face.family.clone(),
                resolved_style: face.style.clone(),
            }
        })
        .collect()
}

fn push_font(set: &mut BTreeSet<String>, name: &str) {
    let trimmed = name.trim();
    if !trimmed.is_empty() && !trimmed.starts_with('+') {
        set.insert(trimmed.to_string());
    }
}

fn collect_shapes_fonts(shapes: &[Shape], out: &mut BTreeSet<String>) {
    deckcraft_model::walk(shapes, &mut |s, _| {
        if let Some(body) = &s.text {
            for p in &body.paragraphs {
                if let Some(f) = &p.def_props.font {
                    push_font(out, f);
                }
                for r in &p.runs {
                    if let Some(f) = &r.props.font {
                        push_font(out, f);
                    }
                }
            }
        }
    });
}

pub fn replace_font_family(pres: &mut Presentation, from: &str, to: &str) {
    let matches = |f: &str| f.eq_ignore_ascii_case(from);
    for master in &mut pres.masters {
        let m = std::sync::Arc::make_mut(master);
        if matches(&m.theme.fonts.major.latin) {
            m.theme.fonts.major.latin = to.to_string();
        }
        if matches(&m.theme.fonts.minor.latin) {
            m.theme.fonts.minor.latin = to.to_string();
        }
        replace_shapes_fonts(&mut m.shapes, from, to);
        for layout in &mut m.layouts {
            replace_shapes_fonts(&mut layout.shapes, from, to);
        }
    }
    for slide in &mut pres.slides {
        let s = std::sync::Arc::make_mut(slide);
        replace_shapes_fonts(&mut s.shapes, from, to);
    }
}

fn replace_shapes_fonts(shapes: &mut [Shape], from: &str, to: &str) {
    for s in shapes.iter_mut() {
        if let Some(body) = &mut s.text {
            for p in &mut body.paragraphs {
                if p.def_props.font.as_deref().is_some_and(|f| f.eq_ignore_ascii_case(from)) {
                    p.def_props.font = Some(to.to_string());
                }
                for r in &mut p.runs {
                    if r.props.font.as_deref().is_some_and(|f| f.eq_ignore_ascii_case(from)) {
                        r.props.font = Some(to.to_string());
                    }
                }
            }
        }
        if let ShapeKind::Group { children, .. } = &mut s.kind {
            replace_shapes_fonts(children, from, to);
        }
    }
}

pub fn slide_text_lines(pres: &Presentation, slide_idx: usize) -> Vec<TextBlockLines> {
    let Some(slide) = pres.slides.get(slide_idx) else {
        return Vec::new();
    };
    let Some(rctx) = resolve::Ctx::for_slide(pres, slide) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    collect_text_lines(&rctx, slide, &slide.shapes, &mut out);
    out
}

fn collect_text_lines(
    rctx: &resolve::Ctx,
    _slide: &Slide,
    shapes: &[Shape],
    out: &mut Vec<TextBlockLines>,
) {
    deckcraft_model::walk(shapes, &mut |s, _| {
        let Some(body) = &s.text else { return };
        if body.is_empty() {
            return;
        }
        let xf = resolve::xfrm(rctx, s);
        let rect = deckcraft_model::Rect::new(0.0, 0.0, xf.w.max(1.0), xf.h.max(1.0));
        let layout = deckcraft_text::layout(
            rctx,
            s,
            body,
            &Opts {
                rect,
                fields: &NoFields,
                prompt_color: None,
                no_shrink: false,
            },
        );
        let mut lines = Vec::with_capacity(layout.lines.len());
        for li in &layout.lines {
            let text = body
                .paragraphs
                .get(li.para)
                .map(|p| {
                    let chars: Vec<char> = p.text().chars().collect();
                    let a = li.start.min(chars.len());
                    let b = li.end.min(chars.len());
                    chars[a..b].iter().collect::<String>()
                })
                .unwrap_or_default();
            lines.push(text);
        }
        let mut resolved_families = BTreeSet::new();
        for run in &layout.runs {
            resolved_families.insert(run.face.family.clone());
        }
        out.push(TextBlockLines {
            shape_id: s.id.0,
            shape_name: s.name.clone(),
            line_count: lines.len(),
            lines,
            resolved_families: resolved_families.into_iter().collect(),
        });
    });
}
