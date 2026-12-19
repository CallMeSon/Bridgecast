//! Sends one frame per tick at a fixed rate (`src/main/omt/frame-clock.ts`). The newest pushed
//! frame wins; with no new frame the last one is sent again (a static slide must keep streaming
//! or receivers time out).
//!
//! Ticks follow absolute due times, not an interval: a late tick is made up by the next one
//! coming sooner; after a long stall nothing is made up (no burst of duplicates).

use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Clone, Debug)]
pub struct Frame {
    pub width: u32,
    pub height: u32,
    /// BGRA, shared so a repeated frame is not copied.
    pub data: Arc<Vec<u8>>,
}

/// Further behind than this many frames, the clock starts over instead of catching up.
const MAX_LATE_FRAMES: u32 = 2;

pub struct FrameClock {
    period: Duration,
    slot: Option<Frame>,
    last: Option<Frame>,
    due: Option<Instant>,
    sent: u64,
    dropped: u64,
}

impl FrameClock {
    pub fn new(fps: u32) -> Self {
        Self {
            period: Duration::from_secs_f64(1.0 / f64::from(fps.max(1))),
            slot: None,
            last: None,
            due: None,
            sent: 0,
            dropped: 0,
        }
    }

    /// Latest wins: replacing a frame that was never sent counts one drop.
    pub fn push(&mut self, f: Frame) {
        if self.slot.is_some() {
            self.dropped += 1;
        }
        self.slot = Some(f);
    }

    pub fn start(&mut self, now: Instant) {
        if self.due.is_none() {
            self.due = Some(now + self.period);
        }
    }

    pub fn stop(&mut self) {
        self.due = None;
    }

    pub fn next_due(&self) -> Option<Instant> {
        self.due
    }

    pub fn stats(&self) -> (u64, u64) {
        (self.sent, self.dropped)
    }

    /// Sends the pending tick when it is due. `now` is read again after the send, which can
    /// block for about one frame.
    pub fn run_due(&mut self, now: &dyn Fn() -> Instant, send: &mut dyn FnMut(&Frame)) {
        let Some(due) = self.due else { return };
        if now() < due {
            return;
        }
        let f = self.slot.take().or_else(|| self.last.clone());
        if let Some(f) = f {
            self.last = Some(f.clone());
            self.sent += 1;
            send(&f);
        }
        let Some(mut due) = self.due else { return };
        let t = now();
        due += self.period;
        if t.saturating_duration_since(due) > self.period * MAX_LATE_FRAMES {
            due = t + self.period;
        }
        self.due = Some(due);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(tag: u8) -> Frame {
        Frame {
            width: 1,
            height: 1,
            data: Arc::new(vec![tag; 4]),
        }
    }

    #[test]
    fn repeats_last_frame_and_latest_wins() {
        let t0 = Instant::now();
        let mut c = FrameClock::new(30);
        c.start(t0);
        c.push(frame(1));
        c.push(frame(2));
        assert_eq!(c.stats(), (0, 1));
        let mut got = Vec::new();
        let at = t0 + Duration::from_millis(40);
        c.run_due(&|| at, &mut |f| got.push(f.data[0]));
        let at2 = t0 + Duration::from_millis(70);
        c.run_due(&|| at2, &mut |f| got.push(f.data[0]));
        assert_eq!(got, vec![2, 2]);
        assert_eq!(c.stats().0, 2);
    }

    #[test]
    fn not_due_sends_nothing_and_stall_does_not_burst() {
        let t0 = Instant::now();
        let mut c = FrameClock::new(30);
        c.start(t0);
        c.push(frame(7));
        let mut n = 0;
        c.run_due(&|| t0, &mut |_| n += 1);
        assert_eq!(n, 0);
        let late = t0 + Duration::from_secs(5);
        c.run_due(&|| late, &mut |_| n += 1);
        assert_eq!(n, 1);
        // After the stall the next tick is one period away, not a burst of catch-up ticks.
        assert!(c.next_due().unwrap() > late);
    }

    #[test]
    fn no_frame_no_send() {
        let t0 = Instant::now();
        let mut c = FrameClock::new(60);
        c.start(t0);
        let mut n = 0;
        c.run_due(&|| t0 + Duration::from_secs(1), &mut |_| n += 1);
        assert_eq!(n, 0);
        assert_eq!(c.stats().0, 0);
    }
}
