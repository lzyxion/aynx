//! 5단계 시험(설계 docs/log/2026-12-13-orchestration-in-tile.md 5.5 · 5.8) — Codex 쓰기형 작업자의 app-server 턴(순수 층).
//! 보안 계약 다섯(trust 덮기 키 · 두 축 · notify/windows.sandbox · 설정 오류 · 판)과 승인 답 꼴 · 출력 해석이 exec 와 같은 결과인지를
//! 줄 꼴로 고정한다. 프로세스 왕복은 `server::workers` 의 가짜 app-server 시험.

use serde_json::{json, Value};

use super::codex_app::*;
use super::model::{AlbumMode, WorkerCli};
use super::spawn::WORKER_ALLOWED_TOOLS;
use super::turn::*;

const PROMPT: &str = "[Aynx · worker att-1 · Task task-1]\nSECRET-PROMPT-BODY";
const THREAD: &str = "019b0000-1111-7222-8333-444455556666";
const WT: &str = "C:/Wt/Repo-wt/T1";
const WT_KEY: &str = r"c:\wt\repo-wt\t1";

fn args<'a>(grade: Grade, mode: AlbumMode, resume: Option<&'a str>, model_args: &'a [String]) -> TurnArgs<'a> {
    TurnArgs {
        cli: WorkerCli::Codex,
        exe: "C:/bin/codex.exe",
        grade,
        resume,
        session_id: None,
        mcp_name: "aynx-sessions-dev",
        mcp_tools: WORKER_ALLOWED_TOOLS,
        mcp_config: None,
        mcp_url: "http://127.0.0.1:5555/mcp",
        token_env: "AYNX_MCP_TOKEN",
        allowed_commands: &[],
        read_rule: None,
        add_dir: None,
        cwd: Some(WT),
        codex_extra: &[],
        model_args,
        append_file: None,
        developer_instructions: Some("ROLE-INSTRUCTIONS"),
        prompt: PROMPT,
        perm: WorkerPerm { mode, ..Default::default() },
    }
}

fn parse(line: AppLine) -> Value {
    serde_json::from_str(&line.into_string()).unwrap()
}

fn lines(outs: Vec<AppOut>) -> Vec<Value> {
    outs.into_iter()
        .filter_map(|o| match o {
            AppOut::Line(l) => Some(parse(l)),
            AppOut::Control(_) => None,
        })
        .collect()
}

fn one_ask(outs: Vec<AppOut>) -> AskIn {
    let mut asks: Vec<AskIn> = outs
        .into_iter()
        .filter_map(|o| match o {
            AppOut::Control(Control::Ask(a)) => Some(*a),
            _ => None,
        })
        .collect();
    assert_eq!(asks.len(), 1);
    asks.pop().unwrap()
}

fn b(v: Value) -> Vec<u8> {
    v.to_string().into_bytes()
}

// ---------------------------------------------------------------------------
// 계약 1 — trust 덮기 키
// ---------------------------------------------------------------------------

