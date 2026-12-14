//! 폰 알림 길 — 규칙(스위치 · 1분 넘는 턴 · 종류별 글 · 제목) · 상시 알림 수 · 이름표(다듬기 · 상한 · 창마다) · 묶음 꼴 · 모음(보관 · epoch/after · 기기마다 하나 · 폐기) · 길의 인증.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use http_body_util::BodyExt;
use hyper::header::{HeaderMap, HeaderValue};
use hyper::StatusCode;
use serde_json::json;

use super::alerts::*;
use super::auth::*;
use super::gate::DEVICE_COOKIE;
use crate::settings::MessengerPrefs;

const LONG: Duration = Duration::from_secs(3600);

fn paired(st: &mut AuthState, now: Instant) -> (String, String) {
    let (ticket, notice) = st.pair_request(now, "Aynx · Android".into(), None, None).expect("요청");
    st.pair_respond(&notice.request_id, true, now).expect("허용");
    match st.pair_poll(ticket.poll.as_str(), now, "2026-12-09T00:00:00+09:00") {
        PairPoll::Allowed { token, device_id } => (device_id, token.as_str().to_string()),
        other => panic!("허용이어야: {other:?}"),
    }
}

fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
    let mut h = HeaderMap::new();
    for (k, v) in pairs {
        h.append(*k, HeaderValue::from_str(v).unwrap());
    }
    h
}

fn with_device(token: &str) -> HeaderMap {
    headers(&[("cookie", &format!("{DEVICE_COOKIE}={token}"))])
}

/// 다음 묶음(글) — 끝났으면 `None`. 오래 걸리면 실패.
async fn next(s: &mut AlertStream) -> Option<String> {
    let f = tokio::time::timeout(Duration::from_secs(5), s.frame()).await.expect("묶음이 와야 한다")?;
    let data = f.unwrap().into_data().expect("데이터 묶음");
    Some(String::from_utf8(data.to_vec()).unwrap())
}

async fn ended(s: &mut AlertStream) -> bool {
    matches!(tokio::time::timeout(Duration::from_secs(5), s.frame()).await, Ok(None))
}

// ── 규칙 ──

#[test]
fn signal_kind_matches_the_front() {
    assert_eq!(signal_kind(&json!({ "event": "stop", "notify": true })), Some(Kind::Stop));
    assert_eq!(signal_kind(&json!({ "event": "stop", "notify": false })), None, "서버가 알리지 않기로 한 끝(서브 에이전트 등)");
    assert_eq!(signal_kind(&json!({ "event": "waiting", "detail": "permission" })), Some(Kind::Permission));
    assert_eq!(signal_kind(&json!({ "event": "waiting", "detail": "idle" })), None, "idle 재알림은 받지 않는다");
    assert_eq!(signal_kind(&json!({ "event": "waiting" })), None, "범주 없는 옛 스크립트");
    assert_eq!(signal_kind(&json!({ "event": "tool", "notify": false })), None);
    assert_eq!(signal_kind(&json!({ "event": "session-end", "notify": true })), None);
}

/// 폰 갈래 — 메신저와 같은 종류 스위치(실패 = `agent_stop` 칸) · 폰 스위치 · 1분 넘는 턴만(모르면 거르지 않는다).
#[test]
fn messenger_switches_gate_each_kind() {
    let on = MessengerPrefs::default();
    let long = Some(AGENT_STOP_MIN_MS);
    for k in [Kind::Stop, Kind::Failed, Kind::Permission, Kind::Plan] {
        assert!(wanted(Route::Phone, k, &on, long), "{k:?} — 안 정하면 켬");
        assert!(!wanted(Route::Phone, k, &MessengerPrefs { phone_app: Some(false), ..Default::default() }, long), "{k:?} — 폰 스위치");
    }
    let off = |f: fn(&mut MessengerPrefs)| {
        let mut p = MessengerPrefs::default();
        f(&mut p);
        p
    };
    let no_stop = off(|p| p.agent_stop = Some(false));
    assert!(!wanted(Route::Phone, Kind::Stop, &no_stop, long) && !wanted(Route::Phone, Kind::Failed, &no_stop, long) && wanted(Route::Phone, Kind::Permission, &no_stop, None));
    assert!(!wanted(Route::Phone, Kind::Permission, &off(|p| p.agent_permission = Some(false)), None));
    assert!(!wanted(Route::Phone, Kind::Plan, &off(|p| p.operation_pending = Some(false)), None));
    // 메신저 채널을 다 꺼도 폰은 제 스위치만 본다
    let no_channels = off(|p| {
        p.discord = Some(false);
        p.slack = Some(false);
        p.telegram = Some(false);
    });
    assert!(wanted(Route::Phone, Kind::Stop, &no_channels, long));
}

