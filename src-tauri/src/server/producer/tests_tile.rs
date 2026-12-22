//! 채팅 타일 `/swarm`(`producer_tile_album`) 계약 시험. 프로듀서는 실행 파일 자신인 가짜 CLI · 채팅 타일은 띄우지 않는 가짜(모델 호출 없음).

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::super::{find, lock, FAKE, TABLE, TEST_ORCH};
use super::album::{init, git};
use super::live::{err, ok, setup, teardown, wait_ev, SERIAL};
use crate::orchestration::album::AlbumInputs;
use crate::orchestration::album_start::fail_at;
use crate::orchestration::artists::Artist;
use crate::orchestration::config::{RoleCli, RoleKind};
use crate::orchestration::repo_identity::identity_now;
use crate::orchestration::{GitRefs, Orchestration};
use crate::server::chat_proc::ProcId;
use crate::server::chat_tile;

const BUILDER: &str = "a-00000011";
const REVIEWER: &str = "a-00000012";
const FIXER: &str = "a-00000013";
const CONV: &str = "0e0e0e0e-1111-4222-8333-444444444444";

fn artists() -> Vec<Artist> {
    [(BUILDER, "Builder", RoleKind::Write), (REVIEWER, "Reviewer", RoleKind::Judge), (FIXER, "Fixer", RoleKind::Write)]
        .into_iter()
        .map(|(id, name, kind)| Artist {
            id: id.into(),
            name: name.into(),
            icon: "claude".into(),
            cli: RoleCli::Claude,
            kind,
            model: "haiku".into(),
            effort: "low".into(),
            instructions: String::new(),
        })
        .collect()
}

fn tid(n: u32) -> String {
    format!("ct-0000{n:04x}-2222-4333-8444-{:012x}", std::process::id())
}

fn same(a: &str, b: &Path) -> bool {
    crate::worktree::comparable(a) == crate::worktree::comparable(&b.display().to_string())
}

