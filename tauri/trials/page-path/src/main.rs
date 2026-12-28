//! Throwaway trial: how the picture of a web page gets from the page helper to the output windows.
//! One run measures one way with the real `web-bridge.exe`, one output window and one monitor
//! window, all off every display and without focus. The result is one line of JSON.
//!
//! page-path --helper <web-bridge.exe> --way mjpeg|shared-2d|shared-gl|dwm|track
//!           [--size 1920x1080] [--seconds 20] [--clicks 30] [--on-screen] [--page-on-screen]

#[allow(dead_code)]
#[path = "../../../src-tauri/src/capture.rs"]
mod capture;
#[allow(dead_code)]
#[path = "../../../src-tauri/src/slideshow/frames.rs"]
mod frames;
mod measure;
mod ui;

use base64::Engine;
use capture::win::WgcSession;
use measure::{Watch, cost, difference, round};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};
use ui::{Ui, UiThread};

const DECK: &str = "trial";
/// Every way but today's (30 a second) takes at most this many pictures a second.
const GAP: Duration = Duration::from_micros(16_000);

struct Args {
    helper: String,
    way: String,
    size: (i32, i32),
    seconds: Duration,
    clicks: usize,
    /// The output window on the display, which a person sees. Never on the owner's PC.
    on_screen: bool,
    page_on_screen: bool,
    /// A running app instead of our own windows.
    app: Option<u32>,
}

fn args() -> Args {
    let mut a = Args {
        helper: String::new(),
        way: "mjpeg".into(),
        size: (1920, 1080),
        seconds: Duration::from_secs(20),
        clicks: 30,
        on_screen: false,
        page_on_screen: false,
        app: None,
    };
    let mut it = std::env::args().skip(1);
    while let Some(k) = it.next() {
        if k == "--on-screen" {
            a.on_screen = true;
            continue;
        }
        if k == "--page-on-screen" {
            a.page_on_screen = true;
            continue;
        }
        let v = it.next().unwrap_or_else(|| panic!("{k} needs a value"));
        match k.as_str() {
            "--helper" => a.helper = v,
            "--way" => a.way = v,
            "--size" => {
                let (w, h) = v.split_once('x').expect("WxH");
                a.size = (w.parse().unwrap(), h.parse().unwrap());
            }
            "--seconds" => a.seconds = Duration::from_secs(v.parse().unwrap()),
            "--clicks" => a.clicks = v.parse().unwrap(),
            "--app" => a.app = Some(v.parse().unwrap()),
            _ => panic!("unknown argument {k}"),
        }
    }
    a
}

/// The pages of the trial on 127.0.0.1, which the browser treats as a safe origin.
fn serve_pages() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for mut s in listener.incoming().flatten() {
            std::thread::spawn(move || {
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).unwrap_or(0);
                let head = String::from_utf8_lossy(&buf[..n]).into_owned();
                let body = match head.split(' ').nth(1) {
                    Some("/anim") => include_str!("../pages/anim.html"),
                    Some("/text") => include_str!("../pages/text.html"),
                    Some("/out") => include_str!("../pages/out.html"),
                    _ => "",
                };
                let _ = write!(
                    s,
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
            });
        }
    });
    port
}

struct Helper {
    child: Child,
    stdin: ChildStdin,
    lines: mpsc::Receiver<Value>,
    next: i64,
    ready: bool,
}

