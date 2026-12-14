//! 원격 띄우기 — 원격 채팅 타일의 프로세스 몸. 원격 호스트의 중계(`remote_chat`)가 CLI 를 띄우고, 이 파일은 그 실행의 inbox 에 줄을 넣고
//! (SFTP 번호 파일) 출력을 받는다(오래 사는 `attach` exec). 무엇을 · 어디서 · 어떤 환경으로 띄울지는 주인이 지은 [`RemoteLaunch`] 그대로다.
//!
//! - **stdin 길은 로컬과 같다** — 주인의 `apply` 가 보낸 줄과 띄울 때의 악수만 전송기 하나로 inbox 쓰기 스레드에 간다. 쓰기는 번호 순서 ·
//!   임시 이름에 다 쓴 뒤 rename(중계가 `*.l` 만 넘긴다 — 반쯤 쓴 줄이 CLI 에 가지 않는다).
//! - 원격 명령 글자는 `remote_chat::cmd` 만 — 이 파일은 `start` · `attach` · `kill` · `status` 넷을 부른다.
//! - 주인 잠금 아래에서는 네트워크를 쓰지 않는다 — 폴더 · env · start · attach · 다시 붙기는 잠금 밖 스레드가 한다.
//! - **끝은 중계 표지(`exit N` · `lost` · `error`)로만 정한다.** 표지 없이 읽기가 끊기면 끝내지 않고 떼어 둔다(원격 CLI 는 계속 돈다 —
//!   주인에게 [`super::Host::on_link`]). 다시 붙기([`reattach`])는 `status` 를 보고 같은 줄 자르개 · 같은 바이트 위치에서 `attach` 를 잇는다.
//! - **읽기는 실행마다 하나**(`Gate::reader`) · **끝은 한 번**(`Gate::finished`) · 끊긴 동안 못 쓴 줄은 쓰기 스레드가 쥐고 있다가 다시 붙으면
//!   넘긴 번호(`acked`) 뒤의 것만 다시 올린다(사람 글 정확히 한 번).
//! - 주인이 떠날 때(닫기 · 서버 종료) 도는 턴의 실행은 남긴다([`Run::leave`] — 읽기만 놓고 끝 사건 · 장부는 건드리지 않는다 · [`Left::mark`] 가
//!   원격에 표지를 둔다). 다시 붙는 주인은 [`rejoin_remote`] 로 `out` 을 0 부터 다시 읽어 어댑터 상태를 세운다 — 붙을 때의 크기(`upto`)까지는 주인이
//!   발행을 막고, 쓰기 스레드는 넘겼거나 넘길 번호(`RunStatus::written`) 뒤에서 잇는다(번호가 겹치지 않아 사람 글이 정확히 한 번).

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use super::io::{finalize, flush, flush_due, on_line, push};
use super::spawn::STDOUT_LINE_MAX;
use super::{lock, Body, Host, Proc, ProcId, Status, DELTA_MS};
use crate::orchestration::turn;
use crate::remote_chat::{cmd, parse_note, parse_status, RelayNote, RunDir, RunState, TurnEnd, RELAY_ERROR, ROOT, START_ALREADY};
use crate::side_chat::{Adapter, Ev};

/// 원격 실행이 끝 코드 없이 사라졌거나 닿지 못한 채 닫은 실행의 까닭.
pub(crate) const LOST: &str = "remote-lost";
/// 원격 호스트에 CLI 가 없다(중계 `cli-not-found` · 끝 코드 127) — 화면이 한 줄로 알린다.
pub(crate) const CLI_MISSING: &str = "remote-cli-missing";
/// 읽기가 끊겼다 · 다시 붙었다 — 코어가 지금 턴 꼬리에 넣지 않는다(스냅숏 `remote` 칸이 맞춘다).
pub(crate) const DETACHED_NOTICE: &str = "remote-detached";
pub(crate) const ATTACHED_NOTICE: &str = "remote-attached";
const EXEC_TIMEOUT: Duration = Duration::from_secs(30);
/// 중계 `kill` 은 TERM 뒤 5초 · KILL 뒤 2초까지 기다린다.
const KILL_TIMEOUT: Duration = Duration::from_secs(30);
const NOTE_LINE_MAX: usize = 64 * 1024;

pub(crate) struct ExecOut {
    pub code: Option<i64>,
    pub stdout: String,
    pub stderr: String,
}

pub(crate) enum StreamMsg {
    Out(Vec<u8>),
    Err(Vec<u8>),
    /// 채널이 닫혔다 · 멈췄다.
    End,
    Failed(String),
}

pub(crate) struct ExecStream {
    pub rx: mpsc::Receiver<StreamMsg>,
    /// 채널을 떨어뜨린다(원격 명령은 계속 돌 수 있다). 몇 번 불러도 된다.
    pub stop: Box<dyn Fn() + Send + Sync>,
}

