//! agy 프로듀서의 고정 권한 규칙 — 어댑터([`Agy::producer`])를 감싸는 순수 층(`server::producer` 가 띄운다 · docs/log/2026-12-13-orchestration-in-tile.md 11.1).
//! Claude · Codex 프로듀서의 [`super::guard::ProducerGuard`] 와 같은 등급이다 — 사람의 결정이 아니고 카드 없이 답한다.
//!
//! 앱 에이전트(`tools: [read_file]` · `inheritCustomizations: false` · `inheritMcp: false`)가 편집 · 셸 · 하위 에이전트 · `run_workflow` 를
//! **선언에서 뺀다**(1.5.30 실측). 이 층은 그 위의 둘째 문이다 — 에이전트가 빠져 기본 에이전트로 돌더라도 여기서 거절된다:
//! - 허용(카드 없음) — 세션 열기 줄에 **실제로 실은** Aynx 서버(턴마다 난수 꼬리 이름)의 미리 허용 도구 · 저장소 안의 읽기 · 검색.
//! - 카드 — Aynx DB 도구([`card_allowed`] — 행이 모델 제공자로 간다) · 저장소 밖 읽기 · 검색(Claude 프로듀서의 `Read` 카드와 같다).
//! - 거절 — 편집 · 명령 · `run_workflow` · 그 밖의 도구 · 싣지 않은 MCP 서버(사용자 범위 MCP 는 `inheritMcp: false` 여도 뜬다 — 실측) ·
//!   Aynx 서버의 그 밖 도구. **agy 는 거절하면 그 턴을 끝낸다**(실측) — 지침이 "Aynx 도구와 read_file 만" 을 못 박는다.
//!
//! 사용자 `~/.gemini/config/config.json` 의 `globalPermissionGrants` 는 ACP 에서도 먹어 요청 없이 돈다(11.1). 앱 에이전트에는 편집 · 셸 도구가
//! 선언에 없어 그 grant 가 열 도구가 없다 — `mcp(…)` grant 가 MCP 호출을 요청 없이 통과시키는지는 재지 않았다(문서의 한계).
//! 답은 어댑터의 결정 몸([`Adapter::encode_decision`])으로 짓고, 그 몸이 내는 `PermissionResolved{human}` 은 버린다 — 화면에 카드가 선 적이 없다.
//! 허용은 사건도 내지 않는다(거절만 정책 알림 하나).

use std::collections::BTreeSet;

use super::agy::Agy;
use super::event::{Cli, Decision, Dropped, Ev, PermKind, Step, UserImage};
use super::guard::{card_allowed, NOTICE};
use super::Adapter;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Rule {
    Allow,
    Deny,
    Card,
}

/// 순수 — `path` 가 `repo` 자신이거나 그 아래인가. 상대 경로 · `..` 마디는 밖으로 본다.
pub(crate) fn inside(repo: &str, path: &str) -> bool {
    let p = path.replace('\\', "/");
    let absolute = p.starts_with('/') || p.as_bytes().get(1) == Some(&b':');
    if !absolute || p.split('/').any(|seg| seg == "..") {
        return false;
    }
    let (root, p) = (crate::worktree::comparable(repo), crate::worktree::comparable(&p));
    !root.is_empty() && (p == root || p.strip_prefix(&root).is_some_and(|r| r.starts_with('/')))
}

