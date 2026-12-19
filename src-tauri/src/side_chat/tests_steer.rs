//! 채팅 타일 어댑터의 턴 중 사람 글(끼워 넣기) — 픽스처는 2026-11-30 실측(Claude Code 2.1.332 `--replay-user-messages` · codex-cli 0.172.0
//! `turn/steer`)에서 필요한 줄만 골라 id · 글을 무해한 값으로 바꾼 것이다. `{"fixture":…}` 줄은 그 자리에서 사람이 한 일의 표지이고,
//! `"UUID_n"` 은 어댑터가 n 번째 사람 줄에 실은 `uuid` · `"TS1"` 따위는 그 요청의 id 자리다.

use serde_json::{json, Value};

use super::claude::{self, Claude};
use super::codex::{self, Codex};
use super::event::*;
use super::Adapter;

const S1: &str = "11111111-2222-4333-8444-000000000001";
const M: &str = "01a00000-0000-7000-8000-0000000000e0";

fn lines(src: &str) -> Vec<String> {
    src.lines().filter(|l| !l.trim().is_empty()).map(str::to_string).collect()
}

/// 표지 줄 전까지 먹인다(표지 줄은 건너뛴다) — 자리 글자는 `subs` 로 갈음한다.
fn feed<A: Adapter>(a: &mut A, ls: &[String], at: &mut usize, subs: &[(String, String)]) -> Vec<Ev> {
    let mut evs = Vec::new();
    while *at < ls.len() {
        let mut line = ls[*at].clone();
        *at += 1;
        if line.starts_with("{\"fixture\"") {
            break;
        }
        for (k, v) in subs {
            line = line.replace(k, v);
        }
        evs.extend(a.on_line(&line).evs);
    }
    evs
}

fn j(line: &str) -> Value {
    serde_json::from_str(line).unwrap()
}

fn accepted(evs: &[Ev]) -> Vec<String> {
    evs.iter().filter_map(|e| if let Ev::UserAccepted { client_id, .. } = e { client_id.clone() } else { None }).collect()
}

fn bounced(evs: &[Ev]) -> Vec<String> {
    evs.iter().filter_map(|e| if let Ev::UserBounced { client_id } = e { Some(client_id.clone()) } else { None }).collect()
}

fn count(evs: &[Ev], f: impl Fn(&Ev) -> bool) -> usize {
    evs.iter().filter(|e| f(e)).count()
}

fn claude_tile() -> Claude {
    let o = claude::TileOpts {
        exe: "C:/bin/claude.exe",
        mode: Mode::Fresh,
        session_id: S1,
        resume_at: None,
        model: "",
        first_model: None,
        effort: None,
        mcp_config_file: "C:/d/chat-tile/.run/ct-a-1/mcp.json",
        perm_mode: None,
        cwd: "C:/src/proj",
        checkpoints: true,
        add_dir: None,
        compact_at: None,
    };
    let mut a = Claude::tile(&o);
    a.handshake();
    let init = json!({"type": "control_response", "response": {"subtype": "success", "request_id": "r1",
        "response": {"models": [{"value": "default", "resolvedModel": "claude-haiku-5-5"}], "claude_code_version": "2.1.332"}}});
    a.on_line(&init.to_string());
    a
}

/// 사람 줄 하나를 보내고 그 줄의 `uuid` 를 돌려준다.
fn claude_send(a: &mut Claude, text: &str, client: &str) -> String {
    let step = a.encode_user(text, &[], Some(client)).unwrap();
    assert_eq!(step.stdin.len(), 1);
    let v = j(&step.stdin[0]);
    assert_eq!((v["type"].as_str(), v["message"]["content"].as_str()), (Some("user"), Some(text)), "사람 글 그대로");
    let u = v["uuid"].as_str().expect("채팅 타일 사람 줄에는 uuid").to_string();
    assert!(uuid_ok(&u) && u.as_bytes()[14] == b'4', "무작위 v4: {u}");
    u
}

