//! 원격 채팅 타일 끝에서 끝 — 시험의 원격(`remote_chat::tests_io::ShIo` · 로컬 sh 와 진짜 중계)을 길로 꽂고 op 몸으로만 연다 · 보낸다 · 닫는다.
//! 모델 · 실제 SSH 를 부르지 않는다. 쓸 sh 가 없으면 까닭을 찍고 건너뛴다.

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::super::chat_proc::remote::RemoteIo;
use super::super::side_chat::AttachedFile;
use super::{handle, FakeCli};
use crate::remote_chat::tests_io::ShIo;
use crate::side_chat::{Cli, Decision, UserImage};

const FIX: &str = include_str!("../../side_chat/fixtures/claude-2.1.309.jsonl");

/// 인자 · 환경 한 줄씩 남기고, 받은 줄을 남기며 악수에 첫 줄 · 사람 글에 한 턴으로 답한다.
const FAKE_CLAUDE: &str = r#"#!/bin/sh
printf '%s\n' "$@" > "$HOME/argv.log"
printf '%s\n' "${CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING-unset}" > "$HOME/env.log"
while IFS= read -r line; do
  printf '%s\n' "$line" >> "$HOME/got.log"
  case $line in
    *'"subtype":"initialize"'*) cat "$HOME/fx-init.jsonl" ;;
    *'"type":"user"'*) cat "$HOME/fx-turn.jsonl" ;;
  esac
done
exit 0
"#;

fn chat_id(n: u32) -> String {
    format!("ct-0123abcd-{n:04x}-4000-8000-{:012x}", std::process::id())
}

fn wait_for(what: &str, secs: u64, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(secs);
    while !ok() {
        assert!(Instant::now() < end, "{secs}초 안에 안 됨: {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn snap(chat: &str) -> Value {
    handle("chat_tile_attach", json!({ "chat": chat }), 0).unwrap()
}

fn open(chat: &str, cli: &str, host: Option<&str>) -> Result<Value, super::super::ipc::WireError> {
    handle(
        "chat_tile_open",
        json!({ "chat": chat, "cli": cli, "model": "", "effort": "", "mode": { "kind": "fresh", "cwd": "~/work" }, "window": "main", "host": host }),
        0,
    )
}

struct Env {
    io: Arc<ShIo>,
    root: std::path::PathBuf,
}

impl Env {
    fn new() -> Option<Env> {
        let io = ShIo::new("tile")?;
        io.put_bin("claude", FAKE_CLAUDE);
        let lines: Vec<&str> = FIX.lines().collect();
        std::fs::write(io.path("fx-init.jsonl"), format!("{}\n", lines[0])).unwrap();
        std::fs::write(io.path("fx-turn.jsonl"), format!("{}\n", lines[1..12].join("\n"))).unwrap();
        let root = std::env::temp_dir().join(format!("aynx-ct-remote-{}-{}", std::process::id(), crate::token::generate_token().unwrap()));
        std::fs::create_dir_all(&root).unwrap();
        super::set_fake_for_test(Some(FakeCli {
            exe: "no-such-cli.exe".into(),
            args: Vec::new(),
            env: Vec::new(),
            root: root.clone(),
            mcp_port: None,
            conv_roots: Vec::new(),
            servers: Vec::new(),
        }));
        super::set_enabled_for_test(Some(true));
        super::remote::set_io_for_test(Some(Arc::clone(&io) as Arc<dyn RemoteIo>));
        Some(Env { io, root })
    }

    fn ledger_text(&self) -> String {
        std::fs::read_to_string(self.root.join("remote-runs.json")).unwrap_or_default()
    }
}

impl Drop for Env {
    fn drop(&mut self) {
        // 실패한 시험도 원격 항목을 닫는다 — 표가 길을 쥐고 있으면 ShIo 가 남은 원격 실행을 끄지 못한다
        let left: Vec<String> =
            super::lock(&super::TABLE).chats.iter().filter(|(_, c)| super::lock(&c.st).remote.is_some()).map(|(k, _)| k.clone()).collect();
        for chat in left {
            let _ = handle("chat_tile_close", json!({ "chat": chat }), 0);
        }
        super::remote::set_io_for_test(None);
        super::remote::set_needs_human_for_test(false);
        super::remote::set_backoff_ms_for_test(0);
        super::set_enabled_for_test(None);
        super::set_fake_for_test(None);
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

/// 열기(원격 폴더 확인 · agy 거절) → 보내기(중계가 띄우고 악수 한 번 · 사람 글 한 번 · 턴 끝) → 장부(토큰 · 포트 칸 없음) → 닫기(중계 kill · 장부에서 빠짐).
/// 끝에 끊긴 길의 닫기 — 원격 CLI 가 남을 수 있어 장부에 `killPending` · 그 호스트에 다음으로 닿는 열기가 끄고 장부에서 뺀다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_tile_open_send_close_with_fake_relay() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let Some(env) = Env::new() else { return };
    let io = &env.io;
    let chat = chat_id(1);

    let e = open(&chat_id(9), "agy", Some("devbox")).unwrap_err();
    assert!(e.message.contains("[bad-cli]"), "{}", e.message);
    let e = handle("chat_tile_open", json!({ "chat": chat_id(9), "cli": "claude", "model": "", "mode": { "kind": "fresh", "cwd": "~/no-such" }, "host": "devbox" }), 0).unwrap_err();
    assert!(e.message.contains("[folder-missing]") || e.message.contains("missing"), "{}", e.message);

    let s = open(&chat, "claude", Some("devbox")).unwrap();
    assert_eq!(s["remote"]["host"], "devbox");
    assert_eq!(s["remote"]["link"], true);
    let cwd = s["cwd"].as_str().unwrap().to_string();
    assert!(cwd.starts_with('/') && cwd.ends_with("/work"), "원격 폴더의 실제 경로: {cwd}");

    let r = handle("chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hello remote", "clientId": "c1" }), 0).unwrap();
    assert_eq!(r["delivery"], "turn");
    wait_for("사람 글", 30, || io.read("got.log").contains("hello remote"));
    wait_for("턴 끝", 30, || snap(&chat)["status"] == "ready");
    let got = io.read("got.log");
    assert_eq!(got.matches("\"subtype\":\"initialize\"").count(), 1, "악수는 한 번");
    assert_eq!(got.matches("hello remote").count(), 1, "사람 글은 정확히 한 번");

    // 인자 — 원격 포워드가 없는 길이라 빈 MCP 목록 글자 · 원격 첨부 자리 · 토큰 없음. 환경 — 체크포인트 하나(env 파일로 갔다)
    let argv = io.read("argv.log");
    assert!(argv.contains("--mcp-config\n{\"mcpServers\":{}}\n"), "{argv}");
    assert!(argv.contains("--add-dir\n") && argv.contains("/.aynx/attachments\n"), "{argv}");
    for bad in ["token", "Bearer", "AYNX_", "http://", "--dangerously"] {
        assert!(!argv.contains(bad), "인자에 {bad}: {argv}");
    }
    assert_eq!(io.read("env.log").trim(), "1");

    // 장부 — 실행 id · 대상 · 폴더만
    let ledger = env.ledger_text();
    let v: Value = serde_json::from_str(&ledger).unwrap();
    let rows = v["runs"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "{ledger}");
    assert_eq!((rows[0]["chat"].as_str(), rows[0]["alias"].as_str(), rows[0]["cli"].as_str()), (Some(chat.as_str()), Some("devbox"), Some("claude")));
    assert!(crate::remote_chat::run_ok(rows[0]["runId"].as_str().unwrap()));
    assert_eq!(rows[0]["killPending"], false);
    let run = rows[0]["runId"].as_str().unwrap().to_string();
    let keys: Vec<&String> = rows[0].as_object().unwrap().keys().collect();
    for k in &keys {
        let k = k.to_ascii_lowercase();
        assert!(!k.contains("token") && !k.contains("port") && !k.contains("secret"), "장부 칸 {k}");
    }

    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));
    let exit = io.read(&format!(".config/aynx/chat/{chat}/{run}/exit"));
    assert!(matches!(exit.trim(), "143" | "137"), "중계 kill 의 끝 코드: {exit:?}");
    assert!(!env.ledger_text().contains(&run), "끝난 실행은 장부에서 빠진다");

    // 끊긴 길 — 닫기는 이 PC 에서 끝나고 장부에 남는다
    let lost = chat_id(2);
    open(&lost, "claude", Some("devbox")).unwrap();
    handle("chat_tile_send", json!({ "chat": lost, "epoch": 0, "text": "second", "clientId": "c2" }), 0).unwrap();
    wait_for("턴 끝", 30, || snap(&lost)["status"] == "ready");
    io.kill_link();
    assert_eq!(handle("chat_tile_close", json!({ "chat": lost }), 0).unwrap(), json!(true));
    let ledger = env.ledger_text();
    let v: Value = serde_json::from_str(&ledger).unwrap();
    let row = v["runs"].as_array().unwrap().iter().find(|r| r["chat"] == lost.as_str()).cloned().unwrap_or_else(|| panic!("{ledger}"));
    assert_eq!(row["killPending"], true, "{ledger}");
    let left = row["runId"].as_str().unwrap().to_string();
    assert!(!io.path(&format!(".config/aynx/chat/{lost}/{left}/exit")).exists(), "아직 돈다");
    io.revive();
    open(&chat_id(4), "claude", Some("devbox")).unwrap();
    assert!(!env.ledger_text().contains(&left), "남은 kill 을 치렀다");
    assert!(io.path(&format!(".config/aynx/chat/{lost}/{left}/exit")).exists() || !io.path(&format!(".config/aynx/chat/{lost}/{left}")).exists());
    assert_eq!(handle("chat_tile_close", json!({ "chat": chat_id(4) }), 0).unwrap(), json!(true));
}

