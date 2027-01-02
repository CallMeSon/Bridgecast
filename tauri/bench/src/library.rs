//! Target 3: Library metadata I/O.
//!
//! Baseline mirrors `tauri/src-tauri/src/library.rs` + `settings::write_json_atomic`: on every deck
//! change, atomically rewrite the full pretty-printed `events.json` AND the changed
//! `decks/<id>/deck.json` (unique `.tmp` file + rename).
//! Prototype writes only the changed `deck.json` atomically, appends a compact JSONL journal entry
//! for crash recovery/ordering, and compacts (`events.json` full rewrite + journal truncation)
//! every `COMPACT_EVERY` changes.

use serde::Serialize;
use serde_json::{Value, json};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

use crate::stats::{Stats, black_box_u64, ms_since};

const CHANGES: usize = 100;
const COMPACT_EVERY: u64 = 32;
static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn atomic_write_json(path: &Path, data: &Value) -> u64 {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create parent");
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data");
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_file_name(format!("{name}.{seq}.tmp"));
    let text = serde_json::to_string_pretty(data).expect("pretty json");
    let bytes = text.len() as u64;
    fs::write(&tmp, text).expect("write tmp");
    fs::rename(&tmp, path).expect("rename tmp");
    bytes
}

fn make_state(deck_count: usize) -> (Vec<Value>, Vec<Value>) {
    let decks: Vec<Value> = (0..deck_count)
        .map(|i| {
            let slides: Vec<Value> = (0..20)
                .map(|s| {
                    json!({
                        "name": format!("{:03}.png", s + 1),
                        "file": format!("decks/deck-{i:04}/slides/{:03}.png", s + 1),
                        "thumb": format!("thumbs/deck-{i:04}/{:03}.jpg", s + 1),
                        "duration": 0,
                        "notes": ""
                    })
                })
                .collect();
            json!({
                "id": format!("deck-{i:04}-a1b2c3d4"),
                "name": format!("Service {i:02} — Sunday Worship"),
                "eventId": "event-0001",
                "source": "pptx",
                "playback": "native",
                "createdAt": 1_700_000_000.0,
                "updatedAt": 1_700_000_000.0,
                "audio": { "volume": 100, "muted": false },
                "slides": slides
            })
        })
        .collect();
    let deck_ids: Vec<Value> = decks
        .iter()
        .map(|d| Value::String(d["id"].as_str().unwrap().into()))
        .collect();
    let events = vec![json!({
        "id": "event-0001",
        "name": "Sunday Service",
        "deckIds": deck_ids,
        "createdAt": 1_700_000_000.0,
        "lastOpened": 1_700_000_000.0,
        "outputs": { "hdmi": true, "omt": true, "ndi": false }
    })];
    (events, decks)
}

/// Deterministic mutation: touches one deck's name/slide/audio and the event's lastOpened.
fn apply_change(events: &mut [Value], decks: &mut [Value], i: usize) -> usize {
    let idx = i % decks.len();
    let deck = &mut decks[idx];
    let ts = 1_700_000_000.0 + i as f64;
    deck["name"] = Value::String(format!("Service {idx:02} — Revision {i:03}"));
    deck["updatedAt"] = json!(ts);
    deck["slides"][i % 20]["duration"] = json!(i % 7);
    deck["audio"]["volume"] = json!(80 + i % 40);
    events[0]["lastOpened"] = json!(ts);
    idx
}

fn deck_path(root: &Path, id: &str) -> PathBuf {
    root.join("decks").join(id).join("deck.json")
}

fn seed_library(root: &Path, events: &[Value], decks: &[Value]) {
    fs::create_dir_all(root).expect("create library root");
    atomic_write_json(&root.join("events.json"), &Value::Array(events.to_vec()));
    for d in decks {
        let id = d["id"].as_str().unwrap();
        atomic_write_json(&deck_path(root, id), d);
    }
}

