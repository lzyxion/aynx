//! 세션 서버의 작업자 손 — `orchestration::spawn::WorkerLauncher` 의 서버 구현. 헤드리스 턴(작업자 · 해결자 · 검토자) 하나를 스레드 하나에서 끝까지 본다.
//!
//! 불변식:
//! - 서버가 GUI 요청 없이 띄우는 것은 헤드리스 턴과 수락 전 검증뿐이다 — 둘의 OS 몸은 `server::os::spawn_in_job` 하나다
//!   (시험 `server_spawns_only_turns_and_verify`). 턴은 세션 · PTY 가 아니다.
//! - 서버는 작업자에게 키를 보내지 않는다(PTY 쓰기 없음). Claude · Codex 판정형 턴은 stdin = EOF 이고 지시는 실행 인자뿐이다.
//!   쓰기형과 agy 판정형은 stdin 파이프([`WorkerStdin`])로 앱이 지은 줄만 받는다 — Claude 는 지시 · `initialize`(`turn::stream_lines`)와
//!   제어 답(`turn::allow_line` · `deny_line` · `error_line`), Codex app-server 는 `codex_app::AppLine`(악수 · thread 요청 · 지시 ·
//!   `turn/interrupt` · 승인 답), agy 는 `agy_acp::AcpLine`(악수 · 세션 · 고르기 · 지시 · `session/cancel` · 권한 답 — 판정형도 이 길이다).
//!   허용 · 거절은 앨범 기억 허용 · 대화형 도구 거절 · 사람 결정 op 셋과 `agy_acp` 의 고정 규칙에서만 온다
//!   (`orchestration::worker_ask`). 조정자의 지시는 앱이 지은 지시 줄에만 싣고, 보드 멘션은 본문 없이 고정 안내만 싣는다.
//! - Codex · agy 턴의 중단 · 시한은 `turn/interrupt` · `session/cancel` 을 먼저 보내고 [`INTERRUPT_GRACE`] 뒤 트리를 끝낸다 — 끝을 확인한 뒤 토큰을
//!   거두는 순서는 같다.
//! - 작업자 환경에는 타일 신호 변수(`AYNX_MCP_URL` · `AYNX_STREAM` · 토큰)가 없다(`turn::headless_env` 가 PTY 와 같은 목록으로 지운다). agy 는 사용자
//!   gemini-dir 의 훅(Aynx 신호 훅 포함)을 턴마다 돌리지만(실측 A6) 그 훅은 이 변수가 없으면 아무것도 보내지 않는다 — 엉뚱한 타일로 신호가 가지 않는다.
//!   agy 의 Aynx MCP 토큰은 환경이 아니라 stdin 의 세션 줄에만 싣는다.
//! - 턴은 효과 직전 확인(`Orchestration::turn_preflight`)을 지나야 선다 — 어긋나면 이 턴은 서지 않는다. agy 턴은 그 뒤 작업 공간 설정 검사
//!   (`orchestration::agy_workspace` — 훅 · MCP 를 승인 없이 싣는 폴더가 Run 시작 커밋과 같은가 · 시작 커밋에 훅이 없는가)도 지나야 한다. 검사 실패도 서지 않는다.
//! - 토큰은 로그에 남기지 않는다(로그 줄은 Run · Attempt id · 턴 번호 · 단계 이름 · 오류 사유뿐).

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use super::log;
use super::os::{self, JobProc};
use crate::orchestration::agy_acp::{self, AcpLine, AcpOut, AcpTurn};
use crate::orchestration::codex_app::{self, AppLine, AppOut, AppTurn};
use crate::orchestration::spawn::{self, LaunchJob, Prompt, WorkerLauncher};
use crate::orchestration::turn::{self, AskReply, TurnArgs, TurnFiles, WorkerPerm};
use crate::orchestration::{AttemptKind, Orchestration, SpawnVerdict, TurnArgsLabel, TurnRecord, WorkerCli};

const CONFIRM_WAIT: Duration = Duration::from_secs(5);
/// `turn/interrupt` 뒤 스스로 멈추기를 기다리는 시간 — 지나면 트리를 끝낸다.
pub(crate) const INTERRUPT_GRACE: Duration = Duration::from_secs(3);

struct Rt {
    exited: bool,
    turn: Option<Arc<JobProc>>,
    stop_flag: Arc<AtomicBool>,
    /// 트리 종료 확인 뒤 표에서 칸을 지울 때만 떨어져야 한다 — 그 전에 회수하면 산 턴의 파일이 사라진다.
    resources: Option<TurnResources>,
    /// 쓰기형 턴의 stdin — 사람 결정([`WorkerLauncher::answer`])이 여기로 쓴다.
    stdin: Option<Arc<WorkerStdin>>,
    /// Codex app-server · agy acp 턴 — 중단은 깃발만 세우고 턴 고리가 `turn/interrupt` · `session/cancel` → 유예 → 트리 종료를 한다.
    graceful: bool,
}

impl Rt {
    fn new() -> Self {
        Rt {
            exited: false,
            turn: None,
            stop_flag: Arc::default(),
            resources: None,
            stdin: None,
            graceful: false,
        }
    }
}

/// 스트림 턴의 stdin. 쓰는 줄은 `turn` · `codex_app` · `agy_acp` 가 짓는 것뿐이다 — 이 형에는 임의 글자를 받는 공개 쓰기가 없다.
#[derive(Default)]
pub(crate) struct WorkerStdin {
    tx: Mutex<Option<mpsc::Sender<String>>>,
    /// 답을 기다리는 요청 — 메모리만 · 로그에 싣지 않는다.
    held: Mutex<HashMap<String, Held>>,
}

enum Held {
    /// `can_use_tool` 의 원래 입력(허용 답의 `updatedInput`).
    Claude(serde_json::Value),
    Codex(codex_app::Reply),
    Agy(agy_acp::Reply),
}

impl WorkerStdin {
    /// 쓰기가 막혀도 턴 고리 · 오케스트레이션 잠금을 쥐지 않게 따로 스레드에서. 보내는 쪽을 놓으면 stdin 이 닫힌다(EOF).
    fn attach(&self, input: std::fs::File, first: Vec<String>) {
        use std::io::Write;
        let (tx, rx) = mpsc::channel::<String>();
        for line in first {
            let _ = tx.send(line);
        }
        std::thread::spawn(move || {
            let mut f = input;
            for line in rx {
                if f.write_all(line.as_bytes()).and_then(|_| f.write_all(b"\n")).and_then(|_| f.flush()).is_err() {
                    break;
                }
            }
        });
        *self.tx.lock().unwrap_or_else(|e| e.into_inner()) = Some(tx);
    }

    fn send(&self, line: String) -> bool {
        self.tx.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|tx| tx.send(line).is_ok())
    }

    fn send_app(&self, line: AppLine) -> bool {
        self.send(line.into_string())
    }

    fn send_acp(&self, line: AcpLine) -> bool {
        self.send(line.into_string())
    }

    fn send_flow(&self, out: FlowLine) -> bool {
        match out {
            FlowLine::Codex(x) => self.send_app(x),
            FlowLine::Agy(x) => self.send_acp(x),
        }
    }

    fn hold(&self, ask: &turn::AskIn) {
        let held = match (&ask.codex, &ask.agy) {
            (Some(r), _) => Held::Codex(r.clone()),
            (None, Some(r)) => Held::Agy(r.clone()),
            (None, None) => Held::Claude(ask.input.clone()),
        };
        self.held.lock().unwrap_or_else(|e| e.into_inner()).insert(ask.request_id.clone(), held);
    }

    fn forget(&self, request_id: &str) {
        self.held.lock().unwrap_or_else(|e| e.into_inner()).remove(request_id);
    }

    /// 기다리던 요청이 없으면 `false`(이미 답했거나 거둬졌다).
    fn answer(&self, request_id: &str, reply: AskReply) -> bool {
        let Some(held) = self.held.lock().unwrap_or_else(|e| e.into_inner()).remove(request_id) else {
            return false;
        };
        match (held, reply) {
            (Held::Claude(_), AskReply::Deny(message)) => self.send(turn::deny_line(request_id, message)),
            (Held::Claude(input), _) => self.send(turn::allow_line(request_id, &input)),
            (Held::Codex(r), reply) => self.send_app(codex_app::reply_line(&r, reply)),
            (Held::Agy(r), reply) => self.send_acp(agy_acp::reply_line(&r, reply)),
        }
    }

    fn unsupported(&self, request_id: &str) {
        self.send(turn::error_line(request_id));
    }

    fn close(&self) {
        self.tx.lock().unwrap_or_else(|e| e.into_inner()).take();
        self.held.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }
}

/// 턴 자원(턴 MCP 파일 claim · 지침 턴 파일) — 세션이 아니라 턴의 것이다. 다음 턴은 새 파일을 쓰므로 지워도 resume 이 깨지지 않는다.
struct TurnResources {
    claim: String,
    _files: TurnFiles,
}

impl Drop for TurnResources {
    fn drop(&mut self) {
        crate::agent_mcp::release_stream(&self.claim);
    }
}

type Table = Arc<Mutex<HashMap<String, Rt>>>;

pub(crate) struct ServerLauncher {
    orch: Weak<Orchestration>,
    table: Table,
}

impl ServerLauncher {
    pub(crate) fn new(orch: &Arc<Orchestration>) -> Arc<Self> {
        Arc::new(ServerLauncher {
            orch: Arc::downgrade(orch),
            table: Arc::default(),
        })
    }
}

fn table(t: &Table) -> std::sync::MutexGuard<'_, HashMap<String, Rt>> {
    t.lock().unwrap_or_else(|e| e.into_inner())
}

/// 생성 실패의 회수 한 벌(claim · 런타임 칸 · 작업자 토큰) — 실패 · 패닉 어느 길로 떨어져도 돈다. 턴이 선 순간 `disarm` 해야
/// 산 턴의 자원을 거두지 않는다.
struct LaunchGuard {
    orch: Weak<Orchestration>,
    table: Table,
    run_id: String,
    attempt_id: String,
    claim: String,
    why: String,
    armed: bool,
}

impl LaunchGuard {
    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for LaunchGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        let removed = crate::agent_mcp::release_stream(&self.claim);
        table(&self.table).remove(&self.attempt_id);
        let why = if self.why.is_empty() { "spawn: interrupted".to_string() } else { self.why.clone() };
        log::line(format!(
            "orchestration — turn of {} ({}) not started: {why} ({removed} turn config file(s) removed)",
            self.attempt_id, self.run_id
        ));
        if let Some(o) = self.orch.upgrade() {
            o.attempt_spawn_failed(&self.run_id, &self.attempt_id, &why);
        }
    }
}

impl WorkerLauncher for ServerLauncher {
    fn launch(&self, job: LaunchJob) {
        let orch = self.orch.clone();
        let t = Arc::clone(&self.table);
        std::thread::spawn(move || {
            let Some(o) = orch.upgrade() else { return };
            let mut guard = LaunchGuard {
                orch: orch.clone(),
                table: Arc::clone(&t),
                run_id: job.run_id.clone(),
                attempt_id: job.attempt_id.clone(),
                claim: job.stream.clone(),
                why: String::new(),
                armed: true,
            };
            if let Err(why) = launch_blocking(&o, &t, job, &mut guard) {
                guard.why = why;
            }
        });
    }

    fn stop(&self, run_id: &str, attempt_id: &str) {
        let exited = {
            let mut g = table(&self.table);
            let Some(rt) = g.get_mut(attempt_id) else {
                // 생성 중 — 생성 끝의 `attempt_spawned` 가 `Reap` 을 돌려 회수한다
                return;
            };
            rt.stop_flag.store(true, Ordering::SeqCst);
            if let Some(p) = rt.turn.as_ref().filter(|_| !rt.graceful || rt.exited) {
                p.terminate();
            }
            rt.exited
        };
        log::line(format!("orchestration — stopping the turn of {attempt_id} ({run_id})"));
        // 턴이 이미 끝난 뒤의 중단 — 턴 고리가 다시 부르지 않으므로 여기서 확인을 다시 건다
        if exited {
            confirm_later(self.orch.clone(), Arc::clone(&self.table), run_id.to_string(), attempt_id.to_string());
        }
    }

    fn tree_gone(&self, attempt_id: &str) -> bool {
        let mut g = table(&self.table);
        let gone = g.get(attempt_id).is_none_or(gone_now);
        if gone {
            g.remove(attempt_id);
        }
        gone
    }

    fn exited(&self, attempt_id: &str) -> bool {
        table(&self.table).get(attempt_id).is_some_and(|r| r.exited)
    }

    fn answer(&self, attempt_id: &str, request_id: &str, reply: AskReply) -> bool {
        let pipe = table(&self.table).get(attempt_id).and_then(|r| r.stdin.clone());
        pipe.is_some_and(|p| p.answer(request_id, reply))
    }
}

fn gone_now(rt: &Rt) -> bool {
    match &rt.turn {
        Some(p) => {
            p.terminate();
            tree_gone_with(Some(p.active()))
        }
        None => true,
    }
}

/// 잡 조회 실패(`Some(None)`)는 "끝남" 이 아니다 — `stop-unconfirmed` 로 남아야 한다.
pub(crate) fn tree_gone_with(job: Option<Option<u32>>) -> bool {
    match job {
        Some(active) => active == Some(0),
        None => true,
    }
}

fn confirm_blocking(orch: &Weak<Orchestration>, t: &Table, run_id: &str, attempt_id: &str) {
    let deadline = Instant::now() + CONFIRM_WAIT;
    let confirmed = loop {
        let gone = table(t).get(attempt_id).is_none_or(gone_now);
        if gone || Instant::now() >= deadline {
            break gone;
        }
        std::thread::sleep(Duration::from_millis(200));
    };
    if confirmed {
        table(t).remove(attempt_id);
    }
    if let Some(o) = orch.upgrade() {
        o.attempt_process_exited(run_id, attempt_id, confirmed, None);
    }
}

fn confirm_later(orch: Weak<Orchestration>, t: Table, run_id: String, attempt_id: String) {
    std::thread::spawn(move || confirm_blocking(&orch, &t, &run_id, &attempt_id));
}

/// 개발 빌드 전용 가짜 작업자(`scripts/dev/fake-agent-headless.mjs`) — 릴리스 빌드에는 이 길이 없다(시험 `fake_agent_is_debug_only`).
#[cfg(debug_assertions)]
fn dev_fake_agent() -> Option<PathBuf> {
    let p = PathBuf::from(std::env::var_os("AYNX_DEV_FAKE_AGENT")?);
    (p.is_absolute() && p.is_file()).then_some(p)
}

#[cfg(not(debug_assertions))]
fn dev_fake_agent() -> Option<PathBuf> {
    None
}

/// 영속 파일에 남는 영어 낱말이다.
fn why(stage: &str, e: impl std::fmt::Display) -> String {
    format!("{stage}: {e}")
}

