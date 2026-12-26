//! HDMI display enumeration, quiet-mode off-screen placement, and output window lifecycle
//! driven by the `rust-anything`-gated `displays-rs` and `hdmi-plan-rs` crates.

use crate::screen::Monitor;
use serde_json::{Map, Value, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};

/// How often a window that could not be made is tried again.
const CREATE_RETRIES: u32 = 3;
const QUIET_GAP: i64 = 400;
const QUIET_MIN_SPAN: i64 = 4096;
/// Off-screen parking coordinate used while the output window is hidden or warming up before
/// `output:ready`. Keeping the Win32 window visible off-screen prevents WebView2 from throttling
/// `requestAnimationFrame` while ensuring nothing ever flashes on any real monitor.
const PARK: i32 = -32000;

/// Physical pixels, the only unit that means the same place on displays with different scales.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x: i64,
    pub y: i64,
    pub width: i64,
    pub height: i64,
}

impl Rect {
    pub fn from_value(v: &Value) -> Option<Self> {
        Some(Self {
            x: v.get("x")?.as_f64()?.round() as i64,
            y: v.get("y")?.as_f64()?.round() as i64,
            width: v.get("width")?.as_f64()?.round() as i64,
            height: v.get("height")?.as_f64()?.round() as i64,
        })
    }

    pub fn to_value(self) -> Value {
        json!({
            "x": self.x,
            "y": self.y,
            "width": self.width,
            "height": self.height
        })
    }

    pub fn middle(self) -> (i64, i64) {
        (self.x + self.width / 2, self.y + self.height / 2)
    }

    pub fn holds(self, (x, y): (i64, i64)) -> bool {
        x >= self.x && x < self.x + self.width && y >= self.y && y < self.y + self.height
    }
}

pub fn quiet_shift_x(displays: &[Rect], min_span: i64) -> i64 {
    if displays.is_empty() {
        return -min_span - QUIET_GAP;
    }
    let left = displays.iter().map(|d| d.x).min().unwrap_or(0);
    let right = displays.iter().map(|d| d.x + d.width).max().unwrap_or(0);
    left - right.max(left + min_span) - QUIET_GAP
}

pub fn quiet_rect(rect: Rect, displays: &[Rect]) -> Rect {
    let dx = quiet_shift_x(displays, rect.width.max(QUIET_MIN_SPAN));
    let mut x = rect.x + dx;
    if let Some(left) = displays.iter().map(|d| d.x).min()
        && x + rect.width > left - QUIET_GAP
    {
        x = left - rect.width - QUIET_GAP;
    }
    Rect {
        x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
    }
}

/// Earlier builds saved a display's place in Windows' list (1, 2, ...) as its id. Turns such a
/// setting into the id of the monitor now at that place.
pub fn migrate_display_id(
    settings: &mut crate::settings::SettingsStore,
    monitors: &[crate::screen::Monitor],
) {
    let mut hdmi = settings.get()["hdmi"].clone();
    let Some(id) = hdmi["displayId"]
        .as_i64()
        .and_then(|n| usize::try_from(n.checked_sub(1)?).ok())
        .and_then(|i| monitors.get(i))
        .map(|m| m.id)
    else {
        return;
    };
    hdmi["displayId"] = json!(id);
    let _ = settings.save_hdmi(hdmi);
}

/// Enumerates connected OS displays into `ScreenDisplay` objects (`id`, `label`, `width`, `height`,
/// `primary`, `bounds`) using `displays-rs`.
/// No `AppHandle` question: this runs under the state lock (see `screen.rs`).
pub fn real_screen_displays(_app: &AppHandle) -> Vec<Value> {
    let monitors = crate::screen::monitors();
    if monitors.is_empty() {
        let fallback_bounds = json!({ "x": 0, "y": 0, "width": 1920, "height": 1080 });
        return vec![json!({
            "id": 1,
            "label": "Display 1",
            "width": 1920,
            "height": 1080,
            "primary": true,
            "bounds": fallback_bounds
        })];
    }
    displays_of(&monitors)
}