/// 메신저 갈래 — 여는 스위치는 켠 채널(폰 스위치는 보지 않는다) · 종류 스위치 · 1분은 폰과 같다.
#[test]
fn messenger_route_opens_on_channels() {
    let long = Some(AGENT_STOP_MIN_MS);
    let with = |f: fn(&mut MessengerPrefs)| {
        let mut p = MessengerPrefs::default();
        f(&mut p);
        p
    };
    let m = |kind, p: &MessengerPrefs, ms| wanted(Route::Messenger, kind, p, ms);
    assert!(m(Kind::Stop, &MessengerPrefs::default(), long), "안 정하면 세 채널 켬");
    assert!(m(Kind::Stop, &with(|p| p.phone_app = Some(false)), long), "폰 스위치와 따로");
    let one = with(|p| {
        p.discord = Some(false);
        p.slack = Some(false);
    });
    assert!(m(Kind::Permission, &one, None), "채널 하나면 연다");
    let none = with(|p| {
        p.discord = Some(false);
        p.slack = Some(false);
        p.telegram = Some(false);
    });
    for k in [Kind::Stop, Kind::Failed, Kind::Permission] {
        assert!(!m(k, &none, long), "{k:?} — 채널을 다 끄면 닫힌다");
    }
    let no_stop = with(|p| p.agent_stop = Some(false));
    assert!(!m(Kind::Stop, &no_stop, long) && !m(Kind::Failed, &no_stop, long) && m(Kind::Permission, &no_stop, None));
    assert!(!m(Kind::Permission, &with(|p| p.agent_permission = Some(false)), None));
    assert!(!m(Kind::Stop, &MessengerPrefs::default(), Some(AGENT_STOP_MIN_MS - 1)), "1분 미만");
}

/// 전송 조건은 두 갈래에 같다 — 자리에 있으면(기본 `when = away`) 둘 다 닫히고, `always` 나 창 0개(트레이)면 각자 스위치대로.
#[test]
fn routes_share_the_presence_rule() {
    use crate::presence::Facts;
    let here = Facts { home_windows: 1, veiled: false, idle: Duration::ZERO };
    let tray = Facts { home_windows: 0, ..here };
    let long = Some(AGENT_STOP_MIN_MS);
    let on = MessengerPrefs::default();
    assert_eq!(routes(Kind::Stop, &on, long, here), Routes { phone: false, messenger: false });
    assert_eq!(routes(Kind::Stop, &on, long, tray), Routes { phone: true, messenger: true }, "창이 없어도 메신저가 간다");
    let always = MessengerPrefs { when: Some("always".into()), ..Default::default() };
    assert_eq!(routes(Kind::Permission, &always, None, here), Routes { phone: true, messenger: true });
    let no_phone = MessengerPrefs { phone_app: Some(false), ..Default::default() };
    assert_eq!(routes(Kind::Stop, &no_phone, long, tray), Routes { phone: false, messenger: true });
    assert_eq!(routes(Kind::Stop, &on, Some(1_000), tray), Routes { phone: false, messenger: false }, "짧은 턴");
}

/// 터미널 모양 타일의 대화 — 서버 표의 `agentState` 가 먼저, 없으면 신호 자신의 칸. 장부는 그 스트림을 쥔 대화.
#[test]
fn terminal_conversation_comes_from_the_signal_then_the_ledger() {
    const A: &str = "0123abcd-0000-0000-0000-000000000001";
    const B: &str = "0123abcd-0000-0000-0000-000000000002";
    let of = |v: serde_json::Value| signal_conversation(&v).map(|c| (c.agent, c.id));
    assert_eq!(of(json!({ "cli": "claude", "session": B, "agentState": { "cli": "codex", "agentRunId": A } })), Some(("codex".into(), A.into())));
    assert_eq!(of(json!({ "cli": "claude", "session": B, "agentState": { "cli": null, "agentRunId": null } })), Some(("claude".into(), B.into())));
    assert_eq!(of(json!({ "session": B })), None, "CLI 를 모르면 없음");
    assert_eq!(of(json!({ "cli": "claude", "session": "" })), None);
    use crate::agent_state::convo::ConvoLinkRow;
    let row = |agent: &str, id: &str, streams: &[&str]| ConvoLinkRow { agent: agent.into(), id: id.into(), streams: streams.iter().map(|s| s.to_string()).collect(), released_at: None };
    let rows = [row("claude", A, &["s-1"]), row("codex", B, &["s-2", "ct-9"])];
    let led = |s| ledger_conversation(&rows, s).map(|c| (c.agent, c.id));
    assert_eq!(led("s-2"), Some(("codex".into(), B.into())));
    assert_eq!(led("s-1"), Some(("claude".into(), A.into())));
    assert_eq!(led("s-3"), None);
}

