//! Run 안의 공용 보드. 글과 깨움 예약을 한 잠금에서 기록하고 실제 턴은 잠금 밖에서 연다.
//! 멘션은 글을 쓸 때 장부의 이름 · id 로 고정한다. 깨움에는 본문 · raw · meta 를 넘기지 않는다.

use serde_json::{json, Value};
use sha1::{Digest, Sha1};

use super::model::*;
use super::store::{self, reason, Caller, Inner, OrchError, Orchestration, Slot};
use super::tools::{arg, bad, coordinator_slot, opt_text, req_text, request_id};
use crate::audit::OrchestrationAudit;

pub(crate) const BOARD_MAX: usize = 500;
pub(crate) const BOARD_BODY_MAX: usize = 8 * 1024;
pub(crate) const BOARD_WORKER_WAKE_MAX: u32 = 40;
pub(crate) const BOARD_READ_DEFAULT: usize = 50;
pub(crate) const BOARD_READ_MAX: usize = 200;

fn names(run: &Run) -> impl Iterator<Item = &str> {
    run.attempts
        .iter()
        .filter_map(|a| a.role_name.as_deref())
        .chain(
            run.album
                .iter()
                .flat_map(|album| album.members.iter().map(|m| m.name.as_str())),
        )
        .filter(|s| !s.is_empty())
}

fn parse_target(run: &Run, token: &str) -> Option<MentionTarget> {
    let lower = token.to_lowercase();
    match lower.as_str() {
        "coordinator" | "조정자" | "producer" | "프로듀서" => Some(MentionTarget::Producer),
        "all" => Some(MentionTarget::All),
        s if s.starts_with('#') => {
            let i = s[1..].parse::<usize>().ok()?.checked_sub(1)?;
            Some(MentionTarget::Task {
                id: run.tasks.get(i)?.id.clone(),
            })
        }
        s if is_id("att", s) => run
            .attempts
            .iter()
            .find(|a| a.id == s)
            .map(|a| MentionTarget::Attempt { id: a.id.clone() }),
        s if is_id("task", s) => run.task(s).map(|t| MentionTarget::Task { id: t.id.clone() }),
        _ => names(run)
            .find(|name| name.to_lowercase() == lower)
            .map(|name| MentionTarget::Role { name: name.to_owned() }),
    }
}

fn word(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '-' | '#')
}

pub(super) fn parse_mentions(run: &Run, body: &str, explicit: &[String]) -> Vec<BoardMention> {
    let mut result = Vec::<BoardMention>::new();
    let mut add = |token: &str| {
        if let Some(target) = parse_target(run, token) {
            if !result.iter().any(|m| m.target == target) {
                result.push(BoardMention {
                    raw: format!("@{token}"),
                    target,
                });
            }
        }
    };
    for s in explicit {
        let s = s.trim();
        add(s.strip_prefix('@').unwrap_or(s));
    }
    // 메일 주소 속 @ 는 건너뛴다. 공백 · 구두점이 든 이름은 일치하는 가장 긴 이름까지 읽는다.
    let mut end = 0;
    for (pos, _) in body.match_indices('@') {
        if pos < end || body[..pos].chars().next_back().is_some_and(word) {
            continue;
        }
        let rest = &body[pos + 1..];
        let plain = rest.find(|c| !word(c)).unwrap_or(rest.len());
        let len = names(run)
            .filter(|s| s.len() > plain)
            .filter(|s| {
                rest.get(..s.len())
                    .is_some_and(|p| p.to_lowercase() == s.to_lowercase())
                    && !rest[s.len()..].chars().next().is_some_and(word)
            })
            .map(str::len)
            .max()
            .unwrap_or(plain);
        if len > 0 {
            add(&rest[..len]);
            end = pos + 1 + len;
        }
    }
    result
}

fn producer_mentioned(actor: Actor, mentions: &[BoardMention]) -> bool {
    actor != Actor::Coordinator
        && mentions
            .iter()
            .any(|m| matches!(m.target, MentionTarget::Producer | MentionTarget::All))
}

fn mentioned(a: &Attempt, author: Option<&str>, mentions: &[BoardMention]) -> bool {
    author != Some(a.id.as_str())
        && mentions.iter().any(|m| match &m.target {
            MentionTarget::All => true,
            MentionTarget::Producer => false,
            MentionTarget::Task { id } => *id == a.task_id,
            MentionTarget::Attempt { id } => *id == a.id,
            MentionTarget::Role { name } => a
                .role_name
                .as_ref()
                .is_some_and(|n| n.to_lowercase() == name.to_lowercase()),
        })
}