/// 원격 호스트에 닿는 길 — 공유 전송로(`chat_tile::remote`)와 시험의 로컬 sh. 경로는 홈 기준 상대 경로다.
/// 명령 글자는 부르는 쪽이 `remote_chat::cmd` 로 지은 것만 넘긴다.
pub(crate) trait RemoteIo: Send + Sync + 'static {
    fn exec(&self, command: &str, timeout: Duration) -> Result<ExecOut, String>;
    fn exec_stream(&self, command: &str) -> Result<ExecStream, String>;
    /// 있으면 그대로(0700 으로 만든다).
    fn mkdir_private(&self, path: &str) -> Result<(), String>;
    /// 0600 · 있으면 덮는다.
    fn write_private(&self, path: &str, bytes: &[u8]) -> Result<(), String>;
    /// 대상이 있으면 갈음한다.
    fn rename(&self, from: &str, to: &str) -> Result<(), String>;
    fn remove(&self, path: &str) -> Result<(), String>;
    /// `from` 부터 많아야 `max` 바이트(읽기만 — 원격 대화 기록).
    fn read_range(&self, path: &str, from: u64, max: u64) -> Result<Vec<u8>, String>;
    /// 끝 많아야 `max` 바이트 · 앞이 남았나(읽기만 — 셸 작업 출력 꼬리). 링크를 따라가지 않고 보통 파일이 아니면 거절한다.
    fn read_tail(&self, path: &str, max: u64) -> Result<(Vec<u8>, bool), String>;
    /// 원격 홈의 절대 경로.
    fn home(&self) -> Result<String, String>;
    fn alive(&self) -> bool;
    /// 공유 전송로의 손잡이(원격 대화 기록 읽기) — 시험의 길에는 없다.
    fn session(&self) -> Option<crate::ssh::SessionHandle> {
        None
    }
    /// 이 길의 전송로에 앱이 건 `-R` 의 원격 포트(신호와 같은 포워드 · 원격 CLI 의 `/mcp` 길). 포워딩이 막혔거나 시험의 길이면 `None`.
    fn mcp_port(&self) -> Option<u16> {
        None
    }
}

/// 실행이 끝난 모양 — 주인이 장부를 맞춘다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RunEnd {
    /// 원격 실행이 끝났거나 서지 않았다 — 장부에서 지운다.
    Done,
    /// 원격에 닿지 못했다 — CLI 가 아직 돌 수 있다(장부에 `killPending`).
    Unreached,
}

/// [`reattach`] 의 답.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Relinked {
    /// 붙었다(이미 붙어 있었거나 붙는 중이면 그대로) — 원격에서 끝났던 실행은 남은 출력을 읽고 곧 끝난다.
    Attached,
    /// 원격 실행이 끝 코드 없이 사라졌다 — 여기서 끝냈다.
    Ended,
    /// 그 세대의 원격 실행이 없다(끝났거나 닫는 중).
    Gone,
}

#[derive(Default)]
struct Gate {
    started: bool,
    kill: bool,
    /// 읽기가 섰거나 서는 중 — **실행마다 하나**(다시 붙기가 둘째를 세우지 않는다).
    reader: bool,
    /// 지금 읽기를 놓으라고 했다 — 새 읽기를 세울 때 지운다.
    stopped: bool,
    stop: Option<Box<dyn Fn() + Send + Sync>>,
    /// 읽기가 끝 표지 없이 끊겼고 아직 끝내지 않았다.
    detached: bool,
    /// 끝을 냈다 — 두 번 내지 않는다.
    finished: bool,
    /// 주인이 떠나며 남겼다 — 끝 · 떼어 둠 · 다시 붙기 모두 하지 않는다.
    left: bool,
}

/// 쓰기 스레드가 기다리는 다시 붙기 — `gen` 은 붙을 때마다 +1.
#[derive(Default)]
struct Relink {
    gen: u64,
    acked: u64,
    gone: bool,
}

/// 읽은 자리 — 읽기 하나만 쥔다. `offset` = 줄 자르개에 넣은 바이트 = 다시 붙을 `attach <offset>`(끊긴 자리에 걸친 줄이 한 번만 나온다).
struct Feed {
    offset: u64,
    out: turn::LineSplitter,
    /// 다시 붙기의 다시 읽기 — 이 바이트까지 읽으면 주인에게 한 번 알린다([`Owner::caught_up`]). `None` = 지금 출력.
    upto: Option<u64>,
}

