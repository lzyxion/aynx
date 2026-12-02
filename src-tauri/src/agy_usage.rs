//! Antigravity(`agy`) 요금제 한도 % — 공식 CLI 읽기 전용 print 명령(`agy -p "/usage" --output-format json`)으로만 받는다.
//!
//! - 자격증명 · OAuth 토큰 파일은 읽지 않고, 문서화되지 않은 내부 엔드포인트도 부르지 않는다.
//! - print 모드의 `/usage` 는 에이전트 턴을 열지 않고 쿼터를 소모하지 않으며 대화 기록을 남기지 않는다(agy 1.1.11+).
//! - `Claude and GPT models`(`3p-*`) 등 타사 모델 그룹은 제외하고 Gemini 모델 한도만 소제목(`group: None`) 없이 표시한다.
//! - 실행에 수 초~수십 초 걸릴 수 있어 일반 조회(`agent_usage_limits`)는 디스크 캐시(`<config_root>/usage/agy-limits.json`)를 즉시
//!   돌려주고, 쿨다운이 지났을 때만 백그라운드 스레드 하나로 갱신한 뒤 완료 이벤트([`UPDATED_EVENT`])를 보낸다.
//! - 사람이 [새로고침]을 눌렀을 때(`force = true`)만 쿨다운을 건너뛰고 완료를 기다린다.

use std::path::{Path, PathBuf};
#[cfg(not(test))]
use std::io::Read;
#[cfg(not(test))]
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(not(test))]
use std::sync::{Condvar, LazyLock, Mutex};
#[cfg(not(test))]
use std::time::{Duration, Instant};

use serde_json::Value;
#[cfg(not(test))]
use tauri::Emitter;

use crate::agent_usage::LimitWindow;
use crate::claude_usage::{read_limits_file, usage_dir, LimitsFile};

#[cfg(not(test))]
pub(crate) const UPDATED_EVENT: &str = "agy-usage-updated";

/// 일반 조회의 백그라운드 갱신 간격(5분) — 1분 주기 상태바 · 턴 종료 갱신에 `agy` 를 매번 띄우지 않는다.
#[cfg(not(test))]
const COOLDOWN_MS: i64 = 5 * 60 * 1000;
/// 실패(미로그인 · 네트워크 오류 등) 뒤 재시도 억제 간격(2분).
#[cfg(not(test))]
const FAIL_BACKOFF_MS: i64 = 2 * 60 * 1000;
/// cold start 를 감안한 명령 상한.
#[cfg(not(test))]
const CMD_TIMEOUT: Duration = Duration::from_secs(45);
#[cfg(not(test))]
const STDOUT_MAX: u64 = 512 * 1024;

#[cfg(not(test))]
#[derive(Default)]
struct RefreshState {
    in_flight: bool,
    last_attempt_ms: Option<i64>,
}

#[cfg(not(test))]
static STATE: LazyLock<(Mutex<RefreshState>, Condvar)> = LazyLock::new(|| (Mutex::new(RefreshState::default()), Condvar::new()));
static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

pub(crate) fn limits_path() -> Option<PathBuf> {
    Some(usage_dir()?.join("agy-limits.json"))
}

fn contains_gemini(s: &str) -> bool {
    s.to_ascii_lowercase().contains("gemini")
}

/// Antigravity `/usage` 의 Gemini 모델 한도만 남긴다(Claude · GPT 등 타사 모델 그룹 제외).
fn is_gemini_window(group: Option<&str>, kind: Option<&str>) -> bool {
    group.is_some_and(contains_gemini) || kind.is_some_and(contains_gemini)
}

/// 이전 판 캐시(`group` 이 실린 `agy-limits.json`)도 즉시 Gemini 전용 · 소제목 없음 모양으로 정규화한다.
fn normalize_cached(mut snap: LimitsFile) -> Option<LimitsFile> {
    if snap.windows.iter().any(|w| w.group.is_some()) {
        snap.windows
            .retain(|w| is_gemini_window(w.group.as_deref(), w.kind.as_deref()));
        for w in &mut snap.windows {
            w.group = None;
        }
        snap.windows
            .sort_by_key(|w| w.window_minutes.unwrap_or(u64::MAX));
    }
    (!snap.windows.is_empty()).then_some(snap)
}

pub(crate) fn read_cached() -> Option<LimitsFile> {
    normalize_cached(read_limits_file(&limits_path()?)?)
}

