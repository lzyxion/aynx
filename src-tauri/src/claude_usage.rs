//! Claude Code 요금제 한도(5시간 · 7일 %)의 mod 통로 — 타일의 claude 가 턴마다 공식 mod 의 `session.measure` 로 적는다
//! (docs/log/2026-09-26-agent-usage.md). AI 를 돌리지 않아도 오는 `claude -p "/usage"` 통로 · 모델별 줄은 `usage_refresh.rs` 다.
//! 문서화되지 않은 OAuth 사용량 엔드포인트는 부르지 않고 다른 앱의 자격증명 파일도 읽지 않는다.
//! 한도 파일은 도우미 `aynx claude-usage` 가 적는다 — mod 의 `$.fs.write` 는 원자적이지 않아 쓰지 않는다.
//! 설정 `[ai] claude_statusline` 은 이름이 옛것 그대로다.
//!
//! ## 옛 판의 흔적 — `aynx statusline`
//!
//! 업데이트 뒤에도 옛 셸 · claude 가 `aynx statusline` 을 계속 부른다 — 이 갈래가 없으면 Tauri 가 떠 버린다(둘째 실행 = 첫 창 포커스).
//!
//! ## 한계
//!
//! - Claude Code 2.1.287 미만 · `--safe-mode` · `--bare` · `disableAllHooks` · 조직의 `disableSideloadFlags` · `allowManagedModsOnly`
//!   면 mod 가 실리지 않는다 — 그때는 `/usage` 통로의 값만 선다(상태줄 대비책은 두지 않는다).
//! - 사용자 `~/.claude/settings.json` 의 `env` 가 `CLAUDE_CODE_PLUGIN_DIRS` 를 정하면 그것이 우리 값을 덮을 수 있다.
//! - 원격(SSH) claude 는 받지 않는다.

use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::agent_usage::LimitWindow;

const REWRITE_AFTER_MS: i64 = 60_000;
const STDIN_MAX: u64 = 4 * 1024 * 1024;
/// mod(플러그인) 이름 — 폴더 이름이자 Claude `/plugin` 에 보이는 이름.
const MOD_NAME: &str = "aynx-usage";
/// Claude Code 가 읽는 mod 폴더 목록 변수(`--plugin-dir` 와 같은 뜻 — OS 의 경로 구분자로 잇는다).
pub(crate) const PLUGIN_DIRS_ENV: &str = "CLAUDE_CODE_PLUGIN_DIRS";

const MOD_FILES: [(&str, &str); 3] = [
    (".claude-plugin/plugin.json", include_str!("claude_usage/mod/plugin.json")),
    ("hooks/hooks.json", include_str!("claude_usage/mod/hooks.json")),
    ("hooks/register.js", include_str!("claude_usage/mod/register.js")),
];

// ---------------------------------------------------------------------------
// 파일 자리
// ---------------------------------------------------------------------------

pub(crate) fn usage_dir() -> Option<PathBuf> {
    Some(crate::instance::config_root()?.join("usage"))
}

pub(crate) fn limits_path() -> Option<PathBuf> {
    Some(usage_dir()?.join("claude-limits.json"))
}

fn mod_dir() -> Option<PathBuf> {
    Some(crate::instance::config_root()?.join("claude-mod").join(MOD_NAME))
}

pub(crate) fn claude_home() -> Option<PathBuf> {
    match std::env::var_os("CLAUDE_CONFIG_DIR").filter(|v| !v.is_empty()) {
        Some(d) => Some(PathBuf::from(d)),
        None => Some(dirs::home_dir()?.join(".claude")),
    }
}

/// 한도 파일 — 숫자만.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LimitsFile {
    pub windows: Vec<LimitWindow>,
    /// 잰 시각(epoch ms).
    pub measured_at: i64,
}

pub(crate) fn read_limits_file(path: &Path) -> Option<LimitsFile> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension(format!("tmp-{}", std::process::id()));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