impl Helper {
    fn start(exe: &str, data: &str) -> Self {
        let mut child = Command::new(exe)
            .args(["--user-data", data])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("web-bridge starts");
        let out = BufReader::new(child.stdout.take().unwrap());
        let (tx, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in out.lines().map_while(Result::ok) {
                let _ = serde_json::from_str(&line).map(|v| tx.send(v));
            }
        });
        Self { stdin: child.stdin.take().unwrap(), child, lines, next: 0, ready: false }
    }

    fn line(&mut self, limit: Duration) -> Value {
        let v = self.lines.recv_timeout(limit).expect("the page helper answers");
        if v["event"] == "status" {
            self.ready = v["status"] == "ready";
        }
        v
    }

    fn send(&mut self, cmd: &str, mut fields: Value) -> i64 {
        self.next += 1;
        fields["id"] = json!(self.next);
        fields["cmd"] = json!(cmd);
        fields["deckId"] = json!(DECK);
        writeln!(self.stdin, "{fields}").unwrap();
        self.next
    }

    fn call(&mut self, cmd: &str, fields: Value) -> Value {
        let id = self.send(cmd, fields);
        loop {
            let v = self.line(Duration::from_secs(60));
            if v["id"] == json!(id) {
                assert_eq!(v["ok"], json!(true), "{cmd}: {v}");
                return v;
            }
        }
    }

    fn wait_ready(&mut self) {
        while !self.ready {
            self.line(Duration::from_secs(60));
        }
    }

    fn show(&mut self, url: &str) {
        self.ready = false;
        self.call("navigate", json!({ "url": url }));
        self.wait_ready();
        std::thread::sleep(Duration::from_secs(1));
    }

    fn click(&mut self) {
        let ev = |t: &str| json!({ "ev": { "kind": "mouse", "type": t, "x": 1888.0 / 1920.0, "y": 32.0 / 1080.0, "button": "left", "clickCount": 1 } });
        self.send("input", ev("mouseDown"));
        self.send("input", ev("mouseUp"));
    }

    fn snapshot(&mut self) -> image::RgbaImage {
        let v = self.call("snapshot", json!({}));
        let png = base64::engine::general_purpose::STANDARD.decode(v["png"].as_str().unwrap()).unwrap();
        image::load_from_memory(&png).unwrap().to_rgba8()
    }
}

fn wait(limit: Duration, mut done: impl FnMut() -> bool) -> bool {
    let end = Instant::now() + limit;
    while Instant::now() < end {
        if done() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    false
}

/// Today's way needs nothing kept but the hub; the others keep their capture thread running.
struct Running {
    _hub: Option<Arc<frames::FrameHub>>,
    stop: Arc<AtomicBool>,
}

/// Takes the page's pictures as they are and hands each to the window thread.
fn capture_raw(page: isize, post: ui::Poster, stop: Arc<AtomicBool>) -> Result<(), String> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut capture = match WgcSession::start(page) {
            Ok(c) => c,
            Err(e) => return drop(tx.send(Err(e))),
        };
        let _ = tx.send(Ok(()));
        let mut last = Instant::now() - GAP;
        while !stop.load(Ordering::SeqCst) {
            // Before the picture is taken, so the one taken is the newest.
            std::thread::sleep(GAP.saturating_sub(last.elapsed()));
            if let Ok(Some((w, h, bgra, _))) = capture.next_frame(Duration::from_millis(100)) {
                last = Instant::now();
                post.send(Ui::Frame(w, h, bgra));
            }
        }
    });
    rx.recv().map_err(|e| e.to_string())?
}

fn start_way(a: &Args, ui: &UiThread, page: isize, facts: &mut Value) -> Result<Running, String> {
    let stop = Arc::new(AtomicBool::new(false));
    let mut hub = None;
    match a.way.as_str() {
        "mjpeg" => {
            let h = frames::FrameHub::start()?;
            h.ensure(DECK, page);
            if !h.wait_frame(DECK, Duration::from_secs(30)) {
                return Err("the capture gives no picture".into());
            }
            let url = h.url(DECK);
            for v in 0..2 {
                ui.eval(v, &format!("mjpeg('{url}')"));
            }
            hub = Some(h);
        }
        "shared-2d" | "shared-gl" => {
            for v in 0..2 {
                ui.eval(v, &format!("shared('{}')", &a.way[7..]));
            }
            capture_raw(page, ui.poster(), Arc::clone(&stop))?;
        }
        "dwm" => {
            for v in 0..2 {
                ui.ask(|r| Ui::Thumbnail(v, page, 255, r))?;
            }
        }
        "track" => {
            ui::set_title(page, &ui::track_title());
            for v in 0..2 {
                // A picker would wait for a person: give up instead, and say what is on screen.
                let got = ui.eval_for(v, "track()", Duration::from_secs(12));
                facts["track_settings"] = json!(got);
                if v == 0 {
                    facts["windows"] = json!(ui::our_windows());
                }
                if !got.contains("displaySurface") {
                    return Err(format!("no capture track: {got}"));
                }
            }
        }
        w => return Err(format!("unknown way {w}")),
    }
    Ok(Running { _hub: hub, stop })
}

