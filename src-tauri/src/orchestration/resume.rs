//! **이어지는 지시**(조정자 `send_prompt` · 공용 보드 멘션) = `idle` 작업자의 같은 대화를 잇는 새 턴.
//!
//! 불변식:
//! - **AI 문자열 → PTY 길은 없다.** 사람이 연 앨범의 헤드리스 쓰기형 작업자에게만 `[` 로 시작하는 지시를 보낸다.
//!   보드 멘션은 앱이 지은 고정 안내만 싣는다(본문 없음 → docs/invariants.md 전문 4).
//! - 관문 · 턴 예약 · 턴 토큰은 **잠금 하나 안에서** — 자리가 없으면 조정자의 지시는 거절하고 멘션은 모아 둔다.
//!   역할 · 구성은 지금 값으로 다시 본다.
//! - 조정자 지시가 생성 대기 상한을 넘으면 `started{launching:true}` — 뒤에 못 서면 그 턴이 `failed:spawn-failed` · `idle` · 사건으로 보인다.
//! - 같은 `requestId` 는 효과를 낸 호출만 적는다 — 서지 못한 턴은 다시 시도할 수 있다.
//! - 지시 본문은 영속 · 감사 · 로그에 싣지 않는다(감사에는 길이 · SHA-1 만).

use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::model::*;
use super::spawn::{self, Base, LaunchJob, TurnPlan};
use super::store::{reason, release_request, request_seen, reserve_request, writable, Binding, Inner, OrchError, Orchestration, Slot};
use super::tools::{coordinator_slot, req_text, request_id};
use crate::audit::OrchestrationAudit;

pub(crate) const TURN_START_WAIT_MS: u64 = 20_000;

/// 머리줄 · 끝맺는 줄 몫을 남긴다.
pub(crate) const RESUME_TEXT_MAX: usize = spawn::PROMPT_ARG_MAX - 512;