/// 턴 중 보낸 두 글 — 그 `uuid` 의 재생 줄로만 읽힌다(도구 결과 · 끊김 표시 · 다른 재생 줄은 아니다). 끊으면 CLI 가 남은 글로 스스로 연 턴에서
/// 재생이 `init` 보다 먼저 와도 턴은 하나만 선다 · 보낸 순서 그대로 · 장부 줄(`command_lifecycle`)은 세지 않는다.
#[test]
fn claude_tile_steer_reads_by_replay_uuid() {
    let mut a = claude_tile();
    assert_eq!(a.steer(), Steer::Idle);
    let ls = lines(include_str!("fixtures/claude-2.1.332-steer.jsonl"));
    let mut at = 0;
    let u1 = claude_send(&mut a, "Run ping once, then read a.txt and summarize it.", "c1");
    assert_eq!(a.steer(), Steer::Join, "보낸 글이 아직 턴을 열지 않았다");
    let mut subs = vec![("\"UUID_1\"".to_string(), format!("\"{u1}\""))];
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert!(matches!(&evs[..2], [Ev::TurnStarted { .. }, Ev::UserAccepted { client_id: Some(c), .. }] if c == "c1"), "턴을 여는 글은 init 에서: {evs:?}");
    assert_eq!(accepted(&evs), ["c1"], "그 글의 재생은 짝이 없다");
    assert_eq!(a.steer(), Steer::Join);
    // ── 턴 중 두 글 ──
    let u2 = claude_send(&mut a, "Second: start the answer with 'second received'.", "c2");
    let u3 = claude_send(&mut a, "Third: put 'third received' on the second line.", "c3");
    assert_ne!(u2, u3);
    subs.push(("UUID_2".into(), u2.clone()));
    subs.push(("UUID_3".into(), u3.clone()));
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert!(accepted(&evs).is_empty(), "장부 줄은 읽힘이 아니다: {evs:?}");
    // ── 끊기 ──
    let int = a.encode_interrupt().unwrap();
    let rid = j(&int.stdin[0])["request_id"].as_str().unwrap().to_string();
    subs.push(("INT_RID".into(), rid));
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert_eq!(count(&evs, |e| matches!(e, Ev::TurnEnded { outcome: Outcome::Interrupted, .. })), 1);
    assert_eq!(count(&evs, |e| matches!(e, Ev::TurnStarted { .. })), 1, "남은 글로 CLI 가 연 턴 하나");
    assert_eq!(accepted(&evs), ["c2", "c3"], "보낸 순서");
    let ended = evs.iter().position(|e| matches!(e, Ev::TurnEnded { .. })).unwrap();
    let started = evs.iter().position(|e| matches!(e, Ev::TurnStarted { .. })).unwrap();
    let c2 = evs.iter().position(|e| matches!(e, Ev::UserAccepted { client_id: Some(c), .. } if c == "c2")).unwrap();
    assert!(ended < started && started < c2, "재생이 init 보다 먼저여도 턴 끝 → 턴 시작 → 읽힘: {evs:?}");
    assert!(!evs.iter().any(|e| matches!(e, Ev::TaskTurn { .. })), "사람 글이 연 턴이다");
    assert_eq!(count(&evs, |e| matches!(e, Ev::TurnEnded { outcome: Outcome::Ok, .. })), 1);
    assert_eq!(a.steer(), Steer::Idle);
    assert_eq!(a.dropped(), Dropped::default(), "장부 줄 · 짝 없는 재생은 세지 않는다");
}