fn launch_blocking(o: &Arc<Orchestration>, t: &Table, job: LaunchJob, guard: &mut LaunchGuard) -> Result<(), String> {
    if job.review.is_some() {
        return launch_reviewer(o, t, job, guard);
    }
    launch_writer(o, t, job, guard)
}

/// PATH 의 `.exe` 만 — `.cmd` 는 cmd.exe 가 프롬프트를 다시 해석한다. agy 는 채팅 타일과 같은 찾기(PATH → 설치기 자리 — `agy_cli::find`).
fn find_cli(cli: WorkerCli) -> Result<(String, Option<PathBuf>), String> {
    let fake = dev_fake_agent();
    let exe_name = if fake.is_some() { "node" } else { cli.as_str() };
    let found = match (cli, &fake) {
        (WorkerCli::Agy, None) => crate::agy_cli::find(),
        _ => spawn::find_exe(exe_name, std::env::var_os("PATH").as_deref()),
    };
    let exe = found.ok_or_else(|| why("cli-not-found", format!("{exe_name} was not found on PATH (an .exe is required)")))?;
    Ok((exe.to_string_lossy().into_owned(), fake))
}

struct McpBits {
    name: &'static str,
    url: String,
    token_env: &'static str,
    config: Option<String>,
    add: Vec<(String, String)>,
    codex_extra: Vec<String>,
}

/// `extra` 는 Claude 쓰기형의 사용자 범위 MCP 와 앨범 외부 MCP 를 합친 값이다. Codex · agy 쓰기형은 사용자 MCP 를 직접 읽고
/// 앨범 외부 MCP 는 `album_external` 을 거쳐 각각 실행 인자 · ACP 세션 열기 줄로 받는다.
fn mcp_bits(job: &LaunchJob, extra: &serde_json::Map<String, serde_json::Value>) -> Result<McpBits, String> {
    let port = super::hub::signal_port().ok_or_else(|| why("mcp-unavailable", "the session server has no MCP port"))?;
    let name = crate::instance::mcp_name(crate::instance::DEV);
    let url = format!("{}/mcp", crate::tile_env::base_url(port));
    let token_env = crate::tile_env::MCP_TOKEN_ENV;
    let mut add: Vec<(String, String)> = Vec::new();
    let mut codex_extra: Vec<String> = Vec::new();
    let config = match job.cli {
        WorkerCli::Claude => Some(
            crate::agent_mcp::write_worker_config(&job.attempt_id, job.turn.n, port, &job.token, &job.stream, extra)
                .ok_or_else(|| why("mcp-config", "could not write the turn MCP config"))?,
        ),
        WorkerCli::Codex => {
            add.push((token_env.to_string(), job.token.clone()));
            // 판정형은 read-only 라 샌드박스 백엔드를 `unelevated` 로 고정하지 않는다(스토어판 pwsh 0xC0000142 · 쓰기형은 인자 표가 `windows.sandbox` 를 싣는다)
            let launch = crate::codex_launch::codex_launch_env();
            crate::codex_launch::apply_tile_path(&mut add, launch.as_ref());
            codex_extra = crate::codex_launch::codex_extra_args(launch.as_ref());
            None
        }
        // 토큰은 환경이 아니라 stdin 의 세션 줄(`agy_acp`)에만 — 환경에는 Aynx 변수가 하나도 없다(머리말)
        WorkerCli::Agy => None,
    };
    Ok(McpBits {
        name,
        url,
        token_env,
        config,
        add,
        codex_extra,
    })
}

/// `(경로, 본문 해시)` — 파일 경로는 서버 시작 때 쓸어 내는 `sweep_turn_leftovers` 와 맞아야 한다.
fn write_instructions(run_dir: &Path, attempt_id: &str, n: u32, body: Option<String>, files: &mut TurnFiles) -> Result<(Option<String>, Option<String>), String> {
    let Some(body) = body else { return Ok((None, None)) };
    let dir = run_dir.join("turns");
    std::fs::create_dir_all(&dir).map_err(|e| why("instructions", e))?;
    let path = dir.join(format!("{attempt_id}-t{n}.md"));
    files.0.push(path.clone());
    crate::fs_atomic::write_atomic(&path, body.as_bytes()).map_err(|e| why("instructions", e))?;
    let sha = crate::orchestration::verify::sha256_hex(body.as_bytes());
    Ok((Some(path.to_string_lossy().replace('\\', "/")), Some(sha)))
}

fn global_claude_md() -> Option<String> {
    turn::global_claude_md(std::env::var_os("CLAUDE_CONFIG_DIR").as_deref(), dirs::home_dir()).and_then(|p| read_capped(&p))
}

fn claude_user_rules() -> crate::orchestration::claude_user::UserRules {
    use crate::orchestration::claude_user as cu;
    cu::user_rules(cu::live_config_dir().as_deref())
}

/// Claude 쓰기형 턴이 사용자 설정에서 받는 것 — 턴마다 다시 읽는다(`orchestration::claude_user`). 값은 로그에 싣지 않는다(이름 · 수만).
fn claude_user_side(job: &LaunchJob, cwd: &str) -> (crate::orchestration::claude_user::UserRules, serde_json::Map<String, serde_json::Value>) {
    use crate::orchestration::claude_user as cu;
    let rules = claude_user_rules();
    let user = cu::user_mcp_servers(cu::live_state_file().as_deref());
    let picked = crate::agent_mcp::named_servers(&job.turn.role.external_mcp, Some(cwd));
    let (prepared, locked, failed) = super::chat_tile::prepare_external(picked, cwd);
    let album: serde_json::Map<String, serde_json::Value> =
        prepared.iter().map(|s| (s.name.clone(), crate::agent_mcp::claude_entry(s))).collect();
    let reserved = [crate::instance::mcp_name(crate::instance::DEV)];
    let (n_album, n_user) = (album.len(), user.len());
    let (merged, dropped) = cu::merge_mcp(&reserved, album, user);
    log::line(format!(
        "orchestration — turn {} of {}: user rules {} allow · {} deny, MCP {n_album} album · {n_user} user{}{}{}",
        job.turn.n,
        job.attempt_id,
        rules.allow.len(),
        rules.deny.len(),
        if dropped.is_empty() { String::new() } else { format!(" · name clash dropped: {}", dropped.join(", ")) },
        if locked.is_empty() { String::new() } else { format!(" · vault locked: {}", locked.join(", ")) },
        if failed.is_empty() { String::new() } else { format!(" · not prepared: {}", failed.join(", ")) },
    ));
    (rules, merged)
}

fn launch_writer(o: &Arc<Orchestration>, t: &Table, mut job: LaunchJob, guard: &mut LaunchGuard) -> Result<(), String> {
    let cli = job.cli;
    let n = job.turn.n;
    let resume = job.turn.resume.clone();
    let created = o.writer_worktree_blocking(&job).map_err(|e| why(e.code, e.message))?;
    if let Some(seed) = &job.seed {
        crate::orchestration::seed_conflict(Path::new(&created.path), seed).map_err(|e| why(e.code, e.message))?;
    }
    let run_dir = crate::orchestration::store_dir()
        .map(|d| d.join(&job.run_id))
        .ok_or_else(|| why("prompt", "no data folder"))?;
    // 긴 첫 지시의 파일 폴더 — agy 는 이 폴더 읽기를 묻지 않고 허용한다(Claude 의 `Read(…)` 규칙과 같은 자리)
    let mut prompt_dir: Option<String> = None;
    let (prompt_arg, read_rule) = match &job.turn.text {
        // 이어지는 턴의 머리줄은 예약 때 지시 종류에 맞게 붙였다.
        Some(text) => (text.clone(), None),
        None => {
            let prompt = spawn::plan_prompt_with(&job.attempt_id, &job.task, &run_dir, job.workspace, job.seed.as_ref().map(|s| s.prompt.as_str()));
            let read_rule = match &prompt {
                Prompt::File { file, body, read_dir, .. } => {
                    std::fs::create_dir_all(read_dir).map_err(|e| why("prompt", e))?;
                    crate::fs_atomic::write_atomic(file, body.as_bytes()).map_err(|e| why("prompt", e))?;
                    match cli {
                        WorkerCli::Claude => spawn::claude_read_rule(read_dir),
                        WorkerCli::Codex | WorkerCli::Agy => None,
                    }
                }
                Prompt::Inline(_) => None,
            };
            if let Prompt::File { read_dir, .. } = &prompt {
                prompt_dir = Some(read_dir.to_string_lossy().into_owned());
            }
            (prompt.arg().to_string(), read_rule)
        }
    };
    let (exe, fake) = find_cli(cli)?;
    // 효과 직전 확인 — 어긋나면 이 턴은 서지 않는다(파일 · 프로세스보다 먼저)
    if let Some((role, minutes)) = o.turn_preflight(&job.run_id, &job.attempt_id).map_err(|e| why(e.code, e.message))? {
        job.turn.role = role;
        job.turn.turn_minutes = minutes;
    }
    // agy 는 worktree 의 작업 공간 설정(훅 · MCP)을 승인 없이 싣는다 — Run 시작 커밋과 다르거나 시작 커밋에 훅이 있으면 이 턴은 서지 않는다(`agy_workspace` 머리말).
    // Attempt base(`created.base_commit`)는 AI 가 수락한 커밋일 수 있어 기준으로 쓰지 않는다
    if cli == WorkerCli::Agy {
        agy_workspace_gate(&created.path, &created.path, job.start_commit.as_deref())?;
    }
    let streaming = turn::streams(cli, job.turn.role.grade);
    let claude_stream = streaming && cli == WorkerCli::Claude;
    let (user_rules, extra_mcp) = if claude_stream { claude_user_side(&job, &created.path) } else { Default::default() };
    // 그 턴의 작업자 토큰 + 사용자 범위 · 앨범 외부 MCP(전역 · 조정자 토큰 없음)
    let mcp = mcp_bits(&job, &extra_mcp)?;
    let role = &job.turn.role;
    let mut files = TurnFiles::default();
    // agy 지침 = 고정 머리 + run_workflow 덧줄 + 역할 지침(세션 줄의 `systemPrompt.append`). 사용자 · 저장소 지침 파일은 앱이 싣지 않는다(agy 가 무엇을 싣는지는 agy 몫)
    let agy_instructions = (cli == WorkerCli::Agy)
        .then(|| turn::instructions_text(&format!("{}\n\n{AGY_WRITER_RULE}", spawn::WORKER_FIXED_INSTRUCTIONS), role.instructions.as_deref(), &[]))
        .flatten();
    let (append_file, instructions_sha) = match cli {
        WorkerCli::Claude => {
            let global = global_claude_md();
            let local = turn::project_instructions(Path::new(&created.path));
            let mut docs: Vec<(&str, &str)> = Vec::new();
            if let Some(g) = global.as_deref() {
                docs.push(("User instructions (~/.claude/CLAUDE.md)", g));
            }
            if let Some(l) = &local {
                let name = match l.source {
                    "AGENTS.md" => "Project instructions (AGENTS.md in your worktree)",
                    _ => "Project instructions (CLAUDE.md in your worktree)",
                };
                docs.push((name, &l.body));
            }
            let body = turn::instructions_text(spawn::WORKER_FIXED_INSTRUCTIONS, role.instructions.as_deref(), &docs);
            write_instructions(&run_dir, &job.attempt_id, n, body, &mut files)?
        }
        WorkerCli::Codex => (None, role.instructions.as_deref().map(|r| crate::orchestration::verify::sha256_hex(r.as_bytes()))),
        WorkerCli::Agy => (None, agy_instructions.as_deref().map(|r| crate::orchestration::verify::sha256_hex(r.as_bytes()))),
    };
    let model_args = spawn::turn_model_args(cli, role.model.as_deref(), role.effort.as_deref());
    let args = TurnArgs {
        cli,
        exe: &exe,
        grade: role.grade,
        resume: resume.as_deref(),
        session_id: if resume.is_none() { job.session_id.as_deref() } else { None },
        mcp_name: mcp.name,
        mcp_tools: spawn::WORKER_ALLOWED_TOOLS,
        mcp_config: mcp.config.as_deref(),
        mcp_url: &mcp.url,
        token_env: mcp.token_env,
        allowed_commands: &role.allowed_commands,
        read_rule: read_rule.as_deref(),
        add_dir: None,
        cwd: Some(&created.path),
        codex_extra: &mcp.codex_extra,
        model_args: &model_args,
        append_file: append_file.as_deref(),
        developer_instructions: match cli {
            WorkerCli::Codex => role.instructions.as_deref(),
            WorkerCli::Agy => agy_instructions.as_deref(),
            WorkerCli::Claude => None,
        },
        prompt: &prompt_arg,
        perm: WorkerPerm {
            mode: role.mode,
            has_extra_mcp: !extra_mcp.is_empty(),
            user_allow: &user_rules.allow,
            user_deny: &user_rules.deny,
            remembered: &role.remembered,
        },
    };
    let mut argv = if turn::app_server(cli, role.grade) && !role.external_mcp.is_empty() {
        match crate::codex_mcp::user_mcp_names(&created.path) {
            Some(names) => {
                let external = album_external(&job, &created.path, mcp.name, &names);
                turn::turn_argv_with_codex_mcp(&args, &external, &names)
            }
            None => {
                log::line(format!("orchestration — turn {n} of {}: cannot read Codex MCP names, skipping album MCP", job.attempt_id));
                turn::turn_argv(&args)
            }
        }
    } else {
        turn::turn_argv(&args)
    };
    let expect = turn::expect_for(&args);
    let mut label = turn::args_label(&args, instructions_sha);
    // 아래 `run_ms` 와 같은 값이어야 한다
    label.turn_minutes = Some(job.turn.turn_minutes.max(1));
    if let Some(script) = &fake {
        argv.insert(1, script.to_string_lossy().into_owned());
        log::line(format!("orchestration — turn {n} of {} uses the dev fake agent (debug build only)", job.attempt_id));
    }
    let env = turn::headless_env(
        std::env::vars_os().map(|(k, v)| (k.to_string_lossy().into_owned(), v.to_string_lossy().into_owned())),
        &mcp.add,
    );
    let (stream, app) = match (streaming, turn::app_server(cli, role.grade), turn::acp(cli)) {
        (true, true, _) => {
            let app = AppTurn::new(&args).ok_or_else(|| why("prompt", "the instruction must start with ["))?;
            (Some(app.first_lines()), Some(Flow::Codex(Box::new(app))))
        }
        (true, false, true) => {
            let ext = album_external(&job, &created.path, mcp.name, &[]);
            let roots: Vec<String> = std::iter::once(created.path.clone()).chain(prompt_dir).collect();
            let acp = AcpTurn::new(&args, &job.token, &ext, roots).map_err(|e| why("prompt", e))?;
            (Some(acp.first_lines()), Some(Flow::Agy(Box::new(acp))))
        }
        (true, false, false) => (Some(turn::stream_lines(&prompt_arg).ok_or_else(|| why("prompt", "the instruction must start with ["))?), None),
        (false, _, _) => (None, None),
    };
    let spec = TurnSpec {
        exe,
        cmdline: turn::quote_argv(&argv),
        cwd: PathBuf::from(&created.path),
        env,
        expect,
        start_ms: turn::START_MS,
        run_ms: u64::from(job.turn.turn_minutes.max(1)) * 60_000,
        stream,
        app,
    };
    start_turn(o, t, job, guard, spec, label, files)
}