/// 첨부 — 원격 첨부 자리(`~/.aynx/attachments/<채팅>/<uuid>/이름`)에 올리고 꼬리표 · Codex 그림은 원격 경로를 싣는다. Claude 그림은 그대로(본문 base64).
#[test]
fn remote_chat_tile_upload_puts_files_under_the_remote_attachment_root() {
    let Some(io) = ShIo::new("upload") else { return };
    let local = std::env::temp_dir().join(format!("aynx-ct-upload-{}-{}", std::process::id(), crate::token::generate_token().unwrap()));
    std::fs::create_dir_all(&local).unwrap();
    let (doc, png) = (local.join("notes.txt"), local.join("shot.png"));
    std::fs::write(&doc, "hello").unwrap();
    std::fs::write(&png, [0x89u8, b'P', b'N', b'G']).unwrap();
    let home = io.home().unwrap();
    for d in [".aynx", ".aynx/attachments"] {
        io.mkdir_private(d).unwrap();
    }
    let chat = chat_id(3);
    let image = |p: &std::path::Path| UserImage { path: p.to_string_lossy().into_owned(), media_type: "image/png", data: Some("iVBO".into()) };
    let files = [AttachedFile::uploaded(doc.to_string_lossy().into_owned())];

    let mut images = vec![image(&png)];
    let up = super::remote::upload(&*io, &home, &chat, Cli::Codex, &mut images, &files).unwrap();
    let prefix = format!("{home}/.aynx/attachments/{chat}/");
    assert!(up[0].path().starts_with(&prefix) && up[0].path().ends_with("/notes.txt"), "{}", up[0].path());
    assert!(images[0].path.starts_with(&prefix) && images[0].path.ends_with("/shot.png"), "Codex 그림은 원격 경로: {}", images[0].path);
    assert_eq!(io.read(&up[0].path()[home.len() + 1..]), "hello");

    let mut images = vec![image(&png)];
    super::remote::upload(&*io, &home, &chat, Cli::Claude, &mut images, &[]).unwrap();
    assert_eq!(images[0].path, png.to_string_lossy(), "Claude 그림은 올리지 않는다");
    let _ = std::fs::remove_dir_all(&local);
}

/// 원격 채팅 타일의 토큰 자리(전문 11) — 원격 인자 준비는 토큰을 `mcp_json`(Claude) · `env`(Codex) 글자에만 싣고, 두 원격 파일 · 장부 한 줄 ·
/// 스냅숏 칸에는 토큰 · 세션 서버 주소가 닿지 않는다. 끊김의 거두기는 `on_link` 의 맨 앞이다.
#[test]
fn remote_chat_token_not_in_argv_ledger_frontend() {
    let lf = |s: &str| s.replace("\r\n", "\n");
    let code = |s: &str| s.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
    let body = |s: &str, sig: &str| -> String {
        let at = s.find(sig).unwrap_or_else(|| panic!("{sig} 없음"));
        let rest = &s[at..];
        rest[..rest.find("\n}").unwrap()].to_string()
    };
    let launch = lf(include_str!("launch.rs"));
    let tile = lf(include_str!("remote.rs"));
    let proc = lf(include_str!("../chat_proc/remote.rs"));
    let prep = code(&body(&launch, "pub(super) fn prepare_remote("));
    // 외부 MCP · 이 PC 의 환경은 싣지 않는다
    for bad in ["external_mcp(", "headless_env(", "chat_mcp(", "std::env::vars"] {
        assert!(!prep.contains(bad), "prepare_remote: {bad}");
    }
    assert!(prep.contains("external: &[],"));
    // 토큰 값이 닿는 곳은 셋뿐 — Claude 파일 글자 · Codex env 글자 · 인자에는 경로(파일 이름)와 환경 변수 이름만
    assert_eq!(prep.matches("m.token").count(), 2, "{prep}");
    assert!(prep.contains("mcp_json = aynx.as_ref().map(|m| claude::mcp_config(m.name, &m.url, &m.token));"));
    assert!(prep.contains("vars.push((crate::tile_env::MCP_TOKEN_ENV, &m.token));"));
    assert!(prep.contains("mcp_config_file: if aynx.is_some() { config.as_str() } else { claude::MCP_CONFIG_EMPTY },"));
    assert!(prep.contains("token_env: crate::tile_env::MCP_TOKEN_ENV,"));
    // 파일은 실행 폴더에 0600 으로(`write_private` · 실제 길은 SFTP 속성 0600)
    assert!(body(&proc, "fn launch(").contains("io.write_private(path, body.as_bytes())"));
    assert!(body(&tile, "    fn write_private(").contains("perms(0o600)"));
    for (name, s) in [("chat_tile/remote.rs", &tile), ("chat_proc/remote.rs", &proc)] {
        let c = code(s).to_ascii_lowercase();
        for bad in ["bearer", "issue_tile", "chat_mcp", "mcp_token_env", "m.token"] {
            assert!(!c.contains(bad), "{name}: {bad}");
        }
    }
    assert!(!code(&proc).contains("chat_token"), "코어는 토큰을 모른다");
    // 이 파일이 토큰 표에 닿는 곳은 끊김의 거두기 하나
    assert_eq!(code(&tile).matches("chat_token").count(), 1);
    let row = body(&tile, "pub(crate) struct Row {");
    for bad in ["token", "port", "url", "secret", "pass"] {
        assert!(!row.to_ascii_lowercase().contains(bad), "장부 칸: {bad}");
    }
    assert!(body(&tile, "    pub(super) fn view(").contains(r#"json!({ "host": self.target.alias, "link": "#), "스냅숏은 호스트 이름 · 연결 여부만");
    // 자동 다시 붙기는 사람의 열기가 묻지 않고 쓰는 자격만 — 헤드리스 위임 규칙이 아니다
    let auto = body(&tile, "fn schedule(");
    assert!(auto.contains("reconnect(&chat, SharedCreds::default(), Some(gen))") && !auto.contains("unattended"));
    // 가짜 IO 시험은 SSH 를 열지 않아 못 잡는다 — 런타임 밖 스레드면 실제 다시 붙기가 소리 없이 매번 실패했다
    assert!(auto.contains("h.enter()"), "자동 다시 붙기 스레드는 연 쪽 런타임에 들어간다");
    assert!(body(&tile, "pub(super) fn reconnect(").contains("let fresh = open_side(target, creds)?;"));
    // `-R` 은 연 쪽(런타임 문맥)의 `connect` 에서만 · 포워드 멈춤은 런타임에 들어가서(`tokio::spawn`)
    assert!(body(&tile, "fn connect(").contains("let mcp_port = mcp_forward(&rt, &lease, &t.alias);"));
    assert!(body(&tile, "    fn drop(&mut self)").contains("let _rt = self.rt.enter();"));
}

/// 끊김의 거두기는 `on_link` 맨 앞(전문 11 — 끊기는 순간). 다시 붙은 실행은 알림만 내고, 다시 띄우기는 쉬는 때의 사람 보내기만 한다.
#[test]
fn remote_chat_token_revoked_on_detach() {
    let lf = |s: &str| s.replace("\r\n", "\n");
    let tile = lf(include_str!("remote.rs"));
    let at = tile.find("pub(super) fn on_link(").unwrap();
    let f = &tile[at..at + tile[at..].find("\n}").unwrap()];
    let detach = &f[f.find("    // 전문 11").unwrap()..];
    let first = detach.lines().nth(1).unwrap().trim();
    assert_eq!(first, "let revoked = crate::chat_token::revoke(&chat.id, proc);", "끊김의 첫 일은 거두기");
    assert!(detach.find("side.detached = Some(").unwrap() > detach.find("chat_token::revoke(").unwrap());
    let main = lf(include_str!("mod.rs"));
    let at = main.find("fn renew<'a>(").unwrap();
    let renew = &main[at..at + main[at..].find("\n}").unwrap()];
    assert!(renew.contains("|| !quiet(&st)"), "턴 중에는 다시 띄우지 않는다");
    assert_eq!(main.matches("renew(chat, st)").count(), 1, "부르는 곳은 보내기 몸 하나");
    assert!(main[main.find("fn send_text<'a>(").unwrap()..].contains(
        "let st = renew(chat, st)?;\n    let pct = last::compact_at(st.cli);\n    let (st, _) = retune_compact(chat, st, pct)?;\n    let mut st = start_ready(chat, st)?;"
    ));
}

/// 사람 글마다 턴 앞쪽을 내고 `go` 를 기다렸다가(지우고) 나머지를 낸다.
const FAKE_SLOW: &str = r#"#!/bin/sh
while IFS= read -r line; do
  printf '%s\n' "$line" >> "$HOME/got.log"
  case $line in
    *'"subtype":"initialize"'*) cat "$HOME/fx-init.jsonl" ;;
    *'"type":"user"'*)
      cat "$HOME/fx-a.part"
      while [ ! -f "$HOME/go" ]; do sleep 0.1; done
      rm -f "$HOME/go"
      cat "$HOME/fx-b.part"
      printf x >> "$HOME/turns.done" ;;
  esac
done
exit 0
"#;

fn side_of(chat: &str, f: impl FnOnce(&super::remote::Side) -> bool) -> bool {
    let c = super::lock(&super::TABLE).chats.get(chat).cloned().unwrap();
    let st = super::lock(&c.st);
    st.remote.as_ref().is_some_and(f)
}