/// 압축 op 중에는 쥔다(`Hold`) — 압축의 재생 줄(`<local-command-stdout>` · CLI 가 지은 uuid 의 `/compact`)은 사람 말이 아니다.
/// 압축 턴이 끝나면 쉬고, 그때 넘긴 글은 새 턴을 연다.
#[test]
fn claude_tile_steer_holds_while_compacting() {
    let mut a = claude_tile();
    let ls = lines(include_str!("fixtures/claude-2.1.332-steer-compact.jsonl"));
    let mut at = 0;
    let u1 = claude_send(&mut a, "Say only hi.", "c1");
    let mut subs = vec![("UUID_1".to_string(), u1)];
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert_eq!(accepted(&evs), ["c1"]);
    assert_eq!(a.steer(), Steer::Idle);
    let step = a.encode_compact(None).unwrap();
    assert!(j(&step.stdin[0]).get("uuid").is_none(), "압축 op 의 줄은 사람 글이 아니다");
    assert_eq!(a.steer(), Steer::Hold, "보낸 압축이 아직 턴을 열지 않았다");
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert!(evs.iter().any(|e| matches!(e, Ev::Compaction { phase: CompactPhase::Started, .. })));
    assert_eq!(a.steer(), Steer::Hold, "압축 중");
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert!(accepted(&evs).is_empty(), "압축의 재생 줄은 짝이 없다: {evs:?}");
    assert_eq!(count(&evs, |e| matches!(e, Ev::TurnEnded { .. })), 1);
    assert_eq!(a.steer(), Steer::Idle);
    let u2 = claude_send(&mut a, "After the compaction, answer only 'after compact'.", "c2");
    subs.push(("UUID_2".into(), u2));
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert_eq!(accepted(&evs), ["c2"]);
    assert_eq!(count(&evs, |e| matches!(e, Ev::TurnStarted { .. })), 1);
    assert_eq!(a.steer(), Steer::Idle);
    assert_eq!(at, ls.len());
}

/// 그림이 든 글도 턴 중에 같은 줄 꼴(그림 블록 먼저 · 글 뒤 · `uuid`)로 가고, 재생 줄은 그림 블록을 품은 채 그 `uuid` 로 돌아온다(실측).
/// 권한 카드가 떠 있어도 끼운다(카드 답이 아니다 — 카드는 그대로).
#[test]
fn claude_tile_steer_carries_images_and_waits_behind_cards() {
    let mut a = claude_tile();
    let u1 = claude_send(&mut a, "go", "c1");
    a.on_line(&json!({"type": "system", "subtype": "init", "session_id": S1, "model": "claude-haiku-5-5", "permissionMode": "default"}).to_string());
    let card = json!({"type": "control_request", "request_id": "perm-1", "request": {"subtype": "can_use_tool", "tool_name": "Bash",
        "input": {"command": "del x.tmp"}, "permission_suggestions": [], "tool_use_id": "toolu_x"}});
    assert!(a.on_line(&card.to_string()).evs.iter().any(|e| matches!(e, Ev::Permission { .. })));
    assert_eq!(a.steer(), Steer::Join, "카드 대기 중에도 끼운다");
    let img = UserImage { path: "C:/d/attachments/red.png".into(), media_type: "image/png", data: Some("iVBORw0KGgo=".into()) };
    let step = a.encode_user("what color?", std::slice::from_ref(&img), Some("c2")).unwrap();
    let v = j(&step.stdin[0]);
    let u2 = v["uuid"].as_str().unwrap().to_string();
    assert_eq!(v["message"]["content"][0]["type"], "image");
    assert_eq!(v["message"]["content"][1]["text"], "what color?");
    assert_ne!(u1, u2);
    let replay = json!({"type": "user", "message": {"role": "user", "content": v["message"]["content"].clone()}, "session_id": S1,
        "parent_tool_use_id": null, "uuid": u2, "isReplay": true});
    let evs = a.on_line(&replay.to_string()).evs;
    assert_eq!(accepted(&evs), ["c2"]);
    assert!(!evs.iter().any(|e| matches!(e, Ev::TurnStarted { .. } | Ev::ToolFinished { .. })), "같은 턴 · 재생은 도구 결과가 아니다");
    // 모르는 uuid 의 재생 · 사이드 채팅 꼴(uuid 없음)은 읽힘이 아니다
    let stranger = json!({"type": "user", "message": {"role": "user", "content": "x"}, "uuid": "c0000000-0000-4000-8000-0000000000ff", "isReplay": true});
    assert!(a.on_line(&stranger.to_string()).evs.is_empty());
}