/// 순수 — 요청 하나의 규칙. `aynx` = 세션 열기 줄에 실제로 든 Aynx 서버 이름 · `sent` = 든 서버 이름 전부 · `allowed` = 미리 허용 Aynx 도구 ·
/// `read` = MCP 밖 읽기 · 검색이면 `Some(대상 경로)`(경로를 모르면 `Some(None)`).
pub(crate) fn rule(kind: PermKind, tool_name: &str, read: Option<Option<&str>>, aynx: Option<&str>, sent: &[String], allowed: &[String], repo: &str) -> Rule {
    match kind {
        PermKind::Command | PermKind::FileChange => Rule::Deny,
        PermKind::Tool => match read {
            Some(Some(path)) if inside(repo, path) => Rule::Allow,
            Some(_) => Rule::Card,
            None => Rule::Deny,
        },
        PermKind::McpTool => {
            let Some(rest) = tool_name.strip_prefix("mcp__") else { return Rule::Deny };
            // 실린 이름 중 가장 긴 머리 — 그 서버가 Aynx 서버(난수 꼬리 이름)일 때만 본다
            let hit = sent.iter().filter(|s| rest.strip_prefix(s.as_str()).is_some_and(|t| t.starts_with("__"))).max_by_key(|s| s.len());
            match (hit, aynx) {
                (Some(s), Some(a)) if s == a => {
                    let tool = &rest[s.len() + 2..];
                    if allowed.iter().any(|t| t == tool) {
                        Rule::Allow
                    } else if card_allowed(kind, tool_name, a) {
                        Rule::Card
                    } else {
                        Rule::Deny
                    }
                }
                _ => Rule::Deny,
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

pub(crate) struct AgyProducer {
    inner: Agy,
    allowed: Vec<String>,
    repo: String,
    /// 정책으로 거절 · 허용한 요청 — 사람의 결정 op 가 받지 못한다.
    answered: BTreeSet<String>,
}

impl AgyProducer {
    /// `allowed` = 미리 허용 Aynx 도구 이름(서버 접두 없이) · `repo` = 앨범 저장소(서버가 다시 읽은 값).
    pub(crate) fn new(inner: Agy, allowed: Vec<String>, repo: &str) -> AgyProducer {
        AgyProducer { inner, allowed, repo: repo.to_string(), answered: BTreeSet::new() }
    }

    fn filter(&mut self, step: Step) -> Step {
        let mut out = Step { evs: Vec::new(), stdin: step.stdin };
        for ev in step.evs {
            let Ev::Permission { request_id, kind, tool_name, .. } = &ev else {
                out.evs.push(ev);
                continue;
            };
            let read = self.inner.is_read_perm(request_id).then(|| self.inner.read_path(request_id));
            let (aynx, sent) = self.inner.sent_servers();
            let decision = match rule(*kind, tool_name, read, aynx, sent, &self.allowed, &self.repo) {
                Rule::Card => {
                    out.evs.push(ev);
                    continue;
                }
                Rule::Allow => Decision::Allow,
                Rule::Deny => Decision::Deny,
            };
            let Ok(d) = self.inner.encode_decision(request_id, decision, None) else {
                // 답을 지을 수 없으면(선택지 없음) 카드로 남기지 않는다 — 끊기가 닫는다
                out.evs.push(Ev::Notice { code: NOTICE, detail: Some(kind_word(*kind).to_string()) });
                continue;
            };
            out.stdin.extend(d.stdin);
            self.answered.insert(request_id.clone());
            // 허용은 사건을 내지 않는다 — 프로듀서 화면은 `permissionAuto` 를 카드로 접어 "CLI 가 끝나 닫힘" 으로 그렸다(Claude 프로듀서의 미리 허용과 같다 · 도구 줄은 남는다)
            if decision == Decision::Deny {
                out.evs.push(Ev::Notice { code: NOTICE, detail: Some(kind_word(*kind).to_string()) });
            }
        }
        out
    }
}

impl Adapter for AgyProducer {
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
        if self.answered.contains(request_id) {
            return Err("unknown-request");
        }
        self.inner.encode_decision(request_id, decision, message)
    }

    fn close_pending(&mut self) -> Vec<Ev> {
        self.answered.clear();
        self.inner.close_pending()
    }

    fn dropped(&self) -> Dropped {
        self.inner.dropped()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const REPO: &str = "C:/Work/Repo";

    #[test]
    fn agy_producer_inside_repo() {
        assert!(inside(REPO, "C:/Work/Repo"));
        assert!(inside(REPO, "c:\\work\\repo\\src\\a.rs"));
        assert!(!inside(REPO, "C:/Work/Repo2/a.rs"));
        assert!(!inside(REPO, "C:/Work/Repo/../x.txt"));
        assert!(!inside(REPO, "src/a.rs"), "상대 경로는 밖");
        assert!(!inside(REPO, "C:/Users/me/.gemini/oauth_creds.json"));
        assert!(!inside("", "C:/x"));
    }

    #[test]
    fn agy_producer_rules() {
        let aynx = "aynx-sessions-0123456789ab";
        let sent = vec![aynx.to_string(), "user-mcp".to_string()];
        let allowed: Vec<String> = crate::orchestration::preallowed_tools().map(str::to_string).collect();
        let r = |k: PermKind, t: &str, read: Option<Option<&str>>| rule(k, t, read, Some(aynx), &sent, &allowed, REPO);
        assert_eq!(r(PermKind::McpTool, &format!("mcp__{aynx}__get_run"), None), Rule::Allow);
        for tool in ["post_board", "read_board"] {
            assert_eq!(r(PermKind::McpTool, &format!("mcp__{aynx}__{tool}"), None), Rule::Allow);
            assert_eq!(r(PermKind::McpTool, &format!("mcp__user-mcp__{tool}"), None), Rule::Deny);
        }
        assert_eq!(r(PermKind::McpTool, &format!("mcp__{aynx}__db_query"), None), Rule::Card, "DB 는 카드");
        assert_eq!(r(PermKind::McpTool, &format!("mcp__{aynx}__create_execution_plan"), None), Rule::Deny);
        assert_eq!(r(PermKind::McpTool, "mcp__user-mcp__anything", None), Rule::Deny, "사용자 MCP 는 거절");
        assert_eq!(r(PermKind::McpTool, "mcp__aynx-sessions__get_run", None), Rule::Deny, "꼬리 없는 사칭 이름");
        assert_eq!(r(PermKind::McpTool, "mcp__unknown__get_run", None), Rule::Deny);
        assert_eq!(r(PermKind::Command, "agyCommand", None), Rule::Deny);
        assert_eq!(r(PermKind::FileChange, "write_file", None), Rule::Deny);
        assert_eq!(r(PermKind::Tool, "run_workflow", None), Rule::Deny);
        assert_eq!(r(PermKind::Tool, "manage_task", None), Rule::Deny);
        assert_eq!(r(PermKind::Tool, "read_file", Some(Some("C:/Work/Repo/src/a.rs"))), Rule::Allow);
        assert_eq!(r(PermKind::Tool, "read_file", Some(Some("C:/Users/me/secret.txt"))), Rule::Card);
        assert_eq!(r(PermKind::Tool, "grep_search", Some(None)), Rule::Card, "경로를 모르면 카드");
        // Aynx 서버를 싣지 못했으면 MCP 는 모두 거절
        assert_eq!(rule(PermKind::McpTool, &format!("mcp__{aynx}__get_run"), None, None, &sent, &allowed, REPO), Rule::Deny);
    }

    fn opts() -> super::super::agy::TileOpts<'static> {
        super::super::agy::TileOpts {
            exe: "agy.exe",
            mode: super::super::event::Mode::Fork { from: "11111111-2222-4333-8444-555555555555" },
            cwd: "C:/data/producer/.run/pc-x.agy",
            model: "",
            first_model: None,
            first_effort: None,
            effort: None,
            perm_mode: Some("default"),
            client_version: "0",
            mcp: Some(super::super::agy::AynxMcp { name: "aynx-sessions-0123456789ab", url: "http://127.0.0.1:1/mcp", token: "TOKEN-SECRET" }),
            external: &[],
        }
    }

    fn init(caps: serde_json::Value, version: &str) -> String {
        json!({"jsonrpc": "2.0", "id": 1, "result": {"protocolVersion": 1, "agentInfo": {"name": "Antigravity ACP Server", "version": version}, "agentCapabilities": caps}})
            .to_string()
    }

    fn caps() -> serde_json::Value {
        json!({"loadSession": true, "sessionCapabilities": {"resume": {}, "fork": {}}, "mcpCapabilities": {"http": true},
            "_meta": {"antigravity": {"systemPrompt": {"append": true}}}})
    }

    fn session_answer() -> String {
        json!({"jsonrpc": "2.0", "id": 2, "result": {"sessionId": "22222222-2222-4333-8444-555555555555", "modes": {"currentModeId": "default"},
            "configOptions": [{"id": "mode", "currentValue": "default"}]}})
        .to_string()
    }

    fn commands(names: &[&str]) -> String {
        let list: Vec<_> = names.iter().map(|n| json!({"name": n, "description": ""})).collect();
        json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "s", "update": {"sessionUpdate": "available_commands_update", "availableCommands": list}}})
            .to_string()
    }

    fn exited(step: &Step, code: &str) -> bool {
        step.evs.iter().any(|e| matches!(e, Ev::Notice { code: c, .. } if *c == code)) && step.evs.iter().any(|e| matches!(e, Ev::Exited { .. }))
    }

    /// 프로듀서 세션 열기 — `session/fork{sessionId: 출발 대화, cwd: P, mcpServers: [Aynx], _meta.append}` · 명령 목록을 받기 전에는 준비를 내지 않는다 ·
    /// 앱 에이전트의 목록이면 준비 · 기본 에이전트의 목록이면 끊는다(준비 뒤에 와도).
    #[test]
    fn agy_producer_fork_and_agent_gate() {
        let mut a = AgyProducer::new(Agy::producer(&opts(), "PRODUCER-RULES".into()), vec!["get_run".into()], REPO);
        let hs = a.handshake();
        assert!(hs[0].contains("\"initialize\"") && !hs[0].contains("elicitation"));
        let s = a.on_line(&init(caps(), "1.5.30"));
        assert_eq!(s.stdin.len(), 1);
        let v: serde_json::Value = serde_json::from_str(&s.stdin[0]).unwrap();
        assert_eq!(v["method"], "session/fork");
        assert_eq!(v["params"]["sessionId"], "11111111-2222-4333-8444-555555555555");
        assert_eq!(v["params"]["cwd"], "C:/data/producer/.run/pc-x.agy");
        assert_eq!(v["params"]["_meta"]["antigravity"]["systemPrompt"]["append"], "PRODUCER-RULES");
        let servers = v["params"]["mcpServers"].as_array().unwrap();
        assert_eq!(servers.len(), 1);
        assert_eq!(servers[0]["name"], "aynx-sessions-0123456789ab");
        assert!(!s.evs.iter().any(|e| matches!(e, Ev::Notice { .. })), "{:?}", s.evs);
        // 세션 답 — 모드는 이미 default 라 고르기 없음 · 명령 목록 전이라 준비 없음
        let s = a.on_line(&session_answer());
        assert!(s.evs.is_empty() && s.stdin.is_empty(), "{:?}", s.evs);
        let s = a.on_line(&commands(&["plan", "learn"]));
        assert!(s.evs.iter().any(|e| matches!(e, Ev::Ready { conversation_id: Some(c), .. } if c == "22222222-2222-4333-8444-555555555555")), "{:?}", s.evs);
        // 준비 뒤 기본 에이전트 목록 — 끊는다
        let s = a.on_line(&commands(&["plan", "learn", "swarm", "run-workflow"]));
        assert!(exited(&s, crate::side_chat::agy::AGENT_NOT_APPLIED), "{:?}", s.evs);

        // 처음부터 기본 에이전트 목록 — 준비 없이 끊는다
        let mut b = AgyProducer::new(Agy::producer(&opts(), "x".into()), vec![], REPO);
        b.handshake();
        b.on_line(&init(caps(), "1.5.30"));
        b.on_line(&session_answer());
        let s = b.on_line(&commands(&["goal", "compact", "plan", "learn", "swarm"]));
        assert!(exited(&s, crate::side_chat::agy::AGENT_NOT_APPLIED), "{:?}", s.evs);
        assert!(!s.evs.iter().any(|e| matches!(e, Ev::Ready { .. })));
    }

    /// 능력 · 판이 모자라면 세션을 열기 전에 끊는다 — 지침 `_meta` · HTTP MCP · fork · 확인한 판.
    #[test]
    fn agy_producer_refuses_missing_capabilities() {
        use crate::side_chat::agy::{FORK_UNSUPPORTED, PRODUCER_UNSUPPORTED, UNTESTED_VERSION};
        let cases = [
            (json!({"sessionCapabilities": {"fork": {}}, "mcpCapabilities": {"http": true}}), "1.5.30", PRODUCER_UNSUPPORTED),
            (json!({"sessionCapabilities": {"fork": {}}, "_meta": {"antigravity": {"systemPrompt": {"append": true}}}}), "1.5.30", PRODUCER_UNSUPPORTED),
            (json!({"sessionCapabilities": {}, "mcpCapabilities": {"http": true}, "_meta": {"antigravity": {"systemPrompt": {"append": true}}}}), "1.5.30", FORK_UNSUPPORTED),
            (caps(), "1.6.0", UNTESTED_VERSION),
        ];
        for (c, ver, code) in cases {
            let mut a = AgyProducer::new(Agy::producer(&opts(), "x".into()), vec![], REPO);
            a.handshake();
            let s = a.on_line(&init(c, ver));
            assert!(s.stdin.is_empty(), "세션 줄 없음: {code}");
            assert!(exited(&s, code), "{code}: {:?}", s.evs);
        }
    }

    /// 권한 요청 — Aynx 미리 허용 도구는 카드 없이 허용 · 사용자 MCP · 명령 · run_workflow 는 카드 없이 거절(사람 결정 op 도 못 받음) ·
    /// 저장소 안 읽기는 허용 · 밖은 카드.
    #[test]
    fn agy_producer_answers_without_cards() {
        let mut a = AgyProducer::new(Agy::producer(&opts(), "x".into()), vec!["get_run".into()], REPO);
        a.handshake();
        a.on_line(&init(caps(), "1.5.30"));
        a.on_line(&session_answer());
        a.on_line(&commands(&["plan", "learn"]));
        let ask = |id: &str, name: &str, kind: &str, raw: serde_json::Value| {
            json!({"jsonrpc": "2.0", "id": id, "method": "session/request_permission", "params": {"sessionId": "s", "toolCall": {"toolCallId": format!("t-{id}"), "name": name, "kind": kind, "title": name, "rawInput": raw},
                "options": [{"kind": "allow_once", "optionId": "allow"}, {"kind": "reject_once", "optionId": "deny"}]}})
            .to_string()
        };
        let chosen = |s: &Step| -> String {
            let v: serde_json::Value = serde_json::from_str(&s.stdin[0]).unwrap();
            v["result"]["outcome"]["optionId"].as_str().unwrap().to_string()
        };
        let s = a.on_line(&ask("p1", "call_mcp_tool", "execute", json!({"ServerName": "aynx-sessions-0123456789ab", "ToolName": "get_run", "Arguments": {}})));
        assert_eq!(chosen(&s), "allow");
        assert!(s.evs.is_empty(), "카드 없이 답한 허용은 화면에 사건을 내지 않는다: {:?}", s.evs);
        let s = a.on_line(&ask("p2", "call_mcp_tool", "execute", json!({"ServerName": "user-mcp", "ToolName": "x", "Arguments": {}})));
        assert_eq!(chosen(&s), "deny");
        assert_eq!(a.encode_decision("p2", Decision::Allow, None).err(), Some("unknown-request"), "거절한 요청은 사람이 허용할 수 없다");
        let s = a.on_line(&ask("p3", "run_command", "execute", json!({"CommandLine": "echo hi"})));
        assert_eq!(chosen(&s), "deny");
        let s = a.on_line(&ask("p4", "run_workflow", "other", json!({"Script": "print(1)"})));
        assert_eq!(chosen(&s), "deny");
        let s = a.on_line(&ask("p5", "read_file", "read", json!({"Path": "C:/Work/Repo/README.md"})));
        assert_eq!(chosen(&s), "allow");
        let s = a.on_line(&ask("p6", "read_file", "read", json!({"Path": "C:/Users/me/.ssh/id_ed25519"})));
        assert!(s.stdin.is_empty() && matches!(&s.evs[..], [Ev::Permission { .. }]), "저장소 밖 읽기는 카드: {:?}", s.evs);
        assert!(a.encode_decision("p6", Decision::Deny, None).is_ok());
    }
}
