//! Closing the console window on air asks first (`src/main/close-guard.ts`). Only the window's own
//! close comes here: a quit does not, and Windows shutting down or signing out sends no close.

use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, WebviewWindow};

/// How long the console page has to say the question is on screen before the next close goes through.
const ANSWER: Duration = Duration::from_secs(2);

#[derive(Default)]
enum State {
    #[default]
    Idle,
    /// The page was asked and has not answered yet.
    Asked(Instant),
    Confirmed,
}

/// What to do with a close of the console window.
#[derive(Debug, PartialEq, Eq)]
pub enum Step {
    Close,
    /// Keep the window and put the question up.
    Ask,
    /// Keep the window: the page was just asked.
    Wait,
}

#[derive(Default)]
pub struct CloseGuard(Mutex<State>);

impl CloseGuard {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn next(&self, on_air: bool, now: Instant) -> Step {
        let mut state = self.lock();
        match *state {
            State::Confirmed => Step::Close,
            _ if !on_air => {
                *state = State::Idle;
                Step::Close
            }
            State::Idle => {
                *state = State::Asked(now);
                Step::Ask
            }
            State::Asked(at) if now.duration_since(at) < ANSWER => Step::Wait,
            State::Asked(_) => Step::Close,
        }
    }

    /// The question is on screen: the page works, so the next close asks again.
    pub fn shown(&self) {
        let mut state = self.lock();
        if matches!(*state, State::Asked(_)) {
            *state = State::Idle;
        }
    }

    pub fn confirm(&self) {
        *self.lock() = State::Confirmed;
    }
}

/// The console window is closing: true keeps it open. A state that cannot be read counts as off
/// air, so nothing traps the operator.
pub fn holds(win: &WebviewWindow) -> bool {
    let on_air = win.try_state::<crate::ManagedState>().is_some_and(|st| {
        st.0.lock()
            .is_ok_and(|s| crate::updater::program_on_air(&s.program))
    });
    match win.state::<CloseGuard>().next(on_air, Instant::now()) {
        Step::Close => false,
        Step::Wait => true,
        Step::Ask => {
            // A minimised console comes back so the question can be seen.
            let _ = win.unminimize();
            if std::env::var("BRIDGECAST_TAURI_QUIET").as_deref() != Ok("1") {
                let _ = win.show();
                let _ = win.set_focus();
            }
            let _ = win.emit_to(win.label(), "app:closeRequested", ());
            true
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closes_at_once_with_nothing_on_air() {
        assert_eq!(CloseGuard::default().next(false, Instant::now()), Step::Close);
    }

    #[test]
    fn asks_on_air_again_after_each_question_the_page_showed() {
        let guard = CloseGuard::default();
        let start = Instant::now();
        assert_eq!(guard.next(true, start), Step::Ask);
        guard.shown();
        assert_eq!(guard.next(true, start + Duration::from_secs(60)), Step::Ask);
        guard.shown();
        guard.confirm();
        assert_eq!(guard.next(true, start), Step::Close);
    }

    #[test]
    fn a_page_that_does_not_answer_cannot_keep_the_app_open() {
        let guard = CloseGuard::default();
        let start = Instant::now();
        assert_eq!(guard.next(true, start), Step::Ask);
        assert_eq!(guard.next(true, start + ANSWER - Duration::from_millis(1)), Step::Wait);
        assert_eq!(guard.next(true, start + ANSWER), Step::Close);
    }
}
