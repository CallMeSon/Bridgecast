//! What the player draws unlike PowerPoint, decided from the file's XML. This is the one table of
//! the faults listed in docs/ppt-player/test-decks.md: a repaired effect, transition or chart
//! loses its line here.

use deckcraft_pptx::XmlEl;

use crate::inspect::{first, has_tag_recursive};

/// What the audience sees instead, said of one effect and of several.
type Shows = (&'static str, &'static str);

const FADE: Shows = ("plays as a simple fade", "play as a simple fade");
const NO_FLASH: Shows = ("fades without the flash", "fade without the flash");
const NO_SCROLL: Shows = ("is a long fade without scrolling", "are long fades without scrolling");
const NO_ANIMATION: Shows = ("happens without an animation", "happen without an animation");
const GROWS: Shows = ("grows huge instead of shrinking", "grow huge instead of shrinking");
const STILL: Shows = ("never plays", "never play");
const MAY_NOT: Shows = ("may not show", "may not show");
const SIZE_ONLY: Shows = ("plays as a short change of size", "play as a short change of size");
const WHOLE_SHAPE: Shows = ("grows the whole shape, not just the text", "grow the whole shape, not just the text");
const FILL_NOT_TEXT: Shows = ("changes the fill colour, not the text colour", "change the fill colour, not the text colour");
const FILL_NOT_LINE: Shows = ("changes the fill colour, not the outline", "change the fill colour, not the outline");
const DARKENS: Shows = ("darkens the shape instead", "darken the shape instead");

/// Entrance and exit effects, by PowerPoint's preset number.
fn entrance_or_exit(preset: u32, subtype: u32, exit: bool, by_paragraph: bool) -> Option<(&'static str, Shows)> {
    Some(match preset {
        3 => ("Blinds", FADE),
        5 => ("Checkerboard", FADE),
        7 => ("Crawl", FADE),
        9 => ("Dissolve", FADE),
        11 => ("Flash Once", NO_FLASH),
        14 => ("Random Bars", FADE),
        15 => ("Spiral", FADE),
        17 => ("Stretch", FADE),
        19 => ("Swivel", FADE),
        20 => ("Wedge", FADE),
        21 => ("Wheel", FADE),
        23 => ("Zoom", FADE),
        24 => ("Random Effects", NO_ANIMATION),
        25 => ("Boomerang", FADE),
        27 => ("Color Reveal", FADE),
        28 => ("Credits", NO_SCROLL),
        29 => ("Ease In", FADE),
        30 => ("Float", FADE),
        34 => ("Light Speed", FADE),
        35 => ("Pinwheel", FADE),
        38 => ("Swish", FADE),
        39 => ("Thin Line", FADE),
        40 => ("Unfold", FADE),
        41 => ("Whip", FADE),
        43 => ("Center Revolve", FADE),
        48 => ("Sling", FADE),
        50 => ("Stretchy", FADE),
        51 => ("Zip", FADE),
        52 => ("Arc Up", FADE),
        53 if exit && subtype == 32 => ("Faded Zoom", GROWS),
        54 => ("Glide", FADE),
        56 => ("Flip", FADE),
        58 => ("Fold", FADE),
        // The covers of `cover.rs` mask a whole shape only.
        4 if by_paragraph && !exit => ("Box by paragraph", FADE),
        6 if by_paragraph && !exit => ("Circle by paragraph", FADE),
        8 if by_paragraph && !exit => ("Diamond by paragraph", FADE),
        13 if by_paragraph && !exit => ("Plus by paragraph", FADE),
        16 if by_paragraph && !exit => ("Split by paragraph", FADE),
        _ => return None,
    })
}

/// Emphasis effects, by PowerPoint's preset number.
fn emphasis(preset: u32) -> Option<(&'static str, Shows)> {
    Some(match preset {
        2 => ("Change Font", STILL),
        3 => ("Change Font Color", FILL_NOT_TEXT),
        4 => ("Change Font Size", WHOLE_SHAPE),
        5 => ("Change Font Style", STILL),
        7 => ("Change Line Color", FILL_NOT_LINE),
        10 => ("Bold Flash", DARKENS),
        14 => ("Blast", SIZE_ONLY),
        15 => ("Bold Reveal", STILL),
        16 => ("Brush On Color", SIZE_ONLY),
        18 => ("Brush On Underline", SIZE_ONLY),
        20 => ("Color Wave", SIZE_ONLY),
        22 => ("Complementary Color 2", SIZE_ONLY),
        23 => ("Contrasting Color", SIZE_ONLY),
        // It does show on a shape with a solid fill of its own.
        25 => ("Desaturate", MAY_NOT),
        // PowerPoint names it Pulse today; the deck calls it Flash Bulb.
        26 => ("Pulse", SIZE_ONLY),
        28 => ("Grow With Color", SIZE_ONLY),
        31 => ("Style Emphasis", SIZE_ONLY),
        33 => ("Vertical Grow", SIZE_ONLY),
        36 => ("Shimmer", SIZE_ONLY),
        _ => return None,
    })
}

