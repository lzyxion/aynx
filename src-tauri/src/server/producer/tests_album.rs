//! S3 계약 시험 — 앨범 시작의 공용 걸음([`open_prepared`])과 이어받기. 실행 파일 자신인 기존 가짜 Claude만 띄운다(모델 호출 없음).
//! Run 을 여는 사람 op 는 `producer_tile_album` 하나라(그 op 의 시험은 `tests_tile.rs`) 여기서는 시험 손 [`open_album`] 이 같은 준비 · 걸음을 부른다.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::super::album::{open_prepared, worktree_dir, Opening, STARTS};
use super::super::{find, lock, orch, Cli, FAKE, TABLE, TEST_ORCH};
use super::live::{err, ok, setup, teardown, wait_ev, SERIAL};
use crate::orchestration::config::{RoleCli, RoleKind};
use crate::orchestration::repo_identity::identity_now;
use crate::orchestration::album::AlbumInputs;
use crate::orchestration::album_start::{checkpoint, fail_at, repository, AlbumInput, ProducerConfig, StartRun};
use crate::orchestration::artists::Artist;
use crate::orchestration::{GitRefs, Orchestration};

const WRITE: &str = "a-00000001";
const JUDGE: &str = "a-00000002";

pub(super) fn git(repo: &Path, args: &[&str]) -> String {
    let out = Command::new("git").arg("-C").arg(repo).args(args).output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

pub(super) fn init(repo: &Path) {
    std::fs::create_dir_all(repo.join("sub")).unwrap();
    git(repo, &["init", "-q", "-b", "main"]);
    git(repo, &["config", "user.name", "S3 시험"]);
    git(repo, &["config", "user.email", "s3@example.invalid"]);
    git(repo, &["commit", "-qm", "base", "--allow-empty"]);
}

fn artists() -> Vec<Artist> {
    [(WRITE, RoleKind::Write), (JUDGE, RoleKind::Judge)]
        .into_iter()
        .map(|(id, kind)| Artist {
            id: id.into(),
            name: id.into(),
            icon: "claude".into(),
            cli: RoleCli::Claude,
            kind,
            model: "haiku".into(),
            effort: "low".into(),
            instructions: String::new(),
        })
        .collect()
}

struct H {
    root: PathBuf,
    repo: PathBuf,
    o: Arc<Orchestration>,
}
impl H {
    fn new(tag: &str) -> H {
        let root = setup(tag);
        let repo = root.join("repo");
        init(&repo);
        let o = lock(&TEST_ORCH).as_ref().unwrap().clone();
        o.set_ephemeral(true);
        o.set_integrator(Arc::new(GitRefs));
        o.set_album_source(Arc::new(|repo| AlbumInputs {
            identity: identity_now(Path::new(repo)),
            artists: Ok(artists()),
        }));
        // 새 길은 맡기기 파일을 조회하면 실패해야 한다.
        H { root, repo, o }
    }

    fn open(&self, chat: &str) -> Result<Value, String> {
        open_album(chat, &self.repo, album_body(), "첫 줄 앨범\n일을 시작해 주세요")
    }

    fn refs(&self) -> String {
        git(&self.repo, &["for-each-ref", "--format=%(refname)", "refs/aynx/orch/"])
    }
}

fn album_body() -> Value {
    json!({"members": [{"artist": WRITE, "grade": "edit", "allowedCommands": []}, {"artist": JUDGE, "grade": "read", "allowedCommands": []}],
        "accept": {"require": [{"role": JUDGE, "passes": 1}], "maxRework": 3}, "verify": {"command": "echo human-s3", "auto": false},
        "limits": {"maxConcurrentWorkers": 2, "maxTotalWorkers": 4, "coordinationMinutes": 60, "turnMinutes": 30, "maxReviews": 3},
        "planTools": false, "wakeMax": 0, "riskConfirmed": false})
}

/// 시험 손 — 사람 op 없이 `/album` 과 같은 준비(`prepare_album`) + 공용 걸음([`open_prepared`]). 구성은 시험이 고정한다.
/// 이름은 첫 줄 · 프로듀서는 Claude haiku · 강도 없음. 오류는 와이어와 같은 `[낱말] 글`.
pub(super) fn open_album(chat: &str, repo: &Path, album: Value, text: &str) -> Result<Value, String> {
    let _starts = lock(&STARTS);
    let (album, limits, verify) = serde_json::from_value::<AlbumInput>(album).map_err(|e| e.to_string())?.validate(1).map_err(|e| crate::errors::with_reason(e.code, e.message))?;
    checkpoint("shape").map_err(|e| crate::errors::with_reason(e.code, e.message))?;
    let o = orch().expect("시험 오케스트레이션");
    let repo = repository(&repo.display().to_string()).map_err(|e| crate::errors::with_reason(e.code, e.message))?;
    let start = StartRun {
        name: text.lines().next().unwrap_or("").into(),
        worktree_dir: worktree_dir(&repo).map_err(|e| e.message)?,
        repo,
        limits,
        verify,
    };
    let mut prepared = o
        .prepare_album(start, album, ProducerConfig { cli: "claude".into(), model: "haiku".into(), effort: None })
        .map_err(|e| crate::errors::with_reason(e.code, e.message))?;
    let opening = Opening {
        chat: chat.into(),
        cli: Cli::Claude,
        model: "haiku".into(),
        effort: None,
        fork_from: None,
        client_id: "first".into(),
        text: text.into(),
        lang: crate::i18n::Lang::Ko,
    };
    open_prepared(&mut prepared, opening).map_err(|e| e.message)
}

impl Drop for H {
    fn drop(&mut self) {
        let chats: Vec<_> = lock(&TABLE).chats.values().cloned().collect();
        for c in &chats {
            super::super::close(&c.id, super::super::EndWhy::Closed);
        }
        let until = Instant::now() + Duration::from_secs(5);
        while chats.iter().any(|c| lock(&c.st).core.has_proc()) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        teardown(&self.root);
    }
}

#[test]
fn album_start_order() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("s3-order");
    for phase in ["shape", "identity", "artists", "ref", "ready", "bind"] {
        let chat = format!("pc-s3-fail-{phase}");
        fail_at(phase);
        assert!(h.open(&chat).unwrap_err().contains("[test-failure]"), "{phase}");
        assert_eq!(h.o.active_count(), 0, "{phase}의 Run 회수");
        assert!(h.refs().is_empty(), "{phase}의 ref 회수");
        assert!(h.o.producer_run(&chat).is_none());
        assert!(find(&chat).is_err(), "{phase}의 채팅 회수");
    }
    // 실제 띄우기 실패도 ref를 남기지 않는다(진짜 CLI 경로는 쓰지 않는다).
    let exe = {
        let mut f = lock(&FAKE);
        let f = f.as_mut().unwrap();
        std::mem::replace(&mut f.exe, h.root.join("missing-fake.exe").display().to_string())
    };
    assert!(h.open("pc-s3-spawn-fail").is_err());
    lock(&FAKE).as_mut().unwrap().exe = exe;
    assert!(h.refs().is_empty());
    assert_eq!(h.o.active_count(), 0);
    // 유일하게 Run을 남기는 실패는 첫 말 쓰기다.
    fail_at("stdin");
    let r = h.open("pc-s3-not-sent").unwrap();
    assert_eq!(r["sent"], false);
    assert_eq!(h.o.active_count(), 1);
    assert_eq!(h.o.producer_run("pc-s3-not-sent").as_deref(), r["runId"].as_str());
    assert_eq!(h.refs().lines().count(), 1);
    let c = find("pc-s3-not-sent").unwrap();
    let p = lock(&c.st).core.live().unwrap();
    assert_eq!(crate::chat_token::album_of(&c.id, p).as_deref(), r["runId"].as_str());
    assert_eq!(h.o.bound_seat(&super::super::seat(&c.id, p)).unwrap().0, r["runId"]);
    assert!(lock(&c.st).input.queue.is_empty(), "글은 화면에만 돌려준다");
    assert_eq!(
        ok("producer_chat_send", json!({"chat": c.id, "clientId": "retry", "text": "첫 글 다시 보내기"}))["state"],
        "dispatching"
    );
    wait_ev(&c.id, |e| e["t"] == "turnEnded");
}