#[test]
fn short_turns_are_not_sent() {
    let on = MessengerPrefs::default();
    assert_eq!(AGENT_STOP_MIN_MS, 60_000, "설정 화면의 \"1분 넘게 걸린 턴만\" 문구와 같은 값");
    for k in [Kind::Stop, Kind::Failed] {
        assert!(!wanted(Route::Phone, k, &on, Some(AGENT_STOP_MIN_MS - 1)), "{k:?}");
        assert!(wanted(Route::Phone, k, &on, Some(AGENT_STOP_MIN_MS)), "{k:?} — 넘거나 같으면");
        assert!(wanted(Route::Phone, k, &on, None), "{k:?} — 모르면 거르지 않는다");
    }
    assert!(wanted(Route::Phone, Kind::Permission, &on, Some(1)), "권한 물음은 시간을 보지 않는다");
}

#[test]
fn bodies_say_only_what_happened() {
    crate::i18n::set_lang(crate::i18n::Lang::Ko);
    assert_eq!(agent_body(Kind::Stop).as_deref(), Some("작업이 끝났습니다"));
    assert_eq!(agent_body(Kind::Permission).as_deref(), Some("권한을 묻고 있습니다"));
    assert_eq!(agent_body(Kind::Failed).as_deref(), Some("답변이 실패했습니다"));
    assert_eq!(agent_body(Kind::Plan), None, "작업안은 따로 짓는다");
    crate::i18n::set_lang(crate::i18n::Lang::En);
    assert_eq!(agent_body(Kind::Stop).as_deref(), Some("Turn finished"));
    assert_eq!(agent_body(Kind::Permission).as_deref(), Some("Asking for permission"));
    assert_eq!(agent_body(Kind::Failed).as_deref(), Some("Failed to answer"));
    crate::i18n::set_lang(crate::i18n::Lang::Ko);
    assert_eq!(not_home(Some("Alice"), Some("alice")), None, "홈 폴더 = 계정 이름");
    assert_eq!(not_home(Some("proj"), Some("alice")), Some("proj"));
    assert_eq!(not_home(Some("proj"), None), Some("proj"));
    assert_eq!((display("claude"), display("codex"), display("agy"), display("vim")), (Some("Claude Code"), Some("Codex"), Some("Antigravity"), None));
}

#[test]
fn titles_are_where_and_tile_without_the_app_name() {
    let named = |place: Option<&str>, tile: &str| Named { place: place.map(str::to_string), tile: tile.into(), title: None };
    assert_eq!(title(Some(&named(Some("proj"), "Claude Code")), Some("Codex"), Some("api")), "proj · Claude Code", "이름표가 있으면 에이전트 · 폴더를 쓰지 않는다");
    assert_eq!(title(Some(&named(None, "Codex · dev-01")), None, None), "Codex · dev-01");
    // 이름표가 없다(창 없음 · 트레이) — 대체 이름
    assert_eq!(title(None, Some("Codex"), Some("api")), "Codex · api");
    assert_eq!(title(None, Some("Codex"), None), "Codex");
    let unknown = title(None, None, None);
    assert!(unknown == "AI 에이전트" || unknown == "AI agent", "에이전트도 모르면 고정 이름: {unknown}");
    assert!(title(None, None, Some("api")).ends_with(" · api"));
}

/// 폰 앱(`AlertFeed.kt`)은 빈 제목의 알림을 버린다 — 어떤 갈래도 비지 않는다.
#[test]
fn titles_are_never_empty() {
    let mut l = Labels::default();
    l.set("main", &json!({ "streams": { "s-1": { "tile": "x" }, "s-2": { "where": "w", "tile": " " } } }));
    for want in [Tile::Stream("s-1"), Tile::Stream("s-2"), Tile::Stream("none"), Tile::Chat("none")] {
        for cli in [None, Some("claude"), Some("vim")] {
            for folder in [None, Some("api"), Some("alice")] {
                for kind in [Kind::Stop, Kind::Permission, Kind::Failed] {
                    let (t, b) = alert_text(&l, kind, want, cli, folder, Some("alice")).expect("에이전트 알림");
                    assert!(!t.trim().is_empty() && !b.trim().is_empty(), "{want:?} {cli:?} {folder:?}");
                }
            }
        }
    }
    assert!(alert_text(&l, Kind::Plan, Tile::Stream("s-1"), None, None, None).is_none());
}

// ── 이름표 ──

