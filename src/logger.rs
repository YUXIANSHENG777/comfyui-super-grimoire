//! 轻量运行日志：写入 user_data/logs/app.log，按大小滚动（单文件 2MB，保留 4 份历史）

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_BACKUPS: usize = 4; // app.log + app.log.1 .. app.log.4

struct Logger {
    dir: PathBuf,
}

static LOGGER: OnceLock<Logger> = OnceLock::new();

pub fn init(dir: PathBuf) -> std::io::Result<()> {
    fs::create_dir_all(&dir)?;
    let _ = LOGGER.set(Logger { dir });
    Ok(())
}

pub fn info(msg: &str) {
    write_line("INFO", msg);
}

pub fn warn(msg: &str) {
    write_line("WARN", msg);
}

pub fn error(msg: &str) {
    write_line("ERROR", msg);
}

fn write_line(level: &str, msg: &str) {
    let Some(logger) = LOGGER.get() else {
        return;
    };
    let _ = logger.write(level, msg);
}

impl Logger {
    fn log_path(&self) -> PathBuf {
        self.dir.join("app.log")
    }

    fn write(&self, level: &str, msg: &str) -> std::io::Result<()> {
        let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
        let line = format!("[{}] [{}] {}\n", ts, level, msg);
        let path = self.log_path();
        let cur_len = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        if cur_len > 0 && cur_len + line.len() as u64 > MAX_BYTES {
            self.rotate();
        }
        let mut f = OpenOptions::new().create(true).append(true).open(&path)?;
        f.write_all(line.as_bytes())?;
        Ok(())
    }

    fn rotate(&self) {
        // app.log.3 -> .4 ... app.log.1 -> .2，最后 app.log -> .1
        for i in (1..MAX_BACKUPS).rev() {
            let from = self.dir.join(format!("app.log.{}", i));
            let to = self.dir.join(format!("app.log.{}", i + 1));
            if from.exists() {
                let _ = fs::remove_file(&to);
                let _ = fs::rename(&from, &to);
            }
        }
        let cur = self.log_path();
        if cur.exists() {
            let to = self.dir.join("app.log.1");
            let _ = fs::remove_file(&to);
            let _ = fs::rename(&cur, &to);
        }
    }
}

pub fn log_dir() -> Option<PathBuf> {
    LOGGER.get().map(|l| l.dir.clone())
}

fn all_log_paths(dir: &Path) -> Vec<PathBuf> {
    // 从旧到新
    let mut v: Vec<PathBuf> = (1..=MAX_BACKUPS)
        .rev()
        .map(|i| dir.join(format!("app.log.{}", i)))
        .collect();
    v.push(dir.join("app.log"));
    v
}

/// 读取最近 limit 行日志（跨滚动文件，按时间从旧到新）
pub fn read_tail(limit: usize) -> Vec<String> {
    let Some(logger) = LOGGER.get() else {
        return Vec::new();
    };
    let limit = limit.max(1);
    let mut all: Vec<String> = Vec::new();
    for p in all_log_paths(&logger.dir) {
        if let Ok(text) = fs::read_to_string(&p) {
            for line in text.lines() {
                all.push(line.to_string());
            }
        }
    }
    if all.len() > limit {
        all.split_off(all.len() - limit)
    } else {
        all
    }
}

pub struct LogFileInfo {
    pub name: String,
    pub size: u64,
    pub modified: Option<String>,
}

pub fn list_files() -> Vec<LogFileInfo> {
    let Some(logger) = LOGGER.get() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for name in ["app.log", "app.log.1", "app.log.2", "app.log.3", "app.log.4"] {
        let p = logger.dir.join(name);
        if let Ok(m) = fs::metadata(&p) {
            let modified = m.modified().ok().map(|t| {
                let dt: chrono::DateTime<chrono::Local> = t.into();
                dt.format("%Y-%m-%d %H:%M:%S").to_string()
            });
            out.push(LogFileInfo {
                name: name.to_string(),
                size: m.len(),
                modified,
            });
        }
    }
    out
}

/// 清空全部日志文件
pub fn clear() {
    let Some(logger) = LOGGER.get() else {
        return;
    };
    for p in all_log_paths(&logger.dir) {
        let _ = fs::remove_file(p);
    }
}

macro_rules! log_info {
    ($($arg:tt)*) => {
        crate::logger::info(&format!($($arg)*))
    };
}

macro_rules! log_warn {
    ($($arg:tt)*) => {
        crate::logger::warn(&format!($($arg)*))
    };
}

macro_rules! log_error {
    ($($arg:tt)*) => {
        crate::logger::error(&format!($($arg)*))
    };
}
