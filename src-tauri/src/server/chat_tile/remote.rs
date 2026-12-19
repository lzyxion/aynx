//! 원격 채팅 타일 — 원격 호스트의 중계(`remote_chat`)가 띄운 CLI 를 채팅 타일로 쥔다. 프로세스 몸은 공용 코어의 `chat_proc::start_remote` 하나.
//!
//! - **세션이 아니다** — 공유 전송로에 핀 하나(`acquire_shared` · DB 터널과 같은 길)를 꽂고 그 위에 SFTP 와 중계 exec 만 얹는다. 셸 · PTY 없음.
//! - 원격 명령 글자는 `remote_chat::cmd` 만 — 이 파일은 `install` · `gc` · `dir_check` 를 부르고 `start` · `attach` · `kill` 은 코어가 부른다.
//! - 네트워크는 채팅 잠금 밖에서만 — 길 빌리기 · 중계 깔기 · 폴더 확인 · 첨부 올리기 · 기록 읽기는 op 가 잠금 앞에서 한다. 띄우기([`spawn`])는 산 길만 본다.
//! - agy 는 원격에 서지 않는다(원격 에이전트 규칙 `agent_args::remote_agent`). 외부 MCP 는 싣지 않는다.
//! - **Aynx MCP 는 그 세대의 채팅 타일 토큰으로**(전문 11) — 길은 전송로마다 앱이 건 `-R` 하나(신호와 같은 포워드 · `Side::mcp_port`).
//!   값은 원격 실행 폴더의 0600 파일(Claude `mcp.json` — `Ready` 뒤 지움 · Codex `env` — 중계가 읽고 지움)과 그 원격 프로세스 환경에만 간다.
//!   **길이 끊기면 [`on_link`] 가 그 세대의 토큰을 맨 먼저 거둔다** — 다시 붙은 실행은 Aynx MCP 없이 돌고(알림 `remote-mcp-off`),
//!   쉬는 때의 사람 보내기가 그 실행을 끄고 같은 대화를 새 세대(새 토큰)로 띄운다([`RENEW`]).
//! - 장부 `<데이터 루트>/chat-tile/remote-runs.json` — 실행 id · 대상 · 폴더만. **토큰 · 포트 칸이 없다.** 원격에 닿지 못한 끝은 `killPending` 으로 남기고
//!   그 호스트에 다음으로 닿는 열기 · 다시 붙기가 kill 한다(그 뒤 `gc`).
//! - **길이 끊기면 끝내지 않는다** — 원격 CLI 는 돌고 항목은 떼어 둔 채(`Side::detached`) 끊김 띠 · 입력 잠금 · 보내기 · 결정 · 제어 거절(`[remote-disconnected]`).
//!   다시 붙기는 사람의 [다시 연결](`chat_tile_connect` · 열기와 같은 SSH 관문)과 자동 하나뿐. **자동은 사람의 열기가 묻지 않고 쓰는 자격만**(키 · ssh-agent ·
//!   열린 볼트의 값 — `SharedCreds::default()`) · 호스트 키 · 비밀번호 · 암호구를 물어야 하면 멈춘다. 헤드리스 위임 규칙(`unattended`)은 쓰지 않는다.
//!   시도는 항목마다 하나(`Side::connecting`) · 읽기는 실행마다 하나(코어의 `Gate::reader`).
//! - **주인이 떠날 때(타일 닫기 · 창 TTL · 모두 닫기 · 종료) 턴이 도는 실행은 남긴다**(권한 답을 기다리는 턴 포함 — [`leave`] · 장부 그대로 · 토큰은
//!   먼저 거둔다) · 쉬는 실행은 끈다. 남길 때 원격에 표지(`orphan`)를 둔다 — 아무도 돌아오지 않은 채 그 턴이 끝나면 중계가 CLI 를 끈다(`out` 은 남는다).
//! - 같은 채팅 id 의 열기(시작 화면의 "실행 중" 줄 포함) · 같은 대화를 다른 채팅 id 로 이어 열기([`take_over`])가 [`readopt`] 로 **다시 붙는다**(`observe.rs`) —
//!   `out` 을 0 부터 다시 읽는 동안만 사람 op 는 `[remote-observing]`, 따라잡으면 보내기 · 중지 · 권한 답이 그대로 된다. 그 실행의 Aynx MCP 는 꺼진 채라
//!   다음 쉬는 보내기가 새 세대로 띄운다([`RENEW`]). 준비 줄을 못 본 실행만 읽기만 폴백(S7 — 턴이 끝나면 끈다 · [`OBSERVED`]).

use std::path::Path;
#[cfg(test)]
use std::sync::atomic::AtomicU64;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::super::chat_proc::remote::{ExecOut, ExecStream, OnWrite, RemoteIo, RemoteLaunch, RunEnd, StreamMsg};
use super::super::chat_proc::remote::Left;
use super::super::chat_proc::{self, ProcId, RejoinLaunch, Relinked, Status};
use super::super::ipc::WireError;
use super::super::log;
use super::super::side_chat::AttachedFile;
use super::{cli_name, fail, launch, lock, ChatTile, State, TABLE};
use crate::remote_chat::{self, cmd, parse_status, RunDir, RunState, TurnEnd, RELAY_ERROR};
use crate::side_chat::{Cli, Decision, Ev, UserImage};
use crate::ssh::open::{acquire_shared, DeathHook, SharedCreds, SharedLease};
use crate::ssh::{AdhocTarget, HostKeyDecision, SessionHandle, SshOpenError};

const EXEC_TIMEOUT: Duration = Duration::from_secs(20);
const GC_TIMEOUT: Duration = Duration::from_secs(60);
const STREAM_OPEN_TIMEOUT: Duration = Duration::from_secs(20);
/// 남은 kill — 중계가 TERM 뒤 5초 · KILL 뒤 2초까지 기다린다.
const KILL_TIMEOUT: Duration = Duration::from_secs(30);
/// 다시 붙은 실행을 새 토큰으로 다시 띄우려고 끈 까닭 — 화면은 끝 줄을 그리지 않는다.
pub(super) const RENEW: &str = "mcp-renew";
/// 다시 붙었지만 그 실행의 Aynx MCP 는 꺼진 채다 — 다음 보내기가 다시 띄운다.
pub(super) const MCP_OFF_NOTICE: &str = "remote-mcp-off";
/// 읽기만 폴백을 끝내려고 끈 · 이미 끝난 실행을 다시 읽은 끝의 까닭 — 화면은 끝 줄을 그리지 않는다(다음 보내기가 같은 대화를 잇는다).
pub(super) const OBSERVED: &str = "remote-observed";
/// 읽기만 폴백이 따라잡았다 — 턴이 끝나면 보낼 수 있다.
const OBSERVING_NOTICE: &str = "remote-observing";
/// 읽기만 폴백의 실행이 사람의 답을 기다린다 — 답할 길이 없어 끈다.
const OBSERVE_ASK_NOTICE: &str = "remote-observe-ask";
/// 열기가 다시 붙기의 다시 읽기를 기다리는 시한 — 넘으면 그때까지의 꼬리로 답한다(창은 번호 틈에서 다시 맞춘다).
const REPLAY_WAIT: Duration = Duration::from_secs(20);
/// 모두 닫기 · 종료가 남긴 실행의 표지를 기다리는 시한(전부 합쳐).
pub(super) const MARK_WAIT: Duration = Duration::from_secs(8);
/// 장부에 적는 답한 요청 — 실행마다 최근 것만.
const ANSWERED_MAX: usize = 64;
/// 자동 다시 붙기의 간격(초) — 다 쓰면 [`BACKOFF_LAST`] 마다(항목이 사는 동안).
const BACKOFF: [u64; 4] = [2, 5, 15, 30];
const BACKOFF_LAST: u64 = 60;
/// 사람의 [다시 연결] 이 도는 자동 시도를 기다리는 시한.
const CONNECT_WAIT: Duration = Duration::from_secs(60);
/// 원격 첨부 자리 — 터미널 타일의 첨부와 같은 뿌리(같은 30일 정리)이고 채팅마다 한 칸.
const ATTACH_ROOT: &str = ".aynx/attachments";
const LEDGER: &str = "remote-runs.json";

/// 터미널 `open_ssh` 의 같은 이름 칸과 같은 뜻(**`Debug` 없음**).
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct SshGate {
    #[serde(default)]
    host_key_decision: Option<HostKeyDecision>,
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    passphrase: Option<String>,
    #[serde(default)]
    passphrase_for: Option<String>,
    #[serde(default)]
    declined_keys: Option<Vec<String>>,
}

