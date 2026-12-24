//! HDMI display enumeration, quiet-mode off-screen placement, and output window lifecycle
//! driven by the `rust-anything`-gated `displays-rs` and `hdmi-plan-rs` crates.

use serde_json::{Map, Value, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

const QUIET_GAP: i64 = 400;
const QUIET_MIN_SPAN: i64 = 4096;
/// Off-screen parking coordinate used while the output window is hidden or warming up before
/// `output:ready`. Keeping the Win32 window visible off-screen prevents WebView2 from throttling
/// `requestAnimationFrame` while ensuring nothing ever flashes on any real monitor.
const PARK_X: f64 = -32000.0;
const PARK_Y: f64 = -32000.0;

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
/// `primary`, `bounds`, `place`) using `displays-rs` and `hdmi-plan-rs`.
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
            "bounds": fallback_bounds,
            "place": fallback_bounds
        })];
    }

    let mut primary_id = 1i64;
    let mut raw_list = Vec::with_capacity(monitors.len());
    for (i, m) in monitors.iter().enumerate() {
        let id = m.id;
        let sf = m.scale;
        let sf_safe = if sf.is_finite() && sf > 0.0 { sf } else { 1.0 };
        if m.primary {
            primary_id = id;
        }
        let dip_x = (f64::from(m.x) / sf_safe).round() as i64;
        let dip_y = (f64::from(m.y) / sf_safe).round() as i64;
        let dip_w = (f64::from(m.width) / sf_safe).round().max(1.0) as i64;
        let dip_h = (f64::from(m.height) / sf_safe).round().max(1.0) as i64;
        let label = Some(m.label.clone())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("Display {}", i + 1));
        raw_list.push((
            id,
            sf_safe,
            json!({
                "id": id,
                "label": label,
                "scaleFactor": sf_safe,
                "size": { "width": dip_w, "height": dip_h },
                "bounds": { "x": dip_x, "y": dip_y, "width": dip_w, "height": dip_h }
            }),
        ));
    }

    let mut out = Vec::with_capacity(raw_list.len());
    for (i, (_id, sf, raw)) in raw_list.into_iter().enumerate() {
        let bounds = raw["bounds"].clone();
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
            obj.insert("bounds".into(), bounds.clone());
        }
        let place = hdmi_plan_rs::port::place_rect(info.clone(), sf).unwrap_or(bounds);
        if let Some(obj) = info.as_object_mut() {
            obj.insert("place".into(), place);
        }
        out.push(info);
    }
    out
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

    pub fn real_display_rects(app: &AppHandle) -> Vec<Rect> {
        real_screen_displays(app)
            .iter()
            .filter_map(|d| d.get("bounds").and_then(Rect::from_value))
            .collect()
    }

    pub fn quiet_shift(&self, app: &AppHandle) -> i64 {
        if !self.quiet {
            return 0;
        }
        let rects = Self::real_display_rects(app);
        quiet_shift_x(&rects, QUIET_MIN_SPAN)
    }

    pub fn operator_display_id(&self, app: &AppHandle) -> Option<i64> {
        self.operator_id_in(&self.screen_displays(app))
    }

    fn operator_id_in(&self, displays: &[Value]) -> Option<i64> {
        let primary_id = displays
            .iter()
            .find(|d| d.get("primary").and_then(Value::as_bool) == Some(true))
            .and_then(|d| d.get("id").and_then(Value::as_i64))
            .or_else(|| displays.first().and_then(|d| d.get("id").and_then(Value::as_i64)));

        if self.quiet {
            return primary_id;
        }
        let Some(win) = crate::screen::window("main") else {
            return primary_id;
        };
        let cx = ((f64::from(win.x) + f64::from(win.inner.0) / 2.0) / win.scale).round() as i64;
        let cy = ((f64::from(win.y) + f64::from(win.inner.1) / 2.0) / win.scale).round() as i64;
        displays
            .iter()
            .find(|d| {
                d.get("bounds")
                    .and_then(Rect::from_value)
                    .is_some_and(|b| cx >= b.x && cx < b.x + b.width && cy >= b.y && cy < b.y + b.height)
            })
            .and_then(|d| d.get("id").and_then(Value::as_i64))
            .or(primary_id)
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

    fn place_for(&self, app: &AppHandle, bounds: Rect, displays: &[Value]) -> Rect {
        let base = displays
            .iter()
            .find(|d| d.get("bounds").and_then(Rect::from_value) == Some(bounds))
            .and_then(|d| d.get("place").and_then(Rect::from_value))
            .unwrap_or(bounds);
        if !self.quiet {
            return base;
        }
        let real = Self::real_display_rects(app);
        quiet_rect(base, &real)
    }

    pub fn window_bounds(win: &WebviewWindow) -> Option<Rect> {
        let at = crate::screen::window(win.label())?;
        Some(Rect {
            x: (f64::from(at.x) / at.scale).round() as i64,
            y: (f64::from(at.y) / at.scale).round() as i64,
            width: (f64::from(at.inner.0) / at.scale).round() as i64,
            height: (f64::from(at.inner.1) / at.scale).round() as i64,
        })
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
                    .and_then(Self::window_bounds)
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
                    let placed = self.place_for(app, b, &displays);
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
                    let placed = self.place_for(app, b, &displays);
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
                    let placed = self.place_for(app, b, &displays);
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
        let next_status = if covered_showing {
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
                    .and_then(Self::window_bounds)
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

fn apply_bounds(win: &WebviewWindow, b: Rect) {
    let _ = win.set_position(LogicalPosition::new(b.x as f64, b.y as f64));
    let _ = win.set_size(LogicalSize::new(b.width as f64, b.height as f64));
    let _ = win.set_position(LogicalPosition::new(b.x as f64, b.y as f64));
}

fn destroy_label(app: &AppHandle, label: &str, allow_close: &AtomicBool) {
    allow_close.store(true, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window(label) {
        let _ = win.destroy();
    }
}

/// Runs the planned Tauri window action outside of any `AppState` lock and off the Win32 main UI
/// thread (safe for WebView2 STA COM window creation on Windows).
pub fn execute_window_op(app: &AppHandle, op: HdmiWindowOp, allow_close: Arc<AtomicBool>) {
    match op {
        HdmiWindowOp::None => {}
        HdmiWindowOp::Create { label, bounds } => {
            if app.get_webview_window(&label).is_some() {
                return;
            }
            let size = (bounds.width as f64, bounds.height as f64);
            let built = crate::probe_window(app, "index.html#/output".into(), move |app, url| {
                crate::window_setup::set_up(WebviewWindowBuilder::new(&app, label, url))
                    .title("Bridgecast HDMI")
                    .inner_size(size.0, size.1)
                    .decorations(false)
                    .shadow(false)
                    .resizable(false)
                    .focused(false)
                    .focusable(false)
                    .skip_taskbar(true)
                    .visible(false)
                    .build()
            });

            if let Ok(win) = built
                && crate::park::show_off_screen(&win, LogicalPosition::new(PARK_X, PARK_Y)).is_ok()
            {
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
        }
        HdmiWindowOp::Show {
            label,
            bounds,
            drop_cover,
        } => {
            if let Some(win) = app.get_webview_window(&label) {
                apply_bounds(&win, bounds);
                if !crate::park::enforce_quiet(&win) {
                    return;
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
}

#[cfg(test)]
mod tests {
    use super::*;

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