#[cfg(not(test))]
fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("tmp-{}-{seq}", std::process::id()));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

fn save_limits(path: &Path, snap: &LimitsFile) -> std::io::Result<()> {
    let bytes = serde_json::to_vec(snap).map_err(std::io::Error::other)?;
    write_atomic(path, &bytes)
}

/// `"5h"` · `"weekly"` · `"daily"` · `"<N>h"` · `"<N>d"` · `"<N>m"` → 분.
fn window_minutes(raw: Option<&str>) -> Option<u64> {
    let s = raw?.trim().to_ascii_lowercase();
    match s.as_str() {
        "weekly" => return Some(7 * 24 * 60),
        "daily" => return Some(24 * 60),
        _ => {}
    }
    if let Some(n) = s.strip_suffix('h').and_then(|x| x.parse::<u64>().ok()) {
        return (n > 0).then(|| n.saturating_mul(60));
    }
    if let Some(n) = s.strip_suffix('d').and_then(|x| x.parse::<u64>().ok()) {
        return (n > 0).then(|| n.saturating_mul(24 * 60));
    }
    if let Some(n) = s.strip_suffix('m').and_then(|x| x.parse::<u64>().ok()) {
        return (n > 0).then_some(n);
    }
    None
}

/// RFC 3339 → epoch 초. `1970-01-01T00:00:00Z`(미시작 창 = 0 이하)은 `None`.
fn parse_reset_time(raw: Option<&str>) -> Option<i64> {
    let ts = chrono::DateTime::parse_from_rfc3339(raw?).ok()?.timestamp();
    (ts > 0).then_some(ts)
}

fn parse_json_payload(bytes: &[u8]) -> Option<Value> {
    if let Ok(v) = serde_json::from_slice::<Value>(bytes) {
        return Some(v);
    }
    // 앞줄에 진단 글이 섞여 나와도 마지막 JSON 한 줄은 읽는다
    let text = std::str::from_utf8(bytes).ok()?;
    text.lines()
        .rev()
        .map(str::trim)
        .filter(|l| l.starts_with('{'))
        .find_map(|l| serde_json::from_str::<Value>(l).ok())
}

/// `agy -p "/usage" --output-format json` 출력 → Gemini 모델 한도만 추려 짧은 창 먼저 정렬한다(소제목 없이 표시).
pub(crate) fn parse_usage_json(bytes: &[u8]) -> Option<Vec<LimitWindow>> {
    let v = parse_json_payload(bytes)?;
    if v.get("status").and_then(Value::as_str).is_some_and(|s| !s.eq_ignore_ascii_case("SUCCESS")) {
        return None;
    }
    let groups = v["command"]["data"]["groups"].as_array()?;
    let mut out = Vec::new();
    for g in groups {
        let group = g["name"].as_str().map(str::trim).filter(|s| !s.is_empty());
        let Some(buckets) = g["buckets"].as_array() else {
            continue;
        };
        let group_rows = buckets.iter().filter_map(|b| {
            let kind = b["id"]
                .as_str()
                .or_else(|| b["window"].as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned);
            if !is_gemini_window(group, kind.as_deref()) {
                return None;
            }
            let rem = b["remaining_fraction"].as_f64().filter(|f| f.is_finite())?;
            let used_percent = ((1.0 - rem) * 100.0).clamp(0.0, 100.0);
            Some(LimitWindow {
                window_minutes: window_minutes(b["window"].as_str()),
                kind,
                used_percent,
                resets_at: parse_reset_time(b["reset_time"].as_str()),
                group: None,
            })
        });
        out.extend(group_rows);
    }
    out.sort_by_key(|w| w.window_minutes.unwrap_or(u64::MAX));
    (!out.is_empty()).then_some(out)
}

#[cfg(not(test))]
fn run_agy_usage(exe: &Path) -> Option<LimitsFile> {
    let mut cmd = Command::new(exe);
    cmd.args(["-p", "/usage", "--output-format", "json"]);
    cmd.env_clear().envs(crate::orchestration::turn::headless_env(std::env::vars(), &[]));
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.by_ref().take(STDOUT_MAX).read_to_end(&mut buf);
        buf
    });
    let deadline = Instant::now() + CMD_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Some(st),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => break None,
        }
    };
    let bytes = reader.join().unwrap_or_default();
    if !status.is_some_and(|s| s.success()) {
        return None;
    }
    let windows = parse_usage_json(&bytes)?;
    let snap = LimitsFile { windows, measured_at: now_ms() };
    if let Some(p) = limits_path() {
        let _ = save_limits(&p, &snap);
    }
    Some(snap)
}

