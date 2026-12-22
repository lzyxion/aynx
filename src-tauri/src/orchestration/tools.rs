//! 오케스트레이션 MCP 조율 도구 — 조정자 · 작업자 · 검토자. 스키마 · 설명은 영어 계약 글자다(MCP 표면은 표시 언어를 타지 않는다).
//!
//! 불변식:
//! - 도구는 역할에 따라서만 보이고 불린다 — 역할은 `/mcp` 인증이 서버 표에서 정한 [`Caller`] 다. 전역 토큰 · 타일 토큰에는 이 도구들이 없다
//!   (전역의 조율은 `not-a-tile`, 타일은 모르는 도구).
//! - 조정자의 조율은 자기 Run 안에서만 — 다른 `runId` 는 `not-found`(있는지 없는지도 흘리지 않는다). 조정자는 프로듀서 채팅의 호출자를
//!   서버 표의 묶음과 요청의 필수 `runId` · `gen` 으로 올린 것이다(`tile.rs`).
//! - 같은 (runId, requestId)의 재시도는 처음 쓰기 결과를 돌려준다. 후속 대기는 저장하지 않고 호출 시점에 읽는다.
//! - 키 전송 · 권한 응답 · 승인 · 실행 · 위임(역할 · 수락 규칙) 편집 도구는 어느 역할에도 없다. `send_prompt` 는 키 전송이 아니라 같은 대화를
//!   resume 하는 새 턴 하나다(`resume.rs`) — PTY 에 쓰는 길은 없다.
//! - `wait_run` 은 컨텍스트(거울) 잠금을 잡지 않는다(`mcp/rpc.rs` 가 그 앞에서 갈라낸다).

use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::model::*;
use super::store::{
    admit_call, check_dependencies, conflict, not_found_run, reason, state_error, view, writable, Caller, Inner,
    OrchError, Orchestration, Slot,
};
use crate::audit::OrchestrationAudit;

pub(crate) const COORDINATOR_TOOLS: &[&str] = &[
    "get_run",
    "create_task",
    "update_task",
    "wait_run",
    "spawn_worker",
    "stop_worker",
    "send_prompt",
    "read_worker",
    "get_diff",
    "complete_run",
    "post_board",
    "read_board",
];
pub(crate) const WORKER_TOOLS: &[&str] = &["get_task", "commit_changes", "report_done", "post_board", "read_board"];
/// 커밋 · 보고(`report_done`) · 조율 도구는 없다.
pub(crate) const REVIEWER_TOOLS: &[&str] = &["get_task", "get_diff", "report_review", "post_board", "read_board"];

const TITLE_MAX: usize = 200;
const GOAL_MAX: usize = 16 * 1024;
const TEXT_MAX: usize = 4 * 1024;
const REQUEST_ID_MAX: usize = 128;

const WAIT_DEFAULT_SECONDS: u64 = 60;
const WAIT_MAX_SECONDS: u64 = 120;

/// 프로듀서는 조율 도구 이름이면 늘 이 갈래로 온다 — 조정자인지는 [`Orchestration::call_tool`] 이 서버 표에서 판정한다.
/// 타일에는 이 갈래가 없어야 한다 — 조율 도구 이름이 모르는 도구로 거절된다(시험 `tile_token_cannot_open_or_coordinate`).
pub(crate) fn is_tool_for(caller: &Caller, name: &str) -> bool {
    match caller {
        Caller::Global | Caller::SideChat { .. } | Caller::Tile { .. } | Caller::ChatTile { .. } => false,
        // `adopt_run` 은 프로듀서 채팅만(조정자가 되기 전에도).
        Caller::Producer { .. } => COORDINATOR_TOOLS.contains(&name) || super::start::TILE_TOOLS.contains(&name),
        Caller::Coordinator { .. } => COORDINATOR_TOOLS.contains(&name),
        Caller::Worker { .. } => WORKER_TOOLS.contains(&name),
        Caller::Reviewer { .. } => REVIEWER_TOOLS.contains(&name),
    }
}

// 프로듀서 채팅은 깨움 턴마다 이 스키마를 싣는다 — 조율 스키마의 합은 예산 안이어야 한다(시험 `coordination_schemas_fit_budget`).
// 그래서 칸 설명은 비우고 `runId` · `gen` · `requestId` 의 뜻은 INSTRUCTIONS(`mcp/schema.rs`) · `get_run` 설명에 한 번만 둔다.

fn run_id_req() -> Value {
    json!({ "type": "string" })
}

fn gen_prop() -> Value {
    json!({ "type": "number" })
}

fn request_id_prop() -> Value {
    json!({ "type": "string" })
}

/// 예산 밖 — 작업자 · 검토자는 INSTRUCTIONS 의 조정자 절을 받지 않는다.
fn worker_request_id_prop() -> Value {
    json!({ "type": "string", "description": "Unique write ID (≤128 chars). Retry the identical call with the same requestId for its first result. Never reuse for a different call (request-id-reused)." })
}

fn s() -> Value {
    json!({ "type": "string" })
}

fn ids() -> Value {
    json!({ "type": "array", "items": { "type": "string" } })
}

/// 작업자 · 검토자의 Run 은 턴 토큰에서만 정한다. 조정자만 예상 Run · 세대를 함께 보낸다.
fn board_tool_schemas(coordinator: bool) -> [Value; 2] {
    let mut post = json!({
        "name": "post_board",
        "description": "Posts to this run's shared board. Set replyTo to a msg-… id to reply.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "requestId": if coordinator { request_id_prop() } else { worker_request_id_prop() },
                "body": s(),
                "kind": { "type": "string", "enum": ["note", "question", "decision", "handoff", "status"] },
                "mentions": ids(),
                "replyTo": s()
            },
            "required": ["requestId", "body"],
            "additionalProperties": false
        }
    });
    let mut read = json!({
        "name": "read_board",
        "description": "Reads this run's board after a board sequence number.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "afterSeq": { "type": "integer", "minimum": 0 },
                "limit": { "type": "integer", "minimum": 1 },
                "onlyMentionsForMe": { "type": "boolean" }
            },
            "additionalProperties": false
        }
    });
    if coordinator {
        for schema in [&mut post["inputSchema"], &mut read["inputSchema"]] {
            schema["properties"]["runId"] = run_id_req();
            schema["properties"]["gen"] = gen_prop();
        }
        post["inputSchema"]["required"] = json!(["runId", "gen", "requestId", "body"]);
        read["inputSchema"]["required"] = json!(["runId", "gen"]);
    }
    [post, read]
}

