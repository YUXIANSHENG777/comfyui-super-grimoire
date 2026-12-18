//! 文件响应辅助：流式发送、ETag / Last-Modified / 304 条件缓存、单段 Range

use std::fs::Metadata;
use std::io::SeekFrom;
use std::path::Path;
use std::time::UNIX_EPOCH;

use axum::body::Body;
use axum::http::header::{
    ACCEPT_RANGES, CACHE_CONTROL, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, ETAG,
    LAST_MODIFIED, PRAGMA,
};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

const STREAM_BUF: usize = 64 * 1024;

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

fn etag_matches(inm: &str, etag: &str) -> bool {
    inm.split(',').any(|part| {
        let p = part.trim().trim_start_matches("W/");
        p == "*" || p == etag
    })
}

#[derive(Clone, Copy)]
enum RangeParse {
    Ignore,
    Unsatisfiable,
    /// 闭区间 [start, end]
    Partial(u64, u64),
}

fn parse_range(header: &str, len: u64) -> RangeParse {
    let Some(spec) = header.trim().strip_prefix("bytes=") else {
        return RangeParse::Ignore;
    };
    let parts: Vec<&str> = spec
        .split(',')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if parts.len() != 1 {
        return RangeParse::Ignore;
    }
    let Some((start_s, end_s)) = parts[0].split_once('-') else {
        return RangeParse::Ignore;
    };
    if len == 0 {
        return RangeParse::Unsatisfiable;
    }
    if start_s.is_empty() {
        let Ok(suffix) = end_s.parse::<u64>() else {
            return RangeParse::Ignore;
        };
        if suffix == 0 {
            return RangeParse::Unsatisfiable;
        }
        let start = len.saturating_sub(suffix);
        return RangeParse::Partial(start, len - 1);
    }
    let Ok(start) = start_s.parse::<u64>() else {
        return RangeParse::Ignore;
    };
    if start >= len {
        return RangeParse::Unsatisfiable;
    }
    let end = if end_s.is_empty() {
        len - 1
    } else {
        match end_s.parse::<u64>() {
            Ok(e) => e.min(len - 1),
            Err(_) => return RangeParse::Ignore,
        }
    };
    if end < start {
        return RangeParse::Unsatisfiable;
    }
    RangeParse::Partial(start, end)
}

/// 对已确认存在的文件生成响应（流式读取，不整文件载入内存）
pub async fn serve_existing(
    req_headers: &HeaderMap,
    path: &Path,
    meta: &Metadata,
    content_type: &str,
    no_store: bool,
) -> Response {
    let len = meta.len();
    let modified = meta.modified().unwrap_or(UNIX_EPOCH);
    let dur = modified.duration_since(UNIX_EPOCH).unwrap_or_default();
    let etag = format!("\"{:x}-{:x}-{:x}\"", len, dur.as_secs(), dur.subsec_nanos());
    let last_modified = httpdate::fmt_http_date(modified);

    let cache_control = if no_store {
        "no-store, no-cache, must-revalidate, max-age=0"
    } else {
        "no-cache"
    };

    let not_modified = if let Some(inm) = header_str(req_headers, "if-none-match") {
        etag_matches(inm, &etag)
    } else if let Some(ims) = header_str(req_headers, "if-modified-since") {
        httpdate::parse_http_date(ims)
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| dur.as_secs() <= d.as_secs())
            .unwrap_or(false)
    } else {
        false
    };

    if not_modified {
        let mut resp = StatusCode::NOT_MODIFIED.into_response();
        let h = resp.headers_mut();
        if let Ok(v) = HeaderValue::from_str(&etag) {
            h.insert(ETAG, v);
        }
        if let Ok(v) = HeaderValue::from_str(&last_modified) {
            h.insert(LAST_MODIFIED, v);
        }
        h.insert(CACHE_CONTROL, HeaderValue::from_static(cache_control));
        if no_store {
            h.insert(PRAGMA, HeaderValue::from_static("no-cache"));
        }
        return resp;
    }

    let range_result = match header_str(req_headers, "range") {
        Some(r) => parse_range(r, len),
        None => RangeParse::Ignore,
    };

    let (status, start, count) = match range_result {
        RangeParse::Partial(s, e) => (StatusCode::PARTIAL_CONTENT, s, e - s + 1),
        RangeParse::Unsatisfiable => {
            let mut resp = StatusCode::RANGE_NOT_SATISFIABLE.into_response();
            if let Ok(v) = HeaderValue::from_str(&format!("bytes */{}", len)) {
                resp.headers_mut().insert(CONTENT_RANGE, v);
            }
            resp.headers_mut()
                .insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
            return resp;
        }
        RangeParse::Ignore => (StatusCode::OK, 0u64, len),
    };

    let mut file = match File::open(path).await {
        Ok(f) => f,
        Err(_) => return (StatusCode::NOT_FOUND, "Not Found").into_response(),
    };
    if start > 0 && file.seek(SeekFrom::Start(start)).await.is_err() {
        return (StatusCode::INTERNAL_SERVER_ERROR, "read failed").into_response();
    }
    let stream = ReaderStream::with_capacity(file.take(count), STREAM_BUF);
    let body = Body::from_stream(stream);

    let mut builder = Response::builder()
        .status(status)
        .header(CONTENT_TYPE, content_type)
        .header(CONTENT_LENGTH, count.to_string())
        .header(ACCEPT_RANGES, "bytes")
        .header(ETAG, etag.as_str())
        .header(LAST_MODIFIED, last_modified.as_str())
        .header(CACHE_CONTROL, cache_control);
    if no_store {
        builder = builder.header(PRAGMA, "no-cache");
    }
    if let RangeParse::Partial(s, e) = range_result {
        builder = builder.header(CONTENT_RANGE, format!("bytes {}-{}/{}", s, e, len));
    }
    builder.body(body).unwrap_or_else(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, "build failed").into_response()
    })
}