/// 사이드 채팅 Claude 는 그대로 — 사람 줄에 `uuid` 가 없고 인자에 재생이 없다.
#[test]
fn claude_side_chat_has_no_replay() {
    let o = claude::Opts {
        exe: "C:/bin/claude.exe",
        mode: Mode::Fresh,
        session_id: S1,
        model: "",
        effort: None,
        settings_file: "C:/d/s.json",
        mcp_config_file: "C:/d/m.json",
        append_file: None,
        mcp_allowed: &[],
    };
    assert!(!claude::argv(&o).unwrap().iter().any(|x| x == "--replay-user-messages"));
    let mut a = Claude::new(&o);
    a.handshake();
    a.on_line(&json!({"type": "control_response", "response": {"subtype": "success", "request_id": "r1", "response": {}}}).to_string());
    let step = a.encode_user("hi", &[], Some("c1")).unwrap();
    assert!(j(&step.stdin[0]).get("uuid").is_none());
}

fn codex_tile() -> Codex {
    let mut a = Codex::tile(&codex::TileOpts {
        exe: "C:/bin/codex.exe",
        mode: Mode::Fresh,
        cwd: "C:/src/proj",
        model: "",
        first_model: None,
        first_effort: None,
        effort: None,
        client_version: "0.1.0",
        mcp: None,
        external: &[],
        perm_mode: None,
        fork_through: None,
        auto_compact_tokens: None,
    });
    a.handshake();
    for l in [
        json!({"id": 1, "result": {"userAgent": "fake"}}),
        json!({"id": 2, "result": {"data": [{"id": "gpt-x", "hidden": false, "supportedReasoningEfforts": [{"reasoningEffort": "high"}]}]}}),
        json!({"id": 3, "result": {"data": []}}),
        json!({"id": 4, "result": {"thread": {"id": M, "cliVersion": "0.172.0"}, "model": "gpt-x", "reasoningEffort": "high"}}),
    ] {
        a.on_line(&l.to_string());
    }
    a
}

fn codex_send(a: &mut Codex, text: &str, client: &str) -> Value {
    let step = a.encode_user(text, &[], Some(client)).unwrap();
    assert_eq!(step.stdin.len(), 1);
    j(&step.stdin[0])
}

