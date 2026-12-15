//! 작업자의 승인 요청 → 사람 승인(설계 docs/log/2026-12-13-orchestration-in-tile.md 4.4 · 5.5). Claude `can_use_tool` 과
//! Codex app-server 승인 요청 셋(명령 · 파일 바꾸기 · MCP 도구 — `codex_app`) · agy 권한 요청(명령 · 편집 · MCP · 읽기 — `agy_acp`)이 같은 장부를 쓴다.
//!
//! 불변식:
//! - 답하는 길은 셋뿐이다 — 앨범 기억 허용과 맞음(서버가 곧바로 허용) · 대화형 도구(곧바로 거절) · 사람 결정 op
//!   `orchestration_worker_approval_decide`(Tauri 전용). MCP · 메신저 다리 · 프로듀서에는 결정하는 길이 없다(AI 자가 승인 금지 — 전문 4).
//! - 기억은 앱 장부(`Run.album_allows`)에만 — CLI 의 `permission_suggestions` destination 을 돌려주지 않는다(`localSettings` 면 worktree 파일에 써진다).
//!   지우기는 사람 op `orchestration_album_allow_remove`(Tauri 전용 · 좁히기라 원격 ALLOW) 하나 — 다음 턴의 `--settings` 부터 빠지고 그 뒤 같은 요청은 다시 사람에게 온다.
//! - 기억 열쇠는 Bash = **정확한 명령 글자**(Codex 명령은 믿는 셸 감싸개 한 겹을 벗긴 글 — `codex_app::command_key` · agy 는 `CommandLine`
//!   그대로), MCP = 서버 + 도구 이름, agy 편집 = 경로 하나(`agy_acp::path_key`). 그 밖의 도구(Codex 파일 바꾸기 · 패치 명령 · 읽기 포함) ·
//!   대상을 모르는 요청(표시 글이 빈 글) · 숨은 서식 문자가 든 명령 · 경로는 기억할 수 없다(한 번 허용 · 거절만). agy 는 늘 허용 선택지가 없어
//!   기억은 이 장부뿐이다(같은 턴은 서버가 대신 답한다).
//! - 카드 글(`shown` · `reason`)의 숨은 서식 문자(양방향 제어 · 폭 없는 글자 — `operations::analysis::hidden_format`)는 `⟨U+202E⟩` 꼴로 드러낸다.
//! - 중단 중 · 끝난 앨범에는 카드를 세우지 않고 사람 결정도 받지 않는다(`run-stopped`). 일시정지는 도는 턴을 두므로 받는다.
//! - Codex 에 내는 답은 고정 낱말뿐이다 — 기억은 `acceptForSession` · MCP `persist:"session"`(그 프로세스 = 그 턴 안)까지이고, 사용자
//!   설정 파일에 남는 답(`acceptWithExecpolicyAmendment` · `persist:"always"`)은 내지 않는다.
//! - 로그에는 id · 도구 이름 · 결정만, 공용 보드와 깨움에는 도구 이름도 없다. 명령 글자 · MCP 인자는 영속 Run 파일의 승인 카드(`shown`)에만 남는다.
//! - 턴이 끝나면(시한 · 중단 · 프로세스 종료) 그 턴의 대기 승인은 `expired` 다. 서버가 다시 뜨면 남은 대기는 모두 `expired` 다.

use serde_json::{json, Value};

use super::model::*;
use super::store::{human_slot, OrchError, Orchestration, Slot};
use super::agy_acp;
use super::codex_app::{self, COMMAND_TOOL, FILE_TOOL};
use super::turn::{AskIn, AskReply};
use crate::audit::OrchestrationAudit;
use crate::server::log;

/// 한 Run 의 동시 대기 상한 — 넘으면 새 요청은 거절한다.
pub(crate) const APPROVALS_MAX: usize = 32;
/// 끝난 카드까지 남기는 수 — 오래된 끝난 카드부터 버린다.
const KEPT_MAX: usize = 200;
const ALLOWS_MAX: usize = 64;
const SHOWN_MAX: usize = 4 * 1024;
const COMMAND_RULE_MAX: usize = 1000;

