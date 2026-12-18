//! SQLite 同步数据（对应 `/api/user/sync` 及 `/api/bind/meta` 缓存）

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::State;
use axum::response::Response;
use serde_json::{json, Map, Value};

use crate::resp::{err, ok};
use crate::state::AppState;
use crate::util::parse_body_strict;

/// 从 SQLite 读取所有同步数据为 JSON 对象
pub fn load_sync(st: &AppState) -> Value {
    let mut obj = Map::new();
    if let Ok(conn) = st.db.lock() {
        if let Ok(mut stmt) = conn.prepare("SELECT key, value FROM sync_data") {
            if let Ok(rows) = stmt.query_map([], |row| {
                let k: String = row.get(0)?;
                let v: String = row.get(1)?;
                Ok((k, v))
            }) {
                for r in rows.flatten() {
                    let (k, vs) = r;
                    let v = serde_json::from_str(&vs).unwrap_or(Value::String(vs));
                    obj.insert(k, v);
                }
            }
        }
    }
    Value::Object(obj)
}

/// 写入（合并/删除）同步数据：v 为 null 时删除该键，其余 INSERT OR REPLACE
pub fn save_sync_entries(st: &AppState, data: &Value) {
    let Some(map) = data.as_object() else {
        return;
    };
    if let Ok(conn) = st.db.lock() {
        let mut cur = match conn.prepare("INSERT OR REPLACE INTO sync_data (key, value) VALUES (?1, ?2)") {
            Ok(c) => c,
            Err(_) => return,
        };
        for (k, v) in map {
            if v.is_null() {
                let _ = conn.execute("DELETE FROM sync_data WHERE key = ?1", rusqlite::params![k]);
            } else {
                let s = v.to_string();
                let _ = cur.execute(rusqlite::params![k, s]);
            }
        }
    }
}

/// POST /api/user/sync 的合并逻辑：
/// 对每个 key，若新旧值都是对象则浅合并（新键覆盖旧键），否则直接覆盖
pub fn sync_merge_save(st: &AppState, data: &Value) {
    let Some(data_map) = data.as_object() else {
        return;
    };
    let mut current = load_sync(st);
    let cur_map = match current.as_object_mut() {
        Some(m) => m,
        None => return,
    };
    for (key, val) in data_map {
        let merge = match (val.as_object(), cur_map.get(key).and_then(|v| v.as_object())) {
            (Some(_), Some(_)) => true,
            _ => false,
        };
        if merge {
            if let Some(cur_obj) = cur_map.get_mut(key).and_then(|v| v.as_object_mut()) {
                if let Some(new_obj) = val.as_object() {
                    for (k2, v2) in new_obj {
                        cur_obj.insert(k2.clone(), v2.clone());
                    }
                }
            }
        } else {
            cur_map.insert(key.clone(), val.clone());
        }
    }
    save_sync_entries(st, &current);
}

/// 删除一个缓存键
pub fn delete_sync_key(st: &AppState, key: &str) {
    if let Ok(conn) = st.db.lock() {
        let _ = conn.execute("DELETE FROM sync_data WHERE key = ?1", rusqlite::params![key]);
    }
}

/// 获取缓存键对应值
#[allow(dead_code)]
pub fn get_sync_key(st: &AppState, key: &str) -> Option<Value> {
    let data = load_sync(st);
    data.get(key).cloned()
}

pub async fn api_user_sync_get(State(st): State<Arc<AppState>>) -> Response {
    ok(load_sync(&st))
}

pub async fn api_user_sync_save(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let Some(data) = parse_body_strict(&body) else {
        return err(400, "无效的 JSON");
    };
    if !data.is_object() {
        return err(400, "请求体必须为 JSON 对象");
    }
    sync_merge_save(&st, &data);
    ok(json!({ "ok": true }))
}