fn run(a: &Args, ui: &UiThread, helper: &mut Helper, port: u16) -> Value {
    let mut out = json!({ "way": a.way, "size": format!("{}x{}", a.size.0, a.size.1) });
    let mut facts = json!({});
    let (x, y) = if a.page_on_screen { (0, 0) } else { ui::left_of_all_displays(a.size.0) };
    let opened = helper.call(
        "open",
        json!({ "url": format!("http://127.0.0.1:{port}/anim"), "width": a.size.0, "height": a.size.1,
                "x": x, "y": y, "profile": "default", "zoom": 1, "muted": true }),
    );
    let page: isize = opened["windowId"].as_str().unwrap().parse().unwrap();
    helper.wait_ready();
    let output = ui.windows[0];

    let running = match start_way(a, ui, page, &mut facts) {
        Ok(r) => r,
        Err(e) => {
            out["failed"] = json!(e);
            out["facts"] = facts;
            return out;
        }
    };
    {
        let first = Watch::start(output);
        let start = Instant::now();
        if !wait(Duration::from_secs(20), || first.numbered()) {
            let seen = first.last().map(|p| json!([p.w, p.h, p.at(960, 540)]));
            out["failed"] = json!(format!("the output never showed the page ({:?}, {seen:?})", first.error()));
            out["facts"] = facts;
            return out;
        }
        out["first_picture_ms"] = json!(start.elapsed().as_millis());
    }
    // Start-up work and the capture above are over before anything is counted.
    std::thread::sleep(Duration::from_secs(4));

    add_cost(&mut out, std::process::id(), helper.child.id(), a.seconds);

    // One capture at a time: two would cost a small runner the pictures they count.
    // The page itself only shows what the page and the capture lose without us.
    for (name, hwnd, time) in [("output", output, a.seconds), ("page_itself", page, a.seconds / 2)] {
        let w = Watch::start(hwnd);
        let _ = ui.ask(Ui::Counts);
        std::thread::sleep(time);
        out[name] = w.smoothness();
        if name == "output" && a.way.starts_with("shared") {
            let counts = ui.ask(Ui::Counts).unwrap_or_default();
            out["captured_replaced_drawn"] = serde_json::from_str(&counts).unwrap_or_default();
        }
    }

    add_clicks(&mut out, output, page, a.clicks, || helper.click());

    helper.show(&format!("http://127.0.0.1:{port}/text"));
    {
        let (o, p) = (Watch::start(output), Watch::start(page));
        std::thread::sleep(Duration::from_secs(2));
        let snap = helper.snapshot();
        let compare = |w: &Watch| w.last().map_or(Value::Null, |g| difference(&g, &snap));
        out["text_output"] = compare(&o);
        out["text_page_itself"] = compare(&p);
    }

    if a.way == "dwm" {
        dwm_facts(a, ui, page, &mut facts);
    }
    if a.way.starts_with("shared") {
        running.stop.store(true, Ordering::SeqCst);
        shared_facts(ui, helper, page, &mut facts);
    }
    running.stop.store(true, Ordering::SeqCst);
    out["facts"] = facts;
    out
}