fn label_of(l: &Labels, t: Tile) -> Option<(Option<String>, String)> {
    l.find(t).map(|n| (n.place.clone(), n.tile.clone()))
}

#[test]
fn labels_are_trimmed_and_need_a_tile() {
    let mut l = Labels::default();
    l.set(
        "main",
        &json!({
            "streams": {
                "s-1": { "where": " proj\u{7} ", "tile": "  Claude Code\u{7}\n " },
                "s-2": { "where": " \u{1b} ", "tile": "로그" },
                "s-3": { "where": "proj", "tile": " \u{1b} " },
                "s-4": { "where": "proj" },
                "": { "tile": "빈 열쇠" },
                ("k".repeat(LABEL_KEY_MAX + 1)): { "tile": "긴 열쇠" },
                ("k".repeat(LABEL_KEY_MAX)): { "where": "y".repeat(200), "tile": "x".repeat(200) },
            },
            "chats": { "ct-9": { "where": "proj", "tile": "Codex" }, "ct-8": "글자만" },
        }),
    );
    assert_eq!(label_of(&l, Tile::Stream("s-1")), Some((Some("proj".into()), "Claude Code".into())), "제어 문자 · 앞뒤 빈칸을 걷는다");
    assert_eq!(label_of(&l, Tile::Stream("s-2")), Some((None, "로그".into())), "빈 어디는 없음");
    assert_eq!(label_of(&l, Tile::Stream("s-3")), None, "타일이 비면 항목을 버린다");
    assert_eq!(label_of(&l, Tile::Stream("s-4")), None);
    assert_eq!(label_of(&l, Tile::Stream("")), None);
    assert_eq!(label_of(&l, Tile::Stream(&"k".repeat(LABEL_KEY_MAX + 1))), None, "열쇠 길이 상한");
    let (place, tile) = label_of(&l, Tile::Stream(&"k".repeat(LABEL_KEY_MAX))).unwrap();
    assert_eq!((place.unwrap().chars().count(), tile.chars().count()), (80, 80), "두 칸 모두 80자");
    assert_eq!(label_of(&l, Tile::Chat("ct-9")), Some((Some("proj".into()), "Codex".into())));
    assert_eq!(label_of(&l, Tile::Chat("ct-8")), None);
    assert_eq!(label_of(&l, Tile::Chat("s-1")), None, "스트림과 채팅은 따로 찾는다");
    assert_eq!(label_of(&l, Tile::Stream("ct-9")), None);
}

#[test]
fn labels_are_bounded_per_window() {
    let mut l = Labels::default();
    let many = |n: usize, p: &str| (0..n).map(|i| (format!("{p}{i}"), json!({ "tile": "t" }))).collect::<serde_json::Map<_, _>>();
    l.set("main", &json!({ "streams": many(200, "s"), "chats": many(200, "ct-") }));
    assert_eq!(l.count("main"), TILE_LABELS_MAX, "스트림 + 채팅 합");
    l.set("aux-1", &json!({ "streams": many(10, "a") }));
    assert_eq!((l.count("main"), l.count("aux-1")), (TILE_LABELS_MAX, 10), "상한은 창마다");
}

#[test]
fn labels_found_in_any_window_and_replaced_or_forgotten_per_window() {
    let mut l = Labels::default();
    l.set("main", &json!({ "streams": { "s-1": { "tile": "배포" } } }));
    l.set("aux-1", &json!({ "streams": { "s-2": { "tile": "로그" } }, "chats": { "ct-1": { "tile": "proj" } } }));
    assert_eq!(label_of(&l, Tile::Stream("s-1")).unwrap().1, "배포");
    assert_eq!(label_of(&l, Tile::Stream("s-2")).unwrap().1, "로그", "보조 창의 이름표도 찾는다");
    assert_eq!(label_of(&l, Tile::Chat("ct-1")).unwrap().1, "proj");
    // 다시 알리면 그 창 것을 통째로 바꾼다(타일이 다른 창으로 옮겨 간 경우)
    l.set("aux-1", &json!({ "chats": { "ct-1": { "tile": "proj 2" } } }));
    assert_eq!(label_of(&l, Tile::Stream("s-2")), None);
    assert_eq!(label_of(&l, Tile::Chat("ct-1")).unwrap().1, "proj 2");
    l.set("main", &json!({ "streams": {}, "chats": {} }));
    assert_eq!(l.count("main"), 0);
    l.forget("aux-1");
    assert_eq!(label_of(&l, Tile::Chat("ct-1")), None, "창이 부서지면 그 창의 이름표가 없다");
    l.forget("nope");
}