pub(crate) fn coordinator_tool_schemas() -> Vec<Value> {
    vec![
        json!({
            "name": "get_run",
            "description": "Use progress=true first, then wait_run. For turn history use compact=true alone. Every other coordination tool requires runId and gen.",
            "inputSchema": {
                "type": "object",
                "properties": { "runId": run_id_req(), "gen": gen_prop(), "compact": { "type": "boolean" }, "progress": { "type": "boolean" } },
                "additionalProperties": false
            }
        }),
        json!({
            "name": "create_task",
            "description": "Add todo. Put paths, symbols and dependencies in goal, boundaries in scope. After pause retry with the same requestId.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "runId": run_id_req(),
                    "gen": gen_prop(),
                    "requestId": request_id_prop(),
                    "title": s(),
                    "goal": s(),
                    "scope": s(),
                    "doneWhen": s(),
                    "dependsOn": ids()
                },
                "required": ["runId", "gen", "requestId", "title", "goal"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "update_task",
            "description": "Edit todo or set state alone at read version. Check get_diff first. Never reaccept failed verification. On review-pending wait_run until=reviewed. Final acceptance: waitBase=snapshot for wait_run until=settled_idle. A rejection closes the task's open worker. Respawn for rework or needsHuman=false conflicts. Follow accept-rule-unmet hints. Report rework-limit.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "runId": run_id_req(),
                    "gen": gen_prop(),
                    "requestId": request_id_prop(),
                    "taskId": s(),
                    "version": gen_prop(),
                    "waitBase": s(),
                    "title": s(),
                    "goal": s(),
                    "scope": s(),
                    "doneWhen": s(),
                    "dependsOn": ids(),
                    "state": { "type": "string", "enum": ["accepted", "rejected", "cancelled"] }
                },
                "required": ["runId", "gen", "requestId", "taskId", "version"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "wait_run",
            "description": "Wait ≤120s, base=snapshot, fields=true. quiet skips startup (canYield), any/board use run afterSeq, ready idle/finished, reviewed verdicts, reviewer_idle exit, settled integration, settled_idle both.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "runId": run_id_req(),
                    "gen": gen_prop(),
                    "afterSeq": gen_prop(),
                    "base": s(),
                    "fields": { "type": "boolean" },
                    "until": { "type": "string", "enum": ["any", "quiet", "ready", "reported", "settled", "settled_idle", "reviewed", "reviewer_idle", "board"] },
                    "attemptIds": ids(),
                    "taskIds": ids(),
                    "timeoutSeconds": gen_prop()
                },
                "required": ["runId", "gen"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "spawn_worker",
            "description": "Use get_run.roles[].id as role or adhoc. Writers default isolated. One read-only judge at a time. Judge only: waitBase=snapshot for wait_run until=reviewer_idle. On repo-changed alert the person and stop.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "runId": run_id_req(),
                    "gen": gen_prop(),
                    "requestId": request_id_prop(),
                    "taskId": s(),
                    "role": s(),
                    "waitBase": s(),
                    "adhoc": {
                        "type": "object",
                        "properties": {
                            "name": s(),
                            "kind": { "type": "string", "enum": ["write", "judge"] },
                            "cli": { "type": "string", "enum": ["claude", "codex", "agy"] },
                            "model": s(),
                            "effort": s(),
                            "instructions": s()
                        },
                        "required": ["name"],
                        "additionalProperties": false
                    },
                    "workspace": { "type": "string", "enum": ["isolated", "shared"] },
                    "reuseWorktreeOf": s()
                },
                "required": ["runId", "gen", "requestId", "taskId"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "stop_worker",
            "description": "Stops and closes one attempt; its worktree is kept.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "runId": run_id_req(),
                    "gen": gen_prop(),
                    "requestId": request_id_prop(),
                    "attemptId": s()
                },
                "required": ["runId", "gen", "requestId", "attemptId"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "send_prompt",
            "description": "Resume idle worker. launching:true failure returns to idle. On busy {attemptIds} wait_run until=ready with those ids and resend. Respawn reported or closed workers.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "runId": run_id_req(),
                    "gen": gen_prop(),
                    "requestId": request_id_prop(),
                    "attemptId": s(),
                    "text": s()
                },
                "required": ["runId", "gen", "requestId", "attemptId", "text"],
                "additionalProperties": false
            }
        }),
    ]
    .into_iter()
    .chain(std::iter::once(read_worker_schema()))
    .chain(std::iter::once(get_diff_schema()))
    .chain(std::iter::once(super::start::complete_run_schema()))
    .chain(board_tool_schemas(true))
    .collect()
}

fn get_diff_schema() -> Value {
    json!({
        "name": "get_diff",
        "description": "Fixed report files (≤500). inline=true adds small patches as one patch. Otherwise use path and page from 1. Never claim full coverage if truncated.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "runId": run_id_req(),
                "gen": gen_prop(),
                "taskId": s(),
                "inline": { "type": "boolean" },
                "reportId": s(),
                "path": s(),
                "page": gen_prop()
            },
            "required": ["runId", "gen", "taskId"],
            "additionalProperties": false
        }
    })
}

fn read_worker_schema() -> Value {
    json!({
        "name": "read_worker",
        "description": "Only for failures or gaps after report and diff. No agy transcript. Omit cursor first, then use returned cursor.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "runId": run_id_req(),
                "gen": gen_prop(),
                "attemptId": s(),
                "cursor": s()
            },
            "required": ["runId", "gen", "attemptId"],
            "additionalProperties": false
        }
    })
}

