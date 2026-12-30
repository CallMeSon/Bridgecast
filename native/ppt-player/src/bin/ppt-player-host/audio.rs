//! Raw 48 kHz stereo little-endian f32 PCM stream for one open deck.
//!
//! Uses a Windows named pipe (`\\.\pipe\bridgecast-ppt-audio-<pid>-<seq>`) on Windows and a Unix
//! domain socket in the temp directory on Linux and macOS. Pushing samples never blocks the deck
//! thread: if nobody is connected or the reader falls behind, excess chunks are dropped while
//! keeping stereo frame boundaries intact.

use std::collections::VecDeque;
use std::io;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

pub const SAMPLE_RATE: u32 = 48_000;
pub const CHANNELS: usize = 2;
/// 10 ms chunks (3840 bytes): fits comfortably twice inside macOS's 8 KiB default Unix socket
/// buffer while keeping audio latency low.
pub const CHUNK_FRAMES: usize = 480;
pub const CHUNK_BYTES: usize = CHUNK_FRAMES * CHANNELS * 4;
/// At most 40 ms buffered in user space so a press or pause is heard at once.
const MAX_QUEUED_CHUNKS: usize = 4;

static NEXT_SEQ: AtomicU64 = AtomicU64::new(1);

fn samples_to_le_bytes(samples: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(samples.len() * 4);
    for &s in samples {
        let clamped = if s.is_finite() { s.clamp(-1.0, 1.0) } else { 0.0 };
        out.extend_from_slice(&clamped.to_le_bytes());
    }
    out
}

#[cfg(unix)]
mod platform {
    use super::*;
    use std::ffi::c_void;
    use std::io::Write;
    use std::os::fd::AsRawFd;
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::PathBuf;
    use std::sync::Condvar;
    use std::time::Duration;

    #[repr(C)]
    struct PollFd {
        fd: i32,
        events: i16,
        #[allow(dead_code)]
        revents: i16,
    }

    #[cfg(target_os = "macos")]
    type Nfds = u32;
    #[cfg(not(target_os = "macos"))]
    type Nfds = usize;

    const POLLIN: i16 = 0x0001;
    const POLLOUT: i16 = 0x0004;

    #[cfg(target_os = "macos")]
    const SOL_SOCKET: i32 = 0xffff;
    #[cfg(target_os = "macos")]
    const SO_SNDBUF: i32 = 0x1001;

    #[cfg(not(target_os = "macos"))]
    const SOL_SOCKET: i32 = 1;
    #[cfg(not(target_os = "macos"))]
    const SO_SNDBUF: i32 = 7;

    unsafe extern "C" {
        fn poll(fds: *mut PollFd, nfds: Nfds, timeout: i32) -> i32;
        fn setsockopt(
            socket: i32,
            level: i32,
            option_name: i32,
            option_value: *const c_void,
            option_len: u32,
        ) -> i32;
    }

    struct Shared {
        queue: Mutex<VecDeque<Vec<u8>>>,
        cv: Condvar,
        connected: AtomicBool,
        conn_gen: AtomicU64,
        pushed: AtomicU64,
        dropped: AtomicU64,
        stop: AtomicBool,
    }

    pub struct AudioPipe {
        path: String,
        sock_path: PathBuf,
        wake_tx: UnixStream,
        shared: Arc<Shared>,
        worker: Option<JoinHandle<()>>,
    }

