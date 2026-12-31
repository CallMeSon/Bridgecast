//! Website accounts for WebView2 profiles: name validation, profile folder cleanup, and
//! operator-display placement for the login window.

use crate::hdmi::Rect;
use crate::screen::Monitor;
use crate::settings::{
    DEFAULT_WEB_ACCOUNT_ID, MAX_WEB_ACCOUNTS, WEB_ACCOUNT_NAME_MAX, is_valid_web_profile_id,
    write_json_atomic,
};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use uuid::Uuid;

pub const DEFAULT_LOGIN_URL: &str = "https://accounts.google.com";
const PENDING_DELETE_FILE: &str = "pending-delete.json";
const DELETE_RETRIES: usize = 6;
const DELETE_RETRY_DELAY: Duration = Duration::from_millis(150);

fn is_control_or_format(c: char) -> bool {
    let u = c as u32;
    c.is_control()
        || matches!(
            u,
            0x00AD
                | 0x061C
                | 0x180E
                | 0x200B..=0x200F
                | 0x202A..=0x202E
                | 0x2060..=0x2064
                | 0x2066..=0x206F
                | 0xFEFF
        )
}

/// Validates a new or renamed account name against the existing list.
pub fn validate_account_name(
    raw: &str,
    existing: &[Value],
    ignore_id: Option<&str>,
) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Enter a name.".into());
    }
    if trimmed.chars().any(is_control_or_format) {
        return Err("Account name contains unsupported characters. Retype the name.".into());
    }
    if trimmed.chars().count() > WEB_ACCOUNT_NAME_MAX {
        return Err(format!("Use {WEB_ACCOUNT_NAME_MAX} characters or fewer."));
    }
    let lower = trimmed.to_lowercase();
    let dup = existing.iter().any(|a| {
        let id = a.get("id").and_then(Value::as_str);
        if ignore_id.is_some() && id == ignore_id {
            return false;
        }
        a.get("name")
            .and_then(Value::as_str)
            .is_some_and(|n| n.to_lowercase() == lower)
    });
    if dup {
        return Err("An account with this name already exists.".into());
    }
    Ok(trimmed.to_string())
}

/// Generates a new profile id using only characters `Profiles.Folder` allows (`[a-zA-Z0-9-]`).
pub fn generate_account_id() -> String {
    Uuid::new_v4().to_string()
}

pub fn check_account_limit(existing: &[Value]) -> Result<(), String> {
    if existing.len() >= MAX_WEB_ACCOUNTS {
        return Err(format!("You can add at most {MAX_WEB_ACCOUNTS} accounts."));
    }
    Ok(())
}

/// Resolves a deck's stored profile against the configured accounts; an unknown account falls back
/// to `"default"` (Main account).
pub fn resolve_profile(profile: Option<&str>, accounts: &Value) -> String {
    let Some(id) = profile.filter(|s| !s.is_empty()) else {
        return DEFAULT_WEB_ACCOUNT_ID.to_string();
    };
    if accounts
        .as_array()
        .is_some_and(|arr| arr.iter().any(|a| a.get("id").and_then(Value::as_str) == Some(id)))
    {
        id.to_string()
    } else {
        DEFAULT_WEB_ACCOUNT_ID.to_string()
    }
}

pub fn profile_dir(data_root: &Path, profile: &str) -> Option<PathBuf> {
    if !is_valid_web_profile_id(profile) {
        return None;
    }
    Some(data_root.join("web-profile").join(profile))
}

fn pending_delete_path(data_root: &Path) -> PathBuf {
    data_root.join("web-profile").join(PENDING_DELETE_FILE)
}

fn read_pending_deletes(data_root: &Path) -> Vec<String> {
    let path = pending_delete_path(data_root);
    let Ok(text) = fs::read_to_string(&path) else {
        return Vec::new();
    };
    let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(&text) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for v in arr {
        if let Some(id) = v.as_str()
            && id != DEFAULT_WEB_ACCOUNT_ID
            && is_valid_web_profile_id(id)
            && !out.iter().any(|x| x == id)
        {
            out.push(id.to_string());
        }
    }
    out
}

fn write_pending_deletes(data_root: &Path, ids: &[String]) {
    let path = pending_delete_path(data_root);
    if ids.is_empty() {
        let _ = fs::remove_file(&path);
        return;
    }
    let _ = write_json_atomic(&path, &json!(ids));
}

