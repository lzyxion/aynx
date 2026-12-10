//! 트레이의 폰 상태 수 — 세기(터미널 시효 · 서브 에이전트 · 권한 · 안 봄일 때만 완료 · 채팅 네 갈래 · 옛 서버 줄) · 안 봄 기억의 전이 · 상한.

use serde_json::{json, Value};

use super::alerts::Counts;
use super::tally::*;

const NOW: u64 = 100_000_000;

fn counts(running: u32, waiting: u32, finished: u32) -> Counts {
    Counts { running, waiting, finished }
}

fn agent(stream: &str, st: Value) -> Value {
    json!([stream, st])
}

fn signal(stream: &str, event: &str, completed: bool) -> Value {
    json!({ "stream": stream, "event": event, "completed": completed, "seq": 1 })
}

fn sig_ev() -> &'static str {
    crate::agent_signal::EVENT
}

fn unseen_streams(streams: &[&str]) -> Unseen {
    let mut u = Unseen::default();
    for s in streams {
        u.note(sig_ev(), &signal(s, "stop", true));
    }
    u
}

fn unseen_chats(chats: &[&str]) -> Unseen {
    let mut u = Unseen::default();
    for c in chats {
        u.note(crate::server::chat_tile::NOTE_EVENT, &json!({ "chat": c, "kind": "stop" }));
    }
    u
}

// ── 터미널 ──

#[test]
fn terminal_running_ttl_edge() {
    let st = |at: u64| json!([agent("s1", json!({ "state": "running", "signalRunningAt": at, "subagents": [] }))]);
    let u = Unseen::default();
    assert_eq!(count(&st(NOW - SIGNAL_TTL_MS + 1), None, &u, NOW), counts(1, 0, 0), "시효 안");
    assert_eq!(count(&st(NOW - SIGNAL_TTL_MS), None, &u, NOW), counts(0, 0, 0), "시효 끝");
    assert_eq!(count(&st(NOW + 5), None, &u, NOW), counts(1, 0, 0), "시계가 앞서도 실행 중");
    let none = json!([agent("s1", json!({ "state": "running", "signalRunningAt": null, "subagents": [] }))]);
    assert_eq!(count(&none, None, &u, NOW), counts(0, 0, 0), "시각 없음");
}

#[test]
fn terminal_subagents_extend_live() {
    let old = NOW - SIGNAL_TTL_MS - 1;
    let fresh = NOW - 1_000;
    let with = |subs: Value, sub_at: u64| {
        json!([agent("s1", json!({ "state": "running", "signalRunningAt": old, "signalStopAt": old, "signalSubagentAt": sub_at, "subagents": subs }))])
    };
    let u = Unseen::default();
    assert_eq!(count(&with(json!(["a1"]), fresh), None, &u, NOW), counts(1, 0, 0), "서브 에이전트가 살아 있으면 그 신호까지");
    assert_eq!(count(&with(json!([]), fresh), None, &u, NOW), counts(0, 0, 0), "서브 에이전트가 없으면 실행 신호만");
    let stop_fresh = json!([agent("s1", json!({ "state": "running", "signalRunningAt": old, "signalStopAt": fresh, "subagents": ["a1"] }))]);
    assert_eq!(count(&stop_fresh, None, &u, NOW), counts(1, 0, 0), "끝 신호도 live 에 든다");
}

#[test]
fn terminal_permission_and_finished() {
    let rows = json!([
        agent("p", json!({ "state": "permission", "signalPermissionAt": 1 })),
        agent("f-seen", json!({ "state": "finished" })),
        agent("f-unseen", json!({ "state": "finished" })),
        agent("idle", json!({ "state": null })),
    ]);
    let u = unseen_streams(&["f-unseen", "not-in-table"]);
    assert_eq!(count(&rows, None, &u, NOW), counts(0, 1, 1), "권한은 시효 없음 · 완료는 안 봄만 · 표에 없는 스트림은 세지 않는다");
    let p = unseen_streams(&["p"]);
    assert_eq!(count(&rows, None, &p, NOW), counts(0, 1, 0), "한 타일은 한 칸");
    assert_eq!(count(&json!(null), None, &u, NOW), counts(0, 0, 0), "모양이 틀린 답");
}

// ── 채팅 타일 ──

#[test]
fn chat_four_ways() {
    let rows = json!([
        { "chat": "c-perm", "status": "running", "pending": 2, "bgAgents": 1 },
        { "chat": "c-run", "status": "running", "pending": 0, "bgAgents": 0 },
        { "chat": "c-start", "status": "starting", "pending": 0, "bgAgents": 0 },
        { "chat": "c-bg", "status": "ready", "pending": 0, "bgAgents": 1 },
        { "chat": "c-done", "status": "ready", "pending": 0, "bgAgents": 0 },
        { "chat": "c-seen", "status": "stopped", "pending": 0, "bgAgents": 0 },
    ]);
    let u = unseen_chats(&["c-done", "c-perm", "c-run"]);
    assert_eq!(count(&json!([]), Some(&rows), &u, NOW), counts(3, 1, 1));
}

