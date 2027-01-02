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
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use ppt_player::{FrameImage, Player, PlayerError, Press, Sound, StepOutcome};
use serde_json::{Map, Value};

use crate::audio::{AudioPipe, SoundClock};
use crate::clock_ms;
use crate::pictures::Pictures;
use crate::protocol::Writer;

const FRAME_PERIOD: Duration = Duration::from_nanos(16_666_667); // 60 fps
const BROKEN_MSG: &str = "This slide show stopped because of an error. Take the deck again.";

pub enum DeckCmd {
    Start { id: Value },
    Next { id: Value },
    Prev { id: Value },
    Goto { id: Value, index: i64 },
    Close { id: Option<Value> },
}

pub struct DeckHandle {
    pub token: u64,
    pub tx: Sender<DeckCmd>,
    /// Set once the deck is open.
    pub sound: Arc<OnceLock<Sound>>,
    pub busy_since_ms: Arc<AtomicU64>,
    pub join: Option<JoinHandle<()>>,
}

impl DeckHandle {
    /// Gives `cmd` to the deck, `false` when its thread has ended. The deck may still be drawing a
    /// picture, so the sound that `cmd` ends stops here.
    pub fn send(&self, cmd: DeckCmd) -> bool {
        let press = match cmd {
            DeckCmd::Start { .. } => None,
            DeckCmd::Next { .. } => Some(Press::Next),
            DeckCmd::Prev { .. } => Some(Press::Back),
            DeckCmd::Goto { .. } | DeckCmd::Close { .. } => Some(Press::Leave),
        };
        if let (Some(sound), Some(press)) = (self.sound.get(), press) {
            sound.press(press);
        }
        self.tx.send(cmd).is_ok()
    }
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
    pub sound: Arc<OnceLock<Sound>>,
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
    busy_since_ms: Arc<AtomicU64>,
    sessions: Sessions,
    writer: Writer,
) {
    if let Some(prev) = params.prev_join.take() {
        let _ = prev.join();
    }

    // Not busy for `ping`: the app limits an open itself, and a missing answer ends every deck.
    let opened = catch_unwind(AssertUnwindSafe(|| open_deck(&params, &writer)));

    let (mut player, mut pictures, audio, sound_clock, mut last_pos) = match opened {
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
    let panic_on_next = std::env::var("PPT_PLAYER_HOST_TEST_PANIC_DECK")
        .ok()
        .is_some_and(|v| v == deck_id);

    let mut held = params.hold;
    let mut step_origin = Instant::now();
    if !held {
        step_origin = start_clock(&mut player, &sound_clock, step_origin);
    }
    let mut next_frame_at =
        (!held && player.is_moving(0.0)).then(|| step_origin + FRAME_PERIOD);

    loop {
        let auto_at = if held {
            None
        } else {
            auto_advance_at(&player, step_origin, Instant::now())
        };
        let deadline = [next_frame_at, auto_at].into_iter().flatten().min();

        let msg = match deadline {
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
            Some(at) => rx.recv_timeout(at.saturating_duration_since(Instant::now())),
        };

        match msg {
            Ok(DeckCmd::Close { id }) => {
                drop(audio);
                drop(player);
                drop(pictures);
                if let Some(id) = id {
                    writer.reply_ok(&id, Map::new());
                }
                return;
            }
            Err(RecvTimeoutError::Disconnected) => {
                drop(audio);
                drop(player);
                drop(pictures);
                return;
            }
            Ok(DeckCmd::Start { id }) => {
                let res = {
                    let _busy = BusyGuard::enter(&busy_since_ms);
                    catch_unwind(AssertUnwindSafe(|| {
                        if held {
                            held = false;
                            step_origin = start_clock(&mut player, &sound_clock, Instant::now());
                            next_frame_at =
                                player.is_moving(0.0).then(|| step_origin + FRAME_PERIOD);
                        }
                        writer.reply_ok(&id, Map::new());
                    }))
                };
                if res.is_err() {
                    writer.reply_err(&id, "error", BROKEN_MSG);
                    writer.emit_error(&deck_id, BROKEN_MSG);
                    drop(audio);
                    drop(player);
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
                            &sound_clock,
                            &mut step_origin,
                            &mut last_pos,
                            &mut next_frame_at,
                            &writer,
                        )
                    }))
                };
                if res.is_err() {
                    writer.reply_err(&req_id, "error", BROKEN_MSG);
                    writer.emit_error(&deck_id, BROKEN_MSG);
                    drop(audio);
                    drop(player);
                    broken_loop(rx, pictures, &writer);
                    return;
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
        }

        // Run due timers (auto-advance, animation/video frame).
        let now = Instant::now();
        let auto_due =
            !held && auto_advance_at(&player, step_origin, now).is_some_and(|at| now >= at);
        let frame_due = !held && next_frame_at.is_some_and(|at| now >= at);

        if auto_due || frame_due {
            let tick = {
                let _busy = BusyGuard::enter(&busy_since_ms);
                catch_unwind(AssertUnwindSafe(|| {
                    if auto_due {
                        let pressed = Instant::now();
                        let t = (pressed - step_origin).as_secs_f64();
                        player.hold_step(t);
                        if !player.at_last_step() && player.auto_advance(t) != StepOutcome::None {
                            on_step_changed(
                                &deck_id,
                                width,
                                height,
                                &mut player,
                                &mut pictures,
                                &sound_clock,
                                pressed,
                                &mut step_origin,
                                &mut last_pos,
                                &mut next_frame_at,
                                &writer,
                            );
                        } else {
                            player.start_step(0.0, 0.0);
                        }
                    }

                    if !held && next_frame_at.is_some_and(|at| Instant::now() >= at) {
                        let t = step_origin.elapsed().as_secs_f64();
                        let frame = draw(&mut player, t, width, height);
                        let number = pictures.write_frame(&frame);
                        writer.emit_picture(&deck_id, number);
                        if player.is_moving(t) {
                            let base = next_frame_at.unwrap_or_else(Instant::now);
                            next_frame_at = Some((base + FRAME_PERIOD).max(Instant::now()));
                        } else {
                            next_frame_at = None;
                        }
                    }
                }))
            };
            if tick.is_err() {
                writer.emit_error(&deck_id, BROKEN_MSG);
                drop(audio);
                drop(player);
                broken_loop(rx, pictures, &writer);
                return;
            }
        }
    }
}

