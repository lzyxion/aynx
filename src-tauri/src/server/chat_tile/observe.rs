//! 다시 붙기 어댑터 — 앞 주인(닫은 타일 · 앞 서버)이 남긴 원격 실행에 붙을 때 진짜 어댑터를 감싼다.
//!
//! - 악수는 안쪽 어댑터에 걸어 두기만 한다(줄은 보내지 않는다) — 요청 번호가 처음 실행과 같게 서서 `out` 을 0 부터 다시 읽으면 준비 · 스레드 · 턴이 다시 선다.
//! - **다시 읽는 동안 stdin 을 내지 않는다** — 안쪽이 지은 줄(자동 답 포함)은 버린다. 앞 주인이 이미 보냈다. 사람 op 는 표가 `[remote-observing]` 으로 먼저 막는다.
//! - 앞 주인이 답한 권한 요청은 다시 묻지 않는다 — 답은 stdin 으로만 가 `out` 에 없어 장부가 적은 id 와 답(`answered`)으로 거두고 "허용함 · 거절함"으로
//!   보인다. 같은 `tool_use_id` 의 `tool_result` 가 뒤에 있으면 그것도 답한 요청이다(Claude — 장부에 없으면 답을 몰라 CLI 가 거둔 것으로). Codex 는
//!   `serverRequest/resolved` 도 `out` 에 남는다.
//! - Claude 는 사람 글 없이 열린 턴을 백그라운드 알림 턴으로 본다 — 다시 읽기의 턴은 사람 글이 열었을 수 있어 빈 알림 턴 표지는 버린다.
//! - 따라잡으면([`Rejoin::rejoined`]) 그대로 안쪽에 넘긴다 — 새 요청 id 는 그 세대의 칸으로 띄운다(앞 주인의 id 와 겹치지 않게).

use std::collections::{HashMap, HashSet};

use serde_json::Value;

use crate::side_chat::event::{Dropped, GoalAction, ResolvedBy, ReviewTarget, Steer, TileAnswer};
use crate::side_chat::task_out::TaskOutput;
use crate::side_chat::{Adapter, Cli, Decision, Ev, Step, UserImage};

/// 사람 op 의 거절 낱말 — 표의 `check_epoch` 가 먼저 막으니 닿지 않는 자리다.
const REFUSED: &str = "remote-observing";

pub(super) struct Rejoin {
    inner: Box<dyn Adapter>,
    /// 다시 읽는 중 — 따라잡으면 꺼진다.
    replay: bool,
    /// 앞 주인이 답한 요청 id → 답(장부).
    answered: HashMap<String, Decision>,
    /// Claude — 권한 요청 id → 그 도구 호출 id.
    asked: HashMap<String, String>,
    /// Claude — 결과가 나온 도구 호출 id.
    done: HashSet<String>,
}

impl Rejoin {
    pub(super) fn new(mut inner: Box<dyn Adapter>, answered: HashMap<String, Decision>) -> Rejoin {
        let _ = inner.handshake();
        Rejoin { inner, replay: true, answered, asked: HashMap::new(), done: HashSet::new() }
    }

    /// Claude 줄에서 권한 요청 · 도구 결과만 본다 — 답한 요청이면 그 id.
    fn settled(&mut self, line: &str) -> Vec<String> {
        if !(line.contains("\"can_use_tool\"") || line.contains("\"tool_result\"")) {
            return Vec::new();
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { return Vec::new() };
        if v["type"] == "control_request" && v["request"]["subtype"] == "can_use_tool" {
            if let (Some(id), Some(tool)) = (v["request_id"].as_str(), v["request"]["tool_use_id"].as_str()) {
                if self.done.contains(tool) {
                    return vec![id.to_string()];
                }
                self.asked.insert(id.to_string(), tool.to_string());
            }
            return Vec::new();
        }
        if v["type"] != "user" {
            return Vec::new();
        }
        let tools: Vec<String> = v["message"]["content"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|b| b["type"] == "tool_result")
            .filter_map(|b| b["tool_use_id"].as_str().map(str::to_string))
            .collect();
        let mut out = Vec::new();
        for t in tools {
            let ids: Vec<String> = self.asked.iter().filter(|(_, x)| **x == t).map(|(k, _)| k.clone()).collect();
            for id in ids {
                self.asked.remove(&id);
                out.push(id);
            }
            self.done.insert(t);
        }
        out
    }

    fn gate(&self) -> Result<(), &'static str> {
        if self.replay {
            return Err(REFUSED);
        }
        Ok(())
    }
}

