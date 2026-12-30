//! Per-deck worker thread: owns one `Player`, its shared-memory pictures and its audio pipe.
//!
//! Each open deck runs independently so a slow or panicking deck never blocks other decks or
//! `ping`. Panics are caught, reported as an `error` event for that deck, and its last picture
//! stays readable in shared memory until `close` or process exit.

use std::collections::HashMap;
use std::io::ErrorKind;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use ppt_player::{Player, PlayerError, StepOutcome};
use serde_json::{Map, Value};

use crate::audio::{AudioPipe, CHUNK_FRAMES, SAMPLE_RATE};
use crate::clock_ms;
use crate::pictures::Pictures;
use crate::protocol::Writer;

const FRAME_PERIOD: Duration = Duration::from_nanos(16_666_667); // 60 fps
const AUDIO_LEAD_SECS: f64 = 0.02; // stay 20-40 ms ahead of the picture (< 100 ms limit)
const CHUNK_SECS: f64 = CHUNK_FRAMES as f64 / SAMPLE_RATE as f64;
const BROKEN_MSG: &str = "This slide show stopped because of an error. Take the deck again.";

pub enum DeckCmd {
    Start { id: Value },
    Next { id: Value },
    Prev { id: Value },
    Goto { id: Value, index: i64 },
    AudioConnected,
    Close { id: Option<Value> },
}

pub struct DeckHandle {
    pub token: u64,
    pub tx: Sender<DeckCmd>,
    pub busy_since_ms: Arc<AtomicU64>,
    pub join: Option<JoinHandle<()>>,
}

pub type Sessions = Arc<Mutex<HashMap<String, DeckHandle>>>;

pub struct OpenParams {
    pub id: Value,
    pub deck_id: String,
    pub file: String,
    pub width: u32,
    pub height: u32,
    pub hold: bool,
    pub volume_bits: Arc<AtomicU32>,
    pub token: u64,
    pub prev_join: Option<JoinHandle<()>>,
}

struct BusyGuard(Arc<AtomicU64>);

impl BusyGuard {
    fn enter(slot: &Arc<AtomicU64>) -> Self {
        slot.store(clock_ms(), Ordering::Release);
        Self(Arc::clone(slot))
    }
}

impl Drop for BusyGuard {
    fn drop(&mut self) {
        self.0.store(0, Ordering::Release);
    }
}