pub(crate) const INTERACTIVE: [&str; 3] = ["AskUserQuestion", "EnterPlanMode", "ExitPlanMode"];

pub(crate) const DENIED_BY_PERSON: &str = "A person declined this action. Do not retry it. If the task cannot be finished without it, \
call report_done with outcome blocked and say what you needed.";
const DENIED_INTERACTIVE: &str = "Nobody is in this conversation to answer questions or approve a plan. Decide yourself within the task, \
or call report_done with outcome blocked and say what you need.";
const DENIED_STOPPED: &str = "The run is no longer active. Stop here.";
const DENIED_TOO_MANY: &str = "Too many approval requests are waiting for a person. Wait for them, or call report_done with outcome blocked.";

/// 서버가 곧바로 낼 답.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum AskVerdict {
    Allow,
    Deny(&'static str),
    /// 사람 결정을 기다린다 — 답은 결정 op 가 서버 손(`WorkerLauncher::answer`)으로 쓴다.
    Wait,
}

/// 기억 열쇠 — Bash 는 정확한 명령, MCP 는 `mcp__<서버>__<도구>` 의 두 이름.
pub(crate) fn allow_key(ask: &AskIn) -> Option<AllowRule> {
    if ask.tool == agy_acp::EDIT_TOOL {
        let paths: Vec<&str> = ask.input.get("paths").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
        return match paths.as_slice() {
            [one] => edit_key(one),
            _ => None,
        };
    }
    if ask.tool == "Bash" || ask.tool == COMMAND_TOOL || ask.tool == agy_acp::COMMAND_TOOL {
        let cmd = ask.input.get("command")?.as_str()?;
        // 카드의 표시 글(`shown`)이 곧 원문이어야 기억할 수 있다 — 정화 · 드러내기([`reveal`]) · 자르기가 바꾸는 명령은 한 번 허용만
        if cmd.trim().is_empty() || cmd.len() > SHOWN_MAX || super::spawn::sanitize_text(cmd) != cmd || has_hidden(cmd) {
            return None;
        }
        if ask.tool == COMMAND_TOOL {
            // 패치 감싸개는 그 턴의 모든 패치를 덮는다 — 기억하지 않는다
            if crate::codex_launch::is_patch_command(cmd) {
                return None;
            }
            return Some(AllowRule::Bash { command: codex_app::command_key(cmd) });
        }
        return Some(AllowRule::Bash { command: cmd.to_string() });
    }
    if ask.tool == FILE_TOOL {
        return None;
    }
    let server = ask.mcp_server.as_deref()?;
    let tool = ask.tool.strip_prefix("mcp__")?.strip_prefix(server)?.strip_prefix("__")?;
    (!tool.is_empty()).then(|| AllowRule::Mcp { server: server.to_string(), tool: tool.to_string() })
}

/// agy 편집 경로 — 카드의 표시 글(`shown`)이 원문 그대로이고 절대 경로일 때만(상대 · `..` 는 안 · 밖을 글자로 가를 수 없다).
fn edit_key(path: &str) -> Option<AllowRule> {
    let abs = std::path::Path::new(path).is_absolute();
    if !abs || path.len() > SHOWN_MAX || super::spawn::sanitize_text(path) != path || path.trim() != path || has_hidden(path) {
        return None;
    }
    agy_acp::path_key(path).map(|path| AllowRule::Edit { path })
}

/// `--settings` allow 에 실을 규칙 — Bash 는 정확한 명령 규칙(`Bash(cmd)` · 접두 `:*` 없음). 규칙 문법과 부딪히는 글자 · 너무 긴 명령은
/// 싣지 않는다(서버가 `can_use_tool` 에서 장부와 맞춰 곧바로 허용하니 동작은 같다).
pub(crate) fn settings_rules(allows: &[AlbumAllow]) -> Vec<String> {
    allows
        .iter()
        .filter_map(|a| match &a.rule {
            AllowRule::Bash { command } => {
                let c = command.as_str();
                (c.len() <= COMMAND_RULE_MAX && c.trim() == c && !c.chars().any(|ch| matches!(ch, '(' | ')' | '*') || ch.is_control()))
                    .then(|| format!("Bash({c})"))
            }
            AllowRule::Mcp { server, tool } => Some(format!("mcp__{server}__{tool}")),
            // agy 만 쓴다 — Claude 편집은 worktree 안이 자동이고 밖 경로 규칙은 싣지 않는다(좁은 쪽)
            AllowRule::Edit { .. } => None,
        })
        .collect()
}

