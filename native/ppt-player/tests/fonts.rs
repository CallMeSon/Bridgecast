//! Fonts from a folder, for a deck whose fonts this computer does not have.

use std::sync::Arc;

use deckcraft_model::{Presentation, Shape, ShapeId, TextBody, Xfrm};
use ppt_player::Player;

/// A font nobody has: the bundled Ubuntu under another name of the same length.
fn renamed_font() -> Vec<u8> {
    let mut font = deckcraft_fonts::bundled().last().expect("a bundled font").to_vec();
    let wide = |s: &str| s.encode_utf16().flat_map(u16::to_be_bytes).collect::<Vec<u8>>();
    for (from, to) in [(b"Ubuntu".to_vec(), b"Zzuntu".to_vec()), (wide("Ubuntu"), wide("Zzuntu"))] {
        let mut at = 0;
        while at + from.len() <= font.len() {
            if font[at..at + from.len()] == from[..] {
                font[at..at + to.len()].copy_from_slice(&to);
            }
            at += 1;
        }
    }
    font
}

#[test]
fn a_missing_font_comes_from_the_font_folder() {
    let mut pres = Presentation::default();
    let mut body = TextBody::from_text("Hello");
    body.paragraphs[0].runs[0].props.font = Some("Zzuntu".into());
    Arc::make_mut(&mut pres.slides[0]).shapes = vec![Shape {
        id: ShapeId(10),
        xfrm: Some(Xfrm::new(100.0, 100.0, 300.0, 80.0)),
        text: Some(body),
        ..Default::default()
    }];
    pres.fix_next_id();
    let dir = std::env::temp_dir().join(format!("ppt-player-fonts-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("family")).expect("folder");
    let deck = dir.join("deck.pptx");
    std::fs::write(&deck, deckcraft_pptx::export(&pres).expect("export")).expect("write deck");
    let usage = |player: &Player| {
        let report = player.report();
        let font = report.fonts.iter().find(|f| f.requested == "Zzuntu").expect("listed").clone();
        let missing = player.unsupported().iter().any(|u| u.kind == "missing_font" && u.detail.contains("Zzuntu"));
        (font, missing)
    };

    let (font, missing) = usage(&Player::open(&deck).expect("open"));
    assert!(!font.installed && !font.from_font_folder && missing, "{font:?}");

    std::fs::write(dir.join("family/zz.ttf"), renamed_font()).expect("write font");
    let (font, missing) = usage(&Player::open_with_font_dir(&deck, &dir).expect("open"));
    assert!(!font.installed && font.from_font_folder && !missing, "{font:?}");
    assert_eq!(font.resolved_family, "Zzuntu");
    std::fs::remove_dir_all(&dir).ok();
}