/// `bounds` are the display's physical pixels: windows are placed and compared in them. The
/// console is shown `width` and `height`, which still come from the size divided by the scale.
fn displays_of(monitors: &[Monitor]) -> Vec<Value> {
    let primary_id = monitors.iter().find(|m| m.primary).map_or(1, |m| m.id);
    let mut out = Vec::with_capacity(monitors.len());
    for (i, m) in monitors.iter().enumerate() {
        let sf = if m.scale.is_finite() && m.scale > 0.0 { m.scale } else { 1.0 };
        let dip_w = (f64::from(m.width) / sf).round().max(1.0) as i64;
        let dip_h = (f64::from(m.height) / sf).round().max(1.0) as i64;
        let label = Some(m.label.clone())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("Display {}", i + 1));
        let raw = json!({
            "id": m.id,
            "label": label,
            "scaleFactor": sf,
            "size": { "width": dip_w, "height": dip_h }
        });
        let mut info = displays_rs::port::to_display_info(raw, primary_id as f64, i as f64)
            .unwrap_or_else(|_| {
                json!({
                    "id": i + 1,
                    "label": format!("Display {}", i + 1),
                    "width": 1920,
                    "height": 1080,
                    "primary": i == 0
                })
            });
        if let Some(obj) = info.as_object_mut() {
            obj.insert("bounds".into(), m.rect().to_value());
        }
        out.push(info);
    }
    out
}

/// The display that holds the middle of the console, else the main one.
fn operator_in(displays: &[Value], console: Option<Rect>) -> Option<i64> {
    let id = |d: &Value| d.get("id").and_then(Value::as_i64);
    let primary_id = displays
        .iter()
        .find(|d| d.get("primary").and_then(Value::as_bool) == Some(true))
        .and_then(id)
        .or_else(|| displays.first().and_then(id));
    let Some(console) = console else {
        return primary_id;
    };
    displays
        .iter()
        .find(|d| {
            d.get("bounds")
                .and_then(Rect::from_value)
                .is_some_and(|b| b.holds(console.middle()))
        })
        .and_then(id)
        .or(primary_id)
}

pub fn normalize_fake_displays(list: Vec<Value>) -> Vec<Value> {
    list
}

pub fn display_infos(displays: &[Value], operator_id: Option<i64>) -> Vec<Value> {
    displays
        .iter()
        .map(|d| {
            let id = d.get("id").and_then(Value::as_i64);
            let mut m = Map::new();
            m.insert("id".into(), d.get("id").cloned().unwrap_or(json!(0)));
            m.insert(
                "label".into(),
                d.get("label").cloned().unwrap_or(json!("Display")),
            );
            m.insert("width".into(), d.get("width").cloned().unwrap_or(json!(0)));
            m.insert("height".into(), d.get("height").cloned().unwrap_or(json!(0)));
            m.insert(
                "primary".into(),
                d.get("primary").cloned().unwrap_or(json!(false)),
            );
            if id.is_some() && id == operator_id {
                m.insert("operator".into(), Value::Bool(true));
            }
            Value::Object(m)
        })
        .collect()
}

#[derive(Clone, Debug)]
pub enum HdmiWindowOp {
    None,
    Create { label: String, bounds: Rect },
    Show { label: String, bounds: Rect, drop_cover: Option<String> },
    SetBounds { label: String, bounds: Rect },
    Hide { label: String, drop_cover: Option<String> },
    Destroy { label: Option<String>, drop_cover: Option<String> },
}

pub struct ReconcileOutcome {
    pub op: HdmiWindowOp,
    pub status_changed: Option<Value>,
    pub retarget_id: Option<i64>,
    pub allow_close: Arc<AtomicBool>,
}

pub struct HdmiManager {
    pub settings: Value,
    pub memo: Option<Value>,
    pub status: Value,
    pub ready: bool,
    pub visible: bool,
    pub creates: u64,
    /// Windows that could not be made, in a row.
    pub failed_creates: u32,
    pub active_label: Option<String>,
    pub cover_label: Option<String>,
    pub plans: Vec<String>,
    pub planned_bounds: Option<Rect>,
    pub placed_bounds: Option<Rect>,
    pub quiet: bool,
    pub allow_close: Arc<AtomicBool>,
    #[cfg(feature = "e2e")]
    pub fake_displays: Option<Vec<Value>>,
}

impl HdmiManager {
    pub fn new(hdmi_settings: Value, quiet: bool) -> Self {
        Self {
            settings: hdmi_settings,
            memo: None,
            status: json!({ "state": "off" }),
            ready: false,
            visible: false,
            creates: 0,
            failed_creates: 0,
            active_label: None,
            cover_label: None,
            plans: Vec::new(),
            planned_bounds: None,
            placed_bounds: None,
            quiet,
            allow_close: Arc::new(AtomicBool::new(false)),
            #[cfg(feature = "e2e")]
            fake_displays: None,
        }
    }