#[test]
fn alert_text_uses_the_label_then_falls_back() {
    // 본문 언어는 다른 시험이 바꿀 수 있어 같은 함수로 견준다
    let body = || agent_body(Kind::Stop).unwrap();
    let mut l = Labels::default();
    l.set(
        "main",
        &json!({
            "streams": { "s-1": { "where": "proj", "tile": "Claude Code" } },
            "chats": { "ct-1": { "tile": "Codex" } },
        }),
    );
    let text = |want, cli, folder| alert_text(&l, Kind::Stop, want, cli, folder, Some("alice")).unwrap();
    assert_eq!(text(Tile::Stream("s-1"), Some("codex"), None), ("proj · Claude Code".into(), body()), "이름표가 먼저 · 본문에 에이전트 이름 없음");
    assert_eq!(text(Tile::Chat("ct-1"), Some("codex"), Some("api")).0, "Codex", "어디가 없으면 타일만 · 폴더를 붙이지 않는다");
    // 이름표가 없다(창 없음 · 트레이) — 대체 이름
    assert_eq!(text(Tile::Chat("ct-2"), Some("codex"), Some("api")), ("Codex · api".into(), body()));
    assert_eq!(text(Tile::Chat("ct-2"), Some("codex"), Some("Alice")).0, "Codex", "홈 폴더 이름은 넣지 않는다");
    assert_eq!(text(Tile::Stream("s-9"), Some("claude"), None).0, "Claude Code");
    assert!(!text(Tile::Stream("s-9"), Some("vim"), None).0.contains("vim"), "모르는 cli 는 이름으로 쓰지 않는다");
}

/// 본문 앞의 대화 제목 — 이름표의 `title` 만(80자 · 제어 문자 제거) · 없으면 사건 글만 · 작업안은 그대로(`None`).
#[test]
fn conversation_title_leads_the_body() {
    let mut l = Labels::default();
    l.set(
        "main",
        &json!({
            "streams": {
                "s-1": { "tile": "Claude Code", "title": " 로그인 고치기\u{7}\n " },
                "s-2": { "tile": "Codex", "title": "t".repeat(200) },
                "s-3": { "tile": "Codex", "title": " \u{1b} " },
            },
            "chats": { "ct-1": { "where": "proj", "tile": "Codex", "title": "API 설계" } },
        }),
    );
    let text = |want, kind| alert_text(&l, kind, want, Some("codex"), Some("api"), None);
    for kind in [Kind::Stop, Kind::Permission, Kind::Failed] {
        let event = agent_body(kind).unwrap();
        assert_eq!(text(Tile::Stream("s-1"), kind).unwrap().1, format!("로그인 고치기 · {event}"), "제어 문자 · 앞뒤 빈칸을 걷는다");
        assert_eq!(text(Tile::Chat("ct-1"), kind).unwrap(), ("proj · Codex".into(), format!("API 설계 · {event}")), "제목은 그대로");
        assert_eq!(text(Tile::Stream("s-3"), kind).unwrap().1, event, "빈 제목이면 사건 글만");
        assert_eq!(text(Tile::Stream("none"), kind).unwrap().1, event, "이름표가 없으면(창 없음) 대화 제목도 없다");
    }
    let long = text(Tile::Stream("s-2"), Kind::Stop).unwrap().1;
    assert!(long.starts_with(&format!("{} · ", "t".repeat(80))) && !long.contains(&"t".repeat(81)), "대화 제목은 80자: {long}");
    assert!(text(Tile::Stream("s-1"), Kind::Plan).is_none(), "작업안은 이 글을 쓰지 않는다");
}

// ── 묶음 · 모음 ──

#[test]
fn frames_follow_the_spec() {
    assert_eq!(&hello_frame("a1b2", 7)[..], b"event: hello\ndata: {\"epoch\":\"a1b2\",\"last\":7}\n\n");
    let a = Alert { id: 7, kind: Kind::Plan, title: "Aynx".into(), body: "줄\n바꿈".into(), to: None };
    assert_eq!(&alert_frame(&a)[..], "id: 7\ndata: {\"kind\":\"plan\",\"title\":\"Aynx\",\"body\":\"줄\\n바꿈\"}\n\n".as_bytes());
    // 누르면 열 타일 — 스트림 · 채팅 중 하나만, 키 이름 그대로
    let s = Alert { id: 8, kind: Kind::Stop, title: "t".into(), body: "b".into(), to: Some(Target::Stream("s-1".into())) };
    assert_eq!(&alert_frame(&s)[..], b"id: 8\ndata: {\"kind\":\"stop\",\"title\":\"t\",\"body\":\"b\",\"stream\":\"s-1\"}\n\n");
    let c = Alert { id: 9, kind: Kind::Permission, title: "t".into(), body: "b".into(), to: Some(Target::Chat("c-1".into())) };
    assert_eq!(&alert_frame(&c)[..], b"id: 9\ndata: {\"kind\":\"permission\",\"title\":\"t\",\"body\":\"b\",\"chat\":\"c-1\"}\n\n");
    assert_eq!((PATH, KEEP_MAX, KEEP_FOR, PING_EVERY), ("/remote/alerts", 20, Duration::from_secs(900), Duration::from_secs(300)));
}

