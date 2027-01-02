//! Disk-backed settings store (`<data_root>/settings.json`), schema-compatible with Electron's
//! `src/main/settings.ts` and `src/shared/settings.ts`.

use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// The same list, in the same order, as Electron's (`src/shared/settings.ts`).
pub const HEADER_BUTTONS: [&str; 6] = ["clicker", "hdmi", "omt", "ndi", "sound", "canvas"];

pub fn default_canvas() -> Value {
    json!({ "width": 1920, "height": 1080 })
}

pub fn sanitize_header_hidden(raw: &Value) -> Value {
    let Some(arr) = raw.as_array() else {
        return json!([]);
    };
    let hidden: Vec<_> = HEADER_BUTTONS
        .iter()
        .filter(|id| arr.iter().any(|v| v.as_str() == Some(id)))
        .collect();
    json!(hidden)
}

/// `sanitizePptPlayer`: anything unknown is PowerPoint.
pub fn sanitize_ppt_player(raw: &Value) -> &'static str {
    if raw.as_str() == Some("bridgecast") {
        "bridgecast"
    } else {
        "powerpoint"
    }
}

pub const DEFAULT_WEB_ACCOUNT_ID: &str = "default";
pub const MAX_WEB_ACCOUNTS: usize = 10;
pub const WEB_ACCOUNT_NAME_MAX: usize = 40;

