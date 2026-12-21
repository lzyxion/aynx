//! 원격 띄우기 끝에서 끝 — 시험의 원격(`remote_chat::tests_io::ShIo` · 로컬 sh 와 진짜 중계)에 Claude stream-json 을 말하는 가짜 CLI 를 둔다.
//! 모델 · 실제 SSH 를 부르지 않는다. 쓸 sh 가 없으면 까닭을 찍고 건너뛴다.

use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use super::{apply, lock, reattach, rejoin_remote, start_remote, Core, Host, ProcExit, ProcId, RejoinLaunch, Relinked, Status};
use crate::remote_chat::tests_io::ShIo;
use crate::remote_chat::{cmd, new_run_id, parse_status, RunDir};
use crate::server::chat_proc::remote::{RemoteIo, RemoteLaunch, RunEnd};
use crate::side_chat::event::Mode;
use crate::side_chat::{claude, Ev};

const FIX: &str = include_str!("../../side_chat/fixtures/claude-2.1.309.jsonl");
const CONV: &str = "11111111-2222-4333-8444-000000000001";

/// 받은 줄을 남기고 악수에 첫 줄 · 사람 글에 한 턴(재료 2–12 줄)으로 답한다.
const FAKE_CLAUDE: &str = r#"#!/bin/sh
while IFS= read -r line; do
  printf '%s\n' "$line" >> "$HOME/got.log"
  case $line in
    *'"subtype":"initialize"'*) cat "$HOME/fx-init.jsonl" ;;
    *'"type":"user"'*) cat "$HOME/fx-turn.jsonl" ;;
  esac
done
exit 0
"#;

#[derive(Default)]
struct RecSt {
    core: Option<Core>,
    evs: Vec<Ev>,
}

struct Rec {
    st: Mutex<RecSt>,
    exits: Mutex<Vec<(Option<i64>, &'static str)>>,
    ends: Arc<Mutex<Vec<RunEnd>>>,
    links: Mutex<Vec<bool>>,
    /// 따라잡은 때의 사건 수(`on_caught_up`).
    caught: Mutex<Option<usize>>,
}

impl Host for Rec {
    type St = RecSt;
    fn state(&self) -> MutexGuard<'_, RecSt> {
        lock(&self.st)
    }
    fn core(st: &mut RecSt) -> &mut Core {
        st.core.get_or_insert_with(Core::new)
    }
    fn on_event(&self, st: &mut RecSt, _proc: ProcId, _seq: u64, ev: &Ev) {
        st.evs.push(ev.clone());
    }
    fn on_ending(&self, _st: &mut RecSt, _proc: ProcId) {}
    fn on_link(&self, _st: &mut RecSt, _proc: ProcId, attached: bool) {
        lock(&self.links).push(attached);
    }
    fn on_exit(&self, e: ProcExit) {
        lock(&self.exits).push((e.code, e.reason));
    }
    fn on_caught_up(&self, st: &mut RecSt, _proc: ProcId) {
        *lock(&self.caught) = Some(st.evs.len());
    }
}

fn new_rec() -> Arc<Rec> {
    Arc::new(Rec {
        st: Mutex::new(RecSt::default()),
        exits: Mutex::new(Vec::new()),
        ends: Arc::new(Mutex::new(Vec::new())),
        links: Mutex::new(Vec::new()),
        caught: Mutex::new(None),
    })
}

const CHAT: &str = "ct-0123abcd-0000-4000-8000-0000000000c1";