fn has_hidden(s: &str) -> bool {
    s.chars().any(crate::operations::analysis::hidden_format)
}

/// 숨은 서식 문자(양방향 제어 · 폭 없는 글자)를 `⟨U+202E⟩` 꼴로 드러낸다 — 카드에서 글자 순서가 뒤집혀 다른 명령 · 경로로 보이지 않게.
/// 그런 글은 기억 열쇠가 되지 않는다([`allow_key`] — 한 번 허용 · 거절만).
fn reveal(s: &str) -> String {
    crate::operations::analysis::reveal_hidden(s)
}

/// 카드 · 기록에 싣는 글 — 정화 · 드러내기 · 자르기.
fn clip(s: &str, max: usize) -> String {
    let s = reveal(&super::spawn::sanitize_text(s));
    if s.len() <= max {
        return s;
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &s[..end])
}

/// 승인 카드의 표시 글 — Bash 는 명령 글자, 파일 · 주소 도구는 그 칸, MCP 는 이름과 설명만(인자 원문은 싣지 않는다).
/// 대상을 모르는 명령 · 편집 · agy 도구는 빈 글이다 — 화면이 "대상 정보 없음" 으로 보이고 기억할 수 없다([`allow_key`]).
fn shown(ask: &AskIn) -> String {
    let field = |k: &str| ask.input.get(k).and_then(Value::as_str).filter(|s| !s.trim().is_empty());
    let paths: Vec<&str> =
        ask.input.get("paths").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).filter(|s| !s.trim().is_empty()).collect();
    if ask.tool == FILE_TOOL || ask.tool == agy_acp::EDIT_TOOL {
        if !paths.is_empty() {
            return clip(&paths.join("\n"), SHOWN_MAX);
        }
        return field("grantRoot").map(|g| clip(g, SHOWN_MAX)).unwrap_or_default();
    }
    if ask.tool == "Bash" || ask.tool == COMMAND_TOOL || ask.tool == agy_acp::COMMAND_TOOL {
        return field("command").map(|c| clip(c, SHOWN_MAX)).unwrap_or_default();
    }
    if ask.mcp_server.is_none() {
        if !paths.is_empty() {
            return clip(&paths.join("\n"), SHOWN_MAX);
        }
        for k in ["file_path", "notebook_path", "path", "url", "pattern", "target"] {
            if let Some(v) = field(k) {
                return clip(v, SHOWN_MAX);
            }
        }
        // agy 의 그 밖 도구(delete · move · fetch · other · 밖 읽기)는 도구 이름이 카드 제목에 이미 있다
        if ask.agy.is_some() {
            return String::new();
        }
    }
    let label = ask.display.as_deref().unwrap_or(&ask.tool);
    match ask.description.as_deref() {
        Some(d) => clip(&format!("{label} — {d}"), SHOWN_MAX),
        None => clip(label, SHOWN_MAX),
    }
}

fn approval_audit(gen: u32, actor: Actor, a: &WorkerApproval, outcome: &str) -> OrchestrationAudit {
    OrchestrationAudit {
        gen,
        actor: actor.as_str().into(),
        attempt_id: Some(a.attempt_id.clone()),
        outcome: Some(outcome.into()),
        reason: Some(a.tool.clone()),
        ..Default::default()
    }
}

fn trim_kept(run: &mut Run) {
    while run.worker_approvals.len() > KEPT_MAX {
        match run.worker_approvals.iter().position(|a| a.state != ApprovalState::Pending) {
            Some(i) => {
                run.worker_approvals.remove(i);
            }
            None => break,
        }
    }
}

fn approval_post(run: &mut Run, now: u64, attempt_id: &str, event: &'static str, outcome: &'static str) {
    let task = run.attempts.iter().find(|a| a.id == attempt_id).map(|a| a.task_id.clone());
    super::board::push_system(run, now, event, Some(attempt_id), task.as_deref(), outcome);
}

