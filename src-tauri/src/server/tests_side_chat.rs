//! 사이드 채팅 v2 2단계 시험 — 세션 서버의 프로세스 표(`server::side_chat`).
//!
//! - **소스 훑기**(불변식 — 설계 2절 · 4절): 생성은 보내기 길의 하나뿐 · stdin 에 닿는 사람 글 · 결정의 길 · 공용 정화 · MCP ·
//!   오케스트레이션에 길 없음.
//! - **가짜 CLI 통합**(Windows): 진짜 CLI 를 부르지 않는다 — 이 시험 실행 파일 자신을 [`FAKE_TEST`] 하나만 도는 꼴로 다시 띄워(환경
//!   [`FAKE_ENV`] 가 있을 때만 가짜로 돈다) stdin 을 읽고 1단계 재료(`side_chat/fixtures/claude-2.1.309.jsonl`)의 줄을 그대로 낸다.
//!   Node 를 띄우지 않은 까닭: cargo 시험이 PATH 의 node 에 기대지 않게, 그리고 새 바이너리 대상(Cargo.toml)을 늘리지 않게.
//!   libtest 가 앞에 찍는 `running 1 test` 같은 줄은 어댑터가 JSON 이 아닌 줄로 세고 버린다.

use std::path::Path;

/// 이 파일의 소스(시험 모듈이 아니다 — 그대로 훑는다).
const SRC: &str = include_str!("side_chat.rs");
/// 공용 채팅 프로세스 코어(오케스트레이션 2단계 단계 1 — 프로세스 몸이 `side_chat.rs` 에서 옮겨 갔다). 띄우기 · stdin 쓰기 · 환경 넘기기의
/// 불변식은 이제 이 셋과 `side_chat.rs` 를 함께 본다 — 검사의 강도는 그대로(같은 수 · 같은 자리).
const CORE_MOD: &str = include_str!("chat_proc/mod.rs");
const CORE_IO: &str = include_str!("chat_proc/io.rs");
const CORE_SPAWN: &str = include_str!("chat_proc/spawn.rs");
/// 원격 채팅 타일의 몸 — 같은 코어의 둘째 띄우기(원격 중계). 같은 강도로 본다.
const CORE_REMOTE: &str = include_str!("chat_proc/remote.rs");
const CORE: [(&str, &str); 4] = [
    ("src/server/chat_proc/mod.rs", CORE_MOD),
    ("src/server/chat_proc/io.rs", CORE_IO),
    ("src/server/chat_proc/spawn.rs", CORE_SPAWN),
    ("src/server/chat_proc/remote.rs", CORE_REMOTE),
];

/// `fn name(` 의 몸(다음 최상위 `\n}` 까지).
fn body_of<'a>(src: &'a str, sig: &str) -> &'a str {
    let at = src.find(sig).unwrap_or_else(|| panic!("{sig} 없음"));
    let rest = &src[at..];
    &rest[..rest.find("\n}").unwrap()]
}

/// `src/` 아래 시험이 아닌 `.rs` 파일들(경로 `/` · 글).
fn sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, out: &mut Vec<std::path::PathBuf>) {
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(&p, out);
            } else if p.extension().is_some_and(|x| x == "rs") {
                out.push(p);
            }
        }
    }
    let mut files = Vec::new();
    walk(Path::new("src"), &mut files);
    files
        .into_iter()
        .filter_map(|f| {
            let name = f.to_string_lossy().replace('\\', "/");
            if name.contains("tests") || name.ends_with("test_album.rs") {
                return None;
            }
            let full = std::fs::read_to_string(&f).unwrap();
            Some((name, full.split("mod tests {").next().unwrap_or("").to_string()))
        })
        .collect()
}

/// 설계 2절 — 사이드 채팅의 생성은 공용 코어의 `os::spawn_in_job(…, Stdin::Pipe)` **하나**(`chat_proc::start` — 단계 1 에 이 파일에서
/// 옮겨 감)이고, 그것을 부르는 곳은 이 파일의 [`spawn`] 하나, [`spawn`] 은 사람 글 · 방 깨움의 `start_ready` 에서만 부른다(게으른 띄우기 —
/// `open` · 부팅은 안 띄운다). stdin 파이프를 여는 곳도 코어뿐이다.
#[test]
fn side_chat_spawns_only_from_the_send_op() {
    assert!(!SRC.contains("spawn_in_job"), "사이드 채팅 표는 직접 띄우지 않는다 — 코어 하나");
    assert_eq!(CORE_SPAWN.matches("os::spawn_in_job(").count(), 1);
    assert!(body_of(CORE_SPAWN, "pub(crate) fn start<")
        .contains("os::spawn_in_job(&l.exe, &turn::quote_argv(&l.argv), &l.cwd, &l.env, os::Stdin::Pipe)"));
    for (name, src) in [CORE[0], CORE[1], CORE[3]] {
        assert!(!src.contains("spawn_in_job"), "{name}");
    }
    // 원격 띄우기를 부르는 곳 = 채팅 타일의 원격 주인 하나 · 중계의 `start` 글자를 짓는 곳 = 원격 띄우기 하나.
    let remote: Vec<String> = sources().into_iter().filter(|(_, s)| s.contains("chat_proc::start_remote(")).map(|(n, _)| n).collect();
    assert_eq!(remote, vec!["src/server/chat_tile/remote.rs".to_string()]);
    let relay_start: Vec<String> = sources().into_iter().filter(|(_, s)| s.contains("cmd::start(")).map(|(n, _)| n).collect();
    assert_eq!(relay_start, vec!["src/server/chat_proc/remote.rs".to_string()]);
    assert_eq!(CORE_REMOTE.matches("cmd::start(").count(), 1);
    // 코어의 띄우기를 부르는 곳 = 사이드 채팅 표의 `spawn` 하나(단계 2 에 프로듀서 레지스트리가 더해진다 — 이 목록과 함께 고친다).
    assert_eq!(SRC.matches("chat_proc::start(").count(), 1);
    assert!(body_of(SRC, "fn spawn(").contains("chat_proc::start(chat, st, proc, l)"));
    // (2단계 단계 2) 프로듀서 레지스트리가 더해졌다 — 그쪽 불변식은 `server::producer::tests::producer_spawns_only_from_dispatch`.
    let mut starts: Vec<String> = sources().into_iter().filter(|(_, s)| s.contains("chat_proc::start(")).map(|(n, _)| n).collect();
    starts.sort();
    // 채팅 모양 AI 타일도 같은 코어 — 그쪽 판정은 `server::chat_tile::tests::chat_tile_spawns_only_from_the_send_op`.
    assert_eq!(
        starts,
        vec!["src/server/chat_tile/mod.rs".to_string(), "src/server/producer/mod.rs".to_string(), "src/server/side_chat.rs".to_string()]
    );
    assert_eq!(SRC.matches("spawn(chat, &mut st)").count(), 1, "띄우기를 부르는 곳은 하나");
    assert!(body_of(SRC, "fn start_ready<").contains("spawn(chat, &mut st)?"));
    assert_eq!(SRC.matches("start_ready(&chat, st)?").count(), 2);
    for f in ["fn op_send(", "fn send_room_wake("] {
        assert!(body_of(SRC, f).contains("start_ready(&chat, st)?"));
    }
    assert!(SRC.contains("\"side_chat_send\" => op_send(body(b)?)"));
    for (name, src) in std::iter::once(("src/server/side_chat.rs", SRC)).chain(CORE) {
        for bad in ["std::process::Command", "Command::new", "spawn_shell", "spawn_program"] {
            assert!(!src.contains(bad), "{name}: {bad}");
        }
    }
    // `Stdin::Pipe` 를 쓰는 곳은 os.rs(정의)와 코어의 띄우기 · 쓰기형 작업자 턴뿐 — 검증 · 판정형 턴은 `Stdin::Eof`.
    let pipes: Vec<String> = sources()
        .into_iter()
        .filter(|(n, s)| !n.ends_with("src/server/os.rs") && s.contains("Stdin::Pipe"))
        .map(|(n, _)| n)
        .collect();
    // (작업자 승인 1 · 5단계) 둘째 — 쓰기형 작업자 턴(Claude stream-json · Codex app-server — 앱이 지은 줄만 — `orchestration::tests_ask` · `tests_codex_app`). 판정형은 그대로 EOF.
    assert_eq!(pipes, vec!["src/server/chat_proc/spawn.rs".to_string(), "src/server/workers.rs".to_string()]);
    let workers = include_str!("workers.rs");
    let workers = workers.split("mod tests {").next().unwrap();
    assert!(workers.contains("_ => os::Stdin::Eof,") && workers.matches("Stdin::Pipe").count() == 1, "작업자 턴은 스트림일 때만 파이프");
    assert!(!workers.contains("side_chat") && !workers.contains("encode_user") && !workers.contains("encode_decision"), "채팅 stdin 길과 섞이지 않는다");
    let os = include_str!("os.rs");
    let vs = body_of(os, "pub(crate) fn verify_spawn(");
    assert!(vs.contains("Stdin::Eof"), "검증은 stdin EOF");
}

/// 설계 2절 ③ · 4절 `side_chat_stdin_only_human` — stdin 에 드는 **사람 글**(`encode_user`)은 op `side_chat_send` 의 몸에서만,
/// **권한 결정**(`encode_decision`)은 op `side_chat_decide` 의 몸에서만 짓는다. MCP · 오케스트레이션 · 그 밖의 어느 파일도 이 둘을
/// 부르지 않고, 사이드 채팅 op 이름 · 서버 모듈을 알지 못한다.
#[test]
fn side_chat_stdin_only_human() {
    assert_eq!(SRC.matches(".encode_user(").count(), 2);
    let wake = body_of(SRC, "fn send_room_wake(");
    let write = wake.find(".encode_user(&text, &images, None)").unwrap();
    for check in ["wake.starts_with(\"[aynx-room-turn \")", "wake.starts_with(\"[aynx-tile-done \")",
                  "wake != room::room_turn_wake(room_id, seq, reason.clone())", "st.room_turn != Some((seq, reason))",
                  "room::WakeReason::User { images, files, .. } = &reason", "chat_images(images, bytes)?",
                  "chat_files(chat_id, files)?", "let text = with_file_refs(wake, &attached);"] {
        assert!(wake.find(check).unwrap() < write);
    }
    let rooms = include_str!("side_chat_room.rs");
    assert_eq!(rooms.matches("side_chat::send_room_wake(").count(), 1);
    assert!(rooms.contains("let wake = room_turn_wake(&id, seq, reason);"));
    assert!(rooms.contains("side_chat::send_room_wake(&chat, &wake)"));
    assert_eq!(SRC.matches("crate::chat_token::SIDE_CHAT_TOOLS").count(), 2);
    assert!(include_str!("../mcp/chat_read.rs").contains("use crate::chat_token::SIDE_CHAT_TOOLS as TOOLS;"));
    let proxy = include_str!("side_chat_proxy.rs");
    for command in ["side_chat_room_list",
                    "side_chat_room_get",
                    "side_chat_room_create",
                    "side_chat_room_update",
                    "side_chat_room_delete",
                    "side_chat_room_send",
                    "side_chat_room_stop",
                    "side_chat_room_new_talk",
                    "side_chat_room_mark_read",
                    "side_chat_room_link_tiles",
                    "side_chat_room_set_tile_summary",
                    "side_chat_room_set_tile_delegation",
                    "side_chat_room_dispatch_decide",
                    "side_chat_room_listen"] {
        assert!(body_of(proxy, &format!("pub async fn {command}(")).contains("room_caller(&webview)?"));
    }
    let send = body_of(SRC, "fn op_send(");
    assert!(send.contains(".encode_user(&text, &images, b.client_id.as_deref())"));
    // (2026-10-24) 사람이 그 글에 붙인 그림도 사람 글의 일부 — 이 몸의 몸 칸(`b.images` — 입력 칸 칩)에서만, 서버가 첨부 자리 안의 그림
    // 파일인지 본 것만(`chat_images`) 싣는다.
    assert!(send.contains("let images = chat_images(&b.images, cli == Cli::Claude)?;"));
    assert!(body_of(SRC, "fn attachments_root(").contains("crate::agent_attachments::attachments_root()"));
    assert!(body_of(SRC, "fn chat_images(").contains("let root = attachments_root()"));
    // (2026-11-14 · 판 32) 그림 밖 파일도 같다 — 몸 칸 `b.files` 에서만 · 첨부 자리 안의 실제 파일만 · 사본 자리는 서버가 정한 채팅 자기 폴더 ·
    // 글 끝의 경로 꼬리는 서버가 지은 사본 경로로만(`with_file_refs` — 이 몸에서 한 번).
    assert!(send.contains("let attached = chat_files(&chat.id, &b.files)?;"));
    assert!(send.contains("let text = with_file_refs(&text, &attached);"));
    for call in ["chat_images(", "chat_files(", "with_file_refs("] {
        assert_eq!(SRC.split("mod image_tests {").next().unwrap().matches(call).count(), 3, "정의 · 사람 전송 · 방 깨움만 허용: {call}");
    }
    let files = body_of(SRC, "fn chat_files(");
    // 사본 자리는 늘 채팅 자기 폴더 — 갈라 온 채팅의 기록된 cwd(사용자 저장소)에는 쓰지 않는다(2026-11-14 사용자 결정)
    assert!(files.contains("let root = attachments_root()") && files.contains("files_in(&root, &own, paths)"));
    assert!(!files.contains("run_cwd(") && !files.contains("st.cwd"));
    // 갈라 온 Claude 채팅만 그 폴더 하나의 읽기를 더한다 — `--add-dir` + `Read(//…/**)`(쓰기 · 실행 도구는 `--tools` 에 없다)
    let prep = body_of(SRC, "fn prepare(");
    assert!(prep.contains("let attach_dir = if st.cwd.is_some() { attach_read(id) } else { None };"));
    assert!(prep.contains("a.extend([\"--add-dir\".to_string(), dir.clone()]);"));
    assert!(body_of(SRC, "fn attach_read(").contains("crate::orchestration::spawn::claude_read_rule(Path::new(&dir))"));
    assert_eq!(crate::side_chat::claude::TOOLS, "Read,Grep,Glob,WebSearch,WebFetch", "첨부 폴더 허용은 읽기뿐");
    // (5단계) 사람 글 앞의 **앱 고정 연결 머리글**도 이 몸에서만 붙는다 — 글 = 머리글(서버가 아는 연결 · 칩 이름 또는 거울 이름) + 사람 글,
    // 그 밖은 사람 글 그대로. 이름은 화면이 실어도 스트림은 서버 표의 것(`chat_token::links_of`)뿐이다.
    assert!(send.contains(
        "let text = if st.link_note { format!(\"{}{}\", link_header_now(&chat.id, b.link_names.as_ref()), b.text) } else { b.text.clone() };"
    ));
    // (2026-11-01) 다른 창에 보일 본문은 **사람 글 그대로**(머리글 없이) — 장부에 적을 뿐 stdin 에는 가지 않는다.
    assert!(send.contains("st.sent.push_back(Sent { client_id: b.client_id, text: b.text, files });"));
    let now = body_of(SRC, "fn link_header_now(");
    assert!(now.contains("crate::chat_token::links_of(chat)") && now.contains("link_display_name(hint, label.as_deref())"));
    assert_eq!(SRC.matches("link_header_now(&").count(), 1, "머리글을 붙이는 곳은 op_send 하나");
    assert_eq!(SRC.matches("event::link_header(").count(), 0, "조각은 link_headers 만 짓는다");
    assert_eq!(SRC.matches("event::link_headers(").count(), 1, "머리글을 짓는 곳은 link_header_now 하나");
    assert!(body_of(SRC, "fn link_header_now(").contains("crate::side_chat::event::link_headers(&pairs)"));
    // 결정은 둘 — 사람의 그 자리 결정(op `side_chat_decide`)과, 사람이 그 채팅에 정한 모드 · 허용 목록에 따라 서버가 대신 내는 **허용**
    // (`policy_answer` — 2026-11-20 · 늘 `Decision::Allow` · 글 없음). 대신 답할지는 `perm::answer_by` 하나가 정한다.
    assert_eq!(SRC.matches(".encode_decision(").count(), 2);
    assert!(body_of(SRC, "fn op_decide(").contains(".encode_decision(&b.request_id, decision, b.message.as_deref())"));
    let policy = body_of(SRC, "fn policy_answer(");
    assert!(policy.contains(".encode_decision(request_id, Decision::Allow, None)"));
    assert!(!policy.contains("Decision::Deny"));
    assert_eq!(SRC.matches("policy_answer(").count(), 3, "정의 + 부르는 곳 둘(on_event · answer_waiting)");
    assert_eq!(SRC.matches("perm::answer_by(").count(), 2, "판정은 on_event · answer_waiting 의 answer_by 하나");
    // 일반 채팅은 사람의 op 셋으로 바꾼다. 방과 일반 채팅 모두 허용 종류는 서버의 pending 에서만 읽는다.
    assert_eq!(SRC.matches("st.perm = next;").count(), 3);
    for f in ["fn op_decide(", "fn op_set_perm_mode(", "fn op_forget_allow("] {
        assert!(body_of(SRC, f).contains("st.perm = next;"), "{f}");
    }
    assert_eq!(SRC.matches("perm::remember(").count(), 1);
    assert!(body_of(SRC, "fn op_decide(").contains("let key = if b.remember { pending_key(&st, &b.request_id) } else { None };"));
    assert!(SRC.contains("\"side_chat_set_perm_mode\" => op_set_perm_mode(body(b)?)"));
    assert!(SRC.contains("\"side_chat_forget_allow\" => op_forget_allow(body(b)?)"));
    assert!(SRC.contains("\"side_chat_decide\" => op_decide(body(b)?)"));
    assert_eq!(SRC.matches("crate::chat_token::set_links(").count(), 1);
    assert!(body_of(SRC, "fn op_link(").contains("crate::chat_token::set_links(&b.chat, streams)"));
    assert!(SRC.contains("\"side_chat_link\" => op_link(body(b)?)"));
    assert_eq!(SRC.matches("crate::chat_token::issue(").count(), 1);
    assert!(body_of(SRC, "fn chat_mcp(").contains("crate::chat_token::issue(id, proc)"));
    // 강도 바꾸기(사람이 칩에서 고른 낱말)도 op `side_chat_set_effort` 의 몸에서만.
    assert_eq!(SRC.matches(".encode_set_effort(").count(), 1);
    assert!(body_of(SRC, "fn op_set_effort(").contains(".encode_set_effort(b.effort.as_deref())"));
    assert!(SRC.contains("\"side_chat_set_effort\" => op_set_effort(body(b)?)"));
    // (단계 1 — 공용 코어) 지은 걸음이 stdin 에 닿는 길은 코어의 `apply` 하나이고, 이 표가 그것을 부르는 곳은 사람의 op 다섯(글 · 끊기 · 모델 ·
    // 강도 · 결정)뿐이다. 코어 안에서 stdin 에 줄을 넣는 곳은 `apply`(걸음의 줄)와 띄울 때의 악수 둘뿐이고, 코어는 어댑터의 `encode_*` 를
    // 부르지 않는다(아래 훑기 — 코어 폴더는 빼지 않는다).
    // (판 48) 사람이 부른 압축 · 사람이 연 MCP 상태 · 설정 읽기도 그 op 몸에서만 — 서버는 스스로 압축하거나 읽지 않는다. 속도 등급은 stdin 을 짓지 않는다.
    assert_eq!(SRC.matches("chat_proc::apply(").count(), 10, "사람의 op 여덟 + 서버가 대신 낸 허용 하나 + 방 깨움 하나");
    assert!(body_of(SRC, "fn policy_answer(").contains("chat_proc::apply(chat, st, step)"));
    for f in ["fn op_send(", "fn op_interrupt(", "fn op_set_model(", "fn op_set_effort(", "fn op_decide(", "fn op_compact(", "fn op_mcp_status(", "fn op_cli_settings("] {
        assert_eq!(body_of(SRC, f).matches("chat_proc::apply(&*chat, &mut st, step)").count(), 1, "{f}");
    }
    for (call, f, op) in [
        (".encode_compact(instructions.as_deref())", "fn op_compact(", "\"side_chat_compact\" => op_compact(body(b)?)"),
        (".encode_mcp_status()", "fn op_mcp_status(", "\"side_chat_mcp_status\" => op_mcp_status(body(b)?)"),
        (".encode_cli_settings()", "fn op_cli_settings(", "\"side_chat_cli_settings\" => op_cli_settings(body(b)?)"),
        (".encode_set_tier(b.tier.as_deref())", "fn op_set_tier(", "\"side_chat_set_tier\" => op_set_tier(body(b)?)"),
    ] {
        let name = &call[..call.find('(').unwrap() + 1];
        assert_eq!(SRC.matches(name).count(), 1, "{name} 를 부르는 곳은 하나");
        assert!(body_of(SRC, f).contains(call), "{f}");
        assert!(SRC.contains(op), "{op}");
    }
    assert!(!body_of(SRC, "fn op_set_tier(").contains("chat_proc::apply("), "속도 등급은 stdin 을 짓지 않는다");
    for f in ["fn op_compact(", "fn op_mcp_status(", "fn op_cli_settings("] {
        assert!(!body_of(SRC, f).contains("spawn("), "{f} 띄우지 않는다");
    }
    assert_eq!(CORE_IO.matches(".stdin.send(").count(), 1);
    assert!(body_of(CORE_IO, "pub(crate) fn apply<").contains("if p.stdin.send(line).is_err() {"));
    assert_eq!(CORE_SPAWN.matches("= tx.send(").count(), 1, "stdin 쓰기 스레드로 가는 줄은 악수 하나");
    assert!(!CORE_SPAWN.contains("stdin.send("));
    assert!(CORE_SPAWN.contains("for line in adapter.handshake() {"));
    // 원격 띄우기도 같다 — 악수 하나만 전송기로 · 그 뒤의 줄은 `apply` 의 전송기 하나(inbox 쓰기 스레드가 번호 순서로 옮긴다)
    assert_eq!(CORE_REMOTE.matches("= tx.send(").count(), 1, "원격 inbox 로 가는 줄도 악수 하나");
    assert!(!CORE_REMOTE.contains("stdin.send("));
    assert!(body_of(CORE_REMOTE, "pub(crate) fn start_remote<").contains("for line in adapter.handshake() {"));
    for (name, src) in CORE {
        assert!(!src.contains(".encode_") && !src.contains("link_header"), "{name} 가 사람 글 · 결정을 짓는다");
    }
    for (name, src) in sources() {
        // (2단계 단계 2) 프로듀서 레지스트리도 같은 어댑터 얼굴로 사람 글 · 결정을 짓는다 — 그 판정은 `server::producer::tests` 의
        // `producer_stdin_only_human_or_wake`(전송기 하나 · 사람 op 에서만).
        // 채팅 타일 표의 판정은 `server::chat_tile::tests::chat_tile_stdin_only_human`.
        if name.starts_with("src/side_chat/")
            || name == "src/server/side_chat.rs"
            || name.starts_with("src/server/producer/")
            || name.starts_with("src/server/chat_tile/")
        {
            continue;
        }
        for bad in [
            "encode_user(", "encode_decision(", "encode_interrupt(", "encode_set_model(", "encode_set_effort(", "encode_compact(", "encode_mcp_status(",
            "encode_cli_settings(", "encode_set_tier(", "link_header(", "link_headers(",
        ] {
            assert!(!src.contains(bad), "{name} 가 {bad} 를 부른다");
        }
        // 일반 채팅의 연결 칩과 방의 서버 장부만 연결을 바꾼다.
        if name != "src/server/side_chat_room.rs" {
            assert!(!src.contains("send_room_wake("), "{name} 가 방 깨움을 보낸다");
        }
        if name != "src/chat_token.rs" {
            assert!(!src.contains("chat_token::set_room(") && !src.contains("chat_token::issue("), "{name} 가 채팅 토큰을 바꾼다");
            if name == "src/server/side_chat_room.rs" {
                assert_eq!(src.matches("chat_token::set_links(").count(), 1);
                assert!(body_of(&src, "fn sync_links(").contains("chat_token::set_links("));
            } else {
                assert!(!src.contains("chat_token::set_links("), "{name} 가 연결을 바꾼다");
            }
        }
        let mcp_or_orch = name.starts_with("src/mcp/")
            || name == "src/mcp.rs"
            || name.starts_with("src/orchestration/")
            || name == "src/orchestration.rs"
            || name == "src/server/orchestration_proxy.rs";
        let code: String = src.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
        if mcp_or_orch {
            // (7단계) v1 의 스트림 판정(`tile_env` 의 사이드 채팅 머리)을 걷어 **맨 낱말**로 막는다 — 코드에 `side_chat` 이 한 글자도 없다
            // (op 이름 · 서버 모듈 · 어댑터 · 저장 모두). 주석 줄의 설명은 괜찮다. MCP 가 아는 것은 채팅 토큰의 `Caller::SideChat` 뿐이다.
            assert!(!code.contains("side_chat"), "{name} 에 side_chat");
        }
        if name.starts_with("src/agent_mcp") {
            // (2026-10-25) 외부 MCP 목록은 설정 칸 `side_chat` · `side_chat_no_ask` 와 그 고르기(`side_chat_selected` · `side_chat_servers`)를
            // 갖는다 — 그래도 사이드 채팅 모듈 · op 는 모른다(부르는 쪽은 서버 표 하나).
            for bad in ["side_chat::", "server::side_chat", "\"side_chat_open", "\"side_chat_send", "\"side_chat_decide"] {
                assert!(!code.contains(bad), "{name} 가 사이드 채팅 모듈 · op({bad})를 안다");
            }
        }
    }
    // 승인 등급 프레임은 여전히 `ops_approve` 하나 — 사이드 채팅 결정은 쓰기 등급이다.
    use super::ipc::{frame, Grade};
    assert_eq!(frame::required_grade("side_chat_decide"), Some(Grade::Write));
    for op in ["side_chat_compact", "side_chat_set_tier", "side_chat_mcp_status", "side_chat_cli_settings"] {
        assert_eq!(frame::required_grade(op), Some(Grade::Write), "{op}");
        assert!(super::side_chat::is_side_chat_op(op), "{op}");
    }
}