pub(crate) fn worker_tool_schemas() -> Vec<Value> {
    vec![
        json!({
            "name": "get_task",
            "description": "Reads the task you were started for: title, goal, scope, doneWhen and its state. Read-only — only your own task is visible. If you were started to resolve an integration conflict it also returns conflictResolution: the conflicting files (path, kind, base/ours/theirs blob ids — read them with git show <blob>), the integration head and the rules.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        }),
        json!({
            "name": "report_done",
            "description": "Reports how your task went — call it before you end your turn. outcome success or failure is your final report (once — the app records the worktree's HEAD commit, whether it has uncommitted changes and the changed files itself; commit with commit_changes first). \
    In a shared worktree, success covers only your consecutive commit_changes commits. Coordinate with the other workers and retry if there are uncommitted changes. \
    outcome **blocked** is not final: use it when something you need was denied (a command, network access, a folder — a person declined it, or it is outside your scope) — say exactly what in summary/notes and do not revert your changes. Your attempt stays open with your work in the worktree; the coordinator tells a person and resumes you in this same conversation once it is allowed (you may commit and report again then). \
    A success report with uncommitted changes cannot be accepted, nor one whose worktree left its branch or whose HEAD does not descend from the task's base (mismatch). noChanges: true means your branch has no new commit and nothing changed. A report is not an acceptance — the coordinator or a person reviews it. \
    If you resolve an integration conflict, a success report must list every conflicting file in resolved [{path, how}] (unresolved-conflicts otherwise) and the reported commit must have no conflict markers left in them (conflict-markers-left) — both refusals record nothing: fix it and call report_done again. \
    Refused with already-reported (you already reported success or failure — retry with the same requestId to read the first result) or stale-attempt (a newer worker owns the task). After report_done, end your turn. \
    Returns: {reportId, commitOid, dirty, changedFiles, late, taskState, warning?} — for blocked {blocked: true, note}.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "requestId": worker_request_id_prop(),
                    "outcome":{ "type": "string", "enum": ["success", "failure", "blocked"] },
                    "summary": { "type": "string", "description": "Brief change, result and checks (passed, failed or not run). Omit routine file lists, commit ids and logs (≤8 KiB)" },
                    "notes": { "type": "string", "description": "Optional risks, handoff or minimal reproduction. If blocked, specify exactly what you need (≤16 KiB)" },
                    "resolved": {
                        "type": "array",
                        "description": "conflict resolvers only: one item per conflicting file — how you resolved it (≤500 characters)",
                        "items": {
                            "type": "object",
                            "properties": { "path": { "type": "string" }, "how": { "type": "string" } },
                            "required": ["path", "how"],
                            "additionalProperties": false
                        }
                    }
                },
                "required": ["requestId", "outcome", "summary"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "commit_changes",
            "description": "Commits changes in your own worktree — **the app runs git for you** (you do not need write access to .git). You decide what to commit: selection \"all\" (every change in your worktree: added, modified, deleted and new files that are not ignored) or {paths: [files relative to your worktree]} (only those files — the rest stays uncommitted and is listed in remaining). \
    In a shared worktree, selection.paths is required. List only your files and keep your commits consecutive. \
    The commit goes to your attempt's branch only, with the repository's git identity and trailers naming your task and attempt; hooks do not run. You cannot choose the folder, branch, author or git options. \
    Pass expectedHead (the commit you think your branch is at) to make sure nothing moved meanwhile. You may commit several times; call report_done once at the end. \
    Refused with head-moved (your branch moved — read it and retry with a new requestId), branch-mismatch (switch back to your branch), nothing-to-commit, path-outside (a path outside your worktree or under .git), filters-configured (a file uses a git clean/process filter such as Git LFS — tell the person, they must commit it), conflict-markers-left (you resolve a conflict and a conflicting file still has conflict markers), no-git-identity (a person must set user.name / user.email), already-reported, stale-attempt. \
    Retrying with the same requestId returns the first result. Returns: {commitSha, parent, branch, files, remaining, remainingTruncated, latestSeq, warning?}.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "requestId": worker_request_id_prop(),
                    "message":{ "type": "string", "description": "the commit message (≤8 KiB) — the first line is the subject" },
                    "selection": {
                        "description": "\"all\", or {\"paths\": [\"src/a.rs\", …]} (files relative to your worktree, at most 500)",
                        "oneOf": [
                            { "type": "string", "enum": ["all"] },
                            {
                                "type": "object",
                                "properties": { "paths": { "type": "array", "items": { "type": "string" } } },
                                "required": ["paths"],
                                "additionalProperties": false
                            }
                        ]
                    },
                    "expectedHead": { "type": "string", "description": "optional: the commit id your branch should be at now (7..40 hex)" }
                },
                "required": ["requestId", "message", "selection"],
                "additionalProperties": false
            }
        }),
    ]
    .into_iter()
    .chain(board_tool_schemas(false))
    .collect()
}

pub(crate) fn reviewer_tool_schemas() -> Vec<Value> {
    vec![
        json!({
            "name": "get_task",
            "description": "Your review task, report, changed files, fixed base and commit, readOnlyFolder and stillCurrent.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        }),
        json!({
            "name": "get_diff",
            "description": "Fixed review diff. List files (≤500) with inline=true for a combined patch up to 32 KiB. If absent use path and page 1 through pages per file. Never claim full coverage if truncated.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "inline": { "type": "boolean" },
                    "path": s(),
                    "page": { "type": "number", "description": "Patch page for path, from 1 (default)." }
                },
                "additionalProperties": false
            }
        }),
        json!({
            "name": "report_review",
            "description": "Call once then end your turn. Pass only if the change meets the task with no required fixes. Otherwise request changes with concrete findings (file and line where possible). Advisory only. A superseded report makes the verdict stale, a stopped session or run makes it late. Returns reviewId, verdict, state and latestSeq. Retry already-reported with the original requestId.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "requestId": worker_request_id_prop(),
                    "verdict":{ "type": "string", "enum": ["pass", "changes-requested"] },
                    "summary": { "type": "string", "description": "your overall judgement (≤4 KiB)" },
                    "findings": { "type": "array", "items": { "type": "string" }, "description": "optional: at most 20 short findings (each ≤500 characters)" }
                },
                "required": ["requestId", "verdict", "summary"],
                "additionalProperties": false
            }
        }),
    ]
    .into_iter()
    .chain(board_tool_schemas(false))
    .collect()
}

