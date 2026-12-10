//! 주 창이 없을 때(트레이)의 폰 상태 수 — 세션 서버의 표(터미널 모양 `agent_states_snapshot` · 채팅 타일 `chat_tile_list`)를 GUI 가 직접 센다.
//!
//! - 규칙은 창의 점과 같다(`src/lib/agent-status.ts` 의 `agentStatus` · `src/lib/chat-tile/chat-tile-status.ts` 의 `chatTileDot`).
//! - "안 봄" 은 주 창이 없는 동안 끝난 턴만 기억한다. 주 창이 있는 동안은 거울 스냅숏이 수를 정하므로 아무것도 기억하지 않는다.
//! - 스트림 · 채팅 id 는 이 모듈 밖으로 나가지 않는다. 폰에는 수 셋뿐이다(→ docs/invariants.md 전문 13). 로그에도 찍지 않는다.

use std::collections::VecDeque;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use serde_json::Value;

use super::alerts::Counts;

/// 프런트 `AGENT_SIGNAL_TTL_MS` 와 같다.
pub(crate) const SIGNAL_TTL_MS: u64 = 10 * 60 * 1000;
/// 스트림 · 채팅 각각. 넘치면 가장 오래된 것부터 버린다.
pub(crate) const UNSEEN_MAX: usize = 256;
/// 주 창이 없고 붙은 기기가 있을 때 다시 세는 간격.
pub(crate) const TICK_EVERY: Duration = Duration::from_secs(20);

/// 주 창이 없는 동안 끝나고 아직 아무도 보지 않은 턴.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct Unseen {
    streams: VecDeque<String>,
    chats: VecDeque<String>,
}

fn put(q: &mut VecDeque<String>, key: &str) {
    q.retain(|k| k != key);
    if q.len() >= UNSEEN_MAX {
        q.pop_front();
    }
    q.push_back(key.to_string());
}

fn take(q: &mut VecDeque<String>, key: &str) {
    q.retain(|k| k != key);
}

impl Unseen {
    pub(crate) const fn new() -> Unseen {
        Unseen { streams: VecDeque::new(), chats: VecDeque::new() }
    }

    pub(crate) fn clear(&mut self) {
        self.streams.clear();
        self.chats.clear();
    }

    pub(crate) fn has_stream(&self, stream: &str) -> bool {
        self.streams.iter().any(|s| s == stream)
    }

    pub(crate) fn has_chat(&self, chat: &str) -> bool {
        self.chats.iter().any(|c| c == chat)
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> (usize, usize) {
        (self.streams.len(), self.chats.len())
    }

    /// 순수 — 서버 사건 하나를 반영한다. 모르는 사건 · 모양이 틀린 몸은 그대로 둔다.
    pub(crate) fn note(&mut self, name: &str, body: &Value) {
        let text = |k: &str| body.get(k).and_then(Value::as_str);
        if name == crate::agent_signal::EVENT {
            let Some(stream) = text("stream") else { return };
            if body.get("completed").and_then(Value::as_bool) == Some(true) {
                put(&mut self.streams, stream);
            } else if matches!(text("event"), Some("start" | "tool" | "tool-done" | "session-end")) {
                take(&mut self.streams, stream);
            }
        } else if name == crate::agent_state::SEEN_EVENT {
            if let Some(stream) = text("stream") {
                take(&mut self.streams, stream);
            }
        } else if name == crate::server::chat_tile::SEEN_EVENT {
            if let Some(chat) = text("chat") {
                take(&mut self.chats, chat);
            }
        } else if name == crate::server::chat_tile::NOTE_EVENT {
            if let (Some(chat), Some("stop" | "failed")) = (text("chat"), text("kind")) {
                put(&mut self.chats, chat);
            }
        }
    }
}

/// 순수 — `agents` = `agent_states_snapshot` 답(`[[stream, AgentState], …]`) · `chats` = `chat_tile_list` 답(못 읽었으면 `None` — 터미널만 센다).
/// 한 타일은 한 칸에만 든다. 표에 없는 스트림은 세지 않는다.
pub(crate) fn count(agents: &Value, chats: Option<&Value>, unseen: &Unseen, now_ms: u64) -> Counts {
    let mut c = Counts { running: 0, waiting: 0, finished: 0 };
    for row in agents.as_array().into_iter().flatten() {
        let (Some(stream), Some(st)) = (row.get(0).and_then(Value::as_str), row.get(1)) else {
            continue;
        };
        let at = |k: &str| st.get(k).and_then(Value::as_u64);
        match st.get("state").and_then(Value::as_str) {
            Some("permission") => c.waiting += 1,
            Some("running") => {
                let busy = st.get("subagents").and_then(Value::as_array).is_some_and(|a| !a.is_empty());
                let live = if busy {
                    [at("signalRunningAt"), at("signalStopAt"), at("signalSubagentAt")].into_iter().flatten().max()
                } else {
                    at("signalRunningAt")
                };
                if live.is_some_and(|t| now_ms.saturating_sub(t) < SIGNAL_TTL_MS) {
                    c.running += 1;
                }
            }
            Some("finished") if unseen.has_stream(stream) => c.finished += 1,
            _ => {}
        }
    }
    let Some(chats) = chats else {
        return c;
    };
    let mut listed: Vec<&str> = Vec::new();
    for row in chats.as_array().into_iter().flatten() {
        let Some(chat) = row.get("chat").and_then(Value::as_str) else {
            continue;
        };
        listed.push(chat);
        // 판 55 미만 서버는 두 칸이 없다 — 0 으로 읽는다.
        let num = |k: &str| row.get(k).and_then(Value::as_u64).unwrap_or(0);
        if num("pending") > 0 {
            c.waiting += 1;
        } else if matches!(row.get("status").and_then(Value::as_str), Some("running" | "starting")) || num("bgAgents") > 0 {
            c.running += 1;
        } else if unseen.has_chat(chat) {
            c.finished += 1;
        }
    }
    // 떼어 둔 TTL 로 닫힌 채팅도 사람이 아직 보지 않은 끝이다.
    c.finished += unseen.chats.iter().filter(|k| !listed.contains(&k.as_str())).count() as u32;
    c
}

// ── 전역 ──

static UNSEEN: Mutex<Unseen> = Mutex::new(Unseen::new());

fn unseen() -> MutexGuard<'static, Unseen> {
    UNSEEN.lock().unwrap_or_else(|e| e.into_inner())
}

/// 주 창이 사라졌거나 다시 거울을 올렸다(`mirror.rs`).
pub(crate) fn forget_all() {
    unseen().clear();
}

/// 서버 사건(GUI `server/client.rs`) — `agent-signal` · `agent-seen` · `chat-tile-seen` · `chat-tile-note`. 주 창이 있으면 하지 않는다.
pub(crate) fn on_event(name: &str, body: &Value) {
    if super::mirror::has_snapshot() {
        return;
    }
    unseen().note(name, body);
    super::alerts::status_soon();
}

/// 안 봄 기억은 그대로 두고 다시 세기만 — 세션 끝 · 구독 창에 가는 채팅 타일 사건.
pub(crate) fn poke() {
    if !super::mirror::has_snapshot() {
        super::alerts::status_soon();
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

/// 터미널 표를 못 읽으면 모름(`None`). 채팅 타일 목록만 못 읽으면 터미널만 센다.
pub(crate) async fn counts_now() -> Option<Counts> {
    let agents = crate::server::proxy::agent_states_snapshot().await.ok()?;
    let chats = crate::server::chat_tile_proxy::chat_tile_list().await.ok();
    Some(count(&agents, chats.as_ref(), &unseen(), now_ms()))
}