/// 실행이 주인에게 닿는 길 — 끝 · 줄 · 조각 내기 · 길의 생사.
trait Owner: Send + Sync {
    fn finish(&self, code: Option<i64>, reason: Option<&'static str>);
    fn line(&self, line: &str);
    fn flush(&self);
    fn link(&self, attached: bool);
    fn caught_up(&self);
}

struct HostOwner<H: Host> {
    h: Arc<H>,
    proc: ProcId,
}

impl<H: Host> Owner for HostOwner<H> {
    fn finish(&self, code: Option<i64>, reason: Option<&'static str>) {
        if let Some(r) = reason {
            mark(&*self.h, self.proc, r);
        }
        finalize(&*self.h, self.proc, code);
    }

    fn line(&self, line: &str) {
        on_line(&*self.h, self.proc, line);
    }

    fn flush(&self) {
        flush_due(&*self.h, self.proc);
    }

    fn link(&self, attached: bool) {
        let mut st = self.h.state();
        let core = H::core(&mut st);
        if core.id != self.proc || core.proc.is_none() {
            return;
        }
        self.h.on_link(&mut st, self.proc, attached);
        let code = if attached { ATTACHED_NOTICE } else { DETACHED_NOTICE };
        push(&*self.h, &mut st, Ev::Notice { code, detail: None });
    }

    fn caught_up(&self) {
        let mut st = self.h.state();
        let core = H::core(&mut st);
        if core.id != self.proc || core.proc.is_none() {
            return;
        }
        // 모은 조각까지 꼬리에 — 스냅숏이 다시 읽은 턴을 다 싣게
        flush(&*self.h, &mut st);
        self.h.on_caught_up(&mut st, self.proc);
    }
}

/// 원격 실행 하나 — [`super::Body::Remote`]. 주인(`Arc`)을 쥐지만 고리는 끝에서 풀린다(끝이 코어의 프로세스 칸을 걷는다).
pub(crate) struct Run {
    io: Mutex<Arc<dyn RemoteIo>>,
    dir: RunDir,
    gate: Mutex<Gate>,
    relink: (Mutex<Relink>, Condvar),
    feed: Mutex<Feed>,
    ring: Arc<Mutex<turn::TailRing>>,
    end: Box<dyn Fn(RunEnd) + Send + Sync>,
    owner: Box<dyn Owner>,
    /// 주인에게 넘긴 마지막 온전한 줄의 끝(`out` 바이트) — 남길 때 표지가 이 뒤의 끝 줄만 보게. 다시 붙기는 붙을 때의 끝에서 시작한다
    /// (다시 읽는 중에 떠나도 지난 턴의 끝 줄을 표지가 보지 않게).
    done: AtomicU64,
    /// 쓰기 스레드가 번호 `n` 의 줄을 쓰기 **전** — 주인이 답한 권한 요청을 장부에 적는다.
    on_write: OnWrite,
    /// 붙기 전에 이미 끝난 실행을 다시 읽는다 — 그 끝은 이 까닭으로(화면은 끝 줄을 그리지 않는다).
    away: Option<&'static str>,
}

/// 쓰기 스레드가 번호 `n` 의 줄을 넘기기 전에 부른다(주인이 답한 권한 요청 기억).
pub(crate) type OnWrite = Box<dyn Fn(u64, &str) + Send + Sync>;

/// 남긴 실행 — 원격 표지([`Left::mark`])는 주인 잠금 밖에서 둔다.
pub(crate) struct Left {
    run: Arc<Run>,
    offset: u64,
}

impl Left {
    #[cfg(test)]
    pub(crate) fn dir(&self) -> &RunDir {
        &self.run.dir
    }

    /// 네트워크 — 주인 잠금 밖에서. 남긴 턴이 주인 없이 끝나면 중계가 CLI 를 끈다(권한을 기다리는 턴은 끝 줄이 없어 그대로 남는다).
    pub(crate) fn mark(&self, end: &TurnEnd) -> Result<(), String> {
        let c = cmd::leave(&self.run.dir, self.offset, end)?;
        let o = self.run.io().exec(&c, EXEC_TIMEOUT)?;
        match parse_status(&o.stdout) {
            Some(s) if s.left == 1 => Ok(()),
            _ => Err(format!("the remote relay did not take the mark (code {:?})", o.code)),
        }
    }
}

impl Run {
    fn io(&self) -> Arc<dyn RemoteIo> {
        Arc::clone(&lock(&self.io))
    }

    /// 한 번만 — 띄우기 전이면 띄우기 스레드가 보고 서지 않는다.
    pub(super) fn terminate(self: &Arc<Self>) {
        let mut g = lock(&self.gate);
        if g.kill {
            return;
        }
        g.kill = true;
        if !g.started {
            return;
        }
        drop(g);
        let me = Arc::clone(self);
        std::thread::spawn(move || me.kill_now());
    }