    pub fn active_window(&self, app: &AppHandle) -> Option<WebviewWindow> {
        self.active_label
            .as_deref()
            .and_then(|lbl| app.get_webview_window(lbl))
    }

    pub fn begin_crash_recovery(&mut self) -> bool {
        if self.active_label.is_none() {
            return false;
        }
        if self.visible {
            self.cover_label = self.active_label.take();
        } else {
            self.active_label = None;
        }
        self.ready = false;
        self.visible = false;
        true
    }

    pub fn screen_displays(&self, app: &AppHandle) -> Vec<Value> {
        #[cfg(feature = "e2e")]
        if let Some(fake) = &self.fake_displays {
            return fake.clone();
        }
        real_screen_displays(app)
    }

    pub fn quiet_shift(&self) -> i64 {
        if !self.quiet {
            return 0;
        }
        quiet_shift_x(&crate::park::monitor_rects(), QUIET_MIN_SPAN)
    }

    pub fn operator_display_id(&self, app: &AppHandle) -> Option<i64> {
        self.operator_id_in(&self.screen_displays(app))
    }

    fn operator_id_in(&self, displays: &[Value]) -> Option<i64> {
        let console = if self.quiet { None } else { window_bounds("main") };
        operator_in(displays, console)
    }

    pub fn displays_for_renderer(&self, app: &AppHandle) -> Vec<Value> {
        self.renderer_displays(|| self.screen_displays(app))
    }

    /// The display watcher calls this every 100 ms under the state lock.
    fn renderer_displays(&self, read: impl Fn() -> Vec<Value>) -> Vec<Value> {
        let ds = read();
        display_infos(&ds, self.operator_id_in(&ds))
    }

    pub fn validate_and_resolve(&self, app: &AppHandle, input: &Value) -> Result<Value, String> {
        let displays = self.displays_for_renderer(app);
        let op_id = self
            .operator_display_id(app)
            .map(|id| json!(id))
            .unwrap_or(Value::Null);
        if let Some(err) = displays_rs::port::hdmi_settings_error(
            input.clone(),
            Value::Array(displays.clone()),
            op_id.clone(),
        )? {
            return Err(err);
        }
        displays_rs::port::resolve_hdmi(input.clone(), Value::Array(displays), Some(op_id))
    }

    fn place_for(&self, bounds: Rect) -> Rect {
        if !self.quiet {
            return bounds;
        }
        quiet_rect(bounds, &crate::park::monitor_rects())
    }

