//! Issue #187 on a real deck: Back and Next through the real manager, on a copy of the deck, with
//! the built ppt-bridge (off screen, muted) or the fake engine as a dry run. Never runs by itself:
//! `BC_BACK_DECK=<deck folder> BC_BACK_ENGINE=fake|powerpoint BC_BACK_LOG=<file>
//! cargo test --lib back_on_a_real_deck -- --ignored --nocapture`
//! The deck folder needs `deck.json` and `source.pptx`; slide 3 has the automatic animation.

use super::fake::FakeEngine;
use super::manager::tests::TestApp;
use super::manager::{SlideShowHandle, Timing};
use super::powerpoint::{EngineOptions, HelperKind, Layout, PowerPointEngine};
use super::sound::SessionSound;
use super::{EngineEvent, SlideShowEngine};
use serde_json::{Value, json};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Clone)]
struct Log {
    start: Instant,
    file: Arc<Mutex<std::fs::File>>,
}

impl Log {
    fn line(&self, text: &str) {
        let line = format!("+{:>7}ms {text}", self.start.elapsed().as_millis());
        eprintln!("{line}");
        let mut f = self
            .file
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let _ = writeln!(f, "{line}");
    }
}

/// Process ids of a running image.
fn pids(image: &str) -> Vec<String> {
    let out = std::process::Command::new("tasklist")
        .args(["/FI", &format!("IMAGENAME eq {image}"), "/FO", "CSV", "/NH"])
        .output()
        .expect("tasklist");
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| l.split("\",\"").nth(1).map(str::to_string))
        .collect()
}

/// Ends the show (which quits only a PowerPoint the helper started) and deletes the deck copy,
/// also when the run panics.
struct Cleanup {
    handle: SlideShowHandle,
    ppt: Option<Arc<PowerPointEngine>>,
    dir: PathBuf,
    log: Log,
}

