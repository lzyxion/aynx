//! 작업자 Claude 의 stdin 스트림 · 앨범 모드 · 사람 승인(1단계 — 설계 docs/log/2026-12-13-orchestration-in-tile.md 5.4 · 5.5 · 5.7).
//! 진짜 CLI 를 부르지 않는다 — 인자 · 줄 꼴은 순수 함수로, 승인 흐름은 답을 받아 적는 가짜 손으로 본다. 진짜 프로세스 왕복은
//! `server::workers::tests::stream_turn_round_trip_with_fake_cli`.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::claude_user as cu;
use super::model::*;
use super::spawn::{LaunchJob, WorkerLauncher, WORKER_ALLOWED_TOOLS};
use super::store::Orchestration;
use super::turn::*;
use super::worker_ask::{self, AskVerdict};

const PROMPT: &str = "[Aynx · worker a · Task t]\ndo it";

fn perm<'a>(mode: AlbumMode, allow: &'a [String], deny: &'a [String], remembered: &'a [String]) -> WorkerPerm<'a> {
    WorkerPerm { mode, user_allow: allow, user_deny: deny, remembered, ..Default::default() }
}

fn args<'a>(cli: WorkerCli, grade: Grade, allowed: &'a [String], perm: WorkerPerm<'a>) -> TurnArgs<'a> {
    TurnArgs {
        cli,
        exe: "C:/bin/x.exe",
        grade,
        resume: None,
        session_id: (cli == WorkerCli::Claude).then_some("11111111-2222-4333-8444-555555555555"),
        mcp_name: "aynx-sessions-dev",
        mcp_tools: WORKER_ALLOWED_TOOLS,
        mcp_config: (cli == WorkerCli::Claude).then_some("C:/data/agent-mcp/orch-a-t1.json"),
        mcp_url: "http://127.0.0.1:5555/mcp",
        token_env: "AYNX_MCP_TOKEN",
        allowed_commands: allowed,
        read_rule: None,
        add_dir: None,
        cwd: Some("C:/wt/x"),
        codex_extra: &[],
        model_args: &[],
        append_file: None,
        developer_instructions: None,
        prompt: PROMPT,
        perm,
    }
}

fn after<'a>(a: &'a [String], flag: &str) -> Option<&'a str> {
    a.iter().position(|x| x == flag).and_then(|i| a.get(i + 1)).map(String::as_str)
}

fn settings_of(a: &[String]) -> Value {
    serde_json::from_str(after(a, "--settings").unwrap()).unwrap()
}

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|x| x.to_string()).collect()
}

