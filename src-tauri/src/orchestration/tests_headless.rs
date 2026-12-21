//! 3차 3a 시험(헤드리스 설계 7-2 · 9절 3a 행) — **헤드리스 작업자 · 맡긴 저장소의 역할 · 수락 규칙 · 이어지는 턴**.
//!
//! **가짜 작업자 JSONL 판**: 서버 손 대신 [`Turns`] 를 꽂는다. 턴 하나를 띄우면(`launch`) 운영 손(`server::workers::start_turn`)과 같은
//! 순서로 알리고(첫 턴 worktree — 진짜 git · 섰다 · `running` 턴 기록), 시험이 [`H::finish`] 로 턴을 끝낸다: 가짜 CLI 가 낼 stdout JSONL
//! (Claude `stream-json` · Codex `exec --json` 모양)을 **진짜 추출기**(`LineSplitter` · `TurnLog` · `turn_outcome` — 운영과 같은 init 확인)에
//! 먹이고, 그 턴의 작업자 토큰으로 MCP 도구(`commit_changes` · `report_done` · `report_review` — 운영과 같은 `call_tool` 디스패치)를 부른 뒤
//! 운영 손과 같은 순서로 턴 끝을 알린다(턴 기록 → 대화 고정 → 프로세스 끝). 모델 · 진짜 CLI · 개발 앱은 쓰지 않는다 — 진짜 CLI 의 인자 ·
//! 출력 모양은 실기(`scripts/dev/fake-agent-headless.mjs` · 실 CLI)에서 본다.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, Weak};

use serde_json::{json, Value};

use super::model::*;
use super::spawn::{self, LaunchJob, WorkerLauncher, WORKER_ALLOWED_TOOLS};
use super::store::*;
use super::test_album::{self as td, JUDGE, WRITER, WRITER_CODEX};
use super::turn::{self, Exit, Grade, Line, LineSplitter, TurnArgs, TurnLog, LINE_MAX};
use crate::audit::AuditRecord;

const MCP: &str = "aynx-sessions-dev";

// ---------------------------------------------------------------------------
// 진짜 git 저장소
// ---------------------------------------------------------------------------

fn scratch(tag: &str) -> PathBuf {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let d = std::env::temp_dir().join(format!(
        "aynx-h3a-{}-{tag}-{}-{}",
        std::process::id(),
        SEQ.fetch_add(1, Ordering::SeqCst),
        crate::operations::now_ms()
    ));
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn git(dir: &Path, args: &[&str]) -> String {
    let mut cmd = Command::new("git");
    for (k, _) in std::env::vars_os() {
        if k.to_string_lossy().to_ascii_uppercase().starts_with("GIT_") {
            cmd.env_remove(k);
        }
    }
    let out = cmd.arg("-C").arg(dir).args(args).output().expect("git");
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// 저장소 — `a.txt` 하나를 담은 첫 커밋(신원 · 줄 끝은 저장소 로컬 설정).
fn repo(root: &Path) -> PathBuf {
    let d = root.join("repo");
    std::fs::create_dir_all(&d).unwrap();
    git(&d, &["init", "-q", "-b", "main"]);
    git(&d, &["config", "user.name", "Headless Three"]);
    git(&d, &["config", "user.email", "h3a@example.invalid"]);
    git(&d, &["config", "core.autocrlf", "false"]);
    std::fs::write(d.join("a.txt"), "a\n").unwrap();
    git(&d, &["add", "."]);
    git(&d, &["commit", "-qm", "base"]);
    d
}

/// 시험 폴더를 지운다 — 링크를 먼저 걷고 그 폴더 하나만.
fn cleanup(dir: &Path) {
    let _ = super::worktree::unlink_links(dir, &[]);
    let _ = std::fs::remove_dir_all(dir);
}

// ---------------------------------------------------------------------------
// 가짜 작업자 — 턴을 띄우는 손
// ---------------------------------------------------------------------------

/// 도는 턴 하나.
struct Live {
    job: LaunchJob,
    /// 쓰기형의 worktree(판정형은 `None`).
    path: Option<PathBuf>,
}

#[derive(Default)]
struct Turns {
    o: Mutex<Weak<Orchestration>>,
    /// 띄운 모든 턴(시험이 인자 재료를 본다).
    jobs: Mutex<Vec<LaunchJob>>,
    live: Mutex<Vec<Live>>,
    stops: Mutex<Vec<String>>,
    /// 다음 생성을 실패시킨다(`attempt_spawn_failed` — 아무것도 서지 않음).
    fail_next: AtomicBool,
    /// 다음 생성을 이 사유로 실패시킨다(서버 손이 지은 `<낱말>: <상세>` 꼴).
    fail_with: Mutex<Option<String>>,
    /// 다음 생성을 붙잡는다(서버 손이 아직 생성 중 — 아무것도 알리지 않음).
    hold_next: AtomicBool,
    pid: AtomicU64,
}

impl WorkerLauncher for Turns {
    fn launch(&self, job: LaunchJob) {
        let o = self.o.lock().unwrap().upgrade().expect("orchestration");
        self.jobs.lock().unwrap().push(job.clone());
        if self.fail_next.swap(false, Ordering::SeqCst) {
            o.attempt_spawn_failed(&job.run_id, &job.attempt_id, "spawn: fake failure");
            return;
        }
        if let Some(why) = self.fail_with.lock().unwrap().take() {
            o.attempt_spawn_failed(&job.run_id, &job.attempt_id, &why);
            return;
        }
        if self.hold_next.swap(false, Ordering::SeqCst) {
            return;
        }
        let n = job.turn.n;
        let path = if job.review.is_some() {
            let place = format!("{}/{}-rv", job.worktree_dir, job.attempt_id);
            assert!(o.attempt_review_place(&job.run_id, &job.attempt_id, &place, &format!("{place}-cwd")));
            None
        } else {
            match o.writer_worktree_blocking(&job) {
                Ok(c) => Some(PathBuf::from(c.path)),
                Err(e) => {
                    o.attempt_spawn_failed(&job.run_id, &job.attempt_id, &e.message);
                    return;
                }
            }
        };
        let pid = 40_000 + self.pid.fetch_add(1, Ordering::SeqCst) as u32;
        if o.attempt_spawned(&job.run_id, &job.attempt_id, Some(pid)) == super::SpawnVerdict::Reap {
            o.attempt_process_exited(&job.run_id, &job.attempt_id, true, None);
            return;
        }
        o.attempt_turn(&job.run_id, &job.attempt_id, record(n, "running", None, &TurnLog::default(), &job), false);
        self.live.lock().unwrap().push(Live { job, path });
    }
    fn stop(&self, _run_id: &str, attempt_id: &str) {
        self.stops.lock().unwrap().push(attempt_id.to_string());
    }
    fn tree_gone(&self, _attempt_id: &str) -> bool {
        true
    }
}

/// 그 턴의 인자 재료(운영 손과 같은 꼴 — 인자 표 · init 확인 조건을 여기서 짓는다).
fn args_of<'a>(job: &'a LaunchJob, allowed: &'a [String], prompt: &'a str) -> TurnArgs<'a> {
    let judge = job.turn.role.grade == Grade::ReadOnly;
    TurnArgs {
        cli: job.cli,
        exe: "C:/bin/fake-cli.exe",
        grade: job.turn.role.grade,
        resume: job.turn.resume.as_deref(),
        session_id: job.session_id.as_deref(),
        mcp_name: MCP,
        mcp_tools: if judge { spawn::REVIEWER_ALLOWED_TOOLS } else { WORKER_ALLOWED_TOOLS },
        mcp_config: (job.cli == WorkerCli::Claude).then_some("C:/data/agent-mcp/orch-fake.json"),
        mcp_url: "http://127.0.0.1:5/mcp",
        token_env: "AYNX_DEV_MCP_TOKEN",
        allowed_commands: allowed,
        read_rule: None,
        add_dir: None,
        cwd: Some("C:/wt/fake"),
        codex_extra: &[],
        model_args: &[],
        append_file: None,
        developer_instructions: None,
        prompt,
        perm: Default::default(),
    }
}

/// 턴 기록(운영 손의 `running_record` · `ended_record` 와 같은 칸).
fn record(n: u32, outcome: &str, reason: Option<String>, log: &TurnLog, job: &LaunchJob) -> TurnRecord {
    let allowed = job.turn.role.allowed_commands.clone();
    let label = turn::args_label(&args_of(job, &allowed, "[x]"), None);
    TurnRecord {
        n,
        started_at: 0,
        ended_at: None,
        outcome: outcome.into(),
        reason,
        exit_code: (outcome != "running").then_some(0),
        denials: log.denials,
        denial_kinds: log.denial_kinds.iter().map(|s| s.to_string()).collect(),
        tools: log.tools,
        last_tool: log.last_tool.clone(),
        cli_version: log.cli_version.clone(),
        model: log.model.clone(),
        args: label,
        anomalies: log.anomalies,
    }
}

/// agy 의 MCP 도구 이름(`agy_acp::MCP_CALL`).
const MCP_CALL_NAME: &str = super::agy_acp::MCP_CALL;

