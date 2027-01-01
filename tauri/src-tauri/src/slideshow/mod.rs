//! The native slideshow: the engine contract, the in-memory fake engine and the manager that keeps
//! the sessions of the live native deck and the next one (port of `src/main/slideshow/`).
//!
//! The Electron manager is promise based; here every engine call is a blocking call that the
//! manager runs on its own short thread with a time limit, so a hung engine never blocks the
//! manager. Results come back to the manager thread as messages.

#[cfg(all(test, windows))]
mod back_harness;
pub mod editor;
pub mod editor_real;
pub mod fake;
pub mod frames;
pub mod manager;
pub mod output;
pub mod player_frames;
pub mod powerpoint;
#[cfg(windows)]
pub mod shared_memory;
pub mod sound;
pub mod stage;

pub use manager::SlideShowHandle;

use serde_json::Value;
use std::sync::Arc;

/// A picture size in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Size {
    pub width: i64,
    pub height: i64,
}

/// Where the slideshow is: slide index, animation step inside it, and the slide's click count.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EnginePosition {
    pub deck_id: String,
    pub index: i64,
    pub step: i64,
    pub clicks: i64,
}

/// What an engine tells the manager without being asked.
#[derive(Clone, Debug)]
pub enum EngineEvent {
    Position(EnginePosition),
    Error {
        deck_id: Option<String>,
        message: String,
    },
    Exited,
    /// Both the DWM and the WGC mirror failed for this deck.
    MirrorFailed(String),
}

/// One open slideshow of one deck, in its own window or headless (`window_id() == None`).
pub trait EngineSession: Send + Sync {
    fn deck_id(&self) -> &str;
    /// Window handle for window-based engines (PowerPoint); `None` for the headless player.
    fn window_id(&self) -> Option<&str>;
    /// Windows: the mirror window to capture. `None` = no separate mirror, `Some(None)` = the
    /// mirror failed (never fall back to the show window), `Some(Some(id))` = capture this.
    fn capture_id(&self) -> Option<Option<String>> {
        None
    }
    /// Starts a session opened on hold once its deck goes on air. Default is a no-op.
    fn start(&self) -> Result<(), String> {
        Ok(())
    }
    /// Answers where the show stands now (slide, step), or `None` from an engine that only
    /// reports it as an event.
    fn next(&self) -> Result<Option<(i64, i64)>, String>;
    fn prev(&self) -> Result<Option<(i64, i64)>, String>;
    fn goto(&self, index: i64) -> Result<(), String>;
    fn close(&self) -> Result<(), String>;
}

pub trait SlideShowEngine: Send + Sync {
    fn open(&self, deck_id: &str, file: &str, canvas: Size) -> Result<Arc<dyn EngineSession>, String>;
    /// `sink` gets every event the engine raises until the process ends.
    fn subscribe(&self, sink: Box<dyn Fn(EngineEvent) + Send + Sync>);
    /// Liveness check for the manager's heartbeat; never returns when the engine hangs.
    fn ping(&self) -> Result<(), String>;
    /// Windows: where show windows sit (physical px), and the one directly under the output window.
    fn set_placement(&self, _x: i64, _y: i64, _live: Option<Value>) -> Result<(), String> {
        Ok(())
    }
    /// Windows: where the parked DWM mirror window sits (physical px).
    fn set_mirror_at(&self, _x: i64, _y: i64) -> Result<(), String> {
        Ok(())
    }
    /// Opens the deck's working copy in a normal (editing) window of the presentation program.
    fn edit(&self, file: &str) -> Result<(), String>;
    /// Close everything and stop the engine process; a later `open` starts it again.
    fn shutdown(&self) -> Result<(), String>;
}