    /// 끝 코드는 읽기가 알린다. 읽기가 없으면(떼어 둔 채) 여기서 끝낸다. 닿지 못하면 장부에 남긴다.
    fn kill_now(&self) {
        let status = self.io().exec(&cmd::kill(&self.dir), KILL_TIMEOUT).ok().and_then(|o| parse_status(&o.stdout));
        let ok = status.is_some_and(|s| s.state == RunState::Exited);
        if !ok {
            (self.end)(RunEnd::Unreached);
        }
        if lock(&self.gate).reader {
            if !ok {
                self.stop_attach();
            }
            return;
        }
        if ok {
            (self.end)(RunEnd::Done);
        }
        let code = status.and_then(|s| s.exit).map(i64::from);
        self.finish(code, (!ok).then_some(LOST));
    }

    /// 주인이 떠난다 — 원격 실행은 그대로 두고 읽기만 놓는다. 끝 사건 · 장부(`end`)는 건드리지 않는다(다음 주인이 장부로 찾는다).
    /// 쓰기 스레드도 놓는다(못 쓴 줄은 버린다).
    pub(super) fn leave(&self) {
        {
            let mut g = lock(&self.gate);
            if g.finished {
                return;
            }
            g.left = true;
        }
        self.stop_attach();
        let (m, cv) = &self.relink;
        lock(m).gone = true;
        cv.notify_all();
    }

    /// 주인 잠금 안에서 불린다 — `feed` 를 잡지 않는다(읽기가 그것을 쥔 채 주인 잠금을 기다린다).
    pub(super) fn left(self: &Arc<Self>) -> Left {
        Left { run: Arc::clone(self), offset: self.done.load(Ordering::SeqCst) }
    }

    fn stop_attach(&self) {
        let mut g = lock(&self.gate);
        g.stopped = true;
        if let Some(s) = g.stop.as_ref() {
            s();
        }
    }

    fn keep_stop(&self, stop: Box<dyn Fn() + Send + Sync>) {
        let mut g = lock(&self.gate);
        if g.stopped {
            stop();
        }
        g.stop = Some(stop);
    }

    /// 읽기를 놓는다 — 그 사이 닫기가 왔으면 `true`.
    fn release_reader(&self) -> bool {
        let mut g = lock(&self.gate);
        g.reader = false;
        g.stop = None;
        g.kill
    }

    /// 끝은 한 번 — 기다리던 쓰기 스레드도 놓는다.
    fn finish(&self, code: Option<i64>, reason: Option<&'static str>) {
        {
            let mut g = lock(&self.gate);
            if g.finished {
                return;
            }
            g.finished = true;
            g.detached = false;
        }
        {
            let (m, cv) = &self.relink;
            lock(m).gone = true;
            cv.notify_all();
        }
        self.owner.finish(code, reason);
    }

    /// 표지 없이 끊긴 읽기 — 끝내지 않고 주인에게 알린다.
    fn detach(&self) {
        {
            let mut g = lock(&self.gate);
            if g.finished || g.reader || g.left {
                return;
            }
            g.detached = true;
        }
        self.owner.link(false);
    }

    fn relink_gen(&self) -> u64 {
        lock(&self.relink.0).gen
    }

    /// 다음 다시 붙기까지 — 그때 넘긴 번호. 끝났으면 `None`.
    fn wait_relink(&self, seen: u64) -> Option<u64> {
        let (m, cv) = &self.relink;
        let mut r = lock(m);
        while !r.gone && r.gen == seen {
            r = cv.wait(r).unwrap_or_else(|e| e.into_inner());
        }
        (!r.gone).then_some(r.acked)
    }

    /// 읽기 하나를 끝까지 — 표지면 끝내고, 표지 없이 끊기면 떼어 둔다(닫는 중이면 끝낸다).
    fn read_on(self: &Arc<Self>, stream: ExecStream, told: bool) {
        self.keep_stop(stream.stop);
        let relay = self.follow(&stream.rx);
        let kill = self.release_reader();
        if relay.is_none() && lock(&self.gate).left {
            return;
        }
        match relay {
            Some(RelayNote::Exit(c)) => {
                if c != 0 && !told && self.away.is_none() {
                    note(&self.ring, &format!("the remote CLI exited with code {c} (its error output is in ~/{}/err)", self.dir.dir()));
                }
                (self.end)(RunEnd::Done);
                self.finish(Some(i64::from(c)), self.away);
            }
            Some(RelayNote::Lost) => {
                note(&self.ring, "the remote CLI disappeared without an exit code");
                (self.end)(RunEnd::Done);
                self.finish(None, Some(LOST));
            }
            Some(RelayNote::Error(w)) => {
                note(&self.ring, &format!("the remote relay refused: {w}"));
                (self.end)(RunEnd::Done);
                self.finish(None, None);
            }
            // 닫기의 kill 이 닿지 않았다(장부는 kill 이 이미 남겼다)
            None if kill => self.finish(None, Some(LOST)),
            None => self.detach(),
        }
    }