impl SshGate {
    pub(super) fn creds(self) -> SharedCreds {
        SharedCreds {
            host_key_decision: self.host_key_decision,
            password: self.password,
            passphrase: self.passphrase.map(zeroize::Zeroizing::new),
            passphrase_for: self.passphrase_for,
            declined_keys: self.declined_keys.unwrap_or_default(),
            unattended: None,
        }
    }
}

#[derive(Clone)]
pub(super) struct Target {
    pub(super) alias: String,
    pub(super) adhoc: Option<AdhocTarget>,
}

impl Target {
    fn same(&self, o: &Target) -> bool {
        let k = |t: &Target| t.adhoc.as_ref().map(|a| (a.host.trim().to_ascii_lowercase(), a.user.clone(), a.port));
        self.alias.trim().eq_ignore_ascii_case(o.alias.trim()) && k(self) == k(o)
    }
}

/// [`State::remote`] — 대상 · 지금 길 · 원격 홈 · 끊김. 화면에 싣는 것은 별칭 · 길의 생사 · 끊김뿐이다.
#[derive(Clone)]
pub(super) struct Side {
    pub(super) target: Target,
    link: Option<Arc<dyn RemoteIo>>,
    home: String,
    /// 지금 길의 `-R` 원격 포트 — 전송로마다 다를 수 있어 띄울 때마다 이 값으로 MCP 설정을 짓는다.
    mcp_port: Option<u16>,
    /// 지금 세대의 Claude `mcp.json`(홈 기준) — `Ready` · 끝에서 지운다.
    mcp_file: Option<String>,
    /// 지금 세대의 토큰을 끊김이 거뒀다 — 쉬는 때의 다음 보내기가 다시 띄운다.
    mcp_off: bool,
    /// 원격 실행은 도는데 읽기가 끊겼다(ms) — 끊김 띠 · 입력 잠금 · 사람 op 거절.
    detached: Option<u64>,
    /// 다시 붙는 중 — 사람 · 자동 합쳐 하나뿐.
    connecting: bool,
    /// 자동 다시 붙기가 사람의 답을 기다린다(멈춤) — 사람의 [다시 연결] 만 남는다.
    auto_stopped: bool,
    /// 끊길 때마다 +1 — 옛 자동 시도는 물러난다.
    auto_gen: u64,
    /// 연 쪽의 런타임 — 끊김은 런타임 밖 읽기 스레드가 알리니 자동 다시 붙기는 이것에 들어가서 SSH 를 연다.
    rt: Option<tokio::runtime::Handle>,
    /// 남은 실행에 다시 붙는 중([`readopt`]) — 따라잡으면 지운다(읽기만 폴백은 프로세스가 끝날 때).
    watch: Option<Watch>,
    /// 지금 실행의 id(장부 열쇠 — 비밀 아님) · 장부에 적은 대화.
    run: Option<String>,
    run_conv: Option<String>,
    /// 지금 실행에 몇 번째로 다시 붙었나 — 새 요청 id 의 칸([`crate::side_chat::rejoin_seq`]).
    generation: u32,
}

/// 다시 붙기의 두 때 — 다시 읽기(창 · 알림 · 다리에 내지 않는다 · 사람 op 거절) · 읽기만 폴백(상태를 세우지 못했다).
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Watch {
    Replay,
    Observe,
}

/// 같은 자리 — 둘 다 이 PC 거나 같은 호스트.
pub(super) fn same_place(a: Option<&Side>, b: Option<&Side>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.target.same(&y.target),
        _ => false,
    }
}

impl Side {
    fn new(target: Target, link: Arc<dyn RemoteIo>, home: String) -> Side {
        let rt = tokio::runtime::Handle::try_current().ok();
        let mcp_port = forward_port(&*link);
        Side {
            target,
            link: Some(link),
            home,
            mcp_port,
            mcp_file: None,
            mcp_off: false,
            detached: None,
            connecting: false,
            auto_stopped: false,
            auto_gen: 0,
            rt,
            watch: None,
            run: None,
            run_conv: None,
            generation: 0,
        }
    }

    pub(super) fn view(&self) -> Value {
        json!({ "host": self.target.alias, "link": self.link.as_ref().is_some_and(|l| l.alive()), "detached": self.detached.is_some() })
    }

    pub(super) fn detached(&self) -> bool {
        self.detached.is_some()
    }

    /// 떼어진 채 자동 다시 붙기가 멈췄다 — 사람만 다시 붙일 수 있다.
    pub(super) fn parked(&self) -> bool {
        self.detached.is_some() && self.auto_stopped
    }

    /// 다시 붙은 실행이 Aynx MCP 없이 돈다 — 쉬는 때의 다음 보내기가 다시 띄운다.
    pub(super) fn mcp_off(&self) -> bool {
        self.mcp_off && self.detached.is_none()
    }

    /// 다시 읽는 중이거나 읽기만 폴백 — 사람 op 는 받지 않는다.
    pub(super) fn observing(&self) -> bool {
        self.watch.is_some()
    }

    /// 다시 붙기의 다시 읽기 — 그 사건은 이미 지난 일이라 창 · 알림 · 다리에 내지 않는다.
    pub(super) fn replaying(&self) -> bool {
        self.watch == Some(Watch::Replay)
    }

    /// 읽기만 폴백 — [중지]는 실행을 끈다.
    pub(super) fn watching(&self) -> bool {
        self.watch == Some(Watch::Observe)
    }
}

pub(super) fn lost() -> WireError {
    fail("remote-disconnected", "the connection to the remote host is down")
}

pub(super) fn observing() -> WireError {
    fail("remote-observing", "catching up with the remote run — try again in a moment")
}

/// 길 빌리기의 실패 — `human` = 사람의 답(호스트 키 · 비밀번호 · 암호구 · 인증)이 있어야 한다.
pub(super) struct LinkErr {
    pub(super) wire: WireError,
    pub(super) human: bool,
}

impl From<LinkErr> for WireError {
    fn from(e: LinkErr) -> WireError {
        e.wire
    }
}

fn net(wire: WireError) -> LinkErr {
    LinkErr { wire, human: false }
}

