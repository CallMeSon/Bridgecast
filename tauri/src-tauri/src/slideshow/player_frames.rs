//! Read-only shared memory reader for `ppt-player-host` slide pictures.
//!
//! Layout written by `native/ppt-player/src/bin/ppt-player-host/pictures.rs`:
//! - Bytes `0..64`: header of little-endian `u32` fields:
//!   `[0]` version (`1`), `[1]` width, `[2]` height, `[3]` places (`3`),
//!   `[4]` number of the newest picture (`AtomicU32`), `[5]` place of the newest picture (`AtomicU32`).
//! - Bytes `64..`: `places` contiguous BGRA8 buffers of `width * height * 4` bytes, top row first.
//!
//! Reader rule: load `number` (`Acquire`), load `place` (`Acquire`), copy that place, `SeqCst`
//! fence, load `number` again (`Acquire`); if `number` moved on by 2 or more, the copy is invalid
//! and must be discarded so the caller reads the newest picture again.

use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering, fence};

#[cfg(test)]
use std::sync::Arc;

pub const VERSION: u32 = 1;
pub const HEADER_BYTES: usize = 64;
pub const PLACES: u32 = 3;

/// Validated metadata from the 64-byte header.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Header {
    pub width: usize,
    pub height: usize,
    pub places: usize,
    pub slot_bytes: usize,
}