fn wait_for(what: &str, secs: u64, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(secs);
    while !ok() {
        assert!(Instant::now() < end, "{secs}초 안에 안 됨: {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn setup(tag: &str) -> Option<(Arc<ShIo>, Arc<Rec>, RunDir)> {
    let io = ShIo::new(tag)?;
    io.put_bin("fakeclaude", FAKE_CLAUDE);
    let lines: Vec<&str> = FIX.lines().collect();
    std::fs::write(io.path("fx-init.jsonl"), format!("{}\n", lines[0])).unwrap();
    std::fs::write(io.path("fx-turn.jsonl"), format!("{}\n", lines[1..12].join("\n"))).unwrap();
    let rec = new_rec();
    let run = RunDir::new(CHAT, &new_run_id().unwrap()).unwrap();
    Some((io, rec, run))
}

fn launch(io: &Arc<ShIo>, rec: &Arc<Rec>, run: &RunDir) -> ProcId {
    launch_as(io, rec, run, "fakeclaude")
}

fn launch_as(io: &Arc<ShIo>, rec: &Arc<Rec>, run: &RunDir, cli: &'static str) -> ProcId {
    let o = claude::TileOpts {
        exe: "fakeclaude",
        mode: Mode::Fresh,
        session_id: CONV,
        resume_at: None,
        model: "",
        first_model: None,
        effort: None,
        mcp_config_file: claude::MCP_CONFIG_EMPTY,
        perm_mode: None,
        cwd: "~/work",
        checkpoints: true,
        add_dir: None,
        compact_at: None,
    };
    let argv = claude::tile_argv(&o).unwrap();
    let ends = Arc::clone(&rec.ends);
    let l = RemoteLaunch {
        io: Arc::clone(io) as Arc<dyn RemoteIo>,
        run: run.clone(),
        cli,
        args: argv[1..].to_vec(),
        cwd: "~/work".into(),
        env: crate::remote_chat::env_body(&[("AYNX_TEST_ENV", "1")]).unwrap(),
        files: Vec::new(),
        adapter: Box::new(claude::Claude::tile(&o)),
        notices: vec![Ev::Notice { code: "mcp-remote-skip", detail: None }],
        end: Box::new(move |e| lock(&ends).push(e)),
        on_write: Box::new(|_, _| {}),
    };
    let proc = ProcId::next();
    let mut st = rec.state();
    start_remote(rec, &mut st, proc, l).unwrap();
    assert_eq!(Rec::core(&mut st).status(), Status::Starting);
    proc
}

fn status(rec: &Rec) -> Status {
    Rec::core(&mut rec.state()).status()
}

/// 악수 한 번 → Ready · 사람 글 정확히 한 번 → 글 · 턴 끝 · 닫기 → 중계 kill → 끝 코드 143 · `closed`.
#[test]
fn remote_chat_proc_round_trip_with_fake_claude() {
    let Some((io, rec, run)) = setup("proc-round") else { return };
    launch(&io, &rec, &run);
    wait_for("Ready", 30, || status(&rec) == Status::Ready);
    // 악수는 한 번 — 받은 줄 기록과 넘긴 번호
    assert_eq!(io.read("got.log").matches("\"subtype\":\"initialize\"").count(), 1);
    assert!(rec.state().evs.iter().any(|e| matches!(e, Ev::Notice { code: "mcp-remote-skip", .. })));

    {
        let mut st = rec.state();
        let step = Rec::core(&mut st).adapter().unwrap().encode_user("hello remote", &[], Some("c1")).unwrap();
        assert!(apply(&*rec, &mut st, step));
    }
    wait_for("턴 끝", 30, || rec.state().evs.iter().any(|e| matches!(e, Ev::TurnEnded { .. })));
    let got = io.read("got.log");
    assert_eq!(got.matches("hello remote").count(), 1, "사람 글은 정확히 한 번: {got}");
    assert!(rec.state().evs.iter().any(|e| matches!(e, Ev::Text { text, .. } if text == "OK") || matches!(e, Ev::TextDelta { text, .. } if text.contains("OK"))));
    let acked = std::fs::read_to_string(io.path(&format!("{}/acked", run.dir()))).unwrap();
    assert_eq!(acked.trim(), "2", "악수 + 사람 글 = 번호 둘");
    // env 는 start 가 읽자마자 지웠다
    assert!(!io.path(&run.env_file()).exists());

    Rec::core(&mut rec.state()).kill("closed");
    wait_for("끝", 40, || !lock(&rec.exits).is_empty());
    let exits = lock(&rec.exits).clone();
    assert_eq!(exits.len(), 1, "끝은 한 번: {exits:?}");
    assert_eq!(exits[0].1, "closed");
    assert!(matches!(exits[0].0, Some(143) | Some(137)), "{exits:?}");
    assert!(!Rec::core(&mut rec.state()).has_proc());
    assert_eq!(lock(&rec.ends).last(), Some(&RunEnd::Done));
    assert!(rec.state().evs.iter().any(|e| matches!(e, Ev::Exited { reason: "closed", .. })));
}

/// CLI 가 스스로 끝나면 그 코드 그대로 · 전송로가 끊기면 `remote-lost` 와 장부 남김.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_proc_exit_code_and_lost_transport() {
    let Some((io, rec, run)) = setup("proc-exit") else { return };
    io.put_bin("fakeclaude", "#!/bin/sh\nread -r line\nexit 5\n");
    launch(&io, &rec, &run);
    wait_for("스스로 끝", 30, || !lock(&rec.exits).is_empty());
    assert_eq!(lock(&rec.exits)[0], (Some(5), "crash"));
    // 준비 전에 끝났다 — 끝 코드 줄을 알린다
    assert!(rec.state().evs.iter().any(|e| matches!(e, Ev::Notice { code: "stderr", .. })));
    assert_eq!(lock(&rec.ends).last(), Some(&RunEnd::Done));

    let Some((io, rec, run)) = setup("proc-lost") else { return };
    io.put_bin("fakeclaude", "#!/bin/sh\nwhile IFS= read -r line; do :; done\n");
    launch(&io, &rec, &run);
    wait_for("attach", 30, || io.path(&format!("{}/lease", run.dir())).exists());
    io.kill_link();
    Rec::core(&mut rec.state()).kill("closed");
    wait_for("끊긴 끝", 30, || !lock(&rec.exits).is_empty());
    assert_eq!(lock(&rec.exits)[0].0, None);
    assert!(lock(&rec.ends).contains(&RunEnd::Unreached), "닿지 못한 kill 은 장부에 남긴다");
}

/// 사람 글에 턴 앞쪽(줄 하나의 절반까지)을 내고 `go` 를 기다렸다가 나머지를 낸다 — 끊긴 자리에 걸친 줄.
const FAKE_SLOW: &str = r#"#!/bin/sh
while IFS= read -r line; do
  printf '%s\n' "$line" >> "$HOME/got.log"
  case $line in
    *'"subtype":"initialize"'*) cat "$HOME/fx-init.jsonl" ;;
    *'"type":"user"'*)
      cat "$HOME/fx-a.part"
      while [ ! -f "$HOME/go" ]; do sleep 0.1; done
      cat "$HOME/fx-b.part"
      : > "$HOME/turn.done" ;;
  esac