// ── 인자 ──

/// 다시 `idle` 로 지시를 받을 일이 없다.
pub(super) fn ready_passed(a: &Attempt) -> bool {
    matches!(
        a.state,
        AttemptState::Reported
            | AttemptState::Exited
            | AttemptState::ExitUnconfirmed
            | AttemptState::Stopping
            | AttemptState::Stopped
            | AttemptState::StopUnconfirmed
    ) || (a.state == AttemptState::Idle && a.conversation_broken)
}

// quiet은 직전 보기부터 장부가 연속이고 조정자 자신의 작업 생성 · 쓰기형 기동만 있을 때만 더 기다린다.
// 잘려서 확인할 수 없는 사건, 다른 주체의 변경과 미지의 사건은 곧바로 반환한다.
fn startup_only(run: &Run, base: u64) -> bool {
    let mut seq = run.seq;
    for e in run.log.iter().rev().take_while(|e| e.seq > base) {
        if e.seq != seq {
            return false;
        }
        seq -= 1;
        match (e.actor, e.action.as_str()) {
            (Actor::Coordinator, "task_created" | "worker_spawning") => continue,
            (Actor::Server, "worktree_created") => {}
            (Actor::Server, "worker_started" | "turn_started") if e.outcome == "running" => {}
            _ => return false,
        }
        if !run.attempts.iter().any(|a| e.target.as_ref() == Some(&a.id) && a.kind == Some(AttemptKind::Write)) {
            return false;
        }
    }
    seq == base
}

// 승인이나 실패 처리가 필요한데 검토자 프로세스까지 기다리지는 않는다.
fn needs_attention(slot: &Slot, until: &str, task_ids: Option<&[String]>) -> bool {
    let r = &slot.run;
    r.state != RunState::Running || r.hold.is_some() || slot.persist.failing.is_some()
        || r.worker_approvals.iter().any(|a| a.state == ApprovalState::Pending)
        || r.jobs.iter().any(|j| j.phase == JobPhase::AwaitingApproval)
        || (until == "settled_idle" && r.tasks.iter().any(|t| {
            task_ids.is_none_or(|ids| ids.contains(&t.id))
                && matches!(t.state, TaskState::Conflict | TaskState::Reported | TaskState::Rejected | TaskState::Cancelled)
        }))
}

// 후속 대기는 이 요청이 띄운 검토의 상태를 본다. 무판정 종료·반려·대상 교체를 통과로 읽지 않는다.
fn write_needs_attention(run: &Run, write: &Value) -> bool {
    let Some(id) = write["attemptId"].as_str() else { return false };
    let Some(task) = write["taskId"].as_str().and_then(|id| run.task(id)) else { return true };
    if task.state != TaskState::Reported || super::review::current_report(run, task).as_deref() != write["reviewOf"]["reportId"].as_str() {
        return true;
    }
    match super::review::review_state(run, task) {
        ("pending", _) => task.review.active.as_deref() != Some(id),
        ("pass", Some(report)) => report.attempt_id != id,
        _ => true,
    }
}

pub(super) fn bad(msg: impl Into<String>) -> OrchError {
    OrchError::new(reason::INVALID_ARGUMENT, msg)
}

pub(super) fn arg<'a>(args: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    args.and_then(|a| a.get(key)).filter(|v| !v.is_null())
}

pub(super) fn opt_text(args: Option<&Value>, key: &str, max: usize) -> Result<Option<String>, OrchError> {
    match arg(args, key) {
        None => Ok(None),
        Some(Value::String(s)) if s.len() <= max => Ok(Some(s.clone())),
        Some(Value::String(_)) => Err(bad(format!("{key} is longer than {max} bytes"))),
        Some(_) => Err(bad(format!("{key} must be a string"))),
    }
}

pub(super) fn req_text(args: Option<&Value>, key: &str, max: usize) -> Result<String, OrchError> {
    let s = opt_text(args, key, max)?.ok_or_else(|| bad(format!("{key} is required")))?;
    if s.trim().is_empty() {
        return Err(bad(format!("{key} must not be empty")));
    }
    Ok(s)
}

pub(super) fn request_id(args: Option<&Value>) -> Result<String, OrchError> {
    let r = req_text(args, "requestId", REQUEST_ID_MAX)?;
    if r.chars().any(char::is_control) {
        return Err(bad("requestId must not contain control characters"));
    }
    Ok(r)
}

fn deps_arg(args: Option<&Value>) -> Result<Option<Vec<String>>, OrchError> {
    match arg(args, "dependsOn") {
        None => Ok(None),
        Some(Value::Array(items)) => {
            let mut out: Vec<String> = Vec::new();
            for v in items {
                let s = v.as_str().ok_or_else(|| bad("dependsOn must be an array of task ids"))?;
                if !out.iter().any(|x| x == s) {
                    out.push(s.to_string());
                }
            }
            if out.len() > Limits::default().max_tasks as usize {
                return Err(bad("dependsOn is too long"));
            }
            Ok(Some(out))
        }
        Some(_) => Err(bad("dependsOn must be an array of task ids")),
    }
}

pub(super) fn coordinator_slot<'g>(
    g: &'g mut Inner,
    run_id: &str,
    gen: u32,
    args: Option<&Value>,
    now: u64,
) -> Result<&'g mut Slot, OrchError> {
    let slot = coordinator_gate(g, run_id, gen, args)?;
    admit_call(slot, now)?;
    Ok(slot)
}

