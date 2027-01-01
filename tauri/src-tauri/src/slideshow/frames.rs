//! The live picture of PowerPoint shows and web pages for the app's windows. The window of a show
//! or a page is captured (Windows Graphics Capture, no mouse pointer), once per deck, into memory
//! that every window reads by itself (`shared_memory.rs`).
//!
//! Never black, never desktop: a deck without a picture sends nothing, so its layer keeps the
//! slide's picture; once pictures came, a stalled capture leaves the last one on screen.

use super::player_frames::{CopyResult, PictureMemory};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

/// At most 60 pictures a second. A still page or slide sends nothing.
#[cfg(windows)]
const MIN_FRAME_GAP: Duration = Duration::from_micros(16_667);

/// Pictures the memory of a deck holds: the newest one, one that a window still reads, a free one.
const PLACES: usize = 3;

/// A window that reads a picture longer than this loses its place to a new one.
const ANSWER_LIMIT: Duration = Duration::from_millis(250);

/// Captures that no window shows stop after this long and start again on demand.
const IDLE_RELEASE: Duration = Duration::from_secs(30);
const IDLE_POLL: Duration = Duration::from_secs(5);

/// Memory that the pages of our windows can see too. It starts with zeros.
pub trait Memory: Send + Sync {
    fn at(&self) -> *mut u8;
    /// Gives it to the page of a window, with a note that says what it is.
    fn share(self: Arc<Self>, label: &str, writable: bool, about: Value);
}

/// What the hub needs of the app's windows.
pub trait Windows: Send + Sync {
    fn memory(&self, bytes: usize) -> Result<Arc<dyn Memory>, String>;
    fn tell(&self, label: &str, message: String);
}

struct Sent {
    /// What the layer answers.
    number: u32,
    picture: u32,
    place: usize,
    at: Instant,
}

/// One layer that shows the deck, in one of our windows.
struct Viewer {
    label: String,
    stream: String,
    /// The layer writes a message's number here once it no longer reads the picture.
    answer: Arc<dyn Memory>,
    sent: Option<Sent>,
}

impl Viewer {
    /// The picture it has not answered for.
    fn open_picture(&self) -> Option<&Sent> {
        // SAFETY: Four aligned bytes that live as long as `answer`; the page may write any time.
        let answer = unsafe { AtomicU32::from_ptr(self.answer.at().cast()) };
        self.sent
            .as_ref()
            .filter(|s| answer.load(Ordering::Acquire) != s.number)
    }

    fn in_time(&self) -> Option<&Sent> {
        self.open_picture().filter(|s| s.at.elapsed() < ANSWER_LIMIT)
    }
}

struct Pictures {
    memory: Arc<dyn Memory>,
    /// The memory and a message about it reach a page in any order, so both name it.
    memory_id: u32,
    size: (usize, usize),
    newest: usize,
    number: u32,
}

impl Pictures {
    fn share(&self, to: &Viewer) {
        let (width, height) = self.size;
        let about = json!({ "stream": to.stream, "memory": self.memory_id, "width": width, "height": height });
        Arc::clone(&self.memory).share(&to.label, false, about);
    }
}

struct Wake {
    flag: Mutex<bool>,
    cv: Condvar,
}

impl Wake {
    fn new() -> Self {
        Self {
            flag: Mutex::new(false),
            cv: Condvar::new(),
        }
    }

    fn notify(&self) {
        let mut f = self.flag.lock().unwrap_or_else(PoisonError::into_inner);
        *f = true;
        self.cv.notify_all();
    }

    fn wait_timeout(&self, dur: Duration, stop: &AtomicBool) {
        let mut f = self.flag.lock().unwrap_or_else(PoisonError::into_inner);
        if !*f && !stop.load(Ordering::SeqCst) {
            let (guard, _) = self
                .cv
                .wait_timeout(f, dur)
                .unwrap_or_else(PoisonError::into_inner);
            f = guard;
        }
        *f = false;
    }
}

enum Source {
    Window(isize),
    Pictures {
        path: PathBuf,
        wake: Arc<Wake>,
    },
}

struct Capture {
    source: Source,
    stop: Arc<AtomicBool>,
}

impl Drop for Capture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Source::Pictures { wake, .. } = &self.source {
            wake.notify();
        }
    }
}

struct Deck {
    capture: Option<Capture>,
    pictures: Option<Pictures>,
    viewers: Vec<Viewer>,
    last_used: Instant,
}

impl Default for Deck {
    fn default() -> Self {
        Self {
            capture: None,
            pictures: None,
            viewers: Vec::new(),
            last_used: Instant::now(),
        }
    }
}