impl Adapter for Rejoin {
    fn cli(&self) -> Cli {
        self.inner.cli()
    }

    fn handshake(&mut self) -> Vec<String> {
        Vec::new()
    }

    fn on_line(&mut self, line: &str) -> Step {
        let mut step = self.inner.on_line(line);
        if !self.replay {
            return step;
        }
        step.stdin.clear();
        let mut gone: Vec<String> = Vec::new();
        for e in &step.evs {
            if let Ev::Permission { request_id, .. } = e {
                if self.answered.contains_key(request_id) && self.inner.forget_request(request_id) {
                    gone.push(request_id.clone());
                }
            }
        }
        if self.inner.cli() == Cli::Claude {
            step.evs.retain(|e| !matches!(e, Ev::TaskTurn { tasks } if tasks.is_empty()));
            for id in self.settled(line) {
                if !gone.contains(&id) && self.inner.forget_request(&id) {
                    gone.push(id);
                }
            }
        }
        step.evs.extend(gone.into_iter().map(|request_id| match self.answered.get(&request_id) {
            Some(d) => Ev::PermissionResolved { decision: Some(*d), by: ResolvedBy::Human, request_id },
            None => Ev::PermissionResolved { request_id, decision: None, by: ResolvedBy::Cli },
        }));
        step
    }

    fn speed_idle(&mut self) -> Option<Ev> {
        self.inner.speed_idle()
    }

    fn encode_user(&mut self, text: &str, images: &[UserImage], client_id: Option<&str>) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_user(text, images, client_id)
    }

    fn encode_interrupt(&mut self) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_interrupt()
    }

    fn encode_set_model(&mut self, model: &str) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_set_model(model)
    }

    fn encode_set_effort(&mut self, effort: Option<&str>) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_set_effort(effort)
    }

    fn encode_decision(&mut self, request_id: &str, decision: Decision, message: Option<&str>) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_decision(request_id, decision, message)
    }

    fn encode_set_perm_mode(&mut self, mode: &str) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_set_perm_mode(mode)
    }

    fn encode_set_collab_mode(&mut self, mode: &str) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_set_collab_mode(mode)
    }

    fn encode_tile_answer(&mut self, request_id: &str, answer: TileAnswer<'_>) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_tile_answer(request_id, answer)
    }

    fn encode_compact(&mut self, instructions: Option<&str>) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_compact(instructions)
    }

    fn encode_rewind(&mut self, anchor: &str, scope: &str, dry_run: bool, last_seen: Option<&str>) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_rewind(anchor, scope, dry_run, last_seen)
    }

    fn encode_tile_skills(&mut self, names: &[String]) -> Result<(), &'static str> {
        self.gate()?;
        self.inner.encode_tile_skills(names)
    }

    fn encode_review(&mut self, target: &ReviewTarget) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_review(target)
    }

    fn encode_goal(&mut self, action: &GoalAction<'_>) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_goal(action)
    }

    fn encode_set_tier(&mut self, tier: Option<&str>) -> Result<(), &'static str> {
        self.gate()?;
        self.inner.encode_set_tier(tier)
    }

    fn encode_set_compact_at(&mut self, pct: Option<u8>) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_set_compact_at(pct)
    }

    fn encode_mcp_status(&mut self) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_mcp_status()
    }

    fn encode_model_default(&mut self, model: &str) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_model_default(model)
    }

    fn encode_cli_settings(&mut self) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_cli_settings()
    }

    fn encode_stop_task(&mut self, task_id: &str) -> Result<Step, &'static str> {
        self.gate()?;
        self.inner.encode_stop_task(task_id)
    }

    fn task_output(&self, task_id: &str) -> TaskOutput {
        self.inner.task_output(task_id)
    }

    fn steer(&self) -> Steer {
        self.inner.steer()
    }

    fn forget_request(&mut self, request_id: &str) -> bool {
        self.inner.forget_request(request_id)
    }

    fn rejoined(&mut self, generation: u32) {
        self.replay = false;
        self.answered.clear();
        self.inner.rejoined(generation);
    }

    fn close_pending(&mut self) -> Vec<Ev> {
        self.inner.close_pending()
    }

    fn dropped(&self) -> Dropped {
        self.inner.dropped()
    }
}