/// 분당 한도를 세지 않는다 — 한 호출 안에서 잠금을 두 번 잡을 때의 두 번째용.
pub(super) fn coordinator_gate<'g>(
    g: &'g mut Inner,
    run_id: &str,
    gen: u32,
    args: Option<&Value>,
) -> Result<&'g mut Slot, OrchError> {
    if let Some(asked) = arg(args, "runId") {
        if asked.as_str() != Some(run_id) {
            return Err(not_found_run());
        }
    }
    let slot = g.runs.get_mut(run_id).ok_or_else(not_found_run)?;
    if slot.run.state == RunState::Orphaned {
        return Err(not_found_run());
    }
    if slot.run.gen != gen {
        return Err(OrchError::new(
            reason::STALE_GENERATION,
            "this coordinator token belongs to an older generation of the run",
        ));
    }
    Ok(slot)
}

fn coordinator_audit(gen: u32, task: &Task) -> OrchestrationAudit {
    OrchestrationAudit {
        gen,
        actor: Actor::Coordinator.as_str().into(),
        task_id: Some(task.id.clone()),
        task_version: Some(task.version),
        task_state: Some(task.state.as_str().into()),
        title_len: Some(task.title.chars().count() as u32),
        ..Default::default()
    }
}

impl Orchestration {
    /// 오류는 `code: message` 글자.
    pub(crate) fn call_tool(&self, caller: &Caller, name: &str, args: Option<&Value>) -> Result<Value, String> {
        // 인증 때 확정한 `(chat, proc)` 그대로 — 지금 세대로 바꾸지 않는다.
        if let Caller::Producer { chat, proc } = caller {
            if !super::start::TILE_TOOLS.contains(&name) && !COORDINATOR_TOOLS.contains(&name) {
                return Err(format!("Unknown tool: {name}"));
            }
            return self.producer_tool(chat, *proc, name, args);
        }
        let out = match (caller, name) {
            (Caller::Coordinator { run_id, .. } | Caller::Worker { run_id, .. } | Caller::Reviewer { run_id, .. },
                "post_board" | "read_board") => self.board_tool(run_id, caller, name, args),
            (Caller::Coordinator { run_id, gen }, "get_run") => self.get_run(run_id, *gen, args),
            (Caller::Coordinator { run_id, gen }, "create_task") => self.create_task(run_id, *gen, args),
            (Caller::Coordinator { run_id, gen }, "update_task" | "spawn_worker") => self.write_then_wait(run_id, *gen, name, args),
            (Caller::Coordinator { run_id, gen }, "wait_run") => self.wait_run(run_id, *gen, args, None),
            (Caller::Coordinator { run_id, gen }, "stop_worker") => self.stop_worker(run_id, *gen, args),
            (Caller::Coordinator { run_id, gen }, "send_prompt") => self.send_prompt(run_id, *gen, args),
            (Caller::Coordinator { run_id, gen }, "read_worker") => self.read_worker(run_id, *gen, args),
            (Caller::Coordinator { run_id, gen }, "get_diff") => self.get_diff(run_id, *gen, args),
            (Caller::Coordinator { run_id, gen }, "complete_run") => self.coordinator_complete(run_id, *gen, args),
            (Caller::Worker { run_id, attempt_id, .. }, "get_task") => self.get_task(run_id, attempt_id),
            (Caller::Worker { run_id, attempt_id, .. }, "report_done") => self.report_done(run_id, attempt_id, args),
            (Caller::Worker { run_id, attempt_id, .. }, "commit_changes") => self.commit_changes(run_id, attempt_id, args),
            (Caller::Reviewer { run_id, attempt_id, .. }, "get_task") => self.reviewer_task(run_id, attempt_id),
            (Caller::Reviewer { run_id, attempt_id, .. }, "get_diff") => self.reviewer_diff(run_id, attempt_id, args),
            (Caller::Reviewer { run_id, attempt_id, .. }, "report_review") => self.report_review(run_id, attempt_id, args),
            _ => return Err(format!("Unknown tool: {name}")),
        };
        out.map_err(|e| e.to_string())
    }

    fn get_run(&self, run_id: &str, gen: u32, args: Option<&Value>) -> Result<Value, OrchError> {
        let compact = match arg(args, "compact") {
            None => false,
            Some(v) => v.as_bool().ok_or_else(|| bad("compact must be a boolean"))?,
        };
        let progress = match arg(args, "progress") {
            None => false,
            Some(v) => v.as_bool().ok_or_else(|| bad("progress must be a boolean"))?,
        };
        // 잠금 밖에서 읽는다(파일 · git).
        let lookup = self.run_inputs(run_id);
        let now = self.now();
        let mut g = self.lock();
        let slot = coordinator_slot(&mut g, run_id, gen, args, now)?;
        lookup.remember(slot);
        if compact || progress {
            Ok(super::delta::initial(slot, now, progress))
        } else {
            slot.snapshot = None;
            Ok(view(slot, now, false))
        }
    }

    fn create_task(&self, run_id: &str, gen: u32, args: Option<&Value>) -> Result<Value, OrchError> {
        let request_id = request_id(args)?;
        let title = req_text(args, "title", TITLE_MAX)?;
        let goal = req_text(args, "goal", GOAL_MAX)?;
        let scope = opt_text(args, "scope", TEXT_MAX)?.unwrap_or_default();
        let done_when = opt_text(args, "doneWhen", TEXT_MAX)?.unwrap_or_default();
        let depends_on = deps_arg(args)?.unwrap_or_default();
        let id = new_id("task").ok_or_else(|| OrchError::new(reason::INTERNAL, "no randomness source"))?;
        let now = self.now();
        let (result, detail) = {
            let mut g = self.lock();
            let slot = coordinator_slot(&mut g, run_id, gen, args, now)?;
            if let Some(first) = super::store::request_seen(slot, &request_id, "create_task", &super::store::request_sha(args))? {
                return Ok(first);
            }
            writable(&slot.run)?;
            let max = slot.run.limits.max_tasks as usize;
            if slot.run.tasks.len() >= max {
                self.raise(slot, "limit", None, Some("maxTasks"));
                return Err(OrchError::new(reason::TOO_MANY_TASKS, format!("maxTasks ({max}) reached — fixed for this run")));
            }
            check_dependencies(&slot.run, &id, &depends_on)?;
            let task = Task {
                id: id.clone(),
                title: title.trim().to_string(),
                goal,
                scope,
                done_when,
                depends_on,
                version: 1,
                state: TaskState::Todo,
                current_attempt: None,
                created_at: now,
                updated_at: now,
                conflict: None,
                review: Default::default(),
                rework_count: 0,
            };
            slot.run.tasks.push(task.clone());
            let seq = slot.run.bump(now, Actor::Coordinator, "task_created", Some(&id), TaskState::Todo.as_str());
            let result = json!({ "task": task, "latestSeq": seq });
            slot.run.remember(&request_id, "create_task", &super::store::request_sha(args), result.clone());
            let detail = coordinator_audit(slot.run.gen, &task);
            self.after_change(&g, run_id);
            (result, detail)
        };
        self.audit("task_created", run_id, detail);
        Ok(result)
    }