#[test]
fn hub_keeps_twenty_for_fifteen_minutes() {
    let t0 = Instant::now();
    let mut hub = Hub::new("e1".into());
    for i in 0..25 {
        let a = hub.push(Kind::Stop, "t".into(), format!("{i}"), None, t0);
        assert_eq!(a.id, i + 1, "1 부터 오른다");
    }
    let mut rx = hub.subscribe("d", Some("e1"), Some(0), t0);
    let mut got = Vec::new();
    while let Ok(b) = rx.try_recv() {
        got.push(String::from_utf8(b.to_vec()).unwrap());
    }
    assert!(got[0].starts_with("event: hello"));
    assert!(got[1].starts_with("event: status"), "인사 바로 뒤 수");
    assert_eq!(got.len(), 2 + KEEP_MAX);
    assert!(got[2].starts_with("id: 6\n"), "가장 오래된 다섯은 버렸다: {}", got[2]);
    // 15분이 지나면 보관분이 없다
    let mut rx = hub.subscribe("d", Some("e1"), Some(0), t0 + KEEP_FOR);
    assert!(rx.try_recv().unwrap().starts_with(b"event: hello"));
    assert!(rx.try_recv().unwrap().starts_with(b"event: status"));
    assert!(rx.try_recv().is_err());
}

#[test]
fn hub_replays_after_only_for_the_same_epoch() {
    let t0 = Instant::now();
    let mut hub = Hub::new("e1".into());
    for _ in 0..3 {
        hub.push(Kind::Permission, "t".into(), "b".into(), None, t0);
    }
    let drain = |rx: &mut tokio::sync::mpsc::Receiver<hyper::body::Bytes>| {
        let mut v = Vec::new();
        while let Ok(b) = rx.try_recv() {
            v.push(String::from_utf8(b.to_vec()).unwrap());
        }
        v
    };
    let ids = |v: &[String]| v.iter().filter_map(|s| s.strip_prefix("id: ")).map(|s| s[..s.find('\n').unwrap()].to_string()).collect::<Vec<_>>();
    assert_eq!(ids(&drain(&mut hub.subscribe("d", Some("e1"), Some(1), t0))), ["2", "3"]);
    assert_eq!(ids(&drain(&mut hub.subscribe("d", Some("e1"), Some(3), t0))), Vec::<String>::new());
    assert_eq!(ids(&drain(&mut hub.subscribe("d", Some("old"), Some(0), t0))), Vec::<String>::new(), "다른 epoch = 번호가 새로 시작");
    assert_eq!(ids(&drain(&mut hub.subscribe("d", None, None, t0))), Vec::<String>::new());
    let hello = drain(&mut hub.subscribe("d", None, None, t0));
    assert_eq!(
        hello,
        ["event: hello\ndata: {\"epoch\":\"e1\",\"last\":3}\n\n", "event: status\ndata: {}\n\n"],
        "보관분을 청하지 않아도 마지막 번호는 알린다 · 수는 모름"
    );
    assert_eq!(hub.epoch(), "e1");
}

#[test]
fn hub_first_seen_is_bounded() {
    let mut hub = Hub::new("e".into());
    assert!(hub.first("op\u{1f}a") && !hub.first("op\u{1f}a"));
    for i in 0..300 {
        hub.first(&format!("k{i}"));
    }
    assert!(hub.first("op\u{1f}a"), "오래된 기억은 밀려난다(자라지 않는다)");
}

// ── 상시 알림 수 ──

#[test]
fn status_frame_has_no_id_and_all_or_nothing() {
    assert_eq!(
        &status_frame(Some(Counts { running: 2, waiting: 1, finished: 3 }))[..],
        b"event: status\ndata: {\"running\":2,\"waiting\":1,\"finished\":3}\n\n"
    );
    assert_eq!(
        &status_frame(Some(Counts { running: 0, waiting: 0, finished: 0 }))[..],
        b"event: status\ndata: {\"running\":0,\"waiting\":0,\"finished\":0}\n\n"
    );
    assert_eq!(&status_frame(None)[..], b"event: status\ndata: {}\n\n", "셀 수 없으면 빈 몸");
    assert_eq!(STATUS_EVERY, Duration::from_secs(1));
}