fn sha1_hex(s: &str) -> String {
    use sha1::{Digest, Sha1};
    Sha1::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// 메시지는 JSON `{attemptIds, hint}` — 조정자가 기다릴 대상을 읽는다.
fn busy(attempt_id: &str) -> OrchError {
    OrchError::new(
        reason::BUSY,
        json!({
            "attemptIds": [attempt_id],
            "hint": format!("a turn of {attempt_id} is still running — wait with wait_run until=ready attemptIds=[\"{attempt_id}\"], then send again"),
        })
        .to_string(),
    )
}

enum Resume<'a> {
    Prompt { request_id: &'a str, text: &'a str },
    Board(&'a [spawn::WorkerWakeItem]),
}

fn deliveries_left(slot: &Slot) -> bool {
    let used = slot.run.resume_turns() + slot.run.legacy_deliveries() + slot.reserved_resumes.len() as u32;
    used < slot.run.limits.max_deliveries
}

/// 지시의 출처와 무관하게 같은 잠금에서 대화 · 역할 · 한도를 확인하고 자리를 잡는다.
fn reserve_resume(
    slot: &mut Slot,
    lookup: &super::album::RunInputs,
    attempt_id: &str,
    instruction: Resume<'_>,
    now: u64,
) -> Result<(LaunchJob, OrchestrationAudit), OrchError> {
    let Some(a) = slot.run.attempts.iter().find(|a| a.id == attempt_id).cloned() else {
        return Err(OrchError::new(reason::NOT_FOUND, format!("no attempt {attempt_id} in this run")));
    };
    // 판정형은 한 턴 — 이어지는 지시가 없다.
    if a.kind != Some(AttemptKind::Write) {
        return Err(OrchError::new(
            reason::NOT_A_WORKER,
            format!("attempt {attempt_id} is not a headless worker — a judge runs one turn; start a new judge for a new report"),
        ));
    }
    if a.attempt_closed() {
        return Err(if a.state == AttemptState::Reported {
            OrchError::new(
                reason::REPORTED,
                format!("attempt {attempt_id} already reported — accept or reject the task; rework is a new attempt (spawn_worker)"),
            )
        } else {
            OrchError::new(reason::CLOSED, format!("attempt {attempt_id} is {} — start a new attempt", a.state.as_str()))
        });
    }
    if a.turn_may_live() {
        return Err(busy(attempt_id));
    }
    let Some(conversation) = a.conversation_id.clone() else {
        return Err(OrchError::new(
            reason::NO_CONVERSATION,
            format!("attempt {attempt_id} has no pinned conversation (its first turn never reported one) — stop it and start a new attempt"),
        ));
    };
    if a.conversation_broken {
        return Err(OrchError::new(
            reason::CONVERSATION_BROKEN,
            format!("the conversation of attempt {attempt_id} could not be resumed — stop it (stop_worker) and start a new attempt (reuseWorktreeOf keeps its clean worktree)"),
        ));
    }
    lookup.gate(&slot.run)?;
    let role = lookup.role_for_turn(&slot.run, &a)?;
    lookup.remember(slot);
    super::attempts::check_concurrent_slot(slot)?;
    if !deliveries_left(slot) {
        return Err(OrchError::new(
            reason::TURN_LIMIT,
            format!("maxDeliveries ({} follow-up turns) reached — fixed for this run", slot.run.limits.max_deliveries),
        ));
    }
    let n = a.turn_no() + 1;
    let (actor, request_id, text, prompt) = match instruction {
        Resume::Prompt { request_id, text } => {
            if text.len() > RESUME_TEXT_MAX {
                return Err(OrchError::new(
                    reason::TEXT_TOO_LONG,
                    format!("the instruction is {} bytes — at most {RESUME_TEXT_MAX} bytes fit in one turn's arguments", text.len()),
                ));
            }
            (Actor::Coordinator, Some(request_id.to_owned()), Some(text), spawn::resume_instruction(attempt_id, n, text))
        }
        Resume::Board(items) => (Actor::Server, None, None, spawn::board_mention_instruction(attempt_id, n, items)),
    };
    let (Some(path), Some(branch), Some(base)) = (a.worktree.clone(), a.branch.clone(), a.base_commit.clone()) else {
        return Err(OrchError::new(reason::INVALID_STATE, format!("attempt {attempt_id} has no worktree")));
    };
    let Some(task) = slot.run.task(&a.task_id).cloned() else {
        return Err(OrchError::new(reason::NOT_FOUND, "no such task"));
    };
    let token = crate::token::generate_token().ok_or_else(|| OrchError::new(reason::INTERNAL, "no randomness source"))?;
    let turn_minutes = lookup.turn_minutes(&slot.run)?;
    // 같은 잠금에서 턴을 예약한다. 이 턴은 지금 세대의 것이다(늦은 보고 판정이 `gen` 을 본다).
    let run_gen = slot.run.gen;
    if let Some(x) = slot.run.attempts.iter_mut().find(|x| x.id == attempt_id) {
        x.state = AttemptState::Running;
        x.gen = run_gen;
        x.stop_requested = false;
    }
    slot.reserved_resumes.insert(attempt_id.to_owned());
    slot.run.bump(now, actor, "turn_requested", Some(attempt_id), &format!("turn {n}"));
    let detail = OrchestrationAudit {
        gen: run_gen,
        actor: actor.as_str().into(),
        task_id: Some(a.task_id.clone()),
        attempt_id: Some(attempt_id.to_owned()),
        request_id,
        turn: Some(n),
        resume: Some(true),
        role_id: Some(role.id.clone()),
        text_len: text.map(|s| s.len() as u32),
        text_sha1: text.map(sha1_hex),
        ..Default::default()
    };
    let job = LaunchJob {
        run_id: slot.run.id.clone(),
        attempt_id: attempt_id.to_owned(),
        task,
        cli: a.cli,
        repo: slot.run.repo.clone(),
        worktree_dir: slot.run.worktree_dir.clone(),
        workspace: a.workspace,
        base: Base::Commit(base.clone()),
        reuse: Some(spawn::Reuse {
            path,
            branch,
            base_commit: base,
        }),
        start_commit: slot.run.start_commit(),
        token,
        stream: spawn::turn_claim_key(attempt_id, n),
        session_id: None,
        seed: None,
        review: None,
        turn: TurnPlan {
            n,
            resume: Some(conversation),
            text: Some(prompt),
            turn_minutes,
            role,
        },
    };
    Ok((job, detail))
}

fn bind_resume(g: &mut Inner, job: &LaunchJob, gen: u32) {
    g.tokens.push((
        job.token.clone(),
        Binding {
            role: Role::Worker,
            run_id: job.run_id.clone(),
            gen,
            attempt_id: Some(job.attempt_id.clone()),
        },
    ));
}

impl Orchestration {
    /// 보드 글 · 턴 끝 · Run 재개 뒤에 부른다. 장부에서 꺼내는 일과 모든 예약은 한 잠금 안에서,
    /// 실제 띄우기는 잠금 밖에서 한다. 따라서 같은 작업자에게 쌓인 글은 한 턴에 들어간다.
    pub(super) fn drain_pending_mentions(&self, run_id: &str) -> Vec<String> {
        let Some(l) = self.launcher() else { return Vec::new() };
        // 대기 중인 멘션이 없으면 턴마다 파일 · git 을 읽지 않는다.
        if !self.lock().runs.get(run_id).is_some_and(|slot| {
            slot.run.state == RunState::Running && !slot.run.pending_mentions.is_empty()
        }) {
            return Vec::new();
        }
        let lookup = self.run_inputs(run_id);
        let now = self.now();
        let mut jobs = Vec::new();
        {
            let mut g = self.lock();
            let Some(slot) = g.runs.get_mut(run_id) else { return Vec::new() };
            if slot.run.state != RunState::Running || now >= slot.run.coordination_deadline_at || now >= slot.run.execution_deadline_at {
                return Vec::new();
            }
            let pending = std::mem::take(&mut slot.run.pending_mentions);
            let count = pending.len();
            for mention in pending {
                let id = mention.attempt_id.as_str();
                let Some(a) = slot.run.attempts.iter().find(|a| a.id == id) else { continue };
                if !is_id("att", id) || a.kind != Some(AttemptKind::Write) || a.is_reviewer()
                    || a.attempt_closed() || a.stop_requested || a.conversation_broken
                    || slot.run.report_of(id).is_some()
                {
                    continue;
                }
                // 첫 턴을 돌 때는 아직 대화 id 가 없을 수 있다. 종료 확인 뒤에만 없는 것으로 판정한다.
                if !a.turn_may_live() && (!a.resumable() || a.conversation_id.is_none()) {
                    continue;
                }
                if a.turn_may_live() || super::attempts::check_concurrent_slot(slot).is_err() || !deliveries_left(slot) {
                    slot.run.pending_mentions.push(mention);
                    continue;
                }
                let items = spawn::WorkerWakeItem::for_attempt(&slot.run, a, &mention.msg_ids);
                // 퇴출된 글의 from_human 으로 AI 한도를 우회하지 못하게 남아 있는 멘션에서 다시 정한다.
                let human = items.iter().any(spawn::WorkerWakeItem::is_human);
                if items.is_empty() {
                    continue;
                }
                if !human && slot.run.board_worker_wakes >= super::board::BOARD_WORKER_WAKE_MAX {
                    // 나중에 사람이 직접 부르면 이 글들도 한 턴에 묶는다.
                    slot.run.pending_mentions.push(mention);
                    continue;
                }
                let Ok(job) = reserve_resume(slot, &lookup, id, Resume::Board(&items), now) else {
                    // 역할 · 저장소를 확인하지 못하면 이번에는 열지 않고 다음 사건까지 둔다.
                    slot.run.pending_mentions.push(mention);
                    continue;
                };
                if !human {
                    slot.run.board_worker_wakes += 1;
                }
                jobs.push(job);
            }
            let changed = slot.run.pending_mentions.len() != count;
            for (job, detail) in &jobs {
                bind_resume(&mut g, job, detail.gen);
            }
            if changed {
                self.after_change(&g, run_id);
            }
        }
        let mut woken = Vec::with_capacity(jobs.len());
        for (job, detail) in jobs {
            woken.push(job.attempt_id.clone());
            self.audit("turn_requested", run_id, detail);
            l.launch(job);
        }
        woken
    }

    pub(super) fn send_prompt(&self, run_id: &str, gen: u32, args: Option<&Value>) -> Result<Value, OrchError> {
        let request_id = request_id(args)?;
        let attempt_id = req_text(args, "attemptId", 64)?;
        let raw = req_text(args, "text", 4 * RESUME_TEXT_MAX)?;
        let text = spawn::sanitize_text(&raw).trim().to_string();
        if text.is_empty() {
            return Err(super::tools::bad("text must not be empty"));
        }
        // 구성 · 역할은 잠금 밖에서 읽는다(파일 · git).
        let lookup = self.run_inputs(run_id);
        let now = self.now();
        let (job, n, detail) = {
            let mut g = self.lock();
            let slot = coordinator_slot(&mut g, run_id, gen, args, now)?;
            if let Some(first) = request_seen(slot, &request_id, "send_prompt", &super::store::request_sha(args))? {
                return Ok(first);
            }
            writable(&slot.run)?;
            if self.launcher().is_none() {
                return Err(OrchError::new(reason::SPAWN_UNAVAILABLE, "this server cannot start worker turns"));
            }
            let instruction = Resume::Prompt { request_id: &request_id, text: &text };
            let (job, detail) = reserve_resume(slot, &lookup, &attempt_id, instruction, now).inspect_err(|e| {
                if e.code == reason::TURN_LIMIT {
                    self.raise(slot, "limit", None, Some("maxDeliveries"));
                }
            })?;
            let n = job.turn.n;
            reserve_request(slot, &request_id, "send_prompt", &super::store::request_sha(args));
            bind_resume(&mut g, &job, detail.gen);
            self.after_change(&g, run_id);
            (job, n, detail)
        };
        self.audit("turn_requested", run_id, detail);
        if let Some(l) = self.launcher() {
            l.launch(job);
        }
        let wait = Duration::from_millis(self.turn_start_wait_ms.load(std::sync::atomic::Ordering::SeqCst));
        let started = Instant::now();
        let mut g = self.lock();
        let result = loop {
            let Some(slot) = g.runs.get(run_id) else {
                break json!({ "state": "rejected", "reason": "not-found" });
            };
            let rec = slot
                .run
                .attempts
                .iter()
                .find(|a| a.id == attempt_id)
                .and_then(|a| a.turns.iter().find(|t| t.n == n));
            match rec {
                Some(t) if t.outcome == "failed" && t.reason.as_deref() == Some("spawn-failed") => {
                    break json!({ "state": "rejected", "reason": "spawn-failed", "turn": n, "latestSeq": slot.run.seq });
                }
                // agy 턴 전 검사에 걸림(설정이 다름 · 시작 커밋에 훅) — 그 Attempt 는 blocked 로 섰다(이유는 get_run 의 blocked)
                Some(t)
                    if t.outcome == "failed"
                        && matches!(t.reason.as_deref(), Some(super::agy_workspace::REASON | super::agy_workspace::HOOKS_REASON)) =>
                {
                    break json!({ "state": "rejected", "reason": t.reason, "turn": n, "latestSeq": slot.run.seq });
                }
                Some(_) => break json!({ "state": "started", "turn": n, "latestSeq": slot.run.seq }),
                None => {}
            }
            let waited = started.elapsed();
            if waited >= wait {
                break json!({ "state": "started", "turn": n, "launching": true, "latestSeq": slot.run.seq });
            }
            g = self.changed.wait_timeout(g, wait - waited).unwrap_or_else(|e| e.into_inner()).0;
        };
        if let Some(slot) = g.runs.get_mut(run_id) {
            release_request(slot, &request_id);
            if result["state"] == "started" {
                slot.run.remember(&request_id, "send_prompt", &super::store::request_sha(args), result.clone());
            }
        }
        Ok(result)
    }
}
