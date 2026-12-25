// Probe only: commits memory (never touched) until only <keep> MB are left for everybody else.
use std::time::Instant;

#[repr(C)]
#[derive(Default)]
struct Mem {
    len: u32,
    load: u32,
    total_phys: u64,
    avail_phys: u64,
    total_commit: u64,
    avail_commit: u64,
    rest: [u64; 3],
}
#[link(name = "kernel32")]
unsafe extern "system" {
    fn GlobalMemoryStatusEx(m: *mut Mem) -> i32;
    fn VirtualAlloc(at: *const u8, size: usize, kind: u32, protect: u32) -> *mut u8;
}
fn free_commit_mb() -> u64 {
    let mut m = Mem { len: size_of::<Mem>() as u32, ..Default::default() };
    unsafe { GlobalMemoryStatusEx(&mut m) };
    m.avail_commit >> 20
}
fn main() {
    let keep: u64 = std::env::args().nth(1).unwrap().parse().unwrap();
    let start = Instant::now();
    let mut held = 0;
    while start.elapsed().as_secs() < 100_000 {
        let free = free_commit_mb();
        if free > keep + 32 {
            let mb = (free - keep).min(1024);
            if !unsafe { VirtualAlloc(std::ptr::null(), (mb as usize) << 20, 0x3000, 4) }.is_null() {
                held += mb;
                continue;
            }
        }
        println!("HOG holds {held} MB, free {free} MB");
        std::thread::sleep(std::time::Duration::from_secs(2));
    }
}
