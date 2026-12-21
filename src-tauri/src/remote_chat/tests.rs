use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};
use std::sync::OnceLock;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use super::*;
use crate::ssh::sh_quote;

const CHAT: &str = "ct-0123abcd-0000-4000-8000-00000000abcd";
const CHAT2: &str = "ct-0123abcd-0000-4000-8000-00000000ef01";

fn run_id(n: u8) -> String {
    format!("00112233aabbcc{n:02x}")
}

fn rd(n: u8) -> RunDir {
    RunDir::new(CHAT, &run_id(n)).unwrap()
}

// ── 순수 ─────

#[test]
fn relay_body_carries_the_version_on_line_two_and_the_scrub_list() {
    let body = relay_body();
    let mut lines = body.lines();
    assert_eq!(lines.next(), Some("#!/bin/sh"));
    assert_eq!(lines.next(), Some(version_line().as_str()), "둘째 줄이 판 표식이다");
    assert_eq!(version_line(), format!("# aynx-chat-relay {RELAY_VERSION}"));
    assert_eq!(relay_path(), format!(".config/aynx/chat/relay.v{RELAY_VERSION}.sh"));
    assert!(!body.contains('\r') && !body.contains(SCRUB_MARK) && body.ends_with('\n'));
    assert!(body.contains(&format!("echo \"{STATUS_PREFIX}v=2 ")), "상태 줄 모양 = parse_status");
    // 지우는 이름은 PTY 자식 · 헤드리스 턴과 같은 목록 하나.
    let unset: Vec<&str> = body.lines().filter_map(|l| l.trim_start().strip_prefix("unset ")).collect();
    assert_eq!(unset.len(), 1, "unset 줄은 하나");
    let mut got: Vec<&str> = unset[0].split(' ').collect();
    got.sort_unstable();
    let mut want: Vec<&str> = crate::pty::scrub_env_names().collect();
    want.sort_unstable();
    want.dedup();
    assert_eq!(got, want);
    assert!(got.iter().all(|n| env_name_ok(n)));
    // POSIX sh 만 — bash 문법 · stat · GNU 전용 깃발 · 재귀 삭제 없음.
    for bad in [
        "[[", "stat ", "local ", "function ", "source ", "$'", "<<<", "pipefail", "readlink", "--pid", "${!", "==",
        "&>", "rm -r", "rm -fr", "eval", "head -c", "realpath", "-maxdepth", "pkill", "killall",
    ] {
        assert!(!body.contains(bad), "{bad}");
    }
}