/// The transition of one `p:transition` element.
fn transition(t: &XmlEl) -> Option<String> {
    const CROSS_FADE: &str = "plays as a simple cross-fade";
    let effect = t.elements().find(|e| !matches!(e.local(), "sndAc" | "extLst"))?;
    let attr = |name: &str| effect.attr(name);
    let on = |name: &str| matches!(attr(name), Some("1" | "true"));
    let (name, shows) = match effect.local() {
        "conveyor" => ("Conveyor", CROSS_FADE),
        "window" => ("Window", CROSS_FADE),
        "flythrough" => ("Fly Through", CROSS_FADE),
        "ferris" => ("Ferris Wheel", CROSS_FADE),
        "pan" => ("Pan", CROSS_FADE),
        "prism" if on("isContent") => (if on("isInverted") { "Orbit" } else { "Rotate" }, CROSS_FADE),
        "reveal" if on("thruBlk") => ("Reveal Through Black", "plays as a fade through black"),
        "reveal" => ("Reveal", CROSS_FADE),
        "prstTrans" if attr("prst").is_some_and(|p| p.starts_with("pageCurl")) => {
            ("Page Curl", "plays as a straight wipe without the curl")
        }
        "pull" if attr("dir").is_some_and(|d| d.len() == 2) => {
            ("Uncover from a corner", "is over in about a third of its time")
        }
        "zoom" => (
            if attr("dir") == Some("in") { "Box In" } else { "Box Out" },
            "shows a small copy of the slide zooming, and ends early",
        ),
        "wheel" => {
            // PowerPoint leaves out its default, four spokes.
            let spokes = attr("spokes").unwrap_or("4");
            return (spokes != "1").then(|| format!("The transition Wheel with {spokes} spokes shows one spoke only."));
        }
        _ => return None,
    };
    Some(format!("The transition {name} {shows}."))
}

