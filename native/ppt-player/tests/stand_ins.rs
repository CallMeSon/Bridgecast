//! A deck that asks for Calibri and Aptos breaks its lines as with Carlito, the same file on
//! every system, when the build carries the stand-in fonts (`CRAFT_FONTS_DIR`).

use std::sync::Arc;

use deckcraft_model::{Presentation, Shape, ShapeId, TextBody, Xfrm};
use ppt_player::Player;

fn open(family: &str) -> Player {
    let mut pres = Presentation::default();
    let shapes = [false, true].into_iter().enumerate().map(|(i, bold)| {
        let mut body = TextBody::from_text(&"The quick brown fox jumps over the lazy dog. ".repeat(6));
        let props = &mut body.paragraphs[0].runs[0].props;
        (props.font, props.bold) = (Some(family.into()), Some(bold));
        Shape {
            id: ShapeId(10 + i as u32),
            xfrm: Some(Xfrm::new(50.0, 40.0 + 220.0 * i as f64, 317.0, 200.0)),
            text: Some(body),
            ..Default::default()
        }
    });
    Arc::make_mut(&mut pres.slides[0]).shapes = shapes.collect();
    pres.fix_next_id();
    Player::from_bytes(&deckcraft_pptx::export(&pres).expect("export")).expect("open")
}

#[test]
fn calibri_and_aptos_break_lines_as_carlito_does() {
    if option_env!("CRAFT_FONTS_DIR").is_none() {
        eprintln!("skipped: built without the stand-in fonts");
        return;
    }
    let carlito = open("Carlito").line_breaks(0);
    assert!(carlito.iter().all(|lines| lines.len() > 3), "{carlito:?}");
    assert_eq!(open("Calibri").line_breaks(0), carlito);
    let aptos = open("Aptos");
    assert_eq!(aptos.line_breaks(0), carlito);
    let report = aptos.report();
    let used = report.fonts.iter().find(|f| f.requested == "Aptos").expect("listed");
    assert_eq!((used.installed, used.resolved_family.as_str()), (false, "Carlito"));
}