impl Drop for Cleanup {
    fn drop(&mut self) {
        if let Some(ppt) = &self.ppt {
            let _ = ppt.set_sound(None);
        }
        self.handle.shutdown();
        for _ in 0..50 {
            if std::fs::remove_dir_all(&self.dir).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        self.log
            .line(&format!("deck copy deleted: {}", !self.dir.exists()));
    }
}

struct Run {
    app: Arc<TestApp>,
    /// Last position the engine reported: (index, step).
    engine_at: Arc<Mutex<(i64, i64)>>,
    log: Log,
    failures: Vec<String>,
}

impl Run {
    /// Logs every label change for `ms`.
    fn watch(&self, ms: u64) {
        let end = Instant::now() + Duration::from_millis(ms);
        let mut last = String::new();
        while Instant::now() < end {
            let label = self.app.label();
            if label != last {
                self.log.line(&format!("label  {label}"));
                last = label;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// Label and engine position (both `index:step`, 0-based) must be `want`.
    fn expect(&mut self, what: &str, want: &str) {
        let label = self.app.label();
        let (i, s) = *self
            .engine_at
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let engine = format!("{i}:{}", s.max(0));
        let ok = label == want && engine == want;
        let line = format!(
            "{} {what}: want {want}, label {label}, engine {engine}",
            if ok { "ok  " } else { "FAIL" }
        );
        self.log.line(&line);
        if !ok {
            self.failures.push(line);
        }
    }

    /// One action, then the labels it must show (all of them, so a flicker back fails).
    fn step(&mut self, what: &str, action: Value, ms: u64, want: &str) {
        self.log.line(&format!("--- {what}"));
        self.app.seen.lock().unwrap().clear();
        self.app.go(action);
        self.watch(ms);
        self.expect(what, want);
        let seen = self.app.seen.lock().unwrap().clone();
        if seen != [want] {
            let line = format!("FAIL {what}: labels shown {seen:?}");
            self.log.line(&line);
            self.failures.push(line);
        }
    }
}

fn wait(what: &str, secs: u64, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(secs);
    while !f() {
        assert!(Instant::now() < end, "timed out: {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
#[ignore = "needs a deck folder; with PowerPoint only when the owner agreed"]
fn back_on_a_real_deck() {
    let env = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("set {k}"));
    let kind = env("BC_BACK_ENGINE");
    assert!(
        kind == "fake" || kind == "powerpoint",
        "BC_BACK_ENGINE: fake or powerpoint"
    );
    assert!(
        pids("POWERPNT.EXE").is_empty(),
        "PowerPoint is running: it is the owner's, not starting"
    );
    let helpers = pids("ppt-bridge.exe");
    let exe = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../native/ppt-bridge/bin/Release/net48/ppt-bridge.exe");
    assert!(
        exe.is_file(),
        "build the helper first: npm run build:bridge"
    );

    let src = PathBuf::from(env("BC_BACK_DECK"));
    let mut deck: Value =
        serde_json::from_str(&std::fs::read_to_string(src.join("deck.json")).unwrap()).unwrap();
    let dir = std::env::temp_dir().join(format!("bc187-run-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    // `TestApp::file_of` is "<deck id>.pptx", so the id is the copy's path without extension.
    let id = dir.join("deck").to_string_lossy().into_owned();
    deck["id"] = json!(id);
    deck["playback"] = json!("native");

    let log = Log {
        start: Instant::now(),
        file: Arc::new(Mutex::new(
            std::fs::File::create(env("BC_BACK_LOG")).unwrap(),
        )),
    };
    log.line(&format!(
        "engine {kind}; labels and positions are index:step, 0-based"
    ));
    let app = Arc::new(TestApp::new(vec![deck]));

    let (engine, ppt): (Arc<dyn SlideShowEngine>, Option<Arc<PowerPointEngine>>) = if kind == "fake"
    {
        let decks = app.decks.clone();
        let fake = FakeEngine::new(Arc::new(move || decks.clone()));
        fake.set_automatic(&id, vec![2], false);
        (Arc::new(fake), None)
    } else {
        let failed = log.clone();
        let ppt = PowerPointEngine::new(EngineOptions {
            kind: HelperKind::PowerPoint,
            exe,
            args: Vec::new(),
            // Both windows far left of every display.
            layout: Box::new(|_| Layout {
                dpi: 96.0,
                show: (-12000, 0),
                mirror: (-9000, 0),
            }),
            on_start_failure: Box::new(move |m| failed.line(&format!("helper failed: {m}"))),
            on_audio: Box::new(|_| {}),
            on_deck_pipe: Box::new(|_, _| {}),
            on_pictures: Box::new(|_, _| Ok(())),
            on_picture: Box::new(|_| {}),
            on_report: Box::new(|_, _| {}),
            on_session_end: Box::new(|_| {}),
        });
        ppt.set_sound(Some(SessionSound {
            volume: 0.0,
            muted: true,
        }))
        .unwrap();
        (ppt.clone(), Some(ppt))
    };

    let engine_at = Arc::new(Mutex::new((0, 0)));
    let (at, events) = (engine_at.clone(), log.clone());
    engine.subscribe(Box::new(move |ev| match ev {
        EngineEvent::Position(p) => {
            *at.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = (p.index, p.step);
            events.line(&format!("engine {}:{} of {}", p.index, p.step, p.clicks));
        }
        EngineEvent::Error { message, .. } => events.line(&format!("engine error: {message}")),
        EngineEvent::Exited => events.line("engine exited"),
        EngineEvent::MirrorFailed(_) => events.line("mirror failed"),
    }));
    let handle = SlideShowHandle::new(engine.clone(), app.clone(), true, Timing::default());
    let _ = app.handle.set(handle.clone());
    let cleanup = Cleanup {
        handle: handle.clone(),
        ppt,
        dir: dir.clone(),
        log: log.clone(),
    };
    // Copy only now: `Cleanup` above deletes it whatever happens next.
    std::fs::copy(src.join("source.pptx"), dir.join("deck.pptx")).unwrap();

    let mut run = Run {
        app: app.clone(),
        engine_at,
        log: log.clone(),
        failures: Vec::new(),
    };
    handle.sync();
    app.go(json!({ "type": "selectDeck", "deckId": id }));
    wait("session ready", 60, || handle.ready(&id));
    wait("native on air", 20, || app.shown()["playback"] == "native");
    app.go(json!({ "type": "goto", "index": 0 }));
    run.watch(3000);

    let back = || json!({ "type": "prev" });
    let next = || json!({ "type": "next" });
    // A jump first, while slide 2 was never shown: PowerPoint then leaves it unbuilt (measured, also
    // with no animation on slide 3), and the label follows the picture.
    let built = if kind == "fake" { "1:1" } else { "1:0" };
    log.line("--- jump to slide 3, then Back");
    app.go(json!({ "type": "goto", "index": 2 }));
    run.watch(4000);
    app.go(back());
    run.watch(5000);
    run.expect("Back after a jump", built);
    app.go(json!({ "type": "goto", "index": 0 }));
    run.watch(3000);

    run.step("Next to slide 2", next(), 3000, "1:0");
    run.step("Next, the click", next(), 3000, "1:1");
    run.step("Next to slide 3", next(), 4000, "2:0");
    run.step("Back from slide 3, stays 5 s", back(), 5000, "1:1");
    run.step("Back to step 0", back(), 3000, "1:0");
    run.step("Back to slide 1", back(), 3000, "0:0");
    run.step("Next to slide 2", next(), 3000, "1:0");
    run.step("Next, the click", next(), 3000, "1:1");
    run.step("Next to slide 3", next(), 4000, "2:0");

    log.line("--- five quick Backs");
    app.seen.lock().unwrap().clear();
    for _ in 0..5 {
        app.go(back());
        run.watch(80);
    }
    run.watch(6000);
    run.expect("five quick Backs", "0:0");
    let seen = app.seen.lock().unwrap().clone();
    log.line(&format!("labels shown: {seen:?}"));
    if !seen.windows(2).all(|w| w[1] < w[0]) {
        run.failures.push(format!("label went forward: {seen:?}"));
    }

    drop(cleanup);
    let mine = || {
        !pids("POWERPNT.EXE").is_empty()
            || pids("ppt-bridge.exe").iter().any(|p| !helpers.contains(p))
    };
    let end = Instant::now() + Duration::from_secs(30);
    while mine() && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(500));
    }
    log.line(&format!(
        "left running: POWERPNT {:?}, ppt-bridge {:?} (before the run {helpers:?})",
        pids("POWERPNT.EXE"),
        pids("ppt-bridge.exe")
    ));
    assert!(run.failures.is_empty(), "{:#?}", run.failures);
}