/// 서버가 다시 떴다 — 답할 프로세스가 없다. 메모리에서만 닫는다(orphaned Run 은 읽기 전용).
pub(super) fn expire_loaded(run: &mut Run, now: u64) {
    for a in run.worker_approvals.iter_mut().filter(|a| a.state == ApprovalState::Pending) {
        a.state = ApprovalState::Expired;
        a.resolved_at = Some(now);
    }
}

/// 같은 잠금 안에서 — 그 턴의 대기 승인을 닫는다. 닫은 수.
pub(super) fn expire_turn(slot: &mut Slot, attempt_id: &str, n: u32, now: u64) -> usize {
    let ids: Vec<String> = slot
        .run
        .worker_approvals
        .iter_mut()
        .filter(|a| a.state == ApprovalState::Pending && a.attempt_id == attempt_id && a.turn == n)
        .map(|a| {
            a.state = ApprovalState::Expired;
            a.resolved_at = Some(now);
            a.id.clone()
        })
        .collect();
    for _ in &ids {
        slot.run.bump(now, Actor::Server, "worker_approval_expired", Some(attempt_id), "turn-ended");
    }
    ids.len()
}

impl Orchestration {
    /// 서버 손이 `can_use_tool` 하나를 받았다. 잠금 안에서 장부에 적고 낼 답을 돌려준다(쓰기는 부른 쪽이 잠금 밖에서).
    pub(crate) fn worker_ask(&self, run_id: &str, attempt_id: &str, turn: u32, ask: &AskIn) -> AskVerdict {
        if INTERACTIVE.contains(&ask.tool.as_str()) {
            log::line(format!("orchestration — {attempt_id} turn {turn}: {} denied (interactive)", ask.tool));
            return AskVerdict::Deny(DENIED_INTERACTIVE);
        }
        let now = self.now();
        let key = allow_key(ask);
        let (verdict, audit) = {
            let mut g = self.lock();
            let Some(slot) = g.runs.get_mut(run_id) else { return AskVerdict::Deny(DENIED_STOPPED) };
            // 멈추는 중이면 카드를 세우지 않는다 — 사람 결정도 받지 않는다([`Orchestration::worker_approval_decide`])
            if !matches!(slot.run.state, RunState::Running | RunState::Paused) {
                return AskVerdict::Deny(DENIED_STOPPED);
            }
            let Some(at) = slot.run.attempts.iter().find(|a| a.id == attempt_id && !a.is_reviewer()) else {
                return AskVerdict::Deny(DENIED_STOPPED);
            };
            let (artist, artist_name) = (at.role_id.clone(), at.role_name.clone());
            if slot.run.worker_approvals.iter().any(|a| a.attempt_id == attempt_id && a.request_id == ask.request_id && a.state == ApprovalState::Pending) {
                return AskVerdict::Wait;
            }
            let remembered = key.as_ref().is_some_and(|k| slot.run.album_allows.iter().any(|a| &a.rule == k));
            if !remembered && slot.run.worker_approvals.iter().filter(|a| a.state == ApprovalState::Pending).count() >= APPROVALS_MAX {
                return AskVerdict::Deny(DENIED_TOO_MANY);
            }
            let mut rec = WorkerApproval {
                id: new_id("wap").unwrap_or_else(|| format!("wap-{now:x}-{}", slot.run.seq)),
                attempt_id: attempt_id.to_string(),
                turn,
                request_id: ask.request_id.clone(),
                artist,
                artist_name,
                tool: ask.tool.clone(),
                mcp_server: ask.mcp_server.clone(),
                shown: shown(ask),
                reason: ask.reason.as_deref().map(|r| clip(r, SHOWN_MAX)),
                at: now,
                state: ApprovalState::Pending,
                resolved_by: None,
                decision: None,
                resolved_at: None,
                can_remember: key.is_some(),
            };
            let gen = slot.run.gen;
            let (verdict, action) = if remembered {
                rec.state = ApprovalState::Allowed;
                rec.resolved_by = Some(ApprovalBy::Remembered);
                rec.resolved_at = Some(now);
                (AskVerdict::Allow, "worker_approval_remembered")
            } else {
                (AskVerdict::Wait, "worker_approval_requested")
            };
            let audit = approval_audit(gen, Actor::Server, &rec, if remembered { "remembered" } else { "requested" });
            slot.run.worker_approvals.push(rec);
            trim_kept(&mut slot.run);
            slot.run.bump(now, Actor::Server, action, Some(attempt_id), &ask.tool);
            if !remembered {
                slot.run.bump(now, Actor::Server, "worker_awaiting_approval", Some(attempt_id), "waiting");
                approval_post(&mut slot.run, now, attempt_id, "approval-waiting", "waiting");
                self.raise(slot, "worker-needs-approval", Some(attempt_id), Some(&ask.tool));
            }
            self.after_change(&g, run_id);
            (verdict, audit)
        };
        log::line(format!(
            "orchestration — {attempt_id} of {run_id} turn {turn}: {} {}",
            ask.tool,
            if verdict == AskVerdict::Allow { "allowed (remembered)" } else { "awaits a person" }
        ));
        self.audit(if verdict == AskVerdict::Allow { "worker_approval_remembered" } else { "worker_approval_requested" }, run_id, audit);
        verdict
    }

