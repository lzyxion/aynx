//! agy 사이드 채팅의 고정 권한 규칙 — 어댑터([`Agy`] 사이드 갈래)를 감싸는 순수 층(세션 서버 프로세스 안 · docs/log/2026-12-02-agy-side-chat-contract.md §2-3).
//!
//! agy 에는 CLI 쪽 도구 제한 · 샌드박스가 없어 권한 요청으로만 막는다. 이 층이 카드 없이 답하는 것은 **고정 규칙 둘**뿐이고 모드 · 허용 목록과 무관하다:
//! - 고정 허용 — 이번 세션 열기 줄에 **실제로 실은** Aynx 세션 서버의 고정 도구 목록([`crate::chat_token::SIDE_CHAT_TOOLS`]) → `PermissionAuto{by: fixed}`.
//! - 고정 거절 — 싣지 않은 MCP 서버의 도구 · 실은 Aynx 서버의 목록 밖 도구 · 파일 읽기/검색(`read` · `search`) 밖의 비-MCP 도구 → 알림 `denied-by-policy`(Auto 여도 거절).
//!
//! 채팅 폴더 밖 읽기/검색(`read` · `search`) · 셸(`execute`) · 파일 편집(`edit`) · 사람이 고른 외부 서버의 도구는 카드로 넘긴다 —
//! 그 뒤는 Claude · Codex 와 같은 사이드 채팅의 모드 · 허용 목록(`server::side_chat`)이 정한다.
//! 답은 어댑터의 결정 몸([`Adapter::encode_decision`])으로 짓고, 그 몸이 내는 `PermissionResolved{human}` 은 버린다 — 화면에 카드가 선 적이 없다.

use super::agy::Agy;
use super::event::{Cli, Decision, Dropped, Ev, PermKind, ResolvedBy, Step, UserImage};
use super::Adapter;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Rule {
    Allow,
    Deny,
    Card,
}

/// `aynx` · `sent` = 세션 열기 줄에 실제로 든 서버([`Agy::sent_servers`]). `read_tool` = MCP 밖 `read` · `search` 도구.
/// MCP 도구는 실린 서버 이름 중 가장 긴 머리로 가른다.
pub(crate) fn rule(kind: PermKind, tool_name: &str, read_tool: bool, aynx: Option<&str>, sent: &[String]) -> Rule {
    match kind {
        PermKind::Command | PermKind::FileChange => Rule::Card,
        PermKind::Tool if read_tool => Rule::Card,
        PermKind::Tool => Rule::Deny,
        PermKind::McpTool => {
            let Some(rest) = tool_name.strip_prefix("mcp__") else { return Rule::Deny };
            let hit = sent.iter().filter(|s| rest.strip_prefix(s.as_str()).is_some_and(|t| t.starts_with("__"))).max_by_key(|s| s.len());
            match hit {
                None => Rule::Deny,
                Some(s) if Some(s.as_str()) == aynx => {
                    let tool = &rest[s.len() + 2..];
                    if crate::chat_token::SIDE_CHAT_TOOLS.contains(&tool) {
                        Rule::Allow
                    } else {
                        Rule::Deny
                    }
                }
                Some(_) => Rule::Card,
            }
        }
    }
}

fn kind_word(k: PermKind) -> &'static str {
    match k {
        PermKind::Tool => "tool",
        PermKind::Command => "command",
        PermKind::FileChange => "fileChange",
        PermKind::McpTool => "mcpTool",
    }
}

pub(crate) struct AgySide {
    inner: Agy,
}

impl AgySide {
    pub(crate) fn new(inner: Agy) -> AgySide {
        AgySide { inner }
    }

    fn filter(&mut self, step: Step) -> Step {
        let mut out = Step { evs: Vec::new(), stdin: step.stdin };
        for ev in step.evs {
            let Ev::Permission { request_id, kind, title, tool_name, .. } = &ev else {
                out.evs.push(ev);
                continue;
            };
            let (aynx, sent) = self.inner.sent_servers();
            let read_tool = self.inner.is_read_perm(request_id);
            let decision = match rule(*kind, tool_name, read_tool, aynx, sent) {
                Rule::Card => {
                    out.evs.push(ev);
                    continue;
                }
                Rule::Allow => Decision::Allow,
                Rule::Deny => Decision::Deny,
            };
            let Ok(d) = self.inner.encode_decision(request_id, decision, None) else {
                out.evs.push(ev);
                continue;
            };
            out.stdin.extend(d.stdin);
            out.evs.push(match decision {
                Decision::Allow => Ev::PermissionAuto {
                    request_id: request_id.clone(),
                    kind: *kind,
                    title: title.clone(),
                    tool_name: tool_name.clone(),
                    by: ResolvedBy::Fixed,
                },
                Decision::Deny => Ev::Notice { code: super::guard::NOTICE, detail: Some(kind_word(*kind).to_string()) },
            });
        }
        out
    }
}

impl Adapter for AgySide {
    fn cli(&self) -> Cli {
        self.inner.cli()
    }

    fn handshake(&mut self) -> Vec<String> {
        self.inner.handshake()
    }

    fn on_line(&mut self, line: &str) -> Step {
        let step = self.inner.on_line(line);
        self.filter(step)
    }

    fn speed_idle(&mut self) -> Option<Ev> {
        self.inner.speed_idle()
    }

    fn encode_user(&mut self, text: &str, images: &[UserImage], client_id: Option<&str>) -> Result<Step, &'static str> {
        self.inner.encode_user(text, images, client_id)
    }

    fn encode_interrupt(&mut self) -> Result<Step, &'static str> {
        self.inner.encode_interrupt()
    }

    fn encode_set_model(&mut self, model: &str) -> Result<Step, &'static str> {
        self.inner.encode_set_model(model)
    }

    fn encode_set_effort(&mut self, effort: Option<&str>) -> Result<Step, &'static str> {
        self.inner.encode_set_effort(effort)
    }

    fn encode_decision(&mut self, request_id: &str, decision: Decision, message: Option<&str>) -> Result<Step, &'static str> {
        self.inner.encode_decision(request_id, decision, message)
    }

    fn close_pending(&mut self) -> Vec<Ev> {
        self.inner.close_pending()
    }

    fn dropped(&self) -> Dropped {
        self.inner.dropped()
    }
}
