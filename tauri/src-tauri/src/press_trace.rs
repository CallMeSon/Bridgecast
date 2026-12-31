//! Test-only single-clock timestamps for breaking down one press from dispatch to drawn picture.
//! Compiled only with the `e2e` cargo feature and enabled only when `PPT_PRESS_TRACE=1` is set
//! at startup; zero overhead and no timestamps in normal builds or normal runs.

#[cfg(feature = "e2e")]
mod imp {
    use serde_json::{Value, json};
    use std::sync::{Mutex, OnceLock};
    use std::time::{SystemTime, UNIX_EPOCH};

    const MAX_EVENTS: usize = 8192;

    static ENABLED: OnceLock<bool> = OnceLock::new();
    static EVENTS: Mutex<Vec<(f64, &'static str, String)>> = Mutex::new(Vec::new());

    fn enabled() -> bool {
        *ENABLED.get_or_init(|| std::env::var("PPT_PRESS_TRACE").is_ok_and(|v| v == "1"))
    }

    pub fn now_ms() -> f64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0.0, |d| d.as_secs_f64() * 1000.0)
    }

    pub fn mark(tag: &'static str, detail: &str) {
        if !enabled() {
            return;
        }
        let at = now_ms();
        if let Ok(mut list) = EVENTS.lock() {
            if list.len() >= MAX_EVENTS {
                let drop_n = MAX_EVENTS / 2;
                list.drain(..drop_n);
            }
            list.push((at, tag, detail.to_string()));
        }
    }

    pub fn clear() {
        if let Ok(mut list) = EVENTS.lock() {
            list.clear();
        }
    }

    pub fn take() -> Vec<Value> {
        let mut list = match EVENTS.lock() {
            Ok(mut g) => std::mem::take(&mut *g),
            Err(_) => Vec::new(),
        };
        list.drain(..)
            .map(|(at, tag, detail)| json!({ "at": at, "tag": tag, "detail": detail }))
            .collect()
    }
}

#[cfg(feature = "e2e")]
pub use imp::{clear, mark, now_ms, take};

#[cfg(not(feature = "e2e"))]
#[inline(always)]
pub fn mark(_tag: &'static str, _detail: &str) {}
