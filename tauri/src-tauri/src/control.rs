//! Localhost-only HTTP control and MJPEG endpoint (`127.0.0.1`), compiled only with the `e2e`
//! cargo feature. The e2e driver (`e2e/driver/tauri.mjs`) uses it for what Playwright's
//! `app.evaluate` does in the Electron app, without sending real OS input.

use crate::capture;
use crate::omt::{OmtSender, find_omt_dir};
use crate::ppt::PptBridge;
use crate::state::AppState;
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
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
            let payload = if let Ok(mut st) = state.lock() {
                let decks = st.active_decks();
                json!({
                    "ok": true,
                    "pid": std::process::id(),
                    "output_ready": st.output_ready,
                    "active_event": st.active_event,
                    "events": st.lib.list_events(),
                    "settings": st.settings.get(),
                    "program": st.program,
                    "decks": decks.iter().map(|d| json!({
                        "id": d.get("id"),
                        "name": d.get("name"),
                        "source": d.get("source"),
                        "playback": d.get("playback"),
                        "slides": d.get("slides").and_then(Value::as_array).map(Vec::len).unwrap_or(0)
                    })).collect::<Vec<_>>(),
                    "omt": st.omt_status,
                    "ndi": st.ndi_status,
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
                match st.dispatch(action) {
                    Ok((prog, new_owner)) => {
                        crate::emit_state_and_outputs(&app, &mut st, &prog, new_owner);
                        Ok(prog)
                    }
                    Err(e) => Err(e),
                }
            };
            match res {
                Ok(prog) => {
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
        ("GET", "/e2e/quiet") => {
            let active = state.lock().map(|st| st.quiet).unwrap_or(false);
            write_json(
                &mut stream,
                "200 OK",
                &json!({ "active": active, "shiftX": if active { -2400 } else { 0 } }),
            );
        }
        ("GET", "/e2e/windows") => {
            let wins: Vec<Value> = app
                .webview_windows()
                .into_iter()
                .map(|(label, w)| {
                    let pos = w.outer_position().ok();
                    let size = w.inner_size().ok();
                    let scale = w.scale_factor().unwrap_or(1.0);
                    let bounds = match (pos, size) {
                        (Some(p), Some(s)) => json!({
                            "x": (p.x as f64 / scale).round() as i64,
                            "y": (p.y as f64 / scale).round() as i64,
                            "width": (s.width as f64 / scale).round() as i64,
                            "height": (s.height as f64 / scale).round() as i64
                        }),
                        _ => Value::Null,
                    };
                    json!({
                        "label": label,
                        "title": w.title().unwrap_or_default(),
                        "bounds": bounds,
                        "visible": w.is_visible().unwrap_or(false),
                        "focused": w.is_focused().unwrap_or(false),
                        "focusable": true,
                        "onTop": false,
                        "offscreen": false,
                        "url": w.url().map(|u| u.to_string()).unwrap_or_default()
                    })
                })
                .collect();
            write_json(&mut stream, "200 OK", &json!({ "ok": true, "windows": wins }));
        }
        ("GET", "/e2e/window/size") => {
            let label = q_str(&query, "label").unwrap_or("main");
            if let Some(w) = app.get_webview_window(label) {
                let scale = w.scale_factor().unwrap_or(1.0);
                let size = w
                    .inner_size()
                    .map(|s| {
                        json!([
                            (s.width as f64 / scale).round() as i64,
                            (s.height as f64 / scale).round() as i64
                        ])
                    })
                    .unwrap_or_else(|_| json!([0, 0]));
                write_json(&mut stream, "200 OK", &json!({ "ok": true, "size": size }));
            } else {
                write_json(
                    &mut stream,
                    "404 Not Found",
                    &json!({ "ok": false, "error": format!("window '{label}' not found") }),
                );
            }
        }
        ("POST", "/e2e/window/size") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            let label = body.get("label").and_then(Value::as_str).unwrap_or("main");
            let width = body.get("width").and_then(Value::as_f64);
            let height = body.get("height").and_then(Value::as_f64);
            let min_w = body.get("minWidth").and_then(Value::as_f64);
            let min_h = body.get("minHeight").and_then(Value::as_f64);
            let Some((w_val, h_val)) = width.zip(height) else {
                write_json(
                    &mut stream,
                    "400 Bad Request",
                    &json!({ "ok": false, "error": "width and height are required" }),
                );
                return;
            };
            if let Some(win) = app.get_webview_window(label) {
                if let Some((mw, mh)) = min_w.zip(min_h) {
                    let _ = win.set_min_size(Some(tauri::LogicalSize::new(mw, mh)));
                }
                match win.set_size(tauri::LogicalSize::new(w_val, h_val)) {
                    Ok(()) => write_json(&mut stream, "200 OK", &json!({ "ok": true })),
                    Err(e) => write_json(
                        &mut stream,
                        "500 Internal Server Error",
                        &json!({ "ok": false, "error": e.to_string() }),
                    ),
                }
            } else {
                write_json(
                    &mut stream,
                    "404 Not Found",
                    &json!({ "ok": false, "error": format!("window '{label}' not found") }),
                );
            }
        }
        ("POST", "/e2e/window/close") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            let label = body.get("label").and_then(Value::as_str).unwrap_or("output");
            if let Some(win) = app.get_webview_window(label) {
                let _ = win.close();
                write_json(&mut stream, "200 OK", &json!({ "ok": true }));
            } else {
                write_json(
                    &mut stream,
                    "404 Not Found",
                    &json!({ "ok": false, "error": format!("window '{label}' not found") }),
                );
            }
        }
        ("POST", "/e2e/dispatch-error") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            let msg = body
                .get("message")
                .and_then(Value::as_str)
                .map(ToString::to_string);
            if let Ok(mut st) = state.lock() {
                st.dispatch_error = msg;
            }
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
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