/// 가짜 CLI 가 이 턴에 할 일.
#[derive(Clone)]
pub(super) enum Act {
    /// 파일 하나를 쓰고 `commit_changes` → `report_done{success}`.
    Report(&'static str),
    /// `report_done{blocked}` — 필요한 것.
    Blocked(&'static str),
    /// 아무 보고 없이 끝난다(→ `idle`).
    Nothing,
    /// init 의 대화 id 가 고정값과 다르다(바꿔치기 — D6).
    Mismatch,
    /// 판정형 — `report_review{verdict}`.
    Verdict(&'static str),
    /// stdout 에 본문 글을 내고 끝난다(영속 시험).
    Say(&'static str),
}

/// 끝난 턴의 사실.
pub(super) struct Ended {
    outcome: turn::Outcome,
    log: TurnLog,
}

// ---------------------------------------------------------------------------
// 하네스
// ---------------------------------------------------------------------------

pub(super) struct H {
    pub(super) o: Arc<Orchestration>,
    turns: Arc<Turns>,
    root: PathBuf,
    repo: PathBuf,
    audit: Mutex<mpsc::Receiver<AuditRecord>>,
    /// 조정자 = 프로듀서 채팅(시험 칸 — 채팅 토큰 표의 그 세대 · `/mcp` 와 같은 호출자 → 서버 표의 묶음).
    prod: crate::chat_token::FakeProducer,
}

impl Drop for H {
    fn drop(&mut self) {
        cleanup(&self.root);
    }
}

/// 맡긴 저장소 하나 + Run 하나(통합 ref) — 수락 규칙 `require`(판정형 역할 · pass 수).
pub(super) fn harness(tag: &str, require: Vec<(&str, u32)>) -> (H, String, Caller) {
    harness_in(tag, require, None)
}

fn harness_in(tag: &str, require: Vec<(&str, u32)>, data: Option<PathBuf>) -> (H, String, Caller) {
    let root = scratch(tag);
    let repo = repo(&root);
    let emit: EmitFn = Arc::new(|_: &str, _: Value| {});
    let (tx, rx) = mpsc::channel();
    let clock = Arc::new(AtomicU64::new(1_900_000_000_000));
    let c = Arc::clone(&clock);
    let ephemeral = data.is_none();
    let o = Arc::new(Orchestration::with_clock(data, emit, Some(tx), Arc::new(move || c.fetch_add(1, Ordering::SeqCst))));
    if ephemeral {
        o.set_ephemeral(true);
    }
    o.set_integrator(Arc::new(super::integrate::GitRefs));
    o.set_sidecar(Some(root.join("worktrees.json")));
    let turns = Arc::new(Turns::default());
    *turns.o.lock().unwrap() = Arc::downgrade(&o);
    o.set_launcher(turns.clone());
    let _fixture = td::delegate_with(&o, td::active(td::block("C:/repo", td::default_roles(), require, None)));
    let run = o
        .start_integrated_run(StartRun {
            verify: None,
            name: "h3a".into(),
            repo: repo.display().to_string(),
            worktree_dir: root.join("wt").display().to_string(),
            limits: Limits::default(),
        })
        .unwrap()
        .0;
    // 조정자 = 프로듀서 채팅 토큰 + 서버 표의 묶음(제품은 사람이 연 앨범의 시작/이어받기에서 묶는다).
    let prod = crate::chat_token::FakeProducer::open(tag, "C:/repo");
    o.bind_seat_for_test(&run, 1, &prod.seat()).unwrap();
    let coord = prod.caller();
    assert!(matches!(&coord, Caller::Producer { .. }), "조정자는 프로듀서 호출자로 온다");
    (
        H {
            o,
            turns,
            root,
            repo,
            audit: Mutex::new(rx),
            prod,
        },
        run,
        coord,
    )
}

/// 도구 하나 — 프로듀서(조정자)면 **조정자가 `get_run` 에서 읽은 `runId` · `gen` 을 싣는다**(3차 4단계 — 조율 도구의 필수 인자. 운영 CLI 와 같은
/// 순서: 시험은 서버 표의 묶음에서 그 둘을 읽는다). 이미 실었으면(어긋남 시험) 그대로.
pub(super) fn call(o: &Orchestration, c: &Caller, name: &str, args: Value) -> Result<Value, String> {
    let mut args = args;
    if let Caller::Producer { chat, proc } = c {
        if let (Some((run, gen)), Some(obj)) = (o.bound_seat(&Seat { chat: chat.clone(), proc: *proc }), args.as_object_mut()) {
            obj.entry("runId").or_insert(json!(run));
            obj.entry("gen").or_insert(json!(gen));
        }
    }
    o.call_tool(c, name, Some(&args))
}

fn code(r: Result<Value, String>) -> String {
    r.expect_err("거절이어야 한다").split(':').next().unwrap().to_string()
}

/// 거절 메시지의 JSON 몸(`busy` · `accept-rule-unmet` · `rework-limit`).
fn body(r: Result<Value, String>) -> (String, Value) {
    let e = r.expect_err("거절이어야 한다");
    let (c, rest) = e.split_once(':').unwrap();
    (c.to_string(), serde_json::from_str(rest.trim()).unwrap_or_else(|_| panic!("JSON 몸: {rest}")))
}

impl H {
    pub(super) fn task(&self, c: &Caller, req: &str) -> String {
        call(&self.o, c, "create_task", json!({ "requestId": req, "title": req, "goal": "do it" })).unwrap()["task"]["id"]
            .as_str()
            .unwrap()
            .to_string()
    }

    fn spawn(&self, c: &Caller, req: &str, task: &str, role: &str) -> Result<Value, String> {
        call(&self.o, c, "spawn_worker", json!({ "requestId": req, "taskId": task, "role": role }))
    }

    pub(super) fn spawn_ok(&self, c: &Caller, req: &str, task: &str, role: &str) -> String {
        self.spawn(c, req, task, role).unwrap()["attemptId"].as_str().unwrap().to_string()
    }

    fn send(&self, c: &Caller, req: &str, att: &str, text: &str) -> Result<Value, String> {
        call(&self.o, c, "send_prompt", json!({ "requestId": req, "attemptId": att, "text": text }))
    }

    fn attempt(&self, run: &str, att: &str) -> Value {
        let d = self.o.run_detail(run).unwrap();
        d["attempts"].as_array().unwrap().iter().find(|a| a["id"] == att).unwrap().clone()
    }

    fn state(&self, run: &str, att: &str) -> String {
        self.attempt(run, att)["state"].as_str().unwrap().to_string()
    }

    fn task_view(&self, run: &str, task: &str) -> Value {
        let d = self.o.run_detail(run).unwrap();
        d["tasks"].as_array().unwrap().iter().find(|t| t["id"] == task).unwrap().clone()
    }

    fn update(&self, c: &Caller, run: &str, req: &str, task: &str, state: &str) -> Result<Value, String> {
        let v = self.task_view(run, task)["version"].as_u64().unwrap();
        call(&self.o, c, "update_task", json!({ "requestId": req, "taskId": task, "version": v, "state": state }))
    }

    pub(super) fn last_job(&self, att: &str) -> LaunchJob {
        self.turns.jobs.lock().unwrap().iter().rev().find(|j| j.attempt_id == att).unwrap().clone()
    }

    pub(super) fn live(&self, att: &str) -> bool {
        self.turns.live.lock().unwrap().iter().any(|l| l.job.attempt_id == att)
    }

    fn resolves(&self, token: &str) -> bool {
        self.o.resolve(Some(&format!("Bearer {token}"))).is_some()
    }

    pub(super) fn audits(&self) -> Vec<AuditRecord> {
        let rx = self.audit.lock().unwrap();
        std::iter::from_fn(|| rx.try_recv().ok()).collect()
    }

    /// 도는 턴 하나를 끝낸다 — 가짜 CLI 의 stdout JSONL 을 진짜 추출기에 먹이고, 그 턴의 토큰으로 도구를 부르고, 운영 손의 순서로 알린다.
    pub(super) fn finish(&self, att: &str, act: Act) -> Ended {
        let Live { job, path } = {
            let mut live = self.turns.live.lock().unwrap();
            let i = live.iter().position(|l| l.job.attempt_id == att).expect("도는 턴");
            live.remove(i)
        };
        let n = job.turn.n;
        let allowed = job.turn.role.allowed_commands.clone();
        let expect = turn::expect_for(&args_of(&job, &allowed, "[x]"));
        // 가짜 CLI 의 대화 id — Claude 는 받은 `--session-id` · `--resume`, Codex 첫 턴은 새 thread(이것이 고정된다), resume 은 받은 id.
        let conv = match (&act, job.cli) {
            (Act::Mismatch, _) => "99999999-8888-4777-8666-555555555555".to_string(),
            (_, WorkerCli::Claude) => job.turn.resume.clone().or(job.session_id.clone()).expect("Claude 는 대화 id 를 받는다"),
            (_, WorkerCli::Codex) => job.turn.resume.clone().unwrap_or_else(|| format!("019a0000-0000-7000-8000-{}", &att[att.len() - 12..])),
            (_, WorkerCli::Agy) => job.turn.resume.clone().unwrap_or_else(|| format!("a9a00000-0000-4000-8000-{}", &att[att.len() - 12..])),
        };
        let mut lines: Vec<Value> = Vec::new();
        match job.cli {
            WorkerCli::Claude => lines.push(json!({
                "type": "system", "subtype": "init", "session_id": conv, "model": "claude-fake-1",
                "permissionMode": expect.permission_mode.unwrap_or("default"), "claude_code_version": "9.9.9",
                "mcp_servers": [{ "name": MCP, "status": "connected" }],
                "tools": expect.builtin_tools.clone().unwrap_or_default(),
            })),
            // 쓰기형은 app-server JSON-RPC(악수 답 · 스레드 답 — 실효 정책은 보낸 그대로), 판정형은 exec JSONL
            WorkerCli::Codex if expect.app_server() => {
                let (a, sb, r) = crate::codex_launch::permission_preset(expect.permission_mode.unwrap()).unwrap();
                lines.push(json!({ "id": 1, "result": { "userAgent": "aynx/0.177.3 (fake)" } }));
                lines.push(json!({ "id": 2, "result": { "thread": { "id": conv, "cliVersion": "0.177.3" }, "model": "gpt-fake",
                    "approvalPolicy": a, "approvalsReviewer": r, "sandbox": { "type": sb } } }));
            }
            WorkerCli::Codex => lines.push(json!({ "type": "thread.started", "thread_id": conv })),
            // ACP — 악수 답(판 · http MCP) · 세션 답 · 모드 답(`agy_acp`)
            WorkerCli::Agy => {
                lines.push(json!({ "jsonrpc": "2.0", "id": 1, "result": { "protocolVersion": 1, "agentInfo": { "name": "agy", "version": "1.5.30" },
                    "agentCapabilities": { "mcpCapabilities": { "http": true } } } }));
                lines.push(json!({ "jsonrpc": "2.0", "id": 2, "result": { "sessionId": conv, "configOptions": [{ "id": "model", "currentValue": "gemini-fake" }] } }));
                lines.push(json!({ "jsonrpc": "2.0", "id": 5, "result": {} }));
            }
        }
        let app = expect.app_server();
        // 이 턴의 작업자 토큰 — MCP 도구는 운영과 같은 디스패치(`call_tool`)로.
        let me = self.o.resolve(Some(&format!("Bearer {}", job.token)));
        let tool = |name: &str, lines: &mut Vec<Value>| match job.cli {
            WorkerCli::Claude => lines.push(json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "name": format!("mcp__{MCP}__{name}") }] } })),
            WorkerCli::Codex if app => lines.push(json!({ "method": "item/completed", "params": { "threadId": conv, "item": { "type": "mcpToolCall", "tool": name } } })),
            WorkerCli::Codex => lines.push(json!({ "type": "item.completed", "item": { "type": "mcp_tool_call", "tool": name } })),
            WorkerCli::Agy => lines.push(json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "sessionId": conv,
                "update": { "sessionUpdate": "tool_call", "toolCallId": name, "name": MCP_CALL_NAME, "kind": "execute" } } })),
        };
        let aborted = matches!(act, Act::Mismatch);
        if !aborted {
            let w = me.clone().expect("그 턴의 토큰은 산다");
            match &act {
                Act::Report(file) => {
                    std::fs::write(path.as_ref().unwrap().join(file), format!("{file} by {att} turn {n}\n")).unwrap();
                    tool("commit_changes", &mut lines);
                    let selection = if job.workspace.is_isolated() { json!("all") } else { json!({ "paths": [file] }) };
                    call(&self.o, &w, "commit_changes", json!({ "requestId": format!("c-{n}"), "message": format!("add {file}"), "selection": selection }))
                        .unwrap();
                    tool("report_done", &mut lines);
                    call(&self.o, &w, "report_done", json!({ "requestId": format!("r-{n}"), "outcome": "success", "summary": "done" })).unwrap();
                }
                Act::Blocked(need) => {
                    tool("report_done", &mut lines);
                    let v = call(&self.o, &w, "report_done", json!({ "requestId": format!("b-{n}"), "outcome": "blocked", "summary": "blocked", "notes": need }))
                        .unwrap();
                    assert_eq!(v["blocked"], true);
                }
                Act::Verdict(v) => {
                    tool("report_review", &mut lines);
                    call(&self.o, &w, "report_review", json!({ "requestId": format!("v-{n}"), "verdict": v, "summary": "looked" })).unwrap();
                }
                Act::Say(text) => lines.push(match job.cli {
                    WorkerCli::Claude => json!({ "type": "assistant", "message": { "content": [{ "type": "text", "text": text }] } }),
                    WorkerCli::Codex if app => json!({ "method": "item/completed", "params": { "threadId": conv, "item": { "type": "agentMessage", "text": text } } }),
                    WorkerCli::Codex => json!({ "type": "item.completed", "item": { "type": "agent_message", "text": text } }),
                    WorkerCli::Agy => json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "sessionId": conv,
                        "update": { "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": text } } } }),
                }),
                Act::Nothing | Act::Mismatch => {}
            }
            lines.push(match job.cli {
                WorkerCli::Claude => json!({ "type": "result", "subtype": "success", "is_error": false, "session_id": conv, "permission_denials": [] }),
                WorkerCli::Codex if app => json!({ "method": "turn/completed", "params": { "threadId": conv, "turn": { "id": "turn-1", "status": "completed" } } }),
                WorkerCli::Codex => json!({ "type": "turn.completed" }),
                WorkerCli::Agy => json!({ "jsonrpc": "2.0", "id": 6, "result": { "stopReason": "end_turn" } }),
            });
        }
        // 진짜 추출기.
        let mut text = String::new();
        for l in &lines {
            text.push_str(&l.to_string());
            text.push('\n');
        }
        let mut split = LineSplitter::new(LINE_MAX);
        let mut parsed: Vec<Line> = Vec::new();
        split.push(text.as_bytes(), &mut parsed);
        let mut log = TurnLog::default();
        for l in &parsed {
            if log.feed(&expect, l).is_some() {
                break; // 운영 손은 곧바로 잡을 끝낸다.
            }
        }
        let outcome = turn::turn_outcome(
            &log,
            &Exit {
                code: Some(if aborted { 1 } else { 0 }),
                killed: None,
                confirmed: true,
            },
        );
        // 운영 손의 순서 — 턴 기록 → 대화 고정 → 프로세스 끝.
        let mut rec = record(n, outcome.outcome, outcome.reason.clone(), &log, &job);
        rec.exit_code = Some(if aborted { 1 } else { 0 });
        self.o.attempt_turn(&job.run_id, att, rec, true);
        if let Some(conv) = log.conversation.as_deref() {
            self.o.attempt_conversation(&job.run_id, att, conv);
        }
        self.o.attempt_process_exited(&job.run_id, att, true, Some(if aborted { 1 } else { 0 }));
        Ended { outcome, log }
    }
}