done
exit 0
"#;

fn send(rec: &Rec, text: &str) {
    let mut st = rec.state();
    let step = Rec::core(&mut st).adapter().unwrap().encode_user(text, &[], Some("c1")).unwrap();
    assert!(apply(rec, &mut st, step));
}

fn count(rec: &Rec, f: impl Fn(&Ev) -> bool) -> usize {
    rec.state().evs.iter().filter(|e| f(e)).count()
}

fn out_len(io: &ShIo, run: &RunDir) -> u64 {
    std::fs::metadata(io.path(&format!("{}/out", run.dir()))).map_or(0, |m| m.len())
}

fn relink(rec: &Arc<Rec>, proc: ProcId, io: &Arc<ShIo>) -> Result<Relinked, String> {
    reattach(rec, proc, Arc::clone(io) as Arc<dyn RemoteIo>)
}

/// 턴 중 전송로가 죽는다(중계 · CLI 는 돈다) → 떼어 둠(끝 없음 · Running) → 끊긴 동안 나머지 출력 → 길이 죽은 채면 다시 붙기 실패 →
/// 살아나면 같은 자리에서 이어 읽어 걸친 줄 · 남은 줄이 정확히 한 번 · 턴 끝 한 번. 붙은 채 다시 붙기는 둘째 읽기를 세우지 않는다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_proc_detach_keeps_running_and_catches_up_once() {
    let Some((io, rec, run)) = setup("proc-detach") else { return };
    io.put_bin("fakeclaude", FAKE_SLOW);
    let lines: Vec<&str> = FIX.lines().collect();
    let half = lines[5].len() / 2;
    let a = format!("{}\n{}", lines[1..5].join("\n"), &lines[5][..half]);
    let b = format!("{}\n{}\n", &lines[5][half..], lines[6..12].join("\n"));
    std::fs::write(io.path("fx-a.part"), &a).unwrap();
    std::fs::write(io.path("fx-b.part"), &b).unwrap();
    let proc = launch(&io, &rec, &run);
    wait_for("Ready", 30, || status(&rec) == Status::Ready);
    send(&rec, "hello remote");
    wait_for("앞쪽 출력", 30, || out_len(&io, &run) >= (lines[0].len() + 1 + a.len()) as u64);
    // 바쁜 PC 에서는 읽기가 늦다 — 턴이 섰다는 것을 본 뒤 끊는다(고정 대기만으로는 Ready 에서 끊긴 적이 있다)
    wait_for("턴 시작", 30, || status(&rec) == Status::Running);
    std::thread::sleep(Duration::from_millis(500));

    io.drop_link();
    wait_for("떼어 둠", 30, || *lock(&rec.links) == [false]);
    assert_eq!(status(&rec), Status::Running, "턴은 그대로");
    assert!(Rec::core(&mut rec.state()).has_proc());
    assert!(lock(&rec.exits).is_empty(), "끊김은 끝이 아니다");
    assert_eq!(count(&rec, |e| matches!(e, Ev::Notice { code: super::remote::DETACHED_NOTICE, .. })), 1);

    std::fs::write(io.path("go"), "").unwrap();
    wait_for("끊긴 동안 턴 끝", 30, || io.path("turn.done").exists());
    assert_eq!(count(&rec, |e| matches!(e, Ev::TurnEnded { .. })), 0);
    assert!(relink(&rec, proc, &io).is_err(), "길이 죽은 채");
    assert_eq!(*lock(&rec.links), [false]);

    io.revive();
    assert_eq!(relink(&rec, proc, &io), Ok(Relinked::Attached));
    let n = io.streams();
    assert_eq!(relink(&rec, proc, &io), Ok(Relinked::Attached));
    assert_eq!(io.streams(), n, "읽기는 실행마다 하나");
    wait_for("턴 끝", 30, || count(&rec, |e| matches!(e, Ev::TurnEnded { .. })) > 0);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(count(&rec, |e| matches!(e, Ev::TurnEnded { .. })), 1);
    assert_eq!(count(&rec, |e| matches!(e, Ev::Text { text, .. } if text == "OK")), 1, "남은 줄은 한 번");
    let deltas: String = rec.state().evs.iter().filter_map(|e| if let Ev::TextDelta { text, .. } = e { Some(text.clone()) } else { None }).collect();
    assert_eq!(deltas, "OK", "걸친 줄은 한 번");
    assert_eq!(*lock(&rec.links), [false, true]);
    assert_eq!(io.read("got.log").matches("hello remote").count(), 1);
    assert!(lock(&rec.exits).is_empty());

    Rec::core(&mut rec.state()).kill("closed");
    wait_for("끝", 40, || !lock(&rec.exits).is_empty());
    assert_eq!(lock(&rec.exits).len(), 1);
}

