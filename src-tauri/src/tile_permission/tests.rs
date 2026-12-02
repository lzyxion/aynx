use super::*;

fn env(cli: Cli, tool: &str, input: Value, id: Option<&str>, session: Option<&str>) -> Envelope {
    Envelope {
        cli,
        session: session.map(str::to_owned),
        tool: tool.into(),
        tool_use_id: id.map(str::to_owned),
        digest: input_digest(&input),
        input,
    }
}

fn pending_id(a: &Asked) -> String {
    match a {
        Asked::Pending(id) => id.clone(),
        other => panic!("카드가 서야 한다: {other:?}"),
    }
}

/// 시험 `permission_tokens_are_per_stream` — 자기 스트림 · 회차가 선 뒤에만 · 남의 주인 번호로는 못 거둔다 · 갈아 치운 옛 토큰은 모른다.
#[test]
fn permission_tokens_are_per_stream() {
    let mut t = PermTokens::default();
    t.insert("s-a", "tok-a".into(), 7);
    assert_eq!(t.accepts("s-a", "tok-a"), None, "회차가 서기 전");
    assert!(t.bind_epoch("s-a", 7, 3));
    assert!(!t.bind_epoch("s-a", 8, 3));
    assert_eq!(t.accepts("s-a", "tok-a"), Some(3));
    assert_eq!(t.accepts("s-b", "tok-a"), None, "남의 스트림");
    assert_eq!(t.accepts("s-a", "tok-b"), None);
    t.insert("s-a", "tok-a2".into(), 9);
    assert_eq!(t.accepts("s-a", "tok-a"), None, "새 세션이 갈아 치웠다");
    assert!(!t.revoke("s-a", 7), "옛 세션의 늦은 회수");
    assert!(t.revoke("s-a", 9));
}

