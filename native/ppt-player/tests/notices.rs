//! The two test decks tell the operator exactly the faults in `notices.txt`: a lost notice fails,
//! and so does a wrong one. The list follows docs/ppt-player/test-decks.md.

use std::path::Path;

use ppt_player::Player;

#[test]
fn the_test_decks_name_their_faults() {
    let mut got = Vec::new();
    for deck in ["all-effects", "smartart-charts"] {
        let file = Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../fixtures/{deck}.pptx"));
        let player = Player::open(&file).expect("open the test deck");
        // Slide 0 is about the whole deck: which fonts are missing depends on the computer.
        let lines = player.operator_report().into_iter().filter(|n| n.slide > 0);
        got.extend(lines.map(|n| format!("{deck} {}: {}", n.slide, n.text)));
    }
    got.sort();
    let mut expected: Vec<&str> = include_str!("notices.txt").lines().collect();
    expected.sort_unstable();
    let lost: Vec<&&str> = expected.iter().filter(|line| !got.iter().any(|g| g == **line)).collect();
    let wrong: Vec<&String> = got.iter().filter(|g| !expected.contains(&g.as_str())).collect();
    assert!(lost.is_empty() && wrong.is_empty(), "\nlost: {lost:#?}\nnot expected: {wrong:#?}\n");
    assert_eq!(got.len(), expected.len(), "a line is there twice");
}
