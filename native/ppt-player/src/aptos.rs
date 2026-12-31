//! Carlito in place of a missing Aptos, in the opened deck only. It breaks fewer lines differently
//! than DeckCraft's own list for Aptos (Inter, Arial…), which a bundled font cannot change.

use std::collections::BTreeSet;
use std::sync::Arc;

use deckcraft_model::text::{ListStyle, TextBody};
use deckcraft_model::{Presentation, Shape, ShapeKind};

pub(crate) const STAND_IN: &str = "Carlito";

/// Renames Aptos and Aptos Display wherever `present` says that name has no font, and returns the
/// names it renamed. Narrow, Mono and Serif are left to DeckCraft's list.
pub(crate) fn rename(pres: &mut Presentation, present: &dyn Fn(&str) -> bool) -> BTreeSet<String> {
    let mut renamed = BTreeSet::new();
    let mut font = |name: &mut String| {
        let aptos = ["Aptos", "Aptos Display"].iter().any(|a| name.trim().eq_ignore_ascii_case(a));
        if aptos && !present(name.trim()) {
            renamed.insert(name.trim().to_string());
            *name = STAND_IN.into();
        }
    };
    list(&mut pres.default_text_style, &mut font);
    for master in &mut pres.masters {
        let master = Arc::make_mut(master);
        font(&mut master.theme.fonts.major.latin);
        font(&mut master.theme.fonts.minor.latin);
        for style in [&mut master.title_style, &mut master.body_style, &mut master.other_style] {
            list(style, &mut font);
        }
        shapes(&mut master.shapes, &mut font);
        for layout in &mut master.layouts {
            shapes(&mut layout.shapes, &mut font);
        }
    }
    for slide in &mut pres.slides {
        shapes(&mut Arc::make_mut(slide).shapes, &mut font);
    }
    renamed
}

fn list(style: &mut ListStyle, font: &mut dyn FnMut(&mut String)) {
    for level in style.levels.iter_mut().flatten() {
        level.run.font.iter_mut().for_each(&mut *font);
        level.para.bullet_font.iter_mut().for_each(&mut *font);
    }
}

fn body(body: &mut TextBody, font: &mut dyn FnMut(&mut String)) {
    list(&mut body.list_style, font);
    for p in &mut body.paragraphs {
        p.props.bullet_font.iter_mut().for_each(&mut *font);
        p.def_props.font.iter_mut().for_each(&mut *font);
        p.end_props.font.iter_mut().for_each(&mut *font);
        p.runs.iter_mut().filter_map(|r| r.props.font.as_mut()).for_each(&mut *font);
    }
}

fn shapes(all: &mut [Shape], font: &mut dyn FnMut(&mut String)) {
    for shape in all {
        if let Some(text) = &mut shape.text {
            body(text, font);
        }
        match &mut shape.kind {
            ShapeKind::Group { children, .. } => shapes(children, font),
            ShapeKind::Table(table) => {
                table.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| body(&mut c.text, font));
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One name has a font, the other does not: only the missing one is renamed.
    #[test]
    fn an_aptos_with_a_font_keeps_its_name() {
        let mut pres = Presentation::default();
        let fonts = &mut Arc::make_mut(&mut pres.masters[0]).theme.fonts;
        fonts.major.latin = "Aptos Display".into();
        fonts.minor.latin = "Aptos".into();
        let mut text = TextBody::from_text("x");
        text.paragraphs[0].runs[0].props.font = Some("Aptos Narrow".into());
        Arc::make_mut(&mut pres.slides[0]).shapes = vec![Shape { text: Some(text), ..Default::default() }];

        let renamed = rename(&mut pres, &|name| name == "Aptos");

        assert_eq!(renamed, BTreeSet::from(["Aptos Display".to_string()]));
        let fonts = &pres.masters[0].theme.fonts;
        assert_eq!((fonts.major.latin.as_str(), fonts.minor.latin.as_str()), (STAND_IN, "Aptos"));
        let run = &pres.slides[0].shapes[0].text.as_ref().expect("text").paragraphs[0].runs[0];
        assert_eq!(run.props.font.as_deref(), Some("Aptos Narrow"));
    }
}