/// 턴 중 끊김 → 끝내지 않고 떼어 둠(스냅숏 `detached` · 턴 그대로) · 사람 op 거절(`[remote-disconnected]`) → 자동 다시 붙기가 사람의 답을 만나면
/// 멈춤 → 사람의 [다시 연결]: 관문 오류 그대로 → 답한 뒤 붙고 끊긴 동안의 출력으로 턴 끝. 둘째 끊김은 자동으로 붙는다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_tile_survives_link_loss_and_reconnects() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let Some(env) = Env::new() else { return };
    let io = &env.io;
    super::remote::set_backoff_ms_for_test(10);
    io.put_bin("claude", FAKE_SLOW);
    let lines: Vec<&str> = FIX.lines().collect();
    std::fs::write(io.path("fx-a.part"), format!("{}\n", lines[1..5].join("\n"))).unwrap();
    std::fs::write(io.path("fx-b.part"), format!("{}\n", lines[5..12].join("\n"))).unwrap();
    let chat = chat_id(5);
    open(&chat, "claude", Some("devbox")).unwrap();

    handle("chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "alpha-one", "clientId": "c1" }), 0).unwrap();
    wait_for("사람 글", 30, || io.read("got.log").contains("alpha-one"));
    wait_for("턴 시작", 30, || snap(&chat)["status"] == "running");
    let epoch = snap(&chat)["epoch"].clone();
    io.drop_link();
    wait_for("떼어 둠", 30, || snap(&chat)["remote"]["detached"] == true);
    let s = snap(&chat);
    assert_eq!(s["status"], "running", "턴은 그대로");
    assert_eq!(s["remote"]["link"], false);
    let mut keys: Vec<&String> = s["remote"].as_object().unwrap().keys().collect();
    keys.sort();
    assert_eq!(keys, ["detached", "host", "link"], "스냅숏은 호스트 이름 · 연결 · 끊김만");
    let e = handle("chat_tile_send", json!({ "chat": chat, "epoch": epoch, "text": "x", "clientId": "c2" }), 0).unwrap_err();
    assert!(e.message.contains("[remote-disconnected]"), "{}", e.message);
    let e = handle("chat_tile_interrupt", json!({ "chat": chat, "epoch": epoch }), 0).unwrap_err();
    assert!(e.message.contains("[remote-disconnected]"), "{}", e.message);
    let e = rewind_op(&chat, &epoch, super::tests::U1, "conversation", true).unwrap_err();
    assert!(e.message.contains("[remote-disconnected]"), "되감기도: {}", e.message);

    // 자동 시도가 사람의 답을 만나면 멈춘다(도는 턴 수에서도 빠진다)
    super::remote::set_needs_human_for_test(true);
    io.revive();
    wait_for("자동 멈춤", 30, || side_of(&chat, super::remote::Side::parked));
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("끊긴 동안 턴 끝", 30, || io.read("turns.done") == "x");
    assert_eq!(snap(&chat)["status"], "running");

    let e = handle("chat_tile_connect", json!({ "chat": chat }), 0).unwrap_err();
    assert!(e.message.contains("password_required"), "관문 오류 그대로: {}", e.message);
    assert!(side_of(&chat, super::remote::Side::detached));
    super::remote::set_needs_human_for_test(false);
    let s = handle("chat_tile_connect", json!({ "chat": chat, "ssh": { "password": "pw" } }), 0).unwrap();
    assert_eq!((s["remote"]["detached"].clone(), s["remote"]["link"].clone()), (json!(false), json!(true)));
    wait_for("턴 끝", 30, || snap(&chat)["status"] == "ready");
    assert_eq!(io.read("got.log").matches("alpha-one").count(), 1);

    // 둘째 끊김 — 사람의 답이 필요 없으면 자동으로 붙는다
    handle("chat_tile_send", json!({ "chat": chat, "epoch": epoch, "text": "bravo-two", "clientId": "c3" }), 0).unwrap();
    wait_for("턴 시작", 30, || snap(&chat)["status"] == "running");
    io.drop_link();
    wait_for("떼어 둠", 30, || snap(&chat)["remote"]["detached"] == true);
    io.revive();
    wait_for("자동 다시 붙음", 30, || snap(&chat)["remote"]["detached"] == false);
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&chat)["status"] == "ready");
    assert_eq!(io.read("got.log").matches("bravo-two").count(), 1);
    assert_eq!(snap(&chat)["epoch"], epoch, "같은 프로세스");

    let ledger = env.ledger_text().to_ascii_lowercase();
    for bad in ["token", "port", "secret", "password", "pw\""] {
        assert!(!ledger.contains(bad), "장부에 {bad}");
    }
    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));
}

/// MCP 를 싣는 가짜 Claude — 프로세스마다 인자 · `--mcp-config` 파일 글자 · 환경을 남기고, 사람 글마다 `go` 를 기다린다.
const FAKE_MCP: &str = r#"#!/bin/sh
n=$(cat "$HOME/procs" 2>/dev/null || echo 0)
n=$((n + 1))
echo $n > "$HOME/procs"
printf '%s\n' "$@" > "$HOME/argv.$n.log"
prev=
for a in "$@"; do
  if [ "$prev" = --mcp-config ]; then cat "$a" > "$HOME/mcp.$n.log" 2>/dev/null || printf '%s' "$a" > "$HOME/mcp.$n.log"; fi
  prev=$a
done
env > "$HOME/env.$n.log"
while IFS= read -r line; do
  printf '%s\n' "$line" >> "$HOME/got.log"
  case $line in
    *'"subtype":"initialize"'*) cat "$HOME/fx-init.jsonl" ;;
    *'"type":"user"'*)
      cat "$HOME/fx-a.part"
      while [ ! -f "$HOME/go" ]; do sleep 0.1; done
      rm -f "$HOME/go"
      cat "$HOME/fx-b.part" ;;
  esac
done
exit 0
"#;

/// 시험의 `-R` 원격 포트 — 가짜 CLI 는 닿지 않는다(토큰 판정만 본다).
const FAKE_PORT: u16 = 47_123;

fn set_port(port: Option<u16>) {
    if let Some(f) = super::lock(&super::FAKE).as_mut() {
        f.mcp_port = port;
    }
}

fn bearer_of(mcp_json: &str) -> String {
    let v: Value = serde_json::from_str(mcp_json).unwrap_or_else(|e| panic!("{e}: {mcp_json}"));
    let server = v["mcpServers"].as_object().unwrap().values().next().unwrap().clone();
    assert_eq!(server["url"], format!("http://127.0.0.1:{FAKE_PORT}/mcp"), "길은 `-R` 의 원격 포트");
    server["headers"]["Authorization"].as_str().unwrap().strip_prefix("Bearer ").unwrap().to_string()
}

fn authed(token: &str) -> bool {
    matches!(crate::chat_token::authenticate(Some(&format!("Bearer {token}"))), Some(crate::chat_token::Auth::Chat { .. }))
}

fn run_ids(env: &Env, chat: &str) -> Vec<String> {
    std::fs::read_dir(env.io.path(&format!(".config/aynx/chat/{chat}"))).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()
}

/// Claude 토큰 흐름 — 인자에는 원격 실행 폴더의 `mcp.json` 경로만 · 그 파일(0600)에 `-R` 주소와 그 세대 토큰 · `Ready` 뒤 지움 · `env` 도 지움 ·
/// 장부 · 스냅숏에 없음 → 끊기면 곧바로 거둠 → 다시 붙어도 꺼진 채(턴 중 보내기는 다시 띄우지 않는다) → 쉬는 때의 사람 보내기가 그 실행을 끄고
/// 같은 대화를 새 세대 · 새 토큰으로 띄워 그 글을 정확히 한 번 넘긴다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_tile_mcp_token_revoked_on_detach_and_renewed_on_idle_send() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let Some(env) = Env::new() else { return };
    let io = &env.io;
    set_port(Some(FAKE_PORT));
    super::remote::set_backoff_ms_for_test(10);
    io.put_bin("claude", FAKE_MCP);
    let lines: Vec<&str> = FIX.lines().collect();
    std::fs::write(io.path("fx-a.part"), format!("{}\n", lines[1..5].join("\n"))).unwrap();
    std::fs::write(io.path("fx-b.part"), format!("{}\n", lines[5..12].join("\n"))).unwrap();
    let chat = chat_id(6);
    open(&chat, "claude", Some("devbox")).unwrap();

    handle("chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "alpha-one", "clientId": "c1" }), 0).unwrap();
    wait_for("턴 시작", 30, || snap(&chat)["status"] == "running");
    let epoch = snap(&chat)["epoch"].clone();
    let runs = run_ids(&env, &chat);
    assert_eq!(runs.len(), 1);
    let dir = format!(".config/aynx/chat/{chat}/{}", runs[0]);
    let home = io.home().unwrap();
    let argv = io.read("argv.1.log");
    assert!(argv.contains(&format!("--mcp-config\n{home}/{dir}/mcp.json\n")), "{argv}");
    let token = bearer_of(&io.read("mcp.1.log"));
    assert!(token.len() >= 32);
    assert!(authed(&token), "그 세대의 토큰이 통한다");
    wait_for("Ready 뒤 mcp.json 지움", 30, || !io.path(&format!("{dir}/mcp.json")).exists());
    assert!(!io.path(&format!("{dir}/env")).exists(), "env 는 중계가 읽고 지웠다");
    for (what, text) in [("인자", argv), ("장부", env.ledger_text()), ("스냅숏", snap(&chat).to_string()), ("환경", io.read("env.1.log"))] {
        assert!(!text.contains(&token), "{what}에 토큰");
    }

    // 끊김 — 떼어 두는 그 순간 토큰이 없다
    io.drop_link();
    wait_for("떼어 둠", 30, || snap(&chat)["remote"]["detached"] == true);
    assert!(!authed(&token), "끊기면 곧바로 거둔다");
    io.revive();
    wait_for("자동 다시 붙음", 30, || snap(&chat)["remote"]["detached"] == false);
    assert!(side_of(&chat, super::remote::Side::mcp_off), "다시 붙은 실행은 Aynx MCP 없이 돈다");
    assert!(!authed(&token));
    // 턴 중 — 다시 띄우지 않는다(같은 세대 · 원격 실행 그대로)
    let e = handle("chat_tile_send", json!({ "chat": chat, "epoch": epoch, "text": "/compact", "clientId": "c2" }), 0).unwrap_err();
    assert!(e.message.contains("[turn-running]"), "{}", e.message);
    assert_eq!(snap(&chat)["epoch"], epoch);
    assert!(!io.path(&format!("{dir}/exit")).exists(), "턴 중에는 끄지 않는다");
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&chat)["status"] == "ready");
    assert!(side_of(&chat, super::remote::Side::mcp_off));

    // 쉬는 때의 사람 보내기 — 끄고 같은 대화를 새 세대로 띄워 정확히 한 번
    let r = handle("chat_tile_send", json!({ "chat": chat, "epoch": epoch, "text": "charlie-three", "clientId": "c3" }), 0).unwrap();
    assert_eq!(r["delivery"], "turn");
    assert_ne!(json!(r["epoch"]), epoch, "새 세대");
    assert!(matches!(io.read(&format!("{dir}/exit")).trim(), "143" | "137"), "옛 실행은 껐다");
    let argv2 = io.read("argv.2.log");
    assert!(argv2.contains("--resume\n"), "같은 대화를 잇는다: {argv2}");
    let token2 = bearer_of(&io.read("mcp.2.log"));
    assert_ne!(token2, token);
    assert!(authed(&token2), "새 세대의 새 토큰");
    assert!(!side_of(&chat, super::remote::Side::mcp_off));
    wait_for("사람 글", 30, || io.read("got.log").contains("charlie-three"));
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&chat)["status"] == "ready");
    assert_eq!(io.read("got.log").matches("charlie-three").count(), 1, "사람 글은 정확히 한 번");
    assert_eq!(io.read("got.log").matches("alpha-one").count(), 1);
    assert_eq!(io.read("procs").trim(), "2", "다시 띄우기는 한 번");

    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));
    assert!(!authed(&token2), "닫으면 거둔다");
}