    fn update_task(&self, run_id: &str, gen: u32, args: Option<&Value>) -> Result<Value, OrchError> {
        let request_id = request_id(args)?;
        let task_id = req_text(args, "taskId", 64)?;
        let version = arg(args, "version")
            .and_then(Value::as_u64)
            .ok_or_else(|| bad("version is required (a whole number — the task version you last read)"))?;
        let title = opt_text(args, "title", TITLE_MAX)?;
        if title.as_deref().is_some_and(|t| t.trim().is_empty()) {
            return Err(bad("title must not be empty"));
        }
        let goal = opt_text(args, "goal", GOAL_MAX)?;
        if goal.as_deref().is_some_and(|t| t.trim().is_empty()) {
            return Err(bad("goal must not be empty"));
        }
        let scope = opt_text(args, "scope", TEXT_MAX)?;
        let done_when = opt_text(args, "doneWhen", TEXT_MAX)?;
        let depends_on = deps_arg(args)?;
        let state = match opt_text(args, "state", 32)?.as_deref() {
            None => None,
            Some("accepted") => Some(TaskState::Accepted),
            Some("rejected") => Some(TaskState::Rejected),
            Some("cancelled") => Some(TaskState::Cancelled),
            Some(other) => {
                return Err(OrchError::new(
                    reason::INVALID_STATE,
                    format!("state {other:?} cannot be set with update_task (accepted, rejected or cancelled)"),
                ))
            }
        };
        let edits_spec = title.is_some() || goal.is_some() || scope.is_some() || done_when.is_some() || depends_on.is_some();
        if !edits_spec && state.is_none() {
            return Err(bad("nothing to update"));
        }
        // 수락 · 반려는 명세 고치기와 섞지 않는다.
        let decision = match state {
            Some(TaskState::Accepted) => Some(Decision::Accepted),
            Some(TaskState::Rejected) => Some(Decision::Rejected),
            _ => None,
        };
        if let Some(d) = decision {
            if edits_spec {
                return Err(bad("set state to accepted or rejected alone, without other changes"));
            }
            return self.coordinator_review(run_id, gen, args, &task_id, version, d);
        }
        let now = self.now();
        let (result, detail) = {
            let mut g = self.lock();
            let slot = coordinator_slot(&mut g, run_id, gen, args, now)?;
            if let Some(first) = super::store::request_seen(slot, &request_id, "update_task", &super::store::request_sha(args))? {
                return Ok(first);
            }
            writable(&slot.run)?;
            let Some(current) = slot.run.task(&task_id).cloned() else {
                return Err(OrchError::new(reason::NOT_FOUND, format!("no task {task_id} in this run")));
            };
            if current.version != version {
                return Err(conflict(&current));
            }
            if edits_spec && current.state != TaskState::Todo {
                return Err(OrchError::new(
                    reason::TASK_NOT_EDITABLE,
                    format!("task {task_id} is {} — only a todo task can be edited", current.state.as_str()),
                ));
            }
            if let Some(s) = state {
                match s {
                    // 통합 중인 Task 는 조정자가 취소하지 못한다 — 사람의 [취소]만 Job 을 거둔다.
                    TaskState::Cancelled if current.state == TaskState::Integrating => {
                        return Err(OrchError::new(
                            reason::TASK_BUSY,
                            format!("task {task_id} is being integrated — wait for it with wait_run"),
                        ))
                    }
                    TaskState::Cancelled if matches!(current.state, TaskState::Accepted | TaskState::Cancelled) => {
                        return Err(OrchError::new(
                            reason::INVALID_STATE,
                            format!("task {task_id} is {} and cannot be cancelled", current.state.as_str()),
                        ))
                    }
                    TaskState::Accepted | TaskState::Rejected if current.state != TaskState::Reported => {
                        return Err(OrchError::new(
                            reason::NOT_REPORTED,
                            format!("task {task_id} is {} — only a reported task can be accepted or rejected", current.state.as_str()),
                        ))
                    }
                    _ => {}
                }
            }
            if let Some(deps) = &depends_on {
                check_dependencies(&slot.run, &task_id, deps)?;
            }
            let Some(task) = slot.run.tasks.iter_mut().find(|t| t.id == task_id) else {
                return Err(OrchError::new(reason::NOT_FOUND, format!("no task {task_id} in this run")));
            };
            if let Some(t) = title {
                task.title = t.trim().to_string();
            }
            if let Some(v) = goal {
                task.goal = v;
            }
            if let Some(v) = scope {
                task.scope = v;
            }
            if let Some(v) = done_when {
                task.done_when = v;
            }
            if let Some(v) = depends_on {
                task.depends_on = v;
            }
            if let Some(s) = state {
                task.state = s;
                if s == TaskState::Cancelled {
                    task.conflict = None;
                }
            }
            task.version += 1;
            task.updated_at = now;
            let task = task.clone();
            if state == Some(TaskState::Cancelled) {
                super::review::invalidate(slot, &task_id, now, Actor::Coordinator, "cancelled");
                super::attempts::close_task_workers(slot, &task_id, now, Actor::Coordinator);
            }
            let seq = slot.run.bump(now, Actor::Coordinator, "task_updated", Some(&task_id), task.state.as_str());
            let result = json!({ "task": task, "latestSeq": seq });
            slot.run.remember(&request_id, "update_task", &super::store::request_sha(args), result.clone());
            let detail = coordinator_audit(slot.run.gen, &task);
            self.after_change(&g, run_id);
            (result, detail)
        };
        self.audit("task_updated", run_id, detail);
        self.drain_stops(run_id);
        Ok(result)
    }