pub fn is_control_or_format(c: char) -> bool {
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

pub fn is_valid_web_profile_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn clean_web_account_name(raw: Option<&Value>) -> Option<String> {
    let trimmed = raw?.as_str()?.trim();
    if trimmed.is_empty()
        || trimmed.chars().any(is_control_or_format)
        || trimmed.chars().count() > WEB_ACCOUNT_NAME_MAX
    {
        return None;
    }
    Some(trimmed.to_string())
}

/// Saved website accounts: ids match Profiles.Folder, names are 1–40 chars and case-insensitively
/// unique, at most 10. None after a fresh install.
pub fn sanitize_web_accounts(raw: &Value) -> Value {
    let Some(arr) = raw.as_array() else {
        return json!([]);
    };
    let mut out: Vec<Value> = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();
    let mut seen_names = std::collections::HashSet::new();
    for item in arr {
        if out.len() >= MAX_WEB_ACCOUNTS {
            break;
        }
        let Some(obj) = item.as_object() else {
            continue;
        };
        let Some(id) = obj.get("id").and_then(Value::as_str) else {
            continue;
        };
        if !is_valid_web_profile_id(id) || seen_ids.contains(id) {
            continue;
        }
        let Some(name) = clean_web_account_name(obj.get("name")) else {
            continue;
        };
        // The entry every install had before: it was never added by anyone. Its logins stay in
        // the "default" folder, which the first account takes over.
        if arr.len() == 1
            && id == DEFAULT_WEB_ACCOUNT_ID
            && name == "Main account"
            && !obj.contains_key("loggedIn")
        {
            continue;
        }
        let lower = name.to_lowercase();
        if seen_names.contains(&lower) {
            continue;
        }
        seen_ids.insert(id.to_string());
        seen_names.insert(lower);
        let logged_in = obj.get("loggedIn").and_then(Value::as_bool).unwrap_or(false);
        out.push(json!({ "id": id, "name": name, "loggedIn": logged_in }));
    }
    Value::Array(out)
}

/// The account in use: the saved one, else the first, else the "default" folder with no account.
pub fn sanitize_web_account(raw: &Value, accounts: &Value) -> String {
    let list = accounts.as_array().map_or(&[][..], Vec::as_slice);
    let id_of = |a: &Value| a.get("id").and_then(Value::as_str).map(ToString::to_string);
    list.iter()
        .find(|a| a.get("id").and_then(Value::as_str) == raw.as_str())
        .or_else(|| list.first())
        .and_then(id_of)
        .unwrap_or_else(|| DEFAULT_WEB_ACCOUNT_ID.to_string())
}

pub fn sanitize_settings(raw: &Value) -> Value {
    let o = raw.as_object();
    let get = |k: &str| o.and_then(|m| m.get(k)).cloned().unwrap_or(Value::Null);

    let hdmi = settings_rs::port::sanitize_hdmi(get("hdmi"))
        .unwrap_or_else(|_| json!({ "enabled": false, "displayId": null }));
    let auto_advance = o
        .and_then(|m| m.get("autoAdvance"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let audio = settings_rs::port::sanitize_audio(get("audio")).unwrap_or_else(|_| {
        json!({
            "deviceId": null,
            "monitorDeviceId": null,
            "muted": false,
            "masterVolume": 100,
            "route": "local",
            "monitor": false
        })
    });
    let canvas = canvas_rs::port::sanitize_canvas(get("canvas"))
        .ok()
        .flatten()
        .unwrap_or_else(default_canvas);
    // These always answer.
    let omt = omt_rs::port::sanitize_omt(get("omt")).unwrap_or_default();
    let ndi = omt_rs::port::sanitize_ndi(get("ndi")).unwrap_or_default();
    let send_content_only =
        settings_rs::port::sanitize_send_content_only(get("sendContentOnly")).unwrap_or(true);
    let ppt_import_format = settings_rs::port::sanitize_ppt_import_format(get("pptImportFormat"))
        .unwrap_or_else(|_| "odp".to_string());
    let ppt_player = sanitize_ppt_player(&get("pptPlayer"));
    let web_chrome = settings_rs::port::sanitize_web_chrome(get("webChrome")).unwrap_or(false);
    let web_accounts = sanitize_web_accounts(&get("webAccounts"));
    let web_account = sanitize_web_account(&get("webAccount"), &web_accounts);
    let global_clicker =
        clicker_rs::port::sanitize_global_clicker(get("globalClicker")).unwrap_or(true);
    let clicker_keys =
        clicker_rs::port::sanitize_clicker_keys(get("clickerKeys")).unwrap_or_default();
    let updates = update_rs::port::sanitize_updates(get("updates")).unwrap_or_default();
    let header_hidden = sanitize_header_hidden(&get("headerHidden"));

    json!({
        "headerHidden": header_hidden,
        "hdmi": hdmi,
        "autoAdvance": auto_advance,
        "audio": audio,
        "canvas": canvas,
        "omt": omt,
        "ndi": ndi,
        "sendContentOnly": send_content_only,
        "pptImportFormat": ppt_import_format,
        "pptPlayer": ppt_player,
        "webChrome": web_chrome,
        "webAccounts": web_accounts,
        "webAccount": web_account,
        "globalClicker": global_clicker,
        "clickerKeys": clicker_keys,
        "updates": updates,
    })
}

pub fn write_json_atomic(path: &Path, data: &Value) -> Result<(), String> {
    // After a WebView2 crash the data folder belongs to the process that was started: a late save
    // here (an import that was running) would put an old event list over its changes.
    if crate::crash::crashing() {
        return Err("Bridgecast is restarting. Nothing was saved.".into());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("failed to create directory: {e}"))?;
    }
    let tmp = path.with_file_name(format!(
        "{}.{}.tmp",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("data"),
        Uuid::new_v4()
    ));
    let text = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    if let Err(e) = fs::write(&tmp, text) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("failed to write temp file: {e}"));
    }
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("failed to commit {}: {e}", path.display()));
    }
    Ok(())
}

/// Appends one complete journal line under the same crash-handoff guard as `write_json_atomic`.
pub fn append_line_checked(path: &Path, line: &str) -> Result<usize, String> {
    use std::io::Write;
    if crate::crash::crashing() {
        return Err("Bridgecast is restarting. Nothing was saved.".into());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("failed to create directory: {e}"))?;
    }
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| format!("failed to open {}: {e}", path.display()))?;
    file.write_all(line.as_bytes())
        .map_err(|e| format!("failed to append {}: {e}", path.display()))?;
    Ok(line.len())
}

/// Electron's sentence; the file system's own words go to the log.
const SAVE_FAILED: &str = "Could not save settings. Check free disk space, then try again.";