fn add_cost(out: &mut Value, app: u32, helper: u32, time: Duration) {
    let c = cost(app, helper, time);
    let parts = ["app", "app_browser", "page_helper", "dwm"];
    let named = |v: [f64; 4]| parts.iter().zip(v).map(|(k, v)| (k.to_string(), json!(round(v)))).collect::<serde_json::Map<_, _>>();
    out["cpu_percent"] = json!(round(c.cpu[..3].iter().sum()));
    out["cpu_with_dwm_percent"] = json!(round(c.cpu.iter().sum()));
    out["cpu_ticks_percent"] = json!(round(c.cpu_ticks));
    out["cpu_whole_pc_percent"] = json!(round(c.cpu_pc));
    out["cpu_parts"] = Value::Object(named(c.cpu));
    out["private_mb"] = json!(round(c.private[..3].iter().sum()));
    out["private_parts"] = Value::Object(named(c.private));
    out["gpu_engines_app_dwm"] =
        c.gpu.iter().map(|(e, app, dwm)| (e.clone(), json!([round(*app), round(*dwm)]))).collect::<HashMap<_, _>>().into_iter().collect::<serde_json::Map<_, _>>().into();
}

fn add_clicks(out: &mut Value, output: isize, page: isize, clicks: usize, mut click: impl FnMut()) {
    if clicks == 0 {
        return;
    }
    let (o, p) = (Watch::start(output), Watch::start(page));
    wait(Duration::from_secs(5), || o.square().is_some() && p.square().is_some());
    let (mut to_output, mut to_page) = (Vec::new(), Vec::new());
    for i in 0..clicks {
        // Spread over the page's rhythm, the same in every run.
        std::thread::sleep(Duration::from_millis(150 + (i as u64 * 37) % 100));
        // From what the page shows now: a click that got lost must not spoil the ones after it.
        let white = p.square() == Some(false);
        let t = Instant::now();
        click();
        let mut at = (None, None);
        wait(Duration::from_secs(2), || {
            at = (o.square_since(t, white), p.square_since(t, white));
            at.0.is_some() && at.1.is_some()
        });
        to_output.extend(at.0.map(|x| (x - t).as_secs_f64() * 1000.0));
        to_page.extend(at.1.map(|x| (x - t).as_secs_f64() * 1000.0));
    }
    let spread = |mut v: Vec<f64>| {
        v.sort_by(f64::total_cmp);
        if v.is_empty() {
            return Value::Null;
        }
        json!({ "median": round(v[v.len() / 2]), "p90": round(v[v.len() * 9 / 10]), "seen": v.len() })
    };
    out["click_to_output_ms"] = spread(to_output);
    out["click_to_page_ms"] = spread(to_page);
}

/// The finished app, started and driven by `measure-app.mjs`: this only looks at it. A line
/// `click` asks the script for a click on the page.
fn run_app(app: u32, a: &Args) -> Value {
    let all = measure::processes();
    let helper = measure::tree(&all, app).into_iter().find(|p| all[p].name == "web-bridge.exe");
    let mut out = json!({});
    let Some(helper) = helper else {
        out["failed"] = json!("the app has no page helper");
        return out;
    };
    let (Some((output, size)), Some((page, page_size))) =
        (ui::largest_window(app, "Bridgecast HDMI"), ui::largest_window(helper, ""))
    else {
        out["failed"] = json!("no output window or no page window");
        return out;
    };
    out["output_window"] = json!([size.0, size.1]);
    out["page_window"] = json!([page_size.0, page_size.1]);
    add_cost(&mut out, app, helper, a.seconds);
    for (name, hwnd, time) in [("output", output, a.seconds), ("page_itself", page, a.seconds / 2)] {
        let w = Watch::start(hwnd);
        std::thread::sleep(time);
        out[name] = w.smoothness();
    }
    add_clicks(&mut out, output, page, a.clicks, || println!("click"));
    out
}