/// Records a removed account's profile folder for deletion on the next app start.
pub fn record_pending_delete(data_root: &Path, profile: &str) {
    if profile == DEFAULT_WEB_ACCOUNT_ID || !is_valid_web_profile_id(profile) {
        return;
    }
    let mut ids = read_pending_deletes(data_root);
    if !ids.iter().any(|x| x == profile) {
        ids.push(profile.to_string());
        write_pending_deletes(data_root, &ids);
    }
}

/// Deletes any profile folders that Windows still held when their account was removed.
/// Must run at startup before the web helper launches.
pub fn cleanup_pending_deletes(data_root: &Path) {
    let ids = read_pending_deletes(data_root);
    if ids.is_empty() {
        return;
    }
    let mut remaining = Vec::new();
    for id in ids {
        let Some(dir) = profile_dir(data_root, &id) else {
            continue;
        };
        if !dir.exists() {
            continue;
        }
        if let Err(e) = fs::remove_dir_all(&dir)
            && e.kind() != std::io::ErrorKind::NotFound
        {
            eprintln!("[web-accounts] pending delete kept for {id}: {e}");
            remaining.push(id);
        }
    }
    write_pending_deletes(data_root, &remaining);
}

/// Tries to delete a removed account's profile folder now; returns `true` when it is gone.
/// Never deletes `"default"`.
pub fn try_delete_profile_dir(data_root: &Path, profile: &str) -> bool {
    if profile == DEFAULT_WEB_ACCOUNT_ID {
        return false;
    }
    let Some(dir) = profile_dir(data_root, profile) else {
        return true;
    };
    for attempt in 0..DELETE_RETRIES {
        if !dir.exists() {
            return true;
        }
        match fs::remove_dir_all(&dir) {
            Ok(()) => return true,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return true,
            Err(_) if attempt + 1 < DELETE_RETRIES => std::thread::sleep(DELETE_RETRY_DELAY),
            Err(_) => return false,
        }
    }
    !dir.exists()
}

/// Picks the display for the login window: the operator's display (holding the console), never the
/// HDMI output display when another display exists.
pub fn pick_operator_display<'a>(
    monitors: &'a [Monitor],
    console: Option<Rect>,
    hdmi_display_id: Option<i64>,
) -> Option<&'a Monitor> {
    if monitors.is_empty() {
        return None;
    }
    let is_hdmi = |m: &Monitor| hdmi_display_id == Some(m.id);
    if let Some(c) = console {
        let mid = c.middle();
        if let Some(m) = monitors.iter().find(|m| !is_hdmi(m) && m.rect().holds(mid)) {
            return Some(m);
        }
    }
    monitors
        .iter()
        .find(|m| !is_hdmi(m) && m.primary)
        .or_else(|| monitors.iter().find(|m| !is_hdmi(m)))
        .or_else(|| monitors.iter().find(|m| m.primary))
        .or_else(|| monitors.first())
}

/// Centred login window rectangle on the operator's display, sized comfortably in physical pixels.
pub fn login_bounds_on(monitor: Option<&Monitor>) -> Rect {
    let (area, scale) = match monitor {
        Some(m) => (m.rect(), m.scale.max(1.0)),
        None => (
            Rect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
            },
            1.0,
        ),
    };
    let px = |n: i64| (n as f64 * scale).round() as i64;
    let max_w = (area.width as f64 * 0.85).round() as i64;
    let max_h = (area.height as f64 * 0.85).round() as i64;
    let width = px(1020).min(max_w).max(px(640).min(area.width));
    let height = px(740).min(max_h).max(px(480).min(area.height));
    Rect {
        x: area.x + (area.width - width) / 2,
        y: area.y + (area.height - height) / 2,
        width,
        height,
    }
}