/// 사이드 채팅 파일 첨부(판 32) — 채팅 자기 폴더의 `attachments` 가 링크(정션)나 파일이면 쓰지 않는다(밖으로 새지 않게). 정션을 만드는 데
/// `cmd` 가 필요해 여기 둔다(`side_chat.rs` 안에는 프로세스를 띄우는 글자가 없어야 한다 — `side_chat_spawns_only_from_the_send_op`).
#[test]
fn files_refuse_a_linked_destination() {
    let base = std::env::temp_dir().join(format!("aynx-sidechat-dest-{}", crate::token::generate_token().unwrap()));
    let root = base.join("attachments");
    let dir = root.join("c".repeat(64));
    let cwd = base.join("chat");
    let elsewhere = base.join("elsewhere");
    for d in [&dir, &cwd, &elsewhere] {
        std::fs::create_dir_all(d).unwrap();
    }
    let f = dir.join("a.txt");
    std::fs::write(&f, b"a").unwrap();
    let s = |p: &Path| p.to_string_lossy().into_owned();
    let link = cwd.join("attachments");
    #[cfg(windows)]
    {
        let st = std::process::Command::new("cmd")
            .args(["/d", "/c", "mklink", "/J"])
            .arg(&link)
            .arg(&elsewhere)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(st.success(), "mklink /J");
    }
    #[cfg(not(windows))]
    std::os::unix::fs::symlink(&elsewhere, &link).unwrap();
    assert!(super::side_chat::files_in(&root, &cwd, &[s(&f)]).unwrap_err().message.contains("[file-dest]"));
    assert_eq!(std::fs::read_dir(&elsewhere).unwrap().count(), 0, "링크 너머에 쓰지 않는다");
    #[cfg(windows)]
    std::fs::remove_dir(&link).unwrap();
    #[cfg(not(windows))]
    std::fs::remove_file(&link).unwrap();
    // 같은 이름의 파일이 있어도 쓰지 않는다
    std::fs::write(&link, b"x").unwrap();
    assert!(super::side_chat::files_in(&root, &cwd, &[s(&f)]).unwrap_err().message.contains("[file-dest]"));
    std::fs::remove_dir_all(base).unwrap();
}

/// 설계 2절 `side_chat_env_uses_tile_scrub` — 사이드 채팅 CLI 의 환경은 헤드리스 턴과 같은 `turn::headless_env`(= `pty::scrub_env_names`
/// 공용 정화)에서만 짓고, 생성은 그 환경을 그대로 넘긴다(허용 목록 · 따로 고른 이름 없음).
#[test]
fn side_chat_env_uses_tile_scrub() {
    let prep = body_of(SRC, "fn prepare(");
    assert_eq!(prep.matches("turn::headless_env(").count(), 1);
    assert!(prep.contains("let env = turn::headless_env(std::env::vars(), &add);"));
    assert_eq!(SRC.matches("headless_env(").count(), 1, "환경을 짓는 곳은 하나");
    assert!(!SRC.contains("env_clear") && !SRC.contains("std::env::set_var"));
    // (단계 1) 코어는 주인이 지은 환경(`Launch.env`)을 그대로 넘긴다 — 고치거나 더하지 않는다.
    for (name, src) in CORE {
        for bad in ["headless_env(", "env_clear", "set_var", "std::env::vars", ".env.push", ".env.extend"] {
            assert!(!src.contains(bad), "{name}: {bad}");
        }
    }
    assert_eq!(CORE_SPAWN.matches("l.env").count(), 1, "환경은 생성에 그대로 하나");
    // 원격 띄우기의 환경은 주인이 지은 `env` 파일 글자 그대로 — 그 글자를 짓는 곳은 채팅 타일의 `prepare_remote` 하나다.
    assert_eq!(CORE_REMOTE.matches("l.env").count(), 1, "원격 환경도 그대로 하나");
    let launch = std::fs::read_to_string("src/server/chat_tile/launch.rs").unwrap().replace("\r\n", "\n");
    assert_eq!(body_of(&launch, "pub(super) fn prepare_remote(").matches("remote_chat::env_body(").count(), 1);
    let bodies: Vec<String> = sources().into_iter().filter(|(_, s)| s.contains("env_body(")).map(|(n, _)| n).collect();
    assert_eq!(bodies, vec!["src/remote_chat.rs".to_string(), "src/server/chat_tile/launch.rs".to_string()]);
    let tile_remote = std::fs::read_to_string("src/server/chat_tile/remote.rs").unwrap();
    for bad in ["headless_env(", "set_var", "std::env::vars", "env_clear"] {
        assert!(!tile_remote.contains(bad), "chat_tile/remote.rs: {bad}");
    }
    // 공용 정화가 실제로 걷는다(Aynx 토큰 · 세션 표지 — 대소문자 무관).
    let mut inherited: Vec<(String, String)> =
        crate::pty::scrub_env_names().map(|n| (n.to_ascii_lowercase(), "inherited".to_string())).collect();
    inherited.push(("CLAUDE_CONFIG_DIR".into(), "keep".into()));
    let env = crate::orchestration::turn::headless_env(inherited, &[]);
    assert!(env.iter().all(|(_, v)| v != "inherited"));
    assert!(env.iter().any(|(k, v)| k == "CLAUDE_CONFIG_DIR" && v == "keep"));
}

/// (2026-10-25) **외부 MCP 목록은 프런트가 못 끼운다** — 사이드 채팅 op 몸(`*Body`)에 서버 · 명령 · URL 칸이 없고(모르는 칸은 버려진다),
/// 띄울 때의 목록은 [`prepare`] 가 저장된 설정에서 읽는 것(`agent_mcp::side_chat_servers`) 하나뿐이며, GUI 프록시(Tauri 명령)도 그 칸을 싣지
/// 않는다. 실린 것 = Aynx 채팅 서버 + 사람이 설정에서 사이드 채팅을 고른 외부 서버(Claude `--strict-mcp-config` 그대로).
#[test]
fn side_chat_ops_take_no_server_list() {
    let mut bodies = Vec::new();
    for (at, _) in SRC.match_indices("\nstruct ") {
        let rest = &SRC[at + 1..];
        let name = rest["struct ".len()..].split(|c: char| !c.is_alphanumeric()).next().unwrap();
        if name.ends_with("Body") {
            bodies.push(&rest[..rest.find("\n}").unwrap()]);
        }
    }
    assert!(bodies.len() >= 8, "op 몸을 다 찾았다: {}", bodies.len());
    for b in &bodies {
        for bad in ["McpServer", "mcp_servers", "servers", "command", "url", "headers", "env"] {
            assert!(!b.contains(bad), "op 몸에 {bad}: {b}");
        }
    }
    assert_eq!(SRC.matches("agent_mcp::side_chat_servers(").count(), 1, "설정을 읽는 곳은 하나");
    assert!(body_of(SRC, "fn picked_servers(").contains("crate::agent_mcp::side_chat_servers(Some(cwd))"));
    assert_eq!(SRC.matches("external_mcp(").count(), 2, "정의 + prepare 의 부르기 하나");
    assert!(body_of(SRC, "fn prepare(").contains("let ext = external_mcp(st.cli, &cwd_s, &user_names.names, &mut notices);"));
    assert!(include_str!("../side_chat/claude.rs").contains("\"--strict-mcp-config\","), "사용자 CLI 설정의 서버는 싣지 않는다");
    let proxy = include_str!("side_chat_proxy.rs");
    for bad in ["McpServer", "mcp_servers", "agent_mcp"] {
        assert!(!proxy.contains(bad), "GUI 프록시가 {bad} 를 싣는다");
    }
}

/// Claude 지침 파일은 늘 선다 — 맨 앞이 답변 지침 · 그다음 검색 지침(고정 글), 그 뒤에 있으면 CLAUDE.md 둘. Codex 에는 전역 CLAUDE.md 를
/// 싣지 않는다. 답변 지침은 사이드 채팅에만 — 프로듀서 지침 길에는 없다.
#[test]
fn side_chat_instructions_always_carry_search_guide() {
    use crate::side_chat::{fixed_guide, ANSWER_GUIDE, SEARCH_GUIDE};
    let ins = body_of(SRC, "fn instructions(");
    assert!(ins.contains("turn::instructions_text(&crate::side_chat::fixed_guide(), None, &docs)"));
    assert!(SRC.contains("let guide = character.unwrap_or_else(|| instructions(&root));"));
    assert!(SRC.contains("let append = Some(spot.write(\"instructions.md\", &guide)"));
    let body = crate::orchestration::turn::instructions_text(&fixed_guide(), None, &[("Global CLAUDE.md", "G")]).unwrap();
    assert!(body.starts_with(ANSWER_GUIDE) && body.ends_with("G\n\n"), "{body}");
    let (a, s) = (body.find("Answering (Aynx side chat):").unwrap(), body.find("Web search (Aynx side chat):").unwrap());
    assert!(a < s, "답변 지침이 검색 지침 앞");
    assert!(SEARCH_GUIDE.lines().count() <= 10 && ANSWER_GUIDE.lines().count() <= 8, "짧게");
    // 범용 글 — 직업 · OS 를 가정하지 않는다(2026-11-01 사용자)
    for bad in ["Windows", "Linux", "macOS", "developer", "engineer", "PowerShell"] {
        assert!(!ANSWER_GUIDE.contains(bad), "{bad}");
    }
    // 프로듀서 지침에는 답변 지침이 실리지 않는다(Claude 지침 파일 · Codex `developerInstructions` 둘 다 `album_instructions` 가 짓는다)
    let launch = include_str!("producer/launch.rs");
    assert!(!launch.contains("ANSWER_GUIDE") && !launch.contains("fixed_guide"), "프로듀서에 답변 지침");
    // 출처는 뒷받침하는 문장 · 문단 바로 뒤의 괄호 링크(사이트 · 문서 이름) — 키워드 링크는 그 링크가 이야기 대상일 때만(2026-11-01)
    assert!(SEARCH_GUIDE.contains("in parentheses right after the sentence"));
    assert!(SEARCH_GUIDE.contains("([A](url1), [B](url2))"));
    assert!(SEARCH_GUIDE.contains("Link a word itself only when"));
    assert!(!SEARCH_GUIDE.contains("key term itself"));
    assert!(!crate::side_chat::SEARCH_GUIDE.contains("right next to the claims"));
    assert!(!include_str!("../side_chat/codex.rs").contains("CLAUDE.md\""), "Codex 에는 CLAUDE.md 를 싣지 않는다");
}

/// 사람의 사이드 채팅 지침(`sidechat/CLAUDE.md`) — 세션 서버가 파일을 직접 읽어 두 CLI 에 싣는다: Claude 는 지침 파일의 문서 절, Codex 는
/// 고정 지침 뒤 `developerInstructions`. op 몸 · 프록시는 그 글을 나르지 않는다.
#[test]
fn side_chat_person_instructions_from_file_for_both_clis() {
    use crate::side_chat::{codex_instructions, fixed_guide};
    assert!(body_of(SRC, "fn instructions(").contains("read_capped(&root.join(store::INSTRUCTIONS_FILE))"));
    assert!(body_of(SRC, "fn prepare(").contains("let person = read_capped(&root.join(store::INSTRUCTIONS_FILE));"));
    assert!(body_of(SRC, "fn prepare(").contains("codex::Codex::new(&o).person_instructions(person.as_deref())"));
    assert!(!include_str!("side_chat_proxy.rs").contains("INSTRUCTIONS_FILE"), "GUI 프록시가 지침을 나른다");
    // 순수 — 비었으면 고정 지침만 · 있으면 머리 + 정화한 본문 · 상한에서 자른다
    assert_eq!(codex_instructions(None), fixed_guide());
    assert_eq!(codex_instructions(Some(" \n ")), fixed_guide());
    let s = codex_instructions(Some("Be brief.\r\nKorean.\u{7}"));
    assert_eq!(s, format!("{}\n\nSide chat instructions (from the person):\nBe brief.\nKorean.", fixed_guide()));
    let big = "가".repeat(crate::orchestration::turn::INSTRUCTIONS_DOC_MAX);
    let cut = codex_instructions(Some(&big));
    assert!(cut.ends_with("(truncated)") && cut.len() < fixed_guide().len() + crate::orchestration::turn::INSTRUCTIONS_DOC_MAX + 100);
}

/// 사이드 채팅 op 는 모두 등급 표에 있고(attach · list = 읽기, 나머지 = 쓰기), 서버 표의 갈래와 맞는다.
#[test]
fn side_chat_ops_have_grades() {
    use super::ipc::{frame, Grade};
    for op in [
        "side_chat_room_list", "side_chat_room_get", "side_chat_room_create", "side_chat_room_update",
        "side_chat_room_delete", "side_chat_room_send", "side_chat_room_stop", "side_chat_room_new_talk", "side_chat_room_mark_read",
        "side_chat_room_link_tiles", "side_chat_room_set_tile_summary", "side_chat_room_set_tile_delegation", "side_chat_room_dispatch_decide",
        "side_chat_default_perm_get", "side_chat_default_perm_set", "side_chat_room_set_perm_mode", "side_chat_room_forget_allow",
    ] {
        let grade = if matches!(op, "side_chat_room_list" | "side_chat_room_get" | "side_chat_default_perm_get") { Grade::Read } else { Grade::Write };
        assert_eq!(frame::required_grade(op), Some(grade));
        assert!(super::side_chat_room::is_room_op(op));
    }
    for op in ["side_chat_attach", "side_chat_list"] {
        assert_eq!(frame::required_grade(op), Some(Grade::Read), "{op}");
        assert!(super::side_chat::is_side_chat_op(op));
    }
    for op in [
        "side_chat_open",
        "side_chat_send",
        "side_chat_interrupt",
        "side_chat_set_model",
        "side_chat_set_effort",
        "side_chat_decide",
        "side_chat_close",
        "side_chat_link",
        "side_chat_seen",
        "side_chat_set_perm_mode",
        "side_chat_forget_allow",
        "side_chat_compact",
        "side_chat_set_tier",
        "side_chat_mcp_status",
        "side_chat_cli_settings",
    ] {
        assert_eq!(frame::required_grade(op), Some(Grade::Write), "{op}");
        assert!(super::side_chat::is_side_chat_op(op));
        assert!(SRC.contains(&format!("\"{op}\" =>")), "{op} 의 갈래");
    }
}

// ---------------------------------------------------------------------------
// 가짜 CLI
// ---------------------------------------------------------------------------

/// 이 환경이 있을 때만 [`fake_cli`] 가 가짜 Claude 로 돈다.
pub(super) const FAKE_ENV: &str = "AYNX_TEST_SIDE_CHAT_FAKE";
/// 이 환경이 있으면 가짜 CLI 가 받은 stdin 줄을 그 파일에 덧붙인다(5단계 — 연결 머리글 시험).
pub(super) const STDIN_LOG_ENV: &str = "AYNX_TEST_SIDE_CHAT_STDIN";
/// 이 환경이 있으면 가짜 CLI 가 띄워진 폴더(cwd)를 그 파일에 적는다(6단계 — 갈라 오기 시험).
pub(super) const CWD_LOG_ENV: &str = "AYNX_TEST_SIDE_CHAT_CWD";
/// 이 환경이 있으면 둘째 글의 권한 요청이 `WebFetch` 대신 `Read` 다(프로듀서 단계 5 — 카드 · 결정 1회 시험).
const PERM_READ_ENV: &str = "AYNX_TEST_SIDE_CHAT_PERM_READ";
/// 이 환경(Claude 기록 루트)이 있으면 가짜 CLI 가 대화 되감기 답 뒤에 `proj-dir/*.jsonl` 에 되감기 표지를 덧붙인다.
pub(super) const REWIND_MARK_ENV: &str = "AYNX_TEST_CHAT_TILE_REWIND_MARK";
/// 이 파일이 있으면 가짜 CLI 가 준비 전에 끝 코드 1 로 끝난다 — 내용이 `resume` 이면 이어받을 때만, `all` 이면 늘.
const FAULT_ENV: &str = "AYNX_TEST_SIDE_CHAT_FAULT";
/// 이 폴더에 캐릭터 id 이름의 파일이 있는 동안 그 멤버는 답하지 않는다.
const HOLD_ENV: &str = "AYNX_TEST_SIDE_CHAT_HOLD";
/// 다시 띄울 때 고르는 시험 이름(libtest `--exact`).
pub(super) const FAKE_TEST: &str = "server::tests_side_chat::fake_cli";
const CLAUDE_FIX: &str = include_str!("../side_chat/fixtures/claude-2.1.309.jsonl");
/// 실측 2.1.332 `get_settings` 답(첫 줄 — `effective` · `sources` 에 `SECRET` 값).
const CLAUDE_SETTINGS: &str = include_str!("../side_chat/fixtures/claude-2.1.332-settings.jsonl");