    impl AudioPipe {
        pub fn start(on_connect: impl Fn() + Send + Sync + 'static) -> io::Result<Self> {
            let pid = std::process::id();
            let seq = NEXT_SEQ.fetch_add(1, Ordering::Relaxed);
            // Keep the filename short so `sun_path` stays well under macOS's 104-byte limit.
            let sock_path = std::env::temp_dir().join(format!("bc-a-{pid}-{seq}.sock"));
            let _ = std::fs::remove_file(&sock_path);
            let listener = UnixListener::bind(&sock_path)?;
            let _ = std::fs::set_permissions(&sock_path, std::fs::Permissions::from_mode(0o600));
            listener.set_nonblocking(true)?;

            let (wake_tx, wake_rx) = UnixStream::pair()?;
            wake_tx.set_nonblocking(true)?;
            wake_rx.set_nonblocking(true)?;

            let shared = Arc::new(Shared {
                queue: Mutex::new(VecDeque::with_capacity(MAX_QUEUED_CHUNKS)),
                cv: Condvar::new(),
                connected: AtomicBool::new(false),
                conn_gen: AtomicU64::new(0),
                pushed: AtomicU64::new(0),
                dropped: AtomicU64::new(0),
                stop: AtomicBool::new(false),
            });
            let worker_shared = Arc::clone(&shared);
            let worker = std::thread::Builder::new()
                .name("ppt-host-audio".into())
                .spawn(move || run_unix(listener, wake_rx, worker_shared, on_connect))?;

            let path = sock_path.to_string_lossy().into_owned();
            Ok(Self { path, sock_path, wake_tx, shared, worker: Some(worker) })
        }

        pub fn path(&self) -> &str {
            &self.path
        }

        pub fn is_connected(&self) -> bool {
            self.shared.connected.load(Ordering::Acquire)
        }

        pub fn conn_gen(&self) -> u64 {
            self.shared.conn_gen.load(Ordering::Acquire)
        }

        pub fn push_bytes(&self, bytes: Vec<u8>) {
            if !self.is_connected() || bytes.is_empty() {
                return;
            }
            let mut q = self.shared.queue.lock().unwrap_or_else(|e| e.into_inner());
            while q.len() >= MAX_QUEUED_CHUNKS {
                q.pop_front();
                self.shared.dropped.fetch_add(1, Ordering::Relaxed);
            }
            q.push_back(bytes);
            self.shared.pushed.fetch_add(1, Ordering::Relaxed);
            self.shared.cv.notify_one();
        }

        pub fn clear_queue(&self) {
            let mut q = self.shared.queue.lock().unwrap_or_else(|e| e.into_inner());
            q.clear();
        }
    }

    impl Drop for AudioPipe {
        fn drop(&mut self) {
            {
                let _q = self.shared.queue.lock().unwrap_or_else(|e| e.into_inner());
                self.shared.stop.store(true, Ordering::Release);
                self.shared.cv.notify_all();
            }
            let _ = self.wake_tx.write(&[1]);
            if let Some(w) = self.worker.take() {
                let _ = w.join();
            }
            let _ = std::fs::remove_file(&self.sock_path);
        }
    }