/// 끊긴 동안 CLI 가 끝났다 → 다시 붙으면 남은 출력을 읽고 CLI 의 끝 코드로 한 번 끝낸다. 그 뒤 다시 붙기는 `Gone`.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_proc_exit_while_detached_finalizes_once_with_cli_code() {
    let Some((io, rec, run)) = setup("proc-gone-exit") else { return };
    io.put_bin(
        "fakeclaude",
        "#!/bin/sh\nwhile IFS= read -r line; do\n  case $line in\n    *'\"subtype\":\"initialize\"'*) cat \"$HOME/fx-init.jsonl\" ;;\n    *'\"type\":\"user\"'*) while [ ! -f \"$HOME/go\" ]; do sleep 0.1; done; exit 7 ;;\n  esac\ndone\n",
    );
    let proc = launch(&io, &rec, &run);
    wait_for("Ready", 30, || status(&rec) == Status::Ready);
    send(&rec, "bye");
    wait_for("넘김", 30, || std::fs::read_to_string(io.path(&format!("{}/acked", run.dir()))).is_ok_and(|a| a.trim() == "2"));
    io.drop_link();
    wait_for("떼어 둠", 30, || *lock(&rec.links) == [false]);
    std::fs::write(io.path("go"), "").unwrap();
    wait_for("원격 끝", 30, || io.path(&format!("{}/exit", run.dir())).exists());
    assert!(lock(&rec.exits).is_empty());

    io.revive();
    assert_eq!(relink(&rec, proc, &io), Ok(Relinked::Attached));
    wait_for("끝", 30, || !lock(&rec.exits).is_empty());
    assert_eq!(relink(&rec, proc, &io), Ok(Relinked::Gone));
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(*lock(&rec.exits), [(Some(7), "crash")], "끝은 한 번 · CLI 의 코드");
    assert_eq!(lock(&rec.ends).last(), Some(&RunEnd::Done));
}

