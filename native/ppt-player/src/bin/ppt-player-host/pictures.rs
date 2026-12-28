//! Triple-buffered BGRA shared memory for one open deck's pictures.
//!
//! Layout (little-endian):
//! - Bytes `0..64`: header of `u32` fields:
//!   `[0]` version (1), `[1]` width, `[2]` height, `[3]` places (3),
//!   `[4]` number of the newest picture (`AtomicU32`), `[5]` place of the newest picture (`AtomicU32`),
//!   remaining bytes zero.
//! - Bytes `64..`: 3 contiguous places of `width * height * 4` bytes (straight BGRA8, top row first).
//!
//! Writer always writes to a place other than the newest, stores `place` with `Release` order and
//! `number` with `SeqCst` order (stronger than `Release`, also keeping the next write to a recycled
//! place ordered after the previous publish on ARM64). A reader reads `number` (`Acquire`), then
//! `place` (`Acquire`), copies that place, fences (`SeqCst`), reads `number` again (`Acquire`),
//! and discards the copy if `number` moved on by 2 or more.

use std::fs::{File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};

use memmap2::MmapMut;
use ppt_player::FrameImage;

pub const VERSION: u32 = 1;
pub const HEADER_BYTES: usize = 64;
pub const PLACES: u32 = 3;

static NEXT_SEQ: AtomicU64 = AtomicU64::new(1);

pub struct Pictures {
    mmap: Option<MmapMut>,
    file: Option<File>,
    path: PathBuf,
    width: u32,
    height: u32,
    slot_bytes: usize,
    number: u32,
    place: u32,
}

impl Pictures {
    pub fn create(width: u32, height: u32) -> io::Result<Self> {
        let slot_bytes = (width as usize)
            .checked_mul(height as usize)
            .and_then(|n| n.checked_mul(4))
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "picture size overflow"))?;
        let total_bytes = slot_bytes
            .checked_mul(PLACES as usize)
            .and_then(|n| n.checked_add(HEADER_BYTES))
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "mapping size overflow"))?;

        let (file, path) = create_backing_file()?;
        let init = (|| -> io::Result<MmapMut> {
            file.set_len(total_bytes as u64)?;
            // SAFETY: The backing file was just created exclusively by this process with length
            // `total_bytes`, and is kept open and fixed-size for the lifetime of the mapping.
            let mut mmap = unsafe { MmapMut::map_mut(&file)? };
            mmap[..HEADER_BYTES].fill(0);
            write_u32_le(&mut mmap[0..4], VERSION);
            write_u32_le(&mut mmap[4..8], width);
            write_u32_le(&mut mmap[8..12], height);
            write_u32_le(&mut mmap[12..16], PLACES);
            write_u32_le(&mut mmap[16..20], 0);
            write_u32_le(&mut mmap[20..24], 0);
            Ok(mmap)
        })();
        let mmap = match init {
            Ok(m) => m,
            Err(e) => {
                drop(file);
                let _ = std::fs::remove_file(&path);
                return Err(e);
            }
        };

        Ok(Self {
            mmap: Some(mmap),
            file: Some(file),
            path,
            width,
            height,
            slot_bytes,
            number: 0,
            place: 0,
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Writes `frame` into a place that is not currently published, updates the header atomically,
    /// and returns the new picture number.
    pub fn write_frame(&mut self, frame: &FrameImage) -> u32 {
        assert_eq!(frame.width, self.width, "frame width mismatch");
        assert_eq!(frame.height, self.height, "frame height mismatch");

        let next_place = if self.number == 0 { 0 } else { (self.place + 1) % PLACES };
        let next_number = match self.number.wrapping_add(1) {
            0 => 1,
            n => n,
        };
        let start = HEADER_BYTES + (next_place as usize) * self.slot_bytes;
        let end = start + self.slot_bytes;

        let mmap = self.mmap.as_mut().expect("mapping open until drop");
        frame.write_straight_bgra(&mut mmap[start..end]);

        let base = mmap.as_mut_ptr();
        // SAFETY: `mmap` is page-aligned and at least `HEADER_BYTES` (64) bytes long, so offsets
        // 16 and 20 are 4-byte aligned within the mapping.
        unsafe {
            let number_atom = &*(base.add(16) as *const AtomicU32);
            let place_atom = &*(base.add(20) as *const AtomicU32);
            place_atom.store(next_place.to_le(), Ordering::Release);
            number_atom.store(next_number.to_le(), Ordering::SeqCst);
        }

        self.place = next_place;
        self.number = next_number;
        next_number
    }
}

impl Drop for Pictures {
    fn drop(&mut self) {
        // Unmap and close the handle before removing the file (required on Windows).
        self.mmap.take();
        self.file.take();
        let _ = std::fs::remove_file(&self.path);
    }
}

fn write_u32_le(dst: &mut [u8], v: u32) {
    dst.copy_from_slice(&v.to_le_bytes());
}

fn shm_dir() -> PathBuf {
    #[cfg(target_os = "linux")]
    {
        let shm = Path::new("/dev/shm");
        if shm.is_dir() {
            return shm.to_path_buf();
        }
    }
    std::env::temp_dir()
}

fn create_backing_file() -> io::Result<(File, PathBuf)> {
    let dir = shm_dir();
    let pid = std::process::id();
    for _ in 0..64 {
        let seq = NEXT_SEQ.fetch_add(1, Ordering::Relaxed);
        let path = dir.join(format!("bridgecast-ppt-{pid}-{seq}.shm"));
        let mut opts = OpenOptions::new();
        opts.read(true).write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            // FILE_ATTRIBUTE_TEMPORARY: keep pages in system cache instead of flushing to disk.
            const FILE_ATTRIBUTE_TEMPORARY: u32 = 0x0000_0100;
            opts.attributes(FILE_ATTRIBUTE_TEMPORARY);
        }
        match opts.open(&path) {
            Ok(file) => return Ok((file, path)),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "could not allocate unique shared memory file",
    ))
}