/// Our own layer over the picture, round corners, and a page that changes its size.
fn shared_facts(ui: &UiThread, helper: &mut Helper, page: isize, facts: &mut Value) {
    let look = || {
        let w = Watch::start(ui.windows[0]);
        std::thread::sleep(Duration::from_millis(1200));
        w.last().map(|p| json!({ "middle": p.at(960, 540), "corner": p.at(2, 2) }))
    };
    ui.eval(0, "cover(true)");
    facts["with_our_layer_on"] = json!(look());
    ui.eval(0, "cover(false)");
    ui.eval(0, "document.querySelector('canvas').style.borderRadius = '60px'");
    facts["with_round_corners"] = json!(look());
    ui.eval(0, "document.querySelector('canvas').style.borderRadius = ''");
    helper.call("resize", json!({ "width": 1280, "height": 720 }));
    std::thread::sleep(Duration::from_millis(500));
    // A new capture session: today's keeps the old size (issue 225, fixed elsewhere).
    let stop = Arc::new(AtomicBool::new(false));
    if let Err(e) = capture_raw(page, ui.poster(), Arc::clone(&stop)) {
        facts["size_change"] = json!(e);
        return;
    }
    std::thread::sleep(Duration::from_secs(1));
    let size = "(c => c.width + 'x' + c.height)(document.querySelector('canvas'))";
    facts["size_change"] = json!([ui.eval_for(0, size, Duration::from_secs(5)), look()]);
    stop.store(true, Ordering::SeqCst);
}

/// Whether the live mirror can live with our own layers (Black, KV, stills, dialogs, corners).
fn dwm_facts(a: &Args, ui: &UiThread, page: isize, facts: &mut Value) {
    let centre = |hwnd: isize| {
        let w = Watch::start(hwnd);
        std::thread::sleep(Duration::from_millis(1200));
        w.last().map(|p| p.at(1700, 1000))
    };
    let magenta = |p: Option<[u8; 3]>| p.map(|p| p[0] > 200 && p[1] < 60 && p[2] > 200);
    ui.eval(0, "cover(true)");
    let covered = centre(ui.windows[0]);
    facts["our_layer_covers_the_mirror"] = json!(magenta(covered));
    facts["pixel_with_our_layer_on"] = json!(covered);
    let _ = ui.ask(|r| Ui::Thumbnail(0, page, 0, r));
    facts["our_layer_shows_when_mirror_is_hidden"] = json!(magenta(centre(ui.windows[0])));
    let _ = ui.ask(|r| Ui::Thumbnail(0, page, 128, r));
    facts["pixel_at_half_opacity"] = json!(centre(ui.windows[0]));
    let _ = ui.ask(|r| Ui::Thumbnail(0, page, 0, r));
    ui.eval(0, "cover(false)");

    // The other order: the mirror in a window of its own below ours, ours see-through.
    if !a.on_screen {
        return;
    }
    ui.eval(0, "document.documentElement.style.background = document.body.style.background = 'transparent'");
    match ui.ask(|r| Ui::MirrorBelow(page, r)) {
        Ok(_) => {
            std::thread::sleep(Duration::from_secs(1));
            facts["below_seen_on_the_display"] = json!(ui::screen_pixel(300, 500));
            facts["below_seen_by_capture_of_our_window"] = json!(centre(ui.windows[0]));
            ui.eval(0, "cover(true)");
            std::thread::sleep(Duration::from_millis(500));
            facts["below_with_our_layer_on_the_display"] = json!(ui::screen_pixel(300, 500));
        }
        Err(e) => facts["below"] = json!(e),
    }
}

fn main() {
    let a = args();
    if let Some(app) = a.app {
        println!("{}", run_app(app, &a));
        return;
    }
    let port = serve_pages();
    let data = std::env::temp_dir().join(format!("page-path-{}", std::process::id()));
    let ui = UiThread::start(&a.way, a.size, a.on_screen, &format!("http://127.0.0.1:{port}/out"), &data.join("app"));
    let mut helper = Helper::start(&a.helper, &data.join("web-profile").display().to_string());
    let out = run(&a, &ui, &mut helper, port);
    println!("{out}");
    drop(helper.stdin);
    let _ = wait(Duration::from_secs(5), || helper.child.try_wait().is_ok_and(|s| s.is_some()));
    let _ = helper.child.kill();
    if !ui.quit(Duration::from_secs(5)) {
        // A picker nobody can answer holds the window thread.
        std::process::exit(2);
    }
    // The browser lets go of its folder a moment after its windows.
    wait(Duration::from_secs(10), || std::fs::remove_dir_all(&data).is_ok() || !data.exists());
}