impl Deck {
    /// Gives the newest picture to every viewer that is done with its last one. True when one is
    /// still to get it soon.
    fn deliver(&mut self, windows: &dyn Windows, numbers: &AtomicU32) -> bool {
        let Some(p) = &self.pictures else {
            return false;
        };
        let mut behind = false;
        for v in &mut self.viewers {
            if v.sent.as_ref().is_some_and(|s| s.picture == p.number) {
                continue;
            }
            if v.open_picture().is_some() {
                behind |= v.in_time().is_some();
                continue;
            }
            let number = next(numbers);
            crate::press_trace::mark("tell_enqueued", &v.label);
            windows.tell(
                &v.label,
                format!("{} {} {} {number}", v.stream, p.memory_id, p.newest),
            );
            v.sent = Some(Sent {
                number,
                picture: p.number,
                place: p.newest,
                at: Instant::now(),
            });
        }
        behind
    }

    /// A place that nobody reads and that is not the newest picture.
    fn free_place(&self) -> Option<usize> {
        let newest = self.pictures.as_ref().map(|p| p.newest);
        let read = |place| self.viewers.iter().filter_map(Viewer::in_time).any(|s| s.place == place);
        (0..PLACES).find(|&place| Some(place) != newest && !read(place))
    }
}

/// Pictures, memories and messages of all decks count together: no answer fits a wrong one.
fn next(numbers: &AtomicU32) -> u32 {
    numbers.fetch_add(1, Ordering::SeqCst) + 1
}

pub struct FrameHub {
    windows: Box<dyn Windows>,
    decks: Mutex<HashMap<String, Deck>>,
    /// Player picture-memory paths kept across idle reaping so reopening a deck reads its newest
    /// picture at once without waiting for a new event. Cleared on `release` / `release_all`.
    picture_paths: Mutex<HashMap<String, PathBuf>>,
    numbers: AtomicU32,
}

impl FrameHub {
    pub fn new(windows: Box<dyn Windows>) -> Arc<Self> {
        Arc::new(Self {
            windows,
            decks: Mutex::default(),
            picture_paths: Mutex::default(),
            numbers: AtomicU32::new(0),
        })
    }

    fn decks(&self) -> MutexGuard<'_, HashMap<String, Deck>> {
        self.decks.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn picture_paths(&self) -> MutexGuard<'_, HashMap<String, PathBuf>> {
        self.picture_paths
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// A layer shows this deck from now on, or starts again: it gets the newest picture at once, or
    /// the first one when it comes.
    pub fn open(self: &Arc<Self>, deck_id: &str, label: &str, stream: &str) -> Result<(), String> {
        let reopen_path = if self
            .decks()
            .get(deck_id)
            .is_none_or(|d| d.capture.is_none())
        {
            self.picture_paths().get(deck_id).cloned()
        } else {
            None
        };
        if let Some(path) = reopen_path {
            let _ = self.ensure_pictures(deck_id, &path);
        }
        if let Some(deck) = self.decks().get_mut(deck_id)
            && let Some(v) = deck.viewers.iter_mut().find(|v| v.label == label && v.stream == stream)
        {
            v.sent = None;
            deck.deliver(&*self.windows, &self.numbers);
            return Ok(());
        }
        let answer = self.windows.memory(size_of::<u32>())?;
        let mut decks = self.decks();
        let deck = decks.entry(deck_id.to_string()).or_default();
        let viewer = Viewer {
            label: label.to_string(),
            stream: stream.to_string(),
            answer,
            sent: None,
        };
        Arc::clone(&viewer.answer).share(label, true, json!({ "stream": stream }));
        if let Some(p) = &deck.pictures {
            p.share(&viewer);
        }
        deck.viewers.push(viewer);
        deck.deliver(&*self.windows, &self.numbers);
        Ok(())
    }

    pub fn close(&self, label: &str, stream: &str) {
        self.drop_viewers(|v| v.label == label && v.stream == stream);
    }

    /// The window closed or loads its page anew: its layers are gone.
    pub fn window_gone(&self, label: &str) {
        self.drop_viewers(|v| v.label == label);
    }

    fn drop_viewers(&self, gone: impl Fn(&Viewer) -> bool) {
        for deck in self.decks().values_mut() {
            let before = deck.viewers.len();
            deck.viewers.retain(|v| !gone(v));
            if deck.viewers.len() != before {
                deck.last_used = Instant::now();
            }
        }
    }

    /// The decks that a layer shows, once per layer.
    pub fn shown(&self) -> Vec<String> {
        let decks = self.decks();
        decks
            .iter()
            .flat_map(|(id, d)| d.viewers.iter().map(|_| id.clone()))
            .collect()
    }