fn wait_gone(p: &Path) {
    let until = Instant::now() + Duration::from_secs(10);
    while p.exists() {
        assert!(Instant::now() < until, "{} 가 남았다", p.display());
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn set_old(path: &Path) {
    let f = std::fs::OpenOptions::new().write(true).open(path).unwrap();
    f.set_modified(std::time::SystemTime::now() - Duration::from_secs(600)).unwrap();
}

struct H {
    root: PathBuf,
    repo: PathBuf,
    index: PathBuf,
    codex: PathBuf,
    o: Arc<Orchestration>,
}

impl H {
    fn new(tag: &str) -> H {
        let root = setup(tag);
        let repo = root.join("repo");
        init(&repo);
        let (index, codex) = (root.join("conversations"), root.join("codex"));
        lock(&FAKE).as_mut().unwrap().conv_roots = vec![("claude", index.clone()), ("codex", codex.clone())];
        let ext = serde_json::from_value::<crate::agent_mcp::McpServer>(
            json!({"name": "github", "enabled": true, "transport": "http", "url": "http://127.0.0.1:9/mcp"}),
        )
        .unwrap();
        chat_tile::set_fake_for_test(Some(chat_tile::FakeCli {
            exe: "no-such-cli.exe".into(),
            args: Vec::new(),
            env: Vec::new(),
            root: root.join("ct"),
            mcp_port: None,
            conv_roots: vec![("claude", index.clone()), ("codex", codex.clone()), ("agy", root.join("agy"))],
            servers: vec![ext],
        }));
        chat_tile::set_enabled_for_test(Some(true));
        let o = lock(&TEST_ORCH).as_ref().unwrap().clone();
        o.set_ephemeral(true);
        let h = H { root, repo, index, codex, o };
        h.configure();
        h
    }

    fn configure(&self) {
        self.o.set_integrator(Arc::new(GitRefs));
        self.o.set_album_source(Arc::new(|repo| AlbumInputs { identity: identity_now(Path::new(repo)), artists: Ok(artists()) }));
    }

    fn reload_runs(&mut self) {
        self.o.flush_saves();
        self.o = Arc::new(Orchestration::new(Some(self.root.join("runs")), Arc::new(|_, _| {}), None));
        self.configure();
        *lock(&TEST_ORCH) = Some(self.o.clone());
    }

    /// Claude 대화 파일(`<색인>/project/<id>.jsonl`) — 10분 전에 쓰인 것으로.
    fn claude_conv(&self, id: &str, cwd: &Path) {
        let dir = self.index.join("project");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("{id}.jsonl"));
        let line = json!({"type": "user", "cwd": cwd, "sessionId": id, "timestamp": "2026-12-13T01:00:00.000Z",
            "message": {"role": "user", "content": "사람의 원래 대화"}});
        std::fs::write(&path, format!("{line}\n")).unwrap();
        set_old(&path);
    }

    fn codex_conv(&self, id: &str, cwd: &Path) {
        let day = self.codex.join("2026").join("12").join("13");
        std::fs::create_dir_all(&day).unwrap();
        let meta = json!({"type": "session_meta", "payload": {"id": id, "timestamp": "2026-12-13T00:00:00.000Z", "cwd": cwd,
            "originator": "codex_vscode", "source": "vscode"}});
        let path = day.join(format!("rollout-2026-12-13T00-00-00-{id}.jsonl"));
        std::fs::write(&path, format!("{meta}\n")).unwrap();
        set_old(&path);
    }

    fn fresh(&self, id: &str, cli: &str, cwd: &Path, perm: Option<&str>) {
        let mut b = json!({"chat": id, "cli": cli, "model": "haiku", "effort": "", "mode": {"kind": "fresh", "cwd": cwd}, "window": "main"});
        if let Some(p) = perm {
            b["permMode"] = json!(p);
        }
        chat_tile::handle("chat_tile_open", b, 0).unwrap_or_else(|e| panic!("{id}: {}", e.message));
    }
}

impl Drop for H {
    fn drop(&mut self) {
        chat_tile::close_all();
        let chats: Vec<_> = lock(&TABLE).chats.values().cloned().collect();
        for c in &chats {
            super::super::close(&c.id, super::super::EndWhy::Closed);
        }
        let until = Instant::now() + Duration::from_secs(5);
        while chats.iter().any(|c| lock(&c.st).core.has_proc()) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        chat_tile::set_enabled_for_test(None);
        chat_tile::set_fake_for_test(None);
        teardown(&self.root);
    }
}

fn tile_open(b: Value) -> Result<Value, String> {
    chat_tile::handle("chat_tile_open", b, 0).map_err(|e| e.message)
}

fn listed(id: &str) -> bool {
    chat_tile::handle("chat_tile_list", json!({}), 0).unwrap().as_array().unwrap().iter().any(|r| r["chat"] == id)
}

fn names(r: &Value) -> Vec<String> {
    r["members"].as_array().unwrap().iter().map(|m| m["name"].as_str().unwrap().to_string()).collect()
}

/// 대화가 있는 타일 — 지난번 값 이어 가기 · 칩 모드 · 외부 MCP · 위험 칸 끄기 · 갈라 오기 · 첫 말 뒤 닫기(토큰 회수) · 재시도 같은 결과 ·
/// 산 프로듀서 대화 resume 거절 → 앨범이 끝나면 허용.
#[test]
fn tile_album_from_conversation() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("tile-conv");
    // 같은 저장소의 지난 Run — 구성은 이어 가되 위험 칸은 잇지 않는다
    let last = super::album::open_album("pc-tile-last", &h.repo,
        json!({"members": [{"artist": FIXER, "grade": "full", "allowedCommands": ["cargo test"]}, {"artist": REVIEWER, "grade": "read", "allowedCommands": []}],
        "accept": {"require": [{"role": REVIEWER, "passes": 2}], "maxRework": 2}, "verify": {"command": "echo human-tile", "auto": false},
        "limits": {"maxConcurrentWorkers": 2, "maxTotalWorkers": 4, "coordinationMinutes": 60, "turnMinutes": 30, "maxReviews": 3},
        "planTools": false, "wakeMax": 7, "riskConfirmed": true}), "지난 앨범").unwrap();
    wait_ev("pc-tile-last", |e| e["t"] == "turnEnded");
    h.o.stop(last["runId"].as_str().unwrap()).unwrap();

    h.claude_conv(CONV, &h.repo.join("sub"));
    let tile = tid(1);
    tile_open(json!({"chat": tile, "cli": "claude", "model": "haiku", "effort": "", "mode": {"kind": "resume", "conv": CONV}, "window": "main", "permMode": "acceptEdits"}))
        .unwrap();
    let proc = ProcId::next();
    crate::chat_token::issue_tile(&tile, proc).unwrap();
    let body = json!({"tile": tile, "clientId": "c1", "text": "로그인 고치기\n자세히는 이렇습니다", "mentions": []});
    let r = ok("producer_tile_album", body.clone());
    assert_eq!((r["sent"].as_bool(), r["mode"].as_str()), (Some(true), Some("edits")));
    assert!(r.get("fullNotCarried").is_none());
    assert!(same(r["repo"].as_str().unwrap(), &h.repo), "대화의 기록된 cwd 의 toplevel");
    assert_eq!(names(&r), ["Fixer", "Reviewer"], "멘션이 없으면 지난 멤버");
    assert_eq!(r["members"][0]["grade"], "edit", "Full 은 잇지 않는다");
    // 첫 말까지 간 뒤 출발 타일은 닫혔다 — 토큰 먼저
    assert!(!listed(&tile));
    assert!(!crate::chat_token::still_current(&tile, proc));
    let pc = r["chat"].as_str().unwrap().to_string();
    assert!(pc.starts_with("pc-"));
    let c = find(&pc).unwrap();
    assert_eq!(lock(&c.st).fork_from.as_deref(), Some(CONV), "그 대화에서 갈라 온다");
    let run = r["runId"].as_str().unwrap().to_string();
    let d = h.o.run_detail(&run).unwrap();
    assert_eq!(d["name"], "로그인 고치기");
    assert_eq!(d["origin"]["by"], "human");
    let a = &d["album"];
    assert_eq!((a["mode"].as_str(), a["externalMcp"].clone()), (Some("edits"), json!(["github"])));
    assert_eq!((a["planTools"].as_bool(), a["verifyAuto"].as_bool(), a.get("autoMerge")), (Some(false), Some(false), None));
    assert_eq!(a["members"][0]["allowedCommands"], json!([]), "허용 명령은 잇지 않는다");
    assert_eq!((a["wakeMax"].as_u64(), a["accept"]["require"][0]["passes"].as_u64()), (Some(7), Some(2)));
    assert_eq!(d["verify"]["command"], "echo human-tile");
    assert_eq!(d["limits"]["maxTotalWorkers"], 4);
    assert_eq!(ok("producer_tile_album", body), r, "같은 (tile, clientId) 재시도는 첫 결과");
    wait_ev(&pc, |e| e["t"] == "turnEnded");

    // 산 프로듀서의 대화는 채팅 타일이 잇지 못한다
    let pconv = { let st = lock(&c.st); st.conversation.clone().or(st.conv_seen.clone()).expect("프로듀서 대화") };
    h.claude_conv(&pconv, &h.repo);
    let back = json!({"chat": tid(2), "cli": "claude", "model": "haiku", "effort": "", "mode": {"kind": "resume", "conv": pconv, "cwd": h.repo}, "window": "main"});
    assert!(tile_open(back.clone()).unwrap_err().contains("[conversation-in-use]"));
    assert!(!listed(&tid(2)));
    // 앨범이 끝나고 프로세스가 닫히면 앨범 뒤 채팅
    h.o.stop(&run).unwrap();
    let until = Instant::now() + Duration::from_secs(10);
    while lock(&c.st).core.has_proc() {
        super::super::sweep(Instant::now());
        assert!(Instant::now() < until, "앨범이 끝난 프로듀서는 닫힌다");
        std::thread::sleep(Duration::from_millis(20));
    }
    // 가짜 CLI 는 시험마다 같은 대화 id 를 낸다 — 다른 시험이 장부에 남긴 link 를 걷는다
    crate::agent_state::forget_conversation_for_test("claude", &pconv);
    let snap = tile_open(back).unwrap();
    assert_eq!(snap["conversationId"], pconv.as_str());

    let log = h.root.join("next-cwd.txt");
    lock(&FAKE).as_mut().unwrap().env.push(("AYNX_TEST_SIDE_CHAT_CWD".into(), log.display().to_string()));
    let next = ok("producer_tile_album", json!({"tile": tid(2), "clientId": "again", "text": "다음 목표"}));
    assert!(same(next["repo"].as_str().unwrap(), &h.repo));
    wait_ev(next["chat"].as_str().unwrap(), |e| e["t"] == "turnEnded");
    assert!(same(&std::fs::read_to_string(log).unwrap(), &h.repo));
    let argv = lock(&super::super::TEST_ARGV).clone();
    assert!(argv.windows(2).any(|pair| pair[0] == "--resume" && pair[1] == pconv));
    assert!(argv.iter().any(|arg| arg == "--fork-session"));
    h.o.stop(next["runId"].as_str().unwrap()).unwrap();
}

