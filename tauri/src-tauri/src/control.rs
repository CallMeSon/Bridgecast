//! Localhost-only HTTP control and MJPEG endpoint (`127.0.0.1`), compiled only with the `e2e`
//! cargo feature. The e2e driver (`e2e/driver/tauri.mjs`) uses it for what Playwright's
//! `app.evaluate` does in the Electron app, without sending real OS input.

use crate::capture;
use crate::hdmi;
use crate::import::FakePptxImport;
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
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();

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
                    "output_ready": st.hdmi.ready,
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
                    "omt": st.net.as_ref().map(|n| n.status(crate::net::NetId::Omt).to_json()),
                    "ndi": st.net.as_ref().map(|n| n.status(crate::net::NetId::Ndi).to_json()),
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
                    write_json(
                        &mut stream,
                        "400 Bad Request",
                        &json!({ "ok": false, "error": e.to_string() }),
                    );
                    return;
                }
            };
            let res = {
                let mut st = match state.lock() {
                    Ok(g) => g,
                    Err(_) => return,
                };
                match st.dispatch(action) {
                    Ok((prog, changed, new_owner)) => {
                        crate::emit_state_and_outputs(&app, &mut st, &prog, changed, new_owner);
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
                    write_json(
                        &mut stream,
                        "500 Internal Server Error",
                        &json!({ "ok": false, "error": e }),
                    );
                }
            }
        }
        ("GET", "/e2e/audio-sinks") => {
            let sinks = app
                .try_state::<Arc<crate::slideshow::sound::PcmFanout>>()
                .map(|f| f.len());
            write_json(&mut stream, "200 OK", &json!({ "sinks": sinks }));
        }
        ("GET", "/e2e/omt") => {
            let net = state.lock().ok().and_then(|st| st.net.clone());
            let body = net
                .and_then(|n| n.debug())
                .map(|d| crate::net::debug_json(&d));
            write_json(&mut stream, "200 OK", &body.unwrap_or(Value::Null));
        }
        ("POST", "/e2e/refuse-capture") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            #[cfg(windows)]
            crate::net::window::REFUSE_CAPTURE.store(
                body["refuse"] == json!(true),
                std::sync::atomic::Ordering::SeqCst,
            );
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
        }
        ("POST", "/e2e/fail-windows") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            if let Ok(mut f) = crate::window_setup::FAULT.lock() {
                let label = body["label"].as_str().unwrap_or_default().to_string();
                *f = (label, body["times"].as_u64().unwrap_or(0));
            }
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
        }
        ("GET", "/e2e/net") => {
            let net = state.lock().ok().and_then(|st| st.net.clone());
            let body = net
                .and_then(|n| n.debug())
                .map(|d| crate::net::net_json(&d));
            write_json(&mut stream, "200 OK", &body.unwrap_or(Value::Null));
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
                        write_json(
                            &mut stream,
                            "500 Internal Server Error",
                            &json!({ "ok": false, "error": e }),
                        );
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
                                            && let Some(jpg) = capture::win::encode_bgra_jpeg(
                                                &bgra, w as u32, h as u32,
                                            )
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
                    write_json(
                        &mut stream,
                        "500 Internal Server Error",
                        &json!({ "ok": false, "error": e }),
                    );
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
                Err(e) => write_json(
                    &mut stream,
                    "500 Internal Server Error",
                    &json!({ "ok": false, "error": e }),
                ),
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
                            st.hdmi.visible = true;
                        }
                        let _ = app.emit("hdmi:status", &json!({ "state": "showing" }));
                        write_json(
                            &mut stream,
                            "200 OK",
                            &json!({ "ok": true, "created": true }),
                        );
                    }
                    Err(e) => {
                        write_json(
                            &mut stream,
                            "500 Internal Server Error",
                            &json!({ "ok": false, "error": e }),
                        );
                    }
                }
            } else {
                write_json(
                    &mut stream,
                    "200 OK",
                    &json!({ "ok": true, "created": false }),
                );
            }
        }
        ("GET", "/e2e/quiet") => {
            let (active, shift_x) = state
                .lock()
                .map(|st| (st.quiet, st.hdmi.quiet_shift()))
                .unwrap_or((false, 0));
            write_json(
                &mut stream,
                "200 OK",
                &json!({ "active": active, "shiftX": shift_x }),
            );
        }
        ("GET", "/e2e/displays") => {
            let all = hdmi::real_screen_displays(&app);
            let primary_disp = all
                .iter()
                .find(|d| d.get("primary").and_then(Value::as_bool) == Some(true))
                .or_else(|| all.first())
                .cloned()
                .unwrap_or_else(|| json!({ "id": 1, "label": "Display 1", "bounds": { "x": 0, "y": 0, "width": 1920, "height": 1080 } }));
            let all_brief: Vec<Value> = all
                .iter()
                .map(|d| {
                    json!({
                        "id": d["id"],
                        "label": d["label"],
                        "bounds": d["bounds"]
                    })
                })
                .collect();
            write_json(
                &mut stream,
                "200 OK",
                &json!({
                    "primary": primary_disp["id"],
                    "primaryDisplay": {
                        "id": primary_disp["id"],
                        "label": primary_disp["label"],
                        "bounds": primary_disp["bounds"]
                    },
                    "all": all_brief
                }),
            );
        }
        ("POST", "/e2e/fake-displays") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
            let list = body.get("displays").cloned().unwrap_or(Value::Null);
            // Only what Windows would report changes: the app has to notice it by itself.
            {
                let Ok(mut st) = state.lock() else { return };
                st.hdmi.fake_displays = list
                    .as_array()
                    .map(|arr| hdmi::normalize_fake_displays(arr.clone()));
            }
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
        }
        ("GET", "/e2e/hdmi-debug") => {
            let payload = state
                .lock()
                .map(|st| st.hdmi.debug_info(&app))
                .unwrap_or_else(|_| json!({}));
            write_json(&mut stream, "200 OK", &payload);
        }
        ("POST", "/e2e/stream") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
            if let (Ok(mut st), Some(id), Some(url)) = (
                state.lock(),
                body["deckId"].as_str(),
                body["url"].as_str(),
            ) {
                st.fake_streams.insert(id.to_string(), url.to_string());
            }
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
        }
        // Holds the state lock and answers how many sound blocks the network sender took meanwhile.
        ("POST", "/e2e/hold-lock") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
            let ms = body["ms"].as_u64().unwrap_or(0).min(10_000);
            let blocks = state.lock().ok().and_then(|st| {
                let net = st.net.clone()?;
                let count = || net.debug().map(|d| crate::net::debug_json(&d));
                let before = count()?["frames"]["audioBlocks"].as_u64()?;
                std::thread::sleep(std::time::Duration::from_millis(ms));
                Some(count()?["frames"]["audioBlocks"].as_u64()? - before)
            });
            write_json(&mut stream, "200 OK", &json!({ "blocks": blocks }));
        }
        ("POST", "/e2e/fake-pptx-import") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
            if let Ok(mut st) = state.lock() {
                if let (Some(png), Some(msg)) = (
                    body.get("png").and_then(Value::as_str),
                    body.get("msg").and_then(Value::as_str),
                ) {
                    st.fake_pptx_import = Some(FakePptxImport {
                        png: PathBuf::from(png),
                        msg: msg.to_string(),
                    });
                } else {
                    st.fake_pptx_import = None;
                }
            }
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
        }
        // Whether WebView2 itself takes what Windows drags over each window. Without it no HTML5
        // drag works and no file can be dropped, though a test's own drag events still arrive.
        ("GET", "/e2e/external-drop") => {
            let out: serde_json::Map<String, Value> = app
                .webview_windows()
                .into_iter()
                .map(|(label, w)| (label, Value::Bool(takes_external_drops(&w))))
                .collect();
            write_json(&mut stream, "200 OK", &Value::Object(out));
        }

        ("GET", "/e2e/windows") => {
            let (hdmi_vis, active_lbl, cover_lbl) = state
                .lock()
                .map(|st| {
                    (
                        st.hdmi.visible,
                        st.hdmi.active_label.clone(),
                        st.hdmi.cover_label.clone(),
                    )
                })
                .unwrap_or((false, None, None));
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
                    let is_active_out = active_lbl.as_deref() == Some(label.as_str());
                    let is_cover_out = cover_lbl.as_deref() == Some(label.as_str());
                    let is_output = is_active_out || is_cover_out || label.starts_with("output");
                    let vis = if is_active_out {
                        hdmi_vis
                    } else if is_cover_out {
                        true
                    } else {
                        w.is_visible().unwrap_or(false)
                    };
                    json!({
                        "label": label,
                        "title": w.title().unwrap_or_default(),
                        "bounds": bounds,
                        "visible": vis,
                        "minimized": w.is_minimized().unwrap_or(false),
                        "focused": w.is_focused().unwrap_or(false),
                        "focusable": !is_output,
                        "onTop": is_output && vis,
                        "offscreen": false,
                        "url": w.url().map(|u| u.to_string()).unwrap_or_default()
                    })
                })
                .collect();
            write_json(
                &mut stream,
                "200 OK",
                &json!({ "ok": true, "windows": wins }),
            );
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
        ("GET", "/e2e/window/background") => {
            let label = q_str(&query, "label").unwrap_or("");
            let colour = crate::popout::COLOURS.lock().ok().and_then(|c| {
                c.iter()
                    .find(|(l, _)| l == label)
                    .map(|(_, c)| format!("#{:02x}{:02x}{:02x}", c.0, c.1, c.2))
            });
            write_json(&mut stream, "200 OK", &json!({ "colour": colour }));
        }
        ("POST", "/e2e/window/bounds") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            let label = body.get("label").and_then(Value::as_str).unwrap_or("main");
            let num = |k: &str| body.get(k).and_then(Value::as_f64);
            match (app.get_webview_window(label), num("x"), num("y"), num("width"), num("height")) {
                (Some(win), Some(x), Some(y), Some(w), Some(h)) => {
                    let _ = win.set_size(tauri::LogicalSize::new(w, h));
                    let _ = win.set_position(tauri::LogicalPosition::new(x, y));
                    let _ = crate::park::enforce_quiet(&win);
                    write_json(&mut stream, "200 OK", &json!({ "ok": true }));
                }
                _ => write_json(
                    &mut stream,
                    "404 Not Found",
                    &json!({ "ok": false, "error": format!("window '{label}' or its box is missing") }),
                ),
            }
        }
        ("POST", "/e2e/window/state") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            let label = body.get("label").and_then(Value::as_str).unwrap_or("main");
            let state = body.get("state").and_then(Value::as_str).unwrap_or("");
            match app.get_webview_window(label) {
                Some(win) => {
                    let _ = match state {
                        "minimize" => win.minimize(),
                        _ => win.unminimize().and_then(|()| win.show()),
                    };
                    write_json(&mut stream, "200 OK", &json!({ "ok": true }));
                }
                None => write_json(
                    &mut stream,
                    "404 Not Found",
                    &json!({ "ok": false, "error": format!("window '{label}' not found") }),
                ),
            }
        }
        ("POST", "/e2e/window/close") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            let req_label = body
                .get("label")
                .and_then(Value::as_str)
                .unwrap_or("output");
            let label = if req_label == "output" {
                state
                    .lock()
                    .ok()
                    .and_then(|st| st.hdmi.active_label.clone())
                    .unwrap_or_else(|| "output".to_string())
            } else {
                req_label.to_string()
            };
            if let Some(win) = app.get_webview_window(&label) {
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
        ("GET", "/e2e/clicker") => {
            let clicker = state.lock().ok().and_then(|st| st.clicker.clone());
            let body = clicker.map_or(Value::Null, |c| c.sync_wait());
            write_json(&mut stream, "200 OK", &body);
        }
        ("POST", "/e2e/clicker-press") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            let accelerator = body["accelerator"].as_str().unwrap_or_default().to_string();
            let clicker = state.lock().ok().and_then(|st| st.clicker.clone());
            let pressed = clicker.is_some_and(|c| c.press(&accelerator));
            write_json(&mut stream, "200 OK", &json!({ "pressed": pressed }));
        }
        ("POST", "/e2e/key-hook-press") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            let vk = body["vk"].as_u64().unwrap_or(0) as u32;
            let clicker = state.lock().ok().and_then(|st| st.clicker.clone());
            let taken = clicker.is_some_and(|c| c.key_hook_press(vk));
            write_json(&mut stream, "200 OK", &json!({ "taken": taken }));
        }
        ("POST", "/e2e/app-focus") => {
            // OS focus cannot be moved reliably from a test: force what the app reports.
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            let clicker = state.lock().ok().and_then(|st| st.clicker.clone());
            if let Some(c) = clicker {
                c.focus.force(body["focused"].as_bool());
                c.sync_wait();
            }
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
        }
        ("GET", "/e2e/web") => {
            let web = state.lock().ok().and_then(|st| st.web.clone());
            match web {
                Some(w) => write_json(&mut stream, "200 OK", &w.debug()),
                None => write_json(&mut stream, "200 OK", &Value::Null),
            }
        }
        ("GET", "/e2e/web-engine") => {
            let web = state.lock().ok().and_then(|st| st.web.clone());
            match web {
                Some(w) => write_json(&mut stream, "200 OK", &w.engine_info()),
                None => write_json(&mut stream, "200 OK", &Value::Null),
            }
        }
        ("POST", "/e2e/web-engine-kill") => {
            if let Some(w) = state.lock().ok().and_then(|st| st.web.clone()) {
                w.kill_engine();
            }
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
        }
        ("POST", "/e2e/web-frame") => {
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            if let (Some(w), Some(id)) = (
                state.lock().ok().and_then(|st| st.web.clone()),
                body.get("deckId").and_then(Value::as_str),
            ) {
                w.frame_seen(id);
            }
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
        }
        ("GET", "/e2e/engine") => {
            // Like `globalThis.__pptEngine` of the Electron app.
            let fake = state.lock().ok().and_then(|st| st.engine_fake.clone());
            let opens = fake.as_ref().map_or_else(Vec::new, |f| {
                f.opens()
                    .into_iter()
                    .map(|(deck_id, file, size)| {
                        json!({
                            "deckId": deck_id,
                            "file": file,
                            "canvas": { "width": size.width, "height": size.height }
                        })
                    })
                    .collect()
            });
            write_json(
                &mut stream,
                "200 OK",
                &json!({ "fake": fake.is_some(), "helperError": null, "opens": opens }),
            );
        }
        ("GET", "/e2e/powerpoint") => {
            // The real engine's level, route and sound blocks sent to the windows.
            let pp = state.lock().ok().and_then(|st| st.powerpoint.clone());
            let body = pp.map_or_else(
                || json!({ "real": false }),
                |p| {
                    let mut d = p.engine.debug();
                    d["real"] = json!(true);
                    d["pcmBlocks"] = json!(p.sound.fanout().posted());
                    d["pcmWindows"] = json!(p.sound.fanout().len());
                    d["note"] = json!(p.sound.note());
                    d["route"] = json!(p.sound.route_mode());
                    d
                },
            );
            write_json(&mut stream, "200 OK", &body);
        }
        ("POST", "/e2e/engine-crash") => {
            // The engine dies; the restart opens the slide show again after `reopenMs`.
            let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
            let reopen_ms = body["reopenMs"].as_u64().unwrap_or(0);
            if let Some(f) = state.lock().ok().and_then(|st| st.engine_fake.clone()) {
                f.delay_ready(reopen_ms);
                f.crash();
            }
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
        }
        ("POST", "/e2e/engine-reopen") => {
            if let Some(f) = state.lock().ok().and_then(|st| st.engine_fake.clone()) {
                f.delay_ready(0);
            }
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
        }
        ("POST", "/quit") => {
            write_json(&mut stream, "200 OK", &json!({ "ok": true }));
            let (net, clicker, slideshow) =
                state.lock().ok().map_or((None, None, None), |mut st| {
                    st.ppt = None;
                    (st.net.clone(), st.clicker.clone(), st.slideshow.clone())
                });
            if let Some(s) = slideshow {
                s.shutdown();
            }
            if let Some(c) = clicker {
                c.shutdown();
            }
            if let Some(n) = net {
                n.shutdown();
            }
            let app_exit = app.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(100));
                app_exit.exit(0);
            });
        }
        _ => {
            write_json(
                &mut stream,
                "404 Not Found",
                &json!({ "ok": false, "error": "not found" }),
            );
        }
    }
}

fn takes_external_drops(window: &tauri::WebviewWindow) -> bool {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller4;
    use windows::core::{BOOL, Interface};
    let (tx, rx) = std::sync::mpsc::channel();
    let asked = window.with_webview(move |webview| {
        let mut on = BOOL::default();
        // SAFETY: plain WebView2 COM calls, on the thread that owns the webview.
        let got = unsafe {
            webview
                .controller()
                .cast::<ICoreWebView2Controller4>()
                .and_then(|c| c.AllowExternalDrop(&mut on))
        };
        let _ = tx.send(got.is_ok() && on.as_bool());
    });
    asked.is_ok() && rx.recv_timeout(Duration::from_secs(2)).unwrap_or(false)
}
