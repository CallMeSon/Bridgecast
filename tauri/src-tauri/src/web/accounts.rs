//! Website accounts for WebView2 profiles: name validation, profile folder cleanup, and
//! operator-display placement for the login window.

use crate::hdmi::Rect;
use crate::screen::Monitor;
use crate::settings::{
    DEFAULT_WEB_ACCOUNT_ID, MAX_WEB_ACCOUNTS, WEB_ACCOUNT_NAME_MAX, is_control_or_format,
    is_valid_web_profile_id, write_json_atomic,
};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use uuid::Uuid;

pub const DEFAULT_LOGIN_URL: &str = "https://accounts.google.com";
/// The login is finished when the main frame arrives at https on this host.
pub const FINISHED_HOST: &str = "myaccount.google.com";
const PENDING_DELETE_FILE: &str = "pending-delete.json";
const DELETE_RETRIES: usize = 6;
const DELETE_RETRY_DELAY: Duration = Duration::from_millis(150);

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

/// The first account takes the "default" folder: existing logins and pages belong to it.
pub fn next_account_id(existing: &[Value]) -> String {
    if existing.is_empty() {
        DEFAULT_WEB_ACCOUNT_ID.to_string()
    } else {
        generate_account_id()
    }
}

fn position(list: &[Value], id: &str) -> Option<usize> {
    list.iter().position(|a| a["id"].as_str() == Some(id))
}

/// "Account N" with the first free number.
pub fn first_free_name(existing: &[Value]) -> String {
    (1..)
        .map(|n| format!("Account {n}"))
        .find(|name| validate_account_name(name, existing, None).is_ok())
        .unwrap_or_default()
}

/// The list after a finished login, with the account logged in. A new account is added under the
/// returned name, which the name from the page may replace later.
fn finish_login(mut list: Vec<Value>, id: &str) -> (Vec<Value>, Option<String>) {
    if let Some(i) = position(&list, id) {
        list[i]["loggedIn"] = Value::Bool(true);
        return (list, None);
    }
    let name = first_free_name(&list);
    list.push(json!({ "id": id, "name": name, "loggedIn": true }));
    (list, Some(name))
}

/// Puts the name read from the page in place of `auto`, unless the operator has renamed the account.
/// A taken name gets " 2"; an e-mail address is never kept.
fn name_after_login(
    mut list: Vec<Value>,
    id: &str,
    auto: &str,
    found: &str,
) -> Option<Vec<Value>> {
    let i = position(&list, id)?;
    let found: String = found.chars().filter(|c| !is_control_or_format(*c)).collect();
    let found = found.trim();
    if list[i]["name"].as_str() != Some(auto) || found.is_empty() || found.contains('@') {
        return None;
    }
    let cut = |max: usize| found.chars().take(max).collect::<String>();
    let name = (1..=MAX_WEB_ACCOUNTS + 1).find_map(|n| {
        let name = if n == 1 {
            cut(WEB_ACCOUNT_NAME_MAX)
        } else {
            let tail = format!(" {n}");
            format!("{}{tail}", cut(WEB_ACCOUNT_NAME_MAX - tail.len()).trim_end())
        };
        validate_account_name(&name, &list, Some(id)).ok()
    })?;
    list[i]["name"] = Value::String(name);
    Some(list)
}

/// The login the console waits for.
#[derive(Default)]
pub struct WebLogin {
    /// The profile of the login window asked for last; a new account's before it is saved.
    pub profile: String,
    /// Its window is open and the login not finished.
    pub open: bool,
    /// The automatic name of the account just added, until the page gives one.
    auto_name: Option<String>,
}

impl WebLogin {
    pub fn start(&mut self, profile: &str) {
        *self = Self {
            profile: profile.to_string(),
            open: true,
            auto_name: None,
        };
    }

    /// The folder of a new account. Asked again while its window is open, it is the same one; a
    /// broken-off login leaves its folder to the pending-delete list.
    pub fn new_id(&self, list: &[Value]) -> String {
        let unsaved = self.open
            && !self.profile.is_empty()
            && self.profile != DEFAULT_WEB_ACCOUNT_ID
            && position(list, &self.profile).is_none();
        if unsaved && !list.is_empty() {
            self.profile.clone()
        } else {
            next_account_id(list)
        }
    }

    /// The list to save after a finished login; `None` for a window nobody waits for.
    pub fn finished(&mut self, list: Vec<Value>, profile: &str) -> Option<Vec<Value>> {
        if profile != self.profile {
            return None;
        }
        let (list, auto_name) = finish_login(list, profile);
        self.open = false;
        self.auto_name = auto_name;
        Some(list)
    }

    /// The list to save when the page has given the new account's name.
    pub fn named(&mut self, list: Vec<Value>, profile: &str, found: &str) -> Option<Vec<Value>> {
        if profile != self.profile {
            return None;
        }
        name_after_login(list, profile, &self.auto_name.take()?, found)
    }

    /// True when the console still waited: the window went before the login was finished. No
    /// profile means the helper is gone.
    pub fn ended(&mut self, profile: Option<&str>) -> bool {
        let waited = self.open && profile.is_none_or(|p| p == self.profile);
        if waited {
            self.open = false;
        }
        waited
    }
}