    /// Computes the next HDMI plan and updates in-memory state without performing blocking window
    /// creation/destruction while callers hold the `AppState` mutex. Call `execute_window_op`
    /// immediately after dropping the lock.
    pub fn plan_reconcile(&mut self, app: &AppHandle) -> ReconcileOutcome {
        let displays = self.screen_displays(app);
        let op_id = self.operator_id_in(&displays);
        let win = self.active_window(app);
        let exists = win.is_some();
        if !exists {
            self.visible = false;
            self.ready = false;
            self.active_label = None;
        }
        let win_bounds = if exists {
            if self.quiet {
                self.planned_bounds.map(Rect::to_value).unwrap_or(Value::Null)
            } else {
                win.as_ref()
                    .and_then(|w| window_bounds(w.label()))
                    .map(Rect::to_value)
                    .unwrap_or(Value::Null)
            }
        } else {
            Value::Null
        };

        let window_state = json!({
            "exists": exists,
            "ready": self.ready,
            "visible": self.visible,
            "bounds": win_bounds
        });
        let plan = match hdmi_plan_rs::port::plan_hdmi(
            self.settings.clone(),
            Value::Array(displays.clone()),
            self.memo.clone(),
            window_state,
            op_id.map(|id| id as f64),
        ) {
            Ok(p) => p,
            Err(_) => {
                return ReconcileOutcome {
                    op: HdmiWindowOp::None,
                    status_changed: None,
                    retarget_id: None,
                    allow_close: Arc::clone(&self.allow_close),
                };
            }
        };

        self.memo = plan.get("memo").filter(|v| !v.is_null()).cloned();
        let target_id = plan.get("targetId").and_then(Value::as_i64);
        let drop_cover_if_no_target = if target_id.is_none() {
            self.cover_label.take()
        } else {
            None
        };
        let action_type = plan
            .get("action")
            .and_then(|a| a.get("type"))
            .and_then(Value::as_str)
            .unwrap_or("none");
        if action_type != "create" {
            self.failed_creates = 0;
        }
        let gave_up = self.failed_creates > CREATE_RETRIES;
        let action_type = if gave_up { "none" } else { action_type };
        if action_type != "none" {
            self.plans.push(action_type.to_string());
            if self.plans.len() > 50 {
                self.plans.remove(0);
            }
        }

        let action_bounds = plan
            .get("action")
            .and_then(|a| a.get("bounds"))
            .and_then(Rect::from_value);

        let op = match action_type {
            "create" => {
                if let Some(b) = action_bounds {
                    self.creates += 1;
                    let label = format!("output-{}", self.creates);
                    self.active_label = Some(label.clone());
                    self.ready = false;
                    self.visible = false;
                    self.planned_bounds = Some(b);
                    let placed = self.place_for(b);
                    self.placed_bounds = Some(placed);
                    self.allow_close.store(false, Ordering::SeqCst);
                    HdmiWindowOp::Create {
                        label,
                        bounds: placed,
                    }
                } else {
                    HdmiWindowOp::None
                }
            }
            "show" => {
                if let (Some(label), Some(b)) = (self.active_label.clone(), action_bounds) {
                    self.planned_bounds = Some(b);
                    let placed = self.place_for(b);
                    self.placed_bounds = Some(placed);
                    self.visible = true;
                    let drop_cover = self.cover_label.take().or(drop_cover_if_no_target);
                    HdmiWindowOp::Show {
                        label,
                        bounds: placed,
                        drop_cover,
                    }
                } else {
                    HdmiWindowOp::None
                }
            }
            "setBounds" => {
                if let (Some(label), Some(b)) = (self.active_label.clone(), action_bounds) {
                    self.planned_bounds = Some(b);
                    let placed = self.place_for(b);
                    self.placed_bounds = Some(placed);
                    if self.visible {
                        HdmiWindowOp::SetBounds {
                            label,
                            bounds: placed,
                        }
                    } else {
                        HdmiWindowOp::None
                    }
                } else {
                    HdmiWindowOp::None
                }
            }
            "hide" => {
                self.visible = false;
                if let Some(label) = self.active_label.clone() {
                    HdmiWindowOp::Hide {
                        label,
                        drop_cover: drop_cover_if_no_target,
                    }
                } else {
                    HdmiWindowOp::None
                }
            }
            "destroy" => {
                self.ready = false;
                self.visible = false;
                self.planned_bounds = None;
                self.placed_bounds = None;
                self.allow_close.store(true, Ordering::SeqCst);
                let label = self.active_label.take();
                let drop_cover = self.cover_label.take().or(drop_cover_if_no_target);
                HdmiWindowOp::Destroy { label, drop_cover }
            }
            _ => {
                if let Some(c) = drop_cover_if_no_target {
                    HdmiWindowOp::Destroy {
                        label: None,
                        drop_cover: Some(c),
                    }
                } else {
                    HdmiWindowOp::None
                }
            }
        };

        let raw_status = plan
            .get("status")
            .cloned()
            .unwrap_or_else(|| json!({ "state": "off" }));
        let covered_showing = self.cover_label.is_some()
            && raw_status.get("state").and_then(Value::as_str) == Some("hidden")
            && target_id.is_some();
        let next_status = if gave_up {
            // The words of the badge (`hdmiBadge`).
            json!({ "state": "error", "message": "HDMI error" })
        } else if covered_showing {
            json!({ "state": "showing" })
        } else {
            raw_status
        };
        let status_changed = if next_status != self.status {
            self.status = next_status.clone();
            Some(next_status)
        } else {
            None
        };

        let cur_id = self.settings.get("displayId").and_then(Value::as_i64);
        let retarget_id = if let Some(tid) = target_id
            && Some(tid) != cur_id
        {
            if let Some(o) = self.settings.as_object_mut() {
                o.insert("displayId".into(), json!(tid));
            }
            Some(tid)
        } else {
            None
        };

        ReconcileOutcome {
            op,
            status_changed,
            retarget_id,
            allow_close: Arc::clone(&self.allow_close),
        }
    }

