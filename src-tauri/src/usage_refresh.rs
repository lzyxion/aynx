//! 요금제 한도 % 를 공식 CLI 에 직접 묻는 갱신 — AI 를 한 번 돌리지 않아도 [새로고침] · 화면 열기에 최신 값이 오게 한다.
//!
//! - Claude Code: `claude -p "/usage" --output-format stream-json --verbose --safe-mode --no-session-persistence` 의
//!   `usage_report.rate_limits.limits`(Agent SDK `SDKUsageReport` — 실험적). 턴 0 · 비용 0 · 대화 기록 없음 · 훅 · MCP 안 돎.
//!   `--bare` 면 이 칸이 비어 쓸 수 없다. 모델별 줄(`weekly_scoped` — 예: Fable)은 이 경로로만 온다(mod 에는 없다).
//! - Codex: `codex app-server` 의 `account/rateLimits/read`(실험적) — 스레드를 열지 않아 모델 요청이 없다.
//! - agy: `agy -p "/usage" --output-format json`(`agy_usage.rs`).
//! - 셋 다 CLI 가 서버에 묻는다 — 앱은 자격증명 파일을 읽지 않고 문서화되지 않은 엔드포인트도 부르지 않는다.
//! - 캐시(`<config_root>/usage/*.json`)에는 숫자 · 시각 · 서버가 준 모델 이름표만 담는다. stdout 의 나머지는 담지도 로그하지도 않는다.
//! - 일반 조회는 캐시를 즉시 돌려주고 쿨다운이 지난 CLI 만 백그라운드 스레드 하나로 갱신한 뒤 [`UPDATED_EVENT`] 를 보낸다.
//!   [새로고침](`force`)만 쿨다운을 건너뛰고 기다린다. 같은 CLI 는 동시에 하나만 돈다(도는 중이면 그 끝을 기다린다).

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(not(test))]
use std::sync::{Condvar, LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde_json::Value;
#[cfg(not(test))]
use tauri::Emitter;

use crate::agent_usage::LimitWindow;
use crate::claude_usage::{read_limits_file, usage_dir, LimitsFile};

/// 어느 CLI 든 새 캐시를 적으면 보낸다 — 강제 새로고침도 보낸다(그 응답이 프런트의 순번 경쟁에 밀려 버려져도 다시 읽게).
#[cfg(not(test))]
pub(crate) const UPDATED_EVENT: &str = "agent-limits-updated";

/// 일반 조회의 백그라운드 갱신 간격(5분) — 1분 주기 조회 · 턴 종료 갱신마다 CLI 를 띄우지 않는다.
#[cfg(not(test))]
const COOLDOWN_MS: i64 = 5 * 60 * 1000;
/// 실패(미로그인 · 네트워크 오류 · 구독 없음 등) 뒤 재시도 억제 간격(2분).
#[cfg(not(test))]
const FAIL_BACKOFF_MS: i64 = 2 * 60 * 1000;
/// cold start 를 감안한 명령 상한.
const CMD_TIMEOUT: Duration = Duration::from_secs(45);
const STDOUT_MAX: u64 = 1024 * 1024;

/// `--safe-mode` 가 사용자 훅 · mod · MCP 를 끄고 `--no-session-persistence` 가 지난 대화에 남지 않게 한다.
pub(crate) const CLAUDE_ARGS: [&str; 7] = [
    "-p",
    "/usage",
    "--output-format",
    "stream-json",
    "--verbose",
    "--safe-mode",
    "--no-session-persistence",
];

/// 서버 이름표는 화면 소제목이다 — 길이만 자른다.
const GROUP_MAX_CHARS: usize = 40;

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum UsageCli {
    Claude,
    Codex,
    Agy,
}

impl UsageCli {
    /// 이 순서가 [`snapshots`] 의 자리다.
    pub(crate) const ALL: [UsageCli; 3] = [UsageCli::Claude, UsageCli::Codex, UsageCli::Agy];

    pub(crate) fn agent(self) -> &'static str {
        match self {
            UsageCli::Claude => "claude",
            UsageCli::Codex => "codex",
            UsageCli::Agy => "agy",
        }
    }

    /// Claude 의 mod 파일(`claude-limits.json`)과는 다른 파일이다.
    fn cache_path(self) -> Option<PathBuf> {
        let name = match self {
            UsageCli::Claude => "claude-cli-limits.json",
            UsageCli::Codex => "codex-limits.json",
            UsageCli::Agy => "agy-limits.json",
        };
        Some(usage_dir()?.join(name))
    }

    pub(crate) fn read_cached(self) -> Option<LimitsFile> {
        let snap = read_limits_file(&self.cache_path()?)?;
        match self {
            UsageCli::Agy => crate::agy_usage::normalize_cached(snap),
            _ => (!snap.windows.is_empty()).then_some(snap),
        }
    }

    /// 끈 에이전트 · Claude 한도 읽기를 끈 설정(`[ai] claude_statusline`)이면 CLI 를 띄우지 않는다.
    #[cfg(not(test))]
    fn wanted(self, ai: &crate::settings::AiPrefs) -> bool {
        if ai.disabled_agents.iter().any(|a| a == self.agent()) {
            return false;
        }
        self != UsageCli::Claude || ai.claude_statusline.unwrap_or(true)
    }

    fn exe(self) -> Option<PathBuf> {
        let path = std::env::var_os("PATH");
        match self {
            UsageCli::Claude => crate::orchestration::spawn::find_exe("claude", path.as_deref()),
            UsageCli::Codex => crate::orchestration::spawn::find_exe("codex", path.as_deref()),
            UsageCli::Agy => crate::agy_cli::find(),
        }
    }

    /// 시험에서는 `#[ignore]` 실측 하나만 부른다.
    fn fetch(self, exe: &Path) -> Option<Vec<LimitWindow>> {
        match self {
            UsageCli::Claude => {
                let mut cmd = Command::new(exe);
                // 프로젝트 폴더의 설정 · CLAUDE.md 를 읽지 않게 중립 폴더에서 띄운다
                cmd.args(CLAUDE_ARGS).current_dir(std::env::temp_dir());
                parse_claude_usage(&run_capture(cmd)?)
            }
            UsageCli::Codex => {
                let v = crate::agent_sessions::codex_rpc::request_with(exe, None, "account/rateLimits/read", Value::Null)
                    .ok()?;
                parse_codex_rate_limits(&v)
            }
            UsageCli::Agy => {
                let mut cmd = Command::new(exe);
                cmd.args(["-p", "/usage", "--output-format", "json"]);
                crate::agy_usage::parse_usage_json(&run_capture(cmd)?)
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 파싱 — 숫자 · 시각 · 이름표만 꺼낸다
// ---------------------------------------------------------------------------

fn rfc3339_secs(v: &Value) -> Option<i64> {
    let ts = chrono::DateTime::parse_from_rfc3339(v.as_str()?).ok()?.timestamp();
    (ts > 0).then_some(ts)
}

fn scope_label(scope: &Value) -> Option<String> {
    ["model", "surface"].into_iter().find_map(|k| {
        let s = scope[k]["display_name"].as_str()?.trim();
        (!s.is_empty()).then(|| s.chars().take(GROUP_MAX_CHARS).collect())
    })
}

/// `usage_report.rate_limits.limits` → 전체 한도(짧은 창 먼저) 뒤에 모델별 줄(서버 순서). 모르는 `kind` 는 버린다.
pub(crate) fn parse_claude_usage(bytes: &[u8]) -> Option<Vec<LimitWindow>> {
    let text = std::str::from_utf8(bytes).ok()?;
    let report = text
        .lines()
        .map(str::trim)
        .filter(|l| l.starts_with('{') && l.contains("usage_report"))
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .find_map(|mut v| {
            let r = v.get_mut("usage_report").map(Value::take);
            r.or_else(|| v["message"].get_mut("usage_report").map(Value::take))
        })?;
    let limits = report["rate_limits"]["limits"].as_array()?;
    let mut plan = Vec::new();
    let mut scoped = Vec::new();
    for l in limits {
        let (kind, minutes, group) = match l["kind"].as_str() {
            Some("session") => ("five_hour", 300, None),
            Some("weekly_all") => ("seven_day", 10080, None),
            Some("weekly_scoped") => match scope_label(&l["scope"]) {
                Some(g) => ("weekly_scoped", 10080, Some(g)),
                None => continue,
            },
            _ => continue,
        };
        let Some(pct) = l["percent"].as_f64().filter(|p| p.is_finite()) else {
            continue;
        };
        let w = LimitWindow {
            window_minutes: Some(minutes),
            kind: Some(kind.to_owned()),
            used_percent: pct.clamp(0.0, 1000.0),
            resets_at: rfc3339_secs(&l["resets_at"]),
            group,
        };
        if w.group.is_some() {
            scoped.push(w);
        } else {
            plan.push(w);
        }
    }
    plan.sort_by_key(|w| w.window_minutes);
    plan.extend(scoped);
    (!plan.is_empty()).then_some(plan)
}

/// `account/rateLimits/read` 응답 → `codex` 한도의 primary · secondary(롤아웃 꼬리의 `codex_windows` 와 같은 뜻).
pub(crate) fn parse_codex_rate_limits(v: &Value) -> Option<Vec<LimitWindow>> {
    let snap = match v["rateLimitsByLimitId"].get("codex") {
        Some(s) if s.is_object() => s,
        _ => &v["rateLimits"],
    };
    if snap["limitId"].as_str().is_some_and(|id| id != "codex") {
        return None;
    }
    let out: Vec<LimitWindow> = [("primary", &snap["primary"]), ("secondary", &snap["secondary"])]
        .into_iter()
        .filter_map(|(kind, w)| {
            Some(LimitWindow {
                window_minutes: w["windowDurationMins"].as_u64().filter(|m| *m > 0),
                kind: Some(kind.to_owned()),
                used_percent: w["usedPercent"].as_f64().filter(|p| p.is_finite())?.clamp(0.0, 1000.0),
                resets_at: w["resetsAt"].as_i64().filter(|s| *s > 0),
                group: None,
            })
        })
        .collect();
    (!out.is_empty()).then_some(out)
}

// ---------------------------------------------------------------------------
// 캐시
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 실행 · 갱신
// ---------------------------------------------------------------------------

#[cfg(not(test))]
fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// 성공 종료일 때만 stdout 을 돌려준다. stderr 는 버린다.
fn run_capture(mut cmd: Command) -> Option<Vec<u8>> {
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
    status.is_some_and(|s| s.success()).then_some(bytes)
}

#[cfg(not(test))]
#[derive(Default)]
struct RefreshState {
    in_flight: bool,
    last_attempt_ms: Option<i64>,
}

/// [`UsageCli::ALL`] 의 자리마다 하나.
#[cfg(not(test))]
static STATE: LazyLock<[(Mutex<RefreshState>, Condvar); 3]> = LazyLock::new(Default::default);

#[cfg(not(test))]
fn state(cli: UsageCli) -> &'static (Mutex<RefreshState>, Condvar) {
    &STATE[cli as usize]
}

#[cfg(not(test))]
fn run_and_save(cli: UsageCli, exe: &Path) -> Option<LimitsFile> {
    let snap = LimitsFile {
        windows: cli.fetch(exe)?,
        measured_at: now_ms(),
    };
    if let Some(p) = cli.cache_path() {
        let _ = save_limits(&p, &snap);
    }
    Some(snap)
}

#[cfg(not(test))]
fn finish(cli: UsageCli) {
    let (lock, cvar) = state(cli);
    let mut st = lock.lock().unwrap_or_else(|e| e.into_inner());
    st.in_flight = false;
    cvar.notify_all();
}

/// 캐시가 쿨다운 밖이면 백그라운드 스레드 하나로 갱신한다 — 호출 스레드를 막지 않는다.
#[cfg(not(test))]
fn maybe_refresh_async(app: &tauri::AppHandle, cli: UsageCli) {
    let Some(exe) = cli.exe() else {
        return;
    };
    let now = now_ms();
    if cli.read_cached().is_some_and(|c| now - c.measured_at < COOLDOWN_MS) {
        return;
    }
    {
        let mut st = state(cli).0.lock().unwrap_or_else(|e| e.into_inner());
        if st.in_flight || st.last_attempt_ms.is_some_and(|t| now - t < FAIL_BACKOFF_MS) {
            return;
        }
        st.in_flight = true;
        st.last_attempt_ms = Some(now);
    }
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name(format!("aynx-{}-usage", cli.agent()))
        .spawn(move || {
            let updated = run_and_save(cli, &exe).is_some();
            finish(cli);
            if updated {
                let _ = app.emit(UPDATED_EVENT, ());
            }
        });
    if spawned.is_err() {
        finish(cli);
    }
}

/// 수동 [새로고침] — 쿨다운을 건너뛰고 완료를 기다린다(이미 도는 조회가 있으면 그 완료만 기다린다).
#[cfg(not(test))]
fn refresh_now(app: &tauri::AppHandle, cli: UsageCli) -> Option<LimitsFile> {
    let Some(exe) = cli.exe() else {
        return cli.read_cached();
    };
    {
        let (lock, cvar) = state(cli);
        let mut st = lock.lock().unwrap_or_else(|e| e.into_inner());
        if st.in_flight {
            let _ = cvar.wait_timeout_while(st, CMD_TIMEOUT, |s| s.in_flight);
            return cli.read_cached();
        }
        st.in_flight = true;
        st.last_attempt_ms = Some(now_ms());
    }
    let got = run_and_save(cli, &exe);
    finish(cli);
    if got.is_some() {
        let _ = app.emit(UPDATED_EVENT, ());
    }
    got.or_else(|| cli.read_cached())
}

/// [`UsageCli::ALL`] 순서의 캐시. `force` 면 셋을 함께 돌려 다 끝날 때까지 기다린다(블로킹 문맥에서만).
#[cfg(not(test))]
pub(crate) fn snapshots(app: &tauri::AppHandle, force: bool) -> [Option<LimitsFile>; 3] {
    let ai = crate::settings::agent_mcp_prefs();
    if !force {
        for cli in UsageCli::ALL {
            if cli.wanted(&ai) {
                maybe_refresh_async(app, cli);
            }
        }
        return UsageCli::ALL.map(UsageCli::read_cached);
    }
    std::thread::scope(|s| {
        let ai = &ai;
        UsageCli::ALL
            .map(|cli| {
                s.spawn(move || {
                    if cli.wanted(ai) {
                        refresh_now(app, cli)
                    } else {
                        cli.read_cached()
                    }
                })
            })
            .map(|h| h.join().ok().flatten())
    })
}

#[cfg(test)]
pub(crate) fn snapshots(_app: &tauri::AppHandle, _force: bool) -> [Option<LimitsFile>; 3] {
    UsageCli::ALL.map(UsageCli::read_cached)
}

#[cfg(test)]
mod tests;