#[test]
fn album_open_binds_the_producer() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("s3-bind");
    let r = h.open("pc-s3-bind").unwrap();
    assert_eq!(r["sent"], true);
    wait_ev("pc-s3-bind", |e| e["t"] == "turnEnded");
    assert_eq!(h.o.active_count(), 1);
    assert_eq!(h.refs().lines().count(), 1);
    let view = h.o.run_detail(r["runId"].as_str().unwrap()).unwrap();
    assert_eq!(view["name"], "첫 줄 앨범");
    assert_eq!(view["origin"]["by"], "human");
    let c = find("pc-s3-bind").unwrap();
    let proc = lock(&c.st).core.live().unwrap();
    let caller = crate::orchestration::Caller::Producer { chat: c.id.clone(), proc };
    assert_eq!(h.o.call_tool(&caller, "get_run", None).unwrap()["runId"], r["runId"], "첫 턴은 무인자 get_run");
    assert!(!crate::orchestration::is_tool_for(&caller, "start_run"));
}

#[test]
fn producer_cwd_from_run_not_body() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("s3-cwd");
    let log = h.root.join("cwd.txt");
    lock(&FAKE)
        .as_mut()
        .unwrap()
        .env
        .push(("AYNX_TEST_SIDE_CHAT_CWD".into(), log.display().to_string()));
    let r = open_album("pc-s3-cwd", &h.repo.join("sub"), album_body(), "첫 줄 앨범").unwrap();
    wait_ev("pc-s3-cwd", |e| e["t"] == "turnEnded");
    assert_eq!(
        crate::worktree::comparable(&std::fs::read_to_string(log).unwrap()),
        crate::worktree::comparable(&h.repo.display().to_string())
    );
    let snap = ok(
        "producer_chat_open",
        json!({"chat": "pc-s3-cwd", "cli": "claude", "model": "haiku", "repo": h.root.join("wrong"), "mode": {"kind": "resume", "conv": find("pc-s3-cwd").unwrap().st.lock().unwrap().conversation.clone().unwrap()}}),
    );
    assert_eq!(snap["epoch"], r["epoch"]);
    assert_eq!(
        crate::worktree::comparable(snap["repo"].as_str().unwrap()),
        crate::worktree::comparable(&h.repo.display().to_string())
    );
    let c = find("pc-s3-cwd").unwrap();
    let st = lock(&c.st);
    let dir = h.root.join(".run").join(format!("{}-{}", c.id, st.core.id()));
    let instructions = std::fs::read_to_string(dir.join("instructions.md")).unwrap();
    assert!(instructions.contains(r["runId"].as_str().unwrap()) && instructions.contains("Call get_run first"));
    assert!(!instructions.contains("Open an album with start_run"));
}