/// 가짜 Claude(`-p` stream-json) — stdin 줄마다 길이를 stderr 로 되돌리고(메아리), 재료의 줄을 낸다:
/// `initialize` → 답(0줄 — 요청 id 를 받은 것으로) · 글 1 → 글만 턴(1–11) · 글 2 → WebFetch 권한 요청(12–20)에서 답을 기다려 **허용**이면
/// 나머지(21–33) · 글 3 → 턴 시작(56–62)에서 끊기 제어 요청을 기다려 답 + 끊긴 끝(64–69) · 글 4 → 권한 요청(12–20)을 낸 채 끝 코드 3.
/// stdin EOF 면 0.
#[test]
fn fake_cli() {
    if std::env::var_os(FAKE_ENV).is_none() {
        return;
    }
    std::process::exit(run_fake());
}

fn run_fake() -> i32 {
    use std::io::{BufRead, Write};
    let fix: Vec<&str> = CLAUDE_FIX.lines().filter(|l| !l.trim().is_empty()).collect();
    let stdin = std::io::stdin();
    let mut input = stdin.lock().lines();
    let mut out = std::io::stdout().lock();
    let mut emit = |lines: &[&str]| {
        for l in lines {
            let _ = writeln!(out, "{l}");
        }
        let _ = out.flush();
    };
    let next = |input: &mut std::io::Lines<std::io::StdinLock<'_>>| -> Option<serde_json::Value> {
        let line = input.next()?.ok()?;
        eprintln!("stdin {} byte(s)", line.len());
        // (5단계 시험) 받은 줄을 그대로 적는다 — 연결 머리글이 사람 글 앞에 붙었는지 본다.
        if let Some(p) = std::env::var_os(STDIN_LOG_ENV) {
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
                let _ = writeln!(f, "{line}");
            }
        }
        serde_json::from_str(&line).ok()
    };
    // (6단계 시험) 띄워진 폴더를 적는다 — 갈라 온 채팅이 그 대화의 기록된 cwd 에서 도는지 본다.
    if let (Some(p), Ok(cwd)) = (std::env::var_os(CWD_LOG_ENV), std::env::current_dir()) {
        let _ = std::fs::write(p, cwd.to_string_lossy().as_bytes());
    }
    if let Some(fault) = std::env::var_os(FAULT_ENV).and_then(|p| std::fs::read_to_string(p).ok()) {
        if fault == "all" || std::env::var_os(super::side_chat::FAKE_RESUMED_ENV).is_some() {
            return 1;
        }
    }
    let mut turn = 0;
    while let Some(v) = next(&mut input) {
        match (v["type"].as_str(), v["request"]["subtype"].as_str()) {
            (Some("control_request"), Some("initialize")) => {
                let id = v["request_id"].as_str().unwrap_or("");
                emit(&[&fix[0].replace("\"request_id\":\"r1\"", &format!("\"request_id\":\"{id}\""))]);
            }
            // (채팅 타일 되감기 시험) 실측 답의 꼴 — 파일 미리 보기는 cwd 안 파일 하나
            (Some("control_request"), Some(kind @ ("rewind_files" | "rewind_conversation"))) => {
                let id = v["request_id"].as_str().unwrap_or("");
                let cwd = std::env::current_dir().map(|d| d.to_string_lossy().into_owned()).unwrap_or_default();
                let body = match (kind, v["request"]["dry_run"] == true) {
                    ("rewind_files", true) => serde_json::json!({"canRewind": true, "filesChanged": [format!("{cwd}\\a.txt")], "insertions": 1, "deletions": 1}),
                    ("rewind_files", false) => serde_json::json!({"canRewind": true, "skippedLinks": 0}),
                    _ => serde_json::json!({"rewound": true, "targetMessageUuid": v["request"]["target_message_uuid"], "prefillText": "x", "precedingAssistantUuid": null}),
                };
                let ok = serde_json::json!({"type": "control_response", "response": {"subtype": "success", "request_id": id, "response": body}});
                emit(&[&ok.to_string()]);
                if kind == "rewind_conversation" {
                    late_rewind_mark(v["request"]["target_message_uuid"].as_str().unwrap_or(""));
                }
            }
            // (판 48 설정 읽기 시험) 실측 답 · 진짜 CLI 처럼 조금 늦게 — 기다리는 동안의 둘째 읽기를 본다
            (Some("control_request"), Some("get_settings")) => {
                let id = v["request_id"].as_str().unwrap_or("");
                std::thread::sleep(std::time::Duration::from_millis(500));
                emit(&[&CLAUDE_SETTINGS.lines().next().unwrap_or("").replace("\"RID\"", &format!("\"{id}\""))]);
            }
            // 방 요약은 권한 카드를 요청하는 두 번째 턴 견본과 별개다.
            (Some("user"), _) if v["message"]["content"].as_str().is_some_and(|s| s.starts_with("[aynx-tile-done ")) => {
                emit(&fix[1..=11]);
            }
            (Some("user"), _) => {
                turn += 1;
                if let (Some(dir), Ok(cwd)) = (std::env::var_os(HOLD_ENV), std::env::current_dir()) {
                    let cwd = cwd.to_string_lossy().into_owned();
                    let held = || std::fs::read_dir(&dir).into_iter().flatten().flatten().any(|e| cwd.contains(&*e.file_name().to_string_lossy()));
                    while held() {
                        std::thread::sleep(std::time::Duration::from_millis(10));
                    }
                }
                match turn {
                    1 => emit(&fix[1..=11]),
                    2 => {
                        // (프로듀서 단계 5 시험) 권한 요청을 `Read` 로 — 프로듀서 정책 감싸개가 카드로 세우는 요청(결정 1회 시험)
                        if std::env::var_os(PERM_READ_ENV).is_some() {
                            let lines: Vec<String> = fix[12..=20].iter().map(|l| l.replace("\"tool_name\":\"WebFetch\"", "\"tool_name\":\"Read\"")).collect();
                            emit(&lines.iter().map(String::as_str).collect::<Vec<_>>());
                        } else {
                            emit(&fix[12..=20]);
                        }
                        let ans = next(&mut input).unwrap_or_default();
                        if ans["response"]["response"]["behavior"] != "allow" {
                            return 9;
                        }
                        emit(&fix[21..=33]);
                    }
                    3 => {
                        emit(&fix[56..=62]);
                        let req = next(&mut input).unwrap_or_default();
                        if req["request"]["subtype"] != "interrupt" {
                            return 8;
                        }
                        let id = req["request_id"].as_str().unwrap_or("");
                        let ok = serde_json::json!({"type": "control_response", "response": {"subtype": "success", "request_id": id}});
                        emit(&[&ok.to_string()]);
                        emit(&fix[64..=69]);
                    }
                    _ => {
                        emit(&fix[12..=20]);
                        return 3;
                    }
                }
            }
            _ => {}
        }
    }
    0
}

/// (채팅 타일 되감기 시험) 진짜 CLI 처럼 답 **뒤에** 기록에 표지를 덧붙인다 — `<루트>/mark-delay.txt` 가 늦출 ms(없으면 0) · `never` 면 쓰지 않는다.
fn late_rewind_mark(cut: &str) {
    let Some(root) = std::env::var_os(REWIND_MARK_ENV).map(std::path::PathBuf::from) else { return };
    let delay = std::fs::read_to_string(root.join("mark-delay.txt")).unwrap_or_default();
    let delay = delay.trim();
    if delay == "never" {
        return;
    }
    let ms: u64 = delay.parse().unwrap_or(0);
    let mark = serde_json::json!({"type": "last-prompt", "leafUuid": null, "rewound": true, "cutUuid": cut}).to_string();
    std::thread::spawn(move || {
        use std::io::Write;
        std::thread::sleep(std::time::Duration::from_millis(ms));
        for e in std::fs::read_dir(root.join("proj-dir")).into_iter().flatten().flatten() {
            if e.path().extension().is_some_and(|x| x == "jsonl") {
                if let Ok(mut f) = std::fs::OpenOptions::new().append(true).open(e.path()) {
                    let _ = writeln!(f, "{mark}");
                }
            }
        }
    });
}

// ---------------------------------------------------------------------------
// 통합 — 서버 · 파이프 · 가짜 CLI
// ---------------------------------------------------------------------------

#[cfg(windows)]
mod live {
    use super::super::ipc::frame::{self, code};
    use super::super::ipc::{BoxStream, Frame, Grade};
    use super::super::side_chat::{self, FakeCli, EVENT};
    use super::super::tests::live::{config, connect_retry, err_code, hello, ok_body, post_mcp, test_pipe, SESSION_STATE};
    use super::super::{os, serve};
    use super::{CWD_LOG_ENV, FAKE_ENV, FAKE_TEST, STDIN_LOG_ENV};
    use serde_json::{json, Value};
    use std::collections::VecDeque;
    use std::time::Duration;

