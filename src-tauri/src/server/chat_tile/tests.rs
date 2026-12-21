//! 채팅 모양 AI 타일 표 시험 — 소스 훑기(불변식) · op 판정 · 가짜 CLI 통합(Windows).
//!
//! 가짜 CLI 는 사이드 채팅 시험의 것(`server::tests_side_chat::fake_cli` — 이 시험 실행 파일 자신을 다시 띄운다)을 그대로 쓴다.
//! 진짜 `claude` · `codex` 는 부르지 않는다.

use std::path::Path;

use serde_json::{json, Value};

use super::super::ipc::frame::code;
use super::{handle, FakeCli};

fn lf(s: &str) -> String {
    s.replace("\r\n", "\n")
}

/// 시험용 가짜(`FakeCli` 부터)는 뺀다.
fn src() -> String {
    let s = lf(include_str!("mod.rs"));
    let end = s.find("/// 모델을 부르지 않는 가짜 CLI.").unwrap();
    s[..end].to_string()
}

fn launch_src() -> String {
    lf(include_str!("launch.rs"))
}

fn queue_src() -> String {
    lf(include_str!("queue.rs"))
}

fn proxy_src() -> String {
    lf(include_str!("../chat_tile_proxy.rs"))
}

/// `fn name(` 의 몸(다음 최상위 `\n}` 까지).
fn body_of<'a>(src: &'a str, sig: &str) -> &'a str {
    let at = src.find(sig).unwrap_or_else(|| panic!("{sig} 없음"));
    let rest = &src[at..];
    &rest[..rest.find("\n}").unwrap()]
}

fn code_of(src: &str) -> String {
    src.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n")
}

/// `src/<dir>` 아래 `.rs` 파일들(경로 `/` · 글).
fn sources_under(dir: &str) -> Vec<(String, String)> {
    fn walk(dir: &Path, out: &mut Vec<std::path::PathBuf>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(&p, out);
            } else if p.extension().is_some_and(|x| x == "rs") {
                out.push(p);
            }
        }
    }
    let mut files = Vec::new();
    walk(Path::new(dir), &mut files);
    files.into_iter().map(|f| (f.to_string_lossy().replace('\\', "/"), std::fs::read_to_string(&f).unwrap())).collect()
}

/// 띄우기는 공용 코어의 `chat_proc::start` 하나이고, 그것을 부르는 곳은 [`super::spawn`] 하나, 그것은 [`super::start_ready`] 에서만 · 그것은 보내기 몸
/// [`super::send_text`](창 · 메신저 다리 · 방의 전송 카드) · 되감기 **미리 보기** 갈래 · 검토 · 목표 **정하기 · 이어 하기** 갈래에서만 부른다
/// (되감기 실행 · 속도 · MCP 상태 · 설정 읽기 · 목표 멈춤 · 지우기 · 다리의 목록 읽기는 띄우지 않는다).
#[test]
fn chat_tile_spawns_only_from_the_send_op() {
    let src = src();
    let launch = launch_src();
    assert_eq!(src.matches("chat_proc::start(").count(), 1);
    assert!(body_of(&src, "fn spawn(").contains("chat_proc::start(chat, st, proc, l)"));
    assert_eq!(src.matches("spawn(chat, &mut st)").count(), 1, "띄우기를 부르는 곳은 하나");
    assert!(body_of(&src, "fn start_ready<").contains("spawn(chat, &mut st)?"));
    assert_eq!(code_of(&src).matches("start_ready(").count(), 4, "start_ready 를 부르는 곳은 넷");
    assert_eq!(src.matches("start_ready(&chat, st)?").count(), 3, "검토 · 목표 · 되감기 미리 보기");
    assert!(body_of(&src, "fn send_text<").contains("let mut st = start_ready(chat, st)?;"), "보내기 몸");
    assert!(body_of(&src, "fn op_review(").contains("let mut st = start_ready(&chat, st)?;"));
    assert_eq!(src.matches("send_text(&chat, st, ").count(), 3);
    let assistant = body_of(&src, "pub(crate) fn assistant_send(");
    assert!(assistant.contains("send_text(&chat, st, epoch, text, &[], &[], &[], &client_id)"));
    assert!(assistant.contains("format!(\"sc-{}\", &hex[..32])"));
    assert!(assistant.find("slash_text(text)").unwrap() < assistant.find("lock(&chat.st)").unwrap());
    let gate = assistant.find("chat_gate(true, &bridge_view(&chat, &st), false)").unwrap();
    assert!(assistant.find("lock(&chat.st)").unwrap() < gate && gate < assistant.find("send_text(").unwrap());
    assert!(body_of(&src, "fn op_send(").contains("send_text(&chat, st, b.epoch, &b.text, &images, &files, &b.skills, &b.client_id)?"));
    assert!(body_of(&src, "pub(crate) fn bridge_send(").contains("send_text(&chat, st, epoch, text, &[], &[], &[], &client_id)"));
    assert!(!body_of(&src, "fn op_send(").contains("start_ready("));
    let goal = body_of(&src, "fn op_goal(");
    assert_eq!(goal.matches("start_ready(").count(), 1);
    assert!(goal.contains("let starts = matches!(action, GoalAction::Set { .. } | GoalAction::Resume);"));
    assert!(goal.contains("} else if starts {\n        start_ready(&chat, st)?\n    } else {\n        return Err(fail(\"not-started\""), "정하기 · 이어 하기 갈래 안");
    for f in ["fn op_set_tier(", "fn op_set_compact_at(", "fn op_mcp_status(", "fn op_cli_settings(", "fn op_interrupt(", "fn goal_action<", "fn op_set_perm_mode(", "fn op_set_collab_mode("] {
        assert!(!body_of(&src, f).contains("spawn(") && !body_of(&src, f).contains("start_ready("), "{f}");
    }
    let rewind = body_of(&src, "fn op_rewind(");
    assert_eq!(rewind.matches("start_ready(").count(), 1);
    // 미리 보기 갈래 안 — `if !b.dry_run { … } else if !st.core.has_proc() { start_ready }`
    let branch = &rewind[rewind.find("} else if !st.core.has_proc() {").expect("미리 보기 갈래")..];
    assert!(branch[..branch.find("\n    }").unwrap()].contains("st = start_ready(&chat, st)?;"));
    assert!(rewind.find("if !b.dry_run {").unwrap() < rewind.find("start_ready(").unwrap());
    assert!(src.contains("\"chat_tile_send\" => op_send(body(b)?)"));
    for f in ["fn op_open(", "fn op_subscribe(", "fn close(", "fn expire(", "fn op_compact(", "fn on_event(", "fn shape(", "pub(crate) fn bridge_targets(", "fn bridge_note("] {
        assert!(!body_of(&src, f).contains("spawn(") && !body_of(&src, f).contains("start_ready("), "{f}");
    }
    for (name, s) in [("mod.rs", &src), ("launch.rs", &launch)] {
        for bad in ["spawn_in_job", "std::process::Command", "Command::new", "spawn_shell", "spawn_program", "Stdin::Pipe"] {
            assert!(!s.contains(bad), "{name}: {bad}");
        }
    }
    assert!(!launch.contains("chat_proc::start("), "실행 재료는 띄우지 않는다");
    // 어댑터의 규칙(`agy` fork 거절 · 잘못된 대화 id)은 어댑터를 짓기 **전** 인자 검사(`tile_argv`)에서 먼저 잡는다.
    let prep = body_of(&launch, "pub(super) fn prepare(");
    for (argv, adapter) in [
        ("claude::tile_argv(&o)", "claude::Claude::tile(&o)"),
        ("codex::tile_argv(&o)", "codex::Codex::tile(&o)"),
        ("agy::tile_argv(&o)", "agy::Agy::tile(&o)"),
    ] {
        let a = prep.find(argv).unwrap_or_else(|| panic!("{argv}"));
        let b = prep.find(adapter).unwrap_or_else(|| panic!("{adapter}"));
        assert!(a < b, "{argv} 가 {adapter} 보다 먼저");
    }
    for bad in ["claude::argv(", "producer_argv(", "codex::argv(", "Claude::new(", "Codex::new("] {
        assert!(!launch.contains(bad), "채팅 타일은 제한 인자 · 사이드 채팅 어댑터를 쓰지 않는다: {bad}");
    }
}

/// 사람 글 · 승인 또는 위임한 방의 글 외에 결정과 제어는 사람만 한다. 서버가 권한 요청에 대신 답하는 길은 없다.
/// 세션 op `write`(PTY)를 부르지 않고 MCP · 오케스트레이션은 이 표를 모른다. 메신저 다리가 아는 것은 창구 넷(시험 `bridge_chat_tile_upper_bound`).
#[test]
fn chat_tile_stdin_only_human() {
    let src = src();
    let launch = launch_src();
    let queue = queue_src();
    // 사람 글의 문지기는 하나 — `queue::deliver` 만 `encode_user` 를 부르고, 그것을 부르는 곳은 보내기 몸과 쥔 글 넘기기 둘
    assert_eq!(src.matches(".encode_user(").count(), 0);
    assert_eq!(queue.matches(".encode_user(").count(), 1);
    let deliver = body_of(&queue, "pub(super) fn deliver(");
    assert!(deliver.contains("a.encode_user(&out.text, &out.images, Some(client_id))"));
    assert_eq!(src.matches("queue::deliver(").count(), 1);
    assert_eq!(code_of(&queue).matches("deliver(").count() - code_of(&queue).matches("fn deliver(").count(), 1);
    assert!(body_of(&queue, "pub(super) fn flush_held(").contains("deliver(chat, st, &id, &said, &files, &out)"));
    let body = body_of(&src, "fn send_text<");
    assert!(body.contains("queue::deliver(chat, &mut st, client_id, said, &names, &out)?;"));
    // 쥔 글은 받은 몸 그대로 다시 간다 — 넘기기 · 튕김은 몸을 짓거나 고치지 않는다
    for f in ["pub(super) fn flush_held(", "pub(super) fn bounce("] {
        let b = body_of(&queue, f);
        assert!(!b.contains("Outgoing {") && !b.contains("with_file_refs") && !b.contains(".text ="), "{f}");
    }
    assert_eq!(code_of(&queue).matches("Outgoing {").count(), 1, "구조체 선언뿐 — 몸은 보내기 몸에서만 선다");
    // 서버가 짓는 사건은 받아 둔 글의 상태 둘뿐 — 그 길은 `queue_ev` 하나
    assert_eq!(src.matches("chat_proc::push(").count(), 0);
    assert_eq!(queue.matches("chat_proc::push(").count(), 1);
    assert!(body_of(&queue, "pub(super) fn queue_ev(").contains("matches!(ev, Ev::UserQueued { .. } | Ev::UserDropped { .. })"));
    for (at, _) in code_of(&src).match_indices("queue_ev(") {
        let rest = &code_of(&src)[at..];
        assert!(rest.starts_with("queue_ev(chat, &mut st, ev)"), "{}", &rest[..60.min(rest.len())]);
    }
    for bad in ["log::", "eprintln!", "println!"] {
        assert!(!code_of(&queue).contains(bad), "queue.rs: {bad}");
    }
    // 글은 사람 글 + 서버가 다시 본 첨부 경로 꼬리 하나에서만 선다 · 그림은 서버가 다시 본 것만(창의 보내기 — 다리는 첨부가 없다)
    assert_eq!(body.matches("let text = ").count(), 1);
    assert!(body.contains("let text = super::side_chat::with_file_refs(said, files);"));
    assert!(body.contains("let out = queue::Outgoing { text, images: images.to_vec(), skills: skills.to_vec() };"));
    let send = body_of(&src, "fn op_send(");
    assert!(send.contains("let images = super::side_chat::chat_images(&b.images, cli == Cli::Claude).map_err(as_tile)?;"));
    assert!(send.contains("let files = super::side_chat::files_checked(&b.files).map_err(as_tile)?;"));
    assert_eq!(src.matches(".encode_decision(").count(), 1, "결정 몸 하나");
    let plain = body_of(&src, "fn decide_plain(");
    assert!(plain.contains(".encode_decision(request_id, decision, message)"));
    assert_eq!(plain.matches("chat_proc::apply(chat, st, step)").count(), 1);
    // 결정 몸을 부르는 곳은 창의 결정 · 다리의 카드 답(사유 없음) 둘
    assert_eq!(code_of(&src).matches("decide_plain(").count() - code_of(&src).matches("fn decide_plain(").count(), 2);
    assert!(body_of(&src, "fn op_decide(").contains("decide_plain(&chat, &mut st, &b.request_id, decision, b.message.as_deref())?"));
    assert!(body_of(&src, "pub(crate) fn bridge_resolve(").contains("decide_plain(&chat, &mut st, request_id, decision, None)"));
    assert!(body_of(&src, "fn op_decide(").contains(".encode_tile_answer(&b.request_id, answer)"));
    for (enc, f) in [
        (".encode_set_model(", "fn set_model("),
        (".encode_model_default(", "fn set_model("),
        (".encode_set_effort(", "fn set_effort("),
        (".encode_interrupt(", "fn op_interrupt("),
        (".encode_set_perm_mode(", "fn set_perm_mode("),
        (".encode_set_collab_mode(", "fn op_set_collab_mode("),
        (".encode_tile_answer(", "fn op_decide("),
        (".encode_compact(", "fn op_compact("),
        (".encode_rewind(", "fn op_rewind("),
        (".encode_review(", "fn op_review("),
        (".encode_set_tier(", "fn op_set_tier("),
        (".encode_mcp_status(", "fn op_mcp_status("),
        (".encode_cli_settings(", "fn op_cli_settings("),
        (".encode_stop_task(", "fn op_stop_task("),
        (".encode_set_compact_at(", "fn retune_compact<"),
    ] {
        assert_eq!(src.matches(enc).count(), 1, "{enc}");
        assert!(body_of(&src, f).contains(enc), "{f}");
    }
    // 자동 압축 기준을 맞추는 곳은 기준 op(그 채팅)와 보내기 몸뿐 · 보내기는 띄우기 전에 맞춘다
    assert_eq!(code_of(&src).matches("retune_compact(").count(), 2);
    assert!(body_of(&src, "fn op_set_compact_at(").contains("retune_compact(&chat, st, pct)?"));
    let retune = body.find("retune_compact(chat, st, pct)?").unwrap();
    assert!(body.find("renew(chat, st)?").unwrap() < retune && retune < body.find("start_ready(chat, st)?").unwrap());
    assert_eq!(body_of(&src, "fn retune_compact<").matches("chat_proc::apply(&**chat, &mut st, step)").count(), 1);
    assert!(!body_of(&src, "fn retune_compact<").contains("spawn(") && !body_of(&src, "fn retune_compact<").contains("start_ready("));
    // 목표 줄은 사람 op 둘에서만 — 목표 op 와 [중지] 의 멈춤(active 일 때)
    assert_eq!(src.matches(".encode_goal(").count(), 2);
    assert!(body_of(&src, "fn op_goal(").contains("a.encode_goal(&action)"));
    let stop = body_of(&src, "fn op_interrupt(");
    assert!(stop.contains("a.encode_goal(&GoalAction::Pause)"));
    assert!(stop.find(".encode_interrupt(").unwrap() < stop.find(".encode_goal(").unwrap());
    assert!(stop.contains("let goal_active = st.cli == Cli::Codex && st.goal.as_ref().is_some_and(|g| g.status == \"active\");"));
    // `origin:"user"` 을 싣는 글자는 Codex 어댑터의 `encode_goal` 몸 안에만
    let codex = lf(include_str!("../../side_chat/codex.rs"));
    let codex_code = codex.split("\n#[cfg(test)]").next().unwrap();
    let enc_goal = body_of(codex_code, "    fn encode_goal(");
    let enc_goal = &enc_goal[..enc_goal.find("\n    }").unwrap()];
    assert_eq!(codex_code.matches("\"origin\": \"user\"").count(), 4);
    assert_eq!(enc_goal.matches("\"origin\": \"user\"").count(), 4);
    assert!(!codex_code.contains("\"origin\":\"user\"") && !src.contains("origin"));
    // 스킬은 이름만 · 그다음 사람 글 — 스킬 항목은 그 글과 같은 줄에만 든다. 보내기 몸은 이름을 보고 비우기만 하고(쥘 글도) 싣는 것은 문지기
    assert_eq!(src.matches(".encode_tile_skills(").count(), 2);
    assert!(body.contains("a.encode_tile_skills(skills).map_err(|w| fail(w, \"the skill was not found\"))?;\n        let _ = a.encode_tile_skills(&[]);"));
    assert_eq!(queue.matches(".encode_tile_skills(").count(), 1);
    assert!(deliver.find(".encode_tile_skills(&out.skills)").unwrap() < deliver.find(".encode_user(").unwrap());
    assert!(body_of(&src, "fn op_compact(").contains(".encode_compact(instructions.as_deref())"));
    assert!(body_of(&src, "fn op_rewind(").contains(".encode_rewind(&b.anchor, scope, b.dry_run, last_seen.as_deref())"));
    assert_eq!(src.matches("chat_proc::apply(").count(), 16, "사람의 op 열셋(결정은 늘 허용 · 질문 답만) + 허용 · 거절의 결정 몸 + [중지] 의 목표 멈춤 + 자동 압축 기준 맞추기");
    assert_eq!(queue.matches("chat_proc::apply(").count(), 1, "사람 글은 문지기 하나");
    assert_eq!(deliver.matches("chat_proc::apply(chat, st, step)").count(), 1);
    assert!(!body.contains("chat_proc::apply(") && !send.contains("chat_proc::apply("), "보내기는 문지기를 거친다");
    // 사건 처리는 stdin 에 쓰지 않는다 — 쥔 글 넘기기는 다른 스레드(`flush_soon`)가 항목을 다시 잡고 한다
    assert!(body_of(&src, "fn on_event(").contains("queue::flush_soon(self.id.clone())"));
    assert!(!body_of(&src, "fn on_event(").contains("flush_held("));
    for f in [
        "fn op_interrupt(",
        "fn set_model(",
        "fn set_effort(",
        "fn set_perm_mode(",
        "fn op_set_collab_mode(",
        "fn op_decide(",
        "fn op_compact(",
        "fn op_rewind(",
        "fn op_review(",
        "fn op_goal(",
        "fn op_mcp_status(",
        "fn op_cli_settings(",
        "fn op_stop_task(",
    ] {
        assert_eq!(body_of(&src, f).matches("chat_proc::apply(&*chat, &mut st, step)").count(), 1, "{f}");
    }
    assert_eq!(body_of(&src, "fn op_interrupt(").matches("chat_proc::apply(&*chat, &mut st, pause)").count(), 1);
    assert!(!body_of(&src, "fn op_set_tier(").contains("chat_proc::apply("), "속도는 stdin 없음");
    for f in ["fn on_event(", "fn shape(", "fn bridge_note(", "pub(crate) fn bridge_targets(", "fn bridge_view(", "pub(crate) fn bridge_cards(", "fn bridge_card("] {
        assert!(!body_of(&src, f).contains(".encode_") && !body_of(&src, f).contains("chat_proc::apply("), "{f}: 사건을 받고 stdin 에 쓰지 않는다");
    }
    // 다시 띄울 때의 `--permission-mode` 값은 서버 표의 `perm_mode` 하나에서만(다시 붙는 어댑터도 같은 값으로 권한에 답한다)
    assert_eq!(launch.matches("perm_mode: st.perm_mode.as_deref(),").count(), 7, "Claude · Codex · agy + 원격 Claude · Codex + 다시 붙기 Claude · Codex");
    assert_eq!(launch.matches("perm_mode: None,").count(), 0);
    assert_eq!(code_of(&launch).matches("perm_mode").count(), 14, "그 일곱 줄 밖에는 없다");
    // Codex 협업 모드도 서버 표의 `collab_mode` 하나에서만 · 어댑터 짓기에 한 번(로컬 · 원격 · 다시 붙기)
    assert_eq!(code_of(&launch).matches("collab_mode").count(), 6);
    assert_eq!(launch.matches(".with_collab_mode(st.collab_mode.as_deref())").count(), 3);
    for (name, s) in [("mod.rs", code_of(&src)), ("launch.rs", code_of(&launch))] {
        for bad in ["answer_by", "perm::", "guard::", "PermissionAuto", "policy_answer", "input_target", "\"write\"", "server::sessions", "super::sessions", "session_core", "chat_proc::push("] {
            assert!(!s.contains(bad), "{name}: {bad}");
        }
    }
    assert!(!launch.contains(".encode_"));
    for dir in ["src/mcp", "src/orchestration"] {
        for (name, s) in sources_under(dir).into_iter().filter(|(n, _)| !n.contains("tests")) {
            let code = code_of(s.split("mod tests {").next().unwrap_or(""));
            assert!(!code.contains("chat_tile::") && !code.contains("\"chat_tile_"), "{name} 가 채팅 타일 표 · op 를 안다");
        }
    }
    for f in ["src/mcp.rs", "src/orchestration.rs", "src/server/orchestration_proxy.rs"] {
        let code = code_of(&std::fs::read_to_string(f).unwrap());
        assert!(!code.contains("chat_tile::") && !code.contains("\"chat_tile_"), "{f}");
    }
    // 메신저 다리 — op 이름은 모르고, 표의 창구는 허용 목록(`bridge_chat_tile_upper_bound`)뿐
    let mut bridge = sources_under("src/server/messenger_bridge");
    bridge.push(("src/server/messenger_bridge.rs".into(), std::fs::read_to_string("src/server/messenger_bridge.rs").unwrap()));
    for (name, s) in bridge.into_iter().filter(|(n, _)| !n.contains("tests")) {
        let code = code_of(s.split("mod tests {").next().unwrap_or(""));
        assert!(!code.contains("\"chat_tile_"), "{name} 가 채팅 타일 op 를 안다");
        for (at, _) in code.match_indices("chat_tile::") {
            let word: String = code[at + "chat_tile::".len()..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
            assert!(["bridge_targets", "bridge_send", "bridge_cards", "bridge_resolve"].contains(&word.as_str()), "{name}: chat_tile::{word}");
        }
    }
    use super::super::ipc::{frame, Grade};
    assert_eq!(frame::required_grade("chat_tile_decide"), Some(Grade::Write), "승인 등급 프레임이 아니다");
}

/// 턴 중 보내기가 다리의 문지기를 느슨하게 하지 않는다 — 다리가 보는 항목은 받아 둔 글이 있으면 "도는 중"(쥔 글을 넘기기 전 · 넘긴 글이 읽히기 전에도) ·
/// 다리의 넣기는 보내기 몸 그대로(문지기 `chat_gate` 는 채팅 잠금 안에서 먼저) · 쥔 글 취소는 다리의 창구가 아니다.
#[test]
fn chat_tile_steer_keeps_the_bridge_gate() {
    let src = src();
    let view = body_of(&src, "fn bridge_view(");
    assert!(view.contains("status: if st.queue.is_empty() { st.core.status() } else { Status::Running },"));
    let bridge = body_of(&src, "pub(crate) fn bridge_send(");
    assert!(bridge.find("chat_gate(enabled, &bridge_view(&chat, &st), false)?;").unwrap() < bridge.find("send_text(").unwrap());
    let gate = lf(include_str!("../messenger_bridge/logic.rs"));
    let gate = body_of(&gate, "pub(crate) fn chat_gate(");
    assert!(gate.contains("if !matches!(v.status, Status::Ready | Status::Stopped) || v.bg_agents > 0 || bridge_turn {"));
    assert!(!queue_src().contains("bridge"), "다리는 받아 둔 글에 닿지 않는다");
}

/// 환경은 헤드리스 턴 · 사이드 채팅과 같은 공용 정화 한 번 — AYNX 신호 · 권한 결정 토큰 · 스트림 표지 없음. 사용자 추가 인자 · 폴더 신뢰 판정 ·
/// 사용자 CLI 설정 쓰기 없음.
#[test]
fn chat_tile_env_uses_tile_scrub() {
    let src = src();
    let launch = launch_src();
    let prep = body_of(&launch, "pub(super) fn prepare(");
    assert_eq!(launch.matches("turn::headless_env(").count(), 1);
    assert!(prep.contains("let env = turn::headless_env(std::env::vars(), &add);"));
    assert!(!src.contains("headless_env("));
    for (name, s) in [("mod.rs", &src), ("launch.rs", &launch)] {
        for bad in [
            "env_clear",
            "set_var",
            "STREAM_ENV",
            "AYNX_STREAM",
            "PERMISSION_TOKEN_ENV",
            "SIGNAL_TOKEN_ENV",
            "AYNX_PERMISSION",
            "AYNX_SIGNAL",
            "agent_extra_args",
            "agent_args::",
            "hasTrustDialogAccepted",
            "trust_level",
            ".claude.json",
            "config.toml",
            "codex_mcp_names",
            "--setting-sources",
            "--allowedTools",
            "--permission-mode",
            "dangerously",
        ] {
            assert!(!s.contains(bad), "{name}: {bad}");
        }
    }
    // Codex 의 PATH 거르기 · 데몬 인자는 사이드 채팅과 같다.
    assert!(prep.contains("crate::codex_launch::apply_tile_path(&mut add, launch.as_ref());"));
    assert!(prep.contains("a.extend(crate::codex_launch::codex_extra_args(launch.as_ref()));"));
}

/// 토큰 값이 닿는 곳은 실행 재료 셋(Claude 임시 `--mcp-config` 본문 · Codex 환경 · agy 어댑터의 세션 열기 줄 — 원격은 원격 실행 폴더의 파일 글자 둘)뿐 — GUI 껍데기는 토큰 표를 모르고, 스냅숏 · 목록 · 사건 ·
/// 로그에 없고, 토큰을 든 구조는 `Debug` 를 파생하지 않는다. (값이 실제로 새지 않는지는 가짜 CLI 통합이 본다.)
#[test]
fn chat_tile_token_never_reaches_frontend() {
    let src = src();
    let launch = launch_src();
    assert!(!proxy_src().contains("chat_token"), "chat_tile_proxy.rs 가 채팅 토큰 표를 안다");
    assert_eq!(body_of(&launch, "pub(super) fn prepare(").matches("m.token").count(), 3, "로컬에서 토큰 값을 쓰는 곳은 셋");
    // 원격 둘(Claude `mcp.json` 글자 · Codex `env` 글자)은 `tests_remote::remote_chat_token_not_in_argv_ledger_frontend` 가 본다
    assert_eq!(launch.matches("m.token").count(), 5);
    assert!(launch.contains("claude::mcp_config(m.name, &m.url, &m.token)"));
    assert!(launch.contains("add.push((crate::tile_env::MCP_TOKEN_ENV.to_string(), m.token.clone()));"));
    // agy — 어댑터에 넘겨 세션 열기 줄(ACP `mcpServers`)에만 싣는다 · 외부 MCP 는 세 CLI 가 같은 준비(`external_mcp` — 티켓 모양)를 받는다
    assert!(body_of(&launch, "pub(super) fn prepare(").contains("mcp: mcp.as_ref().map(|m| agy::AynxMcp { name: m.name, url: &m.url, token: &m.token }),"));
    assert!(launch.contains("let ext = external_mcp(st.cli, &st.cwd, &mut notices);"));
    assert_eq!(launch.matches("external_mcp(").count(), 2, "정의 + 부르기 하나");
    assert_eq!(body_of(&launch, "pub(super) fn prepare(").matches("external: &ext,").count(), 2, "Codex · agy");
    assert_eq!(launch.matches("chat_token::issue_tile(").count(), 1);
    assert!(body_of(&launch, "fn chat_mcp_on(").contains("crate::chat_token::issue_tile(id, proc)"));
    assert!(!src.contains("issue_tile(") && !src.contains(".token"));
    // 맥락 사용량의 토큰 수 칸(`preTokens` · `postTokens`)은 자격 증명이 아니다 — 그 낱말만 빼고 본다
    let counts = |s: &str| s.replace("preTokens", "").replace("postTokens", "").replace("pre_tokens", "").replace("post_tokens", "").to_ascii_lowercase();
    for f in ["fn snapshot(", "fn list(", "fn emit("] {
        assert!(!counts(body_of(&src, f)).contains("token"), "{f} 에 토큰");
    }
    for (name, s) in [("mod.rs", &src), ("launch.rs", &launch)] {
        for line in s.lines().filter(|l| l.contains("log::line(") || l.contains("hub::emit(") || l.contains("json!({")) {
            assert!(!counts(line).contains("token"), "{name}: {line}");
        }
    }
    let at = launch.find("struct ChatMcp").unwrap();
    let before = &launch[..at];
    let head: Vec<&str> = before.lines().rev().take(2).collect();
    assert!(head.iter().all(|l| !l.contains("derive(")), "ChatMcp 에 derive");
    // 끝 정리는 토큰 먼저 — on_ending 은 그 세대의 토큰만(장부는 항목 수명) · 표에서 빼는 닫기의 순서는
    // `chat_tile_links_for_the_entry_lifetime` 이 본다.
    let ending = body_of(&src, "fn on_ending(");
    assert!(ending.contains("crate::chat_token::revoke(&self.id, proc);"));
    assert!(!ending.contains("release_stream"), "프로세스 끝은 장부를 놓지 않는다");
}

/// 외부 MCP 목록은 프런트가 못 끼운다 — op 몸에 서버 · 명령 · URL · 환경 칸이 없고, 띄울 때의 목록은 저장된 설정 하나(`agent_mcp::chat_tile_servers`).
#[test]
fn chat_tile_ops_take_no_server_list() {
    let src = src();
    let launch = launch_src();
    let mut bodies = Vec::new();
    for (at, _) in src.match_indices("\nstruct ").chain(src.match_indices("\nenum ")) {
        let rest = &src[at + 1..];
        let name = rest.split_whitespace().nth(1).unwrap_or("");
        if name.ends_with("Body") {
            bodies.push(&rest[..rest.find("\n}").unwrap()]);
        }
    }
    assert!(bodies.len() >= 9, "op 몸을 다 찾았다: {}", bodies.len());
    for b in &bodies {
        for bad in ["McpServer", "mcp_servers", "servers", "command", "url", "headers", "env", "args"] {
            assert!(!b.contains(bad), "op 몸에 {bad}: {b}");
        }
    }
    assert_eq!(launch.matches("agent_mcp::chat_tile_servers(").count(), 1, "설정을 읽는 곳은 하나");
    assert!(body_of(&launch, "fn picked_servers(").contains("crate::agent_mcp::chat_tile_servers(agent, Some(cwd))"));
    assert!(!src.contains("agent_mcp::"));
    // 채팅 타일 능력(agy 포함)의 고르기는 채팅 타일만 — 사이드 채팅 · 프로듀서 · 터미널 모양 장식은 모른다
    let mut others = sources_under("src/server/producer");
    for f in ["src/server/side_chat.rs", "src/agent_tile.rs", "src/agent_autorun.rs"] {
        others.push((f.into(), std::fs::read_to_string(f).unwrap()));
    }
    for (name, s) in others.into_iter().filter(|(n, _)| !n.contains("tests")) {
        assert!(!s.contains("chat_tile_servers") && !s.contains("chat_tile_selected") && !s.contains("chat_mcp_agent"), "{name}");
    }
    let proxy = proxy_src();
    for bad in ["McpServer", "mcp_servers", "agent_mcp"] {
        assert!(!proxy.contains(bad), "GUI 프록시가 {bad} 를 싣는다");
    }
}

// ---------------------------------------------------------------------------
// op 판정(프로세스 없음)
// ---------------------------------------------------------------------------

fn scratch(tag: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("aynx-chattile-{tag}-{}-{}", std::process::id(), crate::token::generate_token().unwrap()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn slash(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/")
}

fn new_id(n: u32) -> String {
    format!("ct-0000{n:04x}-1111-4222-8333-{:012x}", std::process::id())
}

fn reason(r: Result<Value, super::super::ipc::WireError>) -> String {
    match r {
        Ok(v) => panic!("실패가 아님: {v}"),
        Err(e) => {
            assert!(e.code == super::CHAT_TILE || e.code == code::BAD_BODY, "{}", e.code);
            e.message
        }
    }
}

/// 가짜 Claude 대화 파일 하나(`<루트>/<폴더>/<id>.jsonl` — cwd 를 기록) · 10분 전에 쓰인 것으로.
fn claude_conversation(root: &Path, id: &str, cwd: &Path) {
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
    let path = dir.join(format!("{id}.jsonl"));
    std::fs::write(&path, body).unwrap();
    let f = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
    f.set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(600)).unwrap();
}

fn fake_no_cli(root: &Path, conv_root: &Path) {
    super::set_fake_for_test(Some(FakeCli {
        exe: "no-such-cli.exe".into(),
        args: Vec::new(),
        env: Vec::new(),
        root: root.to_path_buf(),
        mcp_port: None,
        conv_roots: vec![("claude", conv_root.to_path_buf())],
        servers: Vec::new(),
    }));
}

fn linked(chat: &str) -> bool {
    crate::agent_state::conversation_links().iter().any(|r| r.streams.iter().any(|s| s == chat))
}

fn listed(chat: &str) -> bool {
    handle("chat_tile_list", json!({}), 0).unwrap().as_array().unwrap().iter().any(|r| r["chat"] == chat)
}

fn open(chat: &str, mode: Value, window: Value) -> Result<Value, super::super::ipc::WireError> {
    handle("chat_tile_open", json!({ "chat": chat, "cli": "claude", "model": "", "effort": "", "mode": mode, "window": window }), 0)
}

/// 다른 스트림(터미널 타일 · 다른 채팅 타일)이 장부에 link 한 대화는 `[conversation-busy]` · 자기 `ct-` 만 link 한 대화는 통과 · 표에 이미 있는 같은
/// 대화는 판정하지 않는다 · 틀린 id · 색인에 없는 대화는 거절.
#[test]
fn chat_tile_resume_refuses_open_conversation() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("resume");
    let conv_root = root.join("convs");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let conv = format!("2b2b2b2b-0000-4000-8000-{:012x}", std::process::id());
    claude_conversation(&conv_root, &conv, &cwd);
    fake_no_cli(&root, &conv_root);
    super::set_enabled_for_test(Some(true));
    let chat = new_id(1);
    let other = format!("s-other-{}", std::process::id());
    let resume = json!({ "kind": "resume", "conv": conv });

    let handoff = json!({ "kind": "resume", "conv": conv, "handoffStream": other });
    let file = conv_root.join("proj-dir").join(format!("{conv}.jsonl"));
    std::fs::OpenOptions::new().write(true).open(file).unwrap().set_modified(std::time::SystemTime::now()).unwrap();
    assert!(reason(open(&chat, handoff.clone(), json!("main"))).contains("[conversation-recent]"));
    crate::agent_state::link_stream("claude", &conv, &other);
    assert!(reason(open(&chat, resume.clone(), json!("main"))).contains("[conversation-busy]"));
    let also = "s-second-owner";
    crate::agent_state::link_stream("claude", &conv, also);
    assert!(reason(open(&chat, handoff.clone(), json!("main"))).contains("[conversation-busy]"));
    assert!(!listed(&chat), "거절이면 표에 세우지 않는다");
    crate::agent_state::release_stream("claude", &conv, also);
    open(&chat, handoff.clone(), json!("main")).unwrap();
    assert!(reason(open(&new_id(2), handoff, json!("main"))).contains("[conversation-busy]"));
    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));
    crate::agent_state::release_stream("claude", &conv, &other);
    // 서버가 다시 뜬 뒤 같은 잎이 다시 세울 때 — 자기 link 는 판정에서 뺀다
    crate::agent_state::link_stream("claude", &conv, &chat);
    let snap = open(&chat, resume.clone(), json!("main")).unwrap();
    assert!(linked(&chat), "resume 으로 세운 항목은 보내기 전부터 장부에 있다");
    assert_eq!(snap["conversationId"], conv.as_str());
    assert_eq!(snap["cwd"], slash(&cwd).as_str(), "cwd 는 대화 색인의 기록된 폴더");
    assert_eq!((snap["epoch"].as_u64(), snap["status"].as_str()), (Some(0), Some("stopped")));
    // 표에 이미 있는 같은 대화 — 다른 곳이 열었어도 판정 · 색인 읽기를 건너뛰고 그 항목을 돌려준다
    crate::agent_state::link_stream("claude", &conv, &other);
    assert_eq!(open(&chat, resume.clone(), json!(null)).unwrap()["conversationId"], conv.as_str());
    crate::agent_state::release_stream("claude", &conv, &other);
    crate::agent_state::release_stream("claude", &conv, &chat);

    assert!(reason(open(&new_id(2), json!({ "kind": "resume", "conv": "not-a-uuid" }), json!("main"))).contains("[bad-conversation]"));
    let missing = json!({ "kind": "resume", "conv": "3c3c3c3c-0000-4000-8000-000000000003" });
    assert!(reason(open(&new_id(2), missing, json!("main"))).contains("[conversation-not-found]"));
    assert!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap() == json!(true));
    super::set_enabled_for_test(None);
    super::set_fake_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// fresh 폴더는 이 PC 의 있는 절대 폴더만(상대 · UNC · 없음 · 파일 → `[bad-cwd]` · `null` = 홈) · 설정을 끄면 새 fresh 만 `[chat-tile-off]`(resume ·
/// 있던 항목은 통과) · id 판정 순서 · 사이드 채팅 표는 `ct-` 를 받지 않는다 · fork 는 몸 오류 · 새 항목은 떼어 둔 채 선다.
#[test]
fn chat_tile_open_checks_cwd_and_setting() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("open");
    let conv_root = root.join("convs");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let file = root.join("a-file.txt");
    std::fs::write(&file, b"x").unwrap();
    let conv = format!("4d4d4d4d-0000-4000-8000-{:012x}", std::process::id());
    claude_conversation(&conv_root, &conv, &cwd);
    fake_no_cli(&root, &conv_root);
    super::set_enabled_for_test(Some(true));
    let fresh = |p: Value| json!({ "kind": "fresh", "cwd": p });
    let a = new_id(10);

    for bad in [json!("work"), json!(r"\\server\share"), json!("//server/share"), json!(slash(&root.join("none"))), json!(slash(&file)), json!("")] {
        assert!(reason(open(&a, fresh(bad.clone()), json!("main"))).contains("[bad-cwd]"), "{bad}");
    }
    let home = open(&a, fresh(json!(null)), json!("main")).unwrap();
    assert!(!home["cwd"].as_str().unwrap().contains('\\') && Path::new(home["cwd"].as_str().unwrap()).is_dir(), "null = 홈");
    assert!(handle("chat_tile_close", json!({ "chat": a }), 0).unwrap() == json!(true));
    let snap = open(&a, fresh(json!(cwd.to_string_lossy())), json!("main")).unwrap();
    assert_eq!(snap["cwd"], slash(&cwd).as_str(), "서버가 `/` 로 적는다");
    for k in ["window", "home", "subs", "token"] {
        assert!(snap.get(k).is_none(), "스냅숏에 {k}");
    }
    let row = handle("chat_tile_list", json!({}), 0).unwrap();
    let row = row.as_array().unwrap().iter().find(|r| r["chat"] == a.as_str()).unwrap().clone();
    assert_eq!((row["detached"].as_bool(), row["subs"].as_u64()), (Some(true), Some(0)), "새 항목은 첫 구독 전까지 떼어 둔다");
    assert!(row.get("window").is_none() && row.get("home").is_none());
    assert_eq!((row["pending"].as_u64(), row["bgAgents"].as_u64()), (Some(0), Some(0)), "판 55 — 권한 카드 · 백그라운드 에이전트 수");

    // 설정 끔 — 새 fresh 만 거절
    super::set_enabled_for_test(Some(false));
    assert!(reason(open(&new_id(11), fresh(json!(cwd.to_string_lossy())), json!("main"))).contains("[chat-tile-off]"));
    assert!(open(&a, fresh(json!(cwd.to_string_lossy())), json!("main")).is_ok(), "있던 항목은 계속");
    let r = new_id(12);
    assert!(open(&r, json!({ "kind": "resume", "conv": conv }), json!("main")).is_ok(), "resume 은 거절하지 않는다");
    super::set_enabled_for_test(Some(true));

    // id · 몸 판정
    assert!(reason(open("pc-abc", fresh(json!(null)), json!("main"))).contains("[wrong-chat-kind]"));
    assert!(reason(open("sc0001", fresh(json!(null)), json!("main"))).contains("[wrong-chat-kind]"));
    assert!(reason(open("../x", fresh(json!(null)), json!("main"))).contains("[bad-chat]"));
    assert!(reason(handle("chat_tile_close", json!({ "chat": "pc-abc" }), 0)).contains("[wrong-chat-kind]"));
    assert_eq!(handle("chat_tile_close", json!({ "chat": new_id(13) }), 0).unwrap(), json!(false), "없던 항목");
    let gone = handle("chat_tile_send", json!({ "chat": new_id(13), "epoch": 0, "text": "x", "clientId": "c1" }), 0);
    assert!(reason(gone).contains("[session-gone]"));
    assert!(reason(handle("chat_tile_subscribe", json!({ "chat": new_id(13), "window": "main" }), 0)).contains("[session-gone]"));
    let bogus = handle("chat_tile_open", json!({ "chat": new_id(14), "cli": "claude", "model": "", "mode": { "kind": "bogus" } }), 0);
    assert_eq!(bogus.unwrap_err().code, code::BAD_BODY);
    let badcli = handle("chat_tile_open", json!({ "chat": new_id(14), "cli": "gemini", "model": "", "mode": fresh(json!(null)) }), 0);
    assert!(reason(badcli).contains("[bad-cli]"));
    let badm = handle("chat_tile_open", json!({ "chat": new_id(14), "cli": "claude", "model": "x --dangerously", "mode": fresh(json!(null)) }), 0);
    assert!(reason(badm).contains("[bad-model]"));
    for (text, id) in [("  ", "c1"), ("x", ""), ("x", &"c".repeat(65)[..])] {
        let r = handle("chat_tile_send", json!({ "chat": a, "epoch": 0, "text": text, "clientId": id }), 0);
        assert!(reason(r).contains("[bad-text]"), "{text:?} {id:?}");
    }
    assert!(reason(handle("chat_tile_send", json!({ "chat": a, "epoch": 7, "text": "x", "clientId": "c1" }), 0)).contains("[stale-chat]"));
    assert!(reason(handle("chat_tile_decide", json!({ "chat": a, "epoch": 0, "requestId": "r", "decision": "maybe" }), 0)).contains("[bad-decision]"));
    assert!(reason(handle("chat_tile_decide", json!({ "chat": a, "epoch": 0, "requestId": "r", "decision": "allow" }), 0)).contains("[unknown-request]"));
    // 프로세스가 없으면 표만 고친다(다음 띄우기가 쓴다)
    assert_eq!(handle("chat_tile_set_model", json!({ "chat": a, "epoch": 0, "model": "sonnet" }), 0).unwrap(), json!(false));
    assert_eq!(handle("chat_tile_set_effort", json!({ "chat": a, "epoch": 0, "effort": "high" }), 0).unwrap(), json!(false));
    assert_eq!(handle("chat_tile_interrupt", json!({ "chat": a, "epoch": 0 }), 0).unwrap(), json!(false));
    let snap = handle("chat_tile_attach", json!({ "chat": a }), 0).unwrap();
    assert_eq!((snap["model"].as_str(), snap["effort"].as_str()), (Some("sonnet"), Some("high")));
    assert!(reason(handle("chat_tile_set_effort", json!({ "chat": a, "epoch": 0, "effort": "x y" }), 0)).contains("[bad-effort]"));
    // Default(빈 값) — 띄운 적 없는 새 대화는 값만 비운다 · 처음 모델을 모르는 지난 대화는 `[default-unknown]`(고른 값 그대로)
    assert_eq!(handle("chat_tile_set_model", json!({ "chat": a, "epoch": 0, "model": "" }), 0).unwrap(), json!(false));
    assert_eq!(handle("chat_tile_set_effort", json!({ "chat": a, "epoch": 0, "effort": null }), 0).unwrap(), json!(false));
    let snap = handle("chat_tile_attach", json!({ "chat": a }), 0).unwrap();
    assert_eq!((&snap["model"], &snap["effort"], &snap["defaultKnown"]), (&json!(""), &Value::Null, &json!(false)));
    assert_eq!(handle("chat_tile_set_model", json!({ "chat": r, "epoch": 0, "model": "" }), 0).unwrap(), json!(false), "이미 Default");
    assert_eq!(handle("chat_tile_set_model", json!({ "chat": r, "epoch": 0, "model": "sonnet" }), 0).unwrap(), json!(false));
    assert!(reason(handle("chat_tile_set_model", json!({ "chat": r, "epoch": 0, "model": "" }), 0)).contains("[default-unknown]"));
    assert_eq!(attach(&r)["model"], "sonnet");
    assert!(reason(handle("chat_tile_set_model", json!({ "chat": a, "epoch": 0, "model": "x y" }), 0)).contains("[bad-model]"));
    // 사이드 채팅 표는 채팅 타일 id 를 받지 않는다
    let side = super::super::side_chat::handle(
        "side_chat_open",
        json!({ "chat": a, "cli": "claude", "model": "", "mode": { "kind": "fresh" }, "window": "main" }),
        0,
    );
    assert!(side.unwrap_err().message.contains("[wrong-chat-kind]"));

    for id in [&a, &r] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_enabled_for_test(None);
    super::set_fake_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn chat_tile_open_fork_and_launch() {
    use super::super::chat_proc::{Host, ProcId};
    use super::Cli;
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("open-fork");
    let claude_root = root.join("claude-convs");
    let codex_root = root.join("codex-convs");
    let orig_dir = root.join("orig");
    let gone_dir = root.join("gone");
    let target_dir = root.join("target-wt");
    for d in [&orig_dir, &gone_dir, &target_dir] {
        std::fs::create_dir_all(d).unwrap();
    }
    let pid = std::process::id();
    let c_conv = format!("5e5e5e5e-0000-4000-8000-{:012x}", pid);
    let c_gone = format!("6f6f6f6f-0000-4000-8000-{:012x}", pid);
    let x_conv = format!("7a7a7a7a-0000-4000-8000-{:012x}", pid);
    claude_conversation(&claude_root, &c_conv, &orig_dir);
    claude_conversation(&claude_root, &c_gone, &gone_dir);
    codex_conversation(&codex_root, &x_conv, &orig_dir);
    std::fs::remove_dir_all(&gone_dir).unwrap();

    super::set_fake_for_test(Some(FakeCli {
        exe: "no-such-cli.exe".into(),
        args: Vec::new(),
        env: Vec::new(),
        root: root.clone(),
        mcp_port: None,
        conv_roots: vec![("claude", claude_root), ("codex", codex_root)],
        servers: Vec::new(),
    }));
    super::set_enabled_for_test(Some(true));

    // 원본이 다른 채팅 타일에 열려 있어도 포크는 통과한다
    let resume_chat = new_id(20);
    open(&resume_chat, json!({ "kind": "resume", "conv": c_conv }), json!("main")).unwrap();

    let fork_c = new_id(21);
    let target_s = slash(&target_dir);
    let snap = open(&fork_c, json!({ "kind": "fork", "from": c_conv, "cwd": target_s }), json!("main")).unwrap();
    assert_eq!((&snap["conversationId"], &snap["forkFrom"], &snap["cwd"]), (&Value::Null, &json!(c_conv), &json!(target_s)));
    assert!(!linked(&fork_c), "첫 턴 전 포크는 장부에 link 하지 않는다");

    // 원래 폴더가 사라진 대화도 target_dir 가 있으면 가져올 수 있다
    let fork_gone = new_id(22);
    let snap_gone = open(&fork_gone, json!({ "kind": "fork", "from": c_gone, "cwd": target_s }), json!("main")).unwrap();
    assert_eq!((&snap_gone["forkFrom"], &snap_gone["cwd"]), (&json!(c_gone), &json!(target_s)));

    // Codex 포크
    let fork_x = new_id(23);
    let snap_x = handle(
        "chat_tile_open",
        json!({ "chat": fork_x, "cli": "codex", "model": "", "effort": "", "mode": { "kind": "fork", "from": x_conv, "cwd": target_s }, "window": "main" }),
        0,
    )
    .unwrap();
    assert_eq!((&snap_x["conversationId"], &snap_x["forkFrom"], &snap_x["cwd"]), (&Value::Null, &json!(x_conv), &json!(target_s)));

    // launch::prepare 검증 — Claude
    {
        let chat = super::find(&fork_c).unwrap();
        let st = chat.state();
        let proc = ProcId::next();
        super::note_argv_for_test(&[]);
        let l = super::launch::prepare(&chat.id, &st, proc).unwrap();
        drop(l);
        crate::chat_token::revoke(&fork_c, proc);
        let argv = super::argv_for_test();
        let at = argv.iter().position(|x| x == "--resume").expect("resume flag");
        assert_eq!((argv[at + 1].as_str(), argv[at + 2].as_str()), (c_conv.as_str(), "--fork-session"));
        let sid_at = argv.iter().position(|x| x == "--session-id").expect("session-id flag");
        assert_ne!(argv[sid_at + 1], c_conv);
    }

    // launch::prepare 검증 — Codex thread/fork + TurnStarted 후 conversationId 승격 · forkFrom 비움
    {
        let chat = super::find(&fork_x).unwrap();
        let mut st = chat.state();
        let proc = ProcId::next();
        super::note_argv_for_test(&[]);
        let mut l = super::launch::prepare(&chat.id, &st, proc).unwrap();
        let _hs = l.adapter.handshake();
        let hs_res = r#"{"id":1,"result":{"userAgent":"codex/0.116"}}"#;
        let step = l.adapter.on_line(hs_res);
        assert!(step.stdin.iter().any(|line| line.contains("\"method\":\"thread/fork\"") && line.contains(&x_conv)), "{:?}", step.stdin);
        let new_id_str = format!("8b8b8b8b-0000-4000-8000-{:012x}", pid);
        chat.on_event(
            &mut st,
            proc,
            1,
            &super::Ev::Ready { cli: Cli::Codex, version: None, model: None, models: Vec::new(), efforts: Default::default(), conversation_id: Some(new_id_str.clone()) },
        );
        chat.on_event(&mut st, proc, 2, &super::Ev::TurnStarted { turn: Some("t1".into()) });
        drop(l);
        crate::chat_token::revoke(&fork_x, proc);
        let after = super::snapshot(&chat, &st);
        assert_eq!((&after["conversationId"], &after["forkFrom"]), (&json!(new_id_str), &Value::Null));
    }

    // [여기서 분기] — 기준점은 그 턴의 사람 줄 · Claude 는 띄울 때 다음 사람 줄의 부모까지 · Codex 는 `lastTurnId`
    let c_two = format!("9d9d9d9d-0000-4000-8000-{:012x}", pid);
    let (u1, a1, s1, u2) = (
        "aaaa0001-0000-4000-8000-000000000001",
        "bbbb0001-0000-4000-8000-000000000001",
        "cccc0001-0000-4000-8000-000000000001",
        "aaaa0002-0000-4000-8000-000000000002",
    );
    {
        let cwd = orig_dir.to_string_lossy();
        let human = |uuid: &str, parent: Option<&str>, text: &str| {
            json!({ "type": "user", "uuid": uuid, "parentUuid": parent, "cwd": cwd, "sessionId": c_two,
                    "message": { "role": "user", "content": text }, "origin": { "kind": "human" } })
        };
        let lines = [
            human(u1, None, "first"),
            json!({ "type": "assistant", "uuid": a1, "parentUuid": u1, "message": { "model": "claude-haiku", "content": [{ "type": "text", "text": "one" }] } }),
            json!({ "type": "system", "subtype": "stop_hook_summary", "uuid": s1, "parentUuid": a1 }),
            human(u2, Some(s1), "second"),
        ];
        let body: String = lines.iter().map(|v| v.to_string() + "\n").collect();
        std::fs::write(root.join("claude-convs").join("proj-dir").join(format!("{c_two}.jsonl")), body).unwrap();
    }
    let branch_c = new_id(29);
    let snap_b = open(&branch_c, json!({ "kind": "fork", "from": c_two, "cwd": target_s, "at": u1.to_uppercase() }), json!("main")).unwrap();
    assert_eq!((&snap_b["forkFrom"], &snap_b["forkAt"]), (&json!(c_two), &json!(u1)), "기준점은 소문자로");
    {
        let chat = super::find(&branch_c).unwrap();
        let st = chat.state();
        let proc = ProcId::next();
        super::note_argv_for_test(&[]);
        drop(super::launch::prepare(&chat.id, &st, proc).unwrap());
        crate::chat_token::revoke(&branch_c, proc);
        let argv = super::argv_for_test();
        let at = argv.iter().position(|x| x == "--resume").expect("resume flag");
        let want = [c_two.as_str(), "--resume-session-at", s1, "--fork-session"];
        assert_eq!(argv[at + 1..at + 5].iter().map(String::as_str).collect::<Vec<_>>(), want);
    }
    // 끝 턴은 자를 자리가 없다(대화 끝까지)
    let branch_last = new_id(30);
    open(&branch_last, json!({ "kind": "fork", "from": c_two, "cwd": target_s, "at": u2 }), json!("main")).unwrap();
    {
        let chat = super::find(&branch_last).unwrap();
        let st = chat.state();
        let proc = ProcId::next();
        super::note_argv_for_test(&[]);
        drop(super::launch::prepare(&chat.id, &st, proc).unwrap());
        crate::chat_token::revoke(&branch_last, proc);
        assert!(!super::argv_for_test().iter().any(|x| x == "--resume-session-at"));
    }
    assert!(reason(open(&new_id(31), json!({ "kind": "fork", "from": c_two, "cwd": target_s, "at": a1 }), json!("main"))).contains("[bad-anchor]"), "답 줄은 기준점이 아니다");
    assert!(reason(open(&new_id(31), json!({ "kind": "fork", "from": c_two, "cwd": target_s, "at": "../x" }), json!("main"))).contains("[bad-anchor]"));
    let branch_x = new_id(32);
    let turn = "01a283f8-f802-7a42-9955-bbeda895af53";
    let snap_bx = handle(
        "chat_tile_open",
        json!({ "chat": branch_x, "cli": "codex", "model": "", "effort": "", "mode": { "kind": "fork", "from": x_conv, "cwd": target_s, "at": turn }, "window": "main" }),
        0,
    )
    .unwrap();
    assert_eq!(snap_bx["forkAt"], json!(turn));
    {
        let chat = super::find(&branch_x).unwrap();
        let mut st = chat.state();
        let proc = ProcId::next();
        let mut l = super::launch::prepare(&chat.id, &st, proc).unwrap();
        let _hs = l.adapter.handshake();
        let step = l.adapter.on_line(r#"{"id":1,"result":{"userAgent":"codex/0.116"}}"#);
        assert!(step.stdin.iter().any(|line| line.contains("\"method\":\"thread/fork\"") && line.contains(&format!("\"lastTurnId\":\"{turn}\""))), "{:?}", step.stdin);
        let new_conv = format!("8c8c8c8c-0000-4000-8000-{:012x}", pid);
        chat.on_event(
            &mut st,
            proc,
            1,
            &super::Ev::Ready { cli: Cli::Codex, version: None, model: None, models: Vec::new(), efforts: Default::default(), conversation_id: Some(new_conv) },
        );
        chat.on_event(&mut st, proc, 2, &super::Ev::TurnStarted { turn: Some("t1".into()) });
        drop(l);
        crate::chat_token::revoke(&branch_x, proc);
        let after = super::snapshot(&chat, &st);
        assert_eq!((&after["forkFrom"], &after["forkAt"]), (&Value::Null, &Value::Null), "첫 턴이 서면 함께 지운다");
    }
    for id in [&branch_c, &branch_last, &branch_x] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }

    // 오류 분기 — agy(다른 CLI 의 대화) · 잘못된 id · 없는 대화 · 잘못된 폴더 · 설정 끔
    let agy_err = reason(handle(
        "chat_tile_open",
        json!({ "chat": new_id(24), "cli": "agy", "model": "", "mode": { "kind": "fork", "from": c_conv, "cwd": target_s }, "window": "main" }),
        0,
    ));
    assert!(agy_err.contains("[conversation-not-found]"), "{agy_err}");
    assert!(reason(open(&new_id(25), json!({ "kind": "fork", "from": "bad-id", "cwd": target_s }), json!("main"))).contains("[bad-conversation]"));
    assert!(reason(open(&new_id(26), json!({ "kind": "fork", "from": "9c9c9c9c-0000-4000-8000-000000000009", "cwd": target_s }), json!("main"))).contains("[conversation-not-found]"));
    let missing = slash(&root.join("missing"));
    for bad_dir in ["rel", r"\\srv\share", missing.as_str()] {
        assert!(reason(open(&new_id(27), json!({ "kind": "fork", "from": c_conv, "cwd": bad_dir }), json!("main"))).contains("[bad-cwd]"), "{bad_dir}");
    }
    super::set_enabled_for_test(Some(false));
    assert!(reason(open(&new_id(28), json!({ "kind": "fork", "from": c_conv, "cwd": target_s }), json!("main"))).contains("[chat-tile-off]"));
    super::set_enabled_for_test(Some(true));

    for id in [&resume_chat, &fork_c, &fork_gone, &fork_x] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_enabled_for_test(None);
    super::set_fake_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 장부의 열림 = 항목 수명 — resume 으로 세우면 보내기 전에도 link · fresh 는 없음 · 닫기 · TTL 이 걷으면 놓음 · 다시 세우면 다시 link.
/// 프로세스 끝(`on_ending`)은 놓지 않고, 표에서 빼는 곳은 토큰 → 장부 → 프로세스 순서다.
#[test]
fn chat_tile_links_for_the_entry_lifetime() {
    let src = src();
    assert!(!body_of(&src, "fn on_ending(").contains("release_stream"));
    for f in ["fn close(", "pub(crate) fn close_all(", "fn expire(", "fn op_open("] {
        let b = body_of(&src, f);
        let forget = b.find("crate::chat_token::forget(").unwrap_or_else(|| panic!("{f}: forget"));
        let unlink = b.find("unlink(").unwrap_or_else(|| panic!("{f}: unlink"));
        // 닫기 셋은 `leave_or_kill`(도는 원격 턴은 남기고 나머지는 끈다)을 거친다
        let kill = b.find(".kill(\"closed\")").or_else(|| b.find("leave_or_kill(")).unwrap_or_else(|| panic!("{f}: kill"));
        assert!(forget < unlink && unlink < kill, "{f}");
    }
    assert_eq!(src.matches("release_stream(").count(), 2, "놓는 곳은 relink 와 unlink 뿐");
    assert!(body_of(&src, "fn leave_or_kill(").contains("st.core.kill(\"closed\")"));

    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("ledger");
    let conv_root = root.join("convs");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let conv = format!("5e5e5e5e-0000-4000-8000-{:012x}", std::process::id());
    claude_conversation(&conv_root, &conv, &cwd);
    fake_no_cli(&root, &conv_root);
    super::set_enabled_for_test(Some(true));
    let (chat, fresh) = (new_id(20), new_id(21));
    let resume = json!({ "kind": "resume", "conv": conv.to_ascii_uppercase() });

    open(&chat, resume.clone(), json!("main")).unwrap();
    let rows = crate::agent_state::conversation_links();
    let row = crate::agent_state::convo::row_of(&rows, "claude", &conv).expect("장부 행");
    assert!(row.streams.contains(&chat), "보내기 전에도 열림");
    open(&fresh, json!({ "kind": "fresh", "cwd": slash(&cwd) }), json!("main")).unwrap();
    assert!(!linked(&fresh), "fresh 는 대화가 없다");
    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));
    assert!(!linked(&chat), "닫기 = 놓기");
    open(&chat, resume, json!("main")).unwrap();
    assert!(linked(&chat), "다시 세우면 다시 link");

    super::set_detach_ttl_for_test(Some(std::time::Duration::from_millis(100)));
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while listed(&chat) && std::time::Instant::now() < deadline {
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    super::set_detach_ttl_for_test(None);
    assert!(!listed(&chat) && !listed(&fresh), "TTL 이 걷었다");
    assert!(!linked(&chat), "TTL 이 걷으면 놓는다");
    super::set_enabled_for_test(None);
    super::set_fake_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 사이드 채팅 ↔ 채팅 타일 — 장부가 아니라 두 표를 맞대 서로 거절한다. 거절이면 표에 세우지 않는다 · 사이드 채팅의 fork 는 원본에 쓰지 않아 통과.
#[test]
fn chat_tile_and_side_chat_refuse_each_other() {
    use super::super::side_chat;
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("mutual");
    let conv_root = root.join("convs");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let conv = format!("6f6f6f6f-0000-4000-8000-{:012x}", std::process::id());
    claude_conversation(&conv_root, &conv, &cwd);
    fake_no_cli(&root, &conv_root);
    side_chat::set_fake_for_test(Some(side_chat::FakeCli {
        exe: "no-such-cli.exe".into(),
        args: Vec::new(),
        env: Vec::new(),
        root: root.join("sidechat"),
        mcp_port: None,
        conv_roots: vec![("claude", conv_root.clone())],
    }));
    super::set_enabled_for_test(Some(true));
    let (a, b) = (new_id(40), new_id(41));
    let pid = std::process::id();
    let (sc, fk) = (format!("sc-mutual-{pid}"), format!("sc-mutual-fork-{pid}"));
    let resume = json!({ "kind": "resume", "conv": conv });
    let side_open = |id: &str, mode: Value| {
        side_chat::handle("side_chat_open", json!({ "chat": id, "cli": "claude", "model": "", "mode": mode, "window": "main" }), 0)
    };
    let side_listed = |id: &str| side_chat::handle("side_chat_list", json!({}), 0).unwrap().as_array().unwrap().iter().any(|r| r["chat"] == id);
    let side_resume = json!({ "kind": "resume", "conv": conv.to_ascii_uppercase(), "project": false });

    open(&a, resume.clone(), json!("main")).unwrap();
    let e = side_open(&sc, side_resume.clone()).unwrap_err();
    assert!(e.message.contains("[conversation-in-chat-tile]"), "{}", e.message);
    assert!(!side_listed(&sc), "거절이면 표에 세우지 않는다");
    assert!(side_open(&fk, json!({ "kind": "fork", "from": conv })).is_ok(), "fork 는 원본에 쓰지 않는다");
    assert_eq!(side_chat::handle("side_chat_close", json!({ "chat": fk }), 0).unwrap(), json!(true));

    assert_eq!(handle("chat_tile_close", json!({ "chat": a }), 0).unwrap(), json!(true));
    side_open(&sc, side_resume.clone()).unwrap();
    assert!(side_open(&sc, side_resume).is_ok(), "그 대화를 쥔 사이드 채팅의 다시 붙기");
    assert!(reason(open(&b, resume.clone(), json!("main"))).contains("[conversation-in-side-chat]"));
    crate::agent_state::link_stream("claude", &conv, "s-side-owner");
    let handoff = json!({ "kind": "resume", "conv": conv, "handoffStream": "s-side-owner" });
    assert!(reason(open(&b, handoff, json!("main"))).contains("[conversation-in-side-chat]"));
    crate::agent_state::release_stream("claude", &conv, "s-side-owner");
    assert!(!listed(&b), "거절이면 표에 세우지 않는다");
    assert!(!linked(&b));

    assert_eq!(side_chat::handle("side_chat_close", json!({ "chat": sc }), 0).unwrap(), json!(true));
    open(&b, resume, json!("main")).unwrap();
    assert_eq!(handle("chat_tile_close", json!({ "chat": b }), 0).unwrap(), json!(true));
    side_chat::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    super::set_fake_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 가짜 Codex 롤아웃 하나(`<루트>/2026/11/30/rollout-…-<id>.jsonl` — 메타에 cwd) · 10분 전에 쓰인 것으로.
fn codex_conversation(root: &Path, id: &str, cwd: &Path) -> std::path::PathBuf {
    let day = root.join("2026").join("11").join("30");
    std::fs::create_dir_all(&day).unwrap();
    let meta = json!({ "type": "session_meta", "payload": { "id": id, "timestamp": "2026-11-30T00:00:00.000Z", "cwd": cwd.to_string_lossy(),
        "originator": "codex_vscode", "source": "vscode" } });
    let path = day.join(format!("rollout-2026-11-30T00-00-00-{id}.jsonl"));
    std::fs::write(&path, format!("{meta}\n")).unwrap();
    set_mtime(&path, std::time::SystemTime::now() - std::time::Duration::from_secs(600));
    path
}

fn set_mtime(path: &Path, at: std::time::SystemTime) {
    std::fs::OpenOptions::new().write(true).open(path).unwrap().set_modified(at).unwrap();
}

/// 닫힘의 꼬리 — CLI 가 놓인 직후 롤아웃에 마지막 줄을 덧붙인다(mtime = 지금).
fn tail_write(path: &Path) {
    use std::io::Write;
    writeln!(std::fs::OpenOptions::new().append(true).open(path).unwrap(), "{{\"type\":\"turn_context\",\"payload\":{{}}}}").unwrap();
    set_mtime(path, std::time::SystemTime::now());
}

fn fake_no_cli_codex(root: &Path, conv_root: &Path) {
    super::set_fake_for_test(Some(FakeCli {
        exe: "no-such-cli.exe".into(),
        args: Vec::new(),
        env: Vec::new(),
        root: root.to_path_buf(),
        mcp_port: None,
        conv_roots: vec![("codex", conv_root.to_path_buf())],
        servers: Vec::new(),
    }));
}

fn open_codex(chat: &str, conv: &str) -> Result<Value, super::super::ipc::WireError> {
    handle("chat_tile_open", json!({ "chat": chat, "cli": "codex", "model": "", "effort": "", "mode": { "kind": "resume", "conv": conv }, "window": "main" }), 0)
}

/// 서버 재시작 — 모두 닫기가 놓은 대화는 같은 채팅 id 가 곧바로 다시 세운다(Codex 의 닫힘 꼬리 쓰기가 "방금 쓰임" 이 아니다). 다른 채팅 ·
/// 놓인 뒤의 바깥 쓰기 · 다른 곳의 진짜 link · 없거나 깨진 표지는 그대로 막히고, 방금 쓰임은 열림과 다른 낱말이다. 빈 둘째 모두 닫기는 표지를 지우지 않는다.
#[test]
fn chat_tile_codex_reopens_after_a_clean_close_all_across_restart() {
    use super::released::{self, Mark};
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("released");
    let conv_root = root.join("xsess");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let pid = std::process::id();
    let conv = format!("01a07a7a-0000-7000-8000-{pid:012x}");
    let file = codex_conversation(&conv_root, &conv, &cwd);
    fake_no_cli_codex(&root, &conv_root);
    super::set_enabled_for_test(Some(true));
    let marks = root.join("released.json");
    let (a, b) = (new_id(60), new_id(61));
    let restart = || crate::agent_state::forget_conversation_for_test("codex", &conv);
    let now = || crate::agent_signal::now_ms();

    // 같은 채팅 — 닫기 → 꼬리 쓰기 → 빈 둘째 닫기(서버 끝) → 새 메모리 장부
    let snap = open_codex(&a, &conv).unwrap();
    assert_eq!(snap["cwd"], slash(&cwd).as_str());
    assert!(linked(&a));
    assert!(super::close_all() >= 1);
    tail_write(&file);
    let saved = std::fs::read(&marks).expect("표지 파일");
    assert_eq!(super::close_all(), 0);
    assert_eq!(std::fs::read(&marks).unwrap(), saved, "빈 둘째 모두 닫기는 쓰지 않는다");
    let text = String::from_utf8(saved).unwrap();
    for bad in [slash(&cwd), slash(&conv_root), "rollout".into(), "token".into()] {
        assert!(!text.contains(&bad), "표지에 {bad}");
    }
    restart();
    assert!(reason(open_codex(&b, &conv)).contains("[conversation-recent]"), "다른 채팅은 표지로 풀리지 않는다");
    assert!(!listed(&b));
    let snap = open_codex(&a, &conv).unwrap();
    assert_eq!(snap["conversationId"], conv.as_str());
    assert!(linked(&a), "다시 세우면 다시 link");

    // 다른 곳의 진짜 link — 표지가 있어도 열림
    assert!(super::close_all() >= 1);
    tail_write(&file);
    restart();
    let other = format!("s-other-released-{pid}");
    crate::agent_state::link_stream("codex", &conv, &other);
    assert!(reason(open_codex(&a, &conv)).contains("[conversation-busy]"));
    restart();

    // 놓인 뒤 유예보다 늦은 바깥 쓰기 — 놓인 지 60초 · 50초 전에 쓰임
    released::note(&[Mark { conv: conv.clone(), chat: a.clone(), at: now() - 60_000 }], now());
    set_mtime(&file, std::time::SystemTime::now() - std::time::Duration::from_secs(50));
    assert!(reason(open_codex(&a, &conv)).contains("[conversation-recent]"));
    // 같은 표지 · 쓰기가 유예 안이면 통과
    set_mtime(&file, std::time::SystemTime::now() - std::time::Duration::from_secs(58));
    open_codex(&a, &conv).unwrap();
    assert_eq!(handle("chat_tile_close", json!({ "chat": a }), 0).unwrap(), json!(true));
    restart();

    // 오래된 · 깨진 · 없는 표지 = 옛 규칙(방금 쓰임)
    tail_write(&file);
    let old = format!("{{\"v\":1,\"marks\":[{{\"conv\":\"{conv}\",\"chat\":\"{a}\",\"at\":{}}}]}}", now() - 10 * 60_000);
    std::fs::write(&marks, old).unwrap();
    assert!(reason(open_codex(&a, &conv)).contains("[conversation-recent]"), "오래된 표지");
    std::fs::write(&marks, b"{\"v\":1,\"marks\":[{\"conv\":\"x\"").unwrap();
    assert!(reason(open_codex(&a, &conv)).contains("[conversation-recent]"), "깨진 표지");
    std::fs::remove_file(&marks).unwrap();
    assert!(reason(open_codex(&a, &conv)).contains("[conversation-recent]"), "표지 없음(옛 판)");
    assert!(!listed(&a));

    // 깨진 파일 위의 모두 닫기는 새 표지로 갈아 끼운다
    std::fs::write(&marks, b"not json").unwrap();
    set_mtime(&file, std::time::SystemTime::now() - std::time::Duration::from_secs(600));
    open_codex(&a, &conv).unwrap();
    assert!(super::close_all() >= 1);
    tail_write(&file);
    restart();
    open_codex(&a, &conv).unwrap();
    assert_eq!(handle("chat_tile_close", json!({ "chat": a }), 0).unwrap(), json!(true));

    // 파일이 없는 대화는 "열려 있음" 이 아니다
    let t = crate::agent_sessions::target("codex").unwrap();
    let missing = format!("01a07a7b-0000-7000-8000-{pid:012x}");
    let r = crate::agent_sessions::edit::check_idle(t, std::slice::from_ref(&conv_root), &missing, now() as i64, &[]);
    assert!(matches!(r, Err(crate::agent_sessions::edit::Refusal::NotFound(_))));

    restart();
    super::set_enabled_for_test(None);
    super::set_fake_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 서버 재시작 — 닫히기 직전까지 쓰이던 Claude 대화도 같은 채팅 id 가 곧바로 다시 세운다(앱 업데이트 뒤의 타일 복원). 다른 채팅은 그대로 "방금 쓰임".
#[test]
fn chat_tile_claude_reopens_after_close_all_across_restart() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("released-claude");
    let conv_root = root.join("convs");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let conv = format!("2c2c2c2c-0000-4000-8000-{:012x}", std::process::id());
    claude_conversation(&conv_root, &conv, &cwd);
    fake_no_cli(&root, &conv_root);
    super::set_enabled_for_test(Some(true));
    let file = conv_root.join("proj-dir").join(format!("{conv}.jsonl"));
    let (a, b) = (new_id(62), new_id(63));
    let resume = json!({ "kind": "resume", "conv": conv });
    let restart = || crate::agent_state::forget_conversation_for_test("claude", &conv);

    open(&a, resume.clone(), json!("main")).unwrap();
    assert!(linked(&a));
    // 턴이 방금 썼다 — 그 뒤에 모두 닫기
    set_mtime(&file, std::time::SystemTime::now());
    assert!(super::close_all() >= 1);
    restart();
    assert!(reason(open(&b, resume.clone(), json!("main"))).contains("[conversation-recent]"), "다른 채팅은 표지로 풀리지 않는다");
    assert!(!listed(&b));
    let snap = open(&a, resume.clone(), json!("main")).unwrap();
    assert_eq!(snap["conversationId"], conv.as_str());
    assert_eq!(handle("chat_tile_close", json!({ "chat": a }), 0).unwrap(), json!(true));

    // 놓인 뒤 유예보다 늦은 바깥 쓰기는 그대로 막힌다
    restart();
    let now = crate::agent_signal::now_ms();
    super::released::note(&[super::released::Mark { conv: conv.clone(), chat: a.clone(), at: now - 60_000 }], now);
    set_mtime(&file, std::time::SystemTime::now() - std::time::Duration::from_secs(50));
    assert!(reason(open(&a, resume, json!("main"))).contains("[conversation-recent]"));

    restart();
    super::set_enabled_for_test(None);
    super::set_fake_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 표지 파일의 순수 판정 — 판 · 칸 · 값이 하나라도 틀리면 전부 버린다 · 같은 대화는 갈아 끼움 · 오래된 · 미래 것은 뺌 · 같은 채팅 id 만.
#[test]
fn chat_tile_release_marks_are_strict_and_bounded() {
    use super::released::{find, merge, parse, Mark};
    let conv = "01a07a7a-0000-7000-8000-0000000000aa";
    let chat = "ct-1";
    let now = 10_000_000u64;
    let m = |conv: &str, chat: &str, at: u64| Mark { conv: conv.into(), chat: chat.into(), at };
    let good = format!("{{\"v\":1,\"marks\":[{{\"conv\":\"{conv}\",\"chat\":\"{chat}\",\"at\":{}}}]}}", now - 1_000);
    assert_eq!(parse(good.as_bytes()), Some(vec![m(conv, chat, now - 1_000)]));
    for bad in [
        good.replace("\"v\":1", "\"v\":2"),
        good.replace("\"at\"", "\"path\":\"C:/x\",\"at\""),
        good.replace(conv, "not-a-uuid"),
        good.replace(conv, &conv.to_ascii_uppercase()),
        good.replace(chat, "sc-1"),
        good.replace(chat, "ct-"),
        good.replace(chat, "ct-../x"),
        "[]".into(),
        String::new(),
    ] {
        assert_eq!(parse(bad.as_bytes()), None, "{bad}");
    }
    let marks = vec![m(conv, chat, now - 1_000)];
    assert_eq!(find(&marks, &conv.to_ascii_uppercase(), chat, now), Some(now - 1_000));
    assert_eq!(find(&marks, conv, "ct-2", now), None, "다른 채팅");
    assert_eq!(find(&marks, conv, chat, now - 2_000), None, "미래 시각");
    assert_eq!(find(&marks, conv, chat, now - 1_000 + crate::agent_state::convo::KEEP_MS), None, "오래됨");

    let other = "01a07a7a-0000-7000-8000-0000000000bb";
    let merged = merge(vec![m(conv, chat, now - 5_000), m(other, "ct-2", now - 4_000), m(other, "ct-3", 1)], &[m(conv, "ct-9", now - 10)], now);
    assert_eq!(merged, vec![m(conv, "ct-9", now - 10), m(other, "ct-2", now - 4_000)], "같은 대화는 새것이 갈아 끼우고 오래된 것은 빠진다");
    let many: Vec<Mark> = (0..100u64).map(|i| m(&format!("01a07a7a-0000-7000-8000-{i:012x}"), chat, now - 100 + i)).collect();
    let capped = merge(Vec::new(), &many, now);
    assert_eq!(capped.len(), 64);
    assert_eq!(capped[0].at, now - 1, "새것부터");
    assert!(merge(Vec::new(), &[m("bad", chat, now)], now).is_empty(), "틀린 표지는 적지 않는다");
}

/// 첨부 판정 — 개수 · 빈 글은 표 앞에서 · 경로는 띄우기 전에 서버가 다시 본다(첨부 자리 밖은 거절 · 프로세스 없음). 이유 낱말은 사이드 채팅 그대로.
#[test]
fn chat_tile_send_checks_attachments_before_the_table() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("attach");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let outside = root.join("secret.txt");
    std::fs::write(&outside, b"x").unwrap();
    let shot = root.join("shot.png");
    std::fs::write(&shot, [0x89, b'P', b'N', b'G']).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let send = |chat: &str, text: &str, images: Vec<String>, files: Vec<String>| {
        handle("chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": text, "clientId": "c1", "images": images, "files": files }), 0)
    };
    let gone = new_id(50);
    let p = slash(&outside);

    let nine = (0..9).map(|_| p.clone()).collect::<Vec<_>>();
    assert!(reason(send(&gone, "x", nine[..5].to_vec(), nine[5..].to_vec())).contains("[too-many-attachments]"), "표 앞");
    assert!(reason(send(&gone, " ", Vec::new(), Vec::new())).contains("[bad-text]"));
    let one = reason(send(&gone, "", Vec::new(), vec![p.clone()]));
    assert!(!one.contains("[bad-text]") && one.contains("[session-gone]"), "{one}");

    let a = new_id(51);
    open(&a, json!({ "kind": "fresh", "cwd": slash(&cwd) }), json!("main")).unwrap();
    assert!(reason(send(&a, "봐 줘", Vec::new(), vec![p.clone()])).contains("[file-outside]"));
    assert!(reason(send(&a, "", vec![slash(&shot)], Vec::new())).contains("[image-outside]"));
    let snap = handle("chat_tile_attach", json!({ "chat": a }), 0).unwrap();
    assert_eq!((snap["epoch"].as_u64(), snap["status"].as_str()), (Some(0), Some("stopped")), "띄우기 전에 거절");
    assert!(!root.join(".run").exists());
    assert_eq!(std::fs::read_dir(&cwd).unwrap().count(), 0, "cwd 에 아무것도 쓰지 않는다");
    handle("chat_tile_close", json!({ "chat": a }), 0).unwrap();
    super::set_enabled_for_test(None);
    super::set_fake_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 첨부는 사본을 두지 않는다 — 사이드 채팅의 판정(`chat_images` · `files_checked`)과 경로 꼬리(`with_file_refs`)만 부르고, 옮기는 길 · 쓰는 길이 없다.
#[test]
fn chat_tile_attachments_never_write_the_cwd() {
    let src = src();
    let send = body_of(&src, "fn op_send(");
    for want in ["side_chat::files_checked(", "side_chat::chat_images("] {
        assert!(send.contains(want), "{want}");
    }
    assert!(body_of(&src, "fn send_text<").contains("with_file_refs("));
    let code = code_of(&src);
    for bad in ["files_in(", "chat_files(", "create_dir", "fs::write", "fs::copy", "OpenOptions"] {
        assert!(!send.contains(bad), "op_send: {bad}");
        assert!(!code.contains(bad), "mod.rs: {bad}");
    }
}

/// 다리 턴의 답 = 턴 꼬리의 마지막 모델 글 — 같은 항목의 조각은 잇고 `Text` 는 갈음 · 도구가 끼면 새 조각 · 빈 글은 건너뛴다.
#[test]
fn chat_tile_last_model_text() {
    use crate::side_chat::Ev;
    let d = |item: Option<&str>, t: &str| Ev::TextDelta { item: item.map(str::to_string), text: t.into() };
    let full = |item: Option<&str>, t: &str| Ev::Text { item: item.map(str::to_string), text: t.into() };
    let tool = Ev::ToolStarted { item: "t1".into(), name: "Bash".into(), summary: "ls".into(), input: None };
    assert_eq!(super::last_model_text(&[]), None);
    assert_eq!(super::last_model_text(&[d(None, "a"), d(None, "b")]).as_deref(), Some("ab"));
    assert_eq!(super::last_model_text(&[d(Some("m1"), "draft"), full(Some("m1"), "final")]).as_deref(), Some("final"));
    assert_eq!(super::last_model_text(&[d(None, "before"), tool.clone(), d(None, "after")]).as_deref(), Some("after"), "도구 뒤의 글");
    assert_eq!(super::last_model_text(&[d(None, "answer"), tool.clone(), d(None, "  ")]).as_deref(), Some("answer"), "빈 끝 조각은 건너뛴다");
    assert_eq!(super::last_model_text(&[d(Some("a"), "one"), d(Some("b"), "two")]).as_deref(), Some("two"));
    assert_eq!(super::last_model_text(&[tool]), None);
}

/// 폰 알림 길의 한 줄(`chat-tile-note`) — 프런트 `noteChatTileEvent` 와 같은 결과: 끝난 턴 = stop · 실패 = failed · 끊은 턴 · 백그라운드
/// 에이전트가 남은 턴은 없음 · Codex 의 마지막 에이전트가 빠지면 stop/failed · 권한 카드 = permission. 몸에 글 · 카드 내용은 없다.
#[test]
fn chat_tile_alert_note_matches_the_front_rules() {
    use super::super::messenger_bridge::logic::{BgEntry, ChatNote};
    use crate::side_chat::event::{Outcome, PermKind};
    use crate::side_chat::{Cli, Ev};
    let ended = |outcome, bg_agents| ChatNote::Ended { outcome, bg_agents, text: Some("모델 글".into()), cli: "claude", conversation: None };
    let turn_end = Ev::TurnEnded { usage: None, turn: None, outcome: Outcome::Ok, message: Some("글".into()) };
    let kind = |n: &ChatNote, ev: &Ev| super::alert_note("ct-1", Cli::Claude, "C:/work/proj", None, n, ev, None).map(|b| b["kind"].as_str().unwrap().to_string());
    assert_eq!(kind(&ended(Outcome::Ok, 0), &turn_end).as_deref(), Some("stop"));
    assert_eq!(kind(&ended(Outcome::Error, 0), &turn_end).as_deref(), Some("failed"));
    assert_eq!(kind(&ended(Outcome::Interrupted, 0), &turn_end), None, "끊은 턴");
    assert_eq!(kind(&ended(Outcome::Ok, 1), &turn_end), None, "백그라운드 에이전트가 남으면 미룬다");
    let agent = |status| BgEntry { kind: "agent", status };
    let bg = |cli, running, before: Vec<BgEntry>| ChatNote::Background { cli, running, before, after: Vec::new() };
    let tasks = Ev::BackgroundTasks { tasks: Vec::new() };
    assert_eq!(kind(&bg("codex", false, vec![agent(None)]), &tasks).as_deref(), Some("stop"));
    assert_eq!(kind(&bg("codex", false, vec![agent(Some("failed"))]), &tasks).as_deref(), Some("failed"));
    assert_eq!(kind(&bg("codex", false, vec![agent(Some("stopped"))]), &tasks), None, "사람이 멈춘 것");
    assert_eq!(kind(&bg("codex", true, vec![agent(None)]), &tasks), None, "턴이 돌면 그 턴 끝이 알린다");
    assert_eq!(kind(&bg("claude", false, vec![agent(None)]), &tasks), None, "Claude 는 알림 턴을 스스로 연다");
    let perm = Ev::Permission {
        request_id: "r-7".into(),
        kind: PermKind::Command,
        title: "rm -rf 비밀".into(),
        detail: "자세히".into(),
        tool_name: "Bash".into(),
        input: None,
        session_allow: None,
    };
    let body = super::alert_note("ct-1", Cli::Codex, "C:/work/proj/", Some("0123abcd-0000-0000-0000-000000000001"), &ChatNote::Permission { card: None }, &perm, None).unwrap();
    assert_eq!(body, json!({ "chat": "ct-1", "kind": "permission", "cli": "codex", "folder": "proj", "conv": "0123abcd-0000-0000-0000-000000000001", "requestId": "r-7" }), "대화는 id(가리킴)뿐");
    assert_eq!(kind(&ChatNote::Exited, &Ev::Exited { code: None, reason: "exit" }), None);
    assert_eq!(super::alert_note("ct-1", Cli::Claude, "C:/", None, &ended(Outcome::Ok, 0), &turn_end, None).unwrap()["folder"], Value::Null, "드라이브 뿌리");
    let src = src();
    let on_event = body_of(&src, "fn on_event(");
    assert!(on_event.contains("hub::emit(NOTE_EVENT, body);"));
    assert_eq!(super::alert_note("ct-1", Cli::Claude, "C:/work/proj", None, &ended(Outcome::Ok, 0), &turn_end, Some(61_000)).unwrap()["turnMs"], 61_000);
    let note = body_of(&src, "fn alert_note(");
    for bad in ["title", "detail", "input", "text", "message", "conversation"] {
        assert!(!note.contains(bad), "alert_note: {bad}");
    }
}

/// 서버를 붙잡는 것은 모델 · 도구가 도는 턴뿐 — 권한 카드 대기(사람이 없으면 끝나지 않는다) · 띄우는 중 · 쉬는 타일(백그라운드만 남은 것 포함 —
/// 상태가 `Ready`)은 아니다. 백그라운드 목록은 판정 재료에 없다.
#[test]
fn chat_tile_busy_counts_only_running_turns() {
    use super::super::chat_proc::Status;
    assert!(super::holds_server(Status::Running, false), "도는 턴");
    assert!(!super::holds_server(Status::Running, true), "카드 대기");
    for s in [Status::Stopped, Status::Starting, Status::Ready] {
        assert!(!super::holds_server(s, false), "{s:?}");
    }
    let body = body_of(&src(), "pub(crate) fn running_turns(").to_string();
    assert!(body.contains("holds_server(st.core.status(), st.core.has_pending())"));
    assert!(!body.contains("background") && !body.contains("bg_agents"), "백그라운드만 남은 타일은 세지 않는다");
}

/// 채팅 타일은 메신저 다리의 **둘째 대상**이다 — 에이전트 상태 표(신호 · 띄우며 적은 연결)에 `ct-` 를 싣지 않고 장부 행에만 있다. 이 표가 다리를
/// 아는 곳은 순수 층에서 가져온 판정 재료(한 줄)와 `on_event` 안의 사건 밀기 하나뿐이고 · 터미널 카드 표 · 다리의 잠금 쪽 함수는 모른다.
#[test]
fn chat_tile_bridge_surface() {
    for (name, s) in sources_under("src/server/chat_tile").into_iter().filter(|(n, _)| !n.contains("tests")) {
        let code = code_of(&s);
        for bad in ["agent_state::record", "agent_state::note_launch", "tile_permission"] {
            assert!(!code.contains(bad), "{name}: {bad}");
        }
        if !name.ends_with("mod.rs") {
            assert!(!code.contains("messenger_bridge"), "{name}");
        }
    }
    let src = src();
    let code = code_of(&src);
    assert_eq!(code.matches("messenger_bridge").count(), 2, "가져오기 한 줄 · 사건 밀기 하나");
    assert!(code.contains(
        "use super::messenger_bridge::logic::{\n    chat_bg_done, chat_card_brief, chat_gate, chat_gone_reason, chat_turn_notify, slash_text, BgEntry, ChatCard, ChatNote, ChatView, Refusal as BridgeRefusal, BRIDGE_CLIENT,\n};"
    ));
    let on_event = body_of(&src, "fn on_event(");
    assert_eq!(on_event.matches("super::messenger_bridge::on_chat_event(&self.id, note)").count(), 1);
    assert!(on_event.find("emit(self, st, proc, seq, ev);").unwrap() < on_event.find("on_chat_event(").unwrap(), "창 사건 뒤");
    // 문지기는 보내기 몸 앞 — 채팅 잠금 안에서 다시
    let send = body_of(&src, "pub(crate) fn bridge_send(");
    let (lock_at, gate_at, send_at) = (send.find("let st = lock(&chat.st);").unwrap(), send.find("chat_gate(").unwrap(), send.find("send_text(").unwrap());
    assert!(send.find("slash_text(text)").unwrap() < lock_at && lock_at < gate_at && gate_at < send_at);
    assert_eq!(code.matches("chat_gate(").count(), 3);
    assert!(body_of(&src, "fn send_text<").contains("chat_gate(true, &bridge_view(chat, &st), false)"));
    // 사건 재료에 도구 출력 · 권한 입력 · 사람 글은 없다 — 턴의 마지막 모델 글은 `shape` 가 꼬리에서 뗀 것뿐
    let note = body_of(&src, "fn bridge_note(");
    for bad in ["input", "detail", "title", "Said", "output", "message"] {
        assert!(!note.contains(bad), "bridge_note: {bad}");
    }
    // 카드의 제목 · 내용은 다리가 답할 수 있는 카드의 한 줄 요약으로만(계획 글 · 질문 글은 싣지 않는다)
    let card = body_of(&src, "fn bridge_card(");
    assert!(card.contains("bridge_answerable(*kind, tool_name).then(||") && card.contains("chat_card_brief(*kind, tool_name, title, detail)"));
    assert_eq!(card.replace("title, detail", "").matches("title").count() + card.replace("title, detail", "").matches("detail").count(), 0, "{card}");
    for bad in ["input", "session_allow", "Said"] {
        assert!(!card.contains(bad), "bridge_card: {bad}");
    }
    assert!(note.contains("ChatNote::Permission { card: bridge_card(ev, st.core.id().get()) }"));
    assert!(body_of(&src, "fn shape(").contains("st.turn_text = last_model_text(st.core.live_turn());"));
    for f in ["fn snapshot(", "fn list(", "fn emit(", "fn ev_wire("] {
        assert!(!body_of(&src, f).contains("turn_text"), "{f}");
    }
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("bridge");
    let conv_root = root.join("convs");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let conv = format!("7a7a7a7a-0000-4000-8000-{:012x}", std::process::id());
    claude_conversation(&conv_root, &conv, &cwd);
    fake_no_cli(&root, &conv_root);
    let chat = new_id(60);
    open(&chat, json!({ "kind": "resume", "conv": conv }), json!("main")).unwrap();
    assert!(linked(&chat));
    assert!(!crate::agent_state::snapshot().iter().any(|(s, _)| s.starts_with(super::ID_PREFIX)), "신호 표에 채팅 타일");
    handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap();
    super::set_fake_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

// ---------------------------------------------------------------------------
// 가짜 CLI 통합 — 서버 · 파이프
// ---------------------------------------------------------------------------

#[cfg(windows)]
mod live {
    use super::super::super::ipc::frame::{self, code};
    use super::super::super::ipc::{BoxStream, Frame, Grade};
    use super::super::super::tests::live::{config, connect_retry, err_code, hello, ok_body, test_pipe, SESSION_STATE};
    use super::super::super::tests_side_chat::{CWD_LOG_ENV, FAKE_ENV, FAKE_TEST, REWIND_MARK_ENV, STDIN_LOG_ENV};
    use super::super::super::{os, serve};
    use super::super::{FakeCli, EVENT, SEEN_EVENT};
    use super::{linked, new_id, scratch, slash};
    use serde_json::{json, Value};
    use std::collections::VecDeque;
    use std::time::Duration;

    fn fake(root: &std::path::Path, env: Vec<(String, String)>, mcp_port: Option<u16>) {
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        let mut env = env;
        env.push((FAKE_ENV.into(), "1".into()));
        super::super::set_fake_for_test(Some(FakeCli {
            exe,
            args: [FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
            env,
            root: root.to_path_buf(),
            mcp_port,
            conv_roots: Vec::new(),
            servers: Vec::new(),
        }));
        super::super::set_enabled_for_test(Some(true));
    }

    struct Client {
        s: BoxStream,
        evs: VecDeque<Value>,
        /// 완료 확인 방송(`chat-tile-seen`) — 답보다 먼저 올 수 있어 `call` 이 모은다.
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
                        } else if name == SEEN_EVENT {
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

        async fn err(&mut self, kind: Grade, op: &str, body: Value) -> String {
            match self.call(kind, op, body).await {
                Frame::Response { ok: false, error: Some(e), .. } => e.message,
                other => panic!("실패가 아님: {other:?}"),
            }
        }

        /// 다른 항목의 사건은 버리지 않고 줄에 되돌린다.
        async fn until(&mut self, chat: &str, stop: impl Fn(&Value) -> bool) -> Vec<Value> {
            let mut got = Vec::new();
            let mut others = Vec::new();
            loop {
                let body = match self.evs.pop_front() {
                    Some(b) => b,
                    None => match self.read().await {
                        Frame::Event { name, body, .. } if name == EVENT => body,
                        _ => continue,
                    },
                };
                if body["chat"] != chat {
                    others.push(body);
                    continue;
                }
                let done = stop(&body["ev"]);
                got.push(body);
                if done {
                    for o in others.into_iter().rev() {
                        self.evs.push_front(o);
                    }
                    return got;
                }
            }
        }

        async fn rows(&mut self) -> Vec<Value> {
            self.ok(Grade::Read, "chat_tile_list", json!({})).await.as_array().unwrap().clone()
        }

        async fn row(&mut self, chat: &str) -> Option<Value> {
            self.rows().await.into_iter().find(|r| r["chat"] == chat)
        }
    }

    fn t(ev: &Value) -> &str {
        ev["t"].as_str().unwrap_or("")
    }

    fn kinds(evs: &[Value]) -> Vec<String> {
        evs.iter().map(|e| t(&e["ev"]).to_string()).collect()
    }

    /// 사건 번호는 항목마다 빈틈 없이 1씩 · 세대 그대로 · 몸의 구독은 그 `(창, subGen)` 하나.
    fn check_run(evs: &[Value], last_seq: &mut u64, epoch: u64, window: &str, gen: u64) {
        for e in evs {
            let seq = e["seq"].as_u64().unwrap();
            assert_eq!(seq, *last_seq + 1, "빈틈: {e}");
            *last_seq = seq;
            assert_eq!(e["epoch"], epoch, "{e}");
            let subs = e["subs"].as_array().unwrap();
            assert_eq!(subs.len(), 1, "{e}");
            assert_eq!((subs[0]["window"].as_str(), subs[0]["subGen"].as_u64()), (Some(window), Some(gen)), "{e}");
            assert!(subs[0]["conn"].is_u64());
        }
    }

    fn open_body(chat: &str, cwd: &std::path::Path, window: Value) -> Value {
        json!({ "chat": chat, "cli": "claude", "model": "", "mode": { "kind": "fresh", "cwd": slash(cwd) }, "window": window })
    }

    /// open → subscribe → send(띄움) → 흐름 · 권한 카드 · 사람의 허용 · 옛 세대 거절 · 끊기 · 모델/강도 → close → `[session-gone]`. 실행 인자 ·
    /// cwd · stdin 의 사람 글 · 토큰(임시 `--mcp-config` 에만 · 닫으면 401) · 장부 link → 닫기에 release. 진짜 CLI 없음.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn chat_tile_fake_cli_roundtrip() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("round");
        let tile = root.join("tile");
        std::fs::create_dir_all(&tile).unwrap();
        let cwd_log = root.join("cwd.txt");
        let stdin_log = root.join("stdin.txt");
        fake(
            &root,
            vec![
                (CWD_LOG_ENV.into(), cwd_log.to_string_lossy().into_owned()),
                (STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned()),
            ],
            Some(1),
        );
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(100);

        // ── 열기 = 뜻만 ──
        assert_eq!(err_code(a.call(Grade::Read, "chat_tile_open", open_body(&chat, &tile, json!("main"))).await), code::GRADE_MISMATCH);
        let snap = a.ok(Grade::Write, "chat_tile_open", open_body(&chat, &tile, json!("main"))).await;
        assert_eq!((snap["epoch"].as_u64(), snap["status"].as_str(), snap["seq"].as_u64()), (Some(0), Some("stopped"), Some(0)));
        assert!(!root.join(".run").exists(), "열기는 아무것도 띄우지 않는다");
        let status = a.ok(Grade::Read, "status", json!({})).await;
        assert_eq!(status["chatTiles"], 1);

        // ── 구독 ──
        let sub = a.ok(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await;
        let g1 = sub["subGen"].as_u64().unwrap();
        assert_eq!(sub["snapshot"]["chat"], chat.as_str());
        let row = a.row(&chat).await.unwrap();
        assert_eq!((row["subs"].as_u64(), row["detached"].as_bool()), (Some(1), Some(false)));

        // ── 첫 보내기 = 띄우기 → 글 턴 ──
        let mut seq = 0u64;
        let r = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hello", "clientId": "c1" })).await;
        let e1 = r["epoch"].as_u64().unwrap();
        assert!(e1 > 0);
        let evs = a.until(&chat, |e| t(e) == "turnEnded").await;
        check_run(&evs, &mut seq, e1, "main", g1);
        // 가짜 `initialize` · `system/init` 이 알린 CLI 모드(`default`)는 걸러 본다 — 고른 적이 없으니 `chosen` 없음
        let modes: Vec<&Value> = evs.iter().filter(|e| t(&e["ev"]) == "cliMode").map(|e| &e["ev"]).collect();
        assert_eq!(modes, [&json!({ "t": "cliMode", "mode": "default", "choices": ["default", "acceptEdits", "plan"] })]);
        assert_eq!(evs.iter().filter(|e| t(&e["ev"]) == "rewindCaps").map(|e| &e["ev"]).collect::<Vec<_>>(), [&json!({ "t": "rewindCaps", "files": true, "conversation": true })]);
        let evs: Vec<Value> = evs.into_iter().filter(|e| t(&e["ev"]) != "cliMode" && t(&e["ev"]) != "rewindCaps").collect();
        let k = kinds(&evs);
        assert_eq!(&k[..3], ["ready", "turnStarted", "userAccepted"], "{k:?}");
        assert_eq!((evs[2]["ev"]["clientId"].as_str(), evs[2]["ev"]["text"].as_str()), (Some("c1"), Some("hello")));
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!((&snap["cliMode"]["mode"], &snap["permMode"]), (&json!("default"), &Value::Null));
        assert!(k.contains(&"textDelta".to_string()), "{k:?}");
        assert!(!k.iter().any(|x| x == "permissionAuto" || x == "permPolicy"));
        // 실행 인자 = 채팅 타일 고정 배열(제한 인자 없음) · cwd = 타일 폴더
        let argv = super::super::argv_for_test();
        for want in ["-p", "--permission-prompt-tool", "stdio", "--mcp-config", "--session-id"] {
            assert!(argv.iter().any(|a| a == want), "{want}: {argv:?}");
        }
        for bad in ["--setting-sources", "--settings", "--strict-mcp-config", "--tools", "--allowedTools", "--permission-mode", "--model"] {
            assert!(!argv.iter().any(|a| a == bad), "{bad}: {argv:?}");
        }
        assert!(!argv.iter().any(|a| a.contains("dangerously")));
        let ran = std::fs::read_to_string(&cwd_log).unwrap();
        assert_eq!(std::fs::canonicalize(&ran).ok(), std::fs::canonicalize(&tile).ok(), "타일 폴더에서 돈다");
        // 토큰 — 그 프로세스의 임시 `--mcp-config` 에만 · 살아 있는 동안 MCP 가 받는다
        let file = &argv[argv.iter().position(|a| a == "--mcp-config").unwrap() + 1];
        let cfg: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        let name = crate::instance::mcp_name(crate::instance::DEV);
        let bearer = cfg["mcpServers"][name]["headers"]["Authorization"].as_str().unwrap().to_string();
        let token = bearer.trim_start_matches("Bearer ").to_string();
        assert!(token.len() > 16);
        assert!(matches!(
            crate::chat_token::authenticate(Some(&bearer)),
            Some(crate::chat_token::Auth::Chat { kind: crate::chat_token::ChatKind::Tile, .. })
        ));
        for v in [&evs.iter().map(|e| e.to_string()).collect::<String>(), &a.rows().await.iter().map(|r| r.to_string()).collect::<String>()] {
            assert!(!v.contains(&token), "사건 · 목록에 토큰");
        }
        // 장부 — 턴이 선 뒤 이 채팅 id 로 link
        assert!(linked(&chat), "대화 장부에 link");
        // 자원 뿌리 — 산 CLI 의 pid 하나
        let roots: Vec<(String, u32)> = super::super::live_pids().into_iter().filter(|(c, _)| *c == chat).collect();
        assert_eq!(roots.len(), 1, "{roots:?}");
        assert!(os::pid_alive(roots[0].1));
        assert_eq!(super::super::running_turns(), 0, "끝난 턴은 서버를 붙잡지 않는다");

        // ── 완료 확인 공유(판 47) — 다른 세대 · 아직 없는 번호 · 없는 채팅 · 틀린 id 는 방송하지 않고, 턴 끝 번호면 `chat-tile-seen{chat, epoch, seq}` 하나
        // (몸은 그 셋뿐 · 표는 그대로) ──
        let end = evs.last().unwrap()["seq"].as_u64().unwrap();
        for (c, ep, sq) in [(chat.as_str(), e1 + 1000, end), (chat.as_str(), e1, end + 1000), (new_id(199).as_str(), e1, end), ("a b", e1, end)] {
            let r = a.ok(Grade::Write, "chat_tile_seen", json!({ "chat": c, "epoch": ep, "seq": sq })).await;
            assert_eq!(r["sent"], false, "{c} {ep} {sq}");
        }
        assert_eq!(err_code(a.call(Grade::Read, "chat_tile_seen", json!({ "chat": chat, "epoch": e1, "seq": end })).await), code::GRADE_MISMATCH);
        assert!(a.seen.is_empty(), "낡은 확인은 방송하지 않는다: {:?}", a.seen);
        assert_eq!(a.ok(Grade::Write, "chat_tile_seen", json!({ "chat": chat, "epoch": e1, "seq": end })).await["sent"], true);
        let seen = loop {
            if let Some(b) = a.seen.pop_front() {
                break b;
            }
            match a.read().await {
                Frame::Event { name, body, .. } if name == SEEN_EVENT => break body,
                Frame::Event { name, body, .. } if name == EVENT => a.evs.push_back(body),
                _ => {}
            }
        };
        assert_eq!(seen, json!({ "chat": chat, "epoch": e1, "seq": end }));

        // ── 옛 세대 ──
        assert!(a.err(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "x", "clientId": "c9" })).await.contains("[stale-chat]"));

        // ── 권한 카드 → 사람의 허용 ──
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "fetch it", "clientId": "c2" })).await;
        let evs = a.until(&chat, |e| t(e) == "permission").await;
        check_run(&evs, &mut seq, e1, "main", g1);
        let perm = evs.last().unwrap()["ev"].clone();
        let req = perm["requestId"].as_str().unwrap().to_string();
        assert_eq!(perm["toolName"], "WebFetch");
        assert!(perm["input"].is_object(), "채팅 타일 권한 카드는 도구 입력을 싣는다: {perm}");
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["status"], "running");
        assert_eq!(snap["pending"][0]["requestId"], req.as_str());
        let row = a.ok(Grade::Read, "chat_tile_list", json!({})).await;
        let row = row.as_array().unwrap().iter().find(|r| r["chat"] == chat.as_str()).unwrap().clone();
        assert_eq!((row["pending"].as_u64(), row["status"].as_str()), (Some(1), Some("running")), "목록 줄의 권한 카드 수(판 55)");
        assert!(!snap.to_string().contains(&token), "스냅숏에 토큰");
        assert_eq!(super::super::running_turns(), 0, "카드를 기다리는 턴은 서버를 붙잡지 않는다");
        let decide = |id: &str, d: &str, ep: u64| json!({ "chat": chat, "epoch": ep, "requestId": id, "decision": d });
        assert!(a.err(Grade::Write, "chat_tile_decide", decide("nope", "allow", e1)).await.contains("[unknown-request]"));
        assert!(a.err(Grade::Write, "chat_tile_decide", decide(&req, "allow", e1 + 1000)).await.contains("[stale-chat]"));
        assert_eq!(a.ok(Grade::Write, "chat_tile_decide", decide(&req, "allow", e1)).await, true);
        assert!(a.err(Grade::Write, "chat_tile_decide", decide(&req, "deny", e1)).await.contains("[unknown-request]"), "둘째 결정");
        let evs = a.until(&chat, |e| t(e) == "turnEnded").await;
        check_run(&evs, &mut seq, e1, "main", g1);
        let resolved = evs.iter().find(|e| t(&e["ev"]) == "permissionResolved").expect("결정 사건");
        assert_eq!((resolved["ev"]["by"].as_str(), resolved["ev"]["decision"].as_str()), (Some("human"), Some("allow")));

        // ── 끊기 · 모델 · 강도(산 프로세스에 곧바로 · 세대 그대로) ──
        assert_eq!(a.ok(Grade::Write, "chat_tile_interrupt", json!({ "chat": chat, "epoch": e1 })).await, false, "도는 턴이 없다");
        assert_eq!(a.ok(Grade::Write, "chat_tile_set_model", json!({ "chat": chat, "epoch": e1, "model": "sonnet" })).await, true);
        assert_eq!(a.ok(Grade::Write, "chat_tile_set_effort", json!({ "chat": chat, "epoch": e1, "effort": "high" })).await, true);
        assert_eq!(a.ok(Grade::Write, "chat_tile_set_effort", json!({ "chat": chat, "epoch": e1, "effort": null })).await, true);
        // Default = 이 대화가 처음 쓰던 모델(첫 `system/init` 이 알린 것)을 이름으로 — 고른 값은 비운다 · 다시 누르면 보낼 것이 없다
        assert_eq!(a.ok(Grade::Write, "chat_tile_set_model", json!({ "chat": chat, "epoch": e1, "model": "" })).await, true);
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!((&snap["model"], &snap["defaultKnown"]), (&json!(""), &json!(true)));
        assert_eq!(a.ok(Grade::Write, "chat_tile_set_model", json!({ "chat": chat, "epoch": e1, "model": "" })).await, false);
        let models = || -> Vec<Value> {
            let log = std::fs::read_to_string(&stdin_log).unwrap_or_default();
            log.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).filter(|v| v["request"]["subtype"] == "set_model").map(|v| v["request"]["model"].clone()).collect()
        };
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while models().len() < 2 && std::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(models(), [json!("sonnet"), json!("claude-haiku-5-5")]);
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "long one", "clientId": "c3" })).await;
        a.until(&chat, |e| t(e) == "turnStarted").await;
        assert_eq!(super::super::running_turns(), 1, "도는 턴은 서버를 붙잡는다");
        assert_eq!(a.ok(Grade::Write, "chat_tile_interrupt", json!({ "chat": chat, "epoch": e1 })).await, true);
        let evs = a.until(&chat, |e| t(e) == "turnEnded").await;
        assert_eq!(evs.last().unwrap()["ev"]["outcome"], "interrupted");
        assert_eq!(super::super::running_turns(), 0);

        // stdin 의 사람 글은 보낸 글 그대로(머리글 · 첨부 꼬리 없음)
        let said: Vec<String> = std::fs::read_to_string(&stdin_log)
            .unwrap()
            .lines()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .filter(|v| v["type"] == "user")
            .map(|v| v["message"]["content"].as_str().unwrap_or("").to_string())
            .collect();
        assert_eq!(said, ["hello", "fetch it", "long one"]);

        // ── 닫기 = 곧바로 · 토큰 먼저 · 장부 release ──
        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, true);
        assert!(crate::chat_token::authenticate(Some(&bearer)).is_none(), "닫으면 그 순간 토큰이 없다");
        let evs = a.until(&chat, |e| t(e) == "exited").await;
        assert_eq!(evs.last().unwrap()["ev"]["reason"], "closed");
        assert!(!super::super::live_pids().iter().any(|(c, _)| *c == chat), "끝난 CLI 는 자원 뿌리에서 빠진다");
        assert!(!linked(&chat), "닫기가 장부를 놓는다");
        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, false, "멱등");
        assert!(a.err(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await.contains("[session-gone]"));
        assert!(a.err(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "x", "clientId": "c4" })).await.contains("[session-gone]"));
        let left: Vec<_> = std::fs::read_dir(root.join(".run")).map(|d| d.flatten().collect()).unwrap_or_default();
        assert!(left.is_empty(), "임시 자리는 프로세스와 함께 지워졌다: {left:?}");

        // ── 서버 끝 = 남은 채팅 타일을 닫는다 ──
        a.ok(Grade::Write, "chat_tile_open", open_body(&new_id(101), &tile, json!("main"))).await;
        assert_eq!(super::super::live_count(), 1);
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        assert_eq!(super::super::live_count(), 0, "서버 끝에 채팅 타일이 남았다");
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 창 수명: 보조 창 파괴(`close_window`)는 책임 창인 항목만 닫는다(이관 중 `chatTiles` · 다른 책임 창 · 원격이 연 항목은 남고 구독만 걷힌다) ·
    /// `set_home` 뒤엔 옛 창 파괴에 남는다 · [모든 세션 종료] · 리로드(`detach_window{chatTileSubs}`) · 연결 끊김은 닫지 않고 TTL — 쉬는 항목은
    /// 닫히고, 도는 턴은 끝까지, 권한 대기는 TTL 에 닫힌다 · 구독 없이 열린 항목도 TTL 이 거둔다.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn chat_tile_window_lifetime() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("life");
        let tile = root.join("tile");
        std::fs::create_dir_all(&tile).unwrap();
        fake(&root, Vec::new(), None);
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let sub = |a: &str, w: &str| json!({ "chat": a, "window": w });

        // ── 보조 창 파괴 ──
        let (d, e, f, n) = (new_id(200), new_id(201), new_id(202), new_id(203));
        a.ok(Grade::Write, "chat_tile_open", open_body(&d, &tile, json!("aux-1"))).await;
        a.ok(Grade::Write, "chat_tile_open", open_body(&e, &tile, json!("aux-1"))).await;
        a.ok(Grade::Write, "chat_tile_open", open_body(&f, &tile, json!("aux-2"))).await;
        a.ok(Grade::Write, "chat_tile_open", open_body(&n, &tile, json!(null))).await;
        let gf = a.ok(Grade::Write, "chat_tile_subscribe", sub(&f, "aux-1")).await["subGen"].as_u64().unwrap();
        a.ok(Grade::Write, "chat_tile_subscribe", sub(&n, "aux-1")).await;
        assert_eq!(a.row(&f).await.unwrap()["subs"], 1);
        let body = crate::server::proxy::close_body("aux-1", &[], &[], &[], &[], &[gf], std::slice::from_ref(&e));
        a.ok(Grade::Write, "close_window", body).await;
        assert!(a.row(&d).await.is_none(), "책임 창의 파괴 = 닫기");
        assert!(a.row(&e).await.is_some(), "이관 중인 것은 남는다");
        let rf = a.row(&f).await.unwrap();
        assert_eq!((rf["subs"].as_u64(), rf["detached"].as_bool()), (Some(0), Some(true)), "다른 책임 창 — 구독만 걷힌다");
        assert!(a.row(&n).await.is_some(), "원격 창이 연 항목(책임 창 없음)은 창 파괴로 닫히지 않는다");
        // 이관 — 받은 창이 책임 창 · 옛 창 파괴에 남고 새 창 파괴에 닫힌다
        a.ok(Grade::Write, "set_home", json!({ "window": "aux-3", "chatTiles": [e] })).await;
        a.ok(Grade::Write, "close_window", json!({ "window": "aux-1" })).await;
        assert!(a.row(&e).await.is_some());
        a.ok(Grade::Write, "close_window", json!({ "window": "aux-3" })).await;
        assert!(a.row(&e).await.is_none());
        // 다시 연 항목은 `window` 가 있을 때만 책임 창을 갈음한다
        a.ok(Grade::Write, "chat_tile_open", open_body(&f, &tile, json!(null))).await;
        a.ok(Grade::Write, "close_window", json!({ "window": "aux-2" })).await;
        assert!(a.row(&f).await.is_none());
        // [모든 세션 종료] — 채팅 타일도 닫는다(세션 수에는 넣지 않는다)
        assert_eq!(a.ok(Grade::Write, "close_all", json!({})).await, 0);
        assert_eq!(super::super::live_count(), 0);

        // ── 리로드 · TTL ──
        super::super::set_detach_ttl_for_test(Some(Duration::from_millis(300)));
        // 구독 없이 열린 항목
        let lone = new_id(204);
        a.ok(Grade::Write, "chat_tile_open", open_body(&lone, &tile, json!("main"))).await;
        // 쉬는 항목 · 권한 대기 · 도는 턴
        let (idle, waiting, running) = (new_id(205), new_id(206), new_id(207));
        let mut gens = Vec::new();
        let mut epochs = Vec::new();
        for c in [&idle, &waiting, &running] {
            a.ok(Grade::Write, "chat_tile_open", open_body(c, &tile, json!("main"))).await;
            gens.push(a.ok(Grade::Write, "chat_tile_subscribe", sub(c, "main")).await["subGen"].as_u64().unwrap());
            let ep = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": c, "epoch": 0, "text": "hi", "clientId": "c1" })).await["epoch"]
                .as_u64()
                .unwrap();
            a.until(c, |e| t(e) == "turnEnded").await;
            epochs.push(ep);
        }
        for (c, ep) in [(&waiting, epochs[1]), (&running, epochs[2])] {
            a.ok(Grade::Write, "chat_tile_send", json!({ "chat": c, "epoch": ep, "text": "fetch", "clientId": "c2" })).await;
        }
        a.until(&waiting, |e| t(e) == "permission").await;
        let req = a.until(&running, |e| t(e) == "permission").await.last().unwrap()["ev"]["requestId"].as_str().unwrap().to_string();
        let ep_r = a.row(&running).await.unwrap()["epoch"].as_u64().unwrap();
        let ep_w = a.row(&waiting).await.unwrap()["epoch"].as_u64().unwrap();
        assert_ne!(ep_r, ep_w);
        a.ok(Grade::Write, "chat_tile_decide", json!({ "chat": running, "epoch": ep_r, "requestId": req, "decision": "allow" })).await;
        a.until(&running, |e| t(e) == "turnEnded").await;
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": running, "epoch": ep_r, "text": "long", "clientId": "c3" })).await;
        a.until(&running, |e| t(e) == "turnStarted").await;
        // 리로드 — 그 세대의 구독만 뗀다(닫지 않는다)
        let detach = crate::server::proxy::detach_body("main", crate::reap::Held::default(), &[], &gens);
        a.ok(Grade::Write, "detach_window", detach).await;
        for c in [&idle, &waiting, &running] {
            assert_eq!(a.row(c).await.unwrap()["detached"], true, "{c}");
        }
        let closed = a.until(&idle, |e| t(e) == "exited").await;
        assert_eq!(closed.last().unwrap()["ev"]["reason"], "closed", "쉬는 항목은 TTL 에 닫힌다");
        let closed = a.until(&waiting, |e| t(e) == "exited").await;
        let k = kinds(&closed);
        assert!(k.contains(&"permissionResolved".to_string()), "{k:?}");
        assert_eq!(closed.last().unwrap()["ev"]["reason"], "closed", "권한 대기는 TTL 에 닫힌다");
        tokio::time::sleep(Duration::from_millis(1200)).await;
        assert!(a.row(&lone).await.is_none(), "구독 없이 열린 항목도 TTL 이 거둔다");
        let rr = a.row(&running).await.expect("도는 턴은 끝까지");
        assert_eq!(rr["status"], "running");
        assert_eq!(a.ok(Grade::Write, "chat_tile_interrupt", json!({ "chat": running, "epoch": ep_r })).await, true);
        let closed = a.until(&running, |e| t(e) == "exited").await;
        assert!(kinds(&closed).contains(&"turnEnded".to_string()));
        assert_eq!(closed.last().unwrap()["ev"]["reason"], "closed", "턴이 끝나면 닫힌다");
        assert!(a.row(&running).await.is_none());

        // ── 연결 끊김 = 그 연결의 구독만 떼고 TTL ──
        super::super::set_detach_ttl_for_test(None);
        let mut b = Client::connect(&pipe).await;
        let k2 = new_id(208);
        b.ok(Grade::Write, "chat_tile_open", open_body(&k2, &tile, json!("main"))).await;
        b.ok(Grade::Write, "chat_tile_subscribe", sub(&k2, "main")).await;
        assert_eq!(a.row(&k2).await.unwrap()["detached"], false);
        drop(b);
        let mut kept = None;
        for _ in 0..50 {
            let r = a.row(&k2).await.unwrap();
            if r["detached"] == true {
                kept = Some(r);
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert_eq!(kept.expect("연결이 끊기면 떼어 둔다")["subs"], 0);

        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        assert_eq!(super::super::live_count(), 0);
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 압축 op — 띄운 프로세스에만 사용자 줄 `/compact` 하나 · 턴 중이면 `[turn-running]` · Claude 의 스킬 몸은 `[unsupported]`(줄 없음).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn chat_tile_compact_live_with_fake_cli() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("compact");
        let tile = root.join("tile");
        std::fs::create_dir_all(&tile).unwrap();
        let stdin_log = root.join("stdin.txt");
        fake(&root, vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned())], None);
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(300);
        a.ok(Grade::Write, "chat_tile_open", open_body(&chat, &tile, json!("main"))).await;
        a.ok(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await;
        let compact = |ep: u64, i: Value| json!({ "chat": chat, "epoch": ep, "instructions": i });
        assert!(a.err(Grade::Write, "chat_tile_compact", compact(0, Value::Null)).await.contains("[not-started]"));
        assert_eq!(err_code(a.call(Grade::Approve, "chat_tile_compact", compact(0, Value::Null)).await), code::APPROVE_REFUSED);
        let ep = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hello", "clientId": "c1" })).await["epoch"]
            .as_u64()
            .unwrap();
        a.until(&chat, |e| t(e) == "turnEnded").await;
        assert_eq!(a.ok(Grade::Write, "chat_tile_compact", compact(ep, json!("keep the auth notes"))).await, true);
        // 가짜 CLI 는 둘째 줄에 권한 요청을 낸 채 기다린다 — 그동안 턴이 돈다
        let evs = a.until(&chat, |e| t(e) == "permission").await;
        assert!(!kinds(&evs).contains(&"userAccepted".to_string()), "압축 op 의 줄은 말풍선이 없다: {:?}", kinds(&evs));
        assert!(a.err(Grade::Write, "chat_tile_compact", compact(ep, Value::Null)).await.contains("[turn-running]"));
        let skills = json!({ "chat": chat, "epoch": ep, "text": "$a x", "clientId": "c2", "skills": ["a"] });
        assert!(a.err(Grade::Write, "chat_tile_send", skills).await.contains("[unsupported]"));
        let said: Vec<String> = std::fs::read_to_string(&stdin_log)
            .unwrap()
            .lines()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .filter(|v| v["type"] == "user")
            .map(|v| v["message"]["content"].as_str().unwrap_or("").to_string())
            .collect();
        assert_eq!(said, ["hello", "/compact keep the auth notes"], "스킬이 거절된 보내기는 줄이 없다");
        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, true);
        a.until(&chat, |e| t(e) == "exited").await;
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 대화가 선 항목 · 프로세스 없음 → 미리 보기가 그 대화를 `--resume` 으로 띄운다(사람 글 줄 없음 · 답 `epoch` = 새 세대) · 실행은 띄우지 않는다.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn chat_tile_rewind_preview_may_resume() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("rewind-resume");
        let tile = root.join("tile");
        let convs = root.join("convs");
        std::fs::create_dir_all(&tile).unwrap();
        let stdin_log = root.join("stdin.txt");
        fake(&root, vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned())], None);
        if let Some(f) = super::super::FAKE.lock().unwrap().as_mut() {
            f.conv_roots = vec![("claude", convs.clone())];
        }
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(510);
        a.ok(Grade::Write, "chat_tile_open", open_body(&chat, &tile, json!("main"))).await;
        a.ok(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await;
        let e1 = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hello", "clientId": "c1" })).await["epoch"].as_u64().unwrap();
        a.until(&chat, |e| t(e) == "turnEnded").await;
        let conv = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await["conversationId"].as_str().unwrap().to_string();
        super::claude_record(&convs, &conv, &tile, &[(super::U1, "hello")]);
        // 가짜 CLI 는 둘째 글의 권한 요청을 거절하면 끝난다
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "fetch", "clientId": "c2" })).await;
        let req = a.until(&chat, |e| t(e) == "permission").await.pop().unwrap()["ev"]["requestId"].as_str().unwrap().to_string();
        a.ok(Grade::Write, "chat_tile_decide", json!({ "chat": chat, "epoch": e1, "requestId": req, "decision": "deny" })).await;
        a.until(&chat, |e| t(e) == "exited").await;
        let rw = |dry: bool| json!({ "chat": chat, "epoch": e1, "anchor": super::U1, "scope": "files", "dryRun": dry });
        super::super::note_argv_for_test(&[]);
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(false)).await.contains("[not-started]"));
        assert!(super::super::argv_for_test().is_empty());
        let before = stdin_lines(&stdin_log).len();
        let e2 = a.ok(Grade::Write, "chat_tile_rewind", rw(true)).await["epoch"].as_u64().unwrap();
        assert!(e2 > e1);
        let argv = super::super::argv_for_test();
        let at = argv.iter().position(|x| x == "--resume").expect("resume");
        assert_eq!(argv[at + 1], conv);
        let ev = a.until(&chat, |e| t(e) == "rewind").await.pop().unwrap();
        assert_eq!((ev["epoch"].as_u64(), ev["ev"]["phase"].as_str()), (Some(e2), Some("preview")));
        let new: Vec<Value> = stdin_lines(&stdin_log).into_iter().skip(before).collect();
        assert!(!new.iter().any(|v| v["type"] == "user"), "사람 글 없음: {new:?}");
        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, true);
        a.until(&chat, |e| t(e) == "exited").await;
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    fn stdin_lines(p: &std::path::Path) -> Vec<Value> {
        std::fs::read_to_string(p).unwrap_or_default().lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
    }

    /// 되감기 — 미리 보기(`can:true`) 뒤 같은 세대 · 기준점 · 범위만 실행 · 실행 뒤 · 다시 띄운 뒤 다시 미리 보기 · 대화 되감기마다 `rewindGen` ·
    /// 권한 카드가 떠 있거나 턴이 돌면 `[turn-running]`(CLI 는 그때도 되감는다) · 기준점 · 마지막 사람 말은 기록 파일에서 · 프로세스가 없으면 실행은
    /// `[not-started]` · 미리 보기는 같은 대화를 사람 글 없이 resume 으로 띄운다.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn chat_tile_rewind_needs_preview() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("rewind");
        let tile = root.join("tile");
        let convs = root.join("convs");
        std::fs::create_dir_all(&tile).unwrap();
        let stdin_log = root.join("stdin.txt");
        fake(&root, vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned())], None);
        if let Some(f) = super::super::FAKE.lock().unwrap().as_mut() {
            f.conv_roots = vec![("claude", convs.clone())];
        }
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(500);
        let snap = a.ok(Grade::Write, "chat_tile_open", open_body(&chat, &tile, json!("main"))).await;
        assert_eq!((&snap["rewind"], &snap["rewindGen"]), (&Value::Null, &json!(0)), "알린 적 없음");
        a.ok(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await;
        let rw = |ep: u64, anchor: &str, scope: &str, dry: bool| json!({ "chat": chat, "epoch": ep, "anchor": anchor, "scope": scope, "dryRun": dry });
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(0, super::U1, "files", true)).await.contains("[nothing-to-rewind]"));
        let e1 = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hello", "clientId": "c1" })).await["epoch"].as_u64().unwrap();
        a.until(&chat, |e| t(e) == "turnEnded").await;
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["rewind"], json!({ "files": true, "conversation": true }));
        let conv = snap["conversationId"].as_str().unwrap().to_string();
        super::claude_record(&convs, &conv, &tile, &[(super::U1, "hello"), (super::U2, "second")]);
        let (u1, u2) = (super::U1, super::U2);
        assert_eq!(err_code(a.call(Grade::Approve, "chat_tile_rewind", rw(e1, u1, "files", true)).await), code::APPROVE_REFUSED);

        // ── 미리 보기 없이 · 틀린 기준점 · 기록에 없는 줄 ──
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(e1, u1, "files", false)).await.contains("[preview-first]"));
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(e1, "x", "files", true)).await.contains("[bad-anchor]"));
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(e1, "deadbeef-0000-4000-8000-000000000000", "files", true)).await.contains("[bad-anchor]"));
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(e1, u1, "all", true)).await.contains("[bad-scope]"));

        // ── 파일 — 미리 보기 → 다른 기준점 · 범위는 거절 → 같은 것만 실행 → 다시는 거절 ──
        assert_eq!(a.ok(Grade::Write, "chat_tile_rewind", rw(e1, u1, "files", true)).await["epoch"], e1);
        let ev = a.until(&chat, |e| t(e) == "rewind").await.pop().unwrap()["ev"].clone();
        assert_eq!((ev["phase"].as_str(), ev["can"].as_bool(), &ev["files"]), (Some("preview"), Some(true), &json!(["a.txt"])), "{ev}");
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert!(!snap["liveTurn"].to_string().contains("rewind"), "꼬리에 없다");
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(e1, u2, "files", false)).await.contains("[preview-first]"));
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(e1, u1, "both", false)).await.contains("[preview-first]"));
        a.ok(Grade::Write, "chat_tile_rewind", rw(e1, u1, "files", false)).await;
        let ev = a.until(&chat, |e| t(e) == "rewind").await.pop().unwrap()["ev"].clone();
        assert_eq!((ev["phase"].as_str(), ev["skippedLinks"].as_u64()), (Some("done"), Some(0)));
        assert_eq!(a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await["rewindGen"], 0, "파일만 — 기록은 그대로");
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(e1, u1, "files", false)).await.contains("[preview-first]"), "실행 뒤에는 다시 미리 보기");

        // ── 대화 · 둘 다 — 실행마다 rewindGen · 마지막 사람 말은 서버가 기록에서 ──
        a.ok(Grade::Write, "chat_tile_rewind", rw(e1, u1, "conversation", true)).await;
        let ev = a.until(&chat, |e| t(e) == "rewind").await.pop().unwrap()["ev"].clone();
        assert_eq!((ev["phase"].as_str(), ev["can"].as_bool(), &ev["turns"]), (Some("preview"), Some(true), &Value::Null));
        a.ok(Grade::Write, "chat_tile_rewind", rw(e1, u1, "conversation", false)).await;
        a.until(&chat, |e| t(e) == "rewind" && e["phase"] == "done").await;
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!((&snap["rewindGen"], &snap["context"]), (&json!(1), &Value::Null));
        a.ok(Grade::Write, "chat_tile_rewind", rw(e1, u1, "both", true)).await;
        a.until(&chat, |e| t(e) == "rewind").await;
        a.ok(Grade::Write, "chat_tile_rewind", rw(e1, u1, "both", false)).await;
        let ev = a.until(&chat, |e| t(e) == "rewind" && e["phase"] != "preview").await.pop().unwrap()["ev"].clone();
        assert_eq!((ev["phase"].as_str(), ev["scope"].as_str()), (Some("done"), Some("both")));
        assert_eq!(a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await["rewindGen"], 2);
        let rewinds: Vec<Value> = stdin_lines(&stdin_log).into_iter().filter(|v| v["type"] == "control_request" && v["request"]["subtype"] != "initialize").map(|v| v["request"].clone()).collect();
        assert_eq!(
            rewinds,
            [
                json!({ "subtype": "rewind_files", "user_message_id": u1, "dry_run": true }),
                json!({ "subtype": "rewind_files", "user_message_id": u1 }),
                json!({ "subtype": "rewind_conversation", "target_message_uuid": u1, "last_seen_user_message_uuid": u2 }),
                json!({ "subtype": "rewind_files", "user_message_id": u1, "dry_run": true }),
                json!({ "subtype": "rewind_files", "user_message_id": u1 }),
                json!({ "subtype": "rewind_conversation", "target_message_uuid": u1, "last_seen_user_message_uuid": u2 }),
            ],
            "대화 미리 보기는 CLI 에 보내는 것이 없다"
        );

        // ── 권한 카드가 떠 있음 · 턴이 돎 → [turn-running] ──
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "fetch it", "clientId": "c2" })).await;
        let req = a.until(&chat, |e| t(e) == "permission").await.pop().unwrap()["ev"]["requestId"].as_str().unwrap().to_string();
        for (scope, dry) in [("files", true), ("conversation", false), ("both", true)] {
            assert!(a.err(Grade::Write, "chat_tile_rewind", rw(e1, u1, scope, dry)).await.contains("[turn-running]"), "카드 대기: {scope}");
        }
        a.ok(Grade::Write, "chat_tile_decide", json!({ "chat": chat, "epoch": e1, "requestId": req, "decision": "allow" })).await;
        a.until(&chat, |e| t(e) == "turnEnded").await;
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "long one", "clientId": "c3" })).await;
        a.until(&chat, |e| t(e) == "turnStarted").await;
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(e1, u1, "files", true)).await.contains("[turn-running]"));
        a.ok(Grade::Write, "chat_tile_interrupt", json!({ "chat": chat, "epoch": e1 })).await;
        a.until(&chat, |e| t(e) == "turnEnded").await;

        // ── 프로세스가 끝남 → 실행은 띄우지 않는다 · 미리 보기는 같은 대화를 resume ──
        a.ok(Grade::Write, "chat_tile_rewind", rw(e1, u1, "files", true)).await;
        a.until(&chat, |e| t(e) == "rewind").await;
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "die", "clientId": "c4" })).await;
        a.until(&chat, |e| t(e) == "exited").await;
        super::super::note_argv_for_test(&[]);
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(e1, u1, "files", false)).await.contains("[not-started]"));
        assert!(super::super::argv_for_test().is_empty(), "실행은 띄우지 않는다");
        let before = stdin_lines(&stdin_log).len();
        let e2 = a.ok(Grade::Write, "chat_tile_rewind", rw(e1, u1, "files", true)).await["epoch"].as_u64().unwrap();
        assert!(e2 > e1, "미리 보기가 띄운 새 세대");
        let argv = super::super::argv_for_test();
        let at = argv.iter().position(|x| x == "--resume").expect("resume");
        assert_eq!(argv[at + 1], conv);
        assert!(!argv.iter().any(|x| x == "--session-id"));
        let ev = a.until(&chat, |e| t(e) == "rewind").await.pop().unwrap();
        assert_eq!((ev["epoch"].as_u64(), ev["ev"]["can"].as_bool()), (Some(e2), Some(true)));
        let new: Vec<Value> = stdin_lines(&stdin_log).into_iter().skip(before).collect();
        assert!(!new.iter().any(|v| v["type"] == "user"), "사람 글 없음: {new:?}");
        assert_eq!(new.iter().map(|v| v["request"]["subtype"].as_str().unwrap_or("")).collect::<Vec<_>>(), ["initialize", "rewind_files"]);
        // 다시 띄운 뒤에는 앞 세대의 미리 보기를 쓰지 않는다
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e2, "text": "b1", "clientId": "c5" })).await;
        a.until(&chat, |e| t(e) == "turnEnded").await;
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e2, "text": "b2", "clientId": "c6" })).await;
        let req = a.until(&chat, |e| t(e) == "permission").await.pop().unwrap()["ev"]["requestId"].as_str().unwrap().to_string();
        a.ok(Grade::Write, "chat_tile_decide", json!({ "chat": chat, "epoch": e2, "requestId": req, "decision": "deny" })).await;
        a.until(&chat, |e| t(e) == "exited").await;
        let e3 = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e2, "text": "c1", "clientId": "c7" })).await["epoch"].as_u64().unwrap();
        a.until(&chat, |e| t(e) == "turnEnded").await;
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(e3, u1, "files", false)).await.contains("[preview-first]"));
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(e2, u1, "files", true)).await.contains("[stale-chat]"));

        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, true);
        a.until(&chat, |e| t(e) == "exited").await;
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Claude 대화 되감기의 `done` 은 CLI 가 기록에 표지를 쓴 **뒤에** 닿는다(그때 `rewindGen` 도) · 표지가 오지 않으면 상한 뒤에 그래도 닿는다 ·
    /// 잡아 둔 동안 뒤 사건이 오면 그 앞에 번호 순서대로 낸다 · 그동안 CLI 에 더 보내는 줄은 없다.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn chat_tile_rewind_done_waits_for_the_record_mark() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("rewind-mark");
        let tile = root.join("tile");
        let convs = root.join("convs");
        std::fs::create_dir_all(&tile).unwrap();
        std::fs::create_dir_all(&convs).unwrap();
        let stdin_log = root.join("stdin.txt");
        fake(
            &root,
            vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned()), (REWIND_MARK_ENV.into(), convs.to_string_lossy().into_owned())],
            None,
        );
        if let Some(f) = super::super::FAKE.lock().unwrap().as_mut() {
            f.conv_roots = vec![("claude", convs.clone())];
        }
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(520);
        a.ok(Grade::Write, "chat_tile_open", open_body(&chat, &tile, json!("main"))).await;
        a.ok(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await;
        let e1 = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hello", "clientId": "c1" })).await["epoch"].as_u64().unwrap();
        a.until(&chat, |e| t(e) == "turnEnded").await;
        let conv = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await["conversationId"].as_str().unwrap().to_string();
        let record = convs.join("proj-dir").join(format!("{conv}.jsonl"));
        let marked = || std::fs::read_to_string(&record).unwrap_or_default().contains("\"rewound\":true");
        let (u1, u2) = (super::U1, super::U2);
        let rw = |anchor: &str, dry: bool| json!({ "chat": chat, "epoch": e1, "anchor": anchor, "scope": "conversation", "dryRun": dry });
        let delay = |s: &str| std::fs::write(convs.join("mark-delay.txt"), s).unwrap();

        // ── 표지가 400ms 늦게 — done 은 표지 뒤 · 그때 rewindGen ──
        super::claude_record(&convs, &conv, &tile, &[(u1, "hello"), (u2, "second")]);
        delay("400");
        a.ok(Grade::Write, "chat_tile_rewind", rw(u2, true)).await;
        a.until(&chat, |e| t(e) == "rewind").await;
        let t0 = std::time::Instant::now();
        a.ok(Grade::Write, "chat_tile_rewind", rw(u2, false)).await;
        let done = a.until(&chat, |e| t(e) == "rewind" && e["phase"] != "preview").await.pop().unwrap();
        assert_eq!(done["ev"]["phase"], "done");
        assert!(marked(), "done 이 닿을 때 기록은 이미 잘려 있다");
        assert!(t0.elapsed() >= Duration::from_millis(350), "{:?}", t0.elapsed());
        assert!(t0.elapsed() < Duration::from_millis(1800), "표지를 보고 곧바로: {:?}", t0.elapsed());
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!((&snap["rewindGen"], snap["seq"].as_u64()), (&json!(1), done["seq"].as_u64()));

        // ── 표지가 오지 않음 — 상한 뒤에 그래도 done ──
        super::claude_record(&convs, &conv, &tile, &[(u1, "hello"), (u2, "second")]);
        delay("never");
        a.ok(Grade::Write, "chat_tile_rewind", rw(u2, true)).await;
        a.until(&chat, |e| t(e) == "rewind").await;
        let t0 = std::time::Instant::now();
        a.ok(Grade::Write, "chat_tile_rewind", rw(u2, false)).await;
        // 잡아 둔 동안 — 다음 되감기는 아직 받지 않고 붙는 창은 done 앞 번호 · 옛 rewindGen 을 본다
        tokio::time::sleep(Duration::from_millis(300)).await;
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["rewindGen"], 1, "잡아 둔 동안");
        assert!(a.err(Grade::Write, "chat_tile_rewind", rw(u1, true)).await.contains("[rewind-running]"));
        let done = a.until(&chat, |e| t(e) == "rewind" && e["phase"] != "preview").await.pop().unwrap();
        assert_eq!(done["ev"]["phase"], "done");
        assert_eq!(done["seq"].as_u64(), snap["seq"].as_u64().map(|s| s + 1), "붙은 창이 받을 다음 번호");
        assert!(!marked());
        assert!(t0.elapsed() >= Duration::from_millis(1900), "{:?}", t0.elapsed());
        assert_eq!(a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await["rewindGen"], 2);

        // ── 잡아 둔 동안 턴이 섬 — done 이 먼저(번호 빈틈 없음) · 상한을 기다리지 않는다 ──
        super::claude_record(&convs, &conv, &tile, &[(u1, "hello"), (u2, "second")]);
        a.ok(Grade::Write, "chat_tile_rewind", rw(u2, true)).await;
        a.until(&chat, |e| t(e) == "rewind").await;
        let t0 = std::time::Instant::now();
        a.ok(Grade::Write, "chat_tile_rewind", rw(u2, false)).await;
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "fetch", "clientId": "c2" })).await;
        let evs = a.until(&chat, |e| t(e) == "permission").await;
        let at = |k: &str| evs.iter().position(|e| t(&e["ev"]) == k && (k != "rewind" || e["ev"]["phase"] == "done")).unwrap_or_else(|| panic!("{k}"));
        assert!(at("rewind") < at("turnStarted"));
        let seqs: Vec<u64> = evs.iter().map(|e| e["seq"].as_u64().unwrap()).collect();
        assert!(seqs.windows(2).all(|w| w[1] == w[0] + 1), "{seqs:?}");
        assert!(t0.elapsed() < Duration::from_millis(1800), "{:?}", t0.elapsed());
        let req = evs.last().unwrap()["ev"]["requestId"].as_str().unwrap().to_string();
        a.ok(Grade::Write, "chat_tile_decide", json!({ "chat": chat, "epoch": e1, "requestId": req, "decision": "deny" })).await;
        a.until(&chat, |e| t(e) == "exited").await;
        let sent: Vec<String> = stdin_lines(&stdin_log).into_iter().filter(|v| v["type"] == "control_request").filter_map(|v| v["request"]["subtype"].as_str().map(str::to_string)).collect();
        assert_eq!(sent.iter().filter(|s| *s == "rewind_conversation").count(), 3, "실행 셋에 하나씩 — 서버가 더 보내지 않는다: {sent:?}");

        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, true);
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    fn fake_tile(root: &std::path::Path, cli: &str, env: Vec<(String, String)>) {
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        let mut env = env;
        env.push((super::TILE_FAKE_ENV.into(), cli.into()));
        super::super::set_fake_for_test(Some(FakeCli {
            exe,
            args: [super::TILE_FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
            env,
            root: root.to_path_buf(),
            mcp_port: None,
            conv_roots: Vec::new(),
            servers: Vec::new(),
        }));
        super::super::set_enabled_for_test(Some(true));
    }

    /// agy 채팅 타일 — 세션 서버는 세션 열기 줄에만(`--process-per-session`) · 토큰은 사건 · 목록 · 스냅숏에 없고 · 프로세스가 끝나면(닫기 전에도)
    /// 그 세대의 토큰을 거둔다(`on_ending`). 진짜 agy 없음.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn chat_tile_agy_token_lives_with_the_process() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("agytoken");
        let tile = root.join("tile");
        std::fs::create_dir_all(&tile).unwrap();
        let stdin_log = root.join("stdin.txt");
        super::super::set_fake_for_test(Some(FakeCli {
            exe: std::env::current_exe().unwrap().to_string_lossy().into_owned(),
            args: [super::TILE_FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect(),
            env: vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned()), (super::TILE_FAKE_ENV.into(), "agy".into())],
            root: root.to_path_buf(),
            mcp_port: Some(1),
            conv_roots: Vec::new(),
            servers: Vec::new(),
        }));
        super::super::set_enabled_for_test(Some(true));
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(292);
        let open = json!({ "chat": chat, "cli": "agy", "model": "", "mode": { "kind": "fresh", "cwd": slash(&tile) }, "window": "main" });
        a.ok(Grade::Write, "chat_tile_open", open).await;
        a.ok(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await;
        let e1 = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hello", "clientId": "c1" })).await["epoch"].as_u64().unwrap();
        let evs = a.until(&chat, |e| t(e) == "turnEnded").await;
        assert!(kinds(&evs).contains(&"ready".to_string()), "{:?}", kinds(&evs));
        assert!(!evs.iter().any(|e| e["ev"]["code"] == "mcp-unavailable"));
        let argv = super::super::argv_for_test();
        assert_eq!(argv[1..], ["acp", "--process-per-session"]);
        let lines: Vec<Value> = std::fs::read_to_string(&stdin_log).unwrap().lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
        let open = lines.iter().find(|v| v["method"] == "session/new").expect("세션 열기 줄");
        let servers = open["params"]["mcpServers"].as_array().unwrap();
        assert_eq!(servers.len(), 1);
        assert_eq!(servers[0]["name"], crate::instance::mcp_name(crate::instance::DEV));
        assert_eq!(servers[0]["url"], "http://127.0.0.1:1/mcp");
        let bearer = servers[0]["headers"][0]["value"].as_str().unwrap().to_string();
        let token = bearer.trim_start_matches("Bearer ").to_string();
        assert!(token.len() > 16);
        assert!(matches!(
            crate::chat_token::authenticate(Some(&bearer)),
            Some(crate::chat_token::Auth::Chat { kind: crate::chat_token::ChatKind::Tile, .. })
        ));
        let other: String = lines.iter().filter(|v| v["method"] != "session/new").map(|v| v.to_string()).collect();
        assert!(!other.contains(&token), "다른 줄에 토큰");
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        for v in [&evs.iter().map(|e| e.to_string()).collect::<String>(), &a.rows().await.iter().map(|r| r.to_string()).collect::<String>(), &snap.to_string()] {
            assert!(!v.contains(&token), "사건 · 목록 · 스냅숏에 토큰");
        }
        // 프로세스 끝 = 그 세대의 토큰을 거둔다 — 항목은 남는다
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "die", "clientId": "c2" })).await;
        a.until(&chat, |e| t(e) == "exited").await;
        assert!(crate::chat_token::authenticate(Some(&bearer)).is_none(), "끝난 세대의 토큰");
        assert!(a.row(&chat).await.is_some(), "닫기가 아니다");
        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, true);
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 받아 둔 글의 사건 하나(`userQueued` · `userDropped`)를 `(꼬리표, clientId, 상태 또는 까닭, 글)` 로.
    fn queued_of(evs: &[Value]) -> Vec<(String, String, String, String)> {
        evs.iter()
            .map(|e| &e["ev"])
            .filter(|e| t(e) == "userQueued" || t(e) == "userDropped")
            .map(|e| {
                let word = if t(e) == "userQueued" { &e["state"] } else { &e["reason"] };
                (t(e).to_string(), e["clientId"].as_str().unwrap().to_string(), word.as_str().unwrap().to_string(), e["text"].as_str().unwrap().to_string())
            })
            .collect()
    }

    fn q(tag: &str, id: &str, word: &str, text: &str) -> (String, String, String, String) {
        (tag.into(), id.into(), word.into(), text.into())
    }

    /// stdin 에 그 글이 몇 번 갔나(방법별 — Codex `turn/start` · `turn/steer`).
    fn codex_sends(log: &std::path::Path, text: &str) -> Vec<String> {
        stdin_lines(log)
            .into_iter()
            .filter(|v| v["params"]["input"][0]["text"] == text)
            .map(|v| v["method"].as_str().unwrap_or("").to_string())
            .collect()
    }

    /// Codex 턴 중 보내기 — 도는 턴에 끼움(`passed` → 적히면 `userAccepted` · 대기 칸이 빈다) · 턴 중 `/` 글 `[turn-running]` · 넘긴 글 취소
    /// `[already-passed]` · 끊기에 버려진 글은 쥠으로 되돌아가 새 턴으로 **한 번** 다시 간다 · 압축 턴 중의 글은 서버가 쥔다(`held` · stdin 없음) ·
    /// 쥔 글 취소 · 옛 세대 거절 · 그 턴이 끝나면 보낸 순서로 한 번 · CLI 가 끝나면 남은 글은 `userDropped{exited}`(글과 함께) · 스냅숏 `queued` · `steer`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn chat_tile_steer_codex_with_fake_cli() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("steer-codex");
        let tile = root.join("tile");
        std::fs::create_dir_all(&tile).unwrap();
        let stdin_log = root.join("stdin.txt");
        fake_tile(&root, "codex", vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned())]);
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(720);
        let mut open = open_body(&chat, &tile, json!("main"));
        open["cli"] = json!("codex");
        let snap = a.ok(Grade::Write, "chat_tile_open", open).await;
        assert_eq!((&snap["steer"], &snap["queued"]), (&json!(true), &json!([])));
        a.ok(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await;
        let send = |e: u64, text: &str, id: &str| json!({ "chat": chat, "epoch": e, "text": text, "clientId": id });
        let cancel = |e: u64, id: &str| json!({ "chat": chat, "epoch": e, "clientId": id });
        let r = a.ok(Grade::Write, "chat_tile_send", send(0, "hi", "c1")).await;
        let e1 = r["epoch"].as_u64().unwrap();
        assert_eq!(r["delivery"], "turn");
        a.until(&chat, |e| t(e) == "turnEnded").await;

        // ── 도는 턴에 끼움 ──
        assert_eq!(a.ok(Grade::Write, "chat_tile_send", send(e1, "hold", "c2")).await["delivery"], "turn");
        a.until(&chat, |e| t(e) == "turnStarted").await;
        assert!(a.err(Grade::Write, "chat_tile_send", send(e1, "/compact", "c9")).await.contains("[turn-running]"), "명령은 끼워 넣지 않는다");
        assert_eq!(a.ok(Grade::Write, "chat_tile_send", send(e1, "also this", "c3")).await["delivery"], "passed");
        let evs = a.until(&chat, |e| t(e) == "userAccepted" && e["clientId"] == "c3").await;
        assert_eq!(queued_of(&evs), [q("userQueued", "c3", "passed", "also this")]);
        assert_eq!(evs.last().unwrap()["ev"]["text"], "also this", "다른 창도 읽힌 글을 그린다");
        assert_eq!(a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await["queued"], json!([]), "읽히면 빠진다");
        assert!(a.err(Grade::Write, "chat_tile_cancel_held", cancel(e1, "c3")).await.contains("[unknown-message]"));
        assert_eq!(codex_sends(&stdin_log, "also this"), ["turn/steer"]);

        // ── 끊기에 버려진 넘긴 글 — 쥠으로 되돌아가 새 턴으로 한 번 ──
        assert_eq!(a.ok(Grade::Write, "chat_tile_send", send(e1, "lost", "c4")).await["delivery"], "passed");
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["queued"], json!([{ "clientId": "c4", "text": "lost", "files": [], "state": "passed" }]));
        assert!(a.err(Grade::Write, "chat_tile_cancel_held", cancel(e1, "c4")).await.contains("[already-passed]"));
        assert_eq!(a.ok(Grade::Write, "chat_tile_interrupt", json!({ "chat": chat, "epoch": e1 })).await, true);
        let evs = a.until(&chat, |e| t(e) == "turnEnded" && e["outcome"] == "ok").await;
        assert_eq!(queued_of(&evs), [q("userQueued", "c4", "passed", "lost"), q("userQueued", "c4", "held", "lost"), q("userQueued", "c4", "passed", "lost")]);
        let ks = kinds(&evs);
        let int_end = evs.iter().position(|e| e["ev"]["outcome"] == "interrupted").unwrap();
        let held = evs.iter().position(|e| e["ev"]["state"] == "held").unwrap();
        let accepted = ks.iter().position(|k| k == "userAccepted").unwrap();
        assert!(int_end < held && held < accepted, "끊긴 턴 끝 → 쥠 → 새 턴에서 읽힘: {ks:?}");
        assert_eq!(codex_sends(&stdin_log, "lost"), ["turn/steer", "turn/start"], "CLI 에 없던 글만 한 번 다시");

        // ── 압축 턴 — 서버가 쥔다 ──
        assert_eq!(a.ok(Grade::Write, "chat_tile_compact", json!({ "chat": chat, "epoch": e1 })).await, true);
        a.until(&chat, |e| t(e) == "turnStarted").await;
        assert_eq!(a.ok(Grade::Write, "chat_tile_send", send(e1, "after compact", "c5")).await["delivery"], "held");
        assert_eq!(a.ok(Grade::Write, "chat_tile_send", send(e1, "never mind", "c6")).await["delivery"], "held");
        assert!(codex_sends(&stdin_log, "after compact").is_empty(), "쥔 글은 stdin 에 없다");
        assert!(a.err(Grade::Write, "chat_tile_cancel_held", cancel(e1 + 1000, "c6")).await.contains("[stale-chat]"));
        assert_eq!(a.ok(Grade::Write, "chat_tile_cancel_held", cancel(e1, "c6")).await, true);
        let evs = a.until(&chat, |e| t(e) == "userDropped").await;
        assert_eq!(queued_of(&evs), [q("userQueued", "c5", "held", "after compact"), q("userQueued", "c6", "held", "never mind"), q("userDropped", "c6", "canceled", "never mind")]);
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["queued"], json!([{ "clientId": "c5", "text": "after compact", "files": [], "state": "held" }]), "늦게 붙은 창도 같은 그림");
        a.ok(Grade::Write, "chat_tile_interrupt", json!({ "chat": chat, "epoch": e1 })).await;
        let evs = a.until(&chat, |e| t(e) == "turnEnded" && e["outcome"] == "ok").await;
        assert_eq!(queued_of(&evs), [q("userQueued", "c5", "passed", "after compact")]);
        assert!(kinds(&evs).contains(&"userAccepted".to_string()));
        assert_eq!(codex_sends(&stdin_log, "after compact"), ["turn/start"], "턴이 끝난 뒤 한 번");
        assert!(codex_sends(&stdin_log, "never mind").is_empty(), "취소한 글은 가지 않는다");

        // ── CLI 끝 — 남은 글은 글과 함께 빠진다 ──
        a.ok(Grade::Write, "chat_tile_send", send(e1, "hold", "c7")).await;
        a.until(&chat, |e| t(e) == "turnStarted").await;
        a.ok(Grade::Write, "chat_tile_send", send(e1, "lost", "c8")).await;
        a.until(&chat, |e| t(e) == "userQueued" && e["clientId"] == "c8").await;
        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, true);
        let evs = a.until(&chat, |e| t(e) == "userDropped").await;
        let ks = kinds(&evs);
        assert!(ks.iter().position(|k| k == "exited") < ks.iter().position(|k| k == "userDropped"), "끝 사건 뒤: {ks:?}");
        assert_eq!(queued_of(&evs), [q("userDropped", "c8", "exited", "lost")]);

        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Claude 턴 중 보내기 — 도는 턴에 끼움(사람 줄에 `uuid` · 재생으로 읽힘) · 압축 중에는 서버가 쥐고 압축이 끝난 뒤 새 턴으로 한 번 ·
    /// 실행 인자에 `--replay-user-messages`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn chat_tile_steer_claude_with_fake_cli() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("steer-claude");
        let tile = root.join("tile");
        std::fs::create_dir_all(&tile).unwrap();
        let stdin_log = root.join("stdin.txt");
        fake_tile(&root, "claude", vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned())]);
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(721);
        a.ok(Grade::Write, "chat_tile_open", open_body(&chat, &tile, json!("main"))).await;
        a.ok(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await;
        let send = |e: u64, text: &str, id: &str| json!({ "chat": chat, "epoch": e, "text": text, "clientId": id });
        let users = |text: &str| stdin_lines(&stdin_log).into_iter().filter(|v| v["type"] == "user" && v["message"]["content"] == text).collect::<Vec<_>>();
        let e1 = a.ok(Grade::Write, "chat_tile_send", send(0, "hello", "c1")).await["epoch"].as_u64().unwrap();
        a.until(&chat, |e| t(e) == "turnEnded").await;
        assert!(super::super::argv_for_test().iter().any(|x| x == "--replay-user-messages"));

        // ── 도는 턴에 끼움 ──
        assert_eq!(a.ok(Grade::Write, "chat_tile_send", send(e1, "hold", "c2")).await["delivery"], "turn");
        a.until(&chat, |e| t(e) == "turnStarted").await;
        assert_eq!(a.ok(Grade::Write, "chat_tile_send", send(e1, "mid turn", "c3")).await["delivery"], "passed");
        let evs = a.until(&chat, |e| t(e) == "userAccepted" && e["clientId"] == "c3").await;
        assert_eq!(queued_of(&evs), [q("userQueued", "c3", "passed", "mid turn")]);
        assert!(!kinds(&evs).contains(&"turnStarted".to_string()), "같은 턴");
        let line = users("mid turn");
        assert_eq!(line.len(), 1);
        assert!(line[0]["uuid"].as_str().is_some_and(crate::side_chat::event::uuid_ok));
        a.ok(Grade::Write, "chat_tile_interrupt", json!({ "chat": chat, "epoch": e1 })).await;
        a.until(&chat, |e| t(e) == "turnEnded").await;

        // ── 압축 중 — 쥐었다가 압축 턴이 끝나면 새 턴으로 ──
        assert_eq!(a.ok(Grade::Write, "chat_tile_compact", json!({ "chat": chat, "epoch": e1 })).await, true);
        a.until(&chat, |e| t(e) == "compaction").await;
        assert_eq!(a.ok(Grade::Write, "chat_tile_send", send(e1, "after compact", "c4")).await["delivery"], "held");
        assert!(users("after compact").is_empty());
        a.ok(Grade::Write, "chat_tile_interrupt", json!({ "chat": chat, "epoch": e1 })).await;
        let evs = a.until(&chat, |e| t(e) == "userAccepted" && e["clientId"] == "c4").await;
        assert_eq!(queued_of(&evs), [q("userQueued", "c4", "held", "after compact"), q("userQueued", "c4", "passed", "after compact")]);
        a.until(&chat, |e| t(e) == "turnEnded").await;
        assert_eq!(users("after compact").len(), 1, "한 번");

        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, true);
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 값 표지(`SECRET-S7-…`)가 사건 · 스냅숏 · 로그 어디에도 없다.
    fn no_secret(chat: &str, evs: &[Value], snap: &Value) {
        for e in evs {
            assert!(!e.to_string().contains("SECRET-S7"), "{e}");
        }
        assert!(!snap.to_string().contains("SECRET-S7"), "{snap}");
        let logs = super::super::super::log::CAPTURED.lock().unwrap().clone();
        for l in logs.iter().filter(|l| l.contains(chat)) {
            assert!(!l.contains("SECRET-S7") && !l.contains("OBJ-S7"), "{l}");
        }
    }

    /// Codex — 검토(띄움 · 두 턴 id · 끊기는 B · 표지 · 지시 글은 사람 말 아님) · 속도(첫 턴 몸 · 목록 밖 거절 · stdin 없음) · MCP 상태(사람의 읽기 ·
    /// 답을 기다리는 동안 `[mcp-status-busy]` · 표 · 값 없음) · 목표(정하기 → 사람 글 없는 턴 · [중지] = 끊기 + 멈춤 · 이어 하기 · 지우기 ·
    /// 프로세스 없으면 멈춤 · 지우기는 `[not-started]` · 이어 하기는 같은 대화를 띄움 · 다시 띄우면 MCP 줄은 `stale`).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
    async fn chat_tile_codex_review_goal_tier_mcp() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("codex7");
        let tile = root.join("tile");
        std::fs::create_dir_all(&tile).unwrap();
        let stdin_log = root.join("stdin.txt");
        fake_tile(&root, "codex", vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned())]);
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(700);
        let mut open = open_body(&chat, &tile, json!("main"));
        open["cli"] = json!("codex");
        open["tier"] = json!("priority");
        let snap = a.ok(Grade::Write, "chat_tile_open", open).await;
        assert_eq!((&snap["tier"], &snap["mcpStatus"], &snap["goal"], &snap["tiers"]), (&json!("priority"), &Value::Null, &Value::Null, &Value::Null));
        a.ok(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await;
        let ep = |e: u64| json!({ "chat": chat, "epoch": e });
        let goal = |e: u64, action: &str| json!({ "chat": chat, "epoch": e, "action": action });
        let sent = || stdin_lines(&stdin_log);
        let methods = |from: usize| sent().into_iter().skip(from).filter_map(|v| v["method"].as_str().map(str::to_string)).collect::<Vec<_>>();

        // ── 프로세스 없음 — 읽기 · 속도 · 멈춤은 띄우지 않는다 ──
        assert_eq!(a.ok(Grade::Write, "chat_tile_mcp_status", ep(0)).await, false);
        assert!(a.err(Grade::Write, "chat_tile_goal", goal(0, "pause")).await.contains("[no-goal]"));
        assert!(!stdin_log.exists(), "띄우지 않았다");

        // ── 검토 — 띄운다 · 같은 대화 안 · 턴 id 둘 ──
        let e1 = a.ok(Grade::Write, "chat_tile_review", json!({ "chat": chat, "epoch": 0, "target": { "type": "uncommittedChanges" } })).await["epoch"].as_u64().unwrap();
        assert!(e1 > 0);
        let evs = a.until(&chat, |e| t(e) == "turnEnded").await;
        let ks = kinds(&evs);
        assert!(!ks.iter().any(|k| k == "userAccepted"), "CLI 가 지은 지시 글은 사람 말이 아니다: {ks:?}");
        let started = evs.iter().find(|e| t(&e["ev"]) == "turnStarted").unwrap();
        let ended = evs.iter().find(|e| t(&e["ev"]) == "turnEnded").unwrap();
        assert_eq!((started["ev"]["turn"].as_str(), ended["ev"]["turn"].as_str()), (Some("rb1"), Some("rb1")));
        let reviews: Vec<&Value> = evs.iter().filter(|e| t(&e["ev"]) == "review").map(|e| &e["ev"]).collect();
        assert_eq!(reviews, [&json!({ "t": "review", "phase": "started", "label": "current changes", "text": null }), &json!({ "t": "review", "phase": "done", "label": "current changes", "text": null })]);
        assert!(ks.iter().position(|k| k == "turnStarted") < ks.iter().position(|k| k == "review"));
        let review = sent().into_iter().find(|v| v["method"] == "review/start").unwrap();
        assert_eq!(review["params"], json!({ "threadId": super::FAKE_THREAD, "target": { "type": "uncommittedChanges" }, "delivery": "inline" }));
        assert!(!sent().iter().any(|v| v["method"] == "turn/start"), "사람 글 없음");
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["tiers"], json!({ "byModel": { "gpt-x": [{ "id": "priority", "name": "Fast", "description": "2x speed" }] }, "thread": "default" }));
        let aynx = crate::instance::mcp_name(crate::instance::DEV);
        assert_eq!(snap["mcpStatus"]["servers"][0]["name"], aynx);
        assert_eq!((&snap["mcpStatus"]["servers"][0]["aynx"], &snap["mcpStatus"]["source"]), (&json!(true), &json!("startup")));
        no_secret(&chat, &evs, &snap);

        // ── 속도 — 첫 턴 몸에 · 목록 밖 거절 · 고르기는 stdin 없음 ──
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "hi", "clientId": "c1" })).await;
        a.until(&chat, |e| t(e) == "turnEnded").await;
        let turn = |n: usize| sent().into_iter().filter(|v| v["method"] == "turn/start").nth(n).unwrap()["params"].clone();
        assert_eq!(turn(0)["serviceTierForTurn"], "priority");
        let before = sent().len();
        assert!(a.err(Grade::Write, "chat_tile_set_tier", json!({ "chat": chat, "epoch": e1, "tier": "turbo" })).await.contains("[bad-tier]"));
        assert_eq!(a.ok(Grade::Write, "chat_tile_set_tier", json!({ "chat": chat, "epoch": e1, "tier": null })).await, true);
        assert_eq!(sent().len(), before, "stdin 없음");
        assert_eq!(a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await["tier"], Value::Null);
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "hi", "clientId": "c2" })).await;
        a.until(&chat, |e| t(e) == "turnEnded").await;
        assert!(turn(1).get("serviceTierForTurn").is_none(), "CLI 기본 = 칸 없음");

        // ── MCP 상태 — 사람의 읽기 · 기다리는 동안 둘째는 거절 · 답 뒤 다시 ──
        assert_eq!(a.ok(Grade::Write, "chat_tile_mcp_status", ep(e1)).await, true);
        assert!(a.err(Grade::Write, "chat_tile_mcp_status", ep(e1)).await.contains("[mcp-status-busy]"));
        let evs = a.until(&chat, |e| t(e) == "mcpStatus" && e["source"] == "list").await;
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(
            snap["mcpStatus"],
            json!({ "source": "list", "stale": false, "servers": [
                { "name": aynx, "state": "connected", "auth": "bearer", "tools": 2, "scope": "config", "aynx": true, "picked": false },
                { "name": "ext-one", "state": "unknown", "auth": "none", "tools": 0, "scope": "config", "aynx": false, "picked": false }] })
        );
        // 창에 내는 사건에도 스냅숏과 같은 표 둘 — 첫 풍선부터 "Aynx" 가 보인다
        assert_eq!(evs.last().unwrap()["ev"]["servers"], snap["mcpStatus"]["servers"], "사건 줄 = 스냅숏 줄(표 포함)");
        no_secret(&chat, &evs, &snap);
        let lists = sent().iter().filter(|v| v["method"] == "mcpServerStatus/list").count();
        assert_eq!(lists, 1, "기다리는 동안의 둘째는 보내지 않았다");
        assert_eq!(a.ok(Grade::Write, "chat_tile_mcp_status", ep(e1)).await, true, "답 뒤에는 다시");
        a.until(&chat, |e| t(e) == "mcpStatus" && e["source"] == "list").await;
        // 설정 읽기 — Codex 는 스레드 값을 이미 알렸다 · 보내지 않는다
        let before = sent().len();
        assert_eq!(a.ok(Grade::Write, "chat_tile_cli_settings", ep(e1)).await, false);
        assert_eq!(sent().len(), before);

        // ── 목표 — 정하기 → CLI 가 사람 글 없이 턴을 연다 · 턴 중 정하기 · 검토는 거절 · [중지] = 끊기 + 멈춤 ──
        let set = json!({ "chat": chat, "epoch": e1, "action": "set", "objective": "OBJ-S7 all tests pass", "tokenBudget": 500000 });
        assert_eq!(a.ok(Grade::Write, "chat_tile_goal", set.clone()).await["epoch"], e1);
        let evs = a.until(&chat, |e| t(e) == "turnStarted").await;
        let g = evs.iter().find(|e| t(&e["ev"]) == "goal").unwrap();
        assert_eq!((g["ev"]["goal"]["status"].as_str(), &g["ev"]["goal"]["auto"], &g["ev"]["goal"]["tokenBudget"]), (Some("active"), &json!(false), &json!(500000)));
        assert!(!kinds(&evs).contains(&"userAccepted".to_string()));
        assert!(a.err(Grade::Write, "chat_tile_goal", set.clone()).await.contains("[turn-running]"));
        assert!(a.err(Grade::Write, "chat_tile_review", json!({ "chat": chat, "epoch": e1, "target": { "type": "uncommittedChanges" } })).await.contains("[turn-running]"));
        let before = sent().len();
        assert_eq!(a.ok(Grade::Write, "chat_tile_interrupt", ep(e1)).await, true);
        let evs = a.until(&chat, |e| t(e) == "goal" && e["goal"]["status"] == "paused").await;
        assert!(kinds(&evs).contains(&"turnEnded".to_string()));
        let after: Vec<Value> = sent().into_iter().skip(before).collect();
        assert_eq!(after.iter().map(|v| v["method"].as_str().unwrap_or("")).collect::<Vec<_>>(), ["turn/interrupt", "thread/goal/set"]);
        assert_eq!(after[1]["params"], json!({ "threadId": super::FAKE_THREAD, "status": "paused", "origin": "user" }));
        // 멈춘 목표 · 쉬는 턴 — [중지] 는 아무것도 보내지 않는다
        let before = sent().len();
        assert_eq!(a.ok(Grade::Write, "chat_tile_interrupt", ep(e1)).await, false);
        assert_eq!(sent().len(), before);
        // 이어 하기 → 다시 사람 글 없는 턴 · [중지]
        a.ok(Grade::Write, "chat_tile_goal", goal(e1, "resume")).await;
        a.until(&chat, |e| t(e) == "turnStarted").await;
        a.ok(Grade::Write, "chat_tile_interrupt", ep(e1)).await;
        a.until(&chat, |e| t(e) == "goal" && e["goal"]["status"] == "paused").await;
        // 프로세스 끝 — 멈춤 · 지우기 · 읽기 · 속도는 띄우지 않는다 · 이어 하기는 같은 대화를 띄운다
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "die", "clientId": "c3" })).await;
        a.until(&chat, |e| t(e) == "exited").await;
        for action in ["pause", "clear"] {
            assert!(a.err(Grade::Write, "chat_tile_goal", goal(e1, action)).await.contains("[not-started]"), "{action}");
        }
        assert_eq!(a.ok(Grade::Write, "chat_tile_mcp_status", ep(e1)).await, false);
        assert_eq!(a.ok(Grade::Write, "chat_tile_set_tier", json!({ "chat": chat, "epoch": e1, "tier": "priority" })).await, false);
        let before = sent().len();
        let e2 = a.ok(Grade::Write, "chat_tile_goal", goal(e1, "resume")).await["epoch"].as_u64().unwrap();
        assert!(e2 > e1, "이어 하기가 띄운 새 세대");
        assert!(super::super::argv_for_test().iter().all(|x| !x.contains("priority")));
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["mcpStatus"]["stale"], true, "새 프로세스는 아직 알리지 않았다");
        a.until(&chat, |e| t(e) == "turnStarted").await;
        let m = methods(before);
        assert!(m.contains(&"thread/resume".to_string()) && m.ends_with(&["thread/goal/set".to_string()]), "{m:?}");
        assert!(!m.contains(&"turn/start".to_string()), "사람 글 없음");
        a.ok(Grade::Write, "chat_tile_interrupt", ep(e2)).await;
        a.until(&chat, |e| t(e) == "goal" && e["goal"]["status"] == "paused").await;
        // 지우기
        a.ok(Grade::Write, "chat_tile_goal", goal(e2, "clear")).await;
        a.until(&chat, |e| t(e) == "goal" && e["goal"].is_null()).await;
        assert_eq!(a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await["goal"], Value::Null);
        let origins = sent().iter().filter(|v| v["params"]["origin"].is_string()).count();
        assert_eq!(origins, sent().iter().filter(|v| v["method"].as_str().is_some_and(|m| m.starts_with("thread/goal/"))).count(), "목표 줄은 모두 사람 op 의 것");
        assert!(!sent().iter().any(|v| v["method"] == "thread/goal/get"));
        no_secret(&chat, &[], &a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await);

        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, true);
        a.until(&chat, |e| t(e) == "exited").await;
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Codex Default — 처음 모델(스레드가 처음 알린 것)을 기억 · 고른 모델이 아직 턴에 안 실렸으면 곧바로 확인 · 실렸으면 다음 턴에 이름으로 싣고
    /// `thread/settings/updated` 를 본 뒤에만 `cliDefault` · 턴 중 `[turn-running]` · 프로세스가 끝나도 기억 · 그 뒤의 Default 는 다음 띄우기의
    /// `thread/resume` 에 이름으로 · 되돌려도 강도는 그대로.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn chat_tile_codex_default_back() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("codexdef");
        let tile = root.join("tile");
        std::fs::create_dir_all(&tile).unwrap();
        let stdin_log = root.join("stdin.txt");
        fake_tile(&root, "codex", vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned())]);
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(710);
        let mut open = open_body(&chat, &tile, json!("main"));
        open["cli"] = json!("codex");
        assert_eq!(a.ok(Grade::Write, "chat_tile_open", open).await["defaultKnown"], false);
        a.ok(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await;
        let model = |e: u64, m: &str| json!({ "chat": chat, "epoch": e, "model": m });
        let send = |e: u64, text: &str, id: &str| json!({ "chat": chat, "epoch": e, "text": text, "clientId": id });
        let turns = || stdin_lines(&stdin_log).into_iter().filter(|v| v["method"] == "turn/start").map(|v| v["params"].clone()).collect::<Vec<_>>();

        let e1 = a.ok(Grade::Write, "chat_tile_send", send(0, "hi", "c1")).await["epoch"].as_u64().unwrap();
        let evs = a.until(&chat, |e| t(e) == "turnEnded").await;
        let told = evs.iter().find(|e| t(&e["ev"]) == "cliDefault").unwrap();
        assert_eq!(told["ev"], json!({ "t": "cliDefault", "model": "gpt-x", "effort": "low", "defaultKnown": true }));
        // 고른 모델이 아직 턴에 실리지 않았다 — CLI 는 그대로 처음 모델이라 곧바로 확인
        assert_eq!(a.ok(Grade::Write, "chat_tile_set_model", model(e1, "gpt-plain")).await, true);
        assert_eq!(a.ok(Grade::Write, "chat_tile_set_model", model(e1, "")).await, true);
        let evs = a.until(&chat, |e| t(e) == "cliDefault").await;
        assert_eq!(evs.last().unwrap()["ev"]["model"], "gpt-x");
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!((&snap["model"], &snap["cliDefault"]["model"]), (&json!(""), &json!("gpt-x")));
        // 실린 뒤 — 다음 턴에 이름으로 · 확인(`thread/settings/updated`) 전에는 모른다
        a.ok(Grade::Write, "chat_tile_set_model", model(e1, "gpt-plain")).await;
        a.ok(Grade::Write, "chat_tile_send", send(e1, "hi", "c2")).await;
        a.until(&chat, |e| t(e) == "turnEnded").await;
        assert_eq!(turns()[1]["model"], "gpt-plain");
        assert_eq!(a.ok(Grade::Write, "chat_tile_set_model", model(e1, "")).await, true);
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!((&snap["model"], &snap["cliDefault"]), (&json!(""), &Value::Null), "확인 전");
        a.ok(Grade::Write, "chat_tile_send", send(e1, "hi", "c3")).await;
        let evs = a.until(&chat, |e| t(e) == "turnEnded").await;
        assert_eq!((&turns()[2]["model"], turns()[2].get("effort")), (&json!("gpt-x"), None), "이름으로 · 강도는 건드리지 않는다");
        let k = kinds(&evs);
        assert!(k.iter().position(|x| x == "cliDefault") < k.iter().position(|x| x == "turnStarted"), "{k:?}");
        assert_eq!(a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await["cliDefault"], json!({ "model": "gpt-x", "effort": "low" }));
        // 턴 중 — 고르기는 받고 Default 는 거절
        a.ok(Grade::Write, "chat_tile_send", send(e1, "hold", "c4")).await;
        a.until(&chat, |e| t(e) == "turnStarted").await;
        a.ok(Grade::Write, "chat_tile_set_model", model(e1, "gpt-plain")).await;
        assert!(a.err(Grade::Write, "chat_tile_set_model", model(e1, "")).await.contains("[turn-running]"));
        a.ok(Grade::Write, "chat_tile_interrupt", json!({ "chat": chat, "epoch": e1 })).await;
        a.until(&chat, |e| t(e) == "turnEnded").await;
        // 프로세스 끝 — 처음 모델은 남는다 · Default 는 값만 비우고 다음 띄우기가 이름으로 싣는다
        a.ok(Grade::Write, "chat_tile_send", send(e1, "die", "c5")).await;
        a.until(&chat, |e| t(e) == "exited").await;
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!((&snap["model"], &snap["defaultKnown"], &snap["cliDefault"]), (&json!("gpt-plain"), &json!(true), &Value::Null));
        assert_eq!(a.ok(Grade::Write, "chat_tile_set_model", model(e1, "")).await, false, "띄우지 않는다");
        assert_eq!(a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await["model"], "");
        let before = stdin_lines(&stdin_log).len();
        let e2 = a.ok(Grade::Write, "chat_tile_send", send(e1, "hi", "c6")).await["epoch"].as_u64().unwrap();
        assert!(e2 > e1);
        a.until(&chat, |e| t(e) == "turnEnded").await;
        let resume = stdin_lines(&stdin_log).into_iter().skip(before).find(|v| v["method"] == "thread/resume").unwrap();
        assert_eq!(resume["params"]["model"], "gpt-x");
        assert_eq!(turns().last().unwrap()["model"], "gpt-x");

        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, true);
        a.until(&chat, |e| t(e) == "exited").await;
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Claude — 사람이 연 MCP 상태 읽기(`mcp_status`) · 답의 `config` 에 든 머리글 · 명령 · 인자 · URL · 오류 글은 사건 · 스냅숏 · 로그에 없다 ·
    /// 모델 메뉴의 설정 읽기(`get_settings`)도 답의 `effective` · `sources` 는 사건 · 스냅숏 · 로그에 없다 ·
    /// 턴의 `system/init` 줄도 받아 둔다 · 검토 · 목표 op 는 `[unsupported]`(`/code-review` · `/goal` 은 글로 간다).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn chat_tile_claude_mcp_status() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("claude7");
        let tile = root.join("tile");
        std::fs::create_dir_all(&tile).unwrap();
        let stdin_log = root.join("stdin.txt");
        fake_tile(&root, "claude", vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned())]);
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(710);
        a.ok(Grade::Write, "chat_tile_open", open_body(&chat, &tile, json!("main"))).await;
        a.ok(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await;
        let e1 = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hello", "clientId": "c1" })).await["epoch"].as_u64().unwrap();
        let evs = a.until(&chat, |e| t(e) == "turnEnded").await;
        let init = evs.iter().find(|e| t(&e["ev"]) == "mcpStatus").unwrap();
        assert_eq!(init["ev"]["source"], "init");
        assert_eq!(a.ok(Grade::Write, "chat_tile_mcp_status", json!({ "chat": chat, "epoch": e1 })).await, true);
        let evs = a.until(&chat, |e| t(e) == "mcpStatus" && e["source"] == "list").await;
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        let aynx = crate::instance::mcp_name(crate::instance::DEV);
        let servers = snap["mcpStatus"]["servers"].as_array().unwrap().clone();
        assert_eq!(servers.len(), 4);
        let me = servers.iter().find(|s| s["name"] == aynx).unwrap();
        assert_eq!((&me["aynx"], &me["state"], &me["scope"]), (&json!(true), &json!("failed"), &json!("app")));
        assert_eq!(servers[0], json!({ "name": "blender", "state": "connected", "auth": null, "tools": 2, "scope": "user", "aynx": false, "picked": false }));
        no_secret(&chat, &evs, &snap);
        let req = stdin_lines(&stdin_log).into_iter().filter(|v| v["request"]["subtype"] == "mcp_status").count();
        assert_eq!(req, 1);
        // 모델 메뉴의 설정 읽기 — 기다리는 동안 둘째는 거절 · 답은 실효 모델 · 강도 낱말만 · 답 뒤에는 다시
        let settings = json!({ "chat": chat, "epoch": e1 });
        assert_eq!(a.ok(Grade::Write, "chat_tile_cli_settings", settings.clone()).await, true);
        assert!(a.err(Grade::Write, "chat_tile_cli_settings", settings.clone()).await.contains("[cli-settings-busy]"));
        let evs = a.until(&chat, |e| t(e) == "cliDefault").await;
        assert_eq!(evs.last().unwrap()["ev"], json!({ "t": "cliDefault", "model": "claude-fable-5-2", "effort": "high", "defaultKnown": true }));
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["cliDefault"], json!({ "model": "claude-fable-5-2", "effort": "high" }));
        no_secret(&chat, &evs, &snap);
        let asked = || stdin_lines(&stdin_log).into_iter().filter(|v| v["request"]["subtype"] == "get_settings").count();
        assert_eq!(asked(), 1, "기다리는 동안의 둘째는 보내지 않았다");
        assert_eq!(a.ok(Grade::Write, "chat_tile_cli_settings", settings.clone()).await, true, "답 뒤에는 다시");
        a.until(&chat, |e| t(e) == "cliDefault").await;
        assert_eq!(asked(), 2);
        for (op, body) in [
            ("chat_tile_review", json!({ "chat": chat, "epoch": e1, "target": { "type": "uncommittedChanges" } })),
            ("chat_tile_goal", json!({ "chat": chat, "epoch": e1, "action": "set", "objective": "x", "tokenBudget": 500000 })),
        ] {
            assert!(a.err(Grade::Write, op, body).await.contains("[unsupported]"), "{op}");
        }
        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, true);
        a.until(&chat, |e| t(e) == "exited").await;
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Claude 작업 — 백그라운드 목록 · 작업 줄의 스냅숏(서버 시각) · 턴 밖 권한 요청에 답하기 · 에이전트가 살아 있는 떼어 둔 항목은 TTL 에 닫지 않음 ·
    /// [중지](`chat_tile_stop_task` — 목록 밖 id 거절 · `task_id` 칸) → 목록에서 빠짐 · CLI 가 연 알림 턴은 표시 줄 · 말풍선 짝 없음 ·
    /// 프로세스가 끝나면 목록을 비움 · 셸만 남은 떼어 둔 항목은 TTL 에 닫힘 · 작업 지시 · 요약 · 출력 파일은 사건 · 스냅숏 · 로그에 없다.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn chat_tile_claude_background_tasks() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("claudebg");
        let tile = root.join("tile");
        std::fs::create_dir_all(&tile).unwrap();
        let stdin_log = root.join("stdin.txt");
        let task_out = root.join("tmp");
        fake_tile(
            &root,
            "claude",
            vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned()), (super::TASK_OUT_ENV.into(), task_out.to_string_lossy().into_owned())],
        );
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(720);
        a.ok(Grade::Write, "chat_tile_open", open_body(&chat, &tile, json!("main"))).await;
        let sub = json!({ "chat": chat, "window": "main" });
        let gen = a.ok(Grade::Write, "chat_tile_subscribe", sub.clone()).await["subGen"].as_u64().unwrap();
        let e1 = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "bg", "clientId": "c1" })).await["epoch"].as_u64().unwrap();
        let mut evs = a.until(&chat, |e| t(e) == "turnEnded").await;
        // 턴 밖 — 백그라운드 에이전트의 권한 요청
        evs.extend(a.until(&chat, |e| t(e) == "permission").await);
        let req = evs.last().unwrap()["ev"]["requestId"].as_str().unwrap().to_string();
        let bg = evs.iter().rev().find(|e| t(&e["ev"]) == "backgroundTasks").unwrap();
        let ids: Vec<&str> = bg["ev"]["tasks"].as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["a00000000000000a1", "b000000s1"]);
        assert!(bg["ev"]["tasks"][0]["startedAt"].as_u64().is_some(), "서버 시각");
        let task = evs.iter().find(|e| t(&e["ev"]) == "task").unwrap();
        assert_eq!((&task["ev"]["task"]["item"], &task["ev"]["task"]["status"]), (&json!("toolu_bgA"), &json!("running")));
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["status"], "ready", "턴은 끝났다");
        assert_eq!(snap["background"].as_array().unwrap().len(), 2);
        assert_eq!(snap["pending"].as_array().unwrap().len(), 1, "턴 끝에도 거두지 않았다");
        let started = snap["tasks"].as_array().unwrap().iter().find(|x| x["id"] == "a00000000000000a1").unwrap()["startedAt"].clone();
        assert_eq!(started, bg["ev"]["tasks"][0]["startedAt"], "같은 작업은 같은 시각");
        // 턴 밖이어도 사람이 답한다
        assert_eq!(a.ok(Grade::Write, "chat_tile_decide", json!({ "chat": chat, "epoch": e1, "requestId": req, "decision": "allow" })).await, true);
        let prog = a.until(&chat, |e| t(e) == "task" && e["task"]["activity"].is_string()).await;
        let p = &prog.last().unwrap()["ev"]["task"];
        assert_eq!((&p["activity"], &p["tools"], &p["startedAt"]), (&json!("Running tests"), &json!(1), &started));
        assert_eq!(p["tokens"], 9);
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        let row = snap["tasks"].as_array().unwrap().iter().find(|x| x["id"] == "a00000000000000a1").unwrap().clone();
        assert_eq!(row["tokens"], 9, "리로드 · 나중에 붙은 창");
        assert_eq!((&row["agentType"], &row["model"], row.get("effort")), (&json!("general-purpose"), &json!("claude-sub-x"), None), "종류 · 늦게 온 모델도 스냅숏에");
        let shell = snap["tasks"].as_array().unwrap().iter().find(|x| x["id"] == "b000000s1").unwrap();
        assert!(shell.get("agentType").is_none() && shell.get("model").is_none(), "값이 없으면 칸을 내지 않는다: {shell}");
        assert_eq!(shell["command"], "npm run dev");
        assert!(row.get("command").is_none(), "에이전트는 명령줄이 없다");
        assert_eq!(snap["background"].as_array().unwrap().iter().find(|x| x["id"] == "b000000s1").unwrap()["command"], "npm run dev");
        evs.extend(prog);
        // 셸 출력 꼬리 — 셸만 · 세대 검사 · 이스케이프 · 진행 줄은 마지막 상태 · 파일이 사라지면 `[no-output]`
        let out = |id: &str| json!({ "chat": chat, "epoch": e1, "taskId": id });
        let tail = a.ok(Grade::Read, "chat_tile_task_output", out("b000000s1")).await;
        assert_eq!(tail, json!({ "text": "SECRET-BG-out 1\n100%\n", "more": false }));
        for bad in ["a00000000000000a1", "nope", "a b", ""] {
            assert!(a.err(Grade::Read, "chat_tile_task_output", out(bad)).await.contains("[no-such-task]"), "{bad}");
        }
        assert!(a.err(Grade::Read, "chat_tile_task_output", json!({ "chat": chat, "epoch": e1 + 99, "taskId": "b000000s1" })).await.contains("[stale-chat]"));
        std::fs::remove_file(task_out.join(super::FAKE_CLAUDE_SID).join("tasks").join("b000000s1.output")).unwrap();
        assert!(a.err(Grade::Read, "chat_tile_task_output", out("b000000s1")).await.contains("[no-output]"));
        let logs = super::super::super::log::CAPTURED.lock().unwrap().clone();
        assert!(!logs.iter().any(|l| l.contains("SECRET-BG-out") || l.contains("b000000s1") || l.contains(super::FAKE_CLAUDE_SID)), "출력 · 작업 id · 경로는 로그에 없다");
        // 떼어 둠 — 에이전트가 살아 있으면 쉬는 항목이어도 TTL 에 닫지 않는다
        super::super::set_detach_ttl_for_test(Some(Duration::from_millis(200)));
        a.ok(Grade::Write, "chat_tile_unsubscribe", json!({ "chat": chat, "window": "main", "subGen": gen })).await;
        tokio::time::sleep(Duration::from_millis(1200)).await;
        assert!(super::listed(&chat), "백그라운드 에이전트는 도는 턴과 같다");
        a.ok(Grade::Write, "chat_tile_subscribe", sub.clone()).await;
        // [중지] — 목록 밖 id · 틀린 꼴은 보내지 않는다
        let stop = |id: &str| json!({ "chat": chat, "epoch": e1, "taskId": id });
        for bad in ["nope", "a b", ""] {
            assert!(a.err(Grade::Write, "chat_tile_stop_task", stop(bad)).await.contains("[no-such-task]"), "{bad}");
        }
        assert!(a.err(Grade::Write, "chat_tile_stop_task", json!({ "chat": chat, "epoch": e1 + 99, "taskId": "a00000000000000a1" })).await.contains("[stale-chat]"));
        assert_eq!(a.ok(Grade::Write, "chat_tile_stop_task", stop("a00000000000000a1")).await, true);
        let stopped = a.until(&chat, |e| t(e) == "turnEnded").await;
        let k = kinds(&stopped);
        let i = k.iter().position(|x| x == "turnStarted").unwrap();
        assert_eq!(k[i + 1], "taskTurn", "{k:?}");
        assert!(!k.contains(&"userAccepted".to_string()), "알림 턴은 말풍선과 짝짓지 않는다");
        let turn = stopped.iter().find(|e| t(&e["ev"]) == "taskTurn").unwrap();
        assert_eq!(turn["ev"]["tasks"], json!([{ "kind": "agent", "status": "stopped", "description": "Run checks" }]));
        let left = stopped.iter().rev().find(|e| t(&e["ev"]) == "backgroundTasks").unwrap();
        assert_eq!(left["ev"]["tasks"].as_array().unwrap().len(), 1);
        evs.extend(stopped);
        let lines = stdin_lines(&stdin_log);
        let sent: Vec<&Value> = lines.iter().filter(|v| v["request"]["subtype"] == "stop_task").collect();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0]["request"], json!({ "subtype": "stop_task", "task_id": "a00000000000000a1" }));
        assert!(a.err(Grade::Write, "chat_tile_stop_task", stop("a00000000000000a1")).await.contains("[no-such-task]"), "목록에서 빠졌다");
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        no_secret(&chat, &evs, &snap);
        for x in evs.iter().chain([&snap]) {
            let s = x.to_string();
            assert!(!s.contains("SECRET-BG") && !s.contains("output_file") && !s.contains("outputFile"), "{s}");
        }
        // 프로세스가 끝나면 목록 · 도는 작업을 비운다
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "die", "clientId": "c2" })).await;
        a.until(&chat, |e| t(e) == "exited").await;
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["background"], json!([]));
        assert!(snap["tasks"].as_array().unwrap().iter().all(|x| x["status"] != "running"), "{snap}");
        // 셸만 남은 떼어 둔 항목은 쉬는 항목이다 — TTL 에 닫힌다
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": snap["epoch"], "text": "bgsh", "clientId": "c3" })).await;
        a.until(&chat, |e| t(e) == "turnEnded").await;
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["background"][0]["kind"], "shell");
        let gen = a.ok(Grade::Write, "chat_tile_subscribe", sub.clone()).await["subGen"].as_u64().unwrap();
        a.ok(Grade::Write, "chat_tile_unsubscribe", json!({ "chat": chat, "window": "main", "subGen": gen })).await;
        let closed = a.until(&chat, |e| t(e) == "exited").await;
        assert_eq!(closed.last().unwrap()["ev"]["reason"], "closed");
        assert!(!super::listed(&chat));
        super::super::set_detach_ttl_for_test(None);
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 메신저 다리의 넣기(`bridge_send`) — 새 대화 · 꺼짐 · `/` · 옛 세대 · 백그라운드 에이전트 · 대기 카드는 거절하고 띄우지 않는다 · 받은 글은
    /// 창의 보내기와 같은 사람 말풍선(`userAccepted` — 다리 표지 `mb-` · 글 그대로 · 첨부 없음) · stdin 의 사람 글은 보낸 그대로.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn chat_tile_bridge_send_with_fake_cli() {
        use crate::server::messenger_bridge::logic::Refusal;
        let _g = SESSION_STATE.lock().await;
        let root = scratch("bridge-send");
        let tile = root.join("tile");
        std::fs::create_dir_all(&tile).unwrap();
        let stdin_log = root.join("stdin.txt");
        fake_tile(&root, "claude", vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned())]);
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(730);
        a.ok(Grade::Write, "chat_tile_open", open_body(&chat, &tile, json!("main"))).await;
        a.ok(Grade::Write, "chat_tile_subscribe", json!({ "chat": chat, "window": "main" })).await;
        let send = |epoch: u64, text: &str, on: bool| {
            let (c, t) = (chat.clone(), text.to_string());
            tokio::task::spawn_blocking(move || super::super::bridge_send(&c, epoch, &t, on))
        };
        // 새 대화의 첫 말은 PC 에서 — 띄우지 않는다
        assert_eq!(send(0, "hi", true).await.unwrap(), Err(Refusal::NotReady));
        assert!(super::super::assistant_send(&chat, "hi").is_err());
        assert!(!root.join(".run").exists(), "거절은 띄우지 않는다");
        let e1 = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hello", "clientId": "c1" })).await["epoch"].as_u64().unwrap();
        a.until(&chat, |e| t(e) == "turnEnded").await;
        let view = super::super::bridge_targets().into_iter().find(|v| v.id == chat).unwrap();
        assert_eq!((view.epoch, view.status, view.pending, view.conversation.is_some()), (e1, super::super::Status::Ready, 0, true));
        assert_eq!(send(e1, "/compact", true).await.unwrap(), Err(Refusal::Slash));
        assert_eq!(send(e1, "  /goal x", true).await.unwrap(), Err(Refusal::Slash));
        assert_eq!(send(e1, "from phone", false).await.unwrap(), Err(Refusal::Off));
        assert_eq!(send(e1 + 99, "from phone", true).await.unwrap(), Err(Refusal::NotSent), "옛 세대");
        assert_eq!(super::super::bridge_send("ct-00000000-1111-4222-8333-000000000999", e1, "x", true), Err(Refusal::NoTile));

        // 받은 글 = 창의 보내기와 같은 사람 말풍선
        assert_eq!(send(e1, "from phone", true).await.unwrap(), Ok(()));
        let evs = a.until(&chat, |e| t(e) == "turnEnded").await;
        let acc = evs.iter().find(|e| t(&e["ev"]) == "userAccepted").expect("말풍선");
        assert!(acc["ev"]["clientId"].as_str().unwrap().starts_with("mb-"), "{acc}");
        assert_eq!(acc["ev"]["text"], "from phone");
        assert!(acc["ev"].get("files").is_none(), "첨부 없음");
        assert_eq!(evs.last().unwrap()["epoch"], e1, "같은 세대");

        // 백그라운드 에이전트 · 턴 밖 권한 카드가 남은 항목은 거절
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "bg", "clientId": "c2" })).await;
        a.until(&chat, |e| t(e) == "turnEnded").await;
        // 턴 밖 카드가 곧 뒤따른다 — 카드가 먼저 서 있으면 그 까닭
        let r = send(e1, "more", true).await.unwrap();
        assert!(matches!(r, Err(Refusal::Running | Refusal::Asking)), "에이전트가 산 동안: {r:?}");
        let perm = a.until(&chat, |e| t(e) == "permission").await;
        let req = perm.last().unwrap()["ev"]["requestId"].as_str().unwrap().to_string();
        assert_eq!(send(e1, "more", true).await.unwrap(), Err(Refusal::Asking), "카드가 먼저");
        assert!(super::super::assistant_send(&chat, "blocked").is_err());
        assert_eq!(super::super::assistant_summary(&chat).unwrap().status, "permission");

        // 다리의 카드 답 — 도구 권한 카드에 [허용] → 사람 결정(`by: human`) · 둘째 누름은 "이미" · 옛 세대는 거절
        let resolve = |epoch: u64, rid: &str, allow: bool| {
            let (c, r) = (chat.clone(), rid.to_string());
            tokio::task::spawn_blocking(move || super::super::bridge_resolve(&c, epoch, &r, allow))
        };
        let cards = super::super::bridge_cards(&chat);
        assert_eq!(cards.iter().map(|c| c.request_id.as_str()).collect::<Vec<_>>(), [req.as_str()]);
        assert_eq!((cards[0].tool.as_str(), cards[0].epoch), ("Bash", e1));
        assert_eq!(resolve(e1 + 99, &req, true).await.unwrap(), Err(()), "옛 세대");
        assert_eq!(resolve(e1, &req, true).await.unwrap(), Ok(true));
        assert_eq!(resolve(e1, &req, false).await.unwrap(), Ok(false), "먼저 온 결정이 이긴다");
        assert!(a.err(Grade::Write, "chat_tile_decide", json!({ "chat": chat, "epoch": e1, "requestId": req, "decision": "deny" })).await.contains("[unknown-request]"), "창의 늦은 결정");
        let evs = a.until(&chat, |e| t(e) == "permissionResolved").await;
        let done = &evs.last().unwrap()["ev"];
        assert_eq!((done["decision"].as_str(), done["by"].as_str()), (Some("allow"), Some("human")));
        // CLI 가 받아 이어 간다(하위 에이전트의 진행)
        a.until(&chat, |e| t(e) == "task" && e["task"]["activity"].is_string()).await;
        let answers: Vec<Value> = stdin_lines(&stdin_log).into_iter().filter(|v| v["type"] == "control_response").collect();
        let allow = answers.iter().find(|v| v["response"]["request_id"] == "p-bg").expect("결정 줄");
        assert_eq!(allow["response"]["response"]["behavior"], "allow");
        assert_eq!(answers.iter().filter(|v| v["response"]["request_id"] == "p-bg").count(), 1, "결정 줄은 한 번");
        assert!(allow["response"]["response"].get("updatedPermissions").is_none(), "세션 허용 없음: {allow}");

        // [거절] — 같은 꼴(사람이 창에서 같은 턴을 다시 연다)
        a.ok(Grade::Write, "chat_tile_stop_task", json!({ "chat": chat, "epoch": e1, "taskId": "a00000000000000a1" })).await;
        a.until(&chat, |e| t(e) == "turnEnded").await;
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "bg", "clientId": "c3" })).await;
        let perm = a.until(&chat, |e| t(e) == "permission").await;
        let req2 = perm.last().unwrap()["ev"]["requestId"].as_str().unwrap().to_string();
        assert_eq!(resolve(e1, &req2, false).await.unwrap(), Ok(true));
        let evs = a.until(&chat, |e| t(e) == "permissionResolved").await;
        let done = &evs.last().unwrap()["ev"];
        assert_eq!((done["decision"].as_str(), done["by"].as_str()), (Some("deny"), Some("human")));
        let said: Vec<String> = stdin_lines(&stdin_log)
            .into_iter()
            .filter(|v| v["type"] == "user")
            .map(|v| v["message"]["content"].as_str().unwrap_or("").to_string())
            .collect();
        assert_eq!(said, ["hello", "from phone", "bg", "bg"], "거절한 글은 CLI 에 닿지 않는다");

        assert_eq!(a.ok(Grade::Write, "chat_tile_close", json!({ "chat": chat })).await, true);
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Codex 작업 — 하위 스레드 줄은 본 대화 · 맥락 칩에 섞이지 않음 · 백그라운드 목록(에이전트 · 터미널) 스냅숏 · 턴 밖 하위 승인에 답하기 · 에이전트가 살아 있는
    /// 떼어 둔 항목은 TTL 에 닫지 않음 · [중지] 에이전트 = 하위 `turn/interrupt` + 그 스레드 터미널 `terminate` · 셸 = `terminate` · 목록 밖 id 거절 ·
    /// 프로세스가 끝나면 목록을 비움 · 하위 메시지 글 · 출력 델타는 사건 · 스냅숏 · 로그에 없다.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn chat_tile_codex_background_tasks() {
        let _g = SESSION_STATE.lock().await;
        let root = scratch("codexbg");
        let tile = root.join("tile");
        std::fs::create_dir_all(&tile).unwrap();
        let stdin_log = root.join("stdin.txt");
        fake_tile(&root, "codex", vec![(STDIN_LOG_ENV.into(), stdin_log.to_string_lossy().into_owned())]);
        let pipe = test_pipe();
        let own = os::own_image().unwrap();
        let server = tokio::spawn(serve::run(config(&pipe, None, vec![own], Duration::from_secs(600))));
        let mut a = Client::connect(&pipe).await;
        super::super::close_all();
        let chat = new_id(730);
        let mut open = open_body(&chat, &tile, json!("main"));
        open["cli"] = json!("codex");
        a.ok(Grade::Write, "chat_tile_open", open).await;
        let sub = json!({ "chat": chat, "window": "main" });
        let gen = a.ok(Grade::Write, "chat_tile_subscribe", sub.clone()).await["subGen"].as_u64().unwrap();
        let e1 = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "bg", "clientId": "c1" })).await["epoch"].as_u64().unwrap();
        let mut evs = a.until(&chat, |e| t(e) == "permission").await;
        let k = kinds(&evs);
        assert_eq!(k.iter().filter(|x| *x == "turnStarted").count(), 1, "하위 턴은 본 턴이 아니다: {k:?}");
        assert_eq!(k.iter().filter(|x| *x == "turnEnded").count(), 1);
        assert!(!k.contains(&"contextUsage".to_string()), "하위 사용량은 맥락 칩에 닿지 않는다");
        assert!(k.iter().position(|x| x == "backgroundTasks").unwrap() < k.iter().position(|x| x == "turnEnded").unwrap());
        let tools: Vec<(&str, &str)> = evs.iter().filter(|e| t(&e["ev"]) == "toolStarted").map(|e| (e["ev"]["name"].as_str().unwrap(), e["ev"]["summary"].as_str().unwrap())).collect();
        assert_eq!(tools, [("Agent", "checks"), ("command", "npm run dev")]);
        let req = evs.last().unwrap()["ev"]["requestId"].as_str().unwrap().to_string();
        assert_eq!(req, "900");
        let bg = evs.iter().rev().find(|e| t(&e["ev"]) == "backgroundTasks").unwrap();
        let rows: Vec<(&str, &str)> = bg["ev"]["tasks"].as_array().unwrap().iter().map(|x| (x["id"].as_str().unwrap(), x["kind"].as_str().unwrap())).collect();
        assert_eq!(rows, [(super::FAKE_SUB, "agent"), ("exec-fake-main", "shell")]);
        assert!(bg["ev"]["tasks"][0]["startedAt"].as_u64().is_some(), "서버 시각");
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["status"], "ready", "턴은 끝났다");
        assert_eq!(snap["background"].as_array().unwrap().len(), 2);
        assert_eq!(snap["pending"].as_array().unwrap().len(), 1, "턴 끝에도 거두지 않았다");
        let shell = snap["tasks"].as_array().unwrap().iter().find(|x| x["id"] == "exec-fake-main").unwrap().clone();
        assert_eq!((&shell["item"], &shell["kind"], &shell["description"]), (&json!("exec-fake-main"), &json!("shell"), &json!("npm run dev")));
        let agent = snap["tasks"].as_array().unwrap().iter().find(|x| x["id"] == super::FAKE_SUB).unwrap().clone();
        assert_eq!((&agent["agentType"], &agent["model"], &agent["effort"]), (&json!("checks"), &json!("gpt-x"), &json!("high")), "{agent}");
        // 턴 밖이어도 사람이 답한다 — 같은 id 로
        assert_eq!(a.ok(Grade::Write, "chat_tile_decide", json!({ "chat": chat, "epoch": e1, "requestId": req, "decision": "allow" })).await, true);
        let prog = a.until(&chat, |e| t(e) == "task" && e["task"]["activity"] == "cargo test").await;
        assert_eq!(prog.last().unwrap()["ev"]["task"]["tools"], 1);
        evs.extend(prog);
        let answered: Vec<Value> = stdin_lines(&stdin_log).into_iter().filter(|v| v["id"] == 900).collect();
        assert_eq!(answered, [json!({ "jsonrpc": "2.0", "id": 900, "result": { "decision": "accept" } })]);
        // 떼어 둠 — 에이전트가 살아 있으면 쉬는 항목이어도 TTL 에 닫지 않는다
        super::super::set_detach_ttl_for_test(Some(Duration::from_millis(200)));
        a.ok(Grade::Write, "chat_tile_unsubscribe", json!({ "chat": chat, "window": "main", "subGen": gen })).await;
        tokio::time::sleep(Duration::from_millis(1200)).await;
        assert!(super::listed(&chat), "백그라운드 에이전트는 도는 턴과 같다");
        a.ok(Grade::Write, "chat_tile_subscribe", sub.clone()).await;
        super::super::set_detach_ttl_for_test(None);
        // [중지] — 목록 밖 id · 틀린 꼴 · 옛 세대는 보내지 않는다
        let stop = |id: &str| json!({ "chat": chat, "epoch": e1, "taskId": id });
        for bad in ["exec-fake-sub", "nope", "a b", ""] {
            assert!(a.err(Grade::Write, "chat_tile_stop_task", stop(bad)).await.contains("[no-such-task]"), "{bad}");
        }
        assert!(a.err(Grade::Write, "chat_tile_stop_task", json!({ "chat": chat, "epoch": e1 + 99, "taskId": super::FAKE_SUB })).await.contains("[stale-chat]"));
        let before = stdin_lines(&stdin_log).len();
        assert_eq!(a.ok(Grade::Write, "chat_tile_stop_task", stop(super::FAKE_SUB)).await, true);
        let stopped = a.until(&chat, |e| t(e) == "backgroundTasks").await;
        let agent = stopped.iter().rev().find(|e| t(&e["ev"]) == "task" && e["ev"]["task"]["id"] == super::FAKE_SUB).unwrap();
        assert_eq!(agent["ev"]["task"]["status"], "stopped");
        let left: Vec<&str> = stopped.last().unwrap()["ev"]["tasks"].as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap()).collect();
        assert_eq!(left, ["exec-fake-main"]);
        assert!(!kinds(&stopped).contains(&"turnStarted".to_string()), "Codex 는 스스로 턴을 열지 않는다");
        evs.extend(stopped);
        let sent: Vec<Value> = stdin_lines(&stdin_log).into_iter().skip(before).collect();
        assert_eq!(sent.iter().map(|v| (v["method"].as_str().unwrap_or(""), v["params"].clone())).collect::<Vec<_>>(), [
            ("turn/interrupt", json!({ "threadId": super::FAKE_SUB, "turnId": super::FAKE_SUB_TURN })),
            ("thread/backgroundTerminals/terminate", json!({ "threadId": super::FAKE_SUB, "processId": "502" })),
        ]);
        // 셸 멈추기 — 본 스레드의 터미널
        let before = stdin_lines(&stdin_log).len();
        assert_eq!(a.ok(Grade::Write, "chat_tile_stop_task", stop("exec-fake-main")).await, true);
        let gone = a.until(&chat, |e| t(e) == "backgroundTasks").await;
        assert_eq!(gone.last().unwrap()["ev"]["tasks"], json!([]));
        assert!(gone.iter().any(|e| t(&e["ev"]) == "task" && e["ev"]["task"]["status"] == "stopped"));
        evs.extend(gone);
        let sent: Vec<Value> = stdin_lines(&stdin_log).into_iter().skip(before).collect();
        assert_eq!(sent.iter().map(|v| (v["method"].as_str().unwrap_or(""), v["params"].clone())).collect::<Vec<_>>(), [
            ("thread/backgroundTerminals/terminate", json!({ "threadId": super::FAKE_THREAD, "processId": "501" })),
        ]);
        assert!(a.err(Grade::Write, "chat_tile_stop_task", stop("exec-fake-main")).await.contains("[no-such-task]"), "목록에서 빠졌다");
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["background"], json!([]));
        no_secret(&chat, &evs, &snap);
        // 프로세스가 끝나면 목록 · 도는 작업을 비운다
        let e2 = a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e1, "text": "bg", "clientId": "c2" })).await["epoch"].as_u64().unwrap();
        a.until(&chat, |e| t(e) == "permission").await;
        assert_eq!(a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await["background"].as_array().unwrap().len(), 2);
        a.ok(Grade::Write, "chat_tile_send", json!({ "chat": chat, "epoch": e2, "text": "die", "clientId": "c3" })).await;
        a.until(&chat, |e| t(e) == "exited").await;
        let snap = a.ok(Grade::Read, "chat_tile_attach", json!({ "chat": chat })).await;
        assert_eq!(snap["background"], json!([]));
        assert!(snap["tasks"].as_array().unwrap().iter().all(|x| x["status"] != "running"), "{snap}");
        assert_eq!(a.ok(Grade::Write, "shutdown", json!({})).await["stopping"], true);
        let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
        super::super::set_fake_for_test(None);
        super::super::set_enabled_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }
}
use crate::side_chat::{Cli, Ev};

// ---------------------------------------------------------------------------
// 권한 모드 · 결정 넷
// ---------------------------------------------------------------------------

fn open_cli(chat: &str, cli: &str, cwd: &Path, perm: Value) -> Result<Value, super::super::ipc::WireError> {
    handle(
        "chat_tile_open",
        json!({ "chat": chat, "cli": cli, "model": "", "mode": { "kind": "fresh", "cwd": slash(cwd) }, "window": "main", "permMode": perm }),
        0,
    )
}

fn set_mode(chat: &str, epoch: u64, mode: &str) -> Result<Value, super::super::ipc::WireError> {
    handle("chat_tile_set_perm_mode", json!({ "chat": chat, "epoch": epoch, "mode": mode }), 0)
}

fn attach(chat: &str) -> Value {
    handle("chat_tile_attach", json!({ "chat": chat }), 0).unwrap()
}

/// 프로세스가 없으면 표에만(`false`) · 다음 띄우기의 인자에 그 값 · 고를 수 없는 값(bypass · 묻지 않기 · Claude 에 Codex 낱말 ·
/// Codex 에 계획 · CLI 정책 글자)은 `[bad-mode]`(Claude auto 는 `chat_tile_claude_auto_before_launch`) ·
/// 열기의 틀린 `permMode` 는 버리고 열린다(Claude auto 는 받는다) · `null` 은 서버가 쥔 값을 지우지 않는다.
#[test]
fn chat_tile_set_perm_mode_rules() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("permmode");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let a = new_id(200);
    let snap = open_cli(&a, "claude", &cwd, Value::Null).unwrap();
    assert_eq!((&snap["permMode"], &snap["cliMode"]), (&Value::Null, &Value::Null), "고른 적 없음 · 띄운 적 없음");
    assert_eq!(set_mode(&a, 0, "acceptEdits").unwrap(), json!(false), "표에만 적었다");
    assert_eq!(attach(&a)["permMode"], "acceptEdits");
    for bad in ["bypassPermissions", "dontAsk", "readOnly", "fullAccess", "a b", ""] {
        assert!(reason(set_mode(&a, 0, bad)).contains("[bad-mode]"), "{bad}");
    }
    assert_eq!(attach(&a)["permMode"], "acceptEdits", "거절은 값을 바꾸지 않는다");
    assert!(reason(set_mode(&a, 7, "plan")).contains("[stale-chat]"));
    assert!(reason(set_mode("pc-0001", 0, "plan")).contains("[wrong-chat-kind]"));
    assert!(reason(set_mode(&new_id(299), 0, "plan")).contains("[session-gone]"));
    // 다음 띄우기 — 가짜 CLI 가 없어 띄우기는 실패하지만 실행 인자는 그 전에 적힌다
    let _ = handle("chat_tile_send", json!({ "chat": a, "epoch": 0, "text": "hi", "clientId": "c1" }), 0);
    let argv = super::argv_for_test();
    let at = argv.iter().position(|x| x == "--permission-mode").unwrap_or_else(|| panic!("{argv:?}"));
    assert_eq!(argv[at + 1], "acceptEdits");
    // 열기 — 다시 세우는 명세의 값 · 틀린 값은 버린다 · null 은 지우지 않는다
    assert_eq!(open_cli(&a, "claude", &cwd, Value::Null).unwrap()["permMode"], "acceptEdits");
    assert_eq!(open_cli(&a, "claude", &cwd, json!("plan")).unwrap()["permMode"], "plan");
    assert_eq!(open_cli(&a, "claude", &cwd, json!("bypassPermissions")).unwrap()["permMode"], "plan");
    let b = new_id(201);
    for bad in ["bypassPermissions", "dontAsk", "readOnly", "custom", "x y"] {
        assert_eq!(open_cli(&b, "claude", &cwd, json!(bad)).unwrap()["permMode"], Value::Null, "{bad}");
    }
    // 새 타일이 물려받은 Claude auto — 띄우기 전에도 받는다(쓸 수 있는지는 CLI 가 알린다)
    assert_eq!(open_cli(&b, "claude", &cwd, json!("auto")).unwrap()["permMode"], "auto");
    assert_eq!(open_cli(&b, "claude", &cwd, json!("dontAsk")).unwrap()["permMode"], "auto", "금지 낱말은 덮지 않는다");
    assert!(open_cli(&b, "claude", &cwd, json!(3)).is_err(), "몸 꼴은 그대로 본다");
    // Codex — 칩 넷(CLI 가 알리기 전에는 받아 둔다) · 계획은 권한 모드가 아니다 · CLI 정책 글자는 받지 않는다
    let c = new_id(202);
    open_cli(&c, "codex", &cwd, json!("auto")).unwrap();
    assert_eq!(attach(&c)["permMode"], "auto");
    for bad in ["plan", "dangerFullAccess", "danger-full-access", "never", "untrusted", "custom", "acceptEdits", "default", "workspaceWrite"] {
        assert!(reason(set_mode(&c, 0, bad)).contains("[bad-mode]"), "{bad}");
    }
    for ok in ["readOnly", "autoReview", "fullAccess", "auto"] {
        assert_eq!(set_mode(&c, 0, ok).unwrap(), json!(false), "{ok}");
        assert_eq!(attach(&c)["permMode"], ok);
    }
    assert_eq!(attach(&c)["collabMode"], Value::Null, "권한 모드는 협업 모드를 건드리지 않는다");
    assert_eq!(open_cli(&new_id(203), "codex", &cwd, json!("acceptEdits")).unwrap()["permMode"], Value::Null);
    for id in [&a, &b, &c, &new_id(203)] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 마지막 고르기 — 사람 op 셋의 성공만 적는다(Claude 계획 · Codex 협업 모드 · 실패는 안 적음) · Default 도 기억 · 모델 · 강도는 한 쌍 · CLI 별 · 읽기 op ·
/// CLI 가 옮긴 모드(`shape`)는 안 적음 · 파일은 그 데이터 루트의 `last.json` 한 장.
#[test]
fn chat_tile_last_round_trip() {
    use super::super::chat_proc::Host;
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("last");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let last = || handle("chat_tile_last", json!({}), 0).unwrap();
    assert_eq!(last(), json!({}), "고른 적 없음");
    let a = new_id(260);
    open_cli(&a, "claude", &cwd, Value::Null).unwrap();
    set_mode(&a, 0, "acceptEdits").unwrap();
    assert_eq!(last(), json!({ "claude": { "model": "", "effort": "", "permMode": "acceptEdits" } }));
    set_mode(&a, 0, "plan").unwrap();
    assert!(reason(set_mode(&a, 0, "bypassPermissions")).contains("[bad-mode]"));
    assert_eq!(last()["claude"]["permMode"], "acceptEdits", "계획 모드 · 거절은 적지 않는다");
    let model = |m: &str| handle("chat_tile_set_model", json!({ "chat": a, "epoch": 0, "model": m }), 0);
    let effort = |e: Value| handle("chat_tile_set_effort", json!({ "chat": a, "epoch": 0, "effort": e }), 0);
    model("opus").unwrap();
    assert_eq!(last()["claude"], json!({ "model": "opus", "effort": "", "permMode": "acceptEdits" }));
    effort(json!("high")).unwrap();
    assert_eq!(last()["claude"], json!({ "model": "opus", "effort": "high", "permMode": "acceptEdits" }));
    model("").unwrap();
    assert_eq!(last()["claude"], json!({ "model": "", "effort": "high", "permMode": "acceptEdits" }), "Default 도 기억");
    assert!(model("a b").is_err());
    assert!(effort(json!("a b")).is_err());
    assert!(reason(set_mode(&a, 7, "default")).contains("[stale-chat]"));
    assert_eq!(last()["claude"], json!({ "model": "", "effort": "high", "permMode": "acceptEdits" }), "실패는 적지 않는다");
    // CLI 가 옮긴 모드는 사람의 고르기가 아니다
    let chat = super::find(&a).unwrap();
    {
        let mut st = super::lock(&chat.st);
        let mut ev = Ev::CliMode { mode: "default".into(), choices: vec!["default".into(), "acceptEdits".into(), "plan".into()], chosen: None };
        chat.shape(&mut st, &mut ev);
        assert_eq!(st.perm_mode.as_deref(), Some("default"));
    }
    assert_eq!(last()["claude"]["permMode"], "acceptEdits");
    // CLI 별 · 파일 한 장
    let c = new_id(261);
    open_cli(&c, "codex", &cwd, Value::Null).unwrap();
    set_mode(&c, 0, "readOnly").unwrap();
    assert_eq!(last()["codex"], json!({ "model": "", "effort": "", "permMode": "readOnly" }));
    // Codex 칩 넷은 다 기억한다(전체 접근도 — 새 타일이 그 값으로 선다) · 협업 모드(계획)는 기억이 아니다
    set_mode(&c, 0, "autoReview").unwrap();
    assert_eq!(last()["codex"]["permMode"], "autoReview");
    set_mode(&c, 0, "fullAccess").unwrap();
    assert_eq!(last()["codex"]["permMode"], "fullAccess");
    handle("chat_tile_set_collab_mode", json!({ "chat": c, "epoch": 0, "mode": "plan" }), 0).unwrap();
    assert_eq!(attach(&c)["collabMode"], "plan");
    assert_eq!(last()["codex"], json!({ "model": "", "effort": "", "permMode": "fullAccess" }), "협업 모드는 적지 않는다");
    assert_eq!(last()["claude"]["effort"], "high");
    let file: Value = serde_json::from_str(&std::fs::read_to_string(root.join("last.json")).unwrap()).unwrap();
    assert_eq!(file, last());
    for id in [&a, &c] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 읽을 때도 버린다 — 계획 모드 · 칩 밖 모드 · CLI 에 없는 모드 · 틀린 낱말 · 모르는 CLI · 깨진 글.
#[test]
fn chat_tile_last_parse_drops_bad_rows() {
    let p = super::last::parse_for_test;
    assert_eq!(
        p(r#"{"claude":{"model":"opus","effort":"high","permMode":"auto"},"codex":{"model":"","effort":"","permMode":"auto"},"gemini":{"model":"g"}}"#),
        json!({ "claude": { "model": "opus", "effort": "high", "permMode": "auto" }, "codex": { "model": "", "effort": "", "permMode": "auto" } })
    );
    for bad in ["plan", "bypassPermissions", "dontAsk", "custom", "fullAccess", "readOnly"] {
        assert_eq!(p(&json!({ "claude": { "model": "", "effort": "", "permMode": bad } }).to_string()), json!({ "claude": { "model": "", "effort": "" } }), "{bad}");
    }
    for bad in ["plan", "default", "acceptEdits", "dangerFullAccess", "custom"] {
        assert_eq!(p(&json!({ "codex": { "permMode": bad } }).to_string()), json!({ "codex": { "model": "", "effort": "" } }), "{bad}");
    }
    for ok in ["readOnly", "auto", "autoReview", "fullAccess"] {
        assert_eq!(p(&json!({ "codex": { "permMode": ok } }).to_string()), json!({ "codex": { "model": "", "effort": "", "permMode": ok } }), "{ok}");
    }
    assert_eq!(p(r#"{"claude":{"model":"a b","effort":""},"codex":{"model":"x","effort":"a;b"}}"#), json!({}));
    for bad in ["", "{", "[]", "3", r#"{"claude":"opus"}"#] {
        assert_eq!(p(bad), json!({}), "{bad}");
    }
}

/// `compactAt` — 범위 안 정수만 · agy 줄에는 없다 · 다른 칸과 함께 돈다.
#[test]
fn chat_tile_last_compact_at_round_trip() {
    let p = super::last::parse_for_test;
    assert_eq!(
        p(r#"{"claude":{"model":"opus","effort":"","compactAt":55},"codex":{"model":"","effort":"","permMode":"auto","compactAt":95},"agy":{"model":"","effort":"","compactAt":50}}"#),
        json!({
            "claude": { "model": "opus", "effort": "", "compactAt": 55 },
            "codex": { "model": "", "effort": "", "permMode": "auto", "compactAt": 95 },
            "agy": { "model": "", "effort": "" },
        })
    );
    for bad in [json!(4), json!(96), json!(300), json!(-5), json!(55.5), json!("55"), Value::Null] {
        assert_eq!(p(&json!({ "claude": { "model": "", "effort": "", "compactAt": bad } }).to_string()), json!({ "claude": { "model": "", "effort": "" } }), "{bad}");
    }
    assert_eq!(p(r#"{"claude":{"model":"","effort":"","compactAt":5}}"#)["claude"]["compactAt"], 5);
}

/// 순수 — Claude 는 %, Codex 는 아는 창의 그 % 토큰 수(창을 모르면 맞추지 않는다) · Default 와 agy 는 값 없음.
#[test]
fn chat_tile_compact_target_units() {
    use crate::side_chat::Cli;
    let t = super::compact_target;
    assert_eq!(t(Cli::Claude, Some(55), None), Some(Some(55)));
    assert_eq!(t(Cli::Codex, Some(50), Some(258_400)), Some(Some(129_200)));
    assert_eq!(t(Cli::Codex, Some(50), None), None, "창을 모른다");
    for cli in [Cli::Claude, Cli::Codex, Cli::Agy] {
        assert_eq!(t(cli, None, Some(1)), Some(None));
    }
    assert_eq!(t(Cli::Agy, Some(50), Some(1)), Some(None));
}

fn compact_at_op(chat: &str, epoch: u64, pct: Value) -> Result<Value, super::super::ipc::WireError> {
    handle("chat_tile_set_compact_at", json!({ "chat": chat, "epoch": epoch, "pct": pct }), 0)
}

/// 자동 압축 기준 — 범위 밖 `[bad-compact-at]`(표 앞) · 프로세스가 없으면 적기만(`false`) · CLI 별 한 값(`last`) · 다음 띄우기의 인자:
/// Claude `--settings {"env":…}` · Codex 는 그 모델의 창을 알 때만 `-c model_auto_compact_token_limit` · Default 면 둘 다 없다.
#[test]
fn chat_tile_compact_at_rules() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("compactat");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let last = || handle("chat_tile_last", json!({}), 0).unwrap();
    let a = new_id(7000);
    open_cli(&a, "claude", &cwd, Value::Null).unwrap();
    for bad in [json!(4), json!(96), json!(300), json!(-1)] {
        let r = compact_at_op(&new_id(7099), 0, bad.clone());
        assert!(r.is_err(), "{bad}");
        if bad != json!(-1) {
            assert!(reason(r).contains("[bad-compact-at]"), "{bad} — 없는 항목보다 먼저");
        }
    }
    assert!(reason(compact_at_op(&a, 7, json!(50))).contains("[stale-chat]"));
    assert_eq!(last().get("claude"), None, "거절은 적지 않는다");
    assert_eq!(compact_at_op(&a, 0, json!(55)).unwrap(), json!(false), "프로세스가 없다 — 적기만");
    assert_eq!(last()["claude"]["compactAt"], 55);
    let send = |id: &str| {
        let _ = handle("chat_tile_send", json!({ "chat": id, "epoch": 0, "text": "hi", "clientId": "c1" }), 0);
        super::argv_for_test()
    };
    let argv = send(&a);
    let at = argv.iter().position(|x| x == "--settings").unwrap_or_else(|| panic!("{argv:?}"));
    let v: Value = serde_json::from_str(&argv[at + 1]).unwrap();
    assert_eq!(v, json!({ "env": { "CLAUDE_CODE_AUTO_COMPACT_WINDOW": "1M", "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE": "55" } }));
    assert!(!argv[at + 1].contains('\''), "원격 중계의 작은따옴표 감싸기와 겹치지 않는다");
    assert_eq!(compact_at_op(&a, 0, Value::Null).unwrap(), json!(false));
    assert_eq!(last()["claude"].get("compactAt"), None, "Default 는 키를 지운다");
    assert!(!send(&a).iter().any(|x| x == "--settings"));
    // Codex — 창을 모르면 싣지 않는다 · 그 모델의 창을 보면 그 % 토큰 수
    let b = new_id(7001);
    let model = "gpt-compact-test";
    handle("chat_tile_open", json!({ "chat": b, "cli": "codex", "model": model, "mode": { "kind": "fresh", "cwd": slash(&cwd) }, "window": "main" }), 0).unwrap();
    assert_eq!(compact_at_op(&b, 0, json!(50)).unwrap(), json!(false));
    assert_eq!((last()["codex"]["compactAt"].clone(), last()["claude"].get("compactAt").cloned()), (json!(50), None), "CLI 별 값");
    assert!(!send(&b).iter().any(|x| x.starts_with("model_auto_compact_token_limit")));
    super::lock(&super::CODEX_WINDOWS).insert(model.into(), 200_000);
    assert!(send(&b).iter().any(|x| x == "model_auto_compact_token_limit=100000"));
    super::lock(&super::CODEX_WINDOWS).remove(model);
    // agy 는 없다
    let c = new_id(7002);
    open_cli(&c, "agy", &cwd, Value::Null).unwrap();
    assert!(reason(compact_at_op(&c, 0, json!(50))).contains("[unsupported]"));
    assert_eq!(last().get("agy"), None);
    for id in [&a, &b, &c] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// agy — 열기(명세의 모드 · Claude 와 같은 낱말) · 칩 · 마지막 고르기의 agy 행(계획은 적지 않음) · 실행 인자는 `acp` 하나 · Claude · Codex 전용 op 는
/// `[unsupported]` · 잇기의 폴더는 agy 메타에서.
#[test]
fn chat_tile_agy_opens_and_refuses_other_ops() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("agy");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let home = root.join("agy-home");
    super::set_fake_for_test(Some(FakeCli {
        exe: "no-such-cli.exe".into(),
        args: Vec::new(),
        env: Vec::new(),
        root: root.clone(),
        mcp_port: None,
        conv_roots: vec![("agy", home.clone())],
        servers: Vec::new(),
    }));
    super::set_enabled_for_test(Some(true));
    let a = new_id(270);
    let snap = open_cli(&a, "agy", &cwd, json!("plan")).unwrap();
    assert_eq!((&snap["cli"], &snap["permMode"]), (&json!("agy"), &json!("plan")));
    assert_eq!(set_mode(&a, 0, "acceptEdits").unwrap(), json!(false));
    for bad in ["readOnly", "fullAccess", "autoReview", "bypassPermissions", "dontAsk", "accept-edits"] {
        assert!(reason(set_mode(&a, 0, bad)).contains("[bad-mode]"), "{bad}");
    }
    let last = || handle("chat_tile_last", json!({}), 0).unwrap();
    assert_eq!(last()["agy"], json!({ "model": "", "effort": "", "permMode": "acceptEdits" }));
    set_mode(&a, 0, "plan").unwrap();
    assert_eq!(last()["agy"]["permMode"], "acceptEdits", "계획은 적지 않는다");
    assert_eq!(super::last::parse_for_test(r#"{"agy":{"model":"gemini-4-neon","effort":"low","permMode":"auto"}}"#)["agy"]["permMode"], "auto");
    // Claude · Codex 전용 op
    assert!(reason(handle("chat_tile_set_collab_mode", json!({ "chat": a, "epoch": 0, "mode": "plan" }), 0)).contains("[unsupported]"));
    assert!(reason(review_op(&a, 0, json!({ "type": "uncommittedChanges" }))).contains("[unsupported]"));
    assert!(reason(goal_op(&a, 0, "set", json!("x"), json!(100_000))).contains("[unsupported]"));
    assert!(reason(tier_op(&a, 0, json!("fast"))).contains("[unsupported]"));
    assert!(reason(rewind_op(&a, 0, "0a000000-0000-4000-8000-000000000001", "conversation", true)).contains("[unsupported]"));
    assert_eq!(handle("chat_tile_cli_settings", json!({ "chat": a, "epoch": 0 }), 0).unwrap(), json!(false));
    // 띄우기 — 가짜 CLI 가 없어 실패하지만 실행 인자는 그 전에 적힌다
    let _ = handle("chat_tile_send", json!({ "chat": a, "epoch": 0, "text": "hi", "clientId": "c1" }), 0);
    assert_eq!(super::argv_for_test(), ["no-such-cli.exe", "acp"]);
    // 잇기 — 기록 파일 + 메타의 폴더
    let conv = "0a000000-0000-4000-8000-0000000000a1";
    let file = home.join("brain").join(conv).join(".system_generated").join("logs").join("transcript_full.jsonl");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, include_str!("../../side_chat/fixtures/agy-1.5.21-transcript.jsonl")).unwrap();
    std::fs::OpenOptions::new().write(true).open(&file).unwrap().set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(600)).unwrap();
    let b = new_id(271);
    let resume = |id: &str| handle("chat_tile_open", json!({ "chat": b, "cli": "agy", "model": "", "mode": { "kind": "resume", "conv": id } }), 0);
    assert!(reason(resume(conv)).contains("[conversation-not-found]"), "메타가 없으면 폴더를 모른다");
    std::fs::create_dir_all(home.join("cache")).unwrap();
    let meta = json!({ "conversations": { conv: { "summary": { "Title": "t", "WorkspaceURIs": [format!("file:///{}", slash(&cwd))] } } } });
    std::fs::write(home.join("cache").join("conversation_metadata.json"), meta.to_string()).unwrap();
    let snap = resume(conv).unwrap();
    assert_eq!((&snap["cwd"], &snap["conversationId"]), (&json!(slash(&cwd)), &json!(conv)));
    for id in [&a, &b] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// agy 잇기의 폴더는 서버 장부가 먼저 — 메타 캐시에 없는 대화도 장부로 잇는다 · 둘 다 없으면 `[conversation-not-found]` · 장부의 폴더가 사라졌으면
/// `FOLDER_MISSING` · 장부를 적는 곳은 `on_event` 의 `TurnStarted` 하나(서버가 쥔 `st.cwd`).
#[test]
fn chat_tile_agy_resume_uses_the_server_ledger() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("agyledger");
    let cwd = root.join("work");
    let gone = root.join("gone");
    std::fs::create_dir_all(&cwd).unwrap();
    std::fs::create_dir_all(&gone).unwrap();
    let home = root.join("agy-home");
    super::set_fake_for_test(Some(FakeCli {
        exe: "no-such-cli.exe".into(),
        args: Vec::new(),
        env: Vec::new(),
        root: root.clone(),
        mcp_port: None,
        conv_roots: vec![("agy", home.clone())],
        servers: Vec::new(),
    }));
    super::set_enabled_for_test(Some(true));
    let transcript = |conv: &str| {
        let f = home.join("brain").join(conv).join(".system_generated").join("logs").join("transcript_full.jsonl");
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(&f, include_str!("../../side_chat/fixtures/agy-1.5.21-transcript.jsonl")).unwrap();
        std::fs::OpenOptions::new().write(true).open(&f).unwrap().set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(600)).unwrap();
    };
    let (a, c) = ("0a000000-0000-4000-8000-0000000000b1", "0a000000-0000-4000-8000-0000000000b2");
    transcript(a);
    transcript(c);
    let tile = new_id(280);
    let resume = |id: &str| handle("chat_tile_open", json!({ "chat": tile, "cli": "agy", "model": "", "mode": { "kind": "resume", "conv": id } }), 0);
    assert!(reason(resume(a)).contains("[conversation-not-found]"), "장부에도 메타에도 없다");
    let now = u64::try_from(crate::agent_sessions::edit::now_ms()).unwrap();
    super::convs::note(a, &slash(&cwd), now);
    super::convs::note(c, &slash(&gone), now);
    let snap = resume(a).unwrap();
    assert_eq!((&snap["cwd"], &snap["conversationId"]), (&json!(slash(&cwd)), &json!(a)), "메타 캐시에 없는 대화도 장부로");
    handle("chat_tile_close", json!({ "chat": tile }), 0).unwrap();
    // agy 터미널 단독 소유 handoffStream 전환 허용 · 둘째 소유자가 있으면 거절
    let term = format!("s-agy-term-{}", std::process::id());
    crate::agent_state::link_stream("agy", a, &term);
    assert!(reason(resume(a)).contains("[conversation-busy]"), "handoff 없이 열면 거절");
    let handoff = handle(
        "chat_tile_open",
        json!({ "chat": tile, "cli": "agy", "model": "", "mode": { "kind": "resume", "conv": a, "handoffStream": term } }),
        0,
    );
    assert_eq!(handoff.unwrap()["conversationId"], a, "단독 agy 터미널은 채팅으로 넘길 수 있다");
    handle("chat_tile_close", json!({ "chat": tile }), 0).unwrap();
    crate::agent_state::link_stream("agy", a, "s-agy-second");
    let blocked = handle(
        "chat_tile_open",
        json!({ "chat": tile, "cli": "agy", "model": "", "mode": { "kind": "resume", "conv": a, "handoffStream": term } }),
        0,
    );
    assert!(reason(blocked).contains("[conversation-busy]"));
    crate::agent_state::release_stream("agy", a, "s-agy-second");
    crate::agent_state::release_stream("agy", a, &term);
    std::fs::remove_dir_all(&gone).unwrap();
    assert!(reason(resume(c)).contains(&format!("[{}]", super::super::side_chat::FOLDER_MISSING)));
    // 적는 곳은 하나 — `TurnStarted` 의 agy 가지(파일 I/O 는 다른 스레드)
    let src = src();
    assert_eq!(code_of(&src).matches("convs::note").count(), 1);
    let ev = body_of(&src, "fn on_event(");
    assert!(ev.contains("convs::note_soon(conv, st.cwd.clone());"));
    assert_eq!(code_of(&src).matches("convs::cwd_of(").count(), 1);
    assert!(body_of(&src, "fn resume_cwd(").contains("if cli == Cli::Agy { convs::cwd_of(conv) } else { None }"));
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 장부 읽기 — 판 · 깨진 글은 빈 장부 · 틀린 줄(id · 대문자 · 상대 경로 · 제어 문자 · 시각 없음)은 버림 · 같은 대화는 새 줄 · 새것부터 상한.
#[test]
fn chat_tile_agy_ledger_parse_drops_bad_rows() {
    use super::convs::{parse, CAP};
    let ok = "0a000000-0000-4000-8000-0000000000c1";
    let row = |conv: &str, cwd: &str, at: u64| json!({ "conv": conv, "cwd": cwd, "at": at });
    for bad in ["", "{", "[]", r#"{"v":2,"convs":[]}"#, r#"{"convs":[]}"#] {
        assert!(parse(bad.as_bytes()).is_empty(), "{bad}");
    }
    let abs = if cfg!(windows) { "C:/proj" } else { "/proj" };
    let doc = json!({ "v": 1, "convs": [
        row(ok, abs, 5),
        row(ok, abs, 9),
        row("not-a-uuid", abs, 1),
        row(&ok.to_ascii_uppercase(), abs, 1),
        row("0a000000-0000-4000-8000-0000000000c2", "rel/dir", 1),
        row("0a000000-0000-4000-8000-0000000000c3", &format!("{abs}\nx"), 1),
        json!({ "conv": "0a000000-0000-4000-8000-0000000000c4", "cwd": abs }),
    ] });
    let got = parse(doc.to_string().as_bytes());
    assert_eq!(got.len(), 1, "{got:?}");
    assert_eq!((got[0].conv.as_str(), got[0].at), (ok, 9), "같은 대화는 새 줄");
    let many: Vec<Value> = (0..CAP as u64 + 5).map(|i| row(&format!("0a000000-0000-4000-8000-{i:012x}"), abs, i)).collect();
    let got = parse(json!({ "v": 1, "convs": many }).to_string().as_bytes());
    assert_eq!(got.len(), CAP);
    assert_eq!(got[0].at, CAP as u64 + 4, "새것부터");
}

/// 기억을 적는 곳은 사람 op 셋뿐 — 채팅 잠금을 놓은 뒤(감싼 몸에 잠금이 없다) · 사건 · 결정 · 열기 · 다리 · MCP 에는 없다.
#[test]
fn last_written_only_by_human_ops() {
    let src = src();
    let code = code_of(&src);
    assert_eq!(code.matches("last::note_").count(), 4);
    for (f, call) in [
        ("fn op_set_model(", "last::note_pick(cli, &model, effort.as_deref());"),
        ("fn op_set_effort(", "last::note_pick(cli, &model, effort.as_deref());"),
        ("fn op_set_perm_mode(", "last::note_mode(cli, &mode);"),
    ] {
        let b = body_of(&src, f);
        assert!(b.contains(call), "{f}");
        assert!(!b.contains("lock("), "{f}: 채팅 잠금 밖에서 적는다");
    }
    // 자동 압축 기준 — 잠금을 놓은 뒤에 적는다
    let compact = body_of(&src, "fn op_set_compact_at(");
    assert!(compact.find("drop(st);").unwrap() < compact.find("last::note_compact_at(cli, pct);").unwrap());
    // 협업 모드(계획) · 열기의 복원 · 대화 놓기 · 권한 카드 답(MCP 세션 허용 포함) · 메신저 다리는 적지 않는다
    for f in [
        "fn shape(",
        "fn op_decide(",
        "fn op_open(",
        "fn on_event(",
        "fn op_set_collab_mode(",
        "fn open_modes(",
        "fn note_released(",
        "pub(crate) fn bridge_send(",
        "pub(crate) fn bridge_resolve(",
    ] {
        assert!(!body_of(&src, f).contains("last::"), "{f}");
    }
    assert!(!lf(include_str!("released.rs")).contains("last::"));
    let last = lf(include_str!("last.rs"));
    assert_eq!(last.matches("fn update(").count(), 1);
    assert_eq!(code_of(&last).matches("update(cli,").count(), 3, "note_mode · note_pick · note_compact_at 셋");
    assert!(!last.contains("encode_") && !last.contains("chat_proc"));
    for dir in ["src/mcp", "src/orchestration", "src/server/messenger_bridge"] {
        for (name, s) in sources_under(dir) {
            assert!(!s.contains("note_pick") && !s.contains("note_mode") && !s.contains("chat_tile::last"), "{name}");
        }
    }
}

/// 다리의 카드 몫 — 도구 권한 카드만(계획 · 질문 카드는 `bridge_cards` 에 없고 `bridge_resolve` 가 거절) · 요약은 제목 · 내용 한 줄 · 옛 세대 · 없는 요청 ·
/// 없는 항목 거절. (허용 · 거절이 결정 줄이 되는 것은 가짜 CLI 통합.)
#[test]
fn chat_tile_bridge_cards_only_tool_cards() {
    use super::super::chat_proc;
    use crate::side_chat::event::PermKind;
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("bridgecards");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let a = new_id(240);
    open_cli(&a, "claude", &cwd, Value::Null).unwrap();
    let chat = super::find(&a).unwrap();
    let perm = |id: &str, kind: PermKind, tool: &str, title: &str, detail: &str| Ev::Permission {
        request_id: id.into(),
        kind,
        title: title.into(),
        detail: detail.into(),
        tool_name: tool.into(),
        input: None,
        session_allow: None,
    };
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, perm("t1", PermKind::Tool, "Bash", "npm test", "Run tests\nsecond line"));
        chat_proc::push(&*chat, &mut st, perm("c1", PermKind::Command, "commandExecution", "cargo build", ""));
        chat_proc::push(&*chat, &mut st, perm("f1", PermKind::FileChange, "fileChange", "src/a.rs", "reason"));
        chat_proc::push(&*chat, &mut st, perm("m1", PermKind::McpTool, "mcp__x__y", "x · y", "{}"));
        for (id, tool) in [("q1", "AskUserQuestion"), ("p1", "ExitPlanMode"), ("p2", "EnterPlanMode"), ("q2", "request_user_input"), ("q3", "ask_question")] {
            chat_proc::push(&*chat, &mut st, perm(id, PermKind::Tool, tool, "PLAN-OR-QUESTION-TITLE", "PLAN-OR-QUESTION-BODY"));
        }
    }
    let cards = super::bridge_cards(&a);
    let mut ids: Vec<&str> = cards.iter().map(|c| c.request_id.as_str()).collect();
    ids.sort();
    assert_eq!(ids, ["c1", "f1", "m1", "t1"], "도구 권한 카드만");
    let t1 = cards.iter().find(|c| c.request_id == "t1").unwrap();
    assert_eq!((t1.tool.as_str(), t1.summary.as_str(), t1.epoch), ("Bash", "npm test · Run tests", 0));
    assert!(cards.iter().all(|c| !c.summary.contains("PLAN-OR-QUESTION")));
    // 계획 · 질문 카드 · 옛 세대 · 표에 없는 항목은 더 답할 수 없다 · 풀린(없는) 요청은 "이미"
    for id in ["q1", "p1", "p2", "q2"] {
        assert_eq!(super::bridge_resolve(&a, 0, id, true), Err(()), "{id}");
    }
    assert_eq!(super::bridge_resolve(&a, 7, "t1", true), Err(()), "옛 세대");
    assert_eq!(super::bridge_resolve(&new_id(241), 0, "t1", true), Err(()), "표에 없음");
    assert_eq!(super::bridge_resolve(&a, 0, "nope", true), Ok(false), "이미 풀린 요청");
    assert_eq!(super::bridge_cards(&new_id(241)).len(), 0);
    handle("chat_tile_close", json!({ "chat": a }), 0).unwrap();
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// CLI 가 옮긴 모드(계획 승인 · 제안 수락)는 사람이 고른 적이 있을 때만 따라간다 · 사건의 `chosen` = 서버가 다시 띄울 때 쓸 값 · 고를 수 없는 값은
/// 덮지 않는다 · 모드 제안의 늘 허용은 서버 자신의 대기 기록에서 읽는다.
#[test]
fn chat_tile_mode_tracks_cli_changes() {
    use super::super::chat_proc::{self, Host};
    use crate::side_chat::event::{PermKind, SessionAllow};
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("modetrack");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let mode_ev = |m: &str, choices: &[&str]| Ev::CliMode { mode: m.into(), choices: choices.iter().map(|s| s.to_string()).collect(), chosen: None };
    let base = ["default", "acceptEdits", "plan"];

    let a = new_id(210);
    open_cli(&a, "claude", &cwd, json!("plan")).unwrap();
    let chat = super::find(&a).unwrap();
    {
        let mut st = super::lock(&chat.st);
        let mut ev = mode_ev("default", &base);
        chat.shape(&mut st, &mut ev);
        assert_eq!(st.perm_mode.as_deref(), Some("default"), "계획 승인 뒤 CLI 가 옮긴 모드");
        assert!(matches!(&ev, Ev::CliMode { chosen: Some(c), .. } if c == "default"));
        let mut ev = mode_ev("bypassPermissions", &base);
        chat.shape(&mut st, &mut ev);
        assert_eq!(st.perm_mode.as_deref(), Some("default"), "고를 수 없는 값은 덮지 않는다");
        assert!(matches!(&ev, Ev::CliMode { chosen: Some(c), .. } if c == "default"));
        let mut ev = mode_ev("auto", &["default", "acceptEdits", "plan", "auto"]);
        chat.shape(&mut st, &mut ev);
        assert_eq!(st.perm_mode.as_deref(), Some("auto"), "CLI 가 알린 auto 는 따라간다");
    }
    // 열기의 auto — 미지원 모델이면 CLI 가 default 로 뜨고 알린 값을 따라간다(다시 띄울 때 auto 를 싣지 않는다)
    let u = new_id(212);
    open_cli(&u, "claude", &cwd, json!("auto")).unwrap();
    let chat_u = super::find(&u).unwrap();
    {
        let mut st = super::lock(&chat_u.st);
        assert_eq!(st.perm_mode.as_deref(), Some("auto"));
        let mut ev = mode_ev("default", &base);
        chat_u.shape(&mut st, &mut ev);
        assert_eq!(st.perm_mode.as_deref(), Some("default"), "미지원 모델의 auto 는 CLI 가 알린 default 로");
        assert!(matches!(&ev, Ev::CliMode { chosen: Some(c), .. } if c == "default"));
    }
    let b = new_id(211);
    open_cli(&b, "claude", &cwd, Value::Null).unwrap();
    let chat_b = super::find(&b).unwrap();
    {
        let mut st = super::lock(&chat_b.st);
        let mut ev = mode_ev("acceptEdits", &base);
        chat_b.shape(&mut st, &mut ev);
        assert_eq!(st.perm_mode, None, "사용자 설정을 명세에 굳히지 않는다");
        assert!(matches!(&ev, Ev::CliMode { chosen: None, .. }));
        assert_eq!(serde_json::to_value(&ev).unwrap().get("chosen"), None);
        // 스냅숏의 cliMode 칸
        chat_proc::push(&*chat_b, &mut st, mode_ev("acceptEdits", &base));
    }
    let snap = attach(&b);
    assert_eq!((&snap["cliMode"], &snap["permMode"]), (&json!({ "mode": "acceptEdits", "choices": base }), &Value::Null));
    assert!(snap["liveTurn"].as_array().unwrap().is_empty(), "지금 턴 꼬리에 넣지 않는다");
    // 모드 제안의 늘 허용 — 서버가 대기 기록에서 읽고, 고를 수 있는 값일 때만
    {
        let mut st = super::lock(&chat_b.st);
        let perm = |id: &str, s: Option<SessionAllow>| Ev::Permission {
            request_id: id.into(),
            kind: PermKind::Tool,
            title: "Edit".into(),
            detail: String::new(),
            tool_name: "Edit".into(),
            input: None,
            session_allow: s,
        };
        chat_proc::push(&*chat_b, &mut st, perm("r1", Some(SessionAllow { kind: "mode", detail: "acceptEdits".into() })));
        chat_proc::push(&*chat_b, &mut st, perm("r2", Some(SessionAllow { kind: "rules", detail: "acceptEdits".into() })));
        chat_proc::push(&*chat_b, &mut st, perm("r3", Some(SessionAllow { kind: "mode", detail: "bypassPermissions".into() })));
        chat_proc::push(&*chat_b, &mut st, perm("r4", None));
        assert_eq!(super::session_mode(&st, "r1").as_deref(), Some("acceptEdits"));
        for id in ["r2", "r3", "r4", "nope"] {
            assert_eq!(super::session_mode(&st, id), None, "{id}");
        }
    }
    // 서버는 어댑터가 받아들인 뒤에만 모드를 적는다(거절이면 대기에 남고 값도 그대로)
    let src = src();
    let decide = body_of(&src, "fn op_decide(");
    let enc = decide.find(".map_err(|w| fail(w, \"the decision was not sent\"))?;").unwrap();
    assert!(decide.find("st.perm_mode = Some(m);").unwrap() > enc);
    let set = body_of(&src, "fn set_perm_mode(");
    assert!(set.find("st.perm_mode = Some(b.mode.clone());\n    chat_proc::apply").unwrap() > set.find(".encode_set_perm_mode(&b.mode)").unwrap());
    for id in [&a, &b, &u] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// Claude `auto` — CLI 가 아직 알리지 않았으면 받아 다음 띄우기의 인자로 싣고, 알린 뒤에는 choices 에 있을 때만 · 미지원 모델이면 알린 모드를
/// 따라간다 · bypass · 묻지 않기는 띄우기 전에도 거절.
#[test]
fn chat_tile_claude_auto_before_launch() {
    use super::super::chat_proc;
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("autobefore");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let mode_ev = |m: &str, choices: &[&str]| Ev::CliMode { mode: m.into(), choices: choices.iter().map(|s| s.to_string()).collect(), chosen: None };
    let a = new_id(220);
    open_cli(&a, "claude", &cwd, Value::Null).unwrap();
    assert_eq!(set_mode(&a, 0, "auto").unwrap(), json!(false), "띄우기 전 — 표에만");
    assert_eq!(attach(&a)["permMode"], "auto");
    for bad in ["bypassPermissions", "dontAsk"] {
        assert!(reason(set_mode(&a, 0, bad)).contains("[bad-mode]"), "{bad}");
    }
    assert_eq!(attach(&a)["permMode"], "auto");
    let _ = handle("chat_tile_send", json!({ "chat": a, "epoch": 0, "text": "hi", "clientId": "c1" }), 0);
    let argv = super::argv_for_test();
    let at = argv.iter().position(|x| x == "--permission-mode").unwrap_or_else(|| panic!("{argv:?}"));
    assert_eq!(argv[at + 1], "auto");
    // 미지원 모델 — CLI 가 auto 없이 default 를 알리면 따라가고, 그 뒤 auto 는 거절
    let chat = super::find(&a).unwrap();
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, mode_ev("default", &["default", "acceptEdits", "plan"]));
        assert_eq!(st.perm_mode.as_deref(), Some("default"));
    }
    assert_eq!(attach(&a)["permMode"], "default");
    assert!(reason(set_mode(&a, 0, "auto")).contains("[bad-mode]"), "알린 choices 에 없다");
    assert_eq!(set_mode(&a, 0, "acceptEdits").unwrap(), json!(false));
    // 알린 choices 에 있으면 다시 고를 수 있다
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, mode_ev("acceptEdits", &["default", "acceptEdits", "plan", "auto"]));
    }
    assert_eq!(set_mode(&a, 0, "auto").unwrap(), json!(false));
    assert_eq!(attach(&a)["permMode"], "auto");
    // 순수 문 — 알리기 전에는 auto 를 받고 넓히는 모드는 받지 않는다
    assert!(super::offered(Cli::Claude, None, "auto"));
    for m in ["bypassPermissions", "dontAsk"] {
        assert!(!super::offered(Cli::Claude, None, m), "{m}");
    }
    handle("chat_tile_close", json!({ "chat": a }), 0).unwrap();
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 결정 넷 — 표 앞에서 낱말 · 답 꼴을 본다(`remember` 등은 `[bad-decision]` · 답이 객체가 아니거나 64 KiB 를 넘으면 `[bad-answer]`).
#[test]
fn chat_tile_decide_kinds() {
    let gone = new_id(299);
    let decide = |d: &str, answers: Value| {
        handle("chat_tile_decide", json!({ "chat": gone, "epoch": 0, "requestId": "r1", "decision": d, "answers": answers }), 0)
    };
    for bad in ["remember", "allowAlways", "accept", "acceptForSession", ""] {
        assert!(reason(decide(bad, Value::Null)).contains("[bad-decision]"), "{bad}");
    }
    for bad in [Value::Null, json!(["Red"]), json!("Red"), json!({ "q": "x".repeat(64 * 1024) })] {
        assert!(reason(decide("answer", bad.clone())).contains("[bad-answer]"), "{bad}");
    }
    for ok in ["allow", "deny", "allowSession"] {
        assert!(reason(decide(ok, Value::Null)).contains("[session-gone]"), "{ok} 는 표까지 간다");
    }
    assert!(reason(decide("answer", json!({ "Which color?": "Red" }))).contains("[session-gone]"));
    // 몸에 제안 · 규칙 · 목적지 칸이 있어도 어댑터에 닿지 않는다(그런 칸이 없다)
    let extra = json!({ "chat": gone, "epoch": 0, "requestId": "r1", "decision": "allowSession",
        "suggestion": { "destination": "localSettings" }, "updatedPermissions": [], "mode": "bypassPermissions" });
    assert!(reason(handle("chat_tile_decide", extra, 0)).contains("[session-gone]"));
    // 오류면 어댑터가 대기에서 빼지 않는다 — 서버는 그 오류 낱말을 그대로 이유로 낸다
    let src = src();
    let body = body_of(&src, "fn op_decide(");
    assert!(body.contains(".map_err(|w| fail(w, \"the decision was not sent\"))?;"));
    assert!(body.find("chat_proc::apply(").unwrap() > body.find("the decision was not sent").unwrap());
}

/// 프런트는 결정 낱말(+ 질문 답)만 보낸다 — 제안 · 규칙 · 목적지 · 모드를 고를 칸이 서버 몸 · GUI 명령에 없고, 제안 글자는 Claude 어댑터 밖(서버 · 프록시)에 없다.
#[test]
fn chat_tile_frontend_cannot_choose_the_suggestion() {
    let src = src();
    let body = body_of(&src, "struct DecideBody {");
    let fields: Vec<&str> = body
        .lines()
        .map(str::trim)
        .filter(|l| !l.starts_with("#[") && !l.starts_with("//") && l.contains(':'))
        .map(|l| l.split(':').next().unwrap().trim())
        .collect();
    assert_eq!(fields, ["chat", "epoch", "request_id", "decision", "message", "answers"]);
    let proxy = proxy_src();
    let proxy = proxy.split("#[cfg(test)]").next().unwrap();
    let cmd = body_of(proxy, "pub async fn chat_tile_decide(");
    let at = cmd.find("\"chat_tile_decide\",").unwrap();
    let keys: Vec<&str> = cmd[at..].split('"').skip(3).step_by(2).take_while(|k| !k.is_empty()).collect();
    assert_eq!(keys, ["chat", "epoch", "requestId", "decision", "message", "answers"], "{}", &cmd[at..]);
    let args = &cmd[..cmd.find(") -> Result").unwrap()];
    for bad in ["suggestion", "rule", "destination", "perm_mode", "mode:"] {
        assert!(!args.contains(bad), "{bad}");
    }
    let mut seen = 0;
    for (name, s) in sources_under("src/server").into_iter().filter(|(n, _)| !n.contains("tests")) {
        seen += 1;
        let code = code_of(s.split("mod tests {").next().unwrap_or(""));
        for bad in ["updatedPermissions", "permission_suggestions", "session_pick"] {
            assert!(!code.contains(bad), "{name}: {bad}");
        }
    }
    assert!(seen > 10);
    // 늘 허용의 고르기는 어댑터 하나 — 서버는 요약(`session_allow`)의 모드만 읽는다
    let claude = lf(include_str!("../../side_chat/claude.rs"));
    assert_eq!(claude.matches("session_pick(&req[\"permission_suggestions\"], &self.cwd)").count(), 1);
}

/// 내는 쪽(실행 인자 · 줄 · 고를 수 있는 값)에 Claude 의 넓히는 모드가 없다 — 읽는 쪽(사용자 설정 표지 · 시험)만 그 낱말을 안다.
/// Codex 전체 접근은 사람이 칩에서 고른 낱말 `fullAccess` 로만 서버를 지난다 — 서버 · 실행 재료는 CLI 정책 글자를 모르고(어댑터만 옮긴다),
/// 알린 값이 고른 값이 되는 길이 없다(`chat_tile_codex_modes_never_adopt_observed`).
#[test]
fn chat_tile_never_offers_wider_modes() {
    let code_only = |s: &str| code_of(lf(s).split("#[cfg(test)]").next().unwrap());
    for (name, s) in [("chat_tile/mod.rs", code_of(&src())), ("chat_tile/launch.rs", code_only(include_str!("launch.rs")))] {
        for bad in ["bypassPermissions", "dontAsk", "dangerFullAccess", "danger-full-access", "\"never\"", "\"untrusted\"", "acceptWithExecpolicyAmendment", "approvalPolicy", "sandboxPolicy"] {
            assert!(!s.contains(bad), "{name}: {bad}");
        }
    }
    let claude = code_only(include_str!("../../side_chat/claude.rs"));
    for bad in ["bypassPermissions", "dontAsk", "dangerously"] {
        assert!(!claude.contains(bad), "claude.rs: {bad}");
    }
    let codex = code_only(include_str!("../../side_chat/codex.rs"));
    assert!(!codex.contains("\"untrusted\""));
    let agy = code_only(include_str!("../../side_chat/agy.rs"));
    for bad in ["bypassPermissions", "dontAsk", "dangerously", "allow_always"] {
        assert!(!agy.contains(bad), "agy.rs: {bad}");
    }
    assert_eq!(crate::side_chat::claude::TILE_MODES, ["default", "acceptEdits", "plan", "auto"]);
    assert_eq!(super::AGY_MODES, crate::side_chat::agy::TILE_MODES, "서버 둘레와 어댑터의 칩 값이 같다");
    assert_eq!(super::AGY_MODES, ["default", "acceptEdits", "auto", "plan"]);
    // 서버가 받는 값의 둘레 — Claude 는 셋(+ 알리기 전이거나 CLI 가 알린 auto) · Codex 는 권한 넷 · 협업 둘
    assert_eq!(super::CODEX_MODES, ["auto", "autoReview", "fullAccess", "readOnly"]);
    assert_eq!(super::CODEX_COLLAB, ["default", "plan"]);
    for m in ["bypassPermissions", "dontAsk", "dangerFullAccess", "never", "untrusted", "custom", "workspaceWrite", "onRequest"] {
        for cli in [Cli::Claude, Cli::Codex, Cli::Agy] {
            assert!(!super::offered(cli, None, m), "{m}");
            assert!(!super::open_mode_ok(cli, m), "{m}");
        }
        assert!(!super::collab_offered(None, m), "{m}");
    }
    for m in ["fullAccess", "autoReview", "readOnly"] {
        assert!(!super::offered(Cli::Claude, None, m) && !super::open_mode_ok(Cli::Claude, m), "Claude: {m}");
        assert!(super::offered(Cli::Codex, None, m) && super::open_mode_ok(Cli::Codex, m), "Codex: {m}");
        assert!(!super::offered(Cli::Agy, None, m) && !super::open_mode_ok(Cli::Agy, m), "agy: {m}");
    }
    assert!(!super::offered(Cli::Codex, None, "plan") && !super::open_mode_ok(Cli::Codex, "plan"), "Codex 계획은 권한 모드가 아니다");
}

/// Codex 권한 · 협업 모드는 CLI 가 알린 choices 가 있으면 그 안의 것만 고를 수 있다(협업 `default` 는 늘) · 알리기 전에는 받아 둔다.
#[test]
fn chat_tile_codex_offered_follows_told_choices() {
    let seen = |choices: &[&str]| super::CliModeSeen { mode: "readOnly".into(), choices: choices.iter().map(|s| s.to_string()).collect() };
    let told = seen(&["readOnly", "auto"]);
    assert!(super::offered(Cli::Codex, Some(&told), "auto"));
    for m in ["autoReview", "fullAccess"] {
        assert!(!super::offered(Cli::Codex, Some(&told), m), "알리지 않은 {m}");
        assert!(super::offered(Cli::Codex, Some(&seen(&["readOnly", "auto", "autoReview", "fullAccess"])), m), "{m}");
    }
    assert!(!super::offered(Cli::Codex, Some(&seen(&["readOnly", "custom"])), "custom"), "알려도 둘레 밖");
    let collab = seen(&["default"]);
    assert!(super::collab_offered(Some(&collab), "default"));
    assert!(!super::collab_offered(Some(&collab), "plan"), "계획을 알리지 않은 CLI");
    assert!(super::collab_offered(Some(&seen(&["default", "plan"])), "plan"));
    assert!(super::collab_offered(Some(&seen(&[])), "default"), "계획에서 나오기는 늘");
    assert!(super::collab_offered(None, "plan"));
}

/// 열기의 옛 Codex `permMode: "plan"` = 협업 `plan` + 권한 `readOnly` · 따로 실린 협업 값이 이긴다 · 옛 명세가 없는 칸은 이어받기 그대로 ·
/// 옛 `auto` 는 그대로 `auto` · Claude 계획은 Claude 권한 모드 그대로 · 틀린 값은 버린다. 순수.
#[test]
fn chat_tile_open_modes_migrate_legacy_plan() {
    let s = |x: &str| Some(x.to_string());
    let open = super::open_modes;
    assert_eq!(open(Cli::Codex, s("plan"), None), (s("readOnly"), s("plan")));
    assert_eq!(open(Cli::Codex, s("plan"), s("default")), (s("readOnly"), s("default")), "따로 실린 협업 값");
    assert_eq!(open(Cli::Codex, s("plan"), s("bogus")), (s("readOnly"), s("plan")), "틀린 협업 값은 버리고 옛 계획을 잇는다");
    assert_eq!(open(Cli::Codex, s("auto"), None), (s("auto"), None), "옛 auto 는 그대로");
    assert_eq!(open(Cli::Codex, None, None), (None, None), "이어받기 그대로");
    assert_eq!(open(Cli::Codex, None, s("plan")), (None, s("plan")));
    assert_eq!(open(Cli::Codex, s("fullAccess"), s("plan")), (s("fullAccess"), s("plan")));
    assert_eq!(open(Cli::Codex, s("dangerFullAccess"), s("never")), (None, None));
    assert_eq!(open(Cli::Claude, s("plan"), s("plan")), (s("plan"), None), "Claude 에는 협업 모드가 없다");
    assert_eq!(open(Cli::Claude, s("fullAccess"), None), (None, None));
}

fn set_collab(chat: &str, epoch: u64, mode: &str) -> Result<Value, super::super::ipc::WireError> {
    handle("chat_tile_set_collab_mode", json!({ "chat": chat, "epoch": epoch, "mode": mode }), 0)
}

fn open_cli_collab(chat: &str, cli: &str, cwd: &Path, perm: Value, collab: Value) -> Result<Value, super::super::ipc::WireError> {
    handle(
        "chat_tile_open",
        json!({ "chat": chat, "cli": cli, "model": "", "mode": { "kind": "fresh", "cwd": slash(cwd) }, "window": "main", "permMode": perm, "collabMode": collab }),
        0,
    )
}

/// 협업 모드 op — Codex 만 · 프로세스가 없으면 표에만(`false`) · 둘레 밖 · 옛 세대 · 틀린 종류 거절 · 열기의 옛 `plan` 옮기기 · `null` 은 서버 값을 지우지 않는다 ·
/// 권한 모드와 서로 건드리지 않는다 · 스냅숏 `collabMode` · `cliCollab`.
#[test]
fn chat_tile_set_collab_mode_rules() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("collabmode");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let a = new_id(260);
    let snap = open_cli(&a, "codex", &cwd, Value::Null).unwrap();
    assert_eq!((&snap["collabMode"], &snap["cliCollab"], &snap["permMode"]), (&Value::Null, &Value::Null, &Value::Null), "고른 적 없음 · 띄운 적 없음");
    assert_eq!(set_collab(&a, 0, "plan").unwrap(), json!(false), "표에만 적었다");
    assert_eq!((&attach(&a)["collabMode"], &attach(&a)["permMode"]), (&json!("plan"), &Value::Null), "협업 모드는 권한 모드를 건드리지 않는다");
    for bad in ["readOnly", "fullAccess", "auto", "custom", "Plan", "a b", ""] {
        assert!(reason(set_collab(&a, 0, bad)).contains("[bad-mode]"), "{bad}");
    }
    assert_eq!(attach(&a)["collabMode"], "plan", "거절은 값을 바꾸지 않는다");
    assert!(reason(set_collab(&a, 7, "default")).contains("[stale-chat]"));
    assert!(reason(set_collab("pc-0001", 0, "default")).contains("[wrong-chat-kind]"));
    assert!(reason(set_collab(&new_id(299), 0, "default")).contains("[session-gone]"));
    assert_eq!(set_collab(&a, 0, "default").unwrap(), json!(false));
    assert_eq!(attach(&a)["collabMode"], "default");
    // 열기 — null 은 지우지 않는다 · 옛 plan 은 읽기 전용 + 계획 · 따로 실린 협업 값이 이긴다
    assert_eq!(open_cli_collab(&a, "codex", &cwd, Value::Null, Value::Null).unwrap()["collabMode"], "default");
    let snap = open_cli(&a, "codex", &cwd, json!("plan")).unwrap();
    assert_eq!((&snap["permMode"], &snap["collabMode"]), (&json!("readOnly"), &json!("plan")), "옛 계획");
    let snap = open_cli_collab(&a, "codex", &cwd, json!("plan"), json!("default")).unwrap();
    assert_eq!((&snap["permMode"], &snap["collabMode"]), (&json!("readOnly"), &json!("default")));
    let snap = open_cli_collab(&a, "codex", &cwd, json!("fullAccess"), json!("plan")).unwrap();
    assert_eq!((&snap["permMode"], &snap["collabMode"]), (&json!("fullAccess"), &json!("plan")));
    let snap = open_cli_collab(&a, "codex", &cwd, json!("dangerFullAccess"), json!("never")).unwrap();
    assert_eq!((&snap["permMode"], &snap["collabMode"]), (&json!("fullAccess"), &json!("plan")), "틀린 값은 버리고 서버 값 그대로");
    // 새 항목의 옛 auto 는 그대로 · 이어받기
    let b = new_id(261);
    let snap = open_cli(&b, "codex", &cwd, json!("auto")).unwrap();
    assert_eq!((&snap["permMode"], &snap["collabMode"]), (&json!("auto"), &Value::Null));
    // Claude — 협업 모드가 없다(계획은 Claude 권한 모드)
    let c = new_id(262);
    let snap = open_cli_collab(&c, "claude", &cwd, json!("plan"), json!("plan")).unwrap();
    assert_eq!((&snap["permMode"], &snap["collabMode"]), (&json!("plan"), &Value::Null));
    assert!(reason(set_collab(&c, 0, "plan")).contains("[unsupported]"));
    assert!(reason(set_collab(&c, 0, "default")).contains("[unsupported]"));
    assert_eq!(attach(&c)["collabMode"], Value::Null);
    for id in [&a, &b, &c] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// Codex 는 CLI 가 알린 권한 · 협업 모드를 사람이 고른 값으로 굳히지 않는다 — 고른 값이 있어도 따라가지 않는다(사용자 config 의 전체 접근이 칩 값이 되지 않게) ·
/// 사건의 `chosen` 은 서버가 다시 띄울 때 쓸 값 · 스냅숏은 알린 값을 `cliMode` · `cliCollab` 에만 · Codex 늘 허용은 모드를 옮기지 않는다.
#[test]
fn chat_tile_codex_modes_never_adopt_observed() {
    use super::super::chat_proc::{self, Host};
    use crate::side_chat::event::{PermKind, SessionAllow};
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("codexobserved");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let all = ["auto", "autoReview", "fullAccess", "readOnly"];
    let mode_ev = |m: &str| Ev::CliMode { mode: m.into(), choices: all.iter().map(|s| s.to_string()).collect(), chosen: None };
    let collab_ev = |m: &str| Ev::CliCollab { mode: m.into(), choices: vec!["default".into(), "plan".into()], chosen: None };

    // 고른 적 없음 — 알린 값은 칩 값이 되지 않는다
    let a = new_id(270);
    open_cli(&a, "codex", &cwd, Value::Null).unwrap();
    let chat = super::find(&a).unwrap();
    {
        let mut st = super::lock(&chat.st);
        let mut ev = mode_ev("fullAccess");
        chat.shape(&mut st, &mut ev);
        assert_eq!(st.perm_mode, None);
        assert!(matches!(&ev, Ev::CliMode { chosen: None, .. }));
        let mut ev = collab_ev("plan");
        chat.shape(&mut st, &mut ev);
        assert_eq!(st.collab_mode, None);
        assert!(matches!(&ev, Ev::CliCollab { chosen: None, .. }));
        chat_proc::push(&*chat, &mut st, mode_ev("fullAccess"));
        chat_proc::push(&*chat, &mut st, collab_ev("plan"));
    }
    let snap = attach(&a);
    assert_eq!((&snap["permMode"], &snap["collabMode"]), (&Value::Null, &Value::Null));
    assert_eq!(snap["cliMode"], json!({ "mode": "fullAccess", "choices": all }));
    assert_eq!(snap["cliCollab"], json!({ "mode": "plan", "choices": ["default", "plan"] }));
    // 알린 choices 가 둘레가 된다 — 계획을 알렸으니 고를 수 있다
    assert_eq!(set_collab(&a, 0, "plan").unwrap(), json!(false));

    // 고른 값이 있어도 따라가지 않는다
    let b = new_id(271);
    open_cli_collab(&b, "codex", &cwd, json!("readOnly"), json!("default")).unwrap();
    let chat_b = super::find(&b).unwrap();
    {
        let mut st = super::lock(&chat_b.st);
        let mut ev = mode_ev("fullAccess");
        chat_b.shape(&mut st, &mut ev);
        assert_eq!(st.perm_mode.as_deref(), Some("readOnly"), "알린 전체 접근이 고른 값을 덮지 않는다");
        assert!(matches!(&ev, Ev::CliMode { chosen: Some(c), .. } if c == "readOnly"));
        let mut ev = collab_ev("plan");
        chat_b.shape(&mut st, &mut ev);
        assert_eq!(st.collab_mode.as_deref(), Some("default"));
        assert!(matches!(&ev, Ev::CliCollab { chosen: Some(c), .. } if c == "default"));
        // 모드 제안이 붙은 카드가 와도 Codex 늘 허용은 모드를 옮기지 않는다
        let perm = Ev::Permission {
            request_id: "r1".into(),
            kind: PermKind::Command,
            title: "cargo build".into(),
            detail: String::new(),
            tool_name: "commandExecution".into(),
            input: None,
            session_allow: Some(SessionAllow { kind: "mode", detail: "fullAccess".into() }),
        };
        chat_proc::push(&*chat_b, &mut st, perm);
        assert_eq!(super::session_mode(&st, "r1"), None);
    }
    // Claude 는 그대로 따라간다(사람이 고른 적이 있을 때만)
    let c = new_id(272);
    open_cli(&c, "claude", &cwd, json!("plan")).unwrap();
    let chat_c = super::find(&c).unwrap();
    {
        let mut st = super::lock(&chat_c.st);
        let mut ev = Ev::CliMode { mode: "default".into(), choices: vec!["default".into(), "acceptEdits".into(), "plan".into()], chosen: None };
        chat_c.shape(&mut st, &mut ev);
        assert_eq!(st.perm_mode.as_deref(), Some("default"));
    }
    let src = src();
    let shape = body_of(&src, "fn shape(");
    assert!(shape.contains("if st.cli == Cli::Claude && st.perm_mode.is_some() && offered(st.cli, Some(&seen), mode) {"));
    assert_eq!(shape.matches("st.collab_mode =").count(), 0, "알린 협업 모드는 고른 값이 되지 않는다");
    assert!(shape.contains("*chosen = st.collab_mode.clone();"));
    assert!(body_of(&src, "fn session_mode(").contains("if st.cli != Cli::Claude {\n        return None;\n    }"));
    let on_event = body_of(&src, "fn on_event(");
    assert!(!on_event.contains("st.perm_mode =") && !on_event.contains("st.collab_mode ="));
    // 표에 적는 곳은 사람 op(칩 · 열기의 명세)와 Claude 의 늘 허용 · 알린 모드뿐
    assert_eq!(code_of(&src).matches("st.collab_mode = Some(").count(), 3, "열기 · 칩(프로세스 없음 · 있음)");
    let set = body_of(&src, "fn op_set_collab_mode(");
    assert!(set.find("st.collab_mode = Some(b.mode);\n    chat_proc::apply").unwrap() > set.find(".encode_set_collab_mode(&b.mode)").unwrap());
    assert!(set.find("if st.cli != Cli::Codex {").unwrap() < set.find("st.core.adapter()").unwrap());
    for id in [&a, &b, &c] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

// ---------------------------------------------------------------------------
// 압축 · 스킬 · 목록 · 맥락 사용량
// ---------------------------------------------------------------------------

fn compact_op(chat: &str, epoch: u64, instructions: Value) -> Result<Value, super::super::ipc::WireError> {
    handle("chat_tile_compact", json!({ "chat": chat, "epoch": epoch, "instructions": instructions }), 0)
}

/// 지침 판정은 표 앞 · 프로세스가 없으면 `[not-started]` 이고 띄우지 않는다 · Codex 는 지침을 받지 않는다 · 옛 세대 · 틀린 종류.
/// (턴 중 `[turn-running]` · stdin 의 `/compact` 줄은 가짜 CLI 통합 `chat_tile_compact_live_with_fake_cli`.)
#[test]
fn chat_tile_compact_rules() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("compact-rules");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let gone = new_id(399);
    for bad in [json!("x".repeat(4097)), json!("a\u{7}b"), json!("tab\there")] {
        assert!(reason(compact_op(&gone, 0, bad.clone())).contains("[bad-instructions]"), "표 앞: {bad}");
    }
    assert!(reason(compact_op(&gone, 0, json!("x".repeat(4096)))).contains("[session-gone]"), "4 KiB 는 받는다");
    assert!(reason(compact_op(&gone, 0, json!("첫 줄\n둘째 줄"))).contains("[session-gone]"), "줄바꿈은 받는다");
    let a = new_id(300);
    open_cli(&a, "claude", &cwd, Value::Null).unwrap();
    super::note_argv_for_test(&[]);
    for i in [Value::Null, json!(""), json!("keep it")] {
        assert!(reason(compact_op(&a, 0, i.clone())).contains("[not-started]"), "{i}");
    }
    assert!(super::argv_for_test().is_empty(), "압축 op 는 띄우지 않는다");
    assert!(!root.join(".run").exists());
    assert_eq!(attach(&a)["status"], "stopped");
    assert!(reason(compact_op(&a, 9, Value::Null)).contains("[stale-chat]"));
    assert!(reason(compact_op("pc-0001", 0, Value::Null)).contains("[wrong-chat-kind]"));
    let c = new_id(301);
    open_cli(&c, "codex", &cwd, Value::Null).unwrap();
    assert!(reason(compact_op(&c, 0, json!("keep"))).contains("[bad-instructions]"), "Codex + 지침");
    assert!(reason(compact_op(&c, 0, Value::Null)).contains("[not-started]"));
    let g = new_id(302);
    open_cli(&g, "agy", &cwd, Value::Null).unwrap();
    assert!(reason(compact_op(&g, 0, json!("keep"))).contains("[bad-instructions]"), "Antigravity + 지침");
    assert!(reason(compact_op(&g, 0, Value::Null)).contains("[not-started]"));
    // 몸 꼴
    assert!(handle("chat_tile_compact", json!({ "chat": a, "epoch": "0" }), 0).is_err());
    // 판정 순서 — 턴 중 · 띄움 · 빈 Codex 스레드 · 어댑터
    let src = src();
    let body = body_of(&src, "fn op_compact(");
    let at = |s: &str| body.find(s).unwrap_or_else(|| panic!("{s}"));
    assert!(at("\"bad-instructions\", \"the compaction") < at("find(&b.chat)?"));
    assert!(at("check_epoch(") < at("\"Codex compaction takes no instructions\""));
    assert!(at("\"Codex compaction takes no instructions\"") < at("\"turn-running\""));
    assert!(at("\"turn-running\"") < at("\"not-started\""));
    assert!(at("\"not-started\"") < at("\"nothing-to-compact\""));
    assert!(at("\"nothing-to-compact\"") < at(".encode_compact("));
    assert!(!body.contains("log::"), "지침은 남기지 않는다");
    for id in [&a, &c, &g] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 스킬 이름은 표 앞에서 본다(아홉 개 · 겹침 · 틀린 이름 → `[bad-skill]`) · 경로 칸은 몸에 없다.
/// (Claude 타일의 스킬 몸 `[unsupported]` 는 가짜 CLI 통합.)
#[test]
fn chat_tile_send_skills_rules() {
    let gone = new_id(398);
    let send = |skills: Value| handle("chat_tile_send", json!({ "chat": gone, "epoch": 0, "text": "$a hi", "clientId": "c1", "skills": skills }), 0);
    let nine: Vec<String> = (0..9).map(|i| format!("s{i}")).collect();
    for bad in [json!(nine), json!(["a", "a"]), json!(["a b"]), json!([""]), json!(["x".repeat(97)])] {
        assert!(reason(send(bad.clone())).contains("[bad-skill]"), "{bad}");
    }
    for ok in [json!([]), json!(["a"]), json!(["anthropic-skills:docx", "code-review", "__remote-workflow"])] {
        assert!(reason(send(ok.clone())).contains("[session-gone]"), "{ok} 는 표까지 간다");
    }
    assert!(reason(handle("chat_tile_send", json!({ "chat": gone, "epoch": 0, "text": "hi", "clientId": "c1" }), 0)).contains("[session-gone]"), "칸 없음 = 빈 목록");
    let src = src();
    let body = body_of(&src, "struct SendBody {");
    assert!(body.contains("skills: Vec<String>,") && !body.contains("path"), "{body}");
    let send = body_of(&src, "fn op_send(");
    assert!(send.find("\"bad-skill\"").unwrap() < send.find("find(&b.chat)?").unwrap(), "표 앞");
    assert!(send.contains("send_text(&chat, st, b.epoch, &b.text, "), "말풍선 글은 친 그대로");
    let body = body_of(&src, "fn send_text<");
    assert!(body.contains("queue::deliver(chat, &mut st, client_id, said, &names, &out)?;"));
    let queue = queue_src();
    let deliver = body_of(&queue, "pub(super) fn deliver(");
    assert!(deliver.contains("st.sent.push_back(Sent { client_id: client_id.to_string(), text: said.to_string(), files: files.to_vec() });"));
}

/// 사건 셋은 스냅숏의 칸으로 남는다 — 처음엔 셋 다 `null` · 프로세스가 끝나도 남는다 · 지금 턴 꼬리에는 압축 표지만(목록 · 사용량은 칸이 맞춘다).
#[test]
fn chat_tile_snapshot_carries_commands_context_and_speed() {
    use super::super::chat_proc;
    use crate::side_chat::event::{CompactPhase, SlashCommand};
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("snapcmd");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let a = new_id(310);
    let snap = open_cli(&a, "claude", &cwd, Value::Null).unwrap();
    assert_eq!((&snap["commands"], &snap["context"], &snap["lastCompaction"]), (&Value::Null, &Value::Null, &Value::Null));
    assert!(snap.get("speed").is_none());
    let chat = super::find(&a).unwrap();
    let cmd = SlashCommand { name: "compact".into(), description: "Free up context".into(), hint: "<instructions>".into(), kind: "builtin", aliases: vec![] };
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::TurnStarted { turn: None });
        chat_proc::push(&*chat, &mut st, Ev::Commands { commands: vec![cmd], terminal: vec!["doctor".into()] });
        chat_proc::push(&*chat, &mut st, Ev::ContextUsage { used: 36149, window: Some(1000000), source: "turn" });
        chat_proc::push(&*chat, &mut st, Ev::TurnSpeed {
            tok_s: 54, tokens: 27, gen_ms: 500, ttft_ms: Some(800), samples: vec![51, 57], live: true, paused: true, exact: false,
        });
        chat_proc::push(&*chat, &mut st, Ev::Compaction { phase: CompactPhase::Started, trigger: Some("manual".into()), pre_tokens: None, post_tokens: None });
        let snap = super::snapshot(&chat, &st);
        assert_eq!(snap["lastCompaction"], Value::Null, "시작만으로는 남지 않는다");
        chat_proc::push(&*chat, &mut st, Ev::Compaction { phase: CompactPhase::Done, trigger: Some("manual".into()), pre_tokens: Some(36241), post_tokens: Some(8335) });
    }
    let want = |snap: &Value| {
        assert_eq!(
            snap["commands"],
            json!({ "commands": [{ "name": "compact", "description": "Free up context", "hint": "<instructions>", "kind": "builtin", "aliases": [] }], "terminal": ["doctor"] })
        );
        assert_eq!(snap["context"], json!({ "used": 36149, "window": 1000000, "source": "turn" }));
        assert_eq!(snap["lastCompaction"], json!({ "trigger": "manual", "preTokens": 36241, "postTokens": 8335 }));
    };
    let snap = attach(&a);
    want(&snap);
    assert_eq!(snap["speed"], json!({
        "tokS": 54, "tokens": 27, "genMs": 500, "ttftMs": 800, "samples": [51, 57], "live": true, "paused": true, "exact": false,
    }));
    let tail: Vec<&str> = snap["liveTurn"].as_array().unwrap().iter().map(|e| e["t"].as_str().unwrap_or("")).collect();
    assert_eq!(tail, ["turnStarted", "compaction", "compaction"], "목록 · 사용량은 꼬리에 없다");
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::Exited { code: Some(0), reason: "exit" });
    }
    let stopped = attach(&a);
    want(&stopped);
    assert_eq!((&stopped["speed"]["live"], &stopped["speed"]["paused"]), (&json!(false), &json!(false)));
    // 다시 열기(다음 띄우기의 뜻)에도 지우지 않는다
    want(&open_cli(&a, "claude", &cwd, Value::Null).unwrap());
    // 새 턴이 서도 첫 속도 사건까지 지난 값을 둔다 — 새로 고침 · 다시 붙는 창에서도 속도 칸이 빠지지 않는다
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::TurnStarted { turn: None });
    }
    assert_eq!(attach(&a)["speed"], json!({
        "tokS": 54, "tokens": 27, "genMs": 500, "ttftMs": 800, "samples": [51, 57], "live": false, "paused": false, "exact": false,
    }));
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::TurnEnded {
            turn: None, outcome: crate::side_chat::event::Outcome::Ok, message: None,
            usage: Some(super::TurnUsage { input: 5000, cached: 4000, output: 3 }),
        });
    }
    assert_eq!(attach(&a)["lastUsage"], json!({"input": 5000, "cached": 4000, "output": 3}));
    let rows = handle("chat_tile_list", json!({}), 0).unwrap().to_string();
    assert!(!rows.contains("commands") && !rows.contains("lastCompaction"), "목록 줄은 그대로");
    handle("chat_tile_close", json!({ "chat": a }), 0).unwrap();
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

// ---------------------------------------------------------------------------
// 검토 · 목표 · 속도 · MCP 상태 (프로세스 없음 — 가짜 CLI 통합은 `live::chat_tile_codex_review_goal_tier_mcp` · `live::chat_tile_claude_mcp_status`)
// ---------------------------------------------------------------------------

fn review_op(chat: &str, epoch: u64, target: Value) -> Result<Value, super::super::ipc::WireError> {
    handle("chat_tile_review", json!({ "chat": chat, "epoch": epoch, "target": target }), 0)
}

fn goal_op(chat: &str, epoch: u64, action: &str, objective: Value, budget: Value) -> Result<Value, super::super::ipc::WireError> {
    handle("chat_tile_goal", json!({ "chat": chat, "epoch": epoch, "action": action, "objective": objective, "tokenBudget": budget }), 0)
}

fn tier_op(chat: &str, epoch: u64, tier: Value) -> Result<Value, super::super::ipc::WireError> {
    handle("chat_tile_set_tier", json!({ "chat": chat, "epoch": epoch, "tier": tier }), 0)
}

fn goal_ev(status: &'static str) -> Ev {
    Ev::Goal { goal: Some(crate::side_chat::event::GoalView { objective: "all tests pass".into(), status, tokens_used: 10, token_budget: Some(500000), seconds_used: 1, auto: true }) }
}

/// 꼴 · 지침 상한 → `[bad-review-target]`(표 앞 — 없는 항목이어도) · Claude → `[unsupported]` · 옛 세대 · 프로세스가 없으면 띄운다(같은 대화 · 사람 글 없음).
#[test]
fn chat_tile_review_rules() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("review");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let ghost = new_id(399);
    for bad in [
        json!({ "type": "baseBranch", "branch": "-x" }),
        json!({ "type": "baseBranch", "branch": "a..b" }),
        json!({ "type": "commit", "sha": "zz" }),
        json!({ "type": "custom", "instructions": "a".repeat(4097) }),
        json!({ "type": "nope" }),
        json!("uncommittedChanges"),
    ] {
        assert!(reason(review_op(&ghost, 0, bad.clone())).contains("[bad-review-target]"), "{bad}");
    }
    let claude = new_id(400);
    open_cli(&claude, "claude", &cwd, Value::Null).unwrap();
    assert!(reason(review_op(&claude, 0, json!({ "type": "uncommittedChanges" }))).contains("[unsupported]"));
    let codex = new_id(401);
    open_cli(&codex, "codex", &cwd, Value::Null).unwrap();
    assert!(reason(review_op(&codex, 5, json!({ "type": "uncommittedChanges" }))).contains("[stale-chat]"));
    super::note_argv_for_test(&[]);
    // 가짜 CLI 가 없어 띄우기는 실패하지만 실행 인자는 그 전에 적힌다 — 띄우려 했다
    let e = reason(review_op(&codex, 0, json!({ "type": "commit", "sha": "ea1dbc41" })));
    assert!(!e.contains("[not-started]") && !e.contains("[bad-review-target]"), "{e}");
    assert_eq!(super::argv_for_test().get(1).map(String::as_str), Some("app-server"));
    assert!(!super::argv_for_test().iter().any(|a| a.contains("service_tier") || a.contains("review")), "실행 인자에 검토 · 속도 없음");
    for id in [&claude, &codex] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 표 앞: 낱말 · 목표 글(빈 글 · 4000 글자 넘음 · 제어 문자) · 한도(없음 · 다섯 밖) · 멈춤 · 지우기 · 이어 하기에 글 · 한도 → 거절. Claude → `[unsupported]` ·
/// 목표 없이 멈춤 → `[no-goal]` · active 에 이어 하기 → `[no-goal]` · 턴 중 정하기 · 이어 하기 → `[turn-running]` · 프로세스 없는 멈춤 · 지우기 → `[not-started]` ·
/// 정하기 · 이어 하기는 띄운다.
#[test]
fn chat_tile_goal_rules() {
    use super::super::chat_proc;
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("goal");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let ghost = new_id(409);
    let ok_text = json!("모든 시험이 지날 때까지");
    for (action, objective, budget, want) in [
        ("start", ok_text.clone(), json!(500000), "[bad-goal]"),
        ("", Value::Null, Value::Null, "[bad-goal]"),
        ("set", Value::Null, json!(500000), "[bad-objective]"),
        ("set", json!("   "), json!(500000), "[bad-objective]"),
        ("set", json!("가".repeat(4001)), json!(500000), "[bad-objective]"),
        ("set", json!("a\u{1b}b"), json!(500000), "[bad-objective]"),
        ("set", ok_text.clone(), Value::Null, "[bad-budget]"),
        ("set", ok_text.clone(), json!(9999), "[bad-budget]"),
        ("set", ok_text.clone(), json!(50_000_001), "[bad-budget]"),
        ("set", ok_text.clone(), json!(300000), "[bad-budget]"),
        ("pause", ok_text.clone(), Value::Null, "[bad-goal]"),
        ("clear", Value::Null, json!(500000), "[bad-goal]"),
        ("resume", ok_text.clone(), json!(500000), "[bad-goal]"),
    ] {
        assert!(reason(goal_op(&ghost, 0, action, objective.clone(), budget.clone())).contains(want), "{action} {objective} {budget}: {want}");
    }
    assert!(reason(goal_op(&ghost, 0, "set", json!("가".repeat(4000)), json!(2_000_000))).contains("[session-gone]"), "4000 글자는 받는다 — 표에서 거절");
    let claude = new_id(410);
    open_cli(&claude, "claude", &cwd, Value::Null).unwrap();
    assert!(reason(goal_op(&claude, 0, "set", ok_text.clone(), json!(500000))).contains("[unsupported]"));
    assert!(reason(goal_op(&claude, 0, "pause", Value::Null, Value::Null)).contains("[unsupported]"));
    let codex = new_id(411);
    open_cli(&codex, "codex", &cwd, Value::Null).unwrap();
    assert!(reason(goal_op(&codex, 3, "pause", Value::Null, Value::Null)).contains("[stale-chat]"));
    for action in ["pause", "resume", "clear"] {
        assert!(reason(goal_op(&codex, 0, action, Value::Null, Value::Null)).contains("[no-goal]"), "{action}");
    }
    let chat = super::find(&codex).unwrap();
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, goal_ev("active"));
    }
    assert!(reason(goal_op(&codex, 0, "resume", Value::Null, Value::Null)).contains("[no-goal]"), "active 는 이어 하지 않는다");
    for action in ["pause", "clear"] {
        assert!(reason(goal_op(&codex, 0, action, Value::Null, Value::Null)).contains("[not-started]"), "{action}: 띄우지 않는다");
    }
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::TurnStarted { turn: Some("g1".into()) });
    }
    assert!(reason(goal_op(&codex, 0, "set", ok_text.clone(), json!(500000))).contains("[turn-running]"));
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::TurnEnded { usage: None, turn: Some("g1".into()), outcome: crate::side_chat::event::Outcome::Ok, message: None });
        chat_proc::push(&*chat, &mut st, goal_ev("budgetLimited"));
    }
    super::note_argv_for_test(&[]);
    let e = reason(goal_op(&codex, 0, "resume", Value::Null, Value::Null));
    assert!(!e.contains("[not-started]") && !e.contains("[no-goal]"), "한도에 닿은 목표의 이어 하기는 띄운다: {e}");
    assert!(!super::argv_for_test().is_empty());
    super::note_argv_for_test(&[]);
    let e = reason(goal_op(&codex, 0, "set", ok_text.clone(), json!(100000)));
    assert!(!e.contains("[not-started]"), "{e}");
    assert!(!super::argv_for_test().is_empty(), "정하기는 띄운다");
    // 목표 글은 로그에 없다
    let logs = super::super::log::CAPTURED.lock().unwrap().clone();
    assert!(!logs.iter().any(|l| l.contains("모든 시험이")), "목표 글이 로그에");
    for id in [&claude, &codex] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// `word_ok` 밖 · 33 바이트 → `[bad-tier]`(표 앞) · Claude 에 값 → `[unsupported]` · Claude 에 null → 받음 · 프로세스 없음 → `false` 와 표에 남음 ·
/// 열기의 `tier` 가 첫 값(Claude 는 버림 · 틀린 꼴은 `[bad-tier]`) · 실행 인자에는 싣지 않는다.
#[test]
fn chat_tile_tier_rules() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("tier");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let open_tier = |chat: &str, cli: &str, tier: Value| {
        handle("chat_tile_open", json!({ "chat": chat, "cli": cli, "model": "", "mode": { "kind": "fresh", "cwd": slash(&cwd) }, "window": "main", "tier": tier }), 0)
    };
    let ghost = new_id(419);
    for bad in [json!("a b"), json!("x".repeat(33)), json!("fast!")] {
        assert!(reason(tier_op(&ghost, 0, bad.clone())).contains("[bad-tier]"), "{bad}");
    }
    let codex = new_id(420);
    let snap = open_tier(&codex, "codex", json!("priority")).unwrap();
    assert_eq!((&snap["tier"], &snap["tiers"], &snap["goal"], &snap["mcpStatus"]), (&json!("priority"), &Value::Null, &Value::Null, &Value::Null));
    assert!(reason(open_tier(&new_id(421), "codex", json!("a b"))).contains("[bad-tier]"));
    assert_eq!(open_tier(&new_id(422), "claude", json!("priority")).unwrap()["tier"], Value::Null, "Claude 는 버린다");
    assert_eq!(open_tier(&codex, "codex", Value::Null).unwrap()["tier"], "priority", "null 은 지우지 않는다");
    assert_eq!(tier_op(&codex, 0, json!("x".repeat(32))).unwrap(), json!(false), "표에만");
    assert_eq!(attach(&codex)["tier"], "x".repeat(32));
    assert_eq!(tier_op(&codex, 0, json!("")).unwrap(), json!(false), "빈 값 = CLI 기본");
    assert_eq!(attach(&codex)["tier"], Value::Null);
    assert!(reason(tier_op(&codex, 9, json!("priority"))).contains("[stale-chat]"));
    let claude = new_id(423);
    open_cli(&claude, "claude", &cwd, Value::Null).unwrap();
    assert!(reason(tier_op(&claude, 0, json!("priority"))).contains("[unsupported]"));
    assert_eq!(tier_op(&claude, 0, Value::Null).unwrap(), json!(false));
    tier_op(&codex, 0, json!("priority")).unwrap();
    let _ = handle("chat_tile_send", json!({ "chat": codex, "epoch": 0, "text": "hi", "clientId": "c1" }), 0);
    assert!(!super::argv_for_test().iter().any(|a| a.contains("priority") || a.contains("service_tier")), "실행 인자에는 없다(턴 몸에만)");
    for id in [&codex, &claude, &new_id(422)] {
        let _ = handle("chat_tile_close", json!({ "chat": id }), 0);
    }
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 프로세스가 없으면 `false`(띄우지 않는다) · 스냅숏 줄의 표 둘은 서버가 얹는다(`aynx` = Aynx 세션 서버 이름 · `picked` = Aynx 가 실은 외부 서버).
#[test]
fn chat_tile_mcp_status_rules() {
    use crate::side_chat::event::McpRow;
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("mcpst");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let a = new_id(430);
    open_cli(&a, "codex", &cwd, Value::Null).unwrap();
    super::note_argv_for_test(&[]);
    assert_eq!(handle("chat_tile_mcp_status", json!({ "chat": a, "epoch": 0 }), 0).unwrap(), json!(false));
    assert!(super::argv_for_test().is_empty(), "띄우지 않는다");
    assert!(reason(handle("chat_tile_mcp_status", json!({ "chat": a, "epoch": 4 }), 0)).contains("[stale-chat]"));
    let aynx = crate::instance::mcp_name(crate::instance::DEV);
    let rows = [
        McpRow { name: aynx.into(), state: "connected", auth: Some("bearer"), tools: Some(14), scope: "config" },
        McpRow { name: "ext".into(), state: "needsAuth", auth: Some("oauth"), tools: None, scope: "config" },
        McpRow { name: "other".into(), state: "connecting", auth: None, tools: None, scope: "plugin" },
    ];
    let view = super::mcp_rows_view(&rows, aynx, &["ext".to_string()]);
    assert_eq!(view[0], json!({ "name": aynx, "state": "connected", "auth": "bearer", "tools": 14, "scope": "config", "aynx": true, "picked": false }));
    assert_eq!((&view[1]["aynx"], &view[1]["picked"]), (&json!(false), &json!(true)));
    assert_eq!((&view[2]["aynx"], &view[2]["picked"]), (&json!(false), &json!(false)));
    handle("chat_tile_close", json!({ "chat": a }), 0).unwrap();
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 설정 읽기 — 프로세스가 없으면 `false`(띄우지 않는다) · Codex 는 보낼 것이 없어 `false` · 옛 세대는 `[stale-chat]`.
#[test]
fn chat_tile_cli_settings_rules() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("cliset");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    super::note_argv_for_test(&[]);
    for (n, cli) in [(431, "claude"), (432, "codex")] {
        let a = new_id(n);
        open_cli(&a, cli, &cwd, Value::Null).unwrap();
        assert_eq!(handle("chat_tile_cli_settings", json!({ "chat": a, "epoch": 0 }), 0).unwrap(), json!(false), "{cli}");
        assert!(reason(handle("chat_tile_cli_settings", json!({ "chat": a, "epoch": 4 }), 0)).contains("[stale-chat]"), "{cli}");
        handle("chat_tile_close", json!({ "chat": a }), 0).unwrap();
    }
    assert!(super::argv_for_test().is_empty(), "띄우지 않는다");
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 사건 셋(`mcpStatus` · `goal` · `serviceTiers`)은 스냅숏 칸으로만 남고 지금 턴 꼬리에 없다 · 검토 표지는 꼬리에 남는다 · 다시 띄운 CLI 가 알린
/// 사람의 목표는 밖의 것으로 보이지 않는다 · 지워지면 칸도 비고 사람의 목표 표도 잊는다.
#[test]
fn chat_tile_snapshot_carries_stage7() {
    use super::super::chat_proc;
    use crate::side_chat::event::{McpRow, ReviewPhase, Tier};
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("snap7");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let a = new_id(440);
    let snap = open_cli(&a, "codex", &cwd, Value::Null).unwrap();
    assert_eq!((&snap["mcpStatus"], &snap["goal"], &snap["tiers"], &snap["tier"]), (&Value::Null, &Value::Null, &Value::Null, &Value::Null));
    assert_eq!(snap["cliModel"], Value::Null);
    let chat = super::find(&a).unwrap();
    let tiers = [("gpt-x".to_string(), vec![Tier { id: "priority".into(), name: "Fast".into(), description: "2x speed".into() }])].into_iter().collect();
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::McpServers { names: vec!["ext".into()] });
        chat_proc::push(&*chat, &mut st, Ev::TurnStarted { turn: Some("b".into()) });
        chat_proc::push(&*chat, &mut st, Ev::Review { phase: ReviewPhase::Started, label: "current changes".into(), text: None });
        let row = McpRow { name: "ext".into(), state: "connected", auth: None, tools: Some(2), scope: "config" };
        // 창에 내는 사건에도 스냅숏과 같은 표 둘 — 첫 풍선부터 보인다
        let aynx = McpRow { name: crate::instance::mcp_name(crate::instance::DEV).to_string(), ..row.clone() };
        let wire = super::ev_wire(&st, &Ev::McpStatus { servers: vec![row.clone(), aynx], source: "startup" });
        assert_eq!((&wire["t"], &wire["source"]), (&json!("mcpStatus"), &json!("startup")));
        assert_eq!(wire["servers"][0], json!({ "name": "ext", "state": "connected", "auth": null, "tools": 2, "scope": "config", "aynx": false, "picked": true }));
        assert_eq!((&wire["servers"][1]["aynx"], &wire["servers"][1]["picked"]), (&json!(true), &json!(false)));
        let other = Ev::TurnStarted { turn: Some("b".into()) };
        assert_eq!(super::ev_wire(&st, &other), json!(other), "그 밖 사건은 그대로");
        chat_proc::push(&*chat, &mut st, Ev::McpStatus { servers: vec![row], source: "startup" });
        chat_proc::push(&*chat, &mut st, goal_ev("active"));
        chat_proc::push(&*chat, &mut st, Ev::ServiceTiers { by_model: tiers, thread: Some("default".into()) });
        // 사람이 정한 목표(서버가 기억한 글) — 다시 띄운 CLI 의 알림은 출처가 없다
        st.goal_ours = Some("all tests pass".into());
        chat_proc::push(&*chat, &mut st, goal_ev("paused"));
    }
    {
        // 사람이 고른 모델이 없을 때 등급 표의 열쇠 — 다시 붙은 창이 칩 · 속도 줄을 잃지 않게
        let mut st = super::lock(&chat.st);
        let ready = |model: Option<&str>| Ev::Ready {
            cli: crate::side_chat::event::Cli::Codex,
            version: None,
            model: model.map(str::to_string),
            models: Vec::new(),
            efforts: Default::default(),
            conversation_id: None,
        };
        chat_proc::push(&*chat, &mut st, ready(Some("gpt-x")));
        chat_proc::push(&*chat, &mut st, ready(None));
    }
    let snap = attach(&a);
    assert_eq!(snap["cliModel"], "gpt-x", "모델을 알리지 않은 Ready 는 앞 값을 둔다");
    let tail: Vec<&str> = snap["liveTurn"].as_array().unwrap().iter().map(|e| e["t"].as_str().unwrap_or("")).collect();
    assert_eq!(tail, ["turnStarted", "review"], "MCP · 목표 · 속도는 꼬리에 없다");
    assert_eq!(
        snap["mcpStatus"],
        json!({ "source": "startup", "stale": false, "servers": [{ "name": "ext", "state": "connected", "auth": null, "tools": 2, "scope": "config", "aynx": false, "picked": true }] })
    );
    assert_eq!(snap["goal"], json!({ "objective": "all tests pass", "status": "paused", "tokensUsed": 10, "tokenBudget": 500000, "secondsUsed": 1, "auto": false }));
    assert_eq!(snap["tiers"], json!({ "byModel": { "gpt-x": [{ "id": "priority", "name": "Fast", "description": "2x speed" }] }, "thread": "default" }));
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::Goal { goal: None });
        assert_eq!(st.goal_ours, None, "지워지면 사람의 목표 표도 잊는다");
        st.goal_ours = None;
        chat_proc::push(&*chat, &mut st, goal_ev("active"));
    }
    assert_eq!(attach(&a)["goal"]["auto"], true, "밖에서 선 목표");
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::Exited { code: Some(0), reason: "exit" });
    }
    let snap = attach(&a);
    assert!(snap["mcpStatus"].is_object() && snap["goal"].is_object() && snap["tiers"].is_object(), "프로세스가 끝나도 남는다");
    let rows = handle("chat_tile_list", json!({}), 0).unwrap().to_string();
    assert!(!rows.contains("mcpStatus") && !rows.contains("tiers"), "목록 줄은 그대로");
    handle("chat_tile_close", json!({ "chat": a }), 0).unwrap();
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// CLI 기본(`cliDefault`)은 고른 모델이 없을 때 CLI 가 알린 값만 — 꼬리에 없다 · 사람이 모델을 고르면 지우고 그 뒤 알림은 받지 않는다 ·
/// 프로세스가 끝나면 지운다(다음 CLI 가 다시 알린다).
#[test]
fn chat_tile_cli_default_only_unpicked() {
    use super::super::chat_proc;
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("clidef");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let told = |m: &str, e: Option<&str>| Ev::CliDefault { model: m.into(), effort: e.map(str::to_string) };
    let a = new_id(450);
    assert_eq!(open_cli(&a, "codex", &cwd, Value::Null).unwrap()["cliDefault"], Value::Null, "CLI 를 띄우기 전");
    let chat = super::find(&a).unwrap();
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::TurnStarted { turn: Some("t".into()) });
        chat_proc::push(&*chat, &mut st, told("gpt-6.2-astra", Some("high")));
    }
    let snap = attach(&a);
    assert_eq!(snap["cliDefault"], json!({ "model": "gpt-6.2-astra", "effort": "high" }));
    assert!(!snap["liveTurn"].to_string().contains("cliDefault"), "꼬리에 없다");
    assert_eq!(handle("chat_tile_set_model", json!({ "chat": a, "epoch": 0, "model": "gpt-6.1-terra" }), 0).unwrap(), json!(false));
    assert_eq!(attach(&a)["cliDefault"], Value::Null, "고르면 지운다");
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, told("gpt-6.1-terra", Some("high")));
    }
    assert_eq!(attach(&a)["cliDefault"], Value::Null, "고른 모델이 있는 동안의 알림은 기본이 아니다");
    handle("chat_tile_close", json!({ "chat": a }), 0).unwrap();

    let b = new_id(451);
    open_cli(&b, "claude", &cwd, Value::Null).unwrap();
    let chat = super::find(&b).unwrap();
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, told("claude-fable-5-2", None));
    }
    assert_eq!(attach(&b)["cliDefault"], json!({ "model": "claude-fable-5-2", "effort": null }));
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::Exited { code: Some(0), reason: "exit" });
    }
    assert_eq!(attach(&b)["cliDefault"], Value::Null, "프로세스가 끝나면 모른다");
    handle("chat_tile_close", json!({ "chat": b }), 0).unwrap();
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 처음 모델 — 새 대화로 뜬 세대의 첫 `CliDefault` 만 배운다(고른 동안 · 이어 간 대화의 알림은 아니다) · 같은 모델의 강도는 늦게 채운다 ·
/// 고르기 · 되감기 · 프로세스 끝에도 남는다 · 사건 · 스냅숏에는 `defaultKnown` 참/거짓만 · 다음 띄우기는 이어 갈 대화에만 그 이름을 싣는다.
#[test]
fn chat_tile_first_model_memory() {
    use super::super::chat_proc;
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("firstm");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    super::note_argv_for_test(&[]);
    let told = |m: &str, e: Option<&str>| Ev::CliDefault { model: m.into(), effort: e.map(str::to_string) };
    let conv = "11111111-2222-4333-8444-0000000000a1";
    let a = new_id(460);
    open_cli(&a, "claude", &cwd, Value::Null).unwrap();
    let chat = super::find(&a).unwrap();
    {
        let mut st = super::lock(&chat.st);
        // 이어 간 대화의 알림 — 그 대화의 마지막 모델이다
        chat_proc::push(&*chat, &mut st, told("claude-haiku-5-5", None));
        assert_eq!(st.first, None);
        // 새 대화로 뜬 세대
        st.first_learn = true;
        st.model = "sonnet".into();
        chat_proc::push(&*chat, &mut st, told("claude-sonnet-5-5", None));
        assert_eq!(st.first, None, "고른 동안의 알림은 기본이 아니다");
        st.model.clear();
        chat_proc::push(&*chat, &mut st, told("claude-fable-5-2", None));
        let wire = super::ev_wire(&st, &told("claude-fable-5-2", None));
        assert_eq!(wire, json!({ "t": "cliDefault", "model": "claude-fable-5-2", "effort": null, "defaultKnown": true }));
        chat_proc::push(&*chat, &mut st, told("claude-fable-5-2", Some("high")));
        chat_proc::push(&*chat, &mut st, told("claude-haiku-5-5", Some("low")));
        assert_eq!(st.first, Some(("claude-fable-5-2".into(), Some("high".into()))), "처음 값은 덮지 않는다 · 강도만 늦게");
        st.conversation = Some(conv.into());
        st.model = "haiku".into();
        chat_proc::push(&*chat, &mut st, Ev::Exited { code: Some(0), reason: "exit" });
    }
    let snap = attach(&a);
    assert_eq!((&snap["defaultKnown"], &snap["cliDefault"], &snap["model"]), (&json!(true), &Value::Null, &json!("haiku")), "프로세스가 끝나도");
    assert!(!snap.to_string().contains("claude-fable-5-2"), "처음 모델 이름은 스냅숏에 없다(참/거짓만)");
    // 다음 띄우기 — 고르지 않았으면 이어 갈 대화에 그 이름을 싣는다(고른 값이 있으면 고른 값)
    let argv = |chat: &std::sync::Arc<super::ChatTile>| {
        let st = super::lock(&chat.st);
        let proc = super::super::chat_proc::ProcId::next();
        let l = super::launch::prepare(&chat.id, &st, proc).unwrap();
        drop(l);
        crate::chat_token::revoke(&chat.id, proc);
        let argv = super::argv_for_test();
        argv.iter().position(|x| x == "--model").map(|i| argv[i + 1].clone())
    };
    assert_eq!(argv(&chat).as_deref(), Some("haiku"));
    assert_eq!(handle("chat_tile_set_model", json!({ "chat": a, "epoch": 0, "model": "" }), 0).unwrap(), json!(false));
    assert_eq!(attach(&a)["model"], "");
    assert_eq!(argv(&chat).as_deref(), Some("claude-fable-5-2"));
    super::lock(&chat.st).conversation = None;
    assert_eq!(argv(&chat), None, "새 대화에는 싣지 않는다");
    handle("chat_tile_close", json!({ "chat": a }), 0).unwrap();
    // 새 항목(`/clear` · CLI 바꾸기 = 새 id)은 모른다
    let b = new_id(461);
    assert_eq!(open_cli(&b, "claude", &cwd, Value::Null).unwrap()["defaultKnown"], false);
    handle("chat_tile_close", json!({ "chat": b }), 0).unwrap();
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 처음 값을 덮지 않는다 — 같은 모델의 빈 강도만 채운다.
#[test]
fn chat_tile_learn_first_keeps_the_first() {
    let mut f = None;
    super::learn_first(&mut f, "gpt-x", None);
    super::learn_first(&mut f, "gpt-x", Some("low"));
    super::learn_first(&mut f, "gpt-x", Some("high"));
    super::learn_first(&mut f, "gpt-y", Some("max"));
    assert_eq!(f, Some(("gpt-x".to_string(), Some("low".to_string()))));
}

// ---------------------------------------------------------------------------
// 되감기
// ---------------------------------------------------------------------------

pub(super) const U1: &str = "30b5bc5c-33b6-47d1-802c-c06d0d28a93a";
pub(super) const U2: &str = "9a573fe1-b87b-42a1-ab8f-77acc245e7d1";

/// 가짜 Claude 기록(`<루트>/proj-dir/<대화>.jsonl`) — 사람 말 줄마다 uuid · 답 한 줄씩.
pub(super) fn claude_record(root: &Path, conv: &str, cwd: &Path, said: &[(&str, &str)]) {
    let dir = root.join("proj-dir");
    std::fs::create_dir_all(&dir).unwrap();
    let cwd = cwd.to_string_lossy();
    let mut body = String::new();
    let mut parent = Value::Null;
    for (i, (uuid, text)) in said.iter().enumerate() {
        let reply = format!("{:08x}-0000-4000-8000-00000000000{i}", 0xabcdu32);
        body += &(json!({ "type": "user", "uuid": uuid, "parentUuid": parent, "cwd": cwd, "sessionId": conv, "entrypoint": "sdk-cli",
            "timestamp": "2026-11-28T01:00:00.000Z", "message": { "role": "user", "content": text } })
        .to_string()
            + "\n");
        body += &(json!({ "type": "assistant", "uuid": reply, "parentUuid": uuid, "cwd": cwd, "timestamp": "2026-11-28T01:00:01.000Z",
            "message": { "model": "claude-haiku", "content": [{ "type": "text", "text": "ok" }] } })
        .to_string()
            + "\n");
        parent = json!(reply);
    }
    std::fs::write(dir.join(format!("{conv}.jsonl")), body).unwrap();
}

fn rewind_op(chat: &str, epoch: u64, anchor: &str, scope: &str, dry: bool) -> Result<Value, super::super::ipc::WireError> {
    handle("chat_tile_rewind", json!({ "chat": chat, "epoch": epoch, "anchor": anchor, "scope": scope, "dryRun": dry }), 0)
}

/// 몸 판정은 표 앞(`[bad-anchor]` → `[bad-scope]`) · 옛 세대 · 틀린 종류 · 대화 없음 · 그 CLI 가 못 하는 범위 · 실행 + 프로세스 없음 → `[not-started]`
/// (띄우지 않는다) · Claude 기준점은 기록의 현재 갈래 사람 줄만. (미리 보기 · 실행 · 턴 중은 가짜 CLI 통합 `chat_tile_rewind_needs_preview`.)
#[test]
fn chat_tile_rewind_rules() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("rewind-rules");
    let cwd = root.join("work");
    let convs = root.join("convs");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &convs);
    super::set_enabled_for_test(Some(true));
    let gone = new_id(499);
    assert!(reason(rewind_op(&gone, 0, "x", "all", true)).contains("[bad-anchor]"), "표 앞 · 기준점 먼저");
    assert!(reason(rewind_op(&gone, 0, "30B5BC5C-33B6-47D1-802C-C06D0D28A93A;", "files", true)).contains("[bad-anchor]"));
    for bad in ["all", "", "Files", "files "] {
        assert!(reason(rewind_op(&gone, 0, U1, bad, true)).contains("[bad-scope]"), "{bad:?}");
    }
    assert!(reason(rewind_op(&gone, 0, U1, "both", true)).contains("[session-gone]"), "both 는 낱말이다");
    assert!(reason(rewind_op("pc-0001", 0, U1, "files", true)).contains("[wrong-chat-kind]"));
    assert!(handle("chat_tile_rewind", json!({ "chat": gone, "epoch": 0, "anchor": U1, "scope": "files" }), 0).is_err(), "dryRun 은 칸이 있어야 한다");
    let a = new_id(400);
    open_cli(&a, "claude", &cwd, Value::Null).unwrap();
    super::note_argv_for_test(&[]);
    assert!(reason(rewind_op(&a, 0, U1, "files", true)).contains("[nothing-to-rewind]"));
    assert!(reason(rewind_op(&a, 9, U1, "files", true)).contains("[stale-chat]"));
    let conv = format!("4d4d4d4d-0000-4000-8000-{:012x}", std::process::id());
    super::find(&a).map(|c| super::lock(&c.st).conversation = Some(conv.clone())).unwrap();
    assert!(reason(rewind_op(&a, 0, U1, "files", false)).contains("[bad-anchor]"), "기록이 없다");
    claude_record(&convs, &conv, &cwd, &[(U1, "hello"), (U2, "again")]);
    for scope in ["files", "conversation", "both"] {
        assert!(reason(rewind_op(&a, 0, U1, scope, false)).contains("[not-started]"), "{scope}");
    }
    assert!(reason(rewind_op(&a, 0, "deadbeef-0000-4000-8000-000000000000", "files", false)).contains("[bad-anchor]"), "기록에 없는 줄");
    assert!(super::argv_for_test().is_empty(), "거절은 띄우지 않는다");
    assert!(!root.join(".run").exists());
    let c = new_id(401);
    open_cli(&c, "codex", &cwd, Value::Null).unwrap();
    super::find(&c).map(|x| super::lock(&x.st).conversation = Some("01a30000-0000-7000-8000-00000000000c".into())).unwrap();
    for scope in ["files", "both"] {
        assert!(reason(rewind_op(&c, 0, U1, scope, true)).contains("[unsupported]"), "Codex + {scope}");
    }
    assert!(reason(rewind_op(&c, 0, U1, "conversation", false)).contains("[not-started]"), "Codex 는 기록을 보지 않는다(CLI 가 판정)");
    // 판정 순서
    let src = src();
    let body = body_of(&src, "fn op_rewind(");
    let at = |s: &str| body.find(s).unwrap_or_else(|| panic!("{s}"));
    assert!(at("\"bad-anchor\", \"the rewind anchor") < at("\"bad-scope\"") && at("\"bad-scope\"") < at("find(&b.chat)?"));
    assert!(at("rewind_checks(&mut st, b.epoch, scope)?") < at("claude_last_seen("));
    assert!(at("claude_last_seen(") < at("if !b.dry_run {") && at("\"not-started\"") < at("\"preview-first\""));
    assert!(at("\"preview-first\"") < at(".encode_rewind("));
    let checks = body_of(&src, "fn rewind_checks(");
    let at = |s: &str| checks.find(s).unwrap_or_else(|| panic!("{s}"));
    assert!(at("check_epoch(") < at("scope_ok(") && at("scope_ok(") < at("\"nothing-to-rewind\""));
    assert!(at("\"nothing-to-rewind\"") < at("\"turn-running\"") && at("\"turn-running\"") < at("\"rewind-running\""));
    assert!(checks.contains("st.core.status() == Status::Running || st.core.has_pending()"), "권한 카드가 떠 있어도");
    // 로그 — 기준점 · 경로 · CLI 글은 남기지 않는다
    for line in src.lines().filter(|l| l.contains("log::line(") && l.contains("rewind")) {
        assert!(!line.contains("anchor") && !line.contains("error") && !line.contains("files"), "{line}");
    }
    for id in [&a, &c] {
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 스냅숏 `rewind` · `rewindGen` — 처음엔 `null` · `0` · 캡 사건 뒤 그 값 · 대화 되감기가 끝날 때마다 +1(맥락 · 마지막 압축을 비운다) · 파일만이면 그대로 ·
/// 지금 턴 꼬리에는 되감기 사건이 없다 · 프로세스 끝에 미리 보기를 잊는다.
#[test]
fn chat_tile_rewind_snapshot_and_gen() {
    use super::super::chat_proc;
    use crate::side_chat::event::{rewind_ev, RewindMore, RewindPhase};
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("rewind-snap");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let a = new_id(410);
    let snap = open_cli(&a, "claude", &cwd, Value::Null).unwrap();
    assert_eq!((&snap["rewind"], &snap["rewindGen"]), (&Value::Null, &json!(0)));
    let chat = super::find(&a).unwrap();
    let done = |scope: &'static str| rewind_ev(RewindPhase::Done, U1, scope, true, RewindMore::default());
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::TurnStarted { turn: None });
        chat_proc::push(&*chat, &mut st, Ev::RewindCaps { files: true, conversation: false });
        chat_proc::push(&*chat, &mut st, Ev::ContextUsage { used: 100, window: None, source: "turn" });
        chat_proc::push(&*chat, &mut st, rewind_ev(RewindPhase::Preview, U1, "files", true, RewindMore::default()));
        assert!(st.rewind_ok.is_some());
        chat_proc::push(&*chat, &mut st, done("files"));
        assert!(st.rewind_ok.is_none() && st.rewinding.is_none());
    }
    let snap = attach(&a);
    assert_eq!((&snap["rewind"], &snap["rewindGen"]), (&json!({ "files": true, "conversation": false }), &json!(0)));
    assert_eq!(snap["context"]["used"], 100, "파일만 — 맥락은 그대로");
    let tail = snap["liveTurn"].to_string();
    assert!(!tail.contains("rewind"), "꼬리에 없다: {tail}");
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, Ev::Compaction { phase: crate::side_chat::event::CompactPhase::Done, trigger: None, pre_tokens: Some(9), post_tokens: Some(1) });
        chat_proc::push(&*chat, &mut st, done("conversation"));
        chat_proc::push(&*chat, &mut st, done("both"));
        chat_proc::push(&*chat, &mut st, rewind_ev(RewindPhase::Failed, U1, "conversation", false, RewindMore::default()));
    }
    let snap = attach(&a);
    assert_eq!((&snap["rewindGen"], &snap["context"], &snap["lastCompaction"]), (&json!(2), &Value::Null, &Value::Null));
    {
        let mut st = super::lock(&chat.st);
        chat_proc::push(&*chat, &mut st, rewind_ev(RewindPhase::Preview, U1, "files", true, RewindMore::default()));
        assert!(st.rewind_ok.is_some());
        chat_proc::push(&*chat, &mut st, rewind_ev(RewindPhase::Preview, U1, "files", false, RewindMore::default()));
        assert!(st.rewind_ok.is_none(), "can:false 미리 보기는 실행을 열지 않는다");
        chat_proc::push(&*chat, &mut st, rewind_ev(RewindPhase::Preview, U1, "files", true, RewindMore::default()));
        chat_proc::push(&*chat, &mut st, Ev::Exited { code: Some(0), reason: "exit" });
        assert!(st.rewind_ok.is_none(), "프로세스 끝");
    }
    assert_eq!(attach(&a)["rewind"], json!({ "files": true, "conversation": false }), "캡은 프로세스가 끝나도 남는다");
    let rows = handle("chat_tile_list", json!({}), 0).unwrap().to_string();
    assert!(!rows.contains("rewind"), "목록 줄은 그대로");
    handle("chat_tile_close", json!({ "chat": a }), 0).unwrap();
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 압축 경계 앞 기준점의 대화 거절만 `before_compact` 로 — 파일 쪽 · 다른 거절 · 경계 뒤는 그대로. 표지를 기다리는 길은 읽기만 한다.
#[test]
fn chat_tile_rewind_before_compact_and_mark_watch() {
    use super::failure_word;
    assert_eq!(failure_word(true, "conversation", "stale_target"), Some("before_compact"));
    assert_eq!(failure_word(true, "both", "target_not_found"), Some("before_compact"));
    assert_eq!(failure_word(true, "files", "stale_target"), None);
    assert_eq!(failure_word(true, "conversation", "turn_running"), None);
    assert_eq!(failure_word(false, "conversation", "stale_target"), None);
    let src = src();
    assert!(body_of(&src, "fn shape(").contains("failure_word(before_compact, scope, e)"));
    let watch = body_of(&src, "fn watch_marker(");
    for bad in [".encode_", "chat_proc::apply(", "adapter(", "op_rewind("] {
        assert!(!watch.contains(bad), "표지 기다림은 CLI 에 보내지 않는다: {bad}");
    }
    assert!(watch.contains("mark.seen()") && watch.contains("mark.pace()"));
    let seen = body_of(&src, "fn seen(");
    assert!(seen.contains("claude_marked_since(path, *from)") && seen.contains("record::marked_since("));
    assert!(body_of(&src, "fn pace(").contains("MARK_WAIT"));
}

/// Claude 채팅 타일만 체크포인트 환경을 싣는다 — Codex 타일 · 사이드 채팅 · 프로듀서 · 헤드리스 턴은 아니다. 그 글자는 `launch.rs` 밖에 없다.
#[test]
fn chat_tile_claude_env_has_checkpointing() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("ckpt");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let name = super::launch::CLAUDE_CHECKPOINT_ENV;
    assert_eq!(name, "CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING");
    // 이 시험을 돌리는 환경(예: Claude Code 안)에 같은 변수가 이미 있을 수 있다 — Codex 는 바깥 값을 그대로 물려받을 뿐 더하지 않는다
    let outer = std::env::var(name).ok();
    for (cli, want) in [("claude", true), ("codex", false)] {
        let id = new_id(if want { 420 } else { 421 });
        open_cli(&id, cli, &cwd, Value::Null).unwrap();
        let chat = super::find(&id).unwrap();
        let st = super::lock(&chat.st);
        let proc = super::super::chat_proc::ProcId::next();
        let l = super::launch::prepare(&chat.id, &st, proc).unwrap();
        let got: Vec<&str> = l.env.iter().filter(|(k, _)| k == name).map(|(_, v)| v.as_str()).collect();
        if want {
            assert_eq!(got, ["1"], "{cli}");
        } else {
            assert_eq!(got, outer.as_deref().into_iter().collect::<Vec<_>>(), "{cli} 는 싣지 않는다");
        }
        drop(l);
        drop(st);
        crate::chat_token::revoke(&id, proc);
        handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    }
    for (name_, s) in sources_under("src") {
        let exempt = name_.ends_with("server/chat_tile/launch.rs") || name_.ends_with("server/chat_tile/tests.rs")
            || name_.ends_with("server/chat_tile/tests_remote.rs")
            || name_.ends_with("side_chat/tests.rs");
        if !exempt {
            assert!(!s.contains("CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING"), "{name_}");
        }
    }
    assert_eq!(launch_src().matches("CLAUDE_CHECKPOINT_ENV").count(), 4, "상수 · 머리말 · 싣는 줄(로컬 · 원격)");
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// Claude 채팅 타일은 앱 첨부 자리를 `--add-dir` 로 싣는다 — 새 대화 · 이어 가기 같게, 폴더는 지금 만든다. 자리를 못 만들면 인자 없이 뜬다.
/// Codex 타일에는 없다.
#[test]
fn chat_tile_claude_adds_attachment_dir() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("adddir");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    fake_no_cli(&root, &root.join("convs"));
    super::set_enabled_for_test(Some(true));
    let att = root.join("attachments");
    let added = |id: &str, conv: Option<&str>| {
        let chat = super::find(id).unwrap();
        let mut st = super::lock(&chat.st);
        st.conversation = conv.map(str::to_string);
        let proc = super::super::chat_proc::ProcId::next();
        super::note_argv_for_test(&[]);
        let l = super::launch::prepare(&chat.id, &st, proc).unwrap();
        drop(l);
        crate::chat_token::revoke(id, proc);
        let argv = super::argv_for_test();
        assert!(!argv.is_empty());
        argv.iter().position(|x| x == "--add-dir").map(|i| argv[i + 1].clone())
    };
    let a = new_id(470);
    open_cli(&a, "claude", &cwd, Value::Null).unwrap();
    assert!(!att.exists());
    let want = super::super::side_chat::plain_path(&std::fs::canonicalize(root.clone()).unwrap().join("attachments"));
    assert_eq!(added(&a, None).as_deref(), Some(want.as_str()), "새 대화");
    assert!(att.is_dir(), "폴더를 지금 만든다");
    assert_eq!(added(&a, Some("11111111-2222-4333-8444-0000000000c1")).as_deref(), Some(want.as_str()), "이어 가기");
    // 자리에 파일이 있어 폴더를 못 만들면 허용 없이 그대로 뜬다
    std::fs::remove_dir_all(&att).unwrap();
    std::fs::write(&att, "x").unwrap();
    assert_eq!(super::launch::attach_dir(&att), None);
    assert_eq!(added(&a, None), None, "자리를 못 만들면 인자 없음");
    handle("chat_tile_close", json!({ "chat": a }), 0).unwrap();
    std::fs::remove_file(&att).unwrap();
    let b = new_id(471);
    open_cli(&b, "codex", &cwd, Value::Null).unwrap();
    assert_eq!(added(&b, None), None, "Codex 에는 없다");
    assert!(!att.exists(), "Codex 는 자리를 만들지도 않는다");
    handle("chat_tile_close", json!({ "chat": b }), 0).unwrap();
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 되감기를 부르는 길은 사람 op 하나 — MCP · 오케스트레이션 · 프로듀서 · 사이드 채팅 · 메신저 다리는 그 op · 메서드를 모른다.
#[test]
fn chat_tile_rewind_has_no_other_caller() {
    for dir in ["src/mcp", "src/orchestration", "src/server/producer", "src/server/messenger_bridge"] {
        for (name, s) in sources_under(dir) {
            assert!(!s.contains("chat_tile_rewind") && !s.contains("encode_rewind"), "{name}");
        }
    }
    for f in ["src/mcp.rs", "src/orchestration.rs", "src/server/side_chat.rs", "src/server/messenger_bridge.rs", "src/server/orchestration_proxy.rs", "src/server/producer_proxy.rs"] {
        let s = std::fs::read_to_string(f).unwrap();
        assert!(!s.contains("chat_tile_rewind") && !s.contains("encode_rewind"), "{f}");
    }
    let src = src();
    assert_eq!(src.matches(".encode_rewind(").count(), 1);
    assert!(src.contains("\"chat_tile_rewind\" => op_rewind(body(b)?)"));
    // 몸은 기준점 · 범위 · 미리 보기 여부뿐
    let body = body_of(&src, "struct RewindBody {");
    for want in ["chat: String,", "epoch: u64,", "anchor: String,", "scope: String,", "dry_run: bool,"] {
        assert!(body.contains(want), "{want}");
    }
    assert_eq!(body.matches(": ").count(), 5, "{body}");
}

/// agy 채팅 타일의 실행 재료 — `[ai] mcp_sessions_enabled` · `mcp_sessions_agents` 가 모두 허용하면(기본 켬 · 생략) 세션 서버를 세션 열기 줄에 싣고 `--process-per-session` 을 단다 ·
/// 전역 스위치를 끄거나 대상 목록에서 agy 를 빼면 토큰을 뽑지 않는다.
/// 외부 MCP(12-02)는 Claude · Codex 와 같은 고르기 · 준비 — 대상 없음(모두)은 실리고 · 다른 에이전트만 고른 것은 빠지고 · 볼트가 잠겨 못 준비한
/// 비밀 값 서버는 빼고 `mcp-locked`. 외부 HTTP 가 있으니 `--process-per-session` 은 늘 달린다.
#[test]
fn chat_tile_agy_launch_carries_the_session_server_by_sessions_prefs() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let root = scratch("agymcp-prep");
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let ext = |v: Value| serde_json::from_value::<crate::agent_mcp::McpServer>(v).unwrap();
    super::set_fake_for_test(Some(FakeCli {
        exe: "no-such-cli.exe".into(),
        args: Vec::new(),
        env: Vec::new(),
        root: root.clone(),
        mcp_port: Some(1),
        conv_roots: Vec::new(),
        servers: vec![
            ext(json!({ "name": "ext-one", "enabled": true, "transport": "http", "url": "http://127.0.0.1:9/mcp" })),
            ext(json!({ "name": "claude-only", "enabled": true, "agents": ["claude", "codex"], "transport": "stdio", "command": "node" })),
            ext(json!({ "name": "secret", "enabled": true, "agents": ["agy"], "transport": "stdio", "command": "node",
                "env": [{ "name": "TOKEN", "secret_ref": "global/x/TOKEN:ref" }] })),
        ],
    }));
    super::set_enabled_for_test(Some(true));
    let id = new_id(291);
    open_cli(&id, "agy", &cwd, Value::Null).unwrap();
    let name = crate::instance::mcp_name(crate::instance::DEV);
    let prefs = |on: Option<bool>, agents: Option<Vec<String>>| crate::settings::AiPrefs { mcp_sessions_enabled: on, mcp_sessions_agents: agents, ..Default::default() };
    for (p, want) in [
        (None, true),
        (Some(prefs(None, None)), true),
        (Some(prefs(Some(true), Some(vec!["agy".into()]))), true),
        (Some(prefs(Some(true), Some(vec!["claude".into()]))), false),
        (Some(prefs(Some(true), Some(vec!["claude".into(), "codex".into()]))), false),
        (Some(prefs(Some(false), None)), false),
        (Some(prefs(Some(false), Some(vec!["agy".into()]))), false),
    ] {
        *super::lock(&super::launch::TEST_PREFS) = p;
        let chat = super::find(&id).unwrap();
        let st = super::lock(&chat.st);
        let proc = super::super::chat_proc::ProcId::next();
        super::note_argv_for_test(&[]);
        let mut l = super::launch::prepare(&chat.id, &st, proc).unwrap();
        drop(st);
        let argv = super::argv_for_test();
        assert!(argv.iter().any(|a| a == "--process-per-session"), "{argv:?}");
        assert!(matches!(&l.notices[0], crate::side_chat::Ev::McpServers { names } if names == &["ext-one"]), "{:?}", l.notices);
        assert!(l.notices.iter().any(|n| matches!(n, crate::side_chat::Ev::Notice { code: "mcp-locked", detail: Some(d) } if d == "secret")), "{:?}", l.notices);
        // 어댑터가 짓는 세션 열기 줄
        let init = l.adapter.handshake();
        let mut first: Value = serde_json::from_str(include_str!("../../side_chat/fixtures/agy-1.5.21-handshake.jsonl").lines().next().unwrap()).unwrap();
        first["id"] = serde_json::from_str::<Value>(&init[0]).unwrap()["id"].clone();
        let s = l.adapter.on_line(&first.to_string());
        let open: Value = serde_json::from_str(&s.stdin[0]).unwrap();
        let servers = open["params"]["mcpServers"].as_array().unwrap().clone();
        let env_has_token = l.env.iter().any(|(k, _)| k == crate::tile_env::MCP_TOKEN_ENV);
        drop(l);
        assert!(!env_has_token, "agy 는 환경으로 받지 않는다");
        let last = servers.last().unwrap();
        assert_eq!(last, &json!({ "type": "http", "name": "ext-one", "url": "http://127.0.0.1:9/mcp", "headers": [] }), "외부 서버는 Aynx 뒤");
        if want {
            assert_eq!(servers.len(), 2, "{servers:?}");
            assert_eq!((servers[0]["type"].as_str(), servers[0]["name"].as_str(), servers[0]["url"].as_str()), (Some("http"), Some(name), Some("http://127.0.0.1:1/mcp")));
            let bearer = servers[0]["headers"][0]["value"].as_str().unwrap().to_string();
            assert_eq!(servers[0]["headers"][0]["name"], "Authorization");
            assert!(matches!(
                crate::chat_token::authenticate(Some(&bearer)),
                Some(crate::chat_token::Auth::Chat { kind: crate::chat_token::ChatKind::Tile, proc: p, .. }) if p == proc
            ));
            crate::chat_token::revoke(&id, proc);
            assert!(crate::chat_token::authenticate(Some(&bearer)).is_none());
        } else {
            assert_eq!(servers.len(), 1, "{servers:?}");
            assert!(!crate::chat_token::revoke(&id, proc), "끄면 토큰을 뽑지 않는다");
        }
    }
    *super::lock(&super::launch::TEST_PREFS) = None;
    handle("chat_tile_close", json!({ "chat": id }), 0).unwrap();
    super::set_fake_for_test(None);
    super::set_enabled_for_test(None);
    let _ = std::fs::remove_dir_all(&root);
}

/// 설정 판정 — agy 채팅 타일도 전역 스위치와 대상 목록(`mcp_sessions_agents`)을 따른다. 터미널 모양 판정(`mcp_agent`)과 Claude · Codex 의 판정은 그대로.
#[test]
fn chat_tile_agy_pref_follows_sessions_enabled_and_agents() {
    use crate::agent_mcp::chat_tile_pref_on;
    let p = |on: Option<bool>, agents: Option<&[&str]>| crate::settings::AiPrefs {
        mcp_sessions_enabled: on,
        mcp_sessions_agents: agents.map(|a| a.iter().map(|s| s.to_string()).collect()),
        ..Default::default()
    };
    assert!(chat_tile_pref_on("agy", &p(None, None)));
    assert!(chat_tile_pref_on("agy", &p(Some(true), Some(&["agy"]))));
    assert!(chat_tile_pref_on("agy", &p(Some(true), Some(&["claude", "agy"]))));
    assert!(!chat_tile_pref_on("agy", &p(Some(true), Some(&["claude"]))));
    assert!(!chat_tile_pref_on("agy", &p(Some(true), Some(&["claude", "codex"]))));
    assert!(!chat_tile_pref_on("agy", &p(Some(true), Some(&[]))));
    assert!(!chat_tile_pref_on("agy", &p(Some(false), Some(&["agy"]))));
    assert!(!crate::agent_args::mcp_agent("agy"), "터미널 모양은 그대로 MCP 없음");
    assert!(chat_tile_pref_on("claude", &p(None, None)) && !chat_tile_pref_on("claude", &p(Some(true), Some(&["codex"]))));
    assert!(!chat_tile_pref_on("codex", &p(Some(false), None)));
    assert!(!chat_tile_pref_on("npm", &p(None, None)));
}

// ---------------------------------------------------------------------------
// 가짜 채팅 타일 CLI — Codex app-server · Claude stream-json 의 7단계 줄(검토 · 목표 · MCP 상태 · 속도). 값 자리는 `SECRET-S7-…` 표지.
// ---------------------------------------------------------------------------

/// `codex` | `claude` | `agy` — 이 환경이 있을 때만 [`fake_tile_cli`] 가 그 CLI 로 돈다.
pub(in crate::server) const TILE_FAKE_ENV: &str = "AYNX_TEST_CHAT_TILE_FAKE";
pub(in crate::server) const TILE_FAKE_TEST: &str = "server::chat_tile::tests::fake_tile_cli";
const FAKE_THREAD: &str = "01a00000-0000-7000-8000-0000000000f1";

#[test]
fn fake_tile_cli() {
    match std::env::var(TILE_FAKE_ENV).as_deref() {
        Ok("codex") => std::process::exit(fake_codex()),
        Ok("claude") => std::process::exit(fake_claude()),
        Ok("agy") => std::process::exit(fake_agy()),
        _ => {}
    }
}

/// 가짜 agy — 실측 악수 두 줄(요청 id 만 바꿈) · 글마다 글 한 조각과 끝 답 · 글 `die` 는 끝 코드 3 ·
/// 마지막 줄 `perm <도구 이름> <kind>` 는 실측 꼴의 권한 요청 하나를 내고 그 답이 오면 턴을 끝낸다.
fn fake_agy() -> i32 {
    use std::io::BufRead;
    let hs: Vec<&str> = include_str!("../../side_chat/fixtures/agy-1.5.21-handshake.jsonl").lines().filter(|l| !l.trim().is_empty()).collect();
    let ask = include_str!("../../side_chat/fixtures/agy-1.5.21-mcp-permission.jsonl").lines().find(|l| l.contains("session/request_permission")).unwrap();
    let (mut n, mut held) = (0u32, None::<(Value, Value, Value)>);
    let end = |sid: &Value, id: &Value| {
        fake_out(&json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "sessionId": sid,
            "update": { "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "ok" } } } }));
        fake_out(&json!({ "jsonrpc": "2.0", "id": id, "result": { "stopReason": "end_turn" } }));
    };
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        fake_log(&line);
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        if v.get("result").is_some() && held.as_ref().is_some_and(|(p, _, _)| *p == v["id"]) {
            let (_, sid, id) = held.take().unwrap();
            end(&sid, &id);
            continue;
        }
        let answer = |fixture: &str| {
            let mut r: Value = serde_json::from_str(fixture).unwrap();
            r["id"] = v["id"].clone();
            fake_out(&r);
        };
        match v["method"].as_str().unwrap_or("") {
            "initialize" => answer(hs[0]),
            "session/new" => answer(hs[1]),
            "session/prompt" => {
                let text = v["params"]["prompt"][0]["text"].as_str().unwrap_or("");
                if text == "die" {
                    return 3;
                }
                if let Some((name, kind)) = text.lines().last().and_then(|l| l.strip_prefix("perm ")).and_then(|r| r.split_once(' ')) {
                    n += 1;
                    let mut r: Value = serde_json::from_str(ask).unwrap();
                    r["id"] = json!(format!("jetski-acp-front:{}", 100 + n));
                    r["params"]["toolCall"]["name"] = json!(name);
                    r["params"]["toolCall"]["kind"] = json!(kind);
                    fake_out(&r);
                    held = Some((r["id"].clone(), v["params"]["sessionId"].clone(), v["id"].clone()));
                    continue;
                }
                end(&v["params"]["sessionId"], &v["id"]);
            }
            _ => {}
        }
    }
    0
}

fn fake_out(v: &Value) {
    use std::io::Write;
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{v}");
    let _ = out.flush();
}

/// 받은 줄을 그대로 적는다(`STDIN_LOG_ENV`).
fn fake_log(line: &str) {
    use std::io::Write;
    if let Some(p) = std::env::var_os(super::super::tests_side_chat::STDIN_LOG_ENV) {
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
            let _ = writeln!(f, "{line}");
        }
    }
}

/// 가짜 Codex — 글 `hold` 는 끊기를 기다리는 턴 · `die` 는 끝 코드 3 · `bg` 는 하위 에이전트 · 백그라운드 터미널을 남기는 턴([`fake_codex_bg`]) · 그 밖은 곧 끝나는 턴. 검토는 실측 꼴(답 A · `turn/started` B · 끝 A) ·
/// 목표를 active 로 놓으면 사람 글 없는 턴이 곧 서서 끊기를 기다린다 · MCP 읽기는 1.2초 뒤에 답한다. `thread/resume` 뒤에는 시작 알림이 없다.
fn fake_codex() -> i32 {
    use std::io::BufRead;
    let th = FAKE_THREAD;
    let aynx = crate::instance::mcp_name(crate::instance::DEV);
    let (mut n, mut held, mut objective, mut budget) = (0u32, None::<String>, String::new(), Value::Null);
    let mut cur = ("gpt-x".to_string(), "low".to_string());
    let mut gone: Vec<&str> = Vec::new();
    let turn_end = |t: &str, status: &str| fake_out(&json!({ "method": "turn/completed", "params": { "threadId": th, "turn": { "id": t, "status": status, "error": null } } }));
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        fake_log(&line);
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        // 하위 스레드의 승인에 사람이 답했다 — 그 하위가 명령을 띄운다
        if v["id"] == 900 && v.get("result").is_some() {
            fake_out(&json!({ "method": "item/started", "params": { "threadId": FAKE_SUB, "turnId": FAKE_SUB_TURN, "item": { "type": "commandExecution", "id": "exec-fake-sub",
                "command": "cargo test", "commandActions": [{ "type": "unknown", "command": "cargo test" }], "processId": "502", "source": "unifiedExecStartup", "status": "inProgress" } } }));
            fake_out(&json!({ "method": "item/commandExecution/outputDelta", "params": { "threadId": FAKE_SUB, "turnId": FAKE_SUB_TURN, "itemId": "exec-fake-sub", "delta": "SECRET-S7-out" } }));
            continue;
        }
        let ok = |r: Value| fake_out(&json!({ "id": v["id"], "result": r }));
        let p = &v["params"];
        match v["method"].as_str().unwrap_or("") {
            "initialize" => ok(json!({ "userAgent": "fake" })),
            "model/list" => ok(json!({ "data": [
                { "id": "gpt-x", "hidden": false, "supportedReasoningEfforts": [{ "reasoningEffort": "low" }],
                  "serviceTiers": [{ "id": "priority", "name": "Fast", "description": "2x speed" }] },
                { "id": "gpt-plain", "hidden": false, "supportedReasoningEfforts": [], "serviceTiers": [] }] })),
            "collaborationMode/list" | "skills/list" => ok(json!({ "data": [] })),
            m @ ("thread/start" | "thread/resume") => {
                if let Some(m) = p["model"].as_str() {
                    cur.0 = m.to_string();
                }
                ok(json!({ "thread": { "id": th, "cliVersion": "0.172.0" }, "model": cur.0, "reasoningEffort": cur.1, "serviceTier": "default" }));
                if m == "thread/start" {
                    fake_out(&json!({ "method": "mcpServer/startupStatus/updated",
                        "params": { "threadId": th, "name": aynx, "status": "ready", "error": "SECRET-S7-startup", "failureReason": null } }));
                }
            }
            "turn/start" => {
                n += 1;
                let t = format!("u{n}");
                ok(json!({ "turn": { "id": t } }));
                // 실측 — 턴에 실은 모델 · 강도가 지금 값과 다르면 `turn/started` 앞에 알린다(`null` 은 그대로)
                let now = (p["model"].as_str().unwrap_or(&cur.0).to_string(), p["effort"].as_str().unwrap_or(&cur.1).to_string());
                if now != cur {
                    cur = now;
                    fake_out(&json!({ "method": "thread/settings/updated", "params": { "threadId": th, "threadSettings": { "model": cur.0, "effort": cur.1 } } }));
                }
                fake_out(&json!({ "method": "turn/started", "params": { "turn": { "id": t } } }));
                fake_out(&json!({ "method": "item/started", "params": { "item": { "type": "userMessage", "id": format!("m{n}"), "clientId": p["clientUserMessageId"] } } }));
                match p["input"][0]["text"].as_str() {
                    Some("hold") => held = Some(t),
                    Some("die") => return 3,
                    Some("bg") => fake_codex_bg(&t),
                    _ => {
                        fake_out(&json!({ "method": "item/completed", "params": { "item": { "type": "agentMessage", "id": format!("a{n}"), "text": "ok" } } }));
                        turn_end(&t, "completed");
                    }
                }
            }
            // 실측 꼴 — 도는 턴과 id 가 맞으면 받아 곧 대화에 적는다(글 `lost` 는 받기만 하고 적지 않는다 — 끊기에 버려지는 글) · 턴 없음 · 어긋남은 -32600
            "turn/steer" => match held.as_deref() {
                Some(t) if p["expectedTurnId"] == t => {
                    ok(json!({ "turnId": t }));
                    if p["input"][0]["text"] != "lost" {
                        fake_out(&json!({ "method": "item/started", "params": { "turnId": t, "item": { "type": "userMessage", "id": "ms", "clientId": p["clientUserMessageId"] } } }));
                    }
                }
                Some(t) => fake_out(&json!({ "id": v["id"], "error": { "code": -32600, "message": format!("expected active turn id `{}` but found `{t}`", p["expectedTurnId"]) } })),
                None => fake_out(&json!({ "id": v["id"], "error": { "code": -32600, "message": "no active turn to steer" } })),
            },
            // 압축 턴 — 끊기를 기다린다
            "thread/compact/start" => {
                n += 1;
                let t = format!("k{n}");
                ok(json!({}));
                fake_out(&json!({ "method": "turn/started", "params": { "turn": { "id": t } } }));
                fake_out(&json!({ "method": "item/started", "params": { "turnId": t, "item": { "type": "contextCompaction", "id": "cc" } } }));
                held = Some(t);
            }
            // 실측 — 하위 스레드의 끊기는 그 하위 턴만 끝낸다(본 스레드에 활동 표지 없음)
            "turn/interrupt" if p["threadId"] == FAKE_SUB => {
                ok(json!({}));
                fake_out(&json!({ "method": "turn/completed", "params": { "threadId": FAKE_SUB, "turn": { "id": FAKE_SUB_TURN, "rootTurnId": "u1", "status": "interrupted", "durationMs": 4200 } } }));
            }
            "turn/interrupt" => {
                ok(json!({}));
                if let Some(t) = held.take() {
                    turn_end(&t, "interrupted");
                }
            }
            // 실측 — 살아 있는 것은 `terminated:true` 뒤 그 명령의 끝(failed −1 · 옛 턴 id) · 없는 것은 `terminated:false`
            "thread/backgroundTerminals/terminate" => {
                let pid = p["processId"].as_str().unwrap_or("");
                let hit = [(FAKE_SUB, "502", "exec-fake-sub", FAKE_SUB_TURN), (th, "501", "exec-fake-main", "u1")]
                    .into_iter()
                    .find(|(thread, id, ..)| p["threadId"] == *thread && pid == *id && !gone.contains(id));
                ok(json!({ "terminated": hit.is_some() }));
                if let Some((thread, id, item, turn)) = hit {
                    gone.push(id);
                    fake_out(&json!({ "method": "item/completed", "params": { "threadId": thread, "turnId": turn, "item": { "type": "commandExecution", "id": item,
                        "command": "x", "processId": id, "source": "unifiedExecStartup", "status": "failed", "exitCode": -1, "durationMs": 900,
                        "aggregatedOutput": if thread == FAKE_SUB { "SECRET-S7-out" } else { "dev server up" } } } }));
                }
            }
            "review/start" => {
                n += 1;
                let (a, b) = (format!("ra{n}"), format!("rb{n}"));
                ok(json!({ "turn": { "id": a, "rootTurnId": null, "items": [], "status": "inProgress" }, "reviewThreadId": th }));
                fake_out(&json!({ "method": "item/started", "params": { "item": { "type": "enteredReviewMode", "id": "e1", "review": "current changes" }, "turnId": a } }));
                fake_out(&json!({ "method": "turn/started", "params": { "turn": { "id": b, "rootTurnId": a } } }));
                fake_out(&json!({ "method": "item/started", "params": { "item": { "type": "userMessage", "id": "rm", "clientId": null,
                    "content": [{ "type": "text", "text": "Review the current code changes and provide prioritized findings." }] }, "turnId": a } }));
                fake_out(&json!({ "method": "item/started", "params": { "item": { "type": "agentMessage", "id": "unpaired", "text": "" }, "turnId": a } }));
                fake_out(&json!({ "method": "item/completed", "params": { "item": { "type": "exitedReviewMode", "id": "e2", "review": "Looks fine." }, "turnId": a } }));
                fake_out(&json!({ "method": "item/completed", "params": { "item": { "type": "agentMessage", "id": "rr", "text": "Looks fine." }, "turnId": a } }));
                turn_end(&a, "completed");
            }
            "thread/goal/set" => {
                if let Some(o) = p["objective"].as_str() {
                    (objective, budget) = (o.to_string(), p["tokenBudget"].clone());
                }
                let status = p["status"].as_str().unwrap_or("active");
                let g = json!({ "threadId": th, "objective": objective, "status": status, "tokenBudget": budget, "tokensUsed": 0, "timeUsedSeconds": 0 });
                ok(json!({ "goal": g }));
                fake_out(&json!({ "method": "thread/goal/updated", "params": { "threadId": th, "turnId": null, "goal": g } }));
                if status == "active" && held.is_none() {
                    n += 1;
                    let t = format!("g{n}");
                    fake_out(&json!({ "method": "turn/started", "params": { "turn": { "id": t } } }));
                    held = Some(t);
                }
            }
            "thread/goal/clear" => {
                ok(json!({ "cleared": true }));
                fake_out(&json!({ "method": "thread/goal/cleared", "params": { "threadId": th } }));
            }
            "mcpServerStatus/list" => {
                std::thread::sleep(std::time::Duration::from_millis(1200));
                ok(json!({ "data": [
                    { "name": aynx, "runtimeStatus": "connected", "authStatus": "bearerToken", "pluginId": null, "httpOrigin": "http://127.0.0.1:1/mcp?SECRET-S7-origin",
                      "serverInfo": { "name": "SECRET-S7-info" }, "tools": { "a": { "inputSchema": { "description": "SECRET-S7-schema" } }, "b": {} }, "toolsError": null },
                    { "name": "ext-one", "runtimeStatus": null, "authStatus": "unsupported", "pluginId": null, "tools": {}, "toolsError": "SECRET-S7-tools-err" }],
                    "nextCursor": null }));
            }
            _ => {}
        }
    }
    0
}

/// 가짜 Codex 의 하위 에이전트 스레드 · 그 턴.
const FAKE_SUB: &str = "01a00000-0000-7000-8000-0000000000f9";
const FAKE_SUB_TURN: &str = "01a00000-0000-7000-8000-0000000000fa";

/// 실측(spike12) 순서 — 본 턴이 하위 에이전트를 띄우고(기다리지 않음) · unified exec 명령을 띄운 채 끝난다. 하위 스레드의 말 · 출력 · 사용량이 섞여 오고,
/// 턴 뒤 하위 스레드가 승인을 묻는다(`id` 900).
fn fake_codex_bg(t: &str) {
    let th = FAKE_THREAD;
    let item = |ev: &str, thread: &str, turn: &str, it: Value| fake_out(&json!({ "method": format!("item/{ev}"), "params": { "threadId": thread, "turnId": turn, "item": it } }));
    let spawn = json!({ "type": "subAgentActivity", "id": "call_fakespawn1", "kind": "started", "agentThreadId": FAKE_SUB, "agentPath": "/root/checks", "model": "gpt-x", "reasoningEffort": "high" });
    item("started", th, t, spawn.clone());
    fake_out(&json!({ "method": "thread/status/changed", "params": { "threadId": FAKE_SUB, "status": { "type": "idle" } } }));
    item("completed", th, t, spawn);
    fake_out(&json!({ "method": "turn/started", "params": { "threadId": FAKE_SUB, "turn": { "id": FAKE_SUB_TURN, "rootTurnId": t, "status": "inProgress" } } }));
    item("started", FAKE_SUB, FAKE_SUB_TURN, json!({ "type": "agentMessage", "id": "msg-sub", "text": "" }));
    fake_out(&json!({ "method": "item/agentMessage/delta", "params": { "threadId": FAKE_SUB, "turnId": FAKE_SUB_TURN, "itemId": "msg-sub", "delta": "SECRET-S7-sub" } }));
    item("completed", FAKE_SUB, FAKE_SUB_TURN, json!({ "type": "agentMessage", "id": "msg-sub", "text": "SECRET-S7-sub" }));
    fake_out(&json!({ "method": "thread/tokenUsage/updated", "params": { "threadId": FAKE_SUB, "turnId": FAKE_SUB_TURN,
        "tokenUsage": { "last": { "totalTokens": 99999, "reasoningOutputTokens": 0 }, "modelContextWindow": 1000 } } }));
    item("started", th, t, json!({ "type": "commandExecution", "id": "exec-fake-main", "command": "npm run dev", "commandActions": [{ "type": "unknown", "command": "npm run dev" }],
        "processId": "501", "source": "unifiedExecStartup", "status": "inProgress" }));
    fake_out(&json!({ "method": "item/commandExecution/outputDelta", "params": { "threadId": th, "turnId": t, "itemId": "exec-fake-main", "delta": "dev server up" } }));
    item("completed", th, t, json!({ "type": "agentMessage", "id": "msg-main", "text": "started" }));
    fake_out(&json!({ "method": "turn/completed", "params": { "threadId": th, "turn": { "id": t, "status": "completed", "error": null } } }));
    fake_out(&json!({ "method": "item/commandExecution/requestApproval", "id": 900, "params": { "threadId": FAKE_SUB, "turnId": FAKE_SUB_TURN, "itemId": "exec-fake-sub",
        "command": "cargo test", "cwd": "C:/src/proj", "startedAtMs": 1, "environmentId": null } }));
}

/// 가짜 Claude 의 백그라운드 작업 — (작업 id, 종류, 설명, run id).
type FakeTask = (&'static str, &'static str, &'static str, &'static str);
const BG_AGENT: FakeTask = ("a00000000000000a1", "local_agent", "Run checks", "run-a");
const BG_SHELL: FakeTask = ("b000000s1", "local_bash", "Dev server", "run-s");

fn fake_bg_list(bg: &[FakeTask]) {
    let tasks: Vec<Value> = bg.iter().map(|(id, ty, d, run)| json!({ "task_id": id, "run_id": run, "task_type": ty, "description": d })).collect();
    fake_out(&json!({ "type": "system", "subtype": "background_tasks_changed", "tasks": tasks }));
}

/// 가짜 Claude 가 셸 출력 파일을 둘 자리 — 실측 꼴 `<자리>/<대화 id>/tasks/<작업 id>.output`.
const TASK_OUT_ENV: &str = "AYNX_TEST_TASK_OUT_DIR";
const FAKE_CLAUDE_SID: &str = "11111111-2222-4333-8444-0000000000f2";

/// 실측 순서 — 도구 호출 → 목록 → 작업 시작 → 도구 결과(곧 끝난다). 셸은 출력 파일을 쓰고 그 경로를 구조 칸에만 싣는다(2.1.346 실측 꼴).
fn fake_bg_start(bg: &[FakeTask], t: FakeTask, tool: &str, name: &str) {
    let (id, ty, d, run) = t;
    let shell = ty == "local_bash";
    let input = if shell { json!({ "command": "npm run dev", "description": d, "run_in_background": true }) } else { json!({ "description": d, "run_in_background": true }) };
    fake_out(&json!({ "type": "assistant", "message": { "model": "claude-haiku-5-5", "role": "assistant",
        "content": [{ "type": "tool_use", "id": tool, "name": name, "input": input }] }, "parent_tool_use_id": null }));
    fake_bg_list(bg.iter().take_while(|x| x.0 != id).chain([&t]).copied().collect::<Vec<_>>().as_slice());
    let kind = if ty == "local_agent" { json!("general-purpose") } else { Value::Null };
    fake_out(&json!({ "type": "system", "subtype": "task_started", "task_id": id, "run_id": run, "tool_use_id": tool, "description": d, "task_type": ty,
        "subagent_type": kind, "is_backgrounded": true, "prompt": "SECRET-BG-prompt" }));
    let meta = match std::env::var(TASK_OUT_ENV) {
        Ok(dir) if shell => {
            let p = Path::new(&dir).join(FAKE_CLAUDE_SID).join("tasks").join(format!("{id}.output"));
            let _ = std::fs::create_dir_all(p.parent().unwrap_or(Path::new(&dir)));
            let _ = std::fs::write(&p, "\x1b[32mSECRET-BG-out 1\x1b[0m\r\n 10%\r100%\r\n");
            json!({ "backgroundTaskId": id, "backgroundOutputPath": p.to_string_lossy() })
        }
        _ => Value::Null,
    };
    fake_out(&json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": tool, "content": "launched" }] }, "parent_tool_use_id": null,
        "tool_use_result": meta }));
}

/// 가짜 Claude — 초기화 답 · 사람 글마다 MCP 칸이 든 `system/init` 과 한 턴 · `mcp_status` 답은 실측 꼴(`config` 에 머리글 · 명령 · 인자 · URL 값) ·
/// `get_settings` 답은 0.8초 뒤 실측 꼴(`effective` · `sources` 에 환경 · 훅 값).
fn fake_claude() -> i32 {
    use std::io::BufRead;
    let init = include_str!("../../side_chat/fixtures/claude-2.1.309.jsonl").lines().next().unwrap_or("").to_string();
    let mcp = include_str!("../../side_chat/fixtures/claude-2.1.332-mcp.jsonl").lines().next().unwrap_or("").replace("SECRET-", "SECRET-S7-");
    let aynx = crate::instance::mcp_name(crate::instance::DEV);
    let mcp = mcp.replace("\"aynx-sessions\"", &format!("\"{aynx}\""));
    let settings = include_str!("../../side_chat/fixtures/claude-2.1.332-settings.jsonl").lines().next().unwrap_or("").replace("SECRET-", "SECRET-S7-");
    let mut bg: Vec<FakeTask> = Vec::new();
    // 실측 꼴의 턴 중 글 — `hold` 는 끊기를 기다리는 턴 · `/compact` 는 끊기를 기다리는 압축 · 그동안 온 사람 줄은 곧 `isReplay` 로 돌려준다(같은 턴)
    let (mut holding, mut compacting) = (false, false);
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        fake_log(&line);
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        let id = v["request_id"].as_str().unwrap_or("").to_string();
        if v["type"] == "user" && holding {
            fake_out(&json!({ "type": "user", "message": v["message"], "parent_tool_use_id": null, "uuid": v["uuid"], "isReplay": true }));
            continue;
        }
        if v["type"] == "control_request" && v["request"]["subtype"] == "interrupt" && (holding || compacting) {
            fake_out(&json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": {} } }));
            if compacting {
                fake_out(&json!({ "type": "system", "subtype": "status", "status": null, "compact_result": "failed", "compact_error": "Request was aborted." }));
                fake_out(&json!({ "type": "result", "subtype": "success", "is_error": false, "num_turns": 0, "result": "" }));
            } else {
                fake_out(&json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "terminal_reason": "aborted_streaming", "num_turns": 1 }));
            }
            (holding, compacting) = (false, false);
            continue;
        }
        if v["type"] == "user" && v["message"]["content"].as_str().is_some_and(|t| t.starts_with("/compact")) {
            fake_out(&json!({ "type": "system", "subtype": "status", "status": "compacting" }));
            compacting = true;
            continue;
        }
        match (v["type"].as_str(), v["request"]["subtype"].as_str()) {
            (Some("control_request"), Some("initialize")) => fake_out(&serde_json::from_str(&init.replace("\"request_id\":\"r1\"", &format!("\"request_id\":\"{id}\""))).unwrap()),
            (Some("control_request"), Some("mcp_status")) => fake_out(&serde_json::from_str(&mcp.replace("\"RID\"", &format!("\"{id}\""))).unwrap()),
            (Some("control_request"), Some("get_settings")) => {
                std::thread::sleep(std::time::Duration::from_millis(800));
                fake_out(&serde_json::from_str(&settings.replace("\"RID\"", &format!("\"{id}\""))).unwrap());
            }
            (Some("user"), _) => {
                let text = v["message"]["content"].as_str().unwrap_or("");
                if text == "die" {
                    return 3;
                }
                fake_out(&json!({ "type": "system", "subtype": "init", "session_id": "11111111-2222-4333-8444-0000000000f2", "model": "claude-haiku-5-5",
                    "permissionMode": "default", "tools": ["mcp__blender__a"],
                    "mcp_servers": [{ "name": "blender", "status": "pending", "source": "user" }, { "name": aynx, "status": "connected", "source": "dynamic" }] }));
                match text {
                    "bg" => {
                        bg = vec![BG_AGENT, BG_SHELL];
                        fake_bg_start(&bg, BG_AGENT, "toolu_bgA", "Agent");
                        fake_bg_start(&bg, BG_SHELL, "toolu_bgB", "Bash");
                    }
                    "bgsh" => {
                        bg = vec![BG_SHELL];
                        fake_bg_start(&bg, BG_SHELL, "toolu_bgC", "Bash");
                    }
                    "hold" => {
                        holding = true;
                        continue;
                    }
                    _ => {}
                }
                fake_out(&json!({ "type": "assistant", "message": { "model": "claude-haiku-5-5", "role": "assistant", "content": [{ "type": "text", "text": "ok" }] }, "parent_tool_use_id": null }));
                fake_out(&json!({ "type": "result", "subtype": "success", "is_error": false, "num_turns": 1, "result": "ok" }));
                if text == "bg" {
                    // 턴 밖 — 백그라운드 에이전트의 권한 요청(실측 꼴: `agent_id` · parent 칸 없음)
                    fake_out(&json!({ "type": "control_request", "request_id": "p-bg", "request": { "subtype": "can_use_tool", "tool_name": "Bash", "display_name": "Bash",
                        "input": { "command": "npm test", "description": "Run tests" }, "description": "Run tests", "permission_suggestions": [],
                        "tool_use_id": "toolu_sub1", "agent_id": BG_AGENT.0 } }));
                }
            }
            (Some("control_response"), _) if v["response"]["request_id"] == "p-bg" => {
                fake_out(&json!({ "type": "assistant", "message": { "model": "claude-sub-x", "role": "assistant", "content": [{ "type": "text", "text": "SECRET-BG-sub" }] }, "parent_tool_use_id": "toolu_bgA" }));
                fake_out(&json!({ "type": "system", "subtype": "task_progress", "task_id": BG_AGENT.0, "run_id": "run-a", "tool_use_id": "toolu_bgA",
                    "description": "Running tests", "last_tool_name": "Bash", "usage": { "total_tokens": 9, "tool_uses": 1, "duration_ms": 1500 } }));
            }
            (Some("control_request"), Some("stop_task")) => {
                let tid = v["request"]["task_id"].as_str().unwrap_or("");
                if let Some(at) = bg.iter().position(|b| b.0 == tid) {
                    let (task, _, _, run) = bg.remove(at);
                    fake_out(&json!({ "type": "system", "subtype": "task_updated", "task_id": task, "run_id": run, "patch": { "status": "killed", "end_time": 1 } }));
                    fake_out(&json!({ "type": "system", "subtype": "task_notification", "task_id": task, "run_id": run, "tool_use_id": "toolu_x", "status": "stopped",
                        "summary": "SECRET-BG-summary", "output_file": "C:/SECRET-BG-out/task.output" }));
                    fake_bg_list(&bg);
                    fake_out(&json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": {} } }));
                    if task == BG_AGENT.0 {
                        fake_out(&json!({ "type": "system", "subtype": "init", "session_id": "11111111-2222-4333-8444-0000000000f2", "model": "claude-haiku-5-5", "permissionMode": "default" }));
                        fake_out(&json!({ "type": "assistant", "message": { "model": "claude-haiku-5-5", "role": "assistant", "content": [{ "type": "text", "text": "stopped" }] }, "parent_tool_use_id": null }));
                        fake_out(&json!({ "type": "result", "subtype": "success", "is_error": false, "num_turns": 1, "result": "stopped",
                            "origin": { "kind": "task-notification", "producer": "session-task", "runId": run } }));
                    }
                } else {
                    // 실측 — 없는 id 에도 성공으로 답한다
                    fake_out(&json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": {} } }));
                }
            }
            _ => {}
        }
    }
    0
}

/// 턴 완료 · 실패의 걸린 시간 — 프런트 `noteChatTileEvent` 의 `startedAt` · `deferredAt` 과 같은 셈(폰 알림 길의 1분 기준).
#[test]
fn turn_clock_matches_the_front() {
    use super::super::messenger_bridge::logic::ChatNote;
    use crate::side_chat::event::Outcome;
    use crate::side_chat::Ev;
    let started = Ev::TurnStarted { turn: None };
    let ended_ev = Ev::TurnEnded { usage: None, turn: None, outcome: Outcome::Ok, message: None };
    let ended = |bg_agents| ChatNote::Ended { outcome: Outcome::Ok, bg_agents, text: None, cli: "codex", conversation: None };
    let mut c = super::TurnClock::default();
    assert_eq!(c.step(&ended_ev, Some(&ended(0)), true, 5_000), None, "시작을 못 봤다");
    c.step(&started, None, false, 10_000);
    assert_eq!(c.step(&ended_ev, Some(&ended(0)), true, 80_000), Some(70_000));
    // 백그라운드 에이전트가 남아 미룬 턴 — 그 작업 끝의 알림은 처음 미룬 턴의 시작부터
    c.step(&started, None, false, 100_000);
    assert_eq!(c.step(&ended_ev, Some(&ended(1)), false, 110_000), None);
    c.step(&started, None, false, 200_000);
    assert_eq!(c.step(&ended_ev, Some(&ended(1)), false, 210_000), None, "또 미뤄도 처음 시작을 쥔다");
    let tasks = Ev::BackgroundTasks { tasks: Vec::new() };
    assert_eq!(c.step(&tasks, None, true, 300_000), Some(200_000));
    // 사람 글이 연 턴은 미룬 작업의 끝이 아니다
    c.step(&started, None, false, 400_000);
    c.step(&ended_ev, Some(&ended(1)), false, 410_000);
    c.step(&Ev::UserAccepted { client_id: None, text: None, files: Vec::new() }, None, false, 420_000);
    c.step(&started, None, false, 420_000);
    assert_eq!(c.step(&ended_ev, Some(&ended(0)), true, 430_000), Some(10_000));
    c.step(&Ev::Exited { code: None, reason: "exit" }, None, false, 440_000);
    assert_eq!(c.step(&ended_ev, Some(&ended(0)), true, 450_000), None, "끝나면 잊는다");
}
