//! Localhost-only HTTP control & MJPEG endpoint (`127.0.0.1`).
//! Lets benchmark scripts switch scenes, run OMT capture candidates, verify C# helpers,
//! and test slide transitions for latency and black frames without sending real OS input.

use crate::capture;
use crate::omt::{OmtSender, find_omt_dir};
use crate::ppt::{PptBridge, verify_all_helpers};
use crate::state::AppState;
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub fn spawn_control_server(
    app: AppHandle,
    state: Arc<Mutex<AppState>>,
    preferred_port: u16,
) -> Result<u16, String> {
    let bind_addr = format!("127.0.0.1:{preferred_port}");
    let listener = TcpListener::bind(&bind_addr)
        .map_err(|e| format!("control server bind {bind_addr} failed: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();

    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let app_c = app.clone();
            let state_c = Arc::clone(&state);
            thread::spawn(move || {
                handle_client(stream, app_c, state_c);
            });
        }
    });

    Ok(port)
}

fn write_json(stream: &mut TcpStream, status: &str, body: &Value) {
    let bytes = serde_json::to_vec(body).unwrap_or_else(|_| b"{}".to_vec());
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        bytes.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(&bytes);
    let _ = stream.flush();
}

fn parse_query(path: &str) -> (&str, Vec<(String, String)>) {
    let Some((base, q)) = path.split_once('?') else {
        return (path, Vec::new());
    };
    let pairs = q
        .split('&')
        .filter_map(|kv| {
            let (k, v) = kv.split_once('=')?;
            Some((k.to_string(), v.to_string()))
        })
        .collect();
    (base, pairs)
}

fn q_str<'a>(pairs: &'a [(String, String)], key: &str) -> Option<&'a str> {
    pairs
        .iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.as_str())
}