pub fn run_deck(
    mut params: OpenParams,
    rx: Receiver<DeckCmd>,
    tx: Sender<DeckCmd>,
    busy_since_ms: Arc<AtomicU64>,
    sessions: Sessions,
    writer: Writer,
) {
    if let Some(prev) = params.prev_join.take() {
        let _ = prev.join();
    }

    let opened = {
        let _busy = BusyGuard::enter(&busy_since_ms);
        catch_unwind(AssertUnwindSafe(|| open_deck(&params, &tx, &writer)))
    };

    let (mut player, mut pictures, audio, mut last_pos) = match opened {
        Ok(Ok(parts)) => parts,
        Ok(Err((code, msg))) => {
            remove_if_same(&sessions, &params.deck_id, params.token);
            writer.reply_err(&params.id, code, &msg);
            drain_after_failed_open(&rx, &writer);
            return;
        }
        Err(_) => {
            remove_if_same(&sessions, &params.deck_id, params.token);
            writer.reply_err(
                &params.id,
                "error",
                "This presentation stopped unexpectedly while opening.",
            );
            drain_after_failed_open(&rx, &writer);
            return;
        }
    };

    let deck_id = params.deck_id;
    let width = params.width;
    let height = params.height;
    let volume_bits = params.volume_bits;
    let panic_on_next = std::env::var("PPT_PLAYER_HOST_TEST_PANIC_DECK")
        .ok()
        .is_some_and(|v| v == deck_id);

    let mut held = params.hold;
    let mut step_origin = Instant::now();
    let mut audio_cursor_samples: u64 = 0;
    let mut seen_audio_gen: u64 = 0;
    let mut current_gain = load_gain(&volume_bits);
    let mut next_frame_at =
        (!held && player.is_moving(0.0)).then(|| step_origin + FRAME_PERIOD);
    let mut next_audio_at = audio.is_connected().then(Instant::now);

    loop {
        let auto_at = if held {
            None
        } else {
            auto_advance_at(&player, step_origin, Instant::now())
        };
        let deadline = earliest_deadline(next_frame_at, next_audio_at, auto_at);

        let msg = match deadline {
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
            Some(at) => rx.recv_timeout(at.saturating_duration_since(Instant::now())),
        };

        match msg {
            Ok(DeckCmd::Close { id }) => {
                drop(player);
                drop(audio);
                drop(pictures);
                if let Some(id) = id {
                    writer.reply_ok(&id, Map::new());
                }
                return;
            }
            Err(RecvTimeoutError::Disconnected) => {
                drop(player);
                drop(audio);
                drop(pictures);
                return;
            }
            Ok(DeckCmd::AudioConnected) => {
                next_audio_at = Some(Instant::now());
            }
            Ok(DeckCmd::Start { id }) => {
                let res = {
                    let _busy = BusyGuard::enter(&busy_since_ms);
                    catch_unwind(AssertUnwindSafe(|| {
                        if held {
                            held = false;
                            start_clock(
                                &mut player,
                                &audio,
                                &volume_bits,
                                &mut current_gain,
                                &mut step_origin,
                                &mut audio_cursor_samples,
                                &mut seen_audio_gen,
                                &mut next_frame_at,
                                &mut next_audio_at,
                            );
                        }
                        writer.reply_ok(&id, Map::new());
                    }))
                };
                if res.is_err() {
                    writer.reply_err(&id, "error", BROKEN_MSG);
                    writer.emit_error(&deck_id, BROKEN_MSG);
                    drop(player);
                    drop(audio);
                    broken_loop(rx, pictures, &writer);
                    return;
                }
            }
            Ok(cmd @ (DeckCmd::Next { .. } | DeckCmd::Prev { .. } | DeckCmd::Goto { .. })) => {
                let req_id = match &cmd {
                    DeckCmd::Next { id } | DeckCmd::Prev { id } | DeckCmd::Goto { id, .. } => {
                        id.clone()
                    }
                    _ => unreachable!(),
                };
                let res = {
                    let _busy = BusyGuard::enter(&busy_since_ms);
                    catch_unwind(AssertUnwindSafe(|| {
                        handle_nav(
                            cmd,
                            panic_on_next,
                            &deck_id,
                            width,
                            height,
                            &mut held,
                            &mut player,
                            &mut pictures,
                            &audio,
                            &volume_bits,
                            &mut current_gain,
                            &mut step_origin,
                            &mut audio_cursor_samples,
                            &mut seen_audio_gen,
                            &mut last_pos,
                            &mut next_frame_at,
                            &mut next_audio_at,
                            &writer,
                        )
                    }))
                };
                if res.is_err() {
                    writer.reply_err(&req_id, "error", BROKEN_MSG);
                    writer.emit_error(&deck_id, BROKEN_MSG);
                    drop(player);
                    drop(audio);
                    broken_loop(rx, pictures, &writer);
                    return;
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
        }

        // Run due timers (auto-advance, animation/video frame, audio pump).
        let now = Instant::now();
        let auto_due =
            !held && auto_advance_at(&player, step_origin, now).is_some_and(|at| now >= at);
        let frame_due = !held && next_frame_at.is_some_and(|at| now >= at);
        let audio_due = next_audio_at.is_some_and(|at| now >= at);

        if auto_due || frame_due || audio_due {
            let tick = {
                let _busy = BusyGuard::enter(&busy_since_ms);
                catch_unwind(AssertUnwindSafe(|| {
                    if auto_due {
                        let t = step_origin.elapsed().as_secs_f64();
                        if !player.at_last_step() && player.auto_advance(t) != StepOutcome::None {
                            on_step_changed(
                                &deck_id,
                                width,
                                height,
                                &mut player,
                                &mut pictures,
                                &audio,
                                &volume_bits,
                                &mut current_gain,
                                &mut step_origin,
                                &mut audio_cursor_samples,
                                &mut seen_audio_gen,
                                &mut last_pos,
                                &mut next_frame_at,
                                &mut next_audio_at,
                                &writer,
                            );
                        }
                    }

                    if !held && next_frame_at.is_some_and(|at| Instant::now() >= at) {
                        let t = step_origin.elapsed().as_secs_f64();
                        let frame = player.render_frame(t, width, height);
                        let number = pictures.write_frame(&frame);
                        writer.emit_picture(&deck_id, number);
                        if player.is_moving(t) {
                            let base = next_frame_at.unwrap_or_else(Instant::now);
                            next_frame_at = Some((base + FRAME_PERIOD).max(Instant::now()));
                        } else {
                            next_frame_at = None;
                        }
                    }

                    if audio.is_connected() {
                        if next_audio_at.is_none_or(|at| Instant::now() >= at) {
                            next_audio_at = pump_audio(
                                &mut player,
                                &audio,
                                held,
                                &volume_bits,
                                &mut current_gain,
                                step_origin,
                                &mut audio_cursor_samples,
                                &mut seen_audio_gen,
                            );
                        }
                    } else {
                        next_audio_at = None;
                    }
                }))
            };
            if tick.is_err() {
                writer.emit_error(&deck_id, BROKEN_MSG);
                drop(player);
                drop(audio);
                broken_loop(rx, pictures, &writer);
                return;
            }
        }
    }
}

type OpenedDeck = (Player, Pictures, AudioPipe, (usize, usize, usize));

fn open_deck(
    params: &OpenParams,
    tx: &Sender<DeckCmd>,
    writer: &Writer,
) -> Result<OpenedDeck, (&'static str, String)> {
    let path = Path::new(&params.file);
    let mut player = Player::open(path).map_err(|e| match e {
        PlayerError::Io(io_err) if io_err.kind() == ErrorKind::NotFound => (
            "notfound",
            "The presentation file was not found. Import the deck again.".to_string(),
        ),
        PlayerError::Encrypted => (
            "password",
            "This presentation has a password. Remove it in PowerPoint, then import again."
                .to_string(),
        ),
        PlayerError::Io(_) | PlayerError::Import(_) => (
            "open",
            "This presentation could not be opened. Check that the file is a valid PPTX."
                .to_string(),
        ),
    })?;

    if player.slide_count() == 0 || player.position().ended {
        return Err(("open", "This presentation has no visible slides.".to_string()));
    }

    let mut pictures = Pictures::create(params.width, params.height).map_err(|e| {
        ("error", format!("Could not prepare shared memory for slide pictures: {e}"))
    })?;

    let tx_audio = tx.clone();
    let audio = AudioPipe::start(move || {
        let _ = tx_audio.send(DeckCmd::AudioConnected);
    })
    .map_err(|e| ("error", format!("Could not start the slide audio pipe: {e}")))?;

    // First picture must be in shared memory before `open` answers.
    let first_frame = player.render_frame(0.0, params.width, params.height);
    let pic_number = pictures.write_frame(&first_frame);

    let report = serde_json::to_value(player.report()).unwrap_or(Value::Null);
    let mut fields = Map::new();
    fields.insert("slides".into(), Value::from(player.slide_count()));
    fields.insert("audio".into(), Value::String("pipe".into()));
    fields.insert("audioPipe".into(), Value::String(audio.path().into()));
    fields.insert(
        "pictures".into(),
        Value::String(pictures.path().to_string_lossy().into_owned()),
    );
    fields.insert("report".into(), report);
    writer.reply_ok(&params.id, fields);

    let pos = current_pos(&player);
    writer.emit_position(&params.deck_id, pos.0, pos.1, pos.2);
    writer.emit_picture(&params.deck_id, pic_number);

    Ok((player, pictures, audio, pos))
}

#[allow(clippy::too_many_arguments)]
fn handle_nav(
    cmd: DeckCmd,
    panic_on_next: bool,
    deck_id: &str,
    width: u32,
    height: u32,
    held: &mut bool,
    player: &mut Player,
    pictures: &mut Pictures,
    audio: &AudioPipe,
    volume_bits: &AtomicU32,
    current_gain: &mut f32,
    step_origin: &mut Instant,
    audio_cursor_samples: &mut u64,
    seen_audio_gen: &mut u64,
    last_pos: &mut (usize, usize, usize),
    next_frame_at: &mut Option<Instant>,
    next_audio_at: &mut Option<Instant>,
    writer: &Writer,
) {
    let (id, changed) = match cmd {
        DeckCmd::Next { id } => {
            if panic_on_next {
                panic!("forced test panic for deck {deck_id}");
            }
            if player.at_last_step() {
                (id, false)
            } else {
                let outcome = player.next();
                (id, outcome != StepOutcome::None)
            }
        }
        DeckCmd::Prev { id } => {
            if player.at_first_step() {
                (id, false)
            } else {
                let outcome = player.back();
                (id, outcome != StepOutcome::None)
            }
        }
        DeckCmd::Goto { id, index } => {
            if index < 0 || (index as usize) >= player.slide_count() {
                writer.reply_err(&id, "range", "That slide does not exist in this deck.");
                return;
            }
            let outcome = player.goto(index as usize);
            (id, outcome != StepOutcome::None)
        }
        _ => return,
    };

    if changed {
        *held = false;
        on_step_changed(
            deck_id,
            width,
            height,
            player,
            pictures,
            audio,
            volume_bits,
            current_gain,
            step_origin,
            audio_cursor_samples,
            seen_audio_gen,
            last_pos,
            next_frame_at,
            next_audio_at,
            writer,
        );
    } else if *held {
        // First navigation command on a held deck starts its clock even if position stayed put.
        *held = false;
        start_clock(
            player,
            audio,
            volume_bits,
            current_gain,
            step_origin,
            audio_cursor_samples,
            seen_audio_gen,
            next_frame_at,
            next_audio_at,
        );
    }
    writer.reply_ok(&id, Map::new());
}

#[allow(clippy::too_many_arguments)]
fn start_clock(
    player: &mut Player,
    audio: &AudioPipe,
    volume_bits: &AtomicU32,
    current_gain: &mut f32,
    step_origin: &mut Instant,
    audio_cursor_samples: &mut u64,
    seen_audio_gen: &mut u64,
    next_frame_at: &mut Option<Instant>,
    next_audio_at: &mut Option<Instant>,
) {
    *step_origin = Instant::now();
    *audio_cursor_samples = 0;
    *seen_audio_gen = audio.conn_gen();
    *current_gain = load_gain(volume_bits);
    audio.clear_queue();
    *next_frame_at = player.is_moving(0.0).then(|| *step_origin + FRAME_PERIOD);
    *next_audio_at = if audio.is_connected() {
        pump_audio(
            player,
            audio,
            false,
            volume_bits,
            current_gain,
            *step_origin,
            audio_cursor_samples,
            seen_audio_gen,
        )
    } else {
        None
    };
}

#[allow(clippy::too_many_arguments)]
fn on_step_changed(
    deck_id: &str,
    width: u32,
    height: u32,
    player: &mut Player,
    pictures: &mut Pictures,
    audio: &AudioPipe,
    volume_bits: &AtomicU32,
    current_gain: &mut f32,
    step_origin: &mut Instant,
    audio_cursor_samples: &mut u64,
    seen_audio_gen: &mut u64,
    last_pos: &mut (usize, usize, usize),
    next_frame_at: &mut Option<Instant>,
    next_audio_at: &mut Option<Instant>,
    writer: &Writer,
) {
    let frame = player.render_frame(0.0, width, height);
    let number = pictures.write_frame(&frame);
    // Start the shared picture + audio clock at the moment the t=0 picture is published.
    *step_origin = Instant::now();
    *audio_cursor_samples = 0;
    *seen_audio_gen = audio.conn_gen();
    *current_gain = load_gain(volume_bits);
    audio.clear_queue();
    writer.emit_picture(deck_id, number);

    let pos = current_pos(player);
    if pos != *last_pos {
        *last_pos = pos;
        writer.emit_position(deck_id, pos.0, pos.1, pos.2);
    }

    *next_frame_at = player.is_moving(0.0).then(|| *step_origin + FRAME_PERIOD);
    *next_audio_at = if audio.is_connected() {
        pump_audio(
            player,
            audio,
            false,
            volume_bits,
            current_gain,
            *step_origin,
            audio_cursor_samples,
            seen_audio_gen,
        )
    } else {
        None
    };
}

fn load_gain(volume_bits: &AtomicU32) -> f32 {
    f32::from_bits(volume_bits.load(Ordering::Acquire))
}

/// Applies a linear gain ramp across one 10 ms stereo block so volume or mute changes never click.
fn apply_gain_ramp(samples: &mut [f32], from: f32, to: f32) -> f32 {
    let frames = samples.len() / 2;
    if frames == 0 {
        return from;
    }
    if (to - from).abs() <= f32::EPSILON {
        if to == 0.0 {
            samples.fill(0.0);
        } else if (to - 1.0).abs() > f32::EPSILON {
            for s in samples.iter_mut() {
                *s *= to;
            }
        }
        return to;
    }
    let inv = 1.0 / frames as f32;
    let delta = to - from;
    for i in 0..frames {
        let g = from + delta * ((i + 1) as f32 * inv);
        samples[i * 2] *= g;
        samples[i * 2 + 1] *= g;
    }
    to
}

#[allow(clippy::too_many_arguments)]
fn pump_audio(
    player: &mut Player,
    audio: &AudioPipe,
    held: bool,
    volume_bits: &AtomicU32,
    current_gain: &mut f32,
    step_origin: Instant,
    cursor_samples: &mut u64,
    seen_audio_gen: &mut u64,
) -> Option<Instant> {
    if !audio.is_connected() {
        return None;
    }
    let show_t = step_origin.elapsed().as_secs_f64();
    let gen_now = audio.conn_gen();
    if gen_now != *seen_audio_gen {
        // Fresh client connection: align sound directly to the shared picture clock.
        *seen_audio_gen = gen_now;
        *cursor_samples = (show_t * f64::from(SAMPLE_RATE)).round().max(0.0) as u64;
        *current_gain = load_gain(volume_bits);
        audio.clear_queue();
    } else {
        let cursor_secs = *cursor_samples as f64 / f64::from(SAMPLE_RATE);
        // Catch up immediately if the clock jumped ahead past the 100 ms budget.
        if cursor_secs + 0.1 < show_t {
            *cursor_samples = (show_t * f64::from(SAMPLE_RATE)).round().max(0.0) as u64;
        }
    }

    let mut chunks_sent = 0usize;
    while chunks_sent < 6 {
        let start_secs = *cursor_samples as f64 / f64::from(SAMPLE_RATE);
        if start_secs > show_t + AUDIO_LEAD_SECS {
            break;
        }
        let target = load_gain(volume_bits);
        if !held && player.has_playing_audio(start_secs) {
            let mut slice = player.audio_at(start_secs, CHUNK_SECS, SAMPLE_RATE);
            let frames = slice.samples.len() / 2;
            *current_gain = apply_gain_ramp(&mut slice.samples, *current_gain, target);
            audio.push_samples(&slice.samples);
            *cursor_samples = cursor_samples.saturating_add(frames as u64);
        } else {
            *current_gain = target;
            audio.push_silence();
            *cursor_samples = cursor_samples.saturating_add(CHUNK_FRAMES as u64);
        }
        chunks_sent += 1;
    }

    let next_start_secs = *cursor_samples as f64 / f64::from(SAMPLE_RATE);
    let wake_offset = (next_start_secs - AUDIO_LEAD_SECS).max(0.0);
    Some(step_origin + Duration::from_secs_f64(wake_offset))
}

fn current_pos(player: &Player) -> (usize, usize, usize) {
    let p = player.position();
    (p.slide, player.click_index(), p.steps)
}

fn auto_advance_at(player: &Player, step_origin: Instant, now: Instant) -> Option<Instant> {
    let t = now.saturating_duration_since(step_origin).as_secs_f64();
    let wait = player.auto_advance_wait(t)?;
    Some(now + Duration::from_secs_f64(wait))
}

fn earliest_deadline(
    a: Option<Instant>,
    b: Option<Instant>,
    c: Option<Instant>,
) -> Option<Instant> {
    [a, b, c].into_iter().flatten().min()
}

/// Keeps the last good picture readable in shared memory after a deck panic until `close` or exit.
fn broken_loop(rx: Receiver<DeckCmd>, pictures: Pictures, writer: &Writer) {
    for cmd in rx {
        match cmd {
            DeckCmd::Close { id } => {
                drop(pictures);
                if let Some(id) = id {
                    writer.reply_ok(&id, Map::new());
                }
                return;
            }
            DeckCmd::Start { id }
            | DeckCmd::Next { id }
            | DeckCmd::Prev { id }
            | DeckCmd::Goto { id, .. } => {
                writer.reply_err(&id, "error", BROKEN_MSG);
            }
            DeckCmd::AudioConnected => {}
        }
    }
    drop(pictures);
}

fn remove_if_same(sessions: &Sessions, deck_id: &str, token: u64) {
    if let Ok(mut map) = sessions.lock()
        && map.get(deck_id).is_some_and(|h| h.token == token)
    {
        map.remove(deck_id);
    }
}

fn drain_after_failed_open(rx: &Receiver<DeckCmd>, writer: &Writer) {
    for cmd in rx.try_iter() {
        match cmd {
            DeckCmd::Close { id: Some(id) } => writer.reply_ok(&id, Map::new()),
            DeckCmd::Start { id }
            | DeckCmd::Next { id }
            | DeckCmd::Prev { id }
            | DeckCmd::Goto { id, .. } => {
                writer.reply_err(&id, "nosession", "This slide show is not open. Take the deck again.");
            }
            DeckCmd::Close { id: None } | DeckCmd::AudioConnected => {}
        }
    }
}