pub(super) fn targets_attempt(a: &Attempt, msg: &BoardMessage) -> bool {
    mentioned(a, msg.attempt_id.as_deref(), &msg.mentions)
}

pub(super) fn resolve_targets(
    run: &Run,
    actor: Actor,
    author: Option<&str>,
    mentions: &[BoardMention],
) -> (bool, Vec<String>) {
    let ids = run
        .attempts
        .iter()
        .filter(|a| {
            a.kind == Some(AttemptKind::Write)
                && !a.is_reviewer()
                && !a.attempt_closed()
                && !a.conversation_broken
                && !a.stop_requested
                && run.report_of(&a.id).is_none()
        })
        .filter(|a| mentioned(a, author, mentions))
        .map(|a| a.id.clone())
        .collect();
    (producer_mentioned(actor, mentions), ids)
}

fn label(actor: Actor, attempt: Option<&Attempt>) -> &str {
    match actor {
        Actor::Human => "Human",
        Actor::Coordinator => "Producer",
        Actor::Worker => attempt.and_then(|a| a.role_name.as_deref()).unwrap_or("Worker"),
        Actor::Reviewer => attempt.and_then(|a| a.role_name.as_deref()).unwrap_or("Reviewer"),
        Actor::Server => "Aynx",
    }
}

fn member<'a>(run: &'a Run, actor: Actor, id: &str) -> Option<&'a Attempt> {
    run.attempts.iter().find(|a| {
        a.id == id
            && match actor {
                Actor::Worker => !a.is_reviewer() && a.kind == Some(AttemptKind::Write),
                Actor::Reviewer => a.is_reviewer() && a.kind == Some(AttemptKind::Judge),
                _ => false,
            }
    })
}

pub(super) fn validated_author(run: &Run, msg: &BoardMessage) -> bool {
    let a = msg.attempt_id.as_deref().and_then(|id| member(run, msg.actor, id));
    msg.actor != Actor::Server
        && msg.kind != BoardKind::System
        && (a.is_some() || matches!(msg.actor, Actor::Human | Actor::Coordinator))
        && msg.attempt_id.as_ref() == a.map(|a| &a.id)
        && msg.task_id.as_ref() == a.map(|a| &a.task_id)
        && msg.author_name == label(msg.actor, a)
}

fn append(run: &mut Run, msg: BoardMessage) {
    run.board_seq = msg.seq;
    run.bump(msg.at, msg.actor, "board_posted", Some(&msg.id), msg.kind.as_str());
    run.board.push(msg);
    if run.board.len() > BOARD_MAX {
        let removed = run.board.drain(..run.board.len() - BOARD_MAX).collect::<Vec<_>>();
        // 읽을 수 없는 글은 깨우지 않는다. 사람 멘션이 밀려나면 한도 예외도 사라진다.
        run.pending_mentions.retain_mut(|p| {
            p.msg_ids.retain(|id| !removed.iter().any(|m| m.id == *id));
            if p.from_human {
                p.from_human = run
                    .board
                    .iter()
                    .any(|m| m.actor == Actor::Human && p.msg_ids.contains(&m.id));
            }
            !p.msg_ids.is_empty()
        });
    }
}

/// 원래 사건의 잠금과 저장 · 알림을 함께 쓴다. 시스템 글은 멘션 해석을 거치지 않는다.
pub(super) fn push_system(
    run: &mut Run,
    now: u64,
    event: &str,
    attempt_id: Option<&str>,
    task_id: Option<&str>,
    outcome: &str,
) {
    let Some(id) = new_id("msg") else { return };
    append(
        run,
        BoardMessage {
            id,
            seq: run.board_seq + 1,
            at: now,
            actor: Actor::Server,
            author_name: "Aynx".into(),
            attempt_id: attempt_id.map(str::to_owned),
            task_id: task_id.map(str::to_owned),
            kind: BoardKind::System,
            body: format!("{event} · {outcome}"),
            mentions: Vec::new(),
            reply_to: None,
            meta: Some(json!({"event":event, "outcome":outcome})),
        },
    );
}

fn enqueue(run: &mut Run, ids: &[String], msg: &BoardMessage) {
    let human = msg.actor == Actor::Human;
    for id in ids {
        if let Some(p) = run.pending_mentions.iter_mut().find(|p| p.attempt_id == *id) {
            p.msg_ids.push(msg.id.clone());
            p.from_human |= human;
        } else {
            run.pending_mentions.push(PendingMention {
                attempt_id: id.clone(),
                msg_ids: vec![msg.id.clone()],
                from_human: human,
                queued_at: msg.at,
            });
        }
    }
}