/// 거절은 타일을 그대로 둔다(예약 · 토큰) — 칩 거절 셋(agy plan 포함) · 바쁜 타일 · 멘션 · 저장소 · 시작 실패. 실패는 첫 결과로 남지 않는다.
/// 대화 없는 타일은 타일 폴더의 저장소 · 멘션은 대소문자 무시 · 판정형을 고르지 않으면 판정 0.
#[test]
fn tile_album_refusals_keep_tile() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("tile-refuse");
    let sub = h.repo.join("sub");
    let body = |tile: &str, cid: &str, mentions: Value| json!({"tile": tile, "clientId": cid, "text": "목표", "mentions": mentions});

    let plan = tid(11);
    h.fresh(&plan, "claude", &sub, Some("plan"));
    assert!(err("producer_tile_album", body(&plan, "c", json!([]))).contains("[plan-mode]"));
    let ro = tid(12);
    h.fresh(&ro, "codex", &sub, Some("readOnly"));
    assert!(err("producer_tile_album", body(&ro, "c", json!([]))).contains("[read-only-mode]"));
    let agy = tid(13);
    h.fresh(&agy, "agy", &sub, Some("plan"));
    assert!(err("producer_tile_album", body(&agy, "c", json!([]))).contains("[plan-mode]"));
    assert!(err("producer_tile_album", body(&tid(14), "c", json!([]))).contains("[session-gone]"));
    let plain = h.root.join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    let no_repo = tid(15);
    h.fresh(&no_repo, "claude", &plain, None);
    assert!(err("producer_tile_album", body(&no_repo, "c", json!([]))).contains("[not-a-repo]"));

    let tile = tid(16);
    h.fresh(&tile, "claude", &sub, Some("auto"));
    let proc = ProcId::next();
    crate::chat_token::issue_tile(&tile, proc).unwrap();
    assert!(err("producer_tile_album", json!({"tile": tile, "clientId": "c", "text": "  ", "mentions": []})).contains("[bad-args]"));
    chat_tile::album::busy_for_test(&tile, true);
    assert!(err("producer_tile_album", body(&tile, "c", json!([]))).contains("[tile-busy]"));
    chat_tile::album::busy_for_test(&tile, false);
    let e = err("producer_tile_album", body(&tile, "c", json!(["Nobody"])));
    assert!(e.contains("[unknown-artist]") && e.contains("Nobody"), "{e}");
    assert!(err("producer_tile_album", body(&tile, "c", json!(["reviewer"]))).contains("[no-usable-artist]"));
    fail_at("ready");
    assert!(err("producer_tile_album", body(&tile, "c", json!(["builder"]))).contains("[test-failure]"));
    assert_eq!(h.o.active_count(), 0, "프로듀서 쪽 실패는 Run 을 남기지 않는다");
    assert!(lock(&TABLE).chats.is_empty());
    assert!(git(&h.repo, &["for-each-ref", "--format=%(refname)", "refs/aynx/orch/"]).is_empty());
    for id in [&plan, &ro, &agy, &no_repo, &tile] {
        assert!(listed(id), "{id} 는 그대로");
        assert!(!chat_tile::album::moving_for_test(id), "{id} 의 예약은 풀린다");
    }
    assert!(crate::chat_token::still_current(&tile, proc), "실패는 토큰을 거두지 않는다");

    // 같은 clientId 로 다시 — 실패는 첫 결과로 남지 않았다
    let r = ok("producer_tile_album", body(&tile, "c", json!(["@builder", "FIXER", "Builder"])));
    assert_eq!((r["mode"].as_str(), names(&r)), (Some("auto"), vec!["Builder".to_string(), "Fixer".to_string()]));
    assert!(same(r["repo"].as_str().unwrap(), &h.repo), "대화 없는 타일은 타일 폴더의 toplevel");
    assert_eq!(lock(&find(r["chat"].as_str().unwrap()).unwrap().st).fork_from, None);
    let d = h.o.run_detail(r["runId"].as_str().unwrap()).unwrap();
    assert_eq!(d["album"]["accept"]["require"], json!([]), "판정형을 고르지 않았으면 판정 0");
    assert_eq!(d["album"]["mode"], "auto");
    assert!(!listed(&tile) && !crate::chat_token::still_current(&tile, proc));
    h.o.stop(r["runId"].as_str().unwrap()).unwrap();
}