#[cfg(test)]
pub(crate) fn maybe_refresh_async(_app: Option<tauri::AppHandle>) {}

/// 캐시가 쿨다운 밖이면 백그라운드 스레드 하나로 갱신한다 — 호출 스레드를 막지 않는다.
#[cfg(not(test))]
pub(crate) fn maybe_refresh_async(app: Option<tauri::AppHandle>) {
    let Some(exe) = crate::agy_cli::find() else {
        return;
    };
    let now = now_ms();
    if read_cached().is_some_and(|c| now - c.measured_at < COOLDOWN_MS) {
        return;
    }
    let (lock, cvar) = &*STATE;
    {
        let mut st = lock.lock().unwrap_or_else(|e| e.into_inner());
        if st.in_flight || st.last_attempt_ms.is_some_and(|t| now - t < FAIL_BACKOFF_MS) {
            return;
        }
        st.in_flight = true;
        st.last_attempt_ms = Some(now);
    }
    let spawned = std::thread::Builder::new().name("aynx-agy-usage".into()).spawn(move || {
        let updated = run_agy_usage(&exe).is_some();
        {
            let mut st = lock.lock().unwrap_or_else(|e| e.into_inner());
            st.in_flight = false;
            cvar.notify_all();
        }
        if updated {
            if let Some(app) = app {
                let _ = app.emit(UPDATED_EVENT, ());
            }
        }
    });
    if spawned.is_err() {
        let mut st = lock.lock().unwrap_or_else(|e| e.into_inner());
        st.in_flight = false;
        cvar.notify_all();
    }
}

#[cfg(test)]
pub(crate) fn refresh_now() -> Option<LimitsFile> {
    read_cached()
}