pub struct SettingsStore {
    file: PathBuf,
    current: Value,
    /// Told after every save: the console takes output settings from this only.
    pub on_saved: Option<Box<dyn Fn(&Value) + Send>>,
}

impl SettingsStore {
    pub fn new(root: &Path) -> Self {
        let file = root.join("settings.json");
        let current = fs::read_to_string(&file)
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .map(|v| sanitize_settings(&v))
            .unwrap_or_else(|| sanitize_settings(&json!({})));
        Self {
            file,
            current,
            on_saved: None,
        }
    }

    pub fn get(&self) -> Value {
        self.current.clone()
    }

    pub fn canvas(&self) -> Value {
        self.current
            .get("canvas")
            .cloned()
            .unwrap_or_else(default_canvas)
    }

    pub fn auto_advance(&self) -> bool {
        self.current
            .get("autoAdvance")
            .and_then(Value::as_bool)
            .unwrap_or(false)
    }

    fn update_field(&mut self, key: &str, value: Value) -> Result<Value, String> {
        let mut next = self.current.clone();
        if let Some(obj) = next.as_object_mut() {
            obj.insert(key.to_string(), value);
        }
        write_json_atomic(&self.file, &next).map_err(|e| {
            eprintln!("[settings] could not be saved: {e}");
            SAVE_FAILED.to_string()
        })?;
        self.current = next;
        if let Some(told) = &self.on_saved {
            told(&self.current);
        }
        Ok(self.current.clone())
    }

    pub fn save_updates(&mut self, updates: Value) -> Result<Value, String> {
        let clean = update_rs::port::sanitize_updates(updates)?;
        self.update_field("updates", clean)
    }

    pub fn save_hdmi(&mut self, hdmi: Value) -> Result<Value, String> {
        let clean = settings_rs::port::sanitize_hdmi(hdmi)?;
        self.update_field("hdmi", clean)
    }

    pub fn save_auto_advance(&mut self, on: bool) -> Result<Value, String> {
        self.update_field("autoAdvance", Value::Bool(on))
    }

    pub fn save_audio(&mut self, audio: Value) -> Result<Value, String> {
        let clean = settings_rs::port::sanitize_audio(audio)?;
        self.update_field("audio", clean)
    }

    pub fn patch_audio(&mut self, patch: Value) -> Result<Value, String> {
        let cur_audio = self.current.get("audio").cloned().unwrap_or(json!({}));
        let merged = settings_rs::port::merge_audio(cur_audio, patch)?;
        self.update_field("audio", merged)
    }

    pub fn save_canvas(&mut self, canvas: Value) -> Result<Value, String> {
        let clean = canvas_rs::port::sanitize_canvas(canvas)?.ok_or_else(|| {
            "Use a width and height from 320 to 7680 pixels, at most 3840\u{00d7}2160 in total."
                .to_string()
        })?;
        self.update_field("canvas", clean)
    }

    pub fn save_omt(&mut self, omt: Value) -> Result<Value, String> {
        let clean = omt_rs::port::sanitize_omt(omt)?;
        self.update_field("omt", clean)
    }

    pub fn save_ndi(&mut self, ndi: Value) -> Result<Value, String> {
        let clean = omt_rs::port::sanitize_ndi(ndi)?;
        self.update_field("ndi", clean)
    }

    pub fn save_send_content_only(&mut self, on: bool) -> Result<Value, String> {
        self.update_field("sendContentOnly", Value::Bool(on))
    }

    pub fn save_ppt_import_format(&mut self, format: Value) -> Result<Value, String> {
        let clean = settings_rs::port::sanitize_ppt_import_format(format)?;
        self.update_field("pptImportFormat", Value::String(clean))
    }

    pub fn save_ppt_player(&mut self, player: Value) -> Result<Value, String> {
        let clean = sanitize_ppt_player(&player);
        self.update_field("pptPlayer", json!(clean))
    }

    pub fn save_web_chrome(&mut self, on: bool) -> Result<Value, String> {
        self.update_field("webChrome", Value::Bool(on))
    }