#[test]
fn verify_command_only_from_the_human_start() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("s3-verify");
    let r = h.open("pc-s3-verify").unwrap();
    let id = r["runId"].as_str().unwrap();
    assert_eq!(h.o.run_detail(id).unwrap()["verify"]["command"], "echo human-s3");
    let c = find("pc-s3-verify").unwrap();
    let proc = lock(&c.st).core.live().unwrap();
    let caller = crate::orchestration::Caller::Producer { chat: c.id.clone(), proc };
    assert!(h
        .o
        .call_tool(
            &caller,
            "start_run",
            Some(&json!({"name": "AI가 구성 쓰기", "requestId": "no", "verify": {"command": "echo model"}}))
        )
        .is_err());
    assert_eq!(h.o.run_detail(id).unwrap()["verify"]["command"], "echo human-s3");
    // `/album` 이 잇는 지난번 값도 사람이 정한 그 한 줄이다
    let artists = artists();
    assert_eq!(h.o.last_album(&h.repo.display().to_string(), &artists).verify.unwrap().command, "echo human-s3");
}

#[test]
fn album_opens_only_from_human_op() {
    let src = include_str!("album.rs");
    assert!(src.contains("prepared.commit(") && src.contains("dispatch(&chat, &mut st, src, message)"));
    // 걷은 새 앨범 화면의 op 는 서버가 모른다
    for gone in ["producer_album_start", "producer_fork_probe", "orchestration_album_defaults"] {
        assert!(!super::super::is_producer_op(gone), "{gone}");
        assert!(super::super::handle(gone, json!({}), 1).unwrap_err().message.contains("unknown op"), "{gone}");
    }
    for tool in ["producer_tile_album", "orchestration_album_allow_remove"] {
        for caller in [
            crate::orchestration::Caller::Global,
            crate::orchestration::Caller::SideChat { chat: "side".into() },
        ] {
            assert!(!crate::orchestration::is_tool_for(&caller, tool));
        }
        assert!(!crate::orchestration::TILE_TOOLS.contains(&tool));
        assert!(!crate::orchestration::COORDINATOR_TOOLS.contains(&tool));
    }
}