    /// CLI 가 요청을 거뒀다 — 대기면 닫는다.
    pub(crate) fn worker_ask_cancelled(&self, run_id: &str, attempt_id: &str, request_id: &str) {
        let now = self.now();
        let mut g = self.lock();
        let Some(slot) = g.runs.get_mut(run_id) else { return };
        let Some(a) = slot
            .run
            .worker_approvals
            .iter_mut()
            .find(|a| a.attempt_id == attempt_id && a.request_id == request_id && a.state == ApprovalState::Pending)
        else {
            return;
        };
        a.state = ApprovalState::Expired;
        a.resolved_by = Some(ApprovalBy::Cli);
        a.resolved_at = Some(now);
        slot.run.bump(now, Actor::Server, "worker_approval_expired", Some(attempt_id), "cancelled");
        self.after_change(&g, run_id);
    }

    /// 사람 결정 — `once` = 이번만 허용 · `album` = 앨범 장부에 기억하고 허용(같은 열쇠의 다른 대기도 함께) · `deny` = 거절.
    pub(crate) fn worker_approval_decide(&self, run_id: &str, approval_id: &str, decision: ApprovalDecision) -> Result<Value, OrchError> {
        let now = self.now();
        let (answers, audit) = {
            let mut g = self.lock();
            let slot = human_slot(&mut g, run_id)?;
            // 멈추는 중 · 끝난 앨범의 카드에는 허용이 닿지 않는다(그 턴은 거두는 중이거나 끝났다). 일시정지는 그대로 받는다 — 일시정지는
            // 조정만 멈추고 도는 턴은 두므로(미결 카드는 그 턴이 기다리는 답이다) 사람이 답할 수 있어야 한다
            if matches!(slot.run.state, RunState::Stopping | RunState::Stopped | RunState::Done) {
                return Err(super::store::state_error(slot.run.state));
            }
            let gen = slot.run.gen;
            let i = slot
                .run
                .worker_approvals
                .iter()
                .position(|a| a.id == approval_id)
                .ok_or_else(|| OrchError::new("approval-not-found", "없는 승인 요청입니다"))?;
            let cur = slot.run.worker_approvals[i].clone();
            if cur.state != ApprovalState::Pending {
                return Err(OrchError::new("approval-not-pending", "이미 답했거나 만료된 승인 요청입니다"));
            }
            // (카드 id, Attempt, 요청 id, 답) — 요청 id 는 프로세스(턴)마다 0 부터 다시 쓰이니 답 실패 처리는 카드 id 로 찾는다
            let mut answers: Vec<(String, String, String, AskReply)> = Vec::new();
            let mut rule = None;
            if decision == ApprovalDecision::Album {
                rule = Some(remember_rule(&cur).ok_or_else(|| OrchError::new("not-rememberable", "이 요청은 앨범에 기억할 수 없습니다"))?);
                let r = rule.as_ref().unwrap();
                if !slot.run.album_allows.iter().any(|a| &a.rule == r) {
                    if slot.run.album_allows.len() >= ALLOWS_MAX {
                        return Err(OrchError::new("allows-full", "앨범에 기억한 허용이 상한에 닿았습니다"));
                    }
                    slot.run.album_allows.push(AlbumAllow { rule: r.clone(), approval_id: cur.id.clone(), at: now });
                }
            }
            let allow = decision != ApprovalDecision::Deny;
            {
                let a = &mut slot.run.worker_approvals[i];
                a.state = if allow { ApprovalState::Allowed } else { ApprovalState::Denied };
                a.resolved_by = Some(ApprovalBy::Human);
                a.decision = Some(decision);
                a.resolved_at = Some(now);
            }
            let reply = match decision {
                ApprovalDecision::Once => AskReply::Once,
                ApprovalDecision::Album => AskReply::Session,
                ApprovalDecision::Deny => AskReply::Deny(DENIED_BY_PERSON),
            };
            answers.push((cur.id.clone(), cur.attempt_id.clone(), cur.request_id.clone(), reply));
            let word = match decision {
                ApprovalDecision::Once => "once",
                ApprovalDecision::Album => "album",
                ApprovalDecision::Deny => "deny",
            };
            slot.run.bump(now, Actor::Human, "worker_approval_decided", Some(&cur.attempt_id), word);
            approval_post(&mut slot.run, now, &cur.attempt_id, "approval-decided", word);
            if let Some(r) = &rule {
                for a in slot.run.worker_approvals.iter_mut() {
                    if a.state == ApprovalState::Pending && remember_rule(a).as_ref() == Some(r) {
                        a.state = ApprovalState::Allowed;
                        a.resolved_by = Some(ApprovalBy::Remembered);
                        a.resolved_at = Some(now);
                        answers.push((a.id.clone(), a.attempt_id.clone(), a.request_id.clone(), AskReply::Session));
                    }
                }
                for (_, att, _, _) in answers.iter().skip(1) {
                    slot.run.bump(now, Actor::Server, "worker_approval_remembered", Some(att), &cur.tool);
                    approval_post(&mut slot.run, now, att, "approval-decided", "album");
                }
            }
            self.after_change(&g, run_id);
            (answers, approval_audit(gen, Actor::Human, &cur, word))
        };
        self.audit("worker_approval_decided", run_id, audit);
        let launcher = self.launcher();
        let mut lost = Vec::new();
        for (id, att, req, reply) in &answers {
            let ok = launcher.as_ref().is_some_and(|l| l.answer(att, req, *reply));
            if !ok {
                lost.push((id.clone(), att.clone()));
            }
        }
        log::line(format!(
            "orchestration — approval {approval_id} of {run_id}: {} ({} answered, {} lost)",
            match decision {
                ApprovalDecision::Once => "once",
                ApprovalDecision::Album => "album",
                ApprovalDecision::Deny => "deny",
            },
            answers.len() - lost.len(),
            lost.len()
        ));
        if !lost.is_empty() {
            // 턴이 그 사이 끝났다 — 답이 닿지 않았으니 만료로 적는다
            let mut g = self.lock();
            if let Some(slot) = g.runs.get_mut(run_id) {
                for (id, att) in &lost {
                    if let Some(a) = slot.run.worker_approvals.iter_mut().find(|a| &a.id == id) {
                        a.state = ApprovalState::Expired;
                    }
                    slot.run.bump(now, Actor::Server, "worker_approval_expired", Some(att), "not-delivered");
                }
                self.after_change(&g, run_id);
            }
        }
        let latest = self.lock().runs.get(run_id).map(|s| s.run.seq);
        Ok(json!({"runId": run_id, "approvalId": approval_id, "delivered": lost.is_empty(), "latestSeq": latest}))
    }
}