/// 예약 동안 그 타일은 새 턴을 받지 않는다 · 두 번째 `/album` 은 `[tile-busy]` · 풀면 다시 받는다.
#[test]
fn tile_album_reservation_blocks_turns() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("tile-moving");
    let tile = tid(21);
    h.fresh(&tile, "claude", &h.repo, None);
    let src = chat_tile::album::source(&tile).unwrap_or_else(|e| panic!("{}", e.message));
    assert_eq!((src.cli, src.external_mcp.clone(), src.conversation.clone()), ("claude", vec!["github".to_string()], None));
    assert!(chat_tile::album::moving_for_test(&tile));
    let send = json!({"chat": tile, "epoch": 0, "text": "끼어든 글", "clientId": "s1"});
    let e = chat_tile::handle("chat_tile_send", send.clone(), 0).unwrap_err().message;
    assert!(e.contains("[tile-moving]"), "{e}");
    assert!(err("producer_tile_album", json!({"tile": tile, "clientId": "x", "text": "목표"})).contains("[tile-busy]"));
    chat_tile::album::release(&tile);
    assert!(!chat_tile::album::moving_for_test(&tile));
    let e = chat_tile::handle("chat_tile_send", send, 0).unwrap_err().message;
    assert!(!e.contains("[tile-moving]"), "풀면 보통 길(가짜는 띄우지 못한다): {e}");
}