/// Codex 토큰 흐름 — 인자에는 `-R` 주소 · 환경 변수 이름만 · 토큰은 `env` 파일(중계가 읽고 지움) → 그 프로세스 환경. 끝나면 거둔다.
/// 원격 포워드가 없는 길은 Aynx MCP 없이(알림 `mcp-remote-forward` · 토큰 없음).
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_tile_codex_token_goes_through_env_file_only() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let Some(env) = Env::new() else { return };
    let io = &env.io;
    set_port(Some(FAKE_PORT));
    let var = crate::tile_env::MCP_TOKEN_ENV;
    io.put_bin(
        "codex",
        &format!("#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$HOME/codex-argv.log\"\nprintf '%s' \"${{{var}-unset}}\" > \"$HOME/codex-tok.log\"\nexit 0\n"),
    );
    let chat = chat_id(7);
    open(&chat, "codex", Some("devbox")).unwrap();
    let _ = handle("chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hi", "clientId": "c1" }), 0);
    wait_for("가짜 codex", 30, || !io.read("codex-tok.log").is_empty());
    let token = io.read("codex-tok.log");
    assert!(token != "unset" && token.len() >= 32, "토큰은 그 프로세스 환경에: {token}");
    let argv = io.read("codex-argv.log");
    assert!(argv.contains(&format!("http://127.0.0.1:{FAKE_PORT}/mcp")) && argv.contains(&format!("bearer_token_env_var='{var}'")), "{argv}");
    assert!(!argv.contains(&token), "인자에 토큰");
    for run in run_ids(&env, &chat) {
        assert!(!io.path(&format!(".config/aynx/chat/{chat}/{run}/env")).exists(), "env 는 중계가 읽고 지웠다");
    }
    assert!(!env.ledger_text().contains(&token) && !snap(&chat).to_string().contains(&token));
    wait_for("끝", 30, || snap(&chat)["status"] == "stopped");
    assert!(!authed(&token), "끝난 세대의 토큰");
    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));

    // 포워드 없는 길 — 토큰 없음
    set_port(None);
    let _ = std::fs::remove_file(io.path("codex-tok.log"));
    let chat = chat_id(8);
    open(&chat, "codex", Some("devbox")).unwrap();
    let _ = handle("chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hi", "clientId": "c1" }), 0);
    wait_for("가짜 codex", 30, || !io.read("codex-tok.log").is_empty());
    assert_eq!(io.read("codex-tok.log"), "unset");
    assert!(!io.read("codex-argv.log").contains("bearer_token_env_var"));
    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));
}

/// 주인이 떠날 때(`close_all` — 서버 끝 · 모든 세션 종료) 쉬는 원격 실행은 끄고 도는 턴은 남긴다(장부 그대로 · 원격 표지) → 시작 화면 줄은 남은 실행만
/// (열림 여부 · 실행 id 없음) → 같은 채팅 id 의 열기가 그 실행에 **다시 붙는다**(스냅숏은 그 턴 · 악수 · 사람 글을 다시 보내지 않음 · 표지를 걷음) →
/// 턴이 끝나도 끄지 않는다 → 다음 보내기는 같은 프로세스에 넘어간 inbox 번호 다음으로 정확히 한 번.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_tile_left_turn_survives_server_restart() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let Some(env) = Env::new() else { return };
    let io = &env.io;
    io.put_bin("claude", FAKE_MCP);
    let lines: Vec<&str> = FIX.lines().collect();
    std::fs::write(io.path("fx-a.part"), format!("{}\n", lines[1..5].join("\n"))).unwrap();
    std::fs::write(io.path("fx-b.part"), format!("{}\n", lines[5..12].join("\n"))).unwrap();
    let (busy, idle) = (chat_id(10), chat_id(11));

    open(&idle, "claude", Some("devbox")).unwrap();
    handle("chat_tile_send", json!({ "chat": idle, "epoch": 0, "text": "idle-one", "clientId": "c1" }), 0).unwrap();
    wait_for("사람 글", 30, || io.read("got.log").contains("idle-one"));
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&idle)["status"] == "ready");
    let cwd = open(&busy, "claude", Some("devbox")).unwrap()["cwd"].as_str().unwrap().to_string();
    handle("chat_tile_send", json!({ "chat": busy, "epoch": 0, "text": "alpha-one", "clientId": "c2" }), 0).unwrap();
    wait_for("사람 글", 30, || io.read("got.log").contains("alpha-one"));
    wait_for("턴 시작", 30, || snap(&busy)["status"] == "running");
    let epoch = snap(&busy)["epoch"].clone();
    let (run_busy, run_idle) = (run_ids(&env, &busy).remove(0), run_ids(&env, &idle).remove(0));

    // 서버가 떠난다 — 표지는 돌아오기 전에 둔다
    assert!(super::close_all() >= 2);
    let exit = |chat: &str, run: &str| io.read(&format!(".config/aynx/chat/{chat}/{run}/exit"));
    assert!(io.path(&format!(".config/aynx/chat/{busy}/{run_busy}/orphan")).exists(), "남긴 실행에 표지");
    wait_for("쉬는 실행은 끔", 30, || !exit(&idle, &run_idle).is_empty());
    assert!(matches!(exit(&idle, &run_idle).trim(), "143" | "137"));
    wait_for("끈 실행은 장부에서 빠짐", 30, || !env.ledger_text().contains(&run_idle));
    assert!(exit(&busy, &run_busy).is_empty(), "도는 턴은 남긴다");
    let ledger: Value = serde_json::from_str(&env.ledger_text()).unwrap();
    let row = ledger["runs"].as_array().unwrap().iter().find(|r| r["runId"] == run_busy.as_str()).cloned().expect("장부 그대로");
    assert_eq!(row["killPending"], false);

    // 시작 화면 줄 — 별칭 대소문자 · 끝 `/` 는 같은 자리 · 다른 호스트 · 폴더는 없음
    let rows = super::remote_runs("DevBox", &format!("{cwd}/"));
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!((rows[0]["chat"].as_str(), rows[0]["cli"].as_str(), rows[0]["open"].as_bool()), (Some(busy.as_str()), Some("claude"), Some(false)));
    let mut keys: Vec<&String> = rows[0].as_object().unwrap().keys().collect();
    keys.sort();
    assert_eq!(keys, ["chat", "cli", "conv", "createdAt", "folder", "open"], "실행 id · 토큰 · 포트 없음");
    assert!(super::remote_runs("other", &cwd).is_empty() && super::remote_runs("devbox", "/elsewhere").is_empty());

    // 다시 뜬 서버 — 같은 채팅 id 로 열면 다시 붙는다
    let s = open(&busy, "claude", Some("devbox")).unwrap();
    assert_eq!(s["status"], "running", "남은 턴에 붙는다");
    assert!(s["liveTurn"].as_array().is_some_and(|t| !t.is_empty()), "열기의 스냅숏이 그 턴의 꼬리를 싣는다(다시 읽기를 따라잡은 뒤)");
    assert_ne!(s["epoch"], epoch, "새 세대");
    assert_eq!(super::remote_runs("devbox", &cwd)[0]["open"], true);
    assert!(!io.path(&format!(".config/aynx/chat/{busy}/{run_busy}/orphan")).exists(), "다시 붙으면 표지를 걷는다");
    assert!(!side_of(&busy, super::remote::Side::observing), "따라잡으면 사람 op 를 받는다");
    let e2 = s["epoch"].clone();
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&busy)["status"] == "ready");
    assert!(exit(&busy, &run_busy).is_empty(), "다시 붙은 실행은 턴이 끝나도 산다");
    let got = io.read("got.log");
    assert_eq!(got.matches("\"subtype\":\"initialize\"").count(), 2, "다시 붙기는 악수를 보내지 않는다");
    assert_eq!(got.matches("alpha-one").count(), 1);

    // 다음 보내기 — 같은 프로세스 · 넘어간 번호 다음으로
    let r = handle("chat_tile_send", json!({ "chat": busy, "epoch": e2, "text": "delta-four", "clientId": "c4" }), 0).unwrap();
    assert_eq!(r["delivery"], "turn");
    assert_eq!(snap(&busy)["epoch"], e2, "같은 세대");
    wait_for("사람 글", 30, || io.read("got.log").contains("delta-four"));
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&busy)["status"] == "ready");
    assert_eq!(io.read("got.log").matches("delta-four").count(), 1, "사람 글은 정확히 한 번");
    assert_eq!(io.read("got.log").matches("alpha-one").count(), 1, "앞 주인의 글을 덮지 않는다");
    assert_eq!(io.read("procs").trim(), "2", "같은 대화에 CLI 를 더 띄우지 않았다");
    assert_eq!(handle("chat_tile_close", json!({ "chat": busy }), 0).unwrap(), json!(true));
    wait_for("쉬는 실행은 닫기가 끈다", 30, || !exit(&busy, &run_busy).is_empty());
}