    /// `attach` 를 끝까지 읽는다 — 표준 출력은 줄마다 코어로(줄 자르개 · 위치는 실행에 남는다), 표준 오류는 중계 표지만. 끝 표지를 돌려준다(없으면 끊김).
    /// 놓으면([`Run::stop_attach`]) 관이 아직 닫히지 않았어도 곧 끝난다.
    fn follow(&self, rx: &mpsc::Receiver<StreamMsg>) -> Option<RelayNote> {
        let tick = Duration::from_millis(DELTA_MS);
        let mut feed = lock(&self.feed);
        // 표준 오류는 읽기마다 새로 — 끊긴 채널의 반쪽 표지는 뜻이 없다
        let mut err = turn::LineSplitter::new(NOTE_LINE_MAX);
        let mut lines = Vec::new();
        let mut seen = None;
        let mut flushed = Instant::now();
        self.catch_up(&mut feed);
        loop {
            match rx.recv_timeout(tick) {
                Ok(StreamMsg::Out(b)) => {
                    // 줄마다 — 줄 경계(`done`)는 그 줄을 주인에게 넘긴 뒤에 옮긴다(남길 때 본 상태와 같은 자리)
                    let mut rest = &b[..];
                    while !rest.is_empty() {
                        let cut = rest.iter().position(|&x| x == b'\n').map_or(rest.len(), |p| p + 1);
                        let (seg, tail) = rest.split_at(cut);
                        feed.out.push(seg, &mut lines);
                        feed.offset += seg.len() as u64;
                        for l in lines.drain(..) {
                            if let turn::Line::Full(b) = l {
                                self.owner.line(&String::from_utf8_lossy(&b));
                            }
                        }
                        if seg.ends_with(b"\n") {
                            self.done.fetch_max(feed.offset, Ordering::SeqCst);
                        }
                        rest = tail;
                    }
                    self.catch_up(&mut feed);
                }
                Ok(StreamMsg::Err(b)) => {
                    err.push(&b, &mut lines);
                    for l in lines.drain(..) {
                        if let turn::Line::Full(b) = l {
                            if let Some(n) = parse_note(&String::from_utf8_lossy(&b)) {
                                seen = Some(n);
                            }
                        }
                    }
                }
                Ok(StreamMsg::Failed(e)) => {
                    note(&self.ring, &e);
                    return None;
                }
                Ok(StreamMsg::End) | Err(mpsc::RecvTimeoutError::Disconnected) => return seen,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if lock(&self.gate).stopped {
                        return None;
                    }
                }
            }
            if flushed.elapsed() >= tick {
                self.owner.flush();
                flushed = Instant::now();
            }
        }
    }

    /// 다시 읽기가 붙을 때의 끝에 닿았다 — 한 번만 알린다(그 자리에 걸친 줄은 다시 읽기 쪽에 든다).
    fn catch_up(&self, feed: &mut Feed) {
        if feed.upto.is_some_and(|u| feed.offset >= u) {
            feed.upto = None;
            self.owner.caught_up();
        }
    }

    /// 다시 붙은 첫 읽기 — 처음부터(`attach 0` · 중계가 남긴 표지를 걷는다). 길을 못 열면 떼어 둔다(다시 붙기가 읽은 자리에서 잇는다).
    fn replay(self: &Arc<Self>) {
        match self.io().exec_stream(&cmd::attach(&self.dir, 0)) {
            Ok(stream) => self.read_on(stream, false),
            Err(e) => {
                note(&self.ring, &format!("could not follow the remote CLI: {e}"));
                if self.release_reader() {
                    self.finish(None, Some(LOST));
                } else {
                    self.detach();
                }
            }
        }
    }