/// 도는 일반 턴에는 `turn/steer{expectedTurnId}` — 적히면(`item/started userMessage{clientId}`) 읽힘이고 턴 여는 자리를 쓰지 않는다.
/// 답보다 턴 끝이 먼저 오면 그 답(턴 없음)이 튕김 하나 · 받아 줄 세운 뒤 끊기에 적히지 않은 글은 턴 끝 뒤 튕김 하나 · CLI 가 연 압축 턴은
/// 거절(`activeTurnNotSteerable`) 뒤 그 턴이 끝날 때까지 쥔다. 어느 경우든 같은 글이 두 번 튕기지 않는다.
#[test]
fn codex_tile_steer_and_bounces() {
    let mut a = codex_tile();
    let ls = lines(include_str!("fixtures/codex-0.172.0-steer.jsonl"));
    let mut at = 0;
    assert_eq!(a.steer(), Steer::Idle);
    let s1 = codex_send(&mut a, "Run ping once, then read a.txt.", "c1");
    assert_eq!(s1["method"], "turn/start");
    let mut subs = vec![("\"TS1\"".to_string(), s1["id"].to_string())];
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert_eq!(accepted(&evs), ["c1"]);
    assert_eq!(a.steer(), Steer::Join);
    // ── 끼우기 ──
    let s2 = codex_send(&mut a, "Also start your answer with 'second received'.", "c2");
    assert_eq!(s2["method"], "turn/steer");
    let p = &s2["params"];
    assert_eq!((p["threadId"].as_str(), p["expectedTurnId"].as_str(), p["clientUserMessageId"].as_str()), (Some(M), Some("01a00000-0000-7000-8000-0000000000f1"), Some("c2")));
    assert_eq!(p["input"][0]["text"], "Also start your answer with 'second received'.");
    for no in ["model", "effort", "approvalPolicy", "sandboxPolicy", "collaborationMode", "serviceTierForTurn"] {
        assert!(p.get(no).is_none(), "끼워 넣기에는 {no} 가 없다");
    }
    subs.push(("\"ST1\"".into(), s2["id"].to_string()));
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert_eq!(accepted(&evs), ["c2"], "적힌 끼워 넣기");
    assert!(bounced(&evs).is_empty());
    // ── 답보다 턴 끝이 먼저(턴 없음) ──
    let s3 = codex_send(&mut a, "late", "c3");
    assert_eq!(s3["method"], "turn/steer");
    subs.push(("\"ST2\"".into(), s3["id"].to_string()));
    let evs = feed(&mut a, &ls, &mut at, &subs);
    let end = evs.iter().position(|e| matches!(e, Ev::TurnEnded { .. })).unwrap();
    assert_eq!(bounced(&evs), ["c3"], "튕김 하나 — 턴 끝이 아니라 그 답이 알린다");
    assert!(evs.iter().position(|e| matches!(e, Ev::UserBounced { .. })).unwrap() > end);
    assert_eq!(a.steer(), Steer::Idle);
    // ── 새 턴 · 끼우고 끊기(적히지 않음) ──
    let s4 = codex_send(&mut a, "Run ping once.", "c4");
    assert_eq!(s4["method"], "turn/start", "쉬는 때는 새 턴");
    subs.push(("\"TS2\"".into(), s4["id"].to_string()));
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert_eq!(accepted(&evs), ["c4"]);
    let s5 = codex_send(&mut a, "stop and say hi", "c5");
    assert_eq!(s5["method"], "turn/steer");
    let int = a.encode_interrupt().unwrap();
    subs.push(("\"ST3\"".into(), s5["id"].to_string()));
    subs.push(("\"INT\"".into(), j(&int.stdin[0])["id"].to_string()));
    let evs = feed(&mut a, &ls, &mut at, &subs);
    let end = evs.iter().position(|e| matches!(e, Ev::TurnEnded { outcome: Outcome::Interrupted, .. })).unwrap();
    assert_eq!(bounced(&evs), ["c5"], "받아 줄 세웠는데 적히지 않았다");
    assert!(evs.iter().position(|e| matches!(e, Ev::UserBounced { .. })).unwrap() > end, "턴 끝 뒤에");
    assert!(accepted(&evs).is_empty());
    // ── CLI 가 연 압축 턴 ──
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert_eq!(count(&evs, |e| matches!(e, Ev::TurnStarted { .. })), 1);
    assert_eq!(a.steer(), Steer::Join, "어떤 턴인지 아직 모른다");
    let s6 = codex_send(&mut a, "x", "c6");
    assert_eq!(s6["method"], "turn/steer");
    subs.push(("\"ST4\"".into(), s6["id"].to_string()));
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert_eq!(bounced(&evs), ["c6"]);
    assert_eq!(a.steer(), Steer::Hold, "끼울 수 없는 턴 — 그 턴이 끝날 때까지 쥔다");
    assert_eq!(a.encode_user("y", &[], Some("c7")), Err("turn-held"));
    let evs = feed(&mut a, &ls, &mut at, &subs);
    assert!(bounced(&evs).is_empty(), "같은 글이 두 번 튕기지 않는다");
    assert_eq!(a.steer(), Steer::Idle);
    assert_eq!(at, ls.len());
}

/// 사람이 부른 검토 · 압축 중에는 쥔다 — 줄을 짓지 않는다(턴 중 `turn/start` 도 그 턴에서는 거절이다 · 실측). 턴 id 를 아직 모르면 `turn/start`
/// (CLI 에는 "새 턴 또는 도는 턴에 끼우기").
#[test]
fn codex_tile_holds_for_review_and_compact() {
    let mut a = codex_tile();
    a.encode_review(&ReviewTarget::UncommittedChanges).unwrap();
    assert_eq!(a.steer(), Steer::Hold);
    assert_eq!(a.encode_user("x", &[], Some("c1")), Err("turn-held"));
    let mut b = codex_tile();
    let s1 = codex_send(&mut b, "hi", "c1");
    assert_eq!(s1["method"], "turn/start");
    assert_eq!(b.steer(), Steer::Join, "보낸 글이 아직 턴을 열지 않았다");
    let s2 = codex_send(&mut b, "and more", "c2");
    assert_eq!(s2["method"], "turn/start", "턴 id 를 모른다 — CLI 가 그 턴에 끼운다");
    let mut c = codex_tile();
    c.encode_compact(None).unwrap();
    assert_eq!(c.steer(), Steer::Hold);
    assert_eq!(c.encode_user("x", &[], Some("c1")), Err("turn-held"));
}