#[test]
fn remote_chat_commands_fixed() {
    let r = rd(1);
    let relay = r#"sh "$HOME"/'.config/aynx/chat/relay.v2.sh'"#;
    let ids = "'ct-0123abcd-0000-4000-8000-00000000abcd' '00112233aabbcc01'";
    assert_eq!(cmd::status(&r), format!("{relay} status {ids}"));
    assert_eq!(cmd::kill(&r), format!("{relay} kill {ids}"));
    assert_eq!(cmd::attach(&r, 0), format!("{relay} attach {ids} 0"));
    assert_eq!(cmd::attach(&r, 1234), format!("{relay} attach {ids} 1234"));
    assert_eq!(cmd::gc(), format!("{relay} gc"));
    assert_eq!(cmd::leave(&r, 42, &TurnEnd::Claude).unwrap(), format!("{relay} leave {ids} 42 claude"));
    assert_eq!(
        cmd::leave(&r, 0, &TurnEnd::Codex("0199-ab-CD".into())).unwrap(),
        format!("{relay} leave {ids} 0 codex '0199-ab-CD'")
    );
    for bad in ["", "a b", "x';id", "$(x)", "a\nb", &"a".repeat(65)] {
        assert_eq!(cmd::leave(&r, 0, &TurnEnd::Codex(bad.into())), Err("bad-thread".to_string()), "{bad:?}");
    }
    let args: Vec<String> = ["-p", "--output-format", "stream-json"].iter().map(|s| s.to_string()).collect();
    assert_eq!(
        cmd::start(&r, "~/proj dir", "claude", &args).unwrap(),
        format!("{relay} start {ids} '~/proj dir' -- 'claude' '-p' '--output-format' 'stream-json'")
    );
    assert_eq!(cmd::start(&r, "", "/opt/bin/codex", &[]).unwrap(), format!("{relay} start {ids} '' -- '/opt/bin/codex'"));
    // 적대적인 값도 한 낱말로 남는다.
    let hostile: Vec<String> = ["'; rm -rf ~", "$(reboot)", "`id`", "a\nb"].iter().map(|s| s.to_string()).collect();
    assert_eq!(
        cmd::start(&r, "'; rm -rf ~", "claude", &hostile).unwrap(),
        format!(
            "{relay} start {ids} ''\\''; rm -rf ~' -- 'claude' ''\\''; rm -rf ~' '$(reboot)' '`id`' 'a\nb'"
        )
    );
    // 실행 파일 · 위치 · 인자의 거절.
    for cli in ["", "-x", "claude; rm -rf ~", "cl aude", "$(x)", "a'b", "c\nd"] {
        assert_eq!(cmd::start(&r, "", cli, &[]), Err("bad-cli".to_string()), "{cli:?}");
    }
    assert_eq!(cmd::start(&r, "a\nb", "claude", &[]), Err("bad-cwd".to_string()));
    assert_eq!(cmd::start(&r, "", "claude", &["a\0b".to_string()]), Err("bad-arg".to_string()));
    // 원격 폴더 확인 — 빈 값 · `~` 는 홈 · 적대적인 값도 한 낱말 · 제어 문자는 거절.
    assert_eq!(cmd::dir_check("").unwrap(), r#"cd "$HOME" 2>/dev/null && pwd"#);
    assert_eq!(cmd::dir_check("~/proj dir").unwrap(), r#"cd "$HOME"/'proj dir' 2>/dev/null && pwd"#);
    assert_eq!(cmd::dir_check("/srv/a'b").unwrap(), r#"cd '/srv/a'\''b' 2>/dev/null && pwd"#);
    assert_eq!(cmd::dir_check("a\nb"), Err("bad-cwd".to_string()));

    let install = cmd::install();
    assert!(
        install.starts_with(r#"mkdir -p "$HOME"/'.config/aynx/chat' && chmod 700 "$HOME"/'.config/aynx/chat' && { f="$HOME"/'.config/aynx/chat/relay.v2.sh'; "#),
        "{install}"
    );
    assert!(install.contains(&sh_quote(&relay_body())));
    assert!(install.contains(&format!("[ \"$(sed -n 2p \"$f\" 2>/dev/null)\" = {} ]", sh_quote(&version_line()))));
    assert!(install.contains(r#"chmod 700 "$f.aynx-tmp" && mv -f "$f.aynx-tmp" "$f""#));
    assert_eq!(install.matches("sed -n 2p").count(), 1);
    assert!(install.len() < 64 * 1024, "한 exec 인자에 넉넉히 든다");
}

#[test]
fn paths_and_ids_refuse_anything_else() {
    let r = RunDir::new(CHAT, "00112233aabbccdd").unwrap();
    let dir = format!(".config/aynx/chat/{CHAT}/00112233aabbccdd");
    assert_eq!(r.dir(), dir);
    assert_eq!(r.inbox_dir(), format!("{dir}/inbox"));
    assert_eq!(r.inbox_line(0), None);
    assert_eq!(r.inbox_tmp(0), None);
    assert_eq!(r.inbox_line(3), Some(format!("{dir}/inbox/3.l")));
    assert_eq!(r.inbox_tmp(3), Some(format!("{dir}/inbox/3.tmp")));
    assert_eq!(r.env_file(), format!("{dir}/env"));
    assert_eq!(r.mcp_file(), format!("{dir}/mcp.json"));
    for chat in [
        "",
        "ct-",
        "0123abcd-0000-4000-8000-00000000abcd",
        "ct-0123ABCD-0000-4000-8000-00000000abcd",
        "ct-0123abcd-0000-4000-8000-00000000abc",
        "ct-0123abcd-0000-4000-8000-00000000abcde",
        "ct-0123abcd_0000-4000-8000-00000000abcd",
        "ct-0123abcd-0000-4000-8000-00000000abcd/..",
        "ct-../../../../etc/passwd-00000000000000",
        "side-0123abcd-0000-4000-8000-00000000abcd",
        "ct-0123abcg-0000-4000-8000-00000000abcd",
        "ct-------------------------------------",
    ] {
        assert!(RunDir::new(chat, "00112233aabbccdd").is_none(), "{chat:?}");
    }
    for run in ["", "00112233aabbccd", "00112233aabbccdd0", "00112233AABBCCDD", "00112233aabbccdg", "../../../../.ssh", "0011223 aabbccdd"] {
        assert!(RunDir::new(CHAT, run).is_none(), "{run:?}");
    }
    let a = new_run_id().unwrap();
    let b = new_run_id().unwrap();
    assert!(run_ok(&a) && run_ok(&b) && a != b, "{a} {b}");
}

#[test]
fn parse_status_reads_the_last_status_line() {
    let st = |state, exit, acked, inbox, out, left| Some(RunStatus { state, exit, acked, inbox, out, left });
    assert_eq!(
        parse_status("aynx-relay-status v=2 state=running exit=- acked=3 inbox=5 out=1024 left=1\n"),
        st(RunState::Running, None, 3, 5, 1024, 1)
    );
    assert_eq!(
        parse_status("motd junk\r\naynx-relay-status v=2 state=exited exit=7 acked=4 inbox=0 out=54 left=2\r\n"),
        st(RunState::Exited, Some(7), 4, 0, 54, 2)
    );
    assert_eq!(
        parse_status("aynx-relay-status v=2 state=none exit=- acked=0 inbox=0 out=0 left=0\naynx-relay-status v=2 state=lost exit=- acked=2 inbox=0 out=9 left=0"),
        st(RunState::Lost, None, 2, 0, 9, 0),
        "마지막 줄"
    );
    assert_eq!(parse_status("aynx-relay-status v=2 state=starting exit=- acked=0 inbox=0 out=0 left=0"), st(RunState::Starting, None, 0, 0, 0, 0));
    assert_eq!(st(RunState::Running, None, 3, 5, 0, 0).unwrap().written(), 5);
    assert_eq!(st(RunState::Running, None, 7, 0, 0, 0).unwrap().written(), 7);
    for bad in [
        "",
        "state=running",
        "aynx-relay-status v=1 state=running exit=- acked=0 out=0",
        "aynx-relay-status v=1 state=running exit=- acked=0 inbox=0 out=0 left=0",
        "aynx-relay-status v=2 state=odd exit=- acked=0 inbox=0 out=0 left=0",
        "aynx-relay-status v=2 state=exited exit=- acked=0 inbox=0 out=0 left=0",
        "aynx-relay-status v=2 state=running exit=3 acked=0 inbox=0 out=0 left=0",
        "aynx-relay-status v=2 state=exited exit=256 acked=0 inbox=0 out=0 left=0",
        "aynx-relay-status v=2 state=running exit=- acked=-1 inbox=0 out=0 left=0",
        "aynx-relay-status v=2 state=running exit=- acked=0 inbox=0 out=0",
        "aynx-relay-status v=2 state=running exit=- acked=0 inbox=0 out=0 left=3",
        "aynx-relay-status v=2 state=running exit=- acked=0 inbox=0 out=0 left=0 x=1",
        "aynx-relay-status v=2 state=running exit=- inbox=0 acked=0 out=0 left=0",
        "aynx-relay-status  v=2 state=running exit=- acked=0 inbox=0 out=0 left=0",
    ] {
        assert_eq!(parse_status(bad), None, "{bad:?}");
    }
    assert_eq!(parse_note("aynx-relay: exit 7\n"), Some(RelayNote::Exit(7)));
    assert_eq!(parse_note("aynx-relay: lost"), Some(RelayNote::Lost));
    assert_eq!(parse_note("aynx-relay: error offset-past-end"), Some(RelayNote::Error("offset-past-end".into())));
    for none in ["", "\n", "aynx-relay: exit x", "aynx-relay: exit 300", "aynx-relay: error ", "aynx-relay: error A b", "hello"] {
        assert_eq!(parse_note(none), None, "{none:?}");
    }
}

#[test]
fn env_body_quotes_values_and_refuses_bad_names() {
    assert_eq!(
        env_body(&[("A_1", "x y"), ("_T", "it's $HOME `id`\nz")]).unwrap(),
        "A_1='x y'\n_T='it'\\''s $HOME `id`\nz'\n"
    );
    for name in ["", "1A", "A-B", "A B", "A=B", "$A"] {
        assert!(env_body(&[(name, "v")]).is_err(), "{name:?}");
    }
    assert!(env_body(&[("A", "a\0b")]).is_err());
}

// ── 실제 sh 로 중계를 돌린다 (Git Bash · dash · busybox — 없으면 WSL, 그것도 없으면 이유를 찍고 건너뛴다) ─────

pub(super) struct Sh {
    prog: &'static str,
    pre: &'static [&'static str],
    wsl: bool,
}

impl Sh {
    /// 글자는 `dir` 의 스크립트 파일로 넘긴다 — `-c` 인자는 Windows 명령줄 인용을 지나며 깨질 수 있다(실제 길은 SSH exec 글자 그대로).
    pub(super) fn command(&self, script: &str, dir: &Path) -> Command {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let file = dir.join(format!("cmd-{}.sh", NEXT.fetch_add(1, Ordering::Relaxed)));
        std::fs::write(&file, script).unwrap();
        let mut c = Command::new(self.prog);
        c.args(self.pre).arg(self.posix(&file));
        c
    }

    /// Windows 경로를 sh 가 읽는 모양으로(`C:\a` → `/c/a` · WSL 은 `/mnt/c/a`).
    pub(super) fn posix(&self, p: &Path) -> String {
        let s = p.to_string_lossy().replace('\\', "/");
        match s.as_bytes() {
            [d, b':', b'/', ..] if cfg!(windows) => {
                let root = if self.wsl { "/mnt/" } else { "/" };
                format!("{root}{}{}", (*d as char).to_ascii_lowercase(), &s[2..])
            }
            _ => s,
        }
    }
}

const PROBE: &str = "d=$1; for c in mkfifo tail find wc sed mv sleep; do \
     command -v $c >/dev/null 2>&1 || { echo \"no $c\"; exit 1; }; done; \
     command -v setsid >/dev/null 2>&1 || command -v perl >/dev/null 2>&1 || (set -m) 2>/dev/null \
     || { echo 'no setsid, perl or job control'; exit 1; }; \
     mkfifo \"$d/probe.fifo\" && [ -p \"$d/probe.fifo\" ] || { echo 'mkfifo does not make a fifo'; exit 1; }; \
     rm -f \"$d/probe.fifo\"; echo ok";

fn probe(sh: &Sh) -> Result<(), String> {
    let dir = temp_dir("probe");
    let o = sh.command(PROBE, &dir).arg(sh.posix(&dir)).output();
    let _ = std::fs::remove_dir_all(&dir);
    let o = o.map_err(|e| format!("{} 를 띄우지 못함: {e}", sh.prog))?;
    let said = String::from_utf8_lossy(&o.stdout).trim().to_string();
    if o.status.success() && said == "ok" {
        Ok(())
    } else {
        Err(format!("{}: {said}", sh.prog))
    }
}

pub(super) fn shell() -> Option<&'static Sh> {
    static SH: OnceLock<Result<Sh, String>> = OnceLock::new();
    let found = SH.get_or_init(|| {
        let local = Sh { prog: "sh", pre: &[], wsl: false };
        let first = match probe(&local) {
            Ok(()) => return Ok(local),
            Err(e) => e,
        };
        if !cfg!(windows) {
            return Err(first);
        }
        let wsl = Sh { prog: "wsl.exe", pre: &["-e", "sh"], wsl: true };
        probe(&wsl).map(|()| wsl).map_err(|e| format!("{first} · {e}"))
    });
    match found {
        Ok(sh) => Some(sh),
        Err(why) => {
            eprintln!("실제 sh 중계 시험 건너뜀 — {why}");
            None
        }
    }
}

pub(super) fn temp_dir(tag: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let d = std::env::temp_dir().join(format!("aynx-relay-{}-{tag}-{nanos}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

const FAKE_CLI: &str = r#"#!/bin/sh
printf 'boot:%s:%s:%s\n' "${FOO-none}" "${CLAUDECODE-unset}" "${PWD##*/}"
while IFS= read -r line; do
  [ "$line" = quit ] && exit 7
  printf 'got:%s\n' "$line"
done
exit 3
"#;

/// `$1` = 이름표. 자식 `sleep` 의 pid 를 남긴다 — 그룹째 죽었는지 본다.
const SLEEPER: &str = r#"#!/bin/sh
sleep 300 &
echo $! > "$HOME/child-$1.pid"
[ "$1" = stubborn ] && trap '' TERM
while :; do sleep 1; done
"#;

const HIDDEN: &str = "#!/bin/sh\necho hidden-ok\n";

/// 시험 하나의 홈 — 가짜 CLI 들 · 중계 설치. 끝나면(실패해도) 끝 코드가 없는 실행의 그룹을 그 pgid 로만 죽이고 폴더를 지운다.
struct Home {
    sh: &'static Sh,
    root: PathBuf,
    home: PathBuf,
}

impl Home {
    fn new(tag: &str) -> Option<Self> {
        let sh = shell()?;
        let root = temp_dir(tag);
        let home = root.join("home");
        for d in ["bin", "xbin", "work", ".config/aynx"] {
            std::fs::create_dir_all(home.join(d)).unwrap();
        }
        std::fs::write(home.join("bin/fakecli"), FAKE_CLI).unwrap();
        std::fs::write(home.join("bin/sleeper"), SLEEPER).unwrap();
        std::fs::write(home.join("xbin/hidden"), HIDDEN).unwrap();
        std::fs::write(home.join(".profile"), "PATH=$HOME/xbin:$PATH\nexport PATH\n").unwrap();
        let h = Self { sh, root, home };
        let o = h.run("chmod 755 \"$HOME/bin/fakecli\" \"$HOME/bin/sleeper\" \"$HOME/xbin/hidden\"");
        assert!(o.status.success(), "{o:?}");
        let o = h.run(&cmd::install());
        assert!(o.status.success(), "설치: {o:?}");
        Some(h)
    }

    fn script(&self, cmd: &str) -> String {
        format!(
            "HOME={home}; export HOME; PATH=\"$HOME/bin:$PATH\"; export PATH; SHELL=$(command -v sh); export SHELL; \
             unset CLAUDECODE FOO; {cmd}",
            home = sh_quote(&self.sh.posix(&self.home)),
        )
    }

    fn run(&self, cmd: &str) -> Output {
        self.sh.command(&self.script(cmd), &self.root).stdin(Stdio::null()).output().unwrap()
    }

    fn spawn(&self, cmd: &str) -> Kid {
        let mut child = self
            .sh
            .command(&self.script(cmd), &self.root)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let drain = |mut r: Box<dyn std::io::Read + Send>| {
            std::thread::spawn(move || {
                use std::io::Read;
                let mut v = Vec::new();
                let _ = r.read_to_end(&mut v);
                v
            })
        };
        let out = drain(Box::new(child.stdout.take().unwrap()));
        let err = drain(Box::new(child.stderr.take().unwrap()));
        Kid { child, out: Some(out), err: Some(err) }
    }

    fn path(&self, rel: &str) -> PathBuf {
        self.home.join(rel)
    }

    fn mkdir(&self, r: &RunDir) {
        std::fs::create_dir_all(self.path(&r.inbox_dir())).unwrap();
    }

    /// 앱과 같은 길 — 임시 이름에 다 쓴 뒤 rename.
    fn put_line(&self, r: &RunDir, seq: u64, text: &str) {
        let tmp = self.path(&r.inbox_tmp(seq).unwrap());
        std::fs::write(&tmp, format!("{text}\n")).unwrap();
        std::fs::rename(&tmp, self.path(&r.inbox_line(seq).unwrap())).unwrap();
    }

    fn status(&self, r: &RunDir) -> RunStatus {
        let o = self.run(&cmd::status(r));
        let text = String::from_utf8_lossy(&o.stdout);
        parse_status(&text).unwrap_or_else(|| panic!("상태 줄: {o:?}"))
    }

    fn read(&self, rel: &str) -> String {
        std::fs::read_to_string(self.path(rel)).unwrap_or_default()
    }

    /// 실행 시작 — 상태 줄과 끝 코드.
    fn start(&self, r: &RunDir, cwd: &str, cli: &str, args: &[&str]) -> (Option<RunStatus>, Option<i32>) {
        let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        let o = self.run(&cmd::start(r, cwd, cli, &args).unwrap());
        (parse_status(&String::from_utf8_lossy(&o.stdout)), o.status.code())
    }

    fn touch_old(&self, rel: &str) {
        let p = sh_quote(&self.sh.posix(&self.path(rel)));
        let o = self.run(&format!("touch -t 202001010000 {p}"));
        assert!(o.status.success(), "{o:?}");
    }

    /// 그 pid 가 살아 있는가(이 sh 의 `kill -s 0`).
    fn pid_alive(&self, pid: &str) -> bool {
        assert!(!pid.is_empty() && pid.bytes().all(|b| b.is_ascii_digit()), "{pid:?}");
        self.run(&format!("kill -s 0 {pid} 2>/dev/null")).status.success()
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        // 끝 코드가 있는 실행은 감독 프로세스가 이미 끝났다 — 그 pid 는 남의 것이 됐을 수 있어 건드리지 않는다.
        let chats = std::fs::read_dir(self.path(ROOT)).into_iter().flatten().flatten();
        for chat in chats {
            for run in std::fs::read_dir(chat.path()).into_iter().flatten().flatten() {
                let dir = run.path();
                if dir.join("exit").exists() {
                    continue;
                }
                let pg = std::fs::read_to_string(dir.join("pid")).unwrap_or_default();
                let pg = pg.trim();
                if !pg.is_empty() && pg.bytes().all(|b| b.is_ascii_digit()) {
                    let _ = self.run(&format!("kill -s KILL -- -{pg} 2>/dev/null; kill -s KILL {pg} 2>/dev/null"));
                }
            }
        }
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

/// 시험이 띄운 `attach` — 놓치면(실패해도) 그 프로세스를 죽인다.
struct Kid {
    child: Child,
    out: Option<JoinHandle<Vec<u8>>>,
    err: Option<JoinHandle<Vec<u8>>>,
}

impl Kid {
    fn finish(mut self, secs: u64) -> (String, String, Option<i32>) {
        let end = Instant::now() + Duration::from_secs(secs);
        let code = loop {
            if let Some(st) = self.child.try_wait().unwrap() {
                break st.code();
            }
            assert!(Instant::now() < end, "attach 가 {secs}초 안에 끝나지 않음");
            std::thread::sleep(Duration::from_millis(50));
        };
        let out = self.out.take().unwrap().join().unwrap();
        let err = self.err.take().unwrap().join().unwrap();
        (String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap(), code)
    }
}

impl Drop for Kid {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn wait_for(what: &str, secs: u64, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(secs);
    while !ok() {
        assert!(Instant::now() < end, "{secs}초 안에 안 됨: {what}");
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn notes(err: &str) -> Vec<RelayNote> {
    err.lines().filter_map(parse_note).collect()
}

#[test]
fn real_sh_install_writes_once_per_version() {
    let Some(h) = Home::new("install") else { return };
    let file = h.path(&relay_path());
    assert_eq!(std::fs::read_to_string(&file).unwrap(), relay_body());
    // 판 표식이 같으면 건드리지 않는다.
    let edited = format!("{}# local edit\n", relay_body());
    std::fs::write(&file, &edited).unwrap();
    assert!(h.run(&cmd::install()).status.success());
    assert_eq!(std::fs::read_to_string(&file).unwrap(), edited);
    // 다르면 원자적으로 갈아 쓴다.
    std::fs::write(&file, relay_body().replacen(&version_line(), "# aynx-chat-relay 0", 1)).unwrap();
    assert!(h.run(&cmd::install()).status.success());
    assert_eq!(std::fs::read_to_string(&file).unwrap(), relay_body());
    assert!(!h.path(&format!("{}.aynx-tmp", relay_path())).exists());
}

/// env 는 읽고 곧바로 지움 · 물려받은 에이전트 표식은 지움 · 줄은 번호 순서 · 산 attach 는 끝 코드까지 · 끝난 뒤의 attach(0 · 중간 위치).
#[test]
fn real_sh_start_attach_and_exit_code() {
    let Some(h) = Home::new("attach") else { return };
    let r = rd(1);
    h.mkdir(&r);
    std::fs::write(h.path(&r.env_file()), env_body(&[("FOO", "bar baz '$x'")]).unwrap()).unwrap();
    h.put_line(&r, 1, "one");
    let args: Vec<String> = Vec::new();
    let o = h.run(&format!("CLAUDECODE=1; export CLAUDECODE; {}", cmd::start(&r, "~/work", "fakecli", &args).unwrap()));
    assert_eq!(o.status.code(), Some(0), "{o:?}");
    let st = parse_status(&String::from_utf8_lossy(&o.stdout)).unwrap();
    assert_eq!(st.state, RunState::Running, "{o:?}");
    assert!(!h.path(&r.env_file()).exists(), "env 는 start 가 지운다");

    let live = h.spawn(&cmd::attach(&r, 0));
    h.put_line(&r, 3, "three");
    h.put_line(&r, 2, "two");
    wait_for("acked 3", 10, || h.status(&r).acked == 3);
    h.put_line(&r, 4, "quit");
    let (out, err, code) = live.finish(20);
    let want = "boot:bar baz '$x':unset:work\ngot:one\ngot:two\ngot:three\n";
    assert_eq!(out, want);
    assert_eq!(code, Some(7));
    assert_eq!(notes(&err), vec![RelayNote::Exit(7)], "{err:?}");

    let st = h.status(&r);
    assert_eq!((st.state, st.exit, st.out), (RunState::Exited, Some(7), want.len() as u64));
    // 끝난 뒤에 붙어도 남은 것을 흘리고 같은 코드로 끝난다.
    let (out, err, code) = h.spawn(&cmd::attach(&r, 0)).finish(10);
    assert_eq!((out.as_str(), code), (want, Some(7)));
    assert_eq!(notes(&err), vec![RelayNote::Exit(7)]);
    let mid = "boot:bar baz '$x':unset:work\n".len() as u64;
    let (out, _, code) = h.spawn(&cmd::attach(&r, mid)).finish(10);
    assert_eq!((out.as_str(), code), (&want[mid as usize..], Some(7)));
    let (out, err, code) = h.spawn(&cmd::attach(&r, want.len() as u64 + 1)).finish(10);
    assert_eq!((out.as_str(), code), ("", Some(RELAY_ERROR)));
    assert_eq!(notes(&err), vec![RelayNote::Error("offset-past-end".into())]);
    // 같은 실행은 두 번 띄우지 않는다.
    let (st, code) = h.start(&r, "", "fakecli", &[]);
    assert_eq!(code, Some(START_ALREADY));
    assert_eq!(st.map(|s| s.state), Some(RunState::Exited));
}

/// 같은 번호를 다시 올려도(넘기기 전 · 넘긴 뒤) 한 번만 · 번호 순서대로 · 넘긴 번호의 파일은 쓸어 낸다.
#[test]
fn remote_chat_inbox_exactly_once() {
    let Some(h) = Home::new("inbox") else { return };
    let r = rd(2);
    h.mkdir(&r);
    h.put_line(&r, 1, "a-draft");
    h.put_line(&r, 1, "a");
    let (st, code) = h.start(&r, "", "fakecli", &[]);
    assert_eq!((st.map(|s| s.state), code), (Some(RunState::Running), Some(0)));
    wait_for("acked 1", 10, || h.status(&r).acked == 1);
    h.put_line(&r, 1, "a-again");
    h.put_line(&r, 2, "b");
    wait_for("acked 2", 10, || h.status(&r).acked == 2);
    h.put_line(&r, 2, "b-again");
    h.put_line(&r, 1, "a-again-again");
    h.put_line(&r, 4, "d");
    h.put_line(&r, 3, "c");
    wait_for("acked 4", 10, || h.status(&r).acked == 4);
    let inbox = h.path(&r.inbox_dir());
    wait_for("넘긴 번호 쓸어 내기", 10, || std::fs::read_dir(&inbox).unwrap().count() == 0);
    h.put_line(&r, 5, "quit");
    wait_for("끝", 10, || h.status(&r).state == RunState::Exited);
    assert_eq!(h.status(&r).exit, Some(7));
    assert_eq!(h.read(&format!("{}/out", r.dir())), "boot:none:unset:home\ngot:a\ngot:b\ngot:c\ngot:d\n");
}

/// TERM 은 그룹째(손주 `sleep` 까지) · TERM 을 무시하면 5초 뒤 KILL · 어느 쪽이든 `exit` 이 남는다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn real_sh_kill_ends_the_group_and_writes_exit() {
    let Some(h) = Home::new("kill") else { return };
    let plain = rd(3);
    let (st, _) = h.start(&plain, "", "sleeper", &["plain"]);
    assert_eq!(st.map(|s| s.state), Some(RunState::Running));
    wait_for("자식 pid", 10, || !h.read("child-plain.pid").trim().is_empty());
    let child = h.read("child-plain.pid").trim().to_string();
    assert!(h.pid_alive(&child));
    let o = h.run(&cmd::kill(&plain));
    let st = parse_status(&String::from_utf8_lossy(&o.stdout)).unwrap();
    assert_eq!((st.state, st.exit), (RunState::Exited, Some(143)), "{o:?}");
    assert!(h.path(&format!("{}/exit", plain.dir())).exists());
    wait_for("손주도 죽음", 5, || !h.pid_alive(&child));
    // 끝난 실행에 다시 kill 해도 그대로.
    let again = parse_status(&String::from_utf8_lossy(&h.run(&cmd::kill(&plain)).stdout)).unwrap();
    assert_eq!(again.exit, Some(143));

    let stubborn = rd(4);
    let (st, _) = h.start(&stubborn, "", "sleeper", &["stubborn"]);
    assert_eq!(st.map(|s| s.state), Some(RunState::Running));
    wait_for("자식 pid", 10, || !h.read("child-stubborn.pid").trim().is_empty());
    let child = h.read("child-stubborn.pid").trim().to_string();
    let t = Instant::now();
    let o = h.run(&cmd::kill(&stubborn));
    let st = parse_status(&String::from_utf8_lossy(&o.stdout)).unwrap();
    assert_eq!((st.state, st.exit), (RunState::Exited, Some(137)), "{o:?}");
    assert!(t.elapsed() >= Duration::from_secs(4), "TERM 뒤 5초를 기다린다");
    wait_for("손주도 죽음", 5, || !h.pid_alive(&child));
}

/// 못 찾은 CLI · 없는 위치는 끝 코드로 · 로그인 셸 PATH 에만 있는 CLI 도 찾음 · 절대 경로 · 중계가 이름을 다시 검사.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn real_sh_start_failures_and_login_shell_lookup() {
    let Some(h) = Home::new("lookup") else { return };
    let r = rd(5);
    let (st, code) = h.start(&r, "", "nosuchcli", &[]);
    assert_eq!(code, Some(0));
    assert_eq!(st.map(|s| (s.state, s.exit)), Some((RunState::Exited, Some(127))));
    assert!(h.read(&format!("{}/err", r.dir())).contains("aynx-relay: error cli-not-found"));

    let r = rd(6);
    let (st, _) = h.start(&r, "/no/such/dir", "fakecli", &[]);
    assert_eq!(st.map(|s| s.exit), Some(Some(126)));

    let r = rd(7);
    let (st, code) = h.start(&r, "", "hidden", &[]);
    assert_eq!(code, Some(0));
    assert!(st.is_some());
    wait_for("hidden 끝", 15, || h.status(&r).state == RunState::Exited);
    assert_eq!(h.status(&r).exit, Some(0));
    assert_eq!(h.read(&format!("{}/out", r.dir())), "hidden-ok\n");

    let r = rd(8);
    h.mkdir(&r);
    h.put_line(&r, 1, "quit");
    let abs = h.sh.posix(&h.path("bin/fakecli"));
    let (st, _) = h.start(&r, "~", &abs, &[]);
    assert!(st.is_some());
    wait_for("절대 경로 끝", 10, || h.status(&r).state == RunState::Exited);
    assert_eq!(h.status(&r).exit, Some(7));

    // 명령 조립을 거치지 않은 글자도 중계가 거절한다.
    let relay = r#"sh "$HOME"/'.config/aynx/chat/relay.v2.sh'"#;
    for (bad, word) in [
        (format!("{relay} start 'ct-x' '00112233aabbcc09' '' -- fakecli"), "bad-chat"),
        (format!("{relay} start '{CHAT}' '../../x' '' -- fakecli"), "bad-run"),
        (format!("{relay} start '{CHAT}' '00112233aabbcc09' '' -- 'fake;cli'"), "bad-cli"),
        (format!("{relay} start '{CHAT}' '00112233aabbcc09' '' fakecli"), "usage"),
        (format!("{relay} attach '{CHAT}' '00112233aabbcc09' x"), "bad-offset"),
        (format!("{relay} attach '{CHAT}' '00112233aabbcc09' 0"), "no-run"),
        (format!("{relay} rm '{CHAT}'"), "usage"),
    ] {
        let o = h.run(&bad);
        assert_eq!(o.status.code(), Some(RELAY_ERROR), "{bad}");
        assert_eq!(notes(&String::from_utf8_lossy(&o.stderr)), vec![RelayNote::Error(word.into())], "{bad}");
    }
    assert!(!h.path(&format!("{ROOT}/{CHAT}/00112233aabbcc09")).exists());
    let st = h.status(&RunDir::new(CHAT, "00112233aabbcc09").unwrap());
    assert_eq!(st, RunStatus { state: RunState::None, exit: None, acked: 0, inbox: 0, out: 0, left: 0 });
}

/// 끝난 지 24시간 · 죽은 채 하루 · 산 실행은 lease 7일 — 우리 이름 모양만 · 아는 파일만 지우고 모르는 파일이 있으면 폴더를 남긴다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn real_sh_gc_rules() {
    let Some(h) = Home::new("gc") else { return };
    let mk = |chat: &str, run: &str, files: &[&str]| -> String {
        let dir = format!("{ROOT}/{chat}/{run}");
        std::fs::create_dir_all(h.path(&format!("{dir}/inbox"))).unwrap();
        std::fs::create_dir_all(h.path(&format!("{dir}/started"))).unwrap();
        for f in files {
            let body = match *f {
                "exit" => "0\n",
                "pid" => "2147483646\n",
                _ => "x\n",
            };
            std::fs::write(h.path(&format!("{dir}/{f}")), body).unwrap();
        }
        dir
    };
    let ex_old = mk(CHAT, &run_id(0x10), &["exit", "out", "err", "acked", "lease", "inbox/3.l", "att.77"]);
    h.touch_old(&format!("{ex_old}/exit"));
    let ex_new = mk(CHAT, &run_id(0x11), &["exit", "out"]);
    let dead_old = mk(CHAT, &run_id(0x12), &["pid", "out", "lease"]);
    h.touch_old(&format!("{dead_old}/lease"));
    let dead_new = mk(CHAT, &run_id(0x13), &["pid", "out", "lease"]);
    let stranger = mk(CHAT, &run_id(0x14), &["exit", "out", "keep.me"]);
    h.touch_old(&format!("{stranger}/exit"));
    let not_ours = mk("ct-bad", &run_id(0x15), &["exit"]);
    h.touch_old(&format!("{not_ours}/exit"));
    let not_run = mk(CHAT, "not-a-run", &["exit"]);
    h.touch_old(&format!("{not_run}/exit"));
    let lonely = mk(CHAT2, &run_id(0x16), &["exit"]);
    h.touch_old(&format!("{lonely}/exit"));

    let live_old = rd(0x17);
    let (st, _) = h.start(&live_old, "", "sleeper", &["gc"]);
    assert_eq!(st.map(|s| s.state), Some(RunState::Running));
    wait_for("자식 pid", 10, || !h.read("child-gc.pid").trim().is_empty());
    let child = h.read("child-gc.pid").trim().to_string();
    std::fs::write(h.path(&format!("{}/lease", live_old.dir())), "").unwrap();
    h.touch_old(&format!("{}/lease", live_old.dir()));
    let live_new = rd(0x18);
    let (st, _) = h.start(&live_new, "", "fakecli", &[]);
    assert_eq!(st.map(|s| s.state), Some(RunState::Running));
    std::fs::write(h.path(&format!("{}/lease", live_new.dir())), "").unwrap();

    let o = h.run(&cmd::gc());
    assert!(o.status.success(), "{o:?}");
    let gone = |d: &str| !h.path(d).exists();
    assert!(gone(&ex_old), "끝난 지 하루");
    assert!(!gone(&ex_new));
    assert!(gone(&dead_old), "죽은 채 하루");
    assert!(!gone(&dead_new));
    assert!(gone(&live_old.dir()), "lease 7일");
    assert!(!h.pid_alive(&child), "끄고 지운다");
    assert_eq!(h.status(&live_new).state, RunState::Running);
    // 모르는 파일이 있으면 아는 것만 지우고 폴더는 남긴다.
    let left: Vec<String> = std::fs::read_dir(h.path(&stranger))
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(left, vec!["keep.me".to_string()]);
    assert!(!gone(&not_ours) && !gone(&not_run), "우리 이름 모양만");
    assert!(gone(&format!("{ROOT}/{CHAT2}")), "빈 채팅 폴더는 rmdir");

    h.put_line(&live_new, 1, "quit");
    wait_for("끝", 10, || h.status(&live_new).state == RunState::Exited);
}

/// 줄마다 `emit:<파일>` 이면 그 파일을 `out` 에 그대로 낸다(줄 경계 없이도) · `quit` 이면 7 로 끝난다.
const EMITTER: &str = r#"#!/bin/sh
while IFS= read -r line; do
  case $line in
    emit:*) cat "$HOME/${line#emit:}" ;;
    quit) exit 7 ;;
  esac
done
exit 3
"#;

/// S9 — 앱이 남긴 턴(`leave` · 표지 `orphan`)은 그 뒤의 끝 줄에서만 끈다: 표지 앞의 끝 줄 · 반쯤 쓴 끝 줄 · 끝이 아닌 줄(`tool_result` · 안쪽 칸) ·
/// Codex 하위 스레드의 끝으로는 끄지 않는다 · 꺼지면 `stopped`(상태 `left=2`). 다시 읽는 `attach` 는 표지를 걷는다(그 뒤로는 끝 줄에도 돈다).
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn real_sh_leave_stops_the_left_turn_at_its_end_line() {
    let Some(h) = Home::new("leave") else { return };
    std::fs::write(h.path("bin/emitter"), EMITTER).unwrap();
    assert!(h.run("chmod 755 \"$HOME/bin/emitter\"").status.success());
    let put = |name: &str, body: &str| std::fs::write(h.path(name), body).unwrap();
    let a = "{\"type\":\"result\",\"old\":1}\n{\"type\":\"system\"}\n";
    put("a.part", a);
    let a_len = a.len() as u64;
    // 실제 CLI 의 끝 줄은 `type` 이 맨 앞이 아닐 수 있다 — 글자열 안 · 안쪽 객체의 같은 글자는 끝 줄이 아니다
    let end = r#"{"duration_api_ms":1,"result":"say \"type\":\"result\"","type":"result","subtype":"success"}"#;
    put("half.part", &end[..end.len() - 1]);
    put("rest.part", "}\n");
    put(
        "near.part",
        concat!(
            r#"{"type":"user","message":{"content":[{"type":"tool_result"}]}}"#,
            "\n",
            r#"{"x":{"type":"result"}}"#,
            "\n",
            r#"{"type":"assistant","text":"{\"type\":\"result\"}"}"#,
            "\n",
        ),
    );
    let out_len = |r: &RunDir| std::fs::metadata(h.path(&format!("{}/out", r.dir()))).map(|m| m.len()).unwrap_or(0);
    let start = |r: &RunDir| {
        h.mkdir(r);
        let (st, code) = h.start(r, "", "emitter", &[]);
        assert_eq!((st.map(|s| s.state), code), (Some(RunState::Running), Some(0)));
    };

    // Claude — 표지 앞의 끝 줄은 지난 턴의 것이다
    let r = rd(10);
    start(&r);
    h.put_line(&r, 1, "emit:a.part");
    wait_for("앞 출력", 10, || out_len(&r) == a_len);
    let o = h.run(&cmd::leave(&r, out_len(&r), &TurnEnd::Claude).unwrap());
    let st = parse_status(&String::from_utf8_lossy(&o.stdout)).unwrap_or_else(|| panic!("{o:?}"));
    assert_eq!((st.state, st.left), (RunState::Running, 1));
    assert!(h.path(&format!("{}/orphan", r.dir())).exists());
    h.put_line(&r, 2, "emit:near.part");
    h.put_line(&r, 3, "emit:half.part");
    wait_for("반쯤 쓴 끝 줄", 10, || h.status(&r).acked == 3);
    std::thread::sleep(Duration::from_millis(1500));
    assert_eq!(h.status(&r).state, RunState::Running, "끝 줄이 아니거나 아직 반쪽이면 돈다");
    h.put_line(&r, 4, "emit:rest.part");
    wait_for("남긴 턴의 끝에서 끔", 15, || h.status(&r).state == RunState::Exited);
    let st = h.status(&r);
    assert_eq!((st.exit, st.left), (Some(143), 2));
    assert!(h.read(&format!("{}/out", r.dir())).ends_with(&format!("{end}\n")), "끝 줄은 온전히 남는다");

    // 다시 읽으면 표지를 걷는다 — 그 뒤의 끝 줄에는 끄지 않는다
    let r = rd(11);
    start(&r);
    h.put_line(&r, 1, "emit:a.part");
    wait_for("앞 출력", 10, || out_len(&r) == a_len);
    h.run(&cmd::leave(&r, a_len, &TurnEnd::Claude).unwrap());
    assert_eq!(h.status(&r).left, 1);
    let kid = h.spawn(&cmd::attach(&r, a_len));
    wait_for("attach 가 표지를 걷음", 10, || h.status(&r).left == 0);
    drop(kid);
    h.put_line(&r, 2, "emit:half.part");
    h.put_line(&r, 3, "emit:rest.part");
    wait_for("끝 줄", 10, || h.status(&r).acked == 3);
    std::thread::sleep(Duration::from_millis(1500));
    assert_eq!(h.status(&r).state, RunState::Running, "주인이 돌아온 실행은 끝 줄에도 돈다");
    h.put_line(&r, 4, "quit");
    wait_for("끝", 10, || h.status(&r).state == RunState::Exited);

    // Codex — 본 스레드의 `turn/completed` 만
    put(
        "sub.part",
        concat!(
            r#"{"method":"turn/completed","params":{"threadId":"t-sub","parentThreadId":"t-main","turn":{}}}"#,
            "\n",
            r#"{"method":"item/completed","params":{"threadId":"t-main","item":{"method":"turn/completed"}}}"#,
            "\n",
        ),
    );
    put("main.part", "{\"method\":\"turn/completed\",\"params\":{\"threadId\":\"t-main\",\"turn\":{\"status\":\"completed\"}}}\n");
    let r = rd(12);
    start(&r);
    h.run(&cmd::leave(&r, 0, &TurnEnd::Codex("t-main".into())).unwrap());
    h.put_line(&r, 1, "emit:sub.part");
    wait_for("하위 스레드의 끝", 10, || h.status(&r).acked == 1);
    std::thread::sleep(Duration::from_millis(1500));
    assert_eq!(h.status(&r).state, RunState::Running, "하위 스레드의 끝으로는 끄지 않는다");
    h.put_line(&r, 2, "emit:main.part");
    wait_for("본 스레드의 끝에서 끔", 15, || h.status(&r).state == RunState::Exited);
    assert_eq!(h.status(&r).left, 2);

    // 거절 — 끝을 넘은 위치 · 모르는 종류 · 없는 실행
    let relay = r#"sh "$HOME"/'.config/aynx/chat/relay.v2.sh'"#;
    let rid = run_id(10);
    for (bad, word) in [
        (format!("{relay} leave '{CHAT}' '{rid}' 999999 claude"), "offset-past-end"),
        (format!("{relay} leave '{CHAT}' '{rid}' 0 agy"), "bad-kind"),
        (format!("{relay} leave '{CHAT}' '{rid}' 0 codex 'a;b'"), "bad-thread"),
        (format!("{relay} leave '{CHAT}' '00112233aabbcc7f' 0 claude"), "no-run"),
    ] {
        let o = h.run(&bad);
        assert_eq!(o.status.code(), Some(RELAY_ERROR), "{bad}");
        assert_eq!(notes(&String::from_utf8_lossy(&o.stderr)), vec![RelayNote::Error(word.into())], "{bad}");
    }
}

/// S9 — 상태 줄의 `inbox` 는 남은 가장 큰 번호(다시 붙은 앱이 그 뒤에서 잇는다).
#[test]
fn real_sh_status_reports_the_highest_inbox_line() {
    let Some(h) = Home::new("inboxmax") else { return };
    let r = rd(13);
    h.mkdir(&r);
    assert_eq!((h.status(&r).acked, h.status(&r).inbox), (0, 0));
    h.put_line(&r, 2, "two");
    h.put_line(&r, 3, "three");
    let st = h.status(&r);
    assert_eq!((st.acked, st.inbox, st.written()), (0, 3, 3));
}