/// Placement for the login window on the operator's display (never on the output display).
pub fn login_window_bounds(hdmi_display_id: Option<i64>, quiet: bool) -> Rect {
    let monitors = crate::screen::monitors();
    let console = if quiet {
        None
    } else {
        crate::hdmi::window_bounds("main")
    };
    let chosen = pick_operator_display(&monitors, console, hdmi_display_id);
    login_bounds_on(chosen)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mon(id: i64, x: i32, y: i32, width: u32, height: u32, primary: bool) -> Monitor {
        Monitor {
            name: format!("DISPLAY{id}"),
            label: format!("Screen {id}"),
            id,
            x,
            y,
            width,
            height,
            scale: 1.0,
            primary,
        }
    }

    #[test]
    fn name_validation_checks_length_characters_and_case_insensitive_duplicates() {
        let existing = vec![
            json!({ "id": "default", "name": "Main account" }),
            json!({ "id": "work", "name": "Work" }),
        ];
        assert_eq!(
            validate_account_name("   ", &existing, None).unwrap_err(),
            "Enter a name."
        );
        assert_eq!(
            validate_account_name(&"a".repeat(41), &existing, None).unwrap_err(),
            "Use 40 characters or fewer."
        );
        assert_eq!(
            validate_account_name(&"a".repeat(40), &existing, None).unwrap(),
            "a".repeat(40)
        );
        assert_eq!(
            validate_account_name("work", &existing, None).unwrap_err(),
            "An account with this name already exists."
        );
        assert_eq!(
            validate_account_name("WORK", &existing, Some("work")).unwrap(),
            "WORK"
        );
        assert!(validate_account_name("Bad\nName", &existing, None).is_err());
    }

    #[test]
    fn generated_ids_are_valid_profile_names() {
        let a = generate_account_id();
        let b = generate_account_id();
        assert_ne!(a, b);
        assert!(is_valid_web_profile_id(&a));
        assert!(is_valid_web_profile_id(&b));
    }

    #[test]
    fn unknown_profile_resolves_to_default() {
        let accounts = json!([
            { "id": "default", "name": "Main account" },
            { "id": "work", "name": "Work" }
        ]);
        assert_eq!(resolve_profile(Some("work"), &accounts), "work");
        assert_eq!(resolve_profile(Some("other-pc"), &accounts), "default");
        assert_eq!(resolve_profile(None, &accounts), "default");
    }

    #[test]
    fn pending_delete_cleans_removed_folder_on_next_start_and_never_touches_default() {
        let tmp = tempfile::tempdir().unwrap();
        let def_dir = tmp.path().join("web-profile").join("default");
        let old_dir = tmp.path().join("web-profile").join("old-acc");
        fs::create_dir_all(&def_dir).unwrap();
        fs::create_dir_all(&old_dir).unwrap();
        fs::write(def_dir.join("keep.txt"), "ok").unwrap();
        fs::write(old_dir.join("cookie.db"), "gone").unwrap();

        record_pending_delete(tmp.path(), "default");
        record_pending_delete(tmp.path(), "old-acc");
        assert!(!try_delete_profile_dir(tmp.path(), "default"));

        cleanup_pending_deletes(tmp.path());
        assert!(!old_dir.exists(), "removed account folder deleted at startup");
        assert!(def_dir.join("keep.txt").exists(), "default folder stays");
        assert!(!pending_delete_path(tmp.path()).exists());
    }

    #[test]
    fn login_window_stays_on_operator_display_never_on_hdmi() {
        let op = mon(1, 0, 0, 1920, 1080, true);
        let hdmi = mon(2, 1920, 0, 1920, 1080, false);
        let list = [op.clone(), hdmi.clone()];
        // Even if the console bounds were on the HDMI display, HDMI is excluded.
        let on_hdmi = Some(Rect {
            x: 2000,
            y: 100,
            width: 800,
            height: 600,
        });
        let picked = pick_operator_display(&list, on_hdmi, Some(2)).unwrap();
        assert_eq!(picked.id, 1);

        let b = login_bounds_on(Some(picked));
        assert!(op.rect().holds(b.middle()));
        assert!(!hdmi.rect().holds(b.middle()));
    }

    #[cfg(windows)]
    #[test]
    fn a_folder_held_by_windows_is_recorded_and_deleted_on_next_start() {
        use std::os::windows::fs::OpenOptionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("web-profile").join("held-acc");
        fs::create_dir_all(&dir).unwrap();
        let lock = dir.join("lockfile");
        fs::write(&lock, b"x").unwrap();
        let held = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&lock)
            .unwrap();

        assert!(!try_delete_profile_dir(tmp.path(), "held-acc"));
        record_pending_delete(tmp.path(), "held-acc");
        assert!(dir.exists());

        drop(held);
        cleanup_pending_deletes(tmp.path());
        assert!(!dir.exists(), "held folder deleted on next start");
        assert!(!pending_delete_path(tmp.path()).exists());
    }
}