    /// 다시 붙기 — 네트워크(잠금 밖). `status` 로 실행을 보고 살았거나 끝났으면 그 자리에서 `attach` 를 잇는다.
    fn relink_with(self: &Arc<Self>, io: Arc<dyn RemoteIo>) -> Result<Relinked, String> {
        {
            let mut g = lock(&self.gate);
            if g.finished || g.kill || g.left {
                return Ok(Relinked::Gone);
            }
            if g.reader || !g.detached {
                return Ok(Relinked::Attached);
            }
            g.reader = true;
            g.stopped = false;
            g.stop = None;
        }
        *lock(&self.io) = Arc::clone(&io);
        let status = match io.exec(&cmd::status(&self.dir), EXEC_TIMEOUT) {
            Ok(o) => parse_status(&o.stdout),
            Err(e) => return self.relink_failed(e),
        };
        let Some(status) = status.filter(|s| !matches!(s.state, RunState::Lost | RunState::None)) else {
            // 실행 폴더가 없거나 감독 프로세스가 끝 코드 없이 사라졌다
            self.release_reader();
            note(&self.ring, "the remote CLI disappeared without an exit code");
            (self.end)(RunEnd::Done);
            self.finish(None, Some(LOST));
            return Ok(Relinked::Ended);
        };
        let offset = lock(&self.feed).offset;
        let stream = match io.exec_stream(&cmd::attach(&self.dir, offset)) {
            Ok(s) => s,
            Err(e) => return self.relink_failed(e),
        };
        lock(&self.gate).detached = false;
        // 쓰기 스레드 — 넘긴 번호 뒤의 줄만 다시 올린다
        {
            let (m, cv) = &self.relink;
            let mut r = lock(m);
            r.gen += 1;
            r.acked = status.acked;
            cv.notify_all();
        }
        self.owner.link(true);
        let me = Arc::clone(self);
        std::thread::spawn(move || me.read_on(stream, false));
        Ok(Relinked::Attached)
    }

    fn relink_failed(&self, why: String) -> Result<Relinked, String> {
        if self.release_reader() {
            self.finish(None, Some(LOST));
            return Ok(Relinked::Gone);
        }
        Err(why)
    }
}

/// **`Debug` 를 파생하지 않는다**(인자 · env 글자).
pub(crate) struct RemoteLaunch {
    pub io: Arc<dyn RemoteIo>,
    pub run: RunDir,
    /// 원격 실행 파일 이름(`claude` · `codex`).
    pub cli: &'static str,
    /// 실행 파일 뒤의 인자.
    pub args: Vec<String>,
    /// 원격 POSIX 경로 · 빈 값은 홈.
    pub cwd: String,
    /// `remote_chat::env_body` 글자 — 주인이 지은 그대로 `env` 파일에 쓴다.
    pub env: String,
    /// 띄우기 전에 실행 폴더에 쓰는 0600 파일(홈 기준 경로 · 글자) — Claude `mcp.json`. 지우기는 주인이 한다.
    pub files: Vec<(String, String)>,
    /// 쓰기 스레드가 번호 `n` 의 줄을 쓰기 전에 부른다(답한 권한 요청 기억).
    pub on_write: OnWrite,
    pub adapter: Box<dyn Adapter>,
    pub notices: Vec<Ev>,
    /// 실행이 끝난 모양 — 띄우기 · 끝 스레드가 잠금 밖에서 부른다(몇 번 불릴 수 있다).
    pub end: Box<dyn Fn(RunEnd) + Send + Sync>,
}

/// 로컬 [`super::start`] 와 같은 약속 — 부르는 쪽이 주인 잠금을 쥐고 있고, 스레드들은 그 잠금이 풀린 뒤에야 줄을 반영한다.
/// 명령 글자를 지을 수 없으면 아무것도 하지 않고 돌아간다.
pub(crate) fn start_remote<H: Host>(h: &Arc<H>, st: &mut H::St, proc: ProcId, l: RemoteLaunch) -> Result<(), (&'static str, String)> {
    let start = cmd::start(&l.run, &l.cwd, l.cli, &l.args).map_err(|w| ("bad-launch", format!("the remote launch was refused ({w})")))?;
    let ring = Arc::new(Mutex::new(turn::TailRing::new(turn::STDERR_TAIL)));
    let run = Arc::new(Run {
        io: Mutex::new(l.io),
        dir: l.run,
        gate: Mutex::new(Gate::default()),
        relink: (Mutex::new(Relink::default()), Condvar::new()),
        feed: Mutex::new(Feed { offset: 0, out: turn::LineSplitter::new(STDOUT_LINE_MAX), upto: None }),
        ring: Arc::clone(&ring),
        end: l.end,
        owner: Box::new(HostOwner { h: Arc::clone(h), proc }),
        done: AtomicU64::new(0),
        on_write: l.on_write,
        away: None,
    });
    let (tx, rx) = mpsc::channel::<String>();
    {
        let (run, env, files) = (Arc::clone(&run), l.env, l.files);
        std::thread::spawn(move || launch(&run, &start, &env, &files, rx));
    }
    let mut adapter = l.adapter;
    for line in adapter.handshake() {
        let _ = tx.send(line);
    }
    let core = H::core(st);
    core.id = proc;
    core.status = Status::Starting;
    core.live_turn.clear();
    core.pending.clear();
    core.delta = None;
    core.proc = Some(Proc { job: Body::Remote(run), stdin: tx, adapter, closing: None, stderr: ring, _spot: None });
    for n in l.notices {
        push(&**h, st, n);
    }
    Ok(())
}