// ---------------------------------------------------------------------------
// 끝에서 끝까지(가짜 작업자 JSONL 판)
// ---------------------------------------------------------------------------

/// 두 작업자가 동시에 합류해 같은 줄을 차례로 고친다. 두 번째 커밋 뒤에 첫 보고가 와도 각자 고친 구간만 수락한다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn shared_commits_integrate_in_order_and_leave_main_untouched() {
    let (h, run, c) = harness("shared-int", vec![]);
    let main = git(&h.repo, &["rev-parse", "main"]);
    let spawn = |id: &str| {
        let task = h.task(&c, id);
        let v = call(&h.o, &c, "spawn_worker", json!({
            "requestId": format!("spawn-{id}"), "taskId": task, "role": WRITER, "workspace": "shared"
        })).unwrap();
        let att = v["attemptId"].as_str().unwrap().to_string();
        let worker = h.o.resolve(Some(&format!("Bearer {}", h.last_job(&att).token))).unwrap();
        (task, att, worker)
    };
    let (ta, a, wa) = spawn("one");
    let (tb, b, wb) = spawn("two");
    let shared = h.o.lock().runs[&run].run.shared_worktree.clone().unwrap();
    let file = Path::new(&shared.path).join("a.txt");
    let commit = |w: &Caller, text: &str, selection: Value| {
        call(&h.o, w, "commit_changes", json!({"requestId": text, "message": text, "selection": selection}))
    };
    let report = |w: &Caller| call(&h.o, w, "report_done", json!({"requestId": "done", "outcome": "success", "summary": "done"}));
    std::fs::write(&file, "one\n").unwrap();
    assert_eq!(code(commit(&wa, "all", json!("all"))), reason::INVALID_ARGUMENT);
    let paths = json!({"paths": ["a.txt"]});
    let first = commit(&wa, "one", paths.clone()).unwrap();
    assert_eq!(code(report(&wb)), reason::NO_COMMIT, "다른 작업자의 커밋을 보고할 수 없다");
    std::fs::write(&file, "two\n").unwrap();
    assert_eq!(code(report(&wa)), reason::WORKTREE_DIRTY);
    let second = commit(&wb, "two", paths).unwrap();
    assert_eq!(second["parent"], first["commitSha"]);
    let int = super::integrate::refs::int(&run);
    for (task, att, worker, result, text) in [(&ta, &a, &wa, first, "one"), (&tb, &b, &wb, second, "two")] {
        assert_eq!(report(worker).unwrap()["commitOid"], result["commitSha"]);
        h.finish(att, Act::Nothing);
        h.update(&c, &run, &format!("accept-{text}"), task, "accepted").unwrap();
        assert_eq!(h.task_view(&run, task)["state"], "accepted");
        assert_eq!(git(&h.repo, &["show", &format!("{int}:a.txt")]), text);
    }
    assert_eq!(git(&h.repo, &["rev-list", "--count", &format!("main..{int}")]), "2");
    h.o.complete_run(&run).unwrap();
    let preview = h.o.cleanup_preview(&run).unwrap();
    assert_eq!(preview["worktrees"].as_array().unwrap().len(), 1);
    assert_eq!(preview["worktrees"][0]["branchDeletes"], true, "{preview}");
    let removed = h.o.cleanup_run(&run, &[shared.path], &[], true).unwrap();
    assert_eq!(removed["worktrees"][0]["branchDeleted"], true, "{removed}");
    assert_eq!(git(&h.repo, &["rev-parse", "main"]), main);
    assert_eq!(git(&h.repo, &["status", "--porcelain"]), "");
}