fn write_if_changed(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if std::fs::read(path).is_ok_and(|old| old == bytes) {
        return Ok(());
    }
    write_atomic(path, bytes)
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// 요금제 창 — (kind, 분). `spend_limit`(게이트웨이의 지출 한도)은 요금제 한도가 아니라 싣지 않는다.
const PLAN_WINDOWS: [(&str, u64); 2] = [("five_hour", 300), ("seven_day", 10080)];

fn needs_write(old: Option<&LimitsFile>, windows: &[LimitWindow], now: i64) -> bool {
    match old {
        None => true,
        Some(o) => o.windows != windows || now - o.measured_at >= REWRITE_AFTER_MS,
    }
}

fn record(path: &Path, windows: Vec<LimitWindow>, now: i64) -> std::io::Result<()> {
    if !needs_write(read_limits_file(path).as_ref(), &windows, now) {
        return Ok(());
    }
    let bytes = serde_json::to_vec(&LimitsFile {
        windows,
        measured_at: now,
    })
    .map_err(std::io::Error::other)?;
    write_atomic(path, &bytes)
}

fn read_stdin() -> Vec<u8> {
    let mut input = Vec::new();
    let _ = std::io::stdin().take(STDIN_MAX).read_to_end(&mut input);
    input
}

fn record_now(windows: Vec<LimitWindow>) {
    if windows.is_empty() {
        return;
    }
    if let Some(p) = limits_path() {
        let _ = record(&p, windows, now_ms());
    }
}

// ---------------------------------------------------------------------------
// 도우미 — `aynx claude-usage`
// ---------------------------------------------------------------------------

/// mod 의 `[{ kind, percentUsed, resetsAt(ISO 8601) }]` → 요금제 창 둘만, 그 순서로.
fn from_mod(v: &Value) -> Vec<LimitWindow> {
    let items = v.as_array().map(Vec::as_slice).unwrap_or_default();
    PLAN_WINDOWS
        .into_iter()
        .filter_map(|(kind, minutes)| {
            let w = items.iter().find(|w| w["kind"].as_str() == Some(kind))?;
            Some(LimitWindow {
                window_minutes: Some(minutes),
                kind: Some(kind.to_owned()),
                used_percent: w["percentUsed"].as_f64()?.clamp(0.0, 1000.0),
                resets_at: w["resetsAt"]
                    .as_str()
                    .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                    .map(|t| t.timestamp()),
                group: None,
            })
        })
        .collect()
}

/// 늘 0 — mod 를 깨뜨리지 않는다.
pub fn helper_main() -> i32 {
    let parsed: Option<Value> = serde_json::from_slice(&read_stdin()).ok();
    record_now(parsed.as_ref().map(from_mod).unwrap_or_default());
    0
}

// ---------------------------------------------------------------------------
// 옛 판의 흔적 — `aynx statusline`
// ---------------------------------------------------------------------------

const LEGACY_SETTINGS_PATH_ARG: &str = "--settings-path";

/// 옛 상태줄 입력 — `resets_at` 은 epoch 초.
fn from_statusline(v: &Value) -> Vec<LimitWindow> {
    PLAN_WINDOWS
        .into_iter()
        .filter_map(|(kind, minutes)| {
            let w = &v["rate_limits"][kind];
            Some(LimitWindow {
                window_minutes: Some(minutes),
                kind: Some(kind.to_owned()),
                used_percent: w["used_percentage"].as_f64()?.clamp(0.0, 1000.0),
                resets_at: w["resets_at"].as_f64().map(|s| s as i64),
                group: None,
            })
        })
        .collect()
}

fn default_line(v: Option<&Value>, windows: &[LimitWindow]) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(m) = v
        .and_then(|v| v["model"]["display_name"].as_str())
        .map(str::trim)
        .filter(|m| !m.is_empty())
    {
        parts.push(m.chars().take(40).collect());
    }
    for w in windows {
        let label = if w.window_minutes == Some(300) { "5h" } else { "7d" };
        parts.push(format!("{label} {}%", w.used_percent.round() as i64));
    }
    parts.join(" · ")
}

pub fn legacy_statusline_main() -> i32 {
    if std::env::args().nth(2).as_deref() == Some(LEGACY_SETTINGS_PATH_ARG) {
        return 0; // 빈 답 — 옛 감싸개는 그냥 claude 를 띄운다
    }
    let parsed: Option<Value> = serde_json::from_slice(&read_stdin()).ok();
    let windows = parsed.as_ref().map(from_statusline).unwrap_or_default();
    record_now(windows.clone());
    let mut so = std::io::stdout().lock();
    let _ = writeln!(so, "{}", default_line(parsed.as_ref(), &windows));
    let _ = so.flush();
    0
}

// ---------------------------------------------------------------------------
// 타일 환경 — mod 폴더 · 도우미 경로
// ---------------------------------------------------------------------------

fn write_mod_files(dir: &Path) -> std::io::Result<()> {
    for (rel, text) in MOD_FILES {
        write_if_changed(&dir.join(rel), text.as_bytes())?;
    }
    Ok(())
}

fn ensure_mod_dir() -> Option<PathBuf> {
    let dir = mod_dir()?;
    write_mod_files(&dir).ok()?;
    Some(dir)
}

/// 우리 폴더는 기존 값 **뒤에** 잇는다(사용자의 mod 가 먼저 돈다). 같은 이름의 다른 폴더(다른 인스턴스의 사본)는 빼서
/// mod 가 둘 실리지 않게 한다.
fn tile_env_values(
    enabled: bool,
    shell_id: &str,
    exe: &Path,
    mod_dir: &Path,
    existing: Option<OsString>,
) -> Vec<(String, String)> {
    if !enabled || shell_id.starts_with("wsl:") {
        return Vec::new();
    }
    let mut dirs: Vec<PathBuf> = existing
        .as_deref()
        .map(|v| {
            std::env::split_paths(v)
                .filter(|p| !p.as_os_str().is_empty() && p.file_name() != Some(MOD_NAME.as_ref()))
                .collect()
        })
        .unwrap_or_default();
    dirs.push(mod_dir.to_path_buf());
    let Ok(joined) = std::env::join_paths(dirs) else {
        return Vec::new();
    };
    vec![
        (PLUGIN_DIRS_ENV.to_owned(), joined.to_string_lossy().into_owned()),
        (
            crate::tile_env::USAGE_HELPER_ENV.to_owned(),
            exe.to_string_lossy().into_owned(),
        ),
    ]
}

/// 설정을 읽고 mod 파일을 적으므로 블로킹 문맥에서만. 도우미는 부른 프로세스의 exe 다 — GUI(터미널 타일)든 세션 서버(채팅 타일 —
/// 개발 빌드는 그림자 사본)든 같은 바이너리라 `claude-usage` 갈래가 있다.
pub(crate) fn tile_env(shell_id: &str) -> Vec<(String, String)> {
    let enabled = crate::settings::claude_statusline();
    if !enabled {
        return Vec::new();
    }
    let (Ok(exe), Some(dir)) = (std::env::current_exe(), ensure_mod_dir()) else {
        return Vec::new();
    };
    // 앱이 Claude Code 세션 안에서 떴으면(`CLAUDECODE`) 물려받은 값은 그 부모 세션의 mod 폴더다 — 잇지 않는다.
    let existing = std::env::var_os("CLAUDECODE").is_none().then(|| std::env::var_os(PLUGIN_DIRS_ENV)).flatten();
    tile_env_values(enabled, shell_id, &exe, &dir, existing)
}

#[cfg(test)]
mod tests;