impl Orchestration {
    /// agy 는 거절하면 그 턴을 곧바로 끝낸다(도구 failed → `end_turn` · 실측 A1) — 작업자가 `report_done{blocked}` 를 부를 틈이 없으니 턴이 끝난 뒤
    /// 서버가 같은 기록(`blocked_in` — `worker-blocked` 알림 · 프로듀서가 깨어 이유를 본다)을 대신 세운다. 그 턴에 **사람이 거절한** 카드가 있고
    /// 보고 · blocked 가 아직 없을 때만(늦은 보고 자리면 세우지 않는다). 세웠으면 `true`.
    pub(crate) fn agy_denied_blocked(&self, run_id: &str, attempt_id: &str, turn: u32) -> bool {
        let detail = {
            let mut g = self.lock();
            let Some(slot) = g.runs.get_mut(run_id) else { return false };
            let Some(card) = slot
                .run
                .worker_approvals
                .iter()
                .rev()
                .find(|a| a.attempt_id == attempt_id && a.turn == turn && a.state == ApprovalState::Denied && a.resolved_by == Some(ApprovalBy::Human))
                .cloned()
            else {
                return false;
            };
            if slot.run.attempts.iter().find(|a| a.id == attempt_id).is_none_or(|a| a.blocked.is_some() || a.is_reviewer()) {
                return false;
            }
            if !matches!(super::report::report_gate(&slot.run, attempt_id), Ok(false)) {
                return false;
            }
            let target = if card.shown.is_empty() { "(no target details)" } else { card.shown.as_str() };
            let need = clip(&format!("A person declined {}: {target} (recorded by Aynx — Antigravity ends its turn when an action is declined)", card.tool), 1024);
            let key = format!("{attempt_id}:agy-declined-t{turn}");
            let (_, detail) = self.blocked_in(slot, attempt_id, &key, "", need);
            self.after_change(&g, run_id);
            detail
        };
        log::line(format!("orchestration — {attempt_id} of {run_id} turn {turn}: agy ended its turn after a declined action — recorded as blocked"));
        self.audit("worker_blocked", run_id, detail);
        true
    }