/// 타일 하나 닫기 — 쉬는 실행은 끄고 도는 턴은 남긴다(토큰은 먼저 거둠 · 원격 표지) → 같은 채팅 id 로 다시 열면 붙고 그 실행의 Aynx MCP 는 꺼진 채 →
/// 턴이 끝난 뒤의 사람 보내기가 같은 대화를 새 세대 · 새 토큰으로 띄워 그 글을 정확히 한 번.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_tile_close_leaves_the_running_turn_and_renews_mcp_on_return() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let Some(env) = Env::new() else { return };
    let io = &env.io;
    set_port(Some(FAKE_PORT));
    io.put_bin("claude", FAKE_MCP);
    let lines: Vec<&str> = FIX.lines().collect();
    std::fs::write(io.path("fx-a.part"), format!("{}\n", lines[1..5].join("\n"))).unwrap();
    std::fs::write(io.path("fx-b.part"), format!("{}\n", lines[5..12].join("\n"))).unwrap();
    let (busy, idle) = (chat_id(14), chat_id(15));

    open(&idle, "claude", Some("devbox")).unwrap();
    handle("chat_tile_send", json!({ "chat": idle, "epoch": 0, "text": "idle-one", "clientId": "c1" }), 0).unwrap();
    wait_for("사람 글", 30, || io.read("got.log").contains("idle-one"));
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&idle)["status"] == "ready");
    open(&busy, "claude", Some("devbox")).unwrap();
    handle("chat_tile_send", json!({ "chat": busy, "epoch": 0, "text": "alpha-one", "clientId": "c2" }), 0).unwrap();
    wait_for("턴 시작", 30, || snap(&busy)["status"] == "running");
    let token = bearer_of(&io.read("mcp.2.log"));
    assert!(authed(&token));
    let (run_busy, run_idle) = (run_ids(&env, &busy).remove(0), run_ids(&env, &idle).remove(0));
    let exit = |chat: &str, run: &str| io.read(&format!(".config/aynx/chat/{chat}/{run}/exit"));
    let orphan = |chat: &str, run: &str| io.path(&format!(".config/aynx/chat/{chat}/{run}/orphan")).exists();

    assert_eq!(handle("chat_tile_close", json!({ "chat": idle }), 0).unwrap(), json!(true));
    wait_for("쉬는 실행은 끈다", 30, || matches!(exit(&idle, &run_idle).trim(), "143" | "137"));
    assert_eq!(handle("chat_tile_close", json!({ "chat": busy }), 0).unwrap(), json!(true));
    assert!(!authed(&token), "남겨도 토큰은 먼저 거둔다");
    wait_for("원격 표지", 30, || orphan(&busy, &run_busy));
    assert!(exit(&busy, &run_busy).is_empty(), "도는 턴은 남긴다");
    assert!(env.ledger_text().contains(&run_busy) && !env.ledger_text().contains(&run_idle));

    let s = open(&busy, "claude", Some("devbox")).unwrap();
    assert_eq!(s["status"], "running");
    assert!(!orphan(&busy, &run_busy));
    assert!(side_of(&busy, super::remote::Side::mcp_off), "다시 붙은 실행은 Aynx MCP 없이 돈다");
    let e2 = s["epoch"].clone();
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&busy)["status"] == "ready");
    let r = handle("chat_tile_send", json!({ "chat": busy, "epoch": e2, "text": "charlie-three", "clientId": "c3" }), 0).unwrap();
    assert_ne!(json!(r["epoch"]), e2, "쉬는 때의 보내기가 새 세대로 띄운다");
    assert!(matches!(exit(&busy, &run_busy).trim(), "143" | "137"));
    assert!(io.read("argv.3.log").contains("--resume\n"), "같은 대화를 잇는다");
    let token3 = bearer_of(&io.read("mcp.3.log"));
    assert!(authed(&token3) && token3 != token);
    wait_for("사람 글", 30, || io.read("got.log").contains("charlie-three"));
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&busy)["status"] == "ready");
    assert_eq!(io.read("got.log").matches("charlie-three").count(), 1);
    assert_eq!(io.read("got.log").matches("alpha-one").count(), 1);
    assert_eq!(handle("chat_tile_close", json!({ "chat": busy }), 0).unwrap(), json!(true));
}

/// 아무도 돌아오지 않은 채 남긴 턴이 끝나면 중계가 CLI 를 끈다(`out` 은 남음) → 나중에 같은 채팅 id 로 열면 끝까지 다시 읽고 조용히 끝내며 장부를 정리 →
/// 다음 보내기는 같은 대화를 resume 으로 새로 띄운다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_tile_left_turn_ends_unattended_and_resumes_on_return() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let Some(env) = Env::new() else { return };
    let io = &env.io;
    io.put_bin("claude", FAKE_MCP);
    let lines: Vec<&str> = FIX.lines().collect();
    std::fs::write(io.path("fx-a.part"), format!("{}\n", lines[1..5].join("\n"))).unwrap();
    std::fs::write(io.path("fx-b.part"), format!("{}\n", lines[5..12].join("\n"))).unwrap();
    let chat = chat_id(16);
    open(&chat, "claude", Some("devbox")).unwrap();
    handle("chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "alpha-one", "clientId": "c1" }), 0).unwrap();
    wait_for("턴 시작", 30, || snap(&chat)["status"] == "running");
    let run = run_ids(&env, &chat).remove(0);
    let dir = format!(".config/aynx/chat/{chat}/{run}");
    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));
    wait_for("원격 표지", 30, || io.path(&format!("{dir}/orphan")).exists());

    std::fs::write(io.path("go"), "").unwrap();
    wait_for("주인 없는 턴의 끝에서 끔", 30, || !io.read(&format!("{dir}/exit")).is_empty());
    assert!(io.path(&format!("{dir}/stopped")).exists());
    assert!(io.read(&format!("{dir}/out")).contains("\"type\":\"result\""), "결과는 남는다");
    assert!(env.ledger_text().contains(&run), "돌아올 때까지 장부에 남는다");

    let s = open(&chat, "claude", Some("devbox")).unwrap();
    wait_for("다시 읽고 끝냄", 30, || snap(&chat)["status"] == "stopped");
    assert!(s["epoch"].as_u64().is_some());
    wait_for("장부 정리", 30, || !env.ledger_text().contains(&run));
    let e2 = snap(&chat)["epoch"].clone();
    let r = handle("chat_tile_send", json!({ "chat": chat, "epoch": e2, "text": "bravo-two", "clientId": "c2" }), 0).unwrap();
    assert_eq!(r["delivery"], "turn");
    assert!(io.read("argv.2.log").contains("--resume\n"), "같은 대화를 잇는다: {}", io.read("argv.2.log"));
    wait_for("사람 글", 30, || io.read("got.log").contains("bravo-two"));
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&chat)["status"] == "ready");
    assert_eq!(io.read("got.log").matches("bravo-two").count(), 1);
    assert_eq!(io.read("got.log").matches("alpha-one").count(), 1);
    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));
}

/// 권한을 묻는 가짜 Claude — 사람 글에 턴 앞쪽과 요청 `p1`, `p1` 의 답에 요청 `p2`(그 도구는 아직 돈다 — 결과 줄 없음), `p2` 의 답 뒤 `go` 를 기다려 턴 끝.
const FAKE_PERM: &str = r#"#!/bin/sh
while IFS= read -r line; do
  printf '%s\n' "$line" >> "$HOME/got.log"
  case $line in
    *'"subtype":"initialize"'*) cat "$HOME/fx-init.jsonl" ;;
    *'"type":"user"'*) cat "$HOME/fx-a.part" "$HOME/fx-ask1.jsonl" ;;
    *'"request_id":"p1"'*) cat "$HOME/fx-ask2.jsonl" ;;
    *'"request_id":"p2"'*)
      while [ ! -f "$HOME/go" ]; do sleep 0.1; done
      rm -f "$HOME/go"
      cat "$HOME/fx-b.part" ;;
  esac
done
exit 0
"#;

fn ask_line(id: &str) -> String {
    json!({ "type": "control_request", "request_id": id,
        "request": { "subtype": "can_use_tool", "tool_name": "WebFetch", "input": { "url": format!("https://example.com/{id}") }, "tool_use_id": format!("toolu_{id}") } })
    .to_string()
}

fn pending_ids(chat: &str) -> Vec<String> {
    snap(chat)["pending"].as_array().unwrap().iter().map(|p| p["requestId"].as_str().unwrap().to_string()).collect()
}

/// 권한 답을 기다리는 턴도 닫기가 남긴다 → 다시 열면 비운 사이의 요청(`p2`)에만 답할 수 있고 떠나기 전에 답한 요청(`p1` — 도구가 아직 돌아 결과 줄이 없다)은
/// 다시 묻지 않는다 → 돌아와서 한 답은 CLI 에 정확히 한 번 · 넘어간 번호 다음으로.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_tile_permission_wait_survives_close_and_is_answered_on_return() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let Some(env) = Env::new() else { return };
    let io = &env.io;
    io.put_bin("claude", FAKE_PERM);
    let lines: Vec<&str> = FIX.lines().collect();
    std::fs::write(io.path("fx-a.part"), format!("{}\n", lines[1..5].join("\n"))).unwrap();
    std::fs::write(io.path("fx-b.part"), format!("{}\n", lines[5..12].join("\n"))).unwrap();
    std::fs::write(io.path("fx-ask1.jsonl"), format!("{}\n", ask_line("p1"))).unwrap();
    std::fs::write(io.path("fx-ask2.jsonl"), format!("{}\n", ask_line("p2"))).unwrap();
    let chat = chat_id(17);
    open(&chat, "claude", Some("devbox")).unwrap();
    handle("chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "fetch it", "clientId": "c1" }), 0).unwrap();
    wait_for("p1", 30, || pending_ids(&chat) == ["p1"]);
    let e1 = snap(&chat)["epoch"].clone();
    let decide = |id: &str, ep: &Value| handle("chat_tile_decide", json!({ "chat": chat, "epoch": ep, "requestId": id, "decision": "allow" }), 0);
    assert_eq!(decide("p1", &e1).unwrap(), json!(true));
    wait_for("p2", 30, || pending_ids(&chat) == ["p2"]);
    let run = run_ids(&env, &chat).remove(0);
    let dir = format!(".config/aynx/chat/{chat}/{run}");

    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));
    wait_for("원격 표지", 30, || io.path(&format!("{dir}/orphan")).exists());
    assert!(io.read(&format!("{dir}/exit")).is_empty(), "답을 기다리는 턴도 남긴다");
    let ledger = env.ledger_text();
    assert!(ledger.contains("\"answered\"") && ledger.contains("\"p1\"") && ledger.contains("\"allow\": true"), "답한 요청과 답은 장부에: {ledger}");

    let s = open(&chat, "claude", Some("devbox")).unwrap();
    assert_eq!(s["status"], "running");
    assert_eq!(pending_ids(&chat), ["p2"], "떠나기 전에 답한 p1 은 다시 묻지 않는다");
    let turn = s["liveTurn"].to_string();
    assert!(turn.contains(r#""requestId":"p1""#) && turn.contains(r#""by":"human""#) && turn.contains(r#""decision":"allow""#), "p1 은 허용함으로: {turn}");
    let e2 = s["epoch"].clone();
    assert!(decide("p1", &e2).unwrap_err().message.contains("[unknown-request]"));
    assert_eq!(decide("p2", &e2).unwrap(), json!(true));
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&chat)["status"] == "ready");
    let got = io.read("got.log");
    let answers = |id: &str| got.lines().filter(|l| l.contains("control_response") && l.contains(&format!("\"request_id\":\"{id}\""))).count();
    assert_eq!((answers("p1"), answers("p2")), (1, 1), "답은 한 번씩: {got}");
    assert_eq!(got.matches("fetch it").count(), 1);
    assert!(pending_ids(&chat).is_empty());
    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));
}