    pub fn debug_info(&self, app: &AppHandle) -> Value {
        let win = self.active_window(app);
        let exists = win.is_some();
        let covered = self
            .cover_label
            .as_deref()
            .and_then(|l| app.get_webview_window(l))
            .is_some();
        let bounds = if exists {
            if self.visible {
                win.as_ref()
                    .and_then(|w| window_bounds(w.label()))
                    .or(self.placed_bounds)
                    .map(Rect::to_value)
                    .unwrap_or(Value::Null)
            } else {
                self.placed_bounds
                    .map(Rect::to_value)
                    .unwrap_or(Value::Null)
            }
        } else {
            Value::Null
        };
        json!({
            "status": self.status,
            "exists": exists,
            "ready": self.ready,
            "visible": exists && self.visible,
            "covered": covered,
            "focusable": false,
            "bounds": bounds,
            "creates": self.creates,
            "plans": self.plans,
            "displays": self.screen_displays(app),
            "operatorId": self.operator_display_id(app),
        })
    }
}

/// Position and inner size of a window known to `screen`.
pub fn window_bounds(label: &str) -> Option<Rect> {
    let at = crate::screen::window(label)?;
    Some(Rect {
        x: i64::from(at.x),
        y: i64::from(at.y),
        width: i64::from(at.inner.0),
        height: i64::from(at.inner.1),
    })
}

/// Moves a window to `b`, `b.width` x `b.height` inside its frame. Windows resizes a window that
/// enters a display with another scale, so the size comes after the position. The larger window can
/// still lie mostly on the neighbour for a moment, which resizes it once more: checked, and set again.
pub fn apply_bounds(win: &WebviewWindow, b: Rect) {
    let size = PhysicalSize::new(b.width as u32, b.height as u32);
    for _ in 0..3 {
        let _ = win.set_position(PhysicalPosition::new(b.x as i32, b.y as i32));
        let _ = win.set_size(size);
        let _ = win.set_position(PhysicalPosition::new(b.x as i32, b.y as i32));
        if win.inner_size().is_ok_and(|now| now == size) {
            return;
        }
    }
    eprintln!("[window] '{}' did not take the size {size:?}", win.label());
}