type OpenedDeck = (Player, Pictures, AudioPipe, Arc<Mutex<SoundClock>>, (usize, usize, usize));

fn open_deck(
    params: &OpenParams,
    writer: &Writer,
) -> Result<OpenedDeck, (&'static str, String)> {
    if std::env::var("PPT_PLAYER_HOST_TEST_SLOW_OPEN_DECK").is_ok_and(|v| v == params.deck_id) {
        std::thread::sleep(Duration::from_secs(8));
    }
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
        PlayerError::OldFormat => (
            "open",
            "This is an old PowerPoint file (.ppt). Save it as .pptx in PowerPoint, then import it again."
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

    let sound = player.sound();
    let _ = params.sound.set(sound.clone());
    let sound_clock = Arc::new(Mutex::new(SoundClock { zero: None, sent_until: Instant::now() }));
    let audio = AudioPipe::start(sound, Arc::clone(&sound_clock), Arc::clone(&params.volume_bits))
        .map_err(|e| ("error", format!("Could not start the slide audio pipe: {e}")))?;

    // First picture must be in shared memory before `open` answers.
    let first_frame = player.render_frame(0.0, params.width, params.height);
    let pic_number = pictures.write_frame(&first_frame);

    let report = serde_json::to_value(player.operator_report()).unwrap_or(Value::Array(Vec::new()));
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

    Ok((player, pictures, audio, sound_clock, pos))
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
    sound_clock: &Mutex<SoundClock>,
    step_origin: &mut Instant,
    last_pos: &mut (usize, usize, usize),
    next_frame_at: &mut Option<Instant>,
    writer: &Writer,
) {
    let pressed = Instant::now();
    player.hold_step(if *held { 0.0 } else { (pressed - *step_origin).as_secs_f64() });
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
                player.start_step(0.0, 0.0);
                player.sound().press_handled();
                writer.reply_err(&id, "range", "That slide does not exist in this deck.");
                return;
            }
            let outcome = player.goto(index as usize);
            (id, outcome != StepOutcome::None)
        }
        _ => return,
    };
    player.sound().press_handled();

    if changed {
        *held = false;
        on_step_changed(
            deck_id,
            width,
            height,
            player,
            pictures,
            sound_clock,
            pressed,
            step_origin,
            last_pos,
            next_frame_at,
            writer,
        );
    } else if *held {
        // First navigation command on a held deck starts its clock even if position stayed put.
        *held = false;
        *step_origin = start_clock(player, sound_clock, pressed);
        *next_frame_at = player.is_moving(0.0).then(|| *step_origin + FRAME_PERIOD);
    } else {
        player.start_step(0.0, 0.0);
    }
    writer.reply_ok(&id, Map::new());
}

/// Starts the clock of the step, for picture and sound, now that its first picture is out.
fn start_clock(player: &mut Player, sound_clock: &Mutex<SoundClock>, pressed: Instant) -> Instant {
    let mut clock = sound_clock.lock().expect("the sound of this deck stopped");
    let now = Instant::now();
    let sent = clock.sent_until.saturating_duration_since(now).as_secs_f64();
    let slide_t = player.start_step((now - pressed).as_secs_f64(), sent);
    let offset = Duration::from_secs_f64(slide_t.abs());
    clock.zero = Some(if slide_t < 0.0 { now + offset } else { now - offset });
    now
}

/// Draws a picture. A test can make each one slow, as on a computer that cannot keep up.
fn draw(player: &mut Player, t: f64, width: u32, height: u32) -> FrameImage {
    let frame = player.render_frame(t, width, height);
    let slow = std::env::var("PPT_PLAYER_HOST_TEST_SLOW_PICTURE_MS").ok();
    if let Some(ms) = slow.and_then(|v| v.parse().ok()) {
        std::thread::sleep(Duration::from_millis(ms));
    }
    frame
}

#[allow(clippy::too_many_arguments)]
fn on_step_changed(
    deck_id: &str,
    width: u32,
    height: u32,
    player: &mut Player,
    pictures: &mut Pictures,
    sound_clock: &Mutex<SoundClock>,
    pressed: Instant,
    step_origin: &mut Instant,
    last_pos: &mut (usize, usize, usize),
    next_frame_at: &mut Option<Instant>,
    writer: &Writer,
) {
    let frame = draw(player, 0.0, width, height);
    let number = pictures.write_frame(&frame);
    *step_origin = start_clock(player, sound_clock, pressed);
    writer.emit_picture(deck_id, number);

    let pos = current_pos(player);
    if pos != *last_pos {
        *last_pos = pos;
        writer.emit_position(deck_id, pos.0, pos.1, pos.2);
    }

    *next_frame_at = player.is_moving(0.0).then(|| *step_origin + FRAME_PERIOD);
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
            DeckCmd::Close { id: None } => {}
        }
    }
}