/// 원격 에이전트 규칙 그대로 — agy 는 원격에 서지 않는다.
pub(super) fn cli_ok(cli: Cli) -> Result<(), WireError> {
    if !crate::agent_args::remote_agent(cli_name(cli)) {
        return Err(fail("bad-cli", "this CLI cannot run on a remote host"));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// 길 — 공유 전송로 핀
// ---------------------------------------------------------------------------

/// 공유 전송로 위의 SFTP · exec. 이 PC 의 스레드(코어 · op 블로킹 풀)에서 런타임 손잡이로 기다린다 — 비동기 문맥에서 부르지 않는다.
struct Shared {
    rt: tokio::runtime::Handle,
    handle: SessionHandle,
    dead: Arc<AtomicBool>,
    lease: Mutex<Option<SharedLease>>,
    sftp: Mutex<Option<Arc<russh_sftp::client::SftpSession>>>,
    mcp_port: Option<u16>,
}

impl Shared {
    fn sftp(&self) -> Result<Arc<russh_sftp::client::SftpSession>, String> {
        if !self.alive() {
            return Err("the connection is down".into());
        }
        let mut s = lock(&self.sftp);
        if let Some(x) = s.as_ref() {
            return Ok(Arc::clone(x));
        }
        let x = Arc::new(self.rt.block_on(crate::sftp::open_sftp_on(&self.handle))?);
        *s = Some(Arc::clone(&x));
        Ok(x)
    }
}

fn perms(mode: u32) -> russh_sftp::protocol::FileAttributes {
    russh_sftp::protocol::FileAttributes { permissions: Some(mode), ..Default::default() }
}

impl RemoteIo for Shared {
    fn exec(&self, command: &str, timeout: Duration) -> Result<ExecOut, String> {
        if !self.alive() {
            return Err("the connection is down".into());
        }
        let o = self.rt.block_on(crate::ssh::run_exec_direct(Arc::clone(&self.handle), command.to_string(), timeout, Arc::new(AtomicBool::new(false))));
        if let Some(e) = o.error {
            return Err(e);
        }
        if o.timed_out {
            return Err("the remote host did not answer in time".into());
        }
        Ok(ExecOut { code: o.exit_code, stdout: o.stdout, stderr: o.stderr })
    }

    fn exec_stream(&self, command: &str) -> Result<ExecStream, String> {
        if !self.alive() {
            return Err("the connection is down".into());
        }
        let (tx, rx) = mpsc::channel();
        let stop = Arc::new(AtomicBool::new(false));
        let (flag, dead, handle, command) = (Arc::clone(&stop), Arc::clone(&self.dead), Arc::clone(&self.handle), command.to_string());
        self.rt.spawn(async move {
            let out = tx.clone();
            let end = crate::ssh::run_exec_stream_direct(
                handle,
                command,
                STREAM_OPEN_TIMEOUT,
                move || flag.load(Ordering::SeqCst) || dead.load(Ordering::SeqCst),
                move |err, b| {
                    let _ = out.send(if err { StreamMsg::Err(b.to_vec()) } else { StreamMsg::Out(b.to_vec()) });
                },
            )
            .await;
            let _ = tx.send(match end {
                crate::ssh::StreamEnd::Failed(e) => StreamMsg::Failed(e),
                crate::ssh::StreamEnd::Closed | crate::ssh::StreamEnd::Stopped => StreamMsg::End,
            });
        });
        Ok(ExecStream { rx, stop: Box::new(move || stop.store(true, Ordering::SeqCst)) })
    }

    fn mkdir_private(&self, path: &str) -> Result<(), String> {
        let s = self.sftp()?;
        self.rt.block_on(async {
            match s.create_dir(path).await {
                Ok(()) => {
                    let _ = s.set_metadata(path, perms(0o700)).await;
                    Ok(())
                }
                Err(e) => match s.metadata(path).await {
                    Ok(m) if m.is_dir() => Ok(()),
                    _ => Err(e.to_string()),
                },
            }
        })
    }

    fn write_private(&self, path: &str, bytes: &[u8]) -> Result<(), String> {
        use russh_sftp::protocol::OpenFlags;
        use tokio::io::AsyncWriteExt;
        let s = self.sftp()?;
        self.rt.block_on(async {
            let mut f = s
                .open_with_flags_and_attributes(path, OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE, perms(0o600))
                .await
                .map_err(|e| e.to_string())?;
            f.write_all(bytes).await.map_err(|e| e.to_string())?;
            f.flush().await.map_err(|e| e.to_string())?;
            f.shutdown().await.map_err(|e| e.to_string())
        })
    }

    fn rename(&self, from: &str, to: &str) -> Result<(), String> {
        let s = self.sftp()?;
        self.rt.block_on(async {
            if s.rename(from, to).await.is_ok() {
                return Ok(());
            }
            // SFTP v3 rename 은 이미 있는 대상을 거절한다(OpenSSH).
            let _ = s.remove_file(to).await;
            s.rename(from, to).await.map_err(|e| e.to_string())
        })
    }

    fn remove(&self, path: &str) -> Result<(), String> {
        let s = self.sftp()?;
        self.rt.block_on(s.remove_file(path)).map_err(|e| e.to_string())
    }

    fn read_range(&self, path: &str, from: u64, max: u64) -> Result<Vec<u8>, String> {
        use tokio::io::{AsyncReadExt, AsyncSeekExt};
        let s = self.sftp()?;
        self.rt.block_on(async {
            let mut f = s.open(path).await.map_err(|e| e.to_string())?;
            if from > 0 {
                f.seek(std::io::SeekFrom::Start(from)).await.map_err(|e| e.to_string())?;
            }
            let mut out = Vec::new();
            f.take(max).read_to_end(&mut out).await.map_err(|e| e.to_string())?;
            Ok(out)
        })
    }

    fn read_tail(&self, path: &str, max: u64) -> Result<(Vec<u8>, bool), String> {
        use tokio::io::{AsyncReadExt, AsyncSeekExt};
        let s = self.sftp()?;
        self.rt.block_on(async {
            // 하위 에이전트의 출력 파일은 대화 기록을 잇는 링크일 수 있다 — 따라가지 않는다
            let m = s.symlink_metadata(path).await.map_err(|e| e.to_string())?;
            if !m.file_type().is_file() {
                return Err("not a plain file".into());
            }
            let start = m.len().saturating_sub(max);
            let mut f = s.open(path).await.map_err(|e| e.to_string())?;
            if start > 0 {
                f.seek(std::io::SeekFrom::Start(start)).await.map_err(|e| e.to_string())?;
            }
            let mut out = Vec::new();
            f.take(max).read_to_end(&mut out).await.map_err(|e| e.to_string())?;
            Ok((out, start > 0))
        })
    }

    fn home(&self) -> Result<String, String> {
        let s = self.sftp()?;
        self.rt.block_on(s.canonicalize(".")).map_err(|e| e.to_string())
    }

    fn alive(&self) -> bool {
        !self.dead.load(Ordering::SeqCst) && lock(&self.lease).as_ref().is_some_and(|l| !l.is_dead())
    }

    fn session(&self) -> Option<SessionHandle> {
        self.alive().then(|| Arc::clone(&self.handle))
    }

    fn mcp_port(&self) -> Option<u16> {
        self.mcp_port
    }
}

impl Drop for Shared {
    fn drop(&mut self) {
        if let Some(l) = lock(&self.lease).take() {
            // 앱이 건 `-R` 에서 이 핀을 뺀다(마지막이면 포워드도 멈춘다) — 멈춤이 런타임 태스크를 띄운다
            let _rt = self.rt.enter();
            crate::port_forward::stop_session_forwards(l.id());
            self.rt.spawn(l.release());
        }
    }
}

#[cfg(test)]
static TEST_IO: Mutex<Option<Arc<dyn RemoteIo>>> = Mutex::new(None);
/// 시험 — 길 빌리기가 사람의 답을 요구한다.
#[cfg(test)]
static TEST_HUMAN: AtomicBool = AtomicBool::new(false);
/// 시험 — 자동 다시 붙기 간격의 "초" 를 ms 로(0 = 실제 초).
#[cfg(test)]
static TEST_BACKOFF_MS: AtomicU64 = AtomicU64::new(0);

/// 시험 — 원격 길 대신 쓸 것(`remote_chat::tests_io::ShIo`).
#[cfg(test)]
pub(crate) fn set_io_for_test(io: Option<Arc<dyn RemoteIo>>) {
    *lock(&TEST_IO) = io;
}

#[cfg(test)]
pub(crate) fn set_needs_human_for_test(on: bool) {
    TEST_HUMAN.store(on, Ordering::SeqCst);
}

#[cfg(test)]
pub(crate) fn set_backoff_ms_for_test(ms: u64) {
    TEST_BACKOFF_MS.store(ms, Ordering::SeqCst);
}

/// 시험은 가짜 CLI 의 MCP 포트를 원격 `-R` 포트로 본다.
fn forward_port(io: &dyn RemoteIo) -> Option<u16> {
    #[cfg(test)]
    if let Some(f) = lock(&super::FAKE).as_ref() {
        return f.mcp_port;
    }
    io.mcp_port()
}

fn backoff(attempt: usize) -> Duration {
    let s = BACKOFF.get(attempt).copied().unwrap_or(BACKOFF_LAST);
    #[cfg(test)]
    if let ms @ 1.. = TEST_BACKOFF_MS.load(Ordering::SeqCst) {
        return Duration::from_millis(s * ms);
    }
    Duration::from_secs(s)
}

/// 사람이 답해야 넘어가는 거절(호스트 키 · 비밀번호 · 암호구 · 인증) — 다시 해도 같은 물음이 온다.
fn asks_human(e: &SshOpenError) -> bool {
    !matches!(e, SshOpenError::Other { .. })
}

/// 블로킹 — 채팅 잠금 밖에서. 사람의 답이 필요하면 `ssh-open` 오류(관문 JSON)를 그대로 돌려준다.
fn connect(t: &Target, creds: SharedCreds) -> Result<Arc<dyn RemoteIo>, LinkErr> {
    #[cfg(test)]
    if let Some(io) = lock(&TEST_IO).clone() {
        if TEST_HUMAN.load(Ordering::SeqCst) {
            return Err(LinkErr { wire: WireError::new(crate::server::sessions::SSH_OPEN, r#"{"kind":"password_required"}"#), human: true });
        }
        return if io.alive() { Ok(io) } else { Err(net(lost())) };
    }
    let rt = tokio::runtime::Handle::try_current().map_err(|_| net(lost()))?;
    let dead = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&dead);
    let hook: DeathHook = Box::new(move |_| flag.store(true, Ordering::SeqCst));
    let lease = rt.block_on(acquire_shared(&t.alias, t.adhoc.as_ref(), creds, Some(hook))).map_err(|e| LinkErr {
        human: asks_human(&e),
        wire: WireError::new(crate::server::sessions::SSH_OPEN, serde_json::to_string(&e).unwrap_or_else(|_| "{}".into())),
    })?;
    let handle = Arc::clone(lease.handle());
    let mcp_port = mcp_forward(&rt, &lease, &t.alias);
    Ok(Arc::new(Shared { rt, handle, dead, lease: Mutex::new(Some(lease)), sftp: Mutex::new(None), mcp_port }))
}

/// 신호와 같은 `-R`(전송로마다 하나 · 양쪽 끝 루프백 · 같은 리스너의 `/mcp`) — 쓰는 쪽은 이 핀. 서버가 포워딩을 막으면 `None`(Aynx MCP 없이 띄운다).
fn mcp_forward(rt: &tokio::runtime::Handle, lease: &SharedLease, alias: &str) -> Option<u16> {
    let local = super::super::hub::signal_port()?;
    let asked = crate::port_forward::ensure_agent_signal_forward(Arc::clone(lease.handle()), lease.transport_id(), lease.id(), local);
    match rt.block_on(asked) {
        Ok(p) => Some(p),
        Err(e) => {
            log::line(format!("chat tile — no remote forward on {alias}, Aynx MCP stays off ({e})"));
            None
        }
    }
}

/// 길마다 한 번 — 중계를 이 판으로 깔고(같은 판이면 그대로) 장부의 남은 kill 을 치른 뒤 묵은 실행을 걷는다. 첨부 자리도 지금 만든다
/// (없으면 Claude `--add-dir` 가 실패한다).
fn prepare(io: &dyn RemoteIo, t: &Target) -> Result<String, WireError> {
    let o = io.exec(&cmd::install(), EXEC_TIMEOUT).map_err(|_| lost())?;
    if o.code != Some(0) {
        return Err(fail("remote-relay", "could not install the chat relay on the remote host"));
    }
    // 걷기는 덤이다 — 실패해도 띄우기를 막지 않는다
    sweep_pending(io, t);
    sweep_stale(io, t);
    let _ = io.exec(&cmd::gc(), GC_TIMEOUT);
    let home = io.home().map_err(|_| lost())?;
    for d in [".aynx", ATTACH_ROOT] {
        io.mkdir_private(d).map_err(|_| fail("remote-attach-dir", "could not prepare the attachment folder on the remote host"))?;
    }
    Ok(home.trim_end_matches('/').to_string())
}

fn open_side(t: Target, creds: SharedCreds) -> Result<Side, LinkErr> {
    let io = connect(&t, creds)?;
    let home = prepare(&*io, &t).map_err(net)?;
    Ok(Side::new(t, io, home))
}

/// 열기 — 길을 빌리고 중계를 깐다. 블로킹 · 잠금 밖.
pub(super) fn open_link(t: Target, creds: SharedCreds) -> Result<Side, WireError> {
    Ok(open_side(t, creds)?)
}

/// 열기 · 다시 붙기가 다시 빌린 길로 갈음한다 — 산 길이 있으면 그대로. 끊김 상태는 남긴다(풀기는 코어의 다시 붙음만).
pub(super) fn refresh(st: &mut State, fresh: Side) {
    match st.remote.as_mut() {
        Some(s) if s.link.as_ref().is_some_and(|l| l.alive()) => {}
        Some(s) => {
            s.link = fresh.link;
            s.home = fresh.home;
            s.mcp_port = fresh.mcp_port;
        }
        None => st.remote = Some(fresh),
    }
}

/// 산 길과 원격 홈.
pub(super) type Link = (Arc<dyn RemoteIo>, String);

/// 보내기 전 — 끊긴 길이면 기본 자격으로 다시 빌린다(사람의 답이 필요하면 `ssh-open`). 원격 항목이 아니면 `None`. 블로킹 · 잠금 밖.
/// 떼어 둔 실행이면 `[remote-disconnected]` — 다시 붙기는 [`reconnect`] 만 한다.
pub(super) fn ensure(chat: &ChatTile) -> Result<Option<Link>, WireError> {
    let target = {
        let st = lock(&chat.st);
        let Some(side) = st.remote.as_ref() else { return Ok(None) };
        if side.detached() {
            return Err(lost());
        }
        if let Some(l) = side.link.clone().filter(|l| l.alive()) {
            return Ok(Some((l, side.home.clone())));
        }
        side.target.clone()
    };
    let fresh = open_link(target, SharedCreds::default())?;
    let mut st = lock(&chat.st);
    refresh(&mut st, fresh);
    let side = st.remote.as_ref().ok_or_else(lost)?;
    let link = side.link.clone().ok_or_else(lost)?;
    Ok(Some((link, side.home.clone())))
}

/// 원격 폴더 확인 — 실제 경로(`pwd`). 빈 값은 홈. 블로킹 · 잠금 밖.
pub(super) fn dir(side: &Side, cwd: &str) -> Result<String, WireError> {
    let io = side.link.as_ref().ok_or_else(lost)?;
    let c = cmd::dir_check(cwd).map_err(|_| fail("bad-cwd", "the remote folder is not usable"))?;
    let o = io.exec(&c, EXEC_TIMEOUT).map_err(|_| lost())?;
    let p = o.stdout.lines().next().unwrap_or("").trim_end_matches('\r');
    if o.code != Some(0) || !p.starts_with('/') || p.chars().any(char::is_control) {
        return Err(fail(super::FOLDER_MISSING, "the remote folder does not exist"));
    }
    Ok(p.to_string())
}

/// 이어 갈 대화의 기록된 폴더 — 원격 대화 목록과 같은 찾기 · 같은 검증(캐시 없음). 블로킹 · 잠금 밖.
pub(super) fn resume_dir(side: &Side, chat: &str, cli: Cli, conv: &str) -> Result<String, WireError> {
    let t = crate::agent_sessions::listed_target(cli_name(cli)).map_err(|_| fail("bad-cli", "unknown chat tile CLI"))?;
    let found = with_session(side, |h| crate::agent_sessions_remote::conversation_on(h, t, conv))?
        .map_err(|e| fail("remote-read", e))?;
    let Some((_, cwd)) = found else {
        return Err(fail("conversation-not-found", "that conversation was not found on the remote host"));
    };
    if busy_elsewhere(chat, cli, conv, &side.target) {
        return Err(fail("conversation-busy", "this conversation is open in another chat tile"));
    }
    dir(side, &cwd)
}

/// 같은 호스트 · 같은 대화를 쥔 다른 원격 항목 — 원격 대화는 이 PC 의 대화 장부에 없다.
fn busy_elsewhere(chat: &str, cli: Cli, conv: &str, t: &Target) -> bool {
    let chats: Vec<Arc<ChatTile>> = lock(&TABLE).chats.values().cloned().collect();
    chats.iter().filter(|c| c.id != chat).any(|c| {
        let st = lock(&c.st);
        st.cli == cli
            && st.remote.as_ref().is_some_and(|s| s.target.same(t))
            && [&st.conversation, &st.conv_seen].into_iter().flatten().any(|x| x.eq_ignore_ascii_case(conv))
    })
}

fn with_session<R, F>(side: &Side, f: impl FnOnce(SessionHandle) -> F) -> Result<R, WireError>
where
    F: std::future::Future<Output = R>,
{
    let h = side.link.as_ref().and_then(|l| l.session()).ok_or_else(lost)?;
    let rt = tokio::runtime::Handle::try_current().map_err(|_| lost())?;
    Ok(rt.block_on(f(h)))
}

/// 셸 작업 출력 꼬리(원격 Claude 출력 파일) — 지금 붙은 길로만 읽는다(당김 op 가 1초마다 부르니 새로 붙지 않는다). 블로킹 · 잠금 밖.
pub(super) fn task_tail(side: &Side, path: &str, max: u64) -> Result<(Vec<u8>, bool), WireError> {
    let io = side.link.as_ref().filter(|l| l.alive()).ok_or_else(lost)?;
    io.read_tail(path, max).map_err(|_| super::task_output::no_output())
}

/// 기록 한 쪽 — 이 항목이 쥔 대화만(화면이 넘긴 경로 · id 는 받지 않는다). 되감은 기록은 로컬과 같은 규칙으로([`super::record`]).
/// 본문은 화면으로만 간다. 블로킹 · 잠금 밖.
pub(super) fn transcript(chat: &ChatTile, before: Option<u64>, limit: Option<usize>) -> Result<Value, WireError> {
    let (side, cli, conv) = {
        let st = lock(&chat.st);
        let side = st.remote.clone().ok_or_else(|| fail("not-remote", "this chat tile is not on a remote host"))?;
        let conv = st.conv_seen.clone().or_else(|| st.conversation.clone());
        (side, st.cli, conv)
    };
    let Some(conv) = conv else { return Ok(json!(null)) };
    let io = match side.link.filter(|l| l.alive()) {
        Some(l) => l,
        None => open_link(side.target, SharedCreds::default())?.link.ok_or_else(lost)?,
    };
    let page = super::record::page(&*io, cli, &conv, before, limit)?;
    serde_json::to_value(page).map_err(|e| fail("remote-read", e.to_string()))
}

// ---------------------------------------------------------------------------
// 첨부 — 원격 첨부 자리로 올린다
// ---------------------------------------------------------------------------

/// 서버가 다시 본 파일만 올린다 — 꼬리표에는 원격 경로가 실린다. Codex 그림은 원격 경로로(`localImage`) · Claude 그림은 본문에 그대로(base64).
/// 블로킹 · 잠금 밖.
pub(super) fn upload(
    io: &dyn RemoteIo,
    home: &str,
    chat: &str,
    cli: Cli,
    images: &mut [UserImage],
    files: &[AttachedFile],
) -> Result<Vec<AttachedFile>, WireError> {
    let put = |local: &str| -> Result<String, WireError> {
        let bad = || fail("file-upload", "an attachment could not be uploaded to the remote host");
        let name = Path::new(local).file_name().map(|n| n.to_string_lossy().into_owned()).ok_or_else(bad)?;
        if name.contains('/') || name.chars().any(char::is_control) {
            return Err(bad());
        }
        let bytes = std::fs::read(local).map_err(|_| fail("file-missing", "an attached file could not be read"))?;
        let uuid = crate::orchestration::spawn::new_uuid().ok_or_else(|| fail("uuid", "no randomness"))?;
        let chat_dir = format!("{ATTACH_ROOT}/{chat}");
        let dir = format!("{chat_dir}/{uuid}");
        for d in [chat_dir.as_str(), dir.as_str()] {
            io.mkdir_private(d).map_err(|_| bad())?;
        }
        let rel = format!("{dir}/{name}");
        io.write_private(&rel, &bytes).map_err(|_| bad())?;
        Ok(format!("{home}/{rel}"))
    };
    if cli == Cli::Codex {
        for im in images.iter_mut() {
            im.path = put(&im.path)?;
        }
    }
    files.iter().map(|f| put(f.path()).map(AttachedFile::uploaded)).collect()
}

/// Claude `--add-dir` — 원격 첨부 자리(절대 경로).
fn attach_dir(home: &str) -> Option<String> {
    (!home.is_empty()).then(|| format!("{home}/{ATTACH_ROOT}"))
}

// ---------------------------------------------------------------------------
// 띄우기 · 장부
// ---------------------------------------------------------------------------

/// `spawn` 에서만 — 채팅 잠금 안이라 네트워크를 쓰지 않는다(산 길만 본다). 실패면 장부도 그대로다.
/// Aynx MCP 는 지금 길의 `-R` 포트로 짓는다 — 실패한 띄우기의 토큰은 부르는 쪽이 거둔다.
pub(super) fn spawn(chat: &Arc<ChatTile>, st: &mut State, proc: ProcId) -> Result<(), WireError> {
    let side = st.remote.as_ref().ok_or_else(lost)?;
    let io = side.link.clone().filter(|l| l.alive()).ok_or_else(lost)?;
    let target = side.target.clone();
    let run_id = remote_chat::new_run_id().map_err(|e| fail("uuid", e))?;
    let run = RunDir::new(&chat.id, &run_id).ok_or_else(|| fail("bad-chat", "invalid chat tile id"))?;
    let mcp = side.mcp_port.filter(|_| !side.home.is_empty()).map(|port| launch::RemoteMcp { port, config: format!("{}/{}", side.home, run.mcp_file()) });
    let p = launch::prepare_remote(&chat.id, st, proc, attach_dir(&side.home).as_deref(), mcp)?;
    let mcp_file = p.mcp_json.is_some().then(|| run.mcp_file());
    let files: Vec<(String, String)> = mcp_file.clone().zip(p.mcp_json).into_iter().collect();
    let row = Row {
        chat: chat.id.clone(),
        alias: target.alias.clone(),
        adhoc: target.adhoc.clone(),
        run_id: run_id.clone(),
        cli: cli_name(st.cli).to_string(),
        conv: p.conv.clone(),
        cwd: st.cwd.clone(),
        created_at: crate::agent_signal::now_ms(),
        kill_pending: false,
        rejoins: 0,
        answered: Vec::new(),
        mcp: p.aynx,
        run_chat: None,
    };
    let conv = row.conv.clone();
    ledger_edit(|f| {
        f.runs.retain(|r| !(r.chat == row.chat && r.run_id == row.run_id));
        f.runs.push(row);
    });
    let (c, r) = (chat.id.clone(), run_id.clone());
    let l = RemoteLaunch {
        io,
        run,
        cli: p.cli,
        args: p.args,
        cwd: st.cwd.clone(),
        env: p.env,
        files,
        adapter: p.adapter,
        notices: p.notices,
        end: Box::new(move |e| ledger_end(&c, &r, e)),
        on_write: answer_note(&run_id, st.cli),
    };
    chat_proc::start_remote(chat, st, proc, l).map_err(|(w, m)| {
        ledger_end(&chat.id, &run_id, RunEnd::Done);
        fail(w, m)
    })?;
    if let Some(side) = st.remote.as_mut() {
        side.mcp_file = mcp_file;
        side.mcp_off = false;
        side.run = Some(run_id);
        side.run_conv = conv;
        side.generation = 0;
    }
    Ok(())
}

/// 쓰기 스레드가 줄을 넘기기 전 — 앱이 답한 권한 · 질문의 id 를 그 inbox 번호와 함께 장부에 적는다(답은 `out` 에 남지 않는다).
fn answer_note(run: &str, cli: Cli) -> OnWrite {
    let run = run.to_string();
    Box::new(move |seq, line| {
        let id = match cli {
            Cli::Claude => crate::side_chat::claude::answered_request(line),
            Cli::Codex => crate::side_chat::codex::answered_request(line),
            Cli::Agy => None,
        };
        let Some((id, decision)) = id else { return };
        let allow = decision == Decision::Allow;
        ledger_edit(|f| {
            if let Some(r) = f.runs.iter_mut().find(|r| r.run_id == run) {
                r.answered.push(Answered { id, seq, allow });
                let over = r.answered.len().saturating_sub(ANSWERED_MAX);
                r.answered.drain(..over);
            }
        });
    })
}

/// 턴이 선 뒤 — 장부의 대화를 맞춘다(Codex 새 대화는 띄울 때 모른다 · 다른 채팅 id 의 이어 열기가 이것으로 찾는다).
pub(super) fn note_conv(st: &mut State) {
    let conv = st.conversation.clone().or_else(|| st.conv_seen.clone());
    let Some(side) = st.remote.as_mut() else { return };
    let Some(run) = side.run.clone() else { return };
    if conv.is_none() || side.run_conv == conv {
        return;
    }
    side.run_conv = conv.clone();
    ledger_edit(|f| f.runs.iter_mut().filter(|r| r.run_id == run).for_each(|r| r.conv = conv.clone()));
}

/// CLI 가 준비됐다 — `--mcp-config` 를 읽었으니 그 파일을 지운다(전문 11). 네트워크는 잠금 밖 스레드에서.
pub(super) fn ready(st: &mut State) {
    drop_mcp_file(st);
}

fn drop_mcp_file(st: &mut State) {
    let Some(side) = st.remote.as_mut() else { return };
    let Some(path) = side.mcp_file.take() else { return };
    // 닿지 못하면 중계의 gc 가 실행 폴더와 함께 지운다
    let Some(io) = side.link.clone().filter(|l| l.alive()) else { return };
    std::thread::spawn(move || {
        let _ = io.remove(&path);
    });
}

/// 장부 한 줄 — **토큰 · 포트 칸을 두지 않는다**(시험 `remote_chat_token_not_in_argv_ledger_frontend`).
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Row {
    pub chat: String,
    pub alias: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adhoc: Option<AdhocTarget>,
    pub run_id: String,
    pub cli: String,
    #[serde(default)]
    pub conv: Option<String>,
    pub cwd: String,
    pub created_at: u64,
    #[serde(default)]
    pub kill_pending: bool,
    /// 다시 붙은 수 — 다음 주인의 요청 id 칸.
    #[serde(default)]
    pub rejoins: u32,
    /// 앱이 stdin 으로 답한 요청 — 다시 붙을 때 중계에 넘어간 번호의 것만 답한 것으로 본다.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub answered: Vec<Answered>,
    /// 그 실행이 Aynx MCP 를 실었다 — 남기면 그 토큰은 거둬져 다시 붙은 실행은 꺼진 채다.
    #[serde(default)]
    pub mcp: bool,
    /// 실행 폴더의 채팅 id — 다른 채팅 id 가 이어받으면(`chat` 이 바뀌면) 처음 것.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_chat: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Answered {
    pub id: String,
    pub seq: u64,
    /// 허용으로 답했나 — 다시 붙은 기록이 "허용함 · 거절함"으로 보인다.
    pub allow: bool,
}

impl Row {
    fn target(&self) -> Target {
        Target { alias: self.alias.clone(), adhoc: self.adhoc.clone() }
    }

    fn dir(&self) -> Option<RunDir> {
        RunDir::new(self.run_chat.as_deref().unwrap_or(&self.chat), &self.run_id)
    }

    fn turn_end(&self) -> Option<TurnEnd> {
        match self.cli.as_str() {
            "claude" => Some(TurnEnd::Claude),
            "codex" => self.conv.clone().map(TurnEnd::Codex),
            _ => None,
        }
    }
}

#[derive(Default, Serialize, Deserialize)]
pub(crate) struct LedgerFile {
    #[serde(default)]
    pub runs: Vec<Row>,
}

static LEDGER_LOCK: Mutex<()> = Mutex::new(());

fn ledger_path() -> Option<std::path::PathBuf> {
    Some(launch::chat_tile_root()?.join(LEDGER))
}

/// 깨진 파일은 빈 장부로 읽는다(편의값이라 띄우기를 막지 않는다). 쓰기 실패도 삼킨다.
fn ledger_edit(f: impl FnOnce(&mut LedgerFile)) {
    let Some(path) = ledger_path() else { return };
    let _g = lock(&LEDGER_LOCK);
    let mut file: LedgerFile = crate::app_state::load_at(&path)
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    f(&mut file);
    if let Ok(s) = serde_json::to_string_pretty(&file) {
        let _ = crate::app_state::save_at(&path, &s);
    }
}

fn ledger_end(chat: &str, run: &str, e: RunEnd) {
    ledger_edit(|f| match e {
        RunEnd::Done => f.runs.retain(|r| !(r.chat == chat && r.run_id == run)),
        RunEnd::Unreached => f.runs.iter_mut().filter(|r| r.chat == chat && r.run_id == run).for_each(|r| r.kill_pending = true),
    });
}

fn ledger_rows() -> Vec<Row> {
    let Some(path) = ledger_path() else { return Vec::new() };
    let _g = lock(&LEDGER_LOCK);
    crate::app_state::load_at(&path)
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str::<LedgerFile>(&s).ok())
        .map(|f| f.runs)
        .unwrap_or_default()
}

/// 그 호스트의 남은 kill — 닿지 못한 채 닫은 실행을 지금 끈다. 끝났거나 없으면 장부에서 뺀다(닿지 못하면 남긴다).
fn sweep_pending(io: &dyn RemoteIo, t: &Target) {
    let rows: Vec<Row> = ledger_rows()
        .into_iter()
        .filter(|r| r.kill_pending && t.same(&r.target()))
        .collect();
    for r in rows {
        let done = match r.dir() {
            None => true,
            Some(dir) => io.exec(&cmd::kill(&dir), KILL_TIMEOUT).is_ok_and(|o| match parse_status(&o.stdout) {
                Some(s) => matches!(s.state, RunState::Exited | RunState::None | RunState::Lost),
                // 중계 자신의 거절(`no-run` 등) — 끌 것이 없다
                None => o.code == Some(i64::from(RELAY_ERROR)),
            }),
        };
        if done {
            ledger_end(&r.chat, &r.run_id, RunEnd::Done);
            log::line(format!("chat tile {} — stopped a remote run left by an unreachable close", r.chat));
        }
    }
}

/// 그 호스트의 주인 없는 줄(이 서버의 표에 없는 채팅) — 실행 폴더가 없으면 장부에서 뺀다. 도는 실행 · 주인 없이 끝난 실행은 그 타일이 다시 열 때까지 둔다
/// (끝난 실행은 다시 열면 마지막 답까지 읽고 끝낸다 · 마지막 그물은 중계 gc — 끝난 뒤 24시간 · lease 7일). 지금 열리는 채팅의 줄도 여기서 보일 수 있다 —
/// 없는 것만 빼니 [`readopt`] 와 다투지 않는다.
/// 표지 없이 도는 실행(남길 때 길이 끊겨 있었다)은 지금 끝에 표지를 둔다 — 그 턴이 끝나면 중계가 끈다(이미 쉬면 다시 열 때까지 둔다).
fn sweep_stale(io: &dyn RemoteIo, t: &Target) {
    let owned: std::collections::HashSet<String> = lock(&TABLE).chats.keys().cloned().collect();
    let rows: Vec<Row> = ledger_rows().into_iter().filter(|r| !r.kill_pending && !owned.contains(&r.chat) && t.same(&r.target())).collect();
    for r in rows {
        let Some(dir) = r.dir() else {
            ledger_end(&r.chat, &r.run_id, RunEnd::Done);
            continue;
        };
        let Ok(o) = io.exec(&cmd::status(&dir), EXEC_TIMEOUT) else { return };
        match parse_status(&o.stdout) {
            Some(s) if matches!(s.state, RunState::None | RunState::Lost) => ledger_end(&r.chat, &r.run_id, RunEnd::Done),
            Some(s) if s.state == RunState::Running && s.left == 0 => {
                if let Some(c) = r.turn_end().and_then(|end| cmd::leave(&dir, s.out, &end).ok()) {
                    let _ = io.exec(&c, EXEC_TIMEOUT);
                }
            }
            _ => {}
        }
    }
}

/// 시작 화면의 "실행 중" 줄 — 그 별칭(임시 대상 아님) · 그 폴더의 장부 줄(남은 kill 아님) · 최신순. `open` = 이 서버의 표에 그 채팅이 있다.
/// 원격에 묻지 않는다(장부만) — 실행 id · 토큰 · 포트는 싣지 않는다.
pub(super) fn runs_view(rows: &[Row], alias: &str, folder: &str, open: impl Fn(&str) -> bool) -> Vec<Value> {
    let mut picked: Vec<&Row> = rows
        .iter()
        .filter(|r| !r.kill_pending && r.adhoc.is_none() && r.alias.trim().eq_ignore_ascii_case(alias.trim()))
        .filter(|r| crate::tmux_runs::same_folder(&r.cwd, folder))
        .collect();
    picked.sort_by_key(|r| std::cmp::Reverse(r.created_at));
    picked
        .into_iter()
        .map(|r| json!({ "chat": r.chat, "cli": r.cli, "folder": r.cwd, "conv": r.conv, "createdAt": r.created_at, "open": open(&r.chat) }))
        .collect()
}

/// 그 호스트 · CLI 의 그 대화에 원격 실행이 장부에 남아 있나 — 터미널로 이어 열기가 같은 대화에 CLI 를 하나 더 세우지 않게(장부 파일만 · 블로킹).
pub(super) fn conv_left(alias: &str, cli: &str, conv: &str) -> bool {
    let t = Target { alias: alias.to_string(), adhoc: None };
    ledger_rows()
        .iter()
        .any(|r| !r.kill_pending && r.cli == cli && t.same(&r.target()) && r.conv.as_deref().is_some_and(|c| c.eq_ignore_ascii_case(conv)))
}

/// 그 호스트의 남은 실행이 쥔 대화 `(CLI, 대화)` — 지난 대화 목록이 "원격에서 실행 중"으로 보인다(장부 파일만 · 블로킹).
pub(super) fn left_convs(alias: &str) -> Vec<(String, String)> {
    let t = Target { alias: alias.to_string(), adhoc: None };
    ledger_rows()
        .into_iter()
        .filter(|r| !r.kill_pending && t.same(&r.target()))
        .filter_map(|r| r.conv.map(|c| (r.cli, c.to_ascii_lowercase())))
        .collect()
}

pub(super) fn runs_for(alias: &str, folder: &str) -> Vec<Value> {
    let rows = ledger_rows();
    let open: std::collections::HashSet<String> = lock(&TABLE).chats.keys().cloned().collect();
    runs_view(&rows, alias, folder, |c| open.contains(c))
}

// ---------------------------------------------------------------------------
// 주인이 떠난 뒤 — 남기기 · 다시 붙기
// ---------------------------------------------------------------------------

/// 남기는 판정 — 턴이 돌거나 사람의 답을 기다린다(돌려 놓고 닫아도 원격에서 이어 간다). 다시 읽는 중이면 늘(도는 실행에만 붙는다).
pub(super) fn keeps(st: &State) -> bool {
    st.core.status() == Status::Running || st.core.has_pending() || st.remote.as_ref().is_some_and(Side::replaying)
}

/// 남긴 실행 — 원격 표지는 잠금 밖에서 둔다([`Leaving::mark`]).
pub(super) struct Leaving {
    chat: String,
    left: Left,
    end: Option<TurnEnd>,
}

impl Leaving {
    /// 네트워크 — 잠금 밖에서. 못 두면 다음 접속의 [`sweep_stale`] 이 둔다.
    pub(super) fn mark(self) {
        let r = match &self.end {
            Some(end) => self.left.mark(end),
            None => Err("the conversation of the run is not known".into()),
        };
        match r {
            Ok(()) => log::line(format!("chat tile {} — marked the left remote run; it stops after its turn unless reopened", self.chat)),
            Err(e) => log::line(format!("chat tile {} — could not mark the left remote run ({e})", self.chat)),
        }
    }

    /// 타일 닫기 · TTL — 표지는 뒤 스레드에서(op 는 기다리지 않는다).
    pub(super) fn mark_soon(self) {
        std::thread::spawn(move || self.mark());
    }
}

/// 모두 닫기 · 종료 — 표지를 함께 두고 [`MARK_WAIT`] 까지만 기다린다(서버 끝을 붙들지 않게).
pub(super) fn mark_all(all: Vec<Leaving>) {
    if all.is_empty() {
        return;
    }
    let (tx, rx) = mpsc::channel();
    let n = all.len();
    for l in all {
        let tx = tx.clone();
        std::thread::spawn(move || {
            l.mark();
            let _ = tx.send(());
        });
    }
    let until = std::time::Instant::now() + MARK_WAIT;
    for _ in 0..n {
        if rx.recv_timeout(until.saturating_duration_since(std::time::Instant::now())).is_err() {
            break;
        }
    }
}

/// 주인이 떠난다(타일 닫기 · 창 TTL · 모두 닫기 · 종료) — **[`keeps`] 면 원격 실행을 남긴다**: 읽기만 놓고 장부 줄은 그대로(같은 타일 · 같은 대화의
/// 다음 열기가 [`readopt`]). 남겼으면 표지 재료를 돌려준다 — 아니면 부르는 쪽이 지금처럼 끈다. 토큰은 부르는 쪽이 이미 거뒀다.
pub(super) fn leave(chat: &ChatTile, st: &mut State) -> Option<Leaving> {
    if st.remote.is_none() || st.core.live().is_none() || !keeps(st) {
        return None;
    }
    let end = match st.cli {
        Cli::Claude => Some(TurnEnd::Claude),
        Cli::Codex => st.conv_seen.clone().or_else(|| st.conversation.clone()).map(TurnEnd::Codex),
        Cli::Agy => None,
    };
    let left = st.core.leave()?;
    log::line(format!("chat tile {} — left the remote run with its turn for the next owner", chat.id));
    Some(Leaving { chat: chat.id.clone(), left, end })
}

/// 그 채팅의 남은 실행 — 같은 대상 · 같은 CLI · 남은 kill 아님 · 가장 새것.
pub(super) fn left_run(chat: &str, t: &Target, cli: Cli) -> Option<Row> {
    ledger_rows()
        .into_iter()
        .filter(|r| r.chat == chat && !r.kill_pending && r.cli == cli_name(cli) && t.same(&r.target()))
        .max_by_key(|r| r.created_at)
}

/// 같은 대화를 다른 채팅 id 로 이어 연다 — 그 대화의 남은 실행(그 채팅이 이 서버의 표에 없다)을 이 채팅 id 가 이어받는다(장부 줄의 `chat` 을 바꾸고
/// 실행 폴더의 채팅 id 는 `run_chat` 에 둔다). 같은 대화에 CLI 가 둘 서지 않게.
pub(super) fn take_over(chat: &str, t: &Target, cli: Cli, conv: &str) -> Option<Row> {
    let owned: std::collections::HashSet<String> = lock(&TABLE).chats.keys().cloned().collect();
    let mut taken = None;
    ledger_edit(|f| {
        let pick = f
            .runs
            .iter_mut()
            .filter(|r| r.chat != chat && !r.kill_pending && r.cli == cli_name(cli) && t.same(&r.target()) && !owned.contains(&r.chat))
            .filter(|r| r.conv.as_deref().is_some_and(|c| c.eq_ignore_ascii_case(conv)))
            .max_by_key(|r| r.created_at);
        if let Some(r) = pick {
            if r.run_chat.is_none() {
                r.run_chat = Some(r.chat.clone());
            }
            r.chat = chat.to_string();
            taken = Some(r.clone());
        }
    });
    if taken.is_some() {
        log::line(format!("chat tile {chat} — took over a remote run of the same conversation"));
    }
    taken
}

/// 남은 실행에 **다시 붙는다** — 같은 채팅 id 의 열기가 표에 세운 뒤에 부른다. `out` 을 0 부터 다시 읽어 어댑터를 세우고, 따라잡으면 사람 op 가 그대로 간다
/// (사람 글은 넘어간 번호 뒤에서 잇는다). 꺼진 동안 끝났으면 끝까지 다시 읽고 조용히 끝낸다(다음 보내기가 같은 대화를 잇는다). 다시 읽기가 따라잡을 때까지
/// (상한 [`REPLAY_WAIT`]) 기다린다 — 열기의 스냅숏이 그 턴의 꼬리를 싣게. 닿지 못하면 아무것도 하지 않는다(다음 열기가 다시 본다). 블로킹 · 잠금 밖.
/// **새 길을 열지 않는다** — 열기가 빌린 산 길만 쓴다(런타임 밖 스레드에서 SSH 를 열면 실제 호스트에서만 조용히 실패한다).
pub(super) fn readopt(chat: &Arc<ChatTile>, row: Row) {
    let Some(dir) = row.dir() else {
        return ledger_end(&row.chat, &row.run_id, RunEnd::Done);
    };
    let io = {
        let st = lock(&chat.st);
        if st.core.has_proc() {
            return;
        }
        match st.remote.as_ref().and_then(|s| s.link.clone()).filter(|l| l.alive()) {
            Some(l) => l,
            None => return,
        }
    };
    let Some(status) = io.exec(&cmd::status(&dir), EXEC_TIMEOUT).ok().and_then(|o| parse_status(&o.stdout)) else { return };
    let away = match status.state {
        RunState::Running | RunState::Starting => None,
        RunState::Exited => Some(OBSERVED),
        RunState::None | RunState::Lost => {
            ledger_end(&row.chat, &row.run_id, RunEnd::Done);
            log::line(format!("chat tile {} — the left remote run was gone", chat.id));
            return;
        }
    };
    let written = status.written();
    let generation = row.rejoins.saturating_add(1);
    let answered: std::collections::HashMap<String, Decision> =
        row.answered.iter().filter(|a| a.seq <= written).map(|a| (a.id.clone(), if a.allow { Decision::Allow } else { Decision::Deny })).collect();
    {
        let mut st = lock(&chat.st);
        if st.core.has_proc() || st.remote.is_none() {
            return;
        }
        // 열기가 세운 대화와 다른 대화의 실행이면 붙지 않는다 — 다음 접속이 끈다
        if let (Some(a), Some(b)) = (st.conversation.as_deref(), row.conv.as_deref()) {
            if !a.eq_ignore_ascii_case(b) {
                ledger_end(&row.chat, &row.run_id, RunEnd::Unreached);
                return;
            }
        }
        let conv = st.conversation.clone().or(row.conv.clone());
        let Ok(adapter) = launch::rejoin_adapter(&st, conv.as_deref(), answered) else { return };
        // 넘어가지 못한 번호의 답은 버린다 — 그 요청은 다시 묻는다
        let run_id = row.run_id.clone();
        ledger_edit(|f| {
            if let Some(r) = f.runs.iter_mut().find(|r| r.run_id == run_id) {
                r.rejoins = generation;
                r.answered.retain(|a| a.seq <= written);
            }
        });
        let proc = ProcId::next();
        let (c, r) = (chat.id.clone(), row.run_id.clone());
        let l = RejoinLaunch {
            io,
            run: dir,
            adapter,
            upto: status.out,
            written,
            end: Box::new(move |e| ledger_end(&c, &r, e)),
            on_write: answer_note(&row.run_id, st.cli),
            away,
        };
        chat_proc::rejoin_remote(chat, &mut st, proc, l);
        super::fresh_proc(&mut st);
        // 앞 주인이 실은 자동 압축 기준은 모른다 — 다음 사람 보내기가 다시 맞춘다
        st.compact_applied = None;
        if let Some(s) = st.remote.as_mut() {
            s.watch = Some(Watch::Replay);
            s.run = Some(row.run_id.clone());
            s.run_conv = row.conv.clone();
            s.generation = generation;
            // 남길 때 그 세대의 토큰을 거뒀다 — 쉬는 때의 다음 보내기가 새 세대로 띄운다
            s.mcp_off = row.mcp && away.is_none();
        }
        log::line(format!("chat tile {} — rejoining a left remote run (process {proc}, generation {generation})", chat.id));
    }
    let st = lock(&chat.st);
    let _ = chat.cv.wait_timeout_while(st, REPLAY_WAIT, |s| s.remote.as_ref().is_some_and(Side::replaying) && s.core.has_proc());
}

/// 코어의 `on_caught_up`(잠금 안) — 다시 읽기가 끝났다. 어댑터를 지금 출력으로 넘기고 사람 op 를 푼다.
pub(super) fn caught_up(chat: &ChatTile, st: &mut State, proc: ProcId) {
    if !st.remote.as_ref().is_some_and(Side::replaying) {
        return;
    }
    // 준비 줄을 못 본 실행(깨진 줄 · 잘린 출력)은 어댑터 상태를 세울 수 없다 — 읽기만 폴백(S7): 턴이 끝나거나 답을 기다리면 끈다
    let blind = st.core.status() == Status::Starting;
    let Some(side) = st.remote.as_mut() else { return };
    if blind {
        side.watch = Some(Watch::Observe);
        log::line(format!("chat tile {} — could not rebuild the remote run; following it read-only (process {proc})", chat.id));
        if !watch_step(chat, st) {
            chat_proc::push(chat, st, Ev::Notice { code: OBSERVING_NOTICE, detail: None });
        }
        chat.cv.notify_all();
        return;
    }
    side.watch = None;
    let (generation, off) = (side.generation, side.mcp_off);
    if let Some(a) = st.core.adapter() {
        a.rejoined(generation);
    }
    log::line(format!("chat tile {} — caught up with the remote run (process {proc})", chat.id));
    if off {
        chat_proc::push(chat, st, Ev::Notice { code: MCP_OFF_NOTICE, detail: None });
    }
    chat.cv.notify_all();
}

/// 읽기만 폴백을 끝낼 때면 그 실행을 끈다 — 턴이 끝났거나(쉬는 실행) 사람의 답을 기다린다(폴백은 답하지 못한다). 껐으면 `true`.
pub(super) fn watch_step(chat: &ChatTile, st: &mut State) -> bool {
    if !st.remote.as_ref().is_some_and(Side::watching) || st.core.live().is_none() {
        return false;
    }
    let asks = st.core.has_pending();
    if st.core.status() == Status::Running && !asks {
        return false;
    }
    if asks {
        chat_proc::push(chat, st, Ev::Notice { code: OBSERVE_ASK_NOTICE, detail: None });
    }
    log::line(format!("chat tile {} — stopped following the remote run (process {})", chat.id, st.core.id()));
    st.core.kill(OBSERVED);
    true
}

// ---------------------------------------------------------------------------
// 끊김 · 다시 붙기
// ---------------------------------------------------------------------------

/// 코어의 `on_link`(잠금 안) — 끊기면 떼어 두고 자동 다시 붙기를 건다. 붙으면 푼다.
pub(super) fn on_link(chat: &ChatTile, st: &mut State, proc: ProcId, attached: bool) {
    if attached {
        let Some(side) = st.remote.as_mut() else { return };
        side.detached = None;
        side.auto_stopped = false;
        let off = side.mcp_off;
        log::line(format!("chat tile {} — reattached to the remote run (process {proc})", chat.id));
        if off {
            chat_proc::push(chat, st, Ev::Notice { code: MCP_OFF_NOTICE, detail: None });
        }
        return;
    }
    // 전문 11 — 끊기는 순간 그 세대의 토큰을 맨 먼저 거둔다(원격 CLI 는 Aynx MCP 없이 이어 돈다)
    let revoked = crate::chat_token::revoke(&chat.id, proc);
    let Some(side) = st.remote.as_mut() else { return };
    side.mcp_off |= revoked;
    side.detached = Some(crate::agent_signal::now_ms());
    side.auto_stopped = false;
    side.auto_gen += 1;
    log::line(format!("chat tile {} — lost the remote link; the CLI keeps running (process {proc})", chat.id));
    schedule(chat.id.clone(), side.auto_gen, side.rt.clone());
}

/// 프로세스가 끝났다 — 끊김도 끝이다.
pub(super) fn ended(st: &mut State) {
    drop_mcp_file(st);
    if let Some(s) = st.remote.as_mut() {
        s.detached = None;
        s.auto_stopped = false;
        s.mcp_off = false;
        s.watch = None;
        s.run = None;
        s.run_conv = None;
        s.generation = 0;
    }
}

/// 자동 다시 붙기를 이어 갈까 — 같은 끊김 · 멈추지 않음.
fn auto_live(st: &State, gen: u64) -> bool {
    st.remote.as_ref().is_some_and(|s| s.detached.is_some() && !s.auto_stopped && s.auto_gen == gen)
}

/// 끊김 한 번의 자동 다시 붙기 — 간격을 늘려 가며 항목이 살고 끊긴 동안만. 사람의 답이 필요하면 멈춘다.
fn schedule(id: String, gen: u64, rt: Option<tokio::runtime::Handle>) {
    std::thread::spawn(move || {
        let _rt = rt.as_ref().map(|h| h.enter());
        for attempt in 0.. {
            let Some(chat) = lock(&TABLE).chats.get(&id).cloned() else { return };
            {
                // 닫기 · 끝 · 다시 붙음은 조건 변수가 곧바로 깨운다
                let st = lock(&chat.st);
                let (st, _) = chat.cv.wait_timeout_while(st, backoff(attempt), |s| auto_live(s, gen)).unwrap_or_else(|e| e.into_inner());
                if !auto_live(&st, gen) {
                    return;
                }
            }
            if !lock(&TABLE).chats.get(&id).is_some_and(|c| Arc::ptr_eq(c, &chat)) {
                return;
            }
            if let Err(e) = reconnect(&chat, SharedCreds::default(), Some(gen)) {
                if e.human {
                    log::line(format!("chat tile {} — automatic reconnect needs an answer; waiting for Reconnect", chat.id));
                    return;
                }
                // 간격이 60 초로 굳은 뒤로는 줄이지 않으면 로그가 끝없이 찬다 — 앞쪽 몇 번만
                if attempt < BACKOFF.len() {
                    log::line(format!("chat tile {} — automatic reconnect attempt {} failed ({})", chat.id, attempt + 1, e.wire.code));
                }
            }
        }
    });
}

/// **다시 붙기의 한 길** — 사람의 [다시 연결](`creds` = 관문의 답) · 자동(`auto` = 그 끊김의 세대 · 기본 자격만). 블로킹 · 잠금 밖.
/// 시도는 항목마다 하나 — 사람이 누르면 도는 자동 시도를 기다린다. 떼어 둔 실행이 없으면 길만 맞춘다.
pub(super) fn reconnect(chat: &Arc<ChatTile>, creds: SharedCreds, auto: Option<u64>) -> Result<(), LinkErr> {
    let (target, proc) = {
        let st = lock(&chat.st);
        let mut st = match auto {
            Some(_) => st,
            None => chat.cv.wait_timeout_while(st, CONNECT_WAIT, |s| s.remote.as_ref().is_some_and(|r| r.connecting)).unwrap_or_else(|e| e.into_inner()).0,
        };
        if auto.is_some_and(|g| !auto_live(&st, g)) {
            return Ok(());
        }
        let proc = st.core.id();
        let side = st.remote.as_mut().ok_or_else(|| net(fail("not-remote", "this chat tile is not on a remote host")))?;
        if side.connecting {
            return Err(net(lost()));
        }
        if side.detached.is_none() && side.link.as_ref().is_some_and(|l| l.alive()) {
            return Ok(());
        }
        side.connecting = true;
        (side.target.clone(), proc)
    };
    let tried = (|| {
        let fresh = open_side(target, creds)?;
        let io = {
            let mut st = lock(&chat.st);
            refresh(&mut st, fresh);
            st.remote.as_ref().and_then(|s| s.link.clone()).ok_or_else(|| net(lost()))?
        };
        match chat_proc::reattach(chat, proc, io) {
            Ok(Relinked::Ended) => log::line(format!("chat tile {} — the remote run was gone on reconnect (process {proc})", chat.id)),
            Ok(Relinked::Attached | Relinked::Gone) => {}
            Err(_) => return Err(net(lost())),
        }
        Ok(())
    })();
    let mut st = lock(&chat.st);
    if let Some(s) = st.remote.as_mut() {
        s.connecting = false;
        if auto.is_some() && tried.as_ref().is_err_and(|e| e.human) {
            s.auto_stopped = true;
        }
    }
    chat.cv.notify_all();
    tried
}