#[test]
fn count_views_follows_the_tab_dots() {
    assert_eq!(count_views(None), None, "주 창이 없다");
    assert_eq!(count_views(Some(&json!({}))), Some(Counts { running: 0, waiting: 0, finished: 0 }));
    let snap = json!({
        "views": {
            "p1": { "agent": "running" },
            "p2": { "agent": "permission" },
            "p3": { "agent": "running" },
            "p4": { "agent": "finished" },
            "p5": {},
            "p6": { "agent": 3 },
            "p7": { "agent": "finished" },
            "p8": { "agent": "done" },
        },
        "tabs": [{ "agent": "running" }, { "agent": "finished" }],
    });
    assert_eq!(count_views(Some(&snap)), Some(Counts { running: 2, waiting: 1, finished: 2 }), "views 만 · 모르는 값은 세지 않는다");
}

#[test]
fn status_is_sent_only_when_it_changes() {
    let t0 = Instant::now();
    let mut hub = Hub::new("e1".into());
    let drain = |rx: &mut tokio::sync::mpsc::Receiver<hyper::body::Bytes>| {
        let mut v = Vec::new();
        while let Ok(b) = rx.try_recv() {
            v.push(String::from_utf8(b.to_vec()).unwrap());
        }
        v
    };
    let mut rx = hub.subscribe("d", None, None, t0);
    assert_eq!(drain(&mut rx).len(), 2, "인사 · 모름");
    let two = Some(Counts { running: 2, waiting: 1, finished: 0 });
    assert!(hub.set_status(two));
    assert!(!hub.set_status(two), "같은 값은 보내지 않는다");
    assert_eq!(drain(&mut rx), ["event: status\ndata: {\"running\":2,\"waiting\":1,\"finished\":0}\n\n"]);
    assert!(hub.set_status(Some(Counts { running: 2, waiting: 1, finished: 1 })), "완료만 바뀌어도 보낸다");
    assert_eq!(drain(&mut rx), ["event: status\ndata: {\"running\":2,\"waiting\":1,\"finished\":1}\n\n"]);
    assert!(hub.set_status(None));
    assert_eq!(drain(&mut rx), ["event: status\ndata: {}\n\n"]);
    // 새 연결은 인사 바로 뒤에 지금 값을 받는다 · 알림 번호는 오르지 않는다
    hub.set_status(two);
    let got = drain(&mut hub.subscribe("d2", None, None, t0));
    assert_eq!(got[1], "event: status\ndata: {\"running\":2,\"waiting\":1,\"finished\":0}\n\n");
    assert_eq!(hub.push(Kind::Stop, "t".into(), "b".into(), None, t0).id, 1, "수는 번호를 쓰지 않는다");
}

// ── 길 ──

#[tokio::test]
async fn route_auth_lock_and_fetch_rules() {
    let t0 = Instant::now();
    let mut st = AuthState::new(Vec::new());
    let (dev, token) = paired(&mut st, t0);
    let auth = Auth::for_test(st);
    let hub = Mutex::new(Hub::new("e1".into()));
    let open = |h: &HeaderMap| open_in(&hub, &auth, h, Some("epoch=e1&after=0"), LONG).map(|_| ());
    assert_eq!(open(&HeaderMap::new()), Err(StatusCode::UNAUTHORIZED), "미페어링");
    assert_eq!(open(&with_device(&"x".repeat(43))), Err(StatusCode::UNAUTHORIZED), "모르는 토큰");
    // 세션이 없는(잠긴) 페어링 기기 — 열고, 세션을 만들지도 되감지도 않는다
    assert!(open(&with_device(&token)).is_ok());
    assert!(auth.lock().unlocked_ids(t0).is_empty());
    // 네이티브(Sec-Fetch 없음) · 같은 출처 · 주소창은 받고 다른 출처의 브라우저 요청은 최상위 이동도 거절한다
    let site = |s: &'static str, m: &'static str, d: &'static str| {
        let mut h = with_device(&token);
        h.append("sec-fetch-site", HeaderValue::from_static(s));
        h.append("sec-fetch-mode", HeaderValue::from_static(m));
        h.append("sec-fetch-dest", HeaderValue::from_static(d));
        h
    };
    assert!(open(&site("same-origin", "cors", "empty")).is_ok());
    assert!(open(&site("none", "navigate", "document")).is_ok());
    for (s, m, d) in [("same-site", "navigate", "document"), ("cross-site", "navigate", "document"), ("same-site", "no-cors", "image"), ("cross-site", "cors", "empty"), ("same-site", "navigate", "iframe")] {
        assert_eq!(open(&site(s, m, d)), Err(StatusCode::FORBIDDEN), "{s} {m} {d}");
    }
    // 폐기한 기기
    auth.lock().revoke(&dev);
    assert_eq!(open(&with_device(&token)), Err(StatusCode::UNAUTHORIZED));
    let (_tx, rx) = tokio::sync::mpsc::channel(1);
    let r = response(AlertStream::new(rx, LONG));
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(r.headers()["content-type"], "text/event-stream");
    assert_eq!(r.headers()["cache-control"], "no-store");
    assert_eq!(r.headers()["connection"], "close");
}