/// spawn(역할) → 턴(JSONL) → `commit_changes` → `report_done` → 턴 끝(`reported`) → 판정형 → 수락 규칙 → 통합.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn e2e_fake_jsonl_spawn_commit_report_judge_rule_integrate() {
    let (h, run, c) = harness("e2e", vec![(JUDGE, 1)]);
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    let job = h.last_job(&att);
    assert_eq!((job.turn.n, job.turn.role.id.as_str(), job.turn.role.grade), (1, WRITER, Grade::Edit));
    assert_eq!(h.state(&run, &att), "running");
    let token1 = job.token.clone();
    let end = h.finish(&att, Act::Report("feature.txt"));
    assert_eq!(end.outcome.outcome, "ok", "{:?}", end.outcome);
    assert_eq!(end.log.tools, 2);
    assert_eq!(h.state(&run, &att), "reported", "보고한 턴이 끝나면 닫힌다");
    assert!(!h.resolves(&token1), "턴 끝(트리 확인) 뒤 그 턴의 토큰을 거둔다");
    let a = h.attempt(&run, &att);
    assert_eq!(a["turns"][0]["outcome"], "ok");
    assert_eq!(a["turns"][0]["model"], "claude-fake-1");
    assert_eq!((a["kind"].as_str(), a["roleId"].as_str(), a["roleName"].as_str()), (Some("write"), Some(WRITER), Some("구현")));
    // 규칙이 아직 — 조정자 수락은 accept-rule-unmet.
    assert_eq!(code(h.update(&c, &run, "a0", &t, "accepted")), "accept-rule-unmet");
    // 판정형(역할 표에서) — 한 턴 · 판정 · 턴 끝 reported.
    let rv = h.spawn_ok(&c, "j1", &t, JUDGE);
    assert_eq!(h.last_job(&rv).turn.role.grade, Grade::ReadOnly);
    let end = h.finish(&rv, Act::Verdict("pass"));
    assert_eq!(end.outcome.outcome, "ok", "{:?}", end.outcome);
    assert_eq!(h.state(&run, &rv), "reported");
    // get_run — 역할 · 규칙 · 역할 이력 · 수락 준비.
    let g = call(&h.o, &c, "get_run", json!({})).unwrap();
    // 조정자는 **프로듀서 채팅 토큰**의 호출자이고, get_run 이 runId · gen 을 돌려준다(조정자가 둘을 읽는 길).
    // 다른 Run · 다른 세대를 말하는 조율은 묶음과 달라 거절된다(늦은 요청이 다른 Run 에 적용되지 않게).
    assert_eq!((g["runId"].as_str(), g["gen"].as_u64()), (Some(run.as_str()), Some(1)));
    let stray = |rid: &str, gen: u64| {
        h.o.call_tool(&c, "create_task", Some(&json!({ "runId": rid, "gen": gen, "requestId": "stray", "title": "x", "goal": "g" })))
    };
    assert_eq!(code(stray(&run, 2)), "stale-generation");
    assert_eq!(code(stray("run-00000000000000000000000000000000", 1)), "stale-run");
    assert!(h.o.call_tool(&c, "create_task", Some(&json!({ "requestId": "nogen", "title": "x", "goal": "g" }))).unwrap_err().starts_with("invalid-argument"));
    let album = h.o.lock().runs[&run].run.album.clone().expect("사람이 연 앨범 Run");
    assert_eq!(g["album"], json!({ "rev": album.rev }));
    assert!(g.get("delegation").is_none(), "옛 저장소 맡기기 상태는 내보내지 않는다");
    assert!(g["roles"].as_array().unwrap().iter().any(|r| r["id"] == JUDGE && r["permission"] == "read-only"));
    assert_eq!(g["acceptRules"]["require"][0]["role"], JUDGE);
    let tv = g["tasks"].as_array().unwrap().iter().find(|x| x["id"] == t.as_str()).unwrap().clone();
    let hist = tv["roleHistory"].as_array().unwrap();
    assert_eq!(hist.len(), 2);
    assert_eq!((hist[0]["role"].as_str(), hist[0]["outcome"].as_str()), (Some(WRITER), Some("success")));
    assert_eq!((hist[1]["kind"].as_str(), hist[1]["outcome"].as_str()), (Some("judge"), Some("pass")));
    assert_eq!(tv["acceptReadiness"]["ok"], true, "{tv}");
    // 수락 → 통합(진짜 git).
    let before = h.o.lock().runs.get(&run).unwrap().run.integration.clone().unwrap().expected_head;
    let v = h.update(&c, &run, "a1", &t, "accepted").unwrap();
    assert_eq!(v["accepting"], true);
    assert_eq!(h.task_view(&run, &t)["state"], "accepted", "{}", h.task_view(&run, &t));
    let after = h.o.lock().runs.get(&run).unwrap().run.integration.clone().unwrap().expected_head;
    assert_ne!(before, after);
    assert!(git(&h.repo, &["show", &format!("{after}:feature.txt")]).contains("by"));
    let d = h.o.run_detail(&run).unwrap();
    let acc = d["accepted"].as_array().unwrap().last().unwrap().clone();
    assert!(acc["judgments"].as_array().is_some_and(|j| !j.is_empty()), "규칙을 채운 판정 id: {acc}");
    // 감사 — 턴 시작 · 끝(본문 없음).
    let evs: Vec<String> = h.audits().into_iter().map(|r| r.event).collect();
    for e in ["worker_spawned", "turn_started", "turn_ended"] {
        assert!(evs.iter().any(|x| x == e), "{e}: {evs:?}");
    }
    // 조정자 프로세스가 끝나면(토큰 칸 회수) 그 채팅 토큰은 더는 아무도 아니다(`/mcp` 401).
    assert!(matches!(crate::chat_token::authenticate(Some(&h.prod.header())), Some(crate::chat_token::Auth::Chat { .. })));
    h.prod.close();
    assert!(crate::chat_token::authenticate(Some(&h.prod.header())).is_none());
}

/// (3차 5단계 — 계약의 끝에서 끝까지) **`start_run`(프로듀서 채팅 토큰)으로 연 Run** 으로 가짜 작업자 JSONL 판 한 바퀴: start_run → create_task →
/// spawn(쓰기형) → 턴(JSONL) · commit · report → (도는 턴 동안 complete_run = not-completable) → 판정형 pass → 수락 규칙 충족 → 수락 → 통합(진짜
/// git) → complete_run(조정자 — Done · 내보낸 브랜치 = 통합 머리). 조정자는 처음부터 끝까지 **같은 채팅 세대의 토큰**이다(재시작 없음).
#[test]
fn busy_returns_attempt_ids() {
    let (h, _run, c) = harness("busyshape", Vec::new());
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    let (cd, b) = body(h.send(&c, "p1", &att, "more"));
    assert_eq!(cd, "busy");
    assert_eq!(b["attemptIds"], json!([att]));
    assert!(b["hint"].as_str().unwrap().contains("until=ready"));
    // 거절은 기억하지 않는다 — 같은 requestId 로 나중에 다시.
    h.finish(&att, Act::Nothing);
    assert_eq!(h.send(&c, "p1", &att, "more").unwrap()["state"], "started");
}

/// 4-5 — 턴은 한 번에 하나(큐 없음): 첫 턴 · 이어지는 턴 모두 도는 동안은 `busy`.
#[test]
fn one_turn_at_a_time() {
    let (h, run, c) = harness("busy", Vec::new());
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    assert_eq!(code(h.send(&c, "p0", &att, "more")), "busy", "첫 턴이 도는 동안");
    h.finish(&att, Act::Nothing);
    assert_eq!(h.state(&run, &att), "idle");
    assert_eq!(h.send(&c, "p2", &att, "more").unwrap()["state"], "started");
    assert!(h.live(&att));
    let (cd, _) = body(h.send(&c, "p3", &att, "again"));
    assert_eq!(cd, "busy", "이어지는 턴이 도는 동안도");
}

/// D6 · 4-4 — resume 턴의 init 대화 id 가 고정값과 다르면 그 턴은 실패(`conversation-mismatch`)이고 대화가 끊긴 것으로 적는다 — 더는 resume
/// 하지 않는다(`conversation-broken`).
#[test]
fn resume_conversation_must_match() {
    let (h, run, c) = harness("mismatch", Vec::new());
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    let pinned = h.attempt(&run, &att)["conversationId"].as_str().unwrap().to_string();
    h.finish(&att, Act::Nothing);
    h.send(&c, "p1", &att, "continue").unwrap();
    let end = h.finish(&att, Act::Mismatch);
    assert_eq!((end.outcome.outcome, end.outcome.reason.as_deref()), ("failed", Some("conversation-mismatch")));
    let a = h.attempt(&run, &att);
    assert_eq!(a["conversationId"], pinned.as_str(), "고정은 그대로");
    assert_eq!(a["conversationBroken"], true);
    assert_eq!(a["state"], "idle", "열린 채 — 사람 · 조정자가 멈추고 새 Attempt 로");
    assert_eq!(code(h.send(&c, "p2", &att, "continue")), "conversation-broken");
    // Codex 도 같다 — 첫 턴의 thread 가 고정, 다음 턴의 다른 thread 는 끊김.
    let t2 = h.task(&c, "t2");
    let x = h.spawn_ok(&c, "s2", &t2, WRITER_CODEX);
    assert!(h.attempt(&run, &x)["conversationId"].is_null(), "Codex 는 첫 턴 stdout 이 고정한다");
    h.finish(&x, Act::Nothing);
    let thread = h.attempt(&run, &x)["conversationId"].as_str().unwrap().to_string();
    h.send(&c, "p3", &x, "continue").unwrap();
    assert_eq!(h.last_job(&x).turn.resume.as_deref(), Some(thread.as_str()));
    let end = h.finish(&x, Act::Mismatch);
    assert_eq!(end.outcome.reason.as_deref(), Some("conversation-mismatch"));
    assert_eq!(h.attempt(&run, &x)["conversationBroken"], true);
}