    // 쓰기 권한·한도·멱등 판정은 기존 경로 한 곳에서만 한다. 대기가 끊겨도 확정한
    // attemptId/jobId를 돌려주며 대기 응답은 멱등 기록에 넣지 않는다.
    fn write_then_wait(&self, run_id: &str, gen: u32, name: &str, args: Option<&Value>) -> Result<Value, OrchError> {
        let base = opt_text(args, "waitBase", 64)?;
        if base.as_ref().is_some_and(|s| s.trim().is_empty()) {
            return Err(bad("waitBase must be the latest snapshot"));
        }
        let (mut result, until) = if name == "spawn_worker" {
            (self.spawn_worker(run_id, gen, args)?, "reviewer_idle")
        } else {
            if base.is_some() && arg(args, "state").and_then(Value::as_str) != Some("accepted") {
                return Err(bad("update_task supports waitBase only for acceptance"));
            }
            (self.update_task(run_id, gen, args)?, "settled_idle")
        };
        if let Some(base) = base {
            let wait = json!({"base":base, "fields":true, "until":until});
            match self.wait_run(run_id, gen, Some(&wait), Some(&result)) {
                Ok(view) => result["wait"] = view,
                Err(e) => result["waitSkipped"] = json!(e.code),
            }
        }
        Ok(result)
    }