/// 끊긴 동안 실행이 사라졌다(폴더 없음) → 다시 붙기가 `remote-lost` 로 한 번 끝낸다.
#[test]
fn remote_chat_proc_missing_run_on_reattach_is_lost() {
    let Some((io, rec, run)) = setup("proc-gone-run") else { return };
    io.put_bin("fakeclaude", "#!/bin/sh\nwhile IFS= read -r line; do :; done\n");
    let proc = launch(&io, &rec, &run);
    wait_for("attach", 30, || io.path(&format!("{}/lease", run.dir())).exists());
    io.drop_link();
    wait_for("떼어 둠", 30, || *lock(&rec.links) == [false]);
    let o = io.run(&cmd::kill(&run));
    assert!(o.status.success(), "{o:?}");
    std::fs::remove_dir_all(io.path(&run.dir())).unwrap();

    io.revive();
    assert_eq!(relink(&rec, proc, &io), Ok(Relinked::Ended));
    assert_eq!(*lock(&rec.exits), [(None, super::remote::LOST)]);
    assert!(rec.state().evs.iter().any(|e| matches!(e, Ev::Exited { reason: super::remote::LOST, .. })));
}

/// 넘어갔는지 모르는 inbox 쓰기(rename 은 됐는데 실패 답) → 떼어 두고 → 다시 붙으면 넘긴 번호 뒤만 다시 올린다 — 사람 글은 정확히 한 번.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_proc_inbox_exactly_once_across_reconnect() {
    let Some((io, rec, run)) = setup("proc-inbox") else { return };
    let proc = launch(&io, &rec, &run);
    wait_for("Ready", 30, || status(&rec) == Status::Ready);
    io.lie_on_next_rename();
    send(&rec, "hello once");
    wait_for("떼어 둠", 30, || *lock(&rec.links) == [false]);
    assert_eq!(relink(&rec, proc, &io), Ok(Relinked::Attached));
    wait_for("턴 끝", 30, || count(&rec, |e| matches!(e, Ev::TurnEnded { .. })) > 0);
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(io.read("got.log").matches("hello once").count(), 1, "사람 글은 정확히 한 번");
    assert_eq!(std::fs::read_to_string(io.path(&format!("{}/acked", run.dir()))).unwrap().trim(), "2");
    assert_eq!(count(&rec, |e| matches!(e, Ev::TurnEnded { .. })), 1);
    Rec::core(&mut rec.state()).kill("closed");
    wait_for("끝", 40, || !lock(&rec.exits).is_empty());
}

