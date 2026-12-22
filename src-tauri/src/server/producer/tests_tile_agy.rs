//! agy 프로듀서(`/swarm` 을 agy 채팅 타일에서) — 가짜 agy ACP(이 시험 실행 파일 자신 · 모델 호출 없음). 1.5.30 실측 꼴: fork 능력 · 지침 `_meta` ·
//! `--agent` 를 세션 cwd 의 `.agents/agents/<이름>/agent.md` 로 찾고 못 찾으면 로그에 떨어짐 줄 + 기본 에이전트 명령 목록.

use super::*;

/// `ok` · `fallback`(에이전트를 못 찾은 것처럼) · `late`(첫 턴 뒤에 떨어짐 줄이 로그에 내려감).
const AGY_FAKE_ENV: &str = "AYNX_TEST_AGY_PRODUCER_FAKE";
const AGY_STDIN_ENV: &str = "AYNX_TEST_AGY_PRODUCER_STDIN";
const AGY_FAKE_TEST: &str = "server::producer::tests::tile::agy::fake_agy_producer";
const AGY_FORK_ID: &str = "0f0f0f0f-1111-4222-8333-444444444444";

#[test]
fn fake_agy_producer() {
    let Ok(mode) = std::env::var(AGY_FAKE_ENV) else { return };
    std::process::exit(run_fake_agy(&mode));
}

fn run_fake_agy(mode: &str) -> i32 {
    use std::io::{BufRead, Write};
    let argv: Vec<String> = std::env::var("AYNX_TEST_AGY_ARGV").unwrap_or_default().split('\u{1f}').map(str::to_string).collect();
    let after = |k: &str| argv.iter().position(|a| a == k).and_then(|i| argv.get(i + 1)).cloned().unwrap_or_default();
    let (agent, log) = (after("--agent"), after("--log-file"));
    let note = |line: &str| {
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&log) {
            let _ = writeln!(f, "{line}");
        }
    };
    let out = |v: Value| {
        let mut o = std::io::stdout().lock();
        let _ = writeln!(o, "{v}");
        let _ = o.flush();
    };
    let commands = |sid: &str, names: &[&str]| {
        let list: Vec<Value> = names.iter().map(|n| json!({"name": n, "description": ""})).collect();
        json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": {"sessionUpdate": "available_commands_update", "availableCommands": list}}})
    };
    let mut held: Option<Value> = None;
    let mut turns = 0;
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if let Some(p) = std::env::var_os(AGY_STDIN_ENV) {
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
                let _ = writeln!(f, "{line}");
            }
        }
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        if v.get("result").is_some() {
            if let Some(id) = held.take() {
                out(json!({"jsonrpc": "2.0", "id": id, "result": {"stopReason": "end_turn"}}));
            }
            continue;
        }
        let ok = |r: Value| out(json!({"jsonrpc": "2.0", "id": v["id"], "result": r}));
        let p = &v["params"];
        match v["method"].as_str().unwrap_or("") {
            "initialize" => ok(json!({"protocolVersion": 1, "agentInfo": {"name": "Antigravity ACP Server", "version": "1.5.30"},
                "agentCapabilities": {"loadSession": true, "sessionCapabilities": {"resume": {}, "fork": {}}, "mcpCapabilities": {"http": true},
                    "_meta": {"antigravity": {"systemPrompt": {"append": true}}}}})),
            m @ ("session/fork" | "session/resume" | "session/new") => {
                let cwd = p["cwd"].as_str().unwrap_or("");
                let file = Path::new(cwd).join(".agents").join("agents").join(&agent).join("agent.md");
                let found = mode != "fallback" && std::fs::read_to_string(&file).is_ok_and(|s| s.contains("tools: [read_file]"));
                let sid = if m == "session/resume" { p["sessionId"].as_str().unwrap_or("").to_string() } else { AGY_FORK_ID.to_string() };
                if found {
                    note(&format!("I1213 00:00:00.000000 1 session_handlers.go:1] Forking conversation {} (agentOverride=true)", p["sessionId"]));
                } else {
                    note(&format!("W1213 00:00:00.000000 1 session_handlers.go:155] Agent \"{agent}\" not found, falling back to default"));
                }
                ok(json!({"sessionId": sid, "modes": {"currentModeId": "default"}, "configOptions": [{"id": "mode", "currentValue": "default"}]}));
                if found {
                    out(commands(&sid, &["plan", "learn"]));
                } else {
                    out(commands(&sid, &["goal", "compact", "plan", "learn", "run-workflow", "swarm"]));
                }
            }
            "session/set_config_option" => ok(json!({"configOptions": []})),
            "session/set_mode" => ok(json!({})),
            "session/prompt" => {
                turns += 1;
                if mode == "late" && turns == 1 {
                    note(&format!("W1213 00:00:01.000000 1 session_handlers.go:155] Agent \"{agent}\" not found, falling back to default"));
                }
                let sid = p["sessionId"].clone();
                let text = p["prompt"][0]["text"].as_str().unwrap_or("");
                // 스스로 끝나는 프로세스(앱이 닫지 않음)
                if text == "quit" {
                    return 0;
                }
                out(json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "ok"}}}}));
                // `perm <이름> <kind> <rawInput JSON>` — 실측 꼴의 권한 요청 하나 · 답이 오면 턴을 끝낸다
                if let Some(rest) = text.lines().last().and_then(|l| l.strip_prefix("perm ")) {
                    let mut parts = rest.splitn(3, ' ');
                    let (name, kind, raw) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""), parts.next().unwrap_or("{}"));
                    let raw: Value = serde_json::from_str(raw).unwrap_or(json!({}));
                    out(json!({"jsonrpc": "2.0", "id": format!("jetski-acp-front:{turns}"), "method": "session/request_permission",
                        "params": {"sessionId": sid, "toolCall": {"toolCallId": format!("tc{turns}"), "name": name, "kind": kind, "title": name, "rawInput": raw},
                            "options": [{"kind": "allow_once", "optionId": "allow", "name": "Allow"}, {"kind": "reject_once", "optionId": "deny", "name": "Deny"}]}}));
                    held = Some(v["id"].clone());
                    continue;
                }
                ok(json!({"stopReason": "end_turn"}));
            }
            _ => {}
        }
    }
    0
}