fn launch_reviewer(o: &Arc<Orchestration>, t: &Table, mut job: LaunchJob, guard: &mut LaunchGuard) -> Result<(), String> {
    let cli = job.cli;
    let Some(rv) = job.review.clone() else {
        return Err(why("review", "no review target"));
    };
    let run_dir = crate::orchestration::store_dir()
        .map(|d| d.join(&job.run_id))
        .ok_or_else(|| why("review-place", "no data folder"))?;
    let (place, cwd) = crate::orchestration::review_place(
        Path::new(&job.repo),
        &job.worktree_dir,
        &run_dir,
        &job.run_id,
        &job.task.id,
        &job.attempt_id,
        &rv.commit,
        o.sidecar().as_deref(),
    )
    .map_err(|e| why(e.code, e.message))?;
    if !o.attempt_review_place(&job.run_id, &job.attempt_id, &place, &cwd) {
        return Err("stopped before the reviewer started".into());
    }
    // 추적 symlink 가 자리 밖이면 띄우지 않는다(자리는 남는다 — 사람이 본다)
    crate::orchestration::review_links_ok(Path::new(&place)).map_err(|e| why(e.code, e.message))?;
    // agy 검토자 — 빈 cwd 와 그 부모(서버 폴더)에 설정 폴더가 없어야 하고, 검토 자리도 쓰기형과 같은 검사를 지난다(`agy_workspace` 머리말)
    if cli == WorkerCli::Agy {
        let cwd_path = Path::new(&cwd);
        let found = crate::orchestration::agy_workspace::present_in(&[cwd_path, cwd_path.parent().unwrap_or(cwd_path)])
            .map_err(|e| why(crate::orchestration::agy_workspace::REASON, format!("the check failed: {e}")))?;
        if !found.is_empty() {
            return Err(why(crate::orchestration::agy_workspace::REASON, crate::orchestration::agy_workspace::shown(&found)));
        }
        agy_workspace_gate(&place, &place, job.start_commit.as_deref())?;
    }
    let prompt = spawn::reviewer_prompt(&job.attempt_id, &job.task.id, &rv.commit, rv.base.as_deref(), &place);
    let (exe, fake) = find_cli(cli)?;
    if let Some((role, minutes)) = o.turn_preflight(&job.run_id, &job.attempt_id).map_err(|e| why(e.code, e.message))? {
        job.turn.role = role;
        job.turn.turn_minutes = minutes;
    }
    let mcp = mcp_bits(&job, &serde_json::Map::new())?;
    // 검토자도 사용자 Deny 는 싣는다(`turn::claude_settings` — 좁히기만)
    let user_rules = if cli == WorkerCli::Claude { claude_user_rules() } else { Default::default() };
    // 보고 커밋의 CLAUDE.md 는 싣지 않는다 — 작업자가 고칠 수 있는 글을 검토자의 시스템 지침으로 올리지 않는다
    let role = &job.turn.role;
    let mut files = TurnFiles::default();
    // agy 검토자는 거절 = 판정 없이 턴 끝이다 — 명령 · 편집을 시도하지 말라는 줄을 지침에 더한다
    let agy_instructions = (cli == WorkerCli::Agy)
        .then(|| turn::instructions_text(&format!("{}\n\n{AGY_REVIEWER_RULE}", spawn::REVIEWER_FIXED_INSTRUCTIONS), role.instructions.as_deref(), &[]))
        .flatten();
    let (append_file, instructions_sha) = match cli {
        WorkerCli::Claude => {
            let global = global_claude_md();
            let docs: Vec<(&str, &str)> = global.as_deref().map(|g| ("User instructions (~/.claude/CLAUDE.md)", g)).into_iter().collect();
            let body = turn::instructions_text(spawn::REVIEWER_FIXED_INSTRUCTIONS, role.instructions.as_deref(), &docs);
            write_instructions(&run_dir, &job.attempt_id, 1, body, &mut files)?
        }
        WorkerCli::Codex => (None, role.instructions.as_deref().map(|r| crate::orchestration::verify::sha256_hex(r.as_bytes()))),
        WorkerCli::Agy => (None, agy_instructions.as_deref().map(|r| crate::orchestration::verify::sha256_hex(r.as_bytes()))),
    };
    let model_args = spawn::turn_model_args(cli, role.model.as_deref(), role.effort.as_deref());
    let args = TurnArgs {
        cli,
        exe: &exe,
        // 판정형은 역할의 권한 칸과 무관하게 읽기 전용(시험 `judge_kind_is_read_only_whatever_permission`)
        grade: turn::Grade::ReadOnly,
        resume: None,
        session_id: job.session_id.as_deref(),
        mcp_name: mcp.name,
        mcp_tools: spawn::REVIEWER_ALLOWED_TOOLS,
        mcp_config: mcp.config.as_deref(),
        mcp_url: &mcp.url,
        token_env: mcp.token_env,
        allowed_commands: &[],
        read_rule: None,
        add_dir: Some(&place),
        cwd: Some(&cwd),
        codex_extra: &mcp.codex_extra,
        model_args: &model_args,
        append_file: append_file.as_deref(),
        developer_instructions: match cli {
            WorkerCli::Codex => role.instructions.as_deref(),
            WorkerCli::Agy => agy_instructions.as_deref(),
            WorkerCli::Claude => None,
        },
        prompt: &prompt,
        perm: WorkerPerm { user_deny: &user_rules.deny, ..WorkerPerm::default() },
    };
    let mut argv = turn::turn_argv(&args);
    let expect = turn::expect_for(&args);
    let mut label = turn::args_label(&args, instructions_sha);
    // 아래 `run_ms` 와 같은 값이어야 한다
    label.turn_minutes = Some(job.turn.turn_minutes.max(1));
    if let Some(script) = &fake {
        argv.insert(1, script.to_string_lossy().into_owned());
        log::line(format!("orchestration — reviewer {} uses the dev fake agent (debug build only)", job.attempt_id));
    }
    let env = turn::headless_env(
        std::env::vars_os().map(|(k, v)| (k.to_string_lossy().into_owned(), v.to_string_lossy().into_owned())),
        &mcp.add,
    );
    // 판정형은 argv + stdin EOF(`turn::streams`) — agy 만 acp 흐름이다(검토 자리 · 빈 cwd 안 읽기만 허용)
    let (stream, app) = if turn::acp(cli) {
        let acp = AcpTurn::new(&args, &job.token, &[], vec![place.clone(), cwd.clone()]).map_err(|e| why("prompt", e))?;
        (Some(acp.first_lines()), Some(Flow::Agy(Box::new(acp))))
    } else {
        (None, None)
    };
    let spec = TurnSpec {
        exe,
        cmdline: turn::quote_argv(&argv),
        cwd: PathBuf::from(&cwd),
        env,
        expect,
        start_ms: turn::START_MS,
        run_ms: u64::from(job.turn.turn_minutes.max(1)) * 60_000,
        stream,
        app,
    };
    start_turn(o, t, job, guard, spec, label, files)
}

/// agy 턴 전 검사 — `base` = Run 시작 커밋(`LaunchJob::start_commit`). 시작 커밋에 훅이 있거나 다르거나 읽지 못하거나 기준이 없으면 `Err`(fail-closed).
/// 사유 글은 `<낱말>: <경로들 또는 검사 실패>`(`Orchestration::attempt_spawn_failed` 가 `agy_workspace::refusal` 로 읽는다).
fn agy_workspace_gate(root: &str, cwd: &str, base: Option<&str>) -> Result<(), String> {
    use crate::orchestration::agy_workspace as ws;
    let (word, detail) = match base {
        None => (ws::REASON, "the check failed: no album start commit to compare with".to_string()),
        Some(b) => match ws::check_blocking(Path::new(root), Path::new(cwd), b) {
            Ok(f) => match f.refusal() {
                None => return Ok(()),
                Some((w, paths)) => (w, ws::shown(paths)),
            },
            Err(e) => (ws::REASON, format!("the check failed: {e}")),
        },
    };
    Err(why(word, detail))
}

/// agy 쓰기형 지침의 덧줄 — `run_workflow` 는 앱이 늘 거절하고(`agy_acp`) 거절은 그 턴을 끝낸다.
const AGY_WRITER_RULE: &str = "Never use run_workflow. Aynx declines it and a declined action ends your turn.";

/// agy 검토자 지침의 덧줄 — 앱이 거절하면 agy 는 그 턴을 곧바로 끝낸다(판정 없음 = 판정 실패).
const AGY_REVIEWER_RULE: &str = "Read and search code only by absolute paths under the supplied review path. \
The working directory (cwd) is empty. It is accessible by absolute path only. \
Aynx declines relative paths (including .), paths containing .. components, paths outside these two directories, \
shell commands and edits. A declined action ends your turn before you can report. Use get_task and get_diff, then report_review.";

/// 앨범이 고른 외부 MCP — 서버가 준비한 실행 모양(Claude 쓰기형과 같은 준비 · 볼트가 잠겼거나 준비 못한 서버는 빠지고 턴은 계속).
/// 사용자 범위 MCP 는 Codex · agy 가 사용자 설정에서 스스로 싣는다.
fn album_external(job: &LaunchJob, cwd: &str, ours: &str, user_names: &[String]) -> Vec<crate::agent_mcp::McpServer> {
    let mut picked = crate::agent_mcp::named_servers(&job.turn.role.external_mcp, Some(cwd));
    // 이름이 겹치면 실행 티켓 · 헤더 프록시를 만들기 전에 제외한다.
    let mut dropped = Vec::new();
    picked.retain(|s| {
        if s.name == ours || user_names.contains(&s.name) {
            dropped.push(s.name.clone());
            return false;
        }
        true
    });
    let (prepared, locked, failed) = super::chat_tile::prepare_external(picked, cwd);
    log::line(format!(
        "orchestration — turn {} of {}: {} MCP {} album prepared{}{}{}",
        job.turn.n,
        job.attempt_id,
        job.cli.as_str(),
        prepared.len(),
        if dropped.is_empty() { String::new() } else { format!(" · name clash dropped: {}", dropped.join(", ")) },
        if locked.is_empty() { String::new() } else { format!(" · vault locked: {}", locked.join(", ")) },
        if failed.is_empty() { String::new() } else { format!(" · not prepared: {}", failed.join(", ")) },
    ));
    prepared
}

fn read_capped(p: &Path) -> Option<String> {
    let f = std::fs::File::open(p).ok()?;
    let mut buf = Vec::new();
    f.take(turn::INSTRUCTIONS_DOC_MAX as u64 + 4).read_to_end(&mut buf).ok()?;
    let s = String::from_utf8_lossy(&buf).into_owned();
    (!s.trim().is_empty()).then_some(s)
}

/// `Debug` 를 파생하지 않는다 — 명령 줄에 프롬프트, 환경에 토큰이 있다.
pub(crate) struct TurnSpec {
    pub exe: String,
    pub cmdline: String,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
    pub expect: turn::Expect,
    /// init 까지의 시한
    pub start_ms: u64,
    pub run_ms: u64,
    /// 스트림 턴(`turn::streams`)의 첫 줄들(`turn::stream_lines` · `AppTurn::first_lines`) — `None` 이면 stdin EOF.
    pub stream: Option<Vec<String>>,
    /// Codex app-server · agy acp 턴의 흐름 — stdout 줄마다 다음 stdin 줄 · 승인 요청을 낸다.
    pub app: Option<Flow>,
}

/// JSON-RPC 스트림 턴의 흐름 — 줄은 각자의 파일(`codex_app` · `agy_acp`)이 짓는다.
pub(crate) enum Flow {
    Codex(Box<AppTurn>),
    Agy(Box<AcpTurn>),
}

enum FlowLine {
    Codex(AppLine),
    Agy(AcpLine),
}

enum FlowOut {
    Line(FlowLine),
    Control(turn::Control),
}

impl Flow {
    fn on_line(&mut self, b: &[u8], l: &mut turn::TurnLog) -> Vec<FlowOut> {
        match self {
            Flow::Codex(a) => a
                .on_line(b, l)
                .into_iter()
                .map(|o| match o {
                    AppOut::Line(x) => FlowOut::Line(FlowLine::Codex(x)),
                    AppOut::Control(c) => FlowOut::Control(c),
                })
                .collect(),
            Flow::Agy(a) => a
                .on_line(b, l)
                .into_iter()
                .map(|o| match o {
                    AcpOut::Line(x) => FlowOut::Line(FlowLine::Agy(x)),
                    AcpOut::Control(c) => FlowOut::Control(c),
                })
                .collect(),
        }
    }

    fn interrupt(&mut self) -> Option<FlowLine> {
        match self {
            Flow::Codex(a) => a.interrupt().map(FlowLine::Codex),
            Flow::Agy(a) => a.interrupt().map(FlowLine::Agy),
        }
    }
}

pub(crate) struct TurnRun {
    pub outcome: turn::Outcome,
    pub log: turn::TurnLog,
    pub exit_code: Option<i64>,
    pub confirmed: bool,
    /// 메모리만 — 영속 · 로그 · 조정자에 싣지 않는다.
    #[cfg_attr(not(test), allow(dead_code))]
    pub stderr_tail: Vec<u8>,
}

/// 파이프마다 자기 스레드로 끝까지 비운다 — 한쪽이 차면 자식이 멈춘다.
fn drain(
    mut f: std::fs::File,
    log: Arc<Mutex<turn::TurnLog>>,
    mut line: impl FnMut(&mut turn::TurnLog, turn::Line) + Send + 'static,
    mut raw: impl FnMut(&[u8]) + Send + 'static,
    done: mpsc::Sender<()>,
) {
    std::thread::spawn(move || {
        let mut split = turn::LineSplitter::new(turn::LINE_MAX);
        let mut lines = Vec::new();
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            match f.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    raw(&buf[..n]);
                    split.push(&buf[..n], &mut lines);
                    if !lines.is_empty() {
                        let mut l = log.lock().unwrap_or_else(|e| e.into_inner());
                        for x in lines.drain(..) {
                            line(&mut l, x);
                        }
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(_) => break, // 깨진 파이프 = 쓰는 쪽이 모두 닫혔다(EOF)
            }
        }
        if split.finish() {
            line(&mut log.lock().unwrap_or_else(|e| e.into_inner()), turn::Line::Cut);
        }
        let _ = done.send(());
    });
}