/// 같은 대화를 다른 채팅 id 로 이어 연다 — 남은 실행을 그 채팅 id 가 이어받아(장부 `chat` 이 바뀌고 폴더는 처음 채팅 id 그대로) 다시 붙는다 · CLI 를 더 띄우지 않는다.
/// 이어 여는 열기(`resume`)의 원격 대화 찾기는 SSH 세션이 있어야 해 여기서는 이어받기를 부르고 같은 채팅 id 의 열기로 붙는다 — op 몸의 배선은 소스로 본다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_tile_same_conversation_from_another_chat_takes_over_the_left_run() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let Some(env) = Env::new() else { return };
    let io = &env.io;
    io.put_bin("claude", FAKE_MCP);
    let lines: Vec<&str> = FIX.lines().collect();
    std::fs::write(io.path("fx-a.part"), format!("{}\n", lines[1..5].join("\n"))).unwrap();
    std::fs::write(io.path("fx-b.part"), format!("{}\n", lines[5..12].join("\n"))).unwrap();
    let conv = "11111111-2222-4333-8444-000000000001";
    let (a, b) = (chat_id(18), chat_id(19));
    let cwd = open(&a, "claude", Some("devbox")).unwrap()["cwd"].as_str().unwrap().to_string();
    handle("chat_tile_send", json!({ "chat": a, "epoch": 0, "text": "alpha-one", "clientId": "c1" }), 0).unwrap();
    wait_for("턴 시작", 30, || snap(&a)["status"] == "running");
    wait_for("장부의 대화", 30, || env.ledger_text().contains(conv));
    let run = run_ids(&env, &a).remove(0);
    assert_eq!(handle("chat_tile_close", json!({ "chat": a }), 0).unwrap(), json!(true));
    wait_for("원격 표지", 30, || io.path(&format!(".config/aynx/chat/{a}/{run}/orphan")).exists());

    // 터미널로 이어 열기의 막음 — 남은 실행이 있는 대화만(호스트 · CLI · 대화가 같다)
    assert!(super::remote_conv_left("DEVBOX", "claude", &conv.to_ascii_uppercase()), "남은 실행이 있는 대화");
    assert_eq!(super::remote_left_convs("devbox"), [("claude".to_string(), conv.to_string())], "지난 대화 목록의 \"원격에서 실행 중\"");
    assert!(super::remote_left_convs("other").is_empty());
    assert!(!super::remote_conv_left("devbox", "codex", conv) && !super::remote_conv_left("other", "claude", conv) && !super::remote_conv_left("devbox", "claude", "nope"));
    let t = super::remote::Target { alias: "DevBox".into(), adhoc: None };
    assert!(super::remote::take_over(&b, &t, Cli::Claude, "nope").is_none(), "다른 대화는 이어받지 않는다");
    assert!(super::remote::take_over(&b, &t, Cli::Codex, conv).is_none(), "다른 CLI 는 이어받지 않는다");
    let row = super::remote::take_over(&b, &t, Cli::Claude, &conv.to_ascii_uppercase()).expect("이어받기");
    assert_eq!((row.chat.as_str(), row.run_chat.as_deref()), (b.as_str(), Some(a.as_str())));
    let rows = super::remote_runs("devbox", &cwd);
    assert_eq!((rows.len(), rows[0]["chat"].as_str()), (1, Some(b.as_str())), "시작 화면 줄도 새 채팅 id");

    let s = open(&b, "claude", Some("devbox")).unwrap();
    assert_eq!(s["status"], "running", "남은 실행에 붙는다");
    assert!(!io.path(&format!(".config/aynx/chat/{a}/{run}/orphan")).exists());
    assert_eq!(run_ids(&env, &b).len(), 0, "새 실행 폴더가 없다");
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&b)["status"] == "ready");
    let e = snap(&b)["epoch"].clone();
    handle("chat_tile_send", json!({ "chat": b, "epoch": e, "text": "bravo-two", "clientId": "c2" }), 0).unwrap();
    wait_for("사람 글", 30, || io.read("got.log").contains("bravo-two"));
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || snap(&b)["status"] == "ready");
    assert_eq!(io.read("procs").trim(), "1", "같은 대화에 CLI 는 하나");
    assert_eq!(io.read("got.log").matches("bravo-two").count(), 1);
    assert_eq!(handle("chat_tile_close", json!({ "chat": b }), 0).unwrap(), json!(true));
    wait_for("닫기가 그 실행을 끈다", 30, || !io.read(&format!(".config/aynx/chat/{a}/{run}/exit")).is_empty());
    assert!(!env.ledger_text().contains(&run));
    assert!(!super::remote_conv_left("devbox", "claude", conv), "끝난 실행은 터미널 이어 열기를 막지 않는다");
    assert!(super::remote_left_convs("devbox").is_empty());
}