/// 가짜 agy 로 바꾼다 — 받은 stdin 줄을 적을 파일을 돌려준다.
fn agy_fake(h: &H, mode: &str) -> PathBuf {
    let stdin = h.root.join(format!("agy-stdin-{mode}.jsonl"));
    let mut g = lock(&FAKE);
    let f = g.as_mut().unwrap();
    f.args = [AGY_FAKE_TEST, "--exact", "--nocapture", "--test-threads=1", "-q"].iter().map(|s| s.to_string()).collect();
    f.env = vec![(AGY_FAKE_ENV.into(), mode.into()), (AGY_STDIN_ENV.into(), stdin.display().to_string())];
    stdin
}

fn stdin_lines(p: &Path) -> Vec<Value> {
    std::fs::read_to_string(p).unwrap_or_default().lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
}

fn agy_dirs(h: &H) -> Vec<PathBuf> {
    std::fs::read_dir(h.root.join(".run"))
        .map(|d| d.flatten().map(|e| e.path()).filter(|p| p.to_string_lossy().ends_with(".agy")).collect())
        .unwrap_or_default()
}

fn wait_status(pc: &str, want: crate::server::chat_proc::Status) {
    let c = find(pc).unwrap();
    let until = Instant::now() + Duration::from_secs(10);
    while lock(&c.st).core.status() != want {
        assert!(Instant::now() < until, "{want:?} 를 기다리다 시한");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// agy 채팅 타일의 `/swarm` — 그 대화에서 `session/fork{cwd: P}` 로 갈라 온 프로듀서 · 앱 에이전트 · 앱 소유 로그 · 지침 `_meta` ·
/// 난수 꼬리 Aynx 서버 하나 · 칩 `acceptEdits` → edits · 권한 요청은 카드 없이(명령 거절 · Aynx 미리 허용) · 닫으면 P 와 로그가 사라진다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn tile_album_agy_producer() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("tile-agy");
    let stdin = agy_fake(&h, "ok");
    let tile = tid(41);
    h.fresh(&tile, "agy", &h.repo, Some("acceptEdits"));
    chat_tile::album::conversation_for_test(&tile, CONV);
    let r = ok("producer_tile_album", json!({"tile": tile, "clientId": "g1", "text": "agy 앨범 목표", "mentions": []}));
    assert_eq!((r["sent"].as_bool(), r["mode"].as_str()), (Some(true), Some("edits")), "{r}");
    assert!(same(r["repo"].as_str().unwrap(), &h.repo));
    assert!(!listed(&tile), "첫 말 뒤 출발 타일은 닫힌다");
    let pc = r["chat"].as_str().unwrap().to_string();
    wait_ev(&pc, |e| e["t"] == "turnEnded");
    let dir = h.root.join(".run").join(format!("{pc}.agy"));

    // 인자 — 에이전트 이름 · 로그는 P 아래 · HTTP MCP 능력을 여는 인자
    let argv = lock(&super::super::super::TEST_ARGV).clone();
    let after = |k: &str| argv[argv.iter().position(|a| a == k).unwrap_or_else(|| panic!("{k}: {argv:?}")) + 1].clone();
    let agent = after("--agent");
    assert!(agent.starts_with("aynx-producer-"), "{agent}");
    assert!(argv.contains(&"acp".to_string()) && argv.contains(&"--process-per-session".to_string()));
    let log = PathBuf::from(after("--log-file"));
    assert!(same(&log.parent().unwrap().display().to_string(), &dir));
    let md = std::fs::read_to_string(dir.join(".agents").join("agents").join(&agent).join("agent.md")).unwrap();
    assert!(md.contains("tools: [read_file]") && md.contains("inheritCustomizations: false") && md.contains("inheritMcp: false"));
    assert!(dir.join(".git").join("HEAD").is_file(), "P 는 스스로 저장소 루트");
    assert!(log.is_file());

    // 세션 열기 줄 — 출발 대화에서 갈라 오기 · cwd = P · Aynx 서버 하나(난수 꼬리) · 프로듀서 지침
    let lines = stdin_lines(&stdin);
    let fork = lines.iter().find(|l| l["method"] == "session/fork").expect("session/fork");
    assert_eq!(fork["params"]["sessionId"], CONV);
    assert!(same(fork["params"]["cwd"].as_str().unwrap(), &dir));
    let servers = fork["params"]["mcpServers"].as_array().unwrap();
    assert_eq!(servers.len(), 1);
    let name = servers[0]["name"].as_str().unwrap().to_string();
    let base = crate::instance::mcp_name(crate::instance::DEV);
    assert!(name.starts_with(&format!("{base}-")) && name.len() == base.len() + 13, "{name}");
    let append = fork["params"]["_meta"]["antigravity"]["systemPrompt"]["append"].as_str().unwrap();
    assert!(append.contains("read_file and the Aynx tools only") && append.contains("/swarm"), "{append}");
    assert!(!lines.iter().any(|l| l["method"] == "session/new" || l["method"] == "session/resume"));
    // 첫 말은 사람 글 그대로 · 갈라 온 새 대화에서
    let prompt = lines.iter().find(|l| l["method"] == "session/prompt").unwrap();
    assert_eq!(prompt["params"]["prompt"][0]["text"], "agy 앨범 목표");
    assert_eq!(prompt["params"]["sessionId"], AGY_FORK_ID);
    let c = find(&pc).unwrap();
    assert_eq!(lock(&c.st).conversation.as_deref(), Some(AGY_FORK_ID));
    drop(c);
    // 첫 턴 뒤에 붙은 화면도 돌아갈 대화를 안다 — 턴이 하나뿐인 앨범의 앨범 뒤 채팅
    let snap = ok("producer_chat_attach", json!({"chat": pc}));
    assert_eq!(snap["turnConversation"], AGY_FORK_ID, "{snap}");

    // 명령 요청 — 카드 없이 거절 · Aynx 미리 허용 도구 — 카드 없이 허용
    let send = |cid: &str, text: String| ok("producer_chat_send", json!({"chat": pc, "clientId": cid, "text": text}));
    send("g2", "perm run_command execute {\"CommandLine\":\"echo hi\"}".into());
    let evs = wait_ev(&pc, |e| e["t"] == "notice" && e["code"] == "denied-by-policy");
    assert!(!evs.iter().any(|e| e["ev"]["t"] == "permission"), "카드가 서지 않는다");
    wait_status(&pc, crate::server::chat_proc::Status::Ready);
    send("g3", format!("perm call_mcp_tool execute {}", json!({"ServerName": name, "ToolName": "get_run", "Arguments": {}})));
    let answers = || -> Vec<String> {
        stdin_lines(&stdin)
            .iter()
            .filter(|l| l["id"].as_str().is_some_and(|i| i.starts_with("jetski-acp-front:")))
            .map(|l| l["result"]["outcome"]["optionId"].as_str().unwrap_or("").to_string())
            .collect()
    };
    let until = Instant::now() + Duration::from_secs(10);
    while answers().len() < 2 {
        assert!(Instant::now() < until, "허용 답을 기다리다 시한");
        std::thread::sleep(Duration::from_millis(20));
    }
    wait_status(&pc, crate::server::chat_proc::Status::Ready);
    assert_eq!(answers(), ["deny", "allow"]);
    // 카드 없이 답한 허용은 화면에 카드 사건(`permission` · `permissionAuto`)을 내지 않는다
    let evs = wait_ev(&pc, |e| e["t"] == "turnEnded");
    assert!(!evs.iter().any(|e| e["ev"]["t"] == "permission" || e["ev"]["t"] == "permissionAuto"), "{evs:?}");

    // 닫기 — 토큰 먼저 · 프로세스가 끝나면 로그 · P 가 사라진다
    super::super::super::close(&pc, super::super::super::EndWhy::Closed);
    wait_gone(&log);
    wait_gone(&dir);
    h.o.stop(r["runId"].as_str().unwrap()).unwrap();
}

/// 앱 에이전트가 잡히지 않으면(agy 가 기본으로 떨어짐) 프로듀서를 세우지 않는다 — `agy-agent-not-applied` · 타일 · 토큰 그대로 · Run 없음 · P 지움.
/// 첫 턴 뒤에 떨어짐 줄이 로그에 내려가면 다음 보내기에서 끊는다.
#[test]
fn tile_album_agy_agent_not_applied() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("tile-agy-fallback");
    agy_fake(&h, "fallback");
    let tile = tid(42);
    h.fresh(&tile, "agy", &h.repo, None);
    chat_tile::album::conversation_for_test(&tile, CONV);
    let proc = ProcId::next();
    crate::chat_token::issue_tile(&tile, proc).unwrap();
    let e = err("producer_tile_album", json!({"tile": tile, "clientId": "f1", "text": "목표", "mentions": []}));
    assert!(e.contains("[agy-agent-not-applied]"), "{e}");
    assert!(listed(&tile) && !chat_tile::album::moving_for_test(&tile));
    assert!(crate::chat_token::still_current(&tile, proc), "실패는 타일 토큰을 거두지 않는다");
    assert_eq!(h.o.active_count(), 0);
    assert!(lock(&TABLE).chats.is_empty());
    for p in agy_dirs(&h) {
        wait_gone(&p);
    }

    // 늦게 내려간 떨어짐 줄 — 첫 턴은 섰지만 다음 보내기 전에 끊는다
    agy_fake(&h, "late");
    let r = ok("producer_tile_album", json!({"tile": tile, "clientId": "f2", "text": "목표", "mentions": []}));
    let pc = r["chat"].as_str().unwrap().to_string();
    wait_ev(&pc, |e| e["t"] == "turnEnded");
    wait_status(&pc, crate::server::chat_proc::Status::Ready);
    let e = err("producer_chat_send", json!({"chat": pc, "clientId": "f3", "text": "다음"}));
    assert!(e.contains("[agy-agent-not-applied]"), "{e}");
    let c = find(&pc).unwrap();
    let until = Instant::now() + Duration::from_secs(10);
    while lock(&c.st).core.has_proc() {
        assert!(Instant::now() < until, "끊긴다");
        std::thread::sleep(Duration::from_millis(20));
    }
    h.o.stop(r["runId"].as_str().unwrap()).unwrap();
}