#[test]
fn album_start_shape_validation() {
    assert!(serde_json::from_value::<AlbumInput>(json!({"members": [{"grade": "unknown"}]})).is_err());
    let input = json!({"members": [{"artist": WRITE, "grade": "edit", "allowedCommands": []}],
        "accept": {"require": [], "maxRework": 3}, "verify": {"command": "echo human", "auto": false},
        "limits": {"maxConcurrentWorkers": 8, "maxTotalWorkers": 32, "coordinationMinutes": 120, "turnMinutes": 240, "maxReviews": 30},
        "planTools": false, "wakeMax": 0, "riskConfirmed": false});
    let validate = |v: Value| serde_json::from_value::<AlbumInput>(v).unwrap().validate(1);
    validate(input.clone()).unwrap();
    // 자동 병합 — 검증 명령 없이는 위험을 확인해도 시작하지 못한다 · 켜면 위험 확인이 필요하다.
    {
        let mut on = input.clone();
        on["autoMerge"] = json!(true);
        assert_eq!(validate(on.clone()).unwrap_err().code, "risk-not-confirmed");
        on["riskConfirmed"] = json!(true);
        assert!(validate(on.clone()).unwrap().0.auto_merge);
        on["verify"]["command"] = json!("");
        assert_eq!(validate(on).unwrap_err().code, "no-verify-command");
    }
    for (key, max) in [
        ("maxConcurrentWorkers", 8),
        ("maxTotalWorkers", 32),
        ("coordinationMinutes", 120),
        ("turnMinutes", 240),
        ("maxReviews", 30),
    ] {
        for invalid in [0, max + 1] {
            let mut v = input.clone();
            v["limits"][key] = json!(invalid);
            assert_eq!(validate(v).unwrap_err().code, "bad-args");
        }
    }
    for command in ["cargo *", "echo (x)", "echo x\necho y"] {
        let mut v = input.clone();
        v["members"][0]["allowedCommands"] = json!([command]);
        assert_eq!(validate(v).unwrap_err().code, "bad-args");
    }
    for key in ["planTools", "verify"] {
        let mut v = input.clone();
        if key == "verify" {
            v[key]["auto"] = json!(true);
        } else {
            v[key] = json!(true);
        }
        assert_eq!(validate(v).unwrap_err().code, "risk-not-confirmed");
    }
    let mut v = input;
    v["members"][0]["grade"] = json!("full");
    assert_eq!(validate(v).unwrap_err().code, "risk-not-confirmed");
}