fn destroy_label(app: &AppHandle, label: &str, allow_close: &AtomicBool) {
    allow_close.store(true, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window(label) {
        crate::window_setup::destroy_when_built(win);
    }
}

/// Runs the planned Tauri window action outside of any `AppState` lock and off the Win32 main UI
/// thread (safe for WebView2 STA COM window creation on Windows).
///
/// Fails only when a window could not be made: the caller tries again.
pub fn execute_window_op(
    app: &AppHandle,
    op: HdmiWindowOp,
    allow_close: Arc<AtomicBool>,
) -> Result<(), String> {
    match op {
        HdmiWindowOp::None => {}
        HdmiWindowOp::Create { label, bounds } => {
            if app.get_webview_window(&label).is_some() {
                return Ok(());
            }
            crate::window_setup::test_fault(&label)?;
            let builder = crate::window_setup::set_up(WebviewWindowBuilder::new(
                app,
                label,
                crate::window_setup::blank(),
            ))
            .title("Bridgecast HDMI")
            .inner_size(bounds.width as f64, bounds.height as f64)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .focused(false)
            .focusable(false)
            .skip_taskbar(true)
            .visible(false);

            let win = crate::window_setup::open_page(builder, "index.html#/output")
                .map_err(|e| e.to_string())?;
            crate::park::show_off_screen(&win, PhysicalPosition::new(PARK, PARK))?;
            #[cfg(windows)]
            if let Ok(h) = win.hwnd() {
                crate::screen::remember(win.label(), h.0 as isize);
                crate::capture::win::make_non_activating(h.0 as isize);
                crate::capture::win::make_square(h.0 as isize);
            }
            #[cfg(windows)]
            {
                let (app, label) = (app.clone(), win.label().to_string());
                crate::renderer_watch::watch(&win, move || {
                    crate::hdmi_renderer_gone(&app, &label);
                });
            }
            win.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event
                    && !allow_close.load(Ordering::SeqCst)
                {
                    api.prevent_close();
                }
            });
        }
        HdmiWindowOp::Show {
            label,
            bounds,
            drop_cover,
        } => {
            if let Some(win) = app.get_webview_window(&label) {
                apply_bounds(&win, bounds);
                if !crate::park::enforce_quiet(&win) {
                    return Ok(());
                }
                let _ = win.set_always_on_top(true);
                let _ = win.show();
                apply_bounds(&win, bounds);
            }
            if let Some(cover) = drop_cover {
                destroy_label(app, &cover, &allow_close);
                allow_close.store(false, Ordering::SeqCst);
            }
        }
        HdmiWindowOp::SetBounds { label, bounds } => {
            if let Some(win) = app.get_webview_window(&label) {
                apply_bounds(&win, bounds);
                let _ = crate::park::enforce_quiet(&win);
            }
        }
        HdmiWindowOp::Hide { label, drop_cover } => {
            if let Some(win) = app.get_webview_window(&label) {
                let _ = win.hide();
            }
            if let Some(cover) = drop_cover {
                destroy_label(app, &cover, &allow_close);
                allow_close.store(false, Ordering::SeqCst);
            }
        }
        HdmiWindowOp::Destroy { label, drop_cover } => {
            if let Some(l) = label {
                destroy_label(app, &l, &allow_close);
            }
            if let Some(cover) = drop_cover {
                destroy_label(app, &cover, &allow_close);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(id: i64, x: i32, y: i32, width: u32, height: u32, scale: f64) -> Monitor {
        Monitor {
            name: format!("DISPLAY{id}"),
            label: format!("Display {id}"),
            id,
            x,
            y,
            width,
            height,
            scale,
            primary: id == 1,
        }
    }

    /// The main display and the output display, whose place and size only fit in physical pixels.
    #[test]
    fn the_output_covers_exactly_its_display_at_every_mix_of_scales() {
        for (main, output) in [
            (monitor(1, 0, 0, 1920, 1080, 1.0), monitor(2, 1920, 0, 3840, 2160, 3.0)),
            (monitor(1, 0, 0, 1920, 1080, 1.25), monitor(2, 1920, 0, 1920, 1080, 1.0)),
            (monitor(1, 0, 0, 3840, 2160, 2.0), monitor(2, 3840, 0, 1920, 1080, 1.0)),
            (monitor(1, 0, 0, 1920, 1080, 1.5), monitor(2, -1920, 0, 1920, 1080, 1.0)),
        ] {
            let (main_at, output_at) = (main.rect(), output.rect());
            let displays = displays_of(&[main, output]);
            let console_on = |d: Rect| {
                let (x, y) = d.middle();
                operator_in(&displays, Some(Rect { x: x - 400, y: y - 300, width: 800, height: 600 }))
            };
            assert_eq!(console_on(main_at), Some(1), "{displays:?}");
            assert_eq!(console_on(output_at), Some(2), "{displays:?}");
            let plan = |window: Value| {
                hdmi_plan_rs::port::plan_hdmi(
                    json!({ "enabled": true, "displayId": 2 }),
                    json!(displays),
                    None,
                    window,
                    Some(1.0),
                )
                .unwrap()["action"]
                    .clone()
            };
            let create = plan(json!({ "exists": false }));
            assert_eq!(create["type"], "create");
            assert_eq!(Rect::from_value(&create["bounds"]), Some(output_at));
            // Once it covers the display there is nothing left to do.
            let covering = json!({
                "exists": true, "ready": true, "visible": true, "bounds": output_at.to_value()
            });
            assert_eq!(plan(covering)["type"], "none");
        }
    }

    /// What the console reads next to a display's name, as Electron shows it.
    #[test]
    fn the_console_reads_the_native_size_of_a_scaled_display() {
        let list = display_infos(&displays_of(&[monitor(1, 0, 0, 1920, 1080, 1.25)]), Some(1));
        assert_eq!(
            list,
            [json!({
                "id": 1, "label": "Display 1", "width": 1920, "height": 1080,
                "primary": true, "operator": true
            })]
        );
    }

    #[test]
    fn the_watchers_display_list_reads_the_displays_once() {
        let out = HdmiManager::new(json!({}), false);
        let reads = std::cell::Cell::new(0);
        let list = out.renderer_displays(|| {
            reads.set(reads.get() + 1);
            vec![json!({ "id": 7, "primary": true })]
        });
        assert_eq!((reads.get(), list.len()), (1, 1));
    }

    #[test]
    fn quiet_rect_shifts_completely_left_of_displays() {
        let displays = vec![Rect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        }];
        let shifted = quiet_rect(
            Rect {
                x: 960,
                y: 540,
                width: 960,
                height: 540,
            },
            &displays,
        );
        assert!(shifted.x + shifted.width <= -QUIET_GAP);
        assert_eq!(shifted.y, 540);
        assert_eq!(shifted.width, 960);
    }
}