    fn run_unix(
        listener: UnixListener,
        wake_rx: UnixStream,
        shared: Arc<Shared>,
        on_connect: impl Fn() + Send + Sync + 'static,
    ) {
        let listener_fd = listener.as_raw_fd();
        let wake_fd = wake_rx.as_raw_fd();

        while !shared.stop.load(Ordering::Acquire) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_nonblocking(true);
                    let sndbuf: i32 = 32_768;
                    // SAFETY: `stream` is a valid socket fd and `sndbuf` is a 4-byte `i32`.
                    unsafe {
                        setsockopt(
                            stream.as_raw_fd(),
                            SOL_SOCKET,
                            SO_SNDBUF,
                            &sndbuf as *const i32 as *const c_void,
                            4,
                        );
                    }
                    {
                        let mut q = shared.queue.lock().unwrap_or_else(|e| e.into_inner());
                        q.clear();
                    }
                    shared.conn_gen.fetch_add(1, Ordering::AcqRel);
                    shared.connected.store(true, Ordering::Release);
                    on_connect();

                    let stream_fd = stream.as_raw_fd();
                    let mut pending = Vec::new();
                    let mut offset = 0usize;
                    'client: while !shared.stop.load(Ordering::Acquire) {
                        if offset >= pending.len() {
                            let mut q = shared.queue.lock().unwrap_or_else(|e| e.into_inner());
                            if q.is_empty() && !shared.stop.load(Ordering::Acquire) {
                                let (guard, _) = shared
                                    .cv
                                    .wait_timeout(q, Duration::from_millis(20))
                                    .unwrap_or_else(|e| e.into_inner());
                                q = guard;
                            }
                            if shared.stop.load(Ordering::Acquire) {
                                break 'client;
                            }
                            let Some(chunk) = q.pop_front() else {
                                continue;
                            };
                            pending = chunk;
                            offset = 0;
                        }
                        while offset < pending.len() {
                            match stream.write(&pending[offset..]) {
                                Ok(0) => break 'client,
                                Ok(n) => offset += n,
                                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                                Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                                    // Wait for socket writability (or stop) without burning CPU or
                                    // stalling for a fixed sleep; `push_bytes` caps the queue so
                                    // pictures are never slowed by a stalled reader.
                                    let mut fds = [
                                        PollFd { fd: stream_fd, events: POLLOUT, revents: 0 },
                                        PollFd { fd: wake_fd, events: POLLIN, revents: 0 },
                                    ];
                                    // SAFETY: `fds` points to 2 valid stack `PollFd` entries.
                                    unsafe {
                                        poll(fds.as_mut_ptr(), 2, 20);
                                    }
                                    if shared.stop.load(Ordering::Acquire) {
                                        break 'client;
                                    }
                                }
                                Err(_) => break 'client,
                            }
                        }
                    }

                    shared.connected.store(false, Ordering::Release);
                    let pushed = shared.pushed.swap(0, Ordering::Relaxed);
                    let dropped = shared.dropped.swap(0, Ordering::Relaxed);
                    if dropped > 0 {
                        eprintln!("HOST_AUDIO_PIPE_DROPS os={} pushed={pushed} dropped={dropped}", std::env::consts::OS);
                    }
                    let mut q = shared.queue.lock().unwrap_or_else(|e| e.into_inner());
                    q.clear();
                }
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                    let mut fds = [
                        PollFd { fd: listener_fd, events: POLLIN, revents: 0 },
                        PollFd { fd: wake_fd, events: POLLIN, revents: 0 },
                    ];
                    // SAFETY: `fds` points to 2 valid stack `PollFd` entries.
                    unsafe {
                        poll(fds.as_mut_ptr(), 2, -1);
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::ffi::c_void;
    use std::ptr;

    const INVALID_HANDLE_VALUE: *mut c_void = -1isize as *mut c_void;
    const PIPE_ACCESS_OUTBOUND: u32 = 0x0000_0002;
    const FILE_FLAG_OVERLAPPED: u32 = 0x4000_0000;
    const FILE_FLAG_FIRST_PIPE_INSTANCE: u32 = 0x0008_0000;
    const PIPE_TYPE_BYTE: u32 = 0x0000_0000;
    const PIPE_WAIT: u32 = 0x0000_0000;
    const PIPE_REJECT_REMOTE_CLIENTS: u32 = 0x0000_0008;
    /// 32 KiB ~ 85 ms at 48 kHz stereo f32 (strictly under the 100 ms lead limit).
    const PIPE_OUT_BUFFER_BYTES: u32 = 32_768;
    const ERROR_IO_PENDING: u32 = 997;
    const ERROR_PIPE_CONNECTED: u32 = 535;
    const WAIT_OBJECT_0: u32 = 0;
    const INFINITE: u32 = 0xFFFF_FFFF;

    #[repr(C)]
    struct Overlapped {
        internal: usize,
        internal_high: usize,
        offset: u32,
        offset_high: u32,
        h_event: *mut c_void,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateNamedPipeW(
            lp_name: *const u16,
            dw_open_mode: u32,
            dw_pipe_mode: u32,
            n_max_instances: u32,
            n_out_buffer_size: u32,
            n_in_buffer_size: u32,
            n_default_time_out: u32,
            lp_security_attributes: *mut c_void,
        ) -> *mut c_void;
        fn ConnectNamedPipe(h_named_pipe: *mut c_void, lp_overlapped: *mut Overlapped) -> i32;
        fn DisconnectNamedPipe(h_named_pipe: *mut c_void) -> i32;
        fn WriteFile(
            h_file: *mut c_void,
            lp_buffer: *const u8,
            n_number_of_bytes_to_write: u32,
            lp_number_of_bytes_written: *mut u32,
            lp_overlapped: *mut Overlapped,
        ) -> i32;
        fn CreateEventW(
            lp_event_attributes: *mut c_void,
            b_manual_reset: i32,
            b_initial_state: i32,
            lp_name: *const u16,
        ) -> *mut c_void;
        fn SetEvent(h_event: *mut c_void) -> i32;
        fn ResetEvent(h_event: *mut c_void) -> i32;
        fn WaitForMultipleObjects(
            n_count: u32,
            lp_handles: *const *mut c_void,
            b_wait_all: i32,
            dw_milliseconds: u32,
        ) -> u32;
        fn GetOverlappedResult(
            h_file: *mut c_void,
            lp_overlapped: *mut Overlapped,
            lp_number_of_bytes_transferred: *mut u32,
            b_wait: i32,
        ) -> i32;
        fn CancelIoEx(h_file: *mut c_void, lp_overlapped: *mut Overlapped) -> i32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
        fn GetLastError() -> u32;
    }

    struct Handle(*mut c_void);

    // SAFETY: Win32 kernel handles (events and pipes) may be shared/moved across threads.
    unsafe impl Send for Handle {}
    unsafe impl Sync for Handle {}

    impl Drop for Handle {
        fn drop(&mut self) {
            if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
                // SAFETY: `self.0` is an owned Win32 kernel handle.
                unsafe {
                    CloseHandle(self.0);
                }
            }
        }
    }

    fn create_event(manual_reset: bool) -> io::Result<Handle> {
        // SAFETY: Valid Win32 API call with null attributes and unnamed event.
        let h = unsafe { CreateEventW(ptr::null_mut(), i32::from(manual_reset), 0, ptr::null()) };
        if h.is_null() {
            Err(io::Error::last_os_error())
        } else {
            Ok(Handle(h))
        }
    }

    struct Shared {
        queue: Mutex<VecDeque<Vec<u8>>>,
        connected: AtomicBool,
        conn_gen: AtomicU64,
        stop: AtomicBool,
        stop_event: Handle,
        data_event: Handle,
    }

    pub struct AudioPipe {
        path: String,
        shared: Arc<Shared>,
        worker: Option<JoinHandle<()>>,
    }

    impl AudioPipe {
        pub fn start(on_connect: impl Fn() + Send + Sync + 'static) -> io::Result<Self> {
            let pid = std::process::id();
            let seq = NEXT_SEQ.fetch_add(1, Ordering::Relaxed);
            let path = format!(r"\\.\pipe\bridgecast-ppt-audio-{pid}-{seq}");
            let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();

            // SAFETY: Valid null-terminated UTF-16 pipe name and Win32 flags.
            let raw_pipe = unsafe {
                CreateNamedPipeW(
                    wide.as_ptr(),
                    PIPE_ACCESS_OUTBOUND | FILE_FLAG_OVERLAPPED | FILE_FLAG_FIRST_PIPE_INSTANCE,
                    PIPE_TYPE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                    1,
                    PIPE_OUT_BUFFER_BYTES,
                    0,
                    0,
                    ptr::null_mut(),
                )
            };
            if raw_pipe == INVALID_HANDLE_VALUE {
                return Err(io::Error::last_os_error());
            }
            let pipe = Handle(raw_pipe);
            let stop_event = create_event(true)?;
            let data_event = create_event(false)?;
            let io_event = create_event(true)?;

            let shared = Arc::new(Shared {
                queue: Mutex::new(VecDeque::with_capacity(MAX_QUEUED_CHUNKS)),
                connected: AtomicBool::new(false),
                conn_gen: AtomicU64::new(0),
                stop: AtomicBool::new(false),
                stop_event,
                data_event,
            });
            let worker_shared = Arc::clone(&shared);
            let worker = std::thread::Builder::new()
                .name("ppt-host-audio".into())
                .spawn(move || run_windows(pipe, io_event, worker_shared, on_connect))?;

            Ok(Self { path, shared, worker: Some(worker) })
        }

        pub fn path(&self) -> &str {
            &self.path
        }

        pub fn is_connected(&self) -> bool {
            self.shared.connected.load(Ordering::Acquire)
        }

        pub fn conn_gen(&self) -> u64 {
            self.shared.conn_gen.load(Ordering::Acquire)
        }

        pub fn push_bytes(&self, bytes: Vec<u8>) {
            if !self.is_connected() || bytes.is_empty() {
                return;
            }
            let mut q = self.shared.queue.lock().unwrap_or_else(|e| e.into_inner());
            while q.len() >= MAX_QUEUED_CHUNKS {
                q.pop_front();
            }
            q.push_back(bytes);
            drop(q);
            // SAFETY: `data_event` is an owned valid Win32 event handle.
            unsafe {
                SetEvent(self.shared.data_event.0);
            }
        }

        pub fn clear_queue(&self) {
            let mut q = self.shared.queue.lock().unwrap_or_else(|e| e.into_inner());
            q.clear();
        }
    }

    impl Drop for AudioPipe {
        fn drop(&mut self) {
            self.shared.stop.store(true, Ordering::Release);
            // SAFETY: `stop_event` is an owned valid Win32 event handle.
            unsafe {
                SetEvent(self.shared.stop_event.0);
            }
            if let Some(w) = self.worker.take() {
                let _ = w.join();
            }
        }
    }

    fn new_overlapped(io_event: *mut c_void) -> Overlapped {
        // SAFETY: `io_event` is a valid manual-reset Win32 event handle.
        unsafe {
            ResetEvent(io_event);
        }
        Overlapped { internal: 0, internal_high: 0, offset: 0, offset_high: 0, h_event: io_event }
    }

    fn run_windows(
        pipe: Handle,
        io_event: Handle,
        shared: Arc<Shared>,
        on_connect: impl Fn() + Send + Sync + 'static,
    ) {
        let stop_h = shared.stop_event.0;
        let data_h = shared.data_event.0;
        let io_h = io_event.0;

        'outer: while !shared.stop.load(Ordering::Acquire) {
            let mut ov = new_overlapped(io_h);
            // SAFETY: `pipe` and `ov` stay valid until `ConnectNamedPipe` finishes or is cancelled.
            let ok = unsafe { ConnectNamedPipe(pipe.0, &mut ov) };
            if ok == 0 {
                let err = unsafe { GetLastError() };
                if err == ERROR_IO_PENDING {
                    let handles = [stop_h, io_h];
                    let w = unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, INFINITE) };
                    if w == WAIT_OBJECT_0 {
                        unsafe {
                            CancelIoEx(pipe.0, &mut ov);
                            let mut dummy = 0u32;
                            GetOverlappedResult(pipe.0, &mut ov, &mut dummy, 1);
                        }
                        break 'outer;
                    }
                    if w != WAIT_OBJECT_0 + 1 {
                        break 'outer;
                    }
                    let mut dummy = 0u32;
                    if unsafe { GetOverlappedResult(pipe.0, &mut ov, &mut dummy, 0) } == 0 {
                        unsafe {
                            DisconnectNamedPipe(pipe.0);
                        }
                        continue;
                    }
                } else if err != ERROR_PIPE_CONNECTED {
                    unsafe {
                        DisconnectNamedPipe(pipe.0);
                    }
                    if shared.stop.load(Ordering::Acquire) {
                        break 'outer;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(10));
                    continue;
                }
            }

            {
                let mut q = shared.queue.lock().unwrap_or_else(|e| e.into_inner());
                q.clear();
            }
            shared.conn_gen.fetch_add(1, Ordering::AcqRel);
            shared.connected.store(true, Ordering::Release);
            on_connect();

            'client: while !shared.stop.load(Ordering::Acquire) {
                let chunk = {
                    let mut q = shared.queue.lock().unwrap_or_else(|e| e.into_inner());
                    q.pop_front()
                };
                let Some(chunk) = chunk else {
                    let handles = [stop_h, data_h];
                    let w = unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, INFINITE) };
                    if w == WAIT_OBJECT_0 {
                        break 'client;
                    }
                    continue;
                };

                let mut offset = 0usize;
                while offset < chunk.len() {
                    let mut ov = new_overlapped(io_h);
                    let rem = &chunk[offset..];
                    // SAFETY: `rem` and `ov` stay valid until `GetOverlappedResult` completes
                    // (including after `CancelIoEx` on stop).
                    let ok = unsafe {
                        WriteFile(
                            pipe.0,
                            rem.as_ptr(),
                            rem.len() as u32,
                            ptr::null_mut(),
                            &mut ov,
                        )
                    };
                    let mut written = 0u32;
                    if ok != 0 {
                        if unsafe { GetOverlappedResult(pipe.0, &mut ov, &mut written, 0) } == 0
                            || written == 0
                        {
                            break 'client;
                        }
                        offset += written as usize;
                    } else {
                        let err = unsafe { GetLastError() };
                        if err != ERROR_IO_PENDING {
                            break 'client;
                        }
                        let handles = [stop_h, io_h];
                        let w = unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, INFINITE) };
                        if w == WAIT_OBJECT_0 {
                            unsafe {
                                CancelIoEx(pipe.0, &mut ov);
                                GetOverlappedResult(pipe.0, &mut ov, &mut written, 1);
                            }
                            shared.connected.store(false, Ordering::Release);
                            unsafe {
                                DisconnectNamedPipe(pipe.0);
                            }
                            break 'outer;
                        }
                        if w != WAIT_OBJECT_0 + 1
                            || unsafe { GetOverlappedResult(pipe.0, &mut ov, &mut written, 0) } == 0
                            || written == 0
                        {
                            break 'client;
                        }
                        offset += written as usize;
                    }
                }
            }

            shared.connected.store(false, Ordering::Release);
            unsafe {
                DisconnectNamedPipe(pipe.0);
            }
            let mut q = shared.queue.lock().unwrap_or_else(|e| e.into_inner());
            q.clear();
        }
    }
}

pub struct AudioPipe(platform::AudioPipe);

impl AudioPipe {
    pub fn start(on_connect: impl Fn() + Send + Sync + 'static) -> io::Result<Self> {
        Ok(Self(platform::AudioPipe::start(on_connect)?))
    }

    pub fn path(&self) -> &str {
        self.0.path()
    }

    pub fn is_connected(&self) -> bool {
        self.0.is_connected()
    }

    pub fn conn_gen(&self) -> u64 {
        self.0.conn_gen()
    }

    pub fn push_samples(&self, samples: &[f32]) {
        if !self.is_connected() || samples.is_empty() {
            return;
        }
        self.0.push_bytes(samples_to_le_bytes(samples));
    }

    pub fn push_silence(&self) {
        if !self.is_connected() {
            return;
        }
        self.0.push_bytes(vec![0u8; CHUNK_BYTES]);
    }

    pub fn clear_queue(&self) {
        self.0.clear_queue();
    }
}