#[test]
fn adopt_run_token_scoped() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("s3-adopt");
    let mut ids = Vec::new();
    for chat in ["pc-s3-adopt-source1", "pc-s3-adopt-source2"] {
        let r = h.open(chat).unwrap();
        ids.push(r["runId"].as_str().unwrap().to_string());
        wait_ev(chat, |e| e["t"] == "turnEnded");
        ok("producer_chat_close", json!({"chat": chat}));
        wait_ev(chat, |e| e["t"] == "exited");
    }
    let before = h.o.run_detail(&ids[0]).unwrap();
    let snap = ok(
        "producer_chat_open",
        json!({"chat": "pc-s3-adopter", "cli": "claude", "model": "haiku", "mode": {"kind": "adopt", "run": ids[0]}}),
    );
    assert_eq!(snap["epoch"], 0, "진입은 띄우지 않는다");
    assert_eq!(snap["album"]["runId"], ids[0]);
    ok(
        "producer_chat_send",
        json!({"chat": "pc-s3-adopter", "clientId": "continue", "text": "이어서 해 주세요"}),
    );
    let c = find("pc-s3-adopter").unwrap();
    let proc = lock(&c.st).core.live().unwrap();
    let caller = crate::orchestration::Caller::Producer { chat: c.id.clone(), proc };
    assert_eq!(crate::chat_token::album_of(&c.id, proc).as_deref(), Some(ids[0].as_str()));
    let e =
        h.o.call_tool(&caller, "adopt_run", Some(&json!({"runId": ids[1], "requestId": "wrong"})))
            .unwrap_err();
    assert!(e.contains("out-of-scope:run"), "{e}");
    let adopted =
        h.o.call_tool(&caller, "adopt_run", Some(&json!({"runId": ids[0], "requestId": "right"})))
            .unwrap();
    assert_eq!(adopted["gen"], 2);
    let after = h.o.run_detail(&ids[0]).unwrap();
    for key in ["album", "verify", "limits", "roles", "acceptRules"] {
        assert_eq!(before[key], after[key], "이어받기가 {key}를 바꿨습니다");
    }
    assert_eq!(h.o.call_tool(&caller, "get_run", None).unwrap()["runId"], ids[0]);
    assert!(err(
        "producer_chat_open",
        json!({"chat": "pc-s3-adopter", "cli": "claude", "model": "haiku", "mode": {"kind": "adopt", "run": ids[1]}})
    )
    .contains("[already-produced]"));
}

#[test]
fn artist_in_use_blocks_server_delete() {
    let _serial = SERIAL.blocking_lock();
    let h = H::new("s3-artist-use");
    let r = h.open("pc-s3-artist-use").unwrap();
    let id = r["runId"].as_str().unwrap();
    assert_eq!(h.o.artist_in_use(WRITE), vec![id]);
    let e = err("orchestration_artist_remove", json!({"id": WRITE}));
    assert!(e.contains("[artist-in-use]") && e.contains(id));
    h.o.pause(id).unwrap();
    assert_eq!(h.o.artist_in_use(JUDGE), vec![id]);
    h.o.stop(id).unwrap();
    assert!(h.o.artist_in_use(WRITE).is_empty());
}

#[test]
fn producer_open_rejects_unbound_modes() {
    let _serial=SERIAL.blocking_lock();
    let h=H::new("r1-open-modes");
    for mode in [json!({"kind":"fresh"}),json!({"kind":"fork","from":"11111111-2222-4333-8444-555555555555"})] {
        let e=err("producer_chat_open",json!({"chat":"pc-r1-unbound","cli":"claude","model":"","repo":h.repo,"mode":mode}));
        assert!(e.contains("bad producer chat request body"),"{e}");
        assert!(find("pc-r1-unbound").is_err());
        assert_eq!(h.o.active_count(),0);
    }
}