    pub fn save_web_accounts(&mut self, accounts: Value, active: Option<&str>) -> Result<Value, String> {
        let clean_accounts = sanitize_web_accounts(&accounts);
        let cur_active = active
            .map(|s| Value::String(s.to_string()))
            .unwrap_or_else(|| self.current.get("webAccount").cloned().unwrap_or(Value::Null));
        let clean_active = sanitize_web_account(&cur_active, &clean_accounts);
        let mut next = self.current.clone();
        if let Some(obj) = next.as_object_mut() {
            obj.insert("webAccounts".to_string(), clean_accounts);
            obj.insert("webAccount".to_string(), Value::String(clean_active));
        }
        write_json_atomic(&self.file, &next).map_err(|e| {
            eprintln!("[settings] could not be saved: {e}");
            SAVE_FAILED.to_string()
        })?;
        self.current = next;
        if let Some(told) = &self.on_saved {
            told(&self.current);
        }
        Ok(self.current.clone())
    }

    pub fn save_web_account(&mut self, account_id: &str) -> Result<Value, String> {
        let accounts = self
            .current
            .get("webAccounts")
            .cloned()
            .unwrap_or_else(|| json!([]));
        let clean = sanitize_web_account(&Value::String(account_id.to_string()), &accounts);
        self.update_field("webAccount", Value::String(clean))
    }

    pub fn save_global_clicker(&mut self, on: bool) -> Result<Value, String> {
        self.update_field("globalClicker", Value::Bool(on))
    }

    pub fn save_clicker_keys(&mut self, keys: Value) -> Result<Value, String> {
        let clean = clicker_rs::port::sanitize_clicker_keys(keys)?;
        self.update_field("clickerKeys", json!(clean))
    }

