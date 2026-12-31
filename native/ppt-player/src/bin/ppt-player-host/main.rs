//! Headless `.pptx` playback helper speaking the `ppt-bridge` JSON-lines protocol.
//!
//! Each open deck runs on its own thread with its own `Player`, triple-buffered BGRA shared memory
//! for pictures, and raw 48 kHz stereo float32 PCM audio pipe/socket. The stdin reader thread
//! answers `ping` directly unless any deck thread has been stuck for more than 5 seconds.

mod audio;
mod export;
mod pictures;
mod protocol;
mod show;

use std::collections::HashMap;
use std::io::{self, BufRead};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, mpsc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde_json::{Map, Value};

use protocol::{Request, Writer, bool_arg, f64_arg, i64_arg, parse_line, str_arg};
use show::{DeckCmd, DeckHandle, OpenParams, Sessions};

const HANG_LIMIT_MS: u64 = 5_000;
const SHUTDOWN_LIMIT_MS: u64 = 1_600;
const DEFAULT_WIDTH: i64 = 1920;
const DEFAULT_HEIGHT: i64 = 1080;

static START: OnceLock<Instant> = OnceLock::new();

/// Milliseconds since process start, always `>= 1` so `0` means idle.
pub fn clock_ms() -> u64 {
    let start = START.get_or_init(Instant::now);
    (start.elapsed().as_millis() as u64).saturating_add(1)
}

fn main() {
    let args: Vec<std::ffi::OsString> = std::env::args_os().collect();
    if args.get(1).is_some_and(|a| a == "export") {
        export::run(&args[2..]);
    }
    let _ = clock_ms();
    let writer = Writer::new();
    let sessions: Sessions = Arc::new(Mutex::new(HashMap::new()));
    let volume_bits = Arc::new(AtomicU32::new(1.0f32.to_bits()));
    let mut closing: Vec<JoinHandle<()>> = Vec::new();
    let mut next_token: u64 = 1;

    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some(req) = parse_line(trimmed) else {
            eprintln!("ppt-player-host: ignoring malformed line");
            continue;
        };
        closing.retain(|h| !h.is_finished());
        dispatch(req, &sessions, &volume_bits, &mut closing, &mut next_token, &writer);
    }

    // Stdin closed: stop every deck and exit within 2 seconds even if a deck thread is stuck.
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(SHUTDOWN_LIMIT_MS));
        std::process::exit(0);
    });

    let mut handles: Vec<JoinHandle<()>> = Vec::new();
    if let Ok(mut map) = sessions.lock() {
        for (_, mut h) in map.drain() {
            let _ = h.tx.send(DeckCmd::Close { id: None });
            if let Some(j) = h.join.take() {
                handles.push(j);
            }
        }
    }
    handles.extend(closing);
    for j in handles {
        let _ = j.join();
    }
}

fn dispatch(
    req: Request,
    sessions: &Sessions,
    volume_bits: &Arc<AtomicU32>,
    closing: &mut Vec<JoinHandle<()>>,
    next_token: &mut u64,
    writer: &Writer,
) {
    match req.cmd.as_str() {
        "ping" => handle_ping(&req.id, sessions, writer),
        "open" => handle_open(req, sessions, volume_bits, closing, next_token, writer),
        "start" => send_deck_cmd(&req, sessions, writer, |id| DeckCmd::Start { id }),
        "next" => send_deck_cmd(&req, sessions, writer, |id| DeckCmd::Next { id }),
        "prev" => send_deck_cmd(&req, sessions, writer, |id| DeckCmd::Prev { id }),
        "goto" => {
            let Some(index) = i64_arg(&req.args, "index") else {
                writer.reply_err(&req.id, "args", "Goto needs a slide index.");
                return;
            };
            send_deck_cmd(&req, sessions, writer, |id| DeckCmd::Goto { id, index });
        }
        "close" => {
            let deck_id = str_arg(&req.args, "deckId").unwrap_or("");
            let removed = sessions.lock().ok().and_then(|mut map| map.remove(deck_id));
            match removed {
                Some(mut h) => {
                    if h.tx.send(DeckCmd::Close { id: Some(req.id.clone()) }).is_err() {
                        writer.reply_ok(&req.id, Map::new());
                    }
                    if let Some(j) = h.join.take() {
                        closing.push(j);
                    }
                }
                None => writer.reply_ok(&req.id, Map::new()),
            }
        }
        "move" | "moveMirror" => writer.reply_ok(&req.id, Map::new()),
        "setVolume" => {
            let volume = f64_arg(&req.args, "volume").unwrap_or(1.0).clamp(0.0, 1.0) as f32;
            let muted = bool_arg(&req.args, "muted").unwrap_or(false);
            let target = if muted { 0.0 } else { volume };
            volume_bits.store(target.to_bits(), Ordering::Release);
            let mut fields = Map::new();
            fields.insert("applied".into(), Value::String("samples".into()));
            writer.reply_ok(&req.id, fields);
        }
        "restoreVolume" => {
            volume_bits.store(1.0f32.to_bits(), Ordering::Release);
            let mut fields = Map::new();
            fields.insert("applied".into(), Value::String("samples".into()));
            writer.reply_ok(&req.id, fields);
        }
        "edit" => {
            writer.reply_err(&req.id, "unknown", "Editing is not supported by this player.");
        }
        _ => {
            writer.reply_err(&req.id, "unknown", "Unknown command.");
        }
    }
}