/// Validates the header and total buffer size without panicking.
pub fn parse_header(bytes: &[u8]) -> Result<Header, String> {
    if bytes.len() < HEADER_BYTES {
        return Err(format!(
            "picture memory too small: {} bytes (need at least {HEADER_BYTES})",
            bytes.len()
        ));
    }
    let u32_at = |off: usize| -> u32 {
        u32::from_le_bytes([bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]])
    };
    let version = u32_at(0);
    let width = u32_at(4) as usize;
    let height = u32_at(8) as usize;
    let places = u32_at(12);
    if version != VERSION {
        return Err(format!("unsupported picture memory version {version}"));
    }
    if width == 0 || height == 0 {
        return Err(format!("invalid picture size {width}x{height}"));
    }
    if places != PLACES {
        return Err(format!("unsupported picture places {places} (expected {PLACES})"));
    }
    let slot_bytes = width
        .checked_mul(height)
        .and_then(|n| n.checked_mul(4))
        .ok_or_else(|| "picture size overflow".to_string())?;
    let expected = slot_bytes
        .checked_mul(places as usize)
        .and_then(|n| n.checked_add(HEADER_BYTES))
        .ok_or_else(|| "picture memory size overflow".to_string())?;
    if bytes.len() != expected {
        return Err(format!(
            "picture memory size mismatch: {} bytes (expected {expected})",
            bytes.len()
        ));
    }
    Ok(Header {
        width,
        height,
        places: places as usize,
        slot_bytes,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CopyResult {
    /// No picture has been published yet (`number == 0`).
    Empty,
    /// Copied picture `number` cleanly (not overtaken by 2 or more).
    Copied(u32),
    /// Writer advanced by 2 or more during the copy (or place was out of range): discard and retry.
    Overtaken,
}

#[cfg(windows)]
struct MappedView {
    view: windows::Win32::System::Memory::MEMORY_MAPPED_VIEW_ADDRESS,
}

#[cfg(windows)]
impl Drop for MappedView {
    fn drop(&mut self) {
        if !self.view.Value.is_null() {
            // SAFETY: `self.view` was returned by `MapViewOfFile` and is unmapped once on drop.
            let _ = unsafe { windows::Win32::System::Memory::UnmapViewOfFile(self.view) };
        }
    }
}

enum Backing {
    #[cfg(windows)]
    Mapped(MappedView),
    #[cfg(test)]
    TestBuf(Arc<Vec<AtomicU32>>),
}

pub struct PictureMemory {
    backing: Backing,
    header: Header,
    /// Test-only hook fired after copying bytes and before the second `number` load so tests can
    /// deterministically simulate a writer overtaking the reader by 2+ pictures.
    #[cfg(test)]
    on_copy: Option<Arc<dyn Fn() + Send + Sync>>,
}

// SAFETY: The mapped view is read-only and stays valid for the lifetime of `PictureMemory`.
// Cross-process reads synchronize with the writer via `AtomicU32` Acquire/SeqCst operations.
unsafe impl Send for PictureMemory {}
unsafe impl Sync for PictureMemory {}

impl PictureMemory {
    #[cfg(windows)]
    pub fn open(path: &Path) -> Result<Self, String> {
        use std::os::windows::fs::OpenOptionsExt;
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::{CloseHandle, HANDLE};
        use windows::Win32::System::Memory::{
            CreateFileMappingW, FILE_MAP_READ, MapViewOfFile, PAGE_READONLY,
        };
        use windows::core::PCWSTR;

        const FILE_SHARE_ALL: u32 = 0x1 | 0x2 | 0x4; // READ | WRITE | DELETE
        let file = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_ALL)
            .open(path)
            .map_err(|e| format!("open picture memory {}: {e}", path.display()))?;
        let file_len = file
            .metadata()
            .map_err(|e| format!("picture memory metadata: {e}"))?
            .len();
        let len = usize::try_from(file_len)
            .map_err(|_| format!("picture memory size out of range: {file_len}"))?;
        if len < HEADER_BYTES {
            return Err(format!(
                "picture memory too small: {len} bytes (need at least {HEADER_BYTES})"
            ));
        }

        // SAFETY: `file` is open for read; `mapping` is closed immediately after `MapViewOfFile`
        // (the mapped view holds its own kernel reference until `UnmapViewOfFile`).
        let view = unsafe {
            let mapping = CreateFileMappingW(
                HANDLE(file.as_raw_handle()),
                None,
                PAGE_READONLY,
                0,
                0,
                PCWSTR::null(),
            )
            .map_err(|e| format!("CreateFileMappingW: {e}"))?;
            let view = MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, len);
            let _ = CloseHandle(mapping);
            view
        };
        if view.Value.is_null() {
            return Err(format!(
                "MapViewOfFile failed: {}",
                std::io::Error::last_os_error()
            ));
        }
        let mapped = MappedView { view };
        // SAFETY: `mapped.view.Value` is non-null and mapped read-only for `len` bytes.
        let bytes = unsafe { std::slice::from_raw_parts(mapped.view.Value.cast::<u8>(), len) };
        let header = parse_header(bytes)?;
        Ok(Self {
            backing: Backing::Mapped(mapped),
            header,
            #[cfg(test)]
            on_copy: None,
        })
    }

    #[cfg(not(windows))]
    pub fn open(_path: &Path) -> Result<Self, String> {
        Err("player picture memory is supported on Windows only".into())
    }

    #[cfg(test)]
    pub(crate) fn from_test_buf(
        buf: Arc<Vec<AtomicU32>>,
        on_copy: Option<Arc<dyn Fn() + Send + Sync>>,
    ) -> Result<Self, String> {
        let len = buf.len() * 4;
        // SAFETY: `buf` is a contiguous array of `AtomicU32` (4-byte aligned, plain `u32` layout).
        let bytes = unsafe { std::slice::from_raw_parts(buf.as_ptr().cast::<u8>(), len) };
        let header = parse_header(bytes)?;
        Ok(Self {
            backing: Backing::TestBuf(buf),
            header,
            on_copy,
        })
    }

    fn base_ptr(&self) -> *const u8 {
        match &self.backing {
            #[cfg(windows)]
            Backing::Mapped(m) => m.view.Value.cast::<u8>(),
            #[cfg(test)]
            Backing::TestBuf(b) => b.as_ptr().cast::<u8>(),
        }
    }

    pub fn size(&self) -> (usize, usize) {
        (self.header.width, self.header.height)
    }

    pub fn newest_number(&self) -> u32 {
        // SAFETY: Mapping is at least `HEADER_BYTES` (64) bytes and 4-byte aligned; offset 16 holds `number`.
        let atom = unsafe { &*(self.base_ptr().add(16).cast::<AtomicU32>()) };
        u32::from_le(atom.load(Ordering::Acquire))
    }

    /// Copies the newest picture into `dst` (which must have room for `width * height * 4` bytes).
    /// Returns `CopyResult::Overtaken` if `number` moved on by 2 or more during the copy.
    ///
    /// # Safety
    /// `dst` must be valid for writes of `self.header.slot_bytes` bytes and not alias the mapping.
    pub unsafe fn copy_newest(&self, dst: *mut u8) -> CopyResult {
        let base = self.base_ptr();
        // SAFETY: Mapping is page/u32 aligned and >= 64 bytes; offsets 16 and 20 hold `number` and `place`.
        let (num_atom, place_atom) = unsafe {
            (
                &*(base.add(16).cast::<AtomicU32>()),
                &*(base.add(20).cast::<AtomicU32>()),
            )
        };
        let n1 = u32::from_le(num_atom.load(Ordering::Acquire));
        if n1 == 0 {
            return CopyResult::Empty;
        }
        let place = u32::from_le(place_atom.load(Ordering::Acquire)) as usize;
        if place >= self.header.places {
            return CopyResult::Overtaken;
        }
        let src_off = HEADER_BYTES + place * self.header.slot_bytes;
        // SAFETY: `parse_header` verified `HEADER_BYTES + places * slot_bytes == len`, and caller guarantees `dst`.
        unsafe {
            std::ptr::copy_nonoverlapping(base.add(src_off), dst, self.header.slot_bytes);
        }
        #[cfg(test)]
        if let Some(hook) = &self.on_copy {
            hook();
        }
        fence(Ordering::SeqCst);
        let n2 = u32::from_le(num_atom.load(Ordering::Acquire));
        if n2.wrapping_sub(n1) >= 2 {
            return CopyResult::Overtaken;
        }
        CopyResult::Copied(n1)
    }
}