#[test]
fn project_keys_lowercase_backslash_first() {
    let k = project_keys(r"C:\Users\Me\Repo-wt\t1");
    assert_eq!(k[0], r"c:\users\me\repo-wt\t1", "Codex 가 쓰는 꼴(소문자 · 역슬래시)이 첫째");
    assert!(k.contains(&r"C:\Users\Me\Repo-wt\t1".to_string()), "원래 표기도 덮는다");
    // 슬래시 · 끝 구분자 · `\\?\` 머리
    assert_eq!(project_keys("C:/Users/Me/x/")[0], r"c:\users\me\x");
    assert_eq!(project_keys(r"\\?\C:\A\B\\")[0], r"c:\a\b");
    assert_eq!(project_keys(r"  C:\A\B  ")[0], r"c:\a\b");
    // 드라이브 뿌리의 구분자는 경로의 일부다
    assert_eq!(project_keys("C:/")[0], r"c:\");
    // 긴 경로 — 자르지 않는다
    let long = format!(r"C:\{}", ["Seg"; 90].join(r"\"));
    let k = project_keys(&long);
    assert_eq!(k[0], long.to_lowercase());
    assert!(k[0].len() > 260);
    // 비ASCII — 소문자 표기와 ASCII 만 내린 표기를 함께
    let k = project_keys(r"C:\Ärger\X");
    assert_eq!(k[0], r"c:\ärger\x");
    assert!(k.contains(&r"c:\Ärger\x".to_string()));
    // 같은 키는 한 번만
    assert_eq!(project_keys(r"c:\a\b"), vec![r"c:\a\b".to_string()]);
}

#[test]
fn projects_override_marks_every_key_untrusted() {
    let v = projects_override(WT);
    let o = v.as_object().unwrap();
    assert!(o.contains_key(WT_KEY));
    assert!(o.values().all(|x| *x == json!({"trust_level": "untrusted"})));
    // 있는 폴더는 실제 경로의 키도
    let d = std::env::temp_dir();
    let v = projects_override(&d.to_string_lossy());
    let real = std::fs::canonicalize(&d).unwrap();
    let want = project_keys(&real.to_string_lossy())[0].clone();
    assert!(v.as_object().unwrap().contains_key(&want), "{v}");
}

// ---------------------------------------------------------------------------
// 계약 1 · 2 · 3 — thread 요청 몸
// ---------------------------------------------------------------------------

#[test]
fn thread_start_and_resume_carry_the_contract() {
    let model = vec!["-m".to_string(), "gpt-x".to_string(), "-c".to_string(), "model_reasoning_effort=high".to_string()];
    let (m, start) = thread_request(&args(Grade::Edit, AlbumMode::Edits, None, &model)).unwrap();
    assert_eq!(m, "thread/start");
    assert_eq!(start["cwd"], WT);
    assert_eq!(start["approvalPolicy"], "on-request");
    assert_eq!(start["sandbox"], "workspace-write");
    assert_eq!(start["approvalsReviewer"], "auto_review");
    assert_eq!(start["model"], "gpt-x");
    assert_eq!(start["developerInstructions"], "ROLE-INSTRUCTIONS");
    let c = &start["config"];
    assert_eq!(c["projects"][WT_KEY], json!({"trust_level": "untrusted"}));
    assert_eq!(c["notify"], json!([]));
    assert_eq!(c["windows"]["sandbox"], "unelevated");
    // 사용자 `[sandbox_workspace_write]` 의 나머지 칸이 남지 않게 넷을 모두(0.177.3 설정 스키마의 키 이름)
    assert_eq!(
        c["sandbox_workspace_write"],
        json!({"writable_roots": [], "network_access": true, "exclude_tmpdir_env_var": false, "exclude_slash_tmp": false})
    );
    assert_eq!(c["model_reasoning_effort"], "high");
    assert!(start.get("threadId").is_none());

    let (m, resume) = thread_request(&args(Grade::Edit, AlbumMode::Edits, Some(THREAD), &model)).unwrap();
    assert_eq!(m, "thread/resume");
    assert_eq!(resume["threadId"], THREAD);
    assert!(resume.get("developerInstructions").is_none(), "지침은 첫 턴만(resume 에서는 바뀌지 않는다)");
    // 덮기 · 두 축 · notify · windows.sandbox 는 resume 에도 그대로
    for k in ["cwd", "approvalPolicy", "sandbox", "approvalsReviewer", "config", "model"] {
        assert_eq!(resume[k], start[k], "{k}");
    }
}

/// 두 축은 늘 함께 · 덮기는 등급 · 모드 · 첫 턴/resume 어디서나.
#[test]
fn both_axes_and_trust_override_everywhere() {
    for grade in [Grade::Edit, Grade::Full] {
        for mode in [AlbumMode::Ask, AlbumMode::Edits, AlbumMode::Auto] {
            for resume in [None, Some(THREAD)] {
                let (_, p) = thread_request(&args(grade, mode, resume, &[])).unwrap();
                assert!(p["approvalPolicy"].is_string() && p["sandbox"].is_string(), "{grade:?} {mode:?} {resume:?}");
                assert_eq!(p["config"]["projects"][WT_KEY]["trust_level"], "untrusted", "{grade:?} {mode:?} {resume:?}");
                assert_eq!(p["config"]["notify"], json!([]));
                assert_eq!(p["config"]["windows"]["sandbox"], "unelevated");
            }
        }
    }
    let (_, full) = thread_request(&args(Grade::Full, AlbumMode::Ask, None, &[])).unwrap();
    assert_eq!((full["approvalPolicy"].as_str(), full["sandbox"].as_str()), (Some("never"), Some("danger-full-access")));
    assert!(full["config"].get("sandbox_workspace_write").is_none());
    assert!(thread_request(&args(Grade::ReadOnly, AlbumMode::Ask, None, &[])).is_none(), "판정형은 이 길이 아니다");
}

#[test]
fn album_mode_to_codex_params() {
    let p = |g, m| policy(g, m).map(|p| (p.approval, p.sandbox, p.reviewer));
    assert_eq!(p(Grade::Edit, AlbumMode::Ask), Some(("on-request", "workspace-write", "user")));
    assert_eq!(p(Grade::Edit, AlbumMode::Edits), Some(("on-request", "workspace-write", "auto_review")));
    assert_eq!(p(Grade::Edit, AlbumMode::Auto), Some(("on-request", "workspace-write", "auto_review")));
    for m in [AlbumMode::Ask, AlbumMode::Edits, AlbumMode::Auto] {
        assert_eq!(p(Grade::Full, m), Some(("never", "danger-full-access", "user")));
        assert_eq!(p(Grade::ReadOnly, m), None);
    }
    assert_eq!(tile_word(Grade::Edit, AlbumMode::Ask), Some("auto"));
    assert_eq!(tile_word(Grade::Edit, AlbumMode::Edits), Some("autoReview"));
}

#[test]
fn effective_policy_must_not_be_wider() {
    assert!(effective_ok("autoReview", Some("on-request:workspaceWrite:auto_review")));
    assert!(effective_ok("autoReview", Some("on-request:workspaceWrite:user")), "사람 검토로 온 것은 더 좁다");
    assert!(effective_ok("auto", Some("on-request:workspaceWrite:user")));
    assert!(!effective_ok("auto", Some("on-request:workspaceWrite:auto_review")), "사람에게 오던 것이 검토자에게");
    assert!(!effective_ok("auto", Some("never:workspaceWrite:user")));
    assert!(!effective_ok("auto", Some("on-request:dangerFullAccess:user")));
    assert!(effective_ok("fullAccess", Some("never:dangerFullAccess:user")));
    assert!(!effective_ok("auto", None));
    // worktree 밖 쓰기 자리가 실리면 어긋남(넷째 칸 = writableRoots 수)
    assert!(effective_ok("auto", Some("on-request:workspaceWrite:user:0")));
    assert!(!effective_ok("auto", Some("on-request:workspaceWrite:user:1")));
    assert!(!effective_ok("autoReview", Some("on-request:workspaceWrite:auto_review:2")));
}

// ---------------------------------------------------------------------------
// 계약 4 · 5 — 설정 오류 · 판
// ---------------------------------------------------------------------------

#[test]
fn version_gate_is_major_minor() {
    assert_eq!(version_of("aynx/0.177.3 (Windows 10.0.26300; x86_64) vscode/1 (aynx; 0.1.17)").as_deref(), Some("0.177.3"));
    assert_eq!(version_of("garbage"), None);
    for v in ["0.177.3", "0.177.99", "0.179.0"] {
        assert!(version_ok(Some(v)), "{v}");
    }
    // 재지 않은 사이 판 · 더 새 판도 막는다(범위가 아니다)
    for v in ["0.178.0", "0.180.0", "0.176.9", "1.179.0", "1.177.0", "0.177.3-alpha.1", "0.177"] {
        assert!(!version_ok(Some(v)), "{v}");
    }
    assert!(!version_ok(None), "못 읽은 판도 거절");
    assert_eq!(TESTED, [(0, 177), (0, 179)]);
}

/// 거절 문구(ko · en)가 부르는 판 숫자 = [`TESTED`] — 한쪽만 고치면 깨진다.
#[test]
fn untested_version_text_names_the_tested_versions() {
    let want: Vec<String> = TESTED.iter().map(|(a, b)| format!("{a}.{b}")).collect();
    for (lang, src) in [("ko", include_str!("../../../src/lib/i18n/ko/orch.ts")), ("en", include_str!("../../../src/lib/i18n/en/orch.ts"))] {
        let text = src.lines().find_map(|l| l.trim().strip_prefix("\"turn.reason.codex-untested-version\":")).unwrap_or_else(|| panic!("{lang} 문구가 없다"));
        let got: Vec<&str> = text.split(|c: char| !c.is_ascii_digit() && c != '.').filter(|w| w.contains(|c: char| c.is_ascii_digit())).collect();
        assert_eq!(got, want, "{lang}: {text}");
    }
}

/// 0.179.0 이 실제로 낸 줄(`scripts/dev/codex-trust-probe.mjs` — 경로 · id 만 줄였다) — 판 · 실효 정책 · 승인 요청 셋을 0.177 과 똑같이 읽는다.
#[test]
fn codex_0_179_lines_are_read_the_same() {
    assert_eq!(ev(json!({"id": 1, "result": {"userAgent": "aynx/0.179.0 (Windows 10.0.26300; x86_64) xterm-256color (aynx; 0)", "codexHome": "C:\\x"}})), TurnEvent::Known);
    let reply = json!({"id": 2, "result": {"thread": {"id": THREAD, "historyMode": "paginated", "cliVersion": "0.179.0", "source": "vscode", "turns": []},
        "model": "gpt-5.5", "cwd": "C:\\Wt\\Repo-wt\\T1", "runtimeWorkspaceRoots": ["C:\\Wt\\Repo-wt\\T1"], "instructionSources": [], "approvalPolicy": "on-request",
        "approvalsReviewer": "user", "sandbox": {"type": "workspaceWrite", "writableRoots": [], "networkAccess": true, "excludeTmpdirEnvVar": false, "excludeSlashTmp": false},
        "activePermissionProfile": null, "reasoningEffort": null}});
    let TurnEvent::Init { permission_mode, cli_version, .. } = ev(reply) else { panic!("스레드 답") };
    assert_eq!(cli_version.as_deref(), Some("0.179.0"));
    assert!(effective_ok("auto", permission_mode.as_deref()), "{permission_mode:?}");

    let mut t = AppTurn::new(&args(Grade::Edit, AlbumMode::Ask, None, &[])).unwrap();
    turn_to_running(&mut t);
    let log = TurnLog::default();
    let cmd = one_ask(t.on_line(&b(json!({"id": 0, "method": "item/commandExecution/requestApproval", "params": {"kind": "command", "threadId": THREAD, "turnId": "turn-1",
        "itemId": "exec-1", "startedAtMs": 1, "environmentId": "local", "reason": "probe", "command": "\"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe\" -Command 'git tag x'",
        "commandActions": [{"type": "unknown", "command": "git tag x"}], "proposedExecpolicyAmendment": ["git", "tag", "x"],
        "availableDecisions": ["accept", {"acceptWithExecpolicyAmendment": {"execpolicy_amendment": ["git", "tag", "x"]}}, "cancel"]}})), &log));
    assert_eq!(cmd.tool, COMMAND_TOOL);
    assert_eq!(command_key_with(cmd.input["command"].as_str().unwrap(), &[r"c:\program files\powershell\".to_string()]), "git tag x");
    assert!(t.on_line(&b(json!({"method": "item/started", "params": {"threadId": THREAD, "item": {"type": "fileChange", "id": "exec-2", "status": "inProgress",
        "changes": [{"path": "C:\\out\\x.txt", "kind": {"type": "add"}, "diff": "probe\n"}]}}})), &log).is_empty());
    let file = one_ask(t.on_line(&b(json!({"id": 1, "method": "item/fileChange/requestApproval", "params": {"threadId": THREAD, "turnId": "turn-1", "itemId": "exec-2",
        "startedAtMs": 1, "reason": null, "grantRoot": null}})), &log));
    assert_eq!((file.tool.as_str(), &file.input["paths"]), (FILE_TOOL, &json!(["C:\\out\\x.txt"])));
    let mcp = one_ask(t.on_line(&b(json!({"id": 2, "method": "mcpServer/elicitation/request", "params": {"threadId": THREAD, "turnId": "turn-1", "serverName": "probe_user",
        "environmentId": null, "mode": "form", "_meta": {"codex_approval_kind": "mcp_tool_call", "persist": ["session", "always"], "tool_name": "ping", "tool_params": {}},
        "message": "Allow?", "requestedSchema": {"type": "object", "properties": {}}}})), &log));
    assert_eq!(mcp.tool, "mcp__probe_user__ping");
}

fn ev(v: Value) -> TurnEvent {
    app_event(&b(v)).unwrap().1
}

#[test]
fn app_event_reasons() {
    let init = |ua: &str| json!({"id": 1, "result": {"userAgent": ua, "codexHome": "C:/x", "platformOs": "windows"}});
    assert_eq!(ev(init("aynx/0.177.3 (Windows)")), TurnEvent::Known);
    assert_eq!(ev(init("aynx/0.178.0 (Windows)")), TurnEvent::Fail("codex-untested-version"));
    assert_eq!(ev(json!({"id": 1, "error": {"code": -1, "message": "x"}})), TurnEvent::Fail("handshake-failed"));
    // 실측 t2 — 사용자 config 의 옛 `profile = "x"`
    let legacy = json!({"id": 2, "error": {"code": -32600, "message": "failed to load configuration: legacy `profile = \"x\"` config is no longer supported; use …"}});
    assert_eq!(ev(legacy), TurnEvent::Fail("codex-config-invalid"));
    assert_eq!(ev(json!({"id": 2, "error": {"code": -32603, "message": "no such thread"}})), TurnEvent::Fail("handshake-failed"));
    let started = json!({"id": 2, "result": {"thread": {"id": THREAD, "cliVersion": "0.177.3"}, "model": "gpt-x",
        "approvalPolicy": "on-request", "approvalsReviewer": "auto_review", "sandbox": {"type": "workspaceWrite", "networkAccess": true}}});
    assert_eq!(
        ev(started),
        TurnEvent::Init {
            conversation: Some(THREAD.into()),
            model: Some("gpt-x".into()),
            permission_mode: Some("on-request:workspaceWrite:auto_review:0".into()),
            cli_version: Some("0.177.3".into()),
            mcp: Vec::new(),
            tools: Vec::new(),
        }
    );
    assert!(matches!(ev(json!({"id": 3, "error": {"code": -1, "message": "x"}})), TurnEvent::End { ok: false, .. }));
    let done = |status: &str| json!({"method": "turn/completed", "params": {"threadId": THREAD, "turn": {"id": "t", "status": status}}});
    assert!(matches!(ev(done("completed")), TurnEvent::End { ok: true, word: None, .. }));
    assert!(matches!(ev(done("interrupted")), TurnEvent::End { ok: false, word: Some(w), .. } if w == "interrupted"));
    assert!(matches!(ev(done("failed")), TurnEvent::End { ok: false, word: Some(w), .. } if w == "turn-failed"));
    let item = |ty: &str, extra: Value| {
        let mut it = json!({"type": ty, "id": "i1", "status": "completed"});
        it.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        json!({"method": "item/completed", "params": {"threadId": THREAD, "item": it}})
    };
    assert_eq!(ev(item("commandExecution", json!({}))), TurnEvent::Tools { count: 1, last: "command_execution".into() });
    assert_eq!(ev(item("fileChange", json!({}))), TurnEvent::Tools { count: 1, last: "file_change".into() });
    assert_eq!(ev(item("mcpToolCall", json!({"tool": "report_done"}))), TurnEvent::Tools { count: 1, last: "report_done".into() });
    assert_eq!(ev(item("commandExecution", json!({"status": "declined"}))), TurnEvent::Denied);
    assert_eq!(ev(item("agentMessage", json!({"text": "SECRET"}))), TurnEvent::Known);
    assert_eq!(app_event(b"not json"), None);
}

// ---------------------------------------------------------------------------
// 흐름 · 승인 답
// ---------------------------------------------------------------------------

fn turn_to_running(t: &mut AppTurn) {
    let log = TurnLog::default();
    let out = lines(t.on_line(&b(json!({"id": 1, "result": {"userAgent": "aynx/0.177.3 (Windows)"}})), &log));
    assert_eq!(out.iter().map(|l| l["method"].as_str().unwrap()).collect::<Vec<_>>(), ["initialized", "thread/start"]);
    let out = lines(t.on_line(&b(json!({"id": 2, "result": {"thread": {"id": THREAD}}})), &log));
    assert_eq!(out.len(), 1);
    assert_eq!(out[0]["method"], "turn/start");
    assert_eq!(out[0]["params"]["threadId"], THREAD);
    assert_eq!(out[0]["params"]["input"], json!([{"type": "text", "text": PROMPT}]), "지시는 stdin 의 turn/start 로만");
    assert!(t.on_line(&b(json!({"method": "turn/started", "params": {"threadId": THREAD, "turn": {"id": "turn-1"}}})), &log).is_empty());
}

#[test]
fn app_turn_handshake_order_and_abort() {
    let a = args(Grade::Edit, AlbumMode::Ask, None, &[]);
    let mut t = AppTurn::new(&a).unwrap();
    let first: Vec<Value> = t.first_lines().iter().map(|l| serde_json::from_str(l).unwrap()).collect();
    assert_eq!(first.len(), 1, "판을 보기 전에는 thread 요청을 보내지 않는다");
    assert_eq!(first[0]["method"], "initialize");
    assert!(t.interrupt().is_none(), "도는 턴이 없다");
    turn_to_running(&mut t);
    let i = parse(t.interrupt().unwrap());
    assert_eq!((i["method"].as_str(), &i["params"]), (Some("turn/interrupt"), &json!({"threadId": THREAD, "turnId": "turn-1"})));
    assert!(t.interrupt().is_none(), "한 번만");

    // 판이 어긋났으면(TurnLog.abort) 다음 요청을 보내지 않는다
    let mut t = AppTurn::new(&a).unwrap();
    let log = TurnLog { abort: Some("codex-untested-version"), ..Default::default() };
    assert!(t.on_line(&b(json!({"id": 1, "result": {"userAgent": "aynx/0.178.0"}})), &log).is_empty());

    let bad = TurnArgs { prompt: "/slash", ..args(Grade::Edit, AlbumMode::Ask, None, &[]) };
    assert!(AppTurn::new(&bad).is_none(), "지시 첫 글자는 `[`");
}

const PWSH: &str = r#""C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command 'npm run lint'"#;

#[test]
fn approval_requests_and_fixed_replies() {
    let mut t = AppTurn::new(&args(Grade::Edit, AlbumMode::Ask, None, &[])).unwrap();
    turn_to_running(&mut t);
    let log = TurnLog::default();
    let avail = json!(["accept", "acceptForSession", {"acceptWithExecpolicyAmendment": {"execpolicy_amendment": ["npm"]}}, "cancel"]);

    // 명령
    let cmd = one_ask(t.on_line(&b(json!({"id": 0, "method": "item/commandExecution/requestApproval", "params": {
        "threadId": THREAD, "turnId": "turn-1", "itemId": "c1", "reason": "needs network", "command": PWSH, "cwd": WT,
        "availableDecisions": avail, "proposedExecpolicyAmendment": ["npm"]}})), &log));
    assert_eq!(cmd.tool, COMMAND_TOOL);
    assert_eq!(cmd.input["command"], PWSH);
    assert_eq!(cmd.reason.as_deref(), Some("needs network"));
    assert_eq!(cmd.request_id, "0");
    let r = cmd.codex.clone().unwrap();
    let reply = |reply| parse(reply_line(&r, reply));
    assert_eq!(reply(AskReply::Once), json!({"jsonrpc": "2.0", "id": 0, "result": {"decision": "accept"}}));
    assert_eq!(reply(AskReply::Session)["result"], json!({"decision": "acceptForSession"}));
    assert_eq!(reply(AskReply::Deny("x"))["result"], json!({"decision": "decline"}));

    // 패치 감싸개 — 세션 허용을 내지 않는다
    let patch = one_ask(t.on_line(&b(json!({"id": 1, "method": "item/commandExecution/requestApproval", "params": {
        "threadId": THREAD, "command": "codex --codex-run-as-apply-patch '*** Begin Patch'"}})), &log));
    assert_eq!(parse(reply_line(patch.codex.as_ref().unwrap(), AskReply::Session))["result"], json!({"decision": "accept"}));

    // 파일 바꾸기 — 경로는 앞선 item/started 에서
    assert!(t.on_line(&b(json!({"method": "item/started", "params": {"threadId": THREAD, "item": {"type": "fileChange", "id": "f1",
        "changes": [{"path": "src/a.rs", "kind": "update", "diff": "SECRET"}, {"path": "src/b.rs"}]}}})), &log).is_empty());
    let file = one_ask(t.on_line(&b(json!({"id": 2, "method": "item/fileChange/requestApproval", "params": {
        "threadId": THREAD, "turnId": "turn-1", "itemId": "f1", "reason": "outside", "grantRoot": null}})), &log));
    assert_eq!(file.tool, FILE_TOOL);
    assert_eq!(file.input["paths"], json!(["src/a.rs", "src/b.rs"]));
    let fr = file.codex.clone().unwrap();
    assert_eq!(parse(reply_line(&fr, AskReply::Once))["result"], json!({"decision": "accept"}));
    assert_eq!(parse(reply_line(&fr, AskReply::Session))["result"], json!({"decision": "accept"}));
    assert_eq!(parse(reply_line(&fr, AskReply::Deny("x")))["result"], json!({"decision": "decline"}));

    // MCP 도구
    let mcp = one_ask(t.on_line(&b(json!({"id": "e-3", "method": "mcpServer/elicitation/request", "params": {
        "threadId": THREAD, "serverName": "marker_user", "mode": "form", "message": "Allow?", "requestedSchema": {},
        "_meta": {"codex_approval_kind": "mcp_tool_call", "persist": ["session", "always"], "tool_name": "marker_ping", "tool_params": {"x": "SECRET"}}}})), &log));
    assert_eq!(mcp.tool, "mcp__marker_user__marker_ping");
    assert_eq!(mcp.mcp_server.as_deref(), Some("marker_user"));
    assert_eq!(mcp.display.as_deref(), Some("marker_user · marker_ping"));
    assert_eq!(mcp.request_id, "\"e-3\"");
    assert_eq!(mcp.input, json!({}), "도구 인자는 승인 카드에 싣지 않는다");
    assert_eq!(
        super::worker_ask::allow_key(&mcp),
        Some(super::model::AllowRule::Mcp { server: "marker_user".into(), tool: "marker_ping".into() })
    );
    let mr = mcp.codex.clone().unwrap();
    assert_eq!(parse(reply_line(&mr, AskReply::Once)), json!({"jsonrpc": "2.0", "id": "e-3", "result": {"action": "accept", "content": null}}));
    assert_eq!(parse(reply_line(&mr, AskReply::Session))["result"], json!({"action": "accept", "content": null, "_meta": {"persist": "session"}}));
    assert_eq!(parse(reply_line(&mr, AskReply::Deny("x")))["result"], json!({"action": "decline", "content": null}));

    // 기억 후보에 session 이 없으면 기억 답도 한 번 허용 꼴
    let mcp2 = one_ask(t.on_line(&b(json!({"id": 4, "method": "mcpServer/elicitation/request", "params": {"threadId": THREAD, "serverName": "s",
        "_meta": {"codex_approval_kind": "mcp_tool_call", "persist": ["always"], "tool_name": "t"}}})), &log));
    assert_eq!(parse(reply_line(mcp2.codex.as_ref().unwrap(), AskReply::Session))["result"], json!({"action": "accept", "content": null}));

    // 입력을 묻는 elicitation · 모르는 요청은 곧바로 거절 · 오류
    let form = lines(t.on_line(&b(json!({"id": 5, "method": "mcpServer/elicitation/request", "params": {"threadId": THREAD, "serverName": "s", "mode": "form"}})), &log));
    assert_eq!(form, vec![json!({"jsonrpc": "2.0", "id": 5, "result": {"action": "decline", "content": null}})]);
    let unk = lines(t.on_line(&b(json!({"id": 6, "method": "item/permissions/requestApproval", "params": {"threadId": THREAD}})), &log));
    assert_eq!(unk[0]["error"]["code"], -32601);
    assert_eq!(unk[0]["id"], 6);

    // 거둔 요청
    let gone = t.on_line(&b(json!({"method": "serverRequest/resolved", "params": {"threadId": THREAD, "requestId": 0}})), &log);
    assert!(matches!(&gone[..], [AppOut::Control(Control::Cancel { request_id })] if request_id == "0"));
}

#[test]
fn replies_never_write_user_config() {
    let mut t = AppTurn::new(&args(Grade::Edit, AlbumMode::Ask, None, &[])).unwrap();
    turn_to_running(&mut t);
    let log = TurnLog::default();
    let mut all = Vec::new();
    for (id, method, params) in [
        (0, "item/commandExecution/requestApproval", json!({"threadId": THREAD, "command": PWSH})),
        (1, "item/fileChange/requestApproval", json!({"threadId": THREAD, "itemId": "f"})),
        (2, "mcpServer/elicitation/request", json!({"threadId": THREAD, "serverName": "s", "_meta": {"codex_approval_kind": "mcp_tool_call", "persist": ["session", "always"], "tool_name": "t"}})),
    ] {
        let a = one_ask(t.on_line(&b(json!({"id": id, "method": method, "params": params})), &log));
        for r in [AskReply::Once, AskReply::Session, AskReply::Deny("x")] {
            all.push(reply_line(a.codex.as_ref().unwrap(), r).into_string());
        }
    }
    for l in &all {
        assert!(!l.contains("Amendment") && !l.contains("always") && !l.contains("cancel"), "{l}");
    }
}

// ---------------------------------------------------------------------------
// 기억 열쇠 — 셸 감싸개
// ---------------------------------------------------------------------------

#[test]
fn command_key_unwraps_only_trusted_shells() {
    let roots = vec![r"c:\program files\powershell\".to_string(), r"c:\windows\system32\windowspowershell\".to_string()];
    let k = |s: &str| command_key_with(s, &roots);
    assert_eq!(k(PWSH), "npm run lint", "표시 글의 겹 역슬래시");
    assert_eq!(k(r#""C:\Program Files\PowerShell\7\pwsh.exe" -Command 'npm run lint'"#), "npm run lint");
    assert_eq!(k(r#""C:\Program Files\PowerShell\7\pwsh.exe" -NoProfile -NoLogo -Command 'echo ''hi'' && git status'"#), "echo 'hi' && git status");
    assert_eq!(k(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -c 'dir'"), "dir");
    // 작업자가 쓸 수 있는 자리의 pwsh · 다른 셸 · 모양이 어긋난 감싸개는 원문 그대로
    for raw in [
        r#""C:\Users\me\wt\pwsh.exe" -Command 'npm run lint'"#,
        r#""C:\Program Files\PowerShell\7\cmd.exe" -Command 'npm run lint'"#,
        r#""C:\Program Files\PowerShell\7\pwsh.exe" -File x.ps1"#,
        r#""C:\Program Files\PowerShell\7\pwsh.exe" -Command 'a' ; 'b'"#,
        r#""C:\Program Files\PowerShell\7\pwsh.exe" -Command npm run lint"#,
        r#""C:\Program Files\PowerShell\7\pwsh.exe" -Command ''"#,
        // `.` · `..` 조각 — 믿는 폴더 머리를 달고 밖을 가리킨다
        r#""C:\Program Files\PowerShell\..\..\Users\me\wt\pwsh.exe" -Command 'npm run lint'"#,
        r#""C:\\Program Files\\PowerShell\\7\\..\\..\\..\\Users\\me\\pwsh.exe" -Command 'npm run lint'"#,
        r#""C:/Program Files/PowerShell/../../Users/me/pwsh.exe" -Command 'npm run lint'"#,
        r#""C:\Program Files\PowerShell\.\7\pwsh.exe" -Command 'npm run lint'"#,
        r"C:\Windows\System32\WindowsPowerShell\v1.0\..\..\..\..\Users\me\powershell.exe -c 'dir'",
        "npm run lint",
    ] {
        assert_eq!(k(raw), raw, "{raw}");
    }
    assert_eq!(command_key_with(PWSH, &[]), PWSH, "믿는 자리가 없으면 벗기지 않는다");
}

// ---------------------------------------------------------------------------
// 인자 · 출력 해석
// ---------------------------------------------------------------------------

#[test]
fn argv_app_server_for_writers_exec_for_judges() {
    for grade in [Grade::Edit, Grade::Full] {
        for resume in [None, Some(THREAD)] {
            let a = turn_argv(&args(grade, AlbumMode::Edits, resume, &[]));
            assert_eq!(&a[1..8], ["app-server", "--disable", "hooks", "--disable", "plugins", "--disable", "apps"]);
            assert!(!a.iter().any(|x| x == "exec" || x == "--" || x.contains("SECRET") || x == THREAD), "{a:?}");
            assert!(!a.iter().any(|x| x.contains("projects")), "trust 덮기는 -c 로 싣지 않는다(따옴표가 키에 남는다)");
            assert!(a.iter().any(|x| x == "mcp_servers.aynx-sessions-dev.url='http://127.0.0.1:5555/mcp'"));
            assert!(a.iter().any(|x| x == "mcp_servers.aynx-sessions-dev.bearer_token_env_var='AYNX_MCP_TOKEN'"));
        }
    }
    let j = turn_argv(&args(Grade::ReadOnly, AlbumMode::Ask, None, &[]));
    let exec = j.iter().position(|x| x == "exec").unwrap();
    assert_eq!(&j[1..exec], ["-a", "never", "-c", "approval_policy='never'"], "`-a never` 만으로는 on-request 로 뜬다(실측)");
    assert_eq!(j.last().map(String::as_str), Some(PROMPT));
    assert!(super::spawn::reviewer_args_label(WorkerCli::Codex).starts_with("codex -a never -c approval_policy='never' exec --json -s read-only"));
}

#[test]
fn album_mcp_only_for_writers_with_prompt_and_no_name_clashes() {
    use crate::codex_mcp::try_mcp_server_names;

    let user = try_mcp_server_names("[mcp_servers.shared]\ncommand = 'user-tool'\n").unwrap();
    assert!(try_mcp_server_names("[mcp_servers.broken").is_none());
    let external: Vec<crate::agent_mcp::McpServer> = serde_json::from_value(json!([
        {"name": "album", "enabled": true, "transport": "stdio", "command": "aynx.exe", "args": ["mcp-run", "fixture-ticket"]},
        {"name": "web", "enabled": true, "transport": "http", "url": "http://127.0.0.1:5556/proxy"},
        {"name": "shared", "enabled": true, "transport": "stdio", "command": "clash"},
        {"name": "aynx-sessions-dev", "enabled": true, "transport": "http", "url": "https://clash.invalid"}
    ])).unwrap();
    for grade in [Grade::Edit, Grade::Full] {
        for resume in [None, Some(THREAD)] {
            let i = args(grade, AlbumMode::Ask, resume, &[]);
            let argv = turn_argv_with_codex_mcp(&i, &external, &user.names);
            let base = turn_argv(&i);
            assert!(argv.starts_with(&base));
            assert_eq!(&argv[base.len()..], [
                "-c", "mcp_servers.album.command='aynx.exe'",
                "-c", "mcp_servers.album.args=['mcp-run','fixture-ticket']",
                "-c", "mcp_servers.album.enabled=true",
                "-c", "mcp_servers.album.default_tools_approval_mode='prompt'",
                "-c", "mcp_servers.web.url='http://127.0.0.1:5556/proxy'",
                "-c", "mcp_servers.web.enabled=true",
                "-c", "mcp_servers.web.default_tools_approval_mode='prompt'",
            ]);
        }
    }
    let judge = args(Grade::ReadOnly, AlbumMode::Ask, None, &[]);
    assert_eq!(turn_argv_with_codex_mcp(&judge, &external, &user.names), turn_argv(&judge));
}

fn feed_lines(e: &Expect, ls: &[Value]) -> TurnLog {
    let mut log = TurnLog::default();
    for l in ls {
        log.feed(e, &Line::Full(b(l.clone())));
    }
    log
}

/// 타임라인 · 보고 · 판정이 보는 값(대화 id · 도구 수 · 마지막 도구 · 끝 · 결과)이 exec 와 같다.
#[test]
fn app_server_log_matches_exec() {
    let app = expect_for(&args(Grade::Edit, AlbumMode::Edits, None, &[]));
    assert!(app.app_server());
    assert_eq!(app.permission_mode, Some("autoReview"));
    let app_lines = vec![
        json!({"id": 1, "result": {"userAgent": "aynx/0.177.3 (Windows)"}}),
        json!({"id": 2, "result": {"thread": {"id": THREAD, "cliVersion": "0.177.3"}, "model": "gpt-x", "approvalPolicy": "on-request",
            "approvalsReviewer": "auto_review", "sandbox": {"type": "workspaceWrite"}}}),
        json!({"method": "thread/started", "params": {"thread": {"id": THREAD}}}),
        json!({"id": 3, "result": {"turn": {"id": "turn-1"}}}),
        json!({"method": "turn/started", "params": {"threadId": THREAD, "turn": {"id": "turn-1"}}}),
        json!({"method": "item/started", "params": {"threadId": THREAD, "item": {"type": "commandExecution", "id": "c1"}}}),
        json!({"method": "item/completed", "params": {"threadId": THREAD, "item": {"type": "commandExecution", "id": "c1", "status": "completed"}}}),
        json!({"method": "item/completed", "params": {"threadId": THREAD, "item": {"type": "fileChange", "id": "f1", "status": "completed"}}}),
        // 하위 에이전트 스레드의 끝 · 도구는 이 턴의 것이 아니다
        json!({"method": "item/completed", "params": {"threadId": "019b0000-9999-7222-8333-444455556666", "item": {"type": "commandExecution", "id": "x"}}}),
        json!({"method": "turn/completed", "params": {"threadId": "019b0000-9999-7222-8333-444455556666", "turn": {"id": "s", "status": "failed"}}}),
        json!({"method": "item/completed", "params": {"threadId": THREAD, "item": {"type": "mcpToolCall", "id": "m1", "tool": "report_done", "status": "completed"}}}),
        json!({"method": "item/completed", "params": {"threadId": THREAD, "item": {"type": "agentMessage", "id": "a1", "text": "SECRET"}}}),
        json!({"method": "turn/completed", "params": {"threadId": THREAD, "turn": {"id": "turn-1", "status": "completed"}}}),
    ];
    let a = feed_lines(&app, &app_lines);
    let exec = Expect { cli: WorkerCli::Codex, conversation: None, mcp_server: None, permission_mode: None, builtin_tools: None, judge: true };
    let x = feed_lines(
        &exec,
        &[
            json!({"type": "thread.started", "thread_id": THREAD}),
            json!({"type": "turn.started"}),
            json!({"type": "item.completed", "item": {"type": "command_execution"}}),
            json!({"type": "item.completed", "item": {"type": "file_change"}}),
            json!({"type": "item.completed", "item": {"type": "mcp_tool_call", "tool": "report_done"}}),
            json!({"type": "item.completed", "item": {"type": "agent_message", "text": "SECRET"}}),
            json!({"type": "turn.completed"}),
        ],
    );
    assert_eq!(a.abort, None);
    assert_eq!((a.init_seen, &a.conversation, a.tools, &a.last_tool, &a.ended), (x.init_seen, &x.conversation, x.tools, &x.last_tool, &x.ended));
    assert_eq!(a.anomalies, x.anomalies);
    assert_eq!(a.early_conversation(), Some(THREAD));
    assert_eq!((a.model.as_deref(), a.cli_version.as_deref()), (Some("gpt-x"), Some("0.177.3")));
    let exit = |code| Exit { code: Some(code), killed: None, confirmed: true };
    assert_eq!(turn_outcome(&a, &exit(0)).outcome, "ok");
    assert_eq!(turn_outcome(&a, &exit(1)).outcome, "ok", "app-server 의 종료 코드는 턴 결과가 아니다");
    assert_eq!(turn_outcome(&x, &exit(0)).outcome, "ok");
    assert_eq!(turn_outcome(&x, &exit(1)).reason.as_deref(), Some("exit-mismatch"));
}

#[test]
fn app_server_init_checks() {
    let e = expect_for(&args(Grade::Edit, AlbumMode::Ask, None, &[]));
    let thread = |approval: &str, sandbox: &str, reviewer: &str| {
        json!({"id": 2, "result": {"thread": {"id": THREAD}, "approvalPolicy": approval, "approvalsReviewer": reviewer, "sandbox": {"type": sandbox}}})
    };
    assert_eq!(feed_lines(&e, &[thread("on-request", "workspaceWrite", "user")]).abort, None);
    assert_eq!(feed_lines(&e, &[thread("never", "workspaceWrite", "user")]).abort, Some("effective-mismatch"));
    assert_eq!(feed_lines(&e, &[thread("on-request", "dangerFullAccess", "user")]).abort, Some("effective-mismatch"));
    // 사용자 config 의 `writable_roots` 가 남아 실효 샌드박스에 실리면 끊는다 · 모르는 꼴도 넓다고 본다
    let with_roots = |roots: Value| {
        let mut v = thread("on-request", "workspaceWrite", "user");
        v["result"]["sandbox"]["writableRoots"] = roots;
        v
    };
    assert_eq!(feed_lines(&e, &[with_roots(json!([]))]).abort, None);
    assert_eq!(feed_lines(&e, &[with_roots(json!(["C:\\Users\\me"]))]).abort, Some("effective-mismatch"));
    assert_eq!(feed_lines(&e, &[with_roots(json!("C:\\Users\\me"))]).abort, Some("effective-mismatch"));
    let mut log = feed_lines(&e, &[json!({"id": 1, "result": {"userAgent": "aynx/0.170.0"}})]);
    assert_eq!(log.abort, Some("codex-untested-version"));
    assert_eq!(turn_outcome(&log, &Exit { code: None, killed: None, confirmed: true }).reason.as_deref(), Some("codex-untested-version"));
    log = feed_lines(&e, &[json!({"id": 2, "error": {"code": -32600, "message": "failed to load configuration: legacy"}})]);
    assert_eq!(log.abort, Some("codex-config-invalid"));
    // resume 은 같은 스레드여야
    let r = expect_for(&args(Grade::Edit, AlbumMode::Ask, Some(THREAD), &[]));
    let other = json!({"id": 2, "result": {"thread": {"id": "019b0000-0000-7000-8000-000000000000"}, "approvalPolicy": "on-request", "approvalsReviewer": "user", "sandbox": {"type": "workspaceWrite"}}});
    assert_eq!(feed_lines(&r, &[other]).abort, Some("conversation-mismatch"));
    // stderr 거절 줄은 app-server 에서 세지 않는다(거절은 stdout 항목)
    let mut l = TurnLog::default();
    l.feed_stderr(&e, "patch rejected by user approval");
    assert_eq!(l.denials, 0);
}

// ---------------------------------------------------------------------------
// 소스 훑기 — stdin 줄은 이 모듈이 짓는다
// ---------------------------------------------------------------------------

#[test]
fn app_lines_are_built_only_here() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut stack = vec![root];
    let mut hits = Vec::new();
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else if p.extension().is_some_and(|x| x == "rs") && !p.ends_with("codex_app.rs") {
                let s = std::fs::read_to_string(&p).unwrap();
                if s.contains(concat!("App", "Line(")) {
                    hits.push(p.display().to_string());
                }
            }
        }
    }
    assert!(hits.is_empty(), "AppLine 생성자가 codex_app.rs 밖에 있다: {hits:?}");
    let src = include_str!("codex_app.rs").replace("\r\n", "\n");
    let body = src.split("pub(crate) fn thread_request").nth(1).unwrap().split("\n}\n").next().unwrap();
    for must in ["\"projects\": projects_override(cwd)", "\"notify\": []", "\"windows\": {\"sandbox\": WINDOWS_SANDBOX}", "\"approvalPolicy\": p.approval", "\"sandbox\": p.sandbox"] {
        assert!(body.contains(must), "thread 요청 몸에 {must} 가 없다");
    }
    assert!(!src.contains("acceptWithExecpolicyAmendment\""), "영구 rules 기록 답을 짓지 않는다");
}