fn run_baseline(root: &Path, events: &mut [Value], decks: &mut [Value]) -> (f64, u64, Vec<f64>) {
    let mut bytes = 0u64;
    let mut per_change = Vec::with_capacity(CHANGES);
    let start = Instant::now();
    for i in 0..CHANGES {
        let t = Instant::now();
        let idx = apply_change(events, decks, i);
        bytes += atomic_write_json(&root.join("events.json"), &Value::Array(events.to_vec()));
        bytes += atomic_write_json(&deck_path(root, decks[idx]["id"].as_str().unwrap()), &decks[idx]);
        per_change.push(ms_since(t) * 1000.0); // microseconds per change
    }
    (ms_since(start), bytes, per_change)
}

fn run_prototype(root: &Path, events: &mut [Value], decks: &mut [Value]) -> (f64, u64, Vec<f64>) {
    let journal = root.join("journal.jsonl");
    let mut bytes = 0u64;
    let mut per_change = Vec::with_capacity(CHANGES);
    let start = Instant::now();
    for i in 0..CHANGES {
        let t = Instant::now();
        let idx = apply_change(events, decks, i);
        let deck = &decks[idx];
        let id = deck["id"].as_str().unwrap();
        // Per-deck incremental atomic write.
        bytes += atomic_write_json(&deck_path(root, id), deck);
        // Compact JSONL journal line: enough to replay the change onto the last snapshot.
        let line = serde_json::to_string(&json!({
            "op": "deck",
            "rev": i + 1,
            "id": id,
            "name": deck["name"],
            "updatedAt": deck["updatedAt"],
            "slideIdx": i % 20,
            "duration": deck["slides"][i % 20]["duration"],
            "volume": deck["audio"]["volume"],
            "lastOpened": events[0]["lastOpened"]
        }))
        .expect("journal line");
        let mut line = line;
        line.push('\n');
        let mut f = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&journal)
            .expect("open journal");
        f.write_all(line.as_bytes()).expect("append journal");
        bytes += line.len() as u64;
        drop(f);
        // Periodic compaction: rewrite events.json and truncate the journal.
        if (i as u64 + 1) % COMPACT_EVERY == 0 {
            bytes += atomic_write_json(&root.join("events.json"), &Value::Array(events.to_vec()));
            fs::write(&journal, "").expect("truncate journal");
        }
        per_change.push(ms_since(t) * 1000.0);
    }
    (ms_since(start), bytes, per_change)
}

/// Effective state = materialized files + replay of any uncompacted journal lines.
#[cfg(test)]
fn load_effective(root: &Path) -> (Value, Vec<Value>) {
    let mut events: Value =
        serde_json::from_str(&fs::read_to_string(root.join("events.json")).unwrap()).unwrap();
    let mut by_id = std::collections::HashMap::new();
    for entry in fs::read_dir(root.join("decks")).unwrap() {
        let p = entry.unwrap().path().join("deck.json");
        let d: Value = serde_json::from_str(&fs::read_to_string(p).unwrap()).unwrap();
        by_id.insert(d["id"].as_str().unwrap().to_string(), d);
    }
    let journal = root.join("journal.jsonl");
    if journal.exists() {
        for line in fs::read_to_string(journal).unwrap().lines() {
            if line.is_empty() {
                continue;
            }
            let v: Value = serde_json::from_str(line).unwrap();
            let d = by_id.get_mut(v["id"].as_str().unwrap()).unwrap();
            d["name"] = v["name"].clone();
            d["updatedAt"] = v["updatedAt"].clone();
            d["slides"][v["slideIdx"].as_u64().unwrap() as usize]["duration"] = v["duration"].clone();
            d["audio"]["volume"] = v["volume"].clone();
            events[0]["lastOpened"] = v["lastOpened"].clone();
        }
    }
    let mut decks: Vec<Value> = by_id.into_values().collect();
    decks.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    (events, decks)
}

#[derive(Clone, Debug, Serialize)]
pub struct LibraryCase {
    pub decks: usize,
    pub changes: usize,
    pub baseline_ms_per_change: Stats,
    pub prototype_ms_per_change: Stats,
    pub baseline_total_ms: Stats,
    pub prototype_total_ms: Stats,
    pub baseline_per_change_p95_us: f64,
    pub prototype_per_change_p95_us: f64,
    pub baseline_bytes_written: u64,
    pub prototype_bytes_written: u64,
}