/// The saved accounts of these settings.
pub fn list_of(settings: &Value) -> Vec<Value> {
    settings["webAccounts"].as_array().cloned().unwrap_or_default()
}

/// The account in use after `removed` goes: the next one in the list, else the first.
pub fn account_after_removal(list: &[Value], removed: &str) -> Option<String> {
    let i = position(list, removed)?;
    list.get(i + 1)
        .or_else(|| list.first().filter(|_| i > 0))
        .and_then(|a| a["id"].as_str())
        .map(ToString::to_string)
}

pub fn check_account_limit(existing: &[Value]) -> Result<(), String> {
    if existing.len() >= MAX_WEB_ACCOUNTS {
        return Err(format!("You can add at most {MAX_WEB_ACCOUNTS} accounts."));
    }
    Ok(())
}

/// Resolves a deck's stored profile against the configured accounts; an unknown account falls back
/// to the `"default"` folder.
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

/// Records a profile folder for deletion on the next app start: a removed account, or a login that
/// has not finished.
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

/// Takes a folder off that list: its login finished.
pub fn forget_pending_delete(data_root: &Path, profile: &str) {
    let mut ids = read_pending_deletes(data_root);
    ids.retain(|x| x != profile);
    write_pending_deletes(data_root, &ids);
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
    fn first_account_takes_default_and_names_count_up() {
        assert_eq!(next_account_id(&[]), "default");
        let (list, named) = finish_login(Vec::new(), "default");
        assert_eq!(named.as_deref(), Some("Account 1"));
        assert_ne!(next_account_id(&list), "default");
        let (list, named) = finish_login(list, "work");
        assert_eq!(named.as_deref(), Some("Account 2"));
        assert_eq!(list[1], json!({ "id": "work", "name": "Account 2", "loggedIn": true }));
        let mut out = list.clone();
        out[0]["loggedIn"] = json!(false);
        let (back, named) = finish_login(out, "default");
        assert_eq!((back, named), (list, None));
    }

    #[test]
    fn the_page_name_replaces_only_the_automatic_one_and_is_never_an_address() {
        let (list, _) = finish_login(Vec::new(), "default");
        let (list, _) = finish_login(list, "work");
        let named = name_after_login(list.clone(), "default", "Account 1", " Test Person ").unwrap();
        assert_eq!(named[0]["name"], "Test Person");
        let twice = name_after_login(named.clone(), "work", "Account 2", "test person").unwrap();
        assert_eq!(twice[1]["name"], "test person 2");
        assert!(name_after_login(named, "default", "Account 1", "Other").is_none());
        assert!(name_after_login(list.clone(), "work", "Account 2", "a@b.example").is_none());
        assert!(name_after_login(list.clone(), "work", "Account 2", "  ").is_none());
        let long = name_after_login(list, "work", "Account 2", &"n".repeat(60)).unwrap();
        assert_eq!(long[1]["name"], "n".repeat(40));
    }

    #[test]
    fn a_login_adds_its_account_only_when_it_finishes() {
        let mut login = WebLogin::default();
        login.start("default");
        assert!(login.finished(Vec::new(), "other").is_none());
        assert!(!login.ended(Some("other")));
        assert!(login.ended(Some("default")), "closed before the login finished");
        assert!(!login.ended(Some("default")), "said once");

        login.start("default");
        let list = login.finished(Vec::new(), "default").unwrap();
        assert!(!login.ended(None), "nothing waits after a finished login");
        let named = login.named(list, "default", "Test Person").unwrap();
        assert_eq!(named[0]["name"], "Test Person");

        let id = login.new_id(&named);
        assert_ne!(id, "default");
        login.start(&id);
        assert_eq!(login.new_id(&named), id, "the browser opened again");
        assert!(login.ended(Some(&id)));
        assert_ne!(login.new_id(&named), id, "nothing of a broken-off login is reused");
        assert_eq!(login.new_id(&[]), "default");
    }

    #[test]
    fn removal_leaves_the_next_account_in_use() {
        let list = vec![json!({ "id": "a" }), json!({ "id": "b" }), json!({ "id": "c" })];
        assert_eq!(account_after_removal(&list, "a").as_deref(), Some("b"));
        assert_eq!(account_after_removal(&list, "c").as_deref(), Some("a"));
        assert_eq!(account_after_removal(&list[..1], "a"), None);
    }

    #[test]
    fn an_unfinished_login_folder_goes_at_the_next_start_unless_it_finished() {
        let tmp = tempfile::tempdir().unwrap();
        let broken = tmp.path().join("web-profile").join("broken");
        let done = tmp.path().join("web-profile").join("done");
        fs::create_dir_all(&broken).unwrap();
        fs::create_dir_all(&done).unwrap();
        record_pending_delete(tmp.path(), "broken");
        record_pending_delete(tmp.path(), "done");
        forget_pending_delete(tmp.path(), "done");
        cleanup_pending_deletes(tmp.path());
        assert!(!broken.exists());
        assert!(done.exists());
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