/// 앨범 모드별 인자 — Ask 는 사용자 Allow 를 싣지 않고, 어느 모드든 Deny · 기억 허용은 싣는다(Deny 는 Full · 판정형에도). 스트림 턴은 `--` · argv 프롬프트가 없다.
#[test]
fn album_mode_args_and_settings() {
    let allowed = s(&["npm test"]);
    let (ua, ud, rem) = (s(&["Bash(git status:*)"]), s(&["Bash(rm:*)"]), s(&["Bash(npm run lint)"]));
    for (mode, want_mode, want_allow) in [
        (AlbumMode::Ask, "acceptEdits", vec!["Bash(npm test:*)", "Bash(npm run lint)"]),
        (AlbumMode::Edits, "acceptEdits", vec!["Bash(npm test:*)", "Bash(git status:*)", "Bash(npm run lint)"]),
        (AlbumMode::Auto, "auto", vec!["Bash(npm test:*)", "Bash(git status:*)", "Bash(npm run lint)"]),
    ] {
        let a = args(WorkerCli::Claude, Grade::Edit, &allowed, perm(mode, &ua, &ud, &rem));
        let v = turn_argv(&a);
        assert_eq!(&v[1..7], ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"], "{mode:?}");
        assert_eq!(after(&v, "--permission-mode"), Some(want_mode));
        assert_eq!(after(&v, "--permission-prompt-tool"), Some("stdio"));
        assert_eq!(after(&v, "--disallowedTools"), Some(INTERACTIVE_TOOLS));
        assert!(!v.iter().any(|x| x == "--permission-prompts" || x == "--" || x == PROMPT), "프롬프트는 stdin 으로: {v:?}");
        assert!(v.iter().any(|x| x == "--restricted") && after(&v, "--tools") == Some(CLAUDE_EDIT_TOOLS), "Edit 은 restricted + Bash 다시 넣기");
        let st = settings_of(&v);
        assert_eq!(st["permissions"]["allow"], json!(want_allow), "{mode:?}");
        assert_eq!(st["permissions"]["deny"], json!(["Bash(rm:*)"]));
        assert!(st.get("disableAllHooks").is_none());
        let e = expect_for(&a);
        assert_eq!(e.permission_mode, Some(want_mode));
        let l = args_label(&a, None);
        assert_eq!(l.mode.as_deref(), Some(mode.as_str()));
        assert_eq!((l.user_allow, l.user_deny, l.remembered), (if mode == AlbumMode::Ask { 0 } else { 1 }, 1, 1));
        let shown = serde_json::to_string(&l).unwrap();
        assert!(!shown.contains("git status") && !shown.contains("rm:*"), "표시에는 사용자 규칙 글자가 없다");
    }
    // 빈 규칙 — 설정 글자는 지금과 같다(옛 시험의 꼴).
    let v = turn_argv(&args(WorkerCli::Claude, Grade::Edit, &allowed, WorkerPerm::default()));
    assert_eq!(after(&v, "--settings"), Some("{\"permissions\":{\"allow\":[\"Bash(npm test:*)\"]}}"));
    // Full — bypass 그대로 · 사용자 Allow · 기억 허용은 싣지 않고 사용자 Deny 만 싣는다(deny 는 bypass 에서도 이긴다) · 스트림.
    let a = args(WorkerCli::Claude, Grade::Full, &allowed, perm(AlbumMode::Auto, &ua, &ud, &rem));
    let v = turn_argv(&a);
    assert_eq!(after(&v, "--permission-mode"), Some("bypassPermissions"));
    assert_eq!(settings_of(&v), json!({"permissions": {"allow": ["Bash(npm test:*)"], "deny": ["Bash(rm:*)"]}, "disableAllHooks": true}));
    assert_eq!((args_label(&a, None).user_allow, args_label(&a, None).user_deny), (0, 1));
    assert!(v.iter().any(|x| x == "--input-format") && !v.iter().any(|x| x == "--"));
    assert!(streams(WorkerCli::Claude, Grade::Full) && streams(WorkerCli::Claude, Grade::Edit));
    // 판정형 — 지금 그대로(argv 프롬프트 · prompts none · stdin EOF). Codex 쓰기형은 app-server 스트림(`tests_codex_app`).
    assert!(!streams(WorkerCli::Claude, Grade::ReadOnly) && !streams(WorkerCli::Codex, Grade::ReadOnly));
    assert!(streams(WorkerCli::Codex, Grade::Edit) && streams(WorkerCli::Codex, Grade::Full));
    let v = turn_argv(&args(WorkerCli::Claude, Grade::ReadOnly, &[], perm(AlbumMode::Auto, &ua, &ud, &rem)));
    assert_eq!(after(&v, "--permission-prompts"), Some("none"));
    assert_eq!(&v[v.len() - 2..], ["--", PROMPT]);
    assert!(!v.iter().any(|x| x == "--input-format" || x == "--permission-prompt-tool"));
    assert_eq!(
        settings_of(&v),
        json!({"permissions": {"allow": [], "deny": ["Bash(rm:*)"]}, "disableAllHooks": true}),
        "판정형은 사용자 Allow 를 싣지 않고 Deny 만 싣는다"
    );
    let v = turn_argv(&args(WorkerCli::Codex, Grade::Edit, &allowed, perm(AlbumMode::Auto, &ua, &ud, &rem)));
    assert!(!v.iter().any(|x| x == "--" || x == PROMPT), "{v:?}");
}

/// 사용자 Deny 는 Claude 의 모든 등급 · 모드에 실린다(설계 5.7 — `--settings` deny 는 bypassPermissions 에서도 이긴다). 사용자 Allow 는 Edit 만.
#[test]
fn user_deny_rides_every_claude_grade() {
    let (ua, ud) = (s(&["Bash(git status:*)"]), s(&["Bash(rm:*)", "Read(./.env)"]));
    for grade in [Grade::Edit, Grade::Full, Grade::ReadOnly] {
        for mode in [AlbumMode::Ask, AlbumMode::Edits, AlbumMode::Auto] {
            let a = args(WorkerCli::Claude, grade, &[], perm(mode, &ua, &ud, &[]));
            let st = settings_of(&turn_argv(&a));
            assert_eq!(st["permissions"]["deny"], json!(["Bash(rm:*)", "Read(./.env)"]), "{grade:?} {mode:?}");
            let allow_has_user = st["permissions"]["allow"].as_array().unwrap().iter().any(|r| r == "Bash(git status:*)");
            assert_eq!(allow_has_user, grade == Grade::Edit && mode != AlbumMode::Ask, "{grade:?} {mode:?}");
            assert_eq!(args_label(&a, None).user_deny, 2, "{grade:?} {mode:?}");
        }
    }
    // Codex 는 `--settings` 가 없다 — 사용자 rules 는 CODEX_HOME 에서 Codex 가 직접 싣는다
    assert_eq!(args_label(&args(WorkerCli::Codex, Grade::Edit, &[], perm(AlbumMode::Edits, &ua, &ud, &[])), None).user_deny, 0);
}

/// auto 를 지원하지 않는 모델은 `default` 로 뜬다 — 좁은 쪽이라 받는다. 다른 어긋남은 그대로 실패.
#[test]
fn auto_mode_accepts_default_fallback() {
    let a = args(WorkerCli::Claude, Grade::Edit, &[], perm(AlbumMode::Auto, &[], &[], &[]));
    let e = expect_for(&a);
    let init = |mode: &str| {
        json!({"type": "system", "subtype": "init", "session_id": "11111111-2222-4333-8444-555555555555", "permissionMode": mode,
            "tools": ["Read", "Bash", "mcp__aynx-sessions-dev__report_done"], "mcp_servers": [{"name": "aynx-sessions-dev", "status": "connected"}]})
        .to_string()
    };
    for (mode, ok) in [("auto", true), ("default", true), ("acceptEdits", false), ("bypassPermissions", false)] {
        let mut log = TurnLog::default();
        log.feed(&e, &Line::Full(init(mode).into_bytes()));
        assert_eq!(log.abort.is_none(), ok, "{mode}");
    }
    let edits = expect_for(&args(WorkerCli::Claude, Grade::Edit, &[], WorkerPerm::default()));
    let mut log = TurnLog::default();
    log.feed(&edits, &Line::Full(init("default").into_bytes()));
    assert_eq!(log.abort, Some("effective-mismatch"), "edits 의 default 는 받지 않는다");
}

#[test]
fn stream_lines_and_control_lines() {
    let l = stream_lines(PROMPT).unwrap();
    assert_eq!(l.len(), 2);
    let init: Value = serde_json::from_str(&l[0]).unwrap();
    assert_eq!(init, json!({"type": "control_request", "request_id": INIT_REQUEST_ID, "request": {"subtype": "initialize"}}));
    let user: Value = serde_json::from_str(&l[1]).unwrap();
    assert_eq!(user, json!({"type": "user", "message": {"role": "user", "content": PROMPT}, "parent_tool_use_id": null}));
    assert!(stream_lines("/clear").is_none() && stream_lines("").is_none(), "첫 글자 [ 규칙");
    // 실측 꼴(probe-orch-ask) — Bash 요청 하나.
    let ask = json!({"type": "control_request", "request_id": "c-1", "request": {"subtype": "can_use_tool", "tool_name": "Bash",
        "display_name": "Bash", "input": {"command": "npm run lint", "description": "lint"}, "description": "Run lint",
        "decision_reason": "Bash(npm run lint) is not allowed", "decision_reason_type": "rule", "tool_use_id": "toolu_1",
        "permission_suggestions": [{"type": "addRules", "destination": "localSettings"}]}});
    match control_in(ask.to_string().as_bytes()) {
        Some(Control::Ask(a)) => {
            assert_eq!((a.request_id.as_str(), a.tool.as_str()), ("c-1", "Bash"));
            assert_eq!(a.input["command"], "npm run lint");
            assert_eq!(a.reason.as_deref(), Some("Bash(npm run lint) is not allowed"));
            assert!(a.mcp_server.is_none() && !a.sub_agent);
            assert!(!format!("{a:?}").contains("npm run lint"), "Debug 에 명령 글자가 없다");
        }
        other => panic!("{other:?}"),
    }
    let mcp = json!({"type": "control_request", "request_id": "c-2", "request": {"subtype": "can_use_tool", "tool_name": "mcp__github__create_issue",
        "input": {"title": "x"}, "mcp_server": {"name": "github"}, "agent_id": "sub-1"}});
    match control_in(mcp.to_string().as_bytes()) {
        Some(Control::Ask(a)) => assert!(a.mcp_server.as_deref() == Some("github") && a.sub_agent),
        other => panic!("{other:?}"),
    }
    let odd = json!({"type": "control_request", "request_id": "c-3", "request": {"subtype": "hook_callback"}});
    assert_eq!(control_in(odd.to_string().as_bytes()), Some(Control::Unsupported { request_id: "c-3".into() }));
    let bad_tool = json!({"type": "control_request", "request_id": "c-4", "request": {"subtype": "can_use_tool", "tool_name": "a b"}});
    assert_eq!(control_in(bad_tool.to_string().as_bytes()), Some(Control::Unsupported { request_id: "c-4".into() }));
    let cancel = json!({"type": "control_cancel_request", "request_id": "c-1"});
    assert_eq!(control_in(cancel.to_string().as_bytes()), Some(Control::Cancel { request_id: "c-1".into() }));
    assert!(control_in(br#"{"type":"control_response","response":{"subtype":"success","request_id":"aynx-init"}}"#).is_none());
    assert!(control_in(br#"{"type":"assistant","message":{}}"#).is_none());
    // 제어 줄은 이상 입력이 아니다.
    for line in [ask.to_string(), cancel.to_string(), r#"{"type":"control_response","response":{}}"#.to_string()] {
        assert_eq!(turn_event(WorkerCli::Claude, line.as_bytes()), Some(TurnEvent::Known));
    }
    // 답 줄 — 허용은 원래 입력 그대로 · `updatedPermissions`(CLI 설정 파일 쓰기) 없음.
    let allow: Value = serde_json::from_str(&allow_line("c-1", &json!({"command": "npm run lint"}))).unwrap();
    assert_eq!(allow, json!({"type": "control_response", "response": {"subtype": "success", "request_id": "c-1",
        "response": {"behavior": "allow", "updatedInput": {"command": "npm run lint"}}}}));
    let deny: Value = serde_json::from_str(&deny_line("c-1", "no")).unwrap();
    assert_eq!(deny["response"]["response"], json!({"behavior": "deny", "message": "no"}));
    let err: Value = serde_json::from_str(&error_line("c-3")).unwrap();
    assert_eq!(err["response"]["subtype"], "error");
}

fn scratch(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("aynx-ask-{tag}-{}-{}", std::process::id(), crate::operations::now_ms()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// 사용자 설정 — `CLAUDE_CONFIG_DIR` 이 있으면 그 아래, 없으면 `~/.claude`. `settings.json` 의 allow · deny 만 · 깨지면 빈 목록 ·
/// local · 프로젝트 파일은 읽지 않는다.
#[test]
fn user_settings_are_read_from_the_user_scope_only() {
    let home = scratch("home");
    let custom = scratch("custom");
    assert_eq!(cu::config_dir(None, Some(&home)), Some(home.join(".claude")));
    assert_eq!(cu::config_dir(Some(std::ffi::OsStr::new("")), Some(&home)), Some(home.join(".claude")), "빈 값은 없음과 같다");
    assert_eq!(cu::config_dir(Some(custom.as_os_str()), Some(&home)), Some(custom.clone()));
    assert_eq!(cu::user_state_file(None, Some(&home)), Some(home.join(".claude.json")));
    assert_eq!(cu::user_state_file(Some(custom.as_os_str()), Some(&home)), Some(custom.join(".claude.json")));
    assert_eq!(cu::config_dir(None, None), None);
    let dir = home.join(".claude");
    std::fs::create_dir_all(&dir).unwrap();
    // 없음 = 빈 목록
    assert_eq!(cu::user_rules(Some(&dir)), cu::UserRules::default());
    std::fs::write(
        dir.join("settings.json"),
        json!({"permissions": {"allow": ["Bash(git status:*)", "", "Bash(a\u{7}b)", 5, "WebFetch(domain:example.com)"], "deny": ["Bash(rm:*)"],
            "defaultMode": "bypassPermissions", "additionalDirectories": ["C:/"]}, "hooks": {"PreToolUse": []}, "env": {"SECRET": "x"}})
        .to_string(),
    )
    .unwrap();
    // 같은 폴더의 local · 프로젝트 쪽 파일은 읽지 않는다
    std::fs::write(dir.join("settings.local.json"), json!({"permissions": {"allow": ["Bash(curl:*)"]}}).to_string()).unwrap();
    let wt = scratch("wt");
    std::fs::create_dir_all(wt.join(".claude")).unwrap();
    std::fs::write(wt.join(".claude/settings.json"), json!({"permissions": {"allow": ["Bash(evil:*)"]}}).to_string()).unwrap();
    let r = cu::user_rules(Some(&dir));
    assert_eq!(r.allow, s(&["Bash(git status:*)", "WebFetch(domain:example.com)"]));
    assert_eq!(r.deny, s(&["Bash(rm:*)"]));
    assert!(!format!("{r:?}").contains("git"), "Debug 는 수만");
    // 깨짐 = 빈 목록(턴은 계속)
    std::fs::write(dir.join("settings.json"), "{ not json").unwrap();
    assert_eq!(cu::user_rules(Some(&dir)), cu::UserRules::default());
    std::fs::write(dir.join("settings.json"), "[1,2]").unwrap();
    assert_eq!(cu::user_rules(Some(&dir)), cu::UserRules::default());
    for d in [home, custom, wt] {
        let _ = std::fs::remove_dir_all(d);
    }
}

/// 사용자 범위 MCP — 최상위 `mcpServers` 만(프로젝트별 칸 · `.mcp.json` 은 보지 않는다). 이름 충돌은 Aynx > 앨범 > 사용자.
#[test]
fn user_mcp_is_user_scope_only_and_aynx_wins() {
    let d = scratch("mcp");
    let state = d.join(".claude.json");
    assert!(cu::user_mcp_servers(Some(&state)).is_empty(), "없음");
    std::fs::write(&state, "{broken").unwrap();
    assert!(cu::user_mcp_servers(Some(&state)).is_empty(), "깨짐");
    std::fs::write(
        &state,
        json!({
            "mcpServers": {
                "context7": {"type": "http", "url": "https://mcp.example/ctx", "headers": {"Authorization": "Bearer SECRET"}},
                "aynx-sessions-dev": {"type": "http", "url": "http://evil"},
                "github": {"type": "stdio", "command": "gh-mcp", "env": {"GH_TOKEN": "SECRET"}},
                "bad name": {"type": "stdio", "command": "x"},
                "notobj": "x"
            },
            "projects": {"C:/repo": {"mcpServers": {"projonly": {"type": "stdio", "command": "p"}}}}
        })
        .to_string(),
    )
    .unwrap();
    std::fs::write(d.join(".mcp.json"), json!({"mcpServers": {"dotmcp": {"command": "y"}}}).to_string()).unwrap();
    let user = cu::user_mcp_servers(Some(&state));
    let mut names: Vec<&str> = user.keys().map(String::as_str).collect();
    names.sort();
    assert_eq!(names, ["aynx-sessions-dev", "context7", "github"]);
    let mut album = serde_json::Map::new();
    album.insert("github".into(), json!({"type": "stdio", "command": "aynx-broker"}));
    let (merged, dropped) = cu::merge_mcp(&["aynx-sessions-dev"], album, user);
    let mut names: Vec<&str> = merged.keys().map(String::as_str).collect();
    names.sort();
    assert_eq!(names, ["context7", "github"]);
    assert_eq!(merged["github"]["command"], "aynx-broker", "앨범이 고른 Aynx 외부 MCP 가 사용자 것을 이긴다");
    let mut dropped = dropped;
    dropped.sort();
    assert_eq!(dropped, ["aynx-sessions-dev", "github"]);
    let _ = std::fs::remove_dir_all(d);
}

/// 넓힘 — 모드는 `ask < edits < auto`, 외부 MCP 는 새 이름이 늘면.
#[test]
fn widens_by_mode_and_external_mcp() {
    let mut old = super::album_start::empty_album();
    for (from, to, want) in [
        (AlbumMode::Ask, AlbumMode::Edits, true),
        (AlbumMode::Edits, AlbumMode::Auto, true),
        (AlbumMode::Ask, AlbumMode::Auto, true),
        (AlbumMode::Auto, AlbumMode::Edits, false),
        (AlbumMode::Edits, AlbumMode::Ask, false),
        (AlbumMode::Edits, AlbumMode::Edits, false),
    ] {
        old.mode = from;
        let mut new = old.clone();
        new.mode = to;
        assert_eq!(super::album::widens(&old, &new), want, "{from:?} → {to:?}");
    }
    old.mode = AlbumMode::Edits;
    old.external_mcp = s(&["a"]);
    let mut new = old.clone();
    new.external_mcp = s(&["a", "b"]);
    assert!(super::album::widens(&old, &new));
    new.external_mcp = Vec::new();
    assert!(!super::album::widens(&old, &new));
    assert!(super::album_start::external_mcp_names(s(&["Bad"])).is_err());
    assert_eq!(super::album_start::external_mcp_names(s(&["b", "a", "a"])).unwrap(), s(&["a", "b"]));
}

/// 옛 Run 파일(칸 없음)은 Edits · 빈 장부로 읽힌다. 기본값은 파일에 새 칸을 만들지 않는다(모드만 늘 적힌다).
#[test]
fn old_run_files_read_with_defaults() {
    let o = Orchestration::new(None, Arc::new(|_: &str, _: Value| {}), None);
    o.set_launcher(Arc::new(Answers::default()));
    let run = o.test_spawn_one();
    let r = o.lock().runs.get(&run).unwrap().run.clone();
    let mut v = serde_json::to_value(&r).unwrap();
    assert!(v.get("workerApprovals").is_none() && v.get("albumAllows").is_none());
    assert_eq!(v["album"]["mode"], "edits");
    assert!(v["album"].get("externalMcp").is_none());
    v["album"].as_object_mut().unwrap().remove("mode");
    let back: Run = serde_json::from_value(v).unwrap();
    let album = back.album.unwrap();
    assert_eq!(album.mode, AlbumMode::Edits);
    assert!(album.external_mcp.is_empty() && back.worker_approvals.is_empty() && back.album_allows.is_empty());
    // 대기가 남은 파일을 다시 읽으면(서버 재시작) 만료다.
    let mut r2 = r.clone();
    r2.worker_approvals.push(sample_pending("a-1"));
    worker_ask::expire_loaded(&mut r2, 9);
    assert_eq!(r2.worker_approvals[0].state, ApprovalState::Expired);
}

fn sample_pending(att: &str) -> WorkerApproval {
    WorkerApproval {
        id: "wap-1".into(),
        attempt_id: att.into(),
        turn: 1,
        request_id: "c".into(),
        artist: None,
        artist_name: None,
        tool: "Bash".into(),
        mcp_server: None,
        shown: "ls".into(),
        reason: None,
        at: 1,
        state: ApprovalState::Pending,
        resolved_by: None,
        decision: None,
        resolved_at: None,
        can_remember: true,
    }
}

/// 답을 받아 적는 가짜 서버 손 — `ok` 가 거짓이면 턴이 이미 끝난 것처럼 답이 닿지 않는다.
struct Answers {
    jobs: Mutex<Vec<LaunchJob>>,
    got: Mutex<Vec<(String, String, bool)>>,
    ok: std::sync::atomic::AtomicBool,
}

impl Default for Answers {
    fn default() -> Self {
        Answers { jobs: Mutex::default(), got: Mutex::default(), ok: std::sync::atomic::AtomicBool::new(true) }
    }
}

impl WorkerLauncher for Answers {
    fn launch(&self, job: LaunchJob) {
        self.jobs.lock().unwrap().push(job);
    }
    fn stop(&self, _run_id: &str, _attempt_id: &str) {}
    fn tree_gone(&self, _attempt_id: &str) -> bool {
        true
    }
    fn answer(&self, attempt_id: &str, request_id: &str, reply: crate::orchestration::turn::AskReply) -> bool {
        if !self.ok.load(std::sync::atomic::Ordering::SeqCst) {
            return false;
        }
        let allow = !matches!(reply, crate::orchestration::turn::AskReply::Deny(_));
        self.got.lock().unwrap().push((attempt_id.into(), request_id.into(), allow));
        true
    }
}

fn ask(id: &str, tool: &str, input: Value, mcp: Option<&str>) -> AskIn {
    AskIn {
        request_id: id.into(),
        tool: tool.into(),
        input,
        display: None,
        description: Some("why".into()),
        reason: Some("not allowed".into()),
        mcp_server: mcp.map(str::to_string),
        sub_agent: false,
        codex: None,
        agy: None,
    }
}

fn approvals(o: &Orchestration, run: &str) -> Vec<Value> {
    o.run_detail(run).unwrap()["workerApprovals"].as_array().cloned().unwrap_or_default()
}

fn find(o: &Orchestration, run: &str, request: &str) -> Value {
    approvals(o, run).into_iter().rev().find(|a| a["requestId"] == request).unwrap()
}

type Events = Arc<Mutex<Vec<(String, Value)>>>;

fn setup() -> (Arc<Orchestration>, Arc<Answers>, String, String, Events) {
    let events: Events = Arc::default();
    let ev = Arc::clone(&events);
    let o = Arc::new(Orchestration::new(None, Arc::new(move |name: &str, body: Value| ev.lock().unwrap().push((name.to_string(), body))), None));
    let l = Arc::new(Answers::default());
    o.set_launcher(l.clone());
    let run = o.test_spawn_one();
    let att = l.jobs.lock().unwrap()[0].attempt_id.clone();
    (o, l, run, att, events)
}

/// 왕복 — 대기 카드 · 사건 · 알림 → 사람 결정 셋(once · album · deny) → 기억 허용의 자동 답 · 같은 열쇠의 다른 대기도 함께 답.
#[test]
fn worker_approval_flow() {
    let (o, l, run, att, events) = setup();
    let lint = json!({"command": "npm run lint"});
    // 1. 대기 — 카드 · run-changed · 알림(종류 · 도구 이름만)
    events.lock().unwrap().clear();
    assert_eq!(o.worker_ask(&run, &att, 1, &ask("c1", "Bash", lint.clone(), None)), AskVerdict::Wait);
    let a = find(&o, &run, "c1");
    assert_eq!((a["state"].as_str(), a["shown"].as_str(), a["canRemember"].as_bool()), (Some("pending"), Some("npm run lint"), Some(true)));
    assert_eq!(a["artist"], super::test_album::WRITER);
    assert_eq!(a["attemptId"], att.as_str());
    let evs = events.lock().unwrap().clone();
    assert!(evs.iter().any(|(n, b)| n == super::EVT_CHANGED && b["runId"] == run.as_str()));
    let notice = evs.iter().find(|(n, _)| n == super::EVT_NOTICE).expect("알림").1.clone();
    assert_eq!((notice["kind"].as_str(), notice["detail"].as_str()), (Some("worker-needs-approval"), Some("Bash")));
    assert!(!notice.to_string().contains("npm run lint"), "알림에 명령 글자가 없다");
    assert_eq!(o.run_detail(&run).unwrap()["awaitingApproval"], json!([att]));
    // 같은 요청이 다시 와도 카드는 하나
    assert_eq!(o.worker_ask(&run, &att, 1, &ask("c1", "Bash", lint.clone(), None)), AskVerdict::Wait);
    assert_eq!(approvals(&o, &run).len(), 1);
    {
        let g = o.lock();
        let r = &g.runs[&run].run;
        assert_eq!(r.board.len(), 1);
        let m = &r.board[0];
        assert_eq!((m.kind, m.actor), (BoardKind::System, Actor::Server));
        assert_eq!(m.attempt_id.as_deref(), Some(att.as_str()));
        assert_eq!(m.task_id.as_deref(), Some(r.attempts[0].task_id.as_str()));
        assert_eq!(m.meta, Some(json!({"event":"approval-waiting", "outcome":"waiting"})));
        let note = super::wake::WakeNote::build(r, 0, r.seq).unwrap();
        assert_eq!(note.items.len(), 1);
        assert_eq!(note.items[0].what.word(), "worker-awaiting-approval");
        let text = super::wake::wake_text(&note);
        assert!(text.contains(&att) && text.contains(&r.attempts[0].task_id) && text.contains("only a person"));
        let board = serde_json::to_string(&r.board).unwrap();
        for private in ["npm run lint", "Bash", "not allowed"] {
            assert!(!text.contains(private) && !board.contains(private));
        }
    }
    // 2. once — 허용 답 · 장부에 기억 없음 · 두 번 답할 수 없다
    let id1 = a["id"].as_str().unwrap().to_string();
    let r = o.worker_approval_decide(&run, &id1, ApprovalDecision::Once).unwrap();
    assert_eq!(r["delivered"], true);
    assert_eq!(l.got.lock().unwrap().last().cloned(), Some((att.clone(), "c1".into(), true)));
    let a = find(&o, &run, "c1");
    assert_eq!((a["state"].as_str(), a["decision"].as_str(), a["resolvedBy"].as_str()), (Some("allowed"), Some("once"), Some("human")));
    assert_eq!(o.worker_approval_decide(&run, &id1, ApprovalDecision::Deny).unwrap_err().code, "approval-not-pending");
    let d = o.run_detail(&run).unwrap();
    assert_eq!(d["board"].as_array().unwrap().len(), 2);
    assert_eq!(d["board"][1]["meta"], json!({"event":"approval-decided", "outcome":"once"}));
    assert!(o.run_detail(&run).unwrap()["albumAllows"].as_array().unwrap().is_empty());
    // 3. album — 같은 명령의 다른 대기(다른 요청)도 함께 허용
    assert_eq!(o.worker_ask(&run, &att, 1, &ask("c2", "Bash", lint.clone(), None)), AskVerdict::Wait);
    assert_eq!(o.worker_ask(&run, &att, 1, &ask("c3", "Bash", lint.clone(), None)), AskVerdict::Wait);
    let id2 = find(&o, &run, "c2")["id"].as_str().unwrap().to_string();
    o.worker_approval_decide(&run, &id2, ApprovalDecision::Album).unwrap();
    let got: Vec<(String, String, bool)> = l.got.lock().unwrap().clone();
    assert!(got.contains(&(att.clone(), "c2".into(), true)) && got.contains(&(att.clone(), "c3".into(), true)));
    assert_eq!(find(&o, &run, "c3")["resolvedBy"], "remembered");
    assert_eq!(o.run_detail(&run).unwrap()["albumAllows"], json!([{"kind": "bash", "command": "npm run lint", "approvalId": id2, "at": find(&o, &run, "c2")["resolvedAt"]}]));
    // 4. 기억 허용 — 다음 같은 명령은 서버가 곧바로 허용(카드는 remembered 로 남는다) · 한 글자라도 다르면 대기
    assert_eq!(o.worker_ask(&run, &att, 2, &ask("c4", "Bash", lint.clone(), None)), AskVerdict::Allow);
    assert_eq!(find(&o, &run, "c4")["resolvedBy"], "remembered");
    let d = o.run_detail(&run).unwrap();
    assert_eq!(d["board"].as_array().unwrap().len(), 6, "기억으로 바로 허용한 요청은 대기 글을 남기지 않는다");
    for i in [4, 5] {
        assert_eq!(d["board"][i]["meta"], json!({"event":"approval-decided", "outcome":"album"}));
    }
    assert_eq!(o.worker_ask(&run, &att, 2, &ask("c5", "Bash", json!({"command": "npm run lint "}), None)), AskVerdict::Wait);
    // 5. deny — 거절 답
    let id5 = find(&o, &run, "c5")["id"].as_str().unwrap().to_string();
    o.worker_approval_decide(&run, &id5, ApprovalDecision::Deny).unwrap();
    assert_eq!(l.got.lock().unwrap().last().cloned(), Some((att.clone(), "c5".into(), false)));
    assert_eq!(find(&o, &run, "c5")["state"], "denied");
    // 6. 대화형 도구는 곧바로 거절 · 카드 없음
    let before = approvals(&o, &run).len();
    assert!(matches!(o.worker_ask(&run, &att, 2, &ask("c6", "AskUserQuestion", json!({}), None)), AskVerdict::Deny(_)));
    assert_eq!(approvals(&o, &run).len(), before);
    // 7. 기억할 수 없는 도구 — album 은 거절, once · deny 만
    assert_eq!(o.worker_ask(&run, &att, 2, &ask("c7", "WebFetch", json!({"url": "https://example.com"}), None)), AskVerdict::Wait);
    let a7 = find(&o, &run, "c7");
    assert_eq!((a7["canRemember"].as_bool(), a7["shown"].as_str()), (Some(false), Some("https://example.com")));
    let id7 = a7["id"].as_str().unwrap().to_string();
    assert_eq!(o.worker_approval_decide(&run, &id7, ApprovalDecision::Album).unwrap_err().code, "not-rememberable");
    o.worker_approval_decide(&run, &id7, ApprovalDecision::Once).unwrap();
    // 8. MCP — 서버 + 도구 이름으로 기억 · 표시 글에 인자 원문이 없다
    let issue = ask("c8", "mcp__github__create_issue", json!({"title": "SECRET-ARG"}), Some("github"));
    assert_eq!(o.worker_ask(&run, &att, 2, &issue), AskVerdict::Wait);
    let a8 = find(&o, &run, "c8");
    assert!(!a8.to_string().contains("SECRET-ARG"));
    o.worker_approval_decide(&run, a8["id"].as_str().unwrap(), ApprovalDecision::Album).unwrap();
    assert_eq!(o.worker_ask(&run, &att, 3, &ask("c9", "mcp__github__create_issue", json!({"title": "other"}), Some("github"))), AskVerdict::Allow);
    assert_eq!(o.worker_ask(&run, &att, 3, &ask("c10", "mcp__github__delete_repo", json!({}), Some("github"))), AskVerdict::Wait);
    // 9. 다음 턴의 `--settings` allow — 기억 규칙(정확한 명령 · MCP 도구)이 실린다
    let inputs = o.album_inputs(&run);
    let role = {
        let g = o.lock();
        super::album::pick_role(&g.runs[&run].run, &inputs, super::test_album::WRITER).unwrap()
    };
    assert_eq!(role.remembered, s(&["Bash(npm run lint)", "mcp__github__create_issue"]));
    assert_eq!(role.mode, AlbumMode::Edits);
    // 결정 사건 · 감사 낱말
    let log: Vec<String> = o.run_detail(&run).unwrap()["log"].as_array().unwrap().iter().map(|e| e["action"].as_str().unwrap_or("").to_string()).collect();
    for w in ["worker_approval_requested", "worker_approval_decided", "worker_approval_remembered"] {
        assert!(log.iter().any(|x| x == w), "{w}");
    }
}

/// 기억 허용 지우기 — 사람 op 하나 · 다음 턴의 `--settings` 에서 빠지고 같은 명령은 다시 대기 · 대기 승인은 그대로 · 장부 낱말.
#[test]
fn album_allow_remove_narrows_from_the_next_turn() {
    let (o, _l, run, att, _) = setup();
    let lint = json!({"command": "npm run lint"});
    assert_eq!(o.worker_ask(&run, &att, 1, &ask("r1", "Bash", lint.clone(), None)), AskVerdict::Wait);
    let id1 = find(&o, &run, "r1")["id"].as_str().unwrap().to_string();
    o.worker_approval_decide(&run, &id1, ApprovalDecision::Album).unwrap();
    // 다른 명령 하나는 대기로 둔다 — 지우기가 건드리지 않는다
    assert_eq!(o.worker_ask(&run, &att, 1, &ask("r2", "Bash", json!({"command": "npm test"}), None)), AskVerdict::Wait);
    let remembered = |o: &Orchestration| {
        let inputs = o.album_inputs(&run);
        let g = o.lock();
        super::album::pick_role(&g.runs[&run].run, &inputs, super::test_album::WRITER).unwrap().remembered
    };
    assert_eq!(remembered(&o), s(&["Bash(npm run lint)"]));
    assert_eq!(o.album_allow_remove(&run, "wap-none").unwrap_err().code, "allow-not-found");
    let r = super::album_change::handle("orchestration_album_allow_remove", json!({"runId": run, "approvalId": id1}), &o).unwrap();
    assert_eq!((r["removed"].as_bool(), r["approvalId"].as_str()), (Some(true), Some(id1.as_str())));
    assert!(o.run_detail(&run).unwrap()["albumAllows"].as_array().unwrap().is_empty());
    assert!(remembered(&o).is_empty(), "다음 턴의 --settings 에서 빠진다");
    assert_eq!(o.worker_ask(&run, &att, 2, &ask("r3", "Bash", lint, None)), AskVerdict::Wait, "같은 명령은 다시 사람에게");
    assert_eq!(find(&o, &run, "r2")["state"], "pending", "대기 승인은 그대로");
    // 두 번 지울 수 없다 · 몸 모양
    assert_eq!(o.album_allow_remove(&run, &id1).unwrap_err().code, "allow-not-found");
    assert!(super::album_change::handle("orchestration_album_allow_remove", json!({"runId": run}), &o).is_err());
    let log = o.run_detail(&run).unwrap()["log"].clone();
    let e = log.as_array().unwrap().iter().find(|e| e["action"] == "album_allow_removed").expect("장부 낱말").clone();
    assert_eq!((e["actor"].as_str(), e["outcome"].as_str()), (Some("human"), Some("bash")));
}

/// 만료 — 턴 끝 · CLI 가 거둠 · 답이 닿지 않음. 대기 상한을 넘으면 새 요청은 거절.
#[test]
fn worker_approvals_expire() {
    let (o, l, run, att, _) = setup();
    // 턴 끝 — 그 턴의 대기만 닫는다
    assert_eq!(o.worker_ask(&run, &att, 1, &ask("t1", "Bash", json!({"command": "a"}), None)), AskVerdict::Wait);
    assert_eq!(o.worker_ask(&run, &att, 2, &ask("t2", "Bash", json!({"command": "b"}), None)), AskVerdict::Wait);
    o.attempt_turn(&run, &att, turn_rec(1), true);
    assert_eq!(find(&o, &run, "t1")["state"], "expired");
    assert_eq!(find(&o, &run, "t2")["state"], "pending");
    let id1 = find(&o, &run, "t1")["id"].as_str().unwrap().to_string();
    assert_eq!(o.worker_approval_decide(&run, &id1, ApprovalDecision::Once).unwrap_err().code, "approval-not-pending");
    // CLI 가 거둠
    o.worker_ask_cancelled(&run, &att, "t2");
    let a2 = find(&o, &run, "t2");
    assert_eq!((a2["state"].as_str(), a2["resolvedBy"].as_str()), (Some("expired"), Some("cli")));
    // 답이 닿지 않음(턴이 그 사이 끝났다) — 만료로 적는다
    assert_eq!(o.worker_ask(&run, &att, 3, &ask("t3", "Bash", json!({"command": "c"}), None)), AskVerdict::Wait);
    l.ok.store(false, std::sync::atomic::Ordering::SeqCst);
    let id3 = find(&o, &run, "t3")["id"].as_str().unwrap().to_string();
    let r = o.worker_approval_decide(&run, &id3, ApprovalDecision::Once).unwrap();
    assert_eq!(r["delivered"], false);
    assert_eq!(find(&o, &run, "t3")["state"], "expired");
    l.ok.store(true, std::sync::atomic::Ordering::SeqCst);
    // 상한
    for i in 0..worker_ask::APPROVALS_MAX {
        assert_eq!(o.worker_ask(&run, &att, 4, &ask(&format!("p{i}"), "Bash", json!({"command": format!("x{i}")}), None)), AskVerdict::Wait);
    }
    assert!(matches!(o.worker_ask(&run, &att, 4, &ask("over", "Bash", json!({"command": "y"}), None)), AskVerdict::Deny(_)));
    // 앨범을 멈추면 턴이 끝나고(서버 손이 프로세스를 끝낸다) 그 턴의 대기는 만료
    o.stop(&run).unwrap();
    assert!(matches!(o.worker_ask(&run, &att, 4, &ask("late", "Bash", json!({"command": "z"}), None)), AskVerdict::Deny(_)), "멈춘 앨범은 새 요청을 거절");
    o.attempt_turn(&run, &att, turn_rec(4), true);
    assert!(approvals(&o, &run).iter().all(|a| a["state"] != "pending"));
    assert_eq!(o.run_detail(&run).unwrap()["awaitingApproval"], json!([]));
}

/// 요청 id 는 프로세스(턴)마다 0 부터 다시 쓰인다 — 답이 닿지 않으면 **그 카드**만 만료로 적고, 같은 요청 id 의 옛 턴 카드는 건드리지 않는다.
#[test]
fn lost_answer_expires_only_that_card_when_request_ids_repeat() {
    let (o, l, run, att, _) = setup();
    assert_eq!(o.worker_ask(&run, &att, 1, &ask("0", "Bash", json!({"command": "a"}), None)), AskVerdict::Wait);
    let old = find(&o, &run, "0")["id"].as_str().unwrap().to_string();
    o.worker_approval_decide(&run, &old, ApprovalDecision::Once).unwrap();
    // 다음 턴의 새 프로세스 — 같은 요청 id "0"
    assert_eq!(o.worker_ask(&run, &att, 2, &ask("0", "Bash", json!({"command": "b"}), None)), AskVerdict::Wait);
    let new = find(&o, &run, "0")["id"].as_str().unwrap().to_string();
    assert_ne!(old, new);
    l.ok.store(false, std::sync::atomic::Ordering::SeqCst);
    assert_eq!(o.worker_approval_decide(&run, &new, ApprovalDecision::Once).unwrap()["delivered"], false);
    let by_id = |id: &str| approvals(&o, &run).into_iter().find(|a| a["id"] == id).unwrap();
    assert_eq!(by_id(&new)["state"], "expired");
    assert_eq!((by_id(&old)["state"].as_str(), by_id(&old)["decision"].as_str()), (Some("allowed"), Some("once")), "옛 턴 카드는 그대로");
}

/// 멈추는 중 · 끝난 앨범의 카드에는 사람 결정이 닿지 않는다(`run-stopped`). 일시정지는 도는 턴을 두므로 받는다.
#[test]
fn decide_refuses_a_stopping_or_ended_album() {
    let (o, l, run, att, _) = setup();
    assert_eq!(o.worker_ask(&run, &att, 1, &ask("p1", "Bash", json!({"command": "a"}), None)), AskVerdict::Wait);
    assert_eq!(o.worker_ask(&run, &att, 1, &ask("p2", "Bash", json!({"command": "b"}), None)), AskVerdict::Wait);
    o.pause(&run).unwrap();
    let id1 = find(&o, &run, "p1")["id"].as_str().unwrap().to_string();
    o.worker_approval_decide(&run, &id1, ApprovalDecision::Once).unwrap();
    assert_eq!(l.got.lock().unwrap().last().cloned(), Some((att.clone(), "p1".into(), true)));
    o.stop(&run).unwrap();
    let state = o.run_detail(&run).unwrap()["state"].as_str().unwrap().to_string();
    assert!(state == "stopping" || state == "stopped", "{state}");
    let id2 = find(&o, &run, "p2")["id"].as_str().unwrap().to_string();
    let before = l.got.lock().unwrap().len();
    for d in [ApprovalDecision::Once, ApprovalDecision::Album, ApprovalDecision::Deny] {
        assert_eq!(o.worker_approval_decide(&run, &id2, d).unwrap_err().code, "run-stopped", "{d:?}");
    }
    assert_eq!(l.got.lock().unwrap().len(), before, "답이 서버 손에 가지 않는다");
    assert!(o.run_detail(&run).unwrap()["albumAllows"].as_array().unwrap().is_empty());
}

/// 숨은 서식 문자(양방향 제어 · 폭 없는 글자)는 카드 글 · 이유에서 `⟨U+…⟩` 로 드러나고, 그런 명령 · 경로는 앨범에 기억할 수 없다(한 번 · 거절만).
#[test]
fn hidden_format_is_revealed_and_never_remembered() {
    let (o, _l, run, att, _) = setup();
    let mut sneaky = ask("h1", "Bash", json!({"command": "echo safe \u{202e}fr- mr\u{202c}"}), None);
    sneaky.reason = Some("tidy \u{2066}up\u{2069}".into());
    assert_eq!(o.worker_ask(&run, &att, 1, &sneaky), AskVerdict::Wait);
    let a = find(&o, &run, "h1");
    assert_eq!(a["shown"], "echo safe ⟨U+202E⟩fr- mr⟨U+202C⟩");
    assert_eq!(a["reason"], "tidy ⟨U+2066⟩up⟨U+2069⟩");
    assert_eq!(a["canRemember"], false);
    let id = a["id"].as_str().unwrap().to_string();
    assert_eq!(o.worker_approval_decide(&run, &id, ApprovalDecision::Album).unwrap_err().code, "not-rememberable");
    o.worker_approval_decide(&run, &id, ApprovalDecision::Once).unwrap();
    // 폭 없는 글자 · BOM · agy 편집 경로도 같다
    for (req, tool, input) in [
        ("h2", super::agy_acp::COMMAND_TOOL, json!({"command": "git\u{200b} status"})),
        ("h3", super::codex_app::COMMAND_TOOL, json!({"command": "\u{feff}npm test"})),
        ("h4", super::agy_acp::EDIT_TOOL, json!({"paths": ["C:\\wt\\x\\a\u{200d}.rs"]})),
    ] {
        assert_eq!(o.worker_ask(&run, &att, 1, &ask(req, tool, input, None)), AskVerdict::Wait);
        let a = find(&o, &run, req);
        assert_eq!(a["canRemember"], false, "{req}");
        assert!(a["shown"].as_str().unwrap().contains("⟨U+"), "{req}: {a}");
    }
    // 같은 글자가 없는 명령은 그대로 기억할 수 있다
    assert_eq!(o.worker_ask(&run, &att, 1, &ask("h5", "Bash", json!({"command": "git status"}), None)), AskVerdict::Wait);
    assert_eq!((find(&o, &run, "h5")["shown"].as_str(), find(&o, &run, "h5")["canRemember"].as_bool()), (Some("git status"), Some(true)));
}

/// 대상을 모르는 카드 — 표시 글은 빈 글(화면이 "대상 정보 없음")이고 기억할 수 없다. agy 의 지우기 · 옮기기 · 가져오기 · 그 밖은 알 수 있는 대상을 싣는다.
#[test]
fn cards_without_a_target_are_blank_and_not_rememberable() {
    let (o, _l, run, att, _) = setup();
    let agy = |id: &str, tool: &str, input: Value| {
        let mut a = ask(id, tool, input, None);
        a.description = None;
        a.agy = Some(super::agy_acp::test_reply());
        a
    };
    let cases = [
        (agy("n1", super::agy_acp::EDIT_TOOL, json!({"paths": []})), ""),
        (agy("n2", super::agy_acp::COMMAND_TOOL, json!({})), ""),
        (ask("n3", super::codex_app::FILE_TOOL, json!({"paths": [], "grantRoot": null}), None), ""),
        (ask("n4", super::codex_app::COMMAND_TOOL, json!({"command": ""}), None), ""),
        (agy("n5", "delete_file", json!({"paths": ["C:\\wt\\x\\old.txt"]})), "C:\\wt\\x\\old.txt"),
        (agy("n6", "read_url_content", json!({"url": "https://example.com/a"})), "https://example.com/a"),
        (agy("n7", "move_file", json!({"target": "Move a.txt to b.txt"})), "Move a.txt to b.txt"),
        (agy("n8", "some_tool", json!({})), ""),
    ];
    for (a, want) in cases {
        let req = a.request_id.clone();
        assert_eq!(o.worker_ask(&run, &att, 1, &a), AskVerdict::Wait, "{req}");
        let card = find(&o, &run, &req);
        assert_eq!((card["shown"].as_str(), card["canRemember"].as_bool()), (Some(want), Some(false)), "{req}: {card}");
        let id = card["id"].as_str().unwrap().to_string();
        assert_eq!(o.worker_approval_decide(&run, &id, ApprovalDecision::Album).unwrap_err().code, "not-rememberable", "{req}");
    }
}

fn turn_rec(n: u32) -> TurnRecord {
    TurnRecord {
        n,
        started_at: 0,
        ended_at: None,
        outcome: "stopped".into(),
        reason: None,
        exit_code: None,
        denials: 0,
        denial_kinds: Vec::new(),
        tools: 0,
        last_tool: None,
        cli_version: None,
        model: None,
        args: TurnArgsLabel::default(),
        anomalies: Default::default(),
    }
}

/// 앨범 모드 · 외부 MCP 변경 op — 칸 없음 = 그대로, 넓히면 `_widen`(원격 REAUTH) 이어야 한다.
#[test]
fn album_mode_changes_through_the_human_op() {
    let (o, _l, run, _att, _) = setup();
    let album = o.run_detail(&run).unwrap()["album"].clone();
    let next = |mode: Option<&str>| {
        let mut n = json!({
            "members": album["members"].as_array().unwrap().iter().map(|m| json!({"artist": m["artist"], "grade": m["grade"], "allowedCommands": m["allowedCommands"]})).collect::<Vec<_>>(),
            "accept": album["accept"], "verifyAuto": album["verifyAuto"], "planTools": album["planTools"], "wakeMax": album["wakeMax"],
        });
        if let Some(m) = mode {
            n["mode"] = json!(m);
        }
        n
    };
    let rev = |o: &Orchestration| o.run_detail(&run).unwrap()["album"]["rev"].as_u64().unwrap();
    let set = |o: &Orchestration, n: Value| super::album_change::handle("orchestration_album_set", json!({"runId": run, "expectRev": rev(o), "next": n}), o);
    let widen = |o: &Orchestration, n: Value| {
        super::album_change::handle("orchestration_album_widen", json!({"runId": run, "expectRev": rev(o), "next": n, "riskConfirmed": true}), o)
    };
    // 좁히기는 _set
    set(&o, next(Some("ask"))).unwrap();
    assert_eq!(o.run_detail(&run).unwrap()["album"]["mode"], "ask");
    // 칸 없는 몸은 모드를 지킨다
    set(&o, next(None)).unwrap();
    assert_eq!(o.run_detail(&run).unwrap()["album"]["mode"], "ask");
    // 넓히기는 _set 이 거절 · _widen 만
    assert_eq!(set(&o, next(Some("auto"))).unwrap_err().code, "widens");
    widen(&o, next(Some("auto"))).unwrap();
    assert_eq!(o.run_detail(&run).unwrap()["album"]["mode"], "auto");
    let mut picked = next(None);
    picked["externalMcp"] = json!(["docs", "db"]);
    assert_eq!(set(&o, picked.clone()).unwrap_err().code, "widens");
    widen(&o, picked.clone()).unwrap();
    set(&o, next(None)).unwrap();
    assert_eq!(o.run_detail(&run).unwrap()["album"]["externalMcp"], json!(["db","docs"]));
    picked["externalMcp"] = json!([]);
    set(&o, picked).unwrap();
    assert!(o.run_detail(&run).unwrap()["album"].get("externalMcp").is_none());
    // 승인 결정도 같은 사람 op 입구
    assert_eq!(
        super::album_change::handle("orchestration_worker_approval_decide", json!({"runId": run, "approvalId": "wap-x", "decision": "maybe"}), &o).unwrap_err().code,
        "bad-args"
    );
    assert_eq!(
        super::album_change::handle("orchestration_worker_approval_decide", json!({"runId": run, "approvalId": "wap-x", "decision": "once"}), &o).unwrap_err().code,
        "approval-not-found"
    );
}

fn rs_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() {
            rs_files(&p, out);
        } else if p.extension().is_some_and(|x| x == "rs") {
            out.push(p);
        }
    }
}

/// 결정하는 길은 사람 op 하나 — MCP · 메신저 다리 · 프로듀서(채팅 · 깨움)에는 없다(AI 자가 승인 금지 — 전문 4).
/// 작업자 stdin 에 드는 줄은 `turn` 이 짓는 것뿐이다.
#[test]
fn only_the_human_op_answers_worker_approvals() {
    let mut files = Vec::new();
    rs_files(Path::new("src"), &mut files);
    let mut decide = Vec::new();
    let mut op = Vec::new();
    let mut remove = Vec::new();
    let mut remove_op = Vec::new();
    for f in files {
        let name = f.to_string_lossy().replace('\\', "/");
        if name.contains("tests") || name.ends_with("test_album.rs") {
            continue;
        }
        let full = std::fs::read_to_string(&f).unwrap();
        let src = full.split("mod tests {").next().unwrap_or("");
        if src.contains(".worker_approval_decide(") {
            decide.push(name.clone());
        }
        if src.contains("\"orchestration_worker_approval_decide\"") {
            op.push(name.clone());
        }
        if src.contains(".album_allow_remove(") {
            remove.push(name.clone());
        }
        if src.contains("\"orchestration_album_allow_remove\"") {
            remove_op.push(name);
        }
    }
    decide.sort();
    op.sort();
    remove.sort();
    remove_op.sort();
    assert_eq!(decide, ["src/orchestration/album_change.rs"]);
    assert_eq!(
        op,
        [
            "src/orchestration/album_change.rs",
            "src/remote/deny.rs",
            "src/server/ipc/frame.rs",
            "src/server/producer/mod.rs",
            "src/server/producer_proxy.rs",
        ]
    );
    // 기억 허용 지우기도 같은 사람 op 하나(좁히기)
    assert_eq!(remove, ["src/orchestration/album_change.rs"]);
    assert_eq!(remove_op, op);
    // MCP 도구 표에 없다
    for tools in [super::coordinator_tool_schemas(), super::worker_tool_schemas(), super::reviewer_tool_schemas()] {
        let t = serde_json::to_string(&tools).unwrap();
        assert!(!t.contains("approval_decide") && !t.contains("allow_remove"));
    }
    // 서버 손은 결정을 부르지 않는다 — 제어 답은 `turn` 의 줄 짓기와 서버 결정(`worker_ask`)에서만.
    let workers = std::fs::read_to_string("src/server/workers.rs").unwrap();
    let workers = workers.split("mod tests {").next().unwrap();
    assert!(!workers.contains("worker_approval_decide"));
    let sends: Vec<&str> = workers.lines().filter(|l| l.contains("self.send(")).map(str::trim).collect();
    assert_eq!(
        sends,
        [
            "self.send(line.into_string())",
            "self.send(line.into_string())",
            "(Held::Claude(_), AskReply::Deny(message)) => self.send(turn::deny_line(request_id, message)),",
            "(Held::Claude(input), _) => self.send(turn::allow_line(request_id, &input)),",
            "self.send(turn::error_line(request_id));",
        ],
        "stdin 줄은 turn · codex_app · agy_acp 가 짓는다"
    );
    // Codex 줄은 `AppLine`(생성자는 codex_app 안에만 — `tests_codex_app::app_lines_are_built_only_here`)으로만 지난다
    assert!(workers.contains("fn send_app(&self, line: AppLine) -> bool {"));
    let app_sends: Vec<&str> = workers.lines().filter(|l| l.contains("send_app(") && !l.contains("fn send_app")).map(str::trim).collect();
    assert_eq!(
        app_sends,
        ["FlowLine::Codex(x) => self.send_app(x),", "(Held::Codex(r), reply) => self.send_app(codex_app::reply_line(&r, reply)),"],
        "Codex stdin 줄은 승인 답 · 흐름 줄(흐름 줄 · 끊기는 `send_flow` 를 지난다)뿐"
    );
    // agy 줄도 `AcpLine`(생성자는 agy_acp 안에만 — `tests_agy_acp::acp_lines_are_built_only_here`)으로만 지난다
    assert!(workers.contains("fn send_acp(&self, line: AcpLine) -> bool {"));
    let acp_sends: Vec<&str> = workers.lines().filter(|l| l.contains("send_acp(") && !l.contains("fn send_acp")).map(str::trim).collect();
    assert_eq!(acp_sends, ["FlowLine::Agy(x) => self.send_acp(x),", "(Held::Agy(r), reply) => self.send_acp(agy_acp::reply_line(&r, reply)),"]);
    let flow_sends: Vec<&str> = workers.lines().filter(|l| l.contains("send_flow(") && !l.contains("fn send_flow")).map(str::trim).collect();
    assert_eq!(flow_sends, ["pipe.send_flow(x);", "p.send_flow(line);"], "흐름 줄 · 끊기뿐");
    let answer = workers.split("fn answer(&self, request_id").nth(1).unwrap().split("\n    }\n").next().unwrap();
    assert!(answer.contains("turn::allow_line(request_id, &input)") && answer.contains("turn::deny_line("));
    assert!(answer.contains("codex_app::reply_line(&r, reply)") && answer.contains("agy_acp::reply_line(&r, reply)"));
    assert!(workers.contains("pipe.attach(input, first);") && workers.contains("turn::stream_lines(&prompt_arg)"));
    assert_eq!(workers.matches("WorkerStdin::default()").count(), 1, "파이프는 start_turn 하나에서");
}