pub fn benchmark(warmup: usize, iterations: usize) -> Vec<LibraryCase> {
    let base = std::env::temp_dir().join("bridgecast-bench-library");
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(&base).expect("create bench temp dir");
    let mut cases = Vec::new();

    for &deck_count in &[10, 50, 200] {
        let (seed_events, seed_decks) = make_state(deck_count);
        let mut base_totals = Vec::with_capacity(iterations);
        let mut proto_totals = Vec::with_capacity(iterations);
        let mut base_per_op = Vec::new();
        let mut proto_per_op = Vec::new();
        let mut base_bytes = 0u64;
        let mut proto_bytes = 0u64;

        let runs = warmup + iterations;
        for run in 0..runs {
            let b_root = base.join(format!("d{deck_count}-base-{run}"));
            let p_root = base.join(format!("d{deck_count}-proto-{run}"));
            seed_library(&b_root, &seed_events, &seed_decks);
            seed_library(&p_root, &seed_events, &seed_decks);
            let (mut be, mut bd) = make_state(deck_count);
            let (mut pe, mut pd) = make_state(deck_count);

            let b = run_baseline(&b_root, &mut be, &mut bd);
            let p = run_prototype(&p_root, &mut pe, &mut pd);
            assert_eq!(be, pe);
            assert_eq!(bd, pd);
            if run >= warmup {
                base_totals.push(b.0);
                proto_totals.push(p.0);
                base_bytes = b.1;
                proto_bytes = p.1;
                base_per_op.extend(b.2);
                proto_per_op.extend(p.2);
            }
            let _ = fs::remove_dir_all(&b_root);
            let _ = fs::remove_dir_all(&p_root);
        }
        black_box_u64(base_bytes ^ proto_bytes);
        // Samples are already in microseconds per change.
        let per_op_base = base_per_op.clone();
        let per_op_proto = proto_per_op.clone();
        let base_stats = Stats::from_samples(base_totals.iter().map(|v| v / CHANGES as f64).collect());
        let proto_stats = Stats::from_samples(proto_totals.iter().map(|v| v / CHANGES as f64).collect());

        cases.push(LibraryCase {
            decks: deck_count,
            changes: CHANGES,
            baseline_ms_per_change: base_stats.clone(),
            prototype_ms_per_change: proto_stats.clone(),
            baseline_total_ms: Stats::from_samples(base_totals),
            prototype_total_ms: Stats::from_samples(proto_totals),
            baseline_per_change_p95_us: Stats::from_samples(per_op_base).p95,
            prototype_per_change_p95_us: Stats::from_samples(per_op_proto).p95,
            baseline_bytes_written: base_bytes,
            prototype_bytes_written: proto_bytes,
        });
        eprintln!(
            "library decks={deck_count}: base {:.3} ms/change ({} B) vs proto {:.3} ms/change ({} B)",
            base_stats.median, base_bytes, proto_stats.median, proto_bytes
        );
    }
    let _ = fs::remove_dir_all(&base);
    cases
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn baseline_and_prototype_effective_state_match() {
        let base = std::env::temp_dir().join("bridgecast-bench-library-test");
        let _ = fs::remove_dir_all(&base);
        let (events, decks) = make_state(10);
        let b_root = base.join("base");
        let p_root = base.join("proto");
        seed_library(&b_root, &events, &decks);
        seed_library(&p_root, &events, &decks);
        let (mut be, mut bd) = make_state(10);
        let (mut pe, mut pd) = make_state(10);
        run_baseline(&b_root, &mut be, &mut bd);
        run_prototype(&p_root, &mut pe, &mut pd);
        assert_eq!(load_effective(&b_root), load_effective(&p_root));
        assert_eq!(be, pe);
        assert_eq!(bd, pd);
        let _ = fs::remove_dir_all(&base);
    }
}