fn handle_client(mut stream: TcpStream, app: AppHandle, state: Arc<Mutex<AppState>>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });
    let mut req_line = String::new();
    if reader.read_line(&mut req_line).is_err() || req_line.is_empty() {
        return;
    }
    let parts: Vec<&str> = req_line.split_whitespace().collect();
    if parts.len() < 2 {
        return;
    }
    let method = parts[0];
    let raw_path = parts[1];
    let mut content_len = 0usize;
    loop {
        let mut h = String::new();
        if reader.read_line(&mut h).is_err() || h == "\r\n" || h == "\n" || h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':')
            && k.trim().eq_ignore_ascii_case("content-length")
        {
            content_len = v.trim().parse().unwrap_or(0);
        }
    }
    let mut body_bytes = vec![0u8; content_len.min(4 * 1024 * 1024)];
    if !body_bytes.is_empty() && reader.read_exact(&mut body_bytes).is_err() {
        return;
    }

    let (path, query) = parse_query(raw_path);
    match (method, path) {
        ("GET", "/status") => {
            let payload = if let Ok(st) = state.lock() {
                json!({
                    "ok": true,
                    "pid": std::process::id(),
                    "output_ready": st.output_ready,
                    "program": st.program,
                    "decks": st.decks.iter().map(|d| json!({
                        "id": d.get("id"),
                        "name": d.get("name"),
                        "source": d.get("source"),
                        "playback": d.get("playback"),
                        "slides": d.get("slides").and_then(Value::as_array).map(Vec::len).unwrap_or(0)
                    })).collect::<Vec<_>>(),
                    "omt": st.omt_status,
                    "ppt_open": st.ppt.as_ref().and_then(|p| p.session.as_ref()).is_some(),
                    "ppt_session": st.ppt.as_ref().and_then(|p| p.session.as_ref()).map(|s| json!({
                        "deckId": s.deck_id,
                        "slides": s.slides,
                        "audioMode": s.audio_mode,
                        "audioPipe": s.audio_pipe
                    })),
                    "web_url": st.web_url,
                })
            } else {
                json!({ "ok": false, "error": "state lock poisoned" })
            };
            write_json(&mut stream, "200 OK", &payload);
        }
        ("POST", "/dispatch") => {
            let action: Value = match serde_json::from_slice(&body_bytes) {
                Ok(v) => v,
                Err(e) => {
                    write_json(&mut stream, "400 Bad Request", &json!({ "ok": false, "error": e.to_string() }));
                    return;
                }
            };
            let res = {
                let mut st = match state.lock() {
                    Ok(g) => g,
                    Err(_) => return,
                };
                st.dispatch(action)
            };
            match res {
                Ok(prog) => {
                    let _ = app.emit("program:state", &prog);
                    write_json(&mut stream, "200 OK", &json!({ "ok": true, "state": prog }));
                }
                Err(e) => {
                    write_json(&mut stream, "500 Internal Server Error", &json!({ "ok": false, "error": e }));
                }
            }
        }
        ("POST", "/omt/start") => {
            let name = q_str(&query, "name").unwrap_or("Bridgecast-Proto");
            let res = match find_omt_dir() {
                None => Err("libomt.dll / libvmx.dll not found".to_string()),
                Some(dir) => OmtSender::open(name, &dir).map(|s| {
                    let addr = s.address();
                    let conns = s.connections();
                    let lib_dir = s.lib_dir.to_string_lossy().into_owned();
                    (s, addr, conns, lib_dir)
                }),
            };
            match res {
                Ok((sender, addr, conns, lib_dir)) => {
                    let status = json!({
                        "state": "running",
                        "connections": conns,
                        "address": addr,
                        "libDir": lib_dir
                    });
                    if let Ok(mut st) = state.lock() {
                        st.omt = Some(sender);
                        st.omt_status = status.clone();
                    }
                    let _ = app.emit("omt:status", &status);
                    write_json(&mut stream, "200 OK", &json!({ "ok": true, "omt": status }));
                }
                Err(e) => {
                    write_json(&mut stream, "500 Internal Server Error", &json!({ "ok": false, "error": e }));
                }
            }
        }
        ("POST", "/omt/stop") => {
            let status = json!({ "state": "off", "connections": 0, "address": null });
            if let Ok(mut st) = state.lock() {
                st.omt = None;
                st.omt_status = status.clone();
            }
            let _ = app.emit("omt:status", &status);
            write_json(&mut stream, "200 OK", &json!({ "ok": true, "omt": status }));
        }
        ("POST", "/ppt/open") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            let deck_id = body
                .get("deckId")
                .and_then(Value::as_str)
                .unwrap_or("deck-ppt")
                .to_string();
            let file_path = body
                .get("file")
                .and_then(Value::as_str)
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from(r"C:\bridgecast-test-media\PPT test.pptx"));

            let mut bridge_opt = state.lock().ok().and_then(|mut s| s.ppt.take());
            let mut bridge = match bridge_opt.take() {
                Some(b) => b,
                None => match PptBridge::start() {
                    Ok(b) => b,
                    Err(e) => {
                        write_json(&mut stream, "500 Internal Server Error", &json!({ "ok": false, "error": e }));
                        return;
                    }
                },
            };
            let reply = bridge.open(&deck_id, &file_path, 1920, 1080);
            let capture_hwnd = bridge
                .session
                .as_ref()
                .and_then(|s| s.capture_id.as_deref())
                .and_then(|s| s.parse::<isize>().ok());
            if let Ok(mut st) = state.lock() {
                st.ppt = Some(bridge);
            }
            match reply {
                Ok(r) => {
                    // Kick off a quick background mirror frame grab so MJPEG has a frame ready
                    #[cfg(windows)]
                    if let Some(hwnd) = capture_hwnd {
                        let sink = state.lock().ok().map(|s| Arc::clone(&s.ppt_latest_jpeg));
                        if let Some(sink) = sink {
                            thread::spawn(move || {
                                if let Ok(mut cap) = capture::win::WgcSession::start(hwnd) {
                                    for _ in 0..5 {
                                        if let Ok(Some((w, h, bgra, _))) =
                                            cap.next_frame(Duration::from_millis(500))
                                            && let Some(jpg) =
                                                capture::win::encode_bgra_jpeg(&bgra, w as u32, h as u32)
                                            && let Ok(mut g) = sink.lock()
                                        {
                                            *g = Some(jpg);
                                            break;
                                        }
                                    }
                                }
                            });
                        }
                    }
                    write_json(&mut stream, "200 OK", &json!({ "ok": true, "reply": r }));
                }
                Err(e) => {
                    write_json(&mut stream, "500 Internal Server Error", &json!({ "ok": false, "error": e }));
                }
            }
        }
        ("POST", "/ppt/next") | ("POST", "/ppt/prev") | ("POST", "/ppt/goto") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            let deck_id = body
                .get("deckId")
                .and_then(Value::as_str)
                .unwrap_or("deck-ppt");
            let res = if let Ok(mut st) = state.lock() {
                if let Some(b) = st.ppt.as_mut() {
                    if path == "/ppt/next" {
                        b.next(deck_id)
                    } else if path == "/ppt/prev" {
                        b.prev(deck_id)
                    } else {
                        let idx = body.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                        b.goto(deck_id, idx)
                    }
                } else {
                    Err("ppt-bridge not started".into())
                }
            } else {
                Err("state lock poisoned".into())
            };
            match res {
                Ok(r) => write_json(&mut stream, "200 OK", &json!({ "ok": true, "reply": r })),
                Err(e) => write_json(&mut stream, "500 Internal Server Error", &json!({ "ok": false, "error": e })),
            }
        }
        ("POST", "/ppt/close") => {
            if let Ok(mut st) = state.lock() {
                if let Some(mut b) = st.ppt.take() {
                    if let Some(sess) = b.session.as_ref() {
                        let id = sess.deck_id.clone();
                        let _ = b.close(&id);
                    }
                    drop(b);
                }
            }
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
        }
        ("GET", "/ppt-stream") => {
            let sink = match state.lock() {
                Ok(st) => Arc::clone(&st.ppt_latest_jpeg),
                Err(_) => return,
            };
            let hdr = "HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=frame\r\nCache-Control: no-cache\r\nAccess-Control-Allow-Origin: *\r\n\r\n";
            if stream.write_all(hdr.as_bytes()).is_err() {
                return;
            }
            loop {
                let jpg_opt = sink.lock().ok().and_then(|g| g.clone());
                if let Some(jpg) = jpg_opt {
                    let part = format!(
                        "--frame\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\n\r\n",
                        jpg.len()
                    );
                    if stream.write_all(part.as_bytes()).is_err()
                        || stream.write_all(&jpg).is_err()
                        || stream.write_all(b"\r\n").is_err()
                        || stream.flush().is_err()
                    {
                        break;
                    }
                }
                thread::sleep(Duration::from_millis(33));
            }
        }
        ("POST", "/output/open") => {
            if app.get_webview_window("output").is_none() {
                match crate::create_output_window(&app) {
                    Ok(()) => {
                        if let Ok(mut st) = state.lock() {
                            st.hdmi_showing = true;
                        }
                        let _ = app.emit(
                            "hdmi:status",
                            &json!({ "state": "showing", "displayId": "proto-offscreen" }),
                        );
                        write_json(&mut stream, "200 OK", &json!({ "ok": true, "created": true }));
                    }
                    Err(e) => {
                        write_json(&mut stream, "500 Internal Server Error", &json!({ "ok": false, "error": e }));
                    }
                }
            } else {
                write_json(&mut stream, "200 OK", &json!({ "ok": true, "created": false }));
            }
        }
        ("POST", "/bench/capture") => {
            let mode = q_str(&query, "mode").unwrap_or("wgc");
            let seconds: u64 = q_str(&query, "seconds")
                .and_then(|s| s.parse().ok())
                .unwrap_or(10);
            let fps: u32 = q_str(&query, "fps")
                .and_then(|s| s.parse().ok())
                .unwrap_or(30);
            let block_px: usize = q_str(&query, "block_px")
                .and_then(|s| s.parse().ok())
                .unwrap_or(32);
            let use_omt = q_str(&query, "omt").unwrap_or("1") != "0";
            let target = q_str(&query, "target").unwrap_or("output");

            // Take OmtSender temporarily into a local Mutex so we don't hold AppState lock during capture.
            let omt_holder = Mutex::new(if use_omt {
                state.lock().ok().and_then(|mut s| s.omt.take())
            } else {
                None
            });
            let omt_ref = if use_omt { Some(&omt_holder) } else { None };

            let result = match mode {
                "rust_render" => {
                    let slide = state
                        .lock()
                        .map(|s| s.media_root.join("decks").join("deck-pdf").join("001.png"))
                        .unwrap_or_default();
                    capture::bench_rust_render(&slide, seconds, fps, omt_ref)
                }
                "capture_preview" => {
                    #[cfg(windows)]
                    {
                        match app.get_webview_window("output") {
                            Some(win) => {
                                capture::win::bench_capture_preview(&win, seconds, fps, omt_ref)
                            }
                            None => Err("output window not found".into()),
                        }
                    }
                    #[cfg(not(windows))]
                    {
                        Err("CapturePreview is Windows-only".into())
                    }
                }
                "wgc" => {
                    #[cfg(windows)]
                    {
                        let hwnd_res: Result<isize, String> = if target == "ppt" {
                            state
                                .lock()
                                .map_err(|_| "lock poisoned".to_string())
                                .and_then(|s| {
                                    s.ppt
                                        .as_ref()
                                        .and_then(|p| p.session.as_ref())
                                        .and_then(|sess| {
                                            sess.capture_id
                                                .as_deref()
                                                .or(Some(sess.window_id.as_str()))
                                        })
                                        .and_then(|id| id.parse::<isize>().ok())
                                        .ok_or_else(|| "no open PPT session HWND".to_string())
                                })
                        } else {
                            app.get_webview_window("output")
                                .ok_or_else(|| "output window not found".to_string())
                                .and_then(|w| {
                                    w.hwnd()
                                        .map(|h| h.0 as isize)
                                        .map_err(|e| format!("output hwnd failed: {e}"))
                                })
                        };
                        let sink = if target == "ppt" {
                            state.lock().ok().map(|s| Arc::clone(&s.ppt_latest_jpeg))
                        } else {
                            None
                        };
                        hwnd_res.and_then(|hwnd| {
                            capture::win::bench_wgc(hwnd, seconds, fps, block_px, omt_ref, sink.as_ref())
                        })
                    }
                    #[cfg(not(windows))]
                    {
                        Err("WGC is Windows-only".into())
                    }
                }
                other => Err(format!("unknown capture mode: {other}")),
            };

            // Put OmtSender back into AppState.
            if let Ok(mut g) = omt_holder.lock()
                && let Some(sender) = g.take()
                && let Ok(mut st) = state.lock()
            {
                st.omt = Some(sender);
            }

            match result {
                Ok(stats) => write_json(
                    &mut stream,
                    "200 OK",
                    &json!({ "ok": true, "mode": mode, "target": target, "stats": stats.to_json() }),
                ),
                Err(e) => write_json(
                    &mut stream,
                    "500 Internal Server Error",
                    &json!({ "ok": false, "mode": mode, "error": e }),
                ),
            }
        }
        ("POST", "/bench/transitions") => {
            let count: usize = q_str(&query, "count")
                .and_then(|s| s.parse().ok())
                .unwrap_or(20);
            let interval_ms: u64 = q_str(&query, "interval_ms")
                .and_then(|s| s.parse().ok())
                .unwrap_or(350);

            #[cfg(windows)]
            {
                let res = run_transition_bench(&app, &state, count, interval_ms);
                match res {
                    Ok(v) => write_json(&mut stream, "200 OK", &v),
                    Err(e) => write_json(
                        &mut stream,
                        "500 Internal Server Error",
                        &json!({ "ok": false, "error": e }),
                    ),
                }
            }
            #[cfg(not(windows))]
            {
                write_json(&mut stream, "501 Not Implemented", &json!({ "ok": false }));
            }
        }
        ("GET", "/helpers/verify") => {
            let (web_url, temp_profile) = state
                .lock()
                .map(|s| (s.web_url.clone(), s.media_root.join("web-bridge-profile")))
                .unwrap_or_else(|_| ("http://127.0.0.1/".into(), PathBuf::from(".")));
            let ppt_file = PathBuf::from(r"C:\bridgecast-test-media\PPT test.pptx");
            let report = verify_all_helpers(&ppt_file, &web_url, &temp_profile);
            write_json(&mut stream, "200 OK", &json!({ "ok": true, "helpers": report }));
        }
        ("POST", "/quit") => {
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
            if let Ok(mut st) = state.lock() {
                st.omt = None;
                st.ppt = None;
            }
            let app_exit = app.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(100));
                app_exit.exit(0);
            });
        }
        _ => {
            write_json(&mut stream, "404 Not Found", &json!({ "ok": false, "error": "not found" }));
        }
    }
}

