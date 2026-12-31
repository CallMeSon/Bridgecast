//! JSON-lines protocol I/O (UTF-8, one object per line on stdin/stdout; stderr for diagnostics).

use std::io::{self, Stdout, Write};
use std::sync::{Arc, Mutex};

use serde_json::{Map, Value};

#[derive(Clone)]
pub struct Writer {
    out: Arc<Mutex<Stdout>>,
}

impl Writer {
    pub fn new() -> Self {
        Self { out: Arc::new(Mutex::new(io::stdout())) }
    }

    fn write_obj(&self, obj: Map<String, Value>) {
        let Ok(mut line) = serde_json::to_vec(&Value::Object(obj)) else {
            return;
        };
        line.push(b'\n');
        let mut out = self.out.lock().unwrap_or_else(|e| e.into_inner());
        let _ = out.write_all(&line);
        let _ = out.flush();
    }

    pub fn reply_ok(&self, id: &Value, mut fields: Map<String, Value>) {
        fields.insert("id".into(), id.clone());
        fields.insert("ok".into(), Value::Bool(true));
        self.write_obj(fields);
    }

    pub fn reply_err(&self, id: &Value, code: &str, message: &str) {
        let mut fields = Map::new();
        fields.insert("id".into(), id.clone());
        fields.insert("ok".into(), Value::Bool(false));
        fields.insert("code".into(), Value::String(code.into()));
        fields.insert("message".into(), Value::String(message.into()));
        self.write_obj(fields);
    }

    pub fn event(&self, name: &str, mut fields: Map<String, Value>) {
        fields.insert("event".into(), Value::String(name.into()));
        self.write_obj(fields);
    }

    pub fn emit_position(&self, deck_id: &str, index: usize, step: usize, clicks: usize) {
        let mut fields = Map::new();
        fields.insert("deckId".into(), Value::String(deck_id.into()));
        fields.insert("index".into(), Value::from(index));
        fields.insert("step".into(), Value::from(step));
        fields.insert("clicks".into(), Value::from(clicks));
        self.event("position", fields);
    }

    pub fn emit_picture(&self, deck_id: &str, number: u32) {
        let mut fields = Map::new();
        fields.insert("deckId".into(), Value::String(deck_id.into()));
        fields.insert("number".into(), Value::from(number));
        self.event("picture", fields);
    }

    pub fn emit_error(&self, deck_id: &str, message: &str) {
        let mut fields = Map::new();
        fields.insert("deckId".into(), Value::String(deck_id.into()));
        fields.insert("message".into(), Value::String(message.into()));
        self.event("error", fields);
    }
}

pub struct Request {
    pub id: Value,
    pub cmd: String,
    pub args: Map<String, Value>,
}

pub fn parse_line(line: &str) -> Option<Request> {
    let Value::Object(map) = serde_json::from_str::<Value>(line).ok()? else {
        return None;
    };
    let id = map.get("id")?.clone();
    let valid_id = id.as_u64().is_some() || id.as_i64().is_some_and(|n| n >= 0);
    if !valid_id {
        return None;
    }
    let cmd = map.get("cmd").and_then(Value::as_str).unwrap_or("").to_string();
    Some(Request { id, cmd, args: map })
}

pub fn str_arg<'a>(args: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str)
}

pub fn i64_arg(args: &Map<String, Value>, key: &str) -> Option<i64> {
    let v = args.get(key)?;
    v.as_i64().or_else(|| {
        let f = v.as_f64()?;
        if f.is_finite() && f.fract() == 0.0 && f >= i64::MIN as f64 && f <= i64::MAX as f64 {
            Some(f as i64)
        } else {
            None
        }
    })
}

pub fn f64_arg(args: &Map<String, Value>, key: &str) -> Option<f64> {
    args.get(key)?.as_f64().filter(|v| v.is_finite())
}

pub fn bool_arg(args: &Map<String, Value>, key: &str) -> Option<bool> {
    args.get(key)?.as_bool()
}