fn handle_ping(id: &Value, sessions: &Sessions, writer: &Writer) {
    let now = clock_ms();
    let mut any_busy = false;
    if let Ok(map) = sessions.lock() {
        for h in map.values() {
            let since = h.busy_since_ms.load(Ordering::Acquire);
            if since != 0 {
                any_busy = true;
                if now.saturating_sub(since) > HANG_LIMIT_MS {
                    return; // Stuck deck thread: withhold reply to signal a hang.
                }
            }
        }
    }
    let mut fields = Map::new();
    fields.insert("busy".into(), Value::Bool(any_busy));
    writer.reply_ok(id, fields);
}

fn parse_dim(args: &Map<String, Value>, key: &str, default: i64) -> Option<u32> {
    let raw = if args.contains_key(key) {
        i64_arg(args, key)?
    } else {
        default
    };
    let max = i64::from(deckcraft_render::MAX_SIDE);
    if (1..=max).contains(&raw) {
        Some(raw as u32)
    } else {
        None
    }
}

fn handle_open(
    req: Request,
    sessions: &Sessions,
    volume_bits: &Arc<AtomicU32>,
    closing: &mut Vec<JoinHandle<()>>,
    next_token: &mut u64,
    writer: &Writer,
) {
    let deck_id = str_arg(&req.args, "deckId").unwrap_or("").to_string();
    let file = str_arg(&req.args, "file").unwrap_or("").to_string();
    if deck_id.is_empty() || file.is_empty() {
        writer.reply_err(&req.id, "args", "Open needs a deck ID and a presentation file.");
        return;
    }
    let (Some(width), Some(height)) = (
        parse_dim(&req.args, "width", DEFAULT_WIDTH),
        parse_dim(&req.args, "height", DEFAULT_HEIGHT),
    ) else {
        writer.reply_err(&req.id, "args", "Width and height must be positive pixel sizes.");
        return;
    };
    let hold = bool_arg(&req.args, "hold").unwrap_or(false);

    let token = *next_token;
    *next_token = next_token.wrapping_add(1);

    let (tx, rx) = mpsc::channel();
    let busy_since_ms = Arc::new(AtomicU64::new(clock_ms()));

    // Insert before spawning so a fast failure on the worker thread can cleanly remove itself
    // without racing the insert.
    let prev_join = if let Ok(mut map) = sessions.lock() {
        let prev = map.remove(&deck_id).and_then(|mut old| {
            let _ = old.tx.send(DeckCmd::Close { id: None });
            old.join.take()
        });
        map.insert(
            deck_id.clone(),
            DeckHandle { token, tx: tx.clone(), busy_since_ms: Arc::clone(&busy_since_ms), join: None },
        );
        prev
    } else {
        None
    };

    let params = OpenParams {
        id: req.id.clone(),
        deck_id: deck_id.clone(),
        file,
        width,
        height,
        hold,
        volume_bits: Arc::clone(volume_bits),
        token,
        prev_join,
    };
    let thread_tx = tx;
    let thread_busy = busy_since_ms;
    let thread_sessions = Arc::clone(sessions);
    let thread_writer = writer.clone();

    let spawned = std::thread::Builder::new()
        .name(format!("ppt-host-deck-{token}"))
        .spawn(move || {
            show::run_deck(params, rx, thread_tx, thread_busy, thread_sessions, thread_writer);
        });

    match spawned {
        Ok(join) => {
            let mut leftover = Some(join);
            if let Ok(mut map) = sessions.lock()
                && let Some(h) = map.get_mut(&deck_id)
                && h.token == token
            {
                h.join = leftover.take();
            }
            if let Some(j) = leftover {
                // Worker already finished (e.g. failed open) and removed its session entry.
                closing.push(j);
            }
        }
        Err(e) => {
            if let Ok(mut map) = sessions.lock()
                && map.get(&deck_id).is_some_and(|h| h.token == token)
            {
                map.remove(&deck_id);
            }
            writer.reply_err(
                &req.id,
                "error",
                &format!("Could not start a thread for this deck: {e}"),
            );
        }
    }
}

fn send_deck_cmd(
    req: &Request,
    sessions: &Sessions,
    writer: &Writer,
    make: impl FnOnce(Value) -> DeckCmd,
) {
    let deck_id = str_arg(&req.args, "deckId").unwrap_or("");
    let tx = sessions
        .lock()
        .ok()
        .and_then(|map| map.get(deck_id).map(|h| h.tx.clone()));
    match tx {
        Some(tx) => {
            if tx.send(make(req.id.clone())).is_err() {
                writer.reply_err(
                    &req.id,
                    "nosession",
                    "This slide show is not open. Take the deck again.",
                );
            }
        }
        None => writer.reply_err(
            &req.id,
            "nosession",
            "This slide show is not open. Take the deck again.",
        ),
    }
}