struct Participant<'a> {
    actor: Actor,
    attempt_id: Option<&'a str>,
    coordinator_gen: Option<u32>,
}

impl Participant<'_> {
    fn slot<'g>(
        &self,
        g: &'g mut Inner,
        run_id: &str,
        args: Option<&Value>,
        now: u64,
    ) -> Result<&'g mut Slot, OrchError> {
        if let Some(gen) = self.coordinator_gen {
            return coordinator_slot(g, run_id, gen, args, now);
        }
        if arg(args, "runId").is_some_and(|v| v.as_str() != Some(run_id)) {
            return Err(store::not_found_run());
        }
        let slot = store::human_slot(g, run_id)?;
        if let Some(id) = self.attempt_id {
            member(&slot.run, self.actor, id).ok_or_else(store::not_found_run)?;
        }
        Ok(slot)
    }

    fn read(&self, run: &Run, args: Option<&Value>) -> Result<Value, OrchError> {
        let number = |key: &str, default: u64| {
            arg(args, key).map_or(Ok(default), |v| {
                v.as_u64().ok_or_else(|| bad(format!("{key} must be a whole number")))
            })
        };
        let after = number("afterSeq", 0)?;
        let limit = number("limit", BOARD_READ_DEFAULT as u64)?.clamp(1, BOARD_READ_MAX as u64) as usize;
        let mine = match arg(args, "onlyMentionsForMe") {
            None => false,
            Some(v) => v.as_bool().ok_or_else(|| bad("onlyMentionsForMe must be a boolean"))?,
        };
        let attempt = self.attempt_id.and_then(|id| member(run, self.actor, id));
        let mut matching = run.board.iter().filter(|m| {
            m.seq > after
                && (!mine
                    || match attempt {
                        Some(a) => targets_attempt(a, m),
                        None => producer_mentioned(m.actor, &m.mentions),
                    })
        });
        let messages: Vec<_> = matching.by_ref().take(limit).collect();
        let has_more = matching.next().is_some();
        // 멘션만 읽은 커서는 그 필터에서만 재사용한다. 아직 못 보낸 일치 항목을 넘지 않는다.
        let next = if has_more { messages.last().map_or(after, |m| m.seq) } else { run.board_seq };
        Ok(
            json!({"messages":messages, "latestBoardSeq":run.board_seq, "total":run.board.len(), "hasMore":has_more, "nextAfterSeq":next}),
        )
    }

    fn message(&self, run: &Run, args: Option<&Value>, now: u64) -> Result<BoardMessage, OrchError> {
        let body = super::spawn::sanitize_text(&req_text(args, "body", BOARD_BODY_MAX)?)
            .trim()
            .to_owned();
        if body.is_empty() {
            return Err(bad("body must not be empty"));
        }
        let kind = opt_text(args, "kind", 16)?;
        let kind = BoardKind::parse(kind.as_deref().unwrap_or("note"))
            .filter(|k| *k != BoardKind::System)
            .ok_or_else(|| bad("invalid board kind"))?;
        let reply_to = opt_text(args, "replyTo", 64)?;
        if reply_to
            .as_ref()
            .is_some_and(|id| !is_id("msg", id) || !run.board.iter().any(|m| m.id == *id))
        {
            return Err(bad("replyTo must reference a message on this board"));
        }
        let explicit: Vec<String> = match arg(args, "mentions") {
            None => Vec::new(),
            Some(v) => serde_json::from_value(v.clone()).map_err(|_| bad("mentions must be a string array"))?,
        };
        if explicit.iter().map(|s| s.len() + 1).sum::<usize>() > BOARD_BODY_MAX {
            return Err(bad("mentions list is too long"));
        }
        let attempt = self.attempt_id.and_then(|id| member(run, self.actor, id));
        Ok(BoardMessage {
            id: new_id("msg").ok_or_else(|| OrchError::new(reason::INTERNAL, "no randomness source"))?,
            seq: run.board_seq + 1,
            at: now,
            actor: self.actor,
            author_name: label(self.actor, attempt).to_owned(),
            attempt_id: self.attempt_id.map(str::to_owned),
            task_id: attempt.map(|a| a.task_id.clone()),
            kind,
            mentions: parse_mentions(run, &body, &explicit),
            body,
            reply_to,
            meta: None,
        })
    }
}