#[cfg(test)]
pub(crate) mod test_util {
    use super::*;

    /// In-memory writer using the exact same triple-buffered layout as `ppt-player-host/pictures.rs`.
    pub struct FakeShm {
        pub buf: Arc<Vec<AtomicU32>>,
        width: usize,
        height: usize,
        slot_words: usize,
    }

    impl FakeShm {
        pub fn new(width: usize, height: usize) -> Self {
            let slot_words = width * height;
            let total_words = HEADER_BYTES / 4 + slot_words * PLACES as usize;
            let buf: Vec<AtomicU32> = (0..total_words).map(|_| AtomicU32::new(0)).collect();
            buf[0].store(VERSION.to_le(), Ordering::Relaxed);
            buf[1].store((width as u32).to_le(), Ordering::Relaxed);
            buf[2].store((height as u32).to_le(), Ordering::Relaxed);
            buf[3].store(PLACES.to_le(), Ordering::Relaxed);
            Self {
                buf: Arc::new(buf),
                width,
                height,
                slot_words,
            }
        }

        /// Writes a solid BGRA colour into the next place and advances `place` and `number`.
        pub fn write_solid(&self, bgra: [u8; 4]) -> u32 {
            let cur_num = u32::from_le(self.buf[4].load(Ordering::Acquire));
            let cur_place = u32::from_le(self.buf[5].load(Ordering::Acquire));
            let next_place = if cur_num == 0 { 0 } else { (cur_place + 1) % PLACES };
            let next_num = match cur_num.wrapping_add(1) {
                0 => 1,
                n => n,
            };
            let pixel = u32::from_le_bytes(bgra);
            let start = HEADER_BYTES / 4 + next_place as usize * self.slot_words;
            for i in 0..self.slot_words {
                self.buf[start + i].store(pixel, Ordering::Relaxed);
            }
            self.buf[5].store(next_place.to_le(), Ordering::Release);
            self.buf[4].store(next_num.to_le(), Ordering::SeqCst);
            next_num
        }

