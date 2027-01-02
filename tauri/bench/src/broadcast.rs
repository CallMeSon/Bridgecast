//! Target 1: Program state broadcast / IPC serialization.
//!
//! Baseline mirrors Bridgecast's current wire shape (`program-rs` / `src/shared/program.ts`):
//! serialize the full `ProgramState` to JSON and post a copy to every window (UTF-16 encoding
//! stands in for WebView2 `PostWebMessageAsString`).
//! Prototype sends a versioned delta/patch built at the mutation site, with a periodic full
//! resync every `RESYNC_EVERY` broadcasts.

use serde::{Deserialize, Serialize};
use std::time::Instant;

use crate::stats::{AllocScope, Stats, bench_iterations, black_box_u64, hash_utf16};

const BROADCASTS: usize = 1000;
const RESYNC_EVERY: u64 = 32;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Audio {
    pub volume: i64,
    pub muted: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebRef {
    pub url: String,
    pub zoom: Option<f64>,
    pub profile: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    pub deck_id: Option<String>,
    pub index: u32,
    pub file: String,
    pub video: Option<String>,
    pub fit: String,
    pub audio: Audio,
    pub web: Option<WebRef>,
    pub step: u32,
    pub playback: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Media {
    pub playing: bool,
    pub at: f64,
    pub since: f64,
    #[serde(rename = "loop")]
    pub repeat: bool,
    pub seek: f64,
    pub duration: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Zoom {
    pub scale: f64,
    pub cx: f64,
    pub cy: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Canvas {
    pub origin: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckInfo {
    pub id: String,
    pub name: String,
    pub event_id: String,
    pub slides: u32,
    pub file: String,
    pub source: String,
    pub playback: String,
    pub audio: Audio,
    pub web: Option<WebRef>,
    pub updated_at: f64,
}

/// Equivalent realistic struct to the `program-rs` wire schema (`S_REDUCE_OUT` / `S_RECONCILE_OUT`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgramState {
    pub deck_id: Option<String>,
    pub index: u32,
    pub shown: Option<Shown>,
    pub frozen: bool,
    pub black: bool,
    pub kv: bool,
    pub kv_url: Option<String>,
    pub transition: String,
    pub auto_advance: bool,
    pub take: i32,
    pub web_hold: bool,
    pub canvas: Canvas,
    pub air_event: Option<String>,
    pub zoom: Zoom,
    pub media: Option<Media>,
    pub decks: Vec<DeckInfo>,
}

impl ProgramState {
    pub fn new(deck_count: usize) -> Self {
        let decks: Vec<DeckInfo> = (0..deck_count)
            .map(|i| DeckInfo {
                id: format!("deck-{i:04}-a1b2c3d4"),
                name: format!("Service {i:02} — Sunday Worship"),
                event_id: "event-0001".into(),
                slides: 24 + (i as u32 % 30),
                file: format!("decks/deck-{i:04}/001.png"),
                source: "pptx".into(),
                playback: "native".into(),
                audio: Audio {
                    volume: 100,
                    muted: false,
                },
                web: Some(WebRef {
                    url: "https://example.org/live/overlay".into(),
                    zoom: Some(1.25),
                    profile: Some("overlay".into()),
                }),
                updated_at: 1_700_000_000.0 + i as f64,
            })
            .collect();
        let first = decks.first().cloned();
        let shown = first.as_ref().map(|d| Shown {
            deck_id: Some(d.id.clone()),
            index: 0,
            file: d.file.clone(),
            video: None,
            fit: "contain".into(),
            audio: d.audio.clone(),
            web: d.web.clone(),
            step: 0,
            playback: d.playback.clone(),
        });
        Self {
            deck_id: first.as_ref().map(|d| d.id.clone()),
            index: 0,
            shown,
            frozen: false,
            black: false,
            kv: false,
            kv_url: None,
            transition: "fade".into(),
            auto_advance: false,
            take: 0,
            web_hold: false,
            canvas: Canvas {
                origin: "top-left".into(),
            },
            air_event: Some("event-0001".into()),
            zoom: Zoom {
                scale: 1.0,
                cx: 0.5,
                cy: 0.5,
            },
            media: Some(Media {
                playing: false,
                at: 0.0,
                since: 0.0,
                repeat: false,
                seek: 0.0,
                duration: 123.5,
            }),
            decks,
        }
    }
}

/// A state change as emitted by a reducer that knows which fields changed.
#[derive(Clone, Debug)]
pub enum Mutation {
    Slide(u32),
    MediaAt(f64),
    Freeze(bool),
    Take(i32),
    AirEvent(Option<String>),
    DeckSlides { idx: usize, slides: u32 },
    NoOp,
}

pub fn mutations(n: usize, deck_count: usize) -> Vec<Mutation> {
    (0..n)
        .map(|i| match i % 11 {
            0 | 1 | 2 | 3 | 4 => Mutation::Slide((i as u32 / 11) % 40),
            5 | 6 => Mutation::MediaAt(i as f64 * 0.25),
            7 => Mutation::Freeze(i % 22 == 7),
            8 => Mutation::Take(i as i32),
            9 => Mutation::DeckSlides {
                idx: i % deck_count.max(1),
                slides: 30 + (i as u32 % 25),
            },
            _ => Mutation::NoOp,
        })
        .collect()
}

impl ProgramState {
    pub fn apply(&mut self, m: &Mutation, version: u64) {
        match m {
            Mutation::Slide(idx) => {
                self.index = *idx;
                if let Some(shown) = &mut self.shown {
                    shown.index = *idx;
                    shown.step = *idx;
                    shown.file = format!("{:03}.png", idx + 1);
                }
            }
            Mutation::MediaAt(at) => {
                if let Some(media) = &mut self.media {
                    media.at = *at;
                }
            }
            Mutation::Freeze(v) => self.frozen = *v,
            Mutation::Take(v) => self.take = *v,
            Mutation::AirEvent(v) => self.air_event = v.clone(),
            Mutation::DeckSlides { idx, slides } => {
                if let Some(deck) = self.decks.get_mut(*idx) {
                    deck.slides = *slides;
                    deck.updated_at = 1_700_000_000.0 + version as f64;
                }
            }
            Mutation::NoOp => {}
        }
    }
}

/// Patch sent by the prototype; only populated fields are serialized.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgramPatch {
    pub v: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub index: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shown: Option<ShownPatch>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media: Option<MediaAtPatch>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frozen: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub take: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub air_event: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub deck_changes: Vec<DeckChange>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShownPatch {
    pub index: u32,
    pub step: u32,
    pub file: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaAtPatch {
    pub at: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckChange {
    pub idx: usize,
    pub slides: u32,
    pub updated_at: f64,
}

impl ProgramPatch {
    pub fn from_mutation(m: &Mutation, version: u64) -> Self {
        let mut p = Self {
            v: version,
            ..Default::default()
        };
        match m {
            Mutation::Slide(idx) => {
                p.index = Some(*idx);
                p.shown = Some(ShownPatch {
                    index: *idx,
                    step: *idx,
                    file: format!("{:03}.png", idx + 1),
                });
            }
            Mutation::MediaAt(at) => p.media = Some(MediaAtPatch { at: *at }),
            Mutation::Freeze(v) => p.frozen = Some(*v),
            Mutation::Take(v) => p.take = Some(*v),
            Mutation::AirEvent(v) => p.air_event = Some(v.clone()),
            Mutation::DeckSlides { idx, slides } => {
                p.deck_changes.push(DeckChange {
                    idx: *idx,
                    slides: *slides,
                    updated_at: 1_700_000_000.0 + version as f64,
                });
            }
            Mutation::NoOp => {}
        }
        p
    }

    /// Applies the patch to a full state (used by the equivalence test and by window replay).
    pub fn apply_to(&self, state: &mut ProgramState) {
        if let Some(idx) = self.index {
            state.index = idx;
        }
        if let Some(shown) = &self.shown {
            if let Some(s) = &mut state.shown {
                s.index = shown.index;
                s.step = shown.step;
                s.file = shown.file.clone();
            }
        }
        if let Some(media) = &self.media {
            if let Some(m) = &mut state.media {
                m.at = media.at;
            }
        }
        if let Some(v) = self.frozen {
            state.frozen = v;
        }
        if let Some(v) = self.take {
            state.take = v;
        }
        if let Some(v) = &self.air_event {
            state.air_event = v.clone();
        }
        for c in &self.deck_changes {
            if let Some(d) = state.decks.get_mut(c.idx) {
                d.slides = c.slides;
                d.updated_at = (self.v as f64) + 1_700_000_000.0;
            }
        }
    }
}

/// Posts one JSON string to `windows` windows; returns total UTF-8 bytes sent.
fn post_to_windows(text: &str, windows: usize, sink: &mut u64) -> usize {
    let mut bytes = 0usize;
    for _ in 0..windows {
        // WebView2 owns the message string: a per-window copy + UTF-16 conversion.
        let owned = text.to_owned();
        let utf16: Vec<u16> = owned.encode_utf16().collect();
        bytes += owned.len();
        *sink ^= hash_utf16(&utf16);
    }
    bytes
}

fn run_baseline(deck_count: usize, windows: usize, changes: &[Mutation], sink: &mut u64) -> usize {
    let mut state = ProgramState::new(deck_count);
    let mut bytes = 0usize;
    for (i, m) in changes.iter().enumerate() {
        state.apply(m, i as u64 + 1);
        let text = serde_json::to_string(&state).expect("serialize full state");
        bytes += post_to_windows(&text, windows, sink);
    }
    bytes
}

fn run_prototype(deck_count: usize, windows: usize, changes: &[Mutation], sink: &mut u64) -> usize {
    let mut state = ProgramState::new(deck_count);
    let mut bytes = 0usize;
    for (i, m) in changes.iter().enumerate() {
        let version = i as u64 + 1;
        state.apply(m, version);
        let text = if version % RESYNC_EVERY == 0 {
            serde_json::to_string(&state).expect("serialize resync state")
        } else {
            let patch = ProgramPatch::from_mutation(m, version);
            serde_json::to_string(&patch).expect("serialize patch")
        };
        bytes += post_to_windows(&text, windows, sink);
    }
    bytes
}

#[derive(Clone, Debug, Serialize)]
pub struct BroadcastCase {
    pub decks: usize,
    pub windows: usize,
    pub broadcasts: usize,
    pub baseline_us_per_broadcast: Stats,
    pub prototype_us_per_broadcast: Stats,
    pub baseline_total_us_1000: Stats,
    pub prototype_total_us_1000: Stats,
    pub baseline_bytes_sent: u64,
    pub prototype_bytes_sent: u64,
    pub baseline_allocs: u64,
    pub prototype_allocs: u64,
    pub baseline_alloc_bytes: u64,
    pub prototype_alloc_bytes: u64,
}

pub fn benchmark(warmup: usize, iterations: usize) -> Vec<BroadcastCase> {
    let changes = mutations(BROADCASTS, 50);
    let mut sink = 0u64;
    let mut cases = Vec::new();

    for &decks in &[1, 10, 50] {
        for &windows in &[1, 3, 5] {
            // Warmup runs outside the allocation counter.
            for _ in 0..warmup {
                run_baseline(decks, windows, &changes, &mut sink);
                run_prototype(decks, windows, &changes, &mut sink);
            }

            let base_per = bench_iterations(0, iterations, || {
                let scope = AllocScope::start();
                let t = Instant::now();
                let bytes = run_baseline(decks, windows, &changes, &mut sink);
                let elapsed = t.elapsed().as_secs_f64() * 1e6;
                let (allocs, alloc_bytes) = scope.finish();
                assert!(bytes > 0);
                assert!(allocs > 0 && alloc_bytes > 0);
                elapsed / BROADCASTS as f64
            });
            let proto_per = bench_iterations(0, iterations, || {
                let scope = AllocScope::start();
                let t = Instant::now();
                let bytes = run_prototype(decks, windows, &changes, &mut sink);
                let elapsed = t.elapsed().as_secs_f64() * 1e6;
                let (allocs, alloc_bytes) = scope.finish();
                assert!(bytes > 0);
                assert!(allocs > 0 && alloc_bytes > 0);
                elapsed / BROADCASTS as f64
            });

            // Separate measured runs for total/bytes/allocation counters (same code path).
            let base_total = bench_iterations(0, iterations, || {
                let scope = AllocScope::start();
                let t = Instant::now();
                let bytes = run_baseline(decks, windows, &changes, &mut sink);
                let elapsed = t.elapsed().as_secs_f64() * 1e6;
                let (allocs, _) = scope.finish();
                assert!(allocs > 0);
                black_box_u64(bytes as u64);
                elapsed
            });
            let proto_total = bench_iterations(0, iterations, || {
                let scope = AllocScope::start();
                let t = Instant::now();
                let bytes = run_prototype(decks, windows, &changes, &mut sink);
                let elapsed = t.elapsed().as_secs_f64() * 1e6;
                let (allocs, _) = scope.finish();
                assert!(allocs > 0);
                black_box_u64(bytes as u64);
                elapsed
            });

            let b_scope = AllocScope::start();
            let b_bytes = run_baseline(decks, windows, &changes, &mut sink);
            let (b_allocs, b_alloc_bytes) = b_scope.finish();
            let p_scope = AllocScope::start();
            let p_bytes = run_prototype(decks, windows, &changes, &mut sink);
            let (p_allocs, p_alloc_bytes) = p_scope.finish();

            black_box_u64(sink);
            eprintln!(
                "broadcast decks={decks} windows={windows}: base {:.2} us/op vs proto {:.2} us/op, bytes {} -> {}",
                base_per.median,
                proto_per.median,
                b_bytes,
                p_bytes
            );
            cases.push(BroadcastCase {
                decks,
                windows,
                broadcasts: BROADCASTS,
                baseline_us_per_broadcast: base_per,
                prototype_us_per_broadcast: proto_per,
                baseline_total_us_1000: base_total,
                prototype_total_us_1000: proto_total,
                baseline_bytes_sent: b_bytes as u64,
                prototype_bytes_sent: p_bytes as u64,
                baseline_allocs: b_allocs,
                prototype_allocs: p_allocs,
                baseline_alloc_bytes: b_alloc_bytes,
                prototype_alloc_bytes: p_alloc_bytes,
            });
        }
    }
    cases
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn full_state_roundtrip() {
        let s = ProgramState::new(10);
        let text = serde_json::to_string(&s).unwrap();
        let back: ProgramState = serde_json::from_str(&text).unwrap();
        assert_eq!(s, back);
    }

    #[test]
    fn patches_reconstruct_baseline_state() {
        let changes = mutations(200, 10);
        let mut baseline = ProgramState::new(10);
        let mut replayed = ProgramState::new(10);
        for (i, m) in changes.iter().enumerate() {
            baseline.apply(m, i as u64 + 1);
            let patch = ProgramPatch::from_mutation(m, i as u64 + 1);
            let text = serde_json::to_string(&patch).unwrap();
            let decoded: ProgramPatch = serde_json::from_str(&text).unwrap();
            decoded.apply_to(&mut replayed);
            assert_eq!(baseline, replayed, "mismatch at step {i}");
        }
    }

    #[test]
    fn patch_is_smaller_than_full_state() {
        let s = ProgramState::new(50);
        let full = serde_json::to_string(&s).unwrap();
        let patch = ProgramPatch::from_mutation(&Mutation::Slide(7), 3);
        let delta = serde_json::to_string(&patch).unwrap();
        assert!(delta.len() < full.len() / 10);
        assert!(serde_json::to_value(&patch).unwrap().get("deckChanges").is_none());
        assert_eq!(json!(3), serde_json::to_value(&patch).unwrap()["v"]);
    }
}