/// 원격에 CLI 가 없다(중계 `cli-not-found` · 127) → 까닭 낱말 `remote-cli-missing` 으로 한 번 끝낸다 · 영어 꼬리 알림 없음.
#[test]
fn remote_chat_proc_missing_cli_ends_with_reason() {
    let Some((io, rec, run)) = setup("proc-no-cli") else { return };
    launch_as(&io, &rec, &run, "aynx-no-such-cli");
    wait_for("끝", 30, || !lock(&rec.exits).is_empty());
    assert_eq!(*lock(&rec.exits), [(Some(127), super::remote::CLI_MISSING)]);
    assert!(!rec.state().evs.iter().any(|e| matches!(e, Ev::Notice { code: "stderr", .. })), "꼬리 알림 없음");
    assert_eq!(io.streams(), 0, "붙지 않는다");
}

/// 주인이 떠나며 도는 턴을 남긴다(`Core::leave` — 끄지도 끝내지도 않고 읽기만 놓음) → 다음 주인의 다시 붙기가 `out` 을 0 부터 다시 읽어 붙을 때의
/// 크기에서 따라잡음을 알린다(그 앞은 앞 주인이 이미 보인 것) → 그 뒤 남은 출력만 정확히 한 번 · 턴 끝 한 번. 다시 읽기는 stdin 을 내지 않고,
/// 따라잡은 뒤의 사람 글은 넘어간 inbox 번호 다음에 정확히 한 번 간다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn remote_chat_proc_left_run_is_rejoined_from_zero_once() {
    let Some((io, rec, run)) = setup("proc-left") else { return };
    io.put_bin("fakeclaude", FAKE_SLOW);
    let lines: Vec<&str> = FIX.lines().collect();
    let a = format!("{}\n", lines[1..5].join("\n"));
    std::fs::write(io.path("fx-a.part"), &a).unwrap();
    std::fs::write(io.path("fx-b.part"), format!("{}\n", lines[5..12].join("\n"))).unwrap();
    launch(&io, &rec, &run);
    wait_for("Ready", 30, || status(&rec) == Status::Ready);
    send(&rec, "hello remote");
    wait_for("앞쪽 출력", 30, || out_len(&io, &run) >= (lines[0].len() + 1 + a.len()) as u64);
    wait_for("턴 시작", 30, || status(&rec) == Status::Running);

    let left = Rec::core(&mut rec.state()).leave().expect("원격 실행은 남긴다");
    assert_eq!(left.dir().dir(), run.dir());
    assert!(!Rec::core(&mut rec.state()).has_proc());
    assert!(Rec::core(&mut rec.state()).leave().is_none(), "남길 것은 한 번");
    let seen = rec.state().evs.len();
    assert!(lock(&rec.exits).is_empty() && lock(&rec.ends).is_empty(), "남긴 실행은 끝도 장부 정리도 없다");
    assert!(!io.path(&format!("{}/exit", run.dir())).exists(), "원격 실행은 돈다");

    // 다음 주인 — 같은 실행에 다시 붙는다
    let next = new_rec();
    let rs = parse_status(&String::from_utf8_lossy(&io.run(&cmd::status(&run)).stdout)).expect("상태");
    let upto = rs.out;
    assert_eq!(rs.written(), 2, "악수 · 사람 글 두 줄이 넘어갔다");
    let o = claude::TileOpts {
        exe: "fakeclaude",
        mode: Mode::Resume { conv: CONV },
        session_id: CONV,
        resume_at: None,
        model: "",
        first_model: None,
        effort: None,
        mcp_config_file: claude::MCP_CONFIG_EMPTY,
        perm_mode: None,
        cwd: "~/work",
        checkpoints: true,
        add_dir: None,
        compact_at: None,
    };
    let mut adapter: Box<dyn crate::side_chat::Adapter> = Box::new(claude::Claude::tile(&o));
    let _ = adapter.handshake();
    let ends = Arc::clone(&next.ends);
    let wrote: Arc<Mutex<Vec<u64>>> = Arc::default();
    let w = Arc::clone(&wrote);
    let proc = ProcId::next();
    {
        let mut st = next.state();
        let l = RejoinLaunch {
            io: Arc::clone(&io) as Arc<dyn RemoteIo>,
            run: run.clone(),
            adapter,
            upto,
            written: rs.written(),
            end: Box::new(move |e| lock(&ends).push(e)),
            on_write: Box::new(move |n, _| lock(&w).push(n)),
            away: None,
        };
        rejoin_remote(&next, &mut st, proc, l);
    }
    wait_for("따라잡음", 30, || lock(&next.caught).is_some());
    let at = lock(&next.caught).unwrap();
    assert_eq!(status(&next), Status::Running, "다시 읽기가 그 턴을 다시 세웠다");
    assert_eq!(count(&next, |e| matches!(e, Ev::TurnEnded { .. })), 0);

    std::fs::write(io.path("go"), "").unwrap();
    wait_for("턴 끝", 30, || count(&next, |e| matches!(e, Ev::TurnEnded { .. })) > 0);
    std::thread::sleep(Duration::from_millis(300));
    let evs = next.state().evs.clone();
    let (replayed, live) = evs.split_at(at);
    assert_eq!(evs.iter().filter(|e| matches!(e, Ev::TurnEnded { .. })).count(), 1, "턴 끝은 한 번");
    assert!(live.iter().any(|e| matches!(e, Ev::TurnEnded { .. })), "남은 출력은 따라잡은 뒤에");
    let deltas = |v: &[Ev]| v.iter().filter_map(|e| if let Ev::TextDelta { text, .. } = e { Some(text.clone()) } else { None }).collect::<String>();
    assert_eq!((deltas(replayed), deltas(live)), (String::new(), "OK".to_string()), "남은 글은 한 번 · 따라잡은 뒤에만");
    assert_eq!(count(&next, |e| matches!(e, Ev::Text { text, .. } if text == "OK")), 1);
    assert_eq!(io.read("got.log").matches("\"subtype\":\"initialize\"").count(), 1, "다시 붙기는 악수를 보내지 않는다");
    assert_eq!(io.read("got.log").matches("hello remote").count(), 1);
    assert!(lock(&next.exits).is_empty());

    // 따라잡은 뒤의 사람 글 — 넘어간 번호(2) 다음(3)에 · 정확히 한 번
    std::fs::remove_file(io.path("go")).unwrap();
    Rec::core(&mut next.state()).adapter().unwrap().rejoined(1);
    send(&next, "after rejoin");
    wait_for("둘째 글", 30, || io.read("got.log").contains("after rejoin"));
    assert_eq!(*lock(&wrote), [3]);
    assert_eq!(io.read("got.log").matches("after rejoin").count(), 1);
    assert_eq!(io.read("got.log").matches("hello remote").count(), 1, "앞 주인의 글을 덮지 않는다");
    std::fs::write(io.path("go"), "").unwrap();

    Rec::core(&mut next.state()).kill("closed");
    wait_for("끝", 40, || !lock(&next.exits).is_empty());
    assert_eq!(lock(&next.ends).last(), Some(&super::remote::RunEnd::Done));
    assert!(lock(&rec.exits).is_empty(), "앞 서버의 주인에게는 아무것도 가지 않는다");
    assert_eq!(rec.state().evs.len(), seen, "놓은 읽기는 남은 출력을 앞 주인에게 넘기지 않는다");
}
