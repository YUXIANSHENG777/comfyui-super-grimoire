//! 通用工具：JSON 原子读写、URL 编码、时间、MD5、随机数、文件复制等

use std::fs;
use std::io::Write;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

/// 读取 JSON 文件；文件不存在或解析失败返回 None
pub fn read_json(path: &Path) -> Option<Value> {
    let text = fs::read_to_string(path).ok()?;
    let text = text.trim_start_matches('\u{feff}');
    serde_json::from_str(text).ok()
}

/// 读取 JSON 文件；失败时返回默认值
pub fn read_json_or(path: &Path, default: Value) -> Value {
    read_json(path).unwrap_or(default)
}

/// 原子写入 JSON：先写 .tmp 再 rename（失败时写运行日志）
pub fn write_json(path: &Path, data: &Value) -> std::io::Result<()> {
    let res = write_json_impl(path, data);
    if let Err(e) = &res {
        log_error!("写入 JSON 失败 {}: {}", path.display(), e);
    }
    res
}

fn write_json_impl(path: &Path, data: &Value) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = format!("{}.tmp", path.to_string_lossy());
    let text = serde_json::to_string_pretty(data).unwrap_or_else(|_| "{}".to_string());
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.flush()?;
    }
    fs::rename(&tmp, path)?;
    Ok(())
}

/// 解析请求体 JSON；空 body 或非法 JSON 返回 null
pub fn parse_body(bytes: &[u8]) -> Value {
    if bytes.is_empty() {
        return Value::Null;
    }
    serde_json::from_slice(bytes).unwrap_or(Value::Null)
}

/// 严格解析 JSON 请求体：空 body / 非法 JSON 返回 None（供写盘类接口使用，避免把坏数据写入文件）
pub fn parse_body_strict(bytes: &[u8]) -> Option<Value> {
    if bytes.is_empty() {
        return None;
    }
    let text = std::str::from_utf8(bytes).ok()?;
    let text = text.trim_start_matches('\u{feff}').trim();
    if text.is_empty() {
        return None;
    }
    serde_json::from_str(text).ok()
}

/// 取字符串字段（自动 trim），不存在则返回空串
pub fn str_field(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

/// 取字符串字段（不 trim）
pub fn str_raw(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .map(|s| s.to_string())
        .unwrap_or_default()
}

/// 取布尔字段，默认值为 def
#[allow(dead_code)]
pub fn bool_field(v: &Value, key: &str, def: bool) -> bool {
    v.get(key).and_then(|x| x.as_bool()).unwrap_or(def)
}

/// Python 风格 urllib.parse.quote：字母数字与 `_.-~/` 不编码，其余 %XX
pub fn quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.as_bytes() {
        let c = *b as char;
        if c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-' | '~' | '/') {
            out.push(c);
        } else {
            out.push('%');
            out.push_str(&format!("{:02X}", b));
        }
    }
    out
}

/// 从 URL 查询串中解析参数（返回已解码的键值对）
pub fn parse_url_query(url: &str) -> Vec<(String, String)> {
    let full = if url.starts_with("http://") || url.starts_with("https://") {
        url.to_string()
    } else {
        format!("http://local{}", if url.starts_with('/') { url.to_string() } else { format!("/{}", url) })
    };
    match url::Url::parse(&full) {
        Ok(u) => u
            .query_pairs()
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect(),
        Err(_) => Vec::new(),
    }
}

/// 取查询参数值（第一个匹配）
pub fn query_first<'a>(pairs: &'a [(String, String)], key: &str) -> &'a str {
    pairs
        .iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.as_str())
        .unwrap_or("")
}

/// 当前时间 `%Y-%m-%d %H:%M:%S`
pub fn now_datetime() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

/// 当前时间 `%Y%m%d_%H%M%S`
pub fn now_compact() -> String {
    chrono::Local::now().format("%Y%m%d_%H%M%S").to_string()
}

/// 当前 Unix 时间戳（浮点秒，用于 md5 后缀等）
pub fn unix_time_f64() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

/// MD5 十六进制小写
pub fn md5_hex(s: &str) -> String {
    format!("{:x}", md5::compute(s.as_bytes()))
}

/// 缓存键：`meta_` + md5 前 16 位
pub fn meta_cache_key(path: &str) -> String {
    format!("meta_{}", &md5_hex(path)[..16])
}

/// 生成随机 i64（0..=i64::MAX），用于随机种子
pub fn random_i64() -> i64 {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let mut x = nanos ^ ((std::process::id() as u64) << 32) ^ 0x9E3779B97F4A7C15;
    x ^= x >> 30;
    x = x.wrapping_mul(0xBF58476D1CE4E5B9);
    x ^= x >> 27;
    x = x.wrapping_mul(0x94D049BB133111EB);
    x ^= x >> 31;
    (x & 0x7FFF_FFFF_FFFF_FFFF) as i64
}

/// 生成伪 UUID v4 字符串
pub fn pseudo_uuid() -> String {
    let a = random_i64() as u64;
    let b = random_i64() as u64;
    let h = format!("{:016x}{:016x}", a, b);
    format!("{}-{}-4{}-8{}-{}", &h[0..8], &h[8..12], &h[13..16], &h[17..20], &h[20..32])
}

/// 按扩展名猜 MIME
pub fn mime_for(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "html" | "htm" => "text/html; charset=utf-8",
        "js" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "txt" | "md" | "log" => "text/plain; charset=utf-8",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "mp4" => "video/mp4",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

/// 递归复制目录
pub fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let to = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &to)?;
        } else {
            fs::copy(entry.path(), &to)?;
        }
    }
    Ok(())
}

/// 递归删除目录
pub fn remove_dir_all(path: &Path) {
    let _ = fs::remove_dir_all(path);
}

/// 递归收集指定扩展名的文件（大小写不敏感）
pub fn walk_images(dir: &Path, out: &mut Vec<std::path::PathBuf>) {
    if let Ok(rd) = fs::read_dir(dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_dir() {
                walk_images(&p, out);
            } else if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                let e = ext.to_ascii_lowercase();
                if matches!(e.as_str(), "png" | "jpg" | "jpeg" | "webp" | "bmp") {
                    out.push(p);
                }
            }
        }
    }
}