    /// Captures `hwnd` for this deck. The layers that show it follow to a new window.
    pub fn ensure(self: &Arc<Self>, deck_id: &str, hwnd: isize) {
        let mut decks = self.decks();
        let deck = decks.entry(deck_id.to_string()).or_default();
        deck.last_used = Instant::now();
        if deck
            .capture
            .as_ref()
            .is_some_and(|c| matches!(c.source, Source::Window(h) if h == hwnd))
        {
            return;
        }
        let stop = Arc::new(AtomicBool::new(false));
        deck.pictures = None;
        deck.capture = Some(Capture {
            source: Source::Window(hwnd),
            stop: Arc::clone(&stop),
        });
        #[cfg(windows)]
        {
            let (hub, id) = (Arc::clone(self), deck_id.to_string());
            let _ = thread::Builder::new()
                .name("window-capture".into())
                .spawn(move || hub.capture(&id, hwnd, &stop));
        }
    }

    /// Reads pictures for `deck_id` from `ppt-player-host`'s shared memory file. Validates the
    /// header before returning so a bad file fails `open`, copies the newest picture at once, and
    /// spawns one reader thread woken by `notify_picture`.
    pub fn ensure_pictures(self: &Arc<Self>, deck_id: &str, path: &Path) -> Result<(), String> {
        {
            let mut decks = self.decks();
            if let Some(deck) = decks.get_mut(deck_id)
                && let Some(Capture {
                    source: Source::Pictures { path: cur, wake },
                    ..
                }) = &deck.capture
                && cur.as_path() == path
            {
                deck.last_used = Instant::now();
                wake.notify();
                return Ok(());
            }
        }
        let mem = Arc::new(PictureMemory::open(path)?);
        self.picture_paths()
            .insert(deck_id.to_string(), path.to_path_buf());
        self.attach_pictures(deck_id, path.to_path_buf(), mem);
        Ok(())
    }

    fn attach_pictures(
        self: &Arc<Self>,
        deck_id: &str,
        path: PathBuf,
        mem: Arc<PictureMemory>,
    ) {
        let stop = Arc::new(AtomicBool::new(false));
        let wake = Arc::new(Wake::new());
        {
            let mut decks = self.decks();
            let deck = decks.entry(deck_id.to_string()).or_default();
            deck.last_used = Instant::now();
            deck.pictures = None;
            deck.capture = Some(Capture {
                source: Source::Pictures {
                    path,
                    wake: Arc::clone(&wake),
                },
                stop: Arc::clone(&stop),
            });
        }
        let last_published = self.copy_picture_once(deck_id, &stop, &mem);
        let (hub, id) = (Arc::clone(self), deck_id.to_string());
        let _ = thread::Builder::new()
            .name("player-pictures".into())
            .spawn(move || hub.read_pictures(&id, &mem, &wake, &stop, last_published));
    }

    /// Wakes the player picture reader thread for `deck_id` when a `picture` event arrives.
    pub fn notify_picture(&self, deck_id: &str) {
        if let Some(deck) = self.decks().get(deck_id)
            && let Some(Capture {
                source: Source::Pictures { wake, .. },
                ..
            }) = &deck.capture
        {
            wake.notify();
        }
    }

    /// True when this deck's pictures come from `ppt-player-host` shared memory (not a window).
    pub fn has_pictures(&self, deck_id: &str) -> bool {
        self.picture_paths().contains_key(deck_id)
    }

    pub fn release_idle(&self, idle_for: Duration) {
        self.decks()
            .retain(|_, d| !d.viewers.is_empty() || d.last_used.elapsed() < idle_for);
    }

    /// Releases idle captures while this hub is alive.
    pub fn start_idle_reaper(self: &Arc<Self>) {
        let weak = Arc::downgrade(self);
        let _ = thread::Builder::new()
            .name("frame-idle-reaper".into())
            .spawn(move || {
                loop {
                    thread::sleep(IDLE_POLL);
                    let Some(hub) = weak.upgrade() else {
                        return;
                    };
                    hub.release_idle(IDLE_RELEASE);
                }
            });
    }

    /// Waits until the deck has a picture; false when none came in time.
    pub fn wait_frame(&self, deck_id: &str, timeout: Duration) -> bool {
        let end = Instant::now() + timeout;
        loop {
            if self.decks().get(deck_id).is_some_and(|d| d.pictures.is_some()) {
                return true;
            }
            if Instant::now() >= end {
                return false;
            }
            thread::sleep(Duration::from_millis(25));
        }
    }

    /// Stops the capture of this deck (its show or page closed). Its layers keep their picture.
    pub fn release(&self, deck_id: &str) {
        self.picture_paths().remove(deck_id);
        if let Some(deck) = self.decks().get_mut(deck_id) {
            deck.capture = None;
            deck.pictures = None;
        }
    }