/// Codex 조정자 대화이고 서버 장부에 해당 Run 이 없을 때만 요청의 `cwd` 를 검증해 그 폴더에서 대화를 잇는다.
#[test]
fn producer_conversation_resumes_in_given_folder() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("tile-codex-back");
    let conv = "0d0d0d0d-1111-4222-8333-444444444444";
    h.codex_conv(conv, &h.root.join(".run").join("pc-gone-1"));
    let open = |id: &str, cwd: Option<&Path>| {
        let mut m = json!({"kind": "resume", "conv": conv});
        if let Some(c) = cwd {
            m["cwd"] = json!(c);
        }
        tile_open(json!({"chat": id, "cli": "codex", "model": "", "effort": "", "mode": m, "window": "main"}))
    };
    assert!(open(&tid(31), None).unwrap_err().contains("[conversation-folder-missing]"));
    let snap = open(&tid(31), Some(&h.repo)).unwrap();
    assert!(same(snap["cwd"].as_str().unwrap(), &h.repo), "{snap}");
    // 장부에 없는 옛 조정자여도 서버가 예약한 타일 폴더는 다시 검증해 쓴다.
    let src = chat_tile::album::source(&tid(31)).unwrap();
    let repo = super::super::album::fork_repo(super::super::Cli::Codex, conv, &src.cwd).unwrap();
    assert!(same(&repo, &h.repo));
    chat_tile::album::release(&tid(31));
    // 보통 대화는 몸의 cwd 를 무시한다
    let other = "0c0c0c0c-1111-4222-8333-444444444444";
    h.codex_conv(other, &h.repo.join("sub"));
    let snap = tile_open(json!({"chat": tid(32), "cli": "codex", "model": "", "effort": "", "mode": {"kind": "resume", "conv": other, "cwd": h.root}, "window": "main"})).unwrap();
    assert!(same(snap["cwd"].as_str().unwrap(), &h.repo.join("sub")));

    // 타일은 여전히 유효한 저장소에 있어도 일반 대화의 기록 폴더가 사라지면 거절한다.
    h.codex_conv(other, &h.root.join("pc-gone-1"));
    let body = json!({"tile": tid(32), "clientId": "missing", "text": "목표"});
    assert!(err("producer_tile_album", body).contains("[conversation-folder-missing]"));
    assert!(listed(&tid(32)) && !chat_tile::album::moving_for_test(&tid(32)));
}

