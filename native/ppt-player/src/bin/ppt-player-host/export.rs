//! One-shot slide export subcommand: `ppt-player-host export <file> <outDir> <width>`.
//!
//! Writes one resting-state PNG per slide into `<outDir>/_export/` (named `Slide1.png`, ...) and
//! prints one UTF-8 JSON line matching `scripts/export-pptx.ps1` plus `report` (operator notices).
//! On failure prints `CODE: detail` to stderr and exits with code 2.

use std::ffi::OsString;
use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use ppt_player::{Player, PlayerError};
use serde_json::json;

fn fail(code: &str, detail: &str) -> ! {
    eprintln!("{code}: {detail}");
    std::process::exit(2);
}

pub fn run(args: &[OsString]) -> ! {
    if args.len() < 3 {
        fail("OPEN", "Usage: ppt-player-host export <file> <outDir> <width>");
    }
    let file = Path::new(&args[0]);
    let out_dir = Path::new(&args[1]);
    let width: u32 = match args[2].to_str().and_then(|s| s.parse::<u32>().ok()) {
        Some(w) if (1..=deckcraft_render::MAX_SIDE).contains(&w) => w,
        _ => fail("OPEN", "Export width must be a positive pixel count."),
    };

    if !file.is_file() {
        fail("NOTFOUND", &file.to_string_lossy());
    }

    let player = match Player::open(file) {
        Ok(p) => p,
        Err(PlayerError::Io(e)) if e.kind() == ErrorKind::NotFound => {
            fail("NOTFOUND", &file.to_string_lossy())
        }
        Err(PlayerError::Encrypted) => fail("PASSWORD", "presentation is password-protected"),
        Err(PlayerError::OldFormat) => fail("OLDFORMAT", "legacy binary PowerPoint format (.ppt/.pps)"),
        Err(e) => fail("OPEN", &e.to_string()),
    };

    let count = player.slide_count();
    if count == 0 {
        fail("OPEN", "presentation has no slides");
    }

    let (sw, sh) = player.slide_size();
    let height = if sw > 0.0 && sh > 0.0 {
        ((f64::from(width) * sh / sw).round() as u32).clamp(1, deckcraft_render::MAX_SIDE)
    } else {
        ((f64::from(width) * 9.0 / 16.0).round() as u32).clamp(1, deckcraft_render::MAX_SIDE)
    };

    let work = out_dir.join("_export");
    if work.exists()
        && let Err(e) = fs::remove_dir_all(&work)
    {
        fail("EXPORT", &format!("could not clear export folder: {e}"));
    }
    if let Err(e) = fs::create_dir_all(&work) {
        fail("EXPORT", &format!("could not create export folder: {e}"));
    }

    for i in 0..count {
        let frame = player.render_static_slide(i, width, height);
        let png = frame.to_png();
        let target = work.join(format!("Slide{}.png", i + 1));
        if let Err(e) = fs::write(&target, png) {
            fail("EXPORT", &format!("could not write slide {}: {e}", i + 1));
        }
    }

    let payload = json!({
        "width": width,
        "height": height,
        "notes": player.slide_notes(),
        "clicks": player.slide_clicks(),
        "hidden": player.slide_hidden(),
        "isStatic": player.is_static(),
        "pdf": "",
        "report": player.operator_report(),
    });
    println!("{payload}");
    std::process::exit(0);
}