/// 수동 [새로고침] — 쿨다운을 건너뛰고 완료를 기다린다(이미 도는 조회가 있으면 그 완료만 기다린다).
#[cfg(not(test))]
pub(crate) fn refresh_now() -> Option<LimitsFile> {
    let Some(exe) = crate::agy_cli::find() else {
        return read_cached();
    };
    let (lock, cvar) = &*STATE;
    {
        let mut st = lock.lock().unwrap_or_else(|e| e.into_inner());
        if st.in_flight {
            let _ = cvar.wait_timeout_while(st, CMD_TIMEOUT, |s| s.in_flight);
            return read_cached();
        }
        st.in_flight = true;
        st.last_attempt_ms = Some(now_ms());
    }
    let got = run_agy_usage(&exe);
    {
        let mut st = lock.lock().unwrap_or_else(|e| e.into_inner());
        st.in_flight = false;
        cvar.notify_all();
    }
    got.or_else(read_cached)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `agy -p "/usage" --output-format json` 1.5.21 실측 모양.
    const SAMPLE: &str = r#"{"conversation_id":"","status":"SUCCESS","response":"...","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[{"id":"gemini-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.969,"reset_time":"2026-12-08T11:10:57Z"},{"id":"gemini-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":0.942,"reset_time":"2026-12-02T09:57:51Z"}]},{"name":"Claude and GPT models","buckets":[{"id":"3p-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":1,"reset_time":"1970-01-01T00:00:00Z"},{"id":"3p-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":1,"reset_time":"1970-01-01T00:00:00Z"}]}]}}}"#;

    #[test]
    fn keeps_only_gemini_windows_sorted_without_group_header() {
        let ws = parse_usage_json(SAMPLE.as_bytes()).expect("parse");
        assert_eq!(ws.len(), 2);
        // Gemini Models 만 남고 Claude and GPT models(3p-*) 는 제외, 소제목(group) 없음, 5h → weekly 순
        assert_eq!(ws[0].group, None);
        assert_eq!(ws[0].kind.as_deref(), Some("gemini-5h"));
        assert_eq!(ws[0].window_minutes, Some(300));
        assert!((ws[0].used_percent - 5.8).abs() < 0.01);
        assert!(ws[0].resets_at.is_some());

        assert_eq!(ws[1].group, None);
        assert_eq!(ws[1].kind.as_deref(), Some("gemini-weekly"));
        assert_eq!(ws[1].window_minutes, Some(10080));
        assert!((ws[1].used_percent - 3.1).abs() < 0.01);
        assert!(ws[1].resets_at.is_some());
    }

    #[test]
    fn ignores_third_party_only_groups() {
        let only_3p = br#"{"status":"SUCCESS","command":{"data":{"groups":[{"name":"Claude and GPT models","buckets":[{"id":"3p-5h","window":"5h","remaining_fraction":0.5,"reset_time":"1970-01-01T00:00:00Z"}]}]}}}"#;
        assert!(parse_usage_json(only_3p).is_none());
    }

    #[test]
    fn tolerates_leading_diagnostic_lines_and_rejects_errors() {
        let with_warn = format!("WARN something\n{SAMPLE}\n");
        assert_eq!(parse_usage_json(with_warn.as_bytes()).unwrap().len(), 2);
        assert!(parse_usage_json(br#"{"status":"ERROR","command":{"data":{"groups":[]}}}"#).is_none());
        assert!(parse_usage_json(br#"{"status":"SUCCESS","command":{"data":{"groups":[]}}}"#).is_none());
        assert!(parse_usage_json(b"not json").is_none());
    }

    #[test]
    fn parses_window_units_and_clamps_percent() {
        assert_eq!(window_minutes(Some("5h")), Some(300));
        assert_eq!(window_minutes(Some("weekly")), Some(10080));
        assert_eq!(window_minutes(Some("daily")), Some(1440));
        assert_eq!(window_minutes(Some("30m")), Some(30));
        assert_eq!(window_minutes(Some("2d")), Some(2880));
        assert_eq!(window_minutes(Some("0h")), None);
        assert_eq!(window_minutes(Some("unknown")), None);

        let clamp = br#"{"status":"SUCCESS","command":{"data":{"groups":[{"name":"Gemini Models","buckets":[{"id":"a","window":"5h","remaining_fraction":-0.2},{"id":"b","window":"weekly","remaining_fraction":1.5}]}]}}}"#;
        let ws = parse_usage_json(clamp).unwrap();
        assert_eq!(ws.len(), 2);
        assert_eq!(ws[0].group, None);
        assert_eq!(ws[0].used_percent, 100.0);
        assert_eq!(ws[1].used_percent, 0.0);
    }

    #[test]
    fn normalizes_legacy_cached_limits_and_preserves_new_cache() {
        let legacy = LimitsFile {
            windows: vec![
                LimitWindow {
                    window_minutes: Some(10080),
                    kind: Some("gemini-weekly".into()),
                    used_percent: 3.1,
                    resets_at: Some(1_700_000_000),
                    group: Some("Gemini Models".into()),
                },
                LimitWindow {
                    window_minutes: Some(300),
                    kind: Some("gemini-5h".into()),
                    used_percent: 5.8,
                    resets_at: Some(1_700_000_000),
                    group: Some("Gemini Models".into()),
                },
                LimitWindow {
                    window_minutes: Some(300),
                    kind: Some("3p-5h".into()),
                    used_percent: 0.0,
                    resets_at: None,
                    group: Some("Claude and GPT models".into()),
                },
            ],
            measured_at: 1_700_000_000_000,
        };
        let norm = normalize_cached(legacy).expect("normalized");
        assert_eq!(norm.windows.len(), 2);
        assert_eq!(norm.windows[0].kind.as_deref(), Some("gemini-5h"));
        assert_eq!(norm.windows[0].group, None);
        assert_eq!(norm.windows[1].kind.as_deref(), Some("gemini-weekly"));
        assert_eq!(norm.windows[1].group, None);

        // 이미 정규화된 캐시(group: None)는 버킷 id 에 "gemini" 가 없어도 그대로 유지한다
        let already = LimitsFile {
            windows: vec![LimitWindow {
                window_minutes: Some(300),
                kind: Some("5h".into()),
                used_percent: 10.0,
                resets_at: None,
                group: None,
            }],
            measured_at: 1_700_000_000_000,
        };
        assert_eq!(normalize_cached(already.clone()), Some(already));
    }

    #[test]
    fn saves_and_reads_cached_limits_file_atomically() {
        let dir = std::env::temp_dir().join(format!("aynx-agy-usage-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("agy-limits.json");
        let snap = LimitsFile {
            windows: parse_usage_json(SAMPLE.as_bytes()).unwrap(),
            measured_at: 1_700_000_000_000,
        };
        save_limits(&path, &snap).unwrap();
        let read = read_limits_file(&path).unwrap();
        assert_eq!(read, snap);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