#[test]
fn chat_unseen_but_gone_counts_finished() {
    let rows = json!([{ "chat": "c-live", "status": "ready", "pending": 0, "bgAgents": 0 }]);
    let u = unseen_chats(&["c-gone", "c-live"]);
    assert_eq!(count(&json!([]), Some(&rows), &u, NOW), counts(0, 0, 2), "떼어 둔 TTL 로 닫힌 채팅도");
    assert_eq!(count(&json!([]), None, &u, NOW), counts(0, 0, 0), "목록을 못 읽으면 터미널만");
}

#[test]
fn chat_old_server_rows_read_zero() {
    let rows = json!([
        { "chat": "c-a", "status": "ready" },
        { "chat": "c-b", "status": "running" },
    ]);
    let u = unseen_chats(&["c-a"]);
    assert_eq!(count(&json!([]), Some(&rows), &u, NOW), counts(1, 0, 1), "판 55 미만 — 두 칸이 없으면 0");
}

#[test]
fn terminal_and_chat_add_up() {
    let agents = json!([agent("s1", json!({ "state": "permission" }))]);
    let chats = json!([{ "chat": "c1", "status": "running", "pending": 0, "bgAgents": 0 }]);
    assert_eq!(count(&agents, Some(&chats), &Unseen::default(), NOW), counts(1, 1, 0));
}

// ── 안 봄 기억 ──

#[test]
fn unseen_transitions() {
    let mut u = Unseen::default();
    u.note(sig_ev(), &signal("s1", "stop", false));
    assert!(!u.has_stream("s1"), "완료가 아닌 끝(서브 에이전트 · 끊음)");
    u.note(sig_ev(), &signal("s1", "stop", true));
    assert!(u.has_stream("s1"));
    u.note(sig_ev(), &signal("s1", "waiting", false));
    assert!(u.has_stream("s1"), "권한 물음은 기억을 지우지 않는다");
    for ev in ["start", "tool", "tool-done", "session-end"] {
        u.note(sig_ev(), &signal("s1", "stop", true));
        u.note(sig_ev(), &signal("s1", ev, false));
        assert!(!u.has_stream("s1"), "{ev}");
    }
    u.note(sig_ev(), &signal("s1", "subagent-stop", true));
    assert!(u.has_stream("s1"), "마지막 서브 에이전트의 끝으로 선 완료");
    u.note(crate::agent_state::SEEN_EVENT, &json!({ "stream": "s1", "seq": 9 }));
    assert!(!u.has_stream("s1"), "agent-seen");

    let note = crate::server::chat_tile::NOTE_EVENT;
    for kind in ["stop", "failed"] {
        u.note(note, &json!({ "chat": "c1", "kind": kind }));
        assert!(u.has_chat("c1"), "{kind}");
        u.note(crate::server::chat_tile::SEEN_EVENT, &json!({ "chat": "c1", "epoch": 1, "seq": 3 }));
        assert!(!u.has_chat("c1"), "chat-tile-seen");
    }
    u.note(note, &json!({ "chat": "c1", "kind": "permission" }));
    assert!(!u.has_chat("c1"), "권한 알림은 완료가 아니다");

    u.note(sig_ev(), &json!({ "event": "stop", "completed": true }));
    u.note("local-exit", &json!({ "stream": "s9" }));
    assert_eq!(u.len(), (0, 0), "스트림 없는 몸 · 모르는 사건");

    u.note(sig_ev(), &signal("s2", "stop", true));
    u.note(note, &json!({ "chat": "c2", "kind": "stop" }));
    u.clear();
    assert_eq!(u.len(), (0, 0));
}

#[test]
fn unseen_cap_drops_oldest() {
    let mut u = Unseen::default();
    for i in 0..UNSEEN_MAX + 3 {
        u.note(sig_ev(), &signal(&format!("s{i}"), "stop", true));
        u.note(crate::server::chat_tile::NOTE_EVENT, &json!({ "chat": format!("c{i}"), "kind": "stop" }));
    }
    assert_eq!(u.len(), (UNSEEN_MAX, UNSEEN_MAX));
    assert!(!u.has_stream("s0") && !u.has_stream("s2") && u.has_stream("s3"));
    assert!(!u.has_chat("c2") && u.has_chat("c3") && u.has_chat(&format!("c{}", UNSEEN_MAX + 2)));

    // 다시 끝난 것은 가장 새것이 된다 — 같은 열쇠가 두 번 들지 않는다.
    u.note(sig_ev(), &signal("s3", "stop", true));
    u.note(sig_ev(), &signal("new", "stop", true));
    assert_eq!(u.len().0, UNSEEN_MAX);
    assert!(u.has_stream("s3") && !u.has_stream("s4"));
}