/// 4-5 — 턴이 서지 못하면 `rejected{spawn-failed}`(아무것도 전달되지 않았다 — 결과를 모르는 상태가 없다) · Attempt 는 `idle` 그대로 · 그 턴의
/// 토큰은 곧바로 거둔다 · 같은 requestId 로 다시 시도할 수 있다.
#[test]
fn turn_spawn_failure_is_rejected_not_unknown() {
    let (h, run, c) = harness("spawnfail", Vec::new());
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    h.finish(&att, Act::Nothing);
    h.turns.fail_next.store(true, Ordering::SeqCst);
    let v = h.send(&c, "p1", &att, "continue").unwrap();
    assert_eq!((v["state"].as_str(), v["reason"].as_str()), (Some("rejected"), Some("spawn-failed")), "{v}");
    assert_eq!(h.state(&run, &att), "idle");
    assert!(!h.resolves(&h.last_job(&att).token), "서지 못한 턴의 토큰은 곧바로 거둔다");
    let a = h.attempt(&run, &att);
    assert_eq!(a["turns"].as_array().unwrap().last().unwrap()["reason"], "spawn-failed");
    let again = h.send(&c, "p1", &att, "continue").unwrap();
    assert_eq!(again["state"], "started", "같은 requestId 로 다시 — 거절은 기억하지 않는다");
}

/// agy 턴 전 검사(`agy_workspace`)에 걸린 이어지는 턴 — `rejected{agy-workspace-config-changed}` · Attempt 는 `idle` + blocked(경로 · 사람이 할 일) ·
/// 토큰은 곧바로 거둠 · 알림은 worker-blocked · 프로듀서 깨움은 blocked 하나(spawn-failed 를 겹치지 않는다). 사람이 되돌린 뒤 다음 턴이 서면 blocked 가 걷힌다.
#[test]
fn agy_workspace_refusal_blocks_a_resumed_attempt() {
    use super::agy_workspace::REASON;
    let (h, run, c) = harness("agyws", Vec::new());
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    h.finish(&att, Act::Nothing);
    let seq0 = h.o.lock().runs.get(&run).unwrap().run.seq;
    *h.turns.fail_with.lock().unwrap() = Some(format!("{REASON}: .agents/hooks.json, _agent/mcp_config.json"));
    let v = h.send(&c, "p1", &att, "continue").unwrap();
    assert_eq!((v["state"].as_str(), v["reason"].as_str()), (Some("rejected"), Some(REASON)), "{v}");
    assert_eq!(h.state(&run, &att), "idle");
    assert!(!h.resolves(&h.last_job(&att).token), "서지 못한 턴의 토큰은 곧바로 거둔다");
    let a = h.attempt(&run, &att);
    assert_eq!(a["turns"].as_array().unwrap().last().unwrap()["reason"], REASON);
    let need = a["blocked"]["need"].as_str().unwrap_or_default().to_string();
    assert!(need.contains(".agents/hooks.json") && need.contains("_agent/mcp_config.json") && need.contains("revert"), "{a}");
    let kinds: Vec<String> = h.o.notices_view().as_array().unwrap().iter().map(|n| n["kind"].as_str().unwrap().to_string()).collect();
    assert!(kinds.iter().any(|k| k == "worker-blocked") && !kinds.iter().any(|k| k == "spawn-failed"), "{kinds:?}");
    {
        let g = h.o.lock();
        let r = &g.runs.get(&run).unwrap().run;
        let wakes: Vec<&str> = super::wake::wake_items(r, seq0, r.seq).items.iter().map(|i| i.what.word()).collect();
        assert!(wakes.contains(&"blocked") && !wakes.contains(&"spawn-failed"), "{wakes:?}");
    }
    // 사람이 되돌린 뒤 — 다음 턴이 서면 blocked 가 걷힌다
    h.send(&c, "p2", &att, "go on").unwrap();
    assert!(h.attempt(&run, &att)["blocked"].is_null());
}

/// 첫 턴이 검사에 걸리면 이을 대화가 없다 — 끝 상태(`exited`) · spawn-failed 알림의 상세는 낱말 하나(화면이 할 일 문구로 바꾼다).
#[test]
fn agy_workspace_refusal_on_a_first_turn_is_spawn_failed() {
    use super::agy_workspace::REASON;
    let (h, run, c) = harness("agyws1", Vec::new());
    let t = h.task(&c, "t");
    *h.turns.fail_with.lock().unwrap() = Some(format!("{REASON}: .agents/hooks.json"));
    let att = h.spawn(&c, "s1", &t, WRITER).unwrap()["attemptId"].as_str().unwrap().to_string();
    assert_eq!(h.state(&run, &att), "exited");
    assert!(h.attempt(&run, &att)["blocked"].is_null());
    let n = h.o.notices_view().as_array().unwrap().iter().find(|n| n["kind"] == "spawn-failed").cloned().expect("spawn-failed 알림");
    assert_eq!(n["detail"], REASON, "{n}");
}

/// 시작 커밋에 Antigravity 훅이 있어 막힌 턴 — 낱말은 `agy-workspace-hooks`. 이어지는 턴은 `idle` + blocked(되돌리기가 아니라 반려 · 다른 아티스트가 할 일),
/// 첫 턴은 spawn-failed(상세 = 그 낱말).
#[test]
fn agy_workspace_hooks_refusal_has_its_own_word() {
    use super::agy_workspace::HOOKS_REASON;
    let (h, run, c) = harness("agyhooks", Vec::new());
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    h.finish(&att, Act::Nothing);
    *h.turns.fail_with.lock().unwrap() = Some(format!("{HOOKS_REASON}: .agents/hooks.json"));
    let v = h.send(&c, "p1", &att, "continue").unwrap();
    assert_eq!((v["state"].as_str(), v["reason"].as_str()), (Some("rejected"), Some(HOOKS_REASON)), "{v}");
    assert_eq!(h.state(&run, &att), "idle");
    let a = h.attempt(&run, &att);
    assert_eq!(a["turns"].as_array().unwrap().last().unwrap()["reason"], HOOKS_REASON);
    let need = a["blocked"]["need"].as_str().unwrap_or_default().to_string();
    assert!(need.contains(".agents/hooks.json") && need.contains("Claude or Codex") && !need.contains("revert"), "{a}");

    let (h, run, c) = harness("agyhooks1", Vec::new());
    let t = h.task(&c, "t");
    *h.turns.fail_with.lock().unwrap() = Some(format!("{HOOKS_REASON}: .agents/hooks.json"));
    let att = h.spawn(&c, "s1", &t, WRITER).unwrap()["attemptId"].as_str().unwrap().to_string();
    assert_eq!(h.state(&run, &att), "exited");
    let n = h.o.notices_view().as_array().unwrap().iter().find(|n| n["kind"] == "spawn-failed").cloned().expect("spawn-failed 알림");
    assert_eq!(n["detail"], HOOKS_REASON, "{n}");
}