/// 선 카드에만, 같은 회차의 첫 결정만 먹는다.
#[test]
fn ask_decide_once() {
    let mut t = Table::default();
    for cli in [Cli::Claude, Cli::Codex] {
        let (asked, evs) = t.ask("s1", 1, env(cli, "Bash", json!({"command": "ls"}), None, None), 0, false);
        assert_eq!(asked, Asked::Now(Outcome::Release));
        assert!(evs.is_empty() && t.snapshot("s1", 1).is_empty());
    }

    let (a, evs) = t.ask("s1", 1, env(Cli::Claude, "Bash", json!({"command": "ls"}), None, Some("c1")), 0, true);
    let id = pending_id(&a);
    assert_eq!(evs.len(), 1);
    assert_eq!(evs[0].body["t"], "request");
    assert_eq!(evs[0].body["card"]["input"]["command"], "ls");
    assert_eq!(evs[0].body["card"]["kind"], "command");
    assert_eq!(t.snapshot("s1", 1).len(), 1);
    assert!(t.snapshot("s1", 2).is_empty(), "다른 회차");

    assert!(!t.decide("s1", 2, &id, Decision::Allow).unwrap().0, "다른 회차");
    let (applied, evs) = t.decide("s1", 1, &id, Decision::Deny).unwrap();
    assert!(applied);
    assert_eq!(evs[0].body, json!({ "t": "gone", "requestId": id, "reason": "denied" }));
    let (second, evs) = t.decide("s1", 1, &id, Decision::Allow).unwrap();
    assert!(!second && evs.is_empty(), "둘째 결정은 조용히");
    match t.take(&id) {
        Some(Outcome::Decided(v)) => {
            assert_eq!(v["hookSpecificOutput"]["decision"]["behavior"], "deny");
            assert_eq!(v["hookSpecificOutput"]["decision"]["message"], DEFAULT_DENY);
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(t.take(&id), Some(Outcome::Release), "꺼낸 뒤엔 없는 카드 = 풀기");
    assert!(t.snapshot("s1", 1).is_empty());
}

/// 돌봄이 끊기면 유예 뒤에, 세션이 끝나면 곧바로 훅을 푼다.
#[test]
fn deadlines_viewers_and_hook_gone() {
    let mut t = Table::default();
    let tended = |_: &str| Some(true);
    // Codex 시한 — 롱폴이 계속 오는 동안(polling) 2분이 지나면 풀기.
    let x = pending_id(&t.ask("sx", 1, env(Cli::Codex, "Bash", json!({"command": "a"}), None, None), 0, true).0);
    let c = pending_id(&t.ask("sc", 1, env(Cli::Claude, "Bash", json!({"command": "a"}), None, None), 0, true).0);
    assert!(t.begin_poll("sx", &x).is_none());
    assert!(t.begin_poll("sc", &c).is_none());
    assert_eq!(t.begin_poll("sc", &x), Some(Outcome::Release), "남의 스트림의 id");
    assert!(t.sweep(CODEX_WAIT_MS - 1, tended).is_empty());
    let evs = t.sweep(CODEX_WAIT_MS, tended);
    assert_eq!(evs.len(), 1);
    assert!(t.asking("sx"));
    assert_eq!(evs[0].body["reason"], "timeout");
    assert_eq!(t.take(&x), Some(Outcome::Release));
    assert!(t.take(&c).is_none(), "Claude 는 아직");
    assert_eq!(t.sweep(CLAUDE_WAIT_MS, tended)[0].body["reason"], "timeout");

    // 돌봄이 유예 안에 돌아오면 카드를 유지한다.
    let mut t = Table::default();
    let id = pending_id(&t.ask("s", 1, env(Cli::Claude, "Read", json!({"file_path": "x"}), None, None), 0, true).0);
    t.begin_poll("s", &id);
    assert!(t.sweep(1_000, |_| Some(false)).is_empty());
    assert!(t.sweep(2_000, tended).is_empty(), "다시 붙음");
    assert!(t.sweep(3_000, |_| Some(false)).is_empty());
    assert_eq!(t.sweep(3_000 + NO_VIEWER_GRACE_MS, |_| Some(false))[0].body["reason"], "no-viewer");

    // 훅 사라짐 — 롱폴이 끝난 뒤 다음 것이 LIVENESS 안에 안 오면(No · Esc 로 CLI 가 훅을 죽였다) 치운다.
    let mut t = Table::default();
    let id = pending_id(&t.ask("s", 1, env(Cli::Claude, "Bash", json!({"command": "z"}), None, None), 0, true).0);
    t.begin_poll("s", &id);
    t.end_poll(&id, 3_000);
    assert!(t.sweep(3_000 + LIVENESS_MS, tended).is_empty(), "아직 경계");
    let evs = t.sweep(3_001 + LIVENESS_MS, tended);
    assert_eq!(evs[0].body["reason"], "hook-gone");
    assert!(t.snapshot("s", 1).is_empty());
    // 응답 쓰기 실패도 곧바로.
    let id = pending_id(&t.ask("s", 1, env(Cli::Claude, "Bash", json!({"command": "y"}), None, None), 0, true).0);
    assert_eq!(t.hook_lost(&id)[0].body["reason"], "hook-gone");
    // 세션 끝(코어에 없음).
    let id = pending_id(&t.ask("s", 1, env(Cli::Claude, "Bash", json!({"command": "q"}), None, None), 0, true).0);
    t.begin_poll("s", &id);
    assert_eq!(t.sweep(10, |_| None)[0].body["reason"], "session-ended");
}

/// 시험 `pre_post_pairing` — `pre` 의 `tool_use_id` 가 카드에 붙고, 같은 id 의 `post`(사람이 TUI 에서 [Yes])가 카드를 치운다. Codex 셸은
/// `PermissionRequest` 에만 `description` 이 있어도 같은 요약으로 짝짓는다(실측 2차 원자료).
#[test]
fn pre_post_pairing() {
    let mut t = Table::default();
    t.pre("s", &env(Cli::Codex, "Bash", json!({"command": "curl x"}), Some("exec-1"), Some("c")), 0);
    t.pre("s", &env(Cli::Codex, "Bash", json!({"command": "other"}), Some("exec-2"), Some("c")), 10);
    let (a, evs) = t.ask("s", 1, env(Cli::Codex, "Bash", json!({"command": "curl x", "description": "why"}), None, Some("c")), 20, true);
    let id = pending_id(&a);
    assert_eq!(evs[0].body["card"]["toolUseId"], "exec-1", "요약이 같은 표지(가장 최근이 아니라)");
    // 다른 호출의 post 는 건드리지 않는다.
    assert!(t.post("s", &env(Cli::Codex, "Bash", json!({"command": "other"}), Some("exec-2"), Some("c"))).is_empty());
    let evs = t.post("s", &env(Cli::Codex, "Bash", json!({"command": "curl x"}), Some("exec-1"), Some("c")));
    assert_eq!(evs[0].body, json!({ "t": "gone", "requestId": id, "reason": "terminal" }));
    assert_eq!(t.take(&id), Some(Outcome::Release));
    // 표지가 없으면 같은 대화 · 도구 · 요약의 post 로.
    let id = pending_id(&t.ask("s", 1, env(Cli::Claude, "Write", json!({"file_path": "a", "content": "hi"}), None, Some("c")), 100, true).0);
    let evs = t.post("s", &env(Cli::Claude, "Write", json!({"content": "hi", "file_path": "a"}), Some("toolu_9"), Some("c")));
    assert_eq!(evs[0].body["requestId"], id.as_str(), "키 순서가 달라도 같은 요약");
}

/// 시험 `codex_output_is_behavior_and_message_only` — 0.166 은 그 밖의 칸(`updatedPermissions` …)이 있으면 결정을 버린다.
#[test]
fn codex_output_is_behavior_and_message_only() {
    for d in [Decision::Allow, Decision::Deny] {
        let v = build_output(d);
        let dec = v["hookSpecificOutput"]["decision"].as_object().unwrap();
        assert_eq!(v["hookSpecificOutput"]["hookEventName"], "PermissionRequest");
        assert!(dec.keys().all(|k| k == "behavior" || k == "message"), "{dec:?}");
    }
}

/// 시험 `hook_words_shape` — Codex `-c` 값에는 `"` · `%` 가 없다(셸 인용 규칙 · PowerShell 5.1) · 명령은 따옴표 없는 한 줄 · timeout 은
/// 앱 시한보다 길다. Claude 설정은 훅 셋 · `*` 매처.
#[test]
fn hook_words_shape() {
    let words = codex_words("C:/Users/me/AppData/Local/Aynx/aynx.exe").unwrap();
    assert_eq!(words.len(), 8);
    assert_eq!(words.iter().filter(|x| *x == "-c").count(), 4);
    // 2026-11-02 — Esc 로 끊은 턴(`Interrupt`)은 신호 경로로(상태 점만)
    assert_eq!(
        words[7],
        "hooks.Interrupt=[{hooks=[{type='command',command='C:/Users/me/AppData/Local/Aynx/aynx.exe agent-permission interrupt codex',timeout=10}]}]"
    );
    for x in &words {
        assert!(!x.contains('"') && !x.contains('%'), "{x}");
    }
    assert_eq!(
        words[3],
        "hooks.PermissionRequest=[{hooks=[{type='command',command='C:/Users/me/AppData/Local/Aynx/aynx.exe agent-permission ask codex',timeout=150}]}]"
    );
    assert!(codex_words("C:/Program Files/Aynx/aynx.exe").is_none(), "공백이 있으면 싣지 않는다");
    assert!(codex_words("C:/it's/aynx.exe").is_none());
    const { assert!(CODEX_ASK_TIMEOUT_SECS * 1000 > CODEX_WAIT_MS && CLAUDE_ASK_TIMEOUT_SECS * 1000 > CLAUDE_WAIT_MS) };
    let c = claude_settings("C:/Program Files/Aynx/aynx.exe");
    for (ev, phase, timeout) in [("PreToolUse", "pre", MARK_TIMEOUT_SECS), ("PermissionRequest", "ask", CLAUDE_ASK_TIMEOUT_SECS), ("PostToolUse", "post", MARK_TIMEOUT_SECS)] {
        let h = &c["hooks"][ev][0];
        assert_eq!(h["matcher"], "*");
        assert_eq!(h["hooks"][0]["command"], format!("\"C:/Program Files/Aynx/aynx.exe\" agent-permission {phase} claude"));
        assert_eq!(h["hooks"][0]["timeout"], timeout);
    }
}

/// 시험 `hooks_ride_only_tile_decoration` — 훅 낱말은 타일 장식(`agent_mcp::configured_tokens` 의 `inject_mcp_token`)에서만 · 헤드리스 작업자 ·
/// 판정형 · 사이드 채팅 · 프로듀서의 인자에는 없고, 공용 환경 정화가 권한 토큰을 걷는다(사용자 결정 6) · 사용자 전역 훅 설치기는 이 훅을 모른다.
#[test]
fn hooks_ride_only_tile_decoration() {
    let callers: Vec<&str> = [
        ("agent_mcp.rs", include_str!("../agent_mcp.rs")),
        ("side_chat/claude.rs", include_str!("../side_chat/claude.rs")),
        ("side_chat/codex.rs", include_str!("../side_chat/codex.rs")),
        ("server/producer/launch.rs", include_str!("../server/producer/launch.rs")),
        ("orchestration/turn.rs", include_str!("../orchestration/turn.rs")),
        ("agent_hooks.rs", include_str!("../agent_hooks.rs")),
    ]
    .into_iter()
    .filter(|(_, src)| src.contains("hook_words(") || src.contains("agent-permission"))
    .map(|(n, _)| n)
    .collect();
    assert_eq!(callers, ["agent_mcp.rs"]);
    let mcp = include_str!("../agent_mcp.rs");
    assert!(mcp.contains("if inject_mcp_token {\n        tokens.extend(crate::tile_permission::hook_words(agent));")
        || mcp.contains("if inject_mcp_token {\r\n        tokens.extend(crate::tile_permission::hook_words(agent));"));
    assert!(crate::pty::scrub_env_names().any(|n| n == crate::tile_env::PERMISSION_TOKEN_ENV));
    let env = crate::orchestration::turn::headless_env(
        vec![(crate::tile_env::PERMISSION_TOKEN_ENV.to_string(), "x".to_string()), ("PATH".into(), "p".into())],
        &[],
    );
    assert!(!env.iter().any(|(k, _)| k == crate::tile_env::PERMISSION_TOKEN_ENV));
    // 사이드 채팅 · 프로듀서의 Claude 는 사용자 설정 층을 읽지 않고 Codex 는 훅을 끈다(이미 선 시험 — 여기서는 글자만 다시 본다).
    assert!(include_str!("../side_chat/claude.rs").contains("\"--setting-sources\""));
    assert!(include_str!("../side_chat/codex.rs").contains("\"--disable\", \"hooks\""));
}

/// 토큰 표 · 카드 · 봉투는 Debug 가 없고, 본문과 토큰은 로그에 남기지 않는다.
#[test]
fn token_and_bodies_stay_inside() {
    let src = include_str!("../tile_permission.rs").replace("\r\n", "\n");
    let body = src.split("#[cfg(test)]\nmod tests;").next().unwrap();
    for s in ["struct TokenEntry", "pub(crate) struct Envelope", "struct Pending", "struct PreMark", "pub(crate) struct PermTokens", "pub(crate) struct Table"] {
        let at = body.find(s).unwrap_or_else(|| panic!("{s}"));
        let before = &body[..at];
        let attrs = &before[before.rfind("\n\n").unwrap_or(0)..];
        assert!(!attrs.lines().any(|l| l.trim_start().starts_with("#[derive") && l.contains("Debug")), "{s} 에 Debug");
    }
    for f in [include_str!("../server/tile_permission.rs"), body] {
        let f = f.split("#[cfg(test)]").next().unwrap_or_default();
        for line in f.lines().filter(|l| l.contains("log::line") || l.contains("eprintln!") || l.contains("println!")) {
            assert!(!line.contains('{'), "본문이 로그로 갈 수 있다: {line}");
        }
    }
    let srv = include_str!("../server/tile_permission.rs");
    assert!(!srv.contains("token\""), "사건 · 스냅숏에 토큰 칸이 없다");
    let mut t = Table::default();
    let (_, evs) = t.ask("s", 1, env(Cli::Claude, "Bash", json!({"command": "ls"}), None, None), 0, true);
    let text = serde_json::to_string(&evs[0].body).unwrap();
    assert!(!text.contains("oken"), "{text}");
}

/// 시험 `permission_path_never_writes_pty` — 결정은 훅 응답(stdout)으로만 간다: 권한 경로는 PTY · 세션 입력에 닿지 않는다(AI 문자열→PTY 길
/// 없음과 무관한 별개의 길) · 승인 등급 프레임도 없다.
#[test]
fn permission_path_never_writes_pty() {
    for src in [
        include_str!("../server/tile_permission.rs"),
        include_str!("../tile_permission.rs"),
        include_str!("helper.rs"),
    ] {
        let code: String = src.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
        let code = code.split("#[cfg(test)]").next().unwrap_or_default();
        for bad in ["pty::", ".input(", "write_input", "ops_approve", "request_approve", "Grade::Approve"] {
            assert!(!code.contains(bad), "{bad}");
        }
    }
}

#[test]
fn envelope_parse_rejects_bad_shapes() {
    let ok = json!({"cli": "codex", "tool": "Bash", "digest": "a".repeat(64), "toolUseId": "exec-1", "session": "01a1-x"}).to_string();
    let e = parse_envelope(&ok).unwrap();
    assert_eq!(e.cli, Cli::Codex);
    assert_eq!(e.tool_use_id.as_deref(), Some("exec-1"));
    assert_eq!(parse_envelope("[]").err(), Some("bad body"));
    assert_eq!(parse_envelope(&json!({"cli": "x", "tool": "Bash", "digest": "a".repeat(64)}).to_string()).err(), Some("bad cli"));
    assert_eq!(parse_envelope(&json!({"cli": "claude", "tool": "Bash", "digest": "zz"}).to_string()).err(), Some("bad digest"));
    let e = parse_envelope(&json!({"cli": "claude", "tool": "Bash", "digest": "a".repeat(64), "toolUseId": "a\"b"}).to_string()).unwrap();
    assert_eq!(e.tool_use_id, None, "모양이 틀린 id 는 없는 것");
}

#[test]
fn codex_question_notifies_only_the_tending_bridge_and_releases_to_tui() {
    let mut t = Table::default();
    for tended in [false, true] {
        let q = env(Cli::Codex, "request_user_input", json!({}), Some("call-1"), Some("c"));
        let (asked, evs) = t.ask("s", 1, q, 0, tended);
        assert_eq!(asked, Asked::Now(Outcome::Release));
        assert!(t.snapshot("s", 1).is_empty());
        assert_eq!(evs.len(), usize::from(tended));
        if tended {
            assert_eq!(evs[0].body["card"]["kind"], "question");
        }
        assert!(t.asking("s") && t.codex_question_waiting("s"));
        t.clear_tui("s");
        assert!(!t.asking("s") && !t.codex_question_waiting("s"));
    }
}

/// 채팅 타일 질문 순서 · 답의 길이 · 머리 이름표(header → id → Qn).
#[test]
fn checked_answers_validates_each_question() {
    let input = json!({ "questions": [
        { "question": "Which size?", "header": "Size" },
        { "question": "Which color?", "id": "color" },
        { "question": "Why?" },
    ] });
    let given = json!({ "Why?": " because\u{7}\nso ", "Which color?": "Red", "Which size?": "big" });
    let got = checked_answers(&input, &given).unwrap();
    assert_eq!(
        got,
        vec![
            ("Which size?".to_string(), "big".to_string(), "Size".to_string()),
            ("Which color?".to_string(), "Red".to_string(), "color".to_string()),
            ("Why?".to_string(), "because\nso".to_string(), "Q3".to_string()),
        ]
    );
    for bad in [json!({}), json!({ "Which size?": "big" }), json!({ "Which size?": "", "Which color?": "R", "Why?": "x" }), json!("x")] {
        assert!(checked_answers(&input, &bad).is_none(), "{bad}");
    }
    assert!(checked_answers(&json!({ "questions": [] }), &json!({})).is_none());
    assert!(checked_answers(&json!({ "questions": [{ "header": "no text" }] }), &json!({ "x": "y" })).is_none());
}