#[tokio::test]
async fn stream_replays_then_follows_and_one_per_device() {
    let t0 = Instant::now();
    let mut st = AuthState::new(Vec::new());
    let (dev, token) = paired(&mut st, t0);
    let (_dev2, token2) = paired(&mut st, t0);
    let auth = Auth::for_test(st);
    let hub = Mutex::new(Hub::new("e1".into()));
    hub.lock().unwrap().push(Kind::Stop, "Aynx · 배포".into(), "Codex 작업이 끝났습니다".into(), None, Instant::now());
    let mut first = open_in(&hub, &auth, &with_device(&token), Some("epoch=e1&after=0"), LONG).unwrap();
    assert_eq!(next(&mut first).await.unwrap(), "event: hello\ndata: {\"epoch\":\"e1\",\"last\":1}\n\n");
    assert_eq!(next(&mut first).await.unwrap(), "event: status\ndata: {}\n\n");
    assert!(next(&mut first).await.unwrap().starts_with("id: 1\ndata: {\"kind\":\"stop\""));
    let mut other = open_in(&hub, &auth, &with_device(&token2), None, LONG).unwrap();
    assert!(next(&mut other).await.unwrap().starts_with("event: hello"));
    assert!(next(&mut other).await.unwrap().starts_with("event: status"));
    hub.lock().unwrap().push(Kind::Plan, "Aynx".into(), "작업안".into(), None, Instant::now());
    assert!(next(&mut first).await.unwrap().starts_with("id: 2\n"), "붙은 뒤의 알림");
    assert!(next(&mut other).await.unwrap().starts_with("id: 2\n"), "기기마다 받는다");
    // 같은 기기의 새 연결이 앞의 것을 끊고, 놓친 것만 받는다
    let mut second = open_in(&hub, &auth, &with_device(&token), Some("epoch=e1&after=1"), LONG).unwrap();
    assert!(ended(&mut first).await, "앞 연결은 끝난다");
    assert!(next(&mut second).await.unwrap().starts_with("event: hello"));
    assert!(next(&mut second).await.unwrap().starts_with("event: status"));
    assert!(next(&mut second).await.unwrap().starts_with("id: 2\n"));
    // 폐기 — 곧바로 끊긴다(다른 기기는 그대로)
    assert!(hub.lock().unwrap().drop_device(&dev));
    assert!(ended(&mut second).await);
    hub.lock().unwrap().push(Kind::Stop, "t".into(), "b".into(), None, Instant::now());
    assert!(next(&mut other).await.unwrap().starts_with("id: 3\n"));
}

#[tokio::test]
async fn stream_pings_while_quiet() {
    let mut st = AuthState::new(Vec::new());
    let (_dev, token) = paired(&mut st, Instant::now());
    let auth = Auth::for_test(st);
    let hub = Mutex::new(Hub::new("e1".into()));
    let mut s = open_in(&hub, &auth, &with_device(&token), None, Duration::from_millis(30)).unwrap();
    assert!(next(&mut s).await.unwrap().starts_with("event: hello"));
    assert!(next(&mut s).await.unwrap().starts_with("event: status"));
    assert_eq!(next(&mut s).await.unwrap(), ": ping\n\n");
    assert_eq!(next(&mut s).await.unwrap(), ": ping\n\n");
}

/// 길은 받기만 한다 — 관문은 GET 만 이 길로 보내고(POST 는 문지기가 405), 이 모듈은 앱 명령 · 창 · 기록을 부르지 않는다.
#[test]
fn route_is_receive_only() {
    let src = include_str!("alerts.rs");
    let code: String = src.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
    for bad in ["invoke", "emit", "activity::", "windows::", "ws::", "open_session", "session_for", "touch_session", "level(", "persist"] {
        assert!(!code.contains(bad), "{bad}");
    }
    let gateway = include_str!("gateway.rs");
    assert!(!super::gate::is_post_route(PATH));
    assert!(gateway.contains("if req.uri().path() == alerts::PATH {"));
}