/// Codex 악수와 한 턴. 프로세스 cwd 와 스레드 요청을 함께 남긴다.
#[test]
fn fake_codex_producer() {
    use std::io::{BufRead, Write};
    let Ok(log) = std::env::var("AYNX_TEST_PRODUCER_THREAD") else { return };
    let thread = crate::orchestration::spawn::new_uuid().unwrap();
    let out = |v: Value| {
        let mut stdout = std::io::stdout().lock();
        writeln!(stdout, "{v}").unwrap();
        stdout.flush().unwrap();
    };
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        let v: Value = serde_json::from_str(&line).unwrap();
        let ok = |result: Value| out(json!({"id": v["id"], "result": result}));
        match v["method"].as_str() {
            Some("initialize") => ok(json!({"userAgent": "fake"})),
            Some("model/list" | "collaborationMode/list" | "skills/list") => ok(json!({"data": []})),
            Some("thread/start" | "thread/fork") => {
                let entry = json!({"cwd": std::env::current_dir().unwrap(), "method": v["method"],
                    "dir": v["params"]["cwd"], "from": v["params"]["threadId"], "id": thread});
                std::fs::write(&log, entry.to_string()).unwrap();
                ok(json!({"thread": {"id": thread}, "model": "gpt-x"}));
            }
            Some("turn/start") => {
                ok(json!({"turn": {"id": "t1"}}));
                out(json!({"method": "turn/started", "params": {"threadId": thread, "turn": {"id": "t1"}}}));
                out(json!({"method": "turn/completed", "params": {"threadId": thread, "turn": {"id": "t1", "status": "completed"}}}));
            }
            _ => {}
        }
    }
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn tile_album_codex_three_in_a_row() {
    let _serial = SERIAL.blocking_lock();
    let mut h = H::new("tile-codex-repeat");
    h.reload_runs();
    let log = h.root.join("thread.json");
    {
        let mut g = lock(&FAKE);
        let f = g.as_mut().unwrap();
        f.args[0] = "server::producer::tests::tile::fake_codex_producer".into();
        f.env = vec![("AYNX_TEST_PRODUCER_THREAD".into(), log.display().to_string())];
    }
    let mut from = Value::Null;
    for n in 0..3 {
        let tile = tid(60 + n);
        if n == 0 {
            h.fresh(&tile, "codex", &h.repo, None);
        } else {
            // 새 타일 id — 화면의 폴더가 달라도, 재시작 뒤 아예 없어도 장부의 저장소에서 잇는다.
            let mut mode = json!({"kind": "resume", "conv": from});
            if n == 1 {
                mode["cwd"] = json!(h.root);
            }
            let snap = tile_open(json!({"chat": tile, "cli": "codex", "model": "", "window": "main", "mode": mode})).unwrap();
            assert!(same(snap["cwd"].as_str().unwrap(), &h.repo), "{snap}");
        }
        let r = ok("producer_tile_album", json!({"tile": tile, "clientId": "next", "text": "목표"}));
        assert!(same(r["repo"].as_str().unwrap(), &h.repo));
        assert_eq!(r["sent"], true);
        let pc = r["chat"].as_str().unwrap();
        wait_ev(pc, |e| e["t"] == "turnEnded");
        let req: Value = serde_json::from_slice(&std::fs::read(&log).unwrap()).unwrap();
        let dir = h.root.join(".run").join(format!("{pc}-{}", r["epoch"]));
        assert!(same(req["cwd"].as_str().unwrap(), &dir) && same(req["dir"].as_str().unwrap(), &dir), "{req}");
        assert_eq!(req["method"], if n == 0 { "thread/start" } else { "thread/fork" });
        assert_eq!(req["from"], from);
        from = req["id"].clone();
        h.codex_conv(from.as_str().unwrap(), &dir);
        h.o.stop(r["runId"].as_str().unwrap()).unwrap();
        wait_ev(pc, |e| e["t"] == "exited");
        wait_gone(&dir);
        super::super::close(pc, super::super::EndWhy::Closed);
        if n < 2 {
            // 병합하거나 버린 뒤 작업자 폴더가 남지 않는 상황을 실제 git worktree 로 만든다.
            let wt = h.root.join("repo-wt/worker").display().to_string();
            git(&h.repo, &["worktree", "add", "--detach", &wt]);
            git(Path::new(&wt), &["commit", "--allow-empty", "-qm", "worker"]);
            if n == 0 {
                let head = git(Path::new(&wt), &["rev-parse", "HEAD"]);
                git(&h.repo, &["merge", "--ff-only", &head]);
            }
            git(&h.repo, &["worktree", "remove", &wt]);
        }
        if n == 1 {
            // 정리되지 않고 빈 임시 폴더가 남은 경우도 저장소가 아니다.
            std::fs::create_dir(&dir).unwrap();
            h.reload_runs();
            assert_eq!(h.o.producer_run(pc).as_deref(), r["runId"].as_str());
        }
    }
}