    fn scratch(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("aynx-sidechat-srv-{tag}-{}-{}", std::process::id(), serve::now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn fake(root: &std::path::Path) {
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        side_chat::set_fake_for_test(Some(FakeCli {
            exe,
            args: [FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
            env: vec![(FAKE_ENV.into(), "1".into())],
            root: root.to_path_buf(),
            mcp_port: None,
            conv_roots: Vec::new(),
        }));
    }

    /// 사이드 채팅 사건을 모으는 클라이언트 — 응답을 기다리는 동안 온 사건도 줄에 넣는다.
    struct Client {
        s: BoxStream,
        evs: VecDeque<Value>,
        /// 완료 확인 방송(`side-chat-seen`) — 답보다 먼저 올 수 있어 `call` 이 모은다.
        seen: VecDeque<Value>,
        id: u64,
    }

    impl Client {
        async fn connect(pipe: &str) -> Client {
            let (s, _) = connect_retry(pipe).await;
            let mut c = Client { s, evs: VecDeque::new(), seen: VecDeque::new(), id: 0 };
            ok_body(c.call(Grade::Read, "hello", hello(7, frame::PROTOCOL_MAX)).await);
            c
        }

        async fn read(&mut self) -> Frame {
            tokio::time::timeout(Duration::from_secs(30), frame::read_frame(&mut self.s))
                .await
                .expect("30초 안에 프레임이 없다")
                .unwrap()
                .expect("연결이 닫혔다")
        }

        async fn call(&mut self, kind: Grade, op: &str, body: Value) -> Frame {
            self.id += 1;
            frame::write_frame(&mut self.s, &Frame::Request { id: self.id, kind, op: op.into(), body }).await.unwrap();
            loop {
                match self.read().await {
                    Frame::Event { name, body, .. } => {
                        if name == EVENT {
                            self.evs.push_back(body);
                        } else if name == side_chat::SEEN_EVENT {
                            self.seen.push_back(body);
                        }
                    }
                    f => return f,
                }
            }
        }

        async fn ok(&mut self, kind: Grade, op: &str, body: Value) -> Value {
            ok_body(self.call(kind, op, body).await)
        }

        /// 실패 문구(코드는 `side-chat`).
        async fn err(&mut self, kind: Grade, op: &str, body: Value) -> String {
            match self.call(kind, op, body).await {
                Frame::Response { ok: false, error: Some(e), .. } => e.message,
                other => panic!("실패가 아님: {other:?}"),
            }
        }

        /// 그 채팅의 사건을 `stop(ev)` 이 참일 때까지 모은다(마지막 것 포함).
        async fn until(&mut self, chat: &str, stop: impl Fn(&Value) -> bool) -> Vec<Value> {
            let mut got = Vec::new();
            loop {
                let body = match self.evs.pop_front() {
                    Some(b) => b,
                    None => match self.read().await {
                        Frame::Event { name, body, .. } if name == EVENT => body,
                        _ => continue,
                    },
                };
                if body["chat"] != chat {
                    continue;
                }
                let done = stop(&body["ev"]);
                got.push(body);
                if done {
                    return got;
                }
            }
        }
    }

    fn t(ev: &Value) -> &str {
        ev["t"].as_str().unwrap_or("")
    }

    /// 사건 번호는 채팅마다 빈틈 없이 1씩 · 세대 · 보는 창들은 그대로.
    fn check_run(evs: &[Value], last_seq: &mut u64, epoch: u64, windows: &[&str]) {
        for e in evs {
            let seq = e["seq"].as_u64().unwrap();
            assert_eq!(seq, *last_seq + 1, "빈틈: {e}");
            *last_seq = seq;
            assert_eq!(e["epoch"], epoch, "{e}");
            assert_eq!(e["windows"], json!(windows), "보는 창에만: {e}");
        }
    }

    fn kinds(evs: &[Value]) -> Vec<String> {
        evs.iter().map(|e| t(&e["ev"]).to_string()).collect()
    }

    /// 띄우기(첫 보내기) → 악수 · 준비 → 글 턴(조각 모으기) → 낡은 세대 거절 → 권한 요청 · 다시 붙기 스냅숏 · 사람의 허용 → 끊기 →
    /// 권한 요청을 둔 채 프로세스가 죽음(`by: closed` · `exited`) → 다시 보내면 새 세대 → F5(떼어 둠 · 다시 붙기) → 연결 끊김 TTL 닫기 →
    /// [모든 세션 종료] → 서버 끝. 진짜 CLI · 모델 호출 없음(가짜 CLI).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn side_chat_process_lifecycle_with_fake_cli() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("life");
        fake(&root);
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        let chat = "sc0001";

        // ── 열기 = 뜻만(띄우지 않음) · 등급 · 거절 ──
        let open = json!({ "chat": chat, "cli": "claude", "model": "haiku", "mode": { "kind": "fresh" }, "window": "main" });
        assert_eq!(err_code(a.call(Grade::Read, "side_chat_open", open.clone()).await), code::GRADE_MISMATCH);
        let snap = a.ok(Grade::Write, "side_chat_open", open.clone()).await;
        assert_eq!((snap["epoch"].as_u64(), snap["status"].as_str(), snap["seq"].as_u64()), (Some(0), Some("stopped"), Some(0)));
        assert!(!root.join(".run").exists() || std::fs::read_dir(root.join(".run")).unwrap().next().is_none(), "열기는 아무것도 띄우지 않는다");
        let mut fork = open.clone();
        fork["chat"] = json!("sc0002");
        fork["mode"] = json!({ "kind": "fork", "from": "11111111-2222-4333-8444-000000000001" });
        assert!(a.err(Grade::Write, "side_chat_open", fork).await.contains("[conversation-not-found]"), "가짜 색인이 비었다");
        let mut bad = open.clone();
        bad["chat"] = json!("../x");
        assert!(a.err(Grade::Write, "side_chat_open", bad).await.contains("[bad-chat]"));
        let mut badm = open.clone();
        badm["model"] = json!("haiku --dangerously");
        assert!(a.err(Grade::Write, "side_chat_open", badm).await.contains("[bad-model]"));
        // 빈 모델 = CLI 기본(4단계 칩) — 받는다(다른 채팅 · 곧바로 닫음)
        let mut dflt = open.clone();
        dflt["chat"] = json!("sc0003");
        dflt["model"] = json!("");
        assert_eq!(a.ok(Grade::Write, "side_chat_open", dflt).await["model"].as_str(), Some(""));
        assert_eq!(a.ok(Grade::Write, "side_chat_close", json!({ "chat": "sc0003" })).await, true);
        let listed = a.ok(Grade::Read, "side_chat_list", json!({})).await;
        assert_eq!(listed.as_array().unwrap().len(), 1);

        // ── 첫 보내기 = 띄우기 → 준비 → 글 턴 ──
        let mut seq = 0u64;
        let r = a.ok(Grade::Write, "side_chat_send", json!({ "chat": chat, "epoch": 0, "text": "hello", "clientId": "c1" })).await;
        let e1 = r["epoch"].as_u64().unwrap();
        assert!(e1 > 0, "세대는 서버 전역 ProcId — 0(없음)이 아니다");
        let evs = a.until(chat, |e| t(e) == "turnEnded").await;
        check_run(&evs, &mut seq, e1, &["main"]);
        let k = kinds(&evs);
        assert_eq!(&k[..3], ["ready", "turnStarted", "userAccepted"], "{k:?}");
        assert_eq!(evs[0]["ev"]["version"], "2.1.309");
        assert_eq!(evs[2]["ev"]["clientId"], "c1");
        // 사람이 보낸 본문이 얹혀 온다(다른 창이 곧바로 그린다 — 그림이 없으면 `files` 칸 없음)
        assert_eq!(evs[2]["ev"]["text"], "hello");
        assert!(evs[2]["ev"].get("files").is_none());
        assert!(k.contains(&"text".to_string()) && k.contains(&"textDelta".to_string()), "{k:?}");
        assert_eq!(evs.last().unwrap()["ev"]["outcome"], "ok");

        // ── 완료 확인 공유(판 31) — 다른 세대 · 아직 없는 번호 · 없는 채팅은 방송하지 않고, 턴 끝 번호면 `side-chat-seen{chat, epoch, seq}` 하나
        // (몸은 그 셋뿐 · 표는 그대로) ──
        let end = evs.last().unwrap()["seq"].as_u64().unwrap();
        for (c, ep, sq) in [(chat, e1 + 1000, end), (chat, e1, end + 1000), ("sc9999", e1, end)] {
            let r = a.ok(Grade::Write, "side_chat_seen", json!({ "chat": c, "epoch": ep, "seq": sq })).await;
            assert_eq!(r["sent"], false, "{c} {ep} {sq}");
        }
        assert_eq!(err_code(a.call(Grade::Read, "side_chat_seen", json!({ "chat": chat, "epoch": e1, "seq": end })).await), code::GRADE_MISMATCH);
        assert!(a.seen.is_empty(), "낡은 확인은 방송하지 않는다: {:?}", a.seen);
        assert_eq!(a.ok(Grade::Write, "side_chat_seen", json!({ "chat": chat, "epoch": e1, "seq": end })).await["sent"], true);
        let seen = loop {
            if let Some(b) = a.seen.pop_front() {
                break b;
            }
            match a.read().await {
                Frame::Event { name, body, .. } if name == side_chat::SEEN_EVENT => break body,
                Frame::Event { name, body, .. } if name == EVENT => a.evs.push_back(body),
                _ => {}
            }
        };
        assert_eq!(seen, json!({ "chat": chat, "epoch": e1, "seq": end }));

        // ── 낡은 세대 ──
        let stale = a.err(Grade::Write, "side_chat_send", json!({ "chat": chat, "epoch": 0, "text": "x" })).await;
        assert!(stale.contains("[stale-chat]"), "{stale}");

        // ── 권한 요청 → 다시 붙기(새 창) 스냅숏 → 사람의 허용 ──
        a.ok(Grade::Write, "side_chat_send", json!({ "chat": chat, "epoch": e1, "text": "fetch it", "clientId": "c2" })).await;
        let evs = a.until(chat, |e| t(e) == "permission").await;
        check_run(&evs, &mut seq, e1, &["main"]);
        let req = evs.last().unwrap()["ev"]["requestId"].as_str().unwrap().to_string();
        assert_eq!(evs.last().unwrap()["ev"]["toolName"], "WebFetch");
        let snap = a.ok(Grade::Read, "side_chat_attach", json!({ "chat": chat, "window": "main2" })).await;
        assert_eq!((snap["status"].as_str(), snap["leaseEpoch"].as_u64()), (Some("running"), Some(2)));
        assert_eq!(snap["pending"].as_array().unwrap().len(), 1);
        assert_eq!(snap["pending"][0]["requestId"], req.as_str());
        assert!(!snap["liveTurn"].as_array().unwrap().is_empty());
        assert!(snap["seq"].as_u64().unwrap() >= seq);
        let unknown = a
            .err(Grade::Write, "side_chat_decide", json!({ "chat": chat, "epoch": e1, "requestId": "nope", "decision": "allow" }))
            .await;
        assert!(unknown.contains("[unknown-request]"));
        a.ok(Grade::Write, "side_chat_decide", json!({ "chat": chat, "epoch": e1, "requestId": req, "decision": "allow" })).await;
        let evs = a.until(chat, |e| t(e) == "turnEnded").await;
        let resolved = evs.iter().find(|e| t(&e["ev"]) == "permissionResolved").expect("결정 사건");
        assert_eq!((resolved["ev"]["by"].as_str(), resolved["ev"]["decision"].as_str()), (Some("human"), Some("allow")));
        // 다른 창이 붙은 뒤의 사건은 두 창 모두로(덧붙임 — 주 창이 끊기지 않는다).
        let after: Vec<Value> = evs.iter().filter(|e| e["seq"].as_u64().unwrap() > snap["seq"].as_u64().unwrap()).cloned().collect();
        assert!(!after.is_empty() && after.iter().all(|e| e["windows"] == json!(["main", "main2"])));
        assert_eq!(a.ok(Grade::Read, "side_chat_list", json!({})).await[0]["viewers"], 2);
        assert!(a.ok(Grade::Read, "side_chat_list", json!({})).await[0].get("window").is_none(), "남의 창 라벨은 목록에 없다");
        seq = evs.last().unwrap()["seq"].as_u64().unwrap();
        assert_eq!(evs.last().unwrap()["ev"]["outcome"], "ok");

        // ── 끊기 ──
        assert_eq!(a.ok(Grade::Write, "side_chat_interrupt", json!({ "chat": chat, "epoch": e1 })).await, false, "도는 턴이 없다");
        a.ok(Grade::Write, "side_chat_send", json!({ "chat": chat, "epoch": e1, "text": "long one" })).await;
        let first = a.until(chat, |e| t(e) == "turnStarted").await;
        check_run(&first, &mut seq, e1, &["main", "main2"]);
        assert_eq!(a.ok(Grade::Write, "side_chat_interrupt", json!({ "chat": chat, "epoch": e1 })).await, true);
        let evs = a.until(chat, |e| t(e) == "turnEnded").await;
        check_run(&evs, &mut seq, e1, &["main", "main2"]);
        assert_eq!(evs.last().unwrap()["ev"]["outcome"], "interrupted");
        // 재료의 글 조각 셋(한 번에 쓴 줄)은 50ms 틈 안에서 하나로 모인다.
        let deltas = kinds(&first).iter().chain(kinds(&evs).iter()).filter(|x| *x == "textDelta").count();
        assert!((1..=2).contains(&deltas), "조각 {deltas}");
        assert_eq!(a.ok(Grade::Write, "side_chat_set_model", json!({ "chat": chat, "epoch": e1, "model": "sonnet" })).await, true);
        // 강도 — 산 프로세스에 곧바로(다시 띄우지 않는다 · 세대 그대로) · null = CLI 기본
        assert_eq!(a.ok(Grade::Write, "side_chat_set_effort", json!({ "chat": chat, "epoch": e1, "effort": "high" })).await, true);
        assert_eq!(a.ok(Grade::Write, "side_chat_set_effort", json!({ "chat": chat, "epoch": e1, "effort": null })).await, true);

        // ── 권한 요청을 둔 채 프로세스가 죽는다 → by: closed · exited ──
        a.ok(Grade::Write, "side_chat_send", json!({ "chat": chat, "epoch": e1, "text": "and die" })).await;
        let evs = a.until(chat, |e| t(e) == "exited").await;
        check_run(&evs, &mut seq, e1, &["main", "main2"]);
        let k = kinds(&evs);
        let p = k.iter().position(|x| x == "permission").expect("권한 요청");
        let c = k.iter().position(|x| x == "permissionResolved").expect("닫힌 요청");
        assert!(p < c, "{k:?}");
        assert_eq!(evs[c]["ev"]["by"], "closed");
        let ex = &evs.last().unwrap()["ev"];
        assert_eq!((ex["code"].as_i64(), ex["reason"].as_str()), (Some(3), Some("crash")));
        let row = &a.ok(Grade::Read, "side_chat_list", json!({})).await[0];
        assert_eq!((row["status"].as_str(), row["model"].as_str()), (Some("stopped"), Some("sonnet")));
        let decided = a
            .err(Grade::Write, "side_chat_decide", json!({ "chat": chat, "epoch": e1, "requestId": evs[p]["ev"]["requestId"], "decision": "deny" }))
            .await;
        assert!(decided.contains("[unknown-request]"), "닫힌 요청에는 결정을 보낼 수 없다");

        // ── 다시 보내면 새 세대(이어 가기) ──
        let r = a.ok(Grade::Write, "side_chat_send", json!({ "chat": chat, "epoch": e1, "text": "again" })).await;
        let e2 = r["epoch"].as_u64().unwrap();
        assert!(e2 > e1, "다시 띄우면 새 세대(전역 단조 증가)");
        let evs = a.until(chat, |e| t(e) == "turnEnded").await;
        check_run(&evs, &mut seq, e2, &["main", "main2"]);
        assert!(a.ok(Grade::Read, "side_chat_list", json!({})).await[0]["conversationId"].is_string());

        // ── F5(그 창만 뗌 — 남은 창이 있으면 떼어 두지 않는다) → 둘 다 떼면 떼어 둠 → 다시 붙기 ──
        a.ok(Grade::Write, "detach_window", json!({ "window": "main2" })).await;
        let row = &a.ok(Grade::Read, "side_chat_list", json!({})).await[0];
        assert_eq!((row["detached"].as_bool(), row["viewers"].as_u64()), (Some(false), Some(1)));
        a.ok(Grade::Write, "detach_window", json!({ "window": "main" })).await;
        let row = &a.ok(Grade::Read, "side_chat_list", json!({})).await[0];
        assert_eq!((row["detached"].as_bool(), row["viewers"].as_u64()), (Some(true), Some(0)));
        let snap = a.ok(Grade::Read, "side_chat_attach", json!({ "chat": chat, "window": "main2" })).await;
        assert_eq!((snap["epoch"].as_u64(), snap["status"].as_str()), (Some(e2), Some("ready")));
        assert_eq!(a.ok(Grade::Read, "side_chat_list", json!({})).await[0]["detached"], false);
        // 원격 웹 창이 덧붙고 그 창이 부서지면(ws 끝 = `close_window`) 그 창만 떨어진다 — 남은 창은 그대로 · 떼어 두지 않는다.
        a.ok(Grade::Read, "side_chat_attach", json!({ "chat": chat, "window": "remote-dev1-1" })).await;
        assert_eq!(side_chat::viewers_for_test(chat), Some((vec!["main2".to_string(), "remote-dev1-1".to_string()], false)));
        a.ok(Grade::Write, "close_window", json!({ "window": "remote-dev1-1" })).await;
        assert_eq!(side_chat::viewers_for_test(chat), Some((vec!["main2".to_string()], false)));

        // ── GUI 연결 끊김 → 떼어 둠 → TTL 뒤 쉬는 채팅은 닫힌다 ──
        side_chat::set_detach_ttl_for_test(Some(Duration::from_millis(300)));
        let mut b = Client::connect(&pipe).await;
        drop(a);
        let evs = b.until(chat, |e| t(e) == "exited").await;
        assert_eq!((evs.last().unwrap()["epoch"].as_u64(), evs.last().unwrap()["ev"]["reason"].as_str()), (Some(e2), Some("closed")));
        assert!(b.ok(Grade::Read, "side_chat_list", json!({})).await.as_array().unwrap().is_empty());
        side_chat::set_detach_ttl_for_test(None);

        // ── 트레이 [모든 세션 종료] = 사이드 채팅도 닫는다(세션 수에는 넣지 않는다) ──
        let chat2 = "sc0003";
        let mut o2 = open.clone();
        o2["chat"] = json!(chat2);
        b.ok(Grade::Write, "side_chat_open", o2).await;
        b.ok(Grade::Write, "side_chat_send", json!({ "chat": chat2, "epoch": 0, "text": "hi" })).await;
        b.until(chat2, |e| t(e) == "turnEnded").await;
        assert_eq!(b.ok(Grade::Write, "close_all", json!({})).await, 0);
        let evs = b.until(chat2, |e| t(e) == "exited").await;
        assert_eq!(evs.last().unwrap()["ev"]["reason"], "closed");
        assert_eq!(side_chat::live_count(), 0);
        // 임시 자리는 프로세스와 함께 지워졌다.
        let left: Vec<_> = std::fs::read_dir(root.join(".run")).map(|d| d.flatten().collect()).unwrap_or_default();
        assert!(left.is_empty(), "{left:?}");

        // ── 서버 끝 = 남은 채팅을 닫는다 ──
        let mut o3 = open.clone();
        o3["chat"] = json!("sc0004");
        b.ok(Grade::Write, "side_chat_open", o3).await;
        assert_eq!(side_chat::live_count(), 1);
        assert_eq!(b.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        assert_eq!(side_chat::live_count(), 0, "서버 끝에 채팅이 남았다");
        side_chat::set_fake_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// **권한 모드 · 허용 목록**(2026-11-20 — 판 37 · `side_chat::perm`) — 가짜 Claude 의 권한 요청(글 2 의 `can_use_tool` — 채팅 폴더 밖 읽기 종류)으로:
    /// (a) Auto 면 카드 없이 서버가 허용으로 답하고 사건이 `permissionAuto` → `permissionResolved{by: auto}` 로 남는다(번호 빈틈 없음 · 기다림 없음) ·
    /// (b) Ask이면 카드 · [이 채팅에서 허용](`remember`)은 사람의 허용 + 그 종류를 목록에 · (c) 목록은 채팅에 저장돼 닫고 다시 열어도 살아 있고
    /// 그 종류는 `by: remembered` 로 대신 답한다 · 빼면 다시 묻는다 · (d) 새 채팅은 설정의 기본값 · Auto 로 바꾼 순간 기다리던 카드도 허용 ·
    /// 거절과 함께 기억하기 · 모르는 종류 · 모르는 모드는 거절. 진짜 CLI 없음.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn side_chat_perm_modes_with_fake_cli() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("perm");
        fake(&root);
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        let open = |chat: &str| json!({ "chat": chat, "cli": "claude", "model": "haiku", "mode": { "kind": "fresh" }, "window": "main" });
        let perm_file = |chat: &str| -> Value {
            serde_json::from_str(&std::fs::read_to_string(root.join(".perm").join(format!("{chat}.json"))).unwrap()).unwrap()
        };

        // 첫 글(글만 턴) + 둘째 글(권한 요청) — 띄우고 둘째 글의 사건을 돌려준다(첫 사건 번호부터 빈틈 없이)
        async fn two_turns(a: &mut Client, chat: &str, epoch: u64, seq: &mut u64) -> u64 {
            let r = a.ok(Grade::Write, "side_chat_send", json!({ "chat": chat, "epoch": epoch, "text": "hello" })).await;
            let e = r["epoch"].as_u64().unwrap();
            let evs = a.until(chat, |e| t(e) == "turnEnded").await;
            check_run(&evs, seq, e, &["main"]);
            a.ok(Grade::Write, "side_chat_send", json!({ "chat": chat, "epoch": e, "text": "fetch it" })).await;
            e
        }

        // ── (a) Auto — 카드 없이 서버가 허용(사람 없음) ──
        let chat = "sp0001";
        let snap = a.ok(Grade::Write, "side_chat_open", open(chat)).await;
        assert_eq!((snap["permMode"].as_str(), snap["permAllow"].clone()), (Some("manual"), json!([])), "처음은 Manual");
        assert_eq!(err_code(a.call(Grade::Read, "side_chat_set_perm_mode", json!({ "chat": chat, "mode": "auto" })).await), code::GRADE_MISMATCH);
        assert!(a.err(Grade::Write, "side_chat_set_perm_mode", json!({ "chat": chat, "mode": "yolo" })).await.contains("[bad-mode]"));
        let v = a.ok(Grade::Write, "side_chat_set_perm_mode", json!({ "chat": chat, "mode": "auto" })).await;
        assert_eq!(v, json!({ "mode": "auto", "allow": [] }));
        let mut seq = 0u64;
        let pol = a.until(chat, |e| t(e) == "permPolicy").await;
        check_run(&pol, &mut seq, 0, &["main"]);
        assert_eq!(pol.last().unwrap()["ev"], json!({ "t": "permPolicy", "mode": "auto", "allow": [] }));
        assert_eq!(perm_file(chat)["mode"], "auto");
        let e1 = two_turns(&mut a, chat, 0, &mut seq).await;
        let evs = a.until(chat, |e| t(e) == "turnEnded").await;
        check_run(&evs, &mut seq, e1, &["main"]);
        let k = kinds(&evs);
        assert!(!k.contains(&"permission".to_string()), "카드가 서지 않는다: {k:?}");
        let auto = evs.iter().find(|e| t(&e["ev"]) == "permissionAuto").expect("대신 답한 줄");
        assert_eq!((auto["ev"]["by"].as_str(), auto["ev"]["kind"].as_str(), auto["ev"]["toolName"].as_str()), (Some("auto"), Some("tool"), Some("WebFetch")));
        let res = evs.iter().find(|e| t(&e["ev"]) == "permissionResolved").expect("결과 줄");
        assert_eq!((res["ev"]["by"].as_str(), res["ev"]["decision"].as_str()), (Some("auto"), Some("allow")));
        assert_eq!(res["ev"]["requestId"], auto["ev"]["requestId"]);
        assert_eq!(evs.last().unwrap()["ev"]["outcome"], "ok", "가짜 CLI 는 허용을 받아야 턴을 잇는다");
        let snap = a.ok(Grade::Read, "side_chat_attach", json!({ "chat": chat, "window": "main" })).await;
        assert!(snap["pending"].as_array().unwrap().is_empty());
        assert_eq!(snap["permMode"], "auto");

        // ── (b) Ask — 카드 · [이 채팅에서 허용] ──
        a.ok(Grade::Write, "side_chat_set_perm_mode", json!({ "chat": chat, "mode": "manual" })).await;
        assert_eq!(a.ok(Grade::Write, "side_chat_close", json!({ "chat": chat })).await, true);
        a.until(chat, |e| t(e) == "exited").await;
        let snap = a.ok(Grade::Write, "side_chat_open", open(chat)).await;
        assert_eq!(snap["permMode"], "manual", "다시 열어도 그 채팅의 모드(저장)");
        let mut seq = snap["seq"].as_u64().unwrap();
        a.evs.clear();
        let e2 = two_turns(&mut a, chat, 0, &mut seq).await;
        let evs = a.until(chat, |e| t(e) == "permission").await;
        check_run(&evs, &mut seq, e2, &["main"]);
        let req = evs.last().unwrap()["ev"]["requestId"].as_str().unwrap().to_string();
        let deny_remember = json!({ "chat": chat, "epoch": e2, "requestId": req, "decision": "deny", "remember": true });
        assert!(a.err(Grade::Write, "side_chat_decide", deny_remember).await.contains("[bad-decision]"), "거절은 기억하지 않는다");
        a.ok(Grade::Write, "side_chat_decide", json!({ "chat": chat, "epoch": e2, "requestId": req, "decision": "allow", "remember": true })).await;
        let evs = a.until(chat, |e| t(e) == "turnEnded").await;
        check_run(&evs, &mut seq, e2, &["main"]);
        let res = evs.iter().find(|e| t(&e["ev"]) == "permissionResolved").unwrap();
        assert_eq!((res["ev"]["by"].as_str(), res["ev"]["decision"].as_str()), (Some("human"), Some("allow")), "그 카드는 사람이 답했다");
        let pol = evs.iter().find(|e| t(&e["ev"]) == "permPolicy").expect("목록이 바뀌었다");
        assert_eq!(pol["ev"], json!({ "t": "permPolicy", "mode": "manual", "allow": ["outsideRead"] }), "종류는 서버가 그 요청에서 읽었다");
        assert_eq!(perm_file(chat), json!({ "mode": "manual", "allow": ["outsideRead"] }));

        // ── (c) 목록은 채팅에 — 닫고 다시 열어도 · 그 종류는 서버가 대신(`remembered`) ──
        a.ok(Grade::Write, "side_chat_close", json!({ "chat": chat })).await;
        a.until(chat, |e| t(e) == "exited").await;
        let snap = a.ok(Grade::Write, "side_chat_open", open(chat)).await;
        assert_eq!((snap["permMode"].as_str(), snap["permAllow"].clone()), (Some("manual"), json!(["outsideRead"])));
        let mut seq = snap["seq"].as_u64().unwrap();
        a.evs.clear();
        let e3 = two_turns(&mut a, chat, 0, &mut seq).await;
        let evs = a.until(chat, |e| t(e) == "turnEnded").await;
        check_run(&evs, &mut seq, e3, &["main"]);
        assert!(!kinds(&evs).contains(&"permission".to_string()));
        let auto = evs.iter().find(|e| t(&e["ev"]) == "permissionAuto").unwrap();
        assert_eq!(auto["ev"]["by"], "remembered");
        assert_eq!(evs.iter().find(|e| t(&e["ev"]) == "permissionResolved").unwrap()["ev"]["by"], "remembered");
        // 빼기 — 모르는 종류는 거절 · 빼면 저장에서도
        assert!(a.err(Grade::Write, "side_chat_forget_allow", json!({ "chat": chat, "kind": "Read(**)" })).await.contains("[bad-kind]"));
        let v = a.ok(Grade::Write, "side_chat_forget_allow", json!({ "chat": chat, "kind": "outsideRead" })).await;
        assert_eq!(v, json!({ "mode": "manual", "allow": [] }));
        assert_eq!(perm_file(chat)["allow"], json!([]));

        // ── (d) Auto 로 바꾼 순간 기다리던 카드도 허용 · 새 채팅은 설정의 기본값 ──
        let c2 = "sp0002";
        let snap = a.ok(Grade::Write, "side_chat_open", open(c2)).await;
        assert_eq!(snap["permMode"], "manual");
        let mut seq = 0u64;
        let e4 = two_turns(&mut a, c2, 0, &mut seq).await;
        let evs = a.until(c2, |e| t(e) == "permission").await;
        check_run(&evs, &mut seq, e4, &["main"]);
        a.ok(Grade::Write, "side_chat_set_perm_mode", json!({ "chat": c2, "mode": "auto" })).await;
        let evs = a.until(c2, |e| t(e) == "turnEnded").await;
        check_run(&evs, &mut seq, e4, &["main"]);
        let k = kinds(&evs);
        assert_eq!(&k[..2], ["permPolicy", "permissionResolved"], "{k:?}");
        assert_eq!((evs[1]["ev"]["by"].as_str(), evs[1]["ev"]["decision"].as_str()), (Some("auto"), Some("allow")));
        assert_eq!(evs.last().unwrap()["ev"]["outcome"], "ok");
        assert_eq!(a.ok(Grade::Read, "side_chat_default_perm_get", json!({})).await["mode"], "manual");
        assert_eq!(a.ok(Grade::Write, "side_chat_default_perm_set", json!({"mode":"auto"})).await["mode"], "auto");
        let c3 = "sp0003";
        assert_eq!(a.ok(Grade::Write, "side_chat_open", open(c3)).await["permMode"], "auto", "새 채팅은 전역 기본값");
        assert_eq!(perm_file(c3)["mode"], "auto", "새 채팅의 모드는 곧바로 그 채팅에 적힌다");
        a.ok(Grade::Write, "side_chat_set_perm_mode", json!({ "chat": c3, "mode": "manual" })).await;
        assert_eq!(a.ok(Grade::Read, "side_chat_default_perm_get", json!({})).await["mode"], "auto");
        assert_eq!(a.ok(Grade::Write, "side_chat_open", open(chat)).await["permMode"], "manual", "옛 채팅은 제 모드");

        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        side_chat::set_fake_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// agy 사이드 채팅도 Claude · Codex 와 같은 모드 · 허용 목록(계약 12-02 §7) — 가짜 agy(`chat_tile::tests::fake_agy` 의 `perm` 글)로:
    /// `remember` 가 `command` · `fileChange` · `mcp:<서버>`(이름에 `__` 가 든 고른 외부 서버)를 올리고 다음 같은 종류는 `remembered` ·
    /// 고정 허용(Aynx 읽기)은 `by: fixed` 하나(`permissionResolved` 없음) · Auto 로 바꾸면 기다리던 카드가 `auto` · Auto 여도 고정 거절 ·
    /// 새 agy 채팅은 마지막 모드. 진짜 agy 없음.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn agy_side_chat_perm_modes_with_fake_cli() {
        use super::super::chat_tile::tests::{TILE_FAKE_ENV, TILE_FAKE_TEST};
        let _g = SESSION_STATE.lock().await;
        let root = scratch("agyperm");
        side_chat::set_fake_for_test(Some(FakeCli {
            exe: std::env::current_exe().unwrap().to_string_lossy().into_owned(),
            args: [TILE_FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
            env: vec![(TILE_FAKE_ENV.into(), "agy".into())],
            root: root.clone(),
            mcp_port: Some(1),
            conv_roots: Vec::new(),
        }));
        let ext = json!({ "name": "ext__srv", "enabled": true, "transport": "stdio", "command": "node", "args": ["srv.mjs"], "side_chat": true });
        side_chat::set_fake_servers_for_test(Some(vec![serde_json::from_value(ext).unwrap()]));
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        let open = |chat: &str| json!({ "chat": chat, "cli": "agy", "model": "", "mode": { "kind": "fresh" }, "window": "main" });
        let aynx = crate::instance::mcp_name(crate::instance::DEV);
        let chat = "sa0001";
        let snap = a.ok(Grade::Write, "side_chat_open", open(chat)).await;
        assert_eq!((snap["permMode"].as_str(), snap["permAllow"].clone()), (Some("manual"), json!([])), "처음은 Manual");
        let mut epoch = 0u64;
        // 글 하나를 보내고 첫 카드(또는 턴 끝)까지의 사건
        async fn ask(a: &mut Client, chat: &str, epoch: &mut u64, what: &str) -> Vec<Value> {
            let r = a.ok(Grade::Write, "side_chat_send", json!({ "chat": chat, "epoch": *epoch, "text": format!("perm {what}") })).await;
            *epoch = r["epoch"].as_u64().unwrap();
            a.until(chat, |e| t(e) == "permission" || t(e) == "turnEnded").await
        }

        // ── 카드 셋 · [이 채팅에서 허용] — 종류는 서버가 그 요청에서 읽는다 ──
        let mut want: Vec<&str> = Vec::new();
        for (what, kind, key) in [("run_command execute", "command", "command"), ("write_file edit", "fileChange", "fileChange"), ("mcp_ext__srv_write other", "mcpTool", "mcp:ext__srv")] {
            let evs = ask(&mut a, chat, &mut epoch, what).await;
            let card = &evs.last().unwrap()["ev"];
            assert_eq!((t(card), card["kind"].as_str()), ("permission", Some(kind)), "{what}");
            let req = card["requestId"].clone();
            a.ok(Grade::Write, "side_chat_decide", json!({ "chat": chat, "epoch": epoch, "requestId": req, "decision": "allow", "remember": true })).await;
            let evs = a.until(chat, |e| t(e) == "turnEnded").await;
            want.push(key);
            let pol = evs.iter().find(|e| t(&e["ev"]) == "permPolicy").expect("목록이 바뀌었다");
            assert_eq!(pol["ev"], json!({ "t": "permPolicy", "mode": "manual", "allow": want }), "{what}");
            assert_eq!(evs.iter().find(|e| t(&e["ev"]) == "permissionResolved").unwrap()["ev"]["by"], "human");
        }
        // 다음 같은 종류는 카드 없이 `remembered`
        for what in ["run_command execute", "write_file edit", "mcp_ext__srv_read other"] {
            let evs = ask(&mut a, chat, &mut epoch, what).await;
            assert!(!kinds(&evs).contains(&"permission".to_string()), "{what}: {:?}", kinds(&evs));
            assert_eq!(evs.iter().find(|e| t(&e["ev"]) == "permissionAuto").unwrap()["ev"]["by"], "remembered", "{what}");
            assert_eq!(evs.iter().find(|e| t(&e["ev"]) == "permissionResolved").unwrap()["ev"]["by"], "remembered", "{what}");
        }
        let v = a.ok(Grade::Write, "side_chat_forget_allow", json!({ "chat": chat, "kind": "command" })).await;
        assert_eq!(v, json!({ "mode": "manual", "allow": ["fileChange", "mcp:ext__srv"] }));

        // ── 고정 허용 — `fixed` 하나 · 결과 줄 없음 ──
        let evs = ask(&mut a, chat, &mut epoch, &format!("mcp_{aynx}_list_sessions other")).await;
        let auto: Vec<&Value> = evs.iter().filter(|e| t(&e["ev"]) == "permissionAuto").collect();
        assert_eq!((auto.len(), auto[0]["ev"]["by"].as_str()), (1, Some("fixed")));
        assert!(!kinds(&evs).iter().any(|k| k == "permission" || k == "permissionResolved"), "{:?}", kinds(&evs));

        // ── Auto 로 바꾸면 기다리던 카드가 `auto` ──
        let evs = ask(&mut a, chat, &mut epoch, "run_command execute").await;
        assert_eq!(t(&evs.last().unwrap()["ev"]), "permission");
        assert_eq!(a.ok(Grade::Write, "side_chat_set_perm_mode", json!({ "chat": chat, "mode": "auto" })).await["mode"], "auto");
        let evs = a.until(chat, |e| t(e) == "turnEnded").await;
        let res = evs.iter().find(|e| t(&e["ev"]) == "permissionResolved").unwrap();
        assert_eq!((res["ev"]["by"].as_str(), res["ev"]["decision"].as_str()), (Some("auto"), Some("allow")));
        assert!(std::fs::read_to_string(root.join(".perm").join(format!("{chat}.json"))).unwrap().contains("\"auto\""), "그 채팅에 저장");

        // ── Auto 여도 고정 거절 — 그 밖의 도구 · 싣지 않은 서버 ──
        for (what, word) in [("browser_subagent other", "tool"), ("mcp_other_x other", "mcpTool")] {
            let evs = ask(&mut a, chat, &mut epoch, what).await;
            assert!(!kinds(&evs).iter().any(|k| k == "permissionAuto" || k == "permission"), "{what}: {:?}", kinds(&evs));
            let n = evs.iter().find(|e| e["ev"]["code"] == "denied-by-policy").expect("거절 알림");
            assert_eq!(n["ev"]["detail"], word, "{what}");
        }

        // ── 개별 채팅 변경은 전역 기본값을 바꾸지 않고, 전역 기본값 변경만 새 채팅에 적용된다 ──
        assert_eq!(a.ok(Grade::Write, "side_chat_open", open("sa0002")).await["permMode"], "manual");
        assert_eq!(a.ok(Grade::Write, "side_chat_default_perm_set", json!({ "mode": "auto" })).await["mode"], "auto");
        assert_eq!(a.ok(Grade::Write, "side_chat_open", open("sa0003")).await["permMode"], "auto");

        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        side_chat::set_fake_for_test(None);
        side_chat::set_fake_servers_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// (판 48) 사이드 채팅 미터 — 열기 스냅숏의 새 칸(비어 있음 · `defaultKnown:false`) · 띄우기 전 거절(압축 `[not-started]` · MCP 읽기 `false` ·
    /// Claude 속도 `[unsupported]`) · 첫 턴의 `cliDefault` · `mcpStatus{init}` 사건(채팅 타일과 같은 꼴) · 다시 붙기 스냅숏 · MCP 읽기는 줄 하나를
    /// 보내고 답을 기다리는 동안 `[mcp-status-busy]` · 설정 읽기도 같은 꼴(`[cli-settings-busy]` · 답의 `SECRET` 값은 사건 · 스냅숏에 없다) · 사람이 부른 압축은 `/compact` 줄 하나(두 번째는 `[turn-running]`) · 낡은 세대 거절. 진짜 CLI 없음.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn side_chat_meters_with_fake_cli() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("meters");
        let log = root.join("stdin.log");
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        side_chat::set_fake_for_test(Some(FakeCli {
            exe,
            args: [FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
            env: vec![(FAKE_ENV.into(), "1".into()), (STDIN_LOG_ENV.into(), log.to_string_lossy().into_owned())],
            root: root.to_path_buf(),
            mcp_port: None,
            conv_roots: Vec::new(),
        }));
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        let chat = "sm0001";
        let snap = a.ok(Grade::Write, "side_chat_open", json!({ "chat": chat, "cli": "claude", "model": "", "mode": { "kind": "fresh" }, "window": "main" })).await;
        for k in ["context", "lastCompaction", "mcpStatus", "tier", "tiers", "cliModel", "cliDefault"] {
            assert!(snap.get(k).is_some_and(Value::is_null), "{k}: {snap}");
        }
        assert_eq!(snap["defaultKnown"], false);

        // ── 띄우기 전 — 띄우지 않는다 ──
        assert_eq!(err_code(a.call(Grade::Read, "side_chat_compact", json!({ "chat": chat, "epoch": 0 })).await), code::GRADE_MISMATCH);
        assert!(a.err(Grade::Write, "side_chat_compact", json!({ "chat": chat, "epoch": 0 })).await.contains("[not-started]"));
        assert!(a.err(Grade::Write, "side_chat_compact", json!({ "chat": chat, "epoch": 0, "instructions": "a\u{7}b" })).await.contains("[bad-instructions]"));
        assert!(a.err(Grade::Write, "side_chat_compact", json!({ "chat": chat, "epoch": 99 })).await.contains("[stale-chat]"));
        assert_eq!(a.ok(Grade::Write, "side_chat_mcp_status", json!({ "chat": chat, "epoch": 0 })).await, false);
        assert_eq!(a.ok(Grade::Write, "side_chat_cli_settings", json!({ "chat": chat, "epoch": 0 })).await, false);
        assert!(a.err(Grade::Write, "side_chat_set_tier", json!({ "chat": chat, "epoch": 0, "tier": "priority" })).await.contains("[unsupported]"));
        assert!(a.err(Grade::Write, "side_chat_set_tier", json!({ "chat": chat, "epoch": 0, "tier": "bad id" })).await.contains("[bad-tier]"));
        assert_eq!(a.ok(Grade::Write, "side_chat_set_tier", json!({ "chat": chat, "epoch": 0, "tier": "" })).await, false);
        assert!(a.err(Grade::Write, "side_chat_mcp_status", json!({ "chat": "sm9999", "epoch": 0 })).await.contains("[session-gone]"));
        assert!(!root.join(".run").exists() || std::fs::read_dir(root.join(".run")).unwrap().next().is_none(), "새 op 는 띄우지 않는다");

        // ── 첫 턴 — CLI 기본 모델 · MCP 줄(채팅 타일 사건과 같은 꼴) ──
        let r = a.ok(Grade::Write, "side_chat_send", json!({ "chat": chat, "epoch": 0, "text": "hello", "clientId": "c1" })).await;
        let e1 = r["epoch"].as_u64().unwrap();
        let evs = a.until(chat, |e| t(e) == "turnEnded").await;
        let find = |kind: &str| evs.iter().find(|e| t(&e["ev"]) == kind).map(|e| e["ev"].clone());
        assert_eq!(find("cliDefault"), Some(json!({ "t": "cliDefault", "model": "claude-haiku-5-5", "effort": null, "defaultKnown": false })));
        assert_eq!(find("mcpStatus"), Some(json!({ "t": "mcpStatus", "source": "init", "servers": [] })));
        let snap = a.ok(Grade::Read, "side_chat_attach", json!({ "chat": chat, "window": "main" })).await;
        assert_eq!(snap["cliDefault"], json!({ "model": "claude-haiku-5-5", "effort": null }));
        assert_eq!(snap["mcpStatus"], json!({ "source": "init", "stale": false, "servers": [] }));

        // ── 사람이 연 MCP 읽기 — 줄 하나 · 답을 기다리는 동안은 다시 받지 않는다 ──
        assert_eq!(a.ok(Grade::Write, "side_chat_mcp_status", json!({ "chat": chat, "epoch": e1 })).await, true);
        assert!(a.err(Grade::Write, "side_chat_mcp_status", json!({ "chat": chat, "epoch": e1 })).await.contains("[mcp-status-busy]"));
        assert!(a.err(Grade::Write, "side_chat_mcp_status", json!({ "chat": chat, "epoch": 0 })).await.contains("[stale-chat]"));

        // ── 사람이 연 모델 메뉴의 설정 읽기 — 줄 하나 · 기다리는 동안 둘째는 거절 · 답은 실효 모델 · 강도 낱말만 · 답 뒤에는 다시 ──
        let settings = json!({ "chat": chat, "epoch": e1 });
        assert_eq!(a.ok(Grade::Write, "side_chat_cli_settings", settings.clone()).await, true);
        assert!(a.err(Grade::Write, "side_chat_cli_settings", settings.clone()).await.contains("[cli-settings-busy]"));
        assert!(a.err(Grade::Write, "side_chat_cli_settings", json!({ "chat": chat, "epoch": 0 })).await.contains("[stale-chat]"));
        let evs = a.until(chat, |e| t(e) == "cliDefault").await;
        assert_eq!(evs.last().unwrap()["ev"], json!({ "t": "cliDefault", "model": "claude-fable-5-2", "effort": "high", "defaultKnown": false }));
        let snap = a.ok(Grade::Read, "side_chat_attach", json!({ "chat": chat, "window": "main" })).await;
        assert_eq!(snap["cliDefault"], json!({ "model": "claude-fable-5-2", "effort": "high" }));
        let shown = format!("{evs:?}{snap}");
        assert!(!shown.contains("SECRET"), "답의 사용자 설정이 사건 · 스냅숏에 샜다");
        assert_eq!(a.ok(Grade::Write, "side_chat_cli_settings", settings.clone()).await, true, "답 뒤에는 다시");
        a.until(chat, |e| t(e) == "cliDefault").await;

        // ── 사람이 부른 압축 — `/compact` 줄 하나 · 그 턴은 압축 표지로 열린다 ──
        assert_eq!(a.ok(Grade::Write, "side_chat_compact", json!({ "chat": chat, "epoch": e1 })).await, true);
        assert!(a.err(Grade::Write, "side_chat_compact", json!({ "chat": chat, "epoch": e1 })).await.contains("[turn-running]"));
        let evs = a.until(chat, |e| t(e) == "permission").await;
        let k = kinds(&evs);
        assert_eq!(&k[..2], ["turnStarted", "compaction"], "{k:?}");
        assert_eq!(evs[1]["ev"]["trigger"], "manual");
        let sent: Vec<Value> = std::fs::read_to_string(&log).unwrap().lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
        assert_eq!(sent.iter().filter(|v| v["request"]["subtype"] == "mcp_status").count(), 1);
        assert_eq!(sent.iter().filter(|v| v["request"]["subtype"] == "get_settings").count(), 2, "기다리는 동안의 둘째는 보내지 않았다");
        let compacts: Vec<&Value> = sent.iter().filter(|v| v["type"] == "user").collect();
        assert_eq!(compacts.last().unwrap()["message"]["content"], "/compact");
        assert_eq!(compacts.len(), 2, "사람 글 하나 + 압축 하나");

        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        side_chat::set_fake_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 가짜 Claude 대화 파일 하나(`<루트>/<폴더>/<id>.jsonl` — 사람 말 · 답 한 줄씩, cwd 를 기록).
    fn claude_conversation(root: &std::path::Path, id: &str, cwd: &std::path::Path) {
        let dir = root.join("proj-dir");
        std::fs::create_dir_all(&dir).unwrap();
        let cwd = cwd.to_string_lossy();
        let lines = [
            json!({ "type": "user", "cwd": cwd, "sessionId": id, "timestamp": "2026-10-23T01:00:00.000Z",
                    "message": { "role": "user", "content": "tile question" }, "origin": { "kind": "human" } }),
            json!({ "type": "assistant", "cwd": cwd, "timestamp": "2026-10-23T01:00:05.000Z",
                    "message": { "model": "claude-haiku", "content": [] } }),
        ];
        let body: String = lines.iter().map(|v| v.to_string() + "\n").collect();
        std::fs::write(dir.join(format!("{id}.jsonl")), body).unwrap();
    }

    fn same_dir(a: &std::path::Path, b: &std::path::Path) -> bool {
        std::fs::canonicalize(a).ok() == std::fs::canonicalize(b).ok()
    }

    /// 6단계 — **타일 대화 이어 가기**(가짜 CLI · 가짜 색인): `fork{from}` 은 색인의 기록된 cwd 를 서버가 정하고(스냅숏 `cwd` · 화면은 경로를
    /// 주지 않는다) 첫 띄우기가 그 폴더에서 돈다 · 갈라 온 원본 id 는 이어 갈 대화가 아니다(새 id) · 색인에 없는 대화 · 다른 CLI 의 대화 ·
    /// 폴더가 사라진 대화 · 틀린 id 는 거절 · `resume{project}` 는 그 대화의 기록된 cwd, `project` 없는 이어 가기는 채팅 자기 폴더.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn side_chat_fork_runs_in_the_recorded_cwd_with_fake_cli() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("fork");
        let index = root.join("claude-projects");
        let proj = root.join("tile-project");
        std::fs::create_dir_all(&proj).unwrap();
        let src = "0f0f0f0f-1111-4222-8333-444444444444";
        claude_conversation(&index, src, &proj);
        let gone_id = "0f0f0f0f-1111-4222-8333-555555555555";
        claude_conversation(&index, gone_id, &root.join("deleted-worktree"));
        let cwd_log = root.join("cwd.log");
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        side_chat::set_fake_for_test(Some(FakeCli {
            exe,
            args: [FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
            env: vec![(FAKE_ENV.into(), "1".into()), (CWD_LOG_ENV.into(), cwd_log.to_string_lossy().into_owned())],
            root: root.to_path_buf(),
            mcp_port: None,
            conv_roots: vec![("claude", index.clone())],
        }));
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        let open = |chat: &str, mode: Value| json!({ "chat": chat, "cli": "claude", "model": "haiku", "mode": mode, "window": "main" });

        // ── 거절 — 색인에 없음 · 다른 CLI 의 색인 · 폴더 사라짐 · 틀린 id ──
        let e = a.err(Grade::Write, "side_chat_open", open("fk01", json!({ "kind": "fork", "from": "0f0f0f0f-1111-4222-8333-999999999999" }))).await;
        assert!(e.contains("[conversation-not-found]"), "{e}");
        let mut codex = open("fk01", json!({ "kind": "fork", "from": src }));
        codex["cli"] = json!("codex");
        let e = a.err(Grade::Write, "side_chat_open", codex).await;
        assert!(e.contains("[conversation-not-found]"), "Codex 색인에서 Claude 대화를 찾지 않는다: {e}");
        let e = a.err(Grade::Write, "side_chat_open", open("fk01", json!({ "kind": "fork", "from": gone_id }))).await;
        assert!(e.contains("[conversation-folder-missing]"), "{e}");
        let e = a.err(Grade::Write, "side_chat_open", open("fk01", json!({ "kind": "fork", "from": "../etc" }))).await;
        assert!(e.contains("[bad-conversation]"), "{e}");
        let e = a.err(Grade::Write, "side_chat_open", open("fk01", json!({ "kind": "fork", "cwd": "C:/x", "from": "../x" }))).await;
        assert!(e.contains("[bad-conversation]"), "경로 칸은 읽지 않는다: {e}");
        assert!(a.ok(Grade::Read, "side_chat_list", json!({})).await.as_array().unwrap().is_empty(), "거절된 열기는 표에 남지 않는다");

        // ── 갈라 오기 — 서버가 정한 폴더 · 첫 띄우기가 그 폴더에서 ──
        let snap = a.ok(Grade::Write, "side_chat_open", open("fk01", json!({ "kind": "fork", "from": src.to_uppercase() }))).await;
        assert!(same_dir(std::path::Path::new(snap["cwd"].as_str().unwrap()), &proj), "{snap}");
        assert_eq!(snap["forkFrom"], src, "원본 id 는 소문자로");
        assert!(snap["conversationId"].is_null(), "원본은 이어 갈 대화가 아니다");
        a.ok(Grade::Write, "side_chat_send", json!({ "chat": "fk01", "epoch": 0, "text": "hello" })).await;
        let evs = a.until("fk01", |e| t(e) == "turnEnded").await;
        assert_eq!(evs.last().unwrap()["ev"]["outcome"], "ok");
        let ran = std::fs::read_to_string(&cwd_log).unwrap();
        assert!(same_dir(std::path::Path::new(&ran), &proj), "CLI 는 기록된 cwd 에서 돈다: {ran}");
        let row = a.ok(Grade::Read, "side_chat_list", json!({})).await[0].clone();
        assert!(row["conversationId"].is_string() && row["conversationId"] != src, "새 대화 id: {row}");
        assert_eq!(a.ok(Grade::Write, "side_chat_close", json!({ "chat": "fk01" })).await, true);

        // ── 서버 표를 잃은 뒤 — `resume{project}` 는 그 대화의 기록된 cwd, 보통 이어 가기는 채팅 자기 폴더 ──
        let snap = a.ok(Grade::Write, "side_chat_open", open("fk02", json!({ "kind": "resume", "conv": src, "project": true }))).await;
        assert!(same_dir(std::path::Path::new(snap["cwd"].as_str().unwrap()), &proj), "{snap}");
        assert!(snap["forkFrom"].is_null());
        let snap = a.ok(Grade::Write, "side_chat_open", open("fk03", json!({ "kind": "resume", "conv": src }))).await;
        assert!(snap["cwd"].is_null(), "project 없는 이어 가기는 채팅 자기 폴더: {snap}");
        let e = a.err(Grade::Write, "side_chat_open", open("fk04", json!({ "kind": "resume", "conv": gone_id, "project": true }))).await;
        assert!(e.contains("[conversation-folder-missing]"), "{e}");

        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        side_chat::set_fake_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn side_chat_room_permission_restart_and_events() {
        use super::super::{hub, side_chat_room};
        let _g = SESSION_STATE.lock().await;
        let root = scratch("room-policy");
        fake(&root);
        let (events, mut rx) = tokio::sync::broadcast::channel(16);
        hub::install(events, None, std::sync::Arc::new(crate::vault::Vault::new(Some(root.join("vault")))), None);
        let op = |op, body| side_chat_room::handle(op, body, 99).unwrap();
        // 판 63 장부에는 permMode가 없다.
        let old = json!({"id":"rm-old","kind":"direct","title":"Old","createdAt":0,"updatedAt":0,
            "unreadCount":0,"lastPreview":"","members":[{"personaId":"p-00000001","chatId":"rm-old-p-00000001"}]});
        std::fs::write(root.join("rooms.json"), json!([old]).to_string()).unwrap();
        side_chat::conn_opened(99);
        let get = || op("side_chat_room_get", json!({"roomId":"rm-old","window":"main"}));
        assert_eq!(get()["effectivePermMode"], "manual");
        op("side_chat_default_perm_set", json!({"mode":"auto"}));
        // 허브는 프로세스 전역이라 함께 도는 시험의 이벤트(`agent-signal` 등)가 먼저 올 수 있다.
        let (name, event) = std::iter::from_fn(|| rx.try_recv().ok()).find(|(n, _)| n == side_chat_room::ROOM_EVENT).unwrap();
        assert_eq!(name, side_chat_room::ROOM_EVENT);
        assert_eq!(event["type"], "updated");
        assert_eq!(event["windows"], json!(["main"]));
        assert_eq!(event["effectivePermMode"], "auto");
        op("side_chat_room_set_perm_mode", json!({"roomId":"rm-old","mode":"manual"}));
        side_chat_room::perm_changed("rm-old", "mcp:docs").unwrap();
        side_chat_room::close_all();
        let restored = get();
        assert_eq!(restored["defaultPermMode"], "auto");
        assert_eq!(restored["room"]["permMode"], "manual");
        assert_eq!(restored["effectivePermMode"], "manual");
        assert_eq!(restored["permAllow"], json!(["mcp:docs"]));
        op("side_chat_room_delete", json!({"roomId":"rm-old"}));
        assert!(side_chat_room::perm_changed("rm-old", "command").is_err());
        assert!(!root.join(".perm/room-rm-old.json").exists());
        side_chat::conn_gone(99);
        side_chat::set_fake_for_test(None);
        let _ = std::fs::remove_dir_all(root);
    }

    /// 캐릭터마다 CLI 대화 하나를 방에 저장해 서버가 다시 떠도 잇는다 — 새로 여는 때는 캐릭터 글이 바뀜 · 잇지 못함 · 잇단 실패 · [새 대화 시작]뿐.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn side_chat_room_keeps_member_sessions() {
        use super::super::{hub, side_chat_room};
        let _g = SESSION_STATE.lock().await;
        let root = scratch("room-sessions");
        let (events, _rx) = tokio::sync::broadcast::channel(64);
        hub::install(events, Some(53813), std::sync::Arc::new(crate::vault::Vault::new(Some(root.join("vault")))), None);
        side_chat::conn_opened(99);
        let op = |op, body| side_chat_room::handle(op, body, 99).unwrap();
        let people = root.join("personas.toml");
        let cast = |ann: &str, model: &str| std::fs::write(&people, format!("[[persona]]\nid = \"p-00000001\"\nname = \"Ann\"\nicon = \"claude\"\ncli = \"claude\"\nmodel = \"{model}\"\npersona = \"{ann}\"\n\
            [[persona]]\nid = \"p-00000002\"\nname = \"Bob\"\nicon = \"claude\"\ncli = \"claude\"\n")).unwrap();
        cast("first", "");
        *crate::side_chat::personas::TEST_FILE.lock().unwrap() = Some(people.clone());
        let fault = root.join("fault");
        side_chat::set_fake_for_test(Some(FakeCli {
            exe: std::env::current_exe().unwrap().to_string_lossy().into_owned(),
            args: [FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
            env: vec![(FAKE_ENV.into(), "1".into()), (super::FAULT_ENV.into(), fault.to_string_lossy().into_owned())],
            root: root.clone(), mcp_port: Some(53813), conv_roots: Vec::new(),
        }));
        side_chat::set_fake_servers_for_test(Some(vec![]));
        let id = op("side_chat_room_create", json!({"personaIds":["p-00000001"],"title":"One"}))["room"]["id"].as_str().unwrap().to_owned();
        let chat = format!("{id}-p-00000001");
        let file = root.join("rooms").join(&id).join("sessions.json");
        let kept = || -> Value { std::fs::read(&file).map_or(json!([]), |b| serde_json::from_slice(&b).unwrap()) };
        let get = || op("side_chat_room_get", json!({"roomId":id,"window":"main","limit":100}));
        // 답이 올라오거나 실패할 때까지 — 끝 상태를 돌려준다
        let say = async || {
            let before = op("side_chat_room_send", json!({"roomId":id,"text":"@Ann hi"}))["message"]["seq"].as_u64().unwrap();
            tokio::time::timeout(Duration::from_secs(20), async {
                loop {
                    let room = get();
                    let s = &room["memberStatuses"]["p-00000001"];
                    let replied = room["messages"].as_array().unwrap().last().unwrap()["seq"].as_u64().unwrap() > before;
                    if (replied && s["status"] == "idle") || s["status"] == "error" || s["status"] == "permission" { break s.clone(); }
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
            }).await.unwrap()
        };
        let resumed = || side_chat::fake_argv_for_test().iter().position(|a| a == "--resume").map(|i| side_chat::fake_argv_for_test()[i + 1].clone());

        let first = say().await;
        assert_eq!(resumed(), None);
        let conv = kept()[0]["conversation"].as_str().unwrap().to_owned();
        assert_eq!((&kept()[0]["personaId"], &kept()[0]["cli"]), (&json!("p-00000001"), &json!("claude")));
        assert!(!get().to_string().contains(&conv) && !op("side_chat_room_list", json!({})).to_string().contains(&conv), "방 정보에 싣지 않는다");
        let settings = root.join(".run").join(format!("{chat}-{}", first["epoch"])).join("settings.json");
        let settings: Value = serde_json::from_slice(&std::fs::read(settings).unwrap()).unwrap();
        assert_eq!(settings, json!({"disableAllHooks":true,"env":{"CLAUDE_CODE_AUTO_COMPACT_WINDOW":"100000"}}));

        // 이름 · 멤버를 바꿔도 도는 프로세스 그대로 — 둘째 글은 권한 카드에서 멈춘다
        op("side_chat_room_update", json!({"roomId":id,"title":"Two","personaIds":["p-00000001","p-00000002"]}));
        let card = say().await;
        assert_eq!((&card["status"], &card["epoch"]), (&json!("permission"), &first["epoch"]));
        // 중지해도 같은 대화를 잇는다
        op("side_chat_room_stop", json!({"roomId":id}));
        assert_eq!(say().await["status"], "idle");
        assert_eq!(resumed().as_deref(), Some(conv.as_str()));
        // 서버가 다시 떠도, 모델만 바꿔도 잇는다
        side_chat::close_all();
        side_chat::conn_opened(99);
        cast("first", "haiku");
        assert_eq!(say().await["status"], "idle");
        assert_eq!(resumed().as_deref(), Some(conv.as_str()));
        assert!(side_chat::fake_argv_for_test().iter().any(|a| a == "haiku"));
        // CLI 가 그 대화를 잃었으면 실패를 보이지 않고 새로 시작한다
        side_chat::close_all();
        std::fs::write(&fault, "resume").unwrap();
        assert_eq!(say().await["status"], "idle");
        assert_eq!(resumed(), None);
        std::fs::remove_file(&fault).unwrap();
        // 캐릭터 글이 바뀌면 새로 시작한다
        cast("second", "haiku");
        assert_eq!(say().await["status"], "idle");
        assert_eq!(resumed(), None);
        // 한두 번의 실패로는 버리지 않는다
        side_chat::close_room_member(&chat);
        std::fs::write(&fault, "all").unwrap();
        for left in [1, 1, 0] {
            assert_eq!(say().await["status"], "error");
            assert_eq!(kept().as_array().unwrap().len(), left);
        }
        std::fs::remove_file(&fault).unwrap();
        assert_eq!(say().await["status"], "idle");
        assert_eq!(kept().as_array().unwrap().len(), 1);
        op("side_chat_room_new_talk", json!({"roomId":id}));
        assert_eq!(kept(), json!([]));
        assert_eq!(say().await["status"], "idle");
        assert_eq!(resumed(), None);
        op("side_chat_room_delete", json!({"roomId":id}));
        assert!(!file.exists());
        side_chat::conn_gone(99);
        side_chat::set_fake_for_test(None);
        side_chat::set_fake_servers_for_test(None);
        *crate::side_chat::personas::TEST_FILE.lock().unwrap() = None;
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn side_chat_room_round_and_read_scope() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("room");
        let log = root.join("stdin.log");
        use super::super::{hub, side_chat_room};
        let (events, mut rx) = tokio::sync::broadcast::channel(64);
        let port = 53812;
        let plane = super::super::ai::AiPlane::new(events.clone(), None, None, None);
        hub::install(events, Some(port), std::sync::Arc::new(crate::vault::Vault::new(Some(root.join("vault")))), None);
        hub::install_ai(plane);
        side_chat::conn_opened(99);
        let op = |op, body| side_chat_room::handle(op, body, 99).unwrap();
        let path = root.join("personas.toml");
        std::fs::write(&path, r#"
[[persona]]
id = "p-00000001"
name = "Ann"
icon = "claude"
cli = "claude"
persona = "Check assumptions"
[[persona]]
id = "p-00000002"
name = "Bob"
icon = "claude"
cli = "claude"
"#).unwrap();
        *crate::side_chat::personas::TEST_FILE.lock().unwrap() = Some(path);
        side_chat::set_fake_for_test(Some(FakeCli {
            exe: std::env::current_exe().unwrap().to_string_lossy().into_owned(),
            args: [FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
            env: vec![(FAKE_ENV.into(), "1".into()), (STDIN_LOG_ENV.into(), log.to_string_lossy().into_owned())],
            root: root.clone(), mcp_port: Some(port), conv_roots: Vec::new(),
        }));
        side_chat::set_fake_servers_for_test(Some(vec![]));
        let created = op("side_chat_room_create", json!({
            "personaIds":["p-00000001","p-00000002"],"title":"Test room",
            "autoDiscuss":{"enabled":true,"maxRounds":2}
        }));
        let id = created["room"]["id"].as_str().unwrap();
        assert!(created["room"]["permMode"].is_null());
        assert_eq!(created["defaultPermMode"], "manual");
        assert_eq!(created["effectivePermMode"], "manual");
        assert_eq!(created["permAllow"], json!([]));
        for bad in [json!("ask"), json!("fullAccess"), json!(true)] {
            for cmd in ["side_chat_default_perm_set", "side_chat_room_set_perm_mode"] {
                assert!(side_chat_room::handle(cmd, json!({"roomId":id,"mode":bad}), 99).is_err());
            }
        }
        assert!(side_chat_room::handle("side_chat_room_forget_allow", json!({"roomId":id,"kind":"bad"}), 99).is_err());
        let chat = created["room"]["members"][0]["chatId"].as_str().unwrap();
        let get = json!({"roomId":id,"window":"main"});
        assert!(op("side_chat_room_get", get.clone())["messages"].as_array().unwrap().is_empty());
        assert!(!root.join(".run").exists());
        side_chat::conn_opened(100);
        op("side_chat_room_get", json!({"roomId":id,"window":"remote-dev1-2"}));
        side_chat::detach_window("remote-dev1-2");
        side_chat_room::handle("side_chat_room_get", json!({"roomId":id,"window":"remote-dev2-1"}), 100).unwrap();
        side_chat::conn_gone(100);
        let dir = root.join("attachments");
        std::fs::create_dir_all(&dir).unwrap();
        let image = dir.join("pic.png");
        let file = dir.join("note.txt");
        std::fs::write(&image, b"pic").unwrap();
        std::fs::write(&file, b"notes").unwrap();
        let outside = root.join("outside.png");
        std::fs::write(&outside, b"x").unwrap();
        for (images, files, reason) in [
            (vec![], vec![], "invalid room message"),
            (vec![&outside], vec![], "[image-outside]"),
            (vec![], vec![&outside], "[file-outside]"),
            (vec![&image; side_chat::IMAGES_MAX], vec![&file], "[too-many-attachments]"),
        ] {
            let body = json!({"roomId":id,"text":" ","images":images,"files":files});
            let err = side_chat_room::handle("side_chat_room_send", body, 99).unwrap_err();
            assert!(err.message.contains(reason), "{}", err.message);
        }
        let sent = op("side_chat_room_send", json!({"roomId":id,"text":"PRIVATE @Ann","images":[image],"files":[file]}));
        assert_eq!(sent["message"]["seq"], 1);
        assert_eq!(sent["message"]["images"], json!([side_chat::plain_path(&image.canonicalize().unwrap())]));
        assert_eq!(sent["message"]["files"], json!([side_chat::plain_path(&file.canonicalize().unwrap())]));
        let snapshot = tokio::time::timeout(Duration::from_secs(20), async {
            loop {
                let r = op("side_chat_room_get", get.clone());
                if r["round"]["stopped"] == true { break r; }
                assert!(!r["memberStatuses"].to_string().contains("error"), "{r}");
                tokio::time::sleep(Duration::from_millis(30)).await;
            }
        }).await.unwrap();
        assert_eq!(snapshot["messages"].as_array().unwrap().len(), 3);
        assert_eq!(snapshot["room"]["unreadCount"], 2);
        assert_eq!(snapshot["messages"][1]["sender"]["name"], "Ann");
        assert_eq!(snapshot["messages"][2]["sender"]["name"], "Bob");
        assert_eq!(side_chat_room::read_board_for_mcp(id, "", Some(0), 1).unwrap()["messages"][0], sent["message"]);
        assert!(snapshot["messages"][1].get("images").is_none());
        let turns: Vec<_> = std::fs::read_to_string(&log).unwrap().lines()
            .filter_map(|s| serde_json::from_str::<Value>(s).ok())
            .filter(|v| v["type"] == "user").collect();
        let blocks = &turns[0]["message"]["content"];
        assert_eq!(blocks[0]["source"]["data"], "cGlj");
        let copied = root.join(chat).join("attachments").join("note.txt");
        assert_eq!(std::fs::read(&copied).unwrap(), b"notes");
        assert!(blocks[1]["text"].as_str().unwrap().ends_with(&format!("Attached file: {}", side_chat::plain_path(&copied.canonicalize().unwrap()))));
        assert!(!turns[1].to_string().contains("note.txt") && turns[1]["message"]["content"].is_string());
        let (event, payload) = std::iter::from_fn(|| rx.try_recv().ok()).find(|(n, _)| n == side_chat_room::ROOM_EVENT).unwrap();
        assert_eq!(event, side_chat_room::ROOM_EVENT);
        assert_eq!(payload["roomId"], id);
        assert_eq!(payload["windows"], json!(["main"]));
        let lines = user_lines(&log);
        assert_eq!(lines.len(), 2);
        assert!(lines.iter().all(|s| s.starts_with("[aynx-room-turn ") && !s.contains("PRIVATE")));
        assert!(lines[1].contains("reason=discuss"));
        for bad in ["raw", "[aynx-tile-done raw]", &format!("{}\nraw", lines[0])] {
            assert!(side_chat::send_room_wake(chat, bad).is_err());
        }
        let epoch = snapshot["memberStatuses"]["p-00000001"]["epoch"].as_u64().unwrap();
        assert!(side_chat::handle("side_chat_send",json!({"chat":chat,"epoch":epoch,"text":"raw"}),99).unwrap_err().message.contains("wrong-chat-kind"));
        let dir = root.join(".run").join(format!("{chat}-{epoch}"));
        let instructions = std::fs::read_to_string(dir.join("instructions.md")).unwrap();
        assert!(instructions.contains("Check assumptions") && instructions.contains("read_room") && !instructions.contains("Bob") && !instructions.contains("Test room"));
        let cfg:Value = serde_json::from_slice(&std::fs::read(dir.join("mcp.json")).unwrap()).unwrap();
        let tok = cfg["mcpServers"][crate::instance::mcp_name(crate::instance::DEV)]["headers"]["Authorization"]
            .as_str().unwrap().strip_prefix("Bearer ").unwrap();
        let auth = crate::chat_token::authenticate(Some(&format!("Bearer {tok}")));
        assert!(matches!(auth, Some(crate::chat_token::Auth::Chat { chat: ref c, kind: crate::chat_token::ChatKind::Side, .. }) if c==chat));
        let caller = crate::orchestration::Caller::SideChat { chat:chat.to_owned() };
        let (err, result) = crate::mcp::tests_chat::call(&caller, "read_room", json!({"roomId":"rm-fake","afterSeq":1,"limit":1}));
        assert!(!err, "{result}");
        let result:Value = serde_json::from_str(&result).unwrap();
        assert_eq!(result["roomId"], id);
        assert_eq!(result["messages"], json!([snapshot["messages"][1]]));
        check_room_tiles(&root, &log, &created["room"], &caller).await;
        check_room_permissions(&root, &created["room"]).await;
        check_new_talk(&created["room"], &caller).await;
        assert_eq!(op("side_chat_room_mark_read", get.clone())["room"]["unreadCount"],0);
        op("side_chat_room_update", json!({"roomId":id,"personaIds":["p-00000002"]}));
        assert!(crate::chat_token::room_of(chat).is_none());
        let only = op("side_chat_room_send", json!({"roomId":id,"text":" ","images":[image],"files":[file]}));
        assert_eq!(only["message"]["files"], sent["message"]["files"]);
        assert_eq!(op("side_chat_room_list", json!({}))["rooms"][0]["room"]["lastPreview"], "pic.png, note.txt");
        assert_eq!(op("side_chat_room_stop", get.clone())["round"]["stopped"],true);
        op("side_chat_room_delete", get);
        assert!(!root.join(".perm").join(format!("room-{id}.json")).exists());
        assert_eq!(op("side_chat_room_list", json!({}))["rooms"],json!([]));
        assert!(!root.join("rooms").join(id).exists());
        side_chat::conn_gone(99);
        side_chat::set_fake_for_test(None);
        side_chat::set_fake_servers_for_test(None);
        *crate::side_chat::personas::TEST_FILE.lock().unwrap() = None;
        let _ = std::fs::remove_dir_all(root);
    }

    /// `@all` 은 함께 시작하고 서로의 답을 보지 않는다. 최대 라운드가 멤버보다 적어도 모두 답하고, 이어지는 자동 대화는 한 갈래다.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn side_chat_room_all_answers_together() {
        use super::super::{hub, side_chat_room};
        let _g = SESSION_STATE.lock().await;
        let root = scratch("room-all");
        let (events, _rx) = tokio::sync::broadcast::channel(64);
        hub::install(events, Some(53814), std::sync::Arc::new(crate::vault::Vault::new(Some(root.join("vault")))), None);
        side_chat::conn_opened(99);
        let op = |op, body| side_chat_room::handle(op, body, 99).unwrap();
        let ids = ["p-00000001", "p-00000002", "p-00000003"];
        let people = root.join("personas.toml");
        let cast: String = ids.iter().zip(["Ann", "Bob", "Cat"])
            .map(|(id, name)| format!("[[persona]]\nid = \"{id}\"\nname = \"{name}\"\nicon = \"claude\"\ncli = \"claude\"\n")).collect();
        std::fs::write(&people, cast).unwrap();
        *crate::side_chat::personas::TEST_FILE.lock().unwrap() = Some(people);
        let hold = root.join("hold");
        std::fs::create_dir_all(&hold).unwrap();
        side_chat::set_fake_for_test(Some(FakeCli {
            exe: std::env::current_exe().unwrap().to_string_lossy().into_owned(),
            args: [FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
            env: vec![(FAKE_ENV.into(), "1".into()), (super::HOLD_ENV.into(), hold.to_string_lossy().into_owned())],
            root: root.clone(), mcp_port: Some(53814), conv_roots: Vec::new(),
        }));
        side_chat::set_fake_servers_for_test(Some(vec![]));
        let id = op("side_chat_room_create", json!({"personaIds":ids,"title":"All","autoDiscuss":{"enabled":true,"maxRounds":2}}))["room"]["id"]
            .as_str().unwrap().to_owned();
        let chat = |i: usize| format!("{id}-{}", ids[i]);
        let get = || op("side_chat_room_get", json!({"roomId":id,"window":"main","limit":100}));
        let status = |r: &Value| ids.map(|p| r["memberStatuses"][p]["status"].as_str().unwrap().to_owned());
        let seen = |i: usize| side_chat_room::read_board_for_mcp(&id, &chat(i), Some(0), 100).unwrap()["messages"].as_array().unwrap().len();
        let until = async |what: &str, ok: &dyn Fn(&Value) -> bool| {
            for _ in 0..1000 {
                let r = get();
                if ok(&r) {
                    return r;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            panic!("{what}: {}", get())
        };
        let count = |r: &Value| r["messages"].as_array().unwrap().len();
        let pause = |i: usize| std::fs::write(hold.join(ids[i]), "").unwrap();
        let go = |i: usize| std::fs::remove_file(hold.join(ids[i])).unwrap();

        (0..3).for_each(pause);
        op("side_chat_room_send", json!({"roomId":id,"text":"@all compare"}));
        assert_eq!(status(&get()), ["running", "running", "running"]);
        go(0);
        let r = until("Ann", &|r| count(r) == 2).await;
        assert_eq!(status(&r), ["idle", "running", "running"]);
        assert_eq!([seen(0), seen(1), seen(2)], [2, 1, 1], "답하는 중인 멤버에게는 먼저 끝난 답이 보이지 않는다");
        go(2);
        let r = until("Cat", &|r| count(r) == 3).await;
        assert_eq!((&r["round"]["stopped"], status(&r)[1].as_str()), (&json!(true), "running"));
        go(1);
        let r = until("Bob", &|r| count(r) == 4).await;
        assert_eq!((&r["queued"], status(&r)), (&json!(0), ["idle", "idle", "idle"].map(String::from)));
        assert_eq!([seen(0), seen(1), seen(2)], [4, 4, 4]);

        // 이름을 하나씩 부르면 차례로 답하고, 최대 라운드를 넘겨도 부른 사람은 모두 답한다.
        let restart = || (0..3).for_each(|i| side_chat::close_room_member(&chat(i)));
        restart();
        op("side_chat_room_update", json!({"roomId":id,"autoDiscuss":{"enabled":true,"maxRounds":1}}));
        pause(0);
        op("side_chat_room_send", json!({"roomId":id,"text":"@Ann @Bob one by one"}));
        let r = get();
        assert_eq!((&r["queued"], status(&r)), (&json!(1), ["running", "idle", "idle"].map(String::from)));
        go(0);
        let r = until("one by one", &|r| count(r) == 7).await;
        assert_eq!((&r["messages"][5]["sender"]["name"], &r["messages"][6]["sender"]["name"]), (&json!("Ann"), &json!("Bob")));

        // 함께 답한 뒤의 자동 대화 — 가짜 CLI 의 둘째 턴은 권한 카드에서 멈춘다.
        restart();
        op("side_chat_room_update", json!({"roomId":id,"autoDiscuss":{"enabled":true,"maxRounds":12}}));
        op("side_chat_room_send", json!({"roomId":id,"text":"@all then discuss"}));
        let r = until("discuss", &|r| status(r).contains(&"permission".to_owned())).await;
        assert_eq!((count(&r), &r["queued"]), (11, &json!(0)));
        assert_eq!(status(&r).iter().filter(|s| *s == "idle").count(), 2);

        op("side_chat_room_delete", json!({"roomId":id}));
        side_chat::conn_gone(99);
        side_chat::set_fake_for_test(None);
        side_chat::set_fake_servers_for_test(None);
        *crate::side_chat::personas::TEST_FILE.lock().unwrap() = None;
        let _ = std::fs::remove_dir_all(root);
    }

    /// [새 대화 시작] — 보드와 방 설정은 남고, 멤버는 구분선 뒤만 새 CLI 대화로 읽는다.
    async fn check_new_talk(room: &Value, caller: &crate::orchestration::Caller) {
        use super::super::side_chat_room;
        let id = room["id"].as_str().unwrap();
        let chat = room["members"][0]["chatId"].as_str().unwrap();
        let op = |op, body| side_chat_room::handle(op, body, 99).unwrap();
        let get = || op("side_chat_room_get", json!({"roomId":id,"window":"main","limit":100}));
        op("side_chat_room_set_perm_mode", json!({"roomId":id,"mode":"auto"}));
        let before = get();
        let old = before["memberStatuses"]["p-00000001"]["epoch"].as_u64().unwrap();
        let fresh = op("side_chat_room_new_talk", json!({"roomId":id}));
        let after = get();
        let (was, now) = (before["messages"].as_array().unwrap(), after["messages"].as_array().unwrap());
        assert_eq!(now.len(), was.len() + 1);
        assert_eq!((&now[was.len()]["kind"], &now[was.len()]["text"]), (&json!("notice"), &json!("new-talk")));
        for key in ["title", "members", "linkedTiles", "permMode", "autoDiscuss", "lastPreview", "unreadCount"] {
            assert_eq!(fresh["room"][key], before["room"][key], "{key}");
        }
        assert_eq!(after["memberStatuses"]["p-00000001"], json!({"status":"idle"}));
        assert!(crate::chat_token::room_of(chat).is_none());
        assert!(side_chat_room::read_board_for_mcp(id, "", Some(0), 100).unwrap()["messages"].as_array().unwrap().is_empty());
        // 다시 눌러도 구분선은 하나다.
        op("side_chat_room_new_talk", json!({"roomId":id}));
        assert_eq!(get()["messages"].as_array().unwrap().len(), now.len());
        let sent = op("side_chat_room_send", json!({"roomId":id,"text":"@Ann fresh"}));
        tokio::time::timeout(Duration::from_secs(15), async {
            while get()["messages"].as_array().unwrap().last().unwrap()["sender"]["kind"] != "persona" {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        }).await.unwrap();
        assert!(get()["memberStatuses"]["p-00000001"]["epoch"].as_u64().unwrap() > old);
        let (err, read) = crate::mcp::tests_chat::call(caller, "read_room", json!({"afterSeq":0,"limit":100}));
        assert!(!err, "{read}");
        assert_eq!(serde_json::from_str::<Value>(&read).unwrap()["messages"][0], sent["message"]);
    }

    async fn check_room_permissions(root: &std::path::Path, room: &Value) {
        use super::super::side_chat_room;
        let id = &room["id"];
        let op = |op, body| side_chat_room::handle(op, body, 99).unwrap();
        let get = || op("side_chat_room_get", json!({"roomId":id,"window":"main"}));
        let mode = |mode: Value| op("side_chat_room_set_perm_mode", json!({"roomId":id,"mode":mode}));
        let send = |name| op("side_chat_room_send", json!({"roomId":id,"text":name}));
        let wait = |pid: &'static str, status: &'static str| tokio::time::timeout(Duration::from_secs(15), async move {
            loop {
                let snapshot = get();
                let s = snapshot["memberStatuses"][pid].clone();
                // 보드 반영은 별도 스레드다. 대기열에만 있는 멤버도 idle이라, 답이 올라오기 전에
                // 다음 지목을 보내면 첫 지목을 덮어써 가짜 CLI의 두 번째 턴이 오지 않는다.
                let replied = || snapshot["messages"].as_array().unwrap().last()
                    .is_some_and(|m| m["sender"]["personaId"] == pid);
                if s["status"] == status && (status != "idle" || replied()) { break s; }
                assert_ne!(s["status"], "error");
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        });
        op("side_chat_room_update", json!({"roomId":id,"autoDiscuss":{"enabled":false}}));
        mode(json!("manual"));
        send("@Ann");
        let card = wait("p-00000001", "permission").await.unwrap();
        op("side_chat_default_perm_set", json!({"mode":"auto"}));
        let s = get();
        assert_eq!(s["effectivePermMode"], "manual");
        assert_eq!(s["defaultPermMode"], "auto");
        assert_eq!(s["memberStatuses"]["p-00000001"], card);
        let chat = &room["members"][0]["chatId"];
        side_chat::handle("side_chat_decide", json!({
            "chat":chat,"epoch":card["epoch"],"requestId":card["pending"][0]["requestId"],
            "decision":"allow","remember":true
        }), 99).unwrap();
        wait("p-00000001", "idle").await.unwrap();
        assert_eq!(get()["permAllow"], json!(["outsideRead"]));
        assert!(!root.join(".perm").join(format!("{}.json", chat.as_str().unwrap())).exists());
        // Bob 의 두 번째 턴도 같은 카드를 낸다. Ann 이 기억한 종류라 기다리지 않고 끝나야 한다.
        send("@Bob");
        wait("p-00000002", "idle").await.unwrap();
        assert_eq!(op("side_chat_room_forget_allow", json!({"roomId":id,"kind":"outsideRead"}))["permAllow"], json!([]));
        assert_eq!(mode(Value::Null)["effectivePermMode"], "auto");
        op("side_chat_default_perm_set", json!({"mode":"manual"}));
        for global in [true, false] {
            side_chat::close_room_member(chat.as_str().unwrap());
            send("@Ann");
            wait("p-00000001", "idle").await.unwrap();
            send("@Ann");
            wait("p-00000001", "permission").await.unwrap();
            if global {
                op("side_chat_default_perm_set", json!({"mode":"auto"}));
            } else {
                mode(json!("auto"));
            }
            wait("p-00000001", "idle").await.unwrap();
            op("side_chat_default_perm_set", json!({"mode":"manual"}));
        }
    }

    // 방과 타일에 각각 가짜 CLI 를 세운다. 보드 · 실제 stdin 양쪽에서 승인 경계와 고정 깨움을 확인한다.
    async fn check_room_tiles(root: &std::path::Path, log: &std::path::Path, room: &Value, caller: &crate::orchestration::Caller) {
        use super::super::{chat_tile, side_chat_room};
        use crate::side_chat::room::LinkedTileKind;
        let id = room["id"].as_str().unwrap();
        let tile = "ct-room-integration";
        let terminal = "test-terminal";
        let op = |op, body| side_chat_room::handle(op, body, 99).unwrap();
        let board = || op("side_chat_room_get", json!({"roomId":id,"window":"main"}))["messages"].clone();
        let call = |name, args| {
            let (err, text) = crate::mcp::tests_chat::call(caller, name, args);
            assert!(!err, "{text}");
            serde_json::from_str::<Value>(&text).unwrap()
        };
        let denied = |name, args, reason: &str| {
            let (err, text) = crate::mcp::tests_chat::call(caller, name, args);
            assert!(err && text.contains(reason), "{text}");
        };
        let propose = || call("propose_tile_dispatch", json!({"tileId":tile, "title":"Task", "prompt":"original", "reason":"test"}));
        denied("read_chat_tile_summary", json!({"tileId":tile}), "linked-tile-closed");
        denied("propose_tile_dispatch", json!({"tileId":tile,"title":"ok","prompt":"test"}), "not-the-linked-session");
        assert_eq!(call("list_sessions", json!({}))["sessions"][0]["id"], "sc-a");
        let plane = super::super::hub::ai().unwrap();
        {
            let mut map = plane.ctx().lock().unwrap();
            for (stream, kind) in [(terminal, "local"), ("room-ssh", "ssh")] {
                crate::context::report(&mut map, stream.into(), "Shell".into(), kind.into(), "p1".into(), false);
            }
        }
        let stdin = root.join("tile-stdin.log");
        chat_tile::tile_fake_for_test(root, "claude", vec![(STDIN_LOG_ENV.into(), stdin.to_string_lossy().into_owned())]);
        let cwd = root.to_string_lossy().replace('\\', "/");
        chat_tile::handle("chat_tile_open", json!({"chat":tile,"cli":"claude","model":"","mode":{"kind":"fresh","cwd":cwd},"window":"main"}), 99).unwrap();
        let initial = call("list_linked_tiles", json!({}));
        assert_eq!(initial["autoSummarizeLocal"], false);
        for target in [tile, terminal] {
            let row = initial["tiles"].as_array().unwrap().iter().find(|t| t["tileId"] == target).unwrap();
            assert_eq!(row["scope"], "local");
            assert_eq!(row["linked"], false);
            assert_eq!(row["readable"], true);
            assert_eq!(row["autoSummarize"], false);
            assert_eq!(row["autoDispatch"], false);
        }
        assert!(!initial.to_string().contains("room-ssh"));
        assert!(!initial.to_string().contains(&cwd));
        assert_eq!(call("read_chat_tile_summary", json!({"tileId":tile}))["status"], "idle");
        denied("propose_tile_dispatch", json!({"tileId":"room-ssh","title":"ok","prompt":"test"}), "not-the-linked-session");
        for op in ["side_chat_room_set_tile_summary", "side_chat_room_set_tile_delegation"] {
            for remote in ["room-ssh", "missing"] {
                assert!(side_chat_room::handle(op, json!({"roomId":id,"tileId":remote,"kind":"terminal","enabled":true}), 99)
                    .unwrap_err().message.contains("[not-linked]"));
            }
        }
        op("side_chat_room_link_tiles", json!({"roomId":id,"tiles":[
            {"kind":"terminal","tileId":"room-ssh","name":"Remote"}
        ]}));
        let listed = call("list_linked_tiles", json!({}));
        let ssh = listed["tiles"].as_array().unwrap().iter().find(|t| t["tileId"] == "room-ssh").unwrap();
        assert_eq!(ssh["scope"], "remote");
        assert_eq!(ssh["linked"], true);
        assert_eq!(ssh["readable"], false);
        denied("propose_tile_dispatch", json!({"tileId":"room-ssh","title":"ok","prompt":"test"}), "not-the-linked-session");
        let links = json!({"roomId":id,"tiles":[
            {"kind":"chat","tileId":tile,"name":"PRIVATE @Bob","autoDispatch":true,"autoSummarize":false},
            {"kind":"chat","tileId":tile,"name":"duplicate"},
            {"kind":"terminal","tileId":terminal,"name":"Shell"}
        ]});
        op("side_chat_room_link_tiles", links.clone());
        for m in room["members"].as_array().unwrap() {
            assert_eq!(crate::chat_token::links_of(m["chatId"].as_str().unwrap()), [terminal]);
        }
        let list = call("list_linked_tiles", json!({"roomId":"rm-other"}));
        assert_eq!(list["roomId"], id);
        let linked = list["tiles"].as_array().unwrap().iter().find(|l| l["tileId"] == tile).unwrap();
        assert_eq!(linked["autoDispatch"], false);
        assert_eq!(linked["autoSummarize"], true);
        denied("read_chat_tile_summary", json!({"tileId":terminal}), "linked-tile-closed");
        denied("propose_tile_dispatch", json!({"tileId":"elsewhere","title":"ok","prompt":"test"}), "not-the-linked-session");
        denied("propose_tile_dispatch", json!({"tileId":tile,"title":"ok","prompt":" /goal"}), "invalid-prompt");
        for (title, reason) in [(" ".into(), "".into()), ("x".repeat(121), "".into()), ("ok".into(), "x".repeat(501))] {
            denied("propose_tile_dispatch", json!({"tileId":tile,"title":title,"prompt":"ok","reason":reason}), "invalid title");
        }

        let unlink = || op("side_chat_room_link_tiles", json!({"roomId":id,"tiles":[]}));
        unlink();
        side_chat_room::on_tile_completed(tile.into(), LinkedTileKind::Chat, "done");
        assert_eq!(board().as_array().unwrap().len(), 3);
        let summaries = |enabled| op("side_chat_room_update", json!({"roomId":id,"autoSummarizeLocal":enabled}));
        summaries(true);
        chat_tile::handle("chat_tile_send", json!({"chat":tile,"epoch":0,"text":"PRIVATE input","clientId":"first"}), 99).unwrap();
        tokio::time::timeout(Duration::from_secs(15), async {
            while board().as_array().unwrap().len() < 5 {
                tokio::time::sleep(Duration::from_millis(30)).await;
            }
        }).await.unwrap();
        let messages = board();
        let marker = &messages[3];
        assert_eq!(marker["kind"], "tileSummary");
        assert_eq!(marker["sender"]["kind"], "system");
        assert_eq!(marker["tileRef"]["status"], "done");
        assert_eq!(messages[4]["sender"]["name"], "Ann");
        let lines = user_lines(log);
        assert!(lines[2].starts_with(&format!("[aynx-tile-done room={id} seq=4 tile={tile} kind=chat status=done]")));
        assert!(lines[2].contains("read_chat_tile_summary") && !lines[2].contains("PRIVATE") && !lines[2].contains("ok"));
        assert_eq!(call("read_chat_tile_summary", json!({"tileId":tile})),
            json!({"tileId":tile,"cli":"claude","status":"idle","lastTurnText":"ok"}));

        let summary_off = json!({"roomId":id,"tileId":tile,"kind":"chat","enabled":false,"name":"Local override"});
        let saved = op("side_chat_room_set_tile_summary", summary_off);
        assert_eq!(saved["room"]["linkedTiles"][0]["name"], "Local override");
        assert_eq!(saved["room"]["linkedTiles"][0]["autoDispatch"], false);
        assert_eq!(saved["room"]["linkedTiles"][0]["autoSummarize"], false);
        side_chat_room::on_tile_completed(tile.into(), LinkedTileKind::Chat, "failed");
        assert_eq!(board(), messages);
        summaries(false);
        unlink();
        op("side_chat_room_set_perm_mode", json!({"roomId":id,"mode":"auto"}));
        let pending = propose();
        assert_eq!(pending["status"], "pending");
        assert_eq!(pending["autoSent"], false);
        assert!(pending["proposalId"].as_str().unwrap().starts_with("dp-"));
        let card = &board()[5];
        assert_eq!(card["kind"], "dispatchCard");
        assert_eq!(card["dispatch"]["id"], pending["proposalId"]);
        let decide = |p: &Value, decision, edit: Option<&str>| side_chat_room::handle("side_chat_room_dispatch_decide",
            json!({"roomId":id,"proposalId":p["proposalId"],"decision":decision,"editedPrompt":edit}), 99);
        let rejected = decide(&pending, "reject", None).unwrap();
        assert_eq!(rejected["message"]["dispatch"]["status"], "rejected");
        assert!(rejected["message"]["dispatch"]["decidedAt"].is_number());
        assert!(decide(&pending, "send", None).unwrap_err().message.contains("[unknown-proposal]"));
        assert_eq!(user_lines(&stdin), ["PRIVATE input"]);
        let p = propose();
        assert!(decide(&p, "send", Some("/goal")).is_err());
        let sent = decide(&p, "send", Some("edited")).unwrap();
        assert_eq!(sent["message"]["dispatch"]["status"], "approved");
        assert_eq!(board()[6]["dispatch"]["prompt"], "edited");
        let wait = |n| {
            let stdin = &stdin;
            tokio::time::timeout(Duration::from_secs(10), async move {
                while user_lines(stdin).len() < n || chat_tile::assistant_summary(tile).unwrap().status != "idle" {
                    tokio::time::sleep(Duration::from_millis(25)).await;
                }
            })
        };
        wait(2).await.unwrap();
        let delegate = |tile, kind| op("side_chat_room_set_tile_delegation", json!({"roomId":id,"tileId":tile,"kind":kind,"enabled":true}));
        let saved = delegate(tile, "chat");
        assert_eq!(saved["room"]["linkedTiles"][0]["name"], chat_tile::assistant_summary(tile).unwrap().name);
        assert_eq!(saved["room"]["linkedTiles"][0]["autoDispatch"], true);
        assert_eq!(saved["room"]["linkedTiles"][0]["autoSummarize"], false);
        op("side_chat_room_link_tiles", links.clone());
        let auto = propose();
        assert_eq!(auto["status"], "autoSent");
        assert_eq!(auto["autoSent"], true);
        wait(3).await.unwrap();
        assert_eq!(user_lines(&stdin), ["PRIVATE input", "edited", "original"]);
        assert_eq!(board()[7]["dispatch"]["status"], "autoSent");
        let pending_terminal = call("propose_tile_dispatch", json!({"tileId":terminal,"title":"Task","prompt":"ignored"}));
        let failed = decide(&pending_terminal, "send", None).unwrap();
        assert_eq!(failed["message"]["dispatch"]["status"], "failed");
        assert_eq!(failed["message"]["dispatch"]["error"], "[dispatch-unsupported-tile]");
        delegate(terminal, "terminal");
        let failed = call("propose_tile_dispatch", json!({"tileId":terminal,"title":"Task","prompt":"ignored"}));
        assert_eq!(failed["status"], "failed");
        assert_eq!(failed["error"], "[dispatch-unsupported-tile]");
        op("side_chat_room_link_tiles", json!({"roomId":id,"tiles":[]}));
        op("side_chat_room_link_tiles", links);
        let reset = call("list_linked_tiles", json!({}));
        assert!(reset["tiles"].as_array().unwrap().iter().filter(|l| l["linked"] == true).all(|l| l["autoDispatch"] == false && l["autoSummarize"] == true));
        side_chat::detach_window("main");
        op("side_chat_room_mark_read", json!({"roomId":id}));
        side_chat_room::on_tile_completed(terminal.into(), LinkedTileKind::Terminal, "failed");
        tokio::time::timeout(Duration::from_secs(10), async {
            while board().as_array().unwrap().len() < 12 {
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
        }).await.unwrap();
        assert_eq!(board()[10]["tileRef"]["status"], "failed");
        assert_eq!(op("side_chat_room_list", json!({}))["rooms"][0]["room"]["unreadCount"], 2);
        let lines = user_lines(log);
        assert!(lines[3].contains("kind=terminal status=failed]") && lines[3].contains("get_last_command or get_scrollback"));
        chat_tile::handle("chat_tile_close", json!({"chat":tile}), 99).unwrap();
        chat_tile::set_fake_for_test(None);
        chat_tile::set_enabled_for_test(None);
        let mut map = plane.ctx().lock().unwrap();
        map.remove(terminal);
        map.remove("room-ssh");
    }

    /// MCP `tools/call` — `(isError, 결과 글)`.
    async fn mcp_call(port: u16, token: &str, name: &str, args: Value) -> (bool, String) {
        let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": name, "arguments": args } });
        let (status, text) = post_mcp(port, token, body.to_string()).await;
        assert!(status.starts_with("HTTP/1.1 200"), "{status} {text}");
        let v: Value = serde_json::from_str(&text).unwrap();
        (v["result"]["isError"].as_bool().unwrap_or(false), v["result"]["content"][0]["text"].as_str().unwrap().to_string())
    }

    /// 사람 글 줄(stdin 기록에서 `type: user` 의 글).
    fn user_lines(log: &std::path::Path) -> Vec<String> {
        std::fs::read_to_string(log)
            .unwrap_or_default()
            .lines()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .filter(|v| v["type"] == "user")
            .map(|v| {
                let content = &v["message"]["content"];
                content.as_str().or_else(|| content.as_array()?.iter().find_map(|b| b["text"].as_str()))
                    .unwrap_or("").to_string()
            })
            .collect()
    }

    /// 5단계 — **채팅 MCP 토큰 · 연결 칩**(가짜 CLI · 실제 `/mcp`): 띄울 때 그 세대의 토큰이 임시 `--mcp-config`(Aynx 서버 + 사람이 사이드
    /// 채팅에 고른 외부 서버만 — 2026-10-25 · 볼트가 잠겨 비밀 값을 못 준비한 서버는 빼고 `mcp-locked`)에만 들고 →
    /// 목록은 방 도구 넷과 세션 읽기 일곱(작업안 · DB · 조율 없음) → 연결 없으면 `not-linked` → `side_chat_link` 는 서버 거울의 창 타일만(`bad-link` — 하나라도
    /// 아니면 아무것도 바꾸지 않음) · 상한(`too-many-links`) · 연결된 세션들만(다른 id · `sessions` 는 `not-the-linked-session` · `list_sessions` 는
    /// 읽을 수 있는 연결) · 읽기 허용이 꺼진 타일은 그것만 `not-readable` → 연결이 바뀐 뒤 첫 글에만 앱 고정 머리글 → 닫으면 토큰 폐기(401) ·
    /// 임시 파일 지움 · 연결도 잊음. 전역 토큰의 판정은 그대로.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn side_chat_link_and_chat_token_with_fake_cli() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("link");
        let log = root.join("stdin.log");
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        let port = a.ok(Grade::Read, "mcp_coords", json!({})).await["port"].as_u64().unwrap() as u16;
        let global = a.ok(Grade::Read, "mcp_token", json!({})).await["token"].as_str().unwrap().to_string();
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        side_chat::set_fake_for_test(Some(FakeCli {
            exe,
            args: [FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
            env: vec![(FAKE_ENV.into(), "1".into()), (STDIN_LOG_ENV.into(), log.to_string_lossy().into_owned())],
            root: root.to_path_buf(),
            mcp_port: Some(port),
            conv_roots: Vec::new(),
        }));
        // (2026-10-25) 저장된 설정 대신 — 사이드 채팅을 고른 서버 · 고르지 않은 서버 · 비밀 값이 있는 서버(이 서버의 볼트는 없다 = 잠김)
        let ext = |name: &str, side: bool, env: bool| {
            let mut v = json!({ "name": name, "enabled": true, "transport": "stdio", "command": "node", "args": ["srv.mjs"], "side_chat": side });
            if env {
                v["env"] = json!([{ "name": "TOKEN", "secret_ref": "global/x/TOKEN:ref" }]);
            }
            serde_json::from_value::<crate::agent_mcp::McpServer>(v).unwrap()
        };
        side_chat::set_fake_servers_for_test(Some(vec![ext("plain", true, false), ext("tiles", false, false), ext("secret", true, true)]));
        let pid = std::process::id();
        let (sa, sb) = (format!("sclink-a-{pid}"), format!("sclink-b-{pid}"));
        let now = serve::now_ms();
        a.ok(
            Grade::Write,
            "ctx_batch",
            json!({ "ops": [
                { "at": now, "op": "report", "key": sa, "label": "pwsh", "kind": "local", "code": "p1", "optedIn": true, "owner": "main" },
                { "at": now, "op": "update", "key": sa, "status": "ok", "last": null, "scrollbackTail": ["link-line-1"] },
                { "at": now, "op": "report", "key": sb, "label": "secret", "kind": "ssh", "code": "p2", "optedIn": false, "owner": "main" },
            ]}),
        )
        .await;
        let chat = "lnk001";
        let open = json!({ "chat": chat, "cli": "claude", "model": "haiku", "mode": { "kind": "fresh" }, "window": "main" });
        let opened = a.ok(Grade::Write, "side_chat_open", open.clone()).await;
        assert_eq!(opened["links"], json!([]));
        // (2026-11-13) 띄우기 전에도 실을 예정 이름 — 고른 것만 · 볼트가 잠겨 못 실을 `secret` 은 빠진다 · 이름뿐
        assert_eq!(opened["mcpServers"], json!(["plain"]), "열기의 예정 이름");
        // 연결 — 모르는 스트림 · 없는 채팅 · 읽기 등급은 거절.
        assert!(a.err(Grade::Write, "side_chat_link", json!({ "chat": chat, "streams": ["nope-x"] })).await.contains("[bad-link]"));
        assert!(a.err(Grade::Write, "side_chat_link", json!({ "chat": chat, "streams": [sa, "nope-x"] })).await.contains("[bad-link]"));
        let nine: Vec<String> = (0..9).map(|i| format!("{sa}-{i}")).collect();
        assert!(a.err(Grade::Write, "side_chat_link", json!({ "chat": chat, "streams": nine })).await.contains("[too-many-links]"));
        assert_eq!(a.ok(Grade::Read, "side_chat_attach", json!({ "chat": chat, "window": "main" })).await["links"], json!([]), "거절은 아무것도 바꾸지 않는다");
        assert!(a.err(Grade::Write, "side_chat_link", json!({ "chat": "nochat", "streams": [sa] })).await.contains("[session-gone]"));
        assert_eq!(err_code(a.call(Grade::Read, "side_chat_link", json!({ "chat": chat, "streams": [sa] })).await), code::GRADE_MISMATCH);

        // ── 첫 보내기 = 띄우기 — 토큰은 그 세대의 임시 `--mcp-config` 에만 ──
        let r = a.ok(Grade::Write, "side_chat_send", json!({ "chat": chat, "epoch": 0, "text": "hello" })).await;
        assert!(r["link"].is_null(), "머리글을 붙이지 않았으면 답에도 연결이 없다");
        let evs = a.until(chat, |e| t(e) == "turnEnded").await;
        let e = r["epoch"].as_u64().unwrap();
        let cfg_path = root.join(".run").join(format!("{chat}-{e}")).join("mcp.json");
        let cfg: Value = serde_json::from_str(&std::fs::read_to_string(&cfg_path).expect("채팅 mcp.json")).unwrap();
        let servers = cfg["mcpServers"].as_object().unwrap();
        // Aynx 서버 + 사람이 사이드 채팅에 고른 외부 서버만(고르지 않은 것 · 볼트가 잠겨 못 준비한 것은 없다)
        let mut keys: Vec<&str> = servers.keys().map(String::as_str).collect();
        keys.sort();
        assert_eq!(keys, [crate::instance::mcp_name(crate::instance::DEV), "plain"], "Aynx + 고른 서버만");
        assert_eq!(servers["plain"], json!({ "type": "stdio", "command": "node", "args": ["srv.mjs"] }));
        let mcp_ev = evs.iter().map(|e| &e["ev"]).find(|e| t(e) == "mcpServers").expect("실린 외부 서버 이름");
        assert_eq!(mcp_ev["names"], json!(["plain"]));
        assert!(evs.iter().map(|e| &e["ev"]).any(|e| t(e) == "notice" && e["code"] == "mcp-locked" && e["detail"] == "secret"), "{evs:?}");
        let snap = a.ok(Grade::Read, "side_chat_attach", json!({ "chat": chat, "window": "main" })).await;
        assert_eq!(snap["mcpServers"], json!(["plain"]));
        let srv = &servers[crate::instance::mcp_name(crate::instance::DEV)];
        assert_eq!(srv["url"], format!("http://127.0.0.1:{port}/mcp"));
        let tok = srv["headers"]["Authorization"].as_str().unwrap().strip_prefix("Bearer ").unwrap().to_string();
        assert_eq!(tok.len(), 64);
        assert_ne!(tok, global);

        // ── 목록 = 방 보드와 세션 읽기 일곱(늘 같다) · 전역 토큰은 그대로 13 ──
        let names = |body: &str| -> Vec<String> {
            let v: Value = serde_json::from_str(body).unwrap();
            v["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect()
        };
        let list = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }).to_string();
        let (st, body) = post_mcp(port, &tok, list.clone()).await;
        assert!(st.starts_with("HTTP/1.1 200"), "{st}");
        assert_eq!(names(&body), crate::chat_token::SIDE_CHAT_TOOLS.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        let (_, body) = post_mcp(port, &global, list).await;
        // DB 도구(뒷면이 있으면 늘 일곱 — 2026-11-09)는 빼고 센다
        let global_names: Vec<String> = names(&body).into_iter().filter(|n| !crate::mcp::db::is_db_tool(n)).collect();
        assert_eq!(global_names.len(), 13, "전역 토큰의 목록은 그대로");

        // ── 연결 없음 = not-linked · 목록 밖 도구 = 모르는 도구 ──
        let (err, text) = mcp_call(port, &tok, "list_sessions", json!({})).await;
        assert!(err && text.starts_with("not-linked:"), "{text}");
        for other in ["create_execution_plan", "get_operation_results", "wait_for_operation", "start_run", "db_query"] {
            let (err, text) = mcp_call(port, &tok, other, json!({})).await;
            assert!(err && text.starts_with("Unknown tool"), "{other}: {text}");
        }

        // ── 연결 A(읽기 허용) — 그 세션 하나만 · 같은 스트림을 겹쳐 줘도 처음 것만 ──
        let l = a.ok(Grade::Write, "side_chat_link", json!({ "chat": chat, "epoch": e, "streams": [sa, sa] })).await;
        assert_eq!(l["links"].as_array().map(Vec::len), Some(1), "{l}");
        assert_eq!((l["changed"].as_bool(), l["links"][0]["readable"].as_bool(), l["links"][0]["code"].as_str()), (Some(true), Some(true), Some("p1")));
        assert_eq!(a.ok(Grade::Write, "side_chat_link", json!({ "chat": chat, "streams": [sa] })).await["changed"], false);
        let (err, text) = mcp_call(port, &tok, "get_scrollback", json!({ "session": sa })).await;
        assert!(!err && text.contains("link-line-1"), "{text}");
        let (err, text) = mcp_call(port, &tok, "get_scrollback", json!({ "session": sb })).await;
        assert!(err && text.starts_with("not-the-linked-session:"), "{text}");
        let (err, text) = mcp_call(port, &tok, "compare_command_results", json!({ "sessions": [sa, sb] })).await;
        assert!(err && text.starts_with("not-the-linked-session:"), "{text}");
        let (err, text) = mcp_call(port, &tok, "list_sessions", json!({})).await;
        let rows: Value = serde_json::from_str(&text).unwrap();
        assert!(!err && rows.as_array().unwrap().len() == 1 && rows[0]["id"] == sa.as_str(), "{text}");
        assert!(a.ok(Grade::Read, "side_chat_attach", json!({ "chat": chat, "window": "main" })).await["links"][0]["stream"] == sa.as_str());

        // ── 연결이 바뀐 뒤 첫 글에만 머리글(가짜 CLI 의 둘째 글 = 권한 요청 → 허용) ──
        let mut names = serde_json::Map::new();
        names.insert(sa.clone(), json!(" Claude Code "));
        names.insert(sb.clone(), json!("연결 안 된 타일 이름은 쓰지 않는다"));
        let r = a.ok(Grade::Write, "side_chat_send", json!({ "chat": chat, "epoch": e, "text": "second", "linkNames": names })).await;
        assert_eq!(
            r["link"],
            json!({ "labels": ["Claude Code"], "unlinked": false }),
            "붙인 머리글의 연결(화면의 칩 — 보낼 때 실은 칩 이름 · 코드 없음) — 스트림 id 는 없다"
        );
        let evs = a.until(chat, |e| t(e) == "permission").await;
        let req = evs.last().unwrap()["ev"]["requestId"].as_str().unwrap().to_string();
        a.ok(Grade::Write, "side_chat_decide", json!({ "chat": chat, "epoch": e, "requestId": req, "decision": "allow" })).await;
        a.until(chat, |e| t(e) == "turnEnded").await;
        let users = user_lines(&log);
        assert_eq!(users, vec!["hello".to_string(), format!("[연결된 타일: Claude Code · 세션 {sa}] second")], "{users:?}");

        // ── 연결 A + B(B 는 읽기 허용 꺼짐) — A 는 그대로 읽히고 B 만 not-readable · 목록에는 A 만 ──
        let l = a.ok(Grade::Write, "side_chat_link", json!({ "chat": chat, "streams": [sa, sb] })).await;
        assert_eq!(l["changed"], true);
        let views: Vec<(Value, Value)> = l["links"].as_array().unwrap().iter().map(|v| (v["stream"].clone(), v["readable"].clone())).collect();
        assert_eq!(views, vec![(json!(sa), json!(true)), (json!(sb), json!(false))], "연결 순서 그대로");
        let (err, text) = mcp_call(port, &tok, "get_scrollback", json!({ "session": sb })).await;
        assert!(err && text.starts_with("not-readable:") && !text.contains("secret"), "{text}");
        let (err, text) = mcp_call(port, &tok, "get_scrollback", json!({ "session": sa })).await;
        assert!(!err && text.contains("link-line-1"), "{text}");
        let (err, text) = mcp_call(port, &tok, "list_sessions", json!({})).await;
        let rows: Value = serde_json::from_str(&text).unwrap();
        assert!(!err && rows.as_array().unwrap().len() == 1 && rows[0]["id"] == sa.as_str(), "{text}");
        // ── 연결 B 만 = not-readable · 끊기 = not-linked ──
        let l = a.ok(Grade::Write, "side_chat_link", json!({ "chat": chat, "streams": [sb] })).await;
        assert_eq!(l["links"][0]["readable"], false);
        let (err, text) = mcp_call(port, &tok, "list_sessions", json!({})).await;
        assert!(err && text.starts_with("not-readable:"), "{text}");
        let l = a.ok(Grade::Write, "side_chat_link", json!({ "chat": chat, "streams": [] })).await;
        assert!(l["changed"] == true && l["links"] == json!([]));
        let (err, text) = mcp_call(port, &tok, "get_last_command", json!({ "session": sa })).await;
        assert!(err && text.starts_with("not-linked:"), "{text}");

        // ── 닫기 = 토큰 폐기 · 임시 파일 지움 · 연결 잊음 ──
        a.ok(Grade::Write, "side_chat_link", json!({ "chat": chat, "streams": [sa] })).await;
        a.ok(Grade::Write, "side_chat_close", json!({ "chat": chat })).await;
        a.until(chat, |e| t(e) == "exited").await;
        let init = json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" }).to_string();
        let (st, _) = post_mcp(port, &tok, init).await;
        assert!(st.starts_with("HTTP/1.1 401"), "닫힌 채팅의 토큰: {st}");
        assert!(!cfg_path.exists(), "토큰이 든 임시 파일은 프로세스와 함께 지워진다");
        assert_eq!(a.ok(Grade::Write, "side_chat_open", open).await["links"], json!([]), "닫으면 연결도 잊는다");

        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        side_chat::set_fake_for_test(None);
        side_chat::set_fake_servers_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 시험 `proc_id_never_reused`(설계 9절 단계 1 · 리뷰 F1 — 단위 쪽은 `server::chat_proc::tests`)의 **가짜 CLI 통합**: 같은 채팅 id 를 닫고
    /// 옛 끝 정리를 기다리지 않고 곧바로 다시 열어 띄운 세대는 옛 세대보다 크다(예전에는 둘 다 1 — 옛 프로세스의 늦은 끝 정리가 새 세대의
    /// 채팅 토큰을 거둘 수 있었다). 옛 끝 사건 · 새 첫 턴이 어떤 순서로 오든 끝나면: 옛 세대의 호출은 `[stale-chat]` · 옛 토큰은 401 · 새 토큰은 산다.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn proc_id_never_reused_across_close_open_with_fake_cli() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("procid");
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        let port = a.ok(Grade::Read, "mcp_coords", json!({})).await["port"].as_u64().unwrap() as u16;
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        side_chat::set_fake_for_test(Some(FakeCli {
            exe,
            args: [FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
            env: vec![(FAKE_ENV.into(), "1".into())],
            root: root.to_path_buf(),
            mcp_port: Some(port),
            conv_roots: Vec::new(),
        }));
        let chat = "pid001";
        let open = json!({ "chat": chat, "cli": "claude", "model": "haiku", "mode": { "kind": "fresh" }, "window": "main" });
        let token_of = |e: u64| -> String {
            let p = root.join(".run").join(format!("{chat}-{e}")).join("mcp.json");
            let cfg: Value = serde_json::from_str(&std::fs::read_to_string(&p).expect("채팅 mcp.json")).unwrap();
            let auth = cfg["mcpServers"][crate::instance::mcp_name(crate::instance::DEV)]["headers"]["Authorization"].as_str().unwrap();
            auth.strip_prefix("Bearer ").unwrap().to_string()
        };
        let send = |epoch: u64| json!({ "chat": chat, "epoch": epoch, "text": "hello" });

        a.ok(Grade::Write, "side_chat_open", open.clone()).await;
        let e1 = a.ok(Grade::Write, "side_chat_send", send(0)).await["epoch"].as_u64().unwrap();
        a.until(chat, |e| t(e) == "turnEnded").await;
        let t1 = token_of(e1);

        // ── 닫고 곧바로 다시 연다(옛 끝 정리를 기다리지 않는다) — 다시 연 항목은 아직 안 띄움 · 다음 띄우기는 새 전역 세대 ──
        assert_eq!(a.ok(Grade::Write, "side_chat_close", json!({ "chat": chat })).await, true);
        let snap = a.ok(Grade::Write, "side_chat_open", open.clone()).await;
        assert_eq!(snap["epoch"], 0);
        let e2 = a.ok(Grade::Write, "side_chat_send", send(0)).await["epoch"].as_u64().unwrap();
        assert!(e2 > e1, "닫고 다시 연 같은 채팅의 세대가 겹쳤다: {e1} → {e2}");
        let t2 = token_of(e2);
        assert_ne!(t1, t2);
        let (mut old_exit, mut new_end) = (false, false);
        while !(old_exit && new_end) {
            for e in a.until(chat, |_| true).await {
                old_exit |= e["epoch"] == e1 && t(&e["ev"]) == "exited";
                new_end |= e["epoch"] == e2 && t(&e["ev"]) == "turnEnded";
            }
        }

        // ── 옛 세대 — 호출은 stale · 토큰은 401 / 새 세대의 토큰은 옛 끝 정리 뒤에도 산다 ──
        assert!(a.err(Grade::Write, "side_chat_send", send(e1)).await.contains("[stale-chat]"));
        let list = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }).to_string();
        let (st, _) = post_mcp(port, &t1, list.clone()).await;
        assert!(st.starts_with("HTTP/1.1 401"), "옛 세대의 토큰: {st}");
        let (st, _) = post_mcp(port, &t2, list).await;
        assert!(st.starts_with("HTTP/1.1 200"), "옛 끝 정리가 새 세대의 토큰을 거뒀다: {st}");

        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        side_chat::set_fake_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// **고아 자진 종료는 사이드 채팅을 세지 않는다**(`serve::Busy` 머리말 · DB 와 같은 근거): 산 채팅 프로세스만 남은 서버는 고아 시계대로
    /// 끝나고, 끝날 때 그 프로세스를 닫는다.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn orphan_server_with_only_side_chats_exits_and_closes_them() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("orphan");
        fake(&root);
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_millis(800))));
        let mut a = Client::connect(&pipe).await;
        let open = json!({ "chat": "orph01", "cli": "claude", "model": "haiku", "mode": { "kind": "fresh" }, "window": "main" });
        a.ok(Grade::Write, "side_chat_open", open).await;
        a.ok(Grade::Write, "side_chat_send", json!({ "chat": "orph01", "epoch": 0, "text": "hi" })).await;
        a.until("orph01", |e| t(e) == "turnEnded").await;
        assert_eq!(side_chat::live_count(), 1);
        drop(a);
        let exit = tokio::time::timeout(Duration::from_secs(10), server).await.expect("사이드 채팅이 서버를 붙들었다").unwrap();
        assert!(matches!(exit, serve::Exit::Shutdown(ref r) if r.contains("idle")), "{exit:?}");
        assert_eq!(side_chat::live_count(), 0, "끝날 때 채팅을 닫는다");
        side_chat::set_fake_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }
}