/// 헤드리스 턴 하나를 돌린다(블로킹). stdout 본문은 버리고 낱말 · 수만 남긴다. `on_pulse` · `on_control` 은 기록 잠금 밖에서 부른다.
/// 스트림 턴은 `pipe` 에 stdin 을 붙이고 첫 줄을 쓴 뒤, 턴 끝 줄을 받으면 stdin 을 닫는다(CLI 가 끝난다).
pub(crate) fn run_turn_blocking(
    spec: TurnSpec,
    pipe: Option<&Arc<WorkerStdin>>,
    stop: &AtomicBool,
    on_started: impl FnOnce(&Arc<JobProc>),
    mut on_pulse: impl FnMut(turn::Pulse),
    mut on_control: impl FnMut(turn::Control),
) -> Result<(TurnRun, Arc<JobProc>), (&'static str, String)> {
    let stdin = match (&spec.stream, pipe) {
        (Some(_), Some(_)) => os::Stdin::Pipe,
        _ => os::Stdin::Eof,
    };
    let mut proc = os::spawn_in_job(&spec.exe, &spec.cmdline, &spec.cwd, &spec.env, stdin)?;
    let app = spec.app.map(|a| Arc::new(Mutex::new(a)));
    if let (Some(first), Some(pipe)) = (spec.stream, pipe) {
        let Some(input) = proc.stdin.take() else {
            proc.terminate();
            return Err(("pipe", "the stdin pipe is missing".into()));
        };
        pipe.attach(input, first);
    }
    let started = Instant::now();
    let log = Arc::new(Mutex::new(turn::TurnLog::default()));
    let ring = Arc::new(Mutex::new(turn::TailRing::new(turn::STDERR_TAIL)));
    let expect = Arc::new(spec.expect);
    let controls: Arc<Mutex<Vec<turn::Control>>> = Arc::default();
    let (tx, rx) = mpsc::channel::<()>();
    let mut pipes = 0;
    if let Some(out) = proc.stdout.take() {
        let e = Arc::clone(&expect);
        let streaming = pipe.cloned();
        let queue = Arc::clone(&controls);
        let app = app.clone();
        drain(
            out,
            Arc::clone(&log),
            move |l, line| {
                l.feed(&e, &line);
                let (Some(pipe), turn::Line::Full(b)) = (&streaming, &line) else { return };
                match &app {
                    Some(app) => {
                        let outs = app.lock().unwrap_or_else(|e| e.into_inner()).on_line(b, l);
                        for o in outs {
                            match o {
                                FlowOut::Line(x) => {
                                    pipe.send_flow(x);
                                }
                                FlowOut::Control(c) => queue.lock().unwrap_or_else(|e| e.into_inner()).push(c),
                            }
                        }
                    }
                    None => {
                        if let Some(c) = turn::control_in(b) {
                            queue.lock().unwrap_or_else(|e| e.into_inner()).push(c);
                        }
                    }
                }
            },
            |_| {},
            tx.clone(),
        );
        pipes += 1;
    }
    if let Some(err) = proc.stderr.take() {
        let (e, ring) = (Arc::clone(&expect), Arc::clone(&ring));
        drain(
            err,
            Arc::clone(&log),
            move |l, line| {
                if let turn::Line::Full(b) = line {
                    l.feed_stderr(&e, &String::from_utf8_lossy(&b));
                }
            },
            move |chunk| ring.lock().unwrap_or_else(|e| e.into_inner()).push(chunk),
            tx.clone(),
        );
        pipes += 1;
    }
    drop(tx);
    let proc = Arc::new(proc);
    on_started(&proc);
    let mut exit_code = None;
    let mut conversation_sent = false;
    let mut gate = turn::ProgressGate::default();
    let mut stdin_closed = false;
    let killed: Option<&'static str> = loop {
        if stop.load(Ordering::SeqCst) {
            break Some("stopped");
        }
        let elapsed = started.elapsed().as_millis() as u64;
        let (aborted, init_seen, early, progress, ended) = {
            let l = log.lock().unwrap_or_else(|e| e.into_inner());
            let early = if conversation_sent { None } else { l.early_conversation().map(str::to_owned) };
            (l.abort.is_some(), l.init_seen, early, l.init_seen.then(|| l.progress()), l.ended.is_some())
        };
        if aborted {
            break None; // init 이 어긋났다 — 도구 사건 전에 끝낸다
        }
        let pending: Vec<turn::Control> = std::mem::take(&mut *controls.lock().unwrap_or_else(|e| e.into_inner()));
        for c in pending {
            on_control(c);
        }
        if ended && !stdin_closed {
            // 턴의 끝(`result`) — stdin 을 닫아야 스트림 CLI 가 끝난다
            stdin_closed = true;
            if let Some(p) = pipe {
                p.close();
            }
        }
        if let Some(c) = early {
            conversation_sent = true;
            on_pulse(turn::Pulse::Conversation(c));
        }
        if let Some(p) = progress.and_then(|p| gate.due(elapsed, p)) {
            on_pulse(turn::Pulse::Progress(p));
        }
        if !init_seen && elapsed >= spec.start_ms {
            break Some("no-init");
        }
        if elapsed >= spec.run_ms {
            break Some("timeout");
        }
        if let Some(c) = proc.wait(50) {
            exit_code = Some(c);
            break None;
        }
    };
    if let (Some(app), Some(p), Some("stopped" | "timeout")) = (&app, pipe, killed) {
        // 도는 Codex · agy 턴을 먼저 멈춰 세운다 — 유예 안에 턴 끝이 오면 stdin 을 닫아 스스로 끝나게 둔다
        let line = app.lock().unwrap_or_else(|e| e.into_inner()).interrupt();
        if let Some(line) = line {
            p.send_flow(line);
            let until = Instant::now() + INTERRUPT_GRACE;
            while Instant::now() < until && exit_code.is_none() {
                if log.lock().unwrap_or_else(|e| e.into_inner()).ended.is_some() {
                    p.close();
                }
                exit_code = proc.wait(50);
            }
        }
    }
    if let Some(p) = pipe {
        p.close();
    }
    // 맏이가 끝났어도 잡 안의 손자 · 고아를 끝낸다 — 그들이 파이프를 쥐고 있으면 EOF 가 서지 않는다
    proc.terminate();
    if exit_code.is_none() {
        exit_code = proc.wait(1_000);
    }
    let until = Instant::now() + CONFIRM_WAIT;
    let mut gone = false;
    while Instant::now() < until {
        if proc.active() == Some(0) {
            gone = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let mut eof = 0;
    while eof < pipes {
        let left = until.saturating_duration_since(Instant::now());
        match rx.recv_timeout(left.max(Duration::from_millis(1))) {
            Ok(()) => eof += 1,
            Err(_) => break,
        }
    }
    let confirmed = gone && eof == pipes;
    let log = log.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let outcome = turn::turn_outcome(
        &log,
        &turn::Exit {
            code: exit_code,
            killed,
            confirmed,
        },
    );
    let stderr_tail = ring.lock().unwrap_or_else(|e| e.into_inner()).bytes().to_vec();
    Ok((
        TurnRun {
            outcome,
            log,
            exit_code,
            confirmed,
            stderr_tail,
        },
        proc,
    ))
}

/// 런타임 칸을 생성보다 먼저 만든다 — 중단이 생성 중에 와도 깃발이 서야 한다. 종료가 확인되지 않으면 칸(잡 · 자원)을 쥔 채
/// `stop-unconfirmed` 로 두고 서버 시계가 다시 본다.
#[allow(clippy::too_many_arguments)]
fn start_turn(
    o: &Arc<Orchestration>,
    t: &Table,
    job: LaunchJob,
    guard: &mut LaunchGuard,
    spec: TurnSpec,
    label: TurnArgsLabel,
    files: TurnFiles,
) -> Result<(), String> {
    let mut rt = Rt::new();
    let stop = Arc::clone(&rt.stop_flag);
    let pipe = spec.stream.is_some().then(|| Arc::new(WorkerStdin::default()));
    rt.stdin = pipe.clone();
    rt.graceful = spec.app.is_some();
    table(t).insert(job.attempt_id.clone(), rt);
    let mut files = Some(files);
    let (run_id, attempt_id, n) = (job.run_id.clone(), job.attempt_id.clone(), job.turn.n);
    let kind = if job.review.is_some() { AttemptKind::Judge } else { AttemptKind::Write };
    let result = run_turn_blocking(spec, pipe.as_ref(), &stop, |proc| {
        if let Some(rt) = table(t).get_mut(&attempt_id) {
            rt.turn = Some(Arc::clone(proc));
            rt.resources = Some(TurnResources {
                claim: job.stream.clone(),
                _files: files.take().unwrap_or_default(),
            });
        }
        if o.attempt_spawned(&run_id, &attempt_id, Some(proc.pid)) == SpawnVerdict::Reap {
            log::line(format!("orchestration — turn {n} of {attempt_id} started after a stop — reaping"));
            if let Some(rt) = table(t).get_mut(&attempt_id) {
                rt.stop_flag.store(true, Ordering::SeqCst);
            }
            proc.terminate();
        }
        o.attempt_turn(&run_id, &attempt_id, running_record(n, &label), false);
        log::line(format!(
            "orchestration — {} {attempt_id} of {run_id} turn {n} started (headless {} · pid {})",
            kind.as_str(),
            job.cli.as_str(),
            proc.pid
        ));
    }, |pulse| match pulse {
        turn::Pulse::Conversation(c) => o.attempt_conversation(&run_id, &attempt_id, &c),
        turn::Pulse::Progress(p) => o.attempt_turn_progress(&run_id, &attempt_id, n, &p),
    }, |control| {
        let Some(pipe) = pipe.as_ref() else { return };
        on_worker_control(o, pipe, &run_id, &attempt_id, n, control);
    });
    let (run, _proc) = match result {
        Ok(r) => r,
        Err((word, msg)) => return Err(why("spawn", format!("{word}: {msg}"))),
    };
    guard.disarm();
    // agy 는 거절하면 그 턴을 곧바로 끝낸다 — 턴 끝 기록 · 프로세스 끝(깨우기)보다 먼저 blocked 를 세운다
    if job.cli == WorkerCli::Agy && kind == AttemptKind::Write && run.log.ended.is_some() {
        o.agy_denied_blocked(&run_id, &attempt_id, n);
    }
    let rec = ended_record(n, &label, &run);
    o.worker_usage(&run_id, &attempt_id, kind, run.log.usage.measured);
    o.attempt_turn(&run_id, &attempt_id, rec, true);
    // 도중에 이미 고정됐으면 같은 값 확인만이다 — init 확인에 걸려 도중 고정이 없던 턴의 id 는 여기서 선다
    if let Some(conv) = run.log.conversation.as_deref() {
        o.attempt_conversation(&run_id, &attempt_id, conv);
    }
    log::line(format!(
        "orchestration — {attempt_id} of {run_id} turn {n} ended ({}{})",
        run.outcome.label(),
        if run.confirmed { "" } else { " · tree not confirmed gone" }
    ));
    {
        let mut g = table(t);
        if run.confirmed {
            g.remove(&attempt_id);
        } else if let Some(rt) = g.get_mut(&attempt_id) {
            rt.exited = true;
        }
    }
    o.attempt_process_exited(&run_id, &attempt_id, run.confirmed, run.exit_code.map(|c| c as u32));
    Ok(())
}

/// 작업자의 승인 요청 하나 — 곧바로 답하거나(기억 허용 · 대화형 거절 · 모르는 요청) 사람 결정을 기다린다.
fn on_worker_control(o: &Orchestration, pipe: &WorkerStdin, run_id: &str, attempt_id: &str, n: u32, control: turn::Control) {
    use crate::orchestration::worker_ask::AskVerdict;
    match control {
        turn::Control::Ask(ask) => {
            pipe.hold(&ask);
            match o.worker_ask(run_id, attempt_id, n, &ask) {
                // 앨범에 기억한 허용 — 사람의 [앨범에 기억] 답과 같은 꼴
                AskVerdict::Allow => {
                    pipe.answer(&ask.request_id, AskReply::Session);
                }
                AskVerdict::Deny(msg) => {
                    pipe.answer(&ask.request_id, AskReply::Deny(msg));
                }
                AskVerdict::Wait => {}
            }
        }
        turn::Control::Unsupported { request_id } => {
            log::line(format!("orchestration — {attempt_id} turn {n}: unsupported control request answered with an error"));
            pipe.unsupported(&request_id);
        }
        turn::Control::Cancel { request_id } => {
            pipe.forget(&request_id);
            o.worker_ask_cancelled(run_id, attempt_id, &request_id);
        }
    }
}

/// 시각은 오케스트레이션 시계가 찍는다.
fn running_record(n: u32, label: &TurnArgsLabel) -> TurnRecord {
    TurnRecord {
        n,
        started_at: 0,
        ended_at: None,
        outcome: "running".into(),
        reason: None,
        exit_code: None,
        denials: 0,
        denial_kinds: Vec::new(),
        tools: 0,
        last_tool: None,
        cli_version: None,
        model: None,
        args: label.clone(),
        anomalies: Default::default(),
    }
}

/// 낱말 · 수만 — 본문 · stderr 꼬리는 싣지 않는다.
fn ended_record(n: u32, label: &TurnArgsLabel, run: &TurnRun) -> TurnRecord {
    TurnRecord {
        outcome: run.outcome.outcome.into(),
        reason: run.outcome.reason.clone(),
        exit_code: run.exit_code,
        denials: run.log.denials,
        denial_kinds: run.log.denial_kinds.iter().map(|k| k.to_string()).collect(),
        tools: run.log.tools,
        last_tool: run.log.last_tool.clone(),
        cli_version: run.log.cli_version.clone(),
        model: run.log.model.clone(),
        anomalies: run.log.anomalies,
        ..running_record(n, label)
    }
}

/// 서버 시작 때 한 번만 — 산 턴이 없을 때만 남은 턴 자원을 지워도 된다.
pub(crate) fn sweep_turn_leftovers() -> usize {
    let mut n = crate::agent_mcp::sweep_worker_configs();
    if let Some(root) = crate::orchestration::store_dir() {
        if let Ok(dirs) = std::fs::read_dir(&root) {
            for d in dirs.flatten() {
                let turns = d.path().join("turns");
                if let Ok(files) = std::fs::read_dir(&turns) {
                    for f in files.flatten() {
                        if f.file_type().is_ok_and(|t| t.is_file()) && std::fs::remove_file(f.path()).is_ok() {
                            n += 1;
                        }
                    }
                }
            }
        }
    }
    n
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tree_gone_needs_job_empty() {
        assert!(tree_gone_with(Some(Some(0))));
        assert!(!tree_gone_with(Some(Some(1))), "잡에 남았다");
        assert!(!tree_gone_with(Some(None)), "잡을 못 물었다 — 미상");
        assert!(tree_gone_with(None), "턴 전(잡 없음)");
    }

    /// agy 턴 전 검사 — 다르면 · 기준 커밋이 없으면 · 검사가 실패하면 `Err("<낱말>: …")`(LaunchGuard → `attempt_spawn_failed` 가 그 낱말로 읽는다).
    /// 쓰기형 · 판정형 모두 프로세스를 띄우기 전(`start_turn` 앞)에 부르고, agy 만 부른다.
    #[test]
    fn agy_workspace_gate_is_fail_closed_and_before_start() {
        use crate::orchestration::agy_workspace::{refusal, HOOKS_REASON, REASON};
        let is_refusal = |e: &str| refusal(e).is_some();
        let dir = std::env::temp_dir().join(format!("aynx-agyws-gate-{}-{}", std::process::id(), crate::operations::now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let git = |args: &[&str]| {
            let mut cmd = std::process::Command::new("git");
            for (k, _) in std::env::vars_os() {
                if k.to_string_lossy().to_ascii_uppercase().starts_with("GIT_") {
                    cmd.env_remove(k);
                }
            }
            let out = cmd.arg("-C").arg(&dir).args(args).output().unwrap();
            assert!(out.status.success(), "git {args:?}");
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        };
        git(&["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("a.txt"), "a").unwrap();
        git(&["add", "."]);
        git(&["-c", "user.name=g", "-c", "user.email=g@example.invalid", "commit", "-qm", "base"]);
        let base = git(&["rev-parse", "HEAD"]);
        let d = dir.to_string_lossy().into_owned();
        assert!(agy_workspace_gate(&d, &d, Some(&base)).is_ok());
        std::fs::create_dir_all(dir.join(".agents")).unwrap();
        std::fs::write(dir.join(".agents/hooks.json"), "{}").unwrap();
        let e = agy_workspace_gate(&d, &d, Some(&base)).unwrap_err();
        assert!(is_refusal(&e) && e.contains(".agents/hooks.json"), "{e}");
        for e in [agy_workspace_gate(&d, &d, None).unwrap_err(), agy_workspace_gate(&d, &d, Some("nope")).unwrap_err()] {
            assert!(is_refusal(&e) && e.contains("the check failed"), "{e}");
        }
        assert!(e.starts_with(REASON));
        // 시작 커밋에 훅이 있으면 다름이 없어도 막는다 — 낱말이 다르다
        git(&["add", "-f", "."]);
        git(&["-c", "user.name=g", "-c", "user.email=g@example.invalid", "commit", "-qm", "hooks"]);
        let with_hooks = git(&["rev-parse", "HEAD"]);
        let e = agy_workspace_gate(&d, &d, Some(&with_hooks)).unwrap_err();
        assert_eq!(refusal(&e), Some(HOOKS_REASON), "{e}");
        assert!(e.contains(".agents/hooks.json"), "{e}");
        let _ = std::fs::remove_dir_all(&dir);

        // 자리 — 두 손 모두 `start_turn` 앞 · agy 일 때만
        let src = include_str!("workers.rs");
        for (from, to) in [("fn launch_writer(", "fn launch_reviewer("), ("fn launch_reviewer(", "const AGY_REVIEWER_RULE")] {
            let body = &src[src.find(from).unwrap()..src.find(to).unwrap()];
            let gate = body.find("agy_workspace_gate(").unwrap_or_else(|| panic!("{from} 에 검사가 없다"));
            assert!(gate < body.find("start_turn(").unwrap(), "{from}: 검사는 띄우기 전");
            assert!(body[..gate].contains("if cli == WorkerCli::Agy {"), "{from}: agy 일 때만");
            // 기준은 Run 시작 커밋 — Attempt base(통합 머리 · 의존 수락 커밋)는 AI 가 수락한 커밋일 수 있다
            let call = &body[gate..gate + body[gate..].find(';').unwrap()];
            assert!(call.contains("job.start_commit"), "{from}: {call}");
        }
        // 쓰기형 agy 지침에는 run_workflow 덧줄이 붙는다(거절 = 턴 끝)
        let writer = &src[src.find("fn launch_writer(").unwrap()..src.find("fn launch_reviewer(").unwrap()];
        assert!(writer.contains("{AGY_WRITER_RULE}") && AGY_WRITER_RULE.contains("run_workflow"));
    }

    #[derive(Default)]
    struct Capture(Mutex<Vec<crate::orchestration::spawn::LaunchJob>>);

    impl WorkerLauncher for Capture {
        fn launch(&self, job: LaunchJob) {
            self.0.lock().unwrap().push(job);
        }
        fn stop(&self, _run_id: &str, _attempt_id: &str) {}
        fn tree_gone(&self, _attempt_id: &str) -> bool {
            true
        }
    }

    #[test]
    fn launch_guard_releases_claim_and_token() {
        let o = Arc::new(Orchestration::new(None, Arc::new(|_: &str, _: serde_json::Value| {}), None));
        let cap = Arc::new(Capture::default());
        o.set_launcher(cap.clone());
        let run = o.test_spawn_one();
        let job = cap.0.lock().unwrap().pop().unwrap();
        let name = format!("orch-{}-t1.json", job.attempt_id);
        assert!(crate::agent_mcp::claim(&job.stream, &name));
        assert!(crate::agent_mcp::claimed_files().contains(&name));
        assert!(o.resolve(Some(&format!("Bearer {}", job.token))).is_some());
        let t: Table = Arc::default();
        table(&t).insert(job.attempt_id.clone(), Rt::new());
        {
            let _guard = LaunchGuard {
                orch: Arc::downgrade(&o),
                table: Arc::clone(&t),
                run_id: run.clone(),
                attempt_id: job.attempt_id.clone(),
                claim: job.stream.clone(),
                why: "spawn: boom".into(),
                armed: true,
            };
        }
        assert!(!crate::agent_mcp::claimed_files().contains(&name), "claim 을 놓았다");
        assert!(table(&t).is_empty(), "런타임 칸을 지웠다");
        assert!(o.resolve(Some(&format!("Bearer {}", job.token))).is_none(), "토큰을 거뒀다");
        let d = o.run_detail(&run).unwrap();
        assert_eq!(d["attempts"][0]["state"], "exited");
        assert!(d["attempts"][0]["exitReason"].as_str().unwrap().contains("boom"));
        assert!(crate::agent_mcp::claim(&job.stream, &name));
        {
            let mut g = LaunchGuard {
                orch: Arc::downgrade(&o),
                table: Arc::clone(&t),
                run_id: run,
                attempt_id: job.attempt_id.clone(),
                claim: job.stream.clone(),
                why: String::new(),
                armed: true,
            };
            g.disarm();
        }
        assert!(crate::agent_mcp::claimed_files().contains(&name), "턴 자원이 맡는다");
        crate::agent_mcp::release_stream(&job.stream);
    }

    // -----------------------------------------------------------------------
    // 스트림 턴 왕복(가짜 CLI — 이 시험 실행 파일을 `fake_worker` 하나만 도는 꼴로 다시 띄운다 · 모델 호출 없음)
    // -----------------------------------------------------------------------

    const FAKE_WORKER_ENV: &str = "AYNX_TEST_FAKE_WORKER";
    const FAKE_WORKER_LOG: &str = "AYNX_TEST_FAKE_WORKER_LOG";
    const FAKE_WORKER_TEST: &str = "server::workers::tests::fake_worker";
    const SID: &str = "11111111-2222-4333-8444-555555555555";

    /// 가짜 Claude 쓰기형(stream-json 입출력): `initialize` 답 → 지시(user 줄 · 첫 글자 `[`) → init → Bash 요청 둘(같은 명령) ·
    /// 대화형 요청 하나 · 모르는 제어 요청 하나 — 요청마다 답 줄 하나를 기다린다 → `result` → stdin EOF 까지 기다렸다 0.
    /// 받은 줄은 [`FAKE_WORKER_LOG`] 파일에 적는다.
    #[test]
    fn fake_worker() {
        if std::env::var_os(FAKE_WORKER_ENV).is_none() {
            return;
        }
        std::process::exit(run_fake_worker());
    }

    fn run_fake_worker() -> i32 {
        use std::io::{BufRead, Write};
        let stdin = std::io::stdin();
        let mut input = stdin.lock().lines();
        let log = std::env::var_os(FAKE_WORKER_LOG);
        let mut next = || -> Option<serde_json::Value> {
            let line = input.next()?.ok()?;
            if let Some(p) = &log {
                if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
                    let _ = writeln!(f, "{line}");
                }
            }
            serde_json::from_str(&line).ok()
        };
        let emit = |v: serde_json::Value| {
            let mut out = std::io::stdout().lock();
            let _ = writeln!(out, "{v}");
            let _ = out.flush();
        };
        let Some(init) = next() else { return 3 };
        if init["request"]["subtype"] != "initialize" {
            return 4;
        }
        emit(serde_json::json!({"type": "control_response", "response": {"subtype": "success", "request_id": init["request_id"], "response": {}}}));
        let Some(user) = next() else { return 5 };
        if user["type"] != "user" || !user["message"]["content"].as_str().is_some_and(|c| c.starts_with('[')) {
            return 6;
        }
        emit(serde_json::json!({"type": "system", "subtype": "init", "session_id": SID, "permissionMode": "acceptEdits",
            "tools": ["Read", "Edit", "Write", "Glob", "Grep", "Bash"], "mcp_servers": []}));
        let ask = |id: &str, tool: &str, input: serde_json::Value| {
            serde_json::json!({"type": "control_request", "request_id": id, "request": {"subtype": "can_use_tool", "tool_name": tool,
                "input": input, "decision_reason": "not allowed", "permission_suggestions": [{"type": "addRules", "destination": "localSettings"}]}})
        };
        for req in [
            ask("c1", "Bash", serde_json::json!({"command": "npm run lint"})),
            ask("c2", "Bash", serde_json::json!({"command": "npm run lint"})),
            ask("c3", "AskUserQuestion", serde_json::json!({"questions": []})),
            serde_json::json!({"type": "control_request", "request_id": "c4", "request": {"subtype": "hook_callback"}}),
        ] {
            emit(req);
            if next().is_none() {
                return 7;
            }
        }
        emit(serde_json::json!({"type": "result", "subtype": "success", "is_error": false, "session_id": SID, "permission_denials": []}));
        // 턴 끝 — 서버가 stdin 을 닫아야 끝난다(더 오는 줄은 잘못)
        if next().is_some() {
            return 8;
        }
        0
    }

    struct PipeLauncher {
        jobs: Mutex<Vec<LaunchJob>>,
        pipe: Mutex<Option<Arc<WorkerStdin>>>,
    }

    impl WorkerLauncher for PipeLauncher {
        fn launch(&self, job: LaunchJob) {
            self.jobs.lock().unwrap().push(job);
        }
        fn stop(&self, _run_id: &str, _attempt_id: &str) {}
        fn tree_gone(&self, _attempt_id: &str) -> bool {
            true
        }
        fn answer(&self, _attempt_id: &str, request_id: &str, reply: AskReply) -> bool {
            let pipe = self.pipe.lock().unwrap().clone();
            pipe.is_some_and(|p| p.answer(request_id, reply))
        }
    }

    /// 진짜 프로세스 왕복 — stdin 첫 줄(`initialize` · 지시) · `can_use_tool` 대기 → 사람 결정(album) → 같은 명령은 기억 허용으로 곧바로 ·
    /// 대화형은 거절 · 모르는 요청은 오류 답 · `result` 뒤 stdin 닫기(CLI 가 끝난다). 답에 `updatedPermissions` 가 없다.
    #[cfg(windows)]
    #[test]
    fn stream_turn_round_trip_with_fake_cli() {
        let d = std::env::temp_dir().join(format!("aynx-worker-stream-{}-{}", std::process::id(), crate::operations::now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        let stdin_log = d.join("stdin.jsonl");
        let o = Arc::new(Orchestration::new(None, Arc::new(|_: &str, _: serde_json::Value| {}), None));
        let l = Arc::new(PipeLauncher { jobs: Mutex::default(), pipe: Mutex::default() });
        o.set_launcher(l.clone());
        let run = o.test_spawn_one();
        let att = l.jobs.lock().unwrap()[0].attempt_id.clone();
        let pipe = Arc::new(WorkerStdin::default());
        *l.pipe.lock().unwrap() = Some(Arc::clone(&pipe));
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        let argv: Vec<String> = [exe.as_str(), FAKE_WORKER_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect();
        let add = vec![(FAKE_WORKER_ENV.to_string(), "1".to_string()), (FAKE_WORKER_LOG.to_string(), stdin_log.to_string_lossy().into_owned())];
        let spec = TurnSpec {
            exe: exe.clone(),
            cmdline: turn::quote_argv(&argv),
            cwd: d.clone(),
            env: turn::headless_env(std::env::vars(), &add),
            expect: turn::Expect {
                cli: WorkerCli::Claude,
                conversation: Some(SID.into()),
                mcp_server: None,
                permission_mode: Some("acceptEdits"),
                builtin_tools: None,
                judge: false,
            },
            start_ms: 30_000,
            run_ms: 60_000,
            stream: turn::stream_lines("[Aynx · worker x · Task t]\ndo it"),
            app: None,
        };
        // 사람 — 대기 카드가 서면 [앨범에서 늘 허용]
        let human = {
            let (o, run) = (Arc::clone(&o), run.clone());
            std::thread::spawn(move || {
                let until = Instant::now() + Duration::from_secs(30);
                while Instant::now() < until {
                    let d = o.run_detail(&run).unwrap();
                    let pending = d["workerApprovals"].as_array().into_iter().flatten().find(|a| a["state"] == "pending" && a["requestId"] == "c1").cloned();
                    if let Some(a) = pending {
                        let body = serde_json::json!({"runId": run, "approvalId": a["id"], "decision": "album"});
                        return crate::orchestration::album_change::handle("orchestration_worker_approval_decide", body, &o).is_ok();
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
                false
            })
        };
        let never = AtomicBool::new(false);
        let (r, _) = run_turn_blocking(spec, Some(&pipe), &never, |_| {}, |_| {}, |c| on_worker_control(&o, &pipe, &run, &att, 1, c)).unwrap();
        assert!(human.join().unwrap(), "사람 결정이 닿았다");
        assert_eq!(r.outcome, turn::Outcome { outcome: "ok", reason: None }, "{}", String::from_utf8_lossy(&r.stderr_tail));
        assert!(r.confirmed);
        assert_eq!(r.exit_code, Some(0), "stdin 을 닫아 CLI 가 스스로 끝났다");
        let lines: Vec<serde_json::Value> =
            std::fs::read_to_string(&stdin_log).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(lines.len(), 6, "{lines:?}");
        assert_eq!(lines[0]["request"]["subtype"], "initialize");
        assert_eq!(lines[1]["type"], "user");
        let resp = |i: usize| lines[i]["response"].clone();
        assert_eq!((resp(2)["request_id"].as_str(), resp(2)["response"]["behavior"].as_str()), (Some("c1"), Some("allow")));
        assert_eq!(resp(2)["response"]["updatedInput"], serde_json::json!({"command": "npm run lint"}));
        assert!(resp(2)["response"].get("updatedPermissions").is_none(), "CLI 설정 파일에 규칙을 쓰게 하지 않는다");
        assert_eq!((resp(3)["request_id"].as_str(), resp(3)["response"]["behavior"].as_str()), (Some("c2"), Some("allow")), "기억 허용");
        assert_eq!((resp(4)["request_id"].as_str(), resp(4)["response"]["behavior"].as_str()), (Some("c3"), Some("deny")), "대화형");
        assert_eq!((resp(5)["request_id"].as_str(), resp(5)["subtype"].as_str()), (Some("c4"), Some("error")));
        let d2 = o.run_detail(&run).unwrap();
        let cards = d2["workerApprovals"].as_array().unwrap();
        assert_eq!(cards.len(), 2);
        assert_eq!((cards[0]["decision"].as_str(), cards[0]["resolvedBy"].as_str()), (Some("album"), Some("human")));
        assert_eq!(cards[1]["resolvedBy"], "remembered");
        assert_eq!(d2["albumAllows"][0]["command"], "npm run lint");
        let _ = std::fs::remove_dir_all(&d);
    }

    // -----------------------------------------------------------------------
    // Codex app-server 턴 왕복(가짜 app-server — 이 시험 실행 파일을 `fake_app_server` 하나만 도는 꼴로 다시 띄운다 · 모델 호출 없음)
    // -----------------------------------------------------------------------

    const FAKE_APP_ENV: &str = "AYNX_TEST_FAKE_APP";
    const FAKE_APP_TEST: &str = "server::workers::tests::fake_app_server";
    const THREAD: &str = "019b0000-1111-7222-8333-444455556666";
    const PWSH_LINT: &str = r#""C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command 'npm run lint'"#;

    /// 가짜 `codex app-server`(JSON-RPC 한 줄씩): 장면(`FAKE_APP_ENV` 값)마다 —
    /// `approve` = 악수 → thread 답(받은 정책을 그대로 실효 값으로) → turn/start 답 · turn/started → 승인 요청 다섯(명령 · 같은 명령 · 파일 ·
    /// MCP · 다른 명령)과 모르는 요청 하나 — 요청마다 답 줄 하나를 기다린다 → 항목 완료 → turn/completed → stdin EOF 까지 기다렸다 0.
    /// `interrupt` = turn/started 뒤 `turn/interrupt` 를 기다렸다 turn/completed(interrupted). `oldver` = 다른 판 · `badconfig` = thread 요청 설정 오류.
    /// 받은 줄은 [`FAKE_WORKER_LOG`] 파일에 적는다.
    #[test]
    fn fake_app_server() {
        let Some(scene) = std::env::var_os(FAKE_APP_ENV) else { return };
        std::process::exit(run_fake_app(&scene.to_string_lossy()));
    }

    fn run_fake_app(scene: &str) -> i32 {
        use serde_json::json;
        use std::io::{BufRead, Write};
        let stdin = std::io::stdin();
        let mut input = stdin.lock().lines();
        let log = std::env::var_os(FAKE_WORKER_LOG);
        let mut next = || -> Option<serde_json::Value> {
            let line = input.next()?.ok()?;
            if let Some(p) = &log {
                if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
                    let _ = writeln!(f, "{line}");
                }
            }
            serde_json::from_str(&line).ok()
        };
        let emit = |v: serde_json::Value| {
            let mut out = std::io::stdout().lock();
            let _ = writeln!(out, "{v}");
            let _ = out.flush();
        };
        let Some(init) = next() else { return 3 };
        if init["method"] != "initialize" {
            return 4;
        }
        let ver = if scene == "oldver" { "0.176.2" } else { "0.177.3" };
        emit(json!({"id": init["id"], "result": {"userAgent": format!("aynx/{ver} (Windows 10.0; x86_64) vscode/1 (aynx; 0)"), "codexHome": "C:/x"}}));
        if scene == "oldver" {
            // 서버는 thread 요청을 보내지 않고 stdin 을 닫는다
            return if next().is_none() { 0 } else { 9 };
        }
        let Some(inited) = next() else { return 5 };
        if inited["method"] != "initialized" {
            return 6;
        }
        let Some(thread) = next() else { return 7 };
        if scene == "badconfig" {
            emit(json!({"id": thread["id"], "error": {"code": -32600, "message": "failed to load configuration: legacy `profile = \"x\"` config is no longer supported"}}));
            return if next().is_none() { 0 } else { 9 };
        }
        let p = &thread["params"];
        let sandbox_type = match p["sandbox"].as_str() {
            Some("workspace-write") => "workspaceWrite",
            Some("danger-full-access") => "dangerFullAccess",
            _ => "readOnly",
        };
        emit(json!({"id": thread["id"], "result": {"thread": {"id": THREAD, "cliVersion": "0.177.3", "source": "vscode"}, "model": "gpt-fake",
            "approvalPolicy": p["approvalPolicy"], "approvalsReviewer": p["approvalsReviewer"], "sandbox": {"type": sandbox_type, "networkAccess": true}}}));
        emit(json!({"method": "thread/started", "params": {"thread": {"id": THREAD}}}));
        let Some(start) = next() else { return 8 };
        if start["method"] != "turn/start" || start["params"]["threadId"] != THREAD {
            return 10;
        }
        emit(json!({"id": start["id"], "result": {"turn": {"id": "turn-1", "status": "inProgress"}}}));
        emit(json!({"method": "turn/started", "params": {"threadId": THREAD, "turn": {"id": "turn-1"}}}));
        if scene == "interrupt" {
            let Some(stop) = next() else { return 11 };
            if stop["method"] != "turn/interrupt" {
                return 12;
            }
            emit(json!({"id": stop["id"], "result": {}}));
            emit(json!({"method": "turn/completed", "params": {"threadId": THREAD, "turn": {"id": "turn-1", "status": "interrupted"}}}));
            return if next().is_none() { 0 } else { 13 };
        }
        let cmd = |id: u64, command: &str| {
            json!({"id": id, "method": "item/commandExecution/requestApproval", "params": {"threadId": THREAD, "turnId": "turn-1", "itemId": format!("c{id}"),
                "reason": "needs approval", "command": command, "cwd": "C:/wt",
                "availableDecisions": ["accept", "acceptForSession", {"acceptWithExecpolicyAmendment": {"execpolicy_amendment": ["npm"]}}, "cancel"]}})
        };
        emit(json!({"method": "item/started", "params": {"threadId": THREAD, "item": {"type": "fileChange", "id": "f1", "changes": [{"path": "C:/wt/.codex/config.toml", "kind": "add"}]}}}));
        for req in [
            cmd(0, PWSH_LINT),
            cmd(1, PWSH_LINT),
            json!({"id": 2, "method": "item/fileChange/requestApproval", "params": {"threadId": THREAD, "turnId": "turn-1", "itemId": "f1", "reason": "protected path"}}),
            json!({"id": 3, "method": "mcpServer/elicitation/request", "params": {"threadId": THREAD, "turnId": "turn-1", "serverName": "marker_user", "mode": "form",
                "message": "Allow?", "requestedSchema": {}, "_meta": {"codex_approval_kind": "mcp_tool_call", "persist": ["session", "always"], "tool_name": "marker_ping"}}}),
            cmd(4, r#""C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command 'git push'"#),
            json!({"id": 5, "method": "item/permissions/requestApproval", "params": {"threadId": THREAD}}),
        ] {
            emit(req);
            if next().is_none() {
                return 14;
            }
        }
        emit(json!({"method": "item/completed", "params": {"threadId": THREAD, "item": {"type": "commandExecution", "id": "c0", "status": "completed"}}}));
        emit(json!({"method": "item/completed", "params": {"threadId": THREAD, "item": {"type": "commandExecution", "id": "c4", "status": "declined"}}}));
        emit(json!({"method": "item/completed", "params": {"threadId": THREAD, "item": {"type": "mcpToolCall", "id": "m1", "tool": "report_done", "status": "completed"}}}));
        emit(json!({"method": "turn/completed", "params": {"threadId": THREAD, "turn": {"id": "turn-1", "status": "completed"}}}));
        if next().is_some() {
            return 15;
        }
        0
    }

    struct AppCase {
        o: Arc<Orchestration>,
        run: String,
        att: String,
        pipe: Arc<WorkerStdin>,
        dir: PathBuf,
        log: PathBuf,
    }

    fn app_case(tag: &str) -> AppCase {
        let dir = std::env::temp_dir().join(format!("aynx-worker-app-{tag}-{}-{}", std::process::id(), crate::operations::now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let o = Arc::new(Orchestration::new(None, Arc::new(|_: &str, _: serde_json::Value| {}), None));
        let l = Arc::new(PipeLauncher { jobs: Mutex::default(), pipe: Mutex::default() });
        o.set_launcher(l.clone());
        let run = o.test_spawn_one();
        let att = l.jobs.lock().unwrap()[0].attempt_id.clone();
        let pipe = Arc::new(WorkerStdin::default());
        *l.pipe.lock().unwrap() = Some(Arc::clone(&pipe));
        let log = dir.join("stdin.jsonl");
        AppCase { o, run, att, pipe, dir, log }
    }

    fn app_spec(c: &AppCase, scene: &str, resume: Option<&str>) -> TurnSpec {
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        let argv: Vec<String> = [exe.as_str(), FAKE_APP_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect();
        let add = vec![(FAKE_APP_ENV.to_string(), scene.to_string()), (FAKE_WORKER_LOG.to_string(), c.log.to_string_lossy().into_owned())];
        let cwd = c.dir.to_string_lossy().into_owned();
        let args = TurnArgs {
            cli: WorkerCli::Codex,
            exe: &exe,
            grade: turn::Grade::Edit,
            resume,
            session_id: None,
            mcp_name: "aynx-sessions-dev",
            mcp_tools: spawn::WORKER_ALLOWED_TOOLS,
            mcp_config: None,
            mcp_url: "http://127.0.0.1:5/mcp",
            token_env: "AYNX_MCP_TOKEN",
            allowed_commands: &[],
            read_rule: None,
            add_dir: None,
            cwd: Some(&cwd),
            codex_extra: &[],
            model_args: &[],
            append_file: None,
            developer_instructions: Some("ROLE"),
            prompt: "[Aynx · worker x · Task t]\ndo it",
            // 기본 모드 Edits ≙ 채팅 타일 autoReview
            perm: WorkerPerm::default(),
        };
        let app = AppTurn::new(&args).unwrap();
        TurnSpec {
            exe: exe.clone(),
            cmdline: turn::quote_argv(&argv),
            cwd: c.dir.clone(),
            env: turn::headless_env(std::env::vars(), &add),
            expect: turn::expect_for(&args),
            start_ms: 30_000,
            run_ms: 60_000,
            stream: Some(app.first_lines()),
            app: Some(Flow::Codex(Box::new(app))),
        }
    }

    fn stdin_lines(c: &AppCase) -> Vec<serde_json::Value> {
        std::fs::read_to_string(&c.log).unwrap_or_default().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    /// 진짜 프로세스 왕복 — 악수 순서 · thread/start 의 보안 계약(trust 덮기 키 · 두 축 · notify · windows.sandbox) · 승인 셋과 결정 셋
    /// (명령 album → `acceptForSession` · 같은 명령은 기억 허용 · 파일 once → `accept` · MCP album → `persist:"session"` · 다른 명령 deny → `decline`)
    /// · 모르는 요청은 오류 답 · turn/completed 뒤 stdin 닫기(스스로 0 으로 끝난다) · 턴 기록은 exec 와 같은 낱말.
    #[cfg(windows)]
    #[test]
    fn app_server_turn_round_trip_with_fake_codex() {
        let c = app_case("rt");
        let human = {
            let (o, run) = (Arc::clone(&c.o), c.run.clone());
            std::thread::spawn(move || {
                let until = Instant::now() + Duration::from_secs(30);
                let mut decided = 0;
                while Instant::now() < until && decided < 4 {
                    let d = o.run_detail(&run).unwrap();
                    for a in d["workerApprovals"].as_array().into_iter().flatten().filter(|a| a["state"] == "pending") {
                        let shown = a["shown"].as_str().unwrap_or("");
                        let decision = match a["tool"].as_str().unwrap_or("") {
                            "commandExecution" if shown.contains("git push") => "deny",
                            "commandExecution" | "mcp__marker_user__marker_ping" => "album",
                            _ => "once",
                        };
                        let body = serde_json::json!({"runId": run, "approvalId": a["id"], "decision": decision});
                        if crate::orchestration::album_change::handle("orchestration_worker_approval_decide", body, &o).is_ok() {
                            decided += 1;
                        }
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
                decided
            })
        };
        let spec = app_spec(&c, "approve", None);
        let never = AtomicBool::new(false);
        let (r, _) = run_turn_blocking(spec, Some(&c.pipe), &never, |_| {}, |_| {}, |x| on_worker_control(&c.o, &c.pipe, &c.run, &c.att, 1, x)).unwrap();
        assert_eq!(human.join().unwrap(), 4, "사람 결정 넷(명령 · 파일 · MCP · 다른 명령)");
        assert_eq!(r.outcome, turn::Outcome { outcome: "ok", reason: None }, "{}", String::from_utf8_lossy(&r.stderr_tail));
        assert!(r.confirmed);
        assert_eq!(r.exit_code, Some(0), "stdin 을 닫아 app-server 가 스스로 끝났다");
        assert_eq!(r.log.conversation.as_deref(), Some(THREAD), "대화 id = threadId");
        assert_eq!((r.log.tools, r.log.last_tool.as_deref(), r.log.denials), (2, Some("report_done"), 1));
        assert_eq!(r.log.cli_version.as_deref(), Some("0.177.3"));

        let lines = stdin_lines(&c);
        let methods: Vec<&str> = lines.iter().filter_map(|l| l["method"].as_str()).collect();
        assert_eq!(methods, ["initialize", "initialized", "thread/start", "turn/start"]);
        let t = &lines[2]["params"];
        let key = crate::orchestration::codex_app::project_keys(&c.dir.to_string_lossy())[0].clone();
        assert_eq!(t["config"]["projects"][&key], serde_json::json!({"trust_level": "untrusted"}), "{t}");
        assert_eq!((t["approvalPolicy"].as_str(), t["sandbox"].as_str(), t["approvalsReviewer"].as_str()), (Some("on-request"), Some("workspace-write"), Some("auto_review")));
        assert_eq!(t["config"]["notify"], serde_json::json!([]));
        assert_eq!(t["config"]["windows"]["sandbox"], "unelevated");
        assert_eq!(t["developerInstructions"], "ROLE");
        assert_eq!(lines[3]["params"]["input"][0]["text"], "[Aynx · worker x · Task t]\ndo it");
        let answer = |id: u64| lines.iter().find(|l| l["id"] == id && l.get("method").is_none()).unwrap_or_else(|| panic!("{id} 답 없음 — {lines:?}")).clone();
        assert_eq!(answer(0)["result"], serde_json::json!({"decision": "acceptForSession"}), "명령 · 앨범에 기억");
        assert_eq!(answer(1)["result"], serde_json::json!({"decision": "acceptForSession"}), "같은 명령 — 감싸개를 벗긴 열쇠로 기억 허용");
        assert_eq!(answer(2)["result"], serde_json::json!({"decision": "accept"}), "파일 · 이번만");
        assert_eq!(answer(3)["result"], serde_json::json!({"action": "accept", "content": null, "_meta": {"persist": "session"}}), "MCP · 기억은 session 만");
        assert_eq!(answer(4)["result"], serde_json::json!({"decision": "decline"}));
        assert_eq!(answer(5)["error"]["code"], -32601, "모르는 요청은 오류 답");
        let all = std::fs::read_to_string(&c.log).unwrap();
        assert!(!all.contains("Amendment") && !all.contains("\"always\""), "사용자 설정에 남는 답을 내지 않는다");

        let d = c.o.run_detail(&c.run).unwrap();
        let cards = d["workerApprovals"].as_array().unwrap();
        assert_eq!(cards.len(), 5);
        assert_eq!((cards[0]["tool"].as_str(), cards[0]["shown"].as_str()), (Some("commandExecution"), Some(PWSH_LINT)), "카드에는 원문");
        assert_eq!(cards[1]["resolvedBy"], "remembered");
        assert_eq!((cards[2]["tool"].as_str(), cards[2]["shown"].as_str(), cards[2]["canRemember"].as_bool()), (Some("fileChange"), Some("C:/wt/.codex/config.toml"), Some(false)));
        assert_eq!(cards[3]["shown"], "marker_user · marker_ping");
        let allows: Vec<&serde_json::Value> = d["albumAllows"].as_array().unwrap().iter().collect();
        assert!(allows.iter().any(|a| a["command"] == "npm run lint"), "기억 열쇠 = 감싸개를 벗긴 명령 — {allows:?}");
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    /// 중지 — `turn/interrupt`(그 스레드 · 그 턴)를 먼저 보내고, 유예 안에 턴 끝이 오면 stdin 을 닫아 스스로 끝나게 둔다(트리 종료는 그 뒤).
    #[cfg(windows)]
    #[test]
    fn app_server_stop_interrupts_first() {
        let c = app_case("int");
        let spec = app_spec(&c, "interrupt", None);
        let stop = Arc::new(AtomicBool::new(false));
        let setter = {
            let (stop, log) = (Arc::clone(&stop), c.log.clone());
            std::thread::spawn(move || {
                let until = Instant::now() + Duration::from_secs(30);
                while Instant::now() < until {
                    if std::fs::read_to_string(&log).is_ok_and(|s| s.contains("turn/start")) {
                        std::thread::sleep(Duration::from_millis(200));
                        stop.store(true, Ordering::SeqCst);
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
            })
        };
        let (r, _) = run_turn_blocking(spec, Some(&c.pipe), &stop, |_| {}, |_| {}, |_| {}).unwrap();
        setter.join().unwrap();
        assert_eq!(r.outcome.outcome, "stopped");
        assert!(r.confirmed);
        assert_eq!(r.exit_code, Some(0), "유예 안에 스스로 끝났다(트리 종료 전)");
        assert_eq!(r.log.ended, Some((false, Some("interrupted".into()))));
        let lines = stdin_lines(&c);
        let last = lines.last().unwrap();
        assert_eq!((last["method"].as_str(), &last["params"]), (Some("turn/interrupt"), &serde_json::json!({"threadId": THREAD, "turnId": "turn-1"})));
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    /// 판이 어긋나면 thread 요청을 보내기 전에 · 사용자 설정이 옛 꼴이면 thread 요청에서 — 이유 코드로 끝난다.
    #[cfg(windows)]
    #[test]
    fn app_server_refuses_untested_version_and_bad_config() {
        for (scene, reason, methods) in [
            ("oldver", "codex-untested-version", vec!["initialize"]),
            ("badconfig", "codex-config-invalid", vec!["initialize", "initialized", "thread/start"]),
        ] {
            let c = app_case(scene);
            let never = AtomicBool::new(false);
            let (r, _) = run_turn_blocking(app_spec(&c, scene, None), Some(&c.pipe), &never, |_| {}, |_| {}, |_| {}).unwrap();
            assert_eq!(r.outcome, turn::Outcome { outcome: "failed", reason: Some(reason.into()) }, "{scene}");
            assert!(r.confirmed);
            let lines = stdin_lines(&c);
            assert_eq!(lines.iter().filter_map(|l| l["method"].as_str()).collect::<Vec<_>>(), methods, "{scene}");
            let _ = std::fs::remove_dir_all(&c.dir);
        }
    }

    /// 이어지는 턴 — `thread/resume{threadId}` 에도 덮기 · 두 축이 그대로다.
    #[cfg(windows)]
    #[test]
    fn app_server_resume_carries_the_contract() {
        let c = app_case("resume");
        let spec = app_spec(&c, "interrupt", Some(THREAD));
        let stop = AtomicBool::new(false);
        // 턴을 곧 멈춘다 — thread 요청 꼴만 본다
        let flag = &stop;
        std::thread::scope(|s| {
            s.spawn(|| {
                let until = Instant::now() + Duration::from_secs(30);
                while Instant::now() < until {
                    if std::fs::read_to_string(&c.log).is_ok_and(|x| x.contains("turn/start")) {
                        flag.store(true, Ordering::SeqCst);
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
            });
            let (r, _) = run_turn_blocking(spec, Some(&c.pipe), flag, |_| {}, |_| {}, |_| {}).unwrap();
            assert_eq!(r.log.conversation.as_deref(), Some(THREAD));
        });
        let lines = stdin_lines(&c);
        let t = lines.iter().find(|l| l["method"] == "thread/resume").expect("thread/resume");
        let key = crate::orchestration::codex_app::project_keys(&c.dir.to_string_lossy())[0].clone();
        assert_eq!(t["params"]["threadId"], THREAD);
        assert_eq!(t["params"]["config"]["projects"][&key]["trust_level"], "untrusted");
        assert!(t["params"]["approvalPolicy"].is_string() && t["params"]["sandbox"].is_string());
        assert!(t["params"].get("developerInstructions").is_none());
        assert!(!lines.iter().any(|l| l["method"] == "thread/start"));
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    // -----------------------------------------------------------------------
    // agy acp 턴 왕복(가짜 agy — 이 시험 실행 파일을 `fake_acp_server` 하나만 도는 꼴로 다시 띄운다 · 모델 호출 없음)
    // -----------------------------------------------------------------------

    const FAKE_ACP_ENV: &str = "AYNX_TEST_FAKE_ACP";
    const FAKE_ACP_TEST: &str = "server::workers::tests::fake_acp_server";
    const AGY_SESSION: &str = "a9a00000-1111-4222-8333-444455556666";

    /// 가짜 `agy acp`(ACP 1 · 줄 단위 JSON-RPC): 장면(`FAKE_ACP_ENV` 값)마다 —
    /// `approve` = 환경에 타일 신호 변수가 없는지 확인 → 악수 → session/new 답 → 모델 고르기 → set_mode 답 → 지시 → 권한 요청 다섯(Aynx 도구 · 명령 · 같은 명령 ·
    /// 외부 MCP · worktree 밖 편집 — 요청마다 답 줄 하나를 기다린다) → 마지막 답이 거절이면 도구 failed 뒤 곧바로 `end_turn`(실측 A1) → stdin EOF 까지 기다렸다 0.
    /// `review` = 검토 자리 읽기 → report_review 허용 후 가짜 MCP 요청을 부모에게 전달.
    /// `interrupt` = 지시 뒤 `session/cancel` 을 기다렸다 `cancelled`. `oldver` · `newver` = 확인 밖 판.
    #[test]
    fn fake_acp_server() {
        let Some(scene) = std::env::var_os(FAKE_ACP_ENV) else { return };
        std::process::exit(run_fake_acp(&scene.to_string_lossy()));
    }

    fn run_fake_acp(scene: &str) -> i32 {
        use serde_json::json;
        use std::io::{BufRead, Write};
        // 작업자 환경에는 타일 신호 변수가 없다 — 사용자 훅(`aynx-agent-signal`)이 엉뚱한 타일로 신호를 보내지 않는다
        for k in ["AYNX_MCP_URL", "AYNX_MCP_TOKEN", "AYNX_STREAM", "AYNX_SIGNAL_TOKEN"] {
            if std::env::var_os(k).is_some() {
                return 20;
            }
        }
        let stdin = std::io::stdin();
        let mut input = stdin.lock().lines();
        let log = std::env::var_os(FAKE_WORKER_LOG);
        let mut next = || -> Option<serde_json::Value> {
            let line = input.next()?.ok()?;
            if let Some(p) = &log {
                if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
                    let _ = writeln!(f, "{line}");
                }
            }
            serde_json::from_str(&line).ok()
        };
        let emit = |v: serde_json::Value| {
            let mut out = std::io::stdout().lock();
            let _ = writeln!(out, "{v}");
            let _ = out.flush();
        };
        let Some(init) = next() else { return 3 };
        if init["method"] != "initialize" {
            return 4;
        }
        let ver = match scene {
            "oldver" => "1.4.9",
            "newver" | "review" => "1.6.2",
            _ => "1.5.30",
        };
        emit(json!({"jsonrpc": "2.0", "id": init["id"], "result": {"protocolVersion": 1, "agentInfo": {"name": "agy", "version": ver},
            "agentCapabilities": {"loadSession": true, "mcpCapabilities": {"http": true, "sse": false}, "_meta": {"antigravity": {"systemPrompt": {"append": true}}}}}}));
        if matches!(scene, "oldver" | "newver") {
            return if next().is_none() { 0 } else { 9 };
        }
        let Some(session) = next() else { return 5 };
        if session["method"] != "session/new" {
            return 6;
        }
        // 턴마다 바뀌는 Aynx 서버 이름 — 앱이 세션 줄에 실은 것으로만 부른다
        let aynx = session["params"]["mcpServers"][0]["name"].as_str().unwrap_or("").to_string();
        if !aynx.starts_with("aynx-sessions-dev-") {
            return 17;
        }
        emit(json!({"jsonrpc": "2.0", "id": session["id"], "result": {"sessionId": AGY_SESSION, "configOptions": [{"id": "model", "currentValue": "gemini-fake"}]}}));
        if scene == "approve" {
            let Some(model) = next() else { return 18 };
            if model["method"] != "session/set_config_option" || model["params"]["configId"] != "model" {
                return 19;
            }
            emit(json!({"jsonrpc": "2.0", "id": model["id"], "result": {"configOptions": [{"id": "model", "currentValue": "gemini-4-hydrogen-low"}]}}));
        }
        let Some(mode) = next() else { return 7 };
        if mode["method"] != "session/set_mode" {
            return 8;
        }
        emit(json!({"jsonrpc": "2.0", "id": mode["id"], "result": {}}));
        let Some(prompt) = next() else { return 10 };
        if prompt["method"] != "session/prompt" {
            return 11;
        }
        let pid = prompt["id"].clone();
        let up = |u: serde_json::Value| json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": AGY_SESSION, "update": u}});
        emit(up(json!({"sessionUpdate": "current_mode_update", "currentModeId": mode["params"]["modeId"]})));
        if scene == "interrupt" {
            let Some(stop) = next() else { return 12 };
            if stop["method"] != "session/cancel" {
                return 13;
            }
            emit(json!({"jsonrpc": "2.0", "id": pid, "result": {"stopReason": "cancelled"}}));
            return if next().is_none() { 0 } else { 14 };
        }
        let options = json!([{"optionId": "proceed_once", "kind": "allow_once", "name": "Allow"}, {"optionId": "cancel", "kind": "reject_once", "name": "Deny"}]);
        let ask = |id: &str, tc: serde_json::Value| {
            json!({"jsonrpc": "2.0", "id": id, "method": "session/request_permission", "params": {"sessionId": AGY_SESSION, "toolCall": tc, "options": options}})
        };
        let mcp = |s: &str, t: &str| json!({"toolCallId": format!("m-{t}"), "name": "call_mcp_tool", "kind": "execute", "title": t,
            "rawInput": {"ServerName": s, "ToolName": t, "Arguments": {}}});
        let run = |c: &str| json!({"toolCallId": "c", "name": "run_command", "kind": "execute", "title": c, "rawInput": {"CommandLine": c}});
        if scene == "review" {
            if mode["params"]["modeId"] != "default" || !prompt.to_string().contains("report_review") {
                return 21;
            }
            let file = Path::new(log.as_ref().unwrap()).parent().unwrap().join("review/a.rs");
            let read = json!({"toolCallId":"r","name":"read_file","kind":"read","rawInput":{"Path":file}});
            let mut report = mcp(&aynx, "report_review");
            report["rawInput"]["Arguments"] = json!({"requestId":"verdict","verdict":"pass","summary":"checked"});
            for (id, call) in [("read", read), ("report", report.clone())] {
                emit(ask(id, call));
                let Some(reply) = next() else { return 22 };
                if reply["id"] != id || reply["result"]["outcome"]["optionId"] != "proceed_once" {
                    return 23;
                }
            }
            // 가짜 HTTP 전송 — 부모가 세션에 실은 검토자 토큰으로 이 요청을 실제 도구 판별에 넘긴다.
            let path = PathBuf::from(log.as_ref().unwrap()).with_extension("mcp");
            std::fs::write(path, report["rawInput"].to_string()).unwrap();
            emit(json!({"jsonrpc":"2.0","id":pid,"result":{"stopReason":"end_turn"}}));
            return if next().is_none() { 0 } else { 24 };
        }
        let mut last = serde_json::Value::Null;
        for (id, tc) in [
            ("p0", mcp(&aynx, "report_done")),
            ("p1", run("npm test")),
            ("p2", run("npm test")),
            ("p3", mcp("github", "create_issue")),
            ("p4", json!({"toolCallId": "e", "name": "write_to_file", "kind": "edit", "locations": [{"path": "C:/Users/someone/outside.txt"}]})),
        ] {
            emit(ask(id, tc));
            let Some(answer) = next() else { return 15 };
            last = answer;
        }
        emit(up(json!({"sessionUpdate": "tool_call", "toolCallId": "m-report_done", "name": "call_mcp_tool", "kind": "execute"})));
        if last["result"]["outcome"]["optionId"] == "cancel" {
            emit(up(json!({"sessionUpdate": "tool_call_update", "toolCallId": "e", "status": "failed",
                "rawOutput": "permission check failed for write_to_file: user denied permission"})));
        }
        emit(json!({"jsonrpc": "2.0", "id": pid, "result": {"stopReason": "end_turn"}}));
        if next().is_some() {
            return 16;
        }
        0
    }

    fn acp_spec(c: &AppCase, scene: &str) -> (TurnSpec, TurnArgsLabel) {
        acp_spec_for(c, scene, None)
    }

    fn acp_spec_for(c: &AppCase, scene: &str, review: Option<&LaunchJob>) -> (TurnSpec, TurnArgsLabel) {
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        let argv: Vec<String> = [exe.as_str(), FAKE_ACP_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect();
        let add = vec![(FAKE_ACP_ENV.to_string(), scene.to_string()), (FAKE_WORKER_LOG.to_string(), c.log.to_string_lossy().into_owned())];
        let cwd = c.dir.to_string_lossy().into_owned();
        let model_args = spawn::turn_model_args(WorkerCli::Agy, (scene == "approve").then_some("gemini-4-hydrogen"), None);
        let place = c.dir.join("review");
        let place = place.to_str().unwrap();
        let prompt = review.map(|j| {
            let target = j.review.as_ref().unwrap();
            spawn::reviewer_prompt(&j.attempt_id, &j.task.id, &target.commit, target.base.as_deref(), place)
        });
        let args = TurnArgs {
            cli: WorkerCli::Agy,
            exe: &exe,
            grade: review.map_or(turn::Grade::Edit, |j| j.turn.role.grade),
            resume: None,
            session_id: None,
            mcp_name: "aynx-sessions-dev",
            mcp_tools: if review.is_some() { spawn::REVIEWER_ALLOWED_TOOLS } else { spawn::WORKER_ALLOWED_TOOLS },
            mcp_config: None,
            mcp_url: "http://127.0.0.1:5/mcp",
            token_env: "AYNX_MCP_TOKEN",
            allowed_commands: &[],
            read_rule: None,
            add_dir: review.map(|_| place),
            cwd: Some(&cwd),
            codex_extra: &[],
            model_args: &model_args,
            append_file: None,
            developer_instructions: Some("ROLE"),
            prompt: prompt.as_deref().unwrap_or("[Aynx · worker x · Task t]\ndo it"),
            perm: WorkerPerm::default(),
        };
        let roots = vec![args.add_dir.unwrap_or(&cwd).to_owned()];
        let acp = AcpTurn::new(&args, review.map_or("tok-acp-test", |j| &j.token), &[], roots).unwrap();
        // 부모(앱)에 타일 신호 변수가 있어도 작업자 환경에는 가지 않는다
        let parent = std::env::vars().chain([
            ("AYNX_STREAM".to_string(), "tile-stream-1".to_string()),
            ("AYNX_MCP_URL".to_string(), "http://127.0.0.1:9/mcp".to_string()),
            ("AYNX_MCP_TOKEN".to_string(), "tile-token".to_string()),
        ]);
        let spec = TurnSpec {
            exe: exe.clone(),
            cmdline: turn::quote_argv(&argv),
            cwd: c.dir.clone(),
            env: turn::headless_env(parent, &add),
            expect: turn::expect_for(&args),
            start_ms: 30_000,
            run_ms: 60_000,
            stream: Some(acp.first_lines()),
            app: Some(Flow::Agy(Box::new(acp))),
        };
        (spec, turn::args_label(&args, None))
    }

    /// 진짜 프로세스 왕복 — 악수 → session/new(cwd · Aynx HTTP + 토큰 머리 · 지시 덧붙임) → 모델 고르기 → set_mode accept-edits(앨범 Auto 여도) → 지시 ·
    /// Aynx 도구는 묻지 않고 허용 · 명령 album → 같은 명령은 기억 허용 · 외부 MCP once · 밖 편집 deny → agy 가 턴을 끝냄 → 서버가 blocked 를 세움 ·
    /// 작업자 환경에 타일 신호 변수 없음 · 턴 끝 뒤 stdin 닫기.
    #[cfg(windows)]
    #[test]
    fn agy_turn_round_trip_with_fake_acp() {
        let c = app_case("acp");
        c.o.attempt_spawned(&c.run, &c.att, Some(4242));
        let human = {
            let (o, run) = (Arc::clone(&c.o), c.run.clone());
            std::thread::spawn(move || {
                let until = Instant::now() + Duration::from_secs(30);
                let mut decided = 0;
                while Instant::now() < until && decided < 3 {
                    let d = o.run_detail(&run).unwrap();
                    for a in d["workerApprovals"].as_array().into_iter().flatten().filter(|a| a["state"] == "pending") {
                        let decision = match a["tool"].as_str().unwrap_or("") {
                            "agyCommand" => "album",
                            "agyEdit" => "deny",
                            _ => "once",
                        };
                        let body = serde_json::json!({"runId": run, "approvalId": a["id"], "decision": decision});
                        if crate::orchestration::album_change::handle("orchestration_worker_approval_decide", body, &o).is_ok() {
                            decided += 1;
                        }
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
                decided
            })
        };
        let never = AtomicBool::new(false);
        let (spec, label) = acp_spec(&c, "approve");
        let (r, _) = run_turn_blocking(spec, Some(&c.pipe), &never, |_| {}, |_| {}, |x| on_worker_control(&c.o, &c.pipe, &c.run, &c.att, 1, x)).unwrap();
        assert_eq!(human.join().unwrap(), 3, "사람 결정 셋(명령 · MCP · 편집)");
        assert_eq!(r.outcome, turn::Outcome { outcome: "ok", reason: None }, "{}", String::from_utf8_lossy(&r.stderr_tail));
        assert_eq!(r.exit_code, Some(0), "환경 확인을 지나 stdin 을 닫아 스스로 끝났다");
        assert_eq!(r.log.conversation.as_deref(), Some(AGY_SESSION));
        let record = ended_record(1, &label, &r);
        assert_eq!(record.cli_version.as_deref(), Some("1.5.30"));
        assert_eq!(record.args.model.as_deref(), Some("gemini-4-hydrogen"));
        assert_eq!(record.model.as_deref(), Some("gemini-4-hydrogen-low"), "세션 기본값과 요청값을 거쳐 agy 가 알린 적용값을 기록한다");
        assert_eq!((r.log.tools, r.log.denials), (1, 1));

        let lines = stdin_lines(&c);
        let methods: Vec<&str> = lines.iter().filter_map(|l| l["method"].as_str()).collect();
        assert_eq!(methods, ["initialize", "session/new", "session/set_config_option", "session/set_mode", "session/prompt"]);
        let new = &lines[1]["params"];
        assert_eq!(new["cwd"], c.dir.to_string_lossy().as_ref());
        assert!(new["mcpServers"][0].to_string().contains("Bearer tok-acp-test"));
        assert_eq!(new["_meta"]["antigravity"]["systemPrompt"]["append"], "ROLE");
        assert_eq!(lines[2]["params"]["value"], "gemini-4-hydrogen");
        assert_eq!(lines[3]["params"]["modeId"], "accept-edits");
        let answer = |id: &str| {
            let l = lines.iter().find(|l| l["id"] == id && l.get("method").is_none()).unwrap_or_else(|| panic!("{id} 답 없음 — {lines:?}"));
            l["result"]["outcome"]["optionId"].as_str().unwrap_or("").to_string()
        };
        assert_eq!(
            ["p0", "p1", "p2", "p3", "p4"].map(answer),
            ["proceed_once", "proceed_once", "proceed_once", "proceed_once", "cancel"],
            "Aynx 도구 · album · 기억 허용 · once · deny"
        );
        let all = std::fs::read_to_string(&c.log).unwrap();
        assert!(!all.contains("\"auto\""), "agy auto 모드를 보내지 않는다");

        let d = c.o.run_detail(&c.run).unwrap();
        let cards = d["workerApprovals"].as_array().unwrap();
        let tools: Vec<&str> = cards.iter().map(|a| a["tool"].as_str().unwrap()).collect();
        assert_eq!(tools, ["agyCommand", "agyCommand", "mcp__github__create_issue", "agyEdit"], "Aynx 도구는 카드가 없다");
        assert_eq!(cards[1]["resolvedBy"], "remembered");
        assert_eq!(cards[2]["shown"], "github · create_issue");
        assert_eq!(cards[3]["shown"], "C:/Users/someone/outside.txt");
        // 운영 손의 차례 — 턴 끝 기록 전에 거절 턴을 blocked 로
        assert!(c.o.agy_denied_blocked(&c.run, &c.att, 1));
        let a = d["attempts"].as_array().unwrap().iter().find(|a| a["id"] == c.att.as_str()).unwrap().clone();
        assert!(a["blocked"].is_null(), "세우기 전");
        let d = c.o.run_detail(&c.run).unwrap();
        let a = d["attempts"].as_array().unwrap().iter().find(|a| a["id"] == c.att.as_str()).unwrap().clone();
        assert!(a["blocked"].to_string().contains("outside.txt"), "{a}");
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    /// 중지 — 지시 뒤 `session/cancel` 을 먼저 보내고 prompt 답(`cancelled`)이 오면 stdin 을 닫아 스스로 끝나게 둔다.
    #[cfg(windows)]
    #[test]
    fn agy_stop_cancels_first() {
        let c = app_case("acp-int");
        let stop = Arc::new(AtomicBool::new(false));
        let setter = {
            let (stop, log) = (Arc::clone(&stop), c.log.clone());
            std::thread::spawn(move || {
                let until = Instant::now() + Duration::from_secs(30);
                while Instant::now() < until {
                    if std::fs::read_to_string(&log).is_ok_and(|s| s.contains("session/prompt")) {
                        std::thread::sleep(Duration::from_millis(200));
                        stop.store(true, Ordering::SeqCst);
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
            })
        };
        let (r, _) = run_turn_blocking(acp_spec(&c, "interrupt").0, Some(&c.pipe), &stop, |_| {}, |_| {}, |_| {}).unwrap();
        setter.join().unwrap();
        assert_eq!(r.outcome.outcome, "stopped");
        assert_eq!(r.exit_code, Some(0), "유예 안에 스스로 끝났다(트리 종료 전)");
        assert_eq!(r.log.ended, Some((false, Some("interrupted".into()))));
        let lines = stdin_lines(&c);
        let last = lines.last().unwrap();
        assert_eq!((last["method"].as_str(), last["params"]["sessionId"].as_str()), (Some("session/cancel"), Some(AGY_SESSION)));
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    /// 쓰기형의 보고 → 검토자 기동 → 가짜 ACP 의 읽기 · 판정 요청 → 검토자 토큰으로 보고 → 같은 트랙의 수락 규칙.
    #[cfg(windows)]
    #[test]
    #[cfg_attr(not(feature = "slow-tests"), ignore)]
    fn agy_reviewer_pass_counts_toward_acceptance() {
        use crate::orchestration::test_album::JUDGE_AGY;
        use serde_json::{json, Value};

        let o = Arc::new(Orchestration::new(None, Arc::new(|_, _| {}), None));
        let launcher = Arc::new(PipeLauncher { jobs: Mutex::default(), pipe: Mutex::default() });
        o.set_launcher(launcher.clone());
        let run = o.test_agy_review_run();
        let writer = launcher.jobs.lock().unwrap().pop().unwrap();
        let id = &writer.attempt_id;
        assert!(o.attempt_worktree(&run, id, "C:/repo-wt/w", "orch-w", &"1".repeat(40)));
        assert_eq!(o.attempt_spawned(&run, id, Some(4242)), SpawnVerdict::Keep);
        let author = o.resolve(Some(&format!("Bearer {}", writer.token))).unwrap();
        o.call_tool(&author, "report_done", Some(&json!({"requestId":"done","outcome":"success","summary":"done"}))).unwrap();
        let coord = o.coordinator_caller(&run).unwrap();
        let before = o.call_tool(&coord, "get_run", Some(&json!({}))).unwrap();
        assert_eq!(before["tasks"][0]["acceptReadiness"]["reason"], "accept-rule-unmet");
        let role = before["roles"].as_array().unwrap().iter().find(|r| r["id"] == JUDGE_AGY).unwrap();
        assert_eq!(role["usable"], true);
        assert_eq!(role["kind"], "judge");
        assert_eq!(role["cli"], "agy");
        assert_eq!(role["permission"], "read-only");
        o.call_tool(&coord, "spawn_worker", Some(&json!({"requestId":"judge","taskId":writer.task.id,"role":role["id"]}))).unwrap();
        let job = launcher.jobs.lock().unwrap().pop().unwrap();
        assert_eq!(job.cli, WorkerCli::Agy);
        let att = job.attempt_id.clone();
        let dir = std::env::temp_dir().join(format!("aynx-agy-{att}"));
        std::fs::create_dir(&dir).unwrap();
        let place = dir.join("review");
        std::fs::create_dir(&place).unwrap();
        std::fs::write(place.join("a.rs"), b"").unwrap();
        assert!(o.attempt_review_place(&run, &att, &place.to_string_lossy(), &dir.to_string_lossy()));
        let c = AppCase { o, run, att, pipe: Arc::default(), log: dir.join("stdin.jsonl"), dir };
        let (spec, label) = acp_spec_for(&c, "review", Some(&job));
        let (r, _) = run_turn_blocking(spec, Some(&c.pipe), &AtomicBool::new(false), |proc| {
            assert_eq!(c.o.attempt_spawned(&c.run, &c.att, Some(proc.pid)), SpawnVerdict::Keep);
            c.o.attempt_turn(&c.run, &c.att, running_record(1, &label), false);
        }, |_| {}, |_| panic!("judge requested human approval")).unwrap();
        assert_eq!(r.exit_code, Some(0));
        assert_eq!(r.outcome, turn::Outcome { outcome: "ok", reason: None });
        assert_eq!(r.log.cli_version.as_deref(), Some("1.6.2"));
        let lines = stdin_lines(&c);
        let server = &lines[1]["params"]["mcpServers"][0];
        let caller = c.o.resolve(server["headers"][0]["value"].as_str()).unwrap();
        let req: Value = serde_json::from_slice(&std::fs::read(c.log.with_extension("mcp")).unwrap()).unwrap();
        assert_eq!(req["ServerName"], server["name"]);
        c.o.call_tool(&caller, req["ToolName"].as_str().unwrap(), Some(&req["Arguments"])).unwrap();
        c.o.attempt_turn(&c.run, &c.att, ended_record(1, &label, &r), true);
        c.o.attempt_process_exited(&c.run, &c.att, r.confirmed, Some(0));
        let after = c.o.call_tool(&coord, "get_run", Some(&json!({}))).unwrap();
        assert_eq!(after["reviewState"][&writer.task.id]["verdict"], "pass");
        assert_eq!(after["tasks"][0]["acceptReadiness"]["ok"], true);
        std::fs::remove_dir_all(&c.dir).unwrap();
    }

    /// 확인 밖 판 — 세션 요청을 보내기 전에 끊고 화면에 표시할 판을 남긴다.
    #[cfg(windows)]
    #[test]
    fn agy_refuses_untested_version() {
        for (scene, version) in [("oldver", "1.4.9"), ("newver", "1.6.2")] {
            let c = app_case(scene);
            let never = AtomicBool::new(false);
            let (spec, label) = acp_spec(&c, scene);
            let (r, _) = run_turn_blocking(spec, Some(&c.pipe), &never, |_| {}, |_| {}, |_| {}).unwrap();
            assert_eq!(r.outcome, turn::Outcome { outcome: "failed", reason: Some("agy-untested-version".into()) });
            assert_eq!(ended_record(1, &label, &r).cli_version.as_deref(), Some(version));
            assert!(r.confirmed);
            assert_eq!(stdin_lines(&c).iter().filter_map(|l| l["method"].as_str()).collect::<Vec<_>>(), ["initialize"]);
            let _ = std::fs::remove_dir_all(&c.dir);
        }
    }
}