/// 다시 붙기 재료 — 주인이 남긴 실행(장부)에 새 주인이 붙는다. **`Debug` 를 파생하지 않는다.**
pub(crate) struct RejoinLaunch {
    pub io: Arc<dyn RemoteIo>,
    pub run: RunDir,
    /// 악수를 걸어 둔(줄은 보내지 않은) 어댑터 — 다시 읽는 동안 내는 stdin 은 주인이 버린다(앞 주인이 이미 보냈다).
    pub adapter: Box<dyn Adapter>,
    /// 붙을 때의 `out` 크기 — 여기까지는 다시 읽기다.
    pub upto: u64,
    /// 넘겼거나 넘길 마지막 inbox 번호(`RunStatus::written`) — 새 쓰기는 그 다음 번호부터.
    pub written: u64,
    pub end: Box<dyn Fn(RunEnd) + Send + Sync>,
    pub on_write: OnWrite,
    /// 이미 끝난 실행을 끝까지 다시 읽는다 — 그 끝의 까닭.
    pub away: Option<&'static str>,
}

/// 다시 붙기 — `out` 을 0 부터 같은 줄 자르개 · 같은 `on_line` 으로 다시 읽어 코어의 꼬리 · 대기 · 어댑터 상태를 세운다. 쓰기 스레드는
/// `written` 다음 번호부터 쓴다. 끝 · 끊김 · 다시 붙기 · 끄기는 [`start_remote`] 의 실행과 같다. 부르는 쪽이 주인 잠금을 쥔다.
pub(crate) fn rejoin_remote<H: Host>(h: &Arc<H>, st: &mut H::St, proc: ProcId, l: RejoinLaunch) {
    let ring = Arc::new(Mutex::new(turn::TailRing::new(turn::STDERR_TAIL)));
    let run = Arc::new(Run {
        io: Mutex::new(l.io),
        dir: l.run,
        gate: Mutex::new(Gate { started: true, reader: true, ..Gate::default() }),
        relink: (Mutex::new(Relink::default()), Condvar::new()),
        feed: Mutex::new(Feed { offset: 0, out: turn::LineSplitter::new(STDOUT_LINE_MAX), upto: Some(l.upto) }),
        ring: Arc::clone(&ring),
        end: l.end,
        owner: Box::new(HostOwner { h: Arc::clone(h), proc }),
        done: AtomicU64::new(l.upto),
        on_write: l.on_write,
        away: l.away,
    });
    let (tx, rx) = mpsc::channel::<String>();
    {
        let (run, written) = (Arc::clone(&run), l.written);
        std::thread::spawn(move || write_inbox(&run, rx, written));
    }
    {
        let run = Arc::clone(&run);
        std::thread::spawn(move || run.replay());
    }
    let core = H::core(st);
    core.id = proc;
    core.status = Status::Starting;
    core.live_turn.clear();
    core.pending.clear();
    core.delta = None;
    core.proc = Some(Proc { job: Body::Remote(run), stdin: tx, adapter: l.adapter, closing: None, stderr: ring, _spot: None });
}

/// 다시 붙기 — **그 세대의** 원격 실행에 새 길로 붙는다. 블로킹 · 주인 잠금 밖에서. 길이 다시 끊기면 `Err`(떼어 둔 채 그대로).
pub(crate) fn reattach<H: Host>(h: &Arc<H>, proc: ProcId, io: Arc<dyn RemoteIo>) -> Result<Relinked, String> {
    let run = {
        let mut st = h.state();
        let core = H::core(&mut st);
        match core.proc.as_ref().filter(|_| core.id == proc).map(|p| &p.job) {
            Some(Body::Remote(r)) => Arc::clone(r),
            _ => return Ok(Relinked::Gone),
        }
    };
    run.relink_with(io)
}

/// 우리가 닫는 까닭이 아직 없을 때만.
fn mark<H: Host>(h: &H, proc: ProcId, reason: &'static str) {
    let mut st = h.state();
    let core = H::core(&mut st);
    if core.id != proc {
        return;
    }
    if let Some(p) = core.proc.as_mut() {
        if p.closing.is_none() {
            p.closing = Some(reason);
        }
    }
}

fn note(ring: &Mutex<turn::TailRing>, line: &str) {
    lock(ring).push(format!("{line}\n").as_bytes());
}