/// 앨범이 끝나 프로세스가 닫히면 채팅이 표에 남아도 P 를 지운다 — agy worker 가 pid 꼬리를 붙여 쓴 로그(계정 이메일)까지.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn tile_album_agy_album_end_clears_folder() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("tile-agy-end");
    agy_fake(&h, "ok");
    let tile = tid(43);
    h.fresh(&tile, "agy", &h.repo, None);
    chat_tile::album::conversation_for_test(&tile, CONV);
    let r = ok("producer_tile_album", json!({"tile": tile, "clientId": "e1", "text": "목표", "mentions": []}));
    let pc = r["chat"].as_str().unwrap().to_string();
    wait_ev(&pc, |e| e["t"] == "turnEnded");
    wait_status(&pc, crate::server::chat_proc::Status::Ready);
    let dir = h.root.join(".run").join(format!("{pc}.agy"));
    let worker = dir.join("agy-1.log.29376");
    std::fs::write(&worker, "user@example.com").unwrap();
    h.o.stop(r["runId"].as_str().unwrap()).unwrap();
    wait_ev(&pc, |e| e["t"] == "exited" && e["why"] == "album-ended");
    wait_gone(&dir);
    assert!(find(&pc).is_ok(), "채팅은 표에 남는다(앨범 뒤 채팅이 대화 id 를 읽는다)");
    super::super::super::close(&pc, super::super::super::EndWhy::Closed);

    // 앨범 뒤 채팅은 지워진 P 의 대화를 저장소로 갈라 온다. 첫 말 전 바로 다음 /swarm.
    let root = h.root.join("agy");
    let logs = root.join("brain").join(AGY_FORK_ID).join(".system_generated/logs");
    std::fs::create_dir_all(&logs).unwrap();
    std::fs::write(logs.join("transcript_full.jsonl"), "{}\n").unwrap();
    let back = tid(45);
    tile_open(json!({"chat": back, "cli": "agy", "model": "", "window": "main",
        "mode": {"kind": "fork", "from": AGY_FORK_ID, "cwd": h.repo}})).unwrap();
    let stdin = agy_fake(&h, "next");
    let next = ok("producer_tile_album", json!({"tile": back, "clientId": "e2", "text": "다음 목표"}));
    assert!(same(next["repo"].as_str().unwrap(), &h.repo));
    let pc = next["chat"].as_str().unwrap();
    wait_ev(pc, |e| e["t"] == "turnEnded");
    let fork = stdin_lines(&stdin).into_iter().find(|l| l["method"] == "session/fork").unwrap();
    assert_eq!(fork["params"]["sessionId"], AGY_FORK_ID);
    let next_dir = h.root.join(".run").join(format!("{pc}.agy"));
    assert!(same(fork["params"]["cwd"].as_str().unwrap(), &next_dir));
    h.o.stop(next["runId"].as_str().unwrap()).unwrap();
    wait_gone(&next_dir);
}