        /// Writes the exact backing bytes to a real file without truncating (safe on Windows even
        /// if a previous read-only mapping is still unmapping).
        pub fn write_to_file(&self, path: &Path) {
            use std::io::Write;
            let mut raw = Vec::with_capacity(self.buf.len() * 4);
            for w in self.buf.iter() {
                raw.extend_from_slice(&w.load(Ordering::Acquire).to_le_bytes());
            }
            let mut opts = std::fs::OpenOptions::new();
            opts.create(true).write(true);
            #[cfg(windows)]
            {
                use std::os::windows::fs::OpenOptionsExt;
                opts.share_mode(0x1 | 0x2 | 0x4);
            }
            let mut f = opts.open(path).unwrap();
            f.write_all(&raw).unwrap();
            f.flush().unwrap();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    fn make_raw(version: u32, w: u32, h: u32, places: u32, extra_bytes: usize) -> Vec<u8> {
        let mut raw = vec![0u8; HEADER_BYTES + extra_bytes];
        raw[0..4].copy_from_slice(&version.to_le_bytes());
        raw[4..8].copy_from_slice(&w.to_le_bytes());
        raw[8..12].copy_from_slice(&h.to_le_bytes());
        raw[12..16].copy_from_slice(&places.to_le_bytes());
        raw
    }

    #[test]
    fn head_check_rejects_invalid_headers_without_panicking() {
        assert!(parse_header(&[0u8; 10]).is_err(), "too short");
        assert!(parse_header(&make_raw(2, 4, 2, 3, 4 * 2 * 4 * 3)).is_err(), "bad version");
        assert!(parse_header(&make_raw(1, 0, 2, 3, 0)).is_err(), "zero width");
        assert!(parse_header(&make_raw(1, 4, 0, 3, 0)).is_err(), "zero height");
        assert!(parse_header(&make_raw(1, 4, 2, 2, 4 * 2 * 4 * 2)).is_err(), "wrong places");
        assert!(parse_header(&make_raw(1, 4, 2, 3, 4 * 2 * 4 * 3 - 4)).is_err(), "truncated");
        assert!(parse_header(&make_raw(1, 4, 2, 3, 4 * 2 * 4 * 3 + 4)).is_err(), "oversized");
        assert!(parse_header(&make_raw(1, u32::MAX, u32::MAX, 3, 0)).is_err(), "overflow");

        let ok = parse_header(&make_raw(1, 4, 2, 3, 4 * 2 * 4 * 3)).unwrap();
        assert_eq!(ok, Header { width: 4, height: 2, places: 3, slot_bytes: 32 });
    }

    #[test]
    fn overtaken_copy_is_rejected_and_next_copy_reads_newest() {
        let shm = Arc::new(test_util::FakeShm::new(4, 2));
        shm.write_solid([10, 10, 10, 255]); // #1
        let fired = Arc::new(AtomicBool::new(false));
        let shm_hook = Arc::clone(&shm);
        let fired_hook = Arc::clone(&fired);
        let mem = PictureMemory::from_test_buf(
            Arc::clone(&shm.buf),
            Some(Arc::new(move || {
                if !fired_hook.swap(true, Ordering::SeqCst) {
                    // Advance by 2 while the first copy is in flight.
                    shm_hook.write_solid([20, 20, 20, 255]); // #2
                    shm_hook.write_solid([30, 30, 30, 255]); // #3
                }
            })),
        )
        .unwrap();

        let mut dst = vec![0u8; 4 * 2 * 4];
        // First copy saw #1 before copy and #3 after -> overtaken!
        assert_eq!(unsafe { mem.copy_newest(dst.as_mut_ptr()) }, CopyResult::Overtaken);
        // Second copy reads #3 cleanly.
        assert_eq!(unsafe { mem.copy_newest(dst.as_mut_ptr()) }, CopyResult::Copied(3));
        assert_eq!(&dst[0..4], &[30, 30, 30, 255]);
    }
}