#[cfg(windows)]
fn run_transition_bench(
    app: &AppHandle,
    state: &Arc<Mutex<AppState>>,
    count: usize,
    interval_ms: u64,
) -> Result<Value, String> {
    let win = app
        .get_webview_window("output")
        .ok_or_else(|| "output window not found".to_string())?;
    let hwnd = win
        .hwnd()
        .map_err(|e| format!("output hwnd failed: {e}"))?
        .0 as isize;

    let mut cap = capture::win::WgcSession::start(hwnd)?;
    // Grab baseline signature of current slide.
    let mut prev_sig = Vec::new();
    for _ in 0..10 {
        if let Some((w, h, bgra, _)) = cap.next_frame(Duration::from_millis(200))? {
            prev_sig = capture::frame_signature(&bgra, w, h);
            break;
        }
    }
    if prev_sig.is_empty() {
        return Err("could not grab initial output frame".into());
    }

    let mut latencies_ms: Vec<f64> = Vec::new();
    let mut total_frames = 0usize;
    let mut black_frames = 0usize;
    let mut forward = true;

    for i in 0..count {
        let action = if forward {
            json!({ "type": "next" })
        } else {
            json!({ "type": "prev" })
        };
        if (i + 1) % 5 == 0 {
            forward = !forward;
        }
        let t_dispatch = Instant::now();
        let prog = {
            let mut st = state.lock().map_err(|_| "lock poisoned".to_string())?;
            st.dispatch(action)?
        };
        let _ = app.emit("program:state", &prog);

        let deadline = t_dispatch + Duration::from_millis(interval_ms.max(250));
        let mut detected_ms: Option<f64> = None;
        let mut latest_sig = prev_sig.clone();

        while Instant::now() < deadline {
            let rem = deadline.saturating_duration_since(Instant::now());
            if let Some((w, h, bgra, _)) = cap.next_frame(rem.min(Duration::from_millis(50)))? {
                total_frames += 1;
                if capture::is_black_frame(&bgra, w, h) {
                    black_frames += 1;
                }
                let sig = capture::frame_signature(&bgra, w, h);
                if detected_ms.is_none() && capture::signature_diff(&prev_sig, &sig) > 6.0 {
                    detected_ms = Some(t_dispatch.elapsed().as_secs_f64() * 1000.0);
                }
                latest_sig = sig;
            }
        }
        if let Some(ms) = detected_ms {
            latencies_ms.push(ms);
        }
        prev_sig = latest_sig;
    }

    let mut sorted = latencies_ms.clone();
    sorted.sort_by(f64::total_cmp);
    let median_ms = if sorted.is_empty() {
        0.0
    } else {
        sorted[sorted.len() / 2]
    };
    let min_ms = sorted.first().copied().unwrap_or(0.0);
    let max_ms = sorted.last().copied().unwrap_or(0.0);

    Ok(json!({
        "ok": true,
        "count": count,
        "detected": latencies_ms.len(),
        "total_wgc_frames": total_frames,
        "black_frames": black_frames,
        "median_ms": (median_ms * 100.0).round() / 100.0,
        "min_ms": (min_ms * 100.0).round() / 100.0,
        "max_ms": (max_ms * 100.0).round() / 100.0,
        "samples_ms": latencies_ms.iter().map(|v| (v * 100.0).round() / 100.0).collect::<Vec<_>>()
    }))
}