    /// The deck's window can no longer be captured while the deck stays on air: its layers ask again,
    /// and show the slide's picture until there is a window.
    pub fn lose(&self, deck_id: &str) {
        let mut decks = self.decks();
        let Some(deck) = decks.get_mut(deck_id) else {
            return;
        };
        let (capture, pictures) = (deck.capture.take(), deck.pictures.take());
        if capture.is_some() || pictures.is_some() {
            for v in &deck.viewers {
                self.windows.tell(&v.label, v.stream.clone());
            }
        }
    }

    pub fn release_all(&self) {
        self.picture_paths().clear();
        self.decks().clear();
    }

    /// Writes a new picture into a free place and tells the layers. `copy` fills the place it gets
    /// and returns `false` when the copied picture is not valid (e.g. overtaken during the copy),
    /// in which case the place is left unpublished.
    /// The caller has seen a free place: only this thread takes one.
    fn put(
        &self,
        deck_id: &str,
        stop: &AtomicBool,
        size: (usize, usize),
        copy: impl FnOnce(*mut u8) -> bool,
    ) -> Result<bool, String> {
        let bytes = size.0 * size.1 * 4;
        let current = self.decks().get(deck_id).and_then(|d| {
            let p = d.pictures.as_ref().filter(|p| p.size == size)?;
            Some((Arc::clone(&p.memory), p.memory_id, d.free_place()?))
        });
        let new_memory = current.is_none();
        let (memory, memory_id, place) = match current {
            Some(c) => c,
            None => (self.windows.memory(bytes * PLACES)?, next(&self.numbers), 0),
        };
        // SAFETY: The memory has `PLACES` places of `bytes`.
        if !copy(unsafe { memory.at().add(place * bytes) }) {
            return Ok(false);
        }
        let mut decks = self.decks();
        // A released capture has no deck to write to.
        if stop.load(Ordering::SeqCst) {
            return Ok(false);
        }
        let deck = decks.entry(deck_id.to_string()).or_default();
        let pictures = Pictures {
            memory,
            memory_id,
            size,
            newest: place,
            number: next(&self.numbers),
        };
        if new_memory {
            for v in &mut deck.viewers {
                pictures.share(v);
                v.sent = None;
            }
        }
        deck.pictures = Some(pictures);
        deck.deliver(&*self.windows, &self.numbers);
        Ok(true)
    }

    /// Copies the newest picture from `mem` into a free place of the hub and publishes it.
    /// Returns `Ok(Some(n))` when picture `n` was published, `Ok(None)` when empty, overtaken, or
    /// stopped, or `Err` if allocating hub memory failed.
    fn put_picture(
        &self,
        deck_id: &str,
        stop: &AtomicBool,
        mem: &PictureMemory,
    ) -> Result<Option<u32>, String> {
        let mut copied = None;
        let published = self.put(deck_id, stop, mem.size(), |to| {
            // SAFETY: `put` allocates `width * height * 4` bytes per place matching `mem.size()`.
            match unsafe { mem.copy_newest(to) } {
                CopyResult::Copied(n) => {
                    crate::press_trace::mark("put_copied", deck_id);
                    copied = Some(n);
                    true
                }
                CopyResult::Empty | CopyResult::Overtaken => false,
            }
        })?;
        Ok(published.then_some(copied).flatten())
    }

    /// Tries immediately to publish the newest picture from `mem` (used on open / idle reopen so
    /// the picture is there before returning). Returns the published picture number, or `0`.
    fn copy_picture_once(&self, deck_id: &str, stop: &AtomicBool, mem: &PictureMemory) -> u32 {
        if mem.newest_number() == 0 {
            return 0;
        }
        for _ in 0..8 {
            if stop.load(Ordering::SeqCst) {
                return 0;
            }
            crate::press_trace::mark("put_start", deck_id);
            match self.put_picture(deck_id, stop, mem) {
                Ok(Some(n)) => return n,
                Ok(None) => {
                    if mem.newest_number() == 0 {
                        return 0;
                    }
                }
                Err(_) => return 0,
            }
        }
        0
    }

    /// Reader loop for one player deck: woken by `picture` events, coalesces bursts to one read
    /// of the newest picture, retries overtaken copies without publishing, and re-checks delivery
    /// at least every 100 ms (4 ms while a layer is behind) so a late-answering window still gets
    /// the final picture without a new event.
    fn read_pictures(
        &self,
        deck_id: &str,
        mem: &PictureMemory,
        wake: &Wake,
        stop: &AtomicBool,
        mut last_published: u32,
    ) {
        while !stop.load(Ordering::SeqCst) {
            let newest = mem.newest_number();
            if newest == 0 || newest == last_published {
                let behind = self
                    .decks()
                    .get_mut(deck_id)
                    .is_some_and(|d| d.deliver(&*self.windows, &self.numbers));
                let wait = Duration::from_millis(if behind { 4 } else { 100 });
                wake.wait_timeout(wait, stop);
                continue;
            }
            let room = self.decks().get_mut(deck_id).is_none_or(|d| {
                d.deliver(&*self.windows, &self.numbers);
                d.pictures.as_ref().is_none_or(|p| p.size != mem.size())
                    || d.free_place().is_some()
            });
            if !room {
                thread::sleep(Duration::from_millis(2));
                continue;
            }
            crate::press_trace::mark("put_start", deck_id);
            match self.put_picture(deck_id, stop, mem) {
                Ok(Some(n)) => last_published = n,
                Ok(None) => {}
                Err(e) => {
                    eprintln!("[pictures] {deck_id}: {e}");
                    thread::sleep(Duration::from_millis(50));
                }
            }
        }
    }