    /// 사람만 — 앨범 기억 허용 하나를 지운다(열쇠 = 그 허용을 만든 승인 카드 id). 이미 도는 턴의 `--settings` 는 그대로라 다음 턴부터다.
    /// 대기 중인 승인은 건드리지 않는다.
    pub(crate) fn album_allow_remove(&self, run_id: &str, approval_id: &str) -> Result<Value, OrchError> {
        let now = self.now();
        let (seq, audit) = {
            let mut g = self.lock();
            let slot = human_slot(&mut g, run_id)?;
            let i = slot
                .run
                .album_allows
                .iter()
                .position(|a| a.approval_id == approval_id)
                .ok_or_else(|| OrchError::new("allow-not-found", "없는 기억 허용입니다"))?;
            let gone = slot.run.album_allows.remove(i);
            let kind = match gone.rule {
                AllowRule::Bash { .. } => "bash",
                AllowRule::Mcp { .. } => "mcp",
                AllowRule::Edit { .. } => "edit",
            };
            let seq = slot.run.bump(now, Actor::Human, "album_allow_removed", None, kind);
            let audit = OrchestrationAudit {
                gen: slot.run.gen,
                actor: Actor::Human.as_str().into(),
                outcome: Some(kind.into()),
                ..Default::default()
            };
            self.after_change(&g, run_id);
            (seq, audit)
        };
        log::line(format!("orchestration — album allow {approval_id} of {run_id} removed by a person"));
        self.audit("album_allow_removed", run_id, audit);
        Ok(json!({"runId": run_id, "approvalId": approval_id, "removed": true, "latestSeq": seq}))
    }
}

/// 장부의 카드에서 기억 열쇠를 다시 짓는다 — `can_remember` 인 명령 카드는 `shown` 이 원문 그대로다([`allow_key`]).
fn remember_rule(a: &WorkerApproval) -> Option<AllowRule> {
    if !a.can_remember {
        return None;
    }
    if a.tool == "Bash" || a.tool == agy_acp::COMMAND_TOOL {
        return Some(AllowRule::Bash { command: a.shown.clone() });
    }
    if a.tool == agy_acp::EDIT_TOOL {
        return edit_key(&a.shown);
    }
    if a.tool == COMMAND_TOOL {
        return Some(AllowRule::Bash { command: codex_app::command_key(&a.shown) });
    }
    let server = a.mcp_server.as_deref()?;
    let tool = a.tool.strip_prefix("mcp__")?.strip_prefix(server)?.strip_prefix("__")?;
    Some(AllowRule::Mcp { server: server.to_string(), tool: tool.to_string() })
}