/// The charts of one chart part.
fn chart(root: &XmlEl) -> Vec<&'static str> {
    let mut out = Vec::new();
    let Some(chart) = first(root, "chart", 0) else { return out };
    let Some(area) = first(chart, "plotArea", 0) else { return out };
    // The kinds PowerPoint 2016 added name their series by `layoutId`.
    let series = all(area, "series");
    let laid_out = |id: &str| series.iter().any(|s| s.attr("layoutId") == Some(id));
    if laid_out("paretoLine") {
        out.push("A Pareto chart shows one bar, without its categories and line.");
    } else if series.iter().any(|s| has_tag_recursive(s, "binning", 0)) {
        out.push("A histogram can label its bins with other numbers.");
    }
    if laid_out("treemap") {
        out.push("A treemap chart shows extra headings and numbers, in paler colours.");
    }
    if laid_out("sunburst") {
        out.push("A sunburst chart puts its segments in another order and drops some labels.");
    }
    if area.child("dateAx").is_some() {
        out.push("The dates on a chart axis show as numbers.");
    }
    let val = |el: &XmlEl, name: &str| first(el, name, 0).and_then(|e| e.attr("val")).map(str::to_string);
    for group in area.elements().filter(|e| e.local().ends_with("Chart")) {
        let kind = group.local();
        let grouping = val(group, "grouping").unwrap_or_default();
        let several = group.children_named("ser").nth(1).is_some();
        match kind {
            "areaChart" | "area3DChart" => out.push(SEE_THROUGH),
            "radarChart" if val(group, "radarStyle").as_deref() == Some("filled") => out.push(SEE_THROUGH),
            "doughnutChart" if several => out.push("A doughnut chart with several series shows only the first one."),
            _ => {}
        }
        // A pie draws one series, yet PowerPoint gives no title of its own once there are more.
        let untitled = chart.child("title").is_none() && val(chart, "autoTitleDeleted").as_deref() != Some("1");
        if matches!(kind, "pieChart" | "pie3DChart" | "ofPieChart") && several && untitled {
            out.push("The title that PowerPoint gives this pie chart is missing.");
        }
        let clustered = matches!(grouping.as_str(), "" | "clustered");
        if val(group, "barDir").as_deref() == Some("bar") && clustered && several {
            out.push("A clustered bar chart lists its series in the opposite order.");
        }
        match kind {
            "bubbleChart" => out.push("A bubble chart is drawn as a line with points, without bubbles."),
            "surfaceChart" | "surface3DChart" => out.push("A surface chart is drawn as a line chart."),
            "ofPieChart" => out.push("The second plot of a pie-of-pie or bar-of-pie chart is missing."),
            // Bars at 100 % are right.
            "lineChart" | "line3DChart" | "areaChart" | "area3DChart" if grouping == "percentStacked" => {
                out.push("A 100% stacked line or area chart shows wrong numbers on its axis.");
            }
            "stockChart" if area.child("barChart").is_some() => {
                out.push("A stock chart with volume shows only the volume bars, without prices.");
            }
            "scatterChart" => {
                let lines = |series: &XmlEl| series.path(&["spPr", "ln", "noFill"]).is_none();
                if val(group, "scatterStyle").as_deref() != Some("marker") && group.children_named("ser").any(lines) {
                    out.push("An XY scatter chart shows its points without the lines.");
                }
            }
            _ => {}
        }
        let marked = || all(group, "symbol").iter().any(|s| s.attr("val") != Some("none"));
        if kind == "lineChart" && grouping.to_ascii_lowercase().ends_with("stacked") && marked() {
            out.push("A stacked line chart is drawn without its point markers.");
        }
        if matches!(kind, "pie3DChart" | "line3DChart" | "bar3DChart" | "area3DChart") {
            let shaped = all(group, "shape").iter().any(|s| {
                s.attr("val").is_some_and(|v| ["cylinder", "cone", "pyramid"].iter().any(|k| v.starts_with(k)))
            });
            out.push(if shaped {
                "Cylinder, cone and pyramid bars are drawn as flat bars."
            } else {
                "A 3D chart is drawn flat."
            });
        }
        if all(group, "explosion").iter().any(|e| e.attr("val") != Some("0")) {
            out.push("An exploded pie or doughnut chart is drawn whole.");
        }
    }
    out
}

const SEE_THROUGH: &str = "The filled areas of a chart are see-through, so the colours mix.";

/// SmartArt layouts whose text the player colours unlike PowerPoint.
fn smartart(root: &XmlEl) -> Option<&'static str> {
    match root.attr("uniqueId")?.rsplit('/').next()? {
        "pyramid1" | "pyramid3" => Some("This SmartArt pyramid can show white words that are cut off at the tip."),
        "hList3"
        | "BendingPictureSemiTransparentText"
        | "ThemePictureAccent"
        | "ThemePictureGrid"
        | "NumberedDotsHorizontal"
        | "NumberedDotsVertical" => Some("This SmartArt layout can show its text in another colour."),
        _ => None,
    }
}

/// The preset shapes of a slide that are drawn unlike PowerPoint, and its soft edges.
fn shapes(root: &XmlEl, out: &mut Vec<String>) {
    let presets: Vec<&str> = all(root, "prstGeom").into_iter().filter_map(|g| g.attr("prst")).collect();
    let buttons = || presets.iter().filter(|p| p.starts_with("actionButton") && **p != "actionButtonBlank");
    if buttons().any(|p| matches!(*p, "actionButtonHelp" | "actionButtonInformation")) {
        out.push("The action buttons have simpler icons, and Help and Information have none.".into());
    } else if buttons().next().is_some() {
        out.push("The action buttons have simpler icons.".into());
    }
    if presets.iter().any(|p| matches!(*p, "verticalScroll" | "horizontalScroll")) {
        out.push("The rolled ends of a scroll shape are drawn flat.".into());
    }
    if has_tag_recursive(root, "softEdge", 0) {
        out.push("A soft edge is much blurrier.".into());
    }
}