    /// A picture of one colour, for the tests that decide what arrives and when.
    #[cfg(any(test, feature = "e2e"))]
    pub fn put_colour(&self, deck_id: &str, size: (usize, usize), bgra: [u8; 4]) -> Result<(), String> {
        self.put(deck_id, &AtomicBool::new(false), size, |to| {
            // SAFETY: The place has this size.
            unsafe { std::slice::from_raw_parts_mut(to.cast::<[u8; 4]>(), size.0 * size.1) }.fill(bgra);
            true
        })
        .map(|_| ())
    }

    #[cfg(windows)]
    fn capture(&self, deck_id: &str, hwnd: isize, stop: &AtomicBool) {
        while !stop.load(Ordering::SeqCst) {
            if let Err(e) = self.capture_until_error(deck_id, hwnd, stop) {
                eprintln!("[capture] window {hwnd}: {e}");
                thread::sleep(Duration::from_millis(500));
            }
        }
    }

    #[cfg(windows)]
    fn capture_until_error(&self, deck_id: &str, hwnd: isize, stop: &AtomicBool) -> Result<(), String> {
        let mut session = crate::capture::win::WgcSession::start(hwnd)?;
        let mut last = Instant::now() - MIN_FRAME_GAP;
        while !stop.load(Ordering::SeqCst) {
            // Before the picture is taken, so that the newest one is.
            thread::sleep(MIN_FRAME_GAP.saturating_sub(last.elapsed()));
            let (behind, room) = self
                .decks()
                .get_mut(deck_id)
                .map_or((false, true), |d| (d.deliver(&*self.windows, &self.numbers), d.free_place().is_some()));
            if !room {
                thread::sleep(Duration::from_millis(2));
                continue;
            }
            let wait = Duration::from_millis(if behind { 4 } else { 100 });
            session
                .next_picture(wait, |p| {
                    last = Instant::now();
                    // SAFETY: `put` gives room for a picture of this size.
                    self.put(deck_id, stop, (p.width, p.height), |to| {
                        unsafe { p.copy_to(to) };
                        true
                    })
                    .map(|_| ())
                })?
                .transpose()?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::slideshow::fake::FakeEngine;
    use crate::slideshow::manager::tests::{TestApp, deck, wait};
    use crate::slideshow::manager::{SlideShowHandle, Timing};
    use crate::slideshow::output::follow;

    const SMALL: (usize, usize) = (4, 2);

    /// What one layer has from the app.
    #[derive(Default, Clone)]
    struct Layer {
        answer: Option<Arc<Ram>>,
        picture: Option<(Arc<Ram>, usize, usize)>,
        told: Vec<(usize, u32)>,
        /// It was told that its window is gone.
        lost: usize,
    }

    /// The pages of the app's windows: their layers by stream.
    #[derive(Default, Clone)]
    struct Pages(Arc<Mutex<HashMap<String, Layer>>>);

    struct Ram {
        cells: Box<[AtomicU32]>,
        pages: Pages,
    }

    impl Memory for Ram {
        fn at(&self) -> *mut u8 {
            self.cells.as_ptr().cast_mut().cast()
        }
        fn share(self: Arc<Self>, _label: &str, writable: bool, about: Value) {
            let mut pages = self.pages.0.lock().unwrap();
            let layer = pages.entry(about["stream"].as_str().unwrap().into()).or_default();
            if writable {
                layer.answer = Some(Arc::clone(&self));
            } else {
                let side = |k: &str| about[k].as_u64().unwrap() as usize;
                layer.picture = Some((Arc::clone(&self), side("width"), side("height")));
            }
        }
    }

    impl Windows for Pages {
        fn memory(&self, bytes: usize) -> Result<Arc<dyn Memory>, String> {
            Ok(Arc::new(Ram {
                cells: (0..bytes / 4).map(|_| AtomicU32::new(0)).collect(),
                pages: self.clone(),
            }))
        }
        fn tell(&self, _label: &str, message: String) {
            let part: Vec<&str> = message.split(' ').collect();
            let mut pages = self.0.lock().unwrap();
            let layer = pages.get_mut(part[0]).unwrap();
            match part[1..] {
                [_, place, number] => layer.told.push((place.parse().unwrap(), number.parse().unwrap())),
                _ => layer.lost += 1,
            }
        }
    }

    impl Pages {
        /// How many pictures wait for this layer.
        fn waiting(&self, stream: &str) -> usize {
            self.0.lock().unwrap().get(stream).map_or(0, |l| l.told.len())
        }

        /// Draws like a layer: the grey in the middle of the picture and its size. Then it answers.
        fn draw(&self, stream: &str) -> Option<(u8, (usize, usize))> {
            let layer = std::mem::take(&mut self.0.lock().unwrap().get_mut(stream)?.told);
            let &(place, number) = layer.last()?;
            let layer = self.0.lock().unwrap()[stream].clone();
            let (memory, w, h) = layer.picture.unwrap();
            let pixel = memory.cells[place * w * h + h / 2 * w + w / 2].load(Ordering::Relaxed);
            layer.answer.unwrap().cells[0].store(number, Ordering::Release);
            Some((pixel as u8, (w, h)))
        }
    }

    fn hub() -> (Arc<FrameHub>, Pages) {
        let pages = Pages::default();
        (FrameHub::new(Box::new(pages.clone())), pages)
    }

    fn grey(hub: &FrameHub, size: (usize, usize), level: u8) {
        hub.put_colour("deck", size, [level, level, level, 255]).unwrap();
    }

    #[test]
    fn a_layer_that_opens_on_a_still_page_gets_its_picture_at_once() {
        let (hub, pages) = hub();
        hub.open("deck", "main", "early").unwrap();
        assert_eq!(pages.draw("early"), None, "nothing yet: the layer keeps the poster");
        assert!(!hub.wait_frame("deck", Duration::ZERO));
        grey(&hub, SMALL, 10);
        grey(&hub, SMALL, 20);
        assert!(hub.wait_frame("deck", Duration::ZERO));
        hub.open("deck", "output", "late").unwrap();
        assert_eq!(pages.draw("late"), Some((20, SMALL)));
        // After Freeze or a lost graphics context the layer opens again.
        hub.open("deck", "output", "late").unwrap();
        assert_eq!(pages.draw("late"), Some((20, SMALL)));
        assert_eq!(hub.shown().len(), 2);
    }

    #[test]
    fn a_window_that_does_not_answer_holds_up_no_other_and_then_gets_the_newest() {
        let (hub, pages) = hub();
        hub.open("deck", "main", "slow").unwrap();
        hub.open("deck", "output", "quick").unwrap();
        for level in 1..=20 {
            grey(&hub, SMALL, level);
            assert_eq!(pages.draw("quick"), Some((level, SMALL)));
        }
        assert_eq!(pages.waiting("slow"), 1, "one picture until it answers");
        assert_eq!(pages.draw("slow"), Some((1, SMALL)), "its picture was left alone");
        grey(&hub, SMALL, 21);
        assert_eq!(pages.draw("slow"), Some((21, SMALL)));
    }

    #[test]
    fn a_window_that_answers_too_late_loses_its_place() {
        let (hub, pages) = hub();
        let free = || hub.decks()["deck"].free_place().is_some();
        for (level, stream) in [(1, "a"), (2, "b")] {
            hub.open("deck", "main", stream).unwrap();
            grey(&hub, SMALL, level);
        }
        hub.open("deck", "main", "c").unwrap();
        grey(&hub, SMALL, 3);
        assert!(!free(), "both older pictures are still read");
        thread::sleep(ANSWER_LIMIT);
        assert!(free());
        grey(&hub, SMALL, 4);
        assert_eq!(pages.waiting("a"), 1, "nothing more before it answers");
        pages.draw("a");
        hub.decks().get_mut("deck").unwrap().deliver(&*hub.windows, &hub.numbers);
        assert_eq!(pages.draw("a"), Some((4, SMALL)));
    }

    #[test]
    fn a_new_size_or_a_new_window_reaches_the_same_layers() {
        let (hub, pages) = hub();
        hub.open("deck", "output", "s").unwrap();
        grey(&hub, SMALL, 1);
        assert_eq!(pages.draw("s"), Some((1, SMALL)));
        grey(&hub, (2, 6), 2);
        assert_eq!(pages.draw("s"), Some((2, (2, 6))));
        // The helper restarted. No window has these numbers, so no picture comes by itself.
        hub.release("deck");
        hub.ensure("deck", 1);
        assert!(!hub.wait_frame("deck", Duration::ZERO), "the old window's picture is gone");
        grey(&hub, (2, 6), 3);
        assert_eq!(pages.draw("s"), Some((3, (2, 6))));
        hub.release_all();
    }

    /// PowerPoint goes on, its mirror window is gone: the last picture would stay while the slides
    /// move on.
    #[test]
    fn a_show_that_loses_its_mirror_gives_its_layers_back_to_the_slide() {
        let decks = vec![deck("deck", "native", &[0, 0])];
        let app = Arc::new(TestApp::new(decks.clone()));
        let engine = FakeEngine::new(Arc::new(move || decks.clone()));
        let show = SlideShowHandle::new(Arc::new(engine.clone()), app.clone(), true, Timing::default());
        let _ = app.handle.set(show.clone());
        app.go(json!({ "type": "selectDeck", "deckId": "deck" }));
        wait("show open", || show.ready("deck"));

        let (hub, pages) = hub();
        let lost = |stream: &str| pages.0.lock().unwrap()[stream].lost;
        hub.open("deck", "output", "s").unwrap();
        hub.open("web", "output", "w").unwrap();
        grey(&hub, SMALL, 1);
        hub.put_colour("web", SMALL, [2, 2, 2, 255]).unwrap();
        assert_eq!(pages.draw("s"), Some((1, SMALL)));

        engine.emit_mirror_failed("deck");
        wait("mirror gone", || show.mirror_warning().is_some());
        follow(&show, &hub);
        follow(&show, &hub);
        assert_eq!(lost("s"), 1, "told once");
        assert!(!hub.wait_frame("deck", Duration::ZERO), "the old picture is gone");
        assert_eq!((lost("w"), pages.draw("w")), (0, Some((2, SMALL))), "a web page is no show");
    }

    #[test]
    fn a_capture_that_no_layer_shows_is_released() {
        let (hub, _pages) = hub();
        let runs = || hub.decks().contains_key("deck");
        hub.ensure("deck", 1);
        hub.release_idle(Duration::from_secs(60));
        assert!(runs(), "not idle yet");
        hub.open("deck", "main", "a").unwrap();
        hub.open("deck", "output", "b").unwrap();
        hub.release_idle(Duration::ZERO);
        assert!(runs());
        hub.close("main", "a");
        hub.release_idle(Duration::ZERO);
        assert!(runs(), "the output still shows it");
        hub.window_gone("output");
        hub.release_idle(Duration::ZERO);
        assert!(!runs());
    }

    #[test]
    fn an_overtaken_picture_copy_is_discarded_and_the_newest_picture_arrives() {
        use crate::slideshow::player_frames::test_util::FakeShm;
        let shm = Arc::new(FakeShm::new(SMALL.0, SMALL.1));
        shm.write_solid([10, 10, 10, 255]); // #1
        let fired = Arc::new(AtomicBool::new(false));
        let shm_hook = Arc::clone(&shm);
        let fired_hook = Arc::clone(&fired);
        let mem = PictureMemory::from_test_buf(
            Arc::clone(&shm.buf),
            Some(Arc::new(move || {
                if !fired_hook.swap(true, Ordering::SeqCst) {
                    shm_hook.write_solid([20, 20, 20, 255]); // #2
                    shm_hook.write_solid([30, 30, 30, 255]); // #3
                }
            })),
        )
        .unwrap();

        let (hub, pages) = hub();
        hub.open("deck", "output", "s").unwrap();
        hub.attach_pictures("deck", PathBuf::from("test-shm"), Arc::new(mem));
        // #1 was overtaken during copy -> never published; retry published #3.
        assert_eq!(pages.draw("s"), Some((30, SMALL)));

        // Subsequent picture wakes the reader thread and arrives.
        shm.write_solid([45, 45, 45, 255]); // #4
        hub.notify_picture("deck");
        wait("picture #4 arrives", || pages.draw("s") == Some((45, SMALL)));
        hub.release_all();
    }

    #[test]
    fn a_layer_that_answers_after_answer_limit_still_gets_the_newest_picture_without_a_new_event() {
        use crate::slideshow::player_frames::test_util::FakeShm;
        let shm = Arc::new(FakeShm::new(SMALL.0, SMALL.1));
        shm.write_solid([10, 10, 10, 255]); // #1
        let mem = PictureMemory::from_test_buf(Arc::clone(&shm.buf), None).unwrap();

        let (hub, pages) = hub();
        hub.open("deck", "output", "s").unwrap();
        hub.attach_pictures("deck", PathBuf::from("test-late"), Arc::new(mem));
        assert_eq!(pages.waiting("s"), 1, "#1 sent to the layer");

        // Final picture of a movement arrives while the layer has not answered #1 yet.
        shm.write_solid([20, 20, 20, 255]); // #2
        hub.notify_picture("deck");
        wait("hub publishes #2", || {
            hub.decks()
                .get("deck")
                .and_then(|d| d.pictures.as_ref())
                .is_some_and(|p| p.newest == 1)
        });

        // The layer misses ANSWER_LIMIT so `deliver` returns false; then it answers late with no
        // further `picture` event coming.
        thread::sleep(ANSWER_LIMIT + Duration::from_millis(40));
        assert_eq!(pages.draw("s"), Some((10, SMALL)));
        wait("late layer still gets #2 without a new event", || {
            pages.draw("s") == Some((20, SMALL))
        });
        hub.release_all();
    }

    #[cfg(windows)]
    #[test]
    fn a_player_deck_dropped_while_idle_shows_its_newest_picture_on_reopen_without_a_new_event() {
        use crate::slideshow::player_frames::test_util::FakeShm;
        let shm = FakeShm::new(SMALL.0, SMALL.1);
        shm.write_solid([55, 55, 55, 255]);
        let path = std::env::temp_dir().join(format!(
            "bridgecast-player-idle-{}.shm",
            std::process::id()
        ));
        shm.write_to_file(&path);

        let (hub, pages) = hub();
        hub.ensure_pictures("deck", &path).unwrap();
        assert!(hub.has_pictures("deck"));
        hub.release_idle(Duration::ZERO);
        assert!(!hub.decks().contains_key("deck"), "idle deck dropped");
        assert!(hub.has_pictures("deck"), "picture path kept until release");

        // Writer updates the file while nobody watches; no new `picture` event is delivered.
        shm.write_solid([88, 88, 88, 255]);
        shm.write_to_file(&path);

        hub.open("deck", "output", "s").unwrap();
        assert_eq!(pages.draw("s"), Some((88, SMALL)));
        hub.release("deck");
        assert!(!hub.has_pictures("deck"));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn a_session_without_a_window_is_not_lost_through_follow() {
        use crate::slideshow::{EngineEvent, EngineSession, Size, SlideShowEngine};

        struct HeadlessSession(String);
        impl EngineSession for HeadlessSession {
            fn deck_id(&self) -> &str {
                &self.0
            }
            fn window_id(&self) -> Option<&str> {
                None
            }
            fn next(&self) -> Result<Option<(i64, i64)>, String> {
                Ok(None)
            }
            fn prev(&self) -> Result<Option<(i64, i64)>, String> {
                Ok(None)
            }
            fn goto(&self, _index: i64) -> Result<(), String> {
                Ok(())
            }
            fn close(&self) -> Result<(), String> {
                Ok(())
            }
        }
        struct HeadlessEngine;
        impl SlideShowEngine for HeadlessEngine {
            fn open(
                &self,
                deck_id: &str,
                _file: &str,
                _canvas: Size,
            ) -> Result<Arc<dyn EngineSession>, String> {
                Ok(Arc::new(HeadlessSession(deck_id.to_string())))
            }
            fn subscribe(&self, _sink: Box<dyn Fn(EngineEvent) + Send + Sync>) {}
            fn ping(&self) -> Result<(), String> {
                Ok(())
            }
            fn edit(&self, _file: &str) -> Result<(), String> {
                Err("unsupported".into())
            }
            fn shutdown(&self) -> Result<(), String> {
                Ok(())
            }
        }

        let decks = vec![deck("deck", "native", &[0, 0])];
        let app = Arc::new(TestApp::new(decks));
        let show = SlideShowHandle::new(Arc::new(HeadlessEngine), app.clone(), true, Timing::default());
        let _ = app.handle.set(show.clone());
        app.go(json!({ "type": "selectDeck", "deckId": "deck" }));
        wait("headless show open", || show.ready("deck"));
        assert_eq!(show.window_id("deck"), None);
        assert_eq!(show.capture_window_id("deck"), None);

        let (hub, pages) = hub();
        hub.open("deck", "output", "s").unwrap();
        grey(&hub, SMALL, 77);
        assert_eq!(pages.draw("s"), Some((77, SMALL)));

        follow(&show, &hub);
        follow(&show, &hub);
        assert_eq!(pages.0.lock().unwrap()["s"].lost, 0, "headless session must not be lost");
        assert!(hub.wait_frame("deck", Duration::ZERO));
    }

    /// PowerPoint and web pages both reach the windows this way.
    #[cfg(windows)]
    #[test]
    fn the_stream_ends_on_the_newest_picture() {
        use crate::capture::test_window::TestWindow;
        for (name, window) in [
            ("PowerPoint mirror", TestWindow::powerpoint_mirror()),
            ("web page", TestWindow::web_page()),
        ] {
            let (hub, pages) = hub();
            hub.open("deck", "output", "s").unwrap();
            hub.ensure("deck", window.hwnd);
            let seen = std::cell::Cell::new(None);
            window.assert_newest_picture_wins(name, || {
                if let Some((level, _)) = pages.draw("s") {
                    seen.set(Some(level));
                }
                seen.get()
            });
            hub.release_all();
        }
    }
}