/// 번호 순서 그대로 — 못 쓴 줄은 쥐고 다시 붙기를 기다린다(빈 번호를 건너 넘기면 사람 글 순서가 바뀐다). 그 사이 중계가 넘긴 번호면 다시 올리지 않는다.
/// `written` = 앞 주인이 넘겼거나 넘길 마지막 번호 — 그 다음부터 쓴다(같은 이름을 덮으면 남은 줄이 사라진다).
fn write_inbox(run: &Run, rx: mpsc::Receiver<String>, written: u64) {
    let mut seq = written;
    let mut held: Option<(u64, String)> = None;
    loop {
        let (n, line) = match held.take() {
            Some(x) => x,
            None => match rx.recv() {
                Ok(l) => {
                    seq += 1;
                    (run.on_write)(seq, &l);
                    (seq, l)
                }
                Err(_) => return,
            },
        };
        let (Some(tmp), Some(name)) = (run.dir.inbox_tmp(n), run.dir.inbox_line(n)) else { return };
        let gen = run.relink_gen();
        let io = run.io();
        let wrote = io.write_private(&tmp, format!("{line}\n").as_bytes()).and_then(|()| io.rename(&tmp, &name));
        let Err(e) = wrote else { continue };
        let _ = io.remove(&tmp);
        note(&run.ring, &format!("could not hand a line to the remote CLI: {e}"));
        run.stop_attach();
        match run.wait_relink(gen) {
            None => return,
            Some(acked) if n <= acked => {}
            Some(_) => held = Some((n, line)),
        }
    }
}

fn launch(run: &Arc<Run>, start: &str, env: &str, files: &[(String, String)], rx: mpsc::Receiver<String>) {
    let io = run.io();
    let dir = run.dir.clone();
    // 끝까지 가지 못한 띄우기 — 장부 · 끝 사건을 맞춘다.
    let give_up = |end: RunEnd, why: Option<String>, reason: Option<&'static str>| {
        if let Some(w) = why {
            note(&run.ring, &w);
        }
        (run.end)(end);
        run.finish(None, reason);
    };
    let prepared = [format!("{ROOT}/{}", dir.chat()), dir.dir(), dir.inbox_dir()]
        .iter()
        .try_for_each(|d| io.mkdir_private(d))
        .and_then(|()| if env.is_empty() { Ok(()) } else { io.write_private(&dir.env_file(), env.as_bytes()) })
        .and_then(|()| files.iter().try_for_each(|(path, body)| io.write_private(path, body.as_bytes())));
    if let Err(e) = prepared {
        return give_up(RunEnd::Done, Some(format!("could not prepare the remote run folder: {e}")), (!io.alive()).then_some(LOST));
    }
    {
        let run = Arc::clone(run);
        std::thread::spawn(move || write_inbox(&run, rx, 0));
    }
    if lock(&run.gate).kill {
        return give_up(RunEnd::Done, None, None);
    }
    let started = match io.exec(start, EXEC_TIMEOUT) {
        Ok(o) => o,
        // 원격에서 이미 섰을 수 있다
        Err(e) => return give_up(RunEnd::Unreached, Some(format!("could not start the remote CLI: {e}")), Some(LOST)),
    };
    let status = parse_status(&started.stdout);
    let ok_code = started.code.is_some_and(|c| c == 0 || c == i64::from(START_ALREADY));
    let Some(status) = status.filter(|_| ok_code) else {
        let word = if started.code == Some(i64::from(RELAY_ERROR)) {
            started.stderr.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("relay error").to_string()
        } else {
            format!("the remote relay did not answer (code {:?})", started.code)
        };
        return give_up(RunEnd::Done, Some(word), None);
    };
    // CLI 가 없다 — 화면은 까닭 낱말로 한 줄을 고른다(stderr 꼬리 알림을 내지 않는다)
    if status.state == RunState::Exited && status.exit == Some(127) {
        (run.end)(RunEnd::Done);
        run.finish(Some(127), Some(CLI_MISSING));
        return;
    }
    let mut told = false;
    if status.state == RunState::Exited {
        let why = match status.exit {
            Some(126) => "the remote folder is missing".to_string(),
            Some(125) => "the remote relay could not make its input pipe".to_string(),
            _ => String::new(),
        };
        if !why.is_empty() {
            note(&run.ring, &why);
            told = true;
        }
    }
    let kill_meanwhile = {
        let mut g = lock(&run.gate);
        g.started = true;
        g.reader = true;
        g.kill
    };
    if kill_meanwhile {
        run.kill_now();
    }
    match io.exec_stream(&cmd::attach(&dir, 0)) {
        Ok(stream) => run.read_on(stream, told),
        Err(e) => {
            note(&run.ring, &format!("could not follow the remote CLI: {e}"));
            // CLI 는 원격에서 섰다 — 끝내지 않고 떼어 둔다(다시 붙기가 0 부터 읽는다)
            if run.release_reader() {
                run.finish(None, Some(LOST));
            } else {
                run.detach();
            }
        }
    }
}