/// Every element of that name below `el`, itself included.
fn all<'a>(el: &'a XmlEl, name: &str) -> Vec<&'a XmlEl> {
    fn walk<'a>(el: &'a XmlEl, name: &str, depth: usize, out: &mut Vec<&'a XmlEl>) {
        if depth > 64 {
            return;
        }
        if el.local() == name {
            out.push(el);
        }
        for child in el.elements() {
            walk(child, name, depth + 1, out);
        }
    }
    let mut out = Vec::new();
    walk(el, name, 0, &mut out);
    out
}

/// The effects of a slide's timing, one line for all that show the same thing.
fn effects(root: &XmlEl, out: &mut Vec<String>) {
    let mut faults: Vec<(&str, Shows, Vec<&str>)> = Vec::new();
    for node in all(root, "cTn") {
        let Some(class) = node.attr("presetClass") else { continue };
        let number = |name: &str| node.attr(name).and_then(|v| v.parse::<u32>().ok()).unwrap_or(0);
        let (preset, subtype) = (number("presetID"), number("presetSubtype"));
        let (word, fault) = match class {
            "entr" | "exit" => {
                let by_paragraph = has_tag_recursive(node, "txEl", 0);
                let fault = entrance_or_exit(preset, subtype, class == "exit", by_paragraph);
                let by_part = node.child("iterate").and_then(|i| i.attr("type")).is_some_and(|t| t != "el");
                if fault.is_none() && by_part {
                    out.push("Text that animates by word or letter moves a whole paragraph at a time.".into());
                }
                (if class == "exit" { "exit" } else { "entrance" }, fault)
            }
            "emph" => ("emphasis", emphasis(preset)),
            _ => continue,
        };
        let Some((name, shows)) = fault else { continue };
        match faults.iter_mut().find(|f| f.0 == word && f.1 == shows) {
            Some(f) if f.2.contains(&name) => {}
            Some(f) => f.2.push(name),
            None => faults.push((word, shows, vec![name])),
        }
    }
    for (word, (one, many), names) in faults {
        let Some((last, rest)) = names.split_last() else { continue };
        out.push(if rest.is_empty() {
            format!("The {word} {last} {one}.")
        } else {
            let words = match word {
                "entrance" => "entrances",
                "exit" => "exits",
                _ => "emphasis effects",
            };
            format!("The {words} {} and {last} {many}.", rest.join(", "))
        });
    }
}

/// A video set to play from a bookmark.
fn bookmarked_video(root: &XmlEl) -> bool {
    let videos: Vec<&str> = all(root, "pic")
        .into_iter()
        .filter(|p| has_tag_recursive(p, "videoFile", 0))
        .filter_map(|p| first(p, "cNvPr", 0)?.attr("id"))
        .collect();
    all(root, "cmd").into_iter().any(|c| {
        c.attr("cmd").is_some_and(|v| v.starts_with("playFromBookmark"))
            && first(c, "spTgt", 0).and_then(|t| t.attr("spid")).is_some_and(|id| videos.contains(&id))
    })
}

/// Every line for the slide whose XML is `root`; `parts` are its chart and SmartArt layout parts.
pub(crate) fn of_slide(root: &XmlEl, parts: &[XmlEl]) -> Vec<String> {
    let mut out = Vec::new();
    effects(root, &mut out);
    // The first one: the markup that replaces it for older PowerPoints comes after it.
    out.extend(first(root, "transition", 0).and_then(transition));
    // Media has its own click sequences, which do play.
    let triggered = all(root, "cTn").into_iter().any(|node| {
        node.attr("nodeType") == Some("interactiveSeq")
            && all(node, "cTn").iter().any(|c| c.attr("presetClass").is_some_and(|k| k != "mediacall"))
    });
    if triggered {
        out.push("Clicking a shape starts nothing: its animation never plays.".into());
    }
    if bookmarked_video(root) {
        out.push("A video set to start at a bookmark starts at the beginning.".into());
    }
    if has_tag_recursive(root, "oMath", 0) {
        out.push("An equation is drawn as small plain text.".into());
    }
    if all(root, "rPr").into_iter().any(|r| has_tag_recursive(r, "innerShdw", 0)) {
        out.push("Text with an inner shadow may be very pale or lose its colour.".into());
    }
    shapes(root, &mut out);
    // Two charts or diagrams with one fault make one line.
    for line in parts.iter().flat_map(|p| chart(p).into_iter().chain(smartart(p))) {
        if !out.iter().any(|l| l == line) {
            out.push(line.into());
        }
    }
    out
}