/// 순서 — 구성 · 검사 → 프로듀서 · 첫 말 → 그 뒤에 출발 타일 닫기(실패면 예약만 푼다). 타일 토큰으로 여는 길은 없다.
#[test]
fn tile_album_order_in_source() {
    let src = include_str!("tile_album.rs");
    let at = |s: &str| src.find(s).unwrap_or_else(|| panic!("{s}"));
    assert!(at(".tile_album(") < at(".prepare_album(") && at(".prepare_album(") < at("open_prepared("));
    let once = &src[at("fn once(")..at("fn from_tile(")];
    let p = |s: &str| once.find(s).unwrap_or_else(|| panic!("{s}"));
    assert!(p("tile::source(") < p("from_tile(") && p("from_tile(") < p("tile::close(") && once.contains("Err(_) => tile::release("), "{once}");
    let close = include_str!("../chat_tile/mod.rs");
    let body = &close[close.find("\nfn close(id: &str)").unwrap()..];
    assert!(body.find("chat_token::forget(id)").unwrap() < body.find("unlink(").unwrap(), "토큰 먼저");
    let side = include_str!("../side_chat.rs");
    assert!(side.contains("super::album_holds_conversation(cli, conv)"), "사이드 채팅도 산 프로듀서 대화를 잇지 않는다");
    for caller in [crate::orchestration::Caller::Global, crate::orchestration::Caller::SideChat { chat: "side".into() }] {
        for tool in ["producer_tile_album", "orchestration_artists_seed"] {
            assert!(!crate::orchestration::is_tool_for(&caller, tool));
            assert!(!crate::orchestration::TILE_TOOLS.contains(&tool));
            assert!(!crate::orchestration::COORDINATOR_TOOLS.contains(&tool));
        }
    }
}

#[path = "tests_tile_agy.rs"]
mod agy;