    fn wait_run(&self, run_id: &str, gen: u32, args: Option<&Value>, write: Option<&Value>) -> Result<Value, OrchError> {
        let base = opt_text(args, "base", 64)?;
        let fields = match arg(args, "fields") {
            None => false,
            Some(v) => v.as_bool().ok_or_else(|| bad("fields must be a boolean"))?,
        };
        let after = match arg(args, "afterSeq") {
            None => None,
            Some(v) => Some(v.as_u64().ok_or_else(|| bad("afterSeq must be a whole number"))?),
        };
        let until = opt_text(args, "until", 16)?.unwrap_or_else(|| "any".into());
        if !matches!(until.as_str(), "any" | "quiet" | "ready" | "reported" | "settled" | "settled_idle" | "reviewed" | "reviewer_idle" | "board") {
            return Err(bad("until must be any, quiet, ready, reported, settled, settled_idle, reviewed, reviewer_idle or board"));
        }
        let task_ids: Option<Vec<String>> = match arg(args, "taskIds") {
            None => None,
            Some(Value::Array(items)) => Some(
                items
                    .iter()
                    .map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad("taskIds must be an array of ids")))
                    .collect::<Result<_, _>>()?,
            ),
            Some(_) => return Err(bad("taskIds must be an array of ids")),
        };
        let attempt_ids: Option<Vec<String>> = match arg(args, "attemptIds") {
            None => None,
            Some(Value::Array(items)) => Some(
                items
                    .iter()
                    .map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad("attemptIds must be an array of ids")))
                    .collect::<Result<_, _>>()?,
            ),
            Some(_) => return Err(bad("attemptIds must be an array of ids")),
        };
        if until == "quiet" && (base.is_none() || task_ids.is_some() || attempt_ids.is_some()) {
            return Err(bad("quiet needs base=snapshot and no taskIds or attemptIds"));
        }
        let timeout = match arg(args, "timeoutSeconds") {
            None if until == "quiet" => 2,
            None => WAIT_DEFAULT_SECONDS,
            Some(v) => {
                let n = v.as_f64().ok_or_else(|| bad("timeoutSeconds must be a number"))?;
                (n.max(1.0) as u64).clamp(1, WAIT_MAX_SECONDS)
            }
        };
        let deadline = Duration::from_secs(timeout);
        let started = Instant::now();
        let now = self.now();

        let mut g = self.lock();
        let (after, start_state, cancel_gen, board_at_start) = {
            let slot = if write.is_some() {
                coordinator_gate(&mut g, run_id, gen, args)?
            } else {
                coordinator_slot(&mut g, run_id, gen, args, now)?
            };
            if slot.waiters >= slot.run.limits.max_waiters {
                return Err(OrchError::new(
                    reason::TOO_MANY_WAITERS,
                    format!("at most {} wait_run calls can wait at once for a run", slot.run.limits.max_waiters),
                ));
            }
            slot.waiters += 1;
            // 취소된 대기의 늦은 응답은 오류여야 한다 — 그래야 잠정 커서를 올리지 못한다.
            // base만 넘겨도 이전 응답 이후 대기 직전까지 들어온 사건을 즉시 처리한다.
            let seen = after.or_else(|| base.as_deref().and_then(|id| super::delta::sequence(slot, id)));
            (seen.unwrap_or(slot.run.seq), slot.run.state, slot.cursor.cancel_gen, slot.run.board_seq)
        };
        let result = loop {
            let Some(slot) = g.runs.get_mut(run_id) else {
                break Err(not_found_run());
            };
            if slot.run.gen != gen {
                break Err(OrchError::new(
                    reason::STALE_GENERATION,
                    "the run moved to a new coordinator generation while waiting",
                ));
            }
            // 다른 대기·재조회·중단이 기준을 바꾸면 후속 대기가 그 새 기준을 덮어쓰지 않는다.
            if write.is_some() {
                if slot.cursor.cancel_gen != cancel_gen {
                    break Err(OrchError::new(reason::WAIT_CANCELLED, "wait cancelled"));
                }
                if slot.waiters > 1 || base.as_deref().and_then(|id| super::delta::sequence(slot, id)).is_none() {
                    break Err(OrchError::new("snapshot-unavailable", "use get_run to resync"));
                }
            }
            let r = &slot.run;
            // 검토자는 attemptIds 로 이름을 댈 때만 ready · reported 에 든다(작업자를 기다리는 조정자가 검토자 판정에 깨지 않게).
            let picked = |a: &&Attempt| match attempt_ids.as_ref() {
                Some(ids) => ids.contains(&a.id),
                None => !a.is_reviewer(),
            };
            let satisfied = match until.as_str() {
                // afterSeq 는 Run 순번이다. 대기 중 장부가 잘려도 보드 순번 변화는 놓치지 않는다.
                "board" => r.board_seq > board_at_start
                    || (r.seq > after && r.log.iter().rev().take_while(|e| e.seq > after).any(|e| e.action == "board_posted")),
                // 이름을 댄 Attempt 는 이미 그 단계를 지난 것도 선다 — 시한까지 헛되이 기다리지 않게. 이름 없이는 옛 끝난 작업자가 늘 세우지 않게 `ready` 만.
                "ready" => r.attempts.iter().filter(picked).any(|a| {
                    (a.resumable() && r.state == RunState::Running) || (attempt_ids.is_some() && ready_passed(a))
                }),
                // 보고한 Attempt 는 CLI 가 끝나면 `exited` 로 넘어가므로 보고 기록으로도 본다(이미 수락 · 반려된 옛 보고는 빼고).
                "reported" => r.attempts.iter().filter(picked).any(|a| {
                    a.state == AttemptState::Reported
                        || (r.report_of(&a.id).is_some_and(|rep| !rep.late)
                            && r.task(&a.task_id).is_some_and(|t| {
                                t.state == TaskState::Reported && t.current_attempt.as_deref() == Some(a.id.as_str())
                            }))
                }),
                // 검증 확인 대기도 통합 중이다.
                "settled" | "settled_idle" => !r.tasks.iter().any(|t| {
                    t.state == TaskState::Integrating && task_ids.as_ref().is_none_or(|ids| ids.contains(&t.id))
                }) && (until == "settled" || !super::review::reviewer_busy(r)),
                "reviewed" => !r.tasks.iter().any(|t| {
                    t.review.active.is_some() && task_ids.as_ref().is_none_or(|ids| ids.contains(&t.id))
                }),
                // 검토자는 Run 전체에 한 자리다. taskIds · attemptIds로 다른 검토자를 제외할 수 없다.
                "reviewer_idle" => !super::review::reviewer_busy(r),
                // afterSeq가 앞서 있어도 실제로 받은 보기 이후의 사건을 전부 검사한다.
                "quiet" => !base.as_deref().and_then(|id| super::delta::sequence(slot, id))
                    .is_some_and(|seq| startup_only(r, seq)),
                _ => r.seq > after,
            };
            let state_changed = r.state != start_state || !matches!(r.state, RunState::Running | RunState::Paused);
            let waited = started.elapsed();
            // 조건 · 상태 변화가 취소보다 먼저다.
            if !satisfied && !state_changed && slot.cursor.cancel_gen != cancel_gen {
                break Err(OrchError::new(
                    reason::WAIT_CANCELLED,
                    "this wait was cancelled (the person interrupted, the coordinator was released or its process ended) — do not wait again in this turn",
                ));
            }
            let attention = if let Some(result) = write {
                needs_attention(slot, &until, None) || write_needs_attention(r, result)
            } else {
                !satisfied && !state_changed && matches!(until.as_str(), "quiet" | "settled_idle")
                    && needs_attention(slot, &until, task_ids.as_deref())
            };
            let timed_out = !satisfied && !state_changed && !attention && waited >= deadline;
            if satisfied || state_changed || attention || timed_out {
                let mut out = json!({
                    "latestSeq": r.seq,
                    "satisfied": satisfied,
                    "stateChanged": state_changed,
                    "timedOut": timed_out,
                    "waitedSeconds": waited.as_secs(),
                });
                if attention {
                    out["needsAttention"] = json!(true);
                }
                if let Some(base) = base.as_deref().filter(|_| slot.cursor.cancel_gen == cancel_gen) {
                    // quiet은 위에서 최신 기준과 기동 사건만 있음을 확인했다. 그 밖의 특정 조건은 깨움이 보장하지 않는다.
                    if timed_out
                        && task_ids.is_none() && attempt_ids.is_none()
                        && (until == "quiet" || (until == "any" && after == r.seq && super::delta::sequence(slot, base) == Some(after)))
                        && super::wake::can_yield(slot, self.now())
                    {
                        out["canYield"] = json!(true);
                    }
                    super::delta::wait(slot, self.now(), base, fields, &mut out);
                } else {
                    if slot.cursor.cancel_gen == cancel_gen {
                        slot.snapshot = None;
                    }
                    out["run"] = view(slot, self.now(), false);
                }
                break Ok(out);
            }
            g = self
                .changed
                .wait_timeout(g, deadline - waited)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        };
        if let Some(slot) = g.runs.get_mut(run_id) {
            slot.waiters = slot.waiters.saturating_sub(1);
        }
        result
    }

    /// 자기 Attempt 의 Task 만.
    fn get_task(&self, run_id: &str, attempt_id: &str) -> Result<Value, OrchError> {
        let g = self.lock();
        let slot = g.runs.get(run_id).ok_or_else(not_found_run)?;
        if !slot.run.state.active() {
            return Err(state_error(slot.run.state));
        }
        let attempt = slot
            .run
            .attempts
            .iter()
            .find(|a| a.id == attempt_id)
            .ok_or_else(|| OrchError::new(reason::NOT_FOUND, "no such attempt"))?;
        let task = slot
            .run
            .task(&attempt.task_id)
            .ok_or_else(|| OrchError::new(reason::NOT_FOUND, "no such task"))?;
        let mut out = json!({
            "runId": slot.run.id,
            "runState": slot.run.state,
            "attemptId": attempt.id,
            "workspace": attempt.workspace,
            "task": task,
        });
        if let (Some(info), Some(o)) = (super::resolve::resolve_info(&slot.run, attempt), out.as_object_mut()) {
            o.insert("conflictResolution".into(), super::resolve::guide(info));
        }
        Ok(out)
    }
}
