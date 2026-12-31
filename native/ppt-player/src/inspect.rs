//! Pre-show inspection: unsupported items (from both the DeckCraft model and raw PPTX XML),
//! 3D fallback animation stripping, and deck summary reporting.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use deckcraft_fonts::FontDb;
use std::path::Path;
use std::sync::{Arc, Mutex};
use deckcraft_model::{AnimClass, Presentation, Shape, ShapeKind};
use serde::Serialize;

use crate::aptos;
use crate::model3d::{GpuInfo, Model3dHost};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct UnsupportedItem {
    /// 1-based slide number (0 for deck-level warnings).
    pub slide: usize,
    pub kind: String,
    pub detail: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct OperatorNotice {
    /// 1-based slide number, or `0` for notices about the whole deck.
    pub slide: usize,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct FontUsage {
    pub requested: String,
    pub installed: bool,
    pub embedded: bool,
    /// Not installed: its file came from the font folder.
    pub from_font_folder: bool,
    pub resolved_family: String,
    pub resolved_style: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct SlideSummary {
    pub slide: usize,
    pub hidden: bool,
    /// Number of manual click steps (auto-start animations excluded).
    pub steps: usize,
    pub transition: Option<String>,
    pub has_3d: bool,
    pub kinds: BTreeMap<String, usize>,
    pub animations: Vec<String>,
    pub media_codecs: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct DeckReport {
    pub slide_count: usize,
    pub width_pt: u32,
    pub height_pt: u32,
    pub gpu: Option<GpuInfo>,
    pub kinds_found: BTreeMap<String, usize>,
    pub slides: Vec<SlideSummary>,
    pub fonts: Vec<FontUsage>,
    pub unsupported: Vec<UnsupportedItem>,
    pub lost_slides: Vec<String>,
    pub import_warnings: Vec<String>,
}

#[derive(Default)]
pub struct RawPptxScan {
    /// 0-based slide index -> shape IDs that came from an `am3d:model3d` fallback or `embedAnim`.
    pub model3d_shape_ids: HashMap<usize, HashSet<u32>>,
    /// Raw XML unsupported notices: (1-based slide, kind, detail).
    pub xml_unsupported: Vec<UnsupportedItem>,
    /// (0-based slide, shape ID, is an exit, subtype) of each Split written with its filter alone.
    pub split_subtypes: Vec<(usize, u32, bool, u32)>,
}

/// Calls `visit` with every slide's parsed XML, in show order, together with the package and the
/// slide's part name. A package or slide that cannot be read is skipped; the importer reports it.
pub(crate) fn visit_slides(
    bytes: &[u8],
    mut visit: impl FnMut(usize, &mut craft_opc::LazyPackage<'_>, &str, &deckcraft_pptx::XmlEl),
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
        let Some(rid) = sld_id.attr("r:id").or_else(|| sld_id.attr("id")) else { continue };
        let Some(target) = pres_rels.target(rid).map(str::to_string) else { continue };
        let Ok(Some(slide_bytes)) = pkg.read_limited(&target, 16 << 20) else { continue };
        let Ok(slide_doc) = deckcraft_pptx::parse_xml(&slide_bytes) else { continue };
        visit(idx, &mut pkg, &target, &slide_doc.root);
    }
}

pub fn scan_raw_pptx(bytes: &[u8]) -> RawPptxScan {
    let mut scan = RawPptxScan::default();
    visit_slides(bytes, |idx, _, _, root| {
        let slide_num = idx + 1;
        let mut shape_ids = HashSet::new();
        collect_am3d_shape_ids(root, &mut shape_ids, 0);
        collect_embedded_anim_targets(root, &mut shape_ids, 0);
        collect_splits(root, idx, &mut scan.split_subtypes, 0);

        if has_tag_recursive(root, "model3d", 0) {
            let has_fallback = has_tag_recursive(root, "Fallback", 0);
            let note = if has_fallback {
                "PowerPoint am3d:model3d fell back to static raster image"
            } else {
                "PowerPoint am3d:model3d has no fallback image"
            };
            scan.xml_unsupported.push(UnsupportedItem {
                slide: slide_num,
                kind: "model3d".into(),
                detail: note.into(),
            });
        }
        if has_tag_recursive(root, "embedAnim", 0) {
            scan.xml_unsupported.push(UnsupportedItem {
                slide: slide_num,
                kind: "model3d_animation".into(),
                detail: "3D embedded animation (a3danim:embedAnim) is not supported".into(),
            });
        }
        if !shape_ids.is_empty() {
            scan.model3d_shape_ids.insert(idx, shape_ids);
        }
    });
    scan
}

fn collect_splits(el: &deckcraft_pptx::XmlEl, slide: usize, out: &mut Vec<(usize, u32, bool, u32)>, depth: usize) {
    if depth > 64 {
        return;
    }
    if el.attr("presetID") == Some("16") && el.attr("presetSubtype").is_none() {
        let filter = first(el, "animEffect", 0).and_then(|e| e.attr("filter"));
        let subtype = match filter {
            Some("barn(inVertical)") => Some(21),
            Some("barn(inHorizontal)") => Some(26),
            Some("barn(outVertical)") => Some(37),
            Some("barn(outHorizontal)") => Some(42),
            _ => None,
        };
        let shape = first(el, "spTgt", 0).and_then(|e| e.attr("spid")).and_then(|s| s.parse().ok());
        if let (Some(shape), Some(subtype)) = (shape, subtype) {
            out.push((slide, shape, el.attr("presetClass") == Some("exit"), subtype));
        }
    }
    for child in el.elements() {
        collect_splits(child, slide, out, depth + 1);
    }
}

/// The first element of that name in `el`, itself included.
fn first<'a>(el: &'a deckcraft_pptx::XmlEl, local_name: &str, depth: usize) -> Option<&'a deckcraft_pptx::XmlEl> {
    if el.local() == local_name {
        return Some(el);
    }
    if depth > 64 {
        return None;
    }
    el.elements().find_map(|child| first(child, local_name, depth + 1))
}

/// Gives each Split that had no `presetSubtype` the one its filter means; craft-pptx reads it as 0.
pub(crate) fn number_splits(pres: &mut Presentation, scan: &RawPptxScan) {
    for &(slide, shape, exit, subtype) in &scan.split_subtypes {
        let Some(slide) = pres.slides.get_mut(slide) else { continue };
        for a in &mut Arc::make_mut(slide).animations {
            if a.shape.0 == shape && a.preset_id == Some(16) && (a.class == AnimClass::Exit) == exit {
                a.preset_subtype = Some(subtype);
            }
        }
    }
}

/// Removes bogus 2D fallback animations (such as `Emphasis:pulse` from `presetID="100"`) that
/// `craft-pptx` attaches to the static fallback picture of a 3D model, so the still picture stays
/// still until real 3D playback is added.
pub fn strip_model3d_fallback_animations(pres: &mut Presentation, scan: &RawPptxScan) {
    for (idx, slide_arc) in pres.slides.iter_mut().enumerate() {
        let mut ids = scan.model3d_shape_ids.get(&idx).cloned().unwrap_or_default();
        deckcraft_model::walk(&slide_arc.shapes, &mut |s, _| {
            if matches!(s.kind, ShapeKind::Model3d { .. }) {
                ids.insert(s.id.0);
            }
        });
        if ids.is_empty() {
            continue;
        }
        let has_bogus = slide_arc
            .animations
            .iter()
            .any(|a| ids.contains(&a.shape.0) && (a.preset_id == Some(100) || a.effect == "pulse"));
        if has_bogus {
            let slide = std::sync::Arc::make_mut(slide_arc);
            slide
                .animations
                .retain(|a| !(ids.contains(&a.shape.0) && (a.preset_id == Some(100) || a.effect == "pulse")));
        }
    }
}

pub fn find_unsupported(
    pres: &Presentation,
    scan: &RawPptxScan,
    fonts: &[FontUsage],
    models: &Model3dHost,
    model_issues: &[UnsupportedItem],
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

    let mut reported_model_slides = BTreeSet::new();
    for issue in model_issues {
        reported_model_slides.insert(issue.slide);
        out.push(issue.clone());
    }

    let mut handled_3d_slides = BTreeSet::new();
    for (idx, ids) in &scan.model3d_shape_ids {
        if ids.iter().any(|&id| models.has_model(*idx, deckcraft_model::ShapeId(id))) {
            handled_3d_slides.insert(*idx + 1);
        }
    }

    let mut model3d_slides = BTreeSet::new();
    for (idx, slide) in pres.slides.iter().enumerate() {
        let slide_num = idx + 1;
        for a in &slide.animations {
            if let Some(effect) = crate::cover::not_drawn(a) {
                let shape = slide.shape(a.shape).map_or("", |s| s.name.as_str());
                out.push(UnsupportedItem {
                    slide: slide_num,
                    kind: "entrance_as_fade".into(),
                    detail: format!("{effect} on '{shape}' is played as a simple fade"),
                });
            }
        }
        deckcraft_model::walk(&slide.shapes, &mut |shape, _| {
            match &shape.kind {
                ShapeKind::Model3d { poster, .. } => {
                    if models.has_model(idx, shape.id) || reported_model_slides.contains(&slide_num) {
                        return;
                    }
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
                            // Opus is decoded whole and cut off after about 12 minutes.
                            if deckcraft_media::probe(&item.data).is_ok_and(|i| {
                                i.duration() > 700.0
                                    && i.audio.as_ref().is_some_and(|a| a.codec.to_ascii_lowercase().contains("opus"))
                            }) {
                                out.push(UnsupportedItem {
                                    slide: slide_num,
                                    kind: "long_sound".into(),
                                    detail: format!(
                                        "'{}' goes silent after about 12 minutes",
                                        item.name
                                    ),
                                });
                            }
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

    for item in &scan.xml_unsupported {
        if (item.kind == "model3d" || item.kind == "model3d_animation")
            && (handled_3d_slides.contains(&item.slide)
                || reported_model_slides.contains(&item.slide)
                || model3d_slides.contains(&item.slide))
        {
            continue;
        }
        out.push(item.clone());
    }

    for (idx, slide) in pres.slides.iter().enumerate() {
        if let Some(t) = &slide.transition
            && !matches!(t.kind.as_str(), "" | "none")
            && t.kind != "morph"
            && !deckcraft_model::anim::TRANSITIONS.iter().any(|x| x.0 == t.kind)
        {
            out.push(UnsupportedItem {
                slide: idx + 1,
                kind: "transition".into(),
                detail: format!("'{}' plays as a fade", t.kind),
            });
        }
    }

    // What a Morph draws unlike PowerPoint, only on the slides that have it.
    for (idx, pair) in pres.slides.windows(2).enumerate() {
        if pair[1].transition.as_ref().is_none_or(|t| t.kind != "morph") {
            continue;
        }
        let mut differs = BTreeSet::new();
        for slide in pair {
            deckcraft_model::walk(&slide.shapes, &mut |shape, _| {
                differs.extend(match &shape.kind {
                    ShapeKind::Media(clip) if clip.video => Some("a video holds its still picture until the Morph ends"),
                    ShapeKind::Model3d { .. } => Some("a 3D model holds its still picture until the Morph ends"),
                    ShapeKind::Chart(_) => Some("a chart is drawn again at each size"),
                    ShapeKind::Table(_) => Some("a table is drawn again at each size"),
                    _ => None,
                });
            });
        }
        out.extend(differs.into_iter().map(|detail| UnsupportedItem {
            slide: idx + 2,
            kind: "morph".into(),
            detail: detail.into(),
        }));
    }

    for font in fonts {
        // Aptos Narrow, Mono and Serif have no stand-in of their own.
        let unmatched = font.requested.to_ascii_lowercase().starts_with("aptos ")
            && font.resolved_family != aptos::STAND_IN;
        if !font.installed && !font.embedded && !font.from_font_folder {
            out.push(UnsupportedItem {
                slide: 0,
                kind: "missing_font".into(),
                detail: format!(
                    "'{}' is not installed or embedded{} (substitutes '{}')",
                    font.requested,
                    if unmatched { ", not matched" } else { "" },
                    font.resolved_family
                ),
            });
        }
    }

    out
}

pub fn build_report(
    pres: &Presentation,
    fonts: &[FontUsage],
    models: &Model3dHost,
    unsupported: &[UnsupportedItem],
    lost_slides: &[String],
    import_warnings: &[String],
) -> DeckReport {
    let mut kinds_found: BTreeMap<String, usize> = BTreeMap::new();
    let mut slides = Vec::with_capacity(pres.slides.len());

    for (idx, slide) in pres.slides.iter().enumerate() {
        let mut slide_kinds: BTreeMap<String, usize> = BTreeMap::new();
        let mut media_codecs = Vec::new();
        let mut has_3d = false;
        deckcraft_model::walk(&slide.shapes, &mut |shape, _| {
            if models.has_model(idx, shape.id) {
                has_3d = true;
            }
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
        let click_steps = tl.steps().saturating_sub(usize::from(tl.step_is_auto(0)));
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
            steps: click_steps,
            transition: slide.transition.as_ref().map(|t| t.kind.clone()),
            has_3d,
            kinds: slide_kinds,
            animations,
            media_codecs,
        });
    }

    DeckReport {
        slide_count: pres.slides.len(),
        width_pt: pres.slide_size.width.round() as u32,
        height_pt: pres.slide_size.height.round() as u32,
        gpu: models.gpu_info().cloned(),
        kinds_found,
        slides,
        fonts: fonts.to_vec(),
        unsupported: unsupported.to_vec(),
        lost_slides: lost_slides.to_vec(),
        import_warnings: import_warnings.to_vec(),
    }
}

fn collect_am3d_shape_ids(el: &deckcraft_pptx::XmlEl, out: &mut HashSet<u32>, depth: usize) {
    if depth > 64 {
        return;
    }
    if el.local() == "AlternateContent" && has_tag_recursive(el, "model3d", 0) {
        collect_cnvpr_ids(el, out, 0);
        return;
    }
    for child in el.elements() {
        collect_am3d_shape_ids(child, out, depth + 1);
    }
}

fn collect_cnvpr_ids(el: &deckcraft_pptx::XmlEl, out: &mut HashSet<u32>, depth: usize) {
    if depth > 32 {
        return;
    }
    if el.local() == "cNvPr"
        && let Some(id) = el.attr("id").and_then(|s| s.parse::<u32>().ok())
    {
        out.insert(id);
    }
    for child in el.elements() {
        collect_cnvpr_ids(child, out, depth + 1);
    }
}

/// Finds `spTgt/@spid` targeted by a 3D embedded animation (`<p:attrName>embedded*</p:attrName>`).
fn collect_embedded_anim_targets(el: &deckcraft_pptx::XmlEl, out: &mut HashSet<u32>, depth: usize) {
    if depth > 64 {
        return;
    }
    if el.local() == "cBhvr" && has_embedded_attr_name(el, 0) {
        collect_sptgt_ids(el, out, 0);
        return;
    }
    for child in el.elements() {
        collect_embedded_anim_targets(child, out, depth + 1);
    }
}

fn has_embedded_attr_name(el: &deckcraft_pptx::XmlEl, depth: usize) -> bool {
    if depth > 16 {
        return false;
    }
    if el.local() == "attrName" {
        return el.to_xml().contains("embedded");
    }
    el.elements().any(|c| has_embedded_attr_name(c, depth + 1))
}

fn collect_sptgt_ids(el: &deckcraft_pptx::XmlEl, out: &mut HashSet<u32>, depth: usize) {
    if depth > 16 {
        return;
    }
    if el.local() == "spTgt"
        && let Some(id) = el.attr("spid").and_then(|s| s.parse::<u32>().ok())
    {
        out.insert(id);
    }
    for child in el.elements() {
        collect_sptgt_ids(child, out, depth + 1);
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

/// Families that only a font folder provides. Fonts, once loaded, serve the whole process.
static FROM_FOLDER: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

/// Loads the font files under `dir` into the font database that embedded fonts go into.
pub(crate) fn load_font_dir(pres: &Presentation, dir: &Path) -> std::io::Result<()> {
    let db = FontDb::global();
    let missing: Vec<String> = font_families(pres).into_iter().filter(|f| !db.has_family(f)).collect();
    let mut folders = vec![(dir.to_path_buf(), 0)];
    while let Some((folder, depth)) = folders.pop() {
        for entry in std::fs::read_dir(folder)? {
            let path = entry?.path();
            let is_font = path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
                ["ttf", "otf", "ttc"].iter().any(|k| e.eq_ignore_ascii_case(k))
            });
            if path.is_dir() && depth < 4 {
                folders.push((path, depth + 1));
            } else if is_font {
                db.add_font(std::fs::read(path)?);
            }
        }
    }
    let mut from_folder = FROM_FOLDER.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    from_folder.extend(missing.into_iter().filter(|f| db.has_family(f)));
    Ok(())
}

fn font_families(pres: &Presentation) -> BTreeSet<String> {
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

    families
}

/// Puts Carlito where an Aptos font is missing, after embedded and folder fonts are loaded, and
/// returns the fonts the file asks for.
pub(crate) fn stand_in_for_aptos(pres: &mut Presentation) -> Vec<FontUsage> {
    let db = FontDb::global();
    let mut families = font_families(pres);
    // A build without the stand-in fonts keeps DeckCraft's own list.
    let renamed = if db.has_family(aptos::STAND_IN) {
        aptos::rename(pres, &|name| db.has_family(name))
    } else {
        BTreeSet::new()
    };
    families.extend(renamed.iter().cloned());
    let from_folder = FROM_FOLDER.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let embedded_set: BTreeSet<String> = pres
        .embedded_fonts
        .iter()
        .map(|f| f.typeface.to_ascii_lowercase())
        .collect();

    families
        .into_iter()
        .map(|requested| {
            let embedded = embedded_set.contains(&requested.to_ascii_lowercase());
            let from_font_folder = from_folder.contains(&requested);
            let installed = !from_font_folder && db.has_family(&requested);
            let drawn = if renamed.contains(&requested) { aptos::STAND_IN } else { &requested };
            let face = db.document_face(drawn, "Regular");
            FontUsage {
                requested,
                installed,
                embedded,
                from_font_folder,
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

fn first_quoted(s: &str) -> Option<&str> {
    let start = s.find('\'')? + 1;
    let end = start + s[start..].find('\'')?;
    Some(&s[start..end])
}

fn humanize_name(raw: &str) -> String {
    let mut out = String::new();
    for (i, ch) in raw.chars().enumerate() {
        if ch == '_' || ch == '-' {
            if !out.ends_with(' ') {
                out.push(' ');
            }
            continue;
        }
        if i == 0 {
            for u in ch.to_uppercase() {
                out.push(u);
            }
        } else if ch.is_uppercase() && !out.ends_with(' ') {
            out.push(' ');
            out.push(ch);
        } else {
            out.push(ch);
        }
    }
    out.trim().to_string()
}

fn notice_for(item: &UnsupportedItem) -> Option<String> {
    let d = item.detail.as_str();
    let text = match item.kind.as_str() {
        "missing_font" => {
            let req = first_quoted(d);
            let sub = d
                .split("substitutes '")
                .nth(1)
                .and_then(|rest| rest.split('\'').next());
            match (req, sub) {
                (Some(r), Some(s)) if !r.is_empty() && !s.is_empty() && !r.eq_ignore_ascii_case(s) => {
                    format!("The font {r} is missing. {s} is used instead.")
                }
                (Some(r), _) if !r.is_empty() => {
                    format!("The font {r} is missing. A stand-in font is used.")
                }
                _ => "A font is missing. A stand-in font is used.".to_string(),
            }
        }
        "entrance_as_fade" => {
            let effect = d.split(" on '").next().unwrap_or("").trim();
            if effect.is_empty() {
                "An entrance animation plays as a simple fade.".to_string()
            } else {
                format!("The entrance {effect} plays as a simple fade.")
            }
        }
        "transition" => {
            if d.contains("Morph") {
                "Morph transition plays as a simple fade.".to_string()
            } else if let Some(name) = first_quoted(d).filter(|s| !s.is_empty()) {
                format!("The transition {} plays as a simple fade.", humanize_name(name))
            } else {
                "A slide transition plays as a simple fade.".to_string()
            }
        }
        "morph" => {
            if d.contains("video") {
                "Video holds its still picture during the Morph transition.".to_string()
            } else if d.contains("3D") {
                "3D model holds its still picture during the Morph transition.".to_string()
            } else if d.contains("chart") {
                "Chart redraws at each step during the Morph transition.".to_string()
            } else if d.contains("table") {
                "Table redraws at each step during the Morph transition.".to_string()
            } else {
                "Some objects animate simply during the Morph transition.".to_string()
            }
        }
        "model3d" => {
            if d.contains("metal and gloss") {
                "3D model shows without metallic or glossy shine.".to_string()
            } else if d.contains("no fallback") {
                "3D model cannot be shown on this slide.".to_string()
            } else {
                "3D model shows as a still picture.".to_string()
            }
        }
        "model3d_animation" => "3D animation does not play; the model stays still.".to_string(),
        "opaque_object" => {
            if d.contains("preview picture") {
                "An embedded object shows as a still picture.".to_string()
            } else {
                "An embedded object cannot be shown.".to_string()
            }
        }
        "external_media" => "A linked video or sound is not embedded and will not play.".to_string(),
        "long_sound" => "A long audio track stops after about 12 minutes.".to_string(),
        "unsupported_media" => "A video or sound with an unknown format does not play.".to_string(),
        "svg_picture" => {
            if d.contains("text") {
                "Text inside a vector picture is not shown.".to_string()
            } else if item.slide == 0 {
                "Some vector pictures could not be drawn.".to_string()
            } else {
                "A vector picture on this slide could not be drawn.".to_string()
            }
        }
        "lost_slide" => "One or more slides could not be read from this file.".to_string(),
        // Internal importer notes that do not describe a visible audience difference.
        "import_warning" => return None,
        _ => "Part of this slide may look different from PowerPoint.".to_string(),
    };
    Some(text)
}

/// Converts raw `UnsupportedItem` entries into plain-English operator lines (deduplicated per
/// slide, ordered by slide number with deck-level notices at slide 0 first).
pub fn operator_report(unsupported: &[UnsupportedItem]) -> Vec<OperatorNotice> {
    let mut seen: HashSet<(usize, String)> = HashSet::new();
    let mut out: Vec<OperatorNotice> = Vec::new();
    for item in unsupported {
        let Some(text) = notice_for(item) else {
            continue;
        };
        if seen.insert((item.slide, text.clone())) {
            out.push(OperatorNotice { slide: item.slide, text });
        }
    }
    out.sort_by_key(|n| n.slide);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(slide: usize, kind: &str, detail: &str) -> UnsupportedItem {
        UnsupportedItem { slide, kind: kind.into(), detail: detail.into() }
    }

    #[test]
    fn operator_report_is_plain_deduplicated_and_skips_internal_warnings() {
        let items = vec![
            item(4, "entrance_as_fade", "Blinds on 'Rect 1' is played as a simple fade"),
            item(4, "entrance_as_fade", "Blinds on 'Rect 2' is played as a simple fade"),
            item(0, "missing_font", "'Gotham' is not installed or embedded (substitutes 'Arial')"),
            item(0, "import_warning", "ignored unknown xml attribute"),
            item(2, "unsupported_media", "media 'clip.wmv' has unsupported container asf"),
            item(3, "transition", "'pageCurl' plays as a fade"),
            item(5, "model3d", "showing fallback still picture (no GPU)"),
            item(5, "model3d", "shown without metal and gloss"),
            item(6, "svg_picture", "Icon (image1.svg): text inside SVG is not drawn"),
        ];
        let lines = operator_report(&items);
        assert_eq!(
            lines,
            vec![
                OperatorNotice { slide: 0, text: "The font Gotham is missing. Arial is used instead.".into() },
                OperatorNotice { slide: 2, text: "A video or sound with an unknown format does not play.".into() },
                OperatorNotice { slide: 3, text: "The transition Page Curl plays as a simple fade.".into() },
                OperatorNotice { slide: 4, text: "The entrance Blinds plays as a simple fade.".into() },
                OperatorNotice { slide: 5, text: "3D model shows as a still picture.".into() },
                OperatorNotice { slide: 5, text: "3D model shows without metallic or glossy shine.".into() },
                OperatorNotice { slide: 6, text: "Text inside a vector picture is not shown.".into() },
            ]
        );
        for line in &lines {
            assert!(line.text.len() <= 90, "line too long ({}): {}", line.text.len(), line.text);
            assert!(!line.text.contains("image1.svg") && !line.text.contains("clip.wmv"));
        }
    }
}