/// 앨범이 끝날 때 프로세스가 이미 스스로 끝나 있었어도(`exited` — 앱이 닫지 않음) P 를 지운다 — 실기 5 에서 `agy-2.log` 가 남았다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn tile_album_agy_folder_cleared_when_process_ended_first() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("tile-agy-self-exit");
    agy_fake(&h, "ok");
    let tile = tid(44);
    h.fresh(&tile, "agy", &h.repo, None);
    chat_tile::album::conversation_for_test(&tile, CONV);
    let r = ok("producer_tile_album", json!({"tile": tile, "clientId": "q1", "text": "목표", "mentions": []}));
    let pc = r["chat"].as_str().unwrap().to_string();
    wait_ev(&pc, |e| e["t"] == "turnEnded");
    wait_status(&pc, crate::server::chat_proc::Status::Ready);
    let dir = h.root.join(".run").join(format!("{pc}.agy"));
    ok("producer_chat_send", json!({"chat": pc, "clientId": "q2", "text": "quit"}));
    wait_ev(&pc, |e| e["t"] == "exited" && e["why"] != "album-ended");
    assert!(dir.is_dir(), "앨범이 도는 동안은 P 를 남긴다(같은 자리에서 다시 띄운다)");
    h.o.stop(r["runId"].as_str().unwrap()).unwrap();
    wait_gone(&dir);
    super::super::super::close(&pc, super::super::super::EndWhy::Closed);
}