impl Orchestration {
    pub(super) fn human_board_post(&self, run_id: &str, args: &Value) -> Result<Value, OrchError> {
        self.post_board(
            run_id,
            Participant {
                actor: Actor::Human,
                attempt_id: None,
                coordinator_gen: None,
            },
            Some(args),
        )
    }

    pub(super) fn board_tool(
        &self,
        run_id: &str,
        caller: &Caller,
        name: &str,
        args: Option<&Value>,
    ) -> Result<Value, OrchError> {
        let who = match caller {
            Caller::Coordinator { gen, .. } => Participant {
                actor: Actor::Coordinator,
                coordinator_gen: Some(*gen),
                attempt_id: None,
            },
            Caller::Worker { attempt_id, .. } => Participant {
                actor: Actor::Worker,
                coordinator_gen: None,
                attempt_id: Some(attempt_id),
            },
            Caller::Reviewer { attempt_id, .. } => Participant {
                actor: Actor::Reviewer,
                coordinator_gen: None,
                attempt_id: Some(attempt_id),
            },
            _ => return Err(store::not_found_run()),
        };
        if name == "post_board" {
            return self.post_board(run_id, who, args);
        }
        let mut g = self.lock();
        let slot = who.slot(&mut g, run_id, args, self.now())?;
        if !slot.run.state.active() {
            return Err(store::state_error(slot.run.state));
        }
        who.read(&slot.run, args)
    }

    fn post_board(&self, run_id: &str, who: Participant<'_>, args: Option<&Value>) -> Result<Value, OrchError> {
        let request = if who.actor == Actor::Human {
            None
        } else {
            let key = request_id(args)?;
            let key = match who.attempt_id {
                Some(id) => format!("{id}:{key}"),
                None => key,
            };
            Some((key, store::request_sha(args)))
        };
        let now = self.now();
        let (mut receipt, detail, msg, targets) = {
            let mut g = self.lock();
            let slot = who.slot(&mut g, run_id, args, now)?;
            if let Some((key, sha)) = &request {
                if let Some(first) = store::request_seen(slot, key, "post_board", sha)? {
                    return Ok(first);
                }
            }
            let run = &mut slot.run;
            if !matches!(run.state, RunState::Running | RunState::Paused) {
                return Err(store::state_error(run.state));
            }
            let msg = who.message(run, args, now)?;
            let (producer, targets) = resolve_targets(run, who.actor, who.attempt_id, &msg.mentions);
            let detail = OrchestrationAudit {
                gen: run.gen,
                actor: who.actor.as_str().into(),
                attempt_id: msg.attempt_id.clone(),
                board_kind: Some(msg.kind.as_str().into()),
                mention_count: Some(msg.mentions.len() as u32),
                text_len: Some(msg.body.len() as u32),
                text_sha1: Some(Sha1::digest(msg.body.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()),
                ..Default::default()
            };
            append(run, msg.clone());
            if producer {
                run.bump(now, who.actor, "board_mention", Some(&msg.id), msg.kind.as_str());
            }
            enqueue(run, &targets, &msg);
            // 멱등 기록에는 식별자와 순번만 둔다. 밀려난 글 본문이 요청 표에 남지 않는다.
            let receipt = json!({"messageId":msg.id, "latestBoardSeq":msg.seq, "latestSeq":run.seq});
            if let Some((key, sha)) = request {
                run.remember(&key, "post_board", &sha, receipt.clone());
            }
            self.after_change(&g, run_id);
            (receipt, detail, msg, targets)
        };
        self.audit("board_posted", run_id, detail);
        let mut woken = Vec::new();
        if !targets.is_empty() {
            woken = self.drain_pending_mentions(run_id);
        }
        if who.actor == Actor::Human {
            woken.retain(|id| targets.contains(id));
            let mut queued = Vec::new();
            if let Some(slot) = self.lock().runs.get(run_id) {
                for p in &slot.run.pending_mentions {
                    if p.msg_ids.contains(&msg.id) {
                        queued.push(&p.attempt_id);
                    }
                }
                receipt["queued"] = json!(queued);
                receipt["latestSeq"] = json!(slot.run.seq);
                receipt["latestBoardSeq"] = json!(slot.run.board_seq);
            }
            receipt["message"] = json!(msg);
            receipt["woken"] = json!(woken);
        }
        Ok(receipt)
    }
}