/// 다시 붙은 어댑터의 요청 id 는 세대 칸으로 띄운다 — 앞 주인(처음 · 앞 세대)의 id 와 겹치지 않는다. 장부의 답한 요청 줄은 앱이 보낸 답만 고른다.
#[test]
fn remote_chat_rejoin_ids_and_answered_lines() {
    use crate::side_chat::{claude, codex, rejoin_seq, Adapter};
    assert_eq!(rejoin_seq(5, 0), 1 << 32);
    assert_eq!(rejoin_seq(5, 2), 3 << 32);
    assert!(rejoin_seq(0, u32::MAX) < 1 << 53, "JSON 정수 안");
    assert_eq!(rejoin_seq((3 << 32) + 9, 2), (3 << 32) + 9, "줄지 않는다");
    let o = codex::TileOpts {
        exe: "codex",
        mode: crate::side_chat::event::Mode::Fresh,
        cwd: "/w",
        model: "",
        first_model: None,
        first_effort: None,
        effort: None,
        client_version: "0",
        mcp: None,
        external: &[],
        perm_mode: None,
        fork_through: None,
        auto_compact_tokens: None,
    };
    let id_of = |line: &str| serde_json::from_str::<Value>(line).unwrap()["id"].as_u64().unwrap();
    let mut first = codex::Codex::tile(&o);
    let mut again = codex::Codex::tile(&o);
    let a = id_of(&first.handshake()[0]);
    let _ = again.handshake();
    again.rejoined(1);
    let b = id_of(&again.handshake()[0]);
    assert_eq!((a, b), (1, (2 << 32) + 1), "다시 붙은 세대의 칸");
    // 답한 요청 — 앱이 보낸 답만(Claude 의 제어 답 · Codex 의 서버 요청 답)
    let allow = r#"{"type":"control_response","response":{"subtype":"success","request_id":"p1","response":{"behavior":"allow","updatedInput":{}}}}"#;
    assert_eq!(claude::answered_request(allow), Some(("p1".into(), Decision::Allow)));
    let deny = r#"{"type":"control_response","response":{"subtype":"success","request_id":"p2","response":{"behavior":"deny","message":"no"}}}"#;
    assert_eq!(claude::answered_request(deny), Some(("p2".into(), Decision::Deny)));
    let init = r#"{"type":"control_request","request_id":"r1","request":{"subtype":"initialize"}}"#;
    assert_eq!(claude::answered_request(init), None);
    let other = r#"{"type":"control_response","response":{"subtype":"success","request_id":"r2","response":{}}}"#;
    assert_eq!(claude::answered_request(other), None, "권한 답이 아닌 제어 답");
    let x = |l: &str| codex::answered_request(l);
    assert_eq!(x(r#"{"jsonrpc":"2.0","id":7,"result":{"decision":"accept"}}"#), Some(("7".into(), Decision::Allow)));
    assert_eq!(x(r#"{"jsonrpc":"2.0","id":8,"result":{"decision":"acceptForSession"}}"#), Some(("8".into(), Decision::Allow)));
    assert_eq!(x(r#"{"jsonrpc":"2.0","id":9,"result":{"action":"accept","content":null}}"#), Some(("9".into(), Decision::Allow)));
    assert_eq!(x(r#"{"jsonrpc":"2.0","id":10,"result":{"decision":"decline"}}"#), Some(("10".into(), Decision::Deny)));
    assert_eq!(x(r#"{"jsonrpc":"2.0","id":11,"result":{"action":"cancel"}}"#), Some(("11".into(), Decision::Deny)));
    assert_eq!(x(r#"{"jsonrpc":"2.0","id":"a","result":{}}"#).map(|a| a.0), Some("\"a\"".into()), "대기 장부와 같은 꼴");
    assert_eq!(codex::answered_request(r#"{"jsonrpc":"2.0","id":3,"method":"turn/start","params":{}}"#), None);
}

/// 시작 화면 줄의 순수 고르기 — 남은 kill · 임시 대상 · 다른 별칭 · 다른 폴더는 빼고 최신순.
#[test]
fn remote_chat_runs_view_filters_and_orders() {
    let row = |chat: &str, alias: &str, cwd: &str, at: u64| super::remote::Row {
        chat: chat.into(),
        alias: alias.into(),
        adhoc: None,
        run_id: "r".into(),
        cli: "codex".into(),
        conv: None,
        cwd: cwd.into(),
        created_at: at,
        kill_pending: false,
        rejoins: 0,
        answered: Vec::new(),
        mcp: false,
        run_chat: None,
    };
    let mut rows = vec![row("a", "devbox", "/srv/api", 1), row("b", "DEVBOX ", "/srv/api/", 3), row("c", "devbox", "/srv/web", 4), row("d", "other", "/srv/api", 5)];
    let mut pending = row("e", "devbox", "/srv/api", 6);
    pending.kill_pending = true;
    rows.push(pending);
    let mut adhoc = row("f", "devbox", "/srv/api", 7);
    adhoc.adhoc = serde_json::from_value(json!({ "host": "devbox", "user": "me" })).ok();
    assert!(adhoc.adhoc.is_some());
    rows.push(adhoc);
    let v = super::remote::runs_view(&rows, "devbox", "/srv/api", |c| c == "a");
    let got: Vec<(&str, bool)> = v.iter().map(|r| (r["chat"].as_str().unwrap(), r["open"].as_bool().unwrap())).collect();
    assert_eq!(got, [("b", false), ("a", true)]);
    assert!(v.iter().all(|r| r.get("runId").is_none()));
}

/// 다시 붙기는 SSH 를 새로 열지 않는다 — 열기(op 스레드 · 런타임 문맥)가 이미 빌린 길만 쓴다. 가짜 IO 시험은 SSH 를 열지 않아 런타임 밖 스레드의
/// 열기를 못 잡는다(S4 의 자동 다시 붙기가 실제 호스트에서만 조용히 실패했다). 다시 붙은 뒤 끊기면 S4 의 다시 붙기(`h.enter()`)가 그대로 맡는다.
/// 남기는 판정은 닫기 길 셋(타일 닫기 · TTL · 모두 닫기)이 같고, 원격 표지 스레드도 새 길을 열지 않는다.
#[test]
fn remote_chat_readopt_uses_the_open_link_only() {
    let lf = |s: &str| s.replace("\r\n", "\n");
    let body = |s: &str, sig: &str| -> String {
        let at = s.find(sig).unwrap_or_else(|| panic!("{sig} 없음"));
        let rest = &s[at..];
        rest[..rest.find("\n}").unwrap()].to_string()
    };
    let tile = lf(include_str!("remote.rs"));
    let main = lf(include_str!("mod.rs"));
    let re = body(&tile, "pub(super) fn readopt(");
    for bad in ["open_link(", "open_side(", "connect(", "thread::spawn"] {
        assert!(!re.contains(bad), "readopt: {bad}");
    }
    assert!(re.contains(".filter(|l| l.alive())"));
    let marks = body(&tile, "impl Leaving {");
    for bad in ["open_link(", "open_side(", "connect("] {
        assert!(!marks.contains(bad), "표지: {bad}");
    }
    let open = body(&main, "fn op_open(");
    let at = |s: &str| open.find(s).unwrap_or_else(|| panic!("op_open: {s}"));
    assert!(at("remote::open_link(") < at("remote::take_over(") && at("remote::take_over(") < at("remote::readopt("), "길을 빌린 같은 열기 안에서");
    // 남기는 것은 턴이 돌거나 답을 기다리는 실행 — 닫기 길 셋이 같은 판정 · 그 밖에는 지금처럼 끈다
    assert!(body(&tile, "pub(super) fn keeps(").contains("st.core.status() == Status::Running || st.core.has_pending()"));
    assert!(body(&tile, "pub(super) fn leave(").contains("|| !keeps(st)"));
    assert!(body(&main, "fn leave_or_kill(").contains("if left.is_none() {\n        st.core.kill(\"closed\");"));
    assert!(body(&main, "fn close(id: &str)").contains("leave_or_kill(&chat, &mut st)"));
    assert!(body(&main, "pub(crate) fn close_all(").contains("marks.extend(leave_or_kill(c, &mut st));"));
    assert!(body(&main, "fn expire(now: Instant)").contains("leave_or_kill(c, &mut st)"));
    assert_eq!(main.matches("st.core.kill(\"closed\")").count(), 2, "닫기의 kill 은 leave_or_kill · 다른 CLI 로 다시 세우기뿐");
}
/// 되감기 답을 하는 가짜 Claude — 대화 되감기 답을 낸 **뒤** 잠깐 있다가 기록에 표지 줄(`fx-mark.jsonl`)을 덧붙인다(진짜 CLI 처럼).
const FAKE_REWIND: &str = r#"#!/bin/sh
while IFS= read -r line; do
  printf '%s\n' "$line" >> "$HOME/got.log"
  rid=$(printf '%s' "$line" | sed -n 's/.*"request_id":"\([^"]*\)".*/\1/p')
  case $line in
    *'"subtype":"initialize"'*) cat "$HOME/fx-init.jsonl" ;;
    *'"subtype":"rewind_files"'*'"dry_run":true'*)
      printf '{"type":"control_response","response":{"subtype":"success","request_id":"%s","response":{"canRewind":true,"filesChanged":["a.txt"],"insertions":1,"deletions":1}}}\n' "$rid" ;;
    *'"subtype":"rewind_files"'*)
      printf '{"type":"control_response","response":{"subtype":"success","request_id":"%s","response":{"canRewind":true,"skippedLinks":0}}}\n' "$rid" ;;
    *'"subtype":"rewind_conversation"'*)
      printf '{"type":"control_response","response":{"subtype":"success","request_id":"%s","response":{"rewound":true,"prefillText":"x","precedingAssistantUuid":null}}}\n' "$rid"
      sleep 1
      for f in "$HOME"/.claude/projects/proj-dir/*.jsonl; do cat "$HOME/fx-mark.jsonl" >> "$f"; done ;;
    *'"type":"user"'*) cat "$HOME/fx-turn.jsonl" ;;
  esac
done
exit 0
"#;

fn rewind_op(chat: &str, epoch: &Value, anchor: &str, scope: &str, dry: bool) -> Result<Value, super::super::ipc::WireError> {
    handle("chat_tile_rewind", json!({ "chat": chat, "epoch": epoch, "anchor": anchor, "scope": scope, "dryRun": dry }), 0)
}

/// 한 턴이 끝났다 — 이어 갈 대화가 섰고 쉰다(띄운 직후의 `ready` 와 가른다).
fn turn_done(chat: &str) -> bool {
    super::find(chat).is_ok_and(|c| {
        let st = super::lock(&c.st);
        st.conversation.is_some() && st.core.status() == super::super::chat_proc::Status::Ready
    })
}

fn user_texts(page: &Value) -> Vec<String> {
    page["items"].as_array().unwrap().iter().filter(|i| i["role"] == "user").map(|i| i["text"].as_str().unwrap_or("").to_string()).collect()
}

/// 원격 Claude 되감기(S8) — 기준점 · 마지막 사람 말은 **원격 기록**에서(이 PC 에는 그 파일이 없다) · 파일 되감기는 원격 CLI 에 제어 줄만 ·
/// 대화 되감기의 `done`(그리고 `rewindGen`)은 원격 기록에 표지가 적힌 **뒤** · 다시 읽은 원격 기록은 버린 갈래를 뺀다(겹침 없음) ·
/// 되감은 뒤 덧붙은 턴도 보인다(빠짐 없음).
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_tile_claude_rewind_reads_the_remote_record() {
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let Some(env) = Env::new() else { return };
    let io = &env.io;
    io.put_bin("claude", FAKE_REWIND);
    let chat = chat_id(12);
    open(&chat, "claude", Some("devbox")).unwrap();
    handle("chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hello remote", "clientId": "c1" }), 0).unwrap();
    wait_for("턴 끝", 30, || turn_done(&chat));
    let s = snap(&chat);
    let (epoch, conv) = (s["epoch"].clone(), s["conversationId"].as_str().unwrap().to_string());
    let (u1, u2) = (super::tests::U1, super::tests::U2);
    let projects = io.path(".claude/projects");
    super::tests::claude_record(&projects, &conv, std::path::Path::new("/srv/work"), &[(u1, "hello"), (u2, "second")]);
    let record = projects.join("proj-dir").join(format!("{conv}.jsonl"));
    std::fs::write(io.path("fx-mark.jsonl"), json!({ "type": "last-prompt", "leafUuid": null, "rewound": true, "cutUuid": u2 }).to_string() + "\n").unwrap();
    let page = || handle("chat_tile_transcript_remote", json!({ "chat": chat, "before": null, "limit": 40 }), 0).unwrap();
    assert_eq!(user_texts(&page()), ["hello", "second"], "되감기 전 — 창 읽기");

    // 원격 기록에 없는 기준점은 거절
    let e = rewind_op(&chat, &epoch, "deadbeef-0000-4000-8000-000000000000", "conversation", true).unwrap_err();
    assert!(e.message.contains("[bad-anchor]"), "{}", e.message);

    // 파일 되감기 — 원격 CLI 에 제어 줄만(앱은 파일에 닿지 않는다) · 기록 다시 읽기 없음
    rewind_op(&chat, &epoch, u2, "files", true).unwrap();
    wait_for("파일 미리 보기 답", 30, || super::find(&chat).is_ok_and(|c| super::lock(&c.st).rewind_ok.is_some()));
    rewind_op(&chat, &epoch, u2, "files", false).unwrap();
    wait_for("파일 되감기 답", 30, || super::find(&chat).is_ok_and(|c| super::lock(&c.st).rewinding.is_none()));
    assert_eq!(snap(&chat)["rewindGen"], 0);
    let got = io.read("got.log");
    assert!(got.contains("\"rewind_files\"") && got.contains("\"dry_run\":true"), "{got}");

    // 대화 되감기 — done 은 원격 기록의 표지 뒤
    rewind_op(&chat, &epoch, u2, "conversation", true).unwrap();
    rewind_op(&chat, &epoch, u2, "conversation", false).unwrap();
    let t0 = Instant::now();
    wait_for("rewindGen", 30, || snap(&chat)["rewindGen"] == 1);
    assert!(std::fs::read_to_string(&record).unwrap().contains("\"rewound\":true"), "done 이 닿을 때 원격 기록은 이미 잘려 있다");
    assert!(t0.elapsed() < Duration::from_secs(5), "표지를 보고 곧바로: {:?}", t0.elapsed());
    let got = io.read("got.log");
    let sent: Vec<Value> = got.lines().filter_map(|l| serde_json::from_str(l).ok()).filter(|v: &Value| v["request"]["subtype"] == "rewind_conversation").collect();
    assert_eq!(sent.len(), 1, "{got}");
    assert_eq!((sent[0]["request"]["target_message_uuid"].as_str(), sent[0]["request"]["last_seen_user_message_uuid"].as_str()), (Some(u2), Some(u2)));
    assert_eq!(user_texts(&page()), ["hello"], "버린 갈래는 빠진다");

    // 되감은 뒤 덧붙은 턴 — 버린 갈래는 빠진 채 새 턴은 보인다
    let reply = format!("{:08x}-0000-4000-8000-000000000000", 0xabcdu32);
    let third = json!({ "type": "user", "uuid": "11111111-0000-4000-8000-000000000003", "parentUuid": reply, "cwd": "/srv/work", "sessionId": conv,
        "entrypoint": "sdk-cli", "timestamp": "2026-11-28T01:00:05.000Z", "message": { "role": "user", "content": "third" } });
    let mut f = std::fs::OpenOptions::new().append(true).open(&record).unwrap();
    std::io::Write::write_all(&mut f, (third.to_string() + "\n").as_bytes()).unwrap();
    drop(f);
    assert_eq!(user_texts(&page()), ["hello", "third"]);
    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));
}

/// 원격 Codex 되감기(S8) — 되감은 대화의 원격 기록은 조각(`…<id>_<조각 id>.jsonl`)을 앞 파일의 앞부분과 이어 읽는다(로컬과 같은 사슬 ·
/// 빠진 턴 · 버린 턴 없음 · 거꾸로 나눠 읽어도 같다). 조각이 없으면 그 파일 하나.
#[test]
fn remote_chat_record_stitches_codex_revert_segments() {
    let Some(io) = ShIo::new("record") else { return };
    const XB: &str = "01a30000-0000-7000-8000-00000000000b";
    let base = include_str!("../../agent_transcript/fixtures/codex-revert-base.jsonl").replace("\r\n", "\n");
    let day = io.path(".codex/sessions/2026/11/28");
    std::fs::create_dir_all(&day).unwrap();
    std::fs::write(day.join(format!("rollout-2026-11-28T01-00-00-{XB}.jsonl")), &base).unwrap();
    let texts = |before: Option<u64>, limit: usize| -> (Vec<String>, Option<u64>, Option<String>) {
        let p = super::record::page(&*io, Cli::Codex, XB, before, Some(limit)).unwrap().expect("기록");
        let anchor = p.items.iter().rfind(|i| i.role == "user").and_then(|i| i.anchor.clone());
        (user_texts(&serde_json::to_value(&p).unwrap()), p.cursor, anchor)
    };
    assert_eq!(texts(None, 200).0, ["one", "two", "three", "four", "five"], "되감기 전 — 그 파일 하나");

    let at = base.find("\"text\":\"three-done\"").unwrap();
    let cut = (at + base[at..].find('\n').unwrap() + 1) as u64;
    let t6 = "01a30000-0006-7000-8000-000000000006";
    let seg_body = include_str!("../../agent_transcript/fixtures/codex-revert-seg.jsonl").replace("\r\n", "\n").replace("\"NEW", "\"six");
    let mut ls: Vec<Value> = seg_body.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    ls[0]["payload"]["history_base"]["thread_id"] = json!(XB);
    ls[0]["payload"]["history_base"]["end_byte_offset"] = json!(cut);
    let seg: String = ls.iter().map(|v| v.to_string() + "\n").collect();
    std::fs::write(day.join(format!("rollout-2026-11-28T01-01-00-{XB}_01a30000-00a1-7000-8000-0000000000a1.jsonl")), seg).unwrap();
    let (users, _, anchor) = texts(None, 200);
    assert_eq!(users, ["one", "two", "three", "six"], "앞 세 턴 + 새 턴");
    assert_eq!(anchor.as_deref(), Some(t6));
    let mut got: Vec<String> = Vec::new();
    let mut before = None;
    loop {
        let (mut t, cursor, _) = texts(before, 2);
        t.append(&mut got);
        got = t;
        match cursor {
            Some(c) => before = Some(c),
            None => break,
        }
    }
    assert_eq!(got, ["one", "two", "three", "six"], "쪽을 나눠 거꾸로 읽어도 같다");
    assert!(super::record::page(&*io, Cli::Codex, "01a30000-0000-7000-8000-0000000000ff", None, None).unwrap().is_none(), "없는 대화");

    // 분기한 대화 — 파일 하나뿐이어도 첫 줄 `history_base` 가 부모(다른 대화)를 가리키면 같은 찾기로 부모를 받아 잇는다
    const FK: &str = "01a30000-0000-7000-8000-0000000000f1";
    let mut fk = ls.clone();
    fk[0]["payload"]["id"] = json!(FK);
    fk[0]["payload"]["forked_from_id"] = json!(XB);
    let fork: String = fk.iter().map(|v| v.to_string() + "\n").collect();
    std::fs::write(day.join(format!("rollout-2026-11-28T02-00-00-{FK}.jsonl")), fork).unwrap();
    let p = super::record::page(&*io, Cli::Codex, FK, None, Some(200)).unwrap().expect("분기 기록");
    assert_eq!(user_texts(&serde_json::to_value(&p).unwrap()), ["one", "two", "three", "six"], "부모 앞 세 턴 + 새 턴");
}

/// 원격 되감기의 길(S8) — 끊김 · 관찰 중에는 사람 op 의 문(`check_epoch`)이 먼저 막는다(두 CLI 같은 판정 — 끝에서 끝은 S4 · S7 시험) ·
/// 원격 기록은 이 타일의 길로 읽기만 · 표지 기다리기 스레드는 SSH 를 열지 않는다(런타임 밖 스레드의 열기는 가짜 IO 시험이 못 잡는다).
#[test]
fn remote_chat_rewind_uses_the_tile_link_only() {
    let lf = |s: &str| s.replace("\r\n", "\n");
    let body = |s: &str, sig: &str| -> String {
        let at = s.find(sig).unwrap_or_else(|| panic!("{sig} 없음"));
        let rest = &s[at..];
        rest[..rest.find("\n}").unwrap()].to_string()
    };
    let main = lf(include_str!("mod.rs"));
    let checks = body(&main, "fn rewind_checks(");
    assert_eq!(checks.lines().nth(1).unwrap().trim(), "check_epoch(st, epoch)?;", "끊김 · 관찰 거절이 맨 앞");
    let gate = body(&main, "fn check_epoch(");
    assert!(gate.contains("remote::Side::detached") && gate.contains("remote::Side::observing"));
    let op = body(&main, "fn op_rewind(");
    assert!(op.find("rewind_checks(&mut st, b.epoch, scope)?;").unwrap() < op.find("remote::ensure(&chat)?").unwrap(), "판정 뒤에 길");
    assert!(op.contains("record::claude_point(&*io, &conv, &b.anchor)?"));
    let watch = body(&main, "fn watch_marker(");
    for bad in ["ensure(", "open_link(", "connect(", "reconnect("] {
        assert!(!watch.contains(bad), "watch_marker: {bad}");
    }
    let rec = lf(include_str!("record.rs"));
    let code: String = rec.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
    for bad in ["write_private(", "rename(", "remove(", "mkdir_private(", "exec_stream(", "std::fs::", "open_link(", "connect("] {
        assert!(!code.contains(bad), "record.rs 는 읽기만: {bad}");
    }
}

/// 메신저 다리(S8 · 사용자 결정 12-11) — 원격 채팅 타일은 다리 넣기 · 카드 답에서 빠진다(`Refusal::Remote`) · 판정 재료에는 원격 표지가 실린다.
/// 턴 알림(`chat-tile-note`)은 원격 여부와 무관하게 나간다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_tile_stays_out_of_the_messenger_bridge() {
    use super::super::messenger_bridge::logic::Refusal;
    let _g = super::super::tests::live::SESSION_STATE.blocking_lock();
    let Some(env) = Env::new() else { return };
    let io = &env.io;
    let chat = chat_id(13);
    open(&chat, "claude", Some("devbox")).unwrap();
    handle("chat_tile_send", json!({ "chat": chat, "epoch": 0, "text": "hello remote", "clientId": "c1" }), 0).unwrap();
    wait_for("턴 끝", 30, || turn_done(&chat));
    let epoch = snap(&chat)["epoch"].as_u64().unwrap();
    let v = super::bridge_targets().into_iter().find(|v| v.id == chat).expect("판정 재료");
    assert!(v.remote && v.conversation.is_some());
    assert_eq!(super::super::messenger_bridge::logic::chat_gate(true, &v, false), Err(Refusal::Remote));
    assert_eq!(super::bridge_send(&chat, epoch, "from phone", true), Err(Refusal::Remote));
    assert!(super::assistant_summary(&chat).is_none());
    assert!(super::assistant_local_tiles().iter().all(|tile| tile.id != chat));
    assert_eq!(super::assistant_send(&chat, "from room").unwrap_err(), "[dispatch-unsupported-tile]");
    assert!(!io.read("got.log").contains("from room"));
    assert!(super::bridge_cards(&chat).is_empty());
    assert_eq!(super::bridge_resolve(&chat, epoch, "r-1", true), Err(()));
    assert_eq!(io.read("got.log").matches("from phone").count(), 0, "원격 CLI 에 닿지 않았다");
    // 알림 — 내는 곳 앞에 원격 갈림은 다시 붙기의 다시 읽기(지난 일) 하나뿐 · 몸에도 없다
    let main = include_str!("mod.rs").replace("\r\n", "\n");
    let on_event = &main[main.find("    fn on_event(").unwrap()..];
    let on_event = &on_event[..on_event.find("\n    }\n").unwrap()];
    let emit_at = on_event.find("hub::emit(NOTE_EVENT, body);").unwrap();
    assert_eq!(on_event[..emit_at].matches("remote::").count(), 5, "Ready 의 mcp.json 지우기 · 장부의 대화 둘 · 끝의 정리 · 다시 읽기 막기뿐");
    let note = &main[main.find("fn alert_note(").unwrap()..];
    assert!(!note[..note.find("\n}\n").unwrap()].contains("remote"));
    assert_eq!(handle("chat_tile_close", json!({ "chat": chat }), 0).unwrap(), json!(true));
}