/// agy 턴 전 검사의 기준은 **Run 시작 커밋**이다 — Attempt base(수락을 담은 통합 머리 · 의존 트랙의 수락 커밋)는 다른 트랙의 AI 가 쓰고 AI 조정자가
/// 수락한 커밋일 수 있다. 쓰기형 첫 턴 · 이어지는 턴 · 검토자 모두 같은 값을 싣는다(서버 손 `agy_workspace_gate` 가 이 칸만 본다).
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn agy_workspace_base_is_the_run_start_commit() {
    let (h, run, c) = harness("agyws-base", Vec::new());
    let start = h.o.lock().runs[&run].run.integration.clone().unwrap().base_commit;
    let a = h.task(&c, "a");
    let wa = h.spawn_ok(&c, "s1", &a, WRITER);
    assert_eq!(h.last_job(&wa).start_commit.as_deref(), Some(start.as_str()));
    h.finish(&wa, Act::Report("a.txt"));
    h.update(&c, &run, "acc-a", &a, "accepted").unwrap();
    let head = h.o.lock().runs[&run].run.integration.clone().unwrap().expected_head;
    assert_ne!(head, start, "수락이 통합 머리를 올렸다");
    // 의존 트랙 — worktree 기준은 수락을 담은 통합 머리, 검사 기준은 시작 커밋
    let b = call(&h.o, &c, "create_task", json!({ "requestId": "b", "title": "b", "goal": "g", "dependsOn": [a] })).unwrap()["task"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let wb = h.spawn_ok(&c, "s2", &b, WRITER);
    let job = h.last_job(&wb);
    assert_eq!(job.base, spawn::Base::Commit(head.clone()));
    assert_eq!(job.start_commit.as_deref(), Some(start.as_str()));
    // 이어지는 턴(Reuse 의 base = 통합 머리)
    h.finish(&wb, Act::Nothing);
    h.send(&c, "p1", &wb, "go on").unwrap();
    let job = h.last_job(&wb);
    assert_eq!(job.reuse.as_ref().map(|r| r.base_commit.as_str()), Some(head.as_str()));
    assert_eq!(job.start_commit.as_deref(), Some(start.as_str()));
    // 검토자(보고의 base = 통합 머리)
    h.finish(&wb, Act::Report("b.txt"));
    let rv = h.spawn_ok(&c, "j1", &b, JUDGE);
    let job = h.last_job(&rv);
    assert_eq!(job.review.as_ref().and_then(|r| r.base.as_deref()), Some(head.as_str()));
    assert_eq!(job.start_commit.as_deref(), Some(start.as_str()));
}

#[test]
fn quiet_wait_batches_writer_startup_but_never_skips_other_events() {
    let (h, run, c) = harness("quiet", vec![]);
    let first = call(&h.o, &c, "get_run", json!({"progress":true})).unwrap();
    let task = h.task(&c, "t");
    h.spawn_ok(&c, "s", &task, WRITER);
    {
        let mut g = h.o.lock();
        let slot = g.runs.get_mut(&run).unwrap();
        slot.wake.cap = Some(slot.run.album.as_ref().unwrap().wake_max);
    }
    let wait = |base: &Value| call(&h.o, &c, "wait_run", json!({
        "base": base["snapshot"], "until":"quiet", "timeoutSeconds":1, "fields":true
    })).unwrap();
    let q = wait(&first);
    assert_eq!(q["timedOut"], true, "{q}");
    assert_eq!(q["canYield"], true);
    assert_eq!(q["changes"]["rows"]["tasks"]["0"]["id"], task);
    assert!(q["changes"]["rows"]["attempts"]["0"]["lastTurn"].is_object());
    assert!(call(&h.o, &c, "wait_run", json!({"until":"quiet"})).is_err());
    {
        let mut g = h.o.lock();
        g.runs.get_mut(&run).unwrap().run.bump(h.o.now(), Actor::Human, "board_posted", None, "note");
    }
    let event = wait(&q);
    assert_eq!(event["satisfied"], true);
    assert!(event.get("canYield").is_none());
    let stale = wait(&q);
    assert!(stale["run"].is_object());
    assert!(stale.get("canYield").is_none());
    {
        let mut g = h.o.lock();
        let r = &mut g.runs.get_mut(&run).unwrap().run;
        r.bump(h.o.now(), Actor::Server, "worker_failed", None, "failed");
        r.log.clear();
    }
    let lost = wait(&stale);
    assert_eq!(lost["satisfied"], true);
    assert!(lost.get("canYield").is_none());
}

#[test]
fn compact_wait_only_suggests_yield_for_quiet_workers_with_wakes_available() {
    let (h, run, c) = harness("yield", vec![]);
    let task = h.task(&c, "t");
    h.spawn_ok(&c, "s", &task, WRITER);
    let first = call(&h.o, &c, "get_run", json!({"compact":true})).unwrap();
    {
        let mut g = h.o.lock();
        let slot = g.runs.get_mut(&run).unwrap();
        let cap = slot.run.album.as_ref().unwrap().wake_max;
        let ready = |s: &Slot| super::wake::can_yield(s, h.o.now());
        assert!(!ready(slot));
        slot.wake.cap = Some(cap);
        slot.wake.segment = cap;
        assert!(!ready(slot));
        slot.wake.segment = 0;
        slot.wake.failed = true;
        assert!(!ready(slot));
        slot.wake.failed = false;
        slot.run.album.as_mut().unwrap().wake_max = 0;
        slot.wake.cap = Some(0);
        assert!(!ready(slot));
        slot.run.album.as_mut().unwrap().wake_max = cap;
        slot.wake.cap = Some(cap);
        assert!(ready(slot));
    }
    let wait = |base: &Value, until: &str| call(&h.o, &c, "wait_run",
        json!({"base":base["snapshot"],"until":until,"timeoutSeconds":1})).unwrap();
    let quiet = wait(&first, "any");
    assert_eq!(quiet["timedOut"], true);
    assert_eq!(quiet["canYield"], true);
    let board = wait(&quiet, "board");
    assert!(board.get("canYield").is_none());
    h.task(&c, "next");
    assert!(wait(&board, "any").get("canYield").is_none());
    assert!(!super::wake::can_yield(&h.o.lock().runs[&run], h.o.now()));
}

/// 서버 손이 시한 안에 결과를 못 알리면 `started{launching}`(예약은 섰다) — 뒤늦게 서지 못하면 Attempt 는 `idle` 로 돌아온다.
#[test]
fn turn_start_wait_is_bounded() {
    let (h, run, c) = harness("launching", Vec::new());
    h.o.set_turn_start_wait_ms(30);
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    h.finish(&att, Act::Nothing);
    h.turns.hold_next.store(true, Ordering::SeqCst);
    let v = h.send(&c, "p1", &att, "continue").unwrap();
    assert_eq!((v["state"].as_str(), v["launching"].as_bool()), (Some("started"), Some(true)), "{v}");
    assert_eq!(h.state(&run, &att), "running", "예약은 섰다 — 다음 지시는 busy");
    assert_eq!(code(h.send(&c, "p2", &att, "more")), "busy");
    h.o.attempt_spawn_failed(&run, &att, "spawn: late failure");
    assert_eq!(h.state(&run, &att), "idle");
}

/// D9 — 작업자 토큰은 턴 단위: 턴이 끝나 확인되면 거두고 `idle` 에는 산 토큰이 없다. 다음 턴은 새 토큰(옛 토큰은 다시 풀리지 않는다).
#[test]
fn idle_has_no_live_token() {
    let (h, run, c) = harness("idletok", Vec::new());
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    let t1 = h.last_job(&att).token;
    assert!(h.resolves(&t1));
    h.finish(&att, Act::Nothing);
    assert_eq!(h.state(&run, &att), "idle");
    assert!(!h.resolves(&t1));
    let live: Vec<String> = h.o.lock().tokens.iter().filter(|(_, b)| b.attempt_id.as_deref() == Some(att.as_str())).map(|(t, _)| t.clone()).collect();
    assert!(live.is_empty(), "idle Attempt 에 묶인 토큰이 없다");
    h.send(&c, "p1", &att, "go").unwrap();
    let t2 = h.last_job(&att).token;
    assert_ne!(t1, t2);
    assert!(h.resolves(&t2) && !h.resolves(&t1));
}

/// 4-5 — `idle` 은 동시 자리를 차지하지 않는다(턴이 도는 것만 센다) · 이어 가려면 자리가 있어야 한다.
#[test]
fn idle_attempt_holds_no_slot() {
    let (h, run, c) = harness("idle", Vec::new());
    {
        // 동시 한도는 Run 의 값 — 시험은 Run 장부를 좁힌다.
        h.o.lock().runs.get_mut(&run).unwrap().run.limits.max_concurrent_workers = 1;
    }
    let t1 = h.task(&c, "t1");
    let t2 = h.task(&c, "t2");
    let a1 = h.spawn_ok(&c, "s1", &t1, WRITER);
    assert_eq!(code(h.spawn(&c, "s2", &t2, WRITER)), "worker-limit", "도는 턴이 자리를 쥔다");
    h.finish(&a1, Act::Nothing);
    assert_eq!(h.state(&run, &a1), "idle");
    let a2 = h.spawn_ok(&c, "s2", &t2, WRITER);
    // a1 을 이으려면 자리가 있어야 한다(a2 가 쥐었다).
    assert_eq!(code(h.send(&c, "p1", &a1, "go")), "worker-limit");
    h.finish(&a2, Act::Nothing);
    assert_eq!(h.send(&c, "p1", &a1, "go").unwrap()["state"], "started");
}

/// 막힌 작업자는 대기 상태로 돌아가도 worktree 와 Task 를 계속 쥔다.
#[test]
fn blocked_is_non_terminal_and_keeps_worktree() {
    let (h, run, c) = harness("blockedwt", Vec::new());
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    h.finish(&att, Act::Blocked("network access"));
    let a = h.attempt(&run, &att);
    assert_eq!((a["state"].as_str(), a["blocked"]["need"].as_str()), (Some("idle"), Some("network access")));
    let wt = a["worktree"].as_str().unwrap().to_string();
    assert!(Path::new(&wt).is_dir() && h.o.worktree_in_use(&run, &wt));
    assert_eq!(h.task_view(&run, &t)["state"], "active");
    assert_eq!(code(h.update(&c, &run, "a", &t, "accepted")), "not-reported");
    assert_eq!(code(h.spawn(&c, "s2", &t, WRITER)), "task-busy", "열린 Attempt 가 있는 Task");
    // 사람 쪽 요약에 blocked 작업자 수.
    let snap = h.o.snapshot();
    let row = snap.as_array().unwrap().iter().find(|r| r["runId"] == run.as_str()).unwrap().clone();
    assert_eq!(row["blocked"], 1, "{row}");
    // 멈추면 닫히고(산 프로세스가 없어 곧바로) worktree 는 이어 쓸 수 있다.
    call(&h.o, &c, "stop_worker", json!({ "requestId": "x", "attemptId": att })).unwrap();
    assert_eq!(h.state(&run, &att), "stopped");
    assert!(!h.o.worktree_in_use(&run, &wt));
    assert!(Path::new(&wt).is_dir(), "worktree 는 지우지 않는다");
}

/// 판정 없이 끝난 검토자는 대화를 잇지 못하며 새 검토자가 그 자리를 쓸 수 있다.
#[test]
fn reviewer_no_verdict_is_closed() {
    let (h, run, c) = harness("noverdict", vec![(JUDGE, 1)]);
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    h.finish(&att, Act::Report("x.txt"));
    let rv = h.spawn_ok(&c, "j1", &t, JUDGE);
    assert_eq!(h.task_view(&run, &t)["review"]["active"], rv.as_str());
    h.finish(&rv, Act::Nothing);
    assert_eq!(h.state(&run, &rv), "exited");
    assert!(h.task_view(&run, &t)["review"]["active"].is_null());
    assert_eq!(code(h.send(&c, "p", &rv, "again")), "not-a-worker");
    let kinds: Vec<String> = h.o.notices_view().as_array().unwrap().iter().map(|n| n["kind"].as_str().unwrap().to_string()).collect();
    assert!(kinds.iter().any(|k| k == "reviewer-exited"), "{kinds:?}");
    // 자리가 비었으니 새 판정형이 선다.
    h.spawn_ok(&c, "j2", &t, JUDGE);
}

/// 수락 규칙을 못 채우면 부족한 판정과 남은 검토 횟수를 돌려준다.
#[test]
fn accept_rule_unmet_shape() {
    let (h, run, c) = harness("unmet", vec![(JUDGE, 2)]);
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    h.finish(&att, Act::Report("x.txt"));
    let rv = h.spawn_ok(&c, "j1", &t, JUDGE);
    h.finish(&rv, Act::Verdict("pass"));
    let (cd, b) = body(h.update(&c, &run, "a1", &t, "accepted"));
    assert_eq!(cd, "accept-rule-unmet");
    let u = &b["unmet"][0];
    assert_eq!(
        (u["rule"].as_str(), u["role"].as_str(), u["roleName"].as_str(), u["need"].as_u64(), u["have"].as_u64(), u["last"].as_str()),
        (Some("judgment"), Some(JUDGE), Some("검토"), Some(2), Some(1), Some("pass"))
    );
    assert_eq!(b["reviewsLeft"], DEFAULT_MAX_REVIEWS - 1);
    assert_eq!(b["hint"], format!("spawn_worker role={JUDGE}"));
    // get_run 의 수락 준비도 같은 판정.
    let g = call(&h.o, &c, "get_run", json!({})).unwrap();
    let tv = g["tasks"].as_array().unwrap().iter().find(|x| x["id"] == t.as_str()).unwrap().clone();
    assert_eq!(tv["acceptReadiness"]["ok"], false);
}

/// 사람이 수락하면 채우지 못한 수락 규칙을 산출물에 면제로 남긴다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn human_accept_waives_rules_recorded() {
    let (h, run, c) = harness("waive", vec![(JUDGE, 1)]);
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    h.finish(&att, Act::Report("x.txt"));
    let v = h.task_view(&run, &t)["version"].as_u64().unwrap();
    h.o.human_review(&run, &t, v, Decision::Accepted).unwrap();
    assert_eq!(h.task_view(&run, &t)["state"], "accepted");
    let d = h.o.run_detail(&run).unwrap();
    let acc = d["accepted"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(acc["waived"][0]["rule"], "judgment", "{acc}");
    assert_eq!(acc["waived"][0]["role"], JUDGE);
    assert_eq!((acc["waived"][0]["need"].as_u64(), acc["waived"][0]["have"].as_u64()), (Some(1), Some(0)));
    assert!(h.audits().iter().any(|r| r.event == "accept_waived"));
}

/// 옛 `review_waived*`(2차 `requireReview`) 산출물은 `{rule: "review"}` 면제 한 줄로 읽힌다.
#[test]
fn old_review_waiver_reads_as_rule() {
    let a: AcceptedArtifact = serde_json::from_value(json!({
        "taskId": "task-1", "attemptId": "att-1", "reportId": "rep-1", "commitOid": "a", "reviewer": "human", "acceptedAt": 1,
        "reviewWaivedBy": "human"
    }))
    .unwrap();
    let w = a.waivers();
    assert_eq!(w.len(), 1);
    assert_eq!(w[0].rule, "review");
}

/// 4-5 표 — send_prompt 관문의 나머지: 보고한 Attempt(`reported`) · 멈춘 Attempt(`closed`) · 글 상한.
#[test]
fn send_prompt_gates_closed_and_text() {
    let (h, run, c) = harness("gates", Vec::new());
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    h.finish(&att, Act::Report("x.txt"));
    assert_eq!(code(h.send(&c, "p1", &att, "go")), "reported");
    h.update(&c, &run, "rj", &t, "rejected").unwrap();
    let a2 = h.spawn_ok(&c, "s2", &t, WRITER);
    h.finish(&a2, Act::Nothing);
    assert_eq!(code(h.send(&c, "p2", &a2, &"x".repeat(super::resume::RESUME_TEXT_MAX + 1))), "text-too-long");
    call(&h.o, &c, "stop_worker", json!({ "requestId": "st", "attemptId": a2 })).unwrap();
    assert_eq!(h.state(&run, &a2), "stopped", "idle 은 곧바로 닫힌다(산 프로세스가 없다)");
    assert_eq!(code(h.send(&c, "p3", &a2, "go")), "closed");
    assert!(h.turns.stops.lock().unwrap().is_empty(), "idle 닫기는 서버 손에 멈춤을 보내지 않는다");
}

/// 소스 훑기(보조) — 이어지는 지시는 resume 턴이다: `resume.rs` 에 PTY 쓰기 · 붙여넣기 · Enter 가 없고 서버 손(`launch`)만 부른다.
#[test]
fn send_prompt_is_resume_turn_not_pty() {
    let src = include_str!("resume.rs");
    let code: String = src.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
    for bad in ["write_blocking", "PtyIo", "\\x1b[200~", "\\r", "pty::", "sessions::"] {
        assert!(!code.contains(bad), "resume.rs 에 {bad}");
    }
    assert!(code.contains("l.launch(job)"));
    assert!(!std::path::Path::new("src/orchestration/deliver.rs").exists(), "붙여넣기 길(deliver.rs)은 걷혔다");
    assert!(!std::path::Path::new("src/orchestration/autostop.rs").exists());
}

/// 2-4 · D5 — 무인 검증은 후보마다 지금 맡기기 · 명령 해시 · 확인 칸으로 다시 판정한다(거두면 **새** 무인 실행이 서지 않는다 — 사람 확인으로).
/// 이미 도는 검증은 끊지 않는다(판정은 후보 단계 `after_candidate` 에서만 부른다 — 실행 중 경로에는 없다).
#[test]
fn turn_mcp_file_owned_by_turn() {
    assert_eq!(spawn::turn_claim_key("att-0123456789abcdef0123456789abcdef", 3), "orch-0123456789abcdef0123456789abcdef-t3");
    let w = include_str!("../server/workers.rs");
    let w = w.split("mod tests {").next().unwrap();
    assert!(w.contains("write_worker_config(&job.attempt_id, job.turn.n, port, &job.token, &job.stream, extra)"));
    let m = include_str!("../agent_mcp.rs");
    assert!(m.contains("format!(\"orch-{attempt_id}-t{turn}.json\")"));
    // 세션 서버가 뜰 때 주인 없는 턴 파일을 쓸어 낸다.
    assert!(include_str!("../server/serve.rs").contains("sweep_turn_leftovers"));
}

/// 가짜 작업자(`AYNX_DEV_FAKE_AGENT`)는 개발 빌드에만 — 릴리스 스텁은 환경을 읽지 않는다(소스 훑기).
#[test]
fn fake_agent_is_debug_only() {
    let w = include_str!("../server/workers.rs");
    let at = w.find("AYNX_DEV_FAKE_AGENT\")").expect("가짜 작업자 길");
    let before = &w[..at];
    let attr = before.rfind("#[cfg(debug_assertions)]").expect("개발 빌드 전용 표식");
    assert!(!before[attr..].contains("#[cfg(not(debug_assertions))]"));
    let stub = &w[w.find("#[cfg(not(debug_assertions))]\nfn dev_fake_agent()").or_else(|| w.find("#[cfg(not(debug_assertions))]\r\nfn dev_fake_agent()")).expect("릴리스 스텁")..];
    let stub = &stub[..stub.find('}').unwrap()];
    assert!(stub.contains("None") && !stub.contains("env::var"), "{stub}");
    assert_eq!(w.matches("AYNX_DEV_FAKE_AGENT\")").count(), 1);
    assert!(Path::new("../scripts/dev/fake-agent-headless.mjs").is_file(), "가짜 작업자 스크립트");
}

/// 작업자 stdout 의 모델 답변 본문은 Run 파일 · 사람 보기 · 감사에 싣지 않는다.
#[test]
fn stdout_bodies_never_persisted() {
    let dir = scratch("stdout-data");
    let (h, run, c) = harness_in("stdout", Vec::new(), Some(dir.clone()));
    let t = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s1", &t, WRITER);
    let end = h.finish(&att, Act::Say("SECRET-STDOUT-BODY-7"));
    assert_eq!(end.outcome.outcome, "ok");
    h.o.flush_saves();
    let file = std::fs::read_to_string(dir.join(format!("{run}.json"))).unwrap();
    let detail = h.o.run_detail(&run).unwrap().to_string();
    let audits: String = h.audits().iter().map(|r| serde_json::to_string(r).unwrap()).collect();
    for s in [&file, &detail, &audits] {
        assert!(!s.contains("SECRET-STDOUT"));
    }
    drop(h);
    let _ = std::fs::remove_dir_all(&dir);
}

/// E20 — Codex 쓰기형(`edit`)은 첫 턴 · resume 모두 네트워크를 켠다(샌드박스 안 — `full` 은 샌드박스 자체가 없다 · 판정형은 읽기 전용).
#[test]
fn codex_network_always_on() {
    for resume in [None, Some("019a0000-0000-7000-8000-000000000001")] {
        let x = turn::turn_argv(&TurnArgs {
            cli: WorkerCli::Codex,
            exe: "C:/bin/codex.exe",
            grade: Grade::Edit,
            resume,
            session_id: None,
            mcp_name: MCP,
            mcp_tools: WORKER_ALLOWED_TOOLS,
            mcp_config: None,
            mcp_url: "http://127.0.0.1:5/mcp",
            token_env: "T",
            allowed_commands: &[],
            read_rule: None,
            add_dir: None,
            cwd: Some("C:/wt"),
            codex_extra: &[],
            model_args: &[],
            append_file: None,
            developer_instructions: None,
            prompt: "[x]",
            perm: Default::default(),
        });
        assert!(!x.iter().any(|w| w.contains("network_access")), "app-server 는 인자가 아니라 thread 요청에 싣는다 — {x:?}");
        let a = TurnArgs {
            cli: WorkerCli::Codex,
            exe: "C:/bin/codex.exe",
            grade: Grade::Edit,
            resume,
            session_id: None,
            mcp_name: MCP,
            mcp_tools: WORKER_ALLOWED_TOOLS,
            mcp_config: None,
            mcp_url: "http://127.0.0.1:5/mcp",
            token_env: "T",
            allowed_commands: &[],
            read_rule: None,
            add_dir: None,
            cwd: Some("C:/wt"),
            codex_extra: &[],
            model_args: &[],
            append_file: None,
            developer_instructions: None,
            prompt: "[x]",
            perm: Default::default(),
        };
        let (_, p) = super::codex_app::thread_request(&a).unwrap();
        assert_eq!(p["config"]["sandbox_workspace_write"]["network_access"], true, "{p}");
        assert_eq!(p["config"]["windows"]["sandbox"], "unelevated");
    }
}

/// 2-3a — Claude 쓰기형의 설정 출처 통제: `edit` = A(`--restricted --tools <쓰기 셋>` — 사용자 설정은 싣되 도구를 좁힌다) · `full` = B
/// (`--setting-sources ""`), resume 턴도 같은 꼴(이 턴의 등급 — 아래 `resume_args_carry_this_turn_grade`).
#[test]
fn worker_args_control_setting_sources() {
    let edit = turn::turn_argv(&args_of_grade(WorkerCli::Claude, Grade::Edit, None));
    assert!(edit.windows(3).any(|w| w == ["--restricted", "--tools", turn::CLAUDE_EDIT_TOOLS]), "{edit:?}");
    assert!(!edit.iter().any(|w| w == "--setting-sources"));
    let full = turn::turn_argv(&args_of_grade(WorkerCli::Claude, Grade::Full, None));
    assert!(full.windows(2).any(|w| w == ["--setting-sources", ""]), "{full:?}");
    assert!(!full.iter().any(|w| w == "--restricted"));
}

/// 2-6 · S6 — resume 턴은 **이 턴의 등급**을 싣는다(Codex 쓰기형은 `thread/resume` 의 두 축 · Claude 는 권한 모드).
#[test]
fn resume_args_carry_this_turn_grade() {
    let r = Some("019a0000-0000-7000-8000-000000000001");
    let (m, p) = super::codex_app::thread_request(&args_of_grade(WorkerCli::Codex, Grade::Edit, r)).unwrap();
    assert_eq!((m, p["approvalPolicy"].as_str(), p["sandbox"].as_str()), ("thread/resume", Some("on-request"), Some("workspace-write")), "{p}");
    let (_, p) = super::codex_app::thread_request(&args_of_grade(WorkerCli::Codex, Grade::Full, r)).unwrap();
    assert_eq!((p["approvalPolicy"].as_str(), p["sandbox"].as_str()), (Some("never"), Some("danger-full-access")), "{p}");
    let c = turn::turn_argv(&args_of_grade(WorkerCli::Claude, Grade::Full, Some("11111111-2222-4333-8444-555555555555")));
    let pm = c.iter().position(|w| w == "--permission-mode").unwrap();
    assert_eq!(c[pm + 1], "bypassPermissions");
    assert!(c.windows(2).any(|w| w == ["--resume", "11111111-2222-4333-8444-555555555555"]));
}

/// 3-6 · D14 — 판정형 지시에는 `report_done` 이 없다(판정형의 도구는 `report_review`).
#[test]
fn reviewer_prompt_has_no_report_done() {
    let p = spawn::reviewer_prompt("att-1", "task-1", &"a".repeat(40), None, "C:/wt/x-rv");
    assert!(p.starts_with('[') && p.contains("report_review") && !p.contains("report_done"), "{p}");
}

fn args_of_grade(cli: WorkerCli, grade: Grade, resume: Option<&'static str>) -> TurnArgs<'static> {
    TurnArgs {
        cli,
        exe: "C:/bin/cli.exe",
        grade,
        resume,
        session_id: (resume.is_none() && cli == WorkerCli::Claude).then_some("11111111-2222-4333-8444-555555555555"),
        mcp_name: MCP,
        mcp_tools: WORKER_ALLOWED_TOOLS,
        mcp_config: (cli == WorkerCli::Claude).then_some("C:/x.json"),
        mcp_url: "http://127.0.0.1:5/mcp",
        token_env: "T",
        allowed_commands: &[],
        read_rule: None,
        add_dir: None,
        cwd: Some("C:/wt"),
        codex_extra: &[],
        model_args: &[],
        append_file: None,
        developer_instructions: None,
        prompt: "[x]",
        perm: Default::default(),
    }
}

/// Codex `app-server` — 승인은 JSON-RPC 승인 요청으로만 · TUI 감싸개 없음). 첫 턴 · resume 턴 · 등급 모두.
/// Codex `-a never exec --json` — TUI 감싸개 없음). 첫 턴 · resume 턴 · 등급 모두.
#[test]
fn worker_args_never_interactive() {
    for g in [Grade::Edit, Grade::Full] {
        for resume in [None, Some("11111111-2222-4333-8444-555555555555")] {
            let a = turn::turn_argv(&TurnArgs {
                cli: WorkerCli::Claude,
                exe: "C:/bin/claude.exe",
                grade: g,
                resume,
                session_id: resume.is_none().then_some("11111111-2222-4333-8444-555555555555"),
                mcp_name: MCP,
                mcp_tools: WORKER_ALLOWED_TOOLS,
                mcp_config: Some("C:/x.json"),
                mcp_url: "http://127.0.0.1:5/mcp",
                token_env: "T",
                allowed_commands: &[],
                read_rule: None,
                add_dir: None,
                cwd: Some("C:/wt"),
                codex_extra: &[],
                model_args: &[],
                append_file: None,
                developer_instructions: None,
                prompt: "[x]",
                perm: Default::default(),
            });
            assert_eq!(a[1], "-p");
            // (작업자 승인 1단계) 범위 밖 도구는 CLI 가 묻지 않고 stdout 제어 요청으로 온다 — 답은 서버(기억 허용 · 대화형 거절)나 사람 결정 op 만.
            // 대화형 도구는 아예 빼 둔다.
            assert!(!a.iter().any(|x| x == "--permission-prompts"), "{a:?}");
            let pp = a.iter().position(|x| x == "--permission-prompt-tool").expect("--permission-prompt-tool");
            assert_eq!(a[pp + 1], "stdio");
            let dis = a.iter().position(|x| x == "--disallowedTools").expect("--disallowedTools");
            assert_eq!(a[dis + 1], "AskUserQuestion,EnterPlanMode,ExitPlanMode");
            let x = turn::turn_argv(&TurnArgs {
                cli: WorkerCli::Codex,
                exe: "C:/bin/codex.exe",
                grade: g,
                resume,
                session_id: None,
                mcp_name: MCP,
                mcp_tools: WORKER_ALLOWED_TOOLS,
                mcp_config: None,
                mcp_url: "http://127.0.0.1:5/mcp",
                token_env: "T",
                allowed_commands: &[],
                read_rule: None,
                add_dir: None,
                cwd: Some("C:/wt"),
                codex_extra: &[],
                model_args: &[],
                append_file: None,
                developer_instructions: None,
                prompt: "[x]",
                perm: Default::default(),
            });
            // 쓰기형 Codex 는 app-server — 범위 밖은 승인 요청으로 와서 사람이 답한다(`codex_app`)
            assert_eq!(x[1], "app-server", "{x:?}");
            assert!(!x.iter().any(|w| w == "on-request" || w == "--no-daemon"));
        }
    }
}

/// 판 4 영속 — 헤드리스 Attempt(종류 · 역할 · blocked · 턴 · 끊김)와 Task 되돌림 수 · 산출물 면제가 파일을 왕복한다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn v3_headless_run_roundtrip() {
    let dir = scratch("v3-data");
    let (run, before) = {
        let (h, run, c) = harness_in("v3", vec![(JUDGE, 1)], Some(dir.clone()));
        let t = h.task(&c, "t");
        let att = h.spawn_ok(&c, "s1", &t, WRITER);
        h.finish(&att, Act::Blocked("network"));
        h.send(&c, "p1", &att, "go").unwrap();
        h.finish(&att, Act::Report("x.txt"));
        h.update(&c, &run, "rj", &t, "rejected").unwrap();
        let t2 = h.task(&c, "t2");
        let a2 = h.spawn_ok(&c, "s2", &t2, WRITER);
        h.finish(&a2, Act::Report("y.txt"));
        let v = h.task_view(&run, &t2)["version"].as_u64().unwrap();
        h.o.human_review(&run, &t2, v, Decision::Accepted).unwrap();
        h.o.flush_saves();
        let r = h.o.lock().runs.get(&run).unwrap().run.clone();
        (run, r)
    };
    let bytes = std::fs::read(dir.join(format!("{run}.json"))).unwrap();
    let v: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(v["version"], 4);
    let back = super::persist::decode(&bytes).unwrap();
    assert_eq!(back, before, "판 4 바이트 왕복");
    let a = &back.attempts[0];
    assert_eq!((a.kind, a.role_id.as_deref(), a.turns.len()), (Some(AttemptKind::Write), Some(WRITER), 2));
    assert_eq!(back.tasks[0].rework_count, 1);
    assert!(back.accepted.last().unwrap().waivers().iter().any(|w| w.rule == "judgment"));
    assert!(!String::from_utf8_lossy(&bytes).to_ascii_lowercase().contains("token"), "파일에 토큰 칸이 없다");
    let _ = std::fs::remove_dir_all(&dir);
}