    pub fn save_header_hidden(&mut self, hidden: Value) -> Result<Value, String> {
        let clean = sanitize_header_hidden(&hidden);
        self.update_field("headerHidden", clean)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_save_that_fails_says_what_to_do_and_keeps_the_old_value() {
        // A file where the data folder should be: nothing can be written under it.
        let blocker = std::env::temp_dir().join(format!("bc-settings-test-{}", Uuid::new_v4()));
        std::fs::write(&blocker, "x").expect("blocker");
        let mut store = SettingsStore::new(&blocker);
        let before = store.get();
        let error = store.save_auto_advance(true).expect_err("cannot save");
        assert_eq!(error, SAVE_FAILED);
        assert_eq!(store.get(), before);
        let _ = std::fs::remove_file(&blocker);
    }

    #[test]
    fn defaults_match_electron_schema() {
        let s = sanitize_settings(&json!({}));
        assert_eq!(s["hdmi"], json!({ "enabled": false, "displayId": null }));
        assert_eq!(s["autoAdvance"], json!(false));
        assert_eq!(s["globalClicker"], json!(true));
        assert_eq!(
            s["clickerKeys"],
            json!(["pagedown", "right", "down", "pageup", "left", "up"])
        );
        assert_eq!(s["omt"], json!({ "enabled": false, "name": "Bridgecast", "fps": 30 }));
        assert_eq!(s["ndi"], json!({ "enabled": false, "name": "Bridgecast" }));
        assert_eq!(s["updates"], json!({ "skippedVersion": null }));
        assert_eq!(s["sendContentOnly"], json!(true));
        assert_eq!(s["pptImportFormat"], json!("odp"));
        assert_eq!(s["pptPlayer"], json!("powerpoint"));
        assert_eq!(s["webAccounts"], json!([]));
        assert_eq!(s["webAccount"], json!("default"));
        assert_eq!(s["canvas"], json!({ "width": 1920, "height": 1080 }));
        assert_eq!(s["audio"]["route"], json!("local"));
        assert_eq!(s["audio"]["masterVolume"], json!(100));
        assert_eq!(s["headerHidden"], json!([]));
    }

    #[test]
    fn an_unknown_ppt_player_is_powerpoint() {
        for raw in [json!("keynote"), json!(1), json!(null)] {
            assert_eq!(sanitize_ppt_player(&raw), "powerpoint");
        }
        assert_eq!(sanitize_ppt_player(&json!("bridgecast")), "bridgecast");
    }

    #[test]
    fn roundtrips_owner_settings_format() {
        let dir = std::env::temp_dir().join(format!("bc-settings-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let raw = json!({
            // every button Electron lets the operator hide (src/shared/settings.ts)
            "headerHidden": ["clicker", "hdmi", "omt", "ndi", "sound", "canvas"],
            "hdmi": { "enabled": false, "displayId": null },
            "autoAdvance": false,
            "audio": { "deviceId": null, "monitorDeviceId": null, "muted": false, "masterVolume": 100, "route": "local", "monitor": false },
            "canvas": { "width": 2520, "height": 1080 },
            "omt": { "enabled": true, "name": "Bridgecast", "fps": 30 },
            "ndi": { "enabled": false, "name": "Bridgecast" },
            "sendContentOnly": true,
            "pptImportFormat": "odp",
            "pptPlayer": "bridgecast",
            "webChrome": false,
            "webAccounts": [{ "id": "default", "name": "Church", "loggedIn": true }],
            "webAccount": "default",
            "globalClicker": true,
            "clickerKeys": ["pagedown", "right", "down", "pageup", "left", "up"],
            "updates": { "skippedVersion": "0.1.16" }
        });
        fs::write(dir.join("settings.json"), serde_json::to_string_pretty(&raw).unwrap()).unwrap();
        let mut store = SettingsStore::new(&dir);
        assert_eq!(store.get(), raw);
        store.patch_audio(json!({ "route": "both" })).unwrap();
        let reloaded = SettingsStore::new(&dir);
        assert_eq!(reloaded.get()["audio"]["route"], json!("both"));
        assert_eq!(reloaded.get()["canvas"]["width"], json!(2520));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn old_settings_without_web_accounts_keep_default_profile_and_folder() {
        let dir = std::env::temp_dir().join(format!("bc-settings-upgrade-{}", Uuid::new_v4()));
        fs::create_dir_all(dir.join("web-profile").join("default")).unwrap();
        fs::write(dir.join("web-profile").join("default").join("Cookies"), b"login").unwrap();
        // Settings file from an older Bridgecast without webAccounts / webAccount.
        fs::write(dir.join("settings.json"), r#"{ "pptPlayer": "powerpoint" }"#).unwrap();

        let mut store = SettingsStore::new(&dir);
        assert_eq!(store.get()["webAccounts"], json!([]));
        assert_eq!(store.get()["webAccount"], json!("default"));
        store.save_auto_advance(true).unwrap();
        assert_eq!(
            fs::read(dir.join("web-profile").join("default").join("Cookies")).unwrap(),
            b"login",
            "updating settings never deletes or alters the existing default profile folder"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn web_accounts_may_be_empty_and_keep_their_order_up_to_ten() {
        let raw: Vec<Value> = (0..12)
            .map(|i| json!({ "id": format!("acc-{i}"), "name": format!("Account {i}") }))
            .collect();
        let cleaned = sanitize_web_accounts(&Value::Array(raw));
        let arr = cleaned.as_array().unwrap();
        assert_eq!(arr.len(), MAX_WEB_ACCOUNTS);
        assert_eq!(
            arr[0],
            json!({ "id": "acc-0", "name": "Account 0", "loggedIn": false })
        );
        assert_eq!(sanitize_web_account(&json!("gone"), &cleaned), "acc-0");
        assert_eq!(sanitize_web_account(&json!("gone"), &json!([])), "default");
    }

    #[test]
    fn only_the_untouched_main_account_entry_goes() {
        let alone = json!([{ "id": "default", "name": "Main account" }]);
        assert_eq!(sanitize_web_accounts(&alone), json!([]));
        let renamed = json!([{ "id": "default", "name": "Church" }]);
        assert_eq!(
            sanitize_web_accounts(&renamed),
            json!([{ "id": "default", "name": "Church", "loggedIn": false }])
        );
        let added = json!([{ "id": "default", "name": "Main account", "loggedIn": true }]);
        assert_eq!(sanitize_web_accounts(&added), added);
    }
}
